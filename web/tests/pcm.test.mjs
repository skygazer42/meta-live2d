import assert from 'node:assert/strict';
import test from 'node:test';
import { createPcmChunker, createSileroPackets } from '../lib/utils/pcm.ts';
import { createSpeechGate, createSpeechStream } from '../lib/utils/speech-gate.ts';

test('local Silero rejects isolated positives and preserves the first syllable and pause once', () => {
    const packets = [], events = [];
    const stream = createSpeechStream(createSpeechGate('off', assert.fail), {
        start: () => events.push('start'), end: () => events.push('end'),
        send: data => packets.push(data),
    });
    const receive = createSileroPackets(stream.push);
    let now = 0;
    function feed(score, value = 0) {
        now += 96;
        receive(score, new Float32Array(1536).fill(value), now);
    }
    for (let i = 0; i < 60; i++) feed(i % 3 ? .55 : .95);
    assert.deepEqual(events, []);
    feed(.9, .25);
    feed(.94, .5);
    feed(.44, -.5);
    for (let i = 0; i < 8; i++) feed(.1);
    assert.deepEqual(events, ['start', 'end']);
    assert.ok(packets.every(p => p.byteLength === 640));
    const raw = Buffer.concat(packets);
    const samples = Array.from({ length: raw.length / 2 }, (_, i) => raw.readInt16LE(i * 2)).filter(Boolean);
    assert.deepEqual(samples, [8191, 16383, -16384].flatMap(v => Array(1536).fill(v)));
    assert.equal(stream.complete(now), true);
    feed(.95, .5);
    feed(.95, .5);
    assert.deepEqual(events, ['start', 'end', 'start']);
});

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
