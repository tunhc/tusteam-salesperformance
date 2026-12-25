-- ============================================================================
-- VM deal page (vm-deal.html): the leader locks a month once and for good, and sends the VM the final list.
-- Safe to re-run: it stores nothing by itself.
--   lock_vm_month()  leader / manager: every ASIN of the month gets its result at once, or none does: "Sẽ chạy", "Không chạy" or "Manual PO, chờ giá VM"
--   price_vm_late()  leader / manager: the price that came after the lock, for a Manual PO that waits for one: it runs
--   drop_vm_late()   leader / manager: such an ASIN does not run after all, with the reason
--   take_vm_final()  leader / manager: the ASINs that run, for the final file; who took them, when and which numbers is in the history
-- The result is in vm_deal_asins (final and the columns after it), who locked in vm_lists (locked_*), all of it in the history of the month (vm_list_changes).
-- The numbers are those of the page (deal-calc.js, vm-decide.js, vm-final.js); the database decides the result and checks who, what others changed meanwhile, dates, reason
-- and that no number is missing without saying why.
-- Run AFTER supabase_deal_plan.sql, supabase_vm_list.sql and supabase_vm_quote.sql. The browser reads the tables and cannot write them, whatever the role.
-- Errors: 42501 not allowed, 22023 bad request, PT409 (HTTP 409) somebody changed it meanwhile: look at the list again.
-- Tests: tests/vm-final.test.sql (test database only).
-- ============================================================================

-- The parts are not security definer: they work inside the functions that are, and a direct call has no right to the tables.
-- The days of a deal the leader dates at or after the lock: the first one in the month of the list and not over, the last one may be in the next month
create or replace function vm_final_days(p_month date, p_asin text, p_start date, p_end date) returns void
language plpgsql stable set search_path = public as $$
begin
  if p_start is null or p_end is null then raise exception using errcode = '22023', message = format('Ngày chạy: ASIN %s có Manual PO nên sẽ chạy, nhưng chưa có ngày. Chọn cả ngày bắt đầu và ngày kết thúc.', p_asin); end if;
  if not isfinite(p_start) or date_trunc('month', p_start)::date <> p_month then raise exception using errcode = '22023', message = format('Ngày chạy: ngày bắt đầu của ASIN %s phải nằm trong tháng %s.', p_asin, to_char(p_month, 'MM/YYYY')); end if;
  if p_start < deal_today() then raise exception using errcode = '22023', message = format('Ngày chạy: ngày bắt đầu %s của ASIN %s đã qua, hôm nay là %s theo giờ US Pacific.', to_char(p_start, 'DD/MM/YYYY'), p_asin, to_char(deal_today(), 'DD/MM/YYYY')); end if;
  if not isfinite(p_end) or p_end < p_start then raise exception using errcode = '22023', message = format('Ngày chạy: ngày kết thúc của ASIN %s phải từ ngày bắt đầu trở đi.', p_asin); end if;
end $$;

-- d runs because of its Manual PO, at the price of the VM it has: the numbers of the page for it. What a PIC gave as a reason belonged to another decision
create or replace function vm_final_po(d vm_deal_asins, p_numbers jsonb, p_warnings jsonb) returns vm_deal_asins
language plpgsql set search_path = public as $$
begin
  d.final := 'run'; d.needs_reason := false; d.cm3_reason := null; d.cm3_reason_auto := false;
  return vm_deal_why(vm_deal_count(d, p_numbers, coalesce(p_warnings, '[]')), null);
end $$;

-- An accepted ASIN runs with what was stored when it was accepted. p_numbers: what could not be worked out then and can be now; the rest of it is not looked at
create or replace function vm_final_fill(d vm_deal_asins, p_numbers jsonb) returns vm_deal_asins
language plpgsql set search_path = public as $$
declare v_bad text := deal_bad_numbers(p_numbers); v_had vm_deal_asins := d;
begin
  if v_bad is not null then raise exception using errcode = '22023', message = v_bad || '.'; end if;
  d.numbers := d.numbers || (select jsonb_object_agg(k, p_numbers -> k) from unnest(deal_number_keys()) k where k = 'missing' or d.numbers -> k = 'null');
  perform deal_check_numbers(jsonb_populate_record(null::deal_plan, d.numbers));
  d.cm3 := (d.numbers ->> 'cm3_deal')::float8; d.units := (d.numbers ->> 'units')::int; d.total_funding := d.units * d.funding;
  if v_had.cm3 is null and d.cm3 is not null then d.warnings := array(select w from unnest(d.warnings) w where w not ilike 'thiếu cost%') || case when d.cm3 < 0 then array['CM3 âm'] else '{}' end; end if;
  if v_had.units is null and d.units is not null then d.warnings := array(select w from unnest(d.warnings) w where w not ilike 'thiếu giá đang bán%'); end if;
  return vm_deal_why(d, null);
