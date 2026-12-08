'use client'

import { useRef } from 'react';
import { useTranslations } from 'next-intl';
import {
    Button,
    Modal,
    ModalContent,
    ModalHeader,
    ModalBody,
    ModalFooter,
    useDraggable,
    useDisclosure
} from "@heroui/react";
import { Tabs, Tab } from "@heroui/react";
import { useSentioThemeStore } from '@/lib/store/sentio';
import { BasicTab } from './components/settings/basic';
import { ASRTab, TTSTab, AgentTab, VisionTab } from './components/settings/engine'
import { APP_TYPE } from '@/lib/protocol';
import { Cog8ToothIcon } from '@heroicons/react/24/outline';

function FreedomSettingsTabs() {
    const t = useTranslations('Products.sentio.settings');
    return (
        <Tabs aria-label={t('title')} classNames={{ base: "sentio-tabs", tabList: "sentio-tab-list", tab: "sentio-tab", cursor: "sentio-tab-cursor", tabContent: "sentio-tab-label", panel: "sentio-tab-panel" }}>
            <Tab key='basic' title={t('basic.title')}>
                <BasicTab />
            </Tab>
            <Tab key='asr' title={t('asr.title')}>
                <ASRTab />
            </Tab>
            <Tab key='tts' title={t('tts.title')}>
                <TTSTab />
            </Tab>
            <Tab key='agent' title={t('agent.title')}>
                <AgentTab />
            </Tab>
            <Tab key='vision' title={t('vision.title')}>
                <VisionTab />
            </Tab>
        </Tabs>
    )
}


function SettingsTabs() {
    const { theme } = useSentioThemeStore();
    switch (theme) {
        case APP_TYPE.FREEDOM:
            return <FreedomSettingsTabs />
        default:
            return <FreedomSettingsTabs />
    }
}

export function Settings({ isOpen: open, onClose }: { isOpen: boolean, onClose: () => void }) {
    const t_common = useTranslations('Common');
    const t = useTranslations('Products.sentio.settings');
    const { isOpen, onOpenChange } = useDisclosure({ isOpen: open, onClose });
    const targetRef = useRef(null);
    const { moveProps } = useDraggable({ targetRef, isDisabled: !isOpen });
    return (
        <Modal
            ref={targetRef}
            isOpen={open}
            onOpenChange={onOpenChange}
            size="3xl"
            placement="center"
            scrollBehavior="inside"
            backdrop="blur"
            classNames={{ base: "sentio-modal", backdrop: "sentio-modal-backdrop", header: "sentio-modal-header", body: "sentio-modal-body", footer: "sentio-modal-footer", closeButton: "sentio-modal-close" }}
        >
            <ModalContent>
                <ModalHeader {...moveProps}>
                    <span className="sentio-modal-icon"><Cog8ToothIcon className="size-5" aria-hidden="true" /></span>
                    <div>{t('title')}<p className="sentio-modal-subtitle">{t('description')}</p></div>
                </ModalHeader>
                <ModalBody>
                    <SettingsTabs />
                </ModalBody>
                <ModalFooter>
                    <span className="sentio-modal-footnote">{t('autoSave')}</span>
                    <Button className="sentio-secondary-button" variant="flat" onPress={onClose}>
                        {t_common('close')}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    )
}
