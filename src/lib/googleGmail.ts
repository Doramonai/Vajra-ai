/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { setInMemoryAccessToken } from './googleDocs';

export interface GmailEmailHeader {
  name: string;
  value: string;
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  snippet: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  isUnread: boolean;
  labelIds: string[];
}

export interface GmailMessageDetail extends GmailMessageSummary {
  bodyHtml?: string;
  bodyText?: string;
}

export interface GmailUserProfile {
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
  historyId: string;
}

const GMAIL_BASE_URL = 'https://gmail.googleapis.com/gmail/v1/users/me';

/**
 * Helper to extract email header value
 */
function getHeader(headers: GmailEmailHeader[] = [], name: string): string {
  const h = headers.find((header) => header.name.toLowerCase() === name.toLowerCase());
  return h?.value || '';
}

/**
 * Decode Base64URL string into UTF-8 text
 */
function decodeBase64Url(base64UrlStr: string): string {
  try {
    const base64 = base64UrlStr.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (m) => m.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch (err) {
    console.warn('Failed to decode base64url part:', err);
    return '';
  }
}

/**
 * Extract body content from Gmail payload hierarchy
 */
interface GmailPayloadNode {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadNode[];
}

function extractBodyParts(payload?: GmailPayloadNode | null): { text: string; html: string } {
  let text = '';
  let html = '';

  if (!payload) return { text, html };

  if (payload.body && payload.body.data) {
    const decoded = decodeBase64Url(payload.body.data);
    if (payload.mimeType === 'text/html') {
      html = decoded;
    } else {
      text = decoded;
    }
  }

  if (payload.parts && Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        text += '\n' + decodeBase64Url(part.body.data);
      } else if (part.mimeType === 'text/html' && part.body?.data) {
        html += '\n' + decodeBase64Url(part.body.data);
      } else if (part.parts) {
        const nested = extractBodyParts(part);
        if (nested.text) text += '\n' + nested.text;
        if (nested.html) html += '\n' + nested.html;
      }
    }
  }

  return { text: text.trim(), html: html.trim() };
}

/**
 * Get current authenticated user profile
 */
