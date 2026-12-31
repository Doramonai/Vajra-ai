/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared, zero-secret-leak validation & diagnostic helpers for:
 * - REDIS_URL (direct TCP Redis / TLS rediss:// URI)
 * - SUPABASE_URL (HTTPS Supabase project API URL)
 * - SUPABASE_SERVICE_ROLE_KEY (server-side service_role JWT / key)
 * - DATABASE_URL / SUPABASE_DB_URL (direct PostgreSQL / pgvector connection URI)
 *
 * SECURITY INVARIANT:
 * None of these helpers ever return, log, or embed raw secret values, passwords,
 * partial URLs, tokens, or connection-string hostnames in error messages or diagnostics.
 */

export type DatastoreVarState = 'missing' | 'invalid_format' | 'valid' | 'arcjet_redirected';

export interface RedisConfigValidationResult {
  valid: boolean;
  normalizedUrl: string;
  isArcjetKey: boolean;
  present: boolean;
  state: DatastoreVarState;
  tlsEnabled: boolean;
  reason?: string;
}

export type PostgresSourceVar =
  | 'DATABASE_URL'
  | 'POSTGRES_URL'
  | 'DIRECT_URL'
  | 'SUPABASE_DB_URL'
  | 'SUPABASE_POSTGRES_URL';

export interface PostgresConfigValidationResult {
  valid: boolean;
  present: boolean;
  state: Exclude<DatastoreVarState, 'arcjet_redirected'>;
  sourceVar: PostgresSourceVar | null;
  sslRecommended: boolean;
  explicitSslMode: boolean;
  reason?: string;
}

export interface SupabaseApiUrlValidationResult {
  valid: boolean;
  present: boolean;
  state: Exclude<DatastoreVarState, 'arcjet_redirected'>;
  reason?: string;
}

export interface DatastoreVarDiagnostic {
  variable: string;
  present: boolean;
  formatValid: boolean;
  state: DatastoreVarState;
  connected?: boolean;
  role: string;
  reason: string | null;
}

export interface DatastoreConfigDiagnosticsReport {
  activeRuntimeBackend: string;
  activeRateLimiterBackend: string;
  degraded: boolean;
  variables: DatastoreVarDiagnostic[];
  postgresResolution: {
    activeSourceVar: PostgresSourceVar | null;
    present: boolean;
    formatValid: boolean;
    state: Exclude<DatastoreVarState, 'arcjet_redirected'>;
    sslRecommended: boolean;
    explicitSslMode: boolean;
    reason: string | null;
  };
  notes: string[];
}

const GENERIC_PLACEHOLDER_PATTERNS = [
  'placeholder',
  'changeme',
  'change-me',
  'your_supabase',
  'your_redis',
  'your_postgres',
  'your-project.supabase.co',
  'example.com',
];

function stripMatchingQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isPlaceholderValue(val: string): boolean {
  const lower = val.toLowerCase();
  if (
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'none' ||
    /^<[^>]+>$/.test(val)
  ) {
    return true;
  }
  return GENERIC_PLACEHOLDER_PATTERNS.some((p) => lower.includes(p));
}

/**
 * Redacts connection URIs, passwords, and bearer/API tokens from error strings.
 */
export function redactConnectionSecrets(raw: unknown, maxLen = 280): string {
  const text = String(raw || '').trim();
  if (!text) return 'Unknown error';
  return text
    .replace(/\b((?:redis|rediss|postgres|postgresql|mysql):\/\/)[^\s"'`]+/gi, '$1[REDACTED]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [REDACTED]')
    .replace(/\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,})/g, '[REDACTED_JWT]')
    .replace(/\b(sbp_|sb_secret_|gsk_|nvapi-|AIza|sk-)[A-Za-z0-9._\-]{8,}/g, '[REDACTED_KEY]')
    .slice(0, maxLen);
}

/**
 * Validates REDIS_URL strictly without silently accepting shell commands or REST endpoints.
 */
export function validateRedisUrl(rawUrl: string): RedisConfigValidationResult {
  const raw = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!raw) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      present: false,
      state: 'missing',
      tlsEnabled: false,
    };
  }

  const trimmed = stripMatchingQuotes(raw);
  if (!trimmed) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      present: false,
      state: 'missing',
      tlsEnabled: false,
    };
  }

  // Detect Arcjet project key mistakenly entered as REDIS_URL
  if (/^(aj_|aj_prj_key_)/i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: true,
      present: false,
      state: 'arcjet_redirected',
      tlsEnabled: false,
      reason: 'Arcjet project key mistakenly configured as REDIS_URL',
    };
  }

  // Detect Upstash/Redis HTTP REST URL mistakenly pasted instead of TCP rediss:// URL
  if (/^https?:\/\//i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      present: true,
      state: 'invalid_format',
      tlsEnabled: false,
      reason: 'HTTP/HTTPS REST URL detected in REDIS_URL — use TCP Redis URL (rediss://default:PASSWORD@HOST:6379)',
    };
  }

  // Detect CLI command or KEY=VALUE snippet pasted into secret value
  if (/^redis-cli\b/i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      present: true,
      state: 'invalid_format',
      tlsEnabled: false,
      reason: 'redis-cli command pasted into REDIS_URL — paste only the rediss://... or redis://... URL',
    };
  }
  if (/^REDIS_URL=/i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      present: true,
      state: 'invalid_format',
      tlsEnabled: false,
      reason: 'REDIS_URL= prefix pasted into secret value — paste only the rediss://... or redis://... URL',
    };
  }

  // Reject known API keys, tokens, whitespace, or placeholder patterns
  if (
    /^(gsk_|nvapi-|sk-|AIza|<)/i.test(trimmed) ||
    trimmed.includes(' ') ||
    isPlaceholderValue(trimmed)
  ) {
    return {
      valid: false,
      normalizedUrl: '',
      isArcjetKey: false,
      present: true,
      state: 'invalid_format',
      tlsEnabled: false,
      reason: 'Invalid API key or placeholder passed as REDIS_URL',
    };
  }

  // Validate redis:// or rediss:// or unix://
  if (/^(redis|rediss|unix):\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'unix:') {
        if (!parsed.hostname || !/^[a-zA-Z0-9.-]+$/.test(parsed.hostname)) {
          return {
            valid: false,
            normalizedUrl: '',
            isArcjetKey: false,
            present: true,
            state: 'invalid_format',
            tlsEnabled: false,
            reason: 'Invalid hostname in Redis URL',
          };
        }
      }
      return {
        valid: true,
        normalizedUrl: trimmed,
        isArcjetKey: false,
        present: true,
        state: 'valid',
        tlsEnabled: parsed.protocol === 'rediss:',
      };
    } catch {
      return {
        valid: false,
        normalizedUrl: '',
        isArcjetKey: false,
        present: true,
        state: 'invalid_format',
        tlsEnabled: false,
        reason: 'Malformed Redis URL format',
      };
    }
  }

  // Validate host:port format
  const hostPortMatch = trimmed.match(/^([a-zA-Z0-9.-]+):([0-9]+)$/);
  if (hostPortMatch) {
    const port = parseInt(hostPortMatch[2], 10);
    if (port > 0 && port <= 65535) {
      return {
        valid: true,
        normalizedUrl: trimmed,
        isArcjetKey: false,
        present: true,
        state: 'valid',
        tlsEnabled: false,
      };
    }
  }

  return {
    valid: false,
    normalizedUrl: '',
    isArcjetKey: false,
    present: true,
    state: 'invalid_format',
    tlsEnabled: false,
    reason: 'Unrecognized REDIS_URL format',
  };
}

