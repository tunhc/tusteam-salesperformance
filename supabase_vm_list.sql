-- ============================================================================
-- VM deal page (vm-deal.html): the monthly list of ASINs to ask the VM a deal for. Safe to re-run.
--   vm_lists        one row per month that has been opened
--   open_vm_list()  opens a month, leader / manager only
-- Which SKUs are on the list is not stored: the page works it out from stock, arrivals and sales (vm-list.js).
-- Run AFTER supabase_auth.sql, supabase_guest.sql and supabase_home.sql (is_lead).
-- The browser reads vm_lists and cannot write it, whatever the role.
-- Tests: tests/vm-list.test.sql (test database only).
-- ============================================================================
create table if not exists vm_lists (
  month          date primary key check (extract(day from month) = 1),
  status         text not null default 'open' check (status in ('open')),
  opened_at      timestamptz not null default now(),
  opened_by      text not null,      -- email; not readable from the browser
  opened_by_name text
);
alter table vm_lists enable row level security;
drop policy if exists "member read vm_lists" on vm_lists;
create policy "member read vm_lists" on vm_lists for select to authenticated using ((select public.is_member()));
do $$ begin
  grant select (month, status, opened_at, opened_by_name) on vm_lists to ai_reader;
  drop policy if exists "ai_reader read vm_lists" on vm_lists;
  create policy "ai_reader read vm_lists" on vm_lists for select to ai_reader using (true);
exception when undefined_object then null; end $$;

-- p_month = the first day of the month. Months go by US Pacific, like the days a deal runs.
-- Errors: 42501 not allowed, 22023 not a month or a past one, PT409 (HTTP 409) the month has a list already.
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
  insert into vm_lists (month, opened_by, opened_by_name)
  values (p_month, v_email, (select max(m.display_name) from team_members m where member_email(m.username) = v_email))
  on conflict (month) do nothing returning * into v_row;
  if v_row.month is null then
    raise exception using errcode = 'PT409', message = format('Tháng %s đã có danh sách.', to_char(p_month, 'MM/YYYY'));
  end if;
  return jsonb_build_object('month', v_row.month, 'status', v_row.status, 'opened_at', v_row.opened_at, 'opened_by_name', v_row.opened_by_name);
end $$;

revoke all on function open_vm_list(date) from public;
do $$ begin
  revoke all on vm_lists from anon, authenticated;
  grant select (month, status, opened_at, opened_by_name) on vm_lists to authenticated;
  grant all on vm_lists to service_role;
  revoke all on function open_vm_list(date) from anon;
  grant execute on function open_vm_list(date) to authenticated, service_role;
end $$;
notify pgrst, 'reload schema';

-- check: true, false, false expected (the browser reads the lists and cannot write them)
select has_column_privilege('authenticated', 'vm_lists', 'month', 'select') can_read, has_table_privilege('authenticated', 'vm_lists', 'insert') can_insert,
       has_table_privilege('authenticated', 'vm_lists', 'update') can_update;
