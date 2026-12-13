import assert from 'node:assert/strict';
import test from 'node:test';
import { createPcmChunker } from '../lib/utils/pcm.ts';

test('PCM16 keeps little-endian bytes, clips and never reuses an emitted buffer', () => {
    const chunks = [];
    const push = createPcmChunker(4, chunk => chunks.push(chunk));
    push(Float32Array.of(-2));
    assert.equal(chunks.length, 0);
    push(Float32Array.of(2, 0, 0.5, -0.5, 0));
    assert.deepEqual(chunks.map(chunk => [...chunk]), [
        [0, 128, 255, 127], [0, 0, 255, 63], [0, 192, 0, 0],
    ]);
    assert.notEqual(chunks[0].buffer, chunks[1].buffer);
});

test('streaming input preserves sample order across AudioWorklet message boundaries', () => {
    const samples = Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i / 12));
    const expected = Buffer.alloc(samples.length * 2);
    samples.forEach((value, i) => expected.writeInt16LE(Math.trunc(value * (value < 0 ? 32768 : 32767)), i * 2));
    const chunks = [];
    const push = createPcmChunker(640, chunk => chunks.push(chunk));
    for (let i = 0; i < samples.length; i += 128) push(samples.subarray(i, i + 128));
    assert.equal(chunks.length, 50);
    assert.deepEqual(Buffer.concat(chunks), expected);
    for (const size of [0, -2, 1, 3, NaN]) assert.throws(() => createPcmChunker(size, assert.fail), RangeError);
});
