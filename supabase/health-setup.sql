-- Errors the console and the server functions hit, kept so the Sync health page can show them (newest first).
-- Staff can add their own browser's errors and read them all; the functions write with the service key.
create table if not exists public.app_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null,              -- 'browser' | 'magicdoor' | 'payments' | 'qbo'
  who text,                          -- the signed-in person (browser) or null
  message text not null,
  detail text,                       -- where it happened (stack top, mode, page)
  build text                         -- the console version that hit it
);
create index if not exists app_errors_at on public.app_errors (at desc);
alter table public.app_errors enable row level security;
drop policy if exists app_errors_read on public.app_errors;
create policy app_errors_read on public.app_errors for select using (public.is_staff());
drop policy if exists app_errors_add on public.app_errors;
create policy app_errors_add on public.app_errors for insert with check (public.is_staff() and source = 'browser' and coalesce(who, '') = coalesce(public.current_email(), ''));

-- Every change to one rental-month row, field by field, from the saved copies the audit log keeps — people's edits and
-- the automatic ones (MagicDoor sync, Nickel) alike. Read with the caller's own rights (audit_read applies).
create or replace function public.pm_history(p_doc text, lim integer default 100)
returns table(at timestamptz, actor text, action text, diff jsonb)
language sql stable set search_path = public as $$
  select x.at, x.who, x.action, x.diff from (
    select a.at, a.id,
           coalesce(nullif(a.actor, ''), nullif(a.data->>'updatedBy', ''), 'automatic') as who,
           a.action,
           case when lag(a.data) over w is null then null else public.jsonb_diff(lag(a.data) over w, a.data) end as diff
    from public.audit_log a
    where a.kind = 'pm_row' and a.doc_id = p_doc
    window w as (order by a.at, a.id)
  ) x
  where x.diff is null or jsonb_array_length(x.diff) > 0
  order by x.at desc, x.id desc
  limit least(greatest(coalesce(lim, 100), 1), 500)
$$;
