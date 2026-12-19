/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Provider Live Health Telemetry & Circuit State Normalizer (v20)
 * Maps runtime circuit breaker + key availability into canonical states:
 *   healthy | degraded | cooldown | disabled
 * Persists snapshots into `runtimeStore` when Redis/Supabase is configured.
 */

import type { ProviderCircuitSnapshot } from '../../lib/circuitBreaker.ts';
import { RUNTIME_KEYS, runtimeStore } from './runtimeStore.ts';

export type CanonicalProviderHealthState = 'healthy' | 'degraded' | 'cooldown' | 'disabled';

export interface ProviderHealthEntry {
  provider: string;
  state: CanonicalProviderHealthState;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  recentFailures: number;
  remainingCooldownMs: number;
  lastError: string | null;
  updatedAt: string;
}

const PROVIDER_HEALTH_TTL_SECONDS = 300;

export function classifyProviderHealthState(input: {
  configured: boolean;
  circuit?: Pick<ProviderCircuitSnapshot, 'state' | 'recentFailures'> | null;
  routerHealthy?: boolean;
}): CanonicalProviderHealthState {
  if (!input.configured) return 'disabled';
  if (input.circuit?.state === 'OPEN') return 'cooldown';
  if (input.circuit?.state === 'HALF_OPEN') return 'degraded';
  if ((input.circuit?.recentFailures ?? 0) > 0) return 'degraded';
  if (input.routerHealthy === false) return 'degraded';
  return 'healthy';
}

export async function buildAndPersistProviderHealthSnapshot(input: {
  configuredProviders: Record<string, boolean>;
  circuitSnapshots: ProviderCircuitSnapshot[];
  routerHealth?: Record<string, string>;
}): Promise<Record<string, ProviderHealthEntry>> {
  const out: Record<string, ProviderHealthEntry> = {};
  const nowIso = new Date().toISOString();

  for (const [provider, configured] of Object.entries(input.configuredProviders)) {
    const key = provider.toLowerCase().trim();
    const circuit = input.circuitSnapshots.find(
      (s) => s.provider === key || s.provider.startsWith(`${key}::`)
    );
    const routerHealthy = input.routerHealth?.[key]
      ? input.routerHealth[key] === 'healthy'
      : undefined;

    const entry: ProviderHealthEntry = {
      provider: key,
      state: classifyProviderHealthState({ configured, circuit, routerHealthy }),
      circuitState: circuit?.state || 'CLOSED',
      recentFailures: circuit?.recentFailures ?? 0,
      remainingCooldownMs: circuit?.remainingCooldownMs ?? 0,
      lastError: circuit?.lastError ?? null,
      updatedAt: nowIso,
    };

    out[key] = entry;
    void runtimeStore
      .set(RUNTIME_KEYS.providerHealth(key), entry, PROVIDER_HEALTH_TTL_SECONDS)
      .catch(() => {});
  }

  return out;
}
