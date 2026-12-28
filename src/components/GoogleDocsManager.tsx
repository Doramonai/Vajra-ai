import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  FileText,
  Plus,
  Trash2,
  ExternalLink,
  RefreshCw,
  LogOut,
  ArrowLeft,
  FileCheck,
  Eye,
  AlertTriangle,
  X,
  Share2,
  Bookmark,
  Check,
  RotateCcw,
  BookOpen,
  Calendar,
  Briefcase,
  FileSpreadsheet,
  FileCode,
  Layers,
} from 'lucide-react';
import {
  subscribeToAuth,
  googleSignIn,
  logout,
  getWorkspaceSessionInfo,
  listGoogleDocs,
  getGoogleDocContent,
  createGoogleDoc,
  deleteGoogleDoc,
  GoogleDocItem,
} from '../lib/googleDocs';
import { ThemeAccent, ChatSession } from '../types';
import { ProgressBar } from './ProgressBar';
import { User } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../context/AuthContext';
import { useI18n } from '../i18n';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';

interface GoogleDocsManagerProps {
  themeAccent: ThemeAccent;
  onBack: () => void;
  sessions?: ChatSession[];
  currentSessionId?: string;
}

type TabMode = 'list' | 'editor' | 'templates' | 'export';

interface DocTemplate {
  id: string;
  name: string;
  nameEn: string;
  category: string;
  icon: React.ElementType;
  description: string;
  defaultTitle: string;
  defaultContent: string;
}

const LOCAL_STORAGE_DRAFT_KEY = 'tattva_gdocs_draft';

