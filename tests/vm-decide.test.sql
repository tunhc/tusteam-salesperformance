-- Tests of the PIC's decision in supabase_vm_quote.sql (decide_vm_deal, answer_vm_deal, fill_vm_cm3, dates of quoted ASINs, no VC deal on the same days). TEST DATABASE ONLY.
-- Run supabase_deal_plan.sql, supabase_vm_list.sql and supabase_vm_quote.sql on it first.
--   supabase db query --remote=<test project ref> -f tests/vm-decide.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people, SKUs, numbers and the month 01/2038.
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
insert into team_members (username, display_name, pic_name, role) values ('zd.lead', 'Zd Lead', null, 'leader'), ('zd.mgr', 'Zd Mgr', null, 'manager'), ('zd.one', 'Zd One', 'Zd One', 'pic'), ('zd.two', 'Zd Two', 'Zd Two', 'pic'), ('zd.view', 'Zd View', 'Zd One', 'viewer');
insert into guest_accounts (email) values ('zd.guest@example.com');
insert into skus (sku, product_name, asin, main_pl, pic, lifecycle, channel) select 'ZD' || lpad(i::text, 2, '0'), 'Zd ' || i, 'B0ZD0000' || lpad(i::text, 2, '0'), 'Zd Line', 'Zd One', 'Normal', 'DI' from generate_series(1, 9) i;
insert into vm_lists (month, status, opened_by, close_no, closed_at) values ('2038-01-01', 'closed', 'x', 1, now());
insert into vm_list_lines (month, close_no, sku, asin, product_name, pic, added, why, y4a, amz, inc, ams) select '2038-01-01', 1, sku, asin, product_name, pic, false, 'over', 300, 0, 0, 10 from skus where sku between 'ZD01' and 'ZD08';
insert into deal_events (name, start_date, end_date, updated_by) values ('Zd Event', '2038-01-05', '2038-01-15', 'x');

create function pg_temp.a(i int) returns text language sql immutable as $$ select 'B0ZD0000' || lpad(i::text, 2, '0') $$;
create function pg_temp.d(i int) returns vm_deal_asins language sql volatile as $$ select * from vm_deal_asins where month = '2038-01-01' and asin = pg_temp.a(i) $$;
create function pg_temp.rev(i int) returns int language sql volatile as $$ select coalesce((select rev from vm_list_items where month = '2038-01-01' and sku = 'ZD' || lpad(i::text, 2, '0')), 0) $$;
-- not worked out, only plausible. {"units": null} fits an ASIN without dates
create function pg_temp.nums(p jsonb) returns jsonb language sql as $$
  select jsonb_build_object('units_per_day', 10, 'units_from', '2037-12-01', 'units_to', '2037-12-15', 'price_now', 30, 'price_source', 'Buy Box (Keepa)', 'ads_rate', .07, 'lane', 'DI', 'normal_price', 30,
    'cm3_normal', 3.04, 'cm3_deal', .29, 'max_funding', 1.76, 'uplift_discount', 1.1, 'uplift_type', 1.2, 'units', 100, 'missing', '[]'::jsonb) || p $$;
create function pg_temp.nocost() returns jsonb language sql as $$ select '{"cm3_deal": null, "cm3_normal": null, "normal_price": null, "max_funding": null, "lane": null, "missing": ["thiếu cost: FOB"]}'::jsonb $$;
create function pg_temp.decide(p_who text, i int, p_action text, p_nums jsonb default '{}', p_note text default null, p_price numeric default null, p_funding numeric default null, p_version int default null, p_warnings jsonb default '["CM3 âm"]') returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select decide_vm_deal(''2038-01-01'', %L, %s, %L, %L, %L, %L, %L, %L)', pg_temp.a(i), coalesce(p_version, (pg_temp.d(i)).version), p_action, pg_temp.nums(p_nums), p_warnings, p_note, p_price, p_funding)) $$;
create function pg_temp.dates(p_who text, i int, p_from text, p_to text, p_nums jsonb default '{}', p_reason text default null, p_version int default null) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_vm_items(''2038-01-01'', ''dates'', %L, %L, %L)', jsonb_build_array(jsonb_build_object('sku', 'ZD' || lpad(i::text, 2, '0'), 'rev', pg_temp.rev(i), 'reason', p_reason,
    'deals', jsonb_build_array(jsonb_build_object('asin', pg_temp.a(i), 'version', coalesce(p_version, (pg_temp.d(i)).version), 'numbers', pg_temp.nums(p_nums), 'warnings', '[]'::jsonb)))), p_from, p_to)) $$;
