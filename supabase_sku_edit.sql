-- ============================================================================
-- Chỉnh PIC, Chỉnh SKU (pic-list.html, sku-list.html): the SKU list, changed on the page or with a CSV file.
--   leader / manager: every field of a SKU, new SKUs, product lines (a product line = the SKUs that carry its name in
--   skus.main_pl); pic: lifecycle of their own SKUs; everybody else: nothing.
-- The browser can only read skus; save_sku_changes() is the one way in from the page.
-- Run after supabase_schema_v2.sql, supabase_auth.sql, supabase_home.sql (is_lead) and supabase_auto_ingest.sql
-- (ingest_runs). Safe to re-run.
-- ============================================================================

-- Every change made on the page: to see who changed what, and to put an old value back.
-- field = the column of skus, or 'new' / 'deleted' with the whole row as text
create table if not exists sku_changes (
  id              bigint generated always as identity primary key,
  changed_at      timestamptz not null default clock_timestamp(),
  sku             text not null,
  field           text not null,
  old_value       text,
  new_value       text,
  changed_by      text,
  changed_by_name text
);
alter table sku_changes drop constraint if exists sku_changes_field_check;
alter table sku_changes alter column new_value drop not null;
create index if not exists idx_sku_changes_sku on sku_changes(sku, id desc);
alter table sku_changes enable row level security;
drop policy if exists "lead read sku_changes" on sku_changes;
create policy "lead read sku_changes" on sku_changes for select to authenticated using ((select public.is_lead()));

-- What may be chosen. PIC: the active team list, or somebody who has a SKU. Lifecycle: the five of the handbook
-- (product-lifecycle.html), then the older values in use now or replaced on the page before.
create or replace function sku_choices() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'pics', (select coalesce(jsonb_agg(v order by v), '[]') from (
      select trim(pic_name) v from team_members where active and trim(pic_name) <> ''
      union select pic from skus where trim(pic) <> '') x),
    'lifecycles', (select jsonb_agg(v order by n, v) from (select v, min(n) n from (
      select v, n from unnest(array['NPD', 'Normal', 'Decline', 'Withdrawal', 'Obsoleted']) with ordinality a(v, n)
      union all select lifecycle, 9 from skus where trim(lifecycle) <> ''
      union all select old_value, 9 from sku_changes where field = 'lifecycle' and trim(old_value) <> '') x group by v) y))
$$;

-- The PIC name of a caller with role pic, null for everybody else
create or replace function my_pic() returns text
language sql stable security definer set search_path = public as $$
  select nullif(trim(pic_name), '') from team_members t
  where t.active and t.role = 'pic' and member_email(t.username) = lower(auth.jwt() ->> 'email')
$$;

-- Does a SKU have a history (sales, a target, a locked week) or is it in use on another page? Then it can be hidden, never deleted.
-- The tables of the other pages may not exist yet: each has its own block behind to_regclass, so this file can run before theirs.
create or replace function sku_used(p_sku text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from sales_daily where sku = p_sku) or exists (select 1 from sales_hourly where sku = p_sku)
    or exists (select 1 from targets_monthly where sku = p_sku) or exists (select 1 from targets_weekly where sku = p_sku)
    or exists (select 1 from review_snapshot where sku = p_sku) or exists (select 1 from review_week_targets where sku = p_sku) then return true; end if;
  -- VM quotes (supabase_vm_quote.sql): the VM quoted it, or another SKU with its ASIN
  if to_regclass('public.vm_deal_asins') is not null then
    if exists (select 1 from vm_deal_asins where sku = p_sku or asin = (select vm_asin(asin) from skus where sku = p_sku)) then return true; end if;
  end if;
  -- VM deal (supabase_vm_list.sql): somebody added, removed or dated it, or it was on a closed list. A SKU that an open list only
  -- suggests is not stored; without sales that takes 20 units in stock (MIN_IDLE in vm-list.js)
  if to_regclass('public.vm_list_items') is not null and to_regclass('public.vm_list_lines') is not null then
    if exists (select 1 from vm_list_items where sku = p_sku) or exists (select 1 from vm_list_lines where sku = p_sku)
      or (exists (select 1 from vm_lists where status = 'open')
        and coalesce((select greatest(inv_y4a, 0) from inventory_sellable where country = 'USA' and sku = p_sku), 0)
          + greatest((select inv_amz from inventory_sellable where country = 'USA' and sku = p_sku), (select sum(sellable_on_hand_units) from amz_inventory_asin where country = 'USA' and sku = p_sku), 0) >= 20)
      then return true; end if;
  end if;
  -- Kế hoạch deal (supabase_deal_plan.sql): it has a deal, a removed one too
  if to_regclass('public.deal_plan') is not null then
    if exists (select 1 from deal_plan where sku = p_sku) then return true; end if;
  end if;
  return false;
