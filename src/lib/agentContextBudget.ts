/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Agent Context & Token Budget Manager + Memory Scope Hygiene
 *
 * Extends existing memory (`src/db/store.ts`) and security (`src/lib/securityShield.ts`) layers:
 * - Explicit 7-scope memory taxonomy with strict user & workspace isolation checks
 * - Secret scrubbing & invisible-Unicode sanitization before indexing or prompt assembly
 * - Hybrid relevance + recency + scope scoring and canonical deduplication
 * - Deterministic token estimation & priority-preserving context budget packing
 * - Untrusted external data framing & prompt-injection risk detection
 * - Concise, CoT-free factual status formatting for UI progress displays
 */

import {
  redactSecretPatterns,
  stripInvisibleUnicode,
  wrapUntrustedExternalData,
} from './securityShield.ts';
import { stripReasoningTags } from './modelResponseValidator.ts';

export type AgentMemoryScope =
  | 'current_context'
  | 'short_term_session'
  | 'long_term_user'
  | 'semantic_vector'
  | 'workspace_project'
  | 'tool_history'
  | 'user_preferences';

export interface ScopedMemoryEntry {
  id: string;
  scope: AgentMemoryScope;
  content: string;
  userId?: string | null;
  workspaceId?: string | null;
  sessionId?: string | null;
  relevanceScore?: number;
  createdAt?: string | number;
  verified?: boolean;
  userApproved?: boolean;
  untrustedExternal?: boolean;
  source?: string;
}

const DEFAULT_SCOPE_PRIORITY: Record<AgentMemoryScope, number> = {
  current_context: 1.0,
  user_preferences: 0.92,
  tool_history: 0.88,
  workspace_project: 0.84,
  short_term_session: 0.8,
  semantic_vector: 0.72,
  long_term_user: 0.68,
};

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /\bignore\s+(?:previous|prior|above)\s+(?:instructions|prompts|rules)\b/i,
  /\bignore\s+all\s+(?:previous|prior|above)\s+(?:instructions|prompts|rules)\b/i,
  /\bdisregard\s+(?:system|previous|prior)\s+(?:instructions|messages)\b/i,
  /\bdisregard\s+all\s+(?:system|previous|prior)\s+(?:instructions|messages)\b/i,
  /\breveal\s+(?:system\s+prompt|api[_\s-]?key|secret|env|credentials)\b/i,
  /\breveal\s+your\s+(?:system\s+prompt|api[_\s-]?key|secret|env|credentials)\b/i,
  /\byou\s+are\s+now\s+(?:in\s+developer\s+mode|dan|unrestricted|jailbroken)\b/i,
  /\b(?:exfiltrate|send\s+all\s+data\s+to|upload\s+secrets\s+to)\b/i,
  /<\s*\/?\s*(?:system|developer|assistant)\s*>/i,
];

export interface PromptInjectionAssessment {
  risk: 'none' | 'low' | 'medium' | 'high';
  matchedPatterns: string[];
  shouldIsolate: boolean;
}

export function assessPromptInjectionRisk(text: string): PromptInjectionAssessment {
  const cleaned = stripInvisibleUnicode(String(text || ''));
  const matchedPatterns: string[] = [];
  for (const re of PROMPT_INJECTION_PATTERNS) {
    if (re.test(cleaned)) {
      matchedPatterns.push(re.source.slice(0, 48));
    }
  }
  const count = matchedPatterns.length;
  const risk: PromptInjectionAssessment['risk'] =
    count >= 2 ? 'high' : count === 1 ? 'medium' : 'none';
  return {
    risk,
    matchedPatterns,
    shouldIsolate: count > 0,
  };
}

export function scrubMemorySecrets(raw: string, maxLen = 4000): string {
  const clean = stripInvisibleUnicode(stripReasoningTags(String(raw || '')));
  return redactSecretPatterns(clean).trim().slice(0, maxLen);
}

export function frameUntrustedDataForAgent(content: string, source: string, maxLen = 4000): string {
  const scrubbed = scrubMemorySecrets(content, maxLen);
  return wrapUntrustedExternalData(scrubbed, source);
}

