-- =====================================================================
-- Keepa Master Data (USA): the Data team's daily Keepa API dump ("Keepa Master Data -- USA.xlsx", sheet USA,
-- refreshed every morning ~7:00). Run once; safe to run again.
--
-- The file is the whole tracked market (~250k ASINs, 119 columns, header on row 1: team_amz, asin, …, run_time).
-- Only our listings are kept: ASINs in skus, plus rows the Data team tags team_amz = 'Team Cẩm Tú'.
--   keepa_master        one row per ASIN, the latest file (replaced on each load)
--   keepa_master_daily  one row per ASIN per day (date of run_time): buy box, bought last month, rank drops,
--                       coupon / deal, stock — to follow the trend
-- Not in this file (still from US_Keepa_Raw_Auto.xlsx → keepa_prices / keepa_rank_daily): sales rank,
-- sub-category rank, rating and review count.
-- Loaded by the pull-inventory Edge Function (detects the header) → replace_keepa_master().
-- Keepa conventions: prices in $ in this export; coupon [one-time, S&S]: < 0 = percent off, > 0 = amount off in
-- cents; lightning deal start / end in "Keepa minutes" (minutes since 2011-01-01 UTC); -1 / -2 = no data.
-- =====================================================================
create table if not exists keepa_master (
  asin               text primary key,
  team_amz           text,
  title              text,
  brand              text,
  parent_asin        text,
  root_category      text,           -- first level of category_tree
  leaf_category      text,           -- leaf_cat_name
  category_tree      text,
  buybox_current     numeric,
  buybox_30d         numeric,
  buybox_90d         numeric,
  buybox_180d        numeric,
  buybox_seller_id   text,
  buybox_is_amazon   boolean,
  buybox_is_fba      boolean,
  buybox_availability text,          -- IN_STOCK, …
  list_price         numeric,
  new_price          numeric,
  saving_basis       numeric,        -- strike-through price shown with the buy box
  saving_basis_type  text,           -- LIST_PRICE / WAS_PRICE
  saving_pct         numeric,
  monthly_sold       int,            -- Amazon "bought in past month"
  rank_drops_30      int,            -- sales-rank drops ≈ sales events
  rank_drops_90      int,
  rank_drops_180     int,
  rank_drops_365     int,
  offer_count        int,
  coupon             text,           -- raw "[-10, 0]"
  coupon_pct         numeric,        -- one-time coupon % off
  coupon_amount      numeric,        -- one-time coupon $ off
  deal_start         timestamptz,    -- last lightning deal
  deal_end           timestamptz,
  stock_amazon       int,
  stock_buybox       int,
  availability_amazon int,           -- Keepa code (-1 none, 0 in stock, …)
  fba_fee            numeric,
  referral_pct       numeric,
  keepa_last_update  timestamp,      -- lastupdate
  run_time           timestamp,      -- when the Data team pulled the row
  loaded_at          timestamptz not null default now()
);
create index if not exists keepa_master_parent_idx on keepa_master (parent_asin);

create table if not exists keepa_master_daily (
  asin            text not null,
  day             date not null,
  buybox_current  numeric,
  list_price      numeric,
  monthly_sold    int,
  rank_drops_30   int,
  offer_count     int,
  coupon_pct      numeric,
  coupon_amount   numeric,
  deal_active     boolean,
  stock_buybox    int,
  buybox_is_amazon boolean,
  loaded_at       timestamptz not null default now(),
  primary key (asin, day)
);
create index if not exists keepa_master_daily_day_idx on keepa_master_daily (day);

alter table keepa_master enable row level security;
alter table keepa_master_daily enable row level security;
drop policy if exists "member read keepa_master" on keepa_master;
create policy "member read keepa_master" on keepa_master for select to authenticated using (is_member());
drop policy if exists "member read keepa_master_daily" on keepa_master_daily;
create policy "member read keepa_master_daily" on keepa_master_daily for select to authenticated using (is_member());
revoke all on keepa_master, keepa_master_daily from anon;
grant select on keepa_master, keepa_master_daily to authenticated;

