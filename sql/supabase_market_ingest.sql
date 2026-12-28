-- =====================================================================
-- supabase_market_ingest.sql: the Market tab's own data (see MARKET_INGEST.md, section 4)
--
-- Six tables:
--   market_lines     1 row per product line: spec configuration, main sub-category       (edited in the tab)
--   market_asins     1 row per ASIN in a product line: role, SKU, specs                    (edited in the tab)
--   keepa_products   1 row per ASIN: what Keepa shows now                                  (pull-keepa)
--   keepa_daily      1 row per ASIN per US Pacific day: price, BSR, Sub Rank, rating       (pull-keepa)
--   keepa_deals      1 row per deal: price drop, lightning deal, coupon, Amazon deal; PIC can hide one  (pull-keepa)
--   h10_asin_weekly  1 row per ASIN per week: Helium 10 units and revenue                  (Helium 10 upload)
-- Run log: the shared ingest_runs table (source 'market: …').
--
-- Needs supabase_auth.sql PART A (is_member, my_profile, team_members).
-- Run once in the SQL Editor. Safe to re-run: it creates what is missing and
-- replaces policies and functions; it never deletes or rewrites data.
-- Writes: the service role (pull-keepa, backfill script) bypasses RLS; team
-- members write only through the market_* functions at the end, which check
-- the role in team_members.
-- The existing keepa_prices, keepa_rank_daily and keepa_master* tables are not touched.
-- =====================================================================


-- ---------------------------------------------------------------- 1. tables

-- Product lines of the Market tab. spec_schema = how the line classifies its ASINs:
-- {"specs": [{"key": "Weight", "src": "Weight", "type": "single" | "multi", "values": ["5 lb", …], "note": "…"}],
--  "main": "<spec key>", "sub": "<spec key>"}. Null = the tab derives it from the research table.
create table if not exists market_lines (
  product_line      text primary key,
  spec_schema       jsonb,
  main_sub_category text,               -- Keepa sub-category whose rank the tab shows as Sub Rank
  active            boolean not null default true,
  updated_by        text,
  updated_at        timestamptz not null default now()
);

-- The ASIN list. One ASIN may be in several lines (one row each).
create table if not exists market_asins (
  product_line text not null references market_lines (product_line) on update cascade,
  asin         text not null check (asin ~ '^B0[A-Z0-9]{8}$'),
  role         text not null check (role in ('Yes4All', 'competitor')),
  brand        text,
  sku          text,                    -- Yes4All only
  source       text,                    -- where the ASIN came from: research folder, Keepa finder, manual…
  fetch_mode   text not null default 'full' check (fetch_mode in ('full', 'lite')),   -- lite: no Buy Box / rating history
  active       boolean not null default true,
  attrs        jsonb not null default '{}',   -- specs noted from the research folder: {"Weight": "20 lb", …}
  ful          text,                    -- fulfillment noted there: FBA | FBM | DS
  specs        jsonb not null default '{}',   -- specs set in "Classify ASINs": win over attrs and the research
                                              -- table; a key set to null = cleared on purpose
  specs_by     text,
  specs_at     timestamptz,
  added_by     text,
  added_at     timestamptz not null default now(),
  primary key (product_line, asin)
);
create index if not exists market_asins_asin on market_asins (asin);

-- What Keepa shows now, 1 row per ASIN, overwritten by each fetch.
-- Product line, role and list brand come from market_asins.
create table if not exists keepa_products (
  asin                 text primary key,
  title                text, brand text, manufacturer text, model text, color text, size text,
  parent_asin          text, variations int,
  image                text,            -- main image file name on m.media-amazon.com/images/I/
  root_category        text, bsr int,
  main_sub_category_id bigint, main_sub_category text, main_sub_rank int,
  sub_ranks            jsonb,           -- {"<category id>": rank, …} every sub-category the ASIN ranks in
  buybox               numeric, buybox_seller text, buybox_is_amazon boolean, buybox_is_fba boolean,
  amazon               numeric, new numeric, new_fba numeric, list_price numeric, offers_new int,
  rating               numeric, reviews int, monthly_sold int,
  buybox_avg30 numeric, buybox_avg90 numeric, buybox_avg180 numeric, buybox_avg365 numeric,
  buybox_low365 numeric, buybox_high365 numeric, new_avg30 numeric, new_avg90 numeric,
  amazon_oos_pct30 numeric, amazon_oos_pct90 numeric,
  coupon_pct_now numeric, coupon_usd_now numeric, lightning_deal_now numeric,
  listed_since         timestamptz, tracking_since timestamptz,
  keepa_last_update    timestamptz,     -- when Keepa itself last refreshed the product
  last_price_change    timestamptz,
  fetched_at           timestamptz,     -- our last fetch of any kind
  last_daily_fetch     timestamptz,     -- our last fetch with rating (and Buy Box for Yes4All)
  no_listing           boolean not null default false   -- Keepa returned no title
);

