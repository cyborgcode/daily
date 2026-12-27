import { metadataCorsOptionsRequestHandler, protectedResourceHandler } from 'mcp-handler';
import { env } from '../../../../lib/env';

export const dynamic = 'force-dynamic';

// Served at the plain path and with /api/mcp after it. Both name the MCP URL.
export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = (await params).path?.join('/') ?? '';
  if (path !== '' && path !== 'api/mcp') return new Response('Not found', { status: 404 });
  return protectedResourceHandler({ authServerUrls: [env.appUrl], resourceUrl: env.mcpUrl })(req);
}
export const OPTIONS = metadataCorsOptionsRequestHandler();
