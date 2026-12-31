import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { getErrorCode, getErrorMessage } from '../utils/errorHelpers.ts';

const adminApp = !getApps().length
  ? initializeApp({
      projectId: firebaseConfig.projectId,
    })
  : getApp();

export const adminAuth = getAuth(adminApp);

const customDatabaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

let defaultAdminDb: Firestore | null = null;
try {
  defaultAdminDb =
    customDatabaseId && customDatabaseId !== '(default)'
      ? getFirestore(adminApp, customDatabaseId)
      : getFirestore(adminApp);
} catch {
  defaultAdminDb = null;
}

let testAdminDb: Firestore | null = null;

export const adminDb = defaultAdminDb;

export function isFirestoreRuntimeConfigured(): boolean {
  if (testAdminDb !== null && isTestEnvironment()) {
    return true;
  }
  if (String(process.env.FORCE_FIRESTORE_SETTINGS || '').trim().toLowerCase() === 'true') {
    return true;
  }
  if (process.env.FIRESTORE_EMULATOR_HOST?.trim()) {
    return true;
  }
  if (isTestEnvironment()) {
    return false;
  }
  if (
    process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
    process.env.FIREBASE_SERVICE_ACCOUNT?.trim() ||
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim() ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON?.trim()
  ) {
    return true;
  }
  const kService = String(process.env.K_SERVICE || '').trim();
  if (kService && !kService.startsWith('ais-dev-')) {
    return true;
  }
  return Boolean(
    process.env.CLOUD_RUN_JOB?.trim() ||
      process.env.FUNCTION_TARGET?.trim() ||
      process.env.GAE_APPLICATION?.trim()
  );
}

export function getAdminDb(): Firestore | null {
  if (testAdminDb !== null && isTestEnvironment()) {
    return testAdminDb;
  }
  if (!isFirestoreRuntimeConfigured()) {
    return null;
  }
  return defaultAdminDb;
}

export function setAdminDbForTests(mockDb: Firestore | unknown): void {
  if (!isTestEnvironment()) {
    throw new Error('Test adminDb override is forbidden outside test execution.');
  }
  testAdminDb = mockDb as Firestore | null;
}

export interface VerifiedFirebaseToken {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  claims: Record<string, unknown>;
}

type TokenVerifierFn = (
  token: string,
  options?: { checkRevoked?: boolean }
) => Promise<VerifiedFirebaseToken>;

let testTokenVerifier: TokenVerifierFn | null = null;
let warnedRevocationIamFallback = false;

const isTestEnvironment = (): boolean =>
  Boolean(process.env.NODE_TEST_CONTEXT) ||
  process.argv.some((arg) => /\.test\.[cm]?[jt]sx?$/.test(arg));

/**
 * Registers an isolated Firebase ID-token verifier exclusively inside automated test runs.
 * Refuses registration in production / normal server runtime.
 */
export function setFirebaseTokenVerifierForTests(verifier: TokenVerifierFn | null): void {
  if (!isTestEnvironment()) {
    throw new Error('Test Firebase verifier override is forbidden outside test execution.');
  }
  testTokenVerifier = verifier;
}

function mapDecodedToken(decoded: DecodedIdToken): VerifiedFirebaseToken {
  if (!decoded || typeof decoded.uid !== 'string' || !decoded.uid.trim()) {
    throw new Error('Token missing valid uid claim');
  }
  return {
    uid: decoded.uid.trim(),
    email: typeof decoded.email === 'string' && decoded.email.trim() ? decoded.email.trim() : null,
    emailVerified: Boolean(decoded.email_verified),
    claims: decoded as Record<string, unknown>,
  };
}

export type FirebaseAuthErrorCode =
  | 'FIREBASE_TOKEN_MISSING'
  | 'FIREBASE_TOKEN_EXPIRED'
  | 'FIREBASE_TOKEN_REVOKED'
  | 'FIREBASE_TOKEN_DISABLED'
  | 'FIREBASE_TOKEN_INVALID';

export class FirebaseTokenVerificationError extends Error {
  public readonly code: FirebaseAuthErrorCode;
  public readonly tokenRefreshable: boolean;
  public readonly requiresReauth: boolean;
  public readonly originalCode?: string;

