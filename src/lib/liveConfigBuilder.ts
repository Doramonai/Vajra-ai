/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Feature-flagged Live WebSocket session config builder (D3).
 * Respects Gemini Live API model capabilities (only native-audio dialog models support enableAffectiveDialog).
 */

import { Behavior, Modality, ThinkingLevel, type FunctionDeclaration } from '@google/genai';

export interface LiveToolDeclarationEntry {
  functionDeclarations?: FunctionDeclaration[];
  googleSearch?: Record<string, never>;
}

export interface LiveSessionConfigOutput {
  responseModalities: Modality[];
  inputAudioTranscription?: {
    languageCodes?: string[];
  };
  outputAudioTranscription?: Record<string, never>;
  speechConfig?: {
    voiceConfig: {
      prebuiltVoiceConfig: {
        voiceName: string;
      };
    };
  };
  tools?: LiveToolDeclarationEntry[];
  systemInstruction?: string;
  contextWindowCompression?: {
    slidingWindow: {
      targetTokens: string;
    };
  };
  sessionResumption?: {
    handle?: string;
  };
  thinkingConfig?: {
    thinkingLevel: ThinkingLevel;
  };
  enableAffectiveDialog?: boolean;
}

export function isEnvFlagEnabled(value: string | undefined): boolean {
  if (!value) return false;
  const norm = value.trim().toLowerCase();
  return norm === 'true' || norm === '1' || norm === 'yes' || norm === 'on';
}

/**
 * Per Gemini Live API compatibility rules:
 * - gemini-2.5-flash-native-audio-* supports enableAffectiveDialog.
 * - gemini-live-1, gemini-live-duplex-1, gemini-4-live-translate, gemini-3.8-live*, and transcribe models omit it.
 */
export function supportsAffectiveDialogModel(model: string): boolean {
  const norm = String(model || '').trim().toLowerCase();
  if (!norm) return false;
  if (
    norm.includes('gemini-4') ||
    norm.includes('gemini-3.8') ||
    norm.includes('gemini-live-') ||
    norm.includes('transcribe')
  ) {
    return false;
  }
  return norm.includes('native-audio');
}

export function buildLiveSessionConfig(params: {
  sessionMode: 'voice' | 'transcribe';
  model: string;
  voice?: string;
  systemInstruction?: string;
  resumeHandle?: string;
  languageCodes?: string[];
  functionDeclarations: FunctionDeclaration[];
  liveNativeSearchEnv?: string;
  liveAffectiveDialogEnv?: string;
}): LiveSessionConfigOutput {
  if (params.sessionMode === 'transcribe') {
    return {
      responseModalities: [Modality.TEXT],
      inputAudioTranscription: {
        languageCodes: params.languageCodes && params.languageCodes.length > 0 ? params.languageCodes : [],
      },
    };
  }

  const toolsForModel: FunctionDeclaration[] =
    params.model === 'gemini-3.8-live-extended-thinking'
      ? params.functionDeclarations.map((fn) => ({ ...fn, behavior: Behavior.NON_BLOCKING }))
      : params.functionDeclarations;

  const tools: LiveToolDeclarationEntry[] = [{ functionDeclarations: toolsForModel }];
  const nativeSearchEnabled = isEnvFlagEnabled(params.liveNativeSearchEnv ?? process.env.LIVE_NATIVE_SEARCH);
  if (nativeSearchEnabled) {
    // Keep web_search inside functionDeclarations as fallback while enabling native Google Search
    tools.push({ googleSearch: {} });
  }

  const config: LiveSessionConfigOutput = {
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: params.voice || 'Kore',
        },
      },
    },
    tools,
    systemInstruction: params.systemInstruction,
    contextWindowCompression: {
      slidingWindow: {
        targetTokens: '32000',
      },
    },
    sessionResumption: params.resumeHandle ? { handle: params.resumeHandle } : {},
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };

  if (params.model === 'gemini-3.8-live-extended-thinking') {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.HIGH };
  }

  const affectiveEnabled = isEnvFlagEnabled(params.liveAffectiveDialogEnv ?? process.env.LIVE_AFFECTIVE_DIALOG);
  if (affectiveEnabled && supportsAffectiveDialogModel(params.model)) {
    config.enableAffectiveDialog = true;
  }

  return config;
}
