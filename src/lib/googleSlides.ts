/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { setInMemoryAccessToken } from './googleDocs';

export interface SlideDraft {
  id?: string;
  title: string;
  bullets: string[];
  notes?: string;
}

export interface SlidePresentationItem {
  id: string;
  name: string;
  createdTime: string;
  modifiedTime: string;
  webViewLink: string;
  iconLink?: string;
}

export interface GooglePresentationInfo {
  presentationId: string;
  title: string;
  slides?: Array<{
    objectId: string;
    pageElements?: Array<Record<string, unknown>>;
  }>;
  revisionId?: string;
}

/**
 * List all Google Slides presentations accessible in Drive
 */
export async function listSlidesPresentations(accessToken: string): Promise<SlidePresentationItem[]> {
  const query = encodeURIComponent("mimeType='application/vnd.google-apps.presentation' and trashed=false");
  const fields = encodeURIComponent('files(id,name,createdTime,modifiedTime,webViewLink,iconLink)');
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&orderBy=modifiedTime desc&pageSize=50`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Slides सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Google Slides सूची प्राप्त करने में त्रुटि (${res.status}): ${err}`);
  }

  const data = await res.json();
  return data.files || [];
}

/**
 * Get presentation metadata and slides
 */
export async function getPresentation(
  presentationId: string,
  accessToken: string
): Promise<GooglePresentationInfo> {
  const safeId = encodeURIComponent(presentationId.trim());
  const url = `https://slides.googleapis.com/v1/presentations/${safeId}`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Slides सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`प्रेजेंटेशन लोड करने में विफल (${res.status}): ${err}`);
  }

  return res.json();
}

/**
 * Create a new Google Slides presentation with formatted slides
 */
export async function createPresentation(
  title: string,
  slides: SlideDraft[],
  accessToken: string
): Promise<GooglePresentationInfo> {
  // Step 1: Create initial blank presentation
  const createRes = await fetch('https://slides.googleapis.com/v1/presentations', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title: title.trim() || 'नई प्रेजेंटेशन',
    }),
  });

  if (createRes.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Slides सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!createRes.ok) {
    const err = await createRes.text();
    throw new Error(`प्रेजेंटेशन निर्माण विफल (${createRes.status}): ${err}`);
  }

  const initialPres: GooglePresentationInfo = await createRes.json();
  const presentationId = initialPres.presentationId;

  // Step 2: Build batchUpdate requests to create and populate slides
  const requests: Array<Record<string, unknown>> = [];

  slides.forEach((slide, idx) => {
    const slideId = `slide_custom_${Date.now()}_${idx}`;
    const titleBoxId = `title_box_${Date.now()}_${idx}`;
    const bodyBoxId = `body_box_${Date.now()}_${idx}`;

    // Create blank slide
    requests.push({
      createSlide: {
        objectId: slideId,
        insertionIndex: idx + 1,
        slideLayoutReference: {
          predefinedLayout: 'BLANK',
        },
      },
    });

    // Create Title Shape
    requests.push({
      createShape: {
        objectId: titleBoxId,
        shapeType: 'TEXT_BOX',
        elementProperties: {
          pageObjectId: slideId,
          size: {
            width: { magnitude: 600, unit: 'PT' },
            height: { magnitude: 50, unit: 'PT' },
          },
          transform: {
            scaleX: 1,
            scaleY: 1,
            translateX: 60,
            translateY: 40,
            unit: 'PT',
          },
        },
      },
    });

    // Insert Title Text
    requests.push({
      insertText: {
        objectId: titleBoxId,
        text: slide.title.trim() || `स्लाइड ${idx + 1}`,
      },
    });

    // Create Body Shape for bullet points
    if (slide.bullets && slide.bullets.length > 0) {
      requests.push({
        createShape: {
          objectId: bodyBoxId,
          shapeType: 'TEXT_BOX',
          elementProperties: {
            pageObjectId: slideId,
            size: {
              width: { magnitude: 600, unit: 'PT' },
              height: { magnitude: 250, unit: 'PT' },
            },
            transform: {
              scaleX: 1,
              scaleY: 1,
              translateX: 60,
              translateY: 100,
              unit: 'PT',
            },
          },
        },
      });

      const bulletText = slide.bullets.map((b) => `• ${b}`).join('\n');
      requests.push({
        insertText: {
          objectId: bodyBoxId,
          text: bulletText,
        },
      });
    }
  });

  if (requests.length > 0) {
    const batchRes = await fetch(
      `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(presentationId)}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ requests }),
      }
    );

    if (batchRes.status === 401) {
      setInMemoryAccessToken(null);
      throw new Error('Google Slides सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
    }

    if (!batchRes.ok) {
      const batchErr = await batchRes.text();
      console.warn('Batch update notice for slides:', batchErr);
    }
  }

  // Return fresh presentation data
  return getPresentation(presentationId, accessToken);
}

/**
 * Delete a presentation from Drive (Move to Trash)
 * User confirmation is mandatory before calling this!
 */
export async function deletePresentation(presentationId: string, accessToken: string): Promise<void> {
  const safeId = encodeURIComponent(presentationId.trim());
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${safeId}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Slides सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok && res.status !== 404) {
    const err = await res.text();
    throw new Error(`प्रेजेंटेशन हटाने में त्रुटि (${res.status}): ${err}`);
  }
}
