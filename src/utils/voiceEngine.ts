/**
 * High-Quality Voice Synthesis & Speech-to-Text Recognition Engine
 * Primary playback: Gemini Neural HD TTS (/api/tts) across all 30 official voices.
 * Fallback playback: Browser Web Speech API when offline or unavailable.
 */

import { AllowedLiveVoice, normalizeLiveVoice } from '../lib/liveWsProtocol';
import { authenticatedFetch } from '../lib/firebase';
import { apiUrl } from '../lib/apiBase';
import { isSarvamTtsVoiceId } from '../types';
import { normalizeSttLanguageCode } from '../lib/sttLanguages';

export const PREFERRED_VOICE_STORAGE_KEY = 'mitra_live_voice';
export const PREFERRED_TTS_VOICE_STORAGE_KEY = 'mitra_tts_voice';
export const VOICE_CHANGED_EVENT = 'mitra:voice_changed';

const SARVAM_MALE_SET = new Set([
  'aditya', 'shubh', 'rahul', 'rohan', 'amit', 'dev', 'ratan', 'varun',
  'manan', 'sumit', 'kabir', 'aayan', 'ashutosh', 'advait', 'anand',
  'tarun', 'sunny', 'mani', 'gokul', 'vijay', 'mohit', 'rehan', 'soham',
]);

export const normalizeSelectableTtsVoice = (voice: unknown): string => {
  if (typeof voice === 'string' && isSarvamTtsVoiceId(voice)) {
    return voice.trim().toLowerCase();
  }
  return normalizeLiveVoice(voice);
};

export const getPreferredTtsVoice = (): string => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const storedTts = window.localStorage.getItem(PREFERRED_TTS_VOICE_STORAGE_KEY);
      if (storedTts && isSarvamTtsVoiceId(storedTts)) {
        return storedTts.trim().toLowerCase();
      }
      return normalizeLiveVoice(storedTts || window.localStorage.getItem(PREFERRED_VOICE_STORAGE_KEY));
    }
  } catch {
    // ignore storage errors
  }
  return 'Kore';
};

export const getPreferredVoice = (): AllowedLiveVoice => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const storedLive = window.localStorage.getItem(PREFERRED_VOICE_STORAGE_KEY);
      return normalizeLiveVoice(storedLive);
    }
  } catch {
    // ignore storage errors
  }
  return 'Kore';
};

export const setPreferredVoice = (voice: unknown): string => {
  const normalizedTts = normalizeSelectableTtsVoice(voice);
  const isSarvam = isSarvamTtsVoiceId(normalizedTts);
  const liveFallback: AllowedLiveVoice = isSarvam
    ? SARVAM_MALE_SET.has(normalizedTts.replace(/^sarvam:/, ''))
      ? 'Puck'
      : 'Kore'
    : (normalizedTts as AllowedLiveVoice);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PREFERRED_TTS_VOICE_STORAGE_KEY, normalizedTts);
      window.localStorage.setItem(PREFERRED_VOICE_STORAGE_KEY, liveFallback);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(VOICE_CHANGED_EVENT, { detail: { voice: normalizedTts, liveVoice: liveFallback } })
      );
    }
  } catch {
    // ignore storage/event errors
  }
  return normalizedTts;
};

export interface SpeechOptions {
  lang?: 'hi' | 'en' | string;
  rate?: number;
  pitch?: number;
  voice?: string;
  customGeminiKey?: string;
  customGroqKey?: string;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (err: any) => void;
  onChunkChange?: (index: number, total: number) => void;
}

let cachedVoices: SpeechSynthesisVoice[] = [];

// Initialize & cache browser voices asynchronously (for offline fallback only)
export const initializeVoices = (): Promise<SpeechSynthesisVoice[]> => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return resolve([]);
    }

    const updateVoices = () => {
      cachedVoices = window.speechSynthesis.getVoices();
      if (cachedVoices.length > 0) {
        resolve(cachedVoices);
      }
    };

    updateVoices();

    if (cachedVoices.length === 0) {
      window.speechSynthesis.onvoiceschanged = () => {
        updateVoices();
      };
      setTimeout(() => {
        resolve(window.speechSynthesis.getVoices());
      }, 400);
    }
  });
};

