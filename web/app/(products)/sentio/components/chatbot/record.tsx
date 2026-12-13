'use client'

import { useRef, useLayoutEffect, useState, memo } from 'react';
import { UserIcon, SparklesIcon, ChevronDownIcon } from '@heroicons/react/24/outline';
import { useChatRecordStore, useSentioBasicStore } from '@/lib/store/sentio';
import { CHAT_ROLE, ChatMessage } from '@/lib/protocol';
import { Card, CardBody, Spinner } from '@heroui/react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm'
import { useTranslations } from 'next-intl';
import clsx from 'clsx';

const ChatThink = memo(function ChatThink({message, thinking}: {message: string, thinking: boolean}) {
    const t = useTranslations('Products.sentio');
    const showThink = useSentioBasicStore(state => state.showThink);
    if (!showThink) return thinking ? (
        <div className="sentio-thinking" role="status"><Spinner color="primary" size="sm" /><span>{t('thinking')}</span></div>
    ) : null;

    return (
        <details className="sentio-thought" open={thinking}>
            <summary><SparklesIcon className="size-4" aria-hidden="true" /><span>{t(thinking ? 'thinking' : 'studio.thoughtProcess')}</span><ChevronDownIcon className="sentio-thought-chevron size-3.5" aria-hidden="true" /></summary>
            <Markdown className="sentio-prose sentio-thought-prose" remarkPlugins={[remarkGfm]}>
                {message.replace(/\\n/g, "  \n")}
            </Markdown>
        </details>
    )
});

ChatThink.displayName = 'ChatThink';

const MessageRow = memo(function MessageRow({ message, thinking, draft }: { message: ChatMessage; thinking: boolean; draft?: boolean }) {
    const t = useTranslations('Products.sentio');
    const human = message.role === CHAT_ROLE.HUMAN;
    return (
        <div data-message="">
            <div className={clsx("sentio-message-row flex flex-col gap-2 items-start", human && "justify-end")}>
                <div className={clsx("sentio-message-author flex items-center gap-2", human && "self-end")}>
                    {human ? <UserIcon className="size-3.5" aria-hidden="true" /> : <SparklesIcon className="size-3.5 text-primary" aria-hidden="true" />}
                    <span>{human ? t('studio.you') : t('enTitle')}</span>
                </div>
                <Card className={clsx("sentio-message max-w-full", human && "sentio-message-human self-end")} shadow="none">
                    <CardBody className="flex flex-col gap-3 px-4 py-3">
                        {!human && message.think && <ChatThink message={message.think} thinking={thinking} />}
                        {draft ? <p className="sentio-prose">{message.content}</p> :
                            <Markdown className="sentio-prose" remarkPlugins={[remarkGfm]}>{message.content.replace(/\\n/g, "  \n")}</Markdown>}
                        {message.actions?.map(action => (
                            <a key={action.actionId} href={action.url} target="_blank" rel="noreferrer"
                                className="sentio-message-link self-start rounded-lg px-3 py-2 text-sm font-medium">
                                {action.label}
                            </a>
                        ))}
                    </CardBody>
                </Card>
            </div>
        </div>
    );
});

const pageSize = 20;

export function ChatRecord({ className }: { className?: string }) {
    const scope = useChatRecordStore(state => state.activeScope);
    return <History key={scope} className={className} />;
}

function History({ className }: { className?: string }) {
    const t = useTranslations('Products.sentio');
    const chatbotRef = useRef<HTMLDivElement>(null);
    const chatRecord = useChatRecordStore(state => state.chatRecord);
    const transcript = useChatRecordStore(state => state.transcript);
    // A null offset follows the newest page. Pin the first visible page while reading.
    const [offset, setOffset] = useState<number | null>(null);
    const newest = Math.max(0, chatRecord.length - pageSize);
    const start = offset === null ? newest : Math.min(offset, newest);
    const anchor = useRef<{ node: Element; top: number } | null>(null);

    function loadEarlier() {
        const row = chatbotRef.current?.querySelector('[data-message]');
        if (!start || !row || anchor.current) return;
        anchor.current = { node: row, top: row.getBoundingClientRect().top };
        setOffset(Math.max(0, start - pageSize));
    }

    useLayoutEffect(() => {
        const log = chatbotRef.current;
        if (!log) return;
        if (!chatRecord.length && !transcript) {
            setOffset(null);
        } else if (anchor.current) {
            const { node, top } = anchor.current;
            if (node.isConnected) log.scrollTop += node.getBoundingClientRect().top - top;
        } else if (offset === null) {
            log.scrollTop = log.scrollHeight;
        }
        anchor.current = null;
    }, [chatRecord, transcript, offset, start]);

    return (
        <div className={clsx('sentio-records flex flex-col w-full space-y-4 p-3 overflow-y-auto z-10', className)}
            ref={chatbotRef} role="log" aria-label={t('studio.conversation')} aria-live="polite"
            onScroll={({ currentTarget: log }) => {
                if (log.scrollHeight - log.clientHeight - log.scrollTop < 24) setOffset(null);
                else if (log.scrollTop <= 8 && start > 0) loadEarlier();
                else if (offset === null) setOffset(start);
            }}>
            {start > 0 && (
                <button type="button" className="sentio-earlier" onClick={loadEarlier}>
                    {t('studio.earlierMessages')}
                </button>
            )}
            {chatRecord.slice(start).map((message, index) => (
                <MessageRow key={start + index} message={message}
                    thinking={!message.content && start + index === chatRecord.length - 1} />
            ))}
            {transcript && <MessageRow draft message={{ role: CHAT_ROLE.HUMAN, think: '', content: transcript }} thinking={false} />}
        </div>
    )
}