end $$;

-- What the page reads, hidden SKUs included. 42501 for anybody who may not change anything
create or replace function sku_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_lead() and my_pic() is null then raise exception using errcode = '42501', message = 'Bạn không có quyền mở danh sách này.'; end if;
  return sku_choices() || jsonb_build_object('skus', (select coalesce(jsonb_agg(jsonb_build_object('sku', sku, 'product_name', product_name,
    'asin', asin, 'main_pl', main_pl, 'sub_pl', sub_pl, 'category', category, 'pic', pic, 'lifecycle', lifecycle, 'selling_type', selling_type,
    'channel', channel, 'rrp', rrp, 'used', sku_used(sku)) order by sku), '[]') from skus));
end $$;

-- Is this a value the column may hold? Null = yes, else what is wrong
create or replace function sku_bad_value(p_field text, p_value text, p_choices jsonb) returns text
language sql immutable set search_path = public as $$
  select case
    when p_field not in ('product_name', 'asin', 'main_pl', 'sub_pl', 'category', 'pic', 'lifecycle', 'selling_type', 'channel', 'rrp') or p_field is null then 'không có trường này'
    when p_value is null then case when p_field in ('product_name', 'asin', 'main_pl', 'pic', 'lifecycle') then 'không được để trống' end
    when p_value = '' or p_value <> trim(p_value) or length(p_value) > 200 then 'giá trị không hợp lệ'
    when p_field = 'pic' and not (p_choices -> 'pics') ? p_value then format('PIC "%s" không có trong danh sách', p_value)
    when p_field = 'lifecycle' and not (p_choices -> 'lifecycles') ? p_value then format('lifecycle "%s" không có trong danh sách', p_value)
    when p_field = 'asin' and p_value !~ '^[A-Z0-9]{10}$' then format('ASIN "%s" phải có 10 chữ hoặc số', p_value)
    when p_field = 'rrp' and p_value !~ '^\d{1,6}(\.\d{1,4})?$' then format('RRP "%s" không phải số', p_value)
  end
$$;

