/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular 5-Star Feedback & Support Endpoint (/api/feedback)
 */

import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { redactSecretPatterns, stripInvisibleUnicode } from '../../lib/securityShield.ts';
import { getSupabaseAdmin, type SupabaseClient } from '../../lib/supabaseAdmin.ts';

const DEFAULT_SUPPORT_EMAIL = 'tattva.mitra.vajra.ai.support@gmail.com';
const MAX_STORED_FEEDBACK_ENTRIES = 500;
const FEEDBACK_WEBHOOK_TIMEOUT_MS = 8000;

const FEEDBACK_CATEGORIES = [
  'appreciation',
  'feature',
  'bug',
  'privacy_support',
  // Backwards-compatible aliases
  'general',
  'privacy',
  'performance',
] as const;

const FEEDBACK_SOURCES = ['settings', 'privacy_policy', 'drawer', 'chat', 'other'] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export type FeedbackSource = (typeof FEEDBACK_SOURCES)[number];

export interface StoredFeedbackEntry {
  id: string;
  rating: number;
  category: FeedbackCategory;
  message: string;
  optionalContact: string | null;
  source: FeedbackSource;
  appName: string | null;
  appVersion: string | null;
  viewport: string | null;
  clientTimestamp: string | null;
  userId: string;
  isGuest: boolean;
  deliveredViaWebhook: boolean;
  createdAt: string;
}

const feedbackPayloadSchema = z.object({
  rating: z.number().int().min(1).max(5),
  category: z.enum(FEEDBACK_CATEGORIES).optional().default('appreciation'),
  message: z.string().max(2000),
  optionalContact: z.string().max(120).optional().default(''),
  contactEmail: z.string().max(120).optional().default(''),
  source: z.enum(FEEDBACK_SOURCES).optional().default('settings'),
  appName: z.string().max(80).optional().default(''),
  appVersion: z.string().max(40).optional().default(''),
  viewport: z.string().max(40).optional().default(''),
  timestamp: z.string().max(64).optional().default(''),
  // Anti-spam honeypot field — must remain empty for legitimate submissions
  website: z.string().max(200).optional().default(''),
});

export interface FeedbackRouterDeps {
  getAuthenticatedUserId: (req: express.Request) => string;
  burstRateLimitMiddleware: express.RequestHandler;
  requireAdminMiddleware: express.RequestHandler;
  jsonParser: express.RequestHandler;
  getSupabaseClient?: () => SupabaseClient | null;
}

function resolveSupportEmail(): string {
  const fromEnv = (process.env.VITE_PRIVACY_CONTACT_EMAIL || process.env.SUPPORT_EMAIL || '').trim();
  if (fromEnv && !fromEnv.toLowerCase().endsWith('.local') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEnv)) {
    return fromEnv;
  }
  return DEFAULT_SUPPORT_EMAIL;
}

function resolveFeedbackStorePath(): string {
  const configured = (process.env.USER_FEEDBACK_PATH || '').trim();
  if (configured) {
    const resolved = path.resolve(configured);
    const cwd = path.resolve(process.cwd());
    const tmpRoot = path.resolve(os.tmpdir());
    const allowedRootsRaw = (process.env.PERSIST_ALLOWED_ROOTS || '').trim();
    const allowedRoots = allowedRootsRaw
      ? allowedRootsRaw
          .split(',')
          .map((r) => path.resolve(r.trim()))
          .filter(Boolean)
      : [cwd, tmpRoot];
    const isAllowed = allowedRoots.some(
      (root) => resolved === root || resolved.startsWith(`${root}${path.sep}`)
    );
    if (isAllowed) {
      return resolved;
    }
  }
  return path.resolve(process.cwd(), '.user-feedback.json');
}

interface SupabaseFeedbackRow {
  id: string;
  user_id: string;
  is_guest: boolean;
  rating: number;
  category: string;
  message: string;
  optional_contact: string | null;
  source: string;
  app_name: string | null;
  app_version: string | null;
  viewport: string | null;
  client_timestamp: string | null;
  delivered_via_webhook: boolean;
  created_at: string;
}

async function persistFeedbackToSupabase(
  client: SupabaseClient,
  entry: StoredFeedbackEntry
): Promise<boolean> {
  try {
    const { error } = await client.from('user_feedback').insert({
      id: entry.id,
      user_id: entry.userId,
      is_guest: entry.isGuest,
      rating: entry.rating,
      category: entry.category,
      message: entry.message,
      optional_contact: entry.optionalContact,
      source: entry.source,
      app_name: entry.appName,
      app_version: entry.appVersion,
      viewport: entry.viewport,
      client_timestamp: entry.clientTimestamp,
      delivered_via_webhook: entry.deliveredViaWebhook,
      created_at: entry.createdAt,
    });
    if (error) {
      console.warn('[Feedback] Supabase persistence warning:', error.message || 'insert error');
      return false;
    }
    return true;
  } catch (err) {
    console.warn(
      '[Feedback] Supabase persistence warning:',
      err instanceof Error ? err.message : 'unknown error'
    );
    return false;
  }
}

