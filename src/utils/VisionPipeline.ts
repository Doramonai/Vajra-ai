/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Unified Vision Streaming Architecture for Mitra Live
 * ----------------------------------------------------
 * Shared visual processing, capability detection, error classification,
 * frame deduplication, backpressure gating, and bounded transport recovery
 * for both Real-Time Screen Sharing and Real-Time Camera Vision.
 */

import { authenticatedFetch } from '../lib/firebase';
import { apiUrl } from '../lib/apiBase';

export type VisionSourceType = 'none' | 'camera' | 'screen';

export type VisionErrorCode =
  | 'PERMISSION_DENIED'
  | 'DEVICE_NOT_FOUND'
  | 'DEVICE_IN_USE'
  | 'OVERCONSTRAINED'
  | 'UNSUPPORTED_BROWSER'
  | 'SECURITY_ERROR'
  | 'USER_CANCELLED'
  | 'STREAM_INTERRUPTED'
  | 'NETWORK_ERROR'
  | 'UNKNOWN';

export interface ClassifiedVisionError {
  code: VisionErrorCode;
  message: string;
  recoverable: boolean;
}

export interface VisionCapabilities {
  isSecureContext: boolean;
  isMobile: boolean;
  isAndroid: boolean;
  hasCameraApi: boolean;
  hasScreenCaptureApi: boolean;
  hasPermissionsApi: boolean;
  screenCaptureUnsupportedReason?: string;
  cameraUnsupportedReason?: string;
}

export interface ProcessedFrame {
  base64Jpeg: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  approxBytes: number;
  capturedAt: number;
  lumaSignature?: Uint8ClampedArray;
  diffScore: number;
}

export interface FrameTransportStats {
  framesCaptured: number;
  framesTransmitted: number;
  framesSkippedDuplicate: number;
  framesDroppedBackpressure: number;
  lastFrameBytes: number;
  lastFrameDimensions: string;
  lastTransmittedAt: number | null;
}

export interface VisionAnalysisResult {
  status: 'success' | 'error';
  model: string;
  summary: string;
  detectedElements: Array<{
    id: string;
    label: string;
    category: 'ui' | 'code' | 'object' | 'text' | 'document' | 'hardware' | 'person';
    confidence: number;
    box2d: [number, number, number, number];
    detail?: string;
  }>;
  ocrText: string;
  insights: string[];
  voiceResponse: string;
  focusPoint?: { x: number; y: number };
  latencyMs: number;
  streamType: 'camera' | 'screen';
  timestamp: string;
  error?: string;
}

export const MAX_WS_BUFFERED_BYTES = 512 * 1024; // 512 KiB backpressure ceiling
export const DEFAULT_LIVE_VISION_FPS = 1.0; // Gemini Live API <= 1 FPS rule
export const MIN_FRAME_DIFF_THRESHOLD = 0.015; // ~1.5% pixel change threshold
export const STATIC_FRAME_HEARTBEAT_MS = 5000; // Re-send static frame every 5s max

/**
 * Detect actual browser capabilities without faking unsupported mobile APIs.
 */
