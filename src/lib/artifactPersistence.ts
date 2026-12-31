/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure helpers to persist Auto-Fixed / edited artifact code directly into the
 * owning chat message (and session list) so fixes survive chat switches and refreshes
 * without touching unrelated messages or sibling artifacts in the same turn.
 */

import type { ChatSession, InChatArtifact, MobileChatMessage } from '../types';

export interface ArtifactMatchMeta {
  artifactId?: string;
  title?: string;
  language?: string;
  index?: number;
}

export interface ArtifactReplaceResult {
  updatedContent: string;
  replaced: boolean;
}

export interface ApplyArtifactFixParams extends ArtifactMatchMeta {
  messageId: string;
  previousRawContent: string;
  fixedRawContent: string;
}

function normalizeEol(text: string): string {
  return String(text || '').replace(/\r\n/g, '\n');
}

function ensureClosingFenceIfNeeded(
  messageContent: string,
  matchStart: number,
  matchEnd: number,
  replacement: string
): string {
  const before = messageContent.slice(0, matchStart);
  const after = messageContent.slice(matchEnd);
  const beforeFences = before.match(/(?:^|\n)[ \t]*```/g);
  const insideOpenFence = Boolean(beforeFences && beforeFences.length % 2 === 1);
  if (!insideOpenFence) return replacement;
  const trimmedAfter = after.trimStart();
  if (trimmedAfter.startsWith('```')) return replacement;
  const cleanReplacement = replacement.replace(/\s+$/, '');
  return `${cleanReplacement}\n\`\`\``;
}

interface FencedBlockSpan {
  fullStart: number;
  fullEnd: number;
  innerStart: number;
  innerEnd: number;
  lang: string;
  inner: string;
  closed: boolean;
}

function findFencedCodeBlocks(content: string): FencedBlockSpan[] {
  const blocks: FencedBlockSpan[] = [];
  const regex = /(?:^|\n)([ \t]*```([a-zA-Z0-9:_-]*)[ \t]*\r?\n)([\s\S]*?)(\r?\n[ \t]*```[ \t]*(?=\r?\n|$)|$)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const leadingNewline = match[0].startsWith('\n') ? 1 : 0;
    const fullStart = match.index + leadingNewline;
    const header = match[1] || '';
    const lang = (match[2] || '').toLowerCase();
    const inner = match[3] || '';
    const footer = match[4] || '';
    const innerStart = fullStart + header.length;
    const innerEnd = innerStart + inner.length;
    const fullEnd = innerEnd + footer.length;
    const closed = footer.includes('```');
    blocks.push({ fullStart, fullEnd, innerStart, innerEnd, lang, inner, closed });
  }
  return blocks;
}

function findAllOccurrences(haystack: string, needle: string): number[] {
  const positions: number[] = [];
  if (!needle) return positions;
  let cursor = 0;
  while (cursor <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, cursor);
    if (found === -1) break;
    positions.push(found);
    cursor = found + Math.max(1, needle.length);
  }
  return positions;
}

