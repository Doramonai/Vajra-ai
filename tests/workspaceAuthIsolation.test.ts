import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();

function createStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

test('Public Firebase login is strictly isolated from Google Workspace restricted scopes', () => {
  const firebaseSource = fs.readFileSync(path.join(ROOT, 'src/lib/firebase.ts'), 'utf8');
  assert.match(firebaseSource, /googleAuthProvider\.addScope\(['"]profile['"]\)/);
  assert.match(firebaseSource, /googleAuthProvider\.addScope\(['"]email['"]\)/);
  assert.doesNotMatch(
    firebaseSource,
    /googleapis\.com\/auth\/(gmail|drive|calendar|documents|presentations|forms|tasks|contacts|classroom)/i
  );

  const authContextSource = fs.readFileSync(path.join(ROOT, 'src/context/AuthContext.tsx'), 'utf8');
  assert.doesNotMatch(authContextSource, /GoogleAuthProvider\.credentialFromResult/);
  assert.match(authContextSource, /clearWorkspaceSession\(\)/);
});

test('Workspace OAuth session persists in sessionStorage with a strict 50-minute expiry and purges on expiry/401/disconnect', async () => {
  const sessionMock = createStorageMock();
  const localMock = createStorageMock();
  const prevWindow = (globalThis as { window?: unknown }).window;

  (globalThis as { window?: unknown }).window = {
    sessionStorage: sessionMock,
    localStorage: localMock,
  };

  try {
    const mod = await import('../src/lib/googleDocs.ts');
    assert.equal(mod.WORKSPACE_TOKEN_TTL_MS, 50 * 60 * 1000);

    // Clear first
    await mod.disconnectWorkspace();
    assert.equal(await mod.getAccessToken(), null);

    const events: Array<string | null> = [];
    const unsubscribe = mod.subscribeToAuth((token) => {
      events.push(token);
    });

    // Persist with a requested TTL exceeding 50 min -> strictly clamped to <= 50 min
    const before = Date.now();
    const session = mod.persistWorkspaceSession(
      'ya29.test-workspace-token',
      { email: 'workspace@example.com', uid: 'uid-123' },
      90 * 60 * 1000
    );

    assert.equal(session.token, 'ya29.test-workspace-token');
    assert.ok(session.expiresAt <= before + mod.WORKSPACE_TOKEN_TTL_MS + 1000);
    assert.ok(session.expiresAt > before + 49 * 60 * 1000);

    const storedRaw = sessionMock.getItem(mod.WORKSPACE_SESSION_STORAGE_KEY);
    assert.ok(storedRaw, 'Expected sessionStorage to contain Workspace session');
    assert.equal(localMock.getItem(mod.WORKSPACE_SESSION_STORAGE_KEY), null);

    // Valid before 50 minutes
    const valid = mod.readWorkspaceSession(before + 49 * 60 * 1000);
    assert.equal(valid?.token, 'ya29.test-workspace-token');

    // Automatically purged right at/after 50 minutes
    const expired = mod.readWorkspaceSession(session.expiresAt + 1);
    assert.equal(expired, null);
    assert.equal(sessionMock.getItem(mod.WORKSPACE_SESSION_STORAGE_KEY), null);

    // HTTP 401 handler (setInMemoryAccessToken(null)) purges sessionStorage and notifies subscribers
    mod.setInMemoryAccessToken('ya29.active-token', null);
    assert.equal(await mod.getAccessToken(), 'ya29.active-token');
    mod.setInMemoryAccessToken(null);
    assert.equal(await mod.getAccessToken(), null);
    assert.equal(sessionMock.getItem(mod.WORKSPACE_SESSION_STORAGE_KEY), null);
    assert.equal(events[events.length - 1], null);

    unsubscribe();
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('All Workspace libs and 8 Google*Manager components share googleDocs hub without duplicate GoogleAuthProvider popups', () => {
  const managerFiles = [
    'src/components/GoogleCalendarManager.tsx',
    'src/components/GoogleClassroomManager.tsx',
    'src/components/GoogleContactsManager.tsx',
    'src/components/GoogleDocsManager.tsx',
    'src/components/GoogleFormsManager.tsx',
    'src/components/GoogleGmailManager.tsx',
    'src/components/GoogleSlidesManager.tsx',
    'src/components/GoogleTasksManager.tsx',
  ];

  const enLocale = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n/locales/en.json'), 'utf8')) as Record<string, string>;
  assert.equal(enLocale['ws.common.connectBtn'], 'Connect Google Workspace');

  for (const relPath of managerFiles) {
    const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    assert.match(
      content,
      /Connect Google Workspace|t\(\s*['"]ws\.common\.connectBtn['"]\s*\)/,
      `${relPath} should render Connect Google Workspace CTA (literal or i18n key)`
    );
    assert.match(content, /subscribeToAuth/, `${relPath} should subscribe to shared Workspace auth`);
    assert.doesNotMatch(content, /new GoogleAuthProvider\s*\(/, `${relPath} must not create its own GoogleAuthProvider`);
  }

  const classroomLib = fs.readFileSync(path.join(ROOT, 'src/lib/googleClassroom.ts'), 'utf8');
  assert.match(classroomLib, /from '\.\/googleDocs'/);
  assert.doesNotMatch(classroomLib, /new GoogleAuthProvider\s*\(/);
});

test('Multi-Gmail account chooser and Firebase auth error mapper work for secondary Gmail logins', async () => {
  const firebaseSource = fs.readFileSync(path.join(ROOT, 'src/lib/firebase.ts'), 'utf8');
  assert.match(firebaseSource, /prompt:\s*['"]select_account['"]/);

  const { mapFirebaseAuthError } = await import('../src/lib/firebase.ts');

  const blocked = mapFirebaseAuthError({ code: 'auth/popup-blocked', message: 'Popup blocked' });
  assert.equal(blocked.isPopupBlocked, true);
  assert.match(blocked.message, /Redirect/i);

  const unauthorized = mapFirebaseAuthError({ code: 'auth/unauthorized-domain', message: 'Domain not authorized' });
  assert.equal(unauthorized.isUnauthorizedDomain, true);
  assert.match(unauthorized.message, /Authorized Domains/i);

  const conflict = mapFirebaseAuthError({ code: 'auth/account-exists-with-different-credential' });
  assert.equal(conflict.isCancelled, false);
  assert.equal(conflict.code, 'auth/account-exists-with-different-credential');

  const closed = mapFirebaseAuthError({ code: 'auth/popup-closed-by-user' });
  assert.equal(closed.isCancelled, true);
});

