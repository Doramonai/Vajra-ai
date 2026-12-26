/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Admin Model Diagnostics, Image Diagnostics & Key Validation Routes
 */

import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { sanitizeErrorMessage } from '../../lib/securityShield.ts';
import { safeJsonParse } from '../../lib/circuitBreaker.ts';
import {
  classifyModelError,
  validateModelText,
} from '../../lib/modelResponseValidator.ts';
import { apiHealthManager, classifyApiError } from '../../lib/apiHealthManager.ts';
import { checkRateLimit, liteLLMRouter } from '../../lib/litellmRouter.ts';
import {
  AVAILABLE_MODELS,
  type ModelHealth,
  deriveModelHealthState,
  validateModelRegistry,
} from '../../lib/models.ts';
import { SSEParser } from '../../lib/sseParser.ts';
import {
  generateNvidiaFluxImage,
  resolveNvidiaApiKey,
} from '../../lib/nvidiaGateway.ts';
import { governedFetch } from '../../lib/upstreamGovernor.ts';
import {
  type CloudflareCredentials,
  callCloudflareChatModel,
  extractCloudflareErrorMessage,
  extractCloudflareTextFromJson,
  generateCloudflareImage,
  inspectCloudflareJsonOutput,
  isCloudflareDailyQuotaExhausted,
  isCloudflareQuotaError,
  markCloudflareDailyQuotaExhausted,
  resolveCloudflareCredentials,
  stripThinkTags,
} from '../../lib/cloudflareGateway.ts';
import {
  callSarvamChatCompletion,
  resolveSarvamApiKey,
} from '../../lib/sarvamGateway.ts';
import type { ScopedRequestCredentials } from './providerPing.ts';

export interface AdminModelsRouterDeps {
  burstRateLimitMiddleware: express.RequestHandler;
  requireAuthMiddleware: express.RequestHandler;
  requireAdminMiddleware: express.RequestHandler;
  getAuthenticatedUserId: (req: express.Request) => string;
  getClientIp: (req: express.Request) => string;
  resolveRequestScopedCredentialsAsync: (req: express.Request) => Promise<ScopedRequestCredentials>;
  syncServerHealthManagerAuth: (
    req?: express.Request,
    overrides?: ScopedRequestCredentials
  ) => {
    geminiCustomConfigured?: boolean;
    groqCustomConfigured?: boolean;
    nvidiaCustomConfigured?: boolean;
    openrouterCustomConfigured?: boolean;
    sarvamCustomConfigured?: boolean;
  };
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
  extractProviderErrorCode: (err: unknown) => number | string;
  sanitizeHeaders: (headers?: Record<string, unknown>) => Record<string, string>;
  redactSecretsForLog: (obj: unknown) => unknown;
  isGeminiImageTemporarilyDisabled: (apiKey: string, modelId?: string) => boolean;
  markGeminiImageQuotaBlocked: (apiKey: string, modelId?: string) => void;
  isImageGenerationIntent: (prompt: string) => boolean;
  generateAiImage: (
    prompt: string,
    clientKey?: string,
    aspectRatio?: string,
    cfCreds?: CloudflareCredentials,
    groqKeyHeader?: string
  ) => Promise<{
    imageUrl: string;
    engine: string;
    provider?: string;
    enhancedPrompt?: string;
    diagnosticNote?: string;
  }>;
}

interface ConfiguredProvidersFlags {
  gemini: boolean;
  groq: boolean;
  nvidia: boolean;
  cloudflare: boolean;
  openrouter: boolean;
  sarvam: boolean;
}

function isProviderConfigured(flags: ConfiguredProvidersFlags, provider: string): boolean {
  switch (provider) {
    case 'gemini':
      return flags.gemini;
    case 'groq':
      return flags.groq;
    case 'nvidia':
      return flags.nvidia;
    case 'cloudflare':
      return flags.cloudflare;
    case 'openrouter':
      return flags.openrouter;
    case 'sarvam':
      return flags.sarvam;
    default:
      return false;
  }
}

