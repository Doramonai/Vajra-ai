import React, { useState, useMemo, useRef, useEffect } from 'react';
import { safeHighlightCode } from '../lib/prismSetup';
import { Copy, Check, Terminal, Code2 } from 'lucide-react';
import { markdownProfiler } from '../utils/markdownProfiler';
import { sanitizeCodeHighlightHtml } from '../utils/htmlSanitize';
import { sanitizeAiOutboundLinks } from '../lib/securityShield';
import { useI18n } from '../i18n';
import {
  splitStreamingPrefixAndTail,
  splitStableMarkdownSegments,
  parseMessageChunksWithOffsets,
  resolveStableTextDirection,
  shouldDeferCodeHighlight,
  type CodeBlockChunk,
  type TextChunk,
  type StreamMessageChunk,
} from '../lib/streamingReveal';
import type { InChatArtifact } from '../types';

interface FormattedMessageProps {
  content: string;
  isStreaming?: boolean;
  artifacts?: InChatArtifact[];
  renderArtifact?: (artifact: InChatArtifact) => React.ReactNode;
}

interface ArtifactChunk {
  type: 'artifact';
  artifact: InChatArtifact;
  id: string;
}

type Chunk = StreamMessageChunk;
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
    if (import.meta.env.DEV) {
      markdownProfiler.recordHighlightHit();
    }
    return cached;
  }

  const tStart = import.meta.env.DEV ? performance.now() : 0;
  const result = safeHighlightCode(code, normalizedLang);

  if (import.meta.env.DEV) {
    markdownProfiler.recordHighlightMiss(performance.now() - tStart);
  }

  if (HIGHLIGHT_CACHE.size > MAX_CACHE_SIZE) {
    const firstKey = HIGHLIGHT_CACHE.keys().next().value;
    if (firstKey) HIGHLIGHT_CACHE.delete(firstKey);
  }

  HIGHLIGHT_CACHE.set(cacheKey, result);
  return result;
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

    // Skip heavy Prism.js highlighting while code block is unclosed or huge mid-stream
    const shouldDeferHighlight = shouldDeferCodeHighlight({
      isStreaming,
      isClosed: chunk.isClosed,
      codeLength: chunk.code.length,
    });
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
              <span className="streaming-caret text-cyan-400" aria-hidden="true" />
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
 * Supports stable per-block RTL/LTR direction and inline zero-shift streaming cursor.
 */
