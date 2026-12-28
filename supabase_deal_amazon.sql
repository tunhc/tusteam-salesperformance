-- ============================================================================
-- Kế hoạch deal: what Amazon showed for the ASINs of a list of deals: price, coupon, deal badge and BSR. Reads only, stores nothing. Safe to re-run.
--   deal_amazon()   the reads of the Keepa job (keepa_master_daily, the latest two of keepa_deal_reads) and the days of keepa_daily, as they are; what they mean is decided in deal-amazon.js (DealAmazon)
-- Run AFTER supabase_sku_alerts.sql (the columns badge_type, badge_text, bsr, read_at, keepa_last_update; the table keepa_deal_reads) and supabase_market_ingest.sql (keepa_daily).
-- Tests: tests/deal-amazon.test.sql (test database only).
-- ============================================================================

-- p_deals: [{"asin", "start_date", "end_date"}], US Pacific days, any list; two that share an ASIN and a day give it once
--   first    the moment of the first read with a badge of the whole dashboard, null = none yet
--   reads    [[asin, read at, looked at the badge, Keepa's update of the product, price, badge type, badge text, coupon %, coupon $, bsr]], oldest first. The day of a row is the
--            Vietnamese one, so that of the next day is there too. An ASIN with a deal that runs is read about every 2 hours: a day has its last read, and the
--            latest two reads are there as well, once each, which is what "Mất badge" needs. The time of a row of before the badge is when it was loaded, null = loaded on another day
--   daily    [[asin, US Pacific day, price, bsr]] of keepa_daily
-- security invoker: whoever may not read the tables gets nothing
create or replace function deal_amazon(p_deals jsonb) returns jsonb
language sql stable set search_path = public as $$
  with k as materialized (select distinct x.asin, g::date as day from jsonb_to_recordset(p_deals) x(asin text, start_date date, end_date date),
    generate_series(x.start_date, least(x.end_date, (now() at time zone 'America/Los_Angeles')::date), interval '1 day') g where x.asin is not null),
  -- lateral, as in deal_sales(): looks up these days only
  r as (select m.*, coalesce(m.read_at, case when (m.loaded_at at time zone 'Asia/Ho_Chi_Minh')::date = m.day then m.loaded_at end) as at
    from (select asin, day from k union select asin, day + 1 from k) q cross join lateral (select * from keepa_master_daily where asin = q.asin and day = q.day limit 1) m),
  e as (select x.* from (select distinct asin from k) q cross join lateral (select * from keepa_deal_reads where asin = q.asin order by keepa_last_update desc limit 2) x
    where not exists (select 1 from r where r.asin = x.asin and r.keepa_last_update = x.keepa_last_update)),
  s as (select asin, at, read_at is not null as looked, keepa_last_update, buybox_current, badge_type, badge_text, coupon_pct, coupon_amount, bsr from r
    union all select asin, read_at, true, keepa_last_update, buybox_current, badge_type, badge_text, coupon_pct, coupon_amount, bsr from e),
  d as (select x.* from k cross join lateral (select asin, day, buybox, bsr from keepa_daily where asin = k.asin and day = k.day limit 1) x)
  select jsonb_build_object('first', (select min(read_at) from keepa_master_daily where read_at is not null),
    'reads', (select coalesce(jsonb_agg(jsonb_build_array(asin, at, looked, keepa_last_update at time zone 'UTC', buybox_current, badge_type, badge_text, coupon_pct, coupon_amount, bsr) order by asin, at), '[]') from s),
    'daily', (select coalesce(jsonb_agg(jsonb_build_array(asin, day, buybox, bsr) order by asin, day), '[]') from d))
$$;
revoke all on function deal_amazon(jsonb) from public, anon;
grant execute on function deal_amazon(jsonb) to authenticated, service_role;
notify pgrst, 'reload schema';

-- check: true, false expected (signed-in users call it, others not)
select has_function_privilege('authenticated', 'deal_amazon(jsonb)', 'execute') can_call, has_function_privilege('anon', 'deal_amazon(jsonb)', 'execute') anon_can_call;
