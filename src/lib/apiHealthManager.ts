/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Central API Health Manager
 * Tracks provider connectivity, auth readiness, quota state, latency EMA,
 * last successful request, last error with structured error classification,
 * and active fallback routing metadata — strictly keeping all secrets redacted.
 */

import { providerCircuitBreaker } from './circuitBreaker.ts';

export type ProviderId =
  | 'gemini'
  | 'groq'
  | 'nvidia'
  | 'cloudflare'
  | 'openrouter'
  | 'sarvam'
  | 'tavily'
  | 'exa'
  | 'firecrawl'
  | 'brightdata'
  | 'open_meteo';

export type ErrorClassification =
  | 'OK'
  | 'AUTH_MISSING'
  | 'AUTH_INVALID'
  | 'QUOTA_EXHAUSTED_429'
  | 'HIGH_DEMAND_503'
  | 'MODEL_NOT_FOUND_404'
  | 'UNSUPPORTED_PARAM_400'
  | 'NETWORK_TIMEOUT'
  | 'NETWORK_ERROR'
  | 'SERVER_ERROR_500';

export type DetailedErrorCategory =
  | 'FIREBASE_AUTH_ERROR'
  | 'MISSING_PROVIDER_API_KEY'
  | 'INVALID_PROVIDER_API_KEY'
  | 'EXPIRED_PROVIDER_API_KEY'
  | 'PROVIDER_QUOTA_EXCEEDED'
  | 'PROVIDER_SERVER_ERROR'
  | 'NETWORK_CONNECTION_ERROR'
  | 'SERVER_CONFIG_MISSING';

export const ERROR_CATEGORY_LABELS: Record<DetailedErrorCategory, string> = {
  FIREBASE_AUTH_ERROR: 'Firebase Authentication Error',
  MISSING_PROVIDER_API_KEY: 'Missing Provider API Key',
  INVALID_PROVIDER_API_KEY: 'Invalid Provider API Key',
  EXPIRED_PROVIDER_API_KEY: 'Expired Provider API Key',
  PROVIDER_QUOTA_EXCEEDED: 'Provider Quota Exceeded',
  PROVIDER_SERVER_ERROR: 'Provider Server Error',
  NETWORK_CONNECTION_ERROR: 'Network Connection Error',
  SERVER_CONFIG_MISSING: 'Server Configuration Missing',
};

export function classifyProviderErrorCategory(rawError: unknown, statusCode?: number): DetailedErrorCategory {
  const msg = String(rawError instanceof Error ? rawError.message : (rawError as { message?: unknown })?.message || rawError || '').toLowerCase();

  // Missing key
  if (
    msg.includes('not configured') ||
    msg.includes('missing') ||
    msg.includes('no api key') ||
    msg.includes('key not provided')
  ) {
    return 'MISSING_PROVIDER_API_KEY';
  }

  // Quota
  if (
    statusCode === 429 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('exhausted')
  ) {
    return 'PROVIDER_QUOTA_EXCEEDED';
  }

  // Expired
  if (
    msg.includes('expired') ||
    msg.includes('billing is disabled') ||
    msg.includes('subscription')
  ) {
    return 'EXPIRED_PROVIDER_API_KEY';
  }

  // Invalid key
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('invalid_api_key') ||
    msg.includes('key not found') ||
    msg.includes('forbidden') ||
    msg.includes('unauthorized') ||
    msg.includes('invalid api key') ||
    msg.includes('permission_denied')
  ) {
    return 'INVALID_PROVIDER_API_KEY';
  }

  // Network connection error
  if (
    msg.includes('econnrefused') ||
    msg.includes('fetch failed') ||
    msg.includes('enotfound') ||
    msg.includes('etimedout') ||
    msg.includes('network') ||
    msg.includes('timeout')
  ) {
    return 'NETWORK_CONNECTION_ERROR';
  }

  // Server error
  if (
    (statusCode && statusCode >= 500) ||
    msg.includes('bad gateway') ||
    msg.includes('service unavailable') ||
    msg.includes('internal server error') ||
    msg.includes('upstream')
  ) {
    return 'PROVIDER_SERVER_ERROR';
  }

  return 'PROVIDER_SERVER_ERROR';
}

