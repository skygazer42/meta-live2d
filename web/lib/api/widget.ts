import { fetchEventSource } from '@microsoft/fetch-event-source';
import { STREAMING_EVENT_TYPE, type ResourceModel } from '@/lib/protocol';
import type { ChatTransport } from '@/app/(products)/sentio/hooks/chat';

export interface WidgetConfig {
    character: ResourceModel;
    background: ResourceModel | null;
    asr_enable: boolean;
    tts_enable: boolean;
    ext: { avatar_implementation?: string; sound?: boolean; lip_factor?: number };
    widget: { title: string; welcome: string; allowed_origins: string[] };
}

const publicPath = (appId: string) => '/meta-live2d/adh/widget/v0/' + encodeURIComponent(appId);

async function expectSuccess(response: Response) {
    if (response.ok) return;
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.detail === 'string' ? body.detail : 'Project assistant request failed.');
}

export async function getWidgetConfig(appId: string, signal: AbortSignal): Promise<WidgetConfig> {
    const response = await fetch(publicPath(appId) + '/config', { signal, cache: 'no-store' });
    await expectSuccess(response);
    return response.json();
}

export function createWidgetTransport(
    appId: string, hostOrigin: string, getPageId: () => string | undefined, speechEnabled: boolean,
): ChatTransport & { transcribe: (recording: Blob, signal: AbortSignal) => Promise<string> } {
    const basePath = publicPath(appId);
    const key = 'sentio-widget-session:' + hostOrigin + ':' + appId;
    let sessionId = readSession();

    function readSession() {
        try { return sessionStorage.getItem(key); } catch { return null; }
    }

    function saveSession(value: string | null) {
        sessionId = value;
        try {
            if (value) sessionStorage.setItem(key, value);
            else sessionStorage.removeItem(key);
        } catch {
            // Storage can be disabled in an embedded browsing context.
        }
    }

    function post(path: string, body: object | FormData | null, signal: AbortSignal) {
        const options: RequestInit = { method: 'POST', signal };
        if (body instanceof FormData) options.body = body;
        else if (body) {
            options.headers = { 'Content-Type': 'application/json' };
            options.body = JSON.stringify(body);
        }
        return fetch(basePath + path, options);
    }

    async function request(path: string, body: object | FormData, signal: AbortSignal) {
        for (let attempt = 0; attempt < 2; attempt++) {
            if (!sessionId) {
                const session = await post('/session', null, signal);
                await expectSuccess(session);
                const issued = await session.json() as { sessionId: string };
                signal.throwIfAborted();
                saveSession(issued.sessionId);
            }
            const current = sessionId;
            if (body instanceof FormData) body.set('sessionId', current);
            const response = await post(path, body instanceof FormData ? body : { ...body, sessionId: current }, signal);
            if (response.status !== 401 || attempt === 1) return response;
            if (sessionId === current) saveSession(null);
        }
        throw new Error('Project session expired.');
    }

    return {
        speechEnabled,
        stream(message, _conversationId, signal, onEvent, onError) {
            const pageId = getPageId();
            let finished = false;
            void fetchEventSource(basePath + '/chat', {
                signal,
                openWhenHidden: true,
                fetch: () => request('/chat', { message, pageId }, signal),
                async onopen(response) {
                    await expectSuccess(response);
                    if (!response.headers.get('content-type')?.startsWith('text/event-stream')) {
                        throw new Error('Expected a project reply stream.');
                    }
                },
                onmessage({ event, data }) {
                    if (event === STREAMING_EVENT_TYPE.DONE || event === STREAMING_EVENT_TYPE.ERROR) finished = true;
                    if (event) onEvent({ event: event as STREAMING_EVENT_TYPE, data });
                },
                onclose() {
                    if (!finished) throw new Error('Project reply interrupted.');
                },
                onerror(error) {
                    throw error;
                },
            }).catch(error => {
                if (!signal.aborted) onError(error instanceof Error ? error : new Error(String(error)));
            });
        },
        async synthesize(text, signal) {
            const response = await request('/tts', { text }, signal);
            await expectSuccess(response);
            const result = await response.json() as { audio: string };
            return result.audio;
        },
        async transcribe(recording, signal) {
            const body = new FormData();
            body.set('file', recording, 'recording.wav');
            const response = await request('/asr', body, signal);
            await expectSuccess(response);
            const result = await response.json() as { text: string };
            return result.text;
        },
    };
}