function stripOuterCodeFenceIfWrapped(code: string): string {
  const trimmed = String(code || '').trim();
  const match = /^```[a-zA-Z0-9:_-]*[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/.exec(trimmed);
  return match ? match[1] : code;
}

/**
 * Replaces ONLY the matching artifact code inside `messageContent`, preserving
 * surrounding prose, markdown fences, and any other artifacts in the same message.
 */
export function replaceArtifactCodeInMessageContent(
  messageContent: string,
  previousRawContent: string,
  updatedRawContent: string,
  meta?: ArtifactMatchMeta
): ArtifactReplaceResult {
  const source = String(messageContent || '');
  const prevRaw = String(previousRawContent || '');
  const nextRaw = String(updatedRawContent || '');
  if (!source || !nextRaw.trim()) {
    return { updatedContent: source, replaced: false };
  }
  if (prevRaw && prevRaw === nextRaw) {
    return { updatedContent: source, replaced: false };
  }

  const cleanPrev = prevRaw.trim();
  const blocks = findFencedCodeBlocks(source);

  // Strategy 1: Exact substring match (select occurrence by meta.index when duplicated)
  if (cleanPrev) {
    const exactPositions = findAllOccurrences(source, prevRaw);
    if (exactPositions.length > 0) {
      const targetPos =
        exactPositions.length === 1
          ? exactPositions.at(0)
          : exactPositions.at(Math.min(meta?.index ?? 0, exactPositions.length - 1));
      if (targetPos !== undefined) {
        const endPos = targetPos + prevRaw.length;
        const innerReplacement = stripOuterCodeFenceIfWrapped(nextRaw);
        const safeReplacement = ensureClosingFenceIfNeeded(source, targetPos, endPos, innerReplacement);
        return {
          updatedContent: `${source.slice(0, targetPos)}${safeReplacement}${source.slice(endPos)}`,
          replaced: true,
        };
      }
    }

    // Strategy 1b: Exact trimmed substring match
    const trimmedPositions = findAllOccurrences(source, cleanPrev);
    if (trimmedPositions.length > 0) {
      const targetPos =
        trimmedPositions.length === 1
          ? trimmedPositions.at(0)
          : trimmedPositions.at(Math.min(meta?.index ?? 0, trimmedPositions.length - 1));
      if (targetPos !== undefined) {
        const endPos = targetPos + cleanPrev.length;
        const innerReplacement = stripOuterCodeFenceIfWrapped(nextRaw);
        const safeReplacement = ensureClosingFenceIfNeeded(source, targetPos, endPos, innerReplacement);
        return {
          updatedContent: `${source.slice(0, targetPos)}${safeReplacement}${source.slice(endPos)}`,
          replaced: true,
        };
      }
    }
  }

  // Strategy 2: Normalized EOL match against fenced code blocks
  if (cleanPrev && blocks.length > 0) {
    const normPrev = normalizeEol(cleanPrev);
    const matchingBlock = blocks.find((b) => normalizeEol(b.inner).trim() === normPrev);
    if (matchingBlock) {
      const innerReplacement = stripOuterCodeFenceIfWrapped(nextRaw).replace(/\s+$/, '');
      const footer = matchingBlock.closed ? '' : '\n```';
      return {
        updatedContent: `${source.slice(0, matchingBlock.innerStart)}${innerReplacement}${footer}${source.slice(matchingBlock.innerEnd)}`,
        replaced: true,
      };
    }

    // Strategy 3: Prefix anchor match for merged or truncated HTML/script/code blocks
    const anchorLen = Math.min(120, normPrev.length);
    if (anchorLen >= 24) {
      const prevAnchor = normPrev.slice(0, anchorLen);
      const anchorBlock = blocks.find((b) => normalizeEol(b.inner).trim().startsWith(prevAnchor));
      if (anchorBlock) {
        const innerReplacement = stripOuterCodeFenceIfWrapped(nextRaw).replace(/\s+$/, '');
        const footer = anchorBlock.closed ? '' : '\n```';
        return {
          updatedContent: `${source.slice(0, anchorBlock.innerStart)}${innerReplacement}${footer}${source.slice(anchorBlock.innerEnd)}`,
          replaced: true,
        };
      }
    }
  }

  // Strategy 4: Language-matched single candidate block when React JSX wrapper transformed rawContent
  if (blocks.length > 0) {
    const isHtmlFix = /<!doctype\s+html|<html[\s>]/i.test(nextRaw);
    const targetLang = (meta?.language || '').toLowerCase();
    const candidates = blocks.filter((b) => {
      if (targetLang && (b.lang === targetLang || b.lang.startsWith(`${targetLang}:`))) return true;
      if (isHtmlFix && /^(?:html|xml|svg|widget|jsx|tsx|react)/.test(b.lang)) return true;
      return false;
    });
    const chosenBlock =
      candidates.length === 1
        ? candidates.at(0)
        : typeof meta?.index === 'number'
        ? candidates.at(meta.index)
        : undefined;
    if (chosenBlock) {
      const innerReplacement = stripOuterCodeFenceIfWrapped(nextRaw).replace(/\s+$/, '');
      const beforeBlock = source.slice(0, chosenBlock.fullStart);
      const afterBlock = source.slice(chosenBlock.fullEnd);
      const fenceHeader = isHtmlFix && /^(?:jsx|tsx|react)/.test(chosenBlock.lang)
        ? '```html\n'
        : source.slice(chosenBlock.fullStart, chosenBlock.innerStart);
      const footer = chosenBlock.closed ? source.slice(chosenBlock.innerEnd, chosenBlock.fullEnd) : '\n```';
      return {
        updatedContent: `${beforeBlock}${fenceHeader}${innerReplacement}${footer}${afterBlock}`,
        replaced: true,
      };
    }
  }

  return { updatedContent: source, replaced: false };
}

