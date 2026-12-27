-- ============================================================================
-- VM deal page (vm-deal.html): what the VM quotes for a closed monthly list, round by round, and what the PIC decides on each ASIN.
-- Safe to re-run: it keeps the rounds and the decisions.
--   vm_quote_rounds  one row per file the leader confirmed: 1, 2, 3, … of its month
--   vm_quote_lines   the ASINs of that file, as confirmed; never changed afterwards
--   vm_deal_asins    one row per ASIN of a month that has a quote: its status, the latest price, funding and Manual PO, the PIC's decision with its numbers
--   save_vm_quote()  leader / manager: one file = one round, all of it or nothing
--   decide_vm_deal() leader / manager; a PIC for their own SKUs: accept, counter (another price or funding) or decline one ASIN
--   answer_vm_deal() the same with the dates and the event of the ASIN in one save: what the page calls
--   return_vm_deal() leader / manager: an accepted ASIN goes back to its PIC, with the reason
--   take_vm_counters()  leader / manager: the prices the PICs ask for, for the file to the VM; who took them, when and which numbers is in the history
--   fill_vm_cm3()    same people: the CM3 of accepted ASINs whose SKU had no cost when they were accepted
--   vm_deal_moved()  used by save_vm_items() (supabase_vm_list.sql) when the dates of an ASIN with a quote change
--   deal_vs_vm       trigger on deal_plan: no Vendor Central deal on the days of an accepted VM deal of the same SKU, or of one that runs after the month was locked
-- Once the leader has locked the month (supabase_vm_final.sql, which runs after this file) every function here refuses.
-- The numbers (CM3, units, funding) and the warnings are those of the page (deal-calc.js, vm-decide.js), stored as they were when the PIC decided.
-- The database checks who, the status, the dates, the overlap, the reason and that no number is missing without saying why.
-- Decisions and date changes are in the history of the month (vm_list_changes).
-- Not stored: who holds an ASIN. It follows from the status and the PIC the SKU has now (HOLDER in vm-quote.js).
-- The page leaves out the ASINs that are not on the dashboard and names the wrong cells (vm-quote.js); the database checks again.
-- Run AFTER supabase_deal_plan.sql and supabase_vm_list.sql. The browser reads the tables and cannot write them, whatever the role. Emails are not readable.
-- Errors: 42501 not allowed, 22023 bad request, PT409 (HTTP 409) somebody changed it meanwhile: look at the file again.
-- Tests: tests/vm-quote.test.sql, tests/vm-decide.test.sql, tests/vm-return.test.sql (test database only).
-- ============================================================================
create table if not exists vm_quote_rounds (
  month          date not null references vm_lists (month),
  round_no       int not null check (round_no > 0),
  file_name      text not null,
  loaded_at      timestamptz not null default now(),
  loaded_by      text not null,      -- email; not readable from the browser
  loaded_by_name text,
  primary key (month, round_no)
);

-- null = the cell was blank
create table if not exists vm_quote_lines (
  month        date not null,
  round_no     int not null,
  asin         text not null,
  price        numeric,
  funding      numeric,     -- $ per unit
  vrp_missing  boolean,     -- true "VRP Missing", false "VRP Exists"
  lowest_price numeric,
  note         text,
  manual_po    boolean,
  manual_qty   int,
  vrp          numeric,
  list_price   numeric,
  was_price    numeric,
  primary key (month, round_no, asin),
  foreign key (month, round_no) references vm_quote_rounds (month, round_no),
  check ((price is null) = (funding is null))
);