/**
 * Validates SUPABASE_URL (HTTPS project API endpoint, NOT a direct postgres:// URI).
 */
export function validateSupabaseApiUrl(rawUrl: string): SupabaseApiUrlValidationResult {
  const raw = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!raw) {
    return { valid: false, present: false, state: 'missing' };
  }
  const trimmed = stripMatchingQuotes(raw);
  if (!trimmed) {
    return { valid: false, present: false, state: 'missing' };
  }
  if (/^SUPABASE_URL=/i.test(trimmed)) {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      reason: 'SUPABASE_URL= prefix pasted into secret value — paste only the https://... project URL',
    };
  }
  if (/^(postgres|postgresql):\/\//i.test(trimmed)) {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      reason: 'Direct PostgreSQL URI detected in SUPABASE_URL — place postgres://... in DATABASE_URL and put the https://<project>.supabase.co API URL in SUPABASE_URL',
    };
  }
  if (isPlaceholderValue(trimmed)) {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      reason: 'Placeholder value detected in SUPABASE_URL',
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        valid: false,
        present: true,
        state: 'invalid_format',
        reason: 'SUPABASE_URL must use https:// (or http:// for local Supabase CLI)',
      };
    }
    if (!parsed.hostname) {
      return {
        valid: false,
        present: true,
        state: 'invalid_format',
        reason: 'SUPABASE_URL is missing a valid hostname',
      };
    }
    return { valid: true, present: true, state: 'valid' };
  } catch {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      reason: 'Malformed SUPABASE_URL format',
    };
  }
}

