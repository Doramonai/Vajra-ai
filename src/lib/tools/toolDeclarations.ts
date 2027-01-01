/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Type, type FunctionDeclaration } from '@google/genai';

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
      'Extract video metadata (title, channel, thumbnail) and closed-caption transcript text for any YouTube video URL or 11-character video ID in any language so the video can be accurately summarized without guessing. Never invent a videoId or youtube.com URL.',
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
      'Language-agnostic media search across ALL languages and scripts (including Hindi, Hinglish, regional Indic, and global languages). Call this directly whenever the user intends to play, watch, listen to, or find a song, music video, lecture, tutorial, podcast, or video — even if the word "YouTube" is never written. Returns verified playable videoId, title, channel, duration, and thumbnail URLs. Never invent, guess, or emit a raw youtube.com/watch?v= URL from memory; only embed a videoId returned by this tool in the current turn.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Clean search query for the song, artist, topic, lecture, or video in the user\'s original language or script (no meta-instructions).',
        },
        limit: {
          type: Type.NUMBER,
          description: 'Optional maximum number of verified playable video results to return (default 8, max 12).',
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
        'Extract YouTube video title, author metadata, and captions/transcript text for any YouTube URL or 11-character video ID in any language. Never invent a videoId or URL.',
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
        'Language-agnostic video & music search across ALL languages and scripts (including Hinglish and regional Indic languages). Call directly whenever the user wants to play, watch, listen to, or find any song, video, lecture, or tutorial — even if "YouTube" is never mentioned. Returns verified playable videoId, title, channel, duration, and thumbnails. Never invent or emit raw youtube.com/watch?v= URLs from memory.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Clean song, artist, topic, or video search query in the user\'s original language or script.' },
          limit: { type: 'number', description: 'Maximum verified playable results (default 8, max 12).' },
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
