import {
  googleSignIn as workspaceGoogleSignIn,
  logout as workspaceLogout,
  disconnectWorkspace,
  getAccessToken,
  getWorkspaceSessionInfo,
  initAuth,
  subscribeToAuth,
  setInMemoryAccessToken,
  GOOGLE_WORKSPACE_SCOPES,
} from './googleDocs';
import { getFirebaseAuthHeaders, toSafeIsoHeader } from './firebase';
import { apiUrl } from './apiBase';

export const GOOGLE_CLASSROOM_SCOPES = GOOGLE_WORKSPACE_SCOPES;

export { getAccessToken, getWorkspaceSessionInfo, initAuth, subscribeToAuth, disconnectWorkspace };

export const googleSignIn = workspaceGoogleSignIn;

export const logout = workspaceLogout;

export interface ClassroomCourse {
  id: string;
  name: string;
  section?: string;
  descriptionHeading?: string;
  alternateLink: string;
}

export interface CourseWork {
  id: string;
  title: string;
  description?: string;
  dueDate?: { year: number; month: number; day: number };
  alternateLink: string;
}

export interface Announcement {
  id: string;
  text: string;
  alternateLink: string;
}

async function parseClassroomError(res: Response, fallbackMsg: string): Promise<Error> {
  const errData = await res.json().catch(() => ({} as any));
  if (errData?.errorCategory === 'FIREBASE_AUTH_ERROR') {
    return new Error('Firebase सत्र सत्यापित नहीं है। कृपया पहले ऐप में साइन इन करें या पेज रीफ्रेश करें।');
  }
  if (res.status === 401 || errData?.requiresGoogleReauth) {
    setInMemoryAccessToken(null);
    return new Error('Google Classroom सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }
  const msg =
    typeof errData?.error === 'string'
      ? errData.error
      : errData?.error?.message || `${fallbackMsg} (${res.status})`;
  return new Error(msg);
}

async function fetchClassroomProxy(path: string, googleOAuthToken: string, fallbackMsg: string): Promise<any> {
  const safeOAuth = toSafeIsoHeader(googleOAuthToken);
  if (!safeOAuth) {
    setInMemoryAccessToken(null);
    throw new Error('Google Classroom OAuth टोकन उपलब्ध नहीं है। कृपया पुनः कनेक्ट करें।');
  }

  const doRequest = async (forceRefresh = false) => {
    const fbHeaders = await getFirebaseAuthHeaders({ forceRefresh }).catch(() => ({}));
    return fetch(apiUrl(path), {
      headers: {
        ...fbHeaders,
        'x-google-oauth-token': safeOAuth,
      },
    });
  };

  let res = await doRequest(false);
  if (res.status === 401) {
    const cloned = await res.clone().json().catch(() => ({} as any));
    if (cloned?.errorCategory === 'FIREBASE_AUTH_ERROR') {
      res = await doRequest(true);
    }
  }

  if (!res.ok) {
    throw await parseClassroomError(res, fallbackMsg);
  }
  return await res.json();
}

export async function listCourses(token: string): Promise<ClassroomCourse[]> {
  const data = await fetchClassroomProxy('/api/classroom/courses', token, 'Courses लोड करने में त्रुटि');
  return data.courses || [];
}

export async function listCoursework(token: string, courseId: string): Promise<CourseWork[]> {
  const data = await fetchClassroomProxy(
    `/api/classroom/courses/${encodeURIComponent(courseId)}/courseWork`,
    token,
    'Coursework लोड करने में त्रुटि'
  );
  return data.courseWork || [];
}

export async function listAnnouncements(token: string, courseId: string): Promise<Announcement[]> {
  const data = await fetchClassroomProxy(
    `/api/classroom/courses/${encodeURIComponent(courseId)}/announcements`,
    token,
    'Announcements लोड करने में त्रुटि'
  );
  return data.announcements || [];
}
