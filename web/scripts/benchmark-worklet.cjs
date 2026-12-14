// Run from web/. Compare the same captured samples in Chrome's offline audio graph.
const { chromium } = require(process.argv[2] || 'playwright');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');

const oldSource = execFileSync('git', ['show', 'fa71d01:web/lib/utils/audio.ts'], { encoding: 'utf8' });
const oldModule = oldSource.match(/class AudioProcessor extends AudioWorkletProcessor[\s\S]*?registerProcessor\('audio-processor', AudioProcessor\);/);
assert.ok(oldModule);
const current = readFileSync(join(__dirname, '../public/audio/sentio-input.js'), 'utf8');
// Optional preceding production asset. Compare both sustained-noise detectors
// on the same waveform, keeping the pre-filter release available for replay.
const previous = process.argv[3] && readFileSync(process.argv[3], 'utf8');

async function measure({ code, name, quiet, hum, candidate }) {
    const rate = 16000;
    const count = rate * (quiet + 2) + 3200;
    const context = new OfflineAudioContext(1, count, rate);
    const source = context.createBufferSource();
    source.buffer = context.createBuffer(1, count, rate);
    const samples = source.buffer.getChannelData(0);
    const onset = quiet * rate;
    for (let i = 0; i < samples.length; i++) {
        const voiced = i >= onset && i < onset + 19200;
        if (hum) {
            const fan = .020 * Math.sin(2 * Math.PI * 50 * i / rate);
            const envelope = Math.max(0, Math.min(1, (onset + 19200 - i) / 320));
            samples[i] = fan + (voiced ? .20 * envelope * Math.sin(i / 11) : 0);
        } else samples[i] = Math.sin(i / 11) * (voiced ? 0.2 : 0.002);
    }
    const offset = candidate ? onset - 4800 : 0;
    const expected = samples.slice(offset, candidate ? onset + 32000 : count);
    const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    await context.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const node = new AudioWorkletNode(context, name, {
        processorOptions: { samples: 320, history: 15, tail: 40, threshold: 0.008 },
    });
    const done = Promise.withResolvers();
    let messages = 0, length = 0;
    const received = new Float32Array(expected.length);
    node.port.onmessage = event => {
        const data = event.data.block ?? event.data;
        if (length + data.length > received.length) return done.reject(new Error('Surplus samples'));
        received.set(data, length);
        length += data.length;
        messages++;
        if (length === expected.length) done.resolve();
    };
    node.onprocessorerror = () => done.reject(new Error('Processor failed'));
    source.connect(node).connect(context.destination);
    source.start();
    const timer = setTimeout(() => done.reject(new Error('Incomplete audio ' + length)), 8000);
    try {
        const start = performance.now();
        await Promise.all([context.startRendering(), done.promise]);
        const ms = performance.now() - start;
        if (!expected.every((s, i) => received[i] === s)) throw new Error('Audio differs');
        return { messages, ms, length };
    } finally {
        clearTimeout(timer);
        node.port.close();
    }
}

async function main() {
    const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
    try {
        const page = await browser.newPage();
        await page.route('http://127.0.0.1/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
        await page.goto('http://127.0.0.1/');
        const variants = [
            previous ? { name: 'sentio-input', code: previous } : { name: 'audio-processor', code: oldModule[0] },
            { name: 'sentio-input', code: current },
        ];
        for (const quiet of previous ? [1, 10, 60, 120, 240] : [1, 10, 60, 120]) {
            const timings = [[], []], messages = [];
            for (let i = -1; i < 5; i++) {
                for (const v of [0, 1]) {
                    const sample = await page.evaluate(measure, { ...variants[v], quiet, hum: !!previous, candidate: v === 1 });
                    const before = previous ? (quiet * 16000 + 35200) / 320 - 1 : (quiet * 16000 + 35200) / 128;
                    assert.equal(sample.messages, v === 0 ? before : 99);
                    messages[v] = sample.messages;
                    if (i >= 0) timings[v].push(+sample.ms.toFixed(2));
                }
            }
            console.log(JSON.stringify({ quiet, messages, ms: timings.map(row => row.sort((a,b) => a-b)) }));
        }
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
