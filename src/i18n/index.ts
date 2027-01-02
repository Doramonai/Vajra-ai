/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * 2-Tier Lazy-Loaded UI Internationalization Module (`src/i18n/`)
 * - Tier 1 (36 locales): 24 Indian+En/Hinglish + 12 Top Global lazy-loaded JSON bundles (`src/i18n/locales/*.json`).
 * - Tier 2 (150+ locales): Compact catalog in `worldLanguages.ts`, translated on demand via POST /api/i18n/translate-ui
 *   and cached in localStorage keyed by `APP_UI_I18N_VERSION + langCode`.
 * - Strictly separate from Assistant Reply Language (`preferredLanguage`).
 * - Automatic English fallback (`en.json`) so no blank or undefined UI label ever renders.
 * - Dynamic `document.documentElement.lang` & `document.documentElement.dir` (`rtl` for `ar`, `ur`, `ks`, `sd`, `fa`, `he`, `ps`, etc.).
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type {
  Tier1UiLanguageCode,
  TranslationDictionary,
  TranslationKey,
  UiDirection,
  UiLanguageCode,
  UiLanguageMeta,
} from './types.ts';
import enJson from './locales/en.json';
import { WORLD_LANGUAGES, WORLD_LANGUAGES_MAP, inferLanguageDirection } from './worldLanguages.ts';
import { apiUrl } from '../lib/apiBase.ts';

export type {
  Tier1UiLanguageCode,
  TranslationDictionary,
  TranslationKey,
  UiDirection,
  UiLanguageCode,
  UiLanguageMeta,
};
export { WORLD_LANGUAGES, WORLD_LANGUAGES_MAP, inferLanguageDirection };

export const UI_LANGUAGE_STORAGE_KEY = 'omniagent_ui_language';
export const APP_UI_I18N_VERSION = 'v1';
export const UI_I18N_CACHE_PREFIX = 'omniagent_ui_i18n_';

export const UI_LANGUAGES: readonly UiLanguageMeta[] = [
  // 24 Indian + English / Hinglish (Tier 1 Lazy-Loaded JSONs)
  { code: 'en', nameEn: 'English', nameNative: 'English', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'hi', nameEn: 'Hindi', nameNative: 'हिन्दी', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'hi-Latn', nameEn: 'Hinglish', nameNative: 'Hinglish', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'as', nameEn: 'Assamese', nameNative: 'অসমীয়া', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'bn', nameEn: 'Bengali', nameNative: 'বাংলা', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'brx', nameEn: 'Bodo', nameNative: "बर'", dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'doi', nameEn: 'Dogri', nameNative: 'डोगरी', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'gu', nameEn: 'Gujarati', nameNative: 'ગુજરાતી', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'kn', nameEn: 'Kannada', nameNative: 'ಕನ್ನಡ', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'ks', nameEn: 'Kashmiri', nameNative: 'کٲشُر', dir: 'rtl', group: 'indian', tier: 1 },
  { code: 'kok', nameEn: 'Konkani', nameNative: 'कोंकणी', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'mai', nameEn: 'Maithili', nameNative: 'मैथिली', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'ml', nameEn: 'Malayalam', nameNative: 'മലയാളം', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'mni', nameEn: 'Manipuri (Meitei)', nameNative: 'ꯃꯩꯇꯩꯂꯣꯟ', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'mr', nameEn: 'Marathi', nameNative: 'मराठी', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'ne', nameEn: 'Nepali', nameNative: 'नेपाली', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'or', nameEn: 'Odia', nameNative: 'ଓଡ଼ିଆ', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'pa', nameEn: 'Punjabi', nameNative: 'ਪੰਜਾਬੀ', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'sa', nameEn: 'Sanskrit', nameNative: 'संस्कृतम्', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'sat', nameEn: 'Santali', nameNative: 'ᱥᱟᱱᱛᱟᱲᱤ', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'sd', nameEn: 'Sindhi', nameNative: 'سنڌي', dir: 'rtl', group: 'indian', tier: 1 },
  { code: 'ta', nameEn: 'Tamil', nameNative: 'தமிழ்', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'te', nameEn: 'Telugu', nameNative: 'తెలుగు', dir: 'ltr', group: 'indian', tier: 1 },
  { code: 'ur', nameEn: 'Urdu', nameNative: 'اردو', dir: 'rtl', group: 'indian', tier: 1 },
  // 12 Top Global (Tier 1 Lazy-Loaded JSONs)
  { code: 'es', nameEn: 'Spanish', nameNative: 'Español', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'fr', nameEn: 'French', nameNative: 'Français', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'de', nameEn: 'German', nameNative: 'Deutsch', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'pt', nameEn: 'Portuguese', nameNative: 'Português', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'ru', nameEn: 'Russian', nameNative: 'Русский', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'ar', nameEn: 'Arabic', nameNative: 'العربية', dir: 'rtl', group: 'global', tier: 1 },
  { code: 'zh', nameEn: 'Simplified Chinese', nameNative: '简体中文', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'ja', nameEn: 'Japanese', nameNative: '日本語', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'ko', nameEn: 'Korean', nameNative: '한국어', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'id', nameEn: 'Indonesian', nameNative: 'Bahasa Indonesia', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'tr', nameEn: 'Turkish', nameNative: 'Türkçe', dir: 'ltr', group: 'global', tier: 1 },
  { code: 'vi', nameEn: 'Vietnamese', nameNative: 'Tiếng Việt', dir: 'ltr', group: 'global', tier: 1 },
] as const;

