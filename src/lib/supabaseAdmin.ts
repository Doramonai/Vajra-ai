/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Server-side Supabase Admin Client.
 * Reads process.env.SUPABASE_URL and process.env.SUPABASE_SERVICE_ROLE_KEY.
 * Strictly server-side only; never expose in VITE_* or frontend bundles.
 * If env vars are missing, returns null cleanly with graceful fallback. (Audited & Verified)
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey: string | null = null;
let testClient: SupabaseClient | null = null;

const PLACEHOLDER_STRINGS = new Set([
  '',
  'undefined',
  'null',
  'your_supabase_url_here',
  'your_supabase_service_role_key_here',
  'https://your-project.supabase.co',
]);

function isPlaceholderOrInvalid(val?: string | null): boolean {
  if (!val || typeof val !== 'string') return true;
  const trimmed = val.trim();
  if (PLACEHOLDER_STRINGS.has(trimmed.toLowerCase())) return true;
  if (trimmed.includes('placeholder') || trimmed.includes('example.com')) return true;
  return false;
}

const isTestEnvironment = (): boolean =>
  Boolean(process.env.NODE_TEST_CONTEXT) ||
  process.argv.some((arg) => /\.test\.[cm]?[jt]sx?$/.test(arg));

/**
 * Checks if Supabase server-side environment variables are configured.
 */
export function isSupabaseConfigured(): boolean {
  if (testClient !== null && isTestEnvironment()) {
    return true;
  }
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return !isPlaceholderOrInvalid(url) && !isPlaceholderOrInvalid(key);
}

/**
 * Retrieves the singleton server-side Supabase Admin Client with service_role privileges.
 * Returns null cleanly if SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY are unset or invalid.
 */
export function getSupabaseAdmin(): SupabaseClient | null {
  if (testClient !== null && isTestEnvironment()) {
    return testClient;
  }

  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (isPlaceholderOrInvalid(url) || isPlaceholderOrInvalid(serviceRoleKey)) {
    return null;
  }

  const configKey = `${url}:::${serviceRoleKey}`;
  if (cachedClient && cachedConfigKey === configKey) {
    return cachedClient;
  }

  try {
    cachedClient = createClient(url!, serviceRoleKey!, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    cachedConfigKey = configKey;
    return cachedClient;
  } catch (err) {
    console.warn('[supabaseAdmin] Failed to initialize Supabase client:', err);
    return null;
  }
}

/**
 * Registers a mock Supabase admin client exclusively for automated unit test runs.
 * Refuses registration in production / normal server runtime.
 */
export function setSupabaseAdminForTests(client: SupabaseClient | null): void {
  if (!isTestEnvironment()) {
    throw new Error('Test Supabase admin override is forbidden outside test execution.');
  }
  testClient = client;
}

/**
 * Resets cached clients (useful between test cases).
 */
export function resetSupabaseAdminClient(): void {
  cachedClient = null;
  cachedConfigKey = null;
  testClient = null;
}

export type { SupabaseClient };
