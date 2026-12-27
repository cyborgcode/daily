import { owner } from '../../../lib/token';

// The sign-in screen asks this before it lets a new session in.
export async function POST(req: Request) {
  const who = await owner(req);
  return who instanceof Response ? who : Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
