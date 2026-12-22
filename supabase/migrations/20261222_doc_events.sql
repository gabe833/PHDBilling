-- Realtime carried every saved record whole to every open console tab: the hourly MagicDoor (1.4 MB), QuickBooks
-- (1.1 MB) and Nickel (0.5 MB) records went to each tab on every save, which blew through the plan's 5.5 GB egress
-- (Dec 2026). Tabs now listen to doc_events (which record changed, its version and size — no contents) and read a
-- record themselves only when they need it.
create table if not exists public.doc_events(
  kind text not null, id text not null, version int not null, deleted boolean not null default false,
  updated_at timestamptz not null default now(), bytes int not null default 0, email text not null default '',
  primary key(kind, id));
alter table public.doc_events enable row level security;
drop policy if exists doc_events_read on public.doc_events;
create policy doc_events_read on public.doc_events for select to authenticated
  using (is_staff() and (kind <> 'hr' or is_admin() or email = current_email()));
create index if not exists doc_events_updated on public.doc_events(updated_at);

create or replace function public.doc_events_note() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.doc_events(kind, id, version, deleted, updated_at, bytes, email)
  values (new.kind, new.id, coalesce(new.version, 0), coalesce(new.deleted, false), coalesce(new.updated_at, now()),
          coalesce(octet_length(new.data::text), 0), case when new.kind = 'hr' then lower(coalesce(new.data->>'email', '')) else '' end)
  on conflict (kind, id) do update set version = excluded.version, deleted = excluded.deleted, updated_at = excluded.updated_at,
    bytes = excluded.bytes, email = excluded.email;
  return null;
end $$;
drop trigger if exists docs_events on public.docs;
create trigger docs_events after insert or update on public.docs for each row execute function public.doc_events_note();

insert into public.doc_events(kind, id, version, deleted, updated_at, bytes, email)
select kind, id, coalesce(version, 0), coalesce(deleted, false), coalesce(updated_at, now()), coalesce(octet_length(data::text), 0),
       case when kind = 'hr' then lower(coalesce(data->>'email', '')) else '' end from public.docs
on conflict (kind, id) do nothing;

alter publication supabase_realtime add table public.doc_events;
alter publication supabase_realtime drop table public.docs;