export function detectVisionCapabilities(env?: {
  userAgent?: string;
  isSecureContext?: boolean;
  hasMediaDevices?: boolean;
  hasGetUserMedia?: boolean;
  hasGetDisplayMedia?: boolean;
  hasPermissions?: boolean;
}): VisionCapabilities {
  const ua =
    env?.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  const isAndroid = /Android/i.test(ua);
  const isMobile = isAndroid || /iPhone|iPad|iPod|Mobile/i.test(ua);

  const isSecureContext =
    env?.isSecureContext ??
    (typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true);

  const hasMediaDevices =
    env?.hasMediaDevices ??
    (typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices));

  const hasGetUserMedia =
    env?.hasGetUserMedia ??
    (hasMediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');

  const hasGetDisplayMedia =
    env?.hasGetDisplayMedia ??
    (hasMediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  const hasPermissionsApi =
    env?.hasPermissions ??
    (typeof navigator !== 'undefined' &&
      Boolean(navigator.permissions) &&
      typeof navigator.permissions.query === 'function');

  let cameraUnsupportedReason: string | undefined;
  if (!isSecureContext) {
    cameraUnsupportedReason = 'कैमरा एक्सेस के लिए सुरक्षित HTTPS कनेक्शन आवश्यक है।';
  } else if (!hasGetUserMedia) {
    cameraUnsupportedReason = 'यह ब्राउज़र कैमरा कैप्चर API (getUserMedia) का समर्थन नहीं करता।';
  }

  let screenCaptureUnsupportedReason: string | undefined;
  if (!isSecureContext) {
    screenCaptureUnsupportedReason = 'स्क्रीन शेयरिंग के लिए सुरक्षित HTTPS कनेक्शन आवश्यक है।';
  } else if (!hasGetDisplayMedia) {
    if (isAndroid) {
      screenCaptureUnsupportedReason =
        'Android Chrome / मोबाइल ब्राउज़र वेब स्क्रीन कैप्चर API (getDisplayMedia) को सपोर्ट नहीं करता। आप Live Camera Vision का उपयोग कर सकते हैं।';
    } else if (isMobile) {
      screenCaptureUnsupportedReason =
        'यह मोबाइल ब्राउज़र स्क्रीन शेयरिंग API (getDisplayMedia) सपोर्ट नहीं करता। कृपया Live Camera Vision या डेस्कटॉप Chrome/Edge का उपयोग करें।';
    } else {
      screenCaptureUnsupportedReason =
        'यह ब्राउज़र स्क्रीन शेयरिंग API (getDisplayMedia) का समर्थन नहीं करता।';
    }
  }

  return {
    isSecureContext,
    isMobile,
    isAndroid,
    hasCameraApi: isSecureContext && hasGetUserMedia,
    hasScreenCaptureApi: isSecureContext && hasGetDisplayMedia,
    hasPermissionsApi,
    cameraUnsupportedReason,
    screenCaptureUnsupportedReason,
  };
}

/**
 * Safely query camera permission state via Permissions API where supported.
 */
export async function queryCameraPermissionState(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unknown';
  }
  try {
    const status = await navigator.permissions.query({ name: 'camera' as PermissionName });
    return status.state;
  } catch {
    return 'unknown';
  }
}

/**
 * Map browser DOMException / MediaStream errors into accurate user-facing messages.
 */
export function classifyMediaError(
  err: unknown,
  source: 'camera' | 'screen'
): ClassifiedVisionError {
  const e = err as { name?: string; message?: string } | undefined;
  const name = e?.name || '';
  const msg = (e?.message || '').toLowerCase();

  if (name === 'AbortError' || (source === 'screen' && msg.includes('cancel'))) {
    return {
      code: 'USER_CANCELLED',
      message:
        source === 'screen'
          ? 'स्क्रीन शेयर चयन रद्द कर दिया गया।'
          : 'कैमरा प्रारंभ रद्द किया गया।',
      recoverable: true,
    };
  }

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    msg.includes('permission denied') ||
    msg.includes('permission dismissed')
  ) {
    return {
      code: 'PERMISSION_DENIED',
      message:
        source === 'screen'
          ? 'स्क्रीन शेयरिंग की अनुमति नहीं दी गई। कृपया ब्राउज़र प्रॉम्प्ट में स्क्रीन/विंडो चुनकर अनुमति दें।'
          : 'कैमरा अनुमति अस्वीकृत है। कृपया ब्राउज़र साइट सेटिंग्स में कैमरा अनुमति (Allow) सक्षम करें।',
      recoverable: true,
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || msg.includes('requested device not found')) {
    return {
      code: 'DEVICE_NOT_FOUND',
      message:
        source === 'screen'
          ? 'शेयर करने के लिए कोई स्क्रीन या विंडो उपलब्ध नहीं मिली।'
          : 'इस डिवाइस पर कोई कैमरा उपलब्ध या कनेक्टेड नहीं मिला।',
      recoverable: false,
    };
  }

  if (
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    msg.includes('could not start video source') ||
    msg.includes('device in use')
  ) {
    return {
      code: 'DEVICE_IN_USE',
      message:
        source === 'screen'
          ? 'स्क्रीन कैप्चर शुरू नहीं हो सका — संभवतः सिस्टम या OS रिकॉर्डिंग अनुमति ब्लॉक है।'
          : 'कैमरा किसी अन्य ऐप या टैब द्वारा उपयोग किया जा रहा है। कृपया अन्य ऐप बंद करके पुनः प्रयास करें।',
      recoverable: true,
    };
  }

  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      code: 'OVERCONSTRAINED',
      message: 'अनुरोधित कैमरा रिज़ॉल्यूशन या लेंस उपलब्ध नहीं है। मानक सेटिंग्स से पुनः प्रयास करें।',
      recoverable: true,
    };
  }

  if (name === 'SecurityError') {
    return {
      code: 'SECURITY_ERROR',
      message: 'सुरक्षा नीति या गैर-HTTPS संदर्भ के कारण मीडिया एक्सेस अवरुद्ध है।',
      recoverable: false,
    };
  }

  if (name === 'NotSupportedError' || name === 'TypeError') {
    return {
      code: 'UNSUPPORTED_BROWSER',
      message:
        source === 'screen'
          ? 'यह ब्राउज़र स्क्रीन शेयरिंग API को सपोर्ट नहीं करता।'
          : 'यह ब्राउज़र कैमरा स्ट्रीमिंग को सपोर्ट नहीं करता।',
      recoverable: false,
    };
  }

  return {
    code: 'UNKNOWN',
    message:
      e?.message ||
      (source === 'screen'
        ? 'स्क्रीन शेयर शुरू करने में अप्रत्याशित त्रुटि हुई।'
        : 'कैमरा शुरू करने में अप्रत्याशित त्रुटि हुई।'),
    recoverable: true,
  };
}

