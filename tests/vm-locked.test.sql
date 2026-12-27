-- Tests of what the leader does with a VM deal after the lock (supabase_vm_final.sql: edit_vm_deal, drop_vm_deal, fill_vm_final, explain_vm_deal). TEST DATABASE ONLY.
-- Run supabase_deal_plan.sql, supabase_vm_list.sql, supabase_vm_quote.sql and supabase_vm_final.sql on it first.
--   supabase db query --remote=<test project ref> -f tests/vm-locked.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people, SKUs and numbers and the month 05/2039, and for a deal that runs the month of today in 2 rows of its own.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
create function pg_temp.is(p_got text, p_like text, p_name text) returns void language plpgsql as $$
begin if p_got not like p_like then raise exception 'FAILED: % (got: %)', p_name, p_got; end if; end $$;
create function pg_temp.try(p_who text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case p_who when 'anon' then 'anon' else 'authenticated' end, true);
  execute p_sql;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then return sqlstate || ' ' || sqlerrm;
end $$;
insert into team_members (username, display_name, pic_name, role) values ('zg.lead', 'Zg Lead', null, 'leader'), ('zg.mgr', 'Zg Mgr', null, 'manager'), ('zg.one', 'Zg One', 'Zg One', 'pic'), ('zg.view', 'Zg View', 'Zg One', 'viewer');
insert into guest_accounts (email) values ('zg.guest@example.com');
insert into skus (sku, product_name, asin, main_pl, pic, lifecycle, channel) select 'ZG' || lpad(i::text, 2, '0'), 'Zg ' || i, 'B0ZG0000' || lpad(i::text, 2, '0'), 'Zg Line', 'Zg One', 'Normal', 'DI' from generate_series(1, 9) i;
insert into deal_events (name, start_date, end_date, updated_by) values ('Zg Event', '2039-05-01', '2039-05-31', 'x'), ('Zg Other', '2039-05-01', '2039-05-31', 'x');
insert into vm_lists (month, status, opened_by, close_no, closed_at, round_no, locked_at, locked_by_name) values ('2039-05-01', 'closed', 'x', 1, now(), 1, now(), 'Zg Lead');
-- the month of today may be in use on this database: it gets a list only when it has none
insert into vm_lists (month, status, opened_by, close_no, closed_at, round_no, locked_at) values (date_trunc('month', deal_today())::date, 'closed', 'x', 1, now(), 1, now()) on conflict (month) do update set locked_at = coalesce(vm_lists.locked_at, now());

create function pg_temp.a(i int) returns text language sql immutable as $$ select 'B0ZG0000' || lpad(i::text, 2, '0') $$;
create function pg_temp.d(i int) returns vm_deal_asins language sql volatile as $$ select * from vm_deal_asins where asin = pg_temp.a(i) $$;
create function pg_temp.nums(p jsonb) returns jsonb language sql as $$
  select jsonb_build_object('units_per_day', 10, 'units_from', '2038-12-01', 'units_to', '2038-12-15', 'price_now', 30, 'price_source', 'Buy Box (Keepa)', 'ads_rate', .07, 'lane', 'DI', 'normal_price', 30,
    'cm3_normal', 3.04, 'cm3_deal', .29, 'max_funding', 1.76, 'uplift_discount', 1.1, 'uplift_type', 1.2, 'units', 100, 'missing', '[]'::jsonb) || p $$;
