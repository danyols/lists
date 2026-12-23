-- Everything Lists needs. In your Supabase project: SQL Editor → New query → paste all of this → Run.
-- Safe to run again: it only adds what's missing and never deletes lists.
-- (Supabase may warn that it's "destructive" because of the "drop policy" lines. Each one is put straight back.)

-- One row per list. Items are stored inside the row as JSON.
create table if not exists public.lists (
  user_id    uuid    not null default auth.uid() references auth.users on delete cascade,
  id         text    not null,
  title      text    not null default '',
  items      jsonb   not null default '[]'::jsonb,
  pos        double precision not null default 0,       -- order of the list
  deleted    boolean not null default false,            -- kept so deletes reach other devices
  updated_at bigint  not null,                          -- ms since 1970; also the row's version number
  primary key (user_id, id)
);
-- Times of last change and deleted items, for merging item by item (see app/merge.js).
alter table public.lists add column if not exists meta jsonb not null default '{}'::jsonb;

-- Let signed-in users use the table at all (newer projects don't grant this automatically).
-- Row level security below still limits each person to their own rows. Signed-out visitors get nothing.
grant select, insert, update, delete on public.lists to authenticated;

-- Row level security: people can only see and change their own lists.
alter table public.lists enable row level security;

drop policy if exists "read own lists"   on public.lists;
drop policy if exists "add own lists"    on public.lists;
drop policy if exists "edit own lists"   on public.lists;
drop policy if exists "remove own lists" on public.lists;
create policy "read own lists"   on public.lists for select using ((select auth.uid()) = user_id);
create policy "add own lists"    on public.lists for insert with check ((select auth.uid()) = user_id);
create policy "edit own lists"   on public.lists for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "remove own lists" on public.lists for delete using ((select auth.uid()) = user_id);

-- Live updates between devices.
do $$ begin
  alter publication supabase_realtime add table public.lists;
exception when duplicate_object then null;
end $$;

/* ---------- sharing ---------- */

-- A share link is a long random secret. Whoever has it can see and change that one list, without an account.
-- Deleting the row turns the link off.
create table if not exists public.share_links (
  token      text primary key check (length(token) >= 22),
  user_id    uuid not null default auth.uid(),
  list_id    text not null,
  created_at timestamptz not null default now(),
  unique (user_id, list_id),
  foreign key (user_id, list_id) references public.lists (user_id, id) on delete cascade
);
alter table public.share_links enable row level security;
grant select, insert, delete on public.share_links to authenticated;

drop policy if exists "read own share links"   on public.share_links;
drop policy if exists "add own share links"    on public.share_links;
drop policy if exists "remove own share links" on public.share_links;
create policy "read own share links"   on public.share_links for select using ((select auth.uid()) = user_id);
create policy "add own share links"    on public.share_links for insert with check ((select auth.uid()) = user_id);
create policy "remove own share links" on public.share_links for delete using ((select auth.uid()) = user_id);

-- Reading a shared list. p_rev is the version the caller already has.
create or replace function public.shared_list(p_token text, p_rev bigint default null)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce((
    select case when l.updated_at = p_rev then '{"same": true}'::jsonb
      else jsonb_build_object('id', l.id, 'title', l.title, 'items', l.items, 'meta', l.meta, 'updated_at', l.updated_at) end
    from public.share_links s
    join public.lists l on l.user_id = s.user_id and l.id = s.list_id
    where s.token = p_token and not l.deleted
  ), '{"gone": true}'::jsonb);
$$;

-- Saving a shared list. Refused if someone else saved since p_rev; the app then merges and tries again.
create or replace function public.save_shared_list(p_token text, p_rev bigint, p_title text, p_items jsonb, p_meta jsonb)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_user uuid; v_list text; v_now bigint;
begin
  if p_title is null or p_items is null or p_meta is null
     or jsonb_typeof(p_items) <> 'array' or jsonb_typeof(p_meta) <> 'object'
     or length(p_title) > 1000 or length(p_items::text) + length(p_meta::text) > 1000000 then
    raise exception 'That list is too big or not valid';
  end if;
  select l.user_id, l.id into v_user, v_list
    from public.share_links s
    join public.lists l on l.user_id = s.user_id and l.id = s.list_id
    where s.token = p_token and not l.deleted;
  if not found then return '{"gone": true}'::jsonb; end if;
  v_now := greatest(p_rev + 1, (extract(epoch from clock_timestamp()) * 1000)::bigint);
  update public.lists
    set title = p_title, items = p_items, meta = p_meta, updated_at = v_now
    where user_id = v_user and id = v_list and updated_at = p_rev and not deleted;
  if not found then return '{"conflict": true}'::jsonb; end if;
  return jsonb_build_object('updated_at', v_now);
end;
$$;
revoke all on function public.shared_list(text, bigint) from public;
revoke all on function public.save_shared_list(text, bigint, text, jsonb, jsonb) from public;
grant execute on function public.shared_list(text, bigint) to anon, authenticated;
grant execute on function public.save_shared_list(text, bigint, text, jsonb, jsonb) to anon, authenticated;

/* ---------- lock screen widget ---------- */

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

-- Tell the API about the new tables and functions right away.
notify pgrst, 'reload schema';