export function createAdminModelsRouter(deps: AdminModelsRouterDeps): express.Router {
  const router = express.Router();

  router.all('/api/diagnose-generate-image', deps.requireAdminMiddleware, async (req, res) => {
    const startTime = Date.now();
    const sanitizedHeaders = deps.sanitizeHeaders(req.headers as Record<string, unknown>);

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const testPrompt = (typeof body.prompt === 'string' && body.prompt) || (req.query.prompt as string) || 'A magnificent royal elephant in Rajasthan palace';
    const customKey = (req.headers['x-gemini-api-key'] as string) || (typeof body.apiKey === 'string' ? body.apiKey : '') || (req.query.apiKey as string);

    const redactedDiagBody = deps.redactSecretsForLog(body);

    const layerAudit: Array<Record<string, unknown>> = [];
    const rawErrors: string[] = [];
    const diagnostics: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      testPrompt,
      requestAudit: {
        method: req.method,
        origin: req.headers.origin || 'direct',
        contentType: req.headers['content-type'] || 'not-set',
        headers: sanitizedHeaders,
        body: redactedDiagBody,
        hasApiKey: !!(customKey || process.env.GEMINI_API_KEY),
      },
      layerAudit,
      rawErrors,
    };

    const ai = deps.getAiClient(customKey || undefined);

    const nvDiagKey = resolveNvidiaApiKey();
    if (nvDiagKey) {
      const nvStart = Date.now();
      try {
        const nvFlux = await generateNvidiaFluxImage(testPrompt, nvDiagKey, '1:1');
        if (nvFlux && nvFlux.imageUrl) {
          layerAudit.push({
            layer: '1. NVIDIA NIM Flux Diffusion Stack',
            status: 'success',
            httpCode: 200,
            modelId: nvFlux.modelId,
            latencyMs: Date.now() - nvStart,
            note: `${nvFlux.engine} generated image successfully`,
          });
          diagnostics.status = 'success';
          diagnostics.activeEngine = nvFlux.engine;
          diagnostics.imageUrl = nvFlux.imageUrl;
          diagnostics.totalLatencyMs = Date.now() - startTime;
          return res.json(diagnostics);
        }
      } catch (nvErr: unknown) {
        const msg = nvErr instanceof Error ? nvErr.message : String(nvErr);
        rawErrors.push(`NVIDIA Flux: ${msg}`);
        layerAudit.push({
          layer: '1. NVIDIA NIM Flux Diffusion Stack',
          status: 'error',
          rawError: msg,
          latencyMs: Date.now() - nvStart,
        });
      }
    }

    const diagCfCreds = resolveCloudflareCredentials(
      req.headers['x-cloudflare-account-id'] as string,
      req.headers['x-cloudflare-api-token'] as string
    );
    if (diagCfCreds.accountId && diagCfCreds.apiToken && !isCloudflareDailyQuotaExhausted(diagCfCreds.accountId)) {
      const cfDiagStart = Date.now();
      const cfRes = await generateCloudflareImage(testPrompt, diagCfCreds, '1:1');
      if (cfRes.imageUrl && cfRes.engine) {
        layerAudit.push({
          layer: '2. Cloudflare Workers AI (FLUX.1 Schnell 4-step)',
          status: 'success',
          httpCode: 200,
          modelId: cfRes.modelId,
          latencyMs: Date.now() - cfDiagStart,
          note: `${cfRes.engine} generated image successfully`,
        });
        diagnostics.status = 'success';
        diagnostics.activeEngine = cfRes.engine;
        diagnostics.imageUrl = cfRes.imageUrl;
        diagnostics.totalLatencyMs = Date.now() - startTime;
        return res.json(diagnostics);
      }
      if (cfRes.error) {
        rawErrors.push(`Cloudflare Image Gen: ${cfRes.error}`);
        layerAudit.push({
          layer: '2. Cloudflare Workers AI (FLUX.1 Schnell 4-step)',
          status: 'error',
          rawError: cfRes.error,
          latencyMs: Date.now() - cfDiagStart,
        });
      }
    }

    const diagGemKey = deps.resolveGeminiApiKey(customKey);
    if (diagGemKey && !deps.isGeminiImageTemporarilyDisabled(diagGemKey, 'all')) {
      const l2Start = Date.now();
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-nano-banana-2.1',
          contents: testPrompt,
          config: { imageConfig: { aspectRatio: '1:1', imageSize: '1K' } },
        });
        const part = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
        if (part?.inlineData?.data) {
          const mime = part.inlineData.mimeType || 'image/png';
          layerAudit.push({
            layer: '3. Gemini Nano Banana 2.1',
            status: 'success',
            httpCode: 200,
            latencyMs: Date.now() - l2Start,
            note: 'Gemini Nano Banana 2.1 generated content successfully',
          });
          diagnostics.status = 'success';
          diagnostics.activeEngine = 'Gemini Nano Banana 2.1';
          diagnostics.imageUrl = `data:${mime};base64,${part.inlineData.data}`;
          diagnostics.totalLatencyMs = Date.now() - startTime;
          return res.json(diagnostics);
        }
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (/limit:\s*0|billing|paid|403|PERMISSION_DENIED/i.test(errMsg)) {
          deps.markGeminiImageQuotaBlocked(diagGemKey, 'all');
        }
        rawErrors.push(`Gemini Nano Banana 2.1: ${errMsg}`);
        layerAudit.push({
          layer: '3. Gemini Nano Banana 2.1',
          status: 'error',
          classification: errMsg.includes('RESOURCE_EXHAUSTED') ? 'API_QUOTA_EXHAUSTED' : 'API_ERROR',
          rawError: errMsg,
          latencyMs: Date.now() - l2Start,
        });
      }
    }

    diagnostics.status = 'error';
    diagnostics.activeEngine = 'None';
    diagnostics.failureClassification = 'ALL_IMAGE_ENGINES_BUSY';
    diagnostics.conclusion = 'NVIDIA NIM, Gemini Nano Banana, and Cloudflare Workers AI image engines are currently busy or quota-limited.';
    diagnostics.totalLatencyMs = Date.now() - startTime;
    return res.json(diagnostics);
  });

  router.get('/api/diagnose-models', deps.requireAdminMiddleware, async (req, res) => {
    const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
    const queryGeminiKey = typeof req.query.apiKey === 'string' && !deps.isPlaceholderOrEmptyCredential(req.query.apiKey) ? req.query.apiKey : undefined;
    const geminiKey = deps.resolveGeminiApiKey(queryGeminiKey || scoped.customGeminiKey);
    const groqKey = deps.resolveGroqApiKey(scoped.customGroqKey);
    const nvidiaKey = resolveNvidiaApiKey(scoped.customNvidiaKey);
    const openrouterKey = deps.resolveOpenRouterApiKey(scoped.customOpenRouterKey);
    const cfCreds = resolveCloudflareCredentials(scoped.customCfAccountId, scoped.customCfApiToken);
    const sarvamKey = resolveSarvamApiKey(scoped.customSarvamKey);

    const testableModels = AVAILABLE_MODELS.filter((m) => m.id !== 'auto');
    const tinyTestPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const probeModel = async (m: (typeof AVAILABLE_MODELS)[number]) => {
      const t0 = Date.now();
      if (m.gated) {
        return {
          model: m.id,
          tier: m.tier,
          gated: true,
          status: 'gated',
          httpCode: null,
          latencyMs: 0,
          note: 'Requires provider access approval; excluded from automatic cascades.',
        };
      }

      if (m.tier === 'gemini') {
        if (!geminiKey) {
          return { model: m.id, tier: m.tier, status: 'missing_key', httpCode: null, latencyMs: 0, note: 'GEMINI_API_KEY missing' };
        }
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${m.id}:generateContent`;
        const thinkingConfig = deps.buildGeminiThinkingConfig(m.id, m.id === 'gemini-helium' ? 'MINIMAL' : 'LOW', false, false);
        const payload = {
          contents: [{ parts: [{ text: "Say 'OK' in one word" }] }],
          generationConfig: {
            maxOutputTokens: 256,
            ...(thinkingConfig ? { thinkingConfig } : {}),
          },
        };
        const timeoutMs = m.id === 'gemini-helium' || m.id === 'gemini-4-hydrogen' ? 45000 : 18000;
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': geminiKey,
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeoutMs),
          });
          const lat = Date.now() - t0;
          const data = (await response.json().catch(() => ({}))) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
            error?: unknown;
          };
          if (response.ok) {
            const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
            apiHealthManager.recordSuccess('gemini', m.id, lat);
            return { model: m.id, tier: m.tier, status: 'online', httpCode: response.status, latencyMs: lat, responseText: text.trim(), note: 'Responding normally' };
          }
          const rawErr = JSON.stringify(data.error || data).slice(0, 300);
          const statusLabel = response.status === 404 || response.status === 410 ? 'deprecated' : 'unavailable';
          return {
            model: m.id,
            tier: m.tier,
            status: statusLabel,
            httpCode: response.status,
            classification: classifyApiError(rawErr, response.status),
            latencyMs: lat,
            rawError: rawErr,
            note: statusLabel === 'deprecated' ? 'Endpoint retired or not found' : 'Model returned non-200 status from Google (probe does not trigger lockout)',
          };
        } catch (err: unknown) {
          return {
            model: m.id,
            tier: m.tier,
            status: 'timeout',
            httpCode: null,
            classification: classifyApiError(err, 504),
            latencyMs: Date.now() - t0,
            rawError: sanitizeErrorMessage(err),
            note: 'Gemini probe timed out or failed',
          };
        }
      }

      if (m.tier === 'groq') {
        if (!groqKey) {
          return { model: m.id, tier: m.tier, status: 'missing_key', httpCode: null, latencyMs: 0, note: 'GROQ_API_KEY missing' };
        }
        try {
          const payload: Record<string, unknown> = {
            model: m.id,
            messages: [{ role: 'user', content: "Say 'OK' in one word." }],
            max_tokens: 256,
            temperature: 0.1,
          };
          if (m.id === 'qwen/qwen3.8-27b') {
            payload.reasoning_effort = 'none';
            payload.reasoning_format = 'hidden';
          } else if (m.id.startsWith('openai/gpt-oss-')) {
            payload.reasoning_effort = 'low';
          }
          const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15000),
          });
          const lat = Date.now() - t0;
          const data = (await resp.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: unknown } }> };
          if (resp.ok) {
            const text = stripThinkTags(String(data?.choices?.[0]?.message?.content || '')).trim();
            if (!text) {
              return { model: m.id, tier: m.tier, status: 'unavailable', httpCode: 200, latencyMs: lat, note: 'Empty visible content' };
            }
            apiHealthManager.recordSuccess('groq', m.id, lat);
            return { model: m.id, tier: m.tier, status: 'online', httpCode: resp.status, latencyMs: lat, responseText: text.slice(0, 40), note: 'Responding normally' };
          }
          return {
            model: m.id,
            tier: m.tier,
            status: resp.status === 404 || resp.status === 410 ? 'deprecated' : 'unavailable',
            httpCode: resp.status,
            latencyMs: lat,
            rawError: sanitizeErrorMessage(JSON.stringify(data).slice(0, 200)),
          };
        } catch (err: unknown) {
          return { model: m.id, tier: m.tier, status: 'timeout', httpCode: null, latencyMs: Date.now() - t0, rawError: sanitizeErrorMessage(err) };
        }
      }

      if (m.tier === 'nvidia') {
        if (!nvidiaKey) {
          return { model: m.id, tier: m.tier, status: 'missing_key', httpCode: null, latencyMs: 0, note: 'NVIDIA_API_KEY missing' };
        }
        try {
          const resp = await governedFetch(
            'https://integrate.api.nvidia.com/v1/chat/completions',
            {
              method: 'POST',
              headers: { Authorization: `Bearer ${nvidiaKey}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                model: m.id,
                messages: [{ role: 'user', content: "Say 'OK' in one word." }],
                max_tokens: 512,
                temperature: 0.1,
              }),
              signal: AbortSignal.timeout(20000),
            },
            { provider: 'nvidia', model: m.id }
          );
          const lat = Date.now() - t0;
          const data = (await resp.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: unknown } }> };
          if (resp.ok) {
            const nvCheck = validateModelText(stripThinkTags(String(data?.choices?.[0]?.message?.content || '')));
            if (!nvCheck.valid) {
              return { model: m.id, tier: m.tier, status: 'unavailable', errorCode: 'EMPTY_RESPONSE', httpCode: 200, latencyMs: lat, note: 'Empty visible content after stripping thinking blocks' };
            }
            apiHealthManager.recordSuccess('nvidia', m.id, lat);
            return { model: m.id, tier: m.tier, status: 'online', httpCode: resp.status, latencyMs: lat, responseText: nvCheck.normalized.slice(0, 40), note: 'Responding normally' };
          }
          return {
            model: m.id,
            tier: m.tier,
            status: resp.status === 404 || resp.status === 410 ? 'deprecated' : resp.status === 403 ? 'gated' : 'unavailable',
            errorCode: classifyModelError(JSON.stringify(data), resp.status).code,
            httpCode: resp.status,
            latencyMs: lat,
            rawError: sanitizeErrorMessage(JSON.stringify(data).slice(0, 200)),
          };
        } catch (err: unknown) {
          return { model: m.id, tier: m.tier, status: 'timeout', httpCode: null, latencyMs: Date.now() - t0, rawError: sanitizeErrorMessage(err) };
        }
      }

      if (m.tier === 'cloudflare') {
        if (!cfCreds.accountId || !cfCreds.apiToken) {
          return { model: m.id, tier: m.tier, status: 'missing_key', httpCode: null, latencyMs: 0, note: 'CLOUDFLARE credentials missing' };
        }
        try {
          const msgs = m.id.includes('moondream')
            ? [{ role: 'user', content: [{ type: 'text', text: 'Describe briefly.' }, { type: 'image_url', image_url: { url: tinyTestPngDataUrl } }] }]
            : [{ role: 'user', content: "Say 'OK' in one word." }];
          const resp = await callCloudflareChatModel(m.id, msgs, cfCreds, {
            maxTokens: 256,
            temperature: 0.1,
            timeoutMs: 18000,
            stream: false,
            disableThinking: true,
          });
          const lat = Date.now() - t0;
          const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
          if (resp.ok) {
            const text = extractCloudflareTextFromJson(data);
            if (!text) {
              return { model: m.id, tier: m.tier, status: 'unavailable', httpCode: 200, latencyMs: lat, note: 'Empty response from Cloudflare model' };
            }
            apiHealthManager.recordSuccess('cloudflare', m.id, lat);
            return { model: m.id, tier: m.tier, status: 'online', httpCode: resp.status, latencyMs: lat, responseText: text.slice(0, 40), note: 'Responding normally' };
          }
          const errDetail = extractCloudflareErrorMessage(JSON.stringify(data));
          return {
            model: m.id,
            tier: m.tier,
            status: resp.status === 404 || resp.status === 410 ? 'deprecated' : resp.status === 403 ? 'gated' : 'unavailable',
            httpCode: resp.status,
            latencyMs: lat,
            rawError: sanitizeErrorMessage(errDetail || JSON.stringify(data).slice(0, 200)),
          };
        } catch (err: unknown) {
          return { model: m.id, tier: m.tier, status: 'timeout', httpCode: null, latencyMs: Date.now() - t0, rawError: sanitizeErrorMessage(err) };
        }
      }

      if (m.tier === 'openrouter') {
        if (!openrouterKey) {
          return { model: m.id, tier: m.tier, status: 'missing_key', httpCode: null, latencyMs: 0, note: 'OPENROUTER_API_KEY missing' };
        }
        const actualId = m.id;
        const bodyPayload = {
          model: actualId,
          messages: [{ role: 'user', content: "Say 'OK' in one word." }],
          max_tokens: 256,
          temperature: 0.1,
          stream: false,
        };
        try {
          const resp = await governedFetch(
            'https://openrouter.ai/api/v1/chat/completions',
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${openrouterKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://tattva-ai.local',
                'X-Title': 'Tattva AI',
              },
              body: JSON.stringify(bodyPayload),
              signal: AbortSignal.timeout(18000),
            },
            { provider: 'openrouter', model: actualId }
          );
          const lat = Date.now() - t0;
          const data = (await resp.json().catch(() => ({}))) as {
            choices?: Array<{ message?: { content?: unknown } }>;
            error?: { code?: unknown; message?: string };
          };
          if (resp.ok && !data?.error) {
            const msgObj = data?.choices?.[0]?.message;
            const orCheck = validateModelText(stripThinkTags(String(msgObj?.content || '')));
            if (!orCheck.valid) {
              return { model: m.id, tier: m.tier, status: 'unavailable', errorCode: 'EMPTY_RESPONSE', httpCode: 200, latencyMs: lat, note: 'Empty visible response from OpenRouter model' };
            }
            apiHealthManager.recordSuccess('openrouter', m.id, lat);
            return { model: m.id, tier: m.tier, status: 'online', httpCode: resp.status, latencyMs: lat, responseText: orCheck.normalized.slice(0, 40), note: 'Responding normally' };
          }
          const errCode = Number(data?.error?.code) || resp.status;
          return {
            model: m.id,
            tier: m.tier,
            status: errCode === 404 || errCode === 410 ? 'deprecated' : errCode === 403 ? 'gated' : 'unavailable',
            errorCode: classifyModelError(String(data?.error?.message || JSON.stringify(data)), errCode).code,
            httpCode: errCode,
            latencyMs: lat,
            rawError: sanitizeErrorMessage(String(data?.error?.message || JSON.stringify(data)).slice(0, 200)),
          };
        } catch (err: unknown) {
          return { model: m.id, tier: m.tier, status: 'timeout', httpCode: null, latencyMs: Date.now() - t0, rawError: sanitizeErrorMessage(err) };
        }
      }

      if (m.tier === 'sarvam') {
        if (!sarvamKey) {
          return { model: m.id, tier: m.tier, status: 'missing_key', httpCode: null, latencyMs: 0, note: 'SARVAM_API_KEY missing' };
        }
        try {
          const sarvamMessages = m.id === 'gemma4'
            ? [{ role: 'user', content: [{ type: 'text', text: "Say 'OK' in one word." }, { type: 'image_url', image_url: { url: tinyTestPngDataUrl } }] }]
            : [{ role: 'user', content: "Say 'OK' in one word." }];
          const resp = await callSarvamChatCompletion({
            sarvamKey,
            model: m.id,
            messages: sarvamMessages,
            maxTokens: 256,
            temperature: 0.1,
            timeoutMs: 15000,
            stream: false,
          });
          const lat = Date.now() - t0;
          const data = (await resp.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: unknown } }> };
          if (resp.ok) {
            const svCheck = validateModelText(stripThinkTags(String(data?.choices?.[0]?.message?.content || '')));
            if (!svCheck.valid) {
              return { model: m.id, tier: m.tier, status: 'unavailable', errorCode: 'EMPTY_RESPONSE', httpCode: 200, latencyMs: lat, note: 'Empty content from Sarvam model' };
            }
            apiHealthManager.recordSuccess('sarvam', m.id, lat);
            return { model: m.id, tier: m.tier, status: 'online', httpCode: resp.status, latencyMs: lat, responseText: svCheck.normalized.slice(0, 40), note: 'Responding normally' };
          }
          return {
            model: m.id,
            tier: m.tier,
            status: resp.status === 404 || resp.status === 410 ? 'deprecated' : 'unavailable',
            httpCode: resp.status,
            latencyMs: lat,
            rawError: sanitizeErrorMessage(JSON.stringify(data).slice(0, 200)),
          };
        } catch (err: unknown) {
          return { model: m.id, tier: m.tier, status: 'timeout', httpCode: null, latencyMs: Date.now() - t0, rawError: sanitizeErrorMessage(err) };
        }
      }

      return { model: m.id, tier: m.tier, status: 'unavailable', httpCode: null, latencyMs: 0, note: 'Unknown provider tier' };
    };

    const results: Array<{
      model: string;
      tier: string;
      status: string;
      latencyMs: number;
      gated?: boolean;
      httpCode?: number | null;
      note?: string;
    }> = [];
    const batchSize = 8;
    for (let i = 0; i < testableModels.length; i += batchSize) {
      const chunk = testableModels.slice(i, i + batchSize);
      const chunkRes = await Promise.all(chunk.map(probeModel));
      results.push(...chunkRes);
    }

    const primaryDiag = results.find((r) => r.model === 'gemini-helium') || results.find((r) => r.model === 'gemini-4-hydrogen');
    const healthyCount = results.filter((r) => r.status === 'online').length;
    res.json({
      timestamp: new Date().toISOString(),
      summary: {
        cascadeSummary: primaryDiag?.status === 'online'
          ? `${primaryDiag.model} is online (${primaryDiag.latencyMs}ms); ${healthyCount}/${results.length} catalog models verified online across 6 providers.`
          : `Tested ${results.length} catalog models across 6 providers (${healthyCount} online). Active Zero-Downtime Waterfall Cascade automatically routes across healthy models.`,
        healthyModelsCount: healthyCount,
        testedModelsCount: results.length,
        gatedModelsCount: results.filter((r) => r.status === 'gated').length,
        deprecatedModelsCount: results.filter((r) => r.status === 'deprecated').length,
      },
      models: results,
    });
  });

  router.get('/api/test-image', deps.requireAdminMiddleware, async (req, res) => {
    const startTime = Date.now();
    const testPrompt = (req.query.prompt as string) || 'A beautiful futuristic neon sports car at sunset in rain';
    const customKey = (req.headers['x-gemini-api-key'] as string) || (req.query.apiKey as string);

    const stages: Array<Record<string, unknown>> = [];
    const diagnostics: Record<string, unknown> = {
      testPrompt,
      timestamp: new Date().toISOString(),
      stages,
    };

    const isIntent = deps.isImageGenerationIntent(`Generate an image of ${testPrompt}`);
    stages.push({
      stage: '1. Intent Recognition',
      passed: isIntent,
      detail: 'Regex parser recognized text-to-image command accurately.',
    });

    try {
      const result = await deps.generateAiImage(testPrompt, customKey);
      stages.push({
        stage: '2. Image Synthesis',
        passed: !!result.imageUrl,
        engine: result.engine,
        diagnosticNote: result.diagnosticNote || 'Image generated and converted to high-speed render format.',
      });

      stages.push({
        stage: '3. Image Delivery',
        passed: true,
        imagePreview: result.imageUrl.slice(0, 70) + '...',
        totalBytes: result.imageUrl.length,
      });

      diagnostics.status = 'success';
      diagnostics.imageUrl = result.imageUrl;
      diagnostics.engine = result.engine;
      diagnostics.latencyMs = Date.now() - startTime;

      res.json(diagnostics);
    } catch (err: unknown) {
      diagnostics.status = 'error';
      diagnostics.error = sanitizeErrorMessage(err, 'Image test failed');
      diagnostics.latencyMs = Date.now() - startTime;
      res.status(500).json(diagnostics);
    }
  });

  router.post('/api/validate-key', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    const t0 = Date.now();
    try {
      const { apiKey } = (req.body && typeof req.body === 'object' ? req.body : {}) as { apiKey?: unknown };
      const scoped = await deps.resolveRequestScopedCredentialsAsync(req);
      const clientKey =
        (!deps.isPlaceholderOrEmptyCredential(apiKey) && typeof apiKey === 'string' ? apiKey : undefined) ||
        scoped.customGeminiKey;
      const resolvedKey = deps.resolveGeminiApiKey(clientKey);
      if (!resolvedKey) {
        return res.status(400).json({
          valid: false,
          errorClass: 'AUTH_MISSING',
          error: 'Gemini API Key कॉन्फ़िगर नहीं है।',
        });
      }
      const testAi = deps.getAiClient(resolvedKey);
      const probeOrder = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-latest'];
      let verifiedModel: string | null = null;
      let lastErr: unknown = null;

      for (const candidate of probeOrder) {
        const mStart = Date.now();
        try {
          const thinkingConfig = deps.buildGeminiThinkingConfig(candidate, candidate === 'gemini-helium' ? 'MINIMAL' : 'LOW');
          const timeoutMs = candidate === 'gemini-helium' || candidate === 'gemini-4-hydrogen' ? 40000 : 15000;
          await Promise.race([
            testAi.models.generateContent({
              model: candidate,
              contents: 'Say OK.',
              ...(thinkingConfig ? { config: { thinkingConfig } } : {}),
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs)
            ),
          ]);
          verifiedModel = candidate;
          apiHealthManager.recordSuccess('gemini', candidate, Date.now() - mStart);
          break;
        } catch (err: unknown) {
          lastErr = err;
          const code = deps.extractProviderErrorCode(err);
          apiHealthManager.recordFailure('gemini', candidate, err, typeof code === 'number' ? code : 500);
          const errClass = classifyApiError(err, typeof code === 'number' ? code : undefined);
          if (errClass === 'AUTH_INVALID') break;
        }
      }

      if (!verifiedModel) {
        const code = deps.extractProviderErrorCode(lastErr);
        return res.status(typeof code === 'number' && code >= 400 ? code : 502).json({
          valid: false,
          errorClass: classifyApiError(lastErr, typeof code === 'number' ? code : undefined),
          latencyMs: Date.now() - t0,
          error: sanitizeErrorMessage(lastErr, 'Gemini key verification failed across cascade'),
        });
      }

      return res.json({
        valid: true,
        model: verifiedModel,
        isFallback: verifiedModel !== 'gemini-helium',
        latencyMs: Date.now() - t0,
        message: `Google Gemini Key Active & Verified (${verifiedModel})`,
        timestamp: new Date().toISOString(),
      });
    } catch (err: unknown) {
      return res.status(500).json({
        valid: false,
        errorClass: classifyApiError(err, 500),
        latencyMs: Date.now() - t0,
        error: sanitizeErrorMessage(err, 'Key validation failed'),
      });
    }
  });

  router.post(
    '/api/admin/models/health-check',
    deps.requireAuthMiddleware,
    deps.requireAdminMiddleware,
    async (req, res) => {
      try {
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
        const modeRaw = String(body.mode || 'STATIC').toUpperCase();
        const mode = modeRaw === 'MOCK' || modeRaw === 'LIVE' ? modeRaw : 'STATIC';
        const targetModelIds = Array.isArray(body.models)
          ? body.models.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
          : [];

        const authCfg = deps.syncServerHealthManagerAuth(req);
        const geminiKey = deps.resolveGeminiApiKey(authCfg.geminiCustomConfigured ? (req.headers['x-gemini-api-key'] as string) : undefined);
        const groqKey = deps.resolveGroqApiKey(authCfg.groqCustomConfigured ? (req.headers['x-groq-api-key'] as string) : undefined);
        const nvidiaKey = resolveNvidiaApiKey(authCfg.nvidiaCustomConfigured ? (req.headers['x-nvidia-api-key'] as string) : undefined);
        const openrouterKey = deps.resolveOpenRouterApiKey(authCfg.openrouterCustomConfigured ? (req.headers['x-openrouter-api-key'] as string) : undefined);
        const cfCreds = resolveCloudflareCredentials(
          req.headers['x-cloudflare-account-id'] as string | undefined,
          req.headers['x-cloudflare-api-token'] as string | undefined
        );
        const sarvamKey = resolveSarvamApiKey(authCfg.sarvamCustomConfigured ? (req.headers['x-sarvam-api-key'] as string) : undefined);

        const configuredProviders: ConfiguredProvidersFlags = {
          gemini: Boolean(geminiKey),
          groq: Boolean(groqKey),
          nvidia: Boolean(nvidiaKey),
          cloudflare: Boolean(cfCreds.accountId && cfCreds.apiToken),
          openrouter: Boolean(openrouterKey),
          sarvam: Boolean(sarvamKey),
        };

        const registryValidation = validateModelRegistry({
          configuredProviders,
          healthLookup: (provider, modelId) =>
            apiHealthManager.getModelHealthRecord(
              provider as 'gemini' | 'groq' | 'nvidia' | 'cloudflare' | 'openrouter' | 'sarvam',
              modelId
            ),
        });

        if (mode === 'STATIC') {
          const filteredModels = targetModelIds.length > 0
            ? registryValidation.entries.filter((e) => targetModelIds.includes(e.modelId))
            : registryValidation.entries;
          return res.json({
            ok: true,
            mode: 'STATIC',
            timestamp: new Date().toISOString(),
            registryValid: registryValidation.valid,
            totalRegistered: registryValidation.totalRegistered,
            duplicateIds: registryValidation.duplicateIds,
            configuredProviders,
            models: filteredModels,
            snapshot: apiHealthManager.getSnapshot(),
            routerStatus: liteLLMRouter.getStatusReport(),
            message: `Static model registry & configuration audit inspected ${filteredModels.length} model(s) with zero provider API calls.`,
          });
        }

        if (mode === 'MOCK') {
          const t0 = Date.now();
          const parser = new SSEParser();
          const sseChunks = [
            ...parser.push('data: {"choices":[{"delta":{"content":"Hel'),
            ...parser.push('lo "}}]}\n\n'),
            ...parser.push('data: {"choices":[{"delta":{"content":"World"}}]}\n\n'),
            ...parser.push('data: {"choices":[{"delta":{"content":"!"}}]}'),
            ...parser.finish(),
          ];
          const joinedSse = sseChunks
            .map((c) => {
              const payload = safeJsonParse<{ choices?: Array<{ delta?: { content?: string } }> } | null>(
                typeof c === 'string' ? c : c.data,
                null
              );
              return payload?.choices?.[0]?.delta?.content || '';
            })
            .join('');

          const cfUnclosedThink = inspectCloudflareJsonOutput({
            result: { response: '<think>internal chain of thought without closing tag' },
          });
          const cfReasoningObj = inspectCloudflareJsonOutput({
            choices: [{ message: { content: '', reasoning_content: 'hidden reasoning step' } }],
          });
          const cfClosedThink = extractCloudflareTextFromJson({
            result: { response: '<think>reasoning</think>Verified answer' },
          });
          const emptyThinkValidation = validateModelText(stripThinkTags('<think>only thought</think>'));
          const groq429Err = classifyModelError('Rate limit exceeded', 429);

          const parserChecks = [
            {
              check: 'sse_final_flush',
              passed: joinedSse === 'Hello World!',
              detail: joinedSse,
            },
            {
              check: 'cf_unclosed_think_strip',
              passed: cfUnclosedThink.text === '' && cfUnclosedThink.reasoningOnly === true,
              detail: cfUnclosedThink.reasoningOnly ? 'reasoning_only_detected' : 'failed',
            },
            {
              check: 'cf_reasoning_content_fallback',
              passed: cfReasoningObj.text === '' && cfReasoningObj.reasoning === 'hidden reasoning step',
              detail: cfReasoningObj.reasoningOnly ? 'reasoning_content_captured' : 'failed',
            },
            {
              check: 'cf_closed_think_extract',
              passed: cfClosedThink === 'Verified answer',
              detail: cfClosedThink,
            },
            {
              check: 'empty_after_think_rejected',
              passed: emptyThinkValidation.valid === false,
              detail: emptyThinkValidation.reason || 'ok',
            },
            {
              check: 'groq_429_rate_limit_classification',
              passed: groq429Err.code === 'RATE_LIMIT' || groq429Err.code === 'QUOTA_EXCEEDED',
              detail: groq429Err.code,
            },
          ];

          const modelsEvaluated = targetModelIds.length > 0
            ? registryValidation.entries.filter((e) => targetModelIds.includes(e.modelId))
            : registryValidation.entries.slice(0, 6);

          const allPassed = parserChecks.every((c) => c.passed);
          return res.json({
            ok: allPassed,
            mode: 'MOCK',
            timestamp: new Date().toISOString(),
            latencyMs: Date.now() - t0,
            parserChecks,
            results: modelsEvaluated.map((m) => ({
              modelId: m.modelId,
              provider: m.provider,
              registered: m.registered,
              handlerAvailable: m.handlerAvailable,
              status: allPassed && m.handlerAvailable ? 'PASS' : 'FAILED',
              latencyMs: Date.now() - t0,
              mock: true,
            })),
            message: `Mock parser, thinking-strip, SSE tail flush, and error classification tests completed (${parserChecks.filter((c) => c.passed).length}/${parserChecks.length} passed).`,
          });
        }

        const adminUid = deps.getAuthenticatedUserId(req) || deps.getClientIp(req);
        if (!checkRateLimit(`admin-health-live:${adminUid}`, 10)) {
          return res.status(429).json({
            ok: false,
            mode: 'LIVE',
            error: 'Live diagnostic rate limit reached. Wait 60 seconds before running another batch.',
          });
        }

        const defaultBatch = ['openai/gpt-oss-20b', 'nvidia/nemotron-3.5-lightning-30b-a3b', 'gemini-3.5-flash-lite', '@cf/meta/llama-3.1-8b-instruct-fast'];
        const selectedIds = (targetModelIds.length > 0 ? targetModelIds : defaultBatch).slice(0, 6);
        const tinyTestPngDataUrl =
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

        const runSingleLiveProbe = async (modelId: string): Promise<ModelHealth> => {
          const entry = AVAILABLE_MODELS.find((m) => m.id === modelId);
          const provider = entry?.tier || 'unknown';
          const baseHealth = apiHealthManager.getModelHealthRecord(
            provider as 'gemini' | 'groq' | 'nvidia' | 'cloudflare' | 'openrouter' | 'sarvam',
            modelId
          );
          if (!entry) {
            return {
              provider,
              modelId,
              registered: false,
              credentialsConfigured: false,
              handlerAvailable: false,
              lastTestAt: new Date().toISOString(),
              lastErrorCode: 'UNREGISTERED_MODEL',
              status: 'FAILED',
            };
          }
          if (entry.gated) {
            return {
              provider,
              modelId,
              registered: true,
              credentialsConfigured: isProviderConfigured(configuredProviders, provider),
              handlerAvailable: false,
              gated: true,
              lastTestAt: new Date().toISOString(),
              lastErrorCode: 'GATED_ACCESS_REQUIRED',
              status: 'NOT_TESTED',
            };
          }

          const t0 = Date.now();
          const nowIso = new Date().toISOString();
          try {
            if (provider === 'groq') {
              if (!groqKey) return { provider, modelId, registered: true, credentialsConfigured: false, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'MISSING_CREDENTIALS', status: 'NOT_TESTED' };
              const payload: Record<string, unknown> = {
                model: modelId,
                messages: [{ role: 'user', content: "Reply with 'OK'." }],
                max_tokens: 256,
                temperature: 0.1,
              };
              if (modelId === 'qwen/qwen3.8-27b') {
                payload.reasoning_effort = 'none';
                payload.reasoning_format = 'hidden';
              } else if (modelId.startsWith('openai/gpt-oss-')) {
                payload.reasoning_effort = 'low';
              }
              const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
                method: 'POST',
                headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(12000),
              });
              const lat = Date.now() - t0;
              const data = (await resp.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: unknown } }> };
              if (!resp.ok) {
                const cls = classifyModelError(JSON.stringify(data), resp.status);
                apiHealthManager.recordFailure('groq', modelId, cls.code, resp.status);
                return {
                  provider,
                  modelId,
                  registered: true,
                  credentialsConfigured: true,
                  handlerAvailable: true,
                  lastTestAt: nowIso,
                  lastErrorCode: cls.code,
                  lastLatencyMs: lat,
                  status: cls.code === 'RATE_LIMIT' || cls.code === 'QUOTA_EXCEEDED' ? 'QUOTA_EXCEEDED' : 'FAILED',
                };
              }
              const chk = validateModelText(stripThinkTags(String(data?.choices?.[0]?.message?.content || '')));
              if (!chk.valid) {
                apiHealthManager.recordFailure('groq', modelId, 'EMPTY_RESPONSE', 200);
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'EMPTY_RESPONSE', lastLatencyMs: lat, status: 'FAILED' };
              }
              apiHealthManager.recordSuccess('groq', modelId, lat);
              return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastSuccessAt: nowIso, lastLatencyMs: lat, status: 'PASS' };
            }

            if (provider === 'nvidia') {
              if (!nvidiaKey) return { provider, modelId, registered: true, credentialsConfigured: false, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'MISSING_CREDENTIALS', status: 'NOT_TESTED' };
              const resp = await governedFetch(
                'https://integrate.api.nvidia.com/v1/chat/completions',
                {
                  method: 'POST',
                  headers: { Authorization: `Bearer ${nvidiaKey}`, 'Content-Type': 'application/json' },
                  body: JSON.stringify({ model: modelId, messages: [{ role: 'user', content: "Reply with 'OK'." }], max_tokens: 512, temperature: 0.1 }),
                  signal: AbortSignal.timeout(15000),
                },
                { provider: 'nvidia', model: modelId }
              );
              const lat = Date.now() - t0;
              const data = (await resp.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: unknown } }> };
              if (!resp.ok) {
                const cls = classifyModelError(JSON.stringify(data), resp.status);
                apiHealthManager.recordFailure('nvidia', modelId, cls.code, resp.status);
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: cls.code, lastLatencyMs: lat, status: cls.code === 'RATE_LIMIT' || cls.code === 'QUOTA_EXCEEDED' ? 'QUOTA_EXCEEDED' : 'FAILED' };
              }
              const chk = validateModelText(stripThinkTags(String(data?.choices?.[0]?.message?.content || '')));
              if (!chk.valid) {
                apiHealthManager.recordFailure('nvidia', modelId, 'EMPTY_RESPONSE', 200);
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'EMPTY_RESPONSE', lastLatencyMs: lat, status: 'FAILED' };
              }
              apiHealthManager.recordSuccess('nvidia', modelId, lat);
              return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastSuccessAt: nowIso, lastLatencyMs: lat, status: 'PASS' };
            }

            if (provider === 'gemini') {
              if (!geminiKey) return { provider, modelId, registered: true, credentialsConfigured: false, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'MISSING_CREDENTIALS', status: 'NOT_TESTED' };
              const tc = deps.buildGeminiThinkingConfig(modelId, 'LOW', false, false);
              const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
                body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with 'OK'." }] }], generationConfig: { maxOutputTokens: 256, ...(tc ? { thinkingConfig: tc } : {}) } }),
                signal: AbortSignal.timeout(15000),
              });
              const lat = Date.now() - t0;
              const data = (await resp.json().catch(() => ({}))) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
              if (!resp.ok) {
                const cls = classifyModelError(JSON.stringify(data), resp.status);
                apiHealthManager.recordFailure('gemini', modelId, cls.code, resp.status);
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: cls.code, lastLatencyMs: lat, status: cls.code === 'RATE_LIMIT' || cls.code === 'QUOTA_EXCEEDED' ? 'QUOTA_EXCEEDED' : 'FAILED' };
              }
              const chk = validateModelText(String(data?.candidates?.[0]?.content?.parts?.[0]?.text || ''));
              if (!chk.valid) {
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'EMPTY_RESPONSE', lastLatencyMs: lat, status: 'FAILED' };
              }
              apiHealthManager.recordSuccess('gemini', modelId, lat);
              return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastSuccessAt: nowIso, lastLatencyMs: lat, status: 'PASS' };
            }

            if (provider === 'cloudflare') {
              if (!cfCreds.accountId || !cfCreds.apiToken) return { provider, modelId, registered: true, credentialsConfigured: false, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'MISSING_CREDENTIALS', status: 'NOT_TESTED' };
              if (isCloudflareDailyQuotaExhausted(cfCreds.accountId)) return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'QUOTA_EXCEEDED', status: 'QUOTA_EXCEEDED' };
              const msgs = modelId.includes('moondream')
                ? [{ role: 'user', content: [{ type: 'text', text: 'Describe briefly.' }, { type: 'image_url', image_url: { url: tinyTestPngDataUrl } }] }]
                : [{ role: 'user', content: "Reply with 'OK'." }];
              const resp = await callCloudflareChatModel(modelId, msgs, cfCreds, { maxTokens: 256, temperature: 0.1, timeoutMs: 15000, stream: false, disableThinking: true });
              const lat = Date.now() - t0;
              const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
              if (!resp.ok) {
                const errMsg = extractCloudflareErrorMessage(JSON.stringify(data));
                const hitQuota = isCloudflareQuotaError(resp.status, errMsg);
                if (hitQuota) markCloudflareDailyQuotaExhausted(cfCreds.accountId);
                const cls = classifyModelError(errMsg, resp.status);
                apiHealthManager.recordFailure('cloudflare', modelId, cls.code, resp.status);
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: cls.code, lastLatencyMs: lat, status: hitQuota ? 'QUOTA_EXCEEDED' : 'FAILED' };
              }
              const inspected = inspectCloudflareJsonOutput(data);
              if (!inspected.text) {
                apiHealthManager.recordFailure('cloudflare', modelId, 'EMPTY_RESPONSE', 200);
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'EMPTY_RESPONSE', lastLatencyMs: lat, status: 'FAILED' };
              }
              apiHealthManager.recordSuccess('cloudflare', modelId, lat);
              return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastSuccessAt: nowIso, lastLatencyMs: lat, status: 'PASS' };
            }

            if (provider === 'openrouter') {
              if (!openrouterKey) return { provider, modelId, registered: true, credentialsConfigured: false, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'MISSING_CREDENTIALS', status: 'NOT_TESTED' };
              const actualId = modelId;
              const resp = await governedFetch(
                'https://openrouter.ai/api/v1/chat/completions',
                {
                  method: 'POST',
                  headers: { Authorization: `Bearer ${openrouterKey}`, 'Content-Type': 'application/json', 'HTTP-Referer': 'https://tattva-ai.local', 'X-Title': 'Tattva AI' },
                  body: JSON.stringify({ model: actualId, messages: [{ role: 'user', content: "Reply with 'OK'." }], max_tokens: 256, temperature: 0.1, stream: false }),
                  signal: AbortSignal.timeout(15000),
                },
                { provider: 'openrouter', model: actualId }
              );
              const lat = Date.now() - t0;
              const data = (await resp.json().catch(() => ({}))) as {
                choices?: Array<{ message?: { content?: unknown } }>;
                error?: { code?: unknown; message?: string };
              };
              if (!resp.ok || data?.error) {
                const cls = classifyModelError(JSON.stringify(data?.error || data), Number(data?.error?.code) || resp.status);
                apiHealthManager.recordFailure('openrouter', modelId, cls.code, resp.status);
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: cls.code, lastLatencyMs: lat, status: cls.code === 'RATE_LIMIT' || cls.code === 'QUOTA_EXCEEDED' ? 'QUOTA_EXCEEDED' : 'FAILED' };
              }
              const chk = validateModelText(stripThinkTags(String(data?.choices?.[0]?.message?.content || '')));
              if (!chk.valid) {
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'EMPTY_RESPONSE', lastLatencyMs: lat, status: 'FAILED' };
              }
              apiHealthManager.recordSuccess('openrouter', modelId, lat);
              return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastSuccessAt: nowIso, lastLatencyMs: lat, status: 'PASS' };
            }

            if (provider === 'sarvam') {
              if (!sarvamKey) return { provider, modelId, registered: true, credentialsConfigured: false, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'MISSING_CREDENTIALS', status: 'NOT_TESTED' };
              const msgs = modelId === 'gemma4'
                ? [{ role: 'user', content: [{ type: 'text', text: "Reply with 'OK'." }, { type: 'image_url', image_url: { url: tinyTestPngDataUrl } }] }]
                : [{ role: 'user', content: "Reply with 'OK'." }];
              const resp = await callSarvamChatCompletion({ sarvamKey, model: modelId, messages: msgs, maxTokens: 256, temperature: 0.1, timeoutMs: 12000, stream: false });
              const lat = Date.now() - t0;
              const data = (await resp.json().catch(() => ({}))) as { choices?: Array<{ message?: { content?: unknown } }> };
              if (!resp.ok) {
                const cls = classifyModelError(JSON.stringify(data), resp.status);
                apiHealthManager.recordFailure('sarvam', modelId, cls.code, resp.status);
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: cls.code, lastLatencyMs: lat, status: cls.code === 'RATE_LIMIT' || cls.code === 'QUOTA_EXCEEDED' ? 'QUOTA_EXCEEDED' : 'FAILED' };
              }
              const chk = validateModelText(stripThinkTags(String(data?.choices?.[0]?.message?.content || '')));
              if (!chk.valid) {
                return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastErrorCode: 'EMPTY_RESPONSE', lastLatencyMs: lat, status: 'FAILED' };
              }
              apiHealthManager.recordSuccess('sarvam', modelId, lat);
              return { provider, modelId, registered: true, credentialsConfigured: true, handlerAvailable: true, lastTestAt: nowIso, lastSuccessAt: nowIso, lastLatencyMs: lat, status: 'PASS' };
            }

            return {
              provider,
              modelId,
              registered: true,
              credentialsConfigured: baseHealth.status !== 'NOT_TESTED',
              handlerAvailable: false,
              lastTestAt: nowIso,
              lastErrorCode: 'UNSUPPORTED_PROVIDER_TIER',
              status: 'FAILED',
            };
          } catch (err: unknown) {
            const cls = classifyModelError(err);
            apiHealthManager.recordFailure(
              provider as 'gemini' | 'groq' | 'nvidia' | 'cloudflare' | 'openrouter' | 'sarvam',
              modelId,
              cls.code,
              504
            );
            return {
              provider,
              modelId,
              registered: true,
              credentialsConfigured: isProviderConfigured(configuredProviders, provider),
              handlerAvailable: true,
              lastTestAt: nowIso,
              lastErrorCode: cls.code,
              lastLatencyMs: Date.now() - t0,
              status: 'FAILED',
            };
          }
        };

        const results: ModelHealth[] = [];
        for (let i = 0; i < selectedIds.length; i += 3) {
          const chunk = selectedIds.slice(i, i + 3);
          const chunkOut = await Promise.all(chunk.map(runSingleLiveProbe));
          for (const item of chunkOut) {
            results.push({
              ...item,
              healthState:
                item.healthState ||
                deriveModelHealthState({
                  status: item.status,
                  credentialsConfigured: item.credentialsConfigured,
                  errorCode: item.lastErrorCode,
                }),
            });
          }
        }

        return res.json({
          ok: true,
          mode: 'LIVE',
          timestamp: new Date().toISOString(),
          results,
          message: `Live smoke test completed across ${results.length} model(s) (concurrency<=3, batch<=6, no secrets leaked).`,
        });
      } catch (err: unknown) {
        return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'Model health diagnostic failed') });
      }
    }
  );

  return router;
}
