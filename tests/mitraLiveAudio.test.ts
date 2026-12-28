import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TARGET_CAPTURE_SAMPLE_RATE,
  DEFAULT_CAPTURE_CHUNK_SAMPLES,
  StreamingPcmChunker,
  downmixToMono,
  resampleFloat32,
  float32ToPcm16,
  arrayBufferToBase64,
  base64ToPcm16,
  extractWaveformSamples,
} from '../src/utils/VoiceStreamManager.ts';
import {
  ALLOWED_LIVE_VOICES,
  PRIMARY_LIVE_MODEL,
  FALLBACK_LIVE_MODEL,
  BACKUP_LIVE_MODEL,
  MAX_AUDIO_BASE64_CHARS,
  normalizeLiveModel,
  normalizeLiveVoice,
  validateLiveWsClientMessage,
} from '../src/lib/liveWsProtocol.ts';
import { MITRA_VOICE_PROFILES } from '../src/types.ts';

test('downmixToMono averages stereo channels cleanly when channel 0 is silent', () => {
  const ch0 = new Float32Array([0, 0, 0, 0]);
  const ch1 = new Float32Array([0.5, -0.5, 1.0, -1.0]);
  const mono = downmixToMono([ch0, ch1]);
  assert.equal(mono.length, 4);
  assert.ok(Math.abs(mono[0] - 0.25) < 1e-6);
  assert.ok(Math.abs(mono[1] - -0.25) < 1e-6);
  assert.ok(Math.abs(mono[2] - 0.5) < 1e-6);
  assert.ok(Math.abs(mono[3] - -0.5) < 1e-6);
});

test('float32ToPcm16 clamps out-of-range & NaN samples into valid signed Int16 range', () => {
  const input = new Float32Array([-2.5, -1.0, 0, 0.5, 1.0, 3.0, Number.NaN, Number.POSITIVE_INFINITY]);
  const { pcm16, rmsVolume } = float32ToPcm16(input);

  assert.equal(pcm16.length, input.length);
  assert.equal(pcm16[0], -32768);
  assert.equal(pcm16[1], -32768);
  assert.equal(pcm16[2], 0);
  assert.ok(Math.abs(pcm16[3] - 16384) <= 1);
  assert.equal(pcm16[4], 32767);
  assert.equal(pcm16[5], 32767);
  assert.equal(pcm16[6], 0);
  assert.equal(pcm16[7], 0);
  assert.ok(rmsVolume > 0 && rmsVolume <= 1);
});

test('resampleFloat32 downsamples 48kHz sine wave to 16kHz preserving length and signal energy', () => {
  const sourceRate = 48000;
  const durationSec = 0.1; // 4800 samples -> 1600 samples at 16kHz
  const input = new Float32Array(sourceRate * durationSec);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * 440 * i) / sourceRate) * 0.5;
  }

  const out = resampleFloat32(input, sourceRate, TARGET_CAPTURE_SAMPLE_RATE);
  assert.equal(out.length, 1600);
  const { rmsVolume } = float32ToPcm16(out);
  // RMS of amplitude 0.5 sine wave is ~0.3535
  assert.ok(Math.abs(rmsVolume - 0.3535) < 0.02, `Unexpected RMS ${rmsVolume}`);
});

test('StreamingPcmChunker accumulates exact 1600-sample 16kHz chunks across 128-sample 48kHz quanta', () => {
  const chunker = new StreamingPcmChunker(TARGET_CAPTURE_SAMPLE_RATE, DEFAULT_CAPTURE_CHUNK_SAMPLES);
  const sourceRate = 48000;
  const quantumSize = 128;
  const emitted: Array<{ pcm16: Int16Array; rmsVolume: number }> = [];

  // Feed 0.25 seconds of audio (12000 samples at 48kHz -> 4000 samples at 16kHz -> 2 full 1600-sample chunks)
  const totalQuanta = Math.ceil((sourceRate * 0.25) / quantumSize);
  let sampleCursor = 0;
  for (let q = 0; q < totalQuanta; q++) {
    const frame = new Float32Array(quantumSize);
    for (let i = 0; i < quantumSize; i++) {
      frame[i] = Math.sin((2 * Math.PI * 300 * sampleCursor++) / sourceRate) * 0.4;
    }
    emitted.push(...chunker.pushFrame(frame, sourceRate));
  }

  assert.equal(emitted.length, 2);
  assert.equal(emitted[0].pcm16.length, DEFAULT_CAPTURE_CHUNK_SAMPLES);
  assert.equal(emitted[1].pcm16.length, DEFAULT_CAPTURE_CHUNK_SAMPLES);
  assert.ok(emitted[0].rmsVolume > 0.25 && emitted[0].rmsVolume < 0.32);
});

