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
    const push = (index, voice) => stream.push(Uint8Array.of(index), voice, index * 20);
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
    assert.deepEqual(sent, Array.from({ length: 25 }, (_, i) => i + 5));
    assert.deepEqual(events, ['start']);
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

test('a response after silence or detachment cannot start the recognizer', () => {
    const stale = fixture();
    stale.push(0, true);
    stale.gate.observe(50, 720, true, true);
    assert.deepEqual(stale.events, []);
    const old = fixture();
    old.push(0, true);
    old.stream.dispose(20);
    old.gate.observe(10, 40, true, true);
    old.gate.begin(100);
    old.gate.observe(120, 130, true, true);
    assert.deepEqual(old.sent, []);
    assert.deepEqual(old.events, []);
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

test('only sustained, recent lip closure can shorten the silence endpoint', () => {
    for (const mode of ['lip', 'face', 'off', 'late', 'one', 'reopened', 'lost', 'legacy']) {
        const f = fixture(mode === 'face' || mode === 'off' ? mode : 'lip');
        f.push(0, true);
        f.gate.observe(10, 15, true, true);
        f.push(1, true);
        for (let i = 2; i <= 26; i++) {
            const now = i * 20;
            if (i === 6 || i === 11 || i === 16 || i === 21) {
                if (mode === 'one' && i !== 21 || mode === 'late' && i > 11) continue;
                const closed = mode !== 'legacy' && !(mode === 'reopened' && i === 21);
                f.gate.observe(now - 1, now, mode !== 'lost', mode !== 'legacy', closed);
            }
            f.push(i, false);
            if (i < 26) assert.deepEqual(f.events, ['start']);
        }
        assert.deepEqual(f.events, mode === 'lip' ? ['start', 'end'] : ['start'], mode);
        f.push(36, false);
        assert.deepEqual(f.events, ['start', 'end']);
    }
});

test('a short pause is one turn and an unrelated late lip movement cannot release old audio', () => {
    const f = fixture();
    f.push(0, true);
    f.gate.observe(5, 6, true, true);
    f.push(1, true);
    f.gate.observe(100, 101, true, false, true);
    f.gate.observe(300, 301, true, false, true);
    f.push(20, false);
    f.push(22, true);
    f.push(26, false);
    assert.deepEqual(f.events, ['start']);
    const late = fixture();
    late.push(0, true);
    late.gate.observe(400, 410, true, true);
    late.push(21, false);
    late.push(35, false);
    assert.deepEqual(late.events, []);
    const slow = fixture();
    slow.push(0, true);
    slow.gate.observe(60, 410, true, true);
    slow.push(21, false);
    assert.deepEqual(slow.events, ['start']);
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

test('a complete short follow-up survives a delayed final only while its own evidence is fresh', () => {
    for (const kind of ['fresh', 'expired', 'reset', 'lost', 'no-lips']) {
        const { stream, push, gate, events, sent } = fixture();
        push(0, true);
        gate.observe(1, 10, true, true);
        push(1, true);
        push(36, false);
        for (let i = 37; i <= 92; i++) {
            push(i, i >= 44 && i <= 57);
            if (i === 50 || i === 57) gate.observe(i * 20, i * 20 + 1, true, kind !== 'no-lips');
            if (kind === 'lost' && i === 70) gate.observe(1400, 1401, false, false);
        }
        assert.deepEqual(events, ['start', 'end']);
        assert.equal(gate.active, false);
        const now = kind === 'expired' ? 2200 : 1930;
        if (kind === 'reset') stream.reset(now);
        assert.equal(stream.complete(now), kind !== 'reset');
        stream.flush(now + 20);
        stream.flush(now + 21);
        if (kind === 'fresh') {
            assert.deepEqual(events, ['start', 'end', 'start', 'end']);
            assert.deepEqual(sent.slice(2), Array.from({ length: 55 }, (_, i) => i + 37));
            assert.equal(stream.phase, 'waiting');
        } else assert.deepEqual(sent, [0, 1]);
    }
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
