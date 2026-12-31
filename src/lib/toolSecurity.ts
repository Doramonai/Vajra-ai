/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Least-Privilege Tool Governance, Strict Schema Validation & Confirmation Gate (OWASP LLM03)
 *
 * - Classifies every built-in chat tool and MCP tool into explicit risk tiers:
 *   `read_only` | `external_network` | `state_mutating` | `high_risk`
 * - Enforces `.strict()` Zod parameter validation, string/array caps, and prototype-key stripping.
 * - Issues & verifies single-use HMAC-SHA256 confirmation tokens for `state_mutating` / `high_risk` tools.
 */

import { z } from 'zod';
import { stripPrototypePollutionKeys } from './securityShield.ts';

const getNodeCrypto = (): typeof import('node:crypto') | null => {
  if (typeof window !== 'undefined') return null;
  try {
    const proc = (typeof process !== 'undefined' ? process : null) as
      | (NodeJS.Process & { getBuiltinModule?: (name: string) => typeof import('node:crypto') | undefined })
      | null;
    if (proc && typeof proc.getBuiltinModule === 'function') {
      return proc.getBuiltinModule('node:crypto') ?? null;
    }
  } catch {
    // ignore in browser runtime
  }
  return null;
};

export type ToolRiskTier = 'read_only' | 'external_network' | 'state_mutating' | 'high_risk';

export interface ToolValidationResult {
  valid: boolean;
  args: Record<string, unknown>;
  riskTier: ToolRiskTier;
  error?: string;
}

export interface ToolConfirmationTokenClaims {
  uid: string;
  toolName: string;
  serverId?: string;
  argsHash: string;
  nonce: string;
  exp: number;
}

const MAX_TOOL_ARGS_JSON_BYTES = 16 * 1024;
const DEFAULT_CONFIRMATION_TTL_MS = 10 * 60 * 1000;

let ephemeralFallbackSecret = '';
function getConfirmationSecret(): string | Buffer {
  const configured = typeof process !== 'undefined' ? (process.env?.TOOL_CONFIRMATION_SECRET || '').trim() : '';
  if (configured) return configured;
  if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'production') {
    throw new Error('TOOL_CONFIRMATION_SECRET is required in production for HMAC tool-confirmation tokens.');
  }
  if (!ephemeralFallbackSecret) {
    const nc = getNodeCrypto();
    ephemeralFallbackSecret = nc ? nc.randomBytes(32).toString('hex') : `${Date.now()}-${Math.random()}`;
  }
  return ephemeralFallbackSecret;
}

const usedConfirmationNonces = new Map<string, number>();
const MAX_USED_NONCES = 5000;

function pruneUsedNonces(now: number): void {
  if (usedConfirmationNonces.size < MAX_USED_NONCES) return;
  for (const [k, exp] of usedConfirmationNonces.entries()) {
    if (exp <= now) usedConfirmationNonces.delete(k);
  }
  while (usedConfirmationNonces.size >= MAX_USED_NONCES) {
    const oldest = usedConfirmationNonces.keys().next().value;
    if (!oldest) break;
    usedConfirmationNonces.delete(oldest);
  }
}

function sha256Hex(input: string): string {
  const nc = getNodeCrypto();
  if (nc) {
    return nc.createHash('sha256').update(input).digest('hex');
  }
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function stableArgsHash(args: Record<string, unknown> | undefined): string {
  const safe = args && typeof args === 'object' ? args : {};
  const sortKeys = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(sortKeys);
    if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(obj)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, sortKeys(v)])
      );
    }
    return val;
  };
  return sha256Hex(JSON.stringify(sortKeys(safe))).slice(0, 32);
}

export function requiresUserConfirmation(tier: ToolRiskTier): boolean {
  return tier === 'state_mutating' || tier === 'high_risk';
}

export function classifyChatToolRisk(toolName: string, args?: Record<string, unknown>): ToolRiskTier {
  switch (toolName) {
    case 'get_global_datetime':
    case 'get_datetime':
    case 'calculate_math':
    case 'get_device_status':
    case 'recall_session_memory':
      return 'read_only';
    case 'get_global_weather':
    case 'get_currency':
    case 'search_wikipedia':
    case 'get_market_prices':
    case 'web_search':
    case 'fetch_webpage':
    case 'summarize_youtube':
    case 'search_youtube':
      return 'external_network';
    case 'browse_device_files':
      return 'state_mutating';
    case 'phone_quick_action': {
      const action = typeof args?.action === 'string' ? args.action.trim().toLowerCase() : '';
      if (action === 'battery') return 'read_only';
      if (action === 'maps') return 'external_network';
      return 'state_mutating';
    }
    case 'set_device_alarm':
    case 'control_device_flashlight':
    case 'adjust_device_settings':
      return 'state_mutating';
    default:
      return 'high_risk';
  }
}

