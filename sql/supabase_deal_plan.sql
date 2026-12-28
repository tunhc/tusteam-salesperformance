-- ============================================================================
-- Kế hoạch deal (deal-plan.html): the shared plan of Vendor Central deals, and the events the leader sets up. Safe to re-run.
--   deal_events, deal_plan, deal_plan_log   read by everybody who can sign in, written by the functions below only
--   save_deal(), remove_deal()              PIC: deals of their own SKUs; leader / manager: every SKU
--   fill_deal_numbers()                     same people: the numbers a deal could not have when it was saved
--   ok_deals()                              leader / manager: fine with these deals. Nobody has to: a deal without it runs all the same
--   undo_ok_deals()                         takes their own OK back, for two minutes: the button Hoàn tác after a slip
--   say_deal()                              góp ý of a leader / manager, answer of the PIC of the SKU
--   deal_notes(), deal_notes_see()          the bell of the top bar: what others did on the caller's deals; looked at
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

-- What a leader or manager said. It never stops a deal: one nobody looked at runs all the same. After the last day of a deal all of it is closed: nobody approves, comments or answers any more
--   request_*  an open word of theirs, until the PIC answers it (say_deal) or they approve the deal; a change of the deal does not close it; blank = nothing open
--   ok_*       they are fine with the deal as it is; goes when somebody changes what they looked at (save_deal)
--   seen_at    the last time one of them dealt with it (OK, a góp ý, a deal they typed); blank = "Cần duyệt". Goes when the PIC changes a deal they were fine with
--   said_at    their last góp ý since the last OK. The deal stays with those whatever the PIC answers or changes, until an OK; the bell tells them what the PIC did
--   ok_was     what the OK put away (seen_at, said_at, request_*), for undo_ok_deals()
-- The words themselves are in deal_plan_log. A database of before 28/12/2026 also has returned_* and return_reason: nothing uses them any more
alter table deal_plan add column if not exists request_at timestamptz, add column if not exists request_by text, add column if not exists request_by_name text, add column if not exists request_text text,
  add column if not exists ok_at timestamptz, add column if not exists ok_by text, add column if not exists ok_by_name text, add column if not exists seen_at timestamptz, add column if not exists said_at timestamptz, add column if not exists ok_was jsonb;
update deal_plan set said_at = request_at, seen_at = coalesce(seen_at, request_at) where request_at is not null and said_at is null;   -- questions of before said_at

-- Who changed what. The values are those of deal_log_value(); old null = new deal, new null = removed
create table if not exists deal_plan_log (
  id              bigint generated always as identity primary key,
  deal_id         bigint not null references deal_plan(id),
  changed_at      timestamptz not null default clock_timestamp(),
  action          text not null,                 -- see the check below
  old_value       jsonb,
  new_value       jsonb,
  changed_by      text not null,
  changed_by_name text
);
-- fill = numbers added once cost or price was there. ask = a góp ý of a leader; reply = the answer of the PIC. return, request, settle: before 28/12/2026
alter table deal_plan_log drop constraint if exists deal_plan_log_action_check;
alter table deal_plan_log add constraint deal_plan_log_action_check check (action in ('create', 'edit', 'fill', 'remove', 'ok', 'ask', 'reply', 'settle', 'return', 'request'));
-- said = the words; undid = what this step of a PIC ended or came after: the OK of a leader ('ok') or their góp ý ('ask')
alter table deal_plan_log add column if not exists said text, add column if not exists undid text check (undid in ('ok', 'ask'));
create index if not exists deal_plan_log_deal on deal_plan_log (deal_id, id);
-- the bell: up to which row of deal_plan_log somebody has looked. Read and written by deal_notes() and deal_notes_see() only
create table if not exists deal_notes_seen (email text primary key, log_id bigint not null, seen_at timestamptz not null default now());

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
      'returned_at', 'returned_by', 'returned_by_name', 'return_reason', 'request_at', 'request_by', 'request_by_name', 'request_text', 'ok_at', 'ok_by', 'ok_by_name', 'seen_at', 'said_at', 'ok_was']
    || jsonb_build_object('event', (select e.name from deal_events e where e.id = d.event_id))
