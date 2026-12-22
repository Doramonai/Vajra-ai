/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Multi-Tenant Workspace & Team RBAC Engine with Group Sharing
 * Provides fine-grained Role-Based Access Control (Owner, Admin, Member, Viewer)
 * for models, tools, group chats, and audit observability.
 */

import crypto from 'node:crypto';

export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'viewer';

export type WorkspacePermission =
  | 'chat:create'
  | 'chat:delete'
  | 'models:use_premium'
  | 'tools:execute_sensitive'
  | 'workspace:invite'
  | 'workspace:manage_roles'
  | 'audit:view';

export interface WorkspaceMember {
  uid: string;
  email: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  ownerUid: string;
  members: WorkspaceMember[];
  allowedModels: string[] | 'all';
  groupChatEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

const ROLE_PERMISSIONS: Record<WorkspaceRole, Set<WorkspacePermission>> = {
  owner: new Set([
    'chat:create',
    'chat:delete',
    'models:use_premium',
    'tools:execute_sensitive',
    'workspace:invite',
    'workspace:manage_roles',
    'audit:view',
  ]),
  admin: new Set([
    'chat:create',
    'chat:delete',
    'models:use_premium',
    'tools:execute_sensitive',
    'workspace:invite',
    'audit:view',
  ]),
  member: new Set([
    'chat:create',
    'models:use_premium',
  ]),
  viewer: new Set([]),
};

export const MAX_WORKSPACES = 1000;

export interface WorkspacePersistenceInfo {
  backend: 'memory';
  durable: false;
  distributed: false;
  count: number;
  maxEntries: number;
}

export class WorkspaceRbacManager {
  private static instance: WorkspaceRbacManager;
  private workspaces: Map<string, Workspace> = new Map();
  private readonly maxEntries: number;

  constructor(maxEntries: number = MAX_WORKSPACES) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  public static getInstance(): WorkspaceRbacManager {
    if (!WorkspaceRbacManager.instance) {
      WorkspaceRbacManager.instance = new WorkspaceRbacManager();
    }
    return WorkspaceRbacManager.instance;
  }

  public getPersistenceInfo(): WorkspacePersistenceInfo {
    return {
      backend: 'memory',
      durable: false,
      distributed: false,
      count: this.workspaces.size,
      maxEntries: this.maxEntries,
    };
  }

  public exportSnapshot(): Workspace[] {
    return Array.from(this.workspaces.values()).map((ws) => ({
      ...ws,
      members: ws.members.map((m) => ({ ...m })),
      allowedModels: Array.isArray(ws.allowedModels) ? [...ws.allowedModels] : ws.allowedModels,
    }));
  }

  public importSnapshot(snapshot: Workspace[]): number {
    if (!Array.isArray(snapshot)) {
      throw new Error('Invalid workspace snapshot: expected array.');
    }
    if (snapshot.length > this.maxEntries) {
      throw new Error(`Workspace snapshot exceeds maximum capacity (${this.maxEntries}).`);
    }
    const next = new Map<string, Workspace>();
    for (const ws of snapshot) {
      if (!ws || typeof ws.id !== 'string' || !ws.id.trim() || typeof ws.ownerUid !== 'string' || !ws.ownerUid.trim()) {
        throw new Error('Invalid workspace entry in snapshot.');
      }
      next.set(ws.id, {
        ...ws,
        members: Array.isArray(ws.members) ? ws.members.map((m) => ({ ...m })) : [],
        allowedModels: Array.isArray(ws.allowedModels) ? [...ws.allowedModels] : 'all',
      });
    }
    this.workspaces = next;
    return this.workspaces.size;
  }

  public hasWorkspace(workspaceId: string): boolean {
    return this.workspaces.has(workspaceId);
  }

