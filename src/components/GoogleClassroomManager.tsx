import React, { useState, useEffect, useCallback } from 'react';
import {
  BookOpen,
  AlertTriangle,
  ArrowLeft,
  Loader2,
  RefreshCw,
  ExternalLink,
  Calendar,
  Megaphone,
  ClipboardList,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import {
  googleSignIn,
  logout,
  subscribeToAuth,
  getWorkspaceSessionInfo,
  listCourses,
  listCoursework,
  listAnnouncements,
  ClassroomCourse,
  CourseWork,
  Announcement,
} from '../lib/googleClassroom';
import { ThemeAccent } from '../types';
import { auth } from '../lib/firebase';
import { useI18n } from '../i18n';

interface GoogleClassroomManagerProps {
  themeAccent: ThemeAccent;
  onBack: () => void;
}

export const GoogleClassroomManager: React.FC<GoogleClassroomManagerProps> = ({ themeAccent, onBack }) => {
  const { t, uiLanguage } = useI18n();
  const dateLocale = uiLanguage === 'hi-Latn' ? 'en-IN' : uiLanguage || undefined;
  const [user, setUser] = useState(auth.currentUser);
  const [token, setToken] = useState<string | null>(null);
  const [courses, setCourses] = useState<ClassroomCourse[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<ClassroomCourse | null>(null);
  const [coursework, setCoursework] = useState<CourseWork[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchCourses = useCallback(async (accessToken: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await listCourses(accessToken);
      setCourses(data);
    } catch (err: any) {
      setError(err.message || t('ws.classroom.errLoadCourses'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    return subscribeToAuth((accessToken, u) => {
      setUser(u);
      setToken(accessToken);
      if (accessToken) {
        fetchCourses(accessToken);
      } else {
        setCourses([]);
        setSelectedCourse(null);
        setCoursework([]);
        setAnnouncements([]);
      }
    });
  }, [fetchCourses]);

  const handleSignIn = async () => {
    setError(null);
    setIsSigningIn(true);
    try {
      await googleSignIn();
    } catch (err: any) {
      setError(err.message || t('ws.common.errSignIn'));
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSelectCourse = async (course: ClassroomCourse) => {
    if (!token) return;
    setSelectedCourse(course);
    setLoading(true);
    setError(null);
    try {
      const [cw, ann] = await Promise.all([
        listCoursework(token, course.id),
        listAnnouncements(token, course.id),
      ]);
      setCoursework(cw);
      setAnnouncements(ann);
    } catch (err: any) {
      setError(err.message || t('ws.classroom.errLoadDetails'));
    } finally {
      setLoading(false);
    }
  };

  const formatDueDate = (dueDate?: { year: number; month: number; day: number }) => {
    if (!dueDate) return null;
    try {
      const d = new Date(dueDate.year, dueDate.month - 1, dueDate.day);
      return d.toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch {
      return `${dueDate.day}/${dueDate.month}/${dueDate.year}`;
    }
  };

  const accentBtn =
    themeAccent === 'amber'
      ? 'bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white'
      : themeAccent === 'cyan'
      ? 'bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-slate-950 font-bold'
      : themeAccent === 'emerald'
      ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white'
      : 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white';

  const connectedEmail = user?.email || getWorkspaceSessionInfo()?.email;

  return (
    <div className="flex flex-col min-h-screen bg-[#08090C] text-slate-100 font-sans">
      <header className="px-4 py-3 flex items-center justify-between gap-4 border-b border-[#262935] bg-[#08090C]/90 backdrop-blur-md sticky top-0 z-20 safe-top">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('ws.common.back')}
            className="p-2 bg-[#151821] border border-[#262935] rounded-xl hover:bg-[#1E222E] text-slate-300 hover:text-white cursor-pointer shrink-0"
            title={t('ws.common.back')}
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h2 className="text-base font-display font-bold text-white flex items-center gap-2 truncate">
              <BookOpen className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{t('ws.classroom.title')}</span>
            </h2>
            <p className="text-[11px] text-slate-400 truncate">
              {connectedEmail
                ? t('ws.common.connectedWithEmail', { email: connectedEmail })
                : t('ws.classroom.subtitle')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {token && (
            <>
              <button
                type="button"
                onClick={() => (selectedCourse ? handleSelectCourse(selectedCourse) : fetchCourses(token))}
                disabled={loading}
                aria-label={t('ws.common.refresh')}
                className="p-2 bg-[#151821] border border-[#262935] rounded-xl hover:bg-[#1E222E] text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
                title={t('ws.common.refresh')}
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => {
                  logout();
                  setToken(null);
                  setCourses([]);
                  setSelectedCourse(null);
                }}
                className="px-3 py-2 text-xs bg-[#151821] border border-[#262935] rounded-xl hover:bg-[#1E222E] text-slate-300 hover:text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t('ws.common.disconnect')}</span>
              </button>
            </>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-6">
        {!token ? (
          <div className="mt-8 p-6 sm:p-8 rounded-2xl bg-[#111318] border border-[#262935] max-w-lg mx-auto text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto">
              <BookOpen className="w-6 h-6 text-emerald-400" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-white">{t('ws.common.connectTitle')}</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                {t('ws.classroom.connectDesc')}
              </p>
            </div>
            {error && (
              <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2 text-left">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            <button
              type="button"
              onClick={handleSignIn}
              disabled={isSigningIn}
              className={`${accentBtn} px-5 py-3 rounded-xl text-sm font-semibold shadow-lg cursor-pointer inline-flex items-center gap-2 disabled:opacity-50`}
            >
              {isSigningIn && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isSigningIn ? t('ws.common.authenticating') : t('ws.common.connectBtn')}</span>
            </button>
            <div className="pt-2 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>{t('ws.classroom.freeOauthBadge')}</span>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {error && (
              <div className="p-3.5 rounded-xl bg-rose-950/50 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {loading && courses.length === 0 ? (
              <div className="flex items-center justify-center py-16 text-slate-400 gap-2 text-xs">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>{t('ws.classroom.loadingData')}</span>
              </div>
            ) : !selectedCourse ? (
              courses.length === 0 ? (
                <div className="p-8 rounded-2xl bg-[#111318] border border-[#262935] text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-200">{t('ws.classroom.noCoursesTitle')}</p>
                  <p className="text-xs text-slate-400">
                    {t('ws.classroom.noCoursesDesc')}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {courses.map((c) => (
                    <div
                      key={c.id}
                      onClick={() => handleSelectCourse(c)}
                      className="p-4 bg-[#111318] border border-[#262935] rounded-2xl cursor-pointer hover:border-slate-500 hover:bg-[#151821] transition-colors flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <h3 className="font-bold text-sm text-white line-clamp-2">{c.name}</h3>
                        {c.section && <p className="text-xs text-slate-400 truncate">{c.section}</p>}
                        {c.descriptionHeading && (
                          <p className="text-[11px] text-slate-500 line-clamp-2">{c.descriptionHeading}</p>
                        )}
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-[#1e212c] text-[11px] text-emerald-400 font-medium">
                        <span>{t('ws.classroom.viewCourseDetails')}</span>
                        {c.alternateLink && (
                          <a
                            href={c.alternateLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="p-1 text-slate-400 hover:text-white rounded-lg"
                            title={t('ws.classroom.openInClassroom')}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#262935]">
                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCourse(null);
                        setCoursework([]);
                        setAnnouncements([]);
                      }}
                      className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1 mb-1 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>{t('ws.classroom.backToCourses')}</span>
                    </button>
                    <h3 className="text-lg font-bold text-white">{selectedCourse.name}</h3>
                    {selectedCourse.section && (
                      <p className="text-xs text-slate-400">{selectedCourse.section}</p>
                    )}
                  </div>
                  {selectedCourse.alternateLink && (
                    <a
                      href={selectedCourse.alternateLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-xl bg-[#151821] border border-[#262935] text-xs text-slate-200 hover:text-white inline-flex items-center gap-1.5"
                    >
                      <span>{t('ws.classroom.openClassroomBtn')}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>

                {loading ? (
                  <div className="flex items-center justify-center py-12 text-slate-400 gap-2 text-xs">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>{t('ws.classroom.loadingDetails')}</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Coursework */}
                    <section className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="font-bold text-sm text-white flex items-center gap-2">
                          <ClipboardList className="w-4 h-4 text-emerald-400" />
                          <span>{t('ws.classroom.courseworkHeading', { count: coursework.length })}</span>
                        </h4>
                      </div>
                      {coursework.length === 0 ? (
                        <p className="text-xs text-slate-500 py-4 text-center">
                          {t('ws.classroom.noCoursework')}
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {coursework.map((cw) => {
                            const formattedDue = formatDueDate(cw.dueDate);
                            return (
                              <li
                                key={cw.id}
                                className="p-3 rounded-xl bg-[#08090C] border border-[#262935] space-y-1.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <span className="text-xs font-semibold text-white">{cw.title}</span>
                                  {cw.alternateLink && (
                                    <a
                                      href={cw.alternateLink}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-slate-400 hover:text-white shrink-0"
                                      title={t('ws.classroom.openAssignment')}
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" />
                                    </a>
                                  )}
                                </div>
                                {cw.description && (
                                  <p className="text-[11px] text-slate-400 line-clamp-2">{cw.description}</p>
                                )}
                                {formattedDue && (
                                  <div className="inline-flex items-center gap-1 text-[10px] text-amber-300 font-medium">
                                    <Calendar className="w-3 h-3" />
                                    <span>{t('ws.common.dueDateLabel', { date: formattedDue })}</span>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </section>

                    {/* Announcements */}
                    <section className="p-4 rounded-2xl bg-[#111318] border border-[#262935] space-y-3">
                      <h4 className="font-bold text-sm text-white flex items-center gap-2">
                        <Megaphone className="w-4 h-4 text-sky-400" />
                        <span>{t('ws.classroom.announcementsHeading', { count: announcements.length })}</span>
                      </h4>
                      {announcements.length === 0 ? (
                        <p className="text-xs text-slate-500 py-4 text-center">
                          {t('ws.classroom.noAnnouncements')}
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {announcements.map((a) => (
                            <li
                              key={a.id}
                              className="p-3 rounded-xl bg-[#08090C] border border-[#262935] flex items-start justify-between gap-2"
                            >
                              <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
                                {a.text || t('ws.classroom.noAnnouncementText')}
                              </p>
                              {a.alternateLink && (
                                <a
                                  href={a.alternateLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-slate-400 hover:text-white shrink-0 mt-0.5"
                                  title={t('ws.classroom.openAnnouncement')}
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
