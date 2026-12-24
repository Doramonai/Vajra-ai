/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular ChromaDB Persistent Health, Backup, Restore, Migration & Memory CRUD Routes
 */

import express from 'express';
import { z } from 'zod';
import {
  checkDatabaseHealth,
  deleteMemoryRecord,
  getChromaBackupSnapshot,
  getChromaStoreFilePayload,
  inspectMemoryMigrationStatus,
  migrateMemoryStore,
  restoreChromaBackupSnapshot,
  updateMemoryRecord,
} from '../../db/store.ts';
import { sanitizeErrorMessage } from '../../lib/securityShield.ts';
import { resolveNvidiaApiKey } from '../../lib/nvidiaGateway.ts';
import { resolveCloudflareCredentials } from '../../lib/cloudflareGateway.ts';

export interface ChromaAdminRouterDeps {
  burstRateLimitMiddleware: express.RequestHandler;
  requireAuthMiddleware: express.RequestHandler;
  requireAdminMiddleware: express.RequestHandler;
  getAuthenticatedUserId: (req: express.Request) => string;
}

const chromaMigrateSchema = z
  .object({
    dryRun: z.boolean().optional(),
    userId: z.string().max(160).optional(),
    reembedMissingNeural: z.boolean().optional(),
    targetEmbedder: z.string().max(160).optional(),
    consolidateDuplicates: z.boolean().optional(),
  })
  .strict();

const chromaRestoreSchema = z
  .object({
    mode: z.enum(['merge', 'replace']).optional(),
    snapshot: z
      .object({
        collections: z.record(z.string(), z.array(z.unknown())),
      })
      .passthrough()
      .optional(),
    collections: z.record(z.string(), z.array(z.unknown())).optional(),
  })
  .passthrough()
  .refine((d) => Boolean(d.snapshot?.collections || d.collections), {
    message: 'Valid snapshot.collections or collections object is required',
  });

const chromaMemoryUpdateSchema = z
  .object({
    userQuery: z.string().max(20000).optional(),
    aiResponse: z.string().max(40000).optional(),
    text: z.string().max(60000).optional(),
    summary: z.string().max(4000).optional(),
  })
  .strict()
  .refine(
    (d) => d.userQuery !== undefined || d.aiResponse !== undefined || d.text !== undefined || d.summary !== undefined,
    { message: 'At least one updatable field (userQuery, aiResponse, text, summary) is required' }
  );

