-- Tests of supabase_sku_edit.sql: who may change what. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/sku-edit.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented SKUs.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
-- runs a statement as somebody: 'ok' or the error code
create function pg_temp.try(p_who text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' when 'service_role' then '{"role":"service_role"}'
    else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case when p_who in ('anon', 'service_role') then p_who else 'authenticated' end, true);
  execute p_sql;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then return sqlstate;   -- the role is back too: set inside the block
end $$;
-- p_rows: 'SKU field from>to' per line, from '-' = null
create function pg_temp.save(p_who text, variadic p_rows text[]) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_sku_changes(%L)', (select jsonb_agg(jsonb_build_object('sku', m[1], 'field', m[2], 'from', nullif(m[3], '-'), 'to', m[4]))
    from unnest(p_rows) x, regexp_match(x, '^(\S+) (\S+) (.*)>(.*)$') m)))
$$;
create function pg_temp.add(p_who text, p_sku text, p_pl text, p_pic text, p_asin text) returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select save_sku_changes(null, %L)', jsonb_build_array(jsonb_build_object('sku', p_sku, 'product_name', 'New', 'asin', p_asin, 'main_pl', p_pl, 'pic', p_pic))))
$$;
create function pg_temp.now_is(p_sku text, p_pic text, p_lc text) returns boolean language sql volatile as $$
  select pic = p_pic and lifecycle is not distinct from p_lc from skus where sku = p_sku
$$;

insert into team_members (username, display_name, pic_name, role) values ('zs.lead', 'Zs Lead', null, 'leader'), ('zs.mgr', 'Zs Mgr', null, 'manager'),
  ('zs.one', 'Zs One', 'Zs One', 'pic'), ('zs.two', 'Zs Two', 'Zs Two', 'pic'), ('zs.view', 'Zs View', 'Zs One', 'viewer'), ('zs.free', 'Zs Free', 'Zs Free', 'pic');
insert into team_members (username, display_name, pic_name, role, active) values ('zs.gone', 'Zs Gone', 'Zs Gone', 'pic', false);
insert into skus (sku, product_name, main_pl, pic, lifecycle) values ('ZS01', 'One', 'Zs Line A', 'Zs One', 'Normal'), ('ZS02', 'Two', 'Zs Line B', 'Zs Two', 'ZsOnly'), ('ZS03', 'Three', 'Zs Line C', 'Zs One', null),
  ('ZS11', 'L1', 'Zs Line D', 'Zs One', 'Normal'), ('ZS12', 'L2', 'Zs Line D', 'Zs One', 'Normal'), ('ZS13', 'L3', 'Zs Line D', 'Zs Two', 'Normal');

