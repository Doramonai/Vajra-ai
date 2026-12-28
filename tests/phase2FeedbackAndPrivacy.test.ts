import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { SupabaseClient } from '../src/lib/supabaseAdmin.ts';
import {
  DEFAULT_SUPPORT_EMAIL,
  SUPPORT_EMAIL,
  SUPPORT_DISPLAY_NAME,
  buildSupportMailtoUrl,
} from '../src/lib/supportConfig.ts';
import { createFeedbackRouter } from '../src/server/routes/feedback.ts';

const ROOT = process.cwd();

function createTempFeedbackContext(options?: { getSupabaseClient?: () => SupabaseClient | null }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omniagent-feedback-test-'));
  const tmpPath = path.join(tmpDir, 'feedback.json');
  const prevPath = process.env.USER_FEEDBACK_PATH;
  process.env.USER_FEEDBACK_PATH = tmpPath;

  const app = express();
  app.use(
    '/api',
    createFeedbackRouter({
      getAuthenticatedUserId: (req) => (req.headers['x-test-uid'] as string) || '',
      burstRateLimitMiddleware: (_req, _res, next) => next(),
      requireAdminMiddleware: (_req, _res, next) => next(),
      jsonParser: express.json({ limit: '256kb' }),
      getSupabaseClient: options?.getSupabaseClient ?? (() => null),
    })
  );

  const cleanup = () => {
    if (prevPath === undefined) {
      delete process.env.USER_FEEDBACK_PATH;
    } else {
      process.env.USER_FEEDBACK_PATH = prevPath;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  return { app, tmpPath, cleanup };
}

test('SupportConfig: exports default Gmail address and formats mailto correctly', () => {
  assert.equal(DEFAULT_SUPPORT_EMAIL, 'tattva.mitra.vajra.ai.support@gmail.com');
  assert.equal(SUPPORT_EMAIL, 'tattva.mitra.vajra.ai.support@gmail.com');
  assert.equal(SUPPORT_DISPLAY_NAME, 'तत्व AI / मित्र AI / वज्र AI Support Team');

  const defaultMailto = buildSupportMailtoUrl();
  assert.equal(defaultMailto, 'mailto:tattva.mitra.vajra.ai.support@gmail.com');

  const customMailto = buildSupportMailtoUrl({
    subject: 'नमस्ते Support!',
    body: 'लाइन 1\nलाइन 2',
  });
  assert.ok(customMailto.startsWith('mailto:tattva.mitra.vajra.ai.support@gmail.com?'));
  assert.ok(customMailto.includes('subject=%E0%A4%A8%E0%A4%AE%E0%A4%B8%E0%A5%8D%E0%A4%A4%E0%A5%87%20Support!'));
  assert.ok(customMailto.includes('body=%E0%A4%B2%E0%A4%BE%E0%A4%87%E0%A4%A8%201%0A%E0%A4%B2%E0%A4%BE%E0%A4%87%E0%A4%A8%202'));
});

test('Feedback Router: validates ratings (1-5) and requires non-empty message', async () => {
  const { app, cleanup } = createTempFeedbackContext();
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 0 stars -> 400
    const resZero = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 0, message: 'Too low' }),
    });
    assert.equal(resZero.status, 400);

    // 6 stars -> 400
    const resSix = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 6, message: 'Too high' }),
    });
    assert.equal(resSix.status, 400);

    // Empty message -> 400
    const resEmptyMsg = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 5, message: '   ' }),
    });
    assert.equal(resEmptyMsg.status, 400);

    // Valid 5-star submission -> 200 with reference ID & mailto fallback
    const resValid = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'user-123' },
      body: JSON.stringify({
        rating: 5,
        category: 'appreciation',
        message: 'अद्भुत काम! बहुत उपयोगी है।',
        optionalContact: 'alice@example.com',
      }),
    });
    assert.equal(resValid.status, 200);
    const data = (await resValid.json()) as { ok: boolean; id: string; mailtoFallback: string };
    assert.equal(data.ok, true);
    assert.match(data.id, /^FB-[A-Z0-9]+-[A-F0-9]{4}$/);
    assert.ok(data.mailtoFallback.includes('mailto:tattva.mitra.vajra.ai.support@gmail.com'));
    assert.ok(data.mailtoFallback.includes('5%2F5'));
  } finally {
    server.close();
    cleanup();
  }
});

test('Feedback Router: sanitizes secret tokens and handles honeypot cleanly', async () => {
  const { app, cleanup } = createTempFeedbackContext();
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Honeypot submission returns silent 200
    const resBot = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rating: 5,
        message: 'Spam link',
        website: 'https://spam-bot.example.com',
      }),
    });
    assert.equal(resBot.status, 200);
    const botData = (await resBot.json()) as { ok: boolean; id: string };
    assert.equal(botData.ok, true);

    // Secret redaction in message
    const resSecret = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rating: 4,
        message: 'My key is sk-proj-1234567890abcdef1234567890abcdef and it failed.',
      }),
    });
    assert.equal(resSecret.status, 200);
    const secretData = (await resSecret.json()) as { mailtoFallback: string };
    assert.doesNotMatch(secretData.mailtoFallback, /sk-proj-1234567890abcdef/);
  } finally {
    server.close();
    cleanup();
  }
});

