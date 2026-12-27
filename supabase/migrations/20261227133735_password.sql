-- The app now signs in with one password that its own server checks, so the browser no longer talks to
-- the database. The server proves itself with a key; only the hash of that key is kept here.
create schema private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;

create table private.access (
  only_one boolean primary key default true check (only_one),
  owner uuid not null default '00000000-0000-0000-0000-000000000000', -- whose documents they are
  server_key text -- sha256, hex
);
insert into private.access default values;
revoke all on private.access from public, anon, authenticated;

-- The owner, for the app's server and for the owner's own session. Nothing for anyone else.
create function private.who() returns uuid
language sql stable security definer set search_path = '' as $$
  select a.owner from private.access a
  where a.owner = auth.uid()
    or (auth.uid() is null and a.server_key = encode(sha256(convert_to(
      nullif(current_setting('request.headers', true), '')::json ->> 'x-daily-key', 'UTF8')), 'hex'))
$$;
revoke execute on function private.who() from public;
grant execute on function private.who() to anon, authenticated;

alter table public.docs drop constraint docs_user_id_fkey; -- the owner needs no account yet
alter table public.docs alter column user_id set default private.who();
drop policy "read own" on public.docs;
drop policy "add own" on public.docs;
drop policy "change own" on public.docs;
drop policy "remove own" on public.docs;
create policy "only the owner" on public.docs for all to anon, authenticated
  using (user_id = (select private.who())) with check (user_id = (select private.who()));
grant select, insert, update, delete on public.docs to anon;

-- What changed, by collection: the open page asks this every few seconds.
create function public.docs_state() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.collection, s.stamp), '{}')
  from (select d.collection, max(d.version) || ':' || count(*) as stamp from public.docs d group by d.collection) s
$$;

-- Ten tries of the password in 15 minutes from one address.
create table private.tries (address text not null, at timestamptz not null default now());
create index on private.tries (address, at);
revoke all on private.tries from public, anon, authenticated;

create function private.password_try(from_address text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if private.who() is null then raise exception 'only for the app''s server' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('daily.tries'));
  delete from private.tries where at < now() - interval '15 minutes';
  if (select count(*) from private.tries t where t.address = from_address) >= 10 then return false; end if;
  insert into private.tries (address) values (from_address);
  return true;
end $$;
create function public.password_try(from_address text) returns boolean
language sql security invoker set search_path = '' as $$ select private.password_try(from_address) $$;

revoke execute on function private.password_try(text), public.password_try(text), public.docs_state() from public, anon, authenticated;
grant execute on function private.password_try(text), public.password_try(text), public.docs_state() to anon;