-- p_changes: [{sku, field, from, to}], from = the value the page showed, to null = cleared
-- p_new:     [{sku, product_name, asin, main_pl, pic, sub_pl, category, lifecycle, selling_type, channel, rrp}], the first five needed
-- p_delete:  [sku], only SKUs that sku_used() does not know
-- All or nothing. A product line has one PIC: a PIC change covers every SKU of its Main PL, and a SKU that joins a line has
-- the PIC of that line. When all SKUs of a line move to one other name (rename or merge), its weekly reviews, actions
-- and diary go with them.
-- Errors: 42501 not allowed, 22023 bad request, PT409 (HTTP 409) somebody changed one of them, or the line's SKUs, meanwhile.
drop function if exists save_sku_changes(jsonb);
create or replace function save_sku_changes(p_changes jsonb, p_new jsonb default '[]', p_delete jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead boolean := is_lead(); v_mine text := my_pic(); v_choices jsonb; v_bad record; v_email text := lower(auth.jwt() ->> 'email'); v_name text;
  v_ch jsonb := coalesce(p_changes, '[]'); v_new jsonb := coalesce(p_new, '[]'); v_del jsonb := coalesce(p_delete, '[]'); v_before jsonb; v_pic_lines text[]; v_lines text[]; v_n int;
begin
  if not v_lead and v_mine is null then raise exception using errcode = '42501', message = 'Bạn không có quyền đổi danh sách SKU.'; end if;
  if jsonb_typeof(v_ch) <> 'array' or jsonb_typeof(v_new) <> 'array' or jsonb_typeof(v_del) <> 'array' or (v_ch = '[]' and v_new = '[]' and v_del = '[]') then
    raise exception using errcode = '22023', message = 'Không có thay đổi nào để lưu.';
  end if;
  if not v_lead and (v_new <> '[]' or v_del <> '[]' or exists (select 1 from jsonb_to_recordset(v_ch) r(field text) where r.field is distinct from 'lifecycle')) then
    raise exception using errcode = '42501', message = 'PIC chỉ đổi được lifecycle. Các thay đổi khác cần leader hoặc manager.';
  end if;
  -- one save at a time: the line rules look at SKUs outside the request too
  perform pg_advisory_xact_lock(hashtext('save_sku_changes'));
  perform 1 from skus s where s.sku in (select r.sku from jsonb_to_recordset(v_ch) r(sku text) union select jsonb_array_elements_text(v_del)) order by s.sku for update;
  v_choices := sku_choices();

  -- the request itself
  select r.sku into v_bad from (select x.sku, x.field from jsonb_to_recordset(v_ch) x(sku text, field text)
    union all select x.sku, '+' from jsonb_to_recordset(v_new) x(sku text) union all select x, '+' from jsonb_array_elements_text(v_del) x) r group by r.sku, r.field having count(*) > 1 limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s lặp lại.', v_bad.sku); end if;
  select r.sku, sku_bad_value(r.field, r."to", v_choices) why into v_bad from jsonb_to_recordset(v_ch) r(sku text, field text, "to" text) where sku_bad_value(r.field, r."to", v_choices) is not null limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s: %s.', coalesce(v_bad.sku, '(trống)'), v_bad.why); end if;
  select r ->> 'sku' sku, case when (r ->> 'sku' ~ '^[0-9A-Z]{4}$') is not true then 'mã SKU phải có 4 chữ hoặc số' else sku_bad_value(f, r ->> f, v_choices) end why into v_bad
    from jsonb_array_elements(v_new) r, unnest(array['product_name', 'asin', 'main_pl', 'sub_pl', 'category', 'pic', 'lifecycle', 'selling_type', 'channel', 'rrp']) f
    where (r ->> 'sku' ~ '^[0-9A-Z]{4}$') is not true or (sku_bad_value(f, r ->> f, v_choices) is not null and not (f = 'lifecycle' and r ->> f is null)) limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU mới %s: %s.', coalesce(v_bad.sku, '(trống)'), v_bad.why); end if;

  -- against what the database holds now
  if not v_lead then
    select r.sku into v_bad from jsonb_to_recordset(v_ch) r(sku text) join skus s on s.sku = r.sku where s.pic is distinct from v_mine limit 1;
    if found then raise exception using errcode = '42501', message = format('SKU %s không thuộc bạn.', v_bad.sku); end if;
  end if;
  select x.sku into v_bad from (select r.sku from jsonb_to_recordset(v_ch) r(sku text) union select jsonb_array_elements_text(v_del)) x where not exists (select 1 from skus s where s.sku = x.sku) limit 1;
  if found then raise exception using errcode = 'PT409', message = format('SKU %s không có trên dashboard.', coalesce(v_bad.sku, '(trống)')); end if;
  select s.sku into v_bad from jsonb_to_recordset(v_new) r(sku text) join skus s on s.sku = r.sku limit 1;
  if found then raise exception using errcode = 'PT409', message = format('SKU %s đã có trên dashboard.', v_bad.sku); end if;
  select string_agg(distinct s.sku, ', ') skus into v_bad from jsonb_to_recordset(v_ch) r(sku text, field text, "from" text) join skus s on s.sku = r.sku
    where case r.field when 'rrp' then s.rrp is distinct from r."from"::numeric else to_jsonb(s) ->> r.field is distinct from r."from" end;
  if v_bad.skus is not null then raise exception using errcode = 'PT409', message = format('Vừa có người đổi: %s.', v_bad.skus); end if;
  select x into v_bad from jsonb_array_elements_text(v_del) x where sku_used(x) limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s đã có số bán, target, deal hoặc đang nằm trong danh sách VM nên không xóa được. Chuyển lifecycle sang Inactived để ẩn.', v_bad.x); end if;

  select coalesce(jsonb_object_agg(l, n), '{}') into v_before from (select coalesce(main_pl, '') l, count(distinct coalesce(pic, '')) n from skus group by 1) x;
  select max(m.display_name) into v_name from team_members m where member_email(m.username) = v_email;

  insert into sku_changes (sku, field, old_value, new_value, changed_by, changed_by_name)
  select r.sku, r.field, r."from", r."to", v_email, v_name from jsonb_to_recordset(v_ch) r(sku text, field text, "from" text, "to" text) where r."to" is distinct from r."from"
  union all select r ->> 'sku', 'new', null, r::text, v_email, v_name from jsonb_array_elements(v_new) r
  union all select s.sku, 'deleted', to_jsonb(s)::text, null, v_email, v_name from skus s where s.sku in (select jsonb_array_elements_text(v_del));
  get diagnostics v_n = row_count;
  if v_n = 0 then return jsonb_build_object('saved', 0); end if;

  delete from skus where sku in (select jsonb_array_elements_text(v_del));
  update skus s set
      product_name = case when c.v ? 'product_name' then c.v ->> 'product_name' else s.product_name end,
      asin         = case when c.v ? 'asin'         then c.v ->> 'asin'         else s.asin end,
      main_pl      = case when c.v ? 'main_pl'      then c.v ->> 'main_pl'      else s.main_pl end,
      sub_pl       = case when c.v ? 'sub_pl'       then c.v ->> 'sub_pl'       else s.sub_pl end,
      category     = case when c.v ? 'category'     then c.v ->> 'category'     else s.category end,
      pic          = case when c.v ? 'pic'          then c.v ->> 'pic'          else s.pic end,
      lifecycle    = case when c.v ? 'lifecycle'    then c.v ->> 'lifecycle'    else s.lifecycle end,
      selling_type = case when c.v ? 'selling_type' then c.v ->> 'selling_type' else s.selling_type end,
      channel      = case when c.v ? 'channel'      then c.v ->> 'channel'      else s.channel end,
      rrp          = case when c.v ? 'rrp'          then (c.v ->> 'rrp')::numeric else s.rrp end,
      updated_at = now()
    from (select r.sku, jsonb_object_agg(r.field, r."to") v from jsonb_to_recordset(v_ch) r(sku text, field text, "to" text) group by r.sku) c
    where s.sku = c.sku;
  insert into skus (sku, product_name, asin, main_pl, sub_pl, category, pic, lifecycle, selling_type, channel, rrp)
  select sku, product_name, asin, main_pl, sub_pl, category, pic, lifecycle, selling_type, channel, coalesce(rrp, 0)
  from jsonb_to_recordset(v_new) r(sku text, product_name text, asin text, main_pl text, sub_pl text, category text, pic text, lifecycle text, selling_type text, channel text, rrp numeric);

  -- the result: one ASIN per SKU, one spelling per line, one PIC per line (a line that had more may stay as it was)
  select string_agg(s.sku, ', ' order by s.sku) skus, s.asin into v_bad from skus s where s.asin in (select r."to" from jsonb_to_recordset(v_ch) r(field text, "to" text) where r.field = 'asin'
    union select r.asin from jsonb_to_recordset(v_new) r(asin text)) group by s.asin having count(*) > 1 limit 1;
  if found then raise exception using errcode = '22023', message = format('ASIN %s đang dùng cho nhiều SKU: %s.', v_bad.asin, v_bad.skus); end if;
  select array_agg(distinct coalesce(s.main_pl, '')) filter (where r.field = 'pic' and r."to" is distinct from r."from"), array_agg(distinct coalesce(s.main_pl, '')) into v_pic_lines, v_lines
    from skus s left join jsonb_to_recordset(v_ch) r(sku text, field text, "from" text, "to" text) on r.sku = s.sku and r.field in ('pic', 'main_pl')
    where r.sku is not null or s.sku in (select x.sku from jsonb_to_recordset(v_new) x(sku text));
  select min(main_pl) a, max(main_pl) b into v_bad from skus where lower(main_pl) in (select lower(x) from unnest(v_lines) x) group by lower(main_pl) having count(distinct main_pl) > 1 limit 1;
  if found then raise exception using errcode = '22023', message = format('Product Line "%s" và "%s" chỉ khác chữ hoa / thường.', v_bad.a, v_bad.b); end if;
  select coalesce(main_pl, '') pl into v_bad from skus where coalesce(main_pl, '') = any (v_lines) group by 1
    having count(distinct coalesce(pic, '')) > case when coalesce(main_pl, '') = any (coalesce(v_pic_lines, '{}')) then 1 else greatest(1, coalesce((v_before ->> coalesce(main_pl, ''))::int, 1)) end limit 1;
  if found then raise exception using errcode = 'PT409', message = format('Product Line %s sẽ có nhiều PIC. Mỗi line chỉ có một PIC, danh sách SKU của line này không khớp.', coalesce(nullif(v_bad.pl, ''), '(trống)')); end if;

  -- a line that is gone, all of it to one other name: what the team wrote about it goes along. The triggers are off so
  -- that the old reviews do not turn "late" and get no new version.
  for v_bad in select r."from" old_pl, min(r."to") new_pl from jsonb_to_recordset(v_ch) r(field text, "from" text, "to" text)
    where r.field = 'main_pl' and r."from" is not null and not exists (select 1 from skus s where s.main_pl = r."from") group by 1 having count(distinct r."to") = 1 loop
    alter table weekly_reviews disable trigger user;
    update weekly_reviews w set main_pl = v_bad.new_pl where w.main_pl = v_bad.old_pl
      and not exists (select 1 from weekly_reviews o where o.week_start = w.week_start and o.main_pl = v_bad.new_pl);   -- merged: a week reviewed under both keeps the other line's
    alter table weekly_reviews enable trigger user;
    update weekly_review_versions set main_pl = v_bad.new_pl where main_pl = v_bad.old_pl;
    update review_actions set main_pl = v_bad.new_pl where main_pl = v_bad.old_pl;
    update diary_entries set main_pl = v_bad.new_pl where main_pl = v_bad.old_pl;
  end loop;

  -- the run log: its newest row is what makes every browser drop the rows it kept (BootCache, HomeCache, live race)
  insert into ingest_runs (ran_at, source, status, rows_in, rows_loaded, message)
  values (clock_timestamp(), 'sku: edit', 'ok', v_n, v_n, 'SKU / PIC / lifecycle');
  return jsonb_build_object('saved', v_n);
end $$;

-- Access: signed-in users read skus; only the function above (or service_role / the SQL Editor) writes
revoke all on function sku_choices() from public;
revoke all on function my_pic() from public;
revoke all on function sku_used(text) from public;
revoke all on function sku_bad_value(text, text, jsonb) from public;
revoke all on function sku_list() from public;
revoke all on function save_sku_changes(jsonb, jsonb, jsonb) from public;
do $$ begin
  revoke insert, update, delete, truncate, references, trigger on skus from anon, authenticated;
  revoke all on sku_changes from anon, authenticated;
  grant select on sku_changes to authenticated;
  grant all on sku_changes to service_role;
  revoke all on function sku_choices() from anon, authenticated;
  revoke all on function my_pic() from anon, authenticated;
  revoke all on function sku_used(text) from anon, authenticated;
  revoke all on function sku_bad_value(text, text, jsonb) from anon, authenticated;
  revoke all on function sku_list() from anon;
  revoke all on function save_sku_changes(jsonb, jsonb, jsonb) from anon;
  grant execute on function sku_list() to authenticated, service_role;
  grant execute on function save_sku_changes(jsonb, jsonb, jsonb) to authenticated, service_role;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, false expected (the browser reads skus and cannot write it)
select has_table_privilege('authenticated', 'skus', 'select') can_read, has_table_privilege('authenticated', 'skus', 'update') can_update,
       has_table_privilege('authenticated', 'skus', 'insert') can_insert;
