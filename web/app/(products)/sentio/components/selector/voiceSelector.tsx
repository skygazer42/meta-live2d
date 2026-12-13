'use client'

import { useState, useRef, useEffect, useSyncExternalStore, memo } from "react";
import { Autocomplete, AutocompleteItem, Button } from "@heroui/react";
import { useSentioTtsStore } from "@/lib/store/sentio";
import { PauseCircleIcon, PlayCircleIcon } from "@heroicons/react/24/outline";
import { api_tts_infer } from "@/lib/api/server";
import { base64ToArrayBuffer } from "@/lib/func";
import { createSpeechPlayer } from '../../speech-player';
import { SENTIO_VOICE_TEST_ZH } from '@/lib/constants';

function VoiceSelector(props: {
    name: string, 
    key: string,
    description: string, 
    required: boolean, 
    choices: string[], 
    default: string, 
}) {
    const [player] = useState(() => createSpeechPlayer());
    const [loading, setLoading] = useState(false);
    const status = useSyncExternalStore(player.subscribe, player.getStatus, player.getStatus);
    const { engine, settings, setSettings } = useSentioTtsStore();
    const controller = useRef<AbortController | null>(null);

    useEffect(() => () => {
        controller.current?.abort();
        player.dispose();
    }, [player]);

    const stopAudio = () => {
        controller.current?.abort();
        controller.current = null;
        setLoading(false);
        player.stop();
    };
    const startAudio = async () => {
        if (status === 'blocked') return player.unlock();
        if (controller.current) return;
        const request = new AbortController();
        controller.current = request;
        setLoading(true);
        try {
            void player.unlock();
            const text = SENTIO_VOICE_TEST_ZH[Math.floor(Math.random() * SENTIO_VOICE_TEST_ZH.length)];
            const audio = await api_tts_infer(engine, settings, text, request.signal);
            if (audio && !request.signal.aborted) player.enqueue(base64ToArrayBuffer(audio));
        } finally {
            if (controller.current === request) {
                controller.current = null;
                setLoading(false);
            }
        }
    };
    const onSelectionChange = (e: any) => {
        stopAudio();
        setSettings({ ...settings, [props.name]: e as string })
    }
    return (
        <div className="flex flex-row items-center justify-center max-w-md gap-2">
            <Autocomplete
                name={props.name}
                label={props.name}
                required={props.required}
                placeholder={props.description}
                selectedKey={settings[props.name] as string}
                onSelectionChange={onSelectionChange}
            >
                {
                    props.choices.map((choice) => (
                        <AutocompleteItem key={choice as string}>{choice}</AutocompleteItem>
                    ))
                }
            </Autocomplete>
            <Button isIconOnly isLoading={loading} aria-label={status === 'playing' ? 'Stop preview' : 'Play preview'}
                variant="light" onPress={status === 'playing' ? stopAudio : startAudio}>
                {status === 'playing' ? <PauseCircleIcon className="size-6" /> : <PlayCircleIcon className="size-6" />}
            </Button>
        </div>
    )
}

export default memo(VoiceSelector);
