-- Tests of supabase_uplift_monthly.sql: who reads the formula, who writes it, what a run learns from. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/uplift-monthly.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
create function pg_temp.is(p_got text, p_like text, p_name text) returns void language plpgsql as $$
begin if p_got not like p_like then raise exception 'FAILED: % (got: %)', p_name, p_got; end if; end $$;
create function pg_temp.try(p_who text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case p_who when 'anon' then 'anon' else 'authenticated' end, true);
  if p_sql ~ '^select' then execute p_sql into v; else execute p_sql; end if;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return 'ok ' || coalesce(v, '');
exception when others then return sqlstate || ' ' || sqlerrm;
end $$;

insert into team_members (username, display_name, pic_name, role) values ('zu.lead', 'Zu Lead', null, 'leader'), ('zu.mgr', 'Zu Mgr', null, 'manager'), ('zu.pic', 'Zu Pic', 'Zu Pic', 'pic'), ('zu.view', 'Zu View', 'Zu Pic', 'viewer');
insert into guest_accounts (email) values ('zu.guest@example.com');

do $$
declare who text; deals jsonb; m1 bigint; m2 bigint; v_day date; h jsonb; one jsonb;
begin
  select jsonb_agg(to_jsonb(d) order by id) into deals from deal_plan d;

  -- the newest row is the one the page takes; everybody signed in reads it, nobody writes it from the browser
  -- (a guest only in the read-only transaction the API opens for a GET, which cannot be set here)
  insert into uplift_models (sales_from, sales_to, deals, skus, model, scores) values ('2026-01-01', '2026-11-30', 80, 20, '{"v": 1, "start": 0.1, "coef": {}, "pl": {}, "sku": {}}', '{}') returning id into m1;
  insert into uplift_models (sales_from, sales_to, deals, skus, model, scores) values ('2026-01-01', '2026-12-31', 90, 21, '{"v": 1, "start": 0.2, "coef": {}, "pl": {}, "sku": {}}', '{}') returning id into m2;
  perform pg_temp.is(pg_temp.try('zu.pic@yes4all.com', 'select id from uplift_models order by id desc limit 1'), 'ok ' || m2, 'the newest one');
  foreach who in array array['zu.lead@yes4all.com', 'zu.mgr@yes4all.com', 'zu.pic@yes4all.com', 'zu.view@yes4all.com'] loop
    perform pg_temp.is(pg_temp.try(who, format('select deals from uplift_models where id = %s', m1)), 'ok 80', 'reads the formula: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'update uplift_models set deals = 1'), '42501%', 'no write: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'delete from uplift_models'), '42501%', 'no delete: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'insert into uplift_models (sales_from, sales_to, deals, skus, model, scores) values (''2026-01-01'', ''2026-11-30'', 1, 1, ''{"start": 1, "coef": {}}'', ''{}'')'), '42501%', 'no insert: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'select uplift_history(''2026-01-01'')'), '42501%', 'no history: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'select uplift_monthly_secret()'), '42501%', 'no secret: ' || who);
    perform pg_temp.is(pg_temp.try(who, 'select uplift_monthly_enqueue()'), '42501%', 'cannot start a run: ' || who);
  end loop;
  perform pg_temp.is(pg_temp.try('nobody@example.com', 'select count(*) from uplift_models'), 'ok 0', 'no member: no formula');
  perform pg_temp.is(pg_temp.try('anon', 'select id from uplift_models limit 1'), '42501%', 'not signed in: no formula');

  -- what a run learns from: one number a day per SKU, 0 for a day without a row, never the day that is still running
  v_day := (now() at time zone 'America/Los_Angeles')::date;
  insert into skus (sku, asin, main_pl) values ('ZU01', 'ZUASIN0001', ' Zu Line ');
  insert into sales_daily (sku, date, units, gmv, promo, promo_deal) values ('ZU01', v_day - 3, 5, 100, 12.345, 12.345), ('ZU01', v_day - 1, 7, 140, 0, 0), ('ZU01', v_day, 99, 99, 99, 99);
  insert into keepa_daily (asin, day, buybox) values ('ZUASIN0001', v_day - 3, 19.99), ('ZUASIN0001', v_day - 2, 20.5);
  h := uplift_history(v_day - 3); select e into one from jsonb_array_elements(h -> 'skus') e where e ->> 'sku' = 'ZU01';
  perform pg_temp.ok(h ->> 'from' = (v_day - 3)::text and h ->> 'to' = (v_day - 1)::text and h ->> 'days' = '3', 'the days');
  perform pg_temp.ok(one = '{"sku": "ZU01", "pl": "Zu Line", "units": [5, 0, 7], "gmv": [100, 0, 140], "promo": [12.35, 0, 0], "deal": [12.35, 0, 0], "coupon": [0, 0, 0], "discount": [0, 0, 0], "price": [19.99, 20.5, 0]}'::jsonb, 'the numbers of a SKU: ' || one::text);
  begin perform uplift_monthly_enqueue(); raise exception 'FAILED: the test database calls production'; exception when others then perform pg_temp.is(sqlerrm, 'Test database:%', 'no call to production from here'); end;

  -- E08-REQ-14: no deal was touched
  perform pg_temp.ok(deals is not distinct from (select jsonb_agg(to_jsonb(d) order by id) from deal_plan d), 'every deal as it was');
end $$;
rollback;
select 'all passed' result;
