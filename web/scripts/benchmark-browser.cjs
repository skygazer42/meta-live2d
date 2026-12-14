// From web/: node scripts/benchmark-browser.cjs <baseline-dist> [path-to-playwright]
// Both production builds must use the same public assets. All replies come from loopback.
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const character = {
    resource_id: 'FREE_mochistar-42', name: 'mochistar-42', type: 'character',
    link: '/sentio/characters/free/mochistar-42/mochistar-42.png',
};
const history = Array.from({ length: process.argv.includes('--history') ? 1000 : 100 }, (_, i) => ({
    role: i % 2 ? 'AI' : 'HUMAN', think: '',
    content: i % 2 ? '### 部署步骤\n' + '检查服务状态，确认页面可以正常访问。'.repeat(32) : 'Question ' + i,
}));
const parts = Array.from({ length: 1024 }, (_, i) => ['启动', '项目', '并', '验证。'][i % 4]);
const complete = parts.join('');
const action = { actionId: 'docs', url: 'https://example.org/', label: 'Docs' };
const route = '/adh/widget/v0/benchmark/';
const key = origin => 'sentio-chat-record-storage:widget:' + origin + ':benchmark';
const profiling = process.argv.includes('--profile');

async function serve(build) {
    const distDir = path.resolve(build);
    const root = path.dirname(distDir);
    const { config } = require(path.join(distDir, 'required-server-files.json'));
    const manifest = require(path.join(distDir, 'app-build-manifest.json'));
    const script = path.basename(manifest.pages['/(products)/sentio/[appId]/page'].at(-1));
    const buildId = fs.readFileSync(path.join(distDir, 'BUILD_ID'), 'utf8').trim();
    process.chdir(root);
    const app = require('next')({ dev: false, dir: root, conf: { ...config, distDir: path.basename(distDir) } });
    await app.prepare();
    const next = app.getRequestHandler();
    const server = http.createServer(async (req, res) => {
        if (!req.url.startsWith(route)) return next(req, res);
        res.setHeader('Content-Type', 'application/json');
        if (req.url === route + 'config') return res.end(JSON.stringify({
            character, background: null, tts_enable: false, asr_enable: false, ext: {},
            widget: { title: 'Benchmark', welcome: 'Test', allowed_origins: ['http://127.0.0.1:' + server.address().port] },
        }));
        if (req.url === route + 'session') return res.end(JSON.stringify({ sessionId: 'fixture' }));
        if (req.url !== route + 'chat') return res.writeHead(404).end();
        let body = '';
        for await (const chunk of req) body += chunk;
        const { message, sessionId } = JSON.parse(body);
        if (sessionId !== 'fixture') return res.writeHead(401).end();
        res.setHeader('Content-Type', 'text/event-stream');
        if (message === 'stop') {
            res.write('event: TEXT\ndata: partial\n\n');
            return;
        }
        const block = message === 'paced' ? 32 : parts.length;
        for (let i = 0; i < parts.length; i += block) {
            if (res.destroyed) return;
            if (i > 0) await new Promise(resolve => setTimeout(resolve, 25));
            res.write(parts.slice(i, i + block).map(part => 'event: TEXT\ndata: ' + part + '\n\n').join(''));
        }
        res.end('event: ACTION\ndata: ' + JSON.stringify(action) + '\n\nevent: DONE\ndata: Done\n\n');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    process.send({ origin: 'http://127.0.0.1:' + server.address().port, buildId, script });
}

async function measure(browser, { origin, script }, mode) {
    const page = await browser.newPage({ viewport: { width: 440, height: 760 } });
    const errors = [];
    const scripts = [];
    const failures = [];
    page.on('requestfailed', request => failures.push(request.url()));
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {
        if (response.request().resourceType() === 'script') scripts.push(new URL(response.url()).pathname.split('/').at(-1));
        if (response.status() >= 400) errors.push(response.url() + ' ' + response.status());
    });
    try {
        const storageKey = key(origin);
        await page.addInitScript(({ storageKey, history }) => {
            if (!localStorage.getItem(storageKey)) localStorage.setItem(storageKey, JSON.stringify(history));
            const start = performance.now();
            const ready = new MutationObserver(() => {
                const input = document.querySelector('.sentio-composer-input');
                if (!input || !document.querySelector('[role=log] .sentio-message')) return;
                if (window.inputMs === undefined) window.inputMs = performance.now() - start;
                if (document.querySelector('canvas') && !document.querySelector('img.sentio-avatar-visual')) {
                    window.readyMs = performance.now() - start;
                    ready.disconnect();
                }
            });
            ready.observe(document, { subtree: true, childList: true });
            const write = Storage.prototype.setItem;
            window.writes = 0;
            Storage.prototype.setItem = function (key, value) {
                if (key === storageKey) window.writes++;
                return write.call(this, key, value);
            };
        }, { storageKey, history });
        await page.goto(origin + '/sentio/benchmark?presentation=widget', { waitUntil: 'domcontentloaded' });
        const input = page.locator('.sentio-composer-input');
        await input.waitFor();
        assert.ok(scripts.includes(script), 'Expected ' + script + ', loaded ' + scripts.join(', '));
        await page.waitForFunction(() => window.readyMs > 0);
        const startup = await page.evaluate(() => ({
            inputMs: window.inputMs, readyMs: window.readyMs,
            rows: document.querySelectorAll('.sentio-message').length,
            latest: document.querySelector('[role=log] > :last-child .sentio-prose')?.textContent,
        }));
        assert.equal(startup.latest, history.at(-1).content.replace('### ', ''));
        if (mode === 'history') {
            const rows = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey);
            assert.deepEqual(rows, history);
            assert.deepEqual(errors, []);
            assert.deepEqual(failures, []);
            return { ms: startup.readyMs, inputMs: startup.inputMs, rows: startup.rows };
        }
        await input.fill(mode);
        const session = profiling ? await page.context().newCDPSession(page) : null;
        if (session) {
            await session.send('Profiler.enable');
            await session.send('Profiler.start');
        }
        await page.evaluate(() => {
            const log = document.querySelector('[role=log]');
            const form = document.querySelector('form.sentio-composer');
            form.addEventListener('submit', () => { window.sent = performance.now(); }, { once: true, capture: true });
            const observer = new MutationObserver(() => {
                if (window.sent && !window.first && log.lastElementChild?.textContent.includes('启动')) {
                    window.first = performance.now() - window.sent;
                }
                if (!window.sent || !log.querySelector('.sentio-message-link')) return;
                observer.disconnect();
                requestAnimationFrame(() => { window.elapsed = performance.now() - window.sent; });
            });
            observer.observe(log, { childList: true, characterData: true, subtree: true });
        });
        await input.press('Enter');
        if (mode === 'stop') {
            await page.getByText('partial', { exact: true }).waitFor();
            await page.locator('.sentio-stop').click();
            await page.reload();
            await page.getByText('partial', { exact: true }).waitFor();
            assert.deepEqual(errors, []);
            return;
        }
        await page.waitForFunction(() => window.elapsed > 0);
        if (session) {
            const { profile } = await session.send('Profiler.stop');
            const hottest = profile.nodes.filter(node => node.hitCount)
                .sort((a, b) => b.hitCount - a.hitCount).slice(0, 10)
                .map(({ hitCount, callFrame }) => [hitCount, callFrame.functionName, path.basename(callFrame.url)]);
            console.log({ samples: profile.samples.length, hottest, failures });
        }
        const result = await page.evaluate(storageKey => ({
            elapsed: window.elapsed, first: window.first, writes: window.writes,
            content: [...document.querySelectorAll('.sentio-message .sentio-prose')].at(-1).textContent,
            rows: JSON.parse(localStorage.getItem(storageKey)),
        }), storageKey);
        assert.equal(result.content, complete);
        assert.deepEqual(result.rows, [...history, { role: 'HUMAN', think: '', content: mode },
            { role: 'AI', think: '', content: complete, actions: [action] }]);
        assert.deepEqual(errors, []);
        assert.deepEqual(failures, []);
        return { ms: result.elapsed, firstMs: result.first, writes: result.writes };
    } catch (error) {
        console.error({ origin, mode, errors, page: (await page.locator('body').innerText()).slice(-220) });
        throw error;
    } finally {
        await page.close();
    }
}