create table if not exists vm_deal_asins (
  month           date not null references vm_lists (month),
  asin            text not null,
  sku             text not null,                    -- PIC, product line, cost and dates are those of this SKU
  extra           boolean not null default false,   -- "VM tự thêm": not on the closed list
  status          text not null default 'waiting' check (status in ('waiting', 'pending', 'counter', 'accepted', 'declined', 'returned')),
  -- the latest round with a price; the other cells: the latest that was filled in, the note that of the latest file with this ASIN
  price           numeric,
  funding         numeric,
  price_round     int,
  vrp_missing     boolean,
  lowest_price    numeric,
  note            text,
  manual_po       boolean,
  manual_qty      int,
  vrp             numeric,
  list_price      numeric,
  was_price       numeric,
  -- of the PIC's decision
  cm3             double precision,                 -- at the deal price; null = none, or the SKU has no cost
  cm3_reason      text,                             -- why the deal runs although CM3 is negative
  cm3_reason_auto boolean not null default false,   -- the dashboard wrote it: "Manual PO"
  needs_reason    boolean not null default false,   -- "CM3 âm, cần lý do"
  updated_at      timestamptz not null default now(),
  primary key (month, asin),
  check ((status = 'waiting') = (price is null) and (price is null) = (funding is null))
);
-- goes up with every new round, decision and change of dates of the ASIN: a save sends the one the page showed
alter table vm_deal_asins add column if not exists version         int not null default 1;
-- the last decision, as it was then; a new round leaves it until the PIC decides again. cm3 and cm3_reason above belong to it
alter table vm_deal_asins add column if not exists decided_round   int;
alter table vm_deal_asins add column if not exists ask_price       numeric;    -- counter only: what the PIC asks for
alter table vm_deal_asins add column if not exists ask_funding     numeric;
alter table vm_deal_asins add column if not exists pic_note        text;       -- of the decision, or why it was declined; why a loss was accepted is cm3_reason
alter table vm_deal_asins add column if not exists start_date      date;       -- of an accepted ASIN always those of vm_list_items
alter table vm_deal_asins add column if not exists end_date        date;
alter table vm_deal_asins add column if not exists numbers         jsonb;      -- deal_number_keys() in supabase_deal_plan.sql
alter table vm_deal_asins add column if not exists units           int;        -- null = no dates or no selling price
alter table vm_deal_asins add column if not exists total_funding   numeric;    -- units x funding, that of the counter for a counter
alter table vm_deal_asins add column if not exists warnings        text[] not null default '{}';
alter table vm_deal_asins add column if not exists decided_at      timestamptz;
alter table vm_deal_asins add column if not exists decided_by      text;       -- email; not readable from the browser
alter table vm_deal_asins add column if not exists decided_by_name text;
-- why the leader sent it back; holds while the status is 'returned', the earlier ones are in the history. The decision above stays as it was
alter table vm_deal_asins add column if not exists return_reason    text;
alter table vm_deal_asins add column if not exists returned_at      timestamptz;
alter table vm_deal_asins add column if not exists returned_by      text;      -- email; not readable from the browser
alter table vm_deal_asins add column if not exists returned_by_name text;
-- of the locked month (supabase_vm_final.sql), null before. status stays what it was when the month was locked; price, funding, dates, numbers, units, total_funding,
-- cm3_reason and warnings above are from then on those the deal runs with
alter table vm_deal_asins add column if not exists final         text;         -- run "Sẽ chạy", skip "Không chạy", wait "Manual PO, chờ giá VM"
alter table vm_deal_asins drop constraint if exists vm_deal_asins_final_check;
alter table vm_deal_asins add constraint vm_deal_asins_final_check check (final in ('run', 'skip', 'wait') and (final = 'run' and price is not null and start_date is not null and numbers is not null or final <> 'run'));
alter table vm_deal_asins add column if not exists final_reason  text;         -- skip only: why it does not run
alter table vm_deal_asins add column if not exists final_at      timestamptz;  -- when and by whom the result was set: the lock, or what the leader did after it
alter table vm_deal_asins add column if not exists final_by      text;         -- email; not readable from the browser
alter table vm_deal_asins add column if not exists final_by_name text;
alter table vm_deal_asins add column if not exists final_pic     text;         -- of the SKU at that moment, 'Unassigned' = none
alter table vm_deal_asins add column if not exists final_pl      text;
alter table vm_deal_asins add column if not exists event_id      bigint;       -- no reference: the event may be deleted later
alter table vm_deal_asins add column if not exists event_name    text;
alter table vm_deal_asins add column if not exists gmv           numeric;      -- run only: units x price
create index if not exists idx_vm_deal_asins_sku on vm_deal_asins (sku);
create index if not exists idx_vm_deal_asins_asin on vm_deal_asins (asin);

-- An ASIN as it is compared: without the spaces around it, in capitals
create or replace function vm_asin(p_asin text) returns text
language sql immutable set search_path = public as $$ select upper(regexp_replace(p_asin, '^\s+|\s+$', '', 'g')) $$;

-- The SKU an ASIN runs as: not SPT, the one with more stock now (Y4A + AMZ, as INV.stock in inventory.js). Null = none on the dashboard
create or replace function vm_quote_sku(p_asin text) returns text
language sql stable security definer set search_path = public as $$
  select s.sku from skus s left join inventory_sellable i on i.country = 'USA' and i.sku = s.sku
    left join lateral (select sum(sellable_on_hand_units) units from amz_inventory_asin where country = 'USA' and sku = s.sku) a on true
  where vm_asin(s.asin) = p_asin and coalesce(s.channel, '') !~* 'spt'
  order by greatest(coalesce(i.inv_y4a, 0), 0) + greatest(coalesce(a.units, i.inv_amz, 0), 0) desc, s.sku limit 1
$$;

