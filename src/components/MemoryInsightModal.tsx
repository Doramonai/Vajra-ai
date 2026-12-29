/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Brain,
  Search,
  X,
  Sparkles,
  Clock,
  Database,
  ArrowRight,
  MessageSquare,
  Check,
  Zap,
  Download,
  Loader2,
  Pin,
  Trash2,
  Pencil,
} from 'lucide-react';
import { ThemeAccent } from '../types';
import { getFirebaseAuthHeaders } from '../lib/firebase';
import { apiUrl } from '../lib/apiBase';
import { downloadFromApi } from '../utils/fileDownload';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';
import { useI18n } from '../i18n';

interface MemoryItem {
  id: string;
  role: string;
  text: string;
  createdAt: string;
  sessionId?: string;
  pinned?: boolean;
}

interface MemoryInsightModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent: ThemeAccent;
  appName?: string;
  onInsertIntoPrompt?: (text: string) => void;
}

export const MemoryInsightModal: React.FC<MemoryInsightModalProps> = ({
  isOpen,
  onClose,
  themeAccent,
  appName,
  onInsertIntoPrompt,
}) => {
  const brand = resolveActiveBrandIdentity(appName);
  const { t } = useI18n();
  const [searchTopic, setSearchTopic] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [summary, setSummary] = useState('');
  const [results, setResults] = useState<MemoryItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [externalChromaWarning, setExternalChromaWarning] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [busyMemoryId, setBusyMemoryId] = useState<string | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const downloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const quickTopics = [
    'Chroma Vector DB',
    'Google Workspace',
    brand.liveName,
    'Email & Docs',
    'Code',
  ];

  const accentStyles = {
    violet: {
      iconBadge: 'bg-violet-950/80 border-violet-500/40 text-violet-400',
      inputFocus: 'focus:border-violet-500/60',
      btn: 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white',
      chipActive: 'bg-violet-950 text-violet-200 border-violet-500/60',
      summaryCard: 'border-violet-500/30',
      accentText: 'text-violet-300',
      dot: 'bg-violet-400',
    },
    amber: {
      iconBadge: 'bg-orange-950/80 border-orange-500/40 text-orange-400',
      inputFocus: 'focus:border-orange-500/60',
      btn: 'bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white',
      chipActive: 'bg-orange-950 text-orange-200 border-orange-500/60',
      summaryCard: 'border-orange-500/30',
      accentText: 'text-orange-300',
      dot: 'bg-orange-400',
    },
    cyan: {
      iconBadge: 'bg-cyan-950/80 border-cyan-500/40 text-cyan-400',
      inputFocus: 'focus:border-cyan-500/60',
      btn: 'bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-slate-950 font-bold',
      chipActive: 'bg-cyan-950 text-cyan-200 border-cyan-500/60',
      summaryCard: 'border-cyan-500/30',
      accentText: 'text-cyan-300',
      dot: 'bg-cyan-400',
    },
    emerald: {
      iconBadge: 'bg-emerald-950/80 border-emerald-500/40 text-emerald-400',
      inputFocus: 'focus:border-emerald-500/60',
      btn: 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white',
      chipActive: 'bg-emerald-950 text-emerald-200 border-emerald-500/60',
      summaryCard: 'border-emerald-500/30',
      accentText: 'text-emerald-300',
      dot: 'bg-emerald-400',
    },
  }[themeAccent];

  useEffect(() => {
    if (isOpen) {
      handleSearchMemory('');
    } else {
      searchAbortRef.current?.abort();
    }
    return () => {
      searchAbortRef.current?.abort();
    };
  }, [isOpen]);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      if (downloadTimerRef.current) clearTimeout(downloadTimerRef.current);
    };
  }, []);

  const handleSearchMemory = async (topic: string) => {
    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;

    setIsSearching(true);
    setSearchError(null);
    setSearchTopic(topic);

    try {
      const fbHeaders = await getFirebaseAuthHeaders();
      const res = await fetch(apiUrl('/api/memory/search'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...fbHeaders,
        },
        body: JSON.stringify({ topic }),
        signal: ctrl.signal,
      });

      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (data.ok) {
        setSummary(data.summary || '');
        setResults(Array.isArray(data.items) ? data.items : []);
        setExternalChromaWarning(typeof data.externalChromaWarning === 'string' && data.externalChromaWarning ? data.externalChromaWarning : null);
      } else {
        setSearchError(data.error || 'Chroma Vector DB search failed');
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setSearchError(err?.message || 'Memory search connection error');
      console.warn('Memory search error:', err);
    } finally {
      if (searchAbortRef.current === ctrl) {
        setIsSearching(false);
      }
    }
  };

  const handleTogglePin = async (item: MemoryItem) => {
    setBusyMemoryId(item.id);
    setSearchError(null);
    try {
      const fbHeaders = await getFirebaseAuthHeaders();
      const nextPinned = !Boolean(item.pinned);
      const res = await fetch(apiUrl(`/api/memory/${encodeURIComponent(item.id)}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...fbHeaders },
        body: JSON.stringify({ pinned: nextPinned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setSearchError(data.error || t('memoryModal.pinError'));
        return;
      }
      setResults((prev) =>
        prev
          .map((m) => (m.id === item.id ? { ...m, pinned: nextPinned } : m))
          .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
      );
    } catch (err: any) {
      setSearchError(err?.message || 'Pin update failed');
    } finally {
      setBusyMemoryId(null);
    }
  };

  const handleSaveEdit = async (itemId: string) => {
    const trimmed = editingText.trim();
    if (!trimmed) return;
    setBusyMemoryId(itemId);
    setSearchError(null);
    try {
      const fbHeaders = await getFirebaseAuthHeaders();
      const res = await fetch(apiUrl(`/api/memory/${encodeURIComponent(itemId)}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...fbHeaders },
        body: JSON.stringify({ text: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setSearchError(data.error || t('memoryModal.updateError'));
        return;
      }
      setResults((prev) => prev.map((m) => (m.id === itemId ? { ...m, text: trimmed } : m)));
      setEditingId(null);
      setEditingText('');
    } catch (err: any) {
      setSearchError(err?.message || 'Memory edit failed');
    } finally {
      setBusyMemoryId(null);
    }
  };

  const handleDeleteMemory = async (itemId: string) => {
    setBusyMemoryId(itemId);
    setSearchError(null);
    try {
      const fbHeaders = await getFirebaseAuthHeaders();
      const res = await fetch(apiUrl(`/api/memory/${encodeURIComponent(itemId)}`), {
        method: 'DELETE',
        headers: { ...fbHeaders },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setSearchError(data.error || t('memoryModal.deleteError'));
        return;
      }
      setResults((prev) => prev.filter((m) => m.id !== itemId));
    } catch (err: any) {
      setSearchError(err?.message || 'Memory delete failed');
    } finally {
      setBusyMemoryId(null);
    }
  };

  const handleDownloadBackup = async (kind: 'snapshot' | 'primary' | 'backup') => {
    const endpoint =
      kind === 'snapshot'
        ? '/api/chroma/backup'
        : kind === 'primary'
        ? '/api/chroma/file/primary'
        : '/api/chroma/file/backup';
    const fallbackName =
      kind === 'snapshot'
        ? `mitra-chroma-backup-${Date.now()}.json`
        : kind === 'primary'
        ? 'mitra-chroma-vector-store.json'
        : 'mitra-chroma-vector-store.bak.json';

    setIsDownloading(true);
    const fbHeaders = await getFirebaseAuthHeaders();
    const out = await downloadFromApi(endpoint, fallbackName, fbHeaders);
    setIsDownloading(false);
    setDownloadMsg(out.ok ? t('memoryModal.downloadComplete', { filename: out.filename }) : `⚠️ ${out.error || t('memoryModal.downloadFailed')}`);
    if (downloadTimerRef.current) clearTimeout(downloadTimerRef.current);
    downloadTimerRef.current = setTimeout(() => setDownloadMsg(null), 4500);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-fadeIn font-sans">
      <div className="relative w-full max-w-2xl bg-[#0c0e14] border border-[#262935] rounded-3xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden">
        {/* Header */}
        <div className="p-4 border-b border-[#262935] flex items-center justify-between bg-[#111318]">
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-xl border ${accentStyles.iconBadge}`}>
              <Brain className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-display font-bold text-sm text-white">
                  {t('memoryModal.title')}
                </h3>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-500/40 flex items-center gap-1">
                  <Database className="w-2.5 h-2.5 text-cyan-400" />
                  Chroma Vector RAG Active
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {t('memoryModal.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleDownloadBackup('snapshot')}
              disabled={isDownloading}
              className="px-2.5 py-1.5 rounded-xl bg-cyan-950/90 border border-cyan-500/40 text-cyan-200 hover:bg-cyan-900 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              title="Download Chroma Vector DB JSON"
            >
              {isDownloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Backup JSON</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
        {(downloadMsg || searchError || externalChromaWarning) && (
          <div className="divide-y divide-[#262935]">
            {(downloadMsg || searchError) && (
              <div className={`px-4 py-2 text-[11px] font-medium ${searchError ? 'bg-rose-950/60 text-rose-300' : 'bg-emerald-950/60 text-emerald-300'}`}>
                {searchError || downloadMsg}
              </div>
            )}
            {externalChromaWarning && (
              <div className="px-4 py-2 text-[11px] font-medium bg-amber-950/50 text-amber-200 border-b border-amber-500/30">
                {externalChromaWarning}
              </div>
            )}
          </div>
        )}

        {/* Topic Input Bar */}
        <div className="p-4 border-b border-[#262935] bg-[#08090C] space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSearchMemory(searchTopic);
            }}
            className="relative flex items-center"
          >
            <Search className="absolute left-3.5 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchTopic}
              onChange={(e) => setSearchTopic(e.target.value)}
              placeholder={t('memoryModal.searchPlaceholder')}
              className={`w-full pl-10 pr-24 py-2.5 rounded-2xl bg-[#111318] border border-[#262935] text-xs text-white placeholder-slate-500 focus:outline-none ${accentStyles.inputFocus} transition-colors`}
            />
            <button
              type="submit"
              disabled={isSearching}
              className={`absolute right-1.5 px-3 py-1.5 rounded-xl ${accentStyles.btn} font-semibold text-xs transition-all active:scale-95 disabled:opacity-50`}
            >
              {isSearching ? t('memoryModal.searching') : t('memoryModal.searchBtn')}
            </button>
          </form>

          {/* Quick Topic Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar pb-1">
            <span className="text-[10px] text-slate-500 font-mono whitespace-nowrap mr-1">
              {t('memoryModal.quickTopics')}
            </span>
            {quickTopics.map((top) => (
              <button
                key={top}
                onClick={() => handleSearchMemory(top)}
                className={`px-2.5 py-1 rounded-xl text-[11px] font-medium transition-all whitespace-nowrap border ${
                  searchTopic === top
                    ? accentStyles.chipActive
                    : 'bg-[#111318] text-slate-400 border-[#262935] hover:text-white'
                }`}
              >
                {top}
              </button>
            ))}
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-4 bg-[#08090C]">
          {/* Summary Insight Card */}
          {summary && (
            <div className="p-3.5 rounded-2xl bg-[#0f1117] border border-violet-500/30 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-violet-300">
                <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                <span>{t('memoryModal.summaryHeading')}</span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">{summary}</p>
            </div>
          )}

          {/* Search Results List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
              <span>{t('memoryModal.resultsHeading', { count: results.length })}</span>
              <span className="text-cyan-400">Semantic RAG Storage Active</span>
            </div>

            {isSearching && (
              <div className="py-12 flex flex-col items-center justify-center text-center space-y-2 text-slate-400">
                <Zap className="w-6 h-6 text-violet-400 animate-spin" />
                <span className="text-xs">{t('memoryModal.loadingMemories')}</span>
              </div>
            )}

            {!isSearching && results.length === 0 && (
              <div className="py-12 text-center text-slate-500 text-xs">
                {t('memoryModal.emptyMemories')}
              </div>
            )}

            {!isSearching &&
              results.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-2xl bg-[#0d0f14] border border-[#262935] hover:border-slate-700 transition-all space-y-2"
                >
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                    <span className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          item.role === 'user' ? 'bg-cyan-400' : 'bg-violet-400'
                        }`}
                      />
                      <span className="font-bold uppercase tracking-wider text-slate-300">
                        {item.role === 'user' ? t('memoryModal.roleYou') : t('memoryModal.roleAssistant', { brand: brand.fullName })}
                      </span>
                    </span>

                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-500" />
                      <span>{new Date(item.createdAt).toLocaleDateString()}</span>
                    </span>
                  </div>

                  {editingId === item.id ? (
                    <div className="space-y-2">
                      <textarea
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        rows={3}
                        className="w-full p-2 rounded-xl bg-[#111318] border border-violet-500/50 text-xs text-white focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setEditingText('');
                          }}
                          className="text-[10px] px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-slate-300"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busyMemoryId === item.id}
                          onClick={() => handleSaveEdit(item.id)}
                          className="text-[10px] px-2.5 py-1 rounded-xl bg-violet-600 text-white font-semibold disabled:opacity-50"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-200 leading-relaxed font-sans line-clamp-4">
                      {item.text}
                    </p>
                  )}

                  <div className="pt-1 flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyMemoryId === item.id}
                        onClick={() => handleTogglePin(item)}
                        className={`text-[10px] px-2 py-1 rounded-xl border flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 ${
                          item.pinned
                            ? 'bg-amber-950/60 border-amber-500/50 text-amber-300'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-amber-300'
                        }`}
                        title={item.pinned ? 'Unpin memory' : 'Pin memory'}
                      >
                        <Pin className="w-3 h-3" />
                        <span>{item.pinned ? 'Pinned' : 'Pin'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyMemoryId === item.id}
                        onClick={() => {
                          setEditingId(item.id);
                          setEditingText(item.text);
                        }}
                        className="text-[10px] px-2 py-1 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-cyan-300 flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                        title="Edit memory"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyMemoryId === item.id}
                        onClick={() => handleDeleteMemory(item.id)}
                        className="text-[10px] px-2 py-1 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-300 flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                        title="Delete memory"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>

                    {onInsertIntoPrompt && (
                      <button
                        onClick={() => {
                          onInsertIntoPrompt(t('memoryModal.recallPrompt', { text: item.text.slice(0, 150) }));
                          setCopiedId(item.id);
                          setTimeout(() => setCopiedId(null), 2000);
                        }}
                        className="text-[10px] px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-800 hover:border-violet-500/50 text-violet-300 flex items-center gap-1 transition-colors"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            <span>{t('memoryModal.addedToPrompt')}</span>
                          </>
                        ) : (
                          <>
                            <MessageSquare className="w-3 h-3" />
                            <span>{t('memoryModal.useInPrompt')}</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
};