function hasLiteralBracketPlaceholder(val: string): boolean {
  // Allow IPv6 host literals like @[::1]:5432 or @[2001:db8::1]:5432, but reject template brackets like [YOUR-PASSWORD]
  const matches = val.match(/\[[^\]]+\]/g);
  if (!matches) return false;
  for (const token of matches) {
    const inner = token.slice(1, -1);
    const isIpv6Host = /^[0-9a-fA-F:]+$/.test(inner) && inner.includes(':');
    if (!isIpv6Host) {
      return true;
    }
  }
  return false;
}

/**
 * Validates a direct PostgreSQL connection string (`DATABASE_URL` or `SUPABASE_DB_URL`).
 * Never accepts a Supabase HTTPS project API URL or literal bracket placeholders as a Postgres URI.
 */
export function validatePostgresUrl(
  rawUrl: string,
  varName: PostgresSourceVar
): PostgresConfigValidationResult {
  const raw = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!raw) {
    return {
      valid: false,
      present: false,
      state: 'missing',
      sourceVar: null,
      sslRecommended: false,
      explicitSslMode: false,
    };
  }
  const trimmed = stripMatchingQuotes(raw);
  if (!trimmed) {
    return {
      valid: false,
      present: false,
      state: 'missing',
      sourceVar: null,
      sslRecommended: false,
      explicitSslMode: false,
    };
  }
  if (/^(DATABASE_URL|SUPABASE_DB_URL|POSTGRES_URL|DIRECT_URL|SUPABASE_POSTGRES_URL)=/i.test(trimmed)) {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      sourceVar: varName,
      sslRecommended: false,
      explicitSslMode: false,
      reason: `Environment variable prefix pasted into ${varName} — paste only the postgresql://... URI`,
    };
  }
  if (/^psql\b/i.test(trimmed)) {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      sourceVar: varName,
      sslRecommended: false,
      explicitSslMode: false,
      reason: `psql CLI command pasted into ${varName} — paste only the postgresql://... URI`,
    };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      sourceVar: varName,
      sslRecommended: false,
      explicitSslMode: false,
      reason: `HTTP/HTTPS URL detected in ${varName} — do not reuse SUPABASE_URL; provide the direct postgres:// or postgresql:// connection string`,
    };
  }
  if (hasLiteralBracketPlaceholder(trimmed)) {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      sourceVar: varName,
      sslRecommended: false,
      explicitSslMode: false,
      reason: `Literal bracket placeholder ([...]) detected in ${varName} — remove the square brackets or replace with the real credential/host`,
    };
  }
  if (/\s/.test(trimmed) || isPlaceholderValue(trimmed)) {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      sourceVar: varName,
      sslRecommended: false,
      explicitSslMode: false,
      reason: `Invalid whitespace or placeholder detected in ${varName}`,
    };
  }
  if (!/^(postgres|postgresql):\/\//i.test(trimmed)) {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      sourceVar: varName,
      sslRecommended: false,
      explicitSslMode: false,
      reason: `${varName} must start with postgres:// or postgresql://`,
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.hostname) {
      return {
        valid: false,
        present: true,
        state: 'invalid_format',
        sourceVar: varName,
        sslRecommended: false,
        explicitSslMode: false,
        reason: `${varName} is missing a valid hostname`,
      };
    }
    const isLoopback =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1';
    const explicitSslMode = Boolean(parsed.searchParams.get('sslmode'));
    return {
      valid: true,
      present: true,
      state: 'valid',
      sourceVar: varName,
      sslRecommended: !isLoopback,
      explicitSslMode,
    };
  } catch {
    return {
      valid: false,
      present: true,
      state: 'invalid_format',
      sourceVar: varName,
      sslRecommended: false,
      explicitSslMode: false,
      reason: `Malformed PostgreSQL URI in ${varName}`,
    };
  }
}

const POSTGRES_CANDIDATE_VARS: PostgresSourceVar[] = [
  'DATABASE_URL',
  'POSTGRES_URL',
  'DIRECT_URL',
  'SUPABASE_DB_URL',
  'SUPABASE_POSTGRES_URL',
];

