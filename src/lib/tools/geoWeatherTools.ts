/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { safeFetchPublicUrl } from '../securityShield.ts';

export const LIVE_HINDI_CITY_MAP: Record<string, string> = {
  'दिल्ली': 'Delhi',
  'नई दिल्ली': 'New Delhi',
  'मुंबई': 'Mumbai',
  'बम्बई': 'Mumbai',
  'जयपुर': 'Jaipur',
  'कोलकाता': 'Kolkata',
  'कलकत्ता': 'Kolkata',
  'चेन्नई': 'Chennai',
  'मद्रास': 'Chennai',
  'बेंगलुरु': 'Bengaluru',
  'बैंगलोर': 'Bengaluru',
  'हैदराबाद': 'Hyderabad',
  'अहमदाबाद': 'Ahmedabad',
  'पुणे': 'Pune',
  'सूरत': 'Surat',
  'लखनऊ': 'Lucknow',
  'कानपुर': 'Kanpur',
  'नागपुर': 'Nagpur',
  'इंदौर': 'Indore',
  'भोपाल': 'Bhopal',
  'पटना': 'Patna',
  'आगरा': 'Agra',
  'वाराणसी': 'Varanasi',
  'काशी': 'Varanasi',
  'श्रीनगर': 'Srinagar',
  'अमृतसर': 'Amritsar',
  'प्रयागराज': 'Prayagraj',
  'रांची': 'Ranchi',
  'चंडीगढ़': 'Chandigarh',
  'शिमला': 'Shimla',
  'मनाली': 'Manali',
  'देहरादून': 'Dehradun',
  'टोक्यो': 'Tokyo',
  'लंदन': 'London',
  'न्यूयॉर्क': 'New York',
  'पेरिस': 'Paris',
  'दुबई': 'Dubai',
  'सिंगापुर': 'Singapore',
  'सिडनी': 'Sydney',
  'बर्लिन': 'Berlin',
  'मॉस्को': 'Moscow',
};

const QUICK_LOCATION_TIMEZONE_MAP = new Map<string, string>([
  ['india', 'Asia/Kolkata'],
  ['delhi', 'Asia/Kolkata'],
  ['new delhi', 'Asia/Kolkata'],
  ['mumbai', 'Asia/Kolkata'],
  ['bengaluru', 'Asia/Kolkata'],
  ['bangalore', 'Asia/Kolkata'],
  ['kolkata', 'Asia/Kolkata'],
  ['chennai', 'Asia/Kolkata'],
  ['hyderabad', 'Asia/Kolkata'],
  ['pune', 'Asia/Kolkata'],
  ['jaipur', 'Asia/Kolkata'],
  ['lucknow', 'Asia/Kolkata'],
  ['patna', 'Asia/Kolkata'],
  ['ist', 'Asia/Kolkata'],
  ['tokyo', 'Asia/Tokyo'],
  ['japan', 'Asia/Tokyo'],
  ['london', 'Europe/London'],
  ['uk', 'Europe/London'],
  ['england', 'Europe/London'],
  ['paris', 'Europe/Paris'],
  ['france', 'Europe/Paris'],
  ['berlin', 'Europe/Berlin'],
  ['germany', 'Europe/Berlin'],
  ['dubai', 'Asia/Dubai'],
  ['uae', 'Asia/Dubai'],
  ['singapore', 'Asia/Singapore'],
  ['sydney', 'Australia/Sydney'],
  ['australia', 'Australia/Sydney'],
  ['new york', 'America/New_York'],
  ['nyc', 'America/New_York'],
  ['usa', 'America/New_York'],
  ['chicago', 'America/Chicago'],
  ['los angeles', 'America/Los_Angeles'],
  ['san francisco', 'America/Los_Angeles'],
  ['toronto', 'America/Toronto'],
  ['canada', 'America/Toronto'],
  ['kathmandu', 'Asia/Kathmandu'],
  ['nepal', 'Asia/Kathmandu'],
  ['dhaka', 'Asia/Dhaka'],
  ['karachi', 'Asia/Karachi'],
  ['colombo', 'Asia/Colombo'],
  ['seoul', 'Asia/Seoul'],
  ['beijing', 'Asia/Shanghai'],
  ['shanghai', 'Asia/Shanghai'],
  ['moscow', 'Europe/Moscow'],
  ['utc', 'UTC'],
  ['gmt', 'UTC'],
]);

export function mapHindiCityName(city: string): string {
  return Object.entries(LIVE_HINDI_CITY_MAP).find(([k]) => k === city)?.[1] || city;
}

export function lookupQuickLocationTimezone(normalized: string): string | undefined {
  return QUICK_LOCATION_TIMEZONE_MAP.get(normalized);
}

