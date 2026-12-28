-- Tests of supabase_deal_plan.sql: who may change the plan and the events, what is refused, what is kept. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/deal-plan.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people, SKUs and numbers.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
create function pg_temp.is(p_got text, p_like text, p_name text) returns void language plpgsql as $$
begin if p_got not like p_like then raise exception 'FAILED: % (got: %)', p_name, p_got; end if; end $$;
-- runs a statement as somebody: its answer, or the error code and message
create function pg_temp.try(p_who text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case p_who when 'anon' then 'anon' else 'authenticated' end, true);
  if p_sql ~ '^select' then execute p_sql into v; else execute p_sql; end if;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return 'ok ' || coalesce(v, '');
exception when others then return sqlstate || ' ' || sqlerrm;   -- the role is back too: set inside the block
end $$;
-- day n from the US day in progress
create function pg_temp.d(n int) returns text language sql as $$ select ((now() at time zone 'America/Los_Angeles')::date + n)::text $$;
-- a deal and its numbers: the defaults, with what is given on top. The numbers are not worked out, only plausible
create function pg_temp.deal(p jsonb) returns jsonb language sql as $$
  select jsonb_build_object('sku', 'ZP01', 'type', 'Best Deal', 'start_date', pg_temp.d(10), 'end_date', pg_temp.d(20), 'price', 25, 'funding', 1.5) || p $$;
create function pg_temp.nums(p jsonb) returns jsonb language sql as $$
  select jsonb_build_object('units_per_day', 10, 'units_from', pg_temp.d(-15), 'units_to', pg_temp.d(-1), 'price_now', 30, 'price_source', 'Buy Box (Keepa)', 'ads_rate', .07, 'lane', 'DI', 'normal_price', 30,
    'cm3_normal', 3.04, 'cm3_deal', .29, 'max_funding', 1.76, 'uplift_discount', 1.1, 'uplift_type', 1.25, 'units', 151, 'missing', '[]'::jsonb) || p $$;
create function pg_temp.save(p_who text, p_id bigint, p_version int, p_deal jsonb, p_nums jsonb) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_deal(%L, %L, %L, %L) ->> ''id''', p_id, p_version, pg_temp.deal(p_deal), pg_temp.nums(p_nums))) $$;
create function pg_temp.event(p_who text, p_id bigint, p_version int, p_event jsonb) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_deal_event(%L, %L, %L) ->> ''id''', p_id, p_version, jsonb_build_object('name', 'Zp Event', 'start_date', '2037-01-05', 'end_date', '2037-01-15') || p_event)) $$;
create function pg_temp.id(p text) returns bigint language sql as $$ select case when p ~ '^ok \d+$' then substr(p, 4)::bigint end $$;

insert into team_members (username, display_name, pic_name, role) values ('zp.lead', 'Zp Lead', null, 'leader'), ('zp.mgr', 'Zp Mgr', null, 'manager'), ('zp.one', 'Zp One', 'Zp One', 'pic'), ('zp.two', 'Zp Two', 'Zp Two', 'pic'),
  ('zp.view', 'Zp View', 'Zp One', 'viewer');
insert into team_members (username, display_name, pic_name, role, active) values ('zp.gone', 'Zp Gone', 'Zp One', 'pic', false);
insert into guest_accounts (email) values ('zp.guest@example.com');
insert into skus (sku, product_name, main_pl, pic, lifecycle) values ('ZP01', 'One', 'Zp Line A', 'Zp One', 'Normal'), ('ZP02', 'Two', 'Zp Line B', 'Zp Two', 'Normal'), ('ZP03', 'Three', 'Zp Line A', 'Zp One', 'Normal');

