/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  GmailMessageSummary,
  GmailMessageDetail,
  GmailUserProfile,
  listGmailMessages,
  getGmailMessageDetails,
  sendGmailMessage,
  trashGmailMessage,
  markGmailMessageAsRead,
  getGmailUserProfile,
} from '../lib/googleGmail';
import { googleSignIn, getAccessToken, subscribeToAuth } from '../lib/googleDocs';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { ThemeAccent, ChatSession } from '../types';
import { sanitizeRichHtml } from '../utils/htmlSanitize';
import { useI18n } from '../i18n';
import {
  ArrowLeft,
  Mail,
  Send,
  Search,
  RefreshCw,
  Plus,
  Trash2,
  Inbox,
  Star,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  X,
  Sparkles,
  Paperclip,
  Check,
  User,
  Clock,
  ChevronRight,
  Reply,
  Shield,
  Filter,
} from 'lucide-react';

interface GoogleGmailManagerProps {
  themeAccent: ThemeAccent;
  appName?: string;
  onBack: () => void;
  sessions?: ChatSession[];
  currentSessionId?: string;
}

type MailFolder = 'INBOX' | 'SENT' | 'STARRED' | 'UNREAD';

export const GoogleGmailManager: React.FC<GoogleGmailManagerProps> = ({
  themeAccent,
  appName,
  onBack,
  sessions = [],
  currentSessionId,
}) => {
  const { t, uiLanguage } = useI18n();
  const isDevanagariUi = /^(hi|mr|ne|mai|doi|kok|sa|brx)\b/i.test(uiLanguage);
  const brand = resolveActiveBrandIdentity(appName);
  const activeBrand = isDevanagariUi ? brand.fullName : brand.englishName;
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [selectedMessage, setSelectedMessage] = useState<GmailMessageDetail | null>(null);
  const [userProfile, setUserProfile] = useState<GmailUserProfile | null>(null);
  const [activeFolder, setActiveFolder] = useState<MailFolder>('INBOX');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);

  // Compose State
  const [showComposeModal, setShowComposeModal] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [isSending, setIsSending] = useState(false);

  // Mandatory Workspace Skill Confirmation Modals
  const [confirmSendModal, setConfirmSendModal] = useState(false);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<GmailMessageSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Theme Accent Styling
  const accentStyles = {
    violet: {
      btn: 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-violet-600/30',
      activeTab: 'bg-violet-600/20 text-violet-300 border-violet-500/50',
      badge: 'bg-violet-950/80 border-violet-500/40 text-violet-300',
      accentText: 'text-violet-400',
    },
    amber: {
      btn: 'bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white shadow-orange-600/30',
      activeTab: 'bg-amber-600/20 text-amber-300 border-amber-500/50',
      badge: 'bg-amber-950/80 border-amber-500/40 text-amber-300',
      accentText: 'text-amber-400',
    },
    cyan: {
      btn: 'bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-slate-950 font-bold shadow-cyan-600/30',
      activeTab: 'bg-cyan-600/20 text-cyan-300 border-cyan-500/50',
      badge: 'bg-cyan-950/80 border-cyan-500/40 text-cyan-300',
      accentText: 'text-cyan-400',
    },
    emerald: {
      btn: 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-emerald-600/30',
      activeTab: 'bg-emerald-600/20 text-emerald-300 border-emerald-500/50',
      badge: 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300',
      accentText: 'text-emerald-400',
    },
  }[themeAccent];

  const loadEmailsRef = useRef<() => Promise<void> | void>(() => {});
  const loadProfileRef = useRef<() => Promise<void> | void>(() => {});

  // Auth Listener
  useEffect(() => {
    const unsubscribe = subscribeToAuth((token) => {
      const hasToken = Boolean(token);
      setIsAuthenticated(hasToken);
      if (hasToken) {
        loadEmailsRef.current();
        loadProfileRef.current();
      } else {
        setMessages([]);
        setUserProfile(null);
        setSelectedMessage(null);
      }
    });
    return () => unsubscribe();
  }, []);

  const handleSignIn = async () => {
    setErrorMsg(null);
    try {
      const res = await googleSignIn();
      if (res?.accessToken) {
        setIsAuthenticated(true);
        loadEmails();
        loadProfile();
      }
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.common.errSignIn'));
    }
  };

  const loadProfile = async () => {
    try {
      const token = await getAccessToken();
      if (!token) return;
      const prof = await getGmailUserProfile(token);
      setUserProfile(prof);
    } catch {
      // ignore
    }
  };
  loadProfileRef.current = loadProfile;

  const loadEmails = async (overrideFolder?: MailFolder, overrideSearch?: string) => {
    setIsLoadingList(true);
    setErrorMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        return;
      }

      const folder = overrideFolder || activeFolder;
      const search = overrideSearch !== undefined ? overrideSearch : searchQuery;

      let query = search.trim();
      let labelIds: string[] = [];

      if (!query) {
        if (folder === 'INBOX') labelIds = ['INBOX'];
        else if (folder === 'SENT') labelIds = ['SENT'];
        else if (folder === 'STARRED') labelIds = ['STARRED'];
        else if (folder === 'UNREAD') {
          labelIds = ['INBOX', 'UNREAD'];
        }
      }

      const res = await listGmailMessages(token, {
        query: query || undefined,
        labelIds: labelIds.length > 0 ? labelIds : undefined,
        maxResults: 20,
      });

      setMessages(res.messages);
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.gmail.errLoad'));
    } finally {
      setIsLoadingList(false);
    }
  };
  loadEmailsRef.current = loadEmails;

  const handleSelectMessage = async (msg: GmailMessageSummary) => {
    setIsLoadingDetail(true);
    setErrorMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        return;
      }

      const detail = await getGmailMessageDetails(msg.id, token);
      setSelectedMessage(detail);

      // Auto mark as read if unread
      if (msg.isUnread) {
        markGmailMessageAsRead(msg.id, token);
        setMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, isUnread: false } : m))
        );
      }
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.gmail.errLoadDetail'));
    } finally {
      setIsLoadingDetail(false);
    }
  };

  // Execution of Send Email after user confirmed in modal
  const handleExecuteSend = async () => {
    if (!composeTo.trim()) {
      setErrorMsg(t('ws.gmail.errRecipientRequired'));
      setConfirmSendModal(false);
      return;
    }

    setIsSending(true);
    setErrorMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) throw new Error(t('ws.common.errAuthRequired'));

      await sendGmailMessage(
        {
          to: composeTo.trim(),
          subject: composeSubject.trim() || t('ws.gmail.noSubject'),
          body: composeBody.trim() || '',
          cc: composeCc.trim() || undefined,
        },
        token
      );

      setSuccessMsg(t('ws.gmail.sentSuccess', { email: composeTo }));
      setTimeout(() => setSuccessMsg(null), 5000);
      setConfirmSendModal(false);
      setShowComposeModal(false);
      setComposeTo('');
      setComposeCc('');
      setComposeSubject('');
      setComposeBody('');

      // Refresh sent list
      if (activeFolder === 'SENT') {
        loadEmails('SENT');
      }
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.gmail.errSend'));
    } finally {
      setIsSending(false);
    }
  };

  // Execution of Trash Email after user confirmed in modal
  const handleExecuteTrash = async () => {
    if (!confirmDeleteTarget) return;

    setIsDeleting(true);
    setErrorMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        return;
      }

      await trashGmailMessage(confirmDeleteTarget.id, token);
      setMessages((prev) => prev.filter((m) => m.id !== confirmDeleteTarget.id));
      if (selectedMessage?.id === confirmDeleteTarget.id) {
        setSelectedMessage(null);
      }
      setSuccessMsg(t('ws.gmail.trashedSuccess'));
      setTimeout(() => setSuccessMsg(null), 4000);
      setConfirmDeleteTarget(null);
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.gmail.errDelete'));
    } finally {
      setIsDeleting(false);
    }
  };

  // Smart AI Email Draft Generator from Chat
  const handleAiDraftFromChat = () => {
    const cur = sessions.find((s) => s.id === currentSessionId) || sessions[0];
    if (cur && cur.messages.length > 0) {
      const lastMsg = cur.messages[cur.messages.length - 1];
      setComposeSubject(t('ws.gmail.aiFollowUpSubject', { title: cur.title || t('ws.gmail.defaultWorkUpdate') }));
      setComposeBody(
        t('ws.gmail.aiFollowUpBody', {
          snippet: lastMsg.content.slice(0, 250),
          sender: userProfile?.emailAddress || t('ws.gmail.defaultSenderName', { brand: activeBrand }),
        })
      );
    } else {
      setComposeSubject(t('ws.gmail.aiDefaultSubject'));
      setComposeBody(
        t('ws.gmail.aiDefaultBody', {
          sender: userProfile?.emailAddress || '',
        })
      );
    }
  };

  const handleReplyToMessage = (msg: GmailMessageDetail) => {
    setComposeTo(msg.from);
    setComposeSubject(msg.subject.startsWith('Re:') ? msg.subject : `Re: ${msg.subject}`);
    setComposeBody(
      `\n\n--- ${t('ws.gmail.originalMessageLabel', { date: msg.date })} ---\n>${msg.bodyText?.slice(0, 300) || msg.snippet}\n`
    );
    setShowComposeModal(true);
  };

  const isSyncing = isLoadingList || isLoadingDetail || isSending || isDeleting;

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 flex flex-col font-sans selection:bg-rose-600/30 selection:text-rose-200">
      <style>{`
        @keyframes gmailSyncProgress {
          0% { transform: translateX(-100%); }
          50% { transform: translateX(110%); }
          100% { transform: translateX(280%); }
        }
      `}</style>

      {/* Top Header */}
      <header className="px-4 py-3 flex items-center justify-between border-b border-[#262935] bg-[#08090C]/90 backdrop-blur-md sticky top-0 z-30 safe-top relative overflow-hidden">
        {/* Subtle Sync Progress Bar */}
        <div className="absolute top-0 left-0 right-0 h-[2.5px] bg-[#10141f] overflow-hidden pointer-events-none">
          {isSyncing ? (
            <div
              className="h-full bg-gradient-to-r from-rose-500 via-amber-400 to-indigo-500 shadow-[0_0_10px_rgba(244,63,94,0.8)]"
              style={{
                width: '40%',
                animation: 'gmailSyncProgress 1.3s cubic-bezier(0.4, 0, 0.2, 1) infinite',
              }}
            />
          ) : (
            <div className="h-full bg-rose-500/20 w-full transition-colors duration-500" />
          )}
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">{t('ws.common.back')}</span>
          </button>
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-xl bg-rose-950/80 border border-rose-500/40 text-rose-400">
              <Mail className="w-4 h-4" />
            </div>
            <div>
              <div className="font-display font-bold text-sm sm:text-base text-white tracking-tight flex items-center gap-1.5">
                <span>{t('ws.gmail.title')}</span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-rose-950 text-rose-400 border border-rose-500/30">
                  {t('ws.common.workspaceSuite')}
                </span>
              </div>
              {isSyncing ? (
                <div className="flex items-center gap-1.5 text-[10px] text-rose-400 font-mono animate-pulse">
                  <RefreshCw className="w-2.5 h-2.5 animate-spin text-rose-400" />
                  <span>{t('ws.gmail.syncingLabel')}</span>
                </div>
              ) : (
                <span className="text-[10px] text-slate-400 hidden sm:flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]" />
                  <span>
                    {userProfile?.emailAddress
                      ? t('ws.common.connectedWithEmail', { email: userProfile.emailAddress })
                      : t('ws.gmail.liveSyncSubtitle')}
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isAuthenticated ? (
            <>
              <button
                onClick={() => setShowComposeModal(true)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-md cursor-pointer ${accentStyles.btn}`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('ws.gmail.composeBtn')}</span>
              </button>

              <button
                onClick={() => loadEmails()}
                disabled={isSyncing}
                className="p-2 rounded-xl bg-[#111318] border border-[#262935] text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title={t('ws.common.refresh')}
              >
                <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-rose-400' : ''}`} />
              </button>
            </>
          ) : (
            <button
              onClick={handleSignIn}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-md cursor-pointer ${accentStyles.btn}`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>{t('ws.common.connectBtn')}</span>
            </button>
          )}
        </div>
      </header>

      {/* Notifications Toast */}
      {successMsg && (
        <div className="mx-4 mt-3 p-3 rounded-2xl bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 text-xs flex items-center justify-between animate-fadeIn shadow-lg">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="p-1 text-slate-400 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="mx-4 mt-3 p-3 rounded-2xl bg-rose-950/80 border border-rose-500/50 text-rose-200 text-xs flex items-center justify-between animate-fadeIn shadow-lg">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg(null)} className="p-1 text-slate-400 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Viewport */}
      {!isAuthenticated ? (
        <div className="flex-1 max-w-md mx-auto w-full p-6 flex flex-col items-center justify-center text-center">
          <div className="w-16 h-16 rounded-3xl bg-rose-950/70 border border-rose-500/30 flex items-center justify-center text-rose-400 shadow-2xl mb-4">
            <Mail className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-display font-bold text-white mb-2">
            {t('ws.common.connectTitle')}
          </h2>
          <p className="text-xs text-slate-400 mb-6 leading-relaxed">
            {t('ws.gmail.connectDesc')}
          </p>
          <button
            onClick={handleSignIn}
            className={`w-full py-3 px-4 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-xl cursor-pointer ${accentStyles.btn}`}
          >
            <Mail className="w-4 h-4" />
            <span>{t('ws.common.connectBtn')}</span>
          </button>
        </div>
      ) : (
        <div className="flex-1 max-w-6xl mx-auto w-full p-3 sm:p-5 flex flex-col md:flex-row gap-4 overflow-hidden">
          {/* Left Column: Folders & Search */}
          <div className="w-full md:w-64 flex-shrink-0 space-y-3">
            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                placeholder={t('ws.gmail.searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') loadEmails(activeFolder, searchQuery);
                }}
                className="w-full pl-8 pr-7 py-2 rounded-xl bg-[#11131a] border border-[#262935] text-xs text-white placeholder-slate-500 outline-none focus:border-rose-500/60 transition-colors"
              />
              {searchQuery && (
                <button
                  onClick={() => {
                    setSearchQuery('');
                    loadEmails(activeFolder, '');
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Folder Navigation */}
            <div className="space-y-1 bg-[#11131a] p-2 rounded-2xl border border-[#262935]">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider px-2 py-1 block">
                {t('ws.gmail.foldersHeading')}
              </span>

              <button
                onClick={() => {
                  setActiveFolder('INBOX');
                  setSearchQuery('');
                  loadEmails('INBOX', '');
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-all border ${
                  activeFolder === 'INBOX' && !searchQuery
                    ? accentStyles.activeTab
                    : 'border-transparent text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Inbox className="w-3.5 h-3.5 text-rose-400" />
                  <span>{t('ws.gmail.folderInbox')}</span>
                </div>
              </button>

              <button
                onClick={() => {
                  setActiveFolder('UNREAD');
                  setSearchQuery('');
                  loadEmails('UNREAD', '');
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-all border ${
                  activeFolder === 'UNREAD' && !searchQuery
                    ? accentStyles.activeTab
                    : 'border-transparent text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t('ws.gmail.folderUnread')}</span>
                </div>
              </button>

              <button
                onClick={() => {
                  setActiveFolder('SENT');
                  setSearchQuery('');
                  loadEmails('SENT', '');
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-all border ${
                  activeFolder === 'SENT' && !searchQuery
                    ? accentStyles.activeTab
                    : 'border-transparent text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Send className="w-3.5 h-3.5 text-cyan-400" />
                  <span>{t('ws.gmail.folderSent')}</span>
                </div>
              </button>

              <button
                onClick={() => {
                  setActiveFolder('STARRED');
                  setSearchQuery('');
                  loadEmails('STARRED', '');
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-all border ${
                  activeFolder === 'STARRED' && !searchQuery
                    ? accentStyles.activeTab
                    : 'border-transparent text-slate-300 hover:bg-[#1a1d26] hover:text-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Star className="w-3.5 h-3.5 text-amber-300" />
                  <span>{t('ws.gmail.folderStarred')}</span>
                </div>
              </button>
            </div>

            {/* AI Smart Mail Drafter Card */}
            <div className="p-3.5 rounded-2xl bg-gradient-to-br from-[#121520] to-[#0d0f17] border border-[#262935] space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-rose-300">
                <Sparkles className="w-3.5 h-3.5 text-rose-400" />
                <span>{t('ws.gmail.aiAssistantTitle')}</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                {t('ws.gmail.aiAssistantDesc')}
              </p>
              <button
                onClick={() => {
                  handleAiDraftFromChat();
                  setShowComposeModal(true);
                }}
                className="w-full py-2 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-rose-400" />
                <span>{t('ws.gmail.draftFromChatBtn')}</span>
              </button>
            </div>
          </div>

          {/* Middle/Right: Emails List & Selected Email Preview */}
          <div className="flex-1 flex flex-col md:flex-row gap-4 overflow-hidden">
            {/* Messages List */}
            <div
              className={`w-full ${
                selectedMessage ? 'md:w-1/2' : 'md:w-full'
              } flex flex-col space-y-2 overflow-y-auto custom-scrollbar`}
            >
              {isLoadingList ? (
                <div className="p-8 text-center text-slate-400 text-xs flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-rose-400" />
                  <span>{t('ws.gmail.loadingEmails')}</span>
                </div>
              ) : messages.length === 0 ? (
                <div className="p-8 rounded-2xl bg-[#11131a]/60 border border-dashed border-[#262935] text-center space-y-2">
                  <Mail className="w-8 h-8 text-slate-600 mx-auto" />
                  <p className="text-xs text-slate-400">{t('ws.gmail.emptyTitle')}</p>
                  <p className="text-[11px] text-slate-500">{t('ws.gmail.emptyDesc')}</p>
                </div>
              ) : (
                messages.map((msg) => {
                  const isSelected = selectedMessage?.id === msg.id;
                  return (
                    <div
                      key={msg.id}
                      onClick={() => handleSelectMessage(msg)}
                      className={`group p-3 rounded-2xl border transition-all cursor-pointer relative ${
                        isSelected
                          ? 'bg-[#171a26] border-rose-500/60 shadow-md'
                          : msg.isUnread
                          ? 'bg-[#131620] border-slate-700 hover:border-slate-500'
                          : 'bg-[#101218] border-[#222533] hover:border-slate-700 opacity-90'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {msg.isUnread && (
                            <span className="w-2 h-2 rounded-full bg-rose-500 flex-shrink-0 animate-pulse" />
                          )}
                          <span
                            className={`text-xs truncate ${
                              msg.isUnread ? 'font-bold text-white' : 'font-medium text-slate-300'
                            }`}
                          >
                            {msg.from}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-500 whitespace-nowrap flex-shrink-0 font-mono">
                          {msg.date.split(' ').slice(1, 4).join(' ')}
                        </span>
                      </div>

                      <h4
                        className={`text-xs mt-1 truncate ${
                          msg.isUnread ? 'font-bold text-slate-100' : 'text-slate-200'
                        }`}
                      >
                        {msg.subject}
                      </h4>

                      <p className="text-[11px] text-slate-400 line-clamp-2 mt-1 leading-relaxed">
                        {msg.snippet}
                      </p>

                      {/* Quick delete button */}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteTarget(msg);
                        }}
                        className="opacity-0 group-hover:opacity-100 absolute bottom-2.5 right-2.5 p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-opacity"
                        title={t('ws.gmail.moveToTrash')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Email Detail View Panel */}
            {selectedMessage && (
              <div className="w-full md:w-1/2 flex flex-col bg-[#11131a] rounded-2xl border border-[#262935] p-4 overflow-y-auto custom-scrollbar space-y-3 animate-fadeIn">
                <div className="flex items-center justify-between pb-2 border-b border-[#262935]">
                  <button
                    onClick={() => setSelectedMessage(null)}
                    className="p-1 rounded-lg text-slate-400 hover:text-white md:hidden"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      onClick={() => handleReplyToMessage(selectedMessage)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Reply className="w-3 h-3 text-rose-400" />
                      <span>{t('ws.gmail.replyBtn')}</span>
                    </button>
                    <button
                      onClick={() => setConfirmDeleteTarget(selectedMessage)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      title={t('ws.gmail.moveToTrash')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setSelectedMessage(null)}
                      className="p-1 rounded-lg text-slate-400 hover:text-white hidden md:block"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <h3 className="text-base font-bold text-white leading-snug">
                    {selectedMessage.subject}
                  </h3>
                  <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2 pt-1">
                    <span className="font-semibold text-slate-200">
                      {t('ws.gmail.fromLabel', { from: selectedMessage.from })}
                    </span>
                    <span>·</span>
                    <span className="font-mono text-[10px] text-slate-500">{selectedMessage.date}</span>
                  </div>
                  {selectedMessage.to && (
                    <div className="text-[11px] text-slate-500">
                      {t('ws.gmail.toLabel', { to: selectedMessage.to })}
                    </div>
                  )}
                </div>

                {/* Email Body Content */}
                <div className="pt-3 border-t border-[#262935] text-xs text-slate-200 leading-relaxed font-sans overflow-x-auto">
                  {selectedMessage.bodyHtml ? (
                    <div
                      className="prose prose-invert max-w-none text-xs"
                      dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(selectedMessage.bodyHtml) }}
                    />
                  ) : (
                    <p className="whitespace-pre-wrap">{selectedMessage.bodyText}</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Compose Email Modal */}
      {showComposeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-lg rounded-3xl bg-[#11131a] border border-[#262935] p-5 shadow-2xl space-y-4 animate-scaleUp">
            <div className="flex items-center justify-between pb-2 border-b border-[#262935]">
              <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
                <Mail className="w-4 h-4 text-rose-400" />
                <span>{t('ws.gmail.composeModalTitle')}</span>
              </h3>
              <button
                onClick={() => setShowComposeModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                  {t('ws.gmail.recipientLabel')}
                </label>
                <input
                  type="email"
                  placeholder="recipient@example.com"
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  className="w-full bg-[#090b10] border border-[#262935] focus:border-rose-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                  {t('ws.gmail.ccLabel')}
                </label>
                <input
                  type="text"
                  placeholder="colleague@example.com"
                  value={composeCc}
                  onChange={(e) => setComposeCc(e.target.value)}
                  className="w-full bg-[#090b10] border border-[#262935] focus:border-rose-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                  {t('ws.gmail.subjectLabel')}
                </label>
                <input
                  type="text"
                  placeholder={t('ws.gmail.subjectPlaceholder')}
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  className="w-full bg-[#090b10] border border-[#262935] focus:border-rose-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    {t('ws.gmail.bodyLabel')}
                  </label>
                  <button
                    type="button"
                    onClick={handleAiDraftFromChat}
                    className="text-[10px] font-semibold text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 text-rose-400" />
                    <span>{t('ws.gmail.aiDraftBtn')}</span>
                  </button>
                </div>
                <textarea
                  rows={6}
                  placeholder={t('ws.gmail.bodyPlaceholder')}
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  className="w-full bg-[#090b10] border border-[#262935] focus:border-rose-500 rounded-xl p-3 text-xs text-white placeholder-slate-500 outline-none resize-none custom-scrollbar"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#262935]">
              <button
                type="button"
                onClick={() => setShowComposeModal(false)}
                className="px-3 py-2 rounded-xl text-xs text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={!composeTo.trim()}
                onClick={() => setConfirmSendModal(true)}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-md disabled:opacity-50 cursor-pointer ${accentStyles.btn}`}
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t('ws.gmail.reviewToSendBtn')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory User Confirmation Modal for Send Email Operation */}
      {confirmSendModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="w-full max-w-md rounded-3xl bg-[#11131a] border border-amber-500/40 p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-2.5 text-amber-300 font-bold text-sm">
              <Shield className="w-5 h-5 text-amber-400" />
              <span>{t('ws.gmail.confirmSendTitle')}</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {t('ws.gmail.confirmSendDesc')}
            </p>
            <div className="p-3 rounded-xl bg-black/40 border border-white/5 space-y-1 text-xs">
              <div>
                <strong className="text-slate-400">{t('ws.gmail.confirmRecipientLabel')}</strong>{' '}
                <span className="text-white font-mono">{composeTo}</span>
              </div>
              <div>
                <strong className="text-slate-400">{t('ws.gmail.confirmSubjectLabel')}</strong>{' '}
                <span className="text-amber-200">{composeSubject || t('ws.gmail.noSubject')}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setConfirmSendModal(false)}
                disabled={isSending}
                className="px-3.5 py-2 rounded-xl text-xs text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {t('ws.gmail.editBtn')}
              </button>
              <button
                onClick={handleExecuteSend}
                disabled={isSending}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-emerald-600/30 transition-all cursor-pointer"
              >
                {isSending ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>{t('ws.gmail.confirmSendBtn')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory User Confirmation Modal for Trash/Delete Email Operation */}
      {confirmDeleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="w-full max-w-sm rounded-3xl bg-[#11131a] border border-rose-500/50 p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-2 text-rose-400 font-bold text-sm">
              <Trash2 className="w-4 h-4" />
              <span>{t('ws.gmail.confirmTrashTitle')}</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {t('ws.gmail.confirmTrashDesc')}
            </p>
            <div className="p-2.5 rounded-xl bg-black/40 border border-white/5 text-xs text-slate-200 font-medium truncate">
              "{confirmDeleteTarget.subject}"
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setConfirmDeleteTarget(null)}
                disabled={isDeleting}
                className="px-3 py-1.5 rounded-xl text-xs text-slate-400 hover:text-white"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={handleExecuteTrash}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-rose-600/30 transition-all cursor-pointer"
              >
                {isDeleting ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{t('ws.gmail.moveToTrash')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
