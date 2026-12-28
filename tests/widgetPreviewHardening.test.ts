import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  prepareRunnableHtmlDocument,
  rewriteInlineEventHandlers,
} from '../src/utils/widgetRuntime.ts';
import { extractDevLabProjectFromOutput } from '../src/lib/devlabParser.ts';

const ROOT = process.cwd();

describe('Widget Preview & DevLab Coding Hardening Regression', () => {
  it('rewrites inline HTML event attributes to CSP-safe data-oa-* outside script/style blocks', () => {
    const input = `<!DOCTYPE html>
<html>
  <head>
    <style>/* onclick="ignoredInCss()" */</style>
  </head>
  <body>
    <button id="btn" onclick="openProject('alpha')">Open</button>
    <form onsubmit="handleSubmit(event)">
      <input type="text" onchange="saveName(this)" />
    </form>
    <script>
      const sample = '<button onclick="doNotTouchInsideScript()">X</button>';
      function openProject(name) { window.__opened = name; }
    </script>
  </body>
</html>`;

    const rewritten = rewriteInlineEventHandlers(input);
    assert.ok(rewritten.includes('data-oa-onclick="openProject(\'alpha\')"'));
    assert.ok(rewritten.includes('data-oa-onsubmit="handleSubmit(event)"'));
    assert.ok(rewritten.includes('data-oa-onchange="saveName(this)"'));
    const rewrittenMarkupOnly = rewritten
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '');
    assert.ok(!/\son(?:click|submit|change)=/i.test(rewrittenMarkupOnly));
    // Must not touch code inside <script> or <style>
    assert.ok(rewritten.includes('/* onclick="ignoredInCss()" */'));
    assert.ok(rewritten.includes(`const sample = '<button onclick="doNotTouchInsideScript()">X</button>';`));
  });

  it('injects white-screen link/form guards, opaque-origin shims, and CSP-safe dispatcher without eval', async () => {
    const vm = await import('node:vm');
    const out = prepareRunnableHtmlDocument(
      `<!DOCTYPE html><html><head></head><body><a href="#projects">Projects</a><button onclick="go()">Go</button><form><button type="submit">Send</button></form><script>function go(){}</script></body></html>`,
      { title: 'Portfolio Test', enableConsoleBridge: true }
    );

    assert.ok(out.includes('data-oa-onclick="go()"'));
    assert.ok(out.includes('window.history.pushState'));
    assert.ok(out.includes('Object.defineProperty(document, \'cookie\''));
    assert.ok(out.includes('Preview Navigation:'));
    assert.ok(out.includes('Form Preview:'));
    const guardScriptMatch = out.match(/<script id="__widget_err_guard">([\s\S]*?)<\/script>/);
    assert.ok(guardScriptMatch?.[1], 'Expected __widget_err_guard script to be injected');
    assert.ok(!/\beval\s*\(/.test(guardScriptMatch[1]));
    assert.ok(!/\bnew\s+Function\s*\(/.test(guardScriptMatch[1]));
    // Verify emitted inline JS inside srcDoc compiles with zero syntax errors
    assert.doesNotThrow(() => new vm.Script(guardScriptMatch[1]));
  });

  it('inlines matching styles.css and app.js when extractDevLabProjectFromOutput falls back to index.html', () => {
    const rawJson = JSON.stringify({
      projectTitle: 'Creator Portfolio',
      summary: 'Interactive portfolio site',
      target: 'web_app',
      files: [
        {
          path: 'index.html',
          language: 'html',
          content:
            '<!DOCTYPE html><html><head><link rel="stylesheet" href="styles.css"></head><body><h1>Hello</h1><button id="cta">Click</button><script src="app.js"></script></body></html>',
        },
        {
          path: 'styles.css',
          language: 'css',
          content: 'body { background: #0b1020; color: #f8fafc; }',
        },
        {
          path: 'app.js',
          language: 'javascript',
          content: 'document.getElementById("cta").addEventListener("click", () => { document.body.dataset.clicked = "1"; });',
        },
      ],
      previewHtml: '',
      slides: [],
    });

    const parsed = extractDevLabProjectFromOutput(rawJson, 'web_app', 'Fallback');
    assert.equal(parsed.isUsable, true);
    assert.ok(parsed.previewHtml.includes('id="__devlab_inlined_css"'));
    assert.ok(parsed.previewHtml.includes('background: #0b1020'));
    assert.ok(parsed.previewHtml.includes('id="__devlab_inlined_js"'));
    assert.ok(!parsed.previewHtml.includes('href="styles.css"'));
    assert.ok(!parsed.previewHtml.includes('src="app.js"'));
  });

  it('verifies devlab.ts enforces no-inline-event rule, routes portfolios to gemini-helium with 65536 tokens, and retries MEDIUM', () => {
    const devlabSrc = fs.readFileSync(path.join(ROOT, 'src/server/routes/devlab.ts'), 'utf8');
    assert.match(devlabSrc, /NEVER use inline HTML event attributes/i);
    assert.match(devlabSrc, /portfolio\|landing\\s\*page\|website/i);
    assert.match(devlabSrc, /m === 'gemini-helium' \? 65536/);
    assert.match(devlabSrc, /const retryLevel = 'MEDIUM';/);
    assert.ok(!devlabSrc.includes("const retryLevel = m === 'gemini-helium' ? 'MINIMAL' : 'MEDIUM';"));
  });

  it('keeps DevelopmentLab previewHtml preference safe and preserves strict sandbox isolation', () => {
    const devlabUi = fs.readFileSync(path.join(ROOT, 'src/components/DevelopmentLab.tsx'), 'utf8');
    assert.ok(devlabUi.includes('previewIsSelfContained'));
    assert.ok(devlabUi.includes('shouldInlineJs'));
    assert.ok(!devlabUi.includes('allow-same-origin'));
    assert.ok(devlabUi.includes('gemini-helium'));
  });

  it('allows blob: download links, shows sandbox fallback banner, and blocks javascript:, vbscript:, data:, bare blob:, and external redirects', async () => {
    const vm = await import('node:vm');
    const out = prepareRunnableHtmlDocument(
      `<!DOCTYPE html><html><head></head><body><a href="blob:https://example.local/123" download="report.json">Export</a></body></html>`,
      { title: 'Download Guard Test', includeBlankWatchdog: false }
    );
    const guardScriptMatch = out.match(/<script id="__widget_err_guard">([\s\S]*?)<\/script>/);
    assert.ok(guardScriptMatch?.[1], 'Expected __widget_err_guard script to be injected');

    interface MockAnchor {
      tagName: string;
      parentNode: MockDocument;
      download: string | undefined;
      getAttribute: (k: string) => string | null;
      hasAttribute: (k: string) => boolean;
      setAttribute: (k: string, v: string) => void;
    }
    interface MockClickEvent {
      target: MockAnchor;
      defaultPrevented: boolean;
      preventDefault: () => void;
      stopPropagation: () => void;
    }
    interface MockElement {
      id: string;
      style: { cssText: string };
      textContent: string;
      remove: () => void;
      parentNode: MockBody;
    }
    interface MockBody {
      appendChild: (el: MockElement) => void;
    }
    interface MockDocument {
      readyState: string;
      body: MockBody;
      documentElement: MockBody;
      cookie: string;
      addEventListener: (type: string, fn: (ev: MockClickEvent) => void) => void;
      getElementById: () => null;
      querySelector: () => null;
      createElement: () => MockElement;
    }

    function createGuardHarness(sandboxAttr: string | null) {
      const clickListeners: Array<(ev: MockClickEvent) => void> = [];
      const banners: string[] = [];
      const mockBody: MockBody = {
        appendChild(el: MockElement) {
          banners.push(String(el.textContent || ''));
        },
      };
      const mockDocument: MockDocument = {
        readyState: 'complete',
        body: mockBody,
        documentElement: mockBody,
        cookie: '',
        addEventListener(type: string, fn: (ev: MockClickEvent) => void) {
          if (type === 'click') clickListeners.push(fn);
        },
        getElementById() {
          return null;
        },
        querySelector() {
          return null;
        },
        createElement() {
          return { id: '', style: { cssText: '' }, textContent: '', remove() {}, parentNode: mockBody };
        },
      };
      const mockWindow = {
        history: { pushState() {}, replaceState() {} },
        addEventListener() {},
        setTimeout,
        clearTimeout,
        frameElement: sandboxAttr === null ? null : { getAttribute: (k: string) => (k === 'sandbox' ? sandboxAttr : null) },
      };
      const ctx = vm.createContext({
        window: mockWindow,
        document: mockDocument,
        console,
        setTimeout,
        clearTimeout,
        Event: class Event { constructor(public type: string) {} },
      });
      new vm.Script(guardScriptMatch![1]).runInContext(ctx);

      function clickAnchor(attrs: Record<string, string>) {
        const stored = new Map(Object.entries(attrs));
        const anchor: MockAnchor = {
          tagName: 'A',
          parentNode: mockDocument,
          download: stored.has('download') ? stored.get('download') : undefined,
          getAttribute: (k: string) => (stored.has(k) ? stored.get(k)! : null),
          hasAttribute: (k: string) => stored.has(k),
          setAttribute: (k: string, v: string) => {
            stored.set(k, v);
          },
        };
        const ev: MockClickEvent = {
          target: anchor,
          defaultPrevented: false,
          preventDefault() {
            this.defaultPrevented = true;
          },
          stopPropagation() {},
        };
        for (const fn of clickListeners) fn(ev);
        return { ev, stored, banners: [...banners] };
      }

      return { clickAnchor, banners };
    }

    // 1. Legitimate blob: anchor with download attribute is allowed when sandbox permits downloads
    const permissive = createGuardHarness('allow-scripts allow-downloads');
    const blobOk = permissive.clickAnchor({ href: 'blob:https://example.local/abc-123', download: 'report.json' });
    assert.equal(blobOk.ev.defaultPrevented, false, 'blob: link with download attribute must not be blocked');
    assert.equal(blobOk.banners.length, 0, 'No fallback banner expected when allow-downloads is present');

    // 2. Legitimate blob: anchor with download attribute in restricted sandbox stays unblocked and shows fallback banner
    const restricted = createGuardHarness('allow-scripts allow-forms');
    const blobRestricted = restricted.clickAnchor({ href: 'blob:https://example.local/abc-123', download: 'report.json' });
    assert.equal(blobRestricted.ev.defaultPrevented, false, 'blob: download click must remain unblocked');
    assert.ok(blobRestricted.banners.some((b) => b.includes('Download Fallback:')));

    // 3. Bare blob: anchor without download attribute stays strictly blocked
    const blobNoDownload = permissive.clickAnchor({ href: 'blob:https://example.local/abc-123' });
    assert.equal(blobNoDownload.ev.defaultPrevented, true, 'blob: link without download must be blocked');

    // 4. javascript:, vbscript:, and data: HTML links remain strictly blocked
    assert.equal(permissive.clickAnchor({ href: 'javascript:alert(1)' }).ev.defaultPrevented, true);
    assert.equal(permissive.clickAnchor({ href: 'java\tscript:alert(1)' }).ev.defaultPrevented, true);
    assert.equal(permissive.clickAnchor({ href: 'vbscript:msgbox(1)' }).ev.defaultPrevented, true);
    assert.equal(permissive.clickAnchor({ href: 'data:text/html,<script>alert(1)</script>' }).ev.defaultPrevented, true);

    // 5. External untrusted top-level/parent/protocol-relative redirects remain blocked; plain https opens safely in _blank
    assert.equal(permissive.clickAnchor({ href: 'https://evil.example/phish', target: '_top' }).ev.defaultPrevented, true);
    assert.equal(permissive.clickAnchor({ href: 'https://evil.example/phish', target: '_parent' }).ev.defaultPrevented, true);
    assert.equal(permissive.clickAnchor({ href: '//evil.example/redirect' }).ev.defaultPrevented, true);
    const safeExternal = permissive.clickAnchor({ href: 'https://example.com/docs' });
    assert.equal(safeExternal.ev.defaultPrevented, false);
    assert.equal(safeExternal.stored.get('target'), '_blank');
    assert.equal(safeExternal.stored.get('rel'), 'noopener noreferrer');
  });

  it('includes offline zero-CDN, URL.revokeObjectURL, and download-fallback rules in server.ts STRICT WIDGET RULES', () => {
    const serverSrc = ['server.ts', 'src/server/chat/chatNonStreamFlow.ts']
      .map((rel) => path.join(ROOT, rel))
      .filter((p) => fs.existsSync(p))
      .map((p) => fs.readFileSync(p, 'utf8'))
      .join('\n');
    assert.match(serverSrc, /zero-CDN self-contained HTML\/CSS\/Canvas\/JS/i);
    assert.match(serverSrc, /URL\.revokeObjectURL/);
    assert.match(serverSrc, /copy-to-clipboard \/ text-preview fallback/i);
  });
});
