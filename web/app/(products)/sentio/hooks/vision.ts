import { useState, useEffect, useCallback } from 'react';
import { VisionStreamClient, api_vision_get_default, api_vision_get_list } from '@/lib/api/server';
import { useSentioVisionStore } from '@/lib/store/sentio';
import { blobToBase64 } from '@/lib/func';
import { createSpeechGate, evidenceMs, type SpeechGate } from '@/lib/utils/speech-gate';
import { createCameraSampler, startVisionFrames } from '@/lib/utils/vision-frames';

function safeParse(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

// 辅助函数：转换为布尔值
function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    return ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());
  }
  return false;
}

function play(video: HTMLVideoElement, stream: MediaStream) {
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  return video.play();
}

interface Session {
  gate: SpeechGate;
  stream?: MediaStream;
}

export function useVisionDetection(active = true) {
  const { enabled, engine, fps, setEngine, showPreview } = useSentioVisionStore();
  const [session, setSession] = useState<Session>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [hasFace, setHasFace] = useState(false);
  const [isTalking, setIsTalking] = useState(false);

  const bindPreviewRef = useCallback((element: HTMLVideoElement | null) => {
    if (element && session?.stream) {
      void play(element, session.stream).catch(error => console.warn('[Vision] Preview unavailable', error));
      return () => { element.srcObject = null; };
    }
  }, [session]);

  useEffect(() => {
    setFailed(false);
    if (!active) return;
    if (!enabled) {
      setSession({ gate: createSpeechGate('off', () => {}) });
      return () => setSession(undefined);
    }

    const request = new AbortController();
    const { signal } = request;
    let source: HTMLVideoElement | undefined;
    let stream: MediaStream | undefined;
    let client: VisionStreamClient | undefined;
    let currentGate: SpeechGate | undefined;
    let frames: ReturnType<typeof startVisionFrames> | undefined;
    let camera: ReturnType<typeof createCameraSampler> | undefined;
    let timeout: number | undefined = window.setTimeout(fail, 15000);
    let previewExpiry: number | undefined;
    let capturedAt = 0;

    function clearPreview() {
      window.clearTimeout(previewExpiry);
      setHasFace(false);
      setIsTalking(false);
    }

    function stop() {
      if (signal.aborted) return;
      request.abort();
      if (currentGate?.active) currentGate.finish(performance.now());
      window.clearTimeout(timeout);
      frames?.stop();
      camera?.reset();
      client?.close();
      stream?.getTracks().forEach(track => track.stop());
      if (source) source.srcObject = null;
      setSession(undefined);
      clearPreview();
    }

    function fail() {
      if (signal.aborted) return;
      stop();
      setFailed(true);
    }

    async function start() {
      const engines = await api_vision_get_list(signal);
      if (signal.aborted) return;
      if (!engines.length || !Number.isFinite(fps) || fps <= 0) return fail();
      const selected = engines.find(item => item.name === engine);
      if (!selected) {
        // A missing lip detector must not silently switch to face-only matching.
        if (engine && engine !== 'default') return fail();
        const fallback = await api_vision_get_default(signal);
        if (signal.aborted) return;
        const name = typeof fallback === 'string' ? fallback : fallback?.name;
        setEngine(engines.find(item => item.name === name)?.name || engines[0].name);
        return;
      }
      const binary = selected.meta?.binary_frames === true;
      const lip = selected.meta?.lip_detection ?? (selected.name !== 'OpenCVFaceDetector');
      const gate = createSpeechGate(lip ? 'lip' : 'face', active => {
        if (signal.aborted) return;
        if (active && binary) client?.resetTracking();
        camera?.reset();
        if (!active) clearPreview();
        frames?.setActive(active);
      });
      currentGate = gate;
      window.clearTimeout(timeout);
      const media = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      if (signal.aborted) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      stream = media;
      for (const track of media.getVideoTracks()) track.addEventListener('ended', fail, { signal });
      timeout = window.setTimeout(fail, 15000);
      const video = document.createElement('video');
      source = video;
      await play(video, media);
      if (signal.aborted) return;
      const canvas = document.createElement('canvas');
      camera = createCameraSampler(video);
      const ctx = canvas.getContext('2d');
      if (!ctx) return fail();

      async function capture() {
        if (document.hidden || !client?.isConnected()) return null;
        const presented = await camera.next();
        if (presented === null || signal.aborted || document.hidden ||
            video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;
        const { videoWidth: width, videoHeight: height } = video;
        if (!width || !height) return null;
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        capturedAt = presented;
        ctx.drawImage(video, 0, 0, width, height);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
        if (signal.aborted || !blob) return null;
        return binary ? blob : blobToBase64(blob);
      }

      client = new VisionStreamClient({
        engine, fps,
        onOpen() {
          if (signal.aborted) return;
          window.clearTimeout(timeout);
          frames = startVisionFrames(fps, capture, frame => client.sendFrame(frame, Date.now()), fail, false);
          setSession({ gate, stream: media });
        },
        onMessage(msg) {
          if (signal.aborted) return;
          if (msg.type === 'error') return fail();
          if (msg.type === 'skipped') return frames?.acknowledge();
          if (msg.type !== 'result' && msg.type !== 'vision_result') return;
          if (!frames?.acknowledge()) return;
          const raw = typeof msg.data === 'string' ? safeParse(msg.data) : msg.data;
          const d = raw?.result ?? raw?.data ?? raw ?? {};
          const face = toBool(d.has_face ?? d.hasFace ?? d.face ?? d.has_face_detected);
          const talking = lip && face && toBool(d.is_talking ?? d.talking ?? d.isTalking ?? d.lip_moving ?? d.is_lip_moving);
          const now = performance.now();
          if (!gate.observe(capturedAt, now, face, talking, d.mouth_closed === true)) return;
          window.clearTimeout(previewExpiry);
          if (face) previewExpiry = window.setTimeout(clearPreview, evidenceMs - (now - capturedAt));
          setHasFace(face);
          setIsTalking(talking);
        },
        onClose: fail,
        onError: fail,
      });
      client.connect();
    }
    void start().catch(fail);
    return stop;
  }, [active, enabled, engine, fps, setEngine, attempt]);

  return { gate: session?.gate, bindPreviewRef, showPreview: showPreview && !!session?.stream,
    hasFace, isTalking, failed, retry: () => retry(n => n + 1) };
}
