-- Run after deploying pull-keepa and checking a manual run.
begin;

create or replace function public.market_keepa_enqueue(p_project_url text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  ts text := floor(extract(epoch from clock_timestamp()))::bigint::text;
  secret text;
begin
  if p_project_url !~ '^https://[a-z0-9]{20}\.supabase\.co$' then
    raise exception 'Invalid Supabase project URL';
  end if;
  select decrypted_secret into strict secret from vault.decrypted_secrets where name = 'market_keepa_hook_secret';
  return net.http_post(
    url := p_project_url || '/functions/v1/pull-keepa',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-market-keepa-ts', ts,
      'x-market-keepa-signature', encode(extensions.hmac(convert_to('market-keepa:' || ts || ':cron:', 'UTF8'), decode(secret, 'hex'), 'sha256'), 'hex')),
    body := '{}'::jsonb, timeout_milliseconds := 180000
  );
end
$$;

revoke all on function public.market_keepa_enqueue(text) from public, anon, authenticated, service_role;

select cron.schedule('market-keepa-pull', '3-59/5 * * * *', $job$
  select public.market_keepa_enqueue('https://zlksfonvnxqxdumwlysf.supabase.co');
$job$);

commit;
