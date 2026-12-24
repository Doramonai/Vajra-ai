/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Modular Google Classroom Proxy Router (extracted from server.ts)
 * Enforces strict Firebase Auth + Google Workspace OAuth token binding + safe courseId regex.
 */

import express from 'express';
import crypto from 'node:crypto';
import { sanitizeErrorMessage } from '../../lib/securityShield.ts';

export interface ClassroomRouterDeps {
  burstRateLimitMiddleware: express.RequestHandler;
  requireAuthMiddleware: express.RequestHandler;
}

const SAFE_CLASSROOM_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const googleTokenInfoCache = new Map<
  string,
  { email?: string; scopes: string[]; expiresAtMs: number; cachedAtMs: number }
>();

function extractGoogleWorkspaceOAuthToken(req: express.Request): {
  token: string | null;
  error?: string;
} {
  const rawHeader = req.headers['x-google-oauth-token'] ?? req.headers['x-workspace-oauth-token'];
  const token = Array.isArray(rawHeader) ? String(rawHeader[0] || '').trim() : String(rawHeader || '').trim();
  if (!token) {
    return {
      token: null,
      error: 'Google Workspace OAuth access token required in x-google-oauth-token header.',
    };
  }
  if (token.length > 4096 || /\s/.test(token) || /[\x00-\x1f\x7f]/.test(token)) {
    return {
      token: null,
      error: 'Malformed Google Workspace OAuth access token.',
    };
  }
  if (token.split('.').length === 3 && token.startsWith('eyJ')) {
    return {
      token: null,
      error: 'Invalid token type: x-google-oauth-token must be a Google OAuth access token, not a Firebase ID token.',
    };
  }
  return { token };
}

async function verifyGoogleWorkspaceOAuthTokenBinding(
  req: express.Request,
  token: string
): Promise<{ ok: true } | { ok: false; status: number; errorCode: string; error: string }> {
  const shouldVerifyTokenInfo =
    process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO === 'true' ||
    (process.env.NODE_ENV === 'production' && process.env.VERIFY_GOOGLE_OAUTH_TOKENINFO !== 'false');
  if (!shouldVerifyTokenInfo) {
    return { ok: true };
  }

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const now = Date.now();
  const cached = googleTokenInfoCache.get(tokenHash);
  let info = cached && now < cached.cachedAtMs + 30_000 && now < cached.expiresAtMs ? cached : null;

  if (!info) {
    try {
      const tiRes = await fetch('https://oauth2.googleapis.com/tokeninfo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ access_token: token }).toString(),
        signal: AbortSignal.timeout(5000),
      });
      if (!tiRes.ok) {
        return {
          ok: false,
          status: 401,
          errorCode: 'GOOGLE_OAUTH_INVALID',
          error: 'Google OAuth access token failed verification or expired.',
        };
      }
      const tiData = (await tiRes.json().catch(() => null)) as {
        expires_in?: unknown;
        exp?: unknown;
        scope?: unknown;
        email?: unknown;
      } | null;
      if (!tiData || typeof tiData !== 'object') {
        return {
          ok: false,
          status: 401,
          errorCode: 'GOOGLE_OAUTH_INVALID',
          error: 'Google OAuth tokeninfo returned malformed response.',
        };
      }
      const nowSec = Math.floor(now / 1000);
      const rawExpiresIn = tiData.expires_in !== undefined ? Number(tiData.expires_in) : undefined;
      const rawExp = tiData.exp !== undefined ? Number(tiData.exp) : undefined;
      const expiresInSec =
        rawExpiresIn !== undefined && Number.isFinite(rawExpiresIn)
          ? rawExpiresIn
          : rawExp !== undefined && Number.isFinite(rawExp)
          ? rawExp - nowSec
          : 0;
      if (!Number.isFinite(expiresInSec) || expiresInSec <= 0) {
        return {
          ok: false,
          status: 401,
          errorCode: 'GOOGLE_OAUTH_EXPIRED',
          error: 'Google OAuth access token is expired.',
        };
      }
      const scopes = String(tiData.scope || '').split(/\s+/).filter(Boolean);
      const email = typeof tiData.email === 'string' ? tiData.email.trim().toLowerCase() : undefined;
      info = {
        email,
        scopes,
        expiresAtMs: now + Math.min(3600, expiresInSec) * 1000,
        cachedAtMs: now,
      };
      if (googleTokenInfoCache.size > 500) googleTokenInfoCache.clear();
      googleTokenInfoCache.set(tokenHash, info);
    } catch {
      return {
        ok: false,
        status: 503,
        errorCode: 'GOOGLE_OAUTH_VERIFICATION_UNAVAILABLE',
        error: 'Could not verify Google OAuth token binding.',
      };
    }
  }

  const authReq = req as express.Request & {
    authenticatedUser?: { email?: unknown };
    firebaseUser?: { email?: unknown };
    user?: { email?: unknown };
  };
  const rawFbEmail =
    authReq.authenticatedUser?.email ??
    authReq.firebaseUser?.email ??
    authReq.user?.email;
  const fbEmail = typeof rawFbEmail === 'string' ? rawFbEmail.trim().toLowerCase() : '';
  if (fbEmail && info.email && fbEmail !== info.email) {
    return {
      ok: false,
      status: 403,
      errorCode: 'GOOGLE_OAUTH_ACCOUNT_MISMATCH',
      error: 'Google Workspace OAuth account does not match signed-in Firebase user.',
    };
  }
  if (!info.scopes.some((s) => s.includes('classroom'))) {
    return {
      ok: false,
      status: 403,
      errorCode: 'GOOGLE_OAUTH_SCOPE_MISSING',
      error: 'Google Workspace OAuth token lacks required Classroom permissions.',
    };
  }
  return { ok: true };
}

