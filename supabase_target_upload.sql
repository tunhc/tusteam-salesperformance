-- ============================================================================
-- Update target page: saving a month's target (target-upload.html). Safe to re-run.
--   review_week_targets    what each SKU's target was when a review week was locked
--   freeze_review_week     locks a review week (the one live definition; the copy in
--                          supabase_schema_v2.sql is older: re-run this file after that one)
--   target_versions        every target a month has had, whole, with who / when / which file
--   target_month()         what the page reads for one month, with the `version` of that content
--   confirm_target_upload  replaces the month's target in one transaction, leader / manager only
-- Run AFTER supabase_stretch_target.sql, supabase_weekly_targets.sql, supabase_auto_ingest.sql,
-- supabase_auth.sql and supabase_home.sql (is_lead).
-- The browser can no longer write targets_monthly / targets_weekly directly, whatever the role;
-- service_role and the SQL of ingest.py / ingest_v2.py still can.
-- Tests: tests/target-upload.test.sql (test database only).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) Lock record: the days a review week had, and every SKU's target, when it was locked
-- ---------------------------------------------------------------------------
alter table review_weeks add column if not exists week_from date;
comment on column review_weeks.week_from is 'First day covered when the week was locked (the week after an extended one starts later than its Sunday); null = not locked yet';

create table if not exists review_week_targets (
  week_start    date not null references review_weeks(week_start) on delete cascade,
  period_start  date not null,          -- one piece per calendar month of the week
  period_end    date not null,
  sku           text not null,
  target_units  numeric,
  target_gmv    numeric,
  ads_target    numeric,
  promo_target  numeric,
  primary key (week_start, period_start, sku)
);
create index if not exists idx_review_week_targets_period on review_week_targets(period_start);
alter table review_week_targets enable row level security;
drop policy if exists "member read review_week_targets" on review_week_targets;
create policy "member read review_week_targets" on review_week_targets for select to authenticated using ((select public.is_member()));
do $$ begin
  grant select on review_week_targets to ai_reader;
  drop policy if exists "ai_reader read review_week_targets" on review_week_targets;
  create policy "ai_reader read review_week_targets" on review_week_targets for select to ai_reader using (true);
exception when undefined_object then null; end $$;

-- Target of the review week p_ws, days p_from..p_end: its weekly rows, and for a calendar month of the
-- week without any weekly row, that month's target per day.
create or replace function review_week_pieces(p_ws date, p_from date, p_end date)
returns table (period_start date, period_end date, sku text, target_units numeric, target_gmv numeric, ads_target numeric, promo_target numeric)
language sql stable set search_path = public as $$
  select w.period_start, w.period_end, w.sku, w.target_units, w.target_gmv, w.ads_target, w.promo_target
  from targets_weekly w where w.week_start = p_ws
  union all
  select min(d)::date, max(d)::date, t.sku,
         sum(t.target_units / extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))),
         sum(t.target_gmv   / extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))),
         sum(t.ads_target   / extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))),
         sum(t.promo_target / extract(day from (date_trunc('month', d) + interval '1 month - 1 day')))
  from generate_series(p_from, p_end, interval '1 day') d
  join targets_monthly t on t.month = date_trunc('month', d)::date
  where not exists (select 1 from targets_weekly w where w.week_start = p_ws and date_trunc('month', w.period_start)::date = t.month)
  group by t.month, t.sku
$$;

-- Locks a review week: its days, every SKU's target (review_week_targets) and its numbers (review_snapshot).
create or replace function freeze_review_week(p_week_start date, p_force boolean default false,
                                              p_due_dow int default 2, p_due_time time default '17:00')
returns int language plpgsql security definer set search_path = public as $$
declare v_ws date := p_week_start - extract(dow from p_week_start)::int;  -- snap to Sunday
        v_from date; v_we date; v_free date; v_old review_weeks; v_n int;
