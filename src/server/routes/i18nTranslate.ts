/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular On-Demand UI Dictionary Translation Route (POST /api/i18n/translate-ui)
 * - Serves Tier-2 150+ world languages cleanly without shipping static bloat.
 * - Uses server-owned `src/i18n/locales/en.json` as authoritative source keys.
 * - Preserves `{placeholder}` tokens verbatim, strips prototype-pollution keys,
 *   caches results in memory (24h TTL), and falls back safely to English.
 */

import express from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { stripInvisibleUnicode } from '../../lib/securityShield.ts';

const TRANSLATE_TIMEOUT_MS = 12_000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SERVER_CACHE_ENTRIES = 180;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function loadMasterEnglishMap(): Map<string, string> {
  try {
    const raw = fs.readFileSync('src/i18n/locales/en.json', 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const map = new Map<string, string>();
    for (const [k, v] of Object.entries(parsed)) {
      if (!DANGEROUS_KEYS.has(k) && typeof v === 'string' && v.trim()) {
        map.set(k, v);
      }
    }
    return map;
  } catch {
    return new Map<string, string>();
  }
}

export const MASTER_EN_DICTIONARY_MAP: ReadonlyMap<string, string> = loadMasterEnglishMap();

function isValidLanguageTag(tag: string): boolean {
  if (!tag || tag.length < 2 || tag.length > 20) return false;
  const parts = tag.split('-');
  if (parts.length > 2) return false;
  const primary = parts[0];
  if (!primary || primary.length < 2 || primary.length > 3) return false;
  for (let i = 0; i < primary.length; i++) {
    const c = primary.charCodeAt(i);
    const isAlpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
    if (!isAlpha) return false;
  }
  if (parts.length === 2) {
    const sub = parts[1];
    if (!sub || sub.length < 2 || sub.length > 8) return false;
    for (let i = 0; i < sub.length; i++) {
      const c = sub.charCodeAt(i);
      const isAlphaNum =
        (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
      if (!isAlphaNum) return false;
    }
  }
  return true;
}

const translateUiPayloadSchema = z.object({
  targetLang: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .refine(isValidLanguageTag, { message: 'Invalid target language code format' }),
  targetLangName: z.string().trim().min(1).max(80),
  targetLangNative: z.string().trim().max(80).optional().default(''),
  keys: z.array(z.string().trim().min(1).max(80)).max(120).optional(),
});

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{[a-zA-Z0-9_]+\}/g);
  return matches ? [...new Set(matches)] : [];
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function sanitizeTranslatedUiMap(
  rawJsonObject: unknown,
  sourceMap: ReadonlyMap<string, string> = MASTER_EN_DICTIONARY_MAP
): Map<string, string> {
  const result = new Map<string, string>();
  const incoming =
    rawJsonObject && typeof rawJsonObject === 'object' && !Array.isArray(rawJsonObject)
      ? new Map<string, unknown>(Object.entries(rawJsonObject as Record<string, unknown>))
      : new Map<string, unknown>();

  for (const [key, sourceVal] of sourceMap.entries()) {
    if (DANGEROUS_KEYS.has(key)) continue;
    const rawCandidate = incoming.get(key);
    if (typeof rawCandidate !== 'string') {
      result.set(key, sourceVal);
      continue;
    }

    const cleaned = stripInvisibleUnicode(rawCandidate)
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
      .trim();
    if (!cleaned || cleaned.length > 300) {
      result.set(key, sourceVal);
      continue;
    }

    const requiredPlaceholders = extractPlaceholders(sourceVal);
    const missingPlaceholder = requiredPlaceholders.some((ph) => !cleaned.includes(ph));
    if (missingPlaceholder) {
      result.set(key, sourceVal);
      continue;
    }

    result.set(key, cleaned);
  }

  return result;
}

export type UiAiTranslatorFn = (params: {
  targetLang: string;
  targetLangName: string;
  sourceEntries: Record<string, string>;
}) => Promise<{ rawJsonText: string; provider: string } | null>;

export interface I18nTranslateRouterDeps {
  burstRateLimitMiddleware: express.RequestHandler;
  jsonParser: express.RequestHandler;
  translateWithAi?: UiAiTranslatorFn;
  getNvidiaApiKey?: () => string;
  getGeminiApiKey?: () => string;
  getCloudflareCredentials?: () => { accountId: string; apiToken: string };
}

function createDefaultAiTranslator(deps: I18nTranslateRouterDeps): UiAiTranslatorFn {
  return async ({ targetLang, targetLangName, sourceEntries }) => {
    const cleanTargetLang = stripInvisibleUnicode(targetLang).replace(/[\r\n]/g, ' ').slice(0, 20);
    const cleanTargetName = stripInvisibleUnicode(targetLangName).replace(/[\r\n]/g, ' ').slice(0, 80);
    const systemPrompt = [
      `You are a professional software UI localizer.`,
      `Translate the JSON dictionary values from English into "${cleanTargetName}" (ISO code "${cleanTargetLang}").`,
      `Rules:`,
      `1. Return ONLY a valid flat JSON object with the exact same keys as the input.`,
      `2. Keep every placeholder like {name} or {count} unchanged.`,
      `3. Keep UI strings concise and natural in the target language.`,
      `4. Never include markdown code fences, comments, or extra keys.`,
    ].join('\n');
    const userPayload = JSON.stringify(sourceEntries);

    // 1. Groq
    const groqKey = (process.env.GROQ_API_KEY || '').trim();
    if (groqKey) {
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'openai/gpt-oss-20b',
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPayload },
            ],
            temperature: 0.1,
            max_tokens: 4096,
            response_format: { type: 'json_object' },
          }),
          signal: AbortSignal.timeout(TRANSLATE_TIMEOUT_MS),
        });
        if (res.ok) {
          const data = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
          const text = String(data?.choices?.[0]?.message?.content ?? '').trim();
          if (text) return { rawJsonText: text, provider: 'groq' };
        }
      } catch {
        // cascade to next provider
      }
    }

    // 2. NVIDIA NIM
    const nvidiaKey = (deps.getNvidiaApiKey?.() || process.env.NVIDIA_API_KEY || '').trim();
    if (nvidiaKey) {
      try {
        const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${nvidiaKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPayload },
            ],
            temperature: 0.1,
            max_tokens: 4096,
          }),
          signal: AbortSignal.timeout(TRANSLATE_TIMEOUT_MS),
        });
        if (res.ok) {
          const data = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
          const text = String(data?.choices?.[0]?.message?.content ?? '').trim();
          if (text) return { rawJsonText: text, provider: 'nvidia' };
        }
      } catch {
        // cascade to next provider
      }
    }

    // 3. Google Gemini
    const geminiKey = (deps.getGeminiApiKey?.() || process.env.GEMINI_API_KEY || '').trim();
    if (geminiKey) {
      try {
        const res = await fetch(
          'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': geminiKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: userPayload }] }],
              generationConfig: {
                temperature: 0.1,
                responseMimeType: 'application/json',
              },
            }),
            signal: AbortSignal.timeout(TRANSLATE_TIMEOUT_MS),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '').trim();
          if (text) return { rawJsonText: text, provider: 'gemini' };
        }
      } catch {
        // cascade to next provider
      }
    }

    // 4. OpenRouter
    const openRouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
    if (openRouterKey) {
      try {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${openRouterKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://tattva-ai.local',
            'X-Title': 'Tattva AI i18n',
          },
          body: JSON.stringify({
            model: 'openrouter/free',
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPayload },
            ],
            temperature: 0.1,
            max_tokens: 4096,
          }),
          signal: AbortSignal.timeout(TRANSLATE_TIMEOUT_MS),
        });
        if (res.ok) {
          const data = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
          const text = String(data?.choices?.[0]?.message?.content ?? '').trim();
          if (text) return { rawJsonText: text, provider: 'openrouter' };
        }
      } catch {
        // cascade to next provider
      }
    }

    // 5. Cloudflare Workers AI
    const cf = deps.getCloudflareCredentials?.() || {
      accountId: (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
      apiToken: (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
    };
    if (cf.accountId && cf.apiToken) {
      try {
        const res = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cf.accountId)}/ai/v1/chat/completions`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${cf.apiToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: '@cf/google/gemma-4-26b-a4b-it',
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPayload },
              ],
              temperature: 0.1,
              max_tokens: 4096,
            }),
            signal: AbortSignal.timeout(TRANSLATE_TIMEOUT_MS),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: unknown } }>;
            result?: { response?: string };
          };
          const text = String(
            data?.choices?.[0]?.message?.content ?? data?.result?.response ?? ''
          ).trim();
          if (text) return { rawJsonText: text, provider: 'cloudflare' };
        }
      } catch {
        // fall through
      }
    }

    return null;
  };
}

export function createI18nTranslateRouter(deps: I18nTranslateRouterDeps): express.Router {
  const router = express.Router();
  const translator = deps.translateWithAi || createDefaultAiTranslator(deps);
  const memoryCache = new Map<
    string,
    { translations: Record<string, string>; provider: string; cachedAt: number }
  >();

  router.post(
    '/i18n/translate-ui',
    deps.burstRateLimitMiddleware,
    deps.jsonParser,
    async (req, res) => {
      const parsed = translateUiPayloadSchema.safeParse(
        req.body && typeof req.body === 'object' ? req.body : {}
      );
      if (!parsed.success) {
        return res.status(400).json({
          ok: false,
          error: 'Invalid UI translation request payload.',
          fallbackToEnglish: true,
        });
      }

      const { targetLang, targetLangName, keys } = parsed.data;
      const normalizedLang = targetLang.toLowerCase();

      if (normalizedLang === 'en') {
        return res.json({
          ok: true,
          targetLang: 'en',
          cached: true,
          translations: Object.fromEntries(MASTER_EN_DICTIONARY_MAP.entries()),
        });
      }

      const subsetMap = new Map<string, string>();
      if (keys && keys.length > 0) {
        for (const k of keys) {
          const sourceVal = MASTER_EN_DICTIONARY_MAP.get(k);
          if (sourceVal) subsetMap.set(k, sourceVal);
        }
      }
      const effectiveSourceMap = subsetMap.size > 0 ? subsetMap : MASTER_EN_DICTIONARY_MAP;
      const cacheKey = `${normalizedLang}:${subsetMap.size > 0 ? [...subsetMap.keys()].sort().join(',') : 'ALL'}`;

      const cached = memoryCache.get(cacheKey);
      if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
        return res.json({
          ok: true,
          targetLang,
          cached: true,
          provider: cached.provider,
          translations: cached.translations,
        });
      }

      const aiResult = await translator({
        targetLang,
        targetLangName,
        sourceEntries: Object.fromEntries(effectiveSourceMap.entries()),
      });

      if (!aiResult?.rawJsonText) {
        return res.status(503).json({
          ok: false,
          fallbackToEnglish: true,
          error: 'Live UI translation service is unavailable right now; using English fallback.',
        });
      }

      let parsedTranslation: unknown;
      try {
        parsedTranslation = JSON.parse(stripJsonCodeFences(aiResult.rawJsonText));
      } catch {
        return res.status(502).json({
          ok: false,
          fallbackToEnglish: true,
          error: 'Translated dictionary was malformed JSON; using English fallback.',
        });
      }

      const sanitizedMap = sanitizeTranslatedUiMap(parsedTranslation, effectiveSourceMap);
      const translationsRecord = Object.fromEntries(sanitizedMap.entries());

      if (memoryCache.size >= MAX_SERVER_CACHE_ENTRIES) {
        const oldestKey = memoryCache.keys().next().value;
        if (oldestKey) memoryCache.delete(oldestKey);
      }
      memoryCache.set(cacheKey, {
        translations: translationsRecord,
        provider: aiResult.provider,
        cachedAt: Date.now(),
      });

      return res.json({
        ok: true,
        targetLang,
        cached: false,
        provider: aiResult.provider,
        translations: translationsRecord,
      });
    }
  );

  return router;
}