/**
 * Updates ONLY the targeted message and ONLY the matching artifact inside it.
 * Unrelated messages and sibling artifacts in the same message remain untouched.
 */
export function applyArtifactFixToMessages(
  messages: ReadonlyArray<MobileChatMessage>,
  params: ApplyArtifactFixParams
): { messages: MobileChatMessage[]; updated: boolean } {
  const { messageId, artifactId, previousRawContent, fixedRawContent, title, language, index } = params;
  if (!messageId || !fixedRawContent || !fixedRawContent.trim()) {
    return { messages: [...messages], updated: false };
  }

  let updated = false;
  const nextMessages = messages.map((msg) => {
    if (msg.id !== messageId) return msg;

    const replacedResult = replaceArtifactCodeInMessageContent(
      msg.content || '',
      previousRawContent,
      fixedRawContent,
      { artifactId, title, language, index }
    );

    let artifactsChanged = false;
    let nextArtifacts: InChatArtifact[] | undefined = msg.artifacts;
    if (Array.isArray(msg.artifacts) && msg.artifacts.length > 0) {
      const normPrev = normalizeEol(previousRawContent).trim();
      nextArtifacts = msg.artifacts.map((art) => {
        const idMatches = Boolean(artifactId && art.id === artifactId);
        const contentMatches = Boolean(normPrev && normalizeEol(art.rawContent || '').trim() === normPrev);
        if (!idMatches && !contentMatches) return art;
        artifactsChanged = true;
        return {
          ...art,
          rawContent: fixedRawContent,
          ...(art.type === 'widget' || art.language === 'html' || art.previewHtml !== undefined
            ? { previewHtml: fixedRawContent }
            : {}),
        };
      });
    }

    if (!replacedResult.replaced && !artifactsChanged) {
      return msg;
    }

    updated = true;
    return {
      ...msg,
      content: replacedResult.replaced ? replacedResult.updatedContent : msg.content,
      ...(artifactsChanged ? { artifacts: nextArtifacts } : {}),
    };
  });

  return { messages: nextMessages, updated };
}

/**
 * Pure session-list updater used by App.tsx and unit tests to guarantee
 * persistence updates stay isolated to the owning session and message.
 */
export function persistArtifactFixToSessionList(
  sessions: ReadonlyArray<ChatSession>,
  sessionId: string,
  params: ApplyArtifactFixParams
): { sessions: ChatSession[]; updated: boolean } {
  let updated = false;
  const nextSessions = sessions.map((session) => {
    if (session.id !== sessionId) return session;
    const res = applyArtifactFixToMessages(session.messages || [], params);
    if (!res.updated) return session;
    updated = true;
    return {
      ...session,
      updatedAt: new Date().toISOString(),
      messages: res.messages,
    };
  });
  return { sessions: nextSessions, updated };
}
