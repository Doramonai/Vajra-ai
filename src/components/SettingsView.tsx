import React, { useState, useEffect, useRef } from 'react';
import { AVAILABLE_MODELS, SPECIALIZED_SYSTEM_MODELS } from '../lib/models';
import {
  buildUnifiedProviderStatusContext,
  getVisibleSelectableModels,
  resolveSelectableModelStatus,
  summarizeSelectorStatuses,
  type ModelSelectorStatusContext,
  type ResolvedModelSelectorStatus,
  type ServerProviderAvailabilityMap,
} from '../lib/modelSelectorStatus';
import { ProviderApiKeyCard } from './ProviderApiKeyCard';
import { AppSettings, ThemeAccent, PersonaMode, MITRA_VOICE_PROFILES, SARVAM_VOICE_PROFILES, ALL_TTS_VOICE_PROFILES, isSarvamTtsVoiceId, ChatSession } from '../types';
import { getPreferredTtsVoice, normalizeSelectableTtsVoice, setPreferredVoice, stopSpeech } from '../utils/voiceEngine';
import { PWAInstallButton } from './PWAInstallButton';
import { LanguageSettingsPage } from './LanguageSettingsPage';
import { getLanguageDisplayLabel } from '../data/languages';
import { toSafeIsoHeader, authenticatedFetch, classifyClientApiFailure, getFirebaseAuthHeaders } from '../lib/firebase';
import { useAppAuth } from '../context/AuthContext';
import {
  useI18n,
  UI_LANGUAGES,
  WORLD_LANGUAGES,
  ALL_UI_LANGUAGES,
  isTier2Cached,
  type TranslationKey,
  type UiLanguageCode,
} from '../i18n';
import { downloadFromApi, triggerBlobDownload } from '../utils/fileDownload';
import { encryptVaultPayload, decryptVaultPayload } from '../utils/encryptedVault';
import { BRAND_IDENTITIES, resolveActiveBrandIdentity, getLocalizedBrandNames } from '../lib/brandIdentity';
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
  Search,
} from 'lucide-react';
import { BatteryStatusWidget } from './AndroidAutomationBridge';
import { PhoneNotificationDeviceControl } from './PhoneNotificationDeviceControl';
import { GestureOnboardingModal } from './GestureOnboardingModal';
import { FeedbackCard } from './FeedbackCard';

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
  serverProviderAvailability?: ServerProviderAvailabilityMap | null;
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

type SettingsTranslateFn = (key: TranslationKey, params?: Record<string, string | number>) => string;

function translateKeySourceLabel(source: string | undefined, t: SettingsTranslateFn): string | undefined {
  switch (source) {
    case 'user_saved':
      return t('settings.sourceSavedAccount');
    case 'custom_header':
    case 'custom':
      return t('settings.sourceCustomKey');
    case 'server_env':
    case 'server':
      return t('settings.sourceServerEnv');
    case 'none':
      return t('settings.badgeNotConfigured');
    default:
      return source || undefined;
  }
}

function getLocalizedVoiceMeta(
  voiceId: string,
  fallbackName: string,
  fallbackTone: string,
  fallbackDesc: string,
  t: SettingsTranslateFn
): { name: string; tone: string; desc: string } {
  const safeId = voiceId.replace(/[^a-zA-Z0-9]+/g, '_');
  const tDynamic = t as (key: string, params?: Record<string, string | number>) => string;
  const nameKey = `settings.voiceName_${safeId}`;
  const toneKey = `settings.voiceTone_${safeId}`;
  const descKey = `settings.voiceDesc_${safeId}`;
  const translatedName = tDynamic(nameKey);
  const translatedTone = tDynamic(toneKey);
  const translatedDesc = tDynamic(descKey);
  return {
    name: translatedName && translatedName !== nameKey ? translatedName : fallbackName,
    tone: translatedTone && translatedTone !== toneKey ? translatedTone : fallbackTone,
    desc: translatedDesc && translatedDesc !== descKey ? translatedDesc : fallbackDesc,
  };
}

function getLocalizedModelDescription(
  modelId: string,
  fallbackDesc: string,
  t: SettingsTranslateFn
): string {
  const tDynamic = t as (key: string, params?: Record<string, string | number>) => string;
  if (
    modelId === '@cf/qwen/qwen3.8-27b' ||
    modelId === '@cf/openai/gpt-oss-120b' ||
    modelId === '@cf/meta/llama-3.3-70b-instruct-fp8-fast' ||
    modelId === '@cf/black-forest-labs/flux-2-klein-9b' ||
    modelId === '@cf/black-forest-labs/flux-2-dev'
  ) {
    const heavy = t('settings.md_cfHeavyWarning');
    return heavy && heavy !== 'settings.md_cfHeavyWarning' ? heavy : fallbackDesc;
  }
  const safeId = modelId.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const key = `settings.md_${safeId}`;
  const translated = tDynamic(key);
  return translated && translated !== key ? translated : fallbackDesc;
}

function getLocalizedSelectorStatus(
  status: ResolvedModelSelectorStatus,
  t: SettingsTranslateFn
): { badgeLabel: string; subLabel: string } {
  if (status.kind === 'verified') {
    const latencyMatch = status.badgeLabel.match(/(\d+)ms/);
    return {
      badgeLabel: latencyMatch
        ? t('settings.statusHealthVerifiedLatency', { ms: latencyMatch[1] })
        : t('settings.statusHealthVerified'),
      subLabel: status.subLabel.includes('Auto-cascade')
        ? t('settings.subHealthVerifiedAuto')
        : t('settings.subHealthVerifiedDirect'),
    };
  }
  if (status.kind === 'configured') {
    return {
      badgeLabel:
        status.credentialSource === 'custom'
          ? t('settings.customKeyBadgePrefix')
          : t('settings.serverKeyBadgePrefix'),
      subLabel:
        status.credentialSource === 'custom'
          ? t('settings.subCustomSavedUnverified')
          : t('settings.subServerConfiguredUnverified'),
    };
  }
  if (status.badgeLabel === 'Gated Access') {
    return { badgeLabel: t('settings.statusGatedAccess'), subLabel: t('settings.subGatedAccess') };
  }
  if (status.badgeLabel === 'Deprecated') {
    return { badgeLabel: t('settings.statusDeprecated'), subLabel: t('settings.subHealthCheckReported', { status: 'deprecated' }) };
  }
  if (status.badgeLabel === 'Temporarily Unavailable') {
    return { badgeLabel: t('settings.statusTempUnavailable'), subLabel: status.subLabel };
  }
  return {
    badgeLabel: t('settings.badgeNotConfigured'),
    subLabel: status.subLabel.includes('No provider credentials')
      ? t('settings.subNoCredsConfigured')
      : t('settings.subSetKeyToUse'),
  };
}

function mapFailureToPingResult(
  httpStatus: number | undefined,
  payload: unknown,
  rawErr?: unknown,
  t?: SettingsTranslateFn
): ProviderPingResult {
  const classified = classifyClientApiFailure(httpStatus, payload, rawErr);
  const latency =
    payload && typeof payload === 'object' && 'latencyMs' in payload && typeof (payload as { latencyMs?: unknown }).latencyMs === 'number'
      ? (payload as { latencyMs: number }).latencyMs
      : undefined;

  if (classified.isFirebaseAuthError) {
    return {
      status: 'auth_required',
      message: t ? t('settings.pingAuthRequiredMsg') : 'Authentication Required — Refresh your Firebase session above to test this provider.',
      latency,
      errorCategory: 'FIREBASE_AUTH_ERROR',
    };
  }
  if (classified.category === 'MISSING_PROVIDER_API_KEY') {
    return {
      status: 'not_configured',
      message: classified.message || (t ? t('settings.pingNotConfiguredMsg') : 'Not Configured — Enter an API key above to enable testing.'),
      latency,
      errorCategory: classified.category,
    };
  }
  if (classified.category === 'INVALID_PROVIDER_API_KEY' || classified.category === 'EXPIRED_PROVIDER_API_KEY') {
    return {
      status: 'invalid',
      message: classified.message || (t ? t('settings.pingInvalidKeyMsg') : 'Invalid or expired provider API key.'),
      latency,
      errorCategory: classified.category,
    };
  }
  if (classified.category === 'PROVIDER_QUOTA_EXCEEDED') {
    return {
      status: 'quota_exceeded',
      message: classified.message || (t ? t('settings.pingQuotaExceededMsg') : 'Provider quota exceeded.'),
      latency,
      errorCategory: classified.category,
    };
  }
  if (classified.category === 'NETWORK_CONNECTION_ERROR') {
    return {
      status: 'connection_failed',
      message: classified.message || (t ? t('settings.pingConnFailedMsg') : 'Connection failed.'),
      latency,
      errorCategory: classified.category,
    };
  }
  return {
    status: 'server_error',
    message: classified.message || (t ? t('settings.pingServerErrorMsg') : 'Provider server error.'),
    latency,
    errorCategory: classified.category,
  };
}

