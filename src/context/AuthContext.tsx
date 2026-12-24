import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  User as FirebaseUser,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  GithubAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  onAuthStateChanged,
  onIdTokenChanged,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  auth,
  googleAuthProvider,
  db,
  isFirebaseAuthReady,
  firebaseConfigError,
  FIREBASE_UNCONFIGURED_MESSAGE,
  getFirebaseAuthHeaders,
  mapFirebaseAuthError,
  TATTVA_FIREBASE_AUTH_STATE_EVENT,
  type FirebaseAuthIssueState,
} from '../lib/firebase';
import { setInMemoryAccessToken, clearWorkspaceSession } from '../lib/googleDocs';
import { getApiBaseUrl, apiUrl, isCapacitorOrAndroidWebView, hasNativeCapacitorGooglePlugin } from '../lib/apiBase';
import { doc, setDoc, getDocFromServer } from 'firebase/firestore';

export interface AppUser {
  id: string;
  email: string | null;
  displayName: string | null;
  photoUrl: string | null;
  provider: 'google' | 'github' | 'email' | 'guest';
  emailVerified?: boolean;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

interface AuthContextType {
  user: AppUser | null;
  isLoading: boolean;
  persistenceChecked: boolean;
  isAuthenticated: boolean;
  isAuthAvailable: boolean;
  authConfigMessage: string | null;
  firebaseAuthIssue: FirebaseAuthIssueState | null;
  refreshAuthSession: (forceRefresh?: boolean) => Promise<string | null>;
  clearAuthIssue: () => void;
  continueAsGuest: () => void;
  signInWithGoogle: () => Promise<AppUser>;
  signInWithGoogleRedirect: () => Promise<void>;
  switchGoogleAccount: () => Promise<AppUser>;
  signInWithGithub: () => Promise<AppUser>;
  signInWithEmail: (email: string, pass: string) => Promise<AppUser>;
  signUpWithEmail: (email: string, pass: string, name?: string) => Promise<AppUser>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshProfileName: (name: string) => Promise<void>;
  signOut: () => Promise<void>;
  getAuthHeaders: () => Record<string, string>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const LOCAL_STORAGE_USER_KEY = 'tattva_authenticated_user';
const REDIRECT_RESULT_TIMEOUT_MS = 2500;
const NATIVE_PLUGIN_REQUIRED_CODE = 'auth/native-plugin-required';
const NATIVE_PLUGIN_MISSING_MESSAGE =
  'Android APK में Google Sign-In के लिए native Firebase Authentication plugin इंस्टॉल नहीं है (redirect WebView में hang हो जाता है)। कृपया अभी APK के अंदर Email / Password से तुरंत लॉगिन करें, या Google Sign-In के लिए लाइव वेब ऐप / PWA ब्राउज़र में खोलें।';

interface NativeGoogleSignInResult {
  credential?: {
    idToken?: string | null;
    accessToken?: string | null;
  };
  idToken?: string | null;
  accessToken?: string | null;
}

function getNativeGoogleSignInFn(): (() => Promise<NativeGoogleSignInResult>) | null {
  if (!hasNativeCapacitorGooglePlugin()) return null;
  const fn = (window as any).Capacitor?.Plugins?.FirebaseAuthentication?.signInWithGoogle;
  return typeof fn === 'function' ? fn.bind((window as any).Capacitor.Plugins.FirebaseAuthentication) : null;
}

function createNativePluginMissingError(): Error & { code?: string } {
  const err = new Error(NATIVE_PLUGIN_MISSING_MESSAGE) as Error & { code?: string };
  err.code = NATIVE_PLUGIN_REQUIRED_CODE;
  return err;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AppUser | null>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_USER_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.provider !== 'clerk') {
          return parsed;
        }
        localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
      }
    } catch {
      // fallback
    }
    return null;
  });
  const [idToken, setIdToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [persistenceChecked, setPersistenceChecked] = useState(false);
  const [firebaseAuthIssue, setFirebaseAuthIssue] = useState<FirebaseAuthIssueState | null>(null);
  const prevFirebaseUidRef = useRef<string | null>(
    user && user.provider !== 'guest' ? user.id : null
  );

  const clearAuthIssue = useCallback(() => {
    setFirebaseAuthIssue(null);
  }, []);

  const refreshAuthSession = useCallback(async (forceRefresh = true): Promise<string | null> => {
    try {
      const fbUser = auth.currentUser;
      if (!fbUser) {
        setFirebaseAuthIssue({
          code: 'FIREBASE_TOKEN_MISSING',
          message: 'No active user session found. Please sign in.',
          requiresReauth: true,
          timestamp: new Date().toISOString(),
        });
        return null;
      }
      const freshToken = await fbUser.getIdToken(forceRefresh);
      setIdToken(freshToken);
      setFirebaseAuthIssue(null);
      return freshToken;
    } catch (err: any) {
      const issue: FirebaseAuthIssueState = {
        code: err?.code || 'TOKEN_REFRESH_FAILED',
        message: err?.message || 'Failed to refresh authentication session.',
        requiresReauth: true,
        timestamp: new Date().toISOString(),
      };
      setFirebaseAuthIssue(issue);
      return null;
    }
  }, []);

  useEffect(() => {
    const handleAuthIssue = (e: Event) => {
      const customEvent = e as CustomEvent<FirebaseAuthIssueState>;
      if (customEvent?.detail) {
        setFirebaseAuthIssue(customEvent.detail);
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(TATTVA_FIREBASE_AUTH_STATE_EVENT, handleAuthIssue);
      return () => {
        window.removeEventListener(TATTVA_FIREBASE_AUTH_STATE_EVENT, handleAuthIssue);
      };
    }
    return undefined;
  }, []);

  // Clean up legacy tokens, verify Firestore connection, and attach Firebase ID Token to /api/* calls
  useEffect(() => {
    try {
      localStorage.removeItem('mitra_clerk_token');
      localStorage.removeItem('clerk_google_oauth_token');
    } catch {
      // ignore storage errors
    }

    async function testConnection() {
      if (!db || !isFirebaseAuthReady) return;
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (error) {
        if (error instanceof Error && error.message.includes('the client is offline')) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
    testConnection();

    if (typeof window !== 'undefined' && !(window as unknown as { __tattvaFirebaseFetchPatched?: boolean }).__tattvaFirebaseFetchPatched) {
      const origFetch = window.fetch.bind(window);
      (window as unknown as { __tattvaFirebaseFetchPatched?: boolean }).__tattvaFirebaseFetchPatched = true;
      const patchedFetch: typeof window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        const isBackendApi =
          urlStr.startsWith('/api/') ||
          urlStr === '/chat' ||
          urlStr.startsWith('/chat?') ||
          urlStr === '/transcribe' ||
          urlStr.startsWith('/transcribe?') ||
          urlStr === '/tts' ||
          urlStr.startsWith('/tts?') ||
          urlStr === '/tts/stream' ||
          urlStr.startsWith('/tts/stream?') ||
          urlStr.startsWith('/export/') ||
          (origin.length > 0 &&
            (urlStr.startsWith(`${origin}/api/`) ||
              urlStr === `${origin}/chat` ||
              urlStr.startsWith(`${origin}/chat?`) ||
              urlStr === `${origin}/transcribe` ||
              urlStr === `${origin}/tts` ||
              urlStr === `${origin}/tts/stream` ||
              urlStr.startsWith(`${origin}/export/`))) ||
          (getApiBaseUrl().length > 0 && urlStr.startsWith(`${getApiBaseUrl()}/`));

        if (isBackendApi) {
          try {
            const fbHeaders = await getFirebaseAuthHeaders();
            if (Object.keys(fbHeaders).length > 0) {
              const mergedHeaders = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
              for (const [k, v] of Object.entries(fbHeaders)) {
                if (v && !mergedHeaders.has(k)) {
                  mergedHeaders.set(k, v);
                }
              }
              return origFetch(input, { ...init, headers: mergedHeaders });
            }
          } catch (headerErr) {
            console.warn('[AuthContext] Header merge notice, falling back to original fetch:', headerErr);
          }
        }
        return origFetch(input, init);
      };

      try {
        const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
        if (!desc || desc.configurable) {
          Object.defineProperty(window, 'fetch', {
            value: patchedFetch,
            writable: true,
            configurable: true,
          });
        } else if (desc.writable) {
          window.fetch = patchedFetch;
        }
      } catch (err) {
        console.info('[AuthContext] Global fetch interceptor skipped (read-only Window.fetch); using explicit getFirebaseAuthHeaders().', err);
      }
    }
  }, []);

  // Sync user state with backend Chroma Vector DB and Firestore
  const syncUserToDatabase = useCallback(async (appUser: AppUser, token?: string | null) => {
    try {
      if (token) {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        // 1. Sync to Supabase / Vector DB users collection via server endpoint (bounded timeout so slow APK networks never hang login)
        const timeoutSignal =
          typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(6000)
            : undefined;
        await fetch(apiUrl('/api/users/sync'), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            email: appUser.email || '',
            displayName: appUser.displayName || '',
            photoUrl: appUser.photoUrl || '',
          }),
          ...(timeoutSignal ? { signal: timeoutSignal } : {}),
        }).catch(() => {});
      }

      // 2. Sync to Firestore user profile (Zero-Trust: only when signed into Firebase)
      if (auth.currentUser && auth.currentUser.uid === appUser.id) {
        const userPath = `users/${appUser.id}`;
        const userDocRef = doc(db, 'users', appUser.id);
        try {
          await setDoc(
            userDocRef,
            {
              uid: appUser.id,
              email: (appUser.email || '').slice(0, 320),
              displayName: (appUser.displayName || '').slice(0, 200),
              photoUrl: (appUser.photoUrl || '').slice(0, 1000),
              provider: appUser.provider,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
            handleFirestoreError(err, OperationType.WRITE, userPath);
          } else {
            console.warn('User profile Firestore sync notice:', msg);
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('"operationType"')) {
        console.error('Firestore security failure during profile sync:', msg);
      } else {
        console.warn('User profile sync notice:', err);
      }
    }
  }, []);

  // 1. Resolve OAuth redirect return & safety hydration timeout
  useEffect(() => {
    let isMounted = true;
    let redirectTimeoutId: ReturnType<typeof setTimeout> | undefined;
    const safetyTimer = setTimeout(() => {
      if (isMounted) setPersistenceChecked(true);
    }, 3500);

    const resolveRedirectAndPersistence = async () => {
      if (!isFirebaseAuthReady || !auth) {
        if (isMounted) setPersistenceChecked(true);
        return;
      }
      try {
        const timeoutPromise = new Promise<null>((resolve) => {
          redirectTimeoutId = setTimeout(() => resolve(null), REDIRECT_RESULT_TIMEOUT_MS);
        });
        const redirectPromise = getRedirectResult(auth)
          .catch((err) => {
            const mapped = mapFirebaseAuthError(err);
            // Never surface a raw auth/argument-error banner on initial page load
            if (!mapped.isCancelled && mapped.code !== 'auth/argument-error' && isMounted) {
              setFirebaseAuthIssue({
                code: mapped.code,
                message: mapped.message,
                requiresReauth: false,
                timestamp: new Date().toISOString(),
              });
            }
            return null;
          })
          .finally(() => {
            if (redirectTimeoutId !== undefined) {
              clearTimeout(redirectTimeoutId);
              redirectTimeoutId = undefined;
            }
          });

        const redirectResult = await Promise.race([redirectPromise, timeoutPromise]);
        if (redirectResult?.user && isMounted) {
          const token = await redirectResult.user.getIdToken().catch(() => null);
          if (isMounted) setIdToken(token);
        }
      } catch (err) {
        console.info('[Persistence-Check] Redirect/token check notice:', err);
      }
    };

    resolveRedirectAndPersistence();

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
      if (redirectTimeoutId !== undefined) {
        clearTimeout(redirectTimeoutId);
      }
    };
  }, []);

  // 2. Keep live Firebase ID token refreshed for authenticated backend API requests
  useEffect(() => {
    if (!isFirebaseAuthReady || !auth) return;
    const unsubscribe = onIdTokenChanged(auth, async (fbUser: FirebaseUser | null) => {
      if (fbUser) {
        try {
          const token = await fbUser.getIdToken();
          setIdToken(token);
        } catch {
          setIdToken(null);
        }
      } else {
        setIdToken(null);
      }
    });

    return () => unsubscribe();
  }, []);

  // 3. Listen for Firebase Auth state changes (including cross-account Gmail switching)
  useEffect(() => {
    if (!isFirebaseAuthReady || !auth) {
      setIsLoading(false);
      setPersistenceChecked(true);
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, async (fbUser: FirebaseUser | null) => {
      if (fbUser) {
        const prevUid = prevFirebaseUidRef.current;
        if (prevUid && prevUid !== fbUser.uid) {
          // Switching directly from Account A -> Account B: purge Account A's Workspace tokens and local caches
          clearWorkspaceSession();
          setInMemoryAccessToken(null, fbUser);
          try {
            localStorage.removeItem('tatva_ai_user_email');
            localStorage.removeItem('tatva_ai_user_name');
          } catch {
            // ignore
          }
        }
        prevFirebaseUidRef.current = fbUser.uid;

        const providerId = fbUser.providerData?.[0]?.providerId || '';
        let provider: AppUser['provider'] = 'email';
        if (providerId.includes('google')) provider = 'google';
        else if (providerId.includes('github')) provider = 'github';

        const appUser: AppUser = {
          id: fbUser.uid,
          email: fbUser.email,
          displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'User',
          photoUrl: fbUser.photoURL,
          provider,
          emailVerified: fbUser.emailVerified,
        };

        const token = await fbUser.getIdToken().catch(() => null);
        setIdToken(token);
        setUser(appUser);
        setFirebaseAuthIssue(null);
        try {
          localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
        } catch {
          // ignore
        }
        syncUserToDatabase(appUser, token);
      } else {
        prevFirebaseUidRef.current = null;
        setIdToken(null);
        // If not signed into Firebase, keep local user only if explicitly marked as guest
        setUser((prev) => {
          if (prev && prev.provider !== 'guest') {
            localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
            clearWorkspaceSession();
            return null;
          }
          return prev;
        });
      }
      setIsLoading(false);
      setPersistenceChecked(true);
    });

    return () => unsubscribe();
  }, [syncUserToDatabase]);

  // Continue as Guest Option (dev/guest fallback)
  const continueAsGuest = useCallback(() => {
    const guestUser: AppUser = {
      id: `guest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      email: null,
      displayName: 'अतिथि (Guest)',
      photoUrl: null,
      provider: 'guest',
    };
    setIdToken(null);
    setUser(guestUser);
    localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(guestUser));
  }, []);

  const buildMappedAuthError = (err: unknown): Error & { code?: string } => {
    const existingCode = String((err as { code?: string } | null)?.code || '');
    if (existingCode === NATIVE_PLUGIN_REQUIRED_CODE) {
      return err as Error & { code?: string };
    }

    const mapped = mapFirebaseAuthError(err);
    const rawCode = String(existingCode || mapped.code || '').toLowerCase();
    const rawMsg = String((err as { message?: string } | null)?.message || mapped.message || '').toLowerCase();
    const isWebViewOAuthIssue =
      isCapacitorOrAndroidWebView() ||
      rawCode.includes('popup-blocked') ||
      rawCode.includes('unauthorized-domain') ||
      rawCode.includes('operation-not-supported-in-this-environment') ||
      rawMsg.includes('disallowed_useragent') ||
      rawMsg.includes('unauthorized-domain') ||
      rawMsg.includes('popup-blocked');

    const finalMessage = isWebViewOAuthIssue
      ? `${mapped.message} — Android APK / WebView में OAuth popup अक्सर ब्लॉक होता है। कृपया Email/Password से लॉगिन करें या Firebase Console में 'localhost' को Authorized Domains में जोड़ें; या लाइव वेब ब्राउज़र / PWA में खोलें।`
      : mapped.message;

    const wrapped = new Error(finalMessage) as Error & { code?: string };
    wrapped.code = mapped.code;
    return wrapped;
  };

  // Native Capacitor Google Sign-In bridge (avoids hanging WebView redirects)
  const signInWithNativeCapacitorGoogle = async (): Promise<AppUser> => {
    if (!auth) {
      throw new Error(FIREBASE_UNCONFIGURED_MESSAGE);
    }
    const nativeSignIn = getNativeGoogleSignInFn();
    if (!nativeSignIn) {
      const missingErr = createNativePluginMissingError();
      setFirebaseAuthIssue({
        code: NATIVE_PLUGIN_REQUIRED_CODE,
        message: missingErr.message,
        requiresReauth: false,
        timestamp: new Date().toISOString(),
      });
      throw missingErr;
    }

    const prevUid = auth.currentUser?.uid || null;
    const nativeRes = await nativeSignIn();
    const idToken = nativeRes?.credential?.idToken || nativeRes?.idToken || null;
    const accessToken = nativeRes?.credential?.accessToken || nativeRes?.accessToken || undefined;
    if (!idToken && !accessToken) {
      throw new Error(
        'Native Google Sign-In से ID Token प्राप्त नहीं हुआ। कृपया Email / Password से लॉगिन करें या लाइव वेब ऐप / PWA में प्रयास करें।'
      );
    }

    const credential = GoogleAuthProvider.credential(idToken, accessToken);
    const result = await signInWithCredential(auth, credential);
    const fbUser = result.user;
    if (prevUid && prevUid !== fbUser.uid) {
      clearWorkspaceSession();
      setInMemoryAccessToken(null, fbUser);
    }
    prevFirebaseUidRef.current = fbUser.uid;
    const token = await fbUser.getIdToken().catch(() => null);
    setIdToken(token);

    const appUser: AppUser = {
      id: fbUser.uid,
      email: fbUser.email,
      displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'Google User',
      photoUrl: fbUser.photoURL,
      provider: 'google',
      emailVerified: fbUser.emailVerified,
    };
    setUser(appUser);
    setFirebaseAuthIssue(null);
    localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
    await syncUserToDatabase(appUser, token);
    return appUser;
  };

  // Google OAuth Sign In via Built-In Firebase Auth (with Account Picker enabled)
  const signInWithGoogle = async (): Promise<AppUser> => {
    if (!auth) {
      throw new Error(FIREBASE_UNCONFIGURED_MESSAGE);
    }
    setIsLoading(true);
    try {
      if (isCapacitorOrAndroidWebView()) {
        return await signInWithNativeCapacitorGoogle();
      }

      const prevUid = auth.currentUser?.uid || null;
      const result = await signInWithPopup(auth, googleAuthProvider);
      const fbUser = result.user;
      if (prevUid && prevUid !== fbUser.uid) {
        clearWorkspaceSession();
        setInMemoryAccessToken(null, fbUser);
      }
      prevFirebaseUidRef.current = fbUser.uid;
      // Basic public Google sign-in grants profile/email only — Workspace OAuth is connected separately.
      const token = await fbUser.getIdToken().catch(() => null);
      setIdToken(token);

      const appUser: AppUser = {
        id: fbUser.uid,
        email: fbUser.email,
        displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'Google User',
        photoUrl: fbUser.photoURL,
        provider: 'google',
        emailVerified: fbUser.emailVerified,
      };
      setUser(appUser);
      setFirebaseAuthIssue(null);
      localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
      await syncUserToDatabase(appUser, token);
      return appUser;
    } catch (err) {
      throw buildMappedAuthError(err);
    } finally {
      setIsLoading(false);
    }
  };

  // Switch cleanly to another Gmail account (purging previous account's Workspace tokens)
  const switchGoogleAccount = async (): Promise<AppUser> => {
    clearWorkspaceSession();
    setInMemoryAccessToken(null, null);
    return signInWithGoogle();
  };

  // Redirect fallback for iframes or mobile browsers blocking popups
  const signInWithGoogleRedirect = async (): Promise<void> => {
    if (!auth) {
      throw new Error(FIREBASE_UNCONFIGURED_MESSAGE);
    }
    setIsLoading(true);
    try {
      if (isCapacitorOrAndroidWebView()) {
        clearWorkspaceSession();
        setInMemoryAccessToken(null, null);
        await signInWithNativeCapacitorGoogle();
        setIsLoading(false);
        return;
      }

      clearWorkspaceSession();
      setInMemoryAccessToken(null, null);
      await signInWithRedirect(auth, googleAuthProvider);
    } catch (err) {
      setIsLoading(false);
      throw buildMappedAuthError(err);
    }
  };

  // GitHub OAuth Sign In via Built-In Firebase Auth
  const signInWithGithub = async (): Promise<AppUser> => {
    if (!auth) {
      throw new Error(FIREBASE_UNCONFIGURED_MESSAGE);
    }
    setIsLoading(true);
    try {
      if (isCapacitorOrAndroidWebView()) {
        const webViewErr = new Error(
          'Android APK / WebView में GitHub OAuth पॉपअप समर्थित नहीं है। कृपया Email / Password से साइन इन करें या लाइव वेब ऐप / PWA में GitHub उपयोग करें।'
        ) as Error & { code?: string };
        webViewErr.code = NATIVE_PLUGIN_REQUIRED_CODE;
        throw webViewErr;
      }

      const prevUid = auth.currentUser?.uid || null;
      const githubProvider = new GithubAuthProvider();
      const result = await signInWithPopup(auth, githubProvider);
      const fbUser = result.user;
      if (prevUid && prevUid !== fbUser.uid) {
        clearWorkspaceSession();
        setInMemoryAccessToken(null, fbUser);
      }
      prevFirebaseUidRef.current = fbUser.uid;
      const token = await fbUser.getIdToken().catch(() => null);
      setIdToken(token);

      const appUser: AppUser = {
        id: fbUser.uid,
        email: fbUser.email,
        displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'GitHub User',
        photoUrl: fbUser.photoURL,
        provider: 'github',
        emailVerified: fbUser.emailVerified,
      };
      setUser(appUser);
      setFirebaseAuthIssue(null);
      localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
      void syncUserToDatabase(appUser, token);
      return appUser;
    } catch (err) {
      throw buildMappedAuthError(err);
    } finally {
      setIsLoading(false);
    }
  };

  // Email & Password Sign In
  const signInWithEmail = async (email: string, pass: string): Promise<AppUser> => {
    if (!auth) {
      throw new Error(FIREBASE_UNCONFIGURED_MESSAGE);
    }
    setIsLoading(true);
    try {
      const prevUid = auth.currentUser?.uid || null;
      const cred = await signInWithEmailAndPassword(auth, email.trim(), pass);
      const fbUser = cred.user;
      if (prevUid && prevUid !== fbUser.uid) {
        clearWorkspaceSession();
        setInMemoryAccessToken(null, fbUser);
      }
      prevFirebaseUidRef.current = fbUser.uid;
      const token = await fbUser.getIdToken().catch(() => null);
      setIdToken(token);

      const appUser: AppUser = {
        id: fbUser.uid,
        email: fbUser.email,
        displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'User',
        photoUrl: fbUser.photoURL,
        provider: 'email',
        emailVerified: fbUser.emailVerified,
      };
      setUser(appUser);
      setFirebaseAuthIssue(null);
      localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
      void syncUserToDatabase(appUser, token);
      return appUser;
    } catch (err) {
      throw buildMappedAuthError(err);
    } finally {
      setIsLoading(false);
    }
  };

  // Email & Password Sign Up (also sends email verification link best-effort)
  const signUpWithEmail = async (email: string, pass: string, name?: string): Promise<AppUser> => {
    if (!auth) {
      throw new Error(FIREBASE_UNCONFIGURED_MESSAGE);
    }
    setIsLoading(true);
    try {
      const prevUid = auth.currentUser?.uid || null;
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), pass);
      const fbUser = cred.user;
      if (prevUid && prevUid !== fbUser.uid) {
        clearWorkspaceSession();
        setInMemoryAccessToken(null, fbUser);
      }
      prevFirebaseUidRef.current = fbUser.uid;
      if (name && name.trim()) {
        await updateProfile(fbUser, { displayName: name.trim() });
      }
      sendEmailVerification(fbUser).catch(() => {});
      const token = await fbUser.getIdToken().catch(() => null);
      setIdToken(token);

      const appUser: AppUser = {
        id: fbUser.uid,
        email: fbUser.email,
        displayName: name?.trim() || fbUser.email?.split('@')[0] || 'User',
        photoUrl: fbUser.photoURL,
        provider: 'email',
        emailVerified: fbUser.emailVerified,
      };
      setUser(appUser);
      setFirebaseAuthIssue(null);
      localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
      void syncUserToDatabase(appUser, token);
      return appUser;
    } catch (err) {
      throw buildMappedAuthError(err);
    } finally {
      setIsLoading(false);
    }
  };

  // Password Reset
  const resetPassword = async (email: string): Promise<void> => {
    if (!auth) {
      throw new Error(FIREBASE_UNCONFIGURED_MESSAGE);
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      throw buildMappedAuthError(err);
    }
  };

  // Resend Email Verification
  const resendVerificationEmail = async (): Promise<void> => {
    const fbUser = auth?.currentUser;
    if (!fbUser) {
      throw new Error('कोई सक्रिय उपयोगकर्ता लॉगिन नहीं है।');
    }
    try {
      await sendEmailVerification(fbUser);
    } catch (err) {
      throw buildMappedAuthError(err);
    }
  };

  // Update Display Name
  const refreshProfileName = async (name: string): Promise<void> => {
    const fbUser = auth?.currentUser;
    const clean = name.trim();
    if (!fbUser || !clean) return;
    await updateProfile(fbUser, { displayName: clean });
    const updatedUser: AppUser = {
      id: fbUser.uid,
      email: fbUser.email,
      displayName: clean,
      photoUrl: fbUser.photoURL,
      provider: user?.provider || 'email',
      emailVerified: fbUser.emailVerified,
    };
    setUser(updatedUser);
    localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(updatedUser));
    await syncUserToDatabase(updatedUser, idToken);
  };

  // Secure Sign Out
  const signOut = async () => {
    setIsLoading(true);
    try {
      if (auth) {
        await firebaseSignOut(auth).catch(() => {});
      }
      prevFirebaseUidRef.current = null;
      setIdToken(null);
      setUser(null);
      setFirebaseAuthIssue(null);
      clearWorkspaceSession();
      setInMemoryAccessToken(null, null);
      localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
      localStorage.removeItem('tattva_google_oauth_token');
      localStorage.removeItem('tatva_ai_user_email');
      localStorage.removeItem('tatva_ai_user_name');
    } finally {
      setIsLoading(false);
    }
  };

  // Request Headers for API communication ensuring user isolation with Firebase ID Token
  const getAuthHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    }
    return headers;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        persistenceChecked,
        isAuthenticated: Boolean(user),
        isAuthAvailable: isFirebaseAuthReady,
        authConfigMessage: isFirebaseAuthReady ? null : (firebaseConfigError || FIREBASE_UNCONFIGURED_MESSAGE),
        firebaseAuthIssue,
        refreshAuthSession,
        clearAuthIssue,
        continueAsGuest,
        signInWithGoogle,
        signInWithGoogleRedirect,
        switchGoogleAccount,
        signInWithGithub,
        signInWithEmail,
        signUpWithEmail,
        resetPassword,
        resendVerificationEmail,
        refreshProfileName,
        signOut,
        getAuthHeaders,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAppAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAppAuth must be used within an AuthProvider');
  }
  return context;
};
