/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure free-tier Development Lab output parser.
 * Safely extracts runnable HTML/CSS/JS/React/Slide projects from model output:
 * 1) Strict JSON `{ projectTitle, summary, target, files, previewHtml, slides }`
 * 2) Lenient/truncated JSON recovery
 * 3) Fenced multi-file code blocks (e.g. ```html ... ``` or <!-- index.html -->)
 * 4) Raw standalone HTML document
 */

export interface DevLabParsedFile {
  path: string;
  language: string;
  content: string;
}

export interface DevLabParsedProject {
  projectTitle: string;
  summary: string;
  target: string;
  files: DevLabParsedFile[];
  previewHtml: string;
  slides?: Array<{ title: string; bullets: string[]; speakerNotes?: string }>;
}

function inferLanguageFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.md')) return 'markdown';
  return 'text';
}

function unescapeJsonStr(escaped: string): string {
  return escaped
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

function escapeHtmlLite(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function extractDevLabProjectFromOutput(
  rawText: string,
  fallbackTarget: string = 'web_app',
  fallbackTitle: string = 'DevLab Project'
): DevLabParsedProject & { isUsable: boolean } {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  const fenceStripped = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const tryParseJson = (candidate: string): Record<string, unknown> | null => {
    try {
      const value: unknown = JSON.parse(candidate);
      return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    } catch {
      try {
        const repaired = candidate
          .replace(/,\s*([}\]])/g, '$1')
          .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
        const value: unknown = JSON.parse(repaired);
        return value && typeof value === 'object' && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
  };

  let parsed: Record<string, unknown> | null = tryParseJson(fenceStripped);
  if (!parsed) {
    const jsonBlockMatch = cleaned.match(/```json\s*([\s\S]*?)```/i);
    if (jsonBlockMatch?.[1]) {
      parsed = tryParseJson(jsonBlockMatch[1].trim());
    }
  }
  if (!parsed) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      parsed = tryParseJson(cleaned.slice(firstBrace, lastBrace + 1));
    }
  }

  let projectTitle = String(parsed?.projectTitle || fallbackTitle).trim() || fallbackTitle;
  let summary = String(parsed?.summary || '').trim();
  const target = String(parsed?.target || fallbackTarget).trim() || fallbackTarget;
  let files: DevLabParsedFile[] = Array.isArray(parsed?.files)
    ? parsed.files
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object' && 'path' in f && (f as Record<string, unknown>).path && typeof (f as Record<string, unknown>).content === 'string'))
        .map((f) => ({
          path: String(f.path).trim().replace(/^\/+/, ''),
          language: String(f.language || inferLanguageFromPath(String(f.path))),
          content: String(f.content),
        }))
    : [];
  let previewHtml = typeof parsed?.previewHtml === 'string' ? parsed.previewHtml : '';
  const slides: Array<{ title: string; bullets: string[]; speakerNotes?: string }> | undefined = Array.isArray(parsed?.slides)
    ? (parsed.slides as Array<{ title: string; bullets: string[]; speakerNotes?: string }>)
    : undefined;

  // Partial JSON recovery when model truncates
  if (!parsed) {
    const titleM = cleaned.match(/"projectTitle"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (titleM?.[1]) projectTitle = unescapeJsonStr(titleM[1]).trim() || projectTitle;

    const sumM = cleaned.match(/"summary"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (sumM?.[1]) summary = unescapeJsonStr(sumM[1]).trim();

    const previewM = cleaned.match(/"previewHtml"\s*:\s*"((?:\\.|[^"\\])*)(?:"|$)/);
    if (previewM?.[1] && previewM[1].length > 60) {
      previewHtml = unescapeJsonStr(previewM[1]);
    }

    const fileObjRegex =
      /\{\s*"path"\s*:\s*"([^"]+)"\s*,\s*(?:"language"\s*:\s*"([^"]*)"\s*,\s*)?"content"\s*:\s*"((?:\\.|[^"\\])*)"\s*\}/g;
    let fm: RegExpExecArray | null;
    while ((fm = fileObjRegex.exec(cleaned)) !== null && files.length < 12) {
      const pathVal = fm[1].trim().replace(/^\/+/, '');
      const langVal = fm[2] || inferLanguageFromPath(pathVal);
      const contentVal = unescapeJsonStr(fm[3]);
      if (pathVal && contentVal) {
        files.push({ path: pathVal, language: langVal, content: contentVal });
      }
    }
  }

  // Fenced code block recovery (e.g. when model emits markdown files instead of JSON)
  if (files.length === 0 && !previewHtml) {
    const fenceRegex = /```([a-zA-Z0-9_+-]*)(?:\s+([^\n`]+))?\n([\s\S]*?)```/g;
    let match: RegExpExecArray | null;
    let autoIdx = 1;
    while ((match = fenceRegex.exec(cleaned)) !== null && files.length < 12) {
      const langTag = (match[1] || '').toLowerCase();
      if (langTag === 'json') continue;
      const hintLine = (match[2] || '').trim();
      const body = (match[3] || '').trim();
      if (!body || body.length < 20) continue;

      let filePath = '';
      if (hintLine && /^[a-zA-Z0-9_./-]+\.[a-zA-Z0-9]+$/.test(hintLine)) {
        filePath = hintLine.replace(/^\/+/, '');
      } else {
        const firstLineComment = body.match(/^(?:<!--\s*([^\s>]+)\s*-->|\/\/\s*([^\s]+)|\/\*\s*([^\s*]+)\s*\*\/)/);
        const candidatePath = (firstLineComment?.[1] || firstLineComment?.[2] || firstLineComment?.[3] || '').trim();
        if (candidatePath && /\.[a-zA-Z0-9]{1,8}$/.test(candidatePath)) {
          filePath = candidatePath.replace(/^\/+/, '');
        }
      }

      if (!filePath) {
        if (langTag === 'html' || /<!doctype\s+html|<html[\s>]/i.test(body)) {
          filePath = files.some((f) => f.path === 'index.html') ? `page-${autoIdx++}.html` : 'index.html';
        } else if (langTag === 'css') {
          filePath = files.some((f) => f.path === 'styles.css') ? `styles-${autoIdx++}.css` : 'styles.css';
        } else if (langTag === 'tsx' || langTag === 'jsx') {
          filePath = files.some((f) => f.path.endsWith(`.${langTag}`)) ? `src/Component${autoIdx++}.${langTag}` : `src/App.${langTag}`;
        } else if (langTag === 'ts' || langTag === 'typescript') {
          filePath = `src/module-${autoIdx++}.ts`;
        } else if (langTag === 'js' || langTag === 'javascript') {
          filePath = files.some((f) => f.path === 'app.js') ? `script-${autoIdx++}.js` : 'app.js';
        }
      }

      if (filePath) {
        files.push({
          path: filePath,
          language: langTag || inferLanguageFromPath(filePath),
          content: body,
        });
      }
    }
  }

  if (!previewHtml) {
    const htmlFile = files.find((f) => f.path.toLowerCase().endsWith('.html'));
    if (htmlFile) {
      previewHtml = htmlFile.content;
    } else {
      const htmlFence = cleaned.match(/```html?\s*([\s\S]*?)```/i);
      if (htmlFence?.[1]) {
        previewHtml = htmlFence[1].trim();
      } else if (!fenceStripped.startsWith('{') && /<!doctype\s+html|<html[\s>]/i.test(cleaned)) {
        previewHtml = cleaned;
      }
    }

    // Inline matching CSS & client JS files from files[] so fallback previewHtml never has broken local href/src
    if (previewHtml && files.length > 1) {
      const cssFiles = files.filter((f) => f.path.toLowerCase().endsWith('.css') && f.content.trim());
      const jsFiles = files.filter((f) => {
        const p = f.path.toLowerCase();
        if (!p.endsWith('.js') || p.endsWith('vite.config.js') || p.endsWith('server.js')) return false;
        if (/\b(?:require\s*\(\s*['"]express['"]|from\s+['"](?:express|node:|fs|path|http)['"]|app\.listen\s*\()/i.test(f.content)) {
          return false;
        }
        return Boolean(f.content.trim());
      });

      if (cssFiles.length > 0) {
        const cssNames = new Set(cssFiles.map((f) => f.path.split('/').pop()?.toLowerCase()));
        let removedLocalCss = false;
        previewHtml = previewHtml.replace(
          /<link\b[^>]*href=["'](?!https?:\/\/|\/\/)([^"']+)["'][^>]*>/gi,
          (tag: string, href: string) => {
            const base = String(href).split('?')[0].split('/').pop()?.toLowerCase();
            if (base && cssNames.has(base)) {
              removedLocalCss = true;
              return '';
            }
            return tag;
          }
        );
        if (removedLocalCss || !/<style\b/i.test(previewHtml)) {
          const cssBlock = `<style id="__devlab_inlined_css">\n${cssFiles.map((c) => `/* ${c.path} */\n${c.content}`).join('\n\n')}\n</style>`;
          previewHtml = /<\/head>/i.test(previewHtml)
            ? previewHtml.replace(/<\/head>/i, `${cssBlock}\n</head>`)
            : `${cssBlock}\n${previewHtml}`;
        }
      }

      if (jsFiles.length > 0) {
        const jsNames = new Set(jsFiles.map((f) => f.path.split('/').pop()?.toLowerCase()));
        let removedLocalJs = false;
        previewHtml = previewHtml.replace(
          /<script\b[^>]*src=["'](?!https?:\/\/|\/\/)([^"']+)["'][^>]*>\s*<\/script>/gi,
          (tag: string, src: string) => {
            const base = String(src).split('?')[0].split('/').pop()?.toLowerCase();
            if (base && jsNames.has(base)) {
              removedLocalJs = true;
              return '';
            }
            return tag;
          }
        );
        if (removedLocalJs) {
          const combinedJs = jsFiles.map((j) => `// ${j.path}\n${j.content}`).join('\n\n');
          const hasModuleSyntax = /\bimport\s+[\w{*\s,]+\s+from\s+['"]/.test(combinedJs);
          const jsBlock = `<script id="__devlab_inlined_js"${hasModuleSyntax ? ' type="module"' : ''}>\n${combinedJs}\n</script>`;
          previewHtml = /<\/body>/i.test(previewHtml)
            ? previewHtml.replace(/<\/body>/i, `${jsBlock}\n</body>`)
            : `${previewHtml}\n${jsBlock}`;
        }
      }
    }
  }

  if (!previewHtml && Array.isArray(slides) && slides.length > 0) {
    previewHtml = `<!DOCTYPE html><html><body style="background:#08090C;color:#f8fafc;font-family:system-ui;padding:24px;"><h2>${escapeHtmlLite(projectTitle)}</h2>${slides
      .map(
        (s, idx: number) =>
          `<div style="margin:14px 0;padding:16px;background:#111318;border:1px solid #262935;border-radius:12px;"><h3>${idx + 1}. ${escapeHtmlLite(s.title || '')}</h3><ul>${(s.bullets || [])
            .map((b: string) => `<li>${escapeHtmlLite(b)}</li>`)
            .join('')}</ul></div>`
      )
      .join('')}</body></html>`;
  }

  if (previewHtml) {
    const openStyles = (previewHtml.match(/<style\b/gi) || []).length;
    const closeStyles = (previewHtml.match(/<\/style>/gi) || []).length;
    if (openStyles > closeStyles) {
      previewHtml += '\n</style>';
    }
    if (!/<\/html>/i.test(previewHtml) && /<html|<body|<!doctype/i.test(previewHtml)) {
      previewHtml += '\n</body></html>';
    }
  }

  if (files.length === 0 && previewHtml) {
    files = [{ path: 'index.html', language: 'html', content: previewHtml }];
  }

  const openScripts = (previewHtml.match(/<script\b/gi) || []).length;
  const closeScripts = (previewHtml.match(/<\/script>/gi) || []).length;
  const hasUnclosedTruncatedScript = openScripts > closeScripts;

  const isUsable = Boolean(
    !hasUnclosedTruncatedScript &&
      ((previewHtml && previewHtml.trim().length > 60 && !previewHtml.trim().startsWith('{')) ||
        (Array.isArray(slides) && slides.length > 0) ||
        files.length > 0)
  );

  return {
    isUsable,
    projectTitle,
    summary: summary || `${target} project generated cleanly.`,
    target,
    files,
    previewHtml,
    slides,
  };
}
