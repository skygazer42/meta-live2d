import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createPcmChunker } from '../lib/utils/pcm.ts';

function recorder() {
    const messages = [];
    let Processor;
    const source = readFileSync(new URL('../public/audio/sentio-input.js', import.meta.url), 'utf8');
    const scope = {
        currentFrame: 0,
        sampleRate: 16000,
        AudioWorkletProcessor: class {
            port = { postMessage: (value, transfer) => {
                const { block, endFrame } = structuredClone(value, { transfer });
                assert.ok(endFrame > scope.currentFrame && endFrame <= scope.currentFrame + 128);
                assert.equal(endFrame % 320, 0);
                messages.push(block);
            } };
        },
        registerProcessor: (_, processor) => { Processor = processor; },
    };
    runInNewContext(source, scope);
    const processor = new Processor({ processorOptions: {
        samples: 320, history: 15, tail: 40, threshold: 0.008,
    } });
    const feed = samples => {
        for (let i = 0; i < samples.length; i += 128) {
            assert.equal(processor.process([[samples.subarray(i, i + 128)]]), true);
            scope.currentFrame += Math.min(128, samples.length - i);
        }
    };
    return { feed, messages };
}

test('quiet rooms and isolated 8 ms clicks never wake the main thread', () => {
    const { feed, messages } = recorder();
    const signal = new Float32Array(16000 * 10).fill(0.004);
    for (let i = 0; i < 10; i++) signal.fill(.3, i * 16000 + 273, i * 16000 + 401);
    feed(signal);
    assert.equal(messages.length, 0);
});

test('low-frequency hum alone stays local, and the original voice samples over it are untouched', () => {
    for (const hz of [40, 50, 60]) {
        const { feed, messages } = recorder();
        const fan = i => .020 * Math.sin(2 * Math.PI * hz * i / 16000);
        feed(Float32Array.from({ length: 32000 }, (_, i) => fan(i)));
        assert.equal(messages.length, 0);
        const speech = Float32Array.from({ length: 16000 }, (_, i) => fan(i) + .04 * Math.sin(i / 17));
        feed(speech);
        feed(Float32Array.from({ length: 32000 }, (_, i) => fan(i)));
        const output = Float32Array.from(messages.flatMap(m => [...m]));
        assert.deepEqual(output.slice(4800, 20800), speech);
        // The filter can ring for one packet at an abrupt cut to hum.
        assert.ok([40, 41].includes((output.length - 20800) / 320));
    }
});

test('the first 300 ms and every voiced sample survive sleep and packet wrap, byte for byte', () => {
    const { feed, messages } = recorder();
    const input = Float32Array.from({ length: 320 * 180 }, (_, i) =>
        Math.sin(i / 9) * (i >= 320 * 23 && i < 320 * 48 || i >= 320 * 123 && i < 320 * 140 ? .35 : .002));
    feed(input);
    const encode = arrays => {
        const bytes = [];
        const push = createPcmChunker(640, data => bytes.push(data));
        for (const samples of arrays) push(samples);
        return Buffer.concat(bytes);
    };
    const expected = [input.slice(320 * 8, 320 * 88), input.slice(320 * 108)];
    assert.deepEqual(encode(messages), encode(expected));
    assert.equal(messages.filter(m => m.length > 320).length, 2);
});

test('a cold start neither adds artificial silence nor drops the first voiced packet', () => {
    const { feed, messages } = recorder();
    const samples = Float32Array.from({ length: 960 }, (_, i) => .12 * Math.sin(i / 7));
    feed(samples);
    assert.equal(messages.length, 2);
    assert.deepEqual([...messages[0], ...messages[1]], [...samples]);
});
