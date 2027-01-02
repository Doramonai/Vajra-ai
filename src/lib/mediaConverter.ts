/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 100% Client-Side, Privacy-First Local Media Converter Engine
 * - Dual Path: Browser-native Canvas 2D / MediaRecorder (WebCodecs-aware) fast path,
 *   with lazy single-threaded @ffmpeg/ffmpeg + @ffmpeg/core fallback (NO -mt / NO COOP/COEP).
 * - Includes 45s WASM download stall watchdog, mobile RAM safety guard (>50 MB warn),
 *   virtual filesystem cleanup, and full AbortSignal cancel/terminate support.
 * - Strictly for the user's OWN local files — zero server uploads, zero URL downloading.
 */

export type MediaMode = 'to_audio' | 'trim' | 'to_gif' | 'compress' | 'snapshot';
export type AudioFormat = 'mp3' | 'wav';
export type MediaQuality = 'fast' | 'balanced' | 'high';
export type EngineKind = 'native' | 'ffmpeg';

export const MOBILE_RAM_WARN_BYTES = 50 * 1024 * 1024; // 50 MB
export const MOBILE_RAM_MAX_BYTES = 120 * 1024 * 1024; // 120 MB safe cap for mobile Chrome tabs
export const DESKTOP_MAX_BYTES = 500 * 1024 * 1024; // 500 MB safe cap on desktop
export const FFMPEG_STALL_TIMEOUT_MS = 45_000; // 45s stall watchdog for flaky 4G

const FFMPEG_CORE_BASES = [
  'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.13.0/dist/esm',
  'https://unpkg.com/@ffmpeg/core@0.13.0/dist/esm',
  'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm',
] as const;

const VALID_MODES = new Set<MediaMode>(['to_audio', 'trim', 'to_gif', 'compress', 'snapshot']);

export interface RamGuardResult {
  allowed: boolean;
  warn: boolean;
  level: 'ok' | 'warn' | 'blocked';
  maxBytes: number;
  warnBytes: number;
  reason?: string;
}

export interface MediaProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface MediaProgressUpdate {
  percent: number;
  stage: string;
  engine: EngineKind;
}

export interface MediaConvertOptions {
  file: File;
  mode: MediaMode;
  quality: MediaQuality;
  audioFormat?: AudioFormat;
  startSec?: number;
  endSec?: number;
  frameTimeSec?: number;
  durationSec?: number;
  isMobile?: boolean;
  signal?: AbortSignal;
  onProgress?: (update: MediaProgressUpdate) => void;
}

export interface MediaConvertResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  ext: string;
  engine: EngineKind;
  beforeBytes: number;
  afterBytes: number;
  durationSec: number;
  width?: number;
  height?: number;
}

export interface WebCodecsCapability {
  videoEncoder: boolean;
  videoDecoder: boolean;
  audioEncoder: boolean;
  mediaRecorder: boolean;
  captureStream: boolean;
}

export function isValidMediaMode(value: unknown): value is MediaMode {
  return typeof value === 'string' && VALID_MODES.has(value as MediaMode);
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(max-width: 768px) and (pointer: coarse)').matches;
  }
  return false;
}

export function detectWebCodecsSupport(): WebCodecsCapability {
  const g = typeof globalThis !== 'undefined' ? (globalThis as Record<string, unknown>) : {};
  const hasVideoEncoder = typeof g.VideoEncoder === 'function';
  const hasVideoDecoder = typeof g.VideoDecoder === 'function';
  const hasAudioEncoder = typeof g.AudioEncoder === 'function';
  const hasMediaRecorder = typeof g.MediaRecorder === 'function';
  let hasCaptureStream = false;
  if (typeof document !== 'undefined') {
    try {
      const probeCanvas = document.createElement('canvas');
      hasCaptureStream = typeof probeCanvas.captureStream === 'function';
    } catch {
      hasCaptureStream = false;
    }
  }
  return {
    videoEncoder: hasVideoEncoder,
    videoDecoder: hasVideoDecoder,
    audioEncoder: hasAudioEncoder,
    mediaRecorder: hasMediaRecorder,
    captureStream: hasCaptureStream,
  };
}

