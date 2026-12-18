'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocale } from 'next-intl';
import { MicrophoneIcon, PaperAirplaneIcon, StopIcon } from '@heroicons/react/24/solid';
import Recorder from 'js-audio-recorder';
import { useChatWithAgent, type ChatTransport } from '../../hooks/chat';
import { useSentioSpeech } from '../../speech';
import { createUtteranceEndpoint } from '@/lib/utils/utterance';

type Phase = 'idle' | 'starting' | 'listening' | 'transcribing' | 'responding';
type Session = { device?: Recorder; request?: AbortController; deadline?: number; timer?: number };

function microphoneError(error: unknown, chinese: boolean) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') return chinese
        ? '麦克风权限被阻止。请在浏览器和系统设置中允许 Chrome 使用麦克风，然后重试。'
        : 'Microphone access is blocked. Allow it in your browser and system settings, then retry.';
    if (name === 'NotFoundError') return chinese ? '没有找到麦克风，请连接后重试。' : 'No microphone found. Connect one and retry.';
    if (name === 'NotReadableError') return chinese ? '麦克风暂时无法使用，请检查设备或关闭占用它的应用。' : 'The microphone is unavailable. Check the device or close another app using it.';
    return chinese ? '无法开始录音，请检查麦克风和权限后重试。' : 'Could not record. Check your microphone and permissions.';
}

