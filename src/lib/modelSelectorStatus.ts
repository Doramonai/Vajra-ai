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

export type CredentialSourceKind = 'server' | 'custom' | 'none';

export interface ProviderCredentialState {
  configured: boolean;
  source?: CredentialSourceKind;
  pingStatus?: PingStateKind;
  latencyMs?: number;
}

export interface ServerProviderAvailabilityMap {
  gemini?: boolean;
  groq?: boolean;
  nvidia?: boolean;
  cloudflare?: boolean;
  openrouter?: boolean;
  sarvam?: boolean;
  tavily?: boolean;
  exa?: boolean;
  firecrawl?: boolean;
  brightdata?: boolean;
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
  credentialSource: CredentialSourceKind;
  healthVerified: boolean;
  temporarilyUnavailable: boolean;
  badgeClassName: string;
}

export const SELECTOR_PROVIDER_KEYS: SelectorProviderKey[] = [
  'gemini',
  'groq',
  'nvidia',
  'cloudflare',
  'openrouter',
  'sarvam',
];

export const SERVER_KEY_STATUS_LABEL = 'Server Key Set';
export const CUSTOM_KEY_STATUS_LABEL = 'Custom Key Set';

const PROVIDER_KEYS = SELECTOR_PROVIDER_KEYS;

export function getVisibleSelectableModels(models: SelectableModelItem[]): SelectableModelItem[] {
  return models.filter((m) => !m.backgroundOnly && m.userSelectableInChat !== false);
}

export function buildUnifiedProviderStatusContext(params: {
  serverAvailability?: ServerProviderAvailabilityMap | null;
  customKeys?: Partial<Record<SelectorProviderKey, boolean>>;
  pingStates?: Partial<Record<SelectorProviderKey, { status?: PingStateKind; latencyMs?: number }>>;
  diagnosticModels?: DiagnosticModelStatusEntry[];
  healthManagerProviders?: Partial<Record<SelectorProviderKey, HealthManagerProviderEntry>>;
}): ModelSelectorStatusContext {
  const readProviderValue = <T,>(
    obj: Partial<Record<SelectorProviderKey, T>> | null | undefined,
    key: SelectorProviderKey
  ): T | undefined => {
    if (!obj) return undefined;
    const entry = Object.entries(obj).find(([k]) => k === key);
    return entry?.[1];
  };
  const providerEntries: Array<[SelectorProviderKey, ProviderCredentialState]> = [];
  for (const key of PROVIDER_KEYS) {
    const hasCustom = Boolean(readProviderValue(params.customKeys, key));
    const hasServer = Boolean(readProviderValue(params.serverAvailability ?? undefined, key));
    const source: CredentialSourceKind = hasCustom ? 'custom' : hasServer ? 'server' : 'none';
    const ping = readProviderValue(params.pingStates, key);
    providerEntries.push([
      key,
      {
        configured: hasCustom || hasServer,
        source,
        pingStatus: ping?.status ?? 'idle',
        latencyMs: ping?.latencyMs,
      },
    ]);
  }
  const providers = Object.fromEntries(providerEntries) as Record<SelectorProviderKey, ProviderCredentialState>;
  return {
    providers,
    diagnosticModels: params.diagnosticModels,
    healthManagerProviders: params.healthManagerProviders,
  };
}

function getProviderEntry<T>(
  record: Partial<Record<SelectorProviderKey, T>> | undefined,
  key: SelectorProviderKey
): T | undefined {
  if (!record) return undefined;
  return Object.entries(record).find(([k]) => k === key)?.[1];
}

