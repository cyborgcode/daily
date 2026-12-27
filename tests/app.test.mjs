// Needs the local stack, the app on port 3000 and the two test users, see README.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { admin, APP, finger, get, launch, middle, phone, plus, reset, sample, session, signIn, stranger, today, until, users } from './helpers.mjs';

let browser, sb;
before(async () => { browser = await launch(); sb = await session('owner@example.com'); });
after(() => browser?.close());

for (const scheme of ['light', 'dark']) test(`every gesture, ${scheme}`, async t => {
  await reset(sb);
  const ctx = await phone(browser, scheme);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(APP);
  await page.waitForURL('**/signin');
  assert.match(await page.locator('#gate img').evaluate(i => i.currentSrc), scheme === 'dark' ? /logo-dark/ : /logo-light/);
  await signIn(page);
  await page.waitForURL(APP + '/');
  await page.locator('#b-b1').waitFor();
  assert.equal(await page.title(), 'Daily');
  const hand = await finger(page);
  const scroll = top => page.locator('#scroll').evaluate((e, top) => { e.scrollTop = top; }, top);
  const lane = page.locator('#lane');
  const point = async start => { const b = await lane.boundingBox(); return { x: b.x + 120, y: b.y + (start - 360) * 1.6 }; };

  // from the box to the day: hold, then drag to noon
  await scroll(400);
  await page.locator('#b-b3').scrollIntoViewIfNeeded();
  const target = await point(720);
  await hand.drag(await middle(page.locator('#b-b3')), { x: target.x, y: target.y + 40 });
  const placed = page.locator('#lane .brick', { hasText: 'Call the bank' });
  await placed.waitFor();
  const id = await placed.getAttribute('data-placed');
  const first = await until(() => get(sb, 'placed', id));
  assert.equal(first.data.date, today);
  assert.ok(Math.abs(first.data.start - 720) <= 30, 'start ' + first.data.start);
  assert.equal(await page.locator('#b-b3').count(), 0, 'used once, so out of the box');

  // move it 45 minutes later
  await scroll(520);
  const from = await middle(placed);
  await hand.drag(from, { x: from.x, y: from.y + 45 * 1.6 });
  await until(async () => (await get(sb, 'placed', id)).data.start === first.data.start + 45);

  // resize in the sheet
  await placed.tap();
  await page.getByRole('button', { name: '15 minutes more' }).tap();
  await page.getByRole('button', { name: 'Save' }).tap();
  await until(async () => (await get(sb, 'placed', id)).data.mins === 30);

  // a task ticked on the list shows as done in the day
  await page.getByRole('button', { name: 'Today list' }).tap();
  const box = page.getByRole('checkbox', { name: 'Call the bank' });
  await box.tap();
  await until(async () => (await get(sb, 'bricks', 'b3')).data.done === true);
  await page.getByRole('button', { name: 'Blocks', exact: true }).tap();
  assert.match(await placed.getAttribute('class'), /done/);
  // and unticked in the day, it is open on the list
  await placed.tap();
  await page.getByRole('button', { name: 'Not done' }).tap();
  await page.getByRole('button', { name: 'Today list' }).tap();
  assert.equal(await box.getAttribute('aria-checked'), 'false');
  await page.getByRole('button', { name: 'Blocks', exact: true }).tap();

  // back in the box by dragging it there, then Undo
  await scroll(500);
  await hand.drag(await middle(placed), await middle(page.locator('#tray')));
  await until(async () => (await get(sb, 'placed', id)) === null);
  await page.locator('#b-b3').waitFor();
  await page.locator('#undo').tap();
  await placed.waitFor();
  await until(() => get(sb, 'placed', id));

  // a new block
  await page.getByRole('button', { name: 'New block' }).tap();
  await page.getByLabel('Name').fill('Laundry');
  await page.getByRole('button', { name: 'Save' }).tap();
  await page.locator('#tray .brick', { hasText: 'Laundry' }).waitFor();
  await until(async () => (await sb.from('docs').select('data').eq('collection', 'bricks')).data.some(d => d.data.title === 'Laundry' && d.data.by === 'me'));

  // a change made elsewhere shows without a reload
  await sb.from('docs').insert({ collection: 'bricks', id: 'far', data: { title: 'From afar', section: 'Studies', mins: 30, color: 'red', once: true, order: 1, by: 'channel' } }).throwOnError();
  const t0 = Date.now();
  await page.locator('#b-far').waitFor({ timeout: 5000 });
  t.diagnostic(`a remote change showed after ${Date.now() - t0} ms`);

  // sign out clears what the phone keeps
  await page.getByRole('button', { name: 'Today list' }).tap();
  const ended = page.waitForResponse('**/auth/v1/logout**');
  await page.getByRole('button', { name: 'Sign out' }).tap();
  assert.equal((await ended).status(), 204, 'the server ends the session too');
  await page.waitForURL('**/signin');
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), []);
  assert.deepEqual(errors, []);
});

