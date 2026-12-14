import { create } from 'zustand';
import type { ChatMessage } from '../protocol';

interface Reply {
    update: (message: ChatMessage) => void;
    finish: () => void;
}

interface ChatRecordState {
    activeScope: string;
    chatRecord: ChatMessage[];
    transcript: string;
    setTranscript: (text: string) => void;
    setScope: (scope: string) => void;
    beginReply: (question: ChatMessage, placeholder: ChatMessage, cancel: () => void) => Reply;
    addChatRecord: (message: ChatMessage) => void;
    getLastRecord: () => ChatMessage | undefined;
    clearChatRecord: () => void;
}

const defaultScope = 'default';
const legacyKey = 'sentio-chat-record-storage';
const keyFor = (scope: string) => legacyKey + ':' + scope;

export function createChatRecordStore(getStorage: () => Pick<Storage, 'getItem' | 'setItem'> = () => localStorage) {
    const unsaved = new Map<string, ChatMessage[]>();

    function read(scope: string): ChatMessage[] {
        const pending = unsaved.get(scope);
        if (pending) return pending;
        try {
            const storage = getStorage();
            const current = storage.getItem(keyFor(scope));
            if (current !== null) {
                const parsed = JSON.parse(current);
                return Array.isArray(parsed) ? parsed : [];
            }

            const legacy = JSON.parse(storage.getItem(legacyKey) ?? 'null')?.state;
            const records = legacy?.chatRecordByScope
                ? legacy.chatRecordByScope[scope]
                : scope === defaultScope ? legacy?.chatRecord : null;
            return Array.isArray(records) ? records : [];
        } catch {
            return [];
        }
    }

    return create<ChatRecordState>()((set, get) => {
        let interrupt: (() => void) | undefined;

        function persist(activeScope: string, chatRecord: ChatMessage[]) {
            try {
                getStorage().setItem(keyFor(activeScope), JSON.stringify(chatRecord));
                unsaved.delete(activeScope);
            } catch {
                // Keep this tab usable when the browser blocks storage.
                unsaved.set(activeScope, chatRecord);
            }
        }

        function save(change: (records: ChatMessage[]) => ChatMessage[]) {
            interrupt?.();
            const state = get();
            const chatRecord = change(state.chatRecord);
            persist(state.activeScope, chatRecord);
            set({ chatRecord, transcript: '' });
        }

        function beginReply(question: ChatMessage, placeholder: ChatMessage, cancel: () => void): Reply {
            interrupt?.();
            const { activeScope, chatRecord } = get();
            const prefix = [...chatRecord, question];
            save(() => [...prefix, placeholder]);
            let latest = placeholder;
            let saved = placeholder;
            let frame: number | undefined;
            let timer: ReturnType<typeof setTimeout> | undefined;
            let closed = false;

            function publish() {
                frame = undefined;
                if (get().chatRecord.at(-1) !== latest) set({ chatRecord: [...prefix, latest] });
            }

            function checkpoint() {
                clearTimeout(timer);
                timer = undefined;
                if (frame !== undefined) cancelAnimationFrame(frame);
                publish();
                if (saved === latest) return;
                persist(activeScope, get().chatRecord);
                saved = latest;
            }

            function onVisibilityChange() {
                if (document.hidden) checkpoint();
            }

            function finish() {
                if (closed) return;
                closed = true;
                interrupt = undefined;
                if (typeof window !== 'undefined') {
                    window.removeEventListener('pagehide', checkpoint);
                    document.removeEventListener('visibilitychange', onVisibilityChange);
                }
                // A new turn can interrupt before the first token arrives.
                if (latest === placeholder) {
                    set({ chatRecord: prefix });
                    persist(activeScope, prefix);
                } else checkpoint();
            }

            interrupt = () => {
                finish();
                cancel();
            };
            if (typeof window !== 'undefined') {
                window.addEventListener('pagehide', checkpoint);
                document.addEventListener('visibilitychange', onVisibilityChange);
            }

            return {
                update(message) {
                    if (closed) return;
                    const first = latest === placeholder;
                    latest = message;
                    // Show the first token immediately. A background tab may suspend animation frames.
                    if (first) publish();
                    else frame ??= requestAnimationFrame(publish);
                    timer ??= setTimeout(checkpoint, 1000);
                },
                finish,
            };
        }

        return {
            activeScope: defaultScope,
            chatRecord: [],
            transcript: '',
            setTranscript(text) {
                if (text !== get().transcript) set({ transcript: text });
            },
            beginReply,
            setScope(scope) {
                interrupt?.();
                const activeScope = scope || defaultScope;
                set({ activeScope, chatRecord: read(activeScope), transcript: '' });
            },
            addChatRecord: (message) => save(records => [...records, message]),
            getLastRecord: () => get().chatRecord.at(-1),
            clearChatRecord: () => save(() => []),
        };
    });
}

export const useChatRecordStore = createChatRecordStore();
