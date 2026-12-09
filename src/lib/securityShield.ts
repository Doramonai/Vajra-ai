/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared 10-Layer Web & LLM Security Shield
 * Safe to import in both Node.js backend modules and browser-bundled modules.
 */

const getNodeBuiltin = <T = any>(id: string): T | null => {
  if (typeof window !== 'undefined') return null;
  try {
    const proc: any = typeof process !== 'undefined' ? process : null;
    if (proc && typeof proc.getBuiltinModule === 'function') {
      return proc.getBuiltinModule(id) ?? null;
    }
  } catch {
    // ignore in non-Node runtimes
  }
  return null;
};

const dns: any = getNodeBuiltin('node:dns/promises');
const net: any = getNodeBuiltin('node:net');
const pathMod: any = getNodeBuiltin('node:path');
const cryptoMod: any = getNodeBuiltin('node:crypto');

function fallbackIsIPv4(ip: string): boolean {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  return [m[1], m[2], m[3], m[4]].every((oct) => {
    const n = Number(oct);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

function isIPv4Literal(ip: string): boolean {
  if (net && typeof net.isIPv4 === 'function') return net.isIPv4(ip);
  return fallbackIsIPv4(ip);
}

function isIPv6Literal(ip: string): boolean {
  if (net && typeof net.isIPv6 === 'function') return net.isIPv6(ip);
  return ip.includes(':') && /^[0-9a-f:.%]+$/i.test(ip);
}

function isAnyIpLiteral(ip: string): boolean {
  if (net && typeof net.isIP === 'function') return net.isIP(ip) !== 0;
  return isIPv4Literal(ip) || isIPv6Literal(ip);
}

export function isPrivateOrDisallowedIp(ipInput: string): boolean {
  let ip = String(ipInput || '').trim().toLowerCase();
  if (!ip) return true;
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  // Handle IPv4-mapped IPv6 addresses such as ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith('::ffff:')) {
    const rest = ip.slice(7);
    if (isIPv4Literal(rest)) {
      ip = rest;
    } else {
      const hexMatch = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
      if (hexMatch) {
        const hi = parseInt(hexMatch[1], 16);
        const lo = parseInt(hexMatch[2], 16);
        ip = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      } else {
        return true;
      }
    }
  }

  if (isIPv4Literal(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8 unspecified
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (isIPv6Literal(ip)) {
    const normalized = ip.toLowerCase();
    if (
      normalized === '::1' ||
      normalized === '::' ||
      normalized === '0:0:0:0:0:0:0:1' ||
      normalized === '0:0:0:0:0:0:0:0'
    ) {
      return true;
    }
    const firstHextet = normalized.split(':')[0] || '';
    if (/^fe[89ab][0-9a-f]?$/i.test(firstHextet)) return true; // fe80::/10 link-local
    if (/^f[cd][0-9a-f]{2}$/i.test(firstHextet)) return true; // fc00::/7 ULA
    if (normalized.startsWith('2002:') || normalized.startsWith('64:ff9b:')) return true; // 6to4 / NAT64
    return false;
  }

  return false;
}

export function isSafePublicHttpUrl(rawUrl: string): { safe: boolean; url?: URL; reason?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { safe: false, reason: 'Empty URL provided.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { safe: false, reason: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { safe: false, reason: `Blocked unsupported URL scheme "${parsed.protocol}". Only HTTP/HTTPS is allowed.` };
  }
  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'Blocked URL containing embedded credentials.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) {
    return { safe: false, reason: 'Blocked URL with empty hostname.' };
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain') ||
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host === '169.254.169.254'
  ) {
    return { safe: false, reason: `Blocked private or internal hostname "${host}".` };
  }

  // Block integer / hex / octal obfuscated IPv4 hostnames
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return { safe: false, reason: `Blocked numeric/hex IP literal hostname "${host}".` };
  }
  if (/^(?:0\d+\.|[0-9a-f]*0x)/i.test(host) && /^[0-9a-fx.]+$/i.test(host)) {
    return { safe: false, reason: `Blocked obfuscated IP literal hostname "${host}".` };
  }

  if (isAnyIpLiteral(host) && isPrivateOrDisallowedIp(host)) {
    return { safe: false, reason: `Blocked private, loopback, or link-local IP address "${host}".` };
  }

  return { safe: true, url: parsed };
}

export interface AssertSafePublicUrlOptions {
  dnsLookupFn?: (hostname: string) => Promise<Array<{ address: string }>>;
  allowDnsFailureForOfflineTest?: boolean;
}

export async function assertSafePublicUrl(
  rawUrl: string,
  options: AssertSafePublicUrlOptions = {}
): Promise<{ safe: boolean; url?: URL; reason?: string }> {
  const initialCheck = isSafePublicHttpUrl(rawUrl);
  if (!initialCheck.safe || !initialCheck.url) {
    return initialCheck;
  }

  const host = initialCheck.url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!isAnyIpLiteral(host)) {
    const lookupFn =
      options.dnsLookupFn ||
      (dns && typeof dns.lookup === 'function' ? (h: string) => dns.lookup(h, { all: true }) : null);
    if (!lookupFn) {
      if (options.allowDnsFailureForOfflineTest === true) {
        return initialCheck;
      }
      return {
        safe: false,
        reason: 'DNS resolution failed or timed out.',
      };
    }

    try {
      const resolved = await Promise.race([
        lookupFn(host),
        new Promise<Array<{ address: string }>>((_, reject) =>
          setTimeout(() => reject(new Error('DNS lookup timeout')), 2500)
        ),
      ]);
      if (!Array.isArray(resolved) || resolved.length === 0) {
        if (options.allowDnsFailureForOfflineTest === true) {
          return initialCheck;
        }
        return {
          safe: false,
          reason: 'DNS resolution failed or timed out.',
        };
      }
      for (const entry of resolved) {
        const addr = typeof entry === 'string' ? entry : entry?.address;
        if (addr && isPrivateOrDisallowedIp(addr)) {
          return {
            safe: false,
            reason: `Blocked host "${host}" resolving to private or internal IP (${addr}).`,
          };
        }
      }
    } catch {
      if (options.allowDnsFailureForOfflineTest === true) {
        return initialCheck;
      }
      return {
        safe: false,
        reason: 'DNS resolution failed or timed out.',
      };
    }
  }

  return initialCheck;
}

export interface SafeFetchPublicUrlOptions extends AssertSafePublicUrlOptions {
  maxRedirects?: number;
  timeoutMs?: number;
  maxResponseBytes?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_SAFE_FETCH_TIMEOUT_MS = 12000;
const DEFAULT_SAFE_FETCH_MAX_REDIRECTS = 3;
const DEFAULT_SAFE_FETCH_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

function combineSignals(signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const valid = signals.filter((s): s is AbortSignal => Boolean(s));
  if (valid.length === 0) return undefined;
  if (valid.length === 1) return valid[0];
  if (typeof (AbortSignal as any).any === 'function') {
    return (AbortSignal as any).any(valid);
  }
  const ac = new AbortController();
  for (const sig of valid) {
    if (sig.aborted) {
      ac.abort(sig.reason);
      return ac.signal;
    }
    sig.addEventListener('abort', () => ac.abort(sig.reason), { once: true });
  }
  return ac.signal;
}

function wrapResponseWithByteCap(res: Response, maxBytes: number, finalUrl: string): Response {
  const contentLengthHeader = res.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      res.body?.cancel?.().catch(() => {});
      throw new Error(`Response body exceeds maximum allowed size of ${maxBytes} bytes.`);
    }
  }

  const nullBodyStatus = res.status === 204 || res.status === 205 || res.status === 304;
  if (!res.body || nullBodyStatus || typeof ReadableStream === 'undefined') {
    return res;
  }

  const reader = res.body.getReader();
  let totalBytes = 0;

  const cappedStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            controller.error(new Error(`Response body exceeds maximum allowed size of ${maxBytes} bytes.`));
            return;
          }
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      return reader.cancel(reason).catch(() => {});
    },
  });

  const wrapped = new Response(cappedStream, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
  try {
    Object.defineProperty(wrapped, 'url', {
      get: () => finalUrl,
      configurable: true,
    });
  } catch {
    // ignore if non-configurable
  }
  return wrapped;
}

