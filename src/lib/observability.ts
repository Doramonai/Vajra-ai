/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Production Observability:
 * - W3C Trace Context (`traceparent` / `x-trace-id`) propagation
 * - Prometheus metrics exposition (`/metrics`)
 * - Optional OTLP HTTP JSON trace export (`OTEL_EXPORTER_OTLP_ENDPOINT`)
 * - Optional Sentry Envelope error reporting (`SENTRY_DSN`)
 */

import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

const LATENCY_BUCKETS_SEC = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15, 60];

interface RouteMetricBucket {
  count: number;
  error5xx: number;
  error4xx: number;
  sumSec: number;
  bucketCounts: number[]; // matches LATENCY_BUCKETS_SEC + +Inf at index length
}

const routeMetrics = new Map<string, RouteMetricBucket>();
const providerErrorCounters = new Map<string, number>();
let activeHttpRequests = 0;
let totalHttpRequests = 0;
let totalUnhandledErrors = 0;

function normalizeRouteGroup(rawPath: string): string {
  const path = (rawPath || '/').split('?')[0];
  if (path === '/healthz' || path === '/livez' || path === '/readyz' || path === '/api/health') return path;
  if (path === '/metrics') return '/metrics';
  if (path === '/chat' || path === '/api/chat') return '/api/chat';
  if (path.startsWith('/api/memory')) return '/api/memory';
  if (path.startsWith('/api/admin')) return '/api/admin';
  if (path.startsWith('/api/classroom')) return '/api/classroom';
  if (path.startsWith('/api/devlab')) return '/api/devlab';
  if (path.startsWith('/api/live')) return '/api/live';
  if (path.startsWith('/api/')) return '/api/other';
  return 'static_or_spa';
}

export function parseOrCreateTraceContext(rawHeader?: string): {
  traceparent: string;
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
} {
  const trimmed = typeof rawHeader === 'string' ? rawHeader.trim() : '';
  const match = trimmed.match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i);
  const traceId = match ? match[1].toLowerCase() : crypto.randomBytes(16).toString('hex');
  const parentSpanId = match ? match[2].toLowerCase() : null;
  const spanId = crypto.randomBytes(8).toString('hex');
  return {
    traceparent: `00-${traceId}-${spanId}-01`,
    traceId,
    spanId,
    parentSpanId,
  };
}

function recordHttpObservation(routeGroup: string, statusCode: number, durationSec: number): void {
  totalHttpRequests += 1;
  let entry = routeMetrics.get(routeGroup);
  if (!entry) {
    entry = {
      count: 0,
      error5xx: 0,
      error4xx: 0,
      sumSec: 0,
      bucketCounts: new Array(LATENCY_BUCKETS_SEC.length + 1).fill(0),
    };
    routeMetrics.set(routeGroup, entry);
  }
  entry.count += 1;
  if (statusCode >= 500) entry.error5xx += 1;
  else if (statusCode >= 400) entry.error4xx += 1;
  entry.sumSec += Math.max(0, durationSec);

  for (let i = 0; i < LATENCY_BUCKETS_SEC.length; i++) {
    if (durationSec <= LATENCY_BUCKETS_SEC[i]) {
      entry.bucketCounts[i] += 1;
    }
  }
  entry.bucketCounts[LATENCY_BUCKETS_SEC.length] += 1; // +Inf
}

function exportOtlpSpanAsync(params: {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  name: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  statusCode: number;
  method: string;
  routeGroup: string;
}): void {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!endpoint || !/^https?:\/\//i.test(endpoint) || process.env.NODE_TEST_CONTEXT) return;
  const url = endpoint.endsWith('/v1/traces') ? endpoint : `${endpoint.replace(/\/+$/, '')}/v1/traces`;

  const body = JSON.stringify({
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: process.env.OTEL_SERVICE_NAME || 'omniagent-server' } },
            { key: 'deployment.environment', value: { stringValue: process.env.NODE_ENV || 'development' } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: 'omniagent.http', version: '1.0.0' },
            spans: [
              {
                traceId: params.traceId,
                spanId: params.spanId,
                ...(params.parentSpanId ? { parentSpanId: params.parentSpanId } : {}),
                name: params.name,
                kind: 2,
                startTimeUnixNano: params.startTimeUnixNano,
                endTimeUnixNano: params.endTimeUnixNano,
                attributes: [
                  { key: 'http.method', value: { stringValue: params.method } },
                  { key: 'http.route', value: { stringValue: params.routeGroup } },
                  { key: 'http.status_code', value: { intValue: String(params.statusCode) } },
                ],
                status: { code: params.statusCode >= 500 ? 2 : 1 },
              },
            ],
          },
        ],
      },
    ],
  });

  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(2500),
  }).catch(() => {});
}

