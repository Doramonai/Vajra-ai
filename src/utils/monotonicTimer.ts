/**
 * Pure monotonic elapsed-timer helpers for streaming/activity step indicators.
 * Guarantees displayed elapsed seconds and per-step durations never jump backwards
 * within the same run/turn ID, while resetting cleanly when a new run begins.
 */

export interface MonotonicTimerState {
  runId: string | undefined;
  runStartMs: number | null;
  maxRunElapsedSec: number;
  stepStartMs: Map<string, number>;
  maxStepLatencyMs: Map<string, number>;
}

export function createMonotonicTimerState(
  runId?: string,
  initialStartMs?: number
): MonotonicTimerState {
  return {
    runId,
    runStartMs:
      typeof initialStartMs === 'number' && Number.isFinite(initialStartMs)
        ? initialStartMs
        : null,
    maxRunElapsedSec: 0,
    stepStartMs: new Map<string, number>(),
    maxStepLatencyMs: new Map<string, number>(),
  };
}

export function syncMonotonicTimerRun(
  state: MonotonicTimerState,
  nextRunId: string | undefined,
  nowMs: number
): MonotonicTimerState {
  if (state.runId !== nextRunId) {
    return createMonotonicTimerState(nextRunId, nowMs);
  }
  if (state.runStartMs === null && Number.isFinite(nowMs)) {
    state.runStartMs = nowMs;
  }
  return state;
}

export function advanceRunElapsedSeconds(
  state: MonotonicTimerState,
  candidateSec: number
): number {
  const safeCandidate = Number.isFinite(candidateSec)
    ? Math.max(1, Math.round(candidateSec))
    : 1;
  const prevFloor = state.maxRunElapsedSec > 0 ? state.maxRunElapsedSec : 1;
  const next = Math.max(prevFloor, safeCandidate);
  state.maxRunElapsedSec = next;
  return next;
}

export function anchorStepStartMs(
  state: MonotonicTimerState,
  stepKey: string,
  nowMs: number
): number {
  const existing = state.stepStartMs.get(stepKey);
  if (typeof existing === 'number' && Number.isFinite(existing)) {
    return existing;
  }
  const safeNow = Number.isFinite(nowMs) ? nowMs : getMonotonicNowMs();
  state.stepStartMs.set(stepKey, safeNow);
  return safeNow;
}

export function resolveMonotonicStepLatencyMs(
  state: MonotonicTimerState,
  stepKey: string,
  reportedLatencyMs: number | undefined,
  status: string,
  nowMs: number
): number | undefined {
  const prevMax = state.maxStepLatencyMs.get(stepKey) ?? 0;
  const hasReported =
    typeof reportedLatencyMs === 'number' &&
    Number.isFinite(reportedLatencyMs) &&
    reportedLatencyMs >= 0;

  let candidateMs = prevMax;

  if (hasReported) {
    candidateMs = Math.max(candidateMs, reportedLatencyMs);
  }

  if (status === 'running') {
    const start = anchorStepStartMs(state, stepKey, nowMs);
    candidateMs = Math.max(candidateMs, Math.max(0, nowMs - start));
  }

  if (candidateMs > 0 || hasReported) {
    state.maxStepLatencyMs.set(stepKey, candidateMs);
    return candidateMs;
  }

  return undefined;
}

let lastFallbackClockMs = 0;

/**
 * Returns a monotonic millisecond timestamp backed by performance.now() when available,
 * with a non-decreasing fallback guard if Date.now() is ever used.
 */
export function getMonotonicNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    const now = performance.now();
    if (Number.isFinite(now)) {
      return now;
    }
  }
  const wall = Date.now();
  if (wall > lastFallbackClockMs) {
    lastFallbackClockMs = wall;
  }
  return lastFallbackClockMs;
}

export interface MonotonicElapsedTracker {
  runId: string | undefined;
  startedAtMs: number;
  lastSampleMs: number;
  maxElapsedMs: number;
  lockedElapsedMs: number | null;
}

export function createMonotonicElapsedTracker(
  runId?: string,
  initialNowMs?: number
): MonotonicElapsedTracker {
  const safeNow =
    typeof initialNowMs === 'number' && Number.isFinite(initialNowMs)
      ? initialNowMs
      : getMonotonicNowMs();
  return {
    runId,
    startedAtMs: safeNow,
    lastSampleMs: safeNow,
    maxElapsedMs: 0,
    lockedElapsedMs: null,
  };
}

export function sampleMonotonicElapsedMs(
  tracker: MonotonicElapsedTracker,
  nowMs?: number
): number {
  if (tracker.lockedElapsedMs !== null) {
    return tracker.lockedElapsedMs;
  }
  const rawNow =
    typeof nowMs === 'number' && Number.isFinite(nowMs)
      ? nowMs
      : getMonotonicNowMs();
  const nonDecreasingNow = Math.max(tracker.lastSampleMs, rawNow);
  tracker.lastSampleMs = nonDecreasingNow;
  const elapsed = Math.max(0, nonDecreasingNow - tracker.startedAtMs);
  tracker.maxElapsedMs = Math.max(tracker.maxElapsedMs, elapsed);
  return tracker.maxElapsedMs;
}

