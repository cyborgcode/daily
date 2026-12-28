// Reminders, with a push service of its own. Needs the same as the other tests.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createECDH, createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import ece from 'http_ece';
import { APP, enter, launch, phone, plus, prepare, reset, settings, sql, today, until, withKey } from './helpers.mjs';

const tick = createHmac('sha256', settings.DATA_KEY).update('tick').digest('hex');
const ring = (key = tick) => fetch(APP + '/api/push/tick', { method: 'POST', headers: { 'X-Daily-Tick': key } });
const ecdh = createECDH('prime256v1'), auth = randomBytes(16);
const keys = { p256dh: ecdh.generateKeys('base64url'), auth: auth.toString('base64url') };
let browser, sb, service, endpoint, status = 201, got = [];

before(async () => {
  prepare();
  sql('delete from private.push_to; delete from private.push_sent');
  browser = await launch();
  sb = withKey(settings.DATA_KEY);
  service = createServer(async (q, r) => {
    const parts = [];
    for await (const p of q) parts.push(p);
    if (status === 201) got.push({ ...JSON.parse(ece.decrypt(Buffer.concat(parts), { version: 'aes128gcm', privateKey: ecdh, authSecret: auth })), signed: q.headers.authorization });
    r.writeHead(status).end();
  });
  await new Promise(ok => service.listen(0, ok));
  endpoint = `http://localhost:${service.address().port}/phone`;
});
after(async () => {
  sql('update private.access set tick_url = null, tick_key = null; delete from private.push_to; delete from private.push_sent');
  service?.close();
  await browser?.close();
});

const block = (start, more = {}) => ({ collection: 'placed', id: 'x1', data: { brick: 'b1', title: 'Essay', section: 'Studies', color: 'red', date: today, start, mins: 60, planned: 60, done: false, at: '2026-01-01T00:00:00Z', ...more } });
const due = (day, time) => JSON.parse(sql(`select coalesce(jsonb_agg(key order by key), '[]') from private.push_due(('${day} ${time}')::timestamp at time zone 'Africa/Tunis')`));

test('what is due, and when', async () => {
  const deadline = (id, data) => ({ collection: 'deadlines', id, data: { date: plus(1), course: 'Algebra', what: 'Quiz', section: 'Studies', by: 'channel', done: false, ...data } });
  await reset(sb, [block(600), deadline('d1', {}), deadline('d2', { done: true }), deadline('d3', { date: plus(2) }), deadline('d4', { gone: true })]);
  assert.deepEqual(due(today, '09:54:59'), []);
  assert.deepEqual(due(today, '09:55:00'), [`block:x1:${today}:600`]);
  assert.deepEqual(due(today, '09:59:59'), [`block:x1:${today}:600`]);
  assert.deepEqual(due(today, '10:00:00'), []);
  assert.deepEqual(due(plus(1), '09:56:00'), []);
  assert.deepEqual(due(today, '19:59:59'), []);
  assert.deepEqual(due(today, '20:00:00'), [`due:${plus(1)}`]);
  assert.deepEqual(due(today, '21:00:00'), []);
  assert.equal(JSON.parse(sql(`select items from private.push_due('${today} 20:00'::timestamp at time zone 'Africa/Tunis')`)).length, 1);
  await reset(sb, [block(600, { done: true })]);
  assert.deepEqual(due(today, '09:56:00'), []);
});

