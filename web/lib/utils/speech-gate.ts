export type VisionMode = 'off' | 'face' | 'lip';

export const packetMs = 20;
export const preRollMs = 300;
export const silenceMs = 700;
export const evidenceMs = 1000;
const energyThreshold = 0.008;

/** The browser's monotonic clock is the common time base for both devices. */
export function createSpeechGate(mode: VisionMode, capture: (active: boolean) => void) {
    let start = Infinity;
    let face = -Infinity;
    let lip = -Infinity;
    let missing = -Infinity;
    let confirmedAt = Infinity;

    function eligible(now: number) {
        if (now < start) return false;
        return mode === 'off' || (now - face <= evidenceMs && (mode === 'face' || now - lip <= evidenceMs));
    }

    function finish(now: number) {
        // A pause at the end of a sentence can outlast the final lip movement.
        const accepted = confirmedAt <= now && (mode === 'off' || now - face <= evidenceMs);
        start = Infinity;
        face = lip = missing = -Infinity;
        confirmedAt = Infinity;
        if (mode !== 'off') capture(false);
        return accepted;
    }

    return {
        mode,
        get active() { return start !== Infinity; },
        get confirmed() { return confirmedAt !== Infinity; },
        get audioFrom() {
            // A late match after prolonged noise only admits the latest pre-roll.
            return Math.max(missing, (confirmedAt - start > evidenceMs ? confirmedAt : start) - preRollMs);
        },
        begin(now: number) {
            start = now;
            face = lip = missing = -Infinity;
            confirmedAt = mode === 'off' ? now : Infinity;
            if (mode !== 'off') capture(true);
        },
        observe(at: number, now: number, hasFace: boolean, talking: boolean) {
            if (mode === 'off' || at < start || at > now || now - at > evidenceMs ||
                at <= Math.max(face, missing)) return false;
            if (!hasFace) {
                missing = at;
                lip = face = -Infinity;
                confirmedAt = Infinity;
                return true;
            }
            if (!eligible(at)) confirmedAt = Infinity;
            face = at;
            if (talking) lip = at;
            if (eligible(now) && confirmedAt === Infinity) confirmedAt = at;
            return true;
        },
        eligible,
        finish,
    };
}

export type SpeechGate = ReturnType<typeof createSpeechGate>;

interface StreamEvents {
    start: () => void;
    send: (pcm: Uint8Array) => void;
    end: () => void;
}

/** Each packet has a single owner. Once sent, it cannot reappear as pre-roll. */
export function createSpeechStream(gate: SpeechGate, events: StreamEvents) {
    const preRoll = Math.ceil(preRollMs / packetMs);
    const pendingLimit = preRoll + Math.ceil(evidenceMs / packetMs);
    const queue: { pcm: Uint8Array; at: number }[] = [];
    let phase: 'idle' | 'pending' | 'sending' = 'idle';
    // ASR may still own the previous turn while we capture the next one locally.
    let waiting = false;
    let lastVoice = -Infinity;
    let lastSent = -Infinity;

    function discard(now: number) {
        if (gate.active) gate.finish(now);
        queue.length = 0;
        lastVoice = lastSent = -Infinity;
        phase = 'idle';
    }

    return {
        get phase() { return waiting ? 'waiting' : phase; },
        reset(now: number) {
            waiting = false;
            discard(now);
        },
        complete(now: number) {
            if (!waiting && phase !== 'sending') return false;
            // Some engines finalize early using their own VAD.
            if (phase === 'sending' || (phase === 'pending' && now - lastVoice >= silenceMs)) discard(now);
            waiting = false;
            return true;
        },
        push(pcm: Uint8Array, rms: number, now: number) {
            if (rms > energyThreshold) {
                lastVoice = now;
                if (phase === 'idle') {
                    phase = 'pending';
                    gate.begin(now);
                }
            }
            if (phase === 'idle') {
                if (queue.length === preRoll) queue.shift();
                queue.push({ pcm, at: now });
                return;
            }
            const eligible = gate.eligible(now);
            // A noisy room must not hold an already opened ASR turn indefinitely
            // after the speaker has left the camera.
            const lost = phase === 'sending' && !eligible && now - lastSent >= silenceMs;
            if (lost || now - lastVoice >= silenceMs) {
                const sent = phase === 'sending';
                discard(now);
                if (sent) {
                    waiting = true;
                    events.end();
                }
                return;
            }

            if (phase === 'pending') {
                if (queue.length === pendingLimit) queue.shift();
                queue.push({ pcm, at: now });
                if (waiting || !eligible) return;
                phase = 'sending';
                lastSent = now;
                events.start();
                const from = gate.audioFrom;
                for (const buffered of queue) if (buffered.at >= from) events.send(buffered.pcm);
                queue.length = 0;
            } else if (eligible) {
                lastSent = now;
                events.send(pcm);
            }
        },
    };
}
