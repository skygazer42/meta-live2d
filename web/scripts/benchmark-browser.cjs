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
const history = Array.from({ length: 100 }, (_, i) => ({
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
            widget: { title: 'Benchmark', welcome: 'Test', allowed_origins: [] },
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
        await page.waitForFunction(() => document.querySelector('canvas') &&
            !document.querySelector('img.sentio-avatar-visual') && document.querySelectorAll('.sentio-message').length === 100);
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
        for (const build of [process.argv[2], 'dist']) {
            const child = fork(__filename, ['--serve', build], { env: { ...process.env, NODE_ENV: 'production' } });
            children.push(child);
            origins.push(await Promise.race([
                once(child, 'message').then(([origin]) => origin),
                once(child, 'exit').then(() => { throw Error('Production server failed'); }),
            ]));
        }
        assert.notEqual(origins[0].buildId, origins[1].buildId);
        assert.notEqual(origins[0].script, origins[1].script);
        console.log(browser.version(), origins);
        if (process.argv.includes('--canvas')) return await checkCanvas(browser, origins[1].origin);
        for (const mode of ['burst', 'paced']) {
            const results = [[], []];
            for (let round = profiling ? 0 : -1; round < (profiling ? 1 : 5); round++) {
                for (const [index, origin] of origins.entries()) {
                    const sample = await measure(browser, origin, mode);
                    if (index === 0) assert.equal(sample.writes, parts.length + 3);
                    else assert.ok(sample.writes >= 2 && sample.writes < 10);
                    if (round >= 0) results[index].push(sample);
                    console.log(mode, round, index, sample);
                }
            }
            console.log(mode, results.map(samples => samples.map(sample => sample.ms).sort((a,b) => a-b)));
        }
        if (!profiling) {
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
