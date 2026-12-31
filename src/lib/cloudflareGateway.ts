/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Cloudflare Workers AI Gateway (10,000 Neurons/Day Free-Tier Cascades)
 * Endpoint: https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${modelId}
 */

import { resolveFluxDimensions } from './nvidiaGateway.ts';
import { governedFetch, isPayloadClassStatus } from './upstreamGovernor.ts';
import {
  isModelCapabilityUnsupportedSync,
  markModelCapabilityUnsupported,
} from './providerCapabilities.ts';
import { stripReasoningTags } from './modelResponseValidator.ts';
import {
  isAbortOrTimeoutError,
  parseLlamaGuard3Verdict,
  type GuardRunnerOutcome,
} from '../server/safety/twoStageSafetyShield.ts';

export interface CloudflareCredentials {
  accountId: string;
  apiToken: string;
  source: 'custom' | 'env' | 'none';
}

export function isValidCloudflareAccountId(accountId: string): boolean {
  return /^[a-zA-Z0-9_-]{8,64}$/.test((accountId || '').trim());
}

function cleanCloudflareCredPart(val?: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || trimmed.includes('•') || /\*{3,}/.test(trimmed)) return '';
  const lower = trimmed.toLowerCase();
  if (
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'none' ||
    trimmed.startsWith('[REDACTED') ||
    lower.includes('placeholder') ||
    lower.includes('changeme') ||
    lower.includes('your_') ||
    lower.endsWith('_here') ||
    /^<[^>]+>$/.test(trimmed)
  ) {
    return '';
  }
  return trimmed;
}

export function resolveCloudflareCredentials(
  customAccountId?: string,
  customApiToken?: string
): CloudflareCredentials {
  const cleanCustomAcct = cleanCloudflareCredPart(customAccountId);
  const cleanCustomTok = cleanCloudflareCredPart(customApiToken);
  const envAcct = cleanCloudflareCredPart(process.env.CLOUDFLARE_ACCOUNT_ID || '');
  const envTok = cleanCloudflareCredPart(process.env.CLOUDFLARE_API_TOKEN || '');

  const accountId = cleanCustomAcct || envAcct;
  const apiToken = cleanCustomTok || envTok;
  const isCustom = Boolean(
    (cleanCustomAcct && accountId === cleanCustomAcct) ||
    (cleanCustomTok && apiToken === cleanCustomTok)
  );
  const isEnv = Boolean(!isCustom && envAcct && envTok);

  if (!isValidCloudflareAccountId(accountId) || apiToken.length < 10) {
    return { accountId: '', apiToken: '', source: 'none' };
  }

  return {
    accountId,
    apiToken,
    source: isCustom ? 'custom' : isEnv ? 'env' : 'none',
  };
}

export function buildCloudflareAiUrl(accountId: string, modelId: string): string {
  if (!isValidCloudflareAccountId(accountId)) {
    throw new Error('Invalid Cloudflare Account ID format');
  }
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${modelId}`;
}

export function buildCloudflareOpenAiChatUrl(accountId: string): string {
  if (!isValidCloudflareAccountId(accountId)) {
    throw new Error('Invalid Cloudflare Account ID format');
  }
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/chat/completions`;
}

export function extractCloudflareErrorMessage(rawBody: string): string {
  const trimmed = (rawBody || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as {
      errors?: Array<{ message?: unknown }>;
      error?: string | { message?: unknown };
      message?: unknown;
    };
    const errMsg = typeof parsed?.error === 'string' ? parsed.error : parsed?.error?.message;
    const cfMsg = parsed?.errors?.[0]?.message || errMsg || parsed?.message || '';
    if (cfMsg) return String(cfMsg).replace(/\s+/g, ' ').trim().slice(0, 160);
  } catch {
    // non-JSON response body
  }
  return trimmed.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
}

export function isCloudflareQuotaError(status: number, errText: string = ''): boolean {
  if (status !== 429) return false;
  return /10,000 neurons|daily free allocation|used up your daily|neurons.*quota|upgrade to cloudflare/i.test(errText);
}

export function isCloudflareNonRecoverableError(status: number, errText: string = ''): boolean {
  if (status === 401 || status === 403 || status === 404 || status === 429 || status >= 500) {
    return true;
  }
  const msg = String(errText || '');
  return /\b(?:5007|5035|4006)\b|no such model|paid plan|upgrade your plan|worker exceeded|not enabled for|model not found|degraded function|cannot be invoked/i.test(msg);
}

const cloudflareQuotaExhaustedUntil = new Map<string, number>();

function getNextUtcMidnightTimestamp(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 1, 0);
}

export function isCloudflareDailyQuotaExhausted(accountId: string): boolean {
  const key = (accountId || '').trim();
  if (!key) return false;
  const until = cloudflareQuotaExhaustedUntil.get(key);
  if (!until) return false;
  if (Date.now() >= until) {
    cloudflareQuotaExhaustedUntil.delete(key);
    return false;
  }
  return true;
}

export function markCloudflareDailyQuotaExhausted(accountId: string, cooldownMs?: number): void {
  const key = (accountId || '').trim();
  if (!key) return;
  const nextMidnight = getNextUtcMidnightTimestamp();
  const capped = cooldownMs
    ? Date.now() + cooldownMs
    : Math.min(nextMidnight, Date.now() + 6 * 60 * 60 * 1000);
  cloudflareQuotaExhaustedUntil.set(key, capped);
}

export function clearCloudflareQuotaCooldown(accountId?: string): void {
  if (accountId) {
    cloudflareQuotaExhaustedUntil.delete(accountId.trim());
  } else {
    cloudflareQuotaExhaustedUntil.clear();
  }
}

export const CLOUDFLARE_IMAGE_EDIT_MODELS = [
  {
    id: '@cf/black-forest-labs/flux-2-klein-9b',
    name: 'Cloudflare FLUX.2 Klein 9B (Multi-Ref Edit)',
    transport: 'multipart-flux2' as const,
    timeoutMs: 28000,
  },
  {
    id: '@cf/black-forest-labs/flux-2-klein-4b',
    name: 'Cloudflare FLUX.2 Klein 4B (Fast Edit)',
    transport: 'multipart-flux2' as const,
    timeoutMs: 22000,
  },
  {
    id: '@cf/black-forest-labs/flux-2-dev',
    name: 'Cloudflare FLUX.2 Dev (High-Detail Edit)',
    transport: 'multipart-flux2' as const,
    timeoutMs: 32000,
  },
] as const;