async function handleClassroomProxyError(response: Response, res: express.Response) {
  const data = (await response.json().catch(() => ({}))) as {
    error?: { message?: unknown } | string;
  };
  const rawMessage =
    typeof data?.error === 'object' && data.error && typeof data.error.message === 'string'
      ? data.error.message
      : typeof data?.error === 'string'
      ? data.error
      : `Google Classroom API error (${response.status})`;
  if (response.status === 401 || response.status === 403) {
    return res.status(response.status).json({
      ok: false,
      errorCategory: 'GOOGLE_OAUTH_ERROR',
      errorCode: response.status === 401 ? 'GOOGLE_OAUTH_EXPIRED' : 'GOOGLE_OAUTH_FORBIDDEN',
      requiresGoogleReauth: true,
      error: sanitizeErrorMessage(rawMessage, 'Google Classroom authorization expired or lacks permission.'),
    });
  }
  return res.status(response.status).json({
    ok: false,
    errorCategory: 'CLASSROOM_API_ERROR',
    error: sanitizeErrorMessage(rawMessage, 'Google Classroom request failed'),
  });
}

async function sendClassroomJson(response: Response, res: express.Response) {
  const ctype = (response.headers.get('content-type') || '').toLowerCase();
  const raw = await response.text();
  const trimmed = raw.trim();
  if (ctype.includes('text/html') || trimmed.startsWith('<')) {
    return res.status(502).json({
      ok: false,
      errorCategory: 'CLASSROOM_API_ERROR',
      error: 'Google Classroom upstream returned unexpected HTML instead of JSON.',
    });
  }
  try {
    const data = trimmed ? JSON.parse(trimmed) : {};
    return res.json(data);
  } catch {
    return res.status(502).json({
      ok: false,
      errorCategory: 'CLASSROOM_API_ERROR',
      error: 'Google Classroom upstream returned malformed JSON.',
    });
  }
}

