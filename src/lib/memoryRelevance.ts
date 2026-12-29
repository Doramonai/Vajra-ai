/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Language-agnostic statistical & hybrid relevance engine for memory and file retrieval.
 * Uses Unicode-safe tokenization, corpus DF/IDF automatic filler suppression,
 * BM25-style length-normalized scoring, and strict admission/drop-off/Top-K gates.
 */

export interface MemoryRankOptions<T> {
  /** Optional vector/semantic similarity accessor returning [0, 1] when available. */
  getVectorSimilarity?: (item: T) => number | null | undefined;
  /** Minimum absolute score floor required to admit a chunk (default: 0.32). */
  minScore?: number;
  /** Relative drop-off ratio against the top-scoring chunk (default: 0.55). */
  relativeDropOff?: number;
  /** Hard Top-K cap on admitted chunks (default: 5, never exceeds 5). */
  maxResults?: number;
  /** Document frequency ratio above which a term is suppressed when N >= 5 (default: 0.45). */
  maxDfRatio?: number;
  /** BM25 term-frequency saturation parameter (default: 1.2). */
  k1?: number;
  /** BM25 document-length normalization parameter (default: 0.75). */
  b?: number;
  /** Minimum vector similarity required for pure-semantic recall without lexical match (default: 0.72). */
  minVectorOnlySimilarity?: number;
  /** Minimum query IDF coverage ratio required on short corpora where N < 5 (default: 0.45). */
  shortCorpusMinCoverage?: number;
}

export interface RankedMemoryResult<T> {
  item: T;
  score: number;
  lexicalScore: number;
  vectorSimilarity: number | null;
  matchedTerms: string[];
  coverageRatio: number;
}

/**
 * Unicode-safe normalization that preserves all Indic/Devanagari vowel matras
 * while removing zero-width joiners/non-joiners and folding combining nukta (\u093C).
 */
export function normalizeUnicodeText(raw: string): string {
  return String(raw || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u200C\u200D]/g, '')
    .normalize('NFD')
    .replace(/\u093C/g, '')
    .normalize('NFC');
}

/**
 * Extracts real word tokens across all scripts (Latin, Devanagari, Indic, CJK, Arabic, digits)
 * using Unicode property escapes so combining matras are never split or dropped.
 */
export function tokenizeUnicodeWords(raw: string): string[] {
  const normalized = normalizeUnicodeText(raw);
  if (!normalized) return [];
  const matches = normalized.match(/[\p{L}\p{M}\p{N}]+/gu);
  return matches ? matches.filter((t) => t.length > 0) : [];
}

function isSingleCharNonNumeric(token: string): boolean {
  return Array.from(token).length === 1 && !/^\d+$/.test(token);
}

/**
 * Extracts statistically salient query terms relative to a candidate corpus
 * using corpus DF/IDF suppression (zero hardcoded multilingual stop-word lists).
 */
export function extractSalientQueryTerms<T>(
  query: string,
  items: T[],
  getText: (item: T) => string,
  maxDfRatio = 0.45
): string[] {
  const uniqueQuery = Array.from(new Set(tokenizeUnicodeWords(query)));
  if (uniqueQuery.length === 0) return [];
  const N = items.length;
  if (N < 5) {
    return uniqueQuery.filter((t) => !isSingleCharNonNumeric(t));
  }
  const docSets = items.map((it) => new Set(tokenizeUnicodeWords(getText(it))));
  return uniqueQuery.filter((term) => {
    if (isSingleCharNonNumeric(term)) return false;
    let df = 0;
    for (const ds of docSets) {
      if (ds.has(term)) df++;
    }
    return df / N < maxDfRatio;
  });
}

/**
 * Ranks memory or file chunks with DF/IDF automatic stop-word suppression,
 * BM25-style length-normalized lexical scoring, optional vector fusion,
 * absolute floor, relative drop-off gate, and hard Top-K cap.
 */
