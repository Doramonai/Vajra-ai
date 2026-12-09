/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Persistent per-user encrypted provider credentials store.
 * Encrypts API keys/tokens per verified Firebase UID using AES-256-GCM
 * and atomic 0o600 file writes.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface UserProviderCredentialsInput {
  geminiApiKey?: string | null;
  groqApiKey?: string | null;
  nvidiaApiKey?: string | null;
  openrouterApiKey?: string | null;
  cloudflareAccountId?: string | null;
  cloudflareApiToken?: string | null;
}

export interface StoredProviderCredentials {
  geminiApiKey?: string;
  groqApiKey?: string;
  nvidiaApiKey?: string;
  openrouterApiKey?: string;
  cloudflareAccountId?: string;
  cloudflareApiToken?: string;
  updatedAt?: string;
}

interface EncryptedRecordEnvelope {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: string;
}

interface PersistedSettingsFile {
  schemaVersion: number;
  records: Record<string, EncryptedRecordEnvelope>;
}

export class ProviderSettingsConfigError extends Error {
  public readonly code = 'SERVER_CONFIG_MISSING';
  constructor(message: string) {
    super(message);
    this.name = 'ProviderSettingsConfigError';
  }
}

const CREDENTIAL_FIELDS = [
  'geminiApiKey',
  'groqApiKey',
  'nvidiaApiKey',
  'openrouterApiKey',
  'cloudflareAccountId',
  'cloudflareApiToken',
] as const;

const FORBIDDEN_UID_SET = new Set([
  '',
  'anonymous',
  'anonymous-device',
  'anon',
  'guest',
  'dev_user',
  'default_user',
  '__proto__',
  'constructor',
  'prototype',
]);

const PLACEHOLDER_SECRET_PATTERNS = [
  'your_',
  '_here',
  'changeme',
  'change-me',
  'change_me',
  'replace_with',
  'replace-with',
  'placeholder',
  'example',
];

const TRIVIAL_WEAK_SECRETS = new Set([
  'admin',
  'admin123',
  'secret',
  'password',
  'default',
  'changeme',
  'change-me',
  '1234567890123456',
  '0000000000000000',
]);

let ephemeralDevKey: Buffer | null = null;
let warnedEphemeralKey = false;
const derivedKeyCache = new Map<string, Buffer>();

export function isStrictSecretValidationMode(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    String(process.env.STRICT_CONFIG_VALIDATION || '').trim().toLowerCase() === 'true'
  );
}

function normalizeUid(rawUid: unknown): string {
  if (typeof rawUid !== 'string') return '';
  const trimmed = rawUid.trim();
  if (!trimmed || trimmed.length > 160) return '';
  const lower = trimmed.toLowerCase();
  if (FORBIDDEN_UID_SET.has(lower) || lower.startsWith('guest-')) {
    return '';
  }
  return trimmed;
}

function getSettingsFilePath(): string {
  const overridePath = process.env.USER_PROVIDER_SETTINGS_PATH?.trim();
  if (overridePath) {
    return path.resolve(overridePath);
  }
  return path.resolve(process.cwd(), '.user-provider-settings.json');
}

export function isWeakOrPlaceholderSecret(secret: string): boolean {
  const trimmed = typeof secret === 'string' ? secret.trim() : '';
  if (!trimmed || trimmed.length < 16) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  if (TRIVIAL_WEAK_SECRETS.has(lower)) {
    return true;
  }
  if (/^<[^>]+>$/.test(trimmed)) {
    return true;
  }
  if (/^(.)\1+$/.test(trimmed)) {
    return true;
  }
  return PLACEHOLDER_SECRET_PATTERNS.some((pat) => lower.includes(pat));
}

export function validateProviderSettingsEncryptionConfig(): {
  configured: boolean;
  mode: 'configured_secret' | 'ephemeral_dev_key' | 'missing_production_secret';
  error?: string;
} {
  const strict = isStrictSecretValidationMode();
  const rawSecret = process.env.SETTINGS_ENCRYPTION_SECRET?.trim() || '';

  if (rawSecret) {
    if (strict && isWeakOrPlaceholderSecret(rawSecret)) {
      return {
        configured: false,
        mode: 'missing_production_secret',
        error:
          'SETTINGS_ENCRYPTION_SECRET must be a non-placeholder secret of at least 16 characters in production.',
      };
    }
    return { configured: true, mode: 'configured_secret' };
  }

  if (strict) {
    return {
      configured: false,
      mode: 'missing_production_secret',
      error:
        'SETTINGS_ENCRYPTION_SECRET is required in production to encrypt and decrypt user provider credentials.',
    };
  }

  return { configured: true, mode: 'ephemeral_dev_key' };
}

