/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Provider Smoke Test (Upgraded)
 * Probes configured AI providers using real environment keys with:
 * - Safe x-goog-api-key header (never query-string ?key=)
 * - Secret scrubbing on all diagnostic output
 * - Gemini primary/fallback targeting (gemini-3.5-flash-lite -> gemini-helium)
 * - OpenAI-compatible reasoning_content diagnostics
 * - Env model overrides, CLI flags, bounded single retry, and clean exit codes
 *
 * Usage:
 *   npx tsx scripts/provider-smoke.ts [--provider=gemini,groq] [--json] [--strict] [--all] [--dry-run] [--timeout-ms=25000]
 */

import dotenv from 'dotenv';

dotenv.config();

type ProviderName = 'gemini' | 'groq' | 'nvidia' | 'openrouter' | 'cloudflare' | 'sarvam';

const ALL_PROVIDERS: readonly ProviderName[] = [
  'gemini',
  'groq',
  'nvidia',
  'openrouter',
  'cloudflare',
  'sarvam',
];

const DEFAULT_TIMEOUT_MS = 25_000;
const MIN_TIMEOUT_MS = 3_000;
const MAX_TIMEOUT_MS = 60_000;
const RETRY_BACKOFF_MS = 1_500;
const PROMPT = 'Reply with exactly: OK';

interface CliOptions {
  providers: Set<ProviderName> | null;
  json: boolean;
  strict: boolean;
  all: boolean;
  dryRun: boolean;
  timeoutMs: number;
}

interface ProbeOutcome {
  status: number | 'ERR';
  ttftMs: number | null;
  totalMs: number;
  empty: boolean;
  matchedOk: boolean;
  attempts: number;
  detail: string;
}

interface SmokeResult {
  provider: ProviderName;
  model: string;
  role: 'primary' | 'fallback';
  outcome: 'PASS' | 'FAIL' | 'SKIP';
  status: number | 'ERR' | 'SKIP';
  ttftMs: number | null;
  totalMs: number | null;
  empty: boolean | null;
  matchedOk: boolean | null;
  attempts: number;
  detail: string;
}

function parseCliArgs(argv: string[]): CliOptions {
  let providers: Set<ProviderName> | null = null;
  let json = false;
  let strict = false;
  let all = false;
  let dryRun = false;
  let timeoutMs = DEFAULT_TIMEOUT_MS;

  for (const arg of argv) {
    if (arg === '--json') {
      json = true;
    } else if (arg === '--strict') {
      strict = true;
    } else if (arg === '--all') {
      all = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--provider=')) {
      const raw = arg.slice('--provider='.length).trim();
      const chosen = raw
        .split(',')
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean);
      const valid = new Set<ProviderName>();
      for (const name of chosen) {
        if ((ALL_PROVIDERS as readonly string[]).includes(name)) {
          valid.add(name as ProviderName);
        } else {
          console.warn(`[smoke] Ignoring unknown provider "${name}" (valid: ${ALL_PROVIDERS.join(', ')})`);
        }
      }
      providers = valid;
    } else if (arg.startsWith('--timeout-ms=') || arg.startsWith('--timeout=')) {
      const eqIdx = arg.indexOf('=');
      const parsed = Number.parseInt(arg.slice(eqIdx + 1), 10);
      if (Number.isFinite(parsed)) {
        timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, parsed));
      }
    }
  }

  return { providers, json, strict, all, dryRun, timeoutMs };
}

