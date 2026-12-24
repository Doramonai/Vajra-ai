/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Self-Healing Closed Loop Engine (D1):
 * Detect -> Classify -> Act (allow-listed only with cooldown) -> Verify (re-probe + rollback) -> Record
 * Never edits production code automatically; code fixes remain advisory diffs via tests and PRs.
 */

export type SelfHealingAllowListedAction =
  | 'circuit_reset'
  | 'model_failover'
  | 'cache_purge'
  | 'load_shedding'
  | 'backup_key';

export type SelfHealingOutcome = 'acted' | 'no_effect' | 'escalated';

export type SelfHealingIncidentClass =
  | 'circuit_open'
  | 'provider_degraded'
  | 'cache_bloat'
  | 'high_load'
  | 'key_exhausted'
  | 'db_unavailable'
  | 'code_defect'
  | 'unknown';

export const SELF_HEALING_ALLOWLIST: readonly SelfHealingAllowListedAction[] = [
  'circuit_reset',
  'model_failover',
  'cache_purge',
  'load_shedding',
  'backup_key',
] as const;

export interface SelfHealingTelemetrySnapshot {
  openCircuits: number;
  exhaustedModels: number;
  activeProviderHealthy: boolean;
  backupModelAvailable: boolean;
  proxyLogEntries: number;
  pendingLoadRatio: number;
  primaryKeyExhausted: boolean;
  hasBackupApiKey: boolean;
  dbAvailable: boolean;
  syntaxErrorsCount: number;
  runtimeErrorsCount: number;
}

export interface SelfHealingIncident {
  id: string;
  incidentClass: SelfHealingIncidentClass;
  severity: 'low' | 'medium' | 'high' | 'critical';
  component: string;
  metricName: keyof SelfHealingTelemetrySnapshot;
  metricValue: number;
  summary: string;
  codeEditAdvisoryOnly?: boolean;
}

export interface SelfHealingActionHandler {
  execute: (incident: SelfHealingIncident) => Promise<{ detail: string; rollbackState?: unknown }> | { detail: string; rollbackState?: unknown };
  rollback?: (incident: SelfHealingIncident, rollbackState?: unknown) => Promise<void> | void;
}

export type SelfHealingActionHandlers = Partial<Record<SelfHealingAllowListedAction, SelfHealingActionHandler>>;

export interface SelfHealingActionRecord {
  incidentId: string;
  incidentClass: SelfHealingIncidentClass;
  component: string;
  action: SelfHealingAllowListedAction | 'advisory_diff_only' | 'none';
  actionDetail: string;
  outcome: SelfHealingOutcome;
  reason: string;
  metricName: keyof SelfHealingTelemetrySnapshot | 'none';
  beforeMetric: number;
  afterMetric: number;
  improved: boolean;
  rolledBack: boolean;
  cooldownAppliedMs: number;
  recoveryTimeMs: number;
  timestamp: string;
}

export interface SelfHealingServerActionSummary {
  name: string;
  action: string;
  status: SelfHealingOutcome;
  beforeMetric: number;
  afterMetric: number;
  rolledBack: boolean;
  recoveryTimeMs: number;
}

export interface ClosedLoopHealResult {
  ok: boolean;
  overallOutcome: SelfHealingOutcome;
  executionTimeMs: number;
  measuredRecoveryTimeMs: number | null;
  detectedIncidents: SelfHealingIncident[];
  records: SelfHealingActionRecord[];
  serverActions: SelfHealingServerActionSummary[];
  codeEditBlocked: boolean;
  advisoryNote?: string;
}

export interface SelfHealingAuditStore {
  get: <T = unknown>(key: string) => Promise<T | null>;
  set: <T = unknown>(key: string, value: T, ttlSeconds: number) => Promise<void>;
}

const DEFAULT_COOLDOWN_MS = 30_000;
const MAX_HISTORY_RECORDS = 50;
const AUDIT_STORE_KEY = 'self_healing_closed_loop_history_v1';

const actionCooldownMap = new Map<SelfHealingAllowListedAction, number>();
const recentClosedLoopRecords: SelfHealingActionRecord[] = [];
let boundAuditStore: SelfHealingAuditStore | null = null;

