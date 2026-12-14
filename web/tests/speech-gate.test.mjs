import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpeechGate, createSpeechStream } from '../lib/utils/speech-gate.ts';
import { createPcmChunker } from '../lib/utils/pcm.ts';
import { startVisionFrames } from '../lib/utils/vision-frames.ts';

function fixture(mode = 'lip') {
    const capture = [], sent = [], events = [];
    const gate = createSpeechGate(mode, value => capture.push(value));
    const stream = createSpeechStream(gate, {
        start: () => events.push('start'), end: () => events.push('end'),
        send: pcm => sent.push(pcm[0]),
    });
    const push = (index, voice) => stream.push(Uint8Array.of(index), voice ? .1 : 0, index * 20);
    return { gate, stream, push, capture, sent, events };
}

test('the microphone stays local in silence and unconfirmed speech cannot interrupt playback', () => {
    const { gate, push, capture, sent, events } = fixture();
    for (let i = 0; i < 100; i++) push(i, false);
    assert.deepEqual(capture, []);
    for (let i = 100; i < 160; i++) {
        push(i, i < 120);
        gate.observe(i * 20, i * 20 + 1, i < 110, i >= 110);
    }
    assert.deepEqual(capture, [true, false]);
    assert.deepEqual(sent, []);
    assert.deepEqual(events, []);
});

test('late visual confirmation preserves the beginning exactly once and produces a single end', () => {
    const { gate, push, sent, events, stream, capture } = fixture();
    for (let i = 0; i < 30; i++) push(i, i >= 20);
    assert.deepEqual(sent, []);
    gate.observe(440, 592, true, true);
    for (let i = 30; i <= 50; i++) push(i, true);
    assert.deepEqual(sent, Array.from({ length: 46 }, (_, i) => i + 5));
    for (let i = 51; i < 85; i++) push(i, false);
    assert.deepEqual(events, ['start']);
    for (let i = 85; i < 95; i++) push(i, false);
    assert.deepEqual(events, ['start', 'end']);
    assert.deepEqual(capture, [true, false]);
    assert.equal(stream.phase, 'waiting');
    stream.reset(1900);
    push(96, true);
    gate.observe(1800, 1930, true, true);
    push(97, true);
    assert.deepEqual(events, ['start', 'end']);
    gate.observe(1940, 1950, true, true);
    push(98, true);
    assert.deepEqual(sent.slice(-3), [96, 97, 98]);
});

test('continuous lip observations renew permission, lost faces and stale observations stop packets', () => {
    const { push, sent, gate } = fixture();
    push(0, true);
    for (let i = 1; i <= 200; i++) {
        if (i % 5 === 1) gate.observe(i * 20 - 1, i * 20, true, true);
        push(i, true);
    }
    assert.equal(sent.length, 201);
    gate.observe(4010, 4011, false, false);
    push(201, true);
    gate.observe(4022, 4030, true, false);
    push(202, true);
    assert.equal(sent.length, 201);
    gate.observe(4050, 4051, true, true);
    push(203, true);
    gate.observe(4051, 5100, true, true);
    push(255, true);
    assert.equal(sent.at(-1), 203);
});

test('a lost face ends previously admitted speech even when there is continuous noise', () => {
    const { gate, stream, push, sent, events } = fixture();
    push(0, true);
    gate.observe(5, 10, true, true);
    push(1, true);
    gate.observe(21, 25, false, false);
    for (let i = 2; i < 40; i++) push(i, true);
    assert.deepEqual(sent, [0, 1]);
    assert.deepEqual(events, ['start', 'end']);
    assert.equal(stream.complete(790), true);
    for (let i = 40; i < 80; i++) push(i, false);
    assert.deepEqual(events, ['start', 'end']);
    assert.equal(stream.phase, 'idle');
});

test('OpenCV requires a face without requiring lips; audio-only mode never calls the camera', () => {
    const face = fixture('face');
    face.push(0, true);
    face.gate.observe(5, 6, false, false);
    face.push(1, true);
    assert.deepEqual(face.sent, []);
    face.gate.observe(21, 22, true, false);
    face.push(2, true);
    assert.deepEqual(face.sent, [1, 2]);
    const audio = fixture('off');
    audio.push(0, true);
    audio.push(35, false);
    assert.deepEqual(audio.events, ['start', 'end']);
    assert.deepEqual(audio.capture, []);
});