test('the switch, a reminder that comes once, and off again', async t => {
  await reset(sb);
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  await ctx.grantPermissions(['notifications'], { origin: APP });
  await ctx.addInitScript(({ endpoint, keys }) => { // the browser's own push service isn't reachable from here
    const sub = { endpoint, toJSON: () => ({ endpoint, keys }), unsubscribe: async () => { localStorage.removeItem('sub'); return true; } };
    PushManager.prototype.getSubscription = async () => (localStorage.getItem('sub') ? sub : null);
    PushManager.prototype.subscribe = async o => { localStorage.setItem('sub', o.applicationServerKey); return sub; };
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = async () => 'granted';
  }, { endpoint, keys });
  const page = await ctx.newPage();
  await page.goto(APP);
  await enter(page, undefined, null);
  await page.getByRole('button', { name: 'Turn on notifications' }).tap();
  await page.getByRole('button', { name: 'Turn off notifications' }).waitFor();
  assert.equal(got[0].title, 'Notifications are on');
  assert.match(got[0].signed, /^vapid t=/);
  assert.equal(Buffer.from(await page.evaluate(() => localStorage.getItem('sub')), 'base64url').length, 65);
  await page.screenshot({ path: 'test-results/notifications.png' });

  // the database's own job calls the app
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Tunis', hour: '2-digit', minute: '2-digit' }).format(new Date()).split(':').map(Number);
  const start = h * 60 + m + 4;
  const host = execFileSync('docker', ['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}', 'supabase_db_daily']).toString().trim();
  got = [];
  await reset(sb, [block(start)]);
  sql(`update private.access set tick_url = 'http://${host}:3000/api/push/tick', tick_key = '${tick}'`);
  sql('select private.tick()');
  await until(() => got.length);
  assert.match(got[0].title, /^Essay at /);
  assert.match(got[0].body, /^Until /);
  await ring();
  assert.equal(got.length, 1, 'only once');

  // moved: due again. Not taken by the push service: tried again
  sql('update private.access set tick_url = null');
  await reset(sb, [block(start - 1)]);
  status = 500;
  assert.deepEqual(await (await ring()).json(), { sent: 0 });
  status = 201;
  assert.deepEqual(await (await ring()).json(), { sent: 1 });

  // after another password nothing is sent until the phone signs in again
  sql("update private.push_to set pass = 'other'");
  await reset(sb, [block(start)]);
  sql('delete from private.push_sent');
  assert.deepEqual(await (await ring()).json(), { sent: 0 });
  assert.equal(sql('select count(*) from private.push_to'), '0');
  await page.reload();
  await until(() => sql('select count(*) from private.push_to') === '1');

  await page.getByRole('button', { name: 'Turn off notifications' }).tap();
  await page.getByRole('button', { name: 'Turn on notifications' }).waitFor();
  assert.equal(sql('select count(*) from private.push_to'), '0');

  // turned off on the phone: the push service says so, and it is forgotten
  await page.getByRole('button', { name: 'Turn on notifications' }).tap();
  await page.getByRole('button', { name: 'Turn off notifications' }).waitFor();
  status = 410;
  await ring();
  status = 201;
  assert.equal(sql('select count(*) from private.push_to'), '0');
});

test('the service worker shows what arrives', async t => {
  await reset(sb);
  const full = await launch({ channel: 'chromium' }); // the small one refuses notifications
  t.after(() => full.close());
  const ctx = await phone(full);
  await ctx.grantPermissions(['notifications'], { origin: APP });
  const page = await ctx.newPage();
  await page.goto(APP);
  await enter(page);
  await page.locator('#b-b1').waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  const cdp = await ctx.newCDPSession(page), found = new Promise(ok => cdp.on('ServiceWorker.workerRegistrationUpdated', e => e.registrations[0] && ok(e.registrations[0].registrationId)));
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: APP, registrationId: await found, data: JSON.stringify({ title: 'Essay at 10 AM', body: 'Until 11 AM', tag: 'a' }) });
  const shown = await until(() => page.evaluate(async () => { const [n] = await (await navigator.serviceWorker.ready).getNotifications(); return n && [n.title, n.body]; }));
  assert.deepEqual(shown, ['Essay at 10 AM', 'Until 11 AM']);
});

test('nobody else turns them on or sends them', async () => {
  assert.equal((await ring('')).status, 401);
  assert.equal((await ring('00'.repeat(32))).status, 401);
  for (const method of ['GET', 'POST', 'DELETE']) assert.equal((await fetch(APP + '/api/push', { method })).status, 401, method);
  for (const key of [undefined, 'wrong', createHmac('sha256', settings.DATA_KEY).update('client').digest('hex')])
    for (const [name, args] of [['push_claim', { pass: 'x' }], ['push_save', { endpoint, ...keys, pass: 'x' }], ['push_drop', { endpoint }], ['push_undo', { keys: [] }]])
      assert.ok((await withKey(key).rpc(name, args)).error, name);
});
