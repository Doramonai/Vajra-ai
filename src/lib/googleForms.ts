/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { setInMemoryAccessToken } from './googleDocs';

export interface FormQuestionDraft {
  id: string;
  title: string;
  description?: string;
  type: 'TEXT' | 'PARAGRAPH' | 'RADIO' | 'CHECKBOX' | 'DROP_DOWN' | 'SCALE';
  required?: boolean;
  options?: string[]; // for RADIO, CHECKBOX, DROP_DOWN
  scaleLow?: number;
  scaleHigh?: number;
  scaleLowLabel?: string;
  scaleHighLabel?: string;
}

export interface FormListItem {
  id: string;
  name: string;
  createdTime: string;
  modifiedTime: string;
  webViewLink: string;
  iconLink?: string;
}

export interface GoogleFormInfo {
  formId: string;
  info: {
    title: string;
    documentTitle?: string;
    description?: string;
  };
  responderUri?: string;
  revisionId?: string;
  items?: Array<{
    itemId: string;
    title: string;
    description?: string;
    questionItem?: {
      question: {
        questionId: string;
        required?: boolean;
        textQuestion?: { paragraph?: boolean };
        choiceQuestion?: {
          type: 'RADIO' | 'CHECKBOX' | 'DROP_DOWN';
          options: Array<{ value: string }>;
        };
        scaleQuestion?: {
          low: number;
          high: number;
          lowLabel?: string;
          highLabel?: string;
        };
      };
    };
  }>;
}

export interface FormResponseAnswer {
  questionId: string;
  textAnswers?: {
    answers: Array<{ value: string }>;
  };
}

export interface FormSubmission {
  responseId: string;
  createTime: string;
  lastSubmittedTime: string;
  respondentEmail?: string;
  answers?: Record<string, FormResponseAnswer>;
}

/**
 * List all Google Forms owned or accessible by user in Google Drive
 */
export async function listGoogleForms(accessToken: string): Promise<FormListItem[]> {
  const query = encodeURIComponent("mimeType='application/vnd.google-apps.form' and trashed=false");
  const fields = encodeURIComponent('files(id,name,createdTime,modifiedTime,webViewLink,iconLink)');
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&orderBy=modifiedTime desc&pageSize=50`;

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (response.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Forms सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Google Forms सूची प्राप्त करने में त्रुटि (${response.status}): ${errorText}`);
  }

  const data = await response.json();
  return data.files || [];
}

/**
 * Get full Google Form schema, questions, and responderUri
 */
export async function getGoogleForm(formId: string, accessToken: string): Promise<GoogleFormInfo> {
  const safeId = encodeURIComponent(formId.trim());
  const url = `https://forms.googleapis.com/v1/forms/${safeId}`;

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (response.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Forms सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`फॉर्म विवरण प्राप्त करने में विफल (${response.status}): ${errorText}`);
  }

  return response.json();
}

/**
 * Get form responses / submissions
 */
export async function getFormResponses(
  formId: string,
  accessToken: string
): Promise<{ responses: FormSubmission[] }> {
  const safeId = encodeURIComponent(formId.trim());
  const url = `https://forms.googleapis.com/v1/forms/${safeId}/responses`;

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (response.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Forms सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`फॉर्म प्रतिक्रियाएं लोड करने में विफल (${response.status}): ${errorText}`);
  }

  const data = await response.json();
  return { responses: data.responses || [] };
}

/**
 * Create a new Google Form and populate it with questions via batchUpdate
 */
export async function createGoogleForm(
  title: string,
  description: string,
  questions: FormQuestionDraft[],
  accessToken: string
): Promise<GoogleFormInfo> {
  // Step 1: Initialize Form
  const createRes = await fetch('https://forms.googleapis.com/v1/forms', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      info: {
        title: title.trim() || 'नया सर्वेक्षण फॉर्म',
      },
    }),
  });

  if (createRes.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Forms सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!createRes.ok) {
    const err = await createRes.text();
    throw new Error(`फॉर्म निर्माण विफल (${createRes.status}): ${err}`);
  }

  const createdForm: GoogleFormInfo = await createRes.json();
  const formId = createdForm.formId;

  // Step 2: BatchUpdate to set description and questions
  const requests: Array<Record<string, unknown>> = [];

  if (description.trim()) {
    requests.push({
      updateFormInfo: {
        info: {
          description: description.trim(),
        },
        updateMask: 'description',
      },
    });
  }

  questions.forEach((q, index) => {
    const questionObj: Record<string, unknown> = {
      required: Boolean(q.required),
    };

    if (q.type === 'TEXT') {
      questionObj.textQuestion = { paragraph: false };
    } else if (q.type === 'PARAGRAPH') {
      questionObj.textQuestion = { paragraph: true };
    } else if (q.type === 'RADIO' || q.type === 'CHECKBOX' || q.type === 'DROP_DOWN') {
      const opts = (q.options && q.options.length > 0 ? q.options : ['विकल्प 1', 'विकल्प 2']).map(
        (val) => ({ value: val.trim() })
      );
      questionObj.choiceQuestion = {
        type: q.type,
        options: opts,
        shuffle: false,
      };
    } else if (q.type === 'SCALE') {
      questionObj.scaleQuestion = {
        low: q.scaleLow || 1,
        high: q.scaleHigh || 5,
        lowLabel: q.scaleLowLabel || 'असंतोषजनक (Poor)',
        highLabel: q.scaleHighLabel || 'उत्कृष्ट (Excellent)',
      };
    }

    requests.push({
      createItem: {
        item: {
          title: q.title.trim() || `प्रश्न ${index + 1}`,
          description: q.description || '',
          questionItem: {
            question: questionObj,
          },
        },
        location: {
          index: index,
        },
      },
    });
  });

  if (requests.length > 0) {
    const batchRes = await fetch(`https://forms.googleapis.com/v1/forms/${encodeURIComponent(formId)}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    });

    if (batchRes.status === 401) {
      setInMemoryAccessToken(null);
      throw new Error('Google Forms सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
    }

    if (!batchRes.ok) {
      const batchErr = await batchRes.text();
      console.warn('Batch update notice for form:', batchErr);
    }
  }

  // Fetch updated form
  return getGoogleForm(formId, accessToken);
}

/**
 * Delete a Google Form by moving to Drive Trash
 * Mandatory confirmation modal required before calling this!
 */
export async function deleteGoogleForm(formId: string, accessToken: string): Promise<void> {
  const safeId = encodeURIComponent(formId.trim());
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${safeId}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Forms सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  if (!res.ok && res.status !== 404) {
    const err = await res.text();
    throw new Error(`फॉर्म हटाने में त्रुटि (${res.status}): ${err}`);
  }
}
