-- Tests of supabase_target_upload.sql: every rule the database decides. TEST DATABASE ONLY.
--   supabase db query --remote=<test project ref> -f tests/target-upload.test.sql --yes
-- Exit 0 = all passed; the first failure raises and names the check. Everything runs in one transaction that
-- ends in rollback, on invented SKUs (ZT01…) and months of 2037 / 2038, so the database is left as it was.
-- November 2037 has 30 days and starts on a Sunday; 27/12/2037 → 02/01/2038 is a week across two months.
do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;

begin;

-- ---------------- helpers ----------------
create function pg_temp.ok(p_ok boolean, p_name text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_name; end if; end $$;
-- one text for everything an upload may touch
create function pg_temp.state() returns text language sql volatile as $$
  select md5(concat_ws('|', (select string_agg(t::text, ',' order by id) from targets_monthly t), (select string_agg(t::text, ',' order by sku, period_start) from targets_weekly t),
    (select string_agg(t::text, ',' order by id) from target_versions t), (select string_agg(t::text, ',' order by id) from ingest_runs t),
    (select string_agg(t::text, ',' order by week_start, period_start, sku) from review_week_targets t), (select string_agg(t::text, ',' order by sku) from skus t)))
$$;
create function pg_temp.skus_state() returns text language sql volatile as $$ select md5(string_agg(s::text, ',' order by sku)) from skus s $$;
create function pg_temp.become(p_who text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case p_who when 'anon' then '{"role":"anon"}' when 'service_role' then '{"role":"service_role"}'
    else jsonb_build_object('role', 'authenticated', 'email', p_who)::text end, true);
  perform set_config('role', case when p_who in ('anon', 'service_role') then p_who else 'authenticated' end, true);
end $$;
-- runs a statement as somebody: 'ok' or the error code
create function pg_temp.try(p_who text, p_sql text) returns text language plpgsql as $$
begin
  perform pg_temp.become(p_who);
  execute p_sql;
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then return sqlstate;   -- the role is back too: set inside the block
end $$;
create function pg_temp.version(p_month date) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.become('zt.lead@yes4all.com'); v := target_month(p_month) ->> 'version';
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);
  return v;
end $$;
create function pg_temp.confirm(p_who text, p_month date, p_monthly jsonb, p_weekly jsonb, p_version text default null, p_file text default 'zt.xlsx') returns text language sql volatile as $$
  select pg_temp.try(p_who, format('select confirm_target_upload(%L, %L, %L, %L, %L)', p_month, coalesce(p_version, pg_temp.version(p_month)), p_file, p_monthly, p_weekly))
$$;
-- every column gets its own number (GMV = units × 10, Ads × 2, Promo × 3), so a swapped or dropped one shows
create function pg_temp.months(p_skus text[], p_unit numeric, p_stretch numeric default null) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('sku', s, 'target_units', p_unit, 'target_gmv', p_unit * 10, 'ads_target', p_unit * 2, 'promo_target', p_unit * 3, 'stretch_units', p_stretch,
    'stretch_gmv', p_stretch * 11, 'stretch_ads', p_stretch * 4, 'stretch_promo', p_stretch * 5) order by s) from unnest(p_skus) s
$$;
-- p_weeks: 'from/to' pairs
create function pg_temp.weeks(p_skus text[], p_weeks text[], p_unit numeric) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('sku', s, 'period_start', split_part(w, '/', 1), 'period_end', split_part(w, '/', 2), 'target_units', p_unit, 'target_gmv', p_unit * 10,
    'ads_target', p_unit * 2, 'promo_target', p_unit * 3)), '[]') from unnest(p_skus) s, unnest(p_weeks) w
$$;
-- the same rows as stored: with week_start (every November week starts on its Sunday), sorted like target_month()
create function pg_temp.sorted(p_rows jsonb) returns jsonb language sql as $$ select jsonb_agg(r order by r ->> 'sku', r ->> 'period_start') from jsonb_array_elements(p_rows) r $$;
create function pg_temp.stored(p_skus text[], p_weeks text[], p_unit numeric) returns jsonb language sql as $$
  select pg_temp.sorted(jsonb_agg(r || jsonb_build_object('week_start', r -> 'period_start'))) from jsonb_array_elements(pg_temp.weeks(p_skus, p_weeks, p_unit)) r
