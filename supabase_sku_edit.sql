-- ============================================================================
-- SKU & PIC tab (sku-list.html): who owns a SKU (skus.pic) and its lifecycle, changed on the page.
--   leader / manager: PIC of a whole Main PL and lifecycle of every SKU; pic: lifecycle of their own SKUs; everybody else: nothing.
-- The browser can only read skus; save_sku_changes() is the one way in from the page.
-- Run after supabase_auth.sql, supabase_home.sql (is_lead) and supabase_auto_ingest.sql (ingest_runs). Safe to re-run.
-- ============================================================================

-- Every change made on the page: to see who changed what, and to put an old value back
create table if not exists sku_changes (
  id              bigint generated always as identity primary key,
  changed_at      timestamptz not null default clock_timestamp(),
  sku             text not null,
  field           text not null check (field in ('pic', 'lifecycle')),
  old_value       text,
  new_value       text not null,
  changed_by      text,
  changed_by_name text
);
create index if not exists idx_sku_changes_sku on sku_changes(sku, id desc);
alter table sku_changes enable row level security;
drop policy if exists "lead read sku_changes" on sku_changes;
create policy "lead read sku_changes" on sku_changes for select to authenticated using ((select public.is_lead()));

-- What may be chosen. PIC: the active team list, or somebody who has a SKU. Lifecycle: the values in use now or
-- replaced on the page before, so the last SKU leaving a value does not take it out of the list.
create or replace function sku_choices() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'pics', (select coalesce(jsonb_agg(v order by v), '[]') from (
      select trim(pic_name) v from team_members where active and trim(pic_name) <> ''
      union select pic from skus where trim(pic) <> '') x),
    'lifecycles', (select coalesce(jsonb_agg(v order by v), '[]') from (
      select lifecycle v from skus where trim(lifecycle) <> ''
      union select old_value from sku_changes where field = 'lifecycle' and trim(old_value) <> '') x))
$$;

-- The PIC name of a caller with role pic, null for everybody else
create or replace function my_pic() returns text
language sql stable security definer set search_path = public as $$
  select nullif(trim(pic_name), '') from team_members t
  where t.active and t.role = 'pic' and member_email(t.username) = lower(auth.jwt() ->> 'email')
$$;

-- What the page reads, hidden SKUs included. 42501 for anybody who may not change anything
create or replace function sku_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_lead() and my_pic() is null then raise exception using errcode = '42501', message = 'Bạn không có quyền mở danh sách này.'; end if;
  return sku_choices() || jsonb_build_object('skus', (select coalesce(jsonb_agg(jsonb_build_object('sku', sku, 'name', product_name,
    'asin', asin, 'main_pl', main_pl, 'pic', pic, 'lifecycle', lifecycle) order by sku), '[]') from skus));
end $$;

