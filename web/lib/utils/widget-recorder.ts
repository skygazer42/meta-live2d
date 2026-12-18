/** One owned microphone stream and AudioContext per spoken turn. */
export class WidgetRecorder {
    private stream?: MediaStream;
    private context?: AudioContext;
    private source?: MediaStreamAudioSourceNode;
    private node?: AudioWorkletNode;
    private chunks: Float32Array[] = [];
    private samples = 0;
    private stopped = false;
    onprogress?: (value: { duration: number; vol: number }) => void;

    private moduleUrl: string;
    private deviceId: string;
    constructor(moduleUrl: string, deviceId = '') { this.moduleUrl = moduleUrl; this.deviceId = deviceId; }

    async start() {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: {
            ...(this.deviceId ? { deviceId: { exact: this.deviceId } } : {}),
            echoCancellation: true, noiseSuppression: true, channelCount: 1,
        } });
        if (this.stopped) { stream.getTracks().forEach(track => track.stop()); return; }
        this.stream = stream;
        const context = this.context = new AudioContext({ sampleRate: 16000 });
        await context.resume();
        await context.audioWorklet.addModule(this.moduleUrl);
        if (this.stopped) return;
        const node = this.node = new AudioWorkletNode(context, 'widget-recorder');
        node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
            if (this.stopped) return;
            this.chunks.push(data);
            this.samples += data.length;
            let energy = 0;
            for (const sample of data) energy += sample * sample;
            this.onprogress?.({ duration: this.samples / context.sampleRate, vol: Math.sqrt(energy / data.length) * 300 });
        };
        this.source = context.createMediaStreamSource(stream);
        this.source.connect(node);
        node.connect(context.destination); // Processor outputs silence, never microphone feedback.
    }

    stop() {
        this.stopped = true;
        this.source?.disconnect();
        this.node?.disconnect();
        if (this.node) { this.node.port.onmessage = null; this.node.port.close(); }
        this.stream?.getTracks().forEach(track => track.stop());
    }

    getWAVBlob() {
        return encodeWidgetWav(this.chunks, this.context?.sampleRate ?? 16000);
    }

    async destroy() {
        this.stop();
        if (this.context && this.context.state !== 'closed') await this.context.close();
        this.chunks = [];
    }
}

export function encodeWidgetWav(chunks: Float32Array[], sampleRate: number): Blob {
    const samples = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const view = new DataView(new ArrayBuffer(44 + samples * 2));
    const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
    text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, samples * 2, true);
    let offset = 44;
    for (const chunk of chunks) for (const value of chunk) {
        const sample = Math.max(-1, Math.min(1, value));
        view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true); offset += 2;
    }
    return new Blob([view.buffer], { type: 'audio/wav' });
}
