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

// Purge any legacy persisted OAuth tokens from browser storage on startup
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('tattva_google_oauth_token');
    localStorage.removeItem('tattva_google_classroom_token');
    localStorage.removeItem('clerk_google_oauth_token');
    localStorage.removeItem('tattva_google_user_email');
  } catch {
    // ignore storage errors
  }
}

let isSigningIn = false;
// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

// Multi-component broadcast listener for instant in-memory cross-feature token sharing
type AuthSubscriber = (token: string | null, user: User | null) => void;
const authSubscribers = new Set<AuthSubscriber>();

export const subscribeToAuth = (callback: AuthSubscriber): (() => void) => {
  authSubscribers.add(callback);
  callback(cachedAccessToken, auth.currentUser);
  return () => {
    authSubscribers.delete(callback);
  };
};

const notifyAuthSubscribers = (token: string | null, user: User | null) => {
  authSubscribers.forEach((cb) => {
    try {
      cb(token, user);
    } catch (err) {
      console.error('[Auth Broadcaster] Callback error:', err);
    }
  });
};

export const setInMemoryAccessToken = (token: string | null, user?: User | null) => {
  cachedAccessToken = token;
  notifyAuthSubscribers(cachedAccessToken, user ?? auth.currentUser);
};

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
        notifyAuthSubscribers(cachedAccessToken, user);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        if (onAuthFailure) onAuthFailure();
        notifyAuthSubscribers(null, user);
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
      notifyAuthSubscribers(null, null);
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google साइन-इन से एक्सेस टोकन प्राप्त नहीं हो सका। कृपया पुनः प्रयास करें।');
    }

    cachedAccessToken = credential.accessToken;
    notifyAuthSubscribers(cachedAccessToken, result.user);
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (error: any) {
    console.error('Google Workspace Sign-in error:', error);
    const msg = String(error?.message || error?.code || '');
    if (msg.includes('popup-blocked')) {
      throw new Error('ब्राउज़र ने साइन-इन पॉपअप ब्लॉक कर दिया है। कृपया पॉपअप की अनुमति दें और पुनः प्रयास करें।');
    }
    if (msg.includes('popup-closed-by-user') || msg.includes('cancelled-popup-request')) {
      throw new Error('साइन-इन प्रक्रिया रद्द कर दी गई। जारी रखने के लिए कृपया पुनः साइन इन करें।');
    }
    throw error;
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const logout = async () => {
  await auth.signOut().catch(() => {});
  cachedAccessToken = null;
  notifyAuthSubscribers(null, null);
};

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
  const url = `https://docs.googleapis.com/v1/documents/${documentId}`;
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
      await fetch(`https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`, {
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
  const url = `https://www.googleapis.com/drive/v3/files/${documentId}`;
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
