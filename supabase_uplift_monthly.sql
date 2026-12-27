-- ============================================================================
-- The formula behind the expected units of every deal (Kế hoạch deal, VM deal, the lock of a month), learned again every month from the deals of the past. Safe to re-run.
--   uplift_models              one row per monthly run; the newest one is the formula every new or edited deal is worked out with (DealCalc.formula in deal-calc.js). Read by
--                              everybody who can sign in, written by the service role only. Nothing here touches a deal: each keeps the two factors and the units it was saved with
--   uplift_history()           what it learns from: per SKU one number a day of units, GMV, promo and Buy Box. Reads only, service role only
--   uplift_monthly_secret(), uplift_monthly_enqueue()   how pg_cron calls the Edge Function uplift-monthly
-- Order: after supabase_auth.sql, supabase_guest.sql and supabase_deal_plan.sql: this file, deploy uplift-monthly (Verify JWT OFF), run it once by hand:
--   select public.uplift_monthly_enqueue();
-- check ingest_runs (source 'uplift: monthly') and that uplift_models has a row, and only then push the page: without a row it works out no units and saves no new deal.
-- A run that comes out clearly worse than the one before writes nothing and is an error in ingest_runs. To use it all the same: uplift_monthly_enqueue('{"force": true}').
-- To go back to the formula before: delete from uplift_models where id = <the newest>;
-- On the test database nothing is scheduled and the enqueue refuses: its address is the one of production.
-- Tests: tests/uplift-monthly.test.sql (test database only).
-- ============================================================================
begin;

-- model: {start, coef, pl, sku, n, range} as supabase/functions/_shared/uplift_engine.mjs learned it. scores: how right it was month by month, each forecast from the deals before it
create table if not exists uplift_models (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default clock_timestamp(),
  sales_from date not null,                      -- the days it learned from
  sales_to   date not null check (sales_to > sales_from),
  deals      int not null check (deals > 0),
  skus       int not null check (skus > 0),
  model      jsonb not null check (jsonb_typeof(model) = 'object' and model ? 'start' and jsonb_typeof(model -> 'coef') = 'object'),
  scores     jsonb not null check (jsonb_typeof(scores) = 'object')
);
alter table uplift_models enable row level security;
drop policy if exists "member read uplift_models" on uplift_models;
create policy "member read uplift_models" on uplift_models for select to authenticated using ((select public.is_member()));
revoke all on uplift_models from anon, authenticated;
grant select on uplift_models to authenticated;
grant all on uplift_models to service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'ai_reader') then
    grant select on uplift_models to ai_reader;
    drop policy if exists "ai_reader read uplift_models" on uplift_models;
    create policy "ai_reader read uplift_models" on uplift_models for select to ai_reader using (true);
  end if;
end $$;

-- {from, to, days, skus: [{sku, pl, units: […], gmv, promo, deal, coupon, discount, price}]} from p_from to the last day that is over (US Pacific) and has sales; price 0 = not known
create or replace function public.uplift_history(p_from date) returns jsonb
language sql stable security definer set search_path = public set statement_timeout = '60s' as $$
  with bounds as (select max(date) as last from sales_daily where date < (now() at time zone 'America/Los_Angeles')::date and units > 0),
  sold as (select sku, date, sum(units) units, sum(gmv) gmv, sum(promo) promo, sum(promo_deal) deal, sum(promo_coupon) coupon, sum(promo_discount) discount
    from sales_daily, bounds where date between p_from and last group by 1, 2),
  list as (select s.sku, max(k.asin) asin, max(btrim(k.main_pl)) pl from (select distinct sku from sold) s left join skus k on k.sku = s.sku group by 1),
  days as (select d::date as date from bounds, generate_series(p_from::timestamp, last::timestamp, interval '1 day') d),
  price as (select asin, day, max(buybox) price from keepa_daily, bounds where asin in (select asin from list) and day between p_from and last group by 1, 2),
  -- to the cent, 0 for a day without a row
  rows as (select l.sku, coalesce(l.pl, '') pl, jsonb_agg(coalesce(round(s.units, 2), 0) order by d.date) units, jsonb_agg(coalesce(round(s.gmv, 2), 0) order by d.date) gmv, jsonb_agg(coalesce(round(s.promo, 2), 0) order by d.date) promo,
      jsonb_agg(coalesce(round(s.deal, 2), 0) order by d.date) deal, jsonb_agg(coalesce(round(s.coupon, 2), 0) order by d.date) coupon, jsonb_agg(coalesce(round(s.discount, 2), 0) order by d.date) discount,
      jsonb_agg(coalesce(round(p.price::numeric, 2), 0) order by d.date) price
    from list l cross join days d left join sold s on s.sku = l.sku and s.date = d.date left join price p on p.asin = l.asin and p.day = d.date group by 1, 2)
  select jsonb_build_object('from', p_from, 'to', (select last from bounds), 'days', (select count(*) from days), 'skus', coalesce((select jsonb_agg(to_jsonb(r) order by r.sku) from rows r), '[]'::jsonb))
$$;
revoke all on function public.uplift_history(date) from public, anon, authenticated;
grant execute on function public.uplift_history(date) to service_role;

-- the secret the cron call sends (x-pull-secret); the function checks it through uplift_monthly_secret()
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'uplift_monthly_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'uplift_monthly_secret');
  end if;
end $$;
create or replace function public.uplift_monthly_secret() returns text
language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'uplift_monthly_secret'
$$;
revoke all on function public.uplift_monthly_secret() from public, anon, authenticated;
grant execute on function public.uplift_monthly_secret() to service_role;

-- p_body: what the function is sent, '{"dry": true}' or '{"force": true}' when somebody runs it by hand
create or replace function public.uplift_monthly_enqueue(p_body jsonb default '{}'::jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  if to_regclass('public.test_database') is not null then raise exception 'Test database: the address below is the one of production, nothing was sent.'; end if;
  execute $q$ select net.http_post(
    url := 'https://zlksfonvnxqxdumwlysf.supabase.co/functions/v1/uplift-monthly',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-pull-secret', public.uplift_monthly_secret()),
    body := $1, timeout_milliseconds := 120000) $q$ into v using p_body;
  return v;
end $$;
revoke all on function public.uplift_monthly_enqueue(jsonb) from public, anon, authenticated;
grant execute on function public.uplift_monthly_enqueue(jsonb) to service_role;

-- the 3rd of every month, 22:47 UTC = 05:47 in Vietnam on the 4th: the last days of the month before are loaded by then
do $$ begin
  if to_regclass('public.test_database') is not null then return; end if;
  perform cron.unschedule('uplift-monthly') where exists (select 1 from cron.job where jobname = 'uplift-monthly');
  perform cron.schedule('uplift-monthly', '47 22 3 * *', $job$ select public.uplift_monthly_enqueue(); $job$);
end $$;
notify pgrst, 'reload schema';
commit;

-- check: true, false, false, false expected (nobody writes the formula or reads the history or the secret from the browser)
select has_table_privilege('authenticated', 'uplift_models', 'select') can_read, has_table_privilege('authenticated', 'uplift_models', 'insert, update, delete') can_write,
  has_function_privilege('authenticated', 'uplift_history(date)', 'execute') can_read_history, has_function_privilege('authenticated', 'uplift_monthly_secret()', 'execute') can_read_secret;
