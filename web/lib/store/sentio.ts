import { create } from "zustand";
import { persist } from 'zustand/middleware'
import { ResourceModel, CHAT_MODE, APP_TYPE, IFER_TYPE, CHARACTER_TYPE, type AvatarImplementation } from '@/lib/protocol';
import * as CONSTANTS from '@/lib/constants';

export { useChatRecordStore } from './chat-record';

// ==================== 基础设置 ==================
interface SentioBasicState {
    sound: boolean,
    lipFactor: number,
    showThink: boolean
    setSound: (sound: boolean) => void
    setShowThink: (showThink: boolean) => void
    setLipFactor: (weight: number) => void
}

export const useSentioBasicStore = create<SentioBasicState>()(
    persist(
        (set) => ({
            sound: true,
            showThink: true,
            lipFactor: CONSTANTS.SENTIO_LIPFACTOR_DEFAULT,
            setSound: (sound: boolean) => set((state) => ({ sound: sound })),
            setShowThink: (showThink: boolean) => set((state) => ({ showThink: showThink })),
            setLipFactor: (weight: number) => set((state) => ({ lipFactor: weight }))
        }),
        {
            name: 'sentio-basic-storage'
        }
    )
)

// ==================== ASR 相关设置 ==================
interface SentioAsrState {
    enable: boolean,
    engine: string,
    infer_type: IFER_TYPE,
    settings: { [key: string]: any },
    setEnable: (enable: boolean) => void,
    setInferType: (infer_type: IFER_TYPE) => void,
    setEngine: (engine: string) => void,
    setSettings: (settings: { [key: string]: any }) => void,
}

export const useSentioAsrStore = create<SentioAsrState>()(
    persist(
        (set) => ({
            enable: true,
            engine: "default",
            infer_type: IFER_TYPE.NORMAL,
            settings: {},
            setEnable: (enable: boolean) => set((state) => ({ enable: enable })),
            setInferType: (infer_type: IFER_TYPE) => set((state) => ({ infer_type: infer_type })),
            setEngine: (by: string) => set((state) => ({ engine: by })),
            setSettings: (by: { [key: string]: any }) => set((state) => ({ settings: by })),
        }),
        {
            name: 'sentio-asr-storage',
        }
    )
)

// ==================== TTS 相关设置 ==================
interface SentioTtsState {
    enable: boolean,
    engine: string,
    infer_type: IFER_TYPE,
    settings: { [key: string]: any },
    setEnable: (enable: boolean) => void,
    setInferType: (infer_type: IFER_TYPE) => void,
    setEngine: (engine: string) => void,
    setSettings: (settings: { [key: string]: any }) => void
}

export const useSentioTtsStore = create<SentioTtsState>()(
    persist(
        (set) => ({
            enable: true,
            engine: "default",
            infer_type: IFER_TYPE.NORMAL,
            settings: {},
            setEnable: (enable: boolean) => set((state) => ({ enable: enable })),
            setInferType: (infer_type: IFER_TYPE) => set((state) => ({ infer_type: infer_type })),
            setEngine: (by: string) => set((state) => ({ engine: by })),
            setSettings: (by: { [key: string]: any }) => set((state) => ({ settings: by }))
        }),
        {
            name: 'sentio-tts-storage',
        }
    )
)

// ==================== Agent 相关设置 ==================
interface SentioAgentState {
    enable: boolean,
    engine: string,
    infer_type: IFER_TYPE,
    settings: { [key: string]: any },
    setEnable: (enable: boolean) => void,
    setInferType: (infer_type: IFER_TYPE) => void,
    setEngine: (engine: string) => void,
    setSettings: (settings: { [key: string]: any }) => void
}

export const useSentioAgentStore = create<SentioAgentState>()(
    persist(
        (set) => ({
            enable: true,
            engine: "default",
            infer_type: IFER_TYPE.NORMAL,
            settings: {},
            setEnable: (enable: boolean) => set((state) => ({ enable: enable })),
            setInferType: (infer_type: IFER_TYPE) => set((state) => ({ infer_type: infer_type })),
            setEngine: (by: string) => set((state) => ({ engine: by })),
            setSettings: (by: { [key: string]: any }) => set((state) => ({ settings: by }))
        }),
        {
            name: 'sentio-agent-storage',
        }
    )
)

// ==================== 背景选择 ==================
interface SentioBackgroundState {
    background: ResourceModel | null,
    setBackground: (background: ResourceModel | null) => void
}
export const useSentioBackgroundStore = create<SentioBackgroundState>()(
    persist(
        (set) => ({
            background: null,
            setBackground: (by: ResourceModel | null) => set((state) => ({ background: by })),
        }),
        {
            name: 'sentio-background-storage',
        }
    )
)

