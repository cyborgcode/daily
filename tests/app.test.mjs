// Needs the local stack, the app on port 3000 and the local settings, see README.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { SignJWT } from 'jose';
import { admin, APP, connection, enter, finger, get, launch, local, middle, phone, prepare, reset, settings, today, until, withKey } from './helpers.mjs';

let browser, sb;
before(async () => { prepare(); browser = await launch(); sb = withKey(settings.DATA_KEY); });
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
  await enter(page);
  await page.waitForURL(APP + '/');
  await page.locator('#b-b1').waitFor();
  await page.waitForLoadState('networkidle'); // the first reads redraw the page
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
  await page.locator('#b-far').waitFor({ timeout: 7000 });
  t.diagnostic(`a remote change showed after ${Date.now() - t0} ms`);

  // sign out clears what the phone keeps
  await page.getByRole('button', { name: 'Today list' }).tap();
  const ended = page.waitForResponse(r => r.url().endsWith('/api/session') && r.request().method() === 'DELETE');
  await page.getByRole('button', { name: 'Sign out' }).tap();
  assert.equal((await ended).status(), 200);
  await page.waitForURL('**/signin');
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), []);
  assert.deepEqual(await ctx.cookies(), []);
  assert.deepEqual(errors, []);
});

for (const scheme of ['light', 'dark']) test(`scissors and longer blocks, ${scheme}`, async t => {
  const block = (id, brick, title, start, mins, more = {}) => ({ collection: 'placed', id, data: { brick, title, section: 'Studies', color: 'yellow', date: today, start, mins, planned: mins, done: false, at: '2026-01-01T00:00:00.000Z', ...more } });
  const brick = (id, title, mins, more = {}) => ({ collection: 'bricks', id, data: { title, section: 'Studies', mins, color: 'yellow', once: true, order: 1, by: 'me', ...more } });
  await reset(sb, [
    brick('one', 'Essay', 90, { due: today }), block('p-one', 'one', 'Essay', 600, 90),
    brick('rep', 'Reading', 60, { once: false, perWeek: 3 }), block('p-rep', 'rep', 'Reading', 720, 60),
    { collection: 'courses', id: 'c', data: { title: 'Algebra', order: 1, section: 'Studies' } },
    { collection: 'rows', id: 'r', data: { course: 'c', title: 'Sheet 1', mins: 120, left: 120, order: 1 } },
    brick('today-r', 'Algebra Sheet 1', 60, { by: 'list', row: 'r' }), block('p-row', 'today-r', 'Algebra Sheet 1', 810, 60),
    block('p-low', 'gone', 'Tiny', 900, 15), block('p-done', 'gone', 'Finished', 930, 60, { done: true }),
    { collection: 'fixed', id: 'f', data: { title: 'Lecture', date: today, start: 1020, mins: 60 } },
  ]);
  const ctx = await phone(browser, scheme);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(APP);
  await enter(page);
  await page.locator('#p-p-one').waitFor();
  await page.waitForLoadState('networkidle');
  const hand = await finger(page);
  const docs = async c => Object.fromEntries((await sb.from('docs').select('id,data').eq('collection', c)).data.map(d => [d.id, d.data]));
  const pieces = async title => Object.entries(await docs('placed')).map(([id, d]) => ({ id, ...d })).filter(p => p.title === title).sort((a, b) => a.start - b.start);
  const shape = ps => ps.map(p => [p.start, p.mins]);
  const show = async start => { await page.locator('#scroll').evaluate((e, top) => { e.scrollTop = top; }, (start - 360 - 60) * 1.6); await page.waitForTimeout(100); };
  const at = async m => { const b = await page.locator('#lane').boundingBox(); return { x: b.x + 110, y: b.y + (m - 360) * 1.6 }; };
  const scissors = page.locator('#cut');
  const snip = async m => { const to = await at(m); await hand.drag(await middle(scissors), { x: to.x, y: to.y + 44 }, 0); }; // they cut above the finger
  const idle = () => until(() => page.evaluate(() => localStorage.getItem('out') === '{}'));

  // drag the scissors onto a block: the line and its time show on the way, and letting go cuts
  await show(600);
  const cdp = await ctx.newCDPSession(page), from = await middle(scissors), to = await at(632);
  const send = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await send('touchStart', from);
  for (let i = 1; i <= 8; i++) await send('touchMove', { x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y + 44 - from.y) * i / 8 });
  await page.locator('#slot.line', { hasText: '10:30 AM' }).waitFor();
  await page.screenshot({ path: `test-results/scissors-${scheme}.png` });
  await send('touchEnd');
  await page.waitForTimeout(400);
  await idle();
  let e = await pieces('Essay');
  assert.deepEqual(shape(e), [[600, 30], [630, 60]]);
  let b = await docs('bricks');
  assert.notEqual(e[0].brick, e[1].brick);
  assert.deepEqual([b[e[0].brick].mins, b[e[1].brick].mins, b[e[1].brick].due], [30, 60, today]);

  // one piece done doesn't finish the other
  await page.locator('#p-' + e[0].id).tap();
  await page.getByRole('button', { name: 'Done', exact: true }).tap();
  await idle();
  b = await docs('bricks');
  assert.deepEqual([b[e[0].brick].done, !!b[e[1].brick].done], [true, false]);
  assert.equal(await page.locator('#g-' + e[0].id).count(), 0, 'a finished block has no handle');
  // and the other goes back in the box with its own length
  await page.locator('#p-' + e[1].id).tap();
  await page.getByRole('button', { name: 'Put back' }).tap();
  assert.match(await page.locator('#tray .brick', { hasText: 'Essay' }).textContent(), /1 h/);
  await page.locator('#undo').tap();
  await page.locator('#undo').tap();
  await page.locator('#undo').tap(); // the cut itself
  await idle();
  assert.deepEqual(shape(await pieces('Essay')), [[600, 90]]);
  assert.deepEqual(Object.keys(await docs('bricks')).sort(), ['one', 'rep', 'today-r']);

  // tap the scissors, then the block. A block that repeats still counts once this week
  await show(720);
  await scissors.tap();
  assert.equal(await scissors.getAttribute('aria-pressed'), 'true');
  const spot = await at(748);
  await page.waitForTimeout(400);
  await page.touchscreen.tap(spot.x, spot.y);
  await idle();
  e = await pieces('Reading');
  assert.deepEqual(shape(e), [[720, 30], [750, 30]]);
  assert.equal(e[0].brick, e[1].brick);
  assert.match(await page.locator('#b-rep').textContent(), /1 of 3 this week/);
  assert.equal(await scissors.getAttribute('aria-pressed'), 'false');

  // a piece of a file takes only its own length off the time left
  await show(810);
  await snip(825);
  await idle();
  e = await pieces('Algebra Sheet 1');
  assert.deepEqual(shape(e), [[810, 15], [825, 45]]);
  await page.locator('#p-' + e[1].id).tap();
  await page.getByRole('button', { name: 'Done', exact: true }).tap();
  await idle();
  assert.equal((await docs('rows')).r.left, 75);
  assert.equal((await pieces('Algebra Sheet 1'))[0].done, false);

  // too short, done, a calendar event, or beside the blocks: nothing changes
  const before = JSON.stringify(await docs('placed'));
  await show(900);
  await snip(907);
  await page.locator('#toast', { hasText: 'Too short to cut' }).waitFor();
  await snip(960);
  await page.locator('#toast', { hasText: 'Already done' }).waitFor();
  await snip(1050);
  await snip(1110);
  await page.waitForTimeout(300);
  assert.equal(JSON.stringify(await docs('placed')), before);

  // the handle: pull it down for more time, up to what comes next, or tap it for 15 more minutes
  const grip = id => page.locator('#g-' + id);
  await show(660); // clear of the message at the bottom
  let g = await middle(grip('p-one'));
  await hand.drag(g, { x: g.x, y: g.y + 15 * 1.6 }, 0);
  await idle();
  assert.deepEqual(shape(await pieces('Essay')), [[600, 105]]);
  g = await middle(grip('p-one'));
  await hand.drag(g, { x: g.x, y: g.y + 60 * 1.6 }, 0);
  await idle();
  assert.deepEqual(shape(await pieces('Essay')), [[600, 120]], 'up to the next block');
  await grip('p-one').tap();
  await page.locator('#toast', { hasText: 'Reading comes right after it' }).waitFor();
  g = await middle(grip('p-one'));
  // and up for less
  await send('touchStart', g);
  for (let i = 1; i <= 8; i++) await send('touchMove', { x: g.x, y: g.y - 45 * 1.6 * i / 8 });
  await page.locator('#slot', { hasText: '11:15 AM' }).waitFor();
  await page.screenshot({ path: `test-results/blocks-${scheme}.png` });
  await send('touchEnd');
  await page.waitForTimeout(400);
  await idle();
  assert.deepEqual(shape(await pieces('Essay')), [[600, 75]]);
  g = await middle(grip('p-one'));
  await hand.drag(g, { x: g.x, y: g.y - 150 }, 0);
  await idle();
  assert.deepEqual(shape(await pieces('Essay')), [[600, 15]], 'never under 15 minutes');
  await page.locator('#undo').tap();
  await page.locator('#undo').tap();
  await idle();
  assert.deepEqual(shape(await pieces('Essay')), [[600, 120]]);
  await show(900);
  await page.waitForTimeout(400);
  await grip('p-low').tap();
  await idle();
  assert.deepEqual(shape(await pieces('Tiny')), [[900, 30]]);

  // with the keyboard
  await page.waitForTimeout(400);
  await page.locator('#cut').focus();
  await page.keyboard.press('Enter');
  await page.locator('#p-p-one').focus();
  await page.keyboard.press('Enter');
  await idle();
  assert.deepEqual(shape(await pieces('Essay')), [[600, 60], [660, 60]]);
  assert.deepEqual(errors, []);
});

