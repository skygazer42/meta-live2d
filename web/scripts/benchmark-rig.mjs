// Run from web/ with a trusted baseline commit and the bundled Cubism Core.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createRobotAppearance } from '../lib/live2d/src/custom-rig/appearance.mjs';

const revision = process.argv[2] ?? 'a852833';
const dir = mkdtempSync('scripts/.rig-baseline-');
const files = ['appearance.mjs', 'kinematics.mjs'];
let baseline;
try {
    for (const file of files) {
        const source = execFileSync('git', ['show', revision + ':web/lib/live2d/src/custom-rig/' + file]);
        writeFileSync(join(dir, file), source);
    }
    baseline = (await import(pathToFileURL(join(dir, files[0])))).createRobotAppearance;
} finally {
    for (const file of files) unlinkSync(join(dir, file));
    rmdirSync(dir);
}

const coreSource = readFileSync('public/sentio/core/live2dcubismcore.min.js', 'utf8');
const core = Function('require', '__dirname', coreSource + '\nreturn Live2DCubismCore;')(
    createRequire(import.meta.url), process.cwd(),
);
for (let i = 0; ; i++) {
    try { core.Version.csmGetVersion(); break; }
    catch (error) {
        if (i >= 100) throw error;
        await delay(10);
    }
}
const folder = 'public/sentio/characters/free/mochistar-42/';
const settings = JSON.parse(readFileSync(folder + 'appearance.json'));
const mesh = JSON.parse(readFileSync(folder + 'reference-mesh.json'));
const moc = core.Moc.fromArrayBuffer(Uint8Array.from(readFileSync(folder + 'mochistar-42.moc3')).buffer);
const activities = ['Idle', 'Greeting', 'Listening', 'Thinking', 'Speaking'];
const subjects = [baseline, createRobotAppearance].map(create => {
    const model = core.Model.fromMoc(moc);
    const update = create(model, settings, mesh);
    let frame = 0;
    return {
        model,
        step() {
            const { values, minimumValues, maximumValues } = model.parameters;
            for (let i = 0; i < values.length; i++) {
                const weight = (Math.sin(frame * 0.031 + i) + 1) / 2;
                values[i] = minimumValues[i] + weight * (maximumValues[i] - minimumValues[i]);
            }
            update(frame * 1000 / 60, {
                activity: activities[Math.floor(frame / 120) % activities.length],
                elapsedSeconds: (frame % 120) / 60,
            });
            frame++;
        },
    };
});

let maxDelta = 0;
for (let i = 0; i < 1200; i++) {
    for (const subject of subjects) subject.step();
    const [a, b] = subjects.map(s => s.model.drawables);
    for (const key of ['renderOrders', 'opacities', 'dynamicFlags']) assert.deepEqual(a[key], b[key]);
    assert.deepEqual(subjects[0].model.parameters.values, subjects[1].model.parameters.values);
    for (let mesh = 0; mesh < a.count; mesh++) {
        const positions = a.vertexPositions[mesh];
        for (let j = 0; j < positions.length; j++) {
            maxDelta = Math.max(maxDelta, Math.abs(positions[j] - b.vertexPositions[mesh][j]));
        }
    }
}
assert.ok(maxDelta < 1e-6, 'vertex deviation: ' + maxDelta);

const frames = 3000;
const times = [[], []];
for (let round = -1; round < 7; round++) {
    const sums = [];
    for (const [index, subject] of subjects.entries()) {
        let sum = 0;
        const start = performance.now();
        for (let i = 0; i < frames; i++) {
            subject.step();
            const vertices = subject.model.drawables.vertexPositions;
            sum += vertices[i % vertices.length][0];
        }
        const elapsed = performance.now() - start;
        if (round >= 0) times[index].push(elapsed / frames);
        sums.push(sum);
    }
    assert.ok(Math.abs(sums[0] - sums[1]) < 0.001);
}
console.log({ maxDelta, frames, millisecondsPerFrame: times, median: times.map(t => [...t].sort((a,b) => a-b)[3]) });
for (const { model } of subjects) model.release();
moc._release();
