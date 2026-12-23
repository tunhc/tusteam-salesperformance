-- Daily inventory snapshot (Inventory Tracking tab → "Lịch sử tồn kho"). Safe to run again.
--
-- Why: the tracker file is replaced on every load (pull-inventory, ~5 times a day), so when a sheet of the
-- source jumps (e.g. the AMZ sellable sheet drops to a few hundred units, or stops updating for days) the
-- dashboard only shows the latest numbers and nobody can see when it changed. inventory_snapshot does not
-- help: it is keyed by the file's as-of date, keeps Y4A / AMZ stock only, and every load overwrites it.
--
-- What: one row per team SKU per capture day (Vietnam time) with what the file said at the LAST load of
-- that day: sellable AMZ / Y4A, AMZ in-transit, open incoming AMZ / Y4A, the as-of date of each sheet, how
-- many loads ran that day and when. Rows are written by a trigger on inventory_uploads (one row per load,
-- inserted at the end of inv_upload_finish), so the load function itself is not changed; a failure here only
-- raises a warning and never stops a load.
--
-- History before this file: rebuilt from inventory_snapshot (stock, by its as-of date) and incoming_eta_log
-- (open incoming per file date), marked backfill = true; those days have no in-transit and no as-of dates, and
-- their incoming can be a little high (a line removed later the same file date stays in incoming_eta_log).
--
-- Kept: the last 90 days (today and the 90 days before it, so the 90-day view of the tab still has the day before
-- its first day to compare with). Every capture deletes older days.
begin;

create table if not exists public.inventory_daily (
  capture_date    date not null,                 -- day of the load, Asia/Ho_Chi_Minh
  sku             text not null,
  salable_amz     numeric,                       -- inventory_sellable.inv_amz (Vendor Central on hand per ASIN, summed)
  salable_y4a     numeric,                       -- inventory_sellable.inv_y4a
  amz_in_transit  numeric,                       -- inventory_sellable.amz_in_transit (VC sellable in transit)
  incoming_amz    numeric,                       -- open lines of the incoming tracker, AMZ (without the VC in-transit lines); null = no AMZ incoming file that day
  incoming_y4a    numeric,                       -- open lines of the incoming tracker, Y4A; null = no Y4A incoming file that day
  in_file         boolean not null default true, -- false: the SKU is in neither the stock sheets nor the incoming sheets of this load
                                                 --        (kept because it was in an earlier capture, stored as 0)
  amz_as_of       date, y4a_as_of date,          -- as-of dates of the stock sheets
  inc_amz_as_of   date, inc_y4a_as_of date,      -- log dates of the incoming sheets
  loads           int not null default 1,        -- loads captured that day (0 = rebuilt from older tables, or only the run of this file)
  first_at        timestamptz,                   -- first load of the day
  loaded_at       timestamptz,                   -- last load of the day (the numbers kept)
  backfill        boolean not null default false,
  primary key (capture_date, sku)
);
create index if not exists inventory_daily_sku on public.inventory_daily (sku, capture_date desc);

alter table public.inventory_daily enable row level security;
drop policy if exists "member read inventory_daily" on public.inventory_daily;
create policy "member read inventory_daily" on public.inventory_daily for select to authenticated using ((select public.is_member()));
revoke all on public.inventory_daily from anon;
grant select on public.inventory_daily to authenticated;
do $$ begin
  execute 'grant select on public.inventory_daily to ai_reader';
  execute 'drop policy if exists "ai_reader read inventory_daily" on public.inventory_daily';
  execute 'create policy "ai_reader read inventory_daily" on public.inventory_daily for select to ai_reader using (true)';
exception when undefined_object then null; end $$;

