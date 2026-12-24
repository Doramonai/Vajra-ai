/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Persistent JSON store for Autonomous Agent DAG plans and execution traces (D2).
 */

export interface PersistedPlanStepTrace {
  stepNumber: number;
  subtaskId: string;
  title: string;
  agentRole: string;
  status: string;
  evaluation: string;
  toolName?: string;
  observation: string;
  durationMs: number;
  timestamp: string;
  waveIndex?: number;
}

export interface PersistedPlanSubtaskState {
  id: string;
  title: string;
  assignedRole: string;
  requiredTool?: string;
  dependencies: string[];
  status: string;
  error?: string;
}

export interface PersistedAgentPlanTrace {
  id: string;
  userId?: string;
  prompt: string;
  mode: string;
  goalSummary: string;
  complexity: string;
  planningStrategy: string;
  ok: boolean;
  partialSuccess: boolean;
  verificationVerdict: string;
  citedObservations: Array<{
    subtaskId: string;
    stepNumber: number;
    toolName?: string;
    observation: string;
  }>;
  waves: Array<{
    waveIndex: number;
    subtaskIds: string[];
  }>;
  subtasks: PersistedPlanSubtaskState[];
  steps: PersistedPlanStepTrace[];
  executionTimeMs: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentPlanTraceBackend {
  get: <T = unknown>(key: string) => Promise<T | null>;
  set: <T = unknown>(key: string, value: T, ttlSeconds: number) => Promise<void>;
}

const MAX_LOCAL_TRACES = 200;
const TRACE_TTL_SECONDS = 7 * 24 * 60 * 60;
const KEY_PREFIX = 'agent_plan_trace:';

const localTraceCache = new Map<string, string>();
let boundBackend: AgentPlanTraceBackend | null = null;

export function bindAgentPlanTraceStore(backend: AgentPlanTraceBackend | null): void {
  boundBackend = backend;
}

export function clearAgentPlanTracesForTests(): void {
  localTraceCache.clear();
}

export function isValidPlanTraceId(planId: string): boolean {
  return typeof planId === 'string' && /^[A-Za-z0-9_-]{3,128}$/.test(planId.trim());
}

export async function saveAgentPlanTrace(trace: PersistedAgentPlanTrace): Promise<void> {
  if (!isValidPlanTraceId(trace.id)) return;
  const serialized = JSON.stringify(trace);
  if (localTraceCache.size >= MAX_LOCAL_TRACES && !localTraceCache.has(trace.id)) {
    const oldest = localTraceCache.keys().next().value;
    if (oldest !== undefined) localTraceCache.delete(oldest);
  }
  localTraceCache.set(trace.id, serialized);

  if (boundBackend) {
    try {
      await boundBackend.set(`${KEY_PREFIX}${trace.id}`, trace, TRACE_TTL_SECONDS);
    } catch {
      // L1 JSON cache already updated
    }
  }
}

export async function getAgentPlanTrace(planId: string): Promise<PersistedAgentPlanTrace | null> {
  if (!isValidPlanTraceId(planId)) return null;
  const cleanId = planId.trim();

  if (boundBackend) {
    try {
      const stored = await boundBackend.get<PersistedAgentPlanTrace>(`${KEY_PREFIX}${cleanId}`);
      if (stored && typeof stored === 'object' && stored.id === cleanId) {
        return JSON.parse(JSON.stringify(stored)) as PersistedAgentPlanTrace;
      }
    } catch {
      // Fall through to local JSON cache
    }
  }

  const raw = localTraceCache.get(cleanId);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PersistedAgentPlanTrace;
  } catch {
    return null;
  }
}
