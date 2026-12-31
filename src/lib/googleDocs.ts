import {
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import { auth } from './firebase';

export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/presentations',
  'https://www.googleapis.com/auth/forms.body',
  'https://www.googleapis.com/auth/forms.responses.readonly',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/classroom.courses.readonly',
  'https://www.googleapis.com/auth/classroom.coursework.me.readonly',
  'https://www.googleapis.com/auth/classroom.announcements.readonly',
  'https://www.googleapis.com/auth/classroom.rosters.readonly',
];

export const GOOGLE_DOCS_SCOPES = GOOGLE_WORKSPACE_SCOPES;

const provider = new GoogleAuthProvider();
GOOGLE_WORKSPACE_SCOPES.forEach((scope) => {
  provider.addScope(scope);
});

// Prompt account selection so fresh OAuth access token with granted scopes is issued
provider.setCustomParameters({
  prompt: 'select_account',
});

export const WORKSPACE_SESSION_STORAGE_KEY = 'tattva_google_workspace_session_v1';
export const WORKSPACE_TOKEN_TTL_MS = 50 * 60 * 1000; // Strict 50-minute expiry

export interface WorkspaceOAuthSession {
  token: string;
  expiresAt: number;
  email?: string | null;
  uid?: string | null;
}

const LEGACY_TOKEN_KEYS = [
  'tattva_google_oauth_token',
  'tattva_google_classroom_token',
  'clerk_google_oauth_token',
  'tattva_google_user_email',
];

function purgeLegacyLocalTokens() {
  if (typeof window === 'undefined') return;
  try {
    for (const key of LEGACY_TOKEN_KEYS) {
      window.localStorage?.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

purgeLegacyLocalTokens();

let isSigningIn = false;
let inFlightSignInPromise: Promise<{ user: User; accessToken: string } | null> | null = null;
let cachedAccessToken: string | null = null;
let cachedSession: WorkspaceOAuthSession | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;

// Multi-component broadcast listener for instant cross-feature token sharing
type AuthSubscriber = (token: string | null, user: User | null) => void;
const authSubscribers = new Set<AuthSubscriber>();

const notifyAuthSubscribers = (token: string | null, user: User | null) => {
  authSubscribers.forEach((cb) => {
    try {
      cb(token, user);
    } catch (err) {
      console.error('[Auth Broadcaster] Callback error:', err);
    }
  });
};

function clearExpiryTimer() {
  if (expiryTimer !== null) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
}

function removeStoredWorkspaceSession() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(WORKSPACE_SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function scheduleExpiryTimer(expiresAt: number) {
  clearExpiryTimer();
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) return;
  // Clamp timer delay to max 32-bit timeout safely
  const delay = Math.min(remaining, WORKSPACE_TOKEN_TTL_MS);
  expiryTimer = setTimeout(() => {
    clearWorkspaceSession();
  }, delay);
}

/**
 * Reads and validates the Workspace OAuth session from sessionStorage.
 * Enforces the strict 50-minute expiry window and purges expired/corrupt entries immediately.
 */
export function readWorkspaceSession(now: number = Date.now()): WorkspaceOAuthSession | null {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage?.getItem(WORKSPACE_SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WorkspaceOAuthSession> | null;
        if (
          parsed &&
          typeof parsed.token === 'string' &&
          parsed.token.trim().length > 0 &&
          typeof parsed.expiresAt === 'number' &&
          Number.isFinite(parsed.expiresAt)
        ) {
          // Enforce strict upper bound so stored TTL never exceeds 50 minutes
          const maxAllowedExpiry = now + WORKSPACE_TOKEN_TTL_MS;
          const effectiveExpiry = Math.min(parsed.expiresAt, maxAllowedExpiry);
          const activeFirebaseUid = auth.currentUser?.uid || null;
          const uidMatchesActiveUser =
            !activeFirebaseUid || !parsed.uid || parsed.uid === activeFirebaseUid;
          if (effectiveExpiry > now && uidMatchesActiveUser) {
            const validSession: WorkspaceOAuthSession = {
              token: parsed.token,
              expiresAt: effectiveExpiry,
              email: typeof parsed.email === 'string' ? parsed.email : null,
              uid: typeof parsed.uid === 'string' ? parsed.uid : null,
            };
            cachedSession = validSession;
            cachedAccessToken = validSession.token;
            scheduleExpiryTimer(validSession.expiresAt);
            return validSession;
          }
        }
        // Expired, cross-user mismatched, or malformed entry — purge immediately
        removeStoredWorkspaceSession();
        cachedSession = null;
        cachedAccessToken = null;
        clearExpiryTimer();
        return null;
      }
    } catch {
      removeStoredWorkspaceSession();
    }
  }

  // Fallback for non-window environments or memory-hydrated tests
  const activeFirebaseUid = auth.currentUser?.uid || null;
  const cachedUidValid = !activeFirebaseUid || !cachedSession?.uid || cachedSession.uid === activeFirebaseUid;
  if (cachedSession && cachedSession.token && cachedSession.expiresAt > now && cachedUidValid) {
    return cachedSession;
  }
  cachedSession = null;
  cachedAccessToken = null;
  clearExpiryTimer();
  return null;
}

export function persistWorkspaceSession(
  token: string,
  user?: { email?: string | null; uid?: string | null } | null,
  ttlMs: number = WORKSPACE_TOKEN_TTL_MS
): WorkspaceOAuthSession {
  const safeTtl = Math.min(Math.max(1, ttlMs), WORKSPACE_TOKEN_TTL_MS);
  const session: WorkspaceOAuthSession = {
    token,
    expiresAt: Date.now() + safeTtl,
    email: user?.email ?? auth.currentUser?.email ?? null,
    uid: user?.uid ?? auth.currentUser?.uid ?? null,
  };
  cachedSession = session;
  cachedAccessToken = token;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage?.setItem(WORKSPACE_SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // ignore storage quota errors; in-memory session remains active
    }
  }
  scheduleExpiryTimer(session.expiresAt);
  return session;
}

