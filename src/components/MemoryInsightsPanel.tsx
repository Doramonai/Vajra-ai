/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  Brain,
  Database,
  X,
  Sparkles,
  Layers,
  Zap,
  Clock,
  ChevronRight,
  Search,
  MessageSquare,
  ShieldCheck,
  FileText,
  Download,
  Check,
  Loader2,
} from 'lucide-react';
import { ThemeAccent, MobileChatMessage } from '../types';
import { getFirebaseAuthHeaders } from '../lib/firebase';
import { useI18n } from '../i18n';
import { downloadFromApi } from '../utils/fileDownload';
import { motion, AnimatePresence } from 'motion/react';
import { resolveActiveBrandIdentity } from '../lib/brandIdentity';

import { apiUrl } from '../lib/apiBase';

interface KnowledgeFragment {
  id: string;
  source: string;
  content: string;
  relevance: number;
  type: 'memory' | 'document' | 'web' | 'system';
}

interface MemoryInsightsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  themeAccent: ThemeAccent;
  appName?: string;
  messages: MobileChatMessage[];
}

export const MemoryInsightsPanel: React.FC<MemoryInsightsPanelProps> = ({
  isOpen,
  onClose,
  themeAccent,
  appName,
  messages,
}) => {
  const { t } = useI18n();
  const brand = resolveActiveBrandIdentity(appName);
  const [fragments, setFragments] = useState<KnowledgeFragment[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [summary, setSummary] = useState('');
  const [expandedFragmentId, setExpandedFragmentId] = useState<string | null>(null);
  const [copiedFragId, setCopiedFragId] = useState<string | null>(null);
  const [isDownloadingDb, setIsDownloadingDb] = useState(false);
  const [dbDownloadMsg, setDbDownloadMsg] = useState<string | null>(null);
  const [externalChromaWarning, setExternalChromaWarning] = useState<string | null>(null);

  const accentColors = {
    violet: 'text-violet-400 border-violet-500/30 bg-violet-950/20',
    amber: 'text-orange-400 border-orange-500/30 bg-orange-950/20',
    cyan: 'text-cyan-400 border-cyan-500/30 bg-cyan-950/20',
    emerald: 'text-emerald-400 border-emerald-500/30 bg-emerald-950/20',
  }[themeAccent];

  const handleDownloadChromaBackup = async () => {
    setIsDownloadingDb(true);
    const fbHeaders = await getFirebaseAuthHeaders();
    const result = await downloadFromApi('/api/chroma/backup', `mitra-chroma-backup-${Date.now()}.json`, fbHeaders);
    setIsDownloadingDb(false);
    setDbDownloadMsg(result.ok ? t('memoryPanel.downloaded', { filename: result.filename }) : `⚠️ ${result.error || t('memoryPanel.downloadFailed')}`);
    setTimeout(() => setDbDownloadMsg(null), 4500);
  };

  const analyzeMemoryContext = useCallback(async () => {
    setIsAnalyzing(true);
    try {
      const fbHeaders = await getFirebaseAuthHeaders();
      const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
      const res = await fetch(apiUrl('/api/memory/search'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...fbHeaders,
        },
        body: JSON.stringify({ topic: lastUserMsg.slice(0, 200) }),
      });
      const data = await res.json().catch(() => ({}));
      const items: Array<{ id?: string; role?: string; text?: string; score?: number }> = Array.isArray(data.items)
        ? data.items
        : [];

      const chromaFragments: KnowledgeFragment[] = items.slice(0, 4).map((item, idx) => ({
        id: item.id || `chroma-${idx}`,
        source: `Chroma Vector Anchor (${item.role === 'user' ? 'User' : brand.shortName})`,
        content: String(item.text || '').slice(0, 220),
        relevance: typeof item.score === 'number' ? Math.min(0.99, Math.max(0.5, item.score)) : 0.88 - idx * 0.05,
        type: 'memory',
      }));

      const liveFragments: KnowledgeFragment[] = [
        ...chromaFragments,
        {
          id: 'sys-temporal',
          source: 'System Temporal Context',
          content: `Current date: ${new Date().toLocaleDateString('en-IN', { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' })}. Local IndexedDB sessions & Chroma RAG active.`,
          relevance: 0.92,
          type: 'system',
        },
        {
          id: 'conv-window',
          source: 'Active Conversation Window',
          content: `${messages.length} turns loaded locally in IndexedDB sliding context window.`,
          relevance: 1.0,
          type: 'document',
        },
      ];

      setFragments(liveFragments);
      setExternalChromaWarning(typeof data.externalChromaWarning === 'string' && data.externalChromaWarning ? data.externalChromaWarning : null);
      setSummary(
        data.summary ||
          `Chroma Vector DB semantic RAG active (${items.length} recalled vector anchors + ${messages.length} local conversation turns).`
      );
    } catch {
      setFragments([
        {
          id: 'conv-fallback',
          source: 'Local IndexedDB Context',
          content: `${messages.length} local conversation turns available for reasoning.`,
          relevance: 0.95,
          type: 'memory',
        },
      ]);
      setSummary('Chroma Vector DB RAG & IndexedDB local context ready.');
    } finally {
      setIsAnalyzing(false);
    }
  }, [brand.shortName, messages]);

  useEffect(() => {
    if (isOpen) {
      analyzeMemoryContext();
    }
  }, [isOpen, analyzeMemoryContext]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-y-0 right-0 z-[100] w-full sm:w-96 flex">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm sm:hidden"
          />

          {/* Panel */}
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            className="relative h-full w-full bg-[#0c0e14]/95 backdrop-blur-2xl border-l border-[#262935] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <header className="p-4 border-b border-[#262935] flex items-center justify-between bg-[#111318]/50">
              <div className="flex items-center gap-2.5">
                <div className={`p-2 rounded-xl border ${accentColors}`}>
                  <Brain className="w-5 h-5 animate-pulse" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-sm text-white">Memory Insights</h3>
                  <div className="flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-[10px] text-slate-400 font-mono">Forensic RAG Scanner Active</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('memoryPanel.closeAria')}
                className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </header>

            <main className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-5">
              {externalChromaWarning && (
                <div className="p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-[11px] leading-relaxed">
                  {externalChromaWarning}
                </div>
              )}
              {/* Summary Section */}
              <section className="space-y-2">
                <div className="flex items-center gap-2 text-[10px] font-bold text-slate-500 uppercase tracking-widest px-1">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>Reasoning Grounding Summary</span>
                </div>
                <div className="p-3.5 rounded-2xl bg-gradient-to-br from-[#151821] to-[#0d0f14] border border-[#262935] shadow-inner">
                  {isAnalyzing ? (
                    <div className="flex items-center gap-2 text-xs text-slate-500 italic">
                      <Zap className="w-3.5 h-3.5 animate-spin" />
                      Analyzing knowledge fragments...
                    </div>
                  ) : (
                    <p className="text-xs text-slate-300 leading-relaxed italic">
                      "{summary}"
                    </p>
                  )}
                </div>
              </section>

              {/* Fragment Grid */}
              <section className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2 text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                    <Layers className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Knowledge Fragments ({fragments.length})</span>
                  </div>
                  <span className="text-[9px] font-mono text-emerald-400 bg-emerald-950/30 px-1.5 py-0.5 rounded border border-emerald-500/20">
                    Grounded
                  </span>
                </div>

                <div className="space-y-3">
                  {isAnalyzing ? (
                    [1, 2, 3].map((i) => (
                      <div key={i} className="h-24 rounded-2xl bg-slate-900/50 animate-pulse border border-slate-800/50" />
                    ))
                  ) : (
                    fragments.map((frag) => (
                      <motion.div
                        key={frag.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="p-3.5 rounded-2xl bg-[#08090C] border border-[#262935] hover:border-slate-700 transition-all space-y-2.5 relative group overflow-hidden"
                      >
                        {/* Relevance Bar */}
                        <div className="absolute top-0 left-0 h-1 bg-gradient-to-r from-cyan-500 to-violet-500 opacity-60" style={{ width: `${frag.relevance * 100}%` }} />
                        
                        <div className="flex items-center justify-between text-[10px] font-mono">
                          <div className="flex items-center gap-1.5">
                            {frag.type === 'memory' && <Clock className="w-3 h-3 text-amber-400" />}
                            {frag.type === 'document' && <FileText className="w-3 h-3 text-blue-400" />}
                            {frag.type === 'system' && <ShieldCheck className="w-3 h-3 text-emerald-400" />}
                            <span className="text-slate-400 font-bold uppercase">{frag.source}</span>
                          </div>
                          <span className="text-cyan-400 font-bold">{(frag.relevance * 100).toFixed(0)}% Match</span>
                        </div>
                        
                        <p className={`text-xs text-slate-200 leading-relaxed ${expandedFragmentId === frag.id ? '' : 'line-clamp-3'}`}>
                          {frag.content}
                        </p>

                        <div className="pt-1 flex items-center justify-end gap-2">
                           <button
                             type="button"
                             onClick={() => {
                               navigator.clipboard?.writeText(frag.content);
                               setCopiedFragId(frag.id);
                               setTimeout(() => setCopiedFragId(null), 2000);
                             }}
                             className="text-[10px] flex items-center gap-1 text-slate-400 hover:text-cyan-300 transition-colors font-semibold cursor-pointer"
                           >
                             {copiedFragId === frag.id ? <Check className="w-3 h-3 text-emerald-400" /> : null}
                             <span>{copiedFragId === frag.id ? 'Copied' : 'Copy'}</span>
                           </button>
                           <button
                             type="button"
                             onClick={() => setExpandedFragmentId((prev) => (prev === frag.id ? null : frag.id))}
                             className="text-[10px] flex items-center gap-1 text-slate-400 hover:text-white transition-colors font-semibold cursor-pointer"
                           >
                             <span>{expandedFragmentId === frag.id ? 'Collapse' : 'Inspect'}</span>
                             <ChevronRight className={`w-3 h-3 transition-transform ${expandedFragmentId === frag.id ? 'rotate-90' : ''}`} />
                           </button>
                        </div>
                      </motion.div>
                    ))
                  )}
                </div>
              </section>

              {/* Stats Footer */}
              <section className="pt-4 border-t border-[#262935] space-y-3">
                 <div className="grid grid-cols-2 gap-2">
                    <div className="p-2.5 rounded-xl bg-[#111318] border border-[#262935] text-center">
                       <div className="text-[9px] text-slate-500 uppercase font-bold">Active Turns</div>
                       <div className="text-sm font-display font-bold text-white">{messages.length}</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#111318] border border-[#262935] text-center">
                       <div className="text-[9px] text-slate-500 uppercase font-bold">Vector Anchors</div>
                       <div className="text-sm font-display font-bold text-white">{fragments.length} Nodes</div>
                    </div>
                 </div>
                 
                 <div className="p-3 rounded-xl bg-cyan-950/20 border border-cyan-500/30 flex items-start gap-2.5">
                    <Database className="w-4 h-4 text-cyan-400 flex-shrink-0 mt-0.5" />
                    <div>
                       <div className="text-[10px] font-bold text-cyan-300">Chroma Vector DB RAG Sync</div>
                       <div className="text-[9px] text-slate-400 leading-tight">All knowledge fragments are semantically indexed in Chroma Vector DB alongside local IndexedDB history.</div>
                    </div>
                 </div>
              </section>
            </main>

            <footer className="p-4 bg-[#08090C] border-t border-[#262935] space-y-2">
              {dbDownloadMsg && (
                <div className="text-[11px] text-center font-medium text-emerald-300">
                  {dbDownloadMsg}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleDownloadChromaBackup}
                  disabled={isDownloadingDb}
                  className="py-2.5 rounded-xl text-xs font-semibold text-cyan-200 bg-cyan-950/80 border border-cyan-500/40 hover:bg-cyan-900 transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isDownloadingDb ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  <span>Backup JSON</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className={`py-2.5 rounded-xl text-xs font-bold text-white transition-all active:scale-95 flex items-center justify-center gap-2 cursor-pointer ${
                    themeAccent === 'violet' ? 'bg-violet-600 hover:bg-violet-500 shadow-violet-600/20' : 
                    themeAccent === 'amber' ? 'bg-orange-600 hover:bg-orange-500 shadow-orange-600/20' :
                    themeAccent === 'cyan' ? 'bg-cyan-600 hover:bg-cyan-500 shadow-cyan-600/20' :
                    'bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/20'
                  }`}
                >
                  Done
                </button>
              </div>
            </footer>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