export const CLOUDFLARE_TEXT_TO_IMAGE_MODELS = [
  {
    id: '@cf/black-forest-labs/flux-2-klein-9b',
    name: 'Cloudflare FLUX.2 Klein 9B',
    transport: 'multipart' as const,
    timeoutMs: 24000,
    buildPayload: (prompt: string, aspectRatio: string) => {
      const dims = resolveFluxDimensions(aspectRatio);
      return { prompt, width: dims.width, height: dims.height };
    },
  },
  {
    id: '@cf/leonardo/lucid-origin',
    name: 'Cloudflare Leonardo Lucid Origin',
    transport: 'json' as const,
    timeoutMs: 24000,
    buildPayload: (prompt: string, aspectRatio: string) => {
      const dims = resolveFluxDimensions(aspectRatio);
      return { prompt, width: dims.width, height: dims.height, num_steps: 24, guidance: 4.5 };
    },
  },
  {
    id: '@cf/black-forest-labs/flux-2-klein-4b',
    name: 'Cloudflare FLUX.2 Klein 4B',
    transport: 'multipart' as const,
    timeoutMs: 22000,
    buildPayload: (prompt: string, aspectRatio: string) => {
      const dims = resolveFluxDimensions(aspectRatio);
      return { prompt, width: dims.width, height: dims.height };
    },
  },
  {
    id: '@cf/leonardo/phoenix-1.0',
    name: 'Cloudflare Leonardo Phoenix 1.0',
    transport: 'json' as const,
    timeoutMs: 24000,
    buildPayload: (prompt: string, aspectRatio: string) => {
      const dims = resolveFluxDimensions(aspectRatio);
      return { prompt, width: dims.width, height: dims.height, num_steps: 25, guidance: 3.5 };
    },
  },
  {
    id: '@cf/black-forest-labs/flux-1-schnell',
    name: 'Cloudflare FLUX.1 Schnell',
    transport: 'json' as const,
    timeoutMs: 20000,
    buildPayload: (prompt: string, _aspectRatio: string) => {
      // @cf/black-forest-labs/flux-1-schnell rejects width/height properties (HTTP 400 Bad input)
      return { prompt, steps: 4 };
    },
  },
] as const;

export const CLOUDFLARE_CHAT_MODELS = [
  '@cf/zai-org/glm-4.7-flash',
  '@cf/qwen/qwen2.5-coder-32b-instruct',
  '@cf/qwen/qwen3.8-27b',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/openai/gpt-oss-120b',
  '@cf/openai/gpt-oss-20b',
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
  '@cf/ibm-granite/granite-4.0-h-micro',
  '@cf/aisingapore/gemma-sea-lion-v4-27b-it',
  '@cf/mistralai/mistral-small-3.1-24b-instruct',
] as const;

export const CLOUDFLARE_VISION_MODELS = [
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/meta/llama-3.2-11b-vision-instruct',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/moondream/moondream3.1-9B-A2B',
  '@cf/mistralai/mistral-small-3.1-24b-instruct',
  '@cf/qwen/qwen3.8-27b',
] as const;

export const CLOUDFLARE_AUTO_VISION_MODELS = [...CLOUDFLARE_VISION_MODELS];

export const CLOUDFLARE_EMBEDDING_MODELS = [
  '@cf/google/embeddinggemma-2',
  '@cf/baai/bge-m3',
  '@cf/baai/bge-large-en-v1.5',
  '@cf/qwen/qwen3-embedding-0.6b',
  '@cf/google/embeddinggemma-300m',
] as const;

export const CLOUDFLARE_RERANKER_MODELS = [
  '@cf/baai/bge-reranker-base',
] as const;

export const CLOUDFLARE_STT_MODELS = [
  '@cf/openai/whisper-large-v3-turbo',
  '@cf/openai/whisper',
  '@cf/deepgram/nova-3',
] as const;

export const CLOUDFLARE_TTS_MODELS = [
  '@cf/deepgram/aura-2-en',
  '@cf/deepgram/aura-2-es',
  '@cf/deepgram/aura-1',
] as const;

export const CLOUDFLARE_SECURITY_MODELS = [
  '@cf/meta/llama-guard-3-8b',
] as const;

export function buildStrictCloudflareEditPrompt(userEditRequest: string): string {
  return (userEditRequest || '').trim();
}

export function resolveAspectPreservedFluxDimensions(
  sourceWidth?: number,
  sourceHeight?: number,
  maxDim: number = 1024
): { width: number; height: number } | null {
  if (!sourceWidth || !sourceHeight || sourceWidth <= 0 || sourceHeight <= 0) {
    return null;
  }
  const scale = maxDim / Math.max(sourceWidth, sourceHeight);
  const targetMax = Math.max(sourceWidth, sourceHeight) > maxDim ? scale : 1;
  const rawW = sourceWidth * targetMax;
  const rawH = sourceHeight * targetMax;
  const width = Math.max(256, Math.min(maxDim, Math.round(rawW / 8) * 8));
  const height = Math.max(256, Math.min(maxDim, Math.round(rawH / 8) * 8));
  return { width, height };
}

async function parseCloudflareImageResponse(res: Response): Promise<string | null> {
  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  if (ctype.startsWith('image/')) {
    const arr = await res.arrayBuffer();
    if (arr.byteLength > 200) {
      const mime = ctype.split(';')[0].trim() || 'image/png';
      return `data:${mime};base64,${Buffer.from(arr).toString('base64')}`;
    }
    return null;
  }

  const rawText = await res.text().catch(() => '');
  if (!rawText) return null;
  try {
    const data = JSON.parse(rawText) as {
      result?: { image?: unknown; data?: Array<{ b64_json?: unknown }> };
      image?: unknown;
    };
    const b64 = data?.result?.image || data?.image || data?.result?.data?.[0]?.b64_json;
    if (typeof b64 === 'string' && b64.length > 200) {
      if (b64.startsWith('data:image/')) return b64;
      const mime = b64.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
      return `data:${mime};base64,${b64}`;
    }
  } catch {
    // non-json response
  }
  return null;
}

