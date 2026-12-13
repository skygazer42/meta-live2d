'use client'

import { useState } from "react";
import dynamic from 'next/dynamic';
import { 
    Dropdown, 
    DropdownMenu,
    DropdownItem, 
    DropdownTrigger, 
    Button
} from "@heroui/react";
import { GithubIcon } from '@/components/icons/github';
import { 
    Cog8ToothIcon, 
    ChevronDownIcon, 
    Bars3Icon, 
    PhotoIcon, 
    AcademicCapIcon
} from "@heroicons/react/24/solid";
import { useTranslations } from 'next-intl';
import { SENTIO_GITHUB_URL, SENTIO_GUIDE_URL } from '@/lib/constants';
const Settings = dynamic(() => import('./settings').then(module => module.Settings), { ssr: false });
const Gallery = dynamic(() => import('./gallery').then(module => module.Gallery), { ssr: false });


export function Items() {
    const t = useTranslations('Products.sentio.items');
    const [isOpen, setIsOpen] = useState(false);
    const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>();
    const [isGalleryOpen, setIsGalleryOpen] = useState<boolean>();
    const blurActiveElement = () => {
        if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
        }
    };
    const openSettings = () => {
        blurActiveElement();
        setIsSettingsOpen(true);
    };
    const openGallery = () => {
        blurActiveElement();
        setIsGalleryOpen(true);
    };

    return (
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <Button className="sentio-tool-button" variant="light" aria-label={t('gallery')} title={t('gallery')} onPress={openGallery}>
                <PhotoIcon className="size-[18px] shrink-0" aria-hidden="true" />
                <span className="hidden xl:inline">{t('gallery')}</span>
            </Button>
            <Button className="sentio-tool-button" variant="light" aria-label={t('setting')} title={t('setting')} onPress={openSettings}>
                <Cog8ToothIcon className="size-[18px] shrink-0" aria-hidden="true" />
                <span className="hidden xl:inline">{t('setting')}</span>
            </Button>
            <Dropdown 
                placement="bottom-end"
                classNames={{ content: "sentio-popover" }}
                onOpenChange={(isOpen) => setIsOpen(isOpen)}
            >
                <DropdownTrigger>
                    <Button
                        isIconOnly
                        variant="light"
                        className="sentio-tool-button"
                        aria-label={t('more')}
                    > 
                        {isOpen? <ChevronDownIcon className="size-[18px]"/> : <Bars3Icon className="size-[18px]"/>}
                    </Button>

                </DropdownTrigger>
                <DropdownMenu
                    aria-label="Items Actions" 
                    variant="flat"
                >   
                    <DropdownItem 
                        key="setting"
                        startContent={<Cog8ToothIcon className="size-6"/>}
                        onPress={openSettings}
                    >
                        {t('setting')}
                    </DropdownItem>

                    <DropdownItem 
                        key="gallery"
                        startContent={<PhotoIcon className="size-6"/>}
                        onPress={openGallery}
                    >
                        {t('gallery')}
                    </DropdownItem>

                    <DropdownItem 
                        key="guide"
                        startContent={<AcademicCapIcon className="size-6"/>}
                        onPress={() => window.open(SENTIO_GUIDE_URL, '_blank')}
                    >
                        {t('guide')}
                    </DropdownItem>

                    <DropdownItem 
                        key="open"
                        startContent={<GithubIcon className="size-6"/>}
                        onPress={() => window.open(SENTIO_GITHUB_URL, '_blank')}
                    >
                        {t('open')}
                    </DropdownItem>
                </DropdownMenu>
            </Dropdown>
            {isSettingsOpen !== undefined && <Settings isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />}
            {isGalleryOpen !== undefined && <Gallery isOpen={isGalleryOpen} onClose={() => setIsGalleryOpen(false)} />}
        </div>
    )
}
