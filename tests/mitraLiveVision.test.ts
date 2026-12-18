import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectVisionCapabilities,
  classifyMediaError,
  computeScaledDimensions,
  extractLumaSignature,
  computeFrameDifference,
  VisionFrameTransport,
  stopMediaStreamSafely,
  MAX_WS_BUFFERED_BYTES,
  type ProcessedFrame,
} from '../src/utils/VisionPipeline.ts';
import {
  MAX_VIDEO_BASE64_CHARS,
  validateLiveWsClientMessage,
} from '../src/lib/liveWsProtocol.ts';

test('detectVisionCapabilities reports full support on desktop HTTPS Chrome/Edge and disables screen share honestly on Android Chrome without getDisplayMedia', () => {
  const desktopCaps = detectVisionCapabilities({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0',
    isSecureContext: true,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasGetDisplayMedia: true,
    hasPermissions: true,
  });
  assert.equal(desktopCaps.hasCameraApi, true);
  assert.equal(desktopCaps.hasScreenCaptureApi, true);
  assert.equal(desktopCaps.isAndroid, false);

  const androidCaps = detectVisionCapabilities({
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
    isSecureContext: true,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasGetDisplayMedia: false,
    hasPermissions: true,
  });
  assert.equal(androidCaps.isAndroid, true);
  assert.equal(androidCaps.isMobile, true);
  assert.equal(androidCaps.hasCameraApi, true);
  assert.equal(androidCaps.hasScreenCaptureApi, false);
  assert.ok(androidCaps.screenCaptureUnsupportedReason?.includes('Android Chrome'));

  const insecureCaps = detectVisionCapabilities({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0)',
    isSecureContext: false,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasGetDisplayMedia: true,
    hasPermissions: true,
  });
  assert.equal(insecureCaps.hasCameraApi, false);
  assert.equal(insecureCaps.hasScreenCaptureApi, false);
  assert.ok(insecureCaps.cameraUnsupportedReason?.includes('HTTPS'));
});

test('classifyMediaError accurately distinguishes permission denial, unavailable device, in-use camera, and user cancellation', () => {
  const camDenied = classifyMediaError({ name: 'NotAllowedError', message: 'Permission denied' }, 'camera');
  assert.equal(camDenied.code, 'PERMISSION_DENIED');
  assert.equal(camDenied.recoverable, true);

  const camMissing = classifyMediaError({ name: 'NotFoundError', message: 'Requested device not found' }, 'camera');
  assert.equal(camMissing.code, 'DEVICE_NOT_FOUND');
  assert.equal(camMissing.recoverable, false);

  const camInUse = classifyMediaError({ name: 'NotReadableError', message: 'Could not start video source' }, 'camera');
  assert.equal(camInUse.code, 'DEVICE_IN_USE');
  assert.equal(camInUse.recoverable, true);

  const screenCancelled = classifyMediaError({ name: 'AbortError', message: 'User cancelled' }, 'screen');
  assert.equal(screenCancelled.code, 'USER_CANCELLED');
  assert.equal(screenCancelled.recoverable, true);

  const screenUnsupported = classifyMediaError({ name: 'NotSupportedError' }, 'screen');
  assert.equal(screenUnsupported.code, 'UNSUPPORTED_BROWSER');
  assert.equal(screenUnsupported.recoverable, false);
});

test('computeScaledDimensions preserves aspect ratio while bounding largest edge', () => {
  assert.deepEqual(computeScaledDimensions(1920, 1080, 768), { width: 768, height: 432 });
  assert.deepEqual(computeScaledDimensions(1080, 1920, 768), { width: 432, height: 768 });
  assert.deepEqual(computeScaledDimensions(640, 480, 1024), { width: 640, height: 480 });
  assert.deepEqual(computeScaledDimensions(0, 480, 768), { width: 0, height: 0 });
});

test('extractLumaSignature & computeFrameDifference detect identical vs changed frames', () => {
  const w = 32;
  const h = 32;
  const darkRgba = new Uint8ClampedArray(w * h * 4).fill(20);
  const brightRgba = new Uint8ClampedArray(w * h * 4).fill(220);

  const sigDark = extractLumaSignature(darkRgba, w, h, 16);
  const sigDarkCopy = extractLumaSignature(darkRgba, w, h, 16);
  const sigBright = extractLumaSignature(brightRgba, w, h, 16);

  assert.equal(sigDark.length, 256);
  assert.equal(computeFrameDifference(sigDark, sigDarkCopy), 0);
  const brightDiff = computeFrameDifference(sigDark, sigBright);
  assert.ok(brightDiff > 0.7, `Expected large frame diff, got ${brightDiff}`);
});