async function checkHistory(browser, origin) {
    const page = await browser.newPage({ viewport: { width: 440, height: 760 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.addInitScript(({ key, history }) => localStorage.setItem(key, JSON.stringify(history)),
            { key: key(origin), history });
        await page.goto(origin + '/sentio/benchmark?presentation=widget&hostOrigin=' + encodeURIComponent(origin));
        const launcher = page.locator('[data-sentio-widget] button[aria-label]').first();
        await launcher.waitFor();
        assert.equal(await page.locator('.sentio-message').count(), 0);
        await launcher.click();
        const input = page.locator('.sentio-composer-input');
        const log = page.getByRole('log');
        await input.fill('unsent');
        assert.equal(await log.locator('[data-message]').count(), 20);
        await input.press('Escape');
        await log.waitFor({ state: 'detached' });
        await launcher.click();
        assert.equal(await input.inputValue(), 'unsent');
        for (let rows = 20; rows < history.length; rows += 20) {
            const before = await log.evaluate(el => {
                el.scrollTop = 0;
                const row = el.querySelector('[data-message]');
                return { text: row.textContent, top: row.getBoundingClientRect().top };
            });
            await page.waitForFunction(count => document.querySelectorAll('[data-message]').length === count, rows + 20);
            const after = await log.locator('[data-message]').nth(20).evaluate(row => ({
                text: row.textContent, top: row.getBoundingClientRect().top,
            }));
            assert.equal(before.text, after.text);
            assert.ok(Math.abs(before.top - after.top) <= 1, 'history jumped ' + (after.top - before.top));
        }
        assert.deepEqual(await log.locator('.sentio-prose').allTextContents(),
            history.map(row => row.content.replace('### ', '')));
        await input.fill('paced');
        await input.press('Enter');
        await page.locator('.sentio-stop').waitFor();
        await input.press('Escape');
        await log.waitFor({ state: 'detached' });
        await page.waitForFunction(key => !!JSON.parse(localStorage.getItem(key)).at(-1).actions, key(origin));
        await launcher.click();
        await log.locator('.sentio-message-link').waitFor();
        assert.equal(await log.locator('.sentio-prose').last().textContent(), complete);
        for (let i = 0; i < 12; i++) {
            await input.fill('turn ' + i);
            await input.press('Enter');
            await page.waitForFunction(question => {
                const rows = document.querySelectorAll('[data-message]');
                return rows.length === 20 && rows[19].querySelector('.sentio-message-link') &&
                    rows[18].querySelector('.sentio-prose')?.textContent === question;
            }, 'turn ' + i, { timeout: 5000 });
        }
        const saved = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key(origin));
        assert.deepEqual(saved.slice(0, history.length), history);
        assert.equal(saved.length, history.length + 26);
        for (let i = 0; i < 12; i++) {
            assert.equal(saved[history.length + 2 + i * 2].content, 'turn ' + i);
            assert.equal(saved[history.length + 3 + i * 2].content, complete);
        }
        assert.deepEqual(errors, []);
        console.log('History, scroll anchoring, draft and background reply passed', history.length);
    } finally {
        await page.close();
    }
}

function speechPacket(action, text = '') {
    const payload = Buffer.from(text);
    const header = Buffer.alloc(22, 32);
    header.write(action);
    header.writeUInt32BE(payload.length, 18);
    return Buffer.concat([header, payload]);
}

// Exercise the real ASR message handlers without contacting providers or using a microphone.
async function measureVoice(browser, origin, direct = false) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    const questions = [];
    const storageKey = 'sentio-chat-record-storage:voice-perf';
    let socket;
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.addInitScript(({ storageKey, history, wav }) => {
            localStorage.setItem(storageKey, JSON.stringify(history));
            localStorage.setItem('sentio-asr-storage', JSON.stringify({ state: { infer_type: 'stream' }, version: 0 }));
            // Start a local utterance before simulating recognition results.
            navigator.mediaDevices.getUserMedia = async () => {
                const context = new AudioContext({ sampleRate: 16000 });
                const output = context.createMediaStreamDestination();
                const speech = context.createBufferSource();
                speech.buffer = await context.decodeAudioData(Uint8Array.from(atob(wav), c => c.charCodeAt(0)).buffer);
                speech.connect(output);
                window.startTestSpeech = async () => {
                    await context.resume();
                    speech.start();
                };
                return output.stream;
            };
            window.writes = 0;
            const write = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
                if (key === storageKey) window.writes++;
                return write.call(this, key, value);
            };
        }, { storageKey, history, wav: fs.readFileSync(process.env.SENTIO_TEST_WAV || '../outputs/sentio-av-zh.wav', 'base64') });
        await page.route('**/adh/common/v0/app/voice-perf', route => route.fulfill({ json: { code: 0, data: {
            type: 'Freedom', character, background: null, asr_enable: true, tts_enable: false,
            asr: { name: 'funasrStreaming', infer_type: 'stream', config: {} }, agent: { name: 'Repeater', config: {} },
            ext: { avatar_implementation: 'live2d', chat_mode: 'IMMSERSIVE', sound: false, lip_factor: 5 },
        } } }));
        await page.route('**/adh/agent/v0/engine', route => {
            questions.push(route.request().postDataJSON().data);
            return route.fulfill({ contentType: 'text/event-stream', body: 'event: TEXT\ndata: Confirmed\n\nevent: DONE\ndata: Done\n\n' });
        });
        const audio = Promise.withResolvers();
        await page.routeWebSocket('**/adh/asr/v0/engine/stream', ws => {
            ws.onMessage(packet => {
                const action = Buffer.from(packet).subarray(0, 18).toString().trim();
                if (action === 'PARTIAL_INPUT') audio.resolve();
                if (action !== 'ENGINE_START') return;
                socket = ws;
                ws.send(speechPacket('ENGINE_STARTED'));
            });
        });
        await page.goto(origin + '/sentio/voice-perf', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.startTestSpeech && document.querySelector('#voice-input') &&
            document.querySelector('.sentio-avatar-visual canvas') && !document.querySelector('img.sentio-avatar-visual') &&
            !document.querySelector('.sentio-voice-input p'));
        assert.ok(socket);
        await page.mouse.click(5, 5);
        await page.evaluate(() => window.startTestSpeech());
        await Promise.race([audio.promise, new Promise((_, reject) =>
            setTimeout(() => reject(new Error('No ASR input')), 5000).unref())]);
        const revisions = Array.from({ length: 50 }, (_, i) => '部署步骤'.repeat(i + 1) + (i % 2 ? '服务' : '服'));
        const final = revisions.at(-1) + '。';
        const packets = direct ? [] : revisions.map(text => speechPacket('PARTIAL_OUTPUT', text));
        const start = performance.now();
        for (const packet of packets) socket.send(packet);
        if (!direct) await page.getByText(revisions.at(-1), { exact: true }).waitFor();
        const partialMs = performance.now() - start;
        socket.send(speechPacket('FINAL_OUTPUT', final));
        await page.getByText('Confirmed', { exact: true }).waitFor();
        const ms = performance.now() - start;
        const { writes, stored } = await page.evaluate(key => ({
            writes: window.writes, stored: JSON.parse(localStorage.getItem(key)),
        }), storageKey);
        assert.deepEqual(questions, [final]);
        assert.deepEqual(stored, [...history, { role: 'HUMAN', think: '', content: final },
            { role: 'AI', think: '', content: 'Confirmed' }]);
        assert.deepEqual(errors, []);
        return { ms, partialMs, writes };
    } catch (error) {
        console.error({ errors, questions: questions.length, connected: !!socket, page: (await page.locator('body').innerText()).slice(-140) });
        throw error;
    } finally {
        await page.close();
    }
}

