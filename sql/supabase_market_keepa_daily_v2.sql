-- Market tab: daily Keepa history of a group of ASINs, only what the tab draws (BSR and price).
-- Apply after supabase_market_ingest.sql. Safe to run again. market_keepa_daily (v1, every column)
-- stays for pages still running the previous market.js.
--
-- One object per ASIN: a = ASIN, d0 = first day, o = day offset of each row from d0,
-- b = BSR, s = Sub Rank (rank in the ASIN's main sub-category), p = Keepa price = lowest New price, else Buy Box. The New price is there on about 91 % of
-- the days (Buy Box on about 20 %: the 2-hourly competitor fetch does not ask for it) and is within
-- 0.1-0.3 % of the Buy Box on the days that have both.
begin;

create or replace function public.market_keepa_daily_v2(p_asins text[], p_from date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (select public.is_member()) then
    return null;
  end if;
  if cardinality(p_asins) > 100 then
    raise exception 'A Keepa daily batch can contain at most 100 ASINs.' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(series order by asin), '[]'::jsonb)
    from (
      select asin, jsonb_build_object(
        'a', asin, 'd0', d0,
        'o', jsonb_agg(day - d0 order by day),
        'b', jsonb_agg(bsr order by day),
        's', jsonb_agg(sub_rank order by day),
        'p', jsonb_agg(price order by day)
      ) as series
      from (
        select k.asin, k.day, k.bsr, k.sub_rank, round(coalesce(k.new, k.buybox)::numeric, 2) as price,
               min(k.day) over (partition by k.asin) as d0
        from public.keepa_daily k
        where k.asin = any(p_asins) and (p_from is null or k.day >= p_from)
          and (k.bsr is not null or k.sub_rank is not null or k.new is not null or k.buybox is not null)
      ) rows
      group by asin, d0
    ) batch
  );
end
$$;

revoke all on function public.market_keepa_daily_v2(text[], date) from public, anon;
grant execute on function public.market_keepa_daily_v2(text[], date) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
