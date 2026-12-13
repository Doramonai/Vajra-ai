// Safe localStorage and sessionStorage wrappers with automatic JSON handling and in-memory fallback
// for restricted sandboxed iframes, private browsing modes, or QuotaExceededError scenarios.

const memoryLocalStore = new Map<string, string>();
const memorySessionStore = new Map<string, string>();

function serializeStorageValue(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

export function safeStorageGet(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const val = window.localStorage.getItem(key);
      if (val !== null) return val;
    }
  } catch {
    // Fallback to in-memory map when storage is blocked
  }
  return memoryLocalStore.has(key) ? memoryLocalStore.get(key)! : null;
}

export function safeStorageGetJson<T>(key: string, fallback: T): T {
  const raw = safeStorageGet(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function safeStorageSet(key: string, value: unknown): boolean {
  const serialized = serializeStorageValue(value);
  memoryLocalStore.set(key, serialized);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, serialized);
      return true;
    }
  } catch {
    // Kept safely in memory fallback
  }
  return false;
}

export function safeStorageRemove(key: string): void {
  memoryLocalStore.delete(key);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore restricted storage error
  }
}

export function safeSessionGet(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const val = window.sessionStorage.getItem(key);
      if (val !== null) return val;
    }
  } catch {
    // Fallback to in-memory map
  }
  return memorySessionStore.has(key) ? memorySessionStore.get(key)! : null;
}

export function safeSessionSet(key: string, value: unknown): boolean {
  const serialized = serializeStorageValue(value);
  memorySessionStore.set(key, serialized);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(key, serialized);
      return true;
    }
  } catch {
    // Kept safely in memory fallback
  }
  return false;
}

export function safeSessionRemove(key: string): void {
  memorySessionStore.delete(key);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore restricted storage error
  }
}
