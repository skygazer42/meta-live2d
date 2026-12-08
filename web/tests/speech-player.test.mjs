import assert from 'node:assert/strict'
import { test } from 'node:test'

const playerModule = new URL('../app/(products)/sentio/speech-player.ts', import.meta.url)

class TestAudioContext {
    state = 'running'
    destination = {}
    decodes = []
    played = []

    createAnalyser() {
        return {
            fftSize: 4,
            connect() {},
            getByteTimeDomainData: (bytes) => bytes.fill(160),
        }
    }

    decodeAudioData(bytes) {
        return new Promise((resolve, reject) => this.decodes.push({
            number: new Uint8Array(bytes)[0],
            resolve,
            reject,
        }))
    }

    createBufferSource() {
        const source = {
            buffer: null,
            onended: null,
            connect() {},
            disconnect() {},
            start: () => this.played.push(source),
            stop() {},
        }
        return source
    }

    async resume() {
        this.state = 'running'
        this.onstatechange?.()
    }

    async close() {
        this.state = 'closed'
    }
}

const bytes = (value) => Uint8Array.of(value).buffer
const flush = () => new Promise(resolve => setImmediate(resolve))

test('plays speech in order and samples the currently playing audio', async () => {
    const { createSpeechPlayer } = await import(playerModule)
    const context = new TestAudioContext()
    const player = createSpeechPlayer(() => context)
    await player.unlock()
    player.enqueue(bytes(1))
    player.enqueue(bytes(2))
    assert.equal(player.isSpeaking(), false)
    assert.deepEqual(context.decodes.map(decode => decode.number), [1])
    context.decodes[0].resolve({ number: 1 })
    await flush()
    assert.equal(player.isSpeaking(), true)
    assert.equal(player.mouthOpen(2), 0.5)
    assert.deepEqual(context.played.map(source => source.buffer.number), [1])
    context.played[0].onended()
    assert.equal(player.isSpeaking(), false)
    assert.deepEqual(context.decodes.map(decode => decode.number), [1, 2])
    context.decodes[1].resolve({ number: 2 })
    await flush()
    assert.deepEqual(context.played.map(source => source.buffer.number), [1, 2])
    context.played[1].onended()
    assert.equal(player.mouthOpen(2), 0)
})

test('ignores audio decoded after stop while accepting audio from the next turn', async () => {
    const { createSpeechPlayer } = await import(playerModule)
    const context = new TestAudioContext()
    const player = createSpeechPlayer(() => context)
    await player.unlock()
    player.enqueue(bytes(1))
    player.stop()
    player.enqueue(bytes(2))
    context.decodes[1].resolve({ number: 2 })
    context.decodes[0].resolve({ number: 1 })
    await flush()
    assert.deepEqual(context.played.map(source => source.buffer.number), [2])
})

test('keeps queued speech until a user gesture unlocks playback', async () => {
    const { createSpeechPlayer } = await import(playerModule)
    const context = new TestAudioContext()
    context.state = 'suspended'
    const player = createSpeechPlayer(() => context)
    player.enqueue(bytes(1))
    assert.equal(player.getStatus(), 'blocked')
    assert.equal(context.decodes.length, 0)
    await player.unlock()
    assert.deepEqual(context.decodes.map(decode => decode.number), [1])
})
