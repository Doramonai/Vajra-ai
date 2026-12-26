/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Verification tests for Mission 2 (5 new Gemini Live/Translate/Transcribe models,
 * strictly excluding standalone `gemini-4-live`) and Mission 3 / Phase 4 Upgrade
 * (2-Tier Lazy i18n: 36 Tier-1 JSON locales = 24 Indian+En/Hinglish + 12 Global,
 *  150+ Tier-2 world languages, strict separation from `preferredLanguage`, RTL for `ar`, `ur`, `ks`, `sd`, `fa`, `he`, `ps`).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PRIMARY_LIVE_MODEL,
  DUPLEX_LIVE_MODEL,
  LIVE_TRANSLATE_MODEL,
  LIVE_TRANSCRIBE_MODEL,
  PRE_RECORDED_TRANSCRIBE_MODEL,
  normalizeLiveModel,
} from '../src/lib/liveWsProtocol.ts';
import {
  UI_LANGUAGES,
  WORLD_LANGUAGES,
  ALL_UI_LANGUAGES,
  UI_LANGUAGE_STORAGE_KEY,
  getUiDirection,
  isTier1Language,
  isTier2Language,
  isUiLanguageCode,
  loadUiLocale,
  translate,
} from '../src/i18n/index.ts';
import { en } from '../src/i18n/dictionaries/en.ts';
import type { TranslationKey, UiLanguageCode } from '../src/i18n/types.ts';

const ROOT = process.cwd();

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test('Mission 2: exact 5 new Gemini models exported and whitelisted', () => {
  assert.equal(PRIMARY_LIVE_MODEL, 'gemini-live-1');
  assert.equal(DUPLEX_LIVE_MODEL, 'gemini-live-duplex-1');
  assert.equal(LIVE_TRANSLATE_MODEL, 'gemini-4-live-translate');
  assert.equal(LIVE_TRANSCRIBE_MODEL, 'gemini-transcribe-live-1');
  assert.equal(PRE_RECORDED_TRANSCRIBE_MODEL, 'gemini-transcribe-1');

  assert.equal(normalizeLiveModel('gemini-live-1').model, 'gemini-live-1');
  assert.equal(normalizeLiveModel('gemini-live-duplex-1').model, 'gemini-live-duplex-1');
  assert.equal(normalizeLiveModel('gemini-4-live-translate').model, 'gemini-4-live-translate');
});

test('Mission 2: standalone gemini-4-live is strictly excluded from src/ and server.ts', () => {
  const files = [...collectSourceFiles(path.join(ROOT, 'src')), path.join(ROOT, 'server.ts')];
  const offending: string[] = [];
  const forbidden = /\bgemini-4-live(?![a-zA-Z0-9-])/g;

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    // Check non-comment code lines only so doc comments noting exclusion don't false-positive
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
      if (forbidden.test(line)) {
        offending.push(`${path.relative(ROOT, file)}:${idx + 1}: ${trimmed}`);
      }
      forbidden.lastIndex = 0;
    });
  }

  assert.deepEqual(offending, [], `Unexpected standalone gemini-4-live found: ${offending.join('\n')}`);
});

