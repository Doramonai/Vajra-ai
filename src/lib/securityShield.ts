/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared 10-Layer Web & LLM Security Shield
 * Safe to import in both Node.js backend modules and browser-bundled modules.
 */

const getNodeBuiltin = <T = unknown>(id: string): T | null => {
  if (typeof window !== 'undefined') return null;
  try {
    const proc = typeof process !== 'undefined'
      ? (process as unknown as { getBuiltinModule?: (mod: string) => T | undefined })
      : null;
    if (proc && typeof proc.getBuiltinModule === 'function') {
      return proc.getBuiltinModule(id) ?? null;
    }
  } catch {
    // ignore in non-Node runtimes
  }
  return null;
};

interface BuiltinDns {
  lookup?: (hostname: string, opts: { all: boolean }) => Promise<Array<{ address: string; family?: number }>>;
}
interface BuiltinNet {
  isIPv4?: (ip: string) => boolean;
  isIPv6?: (ip: string) => boolean;
  isIP?: (ip: string) => number;
}
interface BuiltinPath {
  sep: string;
  resolve: (...parts: string[]) => string;
}
interface BuiltinCrypto {
  createHash: (alg: string) => { update: (data: string) => { digest: () => Uint8Array } };
  timingSafeEqual: (a: Uint8Array, b: Uint8Array) => boolean;
}
interface BuiltinNodeResponse {
  headers?: Record<string, string | string[] | undefined>;
  statusCode?: number;
  statusMessage?: string;
  resume?: () => void;
  destroy?: () => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  pipe: (dest: BuiltinTransformStream) => void;
}
interface BuiltinNodeRequest {
  on: (event: string, listener: (err: unknown) => void) => void;
  write: (chunk: Buffer) => void;
  end: () => void;
  destroy: (err?: unknown) => void;
}
interface BuiltinHttpModule {
  request: (options: Record<string, unknown>, cb: (res: BuiltinNodeResponse) => void) => BuiltinNodeRequest;
}
interface BuiltinTransformStream {
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  destroy: (err?: unknown) => void;
}
interface BuiltinZlib {
  createGunzip: () => BuiltinTransformStream;
  createInflate: () => BuiltinTransformStream;
  createBrotliDecompress?: () => BuiltinTransformStream;
}

const dns = getNodeBuiltin<BuiltinDns>('node:dns/promises');
const net = getNodeBuiltin<BuiltinNet>('node:net');
const pathMod = getNodeBuiltin<BuiltinPath>('node:path');
const cryptoMod = getNodeBuiltin<BuiltinCrypto>('node:crypto');
const httpMod = getNodeBuiltin<BuiltinHttpModule>('node:http');
const httpsMod = getNodeBuiltin<BuiltinHttpModule>('node:https');
const zlibMod = getNodeBuiltin<BuiltinZlib>('node:zlib');
const DEFAULT_GLOBAL_FETCH: typeof fetch | null =
  typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function' ? globalThis.fetch : null;

function toAbortError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  const err = new Error(typeof reason === 'string' && reason ? reason : 'The operation was aborted.');
  try {
    err.name = 'AbortError';
  } catch {
    // ignore read-only error name
  }
  return err;
}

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

