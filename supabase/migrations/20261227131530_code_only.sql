-- The app signs in with the emailed code only. The sign-in server also takes passwords, so a session
-- that came from one reads and writes nothing.
create policy "no passwords" on public.docs as restrictive for all to authenticated
  using (not coalesce((select auth.jwt()) -> 'amr', '[]') @> '[{"method": "password"}]')
  with check (not coalesce((select auth.jwt()) -> 'amr', '[]') @> '[{"method": "password"}]');
