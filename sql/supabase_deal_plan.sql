-- ============================================================================
-- Kế hoạch deal (deal-plan.html): the shared plan of Vendor Central deals, and the events the leader sets up. Safe to re-run.
--   deal_events, deal_plan, deal_plan_log   read by everybody who can sign in, written by the functions below only
--   save_deal(), remove_deal()              PIC: deals of their own SKUs; leader / manager: every SKU
--   fill_deal_numbers()                     same people: the numbers a deal could not have when it was saved
--   return_deal(), request_deal()           leader / manager: send a deal back before its first day, ask the PIC for something after it
--   settle_deal_request()                   PIC of the SKU, leader / manager: the request is dealt with
--   save_deal_event(), delete_deal_event()  leader / manager
--   deal_budget()                           target and spend of a month by Main PL, for the budget on the page. Reads only
-- The CM3, the units and the maximum funding are worked out by the page (deal-calc.js, the one formula) and stored as they were
-- when the deal was saved. The database does not work them out again; it checks that none is missing without a reason.
-- Run AFTER supabase_auth.sql, supabase_guest.sql, supabase_home.sql (is_lead) and supabase_sku_edit.sql (my_pic, sku_used).
-- Tests: tests/deal-plan.test.sql (test database only).
-- ============================================================================

-- slots = the date ranges a PIC can pick, at most twenty: [{"start": "2027-01-05", "end": "2027-01-08"}]
create table if not exists deal_events (
  id              bigint generated always as identity primary key,
  name            text not null check (btrim(name) <> ''),
  start_date      date not null,
  end_date        date not null check (end_date >= start_date),
  slots           jsonb not null default '[]' check (jsonb_typeof(slots) = 'array' and jsonb_array_length(slots) <= 20),
  version         int not null default 1,        -- goes up with every change
  updated_at      timestamptz not null default now(),
  updated_by      text not null,                 -- email; not readable from the browser
  updated_by_name text
);
alter table deal_events drop constraint if exists deal_events_slots_check;   -- three until 26/12/2026
alter table deal_events add constraint deal_events_slots_check check (jsonb_typeof(slots) = 'array' and jsonb_array_length(slots) <= 20);
create unique index if not exists deal_events_name on deal_events (lower(name));

create table if not exists deal_plan (
  id              bigint generated always as identity primary key,
  sku             text not null,
  type            text not null check (type in ('Best Deal', 'Lightning Deal', 'Price Discount', 'Coupon', 'VPC', 'PED')),
  start_date      date not null,                 -- the deal belongs to the month of this day
  end_date        date not null check (end_date >= start_date),
  price           numeric not null check (price > 0),
  funding         numeric not null check (funding >= 0 and funding <= price),   -- $ per unit
  event_id        bigint references deal_events(id) on delete set null,
  status          text not null default 'New' check (status in ('New', 'Submitted', 'Live', 'Completed', 'Cancelled', 'Rejected')),
  promo_link      text,
  promo_code      text,
  note            text,
  reason          text,                          -- why the deal runs although it loses money
  -- what the numbers rest on, as it was when the deal was saved
  units_per_day   numeric,                       -- average of 15 days, units_from to units_to
  units_from      date,
  units_to        date,
  price_now       numeric,
  price_source    text,
  ads_rate        numeric,
  -- the numbers; null = could not be worked out, and missing says why
  lane            text,
  normal_price    numeric,
  cm3_normal      numeric,
  cm3_deal        numeric,
  max_funding     numeric,
  uplift_discount numeric,
  uplift_type     numeric,
  units           int,
  missing         text[] not null default '{}',  -- 'thiếu cost: FOB, RRP', 'thiếu giá đang bán'
  days            int generated always as (end_date - start_date + 1) stored,
  gmv             numeric generated always as (units * price) stored,
  cost            numeric generated always as (units * funding) stored,   -- units x funding, no platform fee
  version         int not null default 1,        -- goes up with every change
  created_at      timestamptz not null default now(),
  created_by      text not null,                 -- none of the emails is readable from the browser
  created_by_name text,
  updated_at      timestamptz not null default now(),
  updated_by      text not null,
  updated_by_name text,
  removed_at      timestamptz,                   -- set = taken out of the plan; the row and its history stay
  removed_by      text,
  removed_by_name text
);
create index if not exists deal_plan_sku on deal_plan (sku);
create index if not exists deal_plan_event on deal_plan (event_id);

-- Sent back by a leader before the first day: the deal stays in the plan and is out of the budget until the PIC changes it or the day comes.
-- Asked for by a leader once the deal runs: open until somebody marks it as dealt with. Both blank = nothing open
alter table deal_plan add column if not exists returned_at timestamptz, add column if not exists returned_by text, add column if not exists returned_by_name text, add column if not exists return_reason text,
  add column if not exists request_at timestamptz, add column if not exists request_by text, add column if not exists request_by_name text, add column if not exists request_text text;

