-- =====================================================================
-- supabase_market_price_track.sql: "Thiếu ASIN?" on the Home deal table and the Market Daily view
--
-- market_track_asins(p_line, p_asins): a PIC (or leader / manager) adds competitor ASINs that are missing from
-- a product line, for price tracking only. Each one goes into market_asins as a competitor with fetch_mode 'lite':
-- pull-keepa then reads its price (New / Amazon), image, title, brand, bought-last-month, BSR, coupon and deals
-- about every 2 hours (1 token), without the Buy Box and rating history of a full fetch. No Helium 10 needed.
--   - an ASIN of the team (skus, or a Yes4All row of market_asins) is skipped;
--   - an ASIN already tracked in the line is left as it is; an inactive one is switched back on;
--   - an ASIN removed from the line earlier (market_asin_removals) is added back: adding it is a later, explicit choice.
-- Then it asks pull-keepa (mode "sync", signed like the hourly cron) to fetch the new ASINs right away, so they
-- show up in a few minutes rather than at the next scheduled run. If that call cannot be queued the ASINs
-- still wait for the next run.
-- Not from :01:00 to :05:00 of the hour: the hourly run (cron at :05, supabase_market_keepa_cron.sql) needs the single
-- Keepa run lease (held at most 4 minutes) and does not retry if a sync still holds it, so that hour's run would be
-- lost. In that window the new ASINs are left to the :05 run, which fetches never-fetched ASINs first (fetched_at
-- null): 'fetch' is false, 'soon' true. From :05 on a clash only skips the sync, and the ASINs wait for the next run.
-- Returns {added, had, own, invalid, fetch}. Needs supabase_market_ingest.sql, supabase_market_asin_removal.sql,
-- supabase_market_keepa_live.sql (the signing secret) and pg_net.
-- Run supabase_market_deal_watch.sql again too: its `lines` now lists every active line (brands [] when none).
-- Safe to run again.
-- =====================================================================
begin;

create or replace function public.market_track_asins(p_line text, p_asins text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  who text := public.market_need_role(array['manager', 'leader', 'pic']);
  wanted text[];
  bad text[];
  own text[];
  had text[];
  added text[] := '{}';
  a text;
  ts text;
  secret text;
  queued boolean := false;
  soon boolean := floor(extract(epoch from clock_timestamp()))::bigint % 3600 between 60 and 300;
begin
  if not exists (select 1 from market_lines l where l.product_line = p_line and l.active) then
    raise exception 'Product line này không còn hoạt động trong Market.' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(distinct x) filter (where x ~ '^B0[A-Z0-9]{8}$'), '{}'),
         coalesce(array_agg(distinct x) filter (where x !~ '^B0[A-Z0-9]{8}$'), '{}')
    into wanted, bad
    from (select upper(btrim(v)) as x from unnest(coalesce(p_asins, '{}')) v where btrim(coalesce(v, '')) <> '') t;
  if cardinality(wanted) > 30 then
    raise exception 'Tối đa 30 ASIN mỗi lần.' using errcode = '22023';
  end if;

  select coalesce(array_agg(x order by x), '{}') into own from unnest(wanted) x
   where exists (select 1 from skus s where upper(s.asin) = x)
      or exists (select 1 from market_asins m where m.asin = x and m.role = 'Yes4All');
  select coalesce(array_agg(x order by x), '{}') into had from unnest(wanted) x
   where not (x = any(own))
     and exists (select 1 from market_asins m where m.product_line = p_line and m.asin = x and m.active)
     and not exists (select 1 from market_asin_removals r where r.product_line = p_line and r.asin = x);

  foreach a in array wanted loop
    continue when a = any(own) or a = any(had);
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_line || '|' || a, 0));
    delete from market_asin_removals r where r.product_line = p_line and r.asin = a;
    insert into market_asins as m (product_line, asin, role, fetch_mode, active, source, added_by)
    values (p_line, a, 'competitor', 'lite', true, 'PIC: price tracking', who)
    on conflict (product_line, asin) do update set active = true;
    added := added || a;
  end loop;

  -- fetch the new ASINs now (pull-keepa takes at most 20 in one call; the rest wait for the hourly run)
  if cardinality(added) > 0 and not soon then
    begin
      ts := floor(extract(epoch from clock_timestamp()))::bigint::text;
      select decrypted_secret into strict secret from vault.decrypted_secrets where name = 'market_keepa_hook_secret';
      perform net.http_post(
        url := 'https://zlksfonvnxqxdumwlysf.supabase.co/functions/v1/pull-keepa',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-market-keepa-ts', ts,
          'x-market-keepa-mode', 'sync', 'x-market-keepa-asins', array_to_string(added[1:20], ','),
          'x-market-keepa-signature', encode(extensions.hmac(convert_to('market-keepa:' || ts || ':sync:' || array_to_string(added[1:20], ','), 'UTF8'),
                                                             decode(secret, 'hex'), 'sha256'), 'hex')),
        body := '{}'::jsonb, timeout_milliseconds := 60000
      );
      queued := true;
    exception when others then
      queued := false;
    end;
  end if;

  return jsonb_build_object('added', to_jsonb(added), 'had', to_jsonb(had), 'own', to_jsonb(own), 'invalid', to_jsonb(bad), 'fetch', queued,
                            'soon', soon and cardinality(added) > 0);
end
$$;

revoke all on function public.market_track_asins(text, text[]) from public, anon;
grant execute on function public.market_track_asins(text, text[]) to authenticated;

notify pgrst, 'reload schema';

commit;
