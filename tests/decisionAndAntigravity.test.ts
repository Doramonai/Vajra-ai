/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit Tests for Gemini Decisions API (gemini-decision-2) and Free-Tier DevLab Parser
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runBackgroundDecision, GEMINI_DECISION_MODEL } from '../src/lib/decisionEngine.ts';
import { extractDevLabProjectFromOutput } from '../src/lib/devlabParser.ts';

describe('Decision Engine and DevLab Tests (Paid Antigravity Removed)', () => {
  describe('1. gemini-decision-2 & Background Decision Engine', () => {
    it('exports GEMINI_DECISION_MODEL as gemini-decision-2', () => {
      assert.equal(GEMINI_DECISION_MODEL, 'gemini-decision-2');
    });

    it('returns null cleanly when no keys or valid inputs are provided', async () => {
      const res = await runBackgroundDecision(
        '',
        { test: { type: 'noul', instructions: 'test' } },
        { geminiKey: '', nvidiaKey: '', groqKey: '' },
        50
      );
      assert.equal(res, null);
    });
  });

  describe('2. Free-Tier DevLab Project Parser (devlabParser.ts)', () => {
    it('extracts runnable DevLab projects from JSON and fenced HTML, rejecting unclosed script tags', () => {
      const jsonProject = extractDevLabProjectFromOutput(
        JSON.stringify({
          projectTitle: 'Arcade Shooter',
          summary: '60fps shooter',
          target: 'web_app',
          files: [{ path: 'index.html', language: 'html', content: '<!DOCTYPE html><html><body><canvas id="c"></canvas><script>console.log(1);</script></body></html>' }],
          previewHtml: '<!DOCTYPE html><html><body><canvas id="c"></canvas><script>console.log(1);</script></body></html>',
        }),
        'web_app',
        'Fallback'
      );
      assert.equal(jsonProject.isUsable, true);
      assert.equal(jsonProject.projectTitle, 'Arcade Shooter');
      assert.equal(jsonProject.files.length, 1);

      const fencedHtml = extractDevLabProjectFromOutput(
        'Here is your app:\n```html index.html\n<!DOCTYPE html><html><body><h1>Hello World App Demo</h1><script>document.title="OK";</script></body></html>\n```',
        'web_app',
        'Fenced App'
      );
      assert.equal(fencedHtml.isUsable, true);
      assert.ok(fencedHtml.previewHtml.includes('Hello World App Demo'));

      const truncated = extractDevLabProjectFromOutput(
        '<!DOCTYPE html><html><body><canvas></canvas><script>const x = 1; // cut off',
        'web_app',
        'Broken'
      );
      assert.equal(truncated.isUsable, false);
    });
  });

  describe('3. server.ts & DevelopmentLab Regression Guards', () => {
    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    const devlabSrc = fs.readFileSync(path.resolve('src/server/routes/devlab.ts'), 'utf8');

    it('preserves ThinkingLevel.MEDIUM mapping for gemini-4-hydrogen', () => {
      assert.ok(serverSrc.includes('ThinkingLevel.MEDIUM'));
      assert.ok(serverSrc.includes("rawUpper === 'MEDIUM'"));
    });

    it('confirms paid v1beta/interactions Antigravity agent is completely removed', () => {
      assert.equal(fs.existsSync(path.resolve('src/lib/antigravityClient.ts')), false);
      assert.equal(fs.existsSync(path.resolve('src/server/routes/antigravity.ts')), false);
      assert.ok(!serverSrc.includes("'/api/antigravity'"));
      assert.ok(!serverSrc.includes('createAntigravityRouter'));
    });

    it('configures extended timeout (>= 180s) for gemini-4-hydrogen DevLab builds', () => {
      assert.match(devlabSrc, /180_000|180000/);
    });

    it('configures gemini-helium with 1M context, minimal/high thinking, no temperature override, and GOOGLE_API_KEY support', async () => {
      const { AVAILABLE_MODELS } = await import('../src/lib/models.ts');
      const { buildGeminiThinkingConfig } = await import('../server.ts');

      const helium = AVAILABLE_MODELS.find((m) => m.id === 'gemini-helium');
      assert.ok(helium, 'gemini-helium must be registered in AVAILABLE_MODELS');
      assert.equal(helium.name, 'Gemini Helium (Fast & Smart)');
      assert.equal(helium.tier, 'gemini');
      assert.equal(helium.contextWindow, 1_048_576);

      const defaultCfg = buildGeminiThinkingConfig('gemini-helium', undefined, false, false);
      assert.equal(String(defaultCfg.thinkingLevel).toUpperCase(), 'LOW');
      const defaultWithThoughtsCfg = buildGeminiThinkingConfig('gemini-helium', undefined, true, false);
      assert.equal(String(defaultWithThoughtsCfg.thinkingLevel).toUpperCase(), 'MEDIUM');

      const minimalCfg = buildGeminiThinkingConfig('gemini-helium', 'MINIMAL', false, false);
      assert.equal(String(minimalCfg.thinkingLevel).toUpperCase(), 'MINIMAL');

      const xhighCfg = buildGeminiThinkingConfig('gemini-helium', 'XHIGH', true, false);
      assert.equal(String(xhighCfg.thinkingLevel).toUpperCase(), 'XHIGH');
      assert.equal(xhighCfg.includeThoughts, true);

      const codeCfg = buildGeminiThinkingConfig('gemini-helium', 'HIGH', true, true);
      assert.equal(String(codeCfg.thinkingLevel).toUpperCase(), 'HIGH');
      assert.equal(codeCfg.includeThoughts, true);

      assert.ok(serverSrc.includes('process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY'));
      assert.ok(serverSrc.includes("const CASCADE_MODELS = [\n  'gemini-helium',"));
      assert.ok(serverSrc.includes('temperature: isHeliumModel ? undefined'));
    });
  });
});
