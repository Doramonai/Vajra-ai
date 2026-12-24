import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLumaDiffScore,
  shouldSendProactiveVisionFrame,
  validateLiveWsClientMessage,
  PROACTIVE_VISION_COOLDOWN_MS,
  PROACTIVE_VISION_DIFF_THRESHOLD,
  PROACTIVE_VISION_BARGE_IN_PAUSE_MS,
  PROACTIVE_VISION_SERVER_MIN_COOLDOWN_MS,
} from '../src/lib/liveWsProtocol.ts';

describe('Proactive Live Vision frame-diff & cooldown gating', () => {
  it('computes accurate normalized luma diff scores between frame thumbnails', () => {
    const base = new Uint8Array([100, 100, 100, 100]);
    const same = new Uint8Array([100, 100, 100, 100]);
    const noisy = new Uint8Array([103, 98, 102, 99]);
    const changed = new Uint8Array([220, 200, 180, 210]);

    assert.equal(computeLumaDiffScore(base, same), 0);
    assert.ok(computeLumaDiffScore(base, noisy) < PROACTIVE_VISION_DIFF_THRESHOLD);
    assert.ok(computeLumaDiffScore(base, changed) > PROACTIVE_VISION_DIFF_THRESHOLD);
    assert.equal(computeLumaDiffScore(null, base), 1);
    assert.equal(computeLumaDiffScore(new Uint8Array([1, 2]), base), 1);
  });

  it('blocks proactive sends when disabled, camera off, disconnected, busy, or speaking', () => {
    const baseInput = {
      enabled: true,
      cameraActive: true,
      connected: true,
      aiSpeaking: false,
      userSpeaking: false,
      isBusy: false,
      nowMs: 20_000,
      lastSentAtMs: 0,
      lastUserSpeechAtMs: 0,
      diffScore: 0.25,
    };

    assert.deepEqual(shouldSendProactiveVisionFrame({ ...baseInput, enabled: false }), {
      send: false,
      reason: 'disabled',
    });
    assert.deepEqual(shouldSendProactiveVisionFrame({ ...baseInput, cameraActive: false }), {
      send: false,
      reason: 'camera_inactive',
    });
    assert.deepEqual(shouldSendProactiveVisionFrame({ ...baseInput, connected: false }), {
      send: false,
      reason: 'disconnected',
    });
    assert.deepEqual(shouldSendProactiveVisionFrame({ ...baseInput, aiSpeaking: true }), {
      send: false,
      reason: 'ai_speaking',
    });
    assert.deepEqual(shouldSendProactiveVisionFrame({ ...baseInput, userSpeaking: true }), {
      send: false,
      reason: 'user_speaking',
    });
    assert.deepEqual(shouldSendProactiveVisionFrame({ ...baseInput, isBusy: true }), {
      send: false,
      reason: 'busy',
    });
  });

  it('enforces barge-in pause, cooldown window, and scene-change threshold', () => {
    const baseInput = {
      enabled: true,
      cameraActive: true,
      connected: true,
      aiSpeaking: false,
      userSpeaking: false,
      isBusy: false,
      nowMs: 20_000,
      lastSentAtMs: 0,
      lastUserSpeechAtMs: 0,
      diffScore: 0.25,
    };

    assert.deepEqual(
      shouldSendProactiveVisionFrame({
        ...baseInput,
        lastUserSpeechAtMs: 20_000 - (PROACTIVE_VISION_BARGE_IN_PAUSE_MS - 500),
      }),
      { send: false, reason: 'barge_in_pause' }
    );

    assert.deepEqual(
      shouldSendProactiveVisionFrame({
        ...baseInput,
        lastSentAtMs: 20_000 - (PROACTIVE_VISION_COOLDOWN_MS - 1000),
      }),
      { send: false, reason: 'cooldown' }
    );

    assert.deepEqual(
      shouldSendProactiveVisionFrame({
        ...baseInput,
        diffScore: PROACTIVE_VISION_DIFF_THRESHOLD / 2,
      }),
      { send: false, reason: 'unchanged_scene' }
    );

    assert.deepEqual(
      shouldSendProactiveVisionFrame({
        ...baseInput,
        lastSentAtMs: 20_000 - PROACTIVE_VISION_COOLDOWN_MS,
        lastUserSpeechAtMs: 20_000 - PROACTIVE_VISION_BARGE_IN_PAUSE_MS,
        diffScore: PROACTIVE_VISION_DIFF_THRESHOLD,
      }),
      { send: true, reason: 'send' }
    );
    assert.ok(PROACTIVE_VISION_SERVER_MIN_COOLDOWN_MS >= 8_000);
  });

  it('preserves proactiveVision flag on validated start and realtimeInput video messages', () => {
    const startRes = validateLiveWsClientMessage({
      type: 'start',
      mode: 'voice',
      model: 'gemini-3.8-live',
      voice: 'Kore',
      proactiveVision: true,
    });
    assert.equal(startRes.ok, true);
    if (startRes.ok && startRes.message.type === 'start') {
      assert.equal(startRes.message.proactiveVision, true);
    }

    const frameRes = validateLiveWsClientMessage({
      realtimeInput: {
        mediaChunks: [{ mimeType: 'image/jpeg', data: 'AAAA' }],
      },
      proactiveVision: true,
    });
    assert.equal(frameRes.ok, true);
    if (frameRes.ok && frameRes.message.type === 'video') {
      assert.equal(frameRes.message.proactiveVision, true);
    }
  });
});