-- p_close_no, p_round = close_no and round_no of vm_lists as the page showed them in the preview.
-- p_lines: [{asin, price, funding, vrp_missing, lowest_price, note, manual_po, manual_qty, vrp, list_price, was_price}], blank cells null
create or replace function save_vm_quote(p_month date, p_close_no int, p_round int, p_file text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.jwt() ->> 'email'); v_name text := vm_my_name(); v_list vm_lists; v_bad text; v_no int; v_n int;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager đưa được báo giá VM lên.'; end if;
  -- one change of a month at a time
  select * into v_list from vm_lists where month = p_month for update;
  if not found then raise exception using errcode = '22023', message = 'Tháng này chưa mở danh sách VM.'; end if;
  perform vm_not_locked(p_month);
  if v_list.status <> 'closed' then raise exception using errcode = 'PT409', message = format('Danh sách tháng %s chưa chốt nên chưa nhận báo giá.', to_char(p_month, 'MM/YYYY')); end if;
  if (v_list.close_no, v_list.round_no) is distinct from (p_close_no, p_round) then
    raise exception using errcode = 'PT409', message = 'Tháng này vừa có vòng báo giá mới hoặc danh sách vừa đổi. Chọn lại file để xem lại trước khi xác nhận.';
  end if;
  if coalesce(p_file, '') !~ '\S' or length(p_file) > 255 then raise exception using errcode = '22023', message = 'Thiếu tên file.'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or p_lines = '[]' then raise exception using errcode = '22023', message = 'File không có ASIN nào của team.'; end if;
  select coalesce(r.asin, '(trống)') into v_bad from jsonb_populate_recordset(null::vm_quote_lines, p_lines) r group by r.asin having count(*) > 1 or r.asin is null limit 1;
  if found then raise exception using errcode = '22023', message = format('ASIN %s trống hoặc bị lặp.', v_bad); end if;
  select r.asin into v_bad from jsonb_populate_recordset(null::vm_quote_lines, p_lines) r
    where ((r.price is null) = (r.funding is null) and coalesce(r.price, 1) between 0.01 and 1e8 and coalesce(r.funding, 0) between 0 and 1e8
      and coalesce(r.lowest_price, 1) between 0.01 and 1e8 and coalesce(r.vrp, 1) between 0.01 and 1e8 and coalesce(r.list_price, 1) between 0.01 and 1e8 and coalesce(r.was_price, 1) between 0.01 and 1e8
      and (r.price is null or (r.price, r.funding) = (round(r.price, 2), round(r.funding, 2))) and coalesce(r.manual_qty, 0) >= 0
      and length(coalesce(r.note, '')) <= 2000) is not true limit 1;
  if found then raise exception using errcode = '22023', message = format('Số liệu của ASIN %s không hợp lệ.', v_bad); end if;
  perform 1 from skus where vm_asin(asin) in (select r.asin from jsonb_populate_recordset(null::vm_quote_lines, p_lines) r) order by sku for share;   -- not deleted meanwhile
  select r.asin into v_bad from jsonb_populate_recordset(null::vm_quote_lines, p_lines) r where vm_quote_sku(r.asin) is null limit 1;
  if found then raise exception using errcode = 'PT409', message = format('ASIN %s không có trên dashboard hoặc chỉ thuộc SKU kênh SPT. Chọn lại file để xem lại.', v_bad); end if;

  v_no := v_list.round_no + 1;
  insert into vm_quote_rounds (month, round_no, file_name, loaded_by, loaded_by_name) values (p_month, v_no, p_file, v_email, v_name);
  insert into vm_quote_lines (month, round_no, asin, price, funding, vrp_missing, lowest_price, note, manual_po, manual_qty, vrp, list_price, was_price)
  select p_month, v_no, r.asin, r.price, r.funding, r.vrp_missing, r.lowest_price, nullif(r.note, ''), r.manual_po, r.manual_qty, r.vrp, r.list_price, r.was_price
  from jsonb_populate_recordset(null::vm_quote_lines, p_lines) r;
  get diagnostics v_n = row_count;

  -- the first round: every ASIN of the closed list. The SKU is chosen now and stays; when no SKU has the ASIN any more, the one that was closed
  if v_no = 1 then
    insert into vm_deal_asins (month, asin, sku)
    select p_month, a, coalesce(vm_quote_sku(a), sku) from (select distinct on (vm_asin(asin)) vm_asin(asin) a, sku from vm_list_lines
      where month = p_month and close_no = v_list.close_no order by vm_asin(asin), y4a + amz desc, sku) l;
  end if;
  insert into vm_deal_asins (month, asin, sku, extra) select p_month, r.asin, vm_quote_sku(r.asin), true from vm_quote_lines r where r.month = p_month and r.round_no = v_no
  on conflict (month, asin) do nothing;

  -- right of "=" is always the value before this round
  update vm_deal_asins d set
    status = case
      when d.status = 'returned' then 'returned'
      when r.price is not null and (d.status = 'counter' or (r.price, r.funding) is distinct from (d.price, d.funding)) then 'pending'
      when d.status = 'declined' and r.manual_po then 'pending'
      when d.status = 'accepted' and not r.manual_po and d.cm3_reason_auto and d.cm3 < 0 then 'pending'
      else d.status end,
    needs_reason = case
      when d.status = 'accepted' and not r.manual_po and d.cm3_reason_auto and d.cm3 < 0 then true
      when r.price is not null and (r.price, r.funding) is distinct from (d.price, d.funding) then false   -- another price: the PIC decides from the start
      when r.manual_po then false
      else d.needs_reason end,
    cm3_reason = case when not r.manual_po and d.cm3_reason_auto then null else d.cm3_reason end,
    cm3_reason_auto = d.cm3_reason_auto and r.manual_po is distinct from false,
    price = coalesce(r.price, d.price), funding = coalesce(r.funding, d.funding), price_round = case when r.price is null then d.price_round else v_no end,
    vrp_missing = coalesce(r.vrp_missing, d.vrp_missing), lowest_price = coalesce(r.lowest_price, d.lowest_price), note = r.note,
    manual_po = coalesce(r.manual_po, d.manual_po), manual_qty = coalesce(r.manual_qty, d.manual_qty),
    vrp = coalesce(r.vrp, d.vrp), list_price = coalesce(r.list_price, d.list_price), was_price = coalesce(r.was_price, d.was_price), version = d.version + 1, updated_at = now()
  from vm_quote_lines r where r.month = p_month and r.round_no = v_no and d.month = p_month and d.asin = r.asin;

  update vm_lists set round_no = v_no where month = p_month;
  insert into vm_list_changes (month, action, new_value, changed_by, changed_by_name)
  values (p_month, 'quote', jsonb_build_object('round', v_no, 'count', v_n, 'file', p_file), v_email, v_name);
  return jsonb_build_object('round', v_no, 'count', v_n);
