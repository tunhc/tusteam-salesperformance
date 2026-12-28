-- =====================================================================
-- SKU alerts on the portal home (safe to run again)
--
-- Four alerts, one view each (also for anyone building another dashboard on them):
--   v_alert_oos      OOS risk: lifecycle Normal / Introduction / Turnkey and MOC < 1
--                    (MOC = SALABLE Y4A + AMZ ÷ AMS 3M, same rule as Inventory Tracking:
--                     last 90 days that have sales data, days < 15% of the SKU's median = suspected OOS, left out;
--                     a SKU that began to sell in them, with no sales in the 12 months before: from its first day with sales)
--   v_alert_ads      ASINs of ours in today's "Ineligible adgroup -- INELIGIBLE ASIN" crawl (ads not delivering)
--   v_alert_price    Buy Box (Keepa) outside the Optimal Price Range (price_reference rrp_low – rrp_high),
--                    + above the range / − below it
--   v_alert_listing  child ASIN whose parent ASIN (Keepa) is no longer the one it belonged to = listing split
--   v_product_master one row per ASIN of ours with SKU, PIC, product lines, lifecycle (fills the blanks of the lists)
--
-- Tables (only our products are stored):
--   product_asins         every ASIN of ours and its SKU (follow-up file, tab Tracking_0925) + the listing baseline:
--                         parent_asin_ok = the parent the child belongs to (set from the first Keepa read, or accepted
--                         by a leader after a change)
--   ads_ineligible_daily  one row per day per ASIN of ours from the daily crawl file (status, reasons, accounts)
--   keepa_master / keepa_master_daily (supabase_keepa_master.sql) — filled from the Keepa API by the
--                         sku-alerts Edge Function; keepa_master_daily gets parent_asin for the listing check, and the deal badge,
--                         BSR and times of the read for Kế hoạch deal (supabase_deal_amazon.sql)
--   keepa_deal_reads      every read of an ASIN while its deal runs, about every 2 hours; keepa_master_daily has only the last of a day
-- Writers (service role only): load_product_asins, load_ads_ineligible, upsert_keepa_api, keepa_asins_due.
-- The Keepa API keys and the job secret live in Supabase Vault (keepa_api_key, keepa_api_keys = more keys comma
-- separated, sku_alerts_secret), read by the
-- Edge Function through sku_alerts_config(); never in this repo.
-- =====================================================================

-- ---------------------------------------------------------------- tables
create table if not exists product_asins (
  asin            text primary key,
  sku             text not null,
  asin_status     text,               -- active / inactive (follow-up)
  parent_asin_ok  text,               -- listing baseline ('' = standalone, no parent)
  parent_ok_at    timestamptz,
  parent_ok_by    text,               -- 'keepa' (first read) or the leader who accepted a new parent
  source          text,
  loaded_at       timestamptz not null default now()
);
create index if not exists product_asins_sku_idx on product_asins (sku);

create table if not exists ads_ineligible_daily (
  day              date not null,     -- date of log_date in the crawl file
  asin             text not null,
  sku              text,
  delivery_status  text,              -- INELIGIBLE, AD_PAUSED, … (several joined by ", ")
  delivery_reasons text,              -- CP_INELIGIBLE_ASIN, …
  accounts         text,              -- ad accounts where it shows up
  ad_groups        int,
  lifecycle_file   text,              -- lifecycle written in the crawl file
  last_log_at      timestamp,
  loaded_at        timestamptz not null default now(),
  primary key (day, asin)
);
create index if not exists ads_ineligible_daily_asin_idx on ads_ineligible_daily (asin);

-- keepa_master tables: created by supabase_keepa_master.sql; repeated here (same shape) so this file runs alone
create table if not exists keepa_master (
  asin text primary key, team_amz text, title text, brand text, parent_asin text, root_category text, leaf_category text,
  category_tree text, buybox_current numeric, buybox_30d numeric, buybox_90d numeric, buybox_180d numeric, buybox_seller_id text,
  buybox_is_amazon boolean, buybox_is_fba boolean, buybox_availability text, list_price numeric, new_price numeric, saving_basis numeric,
  saving_basis_type text, saving_pct numeric, monthly_sold int, rank_drops_30 int, rank_drops_90 int, rank_drops_180 int,
  rank_drops_365 int, offer_count int, coupon text, coupon_pct numeric, coupon_amount numeric, deal_start timestamptz,
  deal_end timestamptz, stock_amazon int, stock_buybox int, availability_amazon int, fba_fee numeric, referral_pct numeric,
  keepa_last_update timestamp, run_time timestamp, loaded_at timestamptz not null default now());