do $$
declare lead text := 'zp.lead@yes4all.com'; mgr text := 'zp.mgr@yes4all.com'; one text := 'zp.one@yes4all.com'; two text := 'zp.two@yes4all.com'; who text; r text; x record; a bigint; b bigint; e bigint; n int; d deal_plan; before jsonb;
begin
  -- E03-REQ-01, 04, 25: what a new deal looks like
  r := pg_temp.save(one, null, null, '{}', '{}'); a := pg_temp.id(r); perform pg_temp.ok(a is not null, 'a PIC saves a deal of their own SKU: ' || r);
  select * into d from deal_plan where id = a;
  perform pg_temp.ok((d.status, d.days, d.units, d.gmv, d.cost, d.version, d.created_by, d.created_by_name) = ('New', 11, 151, 3775, 226.5, 1, one, 'Zp One'), 'New, 11 days, GMV = units x price, cost = units x funding, who saved it');
  -- E03-REQ-02, 20: types and wrong input, the field named
  for x in select * from (values ('{"type":"VM Deal"}'::jsonb, 'Loại deal: %'), ('{"type":null}', 'Loại deal: %'), ('{"sku":"ZPXX"}', 'SKU: ZPXX không có trên dashboard%'), ('{"sku":" "}', 'SKU: chưa có%'), ('{"price":0}', 'Giá deal: %'), ('{"price":-1}', 'Giá deal: %'),
    ('{"price":"NaN"}', 'Giá deal: %'), ('{"price":null}', 'Giá deal: %'), ('{"funding":-1}', 'Funding: %'), ('{"funding":25.01}', 'Funding: không được cao hơn giá deal%'), ('{"funding":""}', 'Funding: %'), ('{"end_date":"2020-01-01"}', 'Ngày kết thúc: trước ngày bắt đầu%'),
    ('{"start_date":"2037-02-30"}', 'Ngày bắt đầu: %'), ('{"end_date":"infinity"}', 'Ngày kết thúc: không phải%'), ('{"status":"Done"}', 'Trạng thái: %'), ('{"promo_link":"javascript:alert(1)"}', 'Link promo: %'), ('{"event_id":"x"}', 'Event: %'), ('{"event_id":0}', 'Event: %')) t(p, why) loop
    perform pg_temp.is(pg_temp.save(lead, null, null, x.p, '{}'), '22023 ' || x.why, 'refused: ' || x.p::text);
  end loop;
  foreach who in array array['Best Deal', 'Lightning Deal', 'Price Discount', 'Coupon', 'VPC', 'PED'] loop
    perform pg_temp.is(pg_temp.save(lead, null, null, jsonb_build_object('type', who, 'sku', 'ZP03'), '{}'), 'ok %', who);
  end loop;
  -- E03-REQ-05: a negative CM3 needs a reason, a blank one needs to say what is missing
  perform pg_temp.is(pg_temp.save(one, null, null, '{}', '{"cm3_deal":-1.39}'), '22023 Lý do: %', 'negative without a reason');
  perform pg_temp.is(pg_temp.save(one, null, null, '{"reason":" \n "}', '{"cm3_deal":-1.39}'), '22023 Lý do: %', 'a blank reason is none');
  perform pg_temp.is(pg_temp.save(lead, null, null, '{}', '{"cm3_deal":-0.0001}'), '22023 Lý do: %', 'just below 0, the leader too');
  perform pg_temp.is(pg_temp.save(one, null, null, '{"reason":"clear stock"}', '{"cm3_deal":-1.39}'), 'ok %', 'with a reason');
  perform pg_temp.is(pg_temp.save(one, null, null, '{}', '{"cm3_deal":null}'), '22023 CM3: %', 'blank CM3, nothing missing');
  perform pg_temp.is(pg_temp.save(one, null, null, '{}', '{"cm3_deal":null,"missing":["thiếu cost: "]}'), '22023 CM3: %', 'nor without a name');
  perform pg_temp.is(pg_temp.save(one, null, null, '{}', '{"cm3_deal":null,"missing":["thiếu giá đang bán"]}'), '22023 CM3: %', 'nor with the other one');
  perform pg_temp.is(pg_temp.save(one, null, null, '{}', '{"units":null}'), '22023 Unit: %', 'blank units, nothing missing');
  perform pg_temp.is(pg_temp.save(one, null, null, '{}', '{"cm3_deal":"NaN"}'), '22023 Số dự kiến: không phải số%', 'NaN');
  perform pg_temp.is(pg_temp.try(one, format('select save_deal(null, null, %L, null)', pg_temp.deal('{}'))), '22023 Số dự kiến: chưa đủ%', 'no numbers at all');
  -- E03-REQ-06: saved with what is missing
  r := pg_temp.save(one, null, null, '{}', '{"lane":null,"normal_price":null,"cm3_normal":null,"cm3_deal":null,"max_funding":null,"missing":["thiếu cost: FOB"]}'); b := pg_temp.id(r); perform pg_temp.ok(b is not null, 'missing cost: ' || r);
  r := pg_temp.save(one, null, null, '{}', '{"price_now":null,"price_source":null,"uplift_discount":null,"units":null,"missing":["thiếu giá đang bán"]}'); perform pg_temp.is(r, 'ok %', 'missing price');
  perform pg_temp.ok((select units is null and gmv is null and cost is null and cm3_deal = .29 from deal_plan where id = pg_temp.id(r)), 'no units: no GMV and no cost, CM3 kept');

  -- E03-REQ-07: the blank numbers are filled in later, the others stay, and no reason is asked for
  foreach who in array array[two, 'zp.view@yes4all.com', 'zp.guest@example.com', 'anon'] loop
    perform pg_temp.is(pg_temp.try(who, format('select fill_deal_numbers(%s, 1, %L)', b, pg_temp.nums('{}'))), '42501%', who || ' does not fill');
  end loop;
  perform pg_temp.is(pg_temp.try(one, format('select fill_deal_numbers(%s, 1, %L)', b, pg_temp.nums('{"lane":null,"normal_price":null,"cm3_normal":null,"cm3_deal":null,"max_funding":null,"missing":["thiếu cost: RRP"]}'))), '22023 Deal này chưa có thêm số nào%', 'nothing new');
  perform pg_temp.is(pg_temp.try(one, format('select fill_deal_numbers(%s, 1, %L)', b, pg_temp.nums('{"cm3_deal":-2,"units":999,"units_per_day":99,"price_now":99,"ads_rate":0.5}'))), 'ok %', 'filled');
  perform pg_temp.ok((select (cm3_deal, units, units_per_day, price_now, ads_rate, version, cardinality(missing)) = (-2::numeric, 151, 10::numeric, 30::numeric, .07, 2, 0) and reason is null from deal_plan where id = b), 'only the blank ones');
  perform pg_temp.is(pg_temp.try(one, format('select fill_deal_numbers(%s, 2, %L)', b, pg_temp.nums('{"cm3_deal":5}'))), '22023%', 'not a second time');
  perform pg_temp.is(pg_temp.save(one, b, 2, '{"note":"x"}', '{}'), '22023 Lý do: %', 'the next save asks for the reason');
  perform pg_temp.is(pg_temp.save(one, b, 2, '{"reason":"season"}', '{}'), 'ok %', 'and takes it');

  -- E03-REQ-08: the numbers stay unless one of the six inputs changed
  perform pg_temp.is(pg_temp.save(one, a, 1, '{"note":"n","status":"Submitted","promo_link":"https://example.com/p?1","promo_code":"PC1"}', '{"cm3_deal":9,"units":1}'), 'ok %', 'note, status and promo');
  perform pg_temp.ok((select (cm3_deal, units, status, promo_link, promo_code, note) = (.29, 151, 'Submitted', 'https://example.com/p?1', 'PC1', 'n') from deal_plan where id = a), 'the numbers stayed');
  perform pg_temp.is(pg_temp.save(one, a, 2, '{"price":24}', '{"cm3_deal":0.1,"units":160,"units_per_day":11,"price_now":31}'), 'ok %', 'another price');
  perform pg_temp.ok((select (price, cm3_deal, units, units_per_day, price_now, gmv, version, status) = (24::numeric, .1, 160, 11::numeric, 31::numeric, 3840::numeric, 3, 'New') from deal_plan where id = a), 'the new numbers');
  -- the Ads % typed for the deal alone brings new numbers too, before the first day; a wrong one does not get in
  r := pg_temp.save(one, null, null, '{}', '{}'); b := pg_temp.id(r);
  perform pg_temp.is(pg_temp.save(one, b, 1, '{}', '{"ads_rate":0.045,"cm3_deal":1.02}'), 'ok %', 'another Ads %');
  perform pg_temp.ok((select (ads_rate, cm3_deal, version) = (.045, 1.02, 2) from deal_plan where id = b), 'stored with its CM3');
  perform pg_temp.is(pg_temp.save(one, b, 2, '{}', '{"ads_rate":0.2,"cm3_deal":-1}'), '22023 Lý do: %', 'a loss through Ads needs a reason');
  perform pg_temp.is(pg_temp.save(one, b, 2, '{"note":"n"}', '{"ads_rate":"x","cm3_deal":9}'), 'ok %', 'no number: the stored ones stay');
  perform pg_temp.ok((select (ads_rate, cm3_deal) = (.045, 1.02) from deal_plan where id = b), 'they stayed');
  r := pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(0)), '{}'); b := pg_temp.id(r);
  perform pg_temp.is(pg_temp.save(one, b, 1, jsonb_build_object('start_date', pg_temp.d(0)), '{"ads_rate":0.2,"cm3_deal":9}'), 'ok %', 'a deal that runs');
  perform pg_temp.ok((select (ads_rate, cm3_deal, version) = (.07, .29, 1) from deal_plan where id = b), 'keeps its Ads %');
  select count(*) into n from deal_plan_log where deal_id = a;
  perform pg_temp.is(pg_temp.save(one, a, 3, '{"price":24}', '{}'), 'ok %', 'saved as it is');
  perform pg_temp.ok((select count(*) = n from deal_plan_log where deal_id = a) and (select version = 3 from deal_plan where id = a), 'no change, no history');

  -- E03-REQ-09, 52: a deal that has started (today counts)
  r := pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(0)), '{"price_now":null,"price_source":null,"uplift_discount":null,"units":null,"missing":["thiếu giá đang bán"]}'); b := pg_temp.id(r);
  perform pg_temp.is(pg_temp.save(one, b, 1, jsonb_build_object('start_date', pg_temp.d(0), 'sku', 'ZP03'), '{}'), '22023 SKU: deal đã đến ngày bắt đầu%', 'no other SKU');
  perform pg_temp.is(pg_temp.save(one, b, 1, jsonb_build_object('start_date', pg_temp.d(0), 'end_date', pg_temp.d(3)), '{"units_per_day":50,"ads_rate":0.2,"price_now":28,"units":55,"cm3_deal":0.3}'), 'ok %', 'another end');
  perform pg_temp.ok((select (units_per_day, ads_rate, price_now, units, cm3_deal, days) = (10::numeric, .07, 28::numeric, 55, .3, 4) from deal_plan where id = b), 'the stored average and Ads stay, a price that was missing comes in');
  perform pg_temp.is(pg_temp.save(one, a, 3, '{"price":24,"sku":"ZP03"}', '{}'), 'ok %', 'before the first day the SKU can change');
  perform pg_temp.is(pg_temp.save(one, a, 4, '{"price":24}', '{}'), 'ok %', 'and back');

  -- E03-REQ-17: another PIC's SKU, both ways; leader and manager every SKU
  perform pg_temp.is(pg_temp.save(two, null, null, '{}', '{}'), '42501 SKU ZP01 không thuộc bạn%', 'new');
  perform pg_temp.is(pg_temp.save(two, a, 5, '{"price":20}', '{}'), '42501%', 'change');
  perform pg_temp.is(pg_temp.save(two, a, 5, '{"sku":"ZP02"}', '{}'), '42501%', 'take over');
  perform pg_temp.is(pg_temp.save(one, a, 5, '{"sku":"ZP02"}', '{}'), '42501%', 'give away');
  perform pg_temp.is(pg_temp.try(two, format('select remove_deal(%s, 5)', a)), '42501%', 'remove');
  perform pg_temp.is(pg_temp.save(lead, null, null, '{"sku":"ZP02"}', '{}'), 'ok %', 'leader'); perform pg_temp.is(pg_temp.save(mgr, a, 5, '{"price":23}', '{}'), 'ok %', 'manager');
  -- E03-REQ-16, 18, 19
  r := pg_temp.event(lead, null, null, '{"slots":[{"start":"2037-01-09","end":"2037-01-12"},{"start":"2037-01-05","end":"2037-01-08"}]}'); e := pg_temp.id(r); perform pg_temp.ok(e is not null, 'event: ' || r);
  perform pg_temp.ok((select slots ->> 0 like '%2037-01-05%' and updated_by_name = 'Zp Lead' from deal_events where id = e), 'the ranges in order of date');
  perform pg_temp.is(pg_temp.event(mgr, null, null, '{"name":"Zp Other"}'), 'ok %', 'a manager too, without ranges');
  select jsonb_agg(to_jsonb(p) order by id) into before from deal_plan p;
  foreach who in array array['zp.view@yes4all.com', 'zp.guest@example.com', 'zp.gone@yes4all.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.is(pg_temp.save(who, null, null, '{}', '{}'), '42501%', who || ' new'); perform pg_temp.is(pg_temp.save(who, a, 6, '{"price":20}', '{}'), '42501%', who || ' change');
    perform pg_temp.is(pg_temp.try(who, format('select remove_deal(%s, 6)', a)), '42501%', who || ' remove');
  end loop;
  foreach who in array array[one, 'zp.view@yes4all.com', 'zp.guest@example.com', 'anon'] loop
    perform pg_temp.is(pg_temp.event(who, null, null, '{"name":"Zp No"}'), '42501%', who || ' event'); perform pg_temp.is(pg_temp.event(who, e, 1, '{"name":"Zp No"}'), '42501%', who || ' event change');
    perform pg_temp.is(pg_temp.try(who, format('select delete_deal_event(%s, 1)', e)), '42501%', who || ' event delete');
  end loop;
  foreach who in array array[lead, one, 'anon'] loop
    foreach r in array array['insert into deal_plan (sku, type, start_date, end_date, price, funding, created_by, updated_by) values (''ZP01'', ''VPC'', ''2037-01-01'', ''2037-01-01'', 1, 0, ''x'', ''x'')', 'update deal_plan set price = 1', 'delete from deal_plan',
      'insert into deal_events (name, start_date, end_date, updated_by) values (''x'', ''2037-01-01'', ''2037-01-01'', ''x'')', 'update deal_events set name = ''x''', 'delete from deal_events', 'update deal_plan_log set new_value = null', 'delete from deal_plan_log'] loop
      perform pg_temp.is(pg_temp.try(who, r), '42501%', who || ' cannot: ' || r);
    end loop;
  end loop;
  perform pg_temp.ok((select jsonb_agg(to_jsonb(p) order by id) = before from deal_plan p), 'the plan is as it was');
  foreach who in array array[lead, one, two, 'zp.view@yes4all.com'] loop
    perform pg_temp.is(pg_temp.try(who, format('select count(sku) from deal_plan where id = %s', a)), 'ok 1', who || ' reads the plan');
    perform pg_temp.is(pg_temp.try(who, format('select count(action) > 3 from deal_plan_log where deal_id = %s', a)), 'ok t%', who || ' and the history');
    perform pg_temp.is(pg_temp.try(who, format('select name from deal_events where id = %s', e)), 'ok Zp Event', who || ' and the events');
    perform pg_temp.is(pg_temp.try(who, 'select created_by from deal_plan'), '42501%', 'not the emails');
  end loop;
  foreach r in array array['deal_plan', 'deal_events', 'deal_plan_log'] loop
    perform pg_temp.is(pg_temp.try('anon', 'select id from ' || r), '42501%', 'not signed in: ' || r); perform pg_temp.is(pg_temp.try('nobody@example.com', 'select count(id) from ' || r), 'ok 0', 'a stranger: ' || r);
  end loop;

  -- E03-REQ-13, 14, 15
  for x in select * from (values ('{"name":" zp  EVENT "}'::jsonb, 'Tên event: đã có event%'), ('{"name":" "}', 'Tên event: chưa có%'), ('{"name":"Zp X","end_date":"2037-01-04"}', 'Ngày kết thúc: trước%'), ('{"name":"Zp X","start_date":"5/1"}', 'Ngày bắt đầu: %'),
    ('{"name":"Zp X","slots":[{"start":"2037-01-05","end":"2037-01-06"},{"start":"2037-01-14","end":"2037-01-16"}]}', 'Range chạy 2: nằm ngoài ngày của event%'), ('{"name":"Zp X","slots":[{"start":"2037-01-08","end":"2037-01-06"}]}', 'Range chạy 1: ngày kết thúc trước%'),
    ('{"name":"Zp X","slots":[{"start":"2037-01-08"}]}', 'Range chạy 1: không phải ngày%'), ('{"name":"Zp X","slots":[{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}]}', 'Range chạy: tối đa 20%')) t(p, why) loop
    perform pg_temp.is(pg_temp.event(lead, null, null, x.p), '22023 ' || x.why, 'event refused: ' || x.p::text);
  end loop;
  perform pg_temp.is(pg_temp.save(one, a, 6, jsonb_build_object('price', 23, 'event_id', e), '{}'), 'ok %', 'a deal joins the event, with dates outside it');
  perform pg_temp.is(pg_temp.event(lead, e, 1, '{"end_date":"2037-01-10"}'), 'ok %', 'other dates for the event');
  perform pg_temp.ok((select start_date::text = pg_temp.d(10) and event_id = e and version = 7 from deal_plan where id = a), 'the deal keeps its own');
  perform pg_temp.is(pg_temp.event(lead, e, 1, '{}'), 'PT409%', 'the event changed meanwhile');
  perform pg_temp.is(pg_temp.try(lead, format('select delete_deal_event(%s, 2)', e)), '22023 Còn 1 deal đang gắn%', 'in use');

  -- E03-REQ-21, 22, 23
  perform pg_temp.is(pg_temp.save(lead, a, 6, '{"price":22}', '{}'), 'PT409%Zp One%', 'an old copy is refused, and says who changed it');
  perform pg_temp.is(pg_temp.try(lead, format('select remove_deal(%s, 6)', a)), 'PT409%', 'so is removing it');
  perform pg_temp.ok((select price = 23 and removed_at is null from deal_plan where id = a), 'nothing changed');
  perform pg_temp.is(pg_temp.try(one, format('select remove_deal(%s, 7)', a)), 'ok %', 'removed');
  perform pg_temp.is(pg_temp.save(one, a, 8, '{"price":22}', '{}'), 'PT409%không còn trong kế hoạch%', 'a removed deal stays as it is');
  perform pg_temp.ok((select removed_at is not null and removed_by_name = 'Zp One' and price = 23 from deal_plan where id = a), 'still there, with who removed it');
  perform pg_temp.ok((select string_agg(action, ',' order by id) = 'create,edit,edit,edit,edit,edit,edit,remove' from deal_plan_log where deal_id = a), 'every step');
  perform pg_temp.ok((select old_value ->> 'price' = '25' and new_value ->> 'price' = '24' and changed_by_name = 'Zp One' and changed_at is not null from deal_plan_log where deal_id = a and action = 'edit' order by id offset 1 limit 1), 'who, when, old and new value');
  perform pg_temp.is(pg_temp.try(lead, format('select delete_deal_event(%s, 2)', e)), 'ok %', 'only a removed deal left: the event can go');
  perform pg_temp.ok((select old_value ->> 'event' = 'Zp Event' from deal_plan_log where deal_id = a and action = 'remove'), 'its name stays in the history');

  -- the review: nobody has to, before or while the deal runs. OK by leader and manager only, a word also by the PIC of the SKU
  r := pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(1)), '{}'); a := pg_temp.id(r);
  perform pg_temp.ok((select seen_at is null and ok_at is null and request_at is null from deal_plan where id = a), 'a new deal of a PIC: nobody looked at it');
  b := pg_temp.id(pg_temp.save(lead, null, null, '{}', '{}')); perform pg_temp.ok((select seen_at is not null and ok_at is null from deal_plan where id = b), 'one of the leader is no news to them');
  foreach who in array array[one, two, 'zp.view@yes4all.com', 'zp.guest@example.com', 'zp.gone@yes4all.com', 'anon'] loop
    perform pg_temp.is(pg_temp.try(who, format('select ok_deals(''[{"id":%s,"version":1}]'')', a)), '42501%', who || ' does not OK');
    if who <> one then perform pg_temp.is(pg_temp.try(who, format('select say_deal(%s, ''x'')', a)), '42501%', who || ' says nothing'); end if;
  end loop;
  foreach r in array array['null', '''''', ''' ''', 'E'' \n\t ''', 'repeat(''x'', 2001)'] loop perform pg_temp.is(pg_temp.try(lead, format('select say_deal(%s, %s)', a, r)), '22023 Nội dung: %', 'refused: ' || r); end loop;
  foreach r in array array['null', '''{}''', '''[]''', '''7'''] loop perform pg_temp.is(pg_temp.try(lead, format('select ok_deals(%s)', r)), '22023 %', 'no list: ' || r); end loop;
  perform pg_temp.is(pg_temp.try(one, format('select say_deal(%s, ''x'')', a)), '22023 Deal này chưa có góp ý%', 'nothing to answer');
  perform pg_temp.ok((select version = 1 and seen_at is null and request_at is null from deal_plan where id = a) and not exists (select 1 from deal_plan_log where deal_id = a and action <> 'create'), 'nothing happened yet');

  -- OK: one deal, several at once, and what is left alone
  r := pg_temp.try(lead, format('select ok_deals(''[{"id":%s,"version":1}]'')', a)); perform pg_temp.is(r, 'ok %"skipped": []%', 'OK'); perform pg_temp.ok(r not like '%@%', 'the answer has no email');
  perform pg_temp.ok((select (ok_by, ok_by_name, version) = (lead, 'Zp Lead', 1) and ok_at is not null and seen_at is not null from deal_plan where id = a), 'who and when; a form that is open can still be saved');
  perform pg_temp.is(pg_temp.try(mgr, format('select ok_deals(''[{"id":%s,"version":1}]'')', a)), 'ok %', 'a second OK'); perform pg_temp.ok((select ok_by_name = 'Zp Lead' from deal_plan where id = a) and (select count(*) = 1 from deal_plan_log where deal_id = a and action = 'ok'), 'changes nothing');
  n := pg_temp.id(pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(-9), 'end_date', pg_temp.d(-1)), '{}')); e := pg_temp.id(pg_temp.save(one, null, null, '{"status":"Cancelled"}', '{}'));
  r := pg_temp.try(mgr, format('select ok_deals(''[{"id":%s,"version":1},{"id":%s,"version":1},{"id":%s,"version":1},{"id":%s,"version":0},{"id":0,"version":1}]'')', b, n, e, a));
  perform pg_temp.is(r, '%không còn trong kế hoạch%vừa được Zp One đổi%đã chạy xong%không chạy nữa%', 'what cannot take an OK is named'); perform pg_temp.ok((select ok_at is not null from deal_plan where id = b) and (select ok_at is null from deal_plan where id = n) and (select ok_at is null from deal_plan where id = e), 'the others get theirs');

  -- a slip: the leader takes their own OK back, a góp ý is open again, nothing is left of it; not that of somebody else, not after two minutes, not a PIC
  n := pg_temp.id(pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(1)), '{}')); e := pg_temp.id(pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(1)), '{}'));
  perform pg_temp.is(pg_temp.try(lead, format('select say_deal(%s, ''too dear'')', e)), 'ok %', 'a góp ý'); perform pg_temp.is(pg_temp.try(lead, format('select ok_deals(''[{"id":%s,"version":1},{"id":%s,"version":2}]'')', n, e)), 'ok %"skipped": []%', 'both approved');
  foreach who in array array[one, two, 'zp.view@yes4all.com', 'zp.guest@example.com', 'anon'] loop perform pg_temp.is(pg_temp.try(who, format('select undo_ok_deals(array[%s])', n)), '42501%', who || ' takes no OK back'); end loop;
  perform pg_temp.is(pg_temp.try(mgr, format('select undo_ok_deals(array[%s])', n)), 'ok {"rows": []}', 'not that of somebody else');
  r := pg_temp.try(lead, format('select undo_ok_deals(array[%s, %s])', n, e)); perform pg_temp.ok(r like 'ok %' and r not like '%@%' and jsonb_array_length(substr(r, 4)::jsonb -> 'rows') = 2, 'taken back, no email: ' || r);
  perform pg_temp.ok((select ok_at is null and ok_by is null and ok_was is null and seen_at is null and said_at is null and version = 1 from deal_plan where id = n) and (select ok_at is null and request_text = 'too dear' and request_by = lead and request_at is not null and said_at is not null and seen_at is not null from deal_plan where id = e), 'each stands where it stood');
  perform pg_temp.ok(not exists (select 1 from deal_plan_log where deal_id in (n, e) and action = 'ok'), 'not in the history');
  perform pg_temp.is(pg_temp.try(lead, format('select ok_deals(''[{"id":%s,"version":1}]'')', n)), 'ok %', 'approved again'); update deal_plan set ok_at = ok_at - interval '3 minutes' where id = n;
  perform pg_temp.is(pg_temp.try(lead, format('select undo_ok_deals(array[%s])', n)), 'ok {"rows": []}', 'too late'); perform pg_temp.ok((select ok_at is not null from deal_plan where id = n), 'the OK stays');

  -- an OK is for the deal as it was: note, link, code, status, event and reason leave it, the inputs and the Ads % end it
  perform pg_temp.is(pg_temp.event(lead, null, null, '{"name":"Zp Third"}'), 'ok %', 'an event'); select id into e from deal_events where name = 'Zp Third';
  n := 1;
  foreach before in array array['{"note":"n"}'::jsonb, '{"promo_link":"https://example.com"}', '{"promo_code":"P"}', '{"status":"Submitted"}', jsonb_build_object('event_id', e), '{"reason":"season"}'] loop
    perform pg_temp.is(pg_temp.save(one, a, n, jsonb_build_object('start_date', pg_temp.d(1)) || before, '{}'), 'ok %', before::text); n := n + 1;
    perform pg_temp.ok((select ok_at is not null and seen_at is not null from deal_plan where id = a) and (select undid is null from deal_plan_log where deal_id = a order by id desc limit 1), 'OK kept: ' || before::text);
  end loop;
  foreach before in array array['{"type":"Coupon"}'::jsonb, jsonb_build_object('start_date', pg_temp.d(2)), jsonb_build_object('end_date', pg_temp.d(21)), '{"price":24}', '{"funding":1}', '{"sku":"ZP03"}', '{"ads":1}'] loop
    foreach r in array array['ok', 'ask'] loop
      b := pg_temp.id(pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(1)), '{}'));
      perform pg_temp.is(pg_temp.try(lead, case r when 'ok' then format('select ok_deals(''[{"id":%s,"version":1}]'')', b) else format('select say_deal(%s, ''x'')', b) end), 'ok %', r);
      perform pg_temp.is(pg_temp.save(one, b, case r when 'ok' then 1 else 2 end, jsonb_build_object('start_date', pg_temp.d(1)) || before - 'ads', case when before ? 'ads' then '{"ads_rate":0.05}' else '{}' end::jsonb), 'ok %', before::text);
      perform pg_temp.ok((select ok_at is null and ok_by is null and ok_by_name is null and (request_at is null) = (r = 'ok') and (request_text is null) = (r = 'ok') and (seen_at is null) = (r = 'ok') and (said_at is null) = (r = 'ok') from deal_plan where id = b), r || ': an OK ends, to look at again; a góp ý stays open: ' || before::text);
      perform pg_temp.ok((select undid = r and action = 'edit' from deal_plan_log where deal_id = b order by id desc limit 1), 'the history says so');
    end loop;
  end loop;
  b := pg_temp.id(pg_temp.save(one, null, null, '{}', '{}')); perform pg_temp.is(pg_temp.try(lead, format('select ok_deals(''[{"id":%s,"version":1}]'')', b)), 'ok %', 'OK'); perform pg_temp.is(pg_temp.save(mgr, b, 1, '{"price":24}', '{}'), 'ok %', 'the manager changes it');
  perform pg_temp.ok((select ok_at is not null and seen_at is not null and price = 24 from deal_plan where id = b) and (select undid is null from deal_plan_log where deal_id = b order by id desc limit 1), 'the OK stays');
  b := pg_temp.id(pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(1)), '{}')); perform pg_temp.is(pg_temp.save(lead, b, 1, jsonb_build_object('start_date', pg_temp.d(1), 'price', 24), '{}'), 'ok %', 'the leader changes one nobody approved'); perform pg_temp.ok((select ok_at is null and seen_at is null from deal_plan where id = b), 'still one to look at');

  -- a góp ý of a leader is open until the PIC answers it in words. Not after an OK: that closes the talk until the PIC changes the deal
  foreach who in array array[lead, mgr, one] loop perform pg_temp.is(pg_temp.try(who, format('select say_deal(%s, ''x'')', a)), '22023 Deal này đã duyệt%', who || ' writes nothing after an OK'); end loop;
  perform pg_temp.is(pg_temp.save(one, a, n, jsonb_build_object('start_date', pg_temp.d(1), 'price', 24.5), '{}'), 'ok %', 'the PIC changes the price'); n := n + 1;
  r := pg_temp.try(lead, format('select say_deal(%s, '' too dear '')', a)); perform pg_temp.is(r, 'ok %too dear%', 'leader'); perform pg_temp.ok(r not like '%@%', 'no email');
  perform pg_temp.ok((select (request_text, request_by, request_by_name, version) = ('too dear', lead, 'Zp Lead', n + 1) and request_at is not null and ok_at is null and seen_at is not null from deal_plan where id = a), 'who, when, what; a new version, so nobody saves over it unread');
  perform pg_temp.is(pg_temp.save(one, a, n, jsonb_build_object('start_date', pg_temp.d(1), 'price', 24), '{}'), 'PT409%', 'a form of before the word');
  perform pg_temp.is(pg_temp.try(mgr, format('select say_deal(%s, ''fyi'')', a)), 'ok %', 'a second one'); perform pg_temp.ok((select request_text = 'fyi' and version = n + 2 from deal_plan where id = a), 'is the open one now');
  perform pg_temp.is(pg_temp.try(one, format('select say_deal(%s, ''it is the season'')', a)), 'ok %', 'the PIC answers'); perform pg_temp.ok((select request_at is null and request_text is null and seen_at is not null and said_at is not null and version = n + 2 from deal_plan where id = a), 'closed, and still one a leader wrote about');
  perform pg_temp.is(pg_temp.try(lead, format('select ok_deals(''[{"id":%s,"version":%s}]'')', a, n + 2)), 'ok %"skipped": []%', 'OK after all'); perform pg_temp.is(pg_temp.try(one, format('select say_deal(%s, ''thanks'')', a)), '22023 Deal này đã duyệt%', 'no word after it'); perform pg_temp.ok((select ok_at is not null and seen_at is not null and said_at is null from deal_plan where id = a), 'leaves the OK, which ended the góp ý');
  perform pg_temp.ok((select string_agg(concat_ws(':', action, changed_by_name, said, undid), ',' order by id) = 'ask:Zp Lead:too dear,ask:Zp Mgr:fyi,reply:Zp One:it is the season:ask,ok:Zp Lead' from (select * from deal_plan_log where deal_id = a order by id desc limit 4) x), 'every word stays in the history');
  -- the same once the deal runs; a new reason is news but no answer, and a leader who changes the deal leaves their góp ý open too
  b := pg_temp.id(pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(0)), '{}'));
  perform pg_temp.is(pg_temp.try(lead, format('select say_deal(%s, ''lower the funding'')', b)), 'ok %', 'leader asks'); perform pg_temp.is(pg_temp.save(one, b, 2, jsonb_build_object('start_date', pg_temp.d(0), 'note', 'n'), '{}'), 'ok %', 'a note'); perform pg_temp.ok((select request_at is not null from deal_plan where id = b), 'does not answer');
  foreach who in array array[two, 'zp.view@yes4all.com', 'zp.guest@example.com', 'anon'] loop perform pg_temp.is(pg_temp.try(who, format('select say_deal(%s, ''x'')', b)), '42501%', who || ' does not answer'); end loop;
  perform pg_temp.is(pg_temp.try(one, format('select say_deal(%s, ''done'')', b)), 'ok %', 'the PIC of the SKU answers'); perform pg_temp.ok((select request_at is null and request_by is null and request_by_name is null and request_text is null from deal_plan where id = b), 'closed');
  perform pg_temp.is(pg_temp.try(mgr, format('select say_deal(%s, ''why'')', b)), 'ok %', 'manager asks'); perform pg_temp.is(pg_temp.save(one, b, 4, jsonb_build_object('start_date', pg_temp.d(0), 'note', 'n', 'reason', 'season'), '{}'), 'ok %', 'a reason'); perform pg_temp.ok((select request_text = 'why' from deal_plan where id = b), 'is no answer');
  perform pg_temp.is(pg_temp.try(mgr, format('select say_deal(%s, ''again'')', b)), 'ok %', 'asks'); perform pg_temp.is(pg_temp.save(mgr, b, 6, jsonb_build_object('start_date', pg_temp.d(0), 'note', 'n', 'reason', 'season', 'price', 24), '{}'), 'ok %', 'and changes it'); perform pg_temp.ok((select request_text = 'again' and said_at is not null and seen_at is not null and price = 24 from deal_plan where id = b), 'the góp ý stays open');
  perform pg_temp.ok((select string_agg(concat_ws(':', action, undid), ',' order by id) = 'create,ask,edit,reply:ask,ask,edit:ask,ask,edit' from deal_plan_log where deal_id = b), 'what a leader changes is no news');

  -- the PIC answers only what was said, and only words answer; every edit of an input after a góp ý is news, not only the first
  e := pg_temp.id(pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(1)), '{}')); perform pg_temp.is(pg_temp.try(one, format('select say_deal(%s, ''please look'')', e)), '22023 Deal này chưa có góp ý%', 'the PIC does not write first'); perform pg_temp.ok((select seen_at is null and said_at is null from deal_plan where id = e), 'nobody looked yet');
  perform pg_temp.is(pg_temp.try(lead, format('select say_deal(%s, ''fine, watch the stock'')', e)), 'ok %', 'a word'); perform pg_temp.is(pg_temp.save(one, e, 2, jsonb_build_object('start_date', pg_temp.d(1), 'price', 24), '{}'), 'ok %', 'an edit'); perform pg_temp.is(pg_temp.save(one, e, 3, jsonb_build_object('start_date', pg_temp.d(1), 'price', 23), '{}'), 'ok %', 'another');
  perform pg_temp.ok((select seen_at is not null and said_at is not null and request_text = 'fine, watch the stock' from deal_plan where id = e) and (select count(*) = 2 from deal_plan_log where deal_id = e and undid = 'ask'), 'still open, both are news');

  -- a deal that runs can still be approved, up to its last day. Once it is over all is closed: no OK, no word, no answer, and an edit of the PIC leaves the review alone
  e := pg_temp.id(pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(-3), 'end_date', pg_temp.d(0)), '{}')); perform pg_temp.is(pg_temp.try(lead, format('select ok_deals(''[{"id":%s,"version":1}]'')', e)), 'ok %"skipped": []%', 'OK on the last day');
  e := pg_temp.id(pg_temp.save(one, null, null, jsonb_build_object('start_date', pg_temp.d(-3), 'end_date', pg_temp.d(0)), '{}')); perform pg_temp.is(pg_temp.try(lead, format('select say_deal(%s, ''too late?'')', e)), 'ok %', 'a word on the last day');
  update deal_plan set start_date = start_date - 1, end_date = end_date - 1 where id = e;   -- the day after
  foreach who in array array[lead, one] loop perform pg_temp.is(pg_temp.try(who, format('select say_deal(%s, ''x'')', e)), '22023 Deal này đã chạy xong%', who || ' writes nothing'); end loop;
  perform pg_temp.ok((substr(pg_temp.try(one, 'select deal_notes()'), 4)::jsonb -> 'items') @> jsonb_build_array(jsonb_build_object('deal', e)) is false, 'nor is it in the bell');
  perform pg_temp.is(pg_temp.save(one, e, 2, jsonb_build_object('start_date', pg_temp.d(-4), 'end_date', pg_temp.d(-1), 'price', 24), '{}'), 'ok %', 'the PIC corrects the price'); perform pg_temp.ok((select request_at is not null from deal_plan where id = e) and (select undid is null from deal_plan_log where deal_id = e order by id desc limit 1), 'no news');

  -- the bell: each sees what the others did on their deals, until they have looked
  delete from deal_plan_log where deal_id not in (a, b); delete from deal_notes_seen;
  x := null; r := pg_temp.try(one, 'select deal_notes()'); before := substr(r, 4)::jsonb;
  perform pg_temp.ok((select string_agg(i ->> 'action', ',' order by (i ->> 'id')::bigint) = 'ok,ask,ask,ok,ask,ask,ask' from jsonb_array_elements(before -> 'items') i) and (before ->> 'unread')::int = 7, 'a PIC: every OK and word: ' || r);
  perform pg_temp.ok(r not like '%@%', 'no email in the bell');
  before := substr(pg_temp.try(lead, 'select deal_notes()'), 4)::jsonb; perform pg_temp.ok((select string_agg(concat_ws(':', i ->> 'action', i ->> 'undid'), ',' order by (i ->> 'id')::bigint) = 'edit:ok,reply:ask,reply:ask,edit:ask' from jsonb_array_elements(before -> 'items') i), 'a leader: every answer: ' || before::text);
  foreach who in array array[two, 'zp.view@yes4all.com', 'zp.guest@example.com', 'zp.gone@yes4all.com'] loop perform pg_temp.ok((substr(pg_temp.try(who, 'select deal_notes()'), 4)::jsonb) @> '{"unread":0,"items":[]}', who || ' has no news'); end loop;
  perform pg_temp.is(pg_temp.try('anon', 'select deal_notes()'), '42501%', 'nobody without an account');
  select max(id) into n from deal_plan_log where deal_id = a; perform pg_temp.is(pg_temp.try(one, format('select deal_notes_see(%s)', n)), 'ok %', 'looked'); perform pg_temp.ok((substr(pg_temp.try(one, 'select deal_notes()'), 4)::jsonb ->> 'unread')::int = 3, 'what came later is still new');
  perform pg_temp.is(pg_temp.try(one, 'select deal_notes_see(9223372036854775807)'), 'ok %', 'a number of the future'); perform pg_temp.is(pg_temp.try(one, 'select deal_notes_see(1)'), 'ok %', 'and an old one');
  perform pg_temp.ok((substr(pg_temp.try(one, 'select deal_notes()'), 4)::jsonb ->> 'unread')::int = 0 and (select log_id = (select max(id) from deal_plan_log) from deal_notes_seen where email = one), 'nothing new, and never hides what is yet to come');
  perform pg_temp.ok((substr(pg_temp.try(lead, 'select deal_notes()'), 4)::jsonb ->> 'unread')::int = 4, 'the leader has their own mark');
  foreach who in array array['zp.view@yes4all.com', 'zp.guest@example.com', 'anon'] loop perform pg_temp.is(pg_temp.try(who, 'select deal_notes_see(1)'), '42501%', who || ' has no bell'); end loop;
  perform pg_temp.is(pg_temp.try(one, 'select count(*) from deal_notes_seen'), '42501%', 'the marks are nobody''s to read');
  perform pg_temp.ok(not exists (select 1 from deal_plan_log where coalesce(old_value::text, '') || coalesce(new_value::text, '') like '%@yes4all.com%'), 'no email in the values of the history');
  foreach r in array array['ok_by', 'request_by', 'ok_was'] loop perform pg_temp.is(pg_temp.try(lead, format('select %s from deal_plan', r)), '42501%', 'not readable: ' || r); end loop;
  perform pg_temp.is(pg_temp.try('zp.view@yes4all.com', 'select count(return_reason) from deal_plan'), 'ok %', 'the text is');

  -- E03-REQ-28, 30, 31, 32, 56: what the budget rests on. Yesterday is the latest day with sales; ZP04 is SPT
  insert into skus (sku, product_name, main_pl, pic, channel) values ('ZP04', 'Four', 'Zp Line A', 'Zp One', 'AVC spt'), ('ZP05', 'Five', 'Zp Line A', 'Zp One', 'DS');
  insert into skus (sku, product_name, main_pl, pic, lifecycle) values ('ZP06', 'Hidden', 'Zp Line A', 'Zp One', 'Inactived'), ('ZP07', 'Hidden', 'Zp Line H', 'Zp One', 'Inactived');
  insert into targets_monthly (sku, month, target_units, target_gmv, ads_target, promo_target, stretch_ads, stretch_promo) select k, date_trunc('month', pg_temp.d(-1)::date), 1, 1, t.ads, t.promo, 90000, 80000 from (values ('ZP01', 1500, 600), ('ZP05', 500, 400), ('ZP04', 7000, 7000), ('ZP06', 7000, 7000)) t(k, ads, promo);
  insert into targets_monthly (sku, month, ads_target, promo_target) values ('ZP01', '2037-03-01', 11, 12);
  insert into sales_daily (sku, date, units, ads, promo) select k, pg_temp.d(i)::date, 1, t.ads, t.promo from (values ('ZP01', -1, 30, 10), ('ZP05', -1, 15, 5), ('ZP04', -1, 5000, 5000), ('ZP06', -1, 5000, 5000), ('ZP01', -15, 60, 20), ('ZP01', -16, 1000, 2000), ('ZP01', 0, 400, 500)) t(k, i, ads, promo);
  select y into before from jsonb_array_elements(deal_budget(pg_temp.d(-1)::date) -> 'pls') y where y ->> 'pl' = 'Zp Line A';
  perform pg_temp.ok((before ->> 'ads_target')::numeric = 2000 and (before ->> 'promo_target')::numeric = 1000, 'base target without SPT: ' || before::text);
  perform pg_temp.ok((before ->> 'ads_per_day')::numeric = 7, 'Ads of the 15 days up to yesterday / 15: ' || before::text);
  select 45 + coalesce(sum(t.ads) filter (where to_char(pg_temp.d(i)::date, 'YYYY-MM') = left(pg_temp.d(-1), 7)), 0), 15 + coalesce(sum(t.promo) filter (where to_char(pg_temp.d(i)::date, 'YYYY-MM') = left(pg_temp.d(-1), 7)), 0) into x from (values (-15, 60, 20), (-16, 1000, 2000)) t(i, ads, promo);
  perform pg_temp.ok(((before ->> 'ads_spent')::numeric, (before ->> 'promo_spent')::numeric)::text = x::text, 'spent this month up to yesterday, today left out: ' || before::text || ' ' || x::text);
  perform pg_temp.ok(deal_budget(pg_temp.d(-1)::date) ->> 'through' = pg_temp.d(-1), 'through yesterday');
  perform pg_temp.ok((select bool_and((t1.ads_target, t1.promo_target, t1.ads_spent, t1.promo_spent) = (t2.a, t2.b, t2.c, t2.d) and abs(t1.ads_per_day - t2.e) < 1e-9) and count(*) = jsonb_array_length(ans -> 'pls') from (select deal_budget(pg_temp.d(-1)::date) ans) t0
    cross join lateral jsonb_to_recordset(ans -> 'pls') t1(pl text, ads_target numeric, promo_target numeric, ads_spent numeric, promo_spent numeric, ads_per_day numeric)
    join lateral (select t3.pl, sum(t3.ads_target) a, sum(t3.promo_target) b, sum(t3.ads_spent) c, sum(t3.promo_spent) d, sum(t3.ads_per_day) e from jsonb_to_recordset(ans -> 'parts') t3(pl text, pic text, ads_target numeric, promo_target numeric, ads_spent numeric, promo_spent numeric, ads_per_day numeric) group by t3.pl) t2 on t2.pl = t1.pl
    group by ans), 'the parts of the PICs together are the PL');
  perform pg_temp.ok(not deal_budget('2037-03-15') -> 'pls' @> '[{"pl":"Zp Line H"}]', 'no row for a PL with hidden SKUs only');
  select y into before from jsonb_array_elements(deal_budget('2037-03-15') -> 'pls') y where y ->> 'pl' = 'Zp Line A';
  perform pg_temp.ok(((before ->> 'ads_target')::numeric, (before ->> 'ads_spent')::numeric, (before ->> 'ads_per_day')::numeric) = (11, 0, 7), 'a month to come: its target, nothing spent');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(deal_budget('2037-03-15') -> 'pls') y where y ->> 'pl' = 'Zp Line B' and (y ->> 'ads_target')::numeric = 0) and deal_budget('2037-03-15') -> 'months' ? '2037-03', 'a PL without target is there too; the months with a target');
  foreach who in array array[lead, one, 'zp.view@yes4all.com'] loop perform pg_temp.is(pg_temp.try(who, 'select deal_budget(''2037-03-01'') -> ''pls'' @> ''[{"pl":"Zp Line A","ads_target":11}]'''), 'ok t%', who || ' reads the budget'); end loop;
  perform pg_temp.is(pg_temp.try('nobody@example.com', 'select deal_budget(''2037-03-01'') -> ''pls'''), 'ok []', 'a stranger gets nothing'); perform pg_temp.ok((select provolatile = 's' and not prosecdef from pg_proc where proname = 'deal_budget'), 'stable, so the API runs it read only: that is what lets a guest read it'); perform pg_temp.is(pg_temp.try('anon', 'select deal_budget(''2037-03-01'')'), '42501%', 'not signed in');
  delete from targets_monthly where sku like 'ZP0_'; delete from sales_daily where sku like 'ZP0_';
  delete from deal_plan_log where deal_id in (select id from deal_plan where sku in ('ZP01', 'ZP03')); delete from deal_plan where sku in ('ZP01', 'ZP03');   -- what follows wants a SKU with a removed deal only
  r := pg_temp.save(one, null, null, '{}', '{}'); a := pg_temp.id(r); perform pg_temp.is(pg_temp.try(one, format('select remove_deal(%s, 1)', a)), 'ok %', 'removed again');

  -- E03-REQ-05, 17, 18, 19: PART B of supabase_auth.sql grants every function to everybody signed in; the internal ones still write and tell nothing
  grant execute on function deal_store(deal_plan, text, text), deal_for_change(bigint, int), deal_check_sku(text) to authenticated;
  select * into d from deal_plan where id = a;
  foreach who in array array['zp.view@yes4all.com', one, lead] loop
    perform pg_temp.is(pg_temp.try(who, format('select deal_store(jsonb_populate_record(null::deal_plan, %L), ''x'', ''Somebody'')::text', to_jsonb(d) || '{"price":1}')), '42501%', 'deal_store called directly by ' || who);
    perform pg_temp.is(pg_temp.try(who, format('select deal_for_change(%s, %s)::text', a, d.version)), '42501%', 'deal_for_change called directly by ' || who);
  end loop;
  perform pg_temp.ok((select to_jsonb(p) = to_jsonb(d) from deal_plan p where id = a), 'the deal is as it was');

  -- E03-REQ-53: a SKU whose only deal was removed
  delete from deal_plan_log where deal_id in (select id from deal_plan where sku = 'ZP01' and id <> a); delete from deal_plan where sku = 'ZP01' and id <> a;
  perform pg_temp.ok(sku_used('ZP01') and not sku_used('ZPXX'), 'used');
  perform pg_temp.is(pg_temp.try(lead, 'select save_sku_changes(null, null, ''["ZP01"]'')'), '22023%không xóa được%', 'not deleted');
  -- E03-REQ-54: the day of the database is the US one
  perform pg_temp.ok(deal_today() = (now() at time zone 'America/Los_Angeles')::date, 'US Pacific');
end $$;
rollback;
select 'all checks passed' result;