$$;
-- every column of November in the tables, in target_month() and in the latest version
create function pg_temp.november_is(p_monthly jsonb, p_weekly jsonb, p_name text) returns void language plpgsql as $$
declare v target_versions; j jsonb := target_month('2037-11-01');
begin
  perform pg_temp.ok((select jsonb_agg(to_jsonb(t) - 'id' - 'month' - 'updated_at' order by sku) from targets_monthly t where month = '2037-11-01') = p_monthly, p_name || ': targets_monthly');
  perform pg_temp.ok((select jsonb_agg(to_jsonb(t) - 'source' - 'updated_at' order by sku, period_start) from targets_weekly t where period_start between '2037-11-01' and '2037-11-30') = p_weekly, p_name || ': targets_weekly');
  perform pg_temp.ok(j -> 'monthly' = p_monthly and j -> 'weekly' = p_weekly, p_name || ': target_month()');
  select * into v from target_versions where month = '2037-11-01' order by id desc limit 1;
  perform pg_temp.ok(v.kind = 'upload' and v.monthly = p_monthly and v.weekly = p_weekly, p_name || ': upload version');
  perform pg_temp.ok((v.units, v.gmv, v.ads, v.promo) = (select sum(target_units), sum(target_gmv), sum(ads_target), sum(promo_target)
    from jsonb_to_recordset(p_monthly) x(target_units numeric, target_gmv numeric, ads_target numeric, promo_target numeric)), p_name || ': totals of the version');
end $$;
create function pg_temp.week_units(p_month date) returns text language sql volatile as $$   -- 'dd=units …' of ZT01
  select string_agg(to_char(period_start, 'DD') || '=' || round(target_units, 2)::float, ' ' order by period_start) from targets_weekly
  where sku = 'ZT01' and period_start between p_month and p_month + 30 and date_trunc('month', period_start) = p_month
$$;
create function pg_temp.sales(p_day date) returns void language sql volatile as $$
  insert into sales_daily (sku, date, units, gmv) values ('ZT01', p_day, 1, 10) on conflict do nothing
$$;

-- ---------------- data ----------------
insert into team_members (username, display_name, pic_name, role) values ('zt.lead', 'ZT Lead', 'Zt Lead', 'leader'), ('zt.manager', 'ZT Manager', null, 'manager'),
  ('zt.pic', 'ZT Pic', 'Zt Pic', 'pic'), ('zt.viewer', 'ZT Viewer', null, 'viewer');
insert into guest_accounts (email, display_name) values ('zt.guest@example.com', 'ZT Guest');
insert into skus (sku, product_name, pic, lifecycle) values ('ZT01', 'Test 1', 'Zt Pic', 'Normal'), ('ZT02', 'Test 2', 'Zt Pic', 'Normal'), ('ZT03', 'Test 3', 'Zt Pic', 'Inactived');
-- November as the scripts load it: weekly rows and stretch
insert into targets_monthly (sku, month, target_units, target_gmv, ads_target, promo_target, stretch_units, stretch_gmv, stretch_ads, stretch_promo) select s, '2037-11-01', 100, 1000, 200, 300, 120, 1320, 480, 600 from unnest(array['ZT01', 'ZT02', 'ZT03']) s;
insert into targets_weekly (sku, week_start, period_start, period_end, target_units, target_gmv, ads_target, promo_target)
select s, a, a, b, 25, 250, 50, 75 from unnest(array['ZT01', 'ZT02', 'ZT03']) s, (values ('2037-11-01'::date, '2037-11-07'::date), ('2037-11-08', '2037-11-14'), ('2037-11-15', '2037-11-21'), ('2037-11-22', '2037-11-30')) w(a, b);

