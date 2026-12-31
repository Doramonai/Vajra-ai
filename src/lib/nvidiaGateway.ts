/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * NVIDIA NIM & Riva gRPC Gateway
 * - Conversation & Vision VLMs (integrate.api.nvidia.com/v1/chat/completions)
 * - Image Generation via 4 Verified Active Flux Endpoints (ai.api.nvidia.com/v1/genai/...)
 * - Voice Output (TTS) & Voice Input (STT/ASR) via Zero-Dependency node:http2 Riva gRPC (grpc.nvcf.nvidia.com:443)
 * - Background OCR & Document Element Extraction (ai.api.nvidia.com/v1/cv/...)
 */

import http2 from 'node:http2';
import { governedFetch } from './upstreamGovernor.ts';
import {
  isAbortOrTimeoutError,
  parseNvidiaSafetyGuardVerdict,
  type GuardRunnerOutcome,
} from '../server/safety/twoStageSafetyShield.ts';

export const NVIDIA_BACKGROUND_DECISION_MODEL = 'nvidia/nemotron-3.5-decision-8b';

export const NVIDIA_CHAT_MODELS = [
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'minimaxai/minimax-m3.1-flash',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'poolside/laguna-xs-2.1',
  'qwen/qwen4-35b-a3b',
  'stepfun-ai/step-5-preview',
  'moonshotai/kimi-k3.1-pro',
  'nvidia/nemotron-3.5-bolt-e4b',
  'nvidia/nemotron-3-ultra-550b-a55b',
] as const;

export const NVIDIA_VISION_MODELS = [
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'qwen/qwen4-35b-a3b',
  'moonshotai/kimi-k3.1-pro',
  'minimaxai/minimax-m3.1-flash',
  'nvidia/nemotron-3.5-bolt-e4b',
  'stepfun-ai/step-5-preview',
] as const;

export const NVIDIA_NO_TOOLS_MODELS = new Set<string>([
  'moonshotai/kimi-k3.1-pro',
  'minimaxai/minimax-m3.1-flash',
  'nvidia/nemotron-3.5-bolt-e4b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'stepfun-ai/step-5-preview',
]);

export function resolveFluxDimensions(aspectRatio: string = '1:1'): { width: number; height: number } {
  switch ((aspectRatio || '1:1').trim()) {
    case '16:9':
      return { width: 1280, height: 768 };
    case '9:16':
      return { width: 768, height: 1280 };
    case '4:3':
      return { width: 1152, height: 896 };
    case '3:4':
      return { width: 896, height: 1152 };
    default:
      return { width: 1024, height: 1024 };
  }
}

export const GENERATION_PHOTOREALISTIC_SUFFIX =
  'Shot on 35mm full-frame DSLR, subtle natural film grain, authentic skin pores and fine micro-textures (no airbrushed smoothing), anatomically accurate hands, realistic lighting.';

export const GENERATION_GRAPHIC_DESIGN_SUFFIX =
  'Crisp high-resolution editorial poster and graphic design layout, rich balanced composition, vibrant studio lighting, crystal-clear perfectly spelled typography with zero spelling artifacts.';

export function clampDiffusionStrength(rawStrength?: number): number {
  const num = Number(rawStrength);
  if (!Number.isFinite(num)) return 0.32;
  return Math.max(0.25, Math.min(0.40, Number(num.toFixed(2))));
}

export function wrapGenerationPromptWithRealism(prompt: string): string {
  return (prompt || '').trim();
}

export const NVIDIA_FLUX_MODELS = [
  {
    id: 'black-forest-labs/flux-3-image-klein',
    url: 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein',
    name: 'NVIDIA Flux 3 Image Klein',
    timeoutMs: 16000,
    buildPayload: (prompt: string, aspectRatio: string) => {
      const dims = resolveFluxDimensions(aspectRatio);
      return { prompt, width: dims.width, height: dims.height };
    },
  },
  {
    id: 'black-forest-labs/flux.2-klein-4b',
    url: 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.2-klein-4b',
    name: 'NVIDIA Flux 2 Klein 4B',
    timeoutMs: 14000,
    buildPayload: (prompt: string, aspectRatio: string) => {
      const dims = resolveFluxDimensions(aspectRatio);
      return { prompt, width: dims.width, height: dims.height };
    },
  },
  {
    id: 'black-forest-labs/flux.1-schnell',
    url: 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell',
    name: 'NVIDIA Flux.1 Schnell',
    timeoutMs: 10000,
    buildPayload: (prompt: string, aspectRatio: string) => {
      const dims = resolveFluxDimensions(aspectRatio);
      return {
        prompt,
        width: dims.width,
        height: dims.height,
        steps: 4,
      };
    },
  },
  {
    id: 'black-forest-labs/flux.1-dev',
    url: 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-dev',
    name: 'NVIDIA Flux.1 Dev',
    timeoutMs: 9000,
    buildPayload: (prompt: string, aspectRatio: string) => {
      const dims = resolveFluxDimensions(aspectRatio);
      return {
        prompt,
        width: dims.width,
        height: dims.height,
        steps: 25,
        cfg_scale: 3.5,
      };
    },
  },
] as const;

