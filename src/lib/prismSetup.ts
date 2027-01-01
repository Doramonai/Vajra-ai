/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Ordered PrismJS setup module:
 * 1. Imports './prismGlobal' first so globalThis.Prism / window.Prism are
 *    initialized during ESM depth-first evaluation before any grammar runs.
 * 2. Loads language grammar components in strict parent-before-child order.
 * 3. Exports Prism and a crash-proof safeHighlightCode() helper.
 */

import Prism from './prismGlobal';
import 'prismjs/themes/prism-tomorrow.css';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-markdown';

function escapePlainHtml(code: string): string {
  return code
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function safeHighlightCode(code: string, language: string): string {
  const normalizedLang = (language || '').trim().toLowerCase();
  try {
    const languages = Prism?.languages;
    if (!Prism || !languages || typeof Prism.highlight !== 'function') {
      return escapePlainHtml(code);
    }

    const langMap = new Map(Object.entries(languages));
    const grammar =
      (normalizedLang ? langMap.get(normalizedLang) : undefined) ||
      langMap.get('javascript') ||
      langMap.get('markup');

    if (!grammar || typeof grammar !== 'object') {
      return escapePlainHtml(code);
    }

    const effectiveLang =
      normalizedLang && langMap.has(normalizedLang)
        ? normalizedLang
        : langMap.has('javascript')
          ? 'javascript'
          : 'markup';

    return Prism.highlight(code, grammar, effectiveLang);
  } catch {
    return escapePlainHtml(code);
  }
}

export default Prism;
