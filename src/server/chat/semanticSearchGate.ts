/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Two-Gate Semantic Search Protection (Fail-Closed for Paid Credits):
 *   Gate 1 — User toggles (Tavily, Exa AI, Firecrawl v2, Bright Data SERP) grant PERMISSION only.
 *   Gate 2 — Pure semantic AI classifier confirms live web search is genuinely required.
 *
 * Paid credit-based providers MUST fail closed: if Gate 2 returns false, null,
 * times out, errors, or yields invalid/malformed output, 0 paid calls are made.
 * Zero keyword lists, zero stop-word lists, zero regex word-matching.
 */

export interface PaidSearchToggles {
  searchEnabled: boolean; // Tavily
  exaEnabled: boolean; // Exa AI
  firecrawlEnabled: boolean; // Firecrawl v2
  brightDataEnabled: boolean; // Bright Data SERP
}

export interface SemanticNeedSearchGateInput {
  needsLiveWebSearch: boolean;
  reason: string;
  valid: boolean;
  source: 'llm_router' | 'decision_engine' | 'fail_closed' | 'explicit_user_action';
}

export interface TwoGateSearchDecision {
  gate1AnyPaidToggleOn: boolean;
  gate2NeedsLiveSearch: boolean;
  gate2Valid: boolean;
  shouldRunPaidSearch: boolean;
  shouldAttachSearchTools: boolean;
  shouldRunFreeAutoSearch: boolean;
  allowTavily: boolean;
  allowExa: boolean;
  allowFirecrawl: boolean;
  allowBrightData: boolean;
  enabledPaidProviderLabels: string[];
  reason: string;
}

export interface SemanticRouteGateCandidate {
  route: 'OFFLINE_LLM' | 'WIKIPEDIA' | 'WEB_SEARCH';
  needsLiveWebSearch?: boolean;
  needSearchReason?: string;
  isCasualChat?: boolean;
  searchPlan?: {
    needLiveSearch?: boolean;
  };
}

function sanitizeGateReason(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 140);
  return cleaned.length > 0 ? cleaned : fallback;
}