export function interpretWmoCode(code: number): { en: string; hi: string } {
  switch (code) {
    case 0:
      return { en: 'Clear sky', hi: 'साफ़ आसमान' };
    case 1:
    case 2:
      return { en: 'Partly cloudy', hi: 'आंशिक रूप से बादल' };
    case 3:
      return { en: 'Overcast / Cloudy', hi: 'घने बादल' };
    case 45:
    case 48:
      return { en: 'Fog / Mist', hi: 'कोहरा / धुंध' };
    case 51:
    case 53:
    case 55:
      return { en: 'Light drizzle', hi: 'हल्की बूंदाबांदी' };
    case 61:
    case 63:
    case 65:
      return { en: 'Rain', hi: 'वर्षा / बारिश' };
    case 71:
    case 73:
    case 75:
      return { en: 'Snowfall', hi: 'बर्फबारी' };
    case 80:
    case 81:
    case 82:
      return { en: 'Rain showers', hi: 'तेज़ बारिश की बौछारें' };
    case 95:
    case 96:
    case 99:
      return { en: 'Thunderstorm', hi: 'गरज के साथ आंधी-तूफान' };
    default:
      return { en: 'Moderate weather', hi: 'सामान्य मौसम' };
  }
}

export interface GlobalDateTimeResult {
  status: 'success' | 'error';
  location: string;
  timezone: string;
  date: string;
  formattedDate: string;
  weekday: string;
  time24: string;
  time12: string;
  utcOffset: string;
  dstActive?: boolean;
  iso: string;
  engine: string;
  resolvedPlace?: string;
  error?: string;
}

export interface GeoSearchCandidate {
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
  timezone?: string;
  source: 'open-meteo' | 'openstreetmap-nominatim' | 'coordinates';
}

export interface DailyForecastItem {
  date: string;
  tempMaxC: number;
  tempMinC: number;
  precipProbMax: number;
  precipSumMm: number;
  uvIndexMax?: number;
  weatherCode: number;
  conditionEn: string;
  conditionHi: string;
  sunrise?: string;
  sunset?: string;
}

export interface HourlyForecastItem {
  time: string;
  tempC: number;
  precipProb: number;
  weatherCode: number;
  conditionEn: string;
  conditionHi: string;
}

export interface GlobalWeatherResult {
  status: 'success' | 'error';
  locationName: string;
  country: string;
  latitude?: number;
  longitude?: number;
  timezone?: string;
  temperatureC?: number;
  temperatureF?: number;
  feelsLikeC?: number;
  humidity?: number;
  windSpeedKmH?: number;
  windDirectionDeg?: number;
  surfacePressureHpa?: number;
  cloudCover?: number;
  precipitationMm?: number;
  dailyMaxC?: number;
  dailyMinC?: number;
  precipitationProbabilityMax?: number;
  uvIndexMax?: number;
  sunrise?: string;
  sunset?: string;
  conditionEn?: string;
  conditionHi?: string;
  isDay?: boolean;
  localTime?: GlobalDateTimeResult | null;
  dailyForecast?: DailyForecastItem[];
  hourlyForecast?: HourlyForecastItem[];
  geoSource?: string;
  source: string;
  error?: string;
}

export function parseCoordinateString(input: string): { latitude: number; longitude: number } | null {
  const parts = input.trim().split(/[\s,;]+/);
  if (parts.length !== 2) return null;
  const isDecimalToken = (s: string) =>
    s.length > 0 && s.length <= 16 && /^-?[0-9.]+$/.test(s) && s.indexOf('.') === s.lastIndexOf('.');
  if (!isDecimalToken(parts[0]) || !isDecimalToken(parts[1])) {
    return null;
  }
  const lat = Number(parts[0]);
  const lon = Number(parts[1]);
  if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
    return { latitude: lat, longitude: lon };
  }
  return null;
}

export async function reverseGeocodeCoordinates(
  latitude: number,
  longitude: number
): Promise<{ name: string; admin1?: string; country?: string }> {
  try {
    const revUrl = `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(
      latitude
    )}&lon=${encodeURIComponent(longitude)}&format=json&zoom=12&addressdetails=1`;
    const revRes = await safeFetchPublicUrl(
      revUrl,
      {
        headers: {
          'User-Agent': 'TattvaAI-GeoWeather/1.0',
          'Accept-Language': 'en',
        },
      },
      { timeoutMs: 4000 }
    );
    if (revRes.ok) {
      const data = (await revRes.json()) as {
        name?: string;
        display_name?: string;
        address?: Record<string, string>;
      };
      const addr = data.address || {};
      const city =
        addr.city ||
        addr.town ||
        addr.village ||
        addr.suburb ||
        addr.county ||
        addr.state_district ||
        data.name ||
        data.display_name?.split(',')[0]?.trim();
      const admin1 = addr.state || addr.region || addr.province;
      const country = addr.country || '';
      if (city) {
        return { name: city, admin1, country };
      }
    }
  } catch {
    // Graceful coordinate fallback
  }
  return {
    name: `Location (${latitude.toFixed(2)}, ${longitude.toFixed(2)})`,
    country: 'Global Coordinates',
  };
}

