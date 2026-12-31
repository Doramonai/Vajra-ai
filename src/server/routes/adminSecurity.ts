/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Admin Security Router (S7):
 * - Firebase Auth Custom Claims management (`admin`, `role`)
 * - SIEM security event inspection (`/api/admin/siem/events`)
 * - Encrypted local settings key-rotation endpoint (`/api/admin/security/rotate-local-settings`)
 */

import express from 'express';
import { z } from 'zod';
import { setUserAdminClaims } from '../../lib/firebase-admin.ts';
import { getRecentSecurityEvents, logSecurityEvent, validateBody } from '../../lib/securityHardening.ts';
import { rotateLocalSettingsFileKeys } from '../../lib/userProviderSettingsStore.ts';
import { sanitizeErrorMessage } from '../../lib/securityShield.ts';

export interface AdminSecurityRouterDeps {
  requireAuthMiddleware: express.RequestHandler;
  requireAdminMiddleware: express.RequestHandler;
  burstRateLimitMiddleware: express.RequestHandler;
  getClientIp: (req: express.Request) => string;
  getAuthenticatedUserId: (req: express.Request) => string;
}

const customClaimsBodySchema = z.object({
  uid: z.string().trim().min(1).max(160),
  admin: z.boolean(),
  role: z.enum(['admin', 'user', 'auditor']).optional(),
});

export function createAdminSecurityRouter(deps: AdminSecurityRouterDeps): express.Router {
  const router = express.Router();

  router.post(
    '/custom-claims',
    deps.burstRateLimitMiddleware,
    deps.requireAdminMiddleware,
    validateBody(customClaimsBodySchema),
    async (req, res) => {
      try {
        const { uid, admin, role } = req.body as z.infer<typeof customClaimsBodySchema>;
        const actorUid = deps.getAuthenticatedUserId(req) || 'system-admin';
        const result = await setUserAdminClaims(uid, { admin, role });

        logSecurityEvent('ADMIN_CUSTOM_CLAIMS_UPDATED', {
          ip: deps.getClientIp(req),
          uid: actorUid,
          severity: 'high',
          reason: `Updated custom claims for target uid=${result.uid} (admin=${admin}, role=${result.claims.role})`,
          path: req.originalUrl,
        });

        res.json({
          ok: true,
          uid: result.uid,
          claims: result.claims,
          note: 'Target user must refresh their Firebase ID token (getIdToken(true)) to receive updated claims.',
        });
      } catch (err: unknown) {
        res.status(500).json({
          ok: false,
          error: sanitizeErrorMessage(err, 'Failed to update Firebase custom user claims'),
        });
      }
    }
  );

  router.get(
    '/siem/events',
    deps.burstRateLimitMiddleware,
    deps.requireAdminMiddleware,
    (req, res) => {
      const rawLimit = Number.parseInt(String(req.query.limit ?? '50'), 10);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(250, rawLimit)) : 50;
      const events = getRecentSecurityEvents(limit);
      res.json({
        ok: true,
        count: events.length,
        siemWebhookConfigured: Boolean(process.env.SIEM_WEBHOOK_URL?.trim()),
        events,
      });
    }
  );

  router.post(
    '/security/rotate-local-settings',
    deps.burstRateLimitMiddleware,
    deps.requireAdminMiddleware,
    (req, res) => {
      try {
        const actorUid = deps.getAuthenticatedUserId(req) || 'system-admin';
        const summary = rotateLocalSettingsFileKeys();
        logSecurityEvent('SETTINGS_ENCRYPTION_KEY_ROTATION', {
          ip: deps.getClientIp(req),
          uid: actorUid,
          severity: 'high',
          reason: `reencrypted=${summary.reencrypted}, alreadyPrimary=${summary.alreadyPrimary}, failed=${summary.failed}`,
          path: req.originalUrl,
        });
        res.json({ ok: true, ...summary });
      } catch (err: unknown) {
        res.status(500).json({
          ok: false,
          error: sanitizeErrorMessage(err, 'Settings encryption rotation failed'),
        });
      }
    }
  );

  return router;
}
