import { CHARACTER_TYPE, RESOURCE_TYPE, type AvatarImplementation, type ResourceModel } from '@/lib/protocol';
import * as CONSTANTS from '@/lib/constants';
import { getSrcPath } from '@/lib/path';
import type { AvatarActivity } from '@/lib/live2d/src/lappmodel';

export type { AvatarImplementation } from '@/lib/protocol';

export interface RendererOptions {
    container: HTMLElement;
    character: ResourceModel;
    getMouthOpen: () => number;
    getActivity: () => AvatarActivity;
    signal: AbortSignal;
    onReady: () => void;
    onError: (error: Error) => void;
}

const live2dGroups = {
    [CHARACTER_TYPE.FREE]: { path: CONSTANTS.SENTIO_CHARACTER_FREE_PATH, models: CONSTANTS.SENTIO_CHARACTER_FREE_MODELS },
    [CHARACTER_TYPE.IP]: { path: CONSTANTS.SENTIO_CHARACTER_IP_PATH, models: CONSTANTS.SENTIO_CHARACTER_IP_MODELS },
    [CHARACTER_TYPE.CUSTOM]: { path: CONSTANTS.SENTIO_CHARACTER_CUSTOM_PATH, models: CONSTANTS.SENTIO_CHARACTER_CUSTOM_MODELS },
};
type Live2dGroup = keyof typeof live2dGroups;

export function getLive2dCharacterPath(group: Live2dGroup, modelName: string) {
    const { path } = live2dGroups[group];
    return getSrcPath(`${path}/${modelName}/${modelName}.png`);
}

const live2dCharacters = (Object.keys(live2dGroups) as Live2dGroup[]).flatMap(group =>
    live2dGroups[group].models.map(name => ({
        resource_id: `${group}_${name}`,
        name,
        sub_type: group,
        type: RESOURCE_TYPE.CHARACTER,
        link: getLive2dCharacterPath(group, name),
    }))
);
const luckyKid = {
    resource_id: 'lucky-kid',
    name: 'Lucky Kid',
    sub_type: CHARACTER_TYPE.FREE,
    type: RESOURCE_TYPE.CHARACTER,
    link: getSrcPath('sentio/characters/webgl/lucky-kid/preview.png'),
};

export const AVATARS = {
    live2d: {
        label: 'Live2D',
        defaultCharacter: {
            resource_id: `FREE_${CONSTANTS.SENTIO_CHARACTER_DEFAULT}`,
            name: CONSTANTS.SENTIO_CHARACTER_DEFAULT,
            type: RESOURCE_TYPE.CHARACTER,
            link: getSrcPath(CONSTANTS.SENTIO_CHARACTER_DEFAULT_PORTRAIT),
        },
        characters: live2dCharacters,
        load: () => import('./live2d'),
    },
    webgl: {
        label: 'WebGL',
        defaultCharacter: luckyKid,
        characters: [luckyKid],
        load: () => import('./webgl'),
    },
};

export function isAvatarImplementation(value: string): value is AvatarImplementation {
    return Object.hasOwn(AVATARS, value);
}