function getProviderBadgeMeta(
  configured: boolean,
  sourceLabel: string | undefined,
  pingResult: ProviderPingResult,
  optional: boolean,
  t: SettingsTranslateFn
): { label: string; className: string } {
  switch (pingResult.status) {
    case 'valid':
      return {
        label: typeof pingResult.latency === 'number'
          ? t('settings.badgeValidLatency', { ms: pingResult.latency })
          : t('settings.badgeValid'),
        className: 'bg-emerald-950/60 text-emerald-300 border-emerald-500/40',
      };
    case 'invalid':
      return {
        label: t('settings.badgeInvalidKey'),
        className: 'bg-rose-950/60 text-rose-300 border-rose-500/40',
      };
    case 'quota_exceeded':
      return {
        label: t('settings.badgeQuotaExceeded'),
        className: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
      };
    case 'connection_failed':
      return {
        label: t('settings.badgeConnFailed'),
        className: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
      };
    case 'server_error':
      return {
        label: t('settings.badgeProviderError'),
        className: 'bg-amber-950/60 text-amber-300 border-amber-500/40',
      };
    case 'auth_required':
      return {
        label: t('settings.badgeAuthRequired'),
        className: 'bg-amber-950/60 text-amber-200 border-amber-500/40',
      };
    case 'not_configured':
      return {
        label: optional ? t('settings.badgeNotConfiguredOpt') : t('settings.badgeNotConfigured'),
        className: 'bg-slate-900 text-slate-300 border-slate-700',
      };
    default:
      if (configured) {
        const localizedSource = translateKeySourceLabel(sourceLabel, t);
        return {
          label: localizedSource ? t('settings.badgeConfiguredSource', { source: localizedSource }) : t('settings.badgeConfigured'),
          className: 'bg-emerald-950/60 text-emerald-300 border-emerald-500/30',
        };
      }
      return {
        label: optional ? t('settings.badgeNotConfiguredOpt') : t('settings.badgeNotConfigured'),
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
  serverProviderAvailability = null,
}) => {
  const { user, firebaseAuthIssue, refreshAuthSession, clearAuthIssue, signOut } = useAppAuth();
  const { uiLanguage, setUiLanguage, dir, isTranslatingLanguage, translationNotice, t } = useI18n();
  const [uiLanguageQuery, setUiLanguageQuery] = useState('');
  const isFirebaseSignedIn = Boolean(user && user.provider !== 'guest');
  const [isRefreshingSession, setIsRefreshingSession] = useState(false);
  const [showAdvancedDev, setShowAdvancedDev] = useState<boolean>(isFirebaseSignedIn);
  const [isResettingCooldown, setIsResettingCooldown] = useState<boolean>(false);
  const [resetCooldownMsg, setResetCooldownMsg] = useState<string | null>(null);
  const [writingStyleDraft, setWritingStyleDraft] = useState<string>(settings.writingStyleCard || '');
  const [writingStyleSavedMsg, setWritingStyleSavedMsg] = useState<string | null>(null);
  const isWritingStyleDirty = writingStyleDraft !== (settings.writingStyleCard || '');

  useEffect(() => {
    setWritingStyleDraft(settings.writingStyleCard || '');
  }, [settings.writingStyleCard]);

  const handleSaveWritingStyle = () => {
    onUpdateSettings({ writingStyleCard: writingStyleDraft });
    setWritingStyleSavedMsg(t('settings.writingStyleSaved'));
    setTimeout(() => setWritingStyleSavedMsg(null), 2500);
  };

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
          setApiBaseNote(t('settings.apiBaseVerified'));
        } else {
          clearRuntimeApiBaseUrl();
          setApiBaseNote(t('settings.apiBaseDefaultActive'));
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
    setApiBaseNote(t('settings.apiBaseReset'));
  };

  const handleExportEncryptedVault = async () => {
    setVaultStatus(null);
    if (vaultPassword.length < 6) {
      setVaultStatus({ text: t('settings.vaultNeedPassword'), isError: true });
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
        text: t('settings.vaultDownloaded', { count: sessions.length, filename }),
      });
    } catch (err: unknown) {
      setVaultStatus({ text: err instanceof Error ? err.message : t('settings.vaultEncryptFailed'), isError: true });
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
      setVaultStatus({ text: t('settings.vaultTooLarge'), isError: true });
      return;
    }
    if (!vaultPassword) {
      setVaultStatus({ text: t('settings.vaultNeedPassDecrypt'), isError: true });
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
        text: t('settings.vaultUnlocked', { count: restored.sessions.length }),
      });
    } catch (err: unknown) {
      setVaultStatus({ text: err instanceof Error ? err.message : t('settings.vaultUnlockFailed'), isError: true });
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

    setChromaDownloadStatus({ kind, message: t('settings.chromaDownloading') });
    const fbHeaders = await getFirebaseAuthHeaders();
    const result = await downloadFromApi(endpoint, fallbackName, fbHeaders);
    if (result.ok) {
      const kb = result.sizeBytes ? `${(result.sizeBytes / 1024).toFixed(1)} KB` : '';
      setChromaDownloadStatus({
        kind: null,
        message: t('settings.chromaDownloaded', { filename: result.filename, size: kb ? ` (${kb})` : '' }),
      });
    } else {
      setChromaDownloadStatus({
        kind: null,
        message: t('settings.chromaDownloadFailed', { error: result.error || 'Unknown error' }),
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
          text: t('settings.ttsSampleLine', { brand: resolveActiveBrandIdentity(settings.appName).shortName, voice: displayLabel }),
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

  const applyServerProviderStatus = (data: {
    isAdmin?: boolean;
    providers?: Record<string, { configured?: boolean; source?: string; maskedHint?: string; accountConfigured?: boolean }>;
  } | null | undefined) => {
    const p = data?.providers;
    if (!p) return;
    const normalizeSource = (src: string | undefined) =>
      src === 'user_saved' || src === 'custom_header' || src === 'server_env' ? src : undefined;

    setInternalKeyStatus({
      isAdmin: Boolean(data?.isAdmin),
      geminiConfigured: Boolean(p.gemini?.configured),
      geminiSource: normalizeSource(p.gemini?.source) || (settings.geminiApiKey ? 'custom' : 'none'),
      geminiHint: p.gemini?.maskedHint || null,
      groqConfigured: Boolean(p.groq?.configured),
      groqSource: normalizeSource(p.groq?.source) || (settings.groqApiKey ? 'custom' : 'none'),
      groqHint: p.groq?.maskedHint || null,
      nvidiaConfigured: Boolean(p.nvidia?.configured),
      nvidiaSource: normalizeSource(p.nvidia?.source) || (settings.nvidiaApiKey ? 'custom' : 'none'),
      nvidiaHint: p.nvidia?.maskedHint || null,
      cloudflareConfigured: Boolean(p.cloudflare?.configured),
      cloudflareAccountConfigured: Boolean(p.cloudflare?.accountConfigured),
      cloudflareSource: normalizeSource(p.cloudflare?.source) || (hasConfiguredCustomCloudflare ? 'custom' : 'none'),
      cloudflareHint: p.cloudflare?.maskedHint || null,
      openrouterConfigured: Boolean(p.openrouter?.configured),
      openrouterSource: normalizeSource(p.openrouter?.source) || (hasConfiguredCustomOpenrouterKey ? 'custom' : 'none'),
      openrouterHint: p.openrouter?.maskedHint || null,
      sarvamConfigured: Boolean(p.sarvam?.configured),
      sarvamSource: normalizeSource(p.sarvam?.source) || (hasConfiguredCustomSarvamKey ? 'custom' : 'none'),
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
    const fetchPublicAvailability = async (): Promise<ServerProviderAvailabilityMap | null> => {
      if (serverProviderAvailability) return serverProviderAvailability;
      try {
        const healthRes = await fetch(apiUrl('/api/providers/availability'));
        if (healthRes.ok) {
          const healthJson = await healthRes.json();
          if (healthJson?.providerAvailability) {
            return healthJson.providerAvailability as ServerProviderAvailabilityMap;
          }
        }
      } catch {
        // ignore transient offline error
      }
      return null;
    };

    if (!isFirebaseSignedIn) {
      const avail = await fetchPublicAvailability();
      setInternalKeyStatus({
        isAdmin: false,
        geminiConfigured: Boolean(hasConfiguredCustomGeminiKey || avail?.gemini),
        geminiSource: hasConfiguredCustomGeminiKey ? 'custom' : (avail?.gemini ? 'server' : ''),
        groqConfigured: Boolean(hasConfiguredCustomGroqKey || avail?.groq),
        groqSource: hasConfiguredCustomGroqKey ? 'custom' : (avail?.groq ? 'server' : ''),
        nvidiaConfigured: Boolean(hasConfiguredCustomNvidiaKey || avail?.nvidia),
        nvidiaSource: hasConfiguredCustomNvidiaKey ? 'custom' : (avail?.nvidia ? 'server' : ''),
        openrouterConfigured: Boolean(hasConfiguredCustomOpenrouterKey || avail?.openrouter),
        openrouterSource: hasConfiguredCustomOpenrouterKey ? 'custom' : (avail?.openrouter ? 'server' : ''),
        cloudflareConfigured: Boolean(hasConfiguredCustomCloudflare || avail?.cloudflare),
        cloudflareAccountConfigured: Boolean(settings.cloudflareAccountId?.trim() || avail?.cloudflare),
        cloudflareSource: hasConfiguredCustomCloudflare ? 'custom' : (avail?.cloudflare ? 'server' : ''),
        sarvamConfigured: Boolean(hasConfiguredCustomSarvamKey || avail?.sarvam),
        sarvamSource: hasConfiguredCustomSarvamKey ? 'custom' : (avail?.sarvam ? 'server' : ''),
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
      geminiSource: hasConfiguredCustomGeminiKey ? 'custom' : '',
      groqConfigured: hasConfiguredCustomGroqKey,
      groqSource: hasConfiguredCustomGroqKey ? 'custom' : '',
      nvidiaConfigured: hasConfiguredCustomNvidiaKey,
      nvidiaSource: hasConfiguredCustomNvidiaKey ? 'custom' : '',
      openrouterConfigured: hasConfiguredCustomOpenrouterKey,
      openrouterSource: hasConfiguredCustomOpenrouterKey ? 'custom' : '',
      cloudflareConfigured: hasConfiguredCustomCloudflare,
      cloudflareAccountConfigured: Boolean(settings.cloudflareAccountId?.trim()),
      cloudflareSource: hasConfiguredCustomCloudflare ? 'custom' : '',
      sarvamConfigured: hasConfiguredCustomSarvamKey,
      sarvamSource: hasConfiguredCustomSarvamKey ? 'custom' : '',
    });
  };

  const triggerResetProviderCooldown = async (provider: string = 'all'): Promise<boolean> => {
    if (!isFirebaseSignedIn) return false;
    try {
      const res = await authenticatedFetch(apiUrl('/api/health/reset-provider-cooldown'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildCustomKeyHeaders(),
        },
        body: JSON.stringify({ provider }),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  const handleManualResetCooldown = async () => {
    setIsResettingCooldown(true);
    setResetCooldownMsg(null);
    const ok = await triggerResetProviderCooldown('all');
    setIsResettingCooldown(false);
    setResetCooldownMsg(
      ok
        ? t('settings.cooldownResetOk')
        : t('settings.cooldownResetAuth')
    );
    setTimeout(() => setResetCooldownMsg(null), 4000);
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
        const providerHint = Object.keys(patch).find((k) => /gemini|groq|nvidia|cloudflare|openrouter|sarvam/i.test(k));
        const mappedProvider = providerHint
          ? (/cloudflare/i.test(providerHint) ? 'cloudflare'
            : /openrouter/i.test(providerHint) ? 'openrouter'
            : /gemini/i.test(providerHint) ? 'gemini'
            : /groq/i.test(providerHint) ? 'groq'
            : /nvidia/i.test(providerHint) ? 'nvidia'
            : /sarvam/i.test(providerHint) ? 'sarvam'
            : 'all')
          : 'all';
        void triggerResetProviderCooldown(mappedProvider);
        return { persistedOnServer: true };
      }
      const classified = classifyClientApiFailure(res.status, data);
      return {
        persistedOnServer: false,
        error: classified.isFirebaseAuthError
          ? t('settings.keySyncNeedRefresh')
          : classified.message,
      };
    } catch (err: unknown) {
      return { persistedOnServer: false, error: err instanceof Error ? err.message : t('settings.keySyncError') };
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

  const loadProviderSettingsStatusRef = useRef(loadProviderSettingsStatus);
  loadProviderSettingsStatusRef.current = loadProviderSettingsStatus;

  // Load backend key status & health snapshot on mount and when custom keys or auth user change
  useEffect(() => {
    void loadProviderSettingsStatusRef.current();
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
      setKeySaveMessage(t('settings.keyInvalidPrompt', { provider: 'Gemini' }));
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
        ? `${sync.error}`
        : sync.persistedOnServer
        ? t('settings.keySavedAccount', { provider: 'Gemini' })
        : t('settings.keySavedLocal', { provider: 'Gemini' })
    );
    setTimeout(() => setKeySaveMessage(null), 3500);
  };

  const handleRemoveGeminiKey = async () => {
    onUpdateSettings({ geminiApiKey: '' });
    setApiKeyInput('');
    setShowKey(false);
    setGeminiPingResult(INITIAL_PING_STATE);
    await persistProviderKeysToServer({ geminiApiKey: null });
    setKeySaveMessage(t('settings.keyRemoved', { provider: 'Gemini' }));
    setTimeout(() => setKeySaveMessage(null), 3500);
  };

  const handleSaveGroqKey = async () => {
    const trimmed = groqKeyInput.trim();
    if (!trimmed) {
      setGroqKeySaveMessage(t('settings.keyInvalidPrompt', { provider: 'Groq' }));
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
        ? `${sync.error}`
        : sync.persistedOnServer
        ? t('settings.keySavedAccount', { provider: 'Groq' })
        : t('settings.keySavedLocal', { provider: 'Groq' })
    );
    setTimeout(() => setGroqKeySaveMessage(null), 3500);
  };

  const handleRemoveGroqKey = async () => {
    onUpdateSettings({ groqApiKey: '' });
    setGroqKeyInput('');
    setShowGroqKey(false);
    setGroqPingResult(INITIAL_PING_STATE);
    await persistProviderKeysToServer({ groqApiKey: null });
    setGroqKeySaveMessage(t('settings.keyRemoved', { provider: 'Groq' }));
    setTimeout(() => setGroqKeySaveMessage(null), 3500);
  };

  const handleSaveNvidiaKey = async () => {
    const trimmed = nvidiaKeyInput.trim();
    if (!trimmed) {
      setNvidiaKeySaveMessage(t('settings.keyInvalidPrompt', { provider: 'NVIDIA NIM' }));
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
        ? `${sync.error}`
        : sync.persistedOnServer
        ? t('settings.keySavedAccount', { provider: 'NVIDIA NIM' })
        : t('settings.keySavedLocal', { provider: 'NVIDIA NIM' })
    );
    setTimeout(() => setNvidiaKeySaveMessage(null), 3500);
  };

  const handleRemoveNvidiaKey = async () => {
    onUpdateSettings({ nvidiaApiKey: '' });
    setNvidiaKeyInput('');
    setShowNvidiaKey(false);
    setNvidiaPingResult(INITIAL_PING_STATE);
    await persistProviderKeysToServer({ nvidiaApiKey: null });
    setNvidiaKeySaveMessage(t('settings.keyRemoved', { provider: 'NVIDIA NIM' }));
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
      setCfSaveMessage(t('settings.cfInvalidPrompt'));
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
        ? `${sync.error}`
        : sync.persistedOnServer
        ? t('settings.cfSavedAccount')
        : t('settings.cfSavedLocal')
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
    setCfSaveMessage(t('settings.cfRemoved'));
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
          ? `${sync.error}`
          : sync.persistedOnServer
          ? t('settings.keySavedAccount', { provider: 'OpenRouter' })
          : t('settings.keySavedLocal', { provider: 'OpenRouter' })
      );
    } else {
      onUpdateSettings({ openrouterApiKey: '' });
      setOpenrouterPingResult(INITIAL_PING_STATE);
      await persistProviderKeysToServer({ openrouterApiKey: null });
      setOpenrouterKeySaveMessage(t('settings.keyRemoved', { provider: 'OpenRouter' }));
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
    setOpenrouterKeySaveMessage(t('settings.keyReset', { provider: 'OpenRouter' }));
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
    setOpenrouterPingResult({ status: 'loading', message: t('settings.pingInProgress', { provider: 'OpenRouter' }) });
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
          message: t('settings.pingActive', { ms: data.latencyMs, detail: data.reply || 'OK' }),
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setOpenrouterPingResult(mapFailureToPingResult(res.status, data, undefined, t));
      }
    } catch (err: unknown) {
      setOpenrouterPingResult(mapFailureToPingResult(undefined, null, err, t));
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
          ? `${sync.error}`
          : sync.persistedOnServer
          ? t('settings.keySavedAccount', { provider: 'Sarvam AI' })
          : t('settings.keySavedLocal', { provider: 'Sarvam AI' })
      );
    } else {
      onUpdateSettings({ sarvamApiKey: '' });
      setSarvamPingResult(INITIAL_PING_STATE);
      await persistProviderKeysToServer({ sarvamApiKey: null });
      setSarvamKeySaveMessage(t('settings.keyRemoved', { provider: 'Sarvam AI' }));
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
    setSarvamKeySaveMessage(t('settings.keyReset', { provider: 'Sarvam AI' }));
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
    setSarvamPingResult({ status: 'loading', message: t('settings.pingInProgress', { provider: 'Sarvam AI' }) });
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
          message: t('settings.pingActive', { ms: data.latencyMs, detail: data.reply || 'OK' }),
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setSarvamPingResult(mapFailureToPingResult(res.status, data, undefined, t));
      }
    } catch (err: unknown) {
      setSarvamPingResult(mapFailureToPingResult(undefined, null, err, t));
    }
  };

  // Dedicated Real-Time Ping: Gemini
  const handlePingGemini = async () => {
    setGeminiPingResult({ status: 'loading', message: t('settings.pingConnecting', { provider: 'Gemini' }) });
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
          message: t('settings.pingActive', { ms: data.latencyMs, detail: data.model }),
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setGeminiPingResult(mapFailureToPingResult(res.status, data, undefined, t));
      }
    } catch (err: unknown) {
      setGeminiPingResult(mapFailureToPingResult(undefined, null, err, t));
    } finally {
      void refreshHealthManager();
    }
  };

  // Dedicated Real-Time Ping: Groq
  const handlePingGroq = async () => {
    setGroqPingResult({ status: 'loading', message: t('settings.pingConnecting', { provider: 'Groq' }) });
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
          message: t('settings.pingActive', { ms: data.latencyMs, detail: data.model }),
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setGroqPingResult(mapFailureToPingResult(res.status, data, undefined, t));
      }
    } catch (err: unknown) {
      setGroqPingResult(mapFailureToPingResult(undefined, null, err, t));
    } finally {
      void refreshHealthManager();
    }
  };

  // Dedicated Real-Time Ping: NVIDIA NIM (Supports both Saved/Custom Key and Server Env Key)
  const handlePingNvidia = async () => {
    setNvidiaPingResult({ status: 'loading', message: t('settings.pingConnecting', { provider: 'NVIDIA NIM' }) });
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
          message: t('settings.pingActive', { ms: data.latencyMs, detail: data.model }),
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setNvidiaPingResult(mapFailureToPingResult(res.status, data, undefined, t));
      }
    } catch (err: unknown) {
      setNvidiaPingResult(mapFailureToPingResult(undefined, null, err, t));
    } finally {
      void refreshHealthManager();
    }
  };

  // Dedicated Real-Time Ping: Cloudflare Workers AI
  const handlePingCloudflare = async () => {
    setCfPingResult({ status: 'loading', message: t('settings.pingConnecting', { provider: 'Cloudflare Workers AI' }) });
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
          message: t('settings.pingActive', { ms: data.latencyMs, detail: data.model }),
          latency: data.latencyMs,
          errorCategory: 'OK',
        });
      } else {
        setCfPingResult(mapFailureToPingResult(res.status, data, undefined, t));
      }
    } catch (err: unknown) {
      setCfPingResult(mapFailureToPingResult(undefined, null, err, t));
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
              ? t('settings.firebaseAuthErrPrefix', { message: classified.message })
              : res.status === 403
              ? t('settings.diagAdminOnly')
              : classified.message || `HTTP ${res.status}`,
          },
          models: [],
        });
        return;
      }
      setModelDiagnostics(data);
    } catch (err: unknown) {
      setModelDiagnostics({
        summary: { cascadeSummary: t('settings.diagError', { error: err instanceof Error ? err.message : String(err) }) },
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
            ? t('settings.firebaseAuthErrPrefix', { message: classified.message })
            : res.status === 403
            ? t('settings.diagAdminOnly')
            : classified.message || `HTTP ${res.status}`,
          layerAudit: [],
        });
        return;
      }
      setImageDiagnostics(data);
    } catch (err: unknown) {
      setImageDiagnostics({
        status: 'error',
        failureClassification: 'NETWORK_CONNECTION_ERROR',
        conclusion: t('settings.diagError', { error: err instanceof Error ? err.message : String(err) }),
        layerAudit: [],
      });
    } finally {
      setIsTestingImage(false);
    }
  };

  const geminiBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomGeminiKey || internalKeyStatus?.geminiConfigured),
    hasConfiguredCustomGeminiKey ? 'custom' : internalKeyStatus?.geminiSource,
    geminiPingResult,
    false,
    t
  );
  const groqBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomGroqKey || internalKeyStatus?.groqConfigured),
    hasConfiguredCustomGroqKey ? 'custom' : internalKeyStatus?.groqSource,
    groqPingResult,
    true,
    t
  );
  const nvidiaBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomNvidiaKey || internalKeyStatus?.nvidiaConfigured),
    hasConfiguredCustomNvidiaKey ? 'custom' : internalKeyStatus?.nvidiaSource,
    nvidiaPingResult,
    true,
    t
  );
  const cfBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomCloudflare || internalKeyStatus?.cloudflareConfigured),
    hasConfiguredCustomCloudflare ? 'custom' : internalKeyStatus?.cloudflareSource,
    cfPingResult,
    true,
    t
  );
  const openrouterBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomOpenrouterKey || internalKeyStatus?.openrouterConfigured),
    hasConfiguredCustomOpenrouterKey ? 'custom' : internalKeyStatus?.openrouterSource,
    openrouterPingResult,
    true,
    t
  );
  const sarvamBadge = getProviderBadgeMeta(
    Boolean(hasConfiguredCustomSarvamKey || internalKeyStatus?.sarvamConfigured),
    hasConfiguredCustomSarvamKey ? 'custom' : internalKeyStatus?.sarvamSource,
    sarvamPingResult,
    true,
    t
  );

  const unifiedServerAvailability: ServerProviderAvailabilityMap = {
    gemini: Boolean(internalKeyStatus?.geminiConfigured || serverProviderAvailability?.gemini),
    groq: Boolean(internalKeyStatus?.groqConfigured || serverProviderAvailability?.groq),
    nvidia: Boolean(internalKeyStatus?.nvidiaConfigured || serverProviderAvailability?.nvidia),
    cloudflare: Boolean(internalKeyStatus?.cloudflareConfigured || serverProviderAvailability?.cloudflare),
    openrouter: Boolean(internalKeyStatus?.openrouterConfigured || serverProviderAvailability?.openrouter),
    sarvam: Boolean(internalKeyStatus?.sarvamConfigured || serverProviderAvailability?.sarvam),
  };

  const selectorStatusContext: ModelSelectorStatusContext = buildUnifiedProviderStatusContext({
    serverAvailability: unifiedServerAvailability,
    customKeys: {
      gemini: hasConfiguredCustomGeminiKey,
      groq: hasConfiguredCustomGroqKey,
      nvidia: hasConfiguredCustomNvidiaKey,
      cloudflare: hasConfiguredCustomCloudflare,
      openrouter: hasConfiguredCustomOpenrouterKey,
      sarvam: hasConfiguredCustomSarvamKey,
    },
    pingStates: {
      gemini: { status: geminiPingResult.status, latencyMs: geminiPingResult.latency },
      groq: { status: groqPingResult.status, latencyMs: groqPingResult.latency },
      nvidia: { status: nvidiaPingResult.status, latencyMs: nvidiaPingResult.latency },
      cloudflare: { status: cfPingResult.status, latencyMs: cfPingResult.latency },
      openrouter: { status: openrouterPingResult.status, latencyMs: openrouterPingResult.latency },
      sarvam: { status: sarvamPingResult.status, latencyMs: sarvamPingResult.latency },
    },
    diagnosticModels: Array.isArray(modelDiagnostics?.models) ? modelDiagnostics.models : undefined,
    healthManagerProviders: healthManagerData?.healthManager?.providers,
  });
  const selectableChatModels = getVisibleSelectableModels(AVAILABLE_MODELS);
  const selectorSummary = summarizeSelectorStatuses(selectableChatModels, selectorStatusContext);
  // Single source of truth: summary count === sum(provider filter counts)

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
    <div data-settings-shell className="h-[100dvh] bg-[#08090C] text-slate-100 flex flex-col overflow-hidden font-sans">
      {/* Top Header */}
      <header className="shrink-0 px-4 py-2.5 flex items-center gap-3 border-b border-[#262935] bg-[#08090C] z-20 safe-top">
        <button
          onClick={onBack}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          title={t('app.back')}
          aria-label={t('app.back')}
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="font-display font-bold text-base text-white truncate">{t('settings.title')}</h1>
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
                <span>{t('settings.apiBaseTitle')}</span>
              </div>
              <span
                className={`text-[10px] font-mono px-2 py-0.5 rounded-md border ${
                  apiBaseDiag.issue
                    ? 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                    : 'bg-emerald-950/50 border-emerald-500/30 text-emerald-300'
                }`}
              >
                {apiBaseDiag.hasRuntimeOverride
                  ? t('settings.apiBaseOverrideActive')
                  : apiBaseDiag.apiBaseUrl
                  ? t('settings.badgeConfigured')
                  : t('settings.apiBaseNotSet')}
              </span>
            </div>

            {apiBaseDiag.issue && (
              <div className="p-2.5 rounded-xl bg-amber-950/50 border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed">
                ⚠️ {apiBaseDiag.issue}
              </div>
            )}

            <p className="text-[11px] text-slate-400 leading-relaxed">
              {t('settings.apiBaseDesc')}
            </p>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="url"
                value={apiBaseInput}
                onChange={(e) => setApiBaseInput(e.target.value)}
                placeholder="https://your-service-xxxx.run.app"
                aria-label={t('settings.apiBaseTitle')}
                className="flex-1 min-w-0 bg-[#08090C] border border-[#262935] focus:border-cyan-500/60 rounded-xl px-3 py-2 text-[16px] sm:text-xs text-white placeholder:text-slate-600 focus:outline-none font-mono"
              />
              <button
                type="button"
                disabled={isProbingApiBase}
                onClick={handleTestAndSaveApiBase}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-slate-950 font-bold text-xs whitespace-nowrap cursor-pointer"
              >
                {isProbingApiBase ? t('settings.apiBaseTesting') : t('settings.apiBaseTestSave')}
              </button>
              {apiBaseDiag.hasRuntimeOverride && (
                <button
                  type="button"
                  onClick={handleResetApiBase}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-[#161a24] hover:bg-[#1e2330] border border-[#2d3345] text-slate-300 text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  {t('settings.apiBaseReset')}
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
        {/* Section 0: Separate App UI Language (23) & Reply Language      */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-4 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Languages className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>{t('settings.languagesSection')}</span>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              {dir === 'rtl' ? t('settings.rtlBadge') : t('settings.ltrBadge')}
            </span>
          </div>

          {/* 1. App / System UI Language (2-Tier: 36 Instant Tier-1 + 150+ Cached/Live Tier-2) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="settings-ui-language-select"
                className="block text-xs font-bold text-slate-100"
              >
                {t('settings.uiLanguageLabel')}
              </label>
              <span className="text-[11px] font-mono text-cyan-400">
                {UI_LANGUAGES.length} + {WORLD_LANGUAGES.length}+
              </span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {t('settings.uiLanguageHint')}
            </p>

            {/* Search bar across all 185+ UI languages */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="settings-ui-language-search"
                type="search"
                value={uiLanguageQuery}
                onChange={(e) => setUiLanguageQuery(e.target.value)}
                placeholder={t('settings.uiLanguageSearchPlaceholder')}
                aria-label={t('settings.uiLanguageSearchPlaceholder')}
                className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl bg-[#08090C] border border-[#262935] focus:border-cyan-400 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
            </div>

            {(() => {
              const q = uiLanguageQuery.trim().toLowerCase();
              const matchesQuery = (lang: { code: string; nameEn: string; nameNative: string }) =>
                !q ||
                lang.code.toLowerCase().includes(q) ||
                lang.nameEn.toLowerCase().includes(q) ||
                lang.nameNative.toLowerCase().includes(q);

              const filteredIndian = UI_LANGUAGES.filter((l) => l.group === 'indian' && matchesQuery(l));
              const filteredGlobal = UI_LANGUAGES.filter((l) => l.group === 'global' && matchesQuery(l));
              const filteredWorld = WORLD_LANGUAGES.filter((l) => matchesQuery(l));
              const filteredAll = q ? ALL_UI_LANGUAGES.filter((l) => matchesQuery(l)).slice(0, 36) : [];

              return (
                <>
                  {q && (
                    <div
                      className="max-h-48 overflow-y-auto rounded-xl bg-[#08090C] border border-[#262935] divide-y divide-[#1a1d27]"
                      role="listbox"
                      aria-label={t('settings.uiLanguageLabel')}
                    >
                      {filteredAll.length === 0 ? (
                        <div className="px-3 py-3 text-xs text-slate-400 text-center">
                          {t('settings.uiLanguageNoResults')}
                        </div>
                      ) : (
                        filteredAll.map((lang) => {
                          const isSelected = uiLanguage === lang.code;
                          const cachedTier2 = lang.tier === 2 && isTier2Cached(lang.code);
                          return (
                            <button
                              key={lang.code}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => {
                                setUiLanguage(lang.code);
                                onUpdateSettings({ uiLanguage: lang.code });
                              }}
                              className={`w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-cyan-500/15 text-cyan-200'
                                  : 'text-slate-200 hover:bg-[#141720]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold truncate">
                                  {lang.nameNative} — {lang.nameEn}
                                </div>
                                <div className="text-[10px] font-mono text-slate-400 truncate">
                                  {lang.code} · {lang.dir.toUpperCase()}
                                  {cachedTier2 ? ` · ${t('settings.uiLanguageCachedBadge')}` : ''}
                                </div>
                              </div>
                              {isSelected && <Check className="w-4 h-4 text-cyan-400 shrink-0" />}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}

                  <select
                    id="settings-ui-language-select"
                    value={uiLanguage}
                    onChange={(e) => {
                      const next = e.target.value as UiLanguageCode;
                      setUiLanguage(next);
                      onUpdateSettings({ uiLanguage: next });
                    }}
                    aria-label={t('settings.uiLanguageLabel')}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#08090C] border border-[#262935] focus:border-cyan-400 text-xs font-semibold text-slate-100 focus:outline-none cursor-pointer"
                  >
                    {filteredIndian.length > 0 && (
                      <optgroup label={`${t('settings.uiLanguageIndianGroup')} (${filteredIndian.length})`}>
                        {filteredIndian.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.nameNative} — {lang.nameEn}
                            {lang.dir === 'rtl' ? ' (RTL)' : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {filteredGlobal.length > 0 && (
                      <optgroup label={`${t('settings.uiLanguageGlobalGroup')} (${filteredGlobal.length})`}>
                        {filteredGlobal.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.nameNative} — {lang.nameEn}
                            {lang.dir === 'rtl' ? ' (RTL)' : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {filteredWorld.length > 0 && (
                      <optgroup label={`${t('settings.uiLanguageTier2Label')} (${filteredWorld.length})`}>
                        {filteredWorld.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.nameNative} — {lang.nameEn}
                            {lang.dir === 'rtl' ? ' (RTL)' : ''}
                            {isTier2Cached(lang.code) ? ` [${t('settings.uiLanguageCachedBadge')}]` : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </>
              );
            })()}

            {isTranslatingLanguage && (
              <div
                className="flex items-center gap-2 text-[11px] text-cyan-300"
                role="status"
                aria-live="polite"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>{t('settings.uiLanguageTranslating')}</span>
              </div>
            )}

            {translationNotice && !isTranslatingLanguage && (
              <div className="text-[11px] text-amber-300 leading-relaxed">
                {translationNotice}
              </div>
            )}
          </div>

          {/* 2. Assistant Reply Language (strictly separate `preferredLanguage`) */}
          <div className="pt-3 border-t border-[#262935] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-100">
                {t('settings.replyLanguageLabel')}
              </span>
              <span className="text-[11px] font-mono text-slate-400">200+</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {t('settings.replyLanguageHint')}
            </p>
            <button
              type="button"
              onClick={() => setShowLanguagePage(true)}
              aria-label={`${t('settings.replyLanguageLabel')}: ${getLanguageDisplayLabel(settings.preferredLanguage || 'auto')}`}
              className="w-full min-h-[44px] p-3 rounded-xl bg-[#08090C] border border-[#262935] hover:border-slate-500 flex items-center justify-between gap-3 transition-colors cursor-pointer text-left"
            >
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-100 truncate">
                  {getLanguageDisplayLabel(settings.preferredLanguage || 'auto')}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                  {t('settings.openLanguagePage')}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-400 whitespace-nowrap shrink-0">
                <span>{t('app.select')}</span>
                <ChevronRight className="w-4 h-4" />
              </span>
            </button>
          </div>
        </div>

        {/* ============================================================== */}
        {/* Guest-Safe Collapsible Advanced / Developer API Key Overrides  */}
        {/* ============================================================== */}
        <div className="rounded-2xl bg-[#0d1016] border border-[#262935] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAdvancedDev((prev) => !prev)}
            aria-expanded={showAdvancedDev}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[#131722] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Key className="w-4 h-4 text-cyan-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-100 truncate">
                  {t('settings.advancedKeys')}
                </div>
                <div className="text-[11px] text-slate-400 truncate">
                  {isFirebaseSignedIn
                    ? t('settings.advancedKeysSignedIn')
                    : t('settings.advancedKeysOptional')}
                </div>
              </div>
            </div>
            <ChevronRight
              className={`w-4 h-4 text-slate-400 transition-transform shrink-0 ${
                showAdvancedDev ? 'rotate-90' : ''
              }`}
            />
          </button>

          {showAdvancedDev && (
            <div className="p-3 sm:p-4 pt-2 space-y-4 border-t border-[#1e2230]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[#1b1f2b]">
                <span className="text-[11px] text-slate-300">
                  {t('settings.cooldownHint')}
                </span>
                <button
                  type="button"
                  onClick={handleManualResetCooldown}
                  disabled={isResettingCooldown}
                  aria-label={t('settings.resetCooldownAria')}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] font-semibold text-cyan-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isResettingCooldown ? 'animate-spin' : ''}`} />
                  <span>{isResettingCooldown ? t('settings.resettingCooldown') : t('settings.resetCooldownBtn')}</span>
                </button>
              </div>
              {resetCooldownMsg && (
                <p className="text-[11px] text-emerald-300 font-medium">{resetCooldownMsg}</p>
              )}
              <ProviderApiKeyCard
                id="gemini"
                title={t('settings.cardTitleGemini')}
                icon={<Key className="w-4 h-4 text-violet-400 shrink-0" />}
                description={t('settings.providerDescGemini')}
                badgeLabel={geminiBadge.label}
                badgeClassName={geminiBadge.className}
                statusText={
                  hasConfiguredCustomGeminiKey
                    ? t('settings.keyStatusCustom')
                    : unifiedServerAvailability.gemini
                    ? t('settings.keyStatusServer', { label: t('settings.sourceServerEnv') })
                    : t('settings.keyStatusNone')
                }
                hasCustomKey={hasConfiguredCustomGeminiKey}
                hasServerKey={Boolean(unifiedServerAvailability.gemini)}
                inputId="gemini-key-input"
                inputLabel={t('settings.customKeyOptionalLabel', { provider: 'Gemini' })}
                inputValue={apiKeyInput}
                inputPlaceholder={t('settings.placeholderGeminiKey')}
                showKey={showKey}
                onInputChange={setApiKeyInput}
                onToggleShowKey={handleToggleShowKey}
                onSave={handleSaveGeminiKey}
                onRemove={handleRemoveGeminiKey}
                saveMessage={keySaveMessage}
                pingLabel={
                  geminiPingResult.status === 'loading'
                    ? t('settings.pingInProgress', { provider: 'Gemini' })
                    : geminiPingResult.message || t('settings.testProviderPing', { provider: 'Gemini API' })
                }
                isPinging={geminiPingResult.status === 'loading'}
                onPing={handlePingGemini}
                borderClassName="border-violet-500/30"
                focusClassName="focus-within:border-violet-500"
                saveButtonClassName="bg-violet-600 hover:bg-violet-500 text-white"
                pingButtonClassName="border-violet-500/40 hover:bg-violet-950/30 text-violet-300"
                saveMessageClassName="text-emerald-300"
              />

              <ProviderApiKeyCard
                id="groq"
                title={t('settings.cardTitleGroq')}
                icon={<Key className="w-4 h-4 text-orange-400 shrink-0" />}
                description={t('settings.providerDescGroq')}
                badgeLabel={groqBadge.label}
                badgeClassName={groqBadge.className}
                statusText={
                  hasConfiguredCustomGroqKey
                    ? t('settings.keyStatusCustom')
                    : unifiedServerAvailability.groq
                    ? t('settings.keyStatusServer', { label: t('settings.sourceServerEnv') })
                    : t('settings.keyStatusNone')
                }
                hasCustomKey={hasConfiguredCustomGroqKey}
                hasServerKey={Boolean(unifiedServerAvailability.groq)}
                inputId="groq-key-input"
                inputLabel={t('settings.customKeyOptionalLabel', { provider: 'Groq' })}
                inputValue={groqKeyInput}
                inputPlaceholder={t('settings.placeholderApiKeyPrefix', { prefix: 'gsk_...' })}
                showKey={showGroqKey}
                onInputChange={setGroqKeyInput}
                onToggleShowKey={handleToggleShowGroqKey}
                onSave={handleSaveGroqKey}
                onRemove={handleRemoveGroqKey}
                saveMessage={groqKeySaveMessage}
                pingLabel={
                  groqPingResult.status === 'loading'
                    ? t('settings.pingInProgress', { provider: 'Groq' })
                    : groqPingResult.message || t('settings.testProviderPing', { provider: 'Groq API' })
                }
                isPinging={groqPingResult.status === 'loading'}
                onPing={handlePingGroq}
                borderClassName="border-orange-500/30"
                focusClassName="focus-within:border-orange-500"
                saveButtonClassName="bg-orange-600 hover:bg-orange-500 text-white"
                pingButtonClassName="border-orange-500/40 hover:bg-orange-950/30 text-orange-300"
                saveMessageClassName="text-orange-300"
              />

              <ProviderApiKeyCard
                id="nvidia"
                title={t('settings.cardTitleNvidia')}
                icon={<Cpu className="w-4 h-4 text-lime-400 shrink-0" />}
                description={t('settings.providerDescNvidia')}
                badgeLabel={nvidiaBadge.label}
                badgeClassName={nvidiaBadge.className}
                statusText={
                  hasConfiguredCustomNvidiaKey
                    ? t('settings.keyStatusCustom')
                    : unifiedServerAvailability.nvidia
                    ? t('settings.keyStatusServer', { label: t('settings.sourceServerEnv') })
                    : t('settings.keyStatusNone')
                }
                hasCustomKey={hasConfiguredCustomNvidiaKey}
                hasServerKey={Boolean(unifiedServerAvailability.nvidia)}
                inputId="nvidia-key-input"
                inputLabel={t('settings.customKeyOptionalLabel', { provider: 'NVIDIA NIM' })}
                inputValue={nvidiaKeyInput}
                inputPlaceholder={t('settings.placeholderApiKeyPrefix', { prefix: 'nvapi-...' })}
                showKey={showNvidiaKey}
                onInputChange={setNvidiaKeyInput}
                onToggleShowKey={handleToggleShowNvidiaKey}
                onSave={handleSaveNvidiaKey}
                onRemove={handleRemoveNvidiaKey}
                saveMessage={nvidiaKeySaveMessage}
                pingLabel={
                  nvidiaPingResult.status === 'loading'
                    ? t('settings.pingInProgress', { provider: 'NVIDIA NIM' })
                    : nvidiaPingResult.message || t('settings.testProviderPing', { provider: 'NVIDIA NIM & Riva' })
                }
                isPinging={nvidiaPingResult.status === 'loading'}
                onPing={handlePingNvidia}
                borderClassName="border-lime-500/30"
                focusClassName="focus-within:border-lime-500"
                saveButtonClassName="bg-lime-500 hover:bg-lime-400 text-slate-950"
                pingButtonClassName="border-lime-500/40 hover:bg-lime-950/30 text-lime-300"
                saveMessageClassName="text-lime-300"
              />

              <ProviderApiKeyCard
                id="cloudflare"
                title="Cloudflare Workers AI"
                icon={<Globe className="w-4 h-4 text-amber-400 shrink-0" />}
                description={t('settings.providerDescCloudflare')}
                badgeLabel={cfBadge.label}
                badgeClassName={cfBadge.className}
                statusText={
                  hasConfiguredCustomCloudflare
                    ? t('settings.keyStatusCustom')
                    : unifiedServerAvailability.cloudflare
                    ? t('settings.keyStatusServer', { label: t('settings.sourceServerEnv') })
                    : t('settings.keyStatusNone')
                }
                hasCustomKey={hasConfiguredCustomCloudflare}
                hasServerKey={Boolean(unifiedServerAvailability.cloudflare)}
                extraField={
                  <div className="space-y-1">
                    <label htmlFor="cf-account-input" className="block text-[11px] font-medium text-slate-300">
                      {t('settings.cfAccountLabel')}
                    </label>
                    <input
                      id="cf-account-input"
                      type="text"
                      value={cfAccountIdInput}
                      onChange={(e) => setCfAccountIdInput(e.target.value)}
                      placeholder={t('settings.cfAccountPlaceholder')}
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full bg-[#08090C] border border-[#262935] focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-400 focus:outline-none font-mono"
                    />
                  </div>
                }
                inputId="cf-token-input"
                inputLabel={t('settings.cfTokenLabel')}
                inputValue={cfApiTokenInput}
                inputPlaceholder="cfut_..."
                showKey={showCfToken}
                onInputChange={setCfApiTokenInput}
                onToggleShowKey={handleToggleShowCfToken}
                onSave={handleSaveCloudflareCreds}
                onRemove={handleRemoveCloudflareCreds}
                saveMessage={cfSaveMessage}
                pingLabel={
                  cfPingResult.status === 'loading'
                    ? t('settings.pingInProgress', { provider: 'Cloudflare Workers AI' })
                    : cfPingResult.message || t('settings.testProviderPing', { provider: 'Cloudflare Workers AI' })
                }
                isPinging={cfPingResult.status === 'loading'}
                onPing={handlePingCloudflare}
                borderClassName="border-amber-500/30"
                focusClassName="focus-within:border-amber-500"
                saveButtonClassName="bg-amber-600 hover:bg-amber-500 text-slate-950"
                pingButtonClassName="border-amber-500/40 hover:bg-amber-950/30 text-amber-300"
                saveMessageClassName="text-amber-300"
              />

              <ProviderApiKeyCard
                id="openrouter"
                title={t('settings.cardTitleOpenrouter')}
                icon={<Globe className="w-4 h-4 text-violet-400 shrink-0" />}
                description={t('settings.providerDescOpenrouter')}
                badgeLabel={openrouterBadge.label}
                badgeClassName={openrouterBadge.className}
                statusText={
                  hasConfiguredCustomOpenrouterKey
                    ? t('settings.keyStatusCustom')
                    : unifiedServerAvailability.openrouter
                    ? t('settings.keyStatusServer', { label: t('settings.sourceServerEnv') })
                    : t('settings.keyStatusNone')
                }
                hasCustomKey={hasConfiguredCustomOpenrouterKey}
                hasServerKey={Boolean(unifiedServerAvailability.openrouter)}
                inputId="openrouter-key-input"
                inputLabel={t('settings.customKeyOptionalLabel', { provider: 'OpenRouter' })}
                inputValue={openrouterKeyInput}
                inputPlaceholder="sk-or-v1-..."
                showKey={showOpenrouterKey}
                onInputChange={setOpenrouterKeyInput}
                onToggleShowKey={handleToggleShowOpenrouterKey}
                onSave={handleSaveOpenrouterKey}
                onRemove={handleRemoveOpenrouterKey}
                saveMessage={openrouterKeySaveMessage}
                pingLabel={
                  openrouterPingResult.status === 'loading'
                    ? t('settings.pingInProgress', { provider: 'OpenRouter' })
                    : openrouterPingResult.message || t('settings.testProviderPing', { provider: 'OpenRouter API' })
                }
                isPinging={openrouterPingResult.status === 'loading'}
                onPing={handlePingOpenrouter}
                borderClassName="border-violet-500/30"
                focusClassName="focus-within:border-violet-500"
                saveButtonClassName="bg-violet-600 hover:bg-violet-500 text-white"
                pingButtonClassName="border-violet-500/40 hover:bg-violet-950/30 text-violet-300"
                saveMessageClassName="text-violet-300"
              />

              <ProviderApiKeyCard
                id="sarvam"
                title={t('settings.cardTitleSarvam')}
                icon={<Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />}
                description={t('settings.providerDescSarvam')}
                extraBadges={
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 font-medium">
                    {t('settings.sarvamLanguagesBadge')}
                  </span>
                }
                badgeLabel={sarvamBadge.label}
                badgeClassName={sarvamBadge.className}
                statusText={
                  hasConfiguredCustomSarvamKey
                    ? t('settings.keyStatusCustom')
                    : unifiedServerAvailability.sarvam
                    ? t('settings.keyStatusServer', { label: t('settings.sourceServerEnv') })
                    : t('settings.keyStatusNone')
                }
                hasCustomKey={hasConfiguredCustomSarvamKey}
                hasServerKey={Boolean(unifiedServerAvailability.sarvam)}
                inputId="sarvam-key-input"
                inputLabel={t('settings.customKeyOptionalLabel', { provider: 'Sarvam AI' })}
                inputValue={sarvamKeyInput}
                inputPlaceholder={t('settings.placeholderApiKeyPrefix', { prefix: 'sk_...' })}
                showKey={showSarvamKey}
                onInputChange={setSarvamKeyInput}
                onToggleShowKey={toggleShowSarvamKey}
                onSave={handleSaveSarvamKey}
                onRemove={handleRemoveSarvamKey}
                saveMessage={sarvamKeySaveMessage}
                pingLabel={
                  sarvamPingResult.status === 'loading'
                    ? t('settings.pingInProgress', { provider: 'Sarvam AI' })
                    : sarvamPingResult.message || t('settings.testProviderPing', { provider: 'Sarvam AI' })
                }
                isPinging={sarvamPingResult.status === 'loading'}
                onPing={handlePingSarvam}
                borderClassName="border-emerald-500/30"
                focusClassName="focus-within:border-emerald-500"
                saveButtonClassName="bg-emerald-600 hover:bg-emerald-500 text-white"
                pingButtonClassName="border-emerald-500/40 hover:bg-emerald-950/30 text-emerald-300"
                saveMessageClassName="text-emerald-300"
              />
            </div>
          )}
        </div>

        {/* Section 3: Model List                                          */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-4 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Cpu className="w-4 h-4 text-violet-400 shrink-0" />
              <span>{t('settings.modelListTitle')}</span>
            </div>
            <span className="text-[11px] font-mono text-slate-300 tabular-nums" data-testid="settings-model-summary">
              {selectorSummary.listed} {t('settings.modelListed')} · {selectorSummary.verified} {t('settings.modelVerified')} · {selectorSummary.configured} {t('settings.modelActive')} · {selectorSummary.unavailable} {t('settings.modelUnavailable')}
              {isFirebaseSignedIn ? ` · ${SPECIALIZED_SYSTEM_MODELS.length} ${t('settings.modelBackground')}` : ''}
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            {t('settings.modelListHint', {
              server: t('settings.serverKeyBadgePrefix'),
              custom: t('settings.customKeyBadgePrefix'),
            })}
          </p>

          {/* Compact Routing Cascade Summary Strip */}
          <div className="rounded-xl bg-[#08090C] border border-[#262935] divide-y divide-[#1b1f2a] text-[11px]">
            <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-slate-400 font-medium">{t('settings.routeChatCoding')}</span>
              <span className="font-mono text-slate-200">Groq → NVIDIA → Gemini → Cloudflare → OpenRouter → Sarvam</span>
            </div>
            <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-slate-400 font-medium">{t('settings.routeRegional')}</span>
              <span className="font-mono text-emerald-300">Sarvam (105B / Saaras / Bulbul) → Groq → NVIDIA → Gemini</span>
            </div>
            <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-slate-400 font-medium">{t('settings.routeVision')}</span>
              <span className="font-mono text-slate-200">Groq → NVIDIA → Gemini → Cloudflare → OpenRouter</span>
            </div>
            <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-slate-400 font-medium">{t('settings.routeImageGen')}</span>
              <span className="font-mono text-amber-300">Cloudflare → NVIDIA → Gemini</span>
            </div>
          </div>

          {/* User-Selectable Thinking Level Control Panel for all models */}
          <div className="pt-2 border-t border-[#1e2230] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">
                {t('settings.reasoningDepthTitle')}
              </span>
              <span className="text-[11px] font-mono text-violet-300 font-semibold">
                {settings.thinkingLevel || 'MEDIUM'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {settings.primaryModel === 'gemini-helium'
                ? t('settings.reasoningDepthHelium')
                : t('settings.reasoningDepthDefault')}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-1">
              {(
                [
                  { id: 'MINIMAL', label: t('settings.thinkMinimalLabel'), desc: t('settings.thinkMinimalDesc') },
                  { id: 'LOW', label: t('settings.thinkLowLabel'), desc: t('settings.thinkLowDesc') },
                  { id: 'MEDIUM', label: t('settings.thinkMediumLabel'), desc: t('settings.thinkMediumDesc') },
                  { id: 'HIGH', label: t('settings.thinkHighLabel'), desc: t('settings.thinkHighDesc') },
                  { id: 'XHIGH', label: t('settings.thinkXHighLabel'), desc: t('settings.thinkXHighDesc') },
                ] as const
              ).map((lvl) => {
                const isLvlActive = (settings.thinkingLevel || (settings.primaryModel === 'gemini-helium' ? 'HIGH' : 'MEDIUM')) === lvl.id;
                return (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => onUpdateSettings({ thinkingLevel: lvl.id })}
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
                {t('settings.providerFilterLabel')}
              </span>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {(() => {
                  const selectable = AVAILABLE_MODELS.filter((m) => !m.backgroundOnly && m.userSelectableInChat !== false);
                  const count =
                    modelTierFilter === 'all'
                      ? selectable.length
                      : selectable.filter((m) => m.tier === modelTierFilter).length;
                  return t('settings.modelsCount', { count });
                })()}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(() => {
                const selectable = AVAILABLE_MODELS.filter((m) => !m.backgroundOnly && m.userSelectableInChat !== false);
                return (
                  [
                    { id: 'all', label: t('app.all'), count: selectable.length },
                    { id: 'hybrid', label: t('settings.filterAuto'), count: selectable.filter((m) => m.tier === 'hybrid').length },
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
                { key: 'chat', title: t('settings.modelGroupChat') },
                { key: 'reasoning', title: t('settings.modelGroupReasoning') },
                { key: 'coding', title: t('settings.modelGroupCoding') },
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
                      const localizedModelStatus = getLocalizedSelectorStatus(modelStatus, t);
                      const originLabel =
                        m.modelOrigin === 'sarvam-native'
                          ? t('settings.originSarvamNative')
                          : m.modelOrigin === 'hosted-open-weight'
                          ? t('settings.originHostedOpenWeight')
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
                              {getLocalizedModelDescription(m.id, m.desc, t)}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded border whitespace-nowrap ${modelStatus.badgeClassName}`}
                              title={localizedModelStatus.subLabel}
                            >
                              {localizedModelStatus.badgeLabel}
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

          {/* Isolated Internal & Specialized Pipelines (Categories 4-8) — gated for Guest Mode */}
          {isFirebaseSignedIn && (
          <>
          <div className="pt-3 border-t border-[#1e2230] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-xs font-bold text-slate-100">
                  {t('settings.specializedTitle')}
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {t('settings.specializedSub')}
                </p>
              </div>
              <span className="text-[11px] font-mono text-emerald-400 whitespace-nowrap shrink-0">
                {t('settings.chatPickerIsolated')}
              </span>
            </div>

            {/* Category Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { cat: 'all', label: t('app.all'), count: SPECIALIZED_SYSTEM_MODELS.length },
                  {
                    cat: 'image',
                    label: t('settings.specCatImage'),
                    count: SPECIALIZED_SYSTEM_MODELS.filter((s) => s.category === 'image').length,
                  },
                  {
                    cat: 'voice-live',
                    label: t('settings.specCatVoiceLive'),
                    count: SPECIALIZED_SYSTEM_MODELS.filter((s) => s.category === 'voice-live').length,
                  },
                  {
                    cat: 'background-security',
                    label: t('settings.specCatSecurityOcr'),
                    count: SPECIALIZED_SYSTEM_MODELS.filter((s) => s.category === 'background-security').length,
                  },
                  {
                    cat: 'speech-processing',
                    label: t('settings.specCatSpeechStt'),
                    count: SPECIALIZED_SYSTEM_MODELS.filter((s) => s.category === 'speech-processing').length,
                  },
                  {
                    cat: 'embedding',
                    label: t('settings.specCatEmbeddings'),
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
                    ? t('settings.specRowImage')
                    : item.category === 'voice-live'
                    ? t('settings.specRowVoice')
                    : item.category === 'background-security'
                    ? t('settings.specRowSecurity')
                    : item.category === 'speech-processing'
                    ? t('settings.specRowSpeech')
                    : t('settings.specRowEmbedding');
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
                      {getLocalizedModelDescription(item.id, item.desc, t)}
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
                <span>{t('settings.healthManagerTitle')}</span>
              </div>
              <div className="flex items-center gap-1.5 gap-y-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => void refreshHealthManager(true)}
                  disabled={isLoadingHealth}
                  className="min-h-[38px] px-2.5 py-1 rounded-lg bg-[#08090C] border border-[#262935] hover:border-slate-500 text-[11px] text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoadingHealth ? 'animate-spin' : ''}`} />
                  <span>{t('settings.healthSyncBtn')}</span>
                </button>
                {user && user.provider !== 'guest' && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleChromaDownload('snapshot')}
                      disabled={chromaDownloadStatus.kind !== null}
                      className="min-h-[38px] px-2.5 py-1 rounded-lg bg-cyan-950/70 border border-cyan-500/40 text-[11px] text-cyan-300 hover:bg-cyan-900 flex items-center gap-1 font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      title={t('settings.chromaSyncBackupTitle')}
                    >
                      {chromaDownloadStatus.kind === 'snapshot' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                      <span>{t('settings.chromaSyncBackupBtn')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChromaDownload('primary')}
                      disabled={chromaDownloadStatus.kind !== null}
                      className="min-h-[38px] px-2.5 py-1 rounded-lg bg-[#08090C] border border-[#262935] text-[11px] text-slate-200 hover:border-cyan-500/40 flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      title={t('settings.chromaPrimaryTitle')}
                    >
                      {chromaDownloadStatus.kind === 'primary' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3 text-emerald-400" />
                      )}
                      <span>{t('settings.chromaPrimaryBtn')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChromaDownload('backup')}
                      disabled={chromaDownloadStatus.kind !== null}
                      className="min-h-[38px] px-2.5 py-1 rounded-lg bg-[#08090C] border border-[#262935] text-[11px] text-slate-200 hover:border-violet-500/40 flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      title={t('settings.chromaBackupTitle')}
                    >
                      {chromaDownloadStatus.kind === 'backup' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3 text-violet-400" />
                      )}
                      <span>{t('settings.chromaBackupBtn')}</span>
                    </button>
                  </>
                )}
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
                {healthManagerData.healthManager.providers.map((p: {
                  provider: string;
                  displayName?: string;
                  authStatus?: string;
                  quotaStatus?: string;
                  lastErrorClass?: string;
                  connectivity?: string;
                  rollingLatencyMs?: number;
                }) => (
                  <div key={p.provider} className="px-3 py-2.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-200 truncate">
                        {p.displayName || p.provider}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {t('settings.healthRowMeta', { auth: p.authStatus || '', quota: p.quotaStatus || '' })}
                        {p.lastErrorClass && p.lastErrorClass !== 'OK' ? t('settings.healthRowErrSuffix', { err: p.lastErrorClass }) : ''}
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
                {t('settings.healthLastFallback', {
                  from: healthManagerData.healthManager.lastFallback.fromModel,
                  to: healthManagerData.healthManager.lastFallback.toModel,
                  err: healthManagerData.healthManager.lastFallback.errorClass,
                })}
              </div>
            )}

            {healthManagerData?.chromaDb && (
              <div className="px-3 py-2 rounded-lg bg-[#08090C] border border-[#262935] text-[11px] space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-200 font-semibold">
                  <span className="flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>{t('settings.chromaStoreTitle')}</span>
                  </span>
                  <span className="font-mono text-emerald-400 tabular-nums">
                    {t('settings.chromaVectorsLatency', {
                      vectors: healthManagerData.chromaDb.totalVectors,
                      ms: healthManagerData.chromaDb.latencyMs,
                    })}
                  </span>
                </div>
                <div className="text-slate-500 font-mono truncate">
                  {t('settings.chromaPathLabel', { path: healthManagerData.chromaDb.persistPath || '.chroma-vector-store.json' })}
                </div>
              </div>
            )}
          </div>
          </>
          )}

          {/* Independent Live Web Search Engines (All Paid Providers Default OFF) */}
          <div className="pt-3 border-t border-[#262935] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <span className="text-xs font-bold text-slate-200">{t('settings.tavilyTitle')}</span>
                  <p className="text-[10px] text-slate-500">
                    All paid search engines default to OFF (0 credits spent). Free DuckDuckGo + Google/Bing RSS stay active automatically.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(
                [
                  {
                    id: 'tavily',
                    name: 'Tavily',
                    creditNote: '1,000 credits/mo',
                    enabled: settings.searchGrounding === true,
                    ready: Boolean(serverProviderAvailability?.tavily),
                    onToggle: () => onUpdateSettings({ searchGrounding: !settings.searchGrounding }),
                  },
                  {
                    id: 'exa',
                    name: 'Exa AI',
                    creditNote: '$10/mo free credit',
                    enabled: settings.exaSearchEnabled === true,
                    ready: Boolean(serverProviderAvailability?.exa),
                    onToggle: () => onUpdateSettings({ exaSearchEnabled: !settings.exaSearchEnabled }),
                  },
                  {
                    id: 'firecrawl',
                    name: 'Firecrawl v2',
                    creditNote: '1,000 credits/mo · Default: OFF',
                    enabled: settings.firecrawlSearchEnabled === true,
                    ready: Boolean(serverProviderAvailability?.firecrawl),
                    onToggle: () => onUpdateSettings({ firecrawlSearchEnabled: !settings.firecrawlSearchEnabled }),
                  },
                  {
                    id: 'brightdata',
                    name: 'Bright Data SERP',
                    creditNote: '5,000 req/mo · Default: OFF',
                    enabled: settings.brightDataSearchEnabled === true,
                    ready: Boolean(serverProviderAvailability?.brightdata),
                    onToggle: () => onUpdateSettings({ brightDataSearchEnabled: !settings.brightDataSearchEnabled }),
                  },
                ] as const
              ).map((engine) => (
                <div
                  key={engine.id}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-2.5 transition-colors ${
                    engine.enabled
                      ? 'bg-emerald-950/25 border-emerald-500/40'
                      : 'bg-[#08090C] border-[#262935]'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-200 truncate">{engine.name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border ${
                          engine.ready
                            ? 'bg-emerald-950/60 border-emerald-500/35 text-emerald-300'
                            : 'bg-slate-900 border-slate-700 text-slate-400'
                        }`}
                      >
                        {engine.ready ? 'Ready' : 'Secret Missing'}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 font-mono leading-snug break-words">{engine.creditNote}</p>
                  </div>
                  <button
                    type="button"
                    aria-pressed={engine.enabled}
                    onClick={engine.onToggle}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all shrink-0 cursor-pointer ${
                      engine.enabled
                        ? 'bg-emerald-500 text-slate-950 font-bold shadow-sm shadow-emerald-500/20'
                        : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {engine.enabled ? t('settings.toggleOn') : t('settings.toggleOff')}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>




        {/* ============================================================== */}
        {/* Section 3.7: Device Automation & Mobile Control Center          */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-indigo-500/30 space-y-3.5 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Smartphone className="w-4 h-4 text-indigo-400 shrink-0" />
              <span>{t('settings.deviceAutoTitle')}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowPhoneControls(true)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-500/40 text-indigo-300 font-bold text-xs flex items-center gap-1 transition-all active:scale-95 cursor-pointer shadow-md whitespace-nowrap"
            >
              <span>{t('settings.deviceAutoOpenBtn')}</span>
            </button>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            {t('settings.deviceAutoDesc')}
          </p>

          {/* Dynamic Battery Widget with Power Saver Mode Toggle */}
          <BatteryStatusWidget
            themeAccent={settings.themeAccent}
            onOpenControls={() => setShowPhoneControls(true)}
          />
        </div>

        {/* ============================================================== */}
        {/* Section 4: Appearance & Theme Converter                        */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider">
              <Palette className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span>{t('settings.appearanceHeading')}</span>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateSettings({
                  colorMode: settings.colorMode === 'light' ? 'dark' : 'light',
                })
              }
              aria-label={
                settings.colorMode === 'light'
                  ? t('app.switchToDark')
                  : t('app.switchToLight')
              }
              className="min-h-[38px] px-3 py-1.5 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--text-primary)] hover:border-teal-500 transition-colors cursor-pointer"
            >
              {settings.colorMode === 'light' ? t('settings.lightModeSwitch') : t('settings.darkModeSwitch')}
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { id: 'violet' as ThemeAccent, name: t('settings.themeIndigoName'), hex: '#4F46E5', tag: t('settings.themeIndigoTag'), activeBorder: 'border-indigo-500 ring-1 ring-indigo-500/40' },
              { id: 'amber' as ThemeAccent, name: t('settings.themeAmberName'), hex: '#F97316', tag: t('settings.themeAmberTag'), activeBorder: 'border-orange-500 ring-1 ring-orange-500/40' },
              { id: 'cyan' as ThemeAccent, name: t('settings.themeCyanName'), hex: '#0D9488', tag: t('settings.themeCyanTag'), activeBorder: 'border-teal-500 ring-1 ring-teal-500/40' },
              { id: 'emerald' as ThemeAccent, name: t('settings.themeEmeraldName'), hex: '#10B981', tag: t('settings.themeEmeraldTag'), activeBorder: 'border-emerald-500 ring-1 ring-emerald-500/40' },
            ].map((theme) => (
              <button
                key={theme.id}
                type="button"
                aria-label={t('settings.selectThemeAria', { name: theme.name })}
                onClick={() => onUpdateSettings({ themeAccent: theme.id })}
                className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                  settings.themeAccent === theme.id
                    ? `bg-[var(--bg-elevated)] ${theme.activeBorder} shadow-sm`
                    : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] hover:border-slate-500'
                }`}
              >
                <div
                  className="w-5 h-5 rounded-full mx-auto mb-1.5 shadow-sm"
                  style={{ backgroundColor: theme.hex }}
                />
                <div className="text-xs font-bold text-[var(--text-primary)]">{theme.name}</div>
                <div className="text-caption">{theme.tag}</div>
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
            <span>{t('settings.appBrandingTitle')}</span>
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
              const localizedItem = getLocalizedBrandNames(item, uiLanguage);
              const taglineText =
                item.id === 'tattva'
                  ? t('settings.brandTagline_tattva')
                  : item.id === 'mitra'
                  ? t('settings.brandTagline_mitra')
                  : t('settings.brandTagline_vajra');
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
                    <span className="text-xs font-bold">{localizedItem.fullName}</span>
                    {localizedItem.isDevanagari && (
                      <span className="text-[10px] text-slate-400 font-mono">{item.englishName}</span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                    {taglineText}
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
            <span>✍️ {t('settings.writingStyleTitle')}</span>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            {t('settings.writingStyleDesc', { brand: getLocalizedBrandNames(settings.appName, uiLanguage).fullName })}
          </p>
          <textarea
            value={writingStyleDraft}
            onChange={(e) => setWritingStyleDraft(e.target.value)}
            placeholder={t('settings.writingStylePlaceholder')}
            rows={3}
            className="w-full bg-[#08090C] border border-[#262935] focus:border-cyan-500/60 rounded-xl p-3 text-xs text-white placeholder:text-slate-400 outline-none resize-none leading-relaxed"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-emerald-300 min-h-[16px]">
              {writingStyleSavedMsg || (isWritingStyleDirty ? t('settings.writingStyleUnsaved') : '')}
            </span>
            <button
              type="button"
              onClick={handleSaveWritingStyle}
              disabled={!isWritingStyleDirty}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-slate-950 font-bold text-xs flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t('app.save')}</span>
            </button>
          </div>
        </div>

        {/* ============================================================== */}
        {/* Section 6: Gemini HD Voices & Speech Synthesis                 */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-3.5 shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white uppercase tracking-wider">
              <Volume2 className="w-4 h-4 text-amber-400" />
              <span>{t('settings.hdVoicesTitle')}</span>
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
              {settings.autoSpeak ? t('settings.autoOn') : t('settings.manualOnly')}
            </button>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            {t('settings.hdVoicesDesc', { liveName: resolveActiveBrandIdentity(settings.appName).liveName })}
          </p>

          {/* Active Voice Banner & Speed Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[#08090C] border border-[#262935]">
            <div className="flex items-center gap-2 min-w-0">
              <div className="p-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 shrink-0">
                <Mic className="w-3.5 h-3.5" />
              </div>
              {(() => {
                const activeMeta = getLocalizedVoiceMeta(
                  activeVoiceProfile.id,
                  activeVoiceProfile.name,
                  activeVoiceProfile.tone,
                  activeVoiceProfile.description,
                  t
                );
                return (
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {t('settings.activeVoiceLabel', { id: activeMeta.name, tone: activeMeta.tone })}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {activeMeta.desc}
                    </div>
                  </div>
                );
              })()}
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
                  title={t('settings.speechSpeedTitle')}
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
                {t('settings.chooseVoiceLabel', { count: ALL_TTS_VOICE_PROFILES.length })}
              </span>
              <div className="flex items-center gap-1">
                {(
                  [
                    { key: 'all', label: `${t('app.all')} (${ALL_TTS_VOICE_PROFILES.length})` },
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
                  { key: 'all', label: t('app.all') },
                  { key: 'female', label: t('app.female') },
                  { key: 'male', label: t('app.male') },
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
              const vMeta = getLocalizedVoiceMeta(vId, vp.name, vp.tone, vp.description, t);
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
                      <span className="text-xs font-bold text-white truncate">{vMeta.name}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${isSarvam ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-white/5 text-slate-300 border-white/10'}`}>
                        {isSarvam ? t('settings.voiceBadgeSarvamV3') : vMeta.tone}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 truncate mt-0.5">{vMeta.desc}</p>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => void handlePreviewVoice(vId, e)}
                    aria-label={isPreviewing ? `${vMeta.name} — ${t('settings.voicePlaying')}` : `${t('settings.voiceListen')} ${vMeta.name}`}
                    className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-[10px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                      isPreviewing
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : 'bg-[#151821] border-[#262935] text-slate-300 hover:text-white hover:border-slate-500'
                    }`}
                    title={`${vMeta.name} — ${t('settings.voiceListen')}`}
                  >
                    {isPreviewing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Volume2 className="w-3 h-3" />
                    )}
                    <span>{isPreviewing ? t('settings.voicePlaying') : t('settings.voiceListen')}</span>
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
              <span>{t('settings.gestureTitle')}</span>
            </h4>
            <button
              onClick={() => setShowGestureGuide(true)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-cyan-950 border border-cyan-500/40 text-cyan-300 font-bold text-xs hover:bg-cyan-900 transition-colors cursor-pointer active:scale-95 whitespace-nowrap"
            >
              {t('settings.gestureViewBtn')}
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            {t('settings.gestureDesc', { brand: resolveActiveBrandIdentity(settings.appName).fullName })}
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
              <span>{t('settings.vaultTitle')}</span>
            </div>
            <span className="text-[10px] font-mono text-emerald-300">{t('settings.vaultBadge')}</span>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            {t('settings.vaultDesc')}
          </p>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={vaultPassword}
              onChange={(e) => setVaultPassword(e.target.value)}
              placeholder={t('settings.vaultPlaceholder')}
              aria-label={t('settings.vaultPasswordAria')}
              className="flex-1 bg-[#08090C] border border-[#262935] focus:border-emerald-500/60 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:outline-none"
            />
            <button
              type="button"
              disabled={isVaultBusy || vaultPassword.length < 6}
              onClick={handleExportEncryptedVault}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('settings.vaultExportBtn')}</span>
            </button>
            <button
              type="button"
              disabled={isVaultBusy || !vaultPassword}
              onClick={() => vaultFileInputRef.current?.click()}
              className="px-3.5 py-2 rounded-xl bg-[#161a24] hover:bg-[#1e2330] border border-[#2d3345] disabled:opacity-45 text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-cyan-400" />
              <span>{t('settings.vaultRestoreBtn')}</span>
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
        {/* Section 7c: Feedback & Support                                 */}
        {/* ============================================================== */}
        <FeedbackCard source="settings" appName={settings.appName} />

        {/* ============================================================== */}
        {/* Section 8: Clear Data                                          */}
        {/* ============================================================== */}
        <div className="p-4 rounded-2xl bg-[#111318] border border-rose-950/40 space-y-2 shadow-lg">
          <h4 className="text-xs font-bold text-rose-400">{t('settings.clearSectionTitle')}</h4>
          <p className="text-[11px] text-slate-400">
            {t('settings.clearSectionDesc')}
          </p>
          {!confirmClearHistory ? (
            <button
              type="button"
              onClick={() => setConfirmClearHistory(true)}
              className="w-full py-2 px-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-rose-300 hover:bg-rose-900/40 text-xs font-semibold flex items-center justify-center gap-2 transition-colors active:scale-95 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t('settings.clearSectionTitle')}</span>
            </button>
          ) : (
            <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 space-y-2.5">
              <p className="text-[11px] font-semibold text-rose-200">
                {t('settings.clearConfirmPrompt')}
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
                  {t('app.confirmYesClear')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearHistory(false)}
                  className="py-1.5 px-3 rounded-lg bg-[#151821] hover:bg-[#1d222e] border border-[#262935] text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('app.cancel')}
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