export async function getGmailUserProfile(accessToken: string): Promise<GmailUserProfile> {
  const res = await fetch(`${GMAIL_BASE_URL}/profile`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Gmail सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gmail प्रोफ़ाइल लोड करने में त्रुटि (${res.status}): ${errText.slice(0, 150)}`);
  }

  return res.json();
}

/**
 * List recent Gmail messages with batch metadata resolution
 */
export async function listGmailMessages(
  accessToken: string,
  options: {
    query?: string;
    labelIds?: string[];
    maxResults?: number;
    pageToken?: string;
  } = {}
): Promise<{ messages: GmailMessageSummary[]; nextPageToken?: string; totalEstimated?: number }> {
  const { query, labelIds = ['INBOX'], maxResults = 15, pageToken } = options;

  const params = new URLSearchParams();
  params.set('maxResults', String(maxResults));
  if (query && query.trim()) {
    params.set('q', query.trim());
  }
  if (labelIds.length > 0 && (!query || !query.trim())) {
    labelIds.forEach((lbl) => params.append('labelIds', lbl));
  }
  if (pageToken) {
    params.set('pageToken', pageToken);
  }

  const listRes = await fetch(`${GMAIL_BASE_URL}/messages?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (listRes.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Gmail सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!listRes.ok) {
    const errText = await listRes.text().catch(() => '');
    throw new Error(`Gmail संदेश सूची प्राप्त करने में त्रुटि (${listRes.status}): ${errText.slice(0, 150)}`);
  }

  const listData = await listRes.json();
  const rawList: Array<{ id: string; threadId: string }> = listData.messages || [];

  if (rawList.length === 0) {
    return { messages: [], nextPageToken: undefined, totalEstimated: 0 };
  }

  // Fetch metadata for each message concurrently
  const metadataPromises = rawList.map(async (item) => {
    try {
      const msgRes = await fetch(
        `${GMAIL_BASE_URL}/messages/${item.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
          },
        }
      );
      if (msgRes.status === 401) {
        setInMemoryAccessToken(null);
        return null;
      }
      if (!msgRes.ok) return null;
      const data = await msgRes.json();
      const headers = data.payload?.headers || [];
      const labelIds: string[] = data.labelIds || [];

      return {
        id: data.id,
        threadId: data.threadId,
        snippet: data.snippet || '',
        subject: getHeader(headers, 'Subject') || '(बिना विषय)',
        from: getHeader(headers, 'From') || 'अज्ञात प्रेषक',
        to: getHeader(headers, 'To') || '',
        date: getHeader(headers, 'Date') || '',
        isUnread: labelIds.includes('UNREAD'),
        labelIds,
      } as GmailMessageSummary;
    } catch {
      return null;
    }
  });

  const resolved = await Promise.all(metadataPromises);
  const messages = resolved.filter((m): m is GmailMessageSummary => m !== null);

  return {
    messages,
    nextPageToken: listData.nextPageToken,
    totalEstimated: listData.resultSizeEstimate,
  };
}

/**
 * Fetch complete message details (headers and body)
 */
export async function getGmailMessageDetails(
  messageId: string,
  accessToken: string
): Promise<GmailMessageDetail> {
  const res = await fetch(`${GMAIL_BASE_URL}/messages/${messageId}?format=full`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Gmail सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ईमेल विवरण प्राप्त करने में विफल (${res.status}): ${errText.slice(0, 150)}`);
  }

  const data = await res.json();
  const headers = data.payload?.headers || [];
  const labelIds: string[] = data.labelIds || [];
  const { text, html } = extractBodyParts(data.payload);

  return {
    id: data.id,
    threadId: data.threadId,
    snippet: data.snippet || '',
    subject: getHeader(headers, 'Subject') || '(बिना विषय)',
    from: getHeader(headers, 'From') || 'अज्ञात प्रेषक',
    to: getHeader(headers, 'To') || '',
    date: getHeader(headers, 'Date') || '',
    isUnread: labelIds.includes('UNREAD'),
    labelIds,
    bodyText: text || data.snippet,
    bodyHtml: html,
  };
}

/**
 * Compose & Send Email using standard RFC 2822 MIME
 */
export async function sendGmailMessage(
  options: {
    to: string;
    subject: string;
    body: string;
    cc?: string;
    bcc?: string;
  },
  accessToken: string
): Promise<{ id: string; threadId: string }> {
  const { to, subject, body, cc, bcc } = options;

  // RFC 2822 base64url message composition
  const utf8Subject = `=?utf-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`;
  const messageParts: string[] = [
    `To: ${to.trim()}`,
    `Subject: ${utf8Subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
  ];

  if (cc && cc.trim()) {
    messageParts.push(`Cc: ${cc.trim()}`);
  }
  if (bcc && bcc.trim()) {
    messageParts.push(`Bcc: ${bcc.trim()}`);
  }

  messageParts.push(''); // Empty line delimiter between headers and body
  // Clean line breaks to HTML if needed
  const formattedBody = body.includes('<') && body.includes('>')
    ? body
    : body.replace(/\n/g, '<br/>');
  messageParts.push(formattedBody);

  const rawMessage = messageParts.join('\r\n');
  const encodedMessage = btoa(unescape(encodeURIComponent(rawMessage)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch(`${GMAIL_BASE_URL}/messages/send`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      raw: encodedMessage,
    }),
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Gmail सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ईमेल भेजने में विफल (${res.status}): ${errText.slice(0, 150)}`);
  }

  return res.json();
}

/**
 * Move message to Trash (Destructive action requiring confirmation)
 */
export async function trashGmailMessage(messageId: string, accessToken: string): Promise<void> {
  const res = await fetch(`${GMAIL_BASE_URL}/messages/${messageId}/trash`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Gmail सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ईमेल ट्रैश करने में विफल (${res.status}): ${errText.slice(0, 150)}`);
  }
}

/**
 * Mark a message as read by removing UNREAD label
 */
export async function markGmailMessageAsRead(messageId: string, accessToken: string): Promise<void> {
  try {
    const res = await fetch(`${GMAIL_BASE_URL}/messages/${messageId}/modify`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        removeLabelIds: ['UNREAD'],
      }),
    });
    if (res.status === 401) {
      setInMemoryAccessToken(null);
    }
  } catch (err) {
    console.warn('Failed to mark email as read:', err);
  }
}
