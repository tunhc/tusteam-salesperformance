-- Run after deploying pull-keepa and checking a manual run.
begin;

create or replace function public.market_keepa_enqueue_hour(p_hour bigint default null, p_step integer default 0)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  ts text := floor(extract(epoch from clock_timestamp()))::bigint::text;
  current_hour bigint := ts::bigint / 3600;
  run_hour bigint := coalesce(p_hour, current_hour);
  secret text;
begin
  if run_hour <> current_hour or p_step is null or p_step not between 0 and 11 then
    raise exception 'Invalid Keepa hourly batch' using errcode = '22023';
  end if;
  select decrypted_secret into strict secret from vault.decrypted_secrets where name = 'market_keepa_hook_secret';
  return net.http_post(
    url := 'https://zlksfonvnxqxdumwlysf.supabase.co/functions/v1/pull-keepa',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-market-keepa-ts', ts,
      'x-market-keepa-mode', 'hourly', 'x-market-keepa-hour', run_hour::text, 'x-market-keepa-step', p_step::text,
      'x-market-keepa-signature', encode(extensions.hmac(convert_to('market-keepa:' || ts || ':hourly:' || run_hour || ':' || p_step, 'UTF8'), decode(secret, 'hex'), 'sha256'), 'hex')),
    body := '{}'::jsonb, timeout_milliseconds := 180000
  );
end
$$;

revoke all on function public.market_keepa_enqueue_hour(bigint,integer) from public, anon, authenticated;
grant execute on function public.market_keepa_enqueue_hour(bigint,integer) to service_role;

select cron.schedule('market-keepa-pull', '5 * * * *', $job$
  select public.market_keepa_enqueue_hour();
$job$);

commit;