// ==================== 人物选择 ==================
export type AvatarCharacters = Partial<Record<AvatarImplementation, ResourceModel | null>>;

interface SentioCharacterState {
    implementation: AvatarImplementation;
    characters: AvatarCharacters;
    saveCharacter: (implementation: AvatarImplementation, characters: AvatarCharacters) => void;
}
export const useSentioCharacterStore = create<SentioCharacterState>()(
    persist(
        (set) => ({
            implementation: 'live2d',
            characters: {},
            saveCharacter: (implementation, characters) => set({ implementation, characters }),
        }),
        {
            name: 'sentio-character-storage',
            version: 3,
            skipHydration: true,
            migrate: (saved, version) => {
                const previous = saved as Partial<Pick<SentioCharacterState, 'implementation' | 'characters'>> & {
                    character?: ResourceModel | null;
                };
                const characters = version === 0 ? { live2d: previous?.character } : previous?.characters ?? {};
                const savedLive2d = characters.live2d;
                const previousDefault = savedLive2d?.resource_id === 'FREE_HaruGreeter'
                    || (savedLive2d?.resource_id?.startsWith('FREE_') && !CONSTANTS.SENTIO_CHARACTER_FREE_MODELS.includes(savedLive2d.name));
                return {
                    implementation: version === 0 ? 'live2d' : previous?.implementation ?? 'live2d',
                    characters: previousDefault
                        ? { ...characters, live2d: null }
                        : characters,
                };
            },
        }
    )
)

// ==================== 聊天模式 ==================
// ==================== 自定义 Live2D 人物 ==================
export interface CustomLive2DModel {
    name: string,
    sub_type: CHARACTER_TYPE.IP | CHARACTER_TYPE.CUSTOM | CHARACTER_TYPE.FREE,
    link: string
}

interface SentioCustomLive2DState {
    customLive2DModels: CustomLive2DModel[],
    addCustomLive2DModel: (model: CustomLive2DModel) => void,
    removeCustomLive2DModel: (name: string, subType: CHARACTER_TYPE) => void
}

export const useSentioCustomLive2DStore = create<SentioCustomLive2DState>()(
    persist(
        (set) => ({
            customLive2DModels: [],
            addCustomLive2DModel: (model: CustomLive2DModel) => set((state) => {
                const nextModels = state.customLive2DModels.filter((item) => {
                    return !(item.name === model.name && item.sub_type === model.sub_type);
                });
                return { customLive2DModels: [...nextModels, model] };
            }),
            removeCustomLive2DModel: (name: string, subType: CHARACTER_TYPE) => set((state) => ({
                customLive2DModels: state.customLive2DModels.filter((item) => {
                    return !(item.name === name && item.sub_type === subType);
                })
            })),
        }),
        {
            name: 'sentio-custom-live2d-storage',
        }
    )
)

interface SentioChatModeState {
    chatMode: CHAT_MODE,
    setChatMode: (chatMode: CHAT_MODE) => void
}
export const useSentioChatModeStore = create<SentioChatModeState>()(
    persist(
        (set) => ({
            chatMode: CONSTANTS.SENTIO_CHATMODE_DEFULT,
            setChatMode: (by: CHAT_MODE) => set((state) => ({ chatMode: by })),
        }),
        {
            name: 'sentio-chat-mode-storage',
        }
    )
)

// ==================== 主题 ==================
interface SentioThemeState {
    theme: APP_TYPE,
    setTheme: (theme: APP_TYPE) => void
}
export const useSentioThemeStore = create<SentioThemeState>()(
    persist(
        (set) => ({
            theme: CONSTANTS.SENTIO_THENE_DEFAULT,
            // setTheme: (by: APP_TYPE) => set((state) => ({ theme: by })),
            setTheme: (by: APP_TYPE) => set((state) => ({ theme: by })),
        }),
        {
            name: 'sentio-theme-storage',
        }
    )
)


// ==================== live2d ==================

// ==================== 视觉检测 ==================
interface SentioVisionState {
    enabled: boolean,
    showPreview: boolean,
    fps: number,
    engine: string,
    setEnabled: (enabled: boolean) => void,
    setShowPreview: (show: boolean) => void,
    setFps: (fps: number) => void,
    setEngine: (engine: string) => void
}

export const useSentioVisionStore = create<SentioVisionState>()(
    persist(
        (set) => ({
            enabled: false,
            showPreview: true,
            fps: 10,
            engine: 'FaceLipDetector',
            setEnabled: (enabled: boolean) => set((state) => ({ enabled: enabled })),
            setShowPreview: (show: boolean) => set((state) => ({ showPreview: show })),
            setFps: (fps: number) => set((state) => ({ fps: fps })),
            setEngine: (engine: string) => set((state) => ({ engine: engine }))
        }),
        {
            name: 'sentio-vision-storage'
        }
    )
)
