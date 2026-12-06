import React, { useState, useMemo } from 'react';
import { RobotAvatar } from './RobotAvatar';
import { PWAInstallButton } from './PWAInstallButton';
import { ThemeAccent, AppScreen, ChatSession, MITRA_VOICE_PROFILES } from '../types';
import { AVAILABLE_MODELS } from '../lib/models';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { useDebounce } from '../hooks/useDebounce';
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
  Sun,
} from 'lucide-react';

interface SidebarDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  appName: string;
  themeAccent: ThemeAccent;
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
  onOpenBriefing?: () => void;
  primaryModel?: string;
  onModelChange?: (model: string) => void;
  searchGrounding?: boolean;
  onToggleSearchGrounding?: () => void;
  autoSpeak?: boolean;
  onToggleAutoSpeak?: () => void;
  preferredVoice?: string;
  onVoiceChange?: (voice: string) => void;
  onSetTheme?: (theme: ThemeAccent) => void;
  libraryCount?: number;
}

export const SidebarDrawer: React.FC<SidebarDrawerProps> = ({
  isOpen,
  onClose,
  appName,
  themeAccent,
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
  onOpenBriefing,
  primaryModel = 'auto',
  onModelChange,
  searchGrounding = false,
  onToggleSearchGrounding,
  autoSpeak = false,
  onToggleAutoSpeak,
  preferredVoice = 'Aoede',
  onVoiceChange,
  onSetTheme,
  libraryCount = 0,
}) => {
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebounce(searchQuery, 180);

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

  if (!isOpen) return null;

  const getThemeBtnColor = () => {
    switch (themeAccent) {
      case 'amber':
        return 'bg-amber-600 hover:bg-amber-500 shadow-amber-600/20';
      case 'cyan':
        return 'bg-cyan-600 hover:bg-cyan-500 shadow-cyan-600/20';
      case 'emerald':
        return 'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/20';
      default:
        return 'bg-violet-600 hover:bg-violet-500 shadow-violet-600/20';
    }
  };

  const getThemeActiveStyle = () => {
    switch (themeAccent) {
      case 'amber':
        return 'bg-amber-500/15 text-amber-200 border-amber-500/40';
      case 'cyan':
        return 'bg-cyan-500/15 text-cyan-200 border-cyan-500/40';
      case 'emerald':
        return 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40';
      default:
        return 'bg-violet-500/15 text-violet-200 border-violet-500/40';
    }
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
        <div className="fixed inset-0 z-[9999] flex overflow-hidden font-sans">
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
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', stiffness: 350, damping: 30 }}
            className="relative w-80 max-w-[88vw] h-full bg-[#111318] border-r border-[#262935] shadow-2xl flex flex-col z-10 p-4 safe-top safe-bottom"
          >
        {/* Drawer Header */}
        <div className="flex items-center justify-between pb-3.5 border-b border-[#262935]">
          {(() => {
            const brand = resolveActiveBrandIdentity(appName);
            return (
              <div className="flex items-center gap-2.5 min-w-0">
                <RobotAvatar size="sm" accent={themeAccent} pulse />
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm text-white truncate">{brand.fullName}</div>
                  <div className="text-[10px] text-slate-400 truncate">{brand.englishName} • {brand.taglineEn}</div>
                </div>
              </div>
            );
          })()}
          <button
            onClick={onClose}
            aria-label="Close menu"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors flex-shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* TOP SECTION: New Chat & Search */}
        <div className="pt-3 pb-2 space-y-2 flex-shrink-0">
          <button
            onClick={() => {
              onNewChat();
              onClose();
            }}
            className={`w-full py-2.5 px-3.5 rounded-xl ${getThemeBtnColor()} text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg transition-all active:scale-95`}
          >
            <Plus className="w-4 h-4" />
            <span>+ नई बातचीत (New Chat)</span>
          </button>

          <div className="relative flex items-center bg-[#0d0f14] border border-[#262935] focus-within:border-cyan-500/60 rounded-xl px-2.5 py-1.5 transition-colors">
            <Search className="w-3.5 h-3.5 text-slate-500 mr-1.5 flex-shrink-0" />
            <input
              type="text"
              placeholder="चैट खोजें (Search past chats)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-transparent text-xs text-white placeholder-slate-500 outline-none"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="p-0.5 text-slate-500 hover:text-white cursor-pointer"
                title="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Center Content Area */}
        <div className="flex-1 overflow-y-auto space-y-4 py-1 pr-1 custom-scrollbar">
          {/* SECTION 1: TOPIC-WISE CHAT HISTORY */}
          <div className="space-y-1">
            <div className="flex items-center justify-between px-2 pb-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
              <span className="flex items-center gap-1.5">
                <Clock className="w-3 h-3 text-cyan-400" />
                विषयवार इतिहास (Topics)
              </span>
              <span className="text-[9px] text-slate-500 font-mono">
                {searchQuery ? `${filteredSessions.length} परिणाम` : `${sessions.length} चैट`}
              </span>
            </div>

            <div className="space-y-1 max-h-48 overflow-y-auto custom-scrollbar">
              {filteredSessions.length === 0 ? (
                <div className="text-center py-4 text-slate-500 text-xs italic space-y-1">
                  <div>{searchQuery ? `"${searchQuery}" से कोई बातचीत नहीं मिली` : 'कोई पुरानी बातचीत नहीं'}</div>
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
                                onClick={(e) => saveEditing(e, s.id)}
                                className="p-1 rounded hover:bg-emerald-500/20 text-emerald-400"
                                title="Save"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={cancelEditing}
                                className="p-1 rounded hover:bg-rose-500/20 text-slate-400"
                                title="Cancel"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1">
                                <span className="truncate text-left font-medium leading-snug">
                                  {s.title || 'नई बातचीत'}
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
                          <div className="flex items-center gap-0.5 opacity-90 sm:opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0">
                            {onTogglePinSession && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onTogglePinSession(s.id);
                                }}
                                className={`p-1 rounded transition-colors ${
                                  s.isPinned
                                    ? 'text-amber-400 hover:bg-amber-500/20'
                                    : 'text-slate-400 hover:text-amber-300 hover:bg-slate-700/60'
                                }`}
                                title={s.isPinned ? 'Unpin topic' : 'Pin topic to top'}
                              >
                                <Pin className={`w-3 h-3 ${s.isPinned ? 'fill-amber-400' : ''}`} />
                              </button>
                            )}

                            <button
                              onClick={(e) => startEditing(e, s)}
                              className="p-1 rounded hover:bg-slate-700/60 text-slate-400 hover:text-cyan-300 transition-colors"
                              title="Rename topic"
                            >
                              <Edit2 className="w-3 h-3" />
                            </button>

                            <button
                              onClick={(e) => handleDelete(e, s.id)}
                              className={`p-1 rounded transition-colors ${
                                isConfirmingDelete
                                  ? 'bg-rose-600 text-white animate-pulse'
                                  : 'hover:bg-rose-500/20 text-slate-400 hover:text-rose-400'
                              }`}
                              title={isConfirmingDelete ? 'Confirm delete' : 'Delete conversation'}
                            >
                              <Trash2 className="w-3 h-3" />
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
                चैट व मॉडल सेटिंग्स (Quick Settings)
              </span>
              {quickSettingsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            </button>

            {quickSettingsOpen && (
              <div className="space-y-2 px-2 py-2 rounded-2xl bg-[#0d0f14] border border-[#222634] text-xs">
                {onModelChange && (
                  <div className="space-y-1">
                    <label className="text-[10px] font-semibold text-slate-400 flex items-center gap-1.5">
                      <Cpu className="w-3 h-3 text-cyan-400" />
                      AI मॉडल (Model)
                    </label>
                    <select
                      aria-label="Select AI Model"
                      value={primaryModel || 'auto'}
                      onChange={(e) => onModelChange(e.target.value)}
                      className="w-full bg-[#131620] border border-[#262935] focus:border-cyan-500/70 rounded-xl px-2.5 py-2 text-[11px] font-mono text-slate-100 focus:outline-none cursor-pointer"
                    >
                      <optgroup label="💬 Chat & Multimodal">
                        {AVAILABLE_MODELS.filter((m) => m.category === 'chat').map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="🧠 Reasoning">
                        {AVAILABLE_MODELS.filter((m) => m.category === 'reasoning').map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="💻 Coding">
                        {AVAILABLE_MODELS.filter((m) => m.category === 'coding').map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>
                )}

                {onVoiceChange && (
                  <div className="space-y-1">
                    <label className="text-[10px] font-semibold text-slate-400 flex items-center gap-1.5">
                      <Volume2 className="w-3 h-3 text-amber-400" />
                      HD आवाज़ (Voice Profile)
                    </label>
                    <select
                      aria-label="Select Voice"
                      value={preferredVoice || 'Aoede'}
                      onChange={(e) => onVoiceChange(e.target.value)}
                      className="w-full bg-[#131620] border border-[#262935] focus:border-amber-500/70 rounded-xl px-2.5 py-2 text-[11px] text-slate-100 focus:outline-none cursor-pointer"
                    >
                      {MITRA_VOICE_PROFILES.map((vp) => (
                        <option key={vp.id} value={vp.id}>
                          {vp.id} — {vp.tone} ({vp.gender === 'female' ? 'महिला' : 'पुरुष'})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  {onToggleSearchGrounding && (
                    <button
                      type="button"
                      onClick={onToggleSearchGrounding}
                      className={`px-2.5 py-2 rounded-xl border text-[10px] font-semibold flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                        searchGrounding
                          ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-200'
                          : 'bg-[#131620] border-[#262935] text-slate-400 hover:text-slate-200'
                      }`}
                      title="Tavily Deep Live Search चालू/बंद करें (Default: OFF)"
                    >
                      <span className="flex items-center gap-1 truncate">
                        <Globe className="w-3 h-3 shrink-0" />
                        <span>Tavily</span>
                      </span>
                      <span className="font-mono text-[9px]">{searchGrounding ? 'ON' : 'OFF'}</span>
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
                      title="उत्तर अपने आप बोलकर सुनाएं"
                    >
                      <span className="flex items-center gap-1 truncate">
                        <Volume2 className="w-3 h-3 shrink-0" />
                        <span>AutoSpeak</span>
                      </span>
                      <span className="font-mono text-[9px]">{autoSpeak ? 'ON' : 'OFF'}</span>
                    </button>
                  )}
                </div>

                {onSetTheme && (
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] font-semibold text-slate-400 flex items-center gap-1.5">
                      <Palette className="w-3 h-3 text-violet-400" />
                      थीम रंग (Theme)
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
                          className={`w-5 h-5 rounded-full ${t.cls} transition-transform cursor-pointer ${
                            themeAccent === t.id ? 'ring-2 ring-white scale-110' : 'opacity-65 hover:opacity-100'
                          }`}
                        />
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
                Workspace & Tools (गूगल टूल्स)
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
                  <span className="flex-1">Google Contacts (संपर्क)</span>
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
                  <span>Google Tasks (कार्य)</span>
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
                  <span>Gmail (ईमेल)</span>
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
                System & Preferences (सिस्टम)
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
                    <span>लाइब्रेरी (Library)</span>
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
                  <span>होम स्क्रीन (Home)</span>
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
                    <span>डेवलपमेंट लैब्स (Development Labs)</span>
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
                  <span>नींव मॉडल स्टूडियो (Studio)</span>
                </button>

                {onOpenBriefing && (
                  <button
                    onClick={() => {
                      onClose();
                      onOpenBriefing();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl transition-colors font-medium text-left text-slate-300 hover:bg-amber-950/30 hover:text-amber-200 cursor-pointer"
                    title="Daily Executive Briefing — सुबह की रिपोर्ट और ऑडियो सारांश"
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
                      <span>जियो-मैप मौसम (GeoMap)</span>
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
                    <span>सेल्फ-हीलिंग डायग्नोस्टिक्स</span>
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
                  <span>सेटिंग्स (Settings)</span>
                </button>

                <button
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
                  <span>गोपनीयता नीति (Privacy Policy)</span>
                </button>
              </div>
            )}
          </div>

          <div className="pt-2">
            <PWAInstallButton variant="sidebar" />
          </div>
        </div>

        {/* Drawer Footer */}
        <div className="pt-3 mt-1 border-t border-[#262935] text-[10px] text-slate-500 flex items-center justify-between">
          <span>OpenAI GPT OSS 120B & Gemini Stack</span>
          <span className="text-emerald-400 flex items-center gap-1 font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            System Secure & Active
          </span>
        </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
