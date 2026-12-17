-- Apply after supabase_market_ingest.sql. The schedule is installed separately
-- after the Edge Function passes a live smoke test.
begin;

create table if not exists public.market_keepa_run_state (
  singleton boolean primary key check (singleton),
  run_id uuid,
  lease_until timestamptz,
  last_slot bigint
);
alter table public.market_keepa_run_state enable row level security;
revoke all on public.market_keepa_run_state from public, anon, authenticated;
insert into public.market_keepa_run_state(singleton) values (true) on conflict do nothing;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'market_keepa_hook_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'market_keepa_hook_secret');
  end if;
end
$$;

create or replace function public.market_keepa_config() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'keys', (select coalesce(jsonb_agg(key order by key), '[]'::jsonb) from (
      select distinct btrim(part) as key
      from vault.decrypted_secrets s
      cross join lateral regexp_split_to_table(s.decrypted_secret, ',') part
      where s.name in ('keepa_api_keys', 'keepa_api_key') and btrim(part) <> ''
    ) keys),
    'signing_secret', (select decrypted_secret from vault.decrypted_secrets where name = 'market_keepa_hook_secret')
  )
$$;

create or replace function public.market_keepa_claim(p_run uuid, p_slot bigint, p_asins text[], p_limit int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  candidates jsonb;
begin
  if p_limit not between 1 and 100 or cardinality(p_asins) > 20 then
    raise exception 'Invalid Keepa run size' using errcode = '22023';
  end if;
  update market_keepa_run_state
    set run_id = p_run, lease_until = now() + interval '4 minutes', last_slot = coalesce(p_slot, last_slot)
    where singleton and (lease_until is null or lease_until <= now())
      and (p_slot is null or last_slot is null or last_slot < p_slot);
  if not found then return jsonb_build_object('claimed', false); end if;

  with roster as materialized (
    select a.asin, bool_or(a.role = 'Yes4All') as own,
           bool_or(a.fetch_mode = 'full') as full_fetch
    from market_asins a join market_lines l using (product_line)
    where a.active and l.active and (p_asins is null or a.asin = any(p_asins))
    group by a.asin
  ), active as materialized (
    select r.*, p.fetched_at, p.last_daily_fetch, p.no_listing
    from roster r left join keepa_products p using (asin)
  ), daily as materialized (
    select asin, own, case when own then 'buybox' else 'rating' end as mode
    from active
    where (own or full_fetch) and (p_asins is not null or
      (last_daily_fetch is null or last_daily_fetch <= now() - interval '24 hours'))
      and (p_asins is not null or not coalesce(no_listing, false) or fetched_at <= now() - interval '24 hours')
    order by last_daily_fetch nulls first, own desc, asin
    limit case when p_asins is not null then p_limit else
      greatest(1, ((select count(*) from active where own or full_fetch) + 287) / 288) end
  ), prices as (
    select a.asin, a.own, 'price' as mode
    from active a
    where not exists (select 1 from daily d where d.asin=a.asin)
      and (p_asins is not null or fetched_at is null or fetched_at <= now() -
        case when coalesce(no_listing, false) then interval '24 hours' else interval '115 minutes' end)
    order by fetched_at nulls first, a.asin
    limit greatest(0, p_limit - (select count(*) from daily))
  )
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into candidates
  from (select * from daily union all select * from prices) r;
  return jsonb_build_object('claimed', true, 'candidates', candidates);
end
$$;

create or replace function public.market_keepa_apply(p_run uuid, p_products jsonb, p_daily jsonb, p_deals jsonb)
returns void language plpgsql security definer set search_path = public set timezone = 'UTC' as $$
begin
  perform 1 from market_keepa_run_state
    where singleton and run_id = p_run and lease_until > now() for update;
  if not found then raise exception 'Keepa run lease expired'; end if;

  -- Populate an existing row so omitted fields, such as Buy Box on a price-only
  -- fetch, retain their previous value. Explicit JSON null still clears a value.
  insert into keepa_products as current
  select (jsonb_populate_record(existing, patch)).*
  from jsonb_array_elements(p_products) patch
  left join keepa_products existing on existing.asin = patch->>'asin'
  on conflict (asin) do update set
      (title, brand, manufacturer, model, color,
       size, parent_asin, variations, image, root_category,
       bsr, main_sub_category_id, main_sub_category, main_sub_rank, sub_ranks,
       buybox, buybox_seller, buybox_is_amazon, buybox_is_fba, amazon,
       new, new_fba, list_price, offers_new, rating,
       reviews, monthly_sold, buybox_avg30, buybox_avg90, buybox_avg180,
       buybox_avg365, buybox_low365, buybox_high365, new_avg30, new_avg90,
       amazon_oos_pct30, amazon_oos_pct90, coupon_pct_now, coupon_usd_now, lightning_deal_now,
       listed_since, tracking_since, keepa_last_update, last_price_change, fetched_at,
       last_daily_fetch, no_listing) =
      (excluded.title, excluded.brand, excluded.manufacturer, excluded.model, excluded.color,
       excluded.size, excluded.parent_asin, excluded.variations, excluded.image, excluded.root_category,
       excluded.bsr, excluded.main_sub_category_id, excluded.main_sub_category, excluded.main_sub_rank, excluded.sub_ranks,
       excluded.buybox, excluded.buybox_seller, excluded.buybox_is_amazon, excluded.buybox_is_fba, excluded.amazon,
       excluded.new, excluded.new_fba, excluded.list_price, excluded.offers_new, excluded.rating,
       excluded.reviews, excluded.monthly_sold, excluded.buybox_avg30, excluded.buybox_avg90, excluded.buybox_avg180,
       excluded.buybox_avg365, excluded.buybox_low365, excluded.buybox_high365, excluded.new_avg30, excluded.new_avg90,
       excluded.amazon_oos_pct30, excluded.amazon_oos_pct90, excluded.coupon_pct_now, excluded.coupon_usd_now, excluded.lightning_deal_now,
       excluded.listed_since, excluded.tracking_since, excluded.keepa_last_update, excluded.last_price_change, excluded.fetched_at,
       excluded.last_daily_fetch, excluded.no_listing)
  where current.fetched_at is null or current.fetched_at <= excluded.fetched_at;

  insert into keepa_daily as current
  select (jsonb_populate_record(existing, patch)).*
  from jsonb_array_elements(p_daily) patch
  left join keepa_daily existing on existing.asin = patch->>'asin' and existing.day = (patch->>'day')::date
  on conflict (asin, day) do update set
      (buybox, buybox_low, buybox_high, amazon, new,
       new_low, list_price, lightning_deal_low, coupon_pct, coupon_usd,
       bsr, bsr_best, sub_rank, sub_rank_best, monthly_sold,
       rating, reviews, offers_new, buybox_is_amazon) =
      (excluded.buybox, excluded.buybox_low, excluded.buybox_high, excluded.amazon, excluded.new,
       excluded.new_low, excluded.list_price, excluded.lightning_deal_low, excluded.coupon_pct, excluded.coupon_usd,
       excluded.bsr, excluded.bsr_best, excluded.sub_rank, excluded.sub_rank_best, excluded.monthly_sold,
       excluded.rating, excluded.reviews, excluded.offers_new, excluded.buybox_is_amazon)
  where current is distinct from excluded;

  -- Never assign hidden / hidden_by / hidden_at / hidden_note on conflict.
  insert into keepa_deals as current
    (asin, type, metric, start_utc, end_utc, hours, ref_price, deal_price, drop_pct, coupon)
  select d.asin, d.type, d.metric, d.start_utc, d.end_utc, d.hours, d.ref_price, d.deal_price, d.drop_pct, d.coupon
  from jsonb_populate_recordset(null::keepa_deals, p_deals) d
  on conflict (asin, type, start_utc) do update set
    (metric, end_utc, hours, ref_price, deal_price, drop_pct, coupon, updated_at) =
    (excluded.metric, excluded.end_utc, excluded.hours, excluded.ref_price, excluded.deal_price, excluded.drop_pct, excluded.coupon, now())
  where (current.metric, current.end_utc, current.hours, current.ref_price, current.deal_price, current.drop_pct, current.coupon)
    is distinct from (excluded.metric, excluded.end_utc, excluded.hours, excluded.ref_price, excluded.deal_price, excluded.drop_pct, excluded.coupon);
end
$$;

create or replace function public.market_keepa_finish(p_run uuid, p_status text, p_requested int, p_written int, p_message text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update market_keepa_run_state set run_id = null, lease_until = null
    where singleton and run_id = p_run;
  if found then
    insert into ingest_runs (source, status, rows_in, rows_loaded, message)
    values ('market: keepa live', p_status, p_requested, p_written, left(p_message, 500));
  end if;
end
$$;

revoke all on function public.market_keepa_config(), public.market_keepa_claim(uuid,bigint,text[],int),
  public.market_keepa_apply(uuid,jsonb,jsonb,jsonb), public.market_keepa_finish(uuid,text,int,int,text)
  from public, anon, authenticated;
grant execute on function public.market_keepa_config(), public.market_keepa_claim(uuid,bigint,text[],int),
  public.market_keepa_apply(uuid,jsonb,jsonb,jsonb), public.market_keepa_finish(uuid,text,int,int,text)
  to service_role;

notify pgrst, 'reload schema';
commit;