export const GoogleDocsManager: React.FC<GoogleDocsManagerProps> = ({
  themeAccent,
  onBack,
  sessions = [],
  currentSessionId,
}) => {
  const { t, uiLanguage } = useI18n();
  const isDevanagariUi = /^(hi|mr|ne|mai|doi|kok|sa|brx)\b/i.test(uiLanguage);
  const brandInfo = resolveActiveBrandIdentity();
  const activeBrand = isDevanagariUi ? brandInfo.fullName : brandInfo.englishName;
  const dateLocale = uiLanguage === 'hi-Latn' ? 'en-IN' : uiLanguage || 'en-IN';

  const TEMPLATES: DocTemplate[] = React.useMemo(
    () => [
      {
        id: 'meeting-notes',
        name: t('ws.docs.tplMeetingName'),
        nameEn: t('ws.docs.tplMeetingCategory'),
        category: t('ws.docs.tplMeetingCategory'),
        icon: Calendar,
        description: t('ws.docs.tplMeetingDesc'),
        defaultTitle: t('ws.docs.tplMeetingTitle'),
        defaultContent: [
          `# ${t('ws.docs.tplMeetingH1')}`,
          `**${t('ws.docs.tplDateLabel')}:** ${new Date().toLocaleDateString(dateLocale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`,
          `**${t('ws.docs.tplTimeLabel')}:** 10:00 AM - 11:00 AM IST`,
          `**${t('ws.docs.tplLocationLabel')}:** ${t('ws.docs.tplMeetingLocVal')}`,
          '',
          '---',
          '',
          `### ${t('ws.docs.tplMeetingAttendees')}`,
          `- [ ] ${t('ws.docs.tplMeetingAtt1')}`,
          `- [ ] ${t('ws.docs.tplMeetingAtt2')}`,
          `- [ ] ${t('ws.docs.tplMeetingAtt3')}`,
          `- [ ] ${t('ws.docs.tplMeetingAtt4')}`,
          '',
          '---',
          '',
          `### ${t('ws.docs.tplMeetingAgenda')}`,
          `1. ${t('ws.docs.tplMeetingAg1')}`,
          `2. ${t('ws.docs.tplMeetingAg2')}`,
          `3. ${t('ws.docs.tplMeetingAg3')}`,
          '',
          '---',
          '',
          `### ${t('ws.docs.tplMeetingDiscussion')}`,
          `- ${t('ws.docs.tplMeetingDisc1')}`,
          `- ${t('ws.docs.tplMeetingDisc2')}`,
          `- ${t('ws.docs.tplMeetingDisc3')}`,
          '',
          '---',
          '',
          `### ${t('ws.docs.tplMeetingNextSteps')}`,
          `- ${t('ws.docs.tplMeetingNext1')}`,
        ].join('\n'),
      },
      {
        id: 'project-plan',
        name: t('ws.docs.tplProjectName'),
        nameEn: t('ws.docs.tplProjectCategory'),
        category: t('ws.docs.tplProjectCategory'),
        icon: Briefcase,
        description: t('ws.docs.tplProjectDesc'),
        defaultTitle: t('ws.docs.tplProjectTitle'),
        defaultContent: [
          `# ${t('ws.docs.tplProjectH1')}`,
          `**${t('ws.docs.tplProjectNameLabel')}:** ${activeBrand}`,
          `**${t('ws.docs.tplProjectSponsorLabel')}:** ${t('ws.docs.tplProjectSponsorVal')}`,
          `**${t('ws.docs.tplProjectTargetLabel')}:** Q4 2026`,
          '',
          '---',
          '',
          `### 1. ${t('ws.docs.tplProjectSec1')}`,
          `- ${t('ws.docs.tplProjectSec1B1')}`,
          `- ${t('ws.docs.tplProjectSec1B2')}`,
          '',
          `### 2. ${t('ws.docs.tplProjectSec2')}`,
          '- **Frontend:** React 19 + TypeScript + Tailwind CSS (Vite)',
          '- **Backend:** Node.js Express + Server-Sent Events (SSE)',
          '- **Database:** Chroma Vector DB + IndexedDB',
          '- **Auth:** Firebase Auth + Zero-Trust RBAC',
          '',
          `### 3. ${t('ws.docs.tplProjectSec3')}`,
          `- ${t('ws.docs.tplProjectSec3B1')}`,
          `- ${t('ws.docs.tplProjectSec3B2')}`,
          `- ${t('ws.docs.tplProjectSec3B3')}`,
          '',
          `### 4. ${t('ws.docs.tplProjectSec4')}`,
          `- ${t('ws.docs.tplProjectSec4B1')}`,
          `- ${t('ws.docs.tplProjectSec4B2')}`,
        ].join('\n'),
      },
      {
        id: 'professional-resume',
        name: t('ws.docs.tplResumeName'),
        nameEn: t('ws.docs.tplResumeCategory'),
        category: t('ws.docs.tplResumeCategory'),
        icon: FileSpreadsheet,
        description: t('ws.docs.tplResumeDesc'),
        defaultTitle: t('ws.docs.tplResumeTitle'),
        defaultContent: [
          `# ${t('ws.docs.tplResumeNameVal')}`,
          `**${t('ws.docs.tplResumeRole')}**`,
          `Email: engineer@example.com | Phone: +91 98765 43210`,
          `${t('ws.docs.tplResumeLoc')} | LinkedIn: linkedin.com/in/example | GitHub: github.com/example`,
          '',
          '---',
          '',
          `### ${t('ws.docs.tplResumeSummaryHeading')}`,
          t('ws.docs.tplResumeSummaryBody'),
          '',
          `### ${t('ws.docs.tplResumeSkillsHeading')}`,
          `- **${t('ws.docs.tplResumeSkills1')}:** TypeScript, JavaScript, Python, Go, SQL`,
          `- **${t('ws.docs.tplResumeSkills2')}:** React, Node.js, Express, Tailwind CSS, Vite`,
          `- **${t('ws.docs.tplResumeSkills3')}:** Google Cloud Platform, Cloud Run, Firebase, Docker, CI/CD`,
          '',
          `### ${t('ws.docs.tplResumeExpHeading')}`,
          `#### **${t('ws.docs.tplResumeExp1Title')}** | Tech Innovators Inc. (2023 - Present)`,
          `- ${t('ws.docs.tplResumeExp1B1')}`,
          `- ${t('ws.docs.tplResumeExp1B2')}`,
          '',
          `### ${t('ws.docs.tplResumeEduHeading')}`,
          `**${t('ws.docs.tplResumeEduDeg')}**`,
          `${t('ws.docs.tplResumeEduInst')} | 2016 - 2020`,
        ].join('\n'),
      },
      {
        id: 'research-brief',
        name: t('ws.docs.tplResearchName'),
        nameEn: t('ws.docs.tplResearchCategory'),
        category: t('ws.docs.tplResearchCategory'),
        icon: BookOpen,
        description: t('ws.docs.tplResearchDesc'),
        defaultTitle: t('ws.docs.tplResearchTitle'),
        defaultContent: [
          `# ${t('ws.docs.tplResearchH1')}`,
          `**${t('ws.docs.tplResearchTopicLabel')}:** ${t('ws.docs.tplResearchTopicVal')}`,
          `**${t('ws.docs.tplResearchAuthorLabel')}:** ${activeBrand} Research`,
          `**${t('ws.docs.tplDateLabel')}:** ${new Date().toLocaleDateString(dateLocale)}`,
          '',
          '---',
          '',
          `### 1. ${t('ws.docs.tplResearchSec1')}`,
          t('ws.docs.tplResearchSec1Body'),
          '',
          `### 2. ${t('ws.docs.tplResearchSec2')}`,
          `- ${t('ws.docs.tplResearchSec2B1')}`,
          `- ${t('ws.docs.tplResearchSec2B2')}`,
          '',
          `### 3. ${t('ws.docs.tplResearchSec3')}`,
          `- ${t('ws.docs.tplResearchSec3B1')}`,
          `- ${t('ws.docs.tplResearchSec3B2')}`,
          '',
          `### 4. ${t('ws.docs.tplResearchSec4')}`,
          `- ${t('ws.docs.tplResearchSec4B1')}`,
          `- ${t('ws.docs.tplResearchSec4B2')}`,
        ].join('\n'),
      },
    ],
    [activeBrand, dateLocale, t]
  );

  const [activeTab, setActiveTab] = useState<TabMode>('list');
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [docs, setDocs] = useState<GoogleDocItem[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // New Doc Form
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createdDocLink, setCreatedDocLink] = useState<{ id: string; link: string; title: string } | null>(null);

  // Auto-Save Draft State
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [isDraftRestored, setIsDraftRestored] = useState(false);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Doc Viewer Modal
  const [viewingDoc, setViewingDoc] = useState<{ id: string; title: string; content: string } | null>(null);
  const [isLoadingContent, setIsLoadingContent] = useState(false);

  // Destructive Confirmation Modal
  const [docToDelete, setDocToDelete] = useState<GoogleDocItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Export Chat Session state
  const [selectedSessionToExport, setSelectedSessionToExport] = useState<string>(
    currentSessionId || (sessions[0]?.id ?? '')
  );
  const [isExporting, setIsExporting] = useState(false);

  // ============================================================================
  // 1. INITIALIZE AUTH & LOAD INITIAL DOCS
  // ============================================================================
  const fetchDocsRef = useRef<(token?: string) => Promise<void> | void>(() => {});

  useEffect(() => {
    const unsubscribe = subscribeToAuth((token, user) => {
      setCurrentUser(user);
      if (token) {
        setAccessToken(token);
        fetchDocsRef.current(token);
      } else {
        setAccessToken(null);
        setDocs([]);
      }
    });
    return () => unsubscribe();
  }, []);

  // ============================================================================
  // 2. RESTORE DRAFT ON MOUNT (LOCALSTORAGE FIRST, THEN FIRESTORE)
  // ============================================================================
  useEffect(() => {
    const restoreDraft = async () => {
      try {
        let restoredTitle = '';
        let restoredContent = '';
        let restoredDate: string | null = null;

        // Try local storage first
        const localSaved = localStorage.getItem(LOCAL_STORAGE_DRAFT_KEY);
        if (localSaved) {
          const parsed = JSON.parse(localSaved);
          if (parsed && (parsed.title || parsed.content)) {
            restoredTitle = parsed.title || '';
            restoredContent = parsed.content || '';
            restoredDate = parsed.updatedAt || null;
          }
        }

        // Try Firestore if signed in and nothing in local storage
        if ((!restoredTitle && !restoredContent) && currentUser) {
          const draftPath = `users/${currentUser.uid}/drafts/active_draft`;
          const draftDocRef = doc(db, 'users', currentUser.uid, 'drafts', 'active_draft');
          try {
            const snap = await getDoc(draftDocRef);
            if (snap.exists()) {
              const data = snap.data();
              restoredTitle = data.title || '';
              restoredContent = data.content || '';
              restoredDate = data.updatedAt || null;
            }
          } catch (fsErr: unknown) {
            const msg = fsErr instanceof Error ? fsErr.message : String(fsErr);
            if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
              handleFirestoreError(fsErr, OperationType.GET, draftPath);
            }
            console.warn('Draft Firestore read notice:', msg);
          }
        }

        if (restoredTitle || restoredContent) {
          setNewTitle(restoredTitle);
          setNewContent(restoredContent);
          if (restoredDate) {
            setLastSavedTime(new Date(restoredDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
          }
          setIsDraftRestored(true);
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.message.includes('"operationType"')) {
          setErrorMessage(t('ws.docs.errLoadDraftPerm'));
        } else {
          console.warn('Draft restoration notice:', err);
        }
      }
    };

    restoreDraft();
  }, [currentUser, t]);

  // ============================================================================
  // 3. DEBOUNCED AUTO-SAVE TO LOCALSTORAGE & FIRESTORE
  // ============================================================================
  const executeAutoSave = useCallback(
    async (titleToSave: string, contentToSave: string) => {
      if (!titleToSave.trim() && !contentToSave.trim()) {
        setAutoSaveStatus('idle');
        return;
      }

      setAutoSaveStatus('saving');
      const nowIso = new Date().toISOString();
      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

      try {
        // 1. Save to LocalStorage instantly
        localStorage.setItem(
          LOCAL_STORAGE_DRAFT_KEY,
          JSON.stringify({
            title: titleToSave,
            content: contentToSave,
            updatedAt: nowIso,
          })
        );

        // 2. If user is authenticated in Firebase, persist to Firestore with zero-trust rules
        if (currentUser?.uid) {
          const draftPath = `users/${currentUser.uid}/drafts/active_draft`;
          const draftRef = doc(db, 'users', currentUser.uid, 'drafts', 'active_draft');
          try {
            await setDoc(
              draftRef,
              {
                userId: currentUser.uid,
                title: titleToSave.slice(0, 500),
                content: contentToSave.slice(0, 500000),
                updatedAt: nowIso,
              },
              { merge: true }
            );
          } catch (fsErr: unknown) {
            const msg = fsErr instanceof Error ? fsErr.message : String(fsErr);
            if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
              handleFirestoreError(fsErr, OperationType.WRITE, draftPath);
            }
            throw fsErr;
          }
        }

        setAutoSaveStatus('saved');
        setLastSavedTime(timeStr);
      } catch (err: unknown) {
        if (err instanceof Error && err.message.includes('"operationType"')) {
          setErrorMessage(t('ws.docs.errSaveDraftPerm'));
        } else {
          console.warn('Auto-save notice:', err);
        }
        setAutoSaveStatus('idle');
      }
    },
    [currentUser, t]
  );

  // Trigger debounce on title or content changes (1000ms delay)
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    if (!newTitle.trim() && !newContent.trim()) {
      return;
    }

    setAutoSaveStatus('saving');
    debounceTimerRef.current = setTimeout(() => {
      executeAutoSave(newTitle, newContent);
    }, 1000);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [newTitle, newContent, executeAutoSave]);

  const handleClearDraft = () => {
    setNewTitle('');
    setNewContent('');
    localStorage.removeItem(LOCAL_STORAGE_DRAFT_KEY);
    setAutoSaveStatus('idle');
    setLastSavedTime(null);
    setIsDraftRestored(false);
    if (currentUser?.uid) {
      const draftPath = `users/${currentUser.uid}/drafts/active_draft`;
      const draftRef = doc(db, 'users', currentUser.uid, 'drafts', 'active_draft');
      setDoc(
        draftRef,
        {
          userId: currentUser.uid,
          title: '',
          content: '',
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      ).catch((fsErr: unknown) => {
        const msg = fsErr instanceof Error ? fsErr.message : String(fsErr);
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
          try {
            handleFirestoreError(fsErr, OperationType.WRITE, draftPath);
          } catch (wrappedErr) {
            console.error('Clear draft security error:', wrappedErr);
          }
        }
      });
    }
  };

  const handleSelectTemplate = (template: DocTemplate) => {
    setNewTitle(template.defaultTitle);
    setNewContent(template.defaultContent);
    setActiveTab('editor');
    executeAutoSave(template.defaultTitle, template.defaultContent);
  };

  const fetchDocs = async (token?: string) => {
    const tokenToUse = token || accessToken;
    if (!tokenToUse) return;
    setLoadingDocs(true);
    setErrorMessage(null);
    try {
      const items = await listGoogleDocs(tokenToUse);
      setDocs(items);
    } catch (err: unknown) {
      console.error('Error fetching docs:', err);
      setErrorMessage(err instanceof Error ? err.message : t('ws.docs.errLoadDocs'));
    } finally {
      setLoadingDocs(false);
    }
  };
  fetchDocsRef.current = fetchDocs;

  const handleSignIn = async () => {
    setIsLoggingIn(true);
    setErrorMessage(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setCurrentUser(result.user);
        setAccessToken(result.accessToken);
        await fetchDocs(result.accessToken);
      }
    } catch (err: unknown) {
      console.error('Google Docs Sign-in failed:', err);
      setErrorMessage(err instanceof Error ? err.message : t('ws.docs.errConnectGoogle'));
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    setCurrentUser(null);
    setAccessToken(null);
    setDocs([]);
  };

  const handleCreateDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !newTitle.trim()) return;

    setIsCreating(true);
    setErrorMessage(null);
    try {
      const result = await createGoogleDoc(accessToken, newTitle.trim(), newContent);
      setCreatedDocLink({
        id: result.documentId,
        link: result.webViewLink || `https://docs.google.com/document/d/${result.documentId}/edit`,
        title: result.title,
      });

      // Clear draft once created in Google Docs
      handleClearDraft();
      await fetchDocs();
      setActiveTab('list');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : t('ws.docs.errCreateDoc'));
    } finally {
      setIsCreating(false);
    }
  };

  const handleViewDoc = async (docItem: GoogleDocItem) => {
    if (!accessToken) return;
    setIsLoadingContent(true);
    setErrorMessage(null);
    try {
      const data = await getGoogleDocContent(accessToken, docItem.id);
      setViewingDoc({
        id: data.documentId,
        title: data.title,
        content: data.bodyText,
      });
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : t('ws.docs.errReadDoc'));
    } finally {
      setIsLoadingContent(false);
    }
  };

  const confirmDelete = async () => {
    if (!docToDelete || !accessToken) return;
    setIsDeleting(true);
    try {
      await deleteGoogleDoc(accessToken, docToDelete.id);
      setDocs((prev) => prev.filter((d) => d.id !== docToDelete.id));
      if (viewingDoc?.id === docToDelete.id) {
        setViewingDoc(null);
      }
      setDocToDelete(null);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : t('ws.docs.errDeleteDoc'));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportSession = async () => {
    if (!accessToken) return;
    const session = sessions.find((s) => s.id === selectedSessionToExport);
    if (!session || !session.messages.length) {
      setErrorMessage(t('ws.docs.errNoChatToExport'));
      return;
    }

    setIsExporting(true);
    setErrorMessage(null);
    try {
      const sessionTitle = session.title || t('ws.docs.defaultChatTitle');
      const title = t('ws.docs.exportDocTitle', {
        brand: activeBrand,
        title: sessionTitle,
        date: new Date().toLocaleDateString(dateLocale),
      });
      const formattedLines: string[] = [
        '==================================================',
        `${activeBrand} — ${t('ws.docs.exportTranscriptHeading')}`,
        `${t('ws.docs.exportTitleLabel')}: ${sessionTitle}`,
        `${t('ws.docs.tplDateLabel')}: ${new Date(session.updatedAt || session.createdAt).toLocaleString(dateLocale)}`,
        '==================================================\n',
      ];

      session.messages.forEach((m, idx) => {
        const sender = m.role === 'user' ? t('ws.docs.exportSenderUser') : activeBrand;
        formattedLines.push(`[${m.timestamp || `#${idx + 1}`}] ${sender}:`);
        formattedLines.push(m.content);
        if (m.modelName) {
          formattedLines.push(`(Model: ${m.modelName})`);
        }
        formattedLines.push('\n----------------------------------------\n');
      });

      const result = await createGoogleDoc(accessToken, title, formattedLines.join('\n'));
      setCreatedDocLink({
        id: result.documentId,
        link: result.webViewLink || `https://docs.google.com/document/d/${result.documentId}/edit`,
        title: result.title,
      });
      await fetchDocs();
      setActiveTab('list');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : t('ws.docs.errExportDoc'));
    } finally {
      setIsExporting(false);
    }
  };

  const accentStyles = {
    violet: {
      btn: 'bg-violet-600 hover:bg-violet-500 text-white shadow-violet-600/30',
      activeTab: 'bg-violet-600 text-white border-violet-500',
      badge: 'bg-violet-950/80 border-violet-500/40 text-violet-300',
      text: 'text-violet-400',
      border: 'border-violet-500/40',
      iconBadge: 'bg-violet-950/70 border-violet-500/30 text-violet-400',
    },
    amber: {
      btn: 'bg-orange-600 hover:bg-orange-500 text-white shadow-orange-600/30',
      activeTab: 'bg-orange-600 text-white border-orange-500',
      badge: 'bg-orange-950/80 border-orange-500/40 text-orange-300',
      text: 'text-orange-400',
      border: 'border-orange-500/40',
      iconBadge: 'bg-orange-950/70 border-orange-500/30 text-orange-400',
    },
    cyan: {
      btn: 'bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold shadow-cyan-600/30',
      activeTab: 'bg-cyan-500 text-slate-950 font-bold border-cyan-400',
      badge: 'bg-cyan-950/80 border-cyan-500/40 text-cyan-300',
      text: 'text-cyan-400',
      border: 'border-cyan-500/40',
      iconBadge: 'bg-cyan-950/70 border-cyan-500/30 text-cyan-400',
    },
    emerald: {
      btn: 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/30',
      activeTab: 'bg-emerald-600 text-white border-emerald-500',
      badge: 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300',
      text: 'text-emerald-400',
      border: 'border-emerald-500/40',
      iconBadge: 'bg-emerald-950/70 border-emerald-500/30 text-emerald-400',
    },
  }[themeAccent];

  const isSyncing = loadingDocs || isLoggingIn || isCreating || isLoadingContent || isDeleting || isExporting;

  return (
    <div className="flex flex-col h-screen w-full bg-[#08090C] text-slate-100 overflow-hidden font-sans">
      <ProgressBar isLoading={isSyncing} label={t('ws.docs.syncingLabel')} />
      {/* Top Header */}
      <header className="h-14 px-4 bg-[#111318] border-b border-[#262935] flex items-center justify-between flex-shrink-0 z-20">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('ws.common.back')}
            className="p-2 rounded-xl bg-[#151821] border border-[#262935] text-slate-400 hover:text-white hover:border-slate-500 transition-colors cursor-pointer"
            title={t('ws.common.back')}
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-blue-950/80 border border-blue-500/40 text-blue-400">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                <span>{t('ws.docs.title')}</span>
                <span className={`text-[10px] px-2 py-0.2 rounded-full border ${accentStyles.badge}`}>
                  {t('ws.docs.apiBadge')}
                </span>
              </h2>
              <p className="text-[10px] text-slate-400">{t('ws.docs.subtitle')}</p>
            </div>
          </div>
        </div>

        {accessToken && (
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline text-xs text-slate-300 font-medium">
              {currentUser?.email || currentUser?.displayName || getWorkspaceSessionInfo()?.email || 'Google Workspace'}
            </span>
            <button
              onClick={handleSignOut}
              className="px-2.5 py-1.5 rounded-xl bg-[#151821] border border-[#262935] hover:border-rose-500/40 text-slate-300 hover:text-rose-400 text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
              title={t('ws.common.disconnect')}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('ws.common.disconnect')}</span>
            </button>
          </div>
        )}
      </header>

      {/* Tabs Navigation Bar */}
      {accessToken && (
        <div className="px-4 py-2 bg-[#0c0e14] border-b border-[#262935] flex items-center justify-between gap-2 overflow-x-auto custom-scrollbar flex-shrink-0">
          <div className="flex items-center gap-1.5 text-xs whitespace-nowrap">
            <button
              onClick={() => setActiveTab('list')}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'list'
                  ? accentStyles.activeTab
                  : 'bg-[#151821] border-[#262935] text-slate-300 hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{t('ws.docs.tabList', { count: docs.length })}</span>
            </button>

            <button
              onClick={() => setActiveTab('editor')}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'editor'
                  ? accentStyles.activeTab
                  : 'bg-[#151821] border-[#262935] text-slate-300 hover:text-white'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('ws.docs.tabEditor')}</span>
              {autoSaveStatus === 'saved' && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 ml-1" title={t('ws.docs.draftSaved')} />
              )}
            </button>

            <button
              onClick={() => setActiveTab('templates')}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'templates'
                  ? accentStyles.activeTab
                  : 'bg-[#151821] border-[#262935] text-slate-300 hover:text-white'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" />
              <span>{t('ws.docs.tabTemplates')}</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-blue-950 text-blue-300 border border-blue-500/30">
                {TEMPLATES.length}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('export')}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition-all cursor-pointer ${
                activeTab === 'export'
                  ? accentStyles.activeTab
                  : 'bg-[#151821] border-[#262935] text-slate-300 hover:text-white'
              }`}
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>{t('ws.docs.tabExport')}</span>
            </button>
          </div>

          {/* Auto-Save Status Badge in Tabs Bar */}
          <div className="hidden sm:flex items-center gap-2 text-[11px] text-slate-400 whitespace-nowrap pl-2">
            {autoSaveStatus === 'saving' && (
              <span className="flex items-center gap-1.5 text-amber-400 animate-pulse font-mono">
                <RefreshCw className="w-3 h-3 animate-spin" />
                <span>{t('ws.docs.saving')}</span>
              </span>
            )}
            {autoSaveStatus === 'saved' && (
              <span className="flex items-center gap-1.5 text-emerald-400 font-mono">
                <Check className="w-3 h-3" />
                <span>{t('ws.docs.draftSaved')}{lastSavedTime ? ` (${lastSavedTime})` : ''}</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Main Scrollable Content Area */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-6xl mx-auto w-full space-y-6 custom-scrollbar">
        {errorMessage && (
          <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-300 text-xs flex items-center justify-between animate-fadeIn">
            <span>{errorMessage}</span>
            <button onClick={() => setErrorMessage(null)} className="p-1 hover:text-white cursor-pointer" aria-label={t('common.close')}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Auth State: If Workspace is not connected, show unified Connect Google Workspace banner */}
        {!accessToken ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center max-w-md mx-auto space-y-6 bg-[#111318] border border-[#262935] rounded-2xl p-8 shadow-xl">
            <div className={`w-16 h-16 rounded-2xl border flex items-center justify-center shadow-lg ${accentStyles.iconBadge}`}>
              <FileText className="w-8 h-8" />
            </div>
            <div className="space-y-2">
              <h3 className="text-lg font-bold text-white">{t('ws.common.connectTitle')}</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                {t('ws.docs.connectDesc')}
              </p>
            </div>

            <button
              onClick={handleSignIn}
              disabled={isLoggingIn}
              className={`w-full flex items-center justify-center gap-3 bg-[#161923] hover:bg-[#1e2230] text-slate-100 border ${accentStyles.border} font-semibold px-5 py-3 rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-60 cursor-pointer`}
            >
              <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 48 48">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span className="text-sm font-medium">
                {isLoggingIn ? t('ws.docs.connectingWorkspace') : t('ws.common.connectBtn')}
              </span>
            </button>

            <p className="text-[10px] text-slate-500">
              {t('ws.docs.sessionNotice')}
            </p>
          </div>
        ) : (
          <>
            {/* Success notification if doc created */}
            {createdDocLink && (
              <div className="p-3.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs flex items-center justify-between animate-fadeIn">
                <div className="flex items-center gap-2">
                  <FileCheck className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                  <span>
                    {t('ws.docs.createdSuccess', { title: createdDocLink.title })}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={createdDocLink.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium flex items-center gap-1 text-[11px]"
                  >
                    <span>{t('ws.docs.openInDocs')}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <button onClick={() => setCreatedDocLink(null)} className="p-1 hover:text-white cursor-pointer" aria-label={t('common.close')}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* TAB 1: TEMPLATE LIBRARY */}
            {activeTab === 'templates' && (
              <div className="space-y-4 animate-fadeIn">
                <div className="flex items-center justify-between pb-2 border-b border-[#262935]">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Bookmark className={`w-4 h-4 ${accentStyles.text}`} />
                      <span>{t('ws.docs.tabTemplates')}</span>
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {t('ws.docs.templatesSubtitle')}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {TEMPLATES.map((tmpl) => {
                    const IconComponent = tmpl.icon;
                    return (
                      <div
                        key={tmpl.id}
                        className="bg-[#111318] border border-[#262935] hover:border-slate-500 rounded-2xl p-5 shadow-lg flex flex-col justify-between gap-4 transition-all group"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <div className="p-2 rounded-xl bg-blue-950/70 border border-blue-500/30 text-blue-400 flex-shrink-0">
                                <IconComponent className="w-5 h-5" />
                              </div>
                              <div>
                                <h4 className="text-sm font-bold text-white group-hover:text-blue-300 transition-colors">
                                  {tmpl.name}
                                </h4>
                                <span className="text-[10px] font-mono text-slate-500">{tmpl.nameEn}</span>
                              </div>
                            </div>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#161a24] text-slate-300 border border-[#2a3040] font-mono">
                              {tmpl.category}
                            </span>
                          </div>

                          <p className="text-xs text-slate-300 leading-relaxed">
                            {tmpl.description}
                          </p>

                          <div className="p-2.5 rounded-xl bg-[#08090C] border border-[#202430] text-[11px] text-slate-400 font-mono line-clamp-3">
                            {tmpl.defaultContent.slice(0, 150)}...
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleSelectTemplate(tmpl)}
                          className={`w-full py-2 px-3 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer shadow-md`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{t('ws.docs.useTemplateBtn')}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 2: NEW DOC (EDITOR WITH DEBOUNCED AUTO-SAVE) */}
            {activeTab === 'editor' && (
              <div className="bg-[#111318] border border-[#262935] rounded-2xl p-5 sm:p-6 shadow-xl space-y-4 animate-fadeIn max-w-4xl mx-auto">
                <div className="flex items-center justify-between pb-3 border-b border-[#262935]">
                  <div className="flex items-center gap-2">
                    <Plus className={`w-4 h-4 ${accentStyles.text}`} />
                    <h3 className="text-sm font-bold text-white">{t('ws.docs.newDocHeading')}</h3>
                  </div>

                  {/* Auto-Save & Reset Status */}
                  <div className="flex items-center gap-3 text-xs">
                    {autoSaveStatus === 'saving' && (
                      <span className="text-amber-400 text-[11px] flex items-center gap-1 font-mono">
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        <span>{t('ws.docs.autoSaving')}</span>
                      </span>
                    )}
                    {autoSaveStatus === 'saved' && (
                      <span className="text-emerald-400 text-[11px] flex items-center gap-1 font-mono">
                        <Check className="w-3 h-3" />
                        <span>{t('ws.docs.savedLabel')}{lastSavedTime ? ` (${lastSavedTime})` : ''}</span>
                      </span>
                    )}
                    {(newTitle || newContent) && (
                      <button
                        type="button"
                        onClick={handleClearDraft}
                        className="text-[11px] text-slate-400 hover:text-rose-400 flex items-center gap-1 transition-colors cursor-pointer"
                        title={t('ws.docs.clearDraft')}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t('ws.docs.clearDraft')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {isDraftRestored && (
                  <div className="p-2.5 rounded-xl bg-blue-950/40 border border-blue-500/30 text-blue-200 text-xs flex items-center justify-between">
                    <span>{t('ws.docs.draftRestoredNotice')}</span>
                    <button onClick={() => setIsDraftRestored(false)} className="p-1 hover:text-white cursor-pointer" aria-label={t('common.close')}>
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}

                <form onSubmit={handleCreateDoc} className="space-y-4">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1.5 font-medium">
                      {t('ws.docs.docTitleLabel')} <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder={t('ws.docs.docTitlePlaceholder', { brand: activeBrand })}
                      className="w-full bg-[#08090C] border border-[#262935] focus:border-blue-500 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none"
                      required
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs text-slate-300 font-medium">
                        {t('ws.docs.docContentLabel')}
                      </label>
                      <button
                        type="button"
                        onClick={() => setActiveTab('templates')}
                        className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1 cursor-pointer"
                      >
                        <Bookmark className="w-3 h-3" />
                        <span>{t('ws.docs.chooseTemplateBtn')}</span>
                      </button>
                    </div>
                    <textarea
                      value={newContent}
                      onChange={(e) => setNewContent(e.target.value)}
                      rows={12}
                      placeholder={t('ws.docs.docContentPlaceholder')}
                      className="w-full bg-[#08090C] border border-[#262935] focus:border-blue-500 rounded-xl p-3.5 text-xs text-white placeholder-slate-500 focus:outline-none resize-y font-mono leading-relaxed custom-scrollbar"
                    />
                  </div>

                  <div className="flex items-center gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={isCreating || !newTitle.trim()}
                      className={`flex-1 py-3 px-4 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center justify-center gap-2 shadow-lg transition-all active:scale-95 disabled:opacity-50 cursor-pointer`}
                    >
                      <Plus className="w-4 h-4" />
                      <span>{isCreating ? t('ws.docs.creatingDoc') : t('ws.docs.createDocBtn')}</span>
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* TAB 3: EXPORT CHAT */}
            {activeTab === 'export' && (
              <div className="bg-[#111318] border border-[#262935] rounded-2xl p-5 sm:p-6 shadow-xl space-y-4 animate-fadeIn max-w-2xl mx-auto">
                <div className="flex items-center justify-between pb-3 border-b border-[#262935]">
                  <div className="flex items-center gap-2">
                    <Share2 className={`w-4 h-4 ${accentStyles.text}`} />
                    <h3 className="text-sm font-bold text-white">{t('ws.docs.exportHeading')}</h3>
                  </div>
                  <span className="text-[10px] text-slate-500 font-mono">{t('ws.docs.instantExportBadge')}</span>
                </div>

                <div className="space-y-4 text-xs">
                  <p className="text-slate-300 text-xs leading-relaxed">
                    {t('ws.docs.exportDesc')}
                  </p>

                  <div>
                    <label className="block text-xs text-slate-300 mb-1.5 font-medium">
                      {t('ws.docs.selectChatLabel')}
                    </label>
                    <select
                      value={selectedSessionToExport}
                      onChange={(e) => setSelectedSessionToExport(e.target.value)}
                      className="w-full bg-[#08090C] border border-[#262935] focus:border-blue-500 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none"
                    >
                      {sessions.length === 0 ? (
                        <option value="">{t('ws.docs.noSessionsOption')}</option>
                      ) : (
                        sessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.title || t('ws.docs.defaultChatTitle')} ({t('ws.docs.messagesCount', { count: s.messages?.length || 0 })})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={handleExportSession}
                      disabled={isExporting || !sessions.length}
                      className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                    >
                      <FileText className="w-4 h-4" />
                      <span>{isExporting ? t('ws.docs.exporting') : t('ws.docs.exportBtn')}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: LIST OF GOOGLE DOCS (DEFAULT) */}
            {activeTab === 'list' && (
              <div className="bg-[#111318] border border-[#262935] rounded-2xl p-4 sm:p-5 shadow-lg space-y-4 animate-fadeIn">
                <div className="flex items-center justify-between pb-3 border-b border-[#262935]">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-blue-400" />
                    <h3 className="text-xs sm:text-sm font-bold text-white">{t('ws.docs.recentDocsHeading')}</h3>
                    <span className="text-[10px] text-slate-500 font-mono">({t('ws.docs.docsCount', { count: docs.length })})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setActiveTab('editor')}
                      className={`px-3 py-1.5 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center gap-1.5 cursor-pointer`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t('ws.docs.newDocBtn')}</span>
                    </button>
                    <button
                      onClick={() => fetchDocs()}
                      disabled={loadingDocs}
                      className="p-1.5 rounded-lg bg-[#151821] border border-[#262935] hover:border-slate-500 text-slate-400 hover:text-white transition-colors cursor-pointer"
                      title={t('ws.common.refresh')}
                      aria-label={t('ws.common.refresh')}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingDocs ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                {loadingDocs ? (
                  <div className="py-12 flex flex-col items-center justify-center text-slate-400 gap-2">
                    <div className="w-6 h-6 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
                    <span className="text-xs">{t('ws.docs.loadingDocs')}</span>
                  </div>
                ) : docs.length === 0 ? (
                  <div className="py-12 text-center text-slate-400 space-y-3">
                    <p className="text-xs italic">{t('ws.docs.emptyDocs')}</p>
                    <button
                      onClick={() => setActiveTab('templates')}
                      className="px-4 py-2 rounded-xl bg-[#151821] border border-blue-500/40 text-blue-300 hover:text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                      <span>{t('ws.docs.openTemplatesBtn')}</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {docs.map((docItem) => (
                      <div
                        key={docItem.id}
                        className="bg-[#08090C] border border-[#262935] hover:border-slate-600 rounded-xl p-3.5 flex flex-col justify-between gap-3 group transition-all shadow-sm"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="w-7 h-7 rounded-lg bg-blue-950/60 border border-blue-500/30 flex items-center justify-center text-blue-400 flex-shrink-0">
                                <FileText className="w-3.5 h-3.5" />
                              </div>
                              <span className="font-semibold text-xs text-white truncate" title={docItem.name}>
                                {docItem.name}
                              </span>
                            </div>
                          </div>

                          <div className="text-[10px] text-slate-500 flex items-center justify-between">
                            <span>
                              {t('ws.common.lastModified', {
                                date: new Date(docItem.modifiedTime).toLocaleDateString(dateLocale, { month: 'short', day: 'numeric' }),
                              })}
                            </span>
                            {docItem.owners?.[0] && (
                              <span className="truncate max-w-[100px]" title={docItem.owners[0].displayName}>
                                {docItem.owners[0].displayName}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div className="flex items-center justify-between pt-2 border-t border-[#1a1d26] text-xs">
                          <button
                            onClick={() => handleViewDoc(docItem)}
                            className="px-2 py-1 rounded bg-[#151821] hover:bg-slate-800 text-slate-300 hover:text-cyan-300 text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
                            title={t('ws.docs.previewTitle')}
                          >
                            <Eye className="w-3 h-3 text-cyan-400" />
                            <span>{t('ws.docs.viewBtn')}</span>
                          </button>

                          <div className="flex items-center gap-1.5">
                            {docItem.webViewLink && (
                              <a
                                href={docItem.webViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
                                title={t('ws.docs.openInDocs')}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}

                            <button
                              onClick={() => setDocToDelete(docItem)}
                              className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                              title={t('ws.common.delete')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* DOCUMENT PREVIEW MODAL */}
      {viewingDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-[#111318] border border-[#262935] rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-[#262935] flex items-center justify-between bg-[#151821]">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-blue-400 flex-shrink-0" />
                <h3 className="font-bold text-xs sm:text-sm text-white truncate">{viewingDoc.title}</h3>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`https://docs.google.com/document/d/${viewingDoc.id}/edit`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] flex items-center gap-1"
                >
                  <span>{t('ws.docs.editInDocs')}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
                <button
                  onClick={() => setViewingDoc(null)}
                  className="p-1 text-slate-400 hover:text-white rounded cursor-pointer"
                  aria-label={t('common.close')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto flex-1 font-mono text-xs text-slate-300 leading-relaxed whitespace-pre-wrap bg-[#08090C] custom-scrollbar">
              {viewingDoc.content || t('ws.docs.emptyDocContent')}
            </div>
          </div>
        </div>
      )}

      {/* MANDATORY USER CONFIRMATION MODAL FOR DESTRUCTIVE ACTION (DELETE DOC) */}
      {docToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-fadeIn">
          <div className="bg-[#151821] border border-rose-500/40 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-950/80 border border-rose-500/40 flex items-center justify-center text-rose-400 flex-shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-bold text-sm text-white">{t('ws.docs.deleteTitle')}</h4>
                <p className="text-xs text-slate-400">{t('ws.docs.deleteSubtitle')}</p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#08090C] border border-[#262935] text-xs text-slate-300">
              {t('ws.docs.deleteConfirmText', { name: docToDelete.name })}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDocToDelete(null)}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl bg-[#1f232d] hover:bg-[#282d3a] text-slate-300 text-xs font-medium transition-colors cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-rose-600/30 transition-all cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? t('ws.common.deleting') : t('ws.common.confirmDelete')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
