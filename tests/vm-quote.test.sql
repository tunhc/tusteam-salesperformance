-- Tests of supabase_vm_quote.sql: who may save a quote, what is refused, and what a round does to every ASIN. TEST DATABASE ONLY.
-- Run supabase_sku_edit.sql, supabase_vm_list.sql and supabase_vm_quote.sql on it first.
--   supabase db query --remote=<test project ref> -f tests/vm-quote.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people and months of 2038.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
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
insert into team_members (username, display_name, pic_name, role) values ('zq.lead', 'Zq Lead', null, 'leader'), ('zq.mgr', 'Zq Mgr', null, 'manager'), ('zq.pic', 'Zq Pic', 'Zq Pic', 'pic'), ('zq.view', 'Zq View', null, 'viewer');
insert into guest_accounts (email) values ('zq.guest@example.com');
-- ZQ01 to ZQ06 on the closed list; ZQ07, ZQ11 not; ZQ08 SPT; ZQ09 Inactived; ZQ02 and ZQ10 share an ASIN, ZQ10 has more stock; ZQ12 = SPT twin of ZQ01 with the most stock
insert into skus (sku, product_name, asin, main_pl, pic, lifecycle, channel) select 'ZQ' || lpad(i::text, 2, '0'), 'Zq ' || i, 'B0ZQ0000' || lpad(case i when 10 then 2 when 12 then 1 else i end::text, 2, '0'), 'Zq Line', case when i <> 6 then 'Zq Pic' end,
  case i when 9 then 'Inactived' else 'Normal' end, case when i in (8, 12) then 'AVC spt' else 'DI' end from generate_series(1, 12) i;
insert into inventory_sellable (country, sku, inv_y4a, inv_amz) values ('USA', 'ZQ02', 50, 0), ('USA', 'ZQ10', 150, 9999), ('USA', 'ZQ12', 5000, 0);
insert into amz_inventory_asin (country, asin, sku, sellable_on_hand_units) values ('USA', 'B0ZQ000002', 'ZQ10', 50);
insert into vm_lists (month, status, opened_by, close_no, closed_at) values ('2038-01-01', 'closed', 'x', 1, now()), ('2038-02-01', 'open', 'x', 0, null), ('2038-03-01', 'closed', 'x', 1, now());
insert into vm_list_lines (month, close_no, sku, asin, product_name, pic, added, why, y4a, amz, inc, ams)
  select m::date, 1, sku, asin, product_name, coalesce(pic, 'Unassigned'), false, 'over', 300, 0, 0, 10 from skus, unnest(array['2038-01-01', '2038-03-01']) m where sku between 'ZQ01' and 'ZQ06';

create function pg_temp.a(i int) returns text language sql immutable as $$ select 'B0ZQ0000' || lpad(i::text, 2, '0') $$;
-- '1:20:2 5:: 6:::t' = ASIN number : price : funding : Manual PO : quantity
create function pg_temp.lines(p text) returns jsonb language sql volatile as $$
  select jsonb_agg(jsonb_build_object('asin', pg_temp.a(split_part(x, ':', 1)::int), 'price', nullif(split_part(x, ':', 2), '')::numeric, 'funding', nullif(split_part(x, ':', 3), '')::numeric,
    'manual_po', nullif(split_part(x, ':', 4), '')::boolean, 'manual_qty', nullif(split_part(x, ':', 5), '')::int)) from regexp_split_to_table(p, ' ') x
$$;
create function pg_temp.quote(p_who text, p_lines jsonb, p_round int default null, p_month date default '2038-01-01', p_close int default null, p_file text default 'vm.xlsx') returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_vm_quote(%L, %s, %s, %L, %L)', p_month, coalesce(p_close, (select close_no from vm_lists where month = p_month)), coalesce(p_round, (select round_no from vm_lists where month = p_month)), p_file, p_lines))
$$;
create function pg_temp.d(i int) returns vm_deal_asins language sql volatile as $$ select * from vm_deal_asins where month = '2038-01-01' and asin = pg_temp.a(i) $$;
create function pg_temp.st(p text) returns text language sql volatile as $$ select string_agg((pg_temp.d(i::int)).status, ' ' order by n) from regexp_split_to_table(p, ' ') with ordinality x(i, n) $$;

