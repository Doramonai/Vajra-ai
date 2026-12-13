import type { SelectableModelItem } from './models';

export type ModelSelectorStatusKind =
  | 'verified'
  | 'configured'
  | 'unavailable'
  | 'listed';

export type SelectorProviderKey =
  | 'gemini'
  | 'groq'
  | 'nvidia'
  | 'cloudflare'
  | 'openrouter'
  | 'sarvam';

export type PingStateKind =
  | 'idle'
  | 'loading'
  | 'valid'
  | 'invalid'
  | 'not_configured'
  | 'auth_required'
  | 'quota_exceeded'
  | 'connection_failed'
  | 'server_error';

export interface ProviderCredentialState {
  configured: boolean;
  pingStatus?: PingStateKind;
  latencyMs?: number;
}

export interface DiagnosticModelStatusEntry {
  id: string;
  status?: string;
  latencyMs?: number;
}

export interface HealthManagerProviderEntry {
  connectivity?: 'connected' | 'degraded' | 'unreachable' | 'unknown' | 'not_configured';
  quotaStatus?: 'ok' | 'rate_limited' | 'daily_exhausted' | 'invalid_key';
  lastSuccessModel?: string;
  successfulRequests?: number;
  failedRequests?: number;
}

export interface ModelSelectorStatusContext {
  providers: Record<SelectorProviderKey, ProviderCredentialState>;
  diagnosticModels?: DiagnosticModelStatusEntry[];
  healthManagerProviders?: Partial<Record<SelectorProviderKey, HealthManagerProviderEntry>>;
}

export interface ResolvedModelSelectorStatus {
  kind: ModelSelectorStatusKind;
  badgeLabel: string;
  subLabel: string;
  credentialsConfigured: boolean;
  healthVerified: boolean;
  temporarilyUnavailable: boolean;
  badgeClassName: string;
}

const PROVIDER_KEYS: SelectorProviderKey[] = [
  'gemini',
  'groq',
  'nvidia',
  'cloudflare',
  'openrouter',
  'sarvam',
];

function isFailurePingStatus(status?: PingStateKind): boolean {
  return (
    status === 'invalid' ||
    status === 'quota_exceeded' ||
    status === 'connection_failed' ||
    status === 'server_error' ||
    status === 'auth_required' ||
    status === 'not_configured'
  );
}