export function createChromaAdminRouter(deps: ChromaAdminRouterDeps): express.Router {
  const router = express.Router();

  router.get('/api/chroma/health', deps.requireAdminMiddleware, async (_req, res) => {
    const dbHealth = await checkDatabaseHealth();
    res.json(dbHealth);
  });

  router.get(['/api/chroma/backup', '/api/chroma/export'], deps.burstRateLimitMiddleware, deps.requireAdminMiddleware, (_req, res) => {
    try {
      const snapshot = getChromaBackupSnapshot();
      const jsonPayload = JSON.stringify(snapshot, null, 2);
      const buffer = Buffer.from(jsonPayload, 'utf8');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="mitra-chroma-backup-${Date.now()}.json"`);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.status(200).send(buffer);
    } catch (err: unknown) {
      res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'ChromaDB backup export failed') });
    }
  });

  router.get('/api/chroma/file/:kind', deps.burstRateLimitMiddleware, deps.requireAdminMiddleware, (req, res) => {
    try {
      const rawKind = String(req.params.kind || '').toLowerCase().trim();
      if (rawKind !== 'primary' && rawKind !== 'backup' && rawKind !== 'bak') {
        return res.status(400).json({ ok: false, error: 'Invalid store file kind requested' });
      }
      const kind = rawKind === 'backup' || rawKind === 'bak' ? 'backup' : 'primary';
      const filePayload = getChromaStoreFilePayload(kind);
      const buffer = Buffer.from(filePayload.content, 'utf8');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filePayload.filename}"`);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Length', String(buffer.byteLength));
      return res.status(200).send(buffer);
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err) || 'ChromaDB store file download failed' });
    }
  });

  router.post('/api/chroma/restore', deps.burstRateLimitMiddleware, deps.requireAdminMiddleware, (req, res) => {
    try {
      const parsed = chromaRestoreSchema.safeParse(req.body && typeof req.body === 'object' ? req.body : {});
      if (!parsed.success) {
        return res.status(400).json({ ok: false, error: 'Invalid ChromaDB restore snapshot payload' });
      }
      const { snapshot, mode = 'merge', collections } = parsed.data;
      const targetSnapshot = snapshot || { collections };
      const result = restoreChromaBackupSnapshot(
        targetSnapshot as Parameters<typeof restoreChromaBackupSnapshot>[0],
        mode === 'replace' ? 'replace' : 'merge'
      );
      return res.json({ ok: true, ...result });
    } catch (err: unknown) {
      return res.status(400).json({ ok: false, error: sanitizeErrorMessage(err, 'ChromaDB restore failed') });
    }
  });

  router.get('/api/chroma/migration/status', deps.burstRateLimitMiddleware, deps.requireAdminMiddleware, async (req, res) => {
    try {
      const targetUserId = typeof req.query.userId === 'string' && req.query.userId.trim() ? req.query.userId.trim() : undefined;
      const status = await inspectMemoryMigrationStatus(targetUserId);
      res.json({ ok: true, ...status });
    } catch (err: unknown) {
      res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'Failed to inspect Chroma migration status') });
    }
  });

  router.post('/api/chroma/migrate', deps.burstRateLimitMiddleware, deps.requireAdminMiddleware, async (req, res) => {
    try {
      const parsed = chromaMigrateSchema.safeParse(req.body && typeof req.body === 'object' ? req.body : {});
      if (!parsed.success) {
        return res.status(400).json({ ok: false, error: 'Invalid ChromaDB migration payload' });
      }
      const result = await migrateMemoryStore({
        ...parsed.data,
        geminiKey: process.env.GEMINI_API_KEY,
        nvidiaKey: resolveNvidiaApiKey(),
        cfCreds: resolveCloudflareCredentials(),
      });
      return res.status(result.ok || result.partialSuccess ? 200 : 502).json(result);
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'ChromaDB migration failed') });
    }
  });

  router.put('/api/chroma/memory/:id', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    try {
      const { id } = req.params;
      if (!id || typeof id !== 'string' || id.length > 160) {
        return res.status(400).json({ ok: false, error: 'Invalid memory record id' });
      }
      const parsed = chromaMemoryUpdateSchema.safeParse(req.body && typeof req.body === 'object' ? req.body : {});
      if (!parsed.success) {
        return res.status(400).json({ ok: false, error: 'Invalid memory update payload' });
      }
      const userId = deps.getAuthenticatedUserId(req);
      const { userQuery, aiResponse, text, summary } = parsed.data;
      const result = await updateMemoryRecord(id, { userQuery, aiResponse, text, summary }, userId);
      if (result.forbidden) {
        return res.status(403).json({ ok: false, error: 'Forbidden: Cannot modify another user memory record' });
      }
      if (!result.updated) {
        return res.status(404).json({ ok: false, error: 'Memory vector not found' });
      }
      return res.json({ ok: true, id, collection: result.collection });
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'Memory update failed') });
    }
  });

  router.delete('/api/chroma/memory/:id', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    try {
      const { id } = req.params;
      if (!id || typeof id !== 'string' || id.length > 160) {
        return res.status(400).json({ ok: false, error: 'Invalid memory record id' });
      }
      const userId = deps.getAuthenticatedUserId(req);
      const result = await deleteMemoryRecord(id, userId);
      if (result.forbidden) {
        return res.status(403).json({ ok: false, error: 'Forbidden: Cannot delete another user memory record' });
      }
      if (!result.deleted) {
        return res.status(404).json({ ok: false, error: 'Memory vector not found' });
      }
      return res.json({ ok: true, id, collection: result.collection });
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'Memory deletion failed') });
    }
  });

  return router;
}
