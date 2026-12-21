-- Run this once in your Supabase project: SQL Editor → New query → paste → Run.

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

-- Lock screen widget: see widget.sql (same content, run it if you set up before the widget existed).
-- A widget link is a long random secret that can only READ one person's lists.
create table if not exists public.widget_tokens (
  token      text primary key check (length(token) >= 32),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.widget_tokens enable row level security;
grant select, insert, delete on public.widget_tokens to authenticated;

drop policy if exists "read own widget links"   on public.widget_tokens;
drop policy if exists "add own widget links"    on public.widget_tokens;
drop policy if exists "remove own widget links" on public.widget_tokens;
create policy "read own widget links"   on public.widget_tokens for select using ((select auth.uid()) = user_id);
create policy "add own widget links"    on public.widget_tokens for insert with check ((select auth.uid()) = user_id);
create policy "remove own widget links" on public.widget_tokens for delete using ((select auth.uid()) = user_id);

-- The widget calls this with its secret and gets that person's lists back (read-only).
-- A wrong or deleted secret returns an empty list.
create or replace function public.widget_lists(p_token text)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'items', l.items) order by l.pos),
    '[]'::jsonb)
  from public.lists l
  join public.widget_tokens t on t.user_id = l.user_id
  where t.token = p_token and not l.deleted;
$$;
revoke all on function public.widget_lists(text) from public;
grant execute on function public.widget_lists(text) to anon, authenticated;
