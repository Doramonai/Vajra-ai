/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getAccessToken, setInMemoryAccessToken } from './googleDocs';

export interface GoogleTaskList {
  id: string;
  title: string;
  updated: string;
  selfLink?: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  updated: string;
  selfLink?: string;
  position?: string;
  notes?: string;
  status: 'needsAction' | 'completed';
  due?: string;
  completed?: string;
  deleted?: boolean;
  hidden?: boolean;
}

const TASKS_BASE_URL = 'https://tasks.googleapis.com/tasks/v1';

async function fetchWithAuth(url: string, options: RequestInit = {}) {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('Google Tasks प्रमाणीकरण आवश्यक है। कृपया ऊपर दिए गए "Sign in with Google" बटन से लॉगिन करें।');
  }

  const headers = {
    ...options.headers,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const response = await fetch(url, { ...options, headers });
  if (response.status === 401) {
    setInMemoryAccessToken(null);
    throw new Error('Google Tasks सत्र समाप्त हो गया है। कृपया पुनः साइन इन करें।');
  }

  return response;
}

/**
 * List all task lists for the current authenticated user
 */
export async function getTaskLists(): Promise<GoogleTaskList[]> {
  const res = await fetchWithAuth(`${TASKS_BASE_URL}/users/@me/lists`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to fetch task lists (${res.status})`);
  }
  const data = await res.json();
  return data.items || [];
}

/**
 * Create a new task list
 */
export async function createTaskList(title: string): Promise<GoogleTaskList> {
  const res = await fetchWithAuth(`${TASKS_BASE_URL}/users/@me/lists`, {
    method: 'POST',
    body: JSON.stringify({ title: title.trim() }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to create task list (${res.status})`);
  }
  return res.json();
}

/**
 * Delete a task list
 */
export async function deleteTaskList(tasklistId: string): Promise<void> {
  const res = await fetchWithAuth(`${TASKS_BASE_URL}/users/@me/lists/${tasklistId}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to delete task list (${res.status})`);
  }
}

/**
 * List tasks in a given task list
 */
export async function getTasks(tasklistId: string = '@default'): Promise<GoogleTaskItem[]> {
  const res = await fetchWithAuth(
    `${TASKS_BASE_URL}/lists/${tasklistId}/tasks?showCompleted=true&showHidden=true`
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to fetch tasks (${res.status})`);
  }
  const data = await res.json();
  return data.items || [];
}

/**
 * Create a new task in a list
 */
export async function createTask(
  tasklistId: string,
  task: { title: string; notes?: string; due?: string }
): Promise<GoogleTaskItem> {
  const body: { title: string; notes?: string; due?: string } = {
    title: task.title.trim(),
  };
  if (task.notes?.trim()) body.notes = task.notes.trim();
  if (task.due) body.due = new Date(task.due).toISOString();

  const res = await fetchWithAuth(`${TASKS_BASE_URL}/lists/${tasklistId}/tasks`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to create task (${res.status})`);
  }
  return res.json();
}

/**
 * Toggle task completion or update details
 */
export async function updateTask(
  tasklistId: string,
  taskId: string,
  updates: Partial<{
    title: string;
    notes: string;
    status: 'needsAction' | 'completed';
    due: string;
  }>
): Promise<GoogleTaskItem> {
  const res = await fetchWithAuth(`${TASKS_BASE_URL}/lists/${tasklistId}/tasks/${taskId}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to update task (${res.status})`);
  }
  return res.json();
}

/**
 * Delete a task
 */
export async function deleteTask(tasklistId: string, taskId: string): Promise<void> {
  const res = await fetchWithAuth(`${TASKS_BASE_URL}/lists/${tasklistId}/tasks/${taskId}`, {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `Failed to delete task (${res.status})`);
  }
}