export function getHeaderConnectionStatus(
  ctx?: ModelSelectorStatusContext
): { isOnline: boolean; label: string } {
  if (!ctx) {
    return { isOnline: false, label: 'कॉन्फ़िग लंबित' };
  }
  const anyConfigured = PROVIDER_KEYS.some((k) => getProviderEntry(ctx.providers, k)?.configured);
  if (anyConfigured) {
    return { isOnline: true, label: 'ऑनलाइन' };
  }
  return { isOnline: false, label: 'कॉन्फ़िग लंबित' };
}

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
    const anyCustom = PROVIDER_KEYS.some((k) => getProviderEntry(ctx.providers, k)?.source === 'custom');
    const anyServer = PROVIDER_KEYS.some((k) => getProviderEntry(ctx.providers, k)?.source === 'server');
    const anyConfigured = PROVIDER_KEYS.some((k) => getProviderEntry(ctx.providers, k)?.configured);
    const derivedSource: CredentialSourceKind = anyCustom ? 'custom' : anyServer ? 'server' : anyConfigured ? 'server' : 'none';
    const anyVerified = PROVIDER_KEYS.some((k) => {
      const p = getProviderEntry(ctx.providers, k);
      const hm = getProviderEntry(ctx.healthManagerProviders, k);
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
        credentialSource: derivedSource,
        healthVerified: true,
        temporarilyUnavailable: false,
        badgeClassName: 'bg-emerald-950/70 text-emerald-300 border-emerald-500/40',
      };
    }
    if (anyConfigured) {
      const badgeLabel =
        derivedSource === 'custom' ? CUSTOM_KEY_STATUS_LABEL : SERVER_KEY_STATUS_LABEL;
      return {
        kind: 'configured',
        badgeLabel,
        subLabel:
          derivedSource === 'custom'
            ? 'Listed · Custom API key saved (run health check to verify live)'
            : 'Listed · Backend server key configured (run health check to verify live)',
        credentialsConfigured: true,
        credentialSource: derivedSource,
        healthVerified: false,
        temporarilyUnavailable: false,
        badgeClassName: 'bg-sky-950/70 text-sky-300 border-sky-500/40',
      };
    }
    return {
      kind: 'unavailable',
      badgeLabel: 'Not Configured',
      subLabel: 'Listed · No provider credentials configured',
      credentialsConfigured: false,
      credentialSource: 'none',
      healthVerified: false,
      temporarilyUnavailable: true,
      badgeClassName: 'bg-slate-900 text-slate-300 border-slate-700',
    };
  }

  const providerKey = model.tier as SelectorProviderKey;
  const prov = getProviderEntry(ctx.providers, providerKey) || { configured: false, source: 'none', pingStatus: 'idle' };
  const hm = getProviderEntry(ctx.healthManagerProviders, providerKey);
  const diag = ctx.diagnosticModels?.find((d) => d.id === model.id);

  const credentialsConfigured = Boolean(prov.configured);
  const credentialSource: CredentialSourceKind = prov.source ?? (credentialsConfigured ? 'server' : 'none');

  if (model.gated || diag?.status === 'gated') {
    return {
      kind: 'unavailable',
      badgeLabel: 'Gated Access',
      subLabel: 'Listed · Requires provider access approval form',
      credentialsConfigured,
      credentialSource,
      healthVerified: false,
      temporarilyUnavailable: true,
      badgeClassName: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
    };
  }

  // 1. Missing credentials -> Listed, Not Configured
  if (!credentialsConfigured || prov.pingStatus === 'not_configured') {
    return {
      kind: 'unavailable',
      badgeLabel: 'Not Configured',
      subLabel: 'Listed · Set an API key or enable server key to use this model',
      credentialsConfigured: false,
      credentialSource: 'none',
      healthVerified: false,
      temporarilyUnavailable: true,
      badgeClassName: 'bg-slate-900 text-slate-300 border-slate-700',
    };
  }

  // 2. Explicit failure from diagnostics, ping, or health manager -> Temporarily Unavailable
  if (diag && (diag.status === 'unavailable' || diag.status === 'timeout' || diag.status === 'deprecated')) {
    return {
      kind: 'unavailable',
      badgeLabel: diag.status === 'deprecated' ? 'Deprecated' : 'Temporarily Unavailable',
      subLabel: `Listed · Health check reported ${diag.status}`,
      credentialsConfigured: true,
      credentialSource,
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
      credentialSource,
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
      credentialSource,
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
      credentialSource,
      healthVerified: true,
      temporarilyUnavailable: false,
      badgeClassName: 'bg-emerald-950/70 text-emerald-300 border-emerald-500/40',
    };
  }

  // 4. Credentials configured, distinguish Server Key Set vs Custom Key Set (never claim Live/Active unverified)
  return {
    kind: 'configured',
    badgeLabel: credentialSource === 'custom' ? CUSTOM_KEY_STATUS_LABEL : SERVER_KEY_STATUS_LABEL,
    subLabel:
      credentialSource === 'custom'
        ? 'Listed · Custom key saved (run health check to verify live)'
        : 'Listed · Backend environment key configured (run health check to verify live)',
    credentialsConfigured: true,
    credentialSource,
    healthVerified: false,
    temporarilyUnavailable: false,
    badgeClassName:
      credentialSource === 'custom'
        ? 'bg-emerald-950/60 text-emerald-300 border-emerald-500/35'
        : 'bg-sky-950/70 text-sky-300 border-sky-500/40',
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
  byProvider: Record<string, number>;
} {
  let verified = 0;
  let configured = 0;
  let unavailable = 0;
  const byProvider: Record<string, number> = {};

  for (const m of models) {
    byProvider[m.tier] = (byProvider[m.tier] || 0) + 1;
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
    byProvider,
  };
}