-- Who changed what. The values are those of deal_log_value(); old null = new deal, new null = removed
create table if not exists deal_plan_log (
  id              bigint generated always as identity primary key,
  deal_id         bigint not null references deal_plan(id),
  changed_at      timestamptz not null default clock_timestamp(),
  action          text not null check (action in ('create', 'edit', 'fill', 'remove', 'return', 'request', 'settle')),   -- fill = numbers added once cost or price was there
  old_value       jsonb,
  new_value       jsonb,
  changed_by      text not null,
  changed_by_name text
);
alter table deal_plan_log drop constraint if exists deal_plan_log_action_check;   -- a table made before the last three actions
alter table deal_plan_log add constraint deal_plan_log_action_check check (action in ('create', 'edit', 'fill', 'remove', 'return', 'request', 'settle'));
create index if not exists deal_plan_log_deal on deal_plan_log (deal_id, id);

-- Deals run on US Pacific days
create or replace function deal_today() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;

create or replace function deal_user_name() returns text
language sql stable security definer set search_path = public as $$
  select max(m.display_name) from team_members m where member_email(m.username) = lower(auth.jwt() ->> 'email')
$$;

-- a day written yyyy-mm-dd, null when there is no such day
create or replace function deal_date(p text) returns date language plpgsql immutable as $$
begin
  if p ~ '^\d{4}-\d{2}-\d{2}$' then return make_date(left(p, 4)::int, substr(p, 6, 2)::int, right(p, 2)::int); end if;
  return null;
exception when others then return null;
end $$;

-- What is wrong with a deal as typed, null = nothing. The same rules and words as DealRules.check (deal-rules.js) and DealCalc.check
create or replace function deal_bad_input(d jsonb) returns text
language sql immutable set search_path = public as $$
  select case
    when jsonb_typeof(d) is distinct from 'object' then 'Không có deal nào để lưu'
    when coalesce(btrim(d ->> 'sku'), '') = '' then 'SKU: chưa có'
    when (d ->> 'type' in ('Best Deal', 'Lightning Deal', 'Price Discount', 'Coupon', 'VPC', 'PED')) is not true then 'Loại deal: phải là một trong Best Deal, Lightning Deal, Price Discount, Coupon, VPC, PED'
    when deal_date(d ->> 'start_date') is null then 'Ngày bắt đầu: không phải ngày hợp lệ'
    when deal_date(d ->> 'end_date') is null then 'Ngày kết thúc: không phải ngày hợp lệ'
    when deal_date(d ->> 'end_date') < deal_date(d ->> 'start_date') then 'Ngày kết thúc: trước ngày bắt đầu'
    when (d ->> 'price' ~ '^\d{1,6}(\.\d{1,4})?$') is not true then 'Giá deal: phải là số lớn hơn 0, tối đa 4 số lẻ'
    when (d ->> 'price')::numeric = 0 then 'Giá deal: phải là số lớn hơn 0, tối đa 4 số lẻ'
    when (d ->> 'funding' ~ '^\d{1,6}(\.\d{1,4})?$') is not true then 'Funding: phải là số $ mỗi unit, từ 0 trở lên, tối đa 4 số lẻ'
    when (d ->> 'funding')::numeric > (d ->> 'price')::numeric then 'Funding: không được cao hơn giá deal'
    when coalesce(d ->> 'event_id', '') !~ '^\d{0,15}$' then 'Event: không hợp lệ'
    when coalesce(d ->> 'status', 'New') not in ('New', 'Submitted', 'Live', 'Completed', 'Cancelled', 'Rejected') then 'Trạng thái: không có trong danh sách'
    when btrim(d ->> 'promo_link') <> '' and btrim(d ->> 'promo_link') !~* '^https?://\S+$' then 'Link promo: phải bắt đầu bằng http:// hoặc https:// và không có khoảng trắng'
    when length(d ->> 'promo_link') > 1000 or length(d ->> 'promo_code') > 100 or length(d ->> 'note') > 2000 or length(d ->> 'reason') > 2000 then 'Link promo, mã promotion, ghi chú hoặc lý do: quá dài'
  end
$$;

-- The numbers of a deal as the page sends them, all keys needed. Returns what is wrong, null = nothing
create or replace function deal_number_keys() returns text[] language sql immutable as $$
  select array['units_per_day', 'units_from', 'units_to', 'price_now', 'price_source', 'ads_rate', 'lane', 'normal_price', 'cm3_normal', 'cm3_deal',
    'max_funding', 'uplift_discount', 'uplift_type', 'units', 'missing'] $$;
create or replace function deal_bad_numbers(n jsonb) returns text
language sql immutable set search_path = public as $$
  select case
    when jsonb_typeof(n) is distinct from 'object' or (n ?& deal_number_keys()) is not true then 'Số dự kiến: chưa đủ'
    when exists (select 1 from jsonb_each(n) x where x.key in ('units_per_day', 'price_now', 'ads_rate', 'normal_price', 'cm3_normal', 'cm3_deal', 'max_funding', 'uplift_discount', 'uplift_type', 'units')
      and jsonb_typeof(x.value) not in ('number', 'null')) then 'Số dự kiến: không phải số'
    when (n -> 'units') <> 'null' and (n ->> 'units') !~ '^\d{1,9}$' then 'Số dự kiến: unit phải là số nguyên từ 0'
    when jsonb_typeof(n -> 'missing') <> 'array' then 'Số dự kiến: chưa ghi thông tin đang thiếu'
  end
