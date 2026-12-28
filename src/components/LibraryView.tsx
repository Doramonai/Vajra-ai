/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified User Library View:
 * Displays all generated/edited images, Development Labs apps/code/slides,
 * uploaded documents & files, and key Q&A responses along with their original
 * inputs (prompts, source photos, filenames).
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Search,
  Image as ImageIcon,
  Code2,
  FileText,
  MessageSquareText,
  Trash2,
  Copy,
  Check,
  Download,
  Rocket,
  Wand2,
  ExternalLink,
  X,
  FolderOpen,
  Sparkles,
  Layers,
} from 'lucide-react';
import { DevLabDraftPayload, LibraryItem, LibraryItemType, ThemeAccent } from '../types';
import {
  clearLibraryItems,
  deleteLibraryItem,
  loadLibraryItems,
  TATTVA_LIBRARY_UPDATED_EVENT,
} from '../lib/libraryStore';
import { useDebounce } from '../hooks/useDebounce';
import { triggerBlobDownload } from '../utils/fileDownload';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/types';

interface LibraryViewProps {
  themeAccent: ThemeAccent;
  onBack: () => void;
  onOpenInDevLab: (draft: DevLabDraftPayload) => void;
  onOpenImageInChat: (imageUrl: string, suggestedPrompt?: string) => void;
  onAskInChat: (prompt: string) => void;
}

const FILTER_TABS: Array<{ id: 'all' | LibraryItemType; labelKey: TranslationKey; icon: React.ReactNode }> = [
  { id: 'all', labelKey: 'library.filterAll', icon: <Layers className="w-3.5 h-3.5" /> },
  { id: 'image', labelKey: 'library.filterImages', icon: <ImageIcon className="w-3.5 h-3.5 text-violet-400" /> },
  { id: 'code_app', labelKey: 'library.filterApps', icon: <Code2 className="w-3.5 h-3.5 text-emerald-400" /> },
  { id: 'file', labelKey: 'library.filterFiles', icon: <FileText className="w-3.5 h-3.5 text-cyan-400" /> },
  { id: 'answer', labelKey: 'library.filterAnswers', icon: <MessageSquareText className="w-3.5 h-3.5 text-amber-400" /> },
];

