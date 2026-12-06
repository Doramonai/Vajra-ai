/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
// Keep public app sign-in strictly limited to basic identity scopes (profile + email).
// Google Workspace restricted scopes are requested separately in src/lib/googleDocs.ts.
googleAuthProvider.addScope('profile');
googleAuthProvider.addScope('email');

const customDatabaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

function createFirestoreInstance(): Firestore {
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
    return customDatabaseId ? getFirestore(app, customDatabaseId) : getFirestore(app);
  }
}

export const db = createFirestoreInstance();

/**
 * Resolves fresh Firebase ID Token headers for authenticated backend API calls.
 */
export const toSafeIsoHeader = (val: unknown): string => {
  if (typeof val !== 'string') return '';
  return Array.from(val).filter((c) => c.charCodeAt(0) <= 255).join('').trim();
};

export async function getFirebaseAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const currentUser = auth.currentUser;
  if (currentUser) {
    const uid = toSafeIsoHeader(currentUser.uid);
    if (uid) headers['x-user-id'] = uid;
    const email = toSafeIsoHeader(currentUser.email);
    if (email) {
      headers['x-user-email'] = email;
    }
    try {
      const token = await currentUser.getIdToken();
      const safeToken = toSafeIsoHeader(token);
      if (safeToken) {
        headers['Authorization'] = `Bearer ${safeToken}`;
      }
    } catch {
      // Fallback safely if token refresh fails transiently
    }
  } else if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('tattva_authenticated_user');
      if (saved) {
        const parsed = JSON.parse(saved);
        const uid = toSafeIsoHeader(parsed?.id);
        const email = toSafeIsoHeader(parsed?.email);
        if (uid) headers['x-user-id'] = uid;
        if (email) headers['x-user-email'] = email;
      }
    } catch {
      // ignore storage errors
    }
  }
  return headers;
}

export default app;