create table if not exists keepa_master_daily (
  asin text not null, day date not null, buybox_current numeric, list_price numeric, monthly_sold int, rank_drops_30 int,
  offer_count int, coupon_pct numeric, coupon_amount numeric, deal_active boolean, stock_buybox int, buybox_is_amazon boolean,
  loaded_at timestamptz not null default now(), primary key (asin, day));
-- parent of the ASIN that day: '' = no parent (standalone), null = not read that day
alter table keepa_master_daily add column if not exists parent_asin text;
-- what the product page showed (amazonDeal in keepa_parse.mjs, as for competitors): both null = no deal badge, but only when read_at is set and
-- keepa_last_update is not much older. read_at null = read by a version of the job that did not look at the badge
alter table keepa_master_daily add column if not exists badge_type text, add column if not exists badge_text text, add column if not exists bsr int,
  add column if not exists read_at timestamptz, add column if not exists keepa_last_update timestamp;   -- keepa_last_update in UTC, as in keepa_master
create index if not exists keepa_master_daily_read_idx on keepa_master_daily (read_at) where read_at is not null;
-- The reads of an ASIN with a deal that runs, kept 60 days. One row per time Keepa looked at the product: a read that brings the same look again only moves read_at,
-- so one look is never counted as two. A read without an answer has no row
create table if not exists keepa_deal_reads (
  asin text not null, keepa_last_update timestamp not null, read_at timestamptz not null, buybox_current numeric, coupon_pct numeric, coupon_amount numeric,
  badge_type text, badge_text text, bsr int, primary key (asin, keepa_last_update));   -- keepa_last_update in UTC

