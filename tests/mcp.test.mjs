// The whole OAuth flow, then every tool, then every refusal. Needs the same set-up as app.test.mjs.
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { SignJWT } from 'jose';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { allow, APP, clientKey, enter, get, launch, phone, plus, prepare, reset, sample, settings, sql, today, until, withKey } from './helpers.mjs';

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

before(async () => { prepare(); browser = await launch(); sb = withKey(settings.DATA_KEY); await reset(sb); });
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
    assert.equal(body.authorization_servers[0], APP);
  }
  as = (await json(APP + '/.well-known/oauth-authorization-server')).body;
  assert.equal(as.issuer, APP);
  assert.ok(as.code_challenge_methods_supported.includes('S256'));
});

test('allow, swap the code, refresh', async t => {
  const got = [];
  const callback = createServer((q, r) => { got.push(new URL(q.url, 'http://x').searchParams); r.end('ok'); }).listen(0);
  t.after(() => callback.close());
  const redirect = `http://localhost:${callback.address().port}/callback`;
  client = (await register('http://localhost:1/callback')).body; // the port may differ
  assert.ok(client.client_id);
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));

  let a = authorize(client.client_id, redirect);
  await page.goto(a.url);
  await page.getByText('wants to use your Daily').waitFor();
  assert.match(await page.locator('#gate').textContent(), /Some app wants.*localhost:\d+/s);
  await page.screenshot({ path: 'test-results/consent.png' });
  await page.getByRole('button', { name: 'Deny' }).click();
  await until(() => got.length === 1);
  assert.deepEqual([got[0].get('error'), got[0].get('state'), got[0].get('code')], ['access_denied', 'st4te', null]);

  // signed in to the app, it still takes the password
  await page.goto(APP);
  await enter(page);
  await page.waitForURL(APP + '/');
  async function code() {
    const n = got.length;
    a = authorize(client.client_id, redirect);
    await page.goto(a.url);
    if (!n || n === 1) { await allow(page, 'not the password'); await page.getByText('That password is wrong.').waitFor(); }
    await allow(page);
    await until(() => got.length === n + 1);
    assert.deepEqual([got[n].get('state'), got[n].get('iss')], ['st4te', APP]);
    return { grant_type: 'authorization_code', code: got[n].get('code'), redirect_uri: redirect, client_id: client.client_id, code_verifier: a.verifier, resource: MCP };
  }
  const form = await code();
  const other = (await register(redirect)).body.client_id;
  for (const [why, bad] of Object.entries({ verifier: { code_verifier: url64(randomBytes(32)) }, 'no verifier': { code_verifier: '' }, client: { client_id: other }, address: { redirect_uri: 'http://localhost:1/callback' }, resource: { resource: 'https://evil.example/mcp' }, grant: { grant_type: 'password' } }))
    assert.equal((await exchange({ ...form, ...bad })).status, 400, why);
  const ok = await exchange(form);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.headers.get('cache-control'), 'no-store');

  const refresh = (refresh_token, client_id = client.client_id) => exchange({ grant_type: 'refresh_token', refresh_token, client_id });
  assert.equal((await refresh(ok.body.refresh_token, other)).status, 400, 'the token of another client');
  assert.equal((await refresh(ok.body.access_token)).status, 400, 'an access token is no refresh token');
  const second = await refresh(ok.body.refresh_token);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal((await refresh(ok.body.refresh_token)).status, 200, 'asked again at once: the answer was lost');
  sql("update private.connections set used_at = now() - interval '2 minutes'");
  assert.equal((await refresh(ok.body.refresh_token)).status, 400, 'an old one later');
  assert.equal((await refresh(second.body.refresh_token)).status, 400, 'and that ends the connection');

  // a code that comes twice ends what it opened
  const again = await code();
  const one = await exchange(again);
  assert.equal(one.status, 200);
  assert.equal((await exchange(again)).status, 400);
  assert.equal((await refresh(one.body.refresh_token)).status, 400);
  assert.equal((await exchange(again)).status, 400);

  tokens = (await exchange(await code())).body;
  mcp = await connect(tokens.access_token);
  assert.deepEqual(errors, []);
});

