-- =============================================================================
-- Dashboard load speed: run once in the Supabase SQL Editor (safe to run again).
-- Nothing here changes who can read or write what; the dashboard works without it, only slower.
-- =============================================================================

-- 1. Row Level Security checked once per query instead of once per row.
--    The "member …" policies (supabase_auth.sql, part B) are `using (public.is_member())`. That
--    function is security definer, so Postgres cannot inline it and calls it again for every row
--    a query reads, each call searching team_members. A month of sales_daily, or a sales_by_sku
--    window, reads thousands of rows: measured 1–4.5 s for queries that should take milliseconds.
--    Wrapped in a sub-select the result is computed once per query (Supabase docs: "RLS performance
--    recommendations → wrap functions with SELECT"). Same rule, same result for every row.
do $$
declare r record;
begin
  for r in select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public'
  loop
    if r.qual ~ '^\(?(public\.)?is_(member|lead)\(\)\)?$' then
      execute format('alter policy %I on public.%I using ((select public.%s))', r.policyname, r.tablename,
        substring(r.qual from 'is_(?:member|lead)\(\)'));
    end if;
    if r.with_check ~ '^\(?(public\.)?is_(member|lead)\(\)\)?$' then
      execute format('alter policy %I on public.%I with check ((select public.%s))', r.policyname, r.tablename,
        substring(r.with_check from 'is_(?:member|lead)\(\)'));
    end if;
  end loop;
end $$;

-- 2. Latest incoming snapshot (v2.js: incoming_weekly … order by snapshot_date desc limit 1) without
--    sorting every snapshot the table keeps.
create index if not exists idx_incoming_snapshot on incoming_weekly(snapshot_date desc, week_start);

-- 3. Months that have a target, for the month picker. Without this function the dashboard reads the
--    month column of every targets_monthly row (one row per SKU per month) on every load.
create or replace function target_months()
returns table (month date)
language sql stable as $$
  select distinct month from targets_monthly order by month
$$;
revoke execute on function target_months() from public, anon;
grant execute on function target_months() to authenticated, service_role;

-- check: every policy below should read ( SELECT is_member() AS is_member ) or similar, not is_member()
-- select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2;
