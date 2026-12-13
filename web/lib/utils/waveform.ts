export function drawWaveform(ctx: CanvasRenderingContext2D, samples: Float32Array, width: number, height: number, spacing: number) {
    ctx.clearRect(0, 0, width, height);
    if (!samples.length || width <= 0 || height <= 0) return;
    const bars = Math.min(samples.length, Math.max(1, Math.floor(width / spacing)));
    const middle = height / 2;
    ctx.beginPath();
    let start = 0;
    for (let i = 0; i < bars; i++) {
        const end = Math.floor((i + 1) * samples.length / bars);
        let sum = 0;
        for (let j = start; j < end; j++) sum += samples[j];
        const amplitude = Math.max(-1, Math.min(1, sum / (end - start)));
        const y = middle - amplitude * middle;
        const x = i * width / bars;
        if (ctx.roundRect) ctx.roundRect(x, y, 2, middle - y, 1);
        else ctx.rect(x, y, 2, middle - y);
        start = end;
    }
    ctx.fill();
}

export function createWaveform(canvas: HTMLCanvasElement, spacing: number) {
    const ctx = canvas.getContext('2d');
    let latest: Float32Array | undefined;
    let frame: number | undefined;
    let width = 0;
    let height = 0;

    function paint() {
        frame = undefined;
        if (ctx && latest) drawWaveform(ctx, latest, width, height, spacing);
    }

    const observer = new ResizeObserver(([entry]) => {
        width = entry.contentRect.width;
        height = entry.contentRect.height;
        const ratio = window.devicePixelRatio || 1;
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        if (ctx) {
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
            ctx.fillStyle = 'rgb(215, 183, 237)';
        }
        if (latest && frame === undefined) paint();
    });
    observer.observe(canvas);
    return {
        push(samples: Float32Array) {
            latest = samples;
            frame ??= requestAnimationFrame(paint);
        },
        dispose() {
            observer.disconnect();
            if (frame !== undefined) cancelAnimationFrame(frame);
            latest = undefined;
        },
    };
}