function resolveEncryptionKey(): Buffer {
  const strict = isStrictSecretValidationMode();
  const rawSecret = process.env.SETTINGS_ENCRYPTION_SECRET?.trim() || '';

  if (rawSecret) {
    if (strict && isWeakOrPlaceholderSecret(rawSecret)) {
      throw new ProviderSettingsConfigError(
        'SETTINGS_ENCRYPTION_SECRET must be configured with a strong secret (min 16 characters) in production.'
      );
    }
    const cached = derivedKeyCache.get(rawSecret);
    if (cached) return cached;

    const derived = Buffer.from(
      crypto.hkdfSync(
        'sha256',
        Buffer.from(rawSecret, 'utf8'),
        Buffer.from('omniagent-provider-settings-salt-v1', 'utf8'),
        Buffer.from('aes-256-gcm-user-credentials', 'utf8'),
        32
      )
    );
    derivedKeyCache.set(rawSecret, derived);
    return derived;
  }

  if (strict) {
    throw new ProviderSettingsConfigError(
      'SETTINGS_ENCRYPTION_SECRET environment variable is required in production.'
    );
  }

  if (!ephemeralDevKey) {
    ephemeralDevKey = crypto.randomBytes(32);
    if (!warnedEphemeralKey && !process.env.NODE_TEST_CONTEXT) {
      warnedEphemeralKey = true;
      console.warn(
        '[ProviderSettingsStore] SETTINGS_ENCRYPTION_SECRET is unset; using an ephemeral random key for this dev session.'
      );
    }
  }
  return ephemeralDevKey;
}

function encryptPayload(uid: string, payload: StoredProviderCredentials): EncryptedRecordEnvelope {
  const key = resolveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const updatedAt = payload.updatedAt || new Date().toISOString();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`uid:${uid}`, 'utf8'));

  const plaintext = JSON.stringify({ ...payload, updatedAt });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt,
  };
}

function decryptPayload(uid: string, envelope: EncryptedRecordEnvelope): StoredProviderCredentials {
  if (
    !envelope ||
    envelope.alg !== 'aes-256-gcm' ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.tag !== 'string' ||
    typeof envelope.ciphertext !== 'string'
  ) {
    throw new Error('Invalid encrypted credential envelope format');
  }

  const key = resolveEncryptionKey();
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(`uid:${uid}`, 'utf8'));
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(decrypted);
  const result: StoredProviderCredentials = {};

  for (const field of CREDENTIAL_FIELDS) {
    const val = parsed?.[field];
    if (typeof val === 'string' && val.trim().length > 0) {
      result[field] = val.trim();
    }
  }
  if (typeof parsed?.updatedAt === 'string') {
    result.updatedAt = parsed.updatedAt;
  } else if (typeof envelope.updatedAt === 'string') {
    result.updatedAt = envelope.updatedAt;
  }

  return result;
}

function readSettingsFile(filePath: string): PersistedSettingsFile {
  if (!fs.existsSync(filePath)) {
    return { schemaVersion: 1, records: Object.create(null) };
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) {
      return { schemaVersion: 1, records: Object.create(null) };
    }
    const parsed = JSON.parse(raw);
    const records: Record<string, EncryptedRecordEnvelope> = Object.create(null);
    if (parsed && typeof parsed === 'object' && parsed.records && typeof parsed.records === 'object') {
      for (const [key, value] of Object.entries(parsed.records)) {
        const uid = normalizeUid(key);
        if (uid && value && typeof value === 'object') {
          records[uid] = value as EncryptedRecordEnvelope;
        }
      }
    }
    return {
      schemaVersion: typeof parsed?.schemaVersion === 'number' ? parsed.schemaVersion : 1,
      records,
    };
  } catch (err: any) {
    try {
      const corruptBackup = `${filePath}.corrupt.${Date.now()}.bak`;
      fs.copyFileSync(filePath, corruptBackup);
      console.warn(
        `[ProviderSettingsStore] Corrupted store file backed up to ${path.basename(corruptBackup)}: ${err?.message || err}`
      );
    } catch {
      // ignore backup copy failures
    }
    return { schemaVersion: 1, records: Object.create(null) };
  }
}

