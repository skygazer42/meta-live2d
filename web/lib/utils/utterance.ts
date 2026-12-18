/** Endpoint short recorded turns without sending silence to the recognizer. */
export function createUtteranceEndpoint() {
    let previous = 0;
    let voiced = 0;
    let lastVoice = 0;
    return (duration: number, volume: number): 'wait' | 'send' | 'silent' => {
        const elapsed = Math.max(0, Math.min(0.3, duration - previous));
        previous = duration;
        if (volume >= 3) {
            voiced += elapsed;
            lastVoice = duration;
        }
        if (voiced >= 0.35 && (duration - lastVoice >= 1.1 || duration >= 28)) return 'send';
        if (duration >= 15 && voiced < 0.35) return 'silent';
        if (duration >= 28) return 'silent';
        return 'wait';
    };
}