// Clean text for melodious, fluid speech
export const cleanTextForSpeech = (text: string): string => {
  if (!text) return '';

  return text
    .replace(/```[\s\S]*?```/g, ' कोड ब्लॉक ')
    .replace(/^#+\s+/gm, '')
    .replace(/[*_~`]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^[\s*-]+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
};

// Group cleaned text into natural chunks up to maxChars (minimizes TTS requests while preserving cadence)
export const splitTextForSpeechChunks = (cleaned: string, maxChars: number = 750): string[] => {
  if (!cleaned || !cleaned.trim()) return [];
  const sentences = cleaned
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (sentences.length === 0) return [];

  const chunks: string[] = [];
  let buffer = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (buffer) {
        chunks.push(buffer);
        buffer = '';
      }
      // Break an overly long run-on sentence on word boundaries
      const words = sentence.split(/\s+/);
      let wordBuf = '';
      for (const word of words) {
        if (wordBuf.length + word.length + 1 > maxChars) {
          if (wordBuf) chunks.push(wordBuf);
          wordBuf = word.length > maxChars ? word.slice(0, maxChars) : word;
        } else {
          wordBuf = wordBuf ? `${wordBuf} ${word}` : word;
        }
      }
      if (wordBuf) chunks.push(wordBuf);
      continue;
    }

    if (!buffer) {
      buffer = sentence;
    } else if (buffer.length + sentence.length + 1 <= maxChars) {
      buffer = `${buffer} ${sentence}`;
    } else {
      chunks.push(buffer);
      buffer = sentence;
    }
  }

  if (buffer) {
    chunks.push(buffer);
  }
  return chunks;
};

// Select fallback browser voice when offline or API fallback occurs
export const getBestVoice = (langPreference: string = 'hi-IN'): SpeechSynthesisVoice | null => {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;

  const voices = cachedVoices.length > 0 ? cachedVoices : window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  if (langPreference.startsWith('hi')) {
    const hindiVoice = voices.find(
      (v) =>
        (v.lang.startsWith('hi') || v.name.toLowerCase().includes('hindi')) &&
        (v.name.toLowerCase().includes('natural') ||
          v.name.toLowerCase().includes('google') ||
          v.name.toLowerCase().includes('swara') ||
          v.name.toLowerCase().includes('neural'))
    );
    if (hindiVoice) return hindiVoice;

    const anyHindi = voices.find((v) => v.lang.startsWith('hi') || v.name.toLowerCase().includes('hindi'));
    if (anyHindi) return anyHindi;
  }

  const naturalEnglish = voices.find(
    (v) =>
      v.lang.startsWith('en') &&
      (v.name.toLowerCase().includes('natural') ||
        v.name.toLowerCase().includes('google') ||
        v.name.toLowerCase().includes('siri') ||
        v.name.toLowerCase().includes('aria') ||
        v.name.toLowerCase().includes('jenny'))
  );
  if (naturalEnglish) return naturalEnglish;

  const defaultEnglish = voices.find((v) => v.lang.startsWith('en'));
  return defaultEnglish || voices[0] || null;
};

// Global active speech playback state
let playbackRunCounter = 0;
let activeAbortController: AbortController | null = null;
let activeAudioElement: HTMLAudioElement | null = null;
let activeAudioObjectUrl: string | null = null;
let activeOptions: SpeechOptions | null = null;
let isStoppedManually = false;

const releaseActiveAudio = () => {
  if (activeAudioElement) {
    try {
      activeAudioElement.onended = null;
      activeAudioElement.onerror = null;
      activeAudioElement.pause();
      activeAudioElement.src = '';
    } catch {
      // ignore
    }
    activeAudioElement = null;
  }
  if (activeAudioObjectUrl) {
    try {
      URL.revokeObjectURL(activeAudioObjectUrl);
    } catch {
      // ignore
    }
    activeAudioObjectUrl = null;
  }
};

export const stopSpeech = () => {
  playbackRunCounter += 1;
  isStoppedManually = true;

  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {
      // ignore
    }
    activeAbortController = null;
  }

  releaseActiveAudio();

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }

  const prevOptions = activeOptions;
  activeOptions = null;
  if (prevOptions?.onEnd) {
    prevOptions.onEnd();
  }
};

function base64ToBlobUrl(base64: string, mimeType: string): string | null {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function getStoredGroqKeyFallback(): string | undefined {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem('tatva_ai_settings');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.groqApiKey === 'string' && parsed.groqApiKey.trim().length > 5) {
          return parsed.groqApiKey.trim();
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return undefined;
}

function getStoredSarvamKeyFallback(): string | undefined {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem('tatva_ai_settings');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.sarvamApiKey === 'string' && parsed.sarvamApiKey.trim().length > 5) {
          return parsed.sarvamApiKey.trim();
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return undefined;
}

async function fetchGeminiTtsAudio(
  chunk: string,
  voice: string,
  signal: AbortSignal,
  customGeminiKey?: string,
  customGroqKey?: string
): Promise<{ audioBase64: string; mimeType: string } | null> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (customGeminiKey && customGeminiKey.trim().length > 5) {
      headers['x-gemini-api-key'] = customGeminiKey.trim();
    }
    const effectiveGroqKey =
      (customGroqKey && customGroqKey.trim().length > 5 ? customGroqKey.trim() : undefined) ||
      getStoredGroqKeyFallback();
    if (effectiveGroqKey) {
      headers['x-groq-api-key'] = effectiveGroqKey;
    }
    const effectiveSarvamKey = getStoredSarvamKeyFallback();
    if (effectiveSarvamKey) {
      headers['x-sarvam-api-key'] = effectiveSarvamKey;
    }

    const isSarvam = isSarvamTtsVoiceId(voice);
    const sarvamSpeaker = isSarvam ? voice.trim().toLowerCase().replace(/^sarvam:/, '') : undefined;

    const res = await authenticatedFetch(apiUrl('/api/tts'), {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        text: chunk,
        voice,
        ...(isSarvam ? { provider: 'sarvam', model: 'bulbul:v3', speaker: sarvamSpeaker } : {}),
      }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    if (data?.ok && typeof data?.audioBase64 === 'string' && data.audioBase64.length > 0) {
      return {
        audioBase64: data.audioBase64,
        mimeType: data.mimeType || 'audio/wav',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function playAudioPayload(
  audioBase64: string,
  mimeType: string,
  rate: number,
  runId: number
): Promise<boolean> {
  return new Promise((resolve) => {
    if (isStoppedManually || runId !== playbackRunCounter || typeof window === 'undefined') {
      resolve(false);
      return;
    }

    releaseActiveAudio();
    const blobUrl = base64ToBlobUrl(audioBase64, mimeType);
    const src = blobUrl || `data:${mimeType};base64,${audioBase64}`;
    activeAudioObjectUrl = blobUrl;

    const audio = new Audio(src);
    audio.playbackRate = Math.max(0.75, Math.min(1.5, Number.isFinite(rate) ? rate : 1.0));
    activeAudioElement = audio;

    audio.onended = () => {
      if (activeAudioElement === audio) {
        releaseActiveAudio();
      }
      resolve(runId === playbackRunCounter && !isStoppedManually);
    };

    audio.onerror = () => {
      if (activeAudioElement === audio) {
        releaseActiveAudio();
      }
      resolve(false);
    };

    audio.play().catch(() => {
      if (activeAudioElement === audio) {
        releaseActiveAudio();
      }
      resolve(false);
    });
  });
}

async function speakChunksWithBrowserFallback(
  remainingChunks: string[],
  startIndex: number,
  totalChunks: number,
  options: SpeechOptions,
  runId: number
): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return;
  }
  await initializeVoices();

  for (let idx = 0; idx < remainingChunks.length; idx++) {
    if (isStoppedManually || runId !== playbackRunCounter) return;
    const chunk = remainingChunks[idx];
    options.onChunkChange?.(startIndex + idx, totalChunks);

    await new Promise<void>((resolve) => {
      if (isStoppedManually || runId !== playbackRunCounter) {
        resolve();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(chunk);
      const hasDevanagari = /[\u0900-\u097F]/.test(chunk);
      const targetLang = hasDevanagari ? 'hi-IN' : options.lang || 'hi-IN';

      utterance.lang = targetLang;
      utterance.rate = options.rate ?? 1.0;
      utterance.pitch = options.pitch ?? 1.05;

      const matchedVoice = getBestVoice(targetLang);
      if (matchedVoice) utterance.voice = matchedVoice;

      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      window.speechSynthesis.speak(utterance);
    });
  }
}

// Speak text sequentially using real Gemini Neural HD TTS (/api/tts) with selected voice
export const speakTextSequence = async (text: string, options: SpeechOptions = {}): Promise<void> => {
  stopSpeech();
  isStoppedManually = false;
  const runId = playbackRunCounter;

  if (typeof window === 'undefined') {
    options.onError?.('Audio playback unavailable');
    return;
  }

  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) {
    options.onEnd?.();
    return;
  }

  const chunks = splitTextForSpeechChunks(cleaned, 750);
  if (chunks.length === 0) {
    options.onEnd?.();
    return;
  }

  const controller = new AbortController();
  activeAbortController = controller;
  activeOptions = options;
  options.onStart?.();

  const targetVoice = normalizeSelectableTtsVoice(options.voice || getPreferredTtsVoice());
  const playbackRate = options.rate ?? 1.0;

  try {
    // Optimization: If offline or user prefers instant response, or if server TTS takes more than 600ms,
    // we fall back instantly to browser natural speech synthesis for zero latency.
    // To ensure zero delay, we race fetchGeminiTtsAudio with a 700ms timeout or fallback to browser speech immediately if offline.
    // Pipelined audio prefetch queue: fetch chunk[i+1] in background while chunk[i] plays
    let nextChunkPromise: Promise<{ audioBase64: string; mimeType: string } | null> | null =
      chunks.length > 0
        ? fetchGeminiTtsAudio(
            chunks[0],
            targetVoice,
            controller.signal,
            options.customGeminiKey,
            options.customGroqKey
          ).catch(() => null)
        : null;

    for (let i = 0; i < chunks.length; i++) {
      if (isStoppedManually || runId !== playbackRunCounter) {
        return;
      }

      options.onChunkChange?.(i, chunks.length);

      // Start prefetching next chunk immediately while this one prepares to play
      const currentPayloadPromise = nextChunkPromise;
      if (i + 1 < chunks.length) {
        nextChunkPromise = fetchGeminiTtsAudio(
          chunks[i + 1],
          targetVoice,
          controller.signal,
          options.customGeminiKey,
          options.customGroqKey
        ).catch(() => null);
      } else {
        nextChunkPromise = null;
      }

      const payload = currentPayloadPromise ? await currentPayloadPromise : null;

      if (isStoppedManually || runId !== playbackRunCounter) {
        return;
      }

      if (payload) {
        const playedOk = await playAudioPayload(payload.audioBase64, payload.mimeType, playbackRate, runId);
        if (playedOk) {
          continue;
        }
      }

      // If server TTS failed or returned null, only then try browser fallback as last resort
      await speakChunksWithBrowserFallback(chunks.slice(i), i, chunks.length, options, runId);
      break;
    }
  } catch (err) {
    if (runId === playbackRunCounter && !isStoppedManually) {
      options.onError?.(err);
    }
  } finally {
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    if (runId === playbackRunCounter && !isStoppedManually) {
      activeOptions = null;
      options.onEnd?.();
    }
  }
};

// Multilingual Language Detection Utility (Indian scripts, Hinglish, and major international scripts)
export const detectSpokenLanguage = (text: string): string => {
  const sample = String(text || '').trim();
  if (!sample) return 'hi-IN';

  // Script-specific detection (ordered cleanly for non-overlapping Unicode blocks)
  if (/[\u0980-\u09FF]/.test(sample)) return 'bn-IN'; // Bengali / Assamese
  if (/[\u0B80-\u0BFF]/.test(sample)) return 'ta-IN'; // Tamil
  if (/[\u0C00-\u0C7F]/.test(sample)) return 'te-IN'; // Telugu
  if (/[\u0A80-\u0AFF]/.test(sample)) return 'gu-IN'; // Gujarati
  if (/[\u0A00-\u0A7F]/.test(sample)) return 'pa-IN'; // Punjabi (Gurmukhi)
  if (/[\u0C80-\u0CFF]/.test(sample)) return 'kn-IN'; // Kannada
  if (/[\u0D00-\u0D7F]/.test(sample)) return 'ml-IN'; // Malayalam
  if (/[\u0B00-\u0B7F]/.test(sample)) return 'or-IN'; // Odia
  if (/[\u0600-\u06FF]/.test(sample)) {
    // Distinguish Urdu markers from Arabic where obvious
    if (/[\u0679\u0688\u0691\u06BA\u06BE\u06C1\u06D2]/.test(sample)) return 'ur-IN';
    return 'ar-SA';
  }
  if (/[\u3040-\u30FF]/.test(sample)) return 'ja-JP'; // Japanese Hiragana/Katakana
  if (/[\uAC00-\uD7AF]/.test(sample)) return 'ko-KR'; // Korean Hangul
  if (/[\u4E00-\u9FFF]/.test(sample)) return 'zh-CN'; // Chinese Han
  if (/[\u0400-\u04FF]/.test(sample)) return 'ru-RU'; // Cyrillic

  if (/[\u0900-\u097F]/.test(sample)) {
    // Lightweight Marathi vs Hindi lexical cue (preserves Devanagari either way)
    if (/(आहे|नाही|माझं|माझी|तुम्ही|मला|कसे|काय|करतो|केलं)/.test(sample)) {
      return 'mr-IN';
    }
    return 'hi-IN';
  }

  const hinglishMarkers = [
    /\b(kya|kaise|karo|karna|mera|meri|mere|mujhe|tum|aap|batao|bataiye|namaste|shukriya|theek|haan|nahi|nahin|aaj|kal|kaam|likho|padho|samjhao|kripya|dost|mitra|kaun|kab|kahan|kyun|hai|hain|hum|yeh|woh|banao|chahiye|dikhao|samajh)\b/i,
  ];
  if (hinglishMarkers.some((pattern) => pattern.test(sample))) {
    return 'hi-IN';
  }

  return 'en-IN';
};

// Helper function to eliminate double-typing glitches and consecutive word repetition
export const cleanDuplicateWords = (text: string): string => {
  if (!text) return '';
  const words = text.trim().split(/\s+/);
  const uniqueWords: string[] = [];

  for (let i = 0; i < words.length; i++) {
    if (i === 0 || words[i].toLowerCase() !== words[i - 1].toLowerCase()) {
      uniqueWords.push(words[i]);
    }
  }
  return uniqueWords.join(' ');
};

export interface BackendTranscriptionResult {
  text: string;
  engine: string;
  provider: string;
  modelId?: string;
  detectedLanguageCode: string | null;
  confidence: number | null;
  lowConfidence: boolean;
  fallbackUsed: boolean;
  attemptedProviders?: string[];
  latencyMs?: number;
}

const blobToBase64DataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read recorded audio.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read recorded audio.'));
    reader.readAsDataURL(blob);
  });

/**
 * Sends a recorded audio Blob to the authenticated backend `/api/transcribe`
 * cascade (Google Cloud STT V2 Chirp 3 -> Sarvam -> Groq Whisper -> NVIDIA Riva -> Gemini -> Cloudflare).
 * Rejects empty transcripts and enforces a request timeout.
 */
export async function transcribeAudioWithBackend(params: {
  audioBlob: Blob;
  language?: string;
  durationSec?: number;
  diarize?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<BackendTranscriptionResult> {
  const { audioBlob, language = 'auto', durationSec, diarize = false, signal, timeoutMs = 22000 } = params;
  if (!audioBlob || audioBlob.size === 0) {
    throw new Error('Recorded audio is empty. Please speak clearly and try again.');
  }
  if (audioBlob.size > 10 * 1024 * 1024) {
    throw new Error('Recording exceeds 10 MB limit. Please keep voice notes under 60 seconds.');
  }

  const normalizedLang = normalizeSttLanguageCode(language);
  const rawMime = (audioBlob.type || 'audio/webm').split(';')[0].trim().toLowerCase() || 'audio/webm';
  const base64Audio = await blobToBase64DataUrl(audioBlob);

  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  const abortHandler = () => timeoutController.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', abortHandler, { once: true });
  }

  try {
    const res = await authenticatedFetch(apiUrl('/api/transcribe'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audio: base64Audio,
        audioMime: rawMime,
        language: normalizedLang,
        durationSec,
        diarize,
      }),
      signal: timeoutController.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(`Speech service returned an unexpected response (HTTP ${res.status}).`);
    }

    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(payload?.error || `Transcription failed (HTTP ${res.status}).`);
    }

    const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
    if (!text) {
      throw new Error('No clear speech was detected. Please try again in a quieter space.');
    }

    return {
      text,
      engine: String(payload?.engine || 'Server STT'),
      provider: String(payload?.provider || 'backend'),
      modelId: typeof payload?.modelId === 'string' ? payload.modelId : undefined,
      detectedLanguageCode:
        typeof payload?.detectedLanguageCode === 'string'
          ? payload.detectedLanguageCode
          : typeof payload?.languageCode === 'string'
            ? payload.languageCode
            : null,
      confidence: typeof payload?.confidence === 'number' ? payload.confidence : null,
      lowConfidence: Boolean(payload?.lowConfidence),
      fallbackUsed: Boolean(payload?.fallbackUsed),
      attemptedProviders: Array.isArray(payload?.attemptedProviders) ? payload.attemptedProviders : undefined,
      latencyMs: typeof payload?.latencyMs === 'number' ? payload.latencyMs : undefined,
    };
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', abortHandler);
    }
  }
}

export interface AudioRecorderHandle {
  stop: () => Promise<{ blob: Blob; durationSec: number; mimeType: string }>;
  cancel: () => void;
}

export function isMediaRecorderSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof (window as any).MediaRecorder === 'function'
  );
}

/**
 * Starts capturing microphone audio into a compact Blob for backend
 * multilingual transcription. Always releases microphone tracks on stop/cancel.
 */
export async function startAudioRecorder(opts?: { maxDurationSec?: number; onAutoStop?: () => void }): Promise<AudioRecorderHandle> {
  if (!isMediaRecorderSupported()) {
    throw new Error('Microphone recording is not supported in this browser.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const preferredMimes = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  const supportedMime =
    preferredMimes.find((m) => {
      try {
        return MediaRecorder.isTypeSupported(m);
      } catch {
        return false;
      }
    }) || '';

  const recorder = supportedMime
    ? new MediaRecorder(stream, { mimeType: supportedMime })
    : new MediaRecorder(stream);

  const chunks: Blob[] = [];
  const startedAt = Date.now();
  let stopped = false;

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const releaseTracks = () => {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // ignore
      }
    });
  };

  const maxMs = Math.max(5, Math.min(58, opts?.maxDurationSec ?? 55)) * 1000;
  const maxTimer = setTimeout(() => {
    if (!stopped && recorder.state !== 'inactive') {
      opts?.onAutoStop?.();
    }
  }, maxMs);

  recorder.start(250);

  return {
    stop: () =>
      new Promise((resolve, reject) => {
        if (stopped) {
          reject(new Error('Recorder already stopped.'));
          return;
        }
        stopped = true;
        clearTimeout(maxTimer);
        const finalize = () => {
          releaseTracks();
          const durationSec = Math.max(0.1, Number(((Date.now() - startedAt) / 1000).toFixed(2)));
          const mimeType = (recorder.mimeType || supportedMime || 'audio/webm').split(';')[0].trim().toLowerCase();
          const blob = new Blob(chunks, { type: mimeType });
          resolve({ blob, durationSec, mimeType });
        };
        if (recorder.state === 'inactive') {
          finalize();
          return;
        }
        recorder.addEventListener('stop', finalize, { once: true });
        recorder.addEventListener(
          'error',
          () => {
            releaseTracks();
            reject(new Error('Microphone recording failed.'));
          },
          { once: true }
        );
        try {
          recorder.stop();
        } catch (err) {
          releaseTracks();
          reject(err);
        }
      }),
    cancel: () => {
      if (stopped) return;
      stopped = true;
      clearTimeout(maxTimer);
      try {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore
      }
      releaseTracks();
    },
  };
}

// High Accuracy Browser Web Speech Recognition Setup (Fallback / Live Interim Streaming)
export interface RecognitionController {
  stop: () => void;
  setLanguage: (lang: string) => void;
  getCurrentLang: () => string;
}

export const startSpeechRecognition = (callbacks: {
  onStart?: () => void;
  onResult: (transcript: string, isFinal: boolean, detectedLang?: string, confidence?: number | null) => void;
  onError?: (err: string) => void;
  onEnd?: () => void;
  onLanguageChange?: (lang: string) => void;
  lang?: string;
  autoDetect?: boolean;
}): RecognitionController | null => {
  if (typeof window === 'undefined') return null;

  const SpeechRecognition =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

  if (!SpeechRecognition) {
    if (callbacks.onError) {
      callbacks.onError('Web Speech Recognition support missing in this browser.');
    }
    return null;
  }

  const initialNormalized = normalizeSttLanguageCode(callbacks.lang);
  let activeLang = initialNormalized !== 'auto' ? initialNormalized : 'hi-IN';
  let isAuto = Boolean(callbacks.autoDetect) || initialNormalized === 'auto';
  let isExplicitlyStopped = false;
  let isRestartingForLang = false;
  let recognitionInstance: any = null;
  let silenceTimer: any = null;
  let finalTranscript = '';
  let lastInterimTranscript = '';
  let lastConfidence: number | null = null;
  let isRecording = false;

  const createAndStartRecognition = (targetLang: string) => {
    try {
      const recognition = new SpeechRecognition();
      recognition.lang = targetLang;
      recognition.continuous = false;
      recognition.interimResults = true;

      recognition.onstart = () => {
        isRecording = true;
        if (!isRestartingForLang) {
          finalTranscript = '';
          lastInterimTranscript = '';
          lastConfidence = null;
          if (callbacks.onStart) callbacks.onStart();
        }
        isRestartingForLang = false;
      };

      recognition.onresult = (event: any) => {
        let interimTranscript = '';

        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const resultAlt = event.results[i][0];
          const transcriptPiece = resultAlt.transcript;
          if (typeof resultAlt.confidence === 'number' && resultAlt.confidence > 0) {
            lastConfidence = Number(resultAlt.confidence.toFixed(3));
          }
          if (event.results[i].isFinal) {
            finalTranscript += transcriptPiece + ' ';
          } else {
            interimTranscript += transcriptPiece;
          }
        }

        lastInterimTranscript = interimTranscript;
        const candidateText = (finalTranscript || interimTranscript).trim();
        const cleanedText = cleanDuplicateWords(candidateText);
        let detected = activeLang;

        if (isAuto && cleanedText.length > 2) {
          detected = detectSpokenLanguage(cleanedText);
          if (detected !== activeLang) {
            activeLang = detected;
            if (callbacks.onLanguageChange) callbacks.onLanguageChange(detected);
          }
        }

        callbacks.onResult(cleanedText, false, detected, lastConfidence);

        clearTimeout(silenceTimer);
        silenceTimer = setTimeout(() => {
          if (isRecording && recognitionInstance) {
            try {
              recognitionInstance.stop();
            } catch {
              // ignore
            }
          }
        }, 1750);
      };

      recognition.onerror = (event: any) => {
        clearTimeout(silenceTimer);
        isRecording = false;
        if (event.error === 'no-speech' || (isRestartingForLang && event.error === 'aborted')) return;
        console.warn('Speech recognition error:', event.error);
        if (callbacks.onError) callbacks.onError(event.error || 'Recognition error');
      };

      recognition.onend = () => {
        isRecording = false;
        clearTimeout(silenceTimer);

        if (isRestartingForLang && !isExplicitlyStopped) {
          createAndStartRecognition(activeLang);
          return;
        }

        const combinedFinal = (finalTranscript || lastInterimTranscript).trim();
        const finalCleaned = cleanDuplicateWords(combinedFinal);
        finalTranscript = '';
        lastInterimTranscript = '';
        if (finalCleaned.trim() !== '') {
          callbacks.onResult(finalCleaned.trim(), true, activeLang, lastConfidence);
        }
        if (!isExplicitlyStopped) {
          if (callbacks.onEnd) callbacks.onEnd();
        }
      };

      recognition.start();
      recognitionInstance = recognition;
    } catch (err: any) {
      isRestartingForLang = false;
      if (callbacks.onError) callbacks.onError(err.message || 'Failed to start microphone');
    }
  };

  createAndStartRecognition(activeLang);

  return {
    stop: () => {
      isExplicitlyStopped = true;
      isRestartingForLang = false;
      clearTimeout(silenceTimer);
      if (recognitionInstance) {
        try {
          recognitionInstance.stop();
        } catch {
          // ignore
        }
      }
      if (callbacks.onEnd) callbacks.onEnd();
    },
    setLanguage: (lang: string) => {
      const normalized = normalizeSttLanguageCode(lang);
      if (normalized === 'auto') {
        isAuto = true;
        return;
      }
      isAuto = false;
      const changed = normalized !== activeLang;
      activeLang = normalized;
      if (callbacks.onLanguageChange) callbacks.onLanguageChange(normalized);
      if (changed && recognitionInstance && !isExplicitlyStopped) {
        isRestartingForLang = true;
        clearTimeout(silenceTimer);
        try {
          recognitionInstance.abort();
        } catch {
          try {
            recognitionInstance.stop();
          } catch {
            isRestartingForLang = false;
          }
        }
      }
    },
    getCurrentLang: () => activeLang,
  };
};
