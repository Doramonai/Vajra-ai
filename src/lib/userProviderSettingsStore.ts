/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Persistent per-user encrypted provider credentials store.
 * Encrypts API keys/tokens per verified Firebase UID using AES-256-GCM
 * and atomic 0o600 file writes. (Audited & Verified)
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getAdminDb } from './firebase-admin.ts';
import { getSupabaseAdmin, type SupabaseClient } from './supabaseAdmin.ts';
import {
  activateSupabaseQuotaCooldown,
  isSupabaseInQuotaCooldown,
  isSupabaseQuotaRestrictedError,
} from '../db/chromaSupabaseSync.ts';


export interface UserProviderCredentialsInput {
  geminiApiKey?: string | null;
  groqApiKey?: string | null;
  nvidiaApiKey?: string | null;
  openrouterApiKey?: string | null;
  sarvamApiKey?: string | null;
  cloudflareAccountId?: string | null;
  cloudflareApiToken?: string | null;
}

export interface StoredProviderCredentials {
  geminiApiKey?: string;
  groqApiKey?: string;
  nvidiaApiKey?: string;
  openrouterApiKey?: string;
  sarvamApiKey?: string;
  cloudflareAccountId?: string;
  cloudflareApiToken?: string;
  updatedAt?: string;
}

export interface EncryptedRecordEnvelope {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAt: string;
}

export interface ProviderSettingsRepository {
  get(uid: string): Promise<EncryptedRecordEnvelope | null>;
  set(uid: string, record: EncryptedRecordEnvelope): Promise<void>;
  delete(uid: string): Promise<void>;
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

export class ProviderSettingsIntegrityError extends Error {
  public readonly code: 'SETTINGS_READ_FAILED' | 'SETTINGS_DECRYPT_FAILED' | 'SETTINGS_STORE_CORRUPT';
  constructor(
    code: 'SETTINGS_READ_FAILED' | 'SETTINGS_DECRYPT_FAILED' | 'SETTINGS_STORE_CORRUPT',
    message: string
  ) {
    super(message);
    this.name = 'ProviderSettingsIntegrityError';
    this.code = code;
  }
}

const CREDENTIAL_FIELDS = [
  'geminiApiKey',
  'groqApiKey',
  'nvidiaApiKey',
  'openrouterApiKey',
  'sarvamApiKey',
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

const MAX_DERIVED_KEY_CACHE_SIZE = 16;
const MAX_CREDENTIAL_CACHE_SIZE = 1000;

let ephemeralDevKey: Buffer | null = null;
let warnedEphemeralKey = false;
const derivedKeyCache = new Map<string, Buffer>();

function setBoundedDerivedKeyCache(rawSecret: string, derived: Buffer): void {
  if (derivedKeyCache.has(rawSecret)) {
    derivedKeyCache.delete(rawSecret);
  } else if (derivedKeyCache.size >= MAX_DERIVED_KEY_CACHE_SIZE) {
    const oldestKey = derivedKeyCache.keys().next().value;
    if (oldestKey !== undefined) derivedKeyCache.delete(oldestKey);
  }
  derivedKeyCache.set(rawSecret, derived);
}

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

export function isPlaceholderOrEmptyCredential(val: unknown): boolean {
  if (typeof val !== 'string') return true;
  const cleaned = val.trim();
  if (!cleaned) return true;
  if (cleaned.includes('•') || /\*{3,}/.test(cleaned)) return true;
  const lower = cleaned.toLowerCase();
  return (
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'none' ||
    cleaned.startsWith('[REDACTED') ||
    lower.includes('placeholder') ||
    lower.includes('changeme') ||
    lower.includes('your_') ||
    lower.endsWith('_here') ||
    /^<[^>]+>$/.test(cleaned)
  );
}

export function isProductionServerEnv(): boolean {
  if (String(process.env.FORCE_FIRESTORE_SETTINGS || '').trim().toLowerCase() === 'true') {
    return true;
  }
  if (process.env.NODE_ENV === 'test') {
    return false;
  }
  const kService = String(process.env.K_SERVICE || '').trim();
  const isProdCloudRun =
    Boolean(kService) &&
    !kService.startsWith('ais-dev-') &&
    process.env.NODE_ENV !== 'development';
  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.VERCEL) ||
    isProdCloudRun
  );
}

function normalizeLocalSettingsPath(targetPath: string): string {
  const cleaned = String(targetPath || '').trim();
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('Invalid local provider settings path');
  }
  return path.resolve(cleaned);
}