export function bindSelfHealingAuditStore(store: SelfHealingAuditStore | null): void {
  boundAuditStore = store;
}

export function resetSelfHealingLoopStateForTests(): void {
  actionCooldownMap.clear();
  recentClosedLoopRecords.length = 0;
}

export function getRecentSelfHealingHistory(): SelfHealingActionRecord[] {
  return recentClosedLoopRecords.slice();
}

export async function loadPersistedSelfHealingHistory(): Promise<SelfHealingActionRecord[]> {
  if (!boundAuditStore) {
    return getRecentSelfHealingHistory();
  }
  try {
    const stored = await boundAuditStore.get<SelfHealingActionRecord[]>(AUDIT_STORE_KEY);
    if (Array.isArray(stored)) {
      return stored;
    }
  } catch {
    // Fallback cleanly to in-memory records
  }
  return getRecentSelfHealingHistory();
}

export function isAllowListedHealingAction(action: string): action is SelfHealingAllowListedAction {
  return (SELF_HEALING_ALLOWLIST as readonly string[]).includes(action);
}

/**
 * Stage 1: DETECT real anomalies from telemetry without fabricating issues.
 */
export function detectSelfHealingIncidents(snapshot: SelfHealingTelemetrySnapshot): SelfHealingIncident[] {
  const incidents: SelfHealingIncident[] = [];

  if (snapshot.openCircuits > 0 || snapshot.exhaustedModels > 0) {
    const combined = snapshot.openCircuits + snapshot.exhaustedModels;
    incidents.push({
      id: 'inc-circuit-open',
      incidentClass: 'circuit_open',
      severity: snapshot.openCircuits >= 2 ? 'high' : 'medium',
      component: 'LiteLLM Waterfall Router & Health Manager',
      metricName: snapshot.openCircuits > 0 ? 'openCircuits' : 'exhaustedModels',
      metricValue: snapshot.openCircuits > 0 ? snapshot.openCircuits : snapshot.exhaustedModels,
      summary: `${snapshot.openCircuits} open circuit(s), ${snapshot.exhaustedModels} exhausted model cooldown(s)`,
    });
    if (combined === 0) {
      // Dead branch guard
    }
  }

  if (!snapshot.activeProviderHealthy && snapshot.backupModelAvailable) {
    incidents.push({
      id: 'inc-provider-degraded',
      incidentClass: 'provider_degraded',
      severity: 'high',
      component: 'Primary Model Routing Cascade',
      metricName: 'activeProviderHealthy',
      metricValue: 0,
      summary: 'Active primary provider unhealthy while backup model is eligible for failover',
    });
  }

  if (snapshot.proxyLogEntries > 25) {
    incidents.push({
      id: 'inc-cache-bloat',
      incidentClass: 'cache_bloat',
      severity: 'low',
      component: 'System Proxy Log & Response Cache Buffer',
      metricName: 'proxyLogEntries',
      metricValue: snapshot.proxyLogEntries,
      summary: `Buffer holds ${snapshot.proxyLogEntries} entries (> 25 threshold)`,
    });
  }

  if (snapshot.pendingLoadRatio > 0.85) {
    incidents.push({
      id: 'inc-high-load',
      incidentClass: 'high_load',
      severity: 'high',
      component: 'API Concurrency & Load Shedding Gate',
      metricName: 'pendingLoadRatio',
      metricValue: snapshot.pendingLoadRatio,
      summary: `Pending concurrency load ratio ${snapshot.pendingLoadRatio.toFixed(2)} exceeds 0.85`,
    });
  }

  if (snapshot.primaryKeyExhausted && snapshot.hasBackupApiKey) {
    incidents.push({
      id: 'inc-key-exhausted',
      incidentClass: 'key_exhausted',
      severity: 'high',
      component: 'Provider Credential Pool',
      metricName: 'primaryKeyExhausted',
      metricValue: 1,
      summary: 'Primary credential exhausted; backup key pool available',
    });
  }

  if (!snapshot.dbAvailable) {
    incidents.push({
      id: 'inc-db-unavailable',
      incidentClass: 'db_unavailable',
      severity: 'critical',
      component: 'Vector Vault Persistence Store',
      metricName: 'dbAvailable',
      metricValue: 0,
      summary: 'Vector persistence health probe failed — requires operator escalation',
    });
  }

  if (snapshot.syntaxErrorsCount > 0) {
    incidents.push({
      id: 'inc-code-defect',
      incidentClass: 'code_defect',
      severity: 'critical',
      component: 'Application Source Code',
      metricName: 'syntaxErrorsCount',
      metricValue: snapshot.syntaxErrorsCount,
      summary: `${snapshot.syntaxErrorsCount} syntax error(s) detected; code edits blocked — emit advisory diff for tests + PR`,
      codeEditAdvisoryOnly: true,
    });
  }

  return incidents;
}