-- the answer with the dates in one save
create function pg_temp.answer(p_who text, i int, p_action text, p_from date, p_to date, p_nums jsonb default '{}', p_price numeric default null, p_funding numeric default null, p_version int default null) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select answer_vm_deal(''2038-01-01'', %L, %s, %L, %L, ''[]'', null, %L, %L, %L, true, %L, %L)', pg_temp.a(i), coalesce(p_version, (pg_temp.d(i)).version), p_action, pg_temp.nums(p_nums), p_price, p_funding,
    jsonb_build_object('sku', 'ZD' || lpad(i::text, 2, '0'), 'rev', pg_temp.rev(i), 'deals', jsonb_build_array(jsonb_build_object('asin', pg_temp.a(i), 'version', coalesce(p_version, (pg_temp.d(i)).version), 'numbers', pg_temp.nums(p_nums), 'warnings', '[]'::jsonb))), p_from, p_to)) $$;
create function pg_temp.vc(p_who text, p_id bigint, i int, p_from text, p_to text, p_status text default 'New') returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_deal(%L, %L, %L, %L)', p_id, (select version from deal_plan where id = p_id), jsonb_build_object('sku', 'ZD' || lpad(i::text, 2, '0'), 'type', 'Best Deal', 'start_date', p_from, 'end_date', p_to, 'price', 25, 'funding', 1, 'status', p_status), pg_temp.nums('{}'))) $$;
create function pg_temp.quote(p_lines jsonb) returns text language sql volatile as $$
  select pg_temp.try('zd.lead@yes4all.com', format('select save_vm_quote(''2038-01-01'', 1, %s, ''vm.xlsx'', %L)', (select round_no from vm_lists where month = '2038-01-01'), p_lines)) $$;
create function pg_temp.line(i int, p_price numeric, p_funding numeric, p_po boolean default null) returns jsonb language sql as $$ select jsonb_build_object('asin', pg_temp.a(i), 'price', p_price, 'funding', p_funding, 'manual_po', p_po) $$;

