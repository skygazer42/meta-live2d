'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Spinner } from '@heroui/react';
import { useTranslations } from 'next-intl';
import type { ResourceModel } from '@/lib/protocol';
import { AVATARS, isAvatarImplementation } from '../avatars/catalog';

interface Props {
    implementation: string;
    character: ResourceModel | null;
    getMouthOpen: () => number;
    background?: ResourceModel | null;
    loadingPreview?: ResourceModel | null;
    className?: string;
    requestKey?: object;
    onReady?: () => void;
    onError?: (error: Error) => void;
}

export function CharacterStage({
    implementation, character, getMouthOpen, background, loadingPreview, className, requestKey, onReady, onError,
}: Props) {
    const t = useTranslations('Products.sentio.avatar');
    const container = useRef<HTMLDivElement>(null);
    const callbacks = useRef({ getMouthOpen, onReady, onError });
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState<{
        implementation: string;
        character: ResourceModel | null;
        requestKey?: object;
        attempt: number;
        failed: boolean;
    }>();

    useEffect(() => {
        callbacks.current = { getMouthOpen, onReady, onError };
    }, [getMouthOpen, onReady, onError]);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        const { onReady, onError } = callbacks.current;
        const finish = (failed: boolean) => {
            clearTimeout(timeout);
            setResult({ implementation, character, requestKey, attempt, failed });
        };
        const fail = (error: Error) => {
            if (signal.aborted) return;
            controller.abort();
            finish(true);
            onError?.(error);
        };
        const ready = () => {
            if (signal.aborted) return;
            finish(false);
            onReady?.();
        };
        const timeout = window.setTimeout(() => fail(new Error('Avatar load timed out')), 20_000);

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
                    signal,
                    onReady: ready,
                    onError: fail,
                });
            }).catch(error => fail(error instanceof Error ? error : new Error(String(error))));
        }

        return () => {
            clearTimeout(timeout);
            controller.abort();
        };
    }, [implementation, character, requestKey, attempt]);

    const current = result?.implementation === implementation &&
        result.character === character && result.requestKey === requestKey && result.attempt === attempt ? result : undefined;
    const preview = current?.failed ? character : loadingPreview || character;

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
                <img src={preview.link} alt="" className="pointer-events-none absolute inset-0 h-full w-full object-contain" />
            )}
            <div ref={container} className="absolute inset-0" aria-hidden="true" />
            {(!current || current.failed) && (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                    {current?.failed ? (
                        <div className="pointer-events-auto flex flex-col items-center gap-2 rounded-xl bg-black/75 p-3 text-center text-sm text-white" role="alert">
                            <p>{t(!isAvatarImplementation(implementation) ? 'invalid' : 'loadFailed')}</p>
                            <Button size="sm" onPress={() => setAttempt(attempt + 1)}>{t('retry')}</Button>
                        </div>
                    ) : <Spinner size="sm" label={t('loading')} />}
                </div>
            )}
        </div>
    );
}
