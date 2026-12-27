import { z } from 'zod';
import { collection, date, docId } from '../../../lib/schemas';
import { database, session } from '../../../lib/session';

const PAGE = 1000;
const Read = z.strictObject({ collection: collection.optional(), from: date.optional() });
const Key = z.strictObject({ collection, id: docId });
const Doc = Key.extend({ data: z.record(z.string(), z.unknown()) });

async function serve(req: Request, run: (db: ReturnType<typeof database>) => Promise<unknown>) {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store', 'X-App-Version': process.env.APP_VERSION! };
  try {
    const who = await session(req);
    if (!who) return Response.json({ error: 'Sign in first.' }, { status: 401, headers });
    if (who.renew) headers['Set-Cookie'] = who.renew;
    return Response.json(await run(database()), { headers });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: 'That is not a document.' }, { status: 400, headers });
    console.error('Documents failed:', e instanceof Error ? e.message : 'unknown');
    return Response.json({ error: 'The database did not answer.' }, { status: 502, headers });
  }
}
function check<T>({ data, error }: { data: T; error: { message: string } | null }) {
  if (error) throw new Error(error.message);
  return data;
}
const body = (req: Request) => req.json().catch(() => null);

// One collection, or without one the state of all of them
export const GET = (req: Request) =>
  serve(req, async db => {
    const want = Read.parse(Object.fromEntries(new URL(req.url).searchParams));
    if (!want.collection) return check(await db.rpc('docs_state'));
    const rows: { id: string; data: unknown }[] = [];
    for (;;) {
      let q = db.from('docs').select('id,data').eq('collection', want.collection);
      if (want.from) q = q.gte('data->>date', want.from);
      const page = check(await q.order('id').range(rows.length, rows.length + PAGE - 1)) ?? [];
      rows.push(...page);
      if (page.length < PAGE) return rows;
    }
  });

export const PUT = (req: Request) =>
  serve(req, async db => {
    check(await db.from('docs').upsert(Doc.parse(await body(req))));
    return {};
  });

export const DELETE = (req: Request) =>
  serve(req, async db => {
    check(await db.from('docs').delete().match(Key.parse(await body(req))));
    return {};
  });