$$;
-- A number may be blank only when the deal says what is missing, and says so only then
create or replace function deal_check_numbers(d deal_plan) returns void
language plpgsql immutable set search_path = public as $$
declare v_cost boolean := exists (select 1 from unnest(d.missing) m where m like 'thiếu cost: _%'); v_price boolean := 'thiếu giá đang bán' = any (d.missing);
begin
  if (d.cm3_deal is null) <> v_cost then raise exception using errcode = '22023', message = case when v_cost then 'CM3: đã có số nhưng deal ghi là thiếu cost.' else 'CM3: để trống mà không ghi đang thiếu cost nào.' end; end if;
  if (d.units is null) <> v_price then raise exception using errcode = '22023', message = case when v_price then 'Unit: đã có số nhưng deal ghi là thiếu giá đang bán.' else 'Unit: để trống mà không ghi thiếu giá đang bán.' end; end if;
  if cardinality(d.missing) <> v_cost::int + v_price::int or (d.cm3_normal is null) <> (d.cm3_deal is null) or (d.normal_price is null) <> (d.cm3_deal is null) or (d.lane is null) <> (d.cm3_deal is null) or (d.price_now is null) <> (d.units is null)
    or (d.uplift_discount is null) <> (d.units is null) or d.units_per_day is null or d.ads_rate is null or d.uplift_type is null then
    raise exception using errcode = '22023', message = 'Số dự kiến: không khớp với thông tin đang thiếu.';
  end if;
end $$;

create or replace function deal_log_value(d deal_plan) returns jsonb
language sql stable set search_path = public as $$
  select to_jsonb(d) - array['id', 'event_id', 'version', 'created_at', 'created_by', 'created_by_name', 'updated_at', 'updated_by', 'updated_by_name', 'removed_at', 'removed_by', 'removed_by_name',
      'returned_at', 'returned_by', 'returned_by_name', 'request_at', 'request_by', 'request_by_name']
    || jsonb_build_object('event', (select e.name from deal_events e where e.id = d.event_id))
$$;
-- a row as the browser may see it
create or replace function deal_row(d deal_plan) returns jsonb language sql stable as $$ select to_jsonb(d) - array['created_by', 'updated_by', 'removed_by', 'returned_by', 'request_by'] $$;

-- The three helpers that lock or write (deal_check_sku, deal_for_change, deal_store) are not security definer: they work inside the functions
-- below, which are, and a direct call has no right to the table. The revoke at the end is not enough: PART B of supabase_auth.sql undoes it.
-- May the caller change deals of this SKU? Raises when not. The SKU cannot be deleted until the save is done
create or replace function deal_check_sku(p_sku text) returns void
language plpgsql set search_path = public as $$
declare v_pic text; v_lead boolean := is_lead(); v_mine text := my_pic();
begin
  if not v_lead and v_mine is null then raise exception using errcode = '42501', message = 'Bạn không có quyền sửa kế hoạch deal.'; end if;
  select pic into v_pic from skus where sku = p_sku for share;
  if not v_lead and (not found or v_pic is distinct from v_mine) then raise exception using errcode = '42501', message = format('SKU %s không thuộc bạn.', p_sku); end if;
end $$;
-- The deal, locked, when the caller may change it and nobody else has since it was read
create or replace function deal_for_change(p_id bigint, p_version int) returns deal_plan
language plpgsql set search_path = public as $$
declare v deal_plan;
begin
  if not is_lead() and my_pic() is null then raise exception using errcode = '42501', message = 'Bạn không có quyền sửa kế hoạch deal.'; end if;
  select * into v from deal_plan where id = p_id for update;
  if found then perform deal_check_sku(v.sku); end if;
  if v.id is null or v.removed_at is not null then raise exception using errcode = 'PT409', message = 'Deal này không còn trong kế hoạch.'; end if;
  if v.version is distinct from p_version then raise exception using errcode = 'PT409', message = format('Deal này vừa được %s đổi.', coalesce(v.updated_by_name, 'người khác')); end if;
  return v;
end $$;