export const ALL_UI_LANGUAGES: readonly UiLanguageMeta[] = [...UI_LANGUAGES, ...WORLD_LANGUAGES];

const EN_DICT: TranslationDictionary = enJson as TranslationDictionary;
const EN_KEYS = Object.keys(EN_DICT) as TranslationKey[];
const EN_MAP = new Map<TranslationKey, string>(
  Object.entries(EN_DICT) as Array<[TranslationKey, string]>
);

const TIER1_META_MAP = new Map<string, UiLanguageMeta>(UI_LANGUAGES.map((l) => [l.code, l]));
const ALL_META_MAP = new Map<string, UiLanguageMeta>(ALL_UI_LANGUAGES.map((l) => [l.code, l]));

type LocaleModuleImporter = () => Promise<{ default: Partial<TranslationDictionary> }>;

const TIER1_LOCALE_IMPORTERS = new Map<Tier1UiLanguageCode, LocaleModuleImporter>([
  ['en', async () => ({ default: EN_DICT })],
  ['hi', () => import('./locales/hi.json')],
  ['hi-Latn', () => import('./locales/hi-Latn.json')],
  ['as', () => import('./locales/as.json')],
  ['bn', () => import('./locales/bn.json')],
  ['brx', () => import('./locales/brx.json')],
  ['doi', () => import('./locales/doi.json')],
  ['gu', () => import('./locales/gu.json')],
  ['kn', () => import('./locales/kn.json')],
  ['ks', () => import('./locales/ks.json')],
  ['kok', () => import('./locales/kok.json')],
  ['mai', () => import('./locales/mai.json')],
  ['ml', () => import('./locales/ml.json')],
  ['mni', () => import('./locales/mni.json')],
  ['mr', () => import('./locales/mr.json')],
  ['ne', () => import('./locales/ne.json')],
  ['or', () => import('./locales/or.json')],
  ['pa', () => import('./locales/pa.json')],
  ['sa', () => import('./locales/sa.json')],
  ['sat', () => import('./locales/sat.json')],
  ['sd', () => import('./locales/sd.json')],
  ['ta', () => import('./locales/ta.json')],
  ['te', () => import('./locales/te.json')],
  ['ur', () => import('./locales/ur.json')],
  ['es', () => import('./locales/es.json')],
  ['fr', () => import('./locales/fr.json')],
  ['de', () => import('./locales/de.json')],
  ['pt', () => import('./locales/pt.json')],
  ['ru', () => import('./locales/ru.json')],
  ['ar', () => import('./locales/ar.json')],
  ['zh', () => import('./locales/zh.json')],
  ['ja', () => import('./locales/ja.json')],
  ['ko', () => import('./locales/ko.json')],
  ['id', () => import('./locales/id.json')],
  ['tr', () => import('./locales/tr.json')],
  ['vi', () => import('./locales/vi.json')],
]);

