/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Presentation,
  Plus,
  RefreshCw,
  ExternalLink,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Layers,
  ChevronRight,
  ShieldAlert,
} from 'lucide-react';
import { ThemeAccent, ChatSession } from '../types';
import {
  SlidePresentationItem,
  SlideDraft,
  listSlidesPresentations,
  createPresentation,
  deletePresentation,
} from '../lib/googleSlides';
import { googleSignIn, getAccessToken, subscribeToAuth } from '../lib/googleDocs';
import { useI18n } from '../i18n';

interface GoogleSlidesManagerProps {
  themeAccent: ThemeAccent;
  onBack: () => void;
  sessions?: ChatSession[];
  currentSessionId?: string;
}

export const GoogleSlidesManager: React.FC<GoogleSlidesManagerProps> = ({
  themeAccent,
  onBack,
  sessions,
  currentSessionId,
}) => {
  const { t, uiLanguage } = useI18n();
  const dateLocale = uiLanguage === 'hi-Latn' ? 'en-IN' : uiLanguage || undefined;

  const premadeTemplates = useMemo<
    {
      id: string;
      name: string;
      desc: string;
      title: string;
      slides: SlideDraft[];
    }[]
  >(
    () => [
      {
        id: 'pitch_deck',
        name: t('ws.slides.tpl1Name'),
        desc: t('ws.slides.tpl1Desc'),
        title: t('ws.slides.tpl1DeckTitle'),
        slides: [
          {
            title: t('ws.slides.tpl1S1Title'),
            bullets: [t('ws.slides.tpl1S1B1'), t('ws.slides.tpl1S1B2'), t('ws.slides.tpl1S1B3')],
          },
          {
            title: t('ws.slides.tpl1S2Title'),
            bullets: [t('ws.slides.tpl1S2B1'), t('ws.slides.tpl1S2B2'), t('ws.slides.tpl1S2B3')],
          },
          {
            title: t('ws.slides.tpl1S3Title'),
            bullets: [t('ws.slides.tpl1S3B1'), t('ws.slides.tpl1S3B2'), t('ws.slides.tpl1S3B3')],
          },
          {
            title: t('ws.slides.tpl1S4Title'),
            bullets: [t('ws.slides.tpl1S4B1'), t('ws.slides.tpl1S4B2'), t('ws.slides.tpl1S4B3')],
          },
          {
            title: t('ws.slides.tpl1S5Title'),
            bullets: [t('ws.slides.tpl1S5B1'), t('ws.slides.tpl1S5B2'), t('ws.slides.tpl1S5B3')],
          },
        ],
      },
      {
        id: 'project_status',
        name: t('ws.slides.tpl2Name'),
        desc: t('ws.slides.tpl2Desc'),
        title: t('ws.slides.tpl2DeckTitle'),
        slides: [
          {
            title: t('ws.slides.tpl2S1Title'),
            bullets: [t('ws.slides.tpl2S1B1'), t('ws.slides.tpl2S1B2'), t('ws.slides.tpl2S1B3')],
          },
          {
            title: t('ws.slides.tpl2S2Title'),
            bullets: [t('ws.slides.tpl2S2B1'), t('ws.slides.tpl2S2B2'), t('ws.slides.tpl2S2B3')],
          },
          {
            title: t('ws.slides.tpl2S3Title'),
            bullets: [t('ws.slides.tpl2S3B1'), t('ws.slides.tpl2S3B2'), t('ws.slides.tpl2S3B3')],
          },
          {
            title: t('ws.slides.tpl2S4Title'),
            bullets: [t('ws.slides.tpl2S4B1'), t('ws.slides.tpl2S4B2'), t('ws.slides.tpl2S4B3')],
          },
        ],
      },
    ],
    [t]
  );

  const [activeTab, setActiveTab] = useState<'list' | 'create' | 'preview'>('list');
  const [presentations, setPresentations] = useState<SlidePresentationItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Deck Creation State
  const [deckTitle, setDeckTitle] = useState(() => t('ws.slides.defaultDeckTitle'));
  const [slides, setSlides] = useState<SlideDraft[]>(() => [
    {
      title: t('ws.slides.defaultS1Title'),
      bullets: [t('ws.slides.defaultS1B1'), t('ws.slides.defaultS1B2')],
    },
    {
      title: t('ws.slides.defaultS2Title'),
      bullets: [t('ws.slides.defaultS2B1'), t('ws.slides.defaultS2B2')],
    },
  ]);
  const [isCreating, setIsCreating] = useState(false);
  const [aiTopic, setAiTopic] = useState('');
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);

  // Destructive Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<SlidePresentationItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const accentStyles = {
    violet: {
      btn: 'bg-violet-600 hover:bg-violet-500 text-white shadow-violet-600/30',
      tabActive: 'bg-violet-600 text-white',
      badge: 'bg-violet-950/80 border-violet-500/40 text-violet-300',
      border: 'border-violet-500/40',
      accentText: 'text-violet-400',
    },
    amber: {
      btn: 'bg-orange-600 hover:bg-orange-500 text-white shadow-orange-600/30',
      tabActive: 'bg-orange-600 text-white',
      badge: 'bg-orange-950/80 border-orange-500/40 text-orange-300',
      border: 'border-orange-500/40',
      accentText: 'text-orange-400',
    },
    cyan: {
      btn: 'bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold shadow-cyan-600/30',
      tabActive: 'bg-cyan-500 text-slate-950 font-bold',
      badge: 'bg-cyan-950/80 border-cyan-500/40 text-cyan-300',
      border: 'border-cyan-500/40',
      accentText: 'text-cyan-400',
    },
    emerald: {
      btn: 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/30',
      tabActive: 'bg-emerald-600 text-white',
      badge: 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300',
      border: 'border-emerald-500/40',
      accentText: 'text-emerald-400',
    },
  }[themeAccent];

  // Auth Listener
  useEffect(() => {
    const unsubscribe = subscribeToAuth((token) => {
      const hasToken = Boolean(token);
      setIsAuthenticated(hasToken);
      if (hasToken) {
        loadPresentations();
      } else {
        setPresentations([]);
      }
    });
    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSignIn = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await googleSignIn();
      if (res?.accessToken) {
        setIsAuthenticated(true);
        loadPresentations();
      }
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.common.errSignIn'));
    } finally {
      setIsLoading(false);
    }
  };

  const loadPresentations = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        return;
      }
      const list = await listSlidesPresentations(token);
      setPresentations(list);
    } catch (err: any) {
      console.error('Error loading presentations:', err);
      setErrorMsg(err.message || t('ws.slides.errLoad'));
    } finally {
      setIsLoading(false);
    }
  };

  // Add / Remove slide
  const handleAddSlide = () => {
    setSlides([
      ...slides,
      {
        title: t('ws.slides.slideNumberLabel', { index: slides.length + 1 }),
        bullets: [t('ws.slides.defaultNewBullet')],
      },
    ]);
  };

  const handleRemoveSlide = (idx: number) => {
    setSlides(slides.filter((_, i) => i !== idx));
  };

  const handleUpdateSlide = (idx: number, updates: Partial<SlideDraft>) => {
    setSlides(slides.map((s, i) => (i === idx ? { ...s, ...updates } : s)));
  };

  // AI Generation from topic or active chat
  const handleAiGenerateDeck = () => {
    setIsGeneratingAi(true);
    setErrorMsg(null);

    try {
      let promptText = aiTopic.trim();
      if (!promptText && sessions && currentSessionId) {
        const cur = sessions.find((s) => s.id === currentSessionId);
        if (cur && cur.messages.length > 1) {
          const lastModelMsg = [...cur.messages].reverse().find((m) => m.role === 'model');
          if (lastModelMsg) {
            promptText = lastModelMsg.content.slice(0, 300);
          }
        }
      }

      if (!promptText) {
        promptText = t('ws.slides.aiDefaultTopic');
      }

      setDeckTitle(t('ws.slides.aiGeneratedTitle', { topic: promptText.slice(0, 35) }));
      const generatedSlides: SlideDraft[] = [
        {
          title: t('ws.slides.aiS1Title'),
          bullets: [
            t('ws.slides.aiS1B1', { topic: promptText.slice(0, 50) }),
            t('ws.slides.aiS1B2'),
            t('ws.slides.aiS1B3'),
          ],
        },
        {
          title: t('ws.slides.aiS2Title'),
          bullets: [t('ws.slides.aiS2B1'), t('ws.slides.aiS2B2'), t('ws.slides.aiS2B3')],
        },
        {
          title: t('ws.slides.aiS3Title'),
          bullets: [t('ws.slides.aiS3B1'), t('ws.slides.aiS3B2'), t('ws.slides.aiS3B3')],
        },
        {
          title: t('ws.slides.aiS4Title'),
          bullets: [t('ws.slides.aiS4B1'), t('ws.slides.aiS4B2'), t('ws.slides.aiS4B3')],
        },
      ];

      setSlides(generatedSlides);
      setSuccessMsg(t('ws.slides.aiGeneratedSuccess'));
      setTimeout(() => setSuccessMsg(null), 3500);
    } catch {
      setErrorMsg(t('ws.slides.errAiGenerate'));
    } finally {
      setIsGeneratingAi(false);
    }
  };

  // Create presentation via Slides API
  const handleCreatePresentation = async () => {
    if (!deckTitle.trim()) {
      setErrorMsg(t('ws.slides.errTitleRequired'));
      return;
    }
    if (slides.length === 0) {
      setErrorMsg(t('ws.slides.errMinSlide'));
      return;
    }

    setIsCreating(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) throw new Error(t('ws.common.errAuthRequired'));

      const created = await createPresentation(deckTitle, slides, token);
      setSuccessMsg(t('ws.slides.createdSuccess', { title: created.title }));
      await loadPresentations();
      setActiveTab('list');
    } catch (err: any) {
      console.error('Presentation creation error:', err);
      setErrorMsg(err.message || t('ws.slides.errCreate'));
    } finally {
      setIsCreating(false);
    }
  };

  // Delete presentation
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;

    setIsDeleting(true);
    setErrorMsg(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        setIsAuthenticated(false);
        return;
      }

      await deletePresentation(deleteTarget.id, token);
      setSuccessMsg(t('ws.slides.deletedSuccess', { name: deleteTarget.name }));
      setDeleteTarget(null);
      await loadPresentations();
    } catch (err: any) {
      setErrorMsg(err.message || t('ws.slides.errDelete'));
    } finally {
      setIsDeleting(false);
    }
  };

  const formatDateSafe = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString(dateLocale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return new Date(iso).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    }
  };

  return (
    <div className="min-h-screen bg-[#08090C] text-slate-100 flex flex-col font-sans">
      {/* Header Bar */}
      <header className="px-4 sm:px-6 py-3.5 border-b border-[#202330] bg-[#0c0e14]/95 backdrop-blur-md sticky top-0 z-20 flex items-center justify-between safe-top">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('ws.common.back')}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </button>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-amber-950/80 border border-amber-500/40 text-amber-400">
              <Presentation className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-bold text-sm sm:text-base text-white flex items-center gap-1.5">
                <span>{t('ws.slides.title')}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-500/30 font-mono">
                  {t('ws.slides.apiBadge')}
                </span>
              </h1>
              <p className="text-[11px] text-slate-400">
                {t('ws.slides.subtitle')}
              </p>
            </div>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center gap-1.5 bg-[#12141c] p-1 rounded-2xl border border-[#262935] text-xs">
          <button
            onClick={() => setActiveTab('list')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'list' ? accentStyles.tabActive : 'text-slate-400 hover:text-white'
            }`}
          >
            <Presentation className="w-3.5 h-3.5" />
            <span>{t('ws.slides.tabMySlides', { count: presentations.length })}</span>
          </button>
          <button
            onClick={() => setActiveTab('create')}
            className={`px-3 py-1.5 rounded-xl font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'create' ? accentStyles.tabActive : 'text-slate-400 hover:text-white'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('ws.slides.tabNewPresentation')}</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-5">
        {/* Alerts */}
        {errorMsg && (
          <div className="p-3.5 rounded-2xl bg-rose-950/70 border border-rose-500/40 text-rose-300 text-xs flex items-center justify-between animate-fadeIn">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
            <button onClick={() => setErrorMsg(null)} className="text-slate-400 hover:text-white cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {successMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-xs flex items-center justify-between animate-fadeIn">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
            <button onClick={() => setSuccessMsg(null)} className="text-slate-400 hover:text-white cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {/* Not Authenticated Screen */}
        {isAuthenticated === false && (
          <div className="p-8 rounded-3xl bg-[#11131a] border border-[#262935] text-center space-y-4 max-w-lg mx-auto shadow-2xl">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-950/80 border border-amber-500/40 text-amber-400 flex items-center justify-center">
              <Presentation className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-white">{t('ws.common.connectTitle')}</h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                {t('ws.slides.connectDesc')}
              </p>
            </div>
            <button
              onClick={handleSignIn}
              disabled={isLoading}
              className={`px-6 py-3 rounded-2xl ${accentStyles.btn} text-xs font-bold flex items-center justify-center gap-2.5 mx-auto shadow-lg cursor-pointer transition-all active:scale-95 disabled:opacity-60`}
            >
              <span>{isLoading ? t('ws.common.authenticating') : t('ws.common.connectBtn')}</span>
            </button>
          </div>
        )}

        {/* TAB 1: PRESENTATIONS LIST */}
        {isAuthenticated !== false && activeTab === 'list' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-[#11131a] p-3.5 rounded-2xl border border-[#202330]">
              <div className="flex items-center gap-2">
                <Presentation className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-white">{t('ws.slides.driveListHeading')}</span>
                <span className="text-[10px] text-slate-500 font-mono">({presentations.length})</span>
              </div>
              <button
                onClick={loadPresentations}
                disabled={isLoading}
                className="p-1.5 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer flex items-center gap-1 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-amber-400' : ''}`} />
                <span className="hidden sm:inline">{t('ws.common.refresh')}</span>
              </button>
            </div>

            {isLoading && presentations.length === 0 ? (
              <div className="p-12 text-center text-slate-400 text-xs italic">
                {t('ws.slides.loadingList')}
              </div>
            ) : presentations.length === 0 ? (
              <div className="p-12 text-center rounded-3xl bg-[#11131a] border border-[#202330] space-y-3">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-950/60 border border-amber-500/30 flex items-center justify-center text-amber-300">
                  <Presentation className="w-6 h-6" />
                </div>
                <div className="text-sm font-semibold text-white">{t('ws.slides.emptyTitle')}</div>
                <p className="text-xs text-slate-400 max-w-sm mx-auto">
                  {t('ws.slides.emptyDesc')}
                </p>
                <button
                  onClick={() => setActiveTab('create')}
                  className={`px-4 py-2 rounded-xl ${accentStyles.btn} text-xs font-bold cursor-pointer transition-all`}
                >
                  {t('ws.slides.createNewBtn')}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {presentations.map((pres) => (
                  <div
                    key={pres.id}
                    className="p-4 rounded-2xl bg-[#11131a] border border-[#202330] hover:border-amber-500/40 transition-all flex flex-col justify-between group shadow-sm hover:shadow-lg"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="p-2 rounded-xl bg-amber-950/60 border border-amber-500/30 text-amber-400 flex-shrink-0">
                            <Presentation className="w-4 h-4" />
                          </div>
                          <h3 className="font-bold text-xs text-white truncate" title={pres.name}>
                            {pres.name}
                          </h3>
                        </div>
                        <button
                          onClick={() => setDeleteTarget(pres)}
                          className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer flex-shrink-0"
                          title={t('ws.common.delete')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="text-[10px] text-slate-400 font-mono">
                        {t('ws.common.lastModified', { date: formatDateSafe(pres.modifiedTime) })}
                      </div>
                    </div>

                    <div className="pt-3.5 mt-3 border-t border-[#1a1d26] flex items-center justify-between gap-2">
                      <a
                        href={pres.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-xl bg-amber-950/50 hover:bg-amber-900/60 border border-amber-500/40 text-amber-300 text-[11px] font-semibold flex items-center gap-1.5 transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{t('ws.slides.openInSlides')}</span>
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: CREATE PRESENTATION */}
        {isAuthenticated !== false && activeTab === 'create' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              {/* Title Card */}
              <div className="p-5 rounded-3xl bg-[#11131a] border border-[#202330] space-y-3">
                <span className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                  {t('ws.slides.deckTitleLabel')}
                </span>
                <input
                  type="text"
                  value={deckTitle}
                  onChange={(e) => setDeckTitle(e.target.value)}
                  placeholder={t('ws.slides.deckTitlePlaceholder')}
                  className="w-full bg-[#08090C] border border-[#262935] focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none font-semibold"
                />
              </div>

              {/* Slides List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-amber-400" />
                    <span>{t('ws.slides.slidesListHeading', { count: slides.length })}</span>
                  </span>
                  <button
                    onClick={handleAddSlide}
                    className={`px-3 py-1.5 rounded-xl ${accentStyles.btn} text-xs font-bold flex items-center gap-1 cursor-pointer transition-all`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('ws.slides.addSlideBtn')}</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {slides.map((slide, sIdx) => (
                    <div
                      key={sIdx}
                      className="p-4 rounded-2xl bg-[#11131a] border border-[#262935] space-y-3 relative group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1">
                          <span className="w-6 h-6 rounded-lg bg-amber-950/80 border border-amber-500/40 text-amber-300 text-[10px] font-bold flex items-center justify-center">
                            {sIdx + 1}
                          </span>
                          <input
                            type="text"
                            value={slide.title}
                            onChange={(e) => handleUpdateSlide(sIdx, { title: e.target.value })}
                            placeholder={t('ws.slides.slideTitlePlaceholder', { index: sIdx + 1 })}
                            className="flex-1 bg-[#08090C] border border-[#202330] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none"
                          />
                        </div>
                        {slides.length > 1 && (
                          <button
                            onClick={() => handleRemoveSlide(sIdx)}
                            className="p-1 text-slate-500 hover:text-rose-400 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* Bullets text area */}
                      <div className="pl-8 space-y-1">
                        <label className="text-[10px] text-slate-400">{t('ws.slides.bulletsLabel')}</label>
                        <textarea
                          rows={3}
                          value={slide.bullets.join('\n')}
                          onChange={(e) =>
                            handleUpdateSlide(sIdx, {
                              bullets: e.target.value.split('\n').filter((b) => b.trim().length > 0),
                            })
                          }
                          placeholder={t('ws.slides.bulletsPlaceholder')}
                          className="w-full bg-[#08090C] border border-[#202330] rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none resize-none font-mono"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Submit Button */}
              <button
                onClick={handleCreatePresentation}
                disabled={isCreating}
                className={`w-full py-3.5 rounded-2xl ${accentStyles.btn} font-bold text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer transition-all active:scale-95 disabled:opacity-50`}
              >
                <Presentation className="w-4 h-4" />
                <span>{isCreating ? t('ws.slides.creatingDeck') : t('ws.slides.createDeckBtn')}</span>
              </button>
            </div>

            {/* Right Col: AI & Templates */}
            <div className="space-y-4">
              {/* AI Generator */}
              <div className="p-4 rounded-3xl bg-[#11131a] border border-[#262935] space-y-3">
                <div className="flex items-center gap-2 text-amber-300 font-bold text-xs">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>{t('ws.slides.aiGeneratorTitle')}</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {t('ws.slides.aiGeneratorDesc')}
                </p>
                <input
                  type="text"
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder={t('ws.slides.aiTopicPlaceholder')}
                  className="w-full bg-[#08090C] border border-[#202330] rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                />
                <button
                  onClick={handleAiGenerateDeck}
                  disabled={isGeneratingAi}
                  className="w-full py-2.5 rounded-xl bg-amber-950/80 hover:bg-amber-900 border border-amber-500/40 text-amber-300 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isGeneratingAi ? t('ws.slides.aiGenerating') : t('ws.slides.aiGenerateBtn')}</span>
                </button>
              </div>

              {/* Templates */}
              <div className="p-4 rounded-3xl bg-[#11131a] border border-[#262935] space-y-3">
                <div className="flex items-center gap-2 text-white font-bold text-xs">
                  <Layers className="w-4 h-4 text-amber-400" />
                  <span>{t('ws.slides.readyTemplatesHeading')}</span>
                </div>
                <div className="space-y-2">
                  {premadeTemplates.map((tpl) => (
                    <button
                      key={tpl.id}
                      onClick={() => {
                        setDeckTitle(tpl.title);
                        setSlides(tpl.slides);
                        setSuccessMsg(t('ws.slides.templateApplied', { name: tpl.name }));
                        setTimeout(() => setSuccessMsg(null), 3000);
                      }}
                      className="w-full p-2.5 rounded-xl bg-[#08090C] border border-[#202330] hover:border-amber-500/40 text-left transition-all cursor-pointer group space-y-1"
                    >
                      <div className="font-semibold text-xs text-slate-200 group-hover:text-amber-300 flex items-center justify-between">
                        <span>{tpl.name}</span>
                        <ChevronRight className="w-3 h-3 text-slate-500 group-hover:text-amber-400" />
                      </div>
                      <div className="text-[10px] text-slate-500 line-clamp-1">{tpl.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Mandatory Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#111318] border border-[#262935] rounded-3xl max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-rose-950/80 border border-rose-500/40 text-rose-400 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1.5">
              <h3 className="font-bold text-sm text-white">{t('ws.slides.deleteTitle')}</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                {t('ws.slides.deleteConfirmText', { name: deleteTarget.name })}
              </p>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-[#181a24] hover:bg-[#222533] text-xs font-semibold text-slate-300 transition-colors cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white transition-all cursor-pointer shadow-lg disabled:opacity-50"
              >
                {isDeleting ? t('ws.common.deleting') : t('ws.common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
