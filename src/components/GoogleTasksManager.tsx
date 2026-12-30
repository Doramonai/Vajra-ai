/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  GoogleTaskList,
  GoogleTaskItem,
  getTaskLists,
  createTaskList,
  deleteTaskList,
  getTasks,
  createTask,
  updateTask,
  deleteTask,
} from '../lib/googleTasks';
import { googleSignIn, getAccessToken, subscribeToAuth } from '../lib/googleDocs';
import { ThemeAccent, ChatSession } from '../types';
import { ProgressBar } from './ProgressBar';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/types';
import {
  ArrowLeft,
  CheckSquare,
  Square,
  Plus,
  Trash2,
  Calendar,
  Sparkles,
  ListTodo,
  CheckCircle2,
  AlertCircle,
  Clock,
  FolderPlus,
  ExternalLink,
  RefreshCw,
  X,
  FileText,
  Bell,
  BellRing,
  Volume2,
  VolumeX,
  Flame,
  Check,
  Tag,
  Filter,
  Briefcase,
  User,
  GraduationCap,
  Wallet,
  Layers,
} from 'lucide-react';

export type TaskCategory = 'all' | 'urgent' | 'work' | 'personal' | 'study' | 'finance';

export interface TaskCategoryConfig {
  id: TaskCategory;
  label: string;
  hindiLabel: string;
  labelKey: TranslationKey;
  tag: string;
  badgeClass: string;
  pillActiveClass: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const TASK_CATEGORIES: TaskCategoryConfig[] = [
  {
    id: 'all',
    label: 'All',
    hindiLabel: 'All',
    labelKey: 'ws.tasks.catAll',
    tag: '#all',
    badgeClass: 'bg-slate-800/80 border-slate-700 text-slate-300',
    pillActiveClass: 'bg-slate-800 text-white border-slate-600 shadow-sm',
    icon: Layers,
  },
  {
    id: 'urgent',
    label: 'Urgent',
    hindiLabel: 'Urgent',
    labelKey: 'ws.tasks.catUrgent',
    tag: '#urgent',
    badgeClass: 'bg-rose-950/70 border-rose-500/40 text-rose-300',
    pillActiveClass: 'bg-rose-950/90 text-rose-200 border-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.3)]',
    icon: Flame,
  },
  {
    id: 'work',
    label: 'Work',
    hindiLabel: 'Work',
    labelKey: 'ws.tasks.catWork',
    tag: '#work',
    badgeClass: 'bg-blue-950/70 border-blue-500/40 text-blue-300',
    pillActiveClass: 'bg-blue-950/90 text-blue-200 border-blue-500 shadow-[0_0_10px_rgba(59,130,246,0.3)]',
    icon: Briefcase,
  },
  {
    id: 'personal',
    label: 'Personal',
    hindiLabel: 'Personal',
    labelKey: 'ws.tasks.catPersonal',
    tag: '#personal',
    badgeClass: 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300',
    pillActiveClass: 'bg-emerald-950/90 text-emerald-200 border-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.3)]',
    icon: User,
  },
  {
    id: 'study',
    label: 'Study',
    hindiLabel: 'Study',
    labelKey: 'ws.tasks.catStudy',
    tag: '#study',
    badgeClass: 'bg-purple-950/70 border-purple-500/40 text-purple-300',
    pillActiveClass: 'bg-purple-950/90 text-purple-200 border-purple-500 shadow-[0_0_10px_rgba(168,85,247,0.3)]',
    icon: GraduationCap,
  },
  {
    id: 'finance',
    label: 'Finance',
    hindiLabel: 'Finance',
    labelKey: 'ws.tasks.catFinance',
    tag: '#finance',
    badgeClass: 'bg-amber-950/70 border-amber-500/40 text-amber-300',
    pillActiveClass: 'bg-amber-950/90 text-amber-200 border-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.3)]',
    icon: Wallet,
  },
];

export const detectTaskCategory = (task: GoogleTaskItem): TaskCategory => {
  const text = `${task.title || ''} ${task.notes || ''}`.toLowerCase();
  if (
    text.includes('#urgent') ||
    text.includes('[urgent]') ||
    text.includes('urgent') ||
    text.includes('अति-आवश्यक') ||
    text.includes('तत्काल') ||
    text.includes('जरूरी')
  ) {
    return 'urgent';
  }
  if (
    text.includes('#personal') ||
    text.includes('[personal]') ||
    text.includes('व्यक्तिगत') ||
    text.includes('personal') ||
    text.includes('घर') ||
    text.includes('परिवार') ||
    text.includes('family') ||
    text.includes('health')
  ) {
    return 'personal';
  }
  if (
    text.includes('#study') ||
    text.includes('[study]') ||
    text.includes('अध्ययन') ||
    text.includes('पढ़ाई') ||
    text.includes('study') ||
    text.includes('exam') ||
    text.includes('course') ||
    text.includes('notes')
  ) {
    return 'study';
  }
  if (
    text.includes('#finance') ||
    text.includes('[finance]') ||
    text.includes('वित्त') ||
    text.includes('bill') ||
    text.includes('payment') ||
    text.includes('tax') ||
    text.includes('finance') ||
    text.includes('salary') ||
    text.includes('खर्च')
  ) {
    return 'finance';
  }
  if (
    text.includes('#work') ||
    text.includes('[work]') ||
    text.includes('काम') ||
    text.includes('ऑफिस') ||
    text.includes('कार्य') ||
    text.includes('office') ||
    text.includes('work') ||
    text.includes('मीटिंग') ||
    text.includes('project')
  ) {
    return 'work';
  }
  return 'work';
};


interface GoogleTasksManagerProps {
  themeAccent: ThemeAccent;
  onBack: () => void;
  sessions?: ChatSession[];
  currentSessionId?: string;
}

export const GoogleTasksManager: React.FC<GoogleTasksManagerProps> = ({
  themeAccent,
  onBack,
  sessions = [],
  currentSessionId,
}) => {
  const { t, uiLanguage } = useI18n();
  const dateLocale = uiLanguage === 'hi-Latn' ? 'en-IN' : uiLanguage || 'en-IN';
  const [taskLists, setTaskLists] = useState<GoogleTaskList[]>([]);
  const [activeListId, setActiveListId] = useState<string>('@default');
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [isLoadingLists, setIsLoadingLists] = useState(false);
  const [isLoadingTasks, setIsLoadingTasks] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);

