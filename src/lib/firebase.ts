/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { initializeApp, getApps, getApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  type Auth,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { isCapacitorOrAndroidWebView } from './apiBase';

export const FIREBASE_UNCONFIGURED_MESSAGE =
  'अभी लॉगिन सेवा कॉन्फ़िगर नहीं है — आप गेस्ट मोड में जारी रख सकते हैं (Login service is not configured yet — you can continue in Guest Mode).';

function isPlaceholderConfigValue(val: unknown): boolean {
  if (typeof val !== 'string') return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  return (
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'none' ||
    lower.includes('placeholder') ||
    lower.includes('your_') ||
    lower.includes('your-') ||
    lower.includes('changeme') ||
    lower.includes('remixed-project-id') ||
    lower.endsWith('_here') ||
    /^<[^>]+>$/.test(trimmed)
  );
}

export interface FirebaseConfigValidationResult {
  valid: boolean;
  missingFields: string[];
  reason: string | null;
}

export function validateFirebaseConfig(cfg: Partial<FirebaseOptions> | null | undefined): FirebaseConfigValidationResult {
  if (!cfg || typeof cfg !== 'object') {
    return {
      valid: false,
      missingFields: ['apiKey', 'authDomain', 'projectId', 'appId'],
      reason: FIREBASE_UNCONFIGURED_MESSAGE,
    };
  }
  const requiredFields: Array<keyof FirebaseOptions> = ['apiKey', 'authDomain', 'projectId', 'appId'];
  const missingFields = requiredFields.filter((key) =>
    isPlaceholderConfigValue(Object.getOwnPropertyDescriptor(cfg, key)?.value)
  );
  if (missingFields.length > 0) {
    return {
      valid: false,
      missingFields,
      reason: FIREBASE_UNCONFIGURED_MESSAGE,
    };
  }
  return { valid: true, missingFields: [], reason: null };
}

const configValidation = validateFirebaseConfig(firebaseConfig as FirebaseOptions);
export const isFirebaseConfigured: boolean = configValidation.valid;
export const firebaseConfigError: string | null = configValidation.reason;

function createAppInstance(): FirebaseApp | null {
  if (!isFirebaseConfigured) return null;
  try {
    return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  } catch {
    return null;
  }
}

const app = createAppInstance();

export function createSafeAuthInstance(firebaseApp: FirebaseApp | null): Auth | null {
  if (!firebaseApp) return null;
  try {
    // CRITICAL: Always supply browserPopupRedirectResolver when using initializeAuth
    // with explicit persistence so getRedirectResult / signInWithPopup / signInWithRedirect
    // never throw Firebase: Error (auth/argument-error).
    return initializeAuth(firebaseApp, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, inMemoryPersistence],
      ...(typeof window !== 'undefined' ? { popupRedirectResolver: browserPopupRedirectResolver } : {}),
    });
  } catch {
    try {
      return getAuth(firebaseApp);
    } catch {
      return null;
    }
  }
}

export const auth = createSafeAuthInstance(app) as Auth;
export const isFirebaseAuthReady: boolean = Boolean(isFirebaseConfigured && auth);
export const googleAuthProvider = new GoogleAuthProvider();
// Keep public app sign-in strictly limited to basic identity scopes (profile + email).
// Google Workspace restricted scopes are requested separately in src/lib/googleDocs.ts.
googleAuthProvider.addScope('profile');
googleAuthProvider.addScope('email');
// Always show the Google account chooser so users can freely pick or switch Gmail IDs.
googleAuthProvider.setCustomParameters({
  prompt: 'select_account',
});

const customDatabaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

function createFirestoreInstance(): Firestore | null {
  if (!app) return null;
  try {
    const cacheSettings = {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
        cacheSizeBytes: 50 * 1024 * 1024, // 50 MB multi-tab persistent cache
      }),
    };
    return customDatabaseId
      ? initializeFirestore(app, cacheSettings, customDatabaseId)
      : initializeFirestore(app, cacheSettings);
  } catch {
    try {
      return customDatabaseId ? getFirestore(app, customDatabaseId) : getFirestore(app);
    } catch {
      return null;
    }
  }
}