async function fetchFeedbackFromSupabase(
  client: SupabaseClient
): Promise<StoredFeedbackEntry[] | null> {
  try {
    const { data, error } = await client
      .from('user_feedback')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(MAX_STORED_FEEDBACK_ENTRIES);
    if (error || !Array.isArray(data)) {
      if (error) {
        console.warn('[Feedback] Supabase read warning:', error.message || 'select error');
      }
      return null;
    }
    return (data as SupabaseFeedbackRow[]).map((row) => ({
      id: String(row.id),
      rating: Number(row.rating),
      category: (FEEDBACK_CATEGORIES.includes(row.category as FeedbackCategory)
        ? row.category
        : 'general') as FeedbackCategory,
      message: String(row.message ?? ''),
      optionalContact: row.optional_contact ? String(row.optional_contact) : null,
      source: (FEEDBACK_SOURCES.includes(row.source as FeedbackSource)
        ? row.source
        : 'other') as FeedbackSource,
      appName: row.app_name ? String(row.app_name) : null,
      appVersion: row.app_version ? String(row.app_version) : null,
      viewport: row.viewport ? String(row.viewport) : null,
      clientTimestamp: row.client_timestamp ? String(row.client_timestamp) : null,
      userId: String(row.user_id ?? 'anonymous'),
      isGuest: Boolean(row.is_guest),
      deliveredViaWebhook: Boolean(row.delivered_via_webhook),
      createdAt: String(row.created_at ?? ''),
    }));
  } catch (err) {
    console.warn(
      '[Feedback] Supabase read warning:',
      err instanceof Error ? err.message : 'unknown error'
    );
    return null;
  }
}

function readStoredFeedback(filePath: string): StoredFeedbackEntry[] {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Validated against cwd/PERSIST_ALLOWED_ROOTS in resolveFeedbackStorePath
    if (!fs.existsSync(filePath)) return [];
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Validated against cwd/PERSIST_ALLOWED_ROOTS in resolveFeedbackStorePath
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredFeedbackEntry[]) : [];
  } catch {
    return [];
  }
}

