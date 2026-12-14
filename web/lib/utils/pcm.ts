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
