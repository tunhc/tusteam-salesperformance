-- Tests of supabase_sku_cost.sql: who may type a cost, what is stored, what is refused. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/sku-cost.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. One transaction that ends in rollback, on invented SKUs and costs.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
-- runs a statement as somebody: 'ok', or the error code and message
create function pg_temp.say(p_who text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' when 'service_role' then '{"role":"service_role"}'
    else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case when p_who in ('anon', 'service_role') then p_who else 'authenticated' end, true);
  execute p_sql;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then return sqlstate || ' ' || sqlerrm;   -- the role is back too: set inside the block
end $$;
create function pg_temp.try(p_who text, p_sql text) returns text language sql volatile as $$ select split_part(pg_temp.say(p_who, p_sql), ' ', 1) $$;
create function pg_temp.version(p_sku text) returns text language sql volatile as $$ select public.sku_cost_version(c) from public.cm3_cost_stack c where sku = p_sku $$;
-- the sample cost of the deal calculator (tests/deal-calc.test.mjs) with changes; by default with the version there is now
create function pg_temp.sample(p_more jsonb) returns jsonb language sql immutable as $$
  select '{"lane": "DI", "fob": "7", "duty_pct": "20", "weight_lb": "10", "cbm": "0.03", "sell_in": "14", "rrp": "30"}'::jsonb || p_more $$;
create function pg_temp.fill(p_who text, p_sku text, p_more jsonb default '{}', p_version text default 'now') returns text language sql volatile as $$
  select pg_temp.say(p_who, format('select save_sku_cost(%L, %L, %L)', p_sku, pg_temp.sample(p_more), case when p_version = 'now' then pg_temp.version(p_sku) else p_version end)) $$;
-- everything a refused call must leave alone
create function pg_temp.state() returns text language sql volatile as $$
  select md5(concat((select string_agg(c::text, '|' order by sku) from public.cm3_cost_stack c), (select string_agg(s::text, '|' order by sku) from public.skus s where sku like 'ZC%'),
    (select count(*) from public.sku_changes), (select count(*) from public.ingest_runs))) $$;

insert into team_members (username, display_name, pic_name, role) values ('zc.lead', 'Zc Lead', null, 'leader'), ('zc.mgr', 'Zc Mgr', null, 'manager'),
  ('zc.one', 'Zc One', 'Zc One', 'pic'), ('zc.two', 'Zc Two', 'Zc Two', 'pic'), ('zc.view', 'Zc View', 'Zc One', 'viewer');
insert into skus (sku, product_name, main_pl, pic, lifecycle, channel, rrp) values ('ZC01', 'One', 'Zc A', 'Zc One', 'Normal', null, 25), ('ZC02', 'Two', 'Zc B', 'Zc Two', 'Normal', 'DS', 25),
  ('ZC03', 'Three', 'Zc A', 'Zc One', 'Normal', 'FBA', 25), ('ZC04', 'Four', 'Zc A', 'Zc One', 'Normal', 'DI', 25), ('ZC05', 'Five', 'Zc A', 'Zc One', 'Normal', 'SPT DOM', 25), ('ZC06', 'Six', 'Zc A', 'Zc One', 'Normal', 'FBA', 25);
insert into cm3_cost_stack (sku, lane, fob, duty, weight_lb, cbm, asp_canon, rev_di, rev_ds, rev_spt, source) values
  ('ZC02', 'DS', 7, .2, 10, .03, 30, 14, null, 12, 'file'), ('ZC04', 'DI', 7, .2, 10, .03, 30, 14, 18, 12, 'file'), ('ZC06', 'DI', 7, .2, 10, .03, 30, 14, 18, 12, 'file');

