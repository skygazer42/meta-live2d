/** Mono PCM16-LE. Each completed buffer belongs to the receiver (including pre-roll). */
export function createPcmChunker(bytes: number, emit: (chunk: Uint8Array, rms: number) => void) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes % 2) {
        throw new RangeError('PCM16 chunks require a positive even byte count');
    }
    let buffer = new DataView(new ArrayBuffer(bytes));
    let offset = 0;
    let energy = 0;
    return (samples: Float32Array) => {
        for (let i = 0; i < samples.length; i++) {
            const sample = Math.max(-1, Math.min(1, samples[i]));
            energy += sample * sample;
            buffer.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
            offset += 2;
            if (offset === bytes) {
                const chunk = new Uint8Array(buffer.buffer);
                buffer = new DataView(new ArrayBuffer(bytes));
                offset = 0;
                const rms = Math.sqrt(energy / (bytes / 2));
                energy = 0;
                emit(chunk, rms);
            }
        }
    };
}

export type SpeechPacket = (pcm: Uint8Array, voiced: boolean, at: number) => void;
export const speechStartProbability = 0.8;
export const speechContinueProbability = 0.35;

/** Bridge the local legacy Silero model (96 ms) to 20 ms ASR packets.
 * Quiet frames stay in a small lookback buffer without PCM conversion. */
export function createSileroPackets(emit: SpeechPacket) {
    const lookback: Float32Array[] = [];
    let candidate = false;
    let listening = false;
    let silentFrames = 0;
    let pack: ReturnType<typeof createPcmChunker>;
    let voiced = false;
    let packetAt = 0;

    return (probability: number, frame: Float32Array, now: number) => {
        if (!listening) {
            const positive = probability >= speechStartProbability;
            if (!positive || !candidate) {
                if (lookback.length === 5) lookback.shift();
                lookback.push(frame);
                candidate = positive;
                return false;
            }
            // Two consecutive positive frames. Replay the first one as voice,
            // so the normal stream pre-roll still covers the start of speech.
            listening = true;
            candidate = false;
            packetAt = now - (lookback.length + 1) * 96 + 20;
            pack = createPcmChunker(640, pcm => {
                emit(pcm, voiced, packetAt);
                packetAt += 20;
            });
            for (let i = 0; i < lookback.length; i++) {
                voiced = i === lookback.length - 1;
                pack(lookback[i]);
            }
            lookback.length = 0;
        }
        voiced = probability >= speechContinueProbability;
        pack(frame);
        silentFrames = voiced ? 0 : silentFrames + 1;
        // Eight frames cover the 700 ms endpoint, including a partial packet.
        if (silentFrames >= 8) {
            listening = false;
            silentFrames = 0;
        }
        return true;
    };
}
