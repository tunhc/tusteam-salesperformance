-- =====================================================================
-- supabase_guest.sql — guest accounts: anyone signs up with any email,
-- then reads every dashboard (read only) — LOGIN_SETUP.md, "Tài khoản khách".
--
-- Run AFTER supabase_auth.sql (PART A, and PART B if it is already applied).
-- Safe to re-run. Re-run it after re-running supabase_auth.sql PART A, which
-- puts back the members-only is_member().
--
-- How it works
--   * Guests sign up through the Edge Function guest-signup (service role):
--     it adds the email to guest_accounts, then creates the confirmed account.
--     Supabase's own "Allow new users to sign up" stays OFF.
--   * An email is a team member (team_members) or a guest (guest_accounts),
--     never both: triggers on both tables refuse the overlap, so a guest can
--     never take an address that a new teammate will get later.
--   * is_member() — used by every RLS policy and by the market RPCs — is also
--     true for an active guest, but ONLY inside a read-only transaction.
--     PostgREST runs GET/HEAD, and POST to a STABLE/IMMUTABLE function, READ
--     ONLY: guests read everything, and no write policy lets them through.
--   * tt_pre_request() runs before every API request and refuses a guest's
--     request outright when it is not read only. That also stops the security
--     definer RPCs that write without checking membership (freeze_review_week,
--     accept_listing_parent, inv_upload, …). One exception: /chat_sessions,
--     so a guest can start, rename and delete their own AI chats.
--   * AI: guests use the chat and the "Hỏi AI" buttons, see only their own
--     chats, and have their own daily limit (AI_GUEST_DAILY_LIMIT in the
--     ai-chat / ai-recommend Edge Functions).
--   * team_members (phone, birthday) stays members only.
-- =====================================================================