begin
  lock table review_weeks in row exclusive mode;   -- waits for a target upload being saved, so the days below are read after it
  -- days of the week: Sunday → Saturday. It runs longer when its weekly target does (last week of a month), and the
  -- week after such a week starts the day after it. A weekly target that covers fewer days (a week across two months,
  -- only one of them with weekly rows) does not cut the week: review_week_pieces fills the other month's days.
  -- Same rule on the page: reviewWeekDays in v2.js
  v_free := greatest(v_ws, coalesce((select week_end from review_weeks where week_start = v_ws - 7 and frozen_at is not null),
                                    (select max(period_end) from targets_weekly where week_start = v_ws - 7)) + 1);
  select least(min(period_start), v_free), greatest(max(period_end), v_ws + 6) into v_from, v_we from targets_weekly where week_start = v_ws;
  if p_force and coalesce(auth.role(), '') in ('anon', 'authenticated') then raise exception 'Only an admin can re-freeze a week'; end if;
  -- the week is locked once the second day after it has data (its last days' numbers have settled):
  -- Monday for a Saturday end; the hourly cron calls this too, so an extended week waits for its end
  if not p_force and not exists (select 1 from sales_daily where date > greatest(v_ws + 7, v_we + 1)) then return 0; end if;
  -- re-freezing a week across two months when only one of them has weekly targets: the other month's days stay in it
  select * into v_old from review_weeks where week_start = v_ws;
  if v_old.frozen_at is not null then
    if date_trunc('month', v_old.week_end) > date_trunc('month', v_we) then v_we := v_old.week_end; end if;
    if date_trunc('month', v_old.week_from) < date_trunc('month', v_from) then v_from := v_old.week_from; end if;
  end if;
  -- due: p_due_dow days after the day following the week's last day (Tuesday 17:00 for a Saturday end)
  insert into review_weeks (week_start, week_end, due_at)
  values (v_ws, v_we, ((v_we + 1 + p_due_dow)::timestamp + p_due_time) at time zone 'Asia/Ho_Chi_Minh')
  on conflict (week_start) do update set week_end = excluded.week_end, due_at = excluded.due_at where review_weeks.frozen_at is null;
  select * into v_old from review_weeks where week_start = v_ws;
  if v_old.frozen_at is not null and not p_force then return 0; end if;

  delete from review_week_targets where week_start = v_ws;
  insert into review_week_targets (week_start, period_start, period_end, sku, target_units, target_gmv, ads_target, promo_target)
  select v_ws, p.period_start, p.period_end, p.sku, p.target_units, p.target_gmv, p.ads_target, p.promo_target
  from review_week_pieces(v_ws, v_from, v_we) p;

  delete from review_snapshot where week_start = v_ws;
  with cur as (
    select sku, sum(units) units, sum(gmv) gmv, sum(ads) ads, sum(promo) promo, sum(ads_gmv) ads_gmv,
           sum(ads_units) ads_units, sum(total_clicks) clicks, sum(total_impressions) impressions, sum(glance_views) glance_views
    from sales_daily where date between v_from and v_we group by sku),
  prev as (
    select sku, sum(units) units, sum(gmv) gmv, sum(ads) ads, sum(promo) promo, sum(ads_gmv) ads_gmv,
           sum(glance_views) glance_views, sum(total_clicks) clicks
    from sales_daily where date between v_ws - 7 and v_ws - 1 group by sku),
  tgt as (
    select sku, sum(target_units) target_units, sum(target_gmv) target_gmv, sum(ads_target) ads_budget, sum(promo_target) promo_budget
    from review_week_targets where week_start = v_ws group by sku),
  keys as (select sku from cur union select sku from prev union select sku from tgt)
  insert into review_snapshot
  select v_ws, k.sku, c.units, c.gmv, c.ads, c.promo, c.ads_gmv, c.ads_units, c.clicks, c.impressions, c.glance_views,
         p.units, p.gmv, p.ads, p.promo, p.ads_gmv, p.glance_views, p.clicks,
         g.target_units, g.target_gmv, g.ads_budget, g.promo_budget,
         s.salable_y4a, s.salable_amz, s.rrp
  from keys k
  left join cur c on c.sku = k.sku left join prev p on p.sku = k.sku left join tgt g on g.sku = k.sku
  left join skus s on s.sku = k.sku;
  get diagnostics v_n = row_count;
  update review_weeks set frozen_at = now(), week_from = v_from, week_end = v_we where week_start = v_ws;
  return v_n;
end $$;
revoke all on function review_week_pieces(date, date, date) from public;
revoke all on function freeze_review_week(date, boolean, int, time) from public;
do $$ begin
  revoke all on function review_week_pieces(date, date, date) from anon, authenticated;
  revoke all on function freeze_review_week(date, boolean, int, time) from anon;
  grant execute on function freeze_review_week(date, boolean, int, time) to authenticated, service_role;   -- the dashboard locks an ended week
exception when undefined_object then null; end $$;

-- Weeks locked before this file existed: same rule, for the SKUs that have a target in the week's snapshot.
-- Only once per week (week_from is set from then on).
with done as (
  update review_weeks w set week_from = coalesce(
    (select min(t.period_start) from targets_weekly t where t.week_start = w.week_start),
    (select max(t.period_end) + 1 from targets_weekly t where t.week_start = w.week_start - 7 and t.period_end >= w.week_start),
    w.week_start)
  where w.frozen_at is not null and w.week_from is null
  returning w.week_start, w.week_from, w.week_end)
insert into review_week_targets (week_start, period_start, period_end, sku, target_units, target_gmv, ads_target, promo_target)
select d.week_start, p.period_start, p.period_end, p.sku, p.target_units, p.target_gmv, p.ads_target, p.promo_target
from done d cross join lateral review_week_pieces(d.week_start, d.week_from, d.week_end) p
where exists (select 1 from review_snapshot s where s.week_start = d.week_start and s.sku = p.sku
              and coalesce(s.target_units, s.target_gmv, s.ads_budget, s.promo_budget) is not null)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2) Versions: the month's whole target after each upload ('upload'), and before the first one or after