export function resolveSelectableModelStatus(
  model: SelectableModelItem,
  ctx: ModelSelectorStatusContext
): ResolvedModelSelectorStatus {
  if (model.tier === 'hybrid') {
    const anyConfigured = PROVIDER_KEYS.some((k) => ctx.providers[k]?.configured);
    const anyVerified = PROVIDER_KEYS.some((k) => {
      const p = ctx.providers[k];
      const hm = ctx.healthManagerProviders?.[k];
      return (
        p?.pingStatus === 'valid' ||
        (hm?.connectivity === 'connected' && (hm.successfulRequests || 0) > 0)
      );
    });
    if (anyVerified) {
      return {
        kind: 'verified',
        badgeLabel: 'Health Verified',
        subLabel: 'Listed · Auto-cascade has verified provider health',
        credentialsConfigured: true,
        healthVerified: true,
        temporarilyUnavailable: false,
        badgeClassName: 'bg-emerald-950/70 text-emerald-300 border-emerald-500/40',
      };
    }
    if (anyConfigured) {
      return {
        kind: 'configured',
        badgeLabel: 'Credentials Configured',
        subLabel: 'Listed · Keys configured (run health check to verify live)',
        credentialsConfigured: true,
        healthVerified: false,
        temporarilyUnavailable: false,
        badgeClassName: 'bg-sky-950/70 text-sky-300 border-sky-500/40',
      };
    }
    return {
      kind: 'unavailable',
      badgeLabel: 'Temporarily Unavailable',
      subLabel: 'Listed · No provider credentials configured',
      credentialsConfigured: false,
      healthVerified: false,
      temporarilyUnavailable: true,
      badgeClassName: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
    };
  }

  const providerKey = model.tier as SelectorProviderKey;
  const prov = ctx.providers[providerKey] || { configured: false, pingStatus: 'idle' };
  const hm = ctx.healthManagerProviders?.[providerKey];
  const diag = ctx.diagnosticModels?.find((d) => d.id === model.id);

  const credentialsConfigured = Boolean(prov.configured);

  if (model.gated || diag?.status === 'gated') {
    return {
      kind: 'unavailable',
      badgeLabel: 'Gated Access',
      subLabel: 'Listed · Requires provider access approval form',
      credentialsConfigured,
      healthVerified: false,
      temporarilyUnavailable: true,
      badgeClassName: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
    };
  }

  // 1. Missing credentials -> Listed, Not Configured / Temporarily Unavailable
  if (!credentialsConfigured || prov.pingStatus === 'not_configured') {
    return {
      kind: 'unavailable',
      badgeLabel: 'Not Configured',
      subLabel: 'Listed · Temporarily unavailable until provider credentials are configured',
      credentialsConfigured: false,
      healthVerified: false,
      temporarilyUnavailable: true,
      badgeClassName: 'bg-slate-900 text-slate-400 border-slate-700',
    };
  }

  // 2. Explicit failure from diagnostics, ping, or health manager -> Temporarily Unavailable
  if (diag && (diag.status === 'unavailable' || diag.status === 'timeout' || diag.status === 'deprecated')) {
    return {
      kind: 'unavailable',
      badgeLabel: diag.status === 'deprecated' ? 'Deprecated' : 'Temporarily Unavailable',
      subLabel: `Listed · Health check reported ${diag.status}`,
      credentialsConfigured: true,
      healthVerified: false,
      temporarilyUnavailable: true,
      badgeClassName: 'bg-rose-950/60 text-rose-300 border-rose-500/40',
    };
  }

  if (isFailurePingStatus(prov.pingStatus)) {
    const failureDetail =
      prov.pingStatus === 'invalid'
        ? 'Invalid key'
        : prov.pingStatus === 'quota_exceeded'
        ? 'Quota exceeded'
        : prov.pingStatus === 'auth_required'
        ? 'Auth required'
        : 'Health check failed';
    return {
      kind: 'unavailable',
      badgeLabel: 'Temporarily Unavailable',
      subLabel: `Listed · ${failureDetail}`,
      credentialsConfigured: true,
      healthVerified: false,
      temporarilyUnavailable: true,
      badgeClassName: 'bg-rose-950/60 text-rose-300 border-rose-500/40',
    };
  }

  if (
    hm &&
    (hm.connectivity === 'degraded' ||
      hm.connectivity === 'unreachable' ||
      (hm.quotaStatus && hm.quotaStatus !== 'ok'))
  ) {
    return {
      kind: 'unavailable',
      badgeLabel: 'Temporarily Unavailable',
      subLabel: `Listed · Provider ${hm.quotaStatus && hm.quotaStatus !== 'ok' ? hm.quotaStatus : hm.connectivity}`,
      credentialsConfigured: true,
      healthVerified: false,
      temporarilyUnavailable: true,
      badgeClassName: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
    };
  }

  // 3. Health Verified ONLY when a real health check or successful runtime probe confirmed it
  const modelDiagnosedOnline = Boolean(diag && diag.status === 'online');
  const providerPingValid = prov.pingStatus === 'valid';
  const healthManagerVerified = Boolean(
    hm &&
      hm.connectivity === 'connected' &&
      (hm.successfulRequests || 0) > 0 &&
      (!hm.lastSuccessModel || hm.lastSuccessModel === model.id)
  );

  if (modelDiagnosedOnline || providerPingValid || healthManagerVerified) {
    const latency = diag?.latencyMs ?? prov.latencyMs;
    return {
      kind: 'verified',
      badgeLabel: typeof latency === 'number' ? `Health Verified · ${latency}ms` : 'Health Verified',
      subLabel: 'Listed · Credentials configured · Health check passed',
      credentialsConfigured: true,
      healthVerified: true,
      temporarilyUnavailable: false,
      badgeClassName: 'bg-emerald-950/70 text-emerald-300 border-emerald-500/40',
    };
  }

  // 4. Credentials configured, but NOT yet health-verified (never claim live/active without check)
  return {
    kind: 'configured',
    badgeLabel: 'Credentials Configured',
    subLabel: 'Listed · Key present (health check not yet verified)',
    credentialsConfigured: true,
    healthVerified: false,
    temporarilyUnavailable: false,
    badgeClassName: 'bg-sky-950/70 text-sky-300 border-sky-500/40',
  };
}

export function summarizeSelectorStatuses(
  models: SelectableModelItem[],
  ctx: ModelSelectorStatusContext
): {
  listed: number;
  verified: number;
  configured: number;
  unavailable: number;
} {
  let verified = 0;
  let configured = 0;
  let unavailable = 0;

  for (const m of models) {
    const st = resolveSelectableModelStatus(m, ctx);
    if (st.kind === 'verified') verified++;
    else if (st.kind === 'configured') configured++;
    else if (st.kind === 'unavailable') unavailable++;
  }

  return {
    listed: models.length,
    verified,
    configured,
    unavailable,
  };
}
