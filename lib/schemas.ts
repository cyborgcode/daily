import { z } from 'zod';

export const COLLECTIONS = ['bricks', 'placed', 'fixed', 'courses', 'rows', 'deadlines', 'today'] as const;
export const collection = z.enum(COLLECTIONS);
export const docId = z.string().min(1).max(200).regex(/^[^/]+$/, 'no slash in an id');
export const date = z.iso.date().describe('YYYY-MM-DD in Africa/Tunis');
export const SECTIONS = ['Studies', 'Papers', 'Personal'] as const;
export const COLORS = ['red', 'yellow', 'orange', 'green', 'white'] as const;
export const section = z.enum(SECTIONS);
export const color = z.enum(COLORS);
export const title = z.string().trim().min(1).max(60);
export const brickMins = z.int().min(15).max(480);

const minutes = z.number().min(0).max(10000);
const text = z.string().max(2000);
const by = z.enum(['me', 'channel', 'list']);
const byDay = z.record(z.iso.date(), z.number());

// The fields of each collection. Names that aren't here are refused, so a typo can't get lost.
const fields = {
  bricks: { title, section, mins: brickMins, color, once: z.boolean(), order: z.number(), by, due: date, row: docId, perWeek: z.int().min(1).max(50), done: z.boolean(), doneOn: date, createdAt: text },
  placed: {},
  fixed: { title, date, start: z.number().min(0).max(1440), mins: z.number().min(1).max(1440) },
  courses: { title, order: z.number(), section: z.enum([...SECTIONS, 'other']), next: text },
  rows: { course: docId, title, mins: minutes, left: minutes, ex: z.record(z.string(), minutes), did: text, done: z.boolean(), doneOn: date, hist: byDay, date, order: z.number(), slides: z.boolean(), low: z.boolean(), note: text, url: z.string().regex(/^https:\/\/(drive|docs)\.google\.com\//), by },
  deadlines: { date, end: date, about: z.boolean(), course: text, what: text, section, by, done: z.boolean(), doneOn: date, gone: z.boolean(), mine: z.boolean(), yours: z.boolean() },
  today: null, // info and backup hold free data
} as const;
const required: Partial<Record<Collection, string[]>> = {
  bricks: ['title', 'section', 'mins', 'color', 'once', 'order', 'by'],
  fixed: ['title', 'date', 'start', 'mins'],
  courses: ['title', 'order', 'section'],
  rows: ['course', 'title', 'mins', 'did', 'done', 'date', 'order', 'by'],
  deadlines: ['date', 'course', 'what', 'section', 'by', 'done'],
};
export type Collection = z.infer<typeof collection>;

const gone = z.strictObject({ __delete__: z.literal(true) });
const loose = z.record(z.string(), z.unknown());

function schemas(c: Collection) {
  const f = fields[c] as Record<string, z.ZodType> | null;
  if (!f || c === 'placed') return { set: loose, merge: loose }; // placed is refused by the database
  const set: Record<string, z.ZodType> = {};
  const merge: Record<string, z.ZodType> = {};
  for (const [k, s] of Object.entries(f)) {
    set[k] = required[c]?.includes(k) ? s : s.optional();
    merge[k] = z.union([k === 'hist' || k === 'ex' ? z.record(z.string(), z.union([z.number(), gone])) : s, gone]).optional();
  }
  return { set: z.strictObject(set), merge: z.strictObject(merge) };
}
const byCollection = Object.fromEntries(COLLECTIONS.map(c => [c, schemas(c)])) as Record<Collection, ReturnType<typeof schemas>>;

// null when the data fits, or what is wrong with it
export function problem(op: 'set' | 'merge', c: Collection, data: unknown) {
  const r = byCollection[c][op].safeParse(data);
  return r.success ? null : r.error.issues.map(i => `${i.path.join('.') || 'data'}: ${i.message}`).join('; ');
}