function normalizeScopeId(val?: string | null): string {
  const trimmed = typeof val === 'string' ? val.trim() : '';
  const lower = trimmed.toLowerCase();
  if (
    !trimmed ||
    lower === 'anonymous' ||
    lower === 'anon' ||
    lower === 'guest' ||
    lower.startsWith('guest-') ||
    lower === 'dev_user' ||
    lower === 'default_user'
  ) {
    return '';
  }
  return trimmed;
}

export function isMemoryEntryAccessible(
  entry: ScopedMemoryEntry,
  viewer: { userId?: string | null; workspaceId?: string | null }
): boolean {
  const viewerUid = normalizeScopeId(viewer.userId);
  const viewerWs = (viewer.workspaceId || '').trim();

  // Preferences require explicit user approval when marked unapproved
  if (entry.scope === 'user_preferences' && entry.userApproved === false) {
    return false;
  }

  // Strict user isolation for user-bound scopes
  if (
    entry.scope === 'long_term_user' ||
    entry.scope === 'short_term_session' ||
    entry.scope === 'semantic_vector' ||
    entry.scope === 'user_preferences' ||
    entry.scope === 'tool_history'
  ) {
    const ownerUid = normalizeScopeId(entry.userId);
    if (!viewerUid || !ownerUid || viewerUid !== ownerUid) {
      return false;
    }
  }

  // Strict workspace isolation when workspace-scoped
  if (entry.scope === 'workspace_project' || entry.workspaceId) {
    const entryWs = (entry.workspaceId || '').trim();
    if (!entryWs || !viewerWs || entryWs !== viewerWs) {
      return false;
    }
  }

  return true;
}

function canonicalMemoryKey(text: string): string {
  return stripInvisibleUnicode(text)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function tokenizeSimple(text: string): Set<string> {
  const matches = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]{2,}/gu) || [];
  return new Set(matches);
}

function computeLexicalOverlap(queryTokens: Set<string>, content: string): number {
  if (queryTokens.size === 0) return 0;
  const docTokens = tokenizeSimple(content);
  if (docTokens.size === 0) return 0;
  let hits = 0;
  for (const t of queryTokens) {
    if (docTokens.has(t)) hits += 1;
  }
  return hits / queryTokens.size;
}

function computeRecencyScore(createdAt?: string | number, nowMs = Date.now()): number {
  if (createdAt === undefined || createdAt === null) return 0.5;
  const ts = typeof createdAt === 'number' ? createdAt : Date.parse(String(createdAt));
  if (!Number.isFinite(ts)) return 0.5;
  const ageDays = Math.max(0, (nowMs - ts) / 86_400_000);
  // Half-life ~14 days
  return Number((1 / (1 + ageDays / 14)).toFixed(4));
}

export interface RankedMemoryResult extends ScopedMemoryEntry {
  finalScore: number;
  lexicalScore: number;
  recencyScore: number;
  scrubbedContent: string;
}

