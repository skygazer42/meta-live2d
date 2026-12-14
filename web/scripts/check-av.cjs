// Local production builds only. Media comes from a canvas and oscillator in a fresh tab.
const assert = require('node:assert/strict');
const { chromium } = require(process.argv[2] || 'playwright');
const fs = require('node:fs');
const base = 'http://127.0.0.1:3049';
const candidate = 'http://127.0.0.1:3050';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function packet(action, text = '') {
    const header = Buffer.alloc(22, 32);
    header.write(action);
    header.writeUInt32BE(Buffer.byteLength(text), 18);
    return Buffer.concat([header, Buffer.from(text)]);
}

async function replay(browser, origin, mode) {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const errors = [];
    const file = mode.startsWith('file');
    const engine = mode === 'face' ? 'OpenCVFaceDetector' : 'FaceLipDetector';
    const result = { mode, frames: 0, idle: 0, bytes: 0, chunks: 0, finals: 0, files: 0, replies: 0 };
    let seen = false, speaking = false, start = 0, burst = 0, awaitingFinal = false;
    const bursts = [0, 0];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.addInitScript(({ mode, engine, wav }) => {
            const set = (key, state) => localStorage.setItem(key, JSON.stringify({ state, version: 0 }));
            // The embedded app configuration must override stale preferences.
            set('sentio-asr-storage', { engine: 'funasrStreaming', infer_type: mode === 'overlap' ? 'normal' : 'stream' });
            set('sentio-vision-storage', { enabled: mode !== 'off', engine, fps: 10, showPreview: true });
            window.tracks = [];
            navigator.mediaDevices.getUserMedia = async constraints => {
                let stream;
                if (constraints.audio) {
                    const context = new AudioContext({ sampleRate: 16000 });
                    const destination = context.createMediaStreamDestination();
                    if (wav) {
                        const speech = context.createBufferSource();
                        speech.buffer = await context.decodeAudioData(Uint8Array.from(atob(wav), c => c.charCodeAt(0)).buffer);
                        speech.connect(destination);
                        window.tone = async on => {
                            await context.resume();
                            if (on) speech.start();
                            return speech.buffer.duration;
                        };
                        window.tracks.push(...destination.stream.getTracks());
                        return destination.stream;
                    }
                    const tone = context.createOscillator();
                    const gain = context.createGain();
                    gain.gain.value = 0;
                    tone.connect(gain).connect(destination);
                    tone.start();
                    window.tone = async on => {
                        await context.resume();
                        gain.gain.setValueAtTime(on ? 0.2 : 0, context.currentTime);
                    };
                    stream = destination.stream;
                } else {
                    if (mode === 'denied') throw new DOMException('Test permission denied', 'NotAllowedError');
                    const canvas = document.createElement('canvas');
                    canvas.width = 640;
                    canvas.height = 480;
                    const ctx = canvas.getContext('2d');
                    const paint = () => {
                        ctx.fillStyle = 'steelblue';
                        ctx.fillRect(0, 0, 640, 480);
                        ctx.fillStyle = 'white';
                        ctx.fillRect(Math.floor(performance.now() / 10) % 580, 200, 50, 50);
                        requestAnimationFrame(paint);
                    };
                    paint();
                    stream = canvas.captureStream(25);
                }
                window.tracks.push(...stream.getTracks());
                return stream;
            };
        }, { mode, engine, wav: file ? fs.readFileSync(process.env.SENTIO_TEST_WAV || '../outputs/sentio-av-zh.wav', 'base64') : null });
        await page.route('**/adh/**', route => {
            const path = new URL(route.request().url()).pathname;
            const ok = data => route.fulfill({ json: { code: 0, data } });
            if (path === '/adh/common/v0/app/av-test') return ok({
                type: 'Freedom', character: null, background: null, asr_enable: true, tts_enable: false,
                asr: { name: file ? 'Dify' : 'funasrStreaming', config: {}, infer_type: file ? 'normal' : 'stream' },
                agent: { name: 'Repeater', config: {} },
                ext: { chat_mode: 'IMMSERSIVE', sound: false, lip_factor: 5 },
            });
            if (path === '/adh/asr/v0/engine') return ok([{ name: 'funasrStreaming', infer_type: 'stream' }]);
            if (path === '/adh/vision/v0/engine') return ok([{ name: engine, meta: {
                lip_detection: mode !== 'face', binary_frames: mode !== 'legacy',
            } }]);
            if (path === '/adh/asr/v0/engine/file') {
                result.files++;
                if (!file) return ok('');
                const body = route.request().postDataBuffer();
                assert.ok(body.includes('Dify') && body.includes('file.mp3') && body.length > 4096);
                result.fileBytes = body.length;
                return ok('test voice');
            }
            if (path === '/adh/agent/v0/engine') {
                result.replies++;
                assert.equal(route.request().postDataJSON().data, 'test voice');
                return route.fulfill({ contentType: 'text/event-stream', body: 'event: TEXT\ndata: Confirmed\n\nevent: DONE\ndata: Done\n\n' });
            }
            errors.push('unexpected ' + path);
            return route.abort();
        });
        await page.routeWebSocket('**/adh/vision/v0/stream**', ws => {
            ws.onMessage(data => {
                const json = typeof data === 'string' ? JSON.parse(data) : null;
                if (json && json.type !== 'frame') return;
                const jpeg = json ? Buffer.from(json.data, 'base64') : Buffer.from(data);
                assert.equal(jpeg.readUInt16BE(0), 0xffd8);
                result.frames++;
                result.bytes += Buffer.byteLength(data);
                if (!speaking) result.idle++;
                if (!json) result.binary = true;
                if (mode === 'disconnect') return void ws.close({ code: 1011, reason: 'simulated loss' });
                const face = mode !== 'absent';
                const lips = speaking && face && !['face', 'quiet', 'file-quiet'].includes(mode) && (mode === 'before' || performance.now() - start > 130);
                ws.send(JSON.stringify({ type: 'result', data: { has_face: face, is_talking: lips, timestamp: json?.timestamp } }));
            });
        });
        await page.routeWebSocket('**/adh/asr/v0/engine/stream', ws => {
            ws.onMessage(raw => {
                const data = Buffer.from(raw);
                const action = data.subarray(0, 18).toString().trim();
                assert.equal(data.length, data.readUInt32BE(18) + 22);
                if (action === 'ENGINE_START') {
                    seen = true;
                    ws.send(packet('ENGINE_STARTED'));
                    if (mode === 'overlap') ws.send(packet('FINAL_OUTPUT', 'unsolicited'));
                }
                if (action === 'PARTIAL_INPUT') {
                    assert.equal(awaitingFinal, false);
                    assert.equal(data.length, 662);
                    if (!result.chunks) result.first = Math.round(performance.now() - start);
                    if (data.subarray(22).some(byte => byte !== 0)) {
                        burst++;
                        bursts[result.finals]++;
                    }
                    result.chunks++;
                }
                if (action === 'FINAL_INPUT') {
                    result.finals++;
                    result.end = Math.round(performance.now() - start);
                    if (mode === 'overlap' && result.finals === 1) {
                        awaitingFinal = true;
                        setTimeout(() => {
                            awaitingFinal = false;
                            ws.send(packet('FINAL_OUTPUT', 'test voice'));
                            ws.send(packet('FINAL_OUTPUT', 'duplicate'));
                        }, 500);
                    } else ws.send(packet('FINAL_OUTPUT', 'test voice'));
                }
            });
        });
        await page.goto(origin + '/sentio/av-test', { waitUntil: 'domcontentloaded' });
        if (mode === 'denied') {
            const alert = page.locator('.sentio-voice-error');
            await alert.waitFor({ timeout: 10000 });
            assert.equal(seen, false);
            assert.equal(await page.evaluate(() => window.tracks.length), 0);
            await alert.getByRole('button').first().click();
            await alert.waitFor({ timeout: 10000 });
            assert.equal(result.chunks + result.files + result.replies, 0);
            assert.deepEqual(errors, []);
            console.log('Camera denied. No audio capture or automatic submission.');
            return result;
        }
        await page.waitForFunction(() => window.tone && document.querySelector('#voice-input'), null, { timeout: 12000 });
        if (mode !== 'off' && mode !== 'denied') {
            await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 8000 });
        }
        await page.mouse.click(5, 5);
        await page.evaluate(() => window.tone(false));
        await wait(1100);
        assert.equal(seen, !file);
        const idle = result.idle;
        assert.equal(result.chunks, 0);
        speaking = true;
        start = performance.now();
        const duration = await page.evaluate(() => window.tone(true));
        await wait(file ? Math.ceil(duration * 1000) : 1100);
        await page.evaluate(() => window.tone(false));
        if (mode === 'overlap') {
            await wait(900);
            assert.ok(awaitingFinal);
            await page.evaluate(() => window.tone(true));
            await wait(1100);
            await page.evaluate(() => window.tone(false));
            result.bursts = bursts;
        }
        if (mode === 'disconnect') {
            await page.locator('.sentio-voice-error').waitFor({ timeout: 5000 });
            await page.waitForFunction(() => window.tracks.every(t => t.readyState === 'ended'), null, { timeout: 5000 });
            assert.equal(result.chunks + result.files + result.replies, 0);
            assert.deepEqual(errors, []);
            console.log('Vision disconnected. Both tracks stopped without transmitting audio.');
            return result;
        }
        await wait(2900);
        const done = await page.getByText('Confirmed', { exact: true }).count();
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ origin, ...result, idle, burst, done }));
        if (origin === candidate) {
            const turns = mode === 'overlap' ? 2 : Number(!['absent', 'quiet', 'file-quiet'].includes(mode));
            assert.equal(idle, 0);
            assert.equal(result.files, file ? turns : 0);
            assert.equal(result.finals, file ? 0 : turns);
            assert.equal(result.replies, turns);
            assert.equal(done, turns);
            if (turns && !file) {
                for (const count of bursts.slice(0, turns)) {
                    assert.ok(count >= 50 && count <= 62, 'lost or repeated voice frames: ' + count);
                }
            } else assert.equal(result.chunks, 0);
            if (mode !== 'off' && mode !== 'denied') {
                assert.ok(result.frames > 0);
                assert.equal(Boolean(result.binary), mode !== 'legacy');
            }
            await page.locator('.sentio-mode-switch').click();
            await page.waitForFunction(() => window.tracks.every(t => t.readyState === 'ended'), null, { timeout: 5000 });
        }
        return result;
    } catch (error) {
        console.error({ mode, errors, result, visible: (await page.locator('body').innerText()).slice(-180) });
        throw error;
    } finally {
        await page.close();
    }
}

async function run() {
    const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
    try {
        if (process.argv.includes('--baseline')) return await replay(browser, base, 'lip');
        if (process.argv.includes('--file')) {
            for (const mode of ['file', 'file-quiet']) await replay(browser, candidate, mode);
            return;
        }
        if (process.argv.includes('--compare')) {
            for (let run = -1; run < 5; run++) {
                console.log('Round', run);
                for (const origin of [base, candidate]) await replay(browser, origin, 'lip');
            }
            return;
        }
        const edges = ['overlap', 'disconnect', 'denied'];
        const modes = process.argv.includes('--edges') ? edges : ['lip', 'quiet', 'absent', 'face', 'off', 'before', 'legacy', ...edges];
        for (const mode of modes) {
            await replay(browser, candidate, mode);
        }
    } finally {
        await browser.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