-- p_changes: [{sku, field: 'pic' | 'lifecycle', from, to}], from = the value the page showed. All or nothing.
-- The PIC goes with the product line: a PIC change covers every SKU of its Main PL (those that already have that PIC may
-- be left out), so a line never ends up split.
-- Errors: 42501 not allowed, 22023 bad request, PT409 (HTTP 409) somebody changed one of them, or the line's SKUs, meanwhile.
create or replace function save_sku_changes(p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lead boolean := is_lead(); v_mine text := my_pic(); v_choices jsonb; v_bad record; v_email text := lower(auth.jwt() ->> 'email'); v_n int;
begin
  if not v_lead and v_mine is null then raise exception using errcode = '42501', message = 'Bạn không có quyền đổi PIC hoặc lifecycle.'; end if;
  if jsonb_typeof(p_changes) is distinct from 'array' or p_changes = '[]' then
    raise exception using errcode = '22023', message = 'Không có thay đổi nào để lưu.';
  end if;
  -- one save at a time on these SKUs; the values below are read after the wait
  perform 1 from skus s where s.sku in (select r.sku from jsonb_to_recordset(p_changes) r(sku text)) order by s.sku for update;

  select r.sku, r.field into v_bad from jsonb_to_recordset(p_changes) r(sku text, field text)
    where not exists (select 1 from skus s where s.sku = r.sku) or (r.field in ('pic', 'lifecycle')) is not true limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s không có trên dashboard, hoặc thay đổi không hợp lệ.', coalesce(v_bad.sku, '(trống)')); end if;
  select r.sku into v_bad from jsonb_to_recordset(p_changes) r(sku text, field text) group by r.sku, r.field having count(*) > 1 limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s lặp lại.', v_bad.sku); end if;

  if not v_lead then
    if exists (select 1 from jsonb_to_recordset(p_changes) r(field text) where r.field = 'pic') then
      raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager được đổi PIC.';
    end if;
    select s.sku into v_bad from jsonb_to_recordset(p_changes) r(sku text) join skus s on s.sku = r.sku where s.pic is distinct from v_mine limit 1;
    if found then raise exception using errcode = '42501', message = format('SKU %s không thuộc bạn.', v_bad.sku); end if;
  end if;

  v_choices := sku_choices();
  select r.sku, r."to" v into v_bad from jsonb_to_recordset(p_changes) r(sku text, field text, "to" text)
    where ((case r.field when 'pic' then v_choices -> 'pics' else v_choices -> 'lifecycles' end) ? r."to") is not true limit 1;
  if found then raise exception using errcode = '22023', message = format('SKU %s: giá trị "%s" không có trong danh sách.', v_bad.sku, coalesce(v_bad.v, '')); end if;

  select string_agg(distinct s.sku, ', ') skus into v_bad from jsonb_to_recordset(p_changes) r(sku text, field text, "from" text) join skus s on s.sku = r.sku
    where (case r.field when 'pic' then s.pic else s.lifecycle end) is distinct from r."from";
  if v_bad.skus is not null then raise exception using errcode = 'PT409', message = format('Vừa có người đổi: %s.', v_bad.skus); end if;

  -- the whole line: every SKU of a Main PL in the request ends up with the same PIC
  select s.main_pl into v_bad from jsonb_to_recordset(p_changes) r(sku text, field text, "to" text) join skus t on t.sku = r.sku join skus s on s.main_pl is not distinct from t.main_pl
    where r.field = 'pic' and coalesce((select x."to" from jsonb_to_recordset(p_changes) x(sku text, field text, "to" text) where x.sku = s.sku and x.field = 'pic'), s.pic) is distinct from r."to" limit 1;
  if found then raise exception using errcode = 'PT409', message = format('PIC phải đổi cho cả Product Line %s, danh sách SKU của line này không khớp.', coalesce(v_bad.main_pl, '(trống)')); end if;

  insert into sku_changes (sku, field, old_value, new_value, changed_by, changed_by_name)
  select r.sku, r.field, r."from", r."to", v_email, (select m.display_name from team_members m where member_email(m.username) = v_email limit 1)
  from jsonb_to_recordset(p_changes) r(sku text, field text, "from" text, "to" text) where r."to" is distinct from r."from";
  get diagnostics v_n = row_count;
  if v_n > 0 then
    update skus s set pic = coalesce(c.pic, s.pic), lifecycle = coalesce(c.lifecycle, s.lifecycle), updated_at = now()
    from (select r.sku, max(r."to") filter (where r.field = 'pic') pic, max(r."to") filter (where r.field = 'lifecycle') lifecycle
          from jsonb_to_recordset(p_changes) r(sku text, field text, "to" text) group by r.sku) c
    where s.sku = c.sku;
    -- the run log: its newest row is what makes every browser drop the rows it kept (BootCache, HomeCache, live race)
    insert into ingest_runs (ran_at, source, status, rows_in, rows_loaded, message)
    values (clock_timestamp(), 'sku: edit', 'ok', v_n, v_n, 'PIC / lifecycle');
  end if;
  return jsonb_build_object('saved', v_n);
end $$;

-- Access: signed-in users read skus; only the function above (or service_role / the SQL Editor) writes
revoke all on function sku_choices() from public;
revoke all on function my_pic() from public;
revoke all on function sku_list() from public;
revoke all on function save_sku_changes(jsonb) from public;
do $$ begin
  revoke insert, update, delete, truncate, references, trigger on skus from anon, authenticated;
  revoke all on sku_changes from anon, authenticated;
  grant select on sku_changes to authenticated;
  grant all on sku_changes to service_role;
  revoke all on function sku_choices() from anon, authenticated;
  revoke all on function my_pic() from anon, authenticated;
  revoke all on function sku_list() from anon;
  revoke all on function save_sku_changes(jsonb) from anon;
  grant execute on function sku_list() to authenticated, service_role;
  grant execute on function save_sku_changes(jsonb) to authenticated, service_role;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, false expected (the browser reads skus and cannot write it)
select has_table_privilege('authenticated', 'skus', 'select') can_read, has_table_privilege('authenticated', 'skus', 'update') can_update,
       has_table_privilege('authenticated', 'skus', 'insert') can_insert;