/**
 * Calculate proportional resized dimensions preserving aspect ratio.
 */
export function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number
): { width: number; height: number } {
  if (srcWidth <= 0 || srcHeight <= 0) {
    return { width: 0, height: 0 };
  }
  if (srcWidth <= maxDimension && srcHeight <= maxDimension) {
    return { width: Math.round(srcWidth), height: Math.round(srcHeight) };
  }
  if (srcWidth >= srcHeight) {
    const width = maxDimension;
    const height = Math.max(1, Math.round((srcHeight / srcWidth) * maxDimension));
    return { width, height };
  }
  const height = maxDimension;
  const width = Math.max(1, Math.round((srcWidth / srcHeight) * maxDimension));
  return { width, height };
}

/**
 * Compute lightweight 16x16 luma grid signature from RGBA pixel buffer for deduplication.
 */
export function extractLumaSignature(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  gridSize = 16
): Uint8ClampedArray {
  const sig = new Uint8ClampedArray(gridSize * gridSize);
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return sig;
  }

  for (let gy = 0; gy < gridSize; gy++) {
    const sy = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / gridSize));
    for (let gx = 0; gx < gridSize; gx++) {
      const sx = Math.min(width - 1, Math.floor(((gx + 0.5) * width) / gridSize));
      const idx = (sy * width + sx) * 4;
      // Standard Rec.601 luma
      const y = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      sig[gy * gridSize + gx] = Math.round(y);
    }
  }
  return sig;
}

/**
 * Compute normalized mean absolute pixel difference [0..1] between two luma signatures.
 */
export function computeFrameDifference(
  prevSig: Uint8ClampedArray | null | undefined,
  currSig: Uint8ClampedArray
): number {
  if (!prevSig || prevSig.length !== currSig.length || currSig.length === 0) {
    return 1;
  }
  let diffSum = 0;
  for (let i = 0; i < currSig.length; i++) {
    diffSum += Math.abs(currSig[i] - prevSig[i]);
  }
  return diffSum / (currSig.length * 255);
}

/**
 * Capture and compress a video frame into a bounded JPEG payload with luma signature.
 */