const LOADED_DICTIONARIES_MAP = new Map<string, Map<TranslationKey, string>>([['en', EN_MAP]]);
const IN_FLIGHT_LOADS = new Map<string, Promise<LocaleLoadResult>>();

export interface LocaleLoadResult {
  code: string;
  ok: boolean;
  source: 'memory' | 'tier1' | 'tier2-cache' | 'tier2-api' | 'fallback-en';
  error?: string;
}

export function getTier2StorageKey(code: string): string {
  return `${UI_I18N_CACHE_PREFIX}${APP_UI_I18N_VERSION}_${code}`;
}

export function isTier1Language(value: unknown): value is Tier1UiLanguageCode {
  return typeof value === 'string' && TIER1_META_MAP.has(value);
}

export function isTier2Language(value: unknown): boolean {
  return typeof value === 'string' && WORLD_LANGUAGES_MAP.has(value);
}

export function isUiLanguageCode(value: unknown): value is UiLanguageCode {
  return typeof value === 'string' && ALL_META_MAP.has(value);
}

export function getUiLanguageMeta(code: UiLanguageCode): UiLanguageMeta {
  return ALL_META_MAP.get(code) ?? UI_LANGUAGES[0];
}

export function getUiDirection(code: UiLanguageCode): UiDirection {
  const meta = ALL_META_MAP.get(code);
  if (meta) return meta.dir;
  return inferLanguageDirection(code);
}

function buildSanitizedDictionaryMap(rawObj: unknown): Map<TranslationKey, string> | null {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return null;
  const incoming = new Map<string, unknown>(Object.entries(rawObj as Record<string, unknown>));
  const cleanMap = new Map<TranslationKey, string>();
  let populatedCount = 0;

  for (const key of EN_KEYS) {
    const candidate = incoming.get(key);
    const fallback = EN_MAP.get(key) || key;
    const maxLen = key === 'app.welcomeGreeting' ? 600 : 320;
    if (typeof candidate === 'string' && candidate.trim().length > 0 && candidate.length <= maxLen) {
      cleanMap.set(key, candidate.trim());
      populatedCount += 1;
    } else {
      cleanMap.set(key, fallback);
    }
  }

  return populatedCount > 0 ? cleanMap : null;
}

export function isTier2Cached(code: string): boolean {
  if (LOADED_DICTIONARIES_MAP.has(code)) return true;
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(getTier2StorageKey(code));
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    return buildSanitizedDictionaryMap(parsed) !== null;
  } catch {
    return false;
  }
}

function readTier2FromLocalStorage(code: string): Map<TranslationKey, string> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getTier2StorageKey(code));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return buildSanitizedDictionaryMap(parsed);
  } catch {
    return null;
  }
}

function saveTier2ToLocalStorage(code: string, dictMap: Map<TranslationKey, string>): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(Object.fromEntries(dictMap.entries()));
    window.localStorage.setItem(getTier2StorageKey(code), serialized);
  } catch {
    // ignore quota or restricted storage errors
  }
}

