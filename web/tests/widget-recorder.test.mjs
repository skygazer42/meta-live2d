import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWidgetWav, WidgetRecorder } from '../lib/utils/widget-recorder.ts';

test('voice recording encodes a complete mono WAV with bounded samples', async () => {
    const buffer = await encodeWidgetWav([Float32Array.of(-2, 0, 2)], 16000).arrayBuffer();
    const view = new DataView(buffer);
    assert.equal(new TextDecoder().decode(buffer.slice(0, 4)), 'RIFF');
    assert.equal(view.getUint32(4, true), buffer.byteLength - 8);
    assert.equal(view.getUint32(24, true), 16000);
    assert.equal(view.getUint32(40, true), 6);
    assert.equal(view.getInt16(44, true), -32768);
    assert.equal(view.getInt16(48, true), 32767);
});

test('failed device access creates no AudioContext and preserves the browser error', async () => {
    const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const failure = new DOMException('Device unavailable', 'NotReadableError');
    let constraints;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
        getUserMedia: async value => { constraints = value; throw failure; },
    } } });
    try {
        const recorder = new WidgetRecorder('/capture.js', 'selected-input');
        await assert.rejects(recorder.start(), error => error === failure);
        assert.equal(constraints.audio.deviceId.exact, 'selected-input');
        await recorder.destroy();
    } finally { if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator); else delete globalThis.navigator; }
});

test('ending a session while permission is pending releases its eventual stream', async () => {
    const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    let resolve, released = 0;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
        getUserMedia: () => new Promise(done => { resolve = done; }),
    } } });
    try {
        const recorder = new WidgetRecorder('/capture.js');
        const pending = recorder.start();
        await recorder.destroy();
        resolve({ getTracks: () => [{ stop: () => released++ }] });
        await pending;
        assert.equal(released, 1);
    } finally { if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator); else delete globalThis.navigator; }
});
