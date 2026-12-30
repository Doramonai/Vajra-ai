import React, { useState, useMemo, useRef, useEffect } from 'react';
import Prism from 'prismjs';
import 'prismjs/themes/prism-tomorrow.css';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-java';
import { Copy, Check, Terminal, Code2 } from 'lucide-react';
import { markdownProfiler } from '../utils/markdownProfiler';
import { sanitizeCodeHighlightHtml } from '../utils/htmlSanitize';
import { sanitizeAiOutboundLinks } from '../lib/securityShield';
import { useI18n } from '../i18n';
import type { InChatArtifact } from '../types';

interface FormattedMessageProps {
  content: string;
  isStreaming?: boolean;
  artifacts?: InChatArtifact[];
  renderArtifact?: (artifact: InChatArtifact) => React.ReactNode;
}

interface CodeBlockChunk {
  type: 'code';
  language: string;
  code: string;
  isClosed: boolean;
  id: string;
}

interface TextChunk {
  type: 'text';
  text: string;
  id: string;
}

interface ArtifactChunk {
  type: 'artifact';
  artifact: InChatArtifact;
  id: string;
}

type Chunk = CodeBlockChunk | TextChunk;
type RenderChunk = CodeBlockChunk | TextChunk | ArtifactChunk;

function parseArtifactMarkerLine(
  trimmedLine: string
): { type: InChatArtifact['type']; title?: string } | null {
  let m: RegExpMatchArray | null;
  if ((m = trimmedLine.match(/^>\s*▶️\s*\*\*\[YouTube वीडियो प्लेयर:\s*(.+)\]\*\*\s*नीचे एम्बेड किया गया है।$/))) {
    return { type: 'youtube', title: m[1].trim() };
  }
  if ((m = trimmedLine.match(/^>\s*⚡\s*\*\*\[(?:इंटरएक्टिव विजेट \/ कार्यक्षेत्र|इंटरएक्टिव विजेट|इंटरएक्टिव React विजेट):\s*(.+)\]\*\*\s*नीचे /))) {
    return { type: 'widget', title: m[1].trim() };
  }
  if (/^>\s*📊\s*\*\*\[Google Slides (?:विजेट तैयार है — नीचे खोलें|प्रस्तुति तैयार है — नीचे खोलें या फुलस्क्रीन देखें)\]\*\*$/.test(trimmedLine)) {
    return { type: 'slides' };
  }
  if (/^>\s*✉️\s*\*\*\[Gmail कंपोज़र विजेट तैयार है\]\*\*$/.test(trimmedLine)) {
    return { type: 'gmail' };
  }
  if ((m = trimmedLine.match(/^>\s*🎯\s*\*\*\[इंटरएक्टिव स्टडी क्विज़:\s*(.+)\]\*\*\s*नीचे तैयार है/))) {
    return { type: 'quiz', title: m[1].trim() };
  }
  if ((m = trimmedLine.match(/^>\s*📊\s*\*\*\[डेटा तालिका:\s*(.+)\]\*\*\s*नीचे लोड हो चुकी है/))) {
    return { type: 'csv', title: m[1].trim() };
  }
  if (/^>\s*📄\s*\*\*\[PDF दस्तावेज़ विजेट तैयार है\]\*\*$/.test(trimmedLine)) {
    return { type: 'pdf' };
  }
  return null;
}

