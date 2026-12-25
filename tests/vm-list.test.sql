-- Tests of supabase_vm_list.sql: who may open, change, close and reopen a month's list, and what is refused. TEST DATABASE ONLY.
-- Run supabase_sku_edit.sql, supabase_deal_plan.sql and supabase_vm_list.sql on it first.
--   supabase db query --remote=<test project ref> -f tests/vm-list.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented people and months of 2037.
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
create function pg_temp.open(p_who text, p_month text) returns text language sql volatile as $$ select pg_temp.try(p_who, format('select open_vm_list(%L)', p_month)) $$;

insert into team_members (username, display_name, pic_name, role) values ('zv.lead', 'Zv Lead', null, 'leader'), ('zv.mgr', 'Zv Mgr', null, 'manager'), ('zv.pic', 'Zv Pic', 'Zv Pic', 'pic'), ('zv.two', 'Zv Two', 'Zv Two', 'pic'), ('zv.view', 'Zv View', null, 'viewer');
insert into team_members (username, display_name, role, active) values ('zv.gone', 'Zv Gone', 'leader', false);
insert into guest_accounts (email) values ('zv.guest@example.com');

do $$
declare lead text := 'zv.lead@yes4all.com'; who text; q text; this date := date_trunc('month', now() at time zone 'America/Los_Angeles')::date;
begin
  -- E04-REQ-03: nobody but a leader or manager
  foreach who in array array['zv.pic@yes4all.com', 'zv.view@yes4all.com', 'zv.guest@example.com', 'zv.gone@yes4all.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.ok(pg_temp.open(who, '2037-05-01') like '42501%', who || ' cannot open a list');
  end loop;
  perform pg_temp.ok(not exists (select 1 from vm_lists where month >= '2037-01-01'), 'nothing was opened');
  -- E04-REQ-01
  perform pg_temp.ok(pg_temp.open(lead, '2037-05-01') = 'ok', 'a leader opens a month');
  perform pg_temp.ok((select (status, opened_by, opened_by_name) = ('open', lead, 'Zv Lead') from vm_lists where month = '2037-05-01'), 'it is open, with who opened it');
  perform pg_temp.ok(pg_temp.open('zv.mgr@yes4all.com', '2037-06-01') = 'ok', 'a manager too');
  -- E04-REQ-02: once per month, no past month, and it says why
  perform pg_temp.ok(pg_temp.open('zv.mgr@yes4all.com', '2037-05-01') = 'PT409 Tháng 05/2037 đã có danh sách.', 'the same month again');
  perform pg_temp.ok((select opened_by = lead from vm_lists where month = '2037-05-01'), 'and the first one stays');
  perform pg_temp.ok(pg_temp.open(lead, (this - interval '1 month')::date::text) like '22023 Tháng % đã qua%', 'last month');
  perform pg_temp.ok(pg_temp.open(lead, this::text) in ('ok', 'PT409 Tháng ' || to_char(this, 'MM/YYYY') || ' đã có danh sách.'), 'the month in progress');
  foreach q in array array['2037-07-02', 'infinity', '-infinity'] loop perform pg_temp.ok(pg_temp.open(lead, q) like '22023%', 'not a month: ' || q); end loop;
  perform pg_temp.ok(pg_temp.try(lead, 'select open_vm_list(null)') like '22023%', 'no month');
  -- E04-REQ-17: no direct write, not even the leader
  foreach who in array array[lead, 'zv.pic@yes4all.com', 'zv.guest@example.com', 'anon'] loop
    foreach q in array array['insert into vm_lists (month, opened_by) values (''2037-08-01'', ''x'')', 'update vm_lists set opened_by_name = ''x'' where month = ''2037-05-01''', 'delete from vm_lists where month = ''2037-05-01''', 'truncate vm_lists'] loop
      perform pg_temp.ok(pg_temp.try(who, q) like '42501%', who || ' cannot: ' || q);
    end loop;
  end loop;
  -- E04-REQ-16: every member reads (a guest in a read-only request, see the REST check); not signed in: refused; a stranger sees nothing
  foreach who in array array[lead, 'zv.pic@yes4all.com', 'zv.view@yes4all.com'] loop
    perform pg_temp.ok(pg_temp.try(who, 'do $x$ begin if (select count(*) from (select month, status, opened_at, opened_by_name from vm_lists where month >= ''2037-01-01'') x) <> 2 then raise exception ''none''; end if; end $x$') = 'ok', who || ' reads the lists');
    perform pg_temp.ok(pg_temp.try(who, 'select opened_by from vm_lists') like '42501%', 'the email is not readable');
  end loop;
  perform pg_temp.ok(pg_temp.try('anon', 'select month from vm_lists') like '42501%', 'not signed in');
  perform pg_temp.ok(pg_temp.try('nobody@example.com', 'do $x$ begin if exists (select month from vm_lists) then raise exception ''seen''; end if; end $x$') = 'ok', 'a stranger sees no list');
end $$;
insert into skus (sku, product_name, asin, main_pl, pic, lifecycle, channel) values
  ('ZV01', 'One', 'B0ZV000001', 'Zv Line A', 'Zv Pic', 'Normal', 'DI'), ('ZV02', 'Two', 'B0ZV000002', 'Zv Line A', 'Zv Pic', 'Normal', 'DI'), ('ZV03', 'Three', 'B0ZV000003', 'Zv Line A', 'Zv Pic', 'Normal', null),
  ('ZV04', 'Four', 'B0ZV000004', 'Zv Line B', 'Zv Two', 'Normal', 'DI'), ('ZV05', 'Five', 'B0ZV000005', 'Zv Line B', 'Zv Two', 'Normal', 'AVC spt'), ('ZV06', 'Six', ' ', 'Zv Line B', 'Zv Two', 'Normal', 'DI'),
  ('ZV07', 'Seven', 'B0ZV000007', 'Zv Line C', null, 'Normal', 'DI'), ('ZV08', 'Eight', 'B0ZV000008', 'Zv Line B', 'Zv Two', 'Normal', 'DI');
-- p_items: 'ZV01:0 ZV02:3' = SKU and the rev the page showed
create function pg_temp.save(p_who text, p_op text, p_items text, p_start text default null, p_end text default null, p_month text default '2037-05-01') returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_vm_items(%L, %L, %L, %L, %L)', p_month, p_op,
    (select jsonb_agg(jsonb_build_object('sku', split_part(x, ':', 1), 'rev', split_part(x, ':', 2)::int)) from regexp_split_to_table(p_items, ' ') x), p_start, p_end))
