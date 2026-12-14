'use client'

import { useState, useEffect, memo, useRef } from "react";
import { useTranslations } from 'next-intl';
import {
    Divider,
    Switch,
    Autocomplete,
    AutocompleteItem,
    Link,
    Skeleton,
    Slider,
    Button
} from "@heroui/react";
import { Card, CardBody } from "@heroui/react";
import {
    api_get_engine_list,
    api_get_engine_default,
    api_get_engine_config,
    api_tts_get_voice
} from '@/lib/api/server';
import { ENGINE_TYPE, EngineParamDesc, EngineDesc, IFER_TYPE, CHAT_MODE } from '@/lib/protocol';
import {
    useSentioAsrStore,
    useSentioTtsStore,
    useSentioAgentStore,
    useSentioVisionStore,
    useChatRecordStore,
    useSentioChatModeStore
} from "@/lib/store/sentio";
import { InfoTip } from "@/components/tips/info";
import { ParamsLoading, ParamsList } from "./params";
import { getHost } from "@/lib/api/requests";
import { ArrowPathIcon, ServerIcon } from "@heroicons/react/24/outline";

type SettingsMap = { [key: string]: any };

type EngineStoreData = {
    enable: boolean,
    engine: string,
    settings: SettingsMap,
    infer_type: IFER_TYPE,
    setEnable: (enable: boolean) => void,
    setInferType: (infer_type: IFER_TYPE) => void,
    setEngine: (engine: string) => void,
    setSettings: (settings: SettingsMap) => void,
};

const EngineSelector = memo(function EngineSelector({
    engine,
    engineList,
    onEngineChange
}: {
    engine: string,
    engineList: { [key: string]: EngineDesc },
    onEngineChange: (e: string | null) => void
}) {
    const t = useTranslations('Products.sentio.settings');
    const contentRender = () => {
        return (
            <div className="flex flex-col gap-1">
                <p className="font-bold">{engineList[engine]?.desc}</p>
                {engineList[engine]?.meta.official && <Link href={engineList[engine].meta.official} isExternal className="text-xs hover:underline">{t('officialSite')}</Link>}
                {engineList[engine]?.meta.configuration && <Link href={engineList[engine].meta.configuration} isExternal className="text-xs hover:underline">{t('configurationGuide')}</Link>}
                {engineList[engine]?.meta.tips && <p className="text-xs text-primary">{engineList[engine].meta.tips}</p>}
            </div>
        );
    };

    return (
        <div className="flex w-full items-center gap-3">
            <Autocomplete
                className="sentio-field"
                aria-label={t('selectEngine')}
                key="engineSelect"
                name="engineSelect"
                selectedKey={engine}
                onSelectionChange={(e) => onEngineChange(e as string)}
            >
                {Object.values(engineList).map((currentEngine) => (
                    <AutocompleteItem key={currentEngine.name}>{currentEngine.name}</AutocompleteItem>
                ))}
            </Autocomplete>
            <InfoTip content={contentRender()} />
        </div>
    );
});

const EngineSelectorLoading = () => {
    return (
        <Skeleton className="max-w-xs rounded-lg">
            <div className="h-8 max-w-xs rounded-lg bg-default-300" />
        </Skeleton>
    );
};

const EngineEnable = memo(function EngineEnable({
    show,
    enable,
    onSelect,
    label,
    disabled = false,
}: {
    show: boolean,
    enable: boolean,
    onSelect: (isSelected: boolean) => void,
    label: string,
    disabled?: boolean,
}) {
    if (!show) return null;

    return (
        <div className="flex flex-col gap-4 pb-1">
            <Switch isSelected={enable} color="primary" isDisabled={disabled} onValueChange={onSelect}>{label}</Switch>
            <Divider />
        </div>
    );
});

function VisionUnavailable({ visible, reason }: { visible: boolean, reason: string }) {
    const t = useTranslations('Products.sentio.settings.vision');
    if (!visible) return null;

    return (
        <div className="sentio-warning">
            <p>{t('noEngine')}</p>
            {reason && (
                <p className="mt-2 break-words text-xs">{reason}</p>
            )}
        </div>
    );
}

