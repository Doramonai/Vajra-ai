import React, { useState, useEffect, useRef } from 'react';
import { AVAILABLE_MODELS, SPECIALIZED_SYSTEM_MODELS } from '../lib/models';
import {
  resolveSelectableModelStatus,
  summarizeSelectorStatuses,
  type ModelSelectorStatusContext,
} from '../lib/modelSelectorStatus';
import { AppSettings, ThemeAccent, PersonaMode, MITRA_VOICE_PROFILES, SARVAM_VOICE_PROFILES, ALL_TTS_VOICE_PROFILES, isSarvamTtsVoiceId, ChatSession } from '../types';
import { getPreferredTtsVoice, normalizeSelectableTtsVoice, setPreferredVoice, stopSpeech } from '../utils/voiceEngine';
import { PWAInstallButton } from './PWAInstallButton';
import { LanguageSettingsPage } from './LanguageSettingsPage';
import { getLanguageDisplayLabel } from '../data/languages';
import { toSafeIsoHeader, authenticatedFetch, classifyClientApiFailure, getFirebaseAuthHeaders } from '../lib/firebase';
import { useAppAuth } from '../context/AuthContext';
import { downloadFromApi, triggerBlobDownload } from '../utils/fileDownload';
import { encryptVaultPayload, decryptVaultPayload } from '../utils/encryptedVault';
import { BRAND_IDENTITIES, resolveActiveBrandIdentity } from '../lib/brandIdentity';
import {
  ArrowLeft,
  Key,
  Cpu,
  Palette,
  Volume2,
  Trash2,
  Sparkles,
  Activity,
  Eye,
  EyeOff,
  Globe,
  Save,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Database,
  Download,
  Check,
  Loader2,
  Mic,
  Languages,
  ChevronRight,
  AlertTriangle,
  LogIn,
  Lock,
  Upload,
} from 'lucide-react';
import { BatteryStatusWidget } from './AndroidAutomationBridge';
import { PhoneNotificationDeviceControl } from './PhoneNotificationDeviceControl';
import { GestureOnboardingModal } from './GestureOnboardingModal';

import {
  apiUrl,
  clearRuntimeApiBaseUrl,
  diagnoseApiBaseConfig,
  getApiBaseUrl,
  getBuiltInApiBaseUrl,
  setRuntimeApiBaseUrl,
  testBackendApiConnection,
  type BackendConnectionProbeResult,
} from '../lib/apiBase';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  onBack: () => void;
  onClearHistory: () => void;
  sessions?: ChatSession[];
  onImportVaultSessions?: (sessions: ChatSession[], writingStyleCard?: string) => void;
}

type ProviderPingStatus =
  | 'idle'
  | 'loading'
  | 'valid'
  | 'invalid'
  | 'not_configured'
  | 'auth_required'
  | 'quota_exceeded'
  | 'connection_failed'
  | 'server_error';

interface ProviderPingResult {
  status: ProviderPingStatus;
  message: string;
  latency?: number;
  errorCategory?: string;
}

const INITIAL_PING_STATE: ProviderPingResult = { status: 'idle', message: '' };

function mapFailureToPingResult(httpStatus: number | undefined, payload: any, rawErr?: unknown): ProviderPingResult {
  const classified = classifyClientApiFailure(httpStatus, payload, rawErr);
  const latency = typeof payload?.latencyMs === 'number' ? payload.latencyMs : undefined;

  if (classified.isFirebaseAuthError) {
    return {
      status: 'auth_required',
      message: 'Authentication Required — Refresh your Firebase session above to test this provider.',
      latency,
      errorCategory: 'FIREBASE_AUTH_ERROR',
    };
  }
  if (classified.category === 'MISSING_PROVIDER_API_KEY') {
    return {
      status: 'not_configured',
      message: classified.message || 'Not Configured — Enter an API key above to enable testing.',
      latency,
      errorCategory: classified.category,
    };
  }
  if (classified.category === 'INVALID_PROVIDER_API_KEY' || classified.category === 'EXPIRED_PROVIDER_API_KEY') {
    return {
      status: 'invalid',
      message: classified.message || 'Invalid or expired provider API key.',
      latency,
      errorCategory: classified.category,
    };
  }
  if (classified.category === 'PROVIDER_QUOTA_EXCEEDED') {
    return {
      status: 'quota_exceeded',
      message: classified.message || 'Provider quota exceeded.',
      latency,
      errorCategory: classified.category,
    };
  }
  if (classified.category === 'NETWORK_CONNECTION_ERROR') {
    return {
      status: 'connection_failed',
      message: classified.message || 'Connection failed.',
      latency,
      errorCategory: classified.category,
    };
  }
  return {
    status: 'server_error',
    message: classified.message || 'Provider server error.',
    latency,
    errorCategory: classified.category,
  };
}

