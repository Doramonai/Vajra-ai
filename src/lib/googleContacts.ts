/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getAccessToken, setInMemoryAccessToken } from './googleDocs';

export interface GoogleContact {
  resourceName: string;
  etag?: string;
  name: string;
  email?: string;
  phoneNumber?: string;
  organization?: string;
  jobTitle?: string;
  photoUrl?: string;
  isFavorite?: boolean;
}

const LOCAL_CONTACTS_KEY = 'tatva_ai_local_contacts';

// Load stored contacts from localStorage
function getLocalContacts(): GoogleContact[] {
  try {
    const saved = localStorage.getItem(LOCAL_CONTACTS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // fallback
  }

  // Pre-seeded workspace demo contacts
  const defaultContacts: GoogleContact[] = [
    {
      resourceName: 'people/c101',
      name: 'सुजीत सिंह (Sujit Singh)',
      email: 'sg69sujitsingh11223344@gmail.com',
      phoneNumber: '+91 98765 43210',
      organization: 'Tattva AI Technologies',
      jobTitle: 'Lead Product Engineer',
      isFavorite: true,
    },
    {
      resourceName: 'people/c102',
      name: 'अंजलि शर्मा (Anjali Sharma)',
      email: 'anjali.sharma@tattva.ai',
      phoneNumber: '+91 91234 56789',
      organization: 'Google Workspace Team',
      jobTitle: 'Senior UX Architect',
      isFavorite: true,
    },
    {
      resourceName: 'people/c103',
      name: 'विक्रम मेहरा (Vikram Mehra)',
      email: 'vikram.mehra@devstudio.com',
      phoneNumber: '+91 99887 76655',
      organization: 'Cloud AI Labs',
      jobTitle: 'DevOps & Infrastructure Lead',
      isFavorite: false,
    },
  ];

  localStorage.setItem(LOCAL_CONTACTS_KEY, JSON.stringify(defaultContacts));
  return defaultContacts;
}

function saveLocalContacts(contacts: GoogleContact[]) {
  try {
    localStorage.setItem(LOCAL_CONTACTS_KEY, JSON.stringify(contacts));
  } catch {
    // ignore
  }
}

/**
 * Fetch connections from Google People API with local fallback
 */
export async function listGoogleContacts(): Promise<GoogleContact[]> {
  const token = await getAccessToken();
  const localList = getLocalContacts();

  if (!token) {
    return localList;
  }

  try {
    const url = 'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers,organizations,photos&pageSize=100';
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    if (res.status === 401) {
      setInMemoryAccessToken(null);
      return localList;
    }

    if (!res.ok) {
      console.warn('[People API] Non-200 response, using local contacts pool:', res.status);
      return localList;
    }

    const data = await res.json();
    if (!data.connections || !Array.isArray(data.connections)) {
      return localList;
    }

    const apiContacts: GoogleContact[] = data.connections.map((person: any) => {
      const name = person.names?.[0]?.displayName || 'अज्ञात संपर्क (Unknown)';
      const email = person.emailAddresses?.[0]?.value || '';
      const phoneNumber = person.phoneNumbers?.[0]?.value || '';
      const organization = person.organizations?.[0]?.name || '';
      const jobTitle = person.organizations?.[0]?.title || '';
      const photoUrl = person.photos?.[0]?.url || '';

      return {
        resourceName: person.resourceName || `people/${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
        etag: person.etag,
        name,
        email,
        phoneNumber,
        organization,
        jobTitle,
        photoUrl,
      };
    });

    // Merge API contacts with local ones
    const map = new Map<string, GoogleContact>();
    localList.forEach((c) => map.set(c.email || c.name, c));
    apiContacts.forEach((c) => map.set(c.email || c.name, c));

    const merged = Array.from(map.values());
    saveLocalContacts(merged);
    return merged;
  } catch (err) {
    console.warn('[People API] Fetch error, using local fallback:', err);
    return localList;
  }
}

/**
 * Create a new Google Contact via Google People API or local store
 */
export async function createGoogleContact(contact: Omit<GoogleContact, 'resourceName'>): Promise<GoogleContact> {
  const token = await getAccessToken();
  const newContact: GoogleContact = {
    resourceName: `people/c-${Date.now()}`,
    ...contact,
  };

  if (token) {
    try {
      const res = await fetch('https://people.googleapis.com/v1/people:createContact', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          names: [{ givenName: contact.name }],
          emailAddresses: contact.email ? [{ value: contact.email }] : [],
          phoneNumbers: contact.phoneNumber ? [{ value: contact.phoneNumber }] : [],
          organizations: contact.organization ? [{ name: contact.organization, title: contact.jobTitle }] : [],
        }),
      });

      if (res.status === 401) {
        setInMemoryAccessToken(null);
      } else if (res.ok) {
        const data = await res.json();
        newContact.resourceName = data.resourceName || newContact.resourceName;
      }
    } catch (err) {
      console.warn('[People API] Create contact network notice:', err);
    }
  }

  const localList = getLocalContacts();
  const updated = [newContact, ...localList];
  saveLocalContacts(updated);
  return newContact;
}

/**
 * Delete a contact from local store & API
 */
export async function deleteGoogleContact(resourceName: string): Promise<boolean> {
  const token = await getAccessToken();
  if (token && resourceName.startsWith('people/c')) {
    try {
      const delRes = await fetch(`https://people.googleapis.com/v1/${resourceName}:deleteContact`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (delRes.status === 401) {
        setInMemoryAccessToken(null);
      }
    } catch {
      // ignore
    }
  }

  const localList = getLocalContacts();
  const filtered = localList.filter((c) => c.resourceName !== resourceName);
  saveLocalContacts(filtered);
  return true;
}
