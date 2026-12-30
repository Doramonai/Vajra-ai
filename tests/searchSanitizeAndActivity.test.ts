import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeSearchQueryForNewsAndWeb } from '../server.ts';

test('sanitizeSearchQueryForNewsAndWeb preserves intact Devanagari matras for >120-char Hindi query', () => {
  const longHindiPrompt =
    'कृपया दिल्ली के द्वारका सेक्टर 16 बी भारत विहार में आरटीआई कार्यकर्ता शंभू झा की हत्या और पुलिस कार्रवाई का पूरा ताज़ा अपडेट बताओ';
  assert.ok(longHindiPrompt.length > 120, `Expected >120 chars, got ${longHindiPrompt.length}`);

  const sanitized = sanitizeSearchQueryForNewsAndWeb(longHindiPrompt);
  assert.ok(sanitized.length >= 20, `Expected substantive query, got "${sanitized}"`);

  // Every key Hindi word MUST keep its vowel matras & combining marks intact (no shredding!)
  for (const word of ['दिल्ली', 'द्वारका', 'सेक्टर', '16', 'भारत', 'विहार', 'आरटीआई', 'कार्यकर्ता', 'शंभू', 'हत्या', 'पुलिस', 'कार्रवाई']) {
    assert.ok(sanitized.includes(word), `Expected intact Hindi token "${word}" in "${sanitized}"`);
  }

  // Must not contain shredded consonant-only artifacts from missing \p{M}
  assert.equal(/\bपय\b|\bइव\b|\bसर\b|\bदल्ल\b|\bशभ\b/.test(sanitized), false);
});

test('sanitizeSearchQueryForNewsAndWeb selects meaningful topic clause on multi-question >120-char prompt', () => {
  const multiQ =
    'Please follow all formatting instructions carefully and write in clean bullet points. दिल्ली के द्वारका सेक्टर 16 बी भारत विहार में शंभू झा हत्याकांड की ताज़ा पुलिस जांच रिपोर्ट क्या है?';
  const sanitized = sanitizeSearchQueryForNewsAndWeb(multiQ);
  assert.ok(sanitized.includes('द्वारका'), `Expected substantive topic clause, got "${sanitized}"`);
  assert.ok(sanitized.includes('शंभू'), `Expected intact "शंभू", got "${sanitized}"`);
  assert.equal(sanitized.includes('formatting instructions'), false);
});

test('server.ts suppresses FX Activity noise without explicit pair and avoids duplicate search-tavily step', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.equal(serverSrc.includes("id: 'search-tavily'"), false, 'Duplicate search-tavily Activity step must be removed');
  assert.equal(serverSrc.includes('लाइव मुद्रा विनिमय दरें प्राप्त हुईं'), false, 'Noisy FX summary row must be suppressed');
  assert.equal(serverSrc.includes("₹N/A"), false, 'Must never print ₹N/A in Activity steps');
});
