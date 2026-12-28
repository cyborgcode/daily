import { createECDH, createHmac, timingSafeEqual } from 'node:crypto';
import { generateRequestDetails } from 'web-push';
import { env } from './env';
import { clock } from './rules.js';
import { database, keyFor } from './session';

// Reminders by Web Push. The keys come from DATA_KEY, so there is nothing more to set up. The one that
// phones subscribe with doesn't depend on the password: it has to stay the same.
const secret = (purpose: string) => createHmac('sha256', env.dataKey).update(purpose);
const vapid = () => {
  const pair = createECDH('prime256v1');
  pair.setPrivateKey(secret('push').digest());
  return { subject: env.appUrl.startsWith('https:') ? env.appUrl : 'https://localhost', publicKey: pair.getPublicKey('base64url'), privateKey: pair.getPrivateKey().toString('base64url').padStart(43, 'A') };
};
export const publicKey = () => vapid().publicKey;
const pass = () => keyFor('push').toString('hex');
export function ticks(key: string | null) {
  const want = secret('tick').digest(), got = Buffer.from(key ?? '', 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

async function run<T>(name: string, args: object) {
  const { data, error } = await database().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export type To = { endpoint: string; p256dh: string; auth: string };
export const save = (to: To) => run('push_save', { ...to, pass: pass() });
export const drop = (endpoint: string) => run('push_drop', { endpoint });

type Note = { title: string; body: string; tag: string };
export async function send(to: To, note: Note) {
  const { endpoint, method, headers, body } = generateRequestDetails({ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, JSON.stringify(note), { vapidDetails: vapid(), TTL: 600, urgency: 'high' });
  const res = await fetch(endpoint, { method, headers: headers as Record<string, string>, body: new Uint8Array(body!), signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (res?.status === 404 || res?.status === 410) await drop(to.endpoint); // turned off on the phone
  if (!res?.ok) console.error('A reminder was not taken:', res?.status ?? 'no answer', (await res?.text().catch(() => ''))?.slice(0, 200) ?? '');
  return !!res?.ok;
}

type Due = { key: string; kind: 'block' | 'due'; items: Record<string, any>[] };
function write({ key, kind, items }: Due): Note {
  if (kind === 'due') return { title: 'Due tomorrow', body: items.map(x => x.title ?? [x.course, x.what].filter(Boolean).join(' ')).join(', '), tag: key };
  const [p] = items, start = Number(p.start);
  return { title: `${p.title} at ${clock(start)}`, body: `Until ${clock(start + (Number(p.mins) || 30))}`, tag: key };
}
export async function remind() {
  const { to, due } = await run<{ to: To[]; due: Due[] }>('push_claim', { pass: pass() });
  const lost: string[] = [];
  for (const d of due) {
    const sent = await Promise.all(to.map(t => send(t, write(d))));
    if (!sent.includes(true)) lost.push(d.key);
  }
  if (lost.length) await run('push_undo', { keys: lost });
  return due.length - lost.length;
}
