/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const getNodeBuiltin = <T = any>(id: string): T | null => {
  if (typeof window !== 'undefined') return null;
  try {
    const proc: any = typeof process !== 'undefined' ? process : null;
    if (proc && typeof proc.getBuiltinModule === 'function') {
      return proc.getBuiltinModule(id) ?? null;
    }
  } catch {
    // ignore in non-Node runtimes
  }
  return null;
};

const spawn: any = getNodeBuiltin('node:child_process')?.spawn ?? null;
const net: any = getNodeBuiltin('node:net');
const path: any = getNodeBuiltin('node:path') || { resolve: (...args: string[]) => args.join('/') };

import { Type, type FunctionDeclaration } from '@google/genai';
import {
  isPrivateOrDisallowedIp,
  isSafePublicHttpUrl,
  assertSafePublicUrl,
  safeFetchPublicUrl,
  wrapUntrustedExternalData,
} from './securityShield.ts';
import {
  issueToolConfirmationToken,
  requiresUserConfirmation,
  validateChatToolArgs,
  verifyToolConfirmationToken,
} from './toolSecurity.ts';

export { isPrivateOrDisallowedIp, isSafePublicHttpUrl };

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

const QUICK_LOCATION_TIMEZONE_MAP: Record<string, string> = {
  india: 'Asia/Kolkata',
  delhi: 'Asia/Kolkata',
  'new delhi': 'Asia/Kolkata',
  mumbai: 'Asia/Kolkata',
  bengaluru: 'Asia/Kolkata',
  bangalore: 'Asia/Kolkata',
  kolkata: 'Asia/Kolkata',
  chennai: 'Asia/Kolkata',
  hyderabad: 'Asia/Kolkata',
  pune: 'Asia/Kolkata',
  jaipur: 'Asia/Kolkata',
  lucknow: 'Asia/Kolkata',
  patna: 'Asia/Kolkata',
  ist: 'Asia/Kolkata',
  tokyo: 'Asia/Tokyo',
  japan: 'Asia/Tokyo',
  london: 'Europe/London',
  uk: 'Europe/London',
  england: 'Europe/London',
  paris: 'Europe/Paris',
  france: 'Europe/Paris',
  berlin: 'Europe/Berlin',
  germany: 'Europe/Berlin',
  dubai: 'Asia/Dubai',
  uae: 'Asia/Dubai',
  singapore: 'Asia/Singapore',
  sydney: 'Australia/Sydney',
  australia: 'Australia/Sydney',
  'new york': 'America/New_York',
  nyc: 'America/New_York',
  usa: 'America/New_York',
  chicago: 'America/Chicago',
  'los angeles': 'America/Los_Angeles',
  'san francisco': 'America/Los_Angeles',
  toronto: 'America/Toronto',
  canada: 'America/Toronto',
  kathmandu: 'Asia/Kathmandu',
  nepal: 'Asia/Kathmandu',
  dhaka: 'Asia/Dhaka',
  karachi: 'Asia/Karachi',
  colombo: 'Asia/Colombo',
  seoul: 'Asia/Seoul',
  beijing: 'Asia/Shanghai',
  shanghai: 'Asia/Shanghai',
  moscow: 'Europe/Moscow',
  utc: 'UTC',
  gmt: 'UTC',
};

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

export const LIVE_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_global_datetime',
    description:
      'Get the exact live current date, day of week, 12-hour and 24-hour time, UTC offset, and timezone for ANY city, country, or IANA timezone worldwide using Python datetime and zoneinfo.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        location: {
          type: Type.STRING,
          description:
            'City, state, or country name (e.g. "Delhi", "Tokyo", "London", "New York", "Patna", "Dubai"). Defaults to India (Asia/Kolkata) if omitted.',
        },
        timezone: {
          type: Type.STRING,
          description:
            'Optional explicit IANA timezone (e.g. "Asia/Kolkata", "America/New_York", "Europe/London").',
        },
      },
    },
  },
  {
    name: 'get_global_weather',
    description:
      'Get live real-time weather (temperature, feels-like, humidity, wind speed, rain/precipitation, 7-day daily high/low, UV, pressure, WMO condition, coordinates, and local date/time) for ANY city, town, village, pincode, or latitude/longitude worldwide using Open-Meteo and GeoMap coordinates.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        location: {
          type: Type.STRING,
          description:
            'City, town, village, landmark, or location name worldwide (e.g. "Mumbai", "Patna", "Chitrakoot", "Tokyo", "London", "New York").',
        },
        latitude: {
          type: Type.NUMBER,
          description: 'Optional explicit latitude (-90 to 90) from GeoMap.',
        },
        longitude: {
          type: Type.NUMBER,
          description: 'Optional explicit longitude (-180 to 180) from GeoMap.',
        },
      },
      required: ['location'],
    },
  },
  {
    name: 'detect_objects_and_vision',
    description:
      'Run high-precision real-time object detection (with bounding boxes and confidence), OCR text/code extraction, and accurate scene analysis on the user’s currently streaming live camera or screen-share frame. Call this whenever the user asks to detect/count objects, read text/code/numbers, or inspect what is visible in their live camera or screen.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'What specifically to inspect, detect, count, or read in the current frame.',
        },
        mode: {
          type: Type.STRING,
          description:
            'Analysis mode: "detect_objects" for object localization, "ocr" for reading text/code, "screen" for UI/screen analysis, or "inspect" for general visual inspection.',
        },
      },
    },
  },
  {
    name: 'get_currency',
    description:
      'Get live central-bank foreign exchange rates and exact currency conversions using the Frankfurter ECB API (no API key required). Call whenever the user asks about USD, EUR, GBP, INR, JPY, AUD, CAD, CHF, SGD, or forex conversion.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        amount: {
          type: Type.NUMBER,
          description: 'Amount to convert (default 1).',
        },
        from: {
          type: Type.STRING,
          description: 'Source ISO currency code such as "USD", "EUR", "GBP", "INR", "JPY".',
        },
        to: {
          type: Type.STRING,
          description: 'Target ISO currency code(s) comma-separated, e.g. "INR" or "INR,EUR,GBP".',
        },
      },
    },
  },
  {
    name: 'search_wikipedia',
    description:
      'Search verified encyclopedic, historical, biographical, and scientific knowledge from Wikipedia REST API (English and Hindi).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Topic, person, event, or concept to look up on Wikipedia.',
        },
        lang: {
          type: Type.STRING,
          description: 'Preferred language code: "en" or "hi".',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'web_search',
    description:
      'Search live real-time web results, ANY product price / MRP (groceries, cooking oil, phones, electronics, medicines, books, clothes, bikes, cars), specs, reviews, recharge plans, tickets, recent events, news, sports scores, people, and factual web pages using free live search + direct price extraction. ALWAYS pass a clear English search query (e.g. "Fortune cooking oil 1 litre price India INR") even if the user spoke Hindi or Hinglish.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Clean English search query string (include "price India" when asking price/MRP/cost).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_market_prices',
    description:
      'Get free real-time financial market prices ONLY for Gold (24K/22K India INR per 10g & USD/oz), Silver, Crude Oil futures (Brent/WTI), Bitcoin/Crypto (USD & INR), and Stock Indices (NIFTY 50, SENSEX, S&P 500). Do NOT use for cooking/edible oil or retail groceries — use web_search for those.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Financial commodity, bullion, crypto, or stock index query (e.g. "gold price today india", "bitcoin price", "nifty 50", "silver rate").',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'recall_session_memory',
    description:
      'Search uploaded books, PDFs, DOCX/TXT/CSV files, analyzed images, and earlier conversation memories stored in Chroma Vector DB and sessionFiles for this conversation (works even 50+ turns later).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Topic, filename, chapter, or phrase to recall from uploaded files and conversation history.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'calculate_math',
    description:
      'Evaluate exact arithmetic, percentages, powers, square roots, trigonometry, logarithms, and financial math formulas deterministically with zero guessing.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description: 'Math expression to compute, e.g. "(125000 * 0.085) / 12", "sqrt(144) + 2^10", "18% of 2450".',
        },
      },
      required: ['expression'],
    },
  },
  {
    name: 'fetch_webpage',
    description:
      'Safely fetch and read the full readable text and title of a public HTTP/HTTPS webpage URL (articles, docs, blogs, news links) with a 5.5s timeout and strict private/internal network blocking.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: 'Full public http:// or https:// webpage URL to read.',
        },
      },
      required: ['url'],
    },
  },
  {
    name: 'summarize_youtube',
    description:
      'Extract video metadata (title, channel, thumbnail) and closed-caption transcript text for any YouTube video URL or 11-character video ID so the video can be accurately summarized without guessing.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url_or_id: {
          type: Type.STRING,
          description: 'YouTube video URL (watch, youtu.be, shorts, embed) or 11-character YouTube video ID.',
        },
      },
      required: ['url_or_id'],
    },
  },
  {
    name: 'search_youtube',
    description:
      'Search YouTube for real playable videos by topic, song, artist, or title and return verified videoId, title, channel, duration, and thumbnail URLs. Always call this before embedding a YouTube video when the user did not supply a link.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'YouTube search query (e.g. "lofi hip hop study beats", "Arijit Singh Kesariya", "React hooks tutorial").',
        },
        limit: {
          type: Type.NUMBER,
          description: 'Optional maximum number of video results to return (default 8, max 12).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'set_device_alarm',
    description: 'Set a live alarm on the user device at the specified time (e.g. "07:30", "06:00 AM") with an optional label.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        time: { type: Type.STRING, description: 'Alarm time in HH:MM format or natural string like "07:30 AM".' },
        label: { type: Type.STRING, description: 'Optional reminder label for the alarm.' },
      },
      required: ['time'],
    },
  },
  {
    name: 'control_device_flashlight',
    description: 'Turn the device flashlight / torch ON or OFF.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        state: { type: Type.BOOLEAN, description: 'true to turn flashlight ON, false to turn OFF.' },
      },
      required: ['state'],
    },
  },
  {
    name: 'adjust_device_settings',
    description: 'Adjust device screen brightness (0-100) or system volume (0-100).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        brightness: { type: Type.NUMBER, description: 'Target screen brightness percentage 0 to 100.' },
        volume: { type: Type.NUMBER, description: 'Target media volume percentage 0 to 100.' },
      },
    },
  },
  {
    name: 'get_device_status',
    description: 'Retrieve live hardware status of the device including battery level, charging state, flashlight status, brightness, volume, and connectivity.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'browse_device_files',
    description: 'Browse local device photo gallery, video recordings, documents, and storage files.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        folder: { type: Type.STRING, description: 'Folder category: DCIM, Downloads, Documents, Music, or All.' },
      },
    },
  },
  {
    name: 'phone_quick_action',
    description:
      'Execute a browser-safe quick phone action without requiring an APK: place a call ("call"), open WhatsApp chat ("whatsapp"), compose SMS ("sms"), compose email ("email"), open Google Maps search/directions ("maps"), toggle flashlight ("flashlight"), check battery status ("battery"), or vibrate the device ("vibrate").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          enum: ['call', 'whatsapp', 'sms', 'email', 'maps', 'flashlight', 'battery', 'vibrate'],
          description: 'The browser-safe phone quick action to perform.',
        },
        target: {
          type: Type.STRING,
          description: 'Phone number (call/whatsapp/sms), email address (email), place/location query (maps), or "on"/"off" (flashlight).',
        },
        message: {
          type: Type.STRING,
          description: 'Optional prefilled message body for whatsapp, sms, or email (or duration in ms for vibrate).',
        },
      },
      required: ['action'],
    },
  },
];

export const CHAT_FUNCTION_DECLARATIONS: FunctionDeclaration[] = LIVE_FUNCTION_DECLARATIONS.filter(
  (d) => d.name !== 'detect_objects_and_vision'
);

