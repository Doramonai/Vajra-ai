export const PRIMARY_LIVE_MODEL = 'gemini-live-1';
export const DUPLEX_LIVE_MODEL = 'gemini-live-duplex-1';
export const LIVE_TRANSLATE_MODEL = 'gemini-4-live-translate';
export const LIVE_TRANSCRIBE_MODEL = 'gemini-transcribe-live-1';
export const PRE_RECORDED_TRANSCRIBE_MODEL = 'gemini-transcribe-1';
export const FALLBACK_LIVE_MODEL = 'gemini-3.8-live';
export const BACKUP_LIVE_MODEL = 'gemini-3.8-live';
export const LEGACY_LIVE_TRANSCRIBE_FALLBACK = 'gemini-3.5-transcribe-live';

export const ALLOWED_LIVE_VOICES = [
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Aoede',
  'Zephyr',
  'Leda',
  'Orus',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat',
] as const;

export type AllowedLiveVoice = (typeof ALLOWED_LIVE_VOICES)[number];

const VOICE_CANONICAL_MAP = new Map<string, AllowedLiveVoice>(
  ALLOWED_LIVE_VOICES.map((v) => [v.toLowerCase(), v])
);

export const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_AUDIO_BASE64_CHARS = 512_000;
export const MAX_VIDEO_BASE64_CHARS = 1_500_000;
export const MAX_TEXT_CHARS = 16_000;
export const MAX_SYSTEM_INSTRUCTION_CHARS = 32_000;

const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

export type ValidatedLiveWsMessage =
  | { type: 'ping' }
  | { type: 'audioStreamEnd' }
  | {
      type: 'start';
      mode: 'voice' | 'transcribe';
      model: string;
      fallbackModel: string;
      voice: AllowedLiveVoice;
      systemInstruction?: string;
      resumeHandle?: string;
      customGeminiKey?: string;
      authToken?: string;
      hasMalformedAuthToken?: boolean;
      languageCodes?: string[];
      preferredLanguage?: string;
      modelCoercedFrom?: string;
      proactiveVision?: boolean;
    }
  | {
      type: 'audio';
      data: string;
      mimeType: string;
      approxBytes: number;
    }
  | {
      type: 'video';
      data: string;
      mimeType: string;
      approxBytes: number;
      proactiveVision?: boolean;
    }
  | {
      type: 'text';
      text: string;
    };

export type LiveWsValidationResult =
  | { ok: true; message: ValidatedLiveWsMessage }
  | { ok: false; reason: string };

export function normalizeLiveVoice(voice: unknown): AllowedLiveVoice {
  if (typeof voice === 'string') {
    const match = VOICE_CANONICAL_MAP.get(voice.trim().toLowerCase());
    if (match) return match;
  }
  return 'Kore';
}

export function normalizeLiveModel(
  model: unknown,
  mode: 'voice' | 'transcribe' = 'voice'
): {
  model: string;
  coercedFrom?: string;
} {
  if (mode === 'transcribe') {
    return { model: LIVE_TRANSCRIBE_MODEL };
  }
  if (typeof model !== 'string' || !model.trim()) {
    return { model: PRIMARY_LIVE_MODEL };
  }
  const trimmed = model.trim();
  if (trimmed === BACKUP_LIVE_MODEL) {
    return { model: BACKUP_LIVE_MODEL };
  }
  if (
    trimmed === PRIMARY_LIVE_MODEL ||
    trimmed === DUPLEX_LIVE_MODEL ||
    trimmed === LIVE_TRANSLATE_MODEL ||
    trimmed === LIVE_TRANSCRIBE_MODEL ||
    trimmed === PRE_RECORDED_TRANSCRIBE_MODEL ||
    trimmed === FALLBACK_LIVE_MODEL ||
    trimmed === 'gemini-3.8-live-extended-thinking' ||
    trimmed === LEGACY_LIVE_TRANSCRIBE_FALLBACK
  ) {
    return { model: trimmed };
  }
  // gemini-4-hydrogen is a standard generateContent model and does not expose BidiGenerateContent Live WS
  if (
    trimmed === 'gemini-4-hydrogen' ||
    (!trimmed.includes('live') && !trimmed.includes('native-audio') && !trimmed.includes('transcribe-live'))
  ) {
    return { model: PRIMARY_LIVE_MODEL, coercedFrom: trimmed };
  }
  return { model: trimmed };
}

export type LiveTransportKind = 'bidi_live' | 'interactions_live';

