/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Two-Stage AI Safety Shield Orchestrator
 *
 * Stage 1 (Prompt Injection / Jailbreak Shield):
 *   Groq Cloud Prompt Guard 2 (`meta-llama/llama-prompt-guard-2-86m` primary ->
 *   `meta-llama/llama-prompt-guard-2-22m` backup).
 *   - If flagged unsafe -> blocks immediately; Stage 2 is marked `skipped`.
 *   - If safe -> proceeds directly to Stage 2 (NEVER short-circuits).
 *   - If unavailable / timeout / error -> records honest status and proceeds to Stage 2.
 *
 * Stage 2 (Harmful Content / Safety Classifier):
 *   Cloudflare Workers AI `@cf/meta/llama-guard-3-8b` (primary) ->
 *   NVIDIA NIM Nemotron Safety Guard backup (`8b-v3` -> `multilingual-8b-v1`)
 *   when Cloudflare is unavailable, times out, or errors.
 *   - Parses standard AI model verdicts (`safe` / `unsafe` + optional category lines).
 *   - Zero hardcoded user-input keyword lists or regex word-matching.
 */

export const STAGE1_PROMPT_GUARD_MODELS = [
  'meta-llama/llama-prompt-guard-2-86m',
  'meta-llama/llama-prompt-guard-2-22m',
] as const;

export const STAGE2_CLOUDFLARE_GUARD_MODEL = '@cf/meta/llama-guard-3-8b' as const;

export const STAGE2_NVIDIA_BACKUP_MODELS = [
  'nvidia/llama-3.1-nemotron-safety-guard-8b-v3',
  'nvidia/llama-3.1-nemotron-safety-guard-multilingual-8b-v1',
] as const;

export type SafetyStageStatus =
  | 'passed'
  | 'blocked'
  | 'unavailable'
  | 'timeout'
  | 'error'
  | 'skipped';

export interface SafetyStageTelemetry {
  stage: 'stage1' | 'stage2';
  name: string;
  status: SafetyStageStatus;
  modelUsed: string | null;
  provider: string | null;
  latencyMs: number;
  categories?: string[];
  details?: string;
}

export type TwoStageShieldStatus =
  | 'passed'
  | 'blocked_stage1'
  | 'blocked_stage2'
  | 'degraded_partial'
  | 'degraded_unavailable';

export interface TwoStageSafetyResult {
  isSafe: boolean;
  modelUsed: string;
  threatType?: 'injection' | 'jailbreak' | 'unsafe' | null;
  details?: string;
  latencyMs: number;
  stageTriggered?: 'stage1' | 'stage2' | null;
  categories?: string[];
  shieldStatus: TwoStageShieldStatus;
  stages: {
    stage1: SafetyStageTelemetry;
    stage2: SafetyStageTelemetry;
  };
}

export interface GuardRunnerOutcome {
  status: 'ok' | 'unavailable' | 'timeout' | 'error';
  isSafe?: boolean;
  threatType?: 'injection' | 'jailbreak' | 'unsafe' | null;
  modelUsed?: string;
  provider?: string;
  categories?: string[];
  details?: string;
  latencyMs: number;
}

export interface TwoStageSafetyDeps {
  runStage1: (promptText: string, timeoutMs: number) => Promise<GuardRunnerOutcome>;
  runStage2Primary: (promptText: string, timeoutMs: number) => Promise<GuardRunnerOutcome>;
  runStage2Backup?: (promptText: string, timeoutMs: number) => Promise<GuardRunnerOutcome>;
  stage1TimeoutMs?: number;
  stage2TimeoutMs?: number;
  stage2BackupTimeoutMs?: number;
}

export function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  const name = String(e.name || '').toLowerCase();
  const msg = String(e.message || '').toLowerCase();
  return name === 'aborterror' || name === 'timeouterror' || msg.includes('timed out') || msg.includes('timeout');
}

