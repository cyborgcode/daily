// The whole OAuth flow, then every tool, then every refusal. Needs the same set-up as app.test.mjs.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { APP, enter, get, launch, local, phone, plus, prepare, reset, sample, session, signIn, today, until } from './helpers.mjs';

const MCP = APP + '/api/mcp';
const url64 = b => Buffer.from(b).toString('base64url');
const json = async (u, init) => { const r = await fetch(u, init); return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) }; };
let browser, sb, as, tokens, client, mcp;

async function register(redirect, name = 'Some app') {
  return json(as.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }) });
}
function authorize(client_id, redirect_uri) {
  const verifier = url64(randomBytes(32));
  const q = new URLSearchParams({ response_type: 'code', client_id, redirect_uri, state: 'st4te', resource: MCP, code_challenge: url64(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' });
  return { url: `${as.authorization_endpoint}?${q}`, verifier };
}
const exchange = form => json(as.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
const call = async (name, args = {}) => {
  const r = await mcp.callTool({ name, arguments: args });
  const text = r.content[0].text;
  let value = text; try { value = JSON.parse(text); } catch {}
  return { failed: !!r.isError, value, text };
};
async function connect(token) {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(MCP), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}

before(async () => { prepare(); browser = await launch(); sb = await session('owner@example.com'); await reset(sb); });
after(async () => { await mcp?.close(); await browser?.close(); });

test('401 and discovery', async () => {
  for (const method of ['POST', 'GET']) {
    const r = await fetch(MCP, { method });
    assert.equal(r.status, 401);
    assert.equal(r.headers.get('www-authenticate'), `Bearer resource_metadata="${APP}/.well-known/oauth-protected-resource/api/mcp"`);
  }
  for (const p of ['', '/api/mcp']) {
    const { body } = await json(APP + '/.well-known/oauth-protected-resource' + p);
    assert.equal(body.resource, MCP);
    assert.equal(body.authorization_servers[0], local.API_URL + '/auth/v1');
  }
  as = (await json(local.API_URL + '/auth/v1/.well-known/oauth-authorization-server')).body;
  assert.ok(as.code_challenge_methods_supported.includes('S256'));
});

test('sign in, allow, swap the code, refresh', async t => {
  const got = [];
  const callback = createServer((q, r) => { got.push(new URL(q.url, 'http://x').searchParams); r.end('ok'); }).listen(0);
  t.after(() => callback.close());
  const redirect = `http://localhost:${callback.address().port}/callback`;
  client = (await register(redirect)).body;
  assert.ok(client.client_id);
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();

  // Deny first
  let a = authorize(client.client_id, redirect);
  await page.goto(a.url);
  await signIn(page); // the code screen comes first, each time
  await page.getByText('wants to use your Daily').waitFor();
  assert.match(await page.locator('#gate').textContent(), /Some app wants.*localhost:\d+/s);
  await page.screenshot({ path: 'test-results/consent.png' });
  await page.getByRole('button', { name: 'Deny' }).click();
  await until(() => got.length === 1);
  assert.equal(got[0].get('error'), 'access_denied');

  a = authorize(client.client_id, redirect);
  await page.goto(a.url);
  await signIn(page);
  await page.getByRole('button', { name: 'Allow' }).click();
  await until(() => got.length === 2);
  assert.equal(got[1].get('state'), 'st4te');
  const form = { grant_type: 'authorization_code', code: got[1].get('code'), redirect_uri: redirect, client_id: client.client_id };
  const bad = await exchange({ ...form, code_verifier: url64(randomBytes(32)) });
  assert.ok(bad.status >= 400, 'a wrong verifier is refused');
  let ok = await exchange({ ...form, code_verifier: a.verifier });
  if (ok.status !== 200) { // the failed try used the code up
    a = authorize(client.client_id, redirect);
    await page.goto(a.url).catch(() => {});
    if (page.url().includes('/oauth/consent')) await signIn(page);
    await until(() => got.length === 3);
    ok = await exchange({ ...form, code: got[2].get('code'), code_verifier: a.verifier });
  }
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const next = await exchange({ grant_type: 'refresh_token', refresh_token: ok.body.refresh_token, client_id: client.client_id });
  assert.equal(next.status, 200, JSON.stringify(next.body));
  tokens = next.body;
  mcp = await connect(tokens.access_token);
});

test('only known callbacks can be allowed, and only by the owner', async t => {
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  for (const [uri, ok] of [['https://claude.ai/api/mcp/auth_callback', true], ['http://127.0.0.1:9/callback', true], ['https://evil.example/callback', false], ['http://localhost:9/other', false]]) {
    const { body } = await register(uri, 'Someone');
    await page.goto(authorize(body.client_id, uri).url);
    await signIn(page);
    await page.getByText('wants to use your Daily').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Allow' }).isEnabled(), ok, uri);
    if (ok) continue;
    const id = new URL(page.url()).searchParams.get('authorization_id');
    const { data } = await sb.auth.getSession();
    const r = await json(APP + '/api/consent', { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}` }, body: JSON.stringify({ id, action: 'approve' }) });
    assert.equal(r.status, 403, uri);
  }
  const other = (await (await session('other@example.com')).auth.getSession()).data.session.access_token;
  for (const token of [other, tokens.access_token]) {
    const r = await json(APP + '/api/consent', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ id: 'x', action: 'look' }) });
    assert.equal(r.status, 403);
  }
});

test('tokens that are refused', async () => {
  const other = (await (await session('other@example.com')).auth.getSession()).data.session.access_token;
  const app = (await sb.auth.getSession()).data.session.access_token;
  const [h, p, s] = tokens.access_token.split('.');
  const none = url64(JSON.stringify({ alg: 'none' }));
  for (const [why, token] of Object.entries({ 'another user': other, 'the app session': app, 'a changed signature': `${h}.${p}.${s.slice(0, -4)}AAAA`, 'no signature': `${none}.${p}.`, rubbish: 'x' })) {
    const r = await fetch(MCP, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    assert.equal(r.status, 401, why);
    assert.match(r.headers.get('www-authenticate'), /resource_metadata="/, why);
  }
  assert.equal((await fetch(`${MCP}?access_token=${tokens.access_token}`, { method: 'POST' })).status, 401, 'in the URL');
});

test('the tools read', async () => {
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map(x => x.name).sort(), ['add_task', 'get_day', 'get_doc', 'get_today_list', 'import_all', 'list_docs', 'write_docs']);
  for (const x of tools) assert.equal(typeof x.annotations.readOnlyHint, 'boolean');
  const day = (await call('get_day', { date: today })).value;
  assert.deepEqual([day.placed.map(x => x.id), day.fixed.map(x => x.id)], [['p1'], ['f1']]);
  assert.ok(day.placed[0].version > 0);
  const l = (await call('get_today_list')).value;
  assert.equal(l.date, today);
  assert.deepEqual(l.deadlines.map(d => d.name), ['Write the intro', 'Algebra Quiz 2']);
  assert.deepEqual(l.left_today.sections.map(s => [s.section, s.items.map(i => i.title)]), [['Personal', ['Gym', 'Call the bank']]]);
  assert.equal(l.left_today.mins, 75);
  assert.deepEqual(l.courses.map(c => [c.title, c.left, c.files.length]), [['Algebra', 60, 1]]);
  const a = (await call('list_docs', { collection: 'bricks', limit: 3 })).value;
  const b = (await call('list_docs', { collection: 'bricks', limit: 3, cursor: a.next_cursor })).value;
  assert.deepEqual([a.docs.length, b.docs.map(d => d.id), b.next_cursor], [3, ['b4'], null]);
  assert.deepEqual((await call('list_docs', { collection: 'placed', where_date_from: plus(1) })).value.docs.map(d => d.id), ['p2']);
  assert.equal((await call('get_doc', { collection: 'rows', id: 'nope' })).value.doc, null);
  assert.ok((await call('list_docs', { collection: 'secrets' })).failed);
});

test('the tools write', async () => {
  const task = (await call('add_task', { title: 'Buy ink', section: 'Personal', mins: 30, due: plus(3) })).value;
  assert.equal((await get(sb, 'bricks', task.id)).data.by, 'channel');
  assert.ok((await call('add_task', { title: 'x'.repeat(61), section: 'Personal', mins: 30 })).failed);
  assert.ok((await call('add_task', { title: 'x', section: 'Other', mins: 30 })).failed);
  assert.ok((await call('add_task', { title: 'x', section: 'Papers', mins: 10 })).failed);

  const r1 = (await call('get_doc', { collection: 'rows', id: 'r1' })).value.doc;
  const w = await call('write_docs', { ops: [
    { op: 'merge', collection: 'rows', id: 'r1', if_version: r1.version, data: { url: 'https://drive.google.com/file/d/1', did: { __delete__: true }, hist: { [today]: 15 } } },
    { op: 'set', collection: 'fixed', id: 'f2', data: { title: 'Lab', date: today, start: 840, mins: 60 } },
  ] });
  assert.equal(w.failed, false, w.text);
  const after = await get(sb, 'rows', 'r1');
  assert.deepEqual([after.data.did, after.data.hist], [undefined, { [plus(-1)]: 30, [today]: 15 }]);
  assert.equal(after.version, w.value.results[0].version);

  // the old version is a conflict, and the good change next to it doesn't happen either
  const c = await call('write_docs', { ops: [
    { op: 'set', collection: 'fixed', id: 'f3', data: { title: 'Never', date: today, start: 900, mins: 60 } },
    { op: 'merge', collection: 'rows', id: 'r1', if_version: r1.version, data: { left: 0 } },
  ] });
  assert.ok(c.failed && c.value.ok === false);
  assert.equal(c.value.conflicts[0].current.version, after.version);
  assert.equal(await get(sb, 'fixed', 'f3'), null);
  const need = await call('write_docs', { ops: [{ op: 'set', collection: 'fixed', id: 'f2', data: { title: 'Lab', date: today, start: 1, mins: 60 } }] });
  assert.match(need.value.conflicts[0].reason, /if_version is required/);
  const f2 = await get(sb, 'fixed', 'f2');
  assert.equal((await call('write_docs', { ops: [{ op: 'delete', collection: 'fixed', id: 'f2', if_version: f2.version }] })).failed, false);
});

test('the rules', async () => {
  const v = async (c, id) => (await get(sb, c, id)).version;
  const refused = async (op, why) => { const r = await call('write_docs', { ops: [op] }); assert.ok(r.failed, JSON.stringify(op)); assert.match(r.text, why); };
  const p1 = await v('placed', 'p1');
  await refused({ op: 'set', collection: 'placed', id: 'p9', data: { title: 'x' } }, /read only/);
  await refused({ op: 'merge', collection: 'placed', id: 'p1', if_version: p1, data: { done: true } }, /read only/);
  await refused({ op: 'delete', collection: 'placed', id: 'p1', if_version: p1 }, /read only/);
  const b1 = await v('bricks', 'b1');
  await refused({ op: 'delete', collection: 'bricks', id: 'b1', if_version: b1 }, /made by the user/);
  await refused({ op: 'merge', collection: 'bricks', id: 'b1', if_version: b1, data: { title: 'Mine now' } }, /made by the user/);
  await refused({ op: 'merge', collection: 'bricks', id: 'b1', if_version: b1, data: { by: 'channel', done: true } }, /made by the user/);
  assert.equal((await call('write_docs', { ops: [{ op: 'merge', collection: 'bricks', id: 'b1', if_version: b1, data: { done: true, doneOn: today } }] })).failed, false);
  const brick = { title: 'x', section: 'Papers', mins: 30, color: 'red', once: true, order: 1, by: 'channel' };
  await refused({ op: 'set', collection: 'bricks', id: 'n', data: { ...brick, by: 'me' } }, /by can't be/);
  await refused({ op: 'set', collection: 'bricks', id: 'n', data: { ...brick, section: 'Sport' } }, /section/);
  await refused({ op: 'set', collection: 'bricks', id: 'n', data: { ...brick, mins: 481 } }, /mins/);
  await refused({ op: 'set', collection: 'bricks', id: 'n', data: { ...brick, titel: 'x' } }, /titel/);
  await refused({ op: 'merge', collection: 'rows', id: 'r1', if_version: await v('rows', 'r1'), data: { url: 'https://evil.example/' } }, /url/);
  await refused({ op: 'set', collection: 'today', id: 'more', data: {} }, /docs_today/);
  const f = { op: 'set', collection: 'fixed', id: 'many', data: { title: 'x', date: today, start: 1, mins: 5 } };
  assert.ok((await call('write_docs', { ops: Array.from({ length: 51 }, (_, i) => ({ ...f, id: 'm' + i })) })).failed);
  await refused({ ...f, id: 'a/b' }, /slash/);

  // the same token straight at the database, past the MCP route
  const direct = createClient(local.API_URL, local.PUBLISHABLE_KEY, { accessToken: async () => tokens.access_token });
  assert.match((await direct.from('docs').update({ data: {} }).eq('collection', 'placed')).error.message, /read only/);
  assert.match((await direct.from('docs').delete().eq('id', 'b1')).error.message, /made by the user/);
  assert.match((await direct.from('docs').update({ data: {} }).eq('id', 'b1')).error.message, /made by the user/);
  assert.ok((await direct.from('docs').insert({ collection: 'bricks', id: 'z', data: { ...brick, mins: 5 } })).error);
});

test('import works once, on an empty database', async () => {
  const docs = [...sample(), { collection: 'rows', id: 'long', data: { course: 'c1', title: 'y'.repeat(80), mins: 30, did: '', done: false, date: today, order: 2, by: 'channel' } }];
  assert.match((await call('import_all', { docs })).text, /not empty/);
  await reset(sb, []);
  assert.ok((await call('import_all', { docs: [...docs, { collection: 'bricks', id: 'bad', data: { title: 'x', section: 'Sport', mins: 30 } }] })).failed);
  assert.equal((await sb.from('docs').select('id')).data.length, 0, 'all or nothing');
  assert.equal((await call('import_all', { docs })).value.imported, docs.length);
  assert.ok(await get(sb, 'placed', 'p1'));
  // an imported file with a longer name can still be ticked, and placed is closed again
  const { version } = await get(sb, 'rows', 'long');
  assert.equal((await call('write_docs', { ops: [{ op: 'merge', collection: 'rows', id: 'long', if_version: version, data: { done: true, doneOn: today } }] })).failed, false);
  assert.ok((await call('write_docs', { ops: [{ op: 'delete', collection: 'placed', id: 'p1', if_version: (await get(sb, 'placed', 'p1')).version }] })).failed);
  assert.ok((await call('import_all', { docs })).failed);
});

test('a change through MCP shows in the open app', async t => {
  await reset(sb);
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  await page.goto(APP);
  await enter(page);
  await page.locator('#b-b3').waitFor();
  await page.waitForTimeout(1500);
  const t0 = Date.now();
  const { value } = await call('add_task', { title: 'Through MCP', section: 'Studies', mins: 45 });
  await page.locator('#b-' + value.id).waitFor();
  t.diagnostic(`it showed after ${Date.now() - t0} ms`);
});
