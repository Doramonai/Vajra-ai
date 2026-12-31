/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { setInMemoryAccessToken } from './googleDocs';
import { auth } from './firebase';

export interface GoogleCalendarEvent {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  start: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  end: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  status?: string;
  htmlLink?: string;
  created?: string;
  updated?: string;
  attendees?: Array<{
    email: string;
    displayName?: string;
    responseStatus?: string;
    self?: boolean;
  }>;
  colorId?: string;
}

const CALENDAR_BASE_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary';
const LOCAL_CALENDAR_KEY_PREFIX = 'mitra_local_calendar_events_v3_';

function getScopedCalendarKey(): string {
  const uid = auth.currentUser?.uid || 'guest';
  return `${LOCAL_CALENDAR_KEY_PREFIX}${uid}`;
}

/**
 * Detects if Google Calendar API is disabled or unconfigured in the Google Cloud Project
 */
export function isCalendarApiDisabled(err: unknown): boolean {
  const errObj = err && typeof err === 'object' ? (err as { message?: unknown }) : null;
  const msg = String(errObj?.message || err || '').toLowerCase();
  return (
    msg.includes('calendar-json.googleapis.com') ||
    msg.includes('has not been used in project') ||
    msg.includes('it is disabled') ||
    msg.includes('accessnotconfigured') ||
    msg.includes('service_disabled') ||
    msg.includes('disabled') ||
    msg.includes('403')
  );
}

/**
 * Local Calendar Storage for zero-cost / offline calendar management (strictly per-UID)
 */
export function getLocalCalendarEvents(): GoogleCalendarEvent[] {
  if (typeof window === 'undefined') return [];
  const scopedKey = getScopedCalendarKey();
  try {
    const saved = localStorage.getItem(scopedKey);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // fallback
  }

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0);
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 11, 0);

  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 14, 0);
  const tomorrowEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 15, 30);

  const initialEvents: GoogleCalendarEvent[] = [
    {
      id: 'local-init-1',
      summary: 'Tattva AI - दैनिक समीक्षा एवं योजना (Daily Standup)',
      description: 'AI मॉडल्स, थिंकिंग लेवल विश्लेषण एवं आगामी टास्क की समीक्षा।',
      location: 'वर्चुअल / वीडियो कॉल',
      start: { dateTime: todayStart.toISOString() },
      end: { dateTime: todayEnd.toISOString() },
      status: 'confirmed',
    },
    {
      id: 'local-init-2',
      summary: 'Gemini 4 Hydrogen आर्किटेक्चर एवं थिंकिंग सिंक',
      description: 'डीप रीजनिंग एवं मल्टी-मॉडल कंसेंसस का लाइव टेस्ट।',
      location: 'Mitra AI OS',
      start: { dateTime: tomorrowStart.toISOString() },
      end: { dateTime: tomorrowEnd.toISOString() },
      status: 'confirmed',
    },
  ];

  try {
    localStorage.setItem(scopedKey, JSON.stringify(initialEvents));
  } catch {
    // ignore
  }

  return initialEvents;
}

export function saveLocalCalendarEvent(event: {
  summary: string;
  description?: string;
  location?: string;
  start: { dateTime: string; timeZone?: string };
  end: { dateTime: string; timeZone?: string };
}): GoogleCalendarEvent {
  const newEvent: GoogleCalendarEvent = {
    id: `local-evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    summary: event.summary,
    description: event.description,
    location: event.location,
    start: event.start,
    end: event.end,
    status: 'confirmed',
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
  };

  const list = getLocalCalendarEvents();
  const updated = [newEvent, ...list];
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getScopedCalendarKey(), JSON.stringify(updated));
    } catch {
      // ignore
    }
  }
  return newEvent;
}

export function deleteLocalCalendarEvent(eventId: string): void {
  const list = getLocalCalendarEvents();
  const updated = list.filter((e) => e.id !== eventId);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getScopedCalendarKey(), JSON.stringify(updated));
    } catch {
      // ignore
    }
  }
}

export function updateLocalCalendarEvent(
  eventId: string,
  updates: Partial<{
    summary: string;
    description: string;
    location: string;
    start: { dateTime: string };
    end: { dateTime: string };
  }>
): GoogleCalendarEvent {
  const list = getLocalCalendarEvents();
  const idx = list.findIndex((e) => e.id === eventId);
  if (idx === -1) {
    throw new Error('इवेंट नहीं मिला');
  }
  const existing = list.at(idx);
  if (!existing) {
    throw new Error('इवेंट नहीं मिला');
  }
  const updatedEvent: GoogleCalendarEvent = {
    ...existing,
    ...updates,
    updated: new Date().toISOString(),
  };
  list.splice(idx, 1, updatedEvent);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(getScopedCalendarKey(), JSON.stringify(list));
    } catch {
      // ignore
    }
  }
  return updatedEvent;
}

/**
 * List events from user's primary calendar
 */
export async function listCalendarEvents(
  token: string,
  options: {
    timeMin?: string;
    timeMax?: string;
    maxResults?: number;
    q?: string;
  } = {}
): Promise<GoogleCalendarEvent[]> {
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(options.maxResults || 50),
  });

  if (options.timeMin) {
    params.set('timeMin', options.timeMin);
  } else {
    // Default to start of today
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    params.set('timeMin', startOfToday.toISOString());
  }

  if (options.timeMax) {
    params.set('timeMax', options.timeMax);
  }
  if (options.q) {
    params.set('q', options.q);
  }

  const res = await fetch(`${CALENDAR_BASE_URL}/events?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Calendar सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Google Calendar events fetch failed (${res.status})`);
  }

  const data = await res.json();
  return data.items || [];
}

/**
 * Create a new event in the primary calendar
 */
export async function createCalendarEvent(
  token: string,
  event: {
    summary: string;
    description?: string;
    location?: string;
    start: { dateTime: string; timeZone?: string };
    end: { dateTime: string; timeZone?: string };
  }
): Promise<GoogleCalendarEvent> {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';

  const body = {
    summary: event.summary.trim(),
    description: event.description?.trim(),
    location: event.location?.trim(),
    start: {
      dateTime: event.start.dateTime,
      timeZone: event.start.timeZone || timeZone,
    },
    end: {
      dateTime: event.end.dateTime,
      timeZone: event.end.timeZone || timeZone,
    },
  };

  const res = await fetch(`${CALENDAR_BASE_URL}/events`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Calendar सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Google Calendar event creation failed (${res.status})`);
  }

  return res.json();
}

/**
 * Delete an event from the primary calendar
 */
export async function deleteCalendarEvent(token: string, eventId: string): Promise<void> {
  const res = await fetch(`${CALENDAR_BASE_URL}/events/${encodeURIComponent(eventId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Calendar सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok && res.status !== 204) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Google Calendar event delete failed (${res.status})`);
  }
}

/**
 * Quick update or reschedule an event
 */
export async function updateCalendarEvent(
  token: string,
  eventId: string,
  updates: Partial<{
    summary: string;
    description: string;
    location: string;
    start: { dateTime: string };
    end: { dateTime: string };
  }>
): Promise<GoogleCalendarEvent> {
  const res = await fetch(`${CALENDAR_BASE_URL}/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(updates),
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Calendar सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Google Calendar event update failed (${res.status})`);
  }

  return res.json();
}
