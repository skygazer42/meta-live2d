// One capture, encode and server response at a time. Never queue old camera frames.
export function startVisionFrames(
    fps: number,
    capture: () => Promise<string | null>,
    send: (frame: string) => void,
    fail: (error: unknown) => void,
) {
    const interval = 1000 / fps;
    let stopped = false;
    let waiting = false;
    let next = 0;
    let timer: ReturnType<typeof setTimeout>;

    function schedule() {
        if (stopped) return;
        timer = setTimeout(tick, Math.max(0, Math.ceil(next - performance.now())));
    }

    async function tick() {
        if (stopped) return;
        next = performance.now() + interval;
        try {
            const frame = await capture();
            if (stopped) return;
            if (!frame) return schedule();
            waiting = true;
            timer = setTimeout(() => fail(new Error('Vision response timed out')), 15_000);
            send(frame);
        } catch (error) {
            if (!stopped) fail(error);
        }
    }

    schedule();
    return {
        acknowledge() {
            if (!waiting || stopped) return;
            waiting = false;
            clearTimeout(timer);
            schedule();
        },
        stop() {
            stopped = true;
            clearTimeout(timer);
        },
    };
}