test('offline: opens, keeps a change, sends it later', async t => {
  await reset(sb);
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  let page = await ctx.newPage();
  await page.goto(APP);
  await signIn(page);
  await page.locator('#b-b3').waitFor();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await until(() => page.evaluate(async () => !!(await caches.match('/'))));
  const kept = await page.evaluate(async () => (await (await caches.open('daily')).keys()).map(r => new URL(r.url).pathname));
  assert.ok(!kept.some(p => /^\/(api|signin|oauth|auth)/.test(p)), kept.join());
  assert.ok(kept.some(p => p.endsWith('.woff2')));
  await page.close();

  await ctx.setOffline(true);
  page = await ctx.newPage();
  await page.goto(APP);
  await page.locator('#b-b3').waitFor();
  await until(async () => /out of date/.test(await page.locator('#msg').textContent()));
  await page.locator('#b-b3').tap();
  await page.getByRole('button', { name: 'Next gap' }).tap();
  await page.locator('#lane .brick', { hasText: 'Call the bank' }).waitFor();
  await until(async () => /Not saved yet/.test(await page.locator('#msg').textContent()), 20000);
  await page.reload();
  await page.locator('#lane .brick', { hasText: 'Call the bank' }).waitFor();
  const count = async () => (await sb.from('docs').select('id').eq('collection', 'placed')).data.length;
  assert.equal(await count(), 2);
  await ctx.setOffline(false);
  await until(async () => (await count()) === 3, 20000);
  await until(async () => (await page.locator('#msg').textContent()) === '', 20000);
});

test('a new version is used at the next open', async t => {
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  await page.goto(APP + '/signin');
  await signIn(page);
  await until(() => page.evaluate(async () => !!(await caches.match('/'))));
  await page.evaluate(async () => { // what an older version would have left
    const c = await caches.open('daily');
    await c.put('/', new Response('<h1>old</h1>', { headers: { 'Content-Type': 'text/html' } }));
    await c.put('/_next/static/old.js', new Response('old'));
  });
  await page.reload();
  await page.locator('#title').waitFor();
  await until(() => page.evaluate(async () => !(await caches.match('/_next/static/old.js')) && !(await (await caches.match('/')).text()).includes('old</h1>')));
});

test('a second user reads and writes nothing', async t => {
  await reset(sb);
  // The right password of the owner opens nothing either
  const { owner } = await users();
  const password = crypto.randomUUID();
  await admin.auth.admin.updateUserById(owner, { password });
  const typed = stranger();
  const { data: { session: s } } = await typed.auth.signInWithPassword({ email: 'owner@example.com', password });
  assert.ok(s, 'the sign-in server takes it');
  assert.equal((await typed.from('docs').select()).data.length, 0);
  assert.ok((await typed.from('docs').insert({ collection: 'bricks', id: 'pw', data: {} })).error);
  assert.equal((await fetch(APP + '/api/session', { method: 'POST', headers: { Authorization: `Bearer ${s.access_token}` } })).status, 403);
  await typed.auth.refreshSession();
  assert.equal((await typed.from('docs').select()).data.length, 0, 'also after a refresh');
  sb = await session('owner@example.com'); // the new password ended the old session

  const other = await session('other@example.com');
  assert.deepEqual((await other.from('docs').select('*')).data, []);
  const { data: { user } } = await sb.auth.getUser();
  assert.ok((await other.from('docs').insert({ user_id: user.id, collection: 'bricks', id: 'x', data: {} })).error);
  await other.from('docs').update({ data: {} }).eq('id', 'b1');
  await other.from('docs').delete().eq('id', 'b1');
  assert.equal((await get(sb, 'bricks', 'b1')).data.title, 'Read chapter 4');
  const anon = stranger();
  assert.ok((await anon.from('docs').select('*')).error, 'the public key alone is refused');
  assert.ok((await anon.from('docs').insert({ collection: 'bricks', id: 'x', data: {} })).error);
  assert.ok((await anon.rpc('import_all', { docs: [] })).error);
  assert.ok((await anon.auth.signUp({ email: 'third@example.com', password: 'long-enough-1' })).error, 'no sign-ups');
  assert.ok((await anon.auth.signInWithOtp({ email: 'third@example.com' })).error, 'no sign-ups by code');
  // the sign-in screen turns them away too
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  await page.goto(APP);
  await signIn(page, 'other@example.com');
  await until(() => page.evaluate(() => localStorage.getItem('session') === null));
  assert.match(page.url(), /signin/);
});