/**
 * Resolves direct PostgreSQL / pgvector connection URI:
 * Checks DATABASE_URL, POSTGRES_URL, DIRECT_URL, SUPABASE_DB_URL, SUPABASE_POSTGRES_URL in order.
 * If an earlier variable has a malformed/literal-bracket value and a later variable is valid,
 * selects the valid variable instead of letting the stale bracketed secret shadow it.
 * Never exposes raw URIs.
 */
export function resolvePostgresConnectionConfig(
  env: NodeJS.ProcessEnv = process.env
): PostgresConfigValidationResult & { normalizedUrl: string; skippedInvalidVars?: string[] } {
  let firstInvalidResult: PostgresConfigValidationResult | null = null;
  const skippedInvalidVars: string[] = [];

  for (const varName of POSTGRES_CANDIDATE_VARS) {
    const rawVal = stripMatchingQuotes(String(Object.getOwnPropertyDescriptor(env, varName)?.value || ''));
    if (!rawVal) continue;
    const res = validatePostgresUrl(rawVal, varName);
    if (res.valid) {
      return {
        ...res,
        normalizedUrl: rawVal,
        ...(skippedInvalidVars.length > 0 ? { skippedInvalidVars } : {}),
      };
    }
    skippedInvalidVars.push(varName);
    if (!firstInvalidResult) {
      firstInvalidResult = res;
    }
  }

  if (firstInvalidResult) {
    return {
      ...firstInvalidResult,
      normalizedUrl: '',
      ...(skippedInvalidVars.length > 0 ? { skippedInvalidVars } : {}),
    };
  }

  return {
    valid: false,
    present: false,
    state: 'missing',
    sourceVar: null,
    sslRecommended: false,
    explicitSslMode: false,
    normalizedUrl: '',
    reason: 'Neither DATABASE_URL nor SUPABASE_DB_URL is set',
  };
}

function validateSupabaseServiceRoleKey(rawKey: string): {
  present: boolean;
  valid: boolean;
  state: Exclude<DatastoreVarState, 'arcjet_redirected'>;
  reason?: string;
} {
  const raw = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!raw) return { present: false, valid: false, state: 'missing' };
  const trimmed = stripMatchingQuotes(raw);
  if (!trimmed) return { present: false, valid: false, state: 'missing' };
  if (isPlaceholderValue(trimmed)) {
    return {
      present: true,
      valid: false,
      state: 'invalid_format',
      reason: 'Placeholder value detected in SUPABASE_SERVICE_ROLE_KEY',
    };
  }
  if (/^https?:\/\//i.test(trimmed) || /^(postgres|postgresql):\/\//i.test(trimmed)) {
    return {
      present: true,
      valid: false,
      state: 'invalid_format',
      reason: 'URL detected in SUPABASE_SERVICE_ROLE_KEY — expected service_role JWT or sb_secret_ key',
    };
  }
  if (trimmed.length < 20) {
    return {
      present: true,
      valid: false,
      state: 'invalid_format',
      reason: 'SUPABASE_SERVICE_ROLE_KEY appears too short',
    };
  }
  return { present: true, valid: true, state: 'valid' };
}

/**
 * Produces a safe, zero-secret diagnostic summary for admin/ops visibility.
 */
