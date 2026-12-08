'use client'

import { useEffect, useRef, useState } from "react";
import { AvatarSession } from './avatars/session';
import { AVATARS, isAvatarImplementation } from './avatars/catalog';
import type { AvatarSelection } from './avatars/selection';
import { SentioSpeechProvider, SpeechPlaybackNotice } from './speech';
import ChatBot from './components/chatbot';
import { Header } from './components/header';
import { useAppConfig } from "./hooks/appConfig";
import { Spinner } from "@heroui/react";
import { api_common_get_app_config } from "@/lib/api/server";
import { useChatRecordStore, useSentioCharacterStore, type AvatarCharacters } from "@/lib/store/sentio";


export default function App({ appId }: { appId?: string }) {
    return <SentioApp key={appId ? `app:${appId}` : 'standalone'} appId={appId} />;
}

function SentioApp({ appId }: { appId?: string }) {
    const { setAppConfig } = useAppConfig();
    const [avatar, setAvatar] = useState<{ initial: AvatarSelection; characters: AvatarCharacters }>();
    const [loadError, setLoadError] = useState<string | null>(null);
    const setAppConfigRef = useRef(setAppConfig);

    useEffect(() => {
        setAppConfigRef.current = setAppConfig;
    }, [setAppConfig]);

    useEffect(() => {
        let disposed = false;

        const initializeApp = async () => {
            useChatRecordStore.getState().setScope(appId || 'default');
            let config = null;
            if (appId) {
                config = await api_common_get_app_config(appId);
            } else {
                await useSentioCharacterStore.persist?.rehydrate();
            }
            if (disposed) return;
            if (appId && !config) {
                setLoadError(`应用 ${appId} 不存在或加载失败`);
                return;
            }
            setAppConfigRef.current(config);
            const stored = useSentioCharacterStore.getState();
            const implementation = config ? config.ext?.avatar_implementation ?? 'live2d' : stored.implementation;
            const characters = config ? {} : stored.characters;
            const fromConfig = config ? config.character : characters[stored.implementation];
            const character = fromConfig ?? (
                isAvatarImplementation(implementation) ? AVATARS[implementation].defaultCharacter : null
            );
            setAvatar({ initial: { implementation, character }, characters });
        };

        void initializeApp();

        return () => {
            disposed = true;
        };
    }, [appId]);

    if (loadError) {
        return (
            <div className='flex min-h-screen w-full items-center justify-center p-6'>
                <div className='w-full max-w-md rounded-2xl bg-black/70 p-6 text-white shadow-2xl backdrop-blur'>
                    <p className='text-lg font-semibold'>应用加载失败</p>
                    <p className='mt-2 text-sm text-white/80'>{loadError}</p>
                </div>
            </div>
        );
    }

    if (!avatar) {
        return <Spinner className="h-screen w-screen" color="secondary" size="lg" variant="wave" />;
    }

    return (
        <div className="sentio-shell relative h-full w-full">
            <SentioSpeechProvider>
                <AvatarSession {...avatar} persistChoice={!appId}>
                    <div className="sentio-overlay pointer-events-none relative flex h-full w-full flex-col">
                        <Header />
                        <ChatBot />
                    </div>
                    <SpeechPlaybackNotice className="sentio-playback-notice absolute bottom-28 left-1/2 z-20 -translate-x-1/2 rounded-xl px-4 py-2 text-sm" />
                </AvatarSession>
            </SentioSpeechProvider>
        </div>
    );
}
