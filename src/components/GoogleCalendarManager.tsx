/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Calendar as CalendarIcon,
  Plus,
  Clock,
  MapPin,
  Trash2,
  ExternalLink,
  RefreshCw,
  Search,
  Sparkles,
  AlertCircle,
  AlertTriangle,
  X,
  ChevronRight,
  ChevronLeft,
  ShieldCheck,
  CalendarCheck,
  CalendarDays,
  LayoutGrid,
  ListFilter,
  CheckCircle2,
} from 'lucide-react';
import {
  GoogleCalendarEvent,
  listCalendarEvents,
  createCalendarEvent,
  deleteCalendarEvent,
  isCalendarApiDisabled,
  getLocalCalendarEvents,
  saveLocalCalendarEvent,
  deleteLocalCalendarEvent,
} from '../lib/googleCalendar';
import { getAccessToken, googleSignIn, subscribeToAuth } from '../lib/googleDocs';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { ThemeAccent } from '../types';
import { useI18n } from '../i18n';

interface GoogleCalendarManagerProps {
  onBack: () => void;
  themeAccent?: ThemeAccent;
  appName?: string;
  sessions?: Array<{ id: string; title: string; messages: any[] }>;
  currentSessionId?: string;
}

export type CalendarViewMode = 'agenda' | 'month' | 'upcoming' | 'today' | 'week' | 'all';

interface ConflictInfo {
  hasConflict: boolean;
  conflictingEvents: GoogleCalendarEvent[];
}