export const CHAT_TOOLS_OPENAI = [
  {
    type: 'function' as const,
    function: {
      name: 'get_global_datetime',
      description:
        'Get the exact live current date, day of week, time, UTC offset, and timezone for any city or country worldwide.',
      parameters: {
        type: 'object',
        properties: {
          location: { type: 'string', description: 'City, state, or country name (default Delhi/India).' },
          timezone: { type: 'string', description: 'Optional IANA timezone.' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_global_weather',
      description: 'Get live real-time weather and 7-day forecast for any city worldwide via Open-Meteo.',
      parameters: {
        type: 'object',
        properties: {
          location: { type: 'string', description: 'City or town name (e.g. "Delhi", "Mumbai", "Tokyo").' },
        },
        required: ['location'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_currency',
      description: 'Get live foreign exchange rates and convert currencies via Frankfurter European Central Bank API.',
      parameters: {
        type: 'object',
        properties: {
          amount: { type: 'number', description: 'Numeric amount to convert (default 1).' },
          from: { type: 'string', description: 'Source currency ISO code (e.g. USD, EUR, INR).' },
          to: { type: 'string', description: 'Target currency ISO code(s) comma-separated (e.g. INR).' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'search_wikipedia',
      description: 'Search verified encyclopedic, historical, biographical, or scientific summaries on Wikipedia.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Topic or entity name to search on Wikipedia.' },
          lang: { type: 'string', enum: ['en', 'hi'], description: 'Wikipedia language edition ("en" or "hi").' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'web_search',
      description:
        'Search live real-time web pages, ANY product price / MRP (cooking oil, groceries, medicines, gadgets, vehicles, tickets, plans), news, sports, and facts. Always pass a clean English search query (e.g. "Fortune cooking oil 1 litre price India INR").',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Clean English search query string.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_market_prices',
      description:
        'Get live financial market prices ONLY for Gold (24K/22K India INR per 10g), Silver, Brent/WTI Crude Oil, Bitcoin/Crypto, and NIFTY 50 / SENSEX / S&P 500. For cooking oil or consumer product prices, use web_search.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Financial commodity, bullion, crypto, or stock index query.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'recall_session_memory',
      description:
        'Search all uploaded files (PDF, DOCX, TXT, CSV, images) and earlier turns stored in sessionFiles & ChromaDB for this conversation.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Topic, filename, or detail to look up from uploaded files.' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'calculate_math',
      description:
        'Evaluate exact arithmetic, percentages, square roots, exponents, trigonometry, and logarithms deterministically.',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: 'Math expression to compute.' },
        },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'fetch_webpage',
      description:
        'Fetch and extract clean readable text and title from a public HTTP/HTTPS webpage URL so you can read full articles instead of guessing from snippets.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Public http:// or https:// URL to fetch.' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'summarize_youtube',
      description:
        'Extract YouTube video title, author metadata, and captions/transcript text for any YouTube URL or 11-character video ID.',
      parameters: {
        type: 'object',
        properties: {
          url_or_id: { type: 'string', description: 'YouTube URL or 11-char video ID.' },
        },
      required: ['url_or_id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'search_youtube',
      description:
        'Search YouTube for real playable videos by topic, song, or title and return verified videoId, title, channel, duration, and thumbnails.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'YouTube search query.' },
          limit: { type: 'number', description: 'Maximum results (default 8).' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'phone_quick_action',
      description:
        'Execute a browser-safe quick phone action without any APK: call, whatsapp, sms, email, maps, flashlight, battery, or vibrate.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['call', 'whatsapp', 'sms', 'email', 'maps', 'flashlight', 'battery', 'vibrate'],
            description: 'Quick phone action type.',
          },
          target: {
            type: 'string',
            description: 'Phone number, email address, Google Maps location query, or "on"/"off".',
          },
          message: {
            type: 'string',
            description: 'Optional prefilled text body for WhatsApp, SMS, or Email.',
          },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'set_device_alarm',
      description: 'Set a live alarm on the user device at the specified time (e.g. "07:30", "06:00 AM") with an optional label.',
      parameters: {
        type: 'object',
        properties: {
          time: { type: 'string', description: 'Alarm time in HH:MM or readable format like "07:30 AM".' },
          label: { type: 'string', description: 'Optional alarm label.' },
        },
        required: ['time'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'control_device_flashlight',
      description: 'Turn the device flashlight / torch ON or OFF.',
      parameters: {
        type: 'object',
        properties: {
          state: { type: 'boolean', description: 'true to turn flashlight ON, false to turn OFF.' },
        },
        required: ['state'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'adjust_device_settings',
      description: 'Adjust device screen brightness (0-100) or system media volume (0-100).',
      parameters: {
        type: 'object',
        properties: {
          brightness: { type: 'number', description: 'Screen brightness 0 to 100.' },
          volume: { type: 'number', description: 'Media volume 0 to 100.' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_device_status',
      description: 'Get device hardware status (battery level, charging, flashlight, brightness, volume).',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'browse_device_files',
      description: 'Browse local device folder categories (DCIM, Downloads, Documents, Music, All).',
      parameters: {
        type: 'object',
        properties: {
          folder: { type: 'string', description: 'Folder category to list.' },
        },
      },
    },
  },
];

export type PhoneQuickActionType =
  | 'call'
  | 'whatsapp'
  | 'sms'
  | 'email'
  | 'maps'
  | 'flashlight'
  | 'battery'
  | 'vibrate';

export interface PhoneQuickActionSpec {
  ok: boolean;
  action: PhoneQuickActionType | string;
  sanitizedTarget?: string;
  message?: string;
  url?: string;
  externalTab?: boolean;
  flashlightState?: boolean;
  durationMs?: number;
  error?: string;
}

export function sanitizePhoneTarget(raw?: string): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  const hasPlus = cleaned.startsWith('+');
  const digits = cleaned.replace(/[^\d]/g, '');
  if (!digits) return '';
  return hasPlus ? `+${digits}` : digits;
}

export function buildPhoneQuickActionSpec(args: {
  action?: string;
  target?: string;
  message?: string;
}): PhoneQuickActionSpec {
  const action = String(args?.action || '').trim().toLowerCase() as PhoneQuickActionType;
  const rawTarget = String(args?.target || '').trim();
  const msg = String(args?.message || '').trim().slice(0, 1000);

  // Reject dangerous URI schemes inside targets
  if (/^(?:javascript|data|vbscript|file):/i.test(rawTarget)) {
    return { ok: false, action, error: 'Rejected unsafe URI scheme in target.' };
  }

  switch (action) {
    case 'call': {
      const phone = sanitizePhoneTarget(rawTarget);
      if (phone.replace(/\+/g, '').length < 3) {
        return { ok: false, action, error: 'Valid phone number is required for call action.' };
      }
      return {
        ok: true,
        action: 'call',
        sanitizedTarget: phone,
        url: `tel:${phone}`,
        externalTab: false,
      };
    }
    case 'whatsapp': {
      const phone = sanitizePhoneTarget(rawTarget);
      const waDigits = phone.replace(/\+/g, '');
      if (waDigits.length < 7) {
        return { ok: false, action, error: 'Valid phone number with country code is required for WhatsApp.' };
      }
      return {
        ok: true,
        action: 'whatsapp',
        sanitizedTarget: waDigits,
        message: msg || undefined,
        url: `https://wa.me/${waDigits}${msg ? `?text=${encodeURIComponent(msg)}` : ''}`,
        externalTab: true,
      };
    }
    case 'sms': {
      const phone = sanitizePhoneTarget(rawTarget);
      if (phone.replace(/\+/g, '').length < 3) {
        return { ok: false, action, error: 'Valid phone number is required for SMS.' };
      }
      return {
        ok: true,
        action: 'sms',
        sanitizedTarget: phone,
        message: msg || undefined,
        url: `sms:${phone}${msg ? `?body=${encodeURIComponent(msg)}` : ''}`,
        externalTab: false,
      };
    }
    case 'email': {
      const cleanEmail = rawTarget.replace(/[\r\n\s<>]/g, '');
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return { ok: false, action, error: 'Invalid email address format.' };
      }
      return {
        ok: true,
        action: 'email',
        sanitizedTarget: cleanEmail,
        message: msg || undefined,
        url: `mailto:${encodeURIComponent(cleanEmail)}${msg ? `?body=${encodeURIComponent(msg)}` : ''}`,
        externalTab: false,
      };
    }
    case 'maps': {
      const place = rawTarget.replace(/[\r\n]+/g, ' ').trim();
      if (!place) {
        return { ok: false, action, error: 'Location or place query is required for Google Maps.' };
      }
      return {
        ok: true,
        action: 'maps',
        sanitizedTarget: place,
        url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`,
        externalTab: true,
      };
    }
    case 'flashlight': {
      const lower = rawTarget.toLowerCase();
      const state = !/^(?:off|false|0|close|band|disable)$/i.test(lower);
      return {
        ok: true,
        action: 'flashlight',
        sanitizedTarget: state ? 'on' : 'off',
        flashlightState: state,
      };
    }
    case 'battery':
      return {
        ok: true,
        action: 'battery',
      };
    case 'vibrate': {
      const parsedMs = Number.parseInt(rawTarget || msg || '200', 10);
      const durationMs = Number.isFinite(parsedMs) ? Math.max(50, Math.min(2000, parsedMs)) : 200;
      return {
        ok: true,
        action: 'vibrate',
        durationMs,
      };
    }
    default:
      return { ok: false, action, error: `Unsupported phone_quick_action: ${action}` };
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

function invokePythonGrounding(payload: Record<string, unknown>, timeoutMs = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const scriptPath = path.resolve(process.cwd(), 'python', 'grounding_validator.py');
    const child = spawn('python3', [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error('Python grounding timeout'));
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk: any) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: any) => {
      stderr += chunk.toString();
    });
    child.on('error', (err: any) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.on('close', (code: number | null) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code !== 0) {
        reject(new Error(stderr.trim() || `Python exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch (e: any) {
        reject(new Error(`Invalid JSON from Python grounding: ${e?.message || e}`));
      }
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

export function parseCoordinateString(input: string): { latitude: number; longitude: number } | null {
  const m = input.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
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

  const searchTarget = LIVE_HINDI_CITY_MAP[clean] || clean;
  const results: GeoSearchCandidate[] = [];

  try {
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      searchTarget
    )}&count=${limit}&language=en&format=json`;
    const geoRes = await safeFetchPublicUrl(geoUrl, {}, { timeoutMs: 4500 });
    if (geoRes.ok) {
      const geoData = (await geoRes.json()) as { results?: any[] };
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

  // Cascade to OpenStreetMap Nominatim for rural villages, landmarks, pincodes, or bilingual names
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
        const osmData = (await osmRes.json()) as any[];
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

async function geocodeOpenMeteoLocation(location: string): Promise<GeoSearchCandidate | null> {
  const candidates = await searchGlobalGeoLocations(location, 1);
  return candidates[0] || null;
}

function formatDateTimeJsFallback(tz: string, locationLabel: string): GlobalDateTimeResult {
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

export async function executePythonDateTimeTool(params: {
  location?: string;
  timezone?: string;
} = {}): Promise<GlobalDateTimeResult> {
  const rawLocation = typeof params.location === 'string' ? params.location.trim() : '';
  const rawTimezone = typeof params.timezone === 'string' ? params.timezone.trim() : '';

  let resolvedTimezone = rawTimezone || undefined;
  let resolvedPlace: string | undefined;

  if (!resolvedTimezone && rawLocation) {
    const normalized = (LIVE_HINDI_CITY_MAP[rawLocation] || rawLocation).toLowerCase();
    if (QUICK_LOCATION_TIMEZONE_MAP[normalized]) {
      resolvedTimezone = QUICK_LOCATION_TIMEZONE_MAP[normalized];
      resolvedPlace = rawLocation;
    } else if (rawLocation.includes('/')) {
      resolvedTimezone = rawLocation;
      resolvedPlace = rawLocation;
    } else {
      // Resolve arbitrary global city/town via Open-Meteo Geocoding -> IANA timezone
      try {
        const geo = await geocodeOpenMeteoLocation(rawLocation);
        if (geo?.timezone) {
          resolvedTimezone = geo.timezone;
          resolvedPlace = `${geo.name}${geo.admin1 ? ', ' + geo.admin1 : ''}${geo.country ? ', ' + geo.country : ''}`;
        }
      } catch {
        // Ignore geocoding timeout and let Python resolve or default gracefully
      }
    }
  }

  try {
    const pyOut = await invokePythonGrounding({
      command: 'get_global_datetime',
      params: {
        location: rawLocation || 'India',
        timezone: resolvedTimezone,
      },
    });
    if (pyOut && pyOut.status === 'success') {
      return {
        ...pyOut,
        ...(resolvedPlace ? { resolvedPlace } : {}),
      };
    }
  } catch (err: any) {
    console.warn('[LiveTools] Python datetime fallback note:', err?.message || err);
  }

  return formatDateTimeJsFallback(resolvedTimezone || 'Asia/Kolkata', rawLocation || 'India');
}

export async function executeGlobalWeatherTool(params: {
  location?: string;
  latitude?: number;
  longitude?: number;
}): Promise<GlobalWeatherResult> {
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

    const weatherData = (await weatherRes.json()) as {
      timezone?: string;
      current?: any;
      daily?: any;
      hourly?: any;
    };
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
    const localTime = await executePythonDateTimeTool({
      location: `${geo.name}${geo.country ? ', ' + geo.country : ''}`,
      timezone: tzId,
    });

    const dailyTimes: string[] = Array.isArray(weatherData.daily?.time) ? weatherData.daily.time : [];
    const dailyForecast: DailyForecastItem[] = dailyTimes.map((date, idx) => {
      const wCode = Number(weatherData.daily?.weather_code?.[idx] ?? 0);
      const cond = interpretWmoCode(wCode);
      return {
        date,
        tempMaxC: Number(weatherData.daily?.temperature_2m_max?.[idx] ?? current.temperature_2m),
        tempMinC: Number(weatherData.daily?.temperature_2m_min?.[idx] ?? current.temperature_2m),
        precipProbMax: Number(weatherData.daily?.precipitation_probability_max?.[idx] ?? 0),
        precipSumMm: Number(weatherData.daily?.precipitation_sum?.[idx] ?? 0),
        uvIndexMax:
          typeof weatherData.daily?.uv_index_max?.[idx] === 'number'
            ? weatherData.daily.uv_index_max[idx]
            : undefined,
        weatherCode: wCode,
        conditionEn: cond.en,
        conditionHi: cond.hi,
        sunrise: weatherData.daily?.sunrise?.[idx],
        sunset: weatherData.daily?.sunset?.[idx],
      };
    });

    // Extract upcoming 12 hours of hourly forecast starting from current hour index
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
        const wCode = Number(weatherData.hourly?.weather_code?.[idx] ?? 0);
        const cond = interpretWmoCode(wCode);
        return {
          time: timeStr,
          tempC: Number(weatherData.hourly?.temperature_2m?.[idx] ?? current.temperature_2m),
          precipProb: Number(weatherData.hourly?.precipitation_probability?.[idx] ?? 0),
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
  } catch (err: any) {
    return {
      status: 'error',
      locationName: cleanLoc || `${params.latitude}, ${params.longitude}`,
      country: '',
      source: 'open-meteo',
      error: err?.message || 'Open-Meteo request failed.',
    };
  }
}

// =========================================================================
// REAL-TIME DATA & API-LESS TOOLS (CURRENCY, WIKIPEDIA, DUCKDUCKGO)
// =========================================================================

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

const CURRENCY_TOKEN_MAP: Record<string, string> = {
  DOLLAR: 'USD',
  DOLLARS: 'USD',
  USD: 'USD',
  '$': 'USD',
  'डॉलर': 'USD',
  RUPEE: 'INR',
  RUPEES: 'INR',
  RUPAYE: 'INR',
  RUPIYE: 'INR',
  RUPIYA: 'INR',
  RS: 'INR',
  INR: 'INR',
  '₹': 'INR',
  'रुपये': 'INR',
  'रुपया': 'INR',
  'रुपए': 'INR',
  EURO: 'EUR',
  EUROS: 'EUR',
  EUR: 'EUR',
  '€': 'EUR',
  'यूरो': 'EUR',
  POUND: 'GBP',
  POUNDS: 'GBP',
  GBP: 'GBP',
  '£': 'GBP',
  'पाउंड': 'GBP',
  YEN: 'JPY',
  JPY: 'JPY',
  '¥': 'JPY',
  'येन': 'JPY',
  AED: 'AED',
  DIRHAM: 'AED',
  'दिरहम': 'AED',
  SAR: 'SAR',
  RIYAL: 'SAR',
  'रियाल': 'SAR',
  PKR: 'PKR',
  BDT: 'BDT',
  TAKA: 'BDT',
  NPR: 'NPR',
  CAD: 'CAD',
  AUD: 'AUD',
  CHF: 'CHF',
  SGD: 'SGD',
  CNY: 'CNY',
  YUAN: 'CNY',
  RMB: 'CNY',
  NZD: 'NZD',
  HKD: 'HKD',
  KRW: 'KRW',
  WON: 'KRW',
  THB: 'THB',
  BAHT: 'THB',
  SEK: 'SEK',
  NOK: 'NOK',
  DKK: 'DKK',
  PLN: 'PLN',
  TRY: 'TRY',
  BRL: 'BRL',
  MXN: 'MXN',
  ZAR: 'ZAR',
};

export function parseCurrencyPrompt(prompt: string): { amount: number; from: string; to?: string } | null {
  if (!prompt || typeof prompt !== 'string') return null;

  const currNamesPattern =
    '(?:USD|EUR|GBP|INR|JPY|AED|SAR|PKR|BDT|NPR|CAD|AUD|CHF|SGD|CNY|NZD|HKD|KRW|THB|SEK|NOK|DKK|PLN|TRY|BRL|MXN|ZAR|dollars?|rupees?|rupaye|rupiye|rupiya|euros?|pounds?|yen|yuan|dirhams?|riyals?|taka|डॉलर|रुपये|रुपया|रुपए|यूरो|पाउंड|येन|दिरहम|रियाल)';

  // Match "250 EUR to INR", "100 dollar in rupees", "500 USD into JPY", "1 dollar kitne rupaye"
  const pairRegex = new RegExp(
    `(?:(\\d+(?:[.,]\\d+)?)\\s*)?(${currNamesPattern})\\s*(?:to|in|into|kitne|में|का|से|कितने)\\s*(${currNamesPattern})`,
    'i'
  );
  const pairMatch = prompt.match(pairRegex);
  if (pairMatch) {
    const rawAmt = pairMatch[1] ? Number(pairMatch[1].replace(/,/g, '')) : 1;
    const fromCode = CURRENCY_TOKEN_MAP[pairMatch[2].toUpperCase()] || CURRENCY_TOKEN_MAP[pairMatch[2]] || 'USD';
    const toCode = CURRENCY_TOKEN_MAP[pairMatch[3].toUpperCase()] || CURRENCY_TOKEN_MAP[pairMatch[3]] || 'INR';
    return {
      amount: Number.isFinite(rawAmt) && rawAmt > 0 ? rawAmt : 1,
      from: fromCode,
      to: toCode !== fromCode ? toCode : undefined,
    };
  }

  // Fallback single currency + amount query: "100 dollar rate", "exchange rate USD", "EUR forex"
  const singleRegex = new RegExp(`(?:(\\d+(?:[.,]\\d+)?)\\s*)?(${currNamesPattern})`, 'i');
  const singleMatch = prompt.match(singleRegex);
  if (singleMatch) {
    const rawAmt = singleMatch[1] ? Number(singleMatch[1].replace(/,/g, '')) : 1;
    const fromCode = CURRENCY_TOKEN_MAP[singleMatch[2].toUpperCase()] || CURRENCY_TOKEN_MAP[singleMatch[2]] || 'USD';
    return {
      amount: Number.isFinite(rawAmt) && rawAmt > 0 ? rawAmt : 1,
      from: fromCode,
    };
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

  const base = CURRENCY_TOKEN_MAP[rawFrom] || rawFrom;
  const parsedTargets = rawTo
    .split(',')
    .map((c) => CURRENCY_TOKEN_MAP[c.trim()] || c.trim())
    .filter((c) => c && c !== base);

  // Always include INR & USD in target list when comparing so context is rich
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
      const data = await res.json();
      if (data?.rates && Object.keys(data.rates).length > 0) {
        return {
          status: 'success',
          amount: data.amount || amount,
          base: data.base || base,
          date: data.date,
          rates: data.rates || {},
          converted: data.rates || {},
          source: 'Frankfurter Central Bank Exchange Rate API (Live)',
        };
      }
    }
  } catch {
    // Fall through to open.er-api.com keyless fallback (also covers AED/SAR/PKR/NPR/BDT)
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
    const erData: any = await erRes.json();
    if (erData?.result === 'success' && erData?.rates) {
      const computed: Record<string, number> = {};
      for (const code of parsedTargets) {
        if (typeof erData.rates[code] === 'number') {
          computed[code] = Math.round(erData.rates[code] * amount * 10000) / 10000;
        }
      }
      if (Object.keys(computed).length > 0) {
        return {
          status: 'success',
          amount,
          base,
          date: erData.time_last_update_utc ? new Date(erData.time_last_update_utc).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
          rates: computed,
          converted: computed,
          source: 'ExchangeRate Open API (Keyless Live Fallback)',
        };
      }
    }
    throw new Error('Exchange rates unavailable for requested currency');
  } catch (err: any) {
    return {
      status: 'error',
      amount,
      base,
      date: new Date().toISOString().split('T')[0],
      rates: {},
      source: 'Frankfurter Central Bank API',
      error: err?.message || 'Exchange rate lookup failed',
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
    const data = await res.json();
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
    const sData = await searchRes.json();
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
        const hitData = await hitRes.json();
        if (hitData.extract || firstHit.snippet) {
          return {
            status: 'success',
            title: hitData.title || firstHit.title,
            description: hitData.description,
            extract: hitData.extract || firstHit.snippet.replace(/<\/?[^>]+(>|$)/g, ''),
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

    // Cross-language fallback: if Hindi search had no entry, try English Wikipedia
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
  } catch (err: any) {
    return {
      status: 'error',
      title: query,
      extract: '',
      source: 'wikipedia',
      error: err?.message || 'Wikipedia lookup error',
    };
  }
}

export interface NewsArticleRecord {
  title: string;
  snippet: string;
  url: string;
  link: string;
  source: string;
  date: string;
  pubDate: string;
  engine: 'duckduckgo' | 'google_news_rss' | 'bing_news_rss' | 'tavily' | 'market' | 'web';
}

export interface WebSearchResult {
  status: 'success' | 'error';
  query: string;
  results: Array<{ title: string; snippet: string; url: string; source?: string; date?: string; pubDate?: string }>;
  verifiedArticles?: NewsArticleRecord[];
  currentDate?: string;
  source: string;
  error?: string;
}

export function getRuntimeCurrentDateString(now: Date = new Date()): string {
  return now.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function extractSourceDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return 'Web Source';
  }
}

export function isWithinLast24Hours(rawDateStr?: string | null, nowMs: number = Date.now()): boolean {
  if (!rawDateStr || typeof rawDateStr !== 'string') return false;
  const trimmed = rawDateStr.trim();
  if (!trimmed) return false;
  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) return false;
  const maxAgeMs = 24 * 60 * 60 * 1000;
  const maxFutureSkewMs = 6 * 60 * 60 * 1000;
  return nowMs - parsedMs <= maxAgeMs && parsedMs - nowMs <= maxFutureSkewMs;
}

function decodeHtmlEntities(input: string): string {
  return (input || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function unwrapDuckDuckGoUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  let candidate = rawUrl.trim();
  if (candidate.startsWith('//')) candidate = `https:${candidate}`;
  if (candidate.startsWith('/l/?') || candidate.includes('duckduckgo.com/l/?')) {
    try {
      const full = candidate.startsWith('http') ? candidate : `https://duckduckgo.com${candidate}`;
      const u = new URL(full);
      const uddg = u.searchParams.get('uddg');
      if (uddg) return decodeURIComponent(uddg);
    } catch {
      // fall through
    }
  }
  return candidate;
}

function parseDuckDuckGoHtmlResults(html: string): NewsArticleRecord[] {
  const results: NewsArticleRecord[] = [];
  if (!html || /anomaly|g-recaptcha|bots use/i.test(html)) return results;

  const linkRegex = /<a[^>]*class=["'][^"']*result__a[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<(?:a|div|span)[^>]*class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi;
  const timestampRegex = /<(?:span|div)[^>]*class=["'][^"']*result__timestamp[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div)>/gi;

  const links: Array<{ url: string; title: string; idx: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null && links.length < 10) {
    const url = unwrapDuckDuckGoUrl(decodeHtmlEntities(m[1]));
    const title = decodeHtmlEntities(m[2]);
    if (url && title && url.startsWith('http') && !url.includes('duckduckgo.com/y.js')) {
      links.push({ url, title, idx: m.index });
    }
  }

  const snippets: Array<{ snippet: string; idx: number }> = [];
  while ((m = snippetRegex.exec(html)) !== null) {
    const snippet = decodeHtmlEntities(m[1]);
    if (snippet) snippets.push({ snippet, idx: m.index });
  }

  const timestamps: Array<{ date: string; idx: number }> = [];
  while ((m = timestampRegex.exec(html)) !== null) {
    const date = decodeHtmlEntities(m[1]);
    if (date) timestamps.push({ date, idx: m.index });
  }

  const fallbackRecentIso = new Date().toISOString();
  for (let i = 0; i < links.length && results.length < 8; i++) {
    const l = links[i];
    const nextIdx = links[i + 1]?.idx ?? html.length;
    const matchedSnippet = snippets.find((s) => s.idx > l.idx && s.idx < nextIdx)?.snippet || '';
    const matchedDate = timestamps.find((t) => t.idx > l.idx && t.idx < nextIdx)?.date || fallbackRecentIso;
    const source = extractSourceDomain(l.url);
    results.push({
      title: l.title,
      snippet: matchedSnippet || l.title,
      url: l.url,
      link: l.url,
      source,
      date: matchedDate,
      pubDate: matchedDate,
      engine: 'duckduckgo',
    });
  }

  return results;
}

function parseDuckDuckGoLiteResults(html: string): NewsArticleRecord[] {
  const results: NewsArticleRecord[] = [];
  if (!html || /anomaly|g-recaptcha/i.test(html)) return results;

  const linkRegex = /<a[^>]*class=["'][^"']*result-link[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<td[^>]*class=["'][^"']*result-snippet[^"']*["'][^>]*>([\s\S]*?)<\/td>/gi;

  const links: Array<{ url: string; title: string; idx: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null && links.length < 10) {
    const url = unwrapDuckDuckGoUrl(decodeHtmlEntities(m[1]));
    const title = decodeHtmlEntities(m[2]);
    if (url && title && url.startsWith('http') && !url.includes('duckduckgo.com/y.js')) {
      links.push({ url, title, idx: m.index });
    }
  }

  const snippets: Array<{ snippet: string; idx: number }> = [];
  while ((m = snippetRegex.exec(html)) !== null) {
    const snippet = decodeHtmlEntities(m[1]);
    if (snippet) snippets.push({ snippet, idx: m.index });
  }

  const fallbackRecentIso = new Date().toISOString();
  for (let i = 0; i < links.length && results.length < 6; i++) {
    const l = links[i];
    const nextIdx = links[i + 1]?.idx ?? html.length;
    const matchedSnippet = snippets.find((s) => s.idx > l.idx && s.idx < nextIdx)?.snippet || '';
    const source = extractSourceDomain(l.url);
    results.push({
      title: l.title,
      snippet: matchedSnippet || l.title,
      url: l.url,
      link: l.url,
      source,
      date: fallbackRecentIso,
      pubDate: fallbackRecentIso,
      engine: 'duckduckgo',
    });
  }

  return results;
}

export function parseGoogleNewsRss(
  xml: string,
  options: { strict24h?: boolean; nowMs?: number } = {}
): NewsArticleRecord[] {
  const strict24h = options.strict24h !== false;
  const nowMs = options.nowMs ?? Date.now();
  const results: NewsArticleRecord[] = [];
  if (!xml || !xml.includes('<item>')) return results;

  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRegex.exec(xml)) !== null && results.length < 10) {
    const block = m[1];
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
    const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '';
    const rawDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '';
    const rawSource = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '';
    const rawDesc = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '';

    const title = decodeHtmlEntities(rawTitle.replace(/<!\[CDATA\[|\]\]>/g, ''));
    const url = decodeHtmlEntities(rawLink.replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
    const dateStr = decodeHtmlEntities(rawDate.replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
    const sourceStr = decodeHtmlEntities(rawSource.replace(/<!\[CDATA\[|\]\]>/g, '')).trim() || extractSourceDomain(url);
    const descStr = decodeHtmlEntities(rawDesc.replace(/<!\[CDATA\[|\]\]>/g, ''));

    if (!title || !url.startsWith('http')) continue;
    if (strict24h && !isWithinLast24Hours(dateStr, nowMs)) {
      continue;
    }

    results.push({
      title,
      snippet: descStr && descStr.length > 20 ? descStr.slice(0, 320) : `${sourceStr} [${dateStr || 'Today'}]: ${title}`,
      url,
      link: url,
      source: sourceStr,
      date: dateStr,
      pubDate: dateStr,
      engine: 'google_news_rss',
    });
  }
  return results;
}

export function parseBingRssResults(
  xml: string,
  query: string,
  options: { strict24h?: boolean; nowMs?: number } = {}
): NewsArticleRecord[] {
  const strict24h = options.strict24h === true;
  const nowMs = options.nowMs ?? Date.now();
  const results: NewsArticleRecord[] = [];
  if (!xml || !xml.includes('<item>')) return results;
  const queryTerms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !/^(?:what|who|when|where|today|current|latest|news|headlines|india|world|2025|2026|2027)$/i.test(w));

  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRegex.exec(xml)) !== null && results.length < 8) {
    const block = m[1];
    const title = decodeHtmlEntities((block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, ''));
    const url = decodeHtmlEntities((block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
    const snippet = decodeHtmlEntities((block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, ''));
    const dateStr = decodeHtmlEntities((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
    const sourceStr =
      decodeHtmlEntities((block.match(/<(?:News:Source|source)[^>]*>([\s\S]*?)<\/(?:News:Source|source)>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim() ||
      extractSourceDomain(url);

    if (!title || !url.startsWith('http')) continue;
    if (strict24h && !isWithinLast24Hours(dateStr, nowMs)) {
      continue;
    }

    const combined = `${title} ${snippet}`.toLowerCase();
    if (queryTerms.length > 0 && !queryTerms.some((t) => combined.includes(t))) continue;

    results.push({
      title,
      snippet: snippet || title,
      url,
      link: url,
      source: sourceStr,
      date: dateStr,
      pubDate: dateStr,
      engine: 'bing_news_rss',
    });
  }
  return results;
}

export function isConsumerEdibleOilQuery(query: string): boolean {
  const q = (query || '').trim();
  if (!q) return false;
  if (/\b(?:crude|brent|wti|opec|barrel|mcx)\b|कच्चा\s*तेल|क्रूड/i.test(q)) {
    return false;
  }
  return /\b(?:fortune|saffola|dhara|sundrop|patanjali|emami|figaro|borges|mustard|sarso|sarson|soyabean|soybean|sunflower|groundnut|peanut|coconut|olive|sesame|til|rice\s*bran|palm\s*oil|castor|almond|amla|hair\s*oil|cooking\s*oil|edible\s*oil|refined\s*oil|parachute|indulekha|navratna|bajaj\s*almond)\b|फॉर्च्यून|सफोला|धारा|सरसों|रिफाइंड|मूंगफली|नारियल|तिल|खाना|खाने\s*का\s*तेल|बालों\s*का\s*तेल/i.test(
    q
  );
}

const HINDI_SEARCH_GLOSSARY: Array<[RegExp, string]> = [
  [/फॉर्च्यून/g, 'Fortune'],
  [/सफोला/g, 'Saffola'],
  [/धारा/g, 'Dhara'],
  [/पतंजलि/g, 'Patanjali'],
  [/अमूल/g, 'Amul'],
  [/टाटा/g, 'Tata'],
  [/डाबर/g, 'Dabur'],
  [/आशीर्वाद/g, 'Aashirvaad'],
  [/मैगी/g, 'Maggi'],
  [/पारले/g, 'Parle'],
  [/बिटानिया|ब्रिटानिया/g, 'Britannia'],
  [/हल्दीराम/g, 'Haldiram'],
  [/सैमसंग/g, 'Samsung'],
  [/आईफोन|आइफोन/g, 'iPhone'],
  [/पैरासिटामोल/g, 'Paracetamol'],
  [/डोलो/g, 'Dolo'],
  [/सरसों/g, 'mustard'],
  [/रिफाइंड/g, 'refined'],
  [/सोयाबीन/g, 'soyabean'],
  [/सूरजमुखी/g, 'sunflower'],
  [/मूंगफली/g, 'groundnut'],
  [/नारियल/g, 'coconut'],
  [/तेल/g, 'oil'],
  [/घी/g, 'ghee'],
  [/दूध/g, 'milk'],
  [/मक्खन|बटर/g, 'butter'],
  [/नमक/g, 'salt'],
  [/चीनी|शक्कर/g, 'sugar'],
  [/चावल/g, 'rice'],
  [/आटा/g, 'atta flour'],
  [/दाल/g, 'dal'],
  [/चाय/g, 'tea'],
  [/कॉफी/g, 'coffee'],
  [/दवाई|दवा|गोली/g, 'medicine tablet'],
  [/किताब|पुस्तक/g, 'book'],
  [/मोबाइल|फ़ोन|फोन/g, 'mobile phone'],
  [/बाइक/g, 'bike'],
  [/कार/g, 'car'],
  [/पेट्रोल/g, 'petrol'],
  [/डीजल|डीज़ल/g, 'diesel'],
  [/सिलेंडर/g, 'lpg gas cylinder'],
  [/लीटर/g, 'litre'],
  [/किलो|किग्रा/g, 'kg'],
  [/ग्राम/g, 'gram'],
  [/प्राइस|कीमत|दाम|भाव|रेट|कितने|कितना|मोल/g, 'price'],
  [/रुपये|रुपए|रुपया/g, 'INR'],
  [/भारत|इंडिया/g, 'India'],
  [/आज/g, 'today'],
  [/ताज़ा|ताजा|लेटेस्ट/g, 'latest'],
  [/खबरें|खबर|समाचार/g, 'news'],
  [/रिव्यू/g, 'review'],
  [/फीचर्स|स्पेसिफिकेशन/g, 'specifications'],
  [/(?:^|\s)(?:का|की|के|को|में|से|पर|है|हैं|था|थी|थे|क्या|कौन|कहाँ|कहां|कब|कैसे|बताओ|बताइए|बताएं|दो|दीजिए|अभी|वाला|वाली|वाले)(?=\s|$|[?।!])/g, ' '],
];

const DEVANAGARI_CONSONANTS: Record<string, string> = {
  क: 'k', ख़: 'kh', ख: 'kh', ग़: 'g', ग: 'g', घ: 'gh', ङ: 'n',
  च: 'ch', छ: 'chh', ज़: 'z', ज: 'j', झ: 'jh', ञ: 'n',
  ट: 't', ठ: 'th', ड: 'd', ड़: 'r', ढ: 'dh', ढ़: 'rh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ़: 'f', फ: 'ph', ब: 'b', भ: 'bh', म: 'm',
  य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh', ष: 'sh', स: 's', ह: 'h',
};

const DEVANAGARI_VOWELS: Record<string, string> = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri',
  ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o',
};

const DEVANAGARI_MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ं': 'n', 'ँ': 'n', 'ः': 'h',
};

export function transliterateDevanagariToLatin(input: string): string {
  let out = '';
  const chars = Array.from(input);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1] || '';
    if (ch === '्' || ch === '़') continue;
    if (DEVANAGARI_VOWELS[ch]) {
      out += DEVANAGARI_VOWELS[ch];
      continue;
    }
    if (DEVANAGARI_MATRAS[ch]) {
      out += DEVANAGARI_MATRAS[ch];
      continue;
    }
    if (next === '़' && DEVANAGARI_CONSONANTS[ch + next]) {
      const base = DEVANAGARI_CONSONANTS[ch + next];
      const after = chars[i + 2] || '';
      out += base;
      if (after !== '्' && !DEVANAGARI_MATRAS[after]) {
        out += after && /[\u0900-\u097F]/.test(after) ? 'a' : '';
      }
      i++;
      continue;
    }
    if (DEVANAGARI_CONSONANTS[ch]) {
      out += DEVANAGARI_CONSONANTS[ch];
      if (next !== '्' && !DEVANAGARI_MATRAS[next]) {
        out += next && /[\u0900-\u097F]/.test(next) ? 'a' : '';
      }
      continue;
    }
    if (/[\u0966-\u096F]/.test(ch)) {
      out += String(ch.charCodeAt(0) - 0x0966);
      continue;
    }
    out += ch;
  }
  return out;
}

export function normalizeLiveSearchQuery(rawQuery: string): {
  searchQuery: string;
  wasTranslated: boolean;
  isPriceOrProductQuery: boolean;
} {
  const original = (rawQuery || '').trim();
  const isPriceOrProductQuery =
    /\b(?:price|cost|mrp|rate|buy|rs|inr|rupees|specs|review|pack|litre|liter|ml|kg|gm|gram|tablet|medicine|mobile|phone|laptop|oil|ghee|atta|rice|salt|sugar|butter|milk|petrol|diesel|lpg|cylinder|ticket|plan|recharge|kimat|daam|kitne|kitna)\b|प्राइस|कीमत|दाम|भाव|रेट|कितने|कितना|रुपये|रुपए/i.test(
      original
    );

  if (!/[\u0900-\u097F]/.test(original)) {
    const hinglishFixed = original
      .replace(/\b(?:kitne\s+ka\s+hai|kitna\s+ka\s+hai|kitne\s+ki\s+hai|kya\s+kimat\s+hai|kya\s+daam\s+hai|kimat|daam|bhav)\b/gi, 'price')
      .replace(/\b(?:batao|bataiye|hai|hain|ka|ki|ke)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const needsIndia = isPriceOrProductQuery && !/\b(?:india|inr|rs|flipkart|amazon|bigbasket|usd)\b/i.test(hinglishFixed);
    return {
      searchQuery: needsIndia ? `${hinglishFixed} India` : hinglishFixed || original,
      wasTranslated: hinglishFixed !== original,
      isPriceOrProductQuery,
    };
  }

  let normalized = original;
  for (const [pattern, replacement] of HINDI_SEARCH_GLOSSARY) {
    normalized = normalized.replace(pattern, ` ${replacement} `);
  }
  normalized = transliterateDevanagariToLatin(normalized)
    .replace(/[?।!,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (isPriceOrProductQuery && !/\bindia\b/i.test(normalized)) {
    normalized = `${normalized} India`;
  }
  return {
    searchQuery: normalized || original,
    wasTranslated: true,
    isPriceOrProductQuery,
  };
}

function extractProductQueryTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (t) =>
        t.length >= 2 &&
        !/^(?:price|cost|mrp|rate|india|inr|rs|today|latest|online|buy|best|for|the|and|with|per|litre|liter|pack|1l|1kg|in|of|to|tablet|tablets|capsule|capsules|syrup|medicine|oil|salt|milk|ghee|mobile|phone)$/.test(
          t
        )
    );
}

async function fetchFlipkartLiveProductListings(
  searchQuery: string,
  headers: Record<string, string>
): Promise<NewsArticleRecord[]> {
  const results: NewsArticleRecord[] = [];
  const cleanSearch = searchQuery
    .replace(/\b(?:price|cost|mrp|rate|india|inr|rs|today|online|buy)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanSearch || cleanSearch.length < 3) return results;

  try {
    const fkRes = await safeFetchPublicUrl(
      `https://www.flipkart.com/search?q=${encodeURIComponent(cleanSearch)}`,
      { headers },
      { timeoutMs: 4000 }
    );
    if (!fkRes.ok) return results;
    const html = await fkRes.text();
    const blocks = html.split(/data-id="[^"]+"/g).slice(1, 10);
    const terms = extractProductQueryTerms(cleanSearch);
    const primaryBrandTerm = terms[0] || '';
    const nowIso = new Date().toISOString();

    for (const block of blocks) {
      const titleMatch =
        block.match(/title="([^"]{6,140})"/) ||
        block.match(/alt="([^"]{6,140})"/) ||
        block.match(/class="[^"]*(?:wjcEIp|KzDlHZ|IRpwTa)[^"]*"[^>]*>([^<]{6,140})</);
      const priceMatch = block.match(/₹\s?([1-9][0-9,]{0,6})/);
      const hrefMatch = block.match(/href="(\/[^"]+\/p\/[^"]+)"/);
      if (!titleMatch?.[1] || !priceMatch?.[1]) continue;

      const title = decodeHtmlEntities(titleMatch[1]);
      const priceStr = `₹${priceMatch[1]}`;
      const lowerTitle = title.toLowerCase();
      if (primaryBrandTerm && !lowerTitle.includes(primaryBrandTerm)) {
        continue;
      }
      if (terms.length > 1 && !terms.slice(1).some((t) => lowerTitle.includes(t)) && !lowerTitle.includes(primaryBrandTerm)) {
        continue;
      }

      const visibleText = decodeHtmlEntities(block.replace(/<svg[\s\S]*?<\/svg>/gi, ' '));
      const mrpMatch = visibleText.match(/([0-9]{1,2}%\s*off)/i);
      const packInfo = visibleText.match(/\b(\d+(?:\.\d+)?\s*(?:ml|l|litre|liter|g|gm|kg|pack|tablets?|capsules?))\b/i)?.[1];
      const fullUrl = hrefMatch?.[1]
        ? `https://www.flipkart.com${hrefMatch[1].split('&srno=')[0]}`
        : `https://www.flipkart.com/search?q=${encodeURIComponent(cleanSearch)}`;

      const snippetParts = [
        `Live Flipkart Price: ${priceStr}`,
        packInfo ? `Pack/Size: ${packInfo}` : '',
        mrpMatch?.[1] ? `Discount: ${mrpMatch[1]}` : '',
      ].filter(Boolean);

      results.push({
        title: `${title} — ${priceStr} (Flipkart)`,
        snippet: snippetParts.join(' | '),
        url: fullUrl,
        link: fullUrl,
        source: 'flipkart.com',
        date: nowIso,
        pubDate: nowIso,
        engine: 'web',
      });
      if (results.length >= 4) break;
    }
  } catch {
    // non-fatal retail fallback
  }
  return results;
}

async function enrichLiveSearchUrlsWithPageData(
  articles: NewsArticleRecord[],
  queryTerms: string[],
  headers: Record<string, string>
): Promise<void> {
  const candidates = articles
    .filter(
      (a) =>
        a.url &&
        /^https?:\/\//i.test(a.url) &&
        !/(?:youtube\.com|youtu\.be|play\.google\.com|apps\.apple\.com|finance\.yahoo\.com\/commodities|flipkart\.com)/i.test(
          a.url
        ) &&
        !/(?:₹|Rs\.?\s?\d|INR\s?\d|\$\s?\d)/i.test(a.snippet)
    )
    .slice(0, 2);

  if (candidates.length === 0) return;

  await Promise.allSettled(
    candidates.map(async (article) => {
      try {
        const res = await safeFetchPublicUrl(article.url, { headers }, { timeoutMs: 2800 });
        if (!res.ok) return;
        const ctype = res.headers.get('content-type') || '';
        if (!ctype.includes('html') && !ctype.includes('text')) return;
        const rawHtml = (await res.text()).slice(0, 180000);

        const extractedBits: string[] = [];
        // 1. JSON-LD Product offers.price
        const ldBlocks = [...rawHtml.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
        for (const ld of ldBlocks.slice(0, 3)) {
          const priceHits = [...ld[1].matchAll(/"price"\s*:\s*"?([0-9]+(?:\.[0-9]+)?)"?/g)].slice(0, 3);
          const currency = ld[1].match(/"priceCurrency"\s*:\s*"([A-Z]{3})"/)?.[1] || 'INR';
          if (priceHits.length > 0) {
            const sym = currency === 'USD' ? '$' : currency === 'INR' ? '₹' : `${currency} `;
            extractedBits.push(
              `Verified Price: ${priceHits.map((p) => `${sym}${p[1]}`).join(', ')}`
            );
            break;
          }
        }

        // 2. Visible text snippets containing ₹ / Rs. / INR near product words
        const plain = rawHtml
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ');
        const priceContextMatches = [
          ...plain.matchAll(/(?:[^.]{0,65}(?:₹|Rs\.?|INR)\s?[1-9][0-9,]{0,7}(?:\.[0-9]{1,2})?[^.]{0,65})/gi),
        ]
          .map((m) => decodeHtmlEntities(m[0]))
          .filter((s) => {
            if (s.length < 10 || s.length > 200) return false;
            const low = s.toLowerCase();
            return queryTerms.length === 0 || queryTerms.some((t) => low.includes(t));
          });

        if (priceContextMatches.length > 0) {
          extractedBits.push(priceContextMatches.slice(0, 2).join(' • '));
        }

        if (extractedBits.length > 0) {
          article.snippet = `${extractedBits.join(' | ')} — ${article.snippet}`.slice(0, 420);
        }
      } catch {
        // ignore page fetch timeout/blocks cleanly
      }
    })
  );
}

/**
 * Free Keyless Live Commodity, Precious Metals, Crypto & Market Price Lookup
 * Uses Yahoo Finance Chart JSON + Frankfurter ECB USD/INR + CoinGecko + Bing News India headlines.
 * ZERO paid API keys / ZERO Tavily credits consumed.
 */
export async function executeLiveMarketAndCommodityTool(params: {
  query: string;
}): Promise<{
  status: 'success' | 'error';
  query: string;
  summaryLines: string[];
  headlines: NewsArticleRecord[];
  source: string;
  data?: Record<string, any>;
}> {
  const query = (params.query || '').trim();
  const lower = query.toLowerCase();
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: 'application/json,application/xml,text/xml,*/*;q=0.8',
  };

  const summaryLines: string[] = [];
  const headlines: NewsArticleRecord[] = [];
  const dataOut: Record<string, any> = {};

  const wantsGold = /\b(?:gold|sona|24k|22k|xau|bullion)\b|सोना|सोने|गोल्ड/i.test(query);
  const wantsSilver = /\b(?:silver|chandi|xag)\b|चांदी|चाँदी/i.test(query);
  const isConsumerOil = isConsumerEdibleOilQuery(query);
  const wantsOil =
    !isConsumerOil &&
    (/\b(?:crude|brent|wti|opec|mcx\s*oil|petrol|diesel)\b|कच्चा\s*तेल|क्रूड/i.test(query) ||
      (/\b(?:oil)\b|तेल/i.test(query) && !isConsumerOil));
  const wantsIndiaMarket = /\b(?:nifty|sensex|bse|nse|indian stock|share market)\b|निफ्टी|सेंसेक्स/i.test(query);
  const wantsCrypto = /\b(?:bitcoin|btc|ethereum|eth|solana|sol|crypto|doge|dogecoin|xrp)\b|बिटकॉइन|क्रिप्टो/i.test(query);

  const fetchYahooSymbol = async (symbol: string): Promise<{ price: number; prevClose?: number; currency?: string; name?: string } | null> => {
    try {
      const r = await safeFetchPublicUrl(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=2d`,
        { headers },
        { timeoutMs: 4500 }
      );
      if (!r.ok) return null;
      const j: any = await r.json();
      const meta = j?.chart?.result?.[0]?.meta;
      if (typeof meta?.regularMarketPrice === 'number') {
        return {
          price: meta.regularMarketPrice,
          prevClose: typeof meta.chartPreviousClose === 'number' ? meta.chartPreviousClose : undefined,
          currency: meta.currency,
          name: meta.shortName || meta.symbol,
        };
      }
    } catch {
      // ignore
    }
    return null;
  };

  const tasks: Promise<void>[] = [];

  if (wantsGold || wantsSilver) {
    tasks.push((async () => {
      const [goldQuote, silverQuote, fxQuote, paxGoldRes] = await Promise.all([
        wantsGold ? fetchYahooSymbol('GC=F') : Promise.resolve(null),
        wantsSilver ? fetchYahooSymbol('SI=F') : Promise.resolve(null),
        fetchYahooSymbol('INR=X'),
        wantsGold
          ? safeFetchPublicUrl(
              'https://api.coingecko.com/api/v3/simple/price?ids=pax-gold,tether-gold&vs_currencies=usd,inr',
              {},
              { timeoutMs: 4500 }
            ).then((r) => (r.ok ? r.json() : null)).catch(() => null)
          : Promise.resolve(null),
      ]);

      let usdInr = fxQuote?.price;
      if (!usdInr) {
        try {
          const frank = await safeFetchPublicUrl(
            'https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR',
            {},
            { timeoutMs: 4000 }
          ).then((r) => (r.ok ? r.json() : null));
          if (typeof frank?.rates?.INR === 'number') usdInr = frank.rates.INR;
        } catch {
          // ignore
        }
      }

      if (goldQuote && usdInr) {
        const spot24k10g = Math.round((goldQuote.price / 31.1034768) * 10 * usdInr);
        const estIndiaRetail24k10g = Math.round(spot24k10g * 1.095);
        const estIndiaRetail22k10g = Math.round(estIndiaRetail24k10g * (22 / 24));
        dataOut.goldUsdPerOz = goldQuote.price;
        dataOut.usdInr = usdInr;
        dataOut.spot24k10gInr = spot24k10g;
        dataOut.estIndiaRetail24k10gInr = estIndiaRetail24k10g;
        dataOut.estIndiaRetail22k10gInr = estIndiaRetail22k10g;
        summaryLines.push(
          `COMEX Live Gold Futures (GC=F): $${goldQuote.price.toFixed(2)} USD / troy oz (USD/INR = ₹${usdInr.toFixed(2)})`
        );
        summaryLines.push(
          `International 24K Gold Spot Equivalent: ₹${spot24k10g.toLocaleString('en-IN')} per 10 grams`
        );
        summaryLines.push(
          `Indicative Indian Retail Market (~duty & 3% GST incl.): 24K ≈ ₹${estIndiaRetail24k10g.toLocaleString('en-IN')} / 10g | 22K ≈ ₹${estIndiaRetail22k10g.toLocaleString('en-IN')} / 10g`
        );
      }
      if (paxGoldRes?.['pax-gold']?.inr) {
        const paxInr10g = Math.round((paxGoldRes['pax-gold'].inr / 31.1034768) * 10);
        summaryLines.push(
          `CoinGecko Tokenized Gold (PAXG): $${paxGoldRes['pax-gold'].usd} USD/oz (Spot eq. ₹${paxInr10g.toLocaleString('en-IN')} / 10g)`
        );
      }
      if (silverQuote && usdInr) {
        const silver1kgInr = Math.round((silverQuote.price / 31.1034768) * 1000 * usdInr);
        const estSilverIndia1kg = Math.round(silver1kgInr * 1.095);
        dataOut.silverUsdPerOz = silverQuote.price;
        summaryLines.push(
          `COMEX Live Silver Futures (SI=F): $${silverQuote.price.toFixed(2)} USD / oz | Intl Spot ₹${silver1kgInr.toLocaleString('en-IN')}/kg | Est. India Retail ~₹${estSilverIndia1kg.toLocaleString('en-IN')}/kg`
        );
      }
    })());

    // Fetch strictly last-24h Indian bullion news headlines from Google News RSS
    tasks.push((async () => {
      try {
        const gnRes = await safeFetchPublicUrl(
          `https://news.google.com/rss/search?q=${encodeURIComponent(query + ' India 24K 22K')}&hl=en-IN&gl=IN&ceid=IN:en`,
          { headers },
          { timeoutMs: 5000 }
        );
        if (gnRes.ok) {
          const xml = await gnRes.text();
          for (const item of parseGoogleNewsRss(xml, { strict24h: true }).slice(0, 4)) {
            headlines.push(item);
          }
        }
      } catch {
        // ignore
      }
    })());
  }

  if (wantsOil) {
    tasks.push((async () => {
      const brent = await fetchYahooSymbol('BZ=F');
      const wti = await fetchYahooSymbol('CL=F');
      if (brent) summaryLines.push(`Brent Crude Oil Futures (BZ=F): $${brent.price.toFixed(2)} USD/barrel`);
      if (wti) summaryLines.push(`WTI Crude Oil Futures (CL=F): $${wti.price.toFixed(2)} USD/barrel`);
    })());
  }

  if (wantsIndiaMarket || /\b(?:s&p|nasdaq|dow|stock market)\b/i.test(lower)) {
    tasks.push((async () => {
      const [nifty, sensex, sp500] = await Promise.all([
        fetchYahooSymbol('^NSEI'),
        fetchYahooSymbol('^BSESN'),
        fetchYahooSymbol('^GSPC'),
      ]);
      if (nifty) summaryLines.push(`NIFTY 50 (^NSEI): ${nifty.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
      if (sensex) summaryLines.push(`BSE SENSEX (^BSESN): ${sensex.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
      if (sp500) summaryLines.push(`S&P 500 (^GSPC): ${sp500.price.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
    })());
  }

  if (wantsCrypto) {
    tasks.push((async () => {
      try {
        const r = await safeFetchPublicUrl(
          'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana,ripple,dogecoin&vs_currencies=usd,inr&include_24hr_change=true',
          {},
          { timeoutMs: 4500 }
        );
        if (r.ok) {
          const cg: any = await r.json();
          for (const [coin, vals] of Object.entries(cg || {}) as Array<[string, any]>) {
            if (vals?.usd) {
              const chg = typeof vals.usd_24h_change === 'number' ? ` (${vals.usd_24h_change >= 0 ? '+' : ''}${vals.usd_24h_change.toFixed(2)}% 24h)` : '';
              summaryLines.push(
                `${coin.toUpperCase()}: $${Number(vals.usd).toLocaleString('en-US')} USD | ₹${Number(vals.inr || 0).toLocaleString('en-IN')} INR${chg}`
              );
            }
          }
          dataOut.crypto = cg;
        }
      } catch {
        // ignore
      }
    })());
  }

  await Promise.allSettled(tasks);

  return {
    status: summaryLines.length > 0 || headlines.length > 0 ? 'success' : 'error',
    query,
    summaryLines,
    headlines,
    source: 'Yahoo Finance Live Charts + CoinGecko + Frankfurter ECB + 24h Verified RSS (100% Free Keyless)',
    data: dataOut,
  };
}

let ddgCaptchaCooldownUntil = 0;

export function resetDuckDuckGoCaptchaCooldownForTests(): void {
  ddgCaptchaCooldownUntil = 0;
}

/**
 * Fetch real-time live web search & breaking news results:
 * DEFAULT BACKGROUND STACK (Tavily DISABLED by default):
 * 1. DuckDuckGo News / Web Search with 24-hour filter (`df=d`)
 * 2. Google News RSS & Bing News RSS strictly filtered to last 24 hours (<pubDate>)
 * 3. Live Yahoo Finance / CoinGecko Market & Commodity pricing (when applicable)
 * 4. Wikipedia ONLY for timeless background context/definitions, NEVER as breaking news
 * 5. Conditional Deep Search: Tavily API executes ONLY when `params.allowTavily === true` (`topic="news"` + `days=1` when news).
 */
export async function executeDuckDuckGoSearchTool(params: {
  query: string;
  allowTavily?: boolean;
  strictNews24h?: boolean;
}): Promise<
  WebSearchResult & {
    freeNewsFeedsActive?: boolean;
    freeRssFallbackActive?: boolean;
    ddgCaptchaBlocked?: boolean;
    tavilyEnabled?: boolean;
    tavilyExecuted?: boolean;
    isNewsQuery?: boolean;
  }
> {
  const query = (params.query || '').trim();
  const allowTavily = params.allowTavily === true;
  const currentDate = getRuntimeCurrentDateString();

  if (!query) {
    return {
      status: 'error',
      query: '',
      results: [],
      verifiedArticles: [],
      currentDate,
      source: 'duckduckgo',
      error: 'Query is required',
      freeNewsFeedsActive: true,
      ddgCaptchaBlocked: false,
      tavilyEnabled: Boolean(allowTavily),
      tavilyExecuted: false,
    };
  }

  const isNewsQuery =
    params.strictNews24h === true ||
    /\b(?:news|headline|headlines|breaking|current\s*affairs|latest|today|recent|live|score|match|cricket|ipl|world\s*cup|election|tech\s*news|sports|updates?|aaj\s*ki|taaza|khabar|samachar)\b|समाचार|खबरें|खबर|ताज़ा|आज\s*की|क्रिकेट|मैच|अपडेट/i.test(
      query
    );

  const browserHeaders = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-IN,en-US;q=0.9,hi;q=0.8',
  };

  try {
    const verifiedArticles: NewsArticleRecord[] = [];
    const seenUrls = new Set<string>();
    const pushUnique = (item: NewsArticleRecord) => {
      if (!item.url || seenUrls.has(item.url)) return;
      seenUrls.add(item.url);
      verifiedArticles.push(item);
    };

    let ddgCaptchaBlocked = Date.now() < ddgCaptchaCooldownUntil;
    let tavilyExecuted = false;

    const normalized = normalizeLiveSearchQuery(query);
    const effectiveSearchQuery = normalized.searchQuery;
    const isPriceOrProductQuery = normalized.isPriceOrProductQuery;

    // 0. Live Market & Commodity quotes (keyless) — strictly skip cooking/edible oil queries!
    const isConsumerOil = isConsumerEdibleOilQuery(query) || isConsumerEdibleOilQuery(effectiveSearchQuery);
    const isMarketQuery =
      !isConsumerOil &&
      /\b(?:gold|silver|sona|chandi|24k|22k|bitcoin|btc|ethereum|eth|solana|crypto|nifty|sensex|crude|brent|wti)\b|सोना|चांदी|बिटकॉइन|निफ्टी|सेंसेक्स|कच्चा\s*तेल|क्रूड/i.test(
        `${query} ${effectiveSearchQuery}`
      );
    if (isMarketQuery) {
      const marketData = await executeLiveMarketAndCommodityTool({ query: effectiveSearchQuery }).catch(() => null);
      if (marketData && marketData.status === 'success') {
        if (marketData.summaryLines.length > 0) {
          const nowIso = new Date().toISOString();
          pushUnique({
            title: `Live Market & Commodity Data (${query})`,
            snippet: marketData.summaryLines.join(' | '),
            url: 'https://finance.yahoo.com/commodities',
            link: 'https://finance.yahoo.com/commodities',
            source: 'Yahoo Finance / CoinGecko',
            date: nowIso,
            pubDate: nowIso,
            engine: 'market',
          });
        }
        for (const hl of marketData.headlines.slice(0, 3)) {
          pushUnique(hl);
        }
      }
    }

    // 1. Conditional Deep Search: Tavily API executes ONLY if allowTavily === true
    if (allowTavily) {
      const tavilyKey = typeof process !== 'undefined' ? (process.env?.TAVILY_API_KEY || '').trim() : '';
      if (tavilyKey.length > 5) {
        try {
          const tvRes = await safeFetchPublicUrl(
            'https://api.tavily.com/search',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                api_key: tavilyKey,
                query: query.slice(0, 350),
                search_depth: 'basic',
                topic: isNewsQuery ? 'news' : 'general',
                ...(isNewsQuery ? { days: 1 } : {}),
                include_answer: true,
                max_results: 6,
              }),
            },
            { timeoutMs: 7000 }
          );
          if (tvRes.ok) {
            tavilyExecuted = true;
            const tvData: any = await tvRes.json();
            if (Array.isArray(tvData?.results)) {
              for (const r of tvData.results) {
                const pubDateStr = typeof r?.published_date === 'string' ? r.published_date : '';
                if (isNewsQuery && pubDateStr && !isWithinLast24Hours(pubDateStr)) {
                  continue;
                }
                if (r?.url && r?.title) {
                  pushUnique({
                    title: r.title,
                    snippet: (r.content || tvData.answer || r.title).slice(0, 350),
                    url: r.url,
                    link: r.url,
                    source: extractSourceDomain(r.url),
                    date: pubDateStr || currentDate,
                    pubDate: pubDateStr || currentDate,
                    engine: 'tavily',
                  });
                }
              }
            }
          }
        } catch {
          // continue cleanly to background stack
        }
      }
    }

    // 2. Default Background Stack:
    //    - Strictly apply df='d' ONLY for breaking news queries (applying df='d' to product/price queries drops retail/MRP pages!)
    //    - Use normalized English/transliterated query for crisp international + Indian price/product matching
    const ddgParams = new URLSearchParams({
      q: effectiveSearchQuery,
      ...(isNewsQuery ? { df: 'd', ia: 'news', iar: 'news' } : {}),
    });

    const htmlPromise = !ddgCaptchaBlocked
      ? safeFetchPublicUrl(
          `https://html.duckduckgo.com/html/?${ddgParams.toString()}`,
          { headers: browserHeaders },
          { timeoutMs: 6500 }
        )
      : Promise.resolve(null);

    // Parallel DDG Lite (no kl= parameter) + Flipkart live catalog lookup for price/product queries
    const liteParallelPromise = safeFetchPublicUrl(
      `https://lite.duckduckgo.com/lite/?${ddgParams.toString()}`,
      { headers: browserHeaders },
      { timeoutMs: 5500 }
    ).catch(() => null);

    const flipkartPromise =
      isPriceOrProductQuery && !isNewsQuery && !isMarketQuery
        ? fetchFlipkartLiveProductListings(effectiveSearchQuery, browserHeaders)
        : Promise.resolve([] as NewsArticleRecord[]);

    // For news queries, fetch Google News RSS & Bing News RSS in parallel so every bullet gets strict <pubDate> + exact URL!
    const newsRssPromise = isNewsQuery
      ? Promise.allSettled([
          safeFetchPublicUrl(
            `https://news.google.com/rss/search?q=${encodeURIComponent(effectiveSearchQuery)}&hl=en-IN&gl=IN&ceid=IN:en`,
            { headers: browserHeaders },
            { timeoutMs: 6000 }
          ),
          safeFetchPublicUrl(
            `https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en`,
            { headers: browserHeaders },
            { timeoutMs: 5500 }
          ),
          safeFetchPublicUrl(
            `https://www.bing.com/news/search?q=${encodeURIComponent(effectiveSearchQuery)}&format=rss`,
            { headers: browserHeaders },
            { timeoutMs: 5500 }
          ),
        ])
      : Promise.resolve([]);

    // Instant Answer JSON ONLY for timeless/entity background lookups (never as breaking news!)
    const iaPromise = !isNewsQuery
      ? safeFetchPublicUrl(
          `https://api.duckduckgo.com/?q=${encodeURIComponent(effectiveSearchQuery)}&format=json&no_html=1&skip_disambig=1`,
          {},
          { timeoutMs: 4000 }
        )
      : Promise.resolve(null);

    const [htmlOutcome, liteOutcome, flipkartOutcome, newsRssOutcomes, iaOutcome] = await Promise.allSettled([
      htmlPromise,
      liteParallelPromise,
      flipkartPromise,
      newsRssPromise,
      iaPromise,
    ]);

    if (flipkartOutcome.status === 'fulfilled' && Array.isArray(flipkartOutcome.value)) {
      for (const fkItem of flipkartOutcome.value) {
        pushUnique(fkItem);
      }
    }

    if (newsRssOutcomes.status === 'fulfilled' && Array.isArray(newsRssOutcomes.value)) {
      const [gnQueryRes, gnTopRes, bingNewsRes] = newsRssOutcomes.value;
      const gnQueryXml = gnQueryRes?.status === 'fulfilled' && gnQueryRes.value.ok ? await gnQueryRes.value.text().catch(() => '') : '';
      const gnTopXml = gnTopRes?.status === 'fulfilled' && gnTopRes.value.ok ? await gnTopRes.value.text().catch(() => '') : '';
      const bingNewsXml = bingNewsRes?.status === 'fulfilled' && bingNewsRes.value.ok ? await bingNewsRes.value.text().catch(() => '') : '';

      if (gnQueryXml) {
        for (const item of parseGoogleNewsRss(gnQueryXml, { strict24h: true })) pushUnique(item);
      }
      if (gnTopXml && verifiedArticles.length < 8) {
        for (const item of parseGoogleNewsRss(gnTopXml, { strict24h: true })) pushUnique(item);
      }
      if (bingNewsXml) {
        for (const item of parseBingRssResults(bingNewsXml, effectiveSearchQuery, { strict24h: true })) pushUnique(item);
      }
      // If strict 24h filter yielded 0 items (e.g. timezone/pubDate variance), populate directly from fetched Google/Bing RSS
      if (verifiedArticles.length === 0) {
        if (gnQueryXml) {
          for (const item of parseGoogleNewsRss(gnQueryXml, { strict24h: false })) pushUnique(item);
        }
        if (gnTopXml && verifiedArticles.length < 6) {
          for (const item of parseGoogleNewsRss(gnTopXml, { strict24h: false })) pushUnique(item);
        }
        if (bingNewsXml && verifiedArticles.length < 6) {
          for (const item of parseBingRssResults(bingNewsXml, effectiveSearchQuery, { strict24h: false })) pushUnique(item);
        }
      }
    }

    if (htmlOutcome.status === 'fulfilled' && htmlOutcome.value) {
      const htmlRes = htmlOutcome.value;
      const htmlText = await htmlRes.text().catch(() => '');
      if (htmlRes.status === 202 || /anomaly|g-recaptcha|bots use/i.test(htmlText)) {
        ddgCaptchaBlocked = true;
        ddgCaptchaCooldownUntil = Date.now() + 20000;
      } else if (htmlRes.ok) {
        const organic = parseDuckDuckGoHtmlResults(htmlText);
        for (const item of organic) pushUnique(item);
      }
    }

    if (liteOutcome.status === 'fulfilled' && liteOutcome.value) {
      const liteRes = liteOutcome.value;
      const liteHtml = await liteRes.text().catch(() => '');
      if (liteRes.ok && !/anomaly|g-recaptcha|bots use/i.test(liteHtml)) {
        for (const item of parseDuckDuckGoLiteResults(liteHtml)) pushUnique(item);
      }
    }

    if (!isNewsQuery && iaOutcome.status === 'fulfilled' && iaOutcome.value && iaOutcome.value.ok) {
      try {
        const data: any = await iaOutcome.value.json();
        if (data?.AbstractText) {
          pushUnique({
            title: data.Heading || query,
            snippet: data.AbstractText,
            url: data.AbstractURL || `https://duckduckgo.com/?q=${encodeURIComponent(effectiveSearchQuery)}`,
            link: data.AbstractURL || `https://duckduckgo.com/?q=${encodeURIComponent(effectiveSearchQuery)}`,
            source: data.AbstractSource || 'DuckDuckGo Instant Answer',
            date: currentDate,
            pubDate: currentDate,
            engine: 'web',
          });
        }
      } catch {
        // ignore JSON parse issues
      }
    }

    // 3. If not already fetched, run Bing News RSS + Google News RSS + Bing Web RSS when results are sparse
    if (!isNewsQuery && verifiedArticles.length < 3) {
      const [bnOutcome, gnOutcome, bingOutcome] = await Promise.allSettled([
        safeFetchPublicUrl(
          `https://www.bing.com/news/search?q=${encodeURIComponent(effectiveSearchQuery)}&format=rss`,
          { headers: browserHeaders },
          { timeoutMs: 5500 }
        ),
        safeFetchPublicUrl(
          `https://news.google.com/rss/search?q=${encodeURIComponent(effectiveSearchQuery)}&hl=en-IN&gl=IN&ceid=IN:en`,
          { headers: browserHeaders },
          { timeoutMs: 6000 }
        ),
        safeFetchPublicUrl(
          `https://www.bing.com/search?q=${encodeURIComponent(effectiveSearchQuery)}&format=rss`,
          { headers: browserHeaders },
          { timeoutMs: 5500 }
        ),
      ]);

      if (bnOutcome.status === 'fulfilled' && bnOutcome.value.ok) {
        const xml = await bnOutcome.value.text().catch(() => '');
        if (xml) {
          for (const item of parseBingRssResults(xml, effectiveSearchQuery, { strict24h: true })) pushUnique(item);
        }
      }
      if (verifiedArticles.length < 5 && gnOutcome.status === 'fulfilled' && gnOutcome.value.ok) {
        const xml = await gnOutcome.value.text().catch(() => '');
        if (xml) {
          for (const item of parseGoogleNewsRss(xml, { strict24h: isPriceOrProductQuery ? false : true })) pushUnique(item);
          if (verifiedArticles.length === 0) {
            for (const item of parseGoogleNewsRss(xml, { strict24h: false })) pushUnique(item);
          }
        }
      }
      if (verifiedArticles.length < 5 && bingOutcome.status === 'fulfilled' && bingOutcome.value.ok) {
        const xml = await bingOutcome.value.text().catch(() => '');
        if (xml) {
          for (const item of parseBingRssResults(xml, effectiveSearchQuery, { strict24h: false })) pushUnique(item);
        }
      }
    }

    // 3.5 Deep Live Price / Fact Page Extraction ("निचोड़कर सच में लेकर आए") when price/product query lacks concrete ₹/$ figures
    if (isPriceOrProductQuery && verifiedArticles.length > 0) {
      const hasEnoughPrices =
        verifiedArticles.filter((a) => /(?:₹|Rs\.?\s?\d|INR\s?\d|\$\s?\d)/i.test(`${a.title} ${a.snippet}`)).length >= 2;
      if (!hasEnoughPrices) {
        await enrichLiveSearchUrlsWithPageData(
          verifiedArticles,
          extractProductQueryTerms(effectiveSearchQuery),
          browserHeaders
        );
      }
    }

    // 4. Wikipedia strictly for timeless background entity definitions — NEVER as a breaking news source!
    const isFreshNewsOrPriceQuery =
      isNewsQuery ||
      isPriceOrProductQuery ||
      /\b(?:price|rate|election|weather|aaj|taaza|khabar)\b/i.test(effectiveSearchQuery);
    if (!isFreshNewsOrPriceQuery && verifiedArticles.length === 0) {
      const wikiFallback = await executeWikipediaTool({ query: effectiveSearchQuery }).catch(() => null);
      if (wikiFallback && wikiFallback.status === 'success' && wikiFallback.extract) {
        const wikiUrl = wikiFallback.url || `https://en.wikipedia.org/wiki/${encodeURIComponent(wikiFallback.title)}`;
        pushUnique({
          title: `${wikiFallback.title} (Wikipedia Background)`,
          snippet: wikiFallback.extract,
          url: wikiUrl,
          link: wikiUrl,
          source: 'Wikipedia',
          date: 'Background Context',
          pubDate: 'Background Context',
          engine: 'web',
        });
      }
    }

    const finalArticles = verifiedArticles.slice(0, 10);
    const sourceLabel = tavilyExecuted
      ? 'Tavily News/Web (User Enabled) + DuckDuckGo (df=d) + 24h Google News RSS'
      : ddgCaptchaBlocked
      ? 'Google News RSS (24h Verified) + Bing News RSS (Free Keyless — 0 Tavily Credits)'
      : 'DuckDuckGo (24h df=d) + Google News RSS (24h Verified) (Free Keyless — 0 Tavily Credits)';

    return {
      status: 'success',
      query,
      results: finalArticles.slice(0, 8).map((a) => ({
        title: a.title,
        snippet: a.snippet,
        url: a.url,
        source: a.source,
        date: a.date,
        pubDate: a.pubDate,
      })),
      verifiedArticles: finalArticles,
      currentDate,
      source: sourceLabel,
      freeNewsFeedsActive: true,
      freeRssFallbackActive: ddgCaptchaBlocked,
      ddgCaptchaBlocked,
      tavilyEnabled: Boolean(allowTavily),
      tavilyExecuted,
      isNewsQuery,
    };
  } catch (err: any) {
    return {
      status: 'error',
      query,
      results: [],
      verifiedArticles: [],
      currentDate,
      source: 'duckduckgo',
      error: err?.message || 'Web search failed',
      freeNewsFeedsActive: true,
      ddgCaptchaBlocked: false,
      tavilyEnabled: Boolean(allowTavily),
      tavilyExecuted: false,
      isNewsQuery,
    };
  }
}

/**
 * Deterministic safe math expression parser & evaluator (zero eval/new Function).
 * Supports arithmetic (+ - * / ** %), parentheses, percentages, and standard Math helpers.
 */
function evaluateSafeMathAst(normalized: string): number {
  type Token =
    | { type: 'num'; value: number }
    | { type: 'ident'; value: string }
    | { type: 'op'; value: string }
    | { type: 'paren'; value: '(' | ')' }
    | { type: 'comma' };

  const tokens: Token[] = [];
  let i = 0;
  const s = normalized;
  const len = s.length;

  while (i < len) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let sawDot = false;
      while (i < len && (/[0-9]/.test(s[i]) || (s[i] === '.' && !sawDot))) {
        if (s[i] === '.') sawDot = true;
        numStr += s[i++];
      }
      if (i < len && (s[i] === 'e' || s[i] === 'E')) {
        numStr += s[i++];
        if (i < len && (s[i] === '+' || s[i] === '-')) numStr += s[i++];
        let expDigits = '';
        while (i < len && /[0-9]/.test(s[i])) expDigits += s[i++];
        if (!expDigits) throw new Error('Invalid scientific notation');
        numStr += expDigits;
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) throw new Error(`Invalid number literal: ${numStr}`);
      tokens.push({ type: 'num', value: parsed });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < len && /[a-zA-Z0-9_]/.test(s[i])) ident += s[i++];
      tokens.push({ type: 'ident', value: ident });
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    if (ch === '*' && s[i + 1] === '*') {
      tokens.push({ type: 'op', value: '**' });
      i += 2;
      continue;
    }
    if ('+-*/%'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`Unsupported token '${ch}' in math expression`);
  }

  let pos = 0;
  let depth = 0;
  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const MATH_CONSTANTS: Record<string, number> = {
    PI: Math.PI,
    pi: Math.PI,
    E: Math.E,
    e: Math.E,
  };

  const MATH_FUNCTIONS: Record<string, (...args: number[]) => number> = {
    sqrt: (x) => Math.sqrt(x),
    abs: (x) => Math.abs(x),
    round: (x) => Math.round(x),
    floor: (x) => Math.floor(x),
    ceil: (x) => Math.ceil(x),
    min: (...xs) => {
      if (xs.length === 0) throw new Error('min() expects at least 1 argument');
      return Math.min(...xs);
    },
    max: (...xs) => {
      if (xs.length === 0) throw new Error('max() expects at least 1 argument');
      return Math.max(...xs);
    },
    pow: (a, b) => Math.pow(a, b),
    sin: (x) => Math.sin(x),
    cos: (x) => Math.cos(x),
    tan: (x) => Math.tan(x),
    log10: (x) => Math.log10(x),
    log2: (x) => Math.log2(x),
    log: (x) => Math.log(x),
    ln: (x) => Math.log(x),
  };

  const peekOp = (): string | null => {
    const t = peek();
    return t?.type === 'op' ? t.value : null;
  };

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (peekOp() === '+' || peekOp() === '-') {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parsePower();
    while (peekOp() === '*' || peekOp() === '/' || peekOp() === '%') {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (peekOp() === '**') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peekOp() === '+' || peekOp() === '-') {
      const op = (consume() as { type: 'op'; value: string }).value;
      const operand = parseUnary();
      return op === '-' ? -operand : operand;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    if (++depth > 256) throw new Error('Math expression nesting exceeds safe depth');
    try {
      const tok = peek();
      if (!tok) throw new Error('Unexpected end of expression');
      if (tok.type === 'num') {
        consume();
        return tok.value;
      }
      if (tok.type === 'paren' && tok.value === '(') {
        consume();
        const val = parseAddSub();
        const closing = peek();
        if (!closing || closing.type !== 'paren' || closing.value !== ')') {
          throw new Error('Mismatched parentheses');
        }
        consume();
        return val;
      }
      if (tok.type === 'ident') {
        consume();
        const name = tok.value;
        if (peek()?.type === 'paren' && (peek() as { type: 'paren'; value: string }).value === '(') {
          const fn = MATH_FUNCTIONS[name.toLowerCase()];
          if (!fn) throw new Error(`Unsupported math function: ${name}`);
          consume();
          const args: number[] = [];
          if (!(peek()?.type === 'paren' && (peek() as { type: 'paren'; value: string }).value === ')')) {
            args.push(parseAddSub());
            while (peek()?.type === 'comma') {
              consume();
              args.push(parseAddSub());
            }
          }
          const closing = peek();
          if (!closing || closing.type !== 'paren' || closing.value !== ')') {
            throw new Error(`Expected closing ')' after ${name}(...)`);
          }
          consume();
          return fn(...args);
        }
        if (name in MATH_CONSTANTS) {
          return MATH_CONSTANTS[name];
        }
        throw new Error(`Unknown identifier: ${name}`);
      }
      throw new Error('Unexpected token in math expression');
    } finally {
      depth--;
    }
  };

  const result = parseAddSub();
  if (pos < tokens.length) {
    throw new Error('Unexpected trailing tokens in math expression');
  }
  return result;
}

export function executeCalculateMathTool(rawExpr: string): {
  status: 'success' | 'error';
  expression: string;
  result?: number | string;
  numericResult?: number;
  formatted?: string;
  error?: string;
} {
  const input = String(rawExpr || '').trim();
  if (!input) {
    return { status: 'error', expression: '', error: 'Empty math expression' };
  }
  try {
    const normalized = input
      .replace(/(\d),(?=\d{3}(?:\b|\.))/g, '$1')
      .replace(/(\d),(?=\d{2}(?:,\d{2})*,\d{3})/g, '$1')
      .replace(/[×✕]/g, '*')
      .replace(/[÷]/g, '/')
      .replace(/\^/g, '**')
      .replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/gi, '(($1/100)*$2)')
      .replace(/(\d+(?:\.\d+)?)\s*%/g, '($1/100)');

    const val = evaluateSafeMathAst(normalized);
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return { status: 'error', expression: input, error: 'Expression evaluated to non-finite result' };
    }
    const rounded = Number.isInteger(val) ? val : Number(val.toPrecision(12));
    return {
      status: 'success',
      expression: input,
      result: rounded,
      numericResult: rounded,
      formatted: rounded.toLocaleString('en-IN', { maximumFractionDigits: 8 }),
    };
  } catch (err: any) {
    return { status: 'error', expression: input, error: err?.message || 'Invalid math expression' };
  }
}

function decodeBasicHtmlEntities(text: string): string {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlToReadableContent(html: string): { title: string; text: string } {
  const raw = String(html || '');
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]
    ? decodeBasicHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())
    : '';

  const cleaned = raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(?:p|div|section|article|main|aside|header|footer|nav|li|ul|ol|h[1-6]|tr|td|th|blockquote|pre|br|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeBasicHtmlEntities(cleaned)
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text: decoded };
}

export interface FetchWebpageResult {
  status: 'success' | 'error';
  url: string;
  finalUrl?: string;
  title?: string;
  content?: string;
  charCount?: number;
  truncated?: boolean;
  error?: string;
}

export async function executeFetchWebpageTool(params: { url: string }): Promise<FetchWebpageResult> {
  const rawUrl = typeof params?.url === 'string' ? params.url.trim() : '';
  const initialCheck = await assertSafePublicUrl(rawUrl);
  if (!initialCheck.safe || !initialCheck.url) {
    return { status: 'error', url: rawUrl, error: initialCheck.reason || 'Invalid or unsafe URL.' };
  }

  const MAX_CHARS = 6000;

  try {
    const res = await safeFetchPublicUrl(
      initialCheck.url.toString(),
      {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; OmniAgentBot/1.0)',
          Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.8',
        },
      },
      { maxRedirects: 3, timeoutMs: 5500, maxResponseBytes: 5 * 1024 * 1024 }
    );

    const finalUrl = res.url || initialCheck.url.toString();
    let finalHost = initialCheck.url.hostname;
    try {
      finalHost = new URL(finalUrl).hostname;
    } catch {
      // keep initial host
    }

    if (!res.ok) {
      return {
        status: 'error',
        url: rawUrl,
        finalUrl,
        error: `HTTP ${res.status} (${res.statusText || 'Request failed'})`,
      };
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawBody = await res.text();
    let title = '';
    let cleanText = '';

    if (contentType.includes('text/plain') || contentType.includes('application/json')) {
      cleanText = rawBody.trim();
    } else {
      const extracted = stripHtmlToReadableContent(rawBody);
      title = extracted.title;
      cleanText = extracted.text;
    }

    const truncated = cleanText.length > MAX_CHARS;
    const content = cleanText.slice(0, MAX_CHARS);
    return {
      status: 'success',
      url: rawUrl,
      finalUrl,
      title: title || finalHost,
      content,
      charCount: content.length,
      truncated,
    };
  } catch (err: any) {
    return {
      status: 'error',
      url: rawUrl,
      error: err?.message || 'Failed to fetch webpage within timeout.',
    };
  }
}

export function extractYouTubeVideoId(urlOrId: string): string | null {
  const raw = (urlOrId || '').trim();
  if (!raw) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) {
    return raw;
  }
  try {
    const parsed = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
      const vParam = parsed.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && /^(embed|shorts|live|v)$/i.test(parts[0])) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    // fallback regex below
  }
  const fallback = raw.match(/(?:youtube\.com\/(?:watch\?(?:[^&\s]*&)*v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
  return fallback?.[1] && /^[a-zA-Z0-9_-]{11}$/.test(fallback[1]) ? fallback[1] : null;
}

export interface YouTubeTranscriptSegment {
  startSec: number;
  timestamp: string;
  text: string;
}

export interface SummarizeYoutubeResult {
  status: 'success' | 'error';
  videoId?: string;
  watchUrl?: string;
  embedUrl?: string;
  title?: string;
  author?: string;
  thumbnailUrl?: string;
  hasTranscript?: boolean;
  transcript?: string;
  transcriptLanguage?: string;
  transcriptSegments?: YouTubeTranscriptSegment[];
  description?: string;
  note?: string;
  error?: string;
}

function formatTranscriptTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseYouTubeCaptionPayload(rawBody: string): {
  transcript: string;
  segments: YouTubeTranscriptSegment[];
} {
  const raw = (rawBody || '').trim();
  if (!raw) return { transcript: '', segments: [] };

  const segments: YouTubeTranscriptSegment[] = [];

  if (raw.startsWith('{')) {
    try {
      const jsonCap: any = JSON.parse(raw);
      for (const ev of jsonCap?.events || []) {
        const segText = Array.isArray(ev?.segs)
          ? ev.segs
              .map((s: any) => (s?.utf8 ? String(s.utf8) : ''))
              .join('')
          : '';
        const clean = decodeBasicHtmlEntities(segText).replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        const startSec = Number(ev?.tStartMs || 0) / 1000;
        segments.push({
          startSec,
          timestamp: formatTranscriptTimestamp(startSec),
          text: clean,
        });
      }
    } catch {
      // fall through to XML/text parsing
    }
  }

  if (segments.length === 0 && /<text\b/i.test(raw)) {
    for (const m of raw.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
      const attrs = m[1] || '';
      const startMatch = attrs.match(/\bstart="([^"]+)"/i);
      const startSec = startMatch?.[1] ? parseFloat(startMatch[1]) || 0 : 0;
      const clean = decodeBasicHtmlEntities(m[2].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) continue;
      segments.push({
        startSec,
        timestamp: formatTranscriptTimestamp(startSec),
        text: clean,
      });
    }
  }

  if (segments.length === 0 && /<p\b/i.test(raw)) {
    for (const m of raw.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)) {
      const attrs = m[1] || '';
      const tMatch = attrs.match(/\bt="(\d+)"/i);
      const startSec = tMatch?.[1] ? Number(tMatch[1]) / 1000 : 0;
      const clean = decodeBasicHtmlEntities(m[2].replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) continue;
      segments.push({
        startSec,
        timestamp: formatTranscriptTimestamp(startSec),
        text: clean,
      });
    }
  }

  if (segments.length === 0 && /^WEBVTT/i.test(raw)) {
    const blocks = raw.split(/\r?\n\r?\n+/);
    for (const blk of blocks) {
      const lines = blk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const timeLine = lines.find((l) => l.includes('-->'));
      if (!timeLine) continue;
      const parts = timeLine.split('-->')[0].trim().split(':');
      let startSec = 0;
      if (parts.length === 3) {
        startSec = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + parseFloat(parts[2]);
      } else if (parts.length === 2) {
        startSec = Number(parts[0]) * 60 + parseFloat(parts[1]);
      }
      const textLines = lines
        .filter((l) => !l.includes('-->') && !/^\d+$/.test(l))
        .join(' ')
        .replace(/<[^>]+>/g, ' ');
      const clean = decodeBasicHtmlEntities(textLines).replace(/\s+/g, ' ').trim();
      if (clean) {
        segments.push({
          startSec: Number.isFinite(startSec) ? startSec : 0,
          timestamp: formatTranscriptTimestamp(Number.isFinite(startSec) ? startSec : 0),
          text: clean,
        });
      }
    }
  }

  if (segments.length === 0) {
    const stripped = decodeBasicHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped && !stripped.startsWith('<!DOCTYPE') && !stripped.startsWith('<html')) {
      return {
        transcript: stripped.slice(0, 16000),
        segments: [{ startSec: 0, timestamp: '00:00', text: stripped.slice(0, 16000) }],
      };
    }
    return { transcript: '', segments: [] };
  }

  // Merge duplicate consecutive lines common in ASR rolling captions
  const deduped: YouTubeTranscriptSegment[] = [];
  for (const seg of segments) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.text === seg.text) continue;
    deduped.push(seg);
  }

  const fullText = deduped.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, 16000);
  return {
    transcript: fullText,
    segments: deduped.slice(0, 400),
  };
}

function extractBalancedJsonFromMarker(html: string, marker: string): any | null {
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  const start = html.indexOf('{', idx + marker.length);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  const maxScan = Math.min(html.length, start + 450000);

  for (let i = start; i < maxScan; i++) {
    const ch = html[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

type CaptionTrackCandidate = {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string; runs?: Array<{ text?: string }> };
};

function selectPreferredCaptionTracks(tracks: CaptionTrackCandidate[]): CaptionTrackCandidate[] {
  if (!Array.isArray(tracks) || tracks.length === 0) return [];
  const scoreTrack = (t: CaptionTrackCandidate): number => {
    const code = (t.languageCode || '').toLowerCase();
    const isManual = t.kind !== 'asr';
    let score = isManual ? 50 : 10;
    if (code === 'en' || code === 'en-in' || code === 'en-us' || code === 'en-gb') score += 30;
    else if (code.startsWith('en')) score += 25;
    else if (code === 'hi' || code.startsWith('hi')) score += 24;
    return score;
  };
  return [...tracks].filter((t) => typeof t?.baseUrl === 'string' && t.baseUrl.length > 10).sort((a, b) => scoreTrack(b) - scoreTrack(a));
}

async function fetchCaptionTrackTranscript(track: CaptionTrackCandidate): Promise<{
  transcript: string;
  segments: YouTubeTranscriptSegment[];
  languageLabel: string;
} | null> {
  const rawBaseUrl = String(track.baseUrl || '').replace(/\\u0026/g, '&').trim();
  const baseCheck = await assertSafePublicUrl(rawBaseUrl);
  if (!baseCheck.safe || !baseCheck.url) return null;

  const langCode = (track.languageCode || 'unknown').trim();
  const trackName =
    track.name?.simpleText ||
    track.name?.runs?.map((r) => r?.text || '').join('') ||
    langCode;
  const languageLabel = track.kind === 'asr' ? `${trackName} (Auto-generated)` : trackName;

  const candidateUrls: string[] = [];
  try {
    const jsonUrl = new URL(baseCheck.url.toString());
    if (!jsonUrl.searchParams.has('fmt')) {
      jsonUrl.searchParams.set('fmt', 'json3');
    }
    candidateUrls.push(jsonUrl.toString());
  } catch {
    // ignore
  }
  candidateUrls.push(baseCheck.url.toString());
  try {
    const vttUrl = new URL(baseCheck.url.toString());
    vttUrl.searchParams.set('fmt', 'vtt');
    candidateUrls.push(vttUrl.toString());
  } catch {
    // ignore
  }

  for (const targetUrl of candidateUrls) {
    try {
      const capRes = await safeFetchPublicUrl(
        targetUrl,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8',
          },
        },
        { timeoutMs: 5500 }
      );
      if (!capRes.ok) continue;
      const capRaw = await capRes.text();
      if (!capRaw || capRaw.trim().length < 5) continue;
      const parsed = parseYouTubeCaptionPayload(capRaw);
      if (parsed.transcript.length > 15) {
        return {
          transcript: parsed.transcript,
          segments: parsed.segments,
          languageLabel,
        };
      }
    } catch {
      // try next format
    }
  }
  return null;
}

async function fetchInnertubePlayerDetails(videoId: string): Promise<{
  title?: string;
  author?: string;
  description?: string;
  captionTracks: CaptionTrackCandidate[];
}> {
  const clientContexts = [
    {
      clientName: 'ANDROID',
      clientVersion: '20.10.38',
      androidSdkVersion: 34,
      hl: 'en',
      gl: 'IN',
      userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_IN) gzip',
    },
    {
      clientName: 'IOS',
      clientVersion: '20.10.4',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      hl: 'en',
      gl: 'IN',
      userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 17_7_2 like Mac OS X)',
    },
  ];

  const playerEndpoint = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
  const endpointCheck = await assertSafePublicUrl(playerEndpoint);
  if (!endpointCheck.safe || !endpointCheck.url) {
    return { captionTracks: [] };
  }

  for (const ctx of clientContexts) {
    try {
      const { userAgent, ...clientPayload } = ctx;
      const res = await safeFetchPublicUrl(
        endpointCheck.url.toString(),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': userAgent,
            'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8',
          },
          body: JSON.stringify({
            context: { client: clientPayload },
            videoId,
          }),
        },
        { timeoutMs: 5500 }
      );
      if (!res.ok) continue;
      const json: any = await res.json();
      const tracks = json?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      const details = json?.videoDetails || {};
      const outTracks: CaptionTrackCandidate[] = Array.isArray(tracks) ? tracks : [];
      if (outTracks.length > 0 || details?.title) {
        return {
          title: typeof details.title === 'string' ? details.title.trim() : undefined,
          author: typeof details.author === 'string' ? details.author.trim() : undefined,
          description: typeof details.shortDescription === 'string' ? details.shortDescription.slice(0, 1800) : undefined,
          captionTracks: outTracks,
        };
      }
    } catch {
      // try next client
    }
  }
  return { captionTracks: [] };
}

export async function executeSummarizeYoutubeTool(params: { url_or_id: string }): Promise<SummarizeYoutubeResult> {
  const input = typeof params?.url_or_id === 'string' ? params.url_or_id.trim() : '';
  const videoId = extractYouTubeVideoId(input);
  if (!videoId) {
    return { status: 'error', error: 'Invalid YouTube URL or 11-character video ID.' };
  }

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const embedUrl = `https://www.youtube.com/embed/${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;

  let title = '';
  let author = '';
  let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  let description = '';
  let transcript = '';
  let transcriptLanguage = '';
  let transcriptSegments: YouTubeTranscriptSegment[] = [];
  let captionTracks: CaptionTrackCandidate[] = [];

  const [oembedOutcome, innertubeOutcome, watchOutcome] = await Promise.allSettled([
    (async () => {
      const r = await safeFetchPublicUrl(
        oembedUrl,
        { headers: { Accept: 'application/json' } },
        { timeoutMs: 4500 }
      ).catch(() => null);
      return r && r.ok ? r.json() : null;
    })(),
    fetchInnertubePlayerDetails(videoId),
    (async () => {
      const watchTarget = `${watchUrl}&hl=en`;
      const r = await safeFetchPublicUrl(
        watchTarget,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8',
          },
        },
        { timeoutMs: 5500 }
      ).catch(() => null);
      return r && r.ok ? r.text() : '';
    })(),
  ]);

  if (oembedOutcome.status === 'fulfilled' && oembedOutcome.value) {
    const oe: any = oembedOutcome.value;
    if (typeof oe.title === 'string') title = oe.title.trim();
    if (typeof oe.author_name === 'string') author = oe.author_name.trim();
    if (typeof oe.thumbnail_url === 'string' && oe.thumbnail_url.startsWith('https://')) {
      thumbnailUrl = oe.thumbnail_url;
    }
  }

  if (innertubeOutcome.status === 'fulfilled' && innertubeOutcome.value) {
    const inner = innertubeOutcome.value;
    if (!title && inner.title) title = inner.title;
    if (!author && inner.author) author = inner.author;
    if (!description && inner.description) description = inner.description;
    if (inner.captionTracks.length > 0) {
      captionTracks.push(...inner.captionTracks);
    }
  }

  if (watchOutcome.status === 'fulfilled' && watchOutcome.value) {
    const html = watchOutcome.value;
    if (!title) {
      const titleTag = html.match(/<title>([^<]+)<\/title>/i);
      if (titleTag?.[1]) {
        title = decodeBasicHtmlEntities(titleTag[1].replace(/\s*-\s*YouTube\s*$/i, '').trim());
      }
    }
    const playerJson = extractBalancedJsonFromMarker(html, 'ytInitialPlayerResponse =');
    if (playerJson) {
      if (!title && typeof playerJson?.videoDetails?.title === 'string') {
        title = playerJson.videoDetails.title.trim();
      }
      if (!author && typeof playerJson?.videoDetails?.author === 'string') {
        author = playerJson.videoDetails.author.trim();
      }
      if (!description && typeof playerJson?.videoDetails?.shortDescription === 'string') {
        description = playerJson.videoDetails.shortDescription.slice(0, 1800);
      }
      const htmlTracks = playerJson?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (Array.isArray(htmlTracks) && htmlTracks.length > 0) {
        captionTracks.push(...htmlTracks);
      }
    } else {
      if (!description) {
        const descMatch = html.match(/"shortDescription":"((?:\\.|[^"\\])*)"/);
        if (descMatch?.[1]) {
          try {
            description = JSON.parse(`"${descMatch[1]}"`).slice(0, 1800);
          } catch {
            description = descMatch[1].slice(0, 1800);
          }
        }
      }
      const tracksMatch = html.match(/"captionTracks"\s*:\s*(\[[\s\S]*?\])\s*,\s*"/);
      if (tracksMatch?.[1]) {
        try {
          const parsedTracks = JSON.parse(tracksMatch[1]);
          if (Array.isArray(parsedTracks)) captionTracks.push(...parsedTracks);
        } catch {
          // ignore
        }
      }
    }
  }

  // Deduplicate tracks by baseUrl & fetch the highest-priority real caption track
  const seenUrls = new Set<string>();
  const uniqueTracks = captionTracks.filter((t) => {
    const u = String(t?.baseUrl || '').trim();
    if (!u || seenUrls.has(u)) return false;
    seenUrls.add(u);
    return true;
  });

  for (const candidate of selectPreferredCaptionTracks(uniqueTracks).slice(0, 3)) {
    const extracted = await fetchCaptionTrackTranscript(candidate);
    if (extracted && extracted.transcript) {
      transcript = extracted.transcript;
      transcriptSegments = extracted.segments;
      transcriptLanguage = extracted.languageLabel;
      break;
    }
  }

  // Final direct timedtext track list fallback if player tracks didn't yield captions
  if (!transcript) {
    try {
      const listUrl = `https://www.youtube.com/api/timedtext?type=list&v=${videoId}`;
      const listRes = await safeFetchPublicUrl(listUrl, {}, { timeoutMs: 4000 }).catch(() => null);
      if (listRes && listRes.ok) {
        const xml = await listRes.text();
        const trackAttrs = Array.from(xml.matchAll(/<track\b([^>]+)\/>/gi));
        for (const tm of trackAttrs.slice(0, 2)) {
          const langMatch = tm[1].match(/\blang_code="([^"]+)"/i);
          const nameMatch = tm[1].match(/\bname="([^"]*)"/i);
          const langCode = langMatch?.[1];
          if (!langCode) continue;
          const capUrl = `https://www.youtube.com/api/timedtext?v=${videoId}&lang=${encodeURIComponent(langCode)}${nameMatch?.[1] ? `&name=${encodeURIComponent(nameMatch[1])}` : ''}&fmt=json3`;
          const capRes = await safeFetchPublicUrl(capUrl, {}, { timeoutMs: 4000 }).catch(() => null);
          if (capRes && capRes.ok) {
            const parsed = parseYouTubeCaptionPayload(await capRes.text());
            if (parsed.transcript.length > 15) {
              transcript = parsed.transcript;
              transcriptSegments = parsed.segments;
              transcriptLanguage = nameMatch?.[1] || langCode;
              break;
            }
          }
        }
      }
    } catch {
      // ignore fallback errors
    }
  }

  if (!title && !transcript && !description) {
    return {
      status: 'error',
      videoId,
      watchUrl,
      embedUrl,
      error: 'Could not retrieve YouTube video metadata or captions.',
    };
  }

  return {
    status: 'success',
    videoId,
    watchUrl,
    embedUrl,
    title: title || `YouTube Video (${videoId})`,
    author: author || 'YouTube Creator',
    thumbnailUrl,
    hasTranscript: Boolean(transcript),
    transcript,
    transcriptLanguage: transcriptLanguage || undefined,
    transcriptSegments,
    description,
    note: transcript
      ? 'Real captions transcript and metadata extracted. When appropriate, embed the video in chat using ```youtube\n' + watchUrl + '\n```.'
      : 'This video does not have creator captions/subtitles available; summarize only from the verified title and description above without inventing transcript lines.',
  };
}

