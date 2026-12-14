import test from 'node:test';
import assert from 'node:assert/strict';
import { createWaveform, drawWaveform } from '../lib/utils/waveform.ts';
import { createCameraSampler, startVisionFrames } from '../lib/utils/vision-frames.ts';

function drawing(t) {
    return {
        clearRect: t.mock.fn(), beginPath: t.mock.fn(), fill: t.mock.fn(),
        setTransform: t.mock.fn(), rect: t.mock.fn(),
    };
}

test('both waveforms draw the full range once, including the last sample and short frames', t => {
    const ctx = drawing(t);
    drawWaveform(ctx, Float32Array.of(-1, -1, 0, 0, 1), 6, 60, 3);
    assert.deepEqual(ctx.rect.mock.calls.map(c => c.arguments), [[0, 60, 2, -30], [3, 20, 2, 10]]);
    assert.equal(ctx.fill.mock.callCount(), 1);
    drawWaveform(ctx, Float32Array.of(1, -2, 0), 1400, 56, 10);
    assert.equal(ctx.rect.mock.callCount(), 5);
    assert.ok(ctx.rect.mock.calls.every(c => c.arguments.every(Number.isFinite)));
    assert.equal(ctx.fill.mock.callCount(), 2);
});

test('waveform coalesces updates, sizes by CSS pixels and stops scheduling when idle', t => {
    const ctx = drawing(t);
    const canvas = { getContext: () => ctx };
    let resize, pending;
    const disconnect = t.mock.fn();
    globalThis.window = { devicePixelRatio: 2 };
    globalThis.ResizeObserver = class {
        constructor(callback) { resize = callback; }
        observe() {}
        disconnect = disconnect;
    };
    globalThis.requestAnimationFrame = t.mock.fn(callback => { pending = callback; return 0; });
    globalThis.cancelAnimationFrame = t.mock.fn();
    t.after(() => {
        delete globalThis.window;
        delete globalThis.ResizeObserver;
        delete globalThis.requestAnimationFrame;
        delete globalThis.cancelAnimationFrame;
    });
    const wave = createWaveform(canvas, 3);
    resize([{ contentRect: { width: 6, height: 50 } }]);
    assert.equal(canvas.width, 12);
    wave.push(Float32Array.of(0, 0));
    wave.push(Float32Array.of(1, 1));
    pending();
    assert.equal(requestAnimationFrame.mock.callCount(), 1);
    assert.equal(ctx.fill.mock.callCount(), 1);
    assert.deepEqual(ctx.rect.mock.calls[0].arguments, [0, 0, 2, 25]);
    resize([{ contentRect: { width: 9, height: 60 } }]);
    assert.equal(canvas.height, 120);
    wave.push(Float32Array.of(1));
    wave.dispose();
    assert.equal(cancelAnimationFrame.mock.callCount(), 1);
    assert.equal(disconnect.mock.callCount(), 1);
});

test('a frame must be presented after capture starts, and cancellation releases the waiter', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let callback;
    const video = {
        currentTime: 2,
        requestVideoFrameCallback(fn) { callback = fn; return 7; },
        cancelVideoFrameCallback(id) { assert.equal(id, 7); callback = null; },
    };
    const sampler = createCameraSampler(video);
    const first = sampler.next();
    callback(350, { presentationTime: 342 });
    assert.equal(await first, 342);
    const second = sampler.next();
    sampler.reset();
    assert.equal(callback, null);
    assert.equal(await second, null);
    const frozen = sampler.next();
    t.mock.timers.tick(1001);
    await assert.rejects(frozen, /Camera stopped/);
    assert.equal(callback, null);
});

test('older camera clocks need a new frame counter for each observation', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let totalVideoFrames = 8;
    const sampler = createCameraSampler({ getVideoPlaybackQuality: () => ({ totalVideoFrames }) });
    sampler.reset();
    const first = sampler.next();
    totalVideoFrames++;
    t.mock.timers.tick(32);
    assert.ok(Number.isFinite(await first));
    const stalled = sampler.next();
    t.mock.timers.tick(1001);
    await assert.rejects(stalled, /Camera stopped/);
});

test('vision waits for the previous reply and enforces the frame interval', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    const capture = t.mock.fn(async () => 'jpeg');
    const send = t.mock.fn();
    const loop = startVisionFrames(10, capture, send, assert.fail);
    const tick = async ms => {
        now += ms;
        t.mock.timers.tick(ms);
        await Promise.resolve();
    };
    await tick(0);
    await tick(50);
    loop.acknowledge();
    loop.acknowledge();
    await tick(49);
    assert.equal(send.mock.callCount(), 1);
    await tick(1);
    await tick(3000);
    assert.equal(capture.mock.callCount(), 2);
    assert.equal(send.mock.callCount(), 2);
    loop.acknowledge();
    await tick(0);
    assert.equal(send.mock.callCount(), 3);
    loop.stop();
    await tick(20000);
    assert.equal(send.mock.callCount(), 3);
});

test('stopping while JPEG encoding is pending prevents a stale send', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { resolve, promise } = Promise.withResolvers();
    const capture = t.mock.fn(() => promise);
    const loop = startVisionFrames(10, capture, assert.fail, assert.fail);
    t.mock.timers.tick(0);
    assert.equal(capture.mock.callCount(), 1);
    loop.stop();
    resolve('late');
    await promise;
    t.mock.timers.tick(16000);
});