const VisionSettings = memo(function VisionSettings({
    selected, fps, showPreview, setFps, setShowPreview,
}: {
    selected?: EngineDesc;
    fps: number;
    showPreview: boolean;
    setFps: (fps: number) => void;
    setShowPreview: (show: boolean) => void;
}) {
    const t = useTranslations('Products.sentio.settings.vision');
    const lip = selected?.meta?.lip_detection ?? (selected?.name !== 'OpenCVFaceDetector');
    return (
        <div className="flex flex-col gap-4 w-full">
            <div className="sentio-info text-sm leading-relaxed">
                <strong className="text-foreground">{selected ? t(lip ? 'lipMode' : 'faceOnly') : t('unavailable')}</strong>
                <p className="mt-1 text-xs">{t('policy')}</p>
            </div>
            <Slider label={t('fps')} size="sm" step={1} minValue={5} maxValue={30}
                key={fps} defaultValue={fps} onChangeEnd={value => setFps(Array.isArray(value) ? value[0] : value)} />
            <div className="sentio-setting-row">
                <div>
                    <p className="text-sm">{t('preview')}</p>
                    <p className="mt-1 text-xs text-default-500">{t('previewHelp')}</p>
                </div>
                <Switch isSelected={showPreview} onValueChange={setShowPreview} size="sm" aria-label={t('preview')} />
            </div>
        </div>
    );
});

