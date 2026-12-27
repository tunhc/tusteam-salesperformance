-- Tests of what the leader does between two rounds in supabase_vm_quote.sql (return_vm_deal, take_vm_counters). TEST DATABASE ONLY.
-- Run supabase_deal_plan.sql, supabase_vm_list.sql and supabase_vm_quote.sql on it first.
--   supabase db query --remote=<test project ref> -f tests/vm-return.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people, SKUs, numbers and the month 03/2038.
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
insert into team_members (username, display_name, pic_name, role) values ('ze.lead', 'Ze Lead', null, 'leader'), ('ze.mgr', 'Ze Mgr', null, 'manager'), ('ze.one', 'Ze One', 'Ze One', 'pic'), ('ze.view', 'Ze View', 'Ze One', 'viewer');
insert into guest_accounts (email) values ('ze.guest@example.com');
insert into skus (sku, product_name, asin, main_pl, pic, lifecycle, channel) select 'ZE' || lpad(i::text, 2, '0'), 'Ze ' || i, 'B0ZE0000' || lpad(i::text, 2, '0'), 'Ze Line', 'Ze One', 'Normal', 'DI' from generate_series(1, 5) i;
insert into vm_lists (month, status, opened_by, close_no, closed_at) values ('2038-03-01', 'closed', 'x', 1, now());
insert into vm_list_lines (month, close_no, sku, asin, product_name, pic, added, why, y4a, amz, inc, ams) select '2038-03-01', 1, sku, asin, product_name, pic, false, 'over', 300, 0, 0, 10 from skus where sku like 'ZE0_';
insert into vm_list_items (month, sku, start_date, end_date, updated_by) select '2038-03-01', sku, '2038-03-05', '2038-03-10', 'x' from skus where sku like 'ZE0_';

create function pg_temp.a(i int) returns text language sql immutable as $$ select 'B0ZE0000' || lpad(i::text, 2, '0') $$;
create function pg_temp.d(i int) returns vm_deal_asins language sql volatile as $$ select * from vm_deal_asins where month = '2038-03-01' and asin = pg_temp.a(i) $$;
create function pg_temp.nums(p jsonb) returns jsonb language sql as $$
  select jsonb_build_object('units_per_day', 10, 'units_from', '2037-12-01', 'units_to', '2037-12-15', 'price_now', 30, 'price_source', 'Buy Box (Keepa)', 'ads_rate', .07, 'lane', 'DI', 'normal_price', 30,
    'cm3_normal', 3.04, 'cm3_deal', .29, 'max_funding', 1.76, 'uplift_discount', 1.1, 'uplift_type', 1.2, 'units', 100, 'missing', '[]'::jsonb) || p $$;
create function pg_temp.decide(p_who text, i int, p_action text, p_nums jsonb default '{}', p_note text default null, p_price numeric default null, p_funding numeric default null) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select decide_vm_deal(''2038-03-01'', %L, %s, %L, %L, ''[]'', %L, %L, %L)', pg_temp.a(i), (pg_temp.d(i)).version, p_action, pg_temp.nums(p_nums), p_note, p_price, p_funding)) $$;
create function pg_temp.back(p_who text, i int, p_reason text, p_version int default null) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select return_vm_deal(''2038-03-01'', %L, %s, %L)', pg_temp.a(i), coalesce(p_version, (pg_temp.d(i)).version, 1), p_reason)) $$;
create function pg_temp.dates(p_who text, i int, p_from text, p_to text) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_vm_items(''2038-03-01'', ''dates'', %L, %L, %L)', jsonb_build_array(jsonb_build_object('sku', 'ZE0' || i, 'rev', (select rev from vm_list_items where month = '2038-03-01' and sku = 'ZE0' || i),
    'deals', jsonb_build_array(jsonb_build_object('asin', pg_temp.a(i), 'version', (pg_temp.d(i)).version, 'numbers', pg_temp.nums('{}'), 'warnings', '[]'::jsonb)))), p_from, p_to)) $$;
create function pg_temp.quote(p_lines jsonb) returns text language sql volatile as $$
  select pg_temp.try('ze.lead@yes4all.com', format('select save_vm_quote(''2038-03-01'', 1, %s, ''vm.xlsx'', %L)', (select round_no from vm_lists where month = '2038-03-01'), p_lines)) $$;
create function pg_temp.line(i int, p_price numeric, p_funding numeric, p_po boolean default null) returns jsonb language sql as $$ select jsonb_build_object('asin', pg_temp.a(i), 'price', p_price, 'funding', p_funding, 'manual_po', p_po) $$;
create function pg_temp.files() returns setof vm_list_changes language sql volatile as $$ select * from vm_list_changes where month = '2038-03-01' and action = 'ask_file' order by id $$;

