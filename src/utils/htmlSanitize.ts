/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Strict DOMPurify HTML sanitization helpers for rich email/HTML and code-highlight rendering.
 * Fully isomorphic with runtime fallback for Node.js test/SSR environments.
 */
import DOMPurify from 'dompurify';

interface PurifierLike {
  sanitize: (dirty: string, cfg?: Record<string, unknown>) => string;
}

function getPurifier(): PurifierLike | null {
  if (typeof window !== 'undefined') {
    const dp = DOMPurify as unknown as PurifierLike | ((win: Window) => PurifierLike);
    if (typeof (dp as PurifierLike)?.sanitize === 'function') {
      return dp as PurifierLike;
    }
    if (typeof dp === 'function') {
      try {
        return dp(window);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function nodeFallbackSanitizeRichHtml(input: string): string {
  return input
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, '')
    .replace(/<embed\b[^<]*(?:(?!<\/embed>)<[^<]*)*<\/embed>/gi, '')
    .replace(/<form\b[^<]*(?:(?!<\/form>)<[^<]*)*<\/form>/gi, '')
    .replace(/<meta\b[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\b(href|src|action|formaction)\s*=\s*(?:"\s*(?:javascript|vbscript|data:\s*(?:text\/html|text\/javascript|application\/xhtml\+xml))[^"]*"|'\s*(?:javascript|vbscript|data:\s*(?:text\/html|text\/javascript|application\/xhtml\+xml))[^']*'|(?:javascript|vbscript|data:\s*(?:text\/html|text\/javascript|application\/xhtml\+xml))[^\s>]*)/gi, '$1="#"');
}

function nodeFallbackSanitizeCodeHighlightHtml(input: string): string {
  return input
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

export function sanitizeRichHtml(dirtyHtml: string): string {
  const input = String(dirtyHtml || '');
  if (!input) return '';
  const purifier = getPurifier();
  if (purifier && typeof purifier.sanitize === 'function') {
    return purifier.sanitize(input, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'textarea', 'select', 'button', 'meta', 'base'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'onchange', 'onsubmit', 'srcdoc'],
    });
  }
  return nodeFallbackSanitizeRichHtml(input);
}

export function sanitizeCodeHighlightHtml(dirtyHtml: string): string {
  const input = String(dirtyHtml || '');
  if (!input) return '';
  const purifier = getPurifier();
  if (purifier && typeof purifier.sanitize === 'function') {
    return purifier.sanitize(input, {
      ALLOWED_TAGS: ['span', 'br', 'code'],
      ALLOWED_ATTR: ['class'],
    });
  }
  return nodeFallbackSanitizeCodeHighlightHtml(input);
}
