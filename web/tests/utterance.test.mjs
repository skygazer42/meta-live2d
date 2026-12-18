import test from 'node:test';
import assert from 'node:assert/strict';
import { createUtteranceEndpoint } from '../lib/utils/utterance.ts';

test('silence and a short click never produce an ASR request', () => {
    const silent = createUtteranceEndpoint();
    const click = createUtteranceEndpoint();
    for (let i = 1; i < 150; i++) {
        assert.equal(silent(i / 10, 0), 'wait');
        assert.equal(click(i / 10, i === 4 ? 20 : 0), 'wait');
    }
    assert.equal(silent(15, 0), 'silent');
    assert.equal(click(15, 0), 'silent');
});

test('a spoken turn ends after a pause and keeps brief pauses inside the turn', () => {
    const endpoint = createUtteranceEndpoint();
    for (let i = 1; i <= 10; i++) assert.equal(endpoint(i / 10, 10), 'wait');
    for (let i = 11; i <= 17; i++) assert.equal(endpoint(i / 10, 0), 'wait');
    for (let i = 18; i <= 25; i++) assert.equal(endpoint(i / 10, 8), 'wait');
    assert.equal(endpoint(3.5, 0), 'wait');
    assert.equal(endpoint(3.7, 0), 'send');
});

test('long speech is sent within the server recording limit', () => {
    const endpoint = createUtteranceEndpoint();
    for (let i = 1; i < 280; i++) assert.equal(endpoint(i / 10, 10), 'wait');
    assert.equal(endpoint(28, 10), 'send');
});