export function clearWorkspaceSession(userOverride?: User | null): void {
  const hadSession = Boolean(cachedAccessToken || cachedSession);
  clearExpiryTimer();
  cachedAccessToken = null;
  cachedSession = null;
  removeStoredWorkspaceSession();
  purgeLegacyLocalTokens();
  if (hadSession || userOverride !== undefined) {
    notifyAuthSubscribers(null, userOverride !== undefined ? userOverride : auth.currentUser);
  }
}

export function getWorkspaceSessionInfo(): WorkspaceOAuthSession | null {
  return readWorkspaceSession();
}

function getAccessTokenSync(): string | null {
  const wasCached = Boolean(cachedAccessToken);
  const session = readWorkspaceSession();
  if (!session) {
    if (wasCached) {
      notifyAuthSubscribers(null, auth.currentUser);
    }
    return null;
  }
  return session.token;
}

// Hydrate cached token from sessionStorage on module load
readWorkspaceSession();

export const subscribeToAuth = (callback: AuthSubscriber): (() => void) => {
  authSubscribers.add(callback);
  callback(getAccessTokenSync(), auth.currentUser);
  return () => {
    authSubscribers.delete(callback);
  };
};

export const setInMemoryAccessToken = (token: string | null, user?: User | null) => {
  if (token && token.trim()) {
    const session = persistWorkspaceSession(token, user ?? auth.currentUser);
    notifyAuthSubscribers(session.token, user ?? auth.currentUser);
  } else {
    clearWorkspaceSession(user !== undefined ? user : auth.currentUser);
  }
};

let lastObservedFirebaseUid: string | null = auth.currentUser?.uid || null;

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    const nextUid = user?.uid || null;
    if (lastObservedFirebaseUid && nextUid !== lastObservedFirebaseUid) {
      clearWorkspaceSession(user);
    }
    lastObservedFirebaseUid = nextUid;

    const validToken = getAccessTokenSync();
    if (user) {
      if (validToken) {
        if (onAuthSuccess) onAuthSuccess(user, validToken);
        notifyAuthSubscribers(validToken, user);
      } else if (!isSigningIn) {
        if (onAuthFailure) onAuthFailure();
        notifyAuthSubscribers(null, user);
      }
    } else if (validToken && !cachedSession?.uid) {
      // Preserve UID-unbound guest Workspace token during hydration
      notifyAuthSubscribers(validToken, null);
    } else if (!isSigningIn) {
      if (validToken && cachedSession?.uid) {
        clearWorkspaceSession(null);
      }
      if (onAuthFailure) onAuthFailure();
      notifyAuthSubscribers(null, null);
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
  if (inFlightSignInPromise) {
    return inFlightSignInPromise;
  }

  inFlightSignInPromise = (async () => {
    try {
      isSigningIn = true;
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Google साइन-इन से एक्सेस टोकन प्राप्त नहीं हो सका। कृपया पुनः प्रयास करें।');
      }

      const session = persistWorkspaceSession(credential.accessToken, result.user);
      notifyAuthSubscribers(session.token, result.user);
      return { user: result.user, accessToken: session.token };
    } catch (error: unknown) {
      console.error('Google Workspace Sign-in error:', error);
      const errObj = error && typeof error === 'object' ? (error as { code?: unknown; message?: unknown }) : null;
      const code = String(errObj?.code || '');
      const msg = String(errObj?.message || code || '');
      const lower = `${code} ${msg}`.toLowerCase();
      if (lower.includes('popup-blocked')) {
        throw new Error('ब्राउज़र ने Google Workspace साइन-इन पॉपअप ब्लॉक कर दिया है। कृपया पॉपअप की अनुमति दें और पुनः प्रयास करें।');
      }
      if (lower.includes('popup-closed-by-user') || lower.includes('cancelled-popup-request')) {
        throw new Error('साइन-इन प्रक्रिया रद्द कर दी गई। जारी रखने के लिए कृपया पुनः साइन इन करें।');
      }
      if (lower.includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location?.hostname : '';
        throw new Error(`यह डोमेन (${host}) Firebase Authorized Domains में सूचीबद्ध नहीं है। कृपया एडमिन से डोमेन जोड़ने को कहें।`);
      }
      if (lower.includes('access_denied') || lower.includes('admin_policy_enforced')) {
        throw new Error(
          'Google Workspace अनुमति अस्वीकृत हुई (OAuth Testing / Admin Policy)। मुख्य ऐप AI चैट आपके Gmail से सामान्य रूप से चलता रहेगा; Workspace APIs के लिए इस Gmail को Google Cloud OAuth Test Users में जोड़ना आवश्यक है।'
        );
      }
      throw error;
    } finally {
      isSigningIn = false;
      inFlightSignInPromise = null;
    }
  })();

  return inFlightSignInPromise;
};