function expandChunksWithArtifacts(
  chunks: Chunk[],
  artifacts: InChatArtifact[] | undefined,
  initialUsedIds?: Set<string>
): { renderChunks: RenderChunk[]; trailingArtifacts: InChatArtifact[]; usedIds: Set<string> } {
  const usedIds = initialUsedIds ? new Set(initialUsedIds) : new Set<string>();
  if (!Array.isArray(artifacts) || artifacts.length === 0) {
    return { renderChunks: chunks, trailingArtifacts: [], usedIds };
  }

  const takeMatchingArtifact = (hint: { type: InChatArtifact['type']; title?: string }): InChatArtifact | null => {
    const matchesType = (a: InChatArtifact) =>
      a.type === hint.type || (hint.type === 'widget' && a.type === 'code');

    if (hint.title) {
      const exact = artifacts.find(
        (a) => !usedIds.has(a.id) && matchesType(a) && a.title.trim() === hint.title
      );
      if (exact) {
        usedIds.add(exact.id);
        return exact;
      }
    }

    const byType = artifacts.find((a) => !usedIds.has(a.id) && matchesType(a));
    if (byType) {
      usedIds.add(byType.id);
      return byType;
    }
    return null;
  };

  const renderChunks: RenderChunk[] = [];
  for (const chunk of chunks) {
    if (chunk.type === 'code') {
      renderChunks.push(chunk);
      continue;
    }

    const lines = chunk.text.split('\n');
    let buffer: string[] = [];
    let subIdx = 0;

    const flushBuffer = () => {
      while (buffer.length > 0 && buffer[0].trim() === '') buffer.shift();
      while (buffer.length > 0 && buffer[buffer.length - 1].trim() === '') buffer.pop();
      if (buffer.some((l) => l.trim().length > 0)) {
        renderChunks.push({
          type: 'text',
          text: buffer.join('\n'),
          id: `${chunk.id}-sub-${subIdx++}`,
        });
      }
      buffer = [];
    };

    for (const line of lines) {
      const hint = parseArtifactMarkerLine(line.trim());
      if (hint) {
        const matched = takeMatchingArtifact(hint);
        if (matched) {
          flushBuffer();
          renderChunks.push({
            type: 'artifact',
            artifact: matched,
            id: `art-${matched.id}`,
          });
          continue;
        }
      }
      buffer.push(line);
    }

    flushBuffer();
  }

  const trailingArtifacts = artifacts.filter((a) => !usedIds.has(a.id));
  return { renderChunks, trailingArtifacts, usedIds };
}

/**
 * Splits streaming markdown into an immutable completed prefix (ending at the
 * last blank-line `\n\n` boundary outside any unclosed fenced code block) and
 * the short active tail that receives live tokens.
 */