const HIGH_RISK_MCP_TOOL_RE =
  /(?:^|[_-])(delete|drop|destroy|purge|wipe|erase|exec|execute|shell|cmd|bash|eval|sudo|admin|transfer|pay|withdraw|charge|send_email|write_file|chmod|chown|kill|terminate|revoke)(?:$|[_-])/i;
const STATE_MUTATING_MCP_TOOL_RE =
  /(?:^|[_-])(create|update|upsert|set|post|put|patch|modify|edit|toggle|insert|upload|add|remove|invite|assign|schedule|dispatch|publish|trigger|run|call|write)(?:$|[_-])/i;
const EXTERNAL_NET_MCP_TOOL_RE =
  /(?:^|[_-])(fetch|search|browse|crawl|scrape|http|request|webhook|proxy|lookup|query_web|download)(?:$|[_-])/i;
const READ_ONLY_MCP_TOOL_RE =
  /(?:^|[_-])(get|list|read|ping|echo|health|status|info|describe|count|check|inspect|view|find|query|select)(?:$|[_-])/i;

export function classifyMcpToolRisk(toolName: string): ToolRiskTier {
  const name = String(toolName || '').trim();
  if (!name) return 'high_risk';
  if (HIGH_RISK_MCP_TOOL_RE.test(name)) return 'high_risk';
  if (STATE_MUTATING_MCP_TOOL_RE.test(name)) return 'state_mutating';
  if (EXTERNAL_NET_MCP_TOOL_RE.test(name)) return 'external_network';
  if (READ_ONLY_MCP_TOOL_RE.test(name)) return 'read_only';
  // Fail-safe least privilege for unrecognized external tool names
  return 'state_mutating';
}

export type ToolSideEffect =
  | 'none'
  | 'read_local'
  | 'network_read'
  | 'external_write'
  | 'device_state'
  | 'privileged_action';

export interface ToolPolicyDescriptor {
  toolName: string;
  riskTier: ToolRiskTier;
  sideEffect: ToolSideEffect;
  timeoutMs: number;
  requiresConfirmation: boolean;
  idempotent: boolean;
  maxRetries: number;
  permissionLevel: 'read_only' | 'data_modification' | 'sensitive' | 'admin';
  hasSchema: boolean;
}

