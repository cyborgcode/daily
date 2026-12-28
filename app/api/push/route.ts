import { z } from 'zod';
import { env } from '../../../lib/env';
import { drop, publicKey, save, send } from '../../../lib/push';
import { session } from '../../../lib/session';

const local = () => env.appUrl.startsWith('http://localhost');
const endpoint = z.url().max(1000).refine(u => u.startsWith('https://') || local());
const key = z.string().regex(/^[\w-]{16,200}$/);
const Save = z.strictObject({ endpoint, p256dh: key, auth: key, first: z.boolean() });
const Drop = z.strictObject({ endpoint });

async function serve(req: Request, act: () => Promise<object>) {
  const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  try {
    if (!(await session(req))) return reply({ error: 'Sign in first.' }, 401);
    return reply(await act());
  } catch (e) {
    if (e instanceof z.ZodError) return reply({ error: 'That is not a phone.' }, 400);
    console.error('Reminders failed:', e instanceof Error ? e.message : 'unknown');
    return reply({ error: 'That didn’t work.' }, 502);
  }
}
const body = (req: Request) => req.json().catch(() => null);

export const GET = (req: Request) => serve(req, async () => ({ key: publicKey() }));
export const POST = (req: Request) =>
  serve(req, async () => {
    const { first, ...to } = Save.parse(await body(req));
    await save(to);
    return { sent: first && (await send(to, { title: 'Notifications are on', body: 'Before each block, and the evening before a deadline.', tag: 'on' })) };
  });
export const DELETE = (req: Request) =>
  serve(req, async () => {
    await drop(Drop.parse(await body(req)).endpoint);
    return {};
  });