export function evaluateMobileRamGuard(fileSizeBytes: number, isMobile: boolean): RamGuardResult {
  const safeSize = Number.isFinite(fileSizeBytes) && fileSizeBytes > 0 ? fileSizeBytes : 0;
  const maxBytes = isMobile ? MOBILE_RAM_MAX_BYTES : DESKTOP_MAX_BYTES;
  const warnBytes = MOBILE_RAM_WARN_BYTES;

  if (safeSize > maxBytes) {
    return {
      allowed: false,
      warn: true,
      level: 'blocked',
      maxBytes,
      warnBytes,
      reason: isMobile
        ? `File exceeds safe mobile RAM limit (${formatBytes(maxBytes)}). Please choose a smaller clip so your browser tab stays stable.`
        : `File exceeds safe local processing limit (${formatBytes(maxBytes)}). Please trim or choose a smaller file.`,
    };
  }

  if (isMobile && safeSize > warnBytes) {
    return {
      allowed: true,
      warn: true,
      level: 'warn',
      maxBytes,
      warnBytes,
      reason: `Large file on mobile (${formatBytes(safeSize)}). Processing stays on your device, so close extra tabs to avoid running out of memory.`,
    };
  }

  return {
    allowed: true,
    warn: false,
    level: 'ok',
    maxBytes,
    warnBytes,
  };
}

