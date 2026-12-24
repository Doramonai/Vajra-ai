/**
 * Zero-Knowledge Client-Side Encrypted Vault (.tattva.enc)
 * Uses WebCrypto PBKDF2-SHA256 + AES-256-GCM so user chat backups & notes
 * never expose plaintext to servers or third parties.
 */

import type { ChatSession } from '../types';

export interface VaultPayload {
  version: 1;
  appName: string;
  exportedAt: string;
  sessions: ChatSession[];
  writingStyleCard?: string;
}

export interface EncryptedVaultEnvelope {
  format: 'tattva-vault-v1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt: string;
  iv: string;
  ciphertext: string;
  exportedAt: string;
}

const PBKDF2_ITERATIONS = 210_000;

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('इस ब्राउज़र में WebCrypto एन्क्रिप्शन उपलब्ध नहीं है।');
  }
  return subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesGcmKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptVaultPayload(
  payload: VaultPayload,
  password: string
): Promise<EncryptedVaultEnvelope> {
  const cleanPwd = String(password || '');
  if (cleanPwd.length < 6) {
    throw new Error('कृपया कम से कम 6 अक्षरों का सुरक्षित पासवर्ड दर्ज करें।');
  }
  const subtle = getSubtleCrypto();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesGcmKey(cleanPwd, salt, PBKDF2_ITERATIONS);

  const serialized = JSON.stringify(payload);
  assertVaultSize(serialized);
  const plaintext = new TextEncoder().encode(serialized);
  const encryptedBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plaintext
  );

  return {
    format: 'tattva-vault-v1',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
    exportedAt: payload.exportedAt || new Date().toISOString(),
  };
}

export const MAX_VAULT_PAYLOAD_BYTES = 25 * 1024 * 1024; // 25 MB cap

export function assertVaultSize(value: unknown): void {
  let serialized: string;
  if (typeof value === 'string') {
    serialized = value;
  } else {
    try {
      serialized = JSON.stringify(value);
    } catch {
      throw new Error('Vault payload cannot be serialized cleanly.');
    }
  }

  if (typeof serialized !== 'string') {
    throw new Error('Vault payload is empty or invalid.');
  }

  const byteLength = Buffer
    ? Buffer.byteLength(serialized, 'utf8')
    : new TextEncoder().encode(serialized).byteLength;

  if (byteLength > MAX_VAULT_PAYLOAD_BYTES) {
    throw new Error(
      'Vault payload exceeds the maximum allowed size of 25 MB.'
    );
  }
}

export function assertVaultPayloadSize(input: unknown): void {
  assertVaultSize(input);
}

function stripDangerousObjectKeys(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map(stripDangerousObjectKeys);
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = stripDangerousObjectKeys(v);
    }
    return out;
  }
  return val;
}

export async function decryptVaultPayload(
  rawEnvelope: string | EncryptedVaultEnvelope,
  password: string
): Promise<VaultPayload> {
  const cleanPwd = String(password || '');
  if (!cleanPwd) {
    throw new Error('वॉल्ट अनलॉक करने के लिए पासवर्ड आवश्यक है।');
  }

  let envelope: EncryptedVaultEnvelope;
  if (typeof rawEnvelope === 'string') {
    assertVaultSize(rawEnvelope);
    try {
      envelope = JSON.parse(rawEnvelope) as EncryptedVaultEnvelope;
    } catch {
      throw new Error('Invalid encrypted vault JSON.');
    }
  } else if (rawEnvelope && typeof rawEnvelope === 'object') {
    assertVaultSize(rawEnvelope);
    envelope = rawEnvelope;
  } else {
    throw new Error('यह मान्य तत्व एन्क्रिप्टेड वॉल्ट फ़ाइल नहीं है।');
  }

  if (
    !envelope ||
    typeof envelope !== 'object' ||
    envelope.format !== 'tattva-vault-v1' ||
    envelope.cipher !== 'AES-256-GCM' ||
    envelope.kdf !== 'PBKDF2-SHA256' ||
    typeof envelope.salt !== 'string' ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.ciphertext !== 'string'
  ) {
    throw new Error('यह मान्य तत्व एन्क्रिप्टेड वॉल्ट फ़ाइल नहीं है।');
  }

  const iterations = Number(envelope.iterations);
  if (!Number.isFinite(iterations) || iterations < 100_000 || iterations > 2_000_000) {
    throw new Error('अमान्य PBKDF2 पुनरावृत्ति (iterations) पैरामीटर - न्यूनतम 100,000 आवश्यक है।');
  }

  const subtle = getSubtleCrypto();
  let salt: Uint8Array;
  let iv: Uint8Array;
  let cipherBytes: Uint8Array;
  try {
    salt = base64ToBytes(envelope.salt);
    iv = base64ToBytes(envelope.iv);
    cipherBytes = base64ToBytes(envelope.ciphertext);
  } catch {
    throw new Error('वॉल्ट फ़ाइल की बाइनरी एन्कोडिंग क्षतिग्रस्त है।');
  }

  if (salt.length !== 16) {
    throw new Error('अमान्य salt लंबाई (16 बाइट्स आवश्यक है)।');
  }
  if (iv.length !== 12) {
    throw new Error('अमान्य IV लंबाई (12 बाइट्स AES-GCM आवश्यक है)।');
  }
  if (cipherBytes.length < 16 || cipherBytes.byteLength > MAX_VAULT_PAYLOAD_BYTES + 1024) {
    throw new Error('अमान्य सिफरटेक्स्ट (GCM ऑथ टैग मौजूद नहीं है या आकार सीमा से अधिक है)।');
  }

  const key = await deriveAesGcmKey(cleanPwd, salt, iterations);

  let decryptedBuf: ArrayBuffer;
  try {
    decryptedBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      cipherBytes as BufferSource
    );
  } catch {
    throw new Error('गलत पासवर्ड या वॉल्ट फ़ाइल क्षतिग्रस्त है।');
  }

  if (decryptedBuf.byteLength > MAX_VAULT_PAYLOAD_BYTES) {
    throw new Error('Vault payload exceeds the maximum allowed size of 25 MB.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(decryptedBuf));
  } catch {
    throw new Error('डिक्रिप्टेड डेटा अमान्य JSON प्रारूप में है।');
  }

  const parsedObj =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;

  if (!parsedObj || parsedObj.version !== 1 || !Array.isArray(parsedObj.sessions)) {
    throw new Error('डिक्रिप्टेड डेटा में मान्य तत्व v1 चैट सत्र नहीं मिले।');
  }

  // Prevent prototype pollution
  const cleanSessions = parsedObj.sessions
    .filter(
      (s): s is Record<string, unknown> =>
        Boolean(s && typeof s === 'object' && typeof (s as { id?: unknown }).id === 'string')
    )
    .map((s) => stripDangerousObjectKeys(s) as ChatSession);

  return {
    version: 1,
    appName: typeof parsedObj.appName === 'string' ? parsedObj.appName : 'Tattva AI',
    exportedAt: typeof parsedObj.exportedAt === 'string' ? parsedObj.exportedAt : new Date().toISOString(),
    sessions: cleanSessions,
    writingStyleCard: typeof parsedObj.writingStyleCard === 'string' ? parsedObj.writingStyleCard : undefined,
  };
}