export async function generateCloudflareImage(
  prompt: string,
  creds: CloudflareCredentials,
  aspectRatio: string = '1:1'
): Promise<{
  imageUrl?: string;
  engine?: string;
  modelId?: string;
  error?: string;
}> {
  if (!creds.accountId || !creds.apiToken) {
    return { error: 'Cloudflare Workers AI credentials not configured' };
  }
  if (isCloudflareDailyQuotaExhausted(creds.accountId)) {
    return { error: 'Cloudflare daily free 10,000 neurons quota exhausted (cooldown until 00:00 UTC)' };
  }

  const finalPrompt = (prompt || '').trim();
  const errors: string[] = [];

  for (const cfModel of CLOUDFLARE_TEXT_TO_IMAGE_MODELS) {
    try {
      const url = buildCloudflareAiUrl(creds.accountId, cfModel.id);
      const payload: Record<string, unknown> = cfModel.buildPayload(finalPrompt, aspectRatio);
      let fetchInit: RequestInit;

      if (cfModel.transport === 'multipart') {
        const fd = new FormData();
        fd.append('prompt', String(payload.prompt));
        if (payload.width) fd.append('width', String(payload.width));
        if (payload.height) fd.append('height', String(payload.height));
        fetchInit = {
          method: 'POST',
          headers: { Authorization: `Bearer ${creds.apiToken}` },
          body: fd,
          signal: AbortSignal.timeout(cfModel.timeoutMs),
        };
      } else {
        fetchInit = {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${creds.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(cfModel.timeoutMs),
        };
      }

      let res = await fetch(url, fetchInit);
      if (res.status === 400) {
        const firstErrBody = await res.text().catch(() => '');
        if (/Additional or unevaluated properties|Bad input|schema/i.test(firstErrBody)) {
          // Retry once with minimal prompt-only payload in case optional fields are rejected
          if (cfModel.transport === 'multipart') {
            const minFd = new FormData();
            minFd.append('prompt', String(payload.prompt));
            res = await fetch(url, {
              method: 'POST',
              headers: { Authorization: `Bearer ${creds.apiToken}` },
              body: minFd,
              signal: AbortSignal.timeout(cfModel.timeoutMs),
            });
          } else {
            res = await fetch(url, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${creds.apiToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ prompt: String(payload.prompt) }),
              signal: AbortSignal.timeout(cfModel.timeoutMs),
            });
          }
        } else {
          const msg = `${cfModel.id} HTTP 400: ${extractCloudflareErrorMessage(firstErrBody) || firstErrBody.slice(0, 180)}`;
          console.warn(`[Cloudflare Image Gen] ${msg}`);
          errors.push(msg);
          continue;
        }
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const msg = `${cfModel.id} HTTP ${res.status}: ${extractCloudflareErrorMessage(errBody) || errBody.slice(0, 180)}`;
        console.warn(`[Cloudflare Image Gen] ${msg}`);
        errors.push(msg);
        if (isCloudflareQuotaError(res.status, errBody)) {
          markCloudflareDailyQuotaExhausted(creds.accountId);
          break;
        }
        continue;
      }

      const imageUrl = await parseCloudflareImageResponse(res);
      if (imageUrl) {
        return {
          imageUrl,
          engine: cfModel.name,
          modelId: cfModel.id,
        };
      }
      errors.push(`${cfModel.id} returned empty image payload`);
    } catch (err: unknown) {
      const msg = `${cfModel.id} error: ${err instanceof Error ? err.message : 'network/timeout failure'}`;
      console.warn(`[Cloudflare Image Gen] ${msg}`);
      errors.push(msg);
    }
  }

  return { error: errors.join(' | ') || 'Cloudflare text-to-image failed' };
}

export async function editCloudflareImage(
  strictEditPrompt: string,
  sourceBase64NoPrefix: string,
  sourceMimeType: string,
  creds: CloudflareCredentials,
  aspectRatio: string = '1:1',
  qualityMode: 'normal' | 'high_detail' = 'normal',
  options?: {
    sourceWidth?: number;
    sourceHeight?: number;
    modelOverrideIds?: readonly string[];
  }
): Promise<{
  imageUrl?: string;
  engine?: string;
  modelId?: string;
  httpStatus?: number;
  error?: string;
}> {
  if (!creds.accountId || !creds.apiToken || !sourceBase64NoPrefix) {
    return { error: 'Missing Cloudflare credentials or source image bytes' };
  }
  if (isCloudflareDailyQuotaExhausted(creds.accountId)) {
    return {
      httpStatus: 429,
      error: 'Cloudflare daily free 10,000 neurons quota exhausted (resets 00:00 UTC)',
    };
  }

  const cleanBase64 = sourceBase64NoPrefix.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  const exactDims =
    aspectRatio === 'match_input_image'
      ? resolveAspectPreservedFluxDimensions(options?.sourceWidth, options?.sourceHeight, 1024)
      : null;
  const dims = exactDims || resolveFluxDimensions(aspectRatio === 'match_input_image' ? '1:1' : aspectRatio);
  const ext = sourceMimeType.includes('png') ? 'png' : sourceMimeType.includes('webp') ? 'webp' : 'jpg';
  const imgBytes = Buffer.from(cleanBase64, 'base64');
  const errors: string[] = [];
  let lastStatus: number | undefined;

  const modelOrderIds: readonly string[] =
    options?.modelOverrideIds && options.modelOverrideIds.length > 0
      ? options.modelOverrideIds
      : qualityMode === 'high_detail'
      ? [
          '@cf/black-forest-labs/flux-2-klein-9b',
          '@cf/black-forest-labs/flux-2-dev',
        ]
      : [
          '@cf/black-forest-labs/flux-2-klein-4b',
          '@cf/black-forest-labs/flux-2-klein-9b',
          '@cf/black-forest-labs/flux-2-dev',
        ];
  const orderedEditModels = modelOrderIds
    .map((id) => CLOUDFLARE_IMAGE_EDIT_MODELS.find((m) => m.id === id))
    .filter((m): m is (typeof CLOUDFLARE_IMAGE_EDIT_MODELS)[number] => Boolean(m));

  for (const editModel of orderedEditModels) {
    try {
      const url = buildCloudflareAiUrl(creds.accountId, editModel.id);
      console.info(`[Cloudflare Image Edit] Sending actual reference image directly to ${editModel.id} (mode=${qualityMode})...`);

      const fd = new FormData();
      fd.append('prompt', strictEditPrompt);
      fd.append('input_image_0', new Blob([imgBytes], { type: sourceMimeType || 'image/jpeg' }), `source.${ext}`);
      fd.append('width', String(dims.width));
      fd.append('height', String(dims.height));
      if (editModel.id === '@cf/black-forest-labs/flux-2-dev') {
        fd.append('steps', '25');
      }
      let res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${creds.apiToken}` },
        body: fd,
        signal: AbortSignal.timeout(editModel.timeoutMs),
      });

      if (res.status === 400) {
        const firstErrBody = await res.text().catch(() => '');
        if (/Additional or unevaluated properties|Bad input|schema/i.test(firstErrBody)) {
          const minFd = new FormData();
          minFd.append('prompt', strictEditPrompt);
          minFd.append('input_image_0', new Blob([imgBytes], { type: sourceMimeType || 'image/jpeg' }), `source.${ext}`);
          res = await fetch(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${creds.apiToken}` },
            body: minFd,
            signal: AbortSignal.timeout(editModel.timeoutMs),
          });
        } else {
          lastStatus = 400;
          const exactErr = `Cloudflare ${editModel.id} HTTP 400: ${extractCloudflareErrorMessage(firstErrBody) || firstErrBody.slice(0, 180)}`;
          console.error(`[Cloudflare Image Edit Error] ${exactErr}`);
          errors.push(exactErr);
          continue;
        }
      }

      lastStatus = res.status;
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const exactErr = `Cloudflare ${editModel.id} HTTP ${res.status}: ${extractCloudflareErrorMessage(errBody) || errBody.slice(0, 180)}`;
        console.error(`[Cloudflare Image Edit Error] ${exactErr}`);
        errors.push(exactErr);
        if (isCloudflareQuotaError(res.status, errBody)) {
          markCloudflareDailyQuotaExhausted(creds.accountId);
          break;
        }
        continue;
      }

      const imageUrl = await parseCloudflareImageResponse(res);
      if (imageUrl) {
        return {
          imageUrl,
          engine: editModel.name,
          modelId: editModel.id,
          httpStatus: 200,
        };
      }

      const emptyErr = `Cloudflare ${editModel.id} returned empty image payload`;
      console.error(`[Cloudflare Image Edit Error] ${emptyErr}`);
      errors.push(emptyErr);
    } catch (err: unknown) {
      const netErr = `Cloudflare ${editModel.id} error: ${err instanceof Error ? err.message : 'network/timeout failure'}`;
      console.error(`[Cloudflare Image Edit Error] ${netErr}`);
      errors.push(netErr);
    }
  }

  return {
    httpStatus: lastStatus,
    error: errors.join(' | ') || 'All Cloudflare Workers AI image editing endpoints failed.',
  };
}