  constructor(
    message: string,
    code: FirebaseAuthErrorCode,
    options: {
      tokenRefreshable?: boolean;
      requiresReauth?: boolean;
      originalCode?: string;
    } = {}
  ) {
    super(message);
    this.name = 'FirebaseTokenVerificationError';
    this.code = code;
    this.tokenRefreshable = options.tokenRefreshable ?? false;
    this.requiresReauth = options.requiresReauth ?? false;
    this.originalCode = options.originalCode;
  }
}

export function classifyFirebaseTokenError(err: unknown): {
  code: FirebaseAuthErrorCode;
  tokenRefreshable: boolean;
  requiresReauth: boolean;
  message: string;
} {
  const rawCode = getErrorCode(err) || '';
  const msg = getErrorMessage(err, '') || String(err || '');

  if (
    rawCode === 'auth/id-token-expired' ||
    msg.toLowerCase().includes('token has expired') ||
    msg.toLowerCase().includes('token is expired')
  ) {
    return {
      code: 'FIREBASE_TOKEN_EXPIRED',
      tokenRefreshable: true,
      requiresReauth: false,
      message: 'Firebase ID token has expired. A session token refresh is required.',
    };
  }

  if (
    rawCode === 'auth/id-token-revoked' ||
    msg.toLowerCase().includes('token has been revoked') ||
    msg.toLowerCase().includes('token is revoked')
  ) {
    return {
      code: 'FIREBASE_TOKEN_REVOKED',
      tokenRefreshable: false,
      requiresReauth: true,
      message: 'Firebase ID token has been revoked. Please sign in again.',
    };
  }

  if (
    rawCode === 'auth/user-disabled' ||
    msg.toLowerCase().includes('user has been disabled')
  ) {
    return {
      code: 'FIREBASE_TOKEN_DISABLED',
      tokenRefreshable: false,
      requiresReauth: true,
      message: 'User account has been disabled.',
    };
  }

  return {
    code: 'FIREBASE_TOKEN_INVALID',
    tokenRefreshable: false,
    requiresReauth: false,
    message: 'Invalid, malformed, or unverified authentication token.',
  };
}

let revocationLookupUnavailable = false;

function isRevocationLookupInfraError(code: string, msg: string): boolean {
  return (
    code === 'auth/insufficient-permission' ||
    code === 'auth/internal-error' ||
    code === 'app/invalid-credential' ||
    code === 'auth/invalid-credential' ||
    code === 'auth/project-not-found' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('insufficient-permission') ||
    msg.includes('Metadata server') ||
    msg.includes('Could not refresh access token') ||
    msg.includes('Identity Toolkit') ||
    msg.includes('identitytoolkit')
  );
}

let testAdminVerifyIdToken:
  | ((token: string, checkRevoked?: boolean) => Promise<DecodedIdToken>)
  | null = null;

/**
 * Registers a mock `adminAuth.verifyIdToken` implementation exclusively inside automated tests.
 */
export function setFirebaseAdminVerifyForTests(
  fn: ((token: string, checkRevoked?: boolean) => Promise<DecodedIdToken>) | null
): void {
  if (!isTestEnvironment()) {
    throw new Error('Test Firebase admin verify override is forbidden outside test execution.');
  }
  testAdminVerifyIdToken = fn;
  revocationLookupUnavailable = false;
  warnedRevocationIamFallback = false;
}

/**
 * Verifies a Firebase ID token via Firebase Admin SDK.
 * Rejects invalid, expired, malformed, and revoked tokens.
 */