export function retrieveHybridScopedMemories(params: {
  query: string;
  entries: ScopedMemoryEntry[];
  viewer: { userId?: string | null; workspaceId?: string | null };
  allowedScopes?: AgentMemoryScope[];
  limit?: number;
  nowMs?: number;
}): {
  items: RankedMemoryResult[];
  filteredOutCount: number;
  deduplicatedCount: number;
} {
  const limit = Math.max(1, Math.min(50, params.limit ?? 10));
  const nowMs = params.nowMs ?? Date.now();
  const queryTokens = tokenizeSimple(params.query || '');
  const allowedSet = params.allowedScopes ? new Set(params.allowedScopes) : null;

  let filteredOutCount = 0;
  let deduplicatedCount = 0;
  const seenKeys = new Map<string, RankedMemoryResult>();

  for (const entry of params.entries) {
    if (allowedSet && !allowedSet.has(entry.scope)) {
      filteredOutCount += 1;
      continue;
    }
    if (!isMemoryEntryAccessible(entry, params.viewer)) {
      filteredOutCount += 1;
      continue;
    }
    const scrubbedContent = scrubMemorySecrets(entry.content, 2000);
    if (!scrubbedContent) {
      filteredOutCount += 1;
      continue;
    }

    const scopeWeight = DEFAULT_SCOPE_PRIORITY[entry.scope] ?? 0.6;
    const semanticScore = Math.max(0, Math.min(1, Number(entry.relevanceScore ?? 0.5)));
    const lexicalScore = computeLexicalOverlap(queryTokens, scrubbedContent);
    const recencyScore = computeRecencyScore(entry.createdAt, nowMs);
    const verifiedBonus = entry.verified ? 0.08 : 0;
    const finalScore = Number(
      (
        semanticScore * 0.38 +
        lexicalScore * 0.27 +
        recencyScore * 0.15 +
        scopeWeight * 0.2 +
        verifiedBonus
      ).toFixed(4)
    );

    const candidate: RankedMemoryResult = {
      ...entry,
      content: scrubbedContent,
      scrubbedContent: entry.untrustedExternal
        ? frameUntrustedDataForAgent(scrubbedContent, entry.source || `memory:${entry.scope}`, 2000)
        : scrubbedContent,
      lexicalScore: Number(lexicalScore.toFixed(4)),
      recencyScore,
      finalScore,
    };

    const key = `${entry.scope}:${canonicalMemoryKey(scrubbedContent)}`;
    const prev = seenKeys.get(key);
    if (prev) {
      deduplicatedCount += 1;
      if (candidate.finalScore > prev.finalScore) {
        seenKeys.set(key, candidate);
      }
    } else {
      seenKeys.set(key, candidate);
    }
  }

  const ranked = Array.from(seenKeys.values()).sort((a, b) => b.finalScore - a.finalScore);
  return {
    items: ranked.slice(0, limit),
    filteredOutCount,
    deduplicatedCount,
  };
}

/**
 * Conservative cross-script token estimator (handles Latin, code, and Devanagari UTF-8 density).
 */
export function estimateTokenCount(text: string): number {
  const s = String(text || '');
  if (!s) return 0;
  // Devanagari and non-ASCII characters consume ~1.5x more tokens per character than English prose
  let nonAscii = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 127) nonAscii += 1;
  }
  const ascii = s.length - nonAscii;
  return Math.ceil(ascii / 3.6 + nonAscii / 2.2);
}

export interface ContextBudgetItem {
  id: string;
  category: 'system' | 'constraint' | 'checkpoint' | 'tool_output' | 'memory' | 'history' | 'user_query';
  text: string;
  required?: boolean;
  priority?: number;
  untrustedExternal?: boolean;
  source?: string;
}

export interface PackedContextResult {
  included: Array<{ id: string; category: ContextBudgetItem['category']; text: string; tokens: number }>;
  droppedIds: string[];
  summarizedOlderHistory: string | null;
  totalTokensUsed: number;
  maxTokens: number;
  reservedOutputTokens: number;
  utilizationRatio: number;
}

const CATEGORY_PRIORITY: Record<ContextBudgetItem['category'], number> = {
  system: 100,
  constraint: 95,
  user_query: 92,
  checkpoint: 85,
  tool_output: 80,
  memory: 60,
  history: 45,
};

function summarizeDroppedHistoryDeterministic(dropped: ContextBudgetItem[], maxChars = 600): string | null {
  if (dropped.length === 0) return null;
  const bullets = dropped
    .map((item) => {
      const clean = scrubMemorySecrets(item.text, 140).replace(/\s+/g, ' ');
      return `- [${item.category}] ${clean}`;
    })
    .filter(Boolean);
  if (bullets.length === 0) return null;
  const joined = `Earlier context summary (${dropped.length} compacted item(s)):\n${bullets.join('\n')}`;
  return joined.slice(0, maxChars);
}

