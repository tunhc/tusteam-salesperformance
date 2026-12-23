-- One-time slimming of the two largest Market tables (applied 2026-12-17). The database was at its 500 MB limit.
-- Apply after supabase_market_keepa_live.sql (its market_keepa_apply updates only the columns kept here) and
-- supabase_market_h10_v2.sql (market_h10_batch_v2 reads the title from h10_asin_titles). Safe to run again.
-- The rows and columns removed were exported to CSV before this ran.
--
-- 1. h10_asin_weekly: the weeks the Market tab never reads are deleted (units or revenue 0, or the estimate of a
--    variation family repeated on a sibling: dup_of), the title moves to h10_asin_titles (one row per ASIN instead
--    of one per week) and the export file name (source) is dropped. tools/market_backfill.mjs no longer writes them.
-- 2. keepa_daily keeps the columns the Market charts draw: buybox, amazon, new, bsr, sub_rank. The current rating,
--    reviews, monthly sold, coupon, list price and Buy Box owner stay in keepa_products / keepa_master; only their
--    day-by-day history goes.
-- 3. The v1 read functions, which read the dropped columns, are dropped: market.js calls the v2 ones.
--
-- Space comes back only after VACUUM FULL, which cannot run in a transaction: run it after this file, outside
-- minutes :05 (pull-keepa) and :17 (sku-alerts):
--   vacuum (full, analyze) public.h10_asin_weekly;
--   vacuum (full, analyze) public.keepa_daily;
begin;

-- 1. Helium 10
create table if not exists public.h10_asin_titles (
  asin        text primary key,
  title       text,
  imported_at timestamptz not null default now()
);
alter table public.h10_asin_titles enable row level security;
drop policy if exists "member read h10_asin_titles" on public.h10_asin_titles;
create policy "member read h10_asin_titles" on public.h10_asin_titles for select to authenticated using ((select public.is_member()));
revoke all on public.h10_asin_titles from anon;
grant select on public.h10_asin_titles to authenticated;
grant all on public.h10_asin_titles to service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'ai_reader') then
    grant select on public.h10_asin_titles to ai_reader;
    drop policy if exists "ai_reader read h10_asin_titles" on public.h10_asin_titles;
    create policy "ai_reader read h10_asin_titles" on public.h10_asin_titles for select to ai_reader using (true);
  end if;
end $$;

do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'h10_asin_weekly' and column_name = 'title') then
    insert into public.h10_asin_titles (asin, title, imported_at)
    select asin, max(title), max(imported_at) from public.h10_asin_weekly where title is not null group by asin
    on conflict (asin) do update set title = excluded.title, imported_at = excluded.imported_at;
  end if;
end $$;

delete from public.h10_asin_weekly
where dup_of is not null or not (units > 0 and revenue > 0);

alter table public.h10_asin_weekly drop column if exists title, drop column if exists source;

-- 2. Keepa daily
alter table public.keepa_daily
  drop column if exists buybox_low, drop column if exists buybox_high, drop column if exists new_low,
  drop column if exists list_price, drop column if exists lightning_deal_low,
  drop column if exists coupon_pct, drop column if exists coupon_usd,
  drop column if exists bsr_best, drop column if exists sub_rank_best,
  drop column if exists monthly_sold, drop column if exists rating, drop column if exists reviews,
  drop column if exists offers_new, drop column if exists buybox_is_amazon;

-- 3. v1 read functions
drop function if exists public.market_h10_series();
drop function if exists public.market_h10_catalog();
drop function if exists public.market_h10_batch(text[]);
drop function if exists public.market_keepa_daily(text[], date);

notify pgrst, 'reload schema';
commit;