async function writeStoredFeedbackAtomic(filePath: string, entries: StoredFeedbackEntry[]): Promise<void> {
  const dir = path.dirname(filePath);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Validated against cwd/PERSIST_ALLOWED_ROOTS in resolveFeedbackStorePath
  await fs.promises.mkdir(dir, { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Validated against cwd/PERSIST_ALLOWED_ROOTS in resolveFeedbackStorePath
  await fs.promises.writeFile(tempPath, JSON.stringify(entries, null, 2), { encoding: 'utf8', mode: 0o600 });
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Validated against cwd/PERSIST_ALLOWED_ROOTS in resolveFeedbackStorePath
  await fs.promises.rename(tempPath, filePath);
}

function sanitizeText(raw: string, maxLen: number): string {
  const cleaned = stripInvisibleUnicode(raw).trim().slice(0, maxLen);
  return redactSecretPatterns(cleaned);
}

function categoryDisplayLabel(category: FeedbackCategory): string {
  switch (category) {
    case 'appreciation':
      return 'तारीफ़ / Appreciation';
    case 'feature':
      return 'नया फ़ीचर (Feature Request)';
    case 'bug':
      return 'बग / एरर (Bug Report)';
    case 'privacy_support':
      return 'प्राइवेसी / सपोर्ट (Privacy / Support)';
    case 'privacy':
      return 'प्राइवेसी / सपोर्ट (Privacy / Support)';
    case 'performance':
      return 'गति / Performance';
    case 'general':
    default:
      return 'सामान्य (General)';
  }
}

function buildMailtoFallback(entry: {
  id: string;
  rating: number;
  category: FeedbackCategory;
  message: string;
  optionalContact: string | null;
  appVersion: string | null;
  viewport: string | null;
  supportEmail: string;
}): string {
  const catLabel = categoryDisplayLabel(entry.category);
  const stars = `${'★'.repeat(entry.rating)}${'☆'.repeat(Math.max(0, 5 - entry.rating))}`;
  const subject = `[तत्व AI Feedback] ${entry.rating}/5 ${stars} - ${catLabel} (${entry.id})`;
  const bodyLines = [
    `Reference ID: ${entry.id}`,
    `Rating: ${entry.rating}/5 (${stars})`,
    `Category: ${catLabel}`,
    ...(entry.optionalContact ? [`Contact: ${entry.optionalContact}`] : []),
    ...(entry.appVersion ? [`App Version: ${entry.appVersion}`] : []),
    ...(entry.viewport ? [`Viewport: ${entry.viewport}`] : []),
    '',
    'Message:',
    entry.message,
  ];
  return `mailto:${entry.supportEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
    bodyLines.join('\n')
  )}`;
}

async function forwardFeedbackToWebhook(entry: StoredFeedbackEntry): Promise<boolean> {
  const rawWebhook = (process.env.FEEDBACK_WEBHOOK_URL || '').trim();
  if (!rawWebhook) return false;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawWebhook);
  } catch {
    console.warn('[Feedback] FEEDBACK_WEBHOOK_URL is not a valid URL; skipping webhook delivery.');
    return false;
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    console.warn('[Feedback] FEEDBACK_WEBHOOK_URL must use https:// or http://; skipping webhook delivery.');
    return false;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FEEDBACK_WEBHOOK_TIMEOUT_MS);

  try {
    // Google Apps Script Web Apps respond with HTTP 302 redirects on POST
    const res = await fetch(parsedUrl.toString(), {
      method: 'POST',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
      },
      body: JSON.stringify({
        id: entry.id,
        rating: entry.rating,
        category: entry.category,
        categoryLabel: categoryDisplayLabel(entry.category),
        message: entry.message,
        optionalContact: entry.optionalContact,
        source: entry.source,
        appName: entry.appName,
        appVersion: entry.appVersion,
        viewport: entry.viewport,
        timestamp: entry.clientTimestamp || entry.createdAt,
        createdAt: entry.createdAt,
        isGuest: entry.isGuest,
      }),
    });

    if (!res.ok) {
      console.warn(`[Feedback] Webhook responded with HTTP ${res.status}; returning mailto fallback.`);
      return false;
    }
    return true;
  } catch (err) {
    const reason = err instanceof Error && err.name === 'AbortError' ? 'timeout (8000ms)' : 'request error';
    console.warn(`[Feedback] Webhook delivery failed (${reason}); returning mailto fallback.`);
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

// Per-caller cooldown to discourage repeated feedback flooding (max 5 submissions / 10 min / caller)
const feedbackRateBucket = new Map<string, number[]>();
const FEEDBACK_WINDOW_MS = 10 * 60 * 1000;
const FEEDBACK_MAX_PER_WINDOW = 5;

function checkFeedbackSpamLimit(key: string): boolean {
  const now = Date.now();
  const existing = (feedbackRateBucket.get(key) || []).filter((ts) => now - ts < FEEDBACK_WINDOW_MS);
  if (existing.length >= FEEDBACK_MAX_PER_WINDOW) {
    feedbackRateBucket.set(key, existing);
    return false;
  }
  existing.push(now);
  feedbackRateBucket.set(key, existing);
  if (feedbackRateBucket.size > 2000) {
    for (const [k, list] of feedbackRateBucket.entries()) {
      const alive = list.filter((ts) => now - ts < FEEDBACK_WINDOW_MS);
      if (alive.length === 0) feedbackRateBucket.delete(k);
    }
  }
  return true;
}

export function createFeedbackRouter(deps: FeedbackRouterDeps): express.Router {
  const router = express.Router();
  const storePath = resolveFeedbackStorePath();
  const getSupabase = deps.getSupabaseClient ?? getSupabaseAdmin;

  router.post(
    '/feedback',
    deps.burstRateLimitMiddleware,
    deps.jsonParser,
    async (req: express.Request, res: express.Response) => {
      try {
        const parsed = feedbackPayloadSchema.safeParse(req.body && typeof req.body === 'object' ? req.body : {});
        if (!parsed.success) {
          return res.status(400).json({
            ok: false,
            error: 'कृपया 1–5 स्टार रेटिंग, मान्य श्रेणी और 1–2000 अक्षरों का संदेश दर्ज करें।',
          });
        }

        const data = parsed.data;
        const supportEmail = resolveSupportEmail();
        const safeMessage = sanitizeText(data.message || '', 2000);

        if (safeMessage.length < 1) {
          return res.status(400).json({
            ok: false,
            error: 'कृपया अपना संदेश लिखें (1 से 2000 अक्षर)।',
          });
        }

        const id = `FB-${Date.now().toString(36).toUpperCase().slice(-5)}-${crypto
          .randomBytes(2)
          .toString('hex')
          .toUpperCase()}`;
        const createdAt = new Date().toISOString();
        const safeContact = sanitizeText(data.optionalContact || data.contactEmail || '', 120) || null;
        const safeAppVersion = sanitizeText(data.appVersion || '', 40) || null;
        const safeViewport = sanitizeText(data.viewport || '', 40) || null;
        const safeClientTs = sanitizeText(data.timestamp || '', 64) || null;

        const mailtoFallback = buildMailtoFallback({
          id,
          rating: data.rating,
          category: data.category,
          message: safeMessage,
          optionalContact: safeContact,
          appVersion: safeAppVersion,
          viewport: safeViewport,
          supportEmail,
        });

        // Silent honeypot success for automated bots
        if (data.website && data.website.trim().length > 0) {
          return res.json({
            ok: true,
            id,
            deliveredViaWebhook: false,
            mailtoFallback,
            supportEmail,
            createdAt,
          });
        }

        const verifiedUid = deps.getAuthenticatedUserId(req);
        const callerRateKey = verifiedUid || req.ip || 'anonymous';
        if (!checkFeedbackSpamLimit(callerRateKey)) {
          return res.status(429).json({
            ok: false,
            error: 'बहुत अधिक फ़ीडबैक प्रयास हुए हैं। कृपया कुछ मिनट बाद पुनः प्रयास करें या ईमेल से भेजें।',
            mailtoFallback,
          });
        }

        const entry: StoredFeedbackEntry = {
          id,
          rating: data.rating,
          category: data.category,
          message: safeMessage,
          optionalContact: safeContact,
          source: data.source,
          appName: sanitizeText(data.appName || '', 80) || null,
          appVersion: safeAppVersion,
          viewport: safeViewport,
          clientTimestamp: safeClientTs,
          userId: verifiedUid || 'anonymous',
          isGuest: !verifiedUid,
          deliveredViaWebhook: false,
          createdAt,
        };

        const deliveredViaWebhook = await forwardFeedbackToWebhook(entry);
        entry.deliveredViaWebhook = deliveredViaWebhook;

        const supabase = getSupabase();
        const storedInSupabase = supabase ? await persistFeedbackToSupabase(supabase, entry) : false;

        if (!storedInSupabase) {
          try {
            const existing = readStoredFeedback(storePath);
            const nextEntries = [...existing, entry].slice(-MAX_STORED_FEEDBACK_ENTRIES);
            await writeStoredFeedbackAtomic(storePath, nextEntries);
          } catch (storeErr) {
            console.warn(
              '[Feedback] Local persistence warning:',
              storeErr instanceof Error ? storeErr.message : 'unknown error'
            );
          }
        }

        return res.status(200).json({
          ok: true,
          id,
          rating: entry.rating,
          category: entry.category,
          deliveredViaWebhook,
          mailtoFallback,
          mailtoUrl: mailtoFallback,
          supportEmail,
          createdAt,
        });
      } catch (err) {
        console.warn('[Feedback] Unexpected handler error:', err instanceof Error ? err.message : 'unknown error');
        const supportEmail = resolveSupportEmail();
        const fallbackMailto = `mailto:${supportEmail}?subject=${encodeURIComponent('[तत्व AI Feedback]')}`;
        return res.status(200).json({
          ok: true,
          id: `FB-LOCAL-${Date.now().toString(36).toUpperCase().slice(-4)}`,
          deliveredViaWebhook: false,
          mailtoFallback: fallbackMailto,
          supportEmail,
          createdAt: new Date().toISOString(),
        });
      }
    }
  );

  // Admin-only feedback summary & recent list
  router.get(
    '/feedback',
    deps.burstRateLimitMiddleware,
    deps.requireAdminMiddleware,
    async (_req: express.Request, res: express.Response) => {
      const supabase = getSupabase();
      const supabaseEntries = supabase ? await fetchFeedbackFromSupabase(supabase) : null;
      const entries = supabaseEntries ?? readStoredFeedback(storePath);
      const count = entries.length;
      const sum = entries.reduce((acc, item) => acc + (Number(item.rating) || 0), 0);
      const averageRating = count > 0 ? Math.round((sum / count) * 100) / 100 : 0;
      let d1 = 0;
      let d2 = 0;
      let d3 = 0;
      let d4 = 0;
      let d5 = 0;
      for (const item of entries) {
        switch (Number(item.rating)) {
          case 1:
            d1 += 1;
            break;
          case 2:
            d2 += 1;
            break;
          case 3:
            d3 += 1;
            break;
          case 4:
            d4 += 1;
            break;
          case 5:
            d5 += 1;
            break;
          default:
            break;
        }
      }
      const distribution = { 1: d1, 2: d2, 3: d3, 4: d4, 5: d5 };
      const recent = supabaseEntries ? entries.slice(0, 50) : entries.slice(-50).reverse();
      return res.json({
        ok: true,
        supportEmail: resolveSupportEmail(),
        storageBackend: supabaseEntries ? 'supabase' : 'local',
        count,
        averageRating,
        distribution,
        recent,
      });
    }
  );

  return router;
}