do $$
declare lead text := 'zq.lead@yes4all.com'; mgr text := 'zq.mgr@yes4all.com'; who text; q text; n int; v_lines jsonb;
begin
  -- E05-REQ-15: nobody but a leader or manager
  foreach who in array array['zq.pic@yes4all.com', 'zq.view@yes4all.com', 'zq.guest@example.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.ok(pg_temp.quote(who, pg_temp.lines('1:20:2')) like '42501%', who || ' cannot save a quote'); end loop;
  -- E05-REQ-04
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:20:2'), 0, '2038-02-01', 0) = 'PT409 Danh sách tháng 02/2038 chưa chốt nên chưa nhận báo giá.', 'an open list');
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:20:2'), 0, '2038-04-01', 0) like '22023%', 'a month without a list');
  -- E05-REQ-03, 05, 07: what is refused, and then nothing of it is stored
  foreach q in array array['1::2', '1:20:', '1:0:0', '1:-1:0', '1:20:-1', '1:20.001:2', '1:NaN:2', '1:20:NaN', '1:20:2:t:-5', '2:20:2 1:20:2 2:21:2'] loop
    perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines(q)) like '22023%', 'refused: ' || q); end loop;
  foreach q in array array['{"vrp": 0}', '{"lowest_price": -1}', '{"list_price": 0}', '{"was_price": "NaN"}', '{"asin": null}'] loop
    perform pg_temp.ok(pg_temp.quote(lead, jsonb_build_array(pg_temp.lines('1:20:2') -> 0 || q::jsonb)) like '22023%', 'refused: ' || q); end loop;
  foreach q in array array['null', '[]', '{}'] loop perform pg_temp.ok(pg_temp.quote(lead, q::jsonb) like '22023%', 'not lines: ' || q); end loop;
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:20:2'), p_file => ' ') like '22023%', 'no file name');
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:20:2 8:20:2')) like 'PT409 ASIN B0ZQ000008%' and pg_temp.quote(lead, pg_temp.lines('1:20:2 99:20:2')) like 'PT409 ASIN B0ZQ000099%', 'SPT only, and one that is not on the dashboard');
  perform pg_temp.ok(not exists (select 1 from vm_quote_rounds where month >= '2038-01-01') and not exists (select 1 from vm_deal_asins where month >= '2038-01-01') and (select round_no = 0 from vm_lists where month = '2038-01-01'), 'nothing was stored');
  perform pg_temp.ok((select (l.price, l.funding) = (20, 20.01) from jsonb_populate_recordset(null::vm_quote_lines, pg_temp.lines('1:20:20.01')) l), 'read'); perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:20:20.01 99:20:2')) like 'PT409 ASIN B0ZQ000099%', 'a funding above the price passes the check of the numbers');
  -- E05-REQ-14: before the first quote it can be reopened
  perform pg_temp.ok(pg_temp.try(lead, 'select reopen_vm_list(''2038-03-01'')') = 'ok', 'reopened before the first quote');

  -- E05-REQ-03, 07, 08, 09, 10: the first round
  select jsonb_agg(to_jsonb(l) order by sku) into v_lines from vm_list_lines l where month = '2038-01-01';
  perform pg_temp.ok(pg_temp.quote(mgr, pg_temp.lines('1:20:2 2:30:3 3:40:4 5:::t:500 7:25:0 9:15:1')) = 'ok', 'a manager saves round 1');
  perform pg_temp.ok((select (round_no, file_name, loaded_by, loaded_by_name) = (1, 'vm.xlsx', mgr, 'Zq Mgr') and loaded_at is not null from vm_quote_rounds where month = '2038-01-01'), 'who, when, which file');
  perform pg_temp.ok((select count(*) = 6 from vm_quote_lines where month = '2038-01-01' and round_no = 1), 'the whole file');
  perform pg_temp.ok((select count(*) = 8 and count(distinct asin) = 8 from vm_deal_asins where month = '2038-01-01'), 'six of the list, two the VM added, one row each');
  perform pg_temp.ok(pg_temp.st('1 2 3 4 5 6 7 9') = 'pending pending pending waiting waiting waiting pending pending', 'a price: the PIC; none: waiting for the VM');
  perform pg_temp.ok((pg_temp.d(7)).extra and (pg_temp.d(9)).extra and not (pg_temp.d(1)).extra, '"VM tự thêm"');
  perform pg_temp.ok((pg_temp.d(5)).manual_po and (pg_temp.d(5)).manual_qty = 500, 'a Manual PO without a price');
  perform pg_temp.ok((pg_temp.d(2)).sku = 'ZQ10' and (pg_temp.d(1)).sku = 'ZQ01', 'two SKUs: the one with more stock (150 + 50 against 50), never the SPT one');
  perform pg_temp.ok((select jsonb_agg(to_jsonb(l) order by sku) = v_lines from vm_list_lines l where month = '2038-01-01'), 'the closed list is as it was');
  update inventory_sellable set inv_y4a = 9000 where country = 'USA' and sku = 'ZQ02';
  -- E05-REQ-14
  perform pg_temp.ok(pg_temp.try(lead, 'select reopen_vm_list(''2038-01-01'')') = 'PT409 Tháng 01/2038 đã có báo giá của VM, không mở lại danh sách được nữa.', 'not reopened after it');
  -- E05-REQ-16: the second of two leaders who looked at the same moment
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:21:2'), 0) like 'PT409%Chọn lại file%' and pg_temp.quote(lead, pg_temp.lines('1:21:2'), 1, p_close => 2) like 'PT409%', 'the round or the closing the leader did not see');
  perform pg_temp.ok((pg_temp.d(1)).price = 20 and (select round_no = 1 from vm_lists where month = '2038-01-01'), 'nothing of it is stored');

  -- E05-REQ-12: what the PICs decided, then round 2. 1 accepted, price changes; 2 accepted, same; 3 counter, same; 7 declined, funding changes; 9 accepted, not in the file
  update vm_deal_asins set status = 'accepted', cm3 = 1 where month = '2038-01-01' and asin in (pg_temp.a(1), pg_temp.a(2), pg_temp.a(9));
  update vm_deal_asins set status = 'counter' where month = '2038-01-01' and asin = pg_temp.a(3);
  update vm_deal_asins set status = 'declined' where month = '2038-01-01' and asin = pg_temp.a(7);
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:19:2 2:30.00:3 3:40:4 7:25:1 5::')) = 'ok', 'round 2');
  perform pg_temp.ok(pg_temp.st('1 2 3 7 9 5') = 'pending accepted pending pending accepted waiting', 'round 2: who decides again');
  perform pg_temp.ok(((pg_temp.d(1)).price, (pg_temp.d(1)).price_round, (pg_temp.d(9)).price_round) = (19, 2, 1), 'the latest round with a price');
  perform pg_temp.ok((pg_temp.d(5)).manual_po and (pg_temp.d(5)).manual_qty = 500, 'E05-REQ-13: blank cells keep the Manual PO');
  perform pg_temp.ok((pg_temp.d(2)).sku = 'ZQ10', 'the SKU of an ASIN stays when the stock changes');
  -- returned stays, with the new price; declined with a Manual PO goes back, also without a price or with the same one; counter without a price stays; blank price stays
  update vm_deal_asins set status = 'returned' where month = '2038-01-01' and asin in (pg_temp.a(1), pg_temp.a(2));
  update vm_deal_asins set status = 'counter' where month = '2038-01-01' and asin = pg_temp.a(3);
  update vm_deal_asins set status = 'declined' where month = '2038-01-01' and asin in (pg_temp.a(7), pg_temp.a(9));
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:18:2 2:30:3 3:: 7:::t 9:15:1:t')) = 'ok' and pg_temp.st('1 2 3 7 9') = 'returned returned counter pending pending' and (pg_temp.d(1)).price = 18 and (pg_temp.d(7)).price = 25, 'round 3');
  update vm_deal_asins set status = 'declined' where month = '2038-01-01' and asin = pg_temp.a(3);
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('3:40:4:f 4:10:0')) = 'ok' and pg_temp.st('3 4 5') = 'declined pending waiting', 'round 4: declined and unchanged stays, a first price goes to the PIC');

  -- E05-REQ-13: Manual PO goes to "không"
  update vm_deal_asins set status = 'accepted', cm3 = -1, manual_po = true, manual_qty = 500, cm3_reason = 'Manual PO', cm3_reason_auto = true where month = '2038-01-01' and asin in (pg_temp.a(1), pg_temp.a(2), pg_temp.a(3), pg_temp.a(4), pg_temp.a(9));
  update vm_deal_asins set cm3_reason = 'Xả hàng', cm3_reason_auto = false where month = '2038-01-01' and asin = pg_temp.a(2);   -- the PIC's own reason
  update vm_deal_asins set cm3 = 1 where month = '2038-01-01' and asin = pg_temp.a(3);
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:18:2 2::')) = 'ok' and pg_temp.st('1 2') = 'accepted accepted' and (pg_temp.d(1)).manual_qty = 500, 'round 5: blank, still yes and 500');
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:::f 2:::f 3:::f 4:11:0:f')) = 'ok' and pg_temp.st('1 2 3 4 9') = 'pending accepted accepted pending accepted', 'round 6: only the one whose reason was the Manual PO');
  perform pg_temp.ok(((pg_temp.d(1)).needs_reason, (pg_temp.d(1)).manual_po, (pg_temp.d(1)).cm3_reason is null, (pg_temp.d(4)).needs_reason, (pg_temp.d(2)).cm3_reason, (pg_temp.d(9)).cm3_reason_auto) = (true, false, true, true, 'Xả hàng', true), 'it says why, also when the price changes in the same round');
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('1:18:2')) = 'ok' and (pg_temp.d(1)).needs_reason and pg_temp.quote(lead, pg_temp.lines('1:17:2')) = 'ok' and not (pg_temp.d(1)).needs_reason, 'until the price changes');

  -- E05-REQ-11, 03
  perform pg_temp.ok((select count(*) = 8 and count(distinct asin) = 8 and bool_and(status is not null) from vm_deal_asins where month = '2038-01-01'), 'eight rounds later: still one row, one status each');
  perform pg_temp.ok((select array_agg(round_no order by round_no) = array[1, 2, 3, 4, 5, 6, 7, 8] from vm_quote_rounds where month = '2038-01-01') and (select price = 20 from vm_quote_lines where month = '2038-01-01' and round_no = 1 and asin = pg_temp.a(1)), 'every round is kept');
  perform pg_temp.ok((select count(*) = 8 and min(new_value ->> 'file') = 'vm.xlsx' and bool_and(changed_by_name like 'Zq %') from vm_list_changes where month = '2038-01-01' and action = 'quote'), 'and is in the history');
  -- a line whose SKU has another ASIN now: the ASIN stays in the month, with the SKU of the closing
  insert into vm_lists (month, status, opened_by, close_no, closed_at) values ('2038-05-01', 'closed', 'x', 1, now());
  insert into vm_list_lines (month, close_no, sku, asin, product_name, pic, added, why, y4a, amz, inc, ams) values ('2038-05-01', 1, 'ZQ11', 'B0ZQOLD001', 'Old', 'Zq Pic', false, 'over', 1, 0, 0, 1);
  perform pg_temp.ok(pg_temp.quote(lead, pg_temp.lines('11:20:2'), p_month => '2038-05-01') = 'ok', 'a month whose line has another ASIN now');
  perform pg_temp.ok((select array_agg(asin || ' ' || sku || ' ' || status order by asin) = array['B0ZQ000011 ZQ11 pending', 'B0ZQOLD001 ZQ11 waiting'] from vm_deal_asins where month = '2038-05-01'), 'the ASIN of the closing and the one of now');

  -- E05-REQ-17
  foreach q in array array['ZQ07', 'ZQ10'] loop
    perform pg_temp.ok(pg_temp.try(lead, format('select save_sku_changes(null, null, %L)', jsonb_build_array(q))) like '22023 SKU ' || q || '%', q || ' cannot be deleted'); end loop;
  delete from inventory_sellable where sku = 'ZQ12';
  perform pg_temp.ok(sku_used('ZQ12') and not sku_used('ZQ08'), 'nor another SKU with a quoted ASIN; one that has no quote can');
  perform pg_temp.ok(pg_temp.try(lead, 'select save_sku_changes(''[{"sku": "ZQ07", "field": "lifecycle", "from": "Normal", "to": "Withdrawal"}]'')') = 'ok', 'it can be hidden');
  -- E05-REQ-15: everybody signed in reads, nobody writes or reads an email
  foreach q in array array['vm_quote_rounds', 'vm_quote_lines', 'vm_deal_asins'] loop
    perform pg_temp.ok(pg_temp.try('zq.view@yes4all.com', format('do $x$ begin if not exists (select month from %I where month = ''2038-01-01'') then raise exception ''none''; end if; end $x$', q)) = 'ok', 'a viewer reads ' || q);
    perform pg_temp.ok(pg_temp.try('nobody@example.com', format('do $x$ begin if exists (select month from %I) then raise exception ''seen''; end if; end $x$', q)) = 'ok' and pg_temp.try('anon', format('select month from %I', q)) like '42501%', 'a stranger does not read ' || q);
    foreach who in array array[lead, 'zq.pic@yes4all.com'] loop
      foreach v_lines in array array['"delete from %I"', '"update %I set month = ''2038-02-01''"', '"insert into %I (month) values (''2038-02-01'')"', '"truncate %I"']::jsonb[] loop
        perform pg_temp.ok(pg_temp.try(who, format(v_lines #>> '{}', q)) like '42501%', who || ' cannot: ' || format(v_lines #>> '{}', q)); end loop;
    end loop;
  end loop;
  perform pg_temp.ok(pg_temp.try(lead, 'select loaded_by from vm_quote_rounds') like '42501%' and pg_temp.try(lead, 'select vm_quote_sku(''B0ZQ000001'')') like '42501%', 'not readable');
end $$;
rollback;
select 'all checks passed' result;
