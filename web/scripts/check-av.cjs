// Local production builds only. Media comes from a canvas and oscillator in a fresh tab.
const assert = require('node:assert/strict');
const { chromium } = require(process.argv[2] || 'playwright');
const fs = require('node:fs');
const originAt = port => 'http://127.0.0.1:' + Number(port);
const base = originAt(process.env.SENTIO_BASE_PORT || 3049);
const candidate = originAt(process.env.SENTIO_TEST_PORT || 3050);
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
    const audioOnly = ['off', 'voice', 'file-voice'].includes(mode);
    const sample = file || mode === 'speech' || mode === 'voice';
    const profile = mode === 'latency';
    const models = mode.startsWith('model-');
    const overlap = mode === 'overlap' || mode === 'short';
    const engine = mode === 'face' ? 'OpenCVFaceDetector' : 'FaceLipDetector';
    const result = { mode, frames: 0, idle: 0, bytes: 0, chunks: 0, finals: 0, files: 0, replies: 0 };
    let seen = false, speaking = false, start = 0, burst = 0, awaitingFinal = false, stopped = 0;
    const bursts = [0, 0];
    const votes = [];
    let firstConfirmation;
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.addInitScript(({ mode, engine, wav, portrait }) => {
            const set = (key, state) => localStorage.setItem(key, JSON.stringify({ state, version: 0 }));
            // The embedded app configuration must override stale preferences.
            set('sentio-asr-storage', { engine: 'funasrStreaming', infer_type: mode === 'overlap' ? 'normal' : 'stream' });
            if (!['off', 'voice', 'file-voice'].includes(mode)) {
                set('sentio-vision-storage', { enabled: true, engine, fps: 10, showPreview: true });
            }
            window.tracks = [];
            if (mode === 'latency') {
                window.stats = { blocks: 0, paints: 0 };
                window.AudioWorkletNode = class extends AudioWorkletNode {
                    constructor(...args) {
                        super(...args);
                        this.port.addEventListener('message', () => window.stats.blocks++);
                    }
                };
                const fill = CanvasRenderingContext2D.prototype.fill;
                CanvasRenderingContext2D.prototype.fill = function (...args) {
                    if (this.canvas.id === 'voice-input') window.stats.paints++;
                    return fill.apply(this, args);
                };
            }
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
                    if (mode === 'hum') {
                        const fan = context.createOscillator();
                        const level = context.createGain();
                        fan.frequency.value = 50;
                        level.gain.value = 0.020;
                        fan.connect(level).connect(destination);
                        fan.start();
                    }
                    window.clickSound = () => {
                        const now = context.currentTime + 0.04;
                        gain.gain.setValueAtTime(0.2, now);
                        gain.gain.setValueAtTime(0, now + 0.008);
                    };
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
                    let face;
                    if (portrait) {
                        face = new Image();
                        face.src = 'data:image/png;base64,' + portrait;
                        await face.decode();
                    }
                    const paint = () => {
                        if (window.freezeCamera) return;
                        ctx.fillStyle = 'steelblue';
                        ctx.fillRect(0, 0, 640, 480);
                        ctx.fillStyle = 'white';
                        ctx.fillRect(Math.floor(performance.now() / 10) % 580, 200, 50, 50);
                        if (face) ctx.drawImage(face, 0, 0);
                        requestAnimationFrame(paint);
                    };
                    paint();
                    stream = canvas.captureStream(25);
                }
                window.tracks.push(...stream.getTracks());
                return stream;
            };
        }, {
            mode, engine,
            portrait: models ? fs.readFileSync('../outputs/av-' + mode.slice(6) + '.png', 'base64') : null,
            wav: sample ? fs.readFileSync(process.env.SENTIO_TEST_WAV || '../outputs/sentio-av-zh.wav', 'base64') : null,
        });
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
            if (audioOnly && path.includes('/vision/')) errors.push('unexpected vision request');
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
                if (profile) result.toAgent = Math.round(performance.now() - stopped);
                assert.equal(route.request().postDataJSON().data, 'test voice');
                return route.fulfill({ contentType: 'text/event-stream', body: 'event: TEXT\ndata: Confirmed\n\nevent: DONE\ndata: Done\n\n' });
            }
            errors.push('unexpected ' + path);
            return route.abort();
        });
        if (models) {
            await page.addInitScript(() => {
                window.visionStats = { frames: 0, bytes: 0 };
                window.WebSocket = class extends WebSocket {
                    constructor(url, ...args) {
                        if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
                            throw new Error('Model tests require a local service');
                        }
                        super(url, ...args);
                    }
                    send(data) {
                        super.send(data);
                        if (data instanceof Blob && new URL(this.url).pathname === '/adh/vision/v0/stream') {
                            window.visionStats.frames++;
                            window.visionStats.bytes += data.size;
                        }
                    }
                };
            });
            page.on('websocket', ws => {
                const url = new URL(ws.url());
                if (url.pathname !== '/adh/vision/v0/stream') return;
                result.faces = result.lipVotes = 0;
                ws.on('framereceived', ({ payload }) => {
                    const msg = JSON.parse(payload);
                    if (msg.type === 'result') {
                        if (msg.data.has_face) result.faces++;
                        if (msg.data.is_talking) result.lipVotes++;
                    }
                });
            });
        } else await page.routeWebSocket('**/adh/vision/v0/stream**', ws => {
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
                votes.push(lips);
                if (votes.length > 8) votes.shift();
                const talking = profile && votes.length === 8 ? votes.filter(Boolean).length >= 3 : lips;
                const response = JSON.stringify({ type: 'result', data: {
                    has_face: face, timestamp: json?.timestamp,
                    is_talking: talking,
                    mouth_closed: mode === 'legacy' || mode === 'face' ? undefined : face && !lips,
                } });
                if (profile && talking && firstConfirmation === undefined) {
                    firstConfirmation = performance.now();
                }
                if (mode === 'slow' || mode === 'stale') setTimeout(() => ws.send(response), mode === 'slow' ? 260 : 1100);
                else ws.send(response);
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
                    if (!result.chunks) {
                        const now = performance.now();
                        result.first = Math.round(now - start);
                        if (profile) {
                            assert.ok(firstConfirmation !== undefined);
                            result.afterVision = Math.round((now - firstConfirmation) * 10) / 10;
                        }
                    }
                    if (mode === 'hum' ? data.subarray(22).some((_, i) =>
                        i % 2 === 0 && Math.abs(data.readInt16LE(22 + i)) > 2000) :
                        data.subarray(22).some(byte => byte !== 0)) {
                        burst++;
                        bursts[result.finals]++;
                    }
                    result.chunks++;
                }
                if (action === 'FINAL_INPUT') {
                    result.finals++;
                    result.end = Math.round(performance.now() - start);
                    if (profile) result.tail = Math.round(performance.now() - stopped);
                    if (overlap && result.finals === 1) {
                        awaitingFinal = true;
                        setTimeout(() => {
                            awaitingFinal = false;
                            ws.send(packet('FINAL_OUTPUT', 'test voice'));
                            ws.send(packet('FINAL_OUTPUT', 'duplicate'));
                        }, mode === 'short' ? 1320 : 500);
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
        if (audioOnly) {
            assert.deepEqual(await page.evaluate(() => window.tracks.map(t => t.kind)), ['audio']);
            await page.waitForFunction(() => performance.getEntriesByType('resource').some(
                e => e.name.includes('/vad/silero_vad_legacy.onnx')), null, { timeout: 10000 });
        } else if (mode !== 'denied') {
            await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 8000 });
        }
        await page.mouse.click(5, 5);
        await page.evaluate(() => window.tone(false));
        if (mode === 'frozen') await page.evaluate(() => { window.freezeCamera = true; });
        if (profile) {
            await wait(350);
            await page.evaluate(() => { window.stats.blocks = window.stats.paints = 0; });
        }
        await wait(1100);
        if (profile) result.quiet = await page.evaluate(() => window.stats);
        assert.equal(seen, !file);
        const idle = models ? await page.evaluate(() => window.visionStats.frames) : result.idle;
        assert.equal(result.chunks, 0);
        if (mode === 'impulse') {
            await page.evaluate(() => window.clickSound());
            await wait(1100);
            console.log(JSON.stringify({ origin, ...result }));
            if (origin === candidate) assert.equal(result.frames + result.chunks + result.replies, 0);
            return result;
        }
        speaking = true;
        start = performance.now();
        const duration = await page.evaluate(() => window.tone(true));
        if (mode === 'pause') {
            await wait(550);
            await page.evaluate(() => window.tone(false));
            speaking = false;
            await wait(350);
            speaking = true;
            await page.evaluate(() => window.tone(true));
            await wait(550);
        } else await wait(sample ? Math.ceil(duration * 1000) : 1100);
        await page.evaluate(async profile => {
            await window.tone(false);
            if (!profile) return;
            const stop = performance.now();
            const observer = new MutationObserver(() => {
                if (!document.body.textContent.includes('Confirmed')) return;
                observer.disconnect();
                requestAnimationFrame(() => { window.replyMs = performance.now() - stop; });
            });
            observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        }, profile);
        stopped = performance.now();
        if (profile || mode === 'pause' || mode === 'speech' || mode === 'hum') speaking = false;
        if (overlap) {
            await wait(900);
            assert.ok(awaitingFinal);
            await page.evaluate(() => window.tone(true));
            await wait(mode === 'short' ? 280 : 1100);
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
        if (profile) {
            await page.getByText('Confirmed', { exact: true }).waitFor({ timeout: 4000 });
            await page.waitForFunction(() => window.replyMs != null, null, { timeout: 2000 });
            result.toVisible = await page.evaluate(() => Math.round(window.replyMs));
            await wait(300);
            result.total = await page.evaluate(() => window.stats);
        } else await wait(2900);
        const done = await page.getByText('Confirmed', { exact: true }).count();
        if (models) Object.assign(result, await page.evaluate(() => window.visionStats), { binary: true });
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ origin, ...result, idle, burst, done }));
        if (origin === candidate || profile) {
            const turns = overlap ? 2 : Number(!['off', 'absent', 'quiet', 'file-quiet', 'stale', 'frozen', 'model-closed'].includes(mode));
            if (models) {
                assert.ok(result.faces >= 5, 'expected real face detections');
                assert.equal(result.lipVotes > 0, !!turns);
            }
            assert.equal(idle, 0);
            assert.equal(result.files, file ? turns : 0);
            assert.equal(result.finals, file ? 0 : turns);
            assert.equal(result.replies, turns);
            assert.equal(done, turns);
            if (mode === 'speech' || mode === 'voice') {
                assert.ok(burst > 50 && result.first < duration * 1000);
            } else if (turns && !file) {
                for (const [index, count] of bursts.slice(0, turns).entries()) {
                    const expected = mode === 'short' && index === 1 ? 14 : 56;
                    assert.ok(Math.abs(count - expected) <= (expected === 14 ? 3 : 6), 'lost or repeated voice frames: ' + count);
                }
            } else assert.equal(result.chunks, 0);
            if (mode === 'frozen') {
                assert.equal(result.frames, 0);
                await page.locator('.sentio-voice-error').waitFor({ timeout: 3000 });
            } else if (audioOnly) {
                assert.equal(result.frames, 0);
            } else if (mode !== 'denied') {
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
        if (process.argv.includes('--silero')) {
            for (const mode of ['voice', 'file-voice', 'off']) await replay(browser, candidate, mode);
            return;
        }
        if (process.argv.includes('--models')) {
            const tests = await Promise.allSettled(['model-closed', 'model-open'].map(mode => replay(browser, candidate, mode)));
            for (const run of tests) if (run.status === 'rejected') throw run.reason;
            return;
        }
        if (process.argv.includes('--stress-base') || process.argv.includes('--stress')) {
            const origin = process.argv.includes('--stress-base') ? base : candidate;
            for (const mode of ['hum', 'frozen', 'short']) await replay(browser, origin, mode);
            return;
        }
        if (process.argv.includes('--probe')) {
            for (const mode of ['latency', 'impulse']) await replay(browser, base, mode);
            return;
        }
        if (process.argv.includes('--latency')) {
            assert.notEqual(base, candidate);
            for (let run = -1; run < 5; run++) {
                console.log('Round', run);
                for (const origin of [base, candidate]) await replay(browser, origin, 'latency');
            }
            return;
        }
        if (process.argv.includes('--file')) {
            for (const mode of ['speech', 'file', 'file-quiet']) await replay(browser, candidate, mode);
            return;
        }
        if (process.argv.includes('--compare')) {
            for (let run = -1; run < 5; run++) {
                console.log('Round', run);
                for (const origin of [base, candidate]) await replay(browser, origin, 'lip');
            }
            return;
        }
        const edges = ['overlap', 'disconnect', 'denied', 'impulse', 'pause', 'slow', 'stale'];
        const modes = process.argv.includes('--edges') ? edges : ['lip', 'quiet', 'absent', 'face', 'off', 'before', 'legacy', ...edges];
        for (const mode of modes) {
            await replay(browser, candidate, mode);
        }
    } finally {
        await browser.close();
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
