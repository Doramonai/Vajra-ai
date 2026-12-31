/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Provider Key Status, Ping Health Probes, User Settings & Proxy Log Routes
 */

import express from 'express';
import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  redactSecretPatterns,
  sanitizeErrorMessage,
} from '../../lib/securityShield.ts';
import { safeJsonParse } from '../../lib/circuitBreaker.ts';
import {
  type SanitizedRequestDiagnostics,
  classifyModelError,
  createSanitizedRequestDiagnostics,
  extractOpenAiChoiceContent,
  parseRetryAfterHeaderMs,
  validateModelText,
} from '../../lib/modelResponseValidator.ts';
import { apiHealthManager, classifyApiError } from '../../lib/apiHealthManager.ts';
import { liteLLMRouter } from '../../lib/litellmRouter.ts';
import { providerCircuitBreaker } from '../../lib/circuitBreaker.ts';
import { resolveNvidiaApiKey } from '../../lib/nvidiaGateway.ts';
import {
  callCloudflareChatModel,
  extractCloudflareErrorMessage,
  extractCloudflareTextFromJson,
  resolveCloudflareCredentials,
  stripThinkTags,
} from '../../lib/cloudflareGateway.ts';
import {
  callSarvamChatCompletion,
  fetchSarvamServedModels,
  resolveSarvamApiKey,
} from '../../lib/sarvamGateway.ts';
import {
  getUserProviderCredentialsAsync,
  maskSecretHint,
  saveUserProviderCredentialsAsync,
} from '../../lib/userProviderSettingsStore.ts';
import { getExaApiKey } from '../searchProviders.ts';

export interface ScopedRequestCredentials {
  customGeminiKey?: string;
  customGroqKey?: string;
  customNvidiaKey?: string;
  customOpenRouterKey?: string;
  customCfAccountId?: string;
  customCfApiToken?: string;
  customSarvamKey?: string;
}

export interface ProviderProxyLogEntry {
  id: string;
  requestId?: string;
  timestamp: string;
  provider: 'gemini' | 'groq' | 'nvidia' | 'cloudflare' | 'openrouter' | 'sarvam' | 'system';
  endpoint: string;
  model: string;
  statusCode: number;
  providerErrorCode?: number | string;
  latencyMs: number;
  payloadSummary: string;
  sanitizedHeaders: Record<string, string>;
  error?: string;
  diagnostics?: SanitizedRequestDiagnostics;
}

export interface ProviderPingRouterDeps {
  burstRateLimitMiddleware: express.RequestHandler;
  requireAuthMiddleware: express.RequestHandler;
  requireAdminMiddleware: express.RequestHandler;
  getAuthenticatedUserId: (req: express.Request) => string;
  resolveRequestScopedCredentialsAsync: (req: express.Request) => Promise<ScopedRequestCredentials>;
  syncServerHealthManagerAuth: (req?: express.Request, overrides?: ScopedRequestCredentials) => unknown;
  isPlaceholderOrEmptyCredential: (val: unknown) => boolean;
  resolveGeminiApiKey: (customKey?: unknown) => string;
  resolveGroqApiKey: (customKey?: unknown) => string;
  resolveOpenRouterApiKey: (customKey?: unknown) => string;
  getAiClient: (customKey?: string) => GoogleGenAI;
  buildGeminiThinkingConfig: (
    modelName: string,
    requestedThinkingLevel?: string,
    includeThoughts?: boolean,
    isDeepThinkingMode?: boolean
  ) => Record<string, unknown> | undefined;
  buildModelExhaustionScopeKey: (apiKey?: string, userId?: string) => string;
  markModelExhausted: (modelName: string, cooldownMs: number, scopeKey?: string) => void;
  clearProviderExhaustionForModels: (models: readonly string[], scopeKey?: string) => number;
  calculateCooldown: (errMsg: string, status?: number, retryAfterMs?: number) => number;
  isExhaustedOrUnavailable: (errMsg: string, status?: number) => boolean;
  extractProviderErrorCode: (err: unknown) => number | string;
  raceWithTimeout: <T>(promise: Promise<T>, ms: number, errorMessage: string) => Promise<T>;
  sanitizeHeaders: (headers?: Record<string, unknown>) => Record<string, string>;
  addProxyLog: (entry: Omit<ProviderProxyLogEntry, 'id' | 'timestamp'>) => ProviderProxyLogEntry;
  proxyLogBuffer: ProviderProxyLogEntry[];
  invalidateCredentialCache?: (uid?: string) => void;
}

const pingProviderSchema = z
  .object({
    apiKey: z.string().max(500).optional(),
    accountId: z.string().max(200).optional(),
    apiToken: z.string().max(500).optional(),
  })
  .passthrough();

function getReqId(req: express.Request): string {
  const id = (req as express.Request & { id?: unknown }).id;
  return typeof id === 'string' && id ? id : crypto.randomUUID();
}