$$;
create function pg_temp.done(p_who text, p_pic text, p_skus text, p_month text default '2037-05-01') returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select mark_vm_done(%L, %L, %L)', p_month, p_pic, string_to_array(p_skus, ' ')))
$$;
create function pg_temp.lines(p_skus text, p_more jsonb default '{}') returns jsonb language sql volatile as $$
  select jsonb_agg(jsonb_build_object('sku', x, 'asin', trim(s.asin), 'name', s.product_name, 'pic', coalesce(s.pic, 'Unassigned'), 'why', 'over', 'y4a', 300, 'amz', 10, 'inc', 5, 'ams', 100, 'moc', 3.1, 'after', 3.15) || p_more)
  from string_to_table(p_skus, ' ') x left join skus s on s.sku = x
$$;
create function pg_temp.close(p_who text, p_lines jsonb, p_rev int default null, p_month date default '2037-05-01') returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select close_vm_list(%L, %s, %L)', p_month, coalesce(p_rev, (select rev from vm_lists where month = p_month)), p_lines))
$$;
create function pg_temp.item(p_sku text) returns vm_list_items language sql volatile as $$ select * from vm_list_items where month = '2037-05-01' and sku = p_sku $$;
create function pg_temp.fresh(p_pic text) returns boolean language sql volatile as $$ select not changed from vm_list_done where month = '2037-05-01' and pic = p_pic $$;

do $$
declare lead text := 'zv.lead@yes4all.com'; mgr text := 'zv.mgr@yes4all.com'; one text := 'zv.pic@yes4all.com'; two text := 'zv.two@yes4all.com'; who text; q text; r text; n int;
  today date := (now() at time zone 'America/Los_Angeles')::date; this text := date_trunc('month', now() at time zone 'America/Los_Angeles')::date::text;
