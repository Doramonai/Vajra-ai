/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Sarvam AI Gateway (6th Full-Stack Pillar)
 * - Chat Completions (`sarvam-105b`, `sarvam-105b-conversations`, `deepseekv4.1-flash-1017`, `glm5.3-flash`)
 * - Speech-to-Text (`saaras:v4` -> `saarika:v2.5`)
 * - Bulbul v3 Text-to-Speech (`bulbul:v3` with official speakers: `aditya`, `simran`, `shubh`, `priya`, etc.)
 *
 * API keys are NEVER hardcoded — resolved exclusively from request header `x-sarvam-api-key`,
 * user-saved encrypted store, or `process.env.SARVAM_API_KEY`.
 */

import { safeFetchPublicUrl } from './securityShield.ts';

export const SARVAM_CHAT_ENDPOINT = 'https://api.sarvam.ai/v2/chat/completions';
export const SARVAM_MODELS_ENDPOINT = 'https://api.sarvam.ai/v2/models';
export const SARVAM_STT_ENDPOINT = 'https://api.sarvam.ai/speech-to-text';
export const SARVAM_TTS_ENDPOINT = 'https://api.sarvam.ai/text-to-speech';

export type SarvamModelOrigin = 'sarvam-native' | 'hosted-open-weight';

// Sarvam's own text-only conversational/reasoning models
export const SARVAM_NATIVE_CHAT_MODELS = [
  'sarvam-105b',
  'sarvam-105b-conversations',
] as const;

// Third-party open-weight models hosted on Sarvam Token Factory infrastructure
export const SARVAM_HOSTED_OPEN_WEIGHT_MODELS = [
  'gemma4',
  'glm5.3',
  'glm5.3-flash',
  'deepseekv4.1-flash-1017',
] as const;

// Official chat models served via Sarvam's /v2/chat/completions endpoint
export const SARVAM_OFFICIAL_SERVED_CHAT_MODELS = [
  ...SARVAM_NATIVE_CHAT_MODELS,
  ...SARVAM_HOSTED_OPEN_WEIGHT_MODELS,
] as const;

// User-selectable Sarvam chat models exposed in OmniAgent's selector
export const SARVAM_CHAT_MODELS = [
  'sarvam-105b',
  'sarvam-105b-conversations',
  'gemma4',
] as const;

// Only hosted Gemma 4 supports base64 image payloads on Sarvam chat completions
export const SARVAM_VISION_MODELS = ['gemma4'] as const;

export interface SarvamModelMetadata {
  id: string;
  supported: boolean;
  origin: SarvamModelOrigin | null;
  supportsVision: boolean;
  endpoint: typeof SARVAM_CHAT_ENDPOINT;
  ownerLabel: string;
}

export function getSarvamModelMetadata(modelId: string): SarvamModelMetadata {
  const normalized = String(modelId || '').trim();
  if ((SARVAM_NATIVE_CHAT_MODELS as readonly string[]).includes(normalized)) {
    return {
      id: normalized,
      supported: true,
      origin: 'sarvam-native',
      supportsVision: false,
      endpoint: SARVAM_CHAT_ENDPOINT,
      ownerLabel: 'Sarvam Native',
    };
  }
  if ((SARVAM_HOSTED_OPEN_WEIGHT_MODELS as readonly string[]).includes(normalized)) {
    return {
      id: normalized,
      supported: true,
      origin: 'hosted-open-weight',
      supportsVision: (SARVAM_VISION_MODELS as readonly string[]).includes(normalized),
      endpoint: SARVAM_CHAT_ENDPOINT,
      ownerLabel:
        normalized === 'gemma4'
          ? 'Hosted Open-Weight (Google Gemma 4 on Sarvam)'
          : 'Hosted Open-Weight on Sarvam',
    };
  }
  return {
    id: normalized,
    supported: false,
    origin: null,
    supportsVision: false,
    endpoint: SARVAM_CHAT_ENDPOINT,
    ownerLabel: 'Unsupported on Sarvam',
  };
}

