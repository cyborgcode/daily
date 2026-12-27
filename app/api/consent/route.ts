import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { answer, asked, issue, short } from '../../../lib/oauth';
import { REFUSED, tried } from '../../../lib/session';

const query = z.string().max(4000);
const Body = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('look'), query }),
  z.strictObject({ action: z.literal('deny'), query }),
  z.strictObject({ action: z.literal('approve'), query, password: z.string().min(1).max(500) }),
]);
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

// The page that lets a client in. Being signed in is not enough: each time takes the password.
export async function POST(req: Request) {
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return reply({ error: 'Type the password.' }, 400);
  const want = body.data;
  try {
    const a = await asked(want.query);
    if ('error' in a) return reply(a, 400);
    if ('back' in a) return reply({ redirect: a.back });
    const { client, clientId, redirect, challenge, state } = a.ask;
    if (want.action === 'look') return reply({ client: client.name, host: new URL(redirect).host });
    if (want.action === 'deny') return reply({ redirect: answer(redirect, { error: 'access_denied' }, state) });
    const ok = await tried(req, want.password);
    if (ok !== 'yes') return reply({ error: REFUSED[ok][0] }, REFUSED[ok][1]);
    const code = await issue('code', { client: short(clientId), redirect, challenge, jti: randomUUID() }, 120);
    return reply({ redirect: answer(redirect, { code }, state) });
  } catch (e) {
    console.error('Consent failed:', e instanceof Error ? e.message : 'unknown');
    return reply({ error: 'That didn’t work. Try again.' }, 500);
  }
}