export function createProviderPingRouter(deps: ProviderPingRouterDeps): express.Router {
  const router = express.Router();

  router.get('/api/status/keys', deps.requireAdminMiddleware, async (req, res) => {
    const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
    const resolvedGemini = deps.resolveGeminiApiKey(scoped.customGeminiKey);
    const resolvedNvidia = resolveNvidiaApiKey(scoped.customNvidiaKey);
    const resolvedCloudflare = resolveCloudflareCredentials(scoped.customCfAccountId, scoped.customCfApiToken);
    const groqKey = deps.resolveGroqApiKey(scoped.customGroqKey);
    const openrouterKey = deps.resolveOpenRouterApiKey(scoped.customOpenRouterKey);
    const sarvamKey = resolveSarvamApiKey(scoped.customSarvamKey);

    const envGemini = Boolean(process.env.GEMINI_API_KEY && !deps.isPlaceholderOrEmptyCredential(process.env.GEMINI_API_KEY));
    const envGroq = Boolean(process.env.GROQ_API_KEY && !deps.isPlaceholderOrEmptyCredential(process.env.GROQ_API_KEY));
    const envOpenRouter = Boolean(process.env.OPENROUTER_API_KEY && !deps.isPlaceholderOrEmptyCredential(process.env.OPENROUTER_API_KEY));
    const envNvidia = Boolean(process.env.NVIDIA_API_KEY && !deps.isPlaceholderOrEmptyCredential(process.env.NVIDIA_API_KEY));
    const envSarvam = Boolean(process.env.SARVAM_API_KEY && !deps.isPlaceholderOrEmptyCredential(process.env.SARVAM_API_KEY));

    deps.syncServerHealthManagerAuth(req, scoped);

    const tavilyConfigured = Boolean(process.env.TAVILY_API_KEY && process.env.TAVILY_API_KEY.trim().length > 5);
    const exaConfigured = getExaApiKey().length > 5;
    const firecrawlConfigured = Boolean(process.env.FIRECRAWL_API_KEY && process.env.FIRECRAWL_API_KEY.trim().length > 5);
    const brightDataConfigured = Boolean(
      process.env.BRIGHTDATA_API_KEY &&
      process.env.BRIGHTDATA_API_KEY.trim().length > 5 &&
      process.env.BRIGHTDATA_SERP_ZONE &&
      process.env.BRIGHTDATA_SERP_ZONE.trim().length > 0
    );
    const exaKeySource = (process.env.EXA_API_KEY_NEW || '').trim().length > 5
      ? 'EXA_API_KEY_NEW'
      : (process.env.EXA_API_KEY || '').trim().length > 5
      ? 'EXA_API_KEY'
      : 'none';
    // Note: No api.x.ai / Grok chat client exists in this app; XAI_API_KEY is not integrated
    // and must never be confused with Exa AI (EXA_API_KEY_NEW / EXA_API_KEY) or Groq (GROQ_API_KEY).

    res.json({
      geminiConfigured: Boolean(resolvedGemini),
      geminiSource: scoped.customGeminiKey ? 'Custom Key' : (envGemini ? 'Server Environment' : (resolvedGemini ? 'Server Environment' : 'Not Configured')),
      groqConfigured: Boolean(groqKey),
      groqSource: scoped.customGroqKey ? 'Custom Key' : (envGroq ? 'Server Environment' : 'None'),
      openrouterConfigured: Boolean(openrouterKey),
      openrouterSource: scoped.customOpenRouterKey ? 'Custom Key' : (envOpenRouter ? 'Server Environment' : 'None'),
      nvidiaConfigured: Boolean(resolvedNvidia),
      nvidiaSource: scoped.customNvidiaKey ? 'Custom Key' : (envNvidia ? 'Server Environment' : 'None'),
      cloudflareConfigured: Boolean(resolvedCloudflare.accountId && resolvedCloudflare.apiToken),
      cloudflareAccountConfigured: Boolean(resolvedCloudflare.accountId),
      cloudflareSource:
        resolvedCloudflare.source === 'custom'
          ? 'Custom Key'
          : resolvedCloudflare.source === 'env'
          ? 'Server Environment'
          : 'None',
      sarvamConfigured: Boolean(sarvamKey),
      sarvamSource: scoped.customSarvamKey ? 'Custom Key' : (envSarvam ? 'Server Environment' : 'None'),
      tavilyConfigured,
      exaConfigured,
      exaKeySource,
      firecrawlConfigured,
      brightDataConfigured,
      unintegratedProviders: {
        xai: {
          integrated: false,
          note: 'Not integrated (api.x.ai is unused); active semantic search provider is Exa AI.',
        },
      },
    });
  });

  router.post('/api/ping/openrouter', deps.burstRateLimitMiddleware, async (req, res) => {
    const t0 = Date.now();
    const parsedBody = pingProviderSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ status: 'error', error: 'Invalid ping request payload' });
    }
    const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
    const customKey =
      (!deps.isPlaceholderOrEmptyCredential(parsedBody.data.apiKey) ? parsedBody.data.apiKey : undefined) ||
      scoped.customOpenRouterKey;
    deps.syncServerHealthManagerAuth(req, { ...scoped, customOpenRouterKey: typeof customKey === 'string' ? customKey : undefined });
    const openRouterKey = deps.resolveOpenRouterApiKey(customKey);
    const reqUid = deps.getAuthenticatedUserId(req);
    const openrouterScopeKey = deps.buildModelExhaustionScopeKey(openRouterKey, reqUid);
    const pingCandidates = [
      'nvidia/nemotron-3.5-super-vl:free',
      'nvidia/nemotron-3.5-lightning:free',
      'openrouter/free',
    ];

    if (!openRouterKey) {
      return res.status(400).json({
        status: 'not_configured',
        optional: true,
        errorCategory: 'MISSING_PROVIDER_API_KEY',
        latencyMs: Date.now() - t0,
        error: 'OpenRouter API Key is not configured.',
      });
    }

    const pingRequestId = getReqId(req);
    let lastStatus = 500;
    let lastErrMsg = 'OpenRouter connection error';
    let lastDiag: SanitizedRequestDiagnostics | undefined;

    for (const pingModel of pingCandidates) {
      const attemptStart = Date.now();
      try {
        const orUrl = 'https://openrouter.ai/api/v1/chat/completions';
        const orRes = await fetch(orUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${openRouterKey}`,
            'HTTP-Referer': 'https://tattva-ai.local',
            'X-Title': 'Tattva AI',
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            model: pingModel,
            messages: [{ role: 'user', content: 'Reply with only the word pong.' }],
            max_tokens: 512,
          }),
          signal: AbortSignal.timeout(15000),
        });

        const latencyMs = Date.now() - t0;
        const attemptDurationMs = Date.now() - attemptStart;
        const ctype = orRes.headers.get('content-type');
        const retryAfterMs = parseRetryAfterHeaderMs(orRes.headers);
        const rawBody = await orRes.text().catch(() => '');
        const responseSizeBytes = Buffer.byteLength(rawBody, 'utf8');

        if (orRes.ok) {
          const data = safeJsonParse<{ model?: string; error?: { code?: unknown; message?: string } } | null>(rawBody, null);
          if (!data) {
            lastStatus = 502;
            lastErrMsg = `${pingModel} returned non-JSON HTTP 200 (${ctype || 'unknown'})`;
            lastDiag = createSanitizedRequestDiagnostics({
              requestId: pingRequestId,
              provider: 'openrouter',
              model: pingModel,
              endpoint: orUrl,
              status: 502,
              durationMs: attemptDurationMs,
              contentType: ctype,
              responseSizeBytes,
              errorCategory: 'INVALID_RESPONSE',
            });
            continue;
          }
          if (data.error) {
            lastStatus = Number(data.error?.code) || 502;
            lastErrMsg = data.error?.message || JSON.stringify(data.error).slice(0, 140);
            const classified = classifyModelError(lastErrMsg, lastStatus);
            lastDiag = createSanitizedRequestDiagnostics({
              requestId: pingRequestId,
              provider: 'openrouter',
              model: pingModel,
              endpoint: orUrl,
              status: lastStatus,
              durationMs: attemptDurationMs,
              contentType: ctype,
              responseSizeBytes,
              errorCategory: classified.code,
            });
            if (deps.isExhaustedOrUnavailable(lastErrMsg, lastStatus)) {
              deps.markModelExhausted(pingModel, deps.calculateCooldown(lastErrMsg, lastStatus, retryAfterMs), openrouterScopeKey);
            }
            continue;
          }
          const extracted = extractOpenAiChoiceContent(data, false);
          const primaryText = stripThinkTags(extracted.text);
          const reasoningFallback = !primaryText ? stripThinkTags(extracted.reasoning) : '';
          const visibleCheck = validateModelText(primaryText || reasoningFallback);
          if (!visibleCheck.valid) {
            lastStatus = 502;
            lastErrMsg = `${pingModel} returned empty visible response`;
            lastDiag = createSanitizedRequestDiagnostics({
              requestId: pingRequestId,
              provider: 'openrouter',
              model: pingModel,
              endpoint: orUrl,
              status: 502,
              durationMs: attemptDurationMs,
              contentType: ctype,
              responseSizeBytes,
              errorCategory: 'EMPTY_RESPONSE',
              finishReason: extracted.finishReason,
            });
            continue;
          }
          const resolvedPingModel = data.model || pingModel;
          apiHealthManager.resetProvider('openrouter');
          providerCircuitBreaker.reset('openrouter');
          deps.clearProviderExhaustionForModels([pingModel, resolvedPingModel], openrouterScopeKey);
          deps.clearProviderExhaustionForModels([pingModel, resolvedPingModel]);
          apiHealthManager.recordSuccess('openrouter', resolvedPingModel, latencyMs);
          liteLLMRouter.recordSuccess(resolvedPingModel, latencyMs);
          const okDiag = createSanitizedRequestDiagnostics({
            requestId: pingRequestId,
            provider: 'openrouter',
            model: resolvedPingModel,
            endpoint: orUrl,
            status: 200,
            durationMs: attemptDurationMs,
            contentType: ctype,
            responseSizeBytes,
            errorCategory: 'NONE',
            finishReason: extracted.finishReason,
          });
          return res.json({
            status: 'ok',
            model: resolvedPingModel,
            latencyMs,
            message: `OpenRouter Free Active via ${resolvedPingModel} (${latencyMs}ms)`,
            reply: redactSecretPatterns(visibleCheck.normalized.slice(0, 60)),
            diagnostics: okDiag,
          });
        } else {
          lastStatus = orRes.status;
          lastErrMsg = `OpenRouter ${pingModel} HTTP ${orRes.status}: ${sanitizeErrorMessage(rawBody.slice(0, 120))}`;
          const classified = classifyModelError(rawBody, orRes.status);
          lastDiag = createSanitizedRequestDiagnostics({
            requestId: pingRequestId,
            provider: 'openrouter',
            model: pingModel,
            endpoint: orUrl,
            status: orRes.status,
            durationMs: attemptDurationMs,
            contentType: ctype,
            responseSizeBytes,
            errorCategory: classified.code,
            retryAfterMs,
          });
          if (deps.isExhaustedOrUnavailable(rawBody, orRes.status)) {
            deps.markModelExhausted(pingModel, deps.calculateCooldown(rawBody, orRes.status, retryAfterMs), openrouterScopeKey);
          }
          if (orRes.status === 401 || orRes.status === 403) {
            break;
          }
        }
      } catch (err: unknown) {
        lastErrMsg = sanitizeErrorMessage(err, 'OpenRouter connection error');
        const classified = classifyModelError(err, lastStatus);
        lastDiag = createSanitizedRequestDiagnostics({
          requestId: pingRequestId,
          provider: 'openrouter',
          model: pingModel,
          endpoint: 'https://openrouter.ai/api/v1/chat/completions',
          status: lastStatus >= 400 ? lastStatus : 502,
          durationMs: Date.now() - attemptStart,
          errorCategory: classified.code,
        });
      }
    }

    return res.status(lastStatus >= 400 ? lastStatus : 502).json({
      status: 'error',
      statusCode: lastStatus,
      latencyMs: Date.now() - t0,
      error: sanitizeErrorMessage(lastErrMsg, 'OpenRouter connection error'),
      ...(lastDiag ? { diagnostics: lastDiag } : {}),
    });
  });

  router.post('/api/ping/gemini', deps.burstRateLimitMiddleware, async (req, res) => {
    const t0 = Date.now();
    const parsedBody = pingProviderSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ status: 'error', error: 'Invalid ping request payload' });
    }
    const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
    const customKey =
      (!deps.isPlaceholderOrEmptyCredential(parsedBody.data.apiKey) ? parsedBody.data.apiKey : undefined) ||
      scoped.customGeminiKey;
    deps.syncServerHealthManagerAuth(req, { ...scoped, customGeminiKey: typeof customKey === 'string' ? customKey : undefined });
    const effectiveKey = deps.resolveGeminiApiKey(customKey);

    if (!effectiveKey) {
      return res.status(400).json({
        status: 'not_configured',
        optional: false,
        errorCategory: 'MISSING_PROVIDER_API_KEY',
        latencyMs: Date.now() - t0,
        error: 'Gemini API Key is not configured.',
      });
    }

    const ai = deps.getAiClient(effectiveKey);
    const testModels = [
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-3.6-flash',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
      'gemini-flash-latest',
      'gemini-flash-lite-latest',
    ];
    let lastErr = '';
    let lastStatus = 502;

    for (const m of testModels) {
      const modelT0 = Date.now();
      try {
        const thinkingConfig = deps.buildGeminiThinkingConfig(m, m === 'gemini-helium' ? 'MINIMAL' : 'LOW');
        const pingTimeoutMs = m === 'gemini-helium' || m === 'gemini-4-hydrogen' ? 45000 : 18000;
        const response = await deps.raceWithTimeout(
          ai.models.generateContent({
            model: m,
            contents: 'Say pong in one word.',
            ...(thinkingConfig ? { config: { thinkingConfig } } : {}),
          }),
          pingTimeoutMs,
          `Timeout after ${pingTimeoutMs}ms on ${m}`
        );
        const replyCheck = validateModelText(stripThinkTags(response.text || ''));
        if (!replyCheck.valid) {
          lastErr = `${m} returned empty visible content`;
          lastStatus = 502;
          apiHealthManager.recordFailure('gemini', m, lastErr, 502);
          continue;
        }
        const latencyMs = Date.now() - t0;
        const modelLatency = Date.now() - modelT0;
        apiHealthManager.recordSuccess('gemini', m, modelLatency);
        liteLLMRouter.recordSuccess(m, modelLatency);
        if (m !== testModels[0]) {
          apiHealthManager.recordFallback(testModels[0], m, lastErr || 'Primary ping timed out or unavailable', classifyApiError(lastErr));
        }
        deps.addProxyLog({
          provider: 'gemini',
          endpoint: '/api/ping/gemini',
          model: m,
          statusCode: 200,
          latencyMs,
          payloadSummary: 'Ping probe (health check)',
          sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
        });

        return res.json({
          status: 'ok',
          model: m,
          latencyMs,
          isFallback: m !== testModels[0],
          fallbackReason: m !== testModels[0] ? lastErr : undefined,
          message: `Gemini Core Active (${latencyMs}ms)`,
          reply: replyCheck.normalized.slice(0, 30),
        });
      } catch (err: unknown) {
        lastErr = err instanceof Error ? err.message : 'Gemini ping error';
        const provCode = deps.extractProviderErrorCode(err);
        if (typeof provCode === 'number') {
          lastStatus = provCode;
        }
        apiHealthManager.recordFailure('gemini', m, err, typeof provCode === 'number' ? provCode : 500);
        deps.addProxyLog({
          provider: 'gemini',
          endpoint: '/api/ping/gemini',
          model: m,
          statusCode: typeof provCode === 'number' ? provCode : 500,
          providerErrorCode: provCode,
          latencyMs: Date.now() - modelT0,
          payloadSummary: 'Ping probe (health check)',
          sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
          error: lastErr,
        });
      }
    }

    return res.status(lastStatus >= 400 ? lastStatus : 502).json({
      status: 'error',
      latencyMs: Date.now() - t0,
      errorClass: classifyApiError(lastErr, lastStatus),
      error: sanitizeErrorMessage(lastErr, 'Failed to ping Gemini'),
    });
  });

  router.post('/api/ping/groq', deps.burstRateLimitMiddleware, async (req, res) => {
    const t0 = Date.now();
    const parsedBody = pingProviderSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ status: 'error', error: 'Invalid ping request payload' });
    }
    const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
    const customKeyInput =
      (!deps.isPlaceholderOrEmptyCredential(parsedBody.data.apiKey) ? parsedBody.data.apiKey : undefined) ||
      scoped.customGroqKey;
    const effectiveGroqKey = deps.resolveGroqApiKey(customKeyInput);
    deps.syncServerHealthManagerAuth(req, { ...scoped, customGroqKey: typeof customKeyInput === 'string' ? customKeyInput : undefined });

    if (!effectiveGroqKey) {
      return res.status(400).json({
        status: 'not_configured',
        optional: false,
        errorCategory: 'MISSING_PROVIDER_API_KEY',
        latencyMs: Date.now() - t0,
        error: 'Groq API Key is not configured. Please enter a Groq API key in Settings.',
        message: 'No Groq API Key found. Please enter a Groq API key in Settings.',
      });
    }

    try {
      const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${effectiveGroqKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [{ role: 'user', content: 'Say pong in one word.' }],
          reasoning_effort: 'low',
          max_tokens: 256,
        }),
        signal: AbortSignal.timeout(6000),
      });

      const latencyMs = Date.now() - t0;
      if (groqRes.ok) {
        const data = (await groqRes.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
        const groqReplyCheck = validateModelText(stripThinkTags(String(data.choices?.[0]?.message?.content || '')));
        if (!groqReplyCheck.valid) {
          apiHealthManager.recordFailure('groq', 'openai/gpt-oss-120b', 'Empty response from Groq', 502);
          return res.status(502).json({
            status: 'error',
            statusCode: 502,
            errorCode: 'EMPTY_RESPONSE',
            latencyMs,
            error: 'Groq API returned empty visible content',
          });
        }
        apiHealthManager.recordSuccess('groq', 'openai/gpt-oss-120b', latencyMs);
        liteLLMRouter.recordSuccess('openai/gpt-oss-120b', latencyMs);
        deps.addProxyLog({
          provider: 'groq',
          endpoint: '/api/ping/groq',
          model: 'openai/gpt-oss-120b',
          statusCode: 200,
          latencyMs,
          payloadSummary: 'Ping probe (health check)',
          sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
        });
        return res.json({
          status: 'ok',
          model: 'openai/gpt-oss-120b',
          latencyMs,
          message: `Groq Core Active (${latencyMs}ms)`,
          reply: groqReplyCheck.normalized.slice(0, 40),
        });
      } else {
        const errText = await groqRes.text().catch(() => '');
        const sanitizedErr = sanitizeErrorMessage(errText);
        apiHealthManager.recordFailure('groq', 'openai/gpt-oss-120b', sanitizedErr, groqRes.status);
        deps.addProxyLog({
          provider: 'groq',
          endpoint: '/api/ping/groq',
          model: 'openai/gpt-oss-120b',
          statusCode: groqRes.status,
          providerErrorCode: groqRes.status,
          latencyMs,
          payloadSummary: 'Ping probe (health check)',
          sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
          error: `HTTP ${groqRes.status}: ${sanitizedErr.slice(0, 100)}`,
        });
        return res.status(groqRes.status).json({
          status: 'error',
          statusCode: groqRes.status,
          errorClass: classifyApiError(sanitizedErr, groqRes.status),
          latencyMs,
          error: `Groq API responded with status ${groqRes.status}: ${sanitizedErr.slice(0, 100)}`,
        });
      }
    } catch (err: unknown) {
      const latencyMs = Date.now() - t0;
      const errMsg = err instanceof Error ? err.message : 'Groq connection error';
      apiHealthManager.recordFailure('groq', 'openai/gpt-oss-120b', err, 500);
      deps.addProxyLog({
        provider: 'groq',
        endpoint: '/api/ping/groq',
        model: 'openai/gpt-oss-120b',
        statusCode: 500,
        providerErrorCode: 500,
        latencyMs,
        payloadSummary: 'Ping probe (health check)',
        sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
        error: errMsg,
      });
      return res.status(500).json({
        status: 'error',
        errorClass: classifyApiError(err, 500),
        latencyMs,
        error: sanitizeErrorMessage(err, 'Groq connection error'),
      });
    }
  });

  router.post('/api/ping/nvidia', deps.burstRateLimitMiddleware, async (req, res) => {
    const t0 = Date.now();
    const parsedBody = pingProviderSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ status: 'error', error: 'Invalid ping request payload' });
    }
    const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
    const customKey =
      (!deps.isPlaceholderOrEmptyCredential(parsedBody.data.apiKey) ? parsedBody.data.apiKey : undefined) ||
      scoped.customNvidiaKey;
    deps.syncServerHealthManagerAuth(req, { ...scoped, customNvidiaKey: typeof customKey === 'string' ? customKey : undefined });
    const nvidiaKey = resolveNvidiaApiKey(customKey);
    const reqUid = deps.getAuthenticatedUserId(req);
    const nvidiaScopeKey = deps.buildModelExhaustionScopeKey(nvidiaKey, reqUid);
    const pingCandidates = [
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'poolside/laguna-xs-2.1',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
    ];

    if (!nvidiaKey) {
      return res.status(400).json({
        status: 'not_configured',
        optional: true,
        errorCategory: 'MISSING_PROVIDER_API_KEY',
        latencyMs: Date.now() - t0,
        error: 'NVIDIA API Key is not configured.',
      });
    }

    const nvPingReqId = getReqId(req);
    let lastStatus = 502;
    let lastErrMsg = 'NVIDIA NIM connection error';
    let sawEmptyResponse = false;
    let lastNvDiag: SanitizedRequestDiagnostics | undefined;

    try {
      for (const pingModel of pingCandidates) {
        const nvAttemptStart = Date.now();
        const nvUrl = 'https://integrate.api.nvidia.com/v1/chat/completions';
        const sendPingReq = (withNoThinkKwargs: boolean) =>
          fetch(nvUrl, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${nvidiaKey}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              model: pingModel,
              messages: [{ role: 'user', content: 'Say pong in one word.' }],
              max_tokens: 512,
              temperature: 0.2,
              ...(withNoThinkKwargs ? { chat_template_kwargs: { enable_thinking: false } } : {}),
            }),
            signal: AbortSignal.timeout(12000),
          });

        let nvRes = await sendPingReq(true);
        if (!nvRes.ok && (nvRes.status === 400 || nvRes.status === 422)) {
          await nvRes.text().catch(() => '');
          nvRes = await sendPingReq(false);
        }

        const latencyMs = Date.now() - t0;
        const attemptDurationMs = Date.now() - nvAttemptStart;
        const ctype = nvRes.headers.get('content-type');
        const retryAfterMs = parseRetryAfterHeaderMs(nvRes.headers);
        const rawNvBody = await nvRes.text().catch(() => '');
        const responseSizeBytes = Buffer.byteLength(rawNvBody, 'utf8');

        if (nvRes.ok) {
          const data = safeJsonParse<Record<string, unknown> | null>(rawNvBody, null);
          if (!data) {
            lastStatus = 502;
            lastErrMsg = `${pingModel} returned non-JSON HTTP 200`;
            lastNvDiag = createSanitizedRequestDiagnostics({
              requestId: nvPingReqId,
              provider: 'nvidia',
              model: pingModel,
              endpoint: nvUrl,
              status: 502,
              durationMs: attemptDurationMs,
              contentType: ctype,
              responseSizeBytes,
              errorCategory: 'INVALID_RESPONSE',
            });
            continue;
          }
          const extracted = extractOpenAiChoiceContent(data, false);
          const primaryReply = stripThinkTags(extracted.text).trim();
          const reasoningFallback = !primaryReply ? stripThinkTags(extracted.reasoning).trim() : '';
          const nvCheck = validateModelText(primaryReply || reasoningFallback);
          if (!nvCheck.valid) {
            sawEmptyResponse = true;
            lastStatus = 502;
            lastErrMsg = `${pingModel} returned empty visible content`;
            lastNvDiag = createSanitizedRequestDiagnostics({
              requestId: nvPingReqId,
              provider: 'nvidia',
              model: pingModel,
              endpoint: nvUrl,
              status: 502,
              durationMs: attemptDurationMs,
              contentType: ctype,
              responseSizeBytes,
              errorCategory: 'EMPTY_RESPONSE',
              finishReason: extracted.finishReason,
            });
            continue;
          }
          apiHealthManager.resetProvider('nvidia');
          providerCircuitBreaker.reset('nvidia');
          deps.clearProviderExhaustionForModels([pingModel], nvidiaScopeKey);
          deps.clearProviderExhaustionForModels([pingModel]);
          apiHealthManager.recordSuccess('nvidia', pingModel, latencyMs);
          liteLLMRouter.recordSuccess(pingModel, latencyMs);
          const okDiag = createSanitizedRequestDiagnostics({
            requestId: nvPingReqId,
            provider: 'nvidia',
            model: pingModel,
            endpoint: nvUrl,
            status: 200,
            durationMs: attemptDurationMs,
            contentType: ctype,
            responseSizeBytes,
            errorCategory: 'NONE',
            finishReason: extracted.finishReason,
          });
          deps.addProxyLog({
            requestId: nvPingReqId,
            provider: 'nvidia',
            endpoint: '/api/ping/nvidia',
            model: pingModel,
            statusCode: 200,
            latencyMs,
            payloadSummary: 'Ping probe (NVIDIA NIM health check)',
            sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
            diagnostics: okDiag,
          });
          return res.json({
            status: 'ok',
            model: pingModel,
            latencyMs,
            message: `NVIDIA NIM Core Active (${latencyMs}ms)`,
            reply: nvCheck.normalized.slice(0, 40),
            diagnostics: okDiag,
          });
        }

        lastStatus = nvRes.status;
        const sanitizedErr = sanitizeErrorMessage(rawNvBody);
        lastErrMsg = `NVIDIA NIM responded with status ${nvRes.status}: ${sanitizedErr.slice(0, 120)}`;
        const classified = classifyModelError(rawNvBody, nvRes.status);
        lastNvDiag = createSanitizedRequestDiagnostics({
          requestId: nvPingReqId,
          provider: 'nvidia',
          model: pingModel,
          endpoint: nvUrl,
          status: nvRes.status,
          durationMs: attemptDurationMs,
          contentType: ctype,
          responseSizeBytes,
          errorCategory: classified.code,
          retryAfterMs,
        });
        if (deps.isExhaustedOrUnavailable(rawNvBody, nvRes.status)) {
          deps.markModelExhausted(pingModel, deps.calculateCooldown(rawNvBody, nvRes.status, retryAfterMs), nvidiaScopeKey);
        }
        apiHealthManager.recordFailure('nvidia', pingModel, sanitizedErr, nvRes.status, {
          skipCircuitTrip: nvRes.status !== 401 && nvRes.status !== 403,
        });
        deps.addProxyLog({
          requestId: nvPingReqId,
          provider: 'nvidia',
          endpoint: '/api/ping/nvidia',
          model: pingModel,
          statusCode: nvRes.status,
          providerErrorCode: nvRes.status,
          latencyMs,
          payloadSummary: 'Ping probe (NVIDIA NIM health check)',
          sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
          error: `HTTP ${nvRes.status}: ${sanitizedErr.slice(0, 120)}`,
          diagnostics: lastNvDiag,
        });
        if (nvRes.status === 401 || nvRes.status === 403) {
          break;
        }
      }

      const latencyMs = Date.now() - t0;
      if (sawEmptyResponse && lastStatus === 502) {
        apiHealthManager.recordFailure('nvidia', pingCandidates[0], 'Empty visible content from NVIDIA NIM', 502, {
          skipCircuitTrip: true,
        });
        return res.status(502).json({
          status: 'error',
          statusCode: 502,
          errorCode: 'EMPTY_RESPONSE',
          latencyMs,
          error: 'NVIDIA NIM returned empty visible content',
          ...(lastNvDiag ? { diagnostics: lastNvDiag } : {}),
        });
      }

      return res.status(lastStatus >= 400 ? lastStatus : 502).json({
        status: 'error',
        statusCode: lastStatus,
        errorClass: classifyApiError(lastErrMsg, lastStatus),
        latencyMs,
        error: sanitizeErrorMessage(lastErrMsg, 'NVIDIA NIM ping failed'),
        ...(lastNvDiag ? { diagnostics: lastNvDiag } : {}),
      });
    } catch (err: unknown) {
      const latencyMs = Date.now() - t0;
      apiHealthManager.recordFailure('nvidia', pingCandidates[0], err, 500, { skipCircuitTrip: true });
      const errDiag = createSanitizedRequestDiagnostics({
        requestId: nvPingReqId,
        provider: 'nvidia',
        model: pingCandidates[0],
        endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
        status: 500,
        durationMs: latencyMs,
        errorCategory: classifyModelError(err, 500).code,
      });
      return res.status(500).json({
        status: 'error',
        errorClass: classifyApiError(err, 500),
        latencyMs,
        error: sanitizeErrorMessage(err, 'NVIDIA NIM connection error'),
        diagnostics: errDiag,
      });
    }
  });

  router.post('/api/ping/cloudflare', deps.burstRateLimitMiddleware, async (req, res) => {
    const t0 = Date.now();
    const parsedBody = pingProviderSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ status: 'error', error: 'Invalid ping request payload' });
    }
    const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
    const bodyAcct = typeof parsedBody.data.accountId === 'string' && !deps.isPlaceholderOrEmptyCredential(parsedBody.data.accountId) ? parsedBody.data.accountId : undefined;
    const bodyTok = typeof parsedBody.data.apiToken === 'string' && !deps.isPlaceholderOrEmptyCredential(parsedBody.data.apiToken) ? parsedBody.data.apiToken : undefined;
    const rawHeaderAcct = req.headers?.['x-cloudflare-account-id'];
    const rawHeaderTok = req.headers?.['x-cloudflare-api-token'];
    const headerAcct = typeof rawHeaderAcct === 'string' && !deps.isPlaceholderOrEmptyCredential(rawHeaderAcct) ? rawHeaderAcct.trim() : undefined;
    const headerTok = typeof rawHeaderTok === 'string' && !deps.isPlaceholderOrEmptyCredential(rawHeaderTok) ? rawHeaderTok.trim() : undefined;
    const effectiveAcct = headerAcct || bodyAcct || scoped.customCfAccountId;
    const effectiveTok = headerTok || bodyTok || scoped.customCfApiToken;
    deps.syncServerHealthManagerAuth(req, {
      ...scoped,
      customCfAccountId: effectiveAcct,
      customCfApiToken: effectiveTok,
    });
    const creds = resolveCloudflareCredentials(effectiveAcct, effectiveTok);
    const pingModel = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

    if (!creds.accountId || !creds.apiToken) {
      return res.status(400).json({
        status: 'not_configured',
        optional: true,
        errorCategory: 'MISSING_PROVIDER_API_KEY',
        latencyMs: Date.now() - t0,
        error: 'Cloudflare Account ID or API Token is not configured.',
      });
    }

    const cfPingReqId = getReqId(req);
    const cfAttemptStart = Date.now();
    try {
      const cfRes = await callCloudflareChatModel(
        pingModel,
        [{ role: 'user', content: 'Say pong in one word.' }],
        creds,
        { maxTokens: 256, temperature: 0.1, timeoutMs: 12000, stream: false, disableThinking: true }
      );
      const latencyMs = Date.now() - t0;
      const ctype = cfRes.headers.get('content-type');
      const retryAfterMs = parseRetryAfterHeaderMs(cfRes.headers);
      const rawCfBody = await cfRes.text().catch(() => '');
      const responseSizeBytes = Buffer.byteLength(rawCfBody, 'utf8');
      const cfEndpoint = `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/ai/v1/chat/completions`;
      if (cfRes.ok) {
        const data = safeJsonParse<Record<string, unknown> | null>(rawCfBody, null);
        if (!data) {
          const badDiag = createSanitizedRequestDiagnostics({
            requestId: cfPingReqId,
            provider: 'cloudflare',
            model: pingModel,
            endpoint: cfEndpoint,
            status: 502,
            durationMs: Date.now() - cfAttemptStart,
            contentType: ctype,
            responseSizeBytes,
            errorCategory: 'INVALID_RESPONSE',
          });
          apiHealthManager.recordFailure('cloudflare', pingModel, 'Non-JSON HTTP 200 from Cloudflare', 502);
          return res.status(502).json({
            status: 'error',
            statusCode: 502,
            errorCode: 'INVALID_RESPONSE',
            latencyMs,
            error: 'Cloudflare Workers AI returned non-JSON HTTP 200 response',
            diagnostics: badDiag,
          });
        }
        const cfCheck = validateModelText(extractCloudflareTextFromJson(data));
        if (!cfCheck.valid) {
          const emptyDiag = createSanitizedRequestDiagnostics({
            requestId: cfPingReqId,
            provider: 'cloudflare',
            model: pingModel,
            endpoint: cfEndpoint,
            status: 502,
            durationMs: Date.now() - cfAttemptStart,
            contentType: ctype,
            responseSizeBytes,
            errorCategory: 'EMPTY_RESPONSE',
          });
          apiHealthManager.recordFailure('cloudflare', pingModel, 'Empty visible content from Cloudflare', 502);
          return res.status(502).json({
            status: 'error',
            statusCode: 502,
            errorCode: 'EMPTY_RESPONSE',
            latencyMs,
            error: 'Cloudflare Workers AI returned empty visible content',
            diagnostics: emptyDiag,
          });
        }
        deps.clearProviderExhaustionForModels([pingModel], 'env');
        apiHealthManager.recordSuccess('cloudflare', pingModel, latencyMs);
        liteLLMRouter.recordSuccess(pingModel, latencyMs);
        const okDiag = createSanitizedRequestDiagnostics({
          requestId: cfPingReqId,
          provider: 'cloudflare',
          model: pingModel,
          endpoint: cfEndpoint,
          status: 200,
          durationMs: Date.now() - cfAttemptStart,
          contentType: ctype,
          responseSizeBytes,
          errorCategory: 'NONE',
        });
        deps.addProxyLog({
          requestId: cfPingReqId,
          provider: 'cloudflare',
          endpoint: '/api/ping/cloudflare',
          model: pingModel,
          statusCode: 200,
          latencyMs,
          payloadSummary: 'Ping probe (Cloudflare Workers AI)',
          sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
          diagnostics: okDiag,
        });
        return res.json({
          status: 'ok',
          model: pingModel,
          latencyMs,
          message: `Cloudflare Workers AI सक्रिय (${latencyMs}ms)`,
          reply: cfCheck.normalized.slice(0, 40),
          diagnostics: okDiag,
        });
      }
      const errText = rawCfBody;
      const cfErrDetail = extractCloudflareErrorMessage(errText);
      const classified = classifyModelError(cfErrDetail || errText, cfRes.status);
      const errDiag = createSanitizedRequestDiagnostics({
        requestId: cfPingReqId,
        provider: 'cloudflare',
        model: pingModel,
        endpoint: cfEndpoint,
        status: cfRes.status,
        durationMs: Date.now() - cfAttemptStart,
        contentType: ctype,
        responseSizeBytes,
        errorCategory: classified.code,
        retryAfterMs,
      });
      if (deps.isExhaustedOrUnavailable(cfErrDetail || errText, cfRes.status)) {
        deps.markModelExhausted(pingModel, deps.calculateCooldown(cfErrDetail || errText, cfRes.status, retryAfterMs), 'env');
      }
      apiHealthManager.recordFailure('cloudflare', pingModel, cfErrDetail || errText, cfRes.status);
      deps.addProxyLog({
        requestId: cfPingReqId,
        provider: 'cloudflare',
        endpoint: '/api/ping/cloudflare',
        model: pingModel,
        statusCode: cfRes.status,
        providerErrorCode: cfRes.status,
        latencyMs,
        payloadSummary: 'Ping probe (Cloudflare Workers AI)',
        sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
        error: `HTTP ${cfRes.status}: ${errText.slice(0, 120)}`,
        diagnostics: errDiag,
      });
      return res.status(cfRes.status).json({
        status: 'error',
        statusCode: cfRes.status,
        errorClass: classifyApiError(errText, cfRes.status),
        latencyMs,
        error: `Cloudflare Workers AI HTTP ${cfRes.status}: ${(cfErrDetail || errText).slice(0, 140)}`,
        diagnostics: errDiag,
      });
    } catch (err: unknown) {
      const latencyMs = Date.now() - t0;
      apiHealthManager.recordFailure('cloudflare', pingModel, err, 500);
      const errDiag = createSanitizedRequestDiagnostics({
        requestId: cfPingReqId,
        provider: 'cloudflare',
        model: pingModel,
        endpoint: 'https://api.cloudflare.com/client/v4/accounts/redacted/ai/v1/chat/completions',
        status: 500,
        durationMs: latencyMs,
        errorCategory: classifyModelError(err, 500).code,
      });
      return res.status(500).json({
        status: 'error',
        errorClass: classifyApiError(err, 500),
        latencyMs,
        error: sanitizeErrorMessage(err, 'Cloudflare Workers AI connection error'),
        diagnostics: errDiag,
      });
    }
  });

  router.post('/api/ping/sarvam', deps.burstRateLimitMiddleware, async (req, res) => {
    const t0 = Date.now();
    const parsedBody = pingProviderSchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      return res.status(400).json({ status: 'error', error: 'Invalid ping request payload' });
    }
    const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
    const customKey =
      (!deps.isPlaceholderOrEmptyCredential(parsedBody.data.apiKey) ? parsedBody.data.apiKey : undefined) ||
      scoped.customSarvamKey;
    const sarvamKey = resolveSarvamApiKey(customKey);
    const primaryPingModel = 'sarvam-105b';
    const reqUid = deps.getAuthenticatedUserId(req);
    const sarvamScopeKey = deps.buildModelExhaustionScopeKey(sarvamKey, reqUid);

    deps.syncServerHealthManagerAuth(req, {
      ...scoped,
      customSarvamKey: customKey,
    });

    if (!sarvamKey) {
      return res.status(400).json({
        status: 'not_configured',
        optional: true,
        errorCategory: 'MISSING_PROVIDER_API_KEY',
        latencyMs: Date.now() - t0,
        error: 'Sarvam API Key is not configured.',
      });
    }

    const pingAttempts: Array<{ model: string; maxTokens: number; reasoningEffort?: 'none' | 'low' }> = [
      { model: primaryPingModel, maxTokens: 256, reasoningEffort: 'none' },
      { model: primaryPingModel, maxTokens: 512, reasoningEffort: 'none' },
      { model: 'sarvam-105b-conversations', maxTokens: 256, reasoningEffort: 'none' },
      { model: 'glm5.3-flash', maxTokens: 256, reasoningEffort: 'none' },
    ];

    const sarvamPingReqId = getReqId(req);
    let lastHttpStatus = 502;
    let lastErrBody = '';
    let sawEmptyResponse = false;
    let lastSarvamDiag: SanitizedRequestDiagnostics | undefined;

    try {
      for (const attempt of pingAttempts) {
        const attemptT0 = Date.now();
        let sarvamRes = await callSarvamChatCompletion({
          sarvamKey,
          model: attempt.model,
          messages: [{ role: 'user', content: 'Reply with only the word pong.' }],
          maxTokens: attempt.maxTokens,
          reasoningEffort: attempt.reasoningEffort,
          temperature: 0.1,
          timeoutMs: 12000,
          stream: false,
        });

        if (!sarvamRes.ok && sarvamRes.status === 400 && attempt.reasoningEffort) {
          await sarvamRes.text().catch(() => '');
          sarvamRes = await callSarvamChatCompletion({
            sarvamKey,
            model: attempt.model,
            messages: [{ role: 'user', content: 'Reply with only the word pong.' }],
            maxTokens: attempt.maxTokens,
            temperature: 0.1,
            timeoutMs: 12000,
            stream: false,
          });
        }

        const latencyMs = Date.now() - t0;
        const attemptDurationMs = Date.now() - attemptT0;
        const ctype = sarvamRes.headers.get('content-type');
        const retryAfterMs = parseRetryAfterHeaderMs(sarvamRes.headers);
        const rawSarvamBody = await sarvamRes.text().catch(() => '');
        const responseSizeBytes = Buffer.byteLength(rawSarvamBody, 'utf8');
        const sarvamEndpoint = 'https://api.sarvam.ai/v1/chat/completions';

        if (sarvamRes.ok) {
          const data = safeJsonParse<Record<string, unknown> | null>(rawSarvamBody, null);
          if (!data) {
            lastHttpStatus = 502;
            lastErrBody = `${attempt.model} returned non-JSON HTTP 200`;
            lastSarvamDiag = createSanitizedRequestDiagnostics({
              requestId: sarvamPingReqId,
              provider: 'sarvam',
              model: attempt.model,
              endpoint: sarvamEndpoint,
              status: 502,
              durationMs: attemptDurationMs,
              contentType: ctype,
              responseSizeBytes,
              errorCategory: 'INVALID_RESPONSE',
            });
            continue;
          }
          const extracted = extractOpenAiChoiceContent(data, false);
          const visibleText = stripThinkTags(extracted.text);
          const reasoningFallbackText = !visibleText ? stripThinkTags(extracted.reasoning) : '';
          const sarvamCheck = validateModelText(visibleText || reasoningFallbackText);
          if (sarvamCheck.valid) {
            apiHealthManager.resetProvider('sarvam');
            providerCircuitBreaker.reset('sarvam');
            deps.clearProviderExhaustionForModels([attempt.model], sarvamScopeKey);
            deps.clearProviderExhaustionForModels([attempt.model]);
            apiHealthManager.recordSuccess('sarvam', attempt.model, latencyMs);
            liteLLMRouter.recordSuccess(attempt.model, latencyMs);
            const okDiag = createSanitizedRequestDiagnostics({
              requestId: sarvamPingReqId,
              provider: 'sarvam',
              model: attempt.model,
              endpoint: sarvamEndpoint,
              status: 200,
              durationMs: attemptDurationMs,
              contentType: ctype,
              responseSizeBytes,
              errorCategory: 'NONE',
              finishReason: extracted.finishReason,
            });
            deps.addProxyLog({
              requestId: sarvamPingReqId,
              provider: 'sarvam',
              endpoint: '/api/ping/sarvam',
              model: attempt.model,
              statusCode: 200,
              latencyMs,
              payloadSummary: 'Ping probe (Sarvam AI)',
              sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
              diagnostics: okDiag,
            });
            return res.json({
              status: 'ok',
              model: attempt.model,
              latencyMs,
              message: `Sarvam AI सक्रिय (${latencyMs}ms)`,
              reply: sarvamCheck.normalized.slice(0, 40),
              diagnostics: okDiag,
            });
          }
          sawEmptyResponse = true;
          lastHttpStatus = 502;
          lastErrBody = 'Empty visible content from Sarvam AI';
          lastSarvamDiag = createSanitizedRequestDiagnostics({
            requestId: sarvamPingReqId,
            provider: 'sarvam',
            model: attempt.model,
            endpoint: sarvamEndpoint,
            status: 502,
            durationMs: attemptDurationMs,
            contentType: ctype,
            responseSizeBytes,
            errorCategory: 'EMPTY_RESPONSE',
            finishReason: extracted.finishReason,
          });
          continue;
        }

        lastHttpStatus = sarvamRes.status;
        lastErrBody = rawSarvamBody;
        const classified = classifyModelError(rawSarvamBody, sarvamRes.status);
        lastSarvamDiag = createSanitizedRequestDiagnostics({
          requestId: sarvamPingReqId,
          provider: 'sarvam',
          model: attempt.model,
          endpoint: sarvamEndpoint,
          status: sarvamRes.status,
          durationMs: attemptDurationMs,
          contentType: ctype,
          responseSizeBytes,
          errorCategory: classified.code,
          retryAfterMs,
        });
        if (deps.isExhaustedOrUnavailable(rawSarvamBody, sarvamRes.status)) {
          deps.markModelExhausted(attempt.model, deps.calculateCooldown(rawSarvamBody, sarvamRes.status, retryAfterMs), sarvamScopeKey);
        }
        if (sarvamRes.status === 401 || sarvamRes.status === 403) {
          break;
        }
      }

      const latencyMs = Date.now() - t0;
      if (sawEmptyResponse && lastHttpStatus === 502) {
        apiHealthManager.recordFailure('sarvam', primaryPingModel, 'Empty visible content from Sarvam AI', 502, { skipCircuitTrip: true });
        return res.status(502).json({
          status: 'error',
          statusCode: 502,
          errorCode: 'EMPTY_RESPONSE',
          latencyMs,
          error: 'Sarvam AI returned empty visible content',
          ...(lastSarvamDiag ? { diagnostics: lastSarvamDiag } : {}),
        });
      }

      apiHealthManager.recordFailure('sarvam', primaryPingModel, lastErrBody, lastHttpStatus, {
        skipCircuitTrip: lastHttpStatus !== 401 && lastHttpStatus !== 403,
      });
      deps.addProxyLog({
        requestId: sarvamPingReqId,
        provider: 'sarvam',
        endpoint: '/api/ping/sarvam',
        model: primaryPingModel,
        statusCode: lastHttpStatus,
        providerErrorCode: lastHttpStatus,
        latencyMs,
        payloadSummary: 'Ping probe (Sarvam AI)',
        sanitizedHeaders: deps.sanitizeHeaders(req.headers as Record<string, unknown>),
        error: `HTTP ${lastHttpStatus}: ${lastErrBody.slice(0, 120)}`,
        diagnostics: lastSarvamDiag,
      });
      return res.status(lastHttpStatus).json({
        status: 'error',
        statusCode: lastHttpStatus,
        errorClass: classifyApiError(lastErrBody, lastHttpStatus),
        latencyMs,
        error: `Sarvam AI HTTP ${lastHttpStatus}: ${sanitizeErrorMessage(lastErrBody).slice(0, 140)}`,
        ...(lastSarvamDiag ? { diagnostics: lastSarvamDiag } : {}),
      });
    } catch (err: unknown) {
      const latencyMs = Date.now() - t0;
      apiHealthManager.recordFailure('sarvam', primaryPingModel, err, 500, { skipCircuitTrip: true });
      const errDiag = createSanitizedRequestDiagnostics({
        requestId: sarvamPingReqId,
        provider: 'sarvam',
        model: primaryPingModel,
        endpoint: 'https://api.sarvam.ai/v1/chat/completions',
        status: 500,
        durationMs: latencyMs,
        errorCategory: classifyModelError(err, 500).code,
      });
      return res.status(500).json({
        status: 'error',
        errorClass: classifyApiError(err, 500),
        latencyMs,
        error: sanitizeErrorMessage(err, 'Sarvam AI connection error'),
        diagnostics: errDiag,
      });
    }
  });

  router.get('/api/sarvam/models', deps.burstRateLimitMiddleware, async (req, res) => {
    const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
    const sarvamKey = resolveSarvamApiKey(scoped.customSarvamKey);
    if (!sarvamKey) {
      return res.status(400).json({
        ok: false,
        errorCategory: 'MISSING_PROVIDER_API_KEY',
        error: 'Sarvam API Key is not configured.',
      });
    }
    const catalog = await fetchSarvamServedModels(sarvamKey);
    if (!catalog.ok) {
      return res.status(catalog.statusCode || 502).json(catalog);
    }
    return res.json(catalog);
  });

  router.get('/api/user/provider-settings', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    const uid = deps.getAuthenticatedUserId(req);
    if (!uid) {
      return res.status(401).json({
        ok: false,
        errorCategory: 'FIREBASE_AUTH_ERROR',
        errorCode: 'FIREBASE_TOKEN_MISSING',
        error: 'Authentication required. Please provide a valid Firebase ID token.',
      });
    }

    try {
      const stored = await getUserProviderCredentialsAsync(uid);
      const geminiEnv = Boolean(process.env.GEMINI_API_KEY);
      const groqEnv = Boolean(process.env.GROQ_API_KEY);
      const nvidiaEnv = Boolean(process.env.NVIDIA_API_KEY);
      const openrouterEnv = Boolean(process.env.OPENROUTER_API_KEY);
      const cfEnv = Boolean(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID);
      const sarvamEnv = Boolean(process.env.SARVAM_API_KEY);

      return res.json({
        ok: true,
        providers: {
          gemini: {
            configured: Boolean(stored.geminiApiKey || geminiEnv),
            source: stored.geminiApiKey ? 'user_saved' : geminiEnv ? 'server_env' : 'not_configured',
            optional: false,
            maskedHint: maskSecretHint(stored.geminiApiKey || process.env.GEMINI_API_KEY),
          },
          groq: {
            configured: Boolean(stored.groqApiKey || groqEnv),
            source: stored.groqApiKey ? 'user_saved' : groqEnv ? 'server_env' : 'not_configured',
            optional: false,
            maskedHint: maskSecretHint(stored.groqApiKey || process.env.GROQ_API_KEY),
          },
          nvidia: {
            configured: Boolean(stored.nvidiaApiKey || nvidiaEnv),
            source: stored.nvidiaApiKey ? 'user_saved' : nvidiaEnv ? 'server_env' : 'not_configured',
            optional: true,
            maskedHint: maskSecretHint(stored.nvidiaApiKey || process.env.NVIDIA_API_KEY),
          },
          openrouter: {
            configured: Boolean(stored.openrouterApiKey || openrouterEnv),
            source: stored.openrouterApiKey ? 'user_saved' : openrouterEnv ? 'server_env' : 'not_configured',
            optional: true,
            maskedHint: maskSecretHint(stored.openrouterApiKey || process.env.OPENROUTER_API_KEY),
          },
          cloudflare: {
            configured: Boolean((stored.cloudflareAccountId && stored.cloudflareApiToken) || cfEnv),
            source: stored.cloudflareAccountId && stored.cloudflareApiToken ? 'user_saved' : cfEnv ? 'server_env' : 'not_configured',
            optional: true,
            maskedHint: maskSecretHint(stored.cloudflareApiToken || process.env.CLOUDFLARE_API_TOKEN),
          },
          sarvam: {
            configured: Boolean(stored.sarvamApiKey || sarvamEnv),
            source: stored.sarvamApiKey ? 'user_saved' : sarvamEnv ? 'server_env' : 'not_configured',
            optional: true,
            maskedHint: maskSecretHint(stored.sarvamApiKey || process.env.SARVAM_API_KEY),
          },
        },
      });
    } catch (err: unknown) {
      const errCode = (err as { code?: string } | null)?.code;
      const isConfigMissing = errCode === 'SERVER_CONFIG_MISSING';
      return res.status(500).json({
        ok: false,
        errorCategory: isConfigMissing ? 'SERVER_CONFIG_MISSING' : 'PROVIDER_SETTINGS_ERROR',
        error: sanitizeErrorMessage(err, 'Failed to load provider settings'),
      });
    }
  });

  router.put('/api/user/provider-settings', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    const uid = deps.getAuthenticatedUserId(req);
    if (!uid) {
      return res.status(401).json({
        ok: false,
        errorCategory: 'FIREBASE_AUTH_ERROR',
        errorCode: 'FIREBASE_TOKEN_MISSING',
        error: 'Authentication required. Please provide a valid Firebase ID token.',
      });
    }

    try {
      const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, string | undefined>;
      const updated = await saveUserProviderCredentialsAsync(uid, {
        geminiApiKey: payload.geminiApiKey,
        groqApiKey: payload.groqApiKey,
        nvidiaApiKey: payload.nvidiaApiKey,
        openrouterApiKey: payload.openrouterApiKey,
        cloudflareAccountId: payload.cloudflareAccountId,
        cloudflareApiToken: payload.cloudflareApiToken,
        sarvamApiKey: payload.sarvamApiKey,
      });

      deps.invalidateCredentialCache?.(uid);
      return res.json({
        ok: true,
        saved: true,
        updatedAt: updated.updatedAt,
      });
    } catch (err: unknown) {
      const errObj = err as { code?: string; name?: string } | null;
      const isConfigMissing = errObj?.code === 'SERVER_CONFIG_MISSING';
      const isIntegrityErr =
        errObj?.name === 'ProviderSettingsIntegrityError' ||
        errObj?.code === 'SETTINGS_READ_FAILED' ||
        errObj?.code === 'SETTINGS_DECRYPT_FAILED' ||
        errObj?.code === 'SETTINGS_STORE_CORRUPT';
      const statusCode = isConfigMissing ? 500 : errObj?.code === 'SETTINGS_READ_FAILED' ? 503 : isIntegrityErr ? 409 : 400;
      return res.status(statusCode).json({
        ok: false,
        errorCategory: isConfigMissing
          ? 'SERVER_CONFIG_MISSING'
          : isIntegrityErr
          ? 'PROVIDER_SETTINGS_INTEGRITY_ERROR'
          : 'PROVIDER_SETTINGS_ERROR',
        error: sanitizeErrorMessage(err, 'Failed to save provider settings'),
      });
    }
  });

  router.get('/api/proxy/logs', deps.requireAdminMiddleware, (_req, res) => {
    res.json({
      total: deps.proxyLogBuffer.length,
      logs: deps.proxyLogBuffer,
    });
  });

  router.post('/api/proxy/logs/clear', deps.requireAdminMiddleware, (_req, res) => {
    deps.proxyLogBuffer.length = 0;
    res.json({ ok: true, message: 'Proxy logs cleared' });
  });

  return router;
}
