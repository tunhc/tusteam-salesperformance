-- =====================================================================
-- supabase_auth.sql — team login (username + password) for the dashboard + portal
--
-- Run in the Supabase SQL Editor, in two parts (see LOGIN_SETUP.md):
--   PART A  — safe any time: team_members (who may log in), helper functions,
--             and a trigger that refuses any account not listed in
--             team_members. Nothing changes for the current site.
--   PART B  — the lock-down: run ONLY after the login screen is live on
--             GitHub Pages and you have logged in once yourself. Turns every
--             "public …" policy into "member …" (logged-in, active team
--             member), and takes all access away from the anon key.
--
-- Safe to re-run. Re-run PART B after re-running any older supabase_*.sql
-- file, because those recreate the old "public …" policies.
-- Guest accounts (supabase_guest.sql) redefine is_member() and
-- block_unknown_signup(): re-run supabase_guest.sql after re-running PART A,
-- or guests can no longer sign up nor read.
-- =====================================================================


-- ============================ PART A =================================

-- 1. Login = the company email (or just the part before @): "thula" →
--    "thula@yes4all.com". Must match LOGIN_DOMAIN at the top of auth.js.
create or replace function login_domain() returns text language sql immutable as $$ select 'yes4all.com'::text $$;

-- 2. Team directory = who may log in. Add the row FIRST, then create the
--    account (Authentication → Users → Add user, or team_seed.sql kept outside git).
--    role: manager | leader | pic | viewer
create table if not exists team_members (
  username     text primary key check (username = lower(username) and username !~ '\s'),   -- part before @ of the company email, e.g. 'thula'
  display_name text not null,
  pic_name     text,                 -- 2-word PIC name as in the data, e.g. 'Thư Lâm'
  team         text default 'Team Cẩm Tú',
  role         text not null default 'pic' check (role in ('manager', 'leader', 'pic', 'viewer')),
  avatar_url   text,
  active       boolean not null default true,   -- false = locked out at once
  created_at   timestamptz not null default now()
);
-- personal info shown on each person's profile in the portal (visible to logged-in members only)
alter table team_members add column if not exists phone text;
alter table team_members add column if not exists birthday date;
alter table team_members add column if not exists onboard_date date;
alter table team_members enable row level security;

-- login address of a team_members row
create or replace function member_email(u text) returns text language sql immutable as $$
  select case when position('@' in u) > 0 then lower(u) else lower(u) || '@' || login_domain() end
$$;

create or replace function is_member_email(e text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(exists(select 1 from team_members t where t.active and member_email(t.username) = lower(e)), false)
$$;

-- true when the caller is logged in as an active team member
create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select is_member_email(auth.jwt() ->> 'email')
$$;

-- the logged-in user's own row (null when not an active member)
create or replace function my_profile() returns team_members
language sql stable security definer set search_path = public as $$
  select * from team_members t where t.active and member_email(t.username) = lower(auth.jwt() ->> 'email')
$$;

revoke all on function is_member_email(text) from public, anon;
revoke all on function is_member() from public, anon;
revoke all on function my_profile() from public, anon;
grant execute on function is_member_email(text) to authenticated, service_role;
grant execute on function is_member() to authenticated, service_role;
grant execute on function my_profile() to authenticated;

drop policy if exists "member read team_members" on team_members;
-- members only (not guests, see supabase_guest.sql): phones and birthdays
create policy "member read team_members" on team_members for select to authenticated using ((select is_member_email(auth.jwt() ->> 'email')));
-- no insert/update policy: edit team_members in the Table Editor

-- 3. Refuse every new account that is not listed in team_members (covers
--    sign-up from the browser, anonymous sign-in and any other provider).
create or replace function block_unknown_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists(select 1 from team_members t where member_email(t.username) = lower(coalesce(new.email, ''))) then
    raise exception 'Thêm người này vào team_members trước khi tạo tài khoản.';
  end if;
  return new;
end $$;
revoke all on function block_unknown_signup() from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function block_unknown_signup() to supabase_auth_admin;
grant execute on function member_email(text) to supabase_auth_admin;
grant execute on function login_domain() to supabase_auth_admin;
grant select on team_members to supabase_auth_admin;
drop trigger if exists member_only_signup on auth.users;
create trigger member_only_signup before insert on auth.users
  for each row execute function block_unknown_signup();


-- ============================ PART B =================================
-- Lock-down. Run only once the login screen is live (LOGIN_SETUP.md, step 5).

-- 4. Every "public …" policy → "member …" for logged-in team members.
--    ai_reader (the read-only role behind the chat's ai_query) keeps reading.
do $$
declare
  r record; nm text; ai boolean := exists(select 1 from pg_roles where rolname = 'ai_reader');
begin
  for r in select tablename, policyname, cmd from pg_policies
           where schemaname = 'public' and policyname like 'public %'
  loop
    nm := 'member ' || substr(r.policyname, 8);
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
    execute format('drop policy if exists %I on public.%I', nm, r.tablename);
    execute format('create policy %I on public.%I for %s to authenticated %s', nm, r.tablename, r.cmd,
      case r.cmd
        when 'SELECT' then 'using ((select public.is_member()))'
        when 'DELETE' then 'using ((select public.is_member()))'
        when 'INSERT' then 'with check ((select public.is_member()))'
        else 'using ((select public.is_member())) with check ((select public.is_member()))'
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
    if f.proname not in ('ai_query', 'block_unknown_signup') then
      execute format('grant execute on function %s to authenticated, service_role', f.sig);
    end if;
  end loop;
end $$;
-- the API's pre-request (supabase_guest.sql) must stay callable by every API role
do $$ begin
  if to_regprocedure('public.tt_pre_request()') is not null then
    grant execute on function public.tt_pre_request() to anon, authenticated, service_role;
  end if;
end $$;
-- the sign-up trigger runs as supabase_auth_admin and needs these
grant execute on function block_unknown_signup() to supabase_auth_admin;
grant execute on function member_email(text) to supabase_auth_admin;
grant execute on function login_domain() to supabase_auth_admin;

-- new tables / functions created later do not reopen anon access
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from public, anon;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

-- 6. Check: should list no "public …" policy.
select tablename, policyname, roles, cmd from pg_policies where schemaname = 'public' order by tablename, policyname;
