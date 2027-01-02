/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, Suspense } from 'react';
import { safeStorageSet } from './lib/safeStorage.ts';
import { lazyWithRetry } from './lib/lazyWithRetry';
import { LandingView } from './components/LandingView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProactiveNotificationBanner } from './components/ProactiveNotificationBanner';
import { androidBridge } from './bridge/AndroidBridge';
import { resolveSearchEngineBillingMeta } from './utils/diagnosticsMeta';

import { AuthProvider, useAppAuth } from './context/AuthContext';
import { getFirebaseAuthHeaders, toSafeIsoHeader, toSafeCredentialHeader } from './lib/firebase';
import { routeAutoHybridCascade, routeAutoHybridCascadeAsync } from './lib/cascadeManager';
const ChatView = lazyWithRetry(() => import('./components/ChatView').then((m) => ({ default: m.ChatView })), 'ChatView');
const SidebarDrawer = lazyWithRetry(() => import('./components/SidebarDrawer').then((m) => ({ default: m.SidebarDrawer })), 'SidebarDrawer');
const FeedbackModal = lazyWithRetry(() => import('./components/FeedbackCard').then((m) => ({ default: m.FeedbackModal })), 'FeedbackModal');
const AuthModal = lazyWithRetry(() => import('./components/AuthModal').then((m) => ({ default: m.AuthModal })), 'AuthModal');
const LoginView = lazyWithRetry(() => import('./components/LoginView').then((m) => ({ default: m.LoginView })), 'LoginView');
const ModelArenaModal = lazyWithRetry(() => import('./components/ModelArenaModal').then((m) => ({ default: m.ModelArenaModal })), 'ModelArenaModal');
const QuickSwitcherModal = lazyWithRetry(() => import('./components/QuickSwitcherModal').then((m) => ({ default: m.QuickSwitcherModal })), 'QuickSwitcherModal');
import {
  cacheRecentConversations,
  loadCachedConversations,
  enqueueOfflineMessage,
  getOfflineQueue,
  markOfflineMessageSending,
  markOfflineMessageFailed,
  confirmOfflineMessageDelivered,
  removeOfflineQueuedMessage,
  tryAcquireOfflineFlushLock,
  releaseOfflineFlushLock,
  type OfflineQueuedMessage,
} from './lib/offlineCache';
import { exportChatAsMarkdown, exportChatAsHtml } from './lib/chatExport';
import { SSEParser } from './lib/sseParser';
import {
  extractErrorTextFromPayload,
  parseNonSseChatResponse,
  resolveEmptyChatResponseMessage,
} from './lib/chatStreamRecovery';
import {
  stripReasoningTags,
  stripLeakedLeadingThought,
} from './lib/modelResponseValidator';
import {
  buildUnifiedProviderStatusContext,
  type ServerProviderAvailabilityMap,
} from './lib/modelSelectorStatus';
import {
  buildRetrySubmission,
  isRetryAllowedForMessageIndex,
} from './lib/retryHelpers';
import { persistArtifactFixToSessionList } from './lib/artifactPersistence';
import {
  hasUnclosedHtmlStructure,
  sanitizeContinuationMarkerText,
  stitchArtifactContinuationHtml,
  type ArtifactContinuationContext,
} from './lib/continuationDisplay';
import {
  createOrderedStreamAccumulator,
  applyStreamUpdate,
} from './lib/streamingReveal';

const SettingsView = lazyWithRetry(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })), 'SettingsView');
const PrivacyPolicyView = lazyWithRetry(() => import('./components/PrivacyPolicyView').then((m) => ({ default: m.PrivacyPolicyView })), 'PrivacyPolicyView');
const FoundationalModelStudio = lazyWithRetry(() => import('./components/FoundationalModelStudio').then((m) => ({ default: m.FoundationalModelStudio })), 'FoundationalModelStudio');
const GoogleDocsManager = lazyWithRetry(() => import('./components/GoogleDocsManager').then((m) => ({ default: m.GoogleDocsManager })), 'GoogleDocsManager');
const GoogleTasksManager = lazyWithRetry(() => import('./components/GoogleTasksManager').then((m) => ({ default: m.GoogleTasksManager })), 'GoogleTasksManager');
const GoogleFormsManager = lazyWithRetry(() => import('./components/GoogleFormsManager').then((m) => ({ default: m.GoogleFormsManager })), 'GoogleFormsManager');
const GoogleSlidesManager = lazyWithRetry(() => import('./components/GoogleSlidesManager').then((m) => ({ default: m.GoogleSlidesManager })), 'GoogleSlidesManager');
const GoogleGmailManager = lazyWithRetry(() => import('./components/GoogleGmailManager').then((m) => ({ default: m.GoogleGmailManager })), 'GoogleGmailManager');
const GoogleCalendarManager = lazyWithRetry(() => import('./components/GoogleCalendarManager').then((m) => ({ default: m.GoogleCalendarManager })), 'GoogleCalendarManager');
const GoogleContactsManager = lazyWithRetry(() => import('./components/GoogleContactsManager').then((m) => ({ default: m.GoogleContactsManager })), 'GoogleContactsManager');
const GoogleClassroomManager = lazyWithRetry(() => import('./components/GoogleClassroomManager').then((m) => ({ default: m.GoogleClassroomManager })), 'GoogleClassroomManager');
const SelfHealingConsole = lazyWithRetry(() => import('./components/SelfHealingConsole').then((m) => ({ default: m.SelfHealingConsole })), 'SelfHealingConsole');
const HardwareGestureDiagnostic = lazyWithRetry(() => import('./components/HardwareGestureDiagnostic').then((m) => ({ default: m.HardwareGestureDiagnostic })), 'HardwareGestureDiagnostic');
const GeoWeatherMapModal = lazyWithRetry(() => import('./components/GeoWeatherMapModal').then((m) => ({ default: m.GeoWeatherMapModal })), 'GeoWeatherMapModal');
const YouTubeLabModal = lazyWithRetry(() => import('./components/YouTubeLabModal').then((m) => ({ default: m.YouTubeLabModal })), 'YouTubeLabModal');
const MediaStudioModal = lazyWithRetry(() => import('./components/MediaStudioModal').then((m) => ({ default: m.MediaStudioModal })), 'MediaStudioModal');
const SmartToolsHubModal = lazyWithRetry(() => import('./components/SmartToolsHubModal').then((m) => ({ default: m.SmartToolsHubModal })), 'SmartToolsHubModal');
const MorningBriefingModal = lazyWithRetry(() => import('./components/MorningBriefingModal').then((m) => ({ default: m.MorningBriefingModal })), 'MorningBriefingModal');
const DevelopmentLab = lazyWithRetry(() => import('./components/DevelopmentLab').then((m) => ({ default: m.DevelopmentLab })), 'DevelopmentLab');
const LibraryView = lazyWithRetry(() => import('./components/LibraryView').then((m) => ({ default: m.LibraryView })), 'LibraryView');
const ModelBenchmarkDashboard = lazyWithRetry(() => import('./components/ModelBenchmarkDashboard').then((m) => ({ default: m.ModelBenchmarkDashboard })), 'ModelBenchmarkDashboard');

const LazyScreenFallback: React.FC = () => (
  <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col p-4 sm:p-6 gap-4 animate-fadeIn">
    <div className="h-12 w-full max-w-4xl mx-auto rounded-[16px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] skeleton-shimmer" />
    <div className="flex-1 w-full max-w-4xl mx-auto rounded-[16px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 space-y-4">
      <div className="h-5 w-48 rounded-[12px] bg-[var(--bg-elevated)] skeleton-shimmer" />
      <div className="h-28 w-full rounded-[12px] bg-[var(--bg-elevated)] skeleton-shimmer" />
      <div className="h-28 w-full rounded-[12px] bg-[var(--bg-elevated)] skeleton-shimmer" />
    </div>
  </div>
);
import {
  AppScreen,
  AppSettings,
  MobileChatMessage,
  ChatProcessStep,
  ThemeAccent,
  ImageDebugInfo,
  ChatSession,
  DevLabDraftPayload,
  DevLabProject,
  InChatArtifact,
} from './types';
import { ArrowLeft } from 'lucide-react';
import { getPreferredVoice, setPreferredVoice, VOICE_CHANGED_EVENT } from './utils/voiceEngine';
import { normalizeLiveVoice } from './lib/liveWsProtocol';
import { compressImageDataUrl } from './utils/imageCompress';
import { loadLibraryItems, saveLibraryItem, TATTVA_LIBRARY_UPDATED_EVENT } from './lib/libraryStore';
import { executeAndroidBridgeIntent, upsertDeviceAlarm } from './lib/androidBridge';
import { resolveActiveBrandIdentity, getLocalizedBrandNames, DEFAULT_APP_BRAND_NAME } from './lib/brandIdentity';
import { I18nProvider, getSavedUiLanguage, translate, useI18n } from './i18n';

const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: '', // Server-side environment securely holds the primary key; client remains clean
  cloudflareAccountId: '',
  cloudflareApiToken: '',
  themeAccent: 'violet',
  colorMode: 'dark',
  primaryModel: 'auto', // Hybrid Auto-Cascade (Groq for Chat/Code, Gemini Helium / Hydrogen for Multimodal)
  autoSpeak: false,
  speechRate: 1.0,
  searchGrounding: false,
  exaSearchEnabled: false,
  firecrawlSearchEnabled: false,
  brightDataSearchEnabled: false,
  appName: DEFAULT_APP_BRAND_NAME,
  thinkingLevel: 'MEDIUM',
  preferredVoice: getPreferredVoice(),
  preferredLanguage: 'auto',
  uiLanguage: getSavedUiLanguage(),
};

const buildWelcomeGreeting = (
  appName: string = DEFAULT_APP_BRAND_NAME,
  id: string = 'welcome-0',
  uiLanguageOverride?: string
): MobileChatMessage => {
  const brand = resolveActiveBrandIdentity(appName);
  const lang = uiLanguageOverride || getSavedUiLanguage();
  const localizedBrand = getLocalizedBrandNames(brand, lang);
  return {
    id,
    role: 'model',
    content: translate(lang, 'app.welcomeGreeting', { brand: localizedBrand.shortName }),
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    modelName: localizedBrand.fullName,
  };
};

const INITIAL_GREETING: MobileChatMessage = buildWelcomeGreeting(DEFAULT_APP_BRAND_NAME, 'welcome-0');

const INITIAL_SESSION_ID = 'session-default';
const DEFAULT_INITIAL_SESSION: ChatSession = {
  id: INITIAL_SESSION_ID,
  title: translate(getSavedUiLanguage(), 'chat.newConversation'),
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  messages: [INITIAL_GREETING],
};

import { storage } from './lib/storage';

import { apiUrl, getApiBaseUrl, diagnoseApiBaseConfig, isCapacitorOrAndroidWebView, formatSafeApiErrorDiagnostic } from './lib/apiBase';

// ... (existing imports)

