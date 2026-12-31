/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared deterministic parser for fenced project file blocks and safe path normalization.
 * Prevents path traversal (`..`, absolute roots, null bytes) on AI-generated file outputs.
 */

export interface ParsedProjectFile {
  path: string;
  language: string;
  content: string;
}

const LANG_EXT_MAP: Record<string, string> = {
  html: 'index.html',
  htm: 'index.html',
  css: 'styles.css',
  js: 'app.js',
  javascript: 'app.js',
  ts: 'src/index.ts',
  typescript: 'src/index.ts',
  tsx: 'src/App.tsx',
  jsx: 'src/App.jsx',
  json: 'package.json',
};

export function normalizeSafeProjectPath(rawPath: string): string | null {
  if (typeof rawPath !== 'string') return null;
  let cleaned = rawPath.trim().replace(/\\/g, '/').replace(/\0/g, '');
  cleaned = cleaned.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  if (!cleaned) return null;
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return null;
  }
  const safe = segments.join('/');
  if (safe.length > 200) return null;
  return safe;
}

export function inferProjectLanguage(filePath: string, hint = ''): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md')) return 'markdown';
  return (hint || 'plaintext').toLowerCase();
}

/**
 * Parses fenced markdown code blocks (e.g. ```tsx file=src/App.tsx or ```html)
 * into normalized project files without discarding real remote code output.
 */
export function parseFencedProjectFiles(output: string): ParsedProjectFile[] {
  if (typeof output !== 'string' || !output.trim()) return [];
  const results = new Map<string, ParsedProjectFile>();
  const fenceRegex = /```([^\r\n]*)\r?\n([\s\S]*?)```/g;

  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(output)) !== null) {
    const header = (match[1] || '').trim();
    const firstSpace = header.search(/[ \t]/);
    const langHint = (firstSpace === -1 ? header : header.slice(0, firstSpace)).trim().toLowerCase();
    const headerRest = firstSpace === -1 ? '' : header.slice(firstSpace).trim();
    const attrMatch = headerRest.match(/^(?:file|path|filename)=["']?([^\s"'`]+)["']?$/);
    const bareMatch = !attrMatch && /^[^\s`]+\.[a-zA-Z0-9]+$/.test(headerRest) ? headerRest : '';
    const rawFile = (attrMatch?.[1] || bareMatch || '').trim();
    const content = (match[2] || '').replace(/\r\n/g, '\n').trim();
    if (!content) continue;
    if (langHint === 'json' && !rawFile && !content.includes('"dependencies"') && !content.includes('"name"')) {
      continue;
    }

    let safePath = rawFile ? normalizeSafeProjectPath(rawFile) : null;
    if (!safePath) {
      const fallbackDesc = Object.getOwnPropertyDescriptor(LANG_EXT_MAP, langHint);
      const fallback = typeof fallbackDesc?.value === 'string' ? fallbackDesc.value : undefined;
      if (!fallback) continue;
      safePath = fallback;
    }

    results.set(safePath, {
      path: safePath,
      language: inferProjectLanguage(safePath, langHint),
      content,
    });
  }

  return Array.from(results.values());
}
