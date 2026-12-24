/**
 * Server-safe helper to extract and forward authentication headers from an incoming
 * NextRequest to the FastAPI backend.
 */
export function extractForwardAuthHeaders(
  headers: Pick<Headers, 'get'>,
  extra: Record<string, string> = {}
): Record<string, string> {
  const out: Record<string, string> = { ...extra };
  const authorization = headers.get('authorization');
  const userId = headers.get('x-user-id');
  const authMode = headers.get('x-auth-mode');

  if (authorization) out['authorization'] = authorization;
  if (userId) out['x-user-id'] = userId;
  if (authMode) out['x-auth-mode'] = authMode;

  return out;
}
