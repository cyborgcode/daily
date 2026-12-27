import { withMcpAuth } from 'mcp-handler';
import { env } from '../../../lib/env';
import { handler } from '../../../lib/mcp';
import { access } from '../../../lib/oauth';

export const maxDuration = 60;
const bearer = (req: Request) => /^Bearer ([^\s]+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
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
      const who = await access.open(token);
      return who ? { token, clientId: String(who.client), scopes: [], expiresAt: who.exp } : undefined;
    },
    { required: true, resourceMetadataPath: METADATA, resourceUrl: env.appUrl },
  )(req);
}
export { serve as GET, serve as POST, serve as DELETE };