create function pg_temp.nocost() returns jsonb language sql as $$ select '{"lane": null, "normal_price": null, "cm3_normal": null, "cm3_deal": null, "max_funding": null, "missing": ["thiếu cost: FOB"]}'::jsonb $$;
-- p: what the page changes: price, funding, start, end, event, numbers, why, reason, version, warnings
create function pg_temp.edit(p_who text, i int, p jsonb) returns text language plpgsql as $$
declare d vm_deal_asins := pg_temp.d(i); q jsonb := jsonb_build_object('price', d.price, 'funding', d.funding, 'start', d.start_date, 'end', d.end_date, 'event', d.event_id, 'why', 'VM đồng ý', 'version', d.version, 'warnings', '[]'::jsonb) || p;
begin
  return pg_temp.try(p_who, format('select edit_vm_deal(%L, %L, %s, %L, %L, %L, %L, %L, %L, %L, %L, %L)', d.month, d.asin, q ->> 'version', q ->> 'price', q ->> 'funding', q ->> 'start', q ->> 'end', q ->> 'event', pg_temp.nums(coalesce(q -> 'numbers', '{}')), q ->> 'warnings', q ->> 'why', q ->> 'reason'));
end $$;
create function pg_temp.act(p_who text, p_fn text, i int, p_reason text) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select %I(%L, %L, %s, %L)', p_fn, d.month, d.asin, d.version, p_reason)) from pg_temp.d(i) d $$;
create function pg_temp.fill(p_who text, i int, p jsonb) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select fill_vm_final(%L, %L)', d.month, jsonb_build_array(jsonb_build_object('asin', d.asin, 'version', d.version, 'numbers', pg_temp.nums(p))))) from pg_temp.d(i) d $$;
create function pg_temp.log(i int) returns vm_list_changes language sql volatile as $$ select * from vm_list_changes where sku = 'ZG' || lpad(i::text, 2, '0') order by id desc limit 1 $$;