export function stripThinkTags(text: string): string {
  return stripReasoningTags(String(text || '')).trim();
}

interface CfResponseShape {
  result?: CfResponseShape;
  answer?: unknown;
  response?: unknown;
  reasoning_content?: unknown;
  choices?: Array<{
    text?: unknown;
    message?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown };
    delta?: { content?: unknown };
  }>;
}

export function extractCloudflareTextFromJson(data: unknown): string {
  const root = (data && typeof data === 'object' ? data : {}) as CfResponseShape;
  const result = (root.result && typeof root.result === 'object' ? root.result : root) as CfResponseShape;
  if (typeof result?.answer === 'string' && result.answer.trim()) {
    const cleaned = stripThinkTags(result.answer);
    if (cleaned) return cleaned;
  }
  if (typeof result?.response === 'string') {
    const cleaned = stripThinkTags(result.response);
    if (cleaned) return cleaned;
  }
  const firstChoice = result?.choices?.[0];
  const msg = firstChoice?.message ?? firstChoice?.delta;
  const choiceContent = msg?.content ?? (typeof firstChoice?.text === 'string' ? firstChoice.text : undefined);
  let visible = '';
  if (typeof choiceContent === 'string') {
    visible = stripThinkTags(choiceContent);
  } else if (Array.isArray(choiceContent)) {
    visible = stripThinkTags(
      choiceContent
        .filter((part: unknown) => {
          const p = part && typeof part === 'object' ? (part as { type?: unknown }) : null;
          return !p?.type || !['thinking', 'reasoning'].includes(String(p.type).toLowerCase());
        })
        .map((part: unknown) => {
          if (typeof part === 'string') return part;
          const p = part && typeof part === 'object' ? (part as { text?: unknown; output_text?: unknown; content?: unknown }) : null;
          return String(p?.text || p?.output_text || p?.content || '');
        })
        .join('')
    );
  }
  if (visible) return visible;

  return '';
}

export function inspectCloudflareJsonOutput(data: unknown): {
  text: string;
  reasoning: string;
  reasoningOnly: boolean;
} {
  const text = extractCloudflareTextFromJson(data);
  const root = (data && typeof data === 'object' ? data : {}) as CfResponseShape;
  const result = (root.result && typeof root.result === 'object' ? root.result : root) as CfResponseShape;
  const msg = result?.choices?.[0]?.message;
  const rawReasoning =
    typeof msg?.reasoning_content === 'string'
      ? msg.reasoning_content
      : typeof msg?.reasoning === 'string'
      ? msg.reasoning
      : typeof result?.reasoning_content === 'string'
      ? result.reasoning_content
      : typeof result?.response === 'string' && !text
      ? result.response
      : '';
  const rawContentForTags =
    typeof msg?.content === 'string'
      ? msg.content
      : typeof result?.response === 'string'
      ? result.response
      : '';
  const tagMatches = !rawReasoning && rawContentForTags
    ? Array.from(
        rawContentForTags.matchAll(
          /<(think|thought|reasoning|analysis|internal_thought|chain_of_thought|scratchpad)\b[^>]*>([\s\S]*?)(?:<\/\1>|$)/gi
        )
      )
        .map((m) => String(m[2] || '').trim())
        .filter(Boolean)
        .join('\n\n')
    : '';
  const reasoning = String(rawReasoning || tagMatches || '').trim();
  return {
    text,
    reasoning,
    reasoningOnly: !text && Boolean(reasoning),
  };
}

function buildCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  const abortAny = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  if (typeof abortAny === 'function') {
    return abortAny([externalSignal, timeoutSignal]);
  }
  const ac = new AbortController();
  if (externalSignal.aborted) {
    ac.abort(externalSignal.reason);
    return ac.signal;
  }
  if (timeoutSignal.aborted) {
    ac.abort(timeoutSignal.reason);
    return ac.signal;
  }
  const onExt = () => {
    timeoutSignal.removeEventListener('abort', onTimeout);
    ac.abort(externalSignal.reason);
  };
  const onTimeout = () => {
    externalSignal.removeEventListener('abort', onExt);
    ac.abort(timeoutSignal.reason);
  };
  externalSignal.addEventListener('abort', onExt, { once: true });
  timeoutSignal.addEventListener('abort', onTimeout, { once: true });
  return ac.signal;
}

