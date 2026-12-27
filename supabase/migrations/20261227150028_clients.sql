-- Clients now sign in through Daily itself, with the same password. The MCP route reaches the database
-- with a key of its own, and whatever comes with that key is held to the rules for clients.
-- Supabase accounts open nothing any more.
alter table private.access add column client_key text; -- sha256, hex

create function private.caller() returns text
language sql stable security definer set search_path = '' as $$
  select case k.hash when a.server_key then 'server' when a.client_key then 'client' end
  from private.access a,
    (select encode(sha256(convert_to(nullif(current_setting('request.headers', true), '')::json ->> 'x-daily-key', 'UTF8')), 'hex') as hash) k
$$;
create or replace function private.who() returns uuid
language sql stable security definer set search_path = '' as $$
  select a.owner from private.access a where private.caller() is not null
$$;

drop policy "no passwords" on public.docs;
alter policy "only the owner" on public.docs to anon;
alter publication supabase_realtime drop table public.docs;

-- The same as before, but the key says who is asking.
create or replace function public.docs_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  problem text;
  importing boolean := coalesce(current_setting('daily.import', true), '') = 'on';
begin
  if private.caller() is distinct from 'client' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    if old.collection = 'placed' then
      raise exception 'placed is read only here: the user places the blocks' using errcode = 'P0001';
    end if;
    if old.collection = 'bricks' and old.data ->> 'by' = 'me' then
      raise exception 'bricks/% was made by the user and can''t be deleted here', old.id using errcode = 'P0001';
    end if;
    return old;
  end if;

  if new.collection = 'placed' and not importing then
    raise exception 'placed is read only here: the user places the blocks' using errcode = 'P0001';
  end if;

  if new.collection = 'bricks' and not importing then
    if tg_op = 'UPDATE' and old.data ->> 'by' = 'me' then
      if (old.data - 'done' - 'doneOn') is distinct from (new.data - 'done' - 'doneOn') then
        raise exception 'bricks/% was made by the user: only done and doneOn can change here', new.id using errcode = 'P0001';
      end if;
      return new; -- the user's own block is not checked against the rules below
    end if;
    if new.data ->> 'by' = 'me' then
      raise exception 'by can''t be "me" here: use "channel"' using errcode = 'P0001';
    end if;
    if tg_op = 'INSERT' and coalesce(new.data ->> 'by', '') not in ('channel', 'list') then
      raise exception 'a new block needs by "channel" (or "list" for a course file)' using errcode = 'P0001';
    end if;
  end if;

  problem := public.docs_problem(new.collection, case when tg_op = 'UPDATE' then old.data end, new.data, importing);
  if problem is not null then
    raise exception '%/%: %', new.collection, new.id, problem using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function public.write_docs(ops jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  op jsonb;
  i int;
  cur public.docs;
  want bigint;
  why text;
  conflicts jsonb := '[]';
  results jsonb := '[]';
  saved public.docs;
  me uuid := private.who();
begin
  if me is null then raise exception 'not signed in' using errcode = 'P0001'; end if;
  if jsonb_typeof(ops) is distinct from 'array' or jsonb_array_length(ops) not between 1 and 50 then
    raise exception 'ops must be a list of 1 to 50 changes' using errcode = 'P0001';
  end if;
  if (select count(distinct (o ->> 'collection', o ->> 'id')) from jsonb_array_elements(ops) o) <> jsonb_array_length(ops) then
    raise exception 'each document can appear only once in ops' using errcode = 'P0001';
  end if;

  -- lock what exists, always in the same order
  perform 1 from public.docs d
    where d.user_id = me and (d.collection, d.id) in (select o ->> 'collection', o ->> 'id' from jsonb_array_elements(ops) o)
    order by d.collection, d.id for update;

  for i in 0 .. jsonb_array_length(ops) - 1 loop
    op := ops -> i;
    if coalesce(op ->> 'op', '') not in ('set', 'merge', 'delete') then
      raise exception 'op must be set, merge or delete' using errcode = 'P0001';
    end if;
    if op ->> 'op' <> 'delete' and jsonb_typeof(op -> 'data') is distinct from 'object' then
      raise exception '% needs data, an object', op ->> 'op' using errcode = 'P0001';
    end if;
    want := (op ->> 'if_version')::bigint;
    select * into cur from public.docs d where d.user_id = me and d.collection = op ->> 'collection' and d.id = op ->> 'id';
    why := case
      when cur.id is null and want is not null then 'gone: this document does not exist any more'
      when cur.id is null and op ->> 'op' <> 'set' then 'missing: this document does not exist'
      when cur.id is not null and want is null then 'if_version is required: this document already exists'
      when cur.id is not null and want <> cur.version then 'changed: the document has a newer version'
    end;
    if why is not null then
      conflicts := conflicts || jsonb_build_object('index', i, 'collection', op ->> 'collection', 'id', op ->> 'id', 'reason', why,
        'current', case when cur.id is null then null else jsonb_build_object('version', cur.version, 'updated_at', cur.updated_at, 'data', cur.data) end);
    end if;
  end loop;
  if jsonb_array_length(conflicts) > 0 then
    return jsonb_build_object('ok', false, 'conflicts', conflicts);
  end if;

  for i in 0 .. jsonb_array_length(ops) - 1 loop
    op := ops -> i;
    saved := null;
    if op ->> 'op' = 'delete' then
      delete from public.docs d where d.user_id = me and d.collection = op ->> 'collection' and d.id = op ->> 'id';
    elsif op ->> 'if_version' is null then
      -- a document made by someone else since the check above fails on the key, and undoes everything
      insert into public.docs (user_id, collection, id, data) values (me, op ->> 'collection', op ->> 'id', op -> 'data') returning * into saved;
    else
      update public.docs d set data = case when op ->> 'op' = 'merge' then public.docs_merge(d.data, op -> 'data') else op -> 'data' end
        where d.user_id = me and d.collection = op ->> 'collection' and d.id = op ->> 'id' returning * into saved;
    end if;
    results := results || jsonb_build_object('collection', op ->> 'collection', 'id', op ->> 'id', 'op', op ->> 'op', 'version', saved.version);
  end loop;
  return jsonb_build_object('ok', true, 'results', results);
end $$;

create or replace function public.import_all(docs jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := private.who();
  n int;
begin
  if me is null then raise exception 'not signed in' using errcode = 'P0001'; end if;
  if jsonb_typeof(docs) is distinct from 'array' or jsonb_array_length(docs) = 0 then
    raise exception 'docs must be a list with at least one document' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('daily.import'));
  if exists (select 1 from public.docs d where d.user_id = me) then
    raise exception 'the database is not empty: import_all works only once, before anything else is saved' using errcode = 'P0001';
  end if;
  perform set_config('daily.import', 'on', true);
  insert into public.docs (user_id, collection, id, data)
    select me, d ->> 'collection', d ->> 'id', d -> 'data' from jsonb_array_elements(docs) d;
  get diagnostics n = row_count;
  perform set_config('daily.import', '', true);
  return jsonb_build_object('ok', true, 'imported', n);
end $$;

create or replace function private.password_try(from_address text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if private.caller() is distinct from 'server' then raise exception 'only for the app''s server' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('daily.tries'));
  delete from private.tries where at < now() - interval '15 minutes';
  if (select count(*) from private.tries t where t.address = from_address) >= 10 then return false; end if;
  insert into private.tries (address) values (from_address);
  return true;
end $$;

-- One row for each client that was let in. A code makes one and works once; each refresh token works once.
create table private.connections (
  id uuid primary key, -- the id of the code
  refresh uuid not null,
  previous uuid,
  used_at timestamptz not null default now(),
  ended boolean not null default false
);
revoke all on private.connections from public, anon, authenticated;

create function private.connection_start(code uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  made uuid;
begin
  if private.caller() is distinct from 'server' then raise exception 'only for the app''s server' using errcode = 'P0001'; end if;
  delete from private.connections where used_at < now() - interval '180 days';
  insert into private.connections (id, refresh) values (code, gen_random_uuid()) on conflict do nothing returning refresh into made;
  -- a code that comes twice may be stolen: what it opened ends
  if made is null then update private.connections set ended = true where id = code; end if;
  return made;
end $$;

-- The next refresh token, or null. An answer that got lost may be asked for again for a minute.
create function private.connection_refresh(connection uuid, token uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c private.connections;
begin
  if private.caller() is distinct from 'server' then raise exception 'only for the app''s server' using errcode = 'P0001'; end if;
  select * into c from private.connections where id = connection for update;
  if c.id is null or c.ended then return null; end if;
  if c.refresh = token then
    update private.connections set refresh = gen_random_uuid(), previous = token, used_at = now() where id = connection returning refresh into c.refresh;
    return c.refresh;
  end if;
  if c.previous = token and c.used_at > now() - interval '1 minute' then return c.refresh; end if;
  update private.connections set ended = true where id = connection;
  return null;
end $$;

create function public.connection_start(code uuid) returns uuid
language sql security invoker set search_path = '' as $$ select private.connection_start(code) $$;
create function public.connection_refresh(connection uuid, token uuid) returns uuid
language sql security invoker set search_path = '' as $$ select private.connection_refresh(connection, token) $$;

revoke all on public.docs from authenticated;
revoke execute on all functions in schema public, private from public, anon, authenticated;
revoke usage on schema private from authenticated;
grant execute on function private.caller(), private.who(), private.password_try(text), private.connection_start(uuid), private.connection_refresh(uuid, uuid),
  public.password_try(text), public.connection_start(uuid), public.connection_refresh(uuid, uuid), public.docs_state(),
  public.docs_problem(text, jsonb, jsonb, boolean), public.docs_guard(), public.docs_merge(jsonb, jsonb),
  public.write_docs(jsonb), public.import_all(jsonb) to anon;