$$;
-- a row as the browser may see it
create or replace function deal_row(d deal_plan) returns jsonb language sql stable as $$ select to_jsonb(d) - array['created_by', 'updated_by', 'removed_by', 'returned_by', 'request_by', 'ok_by', 'ok_was'] $$;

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
declare v_old deal_plan; v_new deal_plan; v_bad text; v_email text := lower(auth.jwt() ->> 'email'); v_name text := deal_user_name(); v_started boolean := false; v_nums jsonb; v_moved boolean; v_undid text;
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
  -- What a leader said is about the deal as it was. A changed input ends their OK. It does not answer an open góp ý, only words do (say_deal), but like a new reason it is news to them; note, status, promo and event are neither.
  -- After such an edit the deal is one to look at again, unless a leader has said something about it: then it stays with those (said_at). All this only for a PIC and a deal that is not over: an edit of a leader leaves the review where it was
  if p_id is null then
    v_new.seen_at := case when is_lead() then now() end;
  elsif not is_lead() and greatest(v_old.end_date, v_new.end_date) >= deal_today() then
    v_moved := (v_new.sku, v_new.type, v_new.start_date, v_new.end_date, v_new.price, v_new.funding, v_new.ads_rate) is distinct from (v_old.sku, v_old.type, v_old.start_date, v_old.end_date, v_old.price, v_old.funding, v_old.ads_rate);
    if v_moved or (v_old.request_at is not null and v_new.reason is distinct from v_old.reason) then
      v_undid := case when v_old.ok_at is not null then 'ok' when v_old.said_at is not null then 'ask' end;
      v_new.seen_at := case when v_old.said_at is not null then v_old.seen_at end;
      v_new.ok_at := null; v_new.ok_by := null; v_new.ok_by_name := null;
    end if;
  end if;
  if v_new.cm3_deal < 0 and v_new.reason is null then
    raise exception using errcode = '22023', message = 'Lý do: CM3 tại giá deal đang âm, cần ghi lý do mới lưu được.';
  end if;

  if p_id is null then
    insert into deal_plan (sku, type, start_date, end_date, price, funding, event_id, status, promo_link, promo_code, note, reason, units_per_day, units_from, units_to, price_now, price_source, ads_rate,
      lane, normal_price, cm3_normal, cm3_deal, max_funding, uplift_discount, uplift_type, units, missing, seen_at, created_by, created_by_name, updated_by, updated_by_name)
    values (v_new.sku, v_new.type, v_new.start_date, v_new.end_date, v_new.price, v_new.funding, v_new.event_id, v_new.status, v_new.promo_link, v_new.promo_code, v_new.note, v_new.reason, v_new.units_per_day, v_new.units_from,
      v_new.units_to, v_new.price_now, v_new.price_source, v_new.ads_rate, v_new.lane, v_new.normal_price, v_new.cm3_normal, v_new.cm3_deal, v_new.max_funding, v_new.uplift_discount, v_new.uplift_type, v_new.units, v_new.missing, v_new.seen_at,
      v_email, v_name, v_email, v_name)
    returning * into v_new;
  else
    if v_new is not distinct from v_old then return deal_row(v_old); end if;
    v_new := deal_store(v_new, v_email, v_name);
  end if;
  insert into deal_plan_log (deal_id, action, old_value, new_value, undid, changed_by, changed_by_name)
  values (v_new.id, case when p_id is null then 'create' else 'edit' end, case when p_id is not null then deal_log_value(v_old) end, deal_log_value(v_new), v_undid, v_email, v_name);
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
      ok_at = d.ok_at, ok_by = d.ok_by, ok_by_name = d.ok_by_name, seen_at = d.seen_at, said_at = d.said_at,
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

-- What somebody writes on a deal, cleaned. Raises when it is blank
create or replace function deal_said(p_text text, p_what text) returns text language plpgsql immutable as $$
declare v text := nullif(btrim(p_text, E' \t\r\n'), '');
begin
  if v is null then raise exception using errcode = '22023', message = p_what || ': cần ghi nội dung.'; end if;
  if length(v) > 2000 then raise exception using errcode = '22023', message = p_what || ': quá dài, tối đa 2000 ký tự.'; end if;
  return v;
end $$;

drop function if exists return_deal(bigint, int, text);
drop function if exists request_deal(bigint, int, text);