test('VisionFrameTransport enforces rate limits, duplicate suppression, heartbeat, backpressure, and WS interruption', () => {
  const transport = new VisionFrameTransport({
    minIntervalMs: 950,
    diffThreshold: 0.02,
    heartbeatMs: 5000,
  });

  const sentPayloads: string[] = [];
  const sigA = new Uint8ClampedArray(256).fill(50);
  const sigB = new Uint8ClampedArray(256).fill(200);

  const makeFrame = (capturedAt: number, sig: Uint8ClampedArray, prev?: Uint8ClampedArray | null): ProcessedFrame => ({
    base64Jpeg: '/9j/4AAQSkZJRg==',
    mimeType: 'image/jpeg',
    width: 768,
    height: 432,
    approxBytes: 12000,
    capturedAt,
    lumaSignature: sig,
    diffScore: computeFrameDifference(prev ?? transport.getLastSignature(), sig),
  });

  // 1. WS not ready -> does not transmit
  const wsOff = transport.tryDispatchWsFrame(makeFrame(1000, sigA), false, 0, (b) => sentPayloads.push(b));
  assert.equal(wsOff.sent, false);
  assert.equal(wsOff.reason, 'ws_not_ready');

  // 2. First live frame -> transmitted
  const first = transport.tryDispatchWsFrame(makeFrame(1000, sigA), true, 0, (b) => sentPayloads.push(b));
  assert.equal(first.sent, true);
  assert.equal(first.reason, 'sent');

  // 3. Too soon (<950ms) -> rate limited
  const tooFast = transport.tryDispatchWsFrame(makeFrame(1400, sigB), true, 0, (b) => sentPayloads.push(b));
  assert.equal(tooFast.sent, false);
  assert.equal(tooFast.reason, 'rate_limited');

  // 4. Backpressure exceeded -> dropped cleanly
  const backpressured = transport.tryDispatchWsFrame(
    makeFrame(2100, sigB),
    true,
    MAX_WS_BUFFERED_BYTES + 1024,
    (b) => sentPayloads.push(b)
  );
  assert.equal(backpressured.sent, false);
  assert.equal(backpressured.reason, 'backpressure');

  // 5. Identical static frame within heartbeat -> skipped duplicate
  const dup = transport.tryDispatchWsFrame(makeFrame(2500, sigA), true, 0, (b) => sentPayloads.push(b));
  assert.equal(dup.sent, false);
  assert.equal(dup.reason, 'duplicate');

  // 6. Static frame after 5s heartbeat -> re-sent to keep model synced
  const heartbeat = transport.tryDispatchWsFrame(makeFrame(6200, sigA), true, 0, (b) => sentPayloads.push(b));
  assert.equal(heartbeat.sent, true);
  assert.equal(heartbeat.reason, 'sent');

  // 7. Visual scene change after interval -> transmitted immediately
  const changed = transport.tryDispatchWsFrame(makeFrame(7300, sigB), true, 0, (b) => sentPayloads.push(b));
  assert.equal(changed.sent, true);
  assert.equal(sentPayloads.length, 3);

  const stats = transport.getStats();
  assert.equal(stats.framesTransmitted, 3);
  assert.equal(stats.framesSkippedDuplicate, 1);
  assert.equal(stats.framesDroppedBackpressure, 1);
});

test('VisionFrameTransport.analyzeFrame handles bounded retries on 503 and cancellation via AbortController', async () => {
  const transport = new VisionFrameTransport();
  let calls = 0;

  const mockFetchRetry: typeof fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ status: 'error', error: 'Service temporarily overloaded' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        status: 'success',
        model: 'gemini-4-hydrogen',
        summary: 'Code editor visible on screen',
        detectedElements: [],
        ocrText: 'const x = 1;',
        insights: ['Clean TypeScript code'],
        voiceResponse: 'स्क्रीन पर TypeScript कोड दिखाई दे रहा है।',
        latencyMs: 120,
        streamType: 'screen',
        timestamp: new Date().toISOString(),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const res = await transport.analyzeFrame({
    base64Jpeg: '/9j/4AAQSkZJRg==',
    mode: 'screen',
    streamType: 'screen',
    maxRetries: 1,
    fetchImpl: mockFetchRetry,
  });

  assert.equal(calls, 2);
  assert.equal(res.status, 'success');
  assert.equal(res.model, 'gemini-4-hydrogen');
  assert.equal(res.ocrText, 'const x = 1;');

  // Verify safe cancellation aborts in-flight fetch
  let aborted = false;
  const slowFetch: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        reject(err);
      });
    });

  const pendingPromise = transport.analyzeFrame({
    base64Jpeg: '/9j/4AAQSkZJRg==',
    mode: 'inspect',
    streamType: 'camera',
    fetchImpl: slowFetch,
  });
  transport.cancelInFlightAnalysis();

  await assert.rejects(pendingPromise, (err: any) => err?.name === 'AbortError');
  assert.equal(aborted, true);
});

