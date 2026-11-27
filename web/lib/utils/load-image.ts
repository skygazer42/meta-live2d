export function loadImage(url: string, signal: AbortSignal): Promise<HTMLImageElement> {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const image = new Image();
        const cleanup = () => {
            signal.removeEventListener('abort', abort);
            image.onload = null;
            image.onerror = null;
        };
        const abort = () => {
            cleanup();
            image.removeAttribute('src');
            reject(signal.reason);
        };
        image.onload = () => {
            cleanup();
            resolve(image);
        };
        image.onerror = () => {
            cleanup();
            reject(new Error(`Could not load ${url}`));
        };
        signal.addEventListener('abort', abort, { once: true });
        image.crossOrigin = 'anonymous';
        image.src = url;
    });
}