function splitStreamingPrefixAndTail(raw: string): { prefix: string; tail: string } {
  if (!raw) return { prefix: '', tail: '' };

  let inFence = false;
  let lastSplitIndex = 0;
  let pos = 0;
  const len = raw.length;

  while (pos < len) {
    const nlIdx = raw.indexOf('\n', pos);
    const lineEnd = nlIdx === -1 ? len : nlIdx;
    const line = raw.slice(pos, lineEnd);
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      if (!inFence) {
        inFence = true;
      } else if (trimmed === '```' || /^```+\s*$/.test(trimmed)) {
        inFence = false;
      }
    }

    if (!inFence && nlIdx !== -1 && nlIdx + 1 < len) {
      // Detect `\n\n` or `\n\r\n` paragraph/block boundary outside fenced code blocks
      const nextChar = raw.charCodeAt(nlIdx + 1);
      if (nextChar === 10) {
        lastSplitIndex = nlIdx + 2;
      } else if (nextChar === 13 && nlIdx + 2 < len && raw.charCodeAt(nlIdx + 2) === 10) {
        lastSplitIndex = nlIdx + 3;
      }
    }

    if (nlIdx === -1) break;
    pos = nlIdx + 1;
  }

  if (lastSplitIndex <= 0) {
    return { prefix: '', tail: raw };
  }

  return {
    prefix: raw.slice(0, lastSplitIndex),
    tail: raw.slice(lastSplitIndex),
  };
}

function escapePlainCodeHtml(code: string): string {
  return code
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Map common markdown language identifiers to Prism grammar keys
const LANGUAGE_ALIASES: Record<string, string> = {
  py: 'python',
  python: 'python',
  js: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  jsx: 'jsx',
  tsx: 'tsx',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  css: 'css',
  sh: 'bash',
  bash: 'bash',
  shell: 'bash',
  zsh: 'bash',
  json: 'json',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  md: 'markdown',
  markdown: 'markdown',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  java: 'java',
};

// Global High-Performance Highlight Cache to prevent re-highlighting identical code blocks
const HIGHLIGHT_CACHE = new Map<string, string>();
const MAX_CACHE_SIZE = 400;

function getCachedHighlight(code: string, rawLang: string): string {
  const normalizedLang = LANGUAGE_ALIASES[rawLang.toLowerCase()] || rawLang.toLowerCase();
  const cacheKey = `${normalizedLang}:::${code}`;

  const cached = HIGHLIGHT_CACHE.get(cacheKey);
  if (cached) {
    markdownProfiler.recordHighlightHit();
    return cached;
  }

  const tStart = performance.now();
  const grammar = Prism.languages[normalizedLang] || Prism.languages.javascript || Prism.languages.markup;

  let result = '';
  try {
    result = Prism.highlight(code, grammar, normalizedLang);
  } catch {
    result = code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  const highlightDuration = performance.now() - tStart;
  markdownProfiler.recordHighlightMiss(highlightDuration);

  if (HIGHLIGHT_CACHE.size > MAX_CACHE_SIZE) {
    const firstKey = HIGHLIGHT_CACHE.keys().next().value;
    if (firstKey) HIGHLIGHT_CACHE.delete(firstKey);
  }

  HIGHLIGHT_CACHE.set(cacheKey, result);
  return result;
}

/**
 * Splits message content into text and code blocks,
 * handling ongoing streaming blocks where the closing ``` hasn't arrived yet.
 */
function parseMessageChunks(raw: string): Chunk[] {
  const chunks: Chunk[] = [];
  const codeBlockRegex = /```(widget[^\r\n]*|youtube[^\r\n]*|quiz[^\r\n]*|csv[^\r\n]*|slides|presentation|gmail|email|pdf|[a-zA-Z0-9_\-+]*)\r?\n([\s\S]*?)(?:```|$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let blockCount = 0;

  while ((match = codeBlockRegex.exec(raw)) !== null) {
    // Text before the code block
    if (match.index > lastIndex) {
      const textBefore = raw.substring(lastIndex, match.index);
      if (textBefore) {
        chunks.push({ type: 'text', text: textBefore, id: `txt-${chunks.length}` });
      }
    }

    const lang = (match[1] || 'text').trim();
    const code = match[2] || '';
    const fullMatch = match[0];
    const isClosed = fullMatch.endsWith('```');

    chunks.push({
      type: 'code',
      language: lang || 'code',
      code: isClosed ? code.replace(/\n$/, '') : code,
      isClosed,
      id: `code-${blockCount++}`,
    });

    lastIndex = match.index + fullMatch.length;
  }

  // Trailing text after all code blocks
  if (lastIndex < raw.length) {
    const remainingText = raw.substring(lastIndex);
    if (remainingText) {
      chunks.push({ type: 'text', text: remainingText, id: `txt-${chunks.length}` });
    }
  }

  return chunks;
}

const CodeBlockItem = React.memo<{ chunk: CodeBlockChunk; isStreaming?: boolean }>(
  ({ chunk, isStreaming }) => {
    const { t } = useI18n();
    const [copied, setCopied] = useState(false);

    const handleCopy = () => {
      navigator.clipboard.writeText(chunk.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    };

    // Skip heavy Prism.js highlighting on an unclosed code block until it closes or streaming ends
    const shouldDeferHighlight = Boolean(isStreaming && !chunk.isClosed);
    const highlightedHtml = useMemo(() => {
      if (shouldDeferHighlight) {
        return escapePlainCodeHtml(chunk.code);
      }
      return getCachedHighlight(chunk.code, chunk.language);
    }, [chunk.code, chunk.language, shouldDeferHighlight]);

    const lowerLang = chunk.language.toLowerCase();
    const isInteractiveArtifactStream =
      lowerLang.startsWith('widget') ||
      lowerLang.startsWith('youtube') ||
      lowerLang.startsWith('quiz') ||
      lowerLang === 'slides' ||
      lowerLang === 'presentation' ||
      lowerLang === 'gmail' ||
      lowerLang === 'email' ||
      lowerLang === 'pdf';

    if (isInteractiveArtifactStream && !chunk.isClosed && isStreaming) {
      const lineCount = chunk.code.split('\n').length;
      const widgetName = chunk.language.includes(':')
        ? chunk.language.slice(chunk.language.indexOf(':') + 1).trim()
        : t('formattedMsg.interactiveWidget');
      return (
        <div className="my-3 rounded-2xl border border-cyan-500/40 bg-gradient-to-r from-cyan-950/50 via-[#10141f] to-indigo-950/40 px-4 py-3 text-slate-200 shadow-lg flex items-center justify-between gap-3 not-prose animate-fadeIn">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-cyan-300 truncate">
                {t('formattedMsg.preparingWidget', { name: widgetName })}
              </div>
              <div className="text-[10px] text-slate-400 font-mono">
                Interactive Generative UI • {lineCount} lines rendered
              </div>
            </div>
          </div>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-500/30 font-mono shrink-0">
            Building...
          </span>
        </div>
      );
    }

    const isTerminal = ['bash', 'sh', 'shell', 'zsh'].includes(lowerLang);

    return (
      <div className="my-3 rounded-2xl overflow-hidden border border-[#262935] bg-[#0a0c10] shadow-xl text-slate-100 font-sans not-prose">
        {/* Code Block Header */}
        <div className="px-3.5 py-2 bg-[#12151d] border-b border-[#262935] flex items-center justify-between gap-2 text-xs select-none min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {isTerminal ? (
              <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Code2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            )}
            <span className="font-mono text-[11px] font-semibold text-slate-300 uppercase tracking-wider truncate">
              {chunk.language}
            </span>
            {!chunk.isClosed && isStreaming && (
              <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-950/80 text-amber-400 border border-amber-500/30 animate-pulse font-mono shrink-0">
                typing...
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-300 hover:text-white hover:bg-slate-800 active:scale-95 transition-all cursor-pointer shrink-0"
            title="Copy code"
            aria-label="Copy code"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400 font-semibold">{t('formattedMsg.copied')}</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>

        {/* Highlighted Code Container */}
        <div className="p-3.5 overflow-x-auto text-xs sm:text-[13px] leading-relaxed font-mono bg-[#090b0f] custom-scrollbar">
          <pre className="!bg-transparent !p-0 !m-0 !overflow-visible">
            <code
              dangerouslySetInnerHTML={{ __html: sanitizeCodeHighlightHtml(highlightedHtml) }}
              className={`language-${chunk.language}`}
            />
            {!chunk.isClosed && isStreaming && (
              <span className="inline-block w-1.5 h-3.5 ml-1 bg-cyan-400 animate-pulse align-middle" />
            )}
          </pre>
        </div>
      </div>
    );
  }
);

CodeBlockItem.displayName = 'CodeBlockItem';

/**
 * Render inline formatting (inline code, clickable Markdown links, bold, italic)
 */
function renderTextStyles(text: string, keyPrefix: string): React.ReactNode {
  const boldParts = text.split(/(\*\*[^*]+\*\*)/g);
  return boldParts.map((bPart, bIndex) => {
    if (bPart.startsWith('**') && bPart.endsWith('**') && bPart.length >= 4) {
      return (
        <strong key={`${keyPrefix}-b-${bIndex}`} className="font-semibold text-slate-950 dark:text-white">
          {bPart.slice(2, -2)}
        </strong>
      );
    }
    const italicParts = bPart.split(/(\*[^*]+\*)/g);
    return italicParts.map((iPart, iIndex) => {
      if (iPart.startsWith('*') && iPart.endsWith('*') && iPart.length >= 3) {
        return (
          <em key={`${keyPrefix}-i-${bIndex}-${iIndex}`} className="italic text-slate-700 dark:text-slate-300">
            {iPart.slice(1, -1)}
          </em>
        );
      }
      return iPart;
    });
  });
}

function extractCleanHostname(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return 'source';
  }
}

function renderInlineFormatting(text: string): React.ReactNode {
  // Normalize line-broken Markdown links: [label](\s*https://...\s*) -> [label](https://...)
  const sanitizedText = text.replace(/\[([^\]]+)\]\(\s*(https?:\/\/[^\s)]+)\s*\)/g, '[$1]($2)');

  // Split on inline code `...` first so URLs/brackets inside code stay literal
  const parts = sanitizedText.split(/(`[^`]+`)/g);

  return parts.map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      const code = part.slice(1, -1);
      return (
        <code
          key={index}
          className="px-1.5 py-0.5 mx-0.5 rounded-md bg-slate-100 dark:bg-[#161922] border border-slate-300 dark:border-[#2a2d3d] text-indigo-700 dark:text-teal-300 font-mono text-xs break-all"
        >
          {code}
        </code>
      );
    }

    // Parse Markdown clickable links: [Source Name](https://example.com/...)
    const linkParts = part.split(/(\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g);
    return linkParts.map((lPart, lIndex) => {
      const linkMatch = lPart.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        let label = linkMatch[1].trim();
        const href = linkMatch[2].trim();
        // If the label itself is a raw URL or path slug, display a compact domain badge
        if (/^https?:\/\//i.test(label) || label.includes('://') || (label.includes('.') && label.includes('/'))) {
          label = `${extractCleanHostname(href)} ↗`;
        }
        return (
          <a
            key={`${index}-link-${lIndex}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-indigo-600 dark:text-teal-400 hover:text-indigo-700 dark:hover:text-teal-300 underline decoration-indigo-500/45 dark:decoration-teal-500/45 underline-offset-2 font-medium prose-wrap transition-colors"
            title={href}
          >
            {label}
          </a>
        );
      }

      // In regular prose, detect bare URLs and render as compact clickable domain badges
      const bareUrlRegex = /(https?:\/\/[^\s<)\]]+)/g;
      const textParts = lPart.split(bareUrlRegex);
      return textParts.map((tPart, tIndex) => {
        if (/^https?:\/\//i.test(tPart)) {
          const trailingMatch = tPart.match(/[.,;:!?]+$/);
          const trailingPunctuation = trailingMatch ? trailingMatch[0] : '';
          const cleanUrl = trailingPunctuation ? tPart.slice(0, -trailingPunctuation.length) : tPart;
          const hostLabel = extractCleanHostname(cleanUrl);

          return (
            <React.Fragment key={`${index}-${lIndex}-bare-${tIndex}`}>
              <a
                href={cleanUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 mx-0.5 rounded text-xs font-medium text-indigo-600 dark:text-teal-400 bg-indigo-50 dark:bg-teal-950/40 border border-indigo-200 dark:border-teal-800/50 hover:underline align-baseline"
                title={cleanUrl}
              >
                <span>{hostLabel}</span>
                <span className="text-[10px] leading-none opacity-80">↗</span>
              </a>
              {trailingPunctuation}
            </React.Fragment>
          );
        }
        return renderTextStyles(tPart, `${index}-${lIndex}-${tIndex}`);
      });
    });
  });
}

