-- ============================================================================
-- VM deal page (vm-deal.html): the monthly list of ASINs to ask the VM a deal for. Safe to re-run: it keeps the lists.
--   vm_lists         one row per month that has been opened; rev goes up with every change of its ASINs or dates
--   vm_list_items    what people decided per SKU: added, removed, the days it runs, the event
--   vm_list_done     "Xong" per PIC, with the SKUs the list of that PIC had
--   vm_list_lines    the list as it was each time it was closed, never changed afterwards
--   vm_list_changes  who did what, when, old and new value
--   open_vm_list(), close_vm_list(), reopen_vm_list()   leader / manager
--   save_vm_items(), mark_vm_done()                     leader / manager; a PIC for their own SKUs
-- Which SKUs are suggested is not stored: the page works it out from stock, arrivals and sales (vm-list.js), and sends the
-- numbers along when the list is closed. The database checks who asks, SPT, ASIN, dates and what others changed meanwhile.
-- Run AFTER supabase_auth.sql, supabase_guest.sql, supabase_home.sql (is_lead) and supabase_sku_edit.sql (my_pic, sku_used)
-- and supabase_deal_plan.sql (deal_events).
-- The browser reads the tables and cannot write them, whatever the role. Emails are not readable.
-- Errors: 42501 not allowed, 22023 bad request, PT409 (HTTP 409) somebody changed it meanwhile: read it again.
-- Tests: tests/vm-list.test.sql (test database only).
-- ============================================================================
create table if not exists vm_lists (
  month          date primary key check (extract(day from month) = 1),
  status         text not null default 'open',
  opened_at      timestamptz not null default now(),
  opened_by      text not null,      -- email; not readable from the browser
  opened_by_name text
);
alter table vm_lists drop constraint if exists vm_lists_status_check;
alter table vm_lists add constraint vm_lists_status_check check (status in ('open', 'closed'));
alter table vm_lists add column if not exists rev            int not null default 0;
alter table vm_lists add column if not exists close_no       int not null default 0;   -- how many times it was closed = its lines in vm_list_lines
alter table vm_lists add column if not exists closed_at      timestamptz;              -- closed_*: null while it is open
alter table vm_lists add column if not exists closed_by      text;
alter table vm_lists add column if not exists closed_by_name text;
alter table vm_lists add column if not exists round_no       int not null default 0;   -- rounds of VM quotes (supabase_vm_quote.sql); from the first on it stays closed
alter table vm_lists add column if not exists locked_at      timestamptz;              -- "Khóa kỳ" (supabase_vm_final.sql), once and for good: null = not locked
alter table vm_lists add column if not exists locked_by      text;                     -- email; not readable from the browser
alter table vm_lists add column if not exists locked_by_name text;

create table if not exists vm_list_items (
  month           date not null references vm_lists (month),
  sku             text not null,
  added           boolean not null default false,   -- "PIC thêm"
  removed         boolean not null default false,   -- "Đã bớt"
  start_date      date,
  end_date        date,
  rev             int not null default 1,
  updated_at      timestamptz not null default now(),
  updated_by      text not null,
  updated_by_name text,
  primary key (month, sku),
  check ((start_date is null) = (end_date is null) and end_date >= start_date)
);
-- An event of an ASIN on a list cannot be deleted (delete_deal_event in supabase_deal_plan.sql); one that was removed from the list loses it
alter table vm_list_items add column if not exists event_id bigint references deal_events (id) on delete set null;
create index if not exists idx_vm_list_items_sku on vm_list_items (sku);
create index if not exists idx_vm_list_items_event on vm_list_items (event_id);

create table if not exists vm_list_done (
  month        date not null references vm_lists (month),
  pic          text not null,                    -- 'Unassigned' = the SKUs without a PIC
  skus         text[] not null,                  -- their list at that moment: when it differs now, they are not done
  changed      boolean not null default false,   -- somebody added or removed one of their SKUs since
  done_at      timestamptz not null default now(),
  done_by      text not null,
  done_by_name text,
  primary key (month, pic)
);