export function buildDatastoreConfigDiagnostics(options: {
  env?: NodeJS.ProcessEnv;
  runtimeStoreStats?: {
    backend?: string;
    degraded?: boolean;
    redisConnected?: boolean;
    supabaseHealthy?: boolean;
    lastError?: string | null;
  };
  rateLimiterStatus?: {
    backend?: string;
    redisConnected?: boolean;
    lastFallbackReason?: string | null;
  };
} = {}): DatastoreConfigDiagnosticsReport {
  const env = options.env ?? process.env;
  const redisCheck = validateRedisUrl(String(env.REDIS_URL || ''));
  const sbUrlCheck = validateSupabaseApiUrl(String(env.SUPABASE_URL || ''));
  const sbKeyCheck = validateSupabaseServiceRoleKey(String(env.SUPABASE_SERVICE_ROLE_KEY || ''));
  const dbUrlCheck = validatePostgresUrl(String(env.DATABASE_URL || ''), 'DATABASE_URL');
  const sbDbUrlCheck = validatePostgresUrl(String(env.SUPABASE_DB_URL || ''), 'SUPABASE_DB_URL');
  const pgResolution = resolvePostgresConnectionConfig(env);

  const activeRuntimeBackend = options.runtimeStoreStats?.backend || 'unknown';
  const activeRateLimiterBackend = options.rateLimiterStatus?.backend || 'unknown';
  const redisConnected = Boolean(
    options.runtimeStoreStats?.redisConnected || options.rateLimiterStatus?.redisConnected
  );
  const supabaseHealthy = Boolean(options.runtimeStoreStats?.supabaseHealthy);

  const notes: string[] = [];
  if (redisCheck.state === 'invalid_format') {
    notes.push('REDIS_URL is present but invalid; runtime store and rate limiter cannot use Redis until corrected.');
  } else if (redisCheck.state === 'valid' && !redisConnected && options.runtimeStoreStats) {
    notes.push('REDIS_URL format is valid, but connection is not currently established (check TLS, credentials, firewall, or VPC egress).');
  }
  if (!pgResolution.present) {
    notes.push('Direct PostgreSQL URI (DATABASE_URL or SUPABASE_DB_URL) is optional for Supabase REST runtime, but required for DDL migrations and scripts/verify-live-pgvector.ts.');
  } else if (!pgResolution.valid) {
    notes.push(`${pgResolution.sourceVar} is present but invalid; verify it is a direct postgres:// or postgresql:// URI, not the HTTPS SUPABASE_URL.`);
  } else if (pgResolution.sslRecommended && !pgResolution.explicitSslMode) {
    notes.push(`${pgResolution.sourceVar} targets a non-loopback host without an explicit sslmode parameter (recommend appending ?sslmode=require).`);
  }

  return {
    activeRuntimeBackend,
    activeRateLimiterBackend,
    degraded: Boolean(options.runtimeStoreStats?.degraded),
    variables: [
      {
        variable: 'REDIS_URL',
        present: redisCheck.present,
        formatValid: redisCheck.valid,
        state: redisCheck.state,
        ...(options.runtimeStoreStats ? { connected: redisConnected } : {}),
        role: 'Primary distributed runtime state, rate limiting, locks, and semantic cache (bare rediss:// or redis:// URI)',
        reason:
          redisCheck.reason ||
          (redisCheck.state === 'valid' && !redisConnected && options.runtimeStoreStats?.lastError
            ? redactConnectionSecrets(options.runtimeStoreStats.lastError)
            : null),
      },
      {
        variable: 'SUPABASE_URL',
        present: sbUrlCheck.present,
        formatValid: sbUrlCheck.valid,
        state: sbUrlCheck.state,
        ...(options.runtimeStoreStats ? { connected: supabaseHealthy } : {}),
        role: 'Supabase HTTPS project API URL (used by runtime server client via @supabase/supabase-js)',
        reason: sbUrlCheck.reason || null,
      },
      {
        variable: 'SUPABASE_SERVICE_ROLE_KEY',
        present: sbKeyCheck.present,
        formatValid: sbKeyCheck.valid,
        state: sbKeyCheck.state,
        ...(options.runtimeStoreStats ? { connected: supabaseHealthy } : {}),
        role: 'Server-side Supabase service_role credential (never expose to client bundles)',
        reason: sbKeyCheck.reason || null,
      },
      {
        variable: 'DATABASE_URL',
        present: dbUrlCheck.present,
        formatValid: dbUrlCheck.valid,
        state: dbUrlCheck.state,
        role: 'Primary direct PostgreSQL / pgvector URI for SQL migrations & verify-live-pgvector.ts',
        reason: dbUrlCheck.reason || null,
      },
      {
        variable: 'SUPABASE_DB_URL',
        present: sbDbUrlCheck.present,
        formatValid: sbDbUrlCheck.valid,
        state: sbDbUrlCheck.state,
        role: 'Fallback alias for direct PostgreSQL / pgvector URI (used only when DATABASE_URL is unset)',
        reason: sbDbUrlCheck.reason || null,
      },
    ],
    postgresResolution: {
      activeSourceVar: pgResolution.sourceVar,
      present: pgResolution.present,
      formatValid: pgResolution.valid,
      state: pgResolution.state,
      sslRecommended: pgResolution.sslRecommended,
      explicitSslMode: pgResolution.explicitSslMode,
      reason: pgResolution.reason || null,
    },
    notes,
  };
}