export function sanitizeMediaFilename(rawName: string, fallbackExt = 'mp4'): string {
  const cleanFallbackExt =
    String(fallbackExt || 'bin')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toLowerCase()
      .slice(0, 8) || 'bin';
  const normalized = String(rawName || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop() || 'media';
  const stripped = normalized
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .trim();

  if (!stripped || stripped === '.') {
    return `media.${cleanFallbackExt}`;
  }

  const lastDot = stripped.lastIndexOf('.');
  if (lastDot > 0 && lastDot < stripped.length - 1) {
    const rawBase = stripped.slice(0, lastDot).replace(/\.+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
    const rawExt = stripped.slice(lastDot + 1).replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 8);
    const safeBase = (rawBase || 'media').slice(0, 72);
    const safeExt = rawExt || cleanFallbackExt;
    return `${safeBase}.${safeExt}`;
  }

  const safeBase = stripped.replace(/\.+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '').slice(0, 72) || 'media';
  return `${safeBase}.${cleanFallbackExt}`;
}

export function buildOutputFilename(sourceName: string, mode: MediaMode, targetExt: string): string {
  const cleanExt = String(targetExt || 'bin').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'bin';
  const sanitized = sanitizeMediaFilename(sourceName, cleanExt);
  const dotIdx = sanitized.lastIndexOf('.');
  const base = (dotIdx > 0 ? sanitized.slice(0, dotIdx) : sanitized).slice(0, 56) || 'media';
  const suffix =
    mode === 'to_audio'
      ? 'audio'
      : mode === 'trim'
      ? 'trimmed'
      : mode === 'to_gif'
      ? 'clip'
      : mode === 'compress'
      ? 'compressed'
      : 'snapshot';
  return `${base}_${suffix}.${cleanExt}`;
}

export function clampTimeRange(
  startSec: number,
  endSec: number,
  durationSec: number
): { startSec: number; endSec: number; durationSec: number } {
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  if (safeDuration === 0) {
    return { startSec: 0, endSec: 0, durationSec: 0 };
  }
  const minSpan = Math.min(0.25, safeDuration);
  const rawStart = Number.isFinite(startSec) ? startSec : 0;
  const rawEnd = Number.isFinite(endSec) ? endSec : safeDuration;

  let clampedStart = Math.max(0, Math.min(rawStart, Math.max(0, safeDuration - minSpan)));
  let clampedEnd = Math.max(clampedStart + minSpan, Math.min(rawEnd, safeDuration));

  if (clampedEnd > safeDuration) {
    clampedEnd = safeDuration;
    clampedStart = Math.max(0, clampedEnd - minSpan);
  }

  return {
    startSec: Number(clampedStart.toFixed(2)),
    endSec: Number(clampedEnd.toFixed(2)),
    durationSec: Number((clampedEnd - clampedStart).toFixed(2)),
  };
}

export function getOutputMimeAndExt(
  mode: MediaMode,
  audioFormat: AudioFormat = 'mp3',
  preferredVideoContainer: 'mp4' | 'webm' = 'mp4'
): { mimeType: string; ext: string } {
  switch (mode) {
    case 'to_audio':
      return audioFormat === 'wav'
        ? { mimeType: 'audio/wav', ext: 'wav' }
        : { mimeType: 'audio/mpeg', ext: 'mp3' };
    case 'to_gif':
      return { mimeType: 'image/gif', ext: 'gif' };
    case 'snapshot':
      return { mimeType: 'image/png', ext: 'png' };
    case 'trim':
    case 'compress':
    default:
      return preferredVideoContainer === 'webm'
        ? { mimeType: 'video/webm', ext: 'webm' }
        : { mimeType: 'video/mp4', ext: 'mp4' };
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatTimeSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const whole = Math.floor(sec);
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  const hrs = Math.floor(mins / 60);
  if (hrs > 0) {
    const mm = String(mins % 60).padStart(2, '0');
    const ss = String(rem).padStart(2, '0');
    return `${hrs}:${mm}:${ss}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function computeSizeDelta(
  beforeBytes: number,
  afterBytes: number
): { deltaBytes: number; percentSaved: number; isSmaller: boolean } {
  const before = Math.max(0, Number.isFinite(beforeBytes) ? beforeBytes : 0);
  const after = Math.max(0, Number.isFinite(afterBytes) ? afterBytes : 0);
  if (before === 0) {
    return { deltaBytes: 0, percentSaved: 0, isSmaller: false };
  }
  const deltaBytes = before - after;
  const percentSaved = Math.round((deltaBytes / before) * 100);
  return { deltaBytes, percentSaved, isSmaller: deltaBytes > 0 };
}

function createAbortError(): Error {
  const err = new Error('Processing cancelled.');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

export async function probeMediaFile(file: File): Promise<MediaProbeInfo> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return { durationSec: 0, width: 0, height: 0, hasVideo: file.type.startsWith('video/'), hasAudio: true };
  }

  const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi|m4v|3gp)$/i.test(file.name);
  const objectUrl = URL.createObjectURL(file);

  try {
    return await new Promise<MediaProbeInfo>((resolve) => {
      const el = document.createElement(isVideo ? 'video' : 'audio');
      el.preload = 'metadata';
      el.muted = true;
      const timer = window.setTimeout(() => {
        resolve({ durationSec: 0, width: 0, height: 0, hasVideo: isVideo, hasAudio: true });
      }, 6000);

      el.onloadedmetadata = () => {
        window.clearTimeout(timer);
        const videoEl = isVideo ? (el as HTMLVideoElement) : null;
        resolve({
          durationSec: Number.isFinite(el.duration) ? el.duration : 0,
          width: videoEl?.videoWidth || 0,
          height: videoEl?.videoHeight || 0,
          hasVideo: Boolean(isVideo && (videoEl?.videoWidth || 0) > 0),
          hasAudio: true,
        });
      };

      el.onerror = () => {
        window.clearTimeout(timer);
        resolve({ durationSec: 0, width: 0, height: 0, hasVideo: isVideo, hasAudio: true });
      };

      el.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function getPreferredRecorderMime(): { mimeType: string; container: 'mp4' | 'webm' } | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  const candidates: Array<{ mimeType: string; container: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', container: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', container: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', container: 'webm' },
    { mimeType: 'video/webm', container: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return null;
}

function resolveTargetVideoBounds(
  srcW: number,
  srcH: number,
  quality: MediaQuality,
  isCompress: boolean
): { width: number; height: number; bitrate: number } {
  const maxWidth = !isCompress
    ? Math.min(srcW || 1280, quality === 'high' ? 1920 : quality === 'balanced' ? 1280 : 854)
    : quality === 'high'
    ? 1280
    : quality === 'balanced'
    ? 854
    : 640;
  const safeW = srcW > 0 ? srcW : 640;
  const safeH = srcH > 0 ? srcH : 360;
  const scale = safeW > maxWidth ? maxWidth / safeW : 1;
  const width = Math.max(2, Math.floor((safeW * scale) / 2) * 2);
  const height = Math.max(2, Math.floor((safeH * scale) / 2) * 2);
  const bitrate =
    quality === 'high' ? 2_800_000 : quality === 'balanced' ? 1_300_000 : 650_000;
  return { width, height, bitrate };
}

async function captureFrameSnapshotNative(
  file: File,
  timeSec: number,
  quality: MediaQuality,
  signal?: AbortSignal,
  onProgress?: (update: MediaProgressUpdate) => void
): Promise<MediaConvertResult> {
  throwIfAborted(signal);
  onProgress?.({ percent: 15, stage: 'Opening video frame...', engine: 'native' });

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(createAbortError());
      signal?.addEventListener('abort', onAbort, { once: true });
      video.onloadedmetadata = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      video.onerror = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('Could not decode this video in the browser.'));
      };
      video.src = objectUrl;
    });

    throwIfAborted(signal);
    const safeDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const seekTo = safeDur > 0 ? Math.max(0, Math.min(timeSec, Math.max(0, safeDur - 0.05))) : 0;

    onProgress?.({ percent: 50, stage: 'Seeking to selected moment...', engine: 'native' });

    if (Math.abs(video.currentTime - seekTo) > 0.02) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(createAbortError());
        signal?.addEventListener('abort', onAbort, { once: true });
        video.onseeked = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        video.onerror = () => {
          signal?.removeEventListener('abort', onAbort);
          reject(new Error('Could not seek to the selected frame.'));
        };
        video.currentTime = seekTo;
      });
    }

    throwIfAborted(signal);
    const maxW = quality === 'high' ? 1920 : quality === 'balanced' ? 1280 : 854;
    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const scale = srcW > maxW ? maxW / srcW : 1;
    const outW = Math.max(2, Math.round(srcW * scale));
    const outH = Math.max(2, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is unavailable on this device.');
    ctx.drawImage(video, 0, 0, outW, outH);

    onProgress?.({ percent: 85, stage: 'Encoding PNG snapshot...', engine: 'native' });

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to create PNG image from frame.'));
      }, 'image/png');
    });

    onProgress?.({ percent: 100, stage: 'Ready', engine: 'native' });
    return {
      blob,
      filename: buildOutputFilename(file.name, 'snapshot', 'png'),
      mimeType: 'image/png',
      ext: 'png',
      engine: 'native',
      beforeBytes: file.size,
      afterBytes: blob.size,
      durationSec: 0,
      width: outW,
      height: outH,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

async function processVideoNativeCanvas(
  file: File,
  mode: 'trim' | 'compress',
  quality: MediaQuality,
  range: { startSec: number; endSec: number; durationSec: number },
  signal?: AbortSignal,
  onProgress?: (update: MediaProgressUpdate) => void
): Promise<MediaConvertResult> {
  const recConfig = getPreferredRecorderMime();
  if (!recConfig) {
    throw new Error('NATIVE_UNSUPPORTED');
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  video.muted = true; // needed for autoplay; audio routed via Web Audio if available

  let audioCtx: AudioContext | null = null;
  let recorder: MediaRecorder | null = null;
  let rafId: number | null = null;

  try {
    throwIfAborted(signal);
    onProgress?.({ percent: 5, stage: 'Preparing fast browser engine...', engine: 'native' });

    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(createAbortError());
      signal?.addEventListener('abort', onAbort, { once: true });
      video.onloadedmetadata = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      video.onerror = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('NATIVE_UNSUPPORTED'));
      };
      video.src = objectUrl;
    });

    const totalDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : range.durationSec;
    const clamped =
      mode === 'compress'
        ? clampTimeRange(0, totalDur, totalDur)
        : clampTimeRange(range.startSec, range.endSec, totalDur);

    if (clamped.durationSec <= 0 || video.videoWidth <= 0) {
      throw new Error('NATIVE_UNSUPPORTED');
    }

    const bounds = resolveTargetVideoBounds(video.videoWidth, video.videoHeight, quality, mode === 'compress');
    const canvas = document.createElement('canvas');
    canvas.width = bounds.width;
    canvas.height = bounds.height;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') {
      throw new Error('NATIVE_UNSUPPORTED');
    }

    const stream = canvas.captureStream(quality === 'fast' ? 24 : 30);

    // Try attaching original audio track through Web Audio API (no CORS issues for blob URLs)
    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxCtor) {
        audioCtx = new AudioCtxCtor();
        const srcNode = audioCtx.createMediaElementSource(video);
        const destNode = audioCtx.createMediaStreamDestination();
        srcNode.connect(destNode);
        for (const t of destNode.stream.getAudioTracks()) {
          stream.addTrack(t);
        }
        video.muted = false;
      }
    } catch {
      video.muted = true;
    }

    const chunks: BlobPart[] = [];
    recorder = new MediaRecorder(stream, {
      mimeType: recConfig.mimeType,
      videoBitsPerSecond: bounds.bitrate,
      audioBitsPerSecond: quality === 'fast' ? 64_000 : 128_000,
    });

    const recordingDone = new Promise<Blob>((resolve, reject) => {
      if (!recorder) return reject(new Error('Recorder failed to initialize.'));
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onerror = () => reject(new Error('NATIVE_UNSUPPORTED'));
      recorder.onstop = () => {
        const mime = recConfig.container === 'mp4' ? 'video/mp4' : 'video/webm';
        resolve(new Blob(chunks, { type: mime }));
      };
    });

    if (clamped.startSec > 0.05) {
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
        video.currentTime = clamped.startSec;
      });
    }

    throwIfAborted(signal);
    const drawFrame = () => {
      ctx.drawImage(video, 0, 0, bounds.width, bounds.height);
      const elapsed = Math.max(0, video.currentTime - clamped.startSec);
      const pct = Math.min(97, Math.max(8, Math.round((elapsed / clamped.durationSec) * 90) + 8));
      onProgress?.({
        percent: pct,
        stage: mode === 'trim' ? 'Trimming clip on device...' : 'Compressing video on device...',
        engine: 'native',
      });
      if (video.currentTime >= clamped.endSec || video.ended || signal?.aborted) {
        video.pause();
        if (recorder && recorder.state !== 'inactive') {
          recorder.stop();
        }
        return;
      }
      rafId = requestAnimationFrame(drawFrame);
    };

    const onAbort = () => {
      video.pause();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      recorder.start(250);
      await video.play();
      rafId = requestAnimationFrame(drawFrame);
      const blob = await recordingDone;
      throwIfAborted(signal);
      if (blob.size === 0) throw new Error('NATIVE_UNSUPPORTED');

      const outMeta = getOutputMimeAndExt(mode, 'mp3', recConfig.container);
      onProgress?.({ percent: 100, stage: 'Ready', engine: 'native' });
      return {
        blob,
        filename: buildOutputFilename(file.name, mode, outMeta.ext),
        mimeType: outMeta.mimeType,
        ext: outMeta.ext,
        engine: 'native',
        beforeBytes: file.size,
        afterBytes: blob.size,
        durationSec: clamped.durationSec,
        width: bounds.width,
        height: bounds.height,
      };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  } finally {
    if (rafId !== null) cancelAnimationFrame(rafId);
    try {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    } catch {
      // ignore
    }
    video.pause();
    video.removeAttribute('src');
    video.load();
    try {
      await audioCtx?.close();
    } catch {
      // ignore
    }
    URL.revokeObjectURL(objectUrl);
  }
}

type FFmpegInstance = import('@ffmpeg/ffmpeg').FFmpeg;

let singletonFfmpeg: FFmpegInstance | null = null;
let loadedCoreBlobUrls: string[] = [];

function revokeCoreBlobUrls(): void {
  for (const u of loadedCoreBlobUrls) {
    try {
      URL.revokeObjectURL(u);
    } catch {
      // ignore
    }
  }
  loadedCoreBlobUrls = [];
}

async function fetchWithStallWatchdog(
  url: string,
  mimeType: string,
  stallTimeoutMs: number,
  signal: AbortSignal | undefined,
  onDownloadProgress: (percent: number) => void
): Promise<string> {
  const localController = new AbortController();
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  let stalled = false;

  const resetWatchdog = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      localController.abort();
    }, stallTimeoutMs);
  };

  const forwardAbort = () => localController.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });

  resetWatchdog();
  try {
    const res = await fetch(url, { signal: localController.signal });
    if (!res.ok) {
      throw new Error(`Engine download failed (HTTP ${res.status}).`);
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    const reader = res.body?.getReader();
    if (!reader) {
      const buf = await res.arrayBuffer();
      const blob = new Blob([buf], { type: mimeType });
      return URL.createObjectURL(blob);
    }

    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      resetWatchdog();
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (contentLength > 0) {
          onDownloadProgress(Math.min(99, Math.round((received / contentLength) * 100)));
        }
      }
    }

    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const blob = new Blob([merged], { type: mimeType });
    return URL.createObjectURL(blob);
  } catch (err) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (stalled) {
      throw new Error(
        'Media engine download stalled for 45 seconds (flaky connection). Please check your internet and tap Retry.'
      );
    }
    throw err;
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

async function ensureSingleThreadFfmpeg(
  signal: AbortSignal | undefined,
  onProgress?: (update: MediaProgressUpdate) => void
): Promise<FFmpegInstance> {
  if (singletonFfmpeg && singletonFfmpeg.loaded) {
    return singletonFfmpeg;
  }

  if (typeof navigator !== 'undefined' && 'onLine' in navigator && !navigator.onLine) {
    throw new Error('You appear to be offline. Connect to Wi-Fi or mobile data to load the media engine.');
  }

  onProgress?.({ percent: 4, stage: 'Loading local media engine...', engine: 'ffmpeg' });

  const { FFmpeg } = await import('@ffmpeg/ffmpeg');
  throwIfAborted(signal);

  const ffmpeg = new FFmpeg();
  let lastError: unknown = null;

  for (const base of FFMPEG_CORE_BASES) {
    try {
      const coreURL = await fetchWithStallWatchdog(
        `${base}/ffmpeg-core.js`,
        'text/javascript',
        FFMPEG_STALL_TIMEOUT_MS,
        signal,
        (pct) => {
          onProgress?.({
            percent: Math.min(10, Math.round(pct * 0.08) + 2),
            stage: 'Loading media engine script...',
            engine: 'ffmpeg',
          });
        }
      );

      const wasmURL = await fetchWithStallWatchdog(
        `${base}/ffmpeg-core.wasm`,
        'application/wasm',
        FFMPEG_STALL_TIMEOUT_MS,
        signal,
        (pct) => {
          onProgress?.({
            percent: Math.min(28, Math.round(pct * 0.18) + 10),
            stage: `Downloading WASM engine (${pct}%)...`,
            engine: 'ffmpeg',
          });
        }
      );

      loadedCoreBlobUrls.push(coreURL, wasmURL);
      throwIfAborted(signal);

      await ffmpeg.load({ coreURL, wasmURL }, { signal });
      singletonFfmpeg = ffmpeg;
      return ffmpeg;
    } catch (err) {
      revokeCoreBlobUrls();
      if (signal?.aborted) {
        throw createAbortError();
      }
      lastError = err;
    }
  }

  const msg = lastError instanceof Error ? lastError.message : 'Unable to download media engine.';
  throw new Error(
    msg.includes('stalled')
      ? msg
      : 'Could not load the single-threaded FFmpeg engine on this connection. Please retry on Wi-Fi or stronger 4G.'
  );
}

export function terminateMediaEngine(): void {
  if (singletonFfmpeg) {
    try {
      singletonFfmpeg.terminate();
    } catch {
      // ignore
    }
    singletonFfmpeg = null;
  }
  revokeCoreBlobUrls();
}

async function processWithFfmpeg(
  opts: MediaConvertOptions,
  clamped: { startSec: number; endSec: number; durationSec: number }
): Promise<MediaConvertResult> {
  const { file, mode, quality, audioFormat = 'mp3', signal, onProgress } = opts;
  const ffmpeg = await ensureSingleThreadFfmpeg(signal, onProgress);

  const safeIn = sanitizeMediaFilename(file.name, 'mp4');
  const jobTag = `${Date.now().toString(36)}`;
  const inDot = safeIn.lastIndexOf('.');
  const inExt = inDot > 0 ? safeIn.slice(inDot + 1) : 'mp4';
  const inputName = `in_${jobTag}.${inExt}`;
  const outMeta = getOutputMimeAndExt(mode, audioFormat, 'mp4');
  const outputName = `out_${jobTag}.${outMeta.ext}`;
  const paletteName = `pal_${jobTag}.png`;

  const progressListener = ({ progress }: { progress: number }) => {
    const safePct = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
    onProgress?.({
      percent: Math.min(98, Math.max(30, Math.round(30 + safePct * 68))),
      stage: 'Processing locally with FFmpeg...',
      engine: 'ffmpeg',
    });
  };

  ffmpeg.on('progress', progressListener);

  const cleanupFiles = async () => {
    for (const fname of [inputName, outputName, paletteName]) {
      try {
        await ffmpeg.deleteFile(fname);
      } catch {
        // file may not exist
      }
    }
  };

  try {
    throwIfAborted(signal);
    onProgress?.({ percent: 30, stage: 'Reading local file into memory...', engine: 'ffmpeg' });
    const bytes = new Uint8Array(await file.arrayBuffer());
    await ffmpeg.writeFile(inputName, bytes, { signal });

    let args: string[] = [];
    if (mode === 'to_audio') {
      if (audioFormat === 'wav') {
        args = ['-i', inputName, '-vn', '-ar', quality === 'fast' ? '22050' : '44100', '-ac', '2', outputName];
      } else {
        const bitrate = quality === 'high' ? '192k' : quality === 'balanced' ? '128k' : '96k';
        args = ['-i', inputName, '-vn', '-c:a', 'libmp3lame', '-b:a', bitrate, outputName];
      }
    } else if (mode === 'to_gif') {
      const fps = quality === 'high' ? 12 : quality === 'balanced' ? 10 : 7;
      const width = quality === 'high' ? 480 : quality === 'balanced' ? 360 : 280;
      const gifDur = Math.min(15, Math.max(0.5, clamped.durationSec || 5));
      const filter = `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`;
      args = [
        '-ss',
        String(clamped.startSec),
        '-t',
        String(gifDur),
        '-i',
        inputName,
        '-vf',
        filter,
        '-loop',
        '0',
        outputName,
      ];
    } else if (mode === 'trim') {
      const trimDur = Math.max(0.25, clamped.durationSec);
      const crf = quality === 'high' ? '21' : quality === 'balanced' ? '26' : '31';
      args = [
        '-ss',
        String(clamped.startSec),
        '-i',
        inputName,
        '-t',
        String(trimDur),
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        crf,
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        outputName,
      ];
    } else if (mode === 'compress') {
      const width = quality === 'high' ? 1280 : quality === 'balanced' ? 854 : 640;
      const crf = quality === 'high' ? '24' : quality === 'balanced' ? '29' : '34';
      const audioBr = quality === 'high' ? '128k' : quality === 'balanced' ? '96k' : '64k';
      args = [
        '-i',
        inputName,
        '-vf',
        `scale='min(${width},iw)':-2`,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        crf,
        '-c:a',
        'aac',
        '-b:a',
        audioBr,
        '-movflags',
        '+faststart',
        outputName,
      ];
    } else {
      args = ['-ss', String(opts.frameTimeSec ?? clamped.startSec), '-i', inputName, '-frames:v', '1', outputName];
    }

    throwIfAborted(signal);
    const exitCode = await ffmpeg.exec(args, -1, { signal });
    if (exitCode !== 0) {
      throw new Error('Could not convert this file with the selected format. Try a different quality preset or mode.');
    }

    const outData = await ffmpeg.readFile(outputName, 'binary', { signal });
    if (!(outData instanceof Uint8Array) || outData.byteLength === 0) {
      throw new Error('Output file was empty. Please try a different mode or smaller clip.');
    }

    const safeCopy = new Uint8Array(outData.byteLength);
    safeCopy.set(outData);
    const blob = new Blob([safeCopy], { type: outMeta.mimeType });
    onProgress?.({ percent: 100, stage: 'Ready', engine: 'ffmpeg' });

    return {
      blob,
      filename: buildOutputFilename(file.name, mode, outMeta.ext),
      mimeType: outMeta.mimeType,
      ext: outMeta.ext,
      engine: 'ffmpeg',
      beforeBytes: file.size,
      afterBytes: blob.size,
      durationSec: mode === 'snapshot' ? 0 : clamped.durationSec,
    };
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      terminateMediaEngine();
      throw createAbortError();
    }
    throw err;
  } finally {
    ffmpeg.off('progress', progressListener);
    await cleanupFiles();
  }
}

export async function convertLocalMedia(opts: MediaConvertOptions): Promise<MediaConvertResult> {
  const isMobile = opts.isMobile ?? isMobileDevice();
  const guard = evaluateMobileRamGuard(opts.file.size, isMobile);
  if (!guard.allowed) {
    throw new Error(guard.reason || 'File exceeds safe memory limit for local conversion.');
  }

  const dur = opts.durationSec ?? 0;
  const clamped = clampTimeRange(opts.startSec ?? 0, opts.endSec ?? (dur || 5), dur || 5);

  if (opts.mode === 'snapshot') {
    try {
      return await captureFrameSnapshotNative(
        opts.file,
        opts.frameTimeSec ?? clamped.startSec,
        opts.quality,
        opts.signal,
        opts.onProgress
      );
    } catch (err) {
      if (opts.signal?.aborted) throw createAbortError();
      return await processWithFfmpeg(opts, clamped);
    }
  }

  // Primary fast path for trim & compress: native browser Canvas 2D + MediaRecorder (WebCodecs-aware)
  if ((opts.mode === 'trim' || opts.mode === 'compress') && opts.file.type.startsWith('video/')) {
    try {
      return await processVideoNativeCanvas(
        opts.file,
        opts.mode,
        opts.quality,
        clamped,
        opts.signal,
        opts.onProgress
      );
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw createAbortError();
      }
      // Fall through cleanly to single-threaded FFmpeg engine
    }
  }

  return await processWithFfmpeg(opts, clamped);
}
