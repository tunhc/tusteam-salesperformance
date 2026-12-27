-- Tests of the locked month in supabase_vm_final.sql, and that every function of before the lock refuses (supabase_vm_list.sql, supabase_vm_quote.sql). TEST DATABASE ONLY.
-- Run supabase_deal_plan.sql, supabase_vm_list.sql, supabase_vm_quote.sql and supabase_vm_final.sql on it first.
--   supabase db query --remote=<test project ref> -f tests/vm-final.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people, SKUs, numbers and the months 05/2038 and 06/2038.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
create function pg_temp.is(p_got text, p_like text, p_name text) returns void language plpgsql as $$
begin if p_got not like p_like then raise exception 'FAILED: % (got: %)', p_name, p_got; end if; end $$;
-- runs a statement as somebody: 'ok' or the error code and message
create function pg_temp.try(p_who text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case p_who when 'anon' then 'anon' else 'authenticated' end, true);
  execute p_sql;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then return sqlstate || ' ' || sqlerrm;   -- the role is back too: set inside the block
end $$;
insert into team_members (username, display_name, pic_name, role) values ('zf.lead', 'Zf Lead', null, 'leader'), ('zf.mgr', 'Zf Mgr', null, 'manager'), ('zf.one', 'Zf One', 'Zf One', 'pic'), ('zf.view', 'Zf View', 'Zf One', 'viewer');
insert into guest_accounts (email) values ('zf.guest@example.com');
insert into skus (sku, product_name, asin, main_pl, pic, lifecycle, channel) select 'ZF' || lpad(i::text, 2, '0'), 'Zf ' || i, 'B0ZF0000' || lpad(i::text, 2, '0'), 'Zf Line', case when i <> 12 then 'Zf One' end, 'Normal', 'DI' from generate_series(1, 14) i;
insert into deal_events (name, start_date, end_date, updated_by) values ('Zf Event', '2038-05-01', '2038-05-31', 'x');
insert into vm_lists (month, status, opened_by, close_no, closed_at) values ('2038-05-01', 'closed', 'x', 1, now()), ('2038-06-01', 'closed', 'x', 1, now());
insert into vm_list_lines (month, close_no, sku, asin, product_name, pic, added, why, y4a, amz, inc, ams) select '2038-05-01', 1, sku, asin, product_name, coalesce(pic, 'Unassigned'), false, 'over', 300, 0, 0, 10 from skus where sku like 'ZF__';
-- 10 has no dates; 11 waits for a price and has dates
insert into vm_list_items (month, sku, start_date, end_date, event_id, updated_by) select '2038-05-01', sku, '2038-05-05', '2038-05-08', case when sku = 'ZF01' then (select id from deal_events where name = 'Zf Event') end, 'x' from skus where sku like 'ZF__' and sku <> 'ZF10';

create function pg_temp.a(i int) returns text language sql immutable as $$ select 'B0ZF0000' || lpad(i::text, 2, '0') $$;
create function pg_temp.d(i int) returns vm_deal_asins language sql volatile as $$ select * from vm_deal_asins where month = '2038-05-01' and asin = pg_temp.a(i) $$;
create function pg_temp.nums(p jsonb) returns jsonb language sql as $$
  select jsonb_build_object('units_per_day', 10, 'units_from', '2037-12-01', 'units_to', '2037-12-15', 'price_now', 30, 'price_source', 'Buy Box (Keepa)', 'ads_rate', .07, 'lane', 'DI', 'normal_price', 30,
    'cm3_normal', 3.04, 'cm3_deal', .29, 'max_funding', 1.76, 'uplift_discount', 1.1, 'uplift_type', 1.2, 'units', 100, 'missing', '[]'::jsonb) || p $$;