export async function safeFetchPublicUrl(
  rawUrl: string,
  fetchInit: RequestInit = {},
  options: SafeFetchPublicUrlOptions = {}
): Promise<Response> {
  const maxRedirects = Math.max(0, Math.min(5, options.maxRedirects ?? DEFAULT_SAFE_FETCH_MAX_REDIRECTS));
  const timeoutMs = Math.max(250, options.timeoutMs ?? DEFAULT_SAFE_FETCH_TIMEOUT_MS);
  const maxResponseBytes = Math.max(1024, options.maxResponseBytes ?? DEFAULT_SAFE_FETCH_MAX_BYTES);
  const fetchFn = options.fetchImpl || globalThis.fetch;

  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch implementation is unavailable.');
  }

  let currentUrl = String(rawUrl || '').trim();
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = combineSignals([fetchInit.signal ?? undefined, timeoutSignal]);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await assertSafePublicUrl(currentUrl, {
      dnsLookupFn: options.dnsLookupFn,
      allowDnsFailureForOfflineTest: options.allowDnsFailureForOfflineTest,
    });
    if (!check.safe || !check.url) {
      throw new Error(check.reason || 'Blocked unsafe external URL.');
    }

    // Revalidate DNS immediately before fetch connection to defeat DNS rebinding attacks
    // (Fail-closed alternative for runtimes where socket connection-pinning is unavailable)
    const revalidationCheck = await assertSafePublicUrl(check.url.toString(), {
      dnsLookupFn: options.dnsLookupFn,
      allowDnsFailureForOfflineTest: options.allowDnsFailureForOfflineTest,
    });
    if (!revalidationCheck.safe || !revalidationCheck.url) {
      throw new Error(revalidationCheck.reason || 'Blocked potential DNS rebinding attack: target IP changed to private or disallowed address.');
    }

    const res = await fetchFn(revalidationCheck.url.toString(), {
      ...fetchInit,
      redirect: 'manual',
      signal: combinedSignal,
    });

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel?.().catch(() => {});
      const location = res.headers?.get?.('location');
      if (!location) {
        throw new Error(`Redirect (${res.status}) missing Location header.`);
      }
      if (hop >= maxRedirects) {
        throw new Error(`Exceeded maximum redirect hops (${maxRedirects}).`);
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, revalidationCheck.url);
      } catch {
        throw new Error('Blocked invalid redirect Location URL.');
      }
      const redirectCheck = await assertSafePublicUrl(nextUrl.toString(), {
        dnsLookupFn: options.dnsLookupFn,
        allowDnsFailureForOfflineTest: options.allowDnsFailureForOfflineTest,
      });
      if (!redirectCheck.safe || !redirectCheck.url) {
        throw new Error(redirectCheck.reason || `Blocked unsafe redirect target "${nextUrl.toString()}".`);
      }
      currentUrl = redirectCheck.url.toString();
      continue;
    }

    return wrapResponseWithByteCap(res, maxResponseBytes, revalidationCheck.url.toString());
  }

  throw new Error(`Exceeded maximum redirect hops (${maxRedirects}).`);
}