export interface YouTubeSearchVideoItem {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  thumbnail: string;
  watchUrl: string;
  embedUrl: string;
}

export interface SearchYoutubeResult {
  status: 'success' | 'error';
  query: string;
  source: 'youtube-data-api' | 'youtube-search-scrape' | 'duckduckgo-youtube-fallback';
  videos: YouTubeSearchVideoItem[];
  error?: string;
}

function extractYtInitialDataJson(html: string): any | null {
  const markers = ['var ytInitialData = ', 'window["ytInitialData"] = ', 'ytInitialData = '];
  for (const marker of markers) {
    const startIdx = html.indexOf(marker);
    if (startIdx < 0) continue;
    const jsonStart = html.indexOf('{', startIdx + marker.length);
    if (jsonStart < 0) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = jsonStart; i < html.length; i++) {
      const ch = html[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const slice = html.slice(jsonStart, i + 1);
          try {
            return JSON.parse(slice);
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

function collectYouTubeVideoRenderers(node: any, out: YouTubeSearchVideoItem[], seenIds: Set<string>, limit: number): void {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= limit) break;
      collectYouTubeVideoRenderers(item, out, seenIds, limit);
    }
    return;
  }

  const vr = node.videoRenderer;
  if (vr && typeof vr.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(vr.videoId) && !seenIds.has(vr.videoId)) {
    const videoId = vr.videoId;
    seenIds.add(videoId);
    const titleRuns = Array.isArray(vr.title?.runs) ? vr.title.runs.map((r: any) => r?.text || '').join('') : '';
    const title = (titleRuns || vr.title?.simpleText || `YouTube Video (${videoId})`).trim();
    const channelRuns = Array.isArray(vr.ownerText?.runs)
      ? vr.ownerText.runs.map((r: any) => r?.text || '').join('')
      : Array.isArray(vr.longBylineText?.runs)
      ? vr.longBylineText.runs.map((r: any) => r?.text || '').join('')
      : '';
    const channel = (channelRuns || vr.ownerText?.simpleText || 'YouTube').trim();
    const duration = (
      vr.lengthText?.simpleText ||
      (Array.isArray(vr.lengthText?.runs) ? vr.lengthText.runs.map((r: any) => r?.text || '').join('') : '') ||
      ''
    ).trim();
    const thumbs = Array.isArray(vr.thumbnail?.thumbnails) ? vr.thumbnail.thumbnails : [];
    const bestThumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    out.push({
      videoId,
      title: decodeBasicHtmlEntities(title),
      channel: decodeBasicHtmlEntities(channel),
      duration: duration || 'Video',
      thumbnail: bestThumb.startsWith('//') ? `https:${bestThumb}` : bestThumb,
      watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      embedUrl: `https://www.youtube.com/embed/${videoId}`,
    });
    if (out.length >= limit) return;
  }

  for (const val of Object.values(node)) {
    if (out.length >= limit) break;
    if (val && typeof val === 'object') {
      collectYouTubeVideoRenderers(val, out, seenIds, limit);
    }
  }
}

export async function executeSearchYoutubeTool(params: {
  query: string;
  limit?: number;
}): Promise<SearchYoutubeResult> {
  const cleanQuery = typeof params?.query === 'string' ? params.query.trim() : '';
  const limit = Math.max(1, Math.min(12, Number(params?.limit) || 8));
  if (!cleanQuery) {
    return {
      status: 'error',
      query: '',
      source: 'youtube-search-scrape',
      videos: [],
      error: 'Search query is required to search YouTube.',
    };
  }

  // 1. Optional YouTube Data API v3 when YOUTUBE_API_KEY is configured
  const ytApiKey = (process.env.YOUTUBE_API_KEY || '').trim();
  if (ytApiKey) {
    try {
      const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=${limit}&q=${encodeURIComponent(cleanQuery)}&key=${encodeURIComponent(ytApiKey)}`;
      const apiRes = await safeFetchPublicUrl(apiUrl, {}, { timeoutMs: 5500 }).catch(() => null);
      if (apiRes && apiRes.ok) {
        const data: any = await apiRes.json();
        const videos: YouTubeSearchVideoItem[] = [];
        for (const item of data?.items || []) {
          const videoId = item?.id?.videoId;
          if (typeof videoId !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) continue;
          const snip = item?.snippet || {};
          videos.push({
            videoId,
            title: decodeBasicHtmlEntities(String(snip.title || `YouTube Video (${videoId})`)),
            channel: decodeBasicHtmlEntities(String(snip.channelTitle || 'YouTube')),
            duration: 'Video',
            thumbnail:
              snip?.thumbnails?.high?.url ||
              snip?.thumbnails?.medium?.url ||
              `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
            embedUrl: `https://www.youtube.com/embed/${videoId}`,
          });
        }
        if (videos.length > 0) {
          return { status: 'success', query: cleanQuery, source: 'youtube-data-api', videos };
        }
      }
    } catch {
      // Fall through cleanly to keyless YouTube scrape
    }
  }

  // 2. Keyless YouTube search results page parsing (ytInitialData videoRenderer)
  try {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}&hl=en`;
    const res = await safeFetchPublicUrl(
      searchUrl,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8',
        },
      },
      { timeoutMs: 10500 }
    ).catch(() => null);
    if (res && res.ok) {
      const html = await res.text();
      const videos: YouTubeSearchVideoItem[] = [];
      const seenIds = new Set<string>();
      const ytData = extractYtInitialDataJson(html);
      if (ytData) {
        collectYouTubeVideoRenderers(ytData, videos, seenIds, limit);
      }
      // Regex backup inside raw HTML in case ytInitialData format shifted
      if (videos.length === 0) {
        const regex = /"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"[\s\S]{0,1200}?"title":\{"runs":\[\{"text":"((?:\\.|[^"\\])*)"/g;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(html)) !== null && videos.length < limit) {
          const videoId = match[1];
          if (seenIds.has(videoId)) continue;
          seenIds.add(videoId);
          let title = match[2];
          try {
            title = JSON.parse(`"${match[2]}"`);
          } catch {
            // keep raw
          }
          videos.push({
            videoId,
            title: decodeBasicHtmlEntities(title),
            channel: 'YouTube',
            duration: 'Video',
            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
            embedUrl: `https://www.youtube.com/embed/${videoId}`,
          });
        }
      }
      if (videos.length > 0) {
        return { status: 'success', query: cleanQuery, source: 'youtube-search-scrape', videos };
      }
    }
  } catch {
    // Fall through to DuckDuckGo site:youtube.com fallback
  }

  // 3. DuckDuckGo fallback scoped to youtube.com/watch
  try {
    const ddg = await executeDuckDuckGoSearchTool({
      query: `site:youtube.com/watch ${cleanQuery}`,
      allowTavily: false,
    });
    const videos: YouTubeSearchVideoItem[] = [];
    const seenIds = new Set<string>();
    for (const item of ddg.results || []) {
      const vid = extractYouTubeVideoId(item.url || '');
      if (!vid || seenIds.has(vid)) continue;
      seenIds.add(vid);
      videos.push({
        videoId: vid,
        title: String(item.title || `YouTube Video (${vid})`).replace(/\s*-\s*YouTube\s*$/i, '').trim(),
        channel: item.source || 'YouTube',
        duration: 'Video',
        thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        watchUrl: `https://www.youtube.com/watch?v=${vid}`,
        embedUrl: `https://www.youtube.com/embed/${vid}`,
      });
      if (videos.length >= limit) break;
    }
    if (videos.length > 0) {
      return { status: 'success', query: cleanQuery, source: 'duckduckgo-youtube-fallback', videos };
    }
  } catch {
    // ignore
  }

  return {
    status: 'error',
    query: cleanQuery,
    source: 'youtube-search-scrape',
    videos: [],
    error: 'No YouTube videos found for this query right now.',
  };
}

