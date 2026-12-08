import { getSrcPath } from '@/lib/path';
import type { RendererOptions } from './catalog';

let coreLoading: Promise<void> | undefined;

function loadCore() {
    if (typeof Live2DCubismCore !== 'undefined') return Promise.resolve();

    return coreLoading ??= new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        const fail = () => {
            clearTimeout(timeout);
            script.remove();
            reject(new Error('Cubism Core could not be loaded'));
        };
        const timeout = window.setTimeout(fail, 15_000);
        script.onload = () => {
            clearTimeout(timeout);
            if (typeof Live2DCubismCore === 'undefined') fail();
            else resolve();
        };
        script.onerror = fail;
        script.src = getSrcPath('sentio/core/live2dcubismcore.min.js');
        document.head.appendChild(script);
    }).catch(error => {
        coreLoading = undefined;
        throw error;
    });
}

export async function mount(options: RendererOptions) {
    const { container, character, signal, getMouthOpen, getActivity, onReady, onError } = options;
    if (!character.link || !/^[^/?#\\]+$/.test(character.name)) {
        throw new Error('Invalid Live2D character');
    }

    await loadCore();
    signal.throwIfAborted();
    const { LAppDelegate } = await import('@/lib/live2d/src/lappdelegate');
    signal.throwIfAborted();

    const canvas = document.createElement('canvas');
    canvas.className = 'block size-full';
    canvas.addEventListener('webglcontextlost', () => onError(new Error('Live2D WebGL context was lost')), { signal });
    const delegate = new LAppDelegate(canvas);
    container.appendChild(canvas);

    signal.addEventListener('abort', () => {
        try {
            delegate.release();
        } finally {
            canvas.remove();
        }
    }, { once: true });

    delegate.initialize();
    delegate.changeCharacter(character, signal, getMouthOpen, getActivity, onReady, onError);
    delegate.run(onError);
}
