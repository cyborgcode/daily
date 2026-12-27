import { z } from 'zod';
import { begun, ended, REFUSED, tried } from '../../../lib/session';

const Body = z.strictObject({ password: z.string().min(1).max(500) });
const reply = (body: object, status = 200, cookie?: string) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...(cookie && { 'Set-Cookie': cookie }) } });

// Sign in. Only the owner gets the backup link.
export async function POST(req: Request) {
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return reply({ error: 'Type the password.' }, 400);
  try {
    const ok = await tried(req, body.data.password);
    if (ok !== 'yes') return reply({ error: REFUSED[ok][0] }, REFUSED[ok][1]);
    return reply({ backup: process.env.BACKUP_URL ?? '' }, 200, await begun());
  } catch (e) {
    console.error('Sign-in failed:', e instanceof Error ? e.message : 'unknown');
    return reply({ error: 'Daily can’t sign you in right now.' }, 500);
  }
}

export const DELETE = () => reply({}, 200, ended());