export const EngineTab = memo(function EngineTab({ engineType }: { engineType: ENGINE_TYPE }) {
    const t = useTranslations('Products.sentio.settings');
    const clearChatRecord = useChatRecordStore(state => state.clearChatRecord);
    const { chatMode } = useSentioChatModeStore();
    const asrStore = useSentioAsrStore();
    const ttsStore = useSentioTtsStore();
    const agentStore = useSentioAgentStore();
    const visionStore = useSentioVisionStore();

    let storeData: EngineStoreData;
    switch (engineType) {
        case ENGINE_TYPE.ASR:
            storeData = asrStore;
            break;
        case ENGINE_TYPE.TTS:
            storeData = ttsStore;
            break;
        case ENGINE_TYPE.AGENT:
            storeData = agentStore;
            break;
        case ENGINE_TYPE.VISION:
            storeData = {
                enable: visionStore.enabled,
                engine: visionStore.engine,
                settings: {
                    fps: visionStore.fps,
                    showPreview: visionStore.showPreview
                },
                infer_type: IFER_TYPE.NORMAL,
                setEnable: visionStore.setEnabled,
                setInferType: () => {},
                setEngine: visionStore.setEngine,
                setSettings: (nextSettings: SettingsMap) => {
                    if ('fps' in nextSettings) visionStore.setFps(nextSettings.fps);
                    if ('showPreview' in nextSettings) visionStore.setShowPreview(nextSettings.showPreview);
                }
            };
            break;
        default:
            storeData = asrStore;
            break;
    }

    const { enable, engine, settings, setEnable, setInferType, setEngine, setSettings } = storeData;

    const [isLoadingEngineList, setIsLoadingEngineList] = useState(true);
    const [isLoadingEngineParams, setIsLoadingEngineParams] = useState(true);
    const [visionUnavailableReason, setVisionUnavailableReason] = useState("");
    const [engineReload, setEngineReload] = useState(0);
    const engineList = useRef<{ [key: string]: EngineDesc }>({});
    const engineParams = useRef<EngineParamDesc[]>([]);
    const hasAvailableEngine = Object.keys(engineList.current).length > 0;

    const getEngineParams = (currentEngineType: ENGINE_TYPE, currentEngine: string, currentSettings: SettingsMap) => {
        if (currentEngineType === ENGINE_TYPE.VISION) {
            setIsLoadingEngineParams(false);
            return;
        }

        api_get_engine_config(currentEngineType, currentEngine).then((params) => {
            const nextSettings: SettingsMap = {};
            for (const param of params) {
                nextSettings[param.name] = param.default;
            }

            if (Object.keys(currentSettings).length !== params.length) {
                setSettings(nextSettings);
            }

            if (Object.keys(nextSettings).length > 0) {
                for (const param of params) {
                    if (param.name in currentSettings) {
                        param.default = currentSettings[param.name];
                    }
                }
            }
            engineParams.current = params;

            if (currentEngineType === ENGINE_TYPE.TTS && 'voice' in nextSettings) {
                api_tts_get_voice(currentEngine, currentSettings).then((voices) => {
                    for (const param of params) {
                        if (param.name === 'voice') {
                            param.choices = voices.map((voice) => voice.name);
                            break;
                        }
                    }
                    engineParams.current = params;
                    setIsLoadingEngineParams(false);
                });
            } else {
                setIsLoadingEngineParams(false);
            }
        }).catch((error) => {
            console.error('Failed to get engine params:', error);
            setIsLoadingEngineParams(false);
            engineParams.current = [];
        });
    };

    const onEngineChange = (value: string | null) => {
        if (value == null) {
            return;
        }

        setIsLoadingEngineParams(true);
        if (engineType === ENGINE_TYPE.AGENT && engine !== value) clearChatRecord();
        engineParams.current = [];
        setEngine(value);
        if (engineList.current[value] && engineType !== ENGINE_TYPE.VISION) {
            setInferType(engineList.current[value].infer_type as IFER_TYPE);
        }
        getEngineParams(engineType, value, settings);
    };

    const runtimeRef = useRef({
        engine,
        settings,
        setInferType,
        getEngineParams,
        onEngineChange,
    });
    runtimeRef.current = {
        engine,
        settings,
        setInferType,
        getEngineParams,
        onEngineChange,
    };

    useEffect(() => {
        let disposed = false;
        setIsLoadingEngineList(true);
        api_get_engine_list(engineType).then((engines: EngineDesc[]) => {
            if (disposed) return;
            const runtime = runtimeRef.current;
            const rawEngines = engines ?? [];
            const filterEngines = rawEngines.filter((currentEngine) => {
                if (engineType === ENGINE_TYPE.ASR || chatMode === CHAT_MODE.IMMSERSIVE) {
                    return true;
                }
                return currentEngine.infer_type === IFER_TYPE.NORMAL;
            });

            engineList.current = filterEngines.reduce((acc: { [key: string]: EngineDesc }, currentEngine) => {
                acc[currentEngine.name] = currentEngine;
                return acc;
            }, {});

            setIsLoadingEngineList(false);
            if (engineType === ENGINE_TYPE.VISION) {
                setVisionUnavailableReason("");
            }

            const names = filterEngines.map((currentEngine) => currentEngine.name);
            if (names.length === 0 && engineType !== ENGINE_TYPE.VISION) {
                engineParams.current = [];
                setIsLoadingEngineParams(false);
                return;
            }
            if (engineType === ENGINE_TYPE.VISION && names.length === 0) {
                engineParams.current = [];
                setIsLoadingEngineParams(false);
                api_get_engine_default(engineType).then((defaultEngine: string | EngineDesc) => {
                    if (disposed) return;
                    if (typeof defaultEngine !== "string") {
                        setVisionUnavailableReason(defaultEngine.meta?.tips || defaultEngine.desc || "");
                    }
                }).catch(() => {
                    if (!disposed) setVisionUnavailableReason("");
                });
                return;
            }

            if (names.includes(runtime.engine)) {
                setIsLoadingEngineParams(true);
                engineParams.current = [];
                if (engineList.current[runtime.engine] && engineType !== ENGINE_TYPE.VISION) {
                    runtime.setInferType(engineList.current[runtime.engine].infer_type as IFER_TYPE);
                }
                runtime.getEngineParams(engineType, runtime.engine, runtime.settings);
                return;
            }

            if (engineType === ENGINE_TYPE.VISION && runtime.engine && runtime.engine !== 'default') {
                setIsLoadingEngineParams(false);
                return;
            }
            api_get_engine_default(engineType).then((defaultEngine: string | EngineDesc) => {
                if (disposed) return;
                const name = typeof defaultEngine === 'string' ? defaultEngine : defaultEngine?.name;
                if (name) {
                    runtime.onEngineChange(name);
                } else {
                    setIsLoadingEngineParams(false);
                    if (engineType === ENGINE_TYPE.VISION) {
                        if (typeof defaultEngine !== "string") {
                            setVisionUnavailableReason(defaultEngine.meta?.tips || defaultEngine.desc || "");
                        }
                        return;
                    }
                    console.warn('Invalid default engine:', defaultEngine);
                }
            }).catch(() => {
                if (disposed) return;
                setIsLoadingEngineParams(false);
                if (engineType === ENGINE_TYPE.VISION) setVisionUnavailableReason("");
            });
        }).catch((error) => {
            if (disposed) return;
            console.error('Failed to get engine list:', error);
            engineList.current = {};
            setIsLoadingEngineList(false);
            setIsLoadingEngineParams(false);
            if (engineType === ENGINE_TYPE.VISION) {
                engineParams.current = [];
                setVisionUnavailableReason("");
            }
        });
        return () => { disposed = true; };
    }, [chatMode, engineType, engineReload]);

    return (
        <Card className="sentio-panel" shadow="none">
            <CardBody className="sentio-panel-body">
                <div className="flex flex-col gap-4">
                    <EngineEnable
                        show={engineType !== ENGINE_TYPE.AGENT}
                        enable={enable}
                        onSelect={setEnable}
                        label={t('switch')}
                        disabled={engineType === ENGINE_TYPE.VISION && !enable && (isLoadingEngineList || !hasAvailableEngine)}
                    />

                    {!isLoadingEngineList && !hasAvailableEngine && (
                        <div className="sentio-engine-empty" role="status">
                            <ServerIcon className="size-7 text-secondary" aria-hidden="true" />
                            <h3 className="text-sm font-medium">{t('enginesUnavailable')}</h3>
                            <p>{t('enginesUnavailableDescription', { endpoint: getHost() })}</p>
                            <Button className="sentio-secondary-button" variant="flat" size="sm" onPress={() => setEngineReload(value => value + 1)} startContent={<ArrowPathIcon className="size-4" aria-hidden="true" />}>
                                {t('retry')}
                            </Button>
                        </div>
                    )}

                    <VisionUnavailable
                        visible={engineType === ENGINE_TYPE.VISION && !isLoadingEngineList && !hasAvailableEngine}
                        reason={visionUnavailableReason}
                    />

                    {isLoadingEngineList ? <EngineSelectorLoading /> : enable && hasAvailableEngine && (
                        <>
                            <div className="flex flex-col gap-1">
                                <p className="sentio-section-label mb-2">{t('selectEngine')}</p>
                                    <EngineSelector
                                        engine={engine}
                                        engineList={engineList.current}
                                        onEngineChange={onEngineChange}
                                    />
                            </div>

                            {engineType === ENGINE_TYPE.VISION ? (
                                <VisionSettings
                                    selected={engineList.current[engine]}
                                    fps={visionStore.fps}
                                    showPreview={visionStore.showPreview}
                                    setFps={visionStore.setFps}
                                    setShowPreview={visionStore.setShowPreview}
                                />
                            ) : (
                                <div className="flex flex-col gap-1 w-full">
                                    <p className="sentio-section-label mb-2 mt-4">{t('engineConfig')}</p>
                                    <div className="flex flex-col gap-1">
                                        {isLoadingEngineParams ? (
                                            <ParamsLoading />
                                        ) : (
                                            <ParamsList params={engineParams.current} settings={settings} setSettings={setSettings} />
                                        )}
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </CardBody>
        </Card>
    );
});

EngineSelector.displayName = 'EngineSelector';
EngineEnable.displayName = 'EngineEnable';
VisionSettings.displayName = 'VisionSettings';
EngineTab.displayName = 'EngineTab';

export function ASRTab() {
    return (
        <EngineTab engineType={ENGINE_TYPE.ASR} />
    );
}

export function TTSTab() {
    return (
        <EngineTab engineType={ENGINE_TYPE.TTS} />
    );
}

export function AgentTab() {
    return (
        <EngineTab engineType={ENGINE_TYPE.AGENT} />
    );
}

export function VisionTab() {
    return (
        <EngineTab engineType={ENGINE_TYPE.VISION} />
    );
}
