import { remind, ticks } from '../../../../lib/push';

// The database calls this when a reminder is due
export async function POST(req: Request) {
  if (!ticks(req.headers.get('x-daily-tick'))) return new Response(null, { status: 401 });
  try {
    return Response.json({ sent: await remind() });
  } catch (e) {
    console.error('Reminders failed:', e instanceof Error ? e.message : 'unknown');
    return new Response(null, { status: 502 });
  }
}