-- Writer (service role only). p_rows: the parsed rows of the file (any number; only ours are kept).
create or replace function replace_keepa_master(p_rows jsonb, p_source text default null, p_hash text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; d int; v_day date;
begin
  create temp table _km on commit drop as
  select distinct on (r.asin) r.*
  from jsonb_to_recordset(p_rows) as r(asin text, team_amz text, title text, brand text, parent_asin text, root_category text, leaf_category text,
       category_tree text, buybox_current numeric, buybox_30d numeric, buybox_90d numeric, buybox_180d numeric, buybox_seller_id text,
       buybox_is_amazon boolean, buybox_is_fba boolean, buybox_availability text, list_price numeric, new_price numeric, saving_basis numeric,
       saving_basis_type text, saving_pct numeric, monthly_sold int, rank_drops_30 int, rank_drops_90 int, rank_drops_180 int, rank_drops_365 int,
       offer_count int, coupon text, coupon_pct numeric, coupon_amount numeric, deal_start timestamptz, deal_end timestamptz, stock_amazon int,
       stock_buybox int, availability_amazon int, fba_fee numeric, referral_pct numeric, keepa_last_update timestamp, run_time timestamp)
  where r.asin is not null
    and (r.team_amz = 'Team Cẩm Tú' or r.asin in (select s.asin from skus s where s.asin is not null))
  order by r.asin, r.keepa_last_update desc nulls last;
  select count(*) into n from _km;
  if n = 0 then raise exception 'Không có ASIN nào của team trong file Keepa Master (% dòng)', jsonb_array_length(p_rows); end if;

  delete from keepa_master where true;
  insert into keepa_master (asin, team_amz, title, brand, parent_asin, root_category, leaf_category, category_tree, buybox_current, buybox_30d,
         buybox_90d, buybox_180d, buybox_seller_id, buybox_is_amazon, buybox_is_fba, buybox_availability, list_price, new_price, saving_basis,
         saving_basis_type, saving_pct, monthly_sold, rank_drops_30, rank_drops_90, rank_drops_180, rank_drops_365, offer_count, coupon,
         coupon_pct, coupon_amount, deal_start, deal_end, stock_amazon, stock_buybox, availability_amazon, fba_fee, referral_pct,
         keepa_last_update, run_time)
  select asin, team_amz, title, brand, parent_asin, root_category, leaf_category, category_tree, buybox_current, buybox_30d,
         buybox_90d, buybox_180d, buybox_seller_id, buybox_is_amazon, buybox_is_fba, buybox_availability, list_price, new_price, saving_basis,
         saving_basis_type, saving_pct, monthly_sold, rank_drops_30, rank_drops_90, rank_drops_180, rank_drops_365, offer_count, coupon,
         coupon_pct, coupon_amount, deal_start, deal_end, stock_amazon, stock_buybox, availability_amazon, fba_fee, referral_pct,
         keepa_last_update, run_time
  from _km;

  -- history: one row per ASIN per day of the file (run_time), the day's last load wins
  select coalesce(max(run_time)::date, (now() at time zone 'Asia/Ho_Chi_Minh')::date) into v_day from _km;
  insert into keepa_master_daily as h (asin, day, buybox_current, list_price, monthly_sold, rank_drops_30, offer_count, coupon_pct, coupon_amount,
         deal_active, stock_buybox, buybox_is_amazon)
  select asin, v_day, buybox_current, list_price, monthly_sold, rank_drops_30, offer_count, coupon_pct, coupon_amount,
         coalesce(deal_start <= now() and deal_end >= now(), false), stock_buybox, buybox_is_amazon
  from _km
  on conflict (asin, day) do update set buybox_current = excluded.buybox_current, list_price = excluded.list_price,
    monthly_sold = excluded.monthly_sold, rank_drops_30 = excluded.rank_drops_30, offer_count = excluded.offer_count,
    coupon_pct = excluded.coupon_pct, coupon_amount = excluded.coupon_amount, deal_active = excluded.deal_active,
    stock_buybox = excluded.stock_buybox, buybox_is_amazon = excluded.buybox_is_amazon, loaded_at = now();
  get diagnostics d = row_count;

  insert into ingest_runs (source, status, file_hash, rows_in, rows_loaded, message)
  values (coalesce(p_source, 'keepa master'), 'ok', p_hash, jsonb_array_length(p_rows), n,
          format('keepa master: %s ASIN của team (ngày %s)', n, v_day));
  return jsonb_build_object('asins', n, 'day', v_day, 'history_rows', d);
end $$;
revoke execute on function replace_keepa_master(jsonb, text, text) from public, anon, authenticated;
grant execute on function replace_keepa_master(jsonb, text, text) to service_role;

-- check
select (select count(*) from keepa_master) asins, (select max(day) from keepa_master_daily) last_day;
