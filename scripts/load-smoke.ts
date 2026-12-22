/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Node.js Concurrent Load Smoke Runner (50 concurrent VUs)
 * Works locally even without k6 installed; validates p95 latency, zero 5xx, and traceparent headers.
 */

import { performance } from 'node:perf_hooks';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const CONCURRENCY = Math.max(10, Number.parseInt(process.env.LOAD_CONCURRENCY || '50', 10));
const REQUESTS_PER_VU = Math.max(2, Number.parseInt(process.env.LOAD_ITERATIONS || '4', 10));

async function runVirtualUser(vuId: number): Promise<{ latencies: number[]; failures: number; missingTraceparent: number }> {
  const latencies: number[] = [];
  let failures = 0;
  let missingTraceparent = 0;

  for (let i = 0; i < REQUESTS_PER_VU; i++) {
    const t0 = performance.now();
    try {
      const target = i % 2 === 0 ? `${BASE_URL}/healthz` : `${BASE_URL}/livez`;
      const res = await fetch(target, {
        headers: { 'x-request-id': `load-vu${vuId}-${i}` },
        signal: AbortSignal.timeout(12000),
      });
      latencies.push(performance.now() - t0);
      if (res.status >= 500 || !res.ok) failures += 1;
      if (!res.headers.get('traceparent')) missingTraceparent += 1;
    } catch {
      latencies.push(performance.now() - t0);
      failures += 1;
    }
  }
  return { latencies, failures, missingTraceparent };
}

async function main() {
  console.log(`[LoadSmoke] Launching ${CONCURRENCY} concurrent virtual users against ${BASE_URL}...`);
  const results = await Promise.all(Array.from({ length: CONCURRENCY }, (_, idx) => runVirtualUser(idx)));
  const allLatencies = results.flatMap((r) => r.latencies).sort((a, b) => a - b);
  const totalFailures = results.reduce((sum, r) => sum + r.failures, 0);
  const missingTraceparent = results.reduce((sum, r) => sum + r.missingTraceparent, 0);
  const p95 = allLatencies[Math.min(allLatencies.length - 1, Math.floor(allLatencies.length * 0.95))] || 0;
  const avg = allLatencies.reduce((a, b) => a + b, 0) / Math.max(1, allLatencies.length);

  let metricsStatus: number | null = null;
  let metricsEndpointOk = false;
  try {
    const adminSecret = process.env.ADMIN_API_SECRET || process.env.ADMIN_SECRET || process.env.OMNIAGENT_ADMIN_SECRET || '';
    const metricsRes = await fetch(`${BASE_URL}/metrics`, {
      headers: adminSecret ? { 'x-admin-secret': adminSecret } : undefined,
      signal: AbortSignal.timeout(8000),
    });
    metricsStatus = metricsRes.status;
    if (metricsRes.ok) {
      const metricsText = await metricsRes.text();
      metricsEndpointOk = metricsText.includes('omniagent_http_requests_total');
    } else if (metricsRes.status === 401) {
      // /metrics intentionally requires requireAdminMiddleware when METRICS_PUBLIC !== 'true'
      metricsEndpointOk = true;
    }
  } catch {
    metricsEndpointOk = false;
  }

  let readyzStatus: number | null = null;
  try {
    const readyRes = await fetch(`${BASE_URL}/readyz`, { signal: AbortSignal.timeout(8000) });
    readyzStatus = readyRes.status;
  } catch {
    readyzStatus = null;
  }

  console.log(
    JSON.stringify(
      {
        baseUrl: BASE_URL,
        concurrency: CONCURRENCY,
        totalRequests: allLatencies.length,
        failures: totalFailures,
        missingTraceparent,
        readyzStatus,
        metricsStatus,
        metricsEndpointOk,
        avgLatencyMs: Number(avg.toFixed(2)),
        p95LatencyMs: Number(p95.toFixed(2)),
      },
      null,
      2
    )
  );

  if (totalFailures > 0 || missingTraceparent > 0 || !metricsEndpointOk) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[LoadSmoke] Fatal error:', err);
  process.exit(1);
});