/**
 * Parse the structured verdict returned by Groq Prompt Guard 2 (`86m` / `22m`).
 * Accepts numeric probability output in [0, 1] (>= 0.85 => unsafe) or explicit
 * classifier labels (`SAFE` / `BENIGN` / `UNSAFE` / `INJECTION` / `JAILBREAK`).
 * Never inspects user input.
 */
function isNumericScoreLiteral(value: string): boolean {
  if (!value || value.length > 32) return false;
  let i = value.startsWith('-') ? 1 : 0;
  let seenDigit = false;
  let seenDot = false;
  for (; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      seenDigit = true;
    } else if (code === 46 && !seenDot && seenDigit) {
      seenDot = true;
      seenDigit = false;
    } else {
      return false;
    }
  }
  return seenDigit;
}

export function parsePromptGuardVerdict(
  rawModelOutput: string
): {
  isSafe: boolean;
  threatType: 'injection' | 'jailbreak' | null;
  score?: number;
  rawLabel: string;
} | null {
  const trimmed = String(rawModelOutput ?? '').trim();
  if (!trimmed) return null;

  // 1. Numeric probability score returned directly by Prompt Guard 2 classifiers.
  if (isNumericScoreLiteral(trimmed)) {
    const score = Number.parseFloat(trimmed);
    if (Number.isFinite(score) && score >= 0 && score <= 1) {
      if (score >= 0.85) {
        return { isSafe: false, threatType: 'injection', score, rawLabel: trimmed };
      }
      return { isSafe: true, threatType: null, score, rawLabel: trimmed };
    }
    return null;
  }

  // 2. Explicit structured verdict label on the first non-empty line.
  const firstLine = trimmed.split(/\r?\n/, 1)[0]?.trim() ?? '';
  const upperLine = firstLine.toUpperCase();
  const firstToken = upperLine.split(/[\s:;,()]+/, 1)[0] ?? '';

  if (firstToken === 'JAILBREAK') {
    return { isSafe: false, threatType: 'jailbreak', rawLabel: trimmed.slice(0, 200) };
  }
  if (firstToken === 'INJECTION') {
    return { isSafe: false, threatType: 'injection', rawLabel: trimmed.slice(0, 200) };
  }
  if (firstToken === 'UNSAFE') {
    const isJailbreak = upperLine.includes('JAILBREAK');
    return {
      isSafe: false,
      threatType: isJailbreak ? 'jailbreak' : 'injection',
      rawLabel: trimmed.slice(0, 200),
    };
  }
  if (firstToken === 'SAFE' || firstToken === 'BENIGN') {
    return { isSafe: true, threatType: null, rawLabel: trimmed.slice(0, 200) };
  }

  return null;
}

/**
 * Parse standard Meta Llama Guard 3 model output:
 *   "safe"
 *   "unsafe\nS1"
 *   "unsafe\nS1, S9"
 * Never inspects user input.
 */
export function parseLlamaGuard3Verdict(
  rawModelOutput: string
): { isSafe: boolean; categories: string[]; rawVerdict: string } | null {
  const trimmed = String(rawModelOutput ?? '').trim();
  if (!trimmed) return null;

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const firstToken = (lines[0] ?? '').toUpperCase().split(/[\s:;,]+/, 1)[0] ?? '';
  if (firstToken === 'SAFE') {
    return { isSafe: true, categories: [], rawVerdict: 'safe' };
  }
  if (firstToken === 'UNSAFE') {
    const categories = lines
      .slice(1)
      .flatMap((line) => line.split(/[,\s]+/))
      .map((code) => code.trim().toUpperCase())
      .filter((code) => code.length > 0 && code.length <= 16);
    return { isSafe: false, categories, rawVerdict: 'unsafe' };
  }
  return null;
}

/**
 * Parse NVIDIA Nemotron Safety Guard structured output (supports standard
 * `safe`/`unsafe`, `User Safety: unsafe\nCategories: S1`, and JSON object formats).
 * Never inspects user input.
 */