async function measureHeap(browser, origin) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        const key = 'sentio-chat-record-storage:default';
        await page.addInitScript(({ key, history }) => localStorage.setItem(key, JSON.stringify(history)),
            { key, history });
        await page.goto(origin + '/sentio', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('.sentio-avatar-visual canvas') &&
            !document.querySelector('img.sentio-avatar-visual') && document.querySelector('.sentio-message') &&
            document.querySelector('.sentio-composer-input'));
        const result = await page.evaluate(key => ({
            rows: document.querySelectorAll('.sentio-message').length,
            elements: document.querySelectorAll('*').length,
            stored: JSON.parse(localStorage.getItem(key)).length,
            latest: document.querySelector('[role=log] > :last-child .sentio-prose')?.textContent,
        }), key);
        assert.equal(result.stored, history.length);
        assert.equal(result.latest, history.at(-1).content.replace('### ', ''));
        const session = await page.context().newCDPSession(page);
        await session.send('HeapProfiler.collectGarbage');
        const { usedSize } = await session.send('Runtime.getHeapUsage');
        assert.deepEqual(errors, []);
        return { rows: result.rows, elements: result.elements, heapMiB: usedSize / 1048576 };
    } finally {
        await page.close();
    }
}

async function checkCanvas(browser, origin) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    page.on('response', response => {
        if (response.status() >= 400 && response.url().includes('/sentio/')) failures.push(response.url());
    });
    try {
        await page.goto(origin + '/sentio', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('.sentio-avatar-visual canvas') &&
            !document.querySelector('img.sentio-avatar-visual'));
        for (const [width, height] of [[1280, 800], [1366, 720], [390, 844]]) {
            await page.setViewportSize({ width, height });
            const canvas = page.locator('.sentio-avatar-visual canvas');
            await canvas.click();
            const result = await canvas.evaluate(async element => {
                const gl = element.getContext('webgl2') || element.getContext('webgl');
                const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
                const sample = async () => {
                    await tick();
                    const { width, height } = element;
                    const pixels = new Uint8Array(width * height * 4);
                    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
                    let visible = 0;
                    let sum = 0;
                    let minY = height;
                    let maxY = 0;
                    for (let i = 3; i < pixels.length; i += 4) {
                        if (pixels[i] > 128) {
                            visible++;
                            const y = height - 1 - Math.floor(i / (width * 4));
                            minY = Math.min(minY, y);
                            maxY = Math.max(maxY, y);
                        }
                        sum += pixels[i - 1] + pixels[i - 2] + pixels[i - 3];
                    }
                    const box = element.getBoundingClientRect();
                    const top = box.top + minY * box.height / height;
                    const bottom = box.top + (maxY + 1) * box.height / height;
                    const above = top - document.querySelector('.sentio-header').getBoundingClientRect().bottom;
                    const below = document.querySelector('.sentio-composer').getBoundingClientRect().top - bottom;
                    return { width, height, fraction: visible / (width * height), above, below, sum, error: gl.getError() };
                };
                await tick();
                const first = await sample();
                for (let i = 0; i < 8; i++) await tick();
                return [first, await sample()];
            });
            console.log('canvas', result);
            for (const sample of result) {
                assert.equal(sample.error, 0);
                assert.ok(sample.fraction > 0.02 && sample.fraction < 0.85);
                assert.ok(sample.above >= 0 && sample.below >= 0);
            }
            assert.notEqual(result[0].sum, result[1].sum);
            const screenshot = path.join(os.tmpdir(), 'sentio-perf-' + width + '.png');
            await page.screenshot({ path: screenshot });
            console.log(screenshot);
        }
        assert.deepEqual(failures, []);
    } finally {
        await page.close();
    }
}

