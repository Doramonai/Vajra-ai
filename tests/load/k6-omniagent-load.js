/**
 * R6 / P7 k6 Load Test Script (50+ Concurrent VUs)
 * Run: k6 run -e BASE_URL=https://staging.example.com tests/load/k6-omniagent-load.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '20s', target: 25 },
    { duration: '40s', target: 60 }, // 50+ concurrent sessions sustained
    { duration: '20s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1500'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:3000';

export default function () {
  const healthRes = http.get(`${BASE_URL}/healthz`);
  check(healthRes, {
    'healthz status 200': (r) => r.status === 200,
    'traceparent header present': (r) => Boolean(r.headers['Traceparent'] || r.headers['traceparent']),
  });

  const readyRes = http.get(`${BASE_URL}/readyz`);
  check(readyRes, {
    'readyz responds 200 or 503': (r) => r.status === 200 || r.status === 503,
  });

  const apiHealth = http.get(`${BASE_URL}/api/health`);
  check(apiHealth, {
    'api/health status 200': (r) => r.status === 200,
  });

  sleep(0.3);
}