end $$;

create or replace function vm_final_store(d vm_deal_asins) returns void
language sql set search_path = public as $$
  update vm_deal_asins a set final = d.final, final_reason = d.final_reason, final_at = d.final_at, final_by = d.final_by, final_by_name = d.final_by_name, event_id = d.event_id, event_name = d.event_name,
    final_pic = coalesce((select nullif(s.pic, '') from skus s where s.sku = d.sku), 'Unassigned'), final_pl = (select s.main_pl from skus s where s.sku = d.sku), gmv = case when d.final = 'run' then d.units * d.price end,
    status = d.status, price = d.price, funding = d.funding, start_date = d.start_date, end_date = d.end_date, numbers = d.numbers, units = d.units, total_funding = d.total_funding, warnings = d.warnings,
    cm3 = d.cm3, cm3_reason = d.cm3_reason, cm3_reason_auto = d.cm3_reason_auto, needs_reason = d.needs_reason, version = a.version + 1, updated_at = now()
  where a.month = d.month and a.asin = d.asin
$$;
-- what the history keeps of an ASIN of a locked month
create or replace function vm_final_value(d vm_deal_asins) returns jsonb
language sql stable set search_path = public as $$
  select case when d.final = 'run' then vm_deal_value(d) - array['ask_price', 'ask_funding', 'note'] else jsonb_build_object('asin', d.asin, 'status', d.status) end
    || jsonb_strip_nulls(jsonb_build_object('sku', d.sku, 'final', d.final, 'why', d.final_reason))
$$;

