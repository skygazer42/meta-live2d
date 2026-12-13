// Run with Node 24 from web/. Use a trusted baseline from this repository.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { createChatRecordStore } from '../lib/store/chat-record.ts';

const voice = process.argv.includes('--voice');
const revision = process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? (voice ? '253ae59' : 'a852833');
const source = execFileSync('git', ['show', revision + ':web/lib/store/chat-record.ts']);
const dir = mkdtempSync('scripts/.sentio-baseline-');
const file = join(dir, 'chat-record.mts');
let before;
try {
    writeFileSync(file, source);
    before = (await import(pathToFileURL(file))).createChatRecordStore;
} finally {
    unlinkSync(file);
    rmdirSync(dir);
}

const message = (role, content) => ({ role, think: '', content });
const question = message('HUMAN', 'How do I deploy the assistant?');
const placeholder = message('AI', '...');
const parts = Array.from({ length: 1024 }, (_, i) => ['启动', '项目', '并', '验证。'][i % 4]);
const answer = message('AI', parts.join(''));

// Synchronous storage adapter. This measures parsing-independent store work, not browser I/O.
function run(factory, history, perFrame) {
    let stored = JSON.stringify(history);
    let writes = 0;
    let notifications = 0;
    let frame;
    globalThis.requestAnimationFrame = callback => { frame = callback; return 1; };
    globalThis.cancelAnimationFrame = () => { frame = undefined; };
    const store = factory(() => ({
        getItem: () => stored,
        setItem: (_, value) => { writes++; stored = value; },
    }));
    store.getState().setScope('bench');
    store.subscribe(() => notifications++);
    const { beginReply, addChatRecord, updateLastRecord } = store.getState();
    let content = '';
    const start = performance.now();
    const reply = beginReply?.(question, placeholder, assert.fail);
    if (!reply) {
        addChatRecord(question);
        addChatRecord(placeholder);
    }
    for (let i = 0; i < parts.length; i++) {
        content += parts[i];
        const next = message('AI', content);
        if (reply) reply.update(next);
        else updateLastRecord(next);
        if ((i + 1) % perFrame === 0 && frame) {
            const callback = frame;
            frame = undefined;
            callback();
        }
    }
    reply?.finish();
    const ms = performance.now() - start;
    const expected = [...history, question, answer];
    assert.deepEqual(JSON.parse(stored), expected);
    assert.deepEqual(store.getState().chatRecord, expected);
    assert.equal(frame, undefined);
    return { ms, writes, notifications };
}

// Replay full transcript replacements, including corrections to previously recognized words.
const revisions = Array.from({ length: 50 }, (_, i) => '部署步骤'.repeat(i + 1) + (i % 2 ? '服务' : '服'));
function runVoice(factory, history) {
    let stored = JSON.stringify(history);
    let writes = 0;
    const store = factory(() => ({
        getItem: () => stored,
        setItem: (_, value) => { writes++; stored = value; },
    }));
    store.getState().setScope('bench');
    const { setTranscript, beginReply, addChatRecord, updateLastRecord, deleteLastRecord } = store.getState();
    const observed = [];
    store.subscribe(state => observed.push(state.transcript || state.chatRecord.at(-1)?.content));
    const final = message('HUMAN', revisions.at(-1) + '。');
    const start = performance.now();
    for (const text of revisions) {
        if (setTranscript) setTranscript(text);
        else if (store.getState().getLastRecord()?.role === 'AI') addChatRecord(message('HUMAN', text));
        else updateLastRecord(message('HUMAN', text));
    }
    const partialMs = performance.now() - start;
    const partialWrites = writes;
    if (!setTranscript) deleteLastRecord();
    const reply = beginReply(final, placeholder, assert.fail);
    reply.update(answer);
    reply.finish();
    const ms = performance.now() - start;
    assert.deepEqual(observed.slice(0, revisions.length), revisions);
    const expected = [...history, final, answer];
    assert.deepEqual(store.getState().chatRecord, expected);
    assert.deepEqual(JSON.parse(stored), expected);
    return { ms, partialMs, partialWrites, writes, notifications: observed.length };
}

const cases = voice ? [[10], [100], [1000]] : [[0, 1], [100, 1], [100, 16]];
for (const [count, perFrame] of cases) {
    const history = Array.from({ length: count }, (_, i) => i % 2
        ? message('AI', '### 部署步骤\n' + '检查服务状态，确认页面可以正常访问。'.repeat(32))
        : message('HUMAN', 'Question ' + i));
    const scenarios = [before, createChatRecordStore];
    const runs = scenarios.map(() => []);
    for (let i = -1; i < 7; i++) {
        for (const [index, factory] of scenarios.entries()) {
            const sample = voice ? runVoice(factory, history) : run(factory, history, perFrame);
            if (i >= 0) runs[index].push(sample);
        }
    }
    const summary = runs.map(samples => {
        const times = samples.map(r => r.ms).sort((a, b) => a - b);
        const { writes, notifications } = samples[0];
        const partialMs = voice ? samples.map(r => r.partialMs).sort((a, b) => a - b) : undefined;
        return { medianMs: times[3], minMs: times[0], maxMs: times.at(-1), writes, notifications, times,
            partialMs, partialWrites: samples[0].partialWrites };
    });
    console.log(JSON.stringify({ count, perFrame, events: voice ? revisions.length : parts.length,
        before: summary[0], after: summary[1],
        partialSpeedup: voice ? summary[0].partialMs[3] / summary[1].partialMs[3] : undefined,
        speedup: summary[0].medianMs / summary[1].medianMs }));
}
