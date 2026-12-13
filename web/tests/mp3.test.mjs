import assert from 'node:assert/strict';
import test from 'node:test';
import { convertFloat32ArrayToMp3, encodeRecording } from '../lib/utils/mp3.ts';

function wave(samples) {
    const bytes = Buffer.alloc(44 + samples.length * 2);
    bytes.write('RIFF');
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.write('WAVEfmt ', 8);
    bytes.writeUInt32LE(16, 16);
    bytes.writeUInt16LE(1, 20);
    bytes.writeUInt16LE(1, 22);
    bytes.writeUInt32LE(16000, 24);
    bytes.writeUInt32LE(32000, 28);
    bytes.writeUInt16LE(2, 32);
    bytes.writeUInt16LE(16, 34);
    bytes.write('data', 36);
    bytes.writeUInt32LE(samples.length * 2, 40);
    samples.forEach((sample, i) => bytes.writeInt16LE(Math.trunc(sample * (sample < 0 ? 32768 : 32767)), 44 + i * 2));
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
}

test('WAV and floating-point recordings preserve audio shorter than one MP3 frame and any final tail', async () => {
    for (const length of [700, 1152, 1920]) {
        const samples = Float32Array.from({ length }, (_, i) => i < length - 640 ? 0 : Math.sin(i / 5) * 0.7);
        const encoded = await convertFloat32ArrayToMp3(samples).arrayBuffer();
        assert.deepEqual(encoded, await encodeRecording(wave(samples)).arrayBuffer());
        assert.notDeepEqual(encoded, await convertFloat32ArrayToMp3(new Float32Array(length)).arrayBuffer());
    }
});
