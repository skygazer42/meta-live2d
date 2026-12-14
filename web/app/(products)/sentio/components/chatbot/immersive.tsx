'use client';

import { useState, useRef, useEffect, useCallback, memo } from 'react';
import { Spinner } from '@heroui/react';
import { useTranslations } from 'next-intl';
import { useMicVAD } from '@ricky0123/vad-react';
import { useSentioAsrStore, useChatRecordStore, useSentioVisionStore } from '@/lib/store/sentio';
import { api_asr_infer_file } from '@/lib/api/server';
import { createASRWebsocketClient, WS_RECV_ACTION_TYPE as Receive, WS_SEND_ACTION_TYPE as Send } from '@/lib/api/websocket';
import { createWaveform } from '@/lib/utils/waveform';
import { SpeechRecorder } from '@/lib/utils/audio';
import { createSileroPackets, speechStartProbability, speechContinueProbability } from '@/lib/utils/pcm';
import { convertFloat32ArrayToMp3 } from '@/lib/utils/mp3';
import { createSpeechStream, packetMs, preRollMs, type SpeechGate } from '@/lib/utils/speech-gate';
import { getSrcPath } from '@/lib/path';
import { useChatWithAgent, useAudioTimer } from '../../hooks/chat';
import { useVisionDetection } from '../../hooks/vision';
import { useSentioSpeech } from '../../speech';

function useWaveform(spacing: number) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const wave = useRef<ReturnType<typeof createWaveform>>();
    useEffect(() => {
        if (!canvas.current) return;
        const waveform = createWaveform(canvas.current, spacing);
        wave.current = waveform;
        return () => {
            wave.current = undefined;
            waveform.dispose();
        };
    }, [spacing]);
    const push = useCallback((samples: Float32Array) => wave.current?.push(samples), []);
    return { canvas, push };
}

type InputProps = { gate: SpeechGate; fail: (reason: 'mic' | 'asr') => void };

const silero = {
    baseAssetPath: getSrcPath('vad/'),
    onnxWASMBasePath: getSrcPath('vad/'),
    model: 'legacy' as const,
    positiveSpeechThreshold: speechStartProbability,
    negativeSpeechThreshold: speechContinueProbability,
};

function FileInput({ gate, fail }: InputProps) {
    const t = useTranslations('Products.sentio');
    const player = useSentioSpeech();
    const { engine, settings } = useSentioAsrStore();
    const { chat, stopPlayback } = useChatWithAgent();
    const { startAudioTimer, stopAudioTimer } = useAudioTimer();
    const { canvas, push } = useWaveform(3);
    const request = useRef<AbortController>();
    const listening = useRef(false);

    function listen() {
        if (listening.current || !gate.confirmed) return;
        listening.current = true;
        request.current?.abort();
        stopPlayback();
        player.setVoiceInput('Listening');
    }

    async function transcribe(audio: Float32Array) {
        const controller = new AbortController();
        request.current = controller;
        const release = player.setVoiceInput('Thinking');
        try {
            const recording = convertFloat32ArrayToMp3(audio);
            const text = await api_asr_infer_file(engine, settings, recording,
                undefined, undefined, undefined, controller.signal);
            if (!controller.signal.aborted && text?.trim()) chat(text.trim());
        } catch {
            if (!controller.signal.aborted) fail('asr');
        } finally {
            if (request.current === controller) request.current = undefined;
            release();
        }
    }

    function cancel() {
        if (gate.active) gate.finish(performance.now());
        if (listening.current) player.setVoiceInput('Idle');
        listening.current = false;
    }

    const vad = useMicVAD({
        ...silero,
        // Silero already includes this padding in onSpeechEnd's contiguous buffer.
        preSpeechPadFrames: Math.ceil(preRollMs * 16 / 1536),
        onFrameProcessed: (_, frame) => {
            push(frame);
            if (gate.active) listen();
        },
        onSpeechStart: () => {
            gate.begin(performance.now());
            startAudioTimer();
            listen();
        },
        onSpeechEnd: audio => {
            if (!gate.active) return;
            listen();
            const accepted = gate.finish(performance.now());
            cancel();
            if (accepted && stopAudioTimer()) void transcribe(audio);
        },
        onVADMisfire: cancel,
    });

    useEffect(() => {
        if (vad.errored) fail('mic');
    }, [vad.errored, fail]);

    useEffect(() => () => {
        request.current?.abort();
        if (gate.active) gate.finish(performance.now());
        player.setVoiceInput('Idle');
        listening.current = false;
    }, [gate, player, engine, settings]);

    return <>
        {vad.loading && <Spinner size="sm" label={t('loading')} />}
        <canvas ref={canvas} id="voice-input" className="h-full w-full" />
    </>;
}

type FrameSink = ReturnType<typeof createSileroPackets>;

function SileroMicrophone({ receive, fail, draw }: {
    receive: FrameSink;
    fail: InputProps['fail'];
    draw: (samples: Float32Array) => void;
}) {
    const t = useTranslations('Products.sentio');
    const vad = useMicVAD({
        ...silero,
        onFrameProcessed: ({ isSpeech }, frame) => {
            if (receive(isSpeech, frame, performance.now())) draw(frame);
        },
    });
    useEffect(() => {
        if (vad.errored) fail('mic');
    }, [vad.errored, fail]);
    return vad.loading ? <Spinner size="sm" label={t('loading')} /> : null;
}