const FormattedTextBlock: React.FC<{ text: string; showCursor?: boolean }> = React.memo(({ text, showCursor }) => {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let lastContentIdx = -1;
  for (let k = lines.length - 1; k >= 0; k--) {
    if ((lines.at(k) ?? '').trim() !== '') {
      lastContentIdx = k;
      break;
    }
  }
  const cursorInlineNode = showCursor ? (
    <span className="streaming-caret text-indigo-500 dark:text-cyan-400" aria-hidden="true" />
  ) : null;

  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    const isCursorLine = showCursor && i === lastContentIdx;

    // 1. Robust Markdown Table Parser (Handles Hindi, emojis, missing trailing pipes, and custom spacing)
    const isTableRow = (str: string) => {
      const t = str.trim();
      return t.includes('|') && (t.startsWith('|') || t.endsWith('|') || t.split('|').length >= 3);
    };

    if (isTableRow(line) && i + 1 < lines.length) {
      const nextLine = lines[i + 1].trim();
      const isTableSeparator = nextLine.includes('|') && /^[|:\s\-+]+$/.test(nextLine) && nextLine.includes('-');
      
      if (isTableSeparator) {
        const tableStartIdx = i;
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
          const rowLines = tableLines.slice(2);
          const rows = rowLines.map((r) => parseCells(r));
          const tableDir = resolveStableTextDirection(tableLines[0]);

          elements.push(
            <div key={`table-${tableStartIdx}`} dir={tableDir} className="my-3 overflow-x-auto rounded-2xl border border-slate-700/70 bg-[#0c0e16] shadow-2xl custom-scrollbar contain-content">
              <table className="w-full text-left border-collapse text-xs sm:text-[13px] min-w-[340px]">
                <thead>
                  <tr className="border-b border-slate-700/80 bg-gradient-to-r from-slate-900 via-[#151924] to-slate-900">
                    {headerCells.map((headerText, hIdx) => (
                      <th key={hIdx} dir={resolveStableTextDirection(headerText)} className="px-3.5 py-2.5 font-bold text-cyan-300 tracking-wide select-none border-r border-slate-800/50 last:border-r-0">
                        {renderInlineFormatting(headerText)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {rows.map((rowCells, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-800/40 transition-colors odd:bg-transparent even:bg-slate-900/40">
                      {rowCells.map((cellText, cIdx) => (
                        <td key={cIdx} dir={resolveStableTextDirection(cellText)} className="px-3.5 py-2.5 text-slate-200 align-top leading-relaxed border-r border-slate-800/30 last:border-r-0">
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

    const lineDir = resolveStableTextDirection(trimmed || line);

    // 2. Headings
    if (trimmed.startsWith('#### ')) {
      elements.push(
        <h4 key={`h4-${i}`} dir={lineDir} className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200 pt-1.5 pb-0.5">
          {renderInlineFormatting(trimmed.slice(5))}
          {isCursorLine && cursorInlineNode}
        </h4>
      );
      i++;
      continue;
    }
    if (trimmed.startsWith('### ')) {
      elements.push(
        <h3 key={`h3-${i}`} dir={lineDir} className="text-sm sm:text-base font-bold text-indigo-700 dark:text-teal-300 pt-2 pb-0.5">
          {renderInlineFormatting(trimmed.slice(4))}
          {isCursorLine && cursorInlineNode}
        </h3>
      );
      i++;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      elements.push(
        <h2 key={`h2-${i}`} dir={lineDir} className="text-base sm:text-lg font-bold text-slate-950 dark:text-white pt-2.5 pb-1 border-b border-slate-200 dark:border-slate-800/60">
          {renderInlineFormatting(trimmed.slice(3))}
          {isCursorLine && cursorInlineNode}
        </h2>
      );
      i++;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      elements.push(
        <h1 key={`h1-${i}`} dir={lineDir} className="text-lg sm:text-xl font-black text-slate-950 dark:text-white pt-3 pb-1">
          {renderInlineFormatting(trimmed.slice(2))}
          {isCursorLine && cursorInlineNode}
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
        <div key={`li-${i}`} dir={lineDir} className="flex items-start gap-2 pl-1.5 my-0.5">
          <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 dark:bg-teal-400 mt-2 flex-shrink-0" aria-hidden="true" />
          <span className="flex-1 leading-relaxed">
            {renderInlineFormatting(trimmed.slice(2))}
            {isCursorLine && cursorInlineNode}
          </span>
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
        <p key={`p-${i}`} dir={lineDir} className="leading-relaxed prose-wrap">
          {renderInlineFormatting(line)}
          {isCursorLine && cursorInlineNode}
        </p>
      );
    }
    i++;
  }

  return <div className="space-y-1 min-w-0 max-w-full">{elements}</div>;
});

FormattedTextBlock.displayName = 'FormattedTextBlock';

export const FormattedMessage: React.FC<FormattedMessageProps> = React.memo(({
  content,
  isStreaming,
  artifacts,
  renderArtifact,
}) => {
  const renderStartTimeRef = useRef(0);
  if (import.meta.env.DEV) {
    renderStartTimeRef.current = performance.now();
  }
  const hasRenderArtifact = Boolean(renderArtifact);

  // Unified prefix/tail split: IDENTICAL both while streaming and when finished so
  // every block keeps the exact same deterministic key across its entire lifecycle.
  const { prefix, tail } = useMemo(() => splitStreamingPrefixAndTail(content), [content]);

  // Cache completed prefix chunks per blank-line-delimited segment AND keep an
  // incremental fast-path so growing prefixes never re-scan already completed blocks.
  const prefixSegmentCacheRef = useRef<Map<string, { chunks: Chunk[]; textCount: number; codeCount: number }>>(new Map());
  const prevPrefixStateRef = useRef<{
    prefix: string;
    chunks: Chunk[];
    nextTextOffset: number;
    nextCodeOffset: number;
  }>({ prefix: '', chunks: [], nextTextOffset: 0, nextCodeOffset: 0 });

  const prefixPipeline = useMemo(() => {
    if (!prefix) {
      const empty = { prefix: '', chunks: [] as Chunk[], nextTextOffset: 0, nextCodeOffset: 0 };
      prevPrefixStateRef.current = empty;
      return empty;
    }

    const prev = prevPrefixStateRef.current;
    if (prev.prefix === prefix) {
      return prev;
    }

    const isIncrementalAppend = prev.prefix.length > 0 && prefix.startsWith(prev.prefix);
    const sliceToParse = isIncrementalAppend ? prefix.slice(prev.prefix.length) : prefix;
    const chunks: Chunk[] = isIncrementalAppend ? prev.chunks.slice() : [];
    let textOffset = isIncrementalAppend ? prev.nextTextOffset : 0;
    let codeOffset = isIncrementalAppend ? prev.nextCodeOffset : 0;

    const segments = splitStableMarkdownSegments(sliceToParse);
    const cache = prefixSegmentCacheRef.current;

    for (const seg of segments) {
      const cacheKey = `${textOffset}:${codeOffset}:${seg}`;
      let cached = cache.get(cacheKey);
      if (!cached) {
        const sanitizedSeg = sanitizeAiOutboundLinks(seg);
        const parsed = parseMessageChunksWithOffsets(sanitizedSeg, { textOffset, codeOffset });
        cached = {
          chunks: parsed.chunks,
          textCount: parsed.nextTextOffset - textOffset,
          codeCount: parsed.nextCodeOffset - codeOffset,
        };
        if (cache.size > 200) {
          const oldest = cache.keys().next().value;
          if (oldest) cache.delete(oldest);
        }
        cache.set(cacheKey, cached);
      }
      chunks.push(...cached.chunks);
      textOffset += cached.textCount;
      codeOffset += cached.codeCount;
    }

    const nextState = { prefix, chunks, nextTextOffset: textOffset, nextCodeOffset: codeOffset };
    prevPrefixStateRef.current = nextState;
    return nextState;
  }, [prefix]);

  // Active tail pipeline (uses cumulative offsets so keys match completed prefix identically)
  const sanitizedTail = useMemo(
    () => (tail ? sanitizeAiOutboundLinks(tail) : ''),
    [tail]
  );
  const tailPipeline = useMemo(
    () =>
      sanitizedTail
        ? parseMessageChunksWithOffsets(sanitizedTail, {
            textOffset: prefixPipeline.nextTextOffset,
            codeOffset: prefixPipeline.nextCodeOffset,
          })
        : { chunks: [] as Chunk[], nextTextOffset: prefixPipeline.nextTextOffset, nextCodeOffset: prefixPipeline.nextCodeOffset },
    [sanitizedTail, prefixPipeline.nextTextOffset, prefixPipeline.nextCodeOffset]
  );

  const prefixExpanded = useMemo(
    () =>
      prefixPipeline.chunks.length === 0
        ? { renderChunks: [] as RenderChunk[], usedIds: new Set<string>() }
        : hasRenderArtifact
        ? expandChunksWithArtifacts(prefixPipeline.chunks, artifacts)
        : { renderChunks: prefixPipeline.chunks, usedIds: new Set<string>() },
    [prefixPipeline.chunks, artifacts, hasRenderArtifact]
  );

  const tailExpanded = useMemo(
    () =>
      hasRenderArtifact
        ? expandChunksWithArtifacts(tailPipeline.chunks, artifacts, prefixExpanded.usedIds)
        : { renderChunks: tailPipeline.chunks, trailingArtifacts: [] as InChatArtifact[], usedIds: prefixExpanded.usedIds },
    [tailPipeline.chunks, artifacts, hasRenderArtifact, prefixExpanded.usedIds]
  );

  // Single flat unified render list -> ZERO prefix-/tail- key remount blink!
  const allRenderChunks = useMemo<RenderChunk[]>(
    () =>
      prefixExpanded.renderChunks.length === 0
        ? tailExpanded.renderChunks
        : tailExpanded.renderChunks.length === 0
        ? prefixExpanded.renderChunks
        : [...prefixExpanded.renderChunks, ...tailExpanded.renderChunks],
    [prefixExpanded.renderChunks, tailExpanded.renderChunks]
  );

  const lastChunkIdx = allRenderChunks.length - 1;
  const lastChunk = lastChunkIdx >= 0 ? allRenderChunks.at(lastChunkIdx) : undefined;
  const totalChunksCount = prefixPipeline.chunks.length + tailPipeline.chunks.length;
  const shouldShowFallbackCursor = Boolean(
    isStreaming && (!lastChunk || (lastChunk.type === 'artifact'))
  );

  useEffect(() => {
    if (!import.meta.env.DEV) return;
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
      {allRenderChunks.map((chunk, index) => {
        const isLast = index === lastChunkIdx;
        if (chunk.type === 'code') {
          return (
            <CodeBlockItem
              key={chunk.id}
              chunk={chunk}
              isStreaming={Boolean(isStreaming && isLast)}
            />
          );
        }

        if (chunk.type === 'artifact') {
          if (!renderArtifact) return null;
          return (
            <div key={chunk.id} className="my-3 relative z-20 min-w-0 w-full not-prose">
              {renderArtifact(chunk.artifact)}
            </div>
          );
        }

        return (
          <FormattedTextBlock
            key={chunk.id}
            text={chunk.text}
            showCursor={Boolean(isStreaming && isLast)}
          />
        );
      })}
      {shouldShowFallbackCursor && (
        <span className="streaming-caret text-indigo-500 dark:text-cyan-400" aria-hidden="true" />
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
