/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Memory Manager CRUD Router (Section 7 & Section 10)
 * Exposes authenticated, ownership-verified endpoints:
 * - GET    /api/memory/list   (paginated, filterable by session/tag/q)
 * - PATCH  /api/memory/:id    (edit text, pin/unpin)
 * - DELETE /api/memory/:id    (delete from both Supabase and L1 cache)
 */

import express from 'express';
import { z } from 'zod';
import {
  searchMemoryMessages,
  updateMemoryRecord,
  deleteMemoryRecord,
} from '../../db/store.ts';
import { sanitizeErrorMessage } from '../../lib/securityShield.ts';

const patchMemorySchema = z.object({
  text: z.string().min(1).max(16_000).optional(),
  summary: z.string().max(1000).optional(),
  pinned: z.boolean().optional(),
  tags: z.array(z.string().min(1).max(40)).max(10).optional(),
});

export interface MemoryRouterDeps {
  requireAuthMiddleware: express.RequestHandler;
  burstRateLimitMiddleware: express.RequestHandler;
  getAuthenticatedUserId: (req: express.Request) => string | null;
}

interface MemoryItemLike {
  sessionId?: unknown;
  tags?: unknown;
  role?: unknown;
  pinned?: unknown;
  createdAt?: unknown;
}

interface MemorySearchPayload {
  items?: MemoryItemLike[];
  messages?: MemoryItemLike[];
  summary?: string;
}

type RequestWithCorrelation = express.Request & {
  requestId?: unknown;
  id?: unknown;
};

export function createMemoryCrudRouter(deps: MemoryRouterDeps): express.Router {
  const router = express.Router();

  /**
   * GET /api/memory/list
   * Paginated list of authenticated user's saved memories, filterable by sessionId, tag, and query text.
   */
  router.get('/list', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    try {
      const userId = deps.getAuthenticatedUserId(req);
      if (!userId) {
        return res.status(401).json({ ok: false, error: 'Authentication required' });
      }
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim().slice(0, 128) : '';
      const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().toLowerCase().slice(0, 40) : '';
      const limitRaw = Number.parseInt(String(req.query.limit || '20'), 10);
      const offsetRaw = Number.parseInt(String(req.query.offset || '0'), 10);
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 20;
      const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;

      const result = (await searchMemoryMessages(q, userId, {
        limit: Math.min(200, Math.max(100, limit + offset)),
        offset: 0,
        sessionId: sessionId || undefined,
      })) as MemorySearchPayload | null | undefined;
      const allItems = Array.isArray(result?.items)
        ? result.items
        : Array.isArray(result?.messages)
        ? result.messages
        : [];

      let filtered = allItems.filter((item) => {
        if (!item) return false;
        if (sessionId && String(item.sessionId || '') !== sessionId) return false;
        if (tag) {
          const itemTags: string[] = Array.isArray(item.tags)
            ? item.tags.map((t: unknown) => String(t).toLowerCase())
            : [];
          const roleMatch = String(item.role || '').toLowerCase() === tag;
          if (!itemTags.includes(tag) && !roleMatch) return false;
        }
        return true;
      });

      // Keep pinned memories at the top of paginated results
      filtered = filtered.sort((a, b) => {
        const pinDiff = Number(Boolean(b?.pinned)) - Number(Boolean(a?.pinned));
        if (pinDiff !== 0) return pinDiff;
        const tA = Date.parse(String(a?.createdAt || 0)) || 0;
        const tB = Date.parse(String(b?.createdAt || 0)) || 0;
        return tB - tA;
      });

      const total = filtered.length;
      const items = filtered.slice(offset, offset + limit);

      return res.json({
        ok: true,
        items,
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + items.length < total,
        },
        summary: result?.summary || '',
      });
    } catch (err: unknown) {
      return res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Failed to list memories'),
      });
    }
  });

  /**
   * PATCH /api/memory/:id
   * Edit memory text, summary, tags, or pinned state (strict ownership enforced).
   */
  router.patch('/:id', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    try {
      const userId = deps.getAuthenticatedUserId(req);
      if (!userId) {
        return res.status(401).json({ ok: false, error: 'Authentication required' });
      }
      const id = String(req.params.id || '').trim();
      if (!id || id.length > 200 || id.includes('..') || id.includes('/') || id.includes('\\') || id.includes('\0')) {
        return res.status(400).json({ ok: false, error: 'Invalid memory id' });
      }
      const parsed = patchMemorySchema.safeParse(req.body);
      if (!parsed.success) {
        const reqWithId = req as RequestWithCorrelation;
        return res.status(400).json({
          ok: false,
          requestId: String(reqWithId.requestId || reqWithId.id || ''),
          error: 'Invalid memory update payload',
          details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        });
      }
      if (
        parsed.data.text === undefined &&
        parsed.data.summary === undefined &&
        parsed.data.pinned === undefined &&
        parsed.data.tags === undefined
      ) {
        return res.status(400).json({ ok: false, error: 'At least one field (text, summary, pinned, tags) is required' });
      }

      const out = await updateMemoryRecord(id, parsed.data, userId);
      if (out.forbidden) {
        return res.status(403).json({ ok: false, error: 'Forbidden: you do not own this memory record' });
      }
      if (!out.updated) {
        return res.status(404).json({ ok: false, error: 'Memory record not found' });
      }
      return res.json({ ok: true, id, updated: true, collection: out.collection });
    } catch (err: unknown) {
      return res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Failed to update memory'),
      });
    }
  });

  /**
   * DELETE /api/memory/:id
   * Deletes a single memory from both Supabase and L1 Chroma vector cache (ownership verified).
   */
  router.delete('/:id', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    try {
      const userId = deps.getAuthenticatedUserId(req);
      if (!userId) {
        return res.status(401).json({ ok: false, error: 'Authentication required' });
      }
      const id = String(req.params.id || '').trim();
      if (!id || id.length > 200 || id.includes('..') || id.includes('/') || id.includes('\\') || id.includes('\0')) {
        return res.status(400).json({ ok: false, error: 'Invalid memory id' });
      }

      const out = await deleteMemoryRecord(id, userId);
      if (out.forbidden) {
        return res.status(403).json({ ok: false, error: 'Forbidden: you do not own this memory record' });
      }
      if (!out.deleted) {
        return res.status(404).json({ ok: false, error: 'Memory record not found' });
      }
      return res.json({
        ok: true,
        id,
        deleted: true,
        collection: out.collection,
        deletedCount: out.deletedCount ?? 1,
      });
    } catch (err: unknown) {
      return res.status(500).json({
        ok: false,
        error: sanitizeErrorMessage(err, 'Failed to delete memory'),
      });
    }
  });

  return router;
}
