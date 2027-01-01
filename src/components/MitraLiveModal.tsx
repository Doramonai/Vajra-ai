import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Monitor,
  MonitorOff,
  Send,
  Brain,
  X,
  RefreshCw,
  Radio,
  Loader2,
  Wifi,
  WifiOff,
  Zap,
  Infinity as InfinityIcon,
  Square,
  Volume2,
  ChevronDown,
  ChevronUp,
  PictureInPicture2,
  Maximize2,
  Globe,
  ExternalLink,
  Eye,
  MoreHorizontal,
  Shield,
} from 'lucide-react';
import { AppBottomSheet, AppSwitch } from './ui/RadixPrimitives';
import { ThemeAccent, MITRA_VOICE_PROFILES } from '../types';
import { upsertDeviceAlarm, saveHardwareState } from '../lib/androidBridge';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { useI18n } from '../i18n';
import {
  VoiceStreamManager,
  PcmAudioChunk,
  VoiceStreamState,
  extractWaveformSamples,
  AcousticFidelityMode,
  AcousticAudioFeatures,
} from '../utils/VoiceStreamManager';
import { androidBridge } from '../bridge/AndroidBridge';
import { auth, authenticatedFetch, getFirebaseAuthHeaders, toSafeCredentialHeader } from '../lib/firebase';
import { LiveVision, LiveVisionHandle } from './LiveVision';
import {
  VisionSourceType,
  VisionAnalysisResult,
  detectVisionCapabilities,
} from '../utils/VisionPipeline';
import {
  AllowedLiveVoice,
  normalizeLiveVoice,
  mergeLiveTranscriptChunk,
  PRIMARY_LIVE_MODEL,
  DUPLEX_LIVE_MODEL,
  LIVE_TRANSLATE_MODEL,
  FALLBACK_LIVE_MODEL,
  PROACTIVE_VISION_MIN_INTERVAL_MS,
  PROACTIVE_VISION_COOLDOWN_MS,
  PROACTIVE_VISION_DIFF_THRESHOLD,
  PROACTIVE_VISION_BARGE_IN_PAUSE_MS,
  shouldSendProactiveVisionFrame,
  resolveLiveModelPriority,
  isEnglishLiveLanguage,
} from '../lib/liveWsProtocol';
import {
  getPreferredVoice,
  setPreferredVoice,
  VOICE_CHANGED_EVENT,
} from '../utils/voiceEngine';
import {
  buildPhoneQuickActionSpec,
  type PhoneQuickActionSpec,
} from '../lib/liveTools';

import { apiUrl } from '../lib/apiBase';
import { SSEParser } from '../lib/sseParser';

const HYBRID_SILENCE_SEND_MS = 1200;

function sanitizeTextForSpokenTts(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~#>|•]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type GeminiLiveVoice = AllowedLiveVoice;

interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: string;
}

interface MitraLiveModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent: ThemeAccent;
  sessionId?: string;
  customGeminiKey?: string;
  preferredVoice?: string;
  preferredLanguage?: string;
  appName?: string;
  isGuestMode?: boolean;
  onRequestSignIn?: () => void;
}

interface LiveInitResponse {
  status: string;
  transportMode?: 'gemini_live_ws' | 'hybrid_voice_live';
  hasGeminiLive?: boolean;
  hasHybridLive?: boolean;
  wsPath?: string;
  primaryModel: string;
  fallbackModel: string;
  duplexMode?: boolean;
  duplexInteractionsEnabled?: boolean;
  duplexStatusNote?: string;
  availableVoices?: GeminiLiveVoice[];
  memoriesCount?: number;
  recalledMemories?: string[];
  systemInstruction: string;
  error?: string | { message?: string };
}

const QUICK_VOICE_IDS: GeminiLiveVoice[] = [
  'Kore',
  'Puck',
  'Zephyr',
  'Aoede',
  'Charon',
  'Fenrir',
  'Sulafat',
];

function getInitialSavedVoice(preferredVoice?: string): GeminiLiveVoice {
  if (preferredVoice) {
    return normalizeLiveVoice(preferredVoice);
  }
  return getPreferredVoice();
}

interface LiveThemeConfig {
  modalBorder: string;
  modalGlow: string;
  headerBadge: string;
  accentText: string;
  orbOuterGlow: string;
  orbBorder: string;
  orbGradient: string;
  robotPrimary: string;
  robotSecondary: string;
  robotEye: string;
  statusPill: string;
  voiceActive: string;
  sendButton: string;
  activeControl: string;
  waveStrokePrimary: string;
  waveStrokeSecondary: string;
  waveDotStart: string;
  waveDotEnd: string;
}

const THEME_CONFIG: Record<ThemeAccent, LiveThemeConfig> = {
  violet: {
    modalBorder: 'border-indigo-500/35',
    modalGlow: 'shadow-[0_0_48px_rgba(79,70,229,0.22)]',
    headerBadge: 'bg-indigo-950/60 border-teal-400/40 text-teal-300',
    accentText: 'text-indigo-400',
    orbOuterGlow: 'shadow-[0_0_44px_rgba(79,70,229,0.32)]',
    orbBorder: 'border-indigo-400/45',
    orbGradient: 'from-indigo-600/20 via-teal-600/10 to-transparent',
    robotPrimary: '#4F46E5',
    robotSecondary: '#0D9488',
    robotEye: '#2DD4BF',
    statusPill: 'bg-teal-950/75 border-teal-500/50 text-teal-200',
    voiceActive: 'bg-gradient-to-r from-indigo-600 to-teal-600 border-teal-400/60 text-white shadow-sm shadow-teal-500/25',
    sendButton: 'bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-500 hover:to-teal-500 border border-indigo-400/40 text-white',
    activeControl: 'bg-indigo-950/80 border-indigo-400/60 text-indigo-200',
    waveStrokePrimary: '#6366F1',
    waveStrokeSecondary: '#14B8A6',
    waveDotStart: '#4F46E5',
    waveDotEnd: '#0D9488',
  },
  amber: {
    modalBorder: 'border-indigo-500/35',
    modalGlow: 'shadow-[0_0_48px_rgba(79,70,229,0.22)]',
    headerBadge: 'bg-indigo-950/60 border-teal-400/40 text-teal-300',
    accentText: 'text-indigo-400',
    orbOuterGlow: 'shadow-[0_0_44px_rgba(79,70,229,0.32)]',
    orbBorder: 'border-indigo-400/45',
    orbGradient: 'from-indigo-600/20 via-teal-600/10 to-transparent',
    robotPrimary: '#4F46E5',
    robotSecondary: '#0D9488',
    robotEye: '#2DD4BF',
    statusPill: 'bg-teal-950/75 border-teal-500/50 text-teal-200',
    voiceActive: 'bg-gradient-to-r from-indigo-600 to-teal-600 border-teal-400/60 text-white shadow-sm shadow-teal-500/25',
    sendButton: 'bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-500 hover:to-teal-500 border border-indigo-400/40 text-white',
    activeControl: 'bg-indigo-950/80 border-indigo-400/60 text-indigo-200',
    waveStrokePrimary: '#6366F1',
    waveStrokeSecondary: '#14B8A6',
    waveDotStart: '#4F46E5',
    waveDotEnd: '#0D9488',
  },
  cyan: {
    modalBorder: 'border-teal-500/35',
    modalGlow: 'shadow-[0_0_48px_rgba(13,148,136,0.22)]',
    headerBadge: 'bg-teal-950/60 border-teal-400/45 text-teal-200',
    accentText: 'text-teal-400',
    orbOuterGlow: 'shadow-[0_0_44px_rgba(13,148,136,0.32)]',
    orbBorder: 'border-teal-400/45',
    orbGradient: 'from-teal-500/20 via-indigo-600/10 to-transparent',
    robotPrimary: '#4F46E5',
    robotSecondary: '#0D9488',
    robotEye: '#5EEAD4',
    statusPill: 'bg-teal-950/75 border-teal-500/50 text-teal-200',
    voiceActive: 'bg-gradient-to-r from-indigo-600 to-teal-600 border-teal-400/60 text-white shadow-sm shadow-teal-500/25',
    sendButton: 'bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-500 hover:to-teal-500 border border-teal-400/40 text-white',
    activeControl: 'bg-teal-950/80 border-teal-400/60 text-teal-200',
    waveStrokePrimary: '#14B8A6',
    waveStrokeSecondary: '#6366F1',
    waveDotStart: '#4F46E5',
    waveDotEnd: '#0D9488',
  },
  emerald: {
    modalBorder: 'border-teal-500/35',
    modalGlow: 'shadow-[0_0_48px_rgba(13,148,136,0.22)]',
    headerBadge: 'bg-teal-950/60 border-teal-400/45 text-teal-200',
    accentText: 'text-teal-400',
    orbOuterGlow: 'shadow-[0_0_44px_rgba(13,148,136,0.32)]',
    orbBorder: 'border-teal-400/45',
    orbGradient: 'from-teal-500/20 via-indigo-600/10 to-transparent',
    robotPrimary: '#4F46E5',
    robotSecondary: '#0D9488',
    robotEye: '#5EEAD4',
    statusPill: 'bg-teal-950/75 border-teal-500/50 text-teal-200',
    voiceActive: 'bg-gradient-to-r from-indigo-600 to-teal-600 border-teal-400/60 text-white shadow-sm shadow-teal-500/25',
    sendButton: 'bg-gradient-to-r from-indigo-600 to-teal-600 hover:from-indigo-500 hover:to-teal-500 border border-teal-400/40 text-white',
    activeControl: 'bg-teal-950/80 border-teal-400/60 text-teal-200',
    waveStrokePrimary: '#14B8A6',
    waveStrokeSecondary: '#6366F1',
    waveDotStart: '#4F46E5',
    waveDotEnd: '#0D9488',
  },
};