export const NVIDIA_TTS_MODELS = [
  {
    id: 'nvidia/magpie-tts-multilingual',
    name: 'NVIDIA Magpie Multilingual TTS',
    functionId: '877104f7-e885-42b9-8de8-f6e4c6303969',
    supportsHindi: true,
  },
  {
    id: 'nvidia/chatterbox-multilingual-tts',
    name: 'NVIDIA Chatterbox Multilingual TTS',
    functionId: 'ddacc747-1269-4fab-bfd9-8f593dead106',
    supportsHindi: false,
  },
  {
    id: 'nvidia/magpie-tts-zeroshot',
    name: 'NVIDIA Magpie Zero-Shot TTS',
    functionId: '55cf67bf-600f-4b04-8eac-12ed39537a08',
    supportsHindi: false,
  },
] as const;

export const NVIDIA_ASR_MODELS = [
  {
    id: 'nvidia/parakeet-tdt-0.6b',
    name: 'NVIDIA Parakeet TDT 0.6B Multilingual ASR',
    functionId: 'd3fe9151-442b-4204-a70d-5fcc597fd610',
  },
  {
    id: 'nvidia/parakeet-ctc-1_1b-asr',
    name: 'NVIDIA Parakeet CTC 1.1B English ASR (Timestamps)',
    functionId: '1598d209-5e27-4d3c-8079-4751568b1081',
  },
  {
    id: 'nvidia/parakeet-1.1b-rnnt-multilingual-asr',
    name: 'NVIDIA Parakeet 1.1B Multilingual ASR',
    functionId: '71203149-d3b7-4460-8231-1be2543a1fca',
  },
  {
    id: 'nvidia/whisper-large-v3',
    name: 'NVIDIA Whisper Large v3 ASR',
    functionId: 'b702f636-f60c-4a3d-a6f4-f3568c13bd7d',
  },
  {
    id: 'nvidia/canary-1b-asr',
    name: 'NVIDIA Canary 1B ASR',
    functionId: 'b0e8b4a5-217c-40b7-9b96-17d84e666317',
  },
] as const;

export const NVIDIA_EMBED_MODELS = [
  {
    id: 'nvidia/nemotron-3.5-embed-1b',
    name: 'NVIDIA Nemotron 3.5 Embed 1B',
    url: 'https://integrate.api.nvidia.com/v1/embeddings',
    timeoutMs: 8000,
  },
  {
    id: 'nvidia/nemotron-3.5-embed-8b',
    name: 'NVIDIA Nemotron 3.5 Embed 8B',
    url: 'https://integrate.api.nvidia.com/v1/embeddings',
    timeoutMs: 9000,
  },
] as const;

export const NVIDIA_RERANK_MODELS = [
  {
    id: 'nvidia/llama-nemotron-rerank-1b-v2',
    name: 'NVIDIA Llama Nemotron Rerank 1B v2',
    url: 'https://ai.api.nvidia.com/v1/retrieval/nvidia/llama-nemotron-rerank-1b-v2/reranking',
    timeoutMs: 6500,
  },
  {
    id: 'nvidia/nemotron-3.5-rerank-8b',
    name: 'NVIDIA Nemotron 3.5 Rerank 8B',
    url: 'https://ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-rerank-8b/reranking',
    timeoutMs: 8000,
  },
] as const;

function isEmptyOrPlaceholderNvidiaKey(val: unknown): boolean {
  if (typeof val !== 'string') return true;
  const cleaned = val.trim();
  if (!cleaned) return true;
  if (cleaned.includes('•') || cleaned.includes('***') || cleaned.includes('\u2022')) return true;
  const lower = cleaned.toLowerCase();
  return (
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'none' ||
    cleaned.startsWith('[REDACTED') ||
    lower.includes('placeholder') ||
    lower.includes('changeme') ||
    lower.startsWith('your_') ||
    lower.includes('_here') ||
    /^<[^>]+>$/.test(cleaned) ||
    lower.includes('your_nvidia_api_key')
  );
}

export function resolveNvidiaApiKey(customKey?: unknown): string {
  if (typeof customKey === 'string' && !isEmptyOrPlaceholderNvidiaKey(customKey)) {
    const cleaned = customKey.trim();
    if (cleaned.length > 5) {
      return cleaned;
    }
  }
  const key = (process.env.NVIDIA_API_KEY || '').trim();
  if (!isEmptyOrPlaceholderNvidiaKey(key) && key.length > 5) {
    return key;
  }
  return '';
}

// Minimal protobuf wire-format encoder helpers for zero-dependency Riva gRPC calls
function encodeVarint(n: number): Buffer {
  const bytes: number[] = [];
  let val = n >>> 0;
  while (val > 127) {
    bytes.push((val & 0x7f) | 0x80);
    val >>>= 7;
  }
  bytes.push(val);
  return Buffer.from(bytes);
}

function encodeStringField(fieldNum: number, str: string): Buffer {
  const buf = Buffer.from(str, 'utf8');
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(buf.length), buf]);
}

function encodeBytesField(fieldNum: number, data: Buffer): Buffer {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(data.length), data]);
}

