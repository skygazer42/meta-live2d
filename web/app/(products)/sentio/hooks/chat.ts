import { useCallback, useEffect, useRef, useState } from "react";
import {
    useChatRecordStore,
    useSentioAgentStore,
    useSentioTtsStore,
    useSentioBasicStore,
} from "@/lib/store/sentio";
import { useTranslations } from 'next-intl';
import { CHAT_ROLE, type ChatAction, type EventResponse, STREAMING_EVENT_TYPE } from "@/lib/protocol";
import { useSentioSpeech } from '../speech';
import { SENTIO_TTS_PUNC } from '@/lib/constants';
import { base64ToArrayBuffer, ttsTextPreprocess } from '@/lib/func';
import {
    api_tts_infer,
    api_agent_stream,
} from '@/lib/api/server';
import { addToast } from "@heroui/react";
import { SENTIO_RECODER_MIN_TIME, SENTIO_RECODER_MAX_TIME, SENTIO_TTS_SENTENCE_LENGTH_MIN } from "@/lib/constants";

export function useAudioTimer() {
    const t = useTranslations('Products.sentio');
    // 时间记录
    const startTime = useRef(new Date());
    const toast = (message: string) => {
        addToast({
            title: message,
            color: "warning",
        });
    }
    const startAudioTimer = () => {
        startTime.current = new Date();
    }
    const stopAudioTimer = (): boolean => {
        const duration = new Date().getTime() - startTime.current.getTime();
        if (duration < SENTIO_RECODER_MIN_TIME) {
            toast(`${t('recordingTime')} < ${SENTIO_RECODER_MIN_TIME}`);
        } else if (duration > SENTIO_RECODER_MAX_TIME) {
            toast(`${t('recordingTime')} > ${SENTIO_RECODER_MAX_TIME}`);
        } else {
            return true;
        }
        return false;
    }

    return { startAudioTimer, stopAudioTimer }
}

export interface ChatTransport {
    stream: (
        message: string, conversationId: string, signal: AbortSignal,
        onEvent: (event: EventResponse) => void, onError: (error: Error) => void
    ) => void;
    synthesize: (message: string, signal: AbortSignal) => Promise<string>;
    speechEnabled: boolean;
}