for (const scheme of ['light', 'dark']) test(`thrown to the top, ${scheme}`, async t => {
  const placed = (id, brick, title, start, more = {}) => ({ collection: 'placed', id, data: { brick, title, section: 'Studies', color: 'yellow', date: today, start, mins: 60, planned: 60, done: false, at: '2026-01-01T00:00:00.000Z', ...more } });
  const brick = (id, title, more = {}) => ({ collection: 'bricks', id, data: { title, section: 'Studies', mins: 60, color: 'yellow', once: true, order: 1, by: 'me', ...more } });
  await reset(sb, [
    brick('rep', 'Reading', { once: false }), placed('r1', 'rep', 'Reading', 600), placed('r2', 'rep', 'Reading', 660),
    brick('one', 'Essay'), placed('e1', 'one', 'Essay', 720), brick('dup', 'Spare'),
    { collection: 'courses', id: 'c', data: { title: 'Algebra', order: 1 } }, { collection: 'rows', id: 'r', data: { course: 'c', title: 'Sheet 1', mins: 60, left: 60 } },
    brick('today-r', 'Algebra Sheet 1', { by: 'list', row: 'r' }), placed('a1', 'today-r', 'Algebra Sheet 1', 780),
  ]);
  const ctx = await phone(browser, scheme);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(APP);
  await enter(page);
  await page.locator('#p-r1').waitFor();
  await page.waitForLoadState('networkidle');
  await page.locator('#scroll').evaluate(e => { e.scrollTop = 330; });
  const hand = await finger(page);
  const top = { x: 180, y: 50 };
  const idle = () => until(() => page.evaluate(() => localStorage.getItem('out') === '{}'));
  const place = () => page.locator('#scroll').evaluate(e => e.scrollTop);
  const ids = async c => (await sb.from('docs').select('id').eq('collection', c)).data.map(d => d.id).sort().join();

  // one of two copies: the other one and the block in the box stay
  const cdp = await ctx.newCDPSession(page), from = await middle(page.locator('#p-r2'));
  const send = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await send('touchStart', from);
  await page.waitForTimeout(300);
  assert.deepEqual([await page.locator('#bin').count(), await page.locator('#bin.on').count()], [1, 0]);
  await page.screenshot({ path: `test-results/bin-${scheme}.png` });
  for (let i = 1; i <= 8; i++) await send('touchMove', { x: from.x + (top.x - from.x) * i / 8, y: from.y + (top.y - from.y) * i / 8 });
  await page.locator('#bin.on').waitFor();
  await page.screenshot({ path: `test-results/bin-on-${scheme}.png` });
  await send('touchEnd');
  await page.waitForTimeout(400);
  await idle();
  assert.equal(await place(), 330, 'the day is where it was');
  assert.equal(await page.locator('#bin').count(), 0);
  assert.equal(await page.locator('#toast').isVisible(), false, 'no popup after a change');
  assert.deepEqual([await ids('placed'), await ids('bricks')], ['a1,e1,r1', 'dup,one,rep,today-r']);
  await page.locator('#undo').tap();
  await idle();
  assert.equal(await ids('placed'), 'a1,e1,r1,r2');

  // the only block of a task takes the task with it, and Undo brings both back
  await hand.drag(await middle(page.locator('#p-e1')), top);
  await idle();
  assert.deepEqual([await ids('placed'), await ids('bricks')], ['a1,r1,r2', 'dup,rep,today-r']);
  await page.locator('#undo').tap();
  await idle();
  assert.deepEqual([await ids('placed'), await ids('bricks')], ['a1,e1,r1,r2', 'dup,one,rep,today-r']);

  // straight out of the box; a file stays in its course
  await hand.drag(await middle(page.locator('#b-dup')), top, 0);
  await idle();
  assert.equal(await ids('bricks'), 'one,rep,today-r');
  await page.locator('#scroll').evaluate(e => { e.scrollTop = 560; });
  await hand.drag(await middle(page.locator('#p-a1')), top);
  await idle();
  assert.deepEqual([await ids('placed'), await ids('bricks'), await ids('rows')], ['e1,r1,r2', 'one,rep', 'r']);

  // the days of the week, just under it, delete nothing
  const week = await middle(page.locator('#week'));
  await hand.drag(await middle(page.locator('#p-e1')), week);
  await page.waitForTimeout(300);
  assert.equal(await ids('placed'), 'e1,r1,r2');
  assert.deepEqual(errors, []);
});

