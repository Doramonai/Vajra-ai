/**
 * Server-side Google Cloud Speech-to-Text V2 (Chirp 3) Provider Module.
 *
 * Security & privacy invariants:
 * - Reads credentials ONLY from server-side environment variables.
 * - Never logs raw audio bytes, base64 payloads, private transcripts, API keys, or OAuth tokens.
 * - Validates audio size, MIME type, and optional duration bounds before calling upstream.
 * - Enforces request timeouts and rejects empty transcripts so the caller can cascade cleanly.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeSttLanguageCode } from '../../lib/sttLanguages.ts';

export const MAX_SYNC_STT_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB (Google STT V2 sync limit)
export const MAX_SYNC_STT_DURATION_SECONDS = 60;
export const DEFAULT_STT_TIMEOUT_MS = 15000;

export const ALLOWED_STT_AUDIO_MIMES = new Set<string>([
  'audio/webm',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/flac',
  'audio/aac',
]);

export interface GoogleCloudSttConfig {
  configured: boolean;
  projectId: string;
  location: string;
  model: string;
  authMode: 'service_account_json' | 'api_key' | 'adc_file' | 'none';
  apiKey?: string;
  serviceAccount?: {
    client_email: string;
    private_key: string;
    token_uri?: string;
    project_id?: string;
  };
}

export interface GoogleCloudSttInput {
  audioBuffer: Buffer;
  audioMime: string;
  language?: string;
  durationSec?: number;
  diarize?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface GoogleCloudSttResult {
  text: string;
  engine: string;
  provider: 'google-cloud-stt-v2';
  modelId: string;
  detectedLanguageCode: string | null;
  confidence: number | null;
  latencyMs: number;
  lowConfidence: boolean;
}

export type GoogleCloudSttErrorCode =
  | 'NOT_CONFIGURED'
  | 'INVALID_AUDIO'
  | 'AUDIO_TOO_LARGE'
  | 'DURATION_TOO_LONG'
  | 'UNSUPPORTED_MIME'
  | 'AUTH_FAILED'
  | 'RATE_LIMITED'
  | 'UNSUPPORTED_LANGUAGE'
  | 'TIMEOUT'
  | 'EMPTY_TRANSCRIPT'
  | 'UPSTREAM_ERROR';

export class GoogleCloudSttError extends Error {
  readonly code: GoogleCloudSttErrorCode;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(
    code: GoogleCloudSttErrorCode,
    message: string,
    opts?: { status?: number; retryable?: boolean }
  ) {
    super(message);
    this.name = 'GoogleCloudSttError';
    this.code = code;
    this.status = opts?.status;
    this.retryable = opts?.retryable ?? true;
  }
}

interface CachedAccessToken {
  token: string;
  expiresAtMs: number;
  cacheKey: string;
}

let cachedAccessToken: CachedAccessToken | null = null;

function sanitizeBaseMime(mime?: string | null): string {
  return String(mime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Validates audio format, size, and duration constraints prior to invoking any
 * upstream speech recognition provider.
 */
export function validateSttAudioRequest(params: {
  audioBuffer: Buffer;
  audioMime: string;
  durationSec?: number;
}): { ok: true; normalizedMime: string } | { ok: false; code: GoogleCloudSttErrorCode; error: string } {
  const { audioBuffer, audioMime, durationSec } = params;
  if (!Buffer.isBuffer(audioBuffer) || audioBuffer.length === 0) {
    return { ok: false, code: 'INVALID_AUDIO', error: 'Audio payload is empty or invalid.' };
  }
  if (audioBuffer.length > MAX_SYNC_STT_AUDIO_BYTES) {
    return {
      ok: false,
      code: 'AUDIO_TOO_LARGE',
      error: `Audio exceeds ${Math.round(MAX_SYNC_STT_AUDIO_BYTES / (1024 * 1024))} MB limit for instant transcription.`,
    };
  }
  const normalizedMime = sanitizeBaseMime(audioMime);
  if (!ALLOWED_STT_AUDIO_MIMES.has(normalizedMime)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_MIME',
      error: `Unsupported audio format: ${normalizedMime || 'unknown'}.`,
    };
  }
  if (typeof durationSec === 'number' && Number.isFinite(durationSec)) {
    if (durationSec < 0) {
      return { ok: false, code: 'INVALID_AUDIO', error: 'Audio duration must be non-negative.' };
    }
    if (durationSec > MAX_SYNC_STT_DURATION_SECONDS) {
      return {
        ok: false,
        code: 'DURATION_TOO_LONG',
        error: `Audio duration exceeds ${MAX_SYNC_STT_DURATION_SECONDS} seconds for instant transcription.`,
      };
    }
  }
  return { ok: true, normalizedMime };
}