create table if not exists vm_list_lines (
  month        date not null references vm_lists (month),
  close_no     int not null,
  sku          text not null,
  asin         text not null,
  product_name text not null,
  pic          text not null,
  main_pl      text,
  sub_pl       text,
  lifecycle    text,
  channel      text,
  added        boolean not null,
  why          text not null check (why in ('over', 'coming', 'nosales', 'under', 'few', 'empty')),   -- the rule: REASON in vm-list.js
  start_date   date,
  end_date     date,
  y4a          double precision not null,
  amz          double precision not null,
  inc          double precision not null,   -- arrivals before the deal starts
  ams          double precision not null,
  moc          double precision,            -- null = no sales in 3 months
  moc_after    double precision,
  primary key (month, close_no, sku)
);
alter table vm_list_lines add column if not exists event_id   bigint;   -- of the closing, no reference: the event may be deleted later
alter table vm_list_lines add column if not exists event_name text;
create index if not exists idx_vm_list_lines_sku on vm_list_lines (sku);

create table if not exists vm_list_changes (
  id              bigint generated always as identity primary key,
  changed_at      timestamptz not null default clock_timestamp(),
  month           date not null,
  action          text not null,
  sku             text,
  pic             text,
  old_value       jsonb,
  new_value       jsonb,
  changed_by      text not null,
  changed_by_name text
);
alter table vm_list_changes drop constraint if exists vm_list_changes_action_check;
alter table vm_list_changes add constraint vm_list_changes_action_check check (action in ('open', 'add', 'remove', 'restore', 'dates', 'done', 'close', 'reopen', 'quote',
  'accept', 'counter', 'decline', 'fill', 'return', 'ask_file',   -- these six: decide_vm_deal(), fill_vm_cm3(), return_vm_deal() and take_vm_counters() in supabase_vm_quote.sql
  'lock', 'late', 'drop', 'final_file',   -- and these: lock_vm_month(), price_vm_late(), drop_vm_late(), drop_vm_deal() and take_vm_final() in supabase_vm_final.sql,
  'edit', 'rerun', 'reason'));   -- edit_vm_deal() and explain_vm_deal() there
create index if not exists idx_vm_list_changes_month on vm_list_changes (month, id desc);
-- the lists opened before there was a history
insert into vm_list_changes (changed_at, month, action, new_value, changed_by, changed_by_name)
select l.opened_at, l.month, 'open', '{"status": "open"}', l.opened_by, l.opened_by_name from vm_lists l
where not exists (select 1 from vm_list_changes c where c.month = l.month and c.action = 'open');

-- The caller's name as the team knows it
create or replace function vm_my_name() returns text
language sql stable security definer set search_path = public as $$
  select max(display_name) from team_members where member_email(username) = lower(auth.jwt() ->> 'email')
$$;

-- May this SKU be on a VM list? Null = yes, else why not
create or replace function vm_sku_bad(p_sku text) returns text
language sql stable security definer set search_path = public as $$
  select case when s.sku is null then format('SKU %s không có trên dashboard.', coalesce(p_sku, '(trống)'))
    when s.channel ~* 'spt' then format('SKU %s thuộc kênh SPT, không tham gia VM deal.', p_sku)
    when coalesce(s.asin, '') !~ '\S' then format('SKU %s chưa có ASIN. Bổ sung ASIN ở trang Chỉnh SKU trước.', p_sku) end
  from (select p_sku k) x left join skus s on s.sku = x.k
$$;

-- Every function that changes a month asks this after it has locked the row of vm_lists: once the month is locked only those of supabase_vm_final.sql write.
-- Volatile: it must see what a lock that was just waited for has stored
create or replace function vm_not_locked(p_month date) returns void
language plpgsql set search_path = public as $$
begin
  if exists (select 1 from vm_lists where month = p_month and locked_at is not null) then
    raise exception using errcode = 'PT409', message = format('Kỳ %s đã khóa nên không đổi được nữa. Chỉ leader xử lý được VM deal của kỳ đã khóa.', to_char(p_month, 'MM/YYYY'));
  end if;
end $$;

