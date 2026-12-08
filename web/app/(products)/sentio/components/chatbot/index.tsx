'use client'

import { memo } from "react";
import { useTranslations } from "next-intl";
import { CHAT_MODE, APP_TYPE, IFER_TYPE } from "@/lib/protocol";
import { ChatRecord } from "./record";
import { ChatInput, ChatVadInput, ChatStreamInput } from "./input";
import { 
    useSentioChatModeStore, 
    useSentioThemeStore,
    useSentioAsrStore
} from "@/lib/store/sentio";

function FreedomChatBot() {
    const t = useTranslations('Products.sentio');
    const { chatMode } = useSentioChatModeStore();
    const { infer_type } = useSentioAsrStore();

    return (
        <div className="sentio-conversation pointer-events-none z-10">
            <ChatRecord />
            <div className="sentio-composer-dock pointer-events-auto">
                {chatMode == CHAT_MODE.IMMSERSIVE ? (infer_type == IFER_TYPE.NORMAL ? <ChatVadInput/> : <ChatStreamInput />) : <ChatInput />}
                <p className="sentio-composer-hint">{t('studio.composerHint')}<span aria-hidden="true">·</span><kbd>Ctrl+M</kbd><span>{t('studio.micShortcut')}</span></p>
            </div>
        </div>
    )
}

function ChatBot() {
    const { theme } = useSentioThemeStore();
    switch (theme) {
        case APP_TYPE.FREEDOM:
            return <FreedomChatBot />
        default:
            return <FreedomChatBot />
    }
}

export default memo(ChatBot);