export interface LiveInteractionsCapability {
  featureFlagEnabled: boolean;
  sdkSupportsInteractions: boolean;
}

export interface LiveTransportResolution {
  model: string;
  transport: LiveTransportKind;
  coercedFrom?: string;
  coercionReason?: string;
}

export const DUPLEX_TOOL_TIMEOUT_MS = 19_000;
export const DUPLEX_SILENCE_INTERVAL_MS = 100;
export const DUPLEX_SILENCE_SAMPLE_COUNT = 1600; // 100ms of 16 kHz mono 16-bit PCM

/**
 * Generates base64-encoded 16 kHz mono 16-bit zero-PCM silence chunks
 * required by `gemini-live-duplex-1` WebSocket sessions during pauses and tool calls.
 */
export function createZeroPcmSilenceBase64(sampleCount: number = DUPLEX_SILENCE_SAMPLE_COUNT): string {
  const safeSamples = Number.isFinite(sampleCount) && sampleCount > 0 ? Math.floor(sampleCount) : DUPLEX_SILENCE_SAMPLE_COUNT;
  const zeroByteLen = safeSamples * 2;
  if (typeof Buffer !== 'undefined') {
    return Buffer.alloc(zeroByteLen).toString('base64');
  }
  return btoa('\0'.repeat(zeroByteLen));
}

/**
 * Pure BCP-47 locale check for English UI languages (`en`, `en-IN`, `en-US`, etc.).
 * Zero keyword lists or regex word-matching.
 */
export function isEnglishLiveLanguage(uiLanguage?: string | null): boolean {
  if (typeof uiLanguage !== 'string') return false;
  const normalized = uiLanguage.trim().toLowerCase().replace(/_/g, '-');
  return normalized === 'en' || normalized.startsWith('en-');
}

/**
 * Strict deterministic language-aware Live model priority:
 * - English (`en` / `en-*`): `gemini-live-duplex-1` FIRST when `duplexEnabled` is true,
 *   with `gemini-live-1` behind as fallback. When `!duplexEnabled`, `gemini-live-1` first without Duplex.
 * - Hindi or ANY non-English language (all other 35 locales): `gemini-live-1` FIRST;
 *   `gemini-live-duplex-1` is placed STRICTLY LAST as last-resort fallback.
 */
export function resolveLiveModelPriority(
  uiLanguage?: string | null,
  duplexEnabled?: boolean
): string[] {
  const isEnglish = isEnglishLiveLanguage(uiLanguage);
  if (isEnglish && duplexEnabled) {
    return [DUPLEX_LIVE_MODEL, PRIMARY_LIVE_MODEL, FALLBACK_LIVE_MODEL];
  }
  if (!isEnglish && duplexEnabled) {
    return [PRIMARY_LIVE_MODEL, FALLBACK_LIVE_MODEL, DUPLEX_LIVE_MODEL];
  }
  return [PRIMARY_LIVE_MODEL, FALLBACK_LIVE_MODEL];
}

const KNOWN_DUPLEX_STEP_EVENTS = new Set<string>([
  'step.start',
  'step.delta',
  'step.stop',
]);

/**
 * Safely ignores unrecognized `step.*` events emitted by `gemini-live-duplex-1`
 * so forward-compatible protocol additions never break an active voice session.
 */
export function shouldIgnoreDuplexStepEvent(eventType: unknown): boolean {
  if (typeof eventType !== 'string') return false;
  if (!eventType.startsWith('step.')) return false;
  return !KNOWN_DUPLEX_STEP_EVENTS.has(eventType);
}

/**
 * Builds the canonical `v1beta/interactions` creation payload for `gemini-live-duplex-1`.
 * Always sets `store: false` and targets `api_version: 'v1beta'`.
 */
export function buildDuplexInteractionCreateParams(input: {
  systemInstruction?: string;
  tools?: Array<{
    type: 'function';
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  }>;
  voice?: string;
}) {
  return {
    model: DUPLEX_LIVE_MODEL,
    api_version: 'v1beta' as const,
    store: false as const,
    response_modalities: ['audio'] as Array<'audio'>,
    ...(input.systemInstruction ? { system_instruction: input.systemInstruction } : {}),
    ...(input.tools && input.tools.length > 0 ? { tools: input.tools } : {}),
    ...(input.voice
      ? {
          generation_config: {
            speech_config: {
              voice: normalizeLiveVoice(input.voice),
            },
          },
        }
      : {}),
  };
}