export const TOOL_POLICY_MANIFEST: Readonly<Record<string, Omit<ToolPolicyDescriptor, 'toolName' | 'hasSchema'>>> = {
  get_global_datetime: {
    riskTier: 'read_only',
    sideEffect: 'none',
    timeoutMs: 5000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  get_datetime: {
    riskTier: 'read_only',
    sideEffect: 'none',
    timeoutMs: 5000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  calculate_math: {
    riskTier: 'read_only',
    sideEffect: 'none',
    timeoutMs: 3000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 0,
    permissionLevel: 'read_only',
  },
  get_device_status: {
    riskTier: 'read_only',
    sideEffect: 'read_local',
    timeoutMs: 5000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 0,
    permissionLevel: 'read_only',
  },
  recall_session_memory: {
    riskTier: 'read_only',
    sideEffect: 'read_local',
    timeoutMs: 5000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'data_modification',
  },
  get_global_weather: {
    riskTier: 'external_network',
    sideEffect: 'network_read',
    timeoutMs: 10000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  get_currency: {
    riskTier: 'external_network',
    sideEffect: 'network_read',
    timeoutMs: 8000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  search_wikipedia: {
    riskTier: 'external_network',
    sideEffect: 'network_read',
    timeoutMs: 8000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  get_market_prices: {
    riskTier: 'external_network',
    sideEffect: 'network_read',
    timeoutMs: 10000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  web_search: {
    riskTier: 'external_network',
    sideEffect: 'network_read',
    timeoutMs: 12000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  fetch_webpage: {
    riskTier: 'external_network',
    sideEffect: 'network_read',
    timeoutMs: 8000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  summarize_youtube: {
    riskTier: 'external_network',
    sideEffect: 'network_read',
    timeoutMs: 10000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  search_youtube: {
    riskTier: 'external_network',
    sideEffect: 'network_read',
    timeoutMs: 10000,
    requiresConfirmation: false,
    idempotent: true,
    maxRetries: 1,
    permissionLevel: 'read_only',
  },
  browse_device_files: {
    riskTier: 'state_mutating',
    sideEffect: 'read_local',
    timeoutMs: 5000,
    requiresConfirmation: true,
    idempotent: true,
    maxRetries: 0,
    permissionLevel: 'sensitive',
  },
  set_device_alarm: {
    riskTier: 'state_mutating',
    sideEffect: 'device_state',
    timeoutMs: 5000,
    requiresConfirmation: true,
    idempotent: false,
    maxRetries: 0,
    permissionLevel: 'sensitive',
  },
  control_device_flashlight: {
    riskTier: 'state_mutating',
    sideEffect: 'device_state',
    timeoutMs: 5000,
    requiresConfirmation: true,
    idempotent: true,
    maxRetries: 0,
    permissionLevel: 'sensitive',
  },
  adjust_device_settings: {
    riskTier: 'state_mutating',
    sideEffect: 'device_state',
    timeoutMs: 5000,
    requiresConfirmation: true,
    idempotent: true,
    maxRetries: 0,
    permissionLevel: 'sensitive',
  },
  phone_quick_action: {
    riskTier: 'state_mutating',
    sideEffect: 'external_write',
    timeoutMs: 5000,
    requiresConfirmation: true,
    idempotent: false,
    maxRetries: 0,
    permissionLevel: 'sensitive',
  },
  sensitive_system_action: {
    riskTier: 'high_risk',
    sideEffect: 'privileged_action',
    timeoutMs: 3000,
    requiresConfirmation: true,
    idempotent: false,
    maxRetries: 0,
    permissionLevel: 'sensitive',
  },
};

export function getToolPolicy(toolName: string, args?: Record<string, unknown>): ToolPolicyDescriptor {
  const name = String(toolName || '').trim();
  const base = Object.prototype.hasOwnProperty.call(TOOL_POLICY_MANIFEST, name)
    ? (Object.getOwnPropertyDescriptor(TOOL_POLICY_MANIFEST, name)?.value as Omit<ToolPolicyDescriptor, 'toolName' | 'hasSchema'> | undefined)
    : undefined;
  if (base) {
    // Respect dynamic action risk tier for phone_quick_action
    const dynamicRisk = name === 'phone_quick_action' ? classifyChatToolRisk(name, args) : base.riskTier;
    const reqConfirm = requiresUserConfirmation(dynamicRisk) || base.requiresConfirmation;
    return {
      toolName: name,
      ...base,
      riskTier: dynamicRisk,
      requiresConfirmation: name === 'phone_quick_action' ? requiresUserConfirmation(dynamicRisk) : reqConfirm,
      sideEffect:
        name === 'phone_quick_action' && dynamicRisk === 'read_only'
          ? 'read_local'
          : name === 'phone_quick_action' && dynamicRisk === 'external_network'
          ? 'network_read'
          : base.sideEffect,
      hasSchema: Boolean(
        Object.prototype.hasOwnProperty.call(CHAT_TOOL_SCHEMAS, name)
          ? Object.getOwnPropertyDescriptor(CHAT_TOOL_SCHEMAS, name)?.value
          : undefined
      ),
    };
  }
  // Fail-safe least-privilege policy for unknown/MCP tools
  const inferredRisk = classifyMcpToolRisk(name);
  const reqConfirm = requiresUserConfirmation(inferredRisk);
  return {
    toolName: name,
    riskTier: inferredRisk,
    sideEffect:
      inferredRisk === 'high_risk'
        ? 'privileged_action'
        : inferredRisk === 'state_mutating'
        ? 'external_write'
        : inferredRisk === 'external_network'
        ? 'network_read'
        : 'read_local',
    timeoutMs: 12000,
    requiresConfirmation: reqConfirm,
    idempotent: inferredRisk === 'read_only' || inferredRisk === 'external_network',
    maxRetries: inferredRisk === 'read_only' || inferredRisk === 'external_network' ? 1 : 0,
    permissionLevel:
      inferredRisk === 'high_risk'
        ? 'admin'
        : inferredRisk === 'state_mutating'
        ? 'sensitive'
        : 'read_only',
    hasSchema: false,
  };
}

const CHAT_TOOL_SCHEMAS: Record<string, z.ZodTypeAny> = {
  get_global_datetime: z
    .object({
      location: z.string().trim().max(160).optional(),
      timezone: z.string().trim().max(100).optional(),
    })
    .strict(),
  get_datetime: z
    .object({
      location: z.string().trim().max(160).optional(),
      timezone: z.string().trim().max(100).optional(),
    })
    .strict(),
  get_global_weather: z
    .object({
      location: z.string().trim().max(160).optional(),
      latitude: z.number().finite().min(-90).max(90).optional(),
      longitude: z.number().finite().min(-180).max(180).optional(),
    })
    .strict(),
  get_currency: z
    .object({
      amount: z.union([z.number().finite().min(0).max(1e12), z.string().trim().max(32)]).optional(),
      from: z.string().trim().max(16).optional(),
      to: z.string().trim().max(16).optional(),
    })
    .strict(),
  search_wikipedia: z
    .object({
      query: z.string().trim().min(1, 'query is required').max(300),
      lang: z.enum(['hi', 'en']).optional(),
    })
    .strict(),
  get_market_prices: z
    .object({
      query: z.string().trim().min(1, 'query is required').max(300),
    })
    .strict(),
  web_search: z
    .object({
      query: z.string().trim().min(1, 'query is required').max(400),
    })
    .strict(),
  calculate_math: z
    .object({
      expression: z.string().trim().max(500).optional(),
      expr: z.string().trim().max(500).optional(),
    })
    .strict()
    .refine((d) => Boolean((d.expression && d.expression.trim()) || (d.expr && d.expr.trim())), {
      message: 'Math expression is required',
    }),
  fetch_webpage: z
    .object({
      url: z
        .string()
        .trim()
        .min(1, 'url is required')
        .max(2000)
        .refine((u) => /^https?:\/\//i.test(u), { message: 'Only http:// or https:// URLs are permitted' }),
    })
    .strict(),
  summarize_youtube: z
    .object({
      url_or_id: z.string().trim().max(1000).optional(),
      url: z.string().trim().max(1000).optional(),
    })
    .strict()
    .refine((d) => Boolean((d.url_or_id && d.url_or_id.trim()) || (d.url && d.url.trim())), {
      message: 'YouTube url_or_id or url is required',
    }),
  search_youtube: z
    .object({
      query: z.string().trim().min(1, 'query is required').max(300),
      limit: z.number().int().min(1).max(10).optional(),
    })
    .strict(),
  set_device_alarm: z
    .object({
      time: z.string().trim().min(1, 'time is required').max(64),
      label: z.string().trim().max(120).optional(),
    })
    .strict(),
  control_device_flashlight: z
    .object({
      state: z.union([z.boolean(), z.string().trim().max(20)]).optional(),
      action: z.string().trim().max(20).optional(),
    })
    .strict(),
  adjust_device_settings: z
    .object({
      brightness: z.number().finite().min(-1000).max(1000).optional(),
      volume: z.number().finite().min(-1000).max(1000).optional(),
    })
    .strict()
    .refine((d) => d.brightness !== undefined || d.volume !== undefined, {
      message: 'At least brightness or volume must be specified',
    }),
  get_device_status: z.object({}).strict(),
  browse_device_files: z
    .object({
      folder: z.string().trim().max(120).optional(),
      query: z.string().trim().max(200).optional(),
    })
    .strict(),
  phone_quick_action: z
    .object({
      action: z.enum(['call', 'whatsapp', 'sms', 'email', 'maps', 'flashlight', 'battery', 'vibrate']),
      target: z.string().trim().max(500).optional(),
      message: z.string().trim().max(1500).optional(),
    })
    .strict(),
  recall_session_memory: z
    .object({
      query: z.string().trim().max(400).optional(),
    })
    .strict(),
};

function measureObjectDepth(val: unknown, depth = 0): number {
  if (!val || typeof val !== 'object') return depth;
  if (depth > 8) return depth;
  const children = Array.isArray(val) ? val : Object.values(val);
  let maxDepth = depth;
  for (const child of children) {
    const d = measureObjectDepth(child, depth + 1);
    if (d > maxDepth) maxDepth = d;
    if (maxDepth > 8) break;
  }
  return maxDepth;
}

export function validateChatToolArgs(toolName: string, parsedArgs: unknown): ToolValidationResult {
  const baseObj = parsedArgs && typeof parsedArgs === 'object' && !Array.isArray(parsedArgs)
    ? stripPrototypePollutionKeys({ ...(parsedArgs as Record<string, unknown>) })
    : {};
  const riskTier = classifyChatToolRisk(toolName, baseObj);

  const schema = Object.prototype.hasOwnProperty.call(CHAT_TOOL_SCHEMAS, toolName)
    ? (Object.getOwnPropertyDescriptor(CHAT_TOOL_SCHEMAS, toolName)?.value as z.ZodTypeAny | undefined)
    : undefined;
  if (!schema) {
    return {
      valid: false,
      args: {},
      riskTier,
      error: `Unknown tool "${toolName}" rejected by least-privilege registry`,
    };
  }

  let serializedSize = 0;
  try {
    serializedSize = new TextEncoder().encode(JSON.stringify(baseObj)).length;
  } catch {
    return { valid: false, args: {}, riskTier, error: 'Non-serializable tool arguments' };
  }
  if (serializedSize > MAX_TOOL_ARGS_JSON_BYTES) {
    return { valid: false, args: {}, riskTier, error: 'Tool argument payload exceeds maximum size limit' };
  }
  if (measureObjectDepth(baseObj) > 6) {
    return { valid: false, args: {}, riskTier, error: 'Tool argument nesting exceeds allowed depth' };
  }

  const parsed = schema.safeParse(baseObj);
  if (!parsed.success) {
    return {
      valid: false,
      args: {},
      riskTier,
      error: parsed.error.issues.map((i) => i.message).join('; ') || `Invalid arguments for tool ${toolName}`,
    };
  }

  return {
    valid: true,
    args: parsed.data as Record<string, unknown>,
    riskTier,
  };
}

export function validateMcpToolArgs(rawArgs: unknown): {
  valid: boolean;
  args: Record<string, unknown>;
  error?: string;
} {
  if (rawArgs !== undefined && (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs))) {
    return { valid: false, args: {}, error: 'MCP tool arguments must be a plain JSON object.' };
  }
  const clean = stripPrototypePollutionKeys({ ...((rawArgs || {}) as Record<string, unknown>) });
  let size = 0;
  try {
    size = new TextEncoder().encode(JSON.stringify(clean)).length;
  } catch {
    return { valid: false, args: {}, error: 'MCP tool arguments are not JSON-serializable.' };
  }
  if (size > MAX_TOOL_ARGS_JSON_BYTES) {
    return { valid: false, args: {}, error: 'MCP tool arguments exceed maximum 16KB limit.' };
  }
  if (measureObjectDepth(clean) > 6) {
    return { valid: false, args: {}, error: 'MCP tool arguments exceed maximum nesting depth (6).' };
  }
  return { valid: true, args: clean };
}

export function issueToolConfirmationToken(params: {
  uid: string;
  toolName: string;
  serverId?: string;
  args?: Record<string, unknown>;
  ttlMs?: number;
}): string {
  const nc = getNodeCrypto();
  const nonce = nc ? nc.randomBytes(12).toString('hex') : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const payload: ToolConfirmationTokenClaims = {
    uid: String(params.uid || 'anonymous').slice(0, 160),
    toolName: String(params.toolName || '').slice(0, 160),
    ...(params.serverId ? { serverId: String(params.serverId).slice(0, 120) } : {}),
    argsHash: stableArgsHash(params.args),
    nonce,
    exp: Date.now() + Math.max(5_000, Math.min(3_600_000, params.ttlMs ?? DEFAULT_CONFIRMATION_TTL_MS)),
  };
  if (!nc) {
    throw new Error('Tool confirmation token issuance is only permitted on the Node.js server.');
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = nc.createHmac('sha256', getConfirmationSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToolConfirmationToken(
  token: string | undefined,
  expected: {
    uid: string;
    toolName: string;
    serverId?: string;
    args?: Record<string, unknown>;
    consume?: boolean;
  }
): { valid: boolean; reason?: string } {
  const nc = getNodeCrypto();
  if (!nc) {
    return { valid: false, reason: 'Tool confirmation verification requires server runtime.' };
  }
  const raw = typeof token === 'string' ? token.trim() : '';
  if (!raw || !raw.includes('.')) {
    return { valid: false, reason: 'Missing or malformed tool confirmation token.' };
  }
  const parts = raw.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'Malformed tool confirmation token.' };
  }
  const [encoded, providedSig] = parts;
  const expectedSig = nc.createHmac('sha256', getConfirmationSecret()).update(encoded).digest('base64url');
  const sigA = Buffer.from(providedSig, 'utf8');
  const sigB = Buffer.from(expectedSig, 'utf8');
  if (sigA.length !== sigB.length || !nc.timingSafeEqual(sigA, sigB)) {
    return { valid: false, reason: 'Invalid tool confirmation signature.' };
  }

  let claims: ToolConfirmationTokenClaims;
  try {
    claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'Corrupted tool confirmation payload.' };
  }

  const now = Date.now();
  if (!claims || typeof claims.exp !== 'number' || claims.exp < now) {
    return { valid: false, reason: 'Tool confirmation token has expired.' };
  }
  if (claims.uid !== expected.uid) {
    return { valid: false, reason: 'Tool confirmation token does not belong to authenticated user.' };
  }
  if (claims.toolName !== expected.toolName) {
    return { valid: false, reason: 'Tool confirmation token does not match requested toolName.' };
  }
  if ((claims.serverId || '') !== (expected.serverId || '')) {
    return { valid: false, reason: 'Tool confirmation token does not match requested MCP server.' };
  }
  if (expected.args !== undefined && claims.argsHash !== stableArgsHash(expected.args)) {
    return { valid: false, reason: 'Tool arguments changed after confirmation token was issued.' };
  }
  if (typeof claims.nonce !== 'string' || !claims.nonce.trim()) {
    return { valid: false, reason: 'Tool confirmation token is missing a valid nonce.' };
  }
  if (usedConfirmationNonces.has(claims.nonce)) {
    const usedUntil = usedConfirmationNonces.get(claims.nonce) || 0;
    if (usedUntil > now) {
      return { valid: false, reason: 'Tool confirmation token has already been used.' };
    }
    usedConfirmationNonces.delete(claims.nonce);
  }
  if (expected.consume !== false) {
    pruneUsedNonces(now);
    usedConfirmationNonces.set(claims.nonce, claims.exp);
  }
  return { valid: true };
}

/**
 * Distributed single-use HMAC confirmation token verification for multi-instance deployments.
 * Atomically claims the token nonce in RuntimeStore (Redis SET NX / Supabase UNIQUE PK)
 * so the same approval token cannot be replayed against a different server instance.
 */
export async function verifyToolConfirmationTokenDistributed(
  token: string | undefined,
  expected: {
    uid: string;
    toolName: string;
    serverId?: string;
    args?: Record<string, unknown>;
    consume?: boolean;
  },
  nonceStore?: {
    setIfNotExists<T = unknown>(
      key: string,
      value: T,
      ttlSeconds: number
    ): Promise<{ acquired: boolean }>;
  }
): Promise<{ valid: boolean; reason?: string; distributed?: boolean }> {
  // First verify signature, claims, expiry, uid, toolName, serverId, argsHash without consuming locally
  const syncCheck = verifyToolConfirmationToken(token, { ...expected, consume: false });
  if (!syncCheck.valid) {
    return { valid: false, reason: syncCheck.reason, distributed: false };
  }
  if (expected.consume === false) {
    return { valid: true, distributed: false };
  }

  const parts = String(token || '').trim().split('.');
  let claims: ToolConfirmationTokenClaims;
  try {
    claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'Corrupted tool confirmation payload.', distributed: false };
  }

  const now = Date.now();
  const ttlSeconds = Math.max(10, Math.ceil((claims.exp - now) / 1000));
  const storeKey = `tool_confirm_nonce:${claims.nonce}`;

  // Attempt atomic distributed nonce claim via RuntimeStore
  let distributed = false;
  try {
    let activeStore = nonceStore;
    if (!activeStore && typeof window === 'undefined' && typeof process !== 'undefined' && process.versions?.node) {
      try {
        const storePath = ['..', 'server', 'state', 'runtimeStore.ts'].join('/');
        const mod = (await import(/* @vite-ignore */ storePath)) as {
          runtimeStore?: typeof nonceStore;
        };
        activeStore = mod?.runtimeStore;
      } catch {
        // Fallback to local memory nonce check
      }
    }
    if (activeStore) {
      const claim = await activeStore.setIfNotExists(
        storeKey,
        { uid: expected.uid, toolName: expected.toolName, claimedAt: now },
        ttlSeconds
      );
      distributed = true;
      if (!claim.acquired) {
        return {
          valid: false,
          reason: 'Tool confirmation token has already been used (replay blocked).',
          distributed: true,
        };
      }
    }
  } catch {
    distributed = false;
  }

  // Also record locally as belt-and-suspenders defense
  pruneUsedNonces(now);
  if (usedConfirmationNonces.has(claims.nonce) && (usedConfirmationNonces.get(claims.nonce) || 0) > now) {
    return { valid: false, reason: 'Tool confirmation token has already been used.', distributed };
  }
  usedConfirmationNonces.set(claims.nonce, claims.exp);
  return { valid: true, distributed };
}