do $$
declare lead text := 'zc.lead@yes4all.com'; mgr text := 'zc.mgr@yes4all.com'; one text := 'zc.one@yes4all.com'; two text := 'zc.two@yes4all.com'; who text; was text; v text; runs int; r record; c cm3_cost_stack;
begin
  select count(*) into runs from ingest_runs where source = 'sku: cost' and status = 'ok';
  -- E02-REQ-21 / -24 / -32: a PIC, own SKU, no cost row. A CM3 and another source in the call are ignored
  perform pg_temp.ok(pg_temp.fill(one, 'ZC01', '{"cm3_unit_base": "99", "source": "file", "duty": "0.9"}') = 'ok', 'a PIC fills an own SKU');
  select * into r from skus where sku = 'ZC01';
  perform pg_temp.ok((r.cm3_unit_base, r.cm3_lane, r.cm3_source) = (5.1332, 'DI', 'page'), 'CM3 as the loader gives for these numbers (tests/ingest-cm3.test.py), not the one sent');
  perform pg_temp.ok(r.channel is null and r.rrp = 25, 'channel and RRP of the SKU unchanged');
  select * into c from cm3_cost_stack where sku = 'ZC01';
  perform pg_temp.ok((c.lane, c.fob, c.duty, c.weight_lb, c.cbm, c.asp_canon, c.rev_di, c.source) = ('DI', 7, .2, 10, .03, 30, 14, 'page') and c.rev_ds is null and c.rev_spt is null, 'the cost row');
  perform pg_temp.ok((select count(*) from ingest_runs where source = 'sku: cost' and status = 'ok') = runs + 1, 'one row in the run log');
  -- E02-REQ-29 / -30: edited; two rows in the log
  was := (select to_jsonb(x)::text from cm3_cost_stack x where sku = 'ZC01');
  perform pg_temp.ok(pg_temp.fill(one, 'ZC01', '{"fob": "6.5", "duty_pct": "1.1"}') = 'ok', 'a typed cost is edited');
  perform pg_temp.ok((select fob = 6.5 and duty = 0.011 and duty::text = '0.011' from cm3_cost_stack where sku = 'ZC01'), '1.1% is exactly 0.011');
  perform pg_temp.ok((select cm3_unit_base > 5.1332 from skus where sku = 'ZC01'), 'CM3 goes with it');
  perform pg_temp.ok((select count(*) = 2 and bool_and(field = 'cost' and changed_by = one and changed_by_name = 'Zc One' and changed_at > now() - interval '1 minute') from sku_changes where sku = 'ZC01'), 'two log rows: who and when');
  perform pg_temp.ok((select old_value is null and new_value::jsonb ->> 'cm3_unit_base' = '5.1332' from sku_changes where sku = 'ZC01' order by id limit 1), 'first cost: nothing before it');
  perform pg_temp.ok((select old_value::jsonb - 'cm3_unit_base' = was::jsonb and old_value::jsonb ->> 'cm3_unit_base' = '5.1332' and new_value::jsonb ->> 'fob' = '6.5' from sku_changes where sku = 'ZC01' order by id desc limit 1), 'edit: old and new');
  was := pg_temp.state();
  perform pg_temp.ok(pg_temp.fill(one, 'ZC01', '{"fob": "6.50", "duty_pct": "1.10"}') = 'ok' and pg_temp.state() = was, 'the same numbers: nothing written');
  -- E02-REQ-31: somebody else saved after it was opened
  v := pg_temp.version('ZC01');
  perform pg_temp.ok(pg_temp.fill(mgr, 'ZC01', '{"fob": "6"}') = 'ok', 'a manager edits any SKU');
  was := pg_temp.state();
  perform pg_temp.ok(pg_temp.fill(one, 'ZC01', '{"fob": "5"}', v) like 'PT409 %ZC01%', 'the second one is refused');
  perform pg_temp.ok(pg_temp.fill(one, 'ZC01', '{"fob": "5"}', null) like 'PT409%' and pg_temp.fill(lead, 'ZC03', '{}', v) like 'PT409%' and pg_temp.fill(lead, 'ZC99') like 'PT409%', 'opened without a cost, with a version of nothing, a SKU that is not there');
  perform pg_temp.ok(pg_temp.state() = was, 'the first one''s numbers stay');
  -- E02-REQ-25 / -26
  perform pg_temp.ok(pg_temp.fill(one, 'ZC02', '{"lane": "DS"}') like '42501%' and pg_temp.fill(two, 'ZC01') like '42501%', 'another PIC''s SKU');
  foreach who in array array['zc.view@yes4all.com', 'nobody@example.com', 'anon'] loop
    perform pg_temp.ok(pg_temp.fill(who, 'ZC01') like '42501%' and pg_temp.try(who, 'select sku_costs()') = '42501', who || ' cannot save or read');
  end loop;
  -- E02-REQ-27: no direct write; no helper either
  foreach who in array array[lead, one, 'anon'] loop
    perform pg_temp.ok(pg_temp.try(who, $q$insert into cm3_cost_stack (sku, fob) values ('ZC03', 1)$q$) = '42501' and pg_temp.try(who, $q$update cm3_cost_stack set fob = 1 where sku = 'ZC01'$q$) = '42501'
      and pg_temp.try(who, $q$delete from cm3_cost_stack where sku = 'ZC01'$q$) = '42501' and pg_temp.try(who, $q$update skus set cm3_unit_base = 9 where sku = 'ZC01'$q$) = '42501', who || ' cannot write directly');
  end loop;
  perform pg_temp.ok(pg_temp.state() = was, 'refused calls changed nothing');
  -- E02-REQ-23: every bad value, by the name of its field
  for r in select f.k, f.label, b.v from (values ('fob', 'FOB'), ('weight_lb', 'Cân nặng'), ('cbm', 'CBM'), ('sell_in', 'Sell-in DI'), ('rrp', 'RRP tính cost'), ('duty_pct', 'Thuế %')) f(k, label),
    (values (null), (''), ('abc'), ('0'), ('0.0'), ('-1'), ('NaN'), ('Infinity'), ('1e2'), (' 7'), ('1,5'), ('1234567'), ('0.123456789'), ('100'), ('100.01')) b(v) loop
    if r.k = 'duty_pct' and r.v in ('0', '0.0') or r.k <> 'duty_pct' and r.v in ('100', '100.01') then continue; end if;
    perform pg_temp.ok(pg_temp.fill(lead, 'ZC03', jsonb_build_object(r.k, r.v)) like '22023 ' || r.label || '%', format('refused: %s %s', r.k, r.v));
  end loop;
  foreach v in array array['{"lane": null}', '{"lane": "FBA"}', '{"lane": "di"}'] loop perform pg_temp.ok(pg_temp.fill(lead, 'ZC03', v::jsonb) like '22023 Lane tính cost%', 'refused: ' || v); end loop;
  perform pg_temp.ok(pg_temp.try(lead, $q$select save_sku_cost('ZC03', null)$q$) = '22023' and pg_temp.try(lead, $q$select save_sku_cost('ZC03', '[]')$q$) = '22023', 'no cost at all');
  perform pg_temp.ok(pg_temp.state() = was, 'bad values changed nothing');
  -- E02-REQ-24: channel FBA, a lane typed on the page; duty 0
  perform pg_temp.ok(pg_temp.fill(lead, 'ZC03', '{"duty_pct": "0"}') = 'ok', 'a leader fills any SKU, duty 0');
  perform pg_temp.ok((select sku_cost_complete(x, 'FBA') and x.duty = 0 from cm3_cost_stack x where sku = 'ZC03') and (select channel = 'FBA' from skus where sku = 'ZC03'), 'the typed lane counts, the channel stays FBA');
  -- a file row that lacks something: filled, sell-in of the other lanes kept, the old row in the log
  perform pg_temp.ok(pg_temp.fill(two, 'ZC02', '{"lane": "DS", "sell_in": "18"}') = 'ok', 'a file row without its sell-in');
  perform pg_temp.ok((select (rev_di, rev_ds, rev_spt, source) = (14, 18, 12, 'page') from cm3_cost_stack where sku = 'ZC02') and (select (cm3_unit_base, cm3_lane) = (0.9428, 'DS') from skus where sku = 'ZC02'), 'other lanes kept, CM3 of DS');
  perform pg_temp.ok((select old_value::jsonb ->> 'source' = 'file' from sku_changes where sku = 'ZC02'), 'the file row is in the log');
  perform pg_temp.ok(pg_temp.fill(lead, 'ZC05', '{"lane": "SPT", "sell_in": "12"}') = 'ok', 'lane SPT');
  perform pg_temp.ok((select (cm3_unit_base, cm3_lane) = (3.6137, 'SPT') from skus where sku = 'ZC05'), 'CM3 of SPT');
  -- E02-REQ-29: complete in the file; replaced by a file; complete but for the lane, because the channel is FBA
  was := pg_temp.state();
  perform pg_temp.ok(pg_temp.fill(lead, 'ZC04', '{"fob": "5"}') like '22023 %file%' and pg_temp.fill(one, 'ZC04') like '22023%', 'a complete cost of the file is not edited');
  perform pg_temp.ok(pg_temp.state() = was, 'and stays as it is');
  perform pg_temp.ok(pg_temp.fill(one, 'ZC06') = 'ok', 'a file row of an FBA SKU has no lane: typed, also with the same numbers');
  perform pg_temp.ok((select source = 'page' from cm3_cost_stack where sku = 'ZC06'), 'and is then a typed one');
  update cm3_cost_stack set fob = 8, source = 'file' where sku = 'ZC01';
  perform pg_temp.ok(pg_temp.fill(one, 'ZC01', '{"fob": "5"}') like '22023 %file%', 'a typed cost that a file replaced');
  -- the same meaning of "complete" as DealCalc.missingCost
  for r in select * from (values ('DI', 'x', null, true), ('DI', 'x', ' ', true), ('DI', 'x', ' n/a ', true), ('DI', 'x', 'ds', true), ('DI', 'x', 'SPT DOM', true), ('DI', 'x', 'FBA', false), ('DI', 'x', 'FBA DI', false),
    ('DI', 'x', 'N/A x', false), ('DI', 'page', 'FBA', true), ('FBA', 'page', 'DI', false), (null, 'page', null, false), ('DI', null, 'DI', true)) t(lane, source, channel, want) loop
    c := jsonb_populate_record(null::cm3_cost_stack, jsonb_build_object('lane', r.lane, 'source', r.source, 'fob', 1, 'duty', 0, 'weight_lb', 1, 'cbm', 1, 'asp_canon', 1, 'rev_di', 1));
    perform pg_temp.ok(sku_cost_complete(c, r.channel) = r.want, format('complete: %s %s %s', r.lane, r.source, r.channel));
  end loop;
  c := jsonb_populate_record(null::cm3_cost_stack, '{"lane": "DS", "source": "page", "fob": 1, "duty": 0, "weight_lb": 1, "cbm": 1, "asp_canon": 1, "rev_di": 1}');
  perform pg_temp.ok(not sku_cost_complete(c, null), 'complete: only the sell-in of the lane counts');
  -- what the page reads
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'email', one)::text, true);
  perform pg_temp.ok((select x -> 'ZC03' ->> 'version' = pg_temp.version('ZC03') and x -> 'ZC03' ->> 'fob' = '7' and x -> 'ZC03' ->> 'source' = 'page' and not x ? 'ZC99' from (select sku_costs() x) t), 'the list of costs');
  perform set_config('request.jwt.claims', '', true);
  -- a deleted SKU takes its typed cost along; a file cost stays, as before
  perform pg_temp.ok(pg_temp.try(lead, $q$select save_sku_changes(null, null, '["ZC03", "ZC04"]')$q$) = 'ok', 'two SKUs deleted');
  perform pg_temp.ok((select string_agg(sku, ',') = 'ZC04' from cm3_cost_stack where sku in ('ZC03', 'ZC04')), 'only the typed cost is gone');
  -- the load still writes
  perform pg_temp.ok(pg_temp.try('service_role', $q$update cm3_cost_stack set fob = 9 where sku = 'ZC02'$q$) = 'ok', 'service_role still writes');
end $$;
rollback;
select 'all checks passed' result;