test('Feedback Router: stores feedback in Supabase when configured without duplicating PII to local disk', async () => {
  const insertedRows: Array<Record<string, unknown>> = [];
  const mockSupabase = {
    from(table: string) {
      assert.equal(table, 'user_feedback');
      return {
        async insert(row: Record<string, unknown>) {
          insertedRows.push(row);
          return { error: null };
        },
        select() {
          return {
            order() {
              return {
                async limit() {
                  return { data: insertedRows, error: null };
                },
              };
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;

  const { app, tmpPath, cleanup } = createTempFeedbackContext({
    getSupabaseClient: () => mockSupabase,
  });
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'supa-user-1' },
      body: JSON.stringify({
        rating: 5,
        category: 'feature',
        message: 'Great Supabase persistence!',
        optionalContact: 'bob@example.com',
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(insertedRows.length, 1);
    assert.equal(insertedRows[0]?.user_id, 'supa-user-1');
    assert.equal(insertedRows[0]?.optional_contact, 'bob@example.com');
    assert.equal(fs.existsSync(tmpPath), false);
    assert.equal(fs.existsSync(path.join(ROOT, '.user-feedback.json')), false);

    const listRes = await fetch(`${baseUrl}/api/feedback`);
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { ok: boolean; storageBackend: string; count: number };
    assert.equal(listData.ok, true);
    assert.equal(listData.storageBackend, 'supabase');
    assert.equal(listData.count, 1);
  } finally {
    server.close();
    cleanup();
  }
});

test('Phase 1 Security & Privacy: user_feedback migration enforces strict RLS and no repo-root PII file exists', () => {
  const migrationPath = path.join(ROOT, 'supabase/migrations/003_user_feedback_rls.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.user_feedback/i);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/i);
  assert.match(sql, /TO service_role/i);
  assert.match(sql, /REVOKE ALL ON TABLE public\.user_feedback FROM anon/i);
  assert.match(sql, /REVOKE ALL ON TABLE public\.user_feedback FROM authenticated/i);
  assert.equal(fs.existsSync(path.join(ROOT, '.user-feedback.json')), false);
});

test('Static UI Audit: FeedbackCard, PrivacyPolicyView, SettingsView, and SidebarDrawer are properly wired', () => {
  const feedbackCardSrc = fs.readFileSync(path.join(ROOT, 'src/components/FeedbackCard.tsx'), 'utf8');
  const privacySrc = fs.readFileSync(path.join(ROOT, 'src/components/PrivacyPolicyView.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/components/SettingsView.tsx'), 'utf8');
  const drawerSrc = fs.readFileSync(path.join(ROOT, 'src/components/SidebarDrawer.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

  const hiLocaleSrc = fs.readFileSync(path.join(ROOT, 'src/i18n/locales/hi.json'), 'utf8');

  // FeedbackCard checks
  assert.match(feedbackCardSrc, /t\(['"]feedback\.rating1['"]\)/);
  assert.match(feedbackCardSrc, /t\(['"]feedback\.rating5['"]\)/);
  assert.match(hiLocaleSrc, /बहुत सुधार चाहिए/);
  assert.match(hiLocaleSrc, /बहुत शानदार!/);
  assert.match(feedbackCardSrc, /data-testid="feedback-card"/);
  assert.match(feedbackCardSrc, /data-testid=\{`feedback-star-\$\{star\}`\}/);
  assert.match(feedbackCardSrc, /data-testid="feedback-submit-btn"/);
  assert.match(feedbackCardSrc, /disabled=\{isSubmitting \|\| rating === 0\}/);
  assert.match(feedbackCardSrc, /data-testid="feedback-email-link"/);

  // PrivacyPolicy checks (incl. feedback retention & deletion)
  assert.match(privacySrc, /SUPPORT_EMAIL/);
  assert.match(privacySrc, /SUPPORT_DISPLAY_NAME/);
  assert.match(privacySrc, /FeedbackModal/);
  assert.match(privacySrc, /data-testid="privacy-feedback-btn"/);
  assert.match(privacySrc, /t\(['"]privacy\.feedbackRetentionNotice['"]/);
  assert.match(hiLocaleSrc, /12 माह/);
  assert.match(hiLocaleSrc, /हटाने के अनुरोध|हटवाया|हटवाने|हटाने के लिए/);

  // SettingsView checks
  assert.match(settingsSrc, /<FeedbackCard source="settings" appName=\{settings\.appName\} \/>/);

  // SidebarDrawer & App checks
  assert.match(drawerSrc, /onOpenFeedback/);
  assert.match(drawerSrc, /data-testid="sidebar-feedback-btn"/);
  assert.match(drawerSrc, /MessageSquareHeart/);
  assert.match(appSrc, /onOpenFeedback=\{\(\) => setShowFeedbackModal\(true\)\}/);
  assert.match(appSrc, /<FeedbackModal/);
});