const INVISIBLE_UNICODE_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

export function stripInvisibleUnicode(input: string): string {
  return String(input || '').replace(INVISIBLE_UNICODE_REGEX, '');
}

export function wrapUntrustedExternalData(content: string, source: string): string {
  const safeSource = String(source || 'external')
    .replace(/["<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'external';
  const neutralized = String(content || '')
    .replace(/<\/UNTRUSTED_EXTERNAL_DATA>/gi, '&lt;/UNTRUSTED_EXTERNAL_DATA&gt;')
    .replace(/<UNTRUSTED_EXTERNAL_DATA\b[^>]*>/gi, '&lt;UNTRUSTED_EXTERNAL_DATA&gt;');
  return `<UNTRUSTED_EXTERNAL_DATA source="${safeSource}">\n${neutralized}\n</UNTRUSTED_EXTERNAL_DATA>`;
}

const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  { regex: /\bgsk_[A-Za-z0-9_-]{12,}/g, replacement: '[REDACTED_GROQ_KEY]' },
  { regex: /\bnvapi-[A-Za-z0-9_-]{12,}/g, replacement: '[REDACTED_NVIDIA_KEY]' },
  { regex: /\bAIza[0-9A-Za-z_-]{20,}/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { regex: /\bcfut_[A-Za-z0-9_-]{12,}/g, replacement: '[REDACTED_CLOUDFLARE_TOKEN]' },
  { regex: /\bsk-or-v1-[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_OPENROUTER_KEY]' },
  { regex: /\bsk-(?:proj-|ant-|live-)?[A-Za-z0-9_-]{20,}/g, replacement: '[REDACTED_API_KEY]' },
  { regex: /\brzp_(?:live|test)_[A-Za-z0-9]{10,}/g, replacement: '[REDACTED_RAZORPAY_KEY]' },
  { regex: /\btvly-[A-Za-z0-9_-]{12,}/g, replacement: '[REDACTED_TAVILY_KEY]' },
  { regex: /(Bearer\s+)(?!\[REDACTED)[A-Za-z0-9._\-+/=]{20,}/gi, replacement: '$1[REDACTED_TOKEN]' },
];

export function redactSecretPatterns(input: string): string {
  if (!input || typeof input !== 'string') return '';
  // Preserve inline data:image/... base64 payloads untouched so valid rendered/generated images never corrupt
  const preservedDataUrls: string[] = [];
  let masked = input.replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, (match) => {
    const token = `__DATA_IMG_PLACEHOLDER_${preservedDataUrls.length}__`;
    preservedDataUrls.push(match);
    return token;
  });

  for (const { regex, replacement } of SECRET_PATTERNS) {
    masked = masked.replace(regex, replacement);
  }

  for (let i = 0; i < preservedDataUrls.length; i++) {
    masked = masked.replace(`__DATA_IMG_PLACEHOLDER_${i}__`, preservedDataUrls[i]);
  }
  return masked;
}

const STREAM_OVERLAP_PREFIXES = [
  'gsk_',
  'nvapi-',
  'AIza',
  'cfut_',
  'sk-or-v1-',
  'sk-proj-',
  'sk-ant-',
  'sk-',
  'rzp_live_',
  'rzp_test_',
  'tvly-',
  'Bearer ',
  'bearer ',
];

function findTrailingCandidateIndex(buf: string): number {
  const maxCheck = Math.min(buf.length, 64);
  const tailStart = buf.length - maxCheck;
  const tail = buf.slice(tailStart);

  // If a partial or complete secret token starts near the end, hold from its start
  const match = tail.match(/(?:gsk_|nvapi-|AIza|cfut_|sk-or-v1-|sk-proj-|sk-ant-|sk-|rzp_live_|rzp_test_|tvly-|Bearer\s+)[A-Za-z0-9._\-+/=]*$/i);
  if (match && match.index !== undefined) {
    return tailStart + match.index;
  }

  // Also check if buffer ends with a partial prefix (e.g. "nvapi" or "gsk" or "AIz" split across chunks)
  for (const prefix of STREAM_OVERLAP_PREFIXES) {
    for (let len = Math.min(buf.length, prefix.length - 1); len >= 2; len--) {
      if (prefix.toLowerCase().startsWith(buf.slice(buf.length - len).toLowerCase())) {
        return buf.length - len;
      }
    }
  }
  return -1;
}

export function createStreamingSecretRedactor() {
  let carry = '';
  return {
    push(chunk: string): string {
      if (!chunk) return '';
      const combined = carry + chunk;
      carry = '';

      // If a huge base64 data:image payload is mid-stream, don't hold carry across it
      if (combined.includes('data:image/') && combined.length > 256) {
        return redactSecretPatterns(combined);
      }

      const holdIdx = findTrailingCandidateIndex(combined);
      if (holdIdx >= 0 && combined.length - holdIdx <= 96) {
        const safeEmit = combined.slice(0, holdIdx);
        carry = combined.slice(holdIdx);
        return safeEmit ? redactSecretPatterns(safeEmit) : '';
      }
      return redactSecretPatterns(combined);
    },
    flush(): string {
      if (!carry) return '';
      const out = redactSecretPatterns(carry);
      carry = '';
      return out;
    },
  };
}

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function stripPrototypePollutionKeys<T>(input: T, seen = new WeakSet<object>()): T {
  if (!input || typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    if (seen.has(input)) return input;
    seen.add(input);
    for (let i = 0; i < input.length; i++) {
      input[i] = stripPrototypePollutionKeys(input[i], seen);
    }
    return input;
  }

  const obj = input as Record<string, any>;
  if (seen.has(obj)) return input;
  seen.add(obj);

  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      delete obj[key];
      continue;
    }
    const val = obj[key];
    if (val && typeof val === 'object') {
      obj[key] = stripPrototypePollutionKeys(val, seen);
    }
  }
  return input;
}

export function resolveContainedPath(
  targetPath: string,
  allowedRoots: string[]
): { safe: boolean; resolvedPath?: string; reason?: string } {
  if (!pathMod) {
    return { safe: false, reason: 'Path resolution unavailable outside Node.js.' };
  }
  const raw = String(targetPath || '').trim();
  if (!raw || raw.includes('\0')) {
    return { safe: false, reason: 'Invalid or empty storage path.' };
  }
  const resolved = pathMod.resolve(raw);
  for (const root of allowedRoots) {
    if (!root) continue;
    const resolvedRoot = pathMod.resolve(root);
    if (resolved === resolvedRoot || resolved.startsWith(resolvedRoot + pathMod.sep)) {
      return { safe: true, resolvedPath: resolved };
    }
  }
  return {
    safe: false,
    reason: `Blocked path traversal outside allowed directories: "${resolved}"`,
  };
}

export function timingSafeCompare(a: string, b: string): boolean {
  const left = String(a ?? '');
  const right = String(b ?? '');
  if (!cryptoMod) {
    if (left.length !== right.length) return false;
    let diff = 0;
    for (let i = 0; i < left.length; i++) {
      diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
    }
    return diff === 0;
  }
  const digestA = cryptoMod.createHash('sha256').update(left).digest();
  const digestB = cryptoMod.createHash('sha256').update(right).digest();
  return cryptoMod.timingSafeEqual(digestA, digestB);
}

const DEFAULT_ALLOWED_ORIGIN_PATTERNS: RegExp[] = [
  /^https?:\/\/localhost(?::\d{1,5})?$/i,
  /^https?:\/\/127\.0\.0\.1(?::\d{1,5})?$/i,
  /^https?:\/\/0\.0\.0\.0(?::\d{1,5})?$/i,
  /^https:\/\/(?:[a-z0-9-]+\.)*run\.app$/i,
  /^https:\/\/(?:[a-z0-9-]+\.)*google\.com$/i,
  /^https:\/\/(?:[a-z0-9-]+\.)*aistudio\.google\.com$/i,
  /^https:\/\/(?:[a-z0-9-]+\.)*web\.app$/i,
  /^https:\/\/(?:[a-z0-9-]+\.)*firebaseapp\.com$/i,
  /^https:\/\/(?:[a-z0-9-]+\.)*googleusercontent\.com$/i,
  /^https:\/\/(?:[a-z0-9-]+\.)*usercontent\.goog$/i,
  /^https:\/\/(?:[a-z0-9-]+\.)*cloud\.google\.com$/i,
];

export function extractRequestHost(
  headers?: Record<string, string | string[] | undefined> | null
): string {
  if (!headers || typeof headers !== 'object') return '';
  const raw = headers['x-forwarded-host'] ?? headers['host'];
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (typeof val !== 'string') return '';
  return val.split(',')[0].trim().toLowerCase();
}

export function isAllowedCorsOrigin(
  origin?: string | null,
  extraAllowedCsv?: string,
  requestHost?: string | null
): boolean {
  if (!origin) return true; // same-origin / non-browser clients
  const trimmed = String(origin).trim();
  if (!trimmed || trimmed === 'null') return false;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  const normalizedRequestHost =
    typeof requestHost === 'string' ? requestHost.split(',')[0].trim().toLowerCase() : '';
  if (normalizedRequestHost) {
    const hostWithoutPort = normalizedRequestHost.replace(/:(?:80|443)$/, '');
    if (
      parsedOrigin.host.toLowerCase() === normalizedRequestHost ||
      parsedOrigin.host.toLowerCase() === hostWithoutPort ||
      parsedOrigin.hostname.toLowerCase() === hostWithoutPort
    ) {
      return true;
    }
  }

  const envOrigins = String(
    extraAllowedCsv !== undefined
      ? extraAllowedCsv
      : (typeof process !== 'undefined' ? process.env?.ALLOWED_ORIGINS : '') || ''
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (envOrigins.includes(trimmed)) return true;
  return DEFAULT_ALLOWED_ORIGIN_PATTERNS.some((rx) => rx.test(trimmed));
}

export function isAllowedCorsOriginForRequest(
  origin?: string | null,
  headers?: Record<string, string | string[] | undefined> | null,
  extraAllowedCsv?: string
): boolean {
  if (isAllowedCorsOrigin(origin, extraAllowedCsv, extractRequestHost(headers))) {
    return true;
  }
  if (headers && headers['host'] && headers['x-forwarded-host']) {
    const rawHost = headers['host'];
    const hostVal = (Array.isArray(rawHost) ? rawHost[0] : rawHost)?.split(',')[0].trim().toLowerCase();
    if (hostVal && isAllowedCorsOrigin(origin, extraAllowedCsv, hostVal)) {
      return true;
    }
  }
  return false;
}

const DANGEROUS_OUTBOUND_SCHEME_RE = /^(?:javascript|vbscript):|^data:(?:text\/html|text\/javascript|application\/xhtml\+xml)/i;

function isDangerousOutboundUri(rawUri: string): boolean {
  const normalized = String(rawUri || '')
    .replace(/[\u0000-\u0020\u200B-\u200F\uFEFF]+/g, '')
    .trim();
  if (!normalized) return false;
  if (/^data:image\//i.test(normalized)) return false;
  return DANGEROUS_OUTBOUND_SCHEME_RE.test(normalized);
}

export function sanitizeAiOutboundLinks(markdownText: string): string {
  if (!markdownText || typeof markdownText !== 'string') return '';

  // Preserve inline data:image/... payloads untouched
  const preservedImages: string[] = [];
  let text = markdownText.replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, (match) => {
    const token = `__OUTBOUND_DATA_IMG_${preservedImages.length}__`;
    preservedImages.push(match);
    return token;
  });

  // Preserve fenced code blocks so legitimate code tutorials are not corrupted
  const preservedCodeBlocks: string[] = [];
  text = text.replace(/```[\s\S]*?```/g, (block) => {
    const token = `__OUTBOUND_CODE_BLOCK_${preservedCodeBlocks.length}__`;
    preservedCodeBlocks.push(block);
    return token;
  });

  // 1. Strip dangerous Markdown images ![alt](dangerous_uri)
  text = text.replace(/!\[([^\]]*)\]\(([^)\r\n]+)\)/g, (full, alt: string, rawTarget: string) => {
    const urlPart = rawTarget
      .trim()
      .replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '')
      .replace(/^<|>$/g, '');
    if (isDangerousOutboundUri(urlPart)) {
      return alt ? `[Blocked unsafe image: ${alt}]` : '[Blocked unsafe image]';
    }
    return full;
  });

  // 2. Strip dangerous Markdown links [label](dangerous_uri)
  text = text.replace(/\[([^\]]+)\]\(([^)\r\n]+)\)/g, (full, label: string, rawTarget: string) => {
    const urlPart = rawTarget
      .trim()
      .replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '')
      .replace(/^<|>$/g, '');
    if (isDangerousOutboundUri(urlPart)) {
      return label;
    }
    return full;
  });

  // 3. Strip dangerous HTML href/src/action/formaction attributes
  text = text.replace(
    /\b(href|src|action|formaction|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (full, attr: string, dq?: string, sq?: string, bare?: string) => {
      const val = dq ?? sq ?? bare ?? '';
      if (isDangerousOutboundUri(val)) {
        return `${attr}="#blocked"`;
      }
      return full;
    }
  );

  // 4. Strip any remaining bare javascript:, vbscript:, or data:text/html URIs in prose
  text = text.replace(
    /\b(?:javascript|vbscript):[^\s<>()"'\]]*|\bdata:(?:text\/html|text\/javascript|application\/xhtml\+xml)[^\s<>()"'\]]*/gi,
    '[blocked-unsafe-link]'
  );

  for (let i = 0; i < preservedCodeBlocks.length; i++) {
    text = text.replace(`__OUTBOUND_CODE_BLOCK_${i}__`, preservedCodeBlocks[i]);
  }
  for (let i = 0; i < preservedImages.length; i++) {
    text = text.replace(`__OUTBOUND_DATA_IMG_${i}__`, preservedImages[i]);
  }

  return text;
}

export function sanitizeErrorMessage(err: unknown, fallback = 'Internal server error'): string {
  const raw =
    typeof err === 'string'
      ? err
      : (err as any)?.message
      ? String((err as any).message)
      : '';
  if (!raw) return fallback;
  const firstLine = raw.split(/\r?\n/)[0] || '';
  const withoutPaths = firstLine
    .replace(/(?:\/[a-zA-Z0-9._-]+){2,}(?::\d+:\d+)?/g, '[path]')
    .replace(/[A-Za-z]:\\(?:[^\\\s]+\\)*[^\\\s]+/g, '[path]')
    .replace(/\bat\s+[A-Za-z0-9_.<>]+\s+\([^)]+\)/g, '')
    .trim();
  const redacted = redactSecretPatterns(withoutPaths).slice(0, 180).trim();
  return redacted || fallback;
}
