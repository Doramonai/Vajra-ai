/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit Tests for Smart Tools Hub Utilities
 * Covers PDF page-range parser, image byte-savings math & crops,
 * QR payload builders, Hindi danda (।) sentence splitter,
 * and IndexedDB vault serialization/sanitization.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePdfPageRanges,
  computeImageSavings,
  computeAspectCropRect,
  buildQrPayload,
  clampSpeechRate,
  splitMultilingualSentences,
  sanitizeVaultEntryInput,
  serializeVaultExport,
  parseVaultImportJson,
  searchVaultEntries,
} from '../src/lib/smartToolsUtils.ts';

test('parsePdfPageRanges expands single pages, ranges, reverse ranges, and rejects invalid tokens', () => {
  const all = parsePdfPageRanges('', 4);
  assert.deepEqual(all.pages, [1, 2, 3, 4]);
  assert.deepEqual(all.zeroBased, [0, 1, 2, 3]);
  assert.deepEqual(all.invalidTokens, []);

  const selective = parsePdfPageRanges('1-3, 5, 7-8, 3', 10);
  assert.deepEqual(selective.pages, [1, 2, 3, 5, 7, 8]);
  assert.deepEqual(selective.zeroBased, [0, 1, 2, 4, 6, 7]);
  assert.deepEqual(selective.invalidTokens, []);

  const reverse = parsePdfPageRanges('4-2', 5);
  assert.deepEqual(reverse.pages, [4, 3, 2]);

  const invalid = parsePdfPageRanges('1-2, 99, abc, 0', 5);
  assert.deepEqual(invalid.pages, [1, 2]);
  assert.deepEqual(invalid.invalidTokens, ['99', 'abc', '0']);
});

test('computeImageSavings and computeAspectCropRect compute accurate compression savings and crop boxes', () => {
  const saved = computeImageSavings(1_000_000, 250_000);
  assert.deepEqual(saved, {
    beforeBytes: 1_000_000,
    afterBytes: 250_000,
    savedBytes: 750_000,
    savedPercent: 75,
    isSmaller: true,
  });

  const bigger = computeImageSavings(1000, 1200);
  assert.equal(bigger.isSmaller, false);
  assert.equal(bigger.savedPercent, -20);

  const square = computeAspectCropRect(1600, 900, '1:1', 1600);
  assert.equal(square.sw, 900);
  assert.equal(square.sh, 900);
  assert.equal(square.sx, 350);
  assert.equal(square.sy, 0);

  const ytThumb = computeAspectCropRect(1000, 1000, 'youtube', 1920);
  assert.equal(ytThumb.outW, 1280);
  assert.equal(ytThumb.outH, 720);
});

test('buildQrPayload formats URL, Text, Wi-Fi, UPI, and Contact vCard payloads safely', () => {
  const urlQr = buildQrPayload({ kind: 'url', url: 'tattva.example.com/docs' });
  assert.equal(urlQr.payload, 'https://tattva.example.com/docs');

  const unsafeQr = buildQrPayload({ kind: 'url', url: 'javascript:alert(1)' });
  assert.equal(unsafeQr.payload, '');
  assert.ok(unsafeQr.error);

  const wifiQr = buildQrPayload({
    kind: 'wifi',
    wifiSsid: 'Home;Net:1',
    wifiPassword: 'pass\\word',
    wifiSecurity: 'WPA',
  });
  assert.equal(wifiQr.payload, 'WIFI:T:WPA;S:Home\\;Net\\:1;P:pass\\\\word;H:false;;');

  const upiQr = buildQrPayload({
    kind: 'upi',
    upiId: 'mitra@okicici',
    upiName: 'Mitra Store',
    upiAmount: '199.5',
    upiNote: 'Coffee',
  });
  assert.ok(upiQr.payload.startsWith('upi://pay?'));
  assert.ok(upiQr.payload.includes('pa=mitra%40okicici'));
  assert.ok(upiQr.payload.includes('am=199.50'));
  assert.ok(upiQr.payload.includes('cu=INR'));

  const vcardQr = buildQrPayload({
    kind: 'contact',
    contactName: 'Aarav',
    contactPhone: '+919999900000',
    contactEmail: 'aarav@example.com',
  });
  assert.ok(vcardQr.payload.includes('BEGIN:VCARD'));
  assert.ok(vcardQr.payload.includes('FN:Aarav'));
  assert.ok(vcardQr.payload.includes('END:VCARD'));
});

test('splitMultilingualSentences respects Hindi danda (।) and English boundaries while keeping decimals', () => {
  const sample =
    'नमस्ते दोस्त। यह ऑफ़लाइन टूल 2.5x तेज़ है। What do you think? Very nice!';
  const parts = splitMultilingualSentences(sample);
  assert.deepEqual(parts, [
    'नमस्ते दोस्त।',
    'यह ऑफ़लाइन टूल 2.5x तेज़ है।',
    'What do you think?',
    'Very nice!',
  ]);

  assert.equal(clampSpeechRate(0.2), 0.7);
  assert.equal(clampSpeechRate(2.8), 1.5);
  assert.equal(clampSpeechRate(1.15), 1.15);
});

test('Vault serialization, import sanitization, prototype-pollution stripping, and search work cleanly', () => {
  const entryA = sanitizeVaultEntryInput({
    id: 'n_1',
    title: 'Hindi Grammar\u0000',
    content: 'Use danda । cleanly in Hindi sentences.',
    category: 'note',
    tags: ['hindi', 'tts', 'hindi'],
    pinned: true,
    updatedAt: '2027-01-01T10:00:00.000Z',
  });
  assert.ok(entryA);
  assert.equal(entryA.title, 'Hindi Grammar');
  assert.deepEqual(entryA.tags, ['hindi', 'tts']);

  const exportedJson = serializeVaultExport([entryA]);
  const pollutedImport = exportedJson.replace(
    '"entries": [',
    '"entries": [{"__proto__":{"polluted":true},"title":"Bad<script>","content":"Keep code clean","category":"snippet","tags":["ts"]},'
  );
  const parsed = parseVaultImportJson(pollutedImport);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.entries.length, 2);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  const hits = searchVaultEntries(parsed.entries, 'danda', 'note');
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.id, 'n_1');
});