do $$
declare lead text := 'zs.lead@yes4all.com'; mgr text := 'zs.mgr@yes4all.com'; one text := 'zs.one@yes4all.com'; viewer text := 'zs.view@yes4all.com'; who text; n int; runs int;
begin
  select count(*) into runs from ingest_runs where source like 'sku:%';
  -- E01-REQ-24 / -42: leader and manager change both, on any SKU
  perform pg_temp.ok(pg_temp.save(lead, 'ZS01 pic Zs One>Zs Free', 'ZS01 lifecycle Normal>ZsOnly', 'ZS02 lifecycle ZsOnly>Normal') = 'ok' and pg_temp.now_is('ZS01', 'Zs Free', 'ZsOnly') and pg_temp.now_is('ZS02', 'Zs Two', 'Normal'), 'leader changes both');
  perform pg_temp.ok((select count(*) = 3 and bool_and(changed_by = lead and changed_by_name = 'Zs Lead') from sku_changes where sku like 'ZS0%'), 'three changes logged');
  perform pg_temp.ok((select count(*) = runs + 1 from ingest_runs where source like 'sku:%'), 'one row in the run log, so every browser reads again');
  perform pg_temp.ok(pg_temp.save(mgr, 'ZS01 pic Zs Free>Zs One', 'ZS01 lifecycle ZsOnly>Normal') = 'ok' and pg_temp.now_is('ZS01', 'Zs One', 'Normal'), 'manager changes both; a value nobody uses any more can still be left');
  perform pg_temp.ok(pg_temp.save(mgr, 'ZS02 lifecycle Normal>ZsOnly') = 'ok', 'and be chosen again');
  -- the PIC goes with the Main PL: all of its SKUs or none
  perform pg_temp.ok(pg_temp.save(lead, 'ZS11 pic Zs One>Zs Free') = 'PT409' and pg_temp.now_is('ZS11', 'Zs One', 'Normal'), 'part of a line');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS11 pic Zs One>Zs Free', 'ZS12 pic Zs One>Zs Free', 'ZS13 pic Zs Two>Zs One') = 'PT409', 'two PICs in one line');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS11 pic Zs One>Zs Two', 'ZS12 pic Zs One>Zs Two') = 'ok' and pg_temp.now_is('ZS12', 'Zs Two', 'Normal') and pg_temp.now_is('ZS13', 'Zs Two', 'Normal'), 'a mixed line made one; the SKU that had the PIC is left out');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS11 pic Zs Two>Zs Free', 'ZS12 pic Zs Two>Zs Free', 'ZS13 pic Zs Two>Zs Free') = 'ok' and pg_temp.now_is('ZS13', 'Zs Free', 'Normal'), 'the whole line');
  -- E01-REQ-42 / -43 / -48: a PIC, lifecycle of their own SKUs only
  perform pg_temp.ok(pg_temp.save(one, 'ZS01 lifecycle Normal>ZsOnly', 'ZS03 lifecycle ->Normal') = 'ok' and pg_temp.now_is('ZS01', 'Zs One', 'ZsOnly') and pg_temp.now_is('ZS03', 'Zs One', 'Normal'), 'PIC changes own lifecycle, also a blank one');
  perform pg_temp.ok(pg_temp.save(one, 'ZS01 pic Zs One>Zs Two') = '42501', 'PIC cannot change the PIC');
  perform pg_temp.ok(pg_temp.save(one, 'ZS02 lifecycle ZsOnly>Normal') = '42501', 'nor another PIC''s SKU');
  perform pg_temp.ok(pg_temp.save(one, 'ZS01 lifecycle ZsOnly>Normal', 'ZS02 lifecycle ZsOnly>Normal') = '42501' and pg_temp.now_is('ZS01', 'Zs One', 'ZsOnly'), 'one refused row refuses all');
  -- E01-REQ-44: viewer (even with a PIC name), deactivated member, stranger, not signed in
  foreach who in array array[viewer, 'zs.gone@yes4all.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.ok(pg_temp.save(who, 'ZS01 lifecycle ZsOnly>Normal') = '42501', who || ' cannot save');
    perform pg_temp.ok(pg_temp.try(who, 'select sku_list()') = '42501', who || ' cannot read the list');
  end loop;
  perform pg_temp.ok(pg_temp.try(lead, 'select sku_list()') = 'ok' and pg_temp.try(one, 'select sku_list()') = 'ok', 'leader and PIC read the list');
  -- values not in the list, unknown SKU or field, twice the same
  foreach who in array array['ZS01 lifecycle ZsOnly>normal', 'ZS01 lifecycle ZsOnly>', 'ZS01 pic Zs One>Zs Gone', 'ZS01 pic Zs One>ZsOnly', 'ZS01 sku ZS01>Normal', 'ZS01 asin ->b0', 'ZS01 rrp 0>abc', 'ZS01 product_name One>'] loop
    perform pg_temp.ok(pg_temp.save(lead, who) = '22023', 'refused: ' || who);
  end loop;
  perform pg_temp.ok(pg_temp.save(lead, 'ZS01 lifecycle ZsOnly>Normal', 'ZS01 lifecycle ZsOnly>ZsOnly') = '22023', 'the same cell twice');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS99 lifecycle ->Normal') = 'PT409', 'a SKU that is not there');
  perform pg_temp.ok(pg_temp.try(lead, 'select save_sku_changes(''[]'')') = '22023' and pg_temp.try(lead, 'select save_sku_changes(null)') = '22023', 'nothing to save');
  -- changed since the page was read
  perform pg_temp.ok(pg_temp.save(lead, 'ZS02 lifecycle ZsOnly>Normal', 'ZS01 lifecycle Normal>ZsOnly') = 'PT409' and pg_temp.now_is('ZS02', 'Zs Two', 'ZsOnly'), 'changed meanwhile: nothing saved');
  -- (what was saved is checked in a statement of its own: next to the save it would see the rows from before it)
  -- every field; a PIC may change none of them
  perform pg_temp.ok(pg_temp.save(lead, 'ZS01 product_name One>Uno', 'ZS01 asin ->B0ZSTEST01', 'ZS01 sub_pl ->Zs Old', 'ZS01 category ->Zs Cat', 'ZS01 selling_type ->Combo', 'ZS01 channel ->DI', 'ZS01 rrp 0>12.5') = 'ok', 'leader changes every field');
  perform pg_temp.ok(exists (select 1 from skus where sku = 'ZS01' and (product_name, asin, sub_pl, category, selling_type, channel, rrp) = ('Uno', 'B0ZSTEST01', 'Zs Old', 'Zs Cat', 'Combo', 'DI', 12.5)), 'leader changes every field');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS01 rrp 12.50>13') = 'ok', 'the RRP is compared as a number');
  perform pg_temp.ok(pg_temp.save(one, 'ZS01 product_name Uno>x') = '42501' and pg_temp.save(one, 'ZS01 rrp 13>1') = '42501', 'a PIC changes only the lifecycle');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS02 asin ->B0ZSTEST01') = '22023', 'one ASIN on two SKUs');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS01 lifecycle ZsOnly>Obsoleted', 'ZS03 lifecycle Normal>NPD') = 'ok' and pg_temp.save(lead, 'ZS01 lifecycle Obsoleted>ZsOnly', 'ZS03 lifecycle NPD>Normal') = 'ok', 'the five of the handbook, used or not');
  -- new SKUs
  perform pg_temp.ok(pg_temp.add(lead, 'ZS21', 'Zs Line A', 'Zs One', 'B0ZSTEST21') = 'ok', 'a new SKU in a line');
  perform pg_temp.ok(exists (select 1 from skus where sku = 'ZS21' and main_pl = 'Zs Line A' and lifecycle is null and rrp = 0), 'a new SKU in a line');
  perform pg_temp.ok(pg_temp.add(lead, 'ZS21', 'Zs Line A', 'Zs One', 'B0ZSTEST22') = 'PT409', 'the SKU is there already');
  perform pg_temp.ok(pg_temp.add(lead, 'ZS22', 'Zs Line A', 'Zs Two', 'B0ZSTEST22') = 'PT409', 'with the PIC of another line');
  perform pg_temp.ok(pg_temp.add(lead, 'ZS22', 'zs line a', 'Zs One', 'B0ZSTEST22') = '22023', 'a line that differs only in capitals');
  perform pg_temp.ok(pg_temp.add(lead, 'ZS22', 'Zs Line A', 'Zs One', 'B0ZSTEST21') = '22023' and pg_temp.add(lead, 'ZS22', 'Zs Line A', 'Zs One', null) = '22023' and pg_temp.add(lead, 'Z2', 'Zs Line A', 'Zs One', 'B0ZSTEST22') = '22023', 'ASIN in use, no ASIN, bad SKU');
  perform pg_temp.ok(pg_temp.add(one, 'ZS22', 'Zs Line A', 'Zs One', 'B0ZSTEST22') = '42501', 'a PIC adds none');
  -- deleting: only without a history
  insert into sales_daily (sku, date, units, gmv) values ('ZS01', current_date, 1, 1);   -- not an old day: those are locked
  perform pg_temp.ok(pg_temp.try(lead, $q$select save_sku_changes(null, null, '["ZS21", "ZS01"]')$q$) = '22023', 'a SKU with sales is not deleted, nor the one next to it');
  perform pg_temp.ok(exists (select 1 from skus where sku = 'ZS21'), 'a SKU with sales is not deleted, nor the one next to it');
  perform pg_temp.ok(pg_temp.try(one, $q$select save_sku_changes(null, null, '["ZS21"]')$q$) = '42501', 'a PIC deletes none');
  perform pg_temp.ok(pg_temp.try(lead, $q$select save_sku_changes(null, null, '["ZS21"]')$q$) = 'ok', 'without: deleted, the row kept in the log');
  perform pg_temp.ok(not exists (select 1 from skus where sku = 'ZS21') and exists (select 1 from sku_changes where sku = 'ZS21' and field = 'deleted' and old_value like '%B0ZSTEST21%'), 'without: deleted, the row kept in the log');
  -- product lines: rename and merge take the reviews, actions and diary along
  insert into review_weeks (week_start, week_end, due_at) values ('2020-01-05', '2020-01-11', '2020-01-14'), ('2020-01-12', '2020-01-18', '2020-01-21') on conflict do nothing;
  perform set_config('app.import_notes', 'on', true);
  insert into weekly_reviews (week_start, main_pl, issue_text, is_late) values ('2020-01-05', 'Zs Line D', 'd1', false), ('2020-01-12', 'Zs Line D', 'd2', false), ('2020-01-12', 'Zs Line A', 'a2', false);
  perform set_config('app.import_notes', '', true);
  insert into diary_entries (main_pl, code, note) values ('Zs Line D', 'INV', 'zs');
  select count(*) into n from weekly_review_versions;
  perform pg_temp.ok(pg_temp.save(lead, 'ZS11 main_pl Zs Line D>Zs Line E', 'ZS12 main_pl Zs Line D>Zs Line E', 'ZS13 main_pl Zs Line D>Zs Line E') = 'ok', 'renamed, reviews still on time');
  perform pg_temp.ok((select count(*) = 2 and not bool_or(is_late) from weekly_reviews where main_pl = 'Zs Line E') and exists (select 1 from diary_entries where main_pl = 'Zs Line E' and note = 'zs'), 'renamed, reviews still on time');
  perform pg_temp.ok(n = (select count(*) from weekly_review_versions) and (select count(*) = 2 and bool_and(tgenabled = 'O') from pg_trigger where tgrelid = 'weekly_reviews'::regclass and not tgisinternal), 'no new review version, triggers on again');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS11 main_pl Zs Line E>Zs Line A') = 'PT409', 'a SKU that joins a line without its PIC');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS11 main_pl Zs Line E>Zs Line A', 'ZS11 pic Zs Free>Zs One') = 'ok', 'with it: joins; the reviews stay with the rest of the line');
  perform pg_temp.ok((select count(*) = 2 from weekly_reviews where main_pl = 'Zs Line E'), 'with it: joins; the reviews stay with the rest of the line');
  perform pg_temp.ok(pg_temp.save(lead, 'ZS12 main_pl Zs Line E>Zs Line A', 'ZS12 pic Zs Free>Zs One', 'ZS13 main_pl Zs Line E>Zs Line A', 'ZS13 pic Zs Free>Zs One') = 'ok', 'merged: a week reviewed under both keeps the other line''s');
  perform pg_temp.ok((select string_agg(issue_text, ',' order by week_start) = 'd1,a2' from weekly_reviews where main_pl = 'Zs Line A'), 'merged: a week reviewed under both keeps the other line''s');
  -- E01-REQ-49: no direct write from the browser; the loads still write
  select count(*) into n from sku_changes;
  foreach who in array array[lead, one, 'anon'] loop
    perform pg_temp.ok(pg_temp.try(who, $q$update skus set pic = 'x' where sku = 'ZS01'$q$) = '42501' and pg_temp.try(who, $q$insert into skus (sku) values ('ZS09')$q$) = '42501'
      and pg_temp.try(who, $q$delete from skus where sku = 'ZS01'$q$) = '42501' and pg_temp.try(who, 'delete from sku_changes') = '42501', who || ' cannot write directly');
  end loop;
  perform pg_temp.ok(n = (select count(*) from sku_changes), 'log untouched');
  perform pg_temp.ok(pg_temp.try('service_role', $q$insert into skus (sku, pic, salable_y4a) values ('ZS09', 'Zs One', 1) on conflict (sku) do update set salable_y4a = 2$q$) = 'ok'
    and pg_temp.try('service_role', $q$update skus set salable_y4a = 3 where sku = 'ZS01'$q$) = 'ok', 'service_role still writes');
end $$;
rollback;
select 'all checks passed' result;