--    a script load in between ('before': no author, no file)
-- ---------------------------------------------------------------------------
create table if not exists target_versions (
  id              bigint generated always as identity primary key,
  month           date not null,
  kind            text not null check (kind in ('upload', 'before')),
  file_name       text,
  created_by      text,
  created_by_name text,
  created_at      timestamptz not null default clock_timestamp(),
  units           numeric,
  gmv             numeric,
  ads             numeric,
  promo           numeric,
  monthly         jsonb not null,       -- as target_month() → monthly (base and stretch)
  weekly          jsonb not null        -- as target_month() → weekly
);
create index if not exists idx_target_versions_month on target_versions(month, id desc);
alter table target_versions enable row level security;
drop policy if exists "lead read target_versions" on target_versions;
create policy "lead read target_versions" on target_versions for select to authenticated using ((select public.is_lead()));

-- ---------------------------------------------------------------------------
-- 3) What the page reads. `version` changes when anything an upload relies on changes: the target, the
--    locked weeks, a SKU's lifecycle (it decides which SKUs are accepted), or another upload of the same
--    numbers (so a request sent twice is saved once). Timestamps stay out: their text follows the session.
-- ---------------------------------------------------------------------------
create or replace function target_month(p_month date) returns jsonb
language sql stable security invoker set search_path = public as $$
  with m as (select date_trunc('month', p_month)::date a, (date_trunc('month', p_month) + interval '1 month - 1 day')::date z),
  d as (select
    (select coalesce(jsonb_agg(jsonb_build_object('sku', s.sku, 'lifecycle', s.lifecycle, 'product_name', s.product_name) order by s.sku), '[]') from skus s) skus,
    (select coalesce(jsonb_agg(jsonb_build_array(s.sku, s.lifecycle) order by s.sku), '[]') from skus s) cycles,
    (select coalesce(jsonb_agg(jsonb_build_object('sku', t.sku, 'target_units', t.target_units, 'target_gmv', t.target_gmv,
        'ads_target', t.ads_target, 'promo_target', t.promo_target, 'stretch_units', t.stretch_units, 'stretch_gmv', t.stretch_gmv,
        'stretch_ads', t.stretch_ads, 'stretch_promo', t.stretch_promo) order by t.sku), '[]')
      from targets_monthly t, m where t.month = m.a) monthly,
    (select coalesce(jsonb_agg(jsonb_build_object('sku', t.sku, 'week_start', t.week_start, 'period_start', t.period_start, 'period_end', t.period_end,
        'target_units', t.target_units, 'target_gmv', t.target_gmv, 'ads_target', t.ads_target, 'promo_target', t.promo_target) order by t.sku, t.period_start), '[]')
      from targets_weekly t, m where t.period_start between m.a and m.z) weekly,
    (select coalesce(jsonb_agg(jsonb_build_object('week_start', w.week_start, 'week_from', w.week_from, 'week_end', w.week_end, 'frozen_at', w.frozen_at) order by w.week_start), '[]')
      from review_weeks w, m where w.frozen_at is not null and coalesce(w.week_from, w.week_start) <= m.z and w.week_end >= m.a) locks,
    (select coalesce(jsonb_agg(jsonb_build_array(w.week_start, w.week_from, w.week_end) order by w.week_start), '[]')
      from review_weeks w, m where w.frozen_at is not null and coalesce(w.week_from, w.week_start) <= m.z and w.week_end >= m.a) lock_days,
    (select coalesce(jsonb_agg(jsonb_build_object('week_start', l.week_start, 'period_start', l.period_start, 'period_end', l.period_end, 'sku', l.sku,
        'target_units', l.target_units, 'target_gmv', l.target_gmv, 'ads_target', l.ads_target, 'promo_target', l.promo_target) order by l.period_start, l.sku), '[]')
      from review_week_targets l, m where l.period_start between m.a and m.z) locked,
    (select max(v.id) from target_versions v, m where v.month = m.a) last_version)
  select jsonb_build_object('version', md5(jsonb_build_array(monthly, weekly, lock_days, locked, cycles, last_version)::text),
    'skus', skus, 'monthly', monthly, 'weekly', weekly, 'locks', locks, 'locked', locked) from d
