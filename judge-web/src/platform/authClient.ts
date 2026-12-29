import { createAuthClient } from 'better-auth/react';

export interface AtcSession {
  user: { id: string; name?: string; email?: string; image?: string | null };
  session: { id: string; expiresAt: string | Date };
}

export interface WorkspaceOverview {
  user: { id: string; name?: string; email?: string };
  workspaces: { id: string; name: string; kind: string; role: string }[];
}

export const authClient = createAuthClient({
  // Same-origin: the client derives the base URL from window.location, so the
  // same bundle serves localhost previews and deployed previews alike.
});

export async function fetchWorkspaceOverview(): Promise<WorkspaceOverview> {
  const response = await fetch('/api/workspace/overview', { cache: 'no-store' });
  if (!response.ok) throw new Error(response.status === 401 ? 'Signed out' : 'Workspace unavailable');
  return await response.json() as WorkspaceOverview;
}

export async function signInWithGoogle(): Promise<{ error?: string }> {
  try {
    const result = await authClient.signIn.social({ provider: 'google', callbackURL: '/' });
    if (result?.error) return { error: 'Sign-in is not available on this deployment yet.' };
    return {};
  } catch {
    return { error: 'Sign-in is not available on this deployment yet.' };
  }
}
