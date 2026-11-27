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