function getProviderBadgeMeta(
  configured: boolean,
  sourceLabel: string | undefined,
  pingResult: ProviderPingResult,
  optional: boolean
): { label: string; className: string } {
  switch (pingResult.status) {
    case 'valid':
      return {
        label: typeof pingResult.latency === 'number' ? `Valid · ${pingResult.latency}ms` : 'Valid',
        className: 'bg-emerald-950/60 text-emerald-300 border-emerald-500/40',
      };
    case 'invalid':
      return {
        label: 'Invalid API Key',
        className: 'bg-rose-950/60 text-rose-300 border-rose-500/40',
      };
    case 'quota_exceeded':
      return {
        label: 'Quota Exceeded',
        className: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
      };
    case 'connection_failed':
      return {
        label: 'Connection Failed',
        className: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
      };
    case 'server_error':
      return {
        label: 'Provider Error',
        className: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
      };
    case 'auth_required':
      return {
        label: 'Authentication Required',
        className: 'bg-amber-950/60 text-amber-200 border-amber-500/40',
      };
    case 'not_configured':
      return {
        label: optional ? 'Not Configured · Optional' : 'Not Configured',
        className: 'bg-slate-900 text-slate-300 border-slate-700',
      };
    default:
      if (configured) {
        return {
          label: sourceLabel ? `Configured · ${sourceLabel}` : 'Configured',
          className: 'bg-emerald-950/60 text-emerald-300 border-emerald-500/30',
        };
      }
      return {
        label: optional ? 'Not Configured · Optional' : 'Not Configured',
        className: 'bg-slate-900 text-slate-300 border-slate-700',
      };
  }
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onBack,
  onClearHistory,
  sessions = [],
  onImportVaultSessions,
}) => {
  const { user, firebaseAuthIssue, refreshAuthSession, clearAuthIssue, signOut } = useAppAuth();
  const isFirebaseSignedIn = Boolean(user && user.provider !== 'guest');
  const [isRefreshingSession, setIsRefreshingSession] = useState(false);

  // Key inputs & visibility
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [keySaveMessage, setKeySaveMessage] = useState<string | null>(null);

  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [groqKeySaveMessage, setGroqKeySaveMessage] = useState<string | null>(null);

  const [nvidiaKeyInput, setNvidiaKeyInput] = useState('');
  const [showNvidiaKey, setShowNvidiaKey] = useState(false);
  const [nvidiaKeySaveMessage, setNvidiaKeySaveMessage] = useState<string | null>(null);

  const [openrouterKeyInput, setOpenrouterKeyInput] = useState('');
  const [showOpenrouterKey, setShowOpenrouterKey] = useState(false);
  const [openrouterKeySaveMessage, setOpenrouterKeySaveMessage] = useState<string | null>(null);
  const [openrouterPingResult, setOpenrouterPingResult] = useState<ProviderPingResult>(INITIAL_PING_STATE);
  const hasConfiguredCustomOpenrouterKey = !!(settings.openrouterApiKey && settings.openrouterApiKey.trim().length > 0);
  const showOpenrouterKeyTimerRef = useRef<any>(null);

  const [cfAccountIdInput, setCfAccountIdInput] = useState('');
  const [cfApiTokenInput, setCfApiTokenInput] = useState('');
  const [showCfToken, setShowCfToken] = useState(false);
  const [cfSaveMessage, setCfSaveMessage] = useState<string | null>(null);

  const [sarvamKeyInput, setSarvamKeyInput] = useState('');
  const [showSarvamKey, setShowSarvamKey] = useState(false);
  const [sarvamKeySaveMessage, setSarvamKeySaveMessage] = useState<string | null>(null);
  const [sarvamPingResult, setSarvamPingResult] = useState<ProviderPingResult>(INITIAL_PING_STATE);
  const hasConfiguredCustomSarvamKey = !!(settings.sarvamApiKey && settings.sarvamApiKey.trim().length > 0);
  const showSarvamKeyTimerRef = useRef<any>(null);

  // Phone Notification & Device Controller Modal State
  const [showPhoneControls, setShowPhoneControls] = useState(false);
  const [showGestureGuide, setShowGestureGuide] = useState(false);
  const [showLanguagePage, setShowLanguagePage] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [vaultPassword, setVaultPassword] = useState('');
  const [vaultStatus, setVaultStatus] = useState<{ text: string; isError?: boolean } | null>(null);
  const [isVaultBusy, setIsVaultBusy] = useState(false);
  const vaultFileInputRef = useRef<HTMLInputElement>(null);

  const [apiBaseInput, setApiBaseInput] = useState(() => getApiBaseUrl());
  const [apiBaseDiag, setApiBaseDiag] = useState(() => diagnoseApiBaseConfig('/api/chat'));
  const [apiBaseProbe, setApiBaseProbe] = useState<BackendConnectionProbeResult | null>(null);
  const [isProbingApiBase, setIsProbingApiBase] = useState(false);
  const [apiBaseNote, setApiBaseNote] = useState<string | null>(null);

  const handleTestAndSaveApiBase = async () => {
    const trimmed = apiBaseInput.trim();
    setIsProbingApiBase(true);
    setApiBaseNote(null);
    try {
      const probe = await testBackendApiConnection(trimmed || undefined);
      setApiBaseProbe(probe);
      if (probe.ok) {
        if (trimmed) {
          const saved = setRuntimeApiBaseUrl(trimmed);
          setApiBaseInput(saved);
          setApiBaseNote('✅ बैकएंड सर्वर URL सत्यापित और सेव हो गया!');
        } else {
          clearRuntimeApiBaseUrl();
          setApiBaseNote('✅ डिफ़ॉल्ट सर्वर कनेक्शन सक्रिय और सत्यापित है।');
        }
        setApiBaseDiag(diagnoseApiBaseConfig('/api/chat'));
        void loadProviderSettingsStatus();
      }
    } finally {
      setIsProbingApiBase(false);
    }
  };

  const handleResetApiBase = () => {
    clearRuntimeApiBaseUrl();
    const fallback = getBuiltInApiBaseUrl();
    setApiBaseInput(fallback);
    setApiBaseDiag(diagnoseApiBaseConfig('/api/chat'));
    setApiBaseProbe(null);
    setApiBaseNote('बैकएंड URL रीसेट कर दिया गया।');
  };

  const handleExportEncryptedVault = async () => {
    setVaultStatus(null);
    if (vaultPassword.length < 6) {
      setVaultStatus({ text: 'कम से कम 6 अक्षरों का वॉल्ट पासवर्ड दर्ज करें।', isError: true });
      return;
    }
    setIsVaultBusy(true);
    try {
      const envelope = await encryptVaultPayload(
        {
          version: 1,
          appName: resolveActiveBrandIdentity(settings.appName).fullName,
          exportedAt: new Date().toISOString(),
          sessions,
          writingStyleCard: settings.writingStyleCard,
        },
        vaultPassword
      );
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
      const filename = `tattva-vault-${new Date().toISOString().slice(0, 10)}.tattva.enc`;
      triggerBlobDownload(blob, filename);
      setVaultStatus({
        text: `सुरक्षित एन्क्रिप्टेड वॉल्ट (${sessions.length} सत्र) डाउनलोड हो गया: ${filename}`,
      });
    } catch (err: any) {
      setVaultStatus({ text: err?.message || 'वॉल्ट एन्क्रिप्शन विफल रहा।', isError: true });
    } finally {
      setIsVaultBusy(false);
    }
  };

  const handleRestoreEncryptedVaultFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setVaultStatus(null);
    if (file.size > 25 * 1024 * 1024) {
      setVaultStatus({ text: 'वॉल्ट फ़ाइल अत्यधिक बड़ी है (अधिकतम 25 MB अनुमत है)।', isError: true });
      return;
    }
    if (!vaultPassword) {
      setVaultStatus({ text: 'वॉल्ट फ़ाइल डिक्रिप्ट करने के लिए पहले पासवर्ड दर्ज करें।', isError: true });
      return;
    }
    setIsVaultBusy(true);
    try {
      const rawText = await file.text();
      const restored = await decryptVaultPayload(rawText, vaultPassword);
      if (onImportVaultSessions) {
        onImportVaultSessions(restored.sessions, restored.writingStyleCard);
      }
      setVaultStatus({
        text: `वॉल्ट सफलतापूर्वक अनलॉक हुआ! ${restored.sessions.length} चैट सत्र बहाल किए गए।`,
      });
    } catch (err: any) {
      setVaultStatus({ text: err?.message || 'वॉल्ट अनलॉक नहीं हो सका।', isError: true });
    } finally {
      setIsVaultBusy(false);
    }
  };

  // Backend key status detection
  const [internalKeyStatus, setInternalKeyStatus] = useState<{
    isAdmin?: boolean;
    geminiConfigured: boolean;
    geminiSource: string;
    geminiHint?: string | null;
    groqConfigured: boolean;
    groqSource: string;
    groqHint?: string | null;
    nvidiaConfigured?: boolean;
    nvidiaSource?: string;
    nvidiaHint?: string | null;
    cloudflareConfigured?: boolean;
    cloudflareAccountConfigured?: boolean;
    cloudflareSource?: string;
    cloudflareHint?: string | null;
    openrouterConfigured?: boolean;
    openrouterSource?: string;
    openrouterHint?: string | null;
    sarvamConfigured?: boolean;
    sarvamSource?: string;
    sarvamHint?: string | null;
  } | null>(null);

  // Dedicated Ping / Health Check States
  const [geminiPingResult, setGeminiPingResult] = useState<ProviderPingResult>(INITIAL_PING_STATE);
  const [groqPingResult, setGroqPingResult] = useState<ProviderPingResult>(INITIAL_PING_STATE);
  const [nvidiaPingResult, setNvidiaPingResult] = useState<ProviderPingResult>(INITIAL_PING_STATE);
  const [cfPingResult, setCfPingResult] = useState<ProviderPingResult>(INITIAL_PING_STATE);

  // Diagnostics states
  const [modelDiagnostics, setModelDiagnostics] = useState<any>(null);
  const [isTestingModels, setIsTestingModels] = useState(false);
  const [imageDiagnostics, setImageDiagnostics] = useState<any>(null);
  const [isTestingImage, setIsTestingImage] = useState(false);

  // Central API Health Manager & ChromaDB Persistence Diagnostics
  const [healthManagerData, setHealthManagerData] = useState<any>(null);
  const [isLoadingHealth, setIsLoadingHealth] = useState(false);
  const [modelTierFilter, setModelTierFilter] = useState<'all' | 'hybrid' | 'groq' | 'nvidia' | 'gemini' | 'cloudflare' | 'openrouter' | 'sarvam'>('all');
  const [specializedCatFilter, setSpecializedCatFilter] = useState<
    'all' | 'image' | 'voice-live' | 'background-security' | 'speech-processing' | 'embedding'
  >('all');
  const [chromaDownloadStatus, setChromaDownloadStatus] = useState<{
    kind: string | null;
    message: string | null;
    isError?: boolean;
  }>({ kind: null, message: null });

  const handleChromaDownload = async (kind: 'snapshot' | 'primary' | 'backup') => {
    const endpoint =
      kind === 'snapshot'
        ? '/api/chroma/backup'
        : kind === 'primary'
        ? '/api/chroma/file/primary'
        : '/api/chroma/file/backup';
    const fallbackName =
      kind === 'snapshot'
        ? `mitra-chroma-backup-${Date.now()}.json`
        : kind === 'primary'
        ? 'mitra-chroma-vector-store.json'
        : 'mitra-chroma-vector-store.bak.json';

    setChromaDownloadStatus({ kind, message: 'डाउनलोड हो रहा है...' });
    const fbHeaders = await getFirebaseAuthHeaders();
    const result = await downloadFromApi(endpoint, fallbackName, fbHeaders);
    if (result.ok) {
      const kb = result.sizeBytes ? `${(result.sizeBytes / 1024).toFixed(1)} KB` : '';
      setChromaDownloadStatus({
        kind: null,
        message: `✅ ${result.filename} डाउनलोड हो गया${kb ? ` (${kb})` : ''}`,
      });
    } else {
      setChromaDownloadStatus({
        kind: null,
        message: `⚠️ डाउनलोड विफल: ${result.error || 'Unknown error'}`,
        isError: true,
      });
    }
    if (chromaTimerRef.current) clearTimeout(chromaTimerRef.current);
    chromaTimerRef.current = setTimeout(
      () => setChromaDownloadStatus((prev) => ({ ...prev, message: null })),
      5000
    );
  };

  const showKeyTimerRef = useRef<any>(null);
  const showGroqKeyTimerRef = useRef<any>(null);
  const showNvidiaKeyTimerRef = useRef<any>(null);
  const showCfTokenTimerRef = useRef<any>(null);
  const chromaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Voice & Gemini HD + Sarvam Bulbul v3 TTS Preview States
  const [voiceFilter, setVoiceFilter] = useState<'all' | 'female' | 'male'>('all');
  const [voiceProviderFilter, setVoiceProviderFilter] = useState<'all' | 'gemini' | 'sarvam'>('all');
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const activePreferredVoice: string = normalizeSelectableTtsVoice(
    settings.preferredVoice || getPreferredTtsVoice()
  );
  const activeVoiceProfile =
    ALL_TTS_VOICE_PROFILES.find((v) => v.id === activePreferredVoice) || MITRA_VOICE_PROFILES[0];

  const stopPreviewAudio = () => {
    stopSpeech();
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
      } catch {
        // ignore
      }
      previewAudioRef.current = null;
    }
    setPreviewingVoice(null);
  };

  useEffect(() => {
    return () => {
      stopPreviewAudio();
      if (showKeyTimerRef.current) clearTimeout(showKeyTimerRef.current);
      if (showGroqKeyTimerRef.current) clearTimeout(showGroqKeyTimerRef.current);
      if (showNvidiaKeyTimerRef.current) clearTimeout(showNvidiaKeyTimerRef.current);
      if (showCfTokenTimerRef.current) clearTimeout(showCfTokenTimerRef.current);
      if (showOpenrouterKeyTimerRef.current) clearTimeout(showOpenrouterKeyTimerRef.current);
      if (showSarvamKeyTimerRef.current) clearTimeout(showSarvamKeyTimerRef.current);
      if (chromaTimerRef.current) clearTimeout(chromaTimerRef.current);
    };
  }, []);

  const handleSelectPreferredVoice = (voiceId: string) => {
    const normalized = setPreferredVoice(voiceId);
    onUpdateSettings({ preferredVoice: normalized });
  };

  const handlePreviewVoice = async (voiceId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const wasSame = previewingVoice === voiceId;
    stopPreviewAudio();
    if (wasSame) return;

    setPreviewingVoice(voiceId);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      const safeGemini = toSafeIsoHeader(settings.geminiApiKey);
      const safeGroq = toSafeIsoHeader(settings.groqApiKey);
      const safeSarvam = toSafeIsoHeader(settings.sarvamApiKey);
      if (safeGemini.length > 5) {
        headers['x-gemini-api-key'] = safeGemini;
      }
      if (safeGroq.length > 5) {
        headers['x-groq-api-key'] = safeGroq;
      }
      if (safeSarvam.length > 5) {
        headers['x-sarvam-api-key'] = safeSarvam;
      }
      const isSarvam = isSarvamTtsVoiceId(voiceId);
      const sarvamSpeaker = isSarvam ? voiceId.replace(/^sarvam:/, '') : undefined;
      const displayLabel = sarvamSpeaker ? sarvamSpeaker.charAt(0).toUpperCase() + sarvamSpeaker.slice(1) : voiceId;
      const res = await authenticatedFetch(apiUrl('/api/tts'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: `नमस्ते दोस्त! मैं ${resolveActiveBrandIdentity(settings.appName).shortName} हूँ, और आप मेरी ${displayLabel} आवाज़ सुन रहे हैं।`,
          voice: voiceId,
          ...(isSarvam ? { provider: 'sarvam', model: 'bulbul:v3', speaker: sarvamSpeaker, language: 'hi-IN' } : {}),
        }),
      });
      const data = await res.json();
      if (data?.ok && data?.audioBase64) {
        const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
        audio.playbackRate = Math.max(0.75, Math.min(1.5, settings.speechRate || 1.0));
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

  const hasConfiguredCustomGeminiKey = !!(settings.geminiApiKey && settings.geminiApiKey.trim().length > 0);
  const hasConfiguredCustomGroqKey = !!(settings.groqApiKey && settings.groqApiKey.trim().length > 0);
  const hasConfiguredCustomNvidiaKey = !!(settings.nvidiaApiKey && settings.nvidiaApiKey.trim().length > 0);
  const hasConfiguredCustomCloudflare = !!(
    settings.cloudflareAccountId &&
    settings.cloudflareAccountId.trim().length >= 8 &&
    settings.cloudflareApiToken &&
    settings.cloudflareApiToken.trim().length >= 10
  );

  const buildCustomKeyHeaders = () => {
    const headers: Record<string, string> = {};
    const safeGemini = toSafeIsoHeader(settings.geminiApiKey);
    const safeGroq = toSafeIsoHeader(settings.groqApiKey);
    const safeNvidia = toSafeIsoHeader(settings.nvidiaApiKey);
    const safeOpenRouter = toSafeIsoHeader(settings.openrouterApiKey);
    const safeCfAccount = toSafeIsoHeader(settings.cloudflareAccountId);
    const safeCfToken = toSafeIsoHeader(settings.cloudflareApiToken);
    const safeSarvam = toSafeIsoHeader(settings.sarvamApiKey);
    if (safeGemini) headers['x-gemini-api-key'] = safeGemini;
    if (safeGroq) headers['x-groq-api-key'] = safeGroq;
    if (safeNvidia) headers['x-nvidia-api-key'] = safeNvidia;
    if (safeOpenRouter) headers['x-openrouter-api-key'] = safeOpenRouter;
    if (safeCfAccount) headers['x-cloudflare-account-id'] = safeCfAccount;
    if (safeCfToken) headers['x-cloudflare-api-token'] = safeCfToken;
    if (safeSarvam) headers['x-sarvam-api-key'] = safeSarvam;
    return headers;
  };

  const applyServerProviderStatus = (data: any) => {
    const p = data?.providers;
    if (!p) return;
    const formatSource = (src: string | undefined) =>
      src === 'user_saved'
        ? 'Saved Account Key'
        : src === 'custom_header'
        ? 'Custom Key'
        : src === 'server_env'
        ? 'Server Env'
        : undefined;

    setInternalKeyStatus({
      isAdmin: Boolean(data?.isAdmin),
      geminiConfigured: Boolean(p.gemini?.configured),
      geminiSource: formatSource(p.gemini?.source) || (settings.geminiApiKey ? 'Custom Key' : 'Not Configured'),
      geminiHint: p.gemini?.maskedHint || null,
      groqConfigured: Boolean(p.groq?.configured),
      groqSource: formatSource(p.groq?.source) || (settings.groqApiKey ? 'Custom Key' : 'Not Configured'),
      groqHint: p.groq?.maskedHint || null,
      nvidiaConfigured: Boolean(p.nvidia?.configured),
      nvidiaSource: formatSource(p.nvidia?.source) || (settings.nvidiaApiKey ? 'Custom Key' : 'Not Configured'),
      nvidiaHint: p.nvidia?.maskedHint || null,
      cloudflareConfigured: Boolean(p.cloudflare?.configured),
      cloudflareAccountConfigured: Boolean(p.cloudflare?.accountConfigured),
      cloudflareSource: formatSource(p.cloudflare?.source) || (hasConfiguredCustomCloudflare ? 'Custom Key' : 'Not Configured'),
      cloudflareHint: p.cloudflare?.maskedHint || null,
      openrouterConfigured: Boolean(p.openrouter?.configured),
      openrouterSource: formatSource(p.openrouter?.source) || (hasConfiguredCustomOpenrouterKey ? 'Custom Key' : 'Not Configured'),
      openrouterHint: p.openrouter?.maskedHint || null,
      sarvamConfigured: Boolean(p.sarvam?.configured),
      sarvamSource: formatSource(p.sarvam?.source) || (hasConfiguredCustomSarvamKey ? 'Custom Key' : 'Not Configured'),
      sarvamHint: p.sarvam?.maskedHint || null,
    });
  };

  const refreshHealthManager = async (allowAdminCheck = Boolean(internalKeyStatus?.isAdmin)) => {
    if (!isFirebaseSignedIn || !allowAdminCheck) {
      return;
    }
    setIsLoadingHealth(true);
    try {
      const headers = buildCustomKeyHeaders();
      const res = await authenticatedFetch(apiUrl('/api/health/manager'), { headers });
      if (res.ok) {
        const data = await res.json();
        setHealthManagerData(data);
      }
    } catch {
      // ignore transient offline error
    } finally {
      setIsLoadingHealth(false);
    }
  };

  const loadProviderSettingsStatus = async () => {
    const headers = buildCustomKeyHeaders();
    if (!isFirebaseSignedIn) {
      setInternalKeyStatus({
        isAdmin: false,
        geminiConfigured: hasConfiguredCustomGeminiKey,
        geminiSource: hasConfiguredCustomGeminiKey ? 'Custom Key' : '',
        groqConfigured: hasConfiguredCustomGroqKey,
        groqSource: hasConfiguredCustomGroqKey ? 'Custom Key' : '',
        nvidiaConfigured: hasConfiguredCustomNvidiaKey,
        nvidiaSource: hasConfiguredCustomNvidiaKey ? 'Custom Key' : '',
        openrouterConfigured: hasConfiguredCustomOpenrouterKey,
        openrouterSource: hasConfiguredCustomOpenrouterKey ? 'Custom Key' : '',
        cloudflareConfigured: hasConfiguredCustomCloudflare,
        cloudflareAccountConfigured: Boolean(settings.cloudflareAccountId?.trim()),
        cloudflareSource: hasConfiguredCustomCloudflare ? 'Custom Key' : '',
        sarvamConfigured: hasConfiguredCustomSarvamKey,
        sarvamSource: hasConfiguredCustomSarvamKey ? 'Custom Key' : '',
      });
      return;
    }

    try {
      const res = await authenticatedFetch(apiUrl('/api/user/provider-settings'), { headers });
      if (res.ok) {
        const data = await res.json();
        applyServerProviderStatus(data);
        if (data?.isAdmin) {
          void refreshHealthManager(true);
        }
        return;
      }
    } catch {
      // ignore and fall back cleanly below
    }

    setInternalKeyStatus({
      isAdmin: false,
      geminiConfigured: hasConfiguredCustomGeminiKey,
      geminiSource: hasConfiguredCustomGeminiKey ? 'Custom Key' : '',
      groqConfigured: hasConfiguredCustomGroqKey,
      groqSource: hasConfiguredCustomGroqKey ? 'Custom Key' : '',
      nvidiaConfigured: hasConfiguredCustomNvidiaKey,
      nvidiaSource: hasConfiguredCustomNvidiaKey ? 'Custom Key' : '',
      openrouterConfigured: hasConfiguredCustomOpenrouterKey,
      openrouterSource: hasConfiguredCustomOpenrouterKey ? 'Custom Key' : '',
      cloudflareConfigured: hasConfiguredCustomCloudflare,
      cloudflareAccountConfigured: Boolean(settings.cloudflareAccountId?.trim()),
      cloudflareSource: hasConfiguredCustomCloudflare ? 'Custom Key' : '',
      sarvamConfigured: hasConfiguredCustomSarvamKey,
      sarvamSource: hasConfiguredCustomSarvamKey ? 'Custom Key' : '',
    });
  };

  const persistProviderKeysToServer = async (
    patch: Record<string, string | null>
  ): Promise<{ persistedOnServer: boolean; error?: string }> => {
    if (!isFirebaseSignedIn) {
      return { persistedOnServer: false };
    }
    try {
      const res = await authenticatedFetch(apiUrl('/api/user/provider-settings'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...buildCustomKeyHeaders(),
        },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        applyServerProviderStatus(data);
        return { persistedOnServer: true };
      }
      const classified = classifyClientApiFailure(res.status, data);
      return {
        persistedOnServer: false,
        error: classified.isFirebaseAuthError
          ? 'Saved locally, but Firebase session needs refresh to sync to your account.'
          : classified.message,
      };
    } catch (err: any) {
      return { persistedOnServer: false, error: err?.message || 'Unable to sync to server' };
    }
  };

  const handleRefreshFirebaseSession = async () => {
    setIsRefreshingSession(true);
    try {
      const ok = await refreshAuthSession();
      if (ok) {
        clearAuthIssue();
        await loadProviderSettingsStatus();
      }
    } finally {
      setIsRefreshingSession(false);
    }
  };

  // Load backend key status & health snapshot on mount and when custom keys or auth user change
  useEffect(() => {
    void loadProviderSettingsStatus();
  }, [
    user?.id,
    user?.provider,
    settings.geminiApiKey,
    settings.groqApiKey,
    settings.nvidiaApiKey,
    settings.openrouterApiKey,
    settings.cloudflareAccountId,
    settings.cloudflareApiToken,
    settings.sarvamApiKey,
  ]);

  // Auto-hide Gemini Key after 2.5s on peek
  const handleToggleShowKey = () => {
    if (showKey) {
      setShowKey(false);
      if (showKeyTimerRef.current) clearTimeout(showKeyTimerRef.current);
    } else {
      setShowKey(true);
      if (showKeyTimerRef.current) clearTimeout(showKeyTimerRef.current);
      showKeyTimerRef.current = setTimeout(() => setShowKey(false), 2500);
    }
  };

  // Auto-hide Groq Key after 2.5s on peek
  const handleToggleShowGroqKey = () => {
    if (showGroqKey) {
      setShowGroqKey(false);
      if (showGroqKeyTimerRef.current) clearTimeout(showGroqKeyTimerRef.current);
    } else {
      setShowGroqKey(true);
      if (showGroqKeyTimerRef.current) clearTimeout(showGroqKeyTimerRef.current);
      showGroqKeyTimerRef.current = setTimeout(() => setShowGroqKey(false), 2500);
    }
  };

  // Auto-hide NVIDIA Key after 2.5s on peek
  const handleToggleShowNvidiaKey = () => {
    if (showNvidiaKey) {
      setShowNvidiaKey(false);
      if (showNvidiaKeyTimerRef.current) clearTimeout(showNvidiaKeyTimerRef.current);
    } else {
      setShowNvidiaKey(true);
      if (showNvidiaKeyTimerRef.current) clearTimeout(showNvidiaKeyTimerRef.current);
      showNvidiaKeyTimerRef.current = setTimeout(() => setShowNvidiaKey(false), 2500);
    }
  };

  const handleSaveGeminiKey = async () => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setKeySaveMessage('⚠️ कृपया पहले एक वैध Gemini API Key दर्ज करें');
      setTimeout(() => setKeySaveMessage(null), 3000);
      return;
    }
    onUpdateSettings({ geminiApiKey: trimmed });
    setApiKeyInput('');
    setShowKey(false);
    setGeminiPingResult(INITIAL_PING_STATE);
    const sync = await persistProviderKeysToServer({ geminiApiKey: trimmed });
    setKeySaveMessage(
      sync.error
        ? `⚠️ ${sync.error}`
        : sync.persistedOnServer
        ? '🔒 कस्टम Gemini API Key खाते में सुरक्षित रूप से सहेजी गई!'
        : '🔒 कस्टम Gemini API Key सहेजी गई!'
    );
    setTimeout(() => setKeySaveMessage(null), 3500);
  };

  const handleRemoveGeminiKey = async () => {
    onUpdateSettings({ geminiApiKey: '' });
    setApiKeyInput('');
    setShowKey(false);
    setGeminiPingResult(INITIAL_PING_STATE);
    await persistProviderKeysToServer({ geminiApiKey: null });
    setKeySaveMessage('🗑️ कस्टम Gemini Key हटा दी गई।');
    setTimeout(() => setKeySaveMessage(null), 3500);
  };

  const handleSaveGroqKey = async () => {
    const trimmed = groqKeyInput.trim();
    if (!trimmed) {
      setGroqKeySaveMessage('⚠️ कृपया पहले एक वैध Groq API Key दर्ज करें');
      setTimeout(() => setGroqKeySaveMessage(null), 3000);
      return;
    }
    onUpdateSettings({ groqApiKey: trimmed });
    setGroqKeyInput('');
    setShowGroqKey(false);
    setGroqPingResult(INITIAL_PING_STATE);
    const sync = await persistProviderKeysToServer({ groqApiKey: trimmed });
    setGroqKeySaveMessage(
      sync.error
        ? `⚠️ ${sync.error}`
        : sync.persistedOnServer
        ? '🔒 कस्टम Groq API Key खाते में सहेजी गई!'
        : '🔒 कस्टम Groq API Key सक्रिय कर दी गई!'
    );
    setTimeout(() => setGroqKeySaveMessage(null), 3500);
  };

  const handleRemoveGroqKey = async () => {
    onUpdateSettings({ groqApiKey: '' });
    setGroqKeyInput('');
    setShowGroqKey(false);
    setGroqPingResult(INITIAL_PING_STATE);
    await persistProviderKeysToServer({ groqApiKey: null });
    setGroqKeySaveMessage('🗑️ कस्टम Groq Key हटा दी गई।');
    setTimeout(() => setGroqKeySaveMessage(null), 3500);
  };

  const handleSaveNvidiaKey = async () => {
    const trimmed = nvidiaKeyInput.trim();
    if (!trimmed) {
      setNvidiaKeySaveMessage('⚠️ कृपया पहले एक वैध NVIDIA NIM API Key दर्ज करें');
      setTimeout(() => setNvidiaKeySaveMessage(null), 3000);
      return;
    }
    onUpdateSettings({ nvidiaApiKey: trimmed });
    setNvidiaKeyInput('');
    setShowNvidiaKey(false);
    setNvidiaPingResult(INITIAL_PING_STATE);
    const sync = await persistProviderKeysToServer({ nvidiaApiKey: trimmed });
    setNvidiaKeySaveMessage(
      sync.error
        ? `⚠️ ${sync.error}`
        : sync.persistedOnServer
        ? '🔒 कस्टम NVIDIA NIM API Key खाते में सहेजी गई!'
        : '🔒 कस्टम NVIDIA NIM API Key सहेजी गई!'
    );
    setTimeout(() => setNvidiaKeySaveMessage(null), 3500);
  };

  const handleRemoveNvidiaKey = async () => {
    onUpdateSettings({ nvidiaApiKey: '' });
    setNvidiaKeyInput('');
    setShowNvidiaKey(false);
    setNvidiaPingResult(INITIAL_PING_STATE);
    await persistProviderKeysToServer({ nvidiaApiKey: null });
    setNvidiaKeySaveMessage('🗑️ कस्टम NVIDIA NIM Key हटा दी गई।');
    setTimeout(() => setNvidiaKeySaveMessage(null), 3500);
  };

  // Auto-hide Cloudflare Token after 2.5s on peek
  const handleToggleShowCfToken = () => {
    if (showCfToken) {
      setShowCfToken(false);
      if (showCfTokenTimerRef.current) clearTimeout(showCfTokenTimerRef.current);
    } else {
      setShowCfToken(true);
      if (showCfTokenTimerRef.current) clearTimeout(showCfTokenTimerRef.current);
      showCfTokenTimerRef.current = setTimeout(() => setShowCfToken(false), 2500);
    }
  };

  const handleSaveCloudflareCreds = async () => {
    const trimmedAccount = (cfAccountIdInput || settings.cloudflareAccountId || '').trim();
    const trimmedToken = (cfApiTokenInput || settings.cloudflareApiToken || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(trimmedAccount) || trimmedToken.length < 10) {
      setCfSaveMessage('⚠️ कृपया वैध Cloudflare Account ID और API Token दोनों दर्ज करें');
      setTimeout(() => setCfSaveMessage(null), 3500);
      return;
    }
    onUpdateSettings({
      cloudflareAccountId: trimmedAccount,
      cloudflareApiToken: trimmedToken,
    });
    setCfAccountIdInput('');
    setCfApiTokenInput('');
    setShowCfToken(false);
    setCfPingResult(INITIAL_PING_STATE);
    const sync = await persistProviderKeysToServer({
      cloudflareAccountId: trimmedAccount,
      cloudflareApiToken: trimmedToken,
    });
    setCfSaveMessage(
      sync.error
        ? `⚠️ ${sync.error}`
        : sync.persistedOnServer
        ? '🔒 Cloudflare Workers AI क्रेडेंशियल खाते में सहेजे गए!'
        : '🔒 Cloudflare Workers AI क्रेडेंशियल सहेजे गए!'
    );
    setTimeout(() => setCfSaveMessage(null), 3500);
  };

  const handleRemoveCloudflareCreds = async () => {
    onUpdateSettings({ cloudflareAccountId: '', cloudflareApiToken: '' });
    setCfAccountIdInput('');
    setCfApiTokenInput('');
    setShowCfToken(false);
    setCfPingResult(INITIAL_PING_STATE);
    await persistProviderKeysToServer({ cloudflareAccountId: null, cloudflareApiToken: null });
    setCfSaveMessage('🗑️ कस्टम Cloudflare क्रेडेंशियल हटा दिए गए।');
    setTimeout(() => setCfSaveMessage(null), 3500);
  };

  const handleSaveOpenrouterKey = async () => {
    const trimmed = openrouterKeyInput.trim();
    if (trimmed) {
      onUpdateSettings({ openrouterApiKey: trimmed });
      setOpenrouterPingResult(INITIAL_PING_STATE);
      const sync = await persistProviderKeysToServer({ openrouterApiKey: trimmed });
      setOpenrouterKeySaveMessage(
        sync.error
          ? `⚠️ ${sync.error}`
          : sync.persistedOnServer
          ? '✅ OpenRouter API Key खाते में सहेजी गई!'
          : '✅ OpenRouter API Key सहेजी गई!'
      );
    } else {
      onUpdateSettings({ openrouterApiKey: '' });
      setOpenrouterPingResult(INITIAL_PING_STATE);
      await persistProviderKeysToServer({ openrouterApiKey: null });
      setOpenrouterKeySaveMessage('🗑️ OpenRouter API Key हटाई गई');
    }
    setOpenrouterKeyInput('');
    setShowOpenrouterKey(false);
    setTimeout(() => setOpenrouterKeySaveMessage(null), 3500);
  };

  const handleRemoveOpenrouterKey = async () => {
    onUpdateSettings({ openrouterApiKey: '' });
    setOpenrouterKeyInput('');
    setShowOpenrouterKey(false);
    setOpenrouterPingResult(INITIAL_PING_STATE);
    await persistProviderKeysToServer({ openrouterApiKey: null });
    setOpenrouterKeySaveMessage('🗑️ OpenRouter API Key रीसेट की गई');
    setTimeout(() => setOpenrouterKeySaveMessage(null), 3500);
  };

  const handleToggleShowOpenrouterKey = () => {
    setShowOpenrouterKey((prev) => !prev);
    if (showOpenrouterKeyTimerRef.current) clearTimeout(showOpenrouterKeyTimerRef.current);
    if (!showOpenrouterKey) {
      showOpenrouterKeyTimerRef.current = setTimeout(() => setShowOpenrouterKey(false), 15000);
    }
  };

  const handlePingOpenrouter = async () => {
    setOpenrouterPingResult({ status: 'loading', message: 'OpenRouter पिंग जांच जारी...' });
    try {
      const customKey = openrouterKeyInput.trim() || settings.openrouterApiKey || '';
      const res = await authenticatedFetch(apiUrl('/api/ping/openrouter'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildCustomKeyHeaders(),
        },
        body: JSON.stringify({ apiKey: customKey || undefined }),
        signal: AbortSignal.timeout(18000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'ok') {
        setOpenrouterPingResult({
          status: 'valid',
          message: `सक्रिय (${data.latencyMs}ms) — ${data.reply || 'OK'}`,
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setOpenrouterPingResult(mapFailureToPingResult(res.status, data));
      }
    } catch (err: any) {
      setOpenrouterPingResult(mapFailureToPingResult(undefined, null, err));
    }
  };

  const handleSaveSarvamKey = async () => {
    const trimmed = sarvamKeyInput.trim();
    if (trimmed) {
      onUpdateSettings({ sarvamApiKey: trimmed });
      setSarvamPingResult(INITIAL_PING_STATE);
      const sync = await persistProviderKeysToServer({ sarvamApiKey: trimmed });
      setSarvamKeySaveMessage(
        sync.error
          ? `⚠️ ${sync.error}`
          : sync.persistedOnServer
          ? '✅ Sarvam AI API Key खाते में सहेजी गई!'
          : '✅ Sarvam AI API Key सहेजी गई!'
      );
    } else {
      onUpdateSettings({ sarvamApiKey: '' });
      setSarvamPingResult(INITIAL_PING_STATE);
      await persistProviderKeysToServer({ sarvamApiKey: null });
      setSarvamKeySaveMessage('🗑️ Sarvam AI API Key हटाई गई');
    }
    setSarvamKeyInput('');
    setShowSarvamKey(false);
    setTimeout(() => setSarvamKeySaveMessage(null), 3500);
  };

  const handleRemoveSarvamKey = async () => {
    onUpdateSettings({ sarvamApiKey: '' });
    setSarvamKeyInput('');
    setShowSarvamKey(false);
    setSarvamPingResult(INITIAL_PING_STATE);
    await persistProviderKeysToServer({ sarvamApiKey: null });
    setSarvamKeySaveMessage('🗑️ Sarvam AI API Key रीसेट की गई');
    setTimeout(() => setSarvamKeySaveMessage(null), 3500);
  };

  const toggleShowSarvamKey = () => {
    setShowSarvamKey((prev) => !prev);
    if (showSarvamKeyTimerRef.current) clearTimeout(showSarvamKeyTimerRef.current);
    if (!showSarvamKey) {
      showSarvamKeyTimerRef.current = setTimeout(() => setShowSarvamKey(false), 15000);
    }
  };

  const handlePingSarvam = async () => {
    setSarvamPingResult({ status: 'loading', message: 'Sarvam AI पिंग जांच जारी...' });
    try {
      const customKey = sarvamKeyInput.trim() || settings.sarvamApiKey || '';
      const res = await authenticatedFetch(apiUrl('/api/ping/sarvam'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildCustomKeyHeaders(),
        },
        body: JSON.stringify({ apiKey: customKey || undefined }),
        signal: AbortSignal.timeout(18000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'ok') {
        setSarvamPingResult({
          status: 'valid',
          message: `सक्रिय (${data.latencyMs}ms) — ${data.reply || 'OK'}`,
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setSarvamPingResult(mapFailureToPingResult(res.status, data));
      }
    } catch (err: any) {
      setSarvamPingResult(mapFailureToPingResult(undefined, null, err));
    }
  };

  // Dedicated Real-Time Ping: Gemini
  const handlePingGemini = async () => {
    setGeminiPingResult({ status: 'loading', message: 'Gemini कनेक्टिविटी जांची जा रही है...' });
    try {
      const customKey = apiKeyInput.trim() || settings.geminiApiKey || '';
      const res = await authenticatedFetch(apiUrl('/api/ping/gemini'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...buildCustomKeyHeaders() },
        body: JSON.stringify({ apiKey: customKey || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'ok') {
        setGeminiPingResult({
          status: 'valid',
          message: `सक्रिय (${data.latencyMs}ms) — ${data.model}`,
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setGeminiPingResult(mapFailureToPingResult(res.status, data));
      }
    } catch (err: any) {
      setGeminiPingResult(mapFailureToPingResult(undefined, null, err));
    } finally {
      void refreshHealthManager();
    }
  };

  // Dedicated Real-Time Ping: Groq
  const handlePingGroq = async () => {
    setGroqPingResult({ status: 'loading', message: 'Groq कनेक्टिविटी जांची जा रही है...' });
    try {
      const customKey = groqKeyInput.trim() || settings.groqApiKey || '';
      const res = await authenticatedFetch(apiUrl('/api/ping/groq'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...buildCustomKeyHeaders() },
        body: JSON.stringify({ apiKey: customKey || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'ok') {
        setGroqPingResult({
          status: 'valid',
          message: `सक्रिय (${data.latencyMs}ms) — ${data.model}`,
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setGroqPingResult(mapFailureToPingResult(res.status, data));
      }
    } catch (err: any) {
      setGroqPingResult(mapFailureToPingResult(undefined, null, err));
    } finally {
      void refreshHealthManager();
    }
  };

  // Dedicated Real-Time Ping: NVIDIA NIM (Supports both Saved/Custom Key and Server Env Key)
  const handlePingNvidia = async () => {
    setNvidiaPingResult({ status: 'loading', message: 'NVIDIA NIM कनेक्टिविटी जांची जा रही है...' });
    try {
      const customKey = nvidiaKeyInput.trim() || settings.nvidiaApiKey || '';
      const res = await authenticatedFetch(apiUrl('/api/ping/nvidia'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...buildCustomKeyHeaders() },
        body: JSON.stringify({ apiKey: customKey || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'ok') {
        setNvidiaPingResult({
          status: 'valid',
          message: `सक्रिय (${data.latencyMs}ms) — ${data.model}`,
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setNvidiaPingResult(mapFailureToPingResult(res.status, data));
      }
    } catch (err: any) {
      setNvidiaPingResult(mapFailureToPingResult(undefined, null, err));
    } finally {
      void refreshHealthManager();
    }
  };

  // Dedicated Real-Time Ping: Cloudflare Workers AI
  const handlePingCloudflare = async () => {
    setCfPingResult({ status: 'loading', message: 'Cloudflare Workers AI कनेक्टिविटी जांची जा रही है...' });
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...buildCustomKeyHeaders(),
      };
      const safeCfAccount = toSafeIsoHeader(cfAccountIdInput.trim() || settings.cloudflareAccountId);
      const safeCfToken = toSafeIsoHeader(cfApiTokenInput.trim() || settings.cloudflareApiToken);

      const res = await authenticatedFetch(apiUrl('/api/ping/cloudflare'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          accountId: safeCfAccount || undefined,
          apiToken: safeCfToken || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'ok') {
        setCfPingResult({
          status: 'valid',
          message: `सक्रिय (${data.latencyMs}ms) — ${data.model}`,
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setCfPingResult(mapFailureToPingResult(res.status, data));
      }
    } catch (err: any) {
      setCfPingResult(mapFailureToPingResult(undefined, null, err));
    } finally {
      void refreshHealthManager();
    }
  };

  const handleDiagnoseModels = async () => {
    setIsTestingModels(true);
    try {
      const headers = buildCustomKeyHeaders();
      const res = await authenticatedFetch(apiUrl('/api/diagnose-models'), { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const classified = classifyClientApiFailure(res.status, data);
        setModelDiagnostics({
          summary: {
            cascadeSummary: classified.isFirebaseAuthError
              ? `Firebase Authentication Error: ${classified.message}`
              : res.status === 403
              ? '🔒 मॉडल डायग्नोस्टिक्स केवल अधिकृत एडमिन खाते के लिए उपलब्ध है।'
              : classified.message || `HTTP ${res.status}`,
          },
          models: [],
        });
        return;
      }
      setModelDiagnostics(data);
    } catch (err: any) {
      setModelDiagnostics({
        summary: { cascadeSummary: `जांच में त्रुटि: ${err.message}` },
        models: [],
      });
    } finally {
      setIsTestingModels(false);
    }
  };

  const handleDiagnoseImage = async () => {
    setIsTestingImage(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...buildCustomKeyHeaders(),
      };
      const res = await authenticatedFetch(apiUrl('/api/diagnose-generate-image'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ prompt: 'A magnificent royal Bengal tiger' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const classified = classifyClientApiFailure(res.status, data);
        setImageDiagnostics({
          status: 'error',
          failureClassification: classified.isFirebaseAuthError
            ? 'FIREBASE_AUTH_ERROR'
            : res.status === 403
            ? 'ADMIN_AUTH_REQUIRED'
            : classified.category,
          conclusion: classified.isFirebaseAuthError
            ? `Firebase Authentication Error: ${classified.message}`
            : res.status === 403
            ? '🔒 इमेज पाइपलाइन डायग्नोस्टिक्स केवल अधिकृत एडमिन खाते के लिए उपलब्ध है।'
            : classified.message || `HTTP ${res.status}`,
          layerAudit: [],
        });
        return;
      }
      setImageDiagnostics(data);
    } catch (err: any) {
      setImageDiagnostics({
        status: 'error',
        failureClassification: 'NETWORK_CONNECTION_ERROR',
        conclusion: `जांच में त्रुटि: ${err.message}`,
        layerAudit: [],
      });
    } finally {
      setIsTestingImage(false);
    }
  };

  const geminiBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomGeminiKey || internalKeyStatus?.geminiConfigured),
    hasConfiguredCustomGeminiKey ? 'Custom Key' : internalKeyStatus?.geminiSource,
    geminiPingResult,
    false
  );
  const groqBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomGroqKey || internalKeyStatus?.groqConfigured),
    hasConfiguredCustomGroqKey ? 'Custom Key' : internalKeyStatus?.groqSource,
    groqPingResult,
    true
  );
  const nvidiaBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomNvidiaKey || internalKeyStatus?.nvidiaConfigured),
    hasConfiguredCustomNvidiaKey ? 'Custom Key' : internalKeyStatus?.nvidiaSource,
    nvidiaPingResult,
    true
  );
  const cfBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomCloudflare || internalKeyStatus?.cloudflareConfigured),
    hasConfiguredCustomCloudflare ? 'Custom Key' : internalKeyStatus?.cloudflareSource,
    cfPingResult,
    true
  );
  const openrouterBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomOpenrouterKey || internalKeyStatus?.openrouterConfigured),
    hasConfiguredCustomOpenrouterKey ? 'Custom Key' : internalKeyStatus?.openrouterSource,
    openrouterPingResult,
    true
  );
  const sarvamBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomSarvamKey || internalKeyStatus?.sarvamConfigured),
    hasConfiguredCustomSarvamKey ? 'Custom Key' : internalKeyStatus?.sarvamSource,
    sarvamPingResult,
    true
  );

  const selectorStatusContext: ModelSelectorStatusContext = {
    providers: {
      gemini: {
        configured: Boolean(hasConfiguredCustomGeminiKey || internalKeyStatus?.geminiConfigured),
        pingStatus: geminiPingResult.status,
        latencyMs: geminiPingResult.latency,
      },
      groq: {
        configured: Boolean(hasConfiguredCustomGroqKey || internalKeyStatus?.groqConfigured),
        pingStatus: groqPingResult.status,
        latencyMs: groqPingResult.latency,
      },
      nvidia: {
        configured: Boolean(hasConfiguredCustomNvidiaKey || internalKeyStatus?.nvidiaConfigured),
        pingStatus: nvidiaPingResult.status,
        latencyMs: nvidiaPingResult.latency,
      },
      cloudflare: {
        configured: Boolean(hasConfiguredCustomCloudflare || internalKeyStatus?.cloudflareConfigured),
        pingStatus: cfPingResult.status,
        latencyMs: cfPingResult.latency,
      },
      openrouter: {
        configured: Boolean(hasConfiguredCustomOpenrouterKey || internalKeyStatus?.openrouterConfigured),
        pingStatus: openrouterPingResult.status,
        latencyMs: openrouterPingResult.latency,
      },
      sarvam: {
        configured: Boolean(hasConfiguredCustomSarvamKey || internalKeyStatus?.sarvamConfigured),
        pingStatus: sarvamPingResult.status,
        latencyMs: sarvamPingResult.latency,
      },
    },
    diagnosticModels: Array.isArray(modelDiagnostics?.models) ? modelDiagnostics.models : undefined,
    healthManagerProviders: healthManagerData?.healthManager?.providers,
  };
  const selectorSummary = summarizeSelectorStatuses(AVAILABLE_MODELS, selectorStatusContext);
  // All selectable models stay listed (unavailable/unconfigured items remain visible with explicit status)

  if (showLanguagePage) {
    return (
      <LanguageSettingsPage
        selectedLanguage={settings.preferredLanguage || 'auto'}
        themeAccent={settings.themeAccent}
        onSelectLanguage={(langCodeOrName, sttCode) => {
          onUpdateSettings({
            preferredLanguage: langCodeOrName,
            sttLanguage: sttCode || 'auto',
          });
        }}
        onBack={() => setShowLanguagePage(false)}
      />
    );
  }

  return (
    <div className="h-[100dvh] bg-[#08090C] text-slate-100 flex flex-col overflow-hidden font-sans">
      {/* Top Header */}
      <header className="shrink-0 px-4 py-2.5 flex items-center gap-3 border-b border-[#262935] bg-[#08090C] z-20 safe-top">
        <button
          onClick={onBack}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          title="वापस जाएँ"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="font-display font-bold text-base text-white truncate">सेटिंग्स (Settings & Diagnostics)</h1>
      </header>

      {/* Main Settings Form Container */}
      <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y w-full">
        <div className="max-w-3xl w-full mx-auto px-3 sm:px-6 py-4 space-y-5 pb-20">
        {/* ============================================================== */}
        {/* Section 0a: APK / Backend Server URL & Connection Verifier     */}
        {/* ============================================================== */}
        {(apiBaseDiag.isNativeApk || Boolean(apiBaseDiag.issue) || apiBaseDiag.hasRuntimeOverride) && (
          <div
            className={`p-4 rounded-2xl bg-[#111318] space-y-3 border ${
              apiBaseDiag.issue ? 'border-amber-500/50' : 'border-[#262935]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
                <Globe className="w-4 h-4 text-cyan-400" />
                <span>APK Backend Server URL</span>
              </div>
              <span
                className={`text-[10px] font-mono px-2 py-0.5 rounded-md border ${
                  apiBaseDiag.issue
                    ? 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                    : 'bg-emerald-950/50 border-emerald-500/30 text-emerald-300'
                }`}
              >
                {apiBaseDiag.hasRuntimeOverride ? 'Runtime Override Active' : apiBaseDiag.apiBaseUrl ? 'Configured' : 'Not Set'}
              </span>
            </div>

            {apiBaseDiag.issue && (
              <div className="p-2.5 rounded-xl bg-amber-950/50 border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed">
                ⚠️ {apiBaseDiag.issue}
              </div>
            )}

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Android APK के लिए अपना <strong className="text-slate-200">Public HTTPS Backend URL</strong> (जैसे deployed Cloud Run URL, <code className="text-cyan-300">ais-dev-*</code> नहीं) दर्ज करें और नीचे टेस्ट करें:
            </p>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={apiBaseInput}
                onChange={(e) => setApiBaseInput(e.target.value)}
                placeholder="https://your-service-xxxx.run.app"
                aria-label="Backend Server URL"
                className="flex-1 min-w-0 bg-[#08090C] border border-[#262935] focus:border-cyan-500/60 rounded-xl px-3 py-2 text-[16px] sm:text-xs text-white placeholder:text-slate-600 focus:outline-none font-mono"
              />
              <button
                type="button"
                disabled={isProbingApiBase}
                onClick={handleTestAndSaveApiBase}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-slate-950 font-bold text-xs whitespace-nowrap cursor-pointer"
              >
                {isProbingApiBase ? 'जांच जारी...' : 'टेस्ट और सेव करें'}
              </button>
              {apiBaseDiag.hasRuntimeOverride && (
                <button
                  type="button"
                  onClick={handleResetApiBase}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-[#161a24] hover:bg-[#1e2330] border border-[#2d3345] text-slate-300 text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  रीसेट
                </button>
              )}
            </div>

            {apiBaseNote && (
              <div className="text-[11px] text-emerald-300">{apiBaseNote}</div>
            )}

            {apiBaseProbe && !apiBaseProbe.ok && (
              <div className="p-2.5 rounded-xl bg-rose-950/50 border border-rose-500/40 text-[11px] text-rose-200 leading-relaxed">
                ❌ {apiBaseProbe.error}
              </div>
            )}
          </div>
        )}

        {/* ============================================================== */}
        {/* Section 0: Dedicated Global & Indian Language Page Launcher    */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Languages className="w-4 h-4 text-cyan-400" />
              <span>भाषा और विश्व संवाद (Languages)</span>
            </div>
            <span className="text-[11px] font-mono text-slate-400">100+ भाषाएँ</span>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            भारत की सभी भाषाओं सहित दुनिया भर की भाषाओं में बात करें। Auto-Detect मोड में आप जिस भाषा में पूछेंगे, AI उसी भाषा में जवाब देगा।
          </p>
          <button
            type="button"
            onClick={() => setShowLanguagePage(true)}
            className="w-full p-3 rounded-xl bg-[#08090C] border border-[#262935] hover:border-slate-500 flex items-center justify-between gap-3 transition-colors cursor-pointer text-left"
          >
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-100 truncate">
                {getLanguageDisplayLabel(settings.preferredLanguage || 'auto')}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                भाषा बदलने या क्षेत्रीय बोली चुनने के लिए भाषा पेज खोलें
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-400 whitespace-nowrap shrink-0">
              <span>चुनें</span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>
        </div>

        {/* ============================================================== */}
        {/* Section 1: Google Gemini API Key Dual-Input & Health Check     */}
        {/* ============================================================== */}
        <div
          className={`p-4 rounded-2xl bg-[#111318] space-y-3 shadow-lg border ${
            settings.themeAccent === 'amber'
              ? 'border-orange-500/30'
              : settings.themeAccent === 'cyan'
              ? 'border-cyan-500/30'
              : settings.themeAccent === 'emerald'
              ? 'border-emerald-500/30'
              : 'border-violet-500/30'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Key
                className={`w-4 h-4 shrink-0 ${
                  settings.themeAccent === 'amber'
                    ? 'text-orange-400'
                    : settings.themeAccent === 'cyan'
                    ? 'text-cyan-400'
                    : settings.themeAccent === 'emerald'
                    ? 'text-emerald-400'
                    : 'text-violet-400'
                }`}
              />
              <span>Google Gemini API Key</span>
            </div>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-md border whitespace-nowrap ${geminiBadge.className}`}
            >
              {geminiBadge.label}
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Gemini Multimodal Stack (<strong className="text-slate-200">4 Hydrogen, 3.1 Flash-Lite, 3.5, 3.5 Flash-Lite</strong>) इमेज, वीडियो व PDF फाइल्स का विश्लेषण करता है।
          </p>

          {/* Masked Key Status Display */}
          <div className="p-2.5 rounded-xl bg-[#08090C] border border-[#262935] flex items-center justify-between text-xs">
            <div className="space-y-0.5">
              <span
                className={`text-[10px] font-bold flex items-center gap-1 ${
                  settings.themeAccent === 'amber'
                    ? 'text-orange-400'
                    : settings.themeAccent === 'cyan'
                    ? 'text-cyan-400'
                    : settings.themeAccent === 'emerald'
                    ? 'text-emerald-400'
                    : 'text-violet-400'
                }`}
              >
                <span>🔒</span>
                <span>
                  {hasConfiguredCustomGeminiKey
                    ? 'कस्टम Gemini Key कॉन्फ़िगर है'
                    : internalKeyStatus?.geminiConfigured
                    ? 'सर्वर Environment Key कॉन्फ़िगर है'
                    : 'Gemini API Key दर्ज करें'}
                </span>
              </span>
              <div className="font-mono text-xs text-slate-500 tracking-widest select-none">
                ••••••••••••••••••••••••••••••••
              </div>
            </div>
            {hasConfiguredCustomGeminiKey && (
              <button
                type="button"
                onClick={handleRemoveGeminiKey}
                className="px-2 py-1 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/40 text-[10px] text-rose-300 font-semibold transition-colors"
                title="कस्टम कुंजी हटाएं"
              >
                Reset
              </button>
            )}
          </div>

          {/* Editable Manual Input Field */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-400">
              कस्टम Gemini API Key (वैकल्पिक ओवरराइड):
            </label>
            <div className="flex items-center gap-2">
              <div
                className={`flex-1 relative bg-[#08090C] border border-[#262935] rounded-xl px-3 py-2 flex items-center ${
                  settings.themeAccent === 'amber'
                    ? 'focus-within:border-orange-500'
                    : settings.themeAccent === 'cyan'
                    ? 'focus-within:border-cyan-500'
                    : settings.themeAccent === 'emerald'
                    ? 'focus-within:border-emerald-500'
                    : 'focus-within:border-violet-500'
                }`}
              >
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder="AIza... या AQ... Key दर्ज करें"
                  autoComplete="off"
                  spellCheck="false"
                  className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-600 focus:outline-none font-mono"
                />
                {apiKeyInput && (
                  <button
                    type="button"
                    onClick={handleToggleShowKey}
                    className="p-1 text-slate-400 hover:text-slate-200 ml-1"
                    title={showKey ? 'छिपाएं' : 'देखें'}
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5 text-amber-400" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleSaveGeminiKey}
                className={`px-3 py-2 rounded-xl font-bold text-xs shadow-md transition-all flex items-center gap-1 active:scale-95 flex-shrink-0 cursor-pointer ${
                  settings.themeAccent === 'amber'
                    ? 'bg-orange-600 hover:bg-orange-500 text-white'
                    : settings.themeAccent === 'cyan'
                    ? 'bg-cyan-600 hover:bg-cyan-500 text-slate-950'
                    : settings.themeAccent === 'emerald'
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    : 'bg-violet-600 hover:bg-violet-500 text-white'
                }`}
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
            </div>
            {keySaveMessage && (
              <p className="text-[11px] text-emerald-300 font-medium animate-fadeIn">
                {keySaveMessage}
              </p>
            )}
          </div>

          {/* Dedicated Real-Time Ping Button */}
          <div className="pt-1">
            <button
              type="button"
              onClick={handlePingGemini}
              disabled={geminiPingResult.status === 'loading'}
              className={`w-full py-2 px-3 rounded-xl bg-[#08090C] border text-xs font-semibold flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 cursor-pointer ${
                settings.themeAccent === 'amber'
                  ? 'border-orange-500/40 hover:bg-orange-950/30 text-orange-300'
                  : settings.themeAccent === 'cyan'
                  ? 'border-cyan-500/40 hover:bg-cyan-950/30 text-cyan-300'
                  : settings.themeAccent === 'emerald'
                  ? 'border-emerald-500/40 hover:bg-emerald-950/30 text-emerald-300'
                  : 'border-violet-500/40 hover:bg-violet-950/30 text-violet-300'
              }`}
            >
              <Activity className={`w-3.5 h-3.5 ${geminiPingResult.status === 'loading' ? 'animate-spin' : ''}`} />
              <span>
                {geminiPingResult.status === 'loading'
                  ? 'Gemini पिंग जांच जारी...'
                  : geminiPingResult.message || '⚡ Test Gemini API (Real-Time Ping)'}
              </span>
            </button>
          </div>
        </div>

        {/* ============================================================== */}
        {/* Section 2: Groq API Key Dual-Input & Health Check             */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-orange-500/30 space-y-3 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Key className="w-4 h-4 text-orange-400 shrink-0" />
              <span>Groq API Key (Reasoning & Voice)</span>
            </div>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-md border whitespace-nowrap ${groqBadge.className}`}
            >
              {groqBadge.label}
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Groq API द्वारा <strong className="text-orange-300">gpt-oss-120b</strong> (हेवी रीज़निंग), <strong className="text-amber-300">qwen3.8-27b</strong> (कोडिंग व विज़न) व <strong className="text-cyan-300">whisper-large-v3</strong> (वॉइस STT) संचालित होते हैं।
          </p>

          {/* Masked Groq Key Status Display */}
          <div className="p-2.5 rounded-xl bg-[#08090C] border border-[#262935] flex items-center justify-between text-xs">
            <div className="space-y-0.5">
              <span className="text-[10px] font-bold text-orange-400 flex items-center gap-1">
                <span>⚡</span>
                <span>
                  {hasConfiguredCustomGroqKey
                    ? 'कस्टम Groq Key कॉन्फ़िगर है'
                    : internalKeyStatus?.groqConfigured
                    ? 'सर्वर Environment Key कॉन्फ़िगर है'
                    : 'कुंजी दर्ज करें या अन्य प्रोवाइडर का उपयोग करें'}
                </span>
              </span>
              <div className="font-mono text-xs text-slate-500 tracking-widest select-none">
                ••••••••••••••••••••••••••••••••
              </div>
            </div>
            {hasConfiguredCustomGroqKey && (
              <button
                type="button"
                onClick={handleRemoveGroqKey}
                className="px-2 py-1 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/40 text-[10px] text-rose-300 font-semibold transition-colors"
                title="कस्टम कुंजी हटाएं"
              >
                Reset
              </button>
            )}
          </div>

          {/* Editable Manual Input Field */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-400">
              कस्टम Groq API Key (वैकल्पिक ओवरराइड):
            </label>
            <div className="flex items-center gap-2">
              <div className="flex-1 relative bg-[#08090C] border border-[#262935] focus-within:border-orange-500 rounded-xl px-3 py-2 flex items-center">
                <input
                  type={showGroqKey ? 'text' : 'password'}
                  value={groqKeyInput}
                  onChange={(e) => setGroqKeyInput(e.target.value)}
                  placeholder="gsk_... Groq Key दर्ज करें"
                  autoComplete="off"
                  spellCheck="false"
                  className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-600 focus:outline-none font-mono"
                />
                {groqKeyInput && (
                  <button
                    type="button"
                    onClick={handleToggleShowGroqKey}
                    className="p-1 text-slate-400 hover:text-slate-200 ml-1"
                    title={showGroqKey ? 'छिपाएं' : 'देखें'}
                  >
                    {showGroqKey ? <EyeOff className="w-3.5 h-3.5 text-orange-400" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleSaveGroqKey}
                className="px-3 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-xs shadow-md transition-all flex items-center gap-1 active:scale-95 flex-shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
            </div>
            {groqKeySaveMessage && (
              <p className="text-[11px] text-orange-300 font-medium animate-fadeIn">
                {groqKeySaveMessage}
              </p>
            )}
          </div>

          {/* Dedicated Real-Time Ping Button */}
          <div className="pt-1">
            <button
              type="button"
              onClick={handlePingGroq}
              disabled={groqPingResult.status === 'loading'}
              className="w-full py-2 px-3 rounded-xl bg-[#08090C] border border-orange-500/40 hover:bg-orange-950/30 text-xs text-orange-300 font-semibold flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
            >
              <Activity className={`w-3.5 h-3.5 text-orange-400 ${groqPingResult.status === 'loading' ? 'animate-spin' : ''}`} />
              <span>
                {groqPingResult.status === 'loading'
                  ? 'Groq पिंग जांच जारी...'
                  : groqPingResult.message || '⚡ Test Groq API (Real-Time Ping)'}
              </span>
            </button>
          </div>
        </div>

        {/* ============================================================== */}
        {/* Section 2B: NVIDIA NIM & Riva Core (Server-Managed Status Only) */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-lime-500/30 space-y-3 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Cpu className="w-4 h-4 text-lime-400 shrink-0" />
              <span>NVIDIA NIM & Riva Core (Chat, Vision, Flux & Voice)</span>
            </div>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-md border whitespace-nowrap ${nvidiaBadge.className}`}
            >
              {nvidiaBadge.label}
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Groq के बाद <strong className="text-lime-300">Nemotron / Mistral / Kimi</strong> कन्वर्सेशन व विज़न (VLMs), <strong className="text-emerald-300">Flux Diffusion</strong> इमेज, और <strong className="text-cyan-300">Riva gRPC Magpie/Parakeet</strong> वॉइस इंजन सर्वर-सिक्योर एनवायरनमेंट से चलते हैं।
          </p>

          <button
            type="button"
            onClick={handlePingNvidia}
            disabled={nvidiaPingResult.status === 'loading'}
            className="w-full py-2 px-3 min-h-[42px] rounded-xl bg-[#08090C] border border-lime-500/40 hover:bg-lime-950/30 text-xs text-lime-300 font-semibold flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            <Activity className={`w-3.5 h-3.5 text-lime-400 ${nvidiaPingResult.status === 'loading' ? 'animate-spin' : ''}`} />
            <span>
              {nvidiaPingResult.status === 'loading'
                ? 'NVIDIA NIM पिंग जांच जारी...'
                : nvidiaPingResult.message || '⚡ Test NVIDIA NIM & Riva (Real-Time Ping)'}
            </span>
          </button>
        </div>

        {/* ============================================================== */}
        {/* Section 2C: Cloudflare Workers AI (Image Primary + 4th Chat)   */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-amber-500/30 space-y-3 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Globe className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Cloudflare Workers AI (Flux.2, Gemma 4 & Llama 4)</span>
            </div>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-md border whitespace-nowrap ${cfBadge.className}`}
            >
              {cfBadge.label}
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Primary Image Engine (<strong className="text-amber-300">FLUX.2 Klein 9B / 4B / Dev, Schnell, Leonardo Phoenix</strong>) और 4th-tier Chat/Vision Fallback (<strong className="text-cyan-300">Gemma 4 26B, Qwen 3.8 27B, GPT-OSS 120B/20B, Kimi K2.6, GLM 5.2, QwQ</strong>) — Free Tier 10,000 Neurons/Day।
          </p>

          {/* Masked Credentials Status Display */}
          <div className="p-2.5 rounded-xl bg-[#08090C] border border-[#262935] flex items-center justify-between text-xs">
            <div className="space-y-0.5 min-w-0">
              <span className="text-[10px] font-bold text-amber-400 flex items-center gap-1">
                <span>☁️</span>
                <span>
                  {hasConfiguredCustomCloudflare
                    ? `कस्टम Account कॉन्फ़िगर है (${settings.cloudflareAccountId?.slice(0, 6)}••••)`
                    : internalKeyStatus?.cloudflareConfigured
                    ? 'सर्वर Environment क्रेडेंशियल कॉन्फ़िगर हैं'
                    : 'Account ID और API Token दर्ज करें'}
                </span>
              </span>
              <div className="font-mono text-xs text-slate-500 tracking-widest select-none">
                ••••••••••••••••••••••••••••••••
              </div>
            </div>
            {(hasConfiguredCustomCloudflare || settings.cloudflareAccountId || settings.cloudflareApiToken) && (
              <button
                type="button"
                onClick={handleRemoveCloudflareCreds}
                className="px-2.5 py-1.5 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/40 text-[10px] text-rose-300 font-semibold transition-colors cursor-pointer shrink-0"
                title="कस्टम Cloudflare क्रेडेंशियल हटाएं"
              >
                Reset
              </button>
            )}
          </div>

          {/* Account ID + API Token Inputs */}
          <div className="space-y-2">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-slate-400">
                Cloudflare Account ID:
              </label>
              <input
                type="text"
                value={cfAccountIdInput}
                onChange={(e) => setCfAccountIdInput(e.target.value)}
                placeholder={
                  settings.cloudflareAccountId
                    ? `सक्रिय: ${settings.cloudflareAccountId.slice(0, 8)}•••••••• (बदलने के लिए लिखें)`
                    : '32-char Cloudflare Account ID दर्ज करें'
                }
                autoComplete="off"
                spellCheck="false"
                className="w-full bg-[#08090C] border border-[#262935] focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-600 focus:outline-none font-mono"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-slate-400">
                Cloudflare Workers AI API Token:
              </label>
              <div className="flex items-center gap-2">
                <div className="flex-1 relative bg-[#08090C] border border-[#262935] focus-within:border-amber-500 rounded-xl px-3 py-2 flex items-center">
                  <input
                    type={showCfToken ? 'text' : 'password'}
                    value={cfApiTokenInput}
                    onChange={(e) => setCfApiTokenInput(e.target.value)}
                    placeholder="cfut_... API Token दर्ज करें"
                    autoComplete="off"
                    spellCheck="false"
                    className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-600 focus:outline-none font-mono"
                  />
                  {cfApiTokenInput && (
                    <button
                      type="button"
                      onClick={handleToggleShowCfToken}
                      className="p-1 text-slate-400 hover:text-slate-200 ml-1"
                      title={showCfToken ? 'छिपाएं' : 'देखें'}
                    >
                      {showCfToken ? <EyeOff className="w-3.5 h-3.5 text-amber-400" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleSaveCloudflareCreds}
                  className="px-3 py-2 min-h-[40px] rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-xs shadow-md transition-all flex items-center gap-1 active:scale-95 flex-shrink-0 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
              </div>
            </div>

            {cfSaveMessage && (
              <p className="text-[11px] text-amber-300 font-medium animate-fadeIn">
                {cfSaveMessage}
              </p>
            )}
          </div>

          {/* Dedicated Real-Time Ping Button */}
          <div className="pt-1">
            <button
              type="button"
              onClick={handlePingCloudflare}
              disabled={cfPingResult.status === 'loading'}
              className="w-full py-2 px-3 min-h-[42px] rounded-xl bg-[#08090C] border border-amber-500/40 hover:bg-amber-950/30 text-xs text-amber-300 font-semibold flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <Activity className={`w-3.5 h-3.5 text-amber-400 ${cfPingResult.status === 'loading' ? 'animate-spin' : ''}`} />
              <span>
                {cfPingResult.status === 'loading'
                  ? 'Cloudflare Workers AI पिंग जांच जारी...'
                  : cfPingResult.message || '⚡ Test Cloudflare Workers AI (Real-Time Ping)'}
              </span>
            </button>
          </div>
        </div>

        {/* ============================================================== */}
        {/* Section 2D: OpenRouter API (5th Priority Free Provider)          */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-violet-500/30 space-y-3 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Globe className="w-4 h-4 text-violet-400 shrink-0" />
              <span>OpenRouter API (5th Tier Free Fallback)</span>
            </div>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-md border whitespace-nowrap ${openrouterBadge.className}`}
            >
              {openrouterBadge.label}
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            OpenRouter free-tier models (<strong className="text-violet-300">openrouter/free, Gemma 4, Nemotron 3.5 Super VL, Flint v1.1, Muse Ember 1.1</strong>) provide an ultimate 5th-tier fallback for chat, coding, and vision.
          </p>

          <div className="p-2.5 rounded-xl bg-[#08090C] border border-[#262935] flex items-center justify-between text-xs">
            <div className="space-y-0.5">
              <span className="text-[10px] font-bold text-violet-400 flex items-center gap-1">
                <span>🌐</span>
                <span>
                  {hasConfiguredCustomOpenrouterKey
                    ? 'कस्टम OpenRouter Key कॉन्फ़िगर है'
                    : internalKeyStatus?.openrouterConfigured
                    ? 'सर्वर Environment Key कॉन्फ़िगर है'
                    : 'वैकल्पिक OpenRouter API Key दर्ज करें'}
                </span>
              </span>
              <div className="font-mono text-xs text-slate-500 tracking-widest select-none">
                ••••••••••••••••••••••••••••••••
              </div>
            </div>
            {hasConfiguredCustomOpenrouterKey && (
              <button
                type="button"
                onClick={handleRemoveOpenrouterKey}
                className="px-2 py-1 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/40 text-[10px] text-rose-300 font-semibold transition-colors cursor-pointer"
                title="कस्टम कुंजी हटाएं"
              >
                Reset
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-400">
              कस्टम OpenRouter API Key (वैकल्पिक):
            </label>
            <div className="flex items-center gap-2">
              <div className="flex-1 relative bg-[#08090C] border border-[#262935] focus-within:border-violet-500 rounded-xl px-3 py-2 flex items-center">
                <input
                  type={showOpenrouterKey ? 'text' : 'password'}
                  value={openrouterKeyInput}
                  onChange={(e) => setOpenrouterKeyInput(e.target.value)}
                  placeholder="sk-or-v1-... OpenRouter Key दर्ज करें"
                  autoComplete="off"
                  spellCheck="false"
                  className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-600 focus:outline-none font-mono"
                />
                {openrouterKeyInput && (
                  <button
                    type="button"
                    onClick={handleToggleShowOpenrouterKey}
                    className="p-1 text-slate-400 hover:text-slate-200 ml-1 cursor-pointer"
                    title={showOpenrouterKey ? 'छिपाएं' : 'देखें'}
                  >
                    {showOpenrouterKey ? <EyeOff className="w-3.5 h-3.5 text-violet-400" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleSaveOpenrouterKey}
                className="px-3 py-2 min-h-[40px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs shadow-md transition-all flex items-center gap-1 active:scale-95 flex-shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
            </div>
            {openrouterKeySaveMessage && (
              <p className="text-[11px] text-violet-300 font-medium animate-fadeIn">
                {openrouterKeySaveMessage}
              </p>
            )}
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={handlePingOpenrouter}
              disabled={openrouterPingResult.status === 'loading'}
              className="w-full py-2 px-3 min-h-[42px] rounded-xl bg-[#08090C] border border-violet-500/40 hover:bg-violet-950/30 text-xs text-violet-300 font-semibold flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <Activity className={`w-3.5 h-3.5 text-violet-400 ${openrouterPingResult.status === 'loading' ? 'animate-spin' : ''}`} />
              <span>
                {openrouterPingResult.status === 'loading'
                  ? 'OpenRouter पिंग जांच जारी...'
                  : openrouterPingResult.message || '⚡ Test OpenRouter API (Real-Time Ping)'}
              </span>
            </button>
          </div>
        </div>

        {/* ============================================================== */}
        {/* Section 2E: Sarvam AI (6th Pillar - Indic LLM, STT & Bulbul)   */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-emerald-500/30 space-y-4 shadow-lg shadow-emerald-950/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Sarvam AI (6th Pillar — Indic LLMs, Saaras STT & Bulbul TTS)</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-emerald-300">
                Tier 6 Pillar
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 font-medium">
                12+ Indic Languages
              </span>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Sarvam AI (<strong className="text-emerald-300">sarvam-105b, sarvam-105b-conversations, Saaras v4 STT, Bulbul v3 TTS</strong>)
            भारतीय भाषाओं (हिंदी, हिंग्लिश, तमिल, तेलुगु, बंगाली आदि) में उच्च-सटीक प्राकृतिक संवाद और आवाज़ संश्लेषण प्रदान करता है।
          </p>

          <div className="flex items-center justify-between p-3 rounded-xl bg-[#08090C] border border-[#262935] text-xs gap-2">
            <span className="text-slate-300">Sarvam AI कॉन्फ़िगरेशन स्थिति:</span>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-md border whitespace-nowrap ${sarvamBadge.className}`}
            >
              {sarvamBadge.label}
            </span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="sarvam-key-input" className="font-semibold text-slate-300">
                कस्टम Sarvam API Key (वैकल्पिक):
              </label>
              {(hasConfiguredCustomSarvamKey || settings.sarvamApiKey) && (
                <button
                  type="button"
                  onClick={handleRemoveSarvamKey}
                  className="text-rose-400 hover:text-rose-300 text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>हटाएं (Reset)</span>
                </button>
              )}
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  id="sarvam-key-input"
                  type={showSarvamKey ? 'text' : 'password'}
                  value={sarvamKeyInput}
                  onChange={(e) => setSarvamKeyInput(e.target.value)}
                  placeholder={
                    settings.sarvamApiKey
                      ? `सक्रिय: ${settings.sarvamApiKey.slice(0, 6)}•••••••• (बदलने के लिए लिखें)`
                      : internalKeyStatus?.sarvamHint
                      ? `सर्वर पर सक्रिय: ${internalKeyStatus.sarvamHint}`
                      : 'sk_... Sarvam Subscription Key दर्ज करें'
                  }
                  className="w-full bg-[#08090C] border border-[#262935] focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none transition-colors font-mono pr-9"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  onClick={toggleShowSarvamKey}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors cursor-pointer"
                  title={showSarvamKey ? 'Hide key' : 'Show key'}
                >
                  {showSarvamKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>

              <button
                type="button"
                onClick={handleSaveSarvamKey}
                className="px-3 py-2 min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md transition-all flex items-center gap-1 active:scale-95 flex-shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
            </div>
            {sarvamKeySaveMessage && (
              <p className="text-[11px] text-emerald-300 font-medium animate-fadeIn">
                {sarvamKeySaveMessage}
              </p>
            )}
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={handlePingSarvam}
              disabled={sarvamPingResult.status === 'loading'}
              className="w-full py-2 px-3 min-h-[42px] rounded-xl bg-[#08090C] border border-emerald-500/40 hover:bg-emerald-950/30 text-xs text-emerald-300 font-semibold flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <Activity className={`w-3.5 h-3.5 text-emerald-400 ${sarvamPingResult.status === 'loading' ? 'animate-spin' : ''}`} />
              <span>
                {sarvamPingResult.status === 'loading'
                  ? 'Sarvam AI पिंग जांच जारी...'
                  : sarvamPingResult.message || '⚡ Test Sarvam AI (Real-Time Ping)'}
              </span>
            </button>
          </div>
        </div>

        {/* Section 3: Model List (मॉडल लिस्ट)                           */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-4 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Cpu className="w-4 h-4 text-violet-400 shrink-0" />
              <span>मॉडल लिस्ट (Model List)</span>
            </div>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {selectorSummary.listed} Listed · {selectorSummary.verified} Verified · {selectorSummary.configured} Configured · {selectorSummary.unavailable} Unavailable · {SPECIALIZED_SYSTEM_MODELS.length} Background
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            अपनी प्राथमिकता के अनुसार प्राथमिक मॉडल चुनें, या ऑटो-कास्केड चुनें। नीचे प्रत्येक मॉडल की वास्तविक स्थिति (Listed / Credentials Configured / Health Verified / Temporarily Unavailable) दिखाई गई है।
          </p>

          {/* Compact Routing Cascade Summary Strip */}
          <div className="rounded-xl bg-[#08090C] border border-[#262935] divide-y divide-[#1b1f2a] text-[11px]">
            <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-slate-400 font-medium">Chat, Coding & Docs</span>
              <span className="font-mono text-slate-200">Groq → NVIDIA → Gemini → Cloudflare → OpenRouter → Sarvam</span>
            </div>
            <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-slate-400 font-medium">Indian Regional Priority</span>
              <span className="font-mono text-emerald-300">Sarvam (105B / Saaras / Bulbul) → Groq → NVIDIA → Gemini</span>
            </div>
            <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-slate-400 font-medium">Vision (Image Analysis)</span>
              <span className="font-mono text-slate-200">Groq → NVIDIA → Gemini → Cloudflare → OpenRouter</span>
            </div>
            <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-slate-400 font-medium">Image Gen & Strict Edit</span>
              <span className="font-mono text-amber-300">Cloudflare → NVIDIA → Gemini</span>
            </div>
          </div>

          {/* User-Selectable Thinking Level Control Panel for all models */}
          <div className="pt-2 border-t border-[#1e2230] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">
                रीज़निंग थिंकिंग लेवल (Reasoning Depth)
              </span>
              <span className="text-[11px] font-mono text-violet-300 font-semibold">
                {settings.thinkingLevel || 'MEDIUM'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {settings.primaryModel === 'gemini-helium'
                ? 'Gemini Helium के लिए सभी 5 थिंकिंग लेवल (Minimal → X-High, डिफ़ॉल्ट High) सक्रिय हैं:'
                : 'Gemini Helium, Gemini 4 Hydrogen व समर्थित मॉडल्स के लिए तर्क की गहराई खुद चुनें:'}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-1">
              {[
                { id: 'MINIMAL', label: 'Minimal', desc: 'Fastest (Helium)' },
                { id: 'LOW', label: 'Low', desc: 'Low latency' },
                { id: 'MEDIUM', label: 'Medium', desc: 'Balanced' },
                { id: 'HIGH', label: 'High', desc: 'Default (Helium)' },
                { id: 'XHIGH', label: 'X-High', desc: 'Max reasoning' },
              ].map((lvl) => {
                const isLvlActive = (settings.thinkingLevel || (settings.primaryModel === 'gemini-helium' ? 'HIGH' : 'MEDIUM')) === lvl.id;
                return (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => onUpdateSettings({ thinkingLevel: lvl.id as any })}
                    className={`min-h-[44px] p-2 rounded-lg border text-center transition-all cursor-pointer ${
                      isLvlActive
                        ? 'bg-violet-950/80 border-violet-500 text-white font-bold shadow-sm'
                        : 'bg-[#08090C] border-[#262935] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div className="text-xs font-mono font-bold">{lvl.label}</div>
                    <div className="text-[10px] text-slate-500 truncate">{lvl.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Provider Filter Tabs for User-Selectable Models */}
          <div className="pt-2 border-t border-[#1e2230] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-300">
                प्रोवाइडर फ़िल्टर (Provider Filter)
              </span>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {(() => {
                  const selectable = AVAILABLE_MODELS.filter((m) => !m.backgroundOnly && m.userSelectableInChat !== false);
                  return modelTierFilter === 'all'
                    ? `${selectable.length} models`
                    : `${selectable.filter((m) => m.tier === modelTierFilter).length} models`;
                })()}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(() => {
                const selectable = AVAILABLE_MODELS.filter((m) => !m.backgroundOnly && m.userSelectableInChat !== false);
                return (
                  [
                    { id: 'all', label: 'All', count: selectable.length },
                    { id: 'hybrid', label: 'Auto', count: selectable.filter((m) => m.tier === 'hybrid').length },
                    { id: 'groq', label: 'Groq', count: selectable.filter((m) => m.tier === 'groq').length },
                    { id: 'nvidia', label: 'NVIDIA', count: selectable.filter((m) => m.tier === 'nvidia').length },
                    { id: 'gemini', label: 'Gemini', count: selectable.filter((m) => m.tier === 'gemini').length },
                    { id: 'cloudflare', label: 'Cloudflare', count: selectable.filter((m) => m.tier === 'cloudflare').length },
                    { id: 'openrouter', label: 'OpenRouter', count: selectable.filter((m) => m.tier === 'openrouter').length },
                    { id: 'sarvam', label: 'Sarvam AI', count: selectable.filter((m) => m.tier === 'sarvam').length },
                  ] as const
                ).map((tab) => {
                  const isActiveTab = modelTierFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setModelTierFilter(tab.id)}
                      className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                        isActiveTab
                          ? 'bg-slate-100 text-slate-950 border-slate-100 font-semibold'
                          : 'bg-[#08090C] border-[#262935] text-slate-300 hover:border-slate-500 hover:text-white'
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  );
                });
              })()}
            </div>
          </div>

          {/* Categorized User-Selectable Models (Chat, Reasoning, Coding) */}
          <div className="space-y-4">
            {(
              [
                { key: 'chat', title: '1. Chat Models (चैट व मल्टीमॉडल)' },
                { key: 'reasoning', title: '2. Reasoning Models (गहन तर्क व विश्लेषण)' },
                { key: 'coding', title: '3. Coding Models (प्रोग्रामिंग व डीबगिंग)' },
              ] as const
            ).map((group) => {
              const items = AVAILABLE_MODELS.filter(
                (m) => !m.backgroundOnly && m.userSelectableInChat !== false && m.category === group.key && (modelTierFilter === 'all' || m.tier === modelTierFilter)
              );
              if (items.length === 0) return null;
              return (
                <div key={group.key} className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      {group.title}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">{items.length}</span>
                  </div>
                  <div className="rounded-xl bg-[#08090C] border border-[#262935] divide-y divide-[#1b1f2a] overflow-hidden">
                    {items.map((m) => {
                      const isSelected = (settings.primaryModel || 'auto') === m.id;
                      const selectedRowBg =
                        settings.themeAccent === 'amber'
                          ? 'bg-orange-950/40'
                          : settings.themeAccent === 'cyan'
                          ? 'bg-cyan-950/40'
                          : settings.themeAccent === 'emerald'
                          ? 'bg-emerald-950/40'
                          : 'bg-violet-950/40';
                      const selectedDotStyle =
                        settings.themeAccent === 'amber'
                          ? 'bg-orange-400'
                          : settings.themeAccent === 'cyan'
                          ? 'bg-cyan-400'
                          : settings.themeAccent === 'emerald'
                          ? 'bg-emerald-400'
                          : 'bg-violet-400';
                      const tierTextClass =
                        m.tier === 'groq'
                          ? 'text-orange-300'
                          : m.tier === 'nvidia'
                          ? 'text-lime-300'
                          : m.tier === 'gemini'
                          ? 'text-cyan-300'
                          : m.tier === 'cloudflare'
                          ? 'text-amber-300'
                          : m.tier === 'openrouter'
                          ? 'text-violet-300'
                          : 'text-emerald-300';
                      const tierLabel =
                        m.tier === 'hybrid' ? 'AUTO' : m.tier.toUpperCase();
                      const modelStatus = resolveSelectableModelStatus(m, selectorStatusContext);
                      const originLabel =
                        m.modelOrigin === 'sarvam-native'
                          ? 'Sarvam Native'
                          : m.modelOrigin === 'hosted-open-weight'
                          ? 'Hosted Open-Weight'
                          : null;

                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onUpdateSettings({ primaryModel: m.id })}
                          className={`w-full min-h-[48px] px-3 py-2.5 text-left transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                            isSelected ? selectedRowBg : 'hover:bg-[#131620]'
                          } ${modelStatus.temporarilyUnavailable && !isSelected ? 'opacity-85' : ''}`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full flex-shrink-0 ${
                                  isSelected
                                    ? selectedDotStyle
                                    : modelStatus.healthVerified
                                    ? 'bg-emerald-400'
                                    : modelStatus.credentialsConfigured
                                    ? 'bg-sky-400'
                                    : 'bg-slate-600'
                                }`}
                              />
                              <span className="text-xs font-semibold text-slate-100 font-mono truncate">
                                {m.name}
                              </span>
                              {originLabel && (
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300 shrink-0">
                                  {originLabel}
                                </span>
                              )}
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              )}
                            </div>
                            <p className="text-[11px] text-slate-400 mt-0.5 ml-4 truncate">
                              {m.desc}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded border whitespace-nowrap ${modelStatus.badgeClassName}`}
                              title={modelStatus.subLabel}
                            >
                              {modelStatus.badgeLabel}
                            </span>
                            <span
                              className={`text-[10px] font-mono font-semibold uppercase whitespace-nowrap ${tierTextClass}`}
                            >
                              {tierLabel}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Isolated Internal & Specialized Pipelines (Categories 4-8) */}
          <div className="pt-3 border-t border-[#1e2230] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-xs font-bold text-slate-100">
                  विशेषीकृत व बैकग्राउंड मॉडल्स (Categories 4–8)
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Image Gen/Edit, Voice/Live, Security Guardrails, STT और Embeddings — चैट मॉडल पिकर से अलग।
                </p>
              </div>
              <span className="text-[11px] font-mono text-emerald-400 whitespace-nowrap shrink-0">
                Chat Picker Isolated
              </span>
            </div>

            {/* Category Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { cat: 'all', label: 'All', count: SPECIALIZED_SYSTEM_MODELS.length },
                  {
                    cat: 'image',
                    label: '4. Image',
                    count: SPECIALIZED_SYSTEM_MODELS.filter((s) => s.category === 'image').length,
                  },
                  {
                    cat: 'voice-live',
                    label: '5. Voice & Live',
                    count: SPECIALIZED_SYSTEM_MODELS.filter((s) => s.category === 'voice-live').length,
                  },
                  {
                    cat: 'background-security',
                    label: '6. Security & OCR',
                    count: SPECIALIZED_SYSTEM_MODELS.filter((s) => s.category === 'background-security').length,
                  },
                  {
                    cat: 'speech-processing',
                    label: '7. Speech STT',
                    count: SPECIALIZED_SYSTEM_MODELS.filter((s) => s.category === 'speech-processing').length,
                  },
                  {
                    cat: 'embedding',
                    label: '8. Embeddings',
                    count: SPECIALIZED_SYSTEM_MODELS.filter((s) => s.category === 'embedding').length,
                  },
                ] as const
              ).map((tab) => {
                const isActiveCat = specializedCatFilter === tab.cat;
                return (
                  <button
                    key={tab.cat}
                    type="button"
                    onClick={() => setSpecializedCatFilter(tab.cat)}
                    className={`min-h-[40px] px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      isActiveCat
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                        : 'bg-[#08090C] border-[#262935] text-slate-400 hover:border-slate-500 hover:text-slate-200'
                    }`}
                  >
                    {tab.label} ({tab.count})
                  </button>
                );
              })}
            </div>

            {/* Clean Stacked Two-Line Rows (Zero Text Collision) */}
            <div className="max-h-96 overflow-y-auto overscroll-y-contain rounded-xl bg-[#08090C] border border-[#262935] divide-y divide-[#1b1f2a]">
              {SPECIALIZED_SYSTEM_MODELS.filter(
                (item) => specializedCatFilter === 'all' || item.category === specializedCatFilter
              ).map((item) => {
                const providerColor = item.provider.includes('Cloudflare')
                  ? 'text-amber-300'
                  : item.provider.includes('NVIDIA')
                  ? 'text-lime-300'
                  : item.provider.includes('Groq')
                  ? 'text-orange-300'
                  : 'text-cyan-300';
                const catLabel =
                  item.category === 'image'
                    ? '4. Image'
                    : item.category === 'voice-live'
                    ? '5. Voice'
                    : item.category === 'background-security'
                    ? '6. Security'
                    : item.category === 'speech-processing'
                    ? '7. Speech'
                    : '8. Embedding';
                return (
                  <div key={item.id} className="px-3 py-2.5 space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <span className="text-xs font-semibold text-slate-100 truncate">
                        {item.name}
                      </span>
                      <span className="text-[11px] font-mono whitespace-nowrap shrink-0">
                        <span className={providerColor}>{item.provider}</span>
                        <span className="text-slate-600 mx-1">·</span>
                        <span className="text-slate-400">{catLabel}</span>
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-cyan-400 break-all">
                      {item.id}
                    </div>
                    <div className="text-[11px] text-slate-400 leading-snug">
                      {item.desc}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Central API Health Manager & ChromaDB Persistence Panel */}
          <div className="pt-3 border-t border-[#1e2230] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-300">
                <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
                <span>Central API Health & ChromaDB Status</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => void refreshHealthManager(true)}
                  disabled={isLoadingHealth}
                  className="min-h-[38px] px-2.5 py-1 rounded-lg bg-[#08090C] border border-[#262935] hover:border-slate-500 text-[11px] text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoadingHealth ? 'animate-spin' : ''}`} />
                  <span>Sync</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleChromaDownload('snapshot')}
                  disabled={chromaDownloadStatus.kind !== null}
                  className="min-h-[38px] px-2.5 py-1 rounded-lg bg-cyan-950/70 border border-cyan-500/40 text-[11px] text-cyan-300 hover:bg-cyan-900 flex items-center gap-1 font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  title="Download full ChromaDB backup snapshot"
                >
                  {chromaDownloadStatus.kind === 'snapshot' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Download className="w-3 h-3" />
                  )}
                  <span>Backup JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleChromaDownload('primary')}
                  disabled={chromaDownloadStatus.kind !== null}
                  className="min-h-[38px] px-2.5 py-1 rounded-lg bg-[#08090C] border border-[#262935] text-[11px] text-slate-200 hover:border-cyan-500/40 flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  title="Download primary .chroma-vector-store.json"
                >
                  {chromaDownloadStatus.kind === 'primary' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Download className="w-3 h-3 text-emerald-400" />
                  )}
                  <span>Primary .json</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleChromaDownload('backup')}
                  disabled={chromaDownloadStatus.kind !== null}
                  className="min-h-[38px] px-2.5 py-1 rounded-lg bg-[#08090C] border border-[#262935] text-[11px] text-slate-200 hover:border-violet-500/40 flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  title="Download rollback .chroma-vector-store.json.bak"
                >
                  {chromaDownloadStatus.kind === 'backup' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Download className="w-3 h-3 text-violet-400" />
                  )}
                  <span>Store .bak</span>
                </button>
              </div>
            </div>

            {chromaDownloadStatus.message && (
              <div
                className={`p-2 rounded-lg text-[10px] font-medium border ${
                  chromaDownloadStatus.isError
                    ? 'bg-rose-950/50 border-rose-500/40 text-rose-300'
                    : 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                }`}
              >
                {chromaDownloadStatus.message}
              </div>
            )}

            {healthManagerData?.healthManager?.providers && (
              <div className="rounded-xl bg-[#08090C] border border-[#262935] divide-y divide-[#1b1f2a] overflow-hidden">
                {healthManagerData.healthManager.providers.map((p: any) => (
                  <div key={p.provider} className="px-3 py-2.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-200 truncate">
                        {p.displayName || p.provider}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        Auth: {p.authStatus} · Quota: {p.quotaStatus}
                        {p.lastErrorClass && p.lastErrorClass !== 'OK' ? ` · Err: ${p.lastErrorClass}` : ''}
                      </div>
                    </div>
                    <div className="font-mono text-right shrink-0 tabular-nums">
                      <div
                        className={
                          p.connectivity === 'connected'
                            ? 'text-emerald-400 font-semibold'
                            : p.connectivity === 'degraded'
                            ? 'text-amber-400 font-semibold'
                            : 'text-rose-400 font-semibold'
                        }
                      >
                        {p.connectivity}
                      </div>
                      <div className="text-[10px] text-slate-500">{p.rollingLatencyMs}ms</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {healthManagerData?.healthManager?.lastFallback && (
              <div className="px-3 py-2 rounded-lg bg-amber-950/30 border border-amber-500/30 text-[11px] text-amber-300 font-mono truncate">
                Last Fallback: {healthManagerData.healthManager.lastFallback.fromModel} → {healthManagerData.healthManager.lastFallback.toModel} ({healthManagerData.healthManager.lastFallback.errorClass})
              </div>
            )}

            {healthManagerData?.chromaDb && (
              <div className="px-3 py-2 rounded-lg bg-[#08090C] border border-[#262935] text-[11px] space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-200 font-semibold">
                  <span className="flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>ChromaDB Persistent Store</span>
                  </span>
                  <span className="font-mono text-emerald-400 tabular-nums">
                    {healthManagerData.chromaDb.totalVectors} vectors · {healthManagerData.chromaDb.latencyMs}ms
                  </span>
                </div>
                <div className="text-slate-500 font-mono truncate">
                  Path: {healthManagerData.chromaDb.persistPath || '.chroma-vector-store.json'}
                </div>
              </div>
            )}
          </div>

          {/* Tavily Search Grounding Toggle */}
          <div className="pt-2 border-t border-[#262935] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <span className="text-xs font-bold text-slate-200">नेटिव टेलवी सर्च (Native Tavily Search — API Credits | Default: OFF)</span>
                <p className="text-[10px] text-slate-500">
                  {settings.searchGrounding
                    ? 'ON: Tavily Search API सक्रिय है (क्रेडिट उपयोग होगा)'
                    : 'OFF: 0 Tavily Credits — मुफ़्त DuckDuckGo, Bing/Google News RSS, Yahoo Finance व CoinGecko सक्रिय हैं'}
                </p>
              </div>
            </div>
            <button
              onClick={() => onUpdateSettings({ searchGrounding: !settings.searchGrounding })}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-all shrink-0 cursor-pointer ${
                settings.searchGrounding
                  ? 'bg-emerald-500 text-slate-950 font-bold shadow-sm shadow-emerald-500/20'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {settings.searchGrounding ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>




        {/* ============================================================== */}
        {/* Section 3.7: Device Automation & Mobile Control Center          */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-indigo-500/30 space-y-3.5 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Smartphone className="w-4 h-4 text-indigo-400 shrink-0" />
              <span>डिवाइस ऑटोमेशन व फोन कंट्रोलर (Device Automation)</span>
            </div>
            <button
              type="button"
              onClick={() => setShowPhoneControls(true)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-500/40 text-indigo-300 font-bold text-xs flex items-center gap-1 transition-all active:scale-95 cursor-pointer shadow-md whitespace-nowrap"
            >
              <span>शेड खोलें</span>
            </button>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            यह अनुभाग डिवाइस की बैटरी स्थिति, चार्जिंग स्तर, लो-बैटरी (&lt;15%) बैकग्राउंड अलर्ट और फोन के क्लॉक, अलार्म, टाइमर तथा हार्डवेयर टॉगल की निगरानी व नियंत्रण प्रदान करता है।
          </p>

          {/* Dynamic Battery Widget with Power Saver Mode Toggle */}
          <BatteryStatusWidget
            themeAccent={settings.themeAccent}
            onOpenControls={() => setShowPhoneControls(true)}
          />
        </div>

        {/* ============================================================== */}
        {/* Section 4: Theme Converter (Preserving all 4 themes)            */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-3 shadow-lg">
          <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
            <Palette className="w-4 h-4 text-cyan-400" />
            <span>Theme Converter (थीम परिवर्तक)</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { id: 'violet' as ThemeAccent, name: 'Electric Violet', hex: '#8B5CF6', tag: 'Neon Luxury', activeBorder: 'border-violet-400 ring-1 ring-violet-500/40' },
              { id: 'amber' as ThemeAccent, name: 'Solar Amber', hex: '#F97316', tag: 'Mitra Style', activeBorder: 'border-orange-400 ring-1 ring-orange-500/40' },
              { id: 'cyan' as ThemeAccent, name: 'Cyber Cyan', hex: '#06B6D4', tag: 'Futuristic', activeBorder: 'border-cyan-400 ring-1 ring-cyan-500/40' },
              { id: 'emerald' as ThemeAccent, name: 'Emerald Matrix', hex: '#10B981', tag: 'Neon Green', activeBorder: 'border-emerald-400 ring-1 ring-emerald-500/40' },
            ].map((theme) => (
              <button
                key={theme.id}
                onClick={() => onUpdateSettings({ themeAccent: theme.id })}
                className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                  settings.themeAccent === theme.id
                    ? `bg-[#151821] ${theme.activeBorder} shadow-md`
                    : 'bg-[#08090C] border-[#262935] hover:border-slate-700'
                }`}
              >
                <div
                  className="w-5 h-5 rounded-full mx-auto mb-1.5 shadow-sm"
                  style={{ backgroundColor: theme.hex }}
                />
                <div className="text-xs font-bold text-slate-200">{theme.name}</div>
                <div className="text-[9px] text-slate-500">{theme.tag}</div>
              </button>
            ))}
          </div>
        </div>

        {/* ============================================================== */}
        {/* Section 5: App Branding Name                                   */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-3 shadow-lg">
          <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            <span>App Branding Name</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {BRAND_IDENTITIES.map((item) => {
              const activeThemeBorder =
                settings.themeAccent === 'violet'
                  ? 'border-violet-400'
                  : settings.themeAccent === 'amber'
                  ? 'border-orange-400'
                  : settings.themeAccent === 'emerald'
                  ? 'border-emerald-400'
                  : 'border-cyan-400';
              const isSelected = resolveActiveBrandIdentity(settings.appName).id === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onUpdateSettings({ appName: item.fullName })}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? `bg-[#151821] ${activeThemeBorder} text-white shadow-md`
                      : 'bg-[#08090C] border-[#262935] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold">{item.fullName}</span>
                    <span className="text-[10px] text-slate-400 font-mono">{item.englishName}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                    {item.taglineEn} ({item.taglineHi})
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* ============================================================== */}
        {/* Section 5b: "My Writing Style Twin" Voice Card                  */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-3 shadow-lg">
          <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
            <Sparkles className="w-4 h-4 text-cyan-400" />
            <span>✍️ My Writing Style Twin (लेखन शैली कार्ड)</span>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            अपनी पसंदीदा लेखन शैली (जैसे: औपचारिक, हिंग्लिश, संक्षिप्त, या विशिष्ट अभिवादन) यहाँ सेव करें। <strong className="text-slate-200">{resolveActiveBrandIdentity(settings.appName).fullName}</strong> ईमेल या संदेश ड्राफ्ट करते समय स्वतः आपकी इस शैली को अपनाएगा।
          </p>
          <textarea
            value={settings.writingStyleCard || ''}
            onChange={(e) => onUpdateSettings({ writingStyleCard: e.target.value })}
            placeholder="उदा. 'हमेशा 'नमस्ते' से शुरू करें, हिंग्लिश भाषा पसंद है, बहुत औपचारिक न हों, और अंत में 'सादर' लिखें।'"
            rows={3}
            className="w-full bg-[#08090C] border border-[#262935] focus:border-cyan-500/60 rounded-xl p-3 text-xs text-white placeholder:text-slate-600 outline-none resize-none leading-relaxed"
          />
        </div>

        {/* ============================================================== */}
        {/* Section 6: Gemini HD Voices & Speech Synthesis                 */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-3.5 shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Volume2 className="w-4 h-4 text-amber-400" />
              <span>Gemini HD आवाज़ें & स्पीच</span>
            </div>
            <button
              type="button"
              onClick={() => onUpdateSettings({ autoSpeak: !settings.autoSpeak })}
              className={`text-xs px-2.5 py-1 rounded-full font-semibold transition-colors cursor-pointer ${
                settings.autoSpeak
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'bg-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {settings.autoSpeak ? 'AUTO ON' : 'MANUAL'}
            </button>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            चैट में <strong className="text-slate-200">&apos;सुने&apos;</strong> बटन, ऑटो-स्पीक और <strong className="text-slate-200">{resolveActiveBrandIdentity(settings.appName).liveName}</strong> कॉल — तीनों में यही प्राकृतिक Gemini Neural HD आवाज़ बजेगी।
          </p>

          {/* Active Voice Banner & Speed Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[#08090C] border border-[#262935]">
            <div className="flex items-center gap-2 min-w-0">
              <div className="p-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 shrink-0">
                <Mic className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">
                  सक्रिय आवाज़: {activeVoiceProfile.id} ({activeVoiceProfile.tone})
                </div>
                <div className="text-[10px] text-slate-400 truncate">
                  {activeVoiceProfile.description}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {[
                { rate: 0.9, label: '0.9x' },
                { rate: 1.0, label: '1.0x' },
                { rate: 1.15, label: '1.15x' },
              ].map((opt) => (
                <button
                  key={opt.rate}
                  type="button"
                  onClick={() => onUpdateSettings({ speechRate: opt.rate })}
                  className={`px-2 py-1 rounded-lg text-[10px] font-mono font-semibold border transition-colors cursor-pointer ${
                    Math.abs((settings.speechRate || 1.0) - opt.rate) < 0.05
                      ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                      : 'bg-[#151821] border-[#262935] text-slate-400 hover:text-white'
                  }`}
                  title="बोलने की गति (Speech Speed)"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Provider & Gender Filter Tabs */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-semibold text-slate-300">
                पसंदीदा आवाज़ चुनें ({ALL_TTS_VOICE_PROFILES.length} Real Voices — Gemini + Sarvam Bulbul v3)
              </span>
              <div className="flex items-center gap-1">
                {(
                  [
                    { key: 'all', label: `सभी (${ALL_TTS_VOICE_PROFILES.length})` },
                    { key: 'gemini', label: `Gemini (${MITRA_VOICE_PROFILES.length})` },
                    { key: 'sarvam', label: `Sarvam v3 (${SARVAM_VOICE_PROFILES.length})` },
                  ] as const
                ).map((pTab) => (
                  <button
                    key={pTab.key}
                    type="button"
                    onClick={() => setVoiceProviderFilter(pTab.key)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition-colors cursor-pointer ${
                      voiceProviderFilter === pTab.key
                        ? pTab.key === 'sarvam'
                          ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                          : 'bg-cyan-500 text-slate-950 border-cyan-400'
                        : 'bg-[#08090C] border-[#262935] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {pTab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-1">
              {(
                [
                  { key: 'all', label: 'सभी' },
                  { key: 'female', label: 'महिला' },
                  { key: 'male', label: 'पुरुष' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setVoiceFilter(tab.key)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition-colors cursor-pointer ${
                    voiceFilter === tab.key
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-[#08090C] border-[#262935] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Combined Gemini HD + Sarvam Bulbul v3 Selector Grid */}
          <div
            data-testid="settings-voices-grid"
            className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-64 overflow-y-auto custom-scrollbar pr-0.5"
          >
            {ALL_TTS_VOICE_PROFILES.filter(
              (vp) =>
                (voiceProviderFilter === 'all' || (vp.provider || 'gemini') === voiceProviderFilter) &&
                (voiceFilter === 'all' || vp.gender === voiceFilter)
            ).map((vp) => {
              const vId = vp.id;
              const isSelected = activePreferredVoice === vId;
              const isPreviewing = previewingVoice === vId;
              const isSarvam = vp.provider === 'sarvam';
              return (
                <div
                  key={vp.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSelectPreferredVoice(vId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectPreferredVoice(vId);
                    }
                  }}
                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? isSarvam
                        ? 'bg-emerald-500/15 border-emerald-400/70 shadow-sm'
                        : 'bg-amber-500/15 border-amber-400/70 shadow-sm'
                      : 'bg-[#08090C] border-[#262935] hover:border-slate-500'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {isSelected && <Check className={`w-3 h-3 shrink-0 ${isSarvam ? 'text-emerald-400' : 'text-amber-400'}`} />}
                      <span className="text-xs font-bold text-white truncate">{isSarvam ? vp.name : vp.id}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${isSarvam ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-white/5 text-slate-300 border-white/10'}`}>
                        {isSarvam ? 'Sarvam v3' : vp.tone}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 truncate mt-0.5">{vp.description}</p>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => void handlePreviewVoice(vId, e)}
                    className={`px-2 py-1 rounded-lg border text-[10px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                      isPreviewing
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : 'bg-[#151821] border-[#262935] text-slate-300 hover:text-white hover:border-slate-500'
                    }`}
                    title={`${vp.id} आवाज़ सुनें`}
                  >
                    {isPreviewing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Volume2 className="w-3 h-3" />
                    )}
                    <span>{isPreviewing ? 'बोल रही है' : 'सुनें'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* ============================================================== */}
        {/* Section 7: Mobile PWA Installation & Hardware Gesture Guide    */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-3 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>हार्डवेयर जेस्चर और पावर बटन गाइड</span>
            </h4>
            <button
              onClick={() => setShowGestureGuide(true)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-cyan-950 border border-cyan-500/40 text-cyan-300 font-bold text-xs hover:bg-cyan-900 transition-colors cursor-pointer active:scale-95 whitespace-nowrap"
            >
              गाइड देखें
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            जानें कि कैसे पावर बटन लॉन्ग-प्रेस जेस्चर को Gemini से {resolveActiveBrandIdentity(settings.appName).fullName} पर रीप्रेत (Redirect) किया जाता है।
          </p>
          <div className="pt-1">
            <PWAInstallButton variant="sidebar" />
          </div>
        </div>

        {/* ============================================================== */}
        {/* Section 7b: Zero-Knowledge Encrypted Vault (.tattva.enc)       */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-emerald-500/25 space-y-3 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Lock className="w-4 h-4 text-emerald-400" />
              <span>Zero-Knowledge एन्क्रिप्टेड वॉल्ट (.tattva.enc)</span>
            </div>
            <span className="text-[10px] font-mono text-emerald-300">AES-256-GCM • Client-Only</span>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            आपके चैट सत्र और लेखन शैली पूरी तरह आपके डिवाइस पर पासवर्ड से एन्क्रिप्ट (PBKDF2 + AES-GCM) होते हैं — सर्वर पर कोई अनएन्क्रिप्टेड कॉपी नहीं भेजी जाती।
          </p>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={vaultPassword}
              onChange={(e) => setVaultPassword(e.target.value)}
              placeholder="वॉल्ट पासवर्ड (कम से कम 6 अक्षर)"
              aria-label="Vault Password"
              className="flex-1 bg-[#08090C] border border-[#262935] focus:border-emerald-500/60 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
            <button
              type="button"
              disabled={isVaultBusy || vaultPassword.length < 6}
              onClick={handleExportEncryptedVault}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>एक्सपोर्ट (.tattva.enc)</span>
            </button>
            <button
              type="button"
              disabled={isVaultBusy || !vaultPassword}
              onClick={() => vaultFileInputRef.current?.click()}
              className="px-3.5 py-2 rounded-xl bg-[#161a24] hover:bg-[#1e2330] border border-[#2d3345] disabled:opacity-45 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-cyan-400" />
              <span>रीस्टोर करें</span>
            </button>
            <input
              ref={vaultFileInputRef}
              type="file"
              accept=".enc,.tattva.enc,.json"
              onChange={handleRestoreEncryptedVaultFile}
              className="hidden"
            />
          </div>

          {vaultStatus && (
            <div
              className={`p-2.5 rounded-xl text-[11px] border ${
                vaultStatus.isError
                  ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                  : 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
              }`}
            >
              {vaultStatus.text}
            </div>
          )}
        </div>

        {/* ============================================================== */}
        {/* Section 8: Clear Data                                          */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-rose-950/40 space-y-2 shadow-lg">
          <h4 className="text-xs font-bold text-rose-400">डेटा और इतिहास साफ़ करें</h4>
          <p className="text-[11px] text-slate-400">
            ब्राउज़र में सहेजे गए सभी संदेश और अस्थायी वार्तालाप हटा दिए जाएंगे।
          </p>
          {!confirmClearHistory ? (
            <button
              type="button"
              onClick={() => setConfirmClearHistory(true)}
              className="w-full py-2 px-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-rose-300 hover:bg-rose-900/40 text-xs font-semibold flex items-center justify-center gap-2 transition-colors active:scale-95 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>चैट इतिहास साफ़ करें</span>
            </button>
          ) : (
            <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 space-y-2.5">
              <p className="text-[11px] font-semibold text-rose-200">
                क्या आप सचमुच पूरा चैट इतिहास स्थायी रूप से हटाना चाहते हैं?
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClearHistory(false);
                    onClearHistory();
                  }}
                  className="flex-1 py-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  हाँ, साफ़ करें
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearHistory(false)}
                  className="py-1.5 px-3 rounded-lg bg-[#151821] hover:bg-[#1d222e] border border-[#262935] text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                >
                  रद्द करें
                </button>
              </div>
            </div>
          )}
        </div>
        </div>
      </main>

      {/* Phone Notification & Device Controller Shade Modal */}
      <PhoneNotificationDeviceControl
        isOpen={showPhoneControls}
        onClose={() => setShowPhoneControls(false)}
        themeAccent={settings.themeAccent}
      />

      {/* Hardware Gesture & Power Button Onboarding Guide Modal */}
      <GestureOnboardingModal
        isOpen={showGestureGuide}
        onClose={() => setShowGestureGuide(false)}
        themeAccent={settings.themeAccent}
        appName={settings.appName}
      />
    </div>
  );
};
