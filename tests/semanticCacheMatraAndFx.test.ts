import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SemanticCacheManager } from '../src/lib/semanticCache.ts';

test('semanticCache normalizeQuery preserves Devanagari matras and prevents collisions', async () => {
  const cache = new SemanticCacheManager();
  cache.clear();

  // Distinct Hindi words sharing the exact same base consonants (क ल / म ल / क र / द न)
  const wordPairs: Array<[string, string]> = [
    ['काल', 'कील'],
    ['कल', 'कुल'],
    ['दिन', 'दीन'],
    ['नहीं', 'नहा'],
    ['बिना', 'बना'],
  ];

  for (const [a, b] of wordPairs) {
    const normA = cache.normalizeQuery(a);
    const normB = cache.normalizeQuery(b);
    assert.equal(normA.normalized, a, `Expected matras preserved for "${a}"`);
    assert.equal(normB.normalized, b, `Expected matras preserved for "${b}"`);
    assert.notEqual(
      normA.normalized,
      normB.normalized,
      `Expected "${a}" and "${b}" not to collide after normalization`
    );
  }

  // Punctuation should still be stripped without disturbing combining vowel signs
  const sentence = cache.normalizeQuery('भारत की राजधानी क्या है?');
  assert.equal(sentence.normalized, 'भारत की राजधानी क्या है');
  assert.deepEqual(
    sentence.tokens,
    ['क्या', 'की', 'भारत', 'राजधानी', 'है'].sort()
  );

  // Negated Hindi query must NOT match affirmative Hindi query sharing identical base consonants
  const scope = { userId: 'u-matra-1', workspaceId: 'ws-matra-1', searchEnabled: false };
  await cache.set('मुझे यह फाइल हटाना है', 'gemini-flash-latest', 'affirmative-response', scope);
  const negatedMiss = await cache.get('मुझे यह फाइल नहीं हटाना है', 'gemini-flash-latest', 0.85, scope);
  assert.equal(negatedMiss.hit, false, 'Expected Hindi negation polarity ("नहीं") to prevent cache collision');

  // Distinct Hindi nouns differing only by matra must NOT collide in semantic cache lookup
  await cache.set('दिन का तापमान क्या है', 'gemini-flash-latest', 'day-response', scope);
  const matraMiss = await cache.get('दीन का तापमान क्या है', 'gemini-flash-latest', 0.92, scope);
  assert.equal(matraMiss.hit, false, 'Expected "दिन" and "दीन" not to collide in cache lookup');
});

test('server.ts preserves \\p{M} in search compaction and never formats INR FX step as ₹N/A', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  assert.match(serverSrc, /\.replace\(\/\[\^\\p\{L\}\\p\{M\}\\p\{N\}\\s\.'"-]\/gu,\s*' '\)/);
  assert.equal(
    serverSrc.includes("₹${currData.rates.INR || 'N/A'}"),
    false,
    'server.ts must not print ₹N/A when INR is the base currency or missing from rates'
  );
  assert.match(serverSrc, /hasExplicitPair/);
});
