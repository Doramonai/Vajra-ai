/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Regression tests for @google/genai >= 3.11.0 upgrade, real v1beta
 * gemini-live-duplex-1 Live Interactions support, strict language-aware
 * priority routing, and transport honesty.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  DUPLEX_LIVE_MODEL,
  DUPLEX_TOOL_TIMEOUT_MS,
  FALLBACK_LIVE_MODEL,
  LIVE_TRANSCRIBE_MODEL,
  LIVE_TRANSLATE_MODEL,
  PRIMARY_LIVE_MODEL,
  buildDuplexInteractionCreateParams,
  createZeroPcmSilenceBase64,
  hasLiveInteractionsSdkSupport,
  isDuplexInteractionsAvailable,
  isEnglishLiveLanguage,
  resolveLiveModelForBidiTransport,
  resolveLiveModelForTransport,
  resolveLiveModelPriority,
  shouldIgnoreDuplexStepEvent,
} from '../src/lib/liveWsProtocol.ts';

const ROOT = process.cwd();

test('installed @google/genai SDK is >= 3.11.0 and exposes interactions.connect', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'node_modules/@google/genai/package.json'), 'utf8')
  ) as { version: string };
  const [major, minor] = pkg.version.split('.').map((n) => Number.parseInt(n, 10));
  assert.ok(
    major > 3 || (major === 3 && minor >= 11),
    `Expected @google/genai >= 3.11.0, found ${pkg.version}`
  );

  const ai = new GoogleGenAI({ apiKey: 'test-probe-only', apiVersion: 'v1beta' });
  assert.equal(hasLiveInteractionsSdkSupport(ai), true);
  assert.equal(hasLiveInteractionsSdkSupport(null), false);
  assert.equal(hasLiveInteractionsSdkSupport({ interactions: {} }), false);
  assert.equal(
    hasLiveInteractionsSdkSupport({ interactions: { connect: () => Promise.resolve({}) } }),
    true
  );

  assert.equal(
    isDuplexInteractionsAvailable({ featureFlagEnabled: true, sdkSupportsInteractions: false }),
    false
  );
  assert.equal(
    isDuplexInteractionsAvailable({ featureFlagEnabled: false, sdkSupportsInteractions: true }),
    false
  );
  assert.equal(
    isDuplexInteractionsAvailable({ featureFlagEnabled: true, sdkSupportsInteractions: true }),
    true
  );
});

test('resolveLiveModelPriority enforces strict language-aware priority (English Duplex first; all non-English gemini-live-1 first, Duplex strictly last)', () => {
  assert.equal(isEnglishLiveLanguage('en'), true);
  assert.equal(isEnglishLiveLanguage('en-IN'), true);
  assert.equal(isEnglishLiveLanguage('en-US'), true);
  assert.equal(isEnglishLiveLanguage('hi'), false);
  assert.equal(isEnglishLiveLanguage('hi-Latn'), false);
  assert.equal(isEnglishLiveLanguage('mr'), false);
  assert.equal(isEnglishLiveLanguage('bn'), false);

  // English with Duplex enabled -> Duplex FIRST, gemini-live-1 behind
  const enDuplex = resolveLiveModelPriority('en', true);
  assert.equal(enDuplex[0], DUPLEX_LIVE_MODEL);
  assert.equal(enDuplex[1], PRIMARY_LIVE_MODEL);

  const enInDuplex = resolveLiveModelPriority('en-IN', true);
  assert.equal(enInDuplex[0], DUPLEX_LIVE_MODEL);
  assert.equal(enInDuplex[1], PRIMARY_LIVE_MODEL);

  // English with Duplex disabled -> gemini-live-1 FIRST without forcing Duplex
  const enNoDuplex = resolveLiveModelPriority('en', false);
  assert.equal(enNoDuplex[0], PRIMARY_LIVE_MODEL);
  assert.equal(enNoDuplex.includes(DUPLEX_LIVE_MODEL), false);

  // Hindi and ALL non-English locales -> gemini-live-1 FIRST, Duplex strictly LAST
  for (const lang of ['hi', 'hi-Latn', 'mr', 'bn', 'ta', 'te', 'fr', 'ja', 'auto', undefined]) {
    const order = resolveLiveModelPriority(lang, true);
    assert.equal(order[0], PRIMARY_LIVE_MODEL, `Expected ${PRIMARY_LIVE_MODEL} first for ${String(lang)}`);
    assert.equal(
      order[order.length - 1],
      DUPLEX_LIVE_MODEL,
      `Expected ${DUPLEX_LIVE_MODEL} strictly last for ${String(lang)}`
    );
    assert.ok(order.includes(FALLBACK_LIVE_MODEL));
  }
});

test('Duplex Interactions session config sets store: false and targets v1beta with <20s tool guard and silence PCM helper', () => {
  const params = buildDuplexInteractionCreateParams({
    systemInstruction: 'Test system prompt',
    voice: 'Kore',
  });
  assert.equal(params.model, DUPLEX_LIVE_MODEL);
  assert.equal(params.store, false);
  assert.equal(params.api_version, 'v1beta');
  assert.deepEqual(params.response_modalities, ['audio']);

  assert.ok(DUPLEX_TOOL_TIMEOUT_MS > 0 && DUPLEX_TOOL_TIMEOUT_MS < 20_000);

  const silenceB64 = createZeroPcmSilenceBase64(1600);
  const buf = Buffer.from(silenceB64, 'base64');
  assert.equal(buf.length, 3200);
  assert.equal(buf.every((b) => b === 0), true);

  assert.equal(shouldIgnoreDuplexStepEvent('step.unknown_future'), true);
  assert.equal(shouldIgnoreDuplexStepEvent('step.start'), false);
  assert.equal(shouldIgnoreDuplexStepEvent('output.audio.append'), false);
});