export interface ProviderHealthState {
  provider: ProviderId;
  displayName: string;
  connectivity: 'connected' | 'degraded' | 'unconfigured' | 'unreachable';
  authStatus: 'authenticated_env' | 'authenticated_custom' | 'missing_key' | 'invalid_key' | 'public_no_key';
  quotaStatus: 'ok' | 'rate_limited' | 'daily_quota_exhausted';
  rollingLatencyMs: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  lastSuccessAt: string | null;
  lastSuccessModel: string | null;
  lastErrorAt: string | null;
  lastErrorMessage: string | null;
  lastErrorClass: ErrorClassification;
}

export interface FallbackEventRecord {
  timestamp: string;
  fromModel: string;
  toModel: string;
  reason: string;
  errorClass: ErrorClassification;
}

function sanitizeErrorMessage(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/gsk_[0-9A-Za-z\-_]{16,}/g, '[REDACTED_GROQ_KEY]')
    .replace(/nvapi-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_NVIDIA_KEY]')
    .replace(/tvly-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_TAVILY_KEY]')
    .replace(/cfut_[0-9A-Za-z\-_]{16,}/g, '[REDACTED_CF_TOKEN]')
    .replace(/sk-or-v1-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_OPENROUTER_KEY]')
    .replace(/sk_[0-9A-Za-z\-_]{16,}/g, '[REDACTED_SARVAM_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z\-_.]{12,}/gi, 'Bearer [REDACTED_TOKEN]')
    .slice(0, 260);
}

export function classifyApiError(rawError: unknown, statusCode?: number): ErrorClassification {
  const msg = String(rawError instanceof Error ? rawError.message : (rawError as { message?: unknown })?.message || rawError || '').toLowerCase();
  if (statusCode === 401 || statusCode === 403 || msg.includes('api key not valid') || msg.includes('permission_denied') || msg.includes('invalid_api_key')) {
    return 'AUTH_INVALID';
  }
  if (statusCode === 429 || msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('quota')) {
    return 'QUOTA_EXHAUSTED_429';
  }
  if (statusCode === 503 || msg.includes('503') || msg.includes('unavailable') || msg.includes('overloaded')) {
    return 'HIGH_DEMAND_503';
  }
  if (statusCode === 404 || msg.includes('not_found') || msg.includes('is not found')) {
    return 'MODEL_NOT_FOUND_404';
  }
  if (statusCode === 400 || msg.includes('invalid_argument') || msg.includes('thinking') || msg.includes('unsupported')) {
    return 'UNSUPPORTED_PARAM_400';
  }
  if (msg.includes('timeout') || msg.includes('aborted') || msg.includes('timeouterror')) {
    return 'NETWORK_TIMEOUT';
  }
  if (msg.includes('fetch failed') || msg.includes('econn') || msg.includes('enotfound') || msg.includes('network')) {
    return 'NETWORK_ERROR';
  }
  return 'SERVER_ERROR_500';
}

class CentralApiHealthManager {
  private providers = new Map<ProviderId, ProviderHealthState>();
  private fallbackHistory: FallbackEventRecord[] = [];
  private readonly maxFallbackHistory = 20;

  constructor() {
    this.initProviders();
  }