do $$
declare lead text := 'zg.lead@yes4all.com'; mgr text := 'zg.mgr@yes4all.com'; who text; r text; d vm_deal_asins; was vm_deal_asins; c vm_list_changes; ev bigint; ev2 bigint; n int; v jsonb; m date := '2039-05-01'; t date := deal_today(); m0 date := date_trunc('month', deal_today())::date; fn text;
begin
  select id into ev from deal_events where name = 'Zg Event'; select id into ev2 from deal_events where name = 'Zg Other';
  -- 1: runs; 2: runs, Manual PO; 3: skip with a price, an old reason of the PIC; 4: skip without a price; 5: waits; 6: runs without cost; 7: the same with a Manual PO; 8: runs since yesterday
  insert into vm_deal_asins (month, asin, sku, status, price, funding, price_round, manual_po, final, final_reason, start_date, end_date, numbers, units, total_funding, gmv, cm3, cm3_reason, warnings, event_id, event_name)
  select case when i = 8 then m0 else m end, pg_temp.a(i), 'ZG' || lpad(i::text, 2, '0'), case when i in (4, 5) then 'waiting' when i = 3 then 'returned' else 'accepted' end, case when i not in (4, 5) then 25 end, case when i not in (4, 5) then 3 end, 1,
    case when i in (2, 5, 7) then true end, case when i in (3, 4) then 'skip' when i = 5 then 'wait' else 'run' end, case when i in (3, 4) then 'Còn treo lúc khóa' end,
    case when i = 8 then t - 1 when i not in (3, 4, 5) then m + 4 end, case when i = 8 then t + 3 when i not in (3, 4, 5) then m + 7 end, case when i not in (4, 5) then pg_temp.nums(case when i in (6, 7) then pg_temp.nocost() else '{}' end) end,
    case when i not in (3, 4, 5) then 100 end, 300, 2500, case when i not in (4, 5, 6, 7) then .29 end, case when i = 3 then 'Lý do cũ của PIC' end, case when i in (6, 7) then array['Thiếu cost, không tính được CM3: FOB', 'Lowest'] else '{}' end, case when i = 1 then ev end, case when i = 1 then 'Zg Event' end
  from generate_series(1, 8) i;

  -- E06-REQ-29: who may not, and nobody gives it back
  foreach who in array array['zg.one@yes4all.com', 'zg.view@yes4all.com', 'zg.guest@example.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.is(pg_temp.edit(who, 1, '{"price": 24}'), '42501%', who || ' cannot edit'); perform pg_temp.is(pg_temp.edit(who, 3, '{"start": "2039-05-05", "end": "2039-05-06"}'), '42501%', who || ' cannot run again');
    foreach fn in array array['drop_vm_deal', 'explain_vm_deal', 'return_vm_deal'] loop perform pg_temp.is(pg_temp.act(who, fn, 1, 'x'), '42501%', who || ' ' || fn); end loop;
    perform pg_temp.is(pg_temp.fill(who, 6, '{}'), '42501%', who || ' cannot fill');
  end loop;
  perform pg_temp.is(pg_temp.act(lead, 'return_vm_deal', 1, 'x'), 'PT409%đã khóa%', 'the leader cannot give it back'); perform pg_temp.is(pg_temp.act(mgr, 'return_vm_deal', 1, 'x'), 'PT409%đã khóa%', 'nor the manager');
  perform pg_temp.is(pg_temp.try('zg.one@yes4all.com', format('update vm_deal_asins set final = ''skip'' where asin = %L', pg_temp.a(1))), '42501%', 'the table'); perform pg_temp.is(pg_temp.try(lead, 'select vm_final_log(''edit'', null, null)'), '42501%', 'a part is not for the browser');

  -- E06-REQ-26: price and funding, days, event; the reason is needed; old, new, who and when
  was := pg_temp.d(1);
  foreach r in array array['', E' \n'] loop perform pg_temp.is(pg_temp.edit(lead, 1, jsonb_build_object('price', 24, 'why', r)), '22023 Lý do sửa%', 'no reason'); perform pg_temp.is(pg_temp.act(lead, 'drop_vm_deal', 1, r), '22023 Lý do%', 'no reason to drop'); end loop;
  perform pg_temp.is(pg_temp.edit(lead, 1, '{"price": 24, "why": null}'), '22023 Lý do sửa%', 'null'); perform pg_temp.is(pg_temp.edit(lead, 1, jsonb_build_object('price', 24, 'why', repeat('x', 2001))), '22023%quá dài%', 'too long');
  perform pg_temp.is(pg_temp.edit(lead, 1, '{}'), '22023%Chưa đổi gì%', 'nothing new'); perform pg_temp.is(pg_temp.edit(lead, 1, '{"price": 24, "version": 0}'), 'PT409%', 'an old page');
  foreach r in array array['{"price": 0}', '{"price": 24.555}', '{"price": null}', '{"funding": -1}', '{"funding": 1000000}', '{"funding": null}'] loop perform pg_temp.is(pg_temp.edit(lead, 1, r::jsonb), '22023%', r); end loop;
  perform pg_temp.is(pg_temp.edit(lead, 1, '{"price": 24, "numbers": {"units": null}}'), '22023%', 'numbers that do not fit'); perform pg_temp.is(pg_temp.edit(lead, 1, '{"event": -1}'), '22023%Event%', 'no such event');
  perform pg_temp.ok(was is not distinct from pg_temp.d(1), 'nothing was stored');
  perform pg_temp.is(pg_temp.edit(mgr, 1, format('{"price": 24.50, "funding": 4, "start": "2039-05-10", "end": "2039-06-02", "event": %s, "why": " VM đổi giá ", "numbers": {"units": 200, "cm3_deal": 0.1}, "warnings": ["Lowest"]}', ev2)::jsonb), 'ok', 'edited');
  d := pg_temp.d(1); c := pg_temp.log(1);
  perform pg_temp.ok((d.price, d.funding, d.start_date, d.end_date, d.event_id, d.event_name, d.units, d.total_funding, d.gmv, d.cm3, d.final, d.final_by_name, d.status, d.version, d.warnings) is not distinct from (24.5, 4::numeric, m + 9, m + 32, ev2, 'Zg Other', 200, 800::numeric, 4900::numeric, .1::float8, 'run', 'Zg Mgr', 'accepted', was.version + 1, array['Lowest']), 'stored');
  perform pg_temp.ok((c.action, c.changed_by, c.changed_by_name, c.new_value ->> 'why', (c.old_value ->> 'price')::numeric, (c.new_value ->> 'price')::numeric, c.old_value ->> 'funding', c.new_value ->> 'funding', c.old_value ->> 'event', c.new_value ->> 'event', c.old_value ->> 'start', c.new_value ->> 'start')
    is not distinct from ('edit', mgr, 'Zg Mgr', 'VM đổi giá', 25::numeric, 24.5, '3', '4', 'Zg Event', 'Zg Other', '2039-05-05', '2039-05-10') and c.changed_at is not null, 'the history');
  perform pg_temp.is(pg_temp.try(lead, format('select delete_deal_event(%s, 1)', ev2)), '22023%1 VM deal đã khóa tháng 05/2039%', 'its event cannot be deleted'); perform pg_temp.is(pg_temp.try(lead, format('select delete_deal_event(%s, 1)', ev)), 'ok', 'the other one can');
  was := pg_temp.d(1); perform pg_temp.is(pg_temp.edit(lead, 1, '{"event": null, "numbers": {"units": 7}}'), 'ok', 'only the event'); d := pg_temp.d(1); perform pg_temp.ok(d.event_name is null and d.numbers = was.numbers and d.units = 200, 'the numbers stay');

  -- E06-REQ-28: days
  foreach r in array array['{"start": "2039-06-01", "end": "2039-06-02"}', '{"start": "2039-04-30"}', '{"start": "2039-05-12", "end": "2039-05-11"}', '{"end": "2039-05-09"}', '{"start": null}', '{"end": null}', '{"start": "-infinity"}', '{"end": "infinity"}'] loop perform pg_temp.is(pg_temp.edit(lead, 1, r::jsonb), '22023 Ngày chạy%', r); end loop;
  -- a VC deal on 15-16/05: it stops 1, and only warns 2, which has a Manual PO
  insert into deal_plan (sku, type, start_date, end_date, price, funding, units_per_day, ads_rate, uplift_type, missing, created_by, updated_by, status) select s, 'Best Deal', m + 14, m + 15, 25, 1, 10, .07, 1.15, '{"thiếu cost: FOB","thiếu giá đang bán"}', 'x', 'x', 'New' from unnest(array['ZG02', 'ZG03']) s;
  perform pg_temp.is(pg_temp.edit(lead, 1, '{"end": "2039-05-12"}'), 'ok', 'shorter');
  insert into deal_plan (sku, type, start_date, end_date, price, funding, units_per_day, ads_rate, uplift_type, missing, created_by, updated_by, status) values ('ZG01', 'Best Deal', m + 14, m + 15, 25, 1, 10, .07, 1.15, '{"thiếu cost: FOB","thiếu giá đang bán"}', 'x', 'x', 'New');
  perform pg_temp.is(pg_temp.edit(lead, 1, '{"end": "2039-05-15"}'), '22023 Trùng ngày với deal VC: Best Deal 15/05/2039%', 'on the days of a VC deal'); perform pg_temp.is(pg_temp.edit(lead, 2, '{"end": "2039-05-15"}'), 'ok', 'a Manual PO runs anyway'); perform pg_temp.is(pg_temp.edit(lead, 2, '{"price": 24}'), 'ok', 'and can be changed');
  -- a negative CM3
  perform pg_temp.is(pg_temp.edit(lead, 1, '{"price": 20, "numbers": {"cm3_deal": -2}}'), '22023 Lý do: CM3%', 'the reason of the edit is not that of the loss'); perform pg_temp.is(pg_temp.edit(lead, 1, '{"price": 20, "numbers": {"cm3_deal": -2}, "reason": "Đẩy tồn", "why": ""}'), '22023 Lý do sửa%', 'nor the other way round');
  perform pg_temp.is(pg_temp.edit(lead, 1, '{"price": 20, "numbers": {"cm3_deal": -2}, "reason": " Đẩy tồn "}'), 'ok', 'both'); d := pg_temp.d(1); c := pg_temp.log(1); perform pg_temp.ok((d.cm3_reason, d.cm3_reason_auto, c.new_value ->> 'why', c.new_value ->> 'reason') = ('Đẩy tồn', false, 'VM đồng ý', 'Đẩy tồn'), 'each in its own place');
  perform pg_temp.is(pg_temp.edit(lead, 2, '{"price": 20, "numbers": {"cm3_deal": -2}}'), 'ok', 'a Manual PO is a reason'); d := pg_temp.d(2); perform pg_temp.ok((d.cm3_reason, d.cm3_reason_auto) = ('Manual PO', true), 'written by itself');
  perform pg_temp.is(pg_temp.act(lead, 'explain_vm_deal', 1, 'Lý do mới'), 'ok', 'another reason'); perform pg_temp.ok((pg_temp.d(1)).cm3_reason = 'Lý do mới' and (pg_temp.log(1)).action = 'reason', 'stored');

  -- a deal that runs: the plan of its first day stays, the cost is that of now; its last day can move without its first day being looked at
  perform pg_temp.is(pg_temp.edit(lead, 8, format('{"end": "%s", "numbers": {"units_per_day": 99, "units_from": "2030-01-01", "price_now": 1, "price_source": "x", "ads_rate": 0.9, "units": 150, "cm3_normal": 2, "normal_price": 31}}', t + 5)::jsonb), 'ok', 'a running deal');
  d := pg_temp.d(8); perform pg_temp.ok(d.start_date = t - 1 and d.end_date = t + 5 and d.units = 150 and d.numbers @> '{"units_per_day": 10, "units_from": "2038-12-01", "price_now": 30, "price_source": "Buy Box (Keepa)", "ads_rate": 0.07, "cm3_normal": 2, "normal_price": 31}', 'E03-REQ-09');
  perform pg_temp.is(pg_temp.edit(lead, 8, format('{"start": "%s"}', t - 2)::jsonb), '22023 Ngày chạy%', 'no other day that is past');

  -- E06-REQ-27: runs again
  perform pg_temp.is(pg_temp.edit(lead, 3, '{}'), '22023 Ngày chạy: chọn cả%', 'days are needed'); perform pg_temp.is(pg_temp.edit(lead, 3, '{"start": "2039-05-05", "end": "2039-05-06", "why": " "}'), '22023%vì sao ASIN này chạy lại%', 'and a reason');
  perform pg_temp.is(pg_temp.edit(lead, 3, '{"start": "2039-05-14", "end": "2039-05-15"}'), '22023 Trùng ngày%', 'a VC deal'); perform pg_temp.is(pg_temp.edit(lead, 3, '{"start": "2039-05-05", "end": "2039-05-06", "numbers": {"cm3_deal": -1}}'), '22023 Lý do: CM3%', 'the old reason of the PIC does not count');
  perform pg_temp.is(pg_temp.edit(lead, 4, '{"price": 25, "funding": 3, "start": "2039-05-05", "end": "2039-05-06"}'), '22023%chưa có giá VM%', 'no price of the VM'); perform pg_temp.is(pg_temp.edit(lead, 5, '{"price": 25, "funding": 3, "start": "2039-05-05", "end": "2039-05-06"}'), '22023%còn chờ giá%', 'waits');
  perform pg_temp.is(pg_temp.edit(lead, 3, '{"start": "2039-05-05", "end": "2039-05-06"}'), 'ok', 'runs'); d := pg_temp.d(3); c := pg_temp.log(3);
  perform pg_temp.ok((d.final, d.final_reason, d.status, d.units, d.gmv, d.cm3_reason) is not distinct from ('run', null, 'returned', 100, 2500::numeric, null) and c.action = 'rerun' and c.old_value ->> 'final' = 'skip' and c.old_value ->> 'why' = 'Còn treo lúc khóa' and c.new_value ->> 'why' = 'VM đồng ý', 'stored');
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', lead)::text, true); v := take_vm_final(m) -> 'lines'; perform set_config('request.jwt.claims', '', true); perform pg_temp.ok(v @> jsonb_build_array(jsonb_build_object('asin', pg_temp.a(3))), 'and is in the next file');
  -- the VC deal that comes later is stopped by it
  perform pg_temp.is(pg_temp.try('zg.one@yes4all.com', format('select save_deal(null, null, ''{"sku": "ZG03", "type": "Best Deal", "price": 25, "funding": 1, "status": "New", "start_date": "2039-05-06", "end_date": "2039-05-07"}'', %L)', pg_temp.nums('{}'))), '22023 Trùng ngày với VM deal đã khóa%', 'VC against it');

  -- dropped, and once more
  perform pg_temp.is(pg_temp.act(lead, 'drop_vm_deal', 3, ' VM hủy '), 'ok', 'dropped'); d := pg_temp.d(3); c := pg_temp.log(3); perform pg_temp.ok((d.final, d.final_reason, d.gmv, d.price) is not distinct from ('skip', 'VM hủy', null, 25::numeric) and c.action = 'drop' and c.old_value ->> 'price' = '25' and c.new_value ->> 'why' = 'VM hủy', 'with its reason');
  perform pg_temp.is(pg_temp.act(lead, 'drop_vm_deal', 3, 'x'), '22023%', 'only once'); perform pg_temp.is(pg_temp.act(lead, 'drop_vm_deal', 5, 'x'), '22023%', 'one that waits has its own way'); perform pg_temp.is(pg_temp.edit(lead, 3, '{"start": "2039-05-05", "end": "2039-05-06"}'), 'ok', 'it can run again');

  -- E06-REQ-30: the cost came after the lock
  was := pg_temp.d(6); perform pg_temp.is(pg_temp.fill(lead, 6, pg_temp.nocost()), 'ok', 'still none'); perform pg_temp.ok(was is not distinct from pg_temp.d(6), 'nothing stored');
  perform pg_temp.is(pg_temp.fill(lead, 6, '{"cm3_deal": -1, "units": 5, "units_per_day": 1}'), 'ok', 'a loss'); d := pg_temp.d(6);
  perform pg_temp.ok((d.final, d.status, d.cm3, d.needs_reason, d.cm3_reason, d.units, d.numbers ->> 'units_per_day', d.warnings) is not distinct from ('run', 'accepted', -1::float8, true, null, 100, '10', array['Lowest', 'CM3 âm']), 'it still runs and waits for the reason'); perform pg_temp.ok((pg_temp.log(6)).action = 'fill', 'in the history');
  perform pg_temp.is(pg_temp.fill(mgr, 6, '{"cm3_deal": 5}'), 'ok', 'a second page'); perform pg_temp.ok((pg_temp.d(6)).cm3 = -1, 'stored once');
  perform pg_temp.is(pg_temp.edit(lead, 6, format('{"event": %s}', ev2)::jsonb), '22023 Lý do: CM3%', 'no edit without it'); perform pg_temp.is(pg_temp.act(lead, 'explain_vm_deal', 6, ' '), '22023 Lý do CM3%', 'empty'); perform pg_temp.is(pg_temp.act(lead, 'explain_vm_deal', 6, 'Đẩy tồn'), 'ok', 'written');
  d := pg_temp.d(6); perform pg_temp.ok((d.needs_reason, d.cm3_reason) = (false, 'Đẩy tồn'), 'done'); perform pg_temp.is(pg_temp.act(lead, 'explain_vm_deal', 8, 'x'), '22023%không âm%', 'no loss');
  perform pg_temp.is(pg_temp.fill(lead, 7, '{"cm3_deal": -1}'), 'ok', 'a Manual PO'); d := pg_temp.d(7); perform pg_temp.ok((d.needs_reason, d.cm3_reason, d.cm3_reason_auto) = (false, 'Manual PO', true), 'its reason by itself');
end $$;
rollback;
select 'all checks passed' result;