function buildSecretScrubber(secrets: string[]): (text: string) => string {
  const nonEmpty = secrets
    .map((s) => s.trim())
    .filter((s) => s.length >= 4)
    .sort((a, b) => b.length - a.length);

  return (input: string): string => {
    let out = String(input || '');
    for (const secret of nonEmpty) {
      out = out.split(secret).join('[REDACTED]');
    }
    out = out
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
      .replace(/([?&](?:key|api_key|token|access_token)=)[^&\s"'<>]+/gi, '$1[REDACTED]')
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
      .replace(/gsk_[0-9A-Za-z_-]{16,}/g, '[REDACTED]')
      .replace(/nvapi-[0-9A-Za-z_-]{16,}/g, '[REDACTED]')
      .replace(/sk-or-[0-9A-Za-z_-]{16,}/g, '[REDACTED]')
      .replace(/\s+/g, ' ')
      .trim();
    return out.slice(0, 140);
  };
}

function isRetryableStatus(status: number | 'ERR'): boolean {
  if (typeof status !== 'number') return false;
  return status === 429 || status === 503 || (status >= 500 && status <= 599);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWithSingleRetry(
  fn: () => Promise<Omit<ProbeOutcome, 'attempts'>>,
  allowRetry: boolean
): Promise<ProbeOutcome> {
  const first = await fn();
  if (allowRetry && isRetryableStatus(first.status)) {
    await sleep(RETRY_BACKOFF_MS);
    const second = await fn();
    return { ...second, attempts: 2 };
  }
  return { ...first, attempts: 1 };
}

async function smokeGemini(params: {
  apiKey: string;
  model: string;
  timeoutMs: number;
  scrub: (s: string) => string;
}): Promise<Omit<ProbeOutcome, 'attempts'>> {
  const t0 = Date.now();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: PROMPT }] }],
      }),
      signal: AbortSignal.timeout(params.timeoutMs),
    });
    const ttftMs = Date.now() - t0;
    const raw = await res.text().catch(() => '');
    const totalMs = Date.now() - t0;
    if (!res.ok) {
      return {
        status: res.status,
        ttftMs,
        totalMs,
        empty: true,
        matchedOk: false,
        detail: params.scrub(raw) || `HTTP ${res.status}`,
      };
    }
    try {
      const parsed = JSON.parse(raw) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          finishReason?: string;
        }>;
      };
      const parts = parsed?.candidates?.[0]?.content?.parts || [];
      const visibleText = parts
        .filter((p) => !p?.thought)
        .map((p) => String(p?.text ?? ''))
        .join('')
        .trim();
      const thoughtChars = parts
        .filter((p) => Boolean(p?.thought))
        .map((p) => String(p?.text ?? ''))
        .join('')
        .trim().length;
      const matchedOk = /\bok\b/i.test(visibleText);
      const detail =
        visibleText.length > 0
          ? matchedOk
            ? 'ok-matched'
            : 'non-empty (no-ok)'
          : thoughtChars > 0
          ? `empty-content (thought=${thoughtChars} chars)`
          : `empty-content (${parsed?.candidates?.[0]?.finishReason || 'none'})`;
      return {
        status: res.status,
        ttftMs,
        totalMs,
        empty: visibleText.length === 0,
        matchedOk,
        detail: params.scrub(detail),
      };
    } catch {
      return {
        status: res.status,
        ttftMs,
        totalMs,
        empty: true,
        matchedOk: false,
        detail: 'invalid-json',
      };
    }
  } catch (err: unknown) {
    const totalMs = Date.now() - t0;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      status: 'ERR',
      ttftMs: null,
      totalMs,
      empty: true,
      matchedOk: false,
      detail: params.scrub(msg) || 'request-error',
    };
  }
}

async function smokeOpenAiCompat(params: {
  url: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  extraHeaders?: Record<string, string>;
  scrub: (s: string) => string;
}): Promise<Omit<ProbeOutcome, 'attempts'>> {
  const t0 = Date.now();
  try {
    const res = await fetch(params.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        ...(params.extraHeaders || {}),
      },
      body: JSON.stringify({
        model: params.model,
        messages: [{ role: 'user', content: PROMPT }],
        max_tokens: 32,
        stream: false,
      }),
      signal: AbortSignal.timeout(params.timeoutMs),
    });
    const ttftMs = Date.now() - t0;
    const raw = await res.text().catch(() => '');
    const totalMs = Date.now() - t0;
    if (!res.ok) {
      return {
        status: res.status,
        ttftMs,
        totalMs,
        empty: true,
        matchedOk: false,
        detail: params.scrub(raw) || `HTTP ${res.status}`,
      };
    }
    try {
      const parsed = JSON.parse(raw) as {
        choices?: Array<{
          message?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null };
          finish_reason?: string | null;
        }>;
        result?: { response?: string };
      };
      const msg = parsed?.choices?.[0]?.message;
      const content = String(msg?.content ?? parsed?.result?.response ?? '').trim();
      const reasoning = String(msg?.reasoning_content ?? msg?.reasoning ?? '').trim();
      const matchedOk = /\bok\b/i.test(content);
      const detail =
        content.length > 0
          ? matchedOk
            ? 'ok-matched'
            : 'non-empty (no-ok)'
          : reasoning.length > 0
          ? `empty-content (reasoning_content=${reasoning.length} chars; finish=${parsed?.choices?.[0]?.finish_reason || 'unknown'})`
          : `empty-content (finish=${parsed?.choices?.[0]?.finish_reason || 'none'})`;
      return {
        status: res.status,
        ttftMs,
        totalMs,
        empty: content.length === 0,
        matchedOk,
        detail: params.scrub(detail),
      };
    } catch {
      return {
        status: res.status,
        ttftMs,
        totalMs,
        empty: true,
        matchedOk: false,
        detail: 'invalid-json',
      };
    }
  } catch (err: unknown) {
    const totalMs = Date.now() - t0;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      status: 'ERR',
      ttftMs: null,
      totalMs,
      empty: true,
      matchedOk: false,
      detail: params.scrub(msg) || 'request-error',
    };
  }
}