export const getAccessToken = async (): Promise<string | null> => {
  return getAccessTokenSync();
};

export const disconnectWorkspace = async () => {
  clearWorkspaceSession();
};

// Keep logout alias for Workspace managers — disconnects Workspace OAuth only without logging out main app
export const logout = disconnectWorkspace;


export interface GoogleDocItem {
  id: string;
  name: string;
  modifiedTime: string;
  webViewLink?: string;
  iconLink?: string;
  owners?: Array<{ displayName: string; emailAddress: string }>;
}

/**
 * List Google Docs files using the Google Drive v3 API.
 */
export async function listGoogleDocs(token: string): Promise<GoogleDocItem[]> {
  const query = encodeURIComponent("mimeType = 'application/vnd.google-apps.document' and trashed = false");
  const fields = encodeURIComponent('files(id, name, modifiedTime, webViewLink, iconLink, owners)');
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&orderBy=modifiedTime desc&pageSize=25`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Workspace सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Google Docs सूची प्राप्त करने में त्रुटि (${res.status})`);
  }

  const data = await res.json();
  return Array.isArray(data.files) ? data.files : [];
}

/**
 * Fetch a single document's content using the Google Docs v1 API.
 */
export async function getGoogleDocContent(token: string, documentId: string): Promise<{
  title: string;
  bodyText: string;
  documentId: string;
}> {
  const url = `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Docs सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Failed to fetch document content (${res.status})`);
  }

  const doc = await res.json();
  const textParts: string[] = [];

  if (doc.body?.content) {
    for (const structuralElement of doc.body.content) {
      if (structuralElement.paragraph?.elements) {
        for (const elem of structuralElement.paragraph.elements) {
          if (elem.textRun?.content) {
            textParts.push(elem.textRun.content);
          }
        }
      }
    }
  }

  return {
    title: doc.title || 'Untitled Document',
    bodyText: textParts.join(''),
    documentId: doc.documentId,
  };
}

/**
 * Create a new Google Doc with title and optional initial content.
 */
export async function createGoogleDoc(
  token: string,
  title: string,
  content?: string
): Promise<{ documentId: string; title: string; webViewLink?: string }> {
  // Step 1: Create the blank document
  const createRes = await fetch('https://docs.googleapis.com/v1/documents', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title: title.trim() || 'तत्व AI Document' }),
  });

  if (createRes.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Docs सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!createRes.ok) {
    const errData = await createRes.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Failed to create document (${createRes.status})`);
  }

  const newDoc = await createRes.json();
  const documentId = newDoc.documentId;

  // Step 2: If initial content provided, batchUpdate to insert text
  if (content && content.trim()) {
    try {
      const insertRes = await fetch(`https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: content.trim() + '\n\n— Generated by तत्त्व AI (OmniAgent 2.0)',
              },
            },
          ],
        }),
      });
      if (insertRes.status === 401) {
        setInMemoryAccessToken(null);
      }
    } catch (insertErr) {
      console.warn('Document created but failed to insert content:', insertErr);
    }
  }

  return {
    documentId,
    title: newDoc.title || title,
    webViewLink: `https://docs.google.com/document/d/${documentId}/edit`,
  };
}

/**
 * Delete a Google Doc via Google Drive v3 API.
 * Caller MUST present a confirmation modal before invoking this.
 */
export async function deleteGoogleDoc(token: string, documentId: string): Promise<void> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(documentId)}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Docs सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok && res.status !== 204 && res.status !== 404) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Failed to delete document (${res.status})`);
  }
}