export function rankMemoryPool<T>(
  query: string,
  items: T[],
  getText: (item: T) => string,
  options: MemoryRankOptions<T> = {}
): Array<RankedMemoryResult<T>> {
  const N = items.length;
  if (N === 0) return [];

  const uniqueQueryTokens = Array.from(new Set(tokenizeUnicodeWords(query)));
  if (uniqueQueryTokens.length === 0) return [];

  const minScore = options.minScore ?? 0.32;
  const relativeDropOff = options.relativeDropOff ?? 0.55;
  const maxResults = Math.min(5, Math.max(1, Math.floor(options.maxResults ?? 5)));
  const maxDfRatio = options.maxDfRatio ?? 0.45;
  const k1 = options.k1 ?? 1.2;
  const b = options.b ?? 0.75;
  const minVectorOnlySimilarity = options.minVectorOnlySimilarity ?? 0.72;
  const shortCorpusMinCoverage = options.shortCorpusMinCoverage ?? 0.45;

  const docTermFreqs: Array<Map<string, number>> = [];
  const docLens: number[] = [];
  let totalDocLen = 0;

  for (const item of items) {
    const tokens = tokenizeUnicodeWords(getText(item));
    const tf = new Map<string, number>();
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) || 0) + 1);
    }
    docTermFreqs.push(tf);
    docLens.push(tokens.length);
    totalDocLen += tokens.length;
  }

  const avgDocLen = Math.max(1, totalDocLen / N);

  // Compute corpus document frequency and smoothed IDF per unique query token
  const idfMap = new Map<string, number>();
  const dfRatioMap = new Map<string, number>();
  let totalQueryWeight = 0;

  for (const term of uniqueQueryTokens) {
    let df = 0;
    for (const tf of docTermFreqs) {
      if (tf.has(term)) df++;
    }
    const dfRatio = df / N;
    dfRatioMap.set(term, dfRatio);

    // Dynamic high-frequency filler suppression (zero manual stop-word lists)
    if (N >= 5 && dfRatio >= maxDfRatio) {
      idfMap.set(term, 0);
      continue;
    }

    const idf = Math.log((N + 1) / (df + 1)) + 1;
    idfMap.set(term, idf);

    if (!isSingleCharNonNumeric(term)) {
      totalQueryWeight += idf;
    }
  }

  const scored: Array<RankedMemoryResult<T>> = [];

  for (let i = 0; i < N; i++) {
    const item = items.at(i)!;
    const tf = docTermFreqs.at(i)!;
    const docLen = docLens.at(i)!;

    const rawVec = options.getVectorSimilarity?.(item);
    const vectorSimilarity =
      typeof rawVec === 'number' && Number.isFinite(rawVec) && rawVec > 0
        ? Math.min(1, Math.max(0, rawVec))
        : null;

    const matchedMultiOrNum: string[] = [];
    const matchedSingleHighIdf: string[] = [];
    let bm25Sum = 0;
    let matchedWeight = 0;
    let effectiveDenominator = totalQueryWeight;

    for (const term of uniqueQueryTokens) {
      const idf = idfMap.get(term) || 0;
      if (idf <= 0) continue;
      const freq = tf.get(term) || 0;
      if (freq <= 0) continue;

      if (isSingleCharNonNumeric(term)) {
        matchedSingleHighIdf.push(term);
        continue;
      }

      matchedMultiOrNum.push(term);
      matchedWeight += idf;
      const lengthNorm = 1 - b + b * (docLen / avgDocLen);
      bm25Sum += idf * ((freq * (k1 + 1)) / (freq + k1 * lengthNorm));
    }

    // Single-character non-numeric tokens only contribute if high-IDF AND paired with another matched term
    if (matchedMultiOrNum.length > 0 && matchedSingleHighIdf.length > 0) {
      for (const term of matchedSingleHighIdf) {
        const idf = idfMap.get(term) || 0;
        const freq = tf.get(term) || 0;
        if (idf > 0 && freq > 0 && (dfRatioMap.get(term) ?? 1) < maxDfRatio) {
          matchedWeight += idf;
          effectiveDenominator += idf;
          const lengthNorm = 1 - b + b * (docLen / avgDocLen);
          bm25Sum += idf * ((freq * (k1 + 1)) / (freq + k1 * lengthNorm));
        }
      }
    }

    const lexicalScore =
      effectiveDenominator > 0 ? Math.min(1, Math.max(0, bm25Sum / effectiveDenominator)) : 0;
    const coverageRatio =
      effectiveDenominator > 0 ? Math.min(1, Math.max(0, matchedWeight / effectiveDenominator)) : 0;

    let finalScore = lexicalScore;
    if (vectorSimilarity !== null) {
      const blended = 0.65 * lexicalScore + 0.35 * vectorSimilarity;
      const pureSemantic =
        matchedMultiOrNum.length === 0 && vectorSimilarity >= minVectorOnlySimilarity
          ? vectorSimilarity * 0.85
          : 0;
      finalScore = Math.max(blended, pureSemantic);
    }

    const passesSemanticOnly =
      vectorSimilarity !== null && vectorSimilarity >= minVectorOnlySimilarity;
    const passesLexicalEvidence =
      N < 5
        ? matchedMultiOrNum.length > 0 && coverageRatio >= shortCorpusMinCoverage
        : matchedMultiOrNum.length > 0;

    if (!passesSemanticOnly && !passesLexicalEvidence) continue;
    if (finalScore < minScore) continue;

    scored.push({
      item,
      score: Number(finalScore.toFixed(4)),
      lexicalScore: Number(lexicalScore.toFixed(4)),
      vectorSimilarity,
      matchedTerms: [...matchedMultiOrNum, ...(matchedMultiOrNum.length > 0 ? matchedSingleHighIdf : [])],
      coverageRatio: Number(coverageRatio.toFixed(4)),
    });
  }

  if (scored.length === 0) return [];

  scored.sort((a, b) => b.score - a.score);
  const topScore = scored[0].score;
  const dropOffThreshold = relativeDropOff * topScore;

  return scored.filter((entry) => entry.score >= dropOffThreshold).slice(0, maxResults);
}