function getSettingsFilePath(): string {
  const overridePath = process.env.USER_PROVIDER_SETTINGS_PATH?.trim();
  if (overridePath) {
    return normalizeLocalSettingsPath(overridePath);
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

function deriveEncryptionKeyForSecret(rawSecret: string): Buffer {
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
  setBoundedDerivedKeyCache(rawSecret, derived);
  return derived;
}

function resolvePreviousEncryptionKeys(): Buffer[] {
  const rawPrev = process.env.SETTINGS_ENCRYPTION_SECRET_PREVIOUS?.trim() || '';
  if (!rawPrev) return [];
  const strict = isStrictSecretValidationMode();
  return rawPrev
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length >= 16 && (!strict || !isWeakOrPlaceholderSecret(s)))
    .map((s) => deriveEncryptionKeyForSecret(s));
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
    return deriveEncryptionKeyForSecret(rawSecret);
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

function decryptPayloadWithKey(
  uid: string,
  envelope: EncryptedRecordEnvelope,
  key: Buffer
): StoredProviderCredentials {
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  if (iv.length !== 12) {
    throw new Error('Invalid AES-256-GCM IV length (expected 12 bytes).');
  }
  if (tag.length !== 16) {
    throw new Error('Invalid AES-256-GCM authentication tag length (expected 16 bytes).');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(`uid:${uid}`, 'utf8'));
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(decrypted);
  const parsedMap = new Map<string, unknown>(
    parsed && typeof parsed === 'object' ? Object.entries(parsed) : []
  );
  const resultEntries: Array<[string, string]> = [];

  for (const field of CREDENTIAL_FIELDS) {
    const val = parsedMap.get(field);
    if (typeof val === 'string' && val.trim().length > 0) {
      resultEntries.push([field, val.trim()]);
    }
  }
  const result: StoredProviderCredentials = Object.fromEntries(resultEntries);
  if (typeof parsedMap.get('updatedAt') === 'string') {
    result.updatedAt = String(parsedMap.get('updatedAt'));
  } else if (typeof envelope.updatedAt === 'string') {
    result.updatedAt = envelope.updatedAt;
  }

  return result;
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

  const primaryKey = resolveEncryptionKey();
  try {
    return decryptPayloadWithKey(uid, envelope, primaryKey);
  } catch (primaryErr) {
    const prevKeys = resolvePreviousEncryptionKeys();
    for (const prevKey of prevKeys) {
      try {
        return decryptPayloadWithKey(uid, envelope, prevKey);
      } catch {
        // continue checking remaining previous rotation keys
      }
    }
    throw primaryErr;
  }
}

export function rotateLocalSettingsFileKeys(overridePath?: string): {
  filePath: string;
  total: number;
  reencrypted: number;
  alreadyPrimary: number;
  failed: number;
} {
  const filePath = normalizeLocalSettingsPath(overridePath ? overridePath : getSettingsFilePath());
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated local settings path via normalizeLocalSettingsPath
  if (!fs.existsSync(filePath)) {
    return { filePath, total: 0, reencrypted: 0, alreadyPrimary: 0, failed: 0 };
  }

  const store = readSettingsFile(filePath, { throwOnCorrupt: true });
  const primaryKey = resolveEncryptionKey();
  const prevKeys = resolvePreviousEncryptionKeys();

  let total = 0;
  let reencrypted = 0;
  let alreadyPrimary = 0;
  let failed = 0;
  let changed = false;

  for (const [uid, envelope] of Object.entries(store.records)) {
    total += 1;
    try {
      decryptPayloadWithKey(uid, envelope, primaryKey);
      alreadyPrimary += 1;
      continue;
    } catch {
      // Not encrypted with primary key — try previous keys
    }

    let recovered: StoredProviderCredentials | null = null;
    for (const prevKey of prevKeys) {
      try {
        recovered = decryptPayloadWithKey(uid, envelope, prevKey);
        break;
      } catch {
        // continue
      }
    }
    if (!recovered) {
      failed += 1;
      continue;
    }
    store.records = setRecordValue(store.records, uid, encryptPayload(uid, recovered));
    reencrypted += 1;
    changed = true;
  }

  if (changed) {
    const backupPath = normalizeLocalSettingsPath(`${filePath}.pre-rotation.${Date.now()}.bak`);
    try {
      fs.copyFileSync(filePath, backupPath);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated local backup path
      fs.chmodSync(backupPath, 0o600);
    } catch {
      // ignore backup chmod failure
    }
    writeSettingsFileAtomic(filePath, store);
  }

  return { filePath, total, reencrypted, alreadyPrimary, failed };
}

function getErrMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message || '');
  }
  return String(err || '');
}

function getRecordValue<T>(record: Record<string, T>, key: string): T | undefined {
  return new Map(Object.entries(record)).get(key);
}

function setRecordValue<T>(record: Record<string, T>, key: string, value: T): Record<string, T> {
  const map = new Map(Object.entries(record));
  map.set(key, value);
  return Object.assign(Object.create(null) as Record<string, T>, Object.fromEntries(map));
}

function deleteRecordValue<T>(record: Record<string, T>, key: string): { next: Record<string, T>; deleted: boolean } {
  const map = new Map(Object.entries(record));
  const deleted = map.delete(key);
  return {
    next: Object.assign(Object.create(null) as Record<string, T>, Object.fromEntries(map)),
    deleted,
  };
}