function parseServiceAccountJson(raw: string): GoogleCloudSttConfig['serviceAccount'] | null {
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.client_email === 'string' &&
      typeof parsed.private_key === 'string' &&
      parsed.client_email.includes('@') &&
      parsed.private_key.includes('BEGIN')
    ) {
      return {
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
        token_uri:
          typeof parsed.token_uri === 'string' && parsed.token_uri.startsWith('https://')
            ? parsed.token_uri
            : 'https://oauth2.googleapis.com/token',
        project_id: typeof parsed.project_id === 'string' ? parsed.project_id : undefined,
      };
    }
  } catch {
    // Ignore malformed JSON; caller treats as unconfigured.
  }
  return null;
}

/**
 * Resolves Google Cloud Speech-to-Text V2 configuration from server env vars.
 * Never falls back to browser-exposed env variables.
 */
export function resolveGoogleCloudSttConfig(
  env: NodeJS.ProcessEnv = process.env
): GoogleCloudSttConfig {
  const location = String(env.GOOGLE_CLOUD_STT_LOCATION || 'us').trim().toLowerCase() || 'us';
  const model = String(env.GOOGLE_CLOUD_STT_MODEL || 'chirp_3').trim() || 'chirp_3';
  const envProjectId = String(env.GOOGLE_CLOUD_PROJECT_ID || env.GCLOUD_PROJECT || '').trim();
  const apiKey = String(env.GOOGLE_CLOUD_SPEECH_API_KEY || '').trim();

  const rawJson = String(env.GOOGLE_CLOUD_SPEECH_CREDENTIALS_JSON || '').trim();
  if (rawJson) {
    const sa = parseServiceAccountJson(rawJson);
    const projectId = envProjectId || sa?.project_id || '';
    if (sa && projectId) {
      return {
        configured: true,
        projectId,
        location,
        model,
        authMode: 'service_account_json',
        serviceAccount: sa,
      };
    }
  }

  const adcPath = String(env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (adcPath && !adcPath.includes('\0')) {
    try {
      const resolvedAdcPath = path.resolve(adcPath);
      if (
        resolvedAdcPath.toLowerCase().endsWith('.json') &&
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- GOOGLE_APPLICATION_CREDENTIALS resolved & checked for .json + no null bytes
        fs.existsSync(resolvedAdcPath)
      ) {
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- path validated above
        const sa = parseServiceAccountJson(fs.readFileSync(resolvedAdcPath, 'utf8'));
        const projectId = envProjectId || sa?.project_id || '';
        if (sa && projectId) {
          return {
            configured: true,
            projectId,
            location,
            model,
            authMode: 'adc_file',
            serviceAccount: sa,
          };
        }
      }
    } catch {
      // File unreadable — fall through cleanly.
    }
  }

  if (apiKey && envProjectId) {
    return {
      configured: true,
      projectId: envProjectId,
      location,
      model,
      authMode: 'api_key',
      apiKey,
    };
  }

  return {
    configured: false,
    projectId: envProjectId,
    location,
    model,
    authMode: 'none',
  };
}

export function clearGoogleCloudSttTokenCacheForTests(): void {
  cachedAccessToken = null;
}

async function getServiceAccountAccessToken(
  serviceAccount: NonNullable<GoogleCloudSttConfig['serviceAccount']>,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const cacheKey = serviceAccount.client_email;
  if (
    cachedAccessToken &&
    cachedAccessToken.cacheKey === cacheKey &&
    cachedAccessToken.expiresAtMs > Date.now() + 60_000
  ) {
    return cachedAccessToken.token;
  }

  const tokenUri = serviceAccount.token_uri || 'https://oauth2.googleapis.com/token';
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(serviceAccount.private_key));
  const assertion = `${signingInput}.${signature}`;

  const tokenRes = await fetchImpl(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(Math.min(timeoutMs, 8000)),
  });

  if (!tokenRes.ok) {
    throw new GoogleCloudSttError(
      'AUTH_FAILED',
      `Google Cloud OAuth token exchange failed (HTTP ${tokenRes.status}).`,
      { status: tokenRes.status, retryable: tokenRes.status >= 500 }
    );
  }

  const tokenJson = (await tokenRes.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
  } | null;

  if (!tokenJson?.access_token) {
    throw new GoogleCloudSttError(
      'AUTH_FAILED',
      'Google Cloud OAuth token response did not include an access token.',
      { retryable: false }
    );
  }

  const expiresInMs = Math.max(60, Number(tokenJson.expires_in || 3600)) * 1000;
  cachedAccessToken = {
    token: tokenJson.access_token,
    expiresAtMs: Date.now() + expiresInMs,
    cacheKey,
  };
  return tokenJson.access_token;
}