/**
 * Runtime check verifying whether the active @google/genai client exposes
 * Live Interactions (`ai.interactions.connect`), which is required by
 * `gemini-live-duplex-1` and available on @google/genai >= 3.11.0.
 */
export function hasLiveInteractionsSdkSupport(aiClient: unknown): boolean {
  if (!aiClient || typeof aiClient !== 'object') return false;
  const interactions = (aiClient as { interactions?: { connect?: unknown } }).interactions;
  return typeof interactions?.connect === 'function';
}

export function isDuplexInteractionsAvailable(capability: LiveInteractionsCapability): boolean {
  return Boolean(capability.featureFlagEnabled && capability.sdkSupportsInteractions);
}

/**
 * Transport-aware resolver used when the server supports BOTH `v1beta` Live Interactions
 * (`gemini-live-duplex-1`) and legacy `BidiGenerateContent` (`gemini-live-1`).
 */
export function resolveLiveModelForTransport(input: {
  requestedModel: unknown;
  sessionMode: 'voice' | 'transcribe';
  duplexInteractionsEnabled: boolean;
  sdkSupportsInteractions: boolean;
}): LiveTransportResolution {
  if (input.sessionMode === 'transcribe') {
    return {
      model: LIVE_TRANSCRIBE_MODEL,
      transport: 'bidi_live',
    };
  }

  const normalized = normalizeLiveModel(input.requestedModel, input.sessionMode);
  if (normalized.model === DUPLEX_LIVE_MODEL) {
    if (
      isDuplexInteractionsAvailable({
        featureFlagEnabled: input.duplexInteractionsEnabled,
        sdkSupportsInteractions: input.sdkSupportsInteractions,
      })
    ) {
      return {
        model: DUPLEX_LIVE_MODEL,
        transport: 'interactions_live',
      };
    }
    const reason = !input.duplexInteractionsEnabled
      ? `${DUPLEX_LIVE_MODEL} requires DUPLEX_INTERACTIONS_ENABLED=true; falling back to ${PRIMARY_LIVE_MODEL}.`
      : `${DUPLEX_LIVE_MODEL} requires @google/genai Live Interactions transport (interactions.connect unavailable in current SDK); falling back to ${PRIMARY_LIVE_MODEL}.`;
    return {
      model: PRIMARY_LIVE_MODEL,
      transport: 'bidi_live',
      coercedFrom: DUPLEX_LIVE_MODEL,
      coercionReason: reason,
    };
  }

  return {
    model: normalized.model,
    transport: 'bidi_live',
    ...(normalized.coercedFrom ? { coercedFrom: normalized.coercedFrom } : {}),
  };
}

/**
 * Guarantees `gemini-live-duplex-1` NEVER enters the incompatible legacy
 * `BidiGenerateContent` (`ai.live.connect`) path. When called for legacy Bidi,
 * always coerces honestly to `PRIMARY_LIVE_MODEL` (`gemini-live-1`), while
 * keeping `gemini-live-1` and `gemini-4-live-translate` untouched.
 */
export function resolveLiveModelForBidiTransport(input: {
  requestedModel: unknown;
  sessionMode: 'voice' | 'transcribe';
  duplexInteractionsEnabled: boolean;
  sdkSupportsInteractions: boolean;
}): LiveTransportResolution & { transport: 'bidi_live' } {
  if (input.sessionMode === 'transcribe') {
    return {
      model: LIVE_TRANSCRIBE_MODEL,
      transport: 'bidi_live',
    };
  }

  const normalized = normalizeLiveModel(input.requestedModel, input.sessionMode);
  if (normalized.model === DUPLEX_LIVE_MODEL) {
    const interactionsReady = isDuplexInteractionsAvailable({
      featureFlagEnabled: input.duplexInteractionsEnabled,
      sdkSupportsInteractions: input.sdkSupportsInteractions,
    });
    const reason = !input.duplexInteractionsEnabled
      ? `${DUPLEX_LIVE_MODEL} requires DUPLEX_INTERACTIONS_ENABLED=true; coercing to ${PRIMARY_LIVE_MODEL} to prevent incompatible legacy BidiGenerateContent invocation.`
      : !input.sdkSupportsInteractions
        ? `${DUPLEX_LIVE_MODEL} requires @google/genai Live Interactions transport (interactions.connect unavailable in current SDK); coercing to ${PRIMARY_LIVE_MODEL}.`
        : `${DUPLEX_LIVE_MODEL} cannot use legacy BidiGenerateContent ai.live.connect(); coercing to ${PRIMARY_LIVE_MODEL} for legacy Bidi transport.`;
    return {
      model: PRIMARY_LIVE_MODEL,
      transport: 'bidi_live',
      coercedFrom: DUPLEX_LIVE_MODEL,
      coercionReason: interactionsReady ? reason : reason,
    };
  }

  return {
    model: normalized.model,
    transport: 'bidi_live',
    ...(normalized.coercedFrom ? { coercedFrom: normalized.coercedFrom } : {}),
  };
}