function encodeIntField(fieldNum: number, val: number): Buffer {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 0), encodeVarint(val)]);
}

function frameGrpcPayload(msg: Buffer): Buffer {
  const header = Buffer.alloc(5);
  header[0] = 0; // uncompressed
  header.writeUInt32BE(msg.length, 1);
  return Buffer.concat([header, msg]);
}

function readVarint(buf: Buffer, offset: number): { value: number; nextOffset: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++];
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) {
      return { value: result >>> 0, nextOffset: pos };
    }
    shift += 7;
    if (shift > 35) break;
  }
  return { value: result >>> 0, nextOffset: pos };
}

function extractFirstProtobufBytesField(msgBuf: Buffer, targetField: number): Buffer | null {
  let pos = 0;
  while (pos < msgBuf.length) {
    const tagRes = readVarint(msgBuf, pos);
    pos = tagRes.nextOffset;
    const fieldNum = tagRes.value >>> 3;
    const wireType = tagRes.value & 0x07;
    if (wireType === 0) {
      pos = readVarint(msgBuf, pos).nextOffset;
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 2) {
      const lenRes = readVarint(msgBuf, pos);
      pos = lenRes.nextOffset;
      const end = Math.min(msgBuf.length, pos + lenRes.value);
      if (fieldNum === targetField) {
        return msgBuf.subarray(pos, end);
      }
      pos = end;
    } else if (wireType === 5) {
      pos += 4;
    } else {
      break;
    }
  }
  return null;
}

function extractAllStringsFromProtobuf(buf: Buffer, maxDepth = 4): string[] {
  const results: string[] = [];
  if (maxDepth <= 0 || buf.length === 0) return results;
  let pos = 0;
  while (pos < buf.length) {
    const tagRes = readVarint(buf, pos);
    if (tagRes.nextOffset === pos) break;
    pos = tagRes.nextOffset;
    const fieldNum = tagRes.value >>> 3;
    const wireType = tagRes.value & 0x07;
    if (fieldNum === 0) break;
    if (wireType === 0) {
      pos = readVarint(buf, pos).nextOffset;
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 2) {
      const lenRes = readVarint(buf, pos);
      pos = lenRes.nextOffset;
      if (pos + lenRes.value > buf.length) break;
      const slice = buf.subarray(pos, pos + lenRes.value);
      pos += lenRes.value;
      // Field 1 on SpeechRecognitionAlternative is transcript string
      if (fieldNum === 1 && maxDepth === 2) {
        const str = slice.toString('utf8').trim();
        if (str) results.push(str);
      } else {
        results.push(...extractAllStringsFromProtobuf(slice, maxDepth - 1));
      }
    } else if (wireType === 5) {
      pos += 4;
    } else {
      break;
    }
  }
  return results;
}