  public createWorkspace(name: string, ownerUid: string, ownerEmail: string): Workspace {
    if (!name.trim()) throw new Error('Workspace name cannot be empty.');
    if (!ownerUid.trim()) throw new Error('Valid owner UID is required.');
    if (this.workspaces.size >= this.maxEntries) {
      throw new Error(`Workspace limit reached (${this.maxEntries}).`);
    }
    const cleanEmail = String(ownerEmail || '').trim();

    const id = 'ws-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    const now = new Date().toISOString();

    const workspace: Workspace = {
      id,
      name: name.trim(),
      ownerUid,
      members: [
        {
          uid: ownerUid,
          email: cleanEmail,
          role: 'owner',
          joinedAt: now,
        },
      ],
      allowedModels: 'all',
      groupChatEnabled: true,
      createdAt: now,
      updatedAt: now,
    };

    this.workspaces.set(id, workspace);
    return workspace;
  }

  public getWorkspace(workspaceId: string, actorUid: string): Workspace {
    const ws = this.workspaces.get(workspaceId);
    if (!ws) throw new Error(`Workspace "${workspaceId}" not found.`);

    const isMember = ws.members.some((m) => m.uid === actorUid);
    if (!isMember) throw new Error('Unauthorized: You are not a member of this workspace.');

    return ws;
  }

  public listUserWorkspaces(uid: string): Workspace[] {
    return Array.from(this.workspaces.values()).filter((ws) =>
      ws.members.some((m) => m.uid === uid)
    );
  }

  public addMember(
    workspaceId: string,
    actorUid: string,
    targetUid: string,
    targetEmail: string,
    role: WorkspaceRole
  ): Workspace {
    const ws = this.getWorkspace(workspaceId, actorUid);
    this.assertPermission(workspaceId, actorUid, 'workspace:invite');

    if (ws.members.some((m) => m.uid === targetUid)) {
      throw new Error(`User "${targetUid}" is already a member of this workspace.`);
    }

    if (role === 'owner') {
      throw new Error('Cannot add a secondary owner directly. Transfer ownership instead.');
    }

    ws.members.push({
      uid: targetUid,
      email: targetEmail,
      role,
      joinedAt: new Date().toISOString(),
    });

    ws.updatedAt = new Date().toISOString();
    return ws;
  }

  public updateMemberRole(
    workspaceId: string,
    actorUid: string,
    targetUid: string,
    newRole: WorkspaceRole
  ): Workspace {
    const ws = this.getWorkspace(workspaceId, actorUid);
    this.assertPermission(workspaceId, actorUid, 'workspace:manage_roles');

    if (targetUid === ws.ownerUid) {
      throw new Error('Cannot change the role of the workspace owner.');
    }

    const member = ws.members.find((m) => m.uid === targetUid);
    if (!member) throw new Error(`Member "${targetUid}" not found in workspace.`);

    member.role = newRole;
    ws.updatedAt = new Date().toISOString();
    return ws;
  }

  public removeMember(workspaceId: string, actorUid: string, targetUid: string): Workspace {
    const ws = this.getWorkspace(workspaceId, actorUid);
    if (targetUid === ws.ownerUid) {
      throw new Error('Cannot remove the workspace owner.');
    }

    // A user can remove themselves, or an admin/owner can remove them
    if (actorUid !== targetUid) {
      this.assertPermission(workspaceId, actorUid, 'workspace:manage_roles');
    }

    ws.members = ws.members.filter((m) => m.uid !== targetUid);
    ws.updatedAt = new Date().toISOString();
    return ws;
  }

  public hasPermission(workspaceId: string, uid: string, permission: WorkspacePermission): boolean {
    const ws = this.workspaces.get(workspaceId);
    if (!ws) return false;

    const member = ws.members.find((m) => m.uid === uid);
    if (!member) return false;

    return ROLE_PERMISSIONS[member.role]?.has(permission) ?? false;
  }

  public assertPermission(workspaceId: string, uid: string, permission: WorkspacePermission): void {
    if (!this.hasPermission(workspaceId, uid, permission)) {
      throw new Error(`Forbidden: User does not possess the "${permission}" permission in this workspace.`);
    }
  }
}

export const workspaceRbacManager = WorkspaceRbacManager.getInstance();
