import { createHash } from 'node:crypto';
import { env } from '../../../../lib/env';
import { access, CORS, HOUR, issue, open, short } from '../../../../lib/oauth';
import { database } from '../../../../lib/session';

const reply = (body: object, status = 200) => Response.json(body, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } });
const no = (error: string) => reply({ error }, 400);

async function tokens(client: string, id: string, refresh: string) {
  return reply({
    access_token: await access.issue(client, id),
    token_type: 'Bearer',
    expires_in: HOUR,
    refresh_token: await issue('refresh', { client, id, jti: refresh }, 180 * 24 * HOUR),
  });
}
async function next(name: string, args: object) {
  const { data, error } = await database().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as string | null;
}

export async function POST(req: Request) {
  const f = new URLSearchParams(await req.text());
  const get = (k: string) => f.get(k) ?? '';
  if (f.has('resource') && get('resource') !== env.mcpUrl) return no('invalid_target');
  const client = short(get('client_id'));
  try {
    if (get('grant_type') === 'authorization_code') {
      const code = await open('code', get('code'));
      const verifier = get('code_verifier');
      if (!code || code.client !== client || code.redirect !== get('redirect_uri')) return no('invalid_grant');
      if (!/^[\w.~-]{43,128}$/.test(verifier) || createHash('sha256').update(verifier).digest('base64url') !== code.challenge) return no('invalid_grant');
      const refresh = await next('connection_start', { code: code.jti });
      return refresh ? tokens(client, code.jti!, refresh) : no('invalid_grant');
    }
    if (get('grant_type') === 'refresh_token') {
      const old = await open('refresh', get('refresh_token'));
      if (!old || old.client !== client) return no('invalid_grant');
      const refresh = await next('connection_refresh', { connection: old.id, token: old.jti });
      return refresh ? tokens(client, String(old.id), refresh) : no('invalid_grant');
    }
    return no('unsupported_grant_type');
  } catch (e) {
    console.error('Token failed:', e instanceof Error ? e.message : 'unknown');
    return reply({ error: 'server_error' }, 500);
  }
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
