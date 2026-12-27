-- ============================================================================
-- The uplift factors behind the expected units of every deal (Kế hoạch deal, VM deal, the lock of a month): one table by deal type, one by discount.
-- Safe to re-run: the starting factors are written only when there are none yet, so what a leader changed stays.
--   uplift_factor_sets        every set of factors there ever was, the newest is the one in use. Read by everybody who can sign in, written by the two functions only
--   save_uplift_factors()     leader / manager: other factors in one of the two tables, with the reason
--   restore_uplift_factors()  leader / manager: an old set is used again, written as a new one
--   uplift_models             the formulas learned from the deals of the past, one row per monthly run (supabase_uplift_monthly.sql, Edge Function uplift-monthly); a run changes
--                             nothing by itself. Read by everybody who can sign in, written by the service role only
--   use_uplift_model()        leader / manager: a formula is used from now on, or none again (the two tables): a new set too. The newest set says what is in use: model_id null = its two tables
-- A row is never changed or deleted: what a change replaced is the row before it. Nothing here touches a deal: each keeps the two factors and the units it was saved with.
-- The page reads the newest set (DealCalc.factors in deal-calc.js) and does the sum; without this table it works out no units and saves no new deal.
-- Run AFTER supabase_auth.sql, supabase_guest.sql, supabase_home.sql (is_lead) and supabase_deal_plan.sql (deal_user_name), and BEFORE the page that reads it is pushed.
-- Errors: 42501 not allowed, 22023 wrong input, PT409 (HTTP 409) somebody changed the factors since the page read them.
-- Tests: tests/uplift-factors.test.sql (test database only).
-- ============================================================================

create table if not exists uplift_factor_sets (
  id              bigint generated always as identity primary key,
  type            jsonb not null,                -- {"Best Deal": 1.25, …}: every deal type
  discount        jsonb not null,                -- {"0": 1.05, "10": 1.1, …}: from this % off on; "0" = less than 10%. At or above the selling price it is always 1
  changed         text not null check (changed in ('start', 'type', 'discount', 'restore')),
  restored_id     bigint references uplift_factor_sets(id),   -- the old set that was used again
  reason          text,
  changed_at      timestamptz not null default clock_timestamp(),
  changed_by      text,                          -- email; not readable from the browser. Null = the starting factors
  changed_by_name text,
  check (changed = 'start' or (reason is not null and changed_by is not null))
);
-- model: {start, coef, pl, sku, n, range} as supabase/functions/_shared/uplift_engine.mjs learned it. scores: how right it was month by month, against the two tables
create table if not exists uplift_models (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default clock_timestamp(),
  sales_from date not null,                      -- the days it learned from
  sales_to   date not null check (sales_to > sales_from),
  deals      int not null check (deals > 0),
  skus       int not null check (skus > 0),
  model      jsonb not null check (jsonb_typeof(model) = 'object' and model ? 'start' and jsonb_typeof(model -> 'coef') = 'object'),
  scores     jsonb not null check (jsonb_typeof(scores) = 'object')
);
alter table uplift_factor_sets add column if not exists model_id bigint references uplift_models(id);
alter table uplift_factor_sets drop constraint if exists uplift_factor_sets_changed_check;
alter table uplift_factor_sets add constraint uplift_factor_sets_changed_check check (changed in ('start', 'type', 'discount', 'restore', 'model', 'tables'));
-- the factors of the BRD, as they were in deal-calc.js
insert into uplift_factor_sets (type, discount, changed)
select '{"Price Discount": 1, "Coupon": 1.15, "VPC": 1.15, "VM Deal": 1.2, "PED": 1.2, "Best Deal": 1.25, "Lightning Deal": 1.5}', '{"0": 1.05, "10": 1.1, "20": 1.3, "30": 1.5, "40": 2.5}', 'start'
where not exists (select 1 from uplift_factor_sets);

