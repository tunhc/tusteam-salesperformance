-- ============================================================================
-- VM deal page (vm-deal.html): what the VM quotes for a closed monthly list, round by round. Safe to re-run: it keeps the rounds.
--   vm_quote_rounds  one row per file the leader confirmed: 1, 2, 3, … of its month
--   vm_quote_lines   the ASINs of that file, as confirmed; never changed afterwards
--   vm_deal_asins    one row per ASIN of a month that has a quote: its status, the latest price, funding and Manual PO
--   save_vm_quote()  leader / manager: one file = one round, all of it or nothing
-- Not stored: who holds an ASIN. It follows from the status and the PIC the SKU has now (HOLDER in vm-quote.js).
-- The page leaves out the ASINs that are not on the dashboard and names the wrong cells (vm-quote.js); the database checks again.
-- Run AFTER supabase_vm_list.sql. The browser reads the tables and cannot write them, whatever the role. Emails are not readable.
-- Errors: 42501 not allowed, 22023 bad request, PT409 (HTTP 409) somebody changed it meanwhile: look at the file again.
-- Tests: tests/vm-quote.test.sql (test database only).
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
  star_rating  text,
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
  star_rating     text,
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
-- p_lines: [{asin, price, funding, vrp_missing, lowest_price, note, star_rating, manual_po, manual_qty, vrp, list_price, was_price}], blank cells null
create or replace function save_vm_quote(p_month date, p_close_no int, p_round int, p_file text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.jwt() ->> 'email'); v_name text := vm_my_name(); v_list vm_lists; v_bad text; v_no int; v_n int;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager đưa được báo giá VM lên.'; end if;
  -- one change of a month at a time
  select * into v_list from vm_lists where month = p_month for update;
  if not found then raise exception using errcode = '22023', message = 'Tháng này chưa mở danh sách VM.'; end if;
  if v_list.status <> 'closed' then raise exception using errcode = 'PT409', message = format('Danh sách tháng %s chưa chốt nên chưa nhận báo giá.', to_char(p_month, 'MM/YYYY')); end if;
  if (v_list.close_no, v_list.round_no) is distinct from (p_close_no, p_round) then
    raise exception using errcode = 'PT409', message = 'Tháng này vừa có vòng báo giá mới hoặc danh sách vừa đổi. Chọn lại file để xem lại trước khi xác nhận.';
  end if;
  if coalesce(p_file, '') !~ '\S' or length(p_file) > 255 then raise exception using errcode = '22023', message = 'Thiếu tên file.'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or p_lines = '[]' then raise exception using errcode = '22023', message = 'File không có ASIN nào của team.'; end if;
  select coalesce(r.asin, '(trống)') into v_bad from jsonb_populate_recordset(null::vm_quote_lines, p_lines) r group by r.asin having count(*) > 1 or r.asin is null limit 1;
  if found then raise exception using errcode = '22023', message = format('ASIN %s trống hoặc bị lặp.', v_bad); end if;
  select r.asin into v_bad from jsonb_populate_recordset(null::vm_quote_lines, p_lines) r
    where ((r.price is null) = (r.funding is null) and coalesce(r.price, 1) between 0.01 and 1e8 and coalesce(r.funding, 0) between 0 and coalesce(r.price, 0)
      and coalesce(r.lowest_price, 1) between 0.01 and 1e8 and coalesce(r.vrp, 1) between 0.01 and 1e8 and coalesce(r.list_price, 1) between 0.01 and 1e8 and coalesce(r.was_price, 1) between 0.01 and 1e8
      and (r.price is null or (r.price, r.funding) = (round(r.price, 2), round(r.funding, 2))) and coalesce(r.manual_qty, 0) >= 0
      and length(coalesce(r.note, '')) <= 2000 and length(coalesce(r.star_rating, '')) <= 200) is not true limit 1;
  if found then raise exception using errcode = '22023', message = format('Số liệu của ASIN %s không hợp lệ.', v_bad); end if;
  perform 1 from skus where vm_asin(asin) in (select r.asin from jsonb_populate_recordset(null::vm_quote_lines, p_lines) r) order by sku for share;   -- not deleted meanwhile
  select r.asin into v_bad from jsonb_populate_recordset(null::vm_quote_lines, p_lines) r where vm_quote_sku(r.asin) is null limit 1;
  if found then raise exception using errcode = 'PT409', message = format('ASIN %s không có trên dashboard hoặc chỉ thuộc SKU kênh SPT. Chọn lại file để xem lại.', v_bad); end if;

  v_no := v_list.round_no + 1;
  insert into vm_quote_rounds (month, round_no, file_name, loaded_by, loaded_by_name) values (p_month, v_no, p_file, v_email, v_name);
  insert into vm_quote_lines (month, round_no, asin, price, funding, vrp_missing, lowest_price, note, star_rating, manual_po, manual_qty, vrp, list_price, was_price)
  select p_month, v_no, r.asin, r.price, r.funding, r.vrp_missing, r.lowest_price, nullif(r.note, ''), nullif(r.star_rating, ''), r.manual_po, r.manual_qty, r.vrp, r.list_price, r.was_price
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
    vrp_missing = coalesce(r.vrp_missing, d.vrp_missing), lowest_price = coalesce(r.lowest_price, d.lowest_price), note = r.note, star_rating = coalesce(r.star_rating, d.star_rating),
    manual_po = coalesce(r.manual_po, d.manual_po), manual_qty = coalesce(r.manual_qty, d.manual_qty),
    vrp = coalesce(r.vrp, d.vrp), list_price = coalesce(r.list_price, d.list_price), was_price = coalesce(r.was_price, d.was_price), updated_at = now()
  from vm_quote_lines r where r.month = p_month and r.round_no = v_no and d.month = p_month and d.asin = r.asin;

  update vm_lists set round_no = v_no where month = p_month;
  insert into vm_list_changes (month, action, new_value, changed_by, changed_by_name)
  values (p_month, 'quote', jsonb_build_object('round', v_no, 'count', v_n, 'file', p_file), v_email, v_name);
  return jsonb_build_object('round', v_no, 'count', v_n);
end $$;

-- Access: signed-in people read everything but the emails; only the function above writes
do $$
declare t text; c text; cols jsonb := '{
  "vm_quote_rounds": "month, round_no, file_name, loaded_at, loaded_by_name",
  "vm_quote_lines": "month, round_no, asin, price, funding, vrp_missing, lowest_price, note, star_rating, manual_po, manual_qty, vrp, list_price, was_price",
  "vm_deal_asins": "month, asin, sku, extra, status, price, funding, price_round, vrp_missing, lowest_price, note, star_rating, manual_po, manual_qty, vrp, list_price, was_price, cm3, cm3_reason, cm3_reason_auto, needs_reason, updated_at"}';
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
  revoke all on function save_vm_quote(date, int, int, text, jsonb) from public, anon;
  grant execute on function save_vm_quote(date, int, int, text, jsonb) to authenticated, service_role;
  revoke all on function vm_quote_sku(text) from public, anon, authenticated;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, false expected (the browser reads the quotes and cannot write them)
select has_column_privilege('authenticated', 'vm_deal_asins', 'status', 'select') can_read, has_table_privilege('authenticated', 'vm_deal_asins', 'update') can_update,
       has_table_privilege('authenticated', 'vm_quote_lines', 'insert') can_insert;