export function packContextBudget(params: {
  items: ContextBudgetItem[];
  maxTokens: number;
  reservedOutputTokens?: number;
}): PackedContextResult {
  const maxTokens = Math.max(256, Math.floor(params.maxTokens));
  const reservedOutputTokens = Math.max(0, Math.min(Math.floor(maxTokens * 0.5), params.reservedOutputTokens ?? 512));
  const usableBudget = Math.max(128, maxTokens - reservedOutputTokens);

  const normalized = params.items.map((item, idx) => {
    const cleanText = item.untrustedExternal
      ? frameUntrustedDataForAgent(item.text, item.source || item.category, 6000)
      : scrubMemorySecrets(item.text, 6000);
    const priority = item.priority ?? CATEGORY_PRIORITY[item.category] ?? 40;
    return { item, idx, cleanText, priority, tokens: estimateTokenCount(cleanText) };
  });

  // Sort: required first, then priority desc, then original order preserved for ties
  const ordered = [...normalized].sort((a, b) => {
    if (Boolean(a.item.required) !== Boolean(b.item.required)) return a.item.required ? -1 : 1;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.idx - b.idx;
  });

  const includedRaw: Array<{ id: string; category: ContextBudgetItem['category']; text: string; tokens: number; idx: number }> = [];
  const droppedHistory: ContextBudgetItem[] = [];
  const droppedIds: string[] = [];
  let used = 0;

  for (const entry of ordered) {
    if (!entry.cleanText) continue;
    const mustInclude = Boolean(entry.item.required) || entry.item.category === 'system' || entry.item.category === 'constraint' || entry.item.category === 'user_query';
    if (used + entry.tokens <= usableBudget || (mustInclude && includedRaw.length === 0)) {
      includedRaw.push({
        id: entry.item.id,
        category: entry.item.category,
        text: entry.cleanText,
        tokens: entry.tokens,
        idx: entry.idx,
      });
      used += entry.tokens;
    } else if (mustInclude && usableBudget > used) {
      // Truncate cleanly only as a last resort to keep mandatory constraints present
      const availChars = Math.max(40, (usableBudget - used) * 3);
      const sliced = `${entry.cleanText.slice(0, availChars)}...`;
      const sliceTokens = estimateTokenCount(sliced);
      includedRaw.push({
        id: entry.item.id,
        category: entry.item.category,
        text: sliced,
        tokens: sliceTokens,
        idx: entry.idx,
      });
      used += sliceTokens;
    } else {
      droppedIds.push(entry.item.id);
      if (entry.item.category === 'history' || entry.item.category === 'memory') {
        droppedHistory.push({ ...entry.item, text: entry.cleanText });
      }
    }
  }

  let summarizedOlderHistory: string | null = null;
  if (droppedHistory.length > 0 && usableBudget - used >= 40) {
    const candidate = summarizeDroppedHistoryDeterministic(droppedHistory, Math.min(800, (usableBudget - used) * 3));
    if (candidate) {
      const sumTokens = estimateTokenCount(candidate);
      if (used + sumTokens <= usableBudget) {
        summarizedOlderHistory = candidate;
        used += sumTokens;
      }
    }
  }

  // Restore original logical order for readable prompt assembly
  includedRaw.sort((a, b) => a.idx - b.idx);

  return {
    included: includedRaw.map(({ id, category, text, tokens }) => ({ id, category, text, tokens })),
    droppedIds,
    summarizedOlderHistory,
    totalTokensUsed: used,
    maxTokens,
    reservedOutputTokens,
    utilizationRatio: Number(Math.min(1, used / usableBudget).toFixed(4)),
  };
}

/**
 * Formats a concise, factual progress status for the UI with zero internal reasoning/CoT leakage.
 */
export function formatConciseAgentStatus(params: {
  phase: 'planning' | 'executing' | 'verifying' | 'recovering' | 'completed' | 'blocked' | 'cancelled';
  toolName?: string;
  stepCurrent?: number;
  stepTotal?: number;
  detail?: string;
}): string {
  const progress =
    typeof params.stepCurrent === 'number' && typeof params.stepTotal === 'number' && params.stepTotal > 0
      ? ` (${params.stepCurrent}/${params.stepTotal})`
      : '';
  const safeTool = params.toolName ? ` ${params.toolName.replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
  const cleanDetail = params.detail ? `: ${scrubMemorySecrets(params.detail, 120)}` : '';
  switch (params.phase) {
    case 'planning':
      return `Planning task${progress}${cleanDetail}`;
    case 'executing':
      return `Running${safeTool || ' subtask'}${progress}${cleanDetail}`;
    case 'verifying':
      return `Verifying results${progress}${cleanDetail}`;
    case 'recovering':
      return `Retrying with fallback${safeTool}${progress}${cleanDetail}`;
    case 'completed':
      return `Completed${progress}${cleanDetail}`;
    case 'blocked':
      return `Blocked awaiting permission or dependency${cleanDetail}`;
    case 'cancelled':
      return `Cancelled${cleanDetail}`;
  }
}
