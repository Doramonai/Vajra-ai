/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Standalone Chat Export Helpers (v20)
 * Exports any conversation thread as:
 * - Markdown (`.md`) preserving fenced code blocks and source citations
 * - Clean printable standalone HTML (`.html`) with strict XSS escaping
 */

import type { MobileChatMessage } from '../types';
import { triggerBlobDownload } from '../utils/fileDownload';

function sanitizeFilename(title: string): string {
  const cleaned = String(title || 'omniagent-chat')
    .trim()
    .replace(/[^a-zA-Z0-9\u0900-\u097F_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || 'omniagent-chat';
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeExternalUrl(raw: string): string {
  try {
    const u = new URL(String(raw || '').trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch {
    return '';
  }
}

export function formatChatAsMarkdown(title: string, messages: MobileChatMessage[]): string {
  const lines: string[] = [
    `# ${title || 'OmniAgent Chat Export'}`,
    '',
    `_Exported: ${new Date().toLocaleString()}_`,
    '',
    '---',
    '',
  ];

  for (const msg of messages) {
    const speaker = msg.role === 'user' ? 'User' : msg.friendlyName || msg.modelName || 'OmniAgent';
    const metaParts: string[] = [];
    if (msg.provider) metaParts.push(msg.provider);
    if (typeof msg.latencyMs === 'number' && msg.latencyMs > 0) metaParts.push(`${msg.latencyMs}ms`);
    if (msg.timestamp) metaParts.push(msg.timestamp);
    const metaSuffix = metaParts.length > 0 ? ` _(${metaParts.join(' • ')})_` : '';

    lines.push(`### ${speaker}${metaSuffix}`);
    lines.push('');
    lines.push(msg.content || '');
    lines.push('');

    if (Array.isArray(msg.sources) && msg.sources.length > 0) {
      lines.push('**Sources / Citations:**');
      for (const src of msg.sources) {
        const safeUrl = safeExternalUrl(src.url);
        if (safeUrl) {
          lines.push(`- [${src.title || safeUrl}](${safeUrl})`);
        } else if (src.title) {
          lines.push(`- ${src.title}`);
        }
      }
      lines.push('');
    }

    lines.push('---');
    lines.push('');
  }

  return lines.join('\n');
}

function renderSimpleMarkdownBlocksToSafeHtml(content: string): string {
  const raw = String(content || '');
  const codeBlockRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  const parts: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codeBlockRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const prose = raw.slice(lastIndex, match.index);
      parts.push(`<div class="prose-block">${escapeHtml(prose).replace(/\n/g, '<br />')}</div>`);
    }
    const lang = escapeHtml(match[1] || 'text');
    const code = escapeHtml(match[2] || '');
    parts.push(`<pre class="code-block"><div class="code-lang">${lang}</div><code>${code}</code></pre>`);
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < raw.length) {
    const rest = raw.slice(lastIndex);
    parts.push(`<div class="prose-block">${escapeHtml(rest).replace(/\n/g, '<br />')}</div>`);
  }

  return parts.join('\n');
}

export function formatChatAsStandaloneHtml(title: string, messages: MobileChatMessage[]): string {
  const safeTitle = escapeHtml(title || 'OmniAgent Chat Export');
  const exportedAt = escapeHtml(new Date().toLocaleString());

  const messageCards = messages
    .map((msg) => {
      const isUser = msg.role === 'user';
      const speaker = escapeHtml(isUser ? 'User' : msg.friendlyName || msg.modelName || 'OmniAgent');
      const metaParts: string[] = [];
      if (msg.provider) metaParts.push(msg.provider);
      if (typeof msg.latencyMs === 'number' && msg.latencyMs > 0) metaParts.push(`${msg.latencyMs}ms`);
      if (msg.timestamp) metaParts.push(msg.timestamp);
      const metaHtml = metaParts.length > 0 ? `<span class="meta">${escapeHtml(metaParts.join(' • '))}</span>` : '';

      const sourcesHtml =
        Array.isArray(msg.sources) && msg.sources.length > 0
          ? `<div class="sources"><strong>Sources &amp; Citations</strong><ul>${msg.sources
              .map((src) => {
                const safeUrl = safeExternalUrl(src.url);
                const label = escapeHtml(src.title || src.url || 'Source');
                return safeUrl
                  ? `<li><a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${label}</a></li>`
                  : `<li>${label}</li>`;
              })
              .join('')}</ul></div>`
          : '';

      return `<article class="msg ${isUser ? 'user' : 'model'}">
        <header><strong>${speaker}</strong>${metaHtml}</header>
        <div class="body">${renderSimpleMarkdownBlocksToSafeHtml(msg.content || '')}</div>
        ${sourcesHtml}
      </article>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 18px 48px;
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
      background: #0b0d12;
      color: #e5e7eb;
      line-height: 1.6;
    }
    .wrap { max-width: 820px; margin: 0 auto; }
    .doc-header {
      border-bottom: 1px solid #262b3a;
      padding-bottom: 14px;
      margin-bottom: 22px;
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 8px;
    }
    h1 { margin: 0; font-size: 1.45rem; color: #f8fafc; }
    .subtitle { font-size: 0.82rem; color: #94a3b8; }
    .msg {
      border: 1px solid #252b3b;
      border-radius: 14px;
      padding: 14px 16px;
      margin-bottom: 14px;
      background: #121620;
    }
    .msg.user { background: #181f33; border-color: #36456b; }
    .msg header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 8px;
      font-size: 0.82rem;
      color: #a5b4fc;
    }
    .msg.user header { color: #67e8f9; }
    .meta { font-size: 0.75rem; color: #94a3b8; }
    .prose-block { margin-bottom: 8px; word-break: break-word; }
    .code-block {
      background: #07090d;
      border: 1px solid #272e3f;
      border-radius: 10px;
      padding: 10px 12px;
      overflow-x: auto;
      font-size: 0.83rem;
      line-height: 1.5;
      margin: 10px 0;
    }
    .code-lang {
      font-size: 0.7rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #94a3b8;
      margin-bottom: 6px;
    }
    .sources {
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px dashed #2d3548;
      font-size: 0.8rem;
      color: #cbd5e1;
    }
    .sources ul { margin: 4px 0 0 18px; padding: 0; }
    .sources a { color: #38bdf8; }
    @media print {
      body { background: #ffffff; color: #111827; padding: 0; }
      .msg, .msg.user { background: #ffffff; border-color: #d1d5db; break-inside: avoid; }
      .msg header, .msg.user header, h1 { color: #111827; }
      .code-block { background: #f3f4f6; color: #111827; border-color: #d1d5db; }
      .sources a { color: #1d4ed8; }
    }
  </style>
</head>
<body>
  <main class="wrap">
    <header class="doc-header">
      <h1>${safeTitle}</h1>
      <span class="subtitle">Exported ${exportedAt}</span>
    </header>
    ${messageCards}
  </main>
</body>
</html>`;
}

export function exportChatAsMarkdown(title: string, messages: MobileChatMessage[]): number {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('Cannot export an empty chat thread.');
  }
  const md = formatChatAsMarkdown(title, messages);
  const filename = `${sanitizeFilename(title)}-${Date.now()}.md`;
  return triggerBlobDownload(md, filename, 'text/markdown;charset=utf-8');
}

export function exportChatAsHtml(title: string, messages: MobileChatMessage[]): number {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('Cannot export an empty chat thread.');
  }
  const html = formatChatAsStandaloneHtml(title, messages);
  const filename = `${sanitizeFilename(title)}-${Date.now()}.html`;
  return triggerBlobDownload(html, filename, 'text/html;charset=utf-8');
}