export async function fetchSarvamServedModels(
  sarvamKey: string,
  timeoutMs: number = 8000
): Promise<{
  ok: boolean;
  endpoint: string;
  models: Array<{
    id: string;
    origin: SarvamModelOrigin;
    supportsVision: boolean;
    selectableInChat: boolean;
    ownedBy?: string;
  }>;
  nativeModels: string[];
  hostedOpenWeightModels: string[];
  statusCode?: number;
  error?: string;
}> {
  if (!sarvamKey) {
    return {
      ok: false,
      endpoint: SARVAM_MODELS_ENDPOINT,
      models: [],
      nativeModels: [],
      hostedOpenWeightModels: [],
      error: 'Sarvam API key is not configured',
    };
  }
  try {
    const res = await fetch(SARVAM_MODELS_ENDPOINT, {
      method: 'GET',
      headers: {
        'api-subscription-key': sarvamKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(Math.max(2000, timeoutMs)),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      return {
        ok: false,
        endpoint: SARVAM_MODELS_ENDPOINT,
        models: [],
        nativeModels: [],
        hostedOpenWeightModels: [],
        statusCode: res.status,
        error: `Sarvam /v2/models HTTP ${res.status}: ${errTxt.slice(0, 120)}`,
      };
    }
    const payload = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: unknown; model?: unknown; owned_by?: unknown }>;
      models?: Array<{ id?: unknown; model?: unknown; owned_by?: unknown }>;
    };
    const rawList = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
      ? payload.models
      : [];
    const models = rawList
      .map((entry) => {
        const id = String(entry?.id || entry?.model || '').trim();
        if (!id) return null;
        const ownedBy = typeof entry?.owned_by === 'string' ? entry.owned_by : undefined;
        const known = getSarvamModelMetadata(id);
        const inferredOrigin: SarvamModelOrigin =
          known.origin ||
          (id.toLowerCase().startsWith('sarvam') || (ownedBy && /sarvam/i.test(ownedBy))
            ? 'sarvam-native'
            : 'hosted-open-weight');
        return {
          id,
          origin: inferredOrigin,
          supportsVision: known.supportsVision,
          selectableInChat: (SARVAM_CHAT_MODELS as readonly string[]).includes(id),
          ownedBy,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    return {
      ok: true,
      endpoint: SARVAM_MODELS_ENDPOINT,
      models,
      nativeModels: models.filter((m) => m.origin === 'sarvam-native').map((m) => m.id),
      hostedOpenWeightModels: models.filter((m) => m.origin === 'hosted-open-weight').map((m) => m.id),
      statusCode: 200,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      endpoint: SARVAM_MODELS_ENDPOINT,
      models: [],
      nativeModels: [],
      hostedOpenWeightModels: [],
      error: err instanceof Error ? err.message : 'Failed to fetch Sarvam served model list',
    };
  }
}

export const SARVAM_STT_MODELS = ['saaras:v4', 'saarika:v2.5'] as const;
export const SARVAM_TTS_MODEL = 'bulbul:v3';

/**
 * Official Sarvam AI `bulbul:v3` named speaker catalog (verified from docs.sarvam.ai).
 * Legacy `bulbul:v2` names (`anushka`, `abhilash`, etc.) are rejected by `bulbul:v3`.
 */
export const SARVAM_BULBUL_V3_SPEAKERS = [
  'shubh',
  'aditya',
  'simran',
  'ritu',
  'priya',
  'neha',
  'pooja',
  'kavya',
  'ishita',
  'shreya',
  'roopa',
  'tanya',
  'shruti',
  'suhani',
  'kavitha',
  'rupali',
  'amelia',
  'sophia',
  'rahul',
  'rohan',
  'amit',
  'dev',
  'ratan',
  'varun',
  'manan',
  'sumit',
  'kabir',
  'aayan',
  'ashutosh',
  'advait',
  'anand',
  'tarun',
  'sunny',
  'mani',
  'gokul',
  'vijay',
  'mohit',
  'rehan',
  'soham',
] as const;

export type SarvamSpeaker = (typeof SARVAM_BULBUL_V3_SPEAKERS)[number];
export type SarvamLanguageCode = 'hi-IN' | 'en-IN' | 'bn-IN' | 'ta-IN' | 'te-IN' | 'mr-IN' | 'gu-IN' | 'kn-IN' | 'ml-IN' | 'pa-IN' | 'od-IN';

const SARVAM_SPEAKER_SET = new Set<string>(SARVAM_BULBUL_V3_SPEAKERS);

/** Friendly/legacy aliases mapped cleanly to valid `bulbul:v3` speakers */
const SARVAM_LEGACY_SPEAKER_ALIASES: Record<string, SarvamSpeaker> = {
  anushka: 'simran',
  abhilash: 'aditya',
  seema: 'simran',
  sima: 'simran',
  manisha: 'priya',
  vidya: 'ritu',
  arya: 'kavya',
  karun: 'rahul',
  hitesh: 'shubh',
  meera: 'pooja',
  pavithra: 'kavitha',
  maitreyi: 'shreya',
  arvind: 'aditya',
  amol: 'amit',
  amartya: 'dev',
};

export function isSarvamSpeakerId(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const cleaned = value.trim().toLowerCase().replace(/^sarvam:/, '');
  return SARVAM_SPEAKER_SET.has(cleaned) || Object.prototype.hasOwnProperty.call(SARVAM_LEGACY_SPEAKER_ALIASES, cleaned);
}

export function normalizeSarvamSpeaker(value: unknown): SarvamSpeaker | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().toLowerCase().replace(/^sarvam:/, '');
  if (!cleaned) return null;
  if (SARVAM_SPEAKER_SET.has(cleaned)) return cleaned as SarvamSpeaker;
  if (Object.prototype.hasOwnProperty.call(SARVAM_LEGACY_SPEAKER_ALIASES, cleaned)) {
    return (Object.getOwnPropertyDescriptor(SARVAM_LEGACY_SPEAKER_ALIASES, cleaned)?.value as SarvamSpeaker) ?? null;
  }
  return null;
}

const MALE_VOICE_NAMES = new Set([
  'fenrir',
  'puck',
  'charon',
  'orus',
  'alnilam',
  'algenib',
  'rasalgethi',
  'schedar',
  'zubenelgenubi',
  'achird',
  'sadachbia',
  'sadaltager',
  'enceladus',
  'iapetus',
  'umbriel',
  'algieba',
  'abhilash',
  'aditya',
  'shubh',
  'rahul',
  'rohan',
  'amit',
  'dev',
  'ratan',
  'varun',
  'manan',
  'sumit',
  'kabir',
  'aayan',
  'ashutosh',
  'advait',
  'anand',
  'tarun',
  'sunny',
  'mani',
  'gokul',
  'vijay',
  'mohit',
  'rehan',
  'soham',
]);

const SARVAM_STT_LANGUAGE_MAP: Record<string, string> = {
  hi: 'hi-IN',
  'hi-in': 'hi-IN',
  hindi: 'hi-IN',
  hinglish: 'hi-IN',
  en: 'en-IN',
  'en-in': 'en-IN',
  'en-us': 'en-IN',
  'en-gb': 'en-IN',
  english: 'en-IN',
  bn: 'bn-IN',
  'bn-in': 'bn-IN',
  ta: 'ta-IN',
  'ta-in': 'ta-IN',
  te: 'te-IN',
  'te-in': 'te-IN',
  mr: 'mr-IN',
  'mr-in': 'mr-IN',
  gu: 'gu-IN',
  'gu-in': 'gu-IN',
  kn: 'kn-IN',
  'kn-in': 'kn-IN',
  ml: 'ml-IN',
  'ml-in': 'ml-IN',
  pa: 'pa-IN',
  'pa-in': 'pa-IN',
  or: 'od-IN',
  od: 'od-IN',
  'od-in': 'od-IN',
};

function isEmptyOrPlaceholderSarvamKey(val: unknown): boolean {
  if (typeof val !== 'string') return true;
  const cleaned = val.trim();
  if (!cleaned || cleaned.includes('•') || /\*{3,}/.test(cleaned)) return true;
  const lower = cleaned.toLowerCase();
  return (
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'none' ||
    cleaned.startsWith('[REDACTED') ||
    lower.includes('placeholder') ||
    lower.includes('changeme') ||
    lower.includes('your_') ||
    lower.endsWith('_here') ||
    /^<[^>]+>$/.test(cleaned)
  );
}

export function resolveSarvamApiKey(customKey?: unknown): string {
  if (typeof customKey === 'string' && !isEmptyOrPlaceholderSarvamKey(customKey)) {
    const k = customKey.trim();
    if (k.length > 5) {
      return k;
    }
  }
  const envKey = String(process.env.SARVAM_API_KEY || '').trim();
  if (!isEmptyOrPlaceholderSarvamKey(envKey) && envKey.length > 5) {
    return envKey;
  }
  return '';
}

export function isIndianRegionalLanguageHint(text: string = '', preferredLanguage: string = 'auto'): boolean {
  const lang = String(preferredLanguage || '').trim().toLowerCase();
  if (
    lang &&
    lang !== 'auto' &&
    /^(?:hi|bn|ta|te|mr|gu|kn|ml|pa|or|od|as|ur|hinglish|en-in)(?:[-_]|$)/i.test(lang)
  ) {
    return true;
  }
  // Devanagari, Bengali, Gurmukhi, Gujarati, Oriya, Tamil, Telugu, Kannada, Malayalam scripts
  return /[\u0900-\u0D7F]/.test(text);
}

export function normalizeSarvamSttLanguageCode(language?: string): string {
  const raw = String(language || '').trim().toLowerCase();
  if (!raw || raw === 'auto' || raw === 'unknown') return 'unknown';
  const direct = Object.getOwnPropertyDescriptor(SARVAM_STT_LANGUAGE_MAP, raw)?.value;
  if (typeof direct === 'string') return direct;
  const base = raw.split(/[-_]/)[0];
  const mappedBase = Object.getOwnPropertyDescriptor(SARVAM_STT_LANGUAGE_MAP, base)?.value;
  return typeof mappedBase === 'string' ? mappedBase : 'unknown';
}

export function resolveSarvamTtsParams(
  text: string,
  preferredLanguage?: string,
  voiceName?: string,
  explicitSpeaker?: string
): {
  target_language_code: SarvamLanguageCode;
  speaker: SarvamSpeaker;
  model: 'bulbul:v3';
  sanitizedText: string;
} {
  const cleanText = String(text || '').trim().slice(0, 1000);
  const langLower = String(preferredLanguage || '').trim().toLowerCase();
  const hasDevanagari = /[\u0900-\u097F]/.test(cleanText);
  const hasHinglishTokens = /\b(?:namaste|kaise|kya|haan|nahi|shukriya|batao|bataiye|dost|mitra|tattva|vajra|mera|aap|theek)\b/i.test(
    cleanText
  );

  let target_language_code: SarvamLanguageCode = 'en-IN';
  if (/^bn/i.test(langLower) || /[\u0980-\u09FF]/.test(cleanText)) target_language_code = 'bn-IN';
  else if (/^ta/i.test(langLower) || /[\u0B80-\u0BFF]/.test(cleanText)) target_language_code = 'ta-IN';
  else if (/^te/i.test(langLower) || /[\u0C00-\u0C7F]/.test(cleanText)) target_language_code = 'te-IN';
  else if (/^mr/i.test(langLower)) target_language_code = 'mr-IN';
  else if (/^gu/i.test(langLower) || /[\u0A80-\u0AFF]/.test(cleanText)) target_language_code = 'gu-IN';
  else if (/^kn/i.test(langLower) || /[\u0C80-\u0CFF]/.test(cleanText)) target_language_code = 'kn-IN';
  else if (/^ml/i.test(langLower) || /[\u0D00-\u0D7F]/.test(cleanText)) target_language_code = 'ml-IN';
  else if (/^pa/i.test(langLower) || /[\u0A00-\u0A7F]/.test(cleanText)) target_language_code = 'pa-IN';
  else if (/^(?:or|od)/i.test(langLower) || /[\u0B00-\u0B7F]/.test(cleanText)) target_language_code = 'od-IN';
  else if (
    langLower.startsWith('hi') ||
    langLower === 'hindi' ||
    langLower === 'hinglish' ||
    hasDevanagari ||
    hasHinglishTokens
  ) {
    target_language_code = 'hi-IN';
  }

  let speaker: SarvamSpeaker = 'simran';
  const normalizedExplicit = normalizeSarvamSpeaker(explicitSpeaker);
  const normalizedVoice = normalizeSarvamSpeaker(voiceName);
  if (normalizedExplicit) {
    speaker = normalizedExplicit;
  } else if (normalizedVoice) {
    speaker = normalizedVoice;
  } else {
    const lowerVoice = String(voiceName || '').trim().toLowerCase().replace(/^sarvam:/, '');
    if (MALE_VOICE_NAMES.has(lowerVoice)) {
      speaker = 'aditya';
    }
  }

  return {
    target_language_code,
    speaker,
    model: 'bulbul:v3',
    sanitizedText: cleanText,
  };
}

export interface SarvamChatContentPart {
  type?: string;
  text?: string;
  image_url?: string | { url?: string; detail?: string };
  [key: string]: unknown;
}

export async function callSarvamChatCompletion(params: {
  sarvamKey: string;
  model?: string;
  messages: Array<{ role: string; content: string | SarvamChatContentPart[] | null }>;
  stream?: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  reasoningEffort?: 'none' | 'low' | 'medium' | 'high';
  signal?: AbortSignal;
  imageFetchFn?: typeof safeFetchPublicUrl;
}): Promise<Response> {
  const model = (params.model || SARVAM_CHAT_MODELS[0]).trim();
  const modelMeta = getSarvamModelMetadata(model);
  if (!modelMeta.supported) {
    throw new Error(`Unsupported Sarvam chat model "${model}".`);
  }
  const hasImagePayload = params.messages.some(
    (m) =>
      Array.isArray(m?.content) &&
      m.content.some((part) => part?.type === 'image_url' || Boolean(part?.image_url))
  );
  if (hasImagePayload && !modelMeta.supportsVision) {
    throw new Error(
      `Sarvam model "${model}" (${modelMeta.origin}) is text-only and does not support image payloads.`
    );
  }
  const normalizedMessages = await Promise.all(
    params.messages.map(async (msg) => {
      if (!Array.isArray(msg?.content)) return msg;
      const convertedParts = await Promise.all(
        msg.content.map(async (part): Promise<SarvamChatContentPart> => {
          const isImg = part?.type === 'image_url' || Boolean(part?.image_url);
          if (!isImg) return part;
          const rawUrl = typeof part.image_url === 'string' ? part.image_url : String(part.image_url?.url || '').trim();
          if (!rawUrl || /^data:image\//i.test(rawUrl)) return part;
          if (/^https?:\/\//i.test(rawUrl)) {
            const imgRes = await (params.imageFetchFn ?? safeFetchPublicUrl)(rawUrl, {}, { timeoutMs: 10000, maxResponseBytes: 8 * 1024 * 1024 });
            if (!imgRes.ok) {
              throw new Error(`Sarvam gemma4 image download failed with HTTP ${imgRes.status}`);
            }
            const rawContentType = String(imgRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
            const mime = /^image\/(png|jpeg|jpg|webp|gif)$/i.test(rawContentType)
              ? rawContentType === 'image/jpg'
                ? 'image/jpeg'
                : rawContentType
              : 'image/jpeg';
            const buf = Buffer.from(await imgRes.arrayBuffer());
            const dataUri = `data:${mime};base64,${buf.toString('base64')}`;
            return {
              ...part,
              type: 'image_url',
              image_url:
                typeof part.image_url === 'object' && part.image_url !== null
                  ? { ...part.image_url, url: dataUri }
                  : { url: dataUri },
            };
          }
          throw new Error(`Sarvam model "${model}" requires base64 data:image/... URIs for image inputs.`);
        })
      );
      return { ...msg, content: convertedParts };
    })
  );

  const controller = new AbortController();
  const timeoutMs = Math.max(2000, params.timeoutMs ?? 45000);
  const timer = setTimeout(() => controller.abort(new Error(`Sarvam timeout (${timeoutMs}ms)`)), timeoutMs);

  const onExternalAbort = () => controller.abort(params.signal?.reason || new Error('Aborted'));
  if (params.signal) {
    if (params.signal.aborted) {
      controller.abort(params.signal.reason);
    } else {
      params.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    return await fetch(SARVAM_CHAT_ENDPOINT, {
      method: 'POST',
      headers: {
        'api-subscription-key': params.sarvamKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: normalizedMessages,
        stream: Boolean(params.stream),
        temperature: params.temperature ?? 0.65,
        max_tokens: params.maxTokens ?? 4096,
        ...(params.reasoningEffort ? { reasoning_effort: params.reasoningEffort } : {}),
      }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function transcribeWithSarvamStt(
  audioBuffer: Buffer,
  sarvamKey: string,
  audioMime: string = 'audio/webm',
  language?: string
): Promise<{ text: string; modelId: string; engine: string; languageCode: string } | null> {
  if (!sarvamKey || !audioBuffer || audioBuffer.length === 0) return null;

  let ext = 'webm';
  if (audioMime.includes('wav')) ext = 'wav';
  else if (audioMime.includes('mp4') || audioMime.includes('m4a')) ext = 'mp4';
  else if (audioMime.includes('ogg')) ext = 'ogg';
  else if (audioMime.includes('mpeg') || audioMime.includes('mp3')) ext = 'mp3';

  const langCode = normalizeSarvamSttLanguageCode(language);

  for (const sttModel of SARVAM_STT_MODELS) {
    try {
      const formData = new FormData();
      const blob = new Blob([new Uint8Array(audioBuffer)], { type: audioMime || 'audio/webm' });
      formData.append('file', blob, `audio.${ext}`);
      formData.append('model', sttModel);
      formData.append('language_code', langCode);
      if (sttModel === 'saaras:v4') {
        formData.append('mode', 'transcribe');
      }

      const res = await fetch(SARVAM_STT_ENDPOINT, {
        method: 'POST',
        headers: {
          'api-subscription-key': sarvamKey,
        },
        body: formData,
        signal: AbortSignal.timeout(15000),
      });

      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          transcript?: unknown;
          text?: unknown;
          language_code?: unknown;
        };
        const transcript = String(data?.transcript || data?.text || '').trim();
        if (transcript) {
          return {
            text: transcript,
            modelId: sttModel,
            engine: `Sarvam ${sttModel === 'saaras:v4' ? 'Saaras v4' : 'Saarika v2.5'} STT`,
            languageCode: String(data?.language_code || langCode),
          };
        }
      } else {
        const errBody = await res.text().catch(() => '');
        // On auth/quota errors (401/402/403/429), fail cleanly to allow cross-provider cascade
        if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
          throw new Error(`Sarvam STT HTTP ${res.status}: ${errBody.slice(0, 120)}`);
        }
        // On 400/404/422, try backup STT model `saarika:v2.5`
        if (sttModel === SARVAM_STT_MODELS[SARVAM_STT_MODELS.length - 1]) {
          throw new Error(`Sarvam STT HTTP ${res.status}: ${errBody.slice(0, 120)}`);
        }
      }
    } catch (err) {
      if (sttModel === SARVAM_STT_MODELS[SARVAM_STT_MODELS.length - 1]) {
        throw err;
      }
    }
  }

  return null;
}

export async function synthesizeWithSarvamBulbulTts(
  text: string,
  sarvamKey: string,
  options: {
    preferredLanguage?: string;
    voiceName?: string;
    speaker?: string;
  } = {}
): Promise<{
  audioBase64: string;
  mimeType: string;
  engine: string;
  modelId: string;
  speaker: SarvamSpeaker;
  languageCode: SarvamLanguageCode;
} | null> {
  if (!sarvamKey || !text || !text.trim()) return null;

  const params = resolveSarvamTtsParams(
    text,
    options.preferredLanguage,
    options.voiceName,
    options.speaker
  );
  if (!params.sanitizedText) return null;

  const callSarvamOnce = async (speakerId: SarvamSpeaker) => {
    const payload: Record<string, unknown> = {
      text: params.sanitizedText,
      target_language_code: params.target_language_code,
      model: params.model,
      speaker: speakerId,
      pace: 1.0,
    };
    const res = await fetch(SARVAM_TTS_ENDPOINT, {
      method: 'POST',
      headers: {
        'api-subscription-key': sarvamKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(14000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false as const, status: res.status, errText };
    }

    const data = (await res.json().catch(() => ({}))) as { audios?: unknown[] };
    const audioBase64 =
      Array.isArray(data?.audios) && typeof data.audios[0] === 'string'
        ? data.audios[0].trim()
        : '';

    if (!audioBase64) {
      return { ok: false as const, status: 502, errText: 'empty audio payload' };
    }

    return { ok: true as const, audioBase64, speaker: speakerId };
  };

  let attempt = await callSarvamOnce(params.speaker);
  // If API rejects a specific speaker with HTTP 400, retry once with official default `shubh`
  if (!attempt.ok && attempt.status === 400 && /speaker/i.test(attempt.errText) && params.speaker !== 'shubh') {
    attempt = await callSarvamOnce('shubh');
  }

  if (!attempt.ok) {
    throw new Error(`Sarvam Bulbul TTS HTTP ${attempt.status}: ${attempt.errText.slice(0, 140)}`);
  }

  return {
    audioBase64: attempt.audioBase64,
    mimeType: 'audio/wav',
    engine: `Sarvam Bulbul v3 (${attempt.speaker})`,
    modelId: SARVAM_TTS_MODEL,
    speaker: attempt.speaker,
    languageCode: params.target_language_code,
  };
}
