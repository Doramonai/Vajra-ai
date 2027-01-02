import React, { useState, useMemo, useEffect } from 'react';
import { RobotAvatar } from './RobotAvatar';
import { PWAInstallButton } from './PWAInstallButton';
import { ThemeAccent, AppScreen, ChatSession, MITRA_VOICE_PROFILES, SARVAM_VOICE_PROFILES } from '../types';
import type { ServerProviderAvailabilityMap } from '../lib/modelSelectorStatus';
import { CONSUMER_ENGINE_TIERS, resolveConsumerEngineTier } from '../lib/consumerEngineTiers';
import { resolveActiveBrandIdentity, getLocalizedBrandNames } from '../lib/brandIdentity';
import { useDebounce } from '../hooks/useDebounce';
import { useAppAuth } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Plus,
  MessageSquare,
  Home,
  Shield,
  Settings,
  Cpu,
  Edit2,
  Trash2,
  Check,
  RotateCcw,
  Clock,
  FileText,
  Search,
  CheckSquare,
  FileSpreadsheet,
  Presentation,
  Mail,
  Calendar,
  LifeBuoy,
  ChevronDown,
  ChevronRight,
  Briefcase,
  SlidersHorizontal,
  Pin,
  Users,
  Activity,
  CloudSun,
  Rocket,
  Volume2,
  Globe,
  Palette,
  FolderOpen,
  Youtube,
  Film,
  Wrench,
  Sun,
  Eye,
  Sparkles,
  Layers,
  Wand2,
  Filter,
  CheckCircle2,
  ExternalLink,
  Gauge,
  ShieldCheck,
  Swords,
  FileDown,
  Moon,
  MessageSquareHeart,
} from 'lucide-react';
import {
  AVAILABLE_MODELS,
  SPECIALIZED_SYSTEM_MODELS,
  SelectableModelItem,
  InternalSpecializedModelItem,
} from '../lib/models';
import {
  getVisibleSelectableModels,
  resolveSelectableModelStatus,
  ModelSelectorStatusContext,
  ResolvedModelSelectorStatus,
} from '../lib/modelSelectorStatus';