  // New task form state
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskNotes, setNewTaskNotes] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newTaskCategory, setNewTaskCategory] = useState<TaskCategory>('work');
  const [isCreatingTask, setIsCreatingTask] = useState(false);

  // Category Filtering State
  const [selectedCategory, setSelectedCategory] = useState<TaskCategory>('all');

  // New list form state
  const [showNewListModal, setShowNewListModal] = useState(false);
  const [newListTitle, setNewListTitle] = useState('');
  const [isCreatingList, setIsCreatingList] = useState(false);

  // Delete confirmation modal (Mandatory Workspace Skill Requirement)
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<{
    type: 'task' | 'list';
    id: string;
    title: string;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // AI Task Extraction state
  const [isExtracting, setIsExtracting] = useState(false);
  const [aiExtractedTasks, setAiExtractedTasks] = useState<Array<{ title: string; notes?: string }>>([]);

  // Real-time Deadline Notifications State
  const [currentTime, setCurrentTime] = useState<Date>(new Date());
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('tatva_tasks_sound');
      return saved !== null ? JSON.parse(saved) : true;
    } catch {
      return true;
    }
  });
  const [showDeadlinesModal, setShowDeadlinesModal] = useState(false);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<Set<string>>(new Set());
  const notifiedIdsRef = React.useRef<Set<string>>(new Set());

  // Web Audio Chime Synthesizer
  const playDeadlineChime = React.useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      // Dual-tone high-tech alert
      osc.frequency.setValueAtTime(659.25, ctx.currentTime); // E5
      osc.frequency.setValueAtTime(880.0, ctx.currentTime + 0.12); // A5
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.38);
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch {
      // AudioContext unavailable or blocked
    }
  }, []);

  // Request native browser notification permission
  const requestNotificationPermission = async () => {
    if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
      try {
        await Notification.requestPermission();
      } catch {}
    }
  };

  // Clock ticker for real-time deadline monitoring (ticks every 20 seconds)
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 20000);
    return () => clearInterval(timer);
  }, []);

  // Calculate approaching & overdue task deadlines
  const deadlineAlerts = React.useMemo(() => {
    const alerts: Array<{
      task: GoogleTaskItem;
      urgency: 'overdue' | 'imminent' | 'today' | 'tomorrow';
      remainingText: string;
      diffMinutes: number;
    }> = [];

    tasks.forEach((task) => {
      if (task.status === 'completed' || !task.due) return;
      const dueTime = new Date(task.due).getTime();
      const nowTime = currentTime.getTime();
      const diffMs = dueTime - nowTime;
      const diffMins = Math.round(diffMs / 60000);

      if (diffMs < 0) {
        // Overdue!
        const overdueHours = Math.abs(Math.round(diffMs / 3600000));
        alerts.push({
          task,
          urgency: 'overdue',
          remainingText:
            overdueHours > 24
              ? t('ws.tasks.overdueDays', { count: Math.floor(overdueHours / 24) })
              : t('ws.tasks.overdueHours', { count: overdueHours || 1 }),
          diffMinutes: diffMins,
        });
      } else if (diffMs <= 3 * 3600000) {
        // Imminent (< 3 hours)
        const minsLeft = Math.max(1, Math.round(diffMs / 60000));
        alerts.push({
          task,
          urgency: 'imminent',
          remainingText:
            minsLeft < 60
              ? t('ws.tasks.leftMins', { count: minsLeft })
              : t('ws.tasks.leftHours', { count: (minsLeft / 60).toFixed(1) }),
          diffMinutes: diffMins,
        });
      } else if (diffMs <= 24 * 3600000) {
        // Due Today
        const hoursLeft = Math.round(diffMs / 3600000);
        alerts.push({
          task,
          urgency: 'today',
          remainingText: t('ws.tasks.dueTodayHours', { count: hoursLeft }),
          diffMinutes: diffMins,
        });
      } else if (diffMs <= 48 * 3600000) {
        // Due Tomorrow
        alerts.push({
          task,
          urgency: 'tomorrow',
          remainingText: t('ws.tasks.dueTomorrow'),
          diffMinutes: diffMins,
        });
      }
    });

    return alerts.sort((a, b) => a.diffMinutes - b.diffMinutes);
  }, [tasks, currentTime, t]);

  // Trigger audio & browser notification when high urgency deadline approaches
  useEffect(() => {
    const critical = deadlineAlerts.filter((a) => a.urgency === 'imminent' || a.urgency === 'overdue');
    critical.forEach((alert) => {
      if (!notifiedIdsRef.current.has(alert.task.id)) {
        notifiedIdsRef.current.add(alert.task.id);
        if (soundEnabled) {
          playDeadlineChime();
        }
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification(t('ws.tasks.notifTitle'), {
              body: t('ws.tasks.notifBody', { title: alert.task.title, remaining: alert.remainingText }),
              icon: '/icon.svg',
            });
          } catch {}
        }
      }
    });
  }, [deadlineAlerts, soundEnabled, playDeadlineChime, t]);

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try {
      localStorage.setItem('tatva_tasks_sound', JSON.stringify(next));
    } catch {}
  };

  const handlePostponeTask = async (task: GoogleTaskItem) => {
    const currentDue = task.due ? new Date(task.due) : new Date();
    const newDue = new Date(currentDue.getTime() + 24 * 3600000).toISOString();

    setTasks((prev) => prev.map((tk) => (tk.id === task.id ? { ...tk, due: newDue } : tk)));
    try {
      await updateTask(activeListId, task.id, { due: newDue });
    } catch (err: unknown) {
      setError(t('ws.tasks.errPostpone', { error: err instanceof Error ? err.message : String(err) }));
    }
  };

  const accentStyles = {
    violet: {
      btn: 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-violet-600/30',
      activeTab: 'bg-violet-600 text-white border-violet-500 shadow-md',
      text: 'text-violet-400',
      border: 'border-violet-500/40',
      checkbox: 'text-violet-500',
    },
    amber: {
      btn: 'bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white shadow-orange-600/30',
      activeTab: 'bg-orange-600 text-white border-orange-500 shadow-md',
      text: 'text-orange-400',
      border: 'border-orange-500/40',
      checkbox: 'text-orange-500',
    },
    cyan: {
      btn: 'bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-slate-950 font-bold shadow-cyan-600/30',
      activeTab: 'bg-cyan-500 text-slate-950 font-bold border-cyan-400 shadow-md',
      text: 'text-cyan-400',
      border: 'border-cyan-500/40',
      checkbox: 'text-cyan-500',
    },
    emerald: {
      btn: 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-emerald-600/30',
      activeTab: 'bg-emerald-600 text-white border-emerald-500 shadow-md',
      text: 'text-emerald-400',
      border: 'border-emerald-500/40',
      checkbox: 'text-emerald-500',
    },
  }[themeAccent];

  const loadTaskListsRef = useRef<() => Promise<void> | void>(() => {});

  // Subscribe to global auth state on mount and across tab/feature switches
  useEffect(() => {
    const unsubscribe = subscribeToAuth((token) => {
      const hasToken = Boolean(token);
      setIsAuthenticated(hasToken);
      if (hasToken) {
        loadTaskListsRef.current();
      } else {
        setTaskLists([]);
        setTasks([]);
      }
    });
    return () => unsubscribe();
  }, []);

  const handleGoogleLogin = async () => {
    setError(null);
    try {
      const res = await googleSignIn();
      if (res?.accessToken) {
        setIsAuthenticated(true);
        loadTaskLists();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('ws.common.errSignIn'));
    }
  };

  const loadTaskLists = async () => {
    setIsLoadingLists(true);
    setError(null);
    try {
      const lists = await getTaskLists();
      setTaskLists(lists);
      if (lists.length > 0 && activeListId === '@default') {
        setActiveListId(lists[0].id);
        loadTasksForList(lists[0].id);
      } else {
        loadTasksForList(activeListId);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('ws.tasks.errLoadLists'));
    } finally {
      setIsLoadingLists(false);
    }
  };
  loadTaskListsRef.current = loadTaskLists;

  const loadTasksForList = async (listId: string) => {
    setIsLoadingTasks(true);
    setError(null);
    try {
      const items = await getTasks(listId);
      setTasks(items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('ws.tasks.errLoadTasks'));
    } finally {
      setIsLoadingTasks(false);
    }
  };

  const handleSelectList = (listId: string) => {
    setActiveListId(listId);
    loadTasksForList(listId);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;

    setIsCreatingTask(true);
    setError(null);
    try {
      const tagToAppend = newTaskCategory !== 'all' ? `#${newTaskCategory}` : '';
      let combinedNotes = newTaskNotes.trim();
      if (tagToAppend && !combinedNotes.toLowerCase().includes(tagToAppend.toLowerCase())) {
        combinedNotes = combinedNotes ? `${combinedNotes} ${tagToAppend}` : tagToAppend;
      }

      const created = await createTask(activeListId, {
        title: newTaskTitle.trim(),
        notes: combinedNotes || undefined,
        due: newTaskDue || undefined,
      });
      setTasks((prev) => [created, ...prev]);
      setNewTaskTitle('');
      setNewTaskNotes('');
      setNewTaskDue('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('ws.tasks.errCreateTask'));
    } finally {
      setIsCreatingTask(false);
    }
  };

  const handleToggleTaskStatus = async (task: GoogleTaskItem) => {
    const newStatus = task.status === 'completed' ? 'needsAction' : 'completed';
    // Optimistic UI update
    setTasks((prev) =>
      prev.map((tk) => (tk.id === task.id ? { ...tk, status: newStatus } : tk))
    );

    try {
      await updateTask(activeListId, task.id, { status: newStatus });
    } catch (err: unknown) {
      // Revert on error
      setTasks((prev) =>
        prev.map((tk) => (tk.id === task.id ? { ...tk, status: task.status } : tk))
      );
      setError(t('ws.tasks.errUpdateTask', { error: err instanceof Error ? err.message : String(err) }));
    }
  };

  const handleCreateNewList = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newListTitle.trim()) return;

    setIsCreatingList(true);
    setError(null);
    try {
      const created = await createTaskList(newListTitle.trim());
      setTaskLists((prev) => [...prev, created]);
      setActiveListId(created.id);
      loadTasksForList(created.id);
      setNewListTitle('');
      setShowNewListModal(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('ws.tasks.errCreateList'));
    } finally {
      setIsCreatingList(false);
    }
  };

  const confirmDeleteAction = async () => {
    if (!deleteConfirmTarget) return;
    setIsDeleting(true);
    try {
      if (deleteConfirmTarget.type === 'task') {
        await deleteTask(activeListId, deleteConfirmTarget.id);
        setTasks((prev) => prev.filter((tk) => tk.id !== deleteConfirmTarget.id));
      } else {
        await deleteTaskList(deleteConfirmTarget.id);
        setTaskLists((prev) => prev.filter((l) => l.id !== deleteConfirmTarget.id));
        if (activeListId === deleteConfirmTarget.id) {
          const nextList = taskLists.find((l) => l.id !== deleteConfirmTarget.id);
          const fallbackId = nextList ? nextList.id : '@default';
          setActiveListId(fallbackId);
          loadTasksForList(fallbackId);
        }
      }
      setDeleteConfirmTarget(null);
    } catch (err: unknown) {
      setError(t('ws.tasks.errDelete', { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setIsDeleting(false);
    }
  };

  // AI-Powered Task Extraction from current chat conversation
  const handleExtractTasksFromChat = () => {
    const currentSession = sessions.find((s) => s.id === currentSessionId) || sessions[0];
    if (!currentSession || !currentSession.messages || currentSession.messages.length === 0) {
      setError(t('ws.tasks.errNoChatToExtract'));
      return;
    }

    setIsExtracting(true);
    try {
      const conversationText = currentSession.messages
        .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
        .join('\n');

      // Rule-based actionable task extractor
      const extracted: Array<{ title: string; notes?: string }> = [];
      const lines = conversationText.split('\n');

      for (const line of lines) {
        const trimmed = line.trim();
        const cleanBullet = trimmed.replace(/^[•\-*]\s*/, '');
        if (cleanBullet === trimmed) continue;
        const normalizedTask = cleanBullet.replace(/^\[\s*\]\s*/, '').replace(/^(?:TODO|Task|कार्य|करना है|बनाना है|याद रखें)\s*/i, '').replace(/^[:\-]\s*/, '');
        const match = normalizedTask ? [trimmed, normalizedTask] : null;
        if (match && match[1].length > 5 && match[1].length < 140) {
          extracted.push({
            title: match[1].replace(/[*_`]/g, '').trim(),
            notes: t('ws.tasks.extractedFromSession', { title: currentSession.title }),
          });
        }
      }

      if (extracted.length === 0) {
        // Fallback: create high-level task from session title
        extracted.push({
          title: t('ws.tasks.followUpPrefix', { title: currentSession.title }),
          notes: t('ws.tasks.chatContextPrefix', {
            snippet: currentSession.messages[currentSession.messages.length - 1]?.content.slice(0, 150) || '',
          }),
        });
      }

      setAiExtractedTasks(extracted.slice(0, 6));
    } finally {
      setIsExtracting(false);
    }
  };

  const handleAddExtractedTask = async (task: { title: string; notes?: string }) => {
    try {
      const created = await createTask(activeListId, task);
      setTasks((prev) => [created, ...prev]);
      setAiExtractedTasks((prev) => prev.filter((tk) => tk.title !== task.title));
    } catch (err: any) {
      setError(err.message || t('ws.tasks.errAddTask'));
    }
  };

  const activeListName =
    taskLists.find((l) => l.id === activeListId)?.title || t('ws.tasks.defaultListName');

  const isSyncing =
    isLoadingLists ||
    isLoadingTasks ||
    isCreatingTask ||
    isDeleting ||
    isCreatingList ||
    isExtracting;

  const filteredTasks = tasks.filter((task) => {
    if (selectedCategory === 'all') return true;
    return detectTaskCategory(task) === selectedCategory;
  });

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 flex flex-col font-sans selection:bg-violet-600/30 selection:text-violet-200">
      <ProgressBar isLoading={isSyncing} label={t('ws.tasks.syncingLabel')} />
      <style>{`
        @keyframes tasksSyncSweep {
          0% { transform: translateX(-100%); }
          50% { transform: translateX(120%); }
          100% { transform: translateX(300%); }
        }
      `}</style>

      {/* Top Header */}
      <header className="px-2.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2 border-b border-[#262935] bg-[#08090C]/90 backdrop-blur-md sticky top-0 z-30 safe-top relative overflow-hidden">
        {/* Subtle Sync Progress Bar */}
        <div className="absolute top-0 left-0 right-0 h-[2.5px] bg-[#10141f] overflow-hidden pointer-events-none">
          {isSyncing ? (
            <div
              className="h-full bg-gradient-to-r from-emerald-500 via-cyan-400 to-indigo-500 shadow-[0_0_10px_rgba(52,211,153,0.8)]"
              style={{
                width: '40%',
                animation: 'tasksSyncSweep 1.3s cubic-bezier(0.4, 0, 0.2, 1) infinite',
              }}
            />
          ) : (
            <div className="h-full bg-emerald-500/20 w-full transition-colors duration-500" />
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('ws.common.back')}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors flex items-center gap-1.5 text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">{t('ws.common.back')}</span>
          </button>
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <div className="p-1.5 rounded-xl bg-emerald-950/80 border border-emerald-500/40 text-emerald-400 shrink-0 hidden xs:flex">
              <CheckSquare className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-display font-bold text-xs sm:text-base text-white tracking-tight flex items-center gap-1.5 min-w-0">
                <span className="whitespace-nowrap truncate">{t('ws.tasks.title')}</span>
                <span className="hidden sm:inline-block text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-950 text-emerald-400 border border-emerald-500/30 whitespace-nowrap shrink-0">
                  {t('ws.tasks.badge')}
                </span>
              </div>
              {isSyncing ? (
                <div className="flex items-center gap-1 text-[10px] text-emerald-400 font-mono animate-pulse whitespace-nowrap">
                  <RefreshCw className="w-2.5 h-2.5 animate-spin text-emerald-400 shrink-0" />
                  <span>{t('ws.tasks.syncingLabel')}</span>
                </div>
              ) : (
                <span className="text-[10px] text-slate-400 hidden sm:flex items-center gap-1.5 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)] shrink-0" />
                  <span>{t('ws.tasks.liveSyncSubtitle')}</span>
                </span>
              )}
            </div>
          </div>
        </div>


        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Real-time Deadline Alert Bell */}
          <button
            type="button"
            onClick={() => setShowDeadlinesModal(true)}
            aria-label={t('ws.tasks.deadlineAlertsTitle')}
            className="relative p-1.5 sm:p-2 rounded-xl bg-[#111318] border border-[#262935] text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            title={t('ws.tasks.deadlineAlertsTitle')}
          >
            {deadlineAlerts.some((a) => a.urgency === 'imminent' || a.urgency === 'overdue') ? (
              <BellRing className="w-4 h-4 text-rose-400 animate-pulse" />
            ) : (
              <Bell className="w-4 h-4 text-slate-400" />
            )}
            {deadlineAlerts.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white font-mono text-[9px] font-bold flex items-center justify-center border border-[#08090C] animate-pulse">
                {deadlineAlerts.length}
              </span>
            )}
          </button>

          {/* Sound Alert Toggle */}
          <button
            type="button"
            onClick={handleToggleSound}
            aria-label={soundEnabled ? t('ws.tasks.muteAlarm') : t('ws.tasks.unmuteAlarm')}
            className={`p-1.5 sm:p-2 rounded-xl border transition-colors cursor-pointer shrink-0 ${
              soundEnabled
                ? 'bg-[#111318] border-[#262935] text-emerald-400 hover:text-emerald-300'
                : 'bg-[#111318] border-[#262935] text-slate-500 hover:text-slate-400'
            }`}
            title={soundEnabled ? t('ws.tasks.alarmOnTitle') : t('ws.tasks.alarmMutedTitle')}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" aria-hidden="true" /> : <VolumeX className="w-4 h-4" aria-hidden="true" />}
          </button>

          {isAuthenticated ? (
            <button
              type="button"
              onClick={loadTaskLists}
              disabled={isLoadingLists || isLoadingTasks}
              aria-label={t('ws.common.refresh')}
              className="p-1.5 sm:p-2 rounded-xl bg-[#111318] border border-[#262935] text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              title={t('ws.common.refresh')}
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingLists || isLoadingTasks ? 'animate-spin text-emerald-400' : ''}`} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleGoogleLogin}
              className={`px-2.5 sm:px-3.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center gap-1 sm:gap-1.5 shadow-md cursor-pointer whitespace-nowrap shrink-0 ${accentStyles.btn}`}
            >
              <CheckSquare className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">{t('ws.common.connectBtn')}</span>
            </button>
          )}
        </div>
      </header>

      {/* Real-time Approaching Deadline Notification Banner */}
      {deadlineAlerts.length > 0 && (
        <div className="mx-4 mt-3 p-3 rounded-2xl bg-gradient-to-r from-rose-950/70 via-amber-950/60 to-[#12151f] border border-rose-500/40 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 animate-fadeIn shadow-lg">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-xl bg-rose-500/20 text-rose-400 flex-shrink-0 animate-bounce">
              <BellRing className="w-4 h-4" />
            </div>
            <div>
              <span className="font-bold text-white flex items-center gap-2">
                <span>{t('ws.tasks.approachingDeadline')}</span>
                <span className="text-[10px] px-1.5 py-0.2 rounded bg-rose-600 text-white font-mono">
                  {t('ws.tasks.tasksCount', { count: deadlineAlerts.length })}
                </span>
              </span>
              <p className="text-[11px] text-slate-300">
                {t('ws.tasks.topTaskLabel')}: <strong className="text-amber-300">{deadlineAlerts[0].task.title}</strong>{' '}
                — <span className="font-mono text-rose-300 font-semibold">{deadlineAlerts[0].remainingText}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              onClick={requestNotificationPermission}
              className="px-2.5 py-1 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-[10px] text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              {t('ws.tasks.enableDesktopAlerts')}
            </button>
            <button
              onClick={() => setShowDeadlinesModal(true)}
              className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] transition-all shadow-md cursor-pointer flex items-center gap-1"
            >
              <span>{t('ws.tasks.viewAlertsBtn', { count: deadlineAlerts.length })}</span>
            </button>
          </div>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="m-4 p-3 rounded-xl bg-rose-950/80 border border-rose-500/50 text-rose-200 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => setError(null)}
            className="p-1 rounded text-rose-400 hover:text-rose-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Content Viewport */}
      {!isAuthenticated ? (
        <div className="flex-1 max-w-md mx-auto w-full p-6 flex flex-col items-center justify-center text-center">
          <div className="w-16 h-16 rounded-3xl bg-emerald-950/70 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shadow-2xl mb-4">
            <CheckSquare className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-display font-bold text-white mb-2">
            {t('ws.common.connectTitle')}
          </h2>
          <p className="text-xs text-slate-400 mb-6 leading-relaxed">
            {t('ws.tasks.connectDesc')}
          </p>
          <button
            onClick={handleGoogleLogin}
            className={`w-full py-3 px-4 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-xl cursor-pointer ${accentStyles.btn}`}
          >
            <CheckSquare className="w-4 h-4" />
            <span>{t('ws.common.connectBtn')}</span>
          </button>
        </div>
      ) : (
        <div className="flex-1 max-w-4xl mx-auto w-full p-3 sm:p-5 flex flex-col md:flex-row gap-4">
          {/* Left Column: Task Lists Navigation */}
          <div className="w-full md:w-64 flex-shrink-0 space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                <ListTodo className="w-3.5 h-3.5" />
                <span>{t('ws.tasks.taskListsHeading')}</span>
              </span>
              <button
                onClick={() => setShowNewListModal(true)}
                className="p-1 rounded-lg text-emerald-400 hover:bg-emerald-950/60 border border-emerald-500/30 text-[10px] font-semibold flex items-center gap-1 transition-colors"
                title={t('ws.tasks.newListTitle')}
              >
                <Plus className="w-3 h-3" />
                <span>{t('ws.tasks.newListBtn')}</span>
              </button>
            </div>

            <div className="space-y-1">
              {taskLists.map((list) => {
                const isActive = list.id === activeListId;
                return (
                  <div
                    key={list.id}
                    onClick={() => handleSelectList(list.id)}
                    className={`group flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium cursor-pointer transition-all border ${
                      isActive
                        ? accentStyles.activeTab
                        : 'border-transparent text-slate-300 hover:bg-[#12151e] hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate">
                      <ListTodo className="w-3.5 h-3.5 flex-shrink-0 opacity-80" />
                      <span className="truncate">{list.title}</span>
                    </div>

                    {list.id !== '@default' && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteConfirmTarget({
                            type: 'list',
                            id: list.id,
                            title: list.title,
                          });
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition-opacity"
                        title={t('ws.tasks.deleteListTitle')}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* AI Task Extractor Card */}
            <div className="p-3.5 rounded-2xl bg-gradient-to-br from-[#121520] to-[#0d0f17] border border-[#262935] space-y-2 mt-4">
              <div className="flex items-center gap-1.5 text-xs font-bold text-violet-300">
                <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                <span>{t('ws.tasks.aiExtractorTitle')}</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-snug">
                {t('ws.tasks.aiExtractorDesc')}
              </p>
              <button
                onClick={handleExtractTasksFromChat}
                disabled={isExtracting}
                className="w-full py-2 px-3 rounded-xl bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 text-violet-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <Sparkles className={`w-3.5 h-3.5 ${isExtracting ? 'animate-spin' : ''}`} />
                <span>{t('ws.tasks.extractFromChatBtn')}</span>
              </button>

              {aiExtractedTasks.length > 0 && (
                <div className="pt-2 border-t border-white/5 space-y-1.5">
                  <span className="text-[10px] text-slate-400 block font-semibold">
                    {t('ws.tasks.suggestedTasksHeading', { count: aiExtractedTasks.length })}
                  </span>
                  {aiExtractedTasks.map((item, i) => (
                    <div
                      key={i}
                      className="p-2 rounded-lg bg-black/40 border border-white/5 flex items-center justify-between text-[11px]"
                    >
                      <span className="truncate pr-2 text-slate-300">{item.title}</span>
                      <button
                        onClick={() => handleAddExtractedTask(item)}
                        className="text-[10px] font-bold text-emerald-400 hover:text-emerald-300 flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-500/30 flex-shrink-0"
                      >
                        <Plus className="w-2.5 h-2.5" />
                        <span>{t('ws.tasks.addBtn')}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Active Task List & Creation Form */}
          <div className="flex-1 flex flex-col space-y-3">
            {/* List Title Bar */}
            <div className="p-3.5 rounded-2xl bg-[#11131a] border border-[#262935] flex items-center justify-between">
              <div>
                <h3 className="font-display font-bold text-base text-white">
                  {activeListName}
                </h3>
                <span className="text-[10px] text-slate-400 font-mono">
                  {t('ws.tasks.completedCount', {
                    done: tasks.filter((tk) => tk.status === 'completed').length,
                    total: tasks.length,
                  })}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 flex items-center gap-1 font-mono">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>{t('ws.tasks.liveSynced')}</span>
              </div>
            </div>

            {/* Quick Add Task Input Card */}
            <form
              onSubmit={handleCreateTask}
              className="p-3 rounded-2xl bg-[#11131a] border border-[#262935] space-y-2.5"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder={t('ws.tasks.newTaskPlaceholder')}
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  className="flex-1 bg-[#090b10] border border-[#262935] focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 outline-none transition-colors"
                />
                <button
                  type="submit"
                  disabled={!newTaskTitle.trim() || isCreatingTask}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer ${accentStyles.btn}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('ws.tasks.addBtn')}</span>
                </button>
              </div>

              {/* Extra details: Due Date & Notes */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex items-center gap-1 bg-[#090b10] border border-[#262935] rounded-lg px-2.5 py-1 text-slate-400">
                  <Calendar className="w-3.5 h-3.5 text-slate-500" />
                  <input
                    type="date"
                    value={newTaskDue}
                    onChange={(e) => setNewTaskDue(e.target.value)}
                    className="bg-transparent text-[11px] text-slate-300 outline-none cursor-pointer"
                  />
                </div>
                <input
                  type="text"
                  placeholder={t('ws.tasks.notesPlaceholder')}
                  value={newTaskNotes}
                  onChange={(e) => setNewTaskNotes(e.target.value)}
                  className="flex-1 min-w-[160px] bg-[#090b10] border border-[#262935] rounded-lg px-2.5 py-1 text-[11px] text-slate-300 placeholder-slate-600 outline-none"
                />
              </div>

              {/* Category Tag Selector Chips */}
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/5">
                <span className="text-[10px] text-slate-400 flex items-center gap-1 font-semibold mr-1">
                  <Tag className="w-3 h-3 text-slate-500" />
                  <span>{t('ws.tasks.categoryTagLabel')}</span>
                </span>
                {TASK_CATEGORIES.filter((c) => c.id !== 'all').map((cat) => {
                  const isSelected = newTaskCategory === cat.id;
                  const CatIcon = cat.icon;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setNewTaskCategory(cat.id)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-mono transition-all flex items-center gap-1 border cursor-pointer ${
                        isSelected
                          ? cat.pillActiveClass
                          : 'bg-[#090b10] border-[#262935] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <CatIcon className="w-2.5 h-2.5" />
                      <span>{cat.tag}</span>
                    </button>
                  );
                })}
              </div>
            </form>

            {/* Category Filter View Bar */}
            <div className="p-2 rounded-2xl bg-[#11131a] border border-[#262935] flex items-center gap-2 overflow-x-auto no-scrollbar">
              <div className="flex items-center gap-1 px-1.5 text-[11px] font-bold text-slate-400 uppercase tracking-wider flex-shrink-0">
                <Filter className="w-3.5 h-3.5 text-slate-500" />
                <span className="hidden sm:inline">{t('ws.tasks.filterLabel')}</span>
              </div>
              <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar">
                {TASK_CATEGORIES.map((cat) => {
                  const isSelected = selectedCategory === cat.id;
                  const CatIcon = cat.icon;
                  const count =
                    cat.id === 'all'
                      ? tasks.length
                      : tasks.filter((tk) => detectTaskCategory(tk) === cat.id).length;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id)}
                      className={`px-2.5 py-1 rounded-xl text-xs font-medium transition-all flex items-center gap-1.5 flex-shrink-0 border cursor-pointer ${
                        isSelected
                          ? cat.pillActiveClass
                          : 'bg-[#090b10] border-[#262935] text-slate-400 hover:text-white hover:bg-[#1a2030]'
                      }`}
                    >
                      <CatIcon className="w-3 h-3" />
                      <span>{t(cat.labelKey)}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-black/40 text-slate-400'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tasks Items List */}
            <div className="flex-1 space-y-2 overflow-y-auto custom-scrollbar">
              {isLoadingTasks ? (
                <div className="p-8 text-center text-slate-400 text-xs flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-emerald-400" />
                  <span>{t('ws.tasks.loadingTasks')}</span>
                </div>
              ) : tasks.length === 0 ? (
                <div className="p-8 rounded-2xl bg-[#11131a]/60 border border-dashed border-[#262935] text-center space-y-2">
                  <CheckSquare className="w-8 h-8 text-slate-600 mx-auto" />
                  <p className="text-xs text-slate-400">{t('ws.tasks.emptyTitle')}</p>
                  <p className="text-[11px] text-slate-500">{t('ws.tasks.emptyDesc')}</p>
                </div>
              ) : filteredTasks.length === 0 ? (
                <div className="p-8 rounded-2xl bg-[#11131a]/60 border border-dashed border-[#262935] text-center space-y-2.5">
                  <Filter className="w-8 h-8 text-slate-600 mx-auto" />
                  <p className="text-xs text-slate-300">
                    {t('ws.tasks.emptyCategory', {
                      category: t(
                        (TASK_CATEGORIES.find((c) => c.id === selectedCategory) || TASK_CATEGORIES[0]).labelKey
                      ),
                    })}
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      onClick={() => setSelectedCategory('all')}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition-colors cursor-pointer"
                    >
                      {t('ws.tasks.viewAllTasksBtn', { count: tasks.length })}
                    </button>
                    <button
                      onClick={() => setNewTaskCategory(selectedCategory)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs text-emerald-300 transition-colors cursor-pointer"
                    >
                      {t('ws.tasks.addToCategoryBtn')}
                    </button>
                  </div>
                </div>
              ) : (
                filteredTasks.map((task) => {
                  const isCompleted = task.status === 'completed';
                  const taskCatId = detectTaskCategory(task);
                  const catConfig =
                    TASK_CATEGORIES.find((c) => c.id === taskCatId) || TASK_CATEGORIES[2];
                  const CatIcon = catConfig.icon;

                  return (
                    <div
                      key={task.id}
                      className={`group p-3 rounded-xl border transition-all flex items-start gap-3 ${
                        isCompleted
                          ? 'bg-[#0c0e14] border-[#222533] opacity-65'
                          : 'bg-[#11131a] border-[#262935] hover:border-slate-600'
                      }`}
                    >
                      {/* Checkbox */}
                      <button
                        type="button"
                        onClick={() => handleToggleTaskStatus(task)}
                        className="mt-0.5 text-slate-400 hover:text-emerald-400 transition-colors cursor-pointer"
                        title={isCompleted ? t('ws.tasks.markIncomplete') : t('ws.tasks.markComplete')}
                      >
                        {isCompleted ? (
                          <CheckSquare className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-500 hover:text-slate-300" />
                        )}
                      </button>

                      {/* Title, Notes & Badges */}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <span
                          className={`text-xs block leading-snug break-words ${
                            isCompleted ? 'line-through text-slate-500 font-normal' : 'text-slate-100 font-medium'
                          }`}
                        >
                          {task.title}
                        </span>

                        {task.notes && (
                          <p className="text-[11px] text-slate-400 leading-relaxed font-sans whitespace-pre-wrap">
                            {task.notes}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {/* Category Tag Badge */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedCategory(taskCatId);
                            }}
                            className={`text-[9px] px-2 py-0.5 rounded-md font-mono font-bold flex items-center gap-1 border transition-all cursor-pointer ${catConfig.badgeClass} hover:opacity-90`}
                            title={t('ws.tasks.filterByTitle', { category: t(catConfig.labelKey) })}
                          >
                            <CatIcon className="w-2.5 h-2.5" />
                            <span>{catConfig.tag}</span>
                          </button>

                          {task.due && (() => {
                            const alert = deadlineAlerts.find((a) => a.task.id === task.id);
                            return (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <div className="inline-flex items-center gap-1 text-[10px] text-amber-400/90 font-mono">
                                  <Clock className="w-3 h-3 text-amber-400" />
                                  <span>
                                    {t('ws.common.dueDateLabel', {
                                      date: new Date(task.due).toLocaleDateString(dateLocale, {
                                        month: 'short',
                                        day: 'numeric',
                                        year: 'numeric',
                                      }),
                                    })}
                                  </span>
                                </div>
                                {alert && !isCompleted && (
                                  <span
                                    className={`text-[9px] px-1.5 py-0.5 rounded font-mono font-bold flex items-center gap-1 ${
                                      alert.urgency === 'overdue'
                                        ? 'bg-rose-950 text-rose-300 border border-rose-500/40 animate-pulse'
                                        : alert.urgency === 'imminent'
                                        ? 'bg-orange-950 text-orange-300 border border-orange-500/40 animate-pulse'
                                        : 'bg-amber-950/80 text-amber-300 border border-amber-500/30'
                                    }`}
                                  >
                                    {alert.urgency === 'overdue' && <Flame className="w-2.5 h-2.5 text-rose-400" />}
                                    {alert.urgency === 'imminent' && <BellRing className="w-2.5 h-2.5 text-orange-400" />}
                                    <span>{alert.remainingText}</span>
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Delete button with required confirmation */}
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteConfirmTarget({
                            type: 'task',
                            id: task.id,
                            title: task.title,
                          })
                        }
                        className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-all cursor-pointer flex-shrink-0"
                        title={t('ws.tasks.deleteTaskTitle')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* New List Modal */}
      {showNewListModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-sm rounded-2xl bg-[#111318] border border-[#262935] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-emerald-400" />
                <span>{t('ws.tasks.createListModalTitle')}</span>
              </h3>
              <button
                onClick={() => setShowNewListModal(false)}
                className="p-1 rounded text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateNewList} className="space-y-3">
              <input
                type="text"
                placeholder={t('ws.tasks.listNamePlaceholder')}
                value={newListTitle}
                onChange={(e) => setNewListTitle(e.target.value)}
                autoFocus
                className="w-full bg-[#090b10] border border-[#262935] focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 outline-none"
              />
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewListModal(false)}
                  className="px-3 py-1.5 rounded-xl text-xs text-slate-400 hover:text-white"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={!newListTitle.trim() || isCreatingList}
                  className={`px-4 py-1.5 rounded-xl text-xs font-bold ${accentStyles.btn} disabled:opacity-50`}
                >
                  {isCreatingList ? t('ws.tasks.creating') : t('ws.tasks.createBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mandatory User Confirmation Dialog for Destructive Operations */}
      {deleteConfirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-sm rounded-2xl bg-[#12141c] border border-rose-500/40 p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-2.5 text-rose-400">
              <AlertCircle className="w-5 h-5 flex-shrink-0" />
              <h3 className="font-display font-bold text-sm text-white">
                {deleteConfirmTarget.type === 'task'
                  ? t('ws.tasks.deleteTaskTitle')
                  : t('ws.tasks.deleteListTitle')}
              </h3>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              {t('ws.tasks.deleteConfirmText', { title: deleteConfirmTarget.title })}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/5">
              <button
                type="button"
                onClick={() => setDeleteConfirmTarget(null)}
                disabled={isDeleting}
                className="px-3 py-1.5 rounded-xl text-xs text-slate-400 hover:text-white transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={confirmDeleteAction}
                disabled={isDeleting}
                className="px-4 py-1.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30 transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? t('ws.common.deleting') : t('ws.common.confirmDelete')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deadlines Center Modal */}
      {showDeadlinesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
          <div className="w-full max-w-lg rounded-3xl bg-[#11131a] border border-[#262935] p-5 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-[#202330] pb-3">
              <div className="flex items-center gap-2 text-rose-400">
                <BellRing className="w-5 h-5 flex-shrink-0 animate-pulse" />
                <div>
                  <h3 className="font-display font-bold text-sm text-white">
                    {t('ws.tasks.deadlineCenterTitle')}
                  </h3>
                  <span className="text-[10px] text-slate-400">
                    {t('ws.tasks.deadlineCenterSubtitle')}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setShowDeadlinesModal(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 custom-scrollbar pr-1">
              {deadlineAlerts.length === 0 ? (
                <div className="text-center py-8 space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
                  <p className="text-xs text-slate-300 font-semibold">{t('ws.tasks.noDeadlinesTitle')}</p>
                  <p className="text-[11px] text-slate-500">{t('ws.tasks.noDeadlinesDesc')}</p>
                </div>
              ) : (
                deadlineAlerts.map(({ task, urgency, remainingText }) => (
                  <div
                    key={task.id}
                    className={`p-3 rounded-2xl border transition-all space-y-2 ${
                      urgency === 'overdue'
                        ? 'bg-rose-950/40 border-rose-500/50'
                        : urgency === 'imminent'
                        ? 'bg-orange-950/40 border-orange-500/50'
                        : 'bg-[#151821] border-[#262935]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0 flex-1">
                        <span className="font-bold text-xs text-white block truncate">
                          {task.title}
                        </span>
                        {task.notes && (
                          <p className="text-[11px] text-slate-400 line-clamp-1">{task.notes}</p>
                        )}
                      </div>
                      <span
                        className={`text-[9px] px-2 py-0.5 rounded-full font-mono font-bold flex-shrink-0 ${
                          urgency === 'overdue'
                            ? 'bg-rose-600 text-white'
                            : urgency === 'imminent'
                            ? 'bg-orange-600 text-white animate-pulse'
                            : 'bg-amber-950 text-amber-300 border border-amber-500/40'
                        }`}
                      >
                        {remainingText}
                      </span>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1 border-t border-white/5">
                      <button
                        onClick={() => handlePostponeTask(task)}
                        className="px-2.5 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] font-semibold transition-colors cursor-pointer flex items-center gap-1"
                      >
                        <Clock className="w-3 h-3" />
                        <span>{t('ws.tasks.postponeOneDay')}</span>
                      </button>
                      <button
                        onClick={() => {
                          handleToggleTaskStatus(task);
                        }}
                        className="px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition-all shadow-md cursor-pointer flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        <span>{t('ws.tasks.completeBtn')}</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="pt-2 border-t border-[#202330] flex items-center justify-between text-xs">
              <span className="text-[10px] text-slate-400">
                {t('ws.tasks.autoSyncNote')}
              </span>
              <button
                onClick={() => setShowDeadlinesModal(false)}
                className="px-4 py-1.5 rounded-xl bg-[#181a24] hover:bg-slate-800 text-xs text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
