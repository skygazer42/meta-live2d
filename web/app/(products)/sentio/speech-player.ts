export type SpeechStatus = 'idle' | 'playing' | 'blocked' | 'error'

export function createSpeechPlayer(makeContext: () => AudioContext = () => new AudioContext()) {
    let context: AudioContext | undefined;
    let analyser: AnalyserNode | undefined;
    let samples: Uint8Array | undefined;
    let source: AudioBufferSourceNode | undefined;
    let decoding = false;
    let generation = 0;
    let status: SpeechStatus = 'idle';
    const queue: ArrayBuffer[] = [];
    const listeners = new Set<() => void>();

    function setStatus(next: SpeechStatus) {
        if (next === status) return;
        status = next;
        for (const listener of listeners) listener();
    }

    function advance() {
        if (!source && !decoding && !queue.length) return;
        if (context?.state !== 'running') {
            setStatus('blocked');
            return;
        }
        setStatus('playing');
        if (decoding || source) return;

        const current = generation;
        const bytes = queue.shift()!;
        decoding = true;
        void context.decodeAudioData(bytes).then(buffer => {
            if (current !== generation) return;
            decoding = false;
            const next = context!.createBufferSource();
            next.buffer = buffer;
            next.connect(analyser!);
            source = next;
            next.onended = () => {
                if (source !== next) return;
                next.disconnect();
                source = undefined;
                if (queue.length) advance();
                else setStatus('idle');
            };
            next.start();
        }).catch(() => {
            if (current !== generation) return;
            decoding = false;
            source?.disconnect();
            source = undefined;
            if (queue.length) advance();
            else setStatus('error');
        });
    }

    function stop() {
        generation++;
        queue.length = 0;
        decoding = false;
        if (source) {
            source.onended = null;
            source.stop();
            source.disconnect();
            source = undefined;
        }
        setStatus('idle');
    }

    return {
        async unlock() {
            try {
                if (!context) {
                    context = makeContext();
                    analyser = context.createAnalyser();
                    samples = new Uint8Array(analyser.fftSize);
                    analyser.connect(context.destination);
                    context.onstatechange = advance;
                }
                if (context.state !== 'running') await context.resume();
                advance();
            } catch {
                setStatus('blocked');
            }
        },
        enqueue(bytes: ArrayBuffer) {
            queue.push(bytes);
            advance();
        },
        stop,
        dispose() {
            stop();
            if (context) {
                context.onstatechange = null;
                void context.close().catch(() => {});
                context = undefined;
            }
            analyser = undefined;
            samples = undefined;
        },
        mouthOpen(lipFactor: number) {
            if (!source || context?.state !== 'running' || !analyser || !samples) return 0;
            analyser.getByteTimeDomainData(samples);
            let energy = 0;
            for (const byte of samples) energy += ((byte - 128) / 128) ** 2;
            return Math.min(1, Math.max(0, Math.sqrt(energy / samples.length) * lipFactor));
        },
        getStatus: () => status,
        isSpeaking: () => Boolean(source && context?.state === 'running'),
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}
