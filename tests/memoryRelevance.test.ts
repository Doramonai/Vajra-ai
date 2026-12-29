import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeUnicodeText,
  tokenizeUnicodeWords,
  rankMemoryPool,
  extractSalientQueryTerms,
  selectRelevantSessionTurns,
} from '../src/lib/memoryRelevance.ts';

interface MockMemoryChunk {
  id: string;
  text: string;
  similarity?: number;
}

const MIXED_CORPUS: MockMemoryChunk[] = [
  { id: 'm1', text: 'यह मेरे स्कूल के वार्षिक दिवस की योजना है और इसमें मंच की सजावट शामिल है।' },
  { id: 'm2', text: 'कल के मीटिंग में बजट की समीक्षा हुई और नई समय सीमा तय की गई।' },
  { id: 'm3', text: 'घर के बिजली बिल की अंतिम तिथि हर महीने की 15 तारीख होती है।' },
  { id: 'm4', text: 'रविवार के दिन परिवार के साथ खाना बनाने की सूची तैयार है।' },
  { id: 'm5', text: 'प्रोजेक्ट गरुड़ 2026 के लिए डेटाबेस माइग्रेशन आर्किटेक्चर डॉक्युमेंट तैयार है।' },
  { id: 'm6', text: 'सुबह की सैर और योग के बाद नाश्ते में दलिया लेना स्वास्थ्य के लिए अच्छा है।' },
  { id: 'm7', text: 'किताब के चौथे अध्याय के नोट्स परीक्षा की तैयारी में बहुत उपयोगी हैं।' },
  { id: 'm8', text: 'ऑफिस के लैपटॉप की बैटरी बदलने के लिए सर्विस सेंटर की अपॉइंटमेंट लेनी है।' },
  { id: 'm9', text: 'रेलवे टिकट की बुकिंग शुक्रवार के दिन सुबह 8 बजे खुलती है।' },
  { id: 'm10', text: 'अमित शर्मा ने इनवॉइस 4821 के भुगतान की पुष्टि ईमेल से भेजी है।' },
  { id: 'm11', text: 'गाड़ी के टायर प्रेशर और इंजन ऑयल की जांच हर दो महीने में जरूरी है।' },
  { id: 'm12', text: 'इस सप्ताहांत के लिए दोस्तों के साथ बैडमिंटन कोर्ट की बुकिंग तय है।' },
];

test('normalizeUnicodeText & tokenizeUnicodeWords preserve Devanagari matras and fold nukta/ZWJ', () => {
  const folded = normalizeUnicodeText('ज़रा फ़ाइल\u200D की जांच');
  assert.equal(folded, normalizeUnicodeText('जरा फाइल की जांच'));
  const tokens = tokenizeUnicodeWords('कल संगम विहार में क्या घटना हुई थी?');
  assert.deepEqual(tokens, ['कल', 'संगम', 'विहार', 'में', 'क्या', 'घटना', 'हुई', 'थी']);
});

test('high-frequency Hindi filler prompt returns 0 junk chunks via automatic DF/IDF suppression (zero stop-word list)', () => {
  const results = rankMemoryPool('के की है', MIXED_CORPUS, (c) => c.text);
  assert.equal(results.length, 0);

  const salient = extractSalientQueryTerms('के की है', MIXED_CORPUS, (c) => c.text);
  assert.deepEqual(salient, []);

  // Even when a couple of fillers appear in 25%-33% of a tiny 12-doc corpus, drop-off & floor bound noise tightly
  const sparseFillers = rankMemoryPool('के की का में है और लिए', MIXED_CORPUS, (c) => c.text);
  assert.ok(sparseFillers.length <= 3, `Expected <= 3 bounded results, got ${sparseFillers.length}`);
});

test('generic Hindi conversational prompt across 12 mixed chunks does NOT pull 12 junk chunks', () => {
  const results = rankMemoryPool('आज के लिए क्या योजना है बताओ', MIXED_CORPUS, (c) => c.text);
  assert.ok(results.length <= 2, `Expected <= 2 results, got ${results.length}`);
});

test('specific Hindi entity query retrieves the exact relevant chunk at rank #1', () => {
  const results = rankMemoryPool('प्रोजेक्ट गरुड़ 2026 माइग्रेशन', MIXED_CORPUS, (c) => c.text);
  assert.ok(results.length >= 1);
  assert.equal(results[0].item.id, 'm5');
  assert.ok(results.length <= 5);
});

test('specific person/number query retrieves exact matching chunk with high precision', () => {
  const results = rankMemoryPool('अमित शर्मा इनवॉइस 4821', MIXED_CORPUS, (c) => c.text);
  assert.equal(results.length, 1);
  assert.equal(results[0].item.id, 'm10');
});

test('short corpus (N < 5) enforces query coverage ratio without hardcoded stop-words', () => {
  const tiny: MockMemoryChunk[] = [
    { id: 's1', text: 'यह मेरे दोस्त का जन्मदिन है' },
    { id: 's2', text: 'quarterly tax filing receipt 9921' },
  ];
  const fillerOnly = rankMemoryPool('यह मेरे प्रोजेक्ट आर्किटेक्चर स्पेक्स हैं', tiny, (c) => c.text);
  assert.equal(fillerOnly.length, 0);
  const specific = rankMemoryPool('tax filing 9921', tiny, (c) => c.text);
  assert.equal(specific.length, 1);
  assert.equal(specific[0].item.id, 's2');
});

test('hybrid scoring admits strong pure-semantic vector match (>= 0.72) and enforces Top-5 cap', () => {
  const withVec: MockMemoryChunk[] = MIXED_CORPUS.map((m, i) => ({
    ...m,
    similarity: i === 4 ? 0.88 : 0.25,
  }));
  const results = rankMemoryPool('database architecture upgrade', withVec, (c) => c.text, {
    getVectorSimilarity: (c) => c.similarity ?? null,
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].item.id, 'm5');
});

test('unrelated generic Hindi query with !isExplicitRecall does NOT inject unrelated chronological turns or olderTurnsSummary', () => {
  const turns = [
    { role: 'user', text: 'कृपया इस सप्ताह का मौसम बताएं' },
    { role: 'assistant', text: 'आज दिल्ली में मौसम साफ रहेगा।' },
    { role: 'user', text: 'React hook useEffect कैसे काम करता है' },
    { role: 'assistant', text: 'useEffect साइड इफेक्ट्स चलाने के लिए उपयोग होता है।' },
    { role: 'user', text: 'बजट स्प्रेडशीट एक्सपोर्ट कर दो' },
  ];
  const { selected, olderTurnsSummary } = selectRelevantSessionTurns(
    'अच्छा ठीक है शुक्रिया',
    turns,
    { isExplicitRecall: false, maxTurns: 4 }
  );
  assert.equal(selected.length, 0);
  assert.equal(olderTurnsSummary, '');

  const explicit = selectRelevantSessionTurns('पहले क्या बात हुई थी', turns, {
    isExplicitRecall: true,
    maxTurns: 3,
  });
  assert.equal(explicit.selected.length, 3);
  assert.ok(explicit.olderTurnsSummary.length > 0);
});
