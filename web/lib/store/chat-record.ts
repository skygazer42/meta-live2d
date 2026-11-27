import { create } from 'zustand';
import type { ChatMessage } from '../protocol';

interface ChatRecordState {
    activeScope: string;
    chatRecord: ChatMessage[];
    setScope: (scope: string) => void;
    addChatRecord: (message: ChatMessage) => void;
    getLastRecord: () => ChatMessage | undefined;
    updateLastRecord: (message: ChatMessage) => void;
    deleteLastRecord: () => void;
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
        function save(chatRecord: ChatMessage[]) {
            const { activeScope } = get();
            try {
                getStorage().setItem(keyFor(activeScope), JSON.stringify(chatRecord));
                unsaved.delete(activeScope);
            } catch {
                // Keep this tab usable when the browser blocks storage.
                unsaved.set(activeScope, chatRecord);
            }
            set({ chatRecord });
        }

        return {
            activeScope: defaultScope,
            chatRecord: [],
            setScope(scope) {
                const activeScope = scope || defaultScope;
                set({ activeScope, chatRecord: read(activeScope) });
            },
            addChatRecord: (message) => save([...get().chatRecord, message]),
            getLastRecord: () => get().chatRecord.at(-1),
            updateLastRecord: (message) => save([...get().chatRecord.slice(0, -1), message]),
            deleteLastRecord: () => save(get().chatRecord.slice(0, -1)),
            clearChatRecord: () => save([]),
        };
    });
}

export const useChatRecordStore = createChatRecordStore();