export function lockMonotonicElapsedMs(
  tracker: MonotonicElapsedTracker,
  reportedMs?: number,
  nowMs?: number
): number {
  const sampled = sampleMonotonicElapsedMs(tracker, nowMs);
  const validReported =
    typeof reportedMs === 'number' && Number.isFinite(reportedMs) && reportedMs >= 0
      ? reportedMs
      : 0;
  const locked = Math.max(sampled, validReported);
  tracker.lockedElapsedMs = locked;
  tracker.maxElapsedMs = locked;
  return locked;
}

export interface DurationStepLike {
  id?: string;
  status?: string;
  operation?: string;
  phase?: string;
  errorSource?: string;
  latencyMs?: number;
}

/**
 * Computes total completed duration across steps cleanly:
 * - Ignores duplicate `model-handoff`, running steps, and upstream governor skip entries.
 * - Parallel `search` / `scrape` steps overlap concurrently, so each concurrent operation group
 *   contributes max latency within its parallel batch rather than summing overlapping network waits.
 * - Distinct sequential steps (security, memory, thinking, coding, verification) sum cleanly.
 */
export function computeSequentialStepTotalMs(steps: readonly DurationStepLike[]): number {
  let sequentialSumMs = 0;
  let maxSearchMs = 0;
  let maxScrapeMs = 0;

  for (const step of steps) {
    if (!step) continue;
    const id = step.id || '';
    if (
      id === 'model-handoff' ||
      step.errorSource === 'UPSTREAM_GOVERNOR' ||
      id.startsWith('governor-block-') ||
      step.status === 'running'
    ) {
      continue;
    }
    const latency = step.latencyMs;
    if (typeof latency !== 'number' || !Number.isFinite(latency) || latency < 0) {
      continue;
    }
    if (step.operation === 'search') {
      maxSearchMs = Math.max(maxSearchMs, latency);
    } else if (step.operation === 'scrape') {
      maxScrapeMs = Math.max(maxScrapeMs, latency);
    } else {
      sequentialSumMs += latency;
    }
  }

  return sequentialSumMs + maxSearchMs + maxScrapeMs;
}

export function resolveRequestDurationMetrics(params: {
  steps: readonly DurationStepLike[];
  tracker?: MonotonicElapsedTracker | null;
  isStreaming: boolean;
  hasFinalText: boolean;
  reportedRequestLatencyMs?: number;
  nowMs?: number;
}): {
  requestElapsedMs: number;
  sequentialStepTotalMs: number;
  maxStepLatencyMs: number;
  durationSeconds: number;
} {
  let maxStepLatencyMs = 0;
  for (const step of params.steps) {
    if (!step) continue;
    const id = step.id || '';
    if (
      id === 'model-handoff' ||
      step.errorSource === 'UPSTREAM_GOVERNOR' ||
      id.startsWith('governor-block-') ||
      step.status === 'running'
    ) {
      continue;
    }
    if (typeof step.latencyMs === 'number' && Number.isFinite(step.latencyMs) && step.latencyMs >= 0) {
      maxStepLatencyMs = Math.max(maxStepLatencyMs, step.latencyMs);
    }
  }

  const sequentialStepTotalMs = computeSequentialStepTotalMs(params.steps);
  const validReportedRequestMs =
    typeof params.reportedRequestLatencyMs === 'number' &&
    Number.isFinite(params.reportedRequestLatencyMs) &&
    params.reportedRequestLatencyMs >= 0
      ? params.reportedRequestLatencyMs
      : 0;

  let requestElapsedMs = 0;
  if (params.isStreaming && !params.hasFinalText) {
    const liveMs = params.tracker ? sampleMonotonicElapsedMs(params.tracker, params.nowMs) : 0;
    requestElapsedMs = Math.max(liveMs, validReportedRequestMs, sequentialStepTotalMs);
  } else if (validReportedRequestMs > 0) {
    const lockedMs = params.tracker ? params.tracker.lockedElapsedMs ?? params.tracker.maxElapsedMs : 0;
    requestElapsedMs = Math.max(validReportedRequestMs, lockedMs);
  } else {
    const trackerMs = params.tracker ? params.tracker.lockedElapsedMs ?? params.tracker.maxElapsedMs : 0;
    requestElapsedMs = Math.max(trackerMs, sequentialStepTotalMs);
  }

  const durationSeconds = requestElapsedMs > 0 ? Math.max(1, Math.round(requestElapsedMs / 1000)) : 1;
  return {
    requestElapsedMs,
    sequentialStepTotalMs,
    maxStepLatencyMs,
    durationSeconds,
  };
}

