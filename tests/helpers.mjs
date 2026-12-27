import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { chromium, devices } from 'playwright';

export const APP = 'http://localhost:3000';
export const local = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().match(/\{[^]*\}/)[0]);
export const settings = Object.fromEntries(readFileSync('.env.local', 'utf8').split('\n').filter(l => /^\w+=/.test(l)).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
// The owner and the key of the app's server, as the set-up in README does it. Forgets earlier tries of the password.
export function prepare() {
  const key = createHash('sha256').update(settings.DATA_KEY).digest('hex');
  execFileSync('docker', ['exec', 'supabase_db_daily', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', `update private.access set owner = '${settings.OWNER_USER_ID}', server_key = '${key}'; delete from private.tries`]);
}
export const admin = createClient(local.API_URL, local.SECRET_KEY, { auth: { persistSession: false } });
export const stranger = () => createClient(local.API_URL, local.PUBLISHABLE_KEY, { auth: { persistSession: false } });

const iso = d => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Tunis' }).format(d);
export const today = iso(new Date());
export const plus = n => iso(new Date(Date.now() + n * 864e5));

export const sample = () => [
  ['bricks', 'b1', { title: 'Read chapter 4', section: 'Studies', mins: 60, color: 'yellow', once: false, order: 1, by: 'me', perWeek: 3 }],
  ['bricks', 'b2', { title: 'Write the intro', section: 'Papers', mins: 90, color: 'red', once: true, order: 2, by: 'me', due: plus(2) }],
  ['bricks', 'b3', { title: 'Call the bank', section: 'Personal', mins: 15, color: 'green', once: true, order: 3, by: 'me' }],
  ['bricks', 'b4', { title: 'Gym', section: 'Personal', mins: 60, color: 'orange', once: false, order: 4, by: 'channel' }],
  ['placed', 'p1', { brick: 'b4', title: 'Gym', section: 'Personal', color: 'orange', date: today, start: 1080, mins: 60, planned: 60, done: false, at: '2026-01-01T00:00:00Z' }],
  ['placed', 'p2', { brick: 'b1', title: 'Read chapter 4', section: 'Studies', color: 'yellow', date: plus(1), start: 600, mins: 60, planned: 60, done: false, at: '2026-01-01T00:00:00Z' }],
  ['fixed', 'f1', { title: 'Lecture', date: today, start: 540, mins: 90 }],
  ['courses', 'c1', { title: 'Algebra', order: 1, section: 'Studies', next: 'Quiz next week' }],
  ['rows', 'r1', { course: 'c1', title: 'Sheet 3', mins: 90, left: 60, ex: { 1: 30, 2: 30, 3: 30 }, did: 'Ex 1', done: false, date: plus(-3), order: 1, by: 'channel', hist: { [plus(-1)]: 30 } }],
  ['rows', 'r2', { course: 'c1', title: 'Sheet 2', mins: 60, did: '', done: true, doneOn: plus(-4), date: plus(-9), order: 1, by: 'channel', hist: { [plus(-4)]: 60 } }],
  ['deadlines', 'd1', { date: plus(4), course: 'Algebra', what: 'Quiz 2', section: 'Studies', by: 'channel', done: false }],
  ['today', 'info', { calendar: today, finals: plus(40), copied: today }],
].map(([collection, id, data]) => ({ collection, id, data }));

export async function users() {
  const { data } = await admin.auth.admin.listUsers();
  return Object.fromEntries(data.users.map(u => [u.email.split('@')[0], u.id]));
}
// The tests write as the owner, through row level security.
export async function reset(sb, docs = sample()) {
  const { data: { user } } = await sb.auth.getUser();
  await sb.from('docs').delete().eq('user_id', user.id).throwOnError();
  if (docs.length) await sb.from('docs').insert(docs.map(d => ({ ...d, user_id: user.id }))).throwOnError();
}
export async function get(sb, collection, id) {
  const { data } = await sb.from('docs').select('data,version').match({ collection, id }).maybeSingle().throwOnError();
  return data;
}
export async function session(email) {
  const { data } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  const sb = stranger();
  const { error } = await sb.auth.verifyOtp({ email, token: data.properties.email_otp, type: 'email' });
  if (error) throw error;
  return sb;
}
export async function mailed(email, after) {
  for (let i = 0; i < 50; i++) {
    const { messages } = await (await fetch(local.MAILPIT_URL + '/api/v1/messages')).json();
    const m = messages.find(m => m.To[0].Address === email && new Date(m.Created) >= after);
    if (m) return m;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('no mail');
}
export async function enter(page, password = settings.DAILY_PASSWORD) {
  await page.waitForURL('**/signin');
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
// On the page that lets a client in: the code from the email
export async function signIn(page, email = 'owner@example.com') {
  await page.waitForURL('**/oauth/consent**');
  await page.waitForTimeout(1100); // one mail a second for a user, and session() just used one
  const after = new Date(Date.now() - 1000);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await page.getByLabel('Code').waitFor();
  const mail = await mailed(email, after);
  await page.getByLabel('Code').fill(mail.Subject.match(/\d{6}/)[0]);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
export const launch = () => chromium.launch();
export async function phone(browser, colorScheme = 'light', more = {}) {
  const { defaultBrowserType, ...device } = devices['iPhone 15'];
  const ctx = await browser.newContext({ ...device, colorScheme, timezoneId: 'Africa/Tunis', ...more });
  ctx.setDefaultTimeout(8000);
  return ctx;
}

// A finger, through the browser's own touch input
export async function finger(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  return {
    async drag(from, to, hold = 300) {
      await send('touchStart', from.x, from.y);
      await page.waitForTimeout(hold);
      for (let i = 1; i <= 10; i++) { await send('touchMove', from.x + (to.x - from.x) * i / 10, from.y + (to.y - from.y) * i / 10); await page.waitForTimeout(16); }
      await page.waitForTimeout(80);
      await send('touchEnd');
      await page.waitForTimeout(400); // the page ignores clicks just after a drag
    },
  };
}
export const middle = async loc => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
export async function until(what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await what();
    if (v) return v;
    if (Date.now() > end) throw new Error('waited too long for ' + what);
    await new Promise(r => setTimeout(r, 100));
  }
}