export function validateLiveWsClientMessage(raw: unknown): LiveWsValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'Message must be a JSON object.' };
  }

  const msg = raw as Record<string, unknown>;
  const type = msg.type;

  if (type === 'ping') {
    return { ok: true, message: { type: 'ping' } };
  }

  if (type === 'audioStreamEnd') {
    return { ok: true, message: { type: 'audioStreamEnd' } };
  }

  if (type === 'start') {
    const mode: 'voice' | 'transcribe' =
      msg.mode === 'transcribe' || msg.model === LIVE_TRANSCRIBE_MODEL ? 'transcribe' : 'voice';
    const normalizedModel = normalizeLiveModel(msg.model, mode);
    const fallbackModel =
      typeof msg.fallbackModel === 'string' && msg.fallbackModel.trim()
        ? msg.fallbackModel.trim()
        : FALLBACK_LIVE_MODEL;
    const voice = normalizeLiveVoice(msg.voice);
    const systemInstruction =
      typeof msg.systemInstruction === 'string'
        ? msg.systemInstruction.slice(0, MAX_SYSTEM_INSTRUCTION_CHARS)
        : undefined;
    const resumeHandle =
      typeof msg.resumeHandle === 'string' && msg.resumeHandle.trim().length > 0
        ? msg.resumeHandle.trim().slice(0, 2048)
        : undefined;
    const customGeminiKey =
      typeof msg.customGeminiKey === 'string' && msg.customGeminiKey.trim().length > 5
        ? msg.customGeminiKey.trim()
        : undefined;
    const hasExplicitAuthTokenField =
      Object.prototype.hasOwnProperty.call(msg, 'authToken') && msg.authToken !== undefined;
    const authToken =
      typeof msg.authToken === 'string' && msg.authToken.trim().length > 0
        ? msg.authToken.trim().slice(0, 4096)
        : undefined;
    const hasMalformedAuthToken = hasExplicitAuthTokenField && !authToken;
    const languageCodes = Array.isArray(msg.languageCodes)
      ? msg.languageCodes.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 8)
      : undefined;
    const preferredLanguage =
      typeof msg.preferredLanguage === 'string' && msg.preferredLanguage.trim().length > 0
        ? msg.preferredLanguage.trim().slice(0, 32)
        : undefined;

    return {
      ok: true,
      message: {
        type: 'start',
        mode,
        model: normalizedModel.model,
        fallbackModel,
        voice,
        systemInstruction,
        resumeHandle,
        customGeminiKey,
        authToken,
        ...(hasMalformedAuthToken ? { hasMalformedAuthToken: true } : {}),
        languageCodes,
        ...(preferredLanguage ? { preferredLanguage } : {}),
        modelCoercedFrom: normalizedModel.coercedFrom,
        ...(msg.proactiveVision === true ? { proactiveVision: true } : {}),
      },
    };
  }

  if (type === 'audio') {
    if (typeof msg.data !== 'string' || msg.data.length === 0) {
      return { ok: false, reason: 'Audio payload must be a non-empty base64 string.' };
    }
    const cleanData = msg.data.trim();
    if (cleanData.length > MAX_AUDIO_BASE64_CHARS) {
      return { ok: false, reason: 'Audio chunk exceeds maximum allowed size.' };
    }
    if (!BASE64_REGEX.test(cleanData)) {
      return { ok: false, reason: 'Audio payload contains invalid base64 characters.' };
    }
    const mimeType =
      typeof msg.mimeType === 'string' && msg.mimeType.trim().startsWith('audio/')
        ? msg.mimeType.trim()
        : 'audio/pcm;rate=16000';

    const padding = cleanData.endsWith('==') ? 2 : cleanData.endsWith('=') ? 1 : 0;
    const approxBytes = Math.max(0, Math.floor((cleanData.length * 3) / 4) - padding);
    if (approxBytes === 0) {
      return { ok: false, reason: 'Decoded audio chunk is empty.' };
    }

    return {
      ok: true,
      message: {
        type: 'audio',
        data: cleanData,
        mimeType,
        approxBytes,
      },
    };
  }

  // Support standard Gemini Live realtimeInput.mediaChunks and realtimeInput.video wire formats
  if (
    msg.realtimeInput &&
    typeof msg.realtimeInput === 'object' &&
    !Array.isArray(msg.realtimeInput)
  ) {
    const rt = msg.realtimeInput as Record<string, unknown>;
    const chunk =
      Array.isArray(rt.mediaChunks) && rt.mediaChunks.length > 0
        ? (rt.mediaChunks[0] as Record<string, unknown> | undefined)
        : rt.video && typeof rt.video === 'object' && !Array.isArray(rt.video)
          ? (rt.video as Record<string, unknown>)
          : undefined;

    if (chunk) {
      if (typeof chunk.data !== 'string' || chunk.data.length === 0) {
        return { ok: false, reason: 'realtimeInput video chunk data must be a non-empty base64 string.' };
      }
      const cleanData = chunk.data.trim();
      if (cleanData.length > MAX_VIDEO_BASE64_CHARS) {
        return { ok: false, reason: 'Video frame exceeds maximum allowed size.' };
      }
      if (!BASE64_REGEX.test(cleanData)) {
        return { ok: false, reason: 'Video payload contains invalid base64 characters.' };
      }
      const mimeType =
        typeof chunk.mimeType === 'string' && chunk.mimeType.trim().startsWith('image/')
          ? chunk.mimeType.trim()
          : 'image/jpeg';

      const proactiveVision = Boolean(
        msg.proactiveVision ||
          (msg.realtimeInput && (msg.realtimeInput as Record<string, unknown>).proactiveVision) ||
          chunk.proactiveVision
      );

      const padding = cleanData.endsWith('==') ? 2 : cleanData.endsWith('=') ? 1 : 0;
      const approxBytes = Math.max(0, Math.floor((cleanData.length * 3) / 4) - padding);

      return {
        ok: true,
        message: {
          type: 'video',
          data: cleanData,
          mimeType,
          approxBytes,
          proactiveVision,
        },
      };
    }
  }

  if (type === 'video') {
    if (typeof msg.data !== 'string' || msg.data.length === 0) {
      return { ok: false, reason: 'Video frame must be a non-empty base64 string.' };
    }
    const cleanData = msg.data.trim();
    if (cleanData.length > MAX_VIDEO_BASE64_CHARS) {
      return { ok: false, reason: 'Video frame exceeds maximum allowed size.' };
    }
    if (!BASE64_REGEX.test(cleanData)) {
      return { ok: false, reason: 'Video payload contains invalid base64 characters.' };
    }
    const mimeType =
      typeof msg.mimeType === 'string' && msg.mimeType.trim().startsWith('image/')
        ? msg.mimeType.trim()
        : 'image/jpeg';

    const proactiveVision = Boolean(msg.proactiveVision);

    const padding = cleanData.endsWith('==') ? 2 : cleanData.endsWith('=') ? 1 : 0;
    const approxBytes = Math.max(0, Math.floor((cleanData.length * 3) / 4) - padding);

    return {
      ok: true,
      message: {
        type: 'video',
        data: cleanData,
        mimeType,
        approxBytes,
        proactiveVision,
      },
    };
  }

  if (type === 'text') {
    if (typeof msg.text !== 'string' || !msg.text.trim()) {
      return { ok: false, reason: 'Text message must be a non-empty string.' };
    }
    return {
      ok: true,
      message: {
        type: 'text',
        text: msg.text.trim().slice(0, MAX_TEXT_CHARS),
      },
    };
  }

  return { ok: false, reason: `Unsupported message type: ${String(type)}` };
}

