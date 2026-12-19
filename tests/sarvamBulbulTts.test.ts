/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Regression tests for:
 * 1. Sarvam AI Bulbul v3 TTS speaker catalog, legacy aliases, language detection & retry
 * 2. Voice profile separation (MITRA_VOICE_PROFILES stays 30 Gemini Live voices, SARVAM_VOICE_PROFILES merged into ALL_TTS_VOICE_PROFILES)
 * 3. Complete removal of the paid v1beta/interactions Antigravity agent
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  SARVAM_BULBUL_V3_SPEAKERS,
  SARVAM_TTS_MODEL,
  isSarvamSpeakerId,
  normalizeSarvamSpeaker,
  resolveSarvamTtsParams,
  synthesizeWithSarvamBulbulTts,
} from '../src/lib/sarvamGateway.ts';
import {
  MITRA_VOICE_PROFILES,
  SARVAM_VOICE_PROFILES,
  ALL_TTS_VOICE_PROFILES,
  isSarvamTtsVoiceId,
} from '../src/types.ts';

describe('Sarvam AI Bulbul v3 TTS Catalog & Fix', () => {
  it('uses bulbul:v3 with official speakers and excludes deprecated bulbul:v2 names', () => {
    assert.equal(SARVAM_TTS_MODEL, 'bulbul:v3');
    const catalog = new Set<string>(SARVAM_BULBUL_V3_SPEAKERS);

    for (const required of ['shubh', 'aditya', 'simran', 'priya', 'ritu', 'pooja', 'rahul', 'kabir']) {
      assert.ok(catalog.has(required), `Expected official bulbul:v3 speaker "${required}"`);
    }
    for (const deprecated of ['anushka', 'abhilash', 'manisha', 'vidya', 'arya', 'karun', 'hitesh']) {
      assert.equal(catalog.has(deprecated), false, `Deprecated bulbul:v2 speaker "${deprecated}" must not be in catalog`);
    }
  });

  it('aliases legacy and requested names cleanly to valid bulbul:v3 speakers', () => {
    assert.equal(normalizeSarvamSpeaker('anushka'), 'simran');
    assert.equal(normalizeSarvamSpeaker('abhilash'), 'aditya');
    assert.equal(normalizeSarvamSpeaker('seema'), 'simran');
    assert.equal(normalizeSarvamSpeaker('sarvam:aditya'), 'aditya');
    assert.equal(normalizeSarvamSpeaker('sarvam:shubh'), 'shubh');
    assert.equal(normalizeSarvamSpeaker('unknown-voice-xyz'), null);

    assert.equal(isSarvamSpeakerId('sarvam:simran'), true);
    assert.equal(isSarvamSpeakerId('anushka'), true);
    assert.equal(isSarvamSpeakerId('Kore'), false);
  });

  it('resolves speakers and detects Indian regional languages accurately', () => {
    const hi = resolveSarvamTtsParams('नमस्ते दोस्त, कैसे हो?', 'auto', 'sarvam:aditya');
    assert.equal(hi.model, 'bulbul:v3');
    assert.equal(hi.speaker, 'aditya');
    assert.equal(hi.target_language_code, 'hi-IN');

    const bn = resolveSarvamTtsParams('নমস্কার বন্ধু', 'auto', 'anushka');
    assert.equal(bn.speaker, 'simran');
    assert.equal(bn.target_language_code, 'bn-IN');

    const ta = resolveSarvamTtsParams('வணக்கம் நண்பரே', 'auto', 'abhilash');
    assert.equal(ta.speaker, 'aditya');
    assert.equal(ta.target_language_code, 'ta-IN');

    const gu = resolveSarvamTtsParams('નમસ્તે મિત્ર', 'auto', 'seema');
    assert.equal(gu.speaker, 'simran');
    assert.equal(gu.target_language_code, 'gu-IN');

    const en = resolveSarvamTtsParams('Hello from OmniAgent', 'en-IN', undefined, 'sarvam:priya');
    assert.equal(en.speaker, 'priya');
    assert.equal(en.target_language_code, 'en-IN');

    const fallbackMale = resolveSarvamTtsParams('Hello', 'hi-IN', 'Puck');
    assert.equal(fallbackMale.speaker, 'aditya');
  });

  it('retries once with official default speaker "shubh" when Sarvam returns HTTP 400 invalid speaker', async () => {
    const origFetch = globalThis.fetch;
    const requestedSpeakers: string[] = [];

    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body || '{}'));
      requestedSpeakers.push(payload.speaker);
      if (payload.speaker !== 'shubh') {
        return new Response(
          JSON.stringify({ error: { message: `Invalid speaker "${payload.speaker}" for bulbul:v3` } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ audios: ['UklGRg=='] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const result = await synthesizeWithSarvamBulbulTts('नमस्ते दुनिया', 'sk_test_sarvam_key_123', {
        preferredLanguage: 'hi-IN',
        voiceName: 'sarvam:aditya',
      });
      assert.ok(result);
      assert.deepEqual(requestedSpeakers, ['aditya', 'shubh']);
      assert.equal(result.speaker, 'shubh');
      assert.equal(result.modelId, 'bulbul:v3');
      assert.equal(result.audioBase64, 'UklGRg==');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('Voice Profile Catalogs & Gemini/Sarvam UI Separation', () => {
  it('keeps MITRA_VOICE_PROFILES at 30 Gemini voices and combines Sarvam voices in ALL_TTS_VOICE_PROFILES', () => {
    assert.equal(MITRA_VOICE_PROFILES.length, 30);
    assert.ok(SARVAM_VOICE_PROFILES.length >= 20);
    assert.equal(ALL_TTS_VOICE_PROFILES.length, MITRA_VOICE_PROFILES.length + SARVAM_VOICE_PROFILES.length);

    const sarvamIds = new Set(SARVAM_VOICE_PROFILES.map((v) => v.id));
    assert.ok(sarvamIds.has('sarvam:aditya'));
    assert.ok(sarvamIds.has('sarvam:shubh'));
    assert.ok(sarvamIds.has('sarvam:simran'));
    assert.ok(sarvamIds.has('sarvam:priya'));

    for (const profile of SARVAM_VOICE_PROFILES) {
      assert.equal(isSarvamTtsVoiceId(profile.id), true);
      assert.equal(isSarvamSpeakerId(profile.id), true, `UI profile ${profile.id} must map to a valid bulbul:v3 speaker`);
      assert.equal(profile.provider, 'sarvam');
    }
  });
});

describe('Paid v1beta/interactions Antigravity Removal Verification', () => {
  it('verifies deleted files and routes do not exist anywhere in server.ts', () => {
    assert.equal(fs.existsSync(path.resolve('src/lib/antigravityClient.ts')), false);
    assert.equal(fs.existsSync(path.resolve('src/server/routes/antigravity.ts')), false);
    assert.equal(fs.existsSync(path.resolve('tests/antigravityStrict.test.ts')), false);

    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert.ok(!serverSrc.includes('/api/antigravity'));
    assert.ok(!serverSrc.includes('createAntigravityRouter'));
    assert.ok(!serverSrc.includes('v1beta/interactions'));
  });
});