export function buildGoogleCloudSttEndpoint(projectId: string, location: string): string {
  const safeLocation = encodeURIComponent(location);
  const safeProject = encodeURIComponent(projectId);
  const host = location === 'global' ? 'speech.googleapis.com' : `${location}-speech.googleapis.com`;
  return `https://${host}/v2/projects/${safeProject}/locations/${safeLocation}/recognizers/_:recognize`;
}

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!external) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([external, timeoutSignal]);
  }
  return external;
}

/**
 * Calls Google Cloud Speech-to-Text V2 (`chirp_3` by default) to transcribe audio.
 * Preserves the original spoken language (does NOT translate) and enables automatic
 * punctuation and natural sentence boundaries.
 */
export async function transcribeWithGoogleCloudSttV2(
  input: GoogleCloudSttInput,
  deps?: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    configOverride?: GoogleCloudSttConfig;
  }
): Promise<GoogleCloudSttResult> {
  const t0 = Date.now();
  const config = deps?.configOverride || resolveGoogleCloudSttConfig(deps?.env);
  if (!config.configured) {
    throw new GoogleCloudSttError(
      'NOT_CONFIGURED',
      'Google Cloud Speech-to-Text V2 credentials are not configured on the server.',
      { retryable: false }
    );
  }

  const validation = validateSttAudioRequest({
    audioBuffer: input.audioBuffer,
    audioMime: input.audioMime,
    durationSec: input.durationSec,
  });
  if (!validation.ok) {
    throw new GoogleCloudSttError(validation.code, validation.error, {
      status: 400,
      retryable: false,
    });
  }

  const fetchImpl = deps?.fetchImpl || fetch;
  const timeoutMs = Math.max(2000, Math.min(30000, input.timeoutMs || DEFAULT_STT_TIMEOUT_MS));
  const normalizedLang = normalizeSttLanguageCode(input.language);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (config.authMode === 'api_key' && config.apiKey) {
    headers['x-goog-api-key'] = config.apiKey;
  } else if (config.serviceAccount) {
    const token = await getServiceAccountAccessToken(config.serviceAccount, fetchImpl, timeoutMs);
    headers.Authorization = `Bearer ${token}`;
  } else {
    throw new GoogleCloudSttError(
      'NOT_CONFIGURED',
      'No valid Google Cloud STT authentication method configured.',
      { retryable: false }
    );
  }

  const features: Record<string, unknown> = {
    enableAutomaticPunctuation: true,
  };
  if (input.diarize) {
    features.diarizationConfig = {};
  }

  const requestBody = {
    config: {
      model: config.model,
      languageCodes: [normalizedLang === 'auto' ? 'auto' : normalizedLang],
      autoDecodingConfig: {},
      features,
    },
    content: input.audioBuffer.toString('base64'),
  };

  const endpoint = buildGoogleCloudSttEndpoint(config.projectId, config.location);

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: combineSignals(timeoutMs, input.signal),
    });
  } catch (err: unknown) {
    const errObj = err && typeof err === 'object' ? (err as { name?: unknown; message?: unknown }) : null;
    const msg = String(errObj?.name || errObj?.message || '');
    if (msg.includes('Timeout') || msg.includes('Abort')) {
      throw new GoogleCloudSttError(
        'TIMEOUT',
        'Google Cloud Speech-to-Text V2 request timed out.',
        { retryable: true }
      );
    }
    throw new GoogleCloudSttError(
      'UPSTREAM_ERROR',
      'Failed to reach Google Cloud Speech-to-Text V2 endpoint.',
      { retryable: true }
    );
  }

  if (!response.ok) {
    const errPayload = (await response.json().catch(() => null)) as {
      error?: { message?: string; status?: string };
    } | null;
    const rawMsg = String(errPayload?.error?.message || '').slice(0, 200);
    if (response.status === 401 || response.status === 403) {
      throw new GoogleCloudSttError(
        'AUTH_FAILED',
        `Google Cloud STT V2 authentication failed (HTTP ${response.status}).`,
        { status: response.status, retryable: false }
      );
    }
    if (response.status === 429) {
      throw new GoogleCloudSttError(
        'RATE_LIMITED',
        'Google Cloud STT V2 quota or rate limit reached.',
        { status: 429, retryable: true }
      );
    }
    if (response.status === 400 && /language|locale/i.test(rawMsg)) {
      throw new GoogleCloudSttError(
        'UNSUPPORTED_LANGUAGE',
        `Language "${normalizedLang}" is not supported by ${config.model} in region "${config.location}".`,
        { status: 400, retryable: true }
      );
    }
    throw new GoogleCloudSttError(
      'UPSTREAM_ERROR',
      `Google Cloud STT V2 returned HTTP ${response.status}.`,
      { status: response.status, retryable: response.status >= 500 }
    );
  }

  const data = (await response.json().catch(() => null)) as {
    results?: Array<{
      languageCode?: string;
      alternatives?: Array<{ transcript?: string; confidence?: number }>;
    }>;
  } | null;

  const results = Array.isArray(data?.results) ? data!.results : [];
  const transcriptParts: string[] = [];
  const confidences: number[] = [];
  let detectedLanguageCode: string | null = null;

  for (const item of results) {
    if (!detectedLanguageCode && typeof item?.languageCode === 'string' && item.languageCode.trim()) {
      detectedLanguageCode = item.languageCode.trim();
    }
    const topAlt = item?.alternatives?.[0];
    const part = typeof topAlt?.transcript === 'string' ? topAlt.transcript.trim() : '';
    if (part) {
      transcriptParts.push(part);
    }
    if (typeof topAlt?.confidence === 'number' && Number.isFinite(topAlt.confidence)) {
      confidences.push(topAlt.confidence);
    }
  }

  const text = transcriptParts.join(' ').replace(/\s+/g, ' ').trim();
  if (!text) {
    throw new GoogleCloudSttError(
      'EMPTY_TRANSCRIPT',
      'Google Cloud STT V2 returned an empty transcript.',
      { retryable: true }
    );
  }

  const avgConfidence =
    confidences.length > 0
      ? Number((confidences.reduce((a, b) => a + b, 0) / confidences.length).toFixed(3))
      : null;
  const lowConfidence = avgConfidence !== null && avgConfidence < 0.72;

  return {
    text,
    engine: `Google Cloud STT V2 (${config.model})`,
    provider: 'google-cloud-stt-v2',
    modelId: config.model,
    detectedLanguageCode: detectedLanguageCode || (normalizedLang === 'auto' ? null : normalizedLang),
    confidence: avgConfidence,
    latencyMs: Date.now() - t0,
    lowConfidence,
  };
}