async function run() {
    assert.ok(process.argv[2], 'Provide the path to a trusted previous production build');
    const { chromium } = require(process.argv[3] || 'playwright');
    const children = [];
    const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
    try {
        const origins = [];
        for (const build of [process.argv[2], process.env.SENTIO_CANDIDATE_DIST || 'dist']) {
            const child = fork(__filename, ['--serve', build], { env: { ...process.env, NODE_ENV: 'production' } });
            children.push(child);
            origins.push(await Promise.race([
                once(child, 'message').then(([origin]) => origin),
                once(child, 'exit').then(() => { throw Error('Production server failed'); }),
            ]));
        }
        console.log(browser.version(), origins);
        if (process.argv.includes('--interactions')) return await checkHistory(browser, origins[1].origin);
        if (process.argv.includes('--canvas')) return await checkCanvas(browser, origins[1].origin);
        if (process.argv.includes('--baseline-only')) {
            console.log(await measure(browser, origins[0], 'history'));
            return;
        }
        assert.notEqual(origins[0].buildId, origins[1].buildId);
        if (process.argv.includes('--heap')) {
            for (let round = -1; round < 5; round++) {
                for (const [index, { origin }] of origins.entries()) {
                    const sample = await measureHeap(browser, origin);
                    assert.equal(sample.rows, index === 0 ? history.length : 20);
                    console.log('heap', round, index, sample);
                }
            }
            return;
        }
        if (process.argv.includes('--voice')) {
            for (let round = -1; round < 5; round++) {
                for (const [index, { origin }] of origins.entries()) {
                    const sample = await measureVoice(browser, origin);
                    console.log('voice', round, index, sample);
                    assert.equal(sample.writes, index === 0 ? 53 : 2);
                }
            }
            await measureVoice(browser, origins[1].origin, true);
            console.log('Direct final without interim results passed');
            return;
        }
        const historyOnly = process.argv.includes('--history');
        for (const mode of historyOnly ? ['history'] : ['burst', 'paced']) {
            const results = [[], []];
            for (let round = profiling ? 0 : -1; round < (profiling ? 1 : 5); round++) {
                for (const [index, origin] of origins.entries()) {
                    const sample = await measure(browser, origin, mode);
                    if (!historyOnly) {
                        assert.ok(sample.firstMs > 0 && sample.writes >= 1);
                        if (index === 1) assert.ok(sample.writes < 10);
                    }
                    if (round >= 0) results[index].push(sample);
                    console.log(mode, round, index, sample);
                }
            }
            console.log(mode, results.map(samples => samples.map(sample => sample.ms).sort((a,b) => a-b)));
        }
        if (!profiling && !historyOnly) {
            await measure(browser, origins[1], 'stop');
            console.log('Stop and reload passed');
        }
    } finally {
        await browser.close();
        for (const child of children) child.kill();
    }
}

const task = process.argv[2] === '--serve' ? serve(process.argv[3]) : run();
task.catch(error => { console.error(error); process.exitCode = 1; });