function writeSettingsFileAtomic(filePath: string, store: PersistedSettingsFile): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  const safeRecords: Record<string, EncryptedRecordEnvelope> = {};
  for (const [k, v] of Object.entries(store.records)) {
    if (normalizeUid(k)) {
      safeRecords[k] = v;
    }
  }

  const serialized = JSON.stringify(
    {
      schemaVersion: 1,
      records: safeRecords,
    },
    null,
    2
  );

  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
  try {
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // ignore chmod errors on unsupported platforms
    }
    fs.renameSync(tmpPath, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore chmod errors
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup
    }
    throw err;
  }
}

export function maskSecretHint(secret?: string | null): string | null {
  if (typeof secret !== 'string') return null;
  const trimmed = secret.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) return '****';
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 1)}***${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function getUserProviderCredentials(rawUid: string): StoredProviderCredentials {
  const uid = normalizeUid(rawUid);
  if (!uid) return {};

  const filePath = getSettingsFilePath();
  const store = readSettingsFile(filePath);
  const envelope = Object.prototype.hasOwnProperty.call(store.records, uid)
    ? store.records[uid]
    : undefined;

  if (!envelope) {
    return {};
  }

  try {
    return decryptPayload(uid, envelope);
  } catch (err: any) {
    if (err instanceof ProviderSettingsConfigError) {
      throw err;
    }
    console.warn(
      `[ProviderSettingsStore] Unable to decrypt credentials for user "${uid}": ${err?.message || err}`
    );
    return {};
  }
}

export function getUserProviderCredentialStatus(rawUid: string): {
  hasStoredRecord: boolean;
  decrypted: boolean;
  error?: string;
} {
  const uid = normalizeUid(rawUid);
  if (!uid) return { hasStoredRecord: false, decrypted: false };

  const filePath = getSettingsFilePath();
  const store = readSettingsFile(filePath);
  const envelope = Object.prototype.hasOwnProperty.call(store.records, uid)
    ? store.records[uid]
    : undefined;

  if (!envelope) {
    return { hasStoredRecord: false, decrypted: false };
  }

  try {
    decryptPayload(uid, envelope);
    return { hasStoredRecord: true, decrypted: true };
  } catch (err: any) {
    return {
      hasStoredRecord: true,
      decrypted: false,
      error: err?.message || String(err),
    };
  }
}

export function saveUserProviderCredentials(
  rawUid: string,
  patch: UserProviderCredentialsInput
): StoredProviderCredentials {
  const uid = normalizeUid(rawUid);
  if (!uid) {
    throw new Error('Authenticated user UID is required to save provider credentials.');
  }

  // Validate encryption config upfront before reading/modifying store
  resolveEncryptionKey();

  const filePath = getSettingsFilePath();
  const store = readSettingsFile(filePath);

  let existing: StoredProviderCredentials = {};
  if (Object.prototype.hasOwnProperty.call(store.records, uid)) {
    try {
      existing = decryptPayload(uid, store.records[uid]);
    } catch (err) {
      if (err instanceof ProviderSettingsConfigError) throw err;
      try {
        const backupPath = `${filePath}.pre-rekey.${Date.now()}.bak`;
        if (fs.existsSync(filePath)) {
          fs.copyFileSync(filePath, backupPath);
        }
      } catch {
        // ignore backup copy error
      }
      existing = {};
    }
  }

  const next: StoredProviderCredentials = {};
  for (const field of CREDENTIAL_FIELDS) {
    if (patch && Object.prototype.hasOwnProperty.call(patch, field) && patch[field] !== undefined) {
      const val = patch[field];
      if (val === null) {
        // explicitly cleared
        continue;
      }
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.length > 512) {
          throw new Error(`Credential field ${field} exceeds maximum allowed length.`);
        }
        if (trimmed.length > 0) {
          next[field] = trimmed;
        }
      }
    } else if (typeof existing[field] === 'string' && existing[field]!.trim().length > 0) {
      next[field] = existing[field]!.trim();
    }
  }

  next.updatedAt = new Date().toISOString();
  store.records[uid] = encryptPayload(uid, next);
  writeSettingsFileAtomic(filePath, store);

  return next;
}
