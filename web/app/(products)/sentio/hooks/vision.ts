import { useState, useEffect, useRef, useCallback } from 'react';
import { VisionStreamClient, api_vision_get_default, api_vision_get_list } from '@/lib/api/server';
import { useSentioVisionStore } from '@/lib/store/sentio';
import { blobToBase64 } from '@/lib/func';
import { startVisionFrames } from '@/lib/utils/vision-frames';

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

export function useVisionDetection() {
  const { enabled, engine, fps, setEngine } = useSentioVisionStore();
  const [isConnected, setIsConnected] = useState(false);
  const [hasFace, setHasFace] = useState(false);
  const [isTalking, setIsTalking] = useState(false);
  const preview = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);

  const bindPreviewRef = useCallback((element: HTMLVideoElement | null) => {
    if (preview.current) preview.current.srcObject = null;
    preview.current = element;
    if (element && stream.current) {
      void play(element, stream.current).catch(error => console.warn('[Vision] Preview unavailable', error));
    }
  }, []);

  useEffect(() => {
    if (!enabled || !Number.isFinite(fps) || fps <= 0) return;
    const request = new AbortController();
    let source: HTMLVideoElement | undefined;
    let client: VisionStreamClient | undefined;
    let frames: ReturnType<typeof startVisionFrames> | undefined;
    const { signal } = request;

    function stop() {
      if (signal.aborted) return;
      request.abort();
      frames?.stop();
      client?.close();
      stream.current?.getTracks().forEach(track => track.stop());
      stream.current = null;
      if (source) source.srcObject = null;
      if (preview.current) preview.current.srcObject = null;
      setIsConnected(false);
      setHasFace(false);
      setIsTalking(false);
    }

    function fail(error: unknown) {
      if (signal.aborted) return;
      console.error('[Vision] Detection stopped', error);
      stop();
    }

    async function start() {
      const engines = await api_vision_get_list(signal);
      if (signal.aborted || !engines.length) return;
      if (!engines.some(item => item.name === engine)) {
        const fallback = await api_vision_get_default(signal);
        if (signal.aborted) return;
        const name = typeof fallback === 'string' ? fallback : fallback?.name;
        // Updating the selection restarts this effect before requesting camera access.
        setEngine(engines.find(item => item.name === name)?.name || engines[0].name);
        return;
      }

      const media = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      if (signal.aborted) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      stream.current = media;
      const video = document.createElement('video');
      source = video;
      await play(video, media);
      if (signal.aborted) return;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Vision canvas unavailable');

      async function capture() {
        if (document.hidden || !client?.isConnected() || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;
        const { videoWidth: width, videoHeight: height } = video;
        if (!width || !height) return null;
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        ctx.drawImage(video, 0, 0, width, height);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
        if (signal.aborted || !blob) return null;
        return blobToBase64(blob);
      }

      client = new VisionStreamClient({
        engine, fps,
        onOpen() {
          if (signal.aborted) return;
          setIsConnected(true);
          frames = startVisionFrames(fps, capture, frame => client.sendFrame(frame, Date.now()), fail);
        },
        onMessage(msg) {
          if (signal.aborted) return;
          if (msg.type === 'error') return fail(msg.message);
          if (msg.type === 'skipped') return frames?.acknowledge();
          if (msg.type !== 'result' && msg.type !== 'vision_result') return;
          frames?.acknowledge();
          const raw = typeof msg.data === 'string' ? safeParse(msg.data) : msg.data;
          const d = raw?.result ?? raw?.data ?? raw ?? {};
          setHasFace(toBool(d.has_face ?? d.hasFace ?? d.face ?? d.has_face_detected));
          setIsTalking(toBool(d.is_talking ?? d.talking ?? d.isTalking ?? d.lip_moving ?? d.is_lip_moving));
        },
        onClose: stop,
        onError: fail,
      });
      client.connect();
    }

    void start().catch(fail);
    return stop;
  }, [enabled, engine, fps, setEngine]);

  return { bindPreviewRef, isConnected, hasFace, isTalking };
}