end $$;

-- ---------------- the PIC's decision ----------------
-- The parts are not security definer: they work inside the functions that are, and a direct call has no right to the tables.
-- One save of the deals of a SKU at a time, Vendor Central and VM: the overlap is checked on what the other one stored
create or replace function vm_deal_lock(p_sku text) returns void language sql set search_path = public as $$ select pg_advisory_xact_lock(hashtextextended('deal ' || p_sku, 0)) $$;

-- Vendor Central deals of the SKU that share a day with p_start to p_end; null = none
create or replace function vm_deal_clash(p_sku text, p_start date, p_end date) returns text
language sql stable set search_path = public as $$
  select string_agg(format('%s %s–%s', type, to_char(start_date, 'DD/MM/YYYY'), to_char(end_date, 'DD/MM/YYYY')), ', ' order by start_date)
  from deal_plan where sku = p_sku and removed_at is null and status not in ('Cancelled', 'Rejected') and start_date <= p_end and end_date >= p_start
$$;

-- puts the numbers and warnings of the page into d, for the price, funding and dates d has. Raises when they do not fit
create or replace function vm_deal_count(d vm_deal_asins, p_numbers jsonb, p_warnings jsonb) returns vm_deal_asins
language plpgsql set search_path = public as $$
declare v_bad text := deal_bad_numbers(p_numbers); v jsonb;
begin
  if v_bad is not null then raise exception using errcode = '22023', message = v_bad || '.'; end if;
  if jsonb_typeof(p_warnings) is distinct from 'array' or jsonb_array_length(p_warnings) > 20 or length(p_warnings::text) > 4000 then raise exception using errcode = '22023', message = 'Cảnh báo: không hợp lệ.'; end if;
  select jsonb_object_agg(k, p_numbers -> k) into v from unnest(deal_number_keys()) k;
  -- without dates there are no units, and that is not a missing price
  if d.start_date is null and v -> 'units' <> 'null' then raise exception using errcode = '22023', message = 'Unit: chưa chọn ngày chạy thì chưa có unit.'; end if;
  perform deal_check_numbers(jsonb_populate_record(null::deal_plan, v || case when d.start_date is null and v -> 'price_now' <> 'null' then '{"units": 0}' else '{}' end::jsonb));
  d.numbers := v; d.cm3 := (v ->> 'cm3_deal')::float8; d.units := (v ->> 'units')::int; d.total_funding := d.units * case when d.status = 'counter' and d.final is null then d.ask_funding else d.funding end;   -- locked: whatever was asked for, it runs at the price of the VM
  d.warnings := array(select jsonb_array_elements_text(p_warnings));
  return d;
end $$;

-- the reason of an accepted ASIN: p_reason, else the one it has. Raises when CM3 is negative and there is none; a Manual PO is one
create or replace function vm_deal_why(d vm_deal_asins, p_reason text) returns vm_deal_asins
language plpgsql set search_path = public as $$
declare v text := nullif(btrim(p_reason, E' \t\r\n'), '');
begin
  if length(v) > 2000 then raise exception using errcode = '22023', message = 'Lý do: quá dài, tối đa 2000 ký tự.'; end if;
  if v is not null then d.cm3_reason := v; d.cm3_reason_auto := false; end if;
  if d.cm3 >= 0 then d.cm3_reason := null; d.cm3_reason_auto := false;
  elsif d.cm3 < 0 and d.cm3_reason is null then
    if d.manual_po is not true then raise exception using errcode = '22023', message = format('Lý do: CM3 của ASIN %s đang âm, cần ghi lý do mới lưu được.', d.asin); end if;
    d.cm3_reason := 'Manual PO'; d.cm3_reason_auto := true;
  end if;
  return d;
end $$;

-- what the history keeps of a decision
create or replace function vm_deal_value(d vm_deal_asins) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object('asin', d.asin, 'status', d.status, 'round', d.price_round, 'price', d.price, 'funding', d.funding, 'ask_price', d.ask_price, 'ask_funding', d.ask_funding, 'note', d.pic_note,
    'start', d.start_date, 'end', d.end_date, 'cm3', d.cm3, 'units', d.units, 'total_funding', d.total_funding, 'reason', d.cm3_reason, 'warnings', case when d.warnings <> '{}' then to_jsonb(d.warnings) end))
    || jsonb_build_object('numbers', d.numbers)
$$;

create or replace function vm_deal_store(d vm_deal_asins) returns void
language sql set search_path = public as $$
  update vm_deal_asins set status = d.status, cm3 = d.cm3, cm3_reason = d.cm3_reason, cm3_reason_auto = d.cm3_reason_auto, needs_reason = d.needs_reason, decided_round = d.decided_round, ask_price = d.ask_price, ask_funding = d.ask_funding,
    pic_note = d.pic_note, start_date = d.start_date, end_date = d.end_date, numbers = d.numbers, units = d.units, total_funding = d.total_funding, warnings = d.warnings, decided_at = d.decided_at, decided_by = d.decided_by, decided_by_name = d.decided_by_name,
    version = version + 1, updated_at = now()
  where month = d.month and asin = d.asin
