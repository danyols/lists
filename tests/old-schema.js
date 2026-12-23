// What supabase/schema.sql was before merging and sharing, for testing the upgrade.
exports.OLD_SCHEMA = `-- Run this once in your Supabase project: SQL Editor → New query → paste → Run.

-- One row per list. Items are stored inside the row as JSON.
create table if not exists public.lists (
  user_id    uuid    not null default auth.uid() references auth.users on delete cascade,
  id         text    not null,
  title      text    not null default '',
  items      jsonb   not null default '[]'::jsonb,
  pos        double precision not null default 0,       -- order of the list
  deleted    boolean not null default false,            -- kept so deletes reach other devices
  updated_at bigint  not null,                          -- ms since 1970, set by the device
  primary key (user_id, id)
);

-- Let signed-in users use the table at all (newer projects don't grant this automatically).
-- Row level security below still limits each person to their own rows. Signed-out visitors get nothing.
grant select, insert, update, delete on public.lists to authenticated;

-- Row level security: people can only see and change their own lists.
alter table public.lists enable row level security;

create policy "read own lists"   on public.lists for select using ((select auth.uid()) = user_id);
create policy "add own lists"    on public.lists for insert with check ((select auth.uid()) = user_id);
create policy "edit own lists"   on public.lists for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "remove own lists" on public.lists for delete using ((select auth.uid()) = user_id);

-- Live updates between devices.
alter publication supabase_realtime add table public.lists;

`;