create function pg_temp.nocost() returns jsonb language sql as $$ select '{"lane": null, "normal_price": null, "cm3_normal": null, "cm3_deal": null, "max_funding": null, "missing": ["thiếu cost: FOB"]}'::jsonb $$;
create function pg_temp.decide(p_who text, i int, p_action text, p_nums jsonb default '{}', p_note text default null, p_price numeric default null, p_funding numeric default null, p_warnings jsonb default '[]') returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select decide_vm_deal(''2038-05-01'', %L, %s, %L, %L, %L, %L, %L, %L)', pg_temp.a(i), (pg_temp.d(i)).version, p_action, pg_temp.nums(p_nums), p_warnings, p_note, p_price, p_funding)) $$;
create function pg_temp.quote(p_who text, p_lines jsonb) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_vm_quote(''2038-05-01'', 1, %s, ''vm.xlsx'', %L)', (select round_no from vm_lists where month = '2038-05-01'), p_lines)) $$;
create function pg_temp.line(i int, p_price numeric, p_funding numeric, p_po boolean default null) returns jsonb language sql as $$ select jsonb_build_object('asin', pg_temp.a(i), 'price', p_price, 'funding', p_funding, 'manual_po', p_po) $$;
-- every ASIN as the page would send it; p_more: {"1": {…}} = what is added to one of them
create function pg_temp.items(p_more jsonb default '{}') returns jsonb language sql volatile as $$
  select jsonb_agg(jsonb_build_object('asin', asin, 'version', version) || case when manual_po and price is not null and status <> 'accepted' then jsonb_build_object('numbers', pg_temp.nums('{}'), 'warnings', '["Mốc 30 ngày: chưa có giá Keepa"]'::jsonb) else '{}' end
    || coalesce(p_more -> right(asin, 2)::int::text, '{}') order by asin) from vm_deal_asins where month = '2038-05-01' $$;
create function pg_temp.lock(p_who text, p_items jsonb, p_rev int default null, p_round int default null) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select lock_vm_month(''2038-05-01'', %s, %s, %L)', coalesce(p_rev, rev), coalesce(p_round, round_no), p_items)) from vm_lists where month = '2038-05-01' $$;
create function pg_temp.late(p_who text, i int, p_price text, p_funding text, p_start text, p_end text, p_nums jsonb default '{}', p_version int default null) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select price_vm_late(''2038-05-01'', %L, %s, %L, %L, %L, %L, %L, ''["Trùng ngày với deal VC"]'')', pg_temp.a(i), coalesce(p_version, (pg_temp.d(i)).version), p_price, p_funding, p_start, p_end, pg_temp.nums(p_nums))) $$;
create function pg_temp.vc(p_who text, p_id bigint, p_deal jsonb) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_deal(%L, %L, %L, %L)', p_id, (select version from deal_plan where id = p_id), '{"sku": "ZF05", "type": "Best Deal", "price": 25, "funding": 1, "status": "New"}'::jsonb || p_deal, pg_temp.nums('{}'))) $$;

do $$
declare lead text := 'zf.lead@yes4all.com'; mgr text := 'zf.mgr@yes4all.com'; one text := 'zf.one@yes4all.com'; who text; r text; n int; i int; d vm_deal_asins; was vm_deal_asins; x record; v jsonb; id5 bigint; ev bigint;
  take text := 'select take_vm_final(''2038-05-01'')'; q text;
  dates10 jsonb := '{"10": {"start": "2038-05-10", "end": "2038-06-02"}}';