-- 1 row per ASIN per US Pacific day: last value of the day. sub_rank = rank in the ASIN's main
-- sub-category. Prices in USD. Only what the Market charts draw (supabase_market_slim.sql dropped the
-- other columns; the current rating, reviews, monthly sold, coupon and Buy Box owner are in keepa_products).
create table if not exists keepa_daily (
  asin               text not null,
  day                date not null,
  buybox             real, amazon real, new real,
  bsr                int, sub_rank int,
  primary key (asin, day)
);

-- Deals found in the price history: price_drop (>= 10 % under the 30-day median for >= 2 h, drops
-- less than 6 h apart are one deal), lightning_deal, coupon, and amazon_deal = the deal Keepa reports on the product
-- page (supabase_market_amazon_deal.sql). end_utc null = still running.
-- hidden: a PIC hid it in Deals alert; the row stays and later fetches keep the flag.
create table if not exists keepa_deals (
  asin        text not null,
  type        text not null check (type in ('price_drop', 'lightning_deal', 'coupon', 'amazon_deal')),
  metric      text,                     -- price series used: buybox | new | lightning_deal | coupon
  start_utc   timestamptz not null,
  end_utc     timestamptz,
  hours       real,
  ref_price   numeric,                  -- 30-day median before the deal
  deal_price  numeric,                  -- lowest price during the deal
  drop_pct    numeric,
  coupon      text,                     -- '15%' or '$5.00'
  deal_type   text,                     -- amazon_deal: Keepa dealType, e.g. LIMITED_TIME_DEAL
  badge       text,                     -- amazon_deal: the badge on the product page
  access_type text,                     -- amazon_deal: ALL | PRIME_EARLY_ACCESS | PRIME_EXCLUSIVE
  percent_claimed smallint,             -- amazon_deal: % claimed (lightning deals)
  ends_utc    timestamptz,              -- amazon_deal: the end Keepa announces, when it gives one
  updated_at  timestamptz not null default now(),
  hidden      boolean not null default false,
  hidden_by   text,
  hidden_at   timestamptz,
  hidden_note text,
  primary key (asin, type, start_utc)
);
create index if not exists keepa_deals_end on keepa_deals (end_utc);

-- Helium 10 Market Tracker: units and revenue per ASIN per week. Only the weeks the Market tab counts
-- (units > 0, revenue > 0, not a duplicate of a variation sibling): tools/market_backfill.mjs skips the rest.
create table if not exists h10_asin_weekly (
  asin        text not null,
  week_start  date not null,            -- Sunday, or the period start for a clipped first week
  days        smallint not null default 7,
  units       numeric not null,
  revenue     numeric not null,
  brand       text,
  dup_of      text,                     -- sibling ASIN that keeps this variation family's estimate; null = counted
  imported_at timestamptz not null default now(),
  primary key (asin, week_start)
);

-- Helium 10 product title, one row per ASIN (it was repeated on every week).
create table if not exists h10_asin_titles (
  asin        text primary key,
  title       text,
  imported_at timestamptz not null default now()
);


-- ---------------------------------------------------------------- 2. read access
-- Logged-in team members read; the read-only chat role reads too when it exists; anon gets nothing.
do $$
declare
  t text; ai boolean := exists(select 1 from pg_roles where rolname = 'ai_reader');