export const LibraryView: React.FC<LibraryViewProps> = ({
  themeAccent,
  onBack,
  onOpenInDevLab,
  onOpenImageInChat,
  onAskInChat,
}) => {
  const { t, uiLanguage } = useI18n();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<'all' | LibraryItemType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedQuery = useDebounce(searchQuery, 180);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [lightboxItem, setLightboxItem] = useState<LibraryItem | null>(null);

  const refreshItems = async () => {
    const loaded = await loadLibraryItems();
    setItems(loaded);
    setIsLoading(false);
  };

  useEffect(() => {
    refreshItems();
    const onUpdated = () => {
      refreshItems();
    };
    window.addEventListener(TATTVA_LIBRARY_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(TATTVA_LIBRARY_UPDATED_EVENT, onUpdated);
  }, []);

  const counts = useMemo(() => {
    const tally = { all: items.length, image: 0, code_app: 0, file: 0, answer: 0 };
    for (const item of items) {
      if (item.type in tally) {
        tally[item.type] += 1;
      }
    }
    return tally;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (activeFilter !== 'all' && item.type !== activeFilter) return false;
      if (!q) return true;
      const haystack = [
        item.title,
        item.prompt,
        item.inputSummary,
        item.fileName,
        item.outputText,
        item.modelName,
        item.provider,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [items, activeFilter, debouncedQuery]);

  const handleCopy = async (id: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadImage = async (item: LibraryItem) => {
    if (!item.imageUrl) return;
    const slug = (item.title || 'tattva_image').toLowerCase().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
    try {
      if (item.imageUrl.startsWith('data:')) {
        const res = await fetch(item.imageUrl);
        const blob = await res.blob();
        triggerBlobDownload(blob, `${slug || 'tattva_image'}.png`);
      } else {
        const res = await fetch(item.imageUrl);
        const blob = await res.blob();
        triggerBlobDownload(blob, `${slug || 'tattva_image'}.png`);
      }
    } catch {
      // fallback invisible link click without window.open
      const a = document.createElement('a');
      a.href = item.imageUrl;
      a.download = `${slug || 'tattva_image'}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  const handleDownloadAppHtml = (item: LibraryItem) => {
    const html = item.previewHtml || item.rawCode || item.outputText || '';
    if (!html) return;
    const slug = (item.title || 'tattva_app').toLowerCase().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    triggerBlobDownload(blob, `${slug || 'tattva_app'}.html`);
  };

  const handleDelete = async (id: string) => {
    const updated = await deleteLibraryItem(id);
    setItems(updated);
    if (lightboxItem?.id === id) setLightboxItem(null);
  };

  const handleClearAll = async () => {
    await clearLibraryItems();
    setItems([]);
    setConfirmClearAll(false);
    setLightboxItem(null);
  };

  const accentBadge = {
    violet: 'border-violet-500/40 bg-violet-950/50 text-violet-300',
    amber: 'border-amber-500/40 bg-amber-950/50 text-amber-300',
    cyan: 'border-cyan-500/40 bg-cyan-950/50 text-cyan-300',
    emerald: 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300',
  }[themeAccent];

  return (
    <div className="h-[100dvh] bg-[#08090C] text-slate-100 flex flex-col overflow-hidden font-sans">
      {/* Pinned Top Bar */}
      <header className="shrink-0 px-3 sm:px-5 py-3 border-b border-[#262935] bg-[#0b0d13]/95 backdrop-blur-md flex flex-wrap items-center justify-between gap-2.5 z-20 safe-top">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[44px] px-3 rounded-xl bg-[#111318] border border-[#262935] text-slate-300 hover:text-white hover:border-slate-500 transition-colors flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">{t('library.backToChat')}</span>
          </button>

          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#131620] border border-[#262935] flex items-center justify-center shrink-0">
              <FolderOpen className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-white truncate">
                  {t('library.title')}
                </h1>
                <span className={`text-[10px] font-mono px-2 py-0.5 rounded-md border ${accentBadge}`}>
                  {t('library.itemCount', { count: items.length })}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate hidden sm:block">
                {t('library.subtitle')}
              </p>
            </div>
          </div>
        </div>

        {/* Search & Clear Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {items.length > 0 && (
            confirmClearAll ? (
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs">
                <span className="text-rose-200 font-medium">{t('library.clearConfirm')}</span>
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] cursor-pointer"
                >
                  {t('common.yes')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2 py-1 rounded-lg bg-[#111318] text-slate-300 hover:text-white text-[11px] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="min-h-[40px] px-3 rounded-xl bg-[#111318] border border-[#262935] hover:border-rose-500/40 text-slate-300 hover:text-rose-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('library.clearAll')}</span>
              </button>
            )
          )}
        </div>
      </header>

      {/* Scrollable Main Container */}
      <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y w-full">
        <div className="max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-5 pb-16">
          {/* Search Bar + Filter Bar */}
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
              {FILTER_TABS.map((tab) => {
                const active = activeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveFilter(tab.id)}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1a1f2e] border-slate-500 text-white shadow-sm'
                        : 'bg-[#111318] border-[#262935] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.icon}
                    <span>{t(tab.labelKey)}</span>
                    <span className="text-[10px] font-mono text-slate-500">
                      ({counts[tab.id]})
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="relative sm:w-72">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('library.searchPlaceholder')}
                className="w-full min-h-[42px] pl-9 pr-8 py-2 rounded-xl bg-[#111318] border border-[#262935] focus:border-slate-500 focus:outline-none text-xs text-slate-100 placeholder-slate-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Grid / Empty State */}
          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3].map((idx) => (
                <div key={idx} className="h-56 rounded-2xl bg-[#111318] border border-[#262935] skeleton-shimmer" />
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-2xl bg-[#111318] border border-[#262935] p-8 sm:p-12 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-[#161a24] border border-[#262935] flex items-center justify-center">
                <Sparkles className="w-6 h-6 text-cyan-400" />
              </div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                {items.length === 0
                  ? t('library.emptyTitle')
                  : t('library.noMatchTitle')}
              </h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                {items.length === 0
                  ? t('library.emptyDesc')
                  : t('library.noMatchDesc')}
              </p>
              <button
                type="button"
                onClick={onBack}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t('library.goToChat')}</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredItems.map((item) => {
                const dateLabel = (() => {
                  try {
                    return new Date(item.createdAt).toLocaleString(uiLanguage === 'hi' ? 'hi-IN' : uiLanguage, {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                  } catch {
                    return '';
                  }
                })();

                const typeMeta = {
                  image: {
                    label: item.isEditedImage ? t('library.typeEditedImage') : t('library.typeImage'),
                    cls: 'text-violet-300 bg-violet-950/60 border-violet-500/30',
                  },
                  code_app: {
                    label: item.target === 'slides' ? 'Slides Deck' : item.target === 'mobile_apk' ? 'APK App' : t('library.typeCodeApp'),
                    cls: 'text-emerald-300 bg-emerald-950/60 border-emerald-500/30',
                  },
                  file: {
                    label: t('library.typeFile'),
                    cls: 'text-cyan-300 bg-cyan-950/60 border-cyan-500/30',
                  },
                  answer: {
                    label: t('library.typeAnswer'),
                    cls: 'text-amber-300 bg-amber-950/60 border-amber-500/30',
                  },
                }[item.type];

                return (
                  <article
                    key={item.id}
                    className="rounded-2xl bg-[#111318] border border-[#262935] flex flex-col overflow-hidden hover:border-slate-600/80 transition-colors"
                  >
                    {/* Card Header */}
                    <div className="px-3.5 py-2.5 border-b border-[#202430] bg-[#0d1016] flex items-center justify-between gap-2">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${typeMeta.cls}`}>
                        {typeMeta.label}
                      </span>
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-mono">
                        <span>{dateLabel}</span>
                        <button
                          type="button"
                          onClick={() => handleDelete(item.id)}
                          className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-950/30 cursor-pointer transition-colors"
                          title={t('library.deleteItemTitle')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Visual Output Section */}
                    {item.type === 'image' && item.imageUrl && (
                      <div className="relative bg-[#08090C] aspect-[4/3] overflow-hidden border-b border-[#202430]">
                        <img
                          src={item.imageUrl}
                          alt={item.title}
                          onClick={() => setLightboxItem(item)}
                          className="w-full h-full object-cover cursor-pointer hover:scale-[1.02] transition-transform duration-300"
                        />
                        {item.sourceImageUri && (
                          <div className="absolute bottom-2 left-2 flex items-center gap-1.5 p-1 rounded-lg bg-black/75 border border-white/15 backdrop-blur-sm">
                            <img
                              src={item.sourceImageUri}
                              alt="Input photo"
                              className="w-8 h-8 rounded object-cover"
                            />
                            <span className="text-[9px] text-slate-200 pr-1 font-medium">{t('library.originalPhoto')}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Body: Title + Input + Output Summary */}
                    <div className="p-3.5 flex-1 flex flex-col gap-2.5">
                      <div>
                        <h3 className="text-xs font-bold text-white line-clamp-1">{item.title}</h3>
                        {(item.modelName || item.provider) && (
                          <p className="text-[10px] text-slate-500 font-mono truncate mt-0.5">
                            {[item.provider, item.modelName].filter(Boolean).join(' • ')}
                          </p>
                        )}
                      </div>

                      {/* Input Prompt / File Block */}
                      <div className="rounded-xl bg-[#0a0c11] border border-[#1f2330] p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                            {t('library.inputLabel')}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(`in-${item.id}`, item.prompt)}
                            className="text-[10px] text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
                          >
                            {copiedId === `in-${item.id}` ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span className="text-emerald-400">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-300 line-clamp-2 leading-relaxed">
                          {item.fileName ? `📄 ${item.fileName}${item.prompt !== item.fileName ? ` — ${item.prompt}` : ''}` : item.prompt}
                        </p>
                      </div>

                      {/* Output Preview Text (for code_app, file, answer) */}
                      {(item.outputText || item.inputSummary || (item.files && item.files.length > 0)) && (
                        <div className="rounded-xl bg-[#0d1017] border border-[#1f2330] p-2.5 space-y-1 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                              {t('library.outputLabel')}
                            </span>
                            {item.outputText && (
                              <button
                                type="button"
                                onClick={() => handleCopy(`out-${item.id}`, item.outputText || '')}
                                className="text-[10px] text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
                              >
                                {copiedId === `out-${item.id}` ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-400" />
                                    <span className="text-emerald-400">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                          {item.files && item.files.length > 0 && (
                            <p className="text-[10px] font-mono text-emerald-300 truncate">
                              📁 {item.files.map((f) => f.path).join(', ')}
                            </p>
                          )}
                          {(item.outputText || item.inputSummary) && (
                            <p className="text-[11px] text-slate-300 line-clamp-3 leading-relaxed">
                              {item.outputText || item.inputSummary}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Card Footer Actions */}
                      <div className="pt-1 flex flex-wrap items-center gap-1.5 mt-auto">
                        {item.type === 'image' && item.imageUrl && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleDownloadImage(item)}
                              className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-[#161a24] border border-[#2a3040] hover:border-slate-500 text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{t('library.download')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenImageInChat(item.imageUrl!, item.prompt)}
                              className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-violet-950/60 border border-violet-500/40 hover:bg-violet-900/60 text-violet-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Wand2 className="w-3.5 h-3.5" />
                              <span>{t('library.reEdit')}</span>
                            </button>
                          </>
                        )}

                        {item.type === 'code_app' && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onOpenInDevLab({
                                  title: item.title,
                                  prompt: item.prompt,
                                  target: item.target || 'web_app',
                                  previewHtml: item.previewHtml,
                                  rawContent: item.previewHtml || item.rawCode || item.files?.[0]?.content || '',
                                  language: item.language || 'html',
                                  files: item.files,
                                  slides: item.slides,
                                })
                              }
                              className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-emerald-950/70 border border-emerald-500/40 hover:bg-emerald-900/70 text-emerald-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <Rocket className="w-3.5 h-3.5" />
                              <span>{t('library.openInDevLab')}</span>
                            </button>
                            {(item.previewHtml || item.rawCode) && (
                              <button
                                type="button"
                                onClick={() => handleDownloadAppHtml(item)}
                                className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-[#161a24] border border-[#2a3040] hover:border-slate-500 text-slate-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>.HTML</span>
                              </button>
                            )}
                          </>
                        )}

                        {(item.type === 'file' || item.type === 'answer') && (
                          <button
                            type="button"
                            onClick={() =>
                              onAskInChat(
                                item.type === 'file'
                                  ? t('library.askAboutFilePrompt', { file: item.fileName || item.title })
                                  : item.prompt
                              )
                            }
                            className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-cyan-950/60 border border-cyan-500/40 hover:bg-cyan-900/60 text-cyan-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>{t('library.askInChat')}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Lightbox Modal for Fullscreen Library Image Inspection */}
      {lightboxItem && lightboxItem.imageUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="max-w-3xl w-full bg-[#111318] border border-[#262935] rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#262935] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-white truncate">{lightboxItem.title}</h4>
                <p className="text-[11px] text-slate-400 truncate">{lightboxItem.prompt}</p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxItem(null)}
                className="p-2 rounded-xl bg-[#161a24] text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-[#08090C] flex items-center justify-center max-h-[70vh] overflow-auto">
              <img
                src={lightboxItem.imageUrl}
                alt={lightboxItem.title}
                className="max-w-full max-h-[65vh] object-contain rounded-xl"
              />
            </div>
            <div className="px-4 py-3 border-t border-[#262935] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => handleDownloadImage(lightboxItem)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#161a24] border border-[#262935] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{t('library.download')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const url = lightboxItem.imageUrl!;
                  const prompt = lightboxItem.prompt;
                  setLightboxItem(null);
                  onOpenImageInChat(url, prompt);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Wand2 className="w-4 h-4" />
                <span>{t('library.editInChat')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
