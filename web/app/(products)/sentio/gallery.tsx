'use client'

import { useContext, useState, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';
import {
    Button,
    Modal,
    ModalContent,
    ModalHeader,
    ModalBody,
    ModalFooter,
    useDisclosure,
    Image,
    Tabs,
    Tab,
    Card,
    CardBody,
    CardFooter,
    Divider,
    Switch,
    Select,
    SelectItem,
    Input,
    Link,
    useDraggable,
    addToast
} from "@heroui/react";
import { useSentioBackgroundStore, useSentioCustomLive2DStore, CustomLive2DModel } from '@/lib/store/sentio';
import { 
    BACKGROUND_TYPE, 
    ResourceModel, 
    CHARACTER_TYPE, 
    RESOURCE_TYPE
} from '@/lib/protocol';
import { BUSINESS_COOPERATION_URL } from '@/lib/constants';
import * as CONSTANTS from '@/lib/constants';
import { getSrcPath } from '@/lib/path';
import { AVATARS, getLive2dCharacterPath, isAvatarImplementation } from './avatars/catalog';
import { AvatarContext } from './avatars/session';
import clsx from 'clsx';
import { CheckIcon, ChevronDownIcon, PhotoIcon } from '@heroicons/react/24/outline';


interface ResourceModelExtend extends ResourceModel {
    sub_type: BACKGROUND_TYPE | CHARACTER_TYPE
}

const CUSTOM_LIVE2D_TYPE_OPTIONS = [
    CHARACTER_TYPE.CUSTOM,
    CHARACTER_TYPE.FREE,
    CHARACTER_TYPE.IP,
] as const;

function buildCustomLive2DResource(modelName: string, subType: CustomLive2DModel['sub_type']): CustomLive2DModel {
    return {
        name: modelName,
        sub_type: subType,
        link: getLive2dCharacterPath(subType, modelName),
    };
}

function toCharacterResource(model: CustomLive2DModel): ResourceModelExtend {
    return {
        resource_id: `${model.sub_type}_${model.name}`,
        name: model.name,
        sub_type: model.sub_type,
        link: model.link,
        type: RESOURCE_TYPE.CHARACTER,
    };
}

function ImagesList({
    current,
    descs,
    enable,
    showType,
    choiceFunc
}: {
    current: ResourceModel | null,
    descs: ResourceModelExtend[],
    enable: boolean,
    showType: BACKGROUND_TYPE | CHARACTER_TYPE,
    choiceFunc: (index: number | null) => void,
}) {
    const t = useTranslations('Products.sentio.gallery');
    const allTypes = [BACKGROUND_TYPE.ALL, CHARACTER_TYPE.ALL];
    return (
        <div className="sentio-resource-grid">
            {enable && descs.map((item, index) => (
                (item.sub_type == showType || allTypes.includes(showType)) && <Card
                    shadow="none"
                    key={index}
                    isPressable
                    aria-label={item.name}
                    aria-pressed={!!current && item.resource_id == current.resource_id}
                    data-selected={!!current && item.resource_id == current.resource_id}
                    onPress={() => choiceFunc(index)}
                    className="sentio-resource-card"
                >
                    <CardBody className="sentio-resource-card-body">
                        {
                            item.link.endsWith('.mp4') ?
                            <video 
                                className='sentio-resource-image object-cover'
                                autoPlay 
                                muted 
                                loop
                                poster={getSrcPath('image/loading.png')}
                                src={item.link}
                                style={{ pointerEvents: 'none' }}
                            />
                            :
                            <Image
                                shadow="none"
                                radius="none"
                                width="100%"
                                alt={item.name}
                                classNames={{ wrapper: "sentio-resource-image-wrap" }}
                                className={clsx("sentio-resource-image", item.type === RESOURCE_TYPE.CHARACTER ? "sentio-character-portrait object-contain" : "object-cover")}
                                src={item.link}
                            />
                        }
                        
                    </CardBody>
                    <CardFooter className="sentio-resource-footer">
                        <b>{item.name}</b>
                        {!!current && item.resource_id == current.resource_id && <span className="sentio-resource-check" aria-label={t('selected')}><CheckIcon className="size-3" aria-hidden="true" /></span>}
                    </CardFooter>
                </Card>
            ))}
        </div>
    )
}

function BackgroundsTab() {
    const t = useTranslations('Products.sentio.gallery.backgrounds');
    const { background, setBackground } = useSentioBackgroundStore();
    const [enable, setEnable] = useState<boolean>(background != null);
    const [bgType, setBgType] = useState<string>(t('all'));
    // bgType映射关系
    const bgTypeMap = {
        [t('all')]: BACKGROUND_TYPE.ALL,
        [t('static')]: BACKGROUND_TYPE.STATIC,
        [t('dynamic')]: BACKGROUND_TYPE.DYNAMIC,
    };
    const getBackgrounds = (type: BACKGROUND_TYPE): ResourceModelExtend[] => {
        var backgrounds: ResourceModelExtend[] = [];
        // 静态图 / 动态图 处理
        const images = type == BACKGROUND_TYPE.STATIC ? CONSTANTS.SENTIO_BACKGROUND_STATIC_IMAGES : CONSTANTS.SENTIO_BACKGROUND_DYNAMIC_IMAGES;
        const imagePath = type == BACKGROUND_TYPE.STATIC ? CONSTANTS.SENTIO_BACKGROUND_STATIC_PATH : CONSTANTS.SENTIO_BACKGROUND_DYNAMIC_PATH;

        for (const image of images) {
            // 文件名字
            const name = image.split('.')[0];
            backgrounds.push({
                resource_id: `${type}_${image}`,
                type: RESOURCE_TYPE.BACKGROUND,
                sub_type: type,
                name: name,
                link: getSrcPath(`${imagePath}/${image}`),
            });
        }
        return backgrounds;
    }

    const staticBackgrounds = useMemo(() => getBackgrounds(BACKGROUND_TYPE.STATIC), []);
    const dynamicBackgrounds = useMemo(() => getBackgrounds(BACKGROUND_TYPE.DYNAMIC), []);
    const backgrounds = [...staticBackgrounds, ...dynamicBackgrounds];
    // 背景选择触发函数
    const choiceBackground = (index: number | null) => {
        if (index != null) {
            setBackground(backgrounds[index]);
        } else {
            setBackground(null);
        }
    }

    const onEnableChange = (isSelected: boolean) => {
        setEnable(isSelected);
        if (!isSelected) {
            choiceBackground(null);
        }
    }

    return (
        <Card className="sentio-panel" shadow="none">
            <CardBody className="sentio-panel-body">
                <div className='flex flex-col gap-5'>
                    <Switch defaultSelected={background != null} color="primary" onValueChange={onEnableChange}>{t('enable')}</Switch>
                    <Divider />
                    {
                        enable && <div className='flex flex-row items-center gap-2'>
                            <Select
                                className="max-w-md"
                                name="bgTypeSelect"
                                label={t('select')}
                                key={t('select')}
                                defaultSelectedKeys={[bgType as string]}
                                onSelectionChange={(e) => setBgType(e.currentKey as string)}
                            >
                                {
                                    Object.keys(bgTypeMap).map((key) => (
                                        <SelectItem key={key}>{key}</SelectItem>
                                    ))
                                }
                            </Select>
                        </div>
                    }
                    <ImagesList
                        current={background}
                        descs={backgrounds}
                        enable={enable}
                        showType={bgTypeMap[bgType]}
                        choiceFunc={choiceBackground}
                    />                    
                </div>
            </CardBody>
        </Card>
    )
}

function CustomLive2DConfigPanel() {
    const t = useTranslations('Products.sentio.gallery.characters');
    const { customLive2DModels, addCustomLive2DModel, removeCustomLive2DModel } = useSentioCustomLive2DStore();
    const [modelName, setModelName] = useState('');
    const [subType, setSubType] = useState<CustomLive2DModel['sub_type']>(CHARACTER_TYPE.CUSTOM);
    const normalizedModelName = modelName.trim();
    const previewPath = normalizedModelName ? buildCustomLive2DResource(normalizedModelName, subType).link : '';

    const addModel = () => {
        if (!normalizedModelName) {
            addToast({
                color: 'warning',
                title: t('modelNameRequired'),
            });
            return;
        }

        addCustomLive2DModel(buildCustomLive2DResource(normalizedModelName, subType));
        setModelName('');
        addToast({
            color: 'success',
            title: t('modelAdded', { modelName: normalizedModelName }),
        });
    };

    return (
        <div className="sentio-custom-panel">
            <div className="flex flex-col sm:flex-row gap-3">
                <Select
                    className="sm:max-w-48"
                    label={t('resourceType')}
                    selectedKeys={[subType]}
                    onSelectionChange={(keys) => {
                        const key = keys === 'all' ? undefined : keys.currentKey;
                        const type = CUSTOM_LIVE2D_TYPE_OPTIONS.find(option => option === key);
                        if (type) setSubType(type);
                    }}
                >
                    {CUSTOM_LIVE2D_TYPE_OPTIONS.map((type) => (
                        <SelectItem key={type}>{type.toLowerCase()}</SelectItem>
                    ))}
                </Select>
                <Input
                    label={t('modelName')}
                    placeholder="MyLive2D"
                    value={modelName}
                    onValueChange={setModelName}
                    description={previewPath || t('modelPathHint')}
                />
                <Button color="primary" className="sm:self-start sm:mt-2" onPress={addModel}>
                    {t('add')}
                </Button>
            </div>
            {customLive2DModels.length > 0 && (
                <div className="flex flex-col gap-2">
                    {customLive2DModels.map((model) => (
                        <div key={`${model.sub_type}_${model.name}`} className="flex items-center justify-between gap-3 rounded-md bg-default-100 px-3 py-2">
                            <div className="min-w-0">
                                <p className="text-sm font-medium truncate">{model.name}</p>
                                <p className="text-xs text-default-500 truncate">{model.link}</p>
                            </div>
                            <Button size="sm" color="danger" variant="light" onPress={() => removeCustomLive2DModel(model.name, model.sub_type)}>
                                {t('remove')}
                            </Button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}

function CharactersTab() {
    const t = useTranslations('Products.sentio.gallery.characters');
    const avatar = useContext(AvatarContext);
    const { customLive2DModels } = useSentioCustomLive2DStore();
    const [characterType, setCharacterType] = useState(CHARACTER_TYPE.ALL);
    if (!avatar) return null;

    const { requested } = avatar;
    const implementation = requested.implementation;
    if (!isAvatarImplementation(implementation)) return null;
    const isLive2d = implementation === 'live2d';
    const characters: ResourceModelExtend[] = [...AVATARS[implementation].characters];
    if (isLive2d) characters.push(...customLive2DModels.map(toCharacterResource));

    const characterTypeMap = {
        [CHARACTER_TYPE.ALL]: t('all'),
        [CHARACTER_TYPE.IP]: t('ip'),
        [CHARACTER_TYPE.CUSTOM]: t('custom'),
        [CHARACTER_TYPE.FREE]: t('free'),
    };
    const chooseCharacter = (index: number | null) => {
        if (index === null) {
            avatar.selectCharacter(implementation, null);
            return;
        }
        const selectedCharacter = characters[index];
        if (selectedCharacter) avatar.selectCharacter(implementation, selectedCharacter);
    };

    return (
        <Card className="sentio-panel" shadow="none">
            <CardBody className="sentio-panel-body">
                <div className="flex flex-col gap-5">
                    {isLive2d && (
                        <>
                            <Select
                                className="max-w-md"
                                name="characterTypeSelect"
                                label={t('select')}
                                selectedKeys={[characterType]}
                                disallowEmptySelection
                                onSelectionChange={keys => {
                                    if (keys !== 'all') setCharacterType(keys.currentKey as CHARACTER_TYPE);
                                }}
                            >
                                {Object.entries(characterTypeMap).map(([type, label]) => (
                                    <SelectItem key={type}>{label}</SelectItem>
                                ))}
                            </Select>
                        </>
                    )}
                    <ImagesList
                        current={avatar.displayed?.implementation === implementation ? avatar.displayed.character : null}
                        descs={characters}
                        enable={true}
                        showType={isLive2d ? characterType : CHARACTER_TYPE.ALL}
                        choiceFunc={chooseCharacter}
                    />
                    {!characters.some(item => characterType === CHARACTER_TYPE.ALL || item.sub_type === characterType) && <p className="sentio-info text-sm">{t('empty')}</p>}
                    <Button
                        size="sm"
                        variant="flat"
                        className="sentio-secondary-button self-start"
                        isDisabled={!requested.character}
                        onPress={() => chooseCharacter(null)}
                    >
                        {t('clearCharacter')}
                    </Button>
                    {isLive2d && (
                        <details className="sentio-custom-models">
                            <summary>{t('customLink')}<ChevronDownIcon className="size-4" aria-hidden="true" /></summary>
                            <CustomLive2DConfigPanel />
                            <Link className="mt-4 text-xs" href={BUSINESS_COOPERATION_URL} color="primary" isExternal>{t('customLink')}</Link>
                        </details>
                    )}
                </div>
            </CardBody>
        </Card>
    );
}

function GalleryTabs() {
    const t = useTranslations('Products.sentio.gallery');
    return (
        <Tabs aria-label={t('title')} classNames={{ base: "sentio-tabs", tabList: "sentio-tab-list", tab: "sentio-tab", cursor: "sentio-tab-cursor", tabContent: "sentio-tab-label", panel: "sentio-tab-panel" }}>
            <Tab key='characters' title={t('characters.title')}>
                <CharactersTab />
            </Tab>
            <Tab key='backgrounds' title={t('backgrounds.title')}>
                <BackgroundsTab />
            </Tab>
        </Tabs>
    )
}

export function Gallery({ isOpen: open, onClose }: { isOpen: boolean, onClose: () => void }) {
    const t_common = useTranslations('Common');
    const t = useTranslations('Products.sentio.gallery');
    const { isOpen, onOpenChange } = useDisclosure({ isOpen: open, onClose });
    const targetRef = useRef(null);
    const { moveProps } = useDraggable({ targetRef, isDisabled: !isOpen });
    return (
        <Modal
            ref={targetRef}
            isOpen={open}
            onOpenChange={onOpenChange}
            size="5xl"
            placement="center"
            scrollBehavior="inside"
            backdrop="blur"
            classNames={{ base: "sentio-modal sentio-modal-wide", backdrop: "sentio-modal-backdrop", header: "sentio-modal-header", body: "sentio-modal-body", footer: "sentio-modal-footer", closeButton: "sentio-modal-close" }}
        >
            <ModalContent>
                <ModalHeader {...moveProps}>
                    <span className="sentio-modal-icon"><PhotoIcon className="size-5" aria-hidden="true" /></span>
                    <div>{t('title')}<p className="sentio-modal-subtitle">{t('description')}</p></div>
                </ModalHeader>
                <ModalBody>
                    <GalleryTabs />
                </ModalBody>
                <ModalFooter>
                    <span className="sentio-modal-footnote">{t('selectionHint')}</span>
                    <Button className="sentio-secondary-button" variant="flat" onPress={onClose}>
                        {t_common('close')}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    )
}