do $$
declare lead text := 'zd.lead@yes4all.com'; mgr text := 'zd.mgr@yes4all.com'; one text := 'zd.one@yes4all.com'; who text; r text; x record; v jsonb; n int; vc bigint; e bigint; d vm_deal_asins; yesterday date := deal_today() - 1; ev bigint := (select id from deal_events where name = 'Zd Event');
begin
  -- 1 to 7 have a price ($25 / $3), 6 with a Manual PO, 8 none, 9 the VM added
  perform pg_temp.is(pg_temp.quote((select jsonb_agg(pg_temp.line(i, case when i <> 8 then 25 end, case when i <> 8 then 3 end, case when i = 6 then true end)) from generate_series(1, 9) i)), 'ok', 'round 1');

  -- E05-REQ-34: who
  foreach who in array array['zd.two@yes4all.com', 'zd.view@yes4all.com', 'zd.guest@example.com', 'nobody@example.com', 'anon'] loop
    foreach r in array array['accept', 'counter', 'decline'] loop perform pg_temp.is(pg_temp.decide(who, 1, r, '{"units": null}', p_price => 24), '42501%', who || ' cannot ' || r); end loop;
    perform pg_temp.is(pg_temp.dates(who, 1, '2038-01-05', '2038-01-10'), '42501%', who || ' cannot choose dates');
    perform pg_temp.is(pg_temp.try(who, 'select fill_vm_cm3(''2038-01-01'', ''[{"asin": "B0ZD000001", "version": 2}]'')'), '42501%', who || ' cannot fill');
  end loop;
  -- E05-REQ-37: no price, no decision, but dates and event
  foreach r in array array['accept', 'counter', 'decline'] loop perform pg_temp.is(pg_temp.decide(one, 8, r, '{"units": null}', p_price => 24), '22023%chưa có giá VM%', 'no price: ' || r); end loop;
  perform pg_temp.is(pg_temp.dates(one, 8, '2038-01-05', '2038-01-10'), 'ok', 'no price: dates');
  perform pg_temp.ok((pg_temp.d(8)).status = 'waiting' and (select start_date = '2038-01-05' from vm_list_items where month = '2038-01-01' and sku = 'ZD08'), 'they are stored');

  -- E05-REQ-23: dates before accepting
  perform pg_temp.is(pg_temp.decide(one, 1, 'accept', '{"units": null}'), '22023 Ngày chạy: chưa chọn%', 'no dates');
  insert into vm_list_items (month, sku, start_date, end_date, updated_by) values ('2038-01-01', 'ZD01', yesterday, yesterday + 5, 'x');
  perform pg_temp.is(pg_temp.decide(one, 1, 'accept'), '22023 Ngày chạy: ngày bắt đầu%đã qua%', 'the first day was yesterday');
  -- wrong month, wrong order (E04-REQ-23)
  perform pg_temp.is(pg_temp.dates(one, 1, '2038-02-01', '2038-02-03'), '22023 Ngày bắt đầu phải nằm trong tháng%', 'outside the month');
  perform pg_temp.is(pg_temp.dates(one, 1, '2038-01-05', '2038-01-10'), 'ok', 'dates'); perform pg_temp.ok((pg_temp.d(1)).status = 'pending' and (pg_temp.d(1)).numbers is null, 'no decision by it');
  -- the numbers must say what is missing
  for x in select * from (values ('{"units": null}'::jsonb, 'Unit: để trống%'), ('{"cm3_deal": null}', 'CM3: để trống%'), ('{"missing": ["thiếu cost: FOB"]}', 'CM3: đã có số%'), ('{"units": -1}', 'Số dự kiến%'), ('{"cm3_deal": "1"}', 'Số dự kiến%')) t(p, why) loop
    perform pg_temp.is(pg_temp.decide(one, 1, 'accept', x.p), '22023 ' || x.why, 'refused: ' || x.p::text); end loop;
  perform pg_temp.is(pg_temp.decide(one, 1, 'sell'), '22023%', 'unknown action'); perform pg_temp.is(pg_temp.decide(one, 1, 'accept', p_warnings => '"x"'), '22023 Cảnh báo%', 'warnings');
  perform pg_temp.ok((pg_temp.d(1)).status = 'pending' and (pg_temp.d(1)).decided_at is null, 'nothing of it was stored');

  -- E05-REQ-24: negative CM3
  perform pg_temp.is(pg_temp.decide(one, 1, 'accept', '{"cm3_deal": -1}', ' '), '22023 Lý do:%', 'negative without a reason');
  perform pg_temp.is(pg_temp.decide(one, 1, 'accept', '{"cm3_deal": -1}', 'Xả hàng'), 'ok', 'with a reason');
  d := pg_temp.d(1);
  -- E05-REQ-35: what is stored
  perform pg_temp.ok((d.status, d.cm3, d.cm3_reason, d.cm3_reason_auto, d.decided_round, d.start_date, d.end_date, d.units, d.total_funding, d.warnings, d.decided_by, d.decided_by_name) = ('accepted', -1, 'Xả hàng', false, 1, '2038-01-05'::date, '2038-01-10'::date, 100, 300, array['CM3 âm'], one, 'Zd One')
    and d.decided_at is not null and d.numbers ->> 'units_per_day' = '10', 'round, dates, CM3, units, total funding, warnings, who and when');
  perform pg_temp.is(pg_temp.dates(one, 6, '2038-01-05', '2038-01-10'), 'ok', 'dates of the Manual PO'); perform pg_temp.is(pg_temp.decide(one, 6, 'accept', '{"cm3_deal": -1}'), 'ok', 'Manual PO: no reason asked');
  perform pg_temp.ok(((pg_temp.d(6)).cm3_reason, (pg_temp.d(6)).cm3_reason_auto) = ('Manual PO', true), 'the dashboard wrote it');
  -- cost, price and sales change: the stored numbers do not
  update skus set product_name = 'Other' where sku = 'ZD01'; perform pg_temp.ok((pg_temp.d(1)).numbers = d.numbers, 'as decided');

  -- E05-REQ-22: other dates, the decision stays, new numbers
  perform pg_temp.is(pg_temp.dates(one, 1, '2038-01-12', '2038-01-17', '{"cm3_deal": -1.5, "units": 77}'), 'ok', 'other dates, the reason is there');
  d := pg_temp.d(1); perform pg_temp.ok((d.status, d.start_date, d.end_date, d.units, d.total_funding, d.cm3, d.cm3_reason) = ('accepted', '2038-01-12'::date, '2038-01-17'::date, 77, 231, -1.5, 'Xả hàng'), 'still accepted, with the numbers of the new dates');
  perform pg_temp.is(pg_temp.dates(one, 1, null, null, '{"units": null}'), '22023 Ngày chạy: %không bỏ trống%', 'E05-REQ-23: accepted needs its dates');
  perform pg_temp.is(pg_temp.dates(one, 2, '2038-01-05', '2038-01-10'), 'ok', 'dates of 2'); perform pg_temp.is(pg_temp.decide(one, 2, 'accept'), 'ok', '2 accepted'); perform pg_temp.ok((pg_temp.d(2)).cm3_reason is null, 'no reason needed');
  perform pg_temp.is(pg_temp.dates(one, 2, '2038-01-12', '2038-01-17', '{"cm3_deal": -0.5}'), '22023 Lý do:%', 'negative on the new dates');
  perform pg_temp.ok((select start_date = '2038-01-05' from vm_list_items where month = '2038-01-01' and sku = 'ZD02') and (pg_temp.d(2)).start_date = '2038-01-05', 'neither the dates nor the numbers changed');
  perform pg_temp.is(pg_temp.dates(one, 2, '2038-01-12', '2038-01-17', '{"cm3_deal": -0.5}', 'Đẩy tồn'), 'ok', 'with a reason in the same save'); perform pg_temp.ok(((pg_temp.d(2)).cm3_reason, (pg_temp.d(2)).start_date) = ('Đẩy tồn', '2038-01-12'::date), 'stored');
  -- a deal that runs already: only its last day
  update vm_list_items set start_date = yesterday, end_date = yesterday + 5 where month = '2038-01-01' and sku = 'ZD02'; update vm_deal_asins set start_date = yesterday, end_date = yesterday + 5 where month = '2038-01-01' and asin = pg_temp.a(2);
  update vm_list_items set start_date = date_trunc('month', yesterday), end_date = yesterday + 5 where month = '2038-01-01' and sku = 'ZD03';
  perform pg_temp.ok(pg_temp.try(one, format('select save_vm_items(''2038-01-01'', ''dates'', %L, %L, %L)', jsonb_build_array(jsonb_build_object('sku', 'ZD02', 'rev', pg_temp.rev(2))), yesterday, yesterday + 9)) like '22023 Ngày bắt đầu phải nằm trong tháng%', 'the month still counts');
  insert into vm_lists (month, status, opened_by) values (date_trunc('month', yesterday)::date, 'open', 'x') on conflict do nothing;
  insert into vm_list_items (month, sku, start_date, end_date, updated_by) values (date_trunc('month', yesterday)::date, 'ZD04', yesterday, yesterday + 5, 'x');
  r := pg_temp.try(one, format('select save_vm_items(%L, ''dates'', ''[{"sku": "ZD04", "rev": 1}]'', %L, %L)', date_trunc('month', yesterday)::date, yesterday, yesterday + 9)); perform pg_temp.is(r, 'ok', 'the last day of a deal that has started');
  r := pg_temp.try(one, format('select save_vm_items(%L, ''dates'', ''[{"sku": "ZD05", "rev": 0}]'', %L, %L)', date_trunc('month', yesterday)::date, yesterday, yesterday + 9)); perform pg_temp.is(r, '22023 Ngày bắt đầu%đã qua%', 'a first day in the past is still refused for another one');
  perform pg_temp.is(pg_temp.dates(one, 2, '2038-01-12', '2038-01-17', '{}'), 'ok', '2 back in the month'); perform pg_temp.ok((pg_temp.d(2)).cm3_reason is null, 'no reason once CM3 is not negative');

  -- E05-REQ-27: counter
  perform pg_temp.is(pg_temp.decide(one, 3, 'counter', '{"units": null}', p_funding => 5, p_note => 'Xin thêm'), 'ok', 'funding only, without dates');
  d := pg_temp.d(3); perform pg_temp.ok((d.status, d.ask_price, d.ask_funding, d.pic_note, d.units is null, d.total_funding is null, d.price, d.funding) = ('counter', 25, 5, 'Xin thêm', true, true, 25, 3), '$25 / $5, the quote of the VM stays');
  perform pg_temp.is(pg_temp.dates(one, 3, '2038-01-05', '2038-01-06', '{"units": 10}'), 'ok', 'then dates'); perform pg_temp.ok((pg_temp.d(3)).total_funding = 50 and (pg_temp.d(3)).status = 'counter', 'total at the funding asked for');
  perform pg_temp.is(pg_temp.decide(one, 3, 'counter', p_price => 24, p_funding => 4), 'ok', 'both'); perform pg_temp.ok(((pg_temp.d(3)).ask_price, (pg_temp.d(3)).ask_funding, (pg_temp.d(3)).pic_note is null) = (24, 4, true), '$24 / $4');
  for x in select * from (values (25, 3, '%bằng số của VM%'), (null, null, '%bằng số của VM%'), (25, 30, 'Funding đề nghị%'), (null, 25.01, 'Funding đề nghị%'), (null, -1, 'Funding đề nghị%'), (0, 0, 'Giá đề nghị%'), (24.001, null, 'Giá đề nghị%'), (null, 'NaN'::numeric, 'Funding đề nghị%')) t(p, f, why) loop
    perform pg_temp.is(pg_temp.decide(one, 3, 'counter', p_price => x.p, p_funding => x.f), '22023 ' || x.why, format('refused: %s / %s', x.p, x.f)); end loop;
  update vm_deal_asins set funding = 30 where month = '2038-01-01' and asin = pg_temp.a(3); perform pg_temp.is(pg_temp.decide(one, 3, 'counter', p_price => 24), 'ok', 'the VM quoted a funding above the price: another price is still possible');
  update vm_deal_asins set funding = 3 where month = '2038-01-01' and asin = pg_temp.a(3); perform pg_temp.is(pg_temp.decide(one, 3, 'counter', p_price => 24, p_funding => 4), 'ok', 'back');

  -- E05-REQ-29: decline
  perform pg_temp.is(pg_temp.decide(mgr, 4, 'decline', '{"units": null}'), 'ok', 'a manager declines, no reason needed'); perform pg_temp.ok((pg_temp.d(4)).status = 'declined', 'declined');
  perform pg_temp.is(pg_temp.decide(lead, 6, 'decline'), '22023%Manual PO%', 'not with a Manual PO'); perform pg_temp.ok((pg_temp.d(6)).status = 'accepted', 'as it was');
  perform pg_temp.is(pg_temp.decide(one, 6, 'counter', p_funding => 5), 'ok', 'a counter is possible');
  perform pg_temp.is(pg_temp.quote(jsonb_build_array(pg_temp.line(4, null, null, true))), 'ok', 'round 2: a Manual PO for a declined one'); perform pg_temp.ok((pg_temp.d(4)).status = 'pending', 'back to the PIC');

  -- E05-REQ-39: decided on something old
  n := (pg_temp.d(5)).version; perform pg_temp.is(pg_temp.dates(one, 5, '2038-01-05', '2038-01-08'), 'ok', 'dates of 5');
  perform pg_temp.is(pg_temp.decide(one, 5, 'accept', p_version => n), 'PT409%Mở lại ASIN%', 'the dates changed');
  n := (pg_temp.d(5)).version; perform pg_temp.is(pg_temp.quote(jsonb_build_array(pg_temp.line(5, 24, 3))), 'ok', 'round 3'); perform pg_temp.is(pg_temp.decide(one, 5, 'accept', p_version => n), 'PT409%', 'a new round');
  n := (pg_temp.d(5)).version; perform pg_temp.is(pg_temp.quote(jsonb_build_array(pg_temp.line(5, 24, 3))), 'ok', 'round 4, same price'); perform pg_temp.is(pg_temp.decide(one, 5, 'decline', p_version => n), 'PT409%', 'also with the same price');
  n := (pg_temp.d(5)).version; perform pg_temp.is(pg_temp.decide(lead, 5, 'decline'), 'ok', 'the leader decides'); perform pg_temp.is(pg_temp.decide(one, 5, 'accept', p_version => n), 'PT409%', 'the PIC a moment later');
  perform pg_temp.is(pg_temp.dates(one, 5, '2038-01-06', '2038-01-08', p_version => n), 'PT409%', 'dates, on an old decision');

  -- E05-REQ-30: a Vendor Central deal on the same days
  perform pg_temp.is(pg_temp.vc(one, null, 5, '2038-01-08', '2038-01-12'), 'ok', 'VC 08–12/01'); vc := (select id from deal_plan where sku = 'ZD05');
  perform pg_temp.is(pg_temp.decide(one, 5, 'accept'), '22023 Trùng ngày với deal VC: Best Deal 08/01/2038–12/01/2038%', 'the last day is shared');
  update deal_plan set status = 'Rejected' where id = vc; perform pg_temp.ok(vm_deal_clash('ZD05', '2038-01-08', '2038-01-08') is null, 'a rejected one does not count'); update deal_plan set status = 'Cancelled' where id = vc; perform pg_temp.ok(vm_deal_clash('ZD05', '2038-01-08', '2038-01-08') is null, 'nor a cancelled one');
  update deal_plan set status = 'New', removed_at = now() where id = vc; perform pg_temp.ok(vm_deal_clash('ZD05', '2038-01-08', '2038-01-08') is null, 'nor a removed one'); update deal_plan set removed_at = null where id = vc;
  perform pg_temp.is(pg_temp.vc(one, vc, 5, '2038-01-09', '2038-01-12'), 'ok', 'moved to 09/01'); perform pg_temp.is(pg_temp.decide(one, 5, 'accept'), 'ok', 'now it can be accepted');
  perform pg_temp.is(pg_temp.dates(one, 5, '2038-01-05', '2038-01-09'), '22023%trùng ngày với deal VC: Best Deal 09/01/2038%', 'an accepted one is not moved onto it');
  perform pg_temp.is(pg_temp.vc(one, null, 6, '2038-01-10', '2038-01-20'), 'ok', 'VC on the days of the Manual PO'); perform pg_temp.is(pg_temp.decide(one, 6, 'accept'), '22023 Trùng ngày%', 'a Manual PO too'); perform pg_temp.is(pg_temp.dates(one, 6, '2038-01-05', '2038-01-11'), 'ok', 'one not accepted can be moved there');
  -- E05-REQ-31: the other way round. 5 runs 05–08/01
  perform pg_temp.is(pg_temp.vc(lead, null, 5, '2038-01-08', '2038-01-08'), '22023 Trùng ngày với VM deal đã đồng ý của SKU ZD05: 05/01/2038–08/01/2038%', 'a new VC deal'); perform pg_temp.is(pg_temp.vc(one, vc, 5, '2038-01-08', '2038-01-12'), '22023 Trùng ngày%', 'nor moved there');
  perform pg_temp.is(pg_temp.vc(one, vc, 5, '2038-01-08', '2038-01-12', 'Cancelled'), 'ok', 'cancelled may'); perform pg_temp.is(pg_temp.vc(one, vc, 5, '2038-01-08', '2038-01-12', 'Live'), '22023 Trùng ngày%', 'but not back to Live');
  perform pg_temp.is(pg_temp.vc(one, null, 5, '2038-01-09', '2038-01-20'), 'ok', 'the day after'); perform pg_temp.is(pg_temp.vc(one, null, 5, '2038-01-10', '2038-01-20'), 'ok', 'two VC deals still may'); perform pg_temp.is(pg_temp.vc(one, null, 3, '2038-01-05', '2038-01-06'), 'ok', 'a counter does not block');

  -- E05-REQ-33: change of mind
  perform pg_temp.is(pg_temp.decide(one, 5, 'counter', p_funding => 4), 'ok', 'accepted → counter'); perform pg_temp.is(pg_temp.decide(one, 5, 'decline', p_note => 'Hết hàng'), 'ok', '→ declined'); perform pg_temp.ok(((pg_temp.d(5)).status, (pg_temp.d(5)).pic_note, (pg_temp.d(5)).ask_price is null) = ('declined', 'Hết hàng', true), 'the last one counts');
  perform pg_temp.ok((select array_agg(action order by id) = array['dates', 'decline', 'accept', 'counter', 'decline'] from vm_list_changes where month = '2038-01-01' and sku = 'ZD05'), 'all in the history');
  select old_value, new_value, changed_by_name into x from vm_list_changes where month = '2038-01-01' and sku = 'ZD05' and action = 'counter';
  perform pg_temp.ok((x.old_value ->> 'status', x.new_value ->> 'status', x.new_value ->> 'ask_funding', x.new_value ->> 'price', x.new_value ->> 'round', x.new_value ->> 'start', x.changed_by_name) = ('accepted', 'counter', '4', '24', '4', '2038-01-05', 'Zd One') and (x.new_value -> 'numbers' ->> 'units')::int = 100, 'with what it was and the numbers');

  -- E05-REQ-25, 26: no cost
  perform pg_temp.is(pg_temp.dates(one, 7, '2038-01-05', '2038-01-10'), 'ok', 'dates of 7'); perform pg_temp.is(pg_temp.dates(one, 9, '2038-01-05', '2038-01-10'), 'ok', 'E05-REQ-22: dates of one the VM added'); perform pg_temp.is(pg_temp.dates(one, 4, '2038-01-05', '2038-01-10'), 'ok', 'dates of 4');
  foreach n in array array[7, 9, 4] loop perform pg_temp.is(pg_temp.decide(one, n, 'accept', pg_temp.nocost(), p_warnings => '["Thiếu cost: FOB", "Thiếu 5 unit"]'), 'ok', n || ' accepted without a cost'); perform pg_temp.ok((pg_temp.d(n)).cm3 is null and (pg_temp.d(n)).status = 'accepted', 'no CM3'); end loop;
  v := (select jsonb_agg(jsonb_build_object('asin', pg_temp.a(i), 'version', (pg_temp.d(i)).version, 'numbers', pg_temp.nums(jsonb_build_object('cm3_deal', case when i = 9 then 2 else -1 end, 'units', 999)))) from unnest(array[7, 9, 4]) i);
  perform pg_temp.is(pg_temp.try(lead, format('select fill_vm_cm3(''2038-01-01'', %L)', jsonb_build_array(v -> 0 || '{"version": 1}'))), 'ok', 'an old version'); perform pg_temp.ok((pg_temp.d(7)).cm3 is null, 'is left out');
  perform pg_temp.is(pg_temp.try(one, format('select fill_vm_cm3(''2038-01-01'', %L)', v)), 'ok', 'the cost is there now');
  perform pg_temp.ok(((pg_temp.d(7)).status, (pg_temp.d(7)).needs_reason, (pg_temp.d(7)).cm3) = ('pending', true, -1), 'negative: back to the PIC, needs a reason');
  perform pg_temp.ok(((pg_temp.d(9)).status, (pg_temp.d(9)).cm3, (pg_temp.d(9)).units, (pg_temp.d(9)).numbers -> 'missing', (pg_temp.d(9)).warnings) = ('accepted', 2, 100, '[]'::jsonb, array['Thiếu 5 unit']), 'positive: stays, only the CM3 is new');
  perform pg_temp.ok(((pg_temp.d(4)).status, (pg_temp.d(4)).cm3_reason, (pg_temp.d(4)).cm3_reason_auto) = ('accepted', 'Manual PO', true), 'Manual PO: stays');
  perform pg_temp.is(pg_temp.decide(one, 7, 'accept', '{"cm3_deal": -1}', 'Giữ hạng'), 'ok', 'accepted again with a reason'); perform pg_temp.ok(not (pg_temp.d(7)).needs_reason, 'nothing more needed');

  -- the cost came after the first day: accepted again on the same days with a reason, not on other past days
  update vm_deal_asins set status = 'pending', needs_reason = true, cm3 = -1, cm3_reason = null, start_date = yesterday, end_date = yesterday + 5 where month = '2038-01-01' and asin = pg_temp.a(7);
  update vm_list_items set start_date = yesterday - 1, end_date = yesterday + 5 where month = '2038-01-01' and sku = 'ZD07'; perform pg_temp.is(pg_temp.decide(one, 7, 'accept', '{"cm3_deal": -1}', 'Giữ hạng'), '22023 Ngày chạy: ngày bắt đầu%', 'other days');
  update vm_list_items set start_date = yesterday where month = '2038-01-01' and sku = 'ZD07'; perform pg_temp.is(pg_temp.decide(one, 7, 'accept', '{"cm3_deal": -1}'), '22023 Lý do:%', 'still needs the reason');
  perform pg_temp.is(pg_temp.decide(one, 7, 'accept', '{"cm3_deal": -1}', 'Giữ hạng'), 'ok', 'the days it runs on'); perform pg_temp.is(pg_temp.decide(one, 7, 'accept', '{"cm3_deal": -1}', 'Giữ hạng'), '22023 Ngày chạy: ngày bắt đầu%', 'only that once');
  -- a note with a profit is kept
  perform pg_temp.is(pg_temp.decide(one, 2, 'accept', p_note => 'Đẩy hạng'), 'ok', 'accepted with a note'); perform pg_temp.ok(((pg_temp.d(2)).pic_note, (pg_temp.d(2)).cm3_reason is null) = ('Đẩy hạng', true), 'the note is there');

  -- E05-REQ-38: an event of an ASIN the VM added
  perform pg_temp.is(pg_temp.try(one, format('select save_vm_items(''2038-01-01'', ''event'', ''[{"sku": "ZD09", "rev": %s, "event": %s}]'')', pg_temp.rev(9), ev)), 'ok', 'an event for it');
  perform pg_temp.is(pg_temp.try(lead, format('select delete_deal_event(%s, 1)', ev)), '22023 Còn 1 ASIN VM tự thêm tháng 01/2038 đang gắn%', 'it cannot be deleted');
  perform pg_temp.is(pg_temp.try(one, format('select save_vm_items(''2038-01-01'', ''event'', ''[{"sku": "ZD08", "rev": %s, "event": %s}]'')', pg_temp.rev(8), ev)), 'ok', 'and for one of the list'); perform pg_temp.is(pg_temp.try(lead, format('select delete_deal_event(%s, 1)', ev)), '22023 Còn 1 ASIN trong danh sách VM tháng 01/2038, 1 ASIN VM tự thêm%', 'both counted once');
  -- a SKU the PIC had removed, quoted all the same
  update vm_list_items set event_id = null where event_id = ev; update vm_list_items set removed = true, event_id = ev where month = '2038-01-01' and sku = 'ZD09';
  perform pg_temp.is(pg_temp.try(lead, format('select delete_deal_event(%s, 1)', ev)), '22023 Còn 1 ASIN VM tự thêm%', 'its event cannot be deleted'); perform pg_temp.is(pg_temp.dates(one, 9, '2038-01-06', '2038-01-10', '{"cm3_deal": 2}'), 'ok', 'it can have dates');
  perform pg_temp.ok((select not removed and start_date = '2038-01-06' from vm_list_items where month = '2038-01-01' and sku = 'ZD09'), 'stored');
  update vm_list_items set event_id = null where event_id = ev; perform pg_temp.is(pg_temp.try(lead, format('select delete_deal_event(%s, 1)', ev)), 'ok', 'free');

  -- one save for the dates, the event and the answer
  update deal_plan set removed_at = now() where sku = 'ZD03' and removed_at is null;
  update vm_list_items set start_date = null, end_date = null, removed = false where month = '2038-01-01' and sku = 'ZD03'; update vm_deal_asins set status = 'pending', decided_at = null, numbers = null, start_date = null, end_date = null where month = '2038-01-01' and asin = pg_temp.a(3);
  perform pg_temp.is(pg_temp.answer(one, 3, 'accept', '2038-01-05', '2038-01-10', p_version => 1), 'PT409%Mở lại ASIN%', 'an old version'); perform pg_temp.is(pg_temp.answer('zd.two@yes4all.com', 3, 'accept', '2038-01-05', '2038-01-10'), '42501%', 'not of this PIC');
  perform pg_temp.is(pg_temp.answer(one, 3, 'accept', '2038-01-05', '2038-01-10', '{"cm3_deal": -1}'), '22023 Lý do:%', 'the answer is refused'); perform pg_temp.ok((select start_date is null from vm_list_items where month = '2038-01-01' and sku = 'ZD03') and (pg_temp.d(3)).status = 'pending', 'so the dates are not stored either');
  perform pg_temp.is(pg_temp.answer(one, 3, 'accept', '2038-01-05', '2038-01-10'), 'ok', 'dates and yes in one save'); perform pg_temp.ok(((pg_temp.d(3)).status, (pg_temp.d(3)).start_date, (pg_temp.d(3)).units) = ('accepted', '2038-01-05'::date, 100) and (select start_date = '2038-01-05' from vm_list_items where month = '2038-01-01' and sku = 'ZD03'), 'both are stored');
  perform pg_temp.is(pg_temp.answer(one, 3, 'accept', '2038-01-06', '2038-01-12', '{"units": 80}'), 'ok', 'accepted already, other dates'); perform pg_temp.ok(((pg_temp.d(3)).start_date, (pg_temp.d(3)).units) = ('2038-01-06'::date, 80), 'the numbers of the new dates');
  perform pg_temp.is(pg_temp.answer(one, 3, 'accept', null, null, '{"units": null}'), '22023 Ngày chạy: %', 'accepted needs its dates');
  perform pg_temp.is(pg_temp.answer(one, 3, 'counter', null, null, '{"units": null}', 24, 4), 'ok', 'a counter may drop them'); perform pg_temp.ok(((pg_temp.d(3)).status, (pg_temp.d(3)).ask_price, (pg_temp.d(3)).start_date is null, (pg_temp.d(3)).units is null) = ('counter', 24, true, true), 'counter, no dates');
  perform pg_temp.is(pg_temp.try(one, format('select answer_vm_deal(''2038-01-01'', %L, %s, ''decline'', %L)', pg_temp.a(3), (pg_temp.d(3)).version, pg_temp.nums('{"units": null}'))), 'ok', 'no item: only the answer'); perform pg_temp.ok((pg_temp.d(3)).status = 'declined', 'declined');
  perform pg_temp.is(pg_temp.try(one, format('select answer_vm_deal(''2038-01-01'', %L, %s, ''accept'', %L, p_item => ''{"sku": "ZD02", "rev": 1}'')', pg_temp.a(3), (pg_temp.d(3)).version, pg_temp.nums('{}'))), '22023 Yêu cầu%', 'the item of another SKU');

  -- nobody goes around the functions
  foreach r in array array['update vm_deal_asins set status = ''accepted''', 'select vm_deal_store(null)', 'select vm_deal_moved(''2038-01-01'', ''ZD01'', null, null, ''{}'')', 'select decided_by from vm_deal_asins'] loop perform pg_temp.is(pg_temp.try(lead, r), '42501%', r); end loop;
  execute 'grant execute on all functions in schema public to authenticated';   -- PART B of supabase_auth.sql does this
  perform pg_temp.is(pg_temp.try(one, 'select vm_deal_moved(''2038-01-01'', ''ZD01'', null, null, ''{}'')'), '42501%', 'nor with the right to call the parts');
  perform pg_temp.is(pg_temp.try('zd.view@yes4all.com', 'do $x$ begin if not exists (select numbers, warnings, version from vm_deal_asins where month = ''2038-01-01'') then raise exception ''none''; end if; end $x$'), 'ok', 'a viewer reads the decisions');
end $$;
rollback;
select 'all checks passed' result;
