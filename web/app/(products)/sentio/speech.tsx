'use client';

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocale } from 'next-intl';
import type { AvatarActivity } from '@/lib/live2d/src/lappmodel';
import { createSpeechPlayer } from './speech-player';

type VoiceInput = 'Idle' | 'Listening' | 'Thinking';

function createSpeechSession() {
    const player = createSpeechPlayer();
    let input: { phase: VoiceInput } = { phase: 'Idle' };
    let awaitingReply = false;
    return {
        ...player,
        setVoiceInput: (phase: VoiceInput) => {
            const current = { phase };
            input = current;
            return () => {
                if (input === current) input = { phase: 'Idle' };
            };
        },
        setAwaitingReply: (waiting: boolean) => { awaitingReply = waiting; },
        getActivity: (): AvatarActivity => {
            if (input.phase === 'Listening') return 'Listening';
            if (player.isSpeaking()) return 'Speaking';
            if (input.phase === 'Thinking' || awaitingReply || player.getStatus() === 'playing') return 'Thinking';
            return 'Idle';
        },
    };
}

const SpeechContext = createContext<ReturnType<typeof createSpeechSession> | null>(null);

export function SentioSpeechProvider({ children }: { children: ReactNode }) {
    const [player] = useState(createSpeechSession);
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
