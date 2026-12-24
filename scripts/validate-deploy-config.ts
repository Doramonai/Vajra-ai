/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-secret deployment configuration validator.
 * Checks environment variable presence, URI syntax validity (via datastoreConfig.ts),
 * and multi-instance distributed deployment invariants WITHOUT ever printing secret values.
 *
 * Exit codes:
 *   0 — Valid (or warnings only in non-strict dev mode)
 *   1 — Validation failed in --strict / production / distributed mode
 */

import {
  resolvePostgresConnectionConfig,
  validateRedisUrl,
  validateSupabaseApiUrl,
} from '../src/lib/datastoreConfig.ts';

export interface DeployValidationFinding {
  level: 'error' | 'warning' | 'ok';
  key: string;
  message: string;
}

export interface DeployValidationResult {
  ok: boolean;
  strictMode: boolean;
  distributedDeployment: boolean;
  findings: DeployValidationFinding[];
}

export function validateDeployConfig(
  env: Record<string, string | undefined> = process.env,
  options: { strict?: boolean } = {}
): DeployValidationResult {
  const isProd = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const strictMode = Boolean(options.strict || isProd);
  const distributedDeployment =
    String(env.DISTRIBUTED_DEPLOYMENT || '').trim().toLowerCase() === 'true';

  const findings: DeployValidationFinding[] = [];
  const push = (level: DeployValidationFinding['level'], key: string, message: string) => {
    findings.push({ level, key, message });
  };

  // Core security secrets (names only — values are never logged)
  const requiredProdSecrets = [
    'SETTINGS_ENCRYPTION_SECRET',
    'ADMIN_API_SECRET',
    'TOOL_CONFIRMATION_SECRET',
  ];
  for (const name of requiredProdSecrets) {
    const val = String(env[name] || '').trim();
    if (!val) {
      push(strictMode ? 'error' : 'warning', name, `${name} is not set.`);
    } else if (val.length < 16) {
      push(strictMode ? 'error' : 'warning', name, `${name} is shorter than 16 characters.`);
    } else {
      push('ok', name, `${name} is present (length check passed; value hidden).`);
    }
  }

  // At least one AI provider key should be present
  const aiProviderKeys = [
    'GEMINI_API_KEY',
    'GROQ_API_KEY',
    'NVIDIA_API_KEY',
    'OPENROUTER_API_KEY',
    'SARVAM_API_KEY',
  ];
  const configuredProviders = aiProviderKeys.filter((k) => Boolean(String(env[k] || '').trim()));
  if (configuredProviders.length === 0) {
    push(
      strictMode ? 'error' : 'warning',
      'AI_PROVIDERS',
      'No AI provider API keys are configured in the environment.'
    );
  } else {
    push('ok', 'AI_PROVIDERS', `${configuredProviders.length} provider key(s) configured (values hidden).`);
  }

  // Redis validation
  const rawRedis = String(env.REDIS_URL || '').trim();
  const redisCheck = validateRedisUrl(rawRedis);
  if (rawRedis) {
    if (redisCheck.valid) {
      push('ok', 'REDIS_URL', 'REDIS_URL format is valid (value hidden).');
    } else {
      push(
        strictMode || distributedDeployment ? 'error' : 'warning',
        'REDIS_URL',
        `REDIS_URL is invalid (${redisCheck.state}): ${redisCheck.reason || 'failed format check'}`
      );
    }
  } else {
    push(
      'warning',
      'REDIS_URL',
      'REDIS_URL is not set; distributed rate limiting/locks require Redis or Supabase.'
    );
  }

  // Supabase API URL + service key pairing
  const rawSupabaseUrl = String(env.SUPABASE_URL || '').trim();
  const rawSupabaseKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const supabaseCheck = validateSupabaseApiUrl(rawSupabaseUrl);
  const supabaseReady = Boolean(rawSupabaseUrl && rawSupabaseKey && supabaseCheck.valid);

  if (rawSupabaseUrl && !supabaseCheck.valid) {
    push(
      strictMode || distributedDeployment ? 'error' : 'warning',
      'SUPABASE_URL',
      `SUPABASE_URL is invalid (${supabaseCheck.state}): ${supabaseCheck.reason || 'failed format check'}`
    );
  } else if (rawSupabaseUrl && !rawSupabaseKey) {
    push(
      strictMode || distributedDeployment ? 'error' : 'warning',
      'SUPABASE_SERVICE_ROLE_KEY',
      'SUPABASE_URL is set without SUPABASE_SERVICE_ROLE_KEY.'
    );
  } else if (!rawSupabaseUrl && rawSupabaseKey) {
    push(
      strictMode || distributedDeployment ? 'error' : 'warning',
      'SUPABASE_URL',
      'SUPABASE_SERVICE_ROLE_KEY is set without SUPABASE_URL.'
    );
  } else if (supabaseReady) {
    push('ok', 'SUPABASE', 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are configured (values hidden).');
  }

  // Postgres URL validation (if supplied)
  const pgConfig = resolvePostgresConnectionConfig(env);
  if (pgConfig.present && !pgConfig.valid) {
    push(
      strictMode ? 'error' : 'warning',
      pgConfig.sourceVar || 'DATABASE_URL',
      `Postgres connection URL is invalid: ${pgConfig.reason || 'failed format check'}`
    );
  } else if (pgConfig.present && pgConfig.valid) {
    push('ok', pgConfig.sourceVar || 'DATABASE_URL', 'Postgres connection URL format is valid (value hidden).');
  }

  // Distributed multi-instance invariant
  if (distributedDeployment && !redisCheck.valid && !supabaseReady) {
    push(
      'error',
      'DISTRIBUTED_DEPLOYMENT',
      'DISTRIBUTED_DEPLOYMENT=true requires valid REDIS_URL or paired SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.'
    );
  } else if (distributedDeployment) {
    push('ok', 'DISTRIBUTED_DEPLOYMENT', 'Distributed backing store requirement satisfied.');
  }

  // Trust proxy sanity check in production
  if (isProd && !String(env.TRUST_PROXY || '').trim()) {
    push('warning', 'TRUST_PROXY', 'TRUST_PROXY is unset in production; verify reverse-proxy IP handling.');
  }

  // Strict CORS origin allow-list in production (Group A2)
  const allowedOrigins = String(env.ALLOWED_ORIGINS || '').trim();
  const allowDefaultOrigins = String(env.ALLOW_DEFAULT_ORIGINS || '').trim().toLowerCase() === 'true';
  if (!allowedOrigins && !allowDefaultOrigins) {
    push(
      isProd ? 'error' : 'warning',
      'ALLOWED_ORIGINS',
      'ALLOWED_ORIGINS is empty; production startup requires an explicit origin allow-list (or ALLOW_DEFAULT_ORIGINS=true).'
    );
  } else if (allowedOrigins) {
    push('ok', 'ALLOWED_ORIGINS', 'Explicit CORS origin allow-list configured.');
  } else {
    push('warning', 'ALLOWED_ORIGINS', 'ALLOW_DEFAULT_ORIGINS=true enables wildcard origin defaults.');
  }

  const hasError = findings.some((f) => f.level === 'error');
  return {
    ok: !hasError,
    strictMode,
    distributedDeployment,
    findings,
  };
}

const isCli =
  process.argv[1] && /validate-deploy-config\.[cm]?[jt]s$/.test(process.argv[1]);

if (isCli) {
  const strict = process.argv.includes('--strict');
  const result = validateDeployConfig(process.env, { strict });
  console.log(
    `[validate-deploy-config] mode=${result.strictMode ? 'strict' : 'advisory'} distributed=${result.distributedDeployment}`
  );
  for (const f of result.findings) {
    const tag = f.level === 'error' ? 'ERROR' : f.level === 'warning' ? 'WARN ' : 'OK   ';
    console.log(`  [${tag}] ${f.key}: ${f.message}`);
  }
  if (!result.ok) {
    process.exitCode = 1;
  }
}
