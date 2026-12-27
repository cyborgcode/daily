import { z } from 'zod';
import { begun, database, ended, right } from '../../../lib/session';

const Body = z.strictObject({ password: z.string().min(1).max(500) });
const reply = (body: object, status = 200, cookie?: string) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...(cookie && { 'Set-Cookie': cookie }) } });

// Sign in. Only the owner gets the backup link.
export async function POST(req: Request) {
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return reply({ error: 'Type the password.' }, 400);
  try {
    const { data: allowed, error } = await database().rpc('password_try', { from_address: req.headers.get('x-real-ip') ?? 'local' });
    if (error) throw new Error(error.message);
    if (!allowed) return reply({ error: 'Too many tries. Wait 15 minutes.' }, 429);
    if (!right(body.data.password)) return reply({ error: 'That password is wrong.' }, 403);
    return reply({ backup: process.env.BACKUP_URL ?? '' }, 200, await begun());
  } catch (e) {
    console.error('Sign-in failed:', e instanceof Error ? e.message : 'unknown');
    return reply({ error: 'Daily can’t sign you in right now.' }, 500);
  }
}

export const DELETE = () => reply({}, 200, ended());
