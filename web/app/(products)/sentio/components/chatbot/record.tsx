'use client'

import { useRef, useEffect, memo } from 'react';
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
    const { showThink } = useSentioBasicStore();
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

export const ChatRecord = ({ className }: { className?: string }) => {
    const t = useTranslations('Products.sentio');
    const chatbotRef = useRef<HTMLDivElement>(null);
    const chatRecord = useChatRecordStore(state => state.chatRecord);
    useEffect(() => {
        // 聊天滚动条到底部
        chatbotRef.current.scrollTop = chatbotRef.current.scrollHeight + 100;
    }, [chatRecord]);

    return (
        <div className={clsx('sentio-records flex flex-col w-full space-y-4 p-3 overflow-y-auto z-10', className)} ref={chatbotRef} role="log" aria-label={t('studio.conversation')} aria-live="polite">
            {
                chatRecord.map((message: ChatMessage, index: number) => (
                    <div key={index}>
                        <div className={clsx(
                            "sentio-message-row flex flex-col gap-2 items-start",
                            message.role == CHAT_ROLE.HUMAN ? "justify-end" : ""
                        )}>
                            <div className={clsx(
                                "sentio-message-author flex items-center gap-2",
                                message.role == CHAT_ROLE.HUMAN ? "self-end" : ""
                            )}>
                                {message.role == CHAT_ROLE.HUMAN ? <UserIcon className='size-3.5' aria-hidden="true" /> : <SparklesIcon className='size-3.5 text-primary' aria-hidden="true" />}
                                <span>{message.role == CHAT_ROLE.HUMAN ? t('studio.you') : t('enTitle')}</span>
                            </div>
                            <Card className={clsx(
                                "sentio-message max-w-full",
                                message.role == CHAT_ROLE.HUMAN ? "sentio-message-human self-end" : ""
                                )}
                                shadow="none"
                            >
                                <CardBody className='flex flex-col gap-3 px-4 py-3'>
                                    {/* 思考内容展示 */
                                        message.role == CHAT_ROLE.AI &&
                                        message.think && <ChatThink message={message.think} thinking={message.content.length == 0 && index == chatRecord.length - 1}/>
                                    }
                                    {/* 回复内容展示 */}
                                    {/*这里将\n替换为 两个空格 + \n 是为了兼容Markdown的语法 */}
                                    <Markdown className="sentio-prose" remarkPlugins={[remarkGfm]}>{message.content.replace(/\\n/g, "  \n")}</Markdown>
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
                ))
            }
        </div>
    )
}