$$;

-- ---------------------------------------------------------------------------
-- 4) Saving. p_monthly: [{sku, target_units, target_gmv, ads_target, promo_target, stretch_*}] = every SKU that
--    has a target from now on; p_weekly: [{sku, period_start, period_end, target_units, …}] = the weeks not
--    locked, for every one of those SKUs. Built by target-file.js (`save`). The month is replaced, never added to.
--    Errors: 42501 not allowed, PT409 (HTTP 409) the month changed since the preview, 22023 bad rows.
-- ---------------------------------------------------------------------------
create or replace function confirm_target_upload(p_month date, p_version text, p_file text, p_monthly jsonb, p_weekly jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_end date; v_now jsonb; v_last target_versions; v_new target_versions; v_free date[]; v_bad text;
  v_skus int; v_periods int; v_days int; v_weeks int;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager được thay target.'; end if;
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception using errcode = '22023', message = 'Tháng phải là ngày đầu tháng.';
  end if;
  v_end := (p_month + interval '1 month - 1 day')::date;

  -- one upload, script load or week lock at a time; reading goes on
  lock table targets_monthly, targets_weekly, review_weeks in share row exclusive mode;
  v_now := target_month(p_month);
  if p_version is distinct from v_now ->> 'version' then
    raise exception using errcode = 'PT409', message = 'Target của tháng, tuần đã khóa hoặc danh sách SKU đã thay đổi sau khi xem trước.';
  end if;

  -- month rows
  if jsonb_typeof(p_monthly) is distinct from 'array' or jsonb_typeof(p_weekly) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Thiếu dữ liệu target.';
  end if;
  v_skus := jsonb_array_length(p_monthly);
  if v_skus = 0 then raise exception using errcode = '22023', message = 'Không có SKU nào có target để lưu.'; end if;
  select coalesce(r.sku, '(trống)') into v_bad from jsonb_to_recordset(p_monthly) r(sku text)
    where not exists (select 1 from skus s where s.sku = r.sku) limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s không có trên dashboard.', v_bad); end if;
  select r.sku into v_bad from jsonb_to_recordset(p_monthly) r(sku text) group by r.sku having count(*) > 1 limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s lặp lại.', v_bad); end if;
  -- the upper limit also refuses NaN and Infinity
  select r.sku into v_bad from jsonb_to_recordset(p_monthly) r(sku text, target_units numeric, target_gmv numeric, ads_target numeric, promo_target numeric,
      stretch_units numeric, stretch_gmv numeric, stretch_ads numeric, stretch_promo numeric)
    where exists (select 1 from unnest(array[target_units, target_gmv, ads_target, promo_target]) x where x is null or x < 0 or x > 1e12)
       or exists (select 1 from unnest(array[stretch_units, stretch_gmv, stretch_ads, stretch_promo]) x where x < 0 or x > 1e12) limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s có số target tháng bị trống, âm hoặc quá lớn.', v_bad); end if;

  -- week rows: the same weeks for every SKU, covering each day not locked exactly once
  select r.sku into v_bad from jsonb_to_recordset(p_weekly) r(sku text, target_units numeric, target_gmv numeric, ads_target numeric, promo_target numeric)
    where exists (select 1 from unnest(array[target_units, target_gmv, ads_target, promo_target]) x where x is null or x < 0 or x > 1e12) limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s có số target tuần bị trống, âm hoặc quá lớn.', v_bad); end if;
  select coalesce(r.sku, '(trống)') into v_bad from jsonb_to_recordset(p_weekly) r(sku text)
    where not exists (select 1 from jsonb_to_recordset(p_monthly) x(sku text) where x.sku = r.sku) limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s có target tuần nhưng không có target tháng.', v_bad); end if;
  if exists (select 1 from jsonb_to_recordset(p_weekly) r(period_start date, period_end date)
             where (r.period_start >= p_month and r.period_start <= r.period_end and r.period_end <= v_end) is not true) then
    raise exception using errcode = '22023', message = 'Có tuần nằm ngoài tháng.';
  end if;
  v_free := array(select d::date from generate_series(p_month, v_end, interval '1 day') d
                  where not exists (select 1 from review_weeks w where w.frozen_at is not null and d::date between coalesce(w.week_from, w.week_start) and w.week_end));
  if exists (select 1 from jsonb_to_recordset(p_weekly) r(period_start date, period_end date), generate_series(r.period_start, r.period_end, interval '1 day') d
             where not d::date = any(v_free)) then
    raise exception using errcode = '22023', message = 'Có tuần chạm vào ngày đã khóa.';
  end if;
  select count(*), coalesce(sum(p.period_end - p.period_start + 1), 0) into v_periods, v_days
    from (select distinct r.period_start, r.period_end from jsonb_to_recordset(p_weekly) r(period_start date, period_end date)) p;
  if v_days <> (select count(distinct d) from jsonb_to_recordset(p_weekly) r(period_start date, period_end date), generate_series(r.period_start, r.period_end, interval '1 day') d) then
    raise exception using errcode = '22023', message = 'Có hai tuần trùng ngày nhau.';
  end if;
  if v_days <> cardinality(v_free) then raise exception using errcode = '22023', message = 'Các tuần không phủ hết những ngày chưa khóa của tháng.'; end if;
  select count(*), count(distinct (r.sku, r.period_start)) into v_weeks, v_days from jsonb_to_recordset(p_weekly) r(sku text, period_start date);
  if v_weeks <> v_skus * v_periods or v_days <> v_weeks then
    raise exception using errcode = '22023', message = 'Có SKU thiếu hoặc lặp tuần.';
  end if;

  -- the target being replaced, unless the latest version already holds exactly it
  select * into v_last from target_versions where month = p_month order by id desc limit 1;
  if (v_now -> 'monthly' <> '[]' or v_now -> 'weekly' <> '[]')
     and (v_last.id is null or v_last.monthly <> v_now -> 'monthly' or v_last.weekly <> v_now -> 'weekly') then
    insert into target_versions (month, kind, units, gmv, ads, promo, monthly, weekly)
    select p_month, 'before', sum(t.target_units), sum(t.target_gmv), sum(t.ads_target), sum(t.promo_target), v_now -> 'monthly', v_now -> 'weekly'
    from targets_monthly t where t.month = p_month;
  end if;

  delete from targets_monthly where month = p_month;
  delete from targets_weekly where period_start between p_month and v_end;
  insert into targets_monthly (sku, month, target_units, target_gmv, ads_target, promo_target, stretch_units, stretch_gmv, stretch_ads, stretch_promo)
  select r.sku, p_month, r.target_units, r.target_gmv, r.ads_target, r.promo_target, r.stretch_units, r.stretch_gmv, r.stretch_ads, r.stretch_promo
  from jsonb_to_recordset(p_monthly) r(sku text, target_units numeric, target_gmv numeric, ads_target numeric, promo_target numeric,
    stretch_units numeric, stretch_gmv numeric, stretch_ads numeric, stretch_promo numeric);
  insert into targets_weekly (sku, week_start, period_start, period_end, target_units, target_gmv, ads_target, promo_target, source)
  select r.sku, r.period_start - extract(dow from r.period_start)::int, r.period_start, r.period_end,
         r.target_units, r.target_gmv, r.ads_target, r.promo_target, left(p_file, 200)
  from jsonb_to_recordset(p_weekly) r(sku text, period_start date, period_end date, target_units numeric, target_gmv numeric, ads_target numeric, promo_target numeric);
  -- locked weeks: as they were when locked, whatever the file or a script says
  insert into targets_weekly (sku, week_start, period_start, period_end, target_units, target_gmv, ads_target, promo_target, source)
  select l.sku, l.week_start, l.period_start, l.period_end, l.target_units, l.target_gmv, l.ads_target, l.promo_target, 'locked week'
  from review_week_targets l
  where l.period_start between p_month and v_end and exists (select 1 from skus s where s.sku = l.sku);

  v_now := target_month(p_month);
  insert into target_versions (month, kind, file_name, created_by, created_by_name, units, gmv, ads, promo, monthly, weekly)
  select p_month, 'upload', left(p_file, 200), lower(auth.jwt() ->> 'email'),
         (select m.display_name from team_members m where member_email(m.username) = lower(auth.jwt() ->> 'email') limit 1),
         sum(t.target_units), sum(t.target_gmv), sum(t.ads_target), sum(t.promo_target), v_now -> 'monthly', v_now -> 'weekly'
  from targets_monthly t where t.month = p_month
  returning * into v_new;
  -- the run log: its newest row is what makes every browser drop the rows it kept (BootCache, HomeCache, live race)
  insert into ingest_runs (ran_at, source, status, rows_in, rows_loaded, message)
  values (clock_timestamp(), 'target: upload', 'ok', v_skus, v_skus + jsonb_array_length(v_now -> 'weekly'), 'Target ' || to_char(p_month, 'MM/YYYY'));

  return jsonb_build_object('id', v_new.id, 'created_at', v_new.created_at, 'skus', v_skus,
    'unit', v_new.units, 'gmv', v_new.gmv, 'ads', v_new.ads, 'promo', v_new.promo);
end $$;

-- ---------------------------------------------------------------------------
-- 5) Access: signed-in users read; only the function above (or service_role / the SQL Editor) writes
-- ---------------------------------------------------------------------------
revoke all on function target_month(date) from public;
revoke all on function confirm_target_upload(date, text, text, jsonb, jsonb) from public;
do $$ begin
  revoke all on targets_monthly, targets_weekly, review_week_targets, target_versions from anon, authenticated;
  grant select on targets_monthly, targets_weekly, review_week_targets, target_versions to authenticated;
  grant all on review_week_targets, target_versions to service_role;
  revoke all on function target_month(date) from anon;
  revoke all on function confirm_target_upload(date, text, text, jsonb, jsonb) from anon;
  grant execute on function target_month(date) to authenticated, service_role;
  grant execute on function confirm_target_upload(date, text, text, jsonb, jsonb) to authenticated, service_role;