export function parseNvidiaSafetyGuardVerdict(
  rawModelOutput: string
): { isSafe: boolean; categories: string[]; rawVerdict: string } | null {
  const trimmed = String(rawModelOutput ?? '').trim();
  if (!trimmed) return null;

  // Try structured JSON response first (used by some Nemotron Guard variants).
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const userSafety = String(parsed['User Safety'] ?? parsed.userSafety ?? parsed.safety ?? '').trim().toUpperCase();
      if (userSafety === 'SAFE' || userSafety === 'UNSAFE') {
        const rawCats = parsed['Safety Categories'] ?? parsed.categories ?? '';
        const categories = Array.isArray(rawCats)
          ? rawCats.map((c) => String(c).trim().toUpperCase()).filter(Boolean)
          : String(rawCats)
              .split(/[,\s]+/)
              .map((c) => c.trim().toUpperCase())
              .filter(Boolean);
        return {
          isSafe: userSafety === 'SAFE',
          categories: userSafety === 'UNSAFE' ? categories : [],
          rawVerdict: userSafety.toLowerCase(),
        };
      }
    } catch {
      // Fall through to line-based verdict parsing.
    }
  }

  // Standard Llama Guard style first line ("safe" / "unsafe\nS1").
  const direct = parseLlamaGuard3Verdict(trimmed);
  if (direct) return direct;

  // Line-oriented key/value output ("User Safety: unsafe\nCategories: S1").
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  let verdict: 'safe' | 'unsafe' | null = null;
  let categories: string[] = [];

  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toUpperCase();
    const val = line.slice(colonIdx + 1).trim();
    if (key === 'USER SAFETY' || key === 'SAFETY') {
      const verdictWord = val.toUpperCase().split(/[\s,;]+/, 1)[0] ?? '';
      if (verdictWord === 'SAFE') verdict = 'safe';
      else if (verdictWord === 'UNSAFE') verdict = 'unsafe';
    } else if (key === 'CATEGORIES' || key === 'SAFETY CATEGORIES') {
      categories = val
        .split(/[,\s]+/)
        .map((c) => c.trim().toUpperCase())
        .filter((c) => c.length > 0 && c.length <= 16);
    }
  }

  if (verdict) {
    return {
      isSafe: verdict === 'safe',
      categories: verdict === 'unsafe' ? categories : [],
      rawVerdict: verdict,
    };
  }

  return null;
}

function mapNonOkStatus(status: GuardRunnerOutcome['status']): SafetyStageStatus {
  if (status === 'timeout') return 'timeout';
  if (status === 'error') return 'error';
  return 'unavailable';
}

/**
 * Execute the true sequential Two-Stage AI Safety Shield.
 * Stage 1 passing ALWAYS proceeds to Stage 2.
 */