export interface SessionTurnRecord {
  role: string;
  text: string;
}

export function selectRelevantSessionTurns<T extends SessionTurnRecord>(
  textPrompt: string,
  chronological: T[],
  options: { isExplicitRecall: boolean; maxTurns: number }
): {
  selected: T[];
  olderTurnsSummary: string;
} {
  if (chronological.length === 0) {
    return { selected: [], olderTurnsSummary: '' };
  }

  let candidateTurns: T[] = options.isExplicitRecall ? chronological : [];
  if (!options.isExplicitRecall) {
    const rankedTurns = rankMemoryPool(textPrompt, chronological, (m) => m.text, {
      maxResults: Math.min(5, Math.max(1, options.maxTurns)),
    });
    if (rankedTurns.length > 0) {
      candidateTurns = rankedTurns.map((entry) => entry.item);
    }
  }

  if (candidateTurns.length === 0 && !options.isExplicitRecall) {
    return { selected: [], olderTurnsSummary: '' };
  }

  const selected = candidateTurns.slice(-options.maxTurns);
  const selectedIds = new Set(selected);
  const olderTurns = chronological.filter((m) => !selectedIds.has(m));
  const olderTurnsSummary =
    olderTurns.length > 0
      ? olderTurns
          .slice(-6)
          .map((m) => `${m.role === 'user' ? 'U' : 'A'}: ${m.text.replace(/\s+/g, ' ').trim().slice(0, 75)}`)
          .join(' | ')
          .slice(0, 420)
      : '';

  return { selected, olderTurnsSummary };
}

