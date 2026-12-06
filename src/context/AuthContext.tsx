import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  User as FirebaseUser,
  GoogleAuthProvider,
  signInWithPopup,
  GithubAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  onAuthStateChanged,
  onIdTokenChanged,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { auth, googleAuthProvider, db, getFirebaseAuthHeaders } from '../lib/firebase';
import { setInMemoryAccessToken } from '../lib/googleDocs';
import { doc, setDoc, getDocFromServer, enableNetwork, disableNetwork } from 'firebase/firestore';

export interface AppUser {
  id: string;
  email: string | null;
  displayName: string | null;
  photoUrl: string | null;
  provider: 'google' | 'github' | 'email' | 'guest';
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
  continueAsGuest: () => void;
  signInWithGoogle: () => Promise<AppUser>;
  signInWithGithub: () => Promise<AppUser>;
  signInWithEmail: (email: string, pass: string) => Promise<AppUser>;
  signUpWithEmail: (email: string, pass: string, name?: string) => Promise<AppUser>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  getAuthHeaders: () => Record<string, string>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const LOCAL_STORAGE_USER_KEY = 'tattva_authenticated_user';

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

  // Clean up legacy tokens, verify Firestore connection, and attach Firebase ID Token to /api/* calls
  useEffect(() => {
    try {
      localStorage.removeItem('mitra_clerk_token');
      localStorage.removeItem('clerk_google_oauth_token');
    } catch {
      // ignore storage errors
    }

    async function testConnection() {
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
        const isBackendApi =
          urlStr.startsWith('/api/') ||
          (typeof window !== 'undefined' && urlStr.startsWith(`${window.location.origin}/api/`));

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
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-user-id': appUser.id,
      };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      // 1. Sync to Chroma Vector DB users collection via server endpoint
      await fetch('/api/users/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          uid: appUser.id,
          email: appUser.email || '',
          displayName: appUser.displayName || '',
          photoUrl: appUser.photoUrl || '',
        }),
      }).catch(() => {});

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

  // 1. Persistence-Check Effect: Validates Firebase session token upon app startup without delaying initial load
  useEffect(() => {
    let isMounted = true;

    const performPersistenceCheck = async () => {
      try {
        const currentUser = auth.currentUser;
        if (currentUser) {
          const freshToken = await currentUser.getIdToken(false);
          if (isMounted) setIdToken(freshToken);
        }
      } catch (err) {
        console.info('[Persistence-Check] Token validation completed with notice:', err);
      } finally {
        if (isMounted) {
          setPersistenceChecked(true);
        }
      }
    };

    performPersistenceCheck();

    return () => {
      isMounted = false;
    };
  }, []);

  // 2. Keep live Firebase ID token refreshed for authenticated backend API requests
  useEffect(() => {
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

  // 3. Listen for Firebase Auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser: FirebaseUser | null) => {
      if (fbUser) {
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
        };

        const token = await fbUser.getIdToken().catch(() => null);
        setIdToken(token);
        setUser(appUser);
        localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
        syncUserToDatabase(appUser, token);
      } else {
        setIdToken(null);
        // If not signed into Firebase, keep local user only if explicitly marked as guest
        setUser((prev) => {
          if (prev && prev.provider !== 'guest') {
            localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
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

  // Google OAuth Sign In via Built-In Firebase Auth
  const signInWithGoogle = async (): Promise<AppUser> => {
    setIsLoading(true);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const fbUser = result.user;
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        setInMemoryAccessToken(credential.accessToken, fbUser);
      }
      const token = await fbUser.getIdToken().catch(() => null);
      setIdToken(token);

      const appUser: AppUser = {
        id: fbUser.uid,
        email: fbUser.email,
        displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'Google User',
        photoUrl: fbUser.photoURL,
        provider: 'google',
      };
      setUser(appUser);
      localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
      await syncUserToDatabase(appUser, token);
      return appUser;
    } finally {
      setIsLoading(false);
    }
  };

  // GitHub OAuth Sign In via Built-In Firebase Auth
  const signInWithGithub = async (): Promise<AppUser> => {
    setIsLoading(true);
    try {
      const githubProvider = new GithubAuthProvider();
      const result = await signInWithPopup(auth, githubProvider);
      const fbUser = result.user;
      const token = await fbUser.getIdToken().catch(() => null);
      setIdToken(token);

      const appUser: AppUser = {
        id: fbUser.uid,
        email: fbUser.email,
        displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'GitHub User',
        photoUrl: fbUser.photoURL,
        provider: 'github',
      };
      setUser(appUser);
      localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
      await syncUserToDatabase(appUser, token);
      return appUser;
    } finally {
      setIsLoading(false);
    }
  };

  // Email & Password Sign In
  const signInWithEmail = async (email: string, pass: string): Promise<AppUser> => {
    setIsLoading(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), pass);
      const fbUser = cred.user;
      const token = await fbUser.getIdToken().catch(() => null);
      setIdToken(token);

      const appUser: AppUser = {
        id: fbUser.uid,
        email: fbUser.email,
        displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'User',
        photoUrl: fbUser.photoURL,
        provider: 'email',
      };
      setUser(appUser);
      localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
      await syncUserToDatabase(appUser, token);
      return appUser;
    } finally {
      setIsLoading(false);
    }
  };

  // Email & Password Sign Up
  const signUpWithEmail = async (email: string, pass: string, name?: string): Promise<AppUser> => {
    setIsLoading(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), pass);
      const fbUser = cred.user;
      if (name && name.trim()) {
        await updateProfile(fbUser, { displayName: name.trim() });
      }
      const token = await fbUser.getIdToken().catch(() => null);
      setIdToken(token);

      const appUser: AppUser = {
        id: fbUser.uid,
        email: fbUser.email,
        displayName: name?.trim() || fbUser.email?.split('@')[0] || 'User',
        photoUrl: fbUser.photoURL,
        provider: 'email',
      };
      setUser(appUser);
      localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(appUser));
      await syncUserToDatabase(appUser, token);
      return appUser;
    } finally {
      setIsLoading(false);
    }
  };

  // Password Reset
  const resetPassword = async (email: string): Promise<void> => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  // Secure Sign Out
  const signOut = async () => {
    setIsLoading(true);
    try {
      await firebaseSignOut(auth).catch(() => {});
      setIdToken(null);
      setUser(null);
      setInMemoryAccessToken(null, null);
      localStorage.removeItem(LOCAL_STORAGE_USER_KEY);
      localStorage.removeItem('tattva_google_oauth_token');
    } finally {
      setIsLoading(false);
    }
  };

  // Request Headers for API communication ensuring user isolation with Firebase ID Token
  const getAuthHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {
      'x-user-id': user?.id || 'anonymous',
    };
    if (user?.email) {
      headers['x-user-email'] = user.email;
    }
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
        continueAsGuest,
        signInWithGoogle,
        signInWithGithub,
        signInWithEmail,
        signUpWithEmail,
        resetPassword,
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
