'use client'

import React, { useContext } from "react";
import { useTranslations } from 'next-intl';
import {
    Switch,
    Slider,
    Divider,
    Select,
    SelectItem,
} from "@heroui/react";
import { Card, CardBody } from "@heroui/react";
import {
    useSentioBasicStore,
    useSentioVisionStore
} from "@/lib/store/sentio";
import { AVATARS, isAvatarImplementation } from "../../avatars/catalog";
import { AvatarContext } from "../../avatars/session";
import * as CONSTANTS from '@/lib/constants';

// 简化的视觉检测基础设置 - 只保留最基本的开关
const VisionBasicSettings = () => {
    const t = useTranslations('Products.sentio.settings.vision');
    const { enabled, setEnabled } = useSentioVisionStore();

    return (
        <div className="space-y-4">
            <h3 className="text-sm font-medium">{t('title')}</h3>

            {/* 只保留总开关 */}
            <div className="flex items-center justify-between gap-6">
                <div>
                    <p className="text-sm">{t('enable')}</p>
                    <p className="mt-1 text-xs text-default-500">{t('description')}</p>
                </div>
                <Switch
                    isSelected={enabled}
                    onValueChange={setEnabled}
                    size="sm"
                    color="primary"
                    aria-label={t('enable')}
                />
            </div>

            {/* 简化的功能说明 */}
            {enabled && (
                <div className="sentio-info">
                    <p className="text-xs">{t('help')}</p>
                </div>
            )}
        </div>
    );
};

export function BasicTab() {
    const t = useTranslations('Products.sentio.settings.basic');
    const avatarText = useTranslations('Products.sentio.avatar');
    const avatar = useContext(AvatarContext);
    const { sound, lipFactor, showThink, setSound, setLipFactor, setShowThink } = useSentioBasicStore();

    const renderParam = (name: string, component: React.ReactNode) => {
        return (
            <div className="sentio-setting-row">
                <p>{name}</p>
                {component}
            </div>
        )
    }

    return (
        <Card className="sentio-panel" shadow="none">
            <CardBody className="sentio-panel-body">
                <div className="flex flex-col gap-2">
                    <div className="flex flex-col gap-4">
                        {avatar && (
                            <Select
                                label={avatarText('implementation')}
                                className="sentio-field"
                                selectedKeys={isAvatarImplementation(avatar.requested.implementation) ? [avatar.requested.implementation] : []}
                                description={avatar.isLoading && isAvatarImplementation(avatar.requested.implementation)
                                    ? avatar.displayed && isAvatarImplementation(avatar.displayed.implementation)
                                        ? avatarText('switchingFrom', {
                                            current: AVATARS[avatar.displayed.implementation].label,
                                            target: AVATARS[avatar.requested.implementation].label,
                                        })
                                        : avatarText('switching', { implementation: AVATARS[avatar.requested.implementation].label })
                                    : undefined}
                                onSelectionChange={keys => {
                                    const implementation = keys === 'all' ? '' : String(keys.values().next().value ?? '');
                                    if (isAvatarImplementation(implementation)) avatar.selectImplementation(implementation);
                                }}
                            >
                                {Object.entries(AVATARS).map(([implementation, entry]) => (
                                    <SelectItem key={implementation}>{implementation === 'webgl' ? avatarText('customWebgl') : entry.label}</SelectItem>
                                ))}
                            </Select>
                        )}
                        {renderParam(
                            t('soundSwitch'),
                            <Switch
                                isSelected={sound}
                                color="primary"
                                aria-label={t('soundSwitch')}
                                onValueChange={(isSelected) => {
                                    setSound(isSelected);
                                }}
                            />
                        )}

                        {renderParam(
                            t('showThink'),
                            <Switch
                                isSelected={showThink}
                                color="primary"
                                aria-label={t('showThink')}
                                onValueChange={(isSelected) => {
                                    setShowThink(isSelected);
                                }}
                            />
                        )}

                            <Slider
                                className='sentio-settings-slider'
                                defaultValue={lipFactor}
                                minValue={CONSTANTS.SENTIO_LIPFACTOR_MIN}
                                maxValue={CONSTANTS.SENTIO_LIPFACTOR_MAX}
                                step={0.1}
                                label={t('lipFactor')}
                                aria-label={t('lipFactor')}
                                onChangeEnd={(value) => {
                                    const newFactor = typeof value === 'number' ? value : value[0];
                                    setLipFactor(newFactor);
                                }}
                            />

                        {/* 添加分隔线 */}
                        <Divider />

                        {/* 简化的视觉检测设置 - 只保留总开关 */}
                        <VisionBasicSettings />
                    </div>
                </div>
            </CardBody>
        </Card>
    )
}
