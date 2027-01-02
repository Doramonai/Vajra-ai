/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-Loaded Tool 6: Local Knowledge Vault (IndexedDB)
 * Save, tag, pin, export/import (JSON), and search personal notes,
 * saved video summaries/transcripts, and code snippets offline in IndexedDB.
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import localforage from 'localforage';
import {
  Bookmark,
  Plus,
  Search,
  Pin,
  Trash2,
  Download,
  Upload,
  AlertCircle,
} from 'lucide-react';
import {
  type VaultCategory,
  type VaultEntry,
  parseVaultImportJson,
  sanitizeVaultEntryInput,
  searchVaultEntries,
  serializeVaultExport,
} from '../../lib/smartToolsUtils';

const VAULT_STORAGE_KEY = 'tattva_local_knowledge_vault_v1';

const vaultStore = localforage.createInstance({
  name: 'MitraKnowledgeVault',
  storeName: 'vault_entries',
  description: 'Offline personal notes, summaries, and code snippets',
});

export const KnowledgeVaultPanel: React.FC = () => {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<VaultCategory | 'all'>('all');

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<VaultCategory>('note');
  const [tagsRaw, setTagsRaw] = useState('');
  const [content, setContent] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    vaultStore
      .getItem<VaultEntry[]>(VAULT_STORAGE_KEY)
      .then((saved) => {
        if (!active) return;
        if (Array.isArray(saved)) setEntries(saved);
      })
      .catch(() => {
        // ignore storage initialization fallback
      });
    return () => {
      active = false;
    };
  }, []);

  const persistEntries = async (next: VaultEntry[]) => {
    setEntries(next);
    try {
      await vaultStore.setItem(VAULT_STORAGE_KEY, next);
    } catch {
      setStatusMsg('Could not persist to IndexedDB on this browser profile.');
    }
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeVaultEntryInput({
      title,
      content,
      category,
      tags: tagsRaw,
      pinned: false,
    });
    if (!cleaned) {
      setStatusMsg('Enter a title or content to save.');
      return;
    }
    const next = [cleaned, ...entries];
    await persistEntries(next);
    setTitle('');
    setTagsRaw('');
    setContent('');
    setStatusMsg('Saved offline in IndexedDB.');
  };

  const handleTogglePin = async (id: string) => {
    const next = entries.map((item) =>
      item.id === id ? { ...item, pinned: !item.pinned, updatedAt: new Date().toISOString() } : item
    );
    await persistEntries(next);
  };

  const handleDelete = async (id: string) => {
    const next = entries.filter((item) => item.id !== id);
    await persistEntries(next);
  };

  const handleExportJson = () => {
    const json = serializeVaultExport(entries);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `knowledge_vault_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  const handleImportJson = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseVaultImportJson(text);
      if (parsed.error) {
        setStatusMsg(parsed.error);
        return;
      }
      const existingIds = new Set(entries.map((item) => item.id));
      const merged = [
        ...parsed.entries.filter((item) => !existingIds.has(item.id)),
        ...entries,
      ];
      await persistEntries(merged);
      setStatusMsg(`Imported ${parsed.entries.length} vault item(s) offline.`);
    } catch {
      setStatusMsg('Could not read imported JSON file.');
    }
  };

  const visibleEntries = useMemo(
    () => searchVaultEntries(entries, searchQuery, categoryFilter),
    [entries, searchQuery, categoryFilter]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-100">Local Knowledge Vault (IndexedDB)</h3>
          <p className="text-xs text-slate-400">
            Save notes, YouTube summaries, and code snippets offline in your browser — zero cloud calls.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import JSON</span>
          </button>
          <button
            type="button"
            disabled={entries.length === 0}
            onClick={handleExportJson}
            className="min-h-[40px] px-3.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          void handleImportJson(e.target.files?.[0] || null);
          e.target.value = '';
        }}
      />

      {/* Quick Add Form */}
      <form onSubmit={(e) => void handleSaveEntry(e)} className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g. React Optimization Notes)"
            className="sm:col-span-2 min-h-[42px] px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as VaultCategory)}
            className="min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100"
          >
            <option value="note">Personal Note</option>
            <option value="summary">Video Summary / Transcript</option>
            <option value="snippet">Code Snippet</option>
          </select>
        </div>

        <textarea
          rows={3}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Write note, paste summary, or save reusable code snippet..."
          className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
        />

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={tagsRaw}
            onChange={(e) => setTagsRaw(e.target.value)}
            placeholder="Tags (comma-separated, e.g. react, study, regex)"
            className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500"
          />
          <button
            type="submit"
            className="min-h-[42px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Save to Vault</span>
          </button>
        </div>
      </form>

      {statusMsg && (
        <p className="text-xs text-cyan-300 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{statusMsg}</span>
        </p>
      )}

      {/* Search & Filter */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Instant offline search by title, content, or tag..."
            className="w-full min-h-[42px] pl-10 pr-3.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'note', label: 'Notes' },
              { id: 'summary', label: 'Summaries' },
              { id: 'snippet', label: 'Code' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setCategoryFilter(f.id)}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-medium border whitespace-nowrap cursor-pointer ${
                categoryFilter === f.id
                  ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200'
                  : 'bg-slate-900 border-slate-800 text-slate-300'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Vault Items List (no stacked backdrop-blur inside scroll list) */}
      {visibleEntries.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center text-xs text-slate-400 space-y-2">
          <Bookmark className="w-7 h-7 text-slate-600 mx-auto" />
          <p>{entries.length === 0 ? 'Your Knowledge Vault is empty. Save your first note above.' : 'No matching items found.'}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {visibleEntries.map((item) => (
            <article
              key={item.id}
              className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-sm font-semibold text-slate-100 truncate">{item.title}</h4>
                    <p className="text-[11px] text-slate-400 tabular-nums">
                      {item.category}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {new Date(item.updatedAt).toLocaleDateString()}
                      {item.tags.length > 0 ? (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          {item.tags.join(', ')}
                        </>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label={item.pinned ? 'Unpin note' : 'Pin note'}
                      onClick={() => void handleTogglePin(item.id)}
                      className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center cursor-pointer ${
                        item.pinned ? 'text-amber-300 bg-amber-500/15' : 'text-slate-400 hover:bg-slate-800'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete vault entry"
                      onClick={() => void handleDelete(item.id)}
                      className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-rose-400 hover:bg-rose-950/60 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-300 whitespace-pre-wrap line-clamp-5 leading-relaxed">
                  {item.content}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
