/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Health & Diagnostics Probes Router (Section 7 & Section 9)
 * Exposes /livez, /readyz, and admin-gated /api/runtime-store/status.
 */

import express from 'express';
import { runtimeStore } from '../state/runtimeStore.ts';

export interface DiagnosticsRouterDeps {
  requireAdminMiddleware: express.RequestHandler;
  checkReady?: () => Promise<{ ok: boolean; details?: Record<string, unknown> }>;
}

export function createDiagnosticsRouter(deps: DiagnosticsRouterDeps): express.Router {
  const router = express.Router();

  router.get('/api/runtime-store/status', deps.requireAdminMiddleware, (_req, res) => {
    res.json({
      ok: true,
      runtimeStore: runtimeStore.getStats(),
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
