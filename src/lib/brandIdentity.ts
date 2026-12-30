export type BrandIdentityId = 'tattva' | 'mitra' | 'vajra' | 'custom';

export interface BrandIdentityProfile {
  id: BrandIdentityId;
  fullName: string;
  shortName: string;
  englishName: string;
  englishShortName: string;
  liveName: string;
  englishLiveName: string;
  taglineHi: string;
  taglineEn: string;
}

export const DEFAULT_APP_BRAND_NAME = 'तत्व AI';

export const BRAND_IDENTITIES: BrandIdentityProfile[] = [
  {
    id: 'tattva',
    fullName: 'तत्व AI',
    shortName: 'तत्व',
    englishName: 'Tattva AI',
    englishShortName: 'Tattva',
    liveName: 'तत्व Live',
    englishLiveName: 'Tattva Live',
    taglineHi: 'भविष्यगामी तत्व',
    taglineEn: 'Futuristic Intelligence',
  },
  {
    id: 'mitra',
    fullName: 'मित्र AI',
    shortName: 'मित्र',
    englishName: 'Mitra AI',
    englishShortName: 'Mitra',
    liveName: 'मित्र Live',
    englishLiveName: 'Mitra Live',
    taglineHi: 'आत्मीय AI मित्र',
    taglineEn: 'Friendly AI Companion',
  },
  {
    id: 'vajra',
    fullName: 'वज्र AI',
    shortName: 'वज्र',
    englishName: 'Vajra AI',
    englishShortName: 'Vajra',
    liveName: 'वज्र Live',
    englishLiveName: 'Vajra Live',
    taglineHi: 'शक्तिशाली वज्र',
    taglineEn: 'Powerful & Fearless AI',
  },
];

export function resolveActiveBrandIdentity(appName?: string | null): BrandIdentityProfile {
  const trimmed = (appName || '').trim();
  const normalized = trimmed.toLowerCase();

  if (!trimmed || normalized.includes('तत्व') || normalized.includes('tattva') || normalized.includes('tatva')) {
    return BRAND_IDENTITIES[0];
  }
  if (normalized.includes('मित्र') || normalized.includes('mitra')) {
    return BRAND_IDENTITIES[1];
  }
  if (normalized.includes('वज्र') || normalized.includes('vajra')) {
    return BRAND_IDENTITIES[2];
  }

  const shortName = trimmed.replace(/\s*AI$/i, '').trim() || trimmed;
  return {
    id: 'custom',
    fullName: trimmed,
    shortName,
    englishName: trimmed,
    englishShortName: shortName,
    liveName: `${shortName} Live`,
    englishLiveName: `${shortName} Live`,
    taglineHi: 'पर्सनल AI साथी',
    taglineEn: 'Personal AI Companion',
  };
}

const DEVANAGARI_UI_LOCALES = new Set([
  'hi',
  'mr',
  'ne',
  'sa',
  'mai',
  'doi',
  'kok',
  'brx',
]);

export function isDevanagariLocale(uiLanguage?: string | null): boolean {
  const normalized = (uiLanguage || '').trim().toLowerCase();
  if (!normalized || normalized === 'hi-latn') return false;
  const base = normalized.split('-')[0];
  return DEVANAGARI_UI_LOCALES.has(base);
}

export interface LocalizedBrandNames {
  fullName: string;
  shortName: string;
  liveName: string;
  tagline: string;
  isDevanagari: boolean;
}

export function getLocalizedBrandNames(
  appNameOrBrand?: string | BrandIdentityProfile | null,
  uiLanguage?: string | null
): LocalizedBrandNames {
  const brand =
    appNameOrBrand && typeof appNameOrBrand === 'object'
      ? appNameOrBrand
      : resolveActiveBrandIdentity(appNameOrBrand);
  const useDevanagari = isDevanagariLocale(uiLanguage);
  if (useDevanagari) {
    return {
      fullName: brand.fullName,
      shortName: brand.shortName,
      liveName: brand.liveName,
      tagline: brand.taglineHi,
      isDevanagari: true,
    };
  }
  return {
    fullName: brand.englishName,
    shortName: brand.englishShortName,
    liveName: brand.englishLiveName,
    tagline: brand.taglineEn,
    isDevanagari: false,
  };
}