-- Capture what the tables hold now as today's row of every team SKU (table skus) that is in the stock sheets or has
-- open incoming, plus every SKU already captured today or on the previous capture day: those are written as 0 with
-- in_file = false, so a SKU that vanishes from the source shows as a drop the same day instead of keeping the numbers
-- of an earlier load. p_load = false (the run of this file): counts as no load (loads / loaded_at untouched).
-- Then drops the days older than 90 days.
drop function if exists public.inventory_daily_capture();
create or replace function public.inventory_daily_capture(p_load boolean default true)
returns int language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Ho_Chi_Minh')::date; prev date; n int;
begin
  select max(capture_date) into prev from inventory_daily where capture_date < d;
  insert into inventory_daily as t (capture_date, sku, salable_amz, salable_y4a, amz_in_transit, incoming_amz, incoming_y4a, in_file,
                                    amz_as_of, y4a_as_of, inc_amz_as_of, inc_y4a_as_of, loads, first_at, loaded_at, backfill)
  select d, k.sku, coalesce(i.inv_amz, 0), coalesce(i.inv_y4a, 0), coalesce(i.amz_in_transit, 0), coalesce(c.qa, 0), coalesce(c.qy, 0),
         i.sku is not null or c.sku is not null, i.amz_as_of, i.y4a_as_of, g.da, g.dy,
         case when p_load then 1 else 0 end, case when p_load then now() end, case when p_load then now() end, false
  from skus k
  left join inventory_sellable i on i.country = 'USA' and i.sku = k.sku
  left join (select sku, sum(qty) filter (where source = 'AMZ') qa, sum(qty) filter (where source = 'Y4A') qy
             from incoming_detail where country = 'USA' and po_name <> 'AMZ in-transit (VC)' group by sku) c on c.sku = k.sku
  cross join (select max(log_date) filter (where source = 'AMZ') da, max(log_date) filter (where source = 'Y4A') dy
              from incoming_detail where country = 'USA' and po_name <> 'AMZ in-transit (VC)') g
  where i.sku is not null or c.sku is not null
     or exists (select 1 from inventory_daily p where p.capture_date in (prev, d) and p.sku = k.sku)
  on conflict (capture_date, sku) do update set
    salable_amz = excluded.salable_amz, salable_y4a = excluded.salable_y4a, amz_in_transit = excluded.amz_in_transit,
    incoming_amz = excluded.incoming_amz, incoming_y4a = excluded.incoming_y4a, in_file = excluded.in_file,
    amz_as_of = excluded.amz_as_of, y4a_as_of = excluded.y4a_as_of, inc_amz_as_of = excluded.inc_amz_as_of, inc_y4a_as_of = excluded.inc_y4a_as_of,
    loads = case when t.backfill then 0 else t.loads end + case when p_load then 1 else 0 end,
    first_at = coalesce(t.first_at, excluded.first_at), loaded_at = coalesce(excluded.loaded_at, t.loaded_at), backfill = false;
  get diagnostics n = row_count;
  delete from inventory_daily where capture_date < d - 90;
  return n;
end $$;
revoke all on function public.inventory_daily_capture(boolean) from public, anon, authenticated;

-- every load: inv_upload_finish inserts one inventory_uploads row as its last step
create or replace function public.inventory_daily_on_upload()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.inventory_daily_capture(true);
  exception when others then
    raise warning 'inventory_daily_capture failed: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.inventory_daily_on_upload() from public, anon, authenticated;
drop trigger if exists inventory_daily_capture on public.inventory_uploads;
create trigger inventory_daily_capture after insert on public.inventory_uploads
  for each row execute function public.inventory_daily_on_upload();

-- History: the days before the first live capture (or before today), within the last 90 days, team SKUs that had a stock row
-- (inventory_snapshot) or open incoming (incoming_eta_log) that day. Incoming per warehouse is null when that
-- warehouse's incoming file was not logged that day. Existing rows are kept.
with vn as (select (now() at time zone 'Asia/Ho_Chi_Minh')::date today),
lim as (select coalesce((select min(capture_date) from public.inventory_daily where not backfill), (select today from vn)) d),
logs as (select log_date, bool_or(source = 'AMZ') has_a, bool_or(source = 'Y4A') has_y
         from incoming_eta_log where country = 'USA' group by 1),
inc as (select log_date, sku, sum(qty) filter (where source = 'AMZ') qa, sum(qty) filter (where source = 'Y4A') qy
        from incoming_eta_log where country = 'USA' group by 1, 2),
keys as (select snapshot_date d, sku from inventory_snapshot
         union select log_date, sku from inc)
insert into public.inventory_daily (capture_date, sku, salable_amz, salable_y4a, incoming_amz, incoming_y4a, in_file, loads, backfill)
select k.d, k.sku, coalesce(s.salable_amz, 0), coalesce(s.salable_y4a, 0),
       case when l.has_a then coalesce(e.qa, 0) end, case when l.has_y then coalesce(e.qy, 0) end, true, 0, true
from keys k
join skus m on m.sku = k.sku
left join inventory_snapshot s on s.snapshot_date = k.d and s.sku = k.sku
left join logs l on l.log_date = k.d
left join inc e on e.log_date = k.d and e.sku = k.sku
where k.d < (select d from lim)
  and k.d >= (select today from vn) - 90
  and exists (select 1 from inventory_snapshot x where x.snapshot_date = k.d)   -- only days that have a stock snapshot
on conflict (capture_date, sku) do nothing;

-- today's rows now (not counted as a load), without waiting for the next load
select public.inventory_daily_capture(false);

commit;
