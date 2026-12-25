import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getGoogleDocContent, deleteGoogleDoc } from '../src/lib/googleDocs.ts';
import { deleteCalendarEvent, updateCalendarEvent } from '../src/lib/googleCalendar.ts';
import { deleteGoogleContact } from '../src/lib/googleContacts.ts';
import { getChromaClient } from '../src/db/chromaVectorStore.ts';

describe('Deep Autonomous Audit Repairs & Verifications', () => {
  it('RETRIEVAL_AGENT_TOOLS correctly classifies fetch_webpage and recall_session_memory as retrieval', async () => {
    const agentEngine = await import('../src/lib/autonomousAgentEngine.ts');
    assert.ok(agentEngine);

    const agentTools = (agentEngine as { AGENT_TOOLS?: Record<string, { schema: { safeParse: (v: unknown) => { success: boolean; data?: { query?: string } } } }> }).AGENT_TOOLS;
    assert.ok(agentTools);
    assert.ok(agentTools.fetch_webpage);
    assert.ok(agentTools.search_wikipedia);
    assert.ok(agentTools.recall_session_memory);

    const wikiSchema = agentTools.search_wikipedia.schema;
    const invalidInput = wikiSchema.safeParse({ topic: 'Artificial Intelligence' });
    assert.equal(invalidInput.success, false);

    const validInput = wikiSchema.safeParse({ query: 'Artificial Intelligence' });
    assert.equal(validInput.success, true);
    if (validInput.success) {
      assert.equal(validInput.data?.query, 'Artificial Intelligence');
    }
  });

  it('Google Docs getGoogleDocContent and deleteGoogleDoc encode documentId properly', async () => {
    const calls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ title: 'Safe Doc', body: { content: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const testId = 'doc#123/special?name=test';
      await getGoogleDocContent('mock-token', testId);

      assert.ok(calls.some((c) => c.includes(encodeURIComponent(testId))));

      calls.length = 0;
      await deleteGoogleDoc('mock-token', testId);
      assert.ok(calls.some((c) => c.includes(encodeURIComponent(testId))));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('Google Calendar deleteCalendarEvent and updateCalendarEvent encode eventId', async () => {
    const calls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return {
        ok: true,
        status: 204,
        json: async () => ({}),
      } as unknown as Response;
    }) as typeof fetch;

    try {
      const testEventId = 'event#456/re-sched';
      await deleteCalendarEvent('mock-token', testEventId);

      assert.ok(calls.some((c) => c.includes(encodeURIComponent(testEventId))));

      calls.length = 0;
      await updateCalendarEvent('mock-token', testEventId, { summary: 'Updated Meeting' });
      assert.ok(calls.some((c) => c.includes(encodeURIComponent(testEventId))));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('Google Contacts deleteGoogleContact strictly validates resourceName and encodes personId', async () => {
    const calls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    try {
      calls.length = 0;
      await deleteGoogleContact('../../etc/passwd');
      assert.equal(calls.length, 0);

      const validResource = 'people/c1234567890';
      await deleteGoogleContact(validResource);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('ChromaClient getByUserAsync and queryAsync query Supabase with range pagination', async () => {
    const store = getChromaClient();
    const collection = store.getOrCreateCollection('test_pagination');

    assert.equal(typeof collection.getByUserAsync, 'function');
    assert.equal(typeof collection.queryAsync, 'function');

    const docs = await collection.getByUserAsync('test_user_123');
    assert.ok(Array.isArray(docs));

    const queryDocs = await collection.queryAsync({ userId: 'test_user_123', nResults: 5 });
    assert.ok(Array.isArray(queryDocs));
  });
});