begin
  -- E04-REQ-27, 35, 44: no write by viewer, guest, a locked leader, a stranger, or without signing in
  foreach who in array array['zv.view@yes4all.com', 'zv.guest@example.com', 'zv.gone@yes4all.com', 'nobody@example.com', 'anon'] loop
    foreach q in array array['add', 'remove', 'restore', 'dates'] loop perform pg_temp.ok(pg_temp.save(who, q, 'ZV01:0') like '42501%', who || ' cannot ' || q); end loop;
    perform pg_temp.ok(pg_temp.done(who, 'Zv Pic', 'ZV01') like '42501%', who || ' cannot report done');
    perform pg_temp.ok(pg_temp.close(who, pg_temp.lines('ZV01')) like '42501%', who || ' cannot close');
    perform pg_temp.ok(pg_temp.try(who, 'select reopen_vm_list(''2037-05-01'')') like '42501%', who || ' cannot reopen');
  end loop;
  -- E04-REQ-26: a PIC their own SKUs only, all or nothing; leader and manager any
  perform pg_temp.ok(pg_temp.save(one, 'add', 'ZV01:0 ZV04:0') = '42501 SKU ZV04 không thuộc bạn.', 'the SKU of another PIC');
  perform pg_temp.ok(pg_temp.save(one, 'remove', 'ZV07:0') like '42501%' and pg_temp.save(one, 'dates', 'ZV04:0', '2037-05-02', '2037-05-03') like '42501%' and pg_temp.save(one, 'add', 'ZV99:0') like '42501%', 'nor remove or date one');
  perform pg_temp.ok(not exists (select 1 from vm_list_items where month = '2037-05-01'), 'nothing was saved');
  -- E04-REQ-20, 21
  perform pg_temp.ok(pg_temp.save(one, 'add', 'ZV01:0') = 'ok' and (pg_temp.item('ZV01')).added, 'a PIC adds their SKU');
  perform pg_temp.ok(pg_temp.save(mgr, 'add', 'ZV04:0 ZV07:0') = 'ok', 'a manager any SKU');
  perform pg_temp.ok(pg_temp.save(two, 'add', 'ZV05:0') = '22023 SKU ZV05 thuộc kênh SPT, không tham gia VM deal.', 'SPT');
  perform pg_temp.ok(pg_temp.save(two, 'add', 'ZV06:0') like '22023 SKU ZV06 chưa có ASIN%', 'no ASIN');
  perform pg_temp.ok(pg_temp.save(lead, 'add', 'ZV99:0') = '22023 SKU ZV99 không có trên dashboard.', 'an unknown SKU');
  foreach q in array array['ZV05:0', 'ZV06:0'] loop perform pg_temp.ok(pg_temp.save(lead, 'dates', q, '2037-05-02', '2037-05-03') like '22023%' and pg_temp.save(lead, 'restore', q) like '22023%', 'no way around it: ' || q); end loop;
  -- E04-REQ-19: removed, with who did it; taken back as it was
  perform pg_temp.ok(pg_temp.save(one, 'remove', 'ZV02:0') = 'ok' and (pg_temp.item('ZV02')).removed and (pg_temp.item('ZV02')).updated_by_name = 'Zv Pic', 'removed by the PIC');
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV02:1', '2037-05-02', '2037-05-03') like '22023%đã bớt%', 'no dates while it is removed');
  perform pg_temp.ok(pg_temp.save(one, 'restore', 'ZV02:1') = 'ok' and not (pg_temp.item('ZV02')).removed and not (pg_temp.item('ZV02')).added, 'back, not as "PIC thêm"');
  perform pg_temp.ok(pg_temp.save(one, 'remove', 'ZV01:1') = 'ok' and pg_temp.save(one, 'restore', 'ZV01:2') = 'ok' and (pg_temp.item('ZV01')).added, 'one that was added stays "PIC thêm"');
  -- E04-REQ-22, 23
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV01:3 ZV02:2 ZV03:0', '2037-05-27', '2037-06-05') = 'ok', 'three at once, into the next month');
  perform pg_temp.ok((select count(*) from vm_list_items where month = '2037-05-01' and start_date = '2037-05-27' and end_date = '2037-06-05') = 3, 'all three are stored');
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV01:4', '2037-06-01', '2037-06-05') = '22023 Ngày bắt đầu phải nằm trong tháng 05/2037.' and pg_temp.save(one, 'dates', 'ZV01:4', '2037-04-30', '2037-05-05') like '22023%', 'the start in another month');
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV01:4', '2037-05-25', '2037-05-22') like '22023 Ngày kết thúc%', 'the end before the start');
  foreach q in array array['2037-05-25,', ',2037-05-25', '2037-05-25,infinity', 'infinity,infinity'] loop
    perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV01:4', nullif(split_part(q, ',', 1), ''), nullif(split_part(q, ',', 2), '')) like '22023%', 'half a period: ' || q); end loop;
  perform pg_temp.open(lead, this);
  select rev into n from vm_list_items where month = this::date and sku = 'ZV01';
  if extract(day from today) > 1 then
    perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV01:' || coalesce(n, 0), (today - 1)::text, today::text, this) like '22023 Ngày bắt đầu % đã qua%', 'the start before today');
  end if;
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV01:' || coalesce(n, 0), today::text, today::text, this) = 'ok', 'today, for one day');
  perform pg_temp.ok((pg_temp.item('ZV01')).start_date = '2037-05-27', 'the refused ones changed nothing');
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV03:1') = 'ok' and (pg_temp.item('ZV03')).start_date is null, 'dates taken off again');
  -- E04-REQ-40: the second of two people is refused, and all or nothing
  perform pg_temp.ok(pg_temp.save(lead, 'remove', 'ZV03:2') = 'ok', 'the leader first');
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV03:2 ZV02:3', '2037-05-10', '2037-05-12') like 'PT409 Vừa có người đổi: ZV03.%', 'then the PIC, on what they saw before');
  perform pg_temp.ok(pg_temp.save(one, 'add', 'ZV03:0') like 'PT409%' and (pg_temp.item('ZV02')).start_date = '2037-05-27', 'nothing of it is stored');
  perform pg_temp.ok(pg_temp.try(one, 'select save_vm_items(''2037-05-01'', ''remove'', ''[{"sku": "ZV01"}]'')') like 'PT409%', 'a request that does not say what it saw');
  foreach q in array array['null', '[]', '{}', '[{"sku": null, "rev": 0}]', '[{"sku": "ZV01", "rev": 4}, {"sku": "ZV01", "rev": 4}]'] loop
    perform pg_temp.ok(pg_temp.try(one, format('select save_vm_items(''2037-05-01'', ''remove'', %L)', q)) like '22023%', 'not a request: ' || q); end loop;
  perform pg_temp.ok(pg_temp.save(lead, 'drop', 'ZV01:4') like '22023%' and pg_temp.save(lead, 'add', 'ZV01:0', p_month => '2037-07-01') like '22023%', 'no such change, no such list');
  -- E04-REQ-28, 29
  perform pg_temp.ok(pg_temp.done(one, 'Zv Two', 'ZV04') like '42501%' and pg_temp.done(one, 'Unassigned', 'ZV07') like '42501%', 'a PIC reports only their own');
  perform pg_temp.ok(pg_temp.done(one, 'Zv Pic', 'ZV01 ZV02 ZV03') like 'PT409%', 'not with one the leader removed');
  perform pg_temp.ok(pg_temp.done(one, 'Zv Pic', 'ZV02') like 'PT409%', 'nor without one that was added');
  perform pg_temp.ok(pg_temp.done(one, 'Zv Pic', 'ZV01 ZV04') like 'PT409%', 'nor with the SKU of somebody else');
  perform pg_temp.ok(pg_temp.done(one, 'Zv Pic', 'ZV01 ZV02') = 'ok' and pg_temp.fresh('Zv Pic'), 'done');
  perform pg_temp.ok(pg_temp.done(lead, 'Unassigned', 'ZV07') = 'ok' and pg_temp.fresh('Unassigned'), 'the leader for the SKUs without a PIC');
  perform pg_temp.ok(pg_temp.done(lead, 'Nobody', '') like '22023%', 'an unknown PIC');
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV02:3', '2037-05-10', '2037-05-12') = 'ok' and pg_temp.fresh('Zv Pic'), 'other dates: still done');
  perform pg_temp.ok(pg_temp.save(lead, 'remove', 'ZV02:4') = 'ok' and not pg_temp.fresh('Zv Pic') and pg_temp.fresh('Unassigned'), 'one removed: not done any more, the others are');
  perform pg_temp.ok(pg_temp.save(one, 'restore', 'ZV02:5') = 'ok' and not pg_temp.fresh('Zv Pic'), 'taken back: still to be reported again');
  perform pg_temp.ok(pg_temp.done(one, 'Zv Pic', 'ZV02 ZV01') = 'ok' and pg_temp.fresh('Zv Pic'), 'done again');

  -- E04-REQ-21, 34, 35, 40: what cannot be closed. The list: ZV01, ZV02 (dated), ZV04, ZV07 (added), and ZV08, which the page suggests
  perform pg_temp.ok(pg_temp.close(one, pg_temp.lines('ZV01 ZV02 ZV04 ZV07 ZV08')) like '42501%', 'a PIC cannot close');
  perform pg_temp.ok(pg_temp.close(lead, '[]') = '22023 Danh sách trống, chưa chốt được.' and pg_temp.close(lead, 'null') like '22023%', 'an empty list');
  perform pg_temp.ok(pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV04 ZV07 ZV05')) like '22023%SPT%' and pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV04 ZV07 ZV06')) like '22023%chưa có ASIN%'
    and pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV04 ZV07 ZV99')) like '22023%không có trên dashboard%', 'SPT, no ASIN, unknown');
  perform pg_temp.ok(pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV04 ZV07 ZV03')) like 'PT409%ZV03%' and pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV04')) like 'PT409%ZV07%', 'one that was removed, without one that was added');
  perform pg_temp.ok(pg_temp.close(lead, pg_temp.lines('ZV01 ZV01 ZV02 ZV04 ZV07')) like '22023%', 'one twice');
  foreach q in array array['{"y4a": -1}', '{"y4a": null}', '{"ams": "NaN"}', '{"ams": 0}', '{"moc": null}', '{"why": "spt"}', '{"why": null}'] loop
    perform pg_temp.ok(pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV04 ZV07', q::jsonb)) like '22023 Số liệu%', 'numbers: ' || q); end loop;
  foreach q in array array['{"asin": "B0ZV00000X"}', '{"name": "Other"}', '{"pic": "Zv Two x"}'] loop
    perform pg_temp.ok(pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV04 ZV07', q::jsonb)) like 'PT409%', 'not what skus says: ' || q); end loop;
  select rev into n from vm_lists where month = '2037-05-01';
  perform pg_temp.ok(pg_temp.save(two, 'dates', 'ZV08:0', '2037-05-04', '2037-05-06') = 'ok', 'a PIC changes something while the leader looks');
  perform pg_temp.ok(pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV04 ZV07 ZV08'), n) = 'PT409 Danh sách vừa có người đổi. Xem lại rồi chốt lần nữa.', 'the leader is refused');
  perform pg_temp.ok((select (status, close_no) = ('open', 0) from vm_lists where month = '2037-05-01') and not exists (select 1 from vm_list_lines where month = '2037-05-01'), 'none of these closed it');
  -- E04-REQ-31
  perform pg_temp.ok(pg_temp.close(mgr, pg_temp.lines('ZV01 ZV02 ZV04') || pg_temp.lines('ZV07 ZV08', '{"ams": 0, "moc": null, "after": null, "why": "nosales"}')) = 'ok', 'a manager closes it');
  perform pg_temp.ok((select (status, close_no, closed_by, closed_by_name) = ('closed', 1, mgr, 'Zv Mgr') and closed_at is not null from vm_lists where month = '2037-05-01'), 'who and when');
  perform pg_temp.ok((select (asin, product_name, pic, main_pl, added, why, start_date, end_date, y4a, amz, inc, ams, moc, moc_after) = ('B0ZV000001', 'One', 'Zv Pic', 'Zv Line A', true, 'over', date '2037-05-27', date '2037-06-05', 300, 10, 5, 100, 3.1, 3.15)
    from vm_list_lines where month = '2037-05-01' and sku = 'ZV01'), 'a line has all of it');
  perform pg_temp.ok((select (pic, added, moc is null, start_date is null) = ('Unassigned', true, true, true) from vm_list_lines where month = '2037-05-01' and sku = 'ZV07'), 'one without PIC, sales or dates');
  update skus set product_name = 'Renamed', pic = 'Zv Two', asin = 'B0ZV00000Z' where sku = 'ZV01';
  perform pg_temp.ok((select (asin, product_name, pic) = ('B0ZV000001', 'One', 'Zv Pic') from vm_list_lines where month = '2037-05-01' and sku = 'ZV01'), 'a line does not follow the SKU list');
  update skus set product_name = 'One', pic = 'Zv Pic', asin = 'B0ZV000001' where sku = 'ZV01';
  -- E04-REQ-36: closed, only the dates
  foreach who in array array[lead, two] loop
    perform pg_temp.ok(pg_temp.save(who, 'remove', 'ZV04:1') like 'PT409%đã chốt%' and pg_temp.save(who, 'add', 'ZV05:0') like 'PT409%đã chốt%' and pg_temp.save(who, 'restore', 'ZV04:1') like 'PT409%đã chốt%', who || ' cannot add or remove');
  end loop;
  perform pg_temp.ok(pg_temp.done(two, 'Zv Two', 'ZV04 ZV08') like 'PT409%' and pg_temp.close(lead, pg_temp.lines('ZV01')) like 'PT409%', 'nor report done, nor close it again');
  perform pg_temp.ok(pg_temp.save(two, 'dates', 'ZV04:1', '2037-05-11', '2037-05-12') = 'ok' and (pg_temp.item('ZV04')).start_date = '2037-05-11', 'a PIC chooses the dates');
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV03:3', '2037-05-11', '2037-05-12') = '22023 SKU ZV03 không có trong danh sách đã chốt.', 'not of one that is not on it');
  perform pg_temp.ok((select (moc, start_date is null) = (3.1, true) from vm_list_lines where month = '2037-05-01' and sku = 'ZV04'), 'the stored line stays');
  -- E04-REQ-43, 44
  perform pg_temp.ok(pg_temp.try(one, 'select reopen_vm_list(''2037-05-01'')') like '42501%' and pg_temp.try(lead, 'select reopen_vm_list(''2037-06-01'')') like 'PT409%', 'not by a PIC, not an open one');
  perform pg_temp.ok(pg_temp.try(lead, 'select reopen_vm_list(''2037-05-01'')') = 'ok', 'the leader reopens it');
  perform pg_temp.ok((select (status, closed_at is null) = ('open', true) from vm_lists where month = '2037-05-01'), 'open again');
  perform pg_temp.ok((pg_temp.item('ZV01')).added and (pg_temp.item('ZV03')).removed and (pg_temp.item('ZV04')).start_date = '2037-05-11' and pg_temp.fresh('Zv Pic'), 'every choice is still there');
  perform pg_temp.ok(pg_temp.save(one, 'add', 'ZV03:3') = 'ok' and pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV03 ZV04 ZV07 ZV08')) = 'ok', 'one more, closed again');
  perform pg_temp.ok((select array_agg(c order by close_no) = array[5, 6] from (select close_no, count(*)::int c from vm_list_lines where month = '2037-05-01' group by 1) x), 'both closings are kept');
  -- E04-REQ-41
  perform pg_temp.ok((select array_agg(distinct action order by action) = array['add', 'close', 'dates', 'done', 'open', 'remove', 'reopen', 'restore'] and bool_and(changed_by is not null and changed_by_name like 'Zv %' and new_value is not null)
    from vm_list_changes where month = '2037-05-01'), 'every kind of change, with who');
  perform pg_temp.ok((select (old_value, new_value, changed_by) = ('{"added": true, "removed": false, "start": null, "end": null}'::jsonb, '{"added": true, "removed": false, "start": "2037-05-11", "end": "2037-05-12"}'::jsonb, two)
    from vm_list_changes where month = '2037-05-01' and sku = 'ZV04' and action = 'dates'), 'old and new value');
  perform pg_temp.ok((select count(*) = 2 and min((new_value ->> 'count')::int) = 5 from vm_list_changes where month = '2037-05-01' and action = 'close'), 'two closings');
  perform pg_temp.ok((select count(*) = 1 and min(old_value ->> 'closed_by_name') = 'Zv Mgr' from vm_list_changes where month = '2037-05-01' and action = 'reopen' and changed_by_name = 'Zv Lead'), 'who reopened it, and whose closing');
  -- E04-REQ-42: a SKU on a list can be hidden, not deleted
  foreach q in array array['ZV01', 'ZV08'] loop
    perform pg_temp.ok(pg_temp.try(lead, format('select save_sku_changes(null, null, %L)', jsonb_build_array(q))) like '22023 SKU ' || q || '%danh sách VM%', q || ' cannot be deleted'); end loop;
  perform pg_temp.ok(pg_temp.try(lead, 'select save_sku_changes(''[{"sku": "ZV01", "field": "lifecycle", "from": "Normal", "to": "Withdrawal"}]'')') = 'ok', 'it can be changed');
  perform pg_temp.ok(not sku_used('ZV05'), 'one that is on no list');
  insert into inventory_sellable (country, sku, inv_y4a, inv_amz) values ('USA', 'ZV05', 12, 7);
  perform pg_temp.ok(not sku_used('ZV05'), '19 units, no sales: no open list suggests it');
  update inventory_sellable set inv_amz = 8 where country = 'USA' and sku = 'ZV05';
  perform pg_temp.ok(sku_used('ZV05'), '20 units: an open list may');
  -- E04-REQ-16, 17: everybody signed in reads, nobody writes or reads an email
  foreach q in array array['vm_list_items', 'vm_list_done', 'vm_list_lines', 'vm_list_changes'] loop
    perform pg_temp.ok(pg_temp.try('zv.view@yes4all.com', format('do $x$ begin if not exists (select month from %I where month = ''2037-05-01'') then raise exception ''none''; end if; end $x$', q)) = 'ok', 'a viewer reads ' || q);
    perform pg_temp.ok(pg_temp.try('nobody@example.com', format('do $x$ begin if exists (select month from %I) then raise exception ''seen''; end if; end $x$', q)) = 'ok' and pg_temp.try('anon', format('select month from %I', q)) like '42501%', 'a stranger does not read ' || q);
    foreach who in array array[lead, one] loop
      foreach r in array array['delete from %I', 'update %I set month = ''2037-06-01''', 'insert into %I (month) values (''2037-06-01'')', 'truncate %I'] loop
        perform pg_temp.ok(pg_temp.try(who, format(r, q)) like '42501%', who || ' cannot: ' || format(r, q)); end loop;
    end loop;
  end loop;
  foreach q in array array['select event_id from vm_list_items', 'select event_id, event_name from vm_list_lines'] loop perform pg_temp.ok(pg_temp.try('zv.view@yes4all.com', q) = 'ok', 'a viewer reads the events: ' || q); end loop;
  foreach q in array array['select updated_by from vm_list_items', 'select done_by from vm_list_done', 'select changed_by from vm_list_changes', 'select closed_by from vm_lists', 'select vm_sku_bad(''ZV01'')'] loop perform pg_temp.ok(pg_temp.try(lead, q) like '42501%', 'not readable: ' || q); end loop;
end $$;

-- Story 4.3: the event of an ASIN. p_items as above, one event for all of them
create function pg_temp.ev(p_who text, p_event bigint, p_items text, p_start text default null, p_end text default null) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_vm_items(''2037-09-01'', ''event'', %L, %L, %L)',
    (select jsonb_agg(jsonb_build_object('sku', split_part(x, ':', 1), 'rev', split_part(x, ':', 2)::int, 'event', p_event)) from regexp_split_to_table(p_items, ' ') x), p_start, p_end))
$$;
create function pg_temp.has(p_sku text) returns text language sql volatile as $$ select concat_ws(' ', event_id, start_date, end_date, rev) from vm_list_items where month = '2037-09-01' and sku = p_sku $$;
do $$
declare lead text := 'zv.lead@yes4all.com'; mgr text := 'zv.mgr@yes4all.com'; one text := 'zv.pic@yes4all.com'; two text := 'zv.two@yes4all.com'; who text; a bigint; b bigint; sep text := '2037-09-01'; n int; r text;
begin
  insert into deal_events (name, start_date, end_date, slots, updated_by) values ('Zv Event', '2037-09-05', '2037-09-15', '[{"start": "2037-09-05", "end": "2037-09-10"}]', 'x') returning id into a;
  insert into deal_events (name, start_date, end_date, updated_by) values ('Zv Other', '2037-09-05', '2037-09-15', 'x') returning id into b;
  perform pg_temp.ok(pg_temp.open(lead, sep) = 'ok', 'a list for the events');
  -- E04-REQ-24: with the days, without them, without an event
  perform pg_temp.ok(pg_temp.ev(one, a, 'ZV01:0 ZV02:0', '2037-09-05', '2037-09-10') = 'ok' and pg_temp.has('ZV01') = a || ' 2037-09-05 2037-09-10 1' and pg_temp.has('ZV02') = a || ' 2037-09-05 2037-09-10 1', 'event and days for two');
  perform pg_temp.ok(pg_temp.ev(two, a, 'ZV04:0') = 'ok' and pg_temp.has('ZV04') = a || ' 1', 'an event alone');
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV02:1', '2037-09-07', '2037-09-12', sep) = 'ok' and pg_temp.has('ZV02') = a || ' 2037-09-07 2037-09-12 2', 'other days keep the event');
  perform pg_temp.ok(pg_temp.ev(one, b, 'ZV01:1 ZV02:2') = 'ok' and pg_temp.has('ZV01') = b || ' 2037-09-05 2037-09-10 2' and pg_temp.has('ZV02') = b || ' 2037-09-07 2037-09-12 3', 'another event: everyone keeps their days');
  perform pg_temp.ok(pg_temp.save(one, 'dates', 'ZV02:3', p_month => sep) = 'ok' and pg_temp.has('ZV02') = b || ' 4', 'days taken off, the event stays');
  perform pg_temp.ok(pg_temp.ev(one, null, 'ZV02:4') = 'ok' and pg_temp.has('ZV02') = '5', 'event taken off');
  perform pg_temp.ok(pg_temp.try(one, format('select save_vm_items(%L, ''dates'', ''[{"sku": "ZV03", "rev": 0, "event": %s}]'', ''2037-09-08'', ''2037-09-09'')', sep, a)) = 'ok' and pg_temp.has('ZV03') = a || ' 2037-09-08 2037-09-09 1', 'dates and event');
  perform pg_temp.ok(pg_temp.try(one, format('select save_vm_items(%L, ''dates'', ''[{"sku": "ZV03", "rev": 1, "event": %s}]'')', sep, b)) = 'ok' and pg_temp.has('ZV03') = b || ' 2', 'the days off and another event, in one save');
  perform pg_temp.ok(pg_temp.save(one, 'remove', 'ZV03:2', p_month => sep) = 'ok', 'off the list again');
  perform pg_temp.ok(pg_temp.ev(one, a, 'ZV01:2', '2037-10-01', '2037-10-02') like '22023 Ngày bắt đầu%' and pg_temp.ev(one, a, 'ZV01:2', '2037-09-05') like '22023%' and pg_temp.ev(one, a, 'ZV01:2', '2037-09-05', '2037-09-04') like '22023%', 'wrong days with an event');
  perform pg_temp.ok(pg_temp.ev(one, -1, 'ZV01:2') like '22023 Event này vừa bị xóa%' and pg_temp.has('ZV01') = b || ' 2037-09-05 2037-09-10 2', 'no such event, nothing stored');
  perform pg_temp.ok(pg_temp.ev(one, a, 'ZV01:1') like 'PT409%', 'somebody changed it meanwhile');
  -- RULE-12: own SKUs, and not by a viewer, a guest or without signing in
  perform pg_temp.ok(pg_temp.ev(one, a, 'ZV04:1') = '42501 SKU ZV04 không thuộc bạn.', 'the SKU of another PIC');
  foreach who in array array['zv.view@yes4all.com', 'zv.guest@example.com', 'zv.gone@yes4all.com', 'nobody@example.com', 'anon'] loop perform pg_temp.ok(pg_temp.ev(who, a, 'ZV01:2') like '42501%', who || ' cannot set an event'); end loop;
  perform pg_temp.ok(pg_temp.ev(two, a, 'ZV05:0') like '22023%SPT%', 'SPT');
  perform pg_temp.ok(pg_temp.done(one, 'Zv Pic', 'ZV01', sep) = 'ok' and pg_temp.ev(one, a, 'ZV01:2') = 'ok', 'reported done, then an event');
  perform pg_temp.ok((select not changed from vm_list_done where month = sep::date and pic = 'Zv Pic'), 'an event does not end "Xong"');
  -- the history: one entry, with the names
  perform pg_temp.ok((select (old_value ->> 'event', new_value ->> 'event', new_value ->> 'start', changed_by_name) = ('Zv Other', 'Zv Event', '2037-09-05', 'Zv Pic') from vm_list_changes where month = sep::date and sku = 'ZV01' order by id desc limit 1), 'old and new event');
  perform pg_temp.ok((select bool_and(action = 'dates') from vm_list_changes where month = sep::date and sku = 'ZV01'), 'as a change of the dates');
  -- E04-REQ-45: ZV01 and ZV04 have it
  r := pg_temp.try(lead, format('select delete_deal_event(%s, 1)', a)); perform pg_temp.ok(r = '22023 Còn 2 ASIN trong danh sách VM tháng 09/2037 đang gắn với event này nên không xóa được.', r);
  -- E04-REQ-46: closed with the event, which can change afterwards
  n := (select rev from vm_lists where month = sep::date);
  perform pg_temp.ok(pg_temp.close(lead, pg_temp.lines('ZV01 ZV02'), n, sep::date) like 'PT409%ZV04%', 'one with only an event cannot be left out');
  perform pg_temp.ok(pg_temp.close(lead, pg_temp.lines('ZV01 ZV02 ZV04'), n, sep::date) = 'ok', 'closed');
  perform pg_temp.ok((select string_agg(concat_ws(' ', sku, event_id, event_name), ', ' order by sku) = format('ZV01 %s Zv Event, ZV02, ZV04 %s Zv Event', a, a) from vm_list_lines where month = sep::date), 'the event of each line');
  perform pg_temp.ok(pg_temp.ev(one, b, 'ZV01:3') = 'ok' and pg_temp.has('ZV01') = b || ' 2037-09-05 2037-09-10 4' and pg_temp.ev(mgr, b, 'ZV02:5') = 'ok' and pg_temp.ev(lead, null, 'ZV02:6') = 'ok', 'PIC, manager and leader change it');
  perform pg_temp.ok(pg_temp.ev(one, b, 'ZV04:1') like '42501%' and pg_temp.ev(one, b, 'ZV03:3') like '22023%đã chốt%', 'not of another PIC, not one that is not on it');
  perform pg_temp.ok((select event_name = 'Zv Event' from vm_list_lines where month = sep::date and sku = 'ZV01'), 'the stored line stays');
  update skus set channel = 'AVC spt' where sku = 'ZV04';
  r := pg_temp.try(lead, format('select delete_deal_event(%s, 1)', a)); perform pg_temp.ok(r like '22023 Còn 1 ASIN trong%', 'a closed line counts whatever its SKU became: ' || r);
  update skus set channel = 'DI' where sku = 'ZV04';
  perform pg_temp.ok(pg_temp.try(lead, format('select reopen_vm_list(%L)', sep)) = 'ok' and pg_temp.has('ZV01') = b || ' 2037-09-05 2037-09-10 4' and pg_temp.has('ZV04') = a || ' 1', 'reopened: the events are there');
  -- deleting: not while an ASIN on the list has it; one that was removed does not count, and loses it
  perform pg_temp.ok(pg_temp.save(two, 'remove', 'ZV04:1', p_month => sep) = 'ok' and pg_temp.has('ZV04') = a || ' 2', 'removed with its event');
  perform pg_temp.ok(pg_temp.ev(two, b, 'ZV04:2') like '22023%đã bớt%', 'no event while it is removed');
  perform pg_temp.ok(pg_temp.try(lead, format('select delete_deal_event(%s, 1)', a)) = 'ok' and pg_temp.has('ZV04') = '2', 'the event can go');
  perform pg_temp.ok(pg_temp.save(two, 'restore', 'ZV04:2', p_month => sep) = 'ok' and (select event_name = 'Zv Event' from vm_list_lines where month = sep::date and sku = 'ZV04'), 'the ASIN comes back without it, the closing keeps the name');
  insert into deal_plan (sku, type, start_date, end_date, price, funding, event_id, created_by, updated_by) values ('ZV01', 'Coupon', '2037-09-05', '2037-09-06', 20, 1, b, 'x', 'x');
  r := pg_temp.try(lead, format('select delete_deal_event(%s, 1)', b)); perform pg_temp.ok(r = '22023 Còn 1 deal, 1 ASIN trong danh sách VM tháng 09/2037 đang gắn với event này nên không xóa được.', r);
end $$;
rollback;
select 'all checks passed' result;
