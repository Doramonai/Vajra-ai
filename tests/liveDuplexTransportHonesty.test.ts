/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Regression tests for gemini-live-duplex-1 transport honesty & runtime capability gating.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  DUPLEX_LIVE_MODEL,
  LIVE_TRANSCRIBE_MODEL,
  LIVE_TRANSLATE_MODEL,
  PRIMARY_LIVE_MODEL,
  hasLiveInteractionsSdkSupport,
  isDuplexInteractionsAvailable,
  resolveLiveModelForBidiTransport,
} from '../src/lib/liveWsProtocol.ts';

const ROOT = process.cwd();

test('installed @google/genai SDK capability probe accurately reports lack of interactions.connect', () => {
  const ai = new GoogleGenAI({ apiKey: 'test-probe-only' });
  assert.equal(hasLiveInteractionsSdkSupport(ai), false);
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

test('gemini-live-duplex-1 cannot hit legacy BidiGenerateContent while gemini-live-1 & gemini-4-live-translate keep working', () => {
  // Flag disabled & SDK lacking Interactions
  const offRes = resolveLiveModelForBidiTransport({
    requestedModel: DUPLEX_LIVE_MODEL,
    sessionMode: 'voice',
    duplexInteractionsEnabled: false,
    sdkSupportsInteractions: false,
  });
  assert.equal(offRes.model, PRIMARY_LIVE_MODEL);
  assert.notEqual(offRes.model, DUPLEX_LIVE_MODEL);
  assert.equal(offRes.transport, 'bidi_live');
  assert.equal(offRes.coercedFrom, DUPLEX_LIVE_MODEL);
  assert.match(offRes.coercionReason || '', /DUPLEX_INTERACTIONS_ENABLED|BidiGenerateContent/i);

  // Flag accidentally enabled on SDK v2.32.0 without interactions.connect
  const misconfiguredEnvRes = resolveLiveModelForBidiTransport({
    requestedModel: DUPLEX_LIVE_MODEL,
    sessionMode: 'voice',
    duplexInteractionsEnabled: true,
    sdkSupportsInteractions: false,
  });
  assert.equal(misconfiguredEnvRes.model, PRIMARY_LIVE_MODEL);
  assert.notEqual(misconfiguredEnvRes.model, DUPLEX_LIVE_MODEL);
  assert.equal(misconfiguredEnvRes.coercedFrom, DUPLEX_LIVE_MODEL);
  assert.match(misconfiguredEnvRes.coercionReason || '', /interactions\.connect/i);

  // Even when enabled, legacy BidiGenerateContent resolver never passes gemini-live-duplex-1
  const bidiGuardRes = resolveLiveModelForBidiTransport({
    requestedModel: DUPLEX_LIVE_MODEL,
    sessionMode: 'voice',
    duplexInteractionsEnabled: true,
    sdkSupportsInteractions: true,
  });
  assert.equal(bidiGuardRes.model, PRIMARY_LIVE_MODEL);
  assert.equal(bidiGuardRes.coercedFrom, DUPLEX_LIVE_MODEL);

  // Primary gemini-live-1, gemini-4-live-translate, and live transcribe continue normally
  const primaryRes = resolveLiveModelForBidiTransport({
    requestedModel: PRIMARY_LIVE_MODEL,
    sessionMode: 'voice',
    duplexInteractionsEnabled: false,
    sdkSupportsInteractions: false,
  });
  assert.equal(primaryRes.model, PRIMARY_LIVE_MODEL);
  assert.equal(primaryRes.coercedFrom, undefined);

  const translateRes = resolveLiveModelForBidiTransport({
    requestedModel: LIVE_TRANSLATE_MODEL,
    sessionMode: 'voice',
    duplexInteractionsEnabled: false,
    sdkSupportsInteractions: false,
  });
  assert.equal(translateRes.model, LIVE_TRANSLATE_MODEL);
  assert.equal(translateRes.coercedFrom, undefined);

  const transcribeRes = resolveLiveModelForBidiTransport({
    requestedModel: DUPLEX_LIVE_MODEL,
    sessionMode: 'transcribe',
    duplexInteractionsEnabled: false,
    sdkSupportsInteractions: false,
  });
  assert.equal(transcribeRes.model, LIVE_TRANSCRIBE_MODEL);
});

test('server Live WS, /api/live/init, and MitraLiveModal enforce Duplex capability gating and honest UI feedback', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes('resolveLiveModelForBidiTransport('), 'server.ts must resolve model through Bidi transport guard');
  assert.ok(serverSrc.includes('hasLiveInteractionsSdkSupport('), 'server.ts must probe SDK Live Interactions capability');
  assert.ok(serverSrc.includes('m !== DUPLEX_LIVE_MODEL'), 'server.ts fallback queue must never contain DUPLEX_LIVE_MODEL');

  const routeSrc = fs.readFileSync(path.join(ROOT, 'src/server/routes/voiceAndVision.ts'), 'utf8');
  assert.ok(routeSrc.includes('isDuplexInteractionsAvailable('), '/api/live/init must compute duplexInteractionsEnabled');
  assert.ok(routeSrc.includes('duplexInteractionsEnabled,'), '/api/live/init must expose duplexInteractionsEnabled flag');

  const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/MitraLiveModal.tsx'), 'utf8');
  assert.ok(modalSrc.includes('disabled={!duplexInteractionsAvailable}'), 'Duplex toggle must be disabled when unavailable');
  assert.ok(modalSrc.includes('duplex-unavailable-status'), 'Duplex toggle must display honest unavailable status');
  assert.ok(modalSrc.includes('msg.duplexCoerced'), 'MitraLiveModal must handle server duplexCoerced notice');
});
