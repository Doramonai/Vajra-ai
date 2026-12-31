/**
 * Enterprise Structured Redacted Logger (Pino + Pino-HTTP)
 *
 * Redacts all sensitive headers, API keys, bearer tokens, and inline secrets
 * across HTTP request logs and server operational logs.
 */

import crypto from 'node:crypto';
import pino from 'pino';
import { pinoHttp } from 'pino-http';
import { redactSecretPatterns } from './securityShield.ts';

function sanitizeRequestId(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (s && s.length <= 128 && /^[a-zA-Z0-9._:-]+$/.test(s)) {
    return s;
  }
  return crypto.randomUUID();
}

const isTestEnv =
  Boolean(process.env.NODE_TEST_CONTEXT) ||
  process.argv.some((arg) => /\.test\.[cm]?[jt]sx?$/.test(arg));

export const LOG_REDACT_PATHS: string[] = [
  'req.headers.authorization',
  'req.headers["x-admin-secret"]',
  'req.headers["x-internal-token"]',
  'req.headers["x-gemini-api-key"]',
  'req.headers["x-groq-api-key"]',
  'req.headers["x-nvidia-api-key"]',
  'req.headers["x-openrouter-api-key"]',
  'req.headers["x-sarvam-api-key"]',
  'req.headers["api-subscription-key"]',
  'req.headers["x-cloudflare-api-token"]',
  'req.headers["x-cloudflare-account-id"]',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.apiKey',
  '*.geminiApiKey',
  '*.groqApiKey',
  '*.nvidiaApiKey',
  '*.openrouterApiKey',
  '*.sarvamApiKey',
  '*.cloudflareApiToken',
  '*.token',
  '*.secret',
  '*.password',
];

export function redactLogPayload(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[MAX_DEPTH]';
  if (typeof value === 'string') {
    return redactSecretPatterns(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactLogPayload(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    // Preserve Node Streams / HTTP IncomingMessage / ServerResponse so pino-http serializers retain headersSent & statusCode
    const maybeStream = value as Record<string, unknown>;
    if (
      typeof maybeStream.pipe === 'function' ||
      ('headersSent' in maybeStream && typeof maybeStream.setHeader === 'function') ||
      ('method' in maybeStream && 'socket' in maybeStream && 'url' in maybeStream)
    ) {
      return value;
    }
    if (value instanceof Error) {
      return {
        name: value.name,
        message: redactSecretPatterns(value.message || ''),
      };
    }
    const outMap = new Map<string, unknown>();
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lk = k.toLowerCase();
      if (
        lk.includes('secret') ||
        lk.includes('password') ||
        lk.includes('apikey') ||
        lk.includes('api_key') ||
        lk === 'api-subscription-key' ||
        lk === 'x-sarvam-api-key' ||
        lk === 'authorization' ||
        lk === 'token' ||
        lk === 'cookie'
      ) {
        outMap.set(k, '[REDACTED]');
      } else {
        outMap.set(k, redactLogPayload(v, depth + 1));
      }
    }
    return Object.fromEntries(outMap.entries());
  }
  return value;
}

export const logger = pino({
  level: process.env.LOG_LEVEL || (isTestEnv ? 'silent' : 'info'),
  redact: {
    paths: LOG_REDACT_PATHS,
    censor: '[REDACTED]',
  },
  formatters: {
    level(label) {
      return { level: label };
    },
    log(obj) {
      return redactLogPayload(obj) as Record<string, unknown>;
    },
  },
  hooks: {
    logMethod(args, method) {
      const sanitizedArgs = args.map((arg) =>
        typeof arg === 'string'
          ? redactSecretPatterns(arg)
          : arg && typeof arg === 'object'
          ? redactLogPayload(arg)
          : arg
      );
      return method.apply(this, sanitizedArgs as Parameters<typeof method>);
    },
  },
  base: {
    service: 'tattva-ai-server',
  },
});

export const httpLoggerMiddleware = pinoHttp({
  logger,
  genReqId: (req, res) => {
    const reqWithId = req as typeof req & { id?: unknown; requestId?: string };
    const reqId = sanitizeRequestId(req.headers['x-request-id'] || reqWithId.id);
    reqWithId.id = reqId;
    reqWithId.requestId = reqId;
    if (typeof res.setHeader === 'function' && !res.headersSent) {
      res.setHeader('x-request-id', reqId);
    }
    return reqId;
  },
  autoLogging: {
    ignore: (req) => {
      const rawUrl = String(req.url || '');
      const pathOnly = rawUrl.split('?')[0];
      if (
        pathOnly === '/healthz' ||
        pathOnly === '/readyz' ||
        pathOnly === '/api/health' ||
        pathOnly === '/health'
      ) {
        return true;
      }
      // Skip noisy Vite HMR, source module, and static asset requests in dev/prod
      if (
        pathOnly.startsWith('/@') ||
        pathOnly.startsWith('/src/') ||
        pathOnly.startsWith('/node_modules/') ||
        pathOnly.startsWith('/assets/') ||
        /\.(?:tsx?|jsx?|css|mjs|cjs|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf)$/i.test(pathOnly)
      ) {
        return true;
      }
      return false;
    },
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  serializers: {
    req(req) {
      return {
        id: (req as typeof req & { id?: unknown }).id,
        method: req.method,
        url: redactSecretPatterns(String(req.url || '')),
        remoteAddress: req.remoteAddress,
      };
    },
    res(res) {
      const raw = (res as typeof res & { raw?: { statusCode?: number } })?.raw || res;
      const code =
        typeof res?.statusCode === 'number'
          ? res.statusCode
          : typeof raw?.statusCode === 'number'
          ? raw.statusCode
          : 0;
      return {
        statusCode: code,
      };
    },
    err(err) {
      return {
        type: err?.type || err?.name || 'Error',
        message: redactSecretPatterns(String(err?.message || '')),
      };
    },
  },
});
