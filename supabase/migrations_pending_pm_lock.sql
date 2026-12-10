-- Locked rows and closed months, enforced by the database (not only by the console's buttons).
-- A pm_row that is locked, or in a month whose pm_meta says closed, keeps its money fields. Only a signed-in person
-- (not the server's sync) can unlock a row or reopen a month; then it can change. Refusals start with "LOCKED:" so the
-- console puts its copy back instead of retrying.
create or replace function public.pm_lock_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  money text[] := array['rentDue','rentReceived','otherIncome','pmFee','adminFee','leasingFee','lateFee','filters','repairs','repairItems',
                        'adjustments','reimbursement','applications','ownerPayout','paidOut','deductions','month','propertyId'];
  k text;
  person boolean := auth.uid() is not null;
  was_locked boolean := coalesce(OLD.data->'locked' = 'true'::jsonb, false);
  now_locked boolean := coalesce(NEW.data->'locked' = 'true'::jsonb, false);
  mon text := coalesce(OLD.data->>'month', split_part(OLD.id, '|', 1));
  closed boolean := false;
begin
  if NEW.kind <> 'pm_row' or TG_OP <> 'UPDATE' then return NEW; end if;
  select coalesce(d.data->'closed' = 'true'::jsonb, false) into closed
    from public.docs d where d.kind = 'pm_meta' and d.id = mon and not coalesce(d.deleted, false);
  closed := coalesce(closed, false);
  if not was_locked and not closed then return NEW; end if;
  if was_locked and not now_locked then
    if not person then raise exception 'LOCKED: % is locked — only a person can unlock it', mon; end if;
    if not closed then return NEW; end if;           -- a person unlocked it: it can change
  end if;
  if coalesce(NEW.deleted, false) and not coalesce(OLD.deleted, false) then
    raise exception 'LOCKED: % is % — its rows can''t be deleted', mon, case when closed then 'closed' else 'locked' end;
  end if;
  foreach k in array money loop
    if (OLD.data -> k) is distinct from (NEW.data -> k) then
      raise exception 'LOCKED: % is % — % can''t change', mon, case when closed then 'closed' else 'locked' end, k;
    end if;
  end loop;
  return NEW;
end $$;

drop trigger if exists pm_lock_guard on public.docs;
create trigger pm_lock_guard before update on public.docs for each row execute function public.pm_lock_guard();
