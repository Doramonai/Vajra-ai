import {
  googleSignIn as workspaceGoogleSignIn,
  logout as workspaceLogout,
  getAccessToken,
  initAuth,
  subscribeToAuth,
  setInMemoryAccessToken,
} from './googleDocs';

export const GOOGLE_CLASSROOM_SCOPES = [
  'https://www.googleapis.com/auth/classroom.courses.readonly',
  'https://www.googleapis.com/auth/classroom.coursework.me.readonly',
  'https://www.googleapis.com/auth/classroom.announcements.readonly',
  'https://www.googleapis.com/auth/classroom.rosters.readonly',
];

export { getAccessToken, initAuth, subscribeToAuth };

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
  if (res.status === 401) {
    setInMemoryAccessToken(null);
    return new Error('Google Classroom सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }
  const errData = await res.json().catch(() => ({}));
  return new Error(errData.error?.message || `${fallbackMsg} (${res.status})`);
}

export async function listCourses(token: string): Promise<ClassroomCourse[]> {
  const url = `https://classroom.googleapis.com/v1/courses?courseStates=ACTIVE`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) throw await parseClassroomError(res, 'Courses लोड करने में त्रुटि');
  const data = await res.json();
  return data.courses || [];
}

export async function listCoursework(token: string, courseId: string): Promise<CourseWork[]> {
  const url = `https://classroom.googleapis.com/v1/courses/${courseId}/courseWork`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) throw await parseClassroomError(res, 'Coursework लोड करने में त्रुटि');
  const data = await res.json();
  return data.courseWork || [];
}

export async function listAnnouncements(token: string, courseId: string): Promise<Announcement[]> {
  const url = `https://classroom.googleapis.com/v1/courses/${courseId}/announcements`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) throw await parseClassroomError(res, 'Announcements लोड करने में त्रुटि');
  const data = await res.json();
  return data.announcements || [];
}