-- A word on a deal, before or while it runs. Every one stays: they are rows of the history.
--   of a leader or manager: a góp ý: the deal is "Đang góp ý" until the PIC answers it in words
--   of the PIC of the SKU: the answer. Only where a leader has said something: before that there is the note of the deal
-- An OK closes the talk: nobody writes any more, unless the PIC changes the deal, which ends the OK (save_deal)
-- A góp ý makes a new version, so that a form of the PIC opened before it cannot answer it unread; an answer does not get in the way of a form
drop function if exists say_deal(bigint, text, boolean);
drop function if exists settle_deal_request(bigint, int);
create or replace function say_deal(p_id bigint, p_text text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old deal_plan := deal_for_change(p_id, (select version from deal_plan where id = p_id)); v deal_plan := v_old; v_lead boolean := is_lead(); v_text text := deal_said(p_text, 'Nội dung');
  v_email text := lower(auth.jwt() ->> 'email'); v_name text := deal_user_name();
begin
  if v_old.ok_at is not null then raise exception using errcode = '22023', message = 'Deal này đã duyệt nên không góp ý thêm nữa.'; end if;
  if v_old.end_date < deal_today() then raise exception using errcode = '22023', message = 'Deal này đã chạy xong nên không góp ý hay trả lời nữa.'; end if;
  if not v_lead and v_old.said_at is null then raise exception using errcode = '22023', message = 'Deal này chưa có góp ý nào để trả lời.'; end if;
  if v_lead then
    v.request_at := now(); v.request_by := v_email; v.request_by_name := v_name; v.request_text := v_text; v.seen_at := now(); v.said_at := now();
    v := deal_store(v, v_email, v_name);
  else
    update deal_plan set request_at = null, request_by = null, request_by_name = null, request_text = null where id = p_id returning * into v;
  end if;
  insert into deal_plan_log (deal_id, action, said, undid, changed_by, changed_by_name)
  values (p_id, case when v_lead then 'ask' else 'reply' end, v_text, case when not v_lead then 'ask' end, v_email, v_name);
  return deal_row(v);
end $$;

-- A leader or manager is fine with these deals: [{id, version: the one they saw}]. One that is not as they saw it, or cannot take an OK any more, is left alone and named:
-- → {rows: [deal], skipped: [{id, why}]}
create or replace function ok_deals(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x record; v deal_plan; v_why text; v_rows jsonb := '[]'; v_skipped jsonb := '[]'; v_email text := lower(auth.jwt() ->> 'email'); v_name text := deal_user_name();
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager duyệt deal được.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception using errcode = '22023', message = 'Chưa chọn deal nào.'; end if;
  if jsonb_array_length(p_items) not between 1 and 500 then raise exception using errcode = '22023', message = 'Chọn từ 1 đến 500 deal.'; end if;
  for x in select (i ->> 'id')::bigint id, max((i ->> 'version')::int) version from jsonb_array_elements(p_items) i group by 1 order by 1 loop
    select * into v from deal_plan where id = x.id for update;
    v_why := case when v.id is null or v.removed_at is not null then 'không còn trong kế hoạch' when v.version is distinct from x.version then format('vừa được %s đổi', coalesce(v.updated_by_name, 'người khác'))
      when v.status in ('Cancelled', 'Rejected') then 'không chạy nữa' when v.end_date < deal_today() then 'đã chạy xong' end;
    if v_why is not null then v_skipped := v_skipped || jsonb_build_object('id', x.id, 'why', v_why); continue; end if;
    if v.ok_at is null then
      update deal_plan set ok_at = now(), ok_by = v_email, ok_by_name = v_name, ok_was = jsonb_build_object('seen_at', seen_at, 'said_at', said_at, 'request_at', request_at, 'request_by', request_by, 'request_by_name', request_by_name, 'request_text', request_text),
        seen_at = now(), said_at = null, request_at = null, request_by = null, request_by_name = null, request_text = null where id = x.id returning * into v;
      insert into deal_plan_log (deal_id, action, changed_by, changed_by_name) values (x.id, 'ok', v_email, v_name);
    end if;
    v_rows := v_rows || deal_row(v);
  end loop;
  return jsonb_build_object('rows', v_rows, 'skipped', v_skipped);
end $$;

-- A slip: the caller takes their own OK of the last two minutes back, and the deal stands where it stood before, a góp ý open again. The OK leaves the history and the bell too.
-- One that is older, of somebody else, or ended by a change of the PIC is left alone. → {rows: [deal]}
create or replace function undo_ok_deals(p_ids bigint[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v deal_plan; v_at timestamptz; v_rows jsonb := '[]'; v_email text := lower(auth.jwt() ->> 'email');
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager duyệt deal được.'; end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 500 then raise exception using errcode = '22023', message = 'Chọn từ 1 đến 500 deal.'; end if;
  for v in select * from deal_plan where id = any(p_ids) and removed_at is null and ok_by = v_email and ok_at > now() - interval '2 minutes' and ok_was is not null order by id for update loop
    v_at := v.ok_at;
    update deal_plan set ok_at = null, ok_by = null, ok_by_name = null, ok_was = null, seen_at = (v.ok_was ->> 'seen_at')::timestamptz, said_at = (v.ok_was ->> 'said_at')::timestamptz, request_at = (v.ok_was ->> 'request_at')::timestamptz,
      request_by = v.ok_was ->> 'request_by', request_by_name = v.ok_was ->> 'request_by_name', request_text = v.ok_was ->> 'request_text' where id = v.id returning * into v;
    delete from deal_plan_log where deal_id = v.id and action = 'ok' and changed_by = v_email and changed_at >= v_at;
    v_rows := v_rows || deal_row(v);
  end loop;
  return jsonb_build_object('rows', v_rows);
end $$;

-- The bell of the top bar, for whoever calls: what others did in the last 30 days that concerns them, on deals that are not over, the latest first. Nobody else gets anything.
--   a PIC: every OK and góp ý of a leader or manager on the deals of their SKUs. A leader or manager: every answer of a PIC, and every edit of an input after an OK or a góp ý
-- → {unread, items: [{id, deal, sku, type, start, end, action, said, undid, at, by, old, new, fresh}]}
create or replace function deal_notes() returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (select lower(auth.jwt() ->> 'email') email, is_lead() lead, my_pic() pic),
  own as (select d.* from me join deal_plan d on d.removed_at is null and d.end_date >= deal_today() left join skus s on s.sku = d.sku where me.lead or s.pic = me.pic),
  n as (select l.*, d.sku, d.type, d.start_date, d.end_date, l.id > coalesce((select log_id from deal_notes_seen where email = me.email), 0) fresh
    from me join own d on true join deal_plan_log l on l.deal_id = d.id
    where l.changed_at > now() - interval '30 days' and l.changed_by <> me.email and case when me.lead then l.undid is not null else l.action in ('ok', 'ask') end),
  top as (select * from n order by id desc limit 30)
  select jsonb_build_object('unread', (select count(*) from n where fresh),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'deal', deal_id, 'sku', sku, 'type', type, 'start', start_date, 'end', end_date, 'action', action, 'said', said, 'undid', undid, 'at', changed_at, 'by', changed_by_name,
      'old', case when action = 'edit' then old_value end, 'new', case when action = 'edit' then new_value end, 'fresh', fresh) order by id desc), '[]') from top))