interface OpenMeteoGeoItem {
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
  timezone?: string;
}

interface OsmGeoItem {
  lat?: string | number;
  lon?: string | number;
  name?: string;
  display_name?: string;
  address?: Record<string, string>;
}

export async function searchGlobalGeoLocations(
  query: string,
  limit = 6
): Promise<GeoSearchCandidate[]> {
  const clean = query.trim();
  if (!clean) return [];

  const coords = parseCoordinateString(clean);
  if (coords) {
    const rev = await reverseGeocodeCoordinates(coords.latitude, coords.longitude);
    return [
      {
        name: rev.name,
        admin1: rev.admin1,
        country: rev.country,
        latitude: coords.latitude,
        longitude: coords.longitude,
        source: 'coordinates',
      },
    ];
  }

  const searchTarget = mapHindiCityName(clean);
  const results: GeoSearchCandidate[] = [];

  try {
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      searchTarget
    )}&count=${limit}&language=en&format=json`;
    const geoRes = await safeFetchPublicUrl(geoUrl, {}, { timeoutMs: 4500 });
    if (geoRes.ok) {
      const geoData = (await geoRes.json()) as { results?: OpenMeteoGeoItem[] };
      for (const item of geoData.results || []) {
        results.push({
          name: item.name,
          admin1: item.admin1,
          country: item.country,
          latitude: item.latitude,
          longitude: item.longitude,
          timezone: item.timezone,
          source: 'open-meteo',
        });
      }
    }
  } catch {
    // Cascade to OSM Nominatim
  }

  if (results.length === 0) {
    try {
      const osmUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
        searchTarget
      )}&format=json&limit=${limit}&addressdetails=1`;
      const osmRes = await safeFetchPublicUrl(
        osmUrl,
        {
          headers: {
            'User-Agent': 'TattvaAI-GeoWeather/1.0',
            'Accept-Language': 'en',
          },
        },
        { timeoutMs: 4500 }
      );
      if (osmRes.ok) {
        const osmData = (await osmRes.json()) as OsmGeoItem[];
        for (const item of osmData || []) {
          const lat = Number(item.lat);
          const lon = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const addr = item.address || {};
          const primaryName =
            item.name ||
            addr.city ||
            addr.town ||
            addr.village ||
            addr.county ||
            String(item.display_name || searchTarget).split(',')[0].trim();
          const admin1 = addr.state || addr.state_district || addr.region;
          const country = addr.country || '';
          results.push({
            name: primaryName,
            admin1,
            country,
            latitude: lat,
            longitude: lon,
            source: 'openstreetmap-nominatim',
          });
        }
      }
    } catch {
      // ignore fallback error
    }
  }

  return results;
}

export function buildBroadenedLocationCandidates(rawLocation: string): string[] {
  const clean = String(rawLocation || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (parseCoordinateString(clean)) return [clean];

  const seen = new Set<string>();
  const candidates: string[] = [];
  const push = (val: string) => {
    const t = val.replace(/^[\s,/-]+|[\s,/-]+$/g, '').replace(/\s+/g, ' ').trim();
    if (!t) return;
    const baseChars = t.replace(/[\s\p{M}\p{P}]+/gu, '');
    if (baseChars.length < 2 || !/[\p{L}]/u.test(baseChars)) return;
    const key = t.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(t);
  };

  // 0. Exact location first
  push(clean);

  if (clean.includes(',')) {
    const parts = clean.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const parentCity = parts[parts.length - 1];
      const subParts = parts.slice(0, -1).join(', ');
      const subTokens = subParts.split(/\s+/).filter(Boolean);
      const digitIdx = subTokens.findIndex((tok) => /\d/.test(tok));
      if (digitIdx > 0) {
        const trimmedSub = subTokens.slice(0, digitIdx).filter(Boolean);
        const localityCore = trimmedSub.length >= 2 ? trimmedSub.slice(0, -1).join(' ') : trimmedSub.join(' ');
        if (localityCore) push(`${localityCore}, ${parentCity}`);
      } else if (subTokens.length >= 2) {
        push(`${subTokens[0]}, ${parentCity}`);
      }
      push(parentCity);
      const mappedCity = mapHindiCityName(parentCity);
      if (mappedCity && mappedCity !== parentCity) push(mappedCity);
    }
  } else {
    const tokens = clean.split(/\s+/).filter(Boolean);
    const digitIdx = tokens.findIndex((tok) => /\d/.test(tok));
    if (digitIdx >= 0) {
      const afterDigit = tokens.slice(digitIdx + 1).filter((tok) => {
        const base = tok.replace(/[\s\p{M}\p{P}]+/gu, '');
        return base.length >= 2 && /[\p{L}]/u.test(base);
      });
      if (afterDigit.length >= 1) {
        push(afterDigit.join(' '));
      }
      if (digitIdx > 0) {
        const beforeTokens = tokens.slice(0, digitIdx);
        const parentLocality = beforeTokens.length >= 2 ? beforeTokens.slice(0, -1).join(' ') : beforeTokens.join(' ');
        if (parentLocality) push(parentLocality);
      }
    } else if (tokens.length >= 3) {
      push(tokens.slice(-2).join(' '));
    }
  }

  // Exact + up to 2 progressively broader fallbacks
  return candidates.slice(0, 3);
}