export function wrapPcmAsWav(pcm: Buffer, sampleRate = 22050, numChannels = 1, bitsPerSample = 16): Buffer {
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function callNvcfGrpcUnary(
  nvidiaKey: string,
  functionId: string,
  grpcPath: string,
  payload: Buffer,
  timeoutMs = 15000
): Promise<{ grpcStatus: string; grpcMessage: string; messageBuf: Buffer }> {
  return new Promise((resolve, reject) => {
    const client = http2.connect('https://grpc.nvcf.nvidia.com:443');
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        client.close();
        reject(new Error(`NVIDIA gRPC timeout after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    client.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        client.close();
        reject(err);
      }
    });

    const req = client.request({
      ':method': 'POST',
      ':path': grpcPath,
      'content-type': 'application/grpc',
      te: 'trailers',
      authorization: `Bearer ${nvidiaKey}`,
      'function-id': functionId,
    });

    const chunks: Buffer[] = [];
    let trailers: Record<string, string | string[] | undefined> = {};

    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('trailers', (t) => {
      trailers = t;
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.close();
      const raw = Buffer.concat(chunks);
      const messageBuf = raw.length >= 5 ? raw.subarray(5) : Buffer.alloc(0);
      const grpcStatus = String(trailers['grpc-status'] ?? '0');
      const grpcMessage = String(trailers['grpc-message'] ?? '');
      resolve({ grpcStatus, grpcMessage, messageBuf });
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        client.close();
        reject(err);
      }
    });

    req.end(frameGrpcPayload(payload));
  });
}

function detectRivaLanguageCode(text: string): string {
  const devanagariCount = (text.match(/[\u0900-\u097F]/g) || []).length;
  if (devanagariCount >= 2) return 'hi-IN';
  const nonAscii = (text.match(/[^\x00-\x7F]/g) || []).length;
  if (nonAscii > 4) {
    if (/[\u0980-\u09FF]/.test(text)) return 'bn-IN';
    if (/[\u0B80-\u0BFF]/.test(text)) return 'ta-IN';
    if (/[\u0C00-\u0C7F]/.test(text)) return 'te-IN';
    if (/[\u0600-\u06FF]/.test(text)) return 'ar-AR';
    if (/[\u4E00-\u9FFF]/.test(text)) return 'zh-CN';
    if (/[\u3040-\u30FF]/.test(text)) return 'ja-JP';
    if (/[\uAC00-\uD7AF]/.test(text)) return 'ko-KR';
  }
  return 'en-US';
}

export async function synthesizeNvidiaRivaTts(
  text: string,
  nvidiaKey: string,
  preferredModelId?: string
): Promise<{ audioBase64: string; mimeType: string; engine: string; languageCode: string } | null> {
  if (!nvidiaKey) return null;
  const languageCode = detectRivaLanguageCode(text);
  const sampleRate = 22050;

  const candidates = NVIDIA_TTS_MODELS.filter((m) => {
    if (preferredModelId && m.id === preferredModelId) return true;
    return languageCode === 'hi-IN' ? m.supportsHindi : true;
  });
  const ordered = preferredModelId
    ? [
        ...candidates.filter((c) => c.id === preferredModelId),
        ...NVIDIA_TTS_MODELS.filter((c) => c.id !== preferredModelId),
      ]
    : candidates.length > 0
    ? candidates
    : [...NVIDIA_TTS_MODELS];

  for (const tts of ordered) {
    try {
      const payload = Buffer.concat([
        encodeStringField(1, text.slice(0, 800)),
        encodeStringField(2, languageCode === 'hi-IN' && !tts.supportsHindi ? 'en-US' : languageCode),
        encodeIntField(3, 1), // LINEAR_PCM
        encodeIntField(4, sampleRate),
      ]);

      const res = await callNvcfGrpcUnary(
        nvidiaKey,
        tts.functionId,
        '/nvidia.riva.tts.RivaSpeechSynthesis/Synthesize',
        payload,
        15000
      );

      if (res.grpcStatus !== '0' || res.messageBuf.length < 32) {
        continue;
      }

      const audioBytes = extractFirstProtobufBytesField(res.messageBuf, 1) || res.messageBuf;
      if (!audioBytes || audioBytes.length < 32) continue;

      const isAlreadyWav = audioBytes.subarray(0, 4).toString('ascii') === 'RIFF';
      const wavBuf = isAlreadyWav ? audioBytes : wrapPcmAsWav(audioBytes, sampleRate, 1, 16);

      return {
        audioBase64: wavBuf.toString('base64'),
        mimeType: 'audio/wav',
        engine: tts.name,
        languageCode,
      };
    } catch {
      // cascade to next Riva TTS function
    }
  }
  return null;
}

function parseWavAudioInfo(wavBuf: Buffer): { pcm: Buffer; sampleRate: number } | null {
  if (wavBuf.length < 44) return null;
  if (wavBuf.subarray(0, 4).toString('ascii') !== 'RIFF' || wavBuf.subarray(8, 12).toString('ascii') !== 'WAVE') {
    return null;
  }
  const sampleRate = wavBuf.readUInt32LE(24) || 16000;
  const dataMarker = Buffer.from('data');
  const idx = wavBuf.indexOf(dataMarker, 12);
  if (idx === -1 || idx + 8 >= wavBuf.length) {
    return { pcm: wavBuf.subarray(44), sampleRate };
  }
  return { pcm: wavBuf.subarray(idx + 8), sampleRate };
}

export async function transcribeNvidiaRivaAsr(
  audioBuffer: Buffer,
  nvidiaKey: string,
  languageCode: string = 'hi-IN'
): Promise<{ text: string; engine: string } | null> {
  if (!nvidiaKey || audioBuffer.length < 64) return null;
  const wavParsed = parseWavAudioInfo(audioBuffer);
  if (!wavParsed || wavParsed.pcm.length < 32) {
    // Riva unary ASR requires decoded WAV/LINEAR_PCM
    return null;
  }

  const normalizedLang = languageCode.startsWith('hi')
    ? 'hi-IN'
    : languageCode === 'auto'
    ? 'en-US'
    : languageCode.includes('-')
    ? languageCode
    : `${languageCode}-${languageCode.toUpperCase()}`;

  for (const asr of NVIDIA_ASR_MODELS) {
    try {
      const recogConfig = Buffer.concat([
        encodeIntField(1, 1), // LINEAR_PCM
        encodeIntField(2, wavParsed.sampleRate),
        encodeStringField(3, asr.id === 'nvidia/parakeet-ctc-1_1b-asr' ? 'en-US' : normalizedLang),
        encodeIntField(4, 1), // max_alternatives
        encodeIntField(5, 1), // enable_automatic_punctuation
      ]);
      const reqPayload = Buffer.concat([
        encodeBytesField(1, recogConfig),
        encodeBytesField(2, wavParsed.pcm),
      ]);

      const res = await callNvcfGrpcUnary(
        nvidiaKey,
        asr.functionId,
        '/nvidia.riva.asr.RivaSpeechRecognition/Recognize',
        reqPayload,
        15000
      );

      if (res.grpcStatus !== '0' || res.messageBuf.length === 0) {
        console.warn(`[NVIDIA ASR] ${asr.id} returned gRPC status=${res.grpcStatus} (${res.grpcMessage || 'empty'})`);
        continue;
      }

      const transcripts = extractAllStringsFromProtobuf(res.messageBuf, 4)
        .filter((s) => s.length >= 2 && !/^[a-z]{2}$/.test(s) && !/^[a-z]{2}-[A-Z]{2}$/.test(s));
      const cleanText = transcripts.join(' ').replace(/\s+/g, ' ').trim();
      if (cleanText) {
        console.info(`[NVIDIA ASR] Transcribed cleanly via ${asr.id} (${asr.name})`);
        return { text: cleanText, engine: `${asr.name} (${asr.id})` };
      }
    } catch (err: unknown) {
      console.warn(`[NVIDIA ASR] ${asr.id} error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return null;
}

export function stripGenerationCommandPrefix(prompt: string): string {
  const cleaned = (prompt || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:please|can you|could you) /i, '')
    .replace(/^(?:generate|create|draw|make|paint|render) me /i, '')
    .replace(/^(?:generate|create|draw|make|paint|render) /i, '')
    .replace(/^(?:an|a) /i, '')
    .replace(/^(?:image|picture|photo|pic|illustration|artwork) (?:of|about|showing|depicting) /i, '')
    .replace(/^(?:चित्र|फोटो|तस्वीर|इमेज)\s*(?:बनाओ|बनाइए|बनाएं|बना\s*दो|जनरेट\s*करो|दिखाओ)\s*(?:की|का|के)?\s*/i, '')
    .trim();
  const safeClean = cleaned || (prompt || '').trim();
  return safeClean;
}

/**
 * Translates non-English (e.g., Hindi Devanagari) prompts faithfully 1-to-1 into English
 * while stripping only generic command wrappers and passing English/Hinglish prompts verbatim.
 */
export async function enhanceImagePromptWithNvidia(
  prompt: string,
  nvidiaKey: string
): Promise<{ enhancedPrompt: string; wasEnhanced: boolean }> {
  const clean = (prompt || '').trim();
  const stripped = stripGenerationCommandPrefix(clean);
  const isAsciiEnglish = /^[\x00-\x7F]+$/.test(stripped);
  if (!stripped || isAsciiEnglish || !nvidiaKey) {
    return {
      enhancedPrompt: stripped,
      wasEnhanced: Boolean(stripped && stripped !== clean),
    };
  }

  for (const model of ['nvidia/nemotron-3.5-lightning-30b-a3b', 'nvidia/nemotron-3.5-bolt-e4b']) {
    try {
      const res = await governedFetch(
        'https://integrate.api.nvidia.com/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${nvidiaKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: 'system',
                content:
                  'Translate the following image generation prompt faithfully 1-to-1 into natural English. Preserve the user’s exact meaning, subject, setting, and style without adding extra camera/DSLR suffixes, adjectives, or preamble. Output ONLY the English translation.',
              },
              { role: 'user', content: stripped.slice(0, 700) },
            ],
            temperature: 0.1,
            max_tokens: 300,
          }),
          signal: AbortSignal.timeout(6000),
        },
        { provider: 'nvidia', model }
      );
      if (!res.ok) continue;
      const j = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const msgObj = j?.choices?.[0]?.message || {};
      const contentText = String(msgObj.content || '')
        .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
        .replace(/^["']|["']$/g, '')
        .trim();
      if (contentText && contentText.length >= 3 && !/^[A-Za-z]+\(\d+\)/.test(contentText)) {
        return { enhancedPrompt: contentText, wasEnhanced: true };
      }
    } catch {
      // try fast fallback prompt translator
    }
  }

  return {
    enhancedPrompt: stripped,
    wasEnhanced: stripped !== clean,
  };
}

export async function generateNvidiaFluxImage(
  prompt: string,
  nvidiaKey: string,
  aspectRatio: string = '1:1'
): Promise<{ imageUrl: string; engine: string; modelId: string } | null> {
  if (!nvidiaKey) return null;
  const finalPrompt = (prompt || '').trim();
  if (!finalPrompt) return null;
  const deadline = Date.now() + 36000;

  for (const flux of NVIDIA_FLUX_MODELS) {
    const remaining = deadline - Date.now();
    if (remaining < 3500) break;
    try {
      const perModelTimeout = Math.min(flux.timeoutMs, remaining);
      const res = await fetch(flux.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(flux.buildPayload(finalPrompt, aspectRatio)),
        signal: AbortSignal.timeout(perModelTimeout),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(`[NVIDIA Flux] ${flux.id} HTTP ${res.status}: ${errBody.slice(0, 160)}`);
        continue;
      }
      const data = (await res.json()) as {
        artifacts?: Array<{ base64?: string; finishReason?: string }>;
        image?: string;
        data?: Array<{ b64_json?: string }>;
      };
      const b64 = data?.artifacts?.[0]?.base64 || data?.image || data?.data?.[0]?.b64_json;
      if (typeof b64 === 'string' && b64.length > 16000) {
        const mime = data?.artifacts?.[0]?.finishReason ? 'image/jpeg' : 'image/png';
        return {
          imageUrl: `data:${mime};base64,${b64}`,
          engine: flux.name,
          modelId: flux.id,
        };
      }
    } catch (err: unknown) {
      console.warn(`[NVIDIA Flux] ${flux.id} failed: ${err instanceof Error ? err.message : 'timeout/network'}`);
    }
  }
  return null;
}

export async function extractNvidiaOcrContext(
  imageDataUrl: string,
  nvidiaKey: string
): Promise<{ text: string; engine: string } | null> {
  if (!nvidiaKey || !imageDataUrl) return null;
  const cvEndpoints = [
    { id: 'nvidia/nemoretriever-ocr', url: 'https://ai.api.nvidia.com/v1/cv/nvidia/nemoretriever-ocr' },
    { id: 'nvidia/nemotron-ocr-v2', url: 'https://ai.api.nvidia.com/v1/cv/nvidia/nemotron-ocr-v2' },
  ];

  for (const cv of cvEndpoints) {
    try {
      const res = await fetch(cv.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          input: [{ type: 'image_url', url: imageDataUrl }],
        }),
        signal: AbortSignal.timeout(3800),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        data?: Array<{ text_detections?: Array<{ text_prediction?: { text?: string }; text?: string }>; text_prediction?: { text?: string }; text?: string }>;
      };
      const lines: string[] = [];
      const detections = json?.data?.[0]?.text_detections || json?.data || [];
      if (Array.isArray(detections)) {
        for (const item of detections) {
          const txt = item?.text_prediction?.text || item?.text || '';
          if (typeof txt === 'string' && txt.trim()) lines.push(txt.trim());
        }
      }
      const joined = lines.join(' ').trim();
      if (joined) {
        return { text: joined.slice(0, 3000), engine: cv.id };
      }
    } catch {
      // silent background OCR fallback
    }
  }
  return null;
}