function extractFirstJsonObject(rawText: string): Record<string, unknown> | null {
  if (typeof rawText !== 'string') return null;
  const withoutThink = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const unwrapped = withoutThink
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = unwrapped.indexOf('{');
  const lastBrace = unwrapped.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(unwrapped.slice(firstBrace, lastBrace + 1));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Strictly parses a raw JSON response from the semantic Need-Search classifier.
 * Fails CLOSED on any malformed, missing, or ambiguous output.
 */
export function parseSemanticNeedSearchGateJson(rawText: string): SemanticNeedSearchGateInput {
  const obj = extractFirstJsonObject(rawText);
  if (!obj) {
    return {
      needsLiveWebSearch: false,
      valid: false,
      source: 'fail_closed',
      reason: 'Malformed or non-JSON semantic gate output — failing closed (0 credits used).',
    };
  }

  const route = obj.route;
  const hasValidRoute =
    route === 'OFFLINE_LLM' || route === 'WIKIPEDIA' || route === 'WEB_SEARCH';
  const hasExplicitBool = typeof obj.needsLiveWebSearch === 'boolean';
  const hasLegacyBool = typeof obj.needLiveSearch === 'boolean';

  if (!hasExplicitBool && !hasValidRoute) {
    return {
      needsLiveWebSearch: false,
      valid: false,
      source: 'fail_closed',
      reason: 'Missing semantic search classification fields — failing closed (0 credits used).',
    };
  }

  const isCasualOffline = route === 'OFFLINE_LLM' && obj.isCasualChat === true;
  let needsLiveWebSearch = false;
  if (isCasualOffline) {
    needsLiveWebSearch = false;
  } else if (hasExplicitBool) {
    needsLiveWebSearch = obj.needsLiveWebSearch === true;
  } else if (hasLegacyBool) {
    needsLiveWebSearch = obj.needLiveSearch === true;
  } else {
    needsLiveWebSearch = route === 'WEB_SEARCH';
  }

  const fallbackReason = needsLiveWebSearch
    ? 'Semantic classifier confirmed live web search is required.'
    : 'Semantic classifier determined live web search is not needed.';

  return {
    needsLiveWebSearch,
    valid: true,
    source: 'llm_router',
    reason: sanitizeGateReason(obj.reason, fallbackReason),
  };
}

/**
 * Converts a SemanticLiveRouteDecision (or null/undefined on timeout/error)
 * into a fail-closed Gate 2 input.
 */
export function evaluateSemanticRouteForSearchGate(
  decision: SemanticRouteGateCandidate | null | undefined,
  options?: { explicitlyBlockedReason?: string }
): SemanticNeedSearchGateInput {
  if (!decision) {
    return {
      needsLiveWebSearch: false,
      valid: false,
      source: 'fail_closed',
      reason: sanitizeGateReason(
        options?.explicitlyBlockedReason,
        'Semantic live-search gate timed out or returned no confirmation — failing closed (0 credits used).'
      ),
    };
  }

  const isCasualOffline = decision.route === 'OFFLINE_LLM' && decision.isCasualChat === true;
  let needsLiveWebSearch = false;
  if (isCasualOffline) {
    needsLiveWebSearch = false;
  } else if (typeof decision.needsLiveWebSearch === 'boolean') {
    needsLiveWebSearch = decision.needsLiveWebSearch;
  } else if (typeof decision.searchPlan?.needLiveSearch === 'boolean') {
    needsLiveWebSearch = decision.searchPlan.needLiveSearch;
  } else {
    needsLiveWebSearch = decision.route === 'WEB_SEARCH';
  }

  const fallbackReason = needsLiveWebSearch
    ? 'Semantic classifier confirmed live web search is required.'
    : 'Semantic classifier determined no live web search is needed.';

  return {
    needsLiveWebSearch,
    valid: true,
    source: 'llm_router',
    reason: sanitizeGateReason(decision.needSearchReason, fallbackReason),
  };
}

/**
 * Evaluates Two-Gate Search Permission:
 *   - Gate 1: paid toggle ON = permission only
 *   - Gate 2: semantic classifier confirmed needsLiveWebSearch === true (strict fail-closed)
 */
export function evaluateTwoGateSearchPermission(params: {
  toggles: PaidSearchToggles;
  gate: SemanticNeedSearchGateInput | null | undefined;
  isCasualTurn?: boolean;
  explicitUserSearchAction?: boolean;
}): TwoGateSearchDecision {
  const { toggles, gate, isCasualTurn = false, explicitUserSearchAction = false } = params;

  const searchEnabled = toggles.searchEnabled === true;
  const exaEnabled = toggles.exaEnabled === true;
  const firecrawlEnabled = toggles.firecrawlEnabled === true;
  const brightDataEnabled = toggles.brightDataEnabled === true;

  const enabledPaidProviderLabels: string[] = [];
  if (searchEnabled) enabledPaidProviderLabels.push('Tavily');
  if (exaEnabled) enabledPaidProviderLabels.push('Exa AI');
  if (firecrawlEnabled) enabledPaidProviderLabels.push('Firecrawl v2');
  if (brightDataEnabled) enabledPaidProviderLabels.push('Bright Data SERP');

  const gate1AnyPaidToggleOn = enabledPaidProviderLabels.length > 0;
  const gate2Valid = explicitUserSearchAction
    ? true
    : Boolean(gate && gate.valid === true);

  // Strict fail-closed Gate 2:
  // Casual turns NEVER trigger web search; invalid/null/error/timeout gates NEVER trigger paid search.
  const gate2NeedsLiveSearch = explicitUserSearchAction
    ? !isCasualTurn
    : Boolean(!isCasualTurn && gate && gate.valid === true && gate.needsLiveWebSearch === true);

  const shouldRunPaidSearch = gate1AnyPaidToggleOn && gate2NeedsLiveSearch;
  const shouldAttachSearchTools = gate2NeedsLiveSearch;
  const shouldRunFreeAutoSearch = !gate1AnyPaidToggleOn && gate2NeedsLiveSearch;

  const fallbackReason = isCasualTurn
    ? 'Casual conversation turn — live web search skipped (0 credits used).'
    : !gate2Valid
    ? 'Semantic search gate did not confirm live web search — failing closed (0 credits used).'
    : gate2NeedsLiveSearch
    ? 'Semantic search gate confirmed live web search is required.'
    : 'Semantic search gate determined request does not require live web search (0 credits used).';

  return {
    gate1AnyPaidToggleOn,
    gate2NeedsLiveSearch,
    gate2Valid,
    shouldRunPaidSearch,
    shouldAttachSearchTools,
    shouldRunFreeAutoSearch,
    allowTavily: shouldRunPaidSearch && searchEnabled,
    allowExa: shouldRunPaidSearch && exaEnabled,
    allowFirecrawl: shouldRunPaidSearch && firecrawlEnabled,
    allowBrightData: shouldRunPaidSearch && brightDataEnabled,
    enabledPaidProviderLabels,
    reason: sanitizeGateReason(gate?.reason, fallbackReason),
  };
}