/**
 * Stage 2: CLASSIFY incident to strictly allow-listed action or explicit escalation.
 * Never returns automatic code modification actions.
 */
export function classifyIncidentToAction(
  incident: SelfHealingIncident
): { action: SelfHealingAllowListedAction | 'advisory_diff_only' | 'none'; allowListed: boolean } {
  switch (incident.incidentClass) {
    case 'circuit_open':
      return { action: 'circuit_reset', allowListed: true };
    case 'provider_degraded':
      return { action: 'model_failover', allowListed: true };
    case 'cache_bloat':
      return { action: 'cache_purge', allowListed: true };
    case 'high_load':
      return { action: 'load_shedding', allowListed: true };
    case 'key_exhausted':
      return { action: 'backup_key', allowListed: true };
    case 'code_defect':
      return { action: 'advisory_diff_only', allowListed: false };
    case 'db_unavailable':
    case 'unknown':
    default:
      return { action: 'none', allowListed: false };
  }
}

function readMetricFromSnapshot(
  snapshot: SelfHealingTelemetrySnapshot,
  metricName: keyof SelfHealingTelemetrySnapshot
): { value: number; higherIsBetter: boolean } {
  switch (metricName) {
    case 'openCircuits':
      return { value: snapshot.openCircuits, higherIsBetter: false };
    case 'exhaustedModels':
      return { value: snapshot.exhaustedModels, higherIsBetter: false };
    case 'activeProviderHealthy':
      return { value: snapshot.activeProviderHealthy ? 1 : 0, higherIsBetter: true };
    case 'backupModelAvailable':
      return { value: snapshot.backupModelAvailable ? 1 : 0, higherIsBetter: true };
    case 'proxyLogEntries':
      return { value: snapshot.proxyLogEntries, higherIsBetter: false };
    case 'pendingLoadRatio':
      return { value: snapshot.pendingLoadRatio, higherIsBetter: false };
    case 'primaryKeyExhausted':
      return { value: snapshot.primaryKeyExhausted ? 1 : 0, higherIsBetter: false };
    case 'hasBackupApiKey':
      return { value: snapshot.hasBackupApiKey ? 1 : 0, higherIsBetter: true };
    case 'dbAvailable':
      return { value: snapshot.dbAvailable ? 1 : 0, higherIsBetter: true };
    case 'syntaxErrorsCount':
      return { value: snapshot.syntaxErrorsCount, higherIsBetter: false };
    case 'runtimeErrorsCount':
      return { value: snapshot.runtimeErrorsCount, higherIsBetter: false };
  }
}

function didMetricImprove(before: number, after: number, higherIsBetter: boolean): boolean {
  return higherIsBetter ? after > before : after < before;
}

function pushRecord(record: SelfHealingActionRecord): void {
  recentClosedLoopRecords.unshift(record);
  if (recentClosedLoopRecords.length > MAX_HISTORY_RECORDS) {
    recentClosedLoopRecords.length = MAX_HISTORY_RECORDS;
  }
}

function getHealingHandler(
  handlers: SelfHealingActionHandlers,
  action: SelfHealingAllowListedAction
): SelfHealingActionHandler | undefined {
  switch (action) {
    case 'circuit_reset':
      return handlers.circuit_reset;
    case 'model_failover':
      return handlers.model_failover;
    case 'cache_purge':
      return handlers.cache_purge;
    case 'load_shedding':
      return handlers.load_shedding;
    case 'backup_key':
      return handlers.backup_key;
  }
}

