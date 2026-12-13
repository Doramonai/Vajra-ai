/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Production-grade backend security hardening module:
 * - Strict Zod schema validation & prototype pollution sanitization
 * - Magic-byte binary file verification using `file-type`
 * - Optional Cloudflare Turnstile bot verification
 * - Secure pino-backed audit logging
 */

import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { fileTypeFromBuffer } from 'file-type';
import { logger } from './logger.ts';

export function logSecurityEvent(
  event: string,
  details: {
    ip?: string;
    uid?: string;
    severity?: 'low' | 'medium' | 'high' | 'critical';
    reason?: string;
    path?: string;
  }
): void {
  const level = details.severity === 'high' || details.severity === 'critical' ? 'warn' : 'info';
  logger[level](
    {
      securityEvent: event,
      ip: details.ip || 'unknown',
      uid: details.uid || 'unauthenticated',
      severity: details.severity || 'medium',
      reason: details.reason || 'unspecified',
      path: details.path || 'unknown',
    },
    `[SecurityAudit] ${event} - reason: ${details.reason || 'none'}`
  );
}

export function sanitizeObjectDeep<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeObjectDeep(item)) as unknown as T;
  }
  const result: Record<string, any> = Object.create(null);
  for (const [key, val] of Object.entries(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    result[key] = sanitizeObjectDeep(val);
  }
  return result as T;
}

export function validateBody<T extends z.ZodTypeAny>(schema: T) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cleanBody = req.body && typeof req.body === 'object' ? sanitizeObjectDeep(req.body) : req.body;
      const parsed = await schema.parseAsync(cleanBody);
      req.body = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.assign(Object.create(null), parsed)
        : parsed;
      return next();
    } catch (err: unknown) {
      const zodErr = err instanceof z.ZodError ? err : null;
      logSecurityEvent('REQUEST_VALIDATION_FAILED', {
        ip: req.ip,
        uid: (req as any).user?.uid,
        severity: 'medium',
        reason: zodErr ? zodErr.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join(', ') : (err as any)?.message || String(err),
        path: req.path,
      });
      return res.status(400).json({
        ok: false,
        error: 'INVALID_REQUEST_BODY',
        details: zodErr ? zodErr.issues : (err as any)?.message || String(err),
      });
    }
  };
}

const IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
]);

const AUDIO_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/vnd.wave',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'audio/opus',
  'audio/webm',
  'video/webm',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
]);

export async function verifyUploadedBufferSafety(
  buffer: Buffer,
  declaredMimeType?: string,
  options?: { allowedCategories?: Array<'image' | 'document' | 'audio'> }
): Promise<{ safe: boolean; detectedMime?: string; reason?: string }> {
  if (!buffer || buffer.length === 0) {
    return { safe: false, reason: 'Empty buffer provided' };
  }

  // Check for dangerous active content signatures in the raw buffer (e.g. <script>, <?php, eval(), html tags)
  const headStr = buffer.slice(0, 1024).toString('utf8').toLowerCase();
  if (
    headStr.includes('<script') ||
    headStr.includes('javascript:') ||
    headStr.includes('<?php') ||
    headStr.includes('eval(') ||
    (headStr.includes('<svg') && headStr.includes('onload'))
  ) {
    return { safe: false, reason: 'Executable script or active SVG payload detected in buffer' };
  }

  const categories = options?.allowedCategories || ['image', 'document'];
  const allowedSet = new Set<string>();
  if (categories.includes('image')) IMAGE_MIME_TYPES.forEach((m) => allowedSet.add(m));
  if (categories.includes('document')) DOCUMENT_MIME_TYPES.forEach((m) => allowedSet.add(m));
  if (categories.includes('audio')) AUDIO_MIME_TYPES.forEach((m) => allowedSet.add(m));

  try {
    const ft = await fileTypeFromBuffer(buffer);
    if (!ft) {
      return { safe: false, reason: 'Unable to detect file magic bytes' };
    }

    if (!allowedSet.has(ft.mime)) {
      return { safe: false, detectedMime: ft.mime, reason: `Disallowed detected MIME type: ${ft.mime}` };
    }

    if (declaredMimeType && declaredMimeType.trim()) {
      const normalizedDeclared = declaredMimeType.toLowerCase().split(';')[0].trim();
      const detectedNorm = ft.mime.toLowerCase();
      const compatiblePair =
        normalizedDeclared.includes(detectedNorm) ||
        detectedNorm.includes(normalizedDeclared) ||
        (normalizedDeclared === 'audio/webm' && detectedNorm === 'video/webm') ||
        (normalizedDeclared === 'audio/wav' && (detectedNorm === 'audio/vnd.wave' || detectedNorm === 'audio/x-wav' || detectedNorm === 'audio/wave')) ||
        (normalizedDeclared === 'audio/mp4' && (detectedNorm === 'video/mp4' || detectedNorm === 'audio/x-m4a')) ||
        (normalizedDeclared === 'audio/mp3' && detectedNorm === 'audio/mpeg');
      if (!compatiblePair) {
        return {
          safe: false,
          detectedMime: ft.mime,
          reason: `MIME type mismatch: declared ${declaredMimeType} vs detected ${ft.mime}`,
        };
      }
    }

    return { safe: true, detectedMime: ft.mime };
  } catch (err: any) {
    return { safe: false, reason: `Magic byte inspection failed: ${err?.message || err}` };
  }
}

export async function verifyTurnstileIfConfigured(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const secretKey = (process.env.TURNSTILE_SECRET_KEY || '').trim();
  if (!secretKey) {
    return next();
  }

  const token = req.headers['cf-turnstile-response'] || req.body?.turnstileToken;
  if (!token || typeof token !== 'string') {
    logSecurityEvent('TURNSTILE_MISSING', {
      ip: req.ip,
      severity: 'medium',
      reason: 'Missing Turnstile verification token',
      path: req.path,
    });
    res.status(403).json({ ok: false, error: 'TURNSTILE_VERIFICATION_REQUIRED' });
    return;
  }

  try {
    const formData = new URLSearchParams();
    formData.append('secret', secretKey);
    formData.append('response', token);
    const remoteIp = req.ip;
    if (remoteIp) {
      formData.append('remoteip', remoteIp);
    }

    const verifyRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(8000),
    });
    const outcome: any = await verifyRes.json();

    if (!outcome || !outcome.success) {
      logSecurityEvent('TURNSTILE_REJECTED', {
        ip: req.ip,
        severity: 'high',
        reason: 'Turnstile verification failed or token expired',
        path: req.path,
      });
      res.status(403).json({ ok: false, error: 'TURNSTILE_VERIFICATION_FAILED' });
      return;
    }

    return next();
  } catch (err: any) {
    logSecurityEvent('TURNSTILE_ERROR', {
      ip: req.ip,
      severity: 'medium',
      reason: `Turnstile upstream error: ${err?.message || err}`,
      path: req.path,
    });
    // Fail-open on upstream network timeout so service isn't blocked entirely
    return next();
  }
}
