-- Apply after supabase_market_ingest.sql and supabase_market_amazon_deal.sql. The schedule is installed separately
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

-- p_deal_scope (one object per competitor whose deals were recomputed): {asin, from, carry: [{type, end_utc, low,
-- coupon}]}. The deals from `from` on are what this fetch computed; carry = the deals that began earlier and were
-- still running at `from`. Without it (an older pull-keepa) the deals are only upserted, as before.
-- p_amazon_deals (one object per competitor fetched): {asin, at (fetch time), deal: null | {deal_type, badge,
-- access_type, percent_claimed, start_utc, ends_utc, ref_price, price}} = the Amazon deal Keepa shows running now
-- (supabase_market_amazon_deal.sql). amazon_deal rows are kept from these alone, never by the window above.
drop function if exists public.market_keepa_apply(uuid, jsonb, jsonb, jsonb);
drop function if exists public.market_keepa_apply(uuid, jsonb, jsonb, jsonb, jsonb);
create or replace function public.market_keepa_apply(p_run uuid, p_products jsonb, p_daily jsonb, p_deals jsonb,
  p_deal_scope jsonb default null, p_amazon_deals jsonb default null)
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
      (buybox, amazon, new, bsr, sub_rank) =
      (excluded.buybox, excluded.amazon, excluded.new, excluded.bsr, excluded.sub_rank)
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

  -- 0. The Amazon deal running now, one per fetched competitor: an open amazon_deal row of the same deal type goes
  --    on (its lowest price kept); any other open one ends at this fetch, or at the end Keepa announced if earlier;
  --    a new one starts at Keepa's startTime, else at this fetch. Seen again with the same start, it opens again.
  if p_amazon_deals is not null and jsonb_array_length(p_amazon_deals) > 0 then
    with x as (
      select y.asin, y.at, case when jsonb_typeof(y.deal) = 'object' then y.deal end as deal
      from jsonb_to_recordset(p_amazon_deals) y(asin text, at timestamptz, deal jsonb)
    ), e as (
      select d.asin, d.start_utc, greatest(d.start_utc, least(x.at, coalesce(d.ends_utc, x.at))) as stop
      from keepa_deals d join x on x.asin = d.asin
      where d.type = 'amazon_deal' and d.end_utc is null
        and (x.deal is null or d.deal_type is distinct from x.deal->>'deal_type')
    )
    update keepa_deals d set end_utc = e.stop,
      hours = round((extract(epoch from e.stop - d.start_utc) / 3600)::numeric, 1), updated_at = now()
    from e
    where d.asin = e.asin and d.type = 'amazon_deal' and d.start_utc = e.start_utc;

    insert into keepa_deals as current
      (asin, type, metric, start_utc, end_utc, hours, ref_price, deal_price, drop_pct,
       deal_type, badge, access_type, percent_claimed, ends_utc)
    select n.asin, 'amazon_deal', 'amazon_deal', n.start_utc, null, null, n.ref, n.price,
      case when n.ref > 0 and n.price is not null then round((1 - n.price / n.ref) * 100, 1) end,
      n.deal_type, n.badge, n.access_type, n.percent_claimed, n.ends_utc
    from (
      select distinct on (x.asin) x.asin,
        coalesce(o.start_utc, (x.deal->>'start_utc')::timestamptz, date_trunc('minute', x.at)) as start_utc,
        (x.deal->>'ref_price')::numeric as ref, (x.deal->>'price')::numeric as price,
        x.deal->>'deal_type' as deal_type, x.deal->>'badge' as badge, x.deal->>'access_type' as access_type,
        (x.deal->>'percent_claimed')::smallint as percent_claimed, (x.deal->>'ends_utc')::timestamptz as ends_utc
      from (
        select y.asin, y.at, y.deal
        from jsonb_to_recordset(p_amazon_deals) y(asin text, at timestamptz, deal jsonb)
        where jsonb_typeof(y.deal) = 'object'
      ) x
      left join keepa_deals o on o.asin = x.asin and o.type = 'amazon_deal' and o.end_utc is null
        and o.deal_type = x.deal->>'deal_type'
      order by x.asin, x.at desc
    ) n
    on conflict (asin, type, start_utc) do update set
      end_utc = null, hours = null,
      ref_price = coalesce(current.ref_price, excluded.ref_price),
      deal_price = least(current.deal_price, excluded.deal_price),
      drop_pct = case when coalesce(current.ref_price, excluded.ref_price) > 0
                       and least(current.deal_price, excluded.deal_price) is not null
        then round((1 - least(current.deal_price, excluded.deal_price) / coalesce(current.ref_price, excluded.ref_price)) * 100, 1)
        end,
      deal_type = excluded.deal_type, badge = excluded.badge, access_type = excluded.access_type,
      percent_claimed = excluded.percent_claimed, ends_utc = excluded.ends_utc, updated_at = now();
  end if;

  if p_deal_scope is null or jsonb_array_length(p_deal_scope) = 0 then
    return;
  end if;

  -- 1. The window was recomputed: a row there that this fetch did not produce is left from an older calculation
  --    (another price series, merged or split drops). Drop it; a hidden one is only closed, to keep the flag.
  with s as (
    select x.asin, x."from"::timestamptz as w from jsonb_to_recordset(p_deal_scope) x(asin text, "from" text)
  ), k as (
    select d.asin, d.type, d.start_utc from jsonb_populate_recordset(null::keepa_deals, p_deals) d
  ), gone as (
    select d.asin, d.type, d.start_utc, d.hidden
    from keepa_deals d join s on s.asin = d.asin
    where d.start_utc >= s.w and d.type <> 'amazon_deal'
      and not exists (select 1 from k where k.asin = d.asin and k.type = d.type and k.start_utc = d.start_utc)
  ), del as (
    delete from keepa_deals d using gone g
    where d.asin = g.asin and d.type = g.type and d.start_utc = g.start_utc and not g.hidden
  )
  update keepa_deals d set end_utc = d.start_utc, hours = 0, updated_at = now()
  from gone g
  where d.asin = g.asin and d.type = g.type and d.start_utc = g.start_utc and g.hidden and d.end_utc is null;

  -- 2. Deals that began before the window and are still open: the latest of each type goes on as the carried deal
  --    of that type (a coupon only with the same label) and ends when it ends; any other had ended by the window
  --    start, which is the end recorded (the exact time is no longer in the fetched history).
  update keepa_deals d set
    end_utc = q.new_end, deal_price = q.new_low,
    hours = case when q.new_end is null then null else round((extract(epoch from q.new_end - d.start_utc) / 3600)::numeric, 1) end,
    drop_pct = case when d.ref_price > 0 and q.new_low is not null then round((1 - q.new_low / d.ref_price) * 100, 1) else d.drop_pct end,
    updated_at = now()
  from (
    select o.asin, o.type, o.start_utc,
      case when c.type is not null then c.end_utc else o.w end as new_end,
      case when c.low is not null then least(coalesce(o.deal_price, c.low), c.low) else o.deal_price end as new_low
    from (
      select d.asin, d.type, d.start_utc, d.deal_price, d.coupon, s.w,
             row_number() over (partition by d.asin, d.type order by d.start_utc desc) as rn
      from keepa_deals d
      join (select x.asin, x."from"::timestamptz as w from jsonb_to_recordset(p_deal_scope) x(asin text, "from" text)) s on s.asin = d.asin
      where d.end_utc is null and d.start_utc < s.w and d.type <> 'amazon_deal'
    ) o
    left join (
      select x.asin, y.type, y.end_utc, y.low, y.coupon
      from jsonb_to_recordset(p_deal_scope) x(asin text, carry jsonb),
           jsonb_to_recordset(coalesce(x.carry, '[]'::jsonb)) y(type text, end_utc timestamptz, low numeric, coupon text)
    ) c on c.asin = o.asin and c.type = o.type and o.rn = 1 and (o.type <> 'coupon' or c.coupon is not distinct from o.coupon)
  ) q
  where d.asin = q.asin and d.type = q.type and d.start_utc = q.start_utc;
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
  public.market_keepa_apply(uuid,jsonb,jsonb,jsonb,jsonb,jsonb), public.market_keepa_finish(uuid,text,int,int,text)
  from public, anon, authenticated;
grant execute on function public.market_keepa_config(), public.market_keepa_claim(uuid,bigint,text[],int),
  public.market_keepa_apply(uuid,jsonb,jsonb,jsonb,jsonb,jsonb), public.market_keepa_finish(uuid,text,int,int,text)
  to service_role;

notify pgrst, 'reload schema';
commit;
