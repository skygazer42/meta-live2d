import assert from 'node:assert/strict';
import { test } from 'node:test';

const storePath = new URL('../lib/store/chat-record.ts', import.meta.url);

function historyStorage() {
    const values = new Map();
    return {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
    };
}

const message = (content) => ({ role: 'HUMAN', think: '', content });
const answer = content => ({ role: 'AI', think: '', content });

test('a new utterance before the first token does not leave a permanent placeholder', async () => {
    const { createChatRecordStore } = await import(storePath);
    const storage = historyStorage();
    const store = createChatRecordStore(() => storage);
    const { beginReply } = store.getState();
    const old = beginReply(message('one'), answer('...'), () => {});
    const next = beginReply(message('two'), answer('...'), assert.fail);
    old.update(answer('late'));
    next.update(answer('ok'));
    next.finish();
    const expected = [message('one'), message('two'), answer('ok')];
    assert.deepEqual(store.getState().chatRecord, expected);
    const restored = createChatRecordStore(() => storage);
    restored.getState().setScope(store.getState().activeScope);
    assert.deepEqual(restored.getState().chatRecord, expected);
});

test('interim ASR corrections never overwrite or serialize history; only the final turn is saved', async t => {
    const { createChatRecordStore } = await import(storePath);
    const storage = historyStorage();
    const writes = t.mock.method(storage, 'setItem');
    const store = createChatRecordStore(() => storage);
    const { setTranscript, addChatRecord, beginReply, setScope, clearChatRecord } = store.getState();
    addChatRecord(answer('previous'));
    const original = store.getState().chatRecord;
    for (let i = 0; i < 1000; i++) {
        setTranscript('revision ' + i);
        assert.equal(store.getState().transcript, 'revision ' + i);
        assert.equal(store.getState().chatRecord, original);
    }
    assert.equal(writes.mock.callCount(), 1);
    const reply = beginReply(message('final'), answer('...'), assert.fail);
    assert.equal(store.getState().transcript, '');
    reply.update(answer('ok'));
    reply.finish();
    assert.equal(writes.mock.callCount(), 3);
    setTranscript('cancelled');
    setScope('other');
    assert.equal(store.getState().transcript, '');
    setScope('default');
    const direct = beginReply(message('no partial'), answer('...'), assert.fail);
    direct.update(answer('second'));
    direct.finish();
    assert.deepEqual(store.getState().chatRecord,
        [answer('previous'), message('final'), answer('ok'), message('no partial'), answer('second')]);
    setTranscript('discard');
    clearChatRecord();
    assert.equal(store.getState().transcript, '');
});

function installFrames(t) {
    const frames = new Map();
    let id = 0;
    globalThis.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
    globalThis.cancelAnimationFrame = token => frames.delete(token);
    t.after(() => {
        delete globalThis.requestAnimationFrame;
        delete globalThis.cancelAnimationFrame;
    });
    return () => {
        const callbacks = [...frames.values()];
        frames.clear();
        for (const callback of callbacks) callback();
        return callbacks.length;
    };
}

test('a burst publishes the first token immediately and persists the full final turn once', async t => {
    const { createChatRecordStore } = await import(storePath);
    const frame = installFrames(t);
    const storage = historyStorage();
    const writes = t.mock.method(storage, 'setItem');
    const store = createChatRecordStore(() => storage);
    const question = message('Question');
    const reply = store.getState().beginReply(question, answer('...'), assert.fail);
    reply.update(answer('a'));
    assert.equal(store.getState().getLastRecord().content, 'a');
    for (let i = 2; i <= 1000; i++) reply.update(answer('a'.repeat(i)));
    assert.equal(frame(), 1);
    assert.equal(store.getState().getLastRecord().content.length, 1000);
    assert.equal(writes.mock.callCount(), 1);
    const final = { ...answer('complete'), actions: [{ actionId: 'docs', label: 'Docs', url: 'https://example.org/' }] };
    reply.update(final);
    reply.finish();
    reply.finish();
    assert.equal(frame(), 0);
    assert.equal(writes.mock.callCount(), 2);
    assert.equal(store.getState().chatRecord[0], question);
    const reload = createChatRecordStore(() => storage);
    reload.getState().setScope('default');
    assert.deepEqual(reload.getState().chatRecord, [question, final]);
});

