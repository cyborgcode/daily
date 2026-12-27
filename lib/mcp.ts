import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createMcpHandler } from 'mcp-handler';
import { z } from 'zod';
import { env } from './env';
import * as r from './rules.js';
import { brickMins, collection, color, date, docId, problem, section, title, type Collection } from './schemas';

type Row = { collection: Collection; id: string; data: Record<string, any>; version: number; updated_at: string };
type Doc = Record<string, any> & { id: string };
const COLS = 'collection,id,data,version,updated_at';
const PAGE = 1000;

// The clock in Tunis, whatever the server's own time zone is.
export function tunis(now = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Tunis', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now).map(x => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, minute: +p.hour * 60 + +p.minute };
}

class Refused extends Error {}

// Always with the caller's own token, so row level security decides.
function open(token: string | undefined) {
  if (!token) throw new Refused('Not signed in');
  return createClient(env.supabaseUrl, env.supabaseKey, { accessToken: async () => token });
}
function check<T>({ data, error }: { data: T; error: { message: string; code?: string } | null }): NonNullable<T> {
  if (error) {
    if (error.code === 'P0001') throw new Refused(error.message); // our own rules, already in plain words
    if (error.code === '23505') throw new Refused('Nothing was changed: a document with that id was made at the same time, or appears twice.');
    if (error.code === '23514' || error.code === '23502') throw new Refused(`Nothing was changed: ${error.message}`);
    throw new Error(`${error.code ?? ''} ${error.message}`);
  }
  return data!;
}
async function read(sb: SupabaseClient, c: Collection, filter?: { on?: string; from?: string }) {
  const rows: Row[] = [];
  for (;;) {
    let q = sb.from('docs').select(COLS).eq('collection', c);
    if (filter?.on) q = q.eq('data->>date', filter.on);
    if (filter?.from) q = q.gte('data->>date', filter.from);
    const page = check(await q.order('id').range(rows.length, rows.length + PAGE - 1)) as Row[];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}
const show = ({ collection, ...d }: Row) => d;

async function answer(run: () => Promise<{ value: unknown; failed?: boolean }>) {
  try {
    const { value, failed } = await run();
    return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], isError: failed || undefined };
  } catch (e) {
    if (!(e instanceof Refused)) console.error('MCP tool failed:', e instanceof Error ? e.message : 'unknown');
    return { content: [{ type: 'text' as const, text: e instanceof Refused ? e.message : 'The database did not answer. Nothing is known to have changed: read before you try again.' }], isError: true };
  }
}

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const op = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('set'), collection, id: docId, data: z.record(z.string(), z.unknown()), if_version: z.int().positive().optional() }),
  z.strictObject({ op: z.literal('merge'), collection, id: docId, data: z.record(z.string(), z.unknown()), if_version: z.int().positive() }),
  z.strictObject({ op: z.literal('delete'), collection, id: docId, if_version: z.int().positive() }),
]);