export const db = createFirestoreInstance() as Firestore;

export const TATTVA_FIREBASE_AUTH_STATE_EVENT = 'tattva:firebase-auth-state';

export interface FirebaseAuthIssueState {
  code: string;
  message: string;
  requiresReauth: boolean;
  timestamp: string;
}

export type ClientErrorCategory =
  | 'OK'
  | 'FIREBASE_AUTH_ERROR'
  | 'ADMIN_ACCESS_REQUIRED'
  | 'MISSING_PROVIDER_API_KEY'
  | 'INVALID_PROVIDER_API_KEY'
  | 'EXPIRED_PROVIDER_API_KEY'
  | 'PROVIDER_QUOTA_EXCEEDED'
  | 'PROVIDER_SERVER_ERROR'
  | 'NETWORK_CONNECTION_ERROR'
  | 'SERVER_CONFIG_MISSING';

export function emitFirebaseAuthIssue(issue: FirebaseAuthIssueState | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(TATTVA_FIREBASE_AUTH_STATE_EVENT, { detail: issue }));
  } catch {
    // ignore dispatch errors in constrained environments
  }
}

export interface MappedFirebaseAuthError {
  code: string;
  message: string;
  isCancelled: boolean;
  isPopupBlocked: boolean;
  isUnauthorizedDomain: boolean;
}