/**
 * High-Performance Markdown Block Parser (Tables, Headers, Lists, Dividers)
 */
const FormattedTextBlock: React.FC<{ text: string }> = React.memo(({ text }) => {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 1. Robust Markdown Table Parser (Handles Hindi, emojis, missing trailing pipes, and custom spacing)
    const isTableRow = (str: string) => {
      const t = str.trim();
      return t.includes('|') && (t.startsWith('|') || t.endsWith('|') || t.split('|').length >= 3);
    };

    if (isTableRow(line) && i + 1 < lines.length) {
      const nextLine = lines[i + 1].trim();
      const isTableSeparator = nextLine.includes('|') && /^[|:\s\-+]+$/.test(nextLine) && nextLine.includes('-');
      
      if (isTableSeparator) {
        const tableLines: string[] = [];
        while (i < lines.length && isTableRow(lines[i])) {
          tableLines.push(lines[i].trim());
          i++;
        }

        if (tableLines.length >= 2) {
          const parseCells = (rowStr: string) => {
            const rawCells = rowStr.split('|');
            // Remove leading/trailing empty cells from pipe-delimited lines
            if (rawCells.length > 1 && rawCells[0].trim() === '') rawCells.shift();
            if (rawCells.length > 0 && rawCells[rawCells.length - 1].trim() === '') rawCells.pop();
            return rawCells.map((c) => c.trim());
          };

          const headerCells = parseCells(tableLines[0]);
          // Skip separator line (tableLines[1])
          const rowLines = tableLines.slice(2);
          const rows = rowLines.map((r) => parseCells(r));

          elements.push(
            <div key={`table-${i}`} className="my-3 overflow-x-auto rounded-2xl border border-slate-700/70 bg-[#0c0e16] shadow-2xl custom-scrollbar contain-content">
              <table className="w-full text-left border-collapse text-xs sm:text-[13px] min-w-[340px]">
                <thead>
                  <tr className="border-b border-slate-700/80 bg-gradient-to-r from-slate-900 via-[#151924] to-slate-900">
                    {headerCells.map((headerText, hIdx) => (
                      <th key={hIdx} className="px-3.5 py-2.5 font-bold text-cyan-300 tracking-wide select-none border-r border-slate-800/50 last:border-r-0">
                        {renderInlineFormatting(headerText)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {rows.map((rowCells, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-800/40 transition-colors odd:bg-transparent even:bg-slate-900/40">
                      {rowCells.map((cellText, cIdx) => (
                        <td key={cIdx} className="px-3.5 py-2.5 text-slate-200 align-top leading-relaxed border-r border-slate-800/30 last:border-r-0">
                          {renderInlineFormatting(cellText)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
          continue;
        }
      }
    }

    // 2. Headings
    if (trimmed.startsWith('#### ')) {
      elements.push(
        <h4 key={`h4-${i}`} className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200 pt-1.5 pb-0.5">
          {renderInlineFormatting(trimmed.slice(5))}
        </h4>
      );
      i++;
      continue;
    }
    if (trimmed.startsWith('### ')) {
      elements.push(
        <h3 key={`h3-${i}`} className="text-sm sm:text-base font-bold text-indigo-700 dark:text-teal-300 pt-2 pb-0.5">
          {renderInlineFormatting(trimmed.slice(4))}
        </h3>
      );
      i++;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      elements.push(
        <h2 key={`h2-${i}`} className="text-base sm:text-lg font-bold text-slate-950 dark:text-white pt-2.5 pb-1 border-b border-slate-200 dark:border-slate-800/60">
          {renderInlineFormatting(trimmed.slice(3))}
        </h2>
      );
      i++;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      elements.push(
        <h1 key={`h1-${i}`} className="text-lg sm:text-xl font-black text-slate-950 dark:text-white pt-3 pb-1">
          {renderInlineFormatting(trimmed.slice(2))}
        </h1>
      );
      i++;
      continue;
    }

    // 3. Dividers
    if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
      elements.push(<hr key={`hr-${i}`} className="border-t border-slate-200 dark:border-[#262935] my-2.5" />);
      i++;
      continue;
    }

    // 4. Bullet & Numbered Lists
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ') || trimmed.startsWith('• ')) {
      elements.push(
        <div key={`li-${i}`} className="flex items-start gap-2 pl-1.5 my-0.5">
          <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 dark:bg-teal-400 mt-2 flex-shrink-0" aria-hidden="true" />
          <span className="flex-1 leading-relaxed">{renderInlineFormatting(trimmed.slice(2))}</span>
        </div>
      );
      i++;
      continue;
    }

    // 5. Default Paragraph Line
    if (line === '') {
      elements.push(<div key={`blank-${i}`} className="h-1.5" />);
    } else {
      elements.push(
        <p key={`p-${i}`} className="leading-relaxed prose-wrap">
          {renderInlineFormatting(line)}
        </p>
      );
    }
    i++;
  }

  return <div className="space-y-1 min-w-0 max-w-full">{elements}</div>;
});

FormattedTextBlock.displayName = 'FormattedTextBlock';

const CompletedPrefixBlocks = React.memo<{
  renderChunks: RenderChunk[];
  renderArtifact?: (artifact: InChatArtifact) => React.ReactNode;
}>(({ renderChunks, renderArtifact }) => {
  if (renderChunks.length === 0) return null;
  return (
    <>
      {renderChunks.map((chunk) => {
        if (chunk.type === 'code') {
          return (
            <CodeBlockItem
              key={`prefix-${chunk.id}`}
              chunk={chunk}
              isStreaming={false}
            />
          );
        }

        if (chunk.type === 'artifact') {
          if (!renderArtifact) return null;
          return (
            <div key={`prefix-${chunk.id}`} className="my-3 relative z-20 min-w-0 w-full not-prose">
              {renderArtifact(chunk.artifact)}
            </div>
          );
        }

        return <FormattedTextBlock key={`prefix-${chunk.id}`} text={chunk.text} />;
      })}
    </>
  );
});

CompletedPrefixBlocks.displayName = 'CompletedPrefixBlocks';

export const FormattedMessage: React.FC<FormattedMessageProps> = React.memo(({
  content,
  isStreaming,
  artifacts,
  renderArtifact,
}) => {
  const renderStartTimeRef = useRef(performance.now());
  renderStartTimeRef.current = performance.now();
  const hasRenderArtifact = Boolean(renderArtifact);

  // While streaming, split at the last completed block boundary (`\n\n` outside any unclosed code fence)
  // so completed paragraphs above NEVER re-sanitize, re-parse, or re-render.
  const { prefix, tail } = useMemo(
    () => (isStreaming ? splitStreamingPrefixAndTail(content) : { prefix: '', tail: content }),
    [content, isStreaming]
  );

  // Memoized completed prefix pipeline (only recomputes when a NEW block finishes)
  const sanitizedPrefix = useMemo(
    () => (prefix ? sanitizeAiOutboundLinks(prefix) : ''),
    [prefix]
  );
  const prefixChunks = useMemo(
    () => (sanitizedPrefix ? parseMessageChunks(sanitizedPrefix) : []),
    [sanitizedPrefix]
  );
  const prefixExpanded = useMemo(
    () =>
      prefixChunks.length === 0
        ? { renderChunks: [] as RenderChunk[], usedIds: new Set<string>() }
        : hasRenderArtifact
        ? expandChunksWithArtifacts(prefixChunks, artifacts)
        : { renderChunks: prefixChunks, usedIds: new Set<string>() },
    [prefixChunks, artifacts, hasRenderArtifact]
  );

  // Active tail pipeline (short slice only during streaming; full message once finished)
  const sanitizedTail = useMemo(
    () => (tail ? sanitizeAiOutboundLinks(tail) : ''),
    [tail]
  );
  const tailChunks = useMemo(
    () => (sanitizedTail ? parseMessageChunks(sanitizedTail) : []),
    [sanitizedTail]
  );
  const tailExpanded = useMemo(
    () =>
      hasRenderArtifact
        ? expandChunksWithArtifacts(tailChunks, artifacts, prefixExpanded.usedIds)
        : { renderChunks: tailChunks, trailingArtifacts: [] as InChatArtifact[], usedIds: prefixExpanded.usedIds },
    [tailChunks, artifacts, hasRenderArtifact, prefixExpanded.usedIds]
  );

  const totalChunksCount = prefixChunks.length + tailChunks.length;

  useEffect(() => {
    const renderDuration = performance.now() - renderStartTimeRef.current;
    markdownProfiler.recordRender({
      durationMs: renderDuration,
      contentLength: content.length,
      chunksCount: totalChunksCount,
      isStreaming: !!isStreaming,
    });
  });

  return (
    <div className="text-[15px] text-slate-900 dark:text-slate-100 leading-[1.6] space-y-2 prose-wrap min-w-0 max-w-full w-full overflow-x-clip">
      <CompletedPrefixBlocks
        renderChunks={prefixExpanded.renderChunks}
        renderArtifact={renderArtifact}
      />
      {tailExpanded.renderChunks.map((chunk, index) => {
        if (chunk.type === 'code') {
          return (
            <CodeBlockItem
              key={`tail-${chunk.id}`}
              chunk={chunk}
              isStreaming={isStreaming && index === tailExpanded.renderChunks.length - 1}
            />
          );
        }

        if (chunk.type === 'artifact') {
          if (!renderArtifact) return null;
          return (
            <div key={`tail-${chunk.id}`} className="my-3 relative z-20 min-w-0 w-full not-prose">
              {renderArtifact(chunk.artifact)}
            </div>
          );
        }

        return <FormattedTextBlock key={`tail-${chunk.id}`} text={chunk.text} />;
      })}
      {isStreaming && (
        <span className="inline-block w-2 h-4 ml-0.5 bg-cyan-400 animate-pulse align-middle" />
      )}
      {renderArtifact && tailExpanded.trailingArtifacts.length > 0 && (
        <div className="space-y-3 mt-3 relative z-20 min-w-0 w-full not-prose">
          {tailExpanded.trailingArtifacts.map((art) => (
            <React.Fragment key={art.id}>{renderArtifact(art)}</React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
});

FormattedMessage.displayName = 'FormattedMessage';