test('the next utterance has its own permission and survives a delayed previous final', () => {
    const { gate, stream, push, sent, events, capture } = fixture();
    push(0, true);
    gate.observe(5, 10, true, true);
    push(1, true);
    push(36, false);
    for (let i = 37; i <= 65; i++) push(i, i >= 45);
    assert.equal(stream.phase, 'waiting');
    assert.deepEqual(sent, [0, 1]);
    assert.deepEqual(capture, [true, false, true]);
    gate.observe(1000, 1300, true, true);
    assert.equal(stream.complete(1310), true);
    assert.equal(stream.complete(1311), false);
    push(66, true);
    assert.deepEqual(sent, [0, 1, ...Array.from({ length: 30 }, (_, i) => i + 37)]);
    push(101, false);
    assert.deepEqual(events, ['start', 'end', 'start', 'end']);
    assert.equal(stream.complete(2030), true);
    assert.equal(stream.phase, 'idle');
});

test('pending audio is bounded and cancellation invalidates both the queue and late results', () => {
    const { stream, push, sent, events } = fixture('off');
    assert.equal(stream.complete(0), false);
    push(0, true);
    push(35, false);
    for (let i = 36; i < 156; i++) push(i, true);
    assert.deepEqual(sent, [0]);
    stream.complete(3110);
    push(156, true);
    assert.equal(sent.length, 66);
    assert.equal(sent[1], 92);
    push(191, false);
    push(192, true);
    stream.reset(3850);
    assert.equal(stream.complete(3860), false);
    push(194, true);
    assert.deepEqual(sent.slice(-2), [156, 194]);
    assert.deepEqual(events, ['start', 'end', 'start', 'end', 'start']);
});

test('no late replay of expired speech, background noise or superseded camera evidence', () => {
    const { stream, gate, push, sent } = fixture();
    for (let i = 0; i < 100; i++) push(i, true);
    gate.observe(1981, 1990, true, true);
    push(100, true);
    assert.ok(sent.length <= 16);
    gate.observe(2001, 2010, false, false);
    gate.observe(2000, 2011, true, true);
    push(101, true);
    assert.equal(sent.at(-1), 100);
    push(136, false);
    push(137, true);
    gate.observe(2741, 2742, true, true);
    push(172, false);
    assert.equal(stream.complete(3450), true);
    push(173, false);
    assert.equal(sent.at(-1), 100);
});

test('file recognition uses evidence from this utterance only and rejects missing faces', () => {
    const { gate } = fixture();
    gate.begin(100);
    gate.observe(99, 120, true, true);
    gate.observe(210, 220, true, false);
    assert.equal(gate.finish(1000), false);
    gate.begin(1200);
    gate.observe(1300, 1310, true, true);
    gate.observe(2100, 2110, true, false);
    assert.equal(gate.finish(2400), true);
    gate.begin(2500);
    gate.observe(2600, 2620, true, true);
    gate.observe(2630, 2650, false, false);
    assert.equal(gate.finish(2700), false);
    assert.equal(gate.finish(2710), false);
});

test('RMS is calculated for each completed PCM packet across worklet boundaries', () => {
    const values = [];
    const push = createPcmChunker(8, (_, rms) => values.push(rms));
    push(Float32Array.of(1, 0, 0));
    push(Float32Array.of(0, 0, 0, 0, 0, -0.5, -0.5, 0.5, 0.5));
    assert.deepEqual(values, [.5, 0, .5]);
});

test('suspension drains the previous reply before resuming and drops stale encodes', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let time = 0;
    t.mock.method(performance, 'now', () => time);
    const tick = async ms => { time += ms; t.mock.timers.tick(ms); await Promise.resolve(); };
    const sent = [];
    const pending = Promise.withResolvers();
    let index = 0;
    const loop = startVisionFrames(10, () => ++index === 1 ? pending.promise : Promise.resolve(index),
        frame => sent.push(frame), assert.fail, false);
    await tick(10000);
    assert.equal(index, 0);
    loop.setActive(true);
    await tick(0);
    loop.setActive(false);
    loop.setActive(true);
    pending.resolve(1);
    await pending.promise;
    await tick(100);
    assert.deepEqual(sent, [2]);
    loop.setActive(false);
    loop.setActive(true);
    await tick(300);
    assert.equal(loop.acknowledge(), false);
    await tick(0);
    assert.deepEqual(sent, [2, 3]);
    assert.equal(loop.acknowledge(), true);
    loop.stop();
});
