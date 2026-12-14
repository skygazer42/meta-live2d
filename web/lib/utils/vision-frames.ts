/** Wait for a newly presented camera frame. A frozen video can still have readyState=4. */
export function createCameraSampler(video: HTMLVideoElement) {
    let cancel: (() => void) | undefined;
    let previous = -1;

    function count() {
        return video.getVideoPlaybackQuality?.().totalVideoFrames ?? video.currentTime;
    }

    return {
        reset() {
            cancel?.();
            previous = count();
        },
        next(): Promise<number | null> {
            return new Promise((resolve, reject) => {
                let handle: number;
                let poll: ReturnType<typeof setTimeout>;
                const timeout = setTimeout(() => {
                    clear();
                    reject(new Error('Camera stopped delivering frames'));
                }, 1000);
                function clear() {
                    clearTimeout(timeout);
                    clearTimeout(poll);
                    if (handle !== undefined) video.cancelVideoFrameCallback(handle);
                    cancel = undefined;
                }
                cancel = () => {
                    clear();
                    resolve(null);
                };
                if (video.requestVideoFrameCallback) {
                    handle = video.requestVideoFrameCallback((now, metadata) => {
                        clear();
                        resolve(Math.min(now, metadata.presentationTime));
                    });
                } else {
                    const check = () => {
                        const current = count();
                        if (current === previous) {
                            poll = setTimeout(check, 32);
                            return;
                        }
                        previous = current;
                        clear();
                        resolve(performance.now());
                    };
                    check();
                }
            });
        },
    };
}

// One capture, encode and server response at a time. Never queue old camera frames.
export function startVisionFrames<T>(
    fps: number,
    capture: () => Promise<T | null>,
    send: (frame: T) => void,
    fail: (error: unknown) => void,
    active = true,
) {
    const interval = 1000 / fps;
    let stopped = false;
    let waiting = false;
    let encoding = false;
    let generation = 0;
    let sentGeneration = 0;
    let next = 0;
    let timer: ReturnType<typeof setTimeout>;

    function schedule() {
        if (stopped || !active || waiting || encoding) return;
        clearTimeout(timer);
        timer = setTimeout(tick, Math.max(0, Math.ceil(next - performance.now())));
    }

    async function tick() {
        if (stopped || !active) return;
        const current = generation;
        encoding = true;
        next = performance.now() + interval;
        try {
            const frame = await capture();
            encoding = false;
            if (stopped) return;
            if (!frame || current !== generation) return schedule();
            waiting = true;
            sentGeneration = current;
            timer = setTimeout(() => fail(new Error('Vision response timed out')), 15_000);
            send(frame);
        } catch (error) {
            encoding = false;
            if (!stopped && current === generation) fail(error);
            else schedule();
        }
    }

    schedule();
    return {
        setActive(value: boolean) {
            if (stopped || active === value) return;
            active = value;
            generation++;
            // Keep the outstanding response and its timeout until it is drained.
            if (!waiting) clearTimeout(timer);
            schedule();
        },
        acknowledge() {
            if (!waiting || stopped) return false;
            waiting = false;
            clearTimeout(timer);
            schedule();
            return active && generation === sentGeneration;
        },
        stop() {
            stopped = true;
            clearTimeout(timer);
        },
    };
}
