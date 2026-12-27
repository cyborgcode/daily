import { withMcpAuth } from 'mcp-handler';
import { env } from '../../../lib/env';
import { handler } from '../../../lib/mcp';
import { bearer, verify } from '../../../lib/token';

export const maxDuration = 60;
const METADATA = '/.well-known/oauth-protected-resource/api/mcp';

async function serve(req: Request) {
  // Only the header counts: a token in the URL is never read.
  if (!bearer(req)) {
    return Response.json(
      { error: 'unauthorized' },
      { status: 401, headers: { 'WWW-Authenticate': `Bearer resource_metadata="${env.appUrl}${METADATA}"`, 'Cache-Control': 'no-store' } },
    );
  }
  return withMcpAuth(
    handler,
    async (_req, token) => {
      if (!token) return undefined;
      const who = await verify(token, 'client').catch(() => null);
      return who ? { token, clientId: who.client!, scopes: [], expiresAt: who.expiresAt } : undefined;
    },
    { required: true, resourceMetadataPath: METADATA, resourceUrl: env.appUrl },
  )(req);
}
export { serve as GET, serve as POST, serve as DELETE };
