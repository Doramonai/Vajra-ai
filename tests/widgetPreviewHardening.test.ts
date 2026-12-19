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
});