test('gemini-live-duplex-1 routes to interactions_live when enabled and never enters legacy BidiGenerateContent', () => {
  // Real transport resolver routes Duplex to v1beta interactions_live when enabled + SDK supported
  const duplexReady = resolveLiveModelForTransport({
    requestedModel: DUPLEX_LIVE_MODEL,
    sessionMode: 'voice',
    duplexInteractionsEnabled: true,
    sdkSupportsInteractions: true,
  });
  assert.equal(duplexReady.model, DUPLEX_LIVE_MODEL);
  assert.equal(duplexReady.transport, 'interactions_live');
  assert.equal(duplexReady.coercedFrom, undefined);

  // Disabled flag coerces honestly to gemini-live-1
  const duplexOff = resolveLiveModelForTransport({
    requestedModel: DUPLEX_LIVE_MODEL,
    sessionMode: 'voice',
    duplexInteractionsEnabled: false,
    sdkSupportsInteractions: true,
  });
  assert.equal(duplexOff.model, PRIMARY_LIVE_MODEL);
  assert.equal(duplexOff.transport, 'bidi_live');
  assert.equal(duplexOff.coercedFrom, DUPLEX_LIVE_MODEL);

  // Legacy Bidi guard NEVER allows gemini-live-duplex-1 through
  const bidiGuardRes = resolveLiveModelForBidiTransport({
    requestedModel: DUPLEX_LIVE_MODEL,
    sessionMode: 'voice',
    duplexInteractionsEnabled: true,
    sdkSupportsInteractions: true,
  });
  assert.equal(bidiGuardRes.model, PRIMARY_LIVE_MODEL);
  assert.equal(bidiGuardRes.transport, 'bidi_live');
  assert.equal(bidiGuardRes.coercedFrom, DUPLEX_LIVE_MODEL);

  // Primary, translate, and transcribe continue normally
  assert.equal(
    resolveLiveModelForBidiTransport({
      requestedModel: PRIMARY_LIVE_MODEL,
      sessionMode: 'voice',
      duplexInteractionsEnabled: false,
      sdkSupportsInteractions: true,
    }).model,
    PRIMARY_LIVE_MODEL
  );
  assert.equal(
    resolveLiveModelForBidiTransport({
      requestedModel: LIVE_TRANSLATE_MODEL,
      sessionMode: 'voice',
      duplexInteractionsEnabled: false,
      sdkSupportsInteractions: true,
    }).model,
    LIVE_TRANSLATE_MODEL
  );
  assert.equal(
    resolveLiveModelForBidiTransport({
      requestedModel: DUPLEX_LIVE_MODEL,
      sessionMode: 'transcribe',
      duplexInteractionsEnabled: false,
      sdkSupportsInteractions: true,
    }).model,
    LIVE_TRANSCRIBE_MODEL
  );
});

test('server Live WS, /api/live/duplex-session, and MitraLiveModal enforce v1beta, store: false, complete(), and honest UI badges', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes("apiVersion: 'v1beta'"), 'server.ts must configure apiVersion v1beta');
  assert.ok(serverSrc.includes('resolveLiveModelForBidiTransport('), 'server.ts must guard legacy Bidi path');
  assert.ok(serverSrc.includes('resolveLiveModelForTransport('), 'server.ts must resolve transport for Duplex Interactions');
  assert.ok(serverSrc.includes('store: false'), 'server.ts Duplex sessions must set store: false');
  assert.ok(serverSrc.includes('duplexConn.complete()'), 'server.ts Duplex sessions must call complete() on clean close');
  assert.ok(serverSrc.includes('interaction.requires_reconnection'), 'server.ts must handle interaction.requires_reconnection');
  assert.ok(serverSrc.includes('shouldIgnoreDuplexStepEvent('), 'server.ts must safely ignore unrecognized step.* events');
  assert.ok(serverSrc.includes('DUPLEX_TOOL_TIMEOUT_MS'), 'server.ts must guard Duplex tool calls with <20s timeout');
  assert.ok(serverSrc.includes('createZeroPcmSilenceBase64'), 'server.ts must stream 16kHz zero-PCM silence chunks');
  assert.ok(serverSrc.includes('/api/live/duplex-session'), 'server.ts must expose WebRTC ephemeral session endpoint');
  assert.ok(serverSrc.includes('m !== DUPLEX_LIVE_MODEL'), 'server.ts Bidi fallback queue must never contain DUPLEX_LIVE_MODEL');

  const routeSrc = fs.readFileSync(path.join(ROOT, 'src/server/routes/voiceAndVision.ts'), 'utf8');
  assert.ok(routeSrc.includes('isDuplexInteractionsAvailable('), '/api/live/init must compute duplexInteractionsEnabled');
  assert.ok(routeSrc.includes('duplexInteractionsEnabled,'), '/api/live/init must expose duplexInteractionsEnabled flag');

  const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/MitraLiveModal.tsx'), 'utf8');
  assert.ok(modalSrc.includes('resolveLiveModelPriority('), 'MitraLiveModal must use resolveLiveModelPriority');
  assert.ok(modalSrc.includes('disabled={!duplexInteractionsAvailable}'), 'Duplex toggle must be disabled when unavailable');
  assert.ok(modalSrc.includes('duplex-unavailable-status'), 'Duplex toggle must display honest unavailable status');
  assert.ok(modalSrc.includes('msg.duplexCoerced'), 'MitraLiveModal must handle server duplexCoerced notice');
  assert.ok(modalSrc.includes('live-active-model-label'), 'MitraLiveModal must display active model label');
});
