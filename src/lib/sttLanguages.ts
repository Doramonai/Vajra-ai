/**
 * Official Multilingual Speech-to-Text Language Catalog.
 *
 * Scope note: Lists curated Indian regional and major international languages
 * supported across Google Cloud Speech-to-Text V2 (Chirp 3 / BCP-47) and our
 * backend/browser fallback chain. This is intentionally NOT a claim of
 * universal language support — availability and accuracy vary by provider,
 * accent, audio quality, and code-switching.
 */

export type SttLanguageGroup = 'auto' | 'indian' | 'international';

export interface SttLanguageOption {
  /** BCP-47 code (or `'auto'` for automatic language detection). */
  code: string;
  /** Short UI label (native script preferred for Indian languages). */
  label: string;
  /** Native script display name for dropdowns. */
  nativeLabel: string;
  /** English display name for clarity and accessibility. */
  englishName: string;
  /** Logical section grouping in selectors. */
  group: SttLanguageGroup;
  /** Whether Sarvam AI Indic STT can serve as a regional fallback. */
  sarvamSupported?: boolean;
  /** Notes whether the language works smoothly with Chirp 3 V2. */
  chirp3Supported: boolean;
  /** Optional hint for code-switching (e.g., Hinglish). */
  notes?: string;
}

export const STT_LANGUAGE_OPTIONS: readonly SttLanguageOption[] = [
  {
    code: 'auto',
    label: 'Auto',
    nativeLabel: 'Auto Detect (स्वतः पहचान)',
    englishName: 'Automatic Language Detection',
    group: 'auto',
    chirp3Supported: true,
    notes: 'Preserves spoken language including mixed Hinglish.',
  },
  // Indian Languages (Priority List + Major Regional Languages)
  {
    code: 'hi-IN',
    label: 'हिन्दी',
    nativeLabel: 'हिन्दी (Hindi / Hinglish)',
    englishName: 'Hindi (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
    notes: 'Handles Hindi & mixed Hinglish speech.',
  },
  {
    code: 'en-IN',
    label: 'English (IN)',
    nativeLabel: 'English (India)',
    englishName: 'English (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'bn-IN',
    label: 'বাংলা',
    nativeLabel: 'বাংলা (Bengali)',
    englishName: 'Bengali (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'ta-IN',
    label: 'தமிழ்',
    nativeLabel: 'தமிழ் (Tamil)',
    englishName: 'Tamil (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'te-IN',
    label: 'తెలుగు',
    nativeLabel: 'తెలుగు (Telugu)',
    englishName: 'Telugu (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'mr-IN',
    label: 'मराठी',
    nativeLabel: 'मराठी (Marathi)',
    englishName: 'Marathi (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'gu-IN',
    label: 'ગુજરાતી',
    nativeLabel: 'ગુજરાતી (Gujarati)',
    englishName: 'Gujarati (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'pa-IN',
    label: 'ਪੰਜਾਬੀ',
    nativeLabel: 'ਪੰਜਾਬੀ (Punjabi)',
    englishName: 'Punjabi (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'kn-IN',
    label: 'ಕನ್ನಡ',
    nativeLabel: 'ಕನ್ನಡ (Kannada)',
    englishName: 'Kannada (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'ml-IN',
    label: 'മലയാളം',
    nativeLabel: 'മലയാളം (Malayalam)',
    englishName: 'Malayalam (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'ur-IN',
    label: 'اردو',
    nativeLabel: 'اردو (Urdu)',
    englishName: 'Urdu (India)',
    group: 'indian',
    chirp3Supported: true,
  },
  {
    code: 'or-IN',
    label: 'ଓଡ଼ିଆ',
    nativeLabel: 'ଓଡ଼ିଆ (Odia)',
    englishName: 'Odia (India)',
    group: 'indian',
    sarvamSupported: true,
    chirp3Supported: true,
  },
  {
    code: 'as-IN',
    label: 'অসমীয়া',
    nativeLabel: 'অসমীয়া (Assamese)',
    englishName: 'Assamese (India)',
    group: 'indian',
    chirp3Supported: true,
  },
  // Major International Languages
  {
    code: 'en-US',
    label: 'English (US)',
    nativeLabel: 'English (US)',
    englishName: 'English (United States)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'en-GB',
    label: 'English (UK)',
    nativeLabel: 'English (UK)',
    englishName: 'English (United Kingdom)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'es-ES',
    label: 'Español',
    nativeLabel: 'Español (Spanish)',
    englishName: 'Spanish (Spain)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'fr-FR',
    label: 'Français',
    nativeLabel: 'Français (French)',
    englishName: 'French (France)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'de-DE',
    label: 'Deutsch',
    nativeLabel: 'Deutsch (German)',
    englishName: 'German (Germany)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'ja-JP',
    label: '日本語',
    nativeLabel: '日本語 (Japanese)',
    englishName: 'Japanese (Japan)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'ko-KR',
    label: '한국어',
    nativeLabel: '한국어 (Korean)',
    englishName: 'Korean (South Korea)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'zh-CN',
    label: '中文',
    nativeLabel: '中文 (Mandarin)',
    englishName: 'Chinese (Simplified)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'ar-SA',
    label: 'العربية',
    nativeLabel: 'العربية (Arabic)',
    englishName: 'Arabic (Saudi Arabia)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'pt-BR',
    label: 'Português',
    nativeLabel: 'Português (Brasil)',
    englishName: 'Portuguese (Brazil)',
    group: 'international',
    chirp3Supported: true,
  },
  {
    code: 'ru-RU',
    label: 'Русский',
    nativeLabel: 'Русский (Russian)',
    englishName: 'Russian (Russia)',
    group: 'international',
    chirp3Supported: true,
  },
] as const;

