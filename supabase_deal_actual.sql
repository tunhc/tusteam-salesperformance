-- ============================================================================
-- Kế hoạch deal: what the SKUs of a list of deals really sold on the days of the deals. Reads only, stores nothing. Safe to re-run.
--   deal_sales()   one row per SKU and day out of sales_daily, and the cost of each SKU, for the comparison with the plan (DealActual in deal-actual.js, the only formula)
-- Run AFTER supabase_deal_plan.sql (deal_today), supabase_schema_v3.sql (cm3_inputs) and supabase_inventory_daily.sql (inventory_daily).
-- Tests: tests/deal-actual.test.sql (test database only).
-- ============================================================================

-- p_deals: [{"sku", "start_date", "end_date"}], any list of deals; two deals of a SKU on the same day give that day once.
--          The page asks from 30 days before a deal (DealActual.ask), for the uplift against BAU
--   through  the team's latest day with sales before today in US Pacific, the same rule as deal_budget. Nothing after it is read
--   days     {day: only the hourly file is in} for the days of these deals on which any SKU of the team sold; a day that is not there has no sales yet
--   sales    [[sku, date, units, gmv, promo, promo_deal, promo_coupon, promo_discount, ads, ordered_nmv, glance_views]]
--   oos      [[sku, date]] the days on which the stock table knows the SKU and has nothing to sell of it, at Amazon or at Y4A. A day it knows nothing about is not there
--   costs    {sku: its row of cm3_inputs()}, no key = no cost row
-- security invoker: whoever may not read sales_daily gets nothing
create or replace function deal_sales(p_deals jsonb) returns jsonb
language sql stable set search_path = public as $$
  with t as (select max(date) through from sales_daily where units > 0 and date < deal_today()),
  k as materialized (select distinct x.sku, g::date as day from t, jsonb_to_recordset(p_deals) x(sku text, start_date date, end_date date), generate_series(x.start_date, least(x.end_date, t.through), interval '1 day') g),
  -- the hourly file puts Vendor Central deals and discounts together (hourly.ts); the daily file replaces that day later. "daily" wins, as in pull-hourly
  d as (select k.day date, x.hourly from (select distinct day from k) k cross join lateral
    (select bool_or(source_file ilike '%hourly%') and not bool_or(source_file ilike '%daily%') hourly, bool_or(units > 0) sold from sales_daily where date = k.day) x where x.sold),
  -- lateral with limit 1 (a SKU has one row a day): looks up these days only. As a plain join the planner reads the whole table, seconds when it is not in memory
  s as (select x.* from k cross join lateral (select * from sales_daily where sku = k.sku and date = k.day limit 1) x)
  select jsonb_build_object('through', t.through,
    'days', (select coalesce(jsonb_object_agg(date, coalesce(hourly, false)), '{}') from d),
    'sales', (select coalesce(jsonb_agg(jsonb_build_array(sku, date, coalesce(units, 0), coalesce(gmv, 0), coalesce(promo, 0), coalesce(promo_deal, 0), coalesce(promo_coupon, 0), coalesce(promo_discount, 0), coalesce(ads, 0), coalesce(ordered_nmv, 0), coalesce(glance_views, 0)) order by sku, date), '[]') from s),
    'oos', (select coalesce(jsonb_agg(jsonb_build_array(i.sku, i.capture_date) order by i.sku, i.capture_date), '[]') from k join inventory_daily i on i.sku = k.sku and i.capture_date = k.day where coalesce(i.salable_amz, 0) <= 0 and coalesce(i.salable_y4a, 0) <= 0),
    -- only of SKUs the caller may read: cm3_inputs() itself does not ask who calls
    'costs', (select coalesce(jsonb_object_agg(c.sku, to_jsonb(c) - 'updated_at'), '{}') from (select distinct x.sku from jsonb_to_recordset(p_deals) x(sku text)) q join skus on skus.sku = q.sku cross join lateral cm3_inputs(q.sku) c))
  from t
$$;
revoke all on function deal_sales(jsonb) from public, anon;
grant execute on function deal_sales(jsonb) to authenticated, service_role;
notify pgrst, 'reload schema';

-- check: true, false expected (signed-in users call it, others not)
select has_function_privilege('authenticated', 'deal_sales(jsonb)', 'execute') can_call, has_function_privilege('anon', 'deal_sales(jsonb)', 'execute') anon_can_call;
