-- Apply after supabase_market_ingest.sql. The catalog is read once; weekly
-- observations are fetched by ASIN in bounded groups.
begin;

create or replace function public.market_h10_catalog() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when (select public.is_member()) then (
    select jsonb_build_object('asins', coalesce(jsonb_agg(asin order by asin), '[]'::jsonb))
    from (
      select distinct a.asin
      from public.market_asins a
      join public.market_lines l using (product_line)
      where a.active and l.active
        and exists (select 1 from public.h10_asin_weekly w where w.asin = a.asin)
    ) catalog
  ) end
$$;

create or replace function public.market_h10_batch(p_asins text[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (select public.is_member()) then
    return null;
  end if;
  if cardinality(p_asins) > 100 then
    raise exception 'A Helium 10 batch can contain at most 100 ASINs.' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(series order by asin), '[]'::jsonb)
    from (
      select asin, jsonb_build_object(
        'asin', asin, 'brand', max(brand), 'title', max(title),
        'period_from', min(week_start), 'period_to', max(week_start + days - 1),
        'imported_at', max(imported_at),
        'week', jsonb_agg(week_start order by week_start), 'days', jsonb_agg(days order by week_start),
        'units', jsonb_agg(units order by week_start), 'revenue', jsonb_agg(revenue order by week_start),
        'dup_of', jsonb_agg(dup_of order by week_start)
      ) as series
      from public.h10_asin_weekly
      where asin = any(p_asins)
      group by asin
    ) batch
  );
end
$$;

revoke all on function public.market_h10_catalog(), public.market_h10_batch(text[]) from public, anon;
grant execute on function public.market_h10_catalog(), public.market_h10_batch(text[]) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
