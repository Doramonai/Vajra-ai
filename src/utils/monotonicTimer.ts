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
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now();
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
