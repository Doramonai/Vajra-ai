/**
 * Optional Enterprise Edge WAF / Bot & Shield Guard (Powered by `@arcjet/node`)
 *
 * Strictly guarded behind `if (process.env.ARCJET_KEY)` so local zero-cost dev
 * and tests run cleanly with zero startup errors or external network dependencies
 * when `ARCJET_KEY` is unset.
 */

import type { Request, Response, NextFunction } from 'express';
import { logger } from './logger.ts';

type ArcjetClient = {
  protect: (req: Request, props?: { requested?: number }) => Promise<{
    isDenied: () => boolean;
    reason?: {
      isRateLimit?: () => boolean;
      isBot?: () => boolean;
      isShield?: () => boolean;
    };
  }>;
};

let cachedArcjetClient: ArcjetClient | null | undefined = undefined;
let initPromise: Promise<ArcjetClient | null> | null = null;

export function getArcjetStatus(): { enabled: boolean; initialized: boolean } {
  const key = (process.env.ARCJET_KEY || '').trim();
  return {
    enabled: Boolean(key),
    initialized: Boolean(cachedArcjetClient),
  };
}

async function getOrInitArcjet(): Promise<ArcjetClient | null> {
  const arcjetKey = (process.env.ARCJET_KEY || '').trim();
  if (!arcjetKey) {
    return null;
  }

  if (cachedArcjetClient !== undefined) {
    return cachedArcjetClient;
  }

  if (!initPromise) {
    initPromise = (async () => {
      try {
        const mod = await import('@arcjet/node');
        const arcjet = mod.default;
        const { shield, detectBot, tokenBucket } = mod;
        if (typeof arcjet !== 'function') {
          cachedArcjetClient = null;
          return null;
        }
        const client = arcjet({
          key: arcjetKey,
          characteristics: ['ip.src'],
          rules: [
            shield({ mode: 'LIVE' }),
            detectBot({
              mode: 'LIVE',
              allow: ['CATEGORY:SEARCH_ENGINE', 'CATEGORY:PREVIEW', 'CATEGORY:MONITOR', 'CATEGORY:TOOL', 'CURL'],
            }),
            tokenBucket({
              mode: 'LIVE',
              refillRate: 25,
              interval: 10,
              capacity: 50,
            }),
          ],
        });
        cachedArcjetClient = client as ArcjetClient;
        logger.info('Arcjet WAF & Shield middleware initialized');
        return cachedArcjetClient;
      } catch (err: unknown) {
        logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Arcjet initialization skipped; falling back to local shield'
        );
        cachedArcjetClient = null;
        return null;
      }
    })();
  }

  return initPromise;
}

export async function arcjetSecurityMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!(process.env.ARCJET_KEY || '').trim()) {
    return next();
  }

  // Exempt internal health checks, ping diagnostics, and loopback calls from edge blocking
  const path = req.path || req.url || '';
  const clientIp = req.ip || req.socket?.remoteAddress || '';
  if (
    path === '/health' ||
    path === '/api/health' ||
    path === '/ping' ||
    path.startsWith('/api/ping') ||
    clientIp === '127.0.0.1' ||
    clientIp === '::1' ||
    clientIp === '::ffff:127.0.0.1'
  ) {
    return next();
  }

  try {
    const client = await getOrInitArcjet();
    if (!client) {
      return next();
    }

    const decision = await client.protect(req, { requested: 1 });
    if (decision && typeof decision.isDenied === 'function' && decision.isDenied()) {
      if (decision.reason?.isRateLimit?.()) {
        res.status(429).json({
          ok: false,
          error: 'Too Many Requests: Edge protection rate limit triggered.',
        });
        return;
      }
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Request blocked by edge security shield.',
      });
      return;
    }
  } catch (err: unknown) {
    // Fail-open when Arcjet remote service cannot be reached so app availability stays 100%
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Arcjet protect failed-open');
  }

  next();
}