begin
  foreach t in array array['market_lines', 'market_asins', 'keepa_products', 'keepa_daily', 'keepa_deals', 'h10_asin_weekly', 'h10_asin_titles'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', 'member read ' || t, t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_member()))', 'member read ' || t, t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    if ai then
      execute format('grant select on public.%I to ai_reader', t);
      execute format('drop policy if exists %I on public.%I', 'ai_reader read ' || t, t);
      execute format('create policy %I on public.%I for select to ai_reader using (true)', 'ai_reader read ' || t, t);
    end if;
  end loop;
end $$;


-- ---------------------------------------------------------------- 3. read functions
-- The API returns at most 1000 rows per request; these return one jsonb instead.

-- Helium 10 weeks: market_h10_catalog_v2() / market_h10_batch_v2() (supabase_market_h10_v2.sql).
-- Keepa daily history: market_keepa_daily_v2() (supabase_market_keepa_daily_v2.sql).


-- ---------------------------------------------------------------- 4. write functions (team members)
-- Role of the signed-in member: manager | leader | pic | viewer; null = not a member.
create or replace function market_my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from my_profile()
$$;

create or replace function market_need_role(p_roles text[]) returns text
language plpgsql stable security definer set search_path = public as $$
declare r text := market_my_role();
begin
  if r is null or not (r = any(p_roles)) then
    raise exception 'Tài khoản này không có quyền sửa dữ liệu Market (cần: %).', array_to_string(p_roles, ', ');
  end if;
  return lower(auth.jwt() ->> 'email');
end $$;

-- Set the specs of an ASIN in a line (Classify ASINs). p_specs replaces the whole set of the PIC's specs.
create or replace function market_set_specs(p_line text, p_asin text, p_specs jsonb) returns market_asins
language plpgsql security definer set search_path = public as $$
declare who text := market_need_role(array['manager', 'leader', 'pic']); r market_asins;
begin
  if p_specs is null or jsonb_typeof(p_specs) <> 'object' then raise exception 'Specs phải là một object.'; end if;
  update market_asins set specs = p_specs, specs_by = who, specs_at = now()
   where product_line = p_line and asin = upper(trim(p_asin)) returning * into r;
  if r.asin is null then raise exception 'Không có ASIN % trong line %.', p_asin, p_line; end if;
  return r;
end $$;

-- Add an ASIN to a line, or change its role / brand / SKU / active flag. The line must exist.
create or replace function market_save_asin(p_line text, p_asin text, p_role text, p_brand text default null,
                                            p_sku text default null, p_active boolean default true) returns market_asins
language plpgsql security definer set search_path = public as $$
declare who text := market_need_role(array['manager', 'leader', 'pic']); r market_asins;
begin
  if not exists (select 1 from market_lines where product_line = p_line) then
    raise exception 'Chưa có product line %.', p_line;
  end if;
  insert into market_asins as m (product_line, asin, role, brand, sku, active, source, added_by)
  values (p_line, upper(trim(p_asin)), p_role, nullif(trim(p_brand), ''), nullif(trim(p_sku), ''), coalesce(p_active, true), 'manual', who)
  on conflict (product_line, asin) do update
    set role = excluded.role, brand = coalesce(excluded.brand, m.brand), sku = coalesce(excluded.sku, m.sku), active = excluded.active
  returning * into r;
  return r;
end $$;

-- Change how a line classifies its ASINs, or its main sub-category. Null keeps the current value.
create or replace function market_set_line(p_line text, p_spec_schema jsonb default null, p_main_sub text default null,
                                           p_active boolean default null) returns market_lines
language plpgsql security definer set search_path = public as $$
declare who text := market_need_role(array['manager', 'leader']); r market_lines;
begin
  if p_spec_schema is not null and coalesce(jsonb_typeof(p_spec_schema -> 'specs'), '') <> 'array' then
    raise exception 'spec_schema cần có mảng "specs".';
  end if;
  update market_lines set spec_schema = coalesce(p_spec_schema, spec_schema),
         main_sub_category = coalesce(nullif(trim(p_main_sub), ''), main_sub_category),
         active = coalesce(p_active, active), updated_by = who, updated_at = now()
   where product_line = p_line returning * into r;
  if r.product_line is null then raise exception 'Chưa có product line %.', p_line; end if;
  return r;
end $$;

-- Hide a deal in Deals alert (p_hidden false shows it again). The row is kept.
create or replace function market_hide_deal(p_asin text, p_type text, p_start timestamptz, p_hidden boolean default true,
                                            p_note text default null) returns keepa_deals
language plpgsql security definer set search_path = public as $$
declare who text := market_need_role(array['manager', 'leader', 'pic']); r keepa_deals;
begin
  update keepa_deals set hidden = coalesce(p_hidden, true),
         hidden_by = case when coalesce(p_hidden, true) then who end,
         hidden_at = case when coalesce(p_hidden, true) then now() end,
         hidden_note = case when coalesce(p_hidden, true) then nullif(trim(p_note), '') end
   where asin = p_asin and type = p_type and start_utc = p_start returning * into r;
  if r.asin is null then raise exception 'Không tìm thấy deal này.'; end if;
  return r;
end $$;

-- Only signed-in members may call the functions (each checks membership / role itself).
do $$
declare f text;
begin
  foreach f in array array['market_my_role()',
                           'market_need_role(text[])', 'market_set_specs(text, text, jsonb)',
                           'market_save_asin(text, text, text, text, text, boolean)',
                           'market_set_line(text, jsonb, text, boolean)',
                           'market_hide_deal(text, text, timestamptz, boolean, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;


-- ---------------------------------------------------------------- 5. check
select c.relname as table_name, c.relrowsecurity as rls,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('market_lines', 'market_asins', 'keepa_products', 'keepa_daily', 'keepa_deals', 'h10_asin_weekly', 'h10_asin_titles')
order by 1;