export type SttLanguageCode = (typeof STT_LANGUAGE_OPTIONS)[number]['code'];

const VALID_STT_CODES = new Set<string>(STT_LANGUAGE_OPTIONS.map((opt) => opt.code));
const OPTION_BY_CODE = new Map<string, SttLanguageOption>(
  STT_LANGUAGE_OPTIONS.map((opt) => [opt.code, opt])
);

/**
 * Validates and normalizes an incoming STT language code (case-insensitive for
 * base/region subtags like `hi-in` -> `hi-IN`). Falls back to `'auto'`.
 */
export function normalizeSttLanguageCode(raw?: string | null): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned || cleaned.toLowerCase() === 'auto') return 'auto';
  if (VALID_STT_CODES.has(cleaned)) return cleaned;

  const normalized = cleaned.replace('_', '-');
  const lower = normalized.toLowerCase();
  for (const code of VALID_STT_CODES) {
    if (code.toLowerCase() === lower) return code;
  }

  // Match bare ISO-639-1 base codes (e.g. "hi" -> "hi-IN", "bn" -> "bn-IN", "en" -> "en-IN").
  if (/^[a-z]{2}$/i.test(normalized)) {
    const base = normalized.toLowerCase();
    const indianMatch = STT_LANGUAGE_OPTIONS.find(
      (opt) => opt.group === 'indian' && opt.code.toLowerCase().startsWith(`${base}-`)
    );
    if (indianMatch) return indianMatch.code;
    const anyMatch = STT_LANGUAGE_OPTIONS.find((opt) =>
      opt.code.toLowerCase().startsWith(`${base}-`)
    );
    if (anyMatch) return anyMatch.code;
  }

  return 'auto';
}

export function isSupportedSttLanguage(code?: string | null): boolean {
  const cleaned = String(code || '').trim();
  if (!cleaned) return false;
  if (VALID_STT_CODES.has(cleaned)) return true;
  const lower = cleaned.replace('_', '-').toLowerCase();
  for (const opt of STT_LANGUAGE_OPTIONS) {
    if (opt.code.toLowerCase() === lower) return true;
  }
  return false;
}

export function getSttLanguageOption(code?: string | null): SttLanguageOption {
  const normalized = normalizeSttLanguageCode(code);
  return OPTION_BY_CODE.get(normalized) || STT_LANGUAGE_OPTIONS[0];
}

export function getSttLanguageDisplayLabel(code?: string | null): string {
  const opt = getSttLanguageOption(code);
  return opt.label;
}

export function isIndianSttLanguage(code?: string | null): boolean {
  const normalized = normalizeSttLanguageCode(code);
  if (normalized === 'auto') return false;
  const opt = OPTION_BY_CODE.get(normalized);
  return opt?.group === 'indian';
}