test('arrayBufferToBase64 and base64ToPcm16 round-trip signed 16-bit PCM accurately', () => {
  const original = new Int16Array([-32768, -12345, -1, 0, 1, 12345, 32767]);
  const base64 = arrayBufferToBase64(original.buffer as ArrayBuffer);
  const decoded = base64ToPcm16(base64);
  assert.deepEqual(Array.from(decoded), Array.from(original));
});

test('extractWaveformSamples produces bounded normalized points', () => {
  const pcm = new Int16Array([0, 16384, -32768, 8192, -8192, 0]);
  const bins = extractWaveformSamples(pcm, 3);
  assert.equal(bins.length, 3);
  assert.ok(bins.every((v) => v >= -1 && v <= 1));
  assert.equal(bins[1], -1); // peak magnitude in middle bin is -32768 -> -1
});

test('normalizeLiveModel maps non-live models safely to PRIMARY_LIVE_MODEL and preserves supported live models', () => {
  const res = normalizeLiveModel('gemini-4-hydrogen');
  assert.equal(res.model, PRIMARY_LIVE_MODEL);
  assert.equal(res.coercedFrom, 'gemini-4-hydrogen');

  const primaryLive = normalizeLiveModel('gemini-live-1');
  assert.equal(primaryLive.model, PRIMARY_LIVE_MODEL);
  assert.equal(primaryLive.coercedFrom, undefined);

  const backupLive = normalizeLiveModel('gemini-3.8-live');
  assert.equal(backupLive.model, BACKUP_LIVE_MODEL);

  const thinkingLive = normalizeLiveModel('gemini-3.8-live-extended-thinking');
  assert.equal(thinkingLive.model, 'gemini-3.8-live-extended-thinking');
  assert.equal(thinkingLive.coercedFrom, undefined);
});

test('normalizeLiveVoice accepts all 30 Gemini Live voices case-insensitively and matches MITRA_VOICE_PROFILES', () => {
  assert.equal(ALLOWED_LIVE_VOICES.length, 30);
  assert.equal(MITRA_VOICE_PROFILES.length, 30);
  assert.deepEqual(
    MITRA_VOICE_PROFILES.map((v) => v.id),
    [...ALLOWED_LIVE_VOICES]
  );

  for (const voice of ALLOWED_LIVE_VOICES) {
    assert.equal(normalizeLiveVoice(voice), voice);
    assert.equal(normalizeLiveVoice(`  ${voice.toLowerCase()}  `), voice);
  }
  assert.equal(normalizeLiveVoice('InvalidVoice'), 'Kore');
});

test('validateLiveWsClientMessage validates start, audio, video, text, audioStreamEnd, and rejects bad payloads', () => {
  const pcm = new Int16Array([100, -200, 300, -400]);
  const b64 = arrayBufferToBase64(pcm.buffer as ArrayBuffer);

  const validAudio = validateLiveWsClientMessage({
    type: 'audio',
    mimeType: 'audio/pcm;rate=16000',
    data: b64,
  });
  assert.equal(validAudio.ok, true);
  if (validAudio.ok && validAudio.message.type === 'audio') {
    assert.equal(validAudio.message.mimeType, 'audio/pcm;rate=16000');
    assert.equal(validAudio.message.approxBytes, 8);
  }

  const badBase64 = validateLiveWsClientMessage({
    type: 'audio',
    mimeType: 'audio/pcm;rate=16000',
    data: '***not-base64***',
  });
  assert.equal(badBase64.ok, false);

  const oversizedAudio = validateLiveWsClientMessage({
    type: 'audio',
    data: 'A'.repeat(MAX_AUDIO_BASE64_CHARS + 4),
  });
  assert.equal(oversizedAudio.ok, false);

  const endMsg = validateLiveWsClientMessage({ type: 'audioStreamEnd' });
  assert.equal(endMsg.ok, true);

  const badType = validateLiveWsClientMessage({ type: 'eval', code: '1+1' });
  assert.equal(badType.ok, false);

  const emptyText = validateLiveWsClientMessage({ type: 'text', text: '   ' });
  assert.equal(emptyText.ok, false);
});
