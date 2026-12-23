-- =====================================================================
-- Vendor DS (dropship; Amazon calls it Direct Fulfillment) offer suppression → home page alert "Offer DS bị ẩn"
--
-- Source: SharePoint (Data Sciences - Data Analytics Partner) file "SUPPRESSION DATA", sheet "Data", one snapshot a
-- day of the whole company: Country (USA / CAN), Run Date, ASIN, Cost, Suppression Reason, Suggested Action.
-- Power Automate posts the file once a day to the Edge Function sku-alerts, which recognises it by its columns and
-- calls load_df_suppression() (see AUTOMATION_POWER_AUTOMATE.md).
--
--   df_suppression_runs   one row per run day of the file (so a day where none of ours is suppressed still counts)
--   df_suppression_daily  one row per run day × ASIN of ours, USA only (CAN rows of the file are skipped)
--   v_alert_suppression   latest run day, products not discontinued, with PIC / product line and "since"
--
-- need_action: false when Amazon's suggested action is "From time to time, Direct Fulfillment offers are temporarily
-- suppressed …" (Inventory management, most "Other reasons"): Amazon reinstates the offer by itself. True for
-- Missing cost, High cost, Missing weight and "Please contact Amazon Support".
-- Safe to re-run.
-- =====================================================================

create table if not exists df_suppression_runs (
  run_day    date primary key,
  run_at     timestamp,                 -- Run Date of the file (time as written in it)
  file_rows  int,                       -- rows of that day in the file (whole company)
  ours       int,                       -- country × ASIN rows of ours kept
  source     text,
  loaded_at  timestamptz not null default now()
);

create table if not exists df_suppression_daily (
  run_day     date not null,
  country     text not null,            -- always USA (CAN is skipped by the loader)
  asin        text not null,
  sku         text,
  reasons     text[],                   -- Suppression Reason(s), distinct
  actions     text[],                   -- Suggested Action(s), distinct
  need_action boolean not null default true,
  cost        numeric,                  -- Cost column (filled mostly for High cost)
  run_at      timestamp,
  loaded_at   timestamptz not null default now(),
  primary key (run_day, country, asin)
);
create index if not exists df_suppression_daily_asin_idx on df_suppression_daily (asin);

do $$ declare t text; begin
  foreach t in array array['df_suppression_runs','df_suppression_daily'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "member read %1$s" on %1$I', t);
    execute format('create policy "member read %1$s" on %1$I for select to authenticated using ((select is_member()))', t);
    execute format('revoke all on %I from anon', t);
    execute format('grant select on %I to authenticated', t);
  end loop;
end $$;

-- File rows (whole company): {run_at, country, asin, cost, reason, action}. Keeps only USA rows of our ASINs
-- (product_asins or skus.asin); the run days in the file replace what was stored for them.
create or replace function load_df_suppression(p_rows jsonb, p_source text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int; nf int;
begin
  create temp table _f on commit drop as
  select r.run_at, r.run_at::date run_day, upper(trim(coalesce(r.country, ''))) country, upper(trim(r.asin)) asin,
         r.cost, nullif(trim(r.reason), '') reason, nullif(trim(r.action), '') action
  from jsonb_to_recordset(p_rows) r(run_at timestamp, country text, asin text, cost numeric, reason text, action text)
  where r.run_at is not null and r.asin ~* '^[A-Z0-9]{10}$' and upper(trim(coalesce(r.country, ''))) in ('USA', 'US');
  select count(*) into nf from _f;
  if nf = 0 then raise exception 'Không có dòng USA nào có Run Date + ASIN'; end if;

  create temp table _o on commit drop as
  select f.run_day, f.country, f.asin,
         coalesce((select p.sku from product_asins p where p.asin = f.asin), (select min(s.sku) from skus s where s.asin = f.asin)) sku,
         array_agg(distinct f.reason) filter (where f.reason is not null) reasons,
         array_agg(distinct f.action) filter (where f.action is not null) actions,
         bool_or(coalesce(f.action, '') not ilike 'From time to time%') need_action,
         max(f.cost) cost, max(f.run_at) run_at
  from _f f
  where exists (select 1 from product_asins p where p.asin = f.asin) or exists (select 1 from skus s where s.asin = f.asin)
  group by f.run_day, f.country, f.asin;
  select count(*) into n from _o;

  delete from df_suppression_daily d where d.run_day in (select distinct run_day from _f);
  insert into df_suppression_daily (run_day, country, asin, sku, reasons, actions, need_action, cost, run_at)
  select run_day, country, asin, sku, reasons, actions, need_action, cost, run_at from _o;
  insert into df_suppression_runs as x (run_day, run_at, file_rows, ours, source)
  select f.run_day, max(f.run_at), count(*), (select count(*) from _o o where o.run_day = f.run_day), p_source
  from _f f group by f.run_day
  on conflict (run_day) do update set run_at = excluded.run_at, file_rows = excluded.file_rows, ours = excluded.ours,
    source = excluded.source, loaded_at = now();
  return jsonb_build_object('file_rows', nf, 'ours', n, 'days', (select jsonb_agg(distinct run_day) from _f), 'source', p_source);
end $$;
revoke all on function load_df_suppression(jsonb, text) from public, anon, authenticated;
grant execute on function load_df_suppression(jsonb, text) to service_role;

-- USA only (2026-12-23): drop CAN rows loaded before the loader skipped them
delete from df_suppression_daily where country not in ('USA', 'US');
update df_suppression_runs r set ours = (select count(*) from df_suppression_daily d where d.run_day = r.run_day);

-- Latest run day; discontinued products left out (same lifecycles as the price alert).
-- since = first run day of the current unbroken streak of that country × ASIN in the file.
create or replace view v_alert_suppression with (security_invoker = on) as
with last as (select max(run_day) d from df_suppression_runs)
select a.run_day as day, a.run_at, a.country, a.asin, coalesce(pm.sku, a.sku) sku, pm.product_name, pm.pic, pm.main_pl, pm.sub_pl,
       pm.category, pm.lifecycle, a.reasons, a.actions, a.need_action, a.cost,
       (select min(x.run_day) from df_suppression_daily x where x.asin = a.asin and x.country = a.country and x.run_day > coalesce(
          (select max(r.run_day) from df_suppression_runs r where r.run_day < a.run_day
             and not exists (select 1 from df_suppression_daily z where z.asin = a.asin and z.country = a.country and z.run_day = r.run_day)),
          '1900-01-01')) as since
from df_suppression_daily a join last on a.run_day = last.d
left join lateral (select * from v_product_master v where v.asin = a.asin order by v.main_asin desc, v.sku limit 1) pm on true
where lower(trim(coalesce(pm.lifecycle, ''))) not in ('inactived', 'withdrawal', 'obsoleted');
grant select on v_alert_suppression to authenticated;
revoke all on v_alert_suppression from anon;
