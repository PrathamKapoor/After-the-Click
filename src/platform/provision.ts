import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from './db.ts';

export async function provisionPersonalWorkspace(db: WorkspaceDb, userId: string, displayName: string): Promise<string> {
  const now = new Date().toISOString();
  const existing = await db.selectFrom('workspaces')
    .innerJoin('workspace_members', 'workspace_members.workspace_id', 'workspaces.id')
    .where('workspace_members.user_id', '=', userId)
    .where('workspaces.kind', '=', 'personal')
    .select('workspaces.id')
    .executeTakeFirst();
  if (existing) return existing.id;
  const id = 'ws-' + randomUUID();
  await db.insertInto('workspaces')
    .values({ id, name: displayName || 'Personal workspace', kind: 'personal', owner_user_id: userId, created_at: now })
    .onConflict(oc => oc.doNothing())
    .execute();
  await db.insertInto('workspace_members')
    .values({ workspace_id: id, user_id: userId, role: 'owner', created_at: now })
    .onConflict(oc => oc.doNothing())
    .execute();
  await db.insertInto('audit_events')
    .values({ id: 'ae-' + randomUUID(), workspace_id: id, actor_user_id: userId, action: 'workspace.created', target: id, detail: 'Personal workspace provisioned at first sign-in', created_at: now })
    .execute();
  return id;
}