function parseIPv6Hextets(rawIp: string): number[] | null {
  const withoutZone = rawIp.split('%')[0].toLowerCase();
  if (!withoutZone || !withoutZone.includes(':')) return null;

  let working = withoutZone;
  // Convert trailing embedded IPv4 (e.g., ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1) into 2 hextets
  const lastColon = working.lastIndexOf(':');
  const tail = working.slice(lastColon + 1);
  if (tail.includes('.')) {
    if (!isIPv4Literal(tail)) return null;
    const octets = tail.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleColonParts = working.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (const tok of tokens) {
      if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
      out.push(parseInt(tok, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 2) {
    const left = parseSide(doubleColonParts[0]);
    const right = parseSide(doubleColonParts[1]);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...Array<number>(missing).fill(0), ...right];
  }

  const full = parseSide(working);
  if (!full || full.length !== 8) return null;
  return full;
}

export function isPrivateOrDisallowedIp(ipInput: string): boolean {
  let ip = String(ipInput || '').trim().toLowerCase();
  if (!ip) return true;
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  if (isIPv4Literal(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8 unspecified ("this network")
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
    if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
    if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 6to4 relay anycast
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
    if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
    if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast
    return false;
  }

  if (isIPv6Literal(ip)) {
    const hextets = parseIPv6Hextets(ip);
    if (!hextets) return true; // Fail closed on unparseable IPv6

    const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets;
    const allZeroPrefix96 = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0;

    // ::/128 unspecified & ::1/128 loopback & ::/96 deprecated IPv4-compatible
    if (allZeroPrefix96) {
      if (h6 === 0 && (h7 === 0 || h7 === 1)) return true;
      return true; // Block entire deprecated ::/96 IPv4-compatible space
    }

    // ::ffff:0:0/96 IPv4-mapped IPv6 -> validate embedded IPv4
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
      const mappedIpv4 = `${(h6 >> 8) & 0xff}.${h6 & 0xff}.${(h7 >> 8) & 0xff}.${h7 & 0xff}`;
      return isPrivateOrDisallowedIp(mappedIpv4);
    }

    // ::ffff:0:0:0/96 IPv4-translated (SIIT)
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
      return true;
    }

    // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64)
    if (h0 === 0x0064 && h1 === 0xff9b && ((h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) || h2 === 0x0001)) {
      return true;
    }

    // 100::/64 (Discard-only)
    if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) {
      return true;
    }

    // 2001::/32 (Teredo) and 2001:db8::/32 (Documentation) and 2002::/16 (6to4)
    if (h0 === 0x2001 && (h1 === 0x0000 || h1 === 0x0db8)) return true;
    if (h0 === 0x2002) return true;

    // fc00::/7 Unique Local Addresses (ULA)
    if ((h0 & 0xfe00) === 0xfc00) return true;

    // fe80::/10 Link-local
    if ((h0 & 0xffc0) === 0xfe80) return true;

    // fec0::/10 Deprecated site-local
    if ((h0 & 0xffc0) === 0xfec0) return true;

    // ff00::/8 Multicast
    if ((h0 & 0xff00) === 0xff00) return true;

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
    (!host.includes('.') && !isAnyIpLiteral(host)) ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.svc') ||
    host.endsWith('.cluster.local') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.intranet') ||
    host.endsWith('.corp') ||
    host.endsWith('.lan') ||
    host.endsWith('.home') ||
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host === 'instance-data' ||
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
  dnsLookupFn?: (hostname: string) => Promise<Array<{ address: string; family?: number }>>;
  allowDnsFailureForOfflineTest?: boolean;
}

export interface AssertSafePublicUrlResult {
  safe: boolean;
  url?: URL;
  reason?: string;
  resolvedAddress?: string;
  resolvedFamily?: 4 | 6;
  allResolvedAddresses?: Array<{ address: string; family: 4 | 6 }>;
}

export async function assertSafePublicUrl(
  rawUrl: string,
  options: AssertSafePublicUrlOptions = {}
): Promise<AssertSafePublicUrlResult> {
  const initialCheck = isSafePublicHttpUrl(rawUrl);
  if (!initialCheck.safe || !initialCheck.url) {
    return initialCheck;
  }

  const host = initialCheck.url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isAnyIpLiteral(host)) {
    const family: 4 | 6 = isIPv4Literal(host) ? 4 : 6;
    return {
      ...initialCheck,
      resolvedAddress: host,
      resolvedFamily: family,
      allResolvedAddresses: [{ address: host, family }],
    };
  }

  const dnsLookup = dns?.lookup;
  const lookupFn =
    options.dnsLookupFn ||
    (typeof dnsLookup === 'function' ? (h: string) => dnsLookup(h, { all: true }) : null);
  if (!lookupFn) {
    if (options.allowDnsFailureForOfflineTest === true) {
      return initialCheck;
    }
    return {
      safe: false,
      reason: 'DNS resolution failed or timed out.',
    };
  }

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  try {
    const resolved = await Promise.race([
      lookupFn(host),
      new Promise<Array<{ address: string; family?: number }>>((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error('DNS lookup timeout')), 2500);
      }),
    ]);
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
    if (!Array.isArray(resolved) || resolved.length === 0) {
      if (options.allowDnsFailureForOfflineTest === true) {
        return initialCheck;
      }
      return {
        safe: false,
        reason: 'DNS resolution failed or timed out.',
      };
    }

    const approved: Array<{ address: string; family: 4 | 6 }> = [];
    for (const entry of resolved) {
      const addr = typeof entry === 'string' ? entry : entry?.address;
      if (!addr || typeof addr !== 'string') {
        return {
          safe: false,
          reason: `Blocked host "${host}" returning invalid DNS record.`,
        };
      }
      if (isPrivateOrDisallowedIp(addr)) {
        return {
          safe: false,
          reason: `Blocked host "${host}" resolving to private or internal IP (${addr}).`,
        };
      }
      const fam: 4 | 6 =
        entry && (entry as { family?: number }).family === 6
          ? 6
          : isIPv4Literal(addr)
          ? 4
          : 6;
      approved.push({ address: addr, family: fam });
    }

    if (approved.length === 0) {
      return {
        safe: false,
        reason: 'DNS resolution returned no usable addresses.',
      };
    }

    // Prefer IPv4 when both IPv4 and IPv6 public records are present, preserving first-choice order
    const preferred = approved.find((a) => a.family === 4) || approved[0];
    return {
      ...initialCheck,
      resolvedAddress: preferred.address,
      resolvedFamily: preferred.family,
      allResolvedAddresses: approved,
    };
  } catch {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
    if (options.allowDnsFailureForOfflineTest === true) {
      return initialCheck;
    }
    return {
      safe: false,
      reason: 'DNS resolution failed or timed out.',
    };
  }
}

