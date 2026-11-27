'use client';

import { createContext, useEffect, useReducer, type ReactNode } from 'react';
import { addToast } from '@heroui/react';
import { useTranslations } from 'next-intl';
import type { ResourceModel } from '@/lib/protocol';
import { useSentioBackgroundStore, useSentioBasicStore, useSentioCharacterStore, type AvatarCharacters } from '@/lib/store/sentio';
import { CharacterStage } from '../components/character-stage';
import { useSentioSpeech } from '../speech';
import { AVATARS, isAvatarImplementation, type AvatarImplementation } from './catalog';
import { updateAvatarSelection, type AvatarSelection } from './selection';

export const AvatarContext = createContext<{
    requested: AvatarSelection;
    displayed: AvatarSelection | null;
    isLoading: boolean;
    selectImplementation: (implementation: AvatarImplementation) => void;
    selectCharacter: (implementation: AvatarImplementation, character: ResourceModel | null) => void;
} | null>(null);

interface Props {
    initial: AvatarSelection;
    characters: AvatarCharacters;
    persistChoice: boolean;
    children: ReactNode;
}

export function AvatarSession({ initial, characters, persistChoice, children }: Props) {
    const [state, dispatch] = useReducer(updateAvatarSelection, { requested: initial, displayed: null, characters });
    const { requested, displayed, failed } = state;
    const t = useTranslations('Products.sentio.avatar');
    const lipFactor = useSentioBasicStore(state => state.lipFactor);
    const background = useSentioBackgroundStore(state => state.background);
    const player = useSentioSpeech();

    useEffect(() => {
        if (persistChoice && displayed && isAvatarImplementation(displayed.implementation)) {
            useSentioCharacterStore.getState().saveCharacter(displayed.implementation, state.characters);
        }
    }, [displayed, persistChoice, state.characters]);

    useEffect(() => {
        if (failed && failed !== requested) addToast({ title: t('switchFailed'), color: 'warning' });
    }, [failed, requested, t]);

    const selectCharacter = (implementation: AvatarImplementation, character: ResourceModel | null) => {
        dispatch({ type: 'select', selection: { implementation, character } });
    };
    const selectImplementation = (implementation: AvatarImplementation) => {
        const character = state.characters[implementation] ?? AVATARS[implementation].defaultCharacter;
        selectCharacter(implementation, character);
    };

    return (
        <AvatarContext.Provider value={{
            requested,
            displayed,
            isLoading: requested !== failed && (requested !== displayed || !!failed),
            selectImplementation,
            selectCharacter,
        }}>
            <CharacterStage
                requestKey={requested}
                implementation={requested.implementation}
                character={requested.character}
                getMouthOpen={() => player.mouthOpen(lipFactor)}
                background={background}
                loadingPreview={displayed?.character}
                onReady={() => dispatch({ type: 'ready', selection: requested })}
                onError={() => dispatch({ type: 'fail', selection: requested })}
            />
            {children}
        </AvatarContext.Provider>
    );
}
