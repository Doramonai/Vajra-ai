/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Quick Switcher Command Palette (`Ctrl+K` / Mobile Search Button) &
 * Editable Quick-Launch Prompt Templates (persisted in localStorage).
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  X,
  MessageSquare,
  Code2,
  Brain,
  Radio,
  Settings,
  Swords,
  FileDown,
  Globe,
  Sparkles,
  Plus,
  Trash2,
  Pencil,
  Check,
  Mail,
  Calendar,
  FileText,
  Presentation,
  ListTodo,
  GraduationCap,
} from 'lucide-react';

export interface PromptTemplate {
  id: string;
  label: string;
  prompt: string;
}

export const PROMPT_TEMPLATES_STORAGE_KEY = 'omniagent_prompt_templates_v1';

export const DEFAULT_PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: 'tpl-2d-game',
    label: '2D Game',
    prompt: 'Ek sleek neon 2D Space Shooter arcade game banao with keyboard + mobile touch controls, score, high score aur sound effects.',
  },
  {
    id: 'tpl-debug-code',
    label: 'Debug Code',
    prompt: 'Mere code ka step-by-step root-cause debug karo, exact bugs batao, aur clean production-ready fixed code do.',
  },
  {
    id: 'tpl-exam-notes',
    label: 'Exam Notes',
    prompt: 'Is topic ke crisp revision exam notes banao: key definitions, formulas, comparison table aur 5 expected MCQ with answers.',
  },
  {
    id: 'tpl-deep-compare',
    label: 'Deep Compare',
    prompt: 'In dono options ki side-by-side comparison table banao: pros, cons, performance, cost, aur best recommendation.',
  },
];

export function loadPromptTemplates(): PromptTemplate[] {
  try {
    const raw = localStorage.getItem(PROMPT_TEMPLATES_STORAGE_KEY);
    if (!raw) return DEFAULT_PROMPT_TEMPLATES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .filter((t) => t && typeof t.label === 'string' && typeof t.prompt === 'string')
        .map((t, idx) => ({
          id: typeof t.id === 'string' ? t.id : `tpl-${idx}`,
          label: t.label.trim().slice(0, 32),
          prompt: t.prompt.trim().slice(0, 1000),
        }))
        .filter((t) => t.label && t.prompt);
    }
  } catch {
    // fallback to defaults
  }
  return DEFAULT_PROMPT_TEMPLATES;
}