export function WidgetConversation({ active, transport, asrEnabled }: {
    active: boolean;
    transport: ChatTransport & { transcribe: (recording: Blob, signal: AbortSignal) => Promise<string> };
    asrEnabled: boolean;
}) {
    const chinese = useLocale().startsWith('zh');
    const { chat, abort, chatting, lastError } = useChatWithAgent(transport);
    const player = useSentioSpeech();
    const playback = useSyncExternalStore(player.subscribe, player.getStatus, player.getStatus);
    const [phase, setPhase] = useState<Phase>('idle');
    const [voice, setVoice] = useState(false);
    const [draft, setDraft] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const session = useRef<Session>();
    const busySeen = useRef(false);
    const latest = useRef({ chat, abort, transport, chinese });
    latest.current = { chat, abort, transport, chinese };

    const stop = useCallback((message = '') => {
        const current = session.current;
        session.current = undefined;
        window.clearTimeout(current?.deadline);
        window.clearTimeout(current?.timer);
        current?.request?.abort();
        if (current?.device) {
            current.device.stop();
            void current.device.destroy().catch(() => {});
        }
        latest.current.abort();
        setVoice(false);
        setPhase('idle');
        if (message) setNotice(message);
    }, []);

    const beginTurn = useRef<(current: Session) => Promise<void>>(async () => {});
    const finishTurn = useRef<(current: Session, device: Recorder, heard: boolean) => Promise<void>>(async () => {});
    finishTurn.current = async (current, device, heard) => {
        if (session.current !== current || current.device !== device) return;
        current.device = undefined;
        device.stop();
        if (!heard) {
            await device.destroy().catch(() => {});
            if (session.current !== current) return;
            stop(latest.current.chinese ? '暂时没有听到说话，语音对话已结束。' : 'No speech detected. Voice conversation ended.');
            return;
        }
        setPhase('transcribing');
        const recording = device.getWAVBlob() as Blob;
        await device.destroy().catch(() => {});
        if (session.current !== current) return;
        const request = new AbortController();
        current.request = request;
        try {
            const text = (await latest.current.transport.transcribe(recording, request.signal)).trim();
            if (session.current !== current || request.signal.aborted) return;
            current.request = undefined;
            if (!text) {
                stop(latest.current.chinese ? '没有识别到文字，请再试一次。' : 'No words recognized. Please try again.');
                return;
            }
            busySeen.current = false;
            setPhase('responding');
            latest.current.chat(text);
        } catch {
            if (session.current !== current || request.signal.aborted) return;
            stop();
            setError(latest.current.chinese ? '语音识别暂时不可用，请重试或输入文字。' : 'Speech recognition is unavailable. Retry or type a message.');
        }
    };
    beginTurn.current = async current => {
        if (session.current !== current || current.device) return;
        setPhase('starting');
        const device = new Recorder({ sampleBits: 16, sampleRate: 16000, numChannels: 1, compiling: false });
        current.device = device;
        const endpoint = createUtteranceEndpoint();
        device.onprogress = ({ duration, vol }) => {
            if (session.current !== current || current.device !== device) return;
            const result = endpoint(duration, vol);
            if (result !== 'wait') void finishTurn.current(current, device, result === 'send');
        };
        try {
            await device.start();
            if (session.current !== current || current.device !== device) {
                device.stop();
                await device.destroy().catch(() => {});
                return;
            }
            setPhase('listening');
        } catch (failure) {
            await device.destroy().catch(() => {});
            if (session.current !== current) return;
            current.device = undefined;
            stop();
            setError(microphoneError(failure, latest.current.chinese));
        }
    };

    useEffect(() => {
        if (phase !== 'responding') return;
        if (chatting) busySeen.current = true;
        const current = session.current;
        if (!current) return;
        if (lastError || playback === 'error') {
            stop();
            setError(chinese ? '回复暂时无法完成，请重试或输入文字。' : 'Could not finish the reply. Retry or type a message.');
            return;
        }
        if (!busySeen.current || chatting || playback === 'playing' || playback === 'blocked') return;
        current.timer = window.setTimeout((): void => { void beginTurn.current(current); }, 650);
        return () => window.clearTimeout(current.timer);
    }, [chatting, playback, phase, lastError, stop, chinese]);

    useEffect(() => {
        if (!active) stop();
        const hidden = () => { if (document.hidden) stop(); };
        document.addEventListener('visibilitychange', hidden);
        return () => { document.removeEventListener('visibilitychange', hidden); stop(); };
    }, [active, stop]);

    useEffect(() => {
        if (!active) return;
        return player.setVoiceInput(phase === 'listening' ? 'Listening' : phase === 'transcribing' ? 'Thinking' : 'Idle');
    }, [active, phase, player]);

    const speaking = playback === 'playing';
    const status = phase === 'listening' ? (chinese ? '我在听，说完停顿一下就好' : 'Listening. Pause when you finish.')
        : phase === 'starting' ? (chinese ? '正在打开麦克风…' : 'Opening microphone…')
        : phase === 'transcribing' ? (chinese ? '正在听懂你的话…' : 'Recognizing your words…')
        : speaking ? (chinese ? '正在说话，听完可以接着聊' : 'Speaking. Your turn is next.')
        : chatting || phase === 'responding' ? (chinese ? '正在想怎么回答你…' : 'Thinking about your reply…')
        : chinese ? '说说你的想法，我在这里' : 'Tell me what’s on your mind.';

    return <div className="widget-conversation" data-phase={speaking ? 'speaking' : phase}>
        <div className="widget-voice-status" role="status" aria-live="polite">
            <span className={voice || speaking || chatting ? 'widget-status-dot is-active' : 'widget-status-dot'} />
            <span>{status}</span>
        </div>
        {error && <p className="widget-voice-error" role="alert">{error}</p>}
        {notice && !voice && <p className="widget-voice-notice" role="status">{notice}</p>}
        {asrEnabled && <button type="button" className={voice ? 'widget-voice-button is-live' : 'widget-voice-button'}
            disabled={!active} aria-pressed={voice} onClick={() => {
                if (voice) { stop(chinese ? '语音对话已结束。' : 'Voice conversation ended.'); return; }
                latest.current.abort();
                setError(''); setNotice(''); setVoice(true);
                void player.unlock();
                const current: Session = {};
                session.current = current;
                current.deadline = window.setTimeout(() => stop(chinese ? '本次语音对话已结束，点击可继续。' : 'This voice session ended. Start again to continue.'), 120000);
                void beginTurn.current(current);
            }}>
            {voice ? <StopIcon aria-hidden="true" /> : <MicrophoneIcon aria-hidden="true" />}
            <span>{voice ? (chinese ? '结束语音对话' : 'End voice conversation') : (chinese ? '开始语音聊天' : 'Start voice conversation')}</span>
            {voice && <span className="widget-voice-bars" aria-hidden="true"><i /><i /><i /><i /></span>}
        </button>}
        <p className="widget-voice-hint">{chinese ? '停顿后自动发送 · 回复完继续听 · 最长 2 分钟' : 'Pause to send · Listen, then speak again · Up to 2 minutes'}</p>
        <form className="widget-text-composer" onSubmit={event => {
            event.preventDefault();
            if (!draft.trim() || !active) return;
            stop(); setError(''); setNotice('');
            chat(draft.trim()); setDraft('');
        }}>
            <input aria-label={chinese ? '输入消息' : 'Message'} placeholder={chinese ? '也可以打字聊…' : 'Or type a message…'}
                maxLength={4000} value={draft} onChange={event => setDraft(event.target.value)} disabled={!active || voice} />
            <button type="submit" aria-label={chinese ? '发送消息' : 'Send message'} disabled={!active || voice || !draft.trim()}><PaperAirplaneIcon aria-hidden="true" /></button>
        </form>
        {!voice && (chatting || speaking) && <button type="button" className="widget-stop-reply" onClick={abort}>{chinese ? '停止回复' : 'Stop reply'}</button>}
    </div>;
}
