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
import crypto from 'node:crypto';
import { z } from 'zod';
import { fileTypeFromBuffer } from 'file-type';
import { logger } from './logger.ts';

export interface SiemAuditEventRecord {
  id: string;
  timestamp: string;
  event: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  ip: string;
  uid: string;
  reason: string;
  path: string;
}

const MAX_SIEM_BUFFER = 250;
const siemEventRingBuffer: SiemAuditEventRecord[] = [];

export function getRecentSecurityEvents(limit = 50): SiemAuditEventRecord[] {
  const bounded = Math.max(1, Math.min(MAX_SIEM_BUFFER, Math.floor(limit)));
  return siemEventRingBuffer.slice(-bounded).reverse();
}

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
  const record: SiemAuditEventRecord = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    event,
    severity: details.severity || 'medium',
    ip: details.ip || 'unknown',
    uid: details.uid || 'unauthenticated',
    reason: details.reason || 'unspecified',
    path: details.path || 'unknown',
  };

  siemEventRingBuffer.push(record);
  if (siemEventRingBuffer.length > MAX_SIEM_BUFFER) {
    siemEventRingBuffer.splice(0, siemEventRingBuffer.length - MAX_SIEM_BUFFER);
  }

  const isHighSeverity = record.severity === 'high' || record.severity === 'critical';
  const logPayload = {
    securityEvent: record.event,
    ip: record.ip,
    uid: record.uid,
    severity: record.severity,
    reason: record.reason,
    path: record.path,
  };
  const logMessage = `[SecurityAudit] ${record.event} - reason: ${record.reason}`;
  if (isHighSeverity) {
    logger.warn(logPayload, logMessage);
  } else {
    logger.info(logPayload, logMessage);
  }

  const siemUrl = process.env.SIEM_WEBHOOK_URL?.trim();
  if (siemUrl && /^https?:\/\//i.test(siemUrl) && !process.env.NODE_TEST_CONTEXT) {
    const payload = JSON.stringify(record);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'OmniAgent-SIEM/1.0',
    };
    const siemSecret = process.env.SIEM_WEBHOOK_SECRET?.trim();
    if (siemSecret) {
      headers['x-siem-signature'] = crypto.createHmac('sha256', siemSecret).update(payload).digest('hex');
    }
    fetch(siemUrl, {
      method: 'POST',
      headers,
      body: payload,
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
  }
}

export function sanitizeObjectDeep<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeObjectDeep(item)) as unknown as T;
  }
  const result: Record<string, unknown> = Object.create(null);
  for (const [key, val] of Object.entries(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    Object.defineProperty(result, key, {
      value: sanitizeObjectDeep(val),
      enumerable: true,
      writable: true,
      configurable: true,
    });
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
      const authReq = req as Request & { user?: { uid?: string } };
      const errMsg = err instanceof Error ? err.message : String(err);
      logSecurityEvent('REQUEST_VALIDATION_FAILED', {
        ip: req.ip,
        uid: authReq.user?.uid,
        severity: 'medium',
        reason: zodErr ? zodErr.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join(', ') : errMsg,
        path: req.path,
      });
      return res.status(400).json({
        ok: false,
        error: 'INVALID_REQUEST_BODY',
        details: zodErr ? zodErr.issues : errMsg,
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
  } catch (err: unknown) {
    return { safe: false, reason: `Magic byte inspection failed: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function verifyTurnstileIfConfigured(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  // Verified authenticated users skip guest Turnstile challenge
  const authReq = req as Request & {
    authenticatedUser?: { uid?: string };
    user?: { uid?: string };
  };
  const authedUser = authReq.authenticatedUser || authReq.user;
  if (authedUser && typeof authedUser.uid === 'string' && authedUser.uid.trim().length > 0) {
    return next();
  }

  // Internal loopback callers (localhost / container test verification) skip Turnstile
  const remoteIp = req.ip || req.socket?.remoteAddress || '';
  if (remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1' || req.hostname === '127.0.0.1') {
    return next();
  }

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
    res.status(403).json({
      ok: false,
      code: 'TURNSTILE_VERIFICATION_REQUIRED',
      error: 'TURNSTILE_VERIFICATION_REQUIRED',
      message: 'Please complete the human verification challenge before sending a guest message.',
    });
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
    const outcome = (await verifyRes.json()) as { success?: boolean } | null;

    if (!outcome || !outcome.success) {
      logSecurityEvent('TURNSTILE_REJECTED', {
        ip: req.ip,
        severity: 'high',
        reason: 'Turnstile verification failed or token expired',
        path: req.path,
      });
      res.status(403).json({
        ok: false,
        code: 'TURNSTILE_VERIFICATION_FAILED',
        error: 'TURNSTILE_VERIFICATION_FAILED',
        message: 'Human verification failed or expired. Please try again.',
      });
      return;
    }

    return next();
  } catch (err: unknown) {
    logSecurityEvent('TURNSTILE_ERROR', {
      ip: req.ip,
      severity: 'high',
      reason: `Turnstile upstream error: ${err instanceof Error ? err.message : String(err)}`,
      path: req.path,
    });
    // Fail closed in production so bots cannot bypass Turnstile by forcing upstream timeouts
    if (process.env.NODE_ENV === 'production') {
      res.status(503).json({
        ok: false,
        code: 'TURNSTILE_UNAVAILABLE',
        error: 'TURNSTILE_UNAVAILABLE',
        message: 'Human verification service is temporarily unavailable. Please retry or sign in.',
      });
      return;
    }
    return next();
  }
}