test('validateLiveWsClientMessage validates video frames and rejects oversized or invalid payloads', () => {
  const validVideo = validateLiveWsClientMessage({
    type: 'video',
    mimeType: 'image/jpeg',
    data: '/9j/4AAQSkZJRg==',
  });
  assert.equal(validVideo.ok, true);
  if (validVideo.ok && validVideo.message.type === 'video') {
    assert.equal(validVideo.message.mimeType, 'image/jpeg');
    assert.ok(validVideo.message.approxBytes > 0);
  }

  const badVideo = validateLiveWsClientMessage({
    type: 'video',
    mimeType: 'image/jpeg',
    data: 'not!valid!base64',
  });
  assert.equal(badVideo.ok, false);

  const oversizedVideo = validateLiveWsClientMessage({
    type: 'video',
    mimeType: 'image/jpeg',
    data: 'A'.repeat(MAX_VIDEO_BASE64_CHARS + 10),
  });
  assert.equal(oversizedVideo.ok, false);

  const validMediaChunk = validateLiveWsClientMessage({
    realtimeInput: {
      mediaChunks: [
        {
          mimeType: 'image/jpeg',
          data: '/9j/4AAQSkZJRg==',
        },
      ],
    },
  });
  assert.equal(validMediaChunk.ok, true);
  if (validMediaChunk.ok && validMediaChunk.message.type === 'video') {
    assert.equal(validMediaChunk.message.mimeType, 'image/jpeg');
    assert.equal(validMediaChunk.message.data, '/9j/4AAQSkZJRg==');
    assert.ok(validMediaChunk.message.approxBytes > 0);
  }

  const emptyMediaChunk = validateLiveWsClientMessage({
    realtimeInput: {
      mediaChunks: [],
    },
  });
  assert.equal(emptyMediaChunk.ok, false);

  const badMediaChunk = validateLiveWsClientMessage({
    realtimeInput: {
      mediaChunks: [
        {
          mimeType: 'image/jpeg',
          data: 'not!valid!base64',
        },
      ],
    },
  });
  assert.equal(badMediaChunk.ok, false);

  const oversizedMediaChunk = validateLiveWsClientMessage({
    realtimeInput: {
      mediaChunks: [
        {
          mimeType: 'image/jpeg',
          data: 'A'.repeat(MAX_VIDEO_BASE64_CHARS + 10),
        },
      ],
    },
  });
  assert.equal(oversizedMediaChunk.ok, false);

  const validRealtimeVideo = validateLiveWsClientMessage({
    realtimeInput: {
      video: {
        mimeType: 'image/jpeg',
        data: '/9j/4AAQSkZJRg==',
      },
    },
  });
  assert.equal(validRealtimeVideo.ok, true);
  if (validRealtimeVideo.ok && validRealtimeVideo.message.type === 'video') {
    assert.equal(validRealtimeVideo.message.mimeType, 'image/jpeg');
    assert.equal(validRealtimeVideo.message.data, '/9j/4AAQSkZJRg==');
  }
});

test('VisionFrameTransport.resetFrameCadence forces immediate keyframe re-sync after reconnect', () => {
  const transport = new VisionFrameTransport({ minIntervalMs: 950, diffThreshold: 0.02, heartbeatMs: 5000 });
  const sig = new Uint8ClampedArray(256).fill(100);
  const frame: ProcessedFrame = {
    base64Jpeg: '/9j/4AAQSkZJRg==',
    mimeType: 'image/jpeg',
    width: 768,
    height: 432,
    approxBytes: 12000,
    capturedAt: 1000,
    lumaSignature: sig,
    diffScore: 1,
  };
  let count = 0;
  const first = transport.tryDispatchWsFrame(frame, true, 0, () => { count += 1; });
  assert.equal(first.sent, true);

  // Within rate limit -> skipped without reset
  const second = transport.tryDispatchWsFrame({ ...frame, capturedAt: 1100, diffScore: 0 }, true, 0, () => { count += 1; });
  assert.equal(second.sent, false);

  // After resetFrameCadence (e.g. WS reconnect / setupComplete) -> sent immediately even with identical frame
  transport.resetFrameCadence();
  const afterReset = transport.tryDispatchWsFrame({ ...frame, capturedAt: 1150, diffScore: 0 }, true, 0, () => { count += 1; });
  assert.equal(afterReset.sent, true);
  assert.equal(count, 2);
});

test('stopMediaStreamSafely stops all live tracks and clears event handlers', () => {
  let stopCount = 0;
  const fakeTrack: any = {
    readyState: 'live',
    onended: () => {},
    onmute: () => {},
    onunmute: () => {},
    stop: () => {
      stopCount += 1;
      fakeTrack.readyState = 'ended';
    },
  };
  const fakeStream: any = {
    getTracks: () => [fakeTrack],
  };

  stopMediaStreamSafely(fakeStream);
  assert.equal(stopCount, 1);
  assert.equal(fakeTrack.onended, null);
  assert.equal(fakeTrack.onmute, null);
  assert.equal(fakeTrack.onunmute, null);
});
