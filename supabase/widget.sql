-- Lock screen / home screen widget (Scriptable). Run once: SQL Editor → New query → paste → Run.
-- Safe to run again.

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