export function savePromptTemplates(templates: PromptTemplate[]): void {
  try {
    localStorage.setItem(PROMPT_TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
    window.dispatchEvent(new CustomEvent('omniagent:templates_updated'));
  } catch {
    // ignore storage errors
  }
}

export interface QuickSwitcherAction {
  id: string;
  label: string;
  category: 'Jump' | 'Workspace' | 'Tools';
  keywords: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

interface QuickSwitcherModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (target: string) => void;
  onOpenArena: () => void;
  onExportMarkdown: () => void;
  onExportHtml: () => void;
  onOpenLiveVision: () => void;
  onOpenMemoryVault: () => void;
  onOpenGeoWeather: () => void;
  onSelectPromptTemplate: (prompt: string) => void;
}

export const QuickSwitcherModal: React.FC<QuickSwitcherModalProps> = ({
  isOpen,
  onClose,
  onNavigate,
  onOpenArena,
  onExportMarkdown,
  onExportHtml,
  onOpenLiveVision,
  onOpenMemoryVault,
  onOpenGeoWeather,
  onSelectPromptTemplate,
}) => {
  const [query, setQuery] = useState('');
  const [templates, setTemplates] = useState<PromptTemplate[]>(() => loadPromptTemplates());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editPrompt, setEditPrompt] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setTemplates(loadPromptTemplates());
    setAdding(false);
    setEditingId(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const actions = useMemo<QuickSwitcherAction[]>(
    () => [
      {
        id: 'chat',
        label: 'Chat Workstation',
        category: 'Jump',
        keywords: 'home conversation message',
        icon: <MessageSquare className="w-4 h-4 text-cyan-300" />,
        onSelect: () => onNavigate('chat'),
      },
      {
        id: 'dev_lab',
        label: 'Development Studio',
        category: 'Jump',
        keywords: 'devlab code build app apk game',
        icon: <Code2 className="w-4 h-4 text-violet-300" />,
        onSelect: () => onNavigate('dev_lab'),
      },
      {
        id: 'memory',
        label: 'Memory Vault',
        category: 'Jump',
        keywords: 'rag supabase vector recall',
        icon: <Brain className="w-4 h-4 text-emerald-300" />,
        onSelect: onOpenMemoryVault,
      },
      {
        id: 'live',
        label: 'Live Vision & Voice Call',
        category: 'Jump',
        keywords: 'camera screen mitra live voice',
        icon: <Radio className="w-4 h-4 text-amber-300" />,
        onSelect: onOpenLiveVision,
      },
      {
        id: 'settings',
        label: 'Settings & Diagnostics',
        category: 'Jump',
        keywords: 'api keys theme provider voice',
        icon: <Settings className="w-4 h-4 text-slate-300" />,
        onSelect: () => onNavigate('settings'),
      },
      {
        id: 'studio',
        label: 'Media Studio',
        category: 'Tools',
        keywords: 'image generate art',
        icon: <Sparkles className="w-4 h-4 text-pink-300" />,
        onSelect: () => onNavigate('studio'),
      },
      {
        id: 'arena',
        label: 'Model Arena (Compare 2 Providers)',
        category: 'Tools',
        keywords: 'compare benchmark groq gemini side by side',
        icon: <Swords className="w-4 h-4 text-cyan-300" />,
        onSelect: onOpenArena,
      },
      {
        id: 'export_md',
        label: 'Export Chat as Markdown (.md)',
        category: 'Tools',
        keywords: 'download save markdown notes',
        icon: <FileDown className="w-4 h-4 text-emerald-300" />,
        onSelect: onExportMarkdown,
      },
      {
        id: 'export_html',
        label: 'Export Chat as Printable HTML (.html)',
        category: 'Tools',
        keywords: 'download print pdf html report',
        icon: <FileDown className="w-4 h-4 text-sky-300" />,
        onSelect: onExportHtml,
      },
      {
        id: 'weather',
        label: 'Geo Weather Map',
        category: 'Tools',
        keywords: 'forecast live map',
        icon: <Globe className="w-4 h-4 text-teal-300" />,
        onSelect: onOpenGeoWeather,
      },
      {
        id: 'docs',
        label: 'Google Docs',
        category: 'Workspace',
        keywords: 'document write google',
        icon: <FileText className="w-4 h-4 text-blue-300" />,
        onSelect: () => onNavigate('docs'),
      },
      {
        id: 'gmail',
        label: 'Gmail',
        category: 'Workspace',
        keywords: 'email inbox mail',
        icon: <Mail className="w-4 h-4 text-rose-300" />,
        onSelect: () => onNavigate('gmail'),
      },
      {
        id: 'calendar',
        label: 'Google Calendar',
        category: 'Workspace',
        keywords: 'schedule event meeting',
        icon: <Calendar className="w-4 h-4 text-indigo-300" />,
        onSelect: () => onNavigate('calendar'),
      },
      {
        id: 'tasks',
        label: 'Google Tasks',
        category: 'Workspace',
        keywords: 'todo checklist',
        icon: <ListTodo className="w-4 h-4 text-amber-300" />,
        onSelect: () => onNavigate('tasks'),
      },
      {
        id: 'slides',
        label: 'Google Slides',
        category: 'Workspace',
        keywords: 'presentation deck',
        icon: <Presentation className="w-4 h-4 text-orange-300" />,
        onSelect: () => onNavigate('slides'),
      },
      {
        id: 'classroom',
        label: 'Google Classroom',
        category: 'Workspace',
        keywords: 'study course assignment',
        icon: <GraduationCap className="w-4 h-4 text-green-300" />,
        onSelect: () => onNavigate('classroom'),
      },
    ],
    [
      onNavigate,
      onOpenArena,
      onExportMarkdown,
      onExportHtml,
      onOpenLiveVision,
      onOpenMemoryVault,
      onOpenGeoWeather,
    ]
  );

  if (!isOpen) return null;

  const q = query.trim().toLowerCase();
  const filteredActions = actions.filter(
    (a) =>
      !q ||
      a.label.toLowerCase().includes(q) ||
      a.category.toLowerCase().includes(q) ||
      a.keywords.includes(q)
  );
  const filteredTemplates = templates.filter(
    (t) => !q || t.label.toLowerCase().includes(q) || t.prompt.toLowerCase().includes(q)
  );

  const handleSaveNew = () => {
    if (!editLabel.trim() || !editPrompt.trim()) return;
    const next = [
      ...templates,
      {
        id: `tpl-${Date.now()}`,
        label: editLabel.trim().slice(0, 32),
        prompt: editPrompt.trim().slice(0, 1000),
      },
    ];
    setTemplates(next);
    savePromptTemplates(next);
    setAdding(false);
    setEditLabel('');
    setEditPrompt('');
  };

  const handleSaveEdit = (id: string) => {
    if (!editLabel.trim() || !editPrompt.trim()) return;
    const next = templates.map((t) =>
      t.id === id
        ? { ...t, label: editLabel.trim().slice(0, 32), prompt: editPrompt.trim().slice(0, 1000) }
        : t
    );
    setTemplates(next);
    savePromptTemplates(next);
    setEditingId(null);
    setEditLabel('');
    setEditPrompt('');
  };

  const handleDeleteTemplate = (id: string) => {
    const next = templates.filter((t) => t.id !== id);
    setTemplates(next);
    savePromptTemplates(next);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick switcher"
      className="fixed inset-0 z-50 flex items-start justify-center pt-[6vh] sm:pt-[8vh] p-3 safe-top safe-bottom bg-black/75 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl rounded-3xl border border-[#2a2f3f] bg-[#101218] shadow-2xl overflow-hidden flex flex-col max-h-[82dvh]">
        {/* Search Bar */}
        <div className="px-3.5 sm:px-4 py-2.5 sm:py-3 border-b border-[#222634] flex items-center gap-2.5 bg-[#141722] shrink-0">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to Chat, Dev Studio, Memory, Workspace, or Prompt Template..."
            className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-sm text-white placeholder-slate-500 outline-none"
          />
          <kbd className="hidden sm:inline text-[10px] font-mono px-1.5 py-0.5 rounded border border-[#2e3447] text-slate-400 shrink-0">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick switcher"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4 custom-scrollbar">
          {/* Editable Quick-Launch Prompt Templates */}
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                1-Tap Prompt Templates (Editable)
              </span>
              <button
                type="button"
                onClick={() => {
                  setAdding(true);
                  setEditingId(null);
                  setEditLabel('');
                  setEditPrompt('');
                }}
                className="text-[11px] text-cyan-300 hover:text-cyan-200 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>Add</span>
              </button>
            </div>

            {adding && (
              <div className="p-2.5 rounded-xl bg-[#151824] border border-cyan-500/40 space-y-2">
                <input
                  type="text"
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                  placeholder="Chip label (e.g. SQL Helper)"
                  className="w-full rounded-lg bg-[#08090C] border border-[#2b3040] px-2.5 py-1.5 text-xs text-white outline-none"
                />
                <textarea
                  value={editPrompt}
                  onChange={(e) => setEditPrompt(e.target.value)}
                  placeholder="Prompt text..."
                  rows={2}
                  className="w-full rounded-lg bg-[#08090C] border border-[#2b3040] px-2.5 py-1.5 text-xs text-white outline-none resize-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAdding(false)}
                    className="px-2.5 py-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveNew}
                    className="px-3 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold text-[11px] cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              {filteredTemplates.map((tpl) =>
                editingId === tpl.id ? (
                  <div
                    key={tpl.id}
                    className="w-full p-2.5 rounded-xl bg-[#151824] border border-amber-500/40 space-y-2"
                  >
                    <input
                      type="text"
                      value={editLabel}
                      onChange={(e) => setEditLabel(e.target.value)}
                      className="w-full rounded-lg bg-[#08090C] border border-[#2b3040] px-2.5 py-1 text-xs text-white outline-none"
                    />
                    <textarea
                      value={editPrompt}
                      onChange={(e) => setEditPrompt(e.target.value)}
                      rows={2}
                      className="w-full rounded-lg bg-[#08090C] border border-[#2b3040] px-2.5 py-1 text-xs text-white outline-none resize-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="text-[11px] text-slate-400 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(tpl.id)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    key={tpl.id}
                    className="inline-flex items-center gap-1 rounded-full bg-[#151926] border border-[#282e40] hover:border-cyan-500/50 pl-3 pr-1.5 py-1 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPromptTemplate(tpl.prompt);
                        onClose();
                      }}
                      className="text-slate-100 hover:text-cyan-300 font-medium cursor-pointer"
                      title={tpl.prompt}
                    >
                      {tpl.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(tpl.id);
                        setAdding(false);
                        setEditLabel(tpl.label);
                        setEditPrompt(tpl.prompt);
                      }}
                      className="p-1 text-slate-500 hover:text-amber-300 cursor-pointer"
                      aria-label={`Edit ${tpl.label}`}
                    >
                      <Pencil className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteTemplate(tpl.id)}
                      className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                      aria-label={`Delete ${tpl.label}`}
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                )
              )}
            </div>
          </section>

          {/* Navigation & Actions */}
          <section className="space-y-1">
            <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
              Quick Jump &amp; Actions
            </div>
            {filteredActions.length === 0 ? (
              <p className="text-xs text-slate-500 px-2 py-4 text-center">No matching commands.</p>
            ) : (
              filteredActions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-[#1a1f2e] text-left transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 text-xs font-medium text-slate-100">
                    {item.icon}
                    <span>{item.label}</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">{item.category}</span>
                </button>
              ))
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