-- p_id null = a new deal, else p_version = the version the page showed
-- p_deal:    {sku, type, start_date, end_date, price, funding, event_id, status, promo_link, promo_code, note, reason}
-- p_numbers: deal_number_keys(). Read only when the SKU, type, dates, price or funding changed, or the Ads % typed for the deal before its first day; otherwise the stored numbers stay.
--            Once the deal has started, the stored average, selling price and Ads % stay whatever is sent.
-- Errors: 42501 not allowed, 22023 wrong input ("Ô: vì sao"), PT409 (HTTP 409) changed or removed by somebody else meanwhile.
create or replace function save_deal(p_id bigint, p_version int, p_deal jsonb, p_numbers jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old deal_plan; v_new deal_plan; v_bad text; v_email text := lower(auth.jwt() ->> 'email'); v_name text := deal_user_name(); v_started boolean := false; v_nums jsonb;
begin
  if not is_lead() and my_pic() is null then raise exception using errcode = '42501', message = 'Bạn không có quyền sửa kế hoạch deal.'; end if;
  if p_id is not null then v_old := deal_for_change(p_id, p_version); v_started := v_old.start_date <= deal_today(); end if;
  v_bad := deal_bad_input(p_deal);
  if v_bad is not null then raise exception using errcode = '22023', message = v_bad || '.'; end if;

  v_new := v_old;
  v_new.sku := btrim(p_deal ->> 'sku'); v_new.type := p_deal ->> 'type'; v_new.start_date := deal_date(p_deal ->> 'start_date'); v_new.end_date := deal_date(p_deal ->> 'end_date');
  v_new.price := trim_scale((p_deal ->> 'price')::numeric); v_new.funding := trim_scale((p_deal ->> 'funding')::numeric); v_new.event_id := nullif(p_deal ->> 'event_id', '')::bigint;
  v_new.status := coalesce(p_deal ->> 'status', 'New'); v_new.promo_link := nullif(btrim(p_deal ->> 'promo_link'), ''); v_new.promo_code := nullif(btrim(p_deal ->> 'promo_code'), '');
  v_new.note := nullif(btrim(p_deal ->> 'note', E' \t\r\n'), ''); v_new.reason := nullif(btrim(p_deal ->> 'reason', E' \t\r\n'), '');

  if v_started and v_new.sku <> v_old.sku then raise exception using errcode = '22023', message = 'SKU: deal đã đến ngày bắt đầu nên không đổi SKU được.'; end if;
  perform 1 from skus where sku = v_new.sku for share;   -- locked, so that a SKU deleted at this moment is seen as gone
  if not found then raise exception using errcode = '22023', message = format('SKU: %s không có trên dashboard.', v_new.sku); end if;
  perform deal_check_sku(v_new.sku);
  if v_new.event_id is not null then
    perform 1 from deal_events where id = v_new.event_id for key share;
    if not found then raise exception using errcode = '22023', message = 'Event: event đã chọn không còn nữa.'; end if;
  end if;

  if p_id is null or (v_new.sku, v_new.type, v_new.start_date, v_new.end_date, v_new.price, v_new.funding) is distinct from (v_old.sku, v_old.type, v_old.start_date, v_old.end_date, v_old.price, v_old.funding)
      or (not v_started and jsonb_typeof(p_numbers -> 'ads_rate') = 'number' and (p_numbers ->> 'ads_rate')::numeric is distinct from v_old.ads_rate) then
    v_bad := deal_bad_numbers(p_numbers);
    if v_bad is not null then raise exception using errcode = '22023', message = v_bad || '.'; end if;
    select jsonb_object_agg(k, p_numbers -> k) into v_nums from unnest(deal_number_keys()) k;
    if v_started then
      if v_old.units_per_day is not null then v_nums := v_nums - array['units_per_day', 'units_from', 'units_to']; end if;
      if v_old.price_now is not null then v_nums := v_nums - array['price_now', 'price_source']; end if;
      if v_old.ads_rate is not null then v_nums := v_nums - 'ads_rate'; end if;
    end if;
    v_new := jsonb_populate_record(v_new, v_nums);
    perform deal_check_numbers(v_new);
  end if;
  -- a deal sent back counts as dealt with once one of the six inputs or the reason changed; note, status, promo and event do not
  if (v_new.sku, v_new.type, v_new.start_date, v_new.end_date, v_new.price, v_new.funding, v_new.reason) is distinct from (v_old.sku, v_old.type, v_old.start_date, v_old.end_date, v_old.price, v_old.funding, v_old.reason) then
    v_new.returned_at := null; v_new.returned_by := null; v_new.returned_by_name := null; v_new.return_reason := null;
  end if;
  if v_new.cm3_deal < 0 and v_new.reason is null then
    raise exception using errcode = '22023', message = 'Lý do: CM3 tại giá deal đang âm, cần ghi lý do mới lưu được.';
  end if;

  if p_id is null then
    insert into deal_plan (sku, type, start_date, end_date, price, funding, event_id, status, promo_link, promo_code, note, reason, units_per_day, units_from, units_to, price_now, price_source, ads_rate,
      lane, normal_price, cm3_normal, cm3_deal, max_funding, uplift_discount, uplift_type, units, missing, created_by, created_by_name, updated_by, updated_by_name)
    values (v_new.sku, v_new.type, v_new.start_date, v_new.end_date, v_new.price, v_new.funding, v_new.event_id, v_new.status, v_new.promo_link, v_new.promo_code, v_new.note, v_new.reason, v_new.units_per_day, v_new.units_from,
      v_new.units_to, v_new.price_now, v_new.price_source, v_new.ads_rate, v_new.lane, v_new.normal_price, v_new.cm3_normal, v_new.cm3_deal, v_new.max_funding, v_new.uplift_discount, v_new.uplift_type, v_new.units, v_new.missing,
      v_email, v_name, v_email, v_name)
    returning * into v_new;
  else
    if v_new is not distinct from v_old then return deal_row(v_old); end if;
    v_new := deal_store(v_new, v_email, v_name);
  end if;
  insert into deal_plan_log (deal_id, action, old_value, new_value, changed_by, changed_by_name)
  values (v_new.id, case when p_id is null then 'create' else 'edit' end, case when p_id is not null then deal_log_value(v_old) end, deal_log_value(v_new), v_email, v_name);
  return deal_row(v_new);
end $$;

-- writes every field the functions here can change, one version up
create or replace function deal_store(d deal_plan, p_email text, p_name text) returns deal_plan
language plpgsql set search_path = public as $$
declare v deal_plan;
begin
  update deal_plan set sku = d.sku, type = d.type, start_date = d.start_date, end_date = d.end_date, price = d.price, funding = d.funding, event_id = d.event_id, status = d.status, promo_link = d.promo_link,
      promo_code = d.promo_code, note = d.note, reason = d.reason, units_per_day = d.units_per_day, units_from = d.units_from, units_to = d.units_to, price_now = d.price_now, price_source = d.price_source, ads_rate = d.ads_rate,
      lane = d.lane, normal_price = d.normal_price, cm3_normal = d.cm3_normal, cm3_deal = d.cm3_deal, max_funding = d.max_funding, uplift_discount = d.uplift_discount, uplift_type = d.uplift_type, units = d.units, missing = d.missing,
      returned_at = d.returned_at, returned_by = d.returned_by, returned_by_name = d.returned_by_name, return_reason = d.return_reason,
      request_at = d.request_at, request_by = d.request_by, request_by_name = d.request_by_name, request_text = d.request_text,
      version = version + 1, updated_at = now(), updated_by = p_email, updated_by_name = p_name
    where id = d.id returning * into v;
  return v;
end $$;

-- A deal saved without cost or without a selling price, and now there is one: stores the numbers that were blank and leaves every
-- other as it is. No reason is asked for here: a CM3 that turns out negative shows as "còn thiếu lý do" until somebody writes it.
create or replace function fill_deal_numbers(p_id bigint, p_version int, p_numbers jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old deal_plan := deal_for_change(p_id, p_version); v_new deal_plan; v_bad text := deal_bad_numbers(p_numbers); v_had jsonb := to_jsonb(v_old); v_nums jsonb;
  v_email text := lower(auth.jwt() ->> 'email'); v_name text := deal_user_name();
begin
  if v_bad is not null then raise exception using errcode = '22023', message = v_bad || '.'; end if;
  select jsonb_object_agg(k, p_numbers -> k) into v_nums from unnest(deal_number_keys()) k where k = 'missing' or v_had -> k = 'null';
  v_new := jsonb_populate_record(v_old, v_nums);
  perform deal_check_numbers(v_new);
  if (v_old.cm3_deal is null) = (v_new.cm3_deal is null) and (v_old.units is null) = (v_new.units is null) then
    raise exception using errcode = '22023', message = 'Deal này chưa có thêm số nào.';
  end if;
  v_new := deal_store(v_new, v_email, v_name);
  insert into deal_plan_log (deal_id, action, old_value, new_value, changed_by, changed_by_name) values (p_id, 'fill', deal_log_value(v_old), deal_log_value(v_new), v_email, v_name);
  return deal_row(v_new);
end $$;

create or replace function remove_deal(p_id bigint, p_version int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v deal_plan := deal_for_change(p_id, p_version); v_email text := lower(auth.jwt() ->> 'email'); v_name text := deal_user_name();
begin
  insert into deal_plan_log (deal_id, action, old_value, changed_by, changed_by_name) values (p_id, 'remove', deal_log_value(v), v_email, v_name);
  update deal_plan set removed_at = now(), removed_by = v_email, removed_by_name = v_name, version = version + 1 where id = p_id returning * into v;
  return deal_row(v);
end $$;

-- What a leader writes on a deal, cleaned. Raises when it is blank
create or replace function deal_said(p_text text, p_what text) returns text language plpgsql immutable as $$
declare v text := nullif(btrim(p_text, E' \t\r\n'), '');
begin
  if v is null then raise exception using errcode = '22023', message = p_what || ': cần ghi nội dung.'; end if;
  if length(v) > 2000 then raise exception using errcode = '22023', message = p_what || ': quá dài, tối đa 2000 ký tự.'; end if;
  return v;
end $$;

-- Before the first day only (US Pacific). A second time replaces the reason; the history keeps both
create or replace function return_deal(p_id bigint, p_version int, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old deal_plan; v_new deal_plan; v_text text; v_email text := lower(auth.jwt() ->> 'email'); v_name text := deal_user_name();
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager trả deal được.'; end if;
  v_text := deal_said(p_reason, 'Lý do trả về'); v_old := deal_for_change(p_id, p_version);
  if v_old.start_date <= deal_today() then raise exception using errcode = '22023', message = 'Deal đã đến ngày bắt đầu nên không trả về được. Ghi yêu cầu để PIC xử lý trên Vendor Central.'; end if;
  if v_old.return_reason = v_text then return deal_row(v_old); end if;
  v_new := v_old; v_new.returned_at := now(); v_new.returned_by := v_email; v_new.returned_by_name := v_name; v_new.return_reason := v_text;
  v_new := deal_store(v_new, v_email, v_name);
  insert into deal_plan_log (deal_id, action, old_value, new_value, changed_by, changed_by_name) values (p_id, 'return', deal_log_value(v_old), deal_log_value(v_new), v_email, v_name);
  return deal_row(v_new);
end $$;

-- From the first day on: before it the deal can be sent back
create or replace function request_deal(p_id bigint, p_version int, p_text text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old deal_plan; v_new deal_plan; v_text text; v_email text := lower(auth.jwt() ->> 'email'); v_name text := deal_user_name();
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager ghi yêu cầu được.'; end if;
  v_text := deal_said(p_text, 'Yêu cầu'); v_old := deal_for_change(p_id, p_version);
  if v_old.start_date > deal_today() then raise exception using errcode = '22023', message = 'Deal chưa đến ngày bắt đầu: dùng Trả về thay cho ghi yêu cầu.'; end if;
  if v_old.request_text = v_text then return deal_row(v_old); end if;
  v_new := v_old; v_new.request_at := now(); v_new.request_by := v_email; v_new.request_by_name := v_name; v_new.request_text := v_text;
  v_new := deal_store(v_new, v_email, v_name);
  insert into deal_plan_log (deal_id, action, old_value, new_value, changed_by, changed_by_name) values (p_id, 'request', deal_log_value(v_old), deal_log_value(v_new), v_email, v_name);
  return deal_row(v_new);
end $$;

create or replace function settle_deal_request(p_id bigint, p_version int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old deal_plan := deal_for_change(p_id, p_version); v_new deal_plan := v_old; v_email text := lower(auth.jwt() ->> 'email'); v_name text := deal_user_name();
begin
  if v_old.request_at is null then raise exception using errcode = '22023', message = 'Deal này không có yêu cầu nào đang mở.'; end if;
  v_new.request_at := null; v_new.request_by := null; v_new.request_by_name := null; v_new.request_text := null;
  v_new := deal_store(v_new, v_email, v_name);
  insert into deal_plan_log (deal_id, action, old_value, new_value, changed_by, changed_by_name) values (p_id, 'settle', deal_log_value(v_old), deal_log_value(v_new), v_email, v_name);
  return deal_row(v_new);
end $$;

-- What the budget of a month rests on, by Main PL, over the SKUs Tracking Target shows by default: not the SPT channel, not the hidden
-- SKUs (lifecycle Inactived, with the same exception as isInactiveSku in dashboard.js). The budget itself is DealRules.budget.
--   through  the team's latest day with sales before today in US Pacific, the same rule as DealCalc.load. The spend counts up to it
--   months   the months that have a target
--   pls      every Main PL: base target of the month (not stretch), spend of the month, average Ads of the 15 days that end on through
--   parts    the same numbers by Main PL and PIC ('' = no PIC); together they are pls
-- security invoker: whoever may not read the tables gets nothing
create or replace function deal_budget(p_month date) returns jsonb
language sql stable set search_path = public as $$
  with m as (select date_trunc('month', p_month)::date a, (date_trunc('month', p_month) + interval '1 month')::date b,
      (select max(date) from sales_daily where units > 0 and date < deal_today()) through),
  s as (select sku, coalesce(btrim(main_pl), '') pl, coalesce(btrim(pic), '') pic from skus where coalesce(channel, '') !~* 'spt' and (coalesce(lifecycle, '') !~* '^\s*inactiv' or sku = 'R9SH')),
  t as (select s.pl, s.pic, sum(x.ads_target) ads, sum(x.promo_target) promo from m join targets_monthly x on x.month = m.a join s using (sku) group by 1, 2),
  d as (select s.pl, s.pic, sum(x.ads) filter (where x.date >= m.a and x.date < m.b) ads, sum(x.promo) filter (where x.date >= m.a and x.date < m.b) promo, sum(x.ads) filter (where x.date > m.through - 15) ads15
    from m join sales_daily x on x.date <= m.through and (x.date > m.through - 15 or (x.date >= m.a and x.date < m.b)) join s using (sku) group by 1, 2),
  g as (select p.pl, p.pic, coalesce(t.ads, 0) ads_target, coalesce(t.promo, 0) promo_target, coalesce(d.ads, 0) ads, coalesce(d.promo, 0) promo, coalesce(d.ads15, 0) ads15 from (select distinct pl, pic from s) p left join t using (pl, pic) left join d using (pl, pic))
  select jsonb_build_object('month', to_char(m.a, 'YYYY-MM'), 'through', m.through,
    'months', (select coalesce(jsonb_agg(to_char(x.month, 'YYYY-MM') order by x.month), '[]') from (select distinct month from targets_monthly) x),
    'pls', (select coalesce(jsonb_agg(jsonb_build_object('pl', pl, 'ads_target', ads_target, 'promo_target', promo_target, 'ads_spent', ads, 'promo_spent', promo, 'ads_per_day', ads15 / 15) order by pl), '[]')
      from (select pl, sum(ads_target) ads_target, sum(promo_target) promo_target, sum(ads) ads, sum(promo) promo, sum(ads15) ads15 from g group by pl) x),
    'parts', (select coalesce(jsonb_agg(jsonb_build_object('pl', pl, 'pic', pic, 'ads_target', ads_target, 'promo_target', promo_target, 'ads_spent', ads, 'promo_spent', promo, 'ads_per_day', ads15 / 15) order by pl, pic), '[]') from g))
  from m
$$;

-- p_event: {name, start_date, end_date, slots: [{start, end}]}. The dates of the deals in the event never change with it.
create or replace function save_deal_event(p_id bigint, p_version int, p_event jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v deal_events; v_name text := regexp_replace(btrim(p_event ->> 'name'), '\s+', ' ', 'g'); v_from date := deal_date(p_event ->> 'start_date'); v_to date := deal_date(p_event ->> 'end_date');
  v_slots jsonb := coalesce(p_event -> 'slots', '[]'); v_bad text; s record; v_email text := lower(auth.jwt() ->> 'email');
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager tạo, sửa và xóa được event.'; end if;
  v_bad := case when coalesce(v_name, '') = '' then 'Tên event: chưa có' when length(v_name) > 100 then 'Tên event: quá dài'
    when v_from is null then 'Ngày bắt đầu: không phải ngày hợp lệ' when v_to is null then 'Ngày kết thúc: không phải ngày hợp lệ' when v_to < v_from then 'Ngày kết thúc: trước ngày bắt đầu'
    when jsonb_typeof(v_slots) <> 'array' then 'Range chạy: không hợp lệ' when jsonb_array_length(v_slots) > 20 then 'Range chạy: tối đa 20 range' end;
  if v_bad is null then
    for s in select n, deal_date(x ->> 'start') a, deal_date(x ->> 'end') b from jsonb_array_elements(v_slots) with ordinality y(x, n) order by n loop
      v_bad := format('Range chạy %s: ', s.n) || case when s.a is null or s.b is null then 'không phải ngày hợp lệ' when s.b < s.a then 'ngày kết thúc trước ngày bắt đầu' when s.a < v_from or s.b > v_to then 'nằm ngoài ngày của event' end;
      exit when v_bad is not null;
    end loop;
  end if;
  if v_bad is not null then raise exception using errcode = '22023', message = v_bad || '.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('start', x ->> 'start', 'end', x ->> 'end') order by x ->> 'start', x ->> 'end'), '[]') into v_slots from jsonb_array_elements(v_slots) x;

  if p_id is null then
    insert into deal_events (name, start_date, end_date, slots, updated_by, updated_by_name) values (v_name, v_from, v_to, v_slots, v_email, deal_user_name()) returning * into v;
  else
    update deal_events set name = v_name, start_date = v_from, end_date = v_to, slots = v_slots, version = version + 1, updated_at = now(), updated_by = v_email, updated_by_name = deal_user_name()
      where id = p_id and version = p_version returning * into v;
    if not found then raise exception using errcode = 'PT409', message = 'Event này vừa bị người khác đổi hoặc xóa.'; end if;
  end if;
  return to_jsonb(v) - 'updated_by';
exception when unique_violation then raise exception using errcode = '22023', message = format('Tên event: đã có event "%s".', v_name);
end $$;

create or replace function delete_deal_event(p_id bigint, p_version int) returns void
language plpgsql security definer set search_path = public as $$
declare v_n int; v_used text;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager tạo, sửa và xóa được event.'; end if;
  perform 1 from deal_events where id = p_id and version = p_version for update;   -- no deal or ASIN can join the event until this is done
  if not found then raise exception using errcode = 'PT409', message = 'Event này vừa bị người khác đổi hoặc xóa.'; end if;
  select count(*) into v_n from deal_plan where event_id = p_id and removed_at is null;
  -- VM deal (supabase_vm_list.sql, which runs after this file): the ASINs on a list, not those removed from it or that cannot be on one
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'vm_list_items' and column_name = 'event_id') then
    select string_agg(format('%s ASIN trong danh sách VM tháng %s', x.n, to_char(x.month, 'MM/YYYY')), ', ' order by x.month) into v_used from (
      select i.month, count(*) n from vm_list_items i join vm_lists l on l.month = i.month where i.event_id = p_id and not i.removed
        and case when l.status = 'closed' then exists (select 1 from vm_list_lines c where c.month = i.month and c.close_no = l.close_no and c.sku = i.sku) else vm_sku_bad(i.sku) is null end
      group by i.month) x;
  end if;
  -- and those the VM quoted (supabase_vm_quote.sql) without being asked, also when a PIC had removed them from the list
  if to_regclass('public.vm_deal_asins') is not null then
    select concat_ws(', ', v_used, string_agg(format('%s ASIN VM tự thêm tháng %s', x.n, to_char(x.month, 'MM/YYYY')), ', ' order by x.month)) into v_used from (
      select i.month, count(*) n from vm_list_items i join vm_lists l on l.month = i.month where i.event_id = p_id and exists (select 1 from vm_deal_asins d where d.month = i.month and d.sku = i.sku)
        and not exists (select 1 from vm_list_lines c where c.month = i.month and c.close_no = l.close_no and c.sku = i.sku)
      group by i.month) x;
    -- and the locked VM deals the leader moved to this event (supabase_vm_final.sql)
    select concat_ws(', ', nullif(v_used, ''), string_agg(format('%s VM deal đã khóa tháng %s', x.n, to_char(x.month, 'MM/YYYY')), ', ' order by x.month)) into v_used from (
      select d.month, count(*) n from vm_deal_asins d where d.event_id = p_id and d.final = 'run' and not exists (select 1 from vm_list_items i where i.month = d.month and i.sku = d.sku and i.event_id = p_id)
      group by d.month) x;
  end if;
  v_used := concat_ws(', ', case when v_n > 0 then v_n || ' deal' end, nullif(v_used, ''));
  if v_used <> '' then raise exception using errcode = '22023', message = format('Còn %s đang gắn với event này nên không xóa được.', v_used); end if;
  delete from deal_events where id = p_id;   -- a deal already removed keeps the event's name in its history
end $$;

-- Access: members and guests read, without the emails; nobody writes a table from the browser
alter table deal_events enable row level security;
alter table deal_plan enable row level security;
alter table deal_plan_log enable row level security;
drop policy if exists "member read deal_events" on deal_events;
create policy "member read deal_events" on deal_events for select to authenticated using ((select public.is_member()));
drop policy if exists "member read deal_plan" on deal_plan;
create policy "member read deal_plan" on deal_plan for select to authenticated using ((select public.is_member()));
drop policy if exists "member read deal_plan_log" on deal_plan_log;
create policy "member read deal_plan_log" on deal_plan_log for select to authenticated using ((select public.is_member()));

do $$
declare t text; f text; v_cols text; v_ai boolean := exists (select 1 from pg_roles where rolname = 'ai_reader');
begin
  foreach t in array array['deal_events', 'deal_plan', 'deal_plan_log'] loop
    select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name not in ('created_by', 'updated_by', 'removed_by', 'changed_by', 'returned_by', 'request_by');
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select (%s) on %I to authenticated', v_cols, t);
    execute format('grant all on %I to service_role', t);
    if v_ai then
      execute format('grant select (%s) on %I to ai_reader', v_cols, t);
      execute format('drop policy if exists %I on %I', 'ai_reader read ' || t, t);
      execute format('create policy %I on %I for select to ai_reader using (true)', 'ai_reader read ' || t, t);
    end if;
  end loop;
  -- the parts: nobody calls them from the browser
  foreach f in array array['deal_user_name()', 'deal_said(text, text)', 'deal_date(text)', 'deal_bad_input(jsonb)', 'deal_number_keys()', 'deal_bad_numbers(jsonb)', 'deal_check_numbers(deal_plan)', 'deal_log_value(deal_plan)',
    'deal_row(deal_plan)', 'deal_check_sku(text)', 'deal_for_change(bigint, int)', 'deal_store(deal_plan, text, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['save_deal(bigint, int, jsonb, jsonb)', 'fill_deal_numbers(bigint, int, jsonb)', 'remove_deal(bigint, int)', 'save_deal_event(bigint, int, jsonb)', 'delete_deal_event(bigint, int)',
    'return_deal(bigint, int, text)', 'request_deal(bigint, int, text)', 'settle_deal_request(bigint, int)', 'deal_budget(date)', 'deal_today()'] loop   -- deal_today: deal_budget runs as the caller
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, true, false expected (the browser reads the plan and cannot write it; signed-in users call the function, others not)
select has_column_privilege('authenticated', 'deal_plan', 'sku', 'select') can_read, has_table_privilege('authenticated', 'deal_plan', 'insert, update, delete') can_write,
       has_function_privilege('authenticated', 'save_deal(bigint, int, jsonb, jsonb)', 'execute') can_call, has_function_privilege('anon', 'save_deal(bigint, int, jsonb, jsonb)', 'execute') anon_can_call;
