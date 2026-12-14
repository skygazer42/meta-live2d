'use client'

import { useState, useRef, useEffect, useCallback, useSyncExternalStore, memo } from 'react';
import { StopCircleIcon, MicrophoneIcon, PaperAirplaneIcon } from '@heroicons/react/24/solid';
import { useSentioAsrStore } from '@/lib/store/sentio';
import { Input, Button, Spinner, addToast } from '@heroui/react';
import { api_asr_infer_file } from '@/lib/api/server';
import { IFER_TYPE } from '@/lib/protocol';
import { useTranslations } from 'next-intl';
import Recorder from 'js-audio-recorder';
import { useChatWithAgent, useAudioTimer, type ChatTransport } from '../../hooks/chat';
import clsx from 'clsx';
import { useSentioSpeech } from '../../speech';
import { SENTIO_RECODER_MAX_TIME } from '@/lib/constants';

interface InputProps {
    postProcess?: (conversationId: string, messageId: string, think: string, content: string) => void;
    active?: boolean;
    project?: {
        asrEnabled: boolean;
        transport: ChatTransport & { transcribe: (recording: Blob, signal: AbortSignal) => Promise<string> };
    };
}

export const ChatInput = memo(function ChatInput({ postProcess, active = true, project }: InputProps) {
    const t = useTranslations('Products.sentio');
    const [message, setMessage] = useState("");
    const [micState, setMicState] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle');
    const { enable, engine: asrEngine, settings: asrSettings, infer_type } = useSentioAsrStore();
    const enableASR = project ? project.asrEnabled : enable && infer_type === IFER_TYPE.NORMAL;
    const { chat, abort, chatting } = useChatWithAgent(project?.transport);
    const player = useSentioSpeech();
    const playback = useSyncExternalStore(player.subscribe, player.getStatus, player.getStatus);
    const { startAudioTimer, stopAudioTimer } = useAudioTimer();
    const recording = useRef<{ device: Recorder; started: boolean; timer?: number }>();
    const transcription = useRef<AbortController>();

    const cancelMic = useCallback(() => {
        const current = recording.current;
        recording.current = undefined;
        window.clearTimeout(current?.timer);
        if (current?.started) {
            current.device.stop();
            void current.device.destroy();
        }
        transcription.current?.abort();
        transcription.current = undefined;
    }, []);

    useEffect(() => {
        if (!active) {
            cancelMic();
            setMicState('idle');
        }
        return cancelMic;
    }, [active, cancelMic]);

    useEffect(() => {
        if (!active) return;
        if (micState === 'recording') return player.setVoiceInput('Listening');
        if (micState === 'transcribing') return player.setVoiceInput('Thinking');
    }, [active, micState, player]);

    const handleStartRecord = useCallback(async () => {
        if (!active || !enableASR || recording.current || transcription.current) return;
        abort();
        if (!project || project.transport.speechEnabled) void player.unlock();
        const device = new Recorder({ sampleBits: 16, sampleRate: 16000, numChannels: 1, compiling: false });
        const current: NonNullable<typeof recording.current> = { device, started: false };
        recording.current = current;
        setMicState('starting');
        try {
            await device.start();
            if (recording.current !== current) {
                device.stop();
                void device.destroy();
                return;
            }
            current.started = true;
            if (!project) void import('@/lib/utils/mp3').catch(() => {});
            startAudioTimer();
            setMicState('recording');
            current.timer = window.setTimeout(() => {
                cancelMic();
                setMicState('idle');
                addToast({ title: t('recordingLimit'), color: 'warning' });
            }, SENTIO_RECODER_MAX_TIME);
        } catch {
            void device.destroy();
            if (recording.current === current) {
                recording.current = undefined;
                setMicState('idle');
                addToast({ title: t('micOpenError'), color: 'danger' });
            }
        }
    }, [abort, active, cancelMic, enableASR, player, project, startAudioTimer, t]);

    const handleStopRecord = useCallback(async () => {
        const current = recording.current;
        if (!current?.started) return;
        recording.current = undefined;
        window.clearTimeout(current.timer);
        const { device } = current;
        const request = new AbortController();
        transcription.current = request;
        try {
            let wav: Blob;
            try {
                device.stop();
                if (!stopAudioTimer()) return;
                setMicState('transcribing');
                wav = device.getWAVBlob();
            } finally {
                await device.destroy();
            }
            if (request.signal.aborted) return;
            const audio = project ? wav
                : (await import('@/lib/utils/mp3')).encodeRecording(new DataView(await wav.arrayBuffer()));
            if (request.signal.aborted) return;
            const result = project
                ? await project.transport.transcribe(audio, request.signal)
                : await api_asr_infer_file(asrEngine, asrSettings, audio, undefined, undefined, undefined, request.signal);
            if (!request.signal.aborted && result) setMessage(result);
        } catch {
            if (!request.signal.aborted) addToast({ title: t('transcriptionError'), color: 'danger' });
        } finally {
            if (transcription.current === request) {
                transcription.current = undefined;
                setMicState('idle');
            }
        }
    }, [asrEngine, asrSettings, project, stopAudioTimer, t]);

    useEffect(() => {
        if (!active || !enableASR) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key.toLowerCase() !== 'm' || !event.ctrlKey || event.repeat) return;
            event.preventDefault();
            if (micState === 'recording') void handleStopRecord();
            else if (micState === 'idle') void handleStartRecord();
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [active, enableASR, handleStartRecord, handleStopRecord, micState]);

    const recordingNow = micState === 'recording';
    const micBusy = micState === 'starting' || micState === 'transcribing';
    return (
        <form
            className={clsx('sentio-composer', project ? 'mx-3 mb-3 shrink-0' : 'sentio-main-composer z-10')}
            onSubmit={event => {
                event.preventDefault();
                if (!active || !message.trim() || micState !== 'idle') return;
                chat(message.trim(), postProcess);
                setMessage("");
            }}>
            {enableASR && (
                    <button
                        type="button"
                        disabled={!active || micBusy}
                        aria-label={t(recordingNow ? 'stopRecording' : 'startRecording')}
                        className={clsx('sentio-composer-action', recordingNow && 'sentio-recording')}
                        title={t(recordingNow ? 'stopRecording' : 'startRecording')}
                        onClick={() => recordingNow ? void handleStopRecord() : void handleStartRecord()}>
                        {micBusy ? <Spinner size="sm" /> : recordingNow
                            ? <StopCircleIcon className="size-5" aria-hidden="true" />
                            : <MicrophoneIcon className="size-5" aria-hidden="true" />}
                    </button>
                )}
            <Input
                className="min-w-0 flex-1"
                classNames={{ inputWrapper: "sentio-composer-field bg-transparent shadow-none data-[hover=true]:bg-transparent group-data-[focus=true]:bg-transparent", innerWrapper: "sentio-composer-inner", input: "sentio-composer-input" }}
                radius="none"
                variant="flat"
                type="text"
                aria-label={t('chatMessage')}
                placeholder={t(micState === 'transcribing' ? 'speech2text' : 'chatMessage')}
                enterKeyHint="send"
                maxLength={project ? 4000 : undefined}
                value={message}
                onValueChange={setMessage}
                disabled={!active || micState !== 'idle'}
            />
            {(chatting || playback === 'playing' || playback === 'blocked') && (
                <button type="button" onClick={abort} aria-label={t('stopReply')} title={t('stopReply')} className="sentio-composer-action sentio-stop">
                    <StopCircleIcon className="size-5" aria-hidden="true" />
                </button>
            )}
            <Button className="sentio-send-button" isIconOnly type="submit" color="primary" aria-label={t('sendMessage')}
                isDisabled={!active || !message.trim() || micState !== 'idle'}>
                <PaperAirplaneIcon className="size-5" aria-hidden="true" />
            </Button>
        </form>
    );
});

ChatInput.displayName = 'ChatInput';