function outcomePassed(o: ProbeOutcome): boolean {
  return typeof o.status === 'number' && o.status >= 200 && o.status < 300 && !o.empty;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));

  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  const nvidiaKey = (process.env.NVIDIA_API_KEY || '').trim();
  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const sarvamKey = (process.env.SARVAM_API_KEY || '').trim();
  const cfAccount = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const cfToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

  const scrub = buildSecretScrubber([
    geminiKey,
    groqKey,
    nvidiaKey,
    openrouterKey,
    sarvamKey,
    cfAccount,
    cfToken,
  ]);

  const geminiPrimaryModel = (process.env.SMOKE_GEMINI_MODEL || '').trim() || 'gemini-3.5-flash-lite';
  const geminiFallbackModel = 'gemini-helium';
  const groqModel = (process.env.SMOKE_GROQ_MODEL || '').trim() || 'openai/gpt-oss-120b';
  const nvidiaModel = (process.env.SMOKE_NVIDIA_MODEL || '').trim() || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
  const openrouterModel = (process.env.SMOKE_OPENROUTER_MODEL || '').trim() || 'openrouter/free';
  const cfModel = (process.env.SMOKE_CF_MODEL || '').trim() || '@cf/google/gemma-4-26b-a4b-it';
  const sarvamModel = (process.env.SMOKE_SARVAM_MODEL || '').trim() || 'sarvam-105b';

  const shouldRun = (provider: ProviderName): boolean => !opts.providers || opts.providers.has(provider);

  const results: SmokeResult[] = [];
  const printRow = (r: SmokeResult) => {
    if (opts.json) return;
    console.log(
      [
        r.provider,
        r.role,
        r.model,
        String(r.status),
        r.ttftMs === null ? '-' : String(r.ttftMs),
        r.totalMs === null ? '-' : String(r.totalMs),
        String(r.attempts),
        r.empty === null ? 'no-key' : r.empty ? 'EMPTY' : r.matchedOk ? 'NON-EMPTY(OK)' : 'NON-EMPTY',
        r.outcome,
        r.detail,
      ].join('\t')
    );
  };

  if (!opts.json) {
    console.log('provider\trole\tmodel\tstatus\tttftMs\ttotalMs\tattempts\toutput\toutcome\tdetail');
  }

  // 1. Gemini (primary + fallback if --all or primary fails)
  if (shouldRun('gemini')) {
    if (!geminiKey) {
      const skipped: SmokeResult = {
        provider: 'gemini',
        model: geminiPrimaryModel,
        role: 'primary',
        outcome: 'SKIP',
        status: 'SKIP',
        ttftMs: null,
        totalMs: null,
        empty: null,
        matchedOk: null,
        attempts: 0,
        detail: 'missing GEMINI_API_KEY',
      };
      results.push(skipped);
      printRow(skipped);
    } else if (opts.dryRun) {
      const dryPrimary: SmokeResult = {
        provider: 'gemini',
        model: geminiPrimaryModel,
        role: 'primary',
        outcome: 'SKIP',
        status: 'SKIP',
        ttftMs: null,
        totalMs: null,
        empty: null,
        matchedOk: null,
        attempts: 0,
        detail: 'dry-run (key configured, header=x-goog-api-key)',
      };
      results.push(dryPrimary);
      printRow(dryPrimary);
      if (geminiFallbackModel !== geminiPrimaryModel) {
        const dryFb: SmokeResult = {
          provider: 'gemini',
          model: geminiFallbackModel,
          role: 'fallback',
          outcome: 'SKIP',
          status: 'SKIP',
          ttftMs: null,
          totalMs: null,
          empty: null,
          matchedOk: null,
          attempts: 0,
          detail: 'dry-run (fallback target ready)',
        };
        results.push(dryFb);
        printRow(dryFb);
      }
    } else {
      const primaryOutcome = await runWithSingleRetry(
        () => smokeGemini({ apiKey: geminiKey, model: geminiPrimaryModel, timeoutMs: opts.timeoutMs, scrub }),
        true
      );
      const primaryPassed = outcomePassed(primaryOutcome);
      const primaryResult: SmokeResult = {
        provider: 'gemini',
        model: geminiPrimaryModel,
        role: 'primary',
        outcome: primaryPassed ? 'PASS' : 'FAIL',
        ...primaryOutcome,
      };
      results.push(primaryResult);
      printRow(primaryResult);

      if (geminiFallbackModel !== geminiPrimaryModel && (opts.all || !primaryPassed)) {
        const fbOutcome = await runWithSingleRetry(
          () => smokeGemini({ apiKey: geminiKey, model: geminiFallbackModel, timeoutMs: opts.timeoutMs, scrub }),
          false
        );
        const fbPassed = outcomePassed(fbOutcome);
        const fbResult: SmokeResult = {
          provider: 'gemini',
          model: geminiFallbackModel,
          role: 'fallback',
          outcome: fbPassed ? 'PASS' : 'FAIL',
          ...fbOutcome,
        };
        results.push(fbResult);
        printRow(fbResult);
      }
    }
  }

  const openAiTargets: Array<{
    provider: Exclude<ProviderName, 'gemini'>;
    model: string;
    keyPresent: boolean;
    missingMsg: string;
    url: string;
    apiKey: string;
    extraHeaders?: Record<string, string>;
  }> = [
    {
      provider: 'groq',
      model: groqModel,
      keyPresent: Boolean(groqKey),
      missingMsg: 'missing GROQ_API_KEY',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: groqKey,
    },
    {
      provider: 'nvidia',
      model: nvidiaModel,
      keyPresent: Boolean(nvidiaKey),
      missingMsg: 'missing NVIDIA_API_KEY',
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      apiKey: nvidiaKey,
    },
    {
      provider: 'openrouter',
      model: openrouterModel,
      keyPresent: Boolean(openrouterKey),
      missingMsg: 'missing OPENROUTER_API_KEY',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: openrouterKey,
      extraHeaders: { 'HTTP-Referer': 'https://tattva-ai.local', 'X-Title': 'Tattva AI Smoke' },
    },
    {
      provider: 'cloudflare',
      model: cfModel,
      keyPresent: Boolean(cfAccount && cfToken),
      missingMsg: 'missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN',
      url: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfAccount)}/ai/v1/chat/completions`,
      apiKey: cfToken,
    },
    {
      provider: 'sarvam',
      model: sarvamModel,
      keyPresent: Boolean(sarvamKey),
      missingMsg: 'missing SARVAM_API_KEY',
      url: 'https://api.sarvam.ai/v1/chat/completions',
      apiKey: sarvamKey,
    },
  ];

  for (const t of openAiTargets) {
    if (!shouldRun(t.provider)) continue;
    if (!t.keyPresent) {
      const skipped: SmokeResult = {
        provider: t.provider,
        model: t.model,
        role: 'primary',
        outcome: 'SKIP',
        status: 'SKIP',
        ttftMs: null,
        totalMs: null,
        empty: null,
        matchedOk: null,
        attempts: 0,
        detail: t.missingMsg,
      };
      results.push(skipped);
      printRow(skipped);
      continue;
    }
    if (opts.dryRun) {
      const dryRes: SmokeResult = {
        provider: t.provider,
        model: t.model,
        role: 'primary',
        outcome: 'SKIP',
        status: 'SKIP',
        ttftMs: null,
        totalMs: null,
        empty: null,
        matchedOk: null,
        attempts: 0,
        detail: 'dry-run (key configured)',
      };
      results.push(dryRes);
      printRow(dryRes);
      continue;
    }
    const outcome = await runWithSingleRetry(
      () =>
        smokeOpenAiCompat({
          url: t.url,
          apiKey: t.apiKey,
          model: t.model,
          timeoutMs: opts.timeoutMs,
          extraHeaders: t.extraHeaders,
          scrub,
        }),
      true
    );
    const passed = outcomePassed(outcome);
    const resObj: SmokeResult = {
      provider: t.provider,
      model: t.model,
      role: 'primary',
      outcome: passed ? 'PASS' : 'FAIL',
      ...outcome,
    };
    results.push(resObj);
    printRow(resObj);
  }

  const total = results.length;
  const executed = results.filter((r) => r.outcome !== 'SKIP').length;
  const passed = results.filter((r) => r.outcome === 'PASS').length;
  const failed = results.filter((r) => r.outcome === 'FAIL').length;
  const skipped = results.filter((r) => r.outcome === 'SKIP').length;

  const summary = {
    total,
    executed,
    passed,
    failed,
    skipped,
    strict: opts.strict,
    timeoutMs: opts.timeoutMs,
  };

  if (opts.json) {
    console.log(JSON.stringify({ summary, results }, null, 2));
  } else {
    console.log(
      `SUMMARY: total=${total} executed=${executed} passed=${passed} failed=${failed} skipped=${skipped}`
    );
  }

  if (failed > 0 || (!opts.dryRun && opts.strict && skipped > 0)) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  const scrub = buildSecretScrubber([
    process.env.GEMINI_API_KEY || '',
    process.env.GROQ_API_KEY || '',
    process.env.NVIDIA_API_KEY || '',
    process.env.OPENROUTER_API_KEY || '',
    process.env.SARVAM_API_KEY || '',
    process.env.CLOUDFLARE_ACCOUNT_ID || '',
    process.env.CLOUDFLARE_API_TOKEN || '',
  ]);
  const msg = err instanceof Error ? err.message : String(err);
  console.error('[smoke] Fatal error:', scrub(msg));
  process.exitCode = 1;
});
