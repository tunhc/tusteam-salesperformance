-- =====================================================================
-- supabase_market_deal_watch.sql: Home card "Deal đối thủ" (home.js)
--
-- market_deal_watch(p_weeks, p_top): per Market product line, the top-N competitor brands by Helium 10
-- revenue over the last p_weeks weeks of the import (the "key" competitors; Yes4All excluded), plus every
-- competitor brand that has a deal running now. A deal is a keepa_deals row of a competitor ASIN of the line
-- with end_utc null and not hidden, i.e. the same rule as the Market tab's "Deals alert" (a price drop or lightning
-- deal of an ASIN with an Amazon deal running is left out: it is that deal; badge / dtype / access / ends describe it). `lines` has every active
-- line, with brands [] when none is key or on deal, and `at` = the latest Keepa fetch of the line's competitor ASINs
-- (the "Cập nhật lần cuối" note of the Home card: the most recent fetch, not one per ASIN).
-- Returns null for a non-member. Read only: creates one function, touches no data.
-- Safe to run again.
-- =====================================================================
begin;

create or replace function public.market_deal_watch(p_weeks int default 13, p_top int default 3) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when (select public.is_member()) then (
    with win as (
      select max(week_start) as w_to, max(week_start) - (greatest(p_weeks, 1) - 1) * 7 as w_from from public.h10_asin_weekly
    ), ca as (            -- competitor ASINs of the active lines; brand: Helium 10, else the ASIN list, else Keepa
      select a.product_line as line, a.asin,
             nullif(btrim(coalesce((select max(h.brand) from public.h10_asin_weekly h where h.asin = a.asin and btrim(coalesce(h.brand, '')) <> ''), a.brand, p.brand)), '') as brand
      from public.market_asins a
      join public.market_lines l on l.product_line = a.product_line
      left join public.keepa_products p on p.asin = a.asin
      where a.active and l.active and a.role = 'competitor'
    ), cb as (
      select line, asin, brand, coalesce(lower(brand), '?') as k from ca where coalesce(brand, '') !~* 'yes4all|y4a'
    ), rev as (
      select cb.line, cb.k, sum(h.revenue) as rev
      from cb join public.h10_asin_weekly h on h.asin = cb.asin, win
      where cb.brand is not null and h.week_start >= win.w_from and h.units > 0 and h.revenue > 0 and h.dup_of is null
      group by 1, 2
    ), rk as (
      select line, k, rev, row_number() over (partition by line order by rev desc, k) as rn from rev
    ), dl as (
      select cb.line, cb.k,
             jsonb_agg(jsonb_build_object('asin', d.asin, 'type', d.type, 'start', d.start_utc, 'drop', d.drop_pct, 'coupon', d.coupon,
                                          'price', d.deal_price, 'ref', d.ref_price, 'badge', d.badge, 'dtype', d.deal_type,
                                          'access', d.access_type, 'ends', d.ends_utc) order by d.start_utc desc) as deals
      from cb join public.keepa_deals d on d.asin = cb.asin
      where d.end_utc is null and not d.hidden
        -- a price drop / lightning deal of an ASIN with an Amazon deal running is that deal (supabase_market_amazon_deal.sql)
        and not (d.type in ('price_drop', 'lightning_deal') and exists (
          select 1 from public.keepa_deals a where a.asin = d.asin and a.type = 'amazon_deal' and a.end_utc is null))
      group by 1, 2
    ), da as (            -- the ASINs behind those deals, with what the hover card shows (Keepa product)
      select distinct d.asin from cb join public.keepa_deals d on d.asin = cb.asin where d.end_utc is null and not d.hidden
    ), br as (
      select cb.line, cb.k, coalesce(min(cb.brand), 'Chưa rõ brand') as brand, count(*) as asins
      from cb group by 1, 2
    ), pick as (
      select br.line, jsonb_build_object('brand', br.brand, 'rank', rk.rn, 'rev', round(coalesce(rk.rev, 0)), 'asins', br.asins,
                                         'key', coalesce(rk.rn <= p_top, false), 'deals', coalesce(dl.deals, '[]'::jsonb)) as b
      from br left join rk on rk.line = br.line and rk.k = br.k left join dl on dl.line = br.line and dl.k = br.k
      where rk.rn <= p_top or dl.deals is not null
    ), x as (             -- every active line, brands [] when no competitor is key or on deal (Home: "Thiếu ASIN?")
      select l.product_line as line,
             (select max(p.fetched_at) from cb join public.keepa_products p on p.asin = cb.asin where cb.line = l.product_line) as at,
             coalesce((select jsonb_agg(p.b order by (p.b->>'rank')::int nulls last, p.b->>'brand') from pick p where p.line = l.product_line), '[]'::jsonb) as bs
      from public.market_lines l where l.active
    )
    select jsonb_build_object(
      'asins', coalesce((select jsonb_object_agg(p.asin, jsonb_build_object('t', left(p.title, 160), 'i', p.image, 'b', p.buybox, 'n', p.new, 'r', p.rating,
                                                                             'rv', p.reviews, 'ms', p.monthly_sold, 'br', p.brand))
                         from public.keepa_products p where p.asin in (select asin from da)), '{}'::jsonb),
      'period_from', (select w_from from win), 'period_to', (select w_to from win) + 6, 'weeks', p_weeks, 'top', p_top,
      'lines', coalesce((select jsonb_agg(jsonb_build_object('line', x.line, 'at', x.at, 'brands', x.bs,
          'skus', (select coalesce(jsonb_agg(distinct y.sku), '[]'::jsonb) from public.market_asins y where y.product_line = x.line and y.role = 'Yes4All' and y.active and y.sku is not null)) order by x.line)
        from x), '[]'::jsonb)
    )
  ) end
$$;

revoke all on function public.market_deal_watch(int, int) from public, anon;
grant execute on function public.market_deal_watch(int, int) to authenticated;

notify pgrst, 'reload schema';

commit;
