-- ============================================================================
-- customer_returns: units returned per SKU per day (Daily_SSO_US_Data_Extraction only; the
-- hourly export has no returns, so hourly-sourced days stay 0 until the daily file replaces them).
-- Return date, not order date: a day can return more units than it sold.
--
-- Run once in the Supabase SQL Editor, in this order (safe to re-run):
--   1) the column
--   2) replace_sales_days, which now writes the column (same function as in supabase_auto_ingest.sql)
-- Then: deploy the pull-hourly Edge Function (hourly.ts reads customer_returns), reload the daily
-- files (pull-hourly, or ingest_v2.py --daily), and set HAS_RETURNS_COL = true in dashboard.js.
-- ============================================================================

alter table sales_daily add column if not exists customer_returns numeric default 0;

create or replace function replace_sales_days(p_rows jsonb, p_source text default null, p_hash text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_days date[];
  v_n int;
  v_gmv numeric;
begin
  select array_agg(distinct (r->>'date')::date order by (r->>'date')::date) into v_days from jsonb_array_elements(p_rows) r;
  if v_days is null then
    insert into ingest_runs(source, status, file_hash, rows_in, rows_loaded, message) values (p_source, 'skipped', p_hash, 0, 0, 'no rows for managed SKUs');
    return jsonb_build_object('days', '[]'::jsonb, 'rows', 0);
  end if;
  delete from sales_daily where date = any(v_days);
  insert into sales_daily (sku, date, units, gmv, ordered_nmv, ads, promo, ads_gmv, ads_units, total_clicks, total_impressions,
                           glance_views, ordered_revenue, sp_spend, sb_spend, sd_spend, dsp_spend, aff_spend,
                           promo_deal, promo_coupon, promo_discount, customer_returns, category, source_file)
  select r->>'sku', (r->>'date')::date,
         coalesce((r->>'units')::numeric, 0), coalesce((r->>'gmv')::numeric, 0), coalesce((r->>'ordered_nmv')::numeric, 0),
         coalesce((r->>'ads')::numeric, 0), coalesce((r->>'promo')::numeric, 0), coalesce((r->>'ads_gmv')::numeric, 0),
         coalesce((r->>'ads_units')::numeric, 0), coalesce((r->>'total_clicks')::numeric, 0), coalesce((r->>'total_impressions')::numeric, 0),
         coalesce((r->>'glance_views')::numeric, 0), coalesce((r->>'ordered_revenue')::numeric, 0),
         coalesce((r->>'sp_spend')::numeric, 0), coalesce((r->>'sb_spend')::numeric, 0), coalesce((r->>'sd_spend')::numeric, 0),
         coalesce((r->>'dsp_spend')::numeric, 0), coalesce((r->>'aff_spend')::numeric, 0),
         coalesce((r->>'promo_deal')::numeric, 0), coalesce((r->>'promo_coupon')::numeric, 0), coalesce((r->>'promo_discount')::numeric, 0),
         coalesce((r->>'customer_returns')::numeric, 0),
         coalesce(r->>'category', (select s.category from skus s where s.sku = r->>'sku')), coalesce(r->>'source_file', p_source)
  from jsonb_array_elements(p_rows) r
  where exists (select 1 from skus s where s.sku = r->>'sku')
  on conflict (sku, date) do update set
    units = excluded.units, gmv = excluded.gmv, ordered_nmv = excluded.ordered_nmv, ads = excluded.ads, promo = excluded.promo,
    ads_gmv = excluded.ads_gmv, ads_units = excluded.ads_units, total_clicks = excluded.total_clicks, total_impressions = excluded.total_impressions, glance_views = excluded.glance_views,
    ordered_revenue = excluded.ordered_revenue, sp_spend = excluded.sp_spend, sb_spend = excluded.sb_spend, sd_spend = excluded.sd_spend,
    dsp_spend = excluded.dsp_spend, aff_spend = excluded.aff_spend, promo_deal = excluded.promo_deal, promo_coupon = excluded.promo_coupon, promo_discount = excluded.promo_discount,
    customer_returns = excluded.customer_returns,
    category = excluded.category, source_file = excluded.source_file;
  get diagnostics v_n = row_count;
  select sum((r->>'gmv')::numeric) into v_gmv from jsonb_array_elements(p_rows) r;
  insert into ingest_runs(source, status, file_hash, days, rows_in, rows_loaded, gmv)
  values (p_source, 'ok', p_hash, v_days, jsonb_array_length(p_rows), v_n, v_gmv);
  return jsonb_build_object('days', to_jsonb(v_days), 'rows', v_n, 'gmv', v_gmv);
end $$;
revoke all on function replace_sales_days(jsonb, text, text) from public;
do $$ begin
  revoke all on function replace_sales_days(jsonb, text, text) from anon, authenticated;
  grant execute on function replace_sales_days(jsonb, text, text) to service_role;
exception when undefined_object then null; end $$;
