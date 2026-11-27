import type { ResourceModel } from '@/lib/protocol';
import type { AvatarCharacters } from '@/lib/store/sentio';

export interface AvatarSelection {
    implementation: string;
    character: ResourceModel | null;
}

export interface AvatarSelectionState {
    requested: AvatarSelection;
    displayed: AvatarSelection | null;
    characters: AvatarCharacters;
    failed?: AvatarSelection;
}

type SelectionAction = { type: 'select' | 'ready' | 'fail'; selection: AvatarSelection };

export function updateAvatarSelection(state: AvatarSelectionState, { type, selection }: SelectionAction): AvatarSelectionState {
    if (type === 'select') {
        const { implementation, character } = state.requested;
        if (selection.implementation === implementation &&
            selection.character?.resource_id === character?.resource_id &&
            selection.character?.link === character?.link &&
            selection.character?.name === character?.name &&
            state.failed !== state.requested) return state;
        return { ...state, requested: selection, failed: undefined };
    }

    if (selection !== state.requested) return state;
    if (type === 'fail') {
        return { ...state, failed: selection, requested: state.displayed ?? selection };
    }
    if (state.displayed === selection && !state.failed) return state;
    return {
        requested: selection,
        displayed: selection,
        characters: { ...state.characters, [selection.implementation]: selection.character },
    };
}