test('the week arrows: one day from the edge, a week from elsewhere', async t => {
  await reset(sb);
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  await page.goto(APP);
  await enter(page);
  await page.locator('#b-b1').waitFor();
  await page.waitForLoadState('networkidle');
  const chosen = () => page.locator('#week [aria-current]').evaluate(e => [e.id, e.dataset.day]);
  const later = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const monday = await page.locator('#d0').getAttribute('data-day');
  for (const [from, arrow, to, days] of [[6, 'next', 0, 7], [0, 'prev', 6, -1], [2, 'next', 2, 9], [2, 'prev', 2, -5], [0, 'next', 0, 7], [6, 'prev', 6, -1]]) {
    await page.locator('#jump').evaluate(b => b.click()); // back to today
    await page.locator('#d' + from).tap();
    await page.locator('#' + arrow).tap();
    assert.deepEqual(await chosen(), ['d' + to, later(monday, days)], `${arrow} from day ${from}`);
  }
});

test('opens on the list', async t => {
  await reset(sb);
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  let page = await ctx.newPage();
  await page.goto(APP);
  await enter(page, undefined, null);
  const list = () => page.locator('#list'), day = () => page.locator('#scroll');
  await list().waitFor();
  assert.equal(await day().isVisible(), false);
  await page.getByRole('button', { name: 'Blocks', exact: true }).tap();
  await day().waitFor();
  assert.ok(await day().evaluate(e => e.scrollTop) > 0, 'the day is at the right time');
  await page.reload(); // as an update does
  await page.locator('#b-b1').waitFor();
  assert.equal(await list().isVisible(), false);
  await page.close();
  page = await ctx.newPage();
  await page.goto(APP);
  await page.getByText('left today').waitFor();
  assert.equal(await day().isVisible(), false);
});

