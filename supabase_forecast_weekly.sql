-- Weekly rolling forecast per SKU (Inventory Tracking tab). Safe to run again.
--
-- The Edge Function forecast-weekly (supabase/functions/forecast-weekly, engine in
-- supabase/functions/_shared/forecast_engine.mjs) runs once a week from pg_cron: it reads 78 complete weeks of
-- sales_daily per SKU, picks each SKU's model by backtest (score = WAPE + |Bias| + 0.1 × MAPE) and stores one row
-- per SKU per run week here. The tab reads the latest run instead of re-fitting the models on every page load, so the
-- forecast and the chosen model stay fixed for the week. Past runs are kept: forecast vs actual can be checked later.
--
-- Order: run this file, deploy forecast-weekly (Verify JWT OFF), then run it once by hand:
--   select public.forecast_weekly_enqueue();
-- and check ingest_runs (source 'forecast: weekly').
begin;

create table if not exists public.forecast_weekly (
  run_week   date not null,          -- Sunday of the first forecast week (fc[0])
  sku        text not null,
  sales_to   date,                   -- last day of the complete weeks used (a Saturday)
  model      text not null,
  wape       numeric, mape numeric, bias numeric, score numeric,
  fc         numeric[] not null,     -- units per week from run_week on (20 weeks)
  scores     jsonb,                  -- every candidate model: {wape, mape, bias, score}
  n_cens     int, n_spike int,       -- weeks cleaned as stocked-out / promo spike
  created_at timestamptz not null default now(),
  primary key (run_week, sku)
);
create index if not exists forecast_weekly_sku on public.forecast_weekly (sku, run_week desc);

alter table public.forecast_weekly enable row level security;
drop policy if exists "member read forecast_weekly" on public.forecast_weekly;
create policy "member read forecast_weekly" on public.forecast_weekly for select to authenticated using ((select public.is_member()));
revoke all on public.forecast_weekly from anon;
grant select on public.forecast_weekly to authenticated;

-- secret the cron call sends (x-pull-secret); the function checks it through forecast_weekly_secret()
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'forecast_weekly_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'forecast_weekly_secret');
  end if;
end $$;

create or replace function public.forecast_weekly_secret() returns text
language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'forecast_weekly_secret'
$$;
revoke all on function public.forecast_weekly_secret() from public, anon, authenticated;
grant execute on function public.forecast_weekly_secret() to service_role;

create or replace function public.forecast_weekly_enqueue() returns bigint
language sql security definer set search_path = public as $$
  select net.http_post(
    url := 'https://zlksfonvnxqxdumwlysf.supabase.co/functions/v1/forecast-weekly',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-pull-secret', public.forecast_weekly_secret()),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$$;
revoke all on function public.forecast_weekly_enqueue() from public, anon, authenticated;
grant execute on function public.forecast_weekly_enqueue() to service_role;

-- Sunday 22:23 UTC = Sunday 14:23 US Pacific (Saturday's sales are in) = Monday 05:23 in Vietnam
select cron.unschedule('forecast-weekly') where exists (select 1 from cron.job where jobname = 'forecast-weekly');
select cron.schedule('forecast-weekly', '23 22 * * 0', $job$ select public.forecast_weekly_enqueue(); $job$);

notify pgrst, 'reload schema';
commit;
