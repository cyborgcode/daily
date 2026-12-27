import { z } from 'zod';
import { env } from '../../../lib/env';
import { owner } from '../../../lib/token';

const Body = z.strictObject({ id: z.string().regex(/^[\w-]{1,200}$/), action: z.enum(['look', 'approve', 'deny']) });
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// Anyone can register a client, so an approval also needs a callback that is known.
function known(uri: string) {
  if (uri === 'https://claude.ai/api/mcp/auth_callback') return true;
  try {
    const u = new URL(uri);
    return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) && u.pathname === '/callback' && !u.search && !u.username;
  } catch {
    return false;
  }
}

async function auth(token: string, path: string, action?: string) {
  const res = await fetch(`${env.issuer}/oauth/authorizations/${path}`, {
    method: action ? 'POST' : 'GET',
    headers: { apikey: env.supabaseKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: action ? JSON.stringify({ action }) : undefined,
    cache: 'no-store',
  });
  return { ok: res.ok, data: await res.json().catch(() => ({})) };
}

export async function POST(req: Request) {
  const token = await owner(req);
  if (token instanceof Response) return token;
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return reply({ error: 'This link is not complete. Start again from the app that sent you here.' }, 400);
  const { id, action } = body.data;

  const look = await auth(token, id);
  if (!look.ok) return reply({ error: 'This request is too old. Start again from the app that sent you here.' }, 410);
  if (look.data.redirect_url) return reply({ redirect: look.data.redirect_url }); // allowed before
  const uri = String(look.data.redirect_uri ?? '');
  const ok = known(uri);
  if (action === 'look') return reply({ client: String(look.data.client?.name ?? 'Unnamed app'), host: URL.canParse(uri) ? new URL(uri).host : uri, known: ok });
  if (action === 'approve' && !ok) return reply({ error: 'This app sends you to an address that Daily doesn’t know.' }, 403);
  const done = await auth(token, `${id}/consent`, action);
  return done.ok && done.data.redirect_url ? reply({ redirect: done.data.redirect_url }) : reply({ error: 'That didn’t work. Start again from the app that sent you here.' }, 502);
}