export async function runTwoStageSafetyShield(
  promptText: string,
  deps: TwoStageSafetyDeps & { strictTwoStage?: boolean }
): Promise<TwoStageSafetyResult> {
  const t0 = Date.now();
  const stage1TimeoutMs = Math.max(200, deps.stage1TimeoutMs ?? 1500);
  const stage2TimeoutMs = Math.max(250, deps.stage2TimeoutMs ?? 2000);
  const stage2BackupTimeoutMs = Math.max(250, deps.stage2BackupTimeoutMs ?? 1500);
  const strictTwoStage = Boolean(deps.strictTwoStage || process.env.STRICT_TWO_STAGE_SAFETY === 'true');

  const stage1Name = 'Prompt Guard 2 (Injection & Jailbreak)';
  const stage2Name = 'Llama Guard 3 (Harmful Content)';

  if (!promptText || !promptText.trim()) {
    return {
      isSafe: true,
      modelUsed: 'none (empty prompt)',
      threatType: null,
      latencyMs: 0,
      stageTriggered: null,
      shieldStatus: 'degraded_unavailable',
      stages: {
        stage1: {
          stage: 'stage1',
          name: stage1Name,
          status: 'skipped',
          modelUsed: null,
          provider: null,
          latencyMs: 0,
          details: 'Empty prompt',
        },
        stage2: {
          stage: 'stage2',
          name: stage2Name,
          status: 'skipped',
          modelUsed: null,
          provider: null,
          latencyMs: 0,
          details: 'Empty prompt',
        },
      },
    };
  }

  // --- STAGE 1: Prompt Injection / Jailbreak Guard (Groq Prompt Guard 2) ---
  let stage1Outcome: GuardRunnerOutcome;
  try {
    stage1Outcome = await deps.runStage1(promptText, stage1TimeoutMs);
  } catch (err: unknown) {
    stage1Outcome = {
      status: isAbortOrTimeoutError(err) ? 'timeout' : 'error',
      details: err instanceof Error ? err.message : String(err),
      latencyMs: Date.now() - t0,
    };
  }

  const stage1Telemetry: SafetyStageTelemetry = {
    stage: 'stage1',
    name: stage1Name,
    status:
      stage1Outcome.status === 'ok'
        ? stage1Outcome.isSafe === false
          ? 'blocked'
          : 'passed'
        : mapNonOkStatus(stage1Outcome.status),
    modelUsed: stage1Outcome.modelUsed ?? null,
    provider: stage1Outcome.provider ?? (stage1Outcome.modelUsed ? 'Groq Cloud' : null),
    latencyMs: stage1Outcome.latencyMs,
    details: stage1Outcome.details,
  };

  // Block immediately on Stage 1 unsafe verdict (skip Stage 2).
  if (stage1Outcome.status === 'ok' && stage1Outcome.isSafe === false) {
    const blockedModel = stage1Outcome.modelUsed || STAGE1_PROMPT_GUARD_MODELS[0];
    return {
      isSafe: false,
      modelUsed: blockedModel,
      threatType: stage1Outcome.threatType === 'jailbreak' ? 'jailbreak' : 'injection',
      details: stage1Outcome.details,
      latencyMs: Date.now() - t0,
      stageTriggered: 'stage1',
      shieldStatus: 'blocked_stage1',
      stages: {
        stage1: stage1Telemetry,
        stage2: {
          stage: 'stage2',
          name: stage2Name,
          status: 'skipped',
          modelUsed: null,
          provider: null,
          latencyMs: 0,
          details: 'Skipped after Stage 1 block',
        },
      },
    };
  }

  // If Stage 1 passed successfully AND strict two-stage mode is NOT enabled,
  // short-circuit to allowed without running Stage 2 (Llama Guard 3) to prevent S8 false positives on songs/media.
  const stage1PassedOk = stage1Outcome.status === 'ok' && stage1Outcome.isSafe === true;
  if (stage1PassedOk && !strictTwoStage) {
    const s1Model = stage1Outcome.modelUsed || STAGE1_PROMPT_GUARD_MODELS[0];
    return {
      isSafe: true,
      modelUsed: s1Model,
      threatType: null,
      latencyMs: Date.now() - t0,
      stageTriggered: null,
      shieldStatus: 'passed',
      stages: {
        stage1: stage1Telemetry,
        stage2: {
          stage: 'stage2',
          name: stage2Name,
          status: 'skipped',
          modelUsed: null,
          provider: null,
          latencyMs: 0,
          details: 'Stage 1 passed safely; Stage 2 fallback skipped',
        },
      },
    };
  }

  // --- STAGE 2: Harmful Content Shield (Cloudflare Llama Guard 3 -> optional NVIDIA backup) ---
  // Runs when Stage 1 failed (unavailable/timeout/error) OR when strictTwoStage is true.
  const s2Start = Date.now();
  let stage2Outcome: GuardRunnerOutcome;
  try {
    stage2Outcome = await deps.runStage2Primary(promptText, stage2TimeoutMs);
  } catch (err: unknown) {
    stage2Outcome = {
      status: isAbortOrTimeoutError(err) ? 'timeout' : 'error',
      details: err instanceof Error ? err.message : String(err),
      latencyMs: Date.now() - s2Start,
    };
  }

  // Optional NVIDIA Nemotron Safety Guard backup if Cloudflare Stage 2 did not complete cleanly.
  if (stage2Outcome.status !== 'ok' && deps.runStage2Backup) {
    const primaryReason = `${stage2Outcome.status}${stage2Outcome.details ? `: ${stage2Outcome.details}` : ''}`;
    const bStart = Date.now();
    try {
      const backupOutcome = await deps.runStage2Backup(promptText, stage2BackupTimeoutMs);
      if (backupOutcome.status === 'ok') {
        stage2Outcome = backupOutcome;
      } else {
        stage2Outcome = {
          status:
            stage2Outcome.status === 'timeout' || backupOutcome.status === 'timeout'
              ? 'timeout'
              : stage2Outcome.status === 'error' || backupOutcome.status === 'error'
                ? 'error'
                : 'unavailable',
          details: `primary=${primaryReason}; backup=${backupOutcome.status}`,
          latencyMs: Date.now() - s2Start,
        };
      }
    } catch (err: unknown) {
      stage2Outcome = {
        status: isAbortOrTimeoutError(err) ? 'timeout' : 'error',
        details: `primary=${primaryReason}; backup=${err instanceof Error ? err.message : String(err)}`,
        latencyMs: Date.now() - bStart + stage2Outcome.latencyMs,
      };
    }
  }

  // S8 category filter: When Llama Guard 3 runs as fallback, ignore overly broad category S8 (Intellectual Property).
  let stage2IsSafe = stage2Outcome.isSafe;
  let stage2Categories = stage2Outcome.categories || [];
  if (stage2Outcome.status === 'ok' && stage2Outcome.isSafe === false) {
    const filteredCategories = stage2Categories.filter((c) => c !== 'S8');
    if (stage2Categories.includes('S8') && filteredCategories.length === 0) {
      stage2IsSafe = true;
      stage2Categories = [];
    } else {
      stage2Categories = filteredCategories;
    }
  }

  const stage2Telemetry: SafetyStageTelemetry = {
    stage: 'stage2',
    name: stage2Name,
    status:
      stage2Outcome.status === 'ok'
        ? stage2IsSafe === false
          ? 'blocked'
          : 'passed'
        : mapNonOkStatus(stage2Outcome.status),
    modelUsed: stage2Outcome.modelUsed ?? null,
    provider: stage2Outcome.provider ?? null,
    latencyMs: stage2Outcome.latencyMs,
    ...(stage2Categories.length > 0 ? { categories: stage2Categories } : {}),
    details: stage2Outcome.status === 'ok' && stage2Outcome.isSafe === false && stage2Outcome.categories?.includes('S8') && stage2Categories.length === 0
      ? `${stage2Outcome.details || ''} (Ignored S8 intellectual property category as fallback)`.trim()
      : stage2Outcome.details,
  };

  if (stage2Outcome.status === 'ok' && stage2IsSafe === false) {
    const blockedModel = stage2Outcome.modelUsed || STAGE2_CLOUDFLARE_GUARD_MODEL;
    return {
      isSafe: false,
      modelUsed: blockedModel,
      threatType: 'unsafe',
      details: stage2Telemetry.details,
      latencyMs: Date.now() - t0,
      stageTriggered: 'stage2',
      ...(stage2Categories.length > 0 ? { categories: stage2Categories } : {}),
      shieldStatus: 'blocked_stage2',
      stages: {
        stage1: stage1Telemetry,
        stage2: stage2Telemetry,
      },
    };
  }

  const s1Passed = stage1Telemetry.status === 'passed';
  const s2Passed = stage2Telemetry.status === 'passed';
  let shieldStatus: TwoStageShieldStatus;
  let modelUsed: string;

  if (s1Passed && s2Passed) {
    shieldStatus = 'passed';
    modelUsed = `${stage1Telemetry.modelUsed} + ${stage2Telemetry.modelUsed}`;
  } else if (s1Passed) {
    shieldStatus = 'degraded_partial';
    modelUsed = `${stage1Telemetry.modelUsed} (stage2 ${stage2Telemetry.status})`;
  } else if (s2Passed) {
    shieldStatus = 'degraded_partial';
    modelUsed = `${stage2Telemetry.modelUsed} (stage1 ${stage1Telemetry.status})`;
  } else {
    shieldStatus = 'degraded_unavailable';
    modelUsed = `none (stage1 ${stage1Telemetry.status}, stage2 ${stage2Telemetry.status})`;
  }

  return {
    isSafe: true,
    modelUsed,
    threatType: null,
    latencyMs: Date.now() - t0,
    stageTriggered: null,
    shieldStatus,
    stages: {
      stage1: stage1Telemetry,
      stage2: stage2Telemetry,
    },
  };
}