do $$
declare lead text := 'ze.lead@yes4all.com'; mgr text := 'ze.mgr@yes4all.com'; one text := 'ze.one@yes4all.com'; who text; r text; v jsonb; n int; d vm_deal_asins; was vm_deal_asins; x record;
  take text := 'select take_vm_counters(''2038-03-01'')';
begin
  -- $25 / $3 for 1 to 4, 4 with a Manual PO, 5 without a price
  perform pg_temp.is(pg_temp.quote((select jsonb_agg(pg_temp.line(i, case when i < 5 then 25 end, case when i < 5 then 3 end, case when i = 4 then true end)) from generate_series(1, 5) i)), 'ok', 'round 1');
  foreach n in array array[1, 4] loop perform pg_temp.is(pg_temp.decide(one, n, 'accept'), 'ok', n || ' accepted'); end loop;

  -- E05-REQ-50: who
  foreach who in array array[one, 'ze.view@yes4all.com', 'ze.guest@example.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.is(pg_temp.back(who, 1, 'x'), '42501%', who || ' cannot send back'); perform pg_temp.is(pg_temp.try(who, take), '42501%', who || ' cannot take the counters');
  end loop;

  -- E05-REQ-46
  was := pg_temp.d(1);
  foreach r in array array['', E' \n\t'] loop perform pg_temp.is(pg_temp.back(lead, 1, r), '22023 Lý do trả về%', 'no reason'); end loop; perform pg_temp.is(pg_temp.back(lead, 1, null), '22023 Lý do trả về%', 'null is no reason');
  perform pg_temp.is(pg_temp.back(lead, 1, repeat('x', 2001)), '22023 Lý do trả về: quá dài%', 'too long'); perform pg_temp.is(pg_temp.back(lead, 1, 'x', was.version - 1), 'PT409%', 'something old');
  perform pg_temp.is(pg_temp.back(lead, 5, 'x'), '22023%chưa được đồng ý%', 'no price yet'); perform pg_temp.is(pg_temp.back(lead, 2, 'x'), '22023%chưa được đồng ý%', 'the PIC has not decided');
  perform pg_temp.is(pg_temp.decide(one, 2, 'counter', p_funding => 5, p_note => 'Xin thêm'), 'ok', 'counter'); perform pg_temp.is(pg_temp.back(lead, 2, 'x'), '22023%chưa được đồng ý%', 'a counter'); perform pg_temp.is(pg_temp.back(lead, 9, 'x'), '22023%không có trong báo giá%', 'unknown');
  perform pg_temp.ok(pg_temp.d(1) = was, 'nothing changed');
  perform pg_temp.is(pg_temp.back(lead, 1, ' Funding thấp '), 'ok', 'sent back'); d := pg_temp.d(1);
  perform pg_temp.ok((d.status, d.return_reason, d.returned_by, d.returned_by_name, d.version) = ('returned', 'Funding thấp', lead, 'Ze Lead', was.version + 1) and d.returned_at is not null, 'status, reason, who and when');
  perform pg_temp.ok((d.cm3, d.units, d.decided_by_name, d.decided_at, d.price) = (was.cm3, was.units, was.decided_by_name, was.decided_at, was.price), 'the decision of the PIC is still there'); perform pg_temp.is(pg_temp.back(mgr, 1, 'x'), '22023%chưa được đồng ý%', 'not twice');
  select * into x from vm_list_changes where month = '2038-03-01' and action = 'return'; perform pg_temp.ok((x.sku, x.old_value ->> 'status', x.new_value ->> 'status', x.new_value ->> 'return_reason', x.new_value ->> 'round', x.changed_by_name) = ('ZE01', 'accepted', 'returned', 'Funding thấp', '1', 'Ze Lead'), 'in the history');
  perform pg_temp.is(pg_temp.try(one, 'select returned_by from vm_deal_asins'), '42501%', 'the email is not readable'); perform pg_temp.is(pg_temp.try(one, 'select return_reason, returned_at, returned_by_name from vm_deal_asins'), 'ok', 'the rest is');

  -- E05-REQ-48: another price while it is sent back
  perform pg_temp.is(pg_temp.quote(jsonb_build_array(pg_temp.line(1, 24, 4))), 'ok', 'round 2'); d := pg_temp.d(1); perform pg_temp.ok((d.status, d.price, d.funding, d.price_round, d.return_reason) = ('returned', 24, 4, 2, 'Funding thấp'), 'still sent back, new price, the reason stays');
  -- E05-REQ-47: dates and event leave it sent back, a decision ends it
  perform pg_temp.is(pg_temp.dates(one, 1, '2038-03-06', '2038-03-11'), 'ok', 'other dates'); perform pg_temp.ok(((pg_temp.d(1)).status, (pg_temp.d(1)).start_date, (pg_temp.d(1)).return_reason) = ('returned', '2038-03-06'::date, 'Funding thấp'), 'still sent back');
  perform pg_temp.is(pg_temp.decide(one, 1, 'accept', '{"cm3_deal": -1}'), '22023 Lý do:%', 'the rules of a decision hold'); perform pg_temp.is(pg_temp.decide(one, 1, 'accept'), 'ok', 'accepted again'); perform pg_temp.ok((pg_temp.d(1)).status = 'accepted', 'accepted');
  perform pg_temp.is(pg_temp.back(mgr, 1, 'Lần hai'), 'ok', 'a manager, once more'); perform pg_temp.is(pg_temp.decide(one, 1, 'counter', p_funding => 6), 'ok', 'countered instead'); perform pg_temp.ok((pg_temp.d(1)).status = 'counter', 'counter');
  perform pg_temp.is(pg_temp.decide(one, 1, 'accept'), 'ok', 'accepted'); perform pg_temp.is(pg_temp.back(lead, 1, 'Lần ba'), 'ok', 'and back'); perform pg_temp.is(pg_temp.decide(one, 1, 'decline'), 'ok', 'declined'); perform pg_temp.ok((pg_temp.d(1)).status = 'declined', 'declined');
  perform pg_temp.is(pg_temp.back(lead, 4, 'Đổi ngày'), 'ok', 'a Manual PO'); perform pg_temp.is(pg_temp.decide(one, 4, 'decline'), '22023%Manual PO%', 'cannot be declined'); perform pg_temp.ok((pg_temp.d(4)).status = 'returned', 'still sent back');
  -- an ASIN that is sent back does not keep a Vendor Central deal away
  perform pg_temp.is(pg_temp.try(one, format('select save_deal(null, null, %L, %L)', '{"sku": "ZE04", "type": "Best Deal", "start_date": "2038-03-06", "end_date": "2038-03-08", "price": 25, "funding": 1, "status": "New"}'::jsonb, pg_temp.nums('{}'))), 'ok', 'a VC deal on its days');

  -- a deal that runs already: accepted again on its own days, not on other past ones
  update vm_deal_asins set status = 'accepted', start_date = deal_today() - 1, end_date = deal_today() + 5 where month = '2038-03-01' and asin = pg_temp.a(1); update vm_list_items set start_date = deal_today() - 2, end_date = deal_today() + 5 where month = '2038-03-01' and sku = 'ZE01';
  perform pg_temp.is(pg_temp.back(lead, 1, 'Đang chạy'), 'ok', 'one that runs is sent back'); perform pg_temp.is(pg_temp.decide(one, 1, 'accept'), '22023 Ngày chạy: ngày bắt đầu%', 'other past days');
  update vm_list_items set start_date = deal_today() - 1 where month = '2038-03-01' and sku = 'ZE01'; perform pg_temp.is(pg_temp.decide(one, 1, 'accept'), 'ok', 'its own days'); perform pg_temp.is(pg_temp.decide(one, 1, 'accept'), '22023 Ngày chạy: ngày bắt đầu%', 'only that once');
  perform pg_temp.is(pg_temp.decide(one, 1, 'decline'), 'ok', 'out of the way');

  -- E05-REQ-41, 42: the counters
  perform pg_temp.is(pg_temp.decide(one, 3, 'counter', p_price => 24.5), 'ok', '3 countered');
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', mgr)::text, true); v := take_vm_counters('2038-03-01'); perform set_config('request.jwt.claims', '', true);
  perform pg_temp.ok(v = '{"round": 2, "lines": [{"asin": "B0ZE000002", "name": "Ze 2", "price": 25, "funding": 5}, {"asin": "B0ZE000003", "name": "Ze 3", "price": 24.5, "funding": 3}]}', 'those that are countered now, with the prices asked for: ' || v::text);
  select * into x from pg_temp.files(); perform pg_temp.ok((x.new_value, x.changed_by, x.changed_by_name) = ('{"round": 2, "items": [{"asin": "B0ZE000002", "price": 25, "funding": 5}, {"asin": "B0ZE000003", "price": 24.5, "funding": 3}]}'::jsonb, mgr, 'Ze Mgr') and x.changed_at is not null, 'who, when and the numbers');
  perform pg_temp.is(pg_temp.decide(one, 2, 'counter', p_funding => 6), 'ok', 'the PIC asks for more'); perform pg_temp.is(pg_temp.try(lead, take), 'ok', 'another file');
  perform pg_temp.ok((select array_agg(new_value -> 'items' -> 0 ->> 'funding' order by id) = array['5', '6'] from pg_temp.files()), 'each file with its own numbers');
  update vm_deal_asins set status = 'pending' where month = '2038-03-01' and status = 'counter'; perform pg_temp.is(pg_temp.try(lead, take), '22023 Không có ASIN nào đang trả giá%', 'nothing to ask for'); perform pg_temp.is(pg_temp.try(lead, 'select take_vm_counters(null)'), '22023%', 'no month'); perform pg_temp.ok((select count(*) = 2 from pg_temp.files()), 'and nothing noted down');
end $$;
rollback;
select 'all checks passed' result;