test('Mission 2: all 5 models wired in catalog, server routes, and MitraLiveModal', () => {
  const modelsSrc = fs.readFileSync(path.join(ROOT, 'src/lib/models.ts'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  const voiceSrc = fs.readFileSync(path.join(ROOT, 'src/server/routes/voiceAndVision.ts'), 'utf8');
  const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/MitraLiveModal.tsx'), 'utf8');

  const requiredIds = [
    'gemini-live-1',
    'gemini-live-duplex-1',
    'gemini-4-live-translate',
    'gemini-transcribe-live-1',
    'gemini-transcribe-1',
  ];

  for (const id of requiredIds) {
    assert.ok(modelsSrc.includes(id), `models.ts missing ${id}`);
    assert.ok(serverSrc.includes(id), `server.ts missing ${id}`);
  }

  assert.ok(voiceSrc.includes('LIVE_TRANSCRIBE_MODEL') || voiceSrc.includes('gemini-transcribe-live-1'));
  assert.ok(voiceSrc.includes('PRE_RECORDED_TRANSCRIBE_MODEL') || voiceSrc.includes('gemini-transcribe-1'));
  assert.ok(voiceSrc.includes('/api/live/translate-config'));
  assert.ok(modalSrc.includes('DUPLEX_LIVE_MODEL'));
  assert.ok(modalSrc.includes('LIVE_TRANSLATE_MODEL'));
});

test('Mission 3 + Phase 4: 36 Tier-1 locales (24 Indian + 12 Global) and 150+ Tier-2 world languages', () => {
  assert.equal(UI_LANGUAGES.length, 36);
  const indian = UI_LANGUAGES.filter((l) => l.group === 'indian');
  const global = UI_LANGUAGES.filter((l) => l.group === 'global');
  assert.equal(indian.length, 24);
  assert.equal(global.length, 12);
  assert.ok(WORLD_LANGUAGES.length >= 150, `Expected >= 150 Tier-2 languages, got ${WORLD_LANGUAGES.length}`);
  assert.equal(ALL_UI_LANGUAGES.length, UI_LANGUAGES.length + WORLD_LANGUAGES.length);

  // Zero duplicate codes across Tier 1 and Tier 2
  const allCodes = ALL_UI_LANGUAGES.map((l) => l.code);
  assert.equal(new Set(allCodes).size, allCodes.length, 'Duplicate language code detected across Tier 1 / Tier 2');

  const expectedTier1Codes: UiLanguageCode[] = [
    'en', 'hi', 'hi-Latn', 'as', 'bn', 'brx', 'doi', 'gu', 'kn', 'ks', 'kok', 'mai',
    'ml', 'mni', 'mr', 'ne', 'or', 'pa', 'sa', 'sat', 'sd', 'ta', 'te', 'ur',
    'es', 'fr', 'de', 'pt', 'ru', 'ar', 'zh', 'ja', 'ko', 'id', 'tr', 'vi',
  ];
  assert.deepEqual(UI_LANGUAGES.map((l) => l.code), expectedTier1Codes);

  assert.equal(UI_LANGUAGE_STORAGE_KEY, 'omniagent_ui_language');
  assert.notEqual(UI_LANGUAGE_STORAGE_KEY, 'preferredLanguage');
});

test('Mission 3 + Phase 4: all 36 Tier-1 JSON locale files parse with zero missing or empty keys', async () => {
  const localesDir = path.join(ROOT, 'src/i18n/locales');
  const jsonFiles = fs.readdirSync(localesDir).filter((f) => f.endsWith('.json')).sort();
  assert.equal(jsonFiles.length, 36, `Expected 36 locale JSON files, found ${jsonFiles.length}`);

  const keys = Object.keys(en) as TranslationKey[];
  assert.ok(keys.length >= 60, `Expected rich dictionary, got ${keys.length} keys`);

  for (const meta of UI_LANGUAGES) {
    assert.ok(isTier1Language(meta.code));
    assert.ok(isUiLanguageCode(meta.code));

    const filePath = path.join(localesDir, `${meta.code}.json`);
    assert.ok(fs.existsSync(filePath), `Missing JSON bundle for ${meta.code}`);
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, string>;

    for (const key of keys) {
      assert.equal(typeof parsed[key], 'string', `Missing key ${key} in ${meta.code}.json`);
      assert.ok(parsed[key].trim().length > 0, `Empty value for ${key} in ${meta.code}.json`);
    }

    const loadRes = await loadUiLocale(meta.code);
    assert.equal(loadRes.ok, true, `Lazy loader failed for ${meta.code}: ${loadRes.error}`);
    assert.equal(translate(meta.code, 'app.settings'), parsed['app.settings']);
  }
});

test('Mission 3 + Phase 4: RTL direction for ar, ur, ks, sd, fa, he, ps and English fallback', async () => {
  const rtlTier1 = new Set(['ar', 'ur', 'ks', 'sd']);
  for (const meta of UI_LANGUAGES) {
    const expectedDir = rtlTier1.has(meta.code) ? 'rtl' : 'ltr';
    assert.equal(getUiDirection(meta.code), expectedDir, `Wrong dir for ${meta.code}`);
    assert.equal(meta.dir, expectedDir, `Wrong meta.dir for ${meta.code}`);
  }

  for (const rtlCode of ['fa', 'he', 'ps']) {
    assert.ok(isTier2Language(rtlCode), `Expected ${rtlCode} in Tier-2 WORLD_LANGUAGES`);
    assert.equal(getUiDirection(rtlCode), 'rtl', `Expected RTL for ${rtlCode}`);
  }
  assert.equal(getUiDirection('sw'), 'ltr');

  await loadUiLocale('hi');
  assert.equal(translate('hi', 'app.settings'), 'सेटिंग्स');
  assert.equal(translate('xx' as UiLanguageCode, 'app.settings'), en['app.settings']);
});

test('Gemini Live Duplex transport honesty & DUPLEX_INTERACTIONS_ENABLED feature gate', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  assert.ok(serverSrc.includes('DUPLEX_INTERACTIONS_ENABLED'), 'server.ts must check DUPLEX_INTERACTIONS_ENABLED for gemini-live-duplex-1');
  assert.ok(serverSrc.includes('coercing to'), 'server.ts must log/coerce gemini-live-duplex-1 when interactions disabled');
});