test('only known callbacks and good requests', async t => {
  for (const [uri, ok] of [['https://claude.ai/api/mcp/auth_callback', true], ['http://127.0.0.1:9/callback', true], ['https://evil.example/callback', false], ['http://localhost:9/other', false], ['http://localhost.evil.example/callback', false], ['http://localhost@evil.example/callback', false], ['https://claude.ai/api/mcp/auth_callback?x=1', false], ['javascript:alert(1)', false]])
    assert.equal((await register(uri)).status, ok ? 201 : 400, uri);
  const id = (await register('https://claude.ai/api/mcp/auth_callback')).body.client_id;
  const consent = (body, address = 'c') => json(APP + '/api/consent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': address }, body: JSON.stringify(body) });
  const query = (more = {}) => { const q = new URL(authorize(id, 'https://claude.ai/api/mcp/auth_callback').url).searchParams; for (const [k, v] of Object.entries(more)) v === null ? q.delete(k) : q.set(k, v); return String(q); };
  // no way back for an address or an app that isn't registered
  for (const bad of [{ redirect_uri: 'https://evil.example/callback' }, { redirect_uri: 'http://localhost:9/callback' }, { client_id: 'x' }, { client_id: id.slice(0, -4) + 'AAAA' }]) {
    const r = await consent({ action: 'approve', query: query(bad), password: settings.DAILY_PASSWORD });
    assert.deepEqual([r.status, r.body.redirect], [400, undefined], JSON.stringify(bad));
  }
  for (const [bad, error] of [[{ response_type: 'token' }, 'unsupported_response_type'], [{ code_challenge: null }, 'invalid_request'], [{ code_challenge_method: 'plain' }, 'invalid_request'], [{ resource: 'https://evil.example' }, 'invalid_target']]) {
    const u = new URL((await consent({ action: 'approve', query: query(bad), password: settings.DAILY_PASSWORD })).body.redirect);
    assert.deepEqual([u.origin, u.searchParams.get('error'), u.searchParams.get('code')], ['https://claude.ai', error, null]);
  }
  assert.equal((await consent({ action: 'approve', query: query() })).status, 400, 'no password');
  for (let i = 0; i < 10; i++) assert.equal((await consent({ action: 'approve', query: query(), password: 'wrong' }, 'd')).status, 403);
  assert.equal((await consent({ action: 'approve', query: query(), password: settings.DAILY_PASSWORD }, 'd')).status, 429);
  const ctx = await phone(browser);
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  await page.goto(`${APP}/oauth/consent?${query({ redirect_uri: 'https://evil.example/callback' })}`);
  await page.getByText('an address that Daily doesn’t know').waitFor();
  assert.equal(await page.getByRole('button').count(), 0);
});

test('tokens that are refused', async () => {
  const cookie = (await fetch(APP + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': 'e' }, body: JSON.stringify({ password: settings.DAILY_PASSWORD }) })).headers.get('set-cookie').split(';')[0];
  const [h, p, s] = tokens.access_token.split('.');
  const key = (kind, password = settings.DAILY_PASSWORD) => createHmac('sha256', settings.DATA_KEY).update(kind + ':' + password).digest();
  const make = (k, more = {}) => new SignJWT({ iss: APP, aud: MCP, sub: 'owner', client: 'x', id: 'x', ...more }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(more.exp ?? '1h').sign(k);
  assert.notEqual((await fetch(MCP, { method: 'POST', headers: { Authorization: `Bearer ${await make(key('access'))}` } })).status, 401, 'the test makes good ones');
  for (const [why, token] of Object.entries({
    'the app session': cookie.split('=')[1], 'a refresh token': tokens.refresh_token, 'a changed signature': `${h}.${p}.${s.slice(0, -4)}AAAA`, 'no signature': `${url64('{"alg":"none"}')}.${p}.`, rubbish: 'x',
    'the keys': settings.DATA_KEY, 'an older password': await make(key('access', 'an-older-password')), 'another kind': await make(key('code')), expired: await make(key('access'), { exp: 2 }),
    'another audience': await make(key('access'), { aud: 'https://evil.example' }), 'another issuer': await make(key('access'), { iss: 'https://evil.example' }),
  })) {
    const r = await fetch(MCP, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    assert.equal(r.status, 401, why);
    assert.match(r.headers.get('www-authenticate'), /resource_metadata="/, why);
  }
  assert.equal((await fetch(MCP, { method: 'POST', headers: { cookie } })).status, 401, 'the cookie');
  assert.equal((await fetch(`${MCP}?access_token=${tokens.access_token}`, { method: 'POST' })).status, 401, 'in the URL');
  assert.equal((await fetch(APP + '/api/docs', { headers: { Authorization: `Bearer ${tokens.access_token}`, cookie: '__Host-daily=' + tokens.access_token } })).status, 401, 'a client is not the app');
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

  // the key for clients straight at the database, past the MCP route
  const direct = withKey(clientKey);
  assert.ok((await direct.rpc('password_try', { from_address: 'x' })).error);
  assert.ok((await direct.rpc('connection_start', { code: crypto.randomUUID() })).error);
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