begin
  -- E06-REQ-10: no quote yet
  perform pg_temp.is(pg_temp.try(lead, 'select lock_vm_month(''2038-05-01'', 0, 0, ''[]'')'), '22023%chưa có báo giá%', 'no quote'); perform pg_temp.is(pg_temp.try(lead, 'select lock_vm_month(''2038-07-01'', 0, 0, ''[]'')'), '22023%chưa mở%', 'no list');
  perform pg_temp.is(pg_temp.try(lead, take), '22023%chưa khóa%', 'E06-REQ-15: no file before the lock');
  -- $25 / $3; Manual PO: 5, 6, 7, 10, 11, 13, 14. No price: 8, 11, 13, 14
  perform pg_temp.is(pg_temp.quote(lead, (select jsonb_agg(pg_temp.line(g, case when g not in (8, 11, 13, 14) then 25 end, case when g not in (8, 11, 13, 14) then 3 end, case when g in (5, 6, 7, 10, 11, 13, 14) then true end)) from generate_series(1, 14) g)), 'ok', 'round 1');
  perform pg_temp.is(pg_temp.decide(one, 1, 'accept', '{"cm3_deal": -1}', 'Đẩy tồn', p_warnings => '["CM3 âm"]'), 'ok', '1 accepted at a loss'); perform pg_temp.is(pg_temp.decide(one, 2, 'counter', p_funding => 5), 'ok', '2 countered');
  perform pg_temp.is(pg_temp.decide(one, 3, 'accept'), 'ok', '3'); perform pg_temp.is(pg_temp.try(lead, format('select return_vm_deal(''2038-05-01'', %L, %s, ''Funding thấp'')', pg_temp.a(3), (pg_temp.d(3)).version)), 'ok', '3 sent back');
  perform pg_temp.is(pg_temp.decide(one, 4, 'decline'), 'ok', '4 declined'); perform pg_temp.is(pg_temp.decide(one, 6, 'counter', p_price => 24), 'ok', '6 countered at $24');
  perform pg_temp.is(pg_temp.decide(one, 7, 'accept', '{"cm3_deal": -2}', 'Lý do cũ'), 'ok', '7'); perform pg_temp.is(pg_temp.try(lead, format('select return_vm_deal(''2038-05-01'', %L, %s, ''Đổi ngày'')', pg_temp.a(7), (pg_temp.d(7)).version)), 'ok', '7 sent back');
  perform pg_temp.is(pg_temp.decide(one, 9, 'accept', pg_temp.nocost() || '{"price_now": null, "price_source": null, "uplift_discount": null, "units": null, "missing": ["thiếu cost: FOB", "thiếu giá đang bán"]}', p_warnings => '["Thiếu cost, không tính được CM3: FOB", "Thiếu giá đang bán, chưa tính được unit", "Lowest"]'), 'ok', '9 accepted without cost and price');
  -- 5: pending, Manual PO, a VC deal 07–09/05 on two of its days (E06-REQ-08); 12: pending, nobody's
  perform pg_temp.is(pg_temp.vc(one, null, '{"start_date": "2038-05-07", "end_date": "2038-05-09"}'), 'ok', 'the VC deal'); select id into id5 from deal_plan where sku = 'ZF05';

  -- E06-REQ-13
  foreach who in array array[one, 'zf.view@yes4all.com', 'zf.guest@example.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.is(pg_temp.lock(who, pg_temp.items(dates10)), '42501%', who || ' cannot lock'); perform pg_temp.is(pg_temp.try(who, take), '42501%', who || ' cannot take the list');
    perform pg_temp.is(pg_temp.late(who, 11, '25', '3', '2038-05-10', '2038-05-12'), '42501%', who || ' cannot price'); perform pg_temp.is(pg_temp.try(who, format('select drop_vm_late(''2038-05-01'', %L, 1, ''x'')', pg_temp.a(11))), '42501%', who || ' cannot drop');
  end loop;
  perform pg_temp.is(pg_temp.late(lead, 11, '25', '3', '2038-05-10', '2038-05-12'), '22023%chưa khóa%', 'nothing late before the lock');

  -- E06-REQ-06 and 02: refused = nothing changed at all, also the ASINs before the wrong one
  v := (select jsonb_agg(to_jsonb(t) order by asin) from vm_deal_asins t where month = '2038-05-01'); n := (select count(*) from vm_list_changes where month = '2038-05-01');
  perform pg_temp.is(pg_temp.lock(lead, pg_temp.items()), '22023 Ngày chạy: ASIN B0ZF000010 có Manual PO%', '10 has no dates');
  for q, r in values ('{"start": "2038-05-10"}', '%cả ngày%'), ('{"start": "2038-06-01", "end": "2038-06-02"}', '%nằm trong tháng 05/2038%'), ('{"start": "2038-05-10", "end": "2038-05-09"}', '%từ ngày bắt đầu%'), ('{"start": "2038-13-45", "end": "2038-05-09"}', '%cả ngày%') loop
    perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(jsonb_build_object('10', q::jsonb))), '22023 Ngày chạy:' || r, 'dates ' || q);
  end loop;
  begin perform vm_final_days(date_trunc('month', deal_today() - 1)::date, 'A', deal_today() - 1, deal_today() + 3); r := 'ok'; exception when others then r := sqlstate || ' ' || sqlerrm; end; perform pg_temp.is(r, '22023%đã qua%', 'E04-REQ-23: a first day that is over');
  begin perform vm_final_days(date_trunc('month', deal_today())::date, 'A', deal_today(), deal_today() + 40); r := 'ok'; exception when others then r := sqlstate || ' ' || sqlerrm; end; perform pg_temp.is(r, 'ok', 'today, into another month');
  perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10 || '{"6": {"numbers": null}}')), '22023 Số dự kiến%', 'a Manual PO without numbers'); perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10 || '{"6": {"numbers": {"units": 1}}}')), '22023 Số dự kiến%', 'or with half of them');
  perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10 || jsonb_build_object('6', jsonb_build_object('numbers', pg_temp.nums('{"cm3_deal": null}'))))), '22023 CM3%', 'or a blank one that is not named');
  -- E06-REQ-11
  perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10 || '{"4": {"version": 1}}')), 'PT409%Xem lại danh sách mới%', 'an old version'); perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10) - 0), 'PT409%', 'one is not named'); perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10) || '[{"asin": "B0OTHER", "version": 1}]'), 'PT409%', 'one too many');
  perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10) || (pg_temp.items() -> 0)), '22023 Yêu cầu%', 'one twice'); perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10), p_rev => 99), 'PT409%', 'another rev'); perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10), p_round => 0), 'PT409%', 'another round'); perform pg_temp.is(pg_temp.lock(lead, '{}'), '22023 Yêu cầu%', 'no list');
  perform pg_temp.ok(v = (select jsonb_agg(to_jsonb(t) order by asin) from vm_deal_asins t where month = '2038-05-01') and n = (select count(*) from vm_list_changes where month = '2038-05-01') and (select locked_at is null from vm_lists where month = '2038-05-01'), 'E06-REQ-02: nothing changed, not locked');
  -- the leader opened the step, then the PIC declines, the VM quotes, a date and an event change
  v := pg_temp.items(dates10); n := (select rev from vm_lists where month = '2038-05-01');
  perform pg_temp.is(pg_temp.decide(one, 2, 'decline'), 'ok', 'the PIC declines meanwhile'); perform pg_temp.is(pg_temp.lock(lead, v), 'PT409%', 'a decision since'); perform pg_temp.is(pg_temp.decide(one, 2, 'counter', p_funding => 5), 'ok', 'and counters again');
  v := pg_temp.items(dates10); perform pg_temp.is(pg_temp.quote(lead, jsonb_build_array(pg_temp.line(12, 25, 3))), 'ok', 'round 2'); perform pg_temp.is(pg_temp.lock(lead, v, p_round => 1), 'PT409%', 'a round since');
  select id into ev from deal_events where name = 'Zf Event'; perform pg_temp.is(pg_temp.try(one, format('select save_vm_items(''2038-05-01'', ''event'', %L)', jsonb_build_array(jsonb_build_object('sku', 'ZF01', 'rev', 1, 'event', null)))), 'ok', 'another event');
  perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10), p_rev => n), 'PT409%', 'an event since'); update vm_list_items set event_id = ev where month = '2038-05-01' and sku = 'ZF01';

  -- the lock. 9 has its cost by now but still no selling price; 1 sends numbers that must not replace its own
  was := pg_temp.d(1);
  perform pg_temp.is(pg_temp.lock(mgr, pg_temp.items(dates10 || jsonb_build_object('9', jsonb_build_object('numbers', pg_temp.nums('{"price_now": null, "price_source": null, "uplift_discount": null, "units": null, "units_per_day": 77, "cm3_deal": 1.5, "missing": ["thiếu giá đang bán"]}')),
    '7', jsonb_build_object('numbers', pg_temp.nums('{"cm3_deal": -2}')), '5', jsonb_build_object('numbers', pg_temp.nums('{}') || pg_temp.nocost(), 'warnings', '["Trùng ngày với deal VC: Best Deal"]'::jsonb), '1', jsonb_build_object('numbers', pg_temp.nums('{"units": 5, "cm3_deal": 9}'))))), 'ok', 'locked');
  select * into x from vm_lists where month = '2038-05-01'; perform pg_temp.ok((x.locked_by, x.locked_by_name) = (mgr, 'Zf Mgr') and x.locked_at is not null, 'E06-REQ-02: who and when');
  -- the table of the epic, and E06-REQ-04
  foreach i in array array[1, 5, 6, 7, 9, 10] loop perform pg_temp.ok((pg_temp.d(i)).final = 'run', i || ' runs'); end loop; foreach i in array array[11, 13, 14] loop perform pg_temp.ok((pg_temp.d(i)).final = 'wait' and (pg_temp.d(i)).price is null, i || ' waits'); end loop;
  for i, r in values (2, 'Còn treo lúc khóa'), (3, 'Còn treo lúc khóa'), (12, 'Còn treo lúc khóa'), (8, 'VM chưa báo giá'), (4, 'PIC từ chối') loop perform pg_temp.ok(((pg_temp.d(i)).final, (pg_temp.d(i)).final_reason) = ('skip', r), i || ' does not run: ' || r); end loop;
  -- E06-REQ-03, 05
  d := pg_temp.d(1); perform pg_temp.ok((d.numbers, d.units, d.cm3, d.cm3_reason, d.warnings, d.decided_by_name, d.price, d.funding) = (was.numbers, 100, -1, 'Đẩy tồn', array['CM3 âm'], 'Zf One', 25, 3), '1 as it was accepted');
  perform pg_temp.ok((d.final_pic, d.final_pl, d.event_name, d.event_id, d.gmv, d.total_funding, d.start_date, d.end_date, d.final_by_name) = ('Zf One', 'Zf Line', 'Zf Event', ev, 2500, 300, '2038-05-05', '2038-05-08', 'Zf Mgr') and d.version = was.version + 1, 'PIC, PL, event, GMV, funding, dates, who');
  d := pg_temp.d(6); perform pg_temp.ok((d.price, d.funding, d.total_funding, d.units, d.status, d.cm3_reason, d.warnings) is not distinct from (25, 3, 300, 100, 'counter', null, array['Mốc 30 ngày: chưa có giá Keepa']), 'E06-REQ-05: countered at $24, runs at $25');
  d := pg_temp.d(7); perform pg_temp.ok((d.cm3, d.cm3_reason, d.cm3_reason_auto) = (-2, 'Manual PO', true), 'E06-REQ-05: a loss, the reason is the Manual PO, not the one of before');
  d := pg_temp.d(9); perform pg_temp.ok((d.cm3, d.units, d.gmv, d.numbers ->> 'units_per_day', d.numbers -> 'missing', d.warnings) is not distinct from (1.5, null, null, '10', '["thiếu giá đang bán"]', array['Thiếu giá đang bán, chưa tính được unit', 'Lowest']), 'E06-REQ-03: only what was blank is filled in, the rest says what is missing');
  d := pg_temp.d(5); perform pg_temp.ok((d.cm3, d.cm3_reason, d.numbers -> 'missing', d.warnings[1]) is not distinct from (null, null, '["thiếu cost: FOB"]', 'Trùng ngày với deal VC: Best Deal'), 'no cost: named, no reason made up; the overlap is a label');
  d := pg_temp.d(10); perform pg_temp.ok((d.start_date, d.end_date) = ('2038-05-10', '2038-06-02'), 'E06-REQ-06: the dates chosen in the step'); perform pg_temp.ok((pg_temp.d(12)).final_pic = 'Unassigned', 'a SKU without a PIC');
  select * into x from vm_list_changes where month = '2038-05-01' and action = 'lock'; perform pg_temp.ok((x.new_value - 'items', jsonb_array_length(x.new_value -> 'items'), x.changed_by_name) = ('{"run": 6, "skip": 5, "wait": 3, "round": 2}'::jsonb, 14, 'Zf Mgr'), 'in the history: ' || (x.new_value - 'items')::text);
  perform pg_temp.is(pg_temp.try(one, 'select final_by from vm_deal_asins'), '42501%', 'the email is not readable'); perform pg_temp.is(pg_temp.try(one, 'select locked_by from vm_lists'), '42501%', 'nor that one'); perform pg_temp.is(pg_temp.try(one, 'select final, final_reason, final_at, final_by_name, final_pic, final_pl, event_id, event_name, gmv from vm_deal_asins'), 'ok', 'the rest is');
  -- sales, prices and the PIC of later change nothing: they are values of the row
  update skus set pic = 'Zf Two', main_pl = 'Other' where sku = 'ZF01'; perform pg_temp.ok(((pg_temp.d(1)).final_pic, (pg_temp.d(1)).final_pl) = ('Zf One', 'Zf Line'), 'E06-REQ-03: as it was then'); update skus set pic = 'Zf One' where sku = 'ZF01';

  -- E06-REQ-10, 12: everything of before the lock refuses, for the PIC and for the leader
  perform pg_temp.is(pg_temp.lock(lead, pg_temp.items(dates10)), 'PT409%đã khóa rồi, Zf Mgr khóa%', 'not twice');
  v := (select jsonb_agg(to_jsonb(t) order by asin) from vm_deal_asins t where month = '2038-05-01');
  foreach who in array array[one, lead] loop
    foreach r in array array['accept', 'counter', 'decline'] loop perform pg_temp.is(pg_temp.decide(who, 2, r, p_funding => 6), 'PT409%đã khóa%', who || ' ' || r); end loop;
    for q in values ('select save_vm_items(''2038-05-01'', ''dates'', ''[{"sku": "ZF02", "rev": 1}]'', ''2038-05-11'', ''2038-05-12'')'), ('select save_vm_items(''2038-05-01'', ''event'', ''[{"sku": "ZF02", "rev": 1, "event": null}]'')'),
      ('select save_vm_items(''2038-05-01'', ''add'', ''[{"sku": "ZF02", "rev": 1}]'')'), (format('select fill_vm_cm3(''2038-05-01'', %L)', jsonb_build_array(jsonb_build_object('asin', pg_temp.a(5), 'version', (pg_temp.d(5)).version, 'numbers', pg_temp.nums('{"cm3_deal": -3}'))))) loop
      perform pg_temp.is(pg_temp.try(who, q), 'PT409%đã khóa%', who || ': ' || q);
    end loop;
  end loop;
  for q in values (format('select return_vm_deal(''2038-05-01'', %L, %s, ''x'')', pg_temp.a(1), (pg_temp.d(1)).version)), ('select take_vm_counters(''2038-05-01'')'), ('select reopen_vm_list(''2038-05-01'')') loop perform pg_temp.is(pg_temp.try(lead, q), 'PT409%đã khóa%', q); end loop;
  perform pg_temp.is(pg_temp.quote(lead, jsonb_build_array(pg_temp.line(1, 20, 3))), 'PT409%đã khóa%', 'no other round'); perform pg_temp.is(pg_temp.try(lead, 'select close_vm_list(''2038-05-01'', 1, ''[]'')'), 'PT409%', 'not closed again'); perform pg_temp.is(pg_temp.try(one, 'select mark_vm_done(''2038-05-01'', ''Zf One'', ''{ZF01}'')'), 'PT409%', 'nor reported done');
  perform pg_temp.ok(v = (select jsonb_agg(to_jsonb(t) order by asin) from vm_deal_asins t where month = '2038-05-01'), 'nothing of it changed anything, 5 still runs'); perform pg_temp.is(pg_temp.try('zf.view@yes4all.com', 'select * from vm_quote_lines where month = ''2038-05-01'''), 'ok', 'the rounds can be read');

  -- E06-REQ-14, 16: the final list
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', lead)::text, true); v := take_vm_final('2038-05-01'); perform set_config('request.jwt.claims', '', true);
  perform pg_temp.ok((select array_agg(l ->> 'asin') from jsonb_array_elements(v -> 'lines') l) = array[pg_temp.a(1), pg_temp.a(5), pg_temp.a(6), pg_temp.a(7), pg_temp.a(9), pg_temp.a(10)] and v -> 'lines' -> 2 = '{"asin": "B0ZF000006", "name": "Zf 6", "price": 25, "funding": 3, "start": "2038-05-05", "end": "2038-05-08"}', 'only those that run, six values each');
  perform pg_temp.is(pg_temp.try(mgr, take), 'ok', 'once more'); perform pg_temp.ok((select count(*) = 2 and bool_and(new_value -> 'items' = v -> 'lines') and array_agg(changed_by_name order by id) = array['Zf Lead', 'Zf Mgr'] from vm_list_changes where month = '2038-05-01' and action = 'final_file'), 'two downloads, each with who and its numbers');

  -- E06-REQ-17. 1 runs 05–08/05
  for r in select x2 from unnest(array['{"start_date": "2038-05-08", "end_date": "2038-05-09"}', '{"start_date": "2038-05-01", "end_date": "2038-05-05"}']) x2 loop perform pg_temp.is(pg_temp.vc(one, null, '{"sku": "ZF01"}'::jsonb || r::jsonb), '22023 Trùng ngày với VM deal đã khóa%chỉ leader%', 'a new VC deal on its days'); end loop;
  perform pg_temp.is(pg_temp.vc(one, null, '{"sku": "ZF01", "start_date": "2038-05-05", "end_date": "2038-05-06", "status": "Cancelled"}'), 'ok', 'a Cancelled one does not count'); perform pg_temp.is(pg_temp.vc(one, (select id from deal_plan where sku = 'ZF01'), '{"sku": "ZF01", "start_date": "2038-05-05", "end_date": "2038-05-06", "status": "Live"}'), '22023%đã khóa%', 'until it goes Live');
  perform pg_temp.is(pg_temp.vc(one, null, '{"sku": "ZF02", "start_date": "2038-05-05", "end_date": "2038-05-06"}'), 'ok', 'on the days of one that does not run'); perform pg_temp.is(pg_temp.vc(one, null, '{"sku": "ZF01", "start_date": "2038-05-09", "end_date": "2038-05-12"}'), 'ok', 'the day after');
  -- the one that shared days with the Manual PO before the lock
  perform pg_temp.is(pg_temp.vc(one, id5, '{"start_date": "2038-05-07", "end_date": "2038-05-09", "note": "Ghi chú"}'), 'ok', 'its note'); perform pg_temp.is(pg_temp.vc(one, id5, '{"start_date": "2038-05-07", "end_date": "2038-05-09", "status": "Submitted", "price": 24}'), 'ok', 'its status and price');
  perform pg_temp.is(pg_temp.vc(one, id5, '{"start_date": "2038-05-08", "end_date": "2038-05-10"}'), '22023%đã khóa%', 'to other days it still shares'); perform pg_temp.is(pg_temp.vc(one, id5, '{"sku": "ZF06", "start_date": "2038-05-07", "end_date": "2038-05-09"}'), '22023%đã khóa%', 'to another SKU with a deal there');
  perform pg_temp.is(pg_temp.vc(one, id5, '{"start_date": "2038-05-07", "end_date": "2038-05-09", "status": "Cancelled"}'), 'ok', 'cancelled'); perform pg_temp.is(pg_temp.vc(one, id5, '{"start_date": "2038-05-07", "end_date": "2038-05-09", "status": "New"}'), '22023%đã khóa%', 'and not back');
  perform pg_temp.is(pg_temp.vc(one, id5, '{"start_date": "2038-05-09", "end_date": "2038-05-10", "status": "New"}'), 'ok', 'to days of its own');

  -- E06-REQ-18: the price that came late, on the days of a VC deal, at a loss
  perform pg_temp.is(pg_temp.vc(one, null, '{"sku": "ZF11", "start_date": "2038-05-10", "end_date": "2038-05-11"}'), 'ok', 'a VC deal: 11 does not run yet');
  for q, r in values ('0', 'Giá VM%'), ('25.001', 'Giá VM%'), ('', '%') loop perform pg_temp.is(pg_temp.late(lead, 11, nullif(q, ''), '3', '2038-05-10', '2038-05-12'), '22023 ' || r, 'price ' || q); end loop;
  foreach q in array array['-1', '1000000', '1.234'] loop perform pg_temp.is(pg_temp.late(lead, 11, '25', q, '2038-05-10', '2038-05-12'), '22023 Funding%', 'funding ' || q); end loop;
  perform pg_temp.is(pg_temp.late(lead, 11, '25', '3', null, null), '22023 Ngày chạy%', 'no dates'); perform pg_temp.is(pg_temp.late(lead, 11, '25', '3', '2038-06-01', '2038-06-02'), '22023%nằm trong tháng%', 'another month'); perform pg_temp.is(pg_temp.late(lead, 11, '25', '3', '2038-05-10', '2038-05-12', p_version => 1), 'PT409%', 'something old');
  perform pg_temp.is(pg_temp.late(lead, 11, '25', '3', '2038-05-10', '2038-05-12', '{"units": null}'), '22023 Unit%', 'the numbers are checked'); perform pg_temp.is(pg_temp.late(lead, 5, '20', '3', '2038-05-10', '2038-05-12'), '22023%không còn chờ giá%', 'only one that waits');
  perform pg_temp.is(pg_temp.late(lead, 11, '25.50', '3', '2038-05-10', '2038-05-12', '{"cm3_deal": -4}'), 'ok', 'priced late'); d := pg_temp.d(11);
  perform pg_temp.ok((d.final, d.price, d.funding, d.start_date, d.end_date, d.cm3, d.cm3_reason, d.units, d.gmv, d.total_funding, d.warnings, d.final_pic, d.final_by_name) = ('run', 25.5, 3, '2038-05-10', '2038-05-12', -4, 'Manual PO', 100, 2550, 300, array['Trùng ngày với deal VC'], 'Zf One', 'Zf Lead'), 'it runs, with its numbers, the reason and the warning');
  perform pg_temp.is(pg_temp.late(lead, 11, '20', '3', '2038-05-10', '2038-05-12'), '22023%không còn chờ giá%', 'not twice'); perform pg_temp.ok((select (old_value ->> 'final', new_value ->> 'final', new_value ->> 'price', sku) = ('wait', 'run', '25.5', 'ZF11') from vm_list_changes where month = '2038-05-01' and action = 'late'), 'in the history');
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', lead)::text, true); v := take_vm_final('2038-05-01'); perform set_config('request.jwt.claims', '', true); perform pg_temp.ok(jsonb_array_length(v -> 'lines') = 7 and v::text like '%25.5%', 'and in the next file');

  -- E06-REQ-19
  foreach r in array array['', E' \n'] loop perform pg_temp.is(pg_temp.try(lead, format('select drop_vm_late(''2038-05-01'', %L, %s, %L)', pg_temp.a(13), (pg_temp.d(13)).version, r)), '22023 Lý do%', 'no reason'); end loop;
  perform pg_temp.is(pg_temp.try(mgr, format('select drop_vm_late(''2038-05-01'', %L, %s, '' VM hủy PO '')', pg_temp.a(13), (pg_temp.d(13)).version)), 'ok', 'dropped'); d := pg_temp.d(13); perform pg_temp.ok((d.final, d.final_reason, d.final_by_name, d.gmv) is not distinct from ('skip', 'VM hủy PO', 'Zf Mgr', null), 'with the reason'); perform pg_temp.ok((pg_temp.d(14)).final = 'wait', 'the other one still waits');
  perform pg_temp.is(pg_temp.late(lead, 13, '25', '3', '2038-05-10', '2038-05-12'), '22023%không còn chờ giá%', 'and is over');

  -- a month that is over: only "Không chạy"
  insert into vm_lists (month, status, opened_by, close_no, closed_at, round_no, locked_at) values ('2020-01-01', 'closed', 'x', 1, now(), 1, now()); insert into vm_deal_asins (month, asin, sku, manual_po, final) values ('2020-01-01', pg_temp.a(1), 'ZF01', true, 'wait');
  perform pg_temp.is(pg_temp.try(lead, format('select price_vm_late(''2020-01-01'', %L, 1, 25, 3, ''2020-01-05'', ''2020-01-06'', %L)', pg_temp.a(1), pg_temp.nums('{}'))), '22023%đã hết%Không chạy%', 'E06-REQ-18: the month is over'); perform pg_temp.is(pg_temp.try(lead, format('select drop_vm_late(''2020-01-01'', %L, 1, ''Hết tháng'')', pg_temp.a(1))), 'ok', 'it can be dropped');
  perform pg_temp.is(pg_temp.try(lead, 'select take_vm_final(''2020-01-01'')'), '22023%không có ASIN nào sẽ chạy%', 'no empty file'); perform pg_temp.is(pg_temp.try(lead, 'select take_vm_final(null)'), '22023%', 'no month');
  -- a running Manual PO: a first day that is past does not stop the lock (E06-REQ-09), and another month is not touched
  update vm_lists set round_no = 1 where month = '2038-06-01'; insert into vm_deal_asins (month, asin, sku, status, price, funding, price_round, manual_po) values ('2038-06-01', pg_temp.a(1), 'ZF01', 'pending', 20, 1, 1, true); insert into vm_list_items (month, sku, start_date, end_date, updated_by) values ('2038-06-01', 'ZF01', deal_today() - 1, deal_today() + 3, 'x');
  perform pg_temp.is(pg_temp.try(lead, format('select lock_vm_month(''2038-06-01'', 0, 1, %L)', jsonb_build_array(jsonb_build_object('asin', pg_temp.a(1), 'version', 1, 'numbers', pg_temp.nums('{}'), 'warnings', '[]'::jsonb)))), 'ok', 'E06-REQ-09'); perform pg_temp.ok((select final = 'run' and start_date = deal_today() - 1 from vm_deal_asins where month = '2038-06-01'), 'runs on its days');
end $$;
rollback;
select 'all checks passed' result;