  private initProviders() {
    this.providers.set('gemini', {
      provider: 'gemini',
      displayName: 'Google Gemini API (4 Hydrogen / 3.1 / 3.5)',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('groq', {
      provider: 'groq',
      displayName: 'Groq Cloud Inference (GPT-OSS / Qwen / Whisper / Guard)',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('nvidia', {
      provider: 'nvidia',
      displayName: 'NVIDIA NIM Cloud (Nemotron / Mistral / Kimi / Flux / Riva)',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('cloudflare', {
      provider: 'cloudflare',
      displayName: 'Cloudflare Workers AI (Flux.2 / Gemma 4 / Llama 4 / Qwen 3)',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('openrouter', {
      provider: 'openrouter',
      displayName: 'OpenRouter Free Cascade (Auto / Gemma 4 / Nemotron / Muse / Flint)',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('sarvam', {
      provider: 'sarvam',
      displayName: 'Sarvam AI (Sarvam-105B / Saaras v4 STT / Bulbul v3 TTS)',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('tavily', {
      provider: 'tavily',
      displayName: 'Tavily Live Web Search',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('exa', {
      provider: 'exa',
      displayName: 'Exa AI Live Search',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('firecrawl', {
      provider: 'firecrawl',
      displayName: 'Firecrawl v2 Search & Scrape',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('brightdata', {
      provider: 'brightdata',
      displayName: 'Bright Data SERP API',
      connectivity: 'unconfigured',
      authStatus: 'missing_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });

    this.providers.set('open_meteo', {
      provider: 'open_meteo',
      displayName: 'Open-Meteo Weather Engine',
      connectivity: 'connected',
      authStatus: 'public_no_key',
      quotaStatus: 'ok',
      rollingLatencyMs: 0,
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      lastSuccessAt: null,
      lastSuccessModel: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      lastErrorClass: 'OK',
    });
  }

  public syncAuthConfig(config: {
    geminiEnvConfigured: boolean;
    geminiCustomConfigured?: boolean;
    groqEnvConfigured: boolean;
    groqCustomConfigured?: boolean;
    nvidiaEnvConfigured?: boolean;
    nvidiaCustomConfigured?: boolean;
    cloudflareEnvConfigured?: boolean;
    cloudflareCustomConfigured?: boolean;
    openrouterEnvConfigured?: boolean;
    openrouterCustomConfigured?: boolean;
    sarvamEnvConfigured?: boolean;
    sarvamCustomConfigured?: boolean;
    tavilyConfigured: boolean;
    exaConfigured?: boolean;
    firecrawlConfigured?: boolean;
    brightDataConfigured?: boolean;
  }) {
    const gem = this.providers.get('gemini')!;
    if (config.geminiCustomConfigured) {
      gem.authStatus = 'authenticated_custom';
    } else if (config.geminiEnvConfigured) {
      gem.authStatus = 'authenticated_env';
    } else {
      gem.authStatus = 'missing_key';
      gem.connectivity = 'unconfigured';
    }
    if (gem.authStatus !== 'missing_key' && gem.connectivity === 'unconfigured') {
      gem.connectivity = 'connected';
    }

    const groq = this.providers.get('groq')!;
    if (config.groqCustomConfigured) {
      groq.authStatus = 'authenticated_custom';
    } else if (config.groqEnvConfigured) {
      groq.authStatus = 'authenticated_env';
    } else {
      groq.authStatus = 'missing_key';
      groq.connectivity = 'unconfigured';
    }
    if (groq.authStatus !== 'missing_key' && groq.connectivity === 'unconfigured') {
      groq.connectivity = 'connected';
    }

    const nvidia = this.providers.get('nvidia')!;
    if (config.nvidiaCustomConfigured) {
      nvidia.authStatus = 'authenticated_custom';
    } else if (config.nvidiaEnvConfigured) {
      nvidia.authStatus = 'authenticated_env';
    } else {
      nvidia.authStatus = 'missing_key';
      nvidia.connectivity = 'unconfigured';
    }
    if (nvidia.authStatus !== 'missing_key' && nvidia.connectivity === 'unconfigured') {
      nvidia.connectivity = 'connected';
    }

    const cloudflare = this.providers.get('cloudflare');
    if (cloudflare) {
      if (config.cloudflareCustomConfigured) {
        cloudflare.authStatus = 'authenticated_custom';
      } else if (config.cloudflareEnvConfigured) {
        cloudflare.authStatus = 'authenticated_env';
      } else {
        cloudflare.authStatus = 'missing_key';
        cloudflare.connectivity = 'unconfigured';
      }
      if (cloudflare.authStatus !== 'missing_key' && cloudflare.connectivity === 'unconfigured') {
        cloudflare.connectivity = 'connected';
      }
    }

    const openrouter = this.providers.get('openrouter');
    if (openrouter) {
      if (config.openrouterCustomConfigured) {
        openrouter.authStatus = 'authenticated_custom';
      } else if (config.openrouterEnvConfigured) {
        openrouter.authStatus = 'authenticated_env';
      } else {
        openrouter.authStatus = 'missing_key';
        openrouter.connectivity = 'unconfigured';
      }
      if (openrouter.authStatus !== 'missing_key' && openrouter.connectivity === 'unconfigured') {
        openrouter.connectivity = 'connected';
      }
    }

    const sarvam = this.providers.get('sarvam');
    if (sarvam) {
      if (config.sarvamCustomConfigured) {
        sarvam.authStatus = 'authenticated_custom';
      } else if (config.sarvamEnvConfigured) {
        sarvam.authStatus = 'authenticated_env';
      } else {
        sarvam.authStatus = 'missing_key';
        sarvam.connectivity = 'unconfigured';
      }
      if (sarvam.authStatus !== 'missing_key' && sarvam.connectivity === 'unconfigured') {
        sarvam.connectivity = 'connected';
      }
    }

    const tavily = this.providers.get('tavily')!;
    tavily.authStatus = config.tavilyConfigured ? 'authenticated_env' : 'missing_key';
    if (!config.tavilyConfigured) {
      tavily.connectivity = 'unconfigured';
    } else if (tavily.connectivity === 'unconfigured') {
      tavily.connectivity = 'connected';
    }

    for (const [id, isConfigured] of [
      ['exa', Boolean(config.exaConfigured)],
      ['firecrawl', Boolean(config.firecrawlConfigured)],
      ['brightdata', Boolean(config.brightDataConfigured)],
    ] as const) {
      const slot = this.providers.get(id);
      if (slot) {
        slot.authStatus = isConfigured ? 'authenticated_env' : 'missing_key';
        if (!isConfigured) {
          slot.connectivity = 'unconfigured';
        } else if (slot.connectivity === 'unconfigured') {
          slot.connectivity = 'connected';
        }
      }
    }
  }

  private modelStats: Map<
    string,
    {
      provider: ProviderId;
      modelId: string;
      lastTestAt?: string;
      lastSuccessAt?: string;
      lastErrorAt?: string;
      lastErrorCode?: string;
      lastLatencyMs?: number;
      lastErrorClass?: ErrorClassification;
      consecutiveFailures: number;
    }
  > = new Map();

  private upsertModelKey(provider: ProviderId, model: string): string {
    return `${provider}::${model}`;
  }

  public getModelHealthRecord(provider: string, modelId: string) {
    const rec = this.modelStats.get(`${provider}::${modelId}`);
    const pSlot = this.providers.get(provider as ProviderId);
    const credConfigured =
      provider === 'hybrid'
        ? Array.from(this.providers.values()).some((p) => p.authStatus !== 'missing_key')
        : pSlot
        ? pSlot.authStatus !== 'missing_key'
        : false;
    if (!rec) {
      return {
        status: (credConfigured ? 'READY' : 'NOT_TESTED') as
          | 'NOT_TESTED'
          | 'READY'
          | 'PASS'
          | 'DEGRADED'
          | 'FAILED'
          | 'QUOTA_EXCEEDED',
      };
    }
    if (rec.lastErrorClass === 'QUOTA_EXHAUSTED_429') {
      return {
        status: 'QUOTA_EXCEEDED' as const,
        lastTestAt: rec.lastTestAt,
        lastSuccessAt: rec.lastSuccessAt,
        lastErrorCode: rec.lastErrorCode,
        lastLatencyMs: rec.lastLatencyMs,
      };
    }
    if (rec.consecutiveFailures >= 2 || (!rec.lastSuccessAt && rec.lastErrorAt)) {
      return {
        status: 'FAILED' as const,
        lastTestAt: rec.lastTestAt,
        lastSuccessAt: rec.lastSuccessAt,
        lastErrorCode: rec.lastErrorCode,
        lastLatencyMs: rec.lastLatencyMs,
      };
    }
    if (rec.lastSuccessAt && rec.consecutiveFailures === 1) {
      return {
        status: 'DEGRADED' as const,
        lastTestAt: rec.lastTestAt,
        lastSuccessAt: rec.lastSuccessAt,
        lastErrorCode: rec.lastErrorCode,
        lastLatencyMs: rec.lastLatencyMs,
      };
    }
    if (rec.lastSuccessAt) {
      return {
        status: 'PASS' as const,
        lastTestAt: rec.lastTestAt,
        lastSuccessAt: rec.lastSuccessAt,
        lastErrorCode: rec.lastErrorCode,
        lastLatencyMs: rec.lastLatencyMs,
      };
    }
    return {
      status: (credConfigured ? 'READY' : 'NOT_TESTED') as 'READY' | 'NOT_TESTED',
      lastTestAt: rec.lastTestAt,
    };
  }

  public recordSuccess(provider: ProviderId, model: string, latencyMs: number, options?: { scopeKey?: string }) {
    const breakerProviderKey = options?.scopeKey ? `${provider}:${options.scopeKey}` : provider;
    providerCircuitBreaker.recordSuccess(breakerProviderKey);
    if (model) {
      providerCircuitBreaker.recordSuccess(`${breakerProviderKey}::${model}`);
    }
    const nowIso = new Date().toISOString();
    const mKey = this.upsertModelKey(provider, model);
    this.modelStats.set(mKey, {
      provider,
      modelId: model,
      lastTestAt: nowIso,
      lastSuccessAt: nowIso,
      lastLatencyMs: Math.round(latencyMs),
      lastErrorClass: 'OK',
      consecutiveFailures: 0,
    });
    const p = this.providers.get(provider);
    if (!p) return;
    p.totalRequests += 1;
    p.successfulRequests += 1;
    p.connectivity = 'connected';
    p.quotaStatus = 'ok';
    p.lastSuccessAt = nowIso;
    p.lastSuccessModel = model;
    p.rollingLatencyMs = p.rollingLatencyMs === 0
      ? Math.round(latencyMs)
      : Math.round(0.25 * latencyMs + 0.75 * p.rollingLatencyMs);
    p.lastErrorClass = 'OK';
  }

  public recordFailure(
    provider: ProviderId,
    model: string,
    error: unknown,
    statusCode?: number,
    options?: { skipCircuitTrip?: boolean; retryAfterMs?: number; scopeKey?: string }
  ) {
    const errClass = classifyApiError(error, statusCode);
    const cleanMsg = sanitizeErrorMessage(
      String(error instanceof Error ? error.message : (error as { message?: unknown })?.message || error || 'Unknown provider error')
    );
    const nowIso = new Date().toISOString();
    const mKey = this.upsertModelKey(provider, model);
    const prev = this.modelStats.get(mKey);
    this.modelStats.set(mKey, {
      provider,
      modelId: model,
      lastTestAt: nowIso,
      lastSuccessAt: prev?.lastSuccessAt,
      lastErrorAt: nowIso,
      lastErrorCode: String(statusCode || errClass),
      lastErrorClass: errClass,
      lastLatencyMs: prev?.lastLatencyMs,
      consecutiveFailures: (prev?.consecutiveFailures || 0) + 1,
    });
    const breakerProviderKey = options?.scopeKey ? `${provider}:${options.scopeKey}` : provider;
    const isAuthErr = statusCode === 401 || statusCode === 403 || errClass === 'AUTH_INVALID';
    const isRateLimitOrOverload = statusCode === 429 || statusCode === 503 || statusCode === 504;
    if (model && (isAuthErr || isRateLimitOrOverload || !options?.skipCircuitTrip)) {
      providerCircuitBreaker.recordFailure(
        `${breakerProviderKey}::${model}`,
        statusCode,
        cleanMsg,
        Date.now(),
        { retryAfterMs: options?.retryAfterMs, immediateTrip: isAuthErr }
      );
    }
    if (!options?.skipCircuitTrip || isAuthErr) {
      providerCircuitBreaker.recordFailure(breakerProviderKey, statusCode, cleanMsg, Date.now(), {
        retryAfterMs: options?.retryAfterMs,
        immediateTrip: isAuthErr,
      });
    }
    const p = this.providers.get(provider);
    if (!p) return;

    p.totalRequests += 1;
    p.failedRequests += 1;
    p.lastErrorAt = nowIso;
    p.lastErrorMessage = `[${model}] ${cleanMsg}`;
    p.lastErrorClass = errClass;

    if (errClass === 'AUTH_INVALID') {
      p.authStatus = 'invalid_key';
      p.connectivity = 'unreachable';
    } else if (errClass === 'QUOTA_EXHAUSTED_429') {
      p.quotaStatus = cleanMsg.toLowerCase().includes('daily') || cleanMsg.toLowerCase().includes('per day')
        ? 'daily_quota_exhausted'
        : 'rate_limited';
      p.connectivity = 'degraded';
    } else if (errClass === 'HIGH_DEMAND_503' || errClass === 'NETWORK_TIMEOUT') {
      p.connectivity = 'degraded';
    } else if (errClass === 'NETWORK_ERROR') {
      p.connectivity = 'unreachable';
    }
  }

  public recordFallback(fromModel: string, toModel: string, reason: string, errorClass: ErrorClassification = 'SERVER_ERROR_500') {
    this.fallbackHistory.unshift({
      timestamp: new Date().toISOString(),
      fromModel,
      toModel,
      reason: sanitizeErrorMessage(reason),
      errorClass,
    });
    if (this.fallbackHistory.length > this.maxFallbackHistory) {
      this.fallbackHistory.pop();
    }
  }

  public resetProvider(provider: ProviderId) {
    providerCircuitBreaker.reset(provider);
    const p = this.providers.get(provider);
    if (!p) return;
    if (p.authStatus === 'missing_key') {
      p.connectivity = 'unconfigured';
    } else if (p.authStatus !== 'invalid_key') {
      p.connectivity = 'connected';
    }
    p.quotaStatus = 'ok';
    p.lastErrorClass = 'OK';
    p.lastErrorMessage = null;
    p.lastErrorAt = null;
  }

  public syncProviderSlot(
    provider: ProviderId,
    status: {
      connectivity?: 'connected' | 'degraded' | 'unconfigured' | 'unreachable';
      authStatus?: 'authenticated_env' | 'authenticated_custom' | 'missing_key' | 'invalid_key' | 'public_no_key';
    }
  ) {
    const p = this.providers.get(provider);
    if (!p) return;
    if (status.connectivity) p.connectivity = status.connectivity;
    if (status.authStatus) p.authStatus = status.authStatus;
  }

  public resetTransientErrors() {
    providerCircuitBreaker.reset();
    for (const p of this.providers.values()) {
      if (p.authStatus !== 'missing_key' && p.authStatus !== 'invalid_key') {
        p.connectivity = 'connected';
        p.quotaStatus = 'ok';
      }
    }
  }

  public getSnapshot() {
    const providerList = Array.from(this.providers.values());
    const anyDegraded = providerList.some((p) => p.connectivity === 'degraded' || p.connectivity === 'unreachable');
    return {
      status: anyDegraded ? 'degraded' : 'healthy',
      timestamp: new Date().toISOString(),
      providers: providerList,
      circuitBreakers: providerCircuitBreaker.getAllSnapshots(),
      recentFallbacks: this.fallbackHistory.slice(0, 10),
      lastFallback: this.fallbackHistory[0] || null,
    };
  }
}

export const apiHealthManager = new CentralApiHealthManager();
