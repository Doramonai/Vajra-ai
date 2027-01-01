/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Quick-Launch Prompt Template types and localStorage persistence.
 * Kept lightweight so ChatView and QuickSwitcherModal share it without coupling chunks.
 */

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
