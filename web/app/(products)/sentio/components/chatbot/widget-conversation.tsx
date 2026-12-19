'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocale } from 'next-intl';
import { MicrophoneIcon, PaperAirplaneIcon, StopIcon } from '@heroicons/react/24/solid';
import { WidgetRecorder as Recorder } from '@/lib/utils/widget-recorder';
import { getSrcPath } from '@/lib/path';
import { useChatWithAgent, type ChatTransport } from '../../hooks/chat';
import { useSentioSpeech } from '../../speech';
import { createUtteranceEndpoint } from '@/lib/utils/utterance';
import { useChatRecordStore } from '@/lib/store/sentio';
import { CHAT_ROLE } from '@/lib/protocol';

type Phase = 'idle' | 'starting' | 'listening' | 'transcribing' | 'responding';
type Session = { device?: Recorder; request?: AbortController; deadline?: number; timer?: number };

function microphoneError(error: unknown, chinese: boolean) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') return chinese
        ? '麦克风权限被阻止。请在浏览器和系统设置中允许 Chrome 使用麦克风，然后重试。'
        : 'Microphone access is blocked. Allow it in your browser and system settings, then retry.';
    if (name === 'NotFoundError') return chinese ? '没有找到麦克风，请连接后重试。' : 'No microphone found. Connect one and retry.';
    if (name === 'NotReadableError') return chinese ? 'Chrome 无法打开当前麦克风。请在下方切换输入设备；若仍失败，请在 Windows 声音设置测试该设备，并关闭占用麦克风的应用。' : 'Chrome cannot open this microphone. Select another input below, or test it in system sound settings and close apps using it.';
    if (name === 'OverconstrainedError') return chinese ? '所选麦克风已不可用，请换一个输入设备。' : 'The selected microphone is unavailable. Choose another input.';
    return chinese ? '无法开始录音，请检查麦克风和权限后重试。' : 'Could not record. Check your microphone and permissions.';
}

export function WidgetConversation({ active, transport, asrEnabled, compact = false, avatar, onExpand, onBubble }: {
    active: boolean;
    transport: ChatTransport & { transcribe: (recording: Blob, signal: AbortSignal) => Promise<string> };
    asrEnabled: boolean;
    compact?: boolean;
    avatar?: ReactNode;
    onExpand?: () => void;
    onBubble?: (visible: boolean) => void;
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
    const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
    const [deviceId, setDeviceId] = useState('');
    const selectedDevice = useRef(deviceId);
    const reply = useChatRecordStore(state => [...state.chatRecord].reverse().find(message => message.role === CHAT_ROLE.AI)?.content ?? '');
    selectedDevice.current = deviceId;
    const refreshDevices = useCallback(async () => {
        try { setDevices((await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'audioinput')); }
        catch { setDevices([]); }
    }, []);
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
        const device = new Recorder(getSrcPath('audio/widget-recorder.js'), selectedDevice.current);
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
            void refreshDevices();
        } catch (failure) {
            await device.destroy().catch(() => {});
            if (session.current !== current) return;
            current.device = undefined;
            stop();
            setError(microphoneError(failure, latest.current.chinese));
            void refreshDevices();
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

    // Changing presentation ends capture; conversation history remains shared.
    useEffect(() => { stop(); }, [compact, stop]);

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

    const toggleVoice = () => {
        if (voice) { stop(chinese ? '语音对话已结束。' : 'Voice conversation ended.'); return; }
        latest.current.abort();
        setError(''); setNotice(''); setVoice(true);
        void player.unlock();
        const current: Session = {};
        session.current = current;
        current.deadline = window.setTimeout(() => stop(chinese ? '本次语音对话已结束，点击可继续。' : 'This voice session ended. Start again to continue.'), 120000);
        void beginTurn.current(current);
    };
    const bubbleVisible = Boolean(voice || error || notice || reply);
    useEffect(() => { onBubble?.(compact && bubbleVisible); }, [compact, bubbleVisible, onBubble]);

    const microphoneSelect = (devices.length > 1 || error) && <label className="widget-microphone-select">
        <span>{chinese ? '麦克风' : 'Microphone'}</span>
        <select aria-label={chinese ? '选择麦克风' : 'Select microphone'} value={deviceId} disabled={voice}
            onChange={event => { setDeviceId(event.target.value); setError(''); }}>
            <option value="">{chinese ? '系统默认设备' : 'System default'}</option>
            {devices.filter(device => device.deviceId && device.deviceId !== 'default' && device.deviceId !== 'communications').map((device, index) =>
                <option key={device.deviceId} value={device.deviceId}>{device.label || `${chinese ? '输入设备' : 'Input'} ${index + 1}`}</option>)}
        </select>
    </label>;

    if (compact) return <div className="widget-compact" data-phase={speaking ? 'speaking' : phase}>
        {bubbleVisible && <div className="widget-speech-bubble">
            <p className="widget-compact-status" role="status">{error ? (chinese ? '麦克风需要检查' : 'Check microphone') : voice || chatting || speaking ? status : chinese ? '点击我，接着聊' : 'Tap me to chat'}</p>
            <p className="widget-compact-reply" role={error ? 'alert' : 'log'} aria-live="polite">{error || (reply && reply !== '...' ? reply : notice || (chinese ? '我在这里，你说吧。' : 'I’m here. Go ahead.'))}</p>
            {error && microphoneSelect}
        </div>}
        <button type="button" className="widget-avatar-talk" disabled={!active || !asrEnabled} aria-pressed={voice}
            aria-label={voice ? (chinese ? '结束语音对话' : 'End voice conversation') : (chinese ? '点击小人开始聊天' : 'Talk to companion')}
            title={voice ? (chinese ? '点击结束语音' : 'Tap to stop') : (chinese ? '点击小人，直接说话' : 'Tap and speak')} onClick={toggleVoice}>
            {avatar}
            <span className={voice ? 'widget-avatar-state is-live' : 'widget-avatar-state'}>{voice ? (chinese ? '点击结束' : 'Stop') : (chinese ? '点我说话' : 'Talk')}</span>
        </button>
        <button type="button" className="widget-open-chat" aria-label={chinese ? '打开聊天框' : 'Open chat'} title={chinese ? '打开聊天框' : 'Open chat'} onClick={onExpand}>{chinese ? '打开聊天框 ↗' : 'Open chat ↗'}</button>
    </div>;

    return <div className="widget-conversation" data-phase={speaking ? 'speaking' : phase}>
        <div className="widget-voice-status" role="status" aria-live="polite">
            <span className={voice || speaking || chatting ? 'widget-status-dot is-active' : 'widget-status-dot'} />
            <span>{status}</span>
        </div>
        {error && <p className="widget-voice-error" role="alert">{error}</p>}
        {microphoneSelect}
        {notice && !voice && <p className="widget-voice-notice" role="status">{notice}</p>}
        {asrEnabled && <button type="button" className={voice ? 'widget-voice-button is-live' : 'widget-voice-button'}
            disabled={!active} aria-pressed={voice} onClick={toggleVoice}>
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