-- The parts are not security definer: they work inside the two functions that are, and a direct call has no right to the table.
-- What is wrong with the factors of one table, null = nothing. p_now: that table as it is, p_other: the other one
create or replace function uplift_bad_factors(p_new jsonb, p_now jsonb, p_other jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare k text; v jsonb; n numeric;
begin
  if jsonb_typeof(p_new) is distinct from 'object' then return 'Yêu cầu không hợp lệ'; end if;
  if exists (select 1 from jsonb_object_keys(p_new) x where x in (select jsonb_object_keys(p_other)) or x in ('type', 'discount')) then return 'Mỗi lần chỉ đổi được một bảng hệ số'; end if;
  if not (p_new ?& array(select jsonb_object_keys(p_now)) and p_now ?& array(select jsonb_object_keys(p_new))) then return 'Bảng hệ số chưa đủ dòng hoặc có dòng lạ'; end if;
  for k, v in select * from jsonb_each(p_new) loop
    if jsonb_typeof(v) <> 'number' then return format('Hệ số "%s": phải là số', k); end if;
    n := v::text::numeric;
    if n < 0.5 or n > 5 then return format('Hệ số "%s": phải từ 0.5 đến 5', k); end if;
    if n <> round(n, 2) then return format('Hệ số "%s": tối đa 2 số lẻ', k); end if;
  end loop;
  return null;
end $$;

-- The newest set, when the caller may change it and it is still the one the page showed. One change at a time: a second one waits here and is then refused
create or replace function uplift_for_change(p_id bigint) returns uplift_factor_sets
language plpgsql set search_path = public as $$
declare v uplift_factor_sets;
begin
  if not is_lead() then raise exception using errcode = '42501', message = 'Chỉ leader hoặc manager đổi được hệ số uplift.'; end if;
  lock table uplift_factor_sets in share row exclusive mode;
  select * into v from uplift_factor_sets order by id desc limit 1;
  if v.id is distinct from p_id then raise exception using errcode = 'PT409', message = format('Hệ số vừa được %s đổi.', coalesce(v.changed_by_name, 'người khác')); end if;
  return v;
end $$;

create or replace function uplift_reason(p_reason text) returns text language plpgsql immutable set search_path = public as $$
declare v text := nullif(btrim(p_reason, E' \t\r\n'), '');
begin
  if v is null then raise exception using errcode = '22023', message = 'Lý do: cần ghi vì sao đổi hệ số.'; end if;
  if length(v) > 2000 then raise exception using errcode = '22023', message = 'Lý do: quá dài, tối đa 2000 ký tự.'; end if;
  return v;
end $$;

-- p_id = the set the page showed; p_table: 'type' or 'discount'; p_factors: every line of that table, {"Best Deal": 1.1, …}. → the new set
create or replace function save_uplift_factors(p_id bigint, p_table text, p_factors jsonb, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uplift_factor_sets := uplift_for_change(p_id); v_new uplift_factor_sets := v; v_bad text;
begin
  if v.model_id is not null then raise exception using errcode = '22023', message = 'Đang dùng công thức mới, không phải hai bảng hệ số. Quay lại hai bảng trước rồi mới đổi được hệ số.'; end if;
  if (p_table in ('type', 'discount')) is not true then raise exception using errcode = '22023', message = 'Mỗi lần chỉ đổi được một bảng hệ số.'; end if;
  v_bad := case p_table when 'type' then uplift_bad_factors(p_factors, v.type, v.discount) else uplift_bad_factors(p_factors, v.discount, v.type) end;
  if v_bad is not null then raise exception using errcode = '22023', message = v_bad || '.'; end if;
  if p_table = 'type' then v_new.type := p_factors; else v_new.discount := p_factors; end if;
  if (v_new.type, v_new.discount) = (v.type, v.discount) then raise exception using errcode = '22023', message = 'Chưa đổi hệ số nào.'; end if;
  insert into uplift_factor_sets (type, discount, changed, reason, changed_by, changed_by_name)
  values (v_new.type, v_new.discount, p_table, uplift_reason(p_reason), lower(auth.jwt() ->> 'email'), deal_user_name()) returning * into v_new;
  return to_jsonb(v_new) - 'changed_by';
end $$;

-- p_old = the set to use again, both tables as they were then: they belonged together. → the new set
create or replace function restore_uplift_factors(p_id bigint, p_old bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uplift_factor_sets := uplift_for_change(p_id); v_old uplift_factor_sets; v_new uplift_factor_sets;
begin
  select * into v_old from uplift_factor_sets where id = p_old;
  if not found then raise exception using errcode = '22023', message = 'Không có bộ hệ số này.'; end if;
  if (v_old.type, v_old.discount) = (v.type, v.discount) and v_old.model_id is not distinct from v.model_id then raise exception using errcode = '22023', message = 'Bộ này giống bộ đang dùng.'; end if;
  insert into uplift_factor_sets (type, discount, model_id, changed, restored_id, reason, changed_by, changed_by_name)
  values (v_old.type, v_old.discount, v_old.model_id, 'restore', v_old.id, uplift_reason(p_reason), lower(auth.jwt() ->> 'email'), deal_user_name()) returning * into v_new;
  return to_jsonb(v_new) - 'changed_by';
end $$;

-- p_id = the set the page showed; p_model: the formula to use from now on, null = the two tables again, as they are. → the new set
create or replace function use_uplift_model(p_id bigint, p_model bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uplift_factor_sets := uplift_for_change(p_id); v_new uplift_factor_sets;
begin
  if p_model is not null and not exists (select 1 from uplift_models where id = p_model) then raise exception using errcode = '22023', message = 'Không có công thức này.'; end if;
  if p_model is not distinct from v.model_id then raise exception using errcode = '22023', message = case when p_model is null then 'Đang dùng hai bảng hệ số rồi.' else 'Đang dùng công thức này rồi.' end; end if;
  insert into uplift_factor_sets (type, discount, model_id, changed, reason, changed_by, changed_by_name)
  values (v.type, v.discount, p_model, case when p_model is null then 'tables' else 'model' end, uplift_reason(p_reason), lower(auth.jwt() ->> 'email'), deal_user_name()) returning * into v_new;
  return to_jsonb(v_new) - 'changed_by';
end $$;

-- Access: members and guests read, without the emails; nobody writes the tables from the browser
alter table uplift_models enable row level security;
drop policy if exists "member read uplift_models" on uplift_models;
create policy "member read uplift_models" on uplift_models for select to authenticated using ((select public.is_member()));
revoke all on uplift_models from anon, authenticated;
grant select on uplift_models to authenticated;
grant all on uplift_models to service_role;
alter table uplift_factor_sets enable row level security;
drop policy if exists "member read uplift_factor_sets" on uplift_factor_sets;
create policy "member read uplift_factor_sets" on uplift_factor_sets for select to authenticated using ((select public.is_member()));
revoke all on uplift_factor_sets from anon, authenticated;
grant select (id, type, discount, model_id, changed, restored_id, reason, changed_at, changed_by_name) on uplift_factor_sets to authenticated;
grant all on uplift_factor_sets to service_role;
do $$
declare f text;
begin
  if exists (select 1 from pg_roles where rolname = 'ai_reader') then
    grant select (id, type, discount, model_id, changed, restored_id, reason, changed_at, changed_by_name) on uplift_factor_sets to ai_reader;
    grant select on uplift_models to ai_reader;
    drop policy if exists "ai_reader read uplift_models" on uplift_models;
    create policy "ai_reader read uplift_models" on uplift_models for select to ai_reader using (true);
    drop policy if exists "ai_reader read uplift_factor_sets" on uplift_factor_sets;
    create policy "ai_reader read uplift_factor_sets" on uplift_factor_sets for select to ai_reader using (true);
  end if;
  foreach f in array array['uplift_bad_factors(jsonb, jsonb, jsonb)', 'uplift_for_change(bigint)', 'uplift_reason(text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['save_uplift_factors(bigint, text, jsonb, text)', 'restore_uplift_factors(bigint, bigint, text)', 'use_uplift_model(bigint, bigint, text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
notify pgrst, 'reload schema';

-- check: one set at least, true, false, false, false expected
select (select count(*) from uplift_factor_sets) sets, has_column_privilege('authenticated', 'uplift_factor_sets', 'type', 'select') can_read, has_table_privilege('authenticated', 'uplift_factor_sets', 'insert, update, delete') can_write,
       has_table_privilege('authenticated', 'uplift_models', 'insert, update, delete') can_write_models,
       has_function_privilege('anon', 'save_uplift_factors(bigint, text, jsonb, text)', 'execute') anon_can_call;
