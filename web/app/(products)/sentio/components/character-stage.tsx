'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Spinner } from '@heroui/react';
import { useTranslations } from 'next-intl';
import type { ResourceModel } from '@/lib/protocol';
import { AVATARS, isAvatarImplementation } from '../avatars/catalog';
import { useSentioSpeech } from '../speech';

interface Props {
    implementation: string;
    character: ResourceModel | null;
    getMouthOpen: () => number;
    background?: ResourceModel | null;
    loadingPreview?: ResourceModel | null;
    portraitOnError?: boolean;
    className?: string;
    requestKey?: object;
    onReady?: () => void;
    onError?: (error: Error) => void;
}

export function CharacterStage({
    implementation, character, getMouthOpen, background, loadingPreview, portraitOnError = false, className, requestKey, onReady, onError,
}: Props) {
    const t = useTranslations('Products.sentio.avatar');
    const { getActivity } = useSentioSpeech();
    const container = useRef<HTMLDivElement>(null);
    const callbacks = useRef({ getMouthOpen, onReady, onError });
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState<{
        implementation: string;
        character: ResourceModel | null;
        requestKey?: object;
        attempt: number;
        failed: boolean;
        errorMessage?: string;
    }>();

    useEffect(() => {
        callbacks.current = { getMouthOpen, onReady, onError };
    }, [getMouthOpen, onReady, onError]);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        const { onReady, onError } = callbacks.current;
        const finish = (failed: boolean, errorMessage?: string) => {
            window.clearTimeout(timeout);
            document.removeEventListener('visibilitychange', scheduleTimeout);
            setResult({ implementation, character, requestKey, attempt, failed, errorMessage });
        };
        const fail = (error: Error) => {
            if (signal.aborted) return;
            if (!portraitOnError || !character?.link) console.error('[Sentio Avatar] Load failed:', error);
            controller.abort();
            finish(true, error.message);
            onError?.(error);
        };
        const ready = () => {
            if (signal.aborted) return;
            finish(false);
            onReady?.();
        };
        let timeout: number | undefined;
        const scheduleTimeout = () => {
            window.clearTimeout(timeout);
            if (!document.hidden && !signal.aborted) {
                timeout = window.setTimeout(() => fail(new Error('Avatar load timed out')), 20_000);
            }
        };
        document.addEventListener('visibilitychange', scheduleTimeout);
        scheduleTimeout();

        if (!isAvatarImplementation(implementation)) {
            fail(new Error('Unknown avatar implementation'));
        } else if (!character) {
            ready();
        } else {
            const host = container.current!;
            AVATARS[implementation].load().then(({ mount }) => {
                if (signal.aborted) return;
                return mount({
                    container: host,
                    character,
                    getMouthOpen: () => callbacks.current.getMouthOpen(),
                    getActivity,
                    signal,
                    onReady: ready,
                    onError: fail,
                });
            }).catch(error => fail(error instanceof Error ? error : new Error(String(error))));
        }

        return () => {
            window.clearTimeout(timeout);
            document.removeEventListener('visibilitychange', scheduleTimeout);
            controller.abort();
        };
    }, [implementation, character, requestKey, attempt, getActivity, portraitOnError]);

    const current = result?.implementation === implementation &&
        result.character === character && result.requestKey === requestKey && result.attempt === attempt ? result : undefined;
    const preview = current?.failed ? character : loadingPreview || character;
    const usingPortrait = Boolean(portraitOnError && preview?.link);
    const showStatus = (!current || current.failed) && !usingPortrait;

    return (
        <div className={className || 'absolute inset-0'}>
            {background && (background.link.endsWith('.mp4') ? (
                <video
                    className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                    autoPlay muted loop playsInline src={background.link} aria-hidden="true"
                />
            ) : (
                <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-cover bg-center"
                    style={{ backgroundImage: `url('${background.link}')` }}
                />
            ))}
            {(!current || current.failed) && preview && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.link} alt="" data-avatar-portrait={current?.failed && usingPortrait ? 'fallback' : 'preview'}
                    className="sentio-avatar-visual pointer-events-none absolute inset-0 h-full w-full object-contain" />
            )}
            <div ref={container} className="sentio-avatar-visual absolute inset-0" aria-hidden="true" />
            {showStatus && (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                    {current?.failed ? (
                        <div className="pointer-events-auto flex flex-col items-center gap-2 rounded-xl bg-black/75 p-3 text-center text-sm text-white" role="alert">
                            <p>{t(!isAvatarImplementation(implementation) ? 'invalid' : 'loadFailed')}</p>
                            {current.errorMessage && <p className="max-w-xs text-xs text-white/70">{current.errorMessage}</p>}
                            <Button size="sm" onPress={() => setAttempt(attempt + 1)}>{t('retry')}</Button>
                        </div>
                    ) : <Spinner size="sm" label={t('loading')} />}
                </div>
            )}
        </div>
    );
}
