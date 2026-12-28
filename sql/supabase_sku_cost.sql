-- ============================================================================
-- Chỉnh SKU (sku-list.html): the cost of a SKU that has none, typed on the page.
--   leader / manager: any SKU; pic: their own SKUs; everybody else: nothing.
-- The cost goes into cm3_cost_stack, where the cost load (ingest_v2.py, 08_cm3_cost_stack.sql) writes too, and the CM3 per
-- unit worked out from it into skus. source = 'page' marks a cost typed on the page. A complete row of a later load replaces
-- it; a cost that is complete in the file cannot be changed here.
-- The browser cannot write cm3_cost_stack; save_sku_cost() is the one way in from the page.
-- Run after supabase_schema_v3.sql (cm3_cost_stack) and supabase_sku_edit.sql (my_pic, sku_changes). Safe to re-run.
-- ============================================================================

-- cm3_cost_stack.source and skus.cm3_source of a cost typed on the page. The same word in deal-calc.js (PAGE) and ingest_v2.py (COST_PAGE)
create or replace function sku_cost_page() returns text language sql immutable as $$ select 'page' $$;

-- Does a cost row hold everything its CM3 needs? The rule of DealCalc.missingCost (deal-calc.js) and cost_complete (ingest_v2.py):
-- 0 is no value except for duty; a lane of a load counts only when the SKU's channel is blank, N/A or starts with DI, DS or SPT.
create or replace function sku_cost_complete(c cm3_cost_stack, p_channel text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(c.lane in ('DI', 'DS', 'SPT')
    and (c.source is not distinct from sku_cost_page() or upper(btrim(coalesce(p_channel, ''), E' \t\r\n')) ~ '^(DI|DS|SPT|N/A$|$)')
    and c.fob > 0 and c.duty >= 0 and c.weight_lb > 0 and c.cbm > 0 and c.asp_canon > 0
    and case c.lane when 'DI' then c.rev_di when 'DS' then c.rev_ds else c.rev_spt end > 0, false)
$$;

-- CM3 per unit before Ads and Promo: cm3_unit_base of ingest_v2.py, the same steps in the same order (V3.cm3Calc in v3.js is the
-- third copy). Change all three together; tests/sku-cost-load.test.py compares this one with the Python.
create or replace function sku_cost_cm3(c cm3_cost_stack) returns numeric
language plpgsql immutable set search_path = public as $$
declare
  asp float8 := c.asp_canon; revenue float8 := case c.lane when 'DI' then c.rev_di when 'DS' then c.rev_ds when 'SPT' then c.rev_spt end;
  wt float8 := coalesce(c.weight_lb, 0); vol float8 := coalesce(c.cbm, 0); r_lb float8 := 0.00617589; r_cbm float8 := 6.207626; ar float8; io float8 := 0;
  frate float8 := 0.115::float8 / 365; csa float8; nmv float8; net_ppm float8; fin float8; pre_tu float8; true_up float8 := 0;
  fob float8; tariff float8; inb float8; cirro float8 := 0; vt float8 := 0; perf float8 := 0; stor float8 := 0; pp float8 := 0;
begin
  if (asp > 0 and revenue > 0) is not true then return null; end if;
  if c.lane = 'DS' then r_lb := 0.11579795; r_cbm := 116.392987; io := 60; end if;
  ar := case c.lane when 'DI' then 135 when 'DS' then 168 else 35 end;
  fob := -coalesce(c.fob, 0)::float8;
  tariff := fob * coalesce(c.duty, 0)::float8;
  inb := -greatest(wt * r_lb, vol * r_cbm);
  nmv := case when c.lane = 'SPT' then revenue else asp end;
  if c.lane = 'DI' then
    vt := -revenue * 0.01; perf := -revenue * 0.005;
  elsif c.lane = 'DS' then
    cirro := -greatest(wt * 0.00634563, vol * 6.378239);
    vt := -revenue * 0.1375; perf := -revenue * 0.005;
    stor := -vol * 20.10;
    pp := -(1.50 + greatest(wt - 20, 0) * 0.10);
  end if;
  fin := (fob * (ar - 120) + tariff * (ar - 68) + (inb + cirro) * (ar - io) + pp * (ar - 103)) * frate;
  pre_tu := revenue + (fob + tariff + inb + cirro + vt + perf + stor + pp) + fin;
  if c.lane in ('DI', 'DS') then
    csa := case c.lane when 'DI' then 0.505 else 0.40 end;
    net_ppm := (nmv - revenue + abs(vt) + abs(perf)) / nmv;
    true_up := greatest(0, csa - net_ppm) * nmv;
  end if;
  return round((pre_tu - true_up)::numeric, 4);
end $$;

-- Changes with every write of the row: tells whether somebody else saved it since the page read it
create or replace function sku_cost_version(c cm3_cost_stack) returns text language sql stable set search_path = public as $$ select md5(c::text) $$;

-- What the page reads: {sku: {lane, fob, duty, …, source, version}}, no key = no cost row. For the same people as sku_list()
create or replace function sku_costs() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_lead() and my_pic() is null then raise exception using errcode = '42501', message = 'Bạn không có quyền xem cost.'; end if;
  return (select coalesce(jsonb_object_agg(c.sku, to_jsonb(c) - 'sku' - 'updated_at' || jsonb_build_object('version', sku_cost_version(c))), '{}')
    from cm3_cost_stack c join skus s on s.sku = c.sku);
end $$;

-- p_cost:    {lane, fob, duty_pct, weight_lb, cbm, sell_in, rrp} as text, sell_in = of that lane. Any other key is ignored: CM3 is worked out here
-- p_version: what sku_costs() gave for the SKU, null = it had no cost row
-- skus.channel and skus.rrp stay as they are, and so does the sell-in of the other lanes.
-- Errors: 42501 not allowed, 22023 bad value or a cost that comes from the file, PT409 (HTTP 409) somebody changed it meanwhile.
create or replace function save_sku_cost(p_sku text, p_cost jsonb, p_version text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead boolean := is_lead(); v_mine text := my_pic(); v_email text := lower(auth.jwt() ->> 'email'); v_name text; v_bad text; v_had boolean;
  v_sku skus; v_old cm3_cost_stack; v_new cm3_cost_stack; v_cm3 numeric;
begin
  if not v_lead and v_mine is null then raise exception using errcode = '42501', message = 'Bạn không có quyền điền cost.'; end if;
  -- the SKU first, then the cost table: the order of a SKU being deleted. No load writes a cost until this save is done
  select * into v_sku from skus where sku = p_sku for update;
  if not found then raise exception using errcode = 'PT409', message = format('SKU %s không có trên dashboard.', coalesce(p_sku, '(trống)')); end if;
  if not v_lead and v_sku.pic is distinct from v_mine then raise exception using errcode = '42501', message = format('SKU %s không thuộc bạn.', p_sku); end if;
  lock table cm3_cost_stack in share row exclusive mode;

  if jsonb_typeof(p_cost) is distinct from 'object' then raise exception using errcode = '22023', message = 'Không có cost nào để lưu.'; end if;
  if (p_cost ->> 'lane' in ('DI', 'DS', 'SPT')) is not true then raise exception using errcode = '22023', message = 'Lane tính cost: phải là DI, DS hoặc SPT.'; end if;
  select f.name || ': ' || y.why into v_bad
    from (values (1, 'fob', 'FOB'), (2, 'duty_pct', 'Thuế %'), (3, 'weight_lb', 'Cân nặng (lb)'), (4, 'cbm', 'CBM'), (5, 'sell_in', 'Sell-in ' || (p_cost ->> 'lane')), (6, 'rrp', 'RRP tính cost')) f(n, k, name),
      lateral (select case
        when coalesce(p_cost ->> f.k, '') = '' then 'chưa có số'
        when p_cost ->> f.k !~ '^\d{1,6}(\.\d{1,8})?$' then 'phải là số không có dấu âm, tối đa 6 chữ số và 8 số lẻ'
        when f.k = 'duty_pct' then case when (p_cost ->> f.k)::numeric >= 100 then 'phải nhỏ hơn 100' end
        when (p_cost ->> f.k)::numeric = 0 then 'phải lớn hơn 0' end) y(why)
    where y.why is not null order by f.n limit 1;
  if v_bad is not null then raise exception using errcode = '22023', message = v_bad || '.'; end if;

  select * into v_old from cm3_cost_stack where sku = p_sku;
  v_had := found;
  if (case when v_had then sku_cost_version(v_old) end) is distinct from p_version then
    raise exception using errcode = 'PT409', message = format('Vừa có người đổi cost của SKU %s.', p_sku);
  end if;
  if v_had and v_old.source is distinct from sku_cost_page() and sku_cost_complete(v_old, v_sku.channel) then
    raise exception using errcode = '22023', message = format('Cost của SKU %s lấy từ file và đã đủ. Muốn đổi thì sửa ở file nguồn.', p_sku);
  end if;

  v_new := v_old;
  v_new.sku := p_sku; v_new.source := sku_cost_page(); v_new.lane := p_cost ->> 'lane';
  v_new.fob := trim_scale((p_cost ->> 'fob')::numeric); v_new.duty := trim_scale((p_cost ->> 'duty_pct')::numeric * 0.01);   -- exact: 1.1% is 0.011
  v_new.weight_lb := trim_scale((p_cost ->> 'weight_lb')::numeric); v_new.cbm := trim_scale((p_cost ->> 'cbm')::numeric); v_new.asp_canon := trim_scale((p_cost ->> 'rrp')::numeric);
  case v_new.lane when 'DI' then v_new.rev_di := trim_scale((p_cost ->> 'sell_in')::numeric); when 'DS' then v_new.rev_ds := trim_scale((p_cost ->> 'sell_in')::numeric);
    else v_new.rev_spt := trim_scale((p_cost ->> 'sell_in')::numeric); end case;
  if v_new is not distinct from v_old then return jsonb_build_object('saved', 0, 'cm3_unit_base', v_sku.cm3_unit_base); end if;
  v_new.updated_at := clock_timestamp();
  v_cm3 := sku_cost_cm3(v_new);

  insert into cm3_cost_stack select v_new.*
    on conflict (sku) do update set lane = excluded.lane, fob = excluded.fob, duty = excluded.duty, weight_lb = excluded.weight_lb, cbm = excluded.cbm,
      asp_canon = excluded.asp_canon, rev_di = excluded.rev_di, rev_ds = excluded.rev_ds, rev_spt = excluded.rev_spt, source = excluded.source, updated_at = excluded.updated_at;
  update skus set cm3_unit_base = v_cm3, cm3_lane = v_new.lane, cm3_source = sku_cost_page(), updated_at = now() where sku = p_sku;

  select max(m.display_name) into v_name from team_members m where member_email(m.username) = v_email;
  insert into sku_changes (sku, field, old_value, new_value, changed_by, changed_by_name)
  values (p_sku, 'cost', case when v_had then (to_jsonb(v_old) || jsonb_build_object('cm3_unit_base', v_sku.cm3_unit_base))::text end,
    (to_jsonb(v_new) || jsonb_build_object('cm3_unit_base', v_cm3))::text, v_email, v_name);
  -- the run log: every browser drops the rows it kept (BootCache; the portal home looks for 'sku:%')
  insert into ingest_runs (ran_at, source, status, rows_in, rows_loaded, message) values (clock_timestamp(), 'sku: cost', 'ok', 1, 1, 'Cost của SKU');
  return jsonb_build_object('saved', 1, 'cm3_unit_base', v_cm3);
end $$;

-- A cost typed on the page goes with its SKU: a new SKU that gets the same code later starts without one
create or replace function drop_sku_cost() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from cm3_cost_stack where sku = old.sku and source = sku_cost_page();
  return null;
end $$;
create or replace trigger trg_skus_drop_cost after delete on skus for each row execute function drop_sku_cost();

-- Access: nobody writes the cost table from the browser; the functions above, service_role and the SQL Editor do
revoke all on function sku_cost_page() from public;
revoke all on function sku_cost_complete(cm3_cost_stack, text) from public;
revoke all on function sku_cost_cm3(cm3_cost_stack) from public;
revoke all on function sku_cost_version(cm3_cost_stack) from public;
revoke all on function drop_sku_cost() from public;
revoke all on function sku_costs() from public;
revoke all on function save_sku_cost(text, jsonb, text) from public;
do $$ begin
  revoke insert, update, delete, truncate, references, trigger on cm3_cost_stack from anon, authenticated;
  revoke all on function sku_cost_page() from anon, authenticated;
  revoke all on function sku_cost_complete(cm3_cost_stack, text) from anon, authenticated;
  revoke all on function sku_cost_cm3(cm3_cost_stack) from anon, authenticated;
  revoke all on function sku_cost_version(cm3_cost_stack) from anon, authenticated;
  revoke all on function drop_sku_cost() from anon, authenticated;
  revoke all on function sku_costs() from anon;
  revoke all on function save_sku_cost(text, jsonb, text) from anon;
  grant execute on function sku_costs() to authenticated, service_role;
  grant execute on function save_sku_cost(text, jsonb, text) to authenticated, service_role;
end $$;
notify pgrst, 'reload schema';

-- check: false, true, false expected (the browser cannot write the cost table; signed-in users call the function, others not)
select has_table_privilege('authenticated', 'cm3_cost_stack', 'insert, update, delete') can_write,
       has_function_privilege('authenticated', 'save_sku_cost(text, jsonb, text)', 'execute') can_call,
       has_function_privilege('anon', 'save_sku_cost(text, jsonb, text)', 'execute') anon_can_call;