export async function loadUiLocale(code: UiLanguageCode): Promise<LocaleLoadResult> {
  if (!code || code === 'en') {
    return { code: 'en', ok: true, source: 'memory' };
  }
  if (!isUiLanguageCode(code)) {
    return { code, ok: false, source: 'fallback-en', error: 'Unsupported UI language code' };
  }

  if (LOADED_DICTIONARIES_MAP.has(code)) {
    return { code, ok: true, source: 'memory' };
  }

  const existingLoad = IN_FLIGHT_LOADS.get(code);
  if (existingLoad) {
    return existingLoad;
  }

  const loaderPromise = (async (): Promise<LocaleLoadResult> => {
    try {
      // Tier 1: Lazy dynamic import of bundled JSON
      const importer = TIER1_LOCALE_IMPORTERS.get(code as Tier1UiLanguageCode);
      if (importer) {
        const mod = await importer();
        const dictMap = buildSanitizedDictionaryMap(mod?.default);
        if (dictMap) {
          LOADED_DICTIONARIES_MAP.set(code, dictMap);
          return { code, ok: true, source: 'tier1' };
        }
        return { code, ok: false, source: 'fallback-en', error: 'Empty Tier-1 locale payload' };
      }

      // Tier 2: Check localStorage cache first
      const cachedMap = readTier2FromLocalStorage(code);
      if (cachedMap) {
        LOADED_DICTIONARIES_MAP.set(code, cachedMap);
        return { code, ok: true, source: 'tier2-cache' };
      }

      // Tier 2: Request live UI dictionary translation from server endpoint
      const meta = WORLD_LANGUAGES_MAP.get(code);
      if (!meta) {
        return { code, ok: false, source: 'fallback-en', error: 'Unknown language metadata' };
      }

      const requestHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (typeof window !== 'undefined') {
        try {
          const { auth } = await import('../lib/firebase.ts');
          const idToken = await auth?.currentUser?.getIdToken?.();
          if (idToken) {
            requestHeaders['Authorization'] = `Bearer ${idToken}`;
          }
        } catch {
          // Guest mode or unavailable auth — server falls back to cache or Turnstile verification
        }
      }

      const res = await fetch(apiUrl('/api/i18n/translate-ui'), {
        method: 'POST',
        headers: requestHeaders,
        body: JSON.stringify({
          targetLang: meta.code,
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        translations?: Record<string, string>;
        error?: string;
      } | null;

      if (!res.ok || !payload?.ok || !payload.translations) {
        return {
          code,
          ok: false,
          source: 'fallback-en',
          error: payload?.error || `Translation endpoint returned ${res.status}`,
        };
      }

      const translatedMap = buildSanitizedDictionaryMap(payload.translations);
      if (!translatedMap) {
        return { code, ok: false, source: 'fallback-en', error: 'Invalid translated payload' };
      }

      LOADED_DICTIONARIES_MAP.set(code, translatedMap);
      saveTier2ToLocalStorage(code, translatedMap);
      return { code, ok: true, source: 'tier2-api' };
    } catch (err: unknown) {
      return {
        code,
        ok: false,
        source: 'fallback-en',
        error: err instanceof Error ? err.message : 'Locale load failed',
      };
    } finally {
      IN_FLIGHT_LOADS.delete(code);
    }
  })();

  IN_FLIGHT_LOADS.set(code, loaderPromise);
  return loaderPromise;
}

export function getSavedUiLanguage(): UiLanguageCode {
  if (typeof window === 'undefined') return 'en';
  try {
    const raw = window.localStorage.getItem(UI_LANGUAGE_STORAGE_KEY);
    if (isUiLanguageCode(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return 'en';
}

export function saveUiLanguage(code: UiLanguageCode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, code);
  } catch {
    // ignore storage errors
  }
}

const REGIONAL_FONT_URLS = new Map<string, string>([
  ['ar', 'https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@400;600;700&display=swap'],
  ['ur', 'https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;600;700&display=swap'],
  ['ks', 'https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;600;700&display=swap'],
  ['sd', 'https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;600;700&display=swap'],
  ['bn', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;500;600;700&display=swap'],
  ['as', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;500;600;700&display=swap'],
  ['gu', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Gujarati:wght@400;500;600;700&display=swap'],
  ['pa', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Gurmukhi:wght@400;500;600;700&display=swap'],
  ['kn', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Kannada:wght@400;500;600;700&display=swap'],
  ['ml', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Malayalam:wght@400;500;600;700&display=swap'],
  ['mni', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Meetei+Mayek:wght@400;500;600;700&display=swap'],
  ['sat', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Ol+Chiki:wght@400;500;600;700&display=swap'],
  ['or', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Oriya:wght@400;500;600;700&display=swap'],
  ['ta', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Tamil:wght@400;500;600;700&display=swap'],
  ['te', 'https://fonts.googleapis.com/css2?family=Noto+Sans+Telugu:wght@400;500;600;700&display=swap'],
]);

const loadedFontLangs = new Set<string>();
const loadedFontUrls = new Set<string>();

export function loadRegionalFontForLanguage(code: string): void {
  if (typeof document === 'undefined') return;
  const fontUrl = REGIONAL_FONT_URLS.get(code);
  if (!fontUrl || loadedFontLangs.has(code)) return;
  loadedFontLangs.add(code);

  if (loadedFontUrls.has(fontUrl)) return;
  loadedFontUrls.add(fontUrl);

  const existingLink = document.querySelector(
    `link[data-font-lang="${code}"], link[data-font-pack="${code}"], link[href="${fontUrl}"]`
  );
  if (existingLink) return;

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = fontUrl;
  link.setAttribute('data-font-lang', code);
  link.setAttribute('data-font-pack', code);
  document.head.appendChild(link);
}

export function applyUiLanguageToDocument(code: UiLanguageCode): void {
  if (typeof document === 'undefined') return;
  const dir = getUiDirection(code);
  document.documentElement.lang = code;
  document.documentElement.dir = dir;
  loadRegionalFontForLanguage(code);
}

export function translate(
  code: UiLanguageCode,
  key: TranslationKey,
  params?: Record<string, string | number>
): string {
  const dictMap = LOADED_DICTIONARIES_MAP.get(code) ?? readTier2FromLocalStorage(code);
  let text = dictMap?.get(key) || EN_MAP.get(key) || key;
  if (params) {
    for (const [paramKey, paramVal] of Object.entries(params)) {
      text = text.replaceAll(`{${paramKey}}`, String(paramVal));
    }
  }
  return text;
}

export interface I18nContextValue {
  uiLanguage: UiLanguageCode;
  dir: UiDirection;
  isTranslatingLanguage: boolean;
  translationNotice: string | null;
  setUiLanguage: (code: UiLanguageCode) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  languages: readonly UiLanguageMeta[];
  tier2Languages: readonly UiLanguageMeta[];
  allLanguages: readonly UiLanguageMeta[];
}

const I18nContext = createContext<I18nContextValue>({
  uiLanguage: 'en',
  dir: 'ltr',
  isTranslatingLanguage: false,
  translationNotice: null,
  setUiLanguage: () => {},
  t: (key, params) => translate('en', key, params),
  languages: UI_LANGUAGES,
  tier2Languages: WORLD_LANGUAGES,
  allLanguages: ALL_UI_LANGUAGES,
});

export const I18nProvider: React.FC<{
  initialLanguage?: UiLanguageCode;
  children: React.ReactNode;
}> = ({ initialLanguage, children }) => {
  const [uiLanguage, setUiLanguageState] = useState<UiLanguageCode>(() =>
    initialLanguage && isUiLanguageCode(initialLanguage) ? initialLanguage : getSavedUiLanguage()
  );
  const [localeRevision, setLocaleRevision] = useState(0);
  const [isTranslatingLanguage, setIsTranslatingLanguage] = useState(false);
  const [translationNotice, setTranslationNotice] = useState<string | null>(null);

  useEffect(() => {
    applyUiLanguageToDocument(uiLanguage);
    let cancelled = false;

    if (uiLanguage === 'en' || LOADED_DICTIONARIES_MAP.has(uiLanguage)) {
      setIsTranslatingLanguage(false);
      return;
    }

    setIsTranslatingLanguage(true);
    setTranslationNotice(null);

    void loadUiLocale(uiLanguage).then((result) => {
      if (cancelled) return;
      setIsTranslatingLanguage(false);
      if (result.ok) {
        setLocaleRevision((r) => r + 1);
      } else if (result.error) {
        setTranslationNotice(result.error);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [uiLanguage]);

  const setUiLanguage = useCallback((next: UiLanguageCode) => {
    if (!isUiLanguageCode(next)) return;
    setTranslationNotice(null);
    setUiLanguageState(next);
    saveUiLanguage(next);
    applyUiLanguageToDocument(next);
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => {
      void localeRevision;
      return translate(uiLanguage, key, params);
    },
    [localeRevision, uiLanguage]
  );

  const dir = useMemo(() => getUiDirection(uiLanguage), [uiLanguage]);

  const value = useMemo<I18nContextValue>(
    () => ({
      uiLanguage,
      dir,
      isTranslatingLanguage,
      translationNotice,
      setUiLanguage,
      t,
      languages: UI_LANGUAGES,
      tier2Languages: WORLD_LANGUAGES,
      allLanguages: ALL_UI_LANGUAGES,
    }),
    [dir, isTranslatingLanguage, setUiLanguage, t, translationNotice, uiLanguage]
  );

  return React.createElement(I18nContext.Provider, { value }, children);
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