export function captureErrorTelemetry(
  source: string,
  err: unknown,
  context: { requestId?: string; traceId?: string; statusCode?: number; route?: string } = {}
): void {
  totalUnhandledErrors += 1;
  const prev = providerErrorCounters.get(source) || 0;
  providerErrorCounters.set(source, prev + 1);

  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn || process.env.NODE_TEST_CONTEXT) return;

  try {
    const parsed = new URL(dsn);
    const projectId = parsed.pathname.replace(/^\/+/, '');
    const publicKey = parsed.username;
    if (!projectId || !publicKey) return;

    const envelopeUrl = `${parsed.protocol}//${parsed.host}/api/${projectId}/envelope/`;
    const eventId = crypto.randomUUID().replace(/-/g, '');
    const message = String((err as any)?.message || err || 'Unknown error').slice(0, 500);
    const header = JSON.stringify({
      event_id: eventId,
      sent_at: new Date().toISOString(),
      dsn,
    });
    const itemHeader = JSON.stringify({ type: 'event' });
    const eventPayload = JSON.stringify({
      event_id: eventId,
      timestamp: Math.floor(Date.now() / 1000),
      level: 'error',
      platform: 'node',
      environment: process.env.NODE_ENV || 'development',
      server_name: process.env.K_SERVICE || 'omniagent-node',
      tags: {
        source,
        route: context.route || 'unknown',
        status_code: String(context.statusCode || 500),
      },
      extra: {
        requestId: context.requestId,
        traceId: context.traceId,
      },
      exception: {
        values: [{ type: source, value: message }],
      },
    });

    fetch(envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=omniagent/1.0`,
      },
      body: `${header}\n${itemHeader}\n${eventPayload}`,
      signal: AbortSignal.timeout(2500),
    }).catch(() => {});
  } catch {
    // ignore malformed SENTRY_DSN without interrupting request flow
  }
}

export function observabilityMiddleware(req: Request, res: Response, next: NextFunction): void {
  const startNs = process.hrtime.bigint();
  const startMs = BigInt(Date.now()) * 1_000_000n;
  const rawTraceHeader = typeof req.headers['traceparent'] === 'string' ? req.headers['traceparent'] : undefined;
  const trace = parseOrCreateTraceContext(rawTraceHeader);

  (req as any).traceId = trace.traceId;
  (req as any).spanId = trace.spanId;
  res.setHeader('traceparent', trace.traceparent);
  res.setHeader('x-trace-id', trace.traceId);

  activeHttpRequests += 1;
  let finalized = false;

  const finalize = () => {
    if (finalized) return;
    finalized = true;
    activeHttpRequests = Math.max(0, activeHttpRequests - 1);
    const elapsedNs = process.hrtime.bigint() - startNs;
    const durationSec = Number(elapsedNs) / 1e9;
    const routeGroup = normalizeRouteGroup(req.path || req.originalUrl || '/');
    recordHttpObservation(routeGroup, res.statusCode || 200, durationSec);

    if (routeGroup !== '/healthz' && routeGroup !== '/livez') {
      exportOtlpSpanAsync({
        traceId: trace.traceId,
        spanId: trace.spanId,
        parentSpanId: trace.parentSpanId,
        name: `${req.method} ${routeGroup}`,
        startTimeUnixNano: startMs.toString(),
        endTimeUnixNano: (startMs + elapsedNs).toString(),
        statusCode: res.statusCode || 200,
        method: req.method,
        routeGroup,
      });
    }
  };

  res.on('finish', finalize);
  res.on('close', finalize);
  next();
}

export function renderPrometheusMetrics(extra: {
  processUptimeSec?: number;
  rssBytes?: number;
  heapUsedBytes?: number;
} = {}): string {
  const mem = process.memoryUsage();
  const lines: string[] = [
    '# HELP omniagent_http_requests_active Current in-flight HTTP requests',
    '# TYPE omniagent_http_requests_active gauge',
    `omniagent_http_requests_active ${activeHttpRequests}`,
    '# HELP omniagent_http_requests_total Total HTTP requests observed',
    '# TYPE omniagent_http_requests_total counter',
    `omniagent_http_requests_total ${totalHttpRequests}`,
    '# HELP omniagent_unhandled_errors_total Total server error boundary captures',
    '# TYPE omniagent_unhandled_errors_total counter',
    `omniagent_unhandled_errors_total ${totalUnhandledErrors}`,
    '# HELP omniagent_process_uptime_seconds Process uptime in seconds',
    '# TYPE omniagent_process_uptime_seconds gauge',
    `omniagent_process_uptime_seconds ${Math.round(extra.processUptimeSec ?? process.uptime())}`,
    '# HELP omniagent_process_resident_memory_bytes Resident set size in bytes',
    '# TYPE omniagent_process_resident_memory_bytes gauge',
    `omniagent_process_resident_memory_bytes ${extra.rssBytes ?? mem.rss}`,
    '# HELP omniagent_process_heap_used_bytes V8 heap used in bytes',
    '# TYPE omniagent_process_heap_used_bytes gauge',
    `omniagent_process_heap_used_bytes ${extra.heapUsedBytes ?? mem.heapUsed}`,
    '# HELP omniagent_http_request_duration_seconds HTTP request latency histogram',
    '# TYPE omniagent_http_request_duration_seconds histogram',
  ];

  for (const [route, stats] of routeMetrics.entries()) {
    for (let i = 0; i < LATENCY_BUCKETS_SEC.length; i++) {
      lines.push(
        `omniagent_http_request_duration_seconds_bucket{route="${route}",le="${LATENCY_BUCKETS_SEC[i]}"} ${stats.bucketCounts[i]}`
      );
    }
    lines.push(
      `omniagent_http_request_duration_seconds_bucket{route="${route}",le="+Inf"} ${stats.bucketCounts[LATENCY_BUCKETS_SEC.length]}`
    );
    lines.push(`omniagent_http_request_duration_seconds_sum{route="${route}"} ${stats.sumSec.toFixed(6)}`);
    lines.push(`omniagent_http_request_duration_seconds_count{route="${route}"} ${stats.count}`);
    lines.push(`omniagent_http_responses_5xx_total{route="${route}"} ${stats.error5xx}`);
    lines.push(`omniagent_http_responses_4xx_total{route="${route}"} ${stats.error4xx}`);
  }

  return `${lines.join('\n')}\n`;
}

export function resetObservabilityMetricsForTests(): void {
  routeMetrics.clear();
  providerErrorCounters.clear();
  activeHttpRequests = 0;
  totalHttpRequests = 0;
  totalUnhandledErrors = 0;
}