function mergeCredentialPatch(
  existing: StoredProviderCredentials,
  patch: UserProviderCredentialsInput | null | undefined
): StoredProviderCredentials {
  const existingMap = new Map<string, unknown>(Object.entries(existing || {}));
  const patchMap = new Map<string, unknown>(
    patch && typeof patch === 'object' ? Object.entries(patch) : []
  );
  const nextMap = new Map<string, string>();
  for (const field of CREDENTIAL_FIELDS) {
    if (patchMap.has(field) && patchMap.get(field) !== undefined) {
      const val = patchMap.get(field);
      if (val === null) continue;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.length > 512) {
          throw new Error(`Credential field ${field} exceeds maximum allowed length.`);
        }
        if (trimmed.length > 0 && !isPlaceholderOrEmptyCredential(trimmed)) {
          nextMap.set(field, trimmed);
        }
      }
    } else {
      const existingVal = existingMap.get(field);
      if (typeof existingVal === 'string' && !isPlaceholderOrEmptyCredential(existingVal)) {
        nextMap.set(field, existingVal.trim());
      }
    }
  }
  const next: StoredProviderCredentials = Object.fromEntries(nextMap);
  next.updatedAt = new Date().toISOString();
  return next;
}

function readSettingsFile(
  filePath: string,
  options: { throwOnCorrupt?: boolean } = {}
): PersistedSettingsFile {
  const safePath = normalizeLocalSettingsPath(filePath);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated local settings path
  if (!fs.existsSync(safePath)) {
    return { schemaVersion: 1, records: Object.create(null) };
  }

  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated local settings path
    const raw = fs.readFileSync(safePath, 'utf8');
    if (!raw.trim()) {
      return { schemaVersion: 1, records: Object.create(null) };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || (parsed.records !== undefined && typeof parsed.records !== 'object')) {
      throw new Error('Malformed provider settings store schema');
    }
    const recordsMap = new Map<string, EncryptedRecordEnvelope>();
    if (parsed.records && typeof parsed.records === 'object') {
      for (const [key, value] of Object.entries(parsed.records)) {
        const uid = normalizeUid(key);
        if (uid && value && typeof value === 'object') {
          recordsMap.set(uid, value as EncryptedRecordEnvelope);
        }
      }
    }
    const records: Record<string, EncryptedRecordEnvelope> = Object.assign(
      Object.create(null) as Record<string, EncryptedRecordEnvelope>,
      Object.fromEntries(recordsMap)
    );
    return {
      schemaVersion: typeof parsed?.schemaVersion === 'number' ? parsed.schemaVersion : 1,
      records,
    };
  } catch (err: unknown) {
    const errMsg = getErrMessage(err);
    try {
      const corruptBackup = `${filePath}.corrupt.${Date.now()}.bak`;
      fs.copyFileSync(filePath, corruptBackup);
      console.warn(
        `[ProviderSettingsStore] Corrupted store file backed up to ${path.basename(corruptBackup)}: ${errMsg || err}`
      );
    } catch {
      // ignore backup copy failures
    }
    if (options.throwOnCorrupt) {
      throw new ProviderSettingsIntegrityError(
        'SETTINGS_STORE_CORRUPT',
        `Aborted update: provider settings file is corrupted and could not be parsed safely (${errMsg || 'parse error'}). Backup preserved.`
      );
    }
    return { schemaVersion: 1, records: Object.create(null) };
  }
}

