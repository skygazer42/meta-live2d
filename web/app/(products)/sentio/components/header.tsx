import { useContext, useEffect, useState } from "react";
import { LogoIcon } from "@/components/icons/logo";
import { Items } from "../items";
import { Link, Switch, addToast } from "@heroui/react";
import { MicrophoneIcon, ChatBubbleLeftRightIcon } from "@heroicons/react/24/outline";
import { useSentioChatModeStore, useChatRecordStore, useSentioAsrStore } from "@/lib/store/sentio";
import { CHAT_MODE } from "@/lib/protocol";
import { useTranslations } from 'next-intl';
import { SKYGAZER42_URL } from "@/lib/constants";
import { AvatarContext } from "../avatars/session";
import { useSentioSpeech } from "../speech";

function ChatModeSwitch() {
    const t = useTranslations('Products.sentio');
    const { chatMode, setChatMode } = useSentioChatModeStore();
    const { enable } = useSentioAsrStore();
    const clearChatRecord = useChatRecordStore(state => state.clearChatRecord);
    const onSelect = (isSelected: boolean) => {
        if (enable) {
            setChatMode(isSelected ? CHAT_MODE.IMMSERSIVE : CHAT_MODE.DIALOGUE)
            clearChatRecord();   
        } else {
            addToast({
                title: t('asrEnableTip'),
                color: "warning"
            })
        }
    }
    return (
        <Switch
            color="primary"
            aria-label={t('studio.immersiveMode')}
            title={t('studio.immersiveMode')}
            classNames={{ base: "sentio-mode-switch", wrapper: "sentio-mode-track", thumb: "sentio-mode-thumb", label: "sentio-mode-label" }}
            startContent={<MicrophoneIcon className="size-3.5" aria-hidden="true" />}
            endContent={<ChatBubbleLeftRightIcon className="size-3.5" aria-hidden="true" />}
            isSelected={chatMode == CHAT_MODE.IMMSERSIVE}
            onValueChange={onSelect}
        >
            {t('studio.immersiveMode')}
        </Switch>
    )
}

export function Header() {
    const t = useTranslations('Products.sentio');
    const avatar = useContext(AvatarContext);
    const player = useSentioSpeech();
    const [activity, setActivity] = useState<ReturnType<typeof player.getActivity>>('Idle');
    useEffect(() => {
        const timer = window.setInterval(() => setActivity(player.getActivity()), 250);
        return () => window.clearInterval(timer);
    }, [player]);
    const character = avatar?.displayed?.character ?? avatar?.requested.character;

    return (
        <header className="sentio-header pointer-events-auto z-10">
            <div className="sentio-identity">
                <Link href={SKYGAZER42_URL} isExternal aria-label="skygazer42" className="sentio-brand">
                    <LogoIcon className="size-8" />
                </Link>
                <div className="min-w-0">
                    <div className="sentio-title"><span>{t('enTitle')}</span><span className="sentio-studio-label">{t('studio.title')}</span></div>
                    <div className="sentio-character-status" role="status">
                        <span className="truncate">{character?.name ?? t('studio.noCharacter')}</span>
                        <span className="sentio-status-dot" data-active={activity !== 'Idle'} aria-hidden="true" />
                        <span className="shrink-0">{avatar?.isLoading ? t('loading') : t(`studio.activity.${activity}`)}</span>
                    </div>
                </div>
            </div>
            <nav className="sentio-header-actions" aria-label={t('studio.controls')}>
                <ChatModeSwitch />
                <Items />
            </nav>
        </header>
    )
}
