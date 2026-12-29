import test from 'node:test';
import assert from 'node:assert/strict';
import { generate3AngleSearchQueries } from '../server';
import { executeDuckDuckGoSearchTool } from '../src/lib/tools/webMarketSearchTools';
import fs from 'node:fs';
import path from 'node:path';

test('Citation Formatting & Grounding Directive Verification', () => {
  const serverPath = path.resolve(process.cwd(), 'server.ts');
  const serverContent = fs.readFileSync(serverPath, 'utf8');

  // Grounding prompts must instruct the model to never write raw URLs or slugs
  assert.ok(
    serverContent.includes('NEVER write raw URLs (http/https), bare domains, or URL slugs as visible text anywhere in your message.'),
    'server.ts must contain strict directive forbidding raw URLs in citations'
  );
  assert.ok(
    serverContent.includes('([Source Name](exact_url)) or a compact bracket number ([1](exact_url))'),
    'server.ts must support short source name or bracket number markdown links'
  );

  const formattedMsgPath = path.resolve(process.cwd(), 'src/components/FormattedMessage.tsx');
  const formattedContent = fs.readFileSync(formattedMsgPath, 'utf8');

  // FormattedMessage must extract hostname for bare URLs and repair line-broken markdown links
  assert.ok(
    formattedContent.includes('extractCleanHostname'),
    'FormattedMessage must contain extractCleanHostname helper'
  );
  assert.ok(
    formattedContent.includes('target="_blank"'),
    'FormattedMessage must render external links safely'
  );
});

test('3-Angle Semantic Query Expansion logic', async () => {
  // Ultra short queries should return intact query
  const shortResult = await generate3AngleSearchQueries('Noida');
  assert.deepEqual(shortResult, ['Noida']);

  const emptyResult = await generate3AngleSearchQueries('');
  assert.deepEqual(emptyResult, []);

  // Multi-word query fallback preserves intact query when credentials are blank
  const multiResult = await generate3AngleSearchQueries('नोएडा सेक्टर 76 में सड़क हादसा', {
    groqKey: '',
    geminiKey: '',
  });
  assert.ok(Array.isArray(multiResult));
  assert.equal(multiResult[0], 'नोएडा सेक्टर 76 में सड़क हादसा');
});

test('executeDuckDuckGoSearchTool receives expandedQueries and populates expandedQueriesUsed', async () => {
  const result = await executeDuckDuckGoSearchTool({
    query: 'नोएडा सेक्टर 76 सड़क हादसा',
    expandedQueries: [
      'नोएडा सेक्टर 76 सड़क हादसा',
      'नोएडा सेक्टर 76 हादसा',
      'Noida sector 76 accident',
    ],
    timeRange: '24h',
    searchType: 'breaking_news',
  });

  assert.ok(result);
  assert.ok(Array.isArray(result.expandedQueriesUsed));
  assert.ok(result.expandedQueriesUsed.length >= 1 && result.expandedQueriesUsed.length <= 3);
  assert.ok(result.expandedQueriesUsed.includes('नोएडा सेक्टर 76 सड़क हादसा'));
});
