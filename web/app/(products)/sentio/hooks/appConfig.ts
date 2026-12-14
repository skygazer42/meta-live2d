import { useContext } from "react";
import { ENGINE_TYPE, AppConfig, APP_TYPE, IFER_TYPE } from "@/lib/protocol";
import {
    useSentioBasicStore,
    useSentioAsrStore,
    useSentioTtsStore,
    useSentioAgentStore,
    useSentioBackgroundStore,
    useSentioChatModeStore,
    useSentioThemeStore,
    useChatRecordStore
} from "@/lib/store/sentio";
import { AvatarContext } from "../avatars/session";
import { AVATARS } from "../avatars/catalog";
import * as CONSTANTS from '@/lib/constants';

export function useAppConfig() {
    const { enable: asrEnable, setEnable: setAsrEnable, engine: asrEngine, setEngine: setAsrEngine,
        settings: asrSettings, setSettings: setAsrSettings, infer_type: asrType, setInferType: setAsrType } = useSentioAsrStore();
    const { enable: ttsEnable, setEnable: setTtsEnable, engine: ttsEngine, setEngine: setTtsEngine, setSettings: setTtsSettings, settings: ttsSettings } = useSentioTtsStore();
    const { setEnable: setAgentEnable, engine: agentEngine, setEngine: setAgentEngine, setSettings: setAgentSettings, settings: agentSettings } = useSentioAgentStore();
    const { background, setBackground } = useSentioBackgroundStore();
    const avatar = useContext(AvatarContext);
    const { sound, setSound, showThink, setShowThink, lipFactor, setLipFactor } = useSentioBasicStore();
    const { chatMode, setChatMode } = useSentioChatModeStore();
    const { theme, setTheme } = useSentioThemeStore();
    const clearChatRecord = useChatRecordStore(state => state.clearChatRecord);
    
    const setCurrentTheme = (theme: APP_TYPE) => {
        setTheme(theme);
    }

    const getAppConfig = (): AppConfig => {
        return {
            asr_enable: asrEnable,
            tts_enable: ttsEnable,
            asr: {
                name: asrEngine,
                type: ENGINE_TYPE.ASR,
                infer_type: asrType,
                config: asrSettings,
            },
            tts: {
                name: ttsEngine,
                type: ENGINE_TYPE.TTS,
                config: ttsSettings
            },
            llm: {
                name: agentEngine,
                type: ENGINE_TYPE.LLM,
                config: agentSettings
            },
            agent: {
                name: agentEngine,
                type: ENGINE_TYPE.AGENT,
                config: agentSettings
            },
            background: background,
            character: avatar?.displayed?.character ?? null,
            type: theme,
            ext: {
                sound: sound,
                showThink: showThink,
                lip_factor: lipFactor,
                chat_mode: chatMode,
                avatar_implementation: avatar?.displayed?.implementation ?? 'live2d',
            }
        }
    }

    const resetAppEngine = (engine?: string) => {
        setAsrType(IFER_TYPE.NORMAL);
        setAsrEngine(engine || "default");
        setTtsEngine(engine || "default");
        setAgentEngine(engine || "default");
        setAsrSettings({});
        setTtsSettings({});
        setAgentSettings({});
    }

    const resetAppConfig = (clearHistory = true) => {
        setAsrEnable(true);
        setTtsEnable(true);
        setAgentEnable(true);
        resetAppEngine();
        if (clearHistory) clearChatRecord();
        setBackground(null);
        avatar?.selectCharacter('live2d', AVATARS.live2d.defaultCharacter);
        setSound(true);
        setShowThink(true);
        setCurrentTheme(CONSTANTS.SENTIO_THENE_DEFAULT);
        setLipFactor(CONSTANTS.SENTIO_LIPFACTOR_DEFAULT);
        setChatMode(CONSTANTS.SENTIO_CHATMODE_DEFULT);
    }

    const setAppConfig = (config: AppConfig) => {
        if (!!config) {
            setAsrEnable(config.asr_enable);
            const asr = config.asr;
            setAsrType(asr?.infer_type ?? (asr?.name === asrEngine ? asrType : IFER_TYPE.NORMAL));
            setAsrEngine(asr?.name || 'default');
            setAsrSettings(asr?.config ?? {});
            setTtsEnable(config.tts_enable);
            config.tts && setTtsEngine(config.tts.name);
            config.tts && setTtsSettings(config.tts.config);
            setAgentEnable(true);
            config.agent && setAgentEngine(config.agent.name);
            config.agent && setAgentSettings(config.agent.config);
            setBackground(config.background);
            setTheme(config.type);
            setSound(config.ext.sound);
            setShowThink(config.ext.showThink);
            setLipFactor(config.ext.lip_factor);
            setChatMode(config.ext.chat_mode);
        } else {
            // 新应用使用默认值
            resetAppConfig(false);
        }
        
    }

    return { getAppConfig, setAppConfig, resetAppConfig, resetAppEngine, setCurrentTheme }
}
