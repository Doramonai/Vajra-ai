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
  Sparkles,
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
} from 'lucide-react';
import { ThemeAccent, MITRA_VOICE_PROFILES } from '../types';
import { upsertDeviceAlarm, saveHardwareState } from '../lib/androidBridge';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import {
  VoiceStreamManager,
  PcmAudioChunk,
  VoiceStreamState,
  extractWaveformSamples,
  AcousticFidelityMode,
  AcousticAudioFeatures,
} from '../utils/VoiceStreamManager';
import { androidBridge } from '../bridge/AndroidBridge';
import { authenticatedFetch, getFirebaseAuthHeaders, toSafeCredentialHeader } from '../lib/firebase';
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
  FALLBACK_LIVE_MODEL,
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
}

interface LiveInitResponse {
  status: string;
  transportMode?: 'gemini_live_ws' | 'hybrid_voice_live';
  hasGeminiLive?: boolean;
  hasHybridLive?: boolean;
  wsPath?: string;
  primaryModel: string;
  fallbackModel: string;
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
    modalBorder: 'border-violet-500/30',
    modalGlow: 'shadow-[0_0_60px_rgba(139,92,246,0.22)]',
    headerBadge: 'bg-violet-950/60 border-cyan-400/40 text-cyan-300',
    accentText: 'text-violet-400',
    orbOuterGlow: 'shadow-[0_0_48px_rgba(139,92,246,0.35)]',
    orbBorder: 'border-violet-500/40',
    orbGradient: 'from-violet-600/20 via-indigo-600/10 to-transparent',
    robotPrimary: '#8B5CF6',
    robotSecondary: '#6366F1',
    robotEye: '#22D3EE',
    statusPill: 'bg-emerald-950/75 border-emerald-500/50 text-emerald-300',
    voiceActive: 'bg-gradient-to-r from-cyan-600 to-teal-500 border-cyan-400/60 text-white shadow-sm shadow-cyan-500/25',
    sendButton: 'bg-violet-600/90 hover:bg-violet-500 border border-violet-400/40 text-white',
    activeControl: 'bg-violet-950/80 border-violet-400/60 text-violet-300',
    waveStrokePrimary: '#A78BFA',
    waveStrokeSecondary: '#818CF8',
    waveDotStart: '#8B5CF6',
    waveDotEnd: '#EC4899',
  },
  amber: {
    modalBorder: 'border-amber-500/30',
    modalGlow: 'shadow-[0_0_60px_rgba(249,115,22,0.22)]',
    headerBadge: 'bg-amber-950/60 border-amber-400/45 text-amber-300',
    accentText: 'text-amber-400',
    orbOuterGlow: 'shadow-[0_0_48px_rgba(249,115,22,0.35)]',
    orbBorder: 'border-amber-500/45',
    orbGradient: 'from-amber-500/20 via-orange-600/10 to-transparent',
    robotPrimary: '#F97316',
    robotSecondary: '#F59E0B',
    robotEye: '#FDE047',
    statusPill: 'bg-amber-950/75 border-amber-500/50 text-amber-300',
    voiceActive: 'bg-gradient-to-r from-orange-500 to-amber-500 border-amber-400/60 text-white shadow-sm shadow-orange-500/25',
    sendButton: 'bg-orange-600/90 hover:bg-orange-500 border border-orange-400/40 text-white',
    activeControl: 'bg-amber-950/80 border-amber-400/60 text-amber-300',
    waveStrokePrimary: '#FBBF24',
    waveStrokeSecondary: '#F97316',
    waveDotStart: '#F59E0B',
    waveDotEnd: '#FB7185',
  },
  cyan: {
    modalBorder: 'border-cyan-500/30',
    modalGlow: 'shadow-[0_0_60px_rgba(6,182,212,0.22)]',
    headerBadge: 'bg-cyan-950/60 border-cyan-400/45 text-cyan-300',
    accentText: 'text-cyan-400',
    orbOuterGlow: 'shadow-[0_0_48px_rgba(6,182,212,0.35)]',
    orbBorder: 'border-cyan-500/45',
    orbGradient: 'from-cyan-500/20 via-teal-600/10 to-transparent',
    robotPrimary: '#06B6D4',
    robotSecondary: '#0EA5E9',
    robotEye: '#67E8F9',
    statusPill: 'bg-cyan-950/75 border-cyan-500/50 text-cyan-300',
    voiceActive: 'bg-gradient-to-r from-cyan-500 to-sky-500 border-cyan-300/60 text-white shadow-sm shadow-cyan-500/25',
    sendButton: 'bg-cyan-600/90 hover:bg-cyan-500 border border-cyan-400/40 text-white',
    activeControl: 'bg-cyan-950/80 border-cyan-400/60 text-cyan-300',
    waveStrokePrimary: '#22D3EE',
    waveStrokeSecondary: '#38BDF8',
    waveDotStart: '#06B6D4',
    waveDotEnd: '#A855F7',
  },
  emerald: {
    modalBorder: 'border-emerald-500/30',
    modalGlow: 'shadow-[0_0_60px_rgba(16,185,129,0.22)]',
    headerBadge: 'bg-emerald-950/60 border-emerald-400/45 text-emerald-300',
    accentText: 'text-emerald-400',
    orbOuterGlow: 'shadow-[0_0_48px_rgba(16,185,129,0.35)]',
    orbBorder: 'border-emerald-500/45',
    orbGradient: 'from-emerald-500/20 via-teal-600/10 to-transparent',
    robotPrimary: '#10B981',
    robotSecondary: '#14B8A6',
    robotEye: '#6EE7B7',
    statusPill: 'bg-emerald-950/75 border-emerald-500/50 text-emerald-300',
    voiceActive: 'bg-gradient-to-r from-emerald-500 to-teal-500 border-emerald-300/60 text-white shadow-sm shadow-emerald-500/25',
    sendButton: 'bg-emerald-600/90 hover:bg-emerald-500 border border-emerald-400/40 text-white',
    activeControl: 'bg-emerald-950/80 border-emerald-400/60 text-emerald-300',
    waveStrokePrimary: '#34D399',
    waveStrokeSecondary: '#2DD4BF',
    waveDotStart: '#10B981',
    waveDotEnd: '#22D3EE',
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
  appName = 'तत्व AI',
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const styles = THEME_CONFIG[themeAccent] || THEME_CONFIG.violet;

  const [callPhase, setCallPhase] = useState<CallPhase>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Gemini Live WebSocket कनेक्ट हो रहा है...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeModel, setActiveModel] = useState<string>('gemini-3.8-live');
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
  const [showMemoriesDrawer, setShowMemoriesDrawer] = useState<boolean>(false);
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
  const proactiveVisionEnabledRef = useRef<boolean>(false);
  proactiveVisionEnabledRef.current = proactiveVisionEnabled;
  const lastProactiveSentRef = useRef<number>(0);
  const proactiveIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastProactiveThumbRef = useRef<string | null>(null);

  useEffect(() => {
    if (!proactiveVisionEnabled || visionSource !== 'camera' || callPhase !== 'connected') {
      if (proactiveIntervalRef.current) {
        clearInterval(proactiveIntervalRef.current);
        proactiveIntervalRef.current = null;
      }
      return;
    }

    proactiveIntervalRef.current = setInterval(() => {
      if (!proactiveVisionEnabledRef.current || visionSource !== 'camera' || callPhase !== 'connected') {
        return;
      }
      if (aiSpeakingRef.current || isMutedRef.current || isHybridTurnBusyRef.current) {
        return;
      }
      const now = Date.now();
      if (now - lastProactiveSentRef.current < 10000) {
        return;
      }

      const snapshotBase64 = liveVisionRef.current?.captureSnapshotBase64?.();
      if (!snapshotBase64) {
        return;
      }

      const thumb = snapshotBase64.slice(0, 120);
      if (lastProactiveThumbRef.current === thumb) {
        return;
      }
      lastProactiveThumbRef.current = thumb;
      lastProactiveSentRef.current = now;

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && setupCompleteRef.current) {
        try {
          const cleanBase64 = snapshotBase64.replace(/^data:image\/[a-z]+;base64,/, '');
          ws.send(
            JSON.stringify({
              realtimeInput: {
                mediaChunks: [
                  {
                    mimeType: 'image/jpeg',
                    data: cleanBase64,
                  },
                ],
              },
              proactiveVision: true,
            })
          );
        } catch {
          // ignore
        }
      }
    }, 2500);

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
      appendOrMergeTranscript('user', 'पहचानो कि बैकग्राउंड में क्या बज रहा है या कोई बोल रहा है', false);
      return;
    }
    if (transportModeRef.current === 'hybrid_voice_live') {
      void sendHybridLiveTurn('पहचानो कि अभी बैकग्राउंड में या मेरे आसपास क्या आवाज़/संगीत चल रहा है और हिंदी में संक्षिप्त उत्तर दो।');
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
      if (proactiveIntervalRef.current) {
        clearInterval(proactiveIntervalRef.current);
        proactiveIntervalRef.current = null;
      }
      lastProactiveThumbRef.current = null;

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
        const errMsg = spec.error || 'अमान्य फ़ोन कमांड।';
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
            call: '📞 कॉल डायलर खोला गया',
            whatsapp: '💬 WhatsApp चैट खोला गया',
            sms: '✉️ SMS कंपोज़र खोला गया',
            email: '📧 ईमेल कंपोज़र खोला गया',
            maps: '🗺️ Google Maps खोला गया',
          };
          const note = `${actionLabels[spec.action] || spec.action}${spec.sanitizedTarget ? ` (${spec.sanitizedTarget})` : ''} — बिना APK के सुरक्षित ब्राउज़र एक्शन।`;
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
            ? `🔦 टॉर्च ${desiredState ? 'ON' : 'OFF'} किया गया (${res.message})`
            : `🔦 इस ब्राउज़र/WebView में फ्लैशलाइट हार्डवेयर उपलब्ध नहीं है: ${res?.message || 'समर्थित नहीं (नेटिव Android प्लगइन आवश्यक)'}`;
          appendOrMergeTranscript('system', note, false);
          setStatusMessage(note);
          return;
        }

        if (spec.action === 'battery') {
          if (typeof navigator !== 'undefined' && 'getBattery' in navigator && typeof (navigator as any).getBattery === 'function') {
            const battery = await (navigator as any).getBattery();
            const pct = Math.round(Number(battery.level || 0) * 100);
            const chargingText = battery.charging ? 'चार्जिंग चालू है' : 'चार्जिंग पर नहीं है';
            const note = `🔋 डिवाइस बैटरी: ${pct}% (${chargingText})`;
            appendOrMergeTranscript('system', note, false);
            setStatusMessage(note);
          } else {
            const note = '🔋 इस ब्राउज़र/iOS डिवाइस पर Web Battery API गोपनीयता कारणों से उपलब्ध नहीं है।';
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
              ? `📳 डिवाइस वाइब्रेट किया गया (${ms}ms)`
              : `📳 इस ब्राउज़र/डेस्कटॉप पर हार्डवेयर वाइब्रेशन समर्थित नहीं है।`;
            appendOrMergeTranscript('system', note, false);
            setStatusMessage(note);
          } else {
            const note = '📳 इस ब्राउज़र पर navigator.vibrate API समर्थित नहीं है।';
            appendOrMergeTranscript('system', note, false);
          }
        }
      } catch (actErr: any) {
        appendOrMergeTranscript('system', `⚠️ फ़ोन एक्शन त्रुटि: ${actErr?.message || 'Unknown error'}`, false);
      }
    },
    [appendOrMergeTranscript]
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
          const msg = `⏰ इन-ऐप रिमाइंडर सेट हुआ: ${alarm.time} (${alarm.label}) — सिस्टम Clock अलार्म के लिए नेटिव Android प्लगइन आवश्यक है।`;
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
            ? `🔦 टॉर्च ${finalLabel} किया गया`
            : `🔦 फ्लैशलाइट समर्थित नहीं: ${res?.message || 'नेटिव Android प्लगइन आवश्यक है'}`;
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
              applied.push(`ब्राइटनेस ${b}%`);
            } else {
              unsupported.push('ब्राइटनेस');
            }
          }
          if (typeof args.volume === 'number' && Number.isFinite(args.volume)) {
            const v = Math.max(0, Math.min(100, Math.round(args.volume)));
            const res = await androidBridge.executeCommand({ action: 'SET_VOLUME', payload: { volume: v } });
            if (res?.success) {
              saveHardwareState({ volume: v });
              applied.push(`वॉल्यूम ${v}%`);
            } else {
              unsupported.push('वॉल्यूम');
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
              unsupported.push(setting || 'डिवाइस सेटिंग');
            }
          }
          const msg =
            applied.length > 0 && unsupported.length === 0
              ? `⚙️ सेटिंग्स बदली गईं: ${applied.join(', ')}`
              : `⚠️ सिस्टम सेटिंग (${unsupported.join(', ') || 'brightness/volume'}) ब्राउज़र/WebView में समर्थित नहीं है — नेटिव Android प्लगइन आवश्यक है।`;
          appendOrMergeTranscript('system', msg, false);
          setStatusMessage(msg);
          return;
        }

        if (tool === 'get_device_status') {
          let batteryInfo = 'जांच की गई';
          if (typeof navigator !== 'undefined' && 'getBattery' in navigator && typeof (navigator as any).getBattery === 'function') {
            try {
              const b = await (navigator as any).getBattery();
              batteryInfo = `${Math.round(b.level * 100)}% (${b.charging ? 'चार्जिंग चालू' : 'बैटरी पर'})`;
            } catch {}
          }
          const msg = `📱 डिवाइस स्थिति: बैटरी ${batteryInfo} • स्क्रीन चालू`;
          appendOrMergeTranscript('system', msg, false);
          setStatusMessage(msg);
          return;
        }

        if (tool === 'browse_device_files') {
          const query = String(args.query || args.folder || 'recent').trim();
          const msg = `📁 फ़ाइल जांच ("${query}"): ब्राउज़र सुरक्षा नीति के कारण डिवाइस के स्थानीय फ़ोल्डर सीधे नहीं पढ़े जा सकते; सक्रिय सत्र की अपलोड की गई फ़ाइलें जांची गईं।`;
          appendOrMergeTranscript('system', msg, false);
          setStatusMessage(msg);
          return;
        }
      } catch (cmdErr: any) {
        appendOrMergeTranscript('system', `⚠️ डिवाइस ब्रिज त्रुटि: ${cmdErr?.message || 'Error'}`, false);
      }
    },
    [appendOrMergeTranscript]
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
            setErrorMessage(err?.message || 'माइक्रोफ़ोन एक्सेस में समस्या आई। कृपया ब्राउज़र अनुमति जांचें।');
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
        setStatusMessage('कनेक्शन बिना रुकावट के रिफ्रेश हो रहा है...');
      } else {
        setCallPhase('connecting');
        setStatusMessage(`Gemini Live (${voiceToUse}) से जुड़ रहा है...`);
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

        if (msg.switchingModel) {
          fallbackTriedRef.current = true;
          activeModelRef.current = msg.switchingModel;
          setActiveModel(msg.switchingModel);
          setStatusMessage(`${msg.switchingModel} बैकअप पर स्विच हो रहा है...`);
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
            setStatusMessage(`${fallbackModelRef.current} बैकअप पर स्विच हो रहा है...`);
            connectLiveWebSocket(fallbackModelRef.current, selectedVoiceRef.current, false);
            return;
          }
          setErrorMessage(errText);
          setCallPhase('error');
          return;
        }

        if (msg.setupComplete !== undefined) {
          if (msg.activeModel) {
            activeModelRef.current = msg.activeModel;
            setActiveModel(msg.activeModel);
          }
          setupCompleteRef.current = true;
          isSilentReconnectRef.current = false;
          reconnectAttemptsRef.current = 0;
          setErrorMessage(null);
          setCallPhase('connected');
          setStatusMessage(`Gemini Live सक्रिय है • आवाज़: ${selectedVoiceRef.current}`);
          setServerAckedVideoFrames(0);
          setSessionEpoch((e) => e + 1);
          try {
            await ensureAudioPipeline();
          } catch (micErr: any) {
            setErrorMessage(micErr?.message || 'माइक्रोफ़ोन शुरू नहीं हो सका। आप टाइप करके भी बात कर सकते हैं।');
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
              setStatusMessage('🔍 रियल-टाइम ऑब्जेक्ट व चेहरा/किताब पहचान चल रही है...');
            } else if (toolName === 'set_device_alarm') {
              setStatusMessage('⏰ फ़ोन अलार्म सेट किया जा रहा है...');
            } else if (toolName === 'control_device_flashlight') {
              setStatusMessage('🔦 फ़ोन टॉर्च नियंत्रित हो रही है...');
            } else if (toolName === 'adjust_device_settings') {
              setStatusMessage('⚙️ डिवाइस ब्राइटनेस व वॉल्यूम सेटिंग्स बदली जा रही हैं...');
            } else if (toolName === 'get_device_status') {
              setStatusMessage('🔋 डिवाइस बैटरी व स्टेटस जांचा जा रहा है...');
            } else if (toolName === 'browse_device_files') {
              setStatusMessage('📁 डिवाइस फ़ाइल्स खोजी जा रही हैं...');
            } else if (toolName === 'get_global_weather') {
              setStatusMessage('🌤️ Open-Meteo लाइव मौसम डेटा प्राप्त हो रहा है...');
            } else if (toolName === 'get_global_datetime') {
              setStatusMessage('🕒 Python दिनांक व समय जांच रहा है...');
            } else if (toolName === 'get_market_prices') {
              setStatusMessage('📊 लाइव मार्केट, सोना व क्रिप्टो भाव देखा जा रहा है...');
            } else if (toolName === 'web_search') {
              setStatusMessage('🌐 लाइव वेब और ताज़ा समाचार खोजा जा रहा है...');
            } else if (toolName === 'search_wikipedia') {
              setStatusMessage('📚 Wikipedia से सटीक जानकारी जांची जा रही है...');
            } else if (toolName === 'recall_session_memory') {
              setStatusMessage('🧠 आपकी अपलोड की गई किताब/फाइल/मेमोरी खोजी जा रही है...');
            }
          } else if (msg.toolActivity.status === 'completed') {
            setStatusMessage(`Gemini Live सक्रिय है • आवाज़: ${selectedVoiceRef.current}`);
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
            setCallPhase('error');
            setErrorMessage('लाइव सत्र पुनः कनेक्ट करने की अधिकतम सीमा पूरी हुई। कृपया कॉल फिर से शुरू करें।');
          }
          return;
        }

        if (msg.liveClosed) {
          const { code, reason } = msg.liveClosed;
          if (!setupCompleteRef.current && activeModelRef.current === primaryModelRef.current && !fallbackTriedRef.current) {
            fallbackTriedRef.current = true;
            setStatusMessage(`${fallbackModelRef.current} बैकअप से जुड़ रहा है...`);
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
            setCallPhase('error');
            setErrorMessage(reason || `कॉल डिस्कनेक्ट हो गई (कोड: ${code})`);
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
                  voiceManagerRef.current?.enqueuePlaybackChunk(part.inlineData.data, 24000);
                  aiSpeakingRef.current = true;
                  setIsAiSpeaking(true);
                  if (aiSpeakingTimerRef.current) clearTimeout(aiSpeakingTimerRef.current);
                  aiSpeakingTimerRef.current = setTimeout(() => {
                    if (!voiceManagerRef.current?.isPlaybackActive()) {
                      aiSpeakingRef.current = false;
                      setIsAiSpeaking(false);
                    }
                  }, 520);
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
          setStatusMessage(`${fallbackModelRef.current} बैकअप पर स्विच हो रहा है...`);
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
          setStatusMessage(`${fallbackModelRef.current} बैकअप से जुड़ रहा है...`);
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
          setCallPhase('error');
          setErrorMessage(ev.reason || `कॉल डिस्कनेक्ट हो गई (कोड: ${ev.code})`);
        }
      };
    },
    [appendOrMergeTranscript, customGeminiKey, ensureAudioPipeline, executeBrowserPhoneQuickAction]
  );

  const speakHybridReply = useCallback(async (textToSpeak: string, voiceId: GeminiLiveVoice, epoch?: number) => {
    const cleanSpeech = sanitizeTextForSpokenTts(textToSpeak).slice(0, 750);
    if (!cleanSpeech) return;
    if (typeof epoch === 'number' && epoch !== hybridTtsEpochRef.current) return;
    if (intentionalCloseRef.current) return;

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
  }, [customGeminiKey]);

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
    setStatusMessage(`🧠 ${brand.shortName} सोच रहे हैं...`);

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
        setStatusMessage(`${brand.liveName} सक्रिय • ${providerLabel}`);
      }
      if (speechBuffer.trim()) {
        enqueueSentence(speechBuffer);
      }
      await sentenceQueueChain;
    } catch (err: any) {
      if (err?.name !== 'AbortError' && turnEpoch === hybridTtsEpochRef.current && !intentionalCloseRef.current) {
        appendOrMergeTranscript('system', err?.message || 'संपर्क में समस्या आई, कृपया पुनः बोलें।', false);
        setStatusMessage(`${brand.liveName} सक्रिय • आवाज़: ${selectedVoiceRef.current}`);
      }
    } finally {
      if (turnEpoch === hybridTtsEpochRef.current) {
        isHybridTurnBusyRef.current = false;
        setIsHybridThinking(false);
        if (hybridAbortRef.current === abortCtrl) {
          hybridAbortRef.current = null;
        }
        if (!intentionalCloseRef.current && !isMutedRef.current) {
          setStatusMessage(`${brand.liveName} • सुन रहे हैं...`);
        }
      }
    }
  }, [brand.fullName, brand.liveName, brand.shortName, appendOrMergeTranscript, customGeminiKey, executeBrowserPhoneQuickAction, executeLiveDeviceBridgeCommand, interruptHybridPlayback, preferredLanguage, speakHybridReply]);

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

        // Instant barge-in: if user starts talking while AI is speaking, pause TTS and listen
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
      setStatusMessage(`${brand.liveName} (Hybrid Voice + Vision) सक्रिय • आवाज़: ${voiceToUse}`);
      setSessionEpoch((e) => e + 1);
      try {
        await ensureAudioPipeline();
      } catch {
        // Mic text/speech fallback remains ready
      }
      startHybridSpeechRecognition();
    },
    [brand.liveName, ensureAudioPipeline, startHybridSpeechRecognition]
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
    setTranscript([]);
    setCallPhase('initializing');
    setStatusMessage(`${brand.liveName} तैयार हो रहा है...`);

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
        }),
      });

      const data: LiveInitResponse = await res.json();
      if (!res.ok || data.status === 'error') {
        const errMsg =
          typeof data.error === 'string'
            ? data.error
            : data.error?.message || `${brand.liveName} इनिशियलाइज़ करने में विफल रहा।`;
        throw new Error(errMsg);
      }

      wsPathRef.current = data.wsPath || '/live-ws';
      primaryModelRef.current = data.primaryModel || PRIMARY_LIVE_MODEL;
      fallbackModelRef.current = data.fallbackModel || FALLBACK_LIVE_MODEL;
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
      setCallPhase('error');
      setErrorMessage(err?.message || 'कनेक्शन शुरू करने में त्रुटि हुई।');
    }
  }, [appName, connectLiveWebSocket, customGeminiKey, getOrCreateVoiceManager, preferredLanguage, preferredVoice, sessionId, startHybridVoiceLiveMode]);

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
          targetEnergy = Math.max(0.09, Math.min(1, Math.max(micEnergy, sampleVal * 2.2)));
        } else {
          targetEnergy = 0.06 + Math.abs(Math.sin(phase * 1.1 + i * 0.35)) * 0.08;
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
      phase += isAiActive ? 0.13 : 0.065;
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
      const label = result.streamType === 'screen' ? '🖥️ स्क्रीन विश्लेषण' : '📷 कैमरा विश्लेषण';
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
      liveVisionRef.current?.stopVision();
      return;
    }
    setErrorMessage(null);
    await liveVisionRef.current?.startCamera();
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
      setStatusMessage(`${brand.liveName} सक्रिय है • आवाज़: ${normalized}`);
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
          text: `नमस्ते दोस्त! मैं ${brand.shortName} हूँ, और आप मेरी ${voiceId} आवाज़ सुन रहे हैं।`,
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
      setErrorMessage('कनेक्शन तैयार होने के बाद संदेश भेजें।');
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

  if (!isOpen) return null;

  const modelLabel =
    activeModel === 'gemini-3.8-live'
      ? 'Gemini 3.8 Live'
      : activeModel === 'gemini-3.8-live-extended-thinking'
      ? 'Gemini 3.8 Live Extended Thinking'
      : activeModel;

  const orbStateLabel =
    callPhase === 'initializing' || callPhase === 'connecting'
      ? 'कनेक्ट हो रहे हैं...'
      : callPhase === 'reconnecting'
      ? 'री-कनेक्ट हो रहे हैं...'
      : callPhase === 'error'
      ? 'कनेक्शन रुका हुआ है'
      : isAiSpeaking
      ? `Speaking · ${brand.shortName} बोल रहे हैं...`
      : isHybridThinking
      ? 'Thinking · सोच रहे हैं...'
      : isMuted
      ? 'Paused · माइक म्यूट है'
      : 'Listening · सुन रहे हैं...';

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
    const docPip = typeof window !== 'undefined' ? (window as any).documentPictureInPicture : undefined;
    if (docPip && typeof docPip.requestWindow === 'function') {
      try {
        const pipWin: Window = await docPip.requestWindow({ width: 360, height: 220 });
        // Copy stylesheets cleanly so Tailwind classes work inside Document PiP window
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
  }, [appName]);

  const latestTranscriptLine =
    transcript.length > 0 ? transcript[transcript.length - 1].text : statusMessage;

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
            title="पूर्ण स्क्रीन खोलें"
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
            className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
              isMuted
                ? 'bg-rose-950/80 border-rose-500/60 text-rose-300'
                : 'bg-[#171A23] border-[#282C3A] text-slate-200 hover:text-white'
            }`}
            title={isMuted ? 'माइक अनम्यूट करें' : 'माइक म्यूट करें'}
          >
            {isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={handleEndCall}
            className="h-8 px-3 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            title="कॉल समाप्त करें"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>समाप्त</span>
          </button>
        </div>
      </div>
    </div>
  );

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
            ? 'fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-xl p-2.5 sm:p-4 animate-fadeIn'
            : 'hidden'
        }
      >
        <div
          data-testid="mitra-live-modal"
          className="relative w-full max-w-4xl max-h-[95vh] flex flex-col rounded-[28px] bg-gradient-to-b from-[#070910] via-[#0c101b] to-[#06080f] border border-white/12 shadow-[0_24px_80px_rgba(0,0,0,0.8)] overflow-hidden text-slate-100 transition-all duration-300"
        >
          {/* Reactive Ambient Studio Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[480px] h-[240px] rounded-full blur-3xl transition-opacity duration-500"
            style={{
              background: isAiSpeaking
                ? `radial-gradient(circle, ${styles.robotEye}30 0%, ${styles.robotPrimary}18 45%, transparent 75%)`
                : `radial-gradient(circle, ${styles.robotPrimary}22 0%, ${styles.robotSecondary}10 50%, transparent 75%)`,
              opacity: callPhase === 'connected' ? (isAiSpeaking ? 0.95 : 0.6) : 0.35,
            }}
          />
          {/* Top Header */}
          <header className="px-4 sm:px-5 pt-4 pb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Radio className={`w-4 h-4 sm:w-5 sm:h-5 ${styles.accentText} shrink-0`} />
              <h2 className="font-display font-bold text-base sm:text-lg text-slate-100 whitespace-nowrap truncate">
                {brand.liveName}
              </h2>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-full border text-[11px] font-semibold whitespace-nowrap ${styles.headerBadge}`}
              >
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>{modelLabel}</span>
              </span>

              <button
                type="button"
                data-testid="mitra-mini-pip-btn"
                onClick={() => void handleEnterMiniPip()}
                className="h-8 px-2.5 rounded-full bg-[#151822] border border-[#282C3A] text-cyan-300 hover:bg-[#1E2230] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                title="Mini PiP मोड में छोटा करें (कॉल चालू रहेगी)"
              >
                <PictureInPicture2 className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xs:inline">Mini PiP</span>
              </button>

              {memoriesCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowMemoriesDrawer((v) => !v)}
                  className="w-8 h-8 rounded-full bg-[#151822] border border-[#282C3A] text-emerald-300 hover:bg-[#1E2230] flex items-center justify-center transition-colors cursor-pointer"
                  title={`Chroma Vector मेमोरी (${memoriesCount})`}
                >
                  <Brain className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={handleEndCall}
                className="w-8 h-8 rounded-full bg-[#151822] border border-[#282C3A] text-slate-300 hover:text-white hover:bg-[#1E2230] flex items-center justify-center transition-colors cursor-pointer"
                title="बंद करें"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 pb-4 space-y-3.5 custom-scrollbar min-h-0">
          {/* WebSocket Status Strip */}
          <div className="rounded-xl bg-[#11131A] border border-[#262A38] px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {callPhase === 'error' ? (
                <WifiOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : (
                <Wifi
                  className={`w-3.5 h-3.5 shrink-0 ${
                    callPhase === 'connected' ? 'text-emerald-400' : styles.accentText
                  }`}
                />
              )}
              <span className="text-slate-200 font-medium truncate">{statusMessage}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums text-slate-400">
              {resumptionActive && (
                <span title="32k Compression + Auto-Resume Active" className="text-emerald-400 inline-flex items-center">
                  <InfinityIcon className="w-3.5 h-3.5" />
                </span>
              )}
              {(callPhase === 'connected' || callPhase === 'reconnecting') && (
                <span>{formatTimer(elapsedSec)}</span>
              )}
            </div>
          </div>

          {/* Optional Chroma Vector Recalled Memories Drawer */}
          {showMemoriesDrawer && (
            <div className="rounded-2xl bg-[#11131A] border border-[#262A38] p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between text-emerald-300 font-semibold">
                <span className="flex items-center gap-1.5">
                  <Brain className="w-3.5 h-3.5" />
                  Chroma Vector मेमोरी ({memoriesCount})
                </span>
                <button
                  type="button"
                  onClick={() => setShowMemoriesDrawer(false)}
                  className="text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  छुपाएं
                </button>
              </div>
              {recalledMemories.slice(0, 4).map((mem, idx) => (
                <div key={idx} className="truncate text-slate-300 bg-[#0B0C11] px-2.5 py-1.5 rounded-lg border border-[#222634]">
                  {mem}
                </div>
              ))}
            </div>
          )}

          {/* Error Alert Bar */}
          {errorMessage && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-rose-950/75 border border-rose-500/45 text-xs text-rose-200">
              <span className="truncate">{errorMessage}</span>
              <button
                type="button"
                onClick={startLiveSession}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                पुनः जुड़ें
              </button>
            </div>
          )}

          {/* Central Full-Stage Theater Viewport / Hero Voice Orb */}
          {/* Central Full-Stage Theater Viewport / Hero Voice Stage */}
          <div className="relative flex flex-col items-center justify-center py-1 w-full">
            {visionSource === 'none' && !hasVisionError && (
              <div
                data-testid="theater-studio-stage"
                className="relative w-full max-w-4xl aspect-[16/10] sm:aspect-video rounded-3xl bg-gradient-to-b from-[#090d18] via-[#070912] to-[#04060a] border border-white/10 shadow-[0_20px_60px_rgba(0,0,0,0.7)] flex flex-col items-center justify-center p-4 sm:p-6 text-center overflow-hidden"
              >
                {/* Stage background subtle grid texture */}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 opacity-[0.06] pointer-events-none bg-[radial-gradient(#ffffff_1px,transparent_1px)] [background-size:24px_24px]"
                />

                {/* Top stage pill */}
                <div className="absolute top-3 left-3 sm:top-4 sm:left-4 z-10 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-[10px] sm:text-xs font-semibold text-slate-300 backdrop-blur-md">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Mitra Live Studio • Voice & Vision</span>
                </div>

                {/* Ambient radial glow orb */}
                <div
                  className={`relative w-32 h-32 sm:w-40 sm:h-40 rounded-full bg-gradient-to-b ${styles.orbGradient} bg-[#13151F] border ${styles.orbBorder} ${styles.orbOuterGlow} flex items-center justify-center transition-transform duration-200 z-10`}
                  style={{
                    transform: isAiSpeaking
                      ? 'scale(1.05)'
                      : `scale(${1 + Math.min(0.06, micLevel * 0.16)})`,
                  }}
                >
                  {callPhase === 'initializing' || callPhase === 'connecting' ? (
                    <Loader2 className={`w-12 h-12 animate-spin ${styles.accentText}`} />
                  ) : (
                    /* Custom Glowing Robot Mascot SVG dynamically themed */
                    <svg
                      viewBox="0 0 120 120"
                      className="w-22 h-22 sm:w-28 sm:h-28 drop-shadow-md"
                      aria-label={`${appName || 'AI'} Avatar`}
                    >
                      <defs>
                        <linearGradient id={`mitraBotGrad-${themeAccent}`} x1="0%" y1="0%" x2="100%" y2="100%">
                          <stop offset="0%" stopColor={styles.robotPrimary} />
                          <stop offset="100%" stopColor={styles.robotSecondary} />
                        </linearGradient>
                      </defs>
                      {/* Antenna */}
                      <rect x="57" y="13" width="6" height="12" rx="3" fill={`url(#mitraBotGrad-${themeAccent})`} />
                      <circle cx="60" cy="11" r="6" fill={styles.robotEye} />
                      {/* Headphones / Ears */}
                      <rect x="14" y="44" width="11" height="24" rx="5.5" fill={`url(#mitraBotGrad-${themeAccent})`} />
                      <rect x="95" y="44" width="11" height="24" rx="5.5" fill={`url(#mitraBotGrad-${themeAccent})`} />
                      {/* Head Outer Frame */}
                      <rect x="24" y="25" width="72" height="58" rx="20" fill={`url(#mitraBotGrad-${themeAccent})`} />
                      {/* Visor Face */}
                      <rect x="33" y="34" width="54" height="40" rx="14" fill="#11131B" />
                      {/* Glowing Eyes */}
                      <circle cx="48" cy="50" r="6" fill={styles.robotEye} />
                      <circle cx="72" cy="50" r="6" fill={styles.robotEye} />
                      {/* Friendly Smile */}
                      <path
                        d="M 49 62 Q 60 69 71 62"
                        fill="none"
                        stroke="#E2E8F0"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                      />
                      {/* Shoulders / Base */}
                      <path
                        d="M 28 106 C 31 92 43 87 60 87 C 77 87 89 92 92 106 Z"
                        fill={`url(#mitraBotGrad-${themeAccent})`}
                      />
                    </svg>
                  )}
                </div>

                {/* Status Capsule overlapping bottom of orb */}
                <div
                  className={`-mt-3 z-20 px-4 py-1 rounded-full border text-[11px] sm:text-xs font-semibold tracking-wide shadow-md ${styles.statusPill}`}
                >
                  {orbStateLabel}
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

              {/* Compact Docked Floating Corner Voice Orb Pill while Camera / Screen Share is active */}
              {visionSource !== 'none' && (
                <div
                  data-testid="docked-voice-orb-pill"
                  className="mt-2 sm:mt-0 sm:absolute sm:bottom-14 sm:right-3 z-30 inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full backdrop-blur-xl bg-black/75 border border-white/15 shadow-2xl pointer-events-none self-end"
                >
                  <div
                    className={`w-7 h-7 rounded-full bg-gradient-to-b ${styles.orbGradient} border ${styles.orbBorder} flex items-center justify-center shrink-0 transition-transform duration-150`}
                    style={{
                      transform: isAiSpeaking
                        ? 'scale(1.1)'
                        : `scale(${1 + Math.min(0.12, micLevel * 0.35)})`,
                    }}
                  >
                    <Radio className={`w-3.5 h-3.5 ${styles.accentText}`} />
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-semibold text-white whitespace-nowrap">
                      {orbStateLabel}
                    </span>
                    <span className="text-[10px] font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {selectedVoice}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Clean Live Tool Activity & Web Search Sources Bar near bottom of stage */}
            {(activeToolActivity || liveToolSources.length > 0) && (
              <div
                data-testid="live-tool-activity-bar"
                className="w-full max-w-4xl mx-auto rounded-2xl backdrop-blur-xl bg-white/5 border border-white/10 px-3.5 py-2.5 flex flex-col gap-2 text-xs shadow-xl"
              >
                {activeToolActivity && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {activeToolActivity.status === 'running' ? (
                        <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" />
                      ) : (
                        <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                      <span className="font-semibold text-slate-200 truncate">
                        {activeToolActivity.name === 'web_search'
                          ? activeToolActivity.status === 'running'
                            ? 'लाइव वेब खोज चल रही है'
                            : 'लाइव वेब स्रोत प्राप्त हुए'
                          : activeToolActivity.name}
                        {activeToolActivity.query ? ` · "${activeToolActivity.query}"` : ''}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-cyan-300 hover:text-cyan-200 max-w-[240px] transition-colors"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{src.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Voice Selector Row + Expandable All 30 Gemini Live HD Voices Drawer */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] sm:text-xs text-slate-400 font-medium leading-tight shrink-0">
                आवाज़
                <span className="block sm:inline sm:ml-1 text-[10px] text-slate-500">(Voice):</span>
              </span>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 flex-1 justify-end">
                {(QUICK_VOICE_IDS.includes(selectedVoice)
                  ? QUICK_VOICE_IDS
                  : [selectedVoice, ...QUICK_VOICE_IDS.slice(0, 6)]
                ).map((voiceId) => {
                  const isSelected = selectedVoice === voiceId;
                  return (
                    <button
                      key={voiceId}
                      type="button"
                      onClick={() => handleVoiceChange(voiceId)}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                        isSelected
                          ? styles.voiceActive
                          : 'bg-[#141720] border-[#262A38] text-slate-300 hover:text-white hover:border-slate-500'
                      }`}
                    >
                      {voiceId}
                    </button>
                  );
                })}
                <button
                  type="button"
                  data-testid="toggle-all-voices-btn"
                  onClick={() => setShowAllVoices((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold whitespace-nowrap inline-flex items-center gap-1 transition-all cursor-pointer shrink-0 ${
                    showAllVoices
                      ? styles.activeControl
                      : 'bg-[#141720] border-[#262A38] text-cyan-300 hover:border-cyan-400/60'
                  }`}
                >
                  <span>सभी {MITRA_VOICE_PROFILES.length}</span>
                  {showAllVoices ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {showAllVoices && (
              <div
                data-testid="all-voices-drawer"
                className="rounded-2xl bg-[#11131A] border border-[#262A38] p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold text-slate-200">
                    Gemini Live HD आवाज़ें ({MITRA_VOICE_PROFILES.length} Real Voices)
                  </span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { key: 'all', label: `सभी (${MITRA_VOICE_PROFILES.length})` },
                        {
                          key: 'female',
                          label: `महिला (${MITRA_VOICE_PROFILES.filter((v) => v.gender === 'female').length})`,
                        },
                        {
                          key: 'male',
                          label: `पुरुष (${MITRA_VOICE_PROFILES.filter((v) => v.gender === 'male').length})`,
                        },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setVoiceGenderFilter(tab.key)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer transition-colors ${
                          voiceGenderFilter === tab.key
                            ? styles.voiceActive
                            : 'bg-[#171A24] border-[#262A38] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto custom-scrollbar pr-0.5">
                  {MITRA_VOICE_PROFILES.filter(
                    (vp) => voiceGenderFilter === 'all' || vp.gender === voiceGenderFilter
                  ).map((vp) => {
                    const vId = vp.id as GeminiLiveVoice;
                    const isSelected = selectedVoice === vId;
                    const isPreviewing = previewingVoice === vId;
                    return (
                      <div
                        key={vp.id}
                        onClick={() => handleVoiceChange(vId)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleVoiceChange(vId);
                          }
                        }}
                        className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? `${styles.activeControl} shadow-sm`
                            : 'bg-[#151822] border-[#242836] hover:border-slate-500/70'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-100 truncate">
                              {vp.id}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/30 text-slate-300 border border-white/10 shrink-0">
                              {vp.tone}
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-400 truncate mt-0.5">
                            {vp.description}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => void handlePreviewVoice(vId, e)}
                          className={`p-1.5 rounded-lg border text-[10px] shrink-0 cursor-pointer transition-colors ${
                            isPreviewing
                              ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                              : 'bg-[#0D0F16] border-[#2A2F40] text-slate-300 hover:text-white'
                          }`}
                          title={`${vp.id} आवाज़ सुनें`}
                        >
                          {isPreviewing ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Real-time PCM Audio Pipeline Card */}
          <div className="rounded-2xl bg-[#11131A] border border-[#262A38] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-300 font-medium">
                <Zap className={`w-3.5 h-3.5 ${styles.accentText} shrink-0`} />
                <span>Real-time PCM Audio Pipeline</span>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 font-semibold text-[11px] whitespace-nowrap ${
                  callPhase !== 'connected'
                    ? 'text-amber-300'
                    : isAiSpeaking
                      ? 'text-cyan-300'
                      : isMuted
                        ? 'text-rose-300'
                        : micStreamState === 'capturing'
                          ? 'text-emerald-400'
                          : micStreamState === 'error'
                            ? 'text-rose-400'
                            : 'text-emerald-400'
                }`}
              >
                {callPhase === 'connected' && micStreamState === 'capturing' && !isMuted && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                )}
                <span>
                  {callPhase !== 'connected'
                    ? 'Connecting...'
                    : isAiSpeaking
                      ? 'AI Speaking • 24kHz'
                      : isMuted
                        ? 'Mic Muted'
                        : micStreamState === 'capturing'
                          ? 'Mic Active • 16kHz PCM'
                          : micStreamState === 'error'
                            ? 'Mic Unavailable'
                            : 'Live Stream Active'}
                </span>
              </span>
            </div>

            <div className="rounded-xl bg-[#07080C] border border-[#1E222E] overflow-hidden">
              <canvas
                ref={waveformCanvasRef}
                width={460}
                height={72}
                className="w-full h-[72px] block"
              />
            </div>
          </div>

          {/* Acoustic Intelligence & Source Separation HUD */}
          <div className="rounded-2xl bg-[#11131A] border border-[#262A38] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                <span className="text-xs font-bold text-amber-300 truncate">
                  Acoustic Intelligence & Source Separation
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleToggleAcousticMode}
                  className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors cursor-pointer ${
                    acousticMode === 'high-fidelity'
                      ? 'bg-amber-500/20 border-amber-400/60 text-amber-300'
                      : 'bg-[#151822] border-[#242836] text-slate-400 hover:text-white'
                  }`}
                  title="Acoustic Fidelity Mode: High-Fidelity keeps music and ambient speech audible without browser gating"
                >
                  {acousticMode === 'high-fidelity' ? '🎵 हाई-फिडेलिटी (म्यूजिक ऑन)' : '🎙️ वॉयस फ़ोकस'}
                </button>
                <button
                  type="button"
                  onClick={handleAcousticAnalysisRequest}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 hover:bg-amber-500/30 text-[10px] font-semibold transition-colors cursor-pointer active:scale-95"
                  title={`${brand.shortName} से बैकग्राउंड आवाज़ और संगीत पहचानने को कहें`}
                >
                  🔍 बैकग्राउंड विश्लेषण
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-[10px]">
              <div
                className={`p-2 rounded-xl border text-center transition-all ${
                  acousticFeatures.isSpeechDetected
                    ? 'bg-emerald-950/40 border-emerald-500/60 shadow-sm shadow-emerald-500/20'
                    : 'bg-[#08090C] border-[#1E222E]'
                }`}
              >
                <div className="flex items-center justify-center gap-1 text-emerald-400 font-bold mb-0.5">
                  {acousticFeatures.isSpeechDetected && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  )}
                  <span>🎤 मुख्य आवाज़</span>
                </div>
                <div className="text-slate-400">Foreground Voice</div>
              </div>

              <div
                className={`p-2 rounded-xl border text-center transition-all ${
                  acousticFeatures.isMusicDetected
                    ? 'bg-amber-950/50 border-amber-500/70 shadow-sm shadow-amber-500/25'
                    : 'bg-[#08090C] border-[#1E222E]'
                }`}
              >
                <div className="flex items-center justify-center gap-1 text-amber-400 font-bold mb-0.5">
                  {acousticFeatures.isMusicDetected && (
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                  )}
                  <span>🎵 बैकग्राउंड संगीत</span>
                </div>
                <div className="text-slate-400">Music Separation</div>
              </div>

              <div
                className={`p-2 rounded-xl border text-center transition-all ${
                  acousticFeatures.isAmbientDetected
                    ? 'bg-cyan-950/40 border-cyan-500/60 shadow-sm shadow-cyan-500/20'
                    : 'bg-[#08090C] border-[#1E222E]'
                }`}
              >
                <div className="flex items-center justify-center gap-1 text-cyan-400 font-bold mb-0.5">
                  {acousticFeatures.isAmbientDetected && (
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                  )}
                  <span>🗣️ अन्य बातचीत</span>
                </div>
                <div className="text-slate-400">Ambient Speech</div>
              </div>
            </div>
          </div>

          {/* Live Transcript / Listening Box */}
          <div className="rounded-2xl bg-[#11131A] border border-[#262A38] px-4 py-3.5 min-h-[84px] max-h-44 overflow-y-auto custom-scrollbar flex flex-col justify-start">
            {transcript.length === 0 ? (
              <p className="text-xs sm:text-sm text-slate-400 italic text-center my-auto">
                सामान्य रूप से बोलें या टाइप करें, {brand.shortName} आपकी बात सुन रहा है...
              </p>
            ) : (
              <div className="space-y-2.5 w-full">
                {transcript.map((item) => (
                  <div key={item.id} className="text-xs sm:text-[13px] leading-relaxed [word-spacing:0.06em] tracking-[0.01em] whitespace-pre-wrap break-words">
                    <span className={`font-semibold mr-1.5 ${item.role === 'user' ? 'text-cyan-400' : item.role === 'system' ? 'text-amber-400' : styles.accentText}`}>
                      {item.role === 'user' ? 'आप:' : item.role === 'system' ? 'सिस्टम:' : `${brand.shortName}:`}
                    </span>
                    <span className="text-slate-100">{item.text}</span>
                  </div>
                ))}
                <div ref={transcriptEndRef} />
              </div>
            )}
          </div>

          {/* Text Input + Send Row */}
          <form onSubmit={handleSendTextMidCall} className="flex items-center gap-2">
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={`या यहाँ बोलकर / टाइप करके ${brand.shortName} से बात करें...`}
              className="flex-1 min-w-0 rounded-full bg-[#11131A] border border-[#262A38] focus:border-slate-500 px-4 py-2.5 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!textInput.trim() || callPhase !== 'connected'}
              className={`px-4 py-2.5 rounded-full text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-all disabled:opacity-45 cursor-pointer shrink-0 ${styles.sendButton}`}
            >
              <Send className="w-3.5 h-3.5 hidden sm:inline" />
              <span>भेजें</span>
            </button>
          </form>

          {/* Bottom Hardware Controls & End Call Floating Frosted-Glass Dock */}
          <div className="backdrop-blur-xl bg-white/5 border border-white/10 rounded-2xl shadow-2xl px-3 py-2.5 flex flex-wrap items-center justify-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={handleToggleCamera}
              aria-label={visionSource === 'camera' ? 'कैमरा बंद करें' : 'कैमरा (Camera)'}
              className={`h-11 px-3.5 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                visionSource === 'camera'
                  ? 'bg-cyan-600 border-cyan-400 text-white shadow-lg shadow-cyan-600/30'
                  : 'bg-white/5 border-white/10 text-slate-200 hover:text-white hover:bg-white/10'
              }`}
              title={visionSource === 'camera' ? 'कैमरा बंद करें (Stop Camera)' : 'कैमरा चालू करें (Start Camera)'}
            >
              <Video className={`w-4 h-4 shrink-0 ${visionSource === 'camera' ? 'text-white' : 'text-cyan-400'}`} />
              <span>कैमरा (Camera)</span>
            </button>

            <button
              type="button"
              onClick={handleToggleScreenShare}
              aria-label={visionSource === 'screen' ? 'स्क्रीन शेयर बंद करें' : 'स्क्रीन शेयर (Screen Share)'}
              className={`h-11 px-3.5 rounded-xl border flex items-center justify-center gap-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                visionSource === 'screen'
                  ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg shadow-indigo-600/30'
                  : 'bg-white/5 border-white/10 text-slate-200 hover:text-white hover:bg-white/10'
              }`}
              title={visionSource === 'screen' ? 'स्क्रीन शेयर बंद करें (Stop Sharing)' : 'स्क्रीन शेयर करें (Share Screen)'}
            >
              <Monitor className={`w-4 h-4 shrink-0 ${visionSource === 'screen' ? 'text-white' : 'text-indigo-400'}`} />
              <span>स्क्रीन शेयर (Screen Share)</span>
            </button>

            <button
              type="button"
              onClick={handleToggleMute}
              className={`w-11 h-11 rounded-xl border flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                isMuted
                  ? 'bg-rose-950/80 border-rose-500/60 text-rose-300'
                  : 'bg-white/5 border-white/10 text-slate-200 hover:text-white hover:bg-white/10'
              }`}
              title={isMuted ? 'माइक अनम्यूट करें' : 'माइक म्यूट करें'}
            >
              {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleEndCall}
              disabled={isSavingMemory}
              className="h-11 px-5 rounded-full bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-lg shadow-rose-600/30 transition-all active:scale-95 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {isSavingMemory ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Square className="w-3.5 h-3.5 fill-current" />
              )}
              <span>{isSavingMemory ? 'सहेज रहे हैं...' : 'समाप्त करें'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
    </>
  );
};