-- p_rev, p_round = rev and round_no of vm_lists, p_items: [{asin, version, start, end, numbers, warnings}] = every ASIN of the month, all as the page showed them.
--   version         a round, decision, date or Manual PO since then is refused, and so is another event (rev)
--   start, end      only for a Manual PO that will run and whose SKU has no dates: what the leader chose in this step
--   numbers         deal_number_keys(). Needed for a Manual PO that nobody accepted, at the latest price of the VM; for an accepted ASIN only when numbers were missing
-- The result is worked out here, from the status, the price and the Manual PO; the page is not asked
create or replace function lock_vm_month(p_month date, p_rev int, p_round int, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_email text := lower(auth.jwt() ->> 'email'); v_name text := vm_my_name(); v_list vm_lists; d vm_deal_asins; v_item vm_list_items; v_by jsonb; x jsonb; v_out jsonb := '[]'; v_n jsonb;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager khóa được kỳ VM deal.'; end if;
  select * into v_list from vm_lists where month = p_month for update;
  if not found then raise exception using errcode = '22023', message = 'Tháng này chưa mở danh sách VM.'; end if;
  if v_list.locked_at is not null then
    raise exception using errcode = 'PT409', message = format('Kỳ %s đã khóa rồi%s. Mỗi kỳ chỉ khóa một lần và không mở lại được.', to_char(p_month, 'MM/YYYY'), coalesce(', ' || v_list.locked_by_name || ' khóa', ''));
  end if;
  if v_list.round_no = 0 then raise exception using errcode = '22023', message = format('Kỳ %s chưa có báo giá nào của VM nên chưa khóa được.', to_char(p_month, 'MM/YYYY')); end if;
  if jsonb_typeof(p_items) is distinct from 'array' or exists (select 1 from jsonb_array_elements(p_items) e group by e ->> 'asin' having count(*) > 1 or e ->> 'asin' is null) then
    raise exception using errcode = '22023', message = 'Yêu cầu không hợp lệ.';
  end if;
  if (v_list.rev, v_list.round_no) is distinct from (p_rev, p_round) or exists (select 1 from (select asin, version::text from vm_deal_asins where month = p_month) a
      full join (select e ->> 'asin' asin, e ->> 'version' "version" from jsonb_array_elements(p_items) e) r using (asin) where a.version is distinct from r.version) then
    raise exception using errcode = 'PT409', message = 'Kỳ này vừa có báo giá, quyết định, ngày hoặc event mới, nên chưa khóa. Xem lại danh sách mới rồi khóa.';
  end if;
  v_by := (select jsonb_object_agg(e ->> 'asin', e) from jsonb_array_elements(p_items) e);

  for d in select * from vm_deal_asins where month = p_month order by sku, asin for update loop
    x := v_by -> d.asin;
    select * into v_item from vm_list_items where month = p_month and sku = d.sku;
    d.event_id := v_item.event_id; d.event_name := (select name from deal_events where id = v_item.event_id);
    d.final_at := now(); d.final_by := v_email; d.final_by_name := v_name;
    if d.status = 'accepted' or d.manual_po and d.price is not null then
      perform vm_deal_lock(d.sku);   -- a Vendor Central deal that is being saved sees it, or is seen by nobody: it was a warning
      if d.status = 'accepted' then
        d.final := 'run';
        if jsonb_typeof(x -> 'numbers') = 'object' then d := vm_final_fill(d, x -> 'numbers'); end if;
      else
        d.start_date := v_item.start_date; d.end_date := v_item.end_date;
        if d.start_date is null then
          d.start_date := deal_date(x ->> 'start'); d.end_date := deal_date(x ->> 'end');
          perform vm_final_days(p_month, d.asin, d.start_date, d.end_date);
        end if;
        d := vm_final_po(d, x -> 'numbers', x -> 'warnings');
      end if;
    elsif d.manual_po then d.final := 'wait';
    else
      d.final := 'skip';
      d.final_reason := case d.status when 'waiting' then 'VM chưa báo giá' when 'declined' then 'PIC từ chối' else 'Còn treo lúc khóa' end;
    end if;
    perform vm_final_store(d);
    v_out := v_out || vm_final_value(d);
  end loop;
  update vm_lists set locked_at = now(), locked_by = v_email, locked_by_name = v_name, rev = rev + 1 where month = p_month;
  v_n := (select jsonb_build_object('run', count(*) filter (where e ->> 'final' = 'run'), 'skip', count(*) filter (where e ->> 'final' = 'skip'), 'wait', count(*) filter (where e ->> 'final' = 'wait')) from jsonb_array_elements(v_out) e);
  insert into vm_list_changes (month, action, new_value, changed_by, changed_by_name) values (p_month, 'lock', v_n || jsonb_build_object('round', v_list.round_no, 'items', v_out), v_email, v_name);
  return v_n;
end $$;

-- ---------------- after the lock: a Manual PO that waits for the price of the VM ----------------
-- The ASIN, locked, when it still waits and nobody else has dealt with it since the page showed it
create or replace function vm_late_asin(p_month date, p_asin text, p_version int) returns vm_deal_asins
language plpgsql set search_path = public as $$
declare v_list vm_lists; d vm_deal_asins;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager xử lý được VM deal của kỳ đã khóa.'; end if;
  select * into v_list from vm_lists where month = p_month for update;
  if v_list.locked_at is null then raise exception using errcode = '22023', message = 'Kỳ này chưa khóa.'; end if;
  select * into d from vm_deal_asins where month = p_month and asin = p_asin for update;
  if not found then raise exception using errcode = '22023', message = format('ASIN %s không có trong kỳ này.', coalesce(p_asin, '(trống)')); end if;
  if d.version is distinct from p_version then raise exception using errcode = 'PT409', message = format('ASIN %s vừa được %s xử lý. Xem lại trong bảng.', p_asin, coalesce(d.final_by_name, 'người khác')); end if;
  if d.final <> 'wait' then raise exception using errcode = '22023', message = format('ASIN %s không còn chờ giá VM.', p_asin); end if;
  return d;
end $$;

-- p_numbers: deal_number_keys() at this price; p_warnings: ["…"]. A Vendor Central deal on the same days and the 30 / 60-day marks are only warnings: it has to run
create or replace function price_vm_late(p_month date, p_asin text, p_version int, p_price numeric, p_funding numeric, p_start date, p_end date, p_numbers jsonb, p_warnings jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = public as $$
declare d vm_deal_asins := vm_late_asin(p_month, p_asin, p_version); v_old jsonb := vm_final_value(d);
begin
  if deal_today() >= p_month + interval '1 month' then raise exception using errcode = '22023', message = format('Tháng %s đã hết nên không nhập giá được nữa, chỉ còn bấm Không chạy.', to_char(p_month, 'MM/YYYY')); end if;
  if (p_price between 0.01 and 999999.99 and p_price = round(p_price, 2)) is not true then raise exception using errcode = '22023', message = 'Giá VM: phải là số lớn hơn 0, tối đa 2 số lẻ.'; end if;
  if (p_funding between 0 and p_price and p_funding = round(p_funding, 2)) is not true then raise exception using errcode = '22023', message = 'Funding: phải là số $ mỗi unit, từ 0 trở lên, không cao hơn giá, tối đa 2 số lẻ.'; end if;
  perform vm_final_days(p_month, p_asin, p_start, p_end);
  perform vm_deal_lock(d.sku);
  d.price := trim_scale(p_price); d.funding := trim_scale(p_funding); d.start_date := p_start; d.end_date := p_end; d.status := 'pending';   -- it has a price now, and nobody accepted it
  d := vm_final_po(d, p_numbers, p_warnings);
  d.final_at := now(); d.final_by := lower(auth.jwt() ->> 'email'); d.final_by_name := vm_my_name();
  perform vm_final_store(d);
  insert into vm_list_changes (month, action, sku, old_value, new_value, changed_by, changed_by_name) values (p_month, 'late', d.sku, v_old, vm_final_value(d), d.final_by, d.final_by_name);
  return jsonb_build_object('final', d.final, 'version', d.version + 1);
end $$;

create or replace function drop_vm_late(p_month date, p_asin text, p_version int, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d vm_deal_asins := vm_late_asin(p_month, p_asin, p_version); v_old jsonb := vm_final_value(d);
begin
  d.final := 'skip'; d.final_reason := nullif(btrim(p_reason, E' \t\r\n'), '');
  if d.final_reason is null then raise exception using errcode = '22023', message = 'Lý do: cần ghi vì sao Manual PO này không chạy.'; end if;
  if length(d.final_reason) > 2000 then raise exception using errcode = '22023', message = 'Lý do: quá dài, tối đa 2000 ký tự.'; end if;
  d.final_at := now(); d.final_by := lower(auth.jwt() ->> 'email'); d.final_by_name := vm_my_name();
  perform vm_final_store(d);
  insert into vm_list_changes (month, action, sku, old_value, new_value, changed_by, changed_by_name) values (p_month, 'drop', d.sku, v_old, vm_final_value(d), d.final_by, d.final_by_name);
  return jsonb_build_object('final', d.final, 'version', d.version + 1);
end $$;

-- ---------------- the final list for the VM ----------------
-- Every ASIN that runs, as stored at this moment: what the page writes into the file. → {lines: [{asin, name, price, funding, start, end}]}
-- The history keeps the same lines: the page compares them with the deals of later
create or replace function take_vm_final(p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_list vm_lists; v_lines jsonb;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager tải được danh sách cuối.'; end if;
  select * into v_list from vm_lists where month = p_month for update;
  if v_list.locked_at is null then raise exception using errcode = '22023', message = 'Kỳ này chưa khóa nên chưa có danh sách cuối.'; end if;
  select jsonb_agg(jsonb_build_object('asin', d.asin, 'name', coalesce(s.product_name, ''), 'price', d.price, 'funding', d.funding, 'start', d.start_date, 'end', d.end_date) order by d.asin) into v_lines
    from vm_deal_asins d left join skus s on s.sku = d.sku where d.month = p_month and d.final = 'run';
  if v_lines is null then raise exception using errcode = '22023', message = 'Kỳ này không có ASIN nào sẽ chạy, nên không có file để gửi VM.'; end if;
  insert into vm_list_changes (month, action, new_value, changed_by, changed_by_name) values (p_month, 'final_file', jsonb_build_object('items', v_lines), lower(auth.jwt() ->> 'email'), vm_my_name());
  return jsonb_build_object('lines', v_lines);
end $$;

do $$
declare f text;
begin
  foreach f in array array['lock_vm_month(date, int, int, jsonb)', 'price_vm_late(date, text, int, numeric, numeric, date, date, jsonb, jsonb)', 'drop_vm_late(date, text, int, text)', 'take_vm_final(date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  -- the parts: nobody calls them from the browser
  foreach f in array array['vm_final_days(date, text, date, date)', 'vm_final_po(vm_deal_asins, jsonb, jsonb)', 'vm_final_fill(vm_deal_asins, jsonb)', 'vm_final_store(vm_deal_asins)', 'vm_final_value(vm_deal_asins)', 'vm_late_asin(date, text, int)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, false expected (signed-in people reach the lock, which asks who they are; the visitor does not, and nobody writes the table)
select has_function_privilege('authenticated', 'lock_vm_month(date, int, int, jsonb)', 'execute') can_ask, has_function_privilege('anon', 'lock_vm_month(date, int, int, jsonb)', 'execute') anon_can_ask,
       has_table_privilege('authenticated', 'vm_deal_asins', 'update') can_update;