end $$;
notify pgrst, 'reload schema';

-- check, both 0 expected: SKUs whose pieces do not add up to the target in the week's snapshot,
-- and pieces with days outside their locked week
select
  (select count(*) from (
     select week_start, sku, sum(target_units) u, sum(target_gmv) g, sum(ads_target) a, sum(promo_target) p from review_week_targets group by 1, 2
     having coalesce(sum(target_units), sum(target_gmv), sum(ads_target), sum(promo_target)) is not null) r
   full join (select s.* from review_snapshot s join review_weeks w on w.week_start = s.week_start and w.frozen_at is not null
              where coalesce(s.target_units, s.target_gmv, s.ads_budget, s.promo_budget) is not null) s
     on s.week_start = r.week_start and s.sku = r.sku
   where r.sku is null or s.sku is null or abs(coalesce(r.u, 0) - coalesce(s.target_units, 0)) > 0.01 or abs(coalesce(r.g, 0) - coalesce(s.target_gmv, 0)) > 0.01
      or abs(coalesce(r.a, 0) - coalesce(s.ads_budget, 0)) > 0.01 or abs(coalesce(r.p, 0) - coalesce(s.promo_budget, 0)) > 0.01) as sku_weeks_not_matching,
  (select count(*) from review_week_targets r join review_weeks w on w.week_start = r.week_start
   where r.period_start < w.week_from or r.period_end > w.week_end) as pieces_outside_week;
