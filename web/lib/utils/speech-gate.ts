export type VisionMode = 'off' | 'face' | 'lip';

export const packetMs = 20;
export const preRollMs = 300;
export const silenceMs = 700;
export const evidenceMs = 1000;
export const energyThreshold = 0.008;
const closedMouthSilenceMs = 500;
const maxLipLagMs = 180;

/** The browser's monotonic clock is the common time base for both devices. */
export function createSpeechGate(mode: VisionMode, capture: (active: boolean) => void) {
    let start = Infinity;
    let face = -Infinity;
    let lip = -Infinity;
    let missing = -Infinity;
    let confirmedAt = Infinity;
    let closedSince = Infinity;
    let notify: ((now: number) => void) | undefined;

    function eligible(now: number) {
        if (now < start) return false;
        return mode === 'off' || (now - face <= evidenceMs && (mode === 'face' || now - lip <= evidenceMs));
    }

    function finish(now: number) {
        // A pause at the end of a sentence can outlast the final lip movement.
        const accepted = confirmedAt <= now && (mode === 'off' || now - face <= evidenceMs);
        start = Infinity;
        face = lip = missing = -Infinity;
        closedSince = confirmedAt = Infinity;
        if (mode !== 'off') capture(false);
        return accepted;
    }

    return {
        mode,
        get active() { return start !== Infinity; },
        get confirmed() { return confirmedAt !== Infinity; },
        onEvidence(listener: (now: number) => void) {
            notify = listener;
            return () => { if (notify === listener) notify = undefined; };
        },
        get validUntil() {
            if (mode === 'off') return Infinity;
            return (mode === 'lip' ? Math.min(lip, face) : face) + evidenceMs;
        },
        matchesVoice(lastVoice: number) {
            return mode !== 'lip' || confirmedAt <= lastVoice + maxLipLagMs;
        },
        endpoint(now: number, lastVoice: number) {
            if (now - lastVoice >= silenceMs) return true;
            // A single quiet or stale frame is never enough to cut a pause short.
            return mode === 'lip' && now - lastVoice >= closedMouthSilenceMs &&
                eligible(now) && now - face <= maxLipLagMs &&
                face - Math.max(closedSince, lastVoice) >= 140;
        },
        get audioFrom() {
            // A late match after prolonged noise only admits the latest pre-roll.
            return Math.max(missing, (confirmedAt - start > evidenceMs ? confirmedAt : start) - preRollMs);
        },
        begin(now: number) {
            start = now;
            closedSince = Infinity;
            face = lip = missing = -Infinity;
            confirmedAt = mode === 'off' ? now : Infinity;
            if (mode !== 'off') capture(true);
        },
        observe(at: number, now: number, hasFace: boolean, talking: boolean, closed = false) {
            if (mode === 'off' || at < start || at > now || now - at > evidenceMs ||
                at <= Math.max(face, missing)) return false;
            if (!hasFace) {
                missing = at;
                lip = face = -Infinity;
                closedSince = confirmedAt = Infinity;
                return true;
            }
            if (!eligible(at)) confirmedAt = Infinity;
            if (!closed) closedSince = Infinity;
            else if (closedSince === Infinity || at - face > 250) closedSince = at;
            face = at;
            if (talking) lip = at;
            if (eligible(now)) {
                if (confirmedAt === Infinity) confirmedAt = at;
                notify?.(now);
            }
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
    let phase: 'idle' | 'pending' | 'sending' | 'queued' = 'idle';
    let expires = -Infinity;
    // ASR may still own the previous turn while we capture the next one locally.
    let waiting = false;
    let lastVoice = -Infinity;
    let lastSent = -Infinity;

    function discard(now: number) {
        if (gate.active) gate.finish(now);
        queue.length = 0;
        expires = -Infinity;
        lastVoice = lastSent = -Infinity;
        phase = 'idle';
    }

    function sendQueue(from: number) {
        events.start();
        for (const buffered of queue) if (buffered.at >= from) events.send(buffered.pcm);
        queue.length = 0;
    }

    function tryStart(now: number) {
        if (phase !== 'pending' || waiting || now - lastVoice >= silenceMs ||
            !gate.eligible(now) || !gate.matchesVoice(lastVoice)) return;
        const from = gate.audioFrom;
        if (lastVoice < from) return;
        phase = 'sending';
        lastSent = now;
        sendQueue(from);
    }

    // Whichever arrives last, visual proof or audio, can release the same queue.
    const unsubscribe = gate.onEvidence(tryStart);

    function endTurn(now: number) {
        const sent = phase === 'sending';
        // Only retain one already confirmed follow-up. Its original evidence
        // expires even if ASR is still busy and no microphone packets arrive.
        if (waiting && phase === 'pending' && gate.eligible(now) && gate.matchesVoice(lastVoice)) {
            const from = gate.audioFrom;
            expires = Math.min(lastVoice + evidenceMs, gate.validUntil);
            while (queue.length && queue[0].at < from) queue.shift();
            if (queue.length && queue[0].at <= lastVoice && now <= expires) {
                gate.finish(now);
                phase = 'queued';
                return;
            }
        }
        discard(now);
        if (sent) {
            waiting = true;
            events.end();
        }
    }

    return {
        get phase() { return waiting ? 'waiting' : phase; },
        dispose(now: number) {
            unsubscribe();
            waiting = false;
            discard(now);
        },
        reset(now: number) {
            waiting = false;
            discard(now);
        },
        complete(now: number) {
            if (!waiting && phase !== 'sending') return false;
            // Some engines finalize early using their own VAD.
            if (phase === 'sending') discard(now);
            if (phase === 'pending' && now - lastVoice >= silenceMs) endTurn(now);
            waiting = false;
            return true;
        },
        flush(now: number) {
            if (waiting || phase !== 'queued') return;
            if (now > expires) return discard(now);
            phase = 'sending';
            sendQueue(-Infinity);
            endTurn(now);
        },
        push(pcm: Uint8Array, voiced: boolean, now: number) {
            if (phase === 'queued') {
                if (now <= expires && !voiced) return;
                discard(now);
            }
            if (voiced) {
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
            if (lost || (phase === 'sending' ? gate.endpoint(now, lastVoice) : now - lastVoice >= silenceMs)) {
                return endTurn(now);
            }

            if (phase === 'pending') {
                if (queue.length === pendingLimit) queue.shift();
                queue.push({ pcm, at: now });
                tryStart(now);
            } else if (eligible) {
                lastSent = now;
                events.send(pcm);
            }
        },
    };
}
