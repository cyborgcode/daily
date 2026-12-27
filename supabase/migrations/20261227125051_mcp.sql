-- What a connected client may write. A token made by the OAuth server carries a client_id claim and
-- the app's own session doesn't, so these rules also hold for a client that skips the MCP route.

-- The content rules. Only fields that this write adds or changes are checked, so that ticking an
-- imported document never fails on something old. A required field can't be left out or removed.
create function public.docs_problem(collection text, was jsonb, data jsonb, importing boolean) returns text
language plpgsql immutable set search_path = '' as $$
declare
  secs constant text[] := array['Studies', 'Papers', 'Personal'];
  f text;
  changed jsonb := '{}';
begin
  foreach f in array array['title', 'url', 'section', 'mins'] loop
    if data ? f and (was -> f) is distinct from (data -> f) then
      changed := changed || jsonb_build_object(f, data -> f);
    end if;
    if collection = 'bricks' and f <> 'url' and not importing and not data ? f and (was is null or was ? f) then
      return 'a block needs a title, a section and mins';
    end if;
  end loop;
  -- files and calendar events of the old page may have longer names, so the import only holds blocks to it
  if changed ? 'title' and not (importing and collection <> 'bricks')
    and (jsonb_typeof(data -> 'title') <> 'string' or btrim(data ->> 'title') = '' or length(data ->> 'title') > 60) then
    return 'title must be text of 1 to 60 characters';
  end if;
  if changed ? 'url' and (jsonb_typeof(data -> 'url') <> 'string' or data ->> 'url' !~ '^https://(drive|docs)[.]google[.]com/') then
    return 'url must start with https://drive.google.com/ or https://docs.google.com/';
  end if;
  -- a course may also be "other": the page keeps those out of its Courses part
  if changed ? 'section' and not (coalesce(data ->> 'section', '') = any (secs) or (collection = 'courses' and data ->> 'section' = 'other')) then
    return 'section must be Studies, Papers or Personal';
  end if;
  if collection = 'bricks' and changed ? 'mins' then
    if jsonb_typeof(data -> 'mins') <> 'number' then return 'mins must be a number'; end if;
    if (data ->> 'mins')::numeric not between 15 and 480 then return 'mins must be from 15 to 480'; end if;
  end if;
  return null;
end $$;

create function public.docs_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  problem text;
  importing boolean := coalesce(current_setting('daily.import', true), '') = 'on';
begin
  if coalesce(auth.jwt() ->> 'client_id', '') = '' then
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

create trigger docs_guard before insert or update or delete on public.docs
  for each row execute function public.docs_guard();

-- Objects merge field by field, everything else is replaced, {"__delete__": true} removes the field.
create function public.docs_merge(target jsonb, patch jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  k text;
  v jsonb;
  r jsonb := case when jsonb_typeof(target) = 'object' then target else '{}'::jsonb end;
begin
  for k, v in select * from jsonb_each(patch) loop
    if v = '{"__delete__": true}'::jsonb then
      r := r - k;
    elsif jsonb_typeof(v) = 'object' then
      r := jsonb_set(r, array[k], public.docs_merge(r -> k, v), true);
    else
      r := jsonb_set(r, array[k], v, true);
    end if;
  end loop;
  return r;
end $$;

-- Up to 50 changes, all or nothing. On a conflict nothing changes and the current documents come back.
create function public.write_docs(ops jsonb) returns jsonb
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
  me uuid := auth.uid();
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

-- Moves the data of the old page once: it needs an empty database.
create function public.import_all(docs jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := auth.uid();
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

revoke execute on all functions in schema public from public, anon;
grant execute on function public.docs_problem(text, jsonb, jsonb, boolean), public.docs_guard(), public.docs_merge(jsonb, jsonb),
  public.write_docs(jsonb), public.import_all(jsonb) to authenticated;