test('switching scope and clearing history cancel drafts without reviving old replies', async t => {
    const { createChatRecordStore } = await import(storePath);
    const frame = installFrames(t);
    const store = createChatRecordStore(() => { throw Error('storage blocked'); });
    const { beginReply, setScope, clearChatRecord, getLastRecord } = store.getState();
    const cancel = t.mock.fn();
    const reply = beginReply(message('A'), answer('...'), cancel);
    reply.update(answer('first'));
    reply.update(answer('before switch'));
    setScope('other');
    assert.equal(getLastRecord(), undefined);
    setScope('default');
    reply.update(answer('late'));
    reply.finish();
    assert.equal(getLastRecord().content, 'before switch');
    const second = beginReply(message('B'), answer('...'), cancel);
    second.update(answer('first'));
    second.update(answer('second'));
    clearChatRecord();
    second.update(answer('late'));
    assert.equal(frame(), 0);
    assert.equal(cancel.mock.callCount(), 2);
    assert.deepEqual(store.getState().chatRecord, []);
});

test('a suspended frame is saved on the timer and on page hide without closing the reply', async t => {
    const { createChatRecordStore } = await import(storePath);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const frame = installFrames(t);
    globalThis.window = new EventTarget();
    globalThis.document = new EventTarget();
    t.after(() => { delete globalThis.window; delete globalThis.document; });
    const storage = historyStorage();
    const saved = () => JSON.parse(storage.getItem('sentio-chat-record-storage:default')).at(-1).content;
    const store = createChatRecordStore(() => storage);
    const reply = store.getState().beginReply(message('Hi'), answer('...'), assert.fail);
    reply.update(answer('part'));
    reply.update(answer('timer'));
    t.mock.timers.tick(1000);
    assert.equal(saved(), 'timer');
    reply.update(answer('page'));
    window.dispatchEvent(new Event('pagehide'));
    assert.equal(saved(), 'page');
    assert.equal(frame(), 0);
    reply.update(answer('final'));
    reply.finish();
    assert.equal(saved(), 'final');
});

test('stale tabs can save different projects without replacing each other’s history', async () => {
    const { createChatRecordStore } = await import(storePath);
    const localStorage = historyStorage();
    const firstTab = createChatRecordStore(() => localStorage);
    const secondTab = createChatRecordStore(() => localStorage);
    firstTab.getState().setScope('alpha');
    secondTab.getState().setScope('beta');
    firstTab.getState().addChatRecord(message('Alpha'));
    secondTab.getState().addChatRecord(message('Beta'));
    const reloaded = createChatRecordStore(() => localStorage);
    reloaded.getState().setScope('alpha');
    assert.deepEqual(reloaded.getState().chatRecord, [message('Alpha')]);
    reloaded.getState().setScope('beta');
    assert.deepEqual(reloaded.getState().chatRecord, [message('Beta')]);
    reloaded.getState().setScope('gamma');
    assert.deepEqual(reloaded.getState().chatRecord, []);
});

test('reads old scoped records and keeps cleared scopes empty after reload', async () => {
    const { createChatRecordStore } = await import(storePath);
    const localStorage = historyStorage();
    localStorage.setItem('sentio-chat-record-storage', JSON.stringify({
        version: 2,
        state: {
            chatRecord: [message('Current tab')],
            chatRecordByScope: { default: [message('Default')], alpha: [message('Old Alpha')] },
        },
    }));
    const tab = createChatRecordStore(() => localStorage);
    tab.getState().setScope('alpha');
    assert.deepEqual(tab.getState().chatRecord, [message('Old Alpha')]);
    tab.getState().clearChatRecord();
    const reloaded = createChatRecordStore(() => localStorage);
    reloaded.getState().setScope('alpha');
    assert.deepEqual(reloaded.getState().chatRecord, []);
    reloaded.getState().setScope('default');
    assert.deepEqual(reloaded.getState().chatRecord, [message('Default')]);
});
