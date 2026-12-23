-- supabase_market_amazon_deal.sql: Amazon deals of competitor ASINs, as Keepa reports them (product.deals).
-- Apply before supabase_market_keepa_live.sql (market_keepa_apply writes these columns) and
-- supabase_market_deal_watch.sql. Safe to run again.
--
-- Until now every deal type was inferred from the price history (price_drop, lightning_deal, coupon). Keepa also
-- returns the deal running now on the product page: dealType (LIMITED_TIME_DEAL, PRIME_DAY, PRIME_EXCLUSIVE,
-- SELLING_FAST..., Keepa adds new ones) and the badge text shown to shoppers ("Limited time deal"). It has no history,
-- so pull-keepa sends what it sees on every fetch of a competitor and market_keepa_apply keeps one amazon_deal row
-- per deal: it starts at Keepa's startTime (else the first fetch that shows it) and ends at the first fetch that no
-- longer shows it. The Market tab and the Home card show a price_drop or lightning_deal of the same ASIN that
-- overlaps an amazon_deal as that Amazon deal.
begin;

alter table public.keepa_deals drop constraint if exists keepa_deals_type_check;
alter table public.keepa_deals add constraint keepa_deals_type_check
  check (type in ('price_drop', 'lightning_deal', 'coupon', 'amazon_deal'));

alter table public.keepa_deals
  add column if not exists deal_type       text,       -- amazon_deal: Keepa dealType, e.g. LIMITED_TIME_DEAL
  add column if not exists badge           text,       -- amazon_deal: the badge on the product page
  add column if not exists access_type     text,       -- amazon_deal: ALL | PRIME_EARLY_ACCESS | PRIME_EXCLUSIVE
  add column if not exists percent_claimed smallint,   -- amazon_deal: % claimed (lightning deals)
  add column if not exists ends_utc        timestamptz; -- amazon_deal: the end Keepa announces, when it gives one

notify pgrst, 'reload schema';
commit;