function computeOverallOutcome(records: SelfHealingActionRecord[]): SelfHealingOutcome {
  if (records.some((r) => r.outcome === 'escalated')) {
    return 'escalated';
  }
  if (records.some((r) => r.outcome === 'acted')) {
    return 'acted';
  }
  return 'no_effect';
}

/**
 * Stages 1-5: Closed-Loop Self-Healing Pipeline
 * Detect -> Classify -> Act (allow-listed + cooldown) -> Verify (re-probe; rollback on no-improvement) -> Record
 */
export async function executeClosedLoopSelfHealing(params: {
  detectSnapshot: () => Promise<SelfHealingTelemetrySnapshot> | SelfHealingTelemetrySnapshot;
  reprobeSnapshot: () => Promise<SelfHealingTelemetrySnapshot> | SelfHealingTelemetrySnapshot;
  handlers: SelfHealingActionHandlers;
  requestedActionOverride?: string;
  cooldownMs?: number;
  now?: () => number;
  cooldownState?: Map<SelfHealingAllowListedAction, number>;
}): Promise<ClosedLoopHealResult> {
  const nowFn = params.now ?? Date.now;
  const startMs = nowFn();
  const cooldownMs = Math.max(0, params.cooldownMs ?? DEFAULT_COOLDOWN_MS);
  const cooldowns = params.cooldownState ?? actionCooldownMap;

  // Hard guard: never accept non-allow-listed actions or automated code edits
  if (params.requestedActionOverride && !isAllowListedHealingAction(params.requestedActionOverride)) {
    const isCodeEdit = /code|edit|patch|hotfix|write_file|modify_source/i.test(params.requestedActionOverride);
    const blockedRecord: SelfHealingActionRecord = {
      incidentId: 'inc-policy-guard',
      incidentClass: isCodeEdit ? 'code_defect' : 'unknown',
      component: 'Self-Healing Policy Guard',
      action: isCodeEdit ? 'advisory_diff_only' : 'none',
      actionDetail: `Rejected non-allow-listed action "${params.requestedActionOverride}". Production code cannot be edited automatically; submit a diff through tests and a PR.`,
      outcome: 'escalated',
      reason: 'non_allowlisted_action_blocked',
      metricName: 'none',
      beforeMetric: 0,
      afterMetric: 0,
      improved: false,
      rolledBack: false,
      cooldownAppliedMs: 0,
      recoveryTimeMs: Math.max(0, nowFn() - startMs),
      timestamp: new Date(nowFn()).toISOString(),
    };
    pushRecord(blockedRecord);
    if (boundAuditStore) {
      await boundAuditStore.set(AUDIT_STORE_KEY, getRecentSelfHealingHistory(), 86_400).catch(() => {});
    }
    return {
      ok: false,
      overallOutcome: 'escalated',
      executionTimeMs: Math.max(0, nowFn() - startMs),
      measuredRecoveryTimeMs: null,
      detectedIncidents: [],
      records: [blockedRecord],
      serverActions: [
        {
          name: blockedRecord.component,
          action: blockedRecord.actionDetail,
          status: blockedRecord.outcome,
          beforeMetric: 0,
          afterMetric: 0,
          rolledBack: false,
          recoveryTimeMs: blockedRecord.recoveryTimeMs,
        },
      ],
      codeEditBlocked: true,
      advisoryNote: 'Automatic production code edits are prohibited. Generate an advisory diff for automated tests and PR review.',
    };
  }

  // Stage 1: Detect
  const initialSnapshot = await params.detectSnapshot();
  const detectedIncidents = detectSelfHealingIncidents(initialSnapshot);

  if (detectedIncidents.length === 0) {
    const noOpRecord: SelfHealingActionRecord = {
      incidentId: 'inc-none',
      incidentClass: 'unknown',
      component: 'Closed-Loop Telemetry Monitor',
      action: 'none',
      actionDetail: `Re-probe unnecessary: no anomalies detected (openCircuits=${initialSnapshot.openCircuits}, exhaustedModels=${initialSnapshot.exhaustedModels}, proxyLogEntries=${initialSnapshot.proxyLogEntries})`,
      outcome: 'no_effect',
      reason: 'healthy_no_anomalies_detected',
      metricName: 'openCircuits',
      beforeMetric: initialSnapshot.openCircuits,
      afterMetric: initialSnapshot.openCircuits,
      improved: false,
      rolledBack: false,
      cooldownAppliedMs: 0,
      recoveryTimeMs: Math.max(0, nowFn() - startMs),
      timestamp: new Date(nowFn()).toISOString(),
    };
    return {
      ok: true,
      overallOutcome: 'no_effect',
      executionTimeMs: Math.max(0, nowFn() - startMs),
      measuredRecoveryTimeMs: null,
      detectedIncidents: [],
      records: [noOpRecord],
      serverActions: [
        {
          name: noOpRecord.component,
          action: noOpRecord.actionDetail,
          status: 'no_effect',
          beforeMetric: noOpRecord.beforeMetric,
          afterMetric: noOpRecord.afterMetric,
          rolledBack: false,
          recoveryTimeMs: noOpRecord.recoveryTimeMs,
        },
      ],
      codeEditBlocked: false,
    };
  }

  // Stage 2 & 3: Classify -> Act
  interface PendingVerification {
    incident: SelfHealingIncident;
    action: SelfHealingAllowListedAction;
    handler: SelfHealingActionHandler;
    actionDetail: string;
    rollbackState: unknown;
    beforeMetric: number;
    higherIsBetter: boolean;
    actionStartMs: number;
  }

  const records: SelfHealingActionRecord[] = [];
  const pendingVerifications: PendingVerification[] = [];
  let codeEditBlocked = false;

  for (const incident of detectedIncidents) {
    const classified = classifyIncidentToAction(incident);
    const { value: beforeMetric, higherIsBetter } = readMetricFromSnapshot(initialSnapshot, incident.metricName);

    if (!classified.allowListed || classified.action === 'none' || classified.action === 'advisory_diff_only') {
      if (classified.action === 'advisory_diff_only') {
        codeEditBlocked = true;
      }
      const escRecord: SelfHealingActionRecord = {
        incidentId: incident.id,
        incidentClass: incident.incidentClass,
        component: incident.component,
        action: classified.action,
        actionDetail:
          classified.action === 'advisory_diff_only'
            ? `${incident.summary} — automated code edits forbidden; create advisory diff for tests + PR.`
            : `${incident.summary} — no automated allow-listed remediation; escalated.`,
        outcome: 'escalated',
        reason: classified.action === 'advisory_diff_only' ? 'code_edit_forbidden_advisory_pr_required' : 'unrecoverable_requires_escalation',
        metricName: incident.metricName,
        beforeMetric,
        afterMetric: beforeMetric,
        improved: false,
        rolledBack: false,
        cooldownAppliedMs: 0,
        recoveryTimeMs: Math.max(0, nowFn() - startMs),
        timestamp: new Date(nowFn()).toISOString(),
      };
      records.push(escRecord);
      continue;
    }

    const action = classified.action;
    const lastExecutedAt = cooldowns.get(action);
    const currentNow = nowFn();
    if (typeof lastExecutedAt === 'number' && currentNow - lastExecutedAt < cooldownMs) {
      const remainingMs = cooldownMs - (currentNow - lastExecutedAt);
      records.push({
        incidentId: incident.id,
        incidentClass: incident.incidentClass,
        component: incident.component,
        action,
        actionDetail: `Action "${action}" suppressed by cooldown (${remainingMs}ms remaining)`,
        outcome: 'no_effect',
        reason: 'cooldown_active',
        metricName: incident.metricName,
        beforeMetric,
        afterMetric: beforeMetric,
        improved: false,
        rolledBack: false,
        cooldownAppliedMs: remainingMs,
        recoveryTimeMs: Math.max(0, nowFn() - startMs),
        timestamp: new Date(currentNow).toISOString(),
      });
      continue;
    }

    const handler = getHealingHandler(params.handlers, action);
    if (!handler) {
      records.push({
        incidentId: incident.id,
        incidentClass: incident.incidentClass,
        component: incident.component,
        action,
        actionDetail: `No handler bound for allow-listed action "${action}"; escalated.`,
        outcome: 'escalated',
        reason: 'missing_action_handler',
        metricName: incident.metricName,
        beforeMetric,
        afterMetric: beforeMetric,
        improved: false,
        rolledBack: false,
        cooldownAppliedMs: 0,
        recoveryTimeMs: Math.max(0, nowFn() - startMs),
        timestamp: new Date(nowFn()).toISOString(),
      });
      continue;
    }

    const actionStartMs = nowFn();
    const execRes = await handler.execute(incident);
    cooldowns.set(action, nowFn());

    pendingVerifications.push({
      incident,
      action,
      handler,
      actionDetail: execRes.detail,
      rollbackState: execRes.rollbackState,
      beforeMetric,
      higherIsBetter,
      actionStartMs,
    });
  }

  // Stage 4: Verify via real re-probe (metric MUST improve or rollback + escalate)
  let recoveredCount = 0;
  let recoveryTimes: number[] = [];

  if (pendingVerifications.length > 0) {
    const afterSnapshot = await params.reprobeSnapshot();
    const verifyDoneMs = nowFn();

    for (const item of pendingVerifications) {
      const { value: afterMetric } = readMetricFromSnapshot(afterSnapshot, item.incident.metricName);
      const improved = didMetricImprove(item.beforeMetric, afterMetric, item.higherIsBetter);
      const itemRecoveryMs = Math.max(0, verifyDoneMs - item.actionStartMs);

      if (improved) {
        recoveredCount += 1;
        recoveryTimes.push(itemRecoveryMs);
        records.push({
          incidentId: item.incident.id,
          incidentClass: item.incident.incidentClass,
          component: item.incident.component,
          action: item.action,
          actionDetail: `${item.actionDetail} (verified ${item.incident.metricName}: ${item.beforeMetric} -> ${afterMetric})`,
          outcome: 'acted',
          reason: 'verified_metric_improved',
          metricName: item.incident.metricName,
          beforeMetric: item.beforeMetric,
          afterMetric,
          improved: true,
          rolledBack: false,
          cooldownAppliedMs: cooldownMs,
          recoveryTimeMs: itemRecoveryMs,
          timestamp: new Date(verifyDoneMs).toISOString(),
        });
      } else {
        let rolledBack = false;
        if (typeof item.handler.rollback === 'function') {
          try {
            await item.handler.rollback(item.incident, item.rollbackState);
            rolledBack = true;
          } catch {
            rolledBack = false;
          }
        }
        records.push({
          incidentId: item.incident.id,
          incidentClass: item.incident.incidentClass,
          component: item.incident.component,
          action: item.action,
          actionDetail: `${item.actionDetail} — re-probe showed no improvement (${item.incident.metricName}: ${item.beforeMetric} -> ${afterMetric}); ${rolledBack ? 'rolled back' : 'rollback unavailable'} & escalated`,
          outcome: 'escalated',
          reason: 'reprobe_no_improvement_rolled_back',
          metricName: item.incident.metricName,
          beforeMetric: item.beforeMetric,
          afterMetric,
          improved: false,
          rolledBack,
          cooldownAppliedMs: cooldownMs,
          recoveryTimeMs: itemRecoveryMs,
          timestamp: new Date(verifyDoneMs).toISOString(),
        });
      }
    }
  }

  // Stage 5: Record audit trail
  for (const r of records) {
    pushRecord(r);
  }
  if (boundAuditStore) {
    await boundAuditStore.set(AUDIT_STORE_KEY, getRecentSelfHealingHistory(), 86_400).catch(() => {});
  }

  const overallOutcome = computeOverallOutcome(records);
  const measuredRecoveryTimeMs =
    recoveredCount > 0 ? Math.max(0, ...recoveryTimes) : null;
  const totalElapsedMs = Math.max(0, nowFn() - startMs);

  return {
    ok: overallOutcome !== 'escalated',
    overallOutcome,
    executionTimeMs: totalElapsedMs,
    measuredRecoveryTimeMs,
    detectedIncidents,
    records,
    serverActions: records.map((r) => ({
      name: r.component,
      action: r.actionDetail,
      status: r.outcome,
      beforeMetric: r.beforeMetric,
      afterMetric: r.afterMetric,
      rolledBack: r.rolledBack,
      recoveryTimeMs: r.recoveryTimeMs,
    })),
    codeEditBlocked,
    ...(codeEditBlocked
      ? { advisoryNote: 'Code fixes are never applied automatically; review advisory diff, run tests, and open a PR.' }
      : {}),
  };
}
