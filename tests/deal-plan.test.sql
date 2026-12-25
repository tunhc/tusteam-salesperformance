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
    ('{"name":"Zp X","slots":[{"start":"2037-01-05","end":"2037-01-06"},{"start":"2037-01-14","end":"2037-01-16"}]}', 'Khoảng mẫu 2: nằm ngoài ngày của event%'), ('{"name":"Zp X","slots":[{"start":"2037-01-08","end":"2037-01-06"}]}', 'Khoảng mẫu 1: ngày kết thúc trước%'),
    ('{"name":"Zp X","slots":[{"start":"2037-01-08"}]}', 'Khoảng mẫu 1: không phải ngày%'), ('{"name":"Zp X","slots":[{},{},{},{}]}', 'Khoảng mẫu: tối đa 3%')) t(p, why) loop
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