test('the list runs to the bottom edge, and its end stays above the home bar', async t => {
  await reset(sb);
  const ctx = await phone(browser, 'dark');
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
  await page.goto(APP);
  await enter(page, undefined, null);
  await page.getByText('left today').waitFor();
  const height = await page.evaluate(() => innerHeight), end = async l => { const b = await l.boundingBox(); return b.y + b.height; };
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#box')).paddingBottom), '44px', 'the home bar is there');
  assert.equal(await end(page.locator('#paper')), height);
  await page.screenshot({ path: 'test-results/bottom-list.png' });
  await page.locator('#paper').evaluate(e => { e.scrollTop = e.scrollHeight; });
  assert.ok(await end(page.locator('#signout')) <= height - 34);
  await page.screenshot({ path: 'test-results/bottom-end.png' });
  await page.locator('#toast').evaluate(e => { e.textContent = 'Test'; e.hidden = false; });
  assert.ok(Math.abs(await end(page.locator('#toast')) - (height - 44)) < 1);
});

test('offline: opens, keeps a change, sends it later', async t => {
  await reset(sb);
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  let page = await ctx.newPage();
  await page.goto(APP);
  await enter(page);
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
  await page.getByRole('button', { name: 'Blocks', exact: true }).tap();
  await page.locator('#b-b3').waitFor();
  await until(async () => /out of date/.test(await page.locator('#msg').textContent()));
  const dot = async () => { // a dot at the right of the tabs, on both of them
    const b = await page.locator('#msg').boundingBox(), tabs = await page.locator('#tabs').boundingBox(), button = await page.getByRole('button', { name: 'Blocks', exact: true }).boundingBox();
    assert.deepEqual([b.width, b.height], [12, 12]);
    assert.ok(b.x > tabs.x + tabs.width - 40 && b.x + 12 < tabs.x + tabs.width);
    assert.ok(Math.abs(b.y + 6 - button.y - button.height / 2) <= 1);
  };
  await dot();
  await page.screenshot({ path: 'test-results/offline-blocks.png' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('button', { name: 'Today list' }).tap();
  await dot();
  await page.screenshot({ path: 'test-results/offline-list.png' });
  await page.getByRole('button', { name: 'Blocks', exact: true }).tap();
  await page.locator('#b-b3').tap();
  await page.getByRole('button', { name: 'Next gap' }).tap();
  await page.locator('#lane .brick', { hasText: 'Call the bank' }).waitFor();
  await until(async () => /Not saved yet/.test(await page.locator('#msg').textContent()), 20000);
  for (let i = 0; i < 12; i++) { // and it keeps saying so
    await page.waitForTimeout(500);
    assert.match(await page.locator('#msg').textContent(), /Not saved yet/);
  }
  await page.reload();
  await page.locator('#lane .brick', { hasText: 'Call the bank' }).waitFor();
  const count = async () => (await sb.from('docs').select('id').eq('collection', 'placed')).data.length;
  assert.equal(await count(), 2);
  await ctx.setOffline(false);
  await until(async () => (await count()) === 3, 20000);
  await until(async () => (await page.locator('#msg').textContent()) === '', 20000);
  assert.equal(await page.locator('#msg').isVisible(), false);
});

test('a weak, broken or lost connection', async t => {
  await reset(sb);
  const net = await connection();
  const ctx = await phone(browser);
  t.after(async () => { await ctx.close(); net.close(); });
  const page = await ctx.newPage();
  await page.goto(net.url);
  await enter(page);
  await page.locator('#b-b3').waitFor();
  await until(() => page.evaluate(async () => !!(await caches.match('/'))));
  const message = text => until(async () => (await page.locator('#msg').textContent()).includes(text), 20000);

  net.state = 'down'; // while the app is open
  await message('out of date');
  net.state = 'up';
  await until(async () => (await page.locator('#msg').textContent()) === '', 20000);

  net.state = 'broken';
  await page.reload();
  await page.locator('#b-b3').waitFor();
  assert.ok(!(await page.evaluate(async () => (await caches.match('/')).text())).includes('Bad gateway'));

  // slow: the kept page shows soon, and the new one is still kept for the next time
  await page.evaluate(async () => { const c = await caches.open('daily'), r = await c.match('/'); await c.put('/', new Response((await r.text()) + '<!--old-->', { headers: r.headers })); });
  net.state = 'slow';
  const began = Date.now();
  await page.reload({ waitUntil: 'commit' });
  await page.locator('#b-b3').waitFor();
  assert.ok(Date.now() - began < 4500, 'took ' + (Date.now() - began));
  await until(() => page.evaluate(async () => !(await (await caches.match('/')).text()).includes('<!--old-->')), 20000);
});

test('a new version is used at the next open', async t => {
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  await page.goto(APP + '/signin');
  await enter(page);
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

test('an open app takes a new version when it comes back into view', async t => {
  await reset(sb);
  const net = await connection();
  const ctx = await phone(browser);
  t.after(async () => { await ctx.close(); net.close(); });
  const page = await ctx.newPage();
  await page.goto(net.url);
  await enter(page);
  await page.locator('#b-b3').waitFor();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await until(() => page.evaluate(async () => !!(await caches.match('/')) && !!navigator.serviceWorker.controller));
  let loads = 0;
  page.on('load', () => loads++);
  const view = hidden => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await page.evaluate(async () => { const c = await caches.open('daily'), r = await c.match('/'); await c.put('/', new Response((await r.text()) + '<!--old-->', { headers: r.headers })); });

  // in use: nothing happens under the finger
  await page.locator('#title').tap();
  net.version = 'newer';
  await page.waitForTimeout(5500);
  assert.equal(loads, 0);
  // away and back: the server is new and the page isn't yet, so it waits
  await view(true);
  await view(false);
  await page.waitForTimeout(5500);
  assert.equal(loads, 0);
  // then the new one, kept for offline as well
  net.page = 'newer';
  await until(() => loads === 1);
  await page.locator('#b-b3').waitFor();
  assert.ok(!(await page.evaluate(async () => (await caches.match('/')).text())).includes('<!--old-->'));
  // the page here is still the local one, so this also shows that it doesn't go round and round
  await page.waitForTimeout(5500);
  assert.equal(loads, 1);
});

test('nobody else reads or writes', async t => {
  await reset(sb);
  // an account at Supabase, which anyone may make there
  const email = `${crypto.randomUUID()}@example.com`, password = crypto.randomUUID();
  const { data: { user } } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  t.after(() => admin.auth.admin.deleteUser(user.id));
  const account = createClient(local.API_URL, local.PUBLISHABLE_KEY, { auth: { persistSession: false } });
  await account.auth.signInWithPassword({ email, password });
  assert.ok((await account.auth.getSession()).data.session);
  for (const [why, x] of Object.entries({ 'no key': withKey(), 'an empty key': withKey(''), 'a wrong key': withKey('x'.repeat(64)), account })) {
    assert.ok(!(await x.from('docs').select('*')).data?.length, why);
    assert.ok((await x.from('docs').insert({ collection: 'bricks', id: 'x', data: {} })).error, why);
    assert.ok((await x.from('docs').insert({ user_id: user.id, collection: 'bricks', id: 'x', data: {} })).error, why);
    assert.ok(!(await x.from('docs').delete().eq('id', 'b1').select()).data?.length, why);
    assert.ok(!Object.keys((await x.rpc('docs_state')).data ?? {}).length, why);
    for (const [f, args] of [['password_try', { from_address: 'x' }], ['import_all', { docs: [] }], ['write_docs', { ops: [] }], ['connection_start', { code: user.id }], ['connection_refresh', { connection: user.id, token: user.id }]]) assert.ok((await x.rpc(f, args)).error, why + ' ' + f);
    assert.ok((await x.schema('private').from('access').select()).error, why);
  }
  assert.equal((await get(sb, 'bricks', 'b1')).data.title, 'Read chapter 4');
});

test('only the password opens the app', async t => {
  await reset(sb);
  const post = (password, address = 'a') => fetch(APP + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': address }, body: JSON.stringify({ password }) });
  const docs = (cookie, init) => fetch(APP + '/api/docs' + (init ? '' : '?collection=bricks'), { ...init, headers: { ...(cookie && { cookie }) } });
  const ok = await post(settings.DAILY_PASSWORD);
  assert.equal(ok.status, 200);
  const set = ok.headers.get('set-cookie');
  assert.match(set, /^__Host-daily=.*HttpOnly; Secure; SameSite=Strict$/);
  const cookie = set.split(';')[0];
  assert.equal((await (await docs(cookie)).json()).length, 4);

  // no cookie, a changed one, one signed with something else, an expired one
  const [h, p, s] = cookie.slice('__Host-daily='.length).split('.');
  const forged = (key, exp) => new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setIssuedAt(1).setExpirationTime(exp).sign(key);
  const good = createHmac('sha256', settings.DATA_KEY).update('session:' + settings.DAILY_PASSWORD).digest();
  const old = createHmac('sha256', settings.DATA_KEY).update('session:an-older-password').digest();
  for (const [why, c] of Object.entries({
    none: '', changed: `${h}.${p}.${s.slice(0, -4)}AAAA`, unsigned: `${Buffer.from('{"alg":"none"}').toString('base64url')}.${p}.`,
    expired: await forged(good, 2), 'an older password': await forged(old, '1d'), 'another key': await forged(Buffer.alloc(32), '1d'),
  })) {
    const c2 = c && '__Host-daily=' + c;
    assert.equal((await docs(c2)).status, 401, why);
    for (const method of ['PUT', 'DELETE']) assert.equal((await docs(c2, { method, body: JSON.stringify({ collection: 'bricks', id: 'b1', data: {} }) })).status, 401, why);
  }
  assert.match((await docs('__Host-daily=' + await forged(good, '1d'))).headers.get('set-cookie'), /^__Host-daily=/, 'an old cookie is renewed');
  assert.equal((await docs(cookie, { method: 'PUT', body: '{"collection":"users","id":"x","data":{}}' })).status, 400);
  assert.equal((await get(sb, 'bricks', 'b1')).data.title, 'Read chapter 4');

  // ten tries, then not even the right one, but another address still gets in
  for (let i = 0; i < 9; i++) assert.equal((await post('wrong ' + i)).status, 403);
  assert.equal((await post('wrong')).status, 429);
  assert.equal((await post(settings.DAILY_PASSWORD)).status, 429);
  assert.equal((await post(settings.DAILY_PASSWORD, 'b')).status, 200);

  // on the screen
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  await page.goto(APP);
  await enter(page, 'not the password');
  await page.getByText('That password is wrong.').waitFor();
  await enter(page);
  await page.locator('#b-b1').waitFor();
  assert.equal(await page.evaluate(() => document.cookie), '', 'scripts can’t read the cookie');
  // a session that the server no longer takes leads back to the sign-in screen
  await ctx.clearCookies();
  await page.reload();
  await page.waitForURL('**/signin');
});