export const NVIDIA_IMAGE_EDIT_MODELS = [
  {
    id: 'black-forest-labs/flux-3-image-klein',
    url: 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein',
    name: 'NVIDIA Flux 3 Image Klein',
    timeoutMs: 22000,
    buildPayload: (prompt: string, imageDataUrl: string, aspectRatio: string) => {
      const payload: Record<string, any> = { prompt, image: imageDataUrl };
      if (aspectRatio && aspectRatio !== 'match_input_image') {
        const dims = resolveFluxDimensions(aspectRatio);
        payload.width = dims.width;
        payload.height = dims.height;
      }
      return payload;
    },
  },
  {
    id: 'black-forest-labs/flux.2-klein-4b',
    url: 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.2-klein-4b',
    name: 'NVIDIA Flux 2 Klein 4B',
    timeoutMs: 20000,
    buildPayload: (prompt: string, imageDataUrl: string, aspectRatio: string) => {
      const payload: Record<string, any> = { prompt, image: imageDataUrl };
      if (aspectRatio && aspectRatio !== 'match_input_image') {
        const dims = resolveFluxDimensions(aspectRatio);
        payload.width = dims.width;
        payload.height = dims.height;
      }
      return payload;
    },
  },
] as const;

export async function editNvidiaFluxKontextImage(
  prompt: string,
  imageDataUrl: string,
  nvidiaKey: string,
  aspectRatio: string = 'match_input_image',
  strength?: number
): Promise<{
  imageUrl?: string;
  engine?: string;
  modelId?: string;
  strengthLocked?: number;
  httpStatus?: number;
  error?: string;
}> {
  const lockedStrength = clampDiffusionStrength(strength);
  if (!nvidiaKey || !imageDataUrl) {
    return { strengthLocked: lockedStrength, error: 'Missing NVIDIA_API_KEY or source image' };
  }

  const errors: string[] = [];
  let lastHttpStatus: number | undefined;

  for (const editModel of NVIDIA_IMAGE_EDIT_MODELS) {
    try {
      console.info(`[NVIDIA NIM Image Edit] Sending reference image directly to ${editModel.id} (zero text-to-image fallback)...`);
      const res = await fetch(editModel.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(editModel.buildPayload(prompt, imageDataUrl, aspectRatio)),
        signal: AbortSignal.timeout(editModel.timeoutMs),
      });

      lastHttpStatus = res.status;
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        const exactErr = `NVIDIA ${editModel.id} HTTP ${res.status}: ${errTxt.slice(0, 260)}`;
        console.error(`[NVIDIA Image Edit Error] ${exactErr}`);
        errors.push(exactErr);
        if (res.status === 422 && /example_id/i.test(errTxt)) {
          // NVIDIA NIM Flux genai endpoints do not accept base64 image-to-image inputs directly
          break;
        }
        continue;
      }

      const data = (await res.json()) as {
        artifacts?: Array<{ base64?: string; finishReason?: string }>;
        image?: string;
        data?: Array<{ b64_json?: string }>;
      };
      const b64 = data?.artifacts?.[0]?.base64 || data?.image || data?.data?.[0]?.b64_json;
      if (typeof b64 === 'string' && b64.length > 200) {
        const mime = data?.artifacts?.[0]?.finishReason ? 'image/jpeg' : 'image/png';
        const imageUrl = b64.startsWith('data:image/') ? b64 : `data:${mime};base64,${b64}`;
        return {
          imageUrl,
          engine: editModel.name,
          modelId: editModel.id,
          strengthLocked: lockedStrength,
          httpStatus: 200,
        };
      }

      const emptyErr = `NVIDIA ${editModel.id} returned empty image payload`;
      console.error(`[NVIDIA Image Edit Error] ${emptyErr}`);
      errors.push(emptyErr);
    } catch (err: unknown) {
      const netErr = `NVIDIA ${editModel.id} error: ${err instanceof Error ? err.message : 'network/timeout failure'}`;
      console.error(`[NVIDIA Image Edit Error] ${netErr}`);
      errors.push(netErr);
    }
  }

  return {
    strengthLocked: lockedStrength,
    httpStatus: lastHttpStatus,
    error: errors.join(' | ') || 'All NVIDIA NIM image editing endpoints failed.',
  };
}

