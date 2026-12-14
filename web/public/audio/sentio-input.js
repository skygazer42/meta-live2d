// The audio thread keeps a fixed pre-roll. Only a sustained onset wakes the UI.
class SentioInput extends AudioWorkletProcessor {
    constructor({ processorOptions: { samples, history, tail, threshold } }) {
        super();
        this.samples = samples;
        this.tail = tail;
        this.limit = threshold * threshold * samples;
        this.ring = new Float32Array(samples * (history + 2));
        this.offset = 0;
        this.used = 0;
        this.energy = 0;
        this.rawEnergy = 0;
        // Second-order Butterworth high-pass for activity scoring only.
        // The ring and the ASR still receive the original samples.
        const k = Math.tan(Math.PI * 90 / sampleRate);
        this.gain = 1 / (1 + Math.SQRT2 * k + k * k);
        this.a1 = 2 * (k * k - 1) * this.gain;
        this.a2 = (1 - Math.SQRT2 * k + k * k) * this.gain;
        this.z1 = this.z2 = 0;
        this.firstHalf = 0;
        this.previous = 0;
        this.remaining = 0;
    }

    process(inputs) {
        const channel = inputs[0]?.[0];
        if (!channel) return true;
        const { samples, ring } = this;
        for (let i = 0; i < channel.length; i++) {
            const sample = Math.max(-1, Math.min(1, channel[i]));
            ring[this.offset++] = sample;
            const scaled = this.gain * sample;
            const filtered = scaled + this.z1;
            this.z1 = this.z2 - 2 * scaled - this.a1 * filtered;
            this.z2 = scaled - this.a2 * filtered;
            this.rawEnergy += sample * sample;
            this.energy += filtered * filtered;
            const position = this.offset % samples;
            if (position === samples / 2) {
                this.firstHalf = this.energy;
                this.firstRaw = this.rawEnergy;
            }
            if (position !== 0) continue;
            if (this.offset === ring.length) this.offset = 0;
            this.used = Math.min(ring.length, this.used + samples);
            const loud = this.energy > this.limit && this.rawEnergy > this.limit;
            // A single short transient can straddle two packets. Require energy
            // in at least three out of four consecutive 10 ms intervals.
            const halves = Number(Math.min(this.firstHalf, this.firstRaw) * 2 > this.limit) +
                Number(Math.min(this.energy - this.firstHalf, this.rawEnergy - this.firstRaw) * 2 > this.limit);
            const wake = loud && this.previous + halves >= 3;
            this.previous = loud ? halves : 0;
            this.energy = this.rawEnergy = 0;
            if (!this.remaining && !wake) continue;
            this.remaining = loud ? this.tail : this.remaining - 1;
            const block = new Float32Array(this.used);
            const start = this.offset - this.used;
            if (start < 0) {
                block.set(ring.subarray(ring.length + start));
                if (this.offset) block.set(ring.subarray(0, this.offset), -start);
            } else {
                block.set(ring.subarray(start, this.offset));
            }
            this.used = 0;
            this.port.postMessage({ block, endFrame: currentFrame + i + 1, voiced: loud }, [block.buffer]);
        }
        return true;
    }
}

registerProcessor('sentio-input', SentioInput);