/**
 * Safely merges streaming ASR / transcription deltas without dropping word-boundary spaces
 * or inserting artificial spaces before punctuation or Devanagari vowel matras.
 */
export function mergeLiveTranscriptChunk(prevText: string, rawText: string): string {
  if (!rawText) return prevText;
  const normalizedRaw = rawText.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ');
  const trimmedNew = normalizedRaw.trim();
  if (!trimmedNew) return prevText;

  const prevNormalized = (prevText || '').replace(/ {2,}/g, ' ');
  const prevTrimmed = prevNormalized.trimEnd();
  if (!prevTrimmed) return trimmedNew;

  // Handle cumulative transcript emissions (e.g. Web Speech interim/final buffers)
  if (trimmedNew.toLowerCase().startsWith(prevTrimmed.toLowerCase()) && trimmedNew.length >= prevTrimmed.length) {
    return trimmedNew;
  }

  // Prevent duplicate phrase tail echoes
  if (prevTrimmed.endsWith(trimmedNew) && trimmedNew.length >= 4) {
    return prevTrimmed;
  }

  const hadLeadingSpace = /^\s/.test(normalizedRaw);
  const hadTrailingSpace = /\s$/.test(prevNormalized);

  if (hadLeadingSpace || hadTrailingSpace) {
    return `${prevTrimmed} ${trimmedNew}`.replace(/ {2,}/g, ' ').trim();
  }

  const isContinuationMarkOrPunct =
    /^[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963\u0971-\u097F.,!?;:।%)\]\}’”'"]/.test(
      trimmedNew
    );
  const prevEndsWithOpenerOrVirama = /[\(\[\{'"“‘/\-\u094D]$/.test(prevTrimmed);

  if (isContinuationMarkOrPunct || prevEndsWithOpenerOrVirama) {
    return `${prevTrimmed}${trimmedNew}`.replace(/ {2,}/g, ' ').trim();
  }

  return `${prevTrimmed} ${trimmedNew}`.replace(/ {2,}/g, ' ').trim();
}

export const PROACTIVE_VISION_MIN_INTERVAL_MS = 2500;
export const PROACTIVE_VISION_COOLDOWN_MS = 10_000;
export const PROACTIVE_VISION_SERVER_MIN_COOLDOWN_MS = 8_000;
export const PROACTIVE_VISION_DIFF_THRESHOLD = 0.08;
export const PROACTIVE_VISION_BARGE_IN_PAUSE_MS = 3_500;

export function computeLumaDiffScore(
  prevSig: ArrayLike<number> | null | undefined,
  currSig: ArrayLike<number> | null | undefined
): number {
  if (!prevSig || !currSig || prevSig.length === 0 || prevSig.length !== currSig.length) {
    return 1;
  }
  const prevArr = Array.from(prevSig);
  const currArr = Array.from(currSig);
  const prevIter = prevArr.values();
  let diffSum = 0;
  for (const currVal of currArr) {
    const prevVal = prevIter.next().value ?? 0;
    diffSum += Math.abs(currVal - prevVal);
  }
  return diffSum / (currArr.length * 255);
}

export interface ProactiveVisionGateInput {
  enabled: boolean;
  cameraActive: boolean;
  connected: boolean;
  aiSpeaking: boolean;
  userSpeaking: boolean;
  isBusy: boolean;
  nowMs: number;
  lastSentAtMs: number;
  lastUserSpeechAtMs?: number;
  cooldownMs?: number;
  bargeInPauseMs?: number;
  diffScore: number;
  diffThreshold?: number;
}

export type ProactiveVisionGateReason =
  | 'send'
  | 'disabled'
  | 'camera_inactive'
  | 'disconnected'
  | 'ai_speaking'
  | 'user_speaking'
  | 'busy'
  | 'barge_in_pause'
  | 'cooldown'
  | 'unchanged_scene';

export function shouldSendProactiveVisionFrame(input: ProactiveVisionGateInput): {
  send: boolean;
  reason: ProactiveVisionGateReason;
} {
  if (!input.enabled) return { send: false, reason: 'disabled' };
  if (!input.cameraActive) return { send: false, reason: 'camera_inactive' };
  if (!input.connected) return { send: false, reason: 'disconnected' };
  if (input.aiSpeaking) return { send: false, reason: 'ai_speaking' };
  if (input.userSpeaking) return { send: false, reason: 'user_speaking' };
  if (input.isBusy) return { send: false, reason: 'busy' };

  const bargeInPauseMs = input.bargeInPauseMs ?? PROACTIVE_VISION_BARGE_IN_PAUSE_MS;
  if (
    typeof input.lastUserSpeechAtMs === 'number' &&
    input.lastUserSpeechAtMs > 0 &&
    input.nowMs - input.lastUserSpeechAtMs < bargeInPauseMs
  ) {
    return { send: false, reason: 'barge_in_pause' };
  }

  const cooldownMs = input.cooldownMs ?? PROACTIVE_VISION_COOLDOWN_MS;
  if (input.lastSentAtMs > 0 && input.nowMs - input.lastSentAtMs < cooldownMs) {
    return { send: false, reason: 'cooldown' };
  }

  const threshold = input.diffThreshold ?? PROACTIVE_VISION_DIFF_THRESHOLD;
  if (input.diffScore < threshold) {
    return { send: false, reason: 'unchanged_scene' };
  }

  return { send: true, reason: 'send' };
}