do $$
declare
  nov date := '2037-11-01'; dec date := '2037-12-01'; jan date := '2038-01-01';
  all4 text[] := array['2037-11-01/2037-11-07', '2037-11-08/2037-11-14', '2037-11-15/2037-11-21', '2037-11-22/2037-11-30'];
  open3 text[] := array['2037-11-08/2037-11-14', '2037-11-15/2037-11-21', '2037-11-22/2037-11-30'];
  s text; v text; r text; n int; m1 jsonb; w1 jsonb; v_skus text := pg_temp.skus_state(); x record;
  lead text := 'zt.lead@yes4all.com';
begin
  m1 := pg_temp.months(array['ZT01', 'ZT02'], 100); w1 := pg_temp.weeks(array['ZT01', 'ZT02'], all4, 25);

  -- E01-REQ-20: who may confirm
  s := pg_temp.state();
  foreach r in array array['zt.pic@yes4all.com', 'zt.viewer@yes4all.com', 'zt.guest@example.com', 'nobody@yes4all.com', 'anon', 'service_role'] loop
    perform pg_temp.ok(pg_temp.confirm(r, nov, m1, w1) = '42501', 'E01-REQ-20 refused for ' || r);
  end loop;
  perform pg_temp.ok(pg_temp.state() = s, 'E01-REQ-20 nothing changed');

  -- E01-REQ-12 / server checks: bad rows are refused before anything is written
  for x in select * from (values
      ('no SKU', nov, '[]'::jsonb, '[]'::jsonb), ('no rows at all', nov, null, null), ('not the first day', '2037-11-02', m1, w1),
      ('unknown SKU', nov, pg_temp.months(array['ZT99'], 1), pg_temp.weeks(array['ZT99'], all4, 1)),
      ('SKU twice', nov, pg_temp.months(array['ZT01', 'ZT01'], 1), pg_temp.weeks(array['ZT01'], all4, 1)),
      ('negative', nov, pg_temp.months(array['ZT01'], -1), pg_temp.weeks(array['ZT01'], all4, 1)),
      ('blank number', nov, jsonb_set(m1, '{0,ads_target}', 'null'), w1), ('NaN', nov, jsonb_set(m1, '{0,ads_target}', '"NaN"'), w1),
      ('negative stretch', nov, pg_temp.months(array['ZT01', 'ZT02'], 1, -1), w1),
      ('blank week number', nov, m1, jsonb_set(w1, '{0,target_gmv}', 'null')),
      ('week of a SKU without month', nov, pg_temp.months(array['ZT01'], 1), w1), ('SKU without weeks', nov, m1, pg_temp.weeks(array['ZT01'], all4, 1)),
      ('a day missing', nov, m1, pg_temp.weeks(array['ZT01', 'ZT02'], open3, 1)), ('week outside the month', nov, m1, pg_temp.weeks(array['ZT01', 'ZT02'], open3 || '2037-10-31/2037-11-07'::text, 1)),
      ('overlap', nov, m1, pg_temp.weeks(array['ZT01', 'ZT02'], all4 || '2037-11-10/2037-11-10'::text, 1))) t(name, mon, mm, ww) loop
    perform pg_temp.ok(pg_temp.confirm(lead, x.mon, x.mm, x.ww) = '22023', 'refused rows: ' || x.name);
  end loop;
  perform pg_temp.ok(pg_temp.state() = s, 'refused rows change nothing');

  -- E01-REQ-13: an error on the last weekly row undoes everything
  create function pg_temp.boom() returns trigger language plpgsql as $f$ begin if new.sku = 'ZT02' and new.period_start = '2037-11-22' then raise exception 'boom'; end if; return new; end $f$;
  create trigger zt_boom before insert on targets_weekly for each row execute function pg_temp.boom();
  perform pg_temp.ok(pg_temp.confirm(lead, nov, m1, w1) = 'P0001', 'E01-REQ-13 the forced error comes back');
  perform pg_temp.ok(pg_temp.state() = s, 'E01-REQ-13 month, weeks, versions and run log as before');
  drop trigger zt_boom on targets_weekly;

  -- E01-REQ-37 / 21: first confirm on a script-loaded month keeps the old target first
  perform pg_temp.ok(pg_temp.confirm(lead, nov, pg_temp.months(array['ZT01', 'ZT02'], 100, 130), w1, null, 'first.xlsx') = 'ok', 'leader confirms');
  select count(*) into n from target_versions where month = nov;
  perform pg_temp.ok(n = 2, 'E01-REQ-37 before + upload');
  select * into x from target_versions where month = nov order by id limit 1;
  perform pg_temp.ok(x.kind = 'before' and x.created_by is null and x.file_name is null and (x.units, x.gmv, x.ads, x.promo) = (300, 3000, 600, 900)
    and x.monthly = pg_temp.months(array['ZT01', 'ZT02', 'ZT03'], 100, 120) and x.weekly = pg_temp.stored(array['ZT01', 'ZT02', 'ZT03'], all4, 25), 'E01-REQ-37 the old target, whole');
  select * into x from target_versions where month = nov order by id desc limit 1;
  perform pg_temp.ok(x.kind = 'upload' and x.created_by = lead and x.created_by_name = 'ZT Lead' and x.file_name = 'first.xlsx' and x.created_at is not null and (x.units, x.gmv, x.ads, x.promo) = (200, 2000, 400, 600), 'E01-REQ-21 version of the upload');
  perform pg_temp.november_is(pg_temp.months(array['ZT01', 'ZT02'], 100, 130), pg_temp.stored(array['ZT01', 'ZT02'], all4, 25), 'E01-REQ-12 first confirm');
  perform pg_temp.ok(exists (select 1 from ingest_runs where source = 'target: upload' and status = 'ok' and id = (select max(id) from ingest_runs)), 'E01-REQ-33 the run log has the upload as newest row');
  -- BootCache picks the newest by ran_at; the transaction's own time would sort it before a load that ended while it waited
  perform pg_temp.ok((select ran_at = (select max(ran_at) from ingest_runs) and ran_at > transaction_timestamp() from ingest_runs where source = 'target: upload' order by id desc limit 1), 'E01-REQ-33 newest by ran_at, with the time of the save');

  -- E01-REQ-12: the second file replaces, a SKU not in it is gone; the manager may too
  perform pg_temp.ok(pg_temp.confirm('zt.manager@yes4all.com', nov, pg_temp.months(array['ZT01'], 80), pg_temp.weeks(array['ZT01'], all4, 20)) = 'ok', 'E01-REQ-20 manager confirms');
  select count(*), sum(target_units) into n, r from targets_monthly where month = nov;
  perform pg_temp.ok(n = 1 and r::numeric = 80, 'E01-REQ-12 month = second file only');
  perform pg_temp.ok((select count(*) = 4 and sum(target_units) = 80 and bool_and(sku = 'ZT01') from targets_weekly where period_start between nov and '2037-11-30'), 'E01-REQ-12 weeks = second file only');
  perform pg_temp.ok((select stretch_units is null from targets_monthly where month = nov), 'stretch as sent');
  perform pg_temp.ok((select count(*) = 3 from target_versions where month = nov), 'E01-REQ-21 no "before" between two uploads');

  -- E01-REQ-13: the same request twice is saved once, even when it changes no number
  v := pg_temp.version(nov);
  perform pg_temp.ok(pg_temp.confirm(lead, nov, pg_temp.months(array['ZT01'], 80), pg_temp.weeks(array['ZT01'], all4, 20), v) = 'ok', 'same numbers again');
  perform pg_temp.ok(pg_temp.confirm(lead, nov, pg_temp.months(array['ZT01'], 80), pg_temp.weeks(array['ZT01'], all4, 20), v) = 'PT409', 'E01-REQ-13 sent twice, saved once');

  -- E01-REQ-14: changed since the preview: another upload, a script load, a week lock, a SKU's lifecycle
  v := pg_temp.version(nov);
  perform pg_temp.ok(pg_temp.confirm('zt.manager@yes4all.com', nov, pg_temp.months(array['ZT01'], 60), pg_temp.weeks(array['ZT01'], all4, 15), v) = 'ok', 'leader B first');
  s := pg_temp.state();
  perform pg_temp.ok(pg_temp.confirm(lead, nov, m1, w1, v) = 'PT409' and pg_temp.state() = s, 'E01-REQ-14 leader A refused, B stays');
  v := pg_temp.version(nov);
  update targets_monthly set target_units = 61 where month = nov;
  perform pg_temp.ok(pg_temp.confirm(lead, nov, m1, w1, v) = 'PT409', 'E01-REQ-14 script load');
  -- E01-REQ-37: that load is kept as "before" by the next confirm
  perform pg_temp.ok(pg_temp.confirm(lead, nov, pg_temp.months(array['ZT01', 'ZT02'], 100, 130), w1) = 'ok', 'confirm after a script load');
  perform pg_temp.ok((select array_agg(kind || units order by id desc) from (select * from target_versions where month = nov order by id desc limit 2) t) = array['upload200', 'before61'], 'E01-REQ-37 script load between two confirms kept');
  v := pg_temp.version(nov);
  update skus set lifecycle = 'Decline' where sku = 'ZT02';
  perform pg_temp.ok(pg_temp.confirm(lead, nov, m1, w1, v) = 'PT409', 'E01-REQ-14 lifecycle change');
  update skus set lifecycle = 'Normal' where sku = 'ZT02';
  perform pg_temp.ok(pg_temp.version(nov) = v, 'same content, same version');
  perform pg_temp.sales('2037-11-09');
  perform pg_temp.ok(freeze_review_week(nov) > 0, 'week 1 locked');
  perform pg_temp.ok(pg_temp.confirm(lead, nov, m1, w1, v) = 'PT409', 'E01-REQ-14 week lock');

  -- the lock record and the snapshot of that week, every column
  perform pg_temp.ok((select jsonb_agg(to_jsonb(t) order by sku) from review_week_targets t where week_start = nov) = pg_temp.stored(array['ZT01', 'ZT02'], all4[1:1], 25), 'review_week_targets of the locked week');
  perform pg_temp.ok(pg_temp.sorted(target_month(nov) -> 'locked') = pg_temp.stored(array['ZT01', 'ZT02'], all4[1:1], 25), 'target_month() returns the lock record');
  perform pg_temp.ok((select count(*) = 2 and bool_and((target_units, target_gmv, ads_budget, promo_budget) = (25, 250, 50, 75)) from review_snapshot where week_start = nov and sku in ('ZT01', 'ZT02')), 'review_snapshot of the locked week');

  -- E01-REQ-18: locked week with weekly targets: stays, the others change
  perform pg_temp.ok(pg_temp.confirm(lead, nov, m1, w1) = '22023', 'rows for a locked week are refused');
  perform pg_temp.ok(pg_temp.confirm(lead, nov, pg_temp.months(array['ZT01'], 200), pg_temp.weeks(array['ZT01'], open3, 50)) = 'ok', 'confirm around the locked week');
  perform pg_temp.ok(pg_temp.week_units(nov) = '01=25 08=50 15=50 22=50', 'E01-REQ-18 locked week keeps 25, others 50');
  perform pg_temp.november_is(pg_temp.months(array['ZT01'], 200), pg_temp.sorted(pg_temp.stored(array['ZT01'], open3, 50) || pg_temp.stored(array['ZT01', 'ZT02'], all4[1:1], 25)), 'E01-REQ-18 confirm around the locked week');
  perform pg_temp.ok((select count(*) = 1 from targets_weekly where sku = 'ZT02' and period_start between nov and '2037-11-30'), 'a SKU without target keeps only its locked week');
  perform pg_temp.ok((select (target_units, target_gmv, ads_budget, promo_budget) = (25, 250, 50, 75) from review_snapshot where week_start = nov and sku = 'ZT01'), 'E01-REQ-18 snapshot unchanged');
  -- a script replaces the weekly rows of the locked week: the lock record, which both tables read, does not move
  update targets_weekly set target_units = 999 where period_start = nov;
  perform pg_temp.ok((select target_units = 25 from review_week_targets where week_start = nov and sku = 'ZT01') and freeze_review_week(nov) = 0, 'E01-REQ-18 script reload');
  perform pg_temp.ok(pg_temp.confirm(lead, nov, pg_temp.months(array['ZT01'], 200), pg_temp.weeks(array['ZT01'], open3, 50)) = 'ok' and pg_temp.week_units(nov) = '01=25 08=50 15=50 22=50', 'E01-REQ-18 the next confirm puts the lock-time numbers back');

  -- E01-REQ-18: month without weekly targets, and a week across two months, locked from the prorated months
  insert into targets_monthly (sku, month, target_units, target_gmv, ads_target, promo_target) values ('ZT01', dec, 310, 3100, 620, 930), ('ZT01', jan, 620, 6200, 1240, 1860);
  -- the week after an extended one (22/11 → 30/11 above) starts the day after it
  perform pg_temp.sales('2037-12-07');
  perform pg_temp.ok(freeze_review_week('2037-11-29') > 0, 'week 29/11 locked');   -- on its own: a statement does not see what a function in it wrote
  perform pg_temp.ok((select week_from = '2037-12-01' and week_end = '2037-12-05' from review_weeks where week_start = '2037-11-29')
    and (select count(*) > 0 and bool_and(period_start = '2037-12-01' and period_end = '2037-12-05') from review_week_targets where week_start = '2037-11-29'), 'the week after an extended week is locked from 01/12');
  delete from targets_weekly where period_start >= '2037-11-22';
  perform pg_temp.sales('2038-01-04');
  perform pg_temp.ok(freeze_review_week('2037-12-06') > 0 and freeze_review_week('2037-12-27') > 0, 'two weeks locked');
  perform pg_temp.ok((select string_agg(concat_ws(' ', to_char(period_start, 'DD/MM') || '-' || to_char(period_end, 'DD/MM'), round(target_units, 4)::float, round(target_gmv, 4)::float, round(ads_target, 4)::float, round(promo_target, 4)::float), ', ' order by period_start)
    from review_week_targets where week_start = '2037-12-27') = '27/12-31/12 50 500 100 150, 01/01-02/01 40 400 80 120', 'one piece per month');
  perform pg_temp.ok((select (round(target_units, 4), round(target_gmv, 4), round(ads_budget, 4), round(promo_budget, 4)) = (90, 900, 180, 270) from review_snapshot where week_start = '2037-12-27' and sku = 'ZT01'), 'snapshot = sum of the pieces');
  perform pg_temp.ok(pg_temp.confirm(lead, dec, pg_temp.months(array['ZT01'], 31), pg_temp.weeks(array['ZT01'], array['2037-12-13/2037-12-19', '2037-12-20/2037-12-26'], 7)) = 'ok', 'December confirmed');
  perform pg_temp.ok(pg_temp.week_units(dec) = '01=50 06=70 13=7 20=7 27=50', 'E01-REQ-18 prorated locked weeks stay');
  -- the first lock of that week while only one of the two months has weekly rows: all seven days, both months
  begin
    update review_weeks set frozen_at = null, week_from = null where week_start = '2037-12-27';
    perform pg_temp.ok((select count(*) = 1 and min(period_end) = '2037-12-31' from targets_weekly where week_start = '2037-12-27'), 'only December has weekly rows');
    perform pg_temp.ok(freeze_review_week('2037-12-27') > 0, 'locked with weekly rows of December only');
    perform pg_temp.ok((select week_from = '2037-12-27' and week_end = '2038-01-02' from review_weeks where week_start = '2037-12-27')
      and (select string_agg(to_char(period_start, 'DD/MM') || '-' || to_char(period_end, 'DD/MM') || ' ' || round(target_units, 4)::float, ', ' order by period_start) from review_week_targets where week_start = '2037-12-27') = '27/12-31/12 50, 01/01-02/01 40',
      'first lock with weekly rows of December only keeps the January days');
    update review_weeks set frozen_at = null, week_from = null where week_start = '2037-12-27';
    delete from targets_weekly where week_start = '2037-12-27';
    insert into targets_weekly (sku, week_start, period_start, period_end, target_units) values ('ZT01', '2037-12-27', '2038-01-01', '2038-01-02', 9);
    perform pg_temp.ok(freeze_review_week('2037-12-27') > 0, 'locked with weekly rows of January only');
    perform pg_temp.ok((select week_from = '2037-12-27' and week_end = '2038-01-02' from review_weeks where week_start = '2037-12-27')
      and (select string_agg(to_char(period_start, 'DD/MM') || '-' || to_char(period_end, 'DD/MM') || ' ' || round(target_units, 4)::float, ', ' order by period_start) from review_week_targets where week_start = '2037-12-27') = '27/12-31/12 5, 01/01-02/01 9',
      'first lock with weekly rows of January only keeps the December days');
    raise exception using errcode = 'ZT000';   -- undo this block only
  exception when sqlstate 'ZT000' then null; end;
  -- an admin re-freezes that week while only December has weekly rows: same days, same target
  perform pg_temp.ok(freeze_review_week('2037-12-27', true) > 0, 'shared week re-frozen');
  perform pg_temp.ok((select week_from = '2037-12-27' and week_end = '2038-01-02' from review_weeks where week_start = '2037-12-27')
    and (select round(target_units, 4) = 90 from review_snapshot where week_start = '2037-12-27' and sku = 'ZT01'), 'forced re-freeze keeps the shared week');
  perform pg_temp.ok(pg_temp.confirm(lead, jan, pg_temp.months(array['ZT01'], 31), pg_temp.weeks(array['ZT01'], array['2038-01-03/2038-01-09', '2038-01-10/2038-01-16', '2038-01-17/2038-01-23', '2038-01-24/2038-01-31'], 7)) = 'ok', 'January confirmed');
  perform pg_temp.ok(pg_temp.week_units(jan) = '01=40 03=7 10=7 17=7 24=7' and pg_temp.week_units(dec) like '%27=50', 'E01-REQ-18 each month keeps its days of the shared week');

  -- E01-REQ-36: no direct write from the browser, an error and not 0 rows; service_role still writes
  s := pg_temp.state();
  foreach v in array array[
    $q$insert into targets_monthly (sku, month) values ('ZT02', '2037-12-01')$q$, $q$update targets_monthly set target_units = 1$q$, $q$delete from targets_monthly$q$,
    $q$insert into targets_weekly (sku, week_start, period_start, period_end) values ('ZT02', '2037-12-06', '2037-12-06', '2037-12-12')$q$, $q$update targets_weekly set target_units = 1$q$, $q$delete from targets_weekly$q$,
    $q$insert into target_versions (month, kind, monthly, weekly) values ('2037-12-01', 'before', '[]', '[]')$q$, $q$update target_versions set file_name = 'x'$q$, $q$delete from target_versions$q$,
    $q$update review_week_targets set target_units = 1$q$, $q$delete from review_week_targets$q$] loop
    foreach r in array array[lead, 'zt.pic@yes4all.com', 'anon'] loop
      perform pg_temp.ok(pg_temp.try(r, v) = '42501', 'E01-REQ-36 ' || r || ': ' || v);
    end loop;
  end loop;
  perform pg_temp.ok(pg_temp.state() = s, 'E01-REQ-36 nothing changed');
  perform pg_temp.ok(pg_temp.try('service_role', $q$insert into targets_monthly (sku, month, target_units) values ('ZT03', '2037-12-01', 5)$q$) = 'ok'
    and pg_temp.try('service_role', $q$insert into targets_weekly (sku, week_start, period_start, period_end) values ('ZT03', '2037-12-06', '2037-12-06', '2037-12-12')$q$) = 'ok'
    and pg_temp.try('service_role', $q$delete from targets_monthly where sku = 'ZT03'$q$) = 'ok', 'E01-REQ-36 service_role writes');

  -- reading: versions for leads only, the month for every member
  perform pg_temp.become('zt.pic@yes4all.com');
  perform pg_temp.ok((select count(*) = 0 from target_versions) and jsonb_array_length(target_month('2037-11-01') -> 'monthly') = 1, 'PIC reads the month, not the versions');
  perform pg_temp.become(lead);
  perform pg_temp.ok((select count(*) > 0 from target_versions), 'leader reads the versions');
  perform set_config('role', 'none', true); perform set_config('request.jwt.claims', '', true);

  -- E01-REQ-32
  perform pg_temp.ok(pg_temp.skus_state() = v_skus, 'E01-REQ-32 skus identical');
end $$;

rollback;
select 'all checks passed' as result;
