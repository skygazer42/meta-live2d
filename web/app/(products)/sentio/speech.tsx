'use client';

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocale } from 'next-intl';
import { createSpeechPlayer } from './speech-player';

const SpeechContext = createContext<ReturnType<typeof createSpeechPlayer> | null>(null);

export function SentioSpeechProvider({ children }: { children: ReactNode }) {
    const [player] = useState(createSpeechPlayer);
    useEffect(() => () => player.dispose(), [player]);
    return <SpeechContext.Provider value={player}>{children}</SpeechContext.Provider>;
}

export function useSentioSpeech() {
    const player = useContext(SpeechContext);
    if (!player) throw new Error('SentioSpeechProvider is required');
    return player;
}

export function SpeechPlaybackNotice({ className }: { className?: string }) {
    const player = useSentioSpeech();
    const status = useSyncExternalStore(player.subscribe, player.getStatus, player.getStatus);
    const chinese = useLocale().startsWith('zh');
    if (status === 'blocked') {
        return (
            <button type="button" className={className} onClick={() => void player.unlock()}>
                {chinese ? '恢复语音播放' : 'Resume audio'}
            </button>
        );
    }
    return status === 'error' ? (
        <span role="status" className={className}>{chinese ? '这段语音无法播放' : 'This audio could not be played'}</span>
    ) : null;
}