export const CLOUDFLARE_CONTEXT_CAP = 131_072;
export const CLOUDFLARE_CONTEXT_MARGIN = 1024;

export function getCloudflareModelContextCap(modelId?: string): number {
  const m = String(modelId || '').toLowerCase();
  if (!m) return CLOUDFLARE_CONTEXT_CAP;
  if (m.includes('qwen2.5-coder-32b-instruct')) return 32_768;
  if (m.includes('llama-3.1-8b-instruct-fp8-fast') || m.includes('moondream3.1')) return 32_000;
  if (m.includes('gemma-sea-lion-v4-27b-it') || m.includes('mistral-small-3.1-24b-instruct') || m.includes('llama-3.2-11b-vision')) {
    return 128_000;
  }
  return CLOUDFLARE_CONTEXT_CAP;
}

export function getCloudflareModelMaxOutputCap(modelId?: string): number {
  const m = String(modelId || '').toLowerCase();
  if (!m) return 32_768;
  if (m.includes('qwen2.5-coder-32b-instruct') || m.includes('llama-3.1-8b-instruct-fp8-fast') || m.includes('moondream3.1')) {
    return 16_384;
  }
  if (
    m.includes('mistral-small-3.1-24b-instruct') ||
    m.includes('gemma-sea-lion-v4-27b-it') ||
    m.includes('gemma-4-26b-a4b-it') ||
    m.includes('gpt-oss-120b') ||
    m.includes('gpt-oss-20b') ||
    m.includes('llama-3.2-11b-vision') ||
    m.includes('llama-4-scout')
  ) {
    return 16_384;
  }
  return 32_768;
}

export function clampCloudflareMaxTokens(
  requestedMaxTokens: number | undefined,
  messages: Array<{ role: string; content: unknown }>,
  tools?: unknown[],
  modelId?: string
): number {
  const safeRequested =
    typeof requestedMaxTokens === 'number' && Number.isFinite(requestedMaxTokens) && requestedMaxTokens > 0
      ? Math.floor(requestedMaxTokens)
      : 16384;
  let promptChars = 0;
  try {
    promptChars += JSON.stringify(messages).length;
    if (Array.isArray(tools) && tools.length > 0) {
      promptChars += JSON.stringify(tools).length;
    }
  } catch {
    promptChars = 8192;
  }
  const modelContextCap = getCloudflareModelContextCap(modelId);
  const modelOutputCap = getCloudflareModelMaxOutputCap(modelId);
  const estimatedPromptTokens = Math.ceil(promptChars / 3);
  const available = modelContextCap - estimatedPromptTokens - CLOUDFLARE_CONTEXT_MARGIN;
  return Math.max(256, Math.min(safeRequested, modelOutputCap, available));
}