export function captureAndProcessVideoFrame(
  videoEl: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  options: {
    maxDimension?: number;
    quality?: number;
    mirrorHorizontal?: boolean;
    prevSignature?: Uint8ClampedArray | null;
  } = {}
): ProcessedFrame | null {
  if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
    return null;
  }

  const maxDimension = options.maxDimension ?? 768;
  const quality = Math.min(0.92, Math.max(0.4, options.quality ?? 0.78));
  const { width, height } = computeScaledDimensions(
    videoEl.videoWidth,
    videoEl.videoHeight,
    maxDimension
  );
  if (width === 0 || height === 0) return null;

  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.save();
  if (options.mirrorHorizontal) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(videoEl, 0, 0, width, height);
  ctx.restore();

  let lumaSignature: Uint8ClampedArray | undefined;
  let diffScore = 1;
  try {
    const imgData = ctx.getImageData(0, 0, width, height);
    lumaSignature = extractLumaSignature(imgData.data, width, height, 16);
    diffScore = computeFrameDifference(options.prevSignature, lumaSignature);
  } catch {
    diffScore = 1;
  }

  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  let commaIdx = dataUrl.indexOf(',');
  let base64Jpeg = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
  if (!base64Jpeg) return null;

  // Keep each realtime video frame compact (< ~350KB) so Gemini Live never drops oversized chunks
  if (base64Jpeg.length > 450_000 && quality > 0.45) {
    const tighterQuality = Math.max(0.45, quality - 0.2);
    const retryUrl = canvas.toDataURL('image/jpeg', tighterQuality);
    const retryComma = retryUrl.indexOf(',');
    const retryB64 = retryComma >= 0 ? retryUrl.slice(retryComma + 1) : '';
    if (retryB64 && retryB64.length < base64Jpeg.length) {
      dataUrl = retryUrl;
      commaIdx = retryComma;
      base64Jpeg = retryB64;
    }
  }

  const padding = base64Jpeg.endsWith('==') ? 2 : base64Jpeg.endsWith('=') ? 1 : 0;
  const approxBytes = Math.max(0, Math.floor((base64Jpeg.length * 3) / 4) - padding);

  return {
    base64Jpeg,
    mimeType: 'image/jpeg',
    width,
    height,
    approxBytes,
    capturedAt: Date.now(),
    lumaSignature,
    diffScore,
  };
}

/**
 * VisionFrameTransport
 * --------------------
 * Manages rate control, duplicate frame suppression, WebSocket backpressure gating,
 * and bounded HTTP vision request cancellation & retries.
 */
export class VisionFrameTransport {
  private lastSignature: Uint8ClampedArray | null = null;
  private lastSentAt = 0;
  private inFlightAnalysisAbort: AbortController | null = null;
  private stats: FrameTransportStats = {
    framesCaptured: 0,
    framesTransmitted: 0,
    framesSkippedDuplicate: 0,
    framesDroppedBackpressure: 0,
    lastFrameBytes: 0,
    lastFrameDimensions: '0x0',
    lastTransmittedAt: null,
  };

  private config: {
    minIntervalMs?: number;
    diffThreshold?: number;
    heartbeatMs?: number;
    maxBufferedBytes?: number;
  };

  constructor(
    config: {
      minIntervalMs?: number;
      diffThreshold?: number;
      heartbeatMs?: number;
      maxBufferedBytes?: number;
    } = {}
  ) {
    this.config = config;
  }

  public getStats(): FrameTransportStats {
    return { ...this.stats };
  }

  public resetFrameCadence(): void {
    this.lastSignature = null;
    this.lastSentAt = 0;
  }

  public reset(): void {
    this.cancelInFlightAnalysis();
    this.lastSignature = null;
    this.lastSentAt = 0;
    this.stats = {
      framesCaptured: 0,
      framesTransmitted: 0,
      framesSkippedDuplicate: 0,
      framesDroppedBackpressure: 0,
      lastFrameBytes: 0,
      lastFrameDimensions: '0x0',
      lastTransmittedAt: null,
    };
  }

  public cancelInFlightAnalysis(): void {
    if (this.inFlightAnalysisAbort) {
      this.inFlightAnalysisAbort.abort();
      this.inFlightAnalysisAbort = null;
    }
  }

  public getLastSignature(): Uint8ClampedArray | null {
    return this.lastSignature;
  }

