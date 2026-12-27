-- Tests of supabase_deal_actual.sql: which days and sums the page gets, who may read them. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/deal-actual.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people, SKUs and numbers.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
-- the answer of deal_sales for somebody, or the error code
create function pg_temp.ask(p_who text, p_deals jsonb) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case p_who when 'anon' then 'anon' else 'authenticated' end, true);
  v := deal_sales(p_deals);
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then return to_jsonb(sqlstate);
end $$;
create function pg_temp.deal(p_sku text, p_from date, p_to date) returns jsonb language sql as $$ select jsonb_build_object('sku', p_sku, 'start_date', p_from, 'end_date', p_to) $$;

insert into team_members (username, display_name, pic_name, role) values ('za.lead', 'Za Lead', null, 'leader'), ('za.one', 'Za One', 'Za One', 'pic'), ('za.view', 'Za View', null, 'viewer');
insert into skus (sku, product_name, main_pl, pic, lifecycle, channel) values ('ZA01', 'One', 'Za Line', 'Za One', 'Normal', 'DI'), ('ZA02', 'Hidden', 'Za Line', 'Za One', 'Inactived', 'AVC spt'), ('ZA03', 'Three', 'Za Line', 'Za One', 'Normal', 'DI');

do $$
declare lead text := 'za.lead@yes4all.com'; who text; r jsonb; t date := deal_today(); d date; x jsonb; saved jsonb;
begin
  -- six days in a row on which nobody sold anything, after the locked months
  select g::date into d from generate_series('2026-09-01'::date, t - 40, interval '1 day') g where not exists (select 1 from sales_daily s where s.date between g::date and g::date + 5) order by 1 limit 1;
  perform pg_temp.ok(d is not null, 'the test database has six days without sales');
  -- E07-REQ-01, 02, 03: d sold, d+1 only another SKU, d+2 ads and promo only, d+3 daily, d+4 hourly
  insert into sales_daily (sku, date, units, gmv, promo, promo_deal, promo_coupon, promo_discount, source_file) values
    ('ZA01', d, 10, 250, 30, 10, 5, 15, 'auto: Daily_x.xlsx'), ('ZA03', d + 1, 4, 100, 0, 0, 0, 0, null), ('ZA01', d + 2, 0, 0, 7, 7, 0, 0, null),
    ('ZA01', d + 3, 3, 75, 2, 0, 2, 0, 'auto: Daily_x.xlsx · GV tạm từ hourly'), ('ZA01', d + 4, 5, 125, 20, 20, 0, 0, 'auto: Hourly_x.xlsx'), ('ZA02', d + 4, 6, 60, 1, 1, 0, 0, 'auto: Hourly_x.xlsx');
  insert into sales_daily (sku, date, units, gmv, promo) values ('ZA01', t - 1, 8, 200, 3), ('ZA01', t, 7, 175, 9), ('ZA01', t + 1, 7, 175, 9);
  update sales_daily set ads = 40, ordered_nmv = 220.5, glance_views = 90 where sku = 'ZA01' and date = d;
  r := pg_temp.ask(lead, jsonb_build_array(pg_temp.deal('ZA01', d, d + 5), pg_temp.deal('ZA01', d + 3, d + 4), pg_temp.deal('ZA02', d + 4, d + 4)));
  perform pg_temp.ok(r ->> 'through' = (t - 1)::text, 'through yesterday, not today or tomorrow: ' || r::text);
  perform pg_temp.ok(r -> 'days' = jsonb_build_object(d, false, d + 1, false, d + 3, false, d + 4, true), 'days with sales; the hourly one is marked: ' || (r -> 'days')::text);
  perform pg_temp.ok(r -> 'sales' = jsonb_build_array(jsonb_build_array('ZA01', d, 10, 250, 30, 10, 5, 15, 40, 220.5, 90), jsonb_build_array('ZA01', d + 2, 0, 0, 7, 7, 0, 0, 0, 0, 0), jsonb_build_array('ZA01', d + 3, 3, 75, 2, 0, 2, 0, 0, 0, 0),
    jsonb_build_array('ZA01', d + 4, 5, 125, 20, 20, 0, 0, 0, 0, 0), jsonb_build_array('ZA02', d + 4, 6, 60, 1, 1, 0, 0, 0, 0, 0)), 'each day of a SKU once, a hidden SPT SKU too: ' || (r -> 'sales')::text);
  r := pg_temp.ask(lead, jsonb_build_array(pg_temp.deal('ZA01', t - 1, t + 5), pg_temp.deal('ZA03', t, t + 5)));
  perform pg_temp.ok(r -> 'sales' = jsonb_build_array(jsonb_build_array('ZA01', t - 1, 8, 200, 3, 0, 0, 0, 0, 0, 0)), 'today is left out: ' || r::text);
  r := pg_temp.ask(lead, '[]'); perform pg_temp.ok(r -> 'sales' = '[]' and r -> 'oos' = '[]' and r -> 'days' = '{}' and r ->> 'through' = (t - 1)::text, 'no deals');
  -- the days with nothing to sell, at Amazon or at Y4A, each once; a day the stock table does not know is not one
  insert into inventory_daily (sku, capture_date, salable_amz, salable_y4a) values ('ZA01', d, 0, 0), ('ZA01', d + 1, 0, 5), ('ZA01', d + 2, 3, null), ('ZA01', d + 3, null, 0), ('ZA03', d, 0, 0), ('ZA01', d + 5, 0, 0);
  r := pg_temp.ask(lead, jsonb_build_array(pg_temp.deal('ZA01', d, d + 4), pg_temp.deal('ZA01', d + 3, d + 4)));
  perform pg_temp.ok(r -> 'oos' = jsonb_build_array(jsonb_build_array('ZA01', d), jsonb_build_array('ZA01', d + 3)), 'days without stock: ' || (r -> 'oos')::text);
  -- E07-REQ-20, 22: the cost of each SKU once, no key without a cost row or a SKU
  insert into cm3_cost_stack (sku, lane, fob, duty, weight_lb, cbm, asp_canon, rev_di) values ('ZA01', 'DI', 7, 0.2, 10, 0.03, 30, 14), ('ZA99', 'DI', 7, 0.2, 10, 0.03, 30, 14);
  r := pg_temp.ask(lead, jsonb_build_array(pg_temp.deal('ZA01', d, d), pg_temp.deal('ZA01', d + 3, d + 4), pg_temp.deal('ZA03', d, d), pg_temp.deal('ZA99', d, d)));
  perform pg_temp.ok((select jsonb_agg(k) from jsonb_object_keys(r -> 'costs') k) = '["ZA01"]' and (r #>> '{costs,ZA01,fob}')::numeric = 7 and r #> '{costs,ZA01,rev_ds}' = 'null', 'costs: ' || (r -> 'costs')::text);
  -- E07-REQ-14: a day loaded again; the deal keeps its plan
  insert into deal_plan (sku, type, start_date, end_date, price, funding, units, created_by, updated_by) values ('ZA01', 'Coupon', d, d + 5, 25, 1, 100, 'za', 'za');
  select to_jsonb(p) into saved from deal_plan p where sku = 'ZA01';
  update sales_daily set units = 12, gmv = 300 where sku = 'ZA01' and date = d;
  r := pg_temp.ask(lead, jsonb_build_array(pg_temp.deal('ZA01', d, d))); perform pg_temp.ok(r #>> '{sales,0,2}' = '12' and r #>> '{sales,0,3}' = '300', 'the new sales: ' || r::text);
  perform pg_temp.ok((select to_jsonb(p) = saved from deal_plan p where sku = 'ZA01'), 'the plan as it was');
  -- E07-REQ-15. A guest reads in a read only transaction (supabase_guest.sql), which this is not: the last check is what gives them one through the API
  x := jsonb_build_array(pg_temp.deal('ZA01', d, d));
  foreach who in array array[lead, 'za.one@yes4all.com', 'za.view@yes4all.com'] loop perform pg_temp.ok(pg_temp.ask(who, x) = r, who || ' reads'); end loop;
  perform pg_temp.ok(pg_temp.ask('anon', x) = '"42501"', 'not signed in: refused');
  perform pg_temp.ok(pg_temp.ask('nobody@example.com', x) = '{"through":null,"days":{},"sales":[],"oos":[],"costs":{}}', 'a stranger gets nothing');
  perform pg_temp.ok((select provolatile = 's' and not prosecdef from pg_proc where proname = 'deal_sales'), 'stable: it cannot write, and runs with the rights of the caller');
end $$;
rollback;
select 'all checks passed' result;
