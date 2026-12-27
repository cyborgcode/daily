-- One table keeps the page's document model.

create sequence public.docs_version;

create table public.docs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  collection text not null,
  id text not null,
  data jsonb not null,
  version bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, collection, id),
  constraint docs_collection check (collection in ('bricks', 'placed', 'fixed', 'courses', 'rows', 'deadlines', 'today')),
  -- the page splits 'collection/id' at the slash
  constraint docs_id check (length(id) between 1 and 200 and position('/' in id) = 0),
  constraint docs_today check (collection <> 'today' or id in ('info', 'backup')),
  constraint docs_data check (jsonb_typeof(data) = 'object')
);

-- Every write takes the next number, so a document that is deleted and made again never repeats a version.
create function public.docs_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.version := nextval('public.docs_version');
  new.updated_at := now();
  return new;
end $$;

create trigger docs_stamp before insert or update on public.docs
  for each row execute function public.docs_stamp();

alter table public.docs enable row level security;
create policy "read own" on public.docs for select to authenticated using (user_id = (select auth.uid()));
create policy "add own" on public.docs for insert to authenticated with check (user_id = (select auth.uid()));
create policy "change own" on public.docs for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "remove own" on public.docs for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.docs from public, anon, authenticated;
revoke all on sequence public.docs_version from public, anon, authenticated;
grant select, insert, update, delete on public.docs to authenticated;
revoke execute on function public.docs_stamp() from public, anon, authenticated;

alter publication supabase_realtime add table public.docs;