export function mapFirebaseAuthError(err: unknown): MappedFirebaseAuthError {
  const errObj = err && typeof err === 'object' ? (err as { code?: unknown; message?: unknown }) : null;
  const code = String(errObj?.code || '').trim();
  const rawMsg = String(errObj?.message || (err instanceof Error ? err.message : err) || '').trim();
  const lower = `${code} ${rawMsg}`.toLowerCase();
  const currentHost =
    typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : '';

  if (code === 'auth/popup-blocked' || lower.includes('popup-blocked')) {
    return {
      code: code || 'auth/popup-blocked',
      message:
        'ब्राउज़र या ऐप व्यू ने Google लॉगिन पॉपअप ब्लॉक कर दिया है। कृपया पॉपअप की अनुमति दें या नीचे दिए "Redirect से लॉगिन करें" विकल्प का उपयोग करें।',
      isCancelled: false,
      isPopupBlocked: true,
      isUnauthorizedDomain: false,
    };
  }

  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    lower.includes('popup-closed-by-user') ||
    lower.includes('cancelled-popup-request')
  ) {
    return {
      code: code || 'auth/popup-closed-by-user',
      message:
        'लॉगिन विंडो पूरी होने से पहले बंद हो गई। आप दोबारा प्रयास कर सकते हैं या नीचे "Redirect से लॉगिन करें" चुन सकते हैं।',
      isCancelled: true,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (code === 'auth/unauthorized-domain' || lower.includes('unauthorized-domain')) {
    return {
      code: code || 'auth/unauthorized-domain',
      message: currentHost
        ? `यह डोमेन (${currentHost}) Firebase Authentication में अधिकृत (Authorized Domains) में सूचीबद्ध नहीं है। एडमिन कृपया Firebase Console -> Authentication -> Settings -> Authorized domains में "${currentHost}" जोड़ें, या तब तक ईमेल/पासवर्ड व अतिथि मोड उपयोग करें।`
        : 'यह डोमेन Firebase Authorized Domains में सूचीबद्ध नहीं है। कृपया Firebase Console में डोमेन जोड़ें।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: true,
    };
  }

  if (code === 'auth/account-exists-with-different-credential') {
    return {
      code,
      message:
        'यह ईमेल पता पहले से किसी अन्य साइन-इन तरीके (जैसे ईमेल/पासवर्ड या GitHub) से पंजीकृत है। कृपया उसी तरीके से साइन इन करें।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (
    code === 'auth/operation-not-allowed' ||
    code === 'auth/operation-not-supported-in-this-environment'
  ) {
    const inWebView = isCapacitorOrAndroidWebView();
    return {
      code,
      message: inWebView
        ? code === 'auth/operation-not-supported-in-this-environment'
          ? 'Android WebView में यह साइन-इन तरीका समर्थित नहीं है। कृपया Email / Password से लॉगिन करें।'
          : 'यह साइन-इन तरीका अभी Firebase Console में सक्रिय नहीं है। APK में तुरंत लॉगिन के लिए Firebase Console → Authentication → Sign-in method में Email/Password चालू करें।'
        : 'यह साइन-इन प्रदाता अभी Firebase Console में सक्रिय नहीं है। कृपया Firebase Console → Authentication → Sign-in method में इस तरीके (Email/Password या Google) को सक्रिय करें या एडमिन से संपर्क करें।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return {
      code,
      message: 'ईमेल या पासवर्ड गलत है। कृपया विवरण जांचें या "पासवर्ड भूल गए?" का उपयोग करें।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (code === 'auth/email-already-in-use') {
    return {
      code,
      message: 'यह ईमेल पहले से पंजीकृत है। कृपया "साइन इन" टैब से लॉगिन करें।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (code === 'auth/weak-password') {
    return {
      code,
      message: 'पासवर्ड बहुत कमजोर है। कृपया कम से कम 6 अक्षरों का मजबूत पासवर्ड चुनें।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (code === 'auth/invalid-email') {
    return {
      code,
      message: 'कृपया एक मान्य ईमेल पता दर्ज करें (उदा. name@gmail.com)।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (code === 'auth/user-disabled') {
    return {
      code,
      message: 'यह उपयोगकर्ता खाता अक्षम (disabled) किया गया है। सहायता के लिए एडमिन से संपर्क करें।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (code === 'auth/too-many-requests') {
    return {
      code,
      message: 'बहुत अधिक असफल प्रयास हुए हैं। कृपया कुछ मिनट बाद पुनः प्रयास करें।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (code === 'auth/network-request-failed' || lower.includes('network-request-failed')) {
    return {
      code: code || 'auth/network-request-failed',
      message: 'नेटवर्क त्रुटि: इंटरनेट कनेक्शन या थर्ड-पार्टी कुकी सेटिंग्स जांचें और पुनः प्रयास करें।',
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (lower.includes('access_denied')) {
    return {
      code: code || 'access_denied',
      message:
        'Google अनुमति अस्वीकृत हुई (access_denied)। यदि आप कोई नया Gmail उपयोग कर रहे हैं और Google Workspace ऐप टेस्टिंग मोड में है, तो भी मुख्य ऐप साइन-इन सामान्य रूप से काम करेगा।',
      isCancelled: true,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  if (code === 'auth/argument-error' || lower.includes('argument-error')) {
    return {
      code: 'auth/argument-error',
      message: FIREBASE_UNCONFIGURED_MESSAGE,
      isCancelled: false,
      isPopupBlocked: false,
      isUnauthorizedDomain: false,
    };
  }

  return {
    code: code || 'auth/unknown',
    message: rawMsg || 'प्रमाणीकरण में अप्रत्याशित त्रुटि हुई। कृपया पुनः प्रयास करें।',
    isCancelled: false,
    isPopupBlocked: false,
    isUnauthorizedDomain: false,
  };
}

export const toSafeIsoHeader = (val: unknown): string => {
  if (typeof val !== 'string') return '';
  return Array.from(val).filter((c) => c.charCodeAt(0) <= 255).join('').trim();
};

export const toSafeCredentialHeader = (val: unknown): string => {
  if (typeof val !== 'string') return '';
  const raw = val.trim();
  if (!raw) return '';
  if (raw.includes('•') || /\*{3,}/.test(raw)) return '';
  const lower = raw.toLowerCase();
  if (
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'none' ||
    raw.startsWith('[REDACTED') ||
    lower.includes('placeholder') ||
    lower.includes('changeme') ||
    lower.includes('your_') ||
    lower.endsWith('_here') ||
    /^<[^>]+>$/.test(raw)
  ) {
    return '';
  }
  return Array.from(raw)
    .filter((c) => {
      const code = c.charCodeAt(0);
      return code >= 33 && code <= 126;
    })
    .join('');
};

function decodeJwtExpSeconds(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const jsonStr = typeof atob === 'function'
      ? atob(b64 + pad)
      : Buffer.from(b64 + pad, 'base64').toString('utf8');
    const payload = JSON.parse(jsonStr);
    return typeof payload?.exp === 'number' ? payload.exp : null;
  } catch {
    return null;
  }
}

export function isJwtExpiringSoon(token: string, bufferSeconds = 300): boolean {
  const exp = decodeJwtExpSeconds(token);
  if (!exp) return false;
  return exp * 1000 - Date.now() <= bufferSeconds * 1000;
}

export async function getFirebaseAuthHeaders(
  options: { forceRefresh?: boolean } = {}
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    return headers;
  }

  try {
    let token = await currentUser.getIdToken(Boolean(options.forceRefresh));
    if (!options.forceRefresh && token && isJwtExpiringSoon(token, 300)) {
      token = await currentUser.getIdToken(true);
    }
    const safeToken = toSafeIsoHeader(token);
    if (safeToken) {
      headers['Authorization'] = `Bearer ${safeToken}`;
      emitFirebaseAuthIssue(null);
    }
  } catch (err: unknown) {
    const code = String(
      (err && typeof err === 'object' && 'code' in err ? (err as { code?: unknown }).code : undefined) ||
        'FIREBASE_TOKEN_REFRESH_FAILED'
    );
    const fatalReauth =
      code.includes('user-token-expired') ||
      code.includes('id-token-revoked') ||
      code.includes('user-disabled') ||
      code.includes('requires-recent-login');
    emitFirebaseAuthIssue({
      code,
      message: fatalReauth
        ? 'Your Firebase session has expired or been revoked. Please sign in again.'
        : 'Unable to refresh Firebase session token. Check connection or sign in again.',
      requiresReauth: fatalReauth,
      timestamp: new Date().toISOString(),
    });
  }

  return headers;
}

export interface AuthenticatedFetchInit extends RequestInit {
  skipAuthRetry?: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Reliable authenticated fetch wrapper:
 * 1. Retrieves fresh Firebase ID token (proactively refreshing if expiring within 5 minutes).
 * 2. Retries once with force-refreshed token ONLY on HTTP 401 FIREBASE_AUTH_ERROR.
 * 3. Never confuses upstream provider API key 401s with Firebase authentication failures.
 */
export async function authenticatedFetch(
  input: RequestInfo | URL,
  init: AuthenticatedFetchInit = {}
): Promise<Response> {
  const { skipAuthRetry = false, fetchImpl, ...restInit } = init;
  const rawFetch = fetchImpl || fetch.bind(globalThis);

  const buildHeaders = async (forceRefresh: boolean): Promise<Headers> => {
    const merged = new Headers(
      restInit.headers || (input instanceof Request ? input.headers : undefined)
    );
    const authHeaders = await getFirebaseAuthHeaders({ forceRefresh });
    if (authHeaders['Authorization']) {
      merged.set('Authorization', authHeaders['Authorization']);
    }
    return merged;
  };

  const initialHeaders = await buildHeaders(false);
  const res = await rawFetch(input, { ...restInit, headers: initialHeaders });

  if (res.status !== 401 || skipAuthRetry) {
    return res;
  }

  interface FirebaseAuthErrorPayload {
    errorCategory?: string;
    tokenRefreshable?: boolean;
    errorCode?: string;
    error?: string;
    requiresReauth?: boolean;
  }
  let errPayload: FirebaseAuthErrorPayload | null = null;
  try {
    errPayload = (await res.clone().json()) as FirebaseAuthErrorPayload | null;
  } catch {
    errPayload = null;
  }

  // Never refresh Firebase tokens or raise Firebase auth banners on provider API key errors
  const isFirebaseAuthError = errPayload?.errorCategory === 'FIREBASE_AUTH_ERROR';
  if (!isFirebaseAuthError) {
    return res;
  }

  const canRefresh = Boolean(auth?.currentUser) && errPayload?.tokenRefreshable !== false;
  if (canRefresh) {
    const refreshedHeaders = await buildHeaders(true);
    if (refreshedHeaders.has('Authorization')) {
      const retryRes = await rawFetch(input, { ...restInit, headers: refreshedHeaders });
      if (retryRes.status !== 401) {
        emitFirebaseAuthIssue(null);
        return retryRes;
      }
      try {
        const retryPayload = await retryRes.clone().json();
        if (retryPayload?.errorCategory === 'FIREBASE_AUTH_ERROR') {
          emitFirebaseAuthIssue({
            code: retryPayload.errorCode || 'FIREBASE_TOKEN_INVALID',
            message: retryPayload.error || 'Firebase session expired or invalid. Please sign in again.',
            requiresReauth: Boolean(retryPayload.requiresReauth ?? true),
            timestamp: new Date().toISOString(),
          });
        }
      } catch {
        // ignore parse failure
      }
      return retryRes;
    }
  }

  emitFirebaseAuthIssue({
    code: errPayload?.errorCode || 'FIREBASE_TOKEN_MISSING',
    message: errPayload?.error || 'Firebase authentication required. Please sign in again.',
    requiresReauth: Boolean(errPayload?.requiresReauth ?? true),
    timestamp: new Date().toISOString(),
  });

  return res;
}

export function classifyClientApiFailure(
  status: number | undefined,
  payload: unknown,
  rawError?: unknown
): { category: ClientErrorCategory; message: string; isFirebaseAuthError: boolean } {
  const p =
    payload && typeof payload === 'object'
      ? (payload as { errorCategory?: string; errorCode?: string; error?: unknown; message?: unknown })
      : null;
  const backendCat = p?.errorCategory as ClientErrorCategory | undefined;
  const msg = String(
    p?.error ||
      p?.message ||
      (rawError instanceof Error ? rawError.message : rawError || '')
  ).trim();

  if (backendCat === 'FIREBASE_AUTH_ERROR') {
    return {
      category: 'FIREBASE_AUTH_ERROR',
      message: msg || 'Firebase authentication error. Please refresh your session or sign in again.',
      isFirebaseAuthError: true,
    };
  }

  if (backendCat === 'ADMIN_ACCESS_REQUIRED' || (status === 403 && p?.errorCode === 'ADMIN_FORBIDDEN')) {
    return {
      category: 'ADMIN_ACCESS_REQUIRED',
      message: msg || 'Administrator access is required for system-wide diagnostics.',
      isFirebaseAuthError: false,
    };
  }

  if (
    backendCat === 'MISSING_PROVIDER_API_KEY' ||
    backendCat === 'INVALID_PROVIDER_API_KEY' ||
    backendCat === 'EXPIRED_PROVIDER_API_KEY' ||
    backendCat === 'PROVIDER_QUOTA_EXCEEDED' ||
    backendCat === 'PROVIDER_SERVER_ERROR' ||
    backendCat === 'NETWORK_CONNECTION_ERROR' ||
    backendCat === 'SERVER_CONFIG_MISSING'
  ) {
    return {
      category: backendCat,
      message: msg || backendCat,
      isFirebaseAuthError: false,
    };
  }

  const lower = msg.toLowerCase();
  if (lower.includes('timeout') || lower.includes('network') || lower.includes('failed to fetch') || lower.includes('abort')) {
    return {
      category: 'NETWORK_CONNECTION_ERROR',
      message: msg || 'Network connection error while contacting server.',
      isFirebaseAuthError: false,
    };
  }
  if (status === 429 || lower.includes('quota') || lower.includes('rate limit')) {
    return {
      category: 'PROVIDER_QUOTA_EXCEEDED',
      message: msg || 'Provider quota exceeded.',
      isFirebaseAuthError: false,
    };
  }
  if (status === 401 || status === 403 || lower.includes('api key')) {
    return {
      category: lower.includes('expired') ? 'EXPIRED_PROVIDER_API_KEY' : 'INVALID_PROVIDER_API_KEY',
      message: msg || 'Invalid provider API key.',
      isFirebaseAuthError: false,
    };
  }

  return {
    category: 'PROVIDER_SERVER_ERROR',
    message: msg || (status ? `Server returned HTTP ${status}` : 'Provider error'),
    isFirebaseAuthError: false,
  };
}

export default app;
