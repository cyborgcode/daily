-- Reminders on the phone. Every minute the database looks whether something is due, and only then
-- calls the app, which sends it. Times are in Africa/Tunis, like everywhere in Daily.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

alter table private.access add column tick_url text, add column tick_key text;

create table private.push_to (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  pass text not null, -- changes with the password, so that a new one also ends the reminders
  saved_at timestamptz not null default now()
);
create table private.push_sent (key text primary key, at timestamptz not null default now());
revoke all on private.push_to, private.push_sent from public, anon, authenticated;

-- What is due at a moment and wasn't sent: a block from 5 minutes before it starts, and from 8 to 9 PM
-- everything that is due tomorrow, together. A block that is moved is due again.
create function private.push_due(moment timestamptz) returns table (key text, kind text, items jsonb)
language sql stable security definer set search_path = '' as $$
  with t as (
    select to_char(l, 'YYYY-MM-DD') as day, to_char(l + interval '1 day', 'YYYY-MM-DD') as tomorrow, extract(epoch from l::time) / 60 as m
    from (select moment at time zone 'Africa/Tunis' as l) x
  ), mine as (
    select d.collection, d.id, d.data from public.docs d, private.access a
    where d.user_id = a.owner and coalesce(d.data ->> 'done', '') <> 'true'
  ), found as (
    select 'block:' || d.id || ':' || t.day || ':' || (d.data ->> 'start') as key, 'block' as kind, jsonb_build_array(d.data) as items
    from mine d, t
    where d.collection = 'placed' and d.data ->> 'date' = t.day
      and case when d.data ->> 'start' ~ '^\d{1,4}$' then (d.data ->> 'start')::int > t.m and (d.data ->> 'start')::int - 5 <= t.m else false end
    union all
    select 'due:' || t.tomorrow, 'due', jsonb_agg(d.data order by d.collection desc, d.id)
    from mine d, t
    where t.m >= 1200 and t.m < 1260
      and (d.collection = 'deadlines' and d.data ->> 'date' = t.tomorrow and coalesce(d.data ->> 'gone', '') <> 'true'
        or d.collection = 'bricks' and d.data ->> 'due' = t.tomorrow and d.data ->> 'once' = 'true')
    group by t.tomorrow
  )
  select f.key, f.kind, f.items from found f where not exists (select 1 from private.push_sent s where s.key = f.key)
$$;

create function private.tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  a private.access;
begin
  select * into a from private.access;
  if a.tick_url is null or not exists (select 1 from private.push_to) or not exists (select 1 from private.push_due(now())) then return; end if;
  perform net.http_post(url := a.tick_url, headers := jsonb_build_object('Content-Type', 'application/json', 'X-Daily-Tick', a.tick_key), body := '{}'::jsonb, timeout_milliseconds := 20000);
end $$;

create function private.server_only() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.caller() is distinct from 'server' then raise exception 'only for the app''s server' using errcode = 'P0001'; end if;
end $$;

create function private.push_save(endpoint text, p256dh text, auth text, pass text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.server_only();
  insert into private.push_to as p (endpoint, p256dh, auth, pass) values (push_save.endpoint, push_save.p256dh, push_save.auth, push_save.pass)
    on conflict on constraint push_to_pkey do update set p256dh = excluded.p256dh, auth = excluded.auth, pass = excluded.pass, saved_at = now();
  delete from private.push_to p where p.endpoint not in (select q.endpoint from private.push_to q order by q.saved_at desc limit 10);
end $$;
create function private.push_drop(endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.server_only();
  delete from private.push_to p where p.endpoint = push_drop.endpoint;
end $$;

-- Takes what is due, so that it is sent once, and says where to.
create function private.push_claim(pass text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  due jsonb;
begin
  perform private.server_only();
  delete from private.push_to p where p.pass <> push_claim.pass;
  delete from private.push_sent s where s.at < now() - interval '3 days';
  if not exists (select 1 from private.push_to) then return '{"to": [], "due": []}'; end if;
  with d as materialized (select * from private.push_due(now())),
    mine as (insert into private.push_sent (key) select d.key from d on conflict do nothing returning key)
  select coalesce(jsonb_agg(to_jsonb(d)), '[]') into due from d where d.key in (select mine.key from mine);
  return jsonb_build_object('due', due, 'to', (select jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth)) from private.push_to p));
end $$;
-- Nothing got through: it is due again at the next minute.
create function private.push_undo(keys text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.server_only();
  delete from private.push_sent s where s.key = any (keys);
end $$;

create function public.push_save(endpoint text, p256dh text, auth text, pass text) returns void
language sql security invoker set search_path = '' as $$ select private.push_save(endpoint, p256dh, auth, pass) $$;
create function public.push_drop(endpoint text) returns void
language sql security invoker set search_path = '' as $$ select private.push_drop(endpoint) $$;
create function public.push_claim(pass text) returns jsonb
language sql security invoker set search_path = '' as $$ select private.push_claim(pass) $$;
create function public.push_undo(keys text[]) returns void
language sql security invoker set search_path = '' as $$ select private.push_undo(keys) $$;

revoke execute on function private.push_due(timestamptz), private.tick(), private.server_only(),
  private.push_save(text, text, text, text), private.push_drop(text), private.push_claim(text), private.push_undo(text[]),
  public.push_save(text, text, text, text), public.push_drop(text), public.push_claim(text), public.push_undo(text[]) from public, anon, authenticated;
grant execute on function private.push_save(text, text, text, text), private.push_drop(text), private.push_claim(text), private.push_undo(text[]),
  public.push_save(text, text, text, text), public.push_drop(text), public.push_claim(text), public.push_undo(text[]) to anon;

select cron.schedule('daily reminders', '* * * * *', 'select private.tick()');
select cron.schedule('daily reminders, old runs', '17 3 * * *', $$delete from cron.job_run_details where end_time < now() - interval '1 day'$$);