export const GoogleCalendarManager: React.FC<GoogleCalendarManagerProps> = ({
  onBack,
  themeAccent = 'violet',
  appName,
  sessions,
  currentSessionId,
}) => {
  const { t, uiLanguage } = useI18n();
  const isDevanagariUi = /^(hi|mr|ne|mai|doi|kok|sa|brx)\b/i.test(uiLanguage);
  const dateLocale = uiLanguage === 'hi-Latn' ? 'en-IN' : uiLanguage || 'en-IN';
  const brand = resolveActiveBrandIdentity(appName);
  const activeBrand = isDevanagariUi ? brand.fullName : brand.englishName;
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isLocalMode, setIsLocalMode] = useState<boolean>(false);
  const [events, setEvents] = useState<GoogleCalendarEvent[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeView, setActiveView] = useState<CalendarViewMode>('agenda');

  // Month Grid state
  const [currentMonthDate, setCurrentMonthDate] = useState<Date>(new Date());
  const [selectedDayDate, setSelectedDayDate] = useState<Date | null>(new Date());

  // New Event Modal State
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [eventSummary, setEventSummary] = useState<string>('');
  const [eventDescription, setEventDescription] = useState<string>('');
  const [eventLocation, setEventLocation] = useState<string>('');
  const [eventStartDate, setEventStartDate] = useState<string>(() => {
    const d = new Date();
    d.setHours(d.getHours() + 1, 0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [eventEndDate, setEventEndDate] = useState<string>(() => {
    const d = new Date();
    d.setHours(d.getHours() + 2, 0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });

  // Mandatory Workspace Skill Confirmation Dialog for Destructive Operations
  const [deleteEventTarget, setDeleteEventTarget] = useState<GoogleCalendarEvent | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Success Feedback Toast
  const [successToast, setSuccessToast] = useState<string | null>(null);

  const accentStyles = {
    violet: {
      btn: 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-violet-600/30',
      activeTab: 'bg-violet-600 text-white shadow-md shadow-violet-600/30',
      badge: 'bg-violet-950/80 border-violet-500/40 text-violet-300',
      border: 'border-violet-500/40',
      text: 'text-violet-400',
      accentDot: 'bg-violet-500',
    },
    amber: {
      btn: 'bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white shadow-orange-600/30',
      activeTab: 'bg-orange-600 text-white shadow-md shadow-orange-600/30',
      badge: 'bg-orange-950/80 border-orange-500/40 text-orange-300',
      border: 'border-orange-500/40',
      text: 'text-orange-400',
      accentDot: 'bg-orange-500',
    },
    cyan: {
      btn: 'bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-slate-950 font-bold shadow-cyan-600/30',
      activeTab: 'bg-cyan-500 text-slate-950 font-bold shadow-md shadow-cyan-500/30',
      badge: 'bg-cyan-950/80 border-cyan-500/40 text-cyan-300',
      border: 'border-cyan-500/40',
      text: 'text-cyan-400',
      accentDot: 'bg-cyan-400',
    },
    emerald: {
      btn: 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-emerald-600/30',
      activeTab: 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30',
      badge: 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300',
      border: 'border-emerald-500/40',
      text: 'text-emerald-400',
      accentDot: 'bg-emerald-500',
    },
  }[themeAccent];

  // Subscribe to Global Auth state
  useEffect(() => {
    const unsubscribe = subscribeToAuth((token) => {
      const hasToken = Boolean(token);
      setIsAuthenticated(hasToken);
      if (hasToken) {
        loadEvents();
      } else {
        setIsLocalMode(false);
      }
    });
    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSignIn = async () => {
    setErrorMsg(null);
    try {
      const res = await googleSignIn();
      if (res?.accessToken) {
        setIsAuthenticated(true);
        loadEvents();
      }
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.common.errSignIn'));
    }
  };

  const loadEvents = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        setIsLocalMode(true);
        setEvents(getLocalCalendarEvents());
        return;
      }

      try {
        const items = await listCalendarEvents(token, {
          maxResults: 100,
        });
        setEvents(items);
        setIsLocalMode(false);
      } catch (apiErr: any) {
        if (isCalendarApiDisabled(apiErr)) {
          console.warn('[Calendar] Google Calendar API not enabled in Cloud Project. Using local offline calendar storage.');
          setIsLocalMode(true);
          setEvents(getLocalCalendarEvents());
        } else {
          throw apiErr;
        }
      }
    } catch (err: any) {
      console.error('Failed to load events:', err);
      setIsLocalMode(true);
      setEvents(getLocalCalendarEvents());
      if (!isCalendarApiDisabled(err)) {
        setErrorMsg(err.message || t('ws.calendar.errLoad'));
      }
    } finally {
      setIsLoading(false);
    }
  };

  // Conflict Detection Algorithm: Identifies overlapping timed events
  const conflictMap = useMemo(() => {
    const map = new Map<string, ConflictInfo>();
    const timedEvents = events.filter((e) => e.start?.dateTime && e.end?.dateTime);

    for (let i = 0; i < timedEvents.length; i++) {
      const e1 = timedEvents[i];
      const s1 = new Date(e1.start.dateTime!).getTime();
      const end1 = new Date(e1.end!.dateTime!).getTime();
      const overlaps: GoogleCalendarEvent[] = [];

      for (let j = 0; j < timedEvents.length; j++) {
        if (i === j) continue;
        const e2 = timedEvents[j];
        const s2 = new Date(e2.start.dateTime!).getTime();
        const end2 = new Date(e2.end!.dateTime!).getTime();

        // Overlap condition: start1 < end2 && start2 < end1
        if (s1 < end2 && s2 < end1) {
          overlaps.push(e2);
        }
      }

      map.set(e1.id, {
        hasConflict: overlaps.length > 0,
        conflictingEvents: overlaps,
      });
    }

    return map;
  }, [events]);

  const totalConflictsCount = useMemo(() => {
    let count = 0;
    conflictMap.forEach((val) => {
      if (val.hasConflict) count++;
    });
    // Divided by 2 for unique collision pairs (or >= 1)
    return Math.ceil(count / 2);
  }, [conflictMap]);

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventSummary.trim()) {
      setErrorMsg(t('ws.calendar.errTitleRequired'));
      return;
    }

    const parsedStart = new Date(eventStartDate);
    const parsedEnd = new Date(eventEndDate);
    if (Number.isNaN(parsedStart.getTime()) || Number.isNaN(parsedEnd.getTime())) {
      setErrorMsg(t('ws.calendar.errInvalidDates'));
      return;
    }
    if (parsedEnd.getTime() <= parsedStart.getTime()) {
      setErrorMsg(t('ws.calendar.errEndBeforeStart'));
      return;
    }

    setIsCreating(true);
    setErrorMsg(null);
    try {
      const startIso = parsedStart.toISOString();
      const endIso = parsedEnd.toISOString();

      if (isLocalMode) {
        const created = saveLocalCalendarEvent({
          summary: eventSummary.trim(),
          description: eventDescription.trim() || undefined,
          location: eventLocation.trim() || undefined,
          start: { dateTime: startIso },
          end: { dateTime: endIso },
        });

        setEvents((prev) => [created, ...prev]);
        setShowCreateModal(false);
        setEventSummary('');
        setEventDescription('');
        setEventLocation('');
        setSuccessToast(t('ws.calendar.createdLocalSuccess', { title: created.summary }));
        setTimeout(() => setSuccessToast(null), 4500);
        return;
      }

      const token = await getAccessToken();
      if (!token) throw new Error(t('ws.common.errAuthRequired'));

      try {
        const created = await createCalendarEvent(token, {
          summary: eventSummary.trim(),
          description: eventDescription.trim() || undefined,
          location: eventLocation.trim() || undefined,
          start: { dateTime: startIso },
          end: { dateTime: endIso },
        });

        setEvents((prev) => [created, ...prev]);
        setShowCreateModal(false);
        setEventSummary('');
        setEventDescription('');
        setEventLocation('');
        setSuccessToast(t('ws.calendar.createdSuccess', { title: created.summary }));
        setTimeout(() => setSuccessToast(null), 4500);
      } catch (apiErr: any) {
        if (isCalendarApiDisabled(apiErr)) {
          setIsLocalMode(true);
          const created = saveLocalCalendarEvent({
            summary: eventSummary.trim(),
            description: eventDescription.trim() || undefined,
            location: eventLocation.trim() || undefined,
            start: { dateTime: startIso },
            end: { dateTime: endIso },
          });

          setEvents((prev) => [created, ...prev]);
          setShowCreateModal(false);
          setEventSummary('');
          setEventDescription('');
          setEventLocation('');
          setSuccessToast(t('ws.calendar.createdLocalSuccess', { title: created.summary }));
          setTimeout(() => setSuccessToast(null), 4500);
        } else {
          throw apiErr;
        }
      }
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.calendar.errCreate'));
    } finally {
      setIsCreating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteEventTarget) return;

    setIsDeleting(true);
    try {
      if (isLocalMode || deleteEventTarget.id.startsWith('local-')) {
        deleteLocalCalendarEvent(deleteEventTarget.id);
        setEvents((prev) => prev.filter((ev) => ev.id !== deleteEventTarget.id));
        setSuccessToast(t('ws.calendar.deletedSuccess', { title: deleteEventTarget.summary }));
        setDeleteEventTarget(null);
        setTimeout(() => setSuccessToast(null), 4000);
        return;
      }

      const token = await getAccessToken();
      if (!token) throw new Error(t('ws.common.errAuthRequired'));

      try {
        await deleteCalendarEvent(token, deleteEventTarget.id);
      } catch (apiErr: any) {
        if (isCalendarApiDisabled(apiErr)) {
          deleteLocalCalendarEvent(deleteEventTarget.id);
        } else {
          throw apiErr;
        }
      }
      setEvents((prev) => prev.filter((ev) => ev.id !== deleteEventTarget.id));
      setSuccessToast(t('ws.calendar.deletedSuccess', { title: deleteEventTarget.summary }));
      setDeleteEventTarget(null);
      setTimeout(() => setSuccessToast(null), 4000);
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.calendar.errDelete'));
    } finally {
      setIsDeleting(false);
    }
  };

  // AI Smart Schedule: Extract upcoming meeting or schedule details from active session
  const handleAiSmartDraft = () => {
    if (!sessions || !currentSessionId) {
      setEventSummary(t('ws.calendar.aiDefaultTitle', { brand: activeBrand }));
      setEventDescription(t('ws.calendar.aiDefaultDesc'));
      return;
    }
    const current = sessions.find((s) => s.id === currentSessionId);
    if (current && current.messages.length > 0) {
      const lastUser = [...current.messages].reverse().find((m) => m.role === 'user');
      const text = lastUser?.content || current.title;
      setEventSummary(t('ws.calendar.aiDiscussionTitle', { text: text.slice(0, 45) }));
      setEventDescription(
        t('ws.calendar.aiSessionSummary', { session: current.title, snippet: text.slice(0, 180) })
      );
    } else {
      setEventSummary(t('ws.calendar.aiTeamMeetingTitle', { brand: activeBrand }));
      setEventDescription(t('ws.calendar.aiTeamMeetingDesc'));
    }
  };

  // Filtered Events based on active view and search
  const filteredEvents = useMemo(() => {
    let list = [...events];
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const todayEnd = todayStart + 86400000;
    const weekEnd = todayStart + 7 * 86400000;

    if (activeView === 'today') {
      list = list.filter((ev) => {
        const time = new Date(ev.start.dateTime || ev.start.date || '').getTime();
        return time >= todayStart && time < todayEnd;
      });
    } else if (activeView === 'week') {
      list = list.filter((ev) => {
        const time = new Date(ev.start.dateTime || ev.start.date || '').getTime();
        return time >= todayStart && time < weekEnd;
      });
    } else if (activeView === 'upcoming' || activeView === 'agenda') {
      list = list.filter((ev) => {
        const time = new Date(ev.end?.dateTime || ev.start.dateTime || ev.start.date || '').getTime();
        return time >= now.getTime() - 24 * 3600000; // includes today's events
      });
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (ev) =>
          ev.summary?.toLowerCase().includes(q) ||
          ev.description?.toLowerCase().includes(q) ||
          ev.location?.toLowerCase().includes(q)
      );
    }

    return list;
  }, [events, activeView, searchQuery]);

  // Agenda Grouping: Events grouped by ISO Date string (YYYY-MM-DD)
  const agendaGroupedEvents = useMemo(() => {
    const groups: { [dateKey: string]: { label: string; events: GoogleCalendarEvent[] } } = {};

    filteredEvents.forEach((ev) => {
      const dateRaw = ev.start?.dateTime || ev.start?.date;
      if (!dateRaw) return;
      const d = new Date(dateRaw);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;

      if (!groups[key]) {
        const isToday = new Date().toDateString() === d.toDateString();
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const isTomorrow = tomorrow.toDateString() === d.toDateString();

        let prefix = '';
        if (isToday) prefix = `${t('ws.calendar.todayLabel')} • `;
        else if (isTomorrow) prefix = `${t('ws.calendar.tomorrowLabel')} • `;

        const label = `${prefix}${d.toLocaleDateString(dateLocale, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })}`;

        groups[key] = { label, events: [] };
      }
      groups[key].events.push(ev);
    });

    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredEvents, dateLocale, t]);

  // Month Grid Calculation Helpers
  const monthData = useMemo(() => {
    const year = currentMonthDate.getFullYear();
    const month = currentMonthDate.getMonth();

    const firstDayIndex = new Date(year, month, 1).getDay(); // 0 is Sunday
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    // Map events by day
    const dayEventsMap = new Map<number, GoogleCalendarEvent[]>();
    events.forEach((ev) => {
      const dateStr = ev.start?.dateTime || ev.start?.date;
      if (!dateStr) return;
      const evDate = new Date(dateStr);
      if (evDate.getFullYear() === year && evDate.getMonth() === month) {
        const day = evDate.getDate();
        const currentList = dayEventsMap.get(day) || [];
        currentList.push(ev);
        dayEventsMap.set(day, currentList);
      }
    });

    return {
      year,
      month,
      firstDayIndex,
      daysInMonth,
      dayEventsMap,
      monthName: currentMonthDate.toLocaleDateString(dateLocale, { month: 'long', year: 'numeric' }),
    };
  }, [currentMonthDate, events, dateLocale]);

  const weekdayLabels = useMemo(() => {
    const base = new Date(2024, 0, 7); // Sunday
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      return d.toLocaleDateString(dateLocale, { weekday: 'short' });
    });
  }, [dateLocale]);

  const selectedDayEvents = useMemo(() => {
    if (!selectedDayDate) return [];
    const targetDayStr = selectedDayDate.toDateString();
    return events.filter((ev) => {
      const dStr = ev.start?.dateTime || ev.start?.date;
      if (!dStr) return false;
      return new Date(dStr).toDateString() === targetDayStr;
    });
  }, [selectedDayDate, events]);

  const formatEventDateTime = (start: GoogleCalendarEvent['start'], end: GoogleCalendarEvent['end']) => {
    if (start?.date && !start?.dateTime) {
      return {
        dateStr: new Date(start.date).toLocaleDateString(dateLocale, {
          month: 'short',
          day: 'numeric',
          weekday: 'short',
        }),
        timeStr: t('ws.calendar.allDay'),
      };
    }
    if (!start?.dateTime) return { dateStr: t('ws.calendar.unknownDate'), timeStr: '' };

    const startDate = new Date(start.dateTime);
    const endDate = end?.dateTime ? new Date(end.dateTime) : null;

    const dateStr = startDate.toLocaleDateString(dateLocale, {
      month: 'short',
      day: 'numeric',
      weekday: 'short',
    });

    const startTime = startDate.toLocaleTimeString(dateLocale, {
      hour: '2-digit',
      minute: '2-digit',
    });

    const endTime = endDate
      ? endDate.toLocaleTimeString(dateLocale, {
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';

    return {
      dateStr,
      timeStr: endTime ? `${startTime} - ${endTime}` : startTime,
    };
  };

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 flex flex-col font-sans">
      {/* Top Header */}
      <header className="px-4 sm:px-6 py-3.5 border-b border-[#202330] bg-[#0c0e14]/95 backdrop-blur-md sticky top-0 z-20 flex items-center justify-between safe-top">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('ws.common.back')}
            className="p-2 rounded-xl bg-[#14161f] border border-[#262935] hover:bg-slate-800 text-slate-300 hover:text-white transition-all cursor-pointer active:scale-95"
            title={t('ws.common.back')}
          >
            <ChevronRight className="w-4 h-4 rotate-180" aria-hidden="true" />
          </button>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-cyan-500 flex items-center justify-center shadow-lg shadow-blue-500/20 ring-1 ring-white/15">
              <CalendarIcon className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-white tracking-wide">
                  {t('ws.calendar.title')}
                </h1>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isLocalMode ? 'bg-amber-950/80 border border-amber-500/40 text-amber-300' : 'bg-blue-950/80 border border-blue-500/40 text-blue-300'}`}>
                  {isLocalMode ? t('ws.calendar.localModeBadge') : t('ws.calendar.liveSyncBadge')}
                </span>
                {totalConflictsCount > 0 && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-950 border border-rose-500/50 text-rose-300 flex items-center gap-1 animate-pulse">
                    <AlertTriangle className="w-3 h-3 text-rose-400" />
                    <span>{t('ws.calendar.conflictsCount', { count: totalConflictsCount })}</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                {t('ws.calendar.subtitle')}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isAuthenticated && (
            <>
              <button
                onClick={() => setShowCreateModal(true)}
                className={`px-3 py-1.5 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-md active:scale-95 transition-all`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('ws.calendar.newEventBtn')}</span>
              </button>
              <button
                type="button"
                onClick={loadEvents}
                disabled={isLoading}
                aria-label={t('ws.common.refresh')}
                className="p-2 rounded-xl bg-[#111318] border border-[#262935] hover:bg-slate-800 text-slate-300 cursor-pointer active:scale-95 transition-all"
                title={t('ws.common.refresh')}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-blue-400' : ''}`} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-5xl w-full mx-auto p-3 sm:p-5 flex flex-col space-y-4">
        {/* Success Toast */}
        {successToast && (
          <div className="p-3.5 rounded-2xl bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 text-xs flex items-center justify-between shadow-xl animate-fadeIn">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 flex-shrink-0" />
              <span>{successToast}</span>
            </div>
            <button
              onClick={() => setSuccessToast(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Local Mode Informational Notice */}
        {isLocalMode && (
          <div className="p-3.5 rounded-2xl bg-[#141622] border border-amber-500/30 text-amber-200/90 text-xs flex items-center justify-between shadow-xl animate-fadeIn">
            <div className="flex items-start sm:items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5 sm:mt-0" />
              <span>{t('ws.calendar.localModeNotice')}</span>
            </div>
          </div>
        )}

        {/* Error Alert */}
        {errorMsg && (
          <div className="p-3.5 rounded-2xl bg-rose-950/80 border border-rose-500/50 text-rose-300 text-xs flex items-center justify-between animate-fadeIn shadow-xl">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
            <button
              onClick={() => setErrorMsg(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {!isAuthenticated ? (
          /* Sign-in Promotion Screen */
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center max-w-md mx-auto my-12 bg-[#0e1017]/80 rounded-3xl border border-[#202330] shadow-2xl backdrop-blur-sm">
            <div className="w-16 h-16 rounded-3xl bg-blue-950/70 border border-blue-500/40 flex items-center justify-center mb-4 shadow-xl">
              <CalendarDays className="w-8 h-8 text-blue-400" />
            </div>
            <h2 className="text-lg font-bold text-white mb-2">{t('ws.common.connectTitle')}</h2>
            <p className="text-xs text-slate-400 leading-relaxed mb-6">
              {t('ws.calendar.connectDesc')}
            </p>

            <button
              onClick={handleSignIn}
              className={`px-6 py-3 rounded-2xl bg-[#161923] hover:bg-[#1e2230] text-slate-100 border ${accentStyles.border} font-bold text-xs flex items-center gap-3 shadow-xl cursor-pointer active:scale-95 transition-all`}
            >
              <svg className="w-4 h-4" viewBox="0 0 48 48">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
              </svg>
              <span>{t('ws.common.connectBtn')}</span>
            </button>

            <button
              onClick={() => {
                setIsAuthenticated(true);
                setIsLocalMode(true);
                setEvents(getLocalCalendarEvents());
              }}
              className="mt-3 text-xs text-slate-400 hover:text-slate-200 underline cursor-pointer"
            >
              {t('ws.calendar.useOfflineBtn')}
            </button>
          </div>
        ) : (
          <>
            {/* View Tabs & Search Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-[#0d0f16] p-3 rounded-2xl border border-[#202330]">
              {/* Primary View Switcher */}
              <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
                <button
                  onClick={() => setActiveView('agenda')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 ${
                    activeView === 'agenda'
                      ? accentStyles.activeTab
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                  }`}
                >
                  <ListFilter className="w-3.5 h-3.5" />
                  <span>{t('ws.calendar.tabAgenda')}</span>
                </button>
                <button
                  onClick={() => setActiveView('month')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 ${
                    activeView === 'month'
                      ? accentStyles.activeTab
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>{t('ws.calendar.tabMonth')}</span>
                </button>
                <button
                  onClick={() => setActiveView('upcoming')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    activeView === 'upcoming'
                      ? accentStyles.activeTab
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                  }`}
                >
                  {t('ws.calendar.tabUpcoming')}
                </button>
                <button
                  onClick={() => setActiveView('today')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    activeView === 'today'
                      ? accentStyles.activeTab
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                  }`}
                >
                  {t('ws.calendar.tabToday', {
                    count: events.filter((e) => {
                      const ts = new Date(e.start.dateTime || e.start.date || '').getTime();
                      const now = new Date();
                      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
                      return ts >= s && ts < s + 86400000;
                    }).length,
                  })}
                </button>
                <button
                  onClick={() => setActiveView('all')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    activeView === 'all'
                      ? accentStyles.activeTab
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                  }`}
                >
                  {t('ws.calendar.tabAll', { count: events.length })}
                </button>
              </div>

              {/* Search input */}
              <div className="relative min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('ws.calendar.searchPlaceholder')}
                  className="w-full bg-[#151722] border border-[#272a38] rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-blue-500/60 transition-colors"
                />
              </div>
            </div>

            {/* Scheduling Conflict Alert Banner in Agenda & Events View */}
            {totalConflictsCount > 0 && activeView === 'agenda' && (
              <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-950/80 via-rose-950/70 to-[#12141c] border border-amber-500/50 flex items-center justify-between animate-fadeIn shadow-2xl ring-1 ring-amber-500/20">
                <div className="flex items-center gap-3.5">
                  <div className="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center animate-pulse">
                    <AlertTriangle className="w-6 h-6 text-amber-400 flex-shrink-0" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-amber-200">
                      {t('ws.calendar.conflictBannerTitle', { count: totalConflictsCount })}
                    </h4>
                    <p className="text-xs text-slate-300 mt-0.5">
                      {t('ws.calendar.conflictBannerDesc')}
                    </p>
                  </div>
                </div>
                <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-950/40 border border-amber-500/30 text-[10px] font-bold text-amber-300">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{t('ws.calendar.conflictBadge')}</span>
                </div>
              </div>
            )}

            {/* VIEW 1: MONTH GRID VIEW */}
            {activeView === 'month' && (
              <div className="space-y-4 animate-fadeIn">
                {/* Month Navigator */}
                <div className="p-4 rounded-3xl bg-[#0d0f16] border border-[#202330] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const prev = new Date(currentMonthDate);
                        prev.setMonth(prev.getMonth() - 1);
                        setCurrentMonthDate(prev);
                      }}
                      className="p-1.5 rounded-xl bg-[#161823] hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
                      title={t('ws.calendar.prevMonth')}
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <h2 className="text-sm sm:text-base font-bold text-white capitalize px-2">
                      {monthData.monthName}
                    </h2>
                    <button
                      onClick={() => {
                        const next = new Date(currentMonthDate);
                        next.setMonth(next.getMonth() + 1);
                        setCurrentMonthDate(next);
                      }}
                      className="p-1.5 rounded-xl bg-[#161823] hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
                      title={t('ws.calendar.nextMonth')}
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    onClick={() => {
                      const today = new Date();
                      setCurrentMonthDate(today);
                      setSelectedDayDate(today);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[#151722] border border-[#262935] hover:border-blue-500/50 text-xs font-semibold text-blue-300 cursor-pointer"
                  >
                    {t('ws.calendar.todayLabel')}
                  </button>
                </div>

                {/* 7-Day Calendar Grid */}
                <div className="p-4 rounded-3xl bg-[#0d0f16] border border-[#202330]">
                  {/* Day Names Header */}
                  <div className="grid grid-cols-7 gap-1 text-center mb-2">
                    {weekdayLabels.map((d, idx) => (
                      <div
                        key={idx}
                        className={`text-[10px] sm:text-xs font-bold py-1 ${
                          idx === 0 || idx === 6 ? 'text-slate-500' : 'text-slate-400'
                        }`}
                      >
                        {d}
                      </div>
                    ))}
                  </div>

                  {/* Day Cells Grid */}
                  <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                    {/* Empty padding before day 1 */}
                    {Array.from({ length: monthData.firstDayIndex }).map((_, idx) => (
                      <div
                        key={`empty-${idx}`}
                        className="h-14 sm:h-20 rounded-2xl bg-[#090b10]/40 border border-transparent opacity-30"
                      />
                    ))}

                    {/* Month Days */}
                    {Array.from({ length: monthData.daysInMonth }).map((_, idx) => {
                      const dayNumber = idx + 1;
                      const dayEvents = monthData.dayEventsMap.get(dayNumber) || [];
                      const isToday =
                        new Date().getFullYear() === monthData.year &&
                        new Date().getMonth() === monthData.month &&
                        new Date().getDate() === dayNumber;

                      const isSelected =
                        selectedDayDate &&
                        selectedDayDate.getFullYear() === monthData.year &&
                        selectedDayDate.getMonth() === monthData.month &&
                        selectedDayDate.getDate() === dayNumber;

                      const dayHasConflict = dayEvents.some((e) => conflictMap.get(e.id)?.hasConflict);

                      return (
                        <button
                          key={`day-${dayNumber}`}
                          onClick={() => {
                            setSelectedDayDate(new Date(monthData.year, monthData.month, dayNumber));
                          }}
                          className={`h-14 sm:h-20 p-1.5 sm:p-2 rounded-2xl text-left flex flex-col justify-between transition-all cursor-pointer relative border ${
                            isSelected
                              ? 'bg-blue-950/70 border-blue-500 shadow-md shadow-blue-500/20'
                              : isToday
                              ? 'bg-[#151928] border-blue-500/40'
                              : 'bg-[#10121a] border-[#1d202d] hover:border-slate-700 hover:bg-[#141620]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span
                              className={`text-xs font-bold ${
                                isSelected
                                  ? 'text-white'
                                  : isToday
                                  ? 'text-blue-400 font-extrabold'
                                  : 'text-slate-300'
                              }`}
                            >
                              {dayNumber}
                            </span>
                            {dayHasConflict && (
                              <div className="absolute -top-1 -right-1 z-10">
                                <span className="relative flex h-4 w-4">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                                  <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-600 items-center justify-center border border-white/20 shadow-sm">
                                    <AlertTriangle className="w-2.5 h-2.5 text-white" />
                                  </span>
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Event Indicators */}
                          <div className="space-y-0.5 overflow-hidden">
                            {dayEvents.slice(0, 2).map((ev) => (
                              <div
                                key={ev.id}
                                className={`text-[9px] truncate px-1 rounded font-medium ${
                                  conflictMap.get(ev.id)?.hasConflict
                                    ? 'bg-rose-950/80 text-rose-300 border border-rose-500/40'
                                    : 'bg-blue-950/60 text-blue-300 border border-blue-500/30'
                                }`}
                              >
                                {ev.summary || t('ws.calendar.untitledEvent')}
                              </div>
                            ))}
                            {dayEvents.length > 2 && (
                              <div className="text-[8px] text-slate-500 font-bold px-0.5">
                                {t('ws.calendar.moreEvents', { count: dayEvents.length - 2 })}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Day Event Drawer / Detail Panel */}
                {selectedDayDate && (
                  <div className="p-4 sm:p-5 rounded-3xl bg-[#0e1017] border border-[#202330] space-y-3 shadow-lg">
                    <div className="flex items-center justify-between pb-2 border-b border-[#1c1f2c]">
                      <div className="flex items-center gap-2">
                        <Clock className="w-4 h-4 text-blue-400" />
                        <h3 className="text-xs sm:text-sm font-bold text-white">
                          {t('ws.calendar.selectedDayHeading', {
                            date: selectedDayDate.toLocaleDateString(dateLocale, {
                              weekday: 'long',
                              day: 'numeric',
                              month: 'long',
                              year: 'numeric',
                            }),
                            count: selectedDayEvents.length,
                          })}
                        </h3>
                      </div>
                      <button
                        onClick={() => {
                          const iso = new Date(selectedDayDate).toISOString().slice(0, 10);
                          setEventStartDate(`${iso}T10:00`);
                          setEventEndDate(`${iso}T11:00`);
                          setShowCreateModal(true);
                        }}
                        className="px-2.5 py-1 rounded-xl bg-blue-600 hover:bg-blue-500 text-[11px] font-bold text-white flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Plus className="w-3 h-3" />
                        <span>{t('ws.calendar.addOnDayBtn')}</span>
                      </button>
                    </div>

                    {selectedDayEvents.length === 0 ? (
                      <p className="text-xs text-slate-500 py-3 text-center">
                        {t('ws.calendar.noEventsOnDay')}
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                        {selectedDayEvents.map((ev) => {
                          const { timeStr } = formatEventDateTime(ev.start, ev.end);
                          const conflict = conflictMap.get(ev.id);

                          return (
                            <div
                              key={ev.id}
                              className={`p-3.5 rounded-2xl border transition-all ${
                                conflict?.hasConflict
                                  ? 'bg-rose-950/20 border-rose-500/50 shadow-rose-950/20'
                                  : 'bg-[#12141d] border-[#222533]'
                              }`}
                            >
                              {conflict?.hasConflict && (
                                <div className="mb-2 px-2 py-0.5 rounded-md bg-rose-950 border border-rose-500/50 text-[10px] font-bold text-rose-300 flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3 text-rose-400" />
                                  <span>
                                    {t('ws.calendar.overlapWarning', {
                                      title: conflict.conflictingEvents[0]?.summary || t('ws.calendar.otherEvent'),
                                    })}
                                  </span>
                                </div>
                              )}
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-[11px] font-bold text-blue-400">{timeStr}</span>
                                <button
                                  onClick={() => setDeleteEventTarget(ev)}
                                  className="text-slate-400 hover:text-rose-400 p-1"
                                  title={t('ws.common.delete')}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <h4 className="text-xs font-bold text-white">{ev.summary}</h4>
                              {ev.location && (
                                <p className="text-[11px] text-slate-400 flex items-center gap-1 mt-1 truncate">
                                  <MapPin className="w-3 h-3 text-rose-400 flex-shrink-0" />
                                  <span>{ev.location}</span>
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* VIEW 2: AGENDA VIEW WITH SCHEDULING CONFLICT HIGHLIGHTS */}
            {activeView === 'agenda' && (
              <div className="space-y-5 animate-fadeIn">
                {agendaGroupedEvents.length === 0 ? (
                  <div className="p-12 text-center text-xs text-slate-400 flex flex-col items-center justify-center space-y-3 bg-[#0d0f16]/60 rounded-3xl border border-[#202330]">
                    <CalendarCheck className="w-10 h-10 text-slate-600" />
                    <div className="font-semibold text-slate-300">{t('ws.calendar.noAgendaTitle')}</div>
                    <p className="text-[11px] text-slate-500 max-w-sm">
                      {t('ws.calendar.noAgendaDesc')}
                    </p>
                  </div>
                ) : (
                  agendaGroupedEvents.map(([dateKey, group]) => (
                    <div key={dateKey} className="space-y-2.5">
                      {/* Date Heading */}
                      <div className="flex items-center gap-2 px-1">
                        <div className="w-2 h-2 rounded-full bg-blue-500" />
                        <h3 className="text-xs font-bold text-blue-300 uppercase tracking-wider">
                          {group.label}
                        </h3>
                        <span className="text-[10px] text-slate-500">
                          {t('ws.calendar.eventsCountBadge', { count: group.events.length })}
                        </span>
                      </div>

                      {/* Event Cards under this date */}
                      <div className="space-y-2">
                        {group.events.map((ev) => {
                          const { timeStr } = formatEventDateTime(ev.start, ev.end);
                          const conflict = conflictMap.get(ev.id);

                          return (
                            <div
                              key={ev.id}
                              className={`p-4 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                                conflict?.hasConflict
                                  ? 'bg-rose-950/25 border-rose-500/60 shadow-lg shadow-rose-950/30'
                                  : 'bg-[#0e1017] border-[#202330] hover:border-blue-500/40'
                              }`}
                            >
                              <div className="space-y-1 flex-1">
                                {/* Conflict warning tag */}
                                {conflict?.hasConflict && (
                                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-rose-950/90 border border-rose-500/60 text-[10px] font-bold text-rose-200 mb-1">
                                    <AlertTriangle className="w-3 h-3 text-rose-400 animate-pulse" />
                                    <span>
                                      {t('ws.calendar.overlapWarning', {
                                        title: conflict.conflictingEvents[0]?.summary || t('ws.calendar.otherEvent'),
                                      })}
                                    </span>
                                  </div>
                                )}

                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-bold text-blue-400 font-mono">
                                    {timeStr}
                                  </span>
                                  {ev.status === 'confirmed' && (
                                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-950 border border-emerald-500/40 text-emerald-300">
                                      {t('ws.calendar.confirmedBadge')}
                                    </span>
                                  )}
                                </div>

                                <h4 className="text-sm font-bold text-white">{ev.summary}</h4>

                                {ev.location && (
                                  <p className="text-xs text-slate-400 flex items-center gap-1.5">
                                    <MapPin className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />
                                    <span>{ev.location}</span>
                                  </p>
                                )}

                                {ev.description && (
                                  <p className="text-xs text-slate-400 line-clamp-1">{ev.description}</p>
                                )}
                              </div>

                              {/* Actions */}
                              <div className="flex items-center gap-2 self-end sm:self-center">
                                {ev.htmlLink && (
                                  <a
                                    href={ev.htmlLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="p-2 rounded-xl bg-[#141620] border border-[#262935] hover:bg-slate-800 text-slate-300 hover:text-white transition-colors text-xs flex items-center gap-1"
                                    title={t('ws.calendar.openInCalendar')}
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                )}
                                <button
                                  onClick={() => setDeleteEventTarget(ev)}
                                  className="p-2 rounded-xl bg-[#141620] border border-[#262935] hover:bg-rose-950/60 text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                                  title={t('ws.calendar.deleteEventTitle')}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* VIEW 3: STANDARD CARD GRID VIEW (UPCOMING / TODAY / ALL) */}
            {activeView !== 'agenda' && activeView !== 'month' && (
              <>
                {isLoading ? (
                  <div className="p-12 text-center text-xs text-slate-400 flex flex-col items-center justify-center space-y-3">
                    <RefreshCw className="w-6 h-6 animate-spin text-blue-400" />
                    <span>{t('ws.calendar.syncingEvents')}</span>
                  </div>
                ) : filteredEvents.length === 0 ? (
                  <div className="p-12 text-center text-xs text-slate-400 flex flex-col items-center justify-center space-y-3 bg-[#0d0f16]/60 rounded-3xl border border-[#202330]">
                    <CalendarCheck className="w-10 h-10 text-slate-600" />
                    <div className="font-semibold text-slate-300">{t('ws.calendar.noEventsTitle')}</div>
                    <p className="text-[11px] text-slate-500 max-w-sm">
                      {searchQuery
                        ? t('ws.calendar.noSearchResults')
                        : t('ws.calendar.noEventsInRange')}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {filteredEvents.map((ev) => {
                      const { dateStr, timeStr } = formatEventDateTime(ev.start, ev.end);
                      const conflict = conflictMap.get(ev.id);

                      return (
                        <div
                          key={ev.id}
                          className={`p-4 rounded-2xl border transition-all flex flex-col justify-between group shadow-sm hover:shadow-lg ${
                            conflict?.hasConflict
                              ? 'bg-rose-950/20 border-rose-500/50 shadow-rose-950/20'
                              : 'bg-[#0e1017] border-[#202330] hover:border-blue-500/40'
                          }`}
                        >
                          <div>
                            {conflict?.hasConflict && (
                              <div className="mb-2 px-2 py-0.5 rounded-md bg-rose-950 border border-rose-500/50 text-[10px] font-bold text-rose-300 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3 text-rose-400" />
                                <span>{t('ws.calendar.conflictBadge')}</span>
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2 mb-2">
                              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-400">
                                <Clock className="w-3.5 h-3.5" />
                                <span>{dateStr}</span>
                                {timeStr && <span className="text-slate-400">• {timeStr}</span>}
                              </div>
                              {ev.htmlLink && (
                                <a
                                  href={ev.htmlLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[10px] text-slate-400 hover:text-blue-300 flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity"
                                  title={t('ws.calendar.openInCalendar')}
                                >
                                  <span>{t('ws.calendar.openBtn')}</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>

                            <h3 className="text-sm font-bold text-slate-100 mb-1 group-hover:text-blue-200 transition-colors">
                              {ev.summary || t('ws.calendar.untitledEvent')}
                            </h3>

                            {ev.location && (
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-2">
                                <MapPin className="w-3 h-3 text-rose-400 flex-shrink-0" />
                                <span className="truncate">{ev.location}</span>
                              </div>
                            )}

                            {ev.description && (
                              <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed mb-3">
                                {ev.description}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-between pt-3 border-t border-[#1a1c27] mt-2">
                            <span className="text-[10px] text-slate-500">
                              {ev.attendees && ev.attendees.length > 0
                                ? t('ws.calendar.attendeesCount', { count: ev.attendees.length })
                                : t('ws.calendar.personalEvent')}
                            </span>

                            <button
                              onClick={() => setDeleteEventTarget(ev)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer"
                              title={t('ws.calendar.deleteEventTitle')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>

      {/* Create Event Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0f1118] border border-[#242838] rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl animate-scaleUp">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#202330]">
              <div className="flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-blue-400" />
                <h3 className="text-sm font-bold text-white">{t('ws.calendar.createModalTitle')}</h3>
              </div>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateEvent} className="space-y-3.5">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleAiSmartDraft}
                  className="px-2.5 py-1 rounded-lg bg-indigo-950/80 border border-indigo-500/40 text-[11px] font-semibold text-indigo-300 hover:bg-indigo-900/60 flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Sparkles className="w-3 h-3 text-indigo-400" />
                  <span>{t('ws.calendar.aiAutofillBtn')}</span>
                </button>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  {t('ws.calendar.eventTitleLabel')}
                </label>
                <input
                  type="text"
                  required
                  value={eventSummary}
                  onChange={(e) => setEventSummary(e.target.value)}
                  placeholder={t('ws.calendar.eventTitlePlaceholder', { brand: activeBrand })}
                  className="w-full bg-[#151722] border border-[#272a38] rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    {t('ws.calendar.startTimeLabel')}
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={eventStartDate}
                    onChange={(e) => setEventStartDate(e.target.value)}
                    className="w-full bg-[#151722] border border-[#272a38] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    {t('ws.calendar.endTimeLabel')}
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={eventEndDate}
                    onChange={(e) => setEventEndDate(e.target.value)}
                    className="w-full bg-[#151722] border border-[#272a38] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  {t('ws.calendar.locationLabel')}
                </label>
                <input
                  type="text"
                  value={eventLocation}
                  onChange={(e) => setEventLocation(e.target.value)}
                  placeholder={t('ws.calendar.locationPlaceholder')}
                  className="w-full bg-[#151722] border border-[#272a38] rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  {t('ws.calendar.descriptionLabel')}
                </label>
                <textarea
                  rows={3}
                  value={eventDescription}
                  onChange={(e) => setEventDescription(e.target.value)}
                  placeholder={t('ws.calendar.descriptionPlaceholder')}
                  className="w-full bg-[#151722] border border-[#272a38] rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#202330]">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl bg-[#161822] hover:bg-slate-800 text-xs text-slate-300 cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className={`px-5 py-2 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50`}
                >
                  {isCreating ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>{t('ws.calendar.saving')}</span>
                    </>
                  ) : (
                    <span>{t('ws.calendar.saveEventBtn')}</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mandatory Workspace Skill Confirmation Modal for Destructive Delete Action */}
      {deleteEventTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#12141d] border border-rose-500/40 rounded-3xl max-w-md w-full p-6 shadow-2xl animate-scaleUp">
            <div className="w-12 h-12 rounded-2xl bg-rose-950/70 border border-rose-500/40 flex items-center justify-center mb-4 text-rose-400">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-white mb-2">
              {t('ws.calendar.deleteConfirmTitle')}
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed mb-4">
              {t('ws.calendar.deleteConfirmDesc')}
            </p>
            <div className="p-3 rounded-xl bg-[#181b26] border border-[#282c3c] text-xs font-semibold text-rose-300 mb-6">
              "{deleteEventTarget.summary}"
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteEventTarget(null)}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl bg-[#1a1d29] hover:bg-slate-800 text-xs text-slate-300 font-semibold cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer flex items-center gap-2 shadow-lg shadow-rose-600/30 disabled:opacity-50"
              >
                {isDeleting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>{t('ws.common.deleting')}</span>
                  </>
                ) : (
                  <span>{t('ws.common.confirmDelete')}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
