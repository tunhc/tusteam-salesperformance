-- ============================================================================
-- "Kế hoạch cũ" on Kế hoạch deal (deal-plan.html): the rows of the sheet 5_PLAN_DEAL of the old Excel file, to look up only.
-- "Dự báo đúng tới đâu" (deal-forecast.js) reads it too. Nothing else does: not the budget, not the overlap warning, not the last deal of a SKU, not sku_used().
-- The rows come from the SQL file that tools/deal_plan_old.py writes outside the repo; it replaces all of them, so loading twice is fine.
-- Run after supabase_auth.sql and supabase_guest.sql (is_member). Safe to re-run, the rows stay.
-- Tests: tests/deal-plan-old.test.sql, tests/deal-plan-old.test.py (test database only).
-- ============================================================================

create table if not exists deal_plan_old (
  row_no int primary key,                                             -- the row in the sheet: two equal rows of the file stay two rows
  sku    text not null check (btrim(sku) <> ''),                      -- as in the file; may not be on the dashboard
  cells  jsonb not null check (jsonb_typeof(cells) = 'object')        -- the other cells, keys as in tools/deal_plan_old.py; a blank cell has no key
);

-- Members and guests read; nobody writes from the browser, a leader neither
alter table deal_plan_old enable row level security;
drop policy if exists "member read deal_plan_old" on deal_plan_old;
create policy "member read deal_plan_old" on deal_plan_old for select to authenticated using ((select public.is_member()));
revoke all on deal_plan_old from anon, authenticated;
grant select on deal_plan_old to authenticated;
grant all on deal_plan_old to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'ai_reader') then
    grant select on deal_plan_old to ai_reader;
    drop policy if exists "ai_reader read deal_plan_old" on deal_plan_old;
    create policy "ai_reader read deal_plan_old" on deal_plan_old for select to ai_reader using (true);
  end if;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, false expected (the browser reads the old plan and cannot write it; nobody reads it without signing in)
select has_table_privilege('authenticated', 'deal_plan_old', 'select') can_read, has_table_privilege('authenticated', 'deal_plan_old', 'insert, update, delete, truncate') can_write,
       has_table_privilege('anon', 'deal_plan_old', 'select') anon_can_read;
