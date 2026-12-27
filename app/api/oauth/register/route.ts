import { z } from 'zod';
import { CORS, known, register } from '../../../../lib/oauth';

const Body = z.object({ client_name: z.string().trim().max(60).optional(), redirect_uris: z.array(z.string().max(200)).min(1).max(5) });
const reply = (body: object, status: number) => Response.json(body, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } });

export async function POST(req: Request) {
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return reply({ error: 'invalid_client_metadata' }, 400);
  const { client_name, redirect_uris } = body.data;
  if (!redirect_uris.every(known)) return reply({ error: 'invalid_redirect_uri', error_description: 'Daily does not know this address' }, 400);
  const name = client_name || 'Unnamed app';
  return reply(
    {
      client_id: await register({ name, uris: redirect_uris }),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    201,
  );
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