type PinnedLookupCallback = (
  err: Error | null,
  address?: string | Array<{ address: string; family: 4 | 6 }>,
  family?: 4 | 6
) => void;

export function createPinnedLookup(pinnedAddress: string, pinnedFamily: 4 | 6) {
  return (
    _hostname: string,
    opts: { all?: boolean } | PinnedLookupCallback,
    cb?: PinnedLookupCallback
  ) => {
    const callback = typeof opts === 'function' ? opts : cb;
    const lookupOpts = typeof opts === 'object' && opts !== null ? opts : {};
    if (typeof callback !== 'function') return;

    if (!pinnedAddress || isPrivateOrDisallowedIp(pinnedAddress)) {
      callback(new Error(`Blocked unsafe pinned destination IP (${pinnedAddress}).`));
      return;
    }
    if (lookupOpts.all) {
      callback(null, [{ address: pinnedAddress, family: pinnedFamily }]);
      return;
    }
    callback(null, pinnedAddress, pinnedFamily);
  };
}

export interface SafeFetchPublicUrlOptions extends AssertSafePublicUrlOptions {
  maxRedirects?: number;
  timeoutMs?: number;
  maxResponseBytes?: number;
  fetchImpl?: typeof fetch;
  httpRequestImpl?: BuiltinHttpModule['request'];
  httpsRequestImpl?: BuiltinHttpModule['request'];
}

const DEFAULT_SAFE_FETCH_TIMEOUT_MS = 12000;
const DEFAULT_SAFE_FETCH_MAX_REDIRECTS = 3;
const DEFAULT_SAFE_FETCH_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

function combineSignals(signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const valid = signals.filter((s): s is AbortSignal => Boolean(s));
  if (valid.length === 0) return undefined;
  if (valid.length === 1) return valid[0];
  const abortSignalCtor = AbortSignal as typeof AbortSignal & {
    any?: (sigs: AbortSignal[]) => AbortSignal;
  };
  if (typeof abortSignalCtor.any === 'function') {
    return abortSignalCtor.any(valid);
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
    if (!res.url && finalUrl) {
      try {
        Object.defineProperty(res, 'url', {
          get: () => finalUrl,
          configurable: true,
        });
      } catch {
        // ignore if non-configurable
      }
    }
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

async function normalizeRequestBody(body: BodyInit | null | undefined): Promise<Buffer | undefined> {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return Buffer.from(body.toString(), 'utf8');
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return Buffer.from(await body.arrayBuffer());
  }
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
    const chunks: Uint8Array[] = [];
    const reader = body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c)));
  }
  return Buffer.from(String(body), 'utf8');
}