$$;
-- everything up to this row of the history has been looked at
create or replace function deal_notes_see(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_lead() and my_pic() is null then raise exception using errcode = '42501', message = 'Tài khoản này không có thông báo.'; end if;
  insert into deal_notes_seen (email, log_id) select lower(auth.jwt() ->> 'email'), least(p_id, max(id)) from deal_plan_log having least(p_id, max(id)) is not null
    on conflict (email) do update set log_id = greatest(deal_notes_seen.log_id, excluded.log_id), seen_at = now();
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
alter table deal_notes_seen enable row level security;   -- and no policy: nobody reads or writes it from the browser
revoke all on deal_notes_seen from anon, authenticated;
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
      where table_schema = 'public' and table_name = t and column_name not in ('created_by', 'updated_by', 'removed_by', 'changed_by', 'returned_by', 'request_by', 'ok_by', 'ok_was');   -- ok_was holds the email of a góp ý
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
    'say_deal(bigint, text)', 'ok_deals(jsonb)', 'undo_ok_deals(bigint[])', 'deal_notes()', 'deal_notes_see(bigint)', 'deal_budget(date)', 'deal_today()'] loop   -- deal_today: deal_budget runs as the caller
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, true, false expected (the browser reads the plan and cannot write it; signed-in users call the function, others not)
select has_column_privilege('authenticated', 'deal_plan', 'sku', 'select') can_read, has_table_privilege('authenticated', 'deal_plan', 'insert, update, delete') can_write,
       has_function_privilege('authenticated', 'save_deal(bigint, int, jsonb, jsonb)', 'execute') can_call, has_function_privilege('anon', 'save_deal(bigint, int, jsonb, jsonb)', 'execute') anon_can_call;
