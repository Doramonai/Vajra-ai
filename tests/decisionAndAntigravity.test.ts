/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit Tests for Gemini Decisions API (gemini-decision-2) and Antigravity Sandbox Agent
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runBackgroundDecision, GEMINI_DECISION_MODEL } from '../src/lib/decisionEngine.ts';
import {
  runAntigravityAgent,
  getAntigravityStatus,
  ANTIGRAVITY_AGENT_ID,
  ANTIGRAVITY_DEFAULT_MODEL,
  buildAntigravityCreatePayload,
  extractAntigravityResponse,
  extractDevLabProjectFromOutput,
} from '../src/lib/antigravityClient.ts';

describe('Decision Engine and Antigravity Agent Tests', () => {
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

  describe('2. Antigravity Sandbox Agent Client (gemini-4-hydrogen)', () => {
    it('uses official antigravity-preview-09-2026 and free-tier gemini-4-hydrogen defaults', () => {
      assert.equal(ANTIGRAVITY_AGENT_ID, 'antigravity-preview-09-2026');
      assert.equal(ANTIGRAVITY_DEFAULT_MODEL, 'gemini-4-hydrogen');
      assert.ok(!ANTIGRAVITY_DEFAULT_MODEL.includes('argon'));
      assert.ok(!ANTIGRAVITY_DEFAULT_MODEL.includes('carbon'));
    });

    it('builds spec-compliant Interactions API payload with environment remote and top-level background/store', () => {
      const textPayload = buildAntigravityCreatePayload({
        instruction: 'Build a neon space shooter game',
        background: true,
      });
      assert.equal(textPayload.agent, 'antigravity-preview-09-2026');
      assert.equal(textPayload.environment, 'remote');
      assert.equal(textPayload.background, true);
      assert.equal(textPayload.store, true);
      assert.equal(textPayload.agent_config.type, 'antigravity');
      assert.equal(textPayload.agent_config.model, 'gemini-4-hydrogen');
      assert.equal(textPayload.model, undefined);
      assert.equal(textPayload.generation_config, undefined);
      assert.equal(textPayload.agent_config.background, undefined);
      assert.equal(textPayload.input, 'Build a neon space shooter game');

      const multimodalPayload = buildAntigravityCreatePayload({
        instruction: 'Clone this UI',
        images: [{ mimeType: 'image/png', data: 'data:image/png;base64,iVBORw0KGgo=' }],
      });
      assert.ok(Array.isArray(multimodalPayload.input));
      assert.equal(multimodalPayload.input[0].type, 'text');
      assert.equal(multimodalPayload.input[1].type, 'image');
      assert.equal(multimodalPayload.input[1].mime_type, 'image/png');
      assert.equal(multimodalPayload.input[1].data, 'iVBORw0KGgo=');
    });

    it('extracts and concatenates all model_output steps, thoughts, tool steps, and statuses', () => {
      const extracted = extractAntigravityResponse({
        id: 'inter_123',
        environment_id: 'env_456',
        status: 'in_progress',
        steps: [
          { type: 'thought', summary: [{ type: 'text', text: 'Planning game loop' }] },
          { type: 'code_execution_call', arguments: { language: 'python' } },
          { type: 'model_output', content: [{ type: 'text', text: 'Part A.' }] },
          { type: 'model_output', content: [{ type: 'text', text: 'Part B.' }] },
        ],
        output_text: 'Part B.',
      });
      assert.equal(extracted.id, 'inter_123');
      assert.equal(extracted.environmentId, 'env_456');
      assert.equal(extracted.status, 'in_progress');
      assert.equal(extracted.thoughts, 'Planning game loop');
      assert.equal(extracted.output, 'Part A.\nPart B.');
      assert.equal(extracted.steps.length, 2);
      assert.equal(extracted.steps[1].type, 'code_execution_call');

      const incomplete = extractAntigravityResponse({
        id: 'inter_999',
        status: 'incomplete',
        steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Partial output' }] }],
      });
      assert.equal(incomplete.status, 'incomplete');
      assert.equal(incomplete.output, 'Partial output');
    });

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

    it('requires API key and returns fallbackSuggested on missing key', async () => {
      const result = await runAntigravityAgent({
        apiKey: '',
        instruction: 'Test instruction for antigravity',
      });
      assert.equal(result.ok, false);
      assert.equal(result.fallbackSuggested, 'local_agent');
      assert.ok(result.error?.includes('API key required'));
    });

    it('requires non-empty instruction', async () => {
      const result = await runAntigravityAgent({
        apiKey: 'test_key',
        instruction: '   ',
      });
      assert.equal(result.ok, false);
      assert.equal(result.fallbackSuggested, 'local_agent');
    });

    it('validates status poll parameters safely', async () => {
      const statusResult = await getAntigravityStatus('', '');
      assert.equal(statusResult.ok, false);
      assert.equal(typeof statusResult.error, 'string');
    });
  });

  describe('3. server.ts & DevelopmentLab Regression Guards', () => {
    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');

    it('preserves ThinkingLevel.MEDIUM mapping for gemini-4-hydrogen', () => {
      assert.ok(serverSrc.includes('ThinkingLevel.MEDIUM'));
      assert.ok(serverSrc.includes("rawUpper === 'MEDIUM'"));
    });

    it('protects both Antigravity routes with auth and rate-limit middleware', () => {
      assert.match(
        serverSrc,
        /app\.post\('\/api\/antigravity\/run',\s*burstRateLimitMiddleware,[\s\S]{0,80}?requireAuthMiddleware/
      );
      assert.match(
        serverSrc,
        /app\.get\('\/api\/antigravity\/status\/:id',\s*burstRateLimitMiddleware,\s*requireAuthMiddleware/
      );
    });

    it('configures extended timeout (>= 180s) for gemini-4-hydrogen DevLab builds', () => {
      assert.match(serverSrc, /180_000|180000/);
    });

    it('configures gemini-helium with 1M context, minimal/high thinking, no temperature override, and GOOGLE_API_KEY support', async () => {
      const { AVAILABLE_MODELS } = await import('../src/lib/models.ts');
      const { buildGeminiThinkingConfig } = await import('../server.ts');

      const helium = AVAILABLE_MODELS.find((m) => m.id === 'gemini-helium');
      assert.ok(helium, 'gemini-helium must be registered in AVAILABLE_MODELS');
      assert.equal(helium.name, 'Gemini Helium (Fast & Smart)');
      assert.equal(helium.tier, 'gemini');
      assert.equal(helium.contextWindow, 1_048_576);

      const chatCfg = buildGeminiThinkingConfig('gemini-helium', undefined, false, false);
      assert.equal(String(chatCfg.thinkingLevel).toUpperCase(), 'MINIMAL');

      const codeCfg = buildGeminiThinkingConfig('gemini-helium', 'HIGH', true, true);
      assert.equal(String(codeCfg.thinkingLevel).toUpperCase(), 'HIGH');
      assert.equal(codeCfg.includeThoughts, true);

      assert.ok(serverSrc.includes('process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY'));
      assert.ok(serverSrc.includes("const CASCADE_MODELS = [\n  'gemini-helium',"));
      assert.ok(serverSrc.includes('temperature: isHeliumModel ? undefined'));
    });
  });
});