do $$ declare t text; begin
  foreach t in array array['product_asins','ads_ineligible_daily','keepa_master','keepa_master_daily','keepa_deal_reads'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "member read %1$s" on %1$I', t);
    execute format('create policy "member read %1$s" on %1$I for select to authenticated using ((select is_member()))', t);
    execute format('revoke all on %I from anon', t);
    execute format('grant select on %I to authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- writers (service role)
-- Follow-up rows (SKU + ASIN): replaces the list; keeps each ASIN's listing baseline.
create or replace function load_product_asins(p_rows jsonb, p_source text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  -- the follow-up writes a SKU's 2nd ASIN row with a suffix ("E3HH1" = E3HH): such a code goes back to the SKU
  -- it extends when that SKU exists and the long code is not a SKU of its own
  create temp table _pa on commit drop as
  select distinct on (upper(trim(r.asin))) upper(trim(r.asin)) asin,
         case when length(trim(r.sku)) > 4 and not exists (select 1 from skus s where s.sku = trim(r.sku))
                   and exists (select 1 from skus s where s.sku = left(trim(r.sku), 4)) then left(trim(r.sku), 4) else trim(r.sku) end sku,
         nullif(trim(r.asin_status), '') asin_status
  from jsonb_to_recordset(p_rows) r(asin text, sku text, asin_status text)
  where r.asin ~* '^B0[0-9A-Z]{8}$' and coalesce(trim(r.sku), '') <> ''
  order by upper(trim(r.asin)), (lower(r.asin_status) = 'active') desc;
  select count(*) into n from _pa;
  if n = 0 then raise exception 'Không có dòng SKU + ASIN nào'; end if;
  delete from product_asins p where not exists (select 1 from _pa x where x.asin = p.asin);
  insert into product_asins (asin, sku, asin_status, source, loaded_at)
  select asin, sku, asin_status, p_source, now() from _pa
  on conflict (asin) do update set sku = excluded.sku, asin_status = excluded.asin_status, source = excluded.source, loaded_at = now();
  return jsonb_build_object('asins', n);
end $$;

-- Crawl file rows (any number, whole company): keeps only our ASINs / SKUs, one row per day per ASIN.
create or replace function load_ads_ineligible(p_rows jsonb, p_source text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; d0 date; d1 date;
begin
  create temp table _ai on commit drop as
  select r.log_at::date as day, upper(trim(r.asin)) asin, max(trim(r.sku)) sku,
         string_agg(distinct nullif(trim(r.delivery_status), ''), ', ') delivery_status,
         string_agg(distinct nullif(trim(r.delivery_reasons), ''), ', ') delivery_reasons,
         string_agg(distinct nullif(trim(r.account_name), ''), ', ') accounts,
         count(distinct r.ad_group_name)::int ad_groups,
         max(nullif(trim(r.lifecycle), '')) lifecycle_file, max(r.log_at) last_log_at
  from jsonb_to_recordset(p_rows) r(log_at timestamp, sku text, asin text, account_name text, ad_group_name text,
       lifecycle text, delivery_status text, delivery_reasons text)
  where r.log_at is not null and r.asin is not null
    and (upper(trim(r.asin)) in (select asin from product_asins) or upper(trim(r.asin)) in (select asin from skus where asin is not null)
         or trim(r.sku) in (select sku from skus))
  group by 1, 2;
  select count(*), min(day), max(day) into n, d0, d1 from _ai;
  -- the file covers its days fully: days in it are replaced (an ASIN fixed since then disappears)
  delete from ads_ineligible_daily a where a.day in (select distinct (r.log_at)::date from jsonb_to_recordset(p_rows) r(log_at timestamp) where r.log_at is not null);
  insert into ads_ineligible_daily (day, asin, sku, delivery_status, delivery_reasons, accounts, ad_groups, lifecycle_file, last_log_at)
  select day, asin, sku, delivery_status, delivery_reasons, accounts, ad_groups, lifecycle_file, last_log_at from _ai;
  return jsonb_build_object('rows', n, 'from', d0, 'to', d1, 'source', p_source);
end $$;

-- ASINs worth a Keepa read: SKU not discontinued (same lifecycles v_alert_price leaves out), and the SKU's main
-- ASIN or an ASIN the follow-up marks active. Old / inactive extra ASINs of a SKU are no longer read: their
-- Buy Box is not the SKU's price (e.g. a smaller pack), so they only raised false OPR alerts and spent tokens.
-- The price and listing alerts use the same list, so a dropped ASIN never shows with stale Keepa data.
create or replace view v_keepa_watch with (security_invoker = on) as
select distinct coalesce(p.asin, s.asin) asin
from skus s left join product_asins p on p.sku = s.sku
where coalesce(p.asin, s.asin) ~* '^B0[0-9A-Z]{8}$'
  and lower(trim(coalesce(s.lifecycle, ''))) not in ('inactived', 'withdrawal', 'obsoleted')
  and (p.asin is null or p.asin = s.asin or lower(trim(coalesce(p.asin_status, s.asin_status, ''))) = 'active');

-- ASINs with a deal of Kế hoạch deal that runs or starts within p_ahead days (US Pacific; 0 = runs today): Vendor Central deals and the VM deals that run in a locked month,
-- whatever the lifecycle of the SKU. Not in v_keepa_watch, so no alert ever shows them. Empty while the tables of the plan are not there
drop function if exists keepa_deal_asins();   -- the one without p_ahead
create or replace function keepa_deal_asins(p_ahead int default 7)
returns setof text language plpgsql stable security definer set search_path = public as $$
declare t date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if to_regclass('public.deal_plan') is not null then
    return query select s.asin from deal_plan d join skus s on s.sku = d.sku
      where d.removed_at is null and d.status not in ('Cancelled', 'Rejected') and d.start_date <= t + p_ahead and d.end_date >= t and s.asin ~* '^B0[0-9A-Z]{8}$';
  end if;
  if to_regclass('public.vm_deal_asins') is not null then
    return query select v.asin from vm_deal_asins v where v.final = 'run' and v.start_date <= t + p_ahead and v.end_date >= t and v.asin ~* '^B0[0-9A-Z]{8}$';
  end if;
end $$;

-- ASINs to read from Keepa now: on the watch list or with a deal, not yet read today (VN day); while the deal runs also every 2 hours
-- (115 minutes: the job runs once an hour). Never-read first, then the oldest read.
create or replace function keepa_asins_due(p_limit int default 100)
returns table(asin text) language sql security definer set search_path = public as $$
  select w.asin from (select v.asin from v_keepa_watch v union select keepa_deal_asins()) w
  left join keepa_master m on m.asin = w.asin
  where m.asin is null or (m.run_time at time zone 'UTC' at time zone 'Asia/Ho_Chi_Minh')::date < (now() at time zone 'Asia/Ho_Chi_Minh')::date
    or (m.run_time < (now() at time zone 'UTC') - interval '115 minutes' and w.asin in (select keepa_deal_asins(0)))
  order by m.run_time nulls first, w.asin
  limit p_limit;
$$;

-- Keepa API rows (a batch): latest per ASIN + the day's history row; sets the listing baseline on first read.
create or replace function upsert_keepa_api(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; v_day date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  create temp table _k on commit drop as
  select distinct on (r.asin) r.* from jsonb_to_recordset(p_rows) as r(asin text, title text, brand text, parent_asin text, root_category text,
       leaf_category text, category_tree text, buybox_current numeric, buybox_30d numeric, buybox_90d numeric, buybox_180d numeric,
       buybox_seller_id text, buybox_is_amazon boolean, buybox_is_fba boolean, list_price numeric, new_price numeric, monthly_sold int,
       rank_drops_30 int, rank_drops_90 int, rank_drops_180 int, rank_drops_365 int, offer_count int, coupon text, coupon_pct numeric,
       coupon_amount numeric, deal_start timestamptz, deal_end timestamptz, availability_amazon int, fba_fee numeric, referral_pct numeric,
       keepa_last_update timestamp, bsr int, badge_type text, badge_text text, badge_read boolean)
  where r.asin is not null order by r.asin;
  select count(*) into n from _k;
  -- read again on the same day and Keepa has no answer: what was read before stays, only the time moves on, so that the job does not ask at once again
  with again as (delete from _k where keepa_last_update is null and exists (select 1 from keepa_master_daily d where d.asin = _k.asin and d.day = v_day and d.keepa_last_update is not null) returning asin)
  update keepa_master m set run_time = now() at time zone 'UTC' from again where m.asin = again.asin;
  insert into keepa_master as m (asin, team_amz, title, brand, parent_asin, root_category, leaf_category, category_tree, buybox_current,
         buybox_30d, buybox_90d, buybox_180d, buybox_seller_id, buybox_is_amazon, buybox_is_fba, list_price, new_price, monthly_sold,
         rank_drops_30, rank_drops_90, rank_drops_180, rank_drops_365, offer_count, coupon, coupon_pct, coupon_amount, deal_start, deal_end,
         availability_amazon, fba_fee, referral_pct, keepa_last_update, run_time, loaded_at)
  select asin, 'Keepa API', title, brand, coalesce(parent_asin, ''), root_category, leaf_category, category_tree, buybox_current,
         buybox_30d, buybox_90d, buybox_180d, buybox_seller_id, buybox_is_amazon, buybox_is_fba, list_price, new_price, monthly_sold,
         rank_drops_30, rank_drops_90, rank_drops_180, rank_drops_365, offer_count, coupon, coupon_pct, coupon_amount, deal_start, deal_end,
         availability_amazon, fba_fee, referral_pct, keepa_last_update, (now() at time zone 'UTC'), now()
  from _k
  on conflict (asin) do update set team_amz = excluded.team_amz, title = excluded.title, brand = excluded.brand, parent_asin = excluded.parent_asin,
     root_category = excluded.root_category, leaf_category = excluded.leaf_category, category_tree = excluded.category_tree,
     buybox_current = excluded.buybox_current, buybox_30d = excluded.buybox_30d, buybox_90d = excluded.buybox_90d, buybox_180d = excluded.buybox_180d,
     buybox_seller_id = excluded.buybox_seller_id, buybox_is_amazon = excluded.buybox_is_amazon, buybox_is_fba = excluded.buybox_is_fba,
     list_price = excluded.list_price, new_price = excluded.new_price, monthly_sold = excluded.monthly_sold, rank_drops_30 = excluded.rank_drops_30,
     rank_drops_90 = excluded.rank_drops_90, rank_drops_180 = excluded.rank_drops_180, rank_drops_365 = excluded.rank_drops_365,
     offer_count = excluded.offer_count, coupon = excluded.coupon, coupon_pct = excluded.coupon_pct, coupon_amount = excluded.coupon_amount,
     deal_start = excluded.deal_start, deal_end = excluded.deal_end, availability_amazon = excluded.availability_amazon, fba_fee = excluded.fba_fee,
     referral_pct = excluded.referral_pct, keepa_last_update = excluded.keepa_last_update, run_time = excluded.run_time, loaded_at = now();
  insert into keepa_master_daily as d (asin, day, buybox_current, list_price, monthly_sold, rank_drops_30, offer_count, coupon_pct, coupon_amount,
         deal_active, buybox_is_amazon, parent_asin, loaded_at, bsr, badge_type, badge_text, read_at, keepa_last_update)
  select asin, v_day, buybox_current, list_price, monthly_sold, rank_drops_30, offer_count, coupon_pct, coupon_amount,
         (deal_start <= now() and deal_end > now()), buybox_is_amazon, coalesce(parent_asin, ''), now(),
         bsr, badge_type, badge_text, case when badge_read then now() end, keepa_last_update   -- badge_read: the job looked at the badge
  from _k
  on conflict (asin, day) do update set buybox_current = excluded.buybox_current, list_price = excluded.list_price, monthly_sold = excluded.monthly_sold,
     rank_drops_30 = excluded.rank_drops_30, offer_count = excluded.offer_count, coupon_pct = excluded.coupon_pct, coupon_amount = excluded.coupon_amount,
     deal_active = excluded.deal_active, buybox_is_amazon = excluded.buybox_is_amazon, parent_asin = excluded.parent_asin, loaded_at = now(),
     bsr = excluded.bsr, badge_type = excluded.badge_type, badge_text = excluded.badge_text, read_at = excluded.read_at, keepa_last_update = excluded.keepa_last_update;
  insert into keepa_deal_reads as r (asin, keepa_last_update, read_at, buybox_current, coupon_pct, coupon_amount, badge_type, badge_text, bsr)
  select asin, keepa_last_update, now(), buybox_current, coupon_pct, coupon_amount, badge_type, badge_text, bsr
  from _k where badge_read and keepa_last_update is not null and asin in (select keepa_deal_asins(0))
  on conflict (asin, keepa_last_update) do update set read_at = excluded.read_at, buybox_current = excluded.buybox_current, coupon_pct = excluded.coupon_pct,
     coupon_amount = excluded.coupon_amount, badge_type = excluded.badge_type, badge_text = excluded.badge_text, bsr = excluded.bsr;
  delete from keepa_deal_reads where read_at < now() - interval '60 days';
  -- first read of an ASIN = the correct structure today. Not of one that is read for its deal only: the listing alert does not watch it
  update product_asins p set parent_asin_ok = coalesce(k.parent_asin, ''), parent_ok_at = now(), parent_ok_by = 'keepa'
  from _k k where k.asin = p.asin and p.parent_asin_ok is null and p.asin in (select w.asin from v_keepa_watch w);
  return jsonb_build_object('asins', n, 'day', v_day);
end $$;

-- A leader accepts the new parent of an ASIN (the change was intended, or the listing was merged back).
create or replace function accept_listing_parent(p_asin text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (select is_lead()) then raise exception 'Chỉ manager / leader được xác nhận parent mới'; end if;
  update product_asins p set parent_asin_ok = coalesce(m.parent_asin, ''), parent_ok_at = now(),
         parent_ok_by = coalesce((select email from auth.users where id = auth.uid()), 'lead')
  from keepa_master m where m.asin = p.asin and p.asin = upper(trim(p_asin));
end $$;

-- Keepa key + job secret for the Edge Function, from Vault
-- keepa_keys: keepa_api_key first, then the comma-separated keepa_api_keys (duplicates dropped). The Edge Function reads
-- with keepa_key only: one key is through all our ASINs in two hourly runs.
create or replace function sku_alerts_config()
returns jsonb language sql security definer set search_path = public, vault as $$
  with raw as (
    select trim(u.x) key, case s.name when 'keepa_api_key' then 0 else 1000 end + u.n ord
    from vault.decrypted_secrets s, unnest(string_to_array(s.decrypted_secret, ',')) with ordinality u(x, n)
    where s.name in ('keepa_api_key', 'keepa_api_keys')),
  k as (select key, min(ord) ord from raw where key <> '' group by key)
  select jsonb_build_object(
    'keepa_key',  (select key from k order by ord limit 1),
    'keepa_keys', coalesce((select jsonb_agg(key order by ord) from k), '[]'::jsonb),
    'secret',     (select decrypted_secret from vault.decrypted_secrets where name = 'sku_alerts_secret'));
$$;

do $$ declare f text; begin
  foreach f in array array['load_product_asins(jsonb,text)','load_ads_ineligible(jsonb,text)','keepa_deal_asins(int)','keepa_asins_due(int)','upsert_keepa_api(jsonb)','sku_alerts_config()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function accept_listing_parent(text) from public, anon;
grant execute on function accept_listing_parent(text) to authenticated;

-- ---------------------------------------------------------------- views (security invoker: the reader's rights)
-- one row per ASIN of ours, with the SKU's information (SKUs whose ASIN is only in skus count too)
create or replace view v_product_master with (security_invoker = on) as
select coalesce(p.asin, s.asin) asin, s.sku, s.product_name, s.pic, s.main_pl, s.sub_pl, s.category, s.lifecycle, s.selling_type,
       coalesce(p.asin_status, s.asin_status) asin_status, (p.asin = s.asin or p.asin is null) as main_asin
from skus s left join product_asins p on p.sku = s.sku
where coalesce(p.asin, s.asin) is not null;

create or replace view v_alert_oos with (security_invoker = on) as
with lastd as (select max(date) d from sales_daily),
days as (select distinct sd.date from sales_daily sd, lastd where sd.date > lastd.d - 90 and sd.date <= lastd.d),
skus_live as (select * from skus where lower(trim(coalesce(lifecycle, ''))) in ('normal', 'introduction', 'turnkey')),
every_day as (   -- every data day × SKU; a day with data and no row for the SKU = 0 sold
  select k.sku, d.date, greatest(0, coalesce(sum(sd.units), 0)) u
  from skus_live k cross join days d left join sales_daily sd on sd.sku = k.sku and sd.date = d.date
  group by k.sku, d.date),
began as (   -- as INV.amsIn in inventory.js: the first day with sales of a SKU that sold nothing in the 12 months before the 90 days
  select b.sku, b.d from (select sku, min(date) d from every_day where u > 0 group by sku) b, lastd
  where not exists (select 1 from sales_daily o where o.sku = b.sku and o.date between lastd.d - 454 and lastd.d - 90
                    group by date_trunc('month', o.date) having sum(o.units) > 0)),
grid as (select e.sku, e.date, e.u from every_day e left join began b on b.sku = e.sku where b.d is null or e.date >= b.d),
med as (select sku, percentile_cont(0.5) within group (order by u) m, sum(u) tot, count(*) n from grid group by sku),
ams as (
  select g.sku, case when md.m <= 0 then md.tot / nullif(md.n, 0) * 30 else avg(g.u) filter (where g.u >= 0.15 * md.m) * 30 end ams_3m
  from grid g join med md using (sku) group by g.sku, md.m, md.tot, md.n)
select k.sku, k.asin, k.product_name, k.pic, k.main_pl, k.sub_pl, k.category, k.lifecycle,
       coalesce(k.salable_y4a, 0) stock_y4a, coalesce(k.salable_amz, 0) stock_amz,
       coalesce(k.salable_y4a, 0) + coalesce(k.salable_amz, 0) stock, round(a.ams_3m, 1) ams_3m,
       round((coalesce(k.salable_y4a, 0) + coalesce(k.salable_amz, 0)) / a.ams_3m, 2) moc,
       case when coalesce(k.salable_y4a, 0) + coalesce(k.salable_amz, 0) <= 0 then 'OOS' else 'MOC < 1' end as level,
       k.inventory_as_of, (select d from lastd) sales_to
from skus_live k join ams a using (sku)
where a.ams_3m > 0 and (coalesce(k.salable_y4a, 0) + coalesce(k.salable_amz, 0)) / a.ams_3m < 1;

-- product info by ASIN (follow-up), else by the SKU the crawl file gives (ASIN not in the follow-up: asin_not_in_follow_up)
create or replace view v_alert_ads with (security_invoker = on) as
with last as (select max(day) d from ads_ineligible_daily)
select a.day, a.asin, coalesce(pm.sku, a.sku) sku, coalesce(pm.product_name, s.product_name) product_name, coalesce(pm.pic, s.pic) pic,
       coalesce(pm.main_pl, s.main_pl) main_pl, coalesce(pm.sub_pl, s.sub_pl) sub_pl, coalesce(pm.category, s.category) category,
       coalesce(pm.lifecycle, s.lifecycle, a.lifecycle_file) lifecycle, a.delivery_status, a.delivery_reasons, a.accounts, a.ad_groups,
       (a.delivery_status ilike '%INELIGIBLE%' or a.delivery_reasons ilike '%INELIGIBLE%' or a.delivery_reasons ilike '%QUARANTINED%') as ineligible,
       (select min(x.day) from ads_ineligible_daily x where x.asin = a.asin and x.day > coalesce(
          (select max(y.day) from (select distinct day from ads_ineligible_daily) y where y.day < a.day
             and not exists (select 1 from ads_ineligible_daily z where z.asin = a.asin and z.day = y.day)), '1900-01-01')) as since,
       (pm.asin is null) as asin_not_in_follow_up
from ads_ineligible_daily a join last on a.day = last.d
left join v_product_master pm on pm.asin = a.asin
left join skus s on s.sku = a.sku;

create or replace view v_alert_price with (security_invoker = on) as
select pm.sku, pm.asin, pm.product_name, pm.pic, pm.main_pl, pm.sub_pl, pm.category, pm.lifecycle,
       m.buybox_current, r.rrp_low opr_low, r.rrp_high opr_high, r.asp_optimal, r.rrp_ref,
       case when m.buybox_current > r.rrp_high then round(m.buybox_current - r.rrp_high, 2)
            when m.buybox_current < r.rrp_low then round(m.buybox_current - r.rrp_low, 2) end as diff,
       case when m.buybox_current > r.rrp_high then round((m.buybox_current / r.rrp_high - 1) * 100, 1)
            when m.buybox_current < r.rrp_low then round((m.buybox_current / r.rrp_low - 1) * 100, 1) end as diff_pct,
       case when m.buybox_current > r.rrp_high then 'Cao hơn OPR' else 'Thấp hơn OPR' end as direction,
       m.buybox_is_amazon, m.run_time keepa_at
from v_product_master pm
join keepa_master m on m.asin = pm.asin
join price_reference r on r.sku = pm.sku and r.rrp_low is not null and r.rrp_high is not null
where m.buybox_current is not null and (m.buybox_current > r.rrp_high or m.buybox_current < r.rrp_low)
  and lower(coalesce(pm.lifecycle, '')) not in ('inactived', 'withdrawal', 'obsoleted')
  and pm.asin in (select asin from v_keepa_watch);

create or replace view v_alert_listing with (security_invoker = on) as
select pm.sku, p.asin, pm.product_name, pm.pic, pm.main_pl, pm.sub_pl, pm.category, pm.lifecycle,
       nullif(p.parent_asin_ok, '') parent_ok, nullif(m.parent_asin, '') parent_now, p.parent_ok_at,
       (select min(d.day) from keepa_master_daily d where d.asin = p.asin and d.parent_asin is not null
          and d.parent_asin is distinct from p.parent_asin_ok and d.day >= p.parent_ok_at::date) as since,
       case when coalesce(m.parent_asin, '') = '' then 'Tách khỏi parent' else 'Sang parent khác' end as change,
       m.run_time keepa_at
from product_asins p
join keepa_master m on m.asin = p.asin
left join v_product_master pm on pm.asin = p.asin
where p.parent_asin_ok is not null and p.parent_asin_ok <> '' and coalesce(m.parent_asin, '') <> p.parent_asin_ok
  and p.asin in (select asin from v_keepa_watch);

grant select on v_product_master, v_keepa_watch, v_alert_oos, v_alert_ads, v_alert_price, v_alert_listing to authenticated;
revoke all on v_product_master, v_keepa_watch, v_alert_oos, v_alert_ads, v_alert_price, v_alert_listing from anon;

-- ---------------------------------------------------------------- schedule (already set up on 2026-12-16; run once on a new project, after the Vault secrets exist)
-- Keepa: every hour at :17; each run reads what is due today until Keepa tokens run out, so the whole list is read
-- once a day even with a small token plan. ASINs with a deal that runs are due again after 115 minutes.
--   select cron.schedule('sku-alerts-keepa', '17 * * * *', $c$
--     select net.http_post(url := 'https://zlksfonvnxqxdumwlysf.supabase.co/functions/v1/sku-alerts',
--       headers := jsonb_build_object('Content-Type', 'application/json',
--         'x-pull-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sku_alerts_secret')),
--       body := '{"job":"keepa"}'::jsonb, timeout_milliseconds := 150000) $c$);