-- 1. Guest directory. Only the Edge Function (service role) writes it; the
--    manager reads / deactivates rows in the Table Editor.
create table if not exists guest_accounts (
  email        text primary key check (email = lower(email) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'),
  display_name text,
  active       boolean not null default true,   -- false = locked out at once
  created_at   timestamptz not null default now()
);
alter table guest_accounts enable row level security;   -- no policy: invisible through the API
revoke all on guest_accounts from anon, authenticated;

create or replace function is_guest_email(e text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(exists(select 1 from guest_accounts g where g.active and g.email = lower(e)), false)
$$;

create or replace function is_guest() returns boolean
language sql stable security definer set search_path = public as $$
  select is_guest_email(auth.jwt() ->> 'email')
$$;

-- the logged-in guest's own row (null when not an active guest); auth.js calls it
-- when my_profile() is null, to tell "guest" from "locked"
create or replace function my_guest() returns guest_accounts
language sql stable security definer set search_path = public as $$
  select * from guest_accounts g where g.active and g.email = lower(auth.jwt() ->> 'email')
$$;

-- 2. One email, one kind of account.
create or replace function guest_not_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists(select 1 from team_members t where member_email(t.username) = new.email) then
    raise exception 'Email này thuộc team, đăng nhập bằng tài khoản team.';
  end if;
  return new;
end $$;
drop trigger if exists guest_not_member on guest_accounts;
create trigger guest_not_member before insert or update of email on guest_accounts
  for each row execute function guest_not_member();

create or replace function member_not_guest() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists(select 1 from guest_accounts g where g.email = member_email(new.username)) then
    raise exception 'Email % đang là tài khoản khách. Xóa user đó ở Authentication → Users và dòng của nó trong guest_accounts trước.', member_email(new.username);
  end if;
  return new;
end $$;
drop trigger if exists member_not_guest on team_members;
create trigger member_not_guest before insert or update of username on team_members
  for each row execute function member_not_guest();

-- 3. New accounts: team members as before, plus emails in guest_accounts.
create or replace function block_unknown_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists(select 1 from team_members t where member_email(t.username) = lower(coalesce(new.email, '')))
     and not exists(select 1 from guest_accounts g where g.email = lower(coalesce(new.email, ''))) then
    raise exception 'Thêm người này vào team_members trước khi tạo tài khoản.';
  end if;
  return new;
end $$;
revoke all on function block_unknown_signup() from public, anon, authenticated;
grant execute on function block_unknown_signup() to supabase_auth_admin;
grant select on guest_accounts to supabase_auth_admin;

-- 4. Read access: a guest counts as a member inside read-only transactions only.
create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select is_member_email(auth.jwt() ->> 'email')
      or (current_setting('transaction_read_only') = 'on' and is_guest_email(auth.jwt() ->> 'email'))
$$;

-- team_members has phones and birthdays: members only, not guests
drop policy if exists "member read team_members" on team_members;
create policy "member read team_members" on team_members for select to authenticated
  using ((select is_member_email(auth.jwt() ->> 'email')));

-- 5. Before every API request: a guest may only read.
--    Security invoker on purpose: current_user is the request's role (anon /
--    authenticated / service_role). Reads and non-logged-in roles cost nothing;
--    a member's write costs one primary-key lookup.
create or replace function tt_pre_request() returns void
language plpgsql stable set search_path = public as $$
begin
  if current_user = 'authenticated' and current_setting('transaction_read_only') = 'off'
     -- own AI chats: the chat_sessions policies (section 6) keep a guest to their own rows
     and ltrim(coalesce(current_setting('request.path', true), ''), '/') <> 'chat_sessions' then
    if is_guest() then
      raise exception using errcode = '42501', message = 'Tài khoản khách chỉ được xem, không sửa được dữ liệu.';
    end if;
  end if;
end $$;

revoke all on function is_guest_email(text) from public, anon;
revoke all on function is_guest() from public, anon;
revoke all on function my_guest() from public, anon;
revoke all on function guest_not_member() from public, anon, authenticated;
revoke all on function member_not_guest() from public, anon, authenticated;
grant execute on function is_guest_email(text) to authenticated, service_role;
grant execute on function is_guest() to authenticated, service_role;
grant execute on function my_guest() to authenticated;
-- every API role runs the pre-request, or its requests fail
grant execute on function tt_pre_request() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'public.tt_pre_request';
notify pgrst, 'reload config';

-- 6. AI chat for guests (supabase_chat.sql has the members' version; re-run this
--    file after it). Members still read every chat; a guest reads, starts,
--    renames and deletes only their own. Messages are written by the ai-chat
--    Edge Function (service role), never by the browser.
drop policy if exists "member read chat_sessions" on chat_sessions;
create policy "member read chat_sessions" on chat_sessions for select to authenticated
  using ((select is_member_email(auth.jwt() ->> 'email'))
         or (user_email = lower(auth.jwt() ->> 'email') and (select is_guest())));
drop policy if exists "member read chat_messages" on chat_messages;
create policy "member read chat_messages" on chat_messages for select to authenticated
  using ((select is_member_email(auth.jwt() ->> 'email'))
         or ((select is_guest()) and exists(select 1 from chat_sessions s
              where s.id = chat_messages.session_id and s.user_email = lower(auth.jwt() ->> 'email'))));
drop policy if exists "member insert chat_sessions" on chat_sessions;
create policy "member insert chat_sessions" on chat_sessions for insert to authenticated
  with check (((select is_member()) or (select is_guest()))
              and (user_email is null or user_email = lower(auth.jwt() ->> 'email')));
drop policy if exists "own update chat_sessions" on chat_sessions;
create policy "own update chat_sessions" on chat_sessions for update to authenticated
  using (((select is_member()) or (select is_guest())) and user_email = lower(auth.jwt() ->> 'email'))
  with check (user_email = lower(auth.jwt() ->> 'email'));
drop policy if exists "own delete chat_sessions" on chat_sessions;
create policy "own delete chat_sessions" on chat_sessions for delete to authenticated
  using (((select is_member()) or (select is_guest())) and user_email = lower(auth.jwt() ->> 'email'));

-- who asked for a new AI recommendation, so ai-recommend can count a guest's own daily limit
alter table ai_recommendations add column if not exists requested_by text;
create index if not exists ai_recommendations_by_idx on ai_recommendations (requested_by, created_at);

-- 7. Check: pre-request is set, and the guest functions exist.
select (select setting from pg_db_role_setting s, unnest(s.setconfig) setting
         where s.setrole = 'authenticator'::regrole and setting like 'pgrst.db_pre_request=%' limit 1) as pre_request,
       (select count(*) from guest_accounts) as guests;