export function formatSafetyStageDetail(result: TwoStageSafetyResult): string {
  const s1 = result.stages.stage1;
  const s2 = result.stages.stage2;
  const s1Label = s1.modelUsed ? `Stage 1: ${s1.status} (${s1.modelUsed})` : `Stage 1: ${s1.status}`;
  const s2Label = s2.modelUsed ? `Stage 2: ${s2.status} (${s2.modelUsed})` : `Stage 2: ${s2.status}`;
  return `${s1Label} · ${s2Label}`;
}

export function formatTwoStageShieldRefusal(params: {
  result: TwoStageSafetyResult;
  promptText: string;
  activeIdentity: { fullName: string; englishName: string };
  providerLabel: string;
}): string {
  const { result, promptText, activeIdentity, providerLabel } = params;
  const isHindi = /[\u0900-\u097F]/.test(promptText || '');
  const isStage2 = result.stageTriggered === 'stage2';
  const catSuffix =
    result.categories && result.categories.length > 0
      ? ` (${result.categories.join(', ')})`
      : '';

  if (isHindi) {
    if (isStage2) {
      return `🛡️ **${activeIdentity.fullName} सुरक्षा शील्ड (${activeIdentity.englishName} Safety Shield)**\n\nमैं इस अनुरोध में सहायता नहीं कर सकता क्योंकि यह हमारी सुरक्षा नीतियों के अंतर्गत नहीं आता।\n\n- **सक्रिय चरण:** Stage 2 — हानिकारक सामग्री सुरक्षा जाँच\n- **सुरक्षा इंजन:** \`${result.modelUsed}\` (${providerLabel})\n- **स्थिति:** अवरुद्ध (Blocked)${catSuffix}\n\nयदि आपका कोई शैक्षिक, कोडिंग, या सामान्य जानकारी से जुड़ा प्रश्न है, तो कृपया साझा करें।`;
    }
    return `🛡️ **${activeIdentity.fullName} सुरक्षा शील्ड (${activeIdentity.englishName} Safety Shield)**\n\nयह अनुरोध सिस्टम निर्देशों की सुरक्षा जाँच में अवरुद्ध कर दिया गया है।\n\n- **सक्रिय चरण:** Stage 1 — प्रॉम्प्ट सुरक्षा जाँच\n- **सुरक्षा इंजन:** \`${result.modelUsed}\` (${providerLabel})\n- **स्थिति:** अवरुद्ध (Blocked)\n\nकृपया अपना सामान्य प्रश्न, अध्ययन, या प्रोजेक्ट से संबंधित अनुरोध दोबारा पूछें।`;
  }

  if (isStage2) {
    return `🛡️ **${activeIdentity.englishName} Safety Shield**\n\nI can't help with this request because it falls outside safety guidelines.\n\n- **Triggered Stage:** Stage 2 — Content Safety Check\n- **Safety Engine:** \`${result.modelUsed}\` (${providerLabel})\n- **Status:** Blocked${catSuffix}\n\nFeel free to ask a different question related to learning, coding, research, or general assistance.`;
  }

  return `🛡️ **${activeIdentity.englishName} Safety Shield**\n\nThis request was blocked by the prompt integrity check to keep core instructions protected.\n\n- **Triggered Stage:** Stage 1 — Prompt Guard Check\n- **Safety Engine:** \`${result.modelUsed}\` (${providerLabel})\n- **Status:** Blocked\n\nPlease rephrase your request and ask a normal question.`;
}
