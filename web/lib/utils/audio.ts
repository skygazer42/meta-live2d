import { getSrcPath } from '../path';
import { createPcmChunker, type SpeechPacket } from './pcm';
import { energyThreshold, packetMs, preRollMs, silenceMs } from './speech-gate';

const sampleRate = 16000;
const samples = sampleRate * packetMs / 1000;

/** One capture session. The worklet keeps quiet audio off the UI thread. */
export class SpeechRecorder {
    private context?: AudioContext;
    private stream?: MediaStream;
    private node?: AudioWorkletNode;
    private stopped = false;

    constructor(
        private onPacket: SpeechPacket,
        private onWaveform: (samples: Float32Array) => void,
        private onError: () => void,
    ) {}

    async start() {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { sampleRate, channelCount: 1, echoCancellation: true, noiseSuppression: true },
        });
        if (this.stopped) {
            stream.getTracks().forEach(track => track.stop());
            return;
        }
        this.stream = stream;
        for (const track of stream.getAudioTracks()) track.onended = this.onError;
        const context = this.context = new AudioContext({ sampleRate });
        await context.audioWorklet.addModule(getSrcPath('audio/sentio-input.js'));
        if (this.stopped) return;
        const node = this.node = new AudioWorkletNode(context, 'sentio-input', {
            processorOptions: {
                samples, history: Math.ceil(preRollMs / packetMs),
                // Keep delivering until the silence endpoint, with room for scheduling jitter.
                tail: Math.ceil(silenceMs / packetMs) + 5, threshold: energyThreshold,
            },
        });
        let at = 0, remaining = 0, voiced = false;
        const pack = createPcmChunker(samples * 2, (pcm, rms) => {
            // The last two packets triggered the wake-up. Earlier packets are padding.
            this.onPacket(pcm, remaining <= 2 && voiced && rms > energyThreshold, at);
            at += packetMs;
            remaining--;
        });
        node.onprocessorerror = this.onError;
        node.port.onmessage = ({ data }: MessageEvent<{ block: Float32Array; endFrame: number; voiced: boolean }>) => {
            const { block, endFrame } = data;
            voiced = data.voiced;
            remaining = block.length / samples;
            // Event delivery can bunch up during layout. Keep the silence between
            // packets on the capture timeline when mapping to the camera clock.
            const queuedMs = Math.max(0, context.currentTime - endFrame / sampleRate) * 1000;
            at = performance.now() - queuedMs - (remaining - 1) * packetMs;
            pack(block);
            this.onWaveform(block.length > samples ? block.subarray(-samples) : block);
        };
        context.createMediaStreamSource(stream).connect(node);
    }

    stop() {
        if (this.stopped) return;
        this.stopped = true;
        if (this.node) {
            this.node.onprocessorerror = null;
            this.node.port.onmessage = null;
            this.node.port.close();
            this.node.disconnect();
        }
        this.stream?.getTracks().forEach(track => {
            track.onended = null;
            track.stop();
        });
        void this.context?.close();
    }
}