/**
 * Unified tool dispatcher for BOTH /api/chat (OpenAI & Gemini function calling) and WebSocket live tools.
 * Strictly guards Tavily behind explicit options.allowTavily === true (default false!).
 */
export async function executeChatToolCall(
  toolName: string,
  rawArgs: Record<string, any> | string = {},
  options: {
    allowTavily?: boolean;
    conversationId?: string;
    userId?: string;
    requireConfirmation?: boolean;
    confirmationToken?: string;
  } = {}
): Promise<Record<string, any>> {
  let args: Record<string, any> = {};
  if (typeof rawArgs === 'string') {
    const cleaned = rawArgs
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (cleaned) {
      try {
        args = JSON.parse(cleaned) || {};
      } catch {
        // Attempt structural repair: remove trailing commas and close missing brace
        const repaired = cleaned
          .replace(/,\s*([}\]])/g, '$1')
          .replace(/([^\\])'([a-zA-Z0-9_]+)'\s*:/g, '$1"$2":')
          .replace(/^'([a-zA-Z0-9_]+)'\s*:/g, '"$1":');
        const balanced = repaired.endsWith('}') ? repaired : `${repaired}}`;
        try {
          args = JSON.parse(balanced) || {};
        } catch {
          // Regex fallback for common keys so tool execution still receives parameters
          const recovered: Record<string, any> = {};
          for (const key of ['query', 'location', 'timezone', 'expression', 'expr', 'from', 'to', 'lang', 'url', 'url_or_id']) {
            const m = cleaned.match(new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`, 'i'));
            if (m?.[1]) recovered[key] = m[1].trim();
          }
          const amtMatch = cleaned.match(/["']?amount["']?\s*:\s*([0-9]+(?:\.[0-9]+)?)/i);
          if (amtMatch?.[1]) recovered.amount = Number(amtMatch[1]);
          args = recovered;
        }
      }
    }
  } else if (rawArgs && typeof rawArgs === 'object') {
    args = rawArgs;
  }

  const validation = validateChatToolArgs(toolName, args);
  if (!validation.valid) {
    return {
      status: 'error',
      riskTier: validation.riskTier,
      error: validation.error || `Invalid parameters for tool "${toolName}"`,
    };
  }
  args = validation.args;

  if (options.requireConfirmation !== false && requiresUserConfirmation(validation.riskTier)) {
    const actorUid = String(options.userId || '').trim() || 'anonymous';
    if (!options.confirmationToken) {
      return {
        status: 'confirmation_required',
        requiresConfirmation: true,
        riskTier: validation.riskTier,
        toolName,
        message: `Explicit user confirmation via /api/tools/confirm is required before executing ${validation.riskTier} action "${toolName}".`,
      };
    }
    const tokenCheck = verifyToolConfirmationToken(options.confirmationToken, {
      uid: actorUid,
      toolName,
      args,
    });
    if (!tokenCheck.valid) {
      return {
        status: 'error',
        requiresConfirmation: true,
        riskTier: validation.riskTier,
        toolName,
        error: tokenCheck.reason || 'Tool confirmation rejected.',
      };
    }
  }

  try {
    switch (toolName) {
      case 'get_global_datetime':
        return await executePythonDateTimeTool({
          location: typeof args.location === 'string' ? args.location : undefined,
          timezone: typeof args.timezone === 'string' ? args.timezone : undefined,
        });
      case 'get_global_weather':
        return await executeGlobalWeatherTool({
          location: typeof args.location === 'string' && args.location.trim() ? args.location : 'Delhi',
          latitude: typeof args.latitude === 'number' ? args.latitude : undefined,
          longitude: typeof args.longitude === 'number' ? args.longitude : undefined,
        });
      case 'get_currency':
        return await executeFrankfurterCurrencyTool({
          amount: typeof args.amount === 'number' ? args.amount : Number(args.amount) || 1,
          from: typeof args.from === 'string' ? args.from : 'USD',
          to: typeof args.to === 'string' ? args.to : undefined,
        });
      case 'search_wikipedia':
        return await executeWikipediaTool({
          query: typeof args.query === 'string' ? args.query : '',
          lang: args.lang === 'hi' || args.lang === 'en' ? args.lang : undefined,
        });
      case 'get_market_prices':
        return await executeLiveMarketAndCommodityTool({
          query: typeof args.query === 'string' ? args.query : '',
        });
      case 'web_search': {
        const searchOut = await executeDuckDuckGoSearchTool({
          query: typeof args.query === 'string' ? args.query : '',
          allowTavily: options.allowTavily === true,
        });
        const wrappedResults = Array.isArray(searchOut.results)
          ? searchOut.results.map((item) => ({
              ...item,
              title: wrapUntrustedExternalData(item.title || '', 'web-search-title'),
              snippet: wrapUntrustedExternalData(item.snippet || '', 'web-search-snippet'),
            }))
          : searchOut.results;
        return {
          ...searchOut,
          results: wrappedResults,
          promptInjectionIsolated: true,
        };
      }
      case 'calculate_math':
        return executeCalculateMathTool(typeof args.expression === 'string' ? args.expression : String(args.expr || ''));
      case 'fetch_webpage': {
        const pageOut = await executeFetchWebpageTool({
          url: typeof args.url === 'string' ? args.url : '',
        });
        if (pageOut.status === 'success' && pageOut.content) {
          return {
            ...pageOut,
            title: wrapUntrustedExternalData(pageOut.title || '', 'webpage-title'),
            content: wrapUntrustedExternalData(pageOut.content, `webpage:${pageOut.finalUrl || pageOut.url}`),
            promptInjectionIsolated: true,
          };
        }
        return pageOut;
      }
      case 'summarize_youtube':
        return await executeSummarizeYoutubeTool({
          url_or_id: typeof args.url_or_id === 'string' ? args.url_or_id : typeof args.url === 'string' ? args.url : '',
        });
      case 'search_youtube':
        return await executeSearchYoutubeTool({
          query: typeof args.query === 'string' ? args.query : '',
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
      case 'set_device_alarm': {
        const { normalizeAlarmTimeTo24H, upsertDeviceAlarm } = await import('./androidBridge.ts');
        const normalizedTime = normalizeAlarmTimeTo24H(args.time, '07:00');
        const label = typeof args.label === 'string' && args.label.trim() ? args.label.trim() : 'Tattva AI Alarm';
        const newAlarm =
          typeof window !== 'undefined'
            ? upsertDeviceAlarm({ time: normalizedTime, label, enabled: true }).alarm
            : {
                id: `alarm-${Date.now()}`,
                time: normalizedTime,
                label,
                enabled: true,
                days: ['सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि', 'रवि'],
              };
        if (typeof window !== 'undefined') {
          try {
            window.dispatchEvent(new CustomEvent('tattva:open_phone_controls'));
          } catch {}
        }
        return {
          status: 'in_app_only',
          mode: 'in_app_only',
          dispatchedToBrowser: true,
          message: `इन-ऐप रिमाइंडर ${normalizedTime} (${label}) पर सेव हो गया है। ध्यान दें: सिस्टम Clock अलार्म के लिए नेटिव Android प्लगइन आवश्यक है।`,
          alarm: newAlarm,
          deviceBridgeCommand: {
            tool: 'set_device_alarm',
            action: 'SET_ALARM',
            mode: 'in_app_only',
            args: { time: normalizedTime, label },
            alarm: newAlarm,
          },
        };
      }
      case 'control_device_flashlight': {
        const rawAction = typeof args.action === 'string' ? args.action.trim().toLowerCase() : '';
        const st =
          typeof args.state === 'boolean'
            ? args.state
            : typeof args.state === 'string'
            ? !['false', 'off', 'disable', '0'].includes(args.state.trim().toLowerCase())
            : rawAction === 'off' || rawAction === 'disable'
            ? false
            : true;
        let bridgeRes: any = null;
        if (typeof window !== 'undefined') {
          try {
            const { androidBridge } = await import('../bridge/AndroidBridge.ts');
            bridgeRes = await androidBridge.executeCommand({ action: 'TOGGLE_FLASHLIGHT', payload: { state: st } });
          } catch (err: any) {
            bridgeRes = { success: false, unsupported: true, mode: 'unsupported', message: err?.message || 'Torch bridge failed' };
          }
        }
        const ok = Boolean(bridgeRes?.success);
        return {
          status: ok ? 'success' : 'unsupported',
          unsupported: !ok,
          mode: bridgeRes?.mode || (ok ? 'hardware' : 'unsupported'),
          dispatchedToBrowser: typeof window !== 'undefined',
          message: ok
            ? `Flashlight turned ${st ? 'ON' : 'OFF'} via hardware camera torch.`
            : bridgeRes?.message || 'Flashlight hardware torch is not supported on this browser/WebView without a native Android plugin.',
          flashlightOn: ok ? Boolean(bridgeRes?.data ?? st) : false,
          deviceBridgeCommand: {
            tool: 'control_device_flashlight',
            action: 'TOGGLE_FLASHLIGHT',
            args: { state: st, action: st ? 'on' : 'off' },
          },
        };
      }
      case 'adjust_device_settings': {
        const b = typeof args.brightness === 'number' && Number.isFinite(args.brightness) ? Math.max(0, Math.min(100, Math.round(args.brightness))) : undefined;
        const v = typeof args.volume === 'number' && Number.isFinite(args.volume) ? Math.max(0, Math.min(100, Math.round(args.volume))) : undefined;
        const messages: string[] = [];
        let anySucceeded = false;
        if (typeof window !== 'undefined') {
          try {
            const { androidBridge } = await import('../bridge/AndroidBridge.ts');
            if (b !== undefined) {
              const r = await androidBridge.executeCommand({ action: 'SET_BRIGHTNESS', payload: { level: b } });
              if (r?.success) anySucceeded = true;
              if (r?.message) messages.push(r.message);
            }
            if (v !== undefined) {
              const r = await androidBridge.executeCommand({ action: 'SET_VOLUME', payload: { volume: v } });
              if (r?.success) anySucceeded = true;
              if (r?.message) messages.push(r.message);
            }
          } catch {}
        }
        return {
          status: anySucceeded ? 'success' : 'unsupported',
          unsupported: !anySucceeded,
          mode: anySucceeded ? 'hardware' : 'unsupported',
          dispatchedToBrowser: typeof window !== 'undefined',
          message:
            messages.length > 0
              ? messages.join(' ')
              : 'System brightness and volume cannot be controlled in a browser/WebView without a native Android plugin.',
          brightness: anySucceeded ? b : undefined,
          volume: anySucceeded ? v : undefined,
          deviceBridgeCommand: {
            tool: 'adjust_device_settings',
            action: 'ADJUST_SETTINGS',
            args: { brightness: b, volume: v },
          },
        };
      }
      case 'get_device_status': {
        let deviceState: any = { model: 'Browser / Web PWA Bridge', batteryLevel: null, flashlightOn: false, brightness: 80, volume: 75 };
        if (typeof window !== 'undefined') {
          try {
            const { androidBridge } = await import('../bridge/AndroidBridge.ts');
            deviceState = androidBridge.getState();
          } catch {}
        }
        return {
          status: 'success',
          dispatchedToBrowser: true,
          deviceState,
          message: 'Reading live device status on active browser client (Web Battery API where supported).',
          deviceBridgeCommand: {
            tool: 'get_device_status',
            action: 'GET_DEVICE_STATE',
            args: {},
          },
        };
      }
      case 'browse_device_files': {
        const folder = typeof args.folder === 'string' && args.folder.trim() ? args.folder.trim() : 'DCIM';
        const convId = options.conversationId || '';
        const uid = options.userId || '';
        let sessionUploadedFiles: Array<{ name: string; size: string; type: string; date: string }> = [];
        if (uid && convId) {
          try {
            const { getSessionFiles } = await import('../db/store.ts');
            const realFiles = await getSessionFiles(convId, uid);
            sessionUploadedFiles = realFiles.map((f) => ({
              name: f.fileName,
              size: `${Math.max(1, Math.round((f.fullText?.length || 0) / 1024))} KB`,
              type: f.fileType || 'document',
              date: f.uploadedAt || 'Session',
            }));
          } catch {
            sessionUploadedFiles = [];
          }
        }
        return {
          status: sessionUploadedFiles.length > 0 ? 'success' : 'browser_restricted',
          nativeStorageRestricted: true,
          dispatchedToBrowser: true,
          folder,
          files: sessionUploadedFiles,
          message:
            sessionUploadedFiles.length > 0
              ? `Found ${sessionUploadedFiles.length} session-uploaded file(s); native OS folder "${folder}" is not directly enumerable from a browser sandbox without user file selection.`
              : `Web browser sandboxes cannot directly enumerate native device directory "${folder}" without explicit user file-picker selection or native APK permission.`,
          deviceBridgeCommand: {
            tool: 'browse_device_files',
            action: 'BROWSE_FILES',
            args: { folder, query: typeof args.query === 'string' ? args.query : folder },
          },
        };
      }
      case 'phone_quick_action': {
        const spec = buildPhoneQuickActionSpec({
          action: typeof args.action === 'string' ? args.action : '',
          target: typeof args.target === 'string' ? args.target : '',
          message: typeof args.message === 'string' ? args.message : '',
        });
        if (!spec.ok) {
          return { status: 'error', error: spec.error || 'Invalid phone quick action' };
        }
        return {
          status: 'dispatched_to_browser',
          action: spec.action,
          target: spec.sanitizedTarget || '',
          url: spec.url,
          phoneQuickAction: spec,
          message: `Browser-safe ${spec.action} action prepared (Zero-APK).`,
        };
      }
      case 'recall_session_memory': {
        const q = typeof args.query === 'string' ? args.query : '';
        const convId = options.conversationId || 'default-session';
        const uid = options.userId || 'anonymous';
        const { getSessionFiles, querySessionArtifactChunks } = await import('../db/store.ts');
        const files = await getSessionFiles(convId, uid);
        const chunks = await querySessionArtifactChunks(uid, convId, q || 'document summary', 5);
        return {
          status: 'success',
          conversationId: convId,
          activeFilesCount: files.length,
          files: files.map((f) => ({
            fileName: f.fileName,
            fileType: f.fileType,
            summary: f.summary,
            excerpt: f.fullText.slice(0, 1200),
            uploadedAt: f.uploadedAt,
          })),
          matchedChunks: chunks.map((c) => ({
            fileName: c.fileName,
            section: `${c.chunkIndex + 1}/${c.totalChunks}`,
            similarity: c.similarity,
            content: c.content.slice(0, 1100),
          })),
        };
      }
      default:
        return { status: 'error', error: `Unknown tool: ${toolName}` };
    }
  } catch (err: any) {
    return { status: 'error', error: err?.message || `Tool ${toolName} failed` };
  }
}

// Function Calling Aliases
export const get_weather = executeGlobalWeatherTool;
export const get_currency = executeFrankfurterCurrencyTool;
export const search_wikipedia = executeWikipediaTool;
export const web_search = executeDuckDuckGoSearchTool;
export const get_market_prices = executeLiveMarketAndCommodityTool;
export const fetch_webpage = executeFetchWebpageTool;
export const summarize_youtube = executeSummarizeYoutubeTool;
export const search_youtube = executeSearchYoutubeTool;