export async function verifyFirebaseIdToken(
  rawToken: string,
  options: { checkRevoked?: boolean } = {}
): Promise<VerifiedFirebaseToken> {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token || token.length < 20 || token.length > 16384) {
    throw new FirebaseTokenVerificationError(
      'Malformed or missing authentication token',
      'FIREBASE_TOKEN_INVALID'
    );
  }

  if (testTokenVerifier && isTestEnvironment()) {
    return await testTokenVerifier(token, options);
  }

  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.K_SERVICE);
  const strictRevocation = process.env.STRICT_REVOCATION_CHECK;
  const rawFallbackEnv = process.env.ALLOW_REVOCATION_FALLBACK;

  if (isProd && rawFallbackEnv !== undefined && rawFallbackEnv !== '' && rawFallbackEnv !== 'true' && rawFallbackEnv !== 'false') {
    throw new FirebaseTokenVerificationError(
      'Invalid ALLOW_REVOCATION_FALLBACK configuration in production/Cloud Run. Must be strictly "true" or "false".',
      'FIREBASE_TOKEN_INVALID'
    );
  }

  const allowFallbackExplicit = rawFallbackEnv === 'true';
  const forbidFallbackExplicit = rawFallbackEnv === 'false';

  // In production / Cloud Run environments, never fall back to verifyIdToken(token, false) if revocation check fails
  // unless ALLOW_REVOCATION_FALLBACK === 'true' is explicitly set.
  // In non-production local dev, allow the fallback unless explicitly disabled.
  const canFallbackOnRevocationInfraError =
    strictRevocation !== 'true' &&
    !forbidFallbackExplicit &&
    (allowFallbackExplicit || !isProd);

  const checkRevoked =
    (!revocationLookupUnavailable || !canFallbackOnRevocationInfraError) &&
    (options.checkRevoked ?? (process.env.CHECK_REVOKED_TOKENS !== 'false'));

  const invokeVerifyIdToken = async (revokedFlag: boolean): Promise<DecodedIdToken> => {
    if (testAdminVerifyIdToken && isTestEnvironment()) {
      return await testAdminVerifyIdToken(token, revokedFlag);
    }
    return await adminAuth.verifyIdToken(token, revokedFlag);
  };

  try {
    const decoded = await invokeVerifyIdToken(checkRevoked);
    return mapDecodedToken(decoded);
  } catch (err: unknown) {
    const errObj = err && typeof err === 'object' ? (err as { code?: unknown; message?: unknown }) : null;
    const code = String(errObj?.code || '');
    const msg = String(errObj?.message || '');

    // Always fail closed for revoked, disabled, expired, invalid, or malformed tokens
    if (
      code === 'auth/id-token-revoked' ||
      code === 'auth/user-disabled' ||
      code === 'auth/id-token-expired' ||
      code === 'auth/invalid-id-token' ||
      code === 'auth/argument-error'
    ) {
      throw err;
    }

    const isInfraLookupError =
      checkRevoked &&
      canFallbackOnRevocationInfraError &&
      isRevocationLookupInfraError(code, msg);

    if (isInfraLookupError) {
      revocationLookupUnavailable = true;
      if (!warnedRevocationIamFallback) {
        warnedRevocationIamFallback = true;
        console.warn(
          '[Firebase Auth] Revocation lookup unavailable in current container environment; falling back to cryptographic public-key JWT verification.'
        );
      }
      const decoded = await invokeVerifyIdToken(false);
      return mapDecodedToken(decoded);
    }

    if (
      (isProd || Boolean(process.env.K_SERVICE)) &&
      checkRevoked &&
      !canFallbackOnRevocationInfraError &&
      isRevocationLookupInfraError(code, msg) &&
      !warnedRevocationIamFallback
    ) {
      warnedRevocationIamFallback = true;
      console.warn(
        '[Firebase Auth] Production / Cloud Run revocation check failed closed due to Identity Toolkit IAM/metadata lookup error. Grant roles/firebaseauth.viewer to the Cloud Run service account or explicitly set ALLOW_REVOCATION_FALLBACK=true.'
      );
    }

    throw err;
  }
}

let testSetCustomClaimsFn: ((uid: string, claims: Record<string, any>) => Promise<void>) | null = null;

export function setFirebaseCustomClaimsSetterForTests(
  fn: ((uid: string, claims: Record<string, any>) => Promise<void>) | null
): void {
  if (!isTestEnvironment()) {
    throw new Error('Test custom claims override is forbidden outside test execution.');
  }
  testSetCustomClaimsFn = fn;
}

/**
 * Sets Firebase Auth Custom User Claims (`admin`, `role`) via Firebase Admin SDK.
 * Takes effect on next ID token refresh (`getIdToken(true)`).
 */
export async function setUserAdminClaims(
  uid: string,
  claims: { admin: boolean; role?: 'admin' | 'user' | 'auditor' }
): Promise<{ uid: string; claims: Record<string, any> }> {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid || cleanUid.length > 160) {
    throw new Error('Valid target UID is required');
  }
  const normalizedClaims = {
    admin: Boolean(claims.admin),
    role: claims.role || (claims.admin ? 'admin' : 'user'),
    claimsUpdatedAt: new Date().toISOString(),
  };

  if (testSetCustomClaimsFn && isTestEnvironment()) {
    await testSetCustomClaimsFn(cleanUid, normalizedClaims);
    return { uid: cleanUid, claims: normalizedClaims };
  }

  await adminAuth.setCustomUserClaims(cleanUid, normalizedClaims);
  return { uid: cleanUid, claims: normalizedClaims };
}