async function executePinnedNodeRequest(
  targetUrl: URL,
  pinnedAddress: string,
  pinnedFamily: 4 | 6,
  fetchInit: RequestInit,
  signal?: AbortSignal,
  options: SafeFetchPublicUrlOptions = {}
): Promise<Response> {
  if (!pinnedAddress || isPrivateOrDisallowedIp(pinnedAddress)) {
    throw new Error(`Blocked unsafe destination IP (${pinnedAddress || 'unknown'}).`);
  }

  const isHttps = targetUrl.protocol === 'https:';
  const requestFn = isHttps
    ? options.httpsRequestImpl || httpsMod?.request
    : options.httpRequestImpl || httpMod?.request;
  if (typeof requestFn !== 'function') {
    throw new Error('Node HTTP/HTTPS transport unavailable.');
  }

  const headersMap = new Map<string, string>();
  if (fetchInit.headers) {
    const hdrs = new Headers(fetchInit.headers);
    hdrs.forEach((value, key) => {
      if (key.toLowerCase() !== 'host') {
        headersMap.set(key, value);
      }
    });
  }
  // Explicitly preserve validated Host header & SNI hostname while pinning TCP socket to validated IP
  headersMap.set('host', targetUrl.host);
  if (!Array.from(headersMap.keys()).some((k) => k.toLowerCase() === 'accept-encoding') && zlibMod) {
    headersMap.set('accept-encoding', 'gzip, deflate, br');
  }

  const bodyBuf = await normalizeRequestBody(fetchInit.body ?? null);
  if (bodyBuf && !Array.from(headersMap.keys()).some((k) => k.toLowerCase() === 'content-length')) {
    headersMap.set('content-length', String(bodyBuf.byteLength));
  }
  const headersObj: Record<string, string> = Object.fromEntries(headersMap);

  const pinnedLookup = createPinnedLookup(pinnedAddress, pinnedFamily);

  return await new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) {
      reject(toAbortError(signal.reason));
      return;
    }

    const reqOptions: Record<string, unknown> = {
      protocol: targetUrl.protocol,
      hostname: targetUrl.hostname,
      port: targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method: (fetchInit.method || 'GET').toUpperCase(),
      headers: headersObj,
      agent: false, // Never reuse pooled sockets that could hold stale DNS bindings
      lookup: pinnedLookup,
      autoSelectFamily: false,
      ...(isHttps && !isAnyIpLiteral(targetUrl.hostname) ? { servername: targetUrl.hostname } : {}),
    };

    const req = requestFn(reqOptions, (nodeRes: BuiltinNodeResponse) => {
      const cleanupAbort = () => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      const resHeaders = new Headers();
      for (const [k, v] of Object.entries(nodeRes.headers || {})) {
        if (Array.isArray(v)) {
          for (const item of v) {
            if (item !== undefined) resHeaders.append(k, String(item));
          }
        } else if (v !== undefined) {
          resHeaders.set(k, String(v));
        }
      }

      let sourceStream: { on: (event: string, listener: (...args: unknown[]) => void) => void; destroy?: () => void } = nodeRes;
      const contentEncoding = String(nodeRes.headers?.['content-encoding'] || '').toLowerCase().trim();
      if (zlibMod && contentEncoding && nodeRes.statusCode !== 204 && nodeRes.statusCode !== 304) {
        let decompressor: BuiltinTransformStream | null = null;
        if (contentEncoding === 'gzip' || contentEncoding === 'x-gzip') {
          decompressor = zlibMod.createGunzip();
        } else if (contentEncoding === 'deflate') {
          decompressor = zlibMod.createInflate();
        } else if (contentEncoding === 'br' && typeof zlibMod.createBrotliDecompress === 'function') {
          decompressor = zlibMod.createBrotliDecompress();
        }
        if (decompressor) {
          resHeaders.delete('content-encoding');
          resHeaders.delete('content-length');
          nodeRes.on('error', (err: unknown) => decompressor.destroy(err));
          nodeRes.pipe(decompressor);
          sourceStream = decompressor;
        }
      }

      const status = typeof nodeRes.statusCode === 'number' ? nodeRes.statusCode : 200;
      const nullBody = status === 204 || status === 205 || status === 304 || reqOptions.method === 'HEAD';
      if (nullBody) {
        nodeRes.resume?.();
        cleanupAbort();
        const headRes = new Response(null, {
          status,
          statusText: nodeRes.statusMessage || '',
          headers: resHeaders,
        });
        try {
          Object.defineProperty(headRes, 'url', { get: () => targetUrl.toString(), configurable: true });
        } catch {
          // ignore
        }
        resolve(headRes);
        return;
      }

      let streamClosed = false;
      const webStream = new ReadableStream<Uint8Array>({
        start(controller) {
          sourceStream.on('data', (rawChunk: unknown) => {
            if (streamClosed) return;
            const chunk = rawChunk as Buffer | Uint8Array;
            try {
              controller.enqueue(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
            } catch {
              streamClosed = true;
            }
          });
          sourceStream.on('end', () => {
            if (!streamClosed) {
              streamClosed = true;
              cleanupAbort();
              try {
                controller.close();
              } catch {
                // controller already closed/cancelled
              }
            }
          });
          sourceStream.on('error', (err: unknown) => {
            if (!streamClosed) {
              streamClosed = true;
              cleanupAbort();
              try {
                controller.error(err);
              } catch {
                // controller already closed/cancelled
              }
            }
          });
        },
        cancel() {
          streamClosed = true;
          cleanupAbort();
          try {
            sourceStream.destroy?.();
            nodeRes.destroy?.();
            req.destroy?.();
          } catch {
            // ignore
          }
        },
      });

      const webRes = new Response(webStream, {
        status,
        statusText: nodeRes.statusMessage || '',
        headers: resHeaders,
      });
      try {
        Object.defineProperty(webRes, 'url', { get: () => targetUrl.toString(), configurable: true });
      } catch {
        // ignore
      }
      resolve(webRes);
    });

    const onAbort = () => {
      req.destroy(toAbortError(signal?.reason));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('error', (err: unknown) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });

    if (bodyBuf && bodyBuf.byteLength > 0) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

export async function safeFetchPublicUrl(
  rawUrl: string,
  fetchInit: RequestInit = {},
  options: SafeFetchPublicUrlOptions = {}
): Promise<Response> {
  const maxRedirects = Math.max(0, Math.min(5, options.maxRedirects ?? DEFAULT_SAFE_FETCH_MAX_REDIRECTS));
  const timeoutMs = Math.max(250, options.timeoutMs ?? DEFAULT_SAFE_FETCH_TIMEOUT_MS);
  const maxResponseBytes = Math.max(1024, options.maxResponseBytes ?? DEFAULT_SAFE_FETCH_MAX_BYTES);
  const isCustomTestFetch =
    Boolean(DEFAULT_GLOBAL_FETCH) &&
    typeof globalThis.fetch === 'function' &&
    globalThis.fetch !== DEFAULT_GLOBAL_FETCH &&
    !options.httpRequestImpl &&
    !options.httpsRequestImpl;
  const useNodePinnedTransport = !options.fetchImpl && !isCustomTestFetch;
  const fetchFn = options.fetchImpl || (isCustomTestFetch ? globalThis.fetch : undefined);

  if (useNodePinnedTransport && (!httpMod || !httpsMod) && !options.httpRequestImpl && !options.httpsRequestImpl) {
    throw new Error('Pinned Node HTTP/HTTPS transport is unavailable; refusing unpinned fallback.');
  }
  if (!useNodePinnedTransport && typeof fetchFn !== 'function') {
    throw new Error('Fetch implementation is unavailable.');
  }

  let currentUrl = String(rawUrl || '').trim();
  let activeFetchInit: RequestInit = { ...fetchInit };
  let prevalidatedCheck: Awaited<ReturnType<typeof assertSafePublicUrl>> | null = null;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = combineSignals([fetchInit.signal ?? undefined, timeoutSignal]);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check =
      prevalidatedCheck ||
      (await assertSafePublicUrl(currentUrl, {
        dnsLookupFn: options.dnsLookupFn,
        allowDnsFailureForOfflineTest: options.allowDnsFailureForOfflineTest,
      }));
    prevalidatedCheck = null;
    if (!check.safe || !check.url) {
      throw new Error(check.reason || 'Blocked unsafe external URL.');
    }

    let res: Response;
    if (useNodePinnedTransport) {
      if (!check.resolvedAddress || !check.resolvedFamily) {
        throw new Error('DNS resolution failed: unable to pin validated destination IP.');
      }
      res = await executePinnedNodeRequest(
        check.url,
        check.resolvedAddress,
        check.resolvedFamily,
        activeFetchInit,
        combinedSignal,
        options
      );
    } else {
      // Custom fetchImpl path (e.g. unit test doubles): revalidate DNS immediately prior to invocation
      const revalidationCheck = await assertSafePublicUrl(check.url.toString(), {
        dnsLookupFn: options.dnsLookupFn,
        allowDnsFailureForOfflineTest: options.allowDnsFailureForOfflineTest,
      });
      if (!revalidationCheck.safe || !revalidationCheck.url) {
        throw new Error(
          revalidationCheck.reason ||
            'Blocked potential DNS rebinding attack: target IP changed to private or disallowed address.'
        );
      }
      if (typeof fetchFn !== 'function') {
        throw new Error('Fetch implementation is unavailable.');
      }
      res = await fetchFn(revalidationCheck.url.toString(), {
        ...activeFetchInit,
        redirect: 'manual',
        signal: combinedSignal,
      });
    }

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
        nextUrl = new URL(location, check.url);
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

      // RFC 9110: On 301, 302, 303 redirects, downgrade non-HEAD methods to GET and clear body
      const reqMethod = String(activeFetchInit.method || 'GET').toUpperCase();
      if ((res.status === 301 || res.status === 302 || res.status === 303) && reqMethod !== 'HEAD' && reqMethod !== 'GET') {
        activeFetchInit = {
          ...activeFetchInit,
          method: 'GET',
          body: undefined,
        };
      }

      // Cross-origin redirect header stripping: prevent sensitive credential leakage
      if (nextUrl.origin !== check.url.origin && activeFetchInit.headers) {
        const strippedHeadersMap = new Map<string, string>();
        const SENSITIVE_HEADERS = new Set([
          'authorization',
          'cookie',
          'cookie2',
          'x-gemini-api-key',
          'x-groq-api-key',
          'x-nvidia-api-key',
          'x-openrouter-api-key',
          'x-sarvam-api-key',
          'x-cloudflare-api-token',
          'x-cloudflare-account-id',
          'x-admin-key',
          'x-admin-secret',
          'x-internal-token',
          'x-confirmation-token',
          'api-subscription-key',
          'x-goog-api-key',
          'x-tavily-api-key',
          'proxy-authorization',
        ]);

        const hdrView = new Headers(activeFetchInit.headers);
        hdrView.forEach((value, key) => {
          if (!SENSITIVE_HEADERS.has(key.toLowerCase())) {
            strippedHeadersMap.set(key, value);
          }
        });
        activeFetchInit = {
          ...activeFetchInit,
          headers: Object.fromEntries(strippedHeadersMap),
        };
      }

      currentUrl = redirectCheck.url.toString();
      prevalidatedCheck = redirectCheck;
      continue;
    }

    return wrapResponseWithByteCap(res, maxResponseBytes, check.url.toString());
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
    .replace(/<\s*\/?\s*UNTRUSTED_EXTERNAL_DATA\b[^>]*>/gi, (match) =>
      match.replace(/</g, '&lt;').replace(/>/g, '&gt;')
    )
    .replace(/<\s*\/?\s*retrieved_data\b[^>]*>/gi, (match) =>
      match.replace(/</g, '&lt;').replace(/>/g, '&gt;')
    )
    .replace(/<\s*\/?\s*external_data\b[^>]*>/gi, (match) =>
      match.replace(/</g, '&lt;').replace(/>/g, '&gt;')
    )
    .replace(/<\s*\/?\s*system\b[^>]*>/gi, (match) =>
      match.replace(/</g, '&lt;').replace(/>/g, '&gt;')
    )
    .replace(/<\s*\/?\s*developer\b[^>]*>/gi, (match) =>
      match.replace(/</g, '&lt;').replace(/>/g, '&gt;')
    );
  return `<UNTRUSTED_EXTERNAL_DATA source="${safeSource}">\n${neutralized}\n</UNTRUSTED_EXTERNAL_DATA>`;
}