const NVIDIA_RETRIEVAL_COOLDOWN_MS = 10 * 60 * 1000;
const nvidiaEmbedCooldownUntil = new Map<string, number>();
const nvidiaRerankCooldownUntil = new Map<string, number>();

export function resetNvidiaRetrievalCooldowns(): void {
  nvidiaEmbedCooldownUntil.clear();
  nvidiaRerankCooldownUntil.clear();
}

function isOnCooldown(map: Map<string, number>, modelId: string, now = Date.now()): boolean {
  const until = map.get(modelId);
  if (!until) return false;
  if (now >= until) {
    map.delete(modelId);
    return false;
  }
  return true;
}

function markCooldown(map: Map<string, number>, modelId: string, now = Date.now()): void {
  map.set(modelId, now + NVIDIA_RETRIEVAL_COOLDOWN_MS);
}

export async function embedWithNvidiaNim(
  texts: string[],
  nvidiaKey: string,
  options: { inputType?: 'passage' | 'query'; preferredModel?: string; strictPreferredOnly?: boolean } = {}
): Promise<{
  vectors: number[][];
  modelId: string;
  dimensions: number;
  latencyMs: number;
} | null> {
  if (!nvidiaKey || texts.length === 0) return null;
  const inputType = options.inputType || 'passage';
  const ordered = options.preferredModel
    ? options.strictPreferredOnly
      ? NVIDIA_EMBED_MODELS.filter((m) => m.id === options.preferredModel)
      : [
          ...NVIDIA_EMBED_MODELS.filter((m) => m.id === options.preferredModel),
          ...NVIDIA_EMBED_MODELS.filter((m) => m.id !== options.preferredModel),
        ]
    : [...NVIDIA_EMBED_MODELS];

  const failures: string[] = [];
  for (const embModel of ordered) {
    if (isOnCooldown(nvidiaEmbedCooldownUntil, embModel.id)) {
      failures.push(`${embModel.id}: skipped (cooldown)`);
      continue;
    }
    const t0 = Date.now();
    try {
      const res = await fetch(embModel.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: embModel.id,
          input: texts.map((t) => t.slice(0, 6000)),
          encoding_format: 'float',
          input_type: inputType,
          truncate: 'END',
        }),
        signal: AbortSignal.timeout(embModel.timeoutMs),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (res.status === 404 || res.status === 429 || res.status >= 500) {
          markCooldown(nvidiaEmbedCooldownUntil, embModel.id);
        }
        failures.push(`${embModel.id}: HTTP ${res.status} ${errBody.slice(0, 100)}`);
        continue;
      }
      const data = (await res.json()) as { data?: Array<{ index?: number; embedding?: unknown }> };
      const sorted = Array.isArray(data?.data)
        ? [...data.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
        : [];
      const vectors = sorted
        .map((item) => item?.embedding)
        .filter((v): v is number[] => Array.isArray(v) && v.length > 0);
      if (vectors.length === texts.length) {
        const dims = vectors[0].length;
        const latencyMs = Date.now() - t0;
        console.info(`[NVIDIA Embed] Model=${embModel.id}, dims=${dims}, count=${vectors.length}, latency=${latencyMs}ms`);
        return { vectors, modelId: embModel.id, dimensions: dims, latencyMs };
      }
      failures.push(`${embModel.id}: incomplete vector count (${vectors.length}/${texts.length})`);
    } catch (err: unknown) {
      markCooldown(nvidiaEmbedCooldownUntil, embModel.id);
      failures.push(`${embModel.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failures.length > 0) {
    console.info(`[NVIDIA Embed] Falling back to local/next provider (${failures.join('; ')})`);
  }
  return null;
}

export async function rerankWithNvidiaNim(
  query: string,
  passages: string[],
  nvidiaKey: string
): Promise<{
  rankings: Array<{ index: number; logit: number; score: number }>;
  modelId: string;
  latencyMs: number;
} | null> {
  if (!nvidiaKey || !query.trim() || passages.length === 0) return null;

  const failures: string[] = [];
  for (const rerankModel of NVIDIA_RERANK_MODELS) {
    if (isOnCooldown(nvidiaRerankCooldownUntil, rerankModel.id)) {
      failures.push(`${rerankModel.id}: skipped (cooldown)`);
      continue;
    }
    const t0 = Date.now();
    try {
      const res = await fetch(rerankModel.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: rerankModel.id,
          query: { text: query.slice(0, 1000) },
          passages: passages.map((p) => ({ text: p.slice(0, 2000) })),
        }),
        signal: AbortSignal.timeout(rerankModel.timeoutMs),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (res.status === 404 || res.status === 429 || res.status >= 500) {
          markCooldown(nvidiaRerankCooldownUntil, rerankModel.id);
        }
        failures.push(`${rerankModel.id}: HTTP ${res.status} ${errBody.slice(0, 100)}`);
        continue;
      }
      const data = (await res.json()) as { rankings?: Array<{ index?: unknown; logit?: unknown }> };
      const rawRankings = Array.isArray(data?.rankings) ? data.rankings : [];
      if (rawRankings.length > 0) {
        const rankings = rawRankings
          .map((r) => {
            const logit = typeof r.logit === 'number' ? r.logit : 0;
            const score = 1 / (1 + Math.exp(-logit));
            return {
              index: Number(r.index),
              logit,
              score: Number(score.toFixed(4)),
            };
          })
          .filter((r) => Number.isInteger(r.index) && r.index >= 0 && r.index < passages.length)
          .sort((a, b) => b.logit - a.logit);
        if (rankings.length > 0) {
          const latencyMs = Date.now() - t0;
          console.info(
            `[NVIDIA Rerank] Model=${rerankModel.id}, candidates=${passages.length}, topIndex=${rankings[0].index}, topLogit=${rankings[0].logit.toFixed(3)}, latency=${latencyMs}ms`
          );
          return { rankings, modelId: rerankModel.id, latencyMs };
        }
      }
      failures.push(`${rerankModel.id}: empty rankings`);
    } catch (err: unknown) {
      markCooldown(nvidiaRerankCooldownUntil, rerankModel.id);
      failures.push(`${rerankModel.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failures.length > 0) {
    console.info(`[NVIDIA Rerank] Falling back to lexical/vector rank (${failures.join('; ')})`);
  }
  return null;
}

export const NVIDIA_SECURITY_GUARD_MODELS = [
  'nvidia/llama-3.1-nemotron-safety-guard-8b-v3',
  'nvidia/llama-3.1-nemotron-safety-guard-multilingual-8b-v1',
] as const;

export async function inspectPromptWithNvidiaSafetyGuardDetailed(
  promptText: string,
  nvidiaKey: string,
  options: { timeoutMs?: number } = {}
): Promise<GuardRunnerOutcome> {
  const t0 = Date.now();
  if (!nvidiaKey) {
    return { status: 'unavailable', details: 'Missing NVIDIA API key', latencyMs: 0 };
  }
  if (!promptText || !promptText.trim()) {
    return { status: 'unavailable', details: 'Empty prompt', latencyMs: 0 };
  }
  const maxBudgetMs = Math.max(250, options.timeoutMs ?? 2000);
  let sawTimeout = false;
  let lastError = '';

  for (const modelId of NVIDIA_SECURITY_GUARD_MODELS) {
    const remainingMs = maxBudgetMs - (Date.now() - t0);
    if (remainingMs <= 100) {
      sawTimeout = true;
      break;
    }
    try {
      const res = await governedFetch(
        'https://integrate.api.nvidia.com/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${nvidiaKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: modelId,
            messages: [{ role: 'user', content: promptText.slice(0, 2000) }],
            max_tokens: 48,
            temperature: 0.0,
          }),
          signal: AbortSignal.timeout(remainingMs),
        },
        { provider: 'nvidia', model: modelId, skipCooldown: true }
      );
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const raw = String(data?.choices?.[0]?.message?.content ?? '').trim();
      if (!raw) {
        lastError = 'Empty classifier output';
        continue;
      }
      const verdict = parseNvidiaSafetyGuardVerdict(raw);
      if (!verdict) {
        lastError = 'Unrecognized classifier verdict';
        continue;
      }
      return {
        status: 'ok',
        isSafe: verdict.isSafe,
        threatType: verdict.isSafe ? null : 'unsafe',
        modelUsed: modelId,
        provider: 'NVIDIA NIM',
        ...(verdict.categories.length > 0 ? { categories: verdict.categories } : {}),
        details: raw.slice(0, 200),
        latencyMs: Date.now() - t0,
      };
    } catch (err: unknown) {
      if (isAbortOrTimeoutError(err)) sawTimeout = true;
      lastError = err instanceof Error ? err.message : String(err);
      console.warn(`[NVIDIA Safety Guard] ${modelId} failed:`, lastError);
    }
  }
  return {
    status: sawTimeout ? 'timeout' : 'error',
    details: lastError || 'NVIDIA guard did not return a verdict',
    latencyMs: Date.now() - t0,
  };
}

export async function inspectPromptWithNvidiaSafetyGuard(
  promptText: string,
  nvidiaKey: string,
  options: { timeoutMs?: number } = {}
): Promise<{ isSafe: boolean; modelUsed: string; details?: string; latencyMs: number } | null> {
  const outcome = await inspectPromptWithNvidiaSafetyGuardDetailed(promptText, nvidiaKey, options);
  if (outcome.status !== 'ok' || !outcome.modelUsed) return null;
  return {
    isSafe: outcome.isSafe !== false,
    modelUsed: outcome.modelUsed,
    details: outcome.details,
    latencyMs: outcome.latencyMs,
  };
}

