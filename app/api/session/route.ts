import { owner } from '../../../lib/token';

// The sign-in screen asks this before it lets a new session in. Only the owner gets the backup link.
export async function POST(req: Request) {
  const who = await owner(req);
  return who instanceof Response ? who : Response.json({ backup: process.env.BACKUP_URL ?? '' }, { headers: { 'Cache-Control': 'no-store' } });
}