export function useChatWithAgent(transport?: ChatTransport) {
    const [chatting, setChatting] = useState(false);
    const [lastError, setLastError] = useState<string | null>(null);
    const { engine: agentEngine, settings: agentSettings } = useSentioAgentStore();
    const { engine: ttsEngine, settings: ttsSettings, enable: ttsEnabled } = useSentioTtsStore();
    const sound = useSentioBasicStore(state => state.sound);
    const player = useSentioSpeech();
    const controller = useRef<AbortController | null>(null);
    const playback = useRef<AbortController | null>(null);
    const conversationId = useRef("");

    const stopPlayback = useCallback(() => {
        playback.current?.abort();
        playback.current = null;
        player.stop();
    }, [player]);

    const abort = useCallback(() => {
        controller.current?.abort();
        controller.current = null;
        stopPlayback();
        player.setAwaitingReply(false);
        setChatting(false);
    }, [player, stopPlayback]);

    useEffect(() => {
        conversationId.current = "";
        return abort;
    }, [abort, agentEngine, agentSettings]);

    function chat(
        message: string,
        postProcess?: (conversation_id: string, message_id: string, think: string, content: string) => void
    ) {
        abort();
        setLastError(null);
        const request = new AbortController();
        controller.current = request;
        const { signal } = request;
        const { activeScope, beginReply } = useChatRecordStore.getState();
        const isCurrent = () => !signal.aborted && useChatRecordStore.getState().activeScope === activeScope;
        const spoken = transport ? transport.speechEnabled : sound && ttsEnabled;
        const audio = spoken ? new AbortController() : null;
        playback.current = audio;
        if (spoken) void player.unlock();

        const reply = beginReply(
            { role: CHAT_ROLE.HUMAN, think: "", content: message },
            { role: CHAT_ROLE.AI, think: "", content: "..." },
            abort,
        );
        signal.addEventListener('abort', reply.finish, { once: true });
        player.setAwaitingReply(true);
        setChatting(true);

        let content = "";
        const think = "";
        let messageId = "";
        let spokenUntil = 0;
        let finished = false;
        let speech = Promise.resolve();
        const actions: ChatAction[] = [];

        function renderReply() {
            reply.update({
                role: CHAT_ROLE.AI,
                think,
                content,
                ...(actions.length ? { actions: [...actions] } : {}),
            });
        }

        function speakThrough(end: number) {
            if (!audio || audio.signal.aborted) return;
            const text = ttsTextPreprocess(content.slice(spokenUntil, end));
            spokenUntil = end;
            if (!text) return;
            speech = speech.then(async () => {
                if (!isCurrent() || audio.signal.aborted) return;
                const encoded = transport
                    ? await transport.synthesize(text, audio.signal)
                    : await api_tts_infer(ttsEngine, ttsSettings, text, audio.signal);
                if (encoded && isCurrent() && !audio.signal.aborted) player.enqueue(base64ToArrayBuffer(encoded));
            }).catch(() => {
                if (isCurrent() && !audio.signal.aborted) {
                    setLastError('Speech playback unavailable');
                    addToast({ title: 'TTS', color: 'warning' });
                }
            });
        }

        function onError(error: Error) {
            if (!isCurrent() || finished) return;
            setLastError(error.message);
            if (!content) reply.update({ role: CHAT_ROLE.AI, think: "", content: error.message });
            abort();
        }

        function onEvent({ event, data }: EventResponse) {
            if (!isCurrent() || finished) return;
            switch (event) {
                case STREAMING_EVENT_TYPE.CONVERSATION_ID:
                    conversationId.current = data;
                    break;
                case STREAMING_EVENT_TYPE.MESSAGE_ID:
                    messageId = data;
                    break;
                case STREAMING_EVENT_TYPE.THINK:
                    break;
                case STREAMING_EVENT_TYPE.TEXT: {
                    if (!data) break;
                    const start = content.length;
                    content += data;
                    renderReply();
                    if (!spoken) break;
                    for (let i = 0; i < data.length; i++) {
                        if (start + i - spokenUntil >= SENTIO_TTS_SENTENCE_LENGTH_MIN && SENTIO_TTS_PUNC.includes(data[i])) {
                            speakThrough(start + i + 1);
                        }
                    }
                    break;
                }
                case STREAMING_EVENT_TYPE.ACTION: {
                    const action = readChatAction(data);
                    if (action && !actions.some(item => item.actionId === action.actionId)) {
                        actions.push(action);
                        renderReply();
                    }
                    break;
                }
                case STREAMING_EVENT_TYPE.ERROR:
                    onError(new Error(data));
                    addToast({ title: data, color: 'danger' });
                    break;
                case STREAMING_EVENT_TYPE.TASK:
                    postProcess?.(conversationId.current, messageId, think, content);
                    break;
                case STREAMING_EVENT_TYPE.DONE:
                    finished = true;
                    reply.finish();
                    signal.removeEventListener('abort', reply.finish);
                    if (spoken) speakThrough(content.length);
                    postProcess?.(conversationId.current, messageId, think, content);
                    void speech.then(() => {
                        if (isCurrent()) {
                            player.setAwaitingReply(false);
                            setChatting(false);
                        }
                    });
                    break;
            }
        }

        if (transport) transport.stream(message, conversationId.current, signal, onEvent, onError);
        else api_agent_stream(agentEngine, agentSettings, message, conversationId.current, signal, onEvent, onError);
    }

    return { chat, abort, stopPlayback, chatting, lastError, conversationId };
}

function readChatAction(value: string): ChatAction | undefined {
    try {
        const { actionId, label, url } = JSON.parse(value) as ChatAction;
        if (typeof actionId !== 'string' || typeof label !== 'string' || typeof url !== 'string') return;
        if (new URL(url).protocol !== 'https:') return;
        return { actionId, label, url };
    } catch {
        // Ignore malformed action events while continuing the reply.
    }
}
