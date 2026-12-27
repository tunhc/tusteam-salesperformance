-- ============================================================================
-- Units sold per SKU and day / week / month in one answer. Reads only, stores nothing. Safe to re-run.
-- For the tabs Inventory and VM deal (INV.unitsOf in inventory.js): AMS 3M, AMS of the year, the forecast.
-- The same units as sales_trend_by_sku() (supabase_schema_v2.sql), which gives one row a SKU and day with every
-- metric, so a year of it took about 70 requests of 1000 rows.
-- Run AFTER supabase_schema_v2.sql.
--   → {"periods": [date, …] the periods with a row in sales_daily, in order,
--      "units": {sku: [units per period, null = no row for that SKU]}}
-- security invoker: whoever may not read sales_daily gets nothing
-- ============================================================================
create or replace function units_by_sku(p_from date, p_to date, p_grain text default 'day', p_skus text[] default null) returns jsonb
language sql stable set search_path = public as $$
  with s as materialized (
    select sku, case p_grain when 'day' then date when 'week' then date - extract(dow from date)::int else date_trunc('month', date)::date end as d,
           coalesce(sum(units), 0) as u
    from sales_daily where date between p_from and p_to and (p_skus is null or sku = any(p_skus)) group by 1, 2),
  p as materialized (select distinct d from s), k as (select distinct sku from s),
  r as (select k.sku, jsonb_agg(s.u order by p.d) as u from k cross join p left join s on s.sku = k.sku and s.d = p.d group by k.sku)
  select jsonb_build_object('periods', (select coalesce(jsonb_agg(d order by d), '[]') from p), 'units', (select coalesce(jsonb_object_agg(sku, u), '{}') from r))
$$;
revoke all on function units_by_sku(date, date, text, text[]) from public, anon;
grant execute on function units_by_sku(date, date, text, text[]) to authenticated, service_role;