export const handler = createMcpHandler(
  server => {
    server.registerTool('get_day', {
      title: 'Get a day',
      description: 'The placed blocks and the fixed calendar events of one day, in order of time. `start` is minutes after midnight, `mins` the length.',
      inputSchema: z.strictObject({ date }),
      annotations: readOnly,
    }, ({ date }, ctx) => answer(async () => {
      const sb = open(ctx.http?.authInfo?.token);
      const [placed, fixed] = await Promise.all([read(sb, 'placed', { on: date }), read(sb, 'fixed', { on: date })]);
      const sort = (rows: Row[]) => rows.sort((a, b) => r.num(a.data.start, r.A) - r.num(b.data.start, r.A)).map(show);
      return { value: { date, placed: sort(placed), fixed: sort(fixed) } };
    }));

    server.registerTool('get_today_list', {
      title: 'Get the Today list',
      description: 'What the "Today list" tab shows now: deadlines (soonest first), today\'s calendar, what is left today by section, and the courses with time left and their open files. Worked out with the same rules as the page, for today in Africa/Tunis. Each entry names its document (collection, id, version).',
      inputSchema: z.strictObject({}),
      annotations: readOnly,
    }, (_args, ctx) => answer(async () => {
      const sb = open(ctx.http?.authInfo?.token);
      const now = tunis();
      const names: Collection[] = ['bricks', 'courses', 'rows', 'deadlines', 'today'];
      const got = await Promise.all([...names.map(c => read(sb, c)), read(sb, 'placed', { from: now.date }), read(sb, 'fixed', { on: now.date })]);
      const all: Record<string, Record<string, any>> = Object.fromEntries([...names, 'placed', 'fixed'].map(c => [c, {}]));
      const versions = new Map<string, number>();
      for (const d of got.flat()) {
        all[d.collection][d.id] = d.data;
        versions.set(`${d.collection}/${d.id}`, d.version);
      }
      const page = r.rules({ all: (c: string) => all[c], today: () => now.date, minute: () => now.minute });
      const ref = (path: string) => {
        const [collection, id] = path.split('/');
        return { collection, id, version: versions.get(path) };
      };
      const dl = page.deadlines() as Doc[];
      const { ev, its, open: count, mins } = page.leftToday(dl);
      const courses = (page.courses() as Doc[]).map(c => {
        const files = (page.rowsOf(c.id) as Doc[]).filter(f => !f.done);
        return { c, files, left: r.sumLeft(files) };
      }).filter(x => x.left > 0);
      return { value: {
        date: now.date,
        time: r.clock(now.minute),
        free: page.freeText(),
        deadlines: dl.map(d => ({ ...ref(d.path), name: d.name, date: d.date, end: d.end, about: d.about, when: d.done ? undefined : page.when(d), placed: d.at || undefined, done: !!d.done })),
        events: (ev as Doc[]).map(e => ({ ...ref('fixed/' + e.id), title: e.title, time: r.span(e) })),
        left_today: {
          count, mins, time: r.hm(mins),
          sections: (r.sections(its, (x: any) => x.k) as [string, any[]][]).map(([section, xs]) => ({ section, items: xs.map(x => ({ ...ref(x.path), title: x.x.title, detail: x.line, done: !!x.done })) })),
        },
        courses: courses.map(({ c, files, left }) => ({
          ...ref('courses/' + c.id), title: c.title, section: c.section, next: c.next, left, time: r.hm(left),
          files: files.map(f => ({ ...ref('rows/' + f.id), title: f.title, left: r.leftOf(f), detail: r.rowLine(f) })),
        })),
      } };
    }));

    server.registerTool('list_docs', {
      title: 'List documents',
      description: 'Raw documents of one collection, in order of id, with their version. `where_date_from` keeps those whose `date` is that day or later. When there are more, `next_cursor` is set: pass it as `cursor`.',
      inputSchema: z.strictObject({ collection, where_date_from: date.optional(), cursor: docId.optional(), limit: z.int().min(1).max(PAGE).default(200) }),
      annotations: readOnly,
    }, ({ collection, where_date_from, cursor, limit }, ctx) => answer(async () => {
      let q = open(ctx.http?.authInfo?.token).from('docs').select(COLS).eq('collection', collection);
      if (where_date_from) q = q.gte('data->>date', where_date_from);
      if (cursor) q = q.gt('id', cursor);
      const rows = check(await q.order('id').limit(limit)) as Row[];
      return { value: { collection, docs: rows.map(show), next_cursor: rows.length === limit ? rows[rows.length - 1].id : null } };
    }));

    server.registerTool('get_doc', {
      title: 'Get one document',
      description: 'One raw document with its version. `doc` is null when it does not exist.',
      inputSchema: z.strictObject({ collection, id: docId }),
      annotations: readOnly,
    }, ({ collection, id }, ctx) => answer(async () => {
      const rows = check(await open(ctx.http?.authInfo?.token).from('docs').select(COLS).eq('collection', collection).eq('id', id)) as Row[];
      return { value: { collection, id, doc: rows[0] ? show(rows[0]) : null } };
    }));

    server.registerTool('write_docs', {
      title: 'Write documents',
      description: [
        'Up to 50 changes in one transaction: all of them happen or none. Read first: `if_version` (the `version` a read gave you) is required to change or delete a document that exists, and is left out to make a new one with `set`.',
        'On a conflict nothing changes and `conflicts` holds the current documents: look at them, then try again.',
        '`set` replaces the whole document. `merge` changes only the fields given, also inside objects such as `hist`; {"__delete__": true} as a value removes that field.',
        'Refused: any write to `placed` (the user places the blocks), and deleting or editing a brick with by "me", except its `done` and `doneOn`.',
        'Fields. bricks: title, section, mins (15 to 480), color, once, order, by ("channel" for yours, "list" for a course file), due?, row?, perWeek?, done?, doneOn?. A brick for a course file has the id "today-<row id>" and `row`.',
        'fixed: title, date, start, mins. courses: title, order, section, next?. rows: course, title, mins, left?, ex?, did, done, doneOn?, hist?, date, order, slides?, low?, note?, url?, by.',
        'deadlines: date, end?, about?, course, what, section, by, done, doneOn?, gone?, mine?. A deadline with `mine` or `gone` was changed by the user: leave it. today: only the ids info and backup.',
        'section is Studies, Papers or Personal; title has at most 60 characters; url starts with https://drive.google.com/ or https://docs.google.com/; dates are YYYY-MM-DD in Africa/Tunis.',
      ].join('\n'),
      inputSchema: z.strictObject({ ops: z.array(op).min(1).max(50) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    }, ({ ops }, ctx) => answer(async () => {
      const wrong = ops.flatMap((o, i) => {
        const p = o.op === 'delete' ? null : problem(o.op, o.collection, o.data);
        return p ? [`ops[${i}] ${o.collection}/${o.id}: ${p}`] : [];
      });
      if (wrong.length) throw new Refused('Nothing was changed. ' + wrong.join('\n'));
      const value = check(await open(ctx.http?.authInfo?.token).rpc('write_docs', { ops }));
      return { value, failed: !value.ok };
    }));

    server.registerTool('add_task', {
      title: 'Add a task',
      description: 'Puts a new block in the box, marked as made by you (by "channel"). The user places it in a day. With `once` it is also a task on the Today list, and with a `due` day it shows under Deadlines there.',
      inputSchema: z.strictObject({
        title, section, mins: brickMins.describe('length in minutes'), due: date.optional(),
        once: z.boolean().default(true).describe('true for a single task, false for a block that is used again and again'),
        color: color.default('green'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, ({ title, section, mins, due, once, color }, ctx) => answer(async () => {
      const id = 'b' + Date.now().toString(36) + crypto.randomUUID().slice(0, 4);
      const data = { title, section, mins, color, once, order: 50, by: 'channel', createdAt: new Date().toISOString(), ...(due && { due }) };
      const value = check(await open(ctx.http?.authInfo?.token).rpc('write_docs', { ops: [{ op: 'set', collection: 'bricks', id, data }] }));
      return { value: value.ok ? { ok: true, collection: 'bricks', id, version: value.results[0].version, data } : value, failed: !value.ok };
    }));

    server.registerTool('import_all', {
      title: 'Import everything once',
      description: 'Moves the data of the old page over. Works only while the database is empty, so send every document of every collection in this one call (it may include `placed`). All or nothing.',
      inputSchema: z.strictObject({ docs: z.array(z.strictObject({ collection, id: docId, data: z.record(z.string(), z.unknown()) })).min(1).max(10000) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, ({ docs }, ctx) => answer(async () => ({ value: check(await open(ctx.http?.authInfo?.token).rpc('import_all', { docs })) })));
  },
  {
    serverInfo: { name: 'Daily', version: '1.0.0' },
    instructions: 'Daily is the day planner of one person. Blocks ("bricks") wait in a box; the user drags them onto a day, which makes a "placed" document. You can read everything, add tasks and keep courses, files, deadlines and calendar events up to date, but you never place blocks yourself. Times are in Africa/Tunis. Read before you write and pass if_version.',
  },
);