-- p_month = the first day of the month. Months go by US Pacific, like the days a deal runs.
create or replace function open_vm_list(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.jwt() ->> 'email'); v_row vm_lists;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager mở được danh sách VM.'; end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month) <> 1 then
    raise exception using errcode = '22023', message = 'Tháng không hợp lệ.';
  end if;
  if p_month < date_trunc('month', now() at time zone 'America/Los_Angeles')::date then
    raise exception using errcode = '22023', message = format('Tháng %s đã qua, không mở được danh sách.', to_char(p_month, 'MM/YYYY'));
  end if;
  insert into vm_lists (month, opened_by, opened_by_name) values (p_month, v_email, vm_my_name())
  on conflict (month) do nothing returning * into v_row;
  if v_row.month is null then
    raise exception using errcode = 'PT409', message = format('Tháng %s đã có danh sách.', to_char(p_month, 'MM/YYYY'));
  end if;
  insert into vm_list_changes (month, action, new_value, changed_by, changed_by_name) values (p_month, 'open', '{"status": "open"}', v_email, v_row.opened_by_name);
  return jsonb_build_object('month', v_row.month, 'status', v_row.status, 'opened_at', v_row.opened_at, 'opened_by_name', v_row.opened_by_name);
end $$;

-- p_op: add, remove, restore (take a removed one back as it was), dates (p_start and p_end; both null = no dates),
--   event (the `event` of each item; null = none. With p_start and p_end the dates too, without them the dates stay). In the history: 'dates'
--   dates with an `event` in the items sets both, also to no dates
-- p_items: [{sku, rev, event}], rev = that of its vm_list_items row as the page showed it, 0 = it had none. All or nothing.
-- Once the list is closed only dates and event can change: of its lines, and once the VM has quoted of every ASIN of the month.
--   New dates of an ASIN with a quote: its item also has {deals: [{asin, version, numbers, warnings}], reason}, see vm_deal_moved() in supabase_vm_quote.sql.
create or replace function save_vm_items(p_month date, p_op text, p_items jsonb, p_start date default null, p_end date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead boolean := is_lead(); v_mine text := my_pic(); v_email text := lower(auth.jwt() ->> 'email'); v_name text := vm_my_name();
  v_today date := (now() at time zone 'America/Los_Angeles')::date; v_list vm_lists; v_skus text[]; v_sku text; v_bad text; v_old vm_list_items; v_new vm_list_items; v_was jsonb; v_is jsonb; v_n int := 0;
  v_run boolean := p_op in ('dates', 'event'); v_event boolean := false;
begin
  if not v_lead and v_mine is null then raise exception using errcode = '42501', message = 'Bạn không có quyền sửa danh sách VM.'; end if;
  if p_op is null or p_op not in ('add', 'remove', 'restore', 'dates', 'event') or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Yêu cầu không hợp lệ.';
  end if;
  v_skus := array(select r.sku from jsonb_to_recordset(p_items) r(sku text) order by 1);
  if cardinality(v_skus) = 0 or (select count(distinct x) from unnest(v_skus) x) <> cardinality(v_skus) then
    raise exception using errcode = '22023', message = 'Danh sách SKU trống hoặc bị lặp.';
  end if;
  -- one change of a list at a time
  select * into v_list from vm_lists where month = p_month for update;
  if not found then raise exception using errcode = '22023', message = 'Tháng này chưa mở danh sách VM.'; end if;
  if not v_lead then
    select x into v_bad from unnest(v_skus) x where not exists (select 1 from skus s where s.sku = x and s.pic = v_mine) limit 1;
    if found then raise exception using errcode = '42501', message = format('SKU %s không thuộc bạn.', v_bad); end if;
  end if;
  perform vm_not_locked(p_month);
  if v_list.status = 'closed' and not v_run then
    raise exception using errcode = 'PT409', message = format('Danh sách tháng %s đã chốt, không thêm hay bớt ASIN được nữa.', to_char(p_month, 'MM/YYYY'));
  end if;
  if v_run then
    if (p_start is null) <> (p_end is null) then raise exception using errcode = '22023', message = 'Chọn cả ngày bắt đầu và ngày kết thúc.'; end if;
    if p_start is not null then
      if not isfinite(p_start) or date_trunc('month', p_start)::date <> p_month then
        raise exception using errcode = '22023', message = format('Ngày bắt đầu phải nằm trong tháng %s.', to_char(p_month, 'MM/YYYY'));
      -- a deal that has started keeps its first day while its last one changes
      elsif p_start < v_today and exists (select 1 from unnest(v_skus) x left join vm_list_items i on i.month = p_month and i.sku = x where i.start_date is distinct from p_start) then
        raise exception using errcode = '22023', message = format('Ngày bắt đầu %s đã qua: hôm nay là %s theo giờ US Pacific.', to_char(p_start, 'DD/MM/YYYY'), to_char(v_today, 'DD/MM/YYYY'));
      elsif not isfinite(p_end) or p_end < p_start then
        raise exception using errcode = '22023', message = 'Ngày kết thúc phải từ ngày bắt đầu trở đi.';
      end if;
    end if;
  end if;
  v_event := p_op = 'event' or p_op = 'dates' and p_items -> 0 ? 'event';
  if v_event then
    -- locked: it cannot be deleted before this is stored
    perform 1 from deal_events where id in (select r.event from jsonb_to_recordset(p_items) r(event bigint)) order by id for key share;
    if exists (select 1 from jsonb_to_recordset(p_items) r(event bigint) where r.event is not null and not exists (select 1 from deal_events e where e.id = r.event)) then
      raise exception using errcode = '22023', message = 'Event này vừa bị xóa. Đóng bảng này rồi chọn lại.';
    end if;
  end if;
  select string_agg(r.sku, ', ' order by r.sku) into v_bad from jsonb_to_recordset(p_items) r(sku text, rev int)
    left join vm_list_items i on i.month = p_month and i.sku = r.sku where coalesce(i.rev, 0) is distinct from r.rev;
  if v_bad is not null then raise exception using errcode = 'PT409', message = format('Vừa có người đổi: %s. Xem lại rồi làm lại.', v_bad); end if;
  if v_list.status = 'closed' then
    select x into v_bad from unnest(v_skus) x where not exists (select 1 from vm_list_lines l where l.month = p_month and l.close_no = v_list.close_no and l.sku = x) limit 1;
    if found and v_list.round_no > 0 then
      select x into v_bad from unnest(v_skus) x where not exists (select 1 from vm_list_lines l where l.month = p_month and l.close_no = v_list.close_no and l.sku = x)
        and not exists (select 1 from vm_deal_asins d where d.month = p_month and d.sku = x) limit 1;
    end if;
    if found then raise exception using errcode = '22023', message = format('SKU %s không có trong danh sách đã chốt.', v_bad); end if;
  elsif p_op <> 'remove' then
    select vm_sku_bad(x) into v_bad from unnest(v_skus) x where vm_sku_bad(x) is not null limit 1;
    if found then raise exception using errcode = '22023', message = v_bad; end if;
  end if;

  foreach v_sku in array v_skus loop
    select * into v_old from vm_list_items where month = p_month and sku = v_sku;
    -- on a closed list only a removed SKU that the VM quoted all the same gets here: it runs, so it can have dates
    if v_run and v_old.removed and v_list.status <> 'closed' then raise exception using errcode = '22023', message = format('SKU %s đã bớt khỏi danh sách. Lấy lại trước khi chọn ngày hoặc event.', v_sku); end if;
    v_new := v_old;
    v_new.added := p_op = 'add' or coalesce(v_old.added, false);
    v_new.removed := p_op = 'remove';
    if p_op = 'dates' or p_start is not null and v_run then v_new.start_date := p_start; v_new.end_date := p_end; end if;
    if v_event then v_new.event_id := (select r.event from jsonb_to_recordset(p_items) r(sku text, event bigint) where r.sku = v_sku); end if;
    v_was := case when v_old.sku is not null then jsonb_build_object('added', v_old.added, 'removed', v_old.removed, 'start', v_old.start_date, 'end', v_old.end_date)
      || coalesce((select jsonb_build_object('event', name) from deal_events where id = v_old.event_id), '{}') end;
    v_is := jsonb_build_object('added', v_new.added, 'removed', v_new.removed, 'start', v_new.start_date, 'end', v_new.end_date)
      || coalesce((select jsonb_build_object('event', name) from deal_events where id = v_new.event_id), '{}');
    continue when v_is = coalesce(v_was, '{"added": false, "removed": false, "start": null, "end": null}');
    insert into vm_list_items (month, sku, added, removed, start_date, end_date, event_id, updated_by, updated_by_name)
    values (p_month, v_sku, v_new.added, v_new.removed, v_new.start_date, v_new.end_date, v_new.event_id, v_email, v_name)
    on conflict (month, sku) do update set added = excluded.added, removed = excluded.removed, start_date = excluded.start_date, end_date = excluded.end_date,
      event_id = case when v_event then excluded.event_id else vm_list_items.event_id end,   -- else a deletion of the event may be on its way
      rev = vm_list_items.rev + 1, updated_at = now(), updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name;
    if v_list.round_no > 0 and (v_new.start_date, v_new.end_date) is distinct from (v_old.start_date, v_old.end_date) then
      v_is := v_is || vm_deal_moved(p_month, v_sku, v_new.start_date, v_new.end_date, (select r.item from jsonb_array_elements(p_items) r(item) where r.item ->> 'sku' = v_sku));
    end if;
    insert into vm_list_changes (month, action, sku, old_value, new_value, changed_by, changed_by_name) values (p_month, case when v_run then 'dates' else p_op end, v_sku, v_was, v_is, v_email, v_name);
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then
    update vm_lists set rev = rev + 1 where month = p_month;
    if not v_run then
      update vm_list_done set changed = true where month = p_month and pic in (select coalesce(nullif(s.pic, ''), 'Unassigned') from skus s where s.sku = any (v_skus));
    end if;
  end if;
  return jsonb_build_object('saved', v_n);
end $$;

-- "Xong" of a PIC, or of the SKUs without one ('Unassigned'). p_skus = their list as the page shows it.
create or replace function mark_vm_done(p_month date, p_pic text, p_skus text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.jwt() ->> 'email'); v_name text := vm_my_name(); v_list vm_lists; v_old vm_list_done; v_skus text[];
begin
  if not is_lead() and my_pic() is distinct from p_pic then raise exception using errcode = '42501', message = 'Bạn chỉ báo xong được cho danh sách của mình.'; end if;
  if p_pic is null or p_skus is null or not exists (select 1 from skus where coalesce(nullif(pic, ''), 'Unassigned') = p_pic) then
    raise exception using errcode = '22023', message = 'Không có PIC này trên dashboard.';
  end if;
  select * into v_list from vm_lists where month = p_month for update;
  if not found then raise exception using errcode = '22023', message = 'Tháng này chưa mở danh sách VM.'; end if;
  if v_list.status = 'closed' then raise exception using errcode = 'PT409', message = format('Danh sách tháng %s đã chốt.', to_char(p_month, 'MM/YYYY')); end if;
  v_skus := array(select distinct x from unnest(p_skus) x order by 1);
  -- the page is behind: one of them has another PIC now, or somebody just removed or added one
  if exists (select 1 from unnest(v_skus) x where not exists (select 1 from skus s where s.sku = x and coalesce(nullif(s.pic, ''), 'Unassigned') = p_pic))
    or exists (select 1 from vm_list_items i join skus s on s.sku = i.sku where i.month = p_month and coalesce(nullif(s.pic, ''), 'Unassigned') = p_pic
      and case when i.removed then i.sku = any (v_skus) else i.added and i.sku <> all (v_skus) and vm_sku_bad(i.sku) is null end) then
    raise exception using errcode = 'PT409', message = 'Danh sách vừa có người đổi. Xem lại rồi báo xong lần nữa.';
  end if;
  select * into v_old from vm_list_done where month = p_month and pic = p_pic;
  insert into vm_list_done (month, pic, skus, done_by, done_by_name) values (p_month, p_pic, v_skus, v_email, v_name)
  on conflict (month, pic) do update set skus = excluded.skus, changed = false, done_at = now(), done_by = excluded.done_by, done_by_name = excluded.done_by_name;
  insert into vm_list_changes (month, action, pic, old_value, new_value, changed_by, changed_by_name)
  values (p_month, 'done', p_pic, case when v_old.pic is not null then jsonb_build_object('skus', v_old.skus, 'changed', v_old.changed) end, jsonb_build_object('skus', v_skus, 'changed', false), v_email, v_name);
  return jsonb_build_object('done', cardinality(v_skus));
end $$;

-- p_rev = vm_lists.rev as the page showed it. p_lines: [{sku, asin, name, pic, why, y4a, amz, inc, ams, moc, after}], the whole list with its numbers.
-- ASIN, name and PIC must be those of skus, or the leader confirmed something else than what is stored. Dates and event come from vm_list_items.
create or replace function close_vm_list(p_month date, p_rev int, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.jwt() ->> 'email'); v_name text := vm_my_name(); v_list vm_lists; v_skus text[]; v_bad text; v_no int; v_n int;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager chốt được danh sách VM.'; end if;
  select * into v_list from vm_lists where month = p_month for update;
  if not found then raise exception using errcode = '22023', message = 'Tháng này chưa mở danh sách VM.'; end if;
  if v_list.status = 'closed' then raise exception using errcode = 'PT409', message = format('Danh sách tháng %s đã chốt rồi.', to_char(p_month, 'MM/YYYY')); end if;
  if v_list.rev is distinct from p_rev then raise exception using errcode = 'PT409', message = 'Danh sách vừa có người đổi. Xem lại rồi chốt lần nữa.'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or p_lines = '[]' then raise exception using errcode = '22023', message = 'Danh sách trống, chưa chốt được.'; end if;
  v_skus := array(select r.sku from jsonb_to_recordset(p_lines) r(sku text));
  if (select count(distinct x) from unnest(v_skus) x) <> cardinality(v_skus) then raise exception using errcode = '22023', message = 'Danh sách có SKU trống hoặc bị lặp.'; end if;
  perform 1 from skus where sku = any (v_skus) order by sku for share;
  select vm_sku_bad(x) into v_bad from unnest(v_skus) x where vm_sku_bad(x) is not null limit 1;
  if found then raise exception using errcode = '22023', message = v_bad; end if;
  select r.sku into v_bad from jsonb_to_recordset(p_lines) r(sku text, why text, y4a float8, amz float8, inc float8, ams float8, moc float8, "after" float8)
    where (r.why in ('over', 'coming', 'nosales', 'under', 'few', 'empty') and r.y4a between 0 and 1e12 and r.amz between 0 and 1e12 and r.inc between 0 and 1e12 and r.ams between 0 and 1e12
      and (r.moc is null) = (r.ams = 0) and (r."after" is null) = (r.ams = 0) and coalesce(r.moc, 0) between 0 and 1e12 and coalesce(r."after", 0) between 0 and 1e12) is not true limit 1;
  if found then raise exception using errcode = '22023', message = format('Số liệu của SKU %s không hợp lệ.', v_bad); end if;
  select string_agg(s.sku, ', ' order by s.sku) into v_bad from jsonb_to_recordset(p_lines) r(sku text, asin text, name text, pic text) join skus s on s.sku = r.sku
    where (r.asin, r.name, r.pic) is distinct from (regexp_replace(s.asin, '^\s+|\s+$', '', 'g'), coalesce(s.product_name, ''), coalesce(nullif(s.pic, ''), 'Unassigned'));
  if v_bad is not null then raise exception using errcode = 'PT409', message = format('ASIN, tên hoặc PIC vừa đổi: %s. Xem lại rồi chốt lần nữa.', v_bad); end if;
  -- every decision is in it: nothing removed, all that was added or has dates or an event
  select string_agg(i.sku, ', ' order by i.sku) into v_bad from vm_list_items i
    where i.month = p_month and case when i.removed then i.sku = any (v_skus) else (i.added or i.start_date is not null or i.event_id is not null) and i.sku <> all (v_skus) and vm_sku_bad(i.sku) is null end;
  if v_bad is not null then raise exception using errcode = 'PT409', message = format('Danh sách không khớp với phần đã thêm, đã bớt: %s. Xem lại rồi chốt lần nữa.', v_bad); end if;

  v_no := v_list.close_no + 1;
  insert into vm_list_lines (month, close_no, sku, asin, product_name, pic, main_pl, sub_pl, lifecycle, channel, added, why, start_date, end_date, event_id, event_name, y4a, amz, inc, ams, moc, moc_after)
  select p_month, v_no, s.sku, r.asin, r.name, r.pic, s.main_pl, s.sub_pl, s.lifecycle, s.channel, coalesce(i.added, false), r.why, i.start_date, i.end_date, e.id, e.name, r.y4a, r.amz, r.inc, r.ams, r.moc, r."after"
  from jsonb_to_recordset(p_lines) r(sku text, asin text, name text, pic text, why text, y4a float8, amz float8, inc float8, ams float8, moc float8, "after" float8)
  join skus s on s.sku = r.sku left join vm_list_items i on i.month = p_month and i.sku = r.sku left join deal_events e on e.id = i.event_id;
  get diagnostics v_n = row_count;
  update vm_lists set status = 'closed', close_no = v_no, rev = rev + 1, closed_at = now(), closed_by = v_email, closed_by_name = v_name where month = p_month;
  insert into vm_list_changes (month, action, old_value, new_value, changed_by, changed_by_name)
  values (p_month, 'close', '{"status": "open"}', jsonb_build_object('status', 'closed', 'close_no', v_no, 'count', v_n), v_email, v_name);
  return jsonb_build_object('close_no', v_no, 'count', v_n);
end $$;

-- Back to open. What was added, removed, dated and reported done is still there; the lines of the closing stay in vm_list_lines.
-- Not once the VM has quoted: the quotes belong to the closed list.
create or replace function reopen_vm_list(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_list vm_lists;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager mở lại được danh sách VM.'; end if;
  select * into v_list from vm_lists where month = p_month for update;
  if not found then raise exception using errcode = '22023', message = 'Tháng này chưa mở danh sách VM.'; end if;
  if v_list.status <> 'closed' then raise exception using errcode = 'PT409', message = format('Danh sách tháng %s đang mở.', to_char(p_month, 'MM/YYYY')); end if;
  perform vm_not_locked(p_month);
  if v_list.round_no > 0 then raise exception using errcode = 'PT409', message = format('Tháng %s đã có báo giá của VM, không mở lại danh sách được nữa.', to_char(p_month, 'MM/YYYY')); end if;
  update vm_lists set status = 'open', rev = rev + 1, closed_at = null, closed_by = null, closed_by_name = null where month = p_month;
  insert into vm_list_changes (month, action, old_value, new_value, changed_by, changed_by_name)
  values (p_month, 'reopen', jsonb_build_object('status', 'closed', 'close_no', v_list.close_no, 'closed_at', v_list.closed_at, 'closed_by_name', v_list.closed_by_name), '{"status": "open"}', lower(auth.jwt() ->> 'email'), vm_my_name());
  return jsonb_build_object('month', p_month, 'status', 'open');
end $$;

-- Access: signed-in people read everything but the emails; only the functions above write
do $$
declare t text; c text; f text; cols jsonb := '{
  "vm_lists": "month, status, opened_at, opened_by_name, rev, close_no, closed_at, closed_by_name, round_no, locked_at, locked_by_name",
  "vm_list_items": "month, sku, added, removed, start_date, end_date, event_id, rev, updated_at, updated_by_name",
  "vm_list_done": "month, pic, skus, changed, done_at, done_by_name",
  "vm_list_lines": "month, close_no, sku, asin, product_name, pic, main_pl, sub_pl, lifecycle, channel, added, why, start_date, end_date, event_id, event_name, y4a, amz, inc, ams, moc, moc_after",
  "vm_list_changes": "id, changed_at, month, action, sku, pic, old_value, new_value, changed_by_name"}';
begin
  for t, c in select * from jsonb_each_text(cols) loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', 'member read ' || t, t);
    execute format('create policy %I on %I for select to authenticated using ((select public.is_member()))', 'member read ' || t, t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select (%s) on %I to authenticated', c, t);
    execute format('grant all on %I to service_role', t);
    if exists (select 1 from pg_roles where rolname = 'ai_reader') then
      execute format('grant select (%s) on %I to ai_reader', c, t);
      execute format('drop policy if exists %I on %I', 'ai_reader read ' || t, t);
      execute format('create policy %I on %I for select to ai_reader using (true)', 'ai_reader read ' || t, t);
    end if;
  end loop;
  foreach f in array array['open_vm_list(date)', 'save_vm_items(date, text, jsonb, date, date)', 'mark_vm_done(date, text, text[])', 'close_vm_list(date, int, jsonb)', 'reopen_vm_list(date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  revoke all on function vm_my_name() from public, anon, authenticated;
  revoke all on function vm_sku_bad(text) from public, anon, authenticated;
  revoke all on function vm_not_locked(date) from public, anon, authenticated;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, false expected (the browser reads the lists and cannot write them)
select has_column_privilege('authenticated', 'vm_lists', 'month', 'select') can_read, has_table_privilege('authenticated', 'vm_lists', 'insert') can_insert,
       has_table_privilege('authenticated', 'vm_list_items', 'update') can_update;
