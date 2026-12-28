-- Market tab: Helium 10 is the only source of market sales (the research files are no longer read).
-- Apply after supabase_market_ingest.sql. Safe to run again.
--
-- 1. market_h10_catalog_v2(): the ASINs to read, plus a version string and the export period, so the
--    browser keeps the series it already has (IndexedDB) until a new Helium 10 import changes the version.
-- 2. market_h10_batch_v2(p_asins): only the rows the tab uses (units > 0, revenue > 0, not a duplicate of a
--    variation sibling), in a compact shape: about 2.5 MB for every ASIN instead of about 10 MB.
-- 3. One-time copy of the competitor specs and fulfillment that the tab read from the research tables
--    (market_tables) into market_asins.attrs / ful, so spec filters keep working without those tables.
-- The title comes from h10_asin_titles (supabase_market_slim.sql moved it out of the weekly rows).
begin;

create or replace function public.market_h10_catalog_v2() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when (select public.is_member()) then (
    with cat as (
      select distinct a.asin
      from public.market_asins a join public.market_lines l using (product_line)
      where a.active and l.active
    ), w as (
      select h.* from public.h10_asin_weekly h where h.asin in (select asin from cat)
    ), used as (
      select distinct asin from w where units > 0 and revenue > 0 and dup_of is null
    )
    select jsonb_build_object(
      'asins', coalesce((select jsonb_agg(asin order by asin) from used), '[]'::jsonb),
      'version', md5(concat_ws('|', (select max(imported_at) from w), (select count(*) from w),
                               (select string_agg(asin, ',' order by asin) from used))),
      'meta', (select jsonb_build_object('period_from', min(week_start), 'period_to', max(week_start + days - 1),
                                         'imported_at', max(imported_at), 'asins', count(distinct asin)) from w)
    )
  ) end
$$;

-- One object per ASIN: a = ASIN, b = brand, t = title, w0 = first week start,
-- o = day offset of each week from w0, d = days of each week (null when every week has 7),
-- u = units, r = revenue.
create or replace function public.market_h10_batch_v2(p_asins text[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (select public.is_member()) then
    return null;
  end if;
  if cardinality(p_asins) > 200 then
    raise exception 'A Helium 10 batch can contain at most 200 ASINs.' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(series order by asin), '[]'::jsonb)
    from (
      select asin, jsonb_build_object(
        'a', asin, 'b', max(brand), 't', (select t.title from public.h10_asin_titles t where t.asin = rows.asin), 'w0', w0,
        'o', jsonb_agg(week_start - w0 order by week_start),
        'd', case when bool_and(days = 7) then null else jsonb_agg(days order by week_start) end,
        'u', jsonb_agg(round(units, 2) order by week_start),
        'r', jsonb_agg(round(revenue, 2) order by week_start)
      ) as series
      from (
        select h.*, min(h.week_start) over (partition by h.asin) as w0
        from public.h10_asin_weekly h
        where h.asin = any(p_asins) and h.units > 0 and h.revenue > 0 and h.dup_of is null
      ) rows
      group by asin, w0
    ) batch
  );
end
$$;

revoke all on function public.market_h10_catalog_v2(), public.market_h10_batch_v2(text[]) from public, anon;
grant execute on function public.market_h10_catalog_v2(), public.market_h10_batch_v2(text[]) to authenticated, service_role;

-- Specs of the research tables, read the way market.js read them: the first table (by sort) and the first row
-- with a value win; column names as in market.js ATTR_COLS; fulfillment as market.js fulOf().
with t as (
  select id, category, sort, columns, rows from public.market_tables
), cols as (
  select t.id, trim(c.name) as name, (c.i - 1)::int as idx
  from t, jsonb_array_elements_text(t.columns) with ordinality c(name, i)
), k as (
  select id,
    coalesce(min(idx) filter (where name ~* '^child asin$'), min(idx) filter (where name ~* '^asin(\s*\(.*\))?$')) as ai,
    min(idx) filter (where name ~* '^size$') as size_i,
    min(idx) filter (where name ~* '^colou?r$') as color_i,
    min(idx) filter (where name ~* '^material_group$') as material_i,
    min(idx) filter (where name ~* '^set_short$') as set_i,
    min(idx) filter (where name ~* '^category$') as type_i,
    min(idx) filter (where name ~* '^(fulfillment|channel|sale channel)$') as ful_i
  from cols group by id
), r as (
  select t.category, t.sort, t.id, x.n, x.row, k.ai, k.size_i, k.color_i, k.material_i, k.set_i, k.type_i, k.ful_i
  from t join k using (id), jsonb_array_elements(t.rows) with ordinality x(row, n)
  where k.ai is not null
), cells as (
  select r.category, trim(r.row ->> r.ai) as asin, v.key, trim(r.row ->> v.idx) as val, r.sort, r.id, r.n
  from r cross join lateral (values ('Size', r.size_i), ('Color', r.color_i), ('Material', r.material_i),
                                    ('Set', r.set_i), ('Type', r.type_i), ('_ful', r.ful_i)) v(key, idx)
  where v.idx is not null
), firsts as (
  select distinct on (category, asin, key) category, asin, key, val
  from cells
  where asin ~ '^B0[A-Z0-9]{8}$' and coalesce(val, '') <> ''
  order by category, asin, key, sort, id, n
), spec as (
  select category, asin,
    jsonb_object_agg(key, val) filter (where key <> '_ful') as attrs,
    max(case when key <> '_ful' then null
             when val ~* 'fba|ships from amazon' then 'FBA'
             when val ~* 'fbm|ships from' then 'FBM'
             when length(val) <= 12 then val end) as ful
  from firsts group by category, asin
)
update public.market_asins m
set attrs = m.attrs || coalesce(s.attrs, '{}'::jsonb),
    ful = coalesce(m.ful, s.ful)
from spec s
where m.product_line = s.category and m.asin = s.asin
  and (m.attrs is distinct from m.attrs || coalesce(s.attrs, '{}'::jsonb) or (m.ful is null and s.ful is not null));

notify pgrst, 'reload schema';
commit;