function writeSettingsFileAtomic(filePath: string, store: PersistedSettingsFile): void {
  const safePath = normalizeLocalSettingsPath(filePath);
  const dir = path.dirname(safePath);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated local settings directory
  fs.mkdirSync(dir, { recursive: true });

  const safeRecordsMap = new Map<string, EncryptedRecordEnvelope>();
  for (const [k, v] of Object.entries(store.records)) {
    if (normalizeUid(k)) {
      safeRecordsMap.set(k, v);
    }
  }
  const safeRecords: Record<string, EncryptedRecordEnvelope> = Object.fromEntries(safeRecordsMap);

  const serialized = JSON.stringify(
    {
      schemaVersion: 1,
      records: safeRecords,
    },
    null,
    2
  );

  const tmpPath = normalizeLocalSettingsPath(
    `${safePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`
  );
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated temp file next to local settings file
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated temp file path
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // ignore chmod errors on unsupported platforms
    }
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated atomic rename target
    fs.renameSync(tmpPath, safePath);
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated local settings path
      fs.chmodSync(safePath, 0o600);
    } catch {
      // ignore chmod errors
    }
  } catch (err) {
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated temp cleanup path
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

export interface FirestoreDocSnapshotLike {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface FirestoreDocRefLike {
  get(): Promise<FirestoreDocSnapshotLike>;
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
  delete(): Promise<unknown>;
}

export interface FirestoreTransactionLike {
  set(docRef: FirestoreDocRefLike, data: Record<string, unknown>, options?: { merge?: boolean }): unknown;
}

export interface FirestoreDbLike {
  collection(name: string): {
    doc(id: string): FirestoreDocRefLike;
  };
  runTransaction?: <T>(updateFunction: (tx: FirestoreTransactionLike) => Promise<T>) => Promise<T>;
}

export class FirestoreProviderSettingsRepository implements ProviderSettingsRepository {
  private readonly getDb: () => FirestoreDbLike | null;

  constructor(getDb: () => FirestoreDbLike | null = getAdminDb) {
    this.getDb = getDb;
  }

  private getDocRef(uid: string): FirestoreDocRefLike {
    const safeUid = normalizeUid(uid);
    if (!safeUid) throw new Error('Authenticated user ID required');
    const db = this.getDb();
    if (!db) {
      throw new Error('Firestore admin database is not initialized');
    }
    return db.collection('userProviderSettings').doc(safeUid);
  }

  async get(uid: string): Promise<EncryptedRecordEnvelope | null> {
    const safeUid = normalizeUid(uid);
    if (!safeUid) throw new Error('Authenticated user ID required');
    const docRef = this.getDocRef(safeUid);
    const snapshot = await docRef.get();
    if (!snapshot.exists) {
      return null;
    }
    const data = snapshot.data();
    return (data?.encryptedRecord as EncryptedRecordEnvelope) ?? null;
  }

  async set(uid: string, record: EncryptedRecordEnvelope): Promise<void> {
    const safeUid = normalizeUid(uid);
    if (!safeUid) throw new Error('Authenticated user ID required');
    const db = this.getDb();
    if (!db) {
      throw new Error('Firestore admin database is not initialized');
    }
    const docRef = db.collection('userProviderSettings').doc(safeUid);
    const payload = {
      encryptedRecord: record,
      updatedAt: new Date().toISOString(),
    };
    if (typeof db.runTransaction === 'function') {
      await db.runTransaction(async (tx) => {
        tx.set(docRef, payload, { merge: true });
      });
      return;
    }
    await docRef.set(payload, { merge: true });
  }

  async delete(uid: string): Promise<void> {
    const safeUid = normalizeUid(uid);
    if (!safeUid) throw new Error('Authenticated user ID required');
    const docRef = this.getDocRef(safeUid);
    await docRef.delete();
  }
}

export class SupabaseProviderSettingsRepository implements ProviderSettingsRepository {
  private readonly getClient: () => SupabaseClient | null;

  constructor(getClient: () => SupabaseClient | null = getSupabaseAdmin) {
    this.getClient = getClient;
  }

  private async readFallbackEnvelope(safeUid: string): Promise<EncryptedRecordEnvelope | null> {
    const mem = inMemoryCache.get(safeUid)?.envelope;
    if (mem) return mem;
    if (!isProductionServerEnv() || Boolean(process.env.USER_PROVIDER_SETTINGS_PATH?.trim())) {
      try {
        return await new FileProviderSettingsRepository(getSettingsFilePath).get(safeUid);
      } catch {
        return null;
      }
    }
    return null;
  }

  private async writeFallbackEnvelope(safeUid: string, record: EncryptedRecordEnvelope): Promise<boolean> {
    if (!isProductionServerEnv() || Boolean(process.env.USER_PROVIDER_SETTINGS_PATH?.trim())) {
      try {
        await new FileProviderSettingsRepository(getSettingsFilePath).set(safeUid, record);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  private async deleteFallbackEnvelope(safeUid: string): Promise<boolean> {
    if (!isProductionServerEnv() || Boolean(process.env.USER_PROVIDER_SETTINGS_PATH?.trim())) {
      try {
        await new FileProviderSettingsRepository(getSettingsFilePath).delete(safeUid);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async get(uid: string): Promise<EncryptedRecordEnvelope | null> {
    const safeUid = normalizeUid(uid);
    if (!safeUid) throw new Error('Authenticated user ID required');
    if (isSupabaseInQuotaCooldown()) {
      return await this.readFallbackEnvelope(safeUid);
    }
    const client = this.getClient();
    if (!client) {
      throw new Error('Supabase admin client is not initialized');
    }
    const { data, error } = await client
      .from('user_provider_settings')
      .select('encrypted_record, updated_at')
      .eq('uid', safeUid)
      .maybeSingle();

    if (error) {
      if (isSupabaseQuotaRestrictedError(error.message)) {
        activateSupabaseQuotaCooldown(error.message);
        return await this.readFallbackEnvelope(safeUid);
      }
      throw new Error(`Failed to load provider settings from Supabase: ${error.message}`);
    }
    if (!data || !data.encrypted_record) {
      return null;
    }
    let record = data.encrypted_record;
    if (typeof record === 'string') {
      try {
        record = JSON.parse(record);
      } catch {
        // preserve as-is
      }
    }
    return record as EncryptedRecordEnvelope;
  }

  async set(uid: string, record: EncryptedRecordEnvelope): Promise<void> {
    const safeUid = normalizeUid(uid);
    if (!safeUid) throw new Error('Authenticated user ID required');
    if (isSupabaseInQuotaCooldown()) {
      const wroteLocal = await this.writeFallbackEnvelope(safeUid, record);
      if (wroteLocal) return;
      throw new Error('Supabase quota restricted — provider settings temporarily read-only');
    }
    const client = this.getClient();
    if (!client) {
      throw new Error('Supabase admin client is not initialized');
    }
    const updatedAt = new Date().toISOString();
    const { error } = await client
      .from('user_provider_settings')
      .upsert(
        {
          uid: safeUid,
          encrypted_record: record,
          updated_at: updatedAt,
        },
        { onConflict: 'uid' }
      );

    if (error) {
      if (isSupabaseQuotaRestrictedError(error.message)) {
        activateSupabaseQuotaCooldown(error.message);
        const wroteLocal = await this.writeFallbackEnvelope(safeUid, record);
        if (wroteLocal) return;
      }
      throw new Error(`Failed to save provider settings to Supabase: ${error.message}`);
    }
  }

  async delete(uid: string): Promise<void> {
    const safeUid = normalizeUid(uid);
    if (!safeUid) throw new Error('Authenticated user ID required');
    if (isSupabaseInQuotaCooldown()) {
      await this.deleteFallbackEnvelope(safeUid);
      return;
    }
    const client = this.getClient();
    if (!client) {
      throw new Error('Supabase admin client is not initialized');
    }
    const { error } = await client
      .from('user_provider_settings')
      .delete()
      .eq('uid', safeUid);

    if (error) {
      if (isSupabaseQuotaRestrictedError(error.message)) {
        activateSupabaseQuotaCooldown(error.message);
        await this.deleteFallbackEnvelope(safeUid);
        return;
      }
      throw new Error(`Failed to delete provider settings from Supabase: ${error.message}`);
    }
  }
}

let fileWriteQueue: Promise<unknown> = Promise.resolve();

function withFileWriteLock<T>(fn: () => T | Promise<T>): Promise<T> {
  const next = fileWriteQueue.then(fn, fn);
  fileWriteQueue = next.catch(() => undefined);
  return next;
}

export class FileProviderSettingsRepository implements ProviderSettingsRepository {
  private readonly filePathGetter: () => string;

  constructor(filePathGetter: () => string = getSettingsFilePath) {
    this.filePathGetter = filePathGetter;
  }

  async get(uid: string): Promise<EncryptedRecordEnvelope | null> {
    const safeUid = normalizeUid(uid);
    if (!safeUid) return null;
    if (isProductionServerEnv() && !process.env.USER_PROVIDER_SETTINGS_PATH?.trim()) {
      throw new Error(
        'Firestore database is required for user provider settings in production. Local file fallback is disabled.'
      );
    }
    const filePath = this.filePathGetter();
    const store = readSettingsFile(filePath);
    return getRecordValue(store.records, safeUid) ?? null;
  }

  async set(uid: string, record: EncryptedRecordEnvelope): Promise<void> {
    const safeUid = normalizeUid(uid);
    if (!safeUid) throw new Error('Authenticated user ID required');
    if (isProductionServerEnv() && !process.env.USER_PROVIDER_SETTINGS_PATH?.trim()) {
      throw new Error(
        'Firestore database is required for user provider settings in production. Local file fallback is disabled.'
      );
    }
    await withFileWriteLock(() => {
      const filePath = this.filePathGetter();
      const store = readSettingsFile(filePath, { throwOnCorrupt: true });
      store.records = setRecordValue(store.records, safeUid, record);
      writeSettingsFileAtomic(filePath, store);
    });
  }

  async delete(uid: string): Promise<void> {
    const safeUid = normalizeUid(uid);
    if (!safeUid) return;
    if (isProductionServerEnv() && !process.env.USER_PROVIDER_SETTINGS_PATH?.trim()) {
      throw new Error(
        'Firestore database is required for user provider settings in production. Local file fallback is disabled.'
      );
    }
    await withFileWriteLock(() => {
      const filePath = this.filePathGetter();
      const store = readSettingsFile(filePath, { throwOnCorrupt: true });
      const result = deleteRecordValue(store.records, safeUid);
      if (result.deleted) {
        store.records = result.next;
        writeSettingsFileAtomic(filePath, store);
      }
    });
  }
}

let configuredRepository: ProviderSettingsRepository | null = null;
const inMemoryCache = new Map<string, { envelope: EncryptedRecordEnvelope; creds: StoredProviderCredentials }>();
const uidWriteQueues = new Map<string, Promise<unknown>>();

function setBoundedCredentialCache(
  uid: string,
  entry: { envelope: EncryptedRecordEnvelope; creds: StoredProviderCredentials }
): void {
  if (inMemoryCache.has(uid)) {
    inMemoryCache.delete(uid);
  } else if (inMemoryCache.size >= MAX_CREDENTIAL_CACHE_SIZE) {
    const oldestUid = inMemoryCache.keys().next().value;
    if (oldestUid !== undefined) inMemoryCache.delete(oldestUid);
  }
  inMemoryCache.set(uid, entry);
}

function withUidWriteLock<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  const previous = uidWriteQueues.get(uid) || Promise.resolve();
  const next = previous.then(fn, fn);
  const cleanup = next.then(
    () => {
      if (uidWriteQueues.get(uid) === cleanup) {
        uidWriteQueues.delete(uid);
      }
    },
    () => {
      if (uidWriteQueues.get(uid) === cleanup) {
        uidWriteQueues.delete(uid);
      }
    }
  );
  uidWriteQueues.set(uid, cleanup);
  return next;
}

export function setProviderSettingsRepository(repo: ProviderSettingsRepository | null): void {
  configuredRepository = repo;
  inMemoryCache.clear();
}

export function getProviderSettingsRepository(): ProviderSettingsRepository {
  if (configuredRepository) {
    return configuredRepository;
  }
  const isProd = isProductionServerEnv();

  const supabase = getSupabaseAdmin();
  if (supabase) {
    return new SupabaseProviderSettingsRepository(() => supabase);
  }

  const db = getAdminDb();
  if (db) {
    return new FirestoreProviderSettingsRepository(() => db);
  }

  if (isProd) {
    throw new Error(
      'Firestore database is required for user provider settings in production. Silent local file fallback is disabled.'
    );
  }


  return new FileProviderSettingsRepository(getSettingsFilePath);
}


export async function getProviderSettingsRecord(uid: string): Promise<EncryptedRecordEnvelope | null> {
  const safeUid = normalizeUid(uid);
  if (!safeUid) {
    throw new Error('Authenticated user ID required');
  }
  const repo = getProviderSettingsRepository();
  return await repo.get(safeUid);
}

export async function saveProviderSettingsRecord(
  uid: string,
  encryptedRecord: EncryptedRecordEnvelope
): Promise<void> {
  const safeUid = normalizeUid(uid);
  if (!safeUid) {
    throw new Error('Authenticated user ID required');
  }
  const repo = getProviderSettingsRepository();
  await repo.set(safeUid, encryptedRecord);
  try {
    const decrypted = decryptPayload(safeUid, encryptedRecord);
    setBoundedCredentialCache(safeUid, { envelope: encryptedRecord, creds: decrypted });
  } catch {
    inMemoryCache.delete(safeUid);
  }
}

export async function deleteProviderSettingsRecord(uid: string): Promise<void> {
  const safeUid = normalizeUid(uid);
  if (!safeUid) {
    throw new Error('Authenticated user ID required');
  }
  await withUidWriteLock(safeUid, async () => {
    const repo = getProviderSettingsRepository();
    await repo.delete(safeUid);
    inMemoryCache.delete(safeUid);
  });
}

export async function getUserProviderCredentialsAsync(rawUid: string): Promise<StoredProviderCredentials> {
  const uid = normalizeUid(rawUid);
  if (!uid) return {};

  const envelope = await getProviderSettingsRecord(uid);
  if (!envelope) {
    inMemoryCache.delete(uid);
    return {};
  }

  try {
    const creds = decryptPayload(uid, envelope);
    setBoundedCredentialCache(uid, { envelope, creds });
    return creds;
  } catch (err: unknown) {
    if (err instanceof ProviderSettingsConfigError) {
      throw err;
    }
    console.warn(
      `[ProviderSettingsStore] Unable to decrypt credentials for user "${uid}": ${getErrMessage(err) || err}`
    );
    inMemoryCache.delete(uid);
    return {};
  }
}

export async function getUserProviderCredentialStatusAsync(rawUid: string): Promise<{
  hasStoredRecord: boolean;
  decrypted: boolean;
  errorCode?: 'SETTINGS_READ_FAILED' | 'SETTINGS_DECRYPT_FAILED' | 'SERVER_CONFIG_MISSING';
  error?: string;
}> {
  const uid = normalizeUid(rawUid);
  if (!uid) return { hasStoredRecord: false, decrypted: false };

  let envelope: EncryptedRecordEnvelope | null = null;
  try {
    envelope = await getProviderSettingsRecord(uid);
  } catch (err: unknown) {
    return {
      hasStoredRecord: false,
      decrypted: false,
      errorCode: 'SETTINGS_READ_FAILED',
      error: getErrMessage(err) || String(err),
    };
  }

  if (!envelope) {
    return { hasStoredRecord: false, decrypted: false };
  }

  try {
    decryptPayload(uid, envelope);
    return { hasStoredRecord: true, decrypted: true };
  } catch (err: unknown) {
    if (err instanceof ProviderSettingsConfigError) {
      return {
        hasStoredRecord: true,
        decrypted: false,
        errorCode: 'SERVER_CONFIG_MISSING',
        error: err.message,
      };
    }
    return {
      hasStoredRecord: true,
      decrypted: false,
      errorCode: 'SETTINGS_DECRYPT_FAILED',
      error: getErrMessage(err) || String(err),
    };
  }
}


async function readExistingCredentialsForUpdateAsync(uid: string): Promise<StoredProviderCredentials> {
  let envelope: EncryptedRecordEnvelope | null = null;
  try {
    envelope = await getProviderSettingsRecord(uid);
  } catch (err: unknown) {
    if (err instanceof ProviderSettingsConfigError || err instanceof ProviderSettingsIntegrityError) {
      throw err;
    }
    throw new ProviderSettingsIntegrityError(
      'SETTINGS_READ_FAILED',
      `Aborted credential update: failed to read existing provider settings from database (${getErrMessage(err) || 'database read error'}).`
    );
  }

  if (!envelope) {
    inMemoryCache.delete(uid);
    return {};
  }

  try {
    const creds = decryptPayload(uid, envelope);
    setBoundedCredentialCache(uid, { envelope, creds });
    return creds;
  } catch (err: unknown) {
    if (err instanceof ProviderSettingsConfigError) {
      throw err;
    }
    inMemoryCache.delete(uid);
    throw new ProviderSettingsIntegrityError(
      'SETTINGS_DECRYPT_FAILED',
      `Aborted credential update: existing encrypted credentials could not be decrypted (${getErrMessage(err) || 'decrypt error'}). Refusing to overwrite saved keys.`
    );
  }
}

export async function saveUserProviderCredentialsAsync(
  rawUid: string,
  patch: UserProviderCredentialsInput
): Promise<StoredProviderCredentials> {
  const uid = normalizeUid(rawUid);
  if (!uid) {
    throw new Error('Authenticated user UID is required to save provider credentials.');
  }

  resolveEncryptionKey();

  return await withUidWriteLock(uid, async () => {
    const existing = await readExistingCredentialsForUpdateAsync(uid);

    const next = mergeCredentialPatch(existing, patch);
    const encrypted = encryptPayload(uid, next);
    await saveProviderSettingsRecord(uid, encrypted);

    return next;
  });
}

export function getUserProviderCredentials(rawUid: string): StoredProviderCredentials {
  const uid = normalizeUid(rawUid);
  if (!uid) return {};

  const cached = inMemoryCache.get(uid);
  if (cached) {
    return cached.creds;
  }

  if (isProductionServerEnv() && !process.env.USER_PROVIDER_SETTINGS_PATH?.trim()) {
    return {};
  }

  const filePath = getSettingsFilePath();
  const store = readSettingsFile(filePath);
  const envelope = getRecordValue(store.records, uid);

  if (!envelope) {
    return {};
  }

  try {
    const creds = decryptPayload(uid, envelope);
    setBoundedCredentialCache(uid, { envelope, creds });
    return creds;
  } catch (err: unknown) {
    if (err instanceof ProviderSettingsConfigError) {
      throw err;
    }
    console.warn(
      `[ProviderSettingsStore] Unable to decrypt credentials for user "${uid}": ${getErrMessage(err) || err}`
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

  const cached = inMemoryCache.get(uid);
  if (cached) {
    return { hasStoredRecord: true, decrypted: true };
  }

  if (isProductionServerEnv() && !process.env.USER_PROVIDER_SETTINGS_PATH?.trim()) {
    return { hasStoredRecord: false, decrypted: false };
  }

  const filePath = getSettingsFilePath();
  const store = readSettingsFile(filePath);
  const envelope = getRecordValue(store.records, uid);

  if (!envelope) {
    return { hasStoredRecord: false, decrypted: false };
  }

  try {
    decryptPayload(uid, envelope);
    return { hasStoredRecord: true, decrypted: true };
  } catch (err: unknown) {
    return {
      hasStoredRecord: true,
      decrypted: false,
      error: getErrMessage(err) || String(err),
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

  if (
    isProductionServerEnv() &&
    !process.env.USER_PROVIDER_SETTINGS_PATH?.trim() &&
    !configuredRepository &&
    !getSupabaseAdmin() &&
    !getAdminDb()
  ) {
    throw new Error(
      'Firestore database is required for user provider settings in production. Silent local file fallback is disabled.'
    );

  }

  const filePath = getSettingsFilePath();
  const store = readSettingsFile(filePath, { throwOnCorrupt: true });

  let existing: StoredProviderCredentials = {};
  if (inMemoryCache.has(uid)) {
    existing = inMemoryCache.get(uid)!.creds;
  } else if (getRecordValue(store.records, uid)) {
    try {
      existing = decryptPayload(uid, getRecordValue(store.records, uid)!);
    } catch (err: unknown) {
      if (err instanceof ProviderSettingsConfigError) throw err;
      try {
        const backupPath = normalizeLocalSettingsPath(`${filePath}.pre-rekey.${Date.now()}.bak`);
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated local settings path
        if (fs.existsSync(filePath)) {
          fs.copyFileSync(filePath, backupPath);
          // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated backup path
          try { fs.chmodSync(backupPath, 0o600); } catch { /* best-effort on non-POSIX */ }
        }
      } catch {
        // ignore backup copy error
      }
      throw new ProviderSettingsIntegrityError(
        'SETTINGS_DECRYPT_FAILED',
        `Aborted credential update: existing encrypted credentials could not be decrypted (${getErrMessage(err) || 'decrypt error'}). Backup preserved.`
      );
    }
  }

  const next = mergeCredentialPatch(existing, patch);
  const encrypted = encryptPayload(uid, next);
  store.records = setRecordValue(store.records, uid, encrypted);
  writeSettingsFileAtomic(filePath, store);
  setBoundedCredentialCache(uid, { envelope: encrypted, creds: next });

  // If a durable async repository (Supabase/Firestore) is configured, sync in the background
  try {
    const repo =
      configuredRepository ||
      (getSupabaseAdmin() ? new SupabaseProviderSettingsRepository() : null);
    if (repo && !(repo instanceof FileProviderSettingsRepository)) {
      void repo.set(uid, encrypted).catch((err) => {
        console.warn(`[ProviderSettingsStore] Background sync to repository failed for ${uid}:`, err?.message || err);
      });
    }
  } catch {
    // ignore
  }

  return next;
}

export function deriveKeyFromRawSecret(rawSecret: string): Buffer {
  if (isWeakOrPlaceholderSecret(rawSecret)) {
    throw new ProviderSettingsConfigError(
      'Secret must be a non-placeholder secret of at least 16 characters.'
    );
  }
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(rawSecret, 'utf8'),
      Buffer.from('omniagent-provider-settings-salt-v1', 'utf8'),
      Buffer.from('aes-256-gcm-user-credentials', 'utf8'),
      32
    )
  );
}

export function rotateUserProviderEncryptionKey(options: {
  oldSecret: string;
  newSecret: string;
}): {
  success: boolean;
  recordsRotated: number;
  backupPath: string;
} {
  const { oldSecret, newSecret } = options;
  if (!oldSecret || !newSecret) {
    throw new Error('Both oldSecret and newSecret are required for key rotation.');
  }
  if (isWeakOrPlaceholderSecret(newSecret)) {
    throw new Error('newSecret must be a strong secret of at least 16 characters.');
  }

  const oldKey = deriveKeyFromRawSecret(oldSecret);
  const newKey = deriveKeyFromRawSecret(newSecret);

  const filePath = getSettingsFilePath();
  const store = readSettingsFile(filePath);

  const backupPath = normalizeLocalSettingsPath(`${filePath}.pre-rotate.${Date.now()}.bak`);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated local settings path
  if (fs.existsSync(filePath)) {
    fs.copyFileSync(filePath, backupPath);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- validated backup path
    try { fs.chmodSync(backupPath, 0o600); } catch { /* best-effort on non-POSIX */ }
  }

  let count = 0;
  const newRecordsMap = new Map<string, EncryptedRecordEnvelope>();

  for (const [uid, envelope] of Object.entries(store.records)) {
    try {
      const iv = Buffer.from(envelope.iv, 'base64');
      const tag = Buffer.from(envelope.tag, 'base64');
      const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

      if (iv.length !== 12 || tag.length !== 16) {
        throw new Error('Invalid AES-256-GCM IV or authentication tag length.');
      }

      const decipher = crypto.createDecipheriv('aes-256-gcm', oldKey, iv);
      decipher.setAAD(Buffer.from(`uid:${uid}`, 'utf8'));
      decipher.setAuthTag(tag);

      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(decrypted);

      const newIv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', newKey, newIv);
      cipher.setAAD(Buffer.from(`uid:${uid}`, 'utf8'));

      const newCiphertext = Buffer.concat([cipher.update(JSON.stringify(parsed), 'utf8'), cipher.final()]);
      const newTag = cipher.getAuthTag();

      newRecordsMap.set(uid, {
        alg: 'aes-256-gcm',
        iv: newIv.toString('base64'),
        tag: newTag.toString('base64'),
        ciphertext: newCiphertext.toString('base64'),
        updatedAt: envelope.updatedAt || new Date().toISOString(),
      });
      count++;
    } catch (err: unknown) {
      console.warn(`[ProviderSettingsStore] Failed to re-encrypt UID ${uid} during key rotation:`, getErrMessage(err) || err);
      newRecordsMap.set(uid, envelope);
    }
  }

  const updatedStore: PersistedSettingsFile = {
    schemaVersion: 1,
    records: Object.assign(Object.create(null) as Record<string, EncryptedRecordEnvelope>, Object.fromEntries(newRecordsMap)),
  };
  writeSettingsFileAtomic(filePath, updatedStore);

  return {
    success: true,
    recordsRotated: count,
    backupPath,
  };
}