function StreamInput({ gate, fail }: InputProps) {
    const t = useTranslations('Products.sentio');
    const player = useSentioSpeech();
    const { canvas, push } = useWaveform(10);
    const { engine, settings } = useSentioAsrStore();
    const scope = useChatRecordStore(state => state.activeScope);
    const { chat, stopPlayback } = useChatWithAgent();
    const current = useRef({ chat, stopPlayback });
    current.current = { chat, stopPlayback };
    const [ready, setReady] = useState<{ receive?: FrameSink }>();

    useEffect(() => {
        let disposed = false;
        let started = false;
        let timeout: number;
        const decoder = new TextDecoder();
        const clear = () => {
            const state = useChatRecordStore.getState();
            if (state.activeScope === scope) state.setTranscript('');
        };
        const stream = createSpeechStream(gate, {
            start() {
                current.current.stopPlayback();
                player.setVoiceInput('Listening');
            },
            send: pcm => client.sendMessage(Send.ENGINE_PARTIAL_INPUT, pcm),
            end() {
                player.setVoiceInput('Thinking');
                client.sendMessage(Send.ENGINE_FINAL_INPUT);
                timeout = window.setTimeout(() => stop('asr'), 15000);
            },
        });
        const receive: typeof stream.push = (pcm, voiced, at) => {
            if (!disposed && started && client.isConnected()) {
                stream.push(pcm, voiced, at);
            }
        };
        // Each session owns exactly one microphone and one activity detector.
        const recorder = gate.mode === 'off' ? null : new SpeechRecorder(receive, push, () => stop('mic'));
        function stop(reason?: 'mic' | 'asr') {
            if (disposed) return;
            disposed = true;
            window.clearTimeout(timeout);
            stream.dispose(performance.now());
            clear();
            player.setVoiceInput('Idle');
            recorder?.stop();
            client.disconnect();
            if (reason) fail(reason);
        }
        const client = createASRWebsocketClient({
            engine, config: settings,
            onMessage(action, data) {
                if (disposed || useChatRecordStore.getState().activeScope !== scope) return;
                if (action === Receive.ERROR || action === Receive.ENGINE_STOPPED) return stop('asr');
                if (action === Receive.ENGINE_STARTED && !started) {
                    window.clearTimeout(timeout);
                    started = true;
                    if (!recorder) {
                        setReady({ receive: createSileroPackets(receive) });
                        return;
                    }
                    void recorder.start().then(() => {
                        if (!disposed) setReady({});
                    }).catch(() => stop('mic'));
                    return;
                }
                if (!started) return;
                if (action === Receive.ENGINE_PARTIAL_OUTPUT) {
                    if (stream.phase !== 'sending' && stream.phase !== 'waiting') return;
                    useChatRecordStore.getState().setTranscript(decoder.decode(data).trim());
                } else if (action === Receive.ENGINE_FINAL_OUTPUT) {
                    if (!stream.complete(performance.now())) return;
                    window.clearTimeout(timeout);
                    player.setVoiceInput('Idle');
                    const text = decoder.decode(data).trim();
                    if (text) current.current.chat(text);
                    else clear();
                    if (stream.phase === 'queued') {
                        timeout = window.setTimeout(() => stream.flush(performance.now()), packetMs);
                    }
                }
            },
            onClose: () => stop('asr'),
            onError: () => stop('asr'),
        });

        setReady(undefined);
        timeout = window.setTimeout(() => stop('asr'), 15000);
        try { client.connect(); } catch { stop('asr'); }
        return () => stop();
    }, [engine, settings, scope, gate, player, push, fail]);

    return <>
        {!ready && <Spinner size="sm" label={t('loading')} />}
        {ready?.receive && <SileroMicrophone receive={ready.receive} fail={fail} draw={push} />}
        <canvas ref={canvas} id="voice-input" className="h-full w-full" />
    </>;
}

function HandsFree({ streaming }: { streaming: boolean }) {
    const t = useTranslations('Products.sentio');
    const [error, setError] = useState<'mic' | 'asr'>();
    const setVision = useSentioVisionStore(state => state.setEnabled);
    const { gate, showPreview, bindPreviewRef, hasFace, isTalking, failed, retry } = useVisionDetection(!error);
    const Input = streaming ? StreamInput : FileInput;
    const reason = error ? (error === 'mic' ? t('micOpenError') : t('transcriptionError')) :
        failed ? t('settings.vision.unavailable') : '';
    return <>
        <div className="sentio-voice-input">
            {reason ? <div role="alert" className="sentio-voice-error">
                <span>{reason}</span>
                <button type="button" onClick={() => { setError(undefined); retry(); }}>{t('widget.retry')}</button>
                {failed && <button type="button" onClick={() => setVision(false)}>{t('settings.vision.audioOnly')}</button>}
            </div> : gate ? <Input gate={gate} fail={setError} /> : <Spinner size="sm" label={t('loading')} />}
            {showPreview && <video ref={bindPreviewRef} className="sentio-camera-preview" autoPlay playsInline muted />}
        </div>
        {!reason && gate && <p className="sentio-composer-hint" data-vision={gate.mode}>
            {gate.mode === 'off' ? t('settings.vision.localVoice') :
                isTalking ? t('settings.vision.talking') : hasFace ? t('settings.vision.facePresent') :
                    gate.mode === 'face' ? t('settings.vision.faceOnly') : t('settings.vision.lipMode')}
        </p>}
    </>;
}

export const ChatVadInput = memo(function ChatVadInput() {
    return <HandsFree streaming={false} />;
});

export const ChatStreamInput = memo(function ChatStreamInput() {
    return <HandsFree streaming />;
});