export async function geocodeOpenMeteoLocation(location: string): Promise<GeoSearchCandidate | null> {
  const candidatesToTry = buildBroadenedLocationCandidates(location);
  for (const candidateQuery of candidatesToTry) {
    const candidates = await searchGlobalGeoLocations(candidateQuery, 1);
    if (candidates[0]) {
      return candidates[0];
    }
  }
  return null;
}

export function formatDateTimeJsFallback(tz: string, locationLabel: string): GlobalDateTimeResult {
  const now = new Date();
  let safeTz = tz || 'Asia/Kolkata';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: safeTz }).format(now);
  } catch {
    safeTz = 'Asia/Kolkata';
  }
  const formattedDate = new Intl.DateTimeFormat('en-IN', {
    timeZone: safeTz,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: safeTz, weekday: 'long' }).format(now);
  const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone: safeTz }).format(now);
  const time24 = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTz,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);
  const time12 = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(now);

  return {
    status: 'success',
    location: locationLabel || safeTz,
    timezone: safeTz,
    date: dateParts,
    formattedDate,
    weekday,
    time24,
    time12,
    utcOffset: safeTz === 'Asia/Kolkata' ? 'UTC+05:30' : 'UTC',
    iso: now.toISOString(),
    engine: 'intl-fallback',
  };
}

interface OpenMeteoForecastPayload {
  timezone?: string;
  current?: {
    time?: string;
    temperature_2m: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    surface_pressure?: number;
    cloud_cover?: number;
    precipitation?: number;
    weather_code?: number;
    is_day?: number;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: number[];
    precipitation_sum?: number[];
    uv_index_max?: number[];
    sunrise?: string[];
    sunset?: string[];
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    precipitation_probability?: number[];
    weather_code?: number[];
  };
}

export type LocalDateTimeResolver = (params: { location?: string; timezone?: string }) => Promise<GlobalDateTimeResult>;

