import { getFirebaseIdToken } from '@/lib/firebase/auth';
import { DEMO_USER_ID_KEY, LOCAL_AUTH_KEY } from '@/lib/demo-session';

function resolveClientUserId(explicitUserId?: string): string | undefined {
  if (explicitUserId) return explicitUserId;
  if (typeof window === 'undefined') return undefined;
  try {
    const demoId = window.localStorage.getItem(DEMO_USER_ID_KEY);
    if (demoId) return demoId;
    const rawAuth = window.localStorage.getItem(LOCAL_AUTH_KEY);
    if (rawAuth) {
      const parsed = JSON.parse(rawAuth);
      if (parsed?.id) return String(parsed.id);
    }
  } catch {
    // Ignore localStorage read/parse errors
  }
  return undefined;
}

/**
 * Client-side helper to attach Authorization, X-User-Id, and X-Auth-Mode headers
 * when calling Next.js /api/* routes from React components or browser utilities.
 */
export async function getClientAuthHeaders(
  explicitUserId?: string,
  extra: Record<string, string> = {}
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...extra };

  try {
    const token = await getFirebaseIdToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  } catch {
    // Gracefully continue without token in demo / offline mode
  }

  const userId = resolveClientUserId(explicitUserId);
  if (userId) {
    headers['X-User-Id'] = userId;
    headers['X-Auth-Mode'] = userId.startsWith('demo') ? 'demo' : 'authenticated';
  }

  return headers;
}