$$;

-- p_action: accept, counter, decline. p_version = version of the ASIN as the page showed it: another round, decision or date since then is refused.
-- p_numbers: deal_number_keys(), at the price of the VM, or at the one asked for; p_warnings: ["…"].
-- p_note: why a negative CM3 is accepted, the note of a counter, or why it is declined.
-- p_price, p_funding: counter only; null = that of the VM
create or replace function decide_vm_deal(p_month date, p_asin text, p_version int, p_action text, p_numbers jsonb, p_warnings jsonb default '[]', p_note text default null, p_price numeric default null, p_funding numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead boolean := is_lead(); v_mine text := my_pic(); v_old vm_deal_asins; d vm_deal_asins; v_item vm_list_items; v_clash text; v_note text := nullif(btrim(p_note, E' \t\r\n'), '');
begin
  if not v_lead and v_mine is null then raise exception using errcode = '42501', message = 'Bạn không có quyền quyết định VM deal.'; end if;
  if p_action is null or p_action not in ('accept', 'counter', 'decline') then raise exception using errcode = '22023', message = 'Yêu cầu không hợp lệ.'; end if;
  if length(v_note) > 2000 then raise exception using errcode = '22023', message = 'Ghi chú hoặc lý do: quá dài, tối đa 2000 ký tự.'; end if;
  perform 1 from vm_lists where month = p_month for update;   -- one change of a month at a time
  perform vm_not_locked(p_month);
  select * into v_old from vm_deal_asins where month = p_month and asin = p_asin for update;
  if not found then raise exception using errcode = '22023', message = format('ASIN %s không có trong báo giá VM của tháng này.', coalesce(p_asin, '(trống)')); end if;
  if not v_lead and not exists (select 1 from skus where sku = v_old.sku and pic = v_mine) then raise exception using errcode = '42501', message = format('SKU %s không thuộc bạn.', v_old.sku); end if;
  if v_old.status = 'waiting' then raise exception using errcode = '22023', message = format('ASIN %s chưa có giá VM nên chưa quyết định được. Chỉ chọn được ngày chạy và event.', p_asin); end if;
  if v_old.version is distinct from p_version then raise exception using errcode = 'PT409', message = format('ASIN %s vừa có giá mới, ngày mới hoặc quyết định mới. Mở lại ASIN để xem rồi quyết định.', p_asin); end if;

  select * into v_item from vm_list_items where month = p_month and sku = v_old.sku;
  d := v_old;
  d.start_date := v_item.start_date; d.end_date := v_item.end_date; d.needs_reason := false; d.cm3_reason := null; d.cm3_reason_auto := false; d.ask_price := null; d.ask_funding := null; d.pic_note := null;
  if p_action = 'accept' then
    d.status := 'accepted';
    if d.start_date is null then raise exception using errcode = '22023', message = 'Ngày chạy: chưa chọn ngày bắt đầu và ngày kết thúc. Chọn ngày rồi mới đồng ý được.'; end if;
    -- one that was accepted on these days already and only lacks its reason, or was sent back, can be accepted again once it runs
    if d.start_date < deal_today() and not ((v_old.needs_reason or v_old.status = 'returned') and v_old.start_date is not distinct from d.start_date) then raise exception using errcode = '22023', message = format('Ngày chạy: ngày bắt đầu %s đã qua, hôm nay là %s theo giờ US Pacific. Chọn lại ngày rồi mới đồng ý được.', to_char(d.start_date, 'DD/MM/YYYY'), to_char(deal_today(), 'DD/MM/YYYY')); end if;
    perform vm_deal_lock(d.sku);
    v_clash := vm_deal_clash(d.sku, d.start_date, d.end_date);
    if v_clash is not null then raise exception using errcode = '22023', message = format('Trùng ngày với deal VC: %s. Dời hoặc bỏ deal đó ở trang Kế hoạch deal, hoặc đổi ngày của VM deal.', v_clash); end if;
  elsif p_action = 'counter' then
    d.status := 'counter'; d.pic_note := v_note;
    d.ask_price := trim_scale(coalesce(p_price, d.price)); d.ask_funding := trim_scale(coalesce(p_funding, d.funding));
    if (d.ask_price between 0.01 and 999999.99 and d.ask_price = round(d.ask_price, 2)) is not true then raise exception using errcode = '22023', message = 'Giá đề nghị: phải là số lớn hơn 0, tối đa 2 số lẻ.'; end if;
    if (d.ask_funding between 0 and greatest(d.ask_price, d.funding) and d.ask_funding = round(d.ask_funding, 2)) is not true then raise exception using errcode = '22023', message = 'Funding đề nghị: phải là số $ mỗi unit, từ 0 trở lên, không cao hơn giá, tối đa 2 số lẻ.'; end if;
    if (d.ask_price, d.ask_funding) = (d.price, d.funding) then raise exception using errcode = '22023', message = 'Giá và funding đề nghị đang bằng số của VM. Đổi ít nhất một số, hoặc bấm Đồng ý.'; end if;
  else
    d.status := 'declined'; d.pic_note := v_note;
    if d.manual_po then raise exception using errcode = '22023', message = format('ASIN %s có Manual PO nên phải chạy, không từ chối được. Vẫn trả giá được.', p_asin); end if;
  end if;
  d := vm_deal_count(d, p_numbers, p_warnings);
  if p_action = 'accept' then
    d := vm_deal_why(d, v_note);
    if d.cm3_reason is null then d.pic_note := v_note; end if;   -- no loss to explain: what was written is a note
  end if;
  d.decided_round := d.price_round; d.decided_at := now(); d.decided_by := lower(auth.jwt() ->> 'email'); d.decided_by_name := vm_my_name();
  perform vm_deal_store(d);
  insert into vm_list_changes (month, action, sku, old_value, new_value, changed_by, changed_by_name) values (p_month, p_action, d.sku, vm_deal_value(v_old), vm_deal_value(d), d.decided_by, d.decided_by_name);
  return jsonb_build_object('status', d.status, 'version', d.version + 1);
end $$;

-- One press on the page: the dates and the event of an ASIN together with the answer to the VM, all or nothing. The checks are those of the two functions it calls.
-- p_item: the item of the SKU for save_vm_items(), its versions as the page showed them, without numbers for this ASIN; null = dates and event stay.
-- p_dates: true = the dates too (p_start and p_end, both null = none), false = only the event.
-- The dates go first. Meanwhile this ASIN has no decision: the one it had gets no numbers on the new dates, the answer brings its own
create or replace function answer_vm_deal(p_month date, p_asin text, p_version int, p_action text, p_numbers jsonb, p_warnings jsonb default '[]', p_note text default null, p_price numeric default null, p_funding numeric default null,
  p_item jsonb default null, p_dates boolean default false, p_start date default null, p_end date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old vm_deal_asins; v_version int;
begin
  if not is_lead() and my_pic() is null then raise exception using errcode = '42501', message = 'Bạn không có quyền quyết định VM deal.'; end if;
  perform 1 from vm_lists where month = p_month for update;
  select * into v_old from vm_deal_asins where month = p_month and asin = p_asin for update;
  if p_item is null or v_old.version is distinct from p_version then return decide_vm_deal(p_month, p_asin, p_version, p_action, p_numbers, p_warnings, p_note, p_price, p_funding); end if;   -- an old version: refused there
  if v_old.sku is distinct from p_item ->> 'sku' then raise exception using errcode = '22023', message = 'Yêu cầu không hợp lệ.'; end if;
  update vm_deal_asins set status = 'pending', decided_at = null where month = p_month and asin = p_asin and status <> 'waiting';
  perform save_vm_items(p_month, case when p_dates then 'dates' else 'event' end, jsonb_build_array(p_item), p_start, p_end);
  update vm_deal_asins set status = v_old.status, decided_at = v_old.decided_at where month = p_month and asin = p_asin returning version into v_version;
  return decide_vm_deal(p_month, p_asin, v_version, p_action, p_numbers, p_warnings, p_note, p_price, p_funding);
end $$;

-- New dates of a SKU in a month with quotes (both null = none). The decision stays; one that is there gets the numbers of the new dates.
-- p_item: {deals: [{asin, version, numbers, warnings}], reason}, numbers only for an ASIN with a decision. → what the history adds
create or replace function vm_deal_moved(p_month date, p_sku text, p_start date, p_end date, p_item jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare d vm_deal_asins; x jsonb; v_clash text; v_out jsonb := '[]';
begin
  for d in select * from vm_deal_asins where month = p_month and sku = p_sku order by asin for update loop
    x := (select e from jsonb_array_elements(case when jsonb_typeof(p_item -> 'deals') = 'array' then p_item -> 'deals' else '[]' end) e where e ->> 'asin' = d.asin limit 1);
    if (x ->> 'version') is distinct from d.version::text then raise exception using errcode = 'PT409', message = format('ASIN %s vừa có giá mới, ngày mới hoặc quyết định mới. Xem lại rồi chọn ngày.', d.asin); end if;
    if d.status in ('accepted', 'counter', 'declined', 'returned') and d.decided_at is not null then
      d.start_date := p_start; d.end_date := p_end;
      if d.status = 'accepted' then
        if p_start is null then raise exception using errcode = '22023', message = format('Ngày chạy: ASIN %s đã đồng ý nên không bỏ trống ngày được. Đổi sang ngày khác, hoặc đổi quyết định trước.', d.asin); end if;
        perform vm_deal_lock(p_sku);
        v_clash := vm_deal_clash(p_sku, p_start, p_end);
        if v_clash is not null then raise exception using errcode = '22023', message = format('SKU %s trùng ngày với deal VC: %s. Dời hoặc bỏ deal đó ở trang Kế hoạch deal, hoặc chọn ngày khác.', p_sku, v_clash); end if;
      end if;
      d := vm_deal_count(d, x -> 'numbers', coalesce(x -> 'warnings', '[]'));
      if d.status = 'accepted' then d := vm_deal_why(d, p_item ->> 'reason'); end if;
      v_out := v_out || vm_deal_value(d);
    end if;
    perform vm_deal_store(d);
  end loop;
  return case when v_out = '[]' then '{}'::jsonb else jsonb_build_object('deals', v_out) end;
end $$;

-- d has no CM3 and p_numbers has it: only what depends on the cost, the rest of the numbers stays as decided
create or replace function vm_deal_cost(d vm_deal_asins, p_numbers jsonb) returns vm_deal_asins
language plpgsql set search_path = public as $$
begin
  d.numbers := d.numbers || (select jsonb_object_agg(k, p_numbers -> k) from unnest(array['lane', 'normal_price', 'cm3_normal', 'cm3_deal', 'max_funding']) k)
    || jsonb_build_object('missing', (select coalesce(jsonb_agg(m), '[]') from jsonb_array_elements_text(d.numbers -> 'missing') m where m not like 'thiếu cost%'));
  perform deal_check_numbers(jsonb_populate_record(null::deal_plan, d.numbers));
  d.cm3 := (d.numbers ->> 'cm3_deal')::float8;
  d.warnings := array(select w from unnest(d.warnings) w where w not ilike 'thiếu cost%') || case when d.cm3 < 0 then array['CM3 âm'] else '{}' end;
  return d;
end $$;

-- p_items: [{asin, version, numbers}]: accepted without a CM3, and the SKU has its cost now. Only what depends on the cost is stored, the rest stays as decided.
-- One that somebody changed meanwhile is left out: its page works it out again. → how many were stored
create or replace function fill_vm_cm3(p_month date, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare v_lead boolean := is_lead(); v_mine text := my_pic(); v_email text := lower(auth.jwt() ->> 'email'); v_name text := vm_my_name(); v_old vm_deal_asins; d vm_deal_asins; x jsonb; v_bad text; v_n int := 0;
begin
  if not v_lead and v_mine is null then raise exception using errcode = '42501', message = 'Bạn không có quyền quyết định VM deal.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception using errcode = '22023', message = 'Yêu cầu không hợp lệ.'; end if;
  perform 1 from vm_lists where month = p_month for update;
  perform vm_not_locked(p_month);
  for x in select e from jsonb_array_elements(p_items) e order by e ->> 'asin' loop
    select * into v_old from vm_deal_asins where month = p_month and asin = x ->> 'asin' for update;
    continue when not found;
    if not v_lead and not exists (select 1 from skus where sku = v_old.sku and pic = v_mine) then raise exception using errcode = '42501', message = format('SKU %s không thuộc bạn.', v_old.sku); end if;
    continue when v_old.status <> 'accepted' or v_old.cm3 is not null or v_old.numbers is null or v_old.version::text is distinct from x ->> 'version';
    v_bad := deal_bad_numbers(x -> 'numbers');
    if v_bad is not null then raise exception using errcode = '22023', message = v_bad || '.'; end if;
    continue when x -> 'numbers' -> 'cm3_deal' = 'null';
    d := vm_deal_cost(v_old, x -> 'numbers');
    if d.cm3 < 0 and d.cm3_reason is null and d.manual_po is not true then d.status := 'pending'; d.needs_reason := true;
    else d := vm_deal_why(d, null); end if;
    perform vm_deal_store(d);
    insert into vm_list_changes (month, action, sku, old_value, new_value, changed_by, changed_by_name) values (p_month, 'fill', d.sku, vm_deal_value(v_old), vm_deal_value(d), v_email, v_name);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------- the leader: back to the PIC, and the file for the VM ----------------
-- An accepted ASIN goes back to its PIC, who decides again. p_version as in decide_vm_deal()
create or replace function return_vm_deal(p_month date, p_asin text, p_version int, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.jwt() ->> 'email'); v_name text := vm_my_name(); v_reason text := nullif(btrim(p_reason, E' \t\r\n'), ''); v_old vm_deal_asins; d vm_deal_asins;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager trả được VM deal về PIC.'; end if;
  if v_reason is null then raise exception using errcode = '22023', message = 'Lý do trả về: cần ghi để PIC biết phải sửa gì.'; end if;
  if length(v_reason) > 2000 then raise exception using errcode = '22023', message = 'Lý do trả về: quá dài, tối đa 2000 ký tự.'; end if;
  perform 1 from vm_lists where month = p_month for update;   -- one change of a month at a time
  perform vm_not_locked(p_month);
  select * into v_old from vm_deal_asins where month = p_month and asin = p_asin for update;
  if not found then raise exception using errcode = '22023', message = format('ASIN %s không có trong báo giá VM của tháng này.', coalesce(p_asin, '(trống)')); end if;
  if v_old.version is distinct from p_version then raise exception using errcode = 'PT409', message = format('ASIN %s vừa có giá mới, ngày mới hoặc quyết định mới. Mở lại ASIN để xem.', p_asin); end if;
  if v_old.status <> 'accepted' then raise exception using errcode = '22023', message = format('ASIN %s chưa được đồng ý nên không trả về được.', p_asin); end if;
  update vm_deal_asins set status = 'returned', return_reason = v_reason, returned_at = now(), returned_by = v_email, returned_by_name = v_name, version = version + 1, updated_at = now()
    where month = p_month and asin = p_asin returning * into d;
  insert into vm_list_changes (month, action, sku, old_value, new_value, changed_by, changed_by_name)
  values (p_month, 'return', d.sku, vm_deal_value(v_old), vm_deal_value(d) || jsonb_build_object('return_reason', v_reason), v_email, v_name);
  return jsonb_build_object('status', d.status, 'version', d.version);
end $$;

-- Every ASIN of the month whose PIC asks for another price, as stored at this moment: what the page writes into the file for the VM.
-- → {round, lines: [{asin, name, price, funding}]}. The history keeps the numbers, the page compares them with what the PIC asks for later
create or replace function take_vm_counters(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_list vm_lists; v_lines jsonb;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager tải được file trả giá.'; end if;
  select * into v_list from vm_lists where month = p_month for update;
  perform vm_not_locked(p_month);
  select jsonb_agg(jsonb_build_object('asin', d.asin, 'name', coalesce(s.product_name, ''), 'price', d.ask_price, 'funding', d.ask_funding) order by d.asin) into v_lines
    from vm_deal_asins d left join skus s on s.sku = d.sku where d.month = p_month and d.status = 'counter';
  if v_lines is null then raise exception using errcode = '22023', message = 'Không có ASIN nào đang trả giá, nên chưa có file để gửi VM.'; end if;
  insert into vm_list_changes (month, action, new_value, changed_by, changed_by_name)
  values (p_month, 'ask_file', jsonb_build_object('round', v_list.round_no, 'items', (select jsonb_agg(l - 'name') from jsonb_array_elements(v_lines) l)), lower(auth.jwt() ->> 'email'), vm_my_name());
  return jsonb_build_object('round', v_list.round_no, 'lines', v_lines);
end $$;

-- A Vendor Central deal that would share a day with an accepted VM deal of its SKU is not stored, whichever function saves it; once the month is locked, with any VM
-- deal that runs. A Manual PO may have been locked on the days of one: that one can still be changed, only not moved to other days it shares with the VM deal
create or replace function deal_vs_vm() returns trigger
language plpgsql set search_path = public as $$
declare v text; v_locked boolean;
begin
  if new.removed_at is not null or new.status in ('Cancelled', 'Rejected') then return new; end if;
  if tg_op = 'UPDATE' and (new.sku, new.start_date, new.end_date) = (old.sku, old.start_date, old.end_date) and old.removed_at is null and old.status not in ('Cancelled', 'Rejected') then return new; end if;
  perform vm_deal_lock(new.sku);
  select string_agg(format('%s–%s', to_char(start_date, 'DD/MM/YYYY'), to_char(end_date, 'DD/MM/YYYY')), ', ' order by start_date), bool_or(final is not null) into v, v_locked
    from vm_deal_asins where sku = new.sku and (final = 'run' or final is null and status = 'accepted') and start_date <= new.end_date and end_date >= new.start_date;
  if v_locked then raise exception using errcode = '22023', message = format('Trùng ngày với VM deal đã khóa của SKU %s: %s. Chọn ngày khác. VM deal đã khóa chỉ leader dời hoặc bỏ được.', new.sku, v); end if;
  if v is not null then raise exception using errcode = '22023', message = format('Trùng ngày với VM deal đã đồng ý của SKU %s: %s. Chọn ngày khác, hoặc đổi VM deal ở trang VM deal trước.', new.sku, v); end if;
  return new;
end $$;
drop trigger if exists deal_vs_vm on deal_plan;
create trigger deal_vs_vm before insert or update on deal_plan for each row execute function deal_vs_vm();

-- Access: signed-in people read everything but the emails; only the functions above write
do $$
declare t text; c text; f text; cols jsonb := '{
  "vm_quote_rounds": "month, round_no, file_name, loaded_at, loaded_by_name",
  "vm_quote_lines": "month, round_no, asin, price, funding, vrp_missing, lowest_price, note, manual_po, manual_qty, vrp, list_price, was_price",
  "vm_deal_asins": "month, asin, sku, extra, status, price, funding, price_round, vrp_missing, lowest_price, note, manual_po, manual_qty, vrp, list_price, was_price, cm3, cm3_reason, cm3_reason_auto, needs_reason, updated_at, version, decided_round, ask_price, ask_funding, pic_note, start_date, end_date, numbers, units, total_funding, warnings, decided_at, decided_by_name, return_reason, returned_at, returned_by_name, final, final_reason, final_at, final_by_name, final_pic, final_pl, event_id, event_name, gmv"}';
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
  foreach f in array array['save_vm_quote(date, int, int, text, jsonb)', 'decide_vm_deal(date, text, int, text, jsonb, jsonb, text, numeric, numeric)', 'answer_vm_deal(date, text, int, text, jsonb, jsonb, text, numeric, numeric, jsonb, boolean, date, date)', 'fill_vm_cm3(date, jsonb)', 'return_vm_deal(date, text, int, text)', 'take_vm_counters(date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  -- the parts: nobody calls them from the browser
  foreach f in array array['vm_quote_sku(text)', 'vm_deal_lock(text)', 'vm_deal_clash(text, date, date)', 'vm_deal_count(vm_deal_asins, jsonb, jsonb)', 'vm_deal_why(vm_deal_asins, text)', 'vm_deal_cost(vm_deal_asins, jsonb)', 'vm_deal_value(vm_deal_asins)',
    'vm_deal_store(vm_deal_asins)', 'vm_deal_moved(date, text, date, date, jsonb)', 'deal_vs_vm()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, false expected (the browser reads the quotes and cannot write them)
select has_column_privilege('authenticated', 'vm_deal_asins', 'status', 'select') can_read, has_table_privilege('authenticated', 'vm_deal_asins', 'update') can_update,
       has_table_privilege('authenticated', 'vm_quote_lines', 'insert') can_insert;