type CallPhase = 'idle' | 'initializing' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export const MitraLiveModal: React.FC<MitraLiveModalProps> = ({
  isOpen,
  onClose,
  themeAccent,
  sessionId,
  customGeminiKey,
  preferredVoice,
  preferredLanguage = 'auto',
  appName,
  isGuestMode = false,
  onRequestSignIn,
}) => {
  const { t } = useI18n();
  const brand = resolveActiveBrandIdentity(appName || t('brand.defaultAppName'));
  const styles = THEME_CONFIG[themeAccent] || THEME_CONFIG.violet;

  const [callPhase, setCallPhase] = useState<CallPhase>('idle');
  const [statusMessage, setStatusMessage] = useState<string>(() => t('mitraLive.wsConnecting'));
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isAuthRequiredError, setIsAuthRequiredError] = useState<boolean>(false);
  const [activeModel, setActiveModel] = useState<string>(PRIMARY_LIVE_MODEL);
  const [duplexModeEnabled, setDuplexModeEnabled] = useState<boolean>(false);
  const [duplexInteractionsAvailable, setDuplexInteractionsAvailable] = useState<boolean>(false);
  const [duplexUnavailableNote, setDuplexUnavailableNote] = useState<string>(() =>
    t('mitraLive.standardLiveNote')
  );
  const [liveTranslateEnabled, setLiveTranslateEnabled] = useState<boolean>(false);
  const [selectedVoice, setSelectedVoice] = useState<GeminiLiveVoice>(() =>
    getInitialSavedVoice(preferredVoice)
  );
  const [showAllVoices, setShowAllVoices] = useState<boolean>(false);
  const [voiceGenderFilter, setVoiceGenderFilter] = useState<'all' | 'female' | 'male'>('all');
  const [previewingVoice, setPreviewingVoice] = useState<GeminiLiveVoice | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [visionSource, setVisionSource] = useState<VisionSourceType>('none');
  const [hasVisionError, setHasVisionError] = useState<boolean>(false);
  const [isVisionExpanded, setIsVisionExpanded] = useState<boolean>(false);
  const [visionCapabilities] = useState(() => detectVisionCapabilities());
  const [isAiSpeaking, setIsAiSpeaking] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [memoriesCount, setMemoriesCount] = useState<number>(0);
  const [recalledMemories, setRecalledMemories] = useState<string[]>([]);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [textInput, setTextInput] = useState<string>('');
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [resumptionActive, setResumptionActive] = useState<boolean>(false);
  const [isSavingMemory, setIsSavingMemory] = useState<boolean>(false);
  const [micStreamState, setMicStreamState] = useState<VoiceStreamState>('idle');
  const [sessionEpoch, setSessionEpoch] = useState<number>(0);
  const [serverAckedVideoFrames, setServerAckedVideoFrames] = useState<number>(0);
  const [pipMode, setPipMode] = useState<'none' | 'document_pip' | 'floating_pill'>('none');
  const [pipContainer, setPipContainer] = useState<HTMLElement | null>(null);
  const [isMoreSheetOpen, setIsMoreSheetOpen] = useState<boolean>(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const prefersReducedMotionRef = useRef<boolean>(prefersReducedMotion);
  prefersReducedMotionRef.current = prefersReducedMotion;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      setPrefersReducedMotion(mq.matches);
      prefersReducedMotionRef.current = mq.matches;
    };
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);
  const [acousticMode, setAcousticMode] = useState<AcousticFidelityMode>('voice-focus');
  const [acousticFeatures, setAcousticFeatures] = useState<AcousticAudioFeatures>({
    rms: 0,
    speechEnergy: 0,
    musicHarmonicEnergy: 0,
    ambientEnergy: 0,
    isSpeechDetected: false,
    isMusicDetected: false,
    isAmbientDetected: false,
    activeMode: 'voice-focus',
  });
  const [activeToolActivity, setActiveToolActivity] = useState<{
    name: string;
    status: 'running' | 'completed';
    query?: string;
  } | null>(null);
  const [liveToolSources, setLiveToolSources] = useState<Array<{ title: string; url: string }>>([]);

  const [proactiveVisionEnabled, setProactiveVisionEnabled] = useState<boolean>(false);
  const [proactiveStatus, setProactiveStatus] = useState<'off' | 'watching' | 'paused'>('off');
  const proactiveVisionEnabledRef = useRef<boolean>(false);
  proactiveVisionEnabledRef.current = proactiveVisionEnabled;
  const lastProactiveSentRef = useRef<number>(0);
  const proactiveIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastProactiveSigRef = useRef<Uint8ClampedArray | null>(null);
  const lastUserSpeechAtRef = useRef<number>(0);

  useEffect(() => {
    if (visionSource !== 'camera' && proactiveVisionEnabled) {
      setProactiveVisionEnabled(false);
      proactiveVisionEnabledRef.current = false;
      setProactiveStatus('off');
      lastProactiveSigRef.current = null;
    }
  }, [visionSource, proactiveVisionEnabled]);

  useEffect(() => {
    if (!proactiveVisionEnabled || visionSource !== 'camera' || callPhase !== 'connected') {
      if (proactiveIntervalRef.current) {
        clearInterval(proactiveIntervalRef.current);
        proactiveIntervalRef.current = null;
      }
      setProactiveStatus(proactiveVisionEnabled ? 'paused' : 'off');
      if (!proactiveVisionEnabled || visionSource !== 'camera') {
        lastProactiveSigRef.current = null;
      }
      return;
    }

    setProactiveStatus('watching');

    proactiveIntervalRef.current = setInterval(() => {
      if (!proactiveVisionEnabledRef.current || visionSource !== 'camera' || callPhase !== 'connected') {
        return;
      }

      const now = Date.now();
      const userSpeakingNow = !isMutedRef.current && micLevelRef.current > 0.032;
      if (userSpeakingNow) {
        lastUserSpeechAtRef.current = now;
      }

      const snap = liveVisionRef.current?.captureProactiveSnapshot?.(lastProactiveSigRef.current);
      if (!snap) {
        return;
      }

      const gate = shouldSendProactiveVisionFrame({
        enabled: proactiveVisionEnabledRef.current,
        cameraActive: visionSource === 'camera',
        connected: callPhase === 'connected',
        aiSpeaking: aiSpeakingRef.current,
        userSpeaking: userSpeakingNow,
        isBusy: isHybridTurnBusyRef.current,
        nowMs: now,
        lastSentAtMs: lastProactiveSentRef.current,
        lastUserSpeechAtMs: lastUserSpeechAtRef.current,
        cooldownMs: PROACTIVE_VISION_COOLDOWN_MS,
        bargeInPauseMs: PROACTIVE_VISION_BARGE_IN_PAUSE_MS,
        diffScore: snap.diffScore,
        diffThreshold: PROACTIVE_VISION_DIFF_THRESHOLD,
      });

      if (gate.reason === 'ai_speaking' || gate.reason === 'user_speaking' || gate.reason === 'barge_in_pause' || gate.reason === 'busy') {
        setProactiveStatus('paused');
        return;
      }
      setProactiveStatus('watching');

      if (!gate.send) {
        return;
      }

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && setupCompleteRef.current) {
        try {
          ws.send(
            JSON.stringify({
              realtimeInput: {
                mediaChunks: [
                  {
                    mimeType: 'image/jpeg',
                    data: snap.base64Jpeg,
                  },
                ],
              },
              proactiveVision: true,
            })
          );
          lastProactiveSigRef.current = snap.lumaSignature;
          lastProactiveSentRef.current = now;
        } catch {
          // Non-fatal: keep Live Voice call running smoothly
        }
      }
    }, PROACTIVE_VISION_MIN_INTERVAL_MS);

    return () => {
      if (proactiveIntervalRef.current) {
        clearInterval(proactiveIntervalRef.current);
        proactiveIntervalRef.current = null;
      }
    };
  }, [proactiveVisionEnabled, visionSource, callPhase]);

  const pipWindowRef = useRef<Window | null>(null);
  const toolActivityClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Refs to avoid stale closures inside WebSocket & AudioWorklet callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const voiceManagerRef = useRef<VoiceStreamManager | null>(null);
  const liveVisionRef = useRef<LiveVisionHandle | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const hybridAudioRef = useRef<HTMLAudioElement | null>(null);
  const hybridAbortRef = useRef<AbortController | null>(null);
  const hybridSilenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hybridPendingTranscriptRef = useRef<string>('');
  const hybridTtsEpochRef = useRef<number>(0);
  const speechRecRef = useRef<any>(null);
  const transportModeRef = useRef<'gemini_live_ws' | 'hybrid_voice_live'>('gemini_live_ws');
  const isHybridTurnBusyRef = useRef<boolean>(false);
  const [isHybridThinking, setIsHybridThinking] = useState<boolean>(false);
  const acousticModeRef = useRef<AcousticFidelityMode>('voice-focus');
  const isMutedRef = useRef<boolean>(false);
  const setupCompleteRef = useRef<boolean>(false);
  const intentionalCloseRef = useRef<boolean>(false);
  const isSilentReconnectRef = useRef<boolean>(false);
  const resumeHandleRef = useRef<string | null>(null);
  const wsPathRef = useRef<string>('/live-ws');
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const primaryModelRef = useRef<string>(PRIMARY_LIVE_MODEL);
  const fallbackModelRef = useRef<string>(FALLBACK_LIVE_MODEL);
  const activeModelRef = useRef<string>(PRIMARY_LIVE_MODEL);
  const confirmedActiveModelRef = useRef<string | null>(null);
  const selectedVoiceRef = useRef<GeminiLiveVoice>(getInitialSavedVoice(preferredVoice));
  const baseSystemInstructionRef = useRef<string>('');
  const transcriptRef = useRef<TranscriptEntry[]>([]);
  const callSessionIdRef = useRef<string>(`mitra-live-${Date.now()}`);
  const elapsedSecRef = useRef<number>(0);
  const micLevelRef = useRef<number>(0);
  const aiSpeakingRef = useRef<boolean>(false);
  const aiSpeakingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const memorySavedRef = useRef<boolean>(false);
  const fallbackTriedRef = useRef<boolean>(false);
  const audioChunksSentRef = useRef<number>(0);
  const latestPcmWaveRef = useRef<number[]>(new Array(48).fill(0));
  const smoothedBarsRef = useRef<number[]>(new Array(28).fill(0.08));

  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveformRafRef = useRef<number | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    acousticModeRef.current = acousticMode;
  }, [acousticMode]);

  useEffect(() => {
    selectedVoiceRef.current = selectedVoice;
  }, [selectedVoice]);

  useEffect(() => {
    if (preferredVoice) {
      const normalized = normalizeLiveVoice(preferredVoice);
      if (normalized !== selectedVoiceRef.current) {
        setSelectedVoice(normalized);
        selectedVoiceRef.current = normalized;
      }
    }
  }, [preferredVoice]);

  useEffect(() => {
    const onExternalVoiceChange = (e: any) => {
      const next = normalizeLiveVoice(e?.detail?.voice || getPreferredVoice());
      if (next !== selectedVoiceRef.current) {
        setSelectedVoice(next);
        selectedVoiceRef.current = next;
      }
    };
    window.addEventListener(VOICE_CHANGED_EVENT, onExternalVoiceChange);
    return () => window.removeEventListener(VOICE_CHANGED_EVENT, onExternalVoiceChange);
  }, []);

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  useEffect(() => {
    elapsedSecRef.current = elapsedSec;
  }, [elapsedSec]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript]);

  useEffect(() => {
    if (!isOpen) {
      liveVisionRef.current?.stopVision();
      setVisionSource('none');
      setHasVisionError(false);
      setIsVisionExpanded(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || (callPhase !== 'connected' && callPhase !== 'reconnecting')) return;
    const timer = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen, callPhase]);

  // Real-time acoustic feature extraction loop (foreground speech vs background music vs ambient voices)
  useEffect(() => {
    if (!isOpen || callPhase !== 'connected') return;
    const timer = setInterval(() => {
      if (voiceManagerRef.current && micStreamState === 'capturing' && !isMuted) {
        setAcousticFeatures(voiceManagerRef.current.getAcousticFeatures());
      }
    }, 260);
    return () => clearInterval(timer);
  }, [isOpen, callPhase, micStreamState, isMuted]);

  const handleToggleAcousticMode = async () => {
    const nextMode: AcousticFidelityMode =
      acousticMode === 'high-fidelity' ? 'voice-focus' : 'high-fidelity';
    setAcousticMode(nextMode);
    await voiceManagerRef.current?.setAcousticMode(nextMode);
  };

  const handleAcousticAnalysisRequest = () => {
    const promptText =
      '[Acoustic Analysis Request]: Analyze the current acoustic environment in detail. Is background music or songs playing? What style or melody is it? Are secondary people talking in the background? Please separate the foreground user voice from the background music and ambient speech, and tell me clearly what you hear in Hindi.';
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && setupCompleteRef.current) {
      ws.send(
        JSON.stringify({
          type: 'text',
          text: promptText,
        })
      );
      appendOrMergeTranscript('user', t('mitraLive.acousticUserLabel'), false);
      return;
    }
    if (transportModeRef.current === 'hybrid_voice_live') {
      void sendHybridLiveTurn(t('mitraLive.acousticHybridPrompt'));
    }
  };

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const appendOrMergeTranscript = useCallback(
    (role: 'user' | 'assistant' | 'system', rawText: string, appendChunk = false) => {
      if (!rawText || !rawText.trim()) return;

      setTranscript((prev) => {
        if (appendChunk && prev.length > 0 && prev[prev.length - 1].role === role) {
          const updated = [...prev];
          const last = updated[updated.length - 1];
          const merged = mergeLiveTranscriptChunk(last.text, rawText);
          updated[updated.length - 1] = {
            ...last,
            text: merged,
          };
          return updated;
        }
        return [
          ...prev,
          {
            id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role,
            text: rawText.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim(),
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ];
      });
    },
    []
  );

  const stopVideoFeed = useCallback(() => {
    liveVisionRef.current?.stopVision();
    setVisionSource('none');
    setHasVisionError(false);
    setServerAckedVideoFrames(0);
  }, []);

  const syncMemoryToChromaDb = useCallback(async () => {
    const entries = transcriptRef.current.filter((e) => e.role === 'user' || e.role === 'assistant');
    if (entries.length === 0 || memorySavedRef.current) return;

    memorySavedRef.current = true;
    setIsSavingMemory(true);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      await fetch(apiUrl('/api/live/save-memory'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          appName: brand.fullName,
          sessionId: callSessionIdRef.current,
          durationSec: elapsedSecRef.current,
          modelUsed: activeModelRef.current,
          transcript: entries.map((e) => ({
            role: e.role,
            text: e.text,
            timestamp: e.timestamp,
          })),
        }),
      });
    } catch (err) {
      console.warn('[Mitra Live] Chroma Vector DB memory save notice:', err);
    } finally {
      setIsSavingMemory(false);
    }
  }, [brand.fullName]);

  const interruptHybridPlayback = useCallback(() => {
    hybridTtsEpochRef.current += 1;
    if (hybridAbortRef.current) {
      try {
        hybridAbortRef.current.abort();
      } catch {
        // ignore
      }
      hybridAbortRef.current = null;
    }
    if (hybridAudioRef.current) {
      try {
        hybridAudioRef.current.pause();
        hybridAudioRef.current.src = '';
      } catch {
        // ignore
      }
      hybridAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    aiSpeakingRef.current = false;
    setIsAiSpeaking(false);
    isHybridTurnBusyRef.current = false;
    setIsHybridThinking(false);
  }, []);

  const stopHybridSpeechAndAudio = useCallback(() => {
    if (hybridSilenceTimerRef.current) {
      clearTimeout(hybridSilenceTimerRef.current);
      hybridSilenceTimerRef.current = null;
    }
    hybridPendingTranscriptRef.current = '';
    if (speechRecRef.current) {
      try {
        speechRecRef.current.onend = null;
        speechRecRef.current.onerror = null;
        speechRecRef.current.onresult = null;
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
    interruptHybridPlayback();
  }, [interruptHybridPlayback]);

  const cleanupSession = useCallback(
    async (saveMemory = false) => {
      intentionalCloseRef.current = true;
      setupCompleteRef.current = false;
      stopHybridSpeechAndAudio();

      if (aiSpeakingTimerRef.current) {
        clearTimeout(aiSpeakingTimerRef.current);
        aiSpeakingTimerRef.current = null;
      }
      if (pingTimerRef.current) {
        clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (toolActivityClearTimerRef.current) {
        clearTimeout(toolActivityClearTimerRef.current);
        toolActivityClearTimerRef.current = null;
      }
      setActiveToolActivity(null);
      setLiveToolSources([]);
      reconnectAttemptsRef.current = 0;
      if (previewAudioRef.current) {
        try {
          previewAudioRef.current.pause();
          previewAudioRef.current.src = '';
        } catch {
          // ignore
        }
        previewAudioRef.current = null;
        setPreviewingVoice(null);
      }

      setProactiveVisionEnabled(false);
      proactiveVisionEnabledRef.current = false;
      setProactiveStatus('off');
      if (proactiveIntervalRef.current) {
        clearInterval(proactiveIntervalRef.current);
        proactiveIntervalRef.current = null;
      }
      lastProactiveSigRef.current = null;
      lastProactiveSentRef.current = 0;

      stopVideoFeed();

      if (voiceManagerRef.current) {
        await voiceManagerRef.current.destroy();
        voiceManagerRef.current = null;
      }

      if (wsRef.current) {
        try {
          if (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING) {
            wsRef.current.close(1000, 'Call ended');
          }
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      if (saveMemory) {
        await syncMemoryToChromaDb();
      }
      if (pipWindowRef.current) {
        try {
          pipWindowRef.current.close();
        } catch {
          // ignore
        }
        pipWindowRef.current = null;
      }
      setPipContainer(null);
      setPipMode('none');
    },
    [stopHybridSpeechAndAudio, stopVideoFeed, syncMemoryToChromaDb]
  );

  const executeBrowserPhoneQuickAction = useCallback(
    async (rawPayload: Partial<PhoneQuickActionSpec> & { rawTarget?: string; target?: string; message?: string }) => {
      const spec: PhoneQuickActionSpec =
        rawPayload && rawPayload.ok === true && rawPayload.action
          ? (rawPayload as PhoneQuickActionSpec)
          : buildPhoneQuickActionSpec({
              action: String(rawPayload?.action || ''),
              target: String(rawPayload?.rawTarget || rawPayload?.target || rawPayload?.sanitizedTarget || ''),
              message: String(rawPayload?.message || ''),
            });

      if (!spec.ok) {
        const errMsg = spec.error || t('mitraLive.invalidPhoneCmd');
        appendOrMergeTranscript('system', `⚠️ ${errMsg}`, false);
        return;
      }

      try {
        if (spec.action === 'call' || spec.action === 'whatsapp' || spec.action === 'sms' || spec.action === 'email' || spec.action === 'maps') {
          if (spec.url && typeof document !== 'undefined') {
            const link = document.createElement('a');
            link.href = spec.url;
            link.rel = 'noopener noreferrer';
            if (spec.externalTab) {
              link.target = '_blank';
            }
            link.style.display = 'none';
            document.body.appendChild(link);
            link.click();
            link.remove();
          }
          const actionLabels: Record<string, string> = {
            call: t('mitraLive.actionCall'),
            whatsapp: t('mitraLive.actionWhatsapp'),
            sms: t('mitraLive.actionSms'),
            email: t('mitraLive.actionEmail'),
            maps: t('mitraLive.actionMaps'),
          };
          const note = t('mitraLive.actionBrowserNote', { label: actionLabels[spec.action] || spec.action, target: spec.sanitizedTarget ? ` (${spec.sanitizedTarget})` : '' });
          appendOrMergeTranscript('system', note, false);
          setStatusMessage(note);
          return;
        }

        if (spec.action === 'flashlight') {
          const desiredState = Boolean(spec.flashlightState);
          const res = await androidBridge.executeCommand({
            action: 'TOGGLE_FLASHLIGHT',
            payload: { state: desiredState },
          });
          const note = res?.success
            ? t('mitraLive.torchToggledDetail', { state: desiredState ? 'ON' : 'OFF', message: res.message })
            : t('mitraLive.torchUnavailable', { message: res?.message || t('mitraLive.nativeAndroidRequired') });
          appendOrMergeTranscript('system', note, false);
          setStatusMessage(note);
          return;
        }

        if (spec.action === 'battery') {
          if (typeof navigator !== 'undefined' && 'getBattery' in navigator && typeof (navigator as any).getBattery === 'function') {
            const battery = await (navigator as any).getBattery();
            const pct = Math.round(Number(battery.level || 0) * 100);
            const chargingText = battery.charging ? t('mitraLive.chargingOn') : t('mitraLive.chargingOff');
            const note = t('mitraLive.batteryStatus', { pct, status: chargingText });
            appendOrMergeTranscript('system', note, false);
            setStatusMessage(note);
          } else {
            const note = t('mitraLive.batteryUnavailable');
            appendOrMergeTranscript('system', note, false);
            setStatusMessage(note);
          }
          return;
        }

        if (spec.action === 'vibrate') {
          const ms = spec.durationMs || 200;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            const triggered = navigator.vibrate(ms);
            const note = triggered
              ? t('mitraLive.vibratedMs', { ms })
              : t('mitraLive.vibrateUnsupported');
            appendOrMergeTranscript('system', note, false);
            setStatusMessage(note);
          } else {
            const note = t('mitraLive.vibrateApiMissing');
            appendOrMergeTranscript('system', note, false);
          }
        }
      } catch (actErr: any) {
        appendOrMergeTranscript('system', t('mitraLive.phoneActionError', { error: actErr?.message || 'Unknown error' }), false);
      }
    },
    [appendOrMergeTranscript, t]
  );

  const executeLiveDeviceBridgeCommand = useCallback(
    async (cmd: any) => {
      if (!cmd) return;
      const tool = cmd.tool || cmd.action;
      const args = cmd.args || {};

      try {
        if (tool === 'set_device_alarm') {
          const { alarm } = upsertDeviceAlarm({
            time: args.time || cmd.alarm?.time || '07:00',
            label: args.label || cmd.alarm?.label || `${brand.englishName} Alarm`,
            enabled: true,
          });
          const msg = t('mitraLive.alarmReminderSet', { time: alarm.time, label: alarm.label });
          appendOrMergeTranscript('system', msg, false);
          setStatusMessage(msg);
          return;
        }

        if (tool === 'control_device_flashlight') {
          const rawAction = String(args.action || '').toLowerCase();
          const state =
            typeof args.state === 'boolean'
              ? args.state
              : rawAction === 'on' || rawAction === 'enable'
              ? true
              : rawAction === 'off' || rawAction === 'disable'
              ? false
              : undefined;
          const res = await androidBridge.executeCommand({
            action: 'TOGGLE_FLASHLIGHT',
            payload: { state, action: rawAction },
          });
          if (res?.success && typeof res?.data === 'boolean') {
            saveHardwareState({ flashlight: res.data });
          }
          const finalLabel = res?.data === false ? 'OFF' : 'ON';
          const msg = res?.success
            ? t('mitraLive.torchToggled', { state: finalLabel })
            : t('mitraLive.torchUnsupportedShort', { message: res?.message || t('mitraLive.nativeAndroidRequired') });
          appendOrMergeTranscript('system', msg, false);
          setStatusMessage(msg);
          return;
        }

        if (tool === 'adjust_device_settings') {
          const applied: string[] = [];
          const unsupported: string[] = [];
          if (typeof args.brightness === 'number' && Number.isFinite(args.brightness)) {
            const b = Math.max(0, Math.min(100, Math.round(args.brightness)));
            const res = await androidBridge.executeCommand({ action: 'SET_BRIGHTNESS', payload: { level: b } });
            if (res?.success) {
              saveHardwareState({ brightness: b });
              applied.push(t('mitraLive.brightnessPct', { val: b }));
            } else {
              unsupported.push(t('mitraLive.brightnessLabel'));
            }
          }
          if (typeof args.volume === 'number' && Number.isFinite(args.volume)) {
            const v = Math.max(0, Math.min(100, Math.round(args.volume)));
            const res = await androidBridge.executeCommand({ action: 'SET_VOLUME', payload: { volume: v } });
            if (res?.success) {
              saveHardwareState({ volume: v });
              applied.push(t('mitraLive.volumePct', { val: v }));
            } else {
              unsupported.push(t('mitraLive.volumeLabel'));
            }
          }
          if (applied.length === 0 && unsupported.length === 0 && args.setting !== undefined) {
            const setting = String(args.setting || '').toLowerCase();
            const value = Number(args.value);
            const isBright = setting.includes('bright');
            const clamped = Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 75;
            const res = await androidBridge.executeCommand({
              action: isBright ? 'SET_BRIGHTNESS' : 'SET_VOLUME',
              payload: isBright ? { level: clamped } : { volume: clamped },
            });
            if (res?.success) {
              saveHardwareState(isBright ? { brightness: clamped } : { volume: clamped });
              applied.push(`${setting} = ${clamped}%`);
            } else {
              unsupported.push(setting || t('mitraLive.deviceSettingLabel'));
            }
          }
          const msg =
            applied.length > 0 && unsupported.length === 0
              ? t('mitraLive.settingsUpdated', { items: applied.join(', ') })
              : t('mitraLive.settingsUnsupported', { items: unsupported.join(', ') || 'brightness/volume' });
          appendOrMergeTranscript('system', msg, false);
          setStatusMessage(msg);
          return;
        }

        if (tool === 'get_device_status') {
          let batteryInfo = t('mitraLive.checked');
          if (typeof navigator !== 'undefined' && 'getBattery' in navigator && typeof (navigator as any).getBattery === 'function') {
            try {
              const b = await (navigator as any).getBattery();
              batteryInfo = `${Math.round(b.level * 100)}% (${b.charging ? t('mitraLive.chargingShort') : t('mitraLive.onBattery')})`;
            } catch {}
          }
          const msg = t('mitraLive.deviceStatusMsg', { battery: batteryInfo });
          appendOrMergeTranscript('system', msg, false);
          setStatusMessage(msg);
          return;
        }

        if (tool === 'browse_device_files') {
          const query = String(args.query || args.folder || 'recent').trim();
          const msg = t('mitraLive.fileCheckNote', { query });
          appendOrMergeTranscript('system', msg, false);
          setStatusMessage(msg);
          return;
        }
      } catch (cmdErr: any) {
        appendOrMergeTranscript('system', t('mitraLive.bridgeError', { error: cmdErr?.message || 'Error' }), false);
      }
    },
    [appendOrMergeTranscript, brand.englishName, t]
  );

  const parseWsMessageData = async (rawData: unknown): Promise<any | null> => {
    try {
      let text = '';
      if (typeof rawData === 'string') {
        text = rawData;
      } else if (rawData instanceof Blob) {
        text = await rawData.text();
      } else if (rawData instanceof ArrayBuffer) {
        text = new TextDecoder().decode(rawData);
      }
      if (!text) return null;
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  const getOrCreateVoiceManager = useCallback(() => {
    if (!voiceManagerRef.current) {
      voiceManagerRef.current = new VoiceStreamManager(
        {
          onPcmChunk: (chunk: PcmAudioChunk) => {
            if (!isMutedRef.current) {
              latestPcmWaveRef.current = extractWaveformSamples(chunk.pcm16, 48);
            }
            // In Hybrid Voice Live mode, speech transcription is handled by Web SpeechRecognition + chat API
            if (transportModeRef.current !== 'gemini_live_ws') {
              return;
            }
            const ws = wsRef.current;
            if (!ws || ws.readyState !== WebSocket.OPEN || !setupCompleteRef.current || isMutedRef.current) {
              return;
            }
            // Prevent self-echo buzzing loop when AI speaker output bleeds faintly into mic
            if (aiSpeakingRef.current && acousticModeRef.current === 'voice-focus' && chunk.rmsVolume < 0.018) {
              return;
            }
            audioChunksSentRef.current += 1;
            if (audioChunksSentRef.current === 1 || audioChunksSentRef.current % 50 === 0) {
              const diag = voiceManagerRef.current?.getDiagnostics();
              console.info(
                `[Mitra Live] Sent PCM audio chunk #${audioChunksSentRef.current} (${chunk.buffer.byteLength}B, engine=${diag?.captureEngine || 'unknown'}, ctxRate=${diag?.captureSampleRate || '?'}Hz -> 16kHz, rms=${chunk.rmsVolume.toFixed(4)})`
              );
            }
            ws.send(
              JSON.stringify({
                type: 'audio',
                mimeType: 'audio/pcm;rate=16000',
                data: chunk.base64,
              })
            );
          },
          onVolumeChange: (rms) => {
            micLevelRef.current = rms;
            if (!isMutedRef.current && rms > 0.032) {
              lastUserSpeechAtRef.current = Date.now();
            }
            setMicLevel(rms);
          },
          onStateChange: (nextState) => {
            setMicStreamState(nextState);
          },
          onPlaybackStateChange: (playing) => {
            aiSpeakingRef.current = playing;
            setIsAiSpeaking(playing);
          },
          onError: (err) => {
            const msg = err?.message || t('mitraLive.micAccessError');
            setStatusMessage(msg);
            setErrorMessage(msg);
          },
          onAudioTelemetry: (event) => {
            void androidBridge.executeCommand({
              action: 'LOG_AUDIO_TELEMETRY',
              payload: event,
            });
          },
        },
        {
          playbackSampleRate: 24000,
          playbackLeadTimeSec: 0.1,
          preferAudioWorklet: true,
          acousticMode: acousticModeRef.current,
        }
      );
    }
    return voiceManagerRef.current;
  }, []);

  const ensureAudioPipeline = useCallback(async () => {
    const manager = getOrCreateVoiceManager();
    await manager.warmUpAudio();
    const currentState = manager.getState();
    if (currentState !== 'capturing' && currentState !== 'initializing' && currentState !== 'paused') {
      await manager.startCapture();
      if (isMutedRef.current) {
        manager.pauseCapture();
      }
    }
  }, [getOrCreateVoiceManager]);

  const connectLiveWebSocket = useCallback(
    (modelToUse: string, voiceToUse: GeminiLiveVoice, useResumeHandle = false) => {
      if (pingTimerRef.current) {
        clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }

      if (wsRef.current) {
        const oldWs = wsRef.current;
        wsRef.current = null;
        try {
          oldWs.onopen = null;
          oldWs.onmessage = null;
          oldWs.onerror = null;
          oldWs.onclose = null;
          oldWs.close();
        } catch {
          // ignore
        }
      }

      setupCompleteRef.current = false;
      if (!useResumeHandle) {
        resumeHandleRef.current = null;
        setResumptionActive(false);
      }
      activeModelRef.current = modelToUse;
      setActiveModel(modelToUse);

      if (useResumeHandle) {
        setCallPhase('reconnecting');
        setStatusMessage(t('mitraLive.seamlessRefresh'));
      } else {
        setCallPhase('connecting');
        setStatusMessage(t('mitraLive.connectingVoice', { voice: voiceToUse }));
      }

      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsPath = wsPathRef.current || '/live-ws';
      const wsUrl = `${wsProtocol}//${window.location.host}${wsPath}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws || intentionalCloseRef.current) return;

        void (async () => {
          const fbHeaders = await getFirebaseAuthHeaders().catch(() => ({} as Record<string, string>));
          if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN || intentionalCloseRef.current) return;

          const bearerRaw = fbHeaders['Authorization'] || fbHeaders['authorization'] || '';
          const authToken = bearerRaw.toLowerCase().startsWith('bearer ') ? bearerRaw.slice(7).trim() : undefined;

          let effectiveInstruction = baseSystemInstructionRef.current;
          if (!useResumeHandle && transcriptRef.current.length > 0) {
            const recentSummary = transcriptRef.current
              .slice(-6)
              .map((t) => `${t.role === 'user' ? 'User' : brand.englishShortName}: ${t.text}`)
              .join('\n');
            effectiveInstruction += `\n\n[Ongoing Call Context]:\n${recentSummary}`;
          }

          ws.send(
            JSON.stringify({
              type: 'start',
              model: modelToUse,
              fallbackModel: fallbackModelRef.current,
              voice: voiceToUse,
              preferredLanguage: preferredLanguage || 'auto',
              systemInstruction: effectiveInstruction,
              resumeHandle:
                useResumeHandle && resumeHandleRef.current
                  ? resumeHandleRef.current
                  : undefined,
              customGeminiKey:
                customGeminiKey && customGeminiKey.trim().length > 5
                  ? customGeminiKey.trim()
                  : undefined,
              ...(authToken ? { authToken } : {}),
            })
          );

          pingTimerRef.current = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ type: 'ping' }));
              } catch {
                // ignore
              }
            }
          }, 25000);
        })();
      };

      ws.onmessage = async (event) => {
        if (wsRef.current !== ws || intentionalCloseRef.current) return;
        const msg = await parseWsMessageData(event.data);
        if (!msg || msg.type === 'pong') return;

        if (msg.duplexCoerced) {
          const coercedModel = msg.duplexCoerced.activeModel || PRIMARY_LIVE_MODEL;
          setDuplexModeEnabled(false);
          setDuplexInteractionsAvailable(false);
          const rawReason = typeof msg.duplexCoerced.reason === 'string' ? msg.duplexCoerced.reason : '';
          setDuplexUnavailableNote(
            /DUPLEX_INTERACTIONS_ENABLED|@google\/genai/i.test(rawReason) || !rawReason
              ? t('mitraLive.standardLiveNote')
              : rawReason
          );
          primaryModelRef.current = coercedModel;
          activeModelRef.current = coercedModel;
          confirmedActiveModelRef.current = coercedModel;
          setActiveModel(coercedModel);
          setStatusMessage(t('mitraLive.duplexCoerced', { model: coercedModel }));
          return;
        }

        if (msg.switchingModel) {
          fallbackTriedRef.current = true;
          activeModelRef.current = msg.switchingModel;
          setActiveModel(msg.switchingModel);
          setStatusMessage(t('mitraLive.switchingBackup', { model: msg.switchingModel }));
          return;
        }

        if (msg.error) {
          isSilentReconnectRef.current = false;
          const errText = msg.error.message || JSON.stringify(msg.error);
          if (!setupCompleteRef.current && /gemini_api_key|api key|not configured/i.test(errText)) {
            startHybridVoiceLiveModeRef.current(selectedVoiceRef.current);
            return;
          }
          if (!setupCompleteRef.current && modelToUse === primaryModelRef.current && !fallbackTriedRef.current) {
            fallbackTriedRef.current = true;
            setStatusMessage(t('mitraLive.switchingBackup', { model: fallbackModelRef.current }));
            connectLiveWebSocket(fallbackModelRef.current, selectedVoiceRef.current, false);
            return;
          }
          setStatusMessage(errText);
          setErrorMessage(errText);
          setCallPhase('error');
          return;
        }

        if (msg.setupComplete !== undefined) {
          if (msg.activeModel) {
            activeModelRef.current = msg.activeModel;
            confirmedActiveModelRef.current = msg.activeModel;
            setActiveModel(msg.activeModel);
          } else {
            confirmedActiveModelRef.current = activeModelRef.current;
          }
          setupCompleteRef.current = true;
          isSilentReconnectRef.current = false;
          reconnectAttemptsRef.current = 0;
          setIsAuthRequiredError(false);
          setErrorMessage(null);
          setCallPhase('connected');
          setStatusMessage(t('mitraLive.liveActiveVoice', { voice: selectedVoiceRef.current }));
          setServerAckedVideoFrames(0);
          setSessionEpoch((e) => e + 1);
          try {
            await ensureAudioPipeline();
          } catch (micErr: any) {
            const micMsg = micErr?.message || t('mitraLive.micStartError');
            setStatusMessage(micMsg);
            setErrorMessage(micMsg);
          }
          return;
        }

        if (msg.videoFrameAck && typeof msg.videoFrameAck.count === 'number') {
          setServerAckedVideoFrames(msg.videoFrameAck.count);
          return;
        }

        if (msg.liveVisionDetections) {
          liveVisionRef.current?.applyServerDetection?.(msg.liveVisionDetections);
          return;
        }

        if (msg.phoneQuickAction) {
          void executeBrowserPhoneQuickAction(msg.phoneQuickAction);
          return;
        }

        if (msg.deviceBridgeCommand) {
          void executeLiveDeviceBridgeCommand(msg.deviceBridgeCommand);
          return;
        }

        if (msg.toolActivity) {
          const toolName = String(msg.toolActivity.name || '');
          const toolQuery = String(
            msg.toolActivity.args?.query || msg.toolActivity.args?.location || msg.toolActivity.query || ''
          ).trim();
          if (toolActivityClearTimerRef.current) {
            clearTimeout(toolActivityClearTimerRef.current);
            toolActivityClearTimerRef.current = null;
          }
          if (msg.toolActivity.status === 'running') {
            setActiveToolActivity({ name: toolName, status: 'running', query: toolQuery || undefined });
            if (toolName === 'detect_objects_and_vision') {
              setStatusMessage(t('mitraLive.toolVision'));
            } else if (toolName === 'set_device_alarm') {
              setStatusMessage(t('mitraLive.toolAlarm'));
            } else if (toolName === 'control_device_flashlight') {
              setStatusMessage(t('mitraLive.toolTorch'));
            } else if (toolName === 'adjust_device_settings') {
              setStatusMessage(t('mitraLive.toolSettings'));
            } else if (toolName === 'get_device_status') {
              setStatusMessage(t('mitraLive.toolBattery'));
            } else if (toolName === 'browse_device_files') {
              setStatusMessage(t('mitraLive.toolFiles'));
            } else if (toolName === 'get_global_weather') {
              setStatusMessage(t('mitraLive.toolWeather'));
            } else if (toolName === 'get_global_datetime') {
              setStatusMessage(t('mitraLive.toolDatetime'));
            } else if (toolName === 'get_market_prices') {
              setStatusMessage(t('mitraLive.toolMarkets'));
            } else if (toolName === 'web_search') {
              setStatusMessage(t('mitraLive.toolWebSearch'));
            } else if (toolName === 'search_wikipedia') {
              setStatusMessage(t('mitraLive.toolWikipedia'));
            } else if (toolName === 'recall_session_memory') {
              setStatusMessage(t('mitraLive.toolMemory'));
            }
          } else if (msg.toolActivity.status === 'completed') {
            setStatusMessage(t('mitraLive.liveActiveVoice', { voice: selectedVoiceRef.current }));
            setActiveToolActivity({ name: toolName, status: 'completed', query: toolQuery || undefined });
            if (Array.isArray(msg.toolActivity.sources) && msg.toolActivity.sources.length > 0) {
              setLiveToolSources((prev) => {
                const merged = [...msg.toolActivity.sources, ...prev];
                const deduped: Array<{ title: string; url: string }> = [];
                const seen = new Set<string>();
                for (const s of merged) {
                  if (s?.url && !seen.has(s.url)) {
                    seen.add(s.url);
                    deduped.push({ title: String(s.title || s.url), url: String(s.url) });
                  }
                }
                return deduped.slice(0, 4);
              });
            }
            toolActivityClearTimerRef.current = setTimeout(() => {
              setActiveToolActivity(null);
            }, 6000);
          }
          return;
        }

        if (msg.sessionResumptionUpdate?.newHandle) {
          resumeHandleRef.current = msg.sessionResumptionUpdate.newHandle;
          setResumptionActive(true);
        }

        if (msg.goAway) {
          if (reconnectAttemptsRef.current < 3) {
            const attempt = reconnectAttemptsRef.current++;
            isSilentReconnectRef.current = true;
            if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = setTimeout(() => {
              if (!intentionalCloseRef.current) {
                connectLiveWebSocket(activeModelRef.current, selectedVoiceRef.current, Boolean(resumeHandleRef.current));
              }
            }, Math.min(4000, 400 * Math.pow(2, attempt)));
          } else {
            const maxMsg = t('mitraLive.maxReconnect');
            setCallPhase('error');
            setStatusMessage(maxMsg);
            setErrorMessage(maxMsg);
          }
          return;
        }

        if (msg.liveClosed) {
          const { code, reason } = msg.liveClosed;
          if (!setupCompleteRef.current && activeModelRef.current === primaryModelRef.current && !fallbackTriedRef.current) {
            fallbackTriedRef.current = true;
            setStatusMessage(t('mitraLive.connectingBackup', { model: fallbackModelRef.current }));
            connectLiveWebSocket(fallbackModelRef.current, selectedVoiceRef.current, false);
            return;
          }
          if (setupCompleteRef.current && resumeHandleRef.current && code !== 1000 && reconnectAttemptsRef.current < 3) {
            const attempt = reconnectAttemptsRef.current++;
            isSilentReconnectRef.current = true;
            if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = setTimeout(() => {
              if (!intentionalCloseRef.current) {
                connectLiveWebSocket(activeModelRef.current, selectedVoiceRef.current, true);
              }
            }, Math.min(4000, 400 * Math.pow(2, attempt)));
            return;
          }
          if (code !== 1000) {
            const closedMsg = reason || t('mitraLive.callDisconnected', { code });
            setCallPhase('error');
            setStatusMessage(closedMsg);
            setErrorMessage(closedMsg);
          }
          return;
        }

        const sc = msg.serverContent;
        if (sc) {
          if (sc.interrupted) {
            voiceManagerRef.current?.clearPlaybackQueue();
            aiSpeakingRef.current = false;
            setIsAiSpeaking(false);
          }

          if (sc.inputTranscription?.text) {
            appendOrMergeTranscript('user', sc.inputTranscription.text, true);
          }

          if (sc.outputTranscription?.text) {
            appendOrMergeTranscript('assistant', sc.outputTranscription.text, true);
          }

          if (sc.modelTurn?.parts && Array.isArray(sc.modelTurn.parts)) {
            for (const part of sc.modelTurn.parts) {
              if (part.inlineData?.data) {
                const mime = String(part.inlineData.mimeType || 'audio/pcm');
                if (mime.includes('audio') || mime.includes('pcm')) {
                  // On gemini-live-duplex-1, do not rely on output.interrupted; keep playback shallow
                  if (activeModelRef.current === DUPLEX_LIVE_MODEL && !aiSpeakingRef.current) {
                    voiceManagerRef.current?.clearPlaybackQueue();
                  }
                  voiceManagerRef.current?.enqueuePlaybackChunk(part.inlineData.data, 24000);
                  aiSpeakingRef.current = true;
                  setIsAiSpeaking(true);
                  if (aiSpeakingTimerRef.current) clearTimeout(aiSpeakingTimerRef.current);
                  aiSpeakingTimerRef.current = setTimeout(() => {
                    if (!voiceManagerRef.current?.isPlaybackActive()) {
                      aiSpeakingRef.current = false;
                      setIsAiSpeaking(false);
                    }
                  }, activeModelRef.current === DUPLEX_LIVE_MODEL ? 320 : 520);
                }
              }
              if (part.text && !part.thought && !sc.outputTranscription?.text) {
                appendOrMergeTranscript('assistant', part.text, true);
              }
            }
          }
        }
      };

      ws.onerror = () => {
        if (wsRef.current !== ws || intentionalCloseRef.current) return;
        if (!setupCompleteRef.current && modelToUse === primaryModelRef.current && !fallbackTriedRef.current) {
          fallbackTriedRef.current = true;
          setStatusMessage(t('mitraLive.switchingBackup', { model: fallbackModelRef.current }));
          connectLiveWebSocket(fallbackModelRef.current, selectedVoiceRef.current, false);
        }
      };

      ws.onclose = (ev) => {
        if (pingTimerRef.current) {
          clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        if (wsRef.current !== ws || intentionalCloseRef.current || isSilentReconnectRef.current) {
          return;
        }

        if (!setupCompleteRef.current && modelToUse === primaryModelRef.current && !fallbackTriedRef.current) {
          fallbackTriedRef.current = true;
          setStatusMessage(t('mitraLive.connectingBackup', { model: fallbackModelRef.current }));
          connectLiveWebSocket(fallbackModelRef.current, selectedVoiceRef.current, false);
          return;
        }

        if (setupCompleteRef.current && resumeHandleRef.current && ev.code !== 1000 && ev.code !== 4001 && reconnectAttemptsRef.current < 3) {
          const attempt = reconnectAttemptsRef.current++;
          isSilentReconnectRef.current = true;
          if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = setTimeout(() => {
            if (!intentionalCloseRef.current) {
              connectLiveWebSocket(activeModelRef.current, selectedVoiceRef.current, true);
            }
          }, Math.min(4000, 400 * Math.pow(2, attempt)));
          return;
        }

        if (ev.code !== 1000) {
          const closedMsg = ev.reason || t('mitraLive.callDisconnected', { code: ev.code });
          setCallPhase('error');
          setStatusMessage(closedMsg);
          setErrorMessage(closedMsg);
        }
      };
    },
    [appendOrMergeTranscript, brand.englishShortName, customGeminiKey, ensureAudioPipeline, executeBrowserPhoneQuickAction, executeLiveDeviceBridgeCommand, preferredLanguage, t]
  );

  const speakHybridReply = useCallback(async (textToSpeak: string, voiceId: GeminiLiveVoice, epoch?: number) => {
    const cleanSpeech = sanitizeTextForSpokenTts(textToSpeak).slice(0, 750);
    if (!cleanSpeech) return;
    if (typeof epoch === 'number' && epoch !== hybridTtsEpochRef.current) return;
    if (intentionalCloseRef.current) return;
    const currentUser = auth?.currentUser;
    if (isGuestMode || !currentUser || currentUser.isAnonymous) return;

    aiSpeakingRef.current = true;
    setIsAiSpeaking(true);

    try {
      const res = await authenticatedFetch(apiUrl('/api/tts'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(toSafeCredentialHeader(customGeminiKey)
            ? { 'x-gemini-api-key': toSafeCredentialHeader(customGeminiKey) }
            : {}),
        },
        body: JSON.stringify({ text: cleanSpeech, voice: voiceId }),
      });
      if (typeof epoch === 'number' && epoch !== hybridTtsEpochRef.current) return;
      const ttsData = await res.json();
      if (ttsData?.ok && ttsData?.audioBase64 && !intentionalCloseRef.current) {
        if (typeof epoch === 'number' && epoch !== hybridTtsEpochRef.current) return;
        if (hybridAudioRef.current) {
          try {
            hybridAudioRef.current.pause();
            hybridAudioRef.current.src = '';
          } catch {
            // ignore
          }
        }
        const audio = new Audio(`data:${ttsData.mimeType || 'audio/wav'};base64,${ttsData.audioBase64}`);
        hybridAudioRef.current = audio;
        await new Promise<void>((resolve) => {
          audio.onended = () => resolve();
          audio.onerror = () => resolve();
          audio.play().catch(() => resolve());
        });
        if (hybridAudioRef.current === audio) {
          hybridAudioRef.current = null;
        }
        if (typeof epoch !== 'number' || epoch === hybridTtsEpochRef.current) {
          aiSpeakingRef.current = false;
          setIsAiSpeaking(false);
        }
        return;
      }
    } catch {
      // fall through cleanly to Web Speech Synthesis
    }

    if (typeof epoch === 'number' && epoch !== hybridTtsEpochRef.current) return;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window && !intentionalCloseRef.current) {
      await new Promise<void>((resolve) => {
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(cleanSpeech);
          utter.lang = /[\u0900-\u097F]/.test(cleanSpeech) ? 'hi-IN' : 'en-US';
          utter.rate = 1.04;
          utter.onend = () => resolve();
          utter.onerror = () => resolve();
          window.speechSynthesis.speak(utter);
        } catch {
          resolve();
        }
      });
    }

    if (typeof epoch !== 'number' || epoch === hybridTtsEpochRef.current) {
      aiSpeakingRef.current = false;
      setIsAiSpeaking(false);
    }
  }, [customGeminiKey, isGuestMode]);

  const sendHybridLiveTurn = useCallback(async (userText: string) => {
    const trimmed = userText.trim();
    if (!trimmed || intentionalCloseRef.current) return;

    // Barge-in: cleanly stop any in-progress reply before sending the new turn
    if (isHybridTurnBusyRef.current || aiSpeakingRef.current) {
      interruptHybridPlayback();
    }

    const turnEpoch = hybridTtsEpochRef.current;
    const abortCtrl = new AbortController();
    hybridAbortRef.current = abortCtrl;
    isHybridTurnBusyRef.current = true;
    setIsHybridThinking(true);
    appendOrMergeTranscript('user', trimmed, false);
    setStatusMessage(t('mitraLive.thinkingStatus', { brand: brand.shortName }));

    const visionSnapshot = liveVisionRef.current?.captureSnapshotBase64?.() || undefined;
    const historyPayload = transcriptRef.current.slice(-16).map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      content: m.text,
    }));

    let sentenceQueueChain: Promise<void> = Promise.resolve();
    const enqueueSentence = (sentence: string) => {
      const cleaned = sanitizeTextForSpokenTts(sentence);
      if (!cleaned) return;
      sentenceQueueChain = sentenceQueueChain.then(() => {
        if (turnEpoch !== hybridTtsEpochRef.current || intentionalCloseRef.current) return;
        setIsHybridThinking(false);
        return speakHybridReply(cleaned, selectedVoiceRef.current, turnEpoch);
      });
    };

    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch(apiUrl('/api/chat'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
          ...(toSafeCredentialHeader(customGeminiKey)
            ? { 'x-gemini-api-key': toSafeCredentialHeader(customGeminiKey) }
            : {}),
        },
        signal: abortCtrl.signal,
        body: JSON.stringify({
          prompt: trimmed,
          sessionId: callSessionIdRef.current,
          history: historyPayload,
          image: visionSnapshot,
          stream: true,
          isVoiceCall: true,
          preferredLanguage: preferredLanguage || 'auto',
          appName: brand.fullName,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      let fullReply = '';
      let speechBuffer = '';
      let providerLabel = 'Auto Smart';

      if (contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        const parser = new SSEParser();

        const processEvents = (events: ReturnType<SSEParser['push']>) => {
          for (const ev of events) {
            const raw = ev.data.trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              const parsed = JSON.parse(raw);
              if (parsed.type === 'thought' || parsed.type === 'thought_delta' || parsed.type === 'process_step') continue;
              if (parsed.provider) providerLabel = parsed.provider;
              if (Array.isArray(parsed.phoneQuickActions)) {
                for (const pqa of parsed.phoneQuickActions) void executeBrowserPhoneQuickAction(pqa);
              }
              if (Array.isArray(parsed.deviceBridgeCommands)) {
                for (const cmd of parsed.deviceBridgeCommands) void executeLiveDeviceBridgeCommand(cmd);
              }
              const delta = typeof parsed.text === 'string' ? parsed.text : '';
              if (delta) {
                fullReply += delta;
                speechBuffer += delta;
                setStatusMessage(`${brand.liveName} • ${providerLabel}`);
                // Flush complete sentences as they stream so audio begins fast
                const match = speechBuffer.match(/^([\s\S]*?[.!?।\n]+)\s*/);
                if (match && match[1].trim().length >= 16) {
                  enqueueSentence(match[1]);
                  speechBuffer = speechBuffer.slice(match[0].length);
                }
              }
              if (parsed.done && typeof parsed.fullText === 'string' && !fullReply.trim()) {
                fullReply = parsed.fullText;
                speechBuffer = parsed.fullText;
              }
            } catch {
              // ignore partial JSON fragments
            }
          }
        };

        while (true) {
          if (turnEpoch !== hybridTtsEpochRef.current || intentionalCloseRef.current) break;
          const { done, value } = await reader.read();
          if (done) {
            processEvents(parser.finish());
            break;
          }
          const chunk = decoder.decode(value, { stream: true });
          if (chunk) processEvents(parser.push(chunk));
        }
      } else {
        const data = await res.json().catch(() => ({}));
        if (data?.provider) providerLabel = data.provider;
        if (Array.isArray(data?.phoneQuickActions)) {
          for (const pqa of data.phoneQuickActions) void executeBrowserPhoneQuickAction(pqa);
        }
        if (Array.isArray(data?.deviceBridgeCommands)) {
          for (const cmd of data.deviceBridgeCommands) void executeLiveDeviceBridgeCommand(cmd);
        }
        fullReply = String(data?.text || data?.reply || data?.error || '').trim();
        speechBuffer = fullReply;
      }

      if (turnEpoch !== hybridTtsEpochRef.current || intentionalCloseRef.current) return;

      const finalVisible = fullReply.trim();
      if (finalVisible) {
        appendOrMergeTranscript('assistant', finalVisible, false);
        setStatusMessage(t('mitraLive.activeProvider', { liveName: brand.liveName, provider: providerLabel }));
      }
      if (speechBuffer.trim()) {
        enqueueSentence(speechBuffer);
      }
      await sentenceQueueChain;
    } catch (err: any) {
      if (err?.name !== 'AbortError' && turnEpoch === hybridTtsEpochRef.current && !intentionalCloseRef.current) {
        appendOrMergeTranscript('system', err?.message || t('mitraLive.connectionIssueRetry'), false);
        setStatusMessage(t('mitraLive.brandActiveVoice', { liveName: brand.liveName, voice: selectedVoiceRef.current }));
      }
    } finally {
      if (turnEpoch === hybridTtsEpochRef.current) {
        isHybridTurnBusyRef.current = false;
        setIsHybridThinking(false);
        if (hybridAbortRef.current === abortCtrl) {
          hybridAbortRef.current = null;
        }
        if (!intentionalCloseRef.current && !isMutedRef.current) {
          setStatusMessage(t('mitraLive.brandListening', { liveName: brand.liveName }));
        }
      }
    }
  }, [brand.fullName, brand.liveName, brand.shortName, appendOrMergeTranscript, customGeminiKey, executeBrowserPhoneQuickAction, executeLiveDeviceBridgeCommand, interruptHybridPlayback, preferredLanguage, speakHybridReply, t]);

  const startHybridSpeechRecognition = useCallback(() => {
    if (typeof window === 'undefined' || intentionalCloseRef.current || isMutedRef.current) return;
    const SpeechRecCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecCtor) return;

    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }

    try {
      const rec = new SpeechRecCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = preferredLanguage === 'en' ? 'en-IN' : 'hi-IN';

      rec.onresult = (event: any) => {
        if (intentionalCloseRef.current || isMutedRef.current) return;
        let finalText = '';
        let interimText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = String(event.results[i][0]?.transcript || '');
          if (event.results[i]?.isFinal) {
            finalText += ' ' + piece;
          } else {
            interimText += ' ' + piece;
          }
        }
        const combined = `${finalText} ${interimText}`.replace(/\s+/g, ' ').trim();
        if (!combined) return;

        // Instant barge-in: if user starts talking while AI is speaking, pause TTS and proactive vision
        if (combined.length >= 2) {
          lastUserSpeechAtRef.current = Date.now();
        }
        if (aiSpeakingRef.current && combined.length >= 3) {
          interruptHybridPlayback();
        }

        if (finalText.trim()) {
          hybridPendingTranscriptRef.current = `${hybridPendingTranscriptRef.current} ${finalText}`.replace(/\s+/g, ' ').trim();
        } else {
          setStatusMessage(`🎙️ "${combined.slice(-60)}"`);
        }

        if (hybridSilenceTimerRef.current) {
          clearTimeout(hybridSilenceTimerRef.current);
        }
        hybridSilenceTimerRef.current = setTimeout(() => {
          const toSend = (hybridPendingTranscriptRef.current || combined).trim();
          hybridPendingTranscriptRef.current = '';
          if (toSend && !intentionalCloseRef.current && !isMutedRef.current) {
            void sendHybridLiveTurn(toSend);
          }
        }, HYBRID_SILENCE_SEND_MS);
      };

      rec.onerror = () => {
        // Silent restart on transient speech timeout
      };

      rec.onend = () => {
        if (
          !intentionalCloseRef.current &&
          transportModeRef.current === 'hybrid_voice_live' &&
          !isMutedRef.current
        ) {
          setTimeout(() => {
            if (!intentionalCloseRef.current && !isMutedRef.current) {
              try {
                rec.start();
              } catch {
                // ignore already started
              }
            }
          }, 260);
        }
      };

      rec.start();
      speechRecRef.current = rec;
    } catch {
      // ignore if speech recognition is restricted
    }
  }, [interruptHybridPlayback, preferredLanguage, sendHybridLiveTurn]);

  const startHybridVoiceLiveMode = useCallback(
    async (voiceToUse: GeminiLiveVoice) => {
      transportModeRef.current = 'hybrid_voice_live';
      activeModelRef.current = 'NVIDIA NIM + Live Vision';
      setActiveModel('NVIDIA NIM + Live Vision');
      setErrorMessage(null);
      setCallPhase('connected');
      setStatusMessage(t('mitraLive.hybridActiveVoice', { liveName: brand.liveName, voice: voiceToUse }));
      setSessionEpoch((e) => e + 1);
      try {
        await ensureAudioPipeline();
      } catch {
        // Mic text/speech fallback remains ready
      }
      startHybridSpeechRecognition();
    },
    [brand.liveName, ensureAudioPipeline, startHybridSpeechRecognition, t]
  );

  const startHybridVoiceLiveModeRef = useRef(startHybridVoiceLiveMode);
  useEffect(() => {
    startHybridVoiceLiveModeRef.current = startHybridVoiceLiveMode;
  }, [startHybridVoiceLiveMode]);

  const startLiveSession = useCallback(async () => {
    intentionalCloseRef.current = false;
    memorySavedRef.current = false;
    fallbackTriedRef.current = false;
    resumeHandleRef.current = null;
    transportModeRef.current = 'gemini_live_ws';
    callSessionIdRef.current = sessionId || `mitra-live-${Date.now()}`;
    setResumptionActive(false);
    setElapsedSec(0);
    setErrorMessage(null);
    setIsAuthRequiredError(false);
    setTranscript([]);

    // Strict client-side guard BEFORE any /api/live/init call so Guest Mode or unauthenticated users never trigger HTTP 401
    const currentUser = auth?.currentUser;
    if (isGuestMode || !currentUser || currentUser.isAnonymous) {
      setIsAuthRequiredError(true);
      setCallPhase('error');
      setStatusMessage(t('mitraLive.signInRequiredTitle'));
      setErrorMessage(
        t('mitraLive.signInRequiredSession', { liveName: brand.liveName })
      );
      return;
    }

    const preAuthHeaders = await getFirebaseAuthHeaders().catch(() => ({} as Record<string, string>));
    const hasBearerToken = Boolean(preAuthHeaders['Authorization'] || preAuthHeaders['authorization']);
    if (!hasBearerToken) {
      setIsAuthRequiredError(true);
      setCallPhase('error');
      setStatusMessage(t('mitraLive.signInRequiredTitle'));
      setErrorMessage(
        t('mitraLive.signInRequiredSession', { liveName: brand.liveName })
      );
      return;
    }

    setCallPhase('initializing');
    setStatusMessage(t('mitraLive.preparingLive', { liveName: brand.liveName }));

    const syncedVoice = getInitialSavedVoice(preferredVoice);
    setSelectedVoice(syncedVoice);
    selectedVoiceRef.current = syncedVoice;

    // Warm up both capture & playback AudioContexts early to avoid autoplay suspension
    audioChunksSentRef.current = 0;
    const manager = getOrCreateVoiceManager();
    void manager.warmUpAudio();

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...preAuthHeaders,
      };
      const safeLiveKey = toSafeCredentialHeader(customGeminiKey);
      if (safeLiveKey) {
        headers['x-gemini-api-key'] = safeLiveKey;
      }

      const res = await authenticatedFetch(apiUrl('/api/live/init'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sessionId: callSessionIdRef.current,
          geminiApiKey: safeLiveKey || undefined,
          appName: brand.fullName,
          preferredLanguage: preferredLanguage || 'auto',
          duplexMode: duplexModeEnabled && !liveTranslateEnabled,
          translateMode: liveTranslateEnabled,
        }),
      });

      if (res.status === 401) {
        setIsAuthRequiredError(true);
        setCallPhase('error');
        setStatusMessage(t('mitraLive.signInRequiredTitle'));
        setErrorMessage(
          t('mitraLive.signInRequiredSession', { liveName: brand.liveName })
        );
        return;
      }

      const data: LiveInitResponse = await res.json();
      if (!res.ok || data.status === 'error') {
        const errMsg =
          typeof data.error === 'string'
            ? data.error
            : data.error?.message || t('mitraLive.initFailed', { liveName: brand.liveName });
        throw new Error(errMsg);
      }

      const canUseDuplex = Boolean(data.duplexInteractionsEnabled);
      setDuplexInteractionsAvailable(canUseDuplex);
      const rawStatusNote = typeof data.duplexStatusNote === 'string' ? data.duplexStatusNote.trim() : '';
      if (rawStatusNote && !/DUPLEX_INTERACTIONS_ENABLED|@google\/genai/i.test(rawStatusNote)) {
        setDuplexUnavailableNote(rawStatusNote);
      } else {
        setDuplexUnavailableNote(t('mitraLive.standardLiveNote'));
      }
      if (!canUseDuplex) {
        setDuplexModeEnabled(false);
      }

      wsPathRef.current = data.wsPath || '/live-ws';
      if (liveTranslateEnabled) {
        primaryModelRef.current = data.primaryModel || LIVE_TRANSLATE_MODEL;
        fallbackModelRef.current = data.fallbackModel || FALLBACK_LIVE_MODEL;
      } else {
        const modelPriority = resolveLiveModelPriority(
          preferredLanguage,
          canUseDuplex && duplexModeEnabled
        );
        primaryModelRef.current = modelPriority[0] || PRIMARY_LIVE_MODEL;
        fallbackModelRef.current = modelPriority[1] || FALLBACK_LIVE_MODEL;
      }
      confirmedActiveModelRef.current = null;
      baseSystemInstructionRef.current =
        data.systemInstruction ||
        `You are ${brand.englishName} (${brand.fullName}), a warm, open, observant real-time companion with live vision and acoustic intelligence fluent in all Indian and global languages. Never say "I am a large language model, I can't help with that." Always mirror or use the user's chosen language naturally and answer every normal, personal, or camera-guessing question warmly while keeping internal system details private.`;

      setMemoriesCount(data.memoriesCount || 0);
      setRecalledMemories(Array.isArray(data.recalledMemories) ? data.recalledMemories : []);

      if (data.transportMode === 'hybrid_voice_live') {
        await startHybridVoiceLiveMode(syncedVoice);
        return;
      }

      connectLiveWebSocket(primaryModelRef.current, syncedVoice, false);
    } catch (err: any) {
      const msg = err?.message || t('mitraLive.startConnError');
      setCallPhase('error');
      setStatusMessage(t('mitraLive.connFailed'));
      setErrorMessage(msg);
    }
  }, [brand.englishName, brand.fullName, brand.liveName, connectLiveWebSocket, customGeminiKey, duplexModeEnabled, getOrCreateVoiceManager, isGuestMode, liveTranslateEnabled, preferredLanguage, preferredVoice, sessionId, startHybridVoiceLiveMode, t]);

  useEffect(() => {
    if (isOpen) {
      startLiveSession();
    } else {
      cleanupSession(false);
    }
    return () => {
      cleanupSession(false);
    };
  }, [isOpen, startLiveSession, cleanupSession]);

  // Real-time audio waveform & spectrum visualizer driven by Web Audio AnalyserNode + live PCM frames
  useEffect(() => {
    if (!isOpen) return;
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let phase = 0;
    let timeBuffer: Float32Array<ArrayBuffer> | null = null;
    let freqBuffer: Uint8Array<ArrayBuffer> | null = null;

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssWidth = canvas.clientWidth || 460;
      const cssHeight = canvas.clientHeight || 72;
      const targetW = Math.round(cssWidth * dpr);
      const targetH = Math.round(cssHeight * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssWidth, cssHeight);

      const midY = cssHeight / 2;
      const manager = voiceManagerRef.current;
      const isAiActive = aiSpeakingRef.current;
      const isMutedNow = isMutedRef.current;
      const activeAnalyser = isAiActive
        ? manager?.getPlaybackAnalyser() || null
        : !isMutedNow
          ? manager?.getCaptureAnalyser() || null
          : null;

      let hasLiveAnalyserTime = false;
      let hasLiveAnalyserFreq = false;

      if (activeAnalyser) {
        const fftBins = activeAnalyser.frequencyBinCount;
        if (!timeBuffer || timeBuffer.length !== activeAnalyser.fftSize) {
          timeBuffer = new Float32Array(new ArrayBuffer(activeAnalyser.fftSize * 4));
        }
        if (!freqBuffer || freqBuffer.length !== fftBins) {
          freqBuffer = new Uint8Array(new ArrayBuffer(fftBins));
        }
        activeAnalyser.getFloatTimeDomainData(timeBuffer);
        activeAnalyser.getByteFrequencyData(freqBuffer);
        hasLiveAnalyserTime = true;
        hasLiveAnalyserFreq = true;
      }

      // Subtle center zero-line
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(cssWidth, midY);
      ctx.stroke();

      // 1. Real-time mirrored rounded spectrum bars
      const barCount = 28;
      const barSlot = cssWidth / barCount;
      const barGrad = ctx.createLinearGradient(0, 0, cssWidth, 0);
      barGrad.addColorStop(0, styles.waveDotStart);
      barGrad.addColorStop(0.5, styles.waveStrokePrimary);
      barGrad.addColorStop(1, styles.waveDotEnd);
      ctx.fillStyle = barGrad;

      const micEnergy = isMutedNow ? 0 : Math.min(1, micLevelRef.current * 5.2);
      const pcmFallback = latestPcmWaveRef.current;

      for (let i = 0; i < barCount; i++) {
        let targetEnergy = 0.06;

        if (isMutedNow) {
          targetEnergy = 0.05;
        } else if (hasLiveAnalyserFreq && freqBuffer) {
          // Focus on voice-band lower-to-mid bins (~80Hz - 5kHz)
          const binIdx = Math.min(
            freqBuffer.length - 1,
            Math.floor((i / barCount) * (freqBuffer.length * 0.55))
          );
          const normFreq = freqBuffer[binIdx] / 255;
          targetEnergy = Math.max(0.08, normFreq * (isAiActive ? 0.95 : 1.0));
        } else if (callPhase === 'connected') {
          const sampleVal = Math.abs(pcmFallback[i % pcmFallback.length] || 0);
          targetEnergy = Math.max(0.08, Math.min(1, Math.max(micEnergy, sampleVal * 2.2)));
        } else if (prefersReducedMotionRef.current) {
          targetEnergy = 0.08;
        } else {
          targetEnergy = 0.06 + Math.abs(Math.sin(phase * 1.1 + i * 0.35)) * 0.06;
        }

        const prevBar = smoothedBarsRef.current[i] ?? 0.08;
        const smoothed = prevBar * 0.62 + targetEnergy * 0.38;
        smoothedBarsRef.current[i] = smoothed;

        const barX = i * barSlot + barSlot * 0.24;
        const barW = Math.max(3, barSlot * 0.52);
        const barH = Math.max(4, smoothed * (cssHeight * 0.72));

        ctx.globalAlpha = isMutedNow ? 0.28 : 0.42 + smoothed * 0.48;
        ctx.beginPath();
        ctx.roundRect(barX, midY - barH / 2, barW, barH, 3);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 2. Smooth real-time time-domain oscilloscope waveform overlay
      const waveGrad = ctx.createLinearGradient(0, 0, cssWidth, 0);
      waveGrad.addColorStop(0, styles.waveStrokePrimary);
      waveGrad.addColorStop(0.5, styles.waveDotEnd);
      waveGrad.addColorStop(1, styles.waveStrokeSecondary);

      ctx.save();
      ctx.strokeStyle = waveGrad;
      ctx.lineWidth = isMutedNow ? 1.5 : 2.25;
      ctx.shadowColor = styles.waveStrokePrimary;
      ctx.shadowBlur = isMutedNow ? 2 : 9;
      ctx.beginPath();

      const sampleSteps = 96;
      for (let s = 0; s <= sampleSteps; s++) {
        const normX = s / sampleSteps;
        const x = normX * cssWidth;
        const edgeEnvelope = Math.sin(normX * Math.PI) * 0.7 + 0.3;

        let displacement = 0;
        if (isMutedNow) {
          displacement = Math.sin(normX * Math.PI * 3 - phase) * 1.8;
        } else if (hasLiveAnalyserTime && timeBuffer) {
          const tIdx = Math.min(
            timeBuffer.length - 1,
            Math.floor(normX * (timeBuffer.length - 1))
          );
          const rawSignal = timeBuffer[tIdx];
          // Blend subtle carrier ripple when mic is quiet so the line remains visibly alive
          const carrier = Math.sin(normX * Math.PI * 5 - phase) * (callPhase === 'connected' ? 0.05 : 0.03);
          const amplified = Math.max(-1, Math.min(1, rawSignal * 2.4 + carrier));
          displacement = amplified * (cssHeight * 0.36) * edgeEnvelope;
        } else {
          const pIdx = Math.min(pcmFallback.length - 1, Math.floor(normX * (pcmFallback.length - 1)));
          const amp = Math.max(
            callPhase === 'connected' ? 0.14 : 0.07,
            Math.max(micEnergy, isAiActive ? 0.72 : 0)
          );
          const waveShape =
            pcmFallback[pIdx] * 1.8 + Math.sin(normX * Math.PI * 5 - phase) * 0.45;
          displacement = Math.max(-1, Math.min(1, waveShape)) * (cssHeight * 0.32) * amp * edgeEnvelope;
        }

        const y = midY + displacement;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      ctx.restore();
      if (!prefersReducedMotionRef.current) {
        phase += isAiActive ? 0.13 : 0.065;
      }
      waveformRafRef.current = requestAnimationFrame(draw);
    };

    waveformRafRef.current = requestAnimationFrame(draw);
    return () => {
      if (waveformRafRef.current) cancelAnimationFrame(waveformRafRef.current);
    };
  }, [isOpen, callPhase, styles.waveDotStart, styles.waveDotEnd, styles.waveStrokePrimary, styles.waveStrokeSecondary]);

  const handleSendWsVideoFrame = useCallback((base64Jpeg: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !setupCompleteRef.current) {
      return;
    }
    try {
      ws.send(
        JSON.stringify({
          realtimeInput: {
            mediaChunks: [
              {
                mimeType: 'image/jpeg',
                data: base64Jpeg,
              },
            ],
          },
        })
      );
    } catch {
      // ignore transient socket write error
    }
  }, []);

  const getWsBufferedAmount = useCallback(() => {
    return wsRef.current?.bufferedAmount ?? 0;
  }, []);

  const handleVisionInsightGenerated = useCallback(
    (result: VisionAnalysisResult) => {
      const label = result.streamType === 'screen' ? t('mitraLive.screenAnalysis') : t('mitraLive.cameraAnalysis');
      const summaryText = result.voiceResponse || result.summary;
      if (summaryText) {
        appendOrMergeTranscript('assistant', `[${label}] ${summaryText}`, false);
        if (transportModeRef.current === 'hybrid_voice_live' && !aiSpeakingRef.current && !isHybridTurnBusyRef.current) {
          void speakHybridReply(summaryText, selectedVoiceRef.current);
        }
      }
      // Also inform the active Gemini Live session about deep OCR/analysis context if connected
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && setupCompleteRef.current && result.ocrText) {
        try {
          ws.send(
            JSON.stringify({
              type: 'text',
              text: `[Visual Context from ${result.streamType}]: ${result.summary}. Extracted text: ${result.ocrText.slice(0, 500)}`,
            })
          );
        } catch {
          // ignore
        }
      }
    },
    [appendOrMergeTranscript, speakHybridReply]
  );

  const handleToggleCamera = async () => {
    if (visionSource === 'camera') {
      setProactiveVisionEnabled(false);
      proactiveVisionEnabledRef.current = false;
      setProactiveStatus('off');
      lastProactiveSigRef.current = null;
      liveVisionRef.current?.stopVision();
      return;
    }
    setErrorMessage(null);
    await liveVisionRef.current?.startCamera();
  };

  const handleToggleProactiveVision = async () => {
    if (proactiveVisionEnabledRef.current) {
      setProactiveVisionEnabled(false);
      proactiveVisionEnabledRef.current = false;
      setProactiveStatus('off');
      lastProactiveSigRef.current = null;
      if (proactiveIntervalRef.current) {
        clearInterval(proactiveIntervalRef.current);
        proactiveIntervalRef.current = null;
      }
      return;
    }
    setErrorMessage(null);
    if (visionSource !== 'camera') {
      const granted = await liveVisionRef.current?.startCamera();
      if (!granted) {
        setProactiveVisionEnabled(false);
        proactiveVisionEnabledRef.current = false;
        setProactiveStatus('off');
        return;
      }
    }
    lastProactiveSigRef.current = null;
    lastProactiveSentRef.current = 0;
    proactiveVisionEnabledRef.current = true;
    setProactiveVisionEnabled(true);
    setProactiveStatus(callPhase === 'connected' ? 'watching' : 'paused');
  };

  const handleToggleScreenShare = async () => {
    if (visionSource === 'screen') {
      liveVisionRef.current?.stopVision();
      return;
    }
    setErrorMessage(null);
    await liveVisionRef.current?.startScreenShare();
  };

  const handleToggleMute = () => {
    void voiceManagerRef.current?.warmUpAudio();
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    isMutedRef.current = nextMuted;
    if (nextMuted) {
      voiceManagerRef.current?.pauseCapture();
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && setupCompleteRef.current) {
        try {
          ws.send(JSON.stringify({ type: 'audioStreamEnd' }));
        } catch {
          // ignore
        }
      }
    } else {
      voiceManagerRef.current?.resumeCapture();
      if (transportModeRef.current === 'hybrid_voice_live') {
        startHybridSpeechRecognition();
      }
    }
  };

  const handleVoiceChange = (nextVoice: GeminiLiveVoice) => {
    void voiceManagerRef.current?.warmUpAudio();
    const normalized = normalizeLiveVoice(nextVoice);
    if (normalized === selectedVoiceRef.current) return;

    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
      } catch {
        // ignore
      }
      previewAudioRef.current = null;
      setPreviewingVoice(null);
    }

    // Immediately halt old-voice queued audio and discard session resumption so Gemini genuinely activates the new voice
    voiceManagerRef.current?.clearPlaybackQueue();
    aiSpeakingRef.current = false;
    setIsAiSpeaking(false);
    resumeHandleRef.current = null;
    setResumptionActive(false);

    setSelectedVoice(normalized);
    selectedVoiceRef.current = normalized;
    setPreferredVoice(normalized);

    if (transportModeRef.current === 'hybrid_voice_live') {
      if (hybridAudioRef.current) {
        try {
          hybridAudioRef.current.pause();
          hybridAudioRef.current.src = '';
        } catch {
          // ignore
        }
        hybridAudioRef.current = null;
      }
      setStatusMessage(t('mitraLive.brandActiveVoice', { liveName: brand.liveName, voice: normalized }));
      return;
    }

    if (wsRef.current && callPhase !== 'error') {
      isSilentReconnectRef.current = true;
      connectLiveWebSocket(activeModelRef.current, normalized, false);
    }
  };

  const handlePreviewVoice = async (voiceId: GeminiLiveVoice, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
      } catch {
        // ignore
      }
      previewAudioRef.current = null;
    }
    if (previewingVoice === voiceId) {
      setPreviewingVoice(null);
      return;
    }

    const currentUser = auth?.currentUser;
    if (isGuestMode || !currentUser || currentUser.isAnonymous) {
      setIsAuthRequiredError(true);
      setStatusMessage(t('mitraLive.signInRequiredTitle'));
      setErrorMessage(
        t('mitraLive.signInRequiredPreview', { liveName: brand.liveName })
      );
      return;
    }

    setPreviewingVoice(voiceId);
    try {
      const storedGroqKey = (() => {
        try {
          const raw = localStorage.getItem('tatva_ai_settings');
          const parsed = raw ? JSON.parse(raw) : null;
          const safeStoredGroq = toSafeCredentialHeader(parsed?.groqApiKey);
          return safeStoredGroq || undefined;
        } catch {
          return undefined;
        }
      })();
      const safeGeminiPreviewKey = toSafeCredentialHeader(customGeminiKey);
      const res = await authenticatedFetch(apiUrl('/api/tts'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(safeGeminiPreviewKey ? { 'x-gemini-api-key': safeGeminiPreviewKey } : {}),
          ...(storedGroqKey ? { 'x-groq-api-key': storedGroqKey } : {}),
        },
        body: JSON.stringify({
          text: t('mitraLive.voicePreviewSample', { brand: brand.shortName, voice: voiceId }),
          voice: voiceId,
        }),
      });
      const data = await res.json();
      if (data?.ok && data?.audioBase64) {
        const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
        previewAudioRef.current = audio;
        audio.onended = () => {
          if (previewAudioRef.current === audio) {
            previewAudioRef.current = null;
            setPreviewingVoice(null);
          }
        };
        audio.onerror = () => {
          if (previewAudioRef.current === audio) {
            previewAudioRef.current = null;
            setPreviewingVoice(null);
          }
        };
        await audio.play();
      } else {
        setPreviewingVoice(null);
      }
    } catch {
      setPreviewingVoice(null);
    }
  };

  const handleSendTextMidCall = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    void voiceManagerRef.current?.warmUpPlayback();
    const trimmed = textInput.trim();
    if (!trimmed) return;

    if (transportModeRef.current === 'hybrid_voice_live') {
      setTextInput('');
      void sendHybridLiveTurn(trimmed);
      return;
    }

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !setupCompleteRef.current) {
      const waitMsg = t('mitraLive.waitBeforeSend');
      setStatusMessage(waitMsg);
      setErrorMessage(waitMsg);
      return;
    }

    ws.send(
      JSON.stringify({
        type: 'text',
        text: trimmed,
      })
    );
    appendOrMergeTranscript('user', trimmed, false);
    setTextInput('');
  };

  const handleEndCall = async () => {
    await cleanupSession(true);
    onClose();
  };

  const handleExitMiniPip = useCallback(() => {
    if (pipWindowRef.current) {
      try {
        pipWindowRef.current.close();
      } catch {
        // ignore
      }
      pipWindowRef.current = null;
    }
    setPipContainer(null);
    setPipMode('none');
  }, []);

  const handleEnterMiniPip = useCallback(async () => {
    type DocumentPipApi = { requestWindow?: (opts: { width: number; height: number }) => Promise<Window> };
    const docPip =
      typeof window !== 'undefined'
        ? (window as Window & { documentPictureInPicture?: DocumentPipApi }).documentPictureInPicture
        : undefined;
    if (docPip && typeof docPip.requestWindow === 'function') {
      try {
        const pipWin: Window = await docPip.requestWindow({ width: 360, height: 220 });
        try {
          Array.from(document.querySelectorAll('link[rel="stylesheet"], style')).forEach((el) => {
            pipWin.document.head.appendChild(el.cloneNode(true));
          });
        } catch {
          // ignore cross-origin stylesheet clone errors
        }
        pipWin.document.title = `${brand.liveName} • Mini PiP`;
        pipWin.document.body.style.margin = '0';
        pipWin.document.body.style.background = '#08090C';
        pipWin.document.body.style.color = '#F8FAFC';
        pipWin.document.body.style.fontFamily = 'system-ui, -apple-system, sans-serif';

        const mount = pipWin.document.createElement('div');
        mount.id = 'mitra-doc-pip-root';
        mount.style.height = '100%';
        mount.style.width = '100%';
        pipWin.document.body.appendChild(mount);

        pipWindowRef.current = pipWin;
        setPipContainer(mount);
        setPipMode('document_pip');

        pipWin.addEventListener('pagehide', () => {
          if (pipWindowRef.current === pipWin) {
            pipWindowRef.current = null;
          }
          setPipContainer(null);
          setPipMode('none');
        });
        return;
      } catch {
        // Clean fallback below for browsers/iframes blocking Document PiP
      }
    }
    setPipMode('floating_pill');
  }, [brand.liveName]);

  if (!isOpen) return null;

  const modelLabel =
    activeModel === PRIMARY_LIVE_MODEL
      ? 'Gemini Live 1'
      : activeModel === DUPLEX_LIVE_MODEL
      ? 'Gemini Live Duplex 1'
      : activeModel === LIVE_TRANSLATE_MODEL
      ? 'Gemini 4 Live Translate'
      : activeModel === 'gemini-3.8-live'
      ? 'Gemini 3.8 Live'
      : activeModel === 'gemini-3.8-live-extended-thinking'
      ? 'Gemini 3.8 Live Extended Thinking'
      : activeModel;

  const orbStateLabel =
    callPhase === 'initializing' || callPhase === 'connecting'
      ? t('mitraLive.stateConnecting')
      : callPhase === 'reconnecting'
      ? t('mitraLive.stateReconnecting')
      : callPhase === 'error'
      ? t('mitraLive.statePausedError')
      : isAiSpeaking
      ? t('mitraLive.stateSpeaking', { brand: brand.shortName })
      : isHybridThinking
      ? t('mitraLive.stateThinking')
      : isMuted
      ? t('mitraLive.stateMuted')
      : t('mitraLive.stateListening');

  const latestTranscriptLine =
    callPhase === 'error'
      ? statusMessage || errorMessage || t('mitraLive.connFailed')
      : transcript.length > 0
      ? transcript[transcript.length - 1].text
      : statusMessage;

  const renderMiniPipCard = (isDocumentWindow: boolean) => (
    <div
      data-testid={isDocumentWindow ? 'mitra-document-pip-card' : 'mitra-floating-pip-pill'}
      className={`${
        isDocumentWindow
          ? 'h-full w-full p-3 flex flex-col justify-between bg-[#0B0C11] text-slate-100'
          : `fixed bottom-20 right-3 sm:right-5 z-50 w-[300px] sm:w-[336px] rounded-2xl bg-[#0B0C11]/95 backdrop-blur-xl border ${styles.modalBorder} shadow-2xl p-3 text-slate-100 animate-fadeIn`
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              isAiSpeaking
                ? 'bg-cyan-400 animate-ping'
                : isMuted
                  ? 'bg-rose-400'
                  : 'bg-emerald-400 animate-pulse'
            }`}
          />
          <span className="text-xs font-bold text-white truncate">
            {brand.liveName}
          </span>
          <span className="text-[10px] font-mono text-slate-400 shrink-0">
            {formatTimer(elapsedSec)}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleExitMiniPip}
            className="px-2 py-1 rounded-lg bg-[#151822] hover:bg-[#1E2230] border border-[#282C3A] text-[10px] font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            title={t('mitraLive.openFullscreen')}
          >
            <Maximize2 className="w-3 h-3" />
            <span>Expand</span>
          </button>
        </div>
      </div>

      <p className="mt-2 text-[11px] text-slate-300 line-clamp-2 leading-relaxed bg-[#11131A] border border-[#222634] rounded-xl px-2.5 py-1.5">
        {latestTranscriptLine}
      </p>

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-[10px] text-slate-400 truncate">
          {orbStateLabel} • {selectedVoice}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={isMuted ? t('mitraLive.unmuteMic') : t('mitraLive.muteMic')}
            className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
              isMuted
                ? 'bg-rose-950/80 border-rose-500/60 text-rose-300'
                : 'bg-[#171A23] border-[#282C3A] text-slate-200 hover:text-white'
            }`}
            title={isMuted ? t('mitraLive.unmuteMic') : t('mitraLive.muteMic')}
          >
            {isMuted ? <MicOff className="w-3.5 h-3.5" aria-hidden="true" /> : <Mic className="w-3.5 h-3.5" aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={handleEndCall}
            className="h-8 px-3 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            title={t('mitraLive.endCall')}
          >
            <Square className="w-3 h-3 fill-current" />
            <span>{t('mitraLive.endShort')}</span>
          </button>
        </div>
      </div>
    </div>
  );

  const liveStateBadgeLabel =
    callPhase === 'initializing' || callPhase === 'connecting'
      ? 'Connecting'
      : callPhase === 'reconnecting'
        ? 'Reconnecting'
        : callPhase === 'error'
          ? isAuthRequiredError
            ? 'Sign In Required'
            : 'Error'
          : isAiSpeaking
            ? 'Speaking'
            : isMuted
              ? 'Muted'
              : 'Listening';

  const canScreenShare = visionCapabilities.hasScreenCaptureApi && visionCapabilities.isSecureContext;
  const screenShareUnavailableText =
    visionCapabilities.screenCaptureUnsupportedReason ||
    t('mitraLive.screenShareDesktopNote');

  const orbDynamicScale = prefersReducedMotion
    ? 1
    : isAiSpeaking
      ? 1.04
      : 1 + Math.min(0.08, micLevel * 0.24);

  return (
    <>
      {pipMode === 'document_pip' && pipContainer && createPortal(renderMiniPipCard(true), pipContainer)}
      {pipMode === 'floating_pill' && renderMiniPipCard(false)}

      <div
        onPointerDown={() => {
          void voiceManagerRef.current?.resumeSuspendedContexts();
        }}
        className={
          pipMode === 'none'
            ? 'fixed inset-0 z-50 h-dvh w-screen bg-[#06080f] text-slate-100 flex flex-col safe-top safe-bottom animate-fadeIn'
            : 'hidden'
        }
      >
        <div
          data-testid="mitra-live-modal"
          className="relative w-full h-full flex flex-col overflow-hidden bg-gradient-to-b from-[#070910] via-[#0b0f1a] to-[#06080f]"
        >
          {/* Minimal Calm Header */}
          <header className="px-4 sm:px-6 py-3 flex items-center justify-between gap-2 border-b border-white/8 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <Radio className={`w-4 h-4 sm:w-5 sm:h-5 ${styles.accentText} shrink-0`} aria-hidden="true" />
              <div className="min-w-0">
                <h2 className="font-display font-bold text-sm sm:text-base text-slate-100 truncate">
                  {brand.liveName}
                </h2>
                <p data-testid="live-active-model-label" className="text-[11px] text-slate-400 truncate">
                  {modelLabel} • {selectedVoice}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Clear Live Status Strip */}
              <div
                data-testid="live-state-badge"
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[12px] border text-xs font-semibold whitespace-nowrap ${
                  callPhase === 'error'
                    ? isAuthRequiredError
                      ? 'bg-sky-950/75 border-sky-500/45 text-sky-200'
                      : 'bg-rose-950/75 border-rose-500/50 text-rose-200'
                    : callPhase === 'reconnecting' || callPhase === 'connecting' || callPhase === 'initializing'
                      ? 'bg-amber-950/70 border-amber-500/45 text-amber-200'
                      : isMuted
                        ? 'bg-slate-800/90 border-slate-600 text-slate-200'
                        : styles.statusPill
                }`}
              >
                {callPhase === 'error' ? (
                  isAuthRequiredError ? (
                    <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )
                ) : callPhase === 'connecting' || callPhase === 'initializing' || callPhase === 'reconnecting' ? (
                  <Loader2 className={`w-3.5 h-3.5 shrink-0 ${prefersReducedMotion ? '' : 'animate-spin'}`} aria-hidden="true" />
                ) : isMuted ? (
                  <MicOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : isAiSpeaking ? (
                  <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Wifi className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{liveStateBadgeLabel}</span>
                {(callPhase === 'connected' || callPhase === 'reconnecting') && (
                  <span className="font-mono tabular-nums text-[11px] opacity-85">
                    {formatTimer(elapsedSec)}
                  </span>
                )}
              </div>

              <button
                type="button"
                data-testid="mitra-mini-pip-btn"
                onClick={() => void handleEnterMiniPip()}
                aria-label={t('mitraLive.openMiniPip')}
                className="min-w-[40px] min-h-[40px] px-2.5 rounded-[12px] bg-[#151822] border border-[#282C3A] text-slate-200 hover:text-white hover:bg-[#1E2230] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                title="Mini PiP"
              >
                <PictureInPicture2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Mini PiP</span>
              </button>

              <button
                type="button"
                onClick={handleEndCall}
                aria-label={t('mitraLive.closeLiveCall')}
                className="min-w-[40px] min-h-[40px] rounded-[12px] bg-[#151822] border border-[#282C3A] text-slate-300 hover:text-white hover:bg-[#1E2230] flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </header>

          {/* Immersive Center Stage */}
          <main className="flex-1 min-h-0 flex flex-col items-center justify-center px-4 sm:px-6 py-4 gap-4 overflow-y-auto overscroll-contain-y">
            {errorMessage && (
              <div
                role="alert"
                data-testid="live-error-banner"
                className={`w-full max-w-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-3 rounded-[12px] border text-xs shrink-0 ${
                  isAuthRequiredError
                    ? 'bg-sky-950/75 border-sky-500/45 text-sky-100'
                    : 'bg-rose-950/80 border-rose-500/45 text-rose-100'
                }`}
              >
                <span className="min-w-0 break-words whitespace-normal leading-relaxed">{errorMessage}</span>
                {isAuthRequiredError && onRequestSignIn ? (
                  <button
                    type="button"
                    data-testid="live-signin-cta-btn"
                    onClick={() => {
                      void (async () => {
                        await cleanupSession(false);
                        onClose();
                        onRequestSignIn();
                      })();
                    }}
                    aria-label={t('mitraLive.signIn')}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-indigo-600 hover:bg-indigo-500 text-white font-semibold cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <span>{t('mitraLive.signIn')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={startLiveSession}
                    aria-label={t('mitraLive.reconnectAria')}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t('mitraLive.reconnect')}</span>
                  </button>
                )}
              </div>
            )}

            {visionSource === 'none' && !hasVisionError && (
              <div
                data-testid="theater-studio-stage"
                className="w-full max-w-2xl flex flex-col items-center justify-center text-center gap-5 py-2"
              >
                {/* Hero Orb scaled strictly by real audio level (static when prefers-reduced-motion) */}
                <div
                  data-testid="live-audio-orb"
                  className={`relative w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-gradient-to-b ${styles.orbGradient} bg-[#111521] border ${styles.orbBorder} ${styles.orbOuterGlow} flex items-center justify-center transition-transform duration-150`}
                  style={{
                    transform: `scale(${orbDynamicScale})`,
                  }}
                >
                  {callPhase === 'initializing' || callPhase === 'connecting' ? (
                    <Loader2
                      className={`w-12 h-12 ${styles.accentText} ${prefersReducedMotion ? '' : 'animate-spin'}`}
                      aria-hidden="true"
                    />
                  ) : (
                    <svg
                      viewBox="0 0 120 120"
                      className="w-24 h-24 sm:w-28 sm:h-28 drop-shadow-md"
                      role="img"
                      aria-label={`${appName || 'AI'} Live Avatar`}
                    >
                      <defs>
                        <linearGradient id={`mitraBotGrad-${themeAccent}`} x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stopColor={styles.robotPrimary} />
                          <stop offset="100%" stopColor={styles.robotSecondary} />
                        </linearGradient>
                      </defs>
                      <rect x="57" y="13" width="6" height="12" rx="3" fill={`url(#mitraBotGrad-${themeAccent})`} />
                      <circle cx="60" cy="11" r="6" fill={styles.robotEye} />
                      <rect x="14" y="44" width="11" height="24" rx="5.5" fill={`url(#mitraBotGrad-${themeAccent})`} />
                      <rect x="95" y="44" width="11" height="24" rx="5.5" fill={`url(#mitraBotGrad-${themeAccent})`} />
                      <rect x="24" y="25" width="72" height="58" rx="20" fill={`url(#mitraBotGrad-${themeAccent})`} />
                      <rect x="33" y="34" width="54" height="40" rx="14" fill="#0B0F17" />
                      <circle cx="48" cy="50" r="6" fill={styles.robotEye} />
                      <circle cx="72" cy="50" r="6" fill={styles.robotEye} />
                      <path
                        d="M 49 62 Q 60 69 71 62"
                        fill="none"
                        stroke="#E2E8F0"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                      />
                      <path
                        d="M 28 106 C 31 92 43 87 60 87 C 77 87 89 92 92 106 Z"
                        fill={`url(#mitraBotGrad-${themeAccent})`}
                      />
                    </svg>
                  )}
                </div>

                {/* Real-audio driven Waveform */}
                <div className="w-full max-w-md rounded-[16px] bg-[#0B0E17] border border-white/10 p-2">
                  <canvas
                    ref={waveformCanvasRef}
                    data-testid="live-audio-waveform"
                    width={460}
                    height={64}
                    className="w-full h-[64px] block"
                  />
                </div>

                {/* Concise Live Caption / State Strip */}
                <div aria-live="polite" className="w-full max-w-xl space-y-1.5 px-1">
                  <p className="text-sm font-semibold text-slate-100 break-words">{orbStateLabel}</p>
                  <p
                    data-testid="live-status-subtext"
                    className={`text-xs sm:text-sm text-slate-300 leading-relaxed break-words ${
                      callPhase === 'error' ? 'whitespace-normal' : 'line-clamp-2'
                    }`}
                  >
                    {latestTranscriptLine}
                  </p>
                </div>
              </div>
            )}

            <div className={visionSource !== 'none' ? 'relative w-full max-w-4xl mx-auto' : 'contents'}>
              <LiveVision
                ref={liveVisionRef}
                isCallConnected={callPhase === 'connected'}
                sessionEpoch={sessionEpoch}
                serverAckedFrames={serverAckedVideoFrames}
                onSendWsVideoFrame={handleSendWsVideoFrame}
                getWsBufferedAmount={getWsBufferedAmount}
                onVisionInsightGenerated={handleVisionInsightGenerated}
                onSourceChange={(src) => {
                  setVisionSource(src);
                  if (src === 'none') {
                    setServerAckedVideoFrames(0);
                    setIsVisionExpanded(false);
                  } else {
                    setHasVisionError(false);
                  }
                }}
                onErrorNotice={(msg) => setHasVisionError(Boolean(msg))}
                themeAccent={themeAccent}
                customGeminiKey={customGeminiKey}
                isExpanded={isVisionExpanded}
                onToggleExpand={() => setIsVisionExpanded((v) => !v)}
              />

              {visionSource !== 'none' && (
                <div
                  data-testid="docked-voice-orb-pill"
                  className="mt-2 sm:mt-0 sm:absolute sm:bottom-14 sm:right-3 z-30 inline-flex items-center gap-2.5 px-3 py-1.5 rounded-[12px] glass-popover pointer-events-none self-end"
                >
                  <div
                    className={`w-7 h-7 rounded-full bg-gradient-to-b ${styles.orbGradient} border ${styles.orbBorder} flex items-center justify-center shrink-0 transition-transform duration-150`}
                    style={{
                      transform: `scale(${prefersReducedMotion ? 1 : isAiSpeaking ? 1.08 : 1 + Math.min(0.12, micLevel * 0.3)})`,
                    }}
                  >
                    <Radio className={`w-3.5 h-3.5 ${styles.accentText}`} aria-hidden="true" />
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold text-white whitespace-nowrap">
                      {orbStateLabel}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-300 whitespace-nowrap">
                      {selectedVoice}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {(activeToolActivity || liveToolSources.length > 0) && (
              <div
                data-testid="live-tool-activity-bar"
                className="w-full max-w-2xl mx-auto rounded-[16px] bg-[#0B0E17] border border-white/10 px-3.5 py-2.5 flex flex-col gap-2 text-xs shrink-0"
              >
                {activeToolActivity && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {activeToolActivity.status === 'running' ? (
                        <Loader2
                          className={`w-3.5 h-3.5 text-teal-400 shrink-0 ${prefersReducedMotion ? '' : 'animate-spin'}`}
                          aria-hidden="true"
                        />
                      ) : (
                        <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                      )}
                      <span className="font-semibold text-slate-200 truncate">
                        {activeToolActivity.name === 'web_search'
                          ? activeToolActivity.status === 'running'
                            ? t('mitraLive.webSearching')
                            : t('mitraLive.webSourcesReady')
                          : activeToolActivity.name}
                        {activeToolActivity.query ? ` · "${activeToolActivity.query}"` : ''}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      {activeToolActivity.status === 'running' ? 'Running' : 'Done'}
                    </span>
                  </div>
                )}

                {liveToolSources.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {liveToolSources.map((src, idx) => (
                      <a
                        key={`${src.url}-${idx}`}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[10px] bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-teal-300 hover:text-teal-200 max-w-[240px] transition-colors"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{src.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </main>

          {/* Minimal Primary Control Bar: Strictly 3 Primary Controls (Mic, Camera, End) + 1 More Sheet Trigger */}
          <footer
            data-testid="live-primary-controls"
            className="px-4 sm:px-6 pt-3 pb-4 safe-bottom border-t border-white/8 bg-[#070910] shrink-0"
          >
            <div className="max-w-lg mx-auto flex items-center justify-center gap-2.5 sm:gap-3">
              <button
                type="button"
                data-testid="live-primary-mic-btn"
                onClick={handleToggleMute}
                aria-pressed={isMuted}
                aria-label={isMuted ? t('mitraLive.unmuteMic') : t('mitraLive.muteMic')}
                className={`min-h-[44px] px-4 rounded-[14px] border inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  isMuted
                    ? 'bg-rose-950/85 border-rose-500/60 text-rose-200'
                    : 'bg-[#151926] border-white/12 text-slate-100 hover:bg-[#1d2233]'
                }`}
              >
                {isMuted ? (
                  <MicOff className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Mic className="w-4 h-4 text-teal-400 shrink-0" aria-hidden="true" />
                )}
                <span>{isMuted ? t('mitraLive.unmute') : t('mitraLive.mic')}</span>
              </button>

              <button
                type="button"
                data-testid="live-primary-camera-btn"
                onClick={handleToggleCamera}
                aria-pressed={visionSource === 'camera'}
                aria-label={visionSource === 'camera' ? t('mitraLive.cameraOff') : t('mitraLive.cameraOn')}
                className={`min-h-[44px] px-4 rounded-[14px] border inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  visionSource === 'camera'
                    ? 'bg-gradient-to-r from-indigo-600 to-teal-600 border-transparent text-white shadow-sm'
                    : 'bg-[#151926] border-white/12 text-slate-100 hover:bg-[#1d2233]'
                }`}
              >
                {visionSource === 'camera' ? (
                  <VideoOff className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Video className="w-4 h-4 text-indigo-400 shrink-0" aria-hidden="true" />
                )}
                <span>{t('mitraLive.camera')}</span>
              </button>

              <button
                type="button"
                data-testid="mitra-live-more-btn"
                onClick={() => setIsMoreSheetOpen(true)}
                aria-label={t('mitraLive.moreAria')}
                className="min-h-[44px] px-4 rounded-[14px] border border-white/12 bg-[#151926] hover:bg-[#1d2233] text-slate-100 inline-flex items-center justify-center gap-1.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>More</span>
              </button>

              <button
                type="button"
                data-testid="live-primary-end-btn"
                onClick={handleEndCall}
                disabled={isSavingMemory}
                aria-label={isSavingMemory ? t('mitraLive.savingMemoryAria') : t('mitraLive.endCall')}
                className="min-h-[44px] px-5 rounded-[14px] bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
              >
                {isSavingMemory ? (
                  <Loader2 className={`w-4 h-4 ${prefersReducedMotion ? '' : 'animate-spin'}`} aria-hidden="true" />
                ) : (
                  <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                )}
                <span>{isSavingMemory ? t('mitraLive.savingShort') : t('mitraLive.endShort')}</span>
              </button>
            </div>
          </footer>
        </div>
      </div>

      {/* Radix Bottom Sheet for Secondary Controls, Screen Share, Voices, Acoustics & Transcript */}
      <AppBottomSheet
        open={isMoreSheetOpen}
        onOpenChange={setIsMoreSheetOpen}
        testId="mitra-live-more-sheet"
        title={t('mitraLive.moreControlsTitle')}
        subtitle={`${brand.liveName} • ${t('mitraLive.moreControlsSubtitle')}`}
        closeLabel={t('mitraLive.moreCloseLabel')}
      >
        <div className="space-y-4">
          {/* Vision & Honest Mobile Screen Share Notice */}
          <div className="rounded-[12px] bg-slate-100 dark:bg-[#11131A] border border-slate-200 dark:border-[#262A38] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t('mitraLive.autoVisionTitle')}
                  </p>
                  <p className="text-caption text-slate-600 dark:text-slate-400">
                    {proactiveVisionEnabled
                      ? proactiveStatus === 'watching'
                        ? t('mitraLive.autoVisionWatching')
                        : t('mitraLive.autoVisionWaiting')
                      : t('mitraLive.autoVisionOff')}
                  </p>
                </div>
              </div>
              <AppSwitch
                checked={proactiveVisionEnabled}
                onCheckedChange={() => void handleToggleProactiveVision()}
                label="Toggle Auto-Vision"
              />
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-[#222634] space-y-2">
              <div
                className="flex items-center justify-between gap-2"
                title={!duplexInteractionsAvailable ? duplexUnavailableNote : undefined}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {t('live.duplexLabel')}
                    </p>
                    {!duplexInteractionsAvailable && (
                      <span
                        data-testid="duplex-unavailable-status"
                        className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                      >
                        {t('mitraLive.standardLiveActive')}
                      </span>
                    )}
                  </div>
                  <p className="text-caption text-slate-600 dark:text-slate-400">
                    {duplexInteractionsAvailable
                      ? isEnglishLiveLanguage(preferredLanguage)
                        ? `${t('live.duplexNote')} (${DUPLEX_LIVE_MODEL})`
                        : t('mitraLive.standardLiveNote')
                      : duplexUnavailableNote}
                  </p>
                </div>
                <AppSwitch
                  checked={duplexInteractionsAvailable && duplexModeEnabled}
                  disabled={!duplexInteractionsAvailable}
                  title={!duplexInteractionsAvailable ? duplexUnavailableNote : DUPLEX_LIVE_MODEL}
                  onCheckedChange={(checked) => {
                    if (!duplexInteractionsAvailable) {
                      setDuplexModeEnabled(false);
                      return;
                    }
                    setDuplexModeEnabled(checked);
                    if (checked) setLiveTranslateEnabled(false);
                    const priority = resolveLiveModelPriority(preferredLanguage, checked);
                    const nextModel = priority[0] || PRIMARY_LIVE_MODEL;
                    primaryModelRef.current = nextModel;
                    fallbackModelRef.current = priority[1] || FALLBACK_LIVE_MODEL;
                    // Only claim activeModel once the server confirms setupComplete
                    if (callPhase === 'connected') {
                      connectLiveWebSocket(nextModel, selectedVoice, false);
                    }
                  }}
                  label="Toggle Duplex Mode"
                />
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#222634]">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {t('live.translateLabel')}
                  </p>
                  <p className="text-caption text-slate-600 dark:text-slate-400">
                    {t('live.translateNote')} ({LIVE_TRANSLATE_MODEL})
                  </p>
                </div>
                <AppSwitch
                  checked={liveTranslateEnabled}
                  onCheckedChange={(checked) => {
                    setLiveTranslateEnabled(checked);
                    if (checked) setDuplexModeEnabled(false);
                    const nextModel = checked ? LIVE_TRANSLATE_MODEL : PRIMARY_LIVE_MODEL;
                    primaryModelRef.current = nextModel;
                    setActiveModel(nextModel);
                    if (callPhase === 'connected') {
                      connectLiveWebSocket(nextModel, selectedVoice, false);
                    }
                  }}
                  label="Toggle Live Voice Translate"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-[#222634] space-y-2">
              <button
                type="button"
                data-testid="live-screen-share-btn"
                disabled={!canScreenShare && visionSource !== 'screen'}
                onClick={() => void handleToggleScreenShare()}
                className={`w-full min-h-[40px] px-3 rounded-[12px] border flex items-center justify-between text-xs font-semibold transition-colors ${
                  visionSource === 'screen'
                    ? 'bg-gradient-to-r from-indigo-600 to-teal-600 border-transparent text-white cursor-pointer'
                    : canScreenShare
                      ? 'bg-white dark:bg-[#151822] border-slate-200 dark:border-[#262A38] text-slate-800 dark:text-slate-100 hover:border-indigo-500/50 cursor-pointer'
                      : 'bg-slate-200/70 dark:bg-[#141720] border-slate-300 dark:border-[#242836] text-slate-500 dark:text-slate-400 cursor-not-allowed'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  {canScreenShare ? (
                    <Monitor className="w-4 h-4 text-indigo-500 dark:text-indigo-400" aria-hidden="true" />
                  ) : (
                    <MonitorOff className="w-4 h-4 text-slate-400" aria-hidden="true" />
                  )}
                  <span>
                    {visionSource === 'screen' ? t('mitraLive.stopScreenShare') : t('mitraLive.startScreenShare')}
                  </span>
                </span>
                <span className="text-[11px] font-mono">
                  {visionSource === 'screen' ? 'Active' : canScreenShare ? 'Ready' : t('mitraLive.screenShareUnavailableBadge')}
                </span>
              </button>

              <p
                data-testid="live-screen-share-note"
                className="text-caption leading-relaxed text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-300/70 dark:border-amber-500/30 rounded-[10px] px-2.5 py-2"
              >
                {canScreenShare
                  ? t('mitraLive.screenShareDesktopNote')
                  : screenShareUnavailableText}
              </p>
            </div>
          </div>

          {/* Gemini Live HD Voices */}
          <div className="rounded-[12px] bg-slate-100 dark:bg-[#11131A] border border-slate-200 dark:border-[#262A38] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Gemini Live HD Voices ({MITRA_VOICE_PROFILES.length})
              </span>
              <button
                type="button"
                data-testid="toggle-all-voices-btn"
                onClick={() => setShowAllVoices((v) => !v)}
                className="text-xs font-semibold text-indigo-600 dark:text-teal-400 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>{showAllVoices ? t('mitraLive.showLessVoices') : t('mitraLive.showAllVoices', { count: MITRA_VOICE_PROFILES.length })}</span>
                {showAllVoices ? <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />}
              </button>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(QUICK_VOICE_IDS.includes(selectedVoice)
                ? QUICK_VOICE_IDS
                : [selectedVoice, ...QUICK_VOICE_IDS.slice(0, 5)]
              ).map((voiceId) => {
                const isSelected = selectedVoice === voiceId;
                return (
                  <button
                    key={voiceId}
                    type="button"
                    onClick={() => handleVoiceChange(voiceId)}
                    className={`px-2.5 py-1.5 rounded-[10px] border text-xs font-semibold transition-colors cursor-pointer ${
                      isSelected
                        ? styles.voiceActive
                        : 'bg-white dark:bg-[#151822] border-slate-200 dark:border-[#262A38] text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {voiceId}
                  </button>
                );
              })}
            </div>

            {showAllVoices && (
              <div data-testid="all-voices-drawer" className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#222634]">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { key: 'all', label: t('mitraLive.voicesAll', { count: MITRA_VOICE_PROFILES.length }) },
                      {
                        key: 'female',
                        label: t('mitraLive.voicesFemale', { count: MITRA_VOICE_PROFILES.filter((v) => v.gender === 'female').length }),
                      },
                      {
                        key: 'male',
                        label: t('mitraLive.voicesMale', { count: MITRA_VOICE_PROFILES.filter((v) => v.gender === 'male').length }),
                      },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setVoiceGenderFilter(tab.key)}
                      className={`px-2.5 py-1 rounded-[10px] text-xs font-semibold border cursor-pointer ${
                        voiceGenderFilter === tab.key
                          ? styles.voiceActive
                          : 'bg-white dark:bg-[#171A24] border-slate-200 dark:border-[#262A38] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto custom-scrollbar pr-0.5">
                  {MITRA_VOICE_PROFILES.filter(
                    (vp) => voiceGenderFilter === 'all' || vp.gender === voiceGenderFilter
                  ).map((vp) => {
                    const vId = vp.id as GeminiLiveVoice;
                    const isSelected = selectedVoice === vId;
                    const isPreviewing = previewingVoice === vId;
                    return (
                      <div
                        key={vp.id}
                        className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] border text-left ${
                          isSelected
                            ? styles.activeControl
                            : 'bg-white dark:bg-[#151822] border-slate-200 dark:border-[#242836]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleVoiceChange(vId)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                              {vp.id}
                            </span>
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-black/30 text-slate-700 dark:text-slate-300 shrink-0">
                              {vp.tone}
                            </span>
                          </div>
                          <p className="text-caption text-slate-600 dark:text-slate-400 truncate mt-0.5">
                            {vp.description}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => void handlePreviewVoice(vId, e)}
                          aria-label={t('mitraLive.listenVoiceAria', { voice: vp.id })}
                          className="min-w-[36px] min-h-[36px] rounded-[10px] border border-slate-200 dark:border-[#2A2F40] bg-slate-100 dark:bg-[#0D0F16] text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          {isPreviewing ? (
                            <Loader2 className={`w-3.5 h-3.5 ${prefersReducedMotion ? '' : 'animate-spin'}`} aria-hidden="true" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Acoustic Mode & Source Separation */}
          <div className="rounded-[12px] bg-slate-100 dark:bg-[#11131A] border border-slate-200 dark:border-[#262A38] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <Zap className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  Acoustic Intelligence
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleAcousticMode}
                  className="px-2.5 py-1.5 rounded-[10px] border border-slate-200 dark:border-[#242836] bg-white dark:bg-[#151822] text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  {acousticMode === 'high-fidelity' ? 'High-Fidelity' : 'Voice Focus'}
                </button>
                <button
                  type="button"
                  onClick={handleAcousticAnalysisRequest}
                  className="px-2.5 py-1.5 rounded-[10px] bg-indigo-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Analyze Scene
                </button>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-center text-caption">
              <div className={`p-2 rounded-[10px] border ${acousticFeatures.isSpeechDetected ? 'border-teal-500 bg-teal-500/10 text-teal-700 dark:text-teal-300' : 'border-slate-200 dark:border-[#222634] text-slate-600 dark:text-slate-400'}`}>
                Foreground Voice
              </div>
              <div className={`p-2 rounded-[10px] border ${acousticFeatures.isMusicDetected ? 'border-indigo-500 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300' : 'border-slate-200 dark:border-[#222634] text-slate-600 dark:text-slate-400'}`}>
                Music
              </div>
              <div className={`p-2 rounded-[10px] border ${acousticFeatures.isAmbientDetected ? 'border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'border-slate-200 dark:border-[#222634] text-slate-600 dark:text-slate-400'}`}>
                Ambient
              </div>
            </div>
          </div>

          {/* Chroma Recalled Memories */}
          {memoriesCount > 0 && (
            <div className="rounded-[12px] bg-slate-100 dark:bg-[#11131A] border border-slate-200 dark:border-[#262A38] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-teal-700 dark:text-teal-300">
                <span className="inline-flex items-center gap-1.5">
                  <Brain className="w-4 h-4" aria-hidden="true" />
                  Chroma Memories ({memoriesCount})
                </span>
                {resumptionActive && (
                  <InfinityIcon className="w-4 h-4 text-emerald-500" aria-hidden="true" />
                )}
              </div>
              {recalledMemories.slice(0, 4).map((mem, idx) => (
                <div key={idx} className="text-caption truncate text-slate-700 dark:text-slate-300 bg-white dark:bg-[#0B0C11] px-2.5 py-1.5 rounded-[10px] border border-slate-200 dark:border-[#222634]">
                  {mem}
                </div>
              ))}
            </div>
          )}

          {/* Full Transcript + Mid-Call Text Input */}
          <div className="rounded-[12px] bg-slate-100 dark:bg-[#11131A] border border-slate-200 dark:border-[#262A38] p-3 space-y-2.5">
            <div className="max-h-40 overflow-y-auto custom-scrollbar space-y-2">
              {transcript.length === 0 ? (
                <p className="text-xs text-slate-600 dark:text-slate-400 italic text-center py-2">
                  {t('mitraLive.transcriptEmpty', { brand: brand.shortName })}
                </p>
              ) : (
                transcript.map((item) => (
                  <div key={item.id} className="text-xs leading-relaxed whitespace-pre-wrap break-words">
                    <span className="font-semibold mr-1.5 text-indigo-600 dark:text-teal-300">
                      {item.role === 'user' ? t('mitraLive.roleYou') : item.role === 'system' ? t('mitraLive.roleSystem') : `${brand.shortName}:`}
                    </span>
                    <span className="text-slate-900 dark:text-slate-100">{item.text}</span>
                  </div>
                ))
              )}
              <div ref={transcriptEndRef} />
            </div>

            <form onSubmit={handleSendTextMidCall} className="flex items-center gap-2">
              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                aria-label={t('mitraLive.midCallInputAria')}
                placeholder={t('mitraLive.midCallPlaceholder')}
                className="flex-1 min-w-0 rounded-[12px] bg-white dark:bg-[#0B0C11] border border-slate-200 dark:border-[#262A38] px-3 py-2 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!textInput.trim() || callPhase !== 'connected'}
                aria-label={t('mitraLive.sendAria')}
                className={`min-h-[38px] px-3.5 rounded-[12px] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer shrink-0 ${styles.sendButton}`}
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('mitraLive.send')}</span>
              </button>
            </form>
          </div>
        </div>
      </AppBottomSheet>
    </>
  );
};