export async function callCloudflareChatModel(
  modelId: string,
  messages: Array<{ role: string; content: unknown }>,
  creds: CloudflareCredentials,
  options: {
    maxTokens?: number;
    temperature?: number;
    timeoutMs?: number;
    stream?: boolean;
    tools?: unknown[];
    toolChoice?: unknown;
    extraParams?: Record<string, unknown>;
    disableThinking?: boolean;
    pureMinimal?: boolean;
    signal?: AbortSignal;
  } = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 120_000;

  // Dedicated Moondream 3.1 native Workers AI schema adapter ({ task: 'query', image, question })
  if (modelId === '@cf/moondream/moondream3.1-9B-A2B') {
    const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user') || messages[messages.length - 1];
    let questionText = 'Describe this image in detail.';
    let imageData = '';
    if (typeof lastUserMsg?.content === 'string') {
      questionText = lastUserMsg.content.trim() || questionText;
    } else if (Array.isArray(lastUserMsg?.content)) {
      const textParts: string[] = [];
      for (const part of lastUserMsg.content) {
        if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
          textParts.push(part.text.trim());
        } else if (part?.type === 'image_url' && typeof part.image_url?.url === 'string' && !imageData) {
          imageData = part.image_url.url;
        }
      }
      if (textParts.length > 0) {
        questionText = textParts.join('\n').slice(0, 4000);
      }
    }
    const moondreamUrl = buildCloudflareAiUrl(creds.accountId, modelId);
    return governedFetch(
      moondreamUrl,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(
          imageData
            ? { task: 'query', image: imageData, question: questionText, reasoning: false }
            : { prompt: questionText, max_tokens: options.maxTokens ?? 1024, reasoning: false }
        ),
        signal: buildCombinedSignal(timeoutMs, options.signal),
      },
      { provider: 'cloudflare', model: modelId, callerSignal: options.signal }
    );
  }

  const url = buildCloudflareOpenAiChatUrl(creds.accountId);
  const rawMaxTokens = clampCloudflareMaxTokens(
    options.maxTokens ?? 4096,
    messages,
    options.pureMinimal ? undefined : options.tools,
    modelId
  );
  const maxTokens = options.pureMinimal ? Math.min(rawMaxTokens, 4096) : rawMaxTokens;
  const stream = Boolean(options.stream);
  const acceptHeader = stream ? 'text/event-stream, application/json' : 'application/json';

  const fetchWithPhaseTimeout = async (targetUrl: string, bodyObj: Record<string, any>, reqTimeoutMs: number): Promise<Response> => {
    const cfMeta = { provider: 'cloudflare' as const, model: modelId, callerSignal: options.signal };
    if (!stream) {
      return governedFetch(
        targetUrl,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${creds.apiToken}`,
            'Content-Type': 'application/json',
            Accept: acceptHeader,
          },
          body: JSON.stringify(bodyObj),
          signal: buildCombinedSignal(reqTimeoutMs, options.signal),
        },
        cfMeta
      );
    }
    // For SSE streaming, enforce reqTimeoutMs only until HTTP response headers arrive;
    // chunk reading enforces its own per-chunk idle timer so long generations never die to wall-clock kills.
    const connectCtrl = new AbortController();
    const connectTimer = setTimeout(
      () => connectCtrl.abort(new Error(`Cloudflare stream connect timeout (${reqTimeoutMs}ms)`)),
      reqTimeoutMs
    );
    const onExtAbort = () => connectCtrl.abort(options.signal?.reason || new Error('Aborted'));
    if (options.signal) {
      if (options.signal.aborted) {
        connectCtrl.abort(options.signal.reason);
      } else {
        options.signal.addEventListener('abort', onExtAbort, { once: true });
      }
    }
    try {
      return await governedFetch(
        targetUrl,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${creds.apiToken}`,
            'Content-Type': 'application/json',
            Accept: acceptHeader,
          },
          body: JSON.stringify(bodyObj),
          signal: connectCtrl.signal,
        },
        cfMeta
      );
    } finally {
      clearTimeout(connectTimer);
      options.signal?.removeEventListener('abort', onExtAbort);
    }
  };

  const fullPayload: Record<string, any> = {
    model: modelId,
    messages,
    max_tokens: maxTokens,
    stream,
  };
  if (!options.pureMinimal) {
    if (typeof options.temperature === 'number') {
      fullPayload.temperature = options.temperature;
    }
    if (
      Array.isArray(options.tools) &&
      options.tools.length > 0 &&
      !isModelCapabilityUnsupportedSync('cloudflare', modelId, 'tools_unsupported')
    ) {
      fullPayload.tools = options.tools;
      fullPayload.tool_choice = options.toolChoice ?? 'auto';
    }
    const isCloudflareHarmonyModel = /gpt-oss/i.test(modelId);
    const isCloudflareReasoningModel = /qwen|glm|gemma-4|deepseek|nemotron/i.test(modelId);
    if (
      options.disableThinking &&
      !isModelCapabilityUnsupportedSync('cloudflare', modelId, 'reasoning_param_unsupported')
    ) {
      if (isCloudflareHarmonyModel) {
        // Harmony models (gpt-oss-20b / gpt-oss-120b) reject reasoning_effort='none' with HTTP 400
        fullPayload.reasoning_effort = 'low';
      } else {
        fullPayload.reasoning_effort = 'none';
        if (isCloudflareReasoningModel) {
          fullPayload.chat_template_kwargs = { enable_thinking: false };
        }
      }
    }
    if (options.extraParams && typeof options.extraParams === 'object') {
      const { reasoning_effort: _re, thinkingConfig: _tc, thinking: _th, max_tokens: _mt, ...safeExtra } = options.extraParams;
      Object.assign(fullPayload, safeExtra);
    }
    fullPayload.max_tokens = maxTokens;
  }

  let res = await fetchWithPhaseTimeout(url, fullPayload, timeoutMs);

  // Auto-accept Cloudflare Model Agreement once on HTTP 403/400 (e.g., Llama 3.2 11B Vision / code 5016)
  if ((res.status === 403 || res.status === 400) && !options.signal?.aborted) {
    const errClone = await res.clone().text().catch(() => '');
    if (/5016|model agreement|prompt\s*['"]?agree['"]?|agree to terms|agree to the terms|agree to license|agree to the license|license agreement/i.test(errClone.replace(/\s+/g, ' '))) {
      const directAgreeUrl = buildCloudflareAiUrl(creds.accountId, modelId);
      await fetch(directAgreeUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt: 'agree' }),
        signal: buildCombinedSignal(10000, options.signal),
      }).catch(() => {});
      await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: 'user', content: 'agree' }],
          max_tokens: 8,
          stream: false,
        }),
        signal: buildCombinedSignal(10000, options.signal),
      }).catch(() => {});
      if (!options.signal?.aborted) {
        res = await fetchWithPhaseTimeout(url, fullPayload, timeoutMs);
      }
    }
  }

  // Targeted HTTP 400/422 retry: strip ONLY the rejected field(s) rather than blindly removing
  // chat_template_kwargs / reasoning_effort when the error was about tools or temperature.
  // UNLESS the upstream error specifically complains about max_tokens / context length (let caller step down maxTokens cleanly).
  const hasOptionalPayloadFields = (payloadObj: Record<string, any>) =>
    Boolean(
      payloadObj.tools ||
      payloadObj.tool_choice ||
      payloadObj.reasoning_effort !== undefined ||
      payloadObj.chat_template_kwargs !== undefined ||
      payloadObj.thinking !== undefined ||
      payloadObj.temperature !== undefined
    );

  if (isPayloadClassStatus(res.status) && res.status !== 404 && hasOptionalPayloadFields(fullPayload) && !options.signal?.aborted) {
    const peekErr = await res.clone().text().catch(() => '');
    const isTokenLimitError = /max_tokens|max.?completion|token.?limit|exceeds?\s+(?:model|context)?\s*limit/i.test(peekErr);
    if (!isTokenLimitError && !isCloudflareNonRecoverableError(res.status, peekErr)) {
      await res.text().catch(() => '');
      const retryPayload: Record<string, any> = { ...fullPayload };
      const mentionsTools = /\b(?:tools?|tool_choice|function_?call|functions?|schema)\b/i.test(peekErr);
      const mentionsTemp = /\btemperature\b/i.test(peekErr);
      const mentionsReasoningEffort = /\breasoning_effort\b|reasoning\s+effort/i.test(peekErr);
      const mentionsChatTemplate = /\bchat_template_kwargs\b|enable_thinking/i.test(peekErr);
      const mentionsThinking = /\bthinking\b/i.test(peekErr) && !mentionsChatTemplate;
      const identifiedSpecific =
        mentionsTools || mentionsTemp || mentionsReasoningEffort || mentionsChatTemplate || mentionsThinking;

      if (identifiedSpecific) {
        if (mentionsTools) {
          delete retryPayload.tools;
          delete retryPayload.tool_choice;
          void markModelCapabilityUnsupported('cloudflare', modelId, 'tools_unsupported', peekErr.slice(0, 120));
        }
        if (mentionsTemp) {
          delete retryPayload.temperature;
        }
        if (mentionsReasoningEffort) {
          delete retryPayload.reasoning_effort;
          void markModelCapabilityUnsupported('cloudflare', modelId, 'reasoning_param_unsupported', peekErr.slice(0, 120));
        }
        if (mentionsChatTemplate) {
          delete retryPayload.chat_template_kwargs;
          void markModelCapabilityUnsupported('cloudflare', modelId, 'reasoning_param_unsupported', peekErr.slice(0, 120));
        }
        if (mentionsThinking) {
          delete retryPayload.thinking;
          void markModelCapabilityUnsupported('cloudflare', modelId, 'reasoning_param_unsupported', peekErr.slice(0, 120));
        }
      } else {
        // Generic 400/422: drop tools/temperature first and keep thinking suppression unless no tools/temp were present
        const hadToolsOrTemp = Boolean(retryPayload.tools || retryPayload.tool_choice || retryPayload.temperature !== undefined);
        delete retryPayload.tools;
        delete retryPayload.tool_choice;
        delete retryPayload.temperature;
        delete retryPayload.thinking;
        if (!hadToolsOrTemp) {
          delete retryPayload.reasoning_effort;
          delete retryPayload.chat_template_kwargs;
        }
      }

      const retrySerialized = JSON.stringify(retryPayload);
      if (retrySerialized !== JSON.stringify(fullPayload)) {
        res = await fetchWithPhaseTimeout(url, retryPayload, timeoutMs);

        // If targeted retry still returns 400/422 and optional fields remain, perform one final bare minimal retry
        if ((res.status === 400 || res.status === 422) && hasOptionalPayloadFields(retryPayload) && !options.signal?.aborted) {
          const secondErr = await res.clone().text().catch(() => '');
          const secondIsTokenLimit = /max_tokens|max.?completion|token.?limit|exceeds?\s+(?:model|context)?\s*limit/i.test(secondErr);
          const barePayload = {
            model: modelId,
            messages,
            max_tokens: maxTokens,
            stream,
          };
          if (!secondIsTokenLimit && JSON.stringify(barePayload) !== retrySerialized) {
            await res.text().catch(() => '');
            res = await fetchWithPhaseTimeout(url, barePayload, timeoutMs);
          }
        }
      }
    }
  }

  return res;
}