function AppContent() {
  const { user, getAuthHeaders, persistenceChecked, isAuthenticated } = useAppAuth();
  const { t, uiLanguage } = useI18n();
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showGeoWeather, setShowGeoWeather] = useState(false);
  const [showYouTubeLab, setShowYouTubeLab] = useState(false);
  const [showMediaStudio, setShowMediaStudio] = useState(false);
  const [showSmartToolsHub, setShowSmartToolsHub] = useState(false);
  const [showMorningBriefing, setShowMorningBriefing] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [devLabDraft, setDevLabDraft] = useState<DevLabDraftPayload | null>(null);
  const [libraryCount, setLibraryCount] = useState<number>(0);
  const [chatPendingDraft, setChatPendingDraft] = useState<{ text?: string; imageUrl?: string; nonce: number } | null>(null);
  const activeStreamAbortRef = useRef<AbortController | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastStreamFlushAtRef = useRef<number>(0);
  const [streamingReply, setStreamingReply] = useState<{
    sessionId: string;
    message: MobileChatMessage;
  } | null>(null);
  const streamingReplyRef = useRef<{ sessionId: string; message: MobileChatMessage } | null>(null);
  streamingReplyRef.current = streamingReply;
  const [currentScreen, setCurrentScreen] = useState<AppScreen>('landing');
  const prevScreenBeforePrivacyRef = useRef<AppScreen>('landing');
  useEffect(() => {
    if (currentScreen !== 'privacy') {
      prevScreenBeforePrivacyRef.current = currentScreen;
    }
  }, [currentScreen]);
  const [pendingLiveModeLaunch, setPendingLiveModeLaunch] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mode') === 'live';
    } catch {
      return false;
    }
  });
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const isSendingRef = useRef(false);
  const ragWorkerRef = useRef<Worker | null>(null);

  useEffect(() => {
    // Initialize RAG Memory Worker on mount
    ragWorkerRef.current = new Worker(new URL('./workers/ragMemory.worker.ts', import.meta.url), {
      type: 'module',
    });

    // Initialize Android Bridge for low-level device communication & hardware control
    (window as Window & { androidBridge?: typeof androidBridge }).androidBridge = androidBridge;
    const unsubscribe = androidBridge.subscribe((state) => {
      console.info('[App] Android Bridge hardware state sync:', state);
    });

    // Sync Library count on mount and updates
    loadLibraryItems().then((items) => setLibraryCount(items.length)).catch(() => {});
    const onLibUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ count?: number }>)?.detail;
      if (typeof detail?.count === 'number') {
        setLibraryCount(detail.count);
      } else {
        loadLibraryItems().then((items) => setLibraryCount(items.length)).catch(() => {});
      }
    };
    window.addEventListener(TATTVA_LIBRARY_UPDATED_EVENT, onLibUpdated);

    return () => {
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      ragWorkerRef.current?.terminate();
      unsubscribe();
      window.removeEventListener(TATTVA_LIBRARY_UPDATED_EVENT, onLibUpdated);
    };
  }, []);

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem('tatva_ai_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        const retiredGroqAliases = new Set([
          'meta-llama/llama-3.3-70b-instruct',
          'llama-3.3-70b-versatile',
          'llama-3.1-8b-instant',
          'llama-3.2-11b-vision-preview',
          'llama-3.2-90b-vision-preview',
          'meta-llama/llama-4-scout-17b-16e-instruct',
          'meta-llama/llama-4-maverick-17b-128e-instruct',
          'qwen/qwen3-32b',
          'qwen/qwen3.6-27b',
          'groq/compound',
          'groq/compound-mini',
          'gemini-2.5-flash',
          'gemini-2.5-flash-lite',
          'gemini-6',
          'meta-llama/llama-prompt-guard-2-86m',
          'meta-llama/llama-prompt-guard-2-22m',
          'whisper-large-v3-turbo',
          'whisper-large-v3',
          'canopylabs/orpheus-v1-english',
        ]);
        const retiredCloudflareAliases = new Set([
          '@cf/qwen/qwen3-30b-a3b-fp8',
          '@cf/zai-org/glm-5.3-flash',
          '@cf/qwen/qwq-32b',
          '@cf/moonshotai/kimi-k2.6',
          '@cf/zai-org/glm-5.2',
          '@cf/moondream/moondream3.1-9b-a2b',
        ]);
        if (retiredGroqAliases.has(parsed.primaryModel)) {
          parsed.primaryModel = 'openai/gpt-oss-120b';
        } else if (retiredCloudflareAliases.has(parsed.primaryModel)) {
          parsed.primaryModel = '@cf/google/gemma-4-26b-a4b-it';
        }
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          searchGrounding: parsed.searchGrounding === true,
          exaSearchEnabled: parsed.exaSearchEnabled === true,
          firecrawlSearchEnabled: parsed.firecrawlSearchEnabled === true,
          brightDataSearchEnabled: parsed.brightDataSearchEnabled === true,
          preferredVoice: (parsed.preferredVoice && String(parsed.preferredVoice).startsWith('sarvam:'))
            ? String(parsed.preferredVoice).trim().toLowerCase()
            : normalizeLiveVoice(parsed.preferredVoice || getPreferredVoice()),
        };
      }
    } catch {
      // fallback
    }
    return DEFAULT_SETTINGS;
  });

  const [sessions, setSessions] = useState<ChatSession[]>([DEFAULT_INITIAL_SESSION]);
  const [currentSessionId, setCurrentSessionId] = useState<string>(INITIAL_SESSION_ID);
  const [loaded, setLoaded] = useState(false);
  const [showModelArena, setShowModelArena] = useState(false);
  const [arenaInitialPrompt, setArenaInitialPrompt] = useState('');
  const [showQuickSwitcher, setShowQuickSwitcher] = useState(false);
  const [isCrossVerifyEnabled, setIsCrossVerifyEnabled] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueuedMessage[]>([]);
  const [isFlushingOfflineQueue, setIsFlushingOfflineQueue] = useState(false);
  const flushingQueueRef = useRef(false);
  const [serverProviderAvailability, setServerProviderAvailability] = useState<ServerProviderAvailabilityMap | null>(null);

  // Fetch safe boolean-only backend provider availability once on mount (single source of truth)
  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/api/providers/availability'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.providerAvailability && typeof data.providerAvailability === 'object') {
          setServerProviderAvailability(data.providerAvailability as ServerProviderAvailabilityMap);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const providerStatusContext = React.useMemo(
    () =>
      buildUnifiedProviderStatusContext({
        customKeys: {
          gemini: Boolean(settings.geminiApiKey && settings.geminiApiKey.trim().length > 0),
          groq: Boolean(settings.groqApiKey && settings.groqApiKey.trim().length > 0),
          nvidia: Boolean(settings.nvidiaApiKey && settings.nvidiaApiKey.trim().length > 0),
          cloudflare: Boolean(
            settings.cloudflareAccountId &&
              settings.cloudflareAccountId.trim().length >= 8 &&
              settings.cloudflareApiToken &&
              settings.cloudflareApiToken.trim().length >= 10
          ),
          openrouter: Boolean(settings.openrouterApiKey && settings.openrouterApiKey.trim().length > 0),
          sarvam: Boolean(settings.sarvamApiKey && settings.sarvamApiKey.trim().length > 0),
        },
        serverAvailability: serverProviderAvailability,
      }),
    [
      settings.geminiApiKey,
      settings.groqApiKey,
      settings.nvidiaApiKey,
      settings.cloudflareAccountId,
      settings.cloudflareApiToken,
      settings.openrouterApiKey,
      settings.sarvamApiKey,
      serverProviderAvailability,
    ]
  );

  // Sync active theme accent & light/dark mode to root document & meta theme-color
  useEffect(() => {
    const mode = settings.colorMode === 'light' ? 'light' : 'dark';
    const rootEl = document.documentElement;
    rootEl.setAttribute('data-theme', settings.themeAccent);
    rootEl.classList.toggle('dark', mode === 'dark');
    rootEl.classList.toggle('light', mode === 'light');
    rootEl.style.colorScheme = mode;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', mode === 'light' ? '#f8fafc' : '#08090C');
    }
  }, [settings.themeAccent, settings.colorMode]);

  // Keep AppSettings preferredVoice synchronized when changed inside Mitra Live or Chat
  useEffect(() => {
    const handleExternalVoiceChange = (e: Event) => {
      const rawNext = (e as CustomEvent<{ voice?: string }>)?.detail?.voice;
      const nextVoice =
        typeof rawNext === 'string' && rawNext.startsWith('sarvam:')
          ? rawNext.trim().toLowerCase()
          : normalizeLiveVoice(rawNext || getPreferredVoice());
      setSettings((prev) =>
        prev.preferredVoice === nextVoice ? prev : { ...prev, preferredVoice: nextVoice }
      );
    };
    window.addEventListener(VOICE_CHANGED_EVENT, handleExternalVoiceChange);
    return () => {
      window.removeEventListener(VOICE_CHANGED_EVENT, handleExternalVoiceChange);
    };
  }, []);

  // Persistence check redirection: route unauthenticated users to login and exit login once authenticated
  useEffect(() => {
    if (!persistenceChecked) return;
    if (!user && !isAuthenticated) {
      setCurrentScreen('login');
    } else if (user && isAuthenticated && (currentScreen === 'login' || pendingLiveModeLaunch)) {
      setCurrentScreen('chat');
    }
  }, [persistenceChecked, user, isAuthenticated, pendingLiveModeLaunch, currentScreen]);

  const sessionStorageScope = user && user.provider !== 'guest' ? user.id : 'guest';
  const scopedSessionsKey = `tatva_ai_sessions_${sessionStorageScope}`;
  const scopedCurrentSessionKey = `tatva_ai_current_session_id_${sessionStorageScope}`;

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setStreamingReply(null);

    async function loadData() {
      try {
        let savedSessions = await storage.getItem<ChatSession[]>(scopedSessionsKey);
        let savedId = await storage.getItem<string>(scopedCurrentSessionKey);

        // One-time safe migration from legacy single-key storage strictly bound to its first authenticated owner
        if (!savedSessions && sessionStorageScope !== 'guest') {
          const legacyOwner = localStorage.getItem('tatva_ai_sessions_owner');
          if (!legacyOwner || legacyOwner === sessionStorageScope) {
            const legacyIndexedDb = await storage.getItem<ChatSession[]>('tatva_ai_sessions');
            const legacyIdDb = await storage.getItem<string>('tatva_ai_current_session_id');
            if (Array.isArray(legacyIndexedDb) && legacyIndexedDb.length > 0) {
              savedSessions = legacyIndexedDb;
              savedId = legacyIdDb;
              await storage.setItem(scopedSessionsKey, savedSessions);
              if (savedId) await storage.setItem(scopedCurrentSessionKey, savedId);
              try {
                localStorage.setItem('tatva_ai_sessions_owner', sessionStorageScope);
              } catch {
                // ignore
              }
            } else {
              const legacySessions = localStorage.getItem('tatva_ai_sessions');
              if (legacySessions) {
                try {
                  const parsedLegacy = JSON.parse(legacySessions);
                  if (Array.isArray(parsedLegacy)) {
                    savedSessions = parsedLegacy;
                    await storage.setItem(scopedSessionsKey, savedSessions);
                    const legacyId = localStorage.getItem('tatva_ai_current_session_id');
                    if (legacyId) {
                      savedId = legacyId;
                      await storage.setItem(scopedCurrentSessionKey, savedId);
                      localStorage.removeItem('tatva_ai_current_session_id');
                    }
                    try {
                      localStorage.setItem('tatva_ai_sessions_owner', sessionStorageScope);
                    } catch {
                      // ignore
                    }
                  }
                  localStorage.removeItem('tatva_ai_sessions');
                } catch {
                  try {
                    localStorage.removeItem('tatva_ai_sessions');
                  } catch {
                    // ignore
                  }
                }
              }
            }
          }
        }

        if (cancelled) return;

        if (Array.isArray(savedSessions) && savedSessions.length > 0) {
          setSessions(savedSessions);
          if (savedId && savedSessions.some((s) => s.id === savedId)) {
            setCurrentSessionId(savedId);
          } else {
            setCurrentSessionId(savedSessions[0].id);
          }
        } else {
          const cached = await loadCachedConversations(sessionStorageScope);
          if (cached && cached.length > 0) {
            setSessions(cached);
            setCurrentSessionId(savedId && cached.some((s) => s.id === savedId) ? savedId : cached[0].id);
          } else {
            setSessions([DEFAULT_INITIAL_SESSION]);
            setCurrentSessionId(INITIAL_SESSION_ID);
          }
        }
        const pendingQueue = await getOfflineQueue(sessionStorageScope);
        if (!cancelled) setOfflineQueue(pendingQueue);
      } catch (e) {
        console.error('Failed to load sessions from IndexedDB', e);
        const cached = await loadCachedConversations(sessionStorageScope);
        if (!cancelled && cached && cached.length > 0) {
          setSessions(cached);
          setCurrentSessionId(cached[0].id);
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }
    loadData();
    return () => {
      cancelled = true;
    };
  }, [scopedSessionsKey, scopedCurrentSessionKey, sessionStorageScope]);

  const currentSession =
    sessions.find((s) => s.id === currentSessionId) || sessions[0] || DEFAULT_INITIAL_SESSION;
  const messages = currentSession.messages || [INITIAL_GREETING];

  // Save settings on update
  useEffect(() => {
    safeStorageSet('tatva_ai_settings', settings);
  }, [settings]);
  // Mirror recent conversations into localforage IndexedDB offline cache
  useEffect(() => {
    if (!loaded || sessions.length === 0) return;
    const t = setTimeout(() => {
      void cacheRecentConversations(sessionStorageScope, sessions);
    }, 600);
    return () => clearTimeout(t);
  }, [loaded, sessions, sessionStorageScope]);
  // Global Ctrl+K / Cmd+K shortcut for Quick Switcher command palette
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowQuickSwitcher((prev) => !prev);
      } else if (e.key === 'Escape') {
        setShowQuickSwitcher(false);
        setShowModelArena(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Warn user before leaving if an AI stream or autonomous build is actively running
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const activeStreamRef = (
        window as Window & { __tattvaActiveStreamAbortRef?: { current: AbortController | null } }
      ).__tattvaActiveStreamAbortRef;
      const isBuildingOrStreaming = Boolean(
        activeStreamRef && activeStreamRef.current !== null
      );
      if (isBuildingOrStreaming) {
        e.preventDefault();
        e.returnValue = 'An AI response or build is currently in progress. Are you sure you want to leave?';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  // Debounced IndexedDB persistence strictly scoped per Firebase user UID
  useEffect(() => {
    if (!loaded) return; // Wait for initial load to avoid overwriting empty state
    const targetSessionsKey = scopedSessionsKey;
    const targetCurrentKey = scopedCurrentSessionKey;
    const timer = setTimeout(() => {
      storage.setItem(targetSessionsKey, sessions);
      storage.setItem(targetCurrentKey, currentSessionId);
    }, 350);
    return () => clearTimeout(timer);
  }, [sessions, currentSessionId, loaded, scopedSessionsKey, scopedCurrentSessionKey]);

  // Dynamically synchronize the active brand title & welcome greeting if the user changes appName or UI language
  useEffect(() => {
    const brand = resolveActiveBrandIdentity(settings.appName);
    const localizedBrand = getLocalizedBrandNames(brand, uiLanguage);
    const activeName = brand.fullName;
    if (typeof document !== 'undefined') {
      document.title = localizedBrand.isDevanagari
        ? `${localizedBrand.fullName} • ${brand.englishName} — Personal AI Assistant`
        : `${localizedBrand.fullName} — Personal AI Assistant`;
    }
    setSessions((prev) =>
      prev.map((session) => {
        if (
          session.messages.length === 1 &&
          session.messages[0].id.startsWith('welcome-')
        ) {
          const updatedGreeting = buildWelcomeGreeting(activeName, session.messages[0].id, uiLanguage);
          updatedGreeting.timestamp = session.messages[0].timestamp || updatedGreeting.timestamp;
          return { ...session, messages: [updatedGreeting] };
        }
        return session;
      })
    );
  }, [settings.appName, uiLanguage]);

  // Helper to update active session messages (persisted locally in IndexedDB; semantic RAG turns archived in Chroma Vector DB)
  const setMessages = (
    updater: MobileChatMessage[] | ((prev: MobileChatMessage[]) => MobileChatMessage[]),
    promptTitleCandidate?: string,
    _shouldPersist: boolean = true,
    explicitSessionId?: string
  ) => {
    setSessions((prevSessions) => {
      const baseSessions = prevSessions.length > 0 ? prevSessions : [DEFAULT_INITIAL_SESSION];
      const requestedId = explicitSessionId || currentSessionId;
      const targetId = baseSessions.some((s) => s.id === requestedId)
        ? requestedId
        : baseSessions[0].id;

      return baseSessions.map((session) => {
        if (session.id !== targetId) return session;
        const prevMsgs = session.messages || [];
        const newMsgs = typeof updater === 'function' ? updater(prevMsgs) : updater;

        let newTitle = session.title;
        if (
          (session.title === t('chat.newConversation') || session.title === '\u0928\u0908 \u092C\u093E\u0924\u091A\u0940\u0924' || session.title === 'New Chat' || !session.title) &&
          promptTitleCandidate &&
          promptTitleCandidate.trim().length > 0
        ) {
          newTitle = promptTitleCandidate.trim().slice(0, 32);
          if (promptTitleCandidate.length > 32) newTitle += '...';
        }

        return {
          ...session,
          title: newTitle,
          updatedAt: new Date().toISOString(),
          messages: newMsgs,
        };
      });
    });
  };

  const handleSelectSession = (sessionId: string) => {
    setCurrentSessionId(sessionId);
    setCurrentScreen('chat');
  };

  const handleNewChat = () => {
    const newId = `session-${Date.now()}`;
    const newSession: ChatSession = {
      id: newId,
      title: t('chat.newConversation'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [buildWelcomeGreeting(settings.appName, `welcome-${Date.now()}`)],
    };
    setSessions((prev) => [newSession, ...prev]);
    setCurrentSessionId(newId);
    setCurrentScreen('chat');
  };

  const handleRenameSession = (sessionId: string, newTitle: string) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId ? { ...s, title: newTitle, updatedAt: new Date().toISOString() } : s
      )
    );
  };

  const handleTogglePinSession = (sessionId: string) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId ? { ...s, isPinned: !s.isPinned, updatedAt: new Date().toISOString() } : s
      )
    );
  };

  const handleDeleteSession = (sessionId: string) => {
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== sessionId);
      if (remaining.length === 0) {
        const freshId = `session-${Date.now()}`;
        const fresh: ChatSession = {
          id: freshId,
          title: t('chat.newConversation'),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          messages: [buildWelcomeGreeting(settings.appName, `welcome-${Date.now()}`)],
        };
        setCurrentSessionId(freshId);
        return [fresh];
      }
      if (sessionId === currentSessionId) {
        setCurrentSessionId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleClearHistory = () => {
    const freshId = `session-${Date.now()}`;
    const freshSession: ChatSession = {
      id: freshId,
      title: t('chat.newConversation'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [buildWelcomeGreeting(settings.appName, `welcome-${Date.now()}`)],
    };
    setSessions([freshSession]);
    setCurrentSessionId(freshId);
    void storage.removeItem(scopedSessionsKey).catch(() => {});
    void storage.removeItem(scopedCurrentSessionKey).catch(() => {});
    try {
      localStorage.removeItem('tatva_ai_sessions');
      localStorage.removeItem('tatva_ai_current_session_id');
      localStorage.removeItem(scopedSessionsKey);
      localStorage.removeItem(scopedCurrentSessionKey);
    } catch {
      // ignore restricted localStorage
    }
  };

  const handleImportVaultSessions = (restoredSessions: ChatSession[], writingStyleCard?: string) => {
    if (!Array.isArray(restoredSessions) || restoredSessions.length === 0) return;
    setSessions((prev) => {
      const existingIds = new Set(restoredSessions.map((s) => s.id));
      const merged = [...restoredSessions, ...prev.filter((s) => !existingIds.has(s.id))];
      return merged.slice(0, 60);
    });
    setCurrentSessionId(restoredSessions[0].id);
    if (typeof writingStyleCard === 'string') {
      handleUpdateSettings({ writingStyleCard });
    }
  };

  const [lastImageDebug, setLastImageDebug] = useState<ImageDebugInfo | null>(null);

  const handleUpdateSettings = (newSettings: Partial<AppSettings>) => {
    let nextPatch = newSettings;
    if (typeof newSettings.preferredVoice === 'string') {
      const normalized = setPreferredVoice(newSettings.preferredVoice);
      nextPatch = { ...newSettings, preferredVoice: normalized };
    }
    setSettings((prev) => ({ ...prev, ...nextPatch }));
  };

  const cycleTheme = () => {
    const themes: ThemeAccent[] = ['violet', 'amber', 'cyan', 'emerald'];
    const currentIndex = themes.indexOf(settings.themeAccent);
    const nextTheme = themes[(currentIndex + 1) % themes.length];
    handleUpdateSettings({ themeAccent: nextTheme });
  };

  const setTheme = (theme: ThemeAccent) => {
    handleUpdateSettings({ themeAccent: theme });
  };

  const toggleColorMode = () => {
    const nextMode = settings.colorMode === 'light' ? 'dark' : 'light';
    handleUpdateSettings({ colorMode: nextMode });
  };

  // Send message with Optimistic UI + Isolated Active Bubble Streaming + Payload Trimming
  const handleSendMessage = async (
    text: string,
    attachmentInput?:
      | { data?: string; fileUri?: string; mimeType: string; name: string; size?: number; previewUrl?: string; status?: 'uploading' | 'ready' | 'error' }
      | Array<{ data?: string; fileUri?: string; mimeType: string; name: string; size?: number; previewUrl?: string; status?: 'uploading' | 'ready' | 'error' }>,
    options?: {
      councilMode?: boolean;
      crossVerify?: boolean;
      turnstileToken?: string;
      idempotencyKey?: string;
      sessionIdOverride?: string;
      internalPrompt?: string;
      artifactContinuation?: ArtifactContinuationContext;
    }
  ): Promise<{ ok: boolean; error?: string; retryable?: boolean; aborted?: boolean; queued?: boolean }> => {
    const artifactContinuation = options?.artifactContinuation;
    const effectiveApiPrompt = options?.internalPrompt || text;
    const safeDisplayText = sanitizeContinuationMarkerText(text, settings.uiLanguage) || text;
    const rawAttachments = (Array.isArray(attachmentInput) ? attachmentInput : attachmentInput ? [attachmentInput] : []).filter(
      (a): a is NonNullable<typeof a> =>
        Boolean(a && a.status !== 'uploading' && a.status !== 'error' && (a.fileUri || a.data))
    );
    const primaryAttachment = rawAttachments[0];
    if (!text && rawAttachments.length === 0) return { ok: false, error: 'Empty message', retryable: false };
    const effectiveSessionId = options?.sessionIdOverride || currentSessionId;
    // Honest offline queue: never fake-send when device has no internet
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const queued = await enqueueOfflineMessage(sessionStorageScope, {
        idempotencyKey: options?.idempotencyKey,
        sessionId: effectiveSessionId,
        prompt: safeDisplayText,
        attachments:
          rawAttachments.length > 0
            ? rawAttachments.map((a) => ({
                data: a.data || '',
                ...(a.fileUri ? { fileUri: a.fileUri } : {}),
                mimeType: a.mimeType,
                name: a.name,
                ...(a.size ? { size: a.size } : {}),
                ...(a.previewUrl ? { previewUrl: a.previewUrl } : {}),
              }))
            : undefined,
        crossVerify: options?.crossVerify,
      });
      setOfflineQueue((prev) => (prev.some((m) => m.id === queued.id) ? prev : [...prev, queued]));
      const offlineTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const pendingNoticeMsg: MobileChatMessage = {
        id: `offline-pending-${queued.id}`,
        role: 'user',
        content: safeDisplayText,
        timestamp: offlineTime,
        error: t('app.offlineQueuedNotice'),
      };
      setMessages(
        (prev) => (prev.some((m) => m.id === pendingNoticeMsg.id) ? prev : [...prev, pendingNoticeMsg]),
        safeDisplayText || undefined,
        true,
        effectiveSessionId
      );
      return { ok: false, queued: true, retryable: true, error: 'Device offline; queued reliably.' };
    }
    if (isSendingRef.current) return { ok: false, retryable: true, error: 'Another message is currently sending.' };

    const targetSessionId = effectiveSessionId;
    const priorMessagesSnapshot = messages.slice(-16);
    const imageAttachments = rawAttachments.filter((a) => a.mimeType.startsWith('image/'));
    const nonImageAttachments = rawAttachments.filter((a) => !a.mimeType.startsWith('image/'));
    const hasImage = imageAttachments.length > 0;
    const hasDoc = nonImageAttachments.length > 0;
    const firstImageAttachment = imageAttachments[0];
    const firstNonImageAttachment = nonImageAttachments[0];
    const recentChatImageUrl = !hasImage
      ? [...messages]
          .slice(-6)
          .reverse()
          .map((m) => m.generatedImageUrl || m.imageUri)
          .find((u): u is string => typeof u === 'string' && u.startsWith('data:image/'))
      : undefined;

    isSendingRef.current = true;

    // Abort any existing stream before starting a new one
    if (activeStreamAbortRef.current) {
      activeStreamAbortRef.current.abort();
      activeStreamAbortRef.current = null;
    }
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    const abortController = new AbortController();
    activeStreamAbortRef.current = abortController;

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const rawAttachmentImageUrl =
      hasImage && firstImageAttachment && firstImageAttachment.data
        ? firstImageAttachment.data.startsWith('data:')
          ? firstImageAttachment.data
          : `data:${firstImageAttachment.mimeType || 'image/jpeg'};base64,${firstImageAttachment.data}`
        : undefined;

    // OPTIMISTIC UI: Render the user message + active assistant bubble immediately on submit
    const userMessage: MobileChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: safeDisplayText,
      timestamp: nowTime,
      imageUri: rawAttachmentImageUrl,
      documentName:
        nonImageAttachments.length > 0
          ? nonImageAttachments.map((a) => a.name).join(', ')
          : undefined,
      attachments:
        rawAttachments.length > 0
          ? rawAttachments.map((a) => {
              const computedPreviewUrl =
                a.previewUrl ||
                (a.mimeType.startsWith('image/') && a.data
                  ? a.data.startsWith('data:')
                    ? a.data
                    : `data:${a.mimeType};base64,${a.data}`
                  : undefined);
              // Keep original inline `data` whenever it isn't already identical to `previewUrl`
              // so audio, PDFs, documents, and HD images survive Retry intact.
              const shouldKeepData = Boolean(a.data && a.data !== computedPreviewUrl);
              return {
                name: a.name,
                mimeType: a.mimeType,
                ...(shouldKeepData ? { data: a.data } : {}),
                ...(a.fileUri ? { fileUri: a.fileUri } : {}),
                ...(a.size ? { size: a.size } : {}),
                ...(computedPreviewUrl ? { previewUrl: computedPreviewUrl } : {}),
              };
            })
          : undefined,
      requestOptions:
        options?.councilMode || options?.crossVerify
          ? {
              ...(typeof options?.councilMode === 'boolean' ? { councilMode: options.councilMode } : {}),
              ...(typeof options?.crossVerify === 'boolean' ? { crossVerify: options.crossVerify } : {}),
            }
          : undefined,
    };

    const aiMessageId = `model-${Date.now()}`;
    const initialAiMessage: MobileChatMessage = {
      id: aiMessageId,
      role: 'model',
      content: '',
      timestamp: nowTime,
      modelName: settings.primaryModel === 'auto' ? 'Auto Cascade' : settings.primaryModel,
      isStreaming: true,
    };

    setMessages(
      (prev) => [...prev, userMessage],
      safeDisplayText || rawAttachments.map((a) => a.name).join(', '),
      true,
      targetSessionId
    );
    if (rawAttachments.length > 0) {
      setSessions((prevSessions) =>
        prevSessions.map((s) => {
          if (s.id !== targetSessionId) return s;
          let updatedFiles = [...(s.uploadedFiles || [])];
          for (const att of rawAttachments) {
            const nextEntry = {
              fileName:
                att.name || (att.mimeType.startsWith('image/') ? 'uploaded-image.png' : 'uploaded-file'),
              fileType: att.mimeType || 'application/octet-stream',
              summary: text ? text.slice(0, 180) : `Uploaded ${att.name}`,
              uploadedAt: new Date().toISOString(),
            };
            updatedFiles = [nextEntry, ...updatedFiles.filter((f) => f.fileName !== nextEntry.fileName)];
          }
          return { ...s, uploadedFiles: updatedFiles.slice(0, 30) };
        })
      );
      for (const att of nonImageAttachments) {
        saveLibraryItem({
          type: 'file',
          title: att.name || t('library.typeFile'),
          prompt: text || t('app.analyzeFilePrompt', { file: att.name }),
          fileName: att.name,
          fileMimeType: att.mimeType,
          inputSummary: `MIME: ${att.mimeType}`,
          sessionId: targetSessionId,
        }).catch(() => {});
      }
    }
    setStreamingReply({ sessionId: targetSessionId, message: initialAiMessage });
    setIsLoading(true);

    const classifyHeaders: Record<string, string> = {};
    const safeGem = toSafeCredentialHeader(settings.geminiApiKey);
    const safeGrq = toSafeCredentialHeader(settings.groqApiKey);
    const safeNv = toSafeCredentialHeader(settings.nvidiaApiKey);
    const safeOr = toSafeCredentialHeader(settings.openrouterApiKey);
    const safeCfAcct = toSafeCredentialHeader(settings.cloudflareAccountId);
    const safeCfTok = toSafeCredentialHeader(settings.cloudflareApiToken);
    const safeSarv = toSafeCredentialHeader(settings.sarvamApiKey);
    if (safeGem) classifyHeaders['x-gemini-api-key'] = safeGem;
    if (safeGrq) classifyHeaders['x-groq-api-key'] = safeGrq;
    if (safeNv) classifyHeaders['x-nvidia-api-key'] = safeNv;
    if (safeOr) classifyHeaders['x-openrouter-api-key'] = safeOr;
    if (safeCfAcct) classifyHeaders['x-cloudflare-account-id'] = safeCfAcct;
    if (safeCfTok) classifyHeaders['x-cloudflare-api-token'] = safeCfTok;
    if (safeSarv) classifyHeaders['x-sarvam-api-key'] = safeSarv;
    const fbClassifyHeaders = await getFirebaseAuthHeaders();
    if (fbClassifyHeaders['Authorization']) {
      classifyHeaders['Authorization'] = fbClassifyHeaders['Authorization'];
    }

    const decision =
      artifactContinuation || text.trim().length === 0
        ? routeAutoHybridCascade(text, artifactContinuation ? false : hasImage, artifactContinuation ? false : hasDoc, settings.primaryModel)
        : await routeAutoHybridCascadeAsync(text, hasImage, hasDoc, settings.primaryModel, classifyHeaders, Boolean(recentChatImageUrl));

    console.info('[Cascade Routing Decision]:', decision);

    const activeEditSourceUrl = rawAttachmentImageUrl || recentChatImageUrl;

    if (
      !artifactContinuation &&
      decision.intent === 'IMAGE_GENERATION' &&
      decision.requestedOutput === 'image' &&
      decision.confidence >= 0.85 &&
      !hasImage &&
      !hasDoc
    ) {
      // Undo optimistic chat placeholders and delegate directly to Image Studio generator
      setStreamingReply(null);
      setMessages((prev) => prev.filter((m) => m.id !== userMessage.id), undefined, true, targetSessionId);
      activeStreamAbortRef.current = null;
      isSendingRef.current = false;
      setIsLoading(false);
      handleGenerateImage(text);
      return { ok: true };
    }

    if (
      !artifactContinuation &&
      decision.intent === 'IMAGE_EDITING' &&
      decision.requestedOutput === 'image' &&
      decision.confidence >= 0.85 &&
      activeEditSourceUrl
    ) {
      setStreamingReply({
        sessionId: targetSessionId,
        message: {
          ...initialAiMessage,
          content: t('app.editingImageStatus'),
          modelName: 'Image Edit Pipeline',
        },
      });

      try {
        const compressedSource = activeEditSourceUrl.startsWith('data:image/')
          ? (await compressImageDataUrl(activeEditSourceUrl)).dataUrl
          : activeEditSourceUrl;
        const reqBody: Record<string, unknown> = {
          prompt: text,
          aspectRatio: 'match_input_image',
          conversationId: targetSessionId,
          sourceImage: compressedSource,
        };
        const safeEditGem = toSafeCredentialHeader(settings.geminiApiKey);
        if (safeEditGem) reqBody.apiKey = safeEditGem;

        const fbHeaders = await getFirebaseAuthHeaders();
        const rawEditHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'x-gemini-api-key': safeEditGem,
          'x-groq-api-key': toSafeCredentialHeader(settings.groqApiKey),
          'x-nvidia-api-key': toSafeCredentialHeader(settings.nvidiaApiKey),
          'x-openrouter-api-key': toSafeCredentialHeader(settings.openrouterApiKey),
          'x-cloudflare-account-id': toSafeCredentialHeader(settings.cloudflareAccountId),
          'x-cloudflare-api-token': toSafeCredentialHeader(settings.cloudflareApiToken),
          ...getAuthHeaders(),
          ...fbHeaders,
        };
        const editHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(rawEditHeaders)) {
          const cleanVal = toSafeIsoHeader(v);
          if (cleanVal) editHeaders[k] = cleanVal;
        }

        const editAbort = new AbortController();
        activeStreamAbortRef.current = editAbort;
        const editTimer = setTimeout(() => editAbort.abort(), 90000);
        const res = await fetch(apiUrl('/api/generate-image'), {
          method: 'POST',
          headers: editHeaders,
          body: JSON.stringify(reqBody),
          signal: editAbort.signal,
        }).finally(() => clearTimeout(editTimer));

        const rawEditText = await res.text();
        let data: {
          imageUrl?: string;
          diagnosticNote?: string;
          engine?: string;
          model?: string;
          provider?: string;
          latencyMs?: number;
          rawError?: string;
          error?: string;
        } = {};
        if (rawEditText && !rawEditText.trim().startsWith('<')) {
          try {
            data = JSON.parse(rawEditText) as typeof data;
          } catch {
            data = { error: rawEditText };
          }
        }
        if (res.ok && data.imageUrl) {
          const noteLine = data.diagnosticNote ? `\n\n_${data.diagnosticNote}_` : '';
          const outputText = t('app.editedImageReady', { prompt: text }) + noteLine;
          setStreamingReply(null);
          setMessages((prev) => [
            ...prev,
            {
              ...initialAiMessage,
              content: outputText,
              generatedImageUrl: data.imageUrl,
              modelName: data.engine || data.model || 'Hybrid Image Edit Engine',
              provider: data.provider || 'Hybrid Vision + Flux',
              latencyMs: data.latencyMs,
              isStreaming: false,
            },
          ], undefined, true, targetSessionId);
          saveLibraryItem({
            type: 'image',
            title: text.slice(0, 80) || t('library.typeEditedImage'),
            prompt: text,
            sourceImageUri: compressedSource,
            imageUrl: data.imageUrl,
            isEditedImage: true,
            modelName: data.engine || data.model || 'Hybrid Image Edit Engine',
            provider: data.provider || 'Cloudflare FLUX.2 / NIM',
            sessionId: targetSessionId,
          }).catch(() => {});
        } else {
          throw new Error(
            data.rawError ||
              data.error ||
              (rawEditText.trim().startsWith('<')
                ? t('app.imageEditServerBusy', { status: res.status })
                : `Image editing failed (HTTP ${res.status})`)
          );
        }
      } catch (err: unknown) {
        setStreamingReply(null);
        const typedErr = err instanceof Error ? err : new Error(String(err || 'Image editing failed'));
        const isAbort = typedErr.name === 'AbortError';
        if (!isAbort) {
          setMessages((prev) => [
            ...prev,
            {
              ...initialAiMessage,
              content: t('app.imageEditError', { error: typedErr.message }),
              modelName: 'Image Edit Pipeline',
              isStreaming: false,
            },
          ], undefined, true, targetSessionId);
        }
        return {
          ok: false,
          aborted: isAbort,
          error: typedErr.message || 'Image editing failed',
          retryable: !isAbort,
        };
      } finally {
        activeStreamAbortRef.current = null;
        isSendingRef.current = false;
        setIsLoading(false);
      }
      return { ok: true };
    }

    /**
     * Exponential Backoff with Jitter function to gracefully handle 429 & 5xx errors
     * preserving the user's active session state across attempts.
     */
    const calculateExponentialBackoffWithJitter = (
      attempt: number,
      baseDelayMs: number = 900,
      maxDelayMs: number = 6000
    ): number => {
      const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
      return Math.floor(250 + Math.random() * (expDelay - 250));
    };

    const parseClientRetryAfterMs = (headerValue: string | null): number | null => {
      if (!headerValue) return null;
      const trimmed = headerValue.trim();
      if (!trimmed) return null;
      const numericSeconds = Number(trimmed);
      if (Number.isFinite(numericSeconds) && numericSeconds >= 0) {
        return Math.min(Math.max(Math.round(numericSeconds * 1000), 400), 15000);
      }
      const targetDateMs = Date.parse(trimmed);
      if (!Number.isNaN(targetDateMs)) {
        const delta = targetDateMs - Date.now();
        if (delta > 0) return Math.min(Math.max(delta, 400), 15000);
      }
      return null;
    };

    const MAX_RETRIES = 2;
    let attempt = 0;
    let res: Response | null = null;
    let detectedIsFallback = false;

    try {
      // Lean Payload Trimming: strip base64 blobs & truncate oversized prior turns (ChromaDB holds full docs)
      const historyPayload = priorMessagesSnapshot.map((m) => {
        const baseText = m.role === 'user' ? sanitizeContinuationMarkerText(m.content || '') : String(m.content || '');
        const cleaned = baseText
          .replace(/!\[[^\]]*\]\(data:image\/[^)]+\)/g, '[Generated Image]')
          .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\r\n]+/g, '[Image Data]');
        return {
          role: m.role,
          content: cleaned.length > 3200 ? `${cleaned.slice(0, 3200)}\n...[trimmed]` : cleaned,
        };
      });

      const toSafeHeaderValue = (val: string | undefined | null): string => toSafeIsoHeader(val);

      // Resolve Firebase auth headers & image compression concurrently, then run authenticated RAG lookup if signed in
      const [fbHeaders, compressedAttachments] = await Promise.all([
        getFirebaseAuthHeaders(),
        Promise.all(
          rawAttachments.map((att) =>
            att.mimeType.startsWith('image/') &&
            !att.fileUri &&
            typeof att.data === 'string' &&
            att.data.startsWith('data:image/')
              ? compressImageDataUrl(att.data)
                  .then((c) => ({ ...att, data: c.dataUrl, mimeType: c.mimeType }))
                  .catch(() => att)
              : Promise.resolve(att)
          )
        ),
      ]);

      const canQueryRagWorker =
        !artifactContinuation &&
        text.trim().length >= 15 &&
        Boolean(ragWorkerRef.current) &&
        Boolean(fbHeaders['Authorization']) &&
        Boolean(user?.id) &&
        user?.provider !== 'guest' &&
        !String(user?.id).startsWith('guest-');

      const memoryContext = canQueryRagWorker
        ? await new Promise<string>((resolve) => {
            const worker = ragWorkerRef.current!;
            const handleMessage = (e: MessageEvent) => {
              if (e.data?.type === 'RAG_MEMORY_RESULT') {
                clearTimeout(timeout);
                worker.removeEventListener('message', handleMessage);
                resolve(String(e.data.memoryAnchorString || '').slice(0, 3000));
              }
            };
            const timeout = setTimeout(() => {
              worker.removeEventListener('message', handleMessage);
              resolve('');
            }, 400);
            worker.addEventListener('message', handleMessage);
            worker.postMessage({
              type: 'FETCH_RAG_MEMORY',
              payload: {
                userId: user!.id,
                prompt: text,
                sessionId: targetSessionId,
                authHeaders: fbHeaders,
              },
            });
          })
        : '';

      const rawHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream',
        'x-app-name': encodeURIComponent(resolveActiveBrandIdentity(settings.appName).fullName),
        'x-gemini-api-key': toSafeCredentialHeader(settings.geminiApiKey),
        'x-groq-api-key': toSafeCredentialHeader(settings.groqApiKey),
        'x-nvidia-api-key': toSafeCredentialHeader(settings.nvidiaApiKey),
        'x-openrouter-api-key': toSafeCredentialHeader(settings.openrouterApiKey),
        'x-cloudflare-account-id': toSafeCredentialHeader(settings.cloudflareAccountId),
        'x-cloudflare-api-token': toSafeCredentialHeader(settings.cloudflareApiToken),
        'x-sarvam-api-key': toSafeCredentialHeader(settings.sarvamApiKey),
        ...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
        ...(options?.turnstileToken ? { 'cf-turnstile-response': options.turnstileToken } : {}),
        ...getAuthHeaders(),
        ...fbHeaders,
      };

      const requestHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawHeaders)) {
        const safeVal = toSafeHeaderValue(v);
        if (safeVal) requestHeaders[k] = safeVal;
      }

      const primaryImgAtt = compressedAttachments.find(
        (a) => a.mimeType.startsWith('image/') && !a.fileUri && Boolean(a.data)
      );
      const primaryFileAtt = compressedAttachments.find(
        (a) => !a.mimeType.startsWith('image/') && !a.fileUri && Boolean(a.data)
      );
      const bodyObj: Record<string, any> = {
        prompt: effectiveApiPrompt,
        clientMemoryContext: memoryContext || undefined,
        history: historyPayload,
        conversationId: targetSessionId,
        sessionId: targetSessionId,
        userId: user?.id || 'anonymous',
        image: primaryImgAtt
          ? { data: primaryImgAtt.data, mimeType: primaryImgAtt.mimeType, name: primaryImgAtt.name }
          : undefined,
        file: primaryFileAtt
          ? { data: primaryFileAtt.data, mimeType: primaryFileAtt.mimeType, name: primaryFileAtt.name }
          : undefined,
        files:
          compressedAttachments.length > 0
            ? compressedAttachments.map((a) =>
                a.fileUri
                  ? { fileUri: a.fileUri, mimeType: a.mimeType, name: a.name }
                  : { data: a.data || '', mimeType: a.mimeType, name: a.name }
              )
            : undefined,
        documentText:
          compressedAttachments.length === 1 &&
          primaryFileAtt &&
          primaryFileAtt.data &&
          !primaryFileAtt.data.startsWith('data:')
            ? primaryFileAtt.data
            : undefined,
        primaryModel: settings.primaryModel,
        thinkingLevel: settings.thinkingLevel,
        searchEnabled: settings.searchGrounding === true,
        exaEnabled: settings.exaSearchEnabled === true,
        firecrawlEnabled: settings.firecrawlSearchEnabled === true,
        brightDataEnabled: settings.brightDataSearchEnabled === true,
        cascadeIntent: decision.intent,
        requestedOutput: decision.requestedOutput,
        intentConfidence: decision.confidence,
        semanticRoute: decision.semanticRoute,
        appName: resolveActiveBrandIdentity(settings.appName).fullName,
        preferredLanguage: settings.preferredLanguage || 'auto',
        stream: true,
        councilMode: options?.councilMode === true,
        ...(options?.turnstileToken ? { turnstileToken: options.turnstileToken } : {}),
      };
      const requestBody = JSON.stringify(bodyObj);
      const crossVerifyPromise =
        options?.crossVerify === true && !hasImage && text.trim().length > 0
          ? fetch(apiUrl('/api/chat/cross-verify'), {
              method: 'POST',
              headers: {
                ...requestHeaders,
                Accept: 'application/json',
              },
              body: JSON.stringify({ prompt: text.trim() }),
              signal: abortController.signal,
            })
              .then(async (cvRes) => {
                if (!cvRes.ok) return undefined;
                const cvJson = await cvRes.json().catch(() => null);
                return cvJson?.consensus || undefined;
              })
              .catch(() => undefined)
          : Promise.resolve(undefined);

      // Bounded retry loop with Exponential Backoff + Jitter for 429 & 5xx
      while (attempt <= MAX_RETRIES) {
        try {
          res = await fetch(apiUrl('/api/chat'), {
            method: 'POST',
            headers: requestHeaders,
            body: requestBody,
            signal: abortController.signal,
          });

          // Check if upstream returned a retryable 429 (Rate Limit/Quota) or 5xx server error
          if (res.status === 429 || res.status >= 500) {
            let parsedErrPayload: { allProvidersFailed?: boolean; errorCategory?: string } | null = null;
            const errContentType = (res.headers.get('content-type') || '').toLowerCase();
            if (!errContentType.includes('text/event-stream')) {
              try {
                const rawErrTxt = await res.clone().text();
                if (rawErrTxt && !rawErrTxt.trim().startsWith('<')) {
                  parsedErrPayload = JSON.parse(rawErrTxt) as { allProvidersFailed?: boolean; errorCategory?: string };
                }
              } catch {
                parsedErrPayload = null;
              }
            }

            const isTerminalBackendExhaustion = Boolean(
              parsedErrPayload?.allProvidersFailed === true ||
              parsedErrPayload?.errorCategory === 'MISSING_PROVIDER_API_KEY'
            );

            if (!isTerminalBackendExhaustion && attempt < MAX_RETRIES) {
              const headerDelayMs = parseClientRetryAfterMs(res.headers.get('retry-after'));
              const jitterDelay = headerDelayMs ?? calculateExponentialBackoffWithJitter(attempt);
              attempt++;
              console.info(`[Exponential Backoff + Jitter] HTTP ${res.status}. Retrying attempt ${attempt}/${MAX_RETRIES} in ${jitterDelay}ms...`);

              // Preserve session state and provide real-time reassurance in isolated active bubble
              setStreamingReply({
                sessionId: targetSessionId,
                message: {
                  ...initialAiMessage,
                  content: t('app.serverBusyRetry', { status: res!.status, attempt, max: MAX_RETRIES }),
                  isStreaming: true,
                },
              });

              await new Promise((resolve) => setTimeout(resolve, jitterDelay));
              continue; // Next attempt with Retry-After or new jitter delay
            }
          }

          if (!res.ok) {
            const errType = (res.headers.get('content-type') || '').toLowerCase();
            const diag = formatSafeApiErrorDiagnostic({
              status: res.status,
              contentType: errType,
              endpoint: apiUrl('/api/chat'),
            });
            let errorMsg = `Server responded with ${res.status}${diag}`;
            let isHtmlErr = errType.includes('text/html');
            let parsedErrCode: string | undefined;
            try {
              const rawTxt = await res.text();
              if (rawTxt && (rawTxt.trim().startsWith('<') || rawTxt.includes('<!DOCTYPE'))) {
                isHtmlErr = true;
                const baseDiag = diagnoseApiBaseConfig('/api/chat');
                const apkHint = baseDiag.issue ? ` ${baseDiag.issue}` : '';
                errorMsg = t('app.invalidHtmlResponse', { status: res.status }) + `${apkHint}${diag}`;
              } else if (rawTxt) {
                const parsed = JSON.parse(rawTxt);
                if (parsed?.error) errorMsg = `${parsed.error}${diag}`;
                if (typeof parsed?.code === 'string') parsedErrCode = parsed.code;
              }
            } catch {
              // Ignore non-JSON errors
            }
            const clientErr = new Error(errorMsg) as Error & {
              nonRetryable?: boolean;
              code?: string;
              httpStatus?: number;
              errorKind?: string;
            };
            clientErr.httpStatus = res.status;
            if (isHtmlErr) {
              clientErr.code = 'INVALID_HTML_RESPONSE';
              clientErr.errorKind = 'http_html_error';
            } else if (res.status === 401 || res.status === 403) {
              clientErr.errorKind = 'auth_error';
            } else if (parsedErrCode) {
              clientErr.code = parsedErrCode;
            }
            clientErr.nonRetryable =
              (res.status >= 400 && res.status < 500 && res.status !== 429) ||
              attempt >= MAX_RETRIES;
            throw clientErr;
          }

          // Successful connection established, break retry loop to process stream
          break;
        } catch (fetchErr: unknown) {
          const errObj = (fetchErr && typeof fetchErr === 'object' ? fetchErr : {}) as {
            name?: string;
            message?: string;
            nonRetryable?: boolean;
          };
          if (errObj.name === 'AbortError' || errObj.nonRetryable) throw fetchErr;

          if (attempt < MAX_RETRIES) {
            const jitterDelay = calculateExponentialBackoffWithJitter(attempt);
            attempt++;
            console.info(`[Exponential Backoff + Jitter] Connection error (${errObj.message || String(fetchErr)}). Retrying attempt ${attempt}/${MAX_RETRIES} in ${jitterDelay}ms...`);

            setStreamingReply({
              sessionId: targetSessionId,
              message: {
                ...initialAiMessage,
                content: t('app.networkRetry', { attempt, max: MAX_RETRIES }),
                isStreaming: true,
              },
            });

            await new Promise((resolve) => setTimeout(resolve, jitterDelay));
            continue;
          }
          throw fetchErr;
        }
      }

      if (!res || !res.ok) {
        throw new Error(t('app.retriesExhausted'));
      }

      const contentType = res.headers.get('content-type') || '';
      let streamAccumulator = createOrderedStreamAccumulator();
      let autoStreamSequence = 0;
      let fullAccumulated = '';
      let fullThought = '';
      let reasoningChars = 0;
      let hasReasoningOnly = false;
      let detectedProcessSteps: ChatProcessStep[] = [];
      let detectedModel = settings.primaryModel || 'gemini-helium';
      let detectedProvider = '';
      let detectedModelId = '';
      let detectedFriendlyName = '';
      let detectedLatencyMs: number | undefined = undefined;
      let detectedSources: Array<{ title: string; url: string }> = [];
      let detectedUrlPreviews: NonNullable<MobileChatMessage['urlPreviews']> = [];
      let detectedImageUrl: string | undefined = undefined;
      let detectedThinkingLevel = settings.thinkingLevel || 'MEDIUM';
      detectedIsFallback = false;
      let detectedFallbackFrom: string | undefined = undefined;
      let detectedFallbackReason: string | undefined = undefined;
      let sseStreamError: string | undefined = undefined;

      const flushActiveBubble = () => {
        lastStreamFlushAtRef.current = performance.now();
        const safeStreamingContent = fullAccumulated
          ? stripLeakedLeadingThought(stripReasoningTags(fullAccumulated), fullThought)
          : fullAccumulated;
        setStreamingReply({
          sessionId: targetSessionId,
          message: {
            ...initialAiMessage,
            content: safeStreamingContent,
            thought: fullThought.trim() || undefined,
            modelName: detectedModel,
            provider: detectedProvider || undefined,
            modelId: detectedModelId || undefined,
            friendlyName: detectedFriendlyName || undefined,
            latencyMs: detectedLatencyMs,
            generatedImageUrl: detectedImageUrl,
            urlPreviews: detectedUrlPreviews.length > 0 ? [...detectedUrlPreviews] : undefined,
            processSteps: detectedProcessSteps.length > 0 ? [...detectedProcessSteps] : undefined,
            thinkingLevel: detectedThinkingLevel,
            isStreaming: true,
          },
        });
      };

      const scheduleStreamUiFlush = (immediate = false) => {
        if (immediate) {
          if (flushTimerRef.current !== null) {
            clearTimeout(flushTimerRef.current);
            flushTimerRef.current = null;
          }
          if (rafIdRef.current !== null) {
            cancelAnimationFrame(rafIdRef.current);
            rafIdRef.current = null;
          }
          flushActiveBubble();
          return;
        }

        const now = performance.now();
        const elapsedSinceLastFlush = now - lastStreamFlushAtRef.current;
        const FLUSH_INTERVAL_MS = 55;

        if (elapsedSinceLastFlush >= FLUSH_INTERVAL_MS) {
          if (rafIdRef.current !== null) return;
          rafIdRef.current = requestAnimationFrame(() => {
            rafIdRef.current = null;
            flushActiveBubble();
          });
        } else if (flushTimerRef.current === null) {
          const waitMs = Math.max(16, FLUSH_INTERVAL_MS - elapsedSinceLastFlush);
          flushTimerRef.current = setTimeout(() => {
            flushTimerRef.current = null;
            if (rafIdRef.current === null) {
              rafIdRef.current = requestAnimationFrame(() => {
                rafIdRef.current = null;
                flushActiveBubble();
              });
            }
          }, waitMs);
        }
      };

      type DeviceBridgeCommandPayload = {
        tool?: string;
        args?: {
          time?: string;
          label?: string;
          state?: boolean;
          action?: string;
          brightness?: number;
          volume?: number;
        };
        alarm?: { time?: string; label?: string };
      };
      type ParsedChatStreamEvent = DeviceBridgeCommandPayload & {
        imageUrl?: string;
        provider?: string;
        modelId?: string;
        friendlyName?: string;
        latencyMs?: number;
        type?: string;
        step?: ChatProcessStep;
        text?: string;
        thought?: string;
        model?: string;
        thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
        reasoningChars?: number;
        command?: DeviceBridgeCommandPayload;
        deviceBridgeCommand?: DeviceBridgeCommandPayload;
        payload?: DeviceBridgeCommandPayload;
        action?: { action?: string; flashlightState?: boolean; durationMs?: number };
        fullText?: string;
        reply?: string;
        partial?: boolean;
        reset?: boolean;
        sequence?: number;
        done?: boolean;
        sources?: Array<{ title: string; url: string }>;
        urlPreviews?: NonNullable<MobileChatMessage['urlPreviews']>;
        isFallback?: boolean;
        fallbackFrom?: string;
        fallbackReason?: string;
        processSteps?: ChatProcessStep[];
        hasReasoningOnly?: boolean;
        deviceBridgeCommands?: DeviceBridgeCommandPayload[];
      };

      const applyDeviceBridgeCommands = (commands: DeviceBridgeCommandPayload[]) => {
        commands.forEach((cmd) => {
          if (cmd?.tool === 'set_device_alarm') {
            upsertDeviceAlarm({
              time: cmd.args?.time || cmd.alarm?.time || '07:00',
              label: cmd.args?.label || cmd.alarm?.label || `${resolveActiveBrandIdentity(settings.appName).englishName} Alarm`,
              enabled: true,
            });
          } else if (cmd?.tool === 'control_device_flashlight') {
            const rawState = cmd.args?.state;
            const action = String(cmd.args?.action || '').toLowerCase();
            const desiredState =
              typeof rawState === 'boolean'
                ? rawState
                : action === 'off' || action === 'disable'
                ? false
                : action === 'on' || action === 'enable'
                ? true
                : undefined;
            executeAndroidBridgeIntent({
              type: 'TOGGLE_HARDWARE',
              action: desiredState === false ? 'DISABLE' : desiredState === true ? 'ENABLE' : 'TOGGLE',
              target: 'Flashlight',
              value: desiredState,
            }).catch(() => {});
          } else if (cmd?.tool === 'adjust_device_settings') {
            if (typeof cmd.args?.brightness === 'number') {
              executeAndroidBridgeIntent({
                type: 'BRIGHTNESS_CONTROL',
                action: 'SET',
                target: 'Display',
                value: cmd.args.brightness,
              }).catch(() => {});
            }
            if (typeof cmd.args?.volume === 'number') {
              executeAndroidBridgeIntent({
                type: 'VOLUME_CONTROL',
                action: 'SET',
                target: 'Audio',
                value: cmd.args.volume,
              }).catch(() => {});
            }
          }
        });
      };

      const processParsedSseEvent = (rawParsed: unknown) => {
        if (!rawParsed || typeof rawParsed !== 'object') return;
        const parsed = rawParsed as ParsedChatStreamEvent;
        if (parsed.imageUrl) detectedImageUrl = parsed.imageUrl;
        if (parsed.provider) detectedProvider = parsed.provider;
        if (parsed.modelId) detectedModelId = parsed.modelId;
        if (parsed.friendlyName) detectedFriendlyName = parsed.friendlyName;
        if (parsed.latencyMs) detectedLatencyMs = parsed.latencyMs;

        if (parsed.type === 'stream_reset' || parsed.reset === true) {
          const resetSeq = typeof parsed.sequence === 'number' ? parsed.sequence : ++autoStreamSequence;
          streamAccumulator = applyStreamUpdate(streamAccumulator, {
            chunk: '',
            sequence: resetSeq,
            reset: true,
          }).accumulator;
          fullAccumulated = streamAccumulator.text;
          fullThought = '';
          scheduleStreamUiFlush(true);
          return;
        }

        if (parsed.type === 'process_step' && parsed.step) {
          const incomingStep = parsed.step as ChatProcessStep;
          const isSearchOp = incomingStep.operation === 'search' || incomingStep.operation === 'scrape';
          const incomingMeta = isSearchOp
            ? resolveSearchEngineBillingMeta(incomingStep.engine || incomingStep.provider || '')
            : null;
          const normalizedIncoming: ChatProcessStep =
            isSearchOp && incomingMeta
              ? {
                  ...incomingStep,
                  engine: incomingMeta.engine,
                  billingTier: incomingStep.billingTier ?? incomingMeta.billingTier,
                }
              : incomingStep;
          const existingByIdIdx = detectedProcessSteps.findIndex((s) => s.id === normalizedIncoming.id);
          const existingRunningOpIdx =
            existingByIdIdx < 0 && isSearchOp && incomingMeta
              ? detectedProcessSteps.findIndex(
                  (s) =>
                    s.status === 'running' &&
                    s.operation === normalizedIncoming.operation &&
                    resolveSearchEngineBillingMeta(s.engine || s.provider || '').engine.toLowerCase() ===
                      incomingMeta.engine.toLowerCase()
                )
              : -1;
          const existingIdx = existingByIdIdx >= 0 ? existingByIdIdx : existingRunningOpIdx;
          if (existingIdx >= 0) {
            const matchedId = detectedProcessSteps.at(existingIdx)?.id || normalizedIncoming.id;
            detectedProcessSteps.splice(existingIdx, 1, { ...normalizedIncoming, id: matchedId });
          } else {
            detectedProcessSteps.push(normalizedIncoming);
          }
          scheduleStreamUiFlush();
        } else if (parsed.type === 'thought') {
          const thoughtChunk = typeof parsed.text === 'string'
            ? parsed.text
            : typeof parsed.thought === 'string'
            ? parsed.thought
            : '';
          if (thoughtChunk) {
            fullThought += thoughtChunk;
            reasoningChars = Math.max(reasoningChars, fullThought.length);
            hasReasoningOnly = true;
          }
          if (parsed.model) detectedModel = parsed.model;
          if (parsed.thinkingLevel) detectedThinkingLevel = parsed.thinkingLevel;
          scheduleStreamUiFlush();
          return;
        } else if (parsed.type === 'thought_delta') {
          if (typeof parsed.reasoningChars === 'number' && parsed.reasoningChars > 0) {
            reasoningChars = Math.max(reasoningChars, parsed.reasoningChars);
            hasReasoningOnly = true;
          }
          if (parsed.model) detectedModel = parsed.model;
          if (parsed.thinkingLevel) detectedThinkingLevel = parsed.thinkingLevel;
          scheduleStreamUiFlush();
          return;
        } else if (parsed.type === 'url_metadata' && Array.isArray(parsed.urlPreviews)) {
          detectedUrlPreviews = parsed.urlPreviews;
          scheduleStreamUiFlush();
          return;
        } else if (parsed.type === 'device_bridge_command' || parsed.deviceBridgeCommand) {
          const cmd = parsed.command || parsed.deviceBridgeCommand || parsed.payload || parsed;
          applyDeviceBridgeCommands([cmd]);
        } else if (parsed.type === 'phone_quick_action' && parsed.action) {
          const pqa = parsed.action;
          if (pqa.action === 'flashlight') {
            executeAndroidBridgeIntent({
              type: 'TOGGLE_HARDWARE',
              action: pqa.flashlightState ? 'ENABLE' : 'DISABLE',
              target: 'Flashlight',
              value: Boolean(pqa.flashlightState),
            }).catch(() => {});
          } else if (pqa.action === 'vibrate' && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(pqa.durationMs || 200);
            } catch {}
          }
        }

        const eventErr = extractErrorTextFromPayload(parsed, {
          allowMessageWhenEmpty: !fullAccumulated.trim() && !parsed.text && !parsed.fullText && !parsed.reply,
        });
        if (eventErr && (!fullAccumulated.trim() || parsed.partial)) {
          sseStreamError = eventErr;
        }

        const deltaText = typeof parsed.text === 'string' ? parsed.text : '';
        if (deltaText) {
          const seq = typeof parsed.sequence === 'number' ? parsed.sequence : ++autoStreamSequence;
          const applied = applyStreamUpdate(streamAccumulator, {
            chunk: deltaText,
            sequence: seq,
            isFinal: Boolean(parsed.done),
          });
          streamAccumulator = applied.accumulator;
          if (applied.accepted) {
            fullAccumulated = streamAccumulator.text;
            if (parsed.model) detectedModel = parsed.model;
            scheduleStreamUiFlush();
          }
        }
        if (parsed.done) {
          if (typeof parsed.fullText === 'string' && parsed.fullText.trim()) {
            const finalSeq = typeof parsed.sequence === 'number' ? parsed.sequence : ++autoStreamSequence;
            streamAccumulator = applyStreamUpdate(streamAccumulator, {
              chunk: parsed.fullText,
              sequence: finalSeq,
              reset: true,
              isFinal: true,
            }).accumulator;
            fullAccumulated = parsed.fullText;
          }
          if (parsed.model) detectedModel = parsed.model;
          if (parsed.provider) detectedProvider = parsed.provider;
          if (parsed.modelId) detectedModelId = parsed.modelId;
          if (parsed.friendlyName) detectedFriendlyName = parsed.friendlyName;
          if (parsed.latencyMs) detectedLatencyMs = parsed.latencyMs;
          if (parsed.sources) detectedSources = parsed.sources;
          if (Array.isArray(parsed.urlPreviews)) detectedUrlPreviews = parsed.urlPreviews;
          if (parsed.imageUrl) detectedImageUrl = parsed.imageUrl;
          if (parsed.thinkingLevel) detectedThinkingLevel = parsed.thinkingLevel;
          if (typeof parsed.isFallback === 'boolean') detectedIsFallback = parsed.isFallback;
          if (parsed.fallbackFrom) detectedFallbackFrom = parsed.fallbackFrom;
          if (parsed.fallbackReason) detectedFallbackReason = parsed.fallbackReason;
          if (Array.isArray(parsed.processSteps)) detectedProcessSteps = parsed.processSteps;
          if (typeof parsed.thought === 'string' && parsed.thought.trim() && !fullThought.trim()) {
            fullThought = parsed.thought.trim();
          }
          if (typeof parsed.reasoningChars === 'number' && parsed.reasoningChars > 0) {
            reasoningChars = Math.max(reasoningChars, parsed.reasoningChars);
          }
          if (parsed.hasReasoningOnly === true) {
            hasReasoningOnly = true;
          }
          if (fullAccumulated) {
            fullAccumulated = stripLeakedLeadingThought(stripReasoningTags(fullAccumulated), fullThought);
          }
        }
      };

      // Process Readable Stream (Server-Sent Events / Chunked Stream)
      if (contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        const sseParser = new SSEParser();

        const consumeSseEvents = (events: ReturnType<SSEParser['push']>) => {
          for (const ev of events) {
            const dataStr = ev.data.trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            try {
              processParsedSseEvent(JSON.parse(dataStr));
            } catch {
              // Ignore partial/malformed JSON fragments
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            const tail = decoder.decode();
            if (tail) consumeSseEvents(sseParser.push(tail));
            consumeSseEvents(sseParser.finish());
            break;
          }
          const chunk = decoder.decode(value, { stream: true });
          if (chunk) consumeSseEvents(sseParser.push(chunk));
        }
      } else {
        // Fallback for standard JSON, buffered SSE (stripped headers), or plain text response
        const rawBody = await res.text();
        const parsedFallback = parseNonSseChatResponse(rawBody, {
          ok: res.ok,
          status: res.status,
          contentType,
          endpoint: apiUrl('/api/chat'),
          isNativeApk: isCapacitorOrAndroidWebView(),
          apiBaseUrl: getApiBaseUrl(),
        });

        if (parsedFallback.kind === 'sse_events') {
          for (const ev of parsedFallback.events) {
            processParsedSseEvent(ev);
          }
        } else {
          const data = (parsedFallback.data && typeof parsedFallback.data === 'object'
            ? parsedFallback.data
            : {}) as ParsedChatStreamEvent;
          fullAccumulated = data?.text || data?.reply || data?.fullText || '';
          if (parsedFallback.kind === 'json' && parsedFallback.errorMessage && !fullAccumulated.trim()) {
            sseStreamError = parsedFallback.errorMessage;
          }
          detectedModel = data?.model || settings.primaryModel;
          detectedProvider = data?.provider || '';
          detectedModelId = data?.modelId || '';
          detectedFriendlyName = data?.friendlyName || '';
          detectedLatencyMs = data?.latencyMs;
          detectedSources = data?.sources || [];
          if (Array.isArray(data?.urlPreviews)) detectedUrlPreviews = data.urlPreviews;
          if (data?.imageUrl) detectedImageUrl = data.imageUrl;
          if (data?.thinkingLevel) detectedThinkingLevel = data.thinkingLevel;
          if (typeof data?.isFallback === 'boolean') detectedIsFallback = data.isFallback;
          if (data?.fallbackFrom) detectedFallbackFrom = data.fallbackFrom;
          if (data?.fallbackReason) detectedFallbackReason = data.fallbackReason;
          if (Array.isArray(data?.processSteps)) detectedProcessSteps = data.processSteps;
          if (typeof data?.thought === 'string' && data.thought.trim()) {
            fullThought = data.thought.trim();
          }
          if (typeof data?.reasoningChars === 'number' && data.reasoningChars > 0) {
            reasoningChars = Math.max(reasoningChars, data.reasoningChars);
          }
          if (data?.hasReasoningOnly === true) {
            hasReasoningOnly = true;
          }
          if (Array.isArray(data?.deviceBridgeCommands)) {
            applyDeviceBridgeCommands(data.deviceBridgeCommands);
          }
        }
      }

      // Flush any pending timers/RAF and finalize complete message in session history
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }

      if (fullAccumulated) {
        fullAccumulated = stripLeakedLeadingThought(stripReasoningTags(fullAccumulated), fullThought);
      }

      if (!fullAccumulated.trim() && !detectedImageUrl) {
        throw new Error(resolveEmptyChatResponseMessage({ sseStreamError, hasReasoningOnly, reasoningChars }));
      }

      setStreamingReply(null);
      setMessages(
        (prev) => [
          ...prev,
          {
            ...initialAiMessage,
            content: fullAccumulated,
            thought: fullThought.trim() || undefined,
            modelName: detectedModel,
            provider: detectedProvider,
            modelId: detectedModelId,
            friendlyName: detectedFriendlyName,
            isFallback: detectedIsFallback,
            fallbackFrom: detectedFallbackFrom,
            fallbackReason: detectedFallbackReason,
            latencyMs: detectedLatencyMs,
            sources: detectedSources,
            urlPreviews: detectedUrlPreviews.length > 0 ? detectedUrlPreviews : undefined,
            thinkingLevel: detectedThinkingLevel,
            processSteps: detectedProcessSteps.length > 0 ? detectedProcessSteps : undefined,
            generatedImageUrl: detectedImageUrl,
            isStreaming: false,
          },
        ],
        undefined,
        true,
        targetSessionId
      );

      let reconciledContinuationHtml: string | null = null;
      if (artifactContinuation) {
        const stitched = stitchArtifactContinuationHtml(
          artifactContinuation.previousRawContent,
          fullAccumulated
        );
        const wasUnclosed = hasUnclosedHtmlStructure(artifactContinuation.previousRawContent);
        const nowClosed = !hasUnclosedHtmlStructure(stitched);
        if (
          stitched.trim().length > 0 &&
          stitched !== artifactContinuation.previousRawContent &&
          (nowClosed || (wasUnclosed && stitched.length > artifactContinuation.previousRawContent.length))
        ) {
          reconciledContinuationHtml = stitched;
          handlePersistArtifactFix(
            artifactContinuation.sourceMessageId,
            artifactContinuation.artifact,
            stitched,
            artifactContinuation.previousRawContent,
            targetSessionId
          );
        }
      }

      if (options?.crossVerify === true) {
        void crossVerifyPromise.then((consensusData) => {
          if (!consensusData) return;
          setMessages(
            (prev) =>
              prev.map((m) =>
                m.id === aiMessageId ? { ...m, crossVerify: consensusData } : m
              ),
            undefined,
            true,
            targetSessionId
          );
        });
      }

      // Persist outputs cleanly into Library (code/widget/slides, generated image, or substantive Q&A)
      if (detectedImageUrl) {
        saveLibraryItem({
          type: 'image',
          title: text.slice(0, 80) || t('library.typeImage'),
          prompt: text,
          sourceImageUri: rawAttachmentImageUrl,
          imageUrl: detectedImageUrl,
          isEditedImage: Boolean(rawAttachmentImageUrl),
          modelName: detectedModel,
          provider: detectedProvider,
          sessionId: targetSessionId,
        }).catch(() => {});
      }
      if (reconciledContinuationHtml) {
        saveLibraryItem({
          type: 'code_app',
          title: artifactContinuation?.title || text.slice(0, 60) || 'Code & App Output',
          prompt: text,
          outputText: reconciledContinuationHtml.slice(0, 4000),
          previewHtml: reconciledContinuationHtml,
          rawCode: reconciledContinuationHtml,
          language: artifactContinuation?.artifact.language || 'html',
          target: 'widget',
          modelName: detectedModel,
          provider: detectedProvider,
          sessionId: targetSessionId,
        }).catch(() => {});
        return { ok: true };
      }
      const { detectInChatArtifacts } = await import('./utils/artifactDetector');
      const { artifacts: parsedArtifacts } = detectInChatArtifacts(fullAccumulated, false);
      const codeOrAppArtifact = parsedArtifacts.find(
        (a) => a.type === 'code' || a.type === 'widget' || a.type === 'slides'
      );
      if (codeOrAppArtifact) {
        saveLibraryItem({
          type: 'code_app',
          title: codeOrAppArtifact.title || text.slice(0, 60) || 'Code & App Output',
          prompt: text,
          outputText: fullAccumulated.slice(0, 4000),
          previewHtml: codeOrAppArtifact.previewHtml || (codeOrAppArtifact.language === 'html' ? codeOrAppArtifact.rawContent : undefined),
          rawCode: codeOrAppArtifact.rawContent,
          language: codeOrAppArtifact.language || 'html',
          target: codeOrAppArtifact.type === 'slides' ? 'slides' : codeOrAppArtifact.type === 'widget' ? 'widget' : 'web_app',
          slides: codeOrAppArtifact.slides,
          modelName: detectedModel,
          provider: detectedProvider,
          sessionId: targetSessionId,
        }).catch(() => {});
      } else if (fullAccumulated.trim().length >= 90 && (text.trim().length >= 6 || hasDoc || hasImage)) {
        const libAtt = firstNonImageAttachment || primaryAttachment;
        saveLibraryItem({
          type: hasDoc ? 'file' : 'answer',
          title: hasDoc && libAtt?.name ? t('app.fileAnalysisTitle', { file: libAtt.name }) : text.slice(0, 75),
          prompt: text || (libAtt?.name ? t('app.fileAnalysisTitle', { file: libAtt.name }) : t('app.questionFallback')),
          fileName: libAtt?.name,
          fileMimeType: libAtt?.mimeType,
          sourceImageUri: rawAttachmentImageUrl,
          outputText: fullAccumulated,
          modelName: detectedModel,
          provider: detectedProvider,
          sessionId: targetSessionId,
        }).catch(() => {});
      }
      return { ok: true };
    } catch (err: unknown) {
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      setStreamingReply(null);
      const errObj = (err && typeof err === 'object' ? err : {}) as {
        name?: string;
        message?: string;
        code?: string;
        errorKind?: string;
        httpStatus?: number;
        nonRetryable?: boolean;
      };
      if (errObj.name === 'AbortError') {
        console.info('Stream generation stopped by user.');
        return { ok: false, aborted: true, retryable: false, error: 'Aborted by user' };
      }
      console.error('Chat generation error:', {
        code: errObj.code,
        errorKind: errObj.errorKind,
        httpStatus: errObj.httpStatus,
        endpoint: apiUrl('/api/chat'),
        message: errObj.message,
      });
      const errCode = errObj.code;
      const errKind = errObj.errorKind;
      const httpStatus = errObj.httpStatus;
      const rawErrText = String(errObj.message || '').trim();
      const lowerErr = rawErrText.toLowerCase();
      const isTurnstileErr = lowerErr.includes('turnstile');
      const isTimeoutErr = errObj.name === 'TimeoutError' || lowerErr.includes('timeout') || httpStatus === 504 || httpStatus === 408;
      const isCorsOrUnreachable =
        errObj.name === 'TypeError' &&
        (lowerErr.includes('failed to fetch') || lowerErr.includes('networkerror') || lowerErr.includes('load failed'));
      const failureLabel =
        errCode === 'INVALID_HTML_RESPONSE' || errKind === 'api_config_html_response'
          ? 'API Config Error'
          : isTurnstileErr
          ? 'Turnstile Error'
          : errKind === 'auth_error' || httpStatus === 401 || httpStatus === 403
          ? 'Auth Error'
          : isTimeoutErr
          ? 'Timeout Error'
          : isCorsOrUnreachable || errObj.name === 'TypeError'
          ? 'Network / CORS Error'
          : detectedIsFallback
          ? 'Cascade Fallback'
          : 'Chat Error';
      const detailMessage = isCorsOrUnreachable
        ? t('app.errBackendUnreachable', { url: apiUrl('/api/chat'), error: rawErrText })
        : isTurnstileErr
        ? t('app.errTurnstileFailed', { error: rawErrText })
        : httpStatus === 401
        ? t('app.errSessionExpired', { error: rawErrText })
        : isTimeoutErr
        ? t('app.errServerTimeout', { error: rawErrText })
        : rawErrText;
      const errorMessage = t('app.errGenerateGeneric', { detail: detailMessage });
      setStreamingReply(null);
      setMessages(
        (prev) => [
          ...prev,
          {
            ...initialAiMessage,
            content: errorMessage,
            modelName: failureLabel,
            isStreaming: false,
          },
        ],
        undefined,
        true,
        targetSessionId
      );
      return {
        ok: false,
        error: errObj.message || 'Chat delivery failed',
        retryable: !errObj.nonRetryable,
      };
    } finally {
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      activeStreamAbortRef.current = null;
      isSendingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleStopStreaming = () => {
    if (activeStreamAbortRef.current) {
      activeStreamAbortRef.current.abort();
      activeStreamAbortRef.current = null;
    }
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const activePartial = streamingReplyRef.current;
    setStreamingReply(null);
    if (activePartial && activePartial.message.content.trim()) {
      setMessages(
        (prev) => [
          ...prev,
          {
            ...activePartial.message,
            isStreaming: false,
          },
        ],
        undefined,
        true,
        activePartial.sessionId
      );
    }
    isSendingRef.current = false;
    setIsLoading(false);
  };

  // Generate or Edit Image via Neural Diffusion / Gemini Image Studio endpoint
  const handleGenerateImage = async (
    prompt: string,
    sourceImageDataUrl?: string,
    aspectRatio: string = '1:1'
  ) => {
    if (!prompt.trim() || isSendingRef.current) return;
    isSendingRef.current = true;
    const targetSessionId = currentSessionId;
    const isEdit = Boolean(sourceImageDataUrl && sourceImageDataUrl.trim().length > 20);

    const userMessage: MobileChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: prompt,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      imageUri: isEdit ? sourceImageDataUrl : undefined,
    };

    const aiMessageId = `model-img-${Date.now()}`;
    const initialAiMessage: MobileChatMessage = {
      id: aiMessageId,
      role: 'model',
      content: isEdit
        ? t('app.editingImagePromptStatus', { prompt })
        : t('app.generatingImagePromptStatus', { prompt }),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      modelName: isEdit ? 'Cloudflare FLUX.2 / Gemini Edit' : 'Neural Creative Studio',
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMessage, initialAiMessage], prompt, true, targetSessionId);
    setIsLoading(true);
    const startTime = Date.now();
    let optimizedSource = sourceImageDataUrl;
    if (isEdit && sourceImageDataUrl && sourceImageDataUrl.startsWith('data:image/')) {
      optimizedSource = (await compressImageDataUrl(sourceImageDataUrl).catch(() => ({ dataUrl: sourceImageDataUrl }))).dataUrl;
    }

    const safeImgGeminiKey = toSafeCredentialHeader(settings.geminiApiKey);
    const reqBody: Record<string, unknown> = {
      prompt,
      aspectRatio: aspectRatio || (isEdit ? 'match_input_image' : '1:1'),
      ...(safeImgGeminiKey ? { apiKey: safeImgGeminiKey } : {}),
    };
    if (isEdit && optimizedSource) {
      reqBody.sourceImage = optimizedSource;
    }
    const payloadBytes = new Blob([JSON.stringify(reqBody)]).size;

    try {
      const fbHeaders = await getFirebaseAuthHeaders();
      const rawImgHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-gemini-api-key': safeImgGeminiKey,
        'x-groq-api-key': toSafeCredentialHeader(settings.groqApiKey),
        'x-nvidia-api-key': toSafeCredentialHeader(settings.nvidiaApiKey),
        'x-openrouter-api-key': toSafeCredentialHeader(settings.openrouterApiKey),
        'x-cloudflare-account-id': toSafeCredentialHeader(settings.cloudflareAccountId),
        'x-cloudflare-api-token': toSafeCredentialHeader(settings.cloudflareApiToken),
        ...getAuthHeaders(),
        ...fbHeaders,
      };
      const imgHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawImgHeaders)) {
        const cleanVal = toSafeIsoHeader(v);
        if (cleanVal) imgHeaders[k] = cleanVal;
      }
      const imgAbort = new AbortController();
      activeStreamAbortRef.current = imgAbort;
      const imgTimer = setTimeout(() => imgAbort.abort(), 90000);
      const res = await fetch(apiUrl('/api/generate-image'), {
        method: 'POST',
        headers: imgHeaders,
        body: JSON.stringify(reqBody),
        signal: imgAbort.signal,
      }).finally(() => clearTimeout(imgTimer));

      const latencyMs = Date.now() - startTime;
      const rawText = await res.text();
      let data: {
        engine?: string;
        model?: string;
        imageUrl?: string;
        rawError?: string;
        error?: string;
        diagnosticNote?: string;
        provider?: string;
      } = {};
      if (rawText && !rawText.trim().startsWith('<')) {
        try {
          data = JSON.parse(rawText) as typeof data;
        } catch {
          data = { error: rawText };
        }
      } else if (rawText.trim().startsWith('<')) {
        data = { error: t('app.gatewayTimeout', { status: res.status }) };
      }

      const responseBytes = new Blob([rawText]).size;

      // Update forensic debug record for hidden header panel
      setLastImageDebug({
        timestamp: new Date().toISOString(),
        prompt,
        status: res.ok ? 'success' : 'error',
        httpStatus: res.status,
        corsPassed: true,
        payloadSize: payloadBytes,
        responseSizeBytes: responseBytes,
        engine: data.engine || data.model || 'Unknown Engine',
        imageUrl: data.imageUrl,
        rawResponse: data,
        rawError: !res.ok ? (data.rawError || data.error || `HTTP ${res.status}`) : undefined,
        latencyMs,
        diagnosticNote: data.diagnosticNote,
      });

      if (!res.ok) {
        throw new Error(data.rawError || data.error || `Image generation failed with status ${res.status}`);
      }

      const noteLine = data.diagnosticNote ? `\n\n_${data.diagnosticNote}_` : '';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === aiMessageId
            ? {
                ...m,
                content: isEdit
                  ? t('app.editedImageReady', { prompt }) + noteLine
                  : t('app.generatedImageReady', { prompt }) + noteLine,
                generatedImageUrl: data.imageUrl,
                modelName: data.engine || data.model || 'Creative Studio',
                provider: data.provider || 'Flux / Gemini Studio',
                latencyMs,
                isStreaming: false,
              }
            : m
        ),
        undefined,
        true,
        targetSessionId
      );
      if (data.imageUrl) {
        saveLibraryItem({
          type: 'image',
          title: prompt.slice(0, 80) || (isEdit ? t('library.typeEditedImage') : t('library.typeImage')),
          prompt,
          sourceImageUri: isEdit ? optimizedSource : undefined,
          imageUrl: data.imageUrl,
          isEditedImage: isEdit,
          modelName: data.engine || data.model || 'Creative Studio',
          provider: data.provider || 'Flux / Gemini Studio',
          sessionId: targetSessionId,
        }).catch(() => {});
      }
    } catch (err: unknown) {
      const typedErr = err instanceof Error ? err : new Error(String(err || 'Image generation failed'));
      if (typedErr.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === aiMessageId
              ? { ...m, content: t('app.imageGenStopped'), isStreaming: false }
              : m
          ),
          undefined,
          true,
          targetSessionId
        );
        return;
      }
      console.error('Image generation error:', err);
      const latencyMs = Date.now() - startTime;

      // Ensure lastImageDebug is captured even on network or CORS failure
      setLastImageDebug((prev) => prev && prev.prompt === prompt ? prev : ({
        timestamp: new Date().toISOString(),
        prompt,
        status: 'error',
        httpStatus: 0,
        corsPassed: false,
        payloadSize: payloadBytes,
        rawError: typedErr.message || 'Network/CORS fetch error',
        latencyMs,
      }));

      setMessages((prev) =>
        prev.map((m) =>
          m.id === aiMessageId
            ? {
                ...m,
                content: t('app.imageGenError', { error: typedErr.message }),
                isStreaming: false,
              }
            : m
        ),
        undefined,
        true,
        targetSessionId
      );
    } finally {
      activeStreamAbortRef.current = null;
      isSendingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleStartChatFromLanding = (
    initialPrompt?: string,
    actionType?: 'chat' | 'photo' | 'doc' | 'code'
  ) => {
    setCurrentScreen('chat');
    if (initialPrompt) {
      handleSendMessage(initialPrompt);
    }
  };

  const handleSendMessageRef = useRef(handleSendMessage);
  handleSendMessageRef.current = handleSendMessage;
  const setMessagesRef = useRef(setMessages);
  setMessagesRef.current = setMessages;

  // Auto-flush queued offline messages when connectivity returns (NEVER deletes before confirmed delivery)
  useEffect(() => {
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const flushQueue = async () => {
      if (flushingQueueRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (!tryAcquireOfflineFlushLock(sessionStorageScope)) return;

      flushingQueueRef.current = true;
      setIsFlushingOfflineQueue(true);
      try {
        const pending = await getOfflineQueue(sessionStorageScope);
        if (pending.length === 0) return;

        let earliestNextRetryAt: number | null = null;
        for (const item of pending) {
          if (typeof navigator !== 'undefined' && !navigator.onLine) break;
          if (isSendingRef.current) break;
          if (item.status === 'failed') continue;
          if (item.nextRetryAt && Date.now() < item.nextRetryAt) {
            earliestNextRetryAt =
              earliestNextRetryAt === null ? item.nextRetryAt : Math.min(earliestNextRetryAt, item.nextRetryAt);
            continue;
          }

          // Mark as 'sending' persistently (keeps item safe if browser reloads/crashes mid-request)
          const sendingQueue = await markOfflineMessageSending(sessionStorageScope, item.id);
          setOfflineQueue(sendingQueue);

          const result = await handleSendMessageRef.current(item.prompt, item.attachments, {
            crossVerify: item.crossVerify,
            idempotencyKey: item.idempotencyKey,
            sessionIdOverride: item.sessionId || currentSessionId,
          });

          if (result?.ok) {
            // ONLY remove after confirmed server delivery
            const remaining = await confirmOfflineMessageDelivered(sessionStorageScope, item.id);
            setOfflineQueue(remaining);
            setMessagesRef.current(
              (prev) => prev.filter((m) => m.id !== `offline-pending-${item.id}`),
              undefined,
              true,
              item.sessionId || currentSessionId
            );
          } else if (result?.aborted) {
            const afterFail = await markOfflineMessageFailed(
              sessionStorageScope,
              item.id,
              'Cancelled before delivery confirmation',
              false
            );
            setOfflineQueue(afterFail);
          } else {
            // Delivery failed — keep message safely in persistent queue with bounded exponential backoff
            const afterFail = await markOfflineMessageFailed(
              sessionStorageScope,
              item.id,
              result?.error || 'Network delivery failed',
              result?.retryable !== false
            );
            setOfflineQueue(afterFail);
            const updatedItem = afterFail.find((m) => m.id === item.id);
            if (updatedItem?.status === 'queued' && updatedItem.nextRetryAt) {
              earliestNextRetryAt =
                earliestNextRetryAt === null
                  ? updatedItem.nextRetryAt
                  : Math.min(earliestNextRetryAt, updatedItem.nextRetryAt);
            }
            // Stop bursting the rest of the queue while upstream/network is unhealthy
            break;
          }
        }

        if (earliestNextRetryAt !== null && (typeof navigator === 'undefined' || navigator.onLine)) {
          const delayMs = Math.max(1500, earliestNextRetryAt - Date.now());
          retryTimer = setTimeout(() => void flushQueue(), delayMs);
        }
      } finally {
        flushingQueueRef.current = false;
        setIsFlushingOfflineQueue(false);
        releaseOfflineFlushLock(sessionStorageScope);
      }
    };

    const handleOnline = () => {
      void flushQueue();
    };
    window.addEventListener('online', handleOnline);
    if (loaded && offlineQueue.length > 0 && (typeof navigator === 'undefined' || navigator.onLine)) {
      const t = setTimeout(() => void flushQueue(), 1200);
      return () => {
        clearTimeout(t);
        if (retryTimer) clearTimeout(retryTimer);
        window.removeEventListener('online', handleOnline);
      };
    }
    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener('online', handleOnline);
    };
  }, [loaded, offlineQueue.length, sessionStorageScope, currentSessionId]);

  const handleRetryMessage = (messageId: string) => {
    if (isSendingRef.current) return;
    const currentMsgs = messages;
    const msgIndex = currentMsgs.findIndex((m) => m.id === messageId);
    if (msgIndex === -1 || !isRetryAllowedForMessageIndex(currentMsgs, msgIndex)) {
      // Defensive guard: never wipe subsequent chat history for non-latest turns
      return;
    }

    const submission = buildRetrySubmission(currentMsgs, messageId);
    if (!submission) return;

    // Double-check against latest state inside updater before truncating
    setMessages((prev) => {
      const liveIdx = prev.findIndex((m) => m.id === messageId);
      if (liveIdx === -1 || !isRetryAllowedForMessageIndex(prev, liveIdx)) {
        return prev;
      }
      const liveSubmission = buildRetrySubmission(prev, messageId);
      if (!liveSubmission) return prev;
      return prev.filter((_, idx) => idx < liveSubmission.truncateToIndex);
    });

    // Re-send preserving ALL attachments, exact MIME types, file metadata, and prompt flags
    void handleSendMessage(submission.text, submission.attachments, submission.options);
  };

  const handlePersistArtifactFix = (
    messageId: string,
    artifact: InChatArtifact,
    fixedRawContent: string,
    previousRawContent: string,
    sessionIdOverride?: string
  ) => {
    const targetSessionId = sessionIdOverride || currentSessionId;
    const targetSessionsKey = scopedSessionsKey;
    setSessions((prevSessions) => {
      const result = persistArtifactFixToSessionList(prevSessions, targetSessionId, {
        messageId,
        artifactId: artifact.id,
        previousRawContent,
        fixedRawContent,
        title: artifact.title,
        language: artifact.language,
      });
      if (result.updated) {
        // Flush immediately to IndexedDB so refreshing right after Auto-Fix keeps the repaired code
        void storage.setItem(targetSessionsKey, result.sessions);
      }
      return result.sessions;
    });
  };

  const handleOpenArtifactInDevLab = (artifact: InChatArtifact) => {
    const looks3D =
      artifact.widgetCategory === 'game' ||
      /three(?:\.min)?\.js|importmap|from\s+['"]three['"]|WebGLRenderer/i.test(artifact.rawContent || '');
    const draftTarget =
      artifact.type === 'slides'
        ? 'slides'
        : looks3D
        ? 'game_3d'
        : artifact.type === 'widget'
        ? artifact.widgetCategory === 'chart' || artifact.widgetCategory === 'calculator' || artifact.widgetCategory === 'simulation'
          ? 'widget'
          : 'mobile_apk'
        : 'web_app';

    setDevLabDraft({
      title: artifact.title || 'Dev Lab Artifact',
      rawContent: artifact.rawContent || '',
      language: artifact.language || (artifact.type === 'widget' ? 'html' : 'text'),
      target: draftTarget,
      slides: artifact.slides,
      prompt: `Upgrade and customize "${artifact.title || 'this project'}" in Dev Lab.`,
    });
    setCurrentScreen('dev_lab');
  };

  const handleSendDevLabToChat = (project: DevLabProject) => {
    const fileList = (project.files || []).map((f) => `\`${f.path}\``).join(', ');
    let block = '';
    if (project.target === 'slides' && project.slides && project.slides.length > 0) {
      block = `\`\`\`slides\n${JSON.stringify({ title: project.projectTitle, slides: project.slides }, null, 2)}\n\`\`\``;
    } else {
      block = `\`\`\`widget:${project.projectTitle}\n${project.previewHtml}\n\`\`\``;
    }

    const pushedMsg: MobileChatMessage = {
      id: `devlab-${Date.now()}`,
      role: 'model',
      content: t('app.devLabSentToChat', { title: project.projectTitle, summary: project.summary, files: fileList ? `\n\n📁 **${t('app.projectFiles')}** ${fileList}` : '', block }),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      modelName: project.modelUsed || settings.appName,
      provider: project.providerUsed || 'Dev Labs',
      friendlyName: project.modelUsed ? `${project.modelUsed} (Dev Labs)` : 'Dev Labs Studio',
    };

    setMessages((prev) => [...prev, pushedMsg], project.projectTitle);
    setCurrentScreen('chat');
  };

  return (
    <div className="min-h-app overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col font-sans selection:bg-indigo-500/25 selection:text-indigo-900 dark:selection:text-teal-200">
      {/* Offline Toast */}
      <OfflineIndicator queuedCount={offlineQueue.length} isFlushing={isFlushingOfflineQueue} />

      {/* Screen 0: Clean Login Screen for unauthenticated users */}
      {currentScreen === 'login' && (
        <Suspense fallback={<LazyScreenFallback />}>
          <LoginView
            appName={settings.appName}
            themeAccent={settings.themeAccent}
            onSuccess={() => setCurrentScreen('chat')}
          />
        </Suspense>
      )}

      {/* Screen 1: Welcome / Landing Screen matching screenshots 1, 2, 3 */}
      {currentScreen === 'landing' && (
        <LandingView
          appName={settings.appName}
          themeAccent={settings.themeAccent}
          colorMode={settings.colorMode === 'light' ? 'light' : 'dark'}
          onToggleColorMode={toggleColorMode}
          onStartChat={handleStartChatFromLanding}
          onOpenPrivacy={() => setCurrentScreen('privacy')}
          onOpenSettings={() => setCurrentScreen('settings')}
          onOpenStudio={() => setCurrentScreen('studio')}
          onOpenDocs={() => setCurrentScreen('docs')}
          onOpenTasks={() => setCurrentScreen('tasks')}
          onOpenForms={() => setCurrentScreen('forms')}
          onOpenSlides={() => setCurrentScreen('slides')}
          onOpenGmail={() => setCurrentScreen('gmail')}
          onOpenCalendar={() => setCurrentScreen('calendar')}
          onOpenClassroom={() => setCurrentScreen('classroom')}
          onOpenDevLab={() => {
            setDevLabDraft(null);
            setCurrentScreen('dev_lab');
          }}
          onCycleTheme={cycleTheme}

          onSetTheme={setTheme}
          onOpenAuthModal={() => setShowAuthModal(true)}
        />
      )}

      {/* Screen 2: Chat & Execution Interface */}
      {currentScreen === 'chat' && (
        <Suspense fallback={<LazyScreenFallback />}>
          <ChatView
            appName={settings.appName}
            themeAccent={settings.themeAccent}
            colorMode={settings.colorMode === 'light' ? 'light' : 'dark'}
            onToggleColorMode={toggleColorMode}
            messages={messages}
            streamingMessage={
              streamingReply && streamingReply.sessionId === currentSessionId
                ? streamingReply.message
                : null
            }
            onSendMessage={handleSendMessage}
            onGenerateImage={handleGenerateImage}
            isLoading={isLoading}
            onBackToLanding={() => setCurrentScreen('landing')}
            onOpenSettings={() => setCurrentScreen('settings')}
            onOpenStudio={() => setCurrentScreen('studio')}
            onOpenSidebar={() => setIsSidebarOpen(true)}
            autoSpeak={settings.autoSpeak}
            onToggleAutoSpeak={() =>
              handleUpdateSettings({ autoSpeak: !settings.autoSpeak })
            }
            onCycleTheme={cycleTheme}
            onSetTheme={setTheme}
            lastImageDebug={lastImageDebug}
            onOpenAuthModal={() => setShowAuthModal(true)}
            onStopStreaming={handleStopStreaming}
            primaryModel={settings.primaryModel}
            thinkingLevel={settings.thinkingLevel}
            onModelChange={(model) => handleUpdateSettings({ primaryModel: model })}
            onSelectEngineTier={(tier) =>
              handleUpdateSettings({
                primaryModel: tier.primaryModel,
                thinkingLevel: tier.thinkingLevel,
              })
            }
            personaMode={settings.personaMode || 'mitra'}
            onChangePersona={(mode) => handleUpdateSettings({ personaMode: mode })}
            sessionId={currentSessionId}
            userId={user?.id || 'anonymous'}
            customGeminiKey={settings.geminiApiKey}
            preferredVoice={settings.preferredVoice || getPreferredVoice()}
            preferredLanguage={settings.preferredLanguage || 'auto'}
            speechRate={settings.speechRate}
            onVoiceChange={(voice) => handleUpdateSettings({ preferredVoice: voice })}
            onOpenGeoWeather={() => setShowGeoWeather(true)}
            onRetryMessage={handleRetryMessage}
            onOpenDevLab={() => {
              setDevLabDraft(null);
              setCurrentScreen('dev_lab');
            }}
            onOpenInDevLab={handleOpenArtifactInDevLab}
            onPersistArtifactFix={handlePersistArtifactFix}
            pendingDraft={chatPendingDraft}
            onConsumePendingDraft={() => setChatPendingDraft(null)}
            autoOpenMitraLive={pendingLiveModeLaunch}
            onConsumedAutoOpenLive={() => setPendingLiveModeLaunch(false)}
            sessionTitle={currentSession.title}
            isCrossVerifyEnabled={isCrossVerifyEnabled}
            onToggleCrossVerify={() => setIsCrossVerifyEnabled((prev) => !prev)}
            providerStatusContext={providerStatusContext}
          />
        </Suspense>
      )}

      {/* Secondary Views Lazy Loaded via Suspense */}
      <Suspense fallback={<LazyScreenFallback />}>
        {currentScreen === 'library' && (
          <LibraryView
            themeAccent={settings.themeAccent}
            onBack={() => setCurrentScreen('chat')}
            onOpenInDevLab={(draft) => {
              setDevLabDraft(draft);
              setCurrentScreen('dev_lab');
            }}
            onOpenImageInChat={(imageUrl, suggestedPrompt) => {
              setChatPendingDraft({
                imageUrl,
                text: suggestedPrompt || '',
                nonce: Date.now(),
              });
              setCurrentScreen('chat');
            }}
            onAskInChat={(prompt) => {
              setChatPendingDraft({
                text: prompt,
                nonce: Date.now(),
              });
              setCurrentScreen('chat');
            }}
          />
        )}

        {currentScreen === 'dev_lab' && (
          <DevelopmentLab
            appName={settings.appName}
            themeAccent={settings.themeAccent}
            primaryModel={settings.primaryModel || 'auto'}
            customGeminiKey={settings.geminiApiKey}
            initialDraft={devLabDraft}
            onModelChange={(model) => handleUpdateSettings({ primaryModel: model })}
            onBack={() => setCurrentScreen('chat')}
            onSendToChat={handleSendDevLabToChat}
          />
        )}

        {currentScreen === 'settings' && (
          <SettingsView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onBack={() => setCurrentScreen('chat')}
            onClearHistory={handleClearHistory}
            sessions={sessions}
            onImportVaultSessions={handleImportVaultSessions}
            serverProviderAvailability={serverProviderAvailability}
          />
        )}

        {currentScreen === 'privacy' && (
          <PrivacyPolicyView
            appName={settings.appName}
            themeAccent={settings.themeAccent}
            onBack={() => setCurrentScreen(prevScreenBeforePrivacyRef.current || 'chat')}
            onOpenSettings={() => setCurrentScreen('settings')}
            onClearHistory={handleClearHistory}
            sessionCount={sessions.length}
          />
        )}

        {currentScreen === 'studio' && (
          <div className="h-app bg-[#08090C] flex flex-col overflow-hidden">
            <header className="shrink-0 px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2 border-b border-[#262935] bg-[#08090C]/90 backdrop-blur-md z-20 safe-top">
              <button
                type="button"
                onClick={() => setCurrentScreen('chat')}
                className="min-h-[44px] px-2.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>{t('library.backToChat')}</span>
              </button>
              <span className="font-display font-bold text-xs sm:text-sm text-violet-300 truncate min-w-0">
                {t('app.studioTitle')}
              </span>
            </header>
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y w-full">
              <div className="max-w-5xl mx-auto w-full p-4 pb-16">
                <FoundationalModelStudio
                  language="hi"
                  userId={user?.id || 'anonymous'}
                  onAskInChat={(prompt) => {
                    setChatPendingDraft({
                      text: prompt,
                      nonce: Date.now(),
                    });
                    setCurrentScreen('chat');
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {currentScreen === 'docs' && (
          <GoogleDocsManager
            themeAccent={settings.themeAccent}
            onBack={() => setCurrentScreen('chat')}
            sessions={sessions}
            currentSessionId={currentSessionId}
          />
        )}

        {currentScreen === 'tasks' && (
          <GoogleTasksManager
            themeAccent={settings.themeAccent}
            onBack={() => setCurrentScreen('chat')}
            sessions={sessions}
            currentSessionId={currentSessionId}
          />
        )}

        {currentScreen === 'classroom' && (
          <GoogleClassroomManager
            themeAccent={settings.themeAccent}
            onBack={() => setCurrentScreen('landing')}
          />
        )}

        {currentScreen === 'forms' && (
          <GoogleFormsManager
            themeAccent={settings.themeAccent}
            onBack={() => setCurrentScreen('chat')}
            sessions={sessions}
            currentSessionId={currentSessionId}
          />
        )}

        {currentScreen === 'slides' && (
          <GoogleSlidesManager
            themeAccent={settings.themeAccent}
            onBack={() => setCurrentScreen('chat')}
            sessions={sessions}
            currentSessionId={currentSessionId}
          />
        )}

        {currentScreen === 'gmail' && (
          <GoogleGmailManager
            themeAccent={settings.themeAccent}
            appName={settings.appName}
            onBack={() => setCurrentScreen('chat')}
            sessions={sessions}
            currentSessionId={currentSessionId}
          />
        )}

        {currentScreen === 'calendar' && (
          <GoogleCalendarManager
            themeAccent={settings.themeAccent}
            appName={settings.appName}
            onBack={() => setCurrentScreen('chat')}
            sessions={sessions}
            currentSessionId={currentSessionId}
          />
        )}

        {currentScreen === 'contacts' && (
          <GoogleContactsManager
            themeAccent={settings.themeAccent}
            appName={settings.appName}
            onBack={() => setCurrentScreen('chat')}
            sessions={sessions}
            currentSessionId={currentSessionId}
            onStartChatWithPrompt={(prompt) => handleStartChatFromLanding(prompt, 'chat')}
          />
        )}

        {currentScreen === 'self_healing' && (
          <SelfHealingConsole
            themeAccent={settings.themeAccent}
            onBack={() => setCurrentScreen('chat')}
          />
        )}

        {currentScreen === 'gesture_diagnostic' && (
          <HardwareGestureDiagnostic
            themeAccent={settings.themeAccent}
            appName={settings.appName}
            onBack={() => setCurrentScreen('chat')}
          />
        )}

        {currentScreen === 'benchmark' && (
          <ModelBenchmarkDashboard
            onNavigate={setCurrentScreen}
            themeAccent={settings.themeAccent}
            language="hi"
            onSendToChat={(text) => {
              setChatPendingDraft({
                text: `[Model Benchmark Output]:\n${text}`,
                nonce: Date.now(),
              });
              setCurrentScreen('chat');
            }}
          />
        )}
      </Suspense>

      {/* Slide-out Navigation Drawer with Gemini/ChatGPT Style Topic History */}
      {(isSidebarOpen || currentScreen !== 'landing') && (
        <Suspense fallback={null}>
          <SidebarDrawer
            isOpen={isSidebarOpen}
            onClose={() => setIsSidebarOpen(false)}
            appName={settings.appName}
            themeAccent={settings.themeAccent}
            colorMode={settings.colorMode === 'light' ? 'light' : 'dark'}
            onToggleColorMode={toggleColorMode}
            currentScreen={currentScreen}
            onNavigate={(screen) => setCurrentScreen(screen)}
            onNewChat={handleNewChat}
            sessions={sessions}
            currentSessionId={currentSessionId}
            onSelectSession={handleSelectSession}
            onRenameSession={handleRenameSession}
            onDeleteSession={handleDeleteSession}
            onTogglePinSession={handleTogglePinSession}
            onOpenPhoneControls={() => {
              if (currentScreen !== 'chat') setCurrentScreen('chat');
              window.dispatchEvent(new CustomEvent('tattva:open_phone_controls'));
            }}
            onOpenBridgePanel={() => {
              if (currentScreen !== 'chat') setCurrentScreen('chat');
              window.dispatchEvent(new CustomEvent('tattva:open_bridge_panel'));
            }}
            onOpenMemoryInsight={() => {
              if (currentScreen !== 'chat') setCurrentScreen('chat');
              window.dispatchEvent(new CustomEvent('tattva:open_memory_insight'));
            }}
            onOpenGeoWeather={() => setShowGeoWeather(true)}
            onOpenYouTubeLab={() => setShowYouTubeLab(true)}
            onOpenMediaStudio={() => setShowMediaStudio(true)}
            onOpenSmartToolsHub={() => setShowSmartToolsHub(true)}
            onOpenBriefing={() => setShowMorningBriefing(true)}
            onOpenFeedback={() => setShowFeedbackModal(true)}
            onOpenMitraLive={() => {
              if (currentScreen !== 'chat') setCurrentScreen('chat');
              window.dispatchEvent(new CustomEvent('tattva:open_mitra_live'));
            }}
            providerStatusContext={providerStatusContext}
            primaryModel={settings.primaryModel}
            thinkingLevel={settings.thinkingLevel}
            onModelChange={(model) => handleUpdateSettings({ primaryModel: model })}
            onSelectEngineTier={(tier) =>
              handleUpdateSettings({
                primaryModel: tier.primaryModel,
                thinkingLevel: tier.thinkingLevel,
              })
            }
            searchGrounding={settings.searchGrounding}
            onToggleSearchGrounding={() => handleUpdateSettings({ searchGrounding: !settings.searchGrounding })}
            exaSearchEnabled={settings.exaSearchEnabled === true}
            onToggleExaSearch={() => handleUpdateSettings({ exaSearchEnabled: !settings.exaSearchEnabled })}
            firecrawlSearchEnabled={settings.firecrawlSearchEnabled === true}
            onToggleFirecrawlSearch={() => handleUpdateSettings({ firecrawlSearchEnabled: !settings.firecrawlSearchEnabled })}
            brightDataSearchEnabled={settings.brightDataSearchEnabled === true}
            onToggleBrightDataSearch={() => handleUpdateSettings({ brightDataSearchEnabled: !settings.brightDataSearchEnabled })}
            searchServerAvailability={serverProviderAvailability}
            autoSpeak={settings.autoSpeak}
            onToggleAutoSpeak={() => handleUpdateSettings({ autoSpeak: !settings.autoSpeak })}
            preferredVoice={settings.preferredVoice || getPreferredVoice()}
            onVoiceChange={(voice) => {
              const normalized = setPreferredVoice(voice);
              handleUpdateSettings({ preferredVoice: normalized });
            }}
            onSetTheme={setTheme}
            libraryCount={libraryCount}
            isCrossVerifyEnabled={isCrossVerifyEnabled}
            onToggleCrossVerify={() => setIsCrossVerifyEnabled((prev) => !prev)}
            onOpenArena={() => {
              setArenaInitialPrompt('');
              setShowModelArena(true);
            }}
            onExportMarkdown={() => {
              try {
                exportChatAsMarkdown(currentSession.title, messages);
              } catch (err: unknown) {
                console.warn('[Export MD]', err instanceof Error ? err.message : err);
              }
            }}
            onExportHtml={() => {
              try {
                exportChatAsHtml(currentSession.title, messages);
              } catch (err: unknown) {
                console.warn('[Export HTML]', err instanceof Error ? err.message : err);
              }
            }}
          />
        </Suspense>
      )}

      {/* Proactive Background Alerts Toast Banner */}
      <ProactiveNotificationBanner />

      {/* Open-Meteo Live GeoMap Weather & 7-Day Forecast Studio (Lazy Loaded) */}
      {showGeoWeather && (
        <Suspense fallback={null}>
          <GeoWeatherMapModal
            isOpen={showGeoWeather}
            onClose={() => setShowGeoWeather(false)}
            themeAccent={settings.themeAccent}
            onAskWeatherInChat={(prompt) => {
              setCurrentScreen('chat');
              handleSendMessage(prompt);
            }}
          />
        </Suspense>
      )}

      {/* In-Built Sidebar YouTube Lab Modal (Lazy Loaded) */}
      {showYouTubeLab && (
        <Suspense fallback={null}>
          <YouTubeLabModal
            isOpen={showYouTubeLab}
            onClose={() => setShowYouTubeLab(false)}
            themeAccent={settings.themeAccent}
            appName={settings.appName}
            onSendToChat={(prompt) => {
              setCurrentScreen('chat');
              handleSendMessage(prompt);
            }}
          />
        </Suspense>
      )}

      {/* 100% Client-Side Privacy-First Media Studio Modal (Lazy Loaded) */}
      {showMediaStudio && (
        <Suspense fallback={null}>
          <MediaStudioModal
            isOpen={showMediaStudio}
            onClose={() => setShowMediaStudio(false)}
            themeAccent={settings.themeAccent}
          />
        </Suspense>
      )}

      {/* 100% Client-Side Offline Smart Tools Hub Modal (Lazy Loaded) */}
      {showSmartToolsHub && (
        <Suspense fallback={null}>
          <SmartToolsHubModal
            isOpen={showSmartToolsHub}
            onClose={() => setShowSmartToolsHub(false)}
            themeAccent={settings.themeAccent}
          />
        </Suspense>
      )}

      {/* Daily Executive Briefing Modal (Opened from Sidebar) */}
      {showMorningBriefing && (
        <Suspense fallback={null}>
          <MorningBriefingModal
            isOpen={showMorningBriefing}
            onClose={() => setShowMorningBriefing(false)}
            themeAccent={settings.themeAccent}
            appName={settings.appName}
          />
        </Suspense>
      )}

      {/* Firebase Authentication & Profile Modal */}
      {showAuthModal && (
        <Suspense fallback={null}>
          <AuthModal
            isOpen={showAuthModal}
            onClose={() => setShowAuthModal(false)}
            themeAccent={settings.themeAccent}
            appName={settings.appName}
          />
        </Suspense>
      )}

      {/* Global 5-Star Feedback & Support Modal */}
      {showFeedbackModal && (
        <Suspense fallback={null}>
          <FeedbackModal
            isOpen={showFeedbackModal}
            onClose={() => setShowFeedbackModal(false)}
            source="drawer"
            appName={settings.appName}
          />
        </Suspense>
      )}
      {/* Side-by-Side Model Arena (Compare 2 Free Providers) */}
      {showModelArena && (
        <Suspense fallback={null}>
          <ModelArenaModal
            isOpen={showModelArena}
            onClose={() => setShowModelArena(false)}
            initialPrompt={arenaInitialPrompt}
            sessionId={currentSessionId}
            onUseAnswer={({ prompt: arenaPrompt, answer, modelId, modelName, provider, latencyMs }) => {
              const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              const userMsg: MobileChatMessage = {
                id: `arena-user-${Date.now()}`,
                role: 'user',
                content: arenaPrompt,
                timestamp: ts,
              };
              const modelMsg: MobileChatMessage = {
                id: `arena-model-${Date.now() + 1}`,
                role: 'model',
                content: answer,
                timestamp: ts,
                modelId,
                modelName,
                friendlyName: `${modelName} (Arena)`,
                provider,
                latencyMs,
              };
              setCurrentScreen('chat');
              setMessages((prev) => [...prev, userMsg, modelMsg], arenaPrompt, true, currentSessionId);
            }}
          />
        </Suspense>
      )}
      {/* Quick Switcher Command Palette (Ctrl+K / Mobile Search) */}
      {showQuickSwitcher && (
        <Suspense fallback={null}>
          <QuickSwitcherModal
            isOpen={showQuickSwitcher}
            onClose={() => setShowQuickSwitcher(false)}
            onNavigate={(target) => setCurrentScreen(target as AppScreen)}
            onOpenArena={() => {
              setArenaInitialPrompt('');
              setShowModelArena(true);
            }}
            onExportMarkdown={() => {
              try {
                exportChatAsMarkdown(currentSession.title, messages);
              } catch (err: unknown) {
                console.warn('[Export MD]', err instanceof Error ? err.message : err);
              }
            }}
            onExportHtml={() => {
              try {
                exportChatAsHtml(currentSession.title, messages);
              } catch (err: unknown) {
                console.warn('[Export HTML]', err instanceof Error ? err.message : err);
              }
            }}
            onOpenLiveVision={() => {
              setCurrentScreen('chat');
              window.dispatchEvent(new CustomEvent('tattva:open_mitra_live'));
            }}
            onOpenMemoryVault={() => setCurrentScreen('library')}
            onOpenGeoWeather={() => setShowGeoWeather(true)}
            onSelectPromptTemplate={(tplPrompt) => {
              setCurrentScreen('chat');
              setChatPendingDraft({ text: tplPrompt, nonce: Date.now() });
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </I18nProvider>
  );
}