interface SidebarDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  appName: string;
  themeAccent: ThemeAccent;
  colorMode?: 'dark' | 'light';
  onToggleColorMode?: () => void;
  currentScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  onNewChat: () => void;
  sessions: ChatSession[];
  currentSessionId: string;
  onSelectSession: (sessionId: string) => void;
  onRenameSession: (sessionId: string, newTitle: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onTogglePinSession?: (sessionId: string) => void;
  onOpenPhoneControls?: () => void;
  onOpenMemoryInsight?: () => void;
  onOpenBridgePanel?: () => void;
  onOpenGeoWeather?: () => void;
  onOpenYouTubeLab?: () => void;
  onOpenMediaStudio?: () => void;
  onOpenSmartToolsHub?: () => void;
  onOpenBriefing?: () => void;
  onOpenMitraLive?: () => void;
  providerStatusContext?: ModelSelectorStatusContext;
  primaryModel?: string;
  thinkingLevel?: string;
  onModelChange?: (model: string) => void;
  onSelectEngineTier?: (tier: { primaryModel: string; thinkingLevel: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH' }) => void;
  searchGrounding?: boolean;
  onToggleSearchGrounding?: () => void;
  exaSearchEnabled?: boolean;
  onToggleExaSearch?: () => void;
  firecrawlSearchEnabled?: boolean;
  onToggleFirecrawlSearch?: () => void;
  brightDataSearchEnabled?: boolean;
  onToggleBrightDataSearch?: () => void;
  searchServerAvailability?: ServerProviderAvailabilityMap | null;
  autoSpeak?: boolean;
  onToggleAutoSpeak?: () => void;
  preferredVoice?: string;
  onVoiceChange?: (voice: string) => void;
  onSetTheme?: (theme: ThemeAccent) => void;
  libraryCount?: number;
  isCrossVerifyEnabled?: boolean;
  onToggleCrossVerify?: () => void;
  onOpenArena?: () => void;
  onExportMarkdown?: () => void;
  onExportHtml?: () => void;
  onOpenFeedback?: () => void;
}

export const SidebarDrawer: React.FC<SidebarDrawerProps> = ({
  isOpen,
  onClose,
  appName,
  themeAccent,
  colorMode = 'dark',
  onToggleColorMode,
  currentScreen,
  onNavigate,
  onNewChat,
  sessions,
  currentSessionId,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onTogglePinSession,
  onOpenPhoneControls,
  onOpenMemoryInsight,
  onOpenBridgePanel,
  onOpenGeoWeather,
  onOpenYouTubeLab,
  onOpenMediaStudio,
  onOpenSmartToolsHub,
  onOpenBriefing,
  onOpenMitraLive,
  providerStatusContext,
  primaryModel = 'auto',
  thinkingLevel = 'MEDIUM',
  onModelChange,
  onSelectEngineTier,
  searchGrounding = false,
  onToggleSearchGrounding,
  exaSearchEnabled = false,
  onToggleExaSearch,
  firecrawlSearchEnabled = false,
  onToggleFirecrawlSearch,
  brightDataSearchEnabled = false,
  onToggleBrightDataSearch,
  searchServerAvailability,
  autoSpeak = false,
  onToggleAutoSpeak,
  preferredVoice = 'Aoede',
  onVoiceChange,
  onSetTheme,
  libraryCount = 0,
  isCrossVerifyEnabled = false,
  onToggleCrossVerify,
  onOpenArena,
  onExportMarkdown,
  onExportHtml,
  onOpenFeedback,
}) => {
  const { user } = useAppAuth();
  const { t, uiLanguage } = useI18n();
  const isGuestMode = !user || user.provider === 'guest';
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebounce(searchQuery, 180);

  // Model Selector Controls & Filtering
  const [modelSearch, setModelSearch] = useState('');
  const [modelCategoryTab, setModelCategoryTab] = useState<'all' | 'chat' | 'reasoning' | 'coding' | 'system'>('all');
  const [modelProviderTab, setModelProviderTab] = useState<'all' | 'hybrid' | 'groq' | 'nvidia' | 'gemini' | 'cloudflare' | 'openrouter' | 'sarvam'>('all');
  const [modelViewMode, setModelViewMode] = useState<'all_catalog' | 'featured_tiers'>('all_catalog');

  // Section Expansion Toggles
  const [quickSettingsOpen, setQuickSettingsOpen] = useState(true);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [systemOpen, setSystemOpen] = useState(true);

  // Local fuzzy-search across session titles and message contents + Pinned Priority Sorting
  const filteredSessions = useMemo(() => {
    let list = sessions;
    if (debouncedSearchQuery.trim()) {
      const query = debouncedSearchQuery.trim().toLowerCase();
      const queryWords = query.split(/\s+/).filter(Boolean);

      list = sessions.filter((s) => {
        const titleLower = (s.title || '').toLowerCase();
        if (titleLower.includes(query)) return true;
        if (queryWords.every((word) => titleLower.includes(word))) return true;

        const hasContentMatch = s.messages?.some((m) => {
          const contentLower = (m.content || '').toLowerCase();
          return queryWords.every((word) => contentLower.includes(word));
        });

        return Boolean(hasContentMatch);
      });
    }

    // Sort: Pinned sessions always on top, then by updatedAt desc
    return [...list].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      return new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime();
    });
  }, [sessions, debouncedSearchQuery]);

  // Context for honest availability badges in Sidebar
  const effectiveSelectorStatusContext = useMemo<ModelSelectorStatusContext>(() => {
    if (providerStatusContext) return providerStatusContext;
    let customKeys: Record<string, string> = {};
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem('tatva_ai_settings') : null;
      if (raw) customKeys = JSON.parse(raw);
    } catch {}

    const hasKey = (k: string) => Boolean(customKeys[k] && String(customKeys[k]).trim().length > 0);
    return {
      providers: {
        gemini: { configured: hasKey('geminiApiKey'), source: hasKey('geminiApiKey') ? 'custom' : 'none', pingStatus: 'idle' },
        groq: { configured: hasKey('groqApiKey'), source: hasKey('groqApiKey') ? 'custom' : 'none', pingStatus: 'idle' },
        nvidia: { configured: hasKey('nvidiaApiKey'), source: hasKey('nvidiaApiKey') ? 'custom' : 'none', pingStatus: 'idle' },
        cloudflare: { configured: hasKey('cloudflareApiToken') && hasKey('cloudflareAccountId'), source: (hasKey('cloudflareApiToken') && hasKey('cloudflareAccountId')) ? 'custom' : 'none', pingStatus: 'idle' },
        openrouter: { configured: hasKey('openrouterApiKey'), source: hasKey('openrouterApiKey') ? 'custom' : 'none', pingStatus: 'idle' },
        sarvam: { configured: hasKey('sarvamApiKey'), source: hasKey('sarvamApiKey') ? 'custom' : 'none', pingStatus: 'idle' },
      },
    };
  }, [providerStatusContext]);

  // Filtered Selectable Models (Chat, Reasoning, Coding)
  const filteredChatModels = useMemo(() => {
    return AVAILABLE_MODELS.filter((m) => {
      if (m.backgroundOnly || m.userSelectableInChat === false) return false;
      if (modelCategoryTab === 'chat' && m.category !== 'chat') return false;
      if (modelCategoryTab === 'reasoning' && m.category !== 'reasoning') return false;
      if (modelCategoryTab === 'coding' && m.category !== 'coding') return false;
      if (modelCategoryTab === 'system') return false;

      if (modelProviderTab !== 'all' && m.tier !== modelProviderTab) return false;

      if (modelSearch.trim()) {
        const q = modelSearch.trim().toLowerCase();
        const matchName = m.name.toLowerCase().includes(q);
        const matchId = m.id.toLowerCase().includes(q);
        const matchDesc = m.desc.toLowerCase().includes(q);
        const matchTier = m.tier.toLowerCase().includes(q);
        const matchCap = m.capabilities.some((c) => c.toLowerCase().includes(q));
        if (!matchName && !matchId && !matchDesc && !matchTier && !matchCap) return false;
      }
      return true;
    });
  }, [modelCategoryTab, modelProviderTab, modelSearch]);

  // Filtered Specialized System Models (Imagination, Image, Voice/Live, Safety, OCR, STT, Embeddings)
  const filteredSystemModels = useMemo(() => {
    if (modelCategoryTab !== 'all' && modelCategoryTab !== 'system') {
      return [];
    }
    return SPECIALIZED_SYSTEM_MODELS.filter((m) => {
      if (modelSearch.trim()) {
        const q = modelSearch.trim().toLowerCase();
        const matchName = m.name.toLowerCase().includes(q);
        const matchId = m.id.toLowerCase().includes(q);
        const matchDesc = m.desc.toLowerCase().includes(q);
        const matchProv = m.provider.toLowerCase().includes(q);
        const matchCat = m.category.toLowerCase().includes(q);
        if (!matchName && !matchId && !matchDesc && !matchProv && !matchCat) return false;
      }
      return true;
    });
  }, [modelCategoryTab, modelSearch]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const getThemeBtnColor = () => {
    switch (themeAccent) {
      case 'amber':
        return 'bg-gradient-to-r from-indigo-600 to-teal-600 hover:brightness-110 shadow-indigo-600/20';
      case 'cyan':
        return 'bg-gradient-to-r from-indigo-600 to-teal-600 hover:brightness-110 shadow-teal-600/20';
      case 'emerald':
        return 'bg-gradient-to-r from-indigo-600 to-teal-600 hover:brightness-110 shadow-teal-600/20';
      default:
        return 'bg-gradient-to-r from-indigo-600 to-teal-600 hover:brightness-110 shadow-indigo-600/20';
    }
  };

  const getThemeActiveStyle = () => {
    return 'bg-indigo-50 text-indigo-800 border-indigo-300 dark:bg-indigo-950/60 dark:text-teal-200 dark:border-teal-500/40';
  };

  const startEditing = (e: React.MouseEvent, s: ChatSession) => {
    e.stopPropagation();
    setEditingSessionId(s.id);
    setEditTitle(s.title);
  };

  const saveEditing = (e: React.MouseEvent | React.KeyboardEvent, sessionId: string) => {
    e.stopPropagation();
    if (editTitle.trim()) {
      onRenameSession(sessionId, editTitle.trim());
    }
    setEditingSessionId(null);
  };

  const cancelEditing = (e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingSessionId(null);
  };

  const handleDelete = (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    if (confirmDeleteId === sessionId) {
      onDeleteSession(sessionId);
      setConfirmDeleteId(null);
    } else {
      setConfirmDeleteId(sessionId);
      setTimeout(() => setConfirmDeleteId((prev) => (prev === sessionId ? null : prev)), 3000);
    }
  };

  const formatSessionTime = (isoString: string) => {
    try {
      const date = new Date(isoString);
      const now = new Date();
      const isToday = date.toDateString() === now.toDateString();
      if (isToday) {
        return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      }
      return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
    } catch {
      return '';
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[9999] flex overflow-hidden font-sans"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          {/* Backdrop with fade-in */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/80 backdrop-blur-md"
          />

          {/* Drawer Panel with smooth slide-in from left */}
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%', transition: { duration: 0.18, ease: 'easeIn' } }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            className="relative w-80 max-w-[88vw] h-full bg-white dark:bg-[#111318] text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-[#262935] shadow-2xl flex flex-col z-10 p-3.5 sm:p-4 safe-top safe-bottom"
          >
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-200 dark:border-[#262935] flex-shrink-0">
          {(() => {
            const brand = resolveActiveBrandIdentity(appName);
            const localizedBrand = getLocalizedBrandNames(brand, uiLanguage);
            return (
              <div className="flex items-center gap-2.5 min-w-0">
                <RobotAvatar size="sm" accent={themeAccent} pulse />
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm text-slate-900 dark:text-white truncate">{localizedBrand.fullName}</div>
                  <div className="text-[11px] leading-snug text-slate-500 dark:text-slate-400 break-words">
                    {localizedBrand.isDevanagari
                      ? `${brand.englishName} · ${localizedBrand.tagline}`
                      : localizedBrand.tagline}
                  </div>
                </div>
              </div>
            );
          })()}
          <div className="flex items-center gap-1 shrink-0">
            {onToggleColorMode && (
              <button
                type="button"
                onClick={onToggleColorMode}
                aria-label={colorMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                title={colorMode === 'dark' ? 'Light theme' : 'Dark theme'}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {colorMode === 'dark' ? <Sun className="w-4 h-4" aria-hidden="true" /> : <Moon className="w-4 h-4" aria-hidden="true" />}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close menu"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex-shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* TOP SECTION: New Chat & Search */}
        <div className="pt-3 pb-2 space-y-2 flex-shrink-0">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onClose();
            }}
            className={`w-full min-h-[44px] py-2.5 px-3.5 rounded-[12px] ${getThemeBtnColor()} text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg transition-all active:scale-95 cursor-pointer`}
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('app.newChat')}</span>
          </button>

          <div className="relative flex items-center bg-slate-100 dark:bg-[#0d0f14] border border-slate-200 dark:border-[#262935] focus-within:border-teal-500 rounded-[12px] px-2.5 py-1.5 transition-colors">
            <Search className="w-3.5 h-3.5 text-slate-500 mr-1.5 flex-shrink-0" aria-hidden="true" />
            <input
              type="text"
              placeholder={t('app.search')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-transparent text-[16px] sm:text-xs text-slate-900 dark:text-white placeholder-slate-500 outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="min-w-[40px] min-h-[40px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                title="Clear search"
                aria-label="Clear chat search"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Center Content Area */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain-y space-y-4 py-1 pr-1 custom-scrollbar">
          {/* SECTION 1: TOPIC-WISE CHAT HISTORY */}
          <div className="space-y-1">
            <div className="flex items-center justify-between px-2 pb-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <span className="flex items-center gap-1.5">
                <Clock className="w-3 h-3 text-cyan-400" />
                {t('sidebar.topicsHeading')}
              </span>
              <span className="text-[9px] text-slate-500 font-mono">
                {searchQuery ? t('sidebar.resultsCount', { count: filteredSessions.length }) : t('sidebar.chatsCount', { count: sessions.length })}
              </span>
            </div>

            <div className="space-y-1">
              {filteredSessions.length === 0 ? (
                <div className="text-center py-4 text-slate-500 text-xs italic space-y-1">
                  <div>{searchQuery ? t('sidebar.noMatchingChats', { query: searchQuery }) : t('sidebar.noPastChats')}</div>
                </div>
              ) : (
                <AnimatePresence initial={false}>
                  {filteredSessions.map((s) => {
                    const isActive = s.id === currentSessionId;
                    const isEditing = editingSessionId === s.id;
                    const isConfirmingDelete = confirmDeleteId === s.id;

                    return (
                      <motion.div
                        key={s.id}
                        layout
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 8, scale: 0.95 }}
                        transition={{
                          layout: { type: 'spring', stiffness: 350, damping: 28 },
                          opacity: { duration: 0.2 },
                        }}
                        onClick={() => {
                          if (!isEditing) {
                            onSelectSession(s.id);
                            onClose();
                          }
                        }}
                        className={`group relative flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer transition-colors border ${
                          isActive
                            ? `${getThemeActiveStyle()} shadow-sm`
                            : 'border-transparent text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <MessageSquare
                            className={`w-3.5 h-3.5 flex-shrink-0 ${
                              isActive ? 'text-current' : 'text-slate-500 group-hover:text-slate-400'
                            }`}
                          />

                          {isEditing ? (
                            <div
                              className="flex items-center gap-1 flex-1 min-w-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="text"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') saveEditing(e, s.id);
                                  if (e.key === 'Escape') setEditingSessionId(null);
                                }}
                                autoFocus
                                className="w-full bg-[#0d0f14] border border-cyan-500/60 rounded px-2 py-0.5 text-xs text-white outline-none"
                              />
                              <button
                                type="button"
                                onClick={(e) => saveEditing(e, s.id)}
                                className="p-1.5 rounded hover:bg-emerald-500/20 text-emerald-500 dark:text-emerald-400 cursor-pointer"
                                title="Save"
                                aria-label="Save topic title"
                              >
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={cancelEditing}
                                className="p-1.5 rounded hover:bg-rose-500/20 text-slate-500 dark:text-slate-400 cursor-pointer"
                                title="Cancel"
                                aria-label="Cancel renaming topic"
                              >
                                <X className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                <span className="truncate text-left font-medium leading-snug">
                                  {s.title || t('chat.newConversation')}
                                </span>
                                {s.isPinned && (
                                  <motion.span
                                    initial={{ scale: 0 }}
                                    animate={{ scale: 1 }}
                                    transition={{ type: 'spring', stiffness: 500, damping: 20 }}
                                  >
                                    <Pin className="w-3 h-3 text-amber-400 fill-amber-400/30 flex-shrink-0" />
                                  </motion.span>
                                )}
                              </div>
                              <div className="text-[9px] text-slate-500 truncate">
                                {formatSessionTime(s.updatedAt || s.createdAt)}
                              </div>
                            </div>
                          )}
                        </div>

                        {!isEditing && (
                          <div className="flex items-center gap-0.5 opacity-95 lg:opacity-60 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex-shrink-0">
                            {onTogglePinSession && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onTogglePinSession(s.id);
                                }}
                                aria-label={s.isPinned ? 'Unpin topic' : 'Pin topic to top'}
                                className={`min-w-[40px] min-h-[40px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                                  s.isPinned
                                    ? 'text-amber-400 hover:bg-amber-500/20'
                                    : 'text-slate-400 hover:text-amber-300 hover:bg-slate-700/60'
                                }`}
                                title={s.isPinned ? 'Unpin topic' : 'Pin topic to top'}
                              >
                                <Pin className={`w-3.5 h-3.5 ${s.isPinned ? 'fill-amber-400' : ''}`} />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => startEditing(e, s)}
                              aria-label="Rename topic"
                              className="min-w-[40px] min-h-[40px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-lg hover:bg-slate-700/60 text-slate-400 hover:text-cyan-300 transition-colors cursor-pointer"
                              title="Rename topic"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={(e) => handleDelete(e, s.id)}
                              aria-label={isConfirmingDelete ? 'Confirm delete' : 'Delete conversation'}
                              className={`min-w-[40px] min-h-[40px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                                isConfirmingDelete
                                  ? 'bg-rose-600 text-white animate-pulse'
                                  : 'hover:bg-rose-500/20 text-slate-400 hover:text-rose-400'
                              }`}
                              title={isConfirmingDelete ? 'Confirm delete' : 'Delete conversation'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              )}
            </div>
          </div>

          {/* SECTION 1.5: CHAT PREFERENCES & MODEL CONTROLS (Relocated from bottom bar for clean UI) */}
          <div className="space-y-1.5 pt-2 border-t border-[#262935]">
            <button
              type="button"
              onClick={() => setQuickSettingsOpen((prev) => !prev)}
              className="w-full flex items-center justify-between px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider hover:text-slate-200 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Cpu className="w-3 h-3 text-violet-400" />
                {t('sidebar.quickSettingsHeading')}
              </span>
              {quickSettingsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            </button>

            {quickSettingsOpen && (
              <div className="space-y-2 px-2 py-2 rounded-2xl bg-[#0d0f14] border border-[#222634] text-xs">
                {(onSelectEngineTier || onModelChange) && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] font-semibold text-slate-300 flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                        <span>{t('sidebar.modelSelectorHeading')}</span>
                      </label>
                      {!isGuestMode && (
                        <button
                          type="button"
                          onClick={() => {
                            onNavigate('settings');
                            onClose();
                          }}
                          className="text-[10px] text-cyan-400 hover:text-cyan-300 cursor-pointer shrink-0"
                        >
                          {t('sidebar.keySettings')}
                        </button>
                      )}
                    </div>

                    {/* View Mode Toggle: All Catalog vs Featured Tiers */}
                    <div className="flex items-center gap-1 bg-[#131620] p-0.5 rounded-xl border border-[#222634]">
                      <button
                        type="button"
                        onClick={() => setModelViewMode('all_catalog')}
                        className={`flex-1 py-1 px-2 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                          modelViewMode === 'all_catalog'
                            ? 'bg-cyan-600 text-white shadow-sm'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {t('sidebar.allModelsCount', { selected: getVisibleSelectableModels(AVAILABLE_MODELS).length, total: getVisibleSelectableModels(AVAILABLE_MODELS).length + SPECIALIZED_SYSTEM_MODELS.length })}
                      </button>
                      <button
                        type="button"
                        onClick={() => setModelViewMode('featured_tiers')}
                        className={`flex-1 py-1 px-2 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                          modelViewMode === 'featured_tiers'
                            ? 'bg-cyan-600 text-white shadow-sm'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {t('sidebar.mainTiersCount', { count: CONSUMER_ENGINE_TIERS.length })}
                      </button>
                    </div>

                    {modelViewMode === 'featured_tiers' ? (
                      <div className="space-y-1">
                        <div className="grid grid-cols-1 gap-1">
                          {CONSUMER_ENGINE_TIERS.map((tier) => {
                            const activeTierId = resolveConsumerEngineTier(primaryModel, thinkingLevel);
                            const isSelected = activeTierId === tier.id;
                            return (
                              <button
                                key={tier.id}
                                type="button"
                                onClick={() => {
                                  if (onSelectEngineTier) {
                                    onSelectEngineTier({
                                      primaryModel: tier.primaryModel,
                                      thinkingLevel: tier.thinkingLevel,
                                    });
                                  } else if (onModelChange) {
                                    onModelChange(tier.primaryModel);
                                  }
                                }}
                                className={`w-full px-2.5 py-2 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                                  isSelected
                                    ? 'bg-cyan-950/60 border-cyan-500/50 text-cyan-100'
                                    : 'bg-[#131620] border-[#262935] text-slate-300 hover:border-slate-500'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-[11px] font-bold leading-snug">{tier.label}</div>
                                  <div className="text-[10px] text-slate-400 leading-snug">{tier.subtitle}</div>
                                </div>
                                {isSelected && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() => setModelViewMode('all_catalog')}
                          className="w-full min-h-[40px] py-2 text-center text-[10px] text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer"
                        >
                          {t('sidebar.browseAllModels', { selected: getVisibleSelectableModels(AVAILABLE_MODELS).length, total: getVisibleSelectableModels(AVAILABLE_MODELS).length + SPECIALIZED_SYSTEM_MODELS.length })}
                        </button>
                      </div>
                    ) : (
                      /* Full Models Catalog Browser with Search & Category Filters */
                      <div className="space-y-2">
                        {/* Search Input for Models */}
                        <div className="relative flex items-center bg-[#131620] border border-[#262935] focus-within:border-cyan-500/60 rounded-xl px-2 py-1 transition-colors">
                          <Search className="w-3 h-3 text-slate-500 mr-1.5 flex-shrink-0" />
                          <input
                            type="text"
                            placeholder={t('sidebar.searchModelPlaceholder')}
                            value={modelSearch}
                            onChange={(e) => setModelSearch(e.target.value)}
                            className="w-full bg-transparent text-[16px] sm:text-[11px] text-white placeholder-slate-500 outline-none"
                          />
                          {modelSearch && (
                            <button
                              type="button"
                              onClick={() => setModelSearch('')}
                              className="min-w-[40px] min-h-[40px] sm:min-w-[28px] sm:min-h-[28px] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                              title="Clear model search"
                              aria-label="Clear model search"
                            >
                              <X className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>

                        {/* Category Filter Tabs */}
                        <div className="flex flex-wrap items-center gap-1 text-[10px]">
                          {(
                            [
                              { id: 'all', label: t('sidebar.catAll') },
                              { id: 'chat', label: t('sidebar.catChat') },
                              { id: 'reasoning', label: t('sidebar.catReasoning') },
                              { id: 'coding', label: t('sidebar.catCoding') },
                              { id: 'system', label: t('sidebar.catSystem') },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              title={tab.label}
                              onClick={() => setModelCategoryTab(tab.id)}
                              className={`min-h-[40px] sm:min-h-[28px] px-2.5 sm:px-2 py-1 inline-flex items-center justify-center rounded-lg shrink-0 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                modelCategoryTab === tab.id
                                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold'
                                  : 'text-slate-300 hover:text-white bg-[#131620] border border-[#222634]'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>

                        {/* Provider Filter Tabs (when not strictly viewing system models) */}
                        {modelCategoryTab !== 'system' && (
                          <div className="flex flex-wrap items-center gap-1 pb-0.5 text-[10px] font-mono">
                            {(
                              [
                                { id: 'all', label: 'All Providers' },
                                { id: 'hybrid', label: '⚡ Auto' },
                                { id: 'groq', label: 'Groq' },
                                { id: 'nvidia', label: 'NVIDIA' },
                                { id: 'gemini', label: 'Gemini' },
                                { id: 'cloudflare', label: 'Cloudflare' },
                                { id: 'openrouter', label: 'OpenRouter' },
                                { id: 'sarvam', label: 'Sarvam' },
                              ] as const
                            ).map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => setModelProviderTab(p.id)}
                                className={`min-h-[40px] sm:min-h-[28px] px-2.5 sm:px-2 py-1 sm:py-0.5 rounded-lg shrink-0 transition-colors cursor-pointer ${
                                  modelProviderTab === p.id
                                    ? 'bg-violet-500/25 text-violet-300 border border-violet-500/40 font-bold'
                                    : 'text-slate-300 hover:text-white bg-[#0e1017] border border-[#222634]'
                                }`}
                              >
                                {p.label}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Models List — single smooth drawer scroll container (no nested double scrollbar) */}
                        <div className="space-y-1.5 pr-0.5">
                          {/* 1. Selectable Models (Chat, Reasoning, Coding) */}
                          {filteredChatModels.map((m) => {
                            const isSelected =
                              m.id === 'auto'
                                ? (!primaryModel || primaryModel === 'auto')
                                : primaryModel === m.id;
                            const status = resolveSelectableModelStatus(m, effectiveSelectorStatusContext);

                            return (
                              <button
                                key={m.id}
                                type="button"
                                title={`${m.name} — ${m.desc}`}
                                onClick={() => {
                                  if (onSelectEngineTier) {
                                    onSelectEngineTier({
                                      primaryModel: m.id,
                                      thinkingLevel: m.category === 'reasoning' ? 'HIGH' : 'MEDIUM',
                                    });
                                  } else if (onModelChange) {
                                    onModelChange(m.id);
                                  }
                                }}
                                className={`w-full p-2.5 rounded-xl border text-left transition-all flex flex-col gap-1.5 cursor-pointer ${
                                  isSelected
                                    ? 'bg-cyan-950/70 border-cyan-500/60 text-cyan-100 shadow-sm'
                                    : 'bg-[#131620] border-[#262935] text-slate-300 hover:border-slate-500 hover:bg-[#181b26]'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="text-[11px] font-bold leading-snug break-words">
                                        {m.name}
                                      </span>
                                      {m.supportsVision && (
                                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-500/30 font-mono shrink-0">
                                          Vision
                                        </span>
                                      )}
                                      {m.modelOrigin === 'sarvam-native' && (
                                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-orange-950 text-orange-300 border border-orange-500/30 font-mono shrink-0">
                                          Indic
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-slate-400 leading-snug line-clamp-2 mt-1">
                                      {m.desc}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0 pt-0.5">
                                    {isSelected && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2 text-[9px] pt-1.5 border-t border-[#1e222f]">
                                  <div className="flex items-center gap-1.5 font-mono uppercase text-slate-400">
                                    <span className="px-1.5 py-0.5 rounded bg-[#0b0d13] text-slate-300">
                                      {m.tier}
                                    </span>
                                    <span>•</span>
                                    <span>{m.category}</span>
                                  </div>
                                  <span
                                    className={`px-1.5 py-0.5 rounded border text-[9px] font-mono shrink-0 ${status.badgeClassName}`}
                                  >
                                    {status.badgeLabel}
                                  </span>
                                </div>
                              </button>
                            );
                          })}

                          {filteredChatModels.length === 0 && modelCategoryTab !== 'system' && (
                            <div className="text-center py-4 text-slate-500 text-[11px] italic">
                              {t('sidebar.noMatchingModel', { query: modelSearch })}
                            </div>
                          )}

                          {/* 2. Specialized Imagination, Vision, Audio & System Pipelines */}
                          {(modelCategoryTab === 'all' || modelCategoryTab === 'system') && (
                            <div className="pt-2 space-y-1.5 border-t border-[#262935]">
                              <div className="flex items-center justify-between px-1 text-[10px] font-bold text-amber-300 uppercase tracking-wider">
                                <span className="flex items-center gap-1.5">
                                  <Sparkles className="w-3 h-3 text-amber-400" />
                                  <span>{t('sidebar.systemPipelinesHeading', { count: filteredSystemModels.length })}</span>
                                </span>
                                <span className="text-[8px] font-mono text-slate-400 lowercase">auto-dispatched</span>
                              </div>
                              <p className="px-1 text-[9px] text-slate-400 leading-tight">
                                {t('sidebar.systemPipelinesDesc')}
                              </p>

                              {filteredSystemModels.map((sm) => {
                                const isImageModel = sm.category === 'image';
                                const isLiveVoiceModel = sm.category === 'voice-live';

                                return (
                                  <div
                                    key={sm.id}
                                    className="p-2 rounded-xl bg-[#0f121a] border border-[#242738] flex flex-col gap-1 text-slate-300"
                                  >
                                    <div className="flex items-start justify-between gap-1.5">
                                      <div className="min-w-0 flex-1">
                                        <div className="text-[11px] font-bold text-slate-200 truncate">
                                          {sm.name}
                                        </div>
                                        <div className="text-[9px] text-slate-400 line-clamp-1 mt-0.5">
                                          {sm.desc}
                                        </div>
                                      </div>
                                      <span className="text-[8px] font-mono px-1 py-0.2 rounded bg-amber-950/70 text-amber-300 border border-amber-500/30 uppercase shrink-0">
                                        {sm.category}
                                      </span>
                                    </div>

                                    <div className="flex items-center justify-between pt-1 border-t border-[#1b1e2b] text-[9px]">
                                      <span className="text-slate-500 font-mono truncate">{sm.provider}</span>
                                      {isImageModel ? (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            onNewChat();
                                            onClose();
                                          }}
                                          className="min-h-[40px] px-2.5 rounded-lg text-[10px] font-semibold text-amber-400 hover:text-amber-300 hover:bg-amber-950/40 flex items-center gap-1.5 cursor-pointer"
                                          title={t('sidebar.createImageTitle')}
                                        >
                                          <Wand2 className="w-3 h-3" />
                                          <span>{t('sidebar.createImageBtn')}</span>
                                        </button>
                                      ) : isLiveVoiceModel ? (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (onOpenMitraLive) onOpenMitraLive();
                                            onClose();
                                          }}
                                          className="min-h-[40px] px-2.5 rounded-lg text-[10px] font-semibold text-cyan-400 hover:text-cyan-300 hover:bg-cyan-950/40 flex items-center gap-1.5 cursor-pointer"
                                          title={t('sidebar.liveVoiceTitle')}
                                        >
                                          <Volume2 className="w-3 h-3" />
                                          <span>{t('sidebar.liveVoiceBtn')}</span>
                                        </button>
                                      ) : (
                                        <span className="text-[8px] text-emerald-400 flex items-center gap-0.5 font-mono">
                                          <CheckCircle2 className="w-2.5 h-2.5" />
                                          <span>Active Pipeline</span>
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {onVoiceChange && (
                  <div className="space-y-1">
                    <label className="text-[10px] font-semibold text-slate-400 flex items-center gap-1.5">
                      <Volume2 className="w-3 h-3 text-amber-400" />
                      {t('sidebar.hdVoiceLabel')}
                    </label>
                    <select
                      aria-label="Select Voice"
                      value={preferredVoice || 'Aoede'}
                      onChange={(e) => onVoiceChange(e.target.value)}
                      className="w-full bg-[#131620] border border-[#262935] focus:border-amber-500/70 rounded-xl px-2.5 py-2 text-[11px] text-slate-100 focus:outline-none cursor-pointer"
                    >
                      <optgroup label="Gemini HD Voices (30)">
                        {MITRA_VOICE_PROFILES.map((vp) => (
                          <option key={vp.id} value={vp.id}>
                            {vp.id} — {vp.tone} ({vp.gender === 'female' ? t('sidebar.voiceFemale') : t('sidebar.voiceMale')})
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label={t('sidebar.sarvamVoicesGroup')}>
                        {SARVAM_VOICE_PROFILES.map((vp) => (
                          <option key={vp.id} value={vp.id}>
                            {vp.name} — Sarvam v3 ({vp.gender === 'female' ? t('sidebar.voiceFemale') : t('sidebar.voiceMale')})
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  {onToggleSearchGrounding && (
                    <button
                      type="button"
                      aria-pressed={searchGrounding}
                      onClick={onToggleSearchGrounding}
                      className={`px-2.5 py-2 rounded-xl border text-[10px] font-semibold flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                        searchGrounding
                          ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-200'
                          : 'bg-[#131620] border-[#262935] text-slate-400 hover:text-slate-200'
                      }`}
                      title={`Tavily (1,000 credits/mo) — ${searchServerAvailability?.tavily ? 'Ready' : 'Secret Missing'}`}
                    >
                      <span className="flex items-center gap-1 truncate">
                        <Globe className="w-3 h-3 shrink-0" />
                        <span>Tavily</span>
                      </span>
                      <span className="font-mono text-[9px]">{searchGrounding ? 'ON' : 'OFF'}</span>
                    </button>
                  )}

                  {onToggleExaSearch && (
                    <button
                      type="button"
                      aria-pressed={exaSearchEnabled}
                      onClick={onToggleExaSearch}
                      className={`px-2.5 py-2 rounded-xl border text-[10px] font-semibold flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                        exaSearchEnabled
                          ? 'bg-indigo-950/60 border-indigo-500/50 text-indigo-200'
                          : 'bg-[#131620] border-[#262935] text-slate-400 hover:text-slate-200'
                      }`}
                      title={`Exa AI ($10/mo free credit) — ${searchServerAvailability?.exa ? 'Ready' : 'Secret Missing'}`}
                    >
                      <span className="flex items-center gap-1 truncate">
                        <Search className="w-3 h-3 shrink-0" />
                        <span>Exa AI</span>
                      </span>
                      <span className="font-mono text-[9px]">{exaSearchEnabled ? 'ON' : 'OFF'}</span>
                    </button>
                  )}

                  {onToggleFirecrawlSearch && (
                    <button
                      type="button"
                      aria-pressed={firecrawlSearchEnabled}
                      onClick={onToggleFirecrawlSearch}
                      className={`px-2.5 py-2 rounded-xl border text-[10px] font-semibold flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                        firecrawlSearchEnabled
                          ? 'bg-amber-950/60 border-amber-500/50 text-amber-200'
                          : 'bg-[#131620] border-[#262935] text-slate-400 hover:text-slate-200'
                      }`}
                      title={`Firecrawl v2 (1,000 credits/mo) — ${searchServerAvailability?.firecrawl ? 'Ready' : 'Secret Missing'}`}
                    >
                      <span className="flex items-center gap-1 truncate">
                        <Sparkles className="w-3 h-3 shrink-0" />
                        <span>Firecrawl</span>
                      </span>
                      <span className="font-mono text-[9px]">{firecrawlSearchEnabled ? 'ON' : 'OFF'}</span>
                    </button>
                  )}

                  {onToggleBrightDataSearch && (
                    <button
                      type="button"
                      aria-pressed={brightDataSearchEnabled}
                      onClick={onToggleBrightDataSearch}
                      className={`px-2.5 py-2 rounded-xl border text-[10px] font-semibold flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                        brightDataSearchEnabled
                          ? 'bg-teal-950/60 border-teal-500/50 text-teal-200'
                          : 'bg-[#131620] border-[#262935] text-slate-400 hover:text-slate-200'
                      }`}
                      title={`Bright Data SERP (5,000 req/mo) — ${searchServerAvailability?.brightdata ? 'Ready' : 'Secret Missing'}`}
                    >
                      <span className="flex items-center gap-1 truncate">
                        <Globe className="w-3 h-3 shrink-0" />
                        <span>Bright Data</span>
                      </span>
                      <span className="font-mono text-[9px]">{brightDataSearchEnabled ? 'ON' : 'OFF'}</span>
                    </button>
                  )}

                  {onToggleAutoSpeak && (
                    <button
                      type="button"
                      onClick={onToggleAutoSpeak}
                      className={`px-2.5 py-2 rounded-xl border text-[10px] font-semibold flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                        autoSpeak
                          ? 'bg-cyan-950/60 border-cyan-500/50 text-cyan-200'
                          : 'bg-[#131620] border-[#262935] text-slate-400 hover:text-slate-200'
                      }`}
                      title={t('sidebar.autoSpeakTitle')}
                    >
                      <span className="flex items-center gap-1 truncate">
                        <Volume2 className="w-3 h-3 shrink-0" />
                        <span>AutoSpeak</span>
                      </span>
                      <span className="font-mono text-[9px]">{autoSpeak ? 'ON' : 'OFF'}</span>
                    </button>
                  )}

                  {onToggleCrossVerify && (
                    <button
                      type="button"
                      aria-pressed={isCrossVerifyEnabled}
                      onClick={onToggleCrossVerify}
                      className={`col-span-2 px-2.5 py-2 rounded-xl border text-[10px] font-bold flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
                        isCrossVerifyEnabled
                          ? 'bg-emerald-950/75 border-emerald-500/60 text-emerald-200'
                          : 'bg-[#131620] border-[#262935] text-slate-300 hover:text-white'
                      }`}
                      title={t('sidebar.crossVerifyTitle')}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <ShieldCheck className={`w-3.5 h-3.5 shrink-0 ${isCrossVerifyEnabled ? 'text-emerald-400' : 'text-slate-400'}`} />
                        <span>{t('sidebar.crossVerifyLabel')}</span>
                      </span>
                      <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-black/30">
                        {isCrossVerifyEnabled ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  )}
                </div>

                {onSetTheme && (
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] font-semibold text-slate-400 flex items-center gap-1.5">
                      <Palette className="w-3 h-3 text-violet-400" />
                      {t('sidebar.themeAccentLabel')}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: 'violet', cls: 'bg-violet-500', label: 'Violet' },
                          { id: 'amber', cls: 'bg-orange-500', label: 'Amber' },
                          { id: 'cyan', cls: 'bg-cyan-500', label: 'Cyan' },
                          { id: 'emerald', cls: 'bg-emerald-500', label: 'Emerald' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onSetTheme(t.id)}
                          aria-label={t.label}
                          title={t.label}
                          className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-full cursor-pointer"
                        >
                          <span
                            className={`w-5 h-5 rounded-full ${t.cls} transition-transform block ${
                              themeAccent === t.id ? 'ring-2 ring-white scale-110' : 'opacity-65 hover:opacity-100'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* SECTION 2: WORKSPACE & TOOLS */}
          <div className="space-y-1 pt-2 border-t border-[#262935]">
            <button
              onClick={() => setWorkspaceOpen((prev) => !prev)}
              className="w-full flex items-center justify-between px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider hover:text-slate-200 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Briefcase className="w-3 h-3 text-amber-400" />
                {t('sidebar.workspaceHeading')}
              </span>
              {workspaceOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            </button>

            {workspaceOpen && (
              <div className="space-y-1 pl-1 text-xs">
                <button
                  onClick={() => {
                    onNavigate('docs');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'docs'
                      ? 'bg-slate-800 text-blue-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <FileText className="w-4 h-4 text-blue-400 flex-shrink-0" />
                  <span>Google Docs & Drive</span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('contacts');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'contacts'
                      ? 'bg-blue-950/80 text-blue-300 font-bold border border-blue-500/40'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <Users className="w-4 h-4 text-blue-400 flex-shrink-0" />
                  <span className="flex-1">{t('sidebar.googleContacts')}</span>
                  <span className="text-[9px] font-mono px-1 py-0.2 rounded bg-blue-950 text-blue-400 border border-blue-500/30">
                    NEW
                  </span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('tasks');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'tasks'
                      ? 'bg-slate-800 text-emerald-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <CheckSquare className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                  <span>{t('sidebar.googleTasks')}</span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('calendar');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'calendar'
                      ? 'bg-slate-800 text-blue-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <Calendar className="w-4 h-4 text-blue-400 flex-shrink-0" />
                  <span>Google Calendar</span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('gmail');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'gmail'
                      ? 'bg-slate-800 text-rose-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <Mail className="w-4 h-4 text-rose-400 flex-shrink-0" />
                  <span>{t('sidebar.gmail')}</span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('slides');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'slides'
                      ? 'bg-slate-800 text-amber-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <Presentation className="w-4 h-4 text-amber-400 flex-shrink-0" />
                  <span>Google Slides</span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('forms');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'forms'
                      ? 'bg-slate-800 text-purple-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <FileSpreadsheet className="w-4 h-4 text-purple-400 flex-shrink-0" />
                  <span>Google Forms</span>
                </button>
              </div>
            )}
          </div>



          {/* SECTION 3: SYSTEM & PREFERENCES */}
          <div className="space-y-1 pt-2 border-t border-[#262935]">
            <button
              onClick={() => setSystemOpen((prev) => !prev)}
              className="w-full flex items-center justify-between px-2 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider hover:text-slate-200 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-3 h-3 text-cyan-400" />
                {t('sidebar.systemHeading')}
              </span>
              {systemOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            </button>

            {systemOpen && (
              <div className="space-y-1 pl-1 text-xs">
                <button
                  onClick={() => {
                    onNavigate('library');
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all font-medium text-left ${
                    currentScreen === 'library'
                      ? 'bg-cyan-950/80 text-cyan-200 font-bold border border-cyan-500/50'
                      : 'text-slate-300 hover:bg-cyan-950/30 hover:text-cyan-200 border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <FolderOpen className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                    <span>{t('sidebar.library')}</span>
                  </div>
                  {libraryCount > 0 && (
                    <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-500/30">
                      {libraryCount}
                    </span>
                  )}
                </button>

                <button
                  onClick={() => {
                    onNavigate('landing');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'landing'
                      ? 'bg-slate-800 text-cyan-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <Home className="w-4 h-4 text-amber-400 flex-shrink-0" />
                  <span>{t('sidebar.home')}</span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('dev_lab');
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all font-medium text-left ${
                    currentScreen === 'dev_lab'
                      ? 'bg-emerald-950/80 text-emerald-200 font-bold border border-emerald-500/50 shadow-sm shadow-emerald-500/20'
                      : 'text-slate-300 hover:bg-emerald-950/30 hover:text-emerald-200 border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Rocket className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                    <span>{t('sidebar.devLabs')}</span>
                  </div>
                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-600 text-white shadow-sm">
                    APK
                  </span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('studio');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'studio'
                      ? 'bg-slate-800 text-purple-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <Cpu className="w-4 h-4 text-purple-400 flex-shrink-0" />
                  <span>{t('sidebar.studio')}</span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('benchmark');
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all font-medium text-left ${
                    currentScreen === 'benchmark'
                      ? 'bg-cyan-950/80 text-cyan-200 font-bold border border-cyan-500/50 shadow-sm shadow-cyan-500/20'
                      : 'text-slate-300 hover:bg-cyan-950/30 hover:text-cyan-200 border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Gauge className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                    <span>{t('sidebar.benchmark')}</span>
                  </div>
                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-cyan-600 text-slate-950 shadow-sm">
                    LIVE
                  </span>
                </button>

                {onOpenArena && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenArena();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-violet-950/30 hover:text-violet-200 cursor-pointer"
                    title="Model Arena — Compare 2 Providers Side-by-Side"
                  >
                    <div className="flex items-center gap-3">
                      <Swords className="w-4 h-4 text-violet-400 flex-shrink-0" />
                      <span>{t('sidebar.modelArena')}</span>
                    </div>
                  </button>
                )}

                {onExportMarkdown && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onExportMarkdown();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-emerald-950/30 hover:text-emerald-200 cursor-pointer"
                    title="Export Chat as Markdown (.md)"
                  >
                    <div className="flex items-center gap-3">
                      <FileDown className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                      <span>{t('sidebar.exportMarkdown')}</span>
                    </div>
                  </button>
                )}

                {onExportHtml && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onExportHtml();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-sky-950/30 hover:text-sky-200 cursor-pointer"
                    title="Export Chat as Printable HTML (.html)"
                  >
                    <div className="flex items-center gap-3">
                      <FileText className="w-4 h-4 text-sky-400 flex-shrink-0" />
                      <span>{t('sidebar.exportHtml')}</span>
                    </div>
                  </button>
                )}

                {onOpenBriefing && (
                  <button
                    onClick={() => {
                      onClose();
                      onOpenBriefing();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-amber-950/30 hover:text-amber-200 cursor-pointer"
                    title={t('sidebar.briefingTitle')}
                  >
                    <div className="flex items-center gap-3">
                      <Sun className="w-4 h-4 text-amber-400 flex-shrink-0" />
                      <span>Daily Executive Briefing</span>
                    </div>
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-500/30">
                      DAILY
                    </span>
                  </button>
                )}

                {onOpenYouTubeLab && (
                  <button
                    onClick={() => {
                      onClose();
                      onOpenYouTubeLab();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-rose-950/30 hover:text-rose-200 cursor-pointer"
                    title="YouTube Lab — Search, Play, Transcript & Summarize Videos"
                  >
                    <div className="flex items-center gap-3">
                      <Youtube className="w-4 h-4 text-rose-400 flex-shrink-0" />
                      <span>YouTube Lab</span>
                    </div>
                  </button>
                )}

                {onOpenMediaStudio && (
                  <button
                    onClick={() => {
                      onClose();
                      onOpenMediaStudio();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-cyan-950/30 hover:text-cyan-200 cursor-pointer"
                    title={t('sidebar.mediaStudioTitle')}
                  >
                    <div className="flex items-center gap-3">
                      <Film className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                      <span>{t('sidebar.mediaStudio')}</span>
                    </div>
                  </button>
                )}

                {onOpenSmartToolsHub && (
                  <button
                    onClick={() => {
                      onClose();
                      onOpenSmartToolsHub();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-emerald-950/30 hover:text-emerald-200 cursor-pointer"
                    title={t('sidebar.toolsHubTitle')}
                  >
                    <div className="flex items-center gap-3">
                      <Wrench className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                      <span>{t('sidebar.toolsHub')}</span>
                    </div>
                  </button>
                )}

                {onOpenGeoWeather && (
                  <button
                    onClick={() => {
                      onClose();
                      onOpenGeoWeather();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-cyan-950/30 hover:text-cyan-200 cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <CloudSun className="w-4 h-4 text-cyan-400 flex-shrink-0" />
                      <span>{t('sidebar.geoWeather')}</span>
                    </div>
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-500/30">
                      LIVE
                    </span>
                  </button>
                )}

                <button
                  onClick={() => {
                    onNavigate('self_healing');
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all font-medium text-left ${
                    currentScreen === 'self_healing'
                      ? 'bg-orange-950/80 text-orange-200 font-bold border border-orange-500/50 shadow-sm shadow-orange-500/20'
                      : 'text-slate-300 hover:bg-orange-950/20 hover:text-orange-300 border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <LifeBuoy className={`w-4 h-4 flex-shrink-0 ${currentScreen === 'self_healing' ? 'animate-spin-slow' : 'text-orange-400'}`} />
                    <span>{t('sidebar.selfHealing')}</span>
                  </div>
                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-orange-600 text-white shadow-sm shadow-orange-600/20">
                    120B
                  </span>
                </button>

                <button
                  onClick={() => {
                    onNavigate('settings');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'settings'
                      ? 'bg-slate-800 text-cyan-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <Settings className="w-4 h-4 text-slate-400 flex-shrink-0" />
                  <span>{t('app.settings')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onNavigate('privacy');
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left ${
                    currentScreen === 'privacy'
                      ? 'bg-slate-800 text-emerald-300 font-bold'
                      : 'text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                  }`}
                >
                  <Shield className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                  <span>{t('nav.privacyPolicy')}</span>
                </button>

                {onOpenFeedback && (
                  <button
                    type="button"
                    data-testid="sidebar-feedback-btn"
                    onClick={() => {
                      onOpenFeedback();
                      onClose();
                    }}
                    className="w-full min-h-[44px] flex items-center gap-3 px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-teal-950/40 hover:text-teal-200 cursor-pointer"
                  >
                    <MessageSquareHeart className="w-4 h-4 text-teal-400 flex-shrink-0" />
                    <span>{t('nav.sendFeedback')}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="pt-2">
            <PWAInstallButton variant="sidebar" />
          </div>
        </div>

        {/* Drawer Footer */}
        <div className="pt-3 mt-1 border-t border-[#262935] text-[10px] text-slate-500 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 flex-shrink-0">
          <span className="truncate">Multi-Provider AI Stack</span>
          <span className="text-emerald-400 flex items-center gap-1 font-mono whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
            Secure &amp; Active
          </span>
        </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
