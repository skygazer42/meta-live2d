'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Spinner } from '@heroui/react';
import { ChevronDownIcon } from '@heroicons/react/24/solid';
import { createWidgetTransport, getWidgetConfig, type WidgetConfig } from '@/lib/api/widget';
import { useChatRecordStore } from '@/lib/store/sentio';
import { CharacterStage } from './components/character-stage';
import { WidgetConversation } from './components/chatbot/widget-conversation';
import { ChatRecord } from './components/chatbot/record';
import { SentioSpeechProvider, SpeechPlaybackNotice, useSentioSpeech } from './speech';

const channel = 'sentio-widget';

export default function ProjectWidget({ appId, hostOrigin }: { appId: string; hostOrigin: string | null }) {
    const t = useTranslations('Products.sentio.widget');
    const [open, setOpen] = useState(!hostOrigin);
    const [historyReady, setHistoryReady] = useState(false);
    const [config, setConfig] = useState<WidgetConfig>();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [disposed, setDisposed] = useState(false);
    const pageId = useRef<string>();
    const getPageId = useCallback(() => pageId.current, []);

    function toggle(next: boolean) {
        if (!hostOrigin || window.parent === window) {
            setOpen(next);
            return;
        }
        window.parent.postMessage({ channel, type: next ? 'expand' : 'collapse' }, hostOrigin);
    }

    useEffect(() => {
        if (!hostOrigin || window.parent === window) return;
        function receive(event: MessageEvent) {
            if (event.source !== window.parent || event.origin !== hostOrigin || event.data?.channel !== channel) return;
            if (event.data.type === 'dispose') setDisposed(true);
            if (event.data.type !== 'state' || typeof event.data.open !== 'boolean') return;
            const id = event.data.pageId;
            pageId.current = typeof id === 'string' && id.length <= 128 ? id : undefined;
            setOpen(event.data.open);
        }
        window.addEventListener('message', receive);
        window.parent.postMessage({ channel, type: 'ready' }, hostOrigin);
        return () => window.removeEventListener('message', receive);
    }, [hostOrigin]);

    useEffect(() => {
        if (disposed) return;
        const controller = new AbortController();
        setFailed(false);
        void getWidgetConfig(appId, controller.signal).then(result => {
            if (controller.signal.aborted) return;
            if (hostOrigin && !result.widget.allowed_origins.includes(hostOrigin)) {
                setFailed(true);
                return;
            }
            setConfig(result);
        }).catch(() => {
            if (!controller.signal.aborted) setFailed(true);
        });
        return () => controller.abort();
    }, [appId, hostOrigin, attempt, disposed]);

    useEffect(() => {
        if (historyReady || !config || disposed) return;
        useChatRecordStore.getState().setScope('widget:' + (hostOrigin ?? window.location.origin) + ':' + appId);
        setHistoryReady(true);
    }, [appId, config, disposed, hostOrigin, open, historyReady]);

    if (disposed) return null;
    if (failed) {
        return (
            <div className="fixed inset-0 grid place-content-center gap-2 rounded-2xl border border-default-200 bg-content1 p-3 text-center text-xs">
                <span role="alert">{t('unavailable')}</span>
                <Button size="sm" onPress={() => setAttempt(value => value + 1)}>{t('retry')}</Button>
            </div>
        );
    }
    if (!config) return <Spinner className="fixed inset-0 m-auto" size="sm" label={t('loading')} />;

    return (
        <SentioSpeechProvider>
            <WidgetPanel appId={appId} hostOrigin={hostOrigin} config={config} open={open} historyReady={historyReady}
                getPageId={getPageId} toggle={toggle} />
        </SentioSpeechProvider>
    );
}

function WidgetPanel({ appId, hostOrigin, config, open, historyReady, getPageId, toggle }: {
    appId: string;
    hostOrigin: string | null;
    config: WidgetConfig;
    open: boolean;
    historyReady: boolean;
    getPageId: () => string | undefined;
    toggle: (open: boolean) => void;
}) {
    const t = useTranslations('Products.sentio.widget');
    const player = useSentioSpeech();
    const hasMessages = useChatRecordStore(state => state.chatRecord.length > 0);
    const transport = useMemo(
        () => createWidgetTransport(
            appId, hostOrigin ?? window.location.origin, getPageId, config.tts_enable && config.ext.sound !== false,
        ),
        [appId, hostOrigin, getPageId, config],
    );
    const launcher = useRef<HTMLButtonElement>(null);
    const close = useRef<HTMLButtonElement>(null);
    const focused = useRef(false);
    const reportBubble = useCallback((visible: boolean) => {
        if (hostOrigin && window.parent !== window) window.parent.postMessage({ channel, type: 'bubble', visible }, hostOrigin);
    }, [hostOrigin]);
    useEffect(() => {
        if (focused.current) (open ? close : launcher).current?.focus();
    }, [open]);

    return (
        <div className={open ? `widget-panel ${hasMessages ? 'has-messages' : 'is-welcome'} fixed inset-0 flex flex-col overflow-hidden text-foreground` : 'fixed inset-0'}
            onKeyDown={event => {
                if (event.key === 'Escape' && open) {
                    focused.current = true;
                    toggle(false);
                }
            }}>
            {open && <div className="widget-panel-header">
                <div className={open ? 'widget-panel-avatar' : 'absolute inset-0'}>
                    <CharacterStage
                        implementation={config.ext.avatar_implementation ?? 'live2d'}
                        character={config.character}
                        portraitOnError
                        getMouthOpen={() => player.mouthOpen(config.ext.lip_factor ?? 5)}
                    />
                </div>
                {open && (
                    <>
                        <div className="min-w-0 flex-1">
                            <span className="widget-panel-eyebrow">SKYGAZER COMPANION</span>
                            <h1 className="widget-panel-title">{config.widget.title}</h1>
                        </div>
                        <button ref={close} type="button" aria-label={t('collapse')}
                            className="widget-panel-collapse"
                            onClick={() => { focused.current = true; toggle(false); }}>
                            <ChevronDownIcon className="size-5" aria-hidden="true" />
                        </button>
                    </>
                )}
            </div>}
            {historyReady && <section className={open ? 'flex min-h-0 flex-1 flex-col' : 'absolute inset-0'} aria-label={config.widget.title}>
                {open && <p className="widget-panel-welcome">{config.widget.welcome}</p>}
                {open && <ChatRecord className="widget-panel-history min-h-0 flex-1" />}
                {open && <SpeechPlaybackNotice className="self-start px-4 pb-2 text-xs text-primary" />}
                <WidgetConversation active={historyReady} transport={transport} asrEnabled={config.asr_enable}
                    compact={!open} onExpand={() => { focused.current = true; toggle(true); }} onBubble={reportBubble}
                    avatar={<CharacterStage implementation={config.ext.avatar_implementation ?? 'live2d'} character={config.character}
                        portraitOnError getMouthOpen={() => player.mouthOpen(config.ext.lip_factor ?? 5)} />} />
            </section>}
        </div>
    );
}
