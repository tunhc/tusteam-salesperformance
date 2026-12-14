-- =====================================================================
-- supabase_auth.sql — only company Microsoft 365 accounts can use the dashboard
--
-- Run in the Supabase SQL Editor, in two parts (see LOGIN_SETUP.md):
--   PART A  — safe any time: allowed domains, helper functions, team_members,
--             and a trigger that refuses any sign-up whose email is not a
--             company address. Nothing changes for the current site.
--   PART B  — the lock-down: run ONLY after the login screen is live on
--             GitHub Pages and you have logged in once yourself. Turns every
--             "public …" policy into "company …" (logged-in company users),
--             and takes all access away from the anon key.
--
-- Safe to re-run. Re-run PART B after re-running any older supabase_*.sql
-- file, because those recreate the old "public …" policies.
-- =====================================================================


-- ============================ PART A =================================

-- 1. Email domains allowed to log in. CHECK THIS VALUE: it must be the part
--    after @ in your work email. Add more rows for sister domains.
create table if not exists allowed_email_domains (domain text primary key);
insert into allowed_email_domains (domain) values ('yes4all.com') on conflict do nothing;
alter table allowed_email_domains enable row level security;   -- no policies: not readable from the browser

create or replace function is_company_email(e text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(exists(select 1 from allowed_email_domains
                         where domain = lower(split_part(coalesce(e, ''), '@', 2))), false)
$$;

-- true when the caller's login token carries a company email
create or replace function is_company_user() returns boolean
language sql stable security definer set search_path = public as $$
  select is_company_email(auth.jwt() ->> 'email')
$$;

revoke all on function is_company_email(text) from public, anon;
revoke all on function is_company_user() from public, anon;
grant execute on function is_company_email(text) to authenticated, service_role;
grant execute on function is_company_user() to authenticated, service_role;

-- 2. Refuse every new account that is not a company email (covers email
--    sign-up, anonymous sign-in and any OAuth provider, not just Microsoft).
create or replace function block_non_company_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not is_company_email(new.email) then
    raise exception 'Chỉ tài khoản email công ty được đăng nhập dashboard.';
  end if;
  return new;
end $$;
revoke all on function block_non_company_signup() from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function block_non_company_signup() to supabase_auth_admin;
grant execute on function is_company_email(text) to supabase_auth_admin;
drop trigger if exists company_only_signup on auth.users;
create trigger company_only_signup before insert on auth.users
  for each row execute function block_non_company_signup();

-- 3. Team directory: who is who after login (role, PIC name used in the data).
--    Fill it in the Table Editor. role: manager | leader | pic | viewer
create table if not exists team_members (
  email        text primary key check (email = lower(email)),
  display_name text not null,
  pic_name     text,                 -- 2-word PIC name as in the data, e.g. 'Thư Lâm'
  team         text default 'Team Cẩm Tú',
  role         text not null default 'pic' check (role in ('manager', 'leader', 'pic', 'viewer')),
  avatar_url   text,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
alter table team_members enable row level security;
drop policy if exists "company read team_members" on team_members;
create policy "company read team_members" on team_members for select to authenticated using (is_company_user());
-- no insert/update policy: edit team_members in the Table Editor (service role)

-- the logged-in user's own row (null when not in team_members yet)
create or replace function my_profile() returns team_members
language sql stable security definer set search_path = public as $$
  select * from team_members where email = lower(auth.jwt() ->> 'email') and active
$$;
revoke all on function my_profile() from public, anon;
grant execute on function my_profile() to authenticated;


-- ============================ PART B =================================
-- Lock-down. Run only once the login screen is live (LOGIN_SETUP.md, step 5).

-- 4. Every "public …" policy → "company …" for logged-in company users.
--    ai_reader (the read-only role behind the chat's ai_query) keeps reading.
do $$
declare
  r record; nm text; ai boolean := exists(select 1 from pg_roles where rolname = 'ai_reader');
begin
  for r in select tablename, policyname, cmd from pg_policies
           where schemaname = 'public' and policyname like 'public %'
  loop
    nm := 'company ' || substr(r.policyname, 8);
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
    execute format('drop policy if exists %I on public.%I', nm, r.tablename);
    execute format('create policy %I on public.%I for %s to authenticated %s', nm, r.tablename, r.cmd,
      case r.cmd
        when 'SELECT' then 'using (public.is_company_user())'
        when 'DELETE' then 'using (public.is_company_user())'
        when 'INSERT' then 'with check (public.is_company_user())'
        else 'using (public.is_company_user()) with check (public.is_company_user())'
      end);
    if r.cmd in ('SELECT', 'ALL') and ai and has_table_privilege('ai_reader', format('public.%I', r.tablename), 'select') then
      execute format('drop policy if exists %I on public.%I', 'ai_reader read ' || r.tablename, r.tablename);
      execute format('create policy %I on public.%I for select to ai_reader using (true)', 'ai_reader read ' || r.tablename, r.tablename);
    end if;
  end loop;
end $$;

-- 5. The anon key gets nothing: no tables, no views, no functions.
--    (Functions are executable by PUBLIC by default, which anon inherits.)
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind in ('f', 'p')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    -- everything the dashboard calls stays callable once logged in,
    -- except the chat's raw SQL runner and the sign-up trigger
    if f.proname not in ('ai_query', 'block_non_company_signup') then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    end if;
  end loop;
end $$;

-- new tables / functions created later do not reopen anon access
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

-- 6. Check: should list no "public …" policy and no anon grant.
select tablename, policyname, roles, cmd from pg_policies where schemaname = 'public' order by tablename, policyname;