const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  { regex: /\bgsk_[A-Za-z0-9_-]{12,}/g, replacement: '[REDACTED_GROQ_KEY]' },
  { regex: /\bnvapi-[A-Za-z0-9_-]{12,}/g, replacement: '[REDACTED_NVIDIA_KEY]' },
  { regex: /\bAIza[0-9A-Za-z_-]{20,}/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { regex: /\bcfut_[A-Za-z0-9_-]{12,}/g, replacement: '[REDACTED_CLOUDFLARE_TOKEN]' },
  { regex: /\bsk-or-v1-[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_OPENROUTER_KEY]' },
  { regex: /\bsk_[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_SARVAM_KEY]' },
  { regex: /\bsk-(?:proj-|ant-|live-)?[A-Za-z0-9_-]{20,}/g, replacement: '[REDACTED_API_KEY]' },
  { regex: /\brzp_(?:live|test)_[A-Za-z0-9]{10,}/g, replacement: '[REDACTED_RAZORPAY_KEY]' },
  { regex: /\btvly-[A-Za-z0-9_-]{12,}/g, replacement: '[REDACTED_TAVILY_KEY]' },
  { regex: /\bexa_sk_[A-Za-z0-9_-]{12,}/g, replacement: '[REDACTED_EXA_KEY]' },
  { regex: /\bfc-[0-9a-fA-F]{16,}\b/g, replacement: '[REDACTED_FIRECRAWL_KEY]' },
  { regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, replacement: '[REDACTED_JWT]' },
  {
    regex: /\b(password|passwd|pwd|api_?key|secret_?key|access_?token|refresh_?token|client_?secret|private_?key|auth_?token)\b(\s*[:=]\s*["']?)(?!\[REDACTED)([A-Za-z0-9._\-+/@#$%^&*=!]{8,})(["']?)/gi,
    replacement: '$1$2[REDACTED_SECRET]$4',
  },
  { regex: /(Bearer\s+)(?!\[REDACTED)[A-Za-z0-9._\-+/=]{20,}/gi, replacement: '$1[REDACTED_TOKEN]' },
  { regex: /\b[A-Z]{5}\d{4}[A-Z]\b/g, replacement: '[REDACTED_PAN]' },
  { regex: /\b[2-9]\d{3}[\s-]\d{4}[\s-]\d{4}\b(?![ -]?\d)/g, replacement: '[REDACTED_AADHAAR]' },
  { regex: /(\b(?:aadhaar|aadhar|uidai)\b[^\d\n]{0,16})([2-9]\d{11})\b(?![ -]?\d)/gi, replacement: '$1[REDACTED_AADHAAR]' },
];

function isValidLuhnNumber(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (n < 0 || n > 9) return false;
    if (shouldDouble) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function redactSecretPatterns(input: string): string {
  if (!input || typeof input !== 'string') return '';
  // Preserve inline data:image/... base64 payloads untouched so valid rendered/generated images never corrupt
  const preservedDataUrls: string[] = [];
  let masked = input.replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, (match) => {
    const token = `__DATA_IMG_PLACEHOLDER_${preservedDataUrls.length}__`;
    preservedDataUrls.push(match);
    return token;
  });

  // Redact Luhn-validated payment card numbers (13-19 digits with optional spaces/dashes) first so 12-digit prefixes are not mistaken for Aadhaar
  masked = masked.replace(/\b\d[\d -]{11,22}\d\b/g, (candidate) => {
    const digits = candidate.replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 19 && isValidLuhnNumber(digits) ? '[REDACTED_CARD]' : candidate;
  });

  for (const { regex, replacement } of SECRET_PATTERNS) {
    masked = masked.replace(regex, replacement);
  }

  for (let i = 0; i < preservedDataUrls.length; i++) {
    masked = masked.replace(`__DATA_IMG_PLACEHOLDER_${i}__`, preservedDataUrls.at(i) ?? '');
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
  'sk_',
  'sk-',
  'rzp_live_',
  'rzp_test_',
  'tvly-',
  'exa_sk_',
  'fc-',
  'Bearer ',
  'bearer ',
  'eyJ',
  'password=',
  'password:',
  'secret=',
  'api_key=',
];

function findTrailingCandidateIndex(buf: string): number {
  const maxCheck = Math.min(buf.length, 96);
  const tailStart = buf.length - maxCheck;
  const tail = buf.slice(tailStart);

  // If a partial or complete secret token starts near the end, hold from its start
  const match = tail.match(
    /(?:gsk_|nvapi-|AIza|cfut_|sk-or-v1-|sk-proj-|sk-ant-|sk_|sk-|rzp_live_|rzp_test_|tvly-|Bearer\s+|eyJ|(?:password|passwd|api_?key|secret_?key|access_?token)\s*[:=]\s*)[A-Za-z0-9._\-+/=]*$/i
  );
  if (match && match.index !== undefined) {
    return tailStart + match.index;
  }

  // Hold trailing spaced numeric candidates that could be partial Aadhaar or payment card numbers
  const cardTail = tail.match(/\b\d[\d -]{8,22}$/);
  if (cardTail && cardTail.index !== undefined) {
    return tailStart + cardTail.index;
  }

  // Also check if buffer ends with a partial prefix split across chunks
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
      if (holdIdx >= 0 && combined.length - holdIdx <= 128) {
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
      input.splice(i, 1, stripPrototypePollutionKeys(input.at(i), seen));
    }
    return input;
  }

  const obj = input as Record<string, unknown>;
  if (seen.has(obj)) return input;
  seen.add(obj);

  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      Reflect.deleteProperty(obj, key);
      continue;
    }
    const val = Object.getOwnPropertyDescriptor(obj, key)?.value;
    if (val && typeof val === 'object') {
      Object.defineProperty(obj, key, {
        value: stripPrototypePollutionKeys(val, seen),
        writable: true,
        enumerable: true,
        configurable: true,
      });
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

const DEFAULT_ALLOWED_HOST_SUFFIXES = [
  '.run.app',
  '.google.com',
  '.aistudio.google.com',
  '.web.app',
  '.firebaseapp.com',
  '.googleusercontent.com',
  '.usercontent.goog',
  '.cloud.google.com',
] as const;

const DEFAULT_ALLOWED_EXACT_HOSTS = new Set([
  'run.app',
  'google.com',
  'aistudio.google.com',
  'web.app',
  'firebaseapp.com',
  'googleusercontent.com',
  'usercontent.goog',
  'cloud.google.com',
]);

function matchesDefaultAllowedOrigin(origin: string): boolean {
  if (origin === 'capacitor://localhost' || origin === 'ionic://localhost') {
    return true;
  }
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') {
        return true;
      }
    }
    if (parsed.protocol !== 'https:') return false;
    if (parsed.port) return false;
    if (DEFAULT_ALLOWED_EXACT_HOSTS.has(host)) return true;
    return DEFAULT_ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  } catch {
    return false;
  }
}

export function extractRequestHost(
  headers?: Record<string, string | string[] | undefined> | null,
  options?: { trustProxy?: boolean }
): string {
  if (!headers || typeof headers !== 'object') return '';
  const trustProxy =
    options?.trustProxy !== undefined
      ? options.trustProxy
      : typeof process !== 'undefined' && String(process.env?.TRUST_PROXY || '').trim().toLowerCase() === 'true';
  const raw = trustProxy ? (headers['x-forwarded-host'] ?? headers['host']) : headers['host'];
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (typeof val !== 'string') return '';
  return val.split(',')[0].trim().toLowerCase();
}

export function isAllowedCorsOrigin(
  origin?: string | null,
  extraAllowedCsv?: string,
  requestHost?: string | null,
  options?: { nodeEnv?: string; allowDefaultOrigins?: boolean }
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
  const isCapacitorLocalhost =
    (parsedOrigin.protocol === 'capacitor:' || parsedOrigin.protocol === 'ionic:') &&
    parsedOrigin.hostname.toLowerCase() === 'localhost' &&
    !parsedOrigin.port;
  const isCapacitorHttpLocalhost =
    (parsedOrigin.protocol === 'https:' || parsedOrigin.protocol === 'http:') &&
    parsedOrigin.hostname.toLowerCase() === 'localhost' &&
    !parsedOrigin.port;
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:' && !isCapacitorLocalhost) {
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

  const envOriginsRaw = String(
    extraAllowedCsv !== undefined
      ? extraAllowedCsv
      : (typeof process !== 'undefined' ? process.env?.ALLOWED_ORIGINS : '') || ''
  );
  const envOrigins = envOriginsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  // Capacitor/Ionic mobile APK WebView shells run locally on portless localhost origins;
  // allow those exact app-container origins even when ALLOWED_ORIGINS is set unless explicitly disabled.
  const allowMobileApkOrigins =
    typeof process === 'undefined' ||
    (String(process.env?.DISABLE_MOBILE_APK_CORS || '').trim().toLowerCase() !== 'true' &&
      String(process.env?.ALLOW_CAPACITOR_ORIGINS || '').trim().toLowerCase() !== 'false');
  if (allowMobileApkOrigins && (isCapacitorLocalhost || isCapacitorHttpLocalhost)) {
    return true;
  }

  // When ALLOWED_ORIGINS is explicitly configured, treat it as a strict allow-list (no wildcard fallback).
  if (envOrigins.length > 0) {
    return envOrigins.includes(trimmed) || envOrigins.includes(parsedOrigin.origin);
  }

  // Group A2: Outside development/test, drop wildcard defaults (*.run.app, *.web.app, *.firebaseapp.com,
  // *.google.com, *.googleusercontent.com, etc.) unless ALLOW_DEFAULT_ORIGINS=true is explicitly set.
  const effectiveNodeEnv = String(
    options?.nodeEnv !== undefined
      ? options.nodeEnv
      : typeof process !== 'undefined'
        ? process.env?.NODE_ENV || ''
        : ''
  )
    .trim()
    .toLowerCase();
  const isDevOrTestEnv = !effectiveNodeEnv || effectiveNodeEnv === 'development' || effectiveNodeEnv === 'test';
  const allowDefaultOrigins =
    options?.allowDefaultOrigins !== undefined
      ? options.allowDefaultOrigins
      : typeof process !== 'undefined' &&
        String(process.env?.ALLOW_DEFAULT_ORIGINS || '').trim().toLowerCase() === 'true';

  if (!isDevOrTestEnv && !allowDefaultOrigins) {
    return false;
  }

  return matchesDefaultAllowedOrigin(trimmed);
}

export function isAllowedCorsOriginForRequest(
  origin?: string | null,
  headers?: Record<string, string | string[] | undefined> | null,
  extraAllowedCsv?: string,
  options?: { trustProxy?: boolean; nodeEnv?: string; allowDefaultOrigins?: boolean }
): boolean {
  if (isAllowedCorsOrigin(origin, extraAllowedCsv, extractRequestHost(headers, options), options)) {
    return true;
  }
  if (headers && headers['host']) {
    const rawHost = headers['host'];
    const hostVal = (Array.isArray(rawHost) ? rawHost[0] : rawHost)?.split(',')[0].trim().toLowerCase();
    if (hostVal && isAllowedCorsOrigin(origin, extraAllowedCsv, hostVal, options)) {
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

function isPermittedImageUri(rawUri: string): boolean {
  const normalized = String(rawUri || '')
    .replace(/[\u0000-\u0020\u200B-\u200F\uFEFF]+/g, '')
    .trim();
  if (!normalized) return false;
  if (isDangerousOutboundUri(normalized)) return false;
  if (/^(?:data:image\/|blob:|\/(?!\/))/i.test(normalized)) return true;
  // Block external http(s) markdown/HTML images (data exfiltration vector via query strings/beacons)
  // unless explicitly allowlisted via PUBLIC_ASSET_ORIGINS.
  if (/^https?:\/\//i.test(normalized)) {
    const allowRaw =
      typeof process !== 'undefined' ? String(process.env?.PUBLIC_ASSET_ORIGINS || '').trim() : '';
    if (!allowRaw) return false;
    try {
      const parsed = new URL(normalized);
      const allowed = allowRaw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      return allowed.some((origin) => origin === parsed.origin.toLowerCase() || origin === parsed.hostname.toLowerCase());
    } catch {
      return false;
    }
  }
  return false;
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

  // 1. Strip dangerous or untrusted external Markdown images ![alt](uri) to prevent exfiltration beacons
  text = text.replace(/!\[([^\]]*)\]\(([^)\r\n]+)\)/g, (full, alt: string, rawTarget: string) => {
    const urlPart = rawTarget
      .trim()
      .replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '')
      .replace(/^<|>$/g, '');
    if (urlPart.startsWith('__OUTBOUND_DATA_IMG_') || isPermittedImageUri(urlPart)) {
      return full;
    }
    if (isDangerousOutboundUri(urlPart)) {
      return alt ? `[Blocked unsafe image: ${alt}]` : '[Blocked unsafe image]';
    }
    return alt ? `[Blocked untrusted external image: ${alt}]` : '[Blocked untrusted external image]';
  });

  // 2. Strip dangerous Markdown links [label](dangerous_uri) while keeping safe https:// hyperlinks intact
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

  // 3. Strip dangerous HTML href/src/action/formaction attributes & block untrusted <img src="https?://...">
  text = text.replace(
    /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi,
    (full, dq?: string, sq?: string, bare?: string) => {
      const val = dq ?? sq ?? bare ?? '';
      if (val.startsWith('__OUTBOUND_DATA_IMG_') || isPermittedImageUri(val)) {
        return full;
      }
      return '[Blocked untrusted external image]';
    }
  );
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
    text = text.replace(`__OUTBOUND_CODE_BLOCK_${i}__`, preservedCodeBlocks.at(i) ?? '');
  }
  for (let i = 0; i < preservedImages.length; i++) {
    text = text.replace(`__OUTBOUND_DATA_IMG_${i}__`, preservedImages.at(i) ?? '');
  }

  return text;
}

export function sanitizeErrorMessage(err: unknown, fallback = 'Internal server error'): string {
  const errMsg =
    err && typeof err === 'object' && 'message' in err
      ? (err as { message?: unknown }).message
      : undefined;
  const raw =
    typeof err === 'string'
      ? err
      : errMsg
      ? String(errMsg)
      : '';
  if (!raw) return fallback;
  const firstLine = raw.split(/\r?\n/)[0] || '';
  const withoutPaths = firstLine
    .replace(/\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+/g, '[path]')
    .replace(/[A-Za-z]:\\[^\s]+/g, '[path]')
    .replace(/\bat\s+[A-Za-z0-9_.<>]+\s+\([^)]+\)/g, '')
    .trim();
  const redacted = redactSecretPatterns(withoutPaths).slice(0, 180).trim();
  return redacted || fallback;
}