export async function runGlobalWeatherLookup(
  params: {
    location?: string;
    latitude?: number;
    longitude?: number;
  },
  resolveLocalTime?: LocalDateTimeResolver
): Promise<GlobalWeatherResult> {
  const cleanLoc = typeof params.location === 'string' ? params.location.trim() : '';
  const hasExplicitCoords =
    typeof params.latitude === 'number' &&
    typeof params.longitude === 'number' &&
    Number.isFinite(params.latitude) &&
    Number.isFinite(params.longitude) &&
    params.latitude >= -90 &&
    params.latitude <= 90 &&
    params.longitude >= -180 &&
    params.longitude <= 180;

  if (!cleanLoc && !hasExplicitCoords) {
    return {
      status: 'error',
      locationName: '',
      country: '',
      source: 'open-meteo',
      error: 'Location name or map coordinates are required to check live weather.',
    };
  }

  try {
    let geo: GeoSearchCandidate | null = null;

    if (hasExplicitCoords) {
      const lat = params.latitude as number;
      const lon = params.longitude as number;
      const rev = await reverseGeocodeCoordinates(lat, lon);
      geo = {
        name: cleanLoc || rev.name,
        admin1: rev.admin1,
        country: rev.country,
        latitude: lat,
        longitude: lon,
        source: 'coordinates',
      };
    } else {
      geo = await geocodeOpenMeteoLocation(cleanLoc);
    }

    if (!geo) {
      return {
        status: 'error',
        locationName: cleanLoc,
        country: '',
        source: 'open-meteo',
        error: `Could not find coordinates for "${cleanLoc}" on Open-Meteo or OpenStreetMap GeoMap.`,
      };
    }

    const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${geo.latitude}&longitude=${geo.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,surface_pressure,cloud_cover&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,uv_index_max,sunrise,sunset&hourly=temperature_2m,precipitation_probability,weather_code&timezone=auto&forecast_days=7`;
    const weatherRes = await safeFetchPublicUrl(weatherUrl, {}, { timeoutMs: 6500 });
    if (!weatherRes.ok) {
      return {
        status: 'error',
        locationName: geo.name,
        country: geo.country || '',
        source: 'open-meteo',
        error: `Open-Meteo weather API returned HTTP ${weatherRes.status}`,
      };
    }

    const weatherData = (await weatherRes.json()) as OpenMeteoForecastPayload;
    const current = weatherData.current;
    if (!current) {
      return {
        status: 'error',
        locationName: geo.name,
        country: geo.country || '',
        source: 'open-meteo',
        error: 'Open-Meteo forecast returned empty current telemetry.',
      };
    }

    const tzId = weatherData.timezone || geo.timezone || 'UTC';
    const condition = interpretWmoCode(current.weather_code ?? 0);
    const locLabel = `${geo.name}${geo.country ? ', ' + geo.country : ''}`;
    const localTime = resolveLocalTime
      ? await resolveLocalTime({ location: locLabel, timezone: tzId })
      : formatDateTimeJsFallback(tzId, locLabel);

    const dailyTimes: string[] = Array.isArray(weatherData.daily?.time) ? weatherData.daily.time : [];
    const dailyForecast: DailyForecastItem[] = dailyTimes.map((date, idx) => {
      const wCode = Number(weatherData.daily?.weather_code?.at(idx) ?? 0);
      const cond = interpretWmoCode(wCode);
      const uvRaw = weatherData.daily?.uv_index_max?.at(idx);
      return {
        date,
        tempMaxC: Number(weatherData.daily?.temperature_2m_max?.at(idx) ?? current.temperature_2m),
        tempMinC: Number(weatherData.daily?.temperature_2m_min?.at(idx) ?? current.temperature_2m),
        precipProbMax: Number(weatherData.daily?.precipitation_probability_max?.at(idx) ?? 0),
        precipSumMm: Number(weatherData.daily?.precipitation_sum?.at(idx) ?? 0),
        uvIndexMax: typeof uvRaw === 'number' ? uvRaw : undefined,
        weatherCode: wCode,
        conditionEn: cond.en,
        conditionHi: cond.hi,
        sunrise: weatherData.daily?.sunrise?.at(idx),
        sunset: weatherData.daily?.sunset?.at(idx),
      };
    });

    const hourlyTimes: string[] = Array.isArray(weatherData.hourly?.time) ? weatherData.hourly.time : [];
    const currentTimePrefix = typeof current.time === 'string' ? current.time.slice(0, 13) : '';
    let startHourIdx = currentTimePrefix
      ? hourlyTimes.findIndex((t) => t.startsWith(currentTimePrefix))
      : 0;
    if (startHourIdx < 0) startHourIdx = 0;

    const hourlyForecast: HourlyForecastItem[] = hourlyTimes
      .slice(startHourIdx, startHourIdx + 12)
      .map((timeStr, offset) => {
        const idx = startHourIdx + offset;
        const wCode = Number(weatherData.hourly?.weather_code?.at(idx) ?? 0);
        const cond = interpretWmoCode(wCode);
        return {
          time: timeStr,
          tempC: Number(weatherData.hourly?.temperature_2m?.at(idx) ?? current.temperature_2m),
          precipProb: Number(weatherData.hourly?.precipitation_probability?.at(idx) ?? 0),
          weatherCode: wCode,
          conditionEn: cond.en,
          conditionHi: cond.hi,
        };
      });

    const dailyMaxC = dailyForecast[0]?.tempMaxC;
    const dailyMinC = dailyForecast[0]?.tempMinC;
    const precipProb = dailyForecast[0]?.precipProbMax;

    return {
      status: 'success',
      locationName: `${geo.name}${geo.admin1 ? ', ' + geo.admin1 : ''}`,
      country: geo.country || '',
      latitude: geo.latitude,
      longitude: geo.longitude,
      timezone: tzId,
      temperatureC: current.temperature_2m,
      temperatureF: Math.round(((current.temperature_2m * 9) / 5 + 32) * 10) / 10,
      feelsLikeC: current.apparent_temperature,
      humidity: current.relative_humidity_2m,
      windSpeedKmH: current.wind_speed_10m,
      windDirectionDeg: current.wind_direction_10m,
      surfacePressureHpa: current.surface_pressure,
      cloudCover: current.cloud_cover,
      precipitationMm: current.precipitation,
      dailyMaxC,
      dailyMinC,
      precipitationProbabilityMax: precipProb,
      uvIndexMax: dailyForecast[0]?.uvIndexMax,
      sunrise: dailyForecast[0]?.sunrise,
      sunset: dailyForecast[0]?.sunset,
      conditionEn: condition.en,
      conditionHi: condition.hi,
      isDay: Boolean(current.is_day),
      localTime,
      dailyForecast,
      hourlyForecast,
      geoSource: geo.source,
      source: 'Open-Meteo Live Meteorological Engine + OSM GeoMap + Python datetime/zoneinfo',
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Open-Meteo request failed.';
    return {
      status: 'error',
      locationName: cleanLoc || `${params.latitude}, ${params.longitude}`,
      country: '',
      source: 'open-meteo',
      error: msg,
    };
  }
}

export interface CurrencyExchangeResult {
  status: 'success' | 'error';
  amount: number;
  base: string;
  date: string;
  rates: Record<string, number>;
  converted?: Record<string, number>;
  source: string;
  error?: string;
}

const CURRENCY_TOKEN_MAP = new Map<string, string>([
  ['DOLLAR', 'USD'],
  ['DOLLARS', 'USD'],
  ['USD', 'USD'],
  ['$', 'USD'],
  ['डॉलर', 'USD'],
  ['RUPEE', 'INR'],
  ['RUPEES', 'INR'],
  ['RUPAYE', 'INR'],
  ['RUPIYE', 'INR'],
  ['RUPIYA', 'INR'],
  ['RS', 'INR'],
  ['INR', 'INR'],
  ['₹', 'INR'],
  ['रुपये', 'INR'],
  ['रुपया', 'INR'],
  ['रुपए', 'INR'],
  ['EURO', 'EUR'],
  ['EUROS', 'EUR'],
  ['EUR', 'EUR'],
  ['€', 'EUR'],
  ['यूरो', 'EUR'],
  ['POUND', 'GBP'],
  ['POUNDS', 'GBP'],
  ['GBP', 'GBP'],
  ['£', 'GBP'],
  ['पाउंड', 'GBP'],
  ['YEN', 'JPY'],
  ['JPY', 'JPY'],
  ['¥', 'JPY'],
  ['येन', 'JPY'],
  ['AED', 'AED'],
  ['DIRHAM', 'AED'],
  ['दिरहम', 'AED'],
  ['SAR', 'SAR'],
  ['RIYAL', 'SAR'],
  ['रियाल', 'SAR'],
  ['PKR', 'PKR'],
  ['BDT', 'BDT'],
  ['TAKA', 'BDT'],
  ['NPR', 'NPR'],
  ['CAD', 'CAD'],
  ['AUD', 'AUD'],
  ['CHF', 'CHF'],
  ['SGD', 'SGD'],
  ['CNY', 'CNY'],
  ['YUAN', 'CNY'],
  ['RMB', 'CNY'],
  ['NZD', 'NZD'],
  ['HKD', 'HKD'],
  ['KRW', 'KRW'],
  ['WON', 'KRW'],
  ['THB', 'THB'],
  ['BAHT', 'THB'],
  ['SEK', 'SEK'],
  ['NOK', 'NOK'],
  ['DKK', 'DKK'],
  ['PLN', 'PLN'],
  ['TRY', 'TRY'],
  ['BRL', 'BRL'],
  ['MXN', 'MXN'],
  ['ZAR', 'ZAR'],
]);

function resolveCurrencyCode(raw: string): string | undefined {
  return CURRENCY_TOKEN_MAP.get(raw.toUpperCase()) || CURRENCY_TOKEN_MAP.get(raw);
}

const CURRENCY_ASCII_CODES =
  'USD|EUR|GBP|INR|JPY|AED|SAR|PKR|BDT|NPR|CAD|AUD|CHF|SGD|CNY|NZD|HKD|KRW|THB|SEK|NOK|DKK|PLN|TRY|BRL|MXN|ZAR|dollars?|rupees?|rupaye|rupiye|rupiya|euros?|pounds?|yen|yuan|dirhams?|riyals?|taka';
const CURRENCY_INDIC_NAMES = 'डॉलर|रुपये|रुपया|रुपए|यूरो|पाउंड|येन|दिरहम|रियाल';
const CURRENCY_NAMES_GROUP = `(?:\\b(?:${CURRENCY_ASCII_CODES})\\b|(?:${CURRENCY_INDIC_NAMES}))`;
const CURRENCY_PAIR_REGEX = new RegExp(
  `(?:(\\d+(?:[.,]\\d+)?)\\s*)?(${CURRENCY_NAMES_GROUP})\\s*(?:to|in|into|kitne|में|का|से|कितने)\\s*(${CURRENCY_NAMES_GROUP})`,
  'i'
);
const CURRENCY_AMOUNT_SINGLE_REGEX = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(${CURRENCY_NAMES_GROUP})`, 'i');
const CURRENCY_EXPLICIT_INTENT_REGEX = /\b(?:rate|rates|convert|conversion|price|exchange|forex|currency|value|worth|kitne|kitna|bhav|daam|kimat)\b|दर|रेट|कन्वर्ट|बदल|कितने|कितना|भाव|कीमत|दाम|विनिमय|करेंसी/i;
const CURRENCY_SINGLE_REGEX = new RegExp(`(?:(\\d+(?:[.,]\\d+)?)\\s*)?(${CURRENCY_NAMES_GROUP})`, 'i');

export function parseCurrencyPrompt(prompt: string): { amount: number; from: string; to?: string } | null {
  if (!prompt || typeof prompt !== 'string') return null;

  const pairMatch = prompt.match(CURRENCY_PAIR_REGEX);
  if (pairMatch) {
    const rawAmt = pairMatch[1] ? Number(pairMatch[1].replace(/,/g, '')) : 1;
    const fromCode = resolveCurrencyCode(pairMatch[2]) || 'USD';
    const toCode = resolveCurrencyCode(pairMatch[3]) || 'INR';
    return {
      amount: Number.isFinite(rawAmt) && rawAmt > 0 ? rawAmt : 1,
      from: fromCode,
      to: toCode !== fromCode ? toCode : undefined,
    };
  }

  // Single currency match requires either an explicit numeric amount OR explicit exchange/rate/conversion intent
  const amountSingleMatch = prompt.match(CURRENCY_AMOUNT_SINGLE_REGEX);
  if (amountSingleMatch && CURRENCY_EXPLICIT_INTENT_REGEX.test(prompt)) {
    const rawAmt = Number(amountSingleMatch[1].replace(/,/g, ''));
    const fromCode = resolveCurrencyCode(amountSingleMatch[2]) || 'USD';
    return {
      amount: Number.isFinite(rawAmt) && rawAmt > 0 ? rawAmt : 1,
      from: fromCode,
    };
  }

  if (CURRENCY_EXPLICIT_INTENT_REGEX.test(prompt)) {
    const singleMatch = prompt.match(CURRENCY_SINGLE_REGEX);
    if (singleMatch) {
      const rawAmt = singleMatch[1] ? Number(singleMatch[1].replace(/,/g, '')) : 1;
      const fromCode = resolveCurrencyCode(singleMatch[2]) || 'USD';
      return {
        amount: Number.isFinite(rawAmt) && rawAmt > 0 ? rawAmt : 1,
        from: fromCode,
      };
    }
  }

  if (/\b(?:currency|exchange\s*rate|forex|करेंसी|मुद्रा\s*विनिमय|एक्सचेंज\s*रेट)\b/i.test(prompt)) {
    return { amount: 1, from: 'USD', to: 'INR' };
  }

  return null;
}

/**
 * Fetch real-time foreign exchange rates using Frankfurter ECB API + keyless open.er-api.com fallback
 */
export async function executeFrankfurterCurrencyTool(params: {
  amount?: number;
  from?: string;
  to?: string;
} = {}): Promise<CurrencyExchangeResult> {
  const amount = Number(params.amount) > 0 ? Number(params.amount) : 1;
  const rawFrom = (params.from || 'USD').toUpperCase().trim();
  const rawTo = (params.to || 'INR,EUR,GBP,JPY,CAD,AUD,CHF,SGD').toUpperCase().trim();

  const base = CURRENCY_TOKEN_MAP.get(rawFrom) || rawFrom;
  const parsedTargets = rawTo
    .split(',')
    .map((c) => CURRENCY_TOKEN_MAP.get(c.trim()) || c.trim())
    .filter((c) => c && c !== base);

  for (const ref of ['INR', 'USD', 'EUR', 'GBP']) {
    if (ref !== base && !parsedTargets.includes(ref)) {
      parsedTargets.push(ref);
    }
  }
  const target = parsedTargets.join(',');

  try {
    const url = `https://api.frankfurter.app/latest?amount=${amount}&from=${encodeURIComponent(base)}&to=${encodeURIComponent(target)}`;
    const res = await safeFetchPublicUrl(url, {}, { timeoutMs: 6000 });
    if (res.ok) {
      const data = (await res.json()) as {
        amount?: number;
        base?: string;
        date?: string;
        rates?: Record<string, number>;
      };
      if (data?.rates && Object.keys(data.rates).length > 0) {
        return {
          status: 'success',
          amount: data.amount || amount,
          base: data.base || base,
          date: data.date || new Date().toISOString().split('T')[0],
          rates: data.rates,
          converted: data.rates,
          source: 'Frankfurter Central Bank Exchange Rate API (Live)',
        };
      }
    }
  } catch {
    // Fall through to open.er-api.com keyless fallback
  }

  try {
    const erRes = await safeFetchPublicUrl(
      `https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`,
      {},
      { timeoutMs: 6000 }
    );
    if (!erRes.ok) {
      throw new Error(`Exchange API returned HTTP ${erRes.status}`);
    }
    const erData = (await erRes.json()) as {
      result?: string;
      time_last_update_utc?: string;
      rates?: Record<string, number>;
    };
    if (erData?.result === 'success' && erData?.rates) {
      const computedMap = new Map<string, number>();
      const rateEntries = Object.entries(erData.rates);
      for (const code of parsedTargets) {
        const rateVal = rateEntries.find(([k]) => k === code)?.[1];
        if (typeof rateVal === 'number') {
          computedMap.set(code, Math.round(rateVal * amount * 10000) / 10000);
        }
      }
      if (computedMap.size > 0) {
        const computed = Object.fromEntries(computedMap);
        return {
          status: 'success',
          amount,
          base,
          date: erData.time_last_update_utc
            ? new Date(erData.time_last_update_utc).toISOString().split('T')[0]
            : new Date().toISOString().split('T')[0],
          rates: computed,
          converted: computed,
          source: 'ExchangeRate Open API (Keyless Live Fallback)',
        };
      }
    }
    throw new Error('Exchange rates unavailable for requested currency');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Exchange rate lookup failed';
    return {
      status: 'error',
      amount,
      base,
      date: new Date().toISOString().split('T')[0],
      rates: {},
      source: 'Frankfurter Central Bank API',
      error: msg,
    };
  }
}

export interface WikipediaResult {
  status: 'success' | 'error';
  title: string;
  description?: string;
  extract: string;
  url?: string;
  thumbnailUrl?: string;
  source: string;
  error?: string;
}

interface WikiSummaryJson {
  title?: string;
  description?: string;
  extract?: string;
  type?: string;
  content_urls?: { desktop?: { page?: string } };
  thumbnail?: { source?: string };
}

interface WikiSearchJson {
  query?: { search?: Array<{ title?: string; snippet?: string }> };
}

async function fetchWikiSingleLang(query: string, lang: 'en' | 'hi'): Promise<WikipediaResult | null> {
  const cleanTitle = query.replace(/\s+/g, '_');
  const summaryUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanTitle)}`;
  const res = await safeFetchPublicUrl(
    summaryUrl,
    {
      headers: { 'User-Agent': 'TatvaAIStudio/1.0 (academic research & educational interface)' },
    },
    { timeoutMs: 5000 }
  );

  if (res.ok) {
    const data = (await res.json()) as WikiSummaryJson;
    if (data.extract && data.type !== 'disambiguation') {
      return {
        status: 'success',
        title: data.title || query,
        description: data.description,
        extract: data.extract,
        url: data.content_urls?.desktop?.page,
        thumbnailUrl: data.thumbnail?.source,
        source: `Wikipedia (${lang.toUpperCase()}) REST API`,
      };
    }
  }

  const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&utf8=&format=json&origin=*`;
  const searchRes = await safeFetchPublicUrl(
    searchUrl,
    {
      headers: { 'User-Agent': 'TatvaAIStudio/1.0 (academic research & educational interface)' },
    },
    { timeoutMs: 5000 }
  );
  if (searchRes.ok) {
    const sData = (await searchRes.json()) as WikiSearchJson;
    const firstHit = sData?.query?.search?.[0];
    if (firstHit?.title) {
      const hitSummaryUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(firstHit.title.replace(/\s+/g, '_'))}`;
      const hitRes = await safeFetchPublicUrl(
        hitSummaryUrl,
        {
          headers: { 'User-Agent': 'TatvaAIStudio/1.0' },
        },
        { timeoutMs: 5000 }
      );
      if (hitRes.ok) {
        const hitData = (await hitRes.json()) as WikiSummaryJson;
        if (hitData.extract || firstHit.snippet) {
          return {
            status: 'success',
            title: hitData.title || firstHit.title,
            description: hitData.description,
            extract: hitData.extract || (firstHit.snippet || '').replace(/<[^>]+>/g, ''),
            url: hitData.content_urls?.desktop?.page,
            thumbnailUrl: hitData.thumbnail?.source,
            source: `Wikipedia (${lang.toUpperCase()}) REST Search`,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Fetch verified encyclopedic, historical, and scientific knowledge via Wikipedia REST API
 */
export async function executeWikipediaTool(params: {
  query: string;
  lang?: 'en' | 'hi';
}): Promise<WikipediaResult> {
  const query = (params.query || '').trim();
  const preferredLang = params.lang || (/[^\u0000-\u007F]/.test(query) ? 'hi' : 'en');
  if (!query) {
    return { status: 'error', title: '', extract: '', source: 'wikipedia', error: 'Query is required' };
  }

  try {
    const primary = await fetchWikiSingleLang(query, preferredLang);
    if (primary) return primary;

    if (preferredLang === 'hi') {
      const fallbackEn = await fetchWikiSingleLang(query, 'en');
      if (fallbackEn) return fallbackEn;
    }

    return {
      status: 'error',
      title: query,
      extract: '',
      source: 'wikipedia',
      error: `No Wikipedia article found for "${query}"`,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Wikipedia lookup error';
    return {
      status: 'error',
      title: query,
      extract: '',
      source: 'wikipedia',
      error: msg,
    };
  }
}