export function createClassroomRouter(deps: ClassroomRouterDeps): express.Router {
  const router = express.Router();

  router.get('/courses', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    const oauth = extractGoogleWorkspaceOAuthToken(req);
    if (!oauth.token) {
      return res.status(401).json({
        ok: false,
        errorCategory: 'GOOGLE_OAUTH_ERROR',
        errorCode: 'GOOGLE_OAUTH_TOKEN_MISSING',
        requiresGoogleReauth: true,
        error: oauth.error,
      });
    }
    const binding = await verifyGoogleWorkspaceOAuthTokenBinding(req, oauth.token);
    if (!binding.ok) {
      const failedBinding = binding as { ok: false; status: number; errorCode: string; error: string };
      return res.status(failedBinding.status).json({
        ok: false,
        errorCategory: 'GOOGLE_OAUTH_ERROR',
        errorCode: failedBinding.errorCode,
        requiresGoogleReauth: true,
        error: failedBinding.error,
      });
    }
    try {
      const response = await fetch('https://classroom.googleapis.com/v1/courses?courseStates=ACTIVE', {
        headers: { Authorization: `Bearer ${oauth.token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) return await handleClassroomProxyError(response, res);
      return await sendClassroomJson(response, res);
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'Classroom courses fetch failed') });
    }
  });

  router.get('/courses/:courseId/courseWork', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    const { courseId } = req.params;
    if (!SAFE_CLASSROOM_ID_REGEX.test(courseId || '')) {
      return res.status(400).json({ ok: false, error: 'Invalid courseId parameter' });
    }
    const oauth = extractGoogleWorkspaceOAuthToken(req);
    if (!oauth.token) {
      return res.status(401).json({
        ok: false,
        errorCategory: 'GOOGLE_OAUTH_ERROR',
        errorCode: 'GOOGLE_OAUTH_TOKEN_MISSING',
        requiresGoogleReauth: true,
        error: oauth.error,
      });
    }
    const binding = await verifyGoogleWorkspaceOAuthTokenBinding(req, oauth.token);
    if (!binding.ok) {
      const failedBinding = binding as { ok: false; status: number; errorCode: string; error: string };
      return res.status(failedBinding.status).json({
        ok: false,
        errorCategory: 'GOOGLE_OAUTH_ERROR',
        errorCode: failedBinding.errorCode,
        requiresGoogleReauth: true,
        error: failedBinding.error,
      });
    }
    try {
      const response = await fetch(`https://classroom.googleapis.com/v1/courses/${encodeURIComponent(courseId)}/courseWork`, {
        headers: { Authorization: `Bearer ${oauth.token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) return await handleClassroomProxyError(response, res);
      return await sendClassroomJson(response, res);
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'Classroom courseWork fetch failed') });
    }
  });

  router.get('/courses/:courseId/announcements', deps.burstRateLimitMiddleware, deps.requireAuthMiddleware, async (req, res) => {
    const { courseId } = req.params;
    if (!SAFE_CLASSROOM_ID_REGEX.test(courseId || '')) {
      return res.status(400).json({ ok: false, error: 'Invalid courseId parameter' });
    }
    const oauth = extractGoogleWorkspaceOAuthToken(req);
    if (!oauth.token) {
      return res.status(401).json({
        ok: false,
        errorCategory: 'GOOGLE_OAUTH_ERROR',
        errorCode: 'GOOGLE_OAUTH_TOKEN_MISSING',
        requiresGoogleReauth: true,
        error: oauth.error,
      });
    }
    const binding = await verifyGoogleWorkspaceOAuthTokenBinding(req, oauth.token);
    if (!binding.ok) {
      const failedBinding = binding as { ok: false; status: number; errorCode: string; error: string };
      return res.status(failedBinding.status).json({
        ok: false,
        errorCategory: 'GOOGLE_OAUTH_ERROR',
        errorCode: failedBinding.errorCode,
        requiresGoogleReauth: true,
        error: failedBinding.error,
      });
    }
    try {
      const response = await fetch(`https://classroom.googleapis.com/v1/courses/${encodeURIComponent(courseId)}/announcements`, {
        headers: { Authorization: `Bearer ${oauth.token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) return await handleClassroomProxyError(response, res);
      return await sendClassroomJson(response, res);
    } catch (err: unknown) {
      return res.status(500).json({ ok: false, error: sanitizeErrorMessage(err, 'Classroom announcements fetch failed') });
    }
  });

  return router;
}