  /**
   * Decide whether a captured frame should be transmitted over WebSocket,
   * applying rate-limiting, deduplication, and WebSocket backpressure checks.
   */
  public tryDispatchWsFrame(
    frame: ProcessedFrame,
    wsReady: boolean,
    wsBufferedAmount: number,
    sendFn: (base64Jpeg: string) => void
  ): { sent: boolean; reason: 'sent' | 'ws_not_ready' | 'rate_limited' | 'backpressure' | 'duplicate' } {
    this.stats.framesCaptured += 1;
    this.stats.lastFrameBytes = frame.approxBytes;
    this.stats.lastFrameDimensions = `${frame.width}x${frame.height}`;

    if (!wsReady) {
      return { sent: false, reason: 'ws_not_ready' };
    }

    const minIntervalMs = this.config.minIntervalMs ?? 950;
    const now = frame.capturedAt || Date.now();
    if (this.lastSentAt > 0 && now - this.lastSentAt < minIntervalMs) {
      return { sent: false, reason: 'rate_limited' };
    }

    const maxBuffered = this.config.maxBufferedBytes ?? MAX_WS_BUFFERED_BYTES;
    if (wsBufferedAmount > maxBuffered) {
      this.stats.framesDroppedBackpressure += 1;
      return { sent: false, reason: 'backpressure' };
    }

    const diffThreshold = this.config.diffThreshold ?? MIN_FRAME_DIFF_THRESHOLD;
    const heartbeatMs = this.config.heartbeatMs ?? STATIC_FRAME_HEARTBEAT_MS;
    const sinceLast = now - this.lastSentAt;

    if (
      this.lastSentAt > 0 &&
      frame.diffScore < diffThreshold &&
      sinceLast < heartbeatMs
    ) {
      this.stats.framesSkippedDuplicate += 1;
      return { sent: false, reason: 'duplicate' };
    }

    sendFn(frame.base64Jpeg);
    this.lastSignature = frame.lumaSignature || null;
    this.lastSentAt = now;
    this.stats.framesTransmitted += 1;
    this.stats.lastTransmittedAt = now;

    return { sent: true, reason: 'sent' };
  }

  /**
   * Send a single frame to /api/live/vision-analyze with cancellation & bounded retry.
   * Cancels any previous in-flight analysis request so queue depth stays <= 1.
   */
  public async analyzeFrame(
    params: {
      base64Jpeg: string;
      mode: string;
      streamType: 'camera' | 'screen';
      prompt?: string;
      focusPoint?: { x: number; y: number };
      customGeminiKey?: string;
      maxRetries?: number;
      fetchImpl?: typeof fetch;
    }
  ): Promise<VisionAnalysisResult> {
    this.cancelInFlightAnalysis();
    const controller = new AbortController();
    this.inFlightAnalysisAbort = controller;

    const doFetch = params.fetchImpl ?? authenticatedFetch;
    const maxRetries = Math.min(2, Math.max(0, params.maxRetries ?? 1));
    let attempt = 0;
    let lastErr: Error | null = null;

    while (attempt <= maxRetries) {
      try {
        const res = await doFetch(apiUrl('/api/live/vision-analyze'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(params.customGeminiKey ? { 'x-gemini-api-key': params.customGeminiKey.trim() } : {}),
          },
          body: JSON.stringify({
            image: `data:image/jpeg;base64,${params.base64Jpeg}`,
            mode: params.mode,
            prompt: params.prompt,
            focusPoint: params.focusPoint,
            streamType: params.streamType,
            geminiApiKey: params.customGeminiKey || undefined,
          }),
          signal: controller.signal,
        });

        const data = (await res.json()) as VisionAnalysisResult;
        if (!res.ok || data.status === 'error') {
          const isTransient = res.status === 503 || res.status === 429 || res.status >= 500;
          if (isTransient && attempt < maxRetries) {
            attempt += 1;
            await new Promise((r) => setTimeout(r, 400 * attempt));
            continue;
          }
          throw new Error(data.error || `Vision API error (HTTP ${res.status})`);
        }

        if (this.inFlightAnalysisAbort === controller) {
          this.inFlightAnalysisAbort = null;
        }
        return data;
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          throw err;
        }
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxRetries) {
          attempt += 1;
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        break;
      }
    }

    if (this.inFlightAnalysisAbort === controller) {
      this.inFlightAnalysisAbort = null;
    }
    throw lastErr || new Error('Vision analysis failed');
  }
}

/**
 * Cleanly stop every track in a MediaStream and release references.
 */
export function stopMediaStreamSafely(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    for (const track of stream.getTracks()) {
      track.onended = null;
      track.onmute = null;
      track.onunmute = null;
      if (track.readyState !== 'ended') {
        track.stop();
      }
    }
  } catch {
    // ignore cleanup errors on already-disposed tracks
  }
}