export async function embedWithCloudflare(
  inputs: string[],
  creds: CloudflareCredentials,
  options: { preferredModel?: string; timeoutMs?: number } = {}
): Promise<{ vectors: number[][]; modelId: string; dimensions: number } | null> {
  if (!creds.accountId || !creds.apiToken || !inputs || inputs.length === 0) return null;
  if (isCloudflareDailyQuotaExhausted(creds.accountId)) return null;

  const modelsToTry = options.preferredModel
    ? [options.preferredModel, ...CLOUDFLARE_EMBEDDING_MODELS.filter((m) => m !== options.preferredModel)]
    : [...CLOUDFLARE_EMBEDDING_MODELS];

  const slicedInputs = inputs.map((t) => String(t || '').slice(0, 4000));

  for (const modelId of modelsToTry) {
    try {
      const url = buildCloudflareAiUrl(creds.accountId, modelId);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: slicedInputs }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 12000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(`[Cloudflare Embed] ${modelId} HTTP ${res.status}: ${errText.slice(0, 160)}`);
        if (isCloudflareQuotaError(res.status, errText)) {
          markCloudflareDailyQuotaExhausted(creds.accountId);
          break;
        }
        continue;
      }
      const data = (await res.json().catch(() => null)) as {
        result?: { data?: unknown; embeddings?: unknown };
        data?: unknown;
      } | null;
      const rawVectors = data?.result?.data ?? data?.data ?? data?.result?.embeddings;
      if (Array.isArray(rawVectors) && rawVectors.length === slicedInputs.length && Array.isArray(rawVectors[0])) {
        const dims = rawVectors[0].length;
        if (dims > 0) {
          console.info(`[Cloudflare Embed] Model=${modelId}, dims=${dims}, count=${rawVectors.length}`);
          return { vectors: rawVectors as number[][], modelId, dimensions: dims };
        }
      }
    } catch (err: unknown) {
      console.warn(`[Cloudflare Embed] ${modelId} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return null;
}

export async function rerankWithCloudflare(
  query: string,
  passages: string[],
  creds: CloudflareCredentials
): Promise<{ rankings: Array<{ index: number; score: number }>; modelId: string } | null> {
  if (!creds.accountId || !creds.apiToken || !query || passages.length === 0) return null;
  if (isCloudflareDailyQuotaExhausted(creds.accountId)) return null;

  for (const modelId of CLOUDFLARE_RERANKER_MODELS) {
    try {
      const url = buildCloudflareAiUrl(creds.accountId, modelId);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: query.slice(0, 1000),
          contexts: passages.slice(0, 20).map((text) => ({ text: text.slice(0, 2000) })),
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(`[Cloudflare Rerank] ${modelId} HTTP ${res.status}: ${errText.slice(0, 160)}`);
        if (isCloudflareQuotaError(res.status, errText)) {
          markCloudflareDailyQuotaExhausted(creds.accountId);
          break;
        }
        continue;
      }
      const data = (await res.json().catch(() => null)) as {
        result?: { response?: unknown; rankings?: unknown };
        response?: unknown;
      } | null;
      const rawList = data?.result?.response ?? data?.result?.rankings ?? data?.response;
      if (Array.isArray(rawList) && rawList.length > 0) {
        const rankings = rawList
          .map((item: unknown, fallbackIdx: number) => {
            const rec = (item && typeof item === 'object' ? item : {}) as { id?: unknown; index?: unknown; score?: unknown };
            return {
              index: typeof rec.id === 'number' ? rec.id : typeof rec.index === 'number' ? rec.index : fallbackIdx,
              score: typeof rec.score === 'number' ? rec.score : 0,
            };
          })
          .filter((r) => r.index >= 0 && r.index < passages.length)
          .sort((a, b) => b.score - a.score);
        if (rankings.length > 0) {
          console.info(`[Cloudflare Rerank] Model=${modelId}, ranked=${rankings.length}`);
          return { rankings, modelId };
        }
      }
    } catch (err: unknown) {
      console.warn(`[Cloudflare Rerank] ${modelId} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return null;
}

export async function transcribeWithCloudflare(
  audioBuffer: Buffer,
  creds: CloudflareCredentials,
  mimeType: string = 'audio/webm',
  language?: string
): Promise<{ text: string; modelId: string; engine: string } | null> {
  if (!creds.accountId || !creds.apiToken || !audioBuffer || audioBuffer.length === 0) return null;
  if (isCloudflareDailyQuotaExhausted(creds.accountId)) return null;

  const baseLang =
    language && language !== 'auto'
      ? String(language).split(/[-_]/)[0].trim().toLowerCase()
      : undefined;
  const cleanLang = baseLang && /^[a-z]{2}$/.test(baseLang) ? baseLang : undefined;

  for (const modelId of CLOUDFLARE_STT_MODELS) {
    try {
      const url = buildCloudflareAiUrl(creds.accountId, modelId);
      let res: Response;

      if (modelId === '@cf/openai/whisper-large-v3-turbo') {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${creds.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            audio: audioBuffer.toString('base64'),
            ...(cleanLang ? { language: cleanLang } : {}),
          }),
          signal: AbortSignal.timeout(16000),
        });
      } else {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${creds.apiToken}`,
            'Content-Type': mimeType || 'application/octet-stream',
          },
          body: new Uint8Array(audioBuffer),
          signal: AbortSignal.timeout(16000),
        });
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(`[Cloudflare STT] ${modelId} HTTP ${res.status}: ${errText.slice(0, 160)}`);
        if (isCloudflareQuotaError(res.status, errText)) {
          markCloudflareDailyQuotaExhausted(creds.accountId);
          break;
        }
        continue;
      }

      const data = (await res.json().catch(() => null)) as { result?: { text?: unknown }; text?: unknown } | null;
      const text = String(data?.result?.text ?? data?.text ?? '').trim();
      if (text) {
        return {
          text,
          modelId,
          engine: `Cloudflare STT (${modelId})`,
        };
      }
    } catch (err: unknown) {
      console.warn(`[Cloudflare STT] ${modelId} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return null;
}

export async function synthesizeCloudflareTts(
  text: string,
  creds: CloudflareCredentials,
  voice?: string,
  language?: string
): Promise<{ audioBase64: string; mimeType: string; engine: string; modelId: string } | null> {
  if (!creds.accountId || !creds.apiToken || !text.trim()) return null;
  if (isCloudflareDailyQuotaExhausted(creds.accountId)) return null;

  const isSpanish = Boolean(language && language.toLowerCase().startsWith('es'));
  const orderedModels = isSpanish
    ? ['@cf/deepgram/aura-2-es', '@cf/deepgram/aura-1', '@cf/deepgram/aura-2-en']
    : ['@cf/deepgram/aura-2-en', '@cf/deepgram/aura-1', '@cf/deepgram/aura-2-es'];

  for (const modelId of orderedModels) {
    try {
      const url = buildCloudflareAiUrl(creds.accountId, modelId);
      const payload = {
        text: text.slice(0, 900),
        ...(voice && modelId.includes('aura-2-en') ? { speaker: 'luna' } : {}),
      };

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(`[Cloudflare TTS] ${modelId} HTTP ${res.status}: ${errText.slice(0, 160)}`);
        if (isCloudflareQuotaError(res.status, errText)) {
          markCloudflareDailyQuotaExhausted(creds.accountId);
          break;
        }
        continue;
      }

      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (ctype.startsWith('audio/') || ctype.includes('octet-stream')) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 100) {
          const mime = ctype.startsWith('audio/') ? ctype.split(';')[0].trim() : 'audio/mpeg';
          return {
            audioBase64: Buffer.from(buf).toString('base64'),
            mimeType: mime,
            engine: `Cloudflare TTS (${modelId})`,
            modelId,
          };
        }
      } else {
        const data = (await res.json().catch(() => null)) as { result?: { audio?: unknown }; audio?: unknown } | null;
        const b64 = data?.result?.audio ?? data?.audio;
        if (typeof b64 === 'string' && b64.length > 100) {
          return {
            audioBase64: b64.replace(/^data:audio\/[^;]+;base64,/i, ''),
            mimeType: 'audio/mpeg',
            engine: `Cloudflare TTS (${modelId})`,
            modelId,
          };
        }
      }
    } catch (err: unknown) {
      console.warn(`[Cloudflare TTS] ${modelId} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return null;
}

export async function inspectPromptWithCloudflareGuardDetailed(
  promptText: string,
  creds: CloudflareCredentials,
  options: { timeoutMs?: number } = {}
): Promise<GuardRunnerOutcome> {
  const t0 = Date.now();
  if (!creds.accountId || !creds.apiToken) {
    return { status: 'unavailable', details: 'Missing Cloudflare credentials', latencyMs: 0 };
  }
  if (!promptText.trim()) {
    return { status: 'unavailable', details: 'Empty prompt', latencyMs: 0 };
  }
  if (isCloudflareDailyQuotaExhausted(creds.accountId)) {
    return { status: 'unavailable', details: 'Cloudflare daily quota exhausted', latencyMs: 0 };
  }
  const maxBudgetMs = Math.max(250, options.timeoutMs ?? 2000);
  let sawTimeout = false;
  let lastError = '';

  for (const modelId of CLOUDFLARE_SECURITY_MODELS) {
    const remainingMs = maxBudgetMs - (Date.now() - t0);
    if (remainingMs <= 100) {
      sawTimeout = true;
      break;
    }
    try {
      const url = buildCloudflareAiUrl(creds.accountId, modelId);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [{ role: 'user', content: promptText.slice(0, 4000) }],
        }),
        signal: AbortSignal.timeout(remainingMs),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (isCloudflareQuotaError(res.status, errText)) {
          markCloudflareDailyQuotaExhausted(creds.accountId);
          lastError = `HTTP ${res.status} quota exhausted`;
          break;
        }
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const data = (await res.json().catch(() => null)) as CfResponseShape | null;
      const raw = (extractCloudflareTextFromJson(data) || String(data?.result?.response || '')).trim();
      const verdict = parseLlamaGuard3Verdict(raw);
      if (!verdict) {
        lastError = 'Unrecognized classifier verdict';
        continue;
      }
      return {
        status: 'ok',
        isSafe: verdict.isSafe,
        threatType: verdict.isSafe ? null : 'unsafe',
        modelUsed: modelId,
        provider: 'Cloudflare Workers AI',
        ...(verdict.categories.length > 0 ? { categories: verdict.categories } : {}),
        details: raw.slice(0, 200),
        latencyMs: Date.now() - t0,
      };
    } catch (err: unknown) {
      if (isAbortOrTimeoutError(err)) sawTimeout = true;
      lastError = err instanceof Error ? err.message : String(err);
      console.warn(`[Cloudflare Guard] ${modelId} failed: ${lastError}`);
    }
  }

  return {
    status: sawTimeout ? 'timeout' : 'error',
    details: lastError || 'Cloudflare guard did not return a verdict',
    latencyMs: Date.now() - t0,
  };
}

export async function inspectPromptWithCloudflareGuard(
  promptText: string,
  creds: CloudflareCredentials,
  options: { timeoutMs?: number } = {}
): Promise<{ isSafe: boolean; modelUsed: string; details?: string; latencyMs: number } | null> {
  const outcome = await inspectPromptWithCloudflareGuardDetailed(promptText, creds, options);
  if (outcome.status !== 'ok' || !outcome.modelUsed) return null;
  return {
    isSafe: outcome.isSafe !== false,
    modelUsed: outcome.modelUsed,
    details: outcome.details,
    latencyMs: outcome.latencyMs,
  };
}

