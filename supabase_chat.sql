-- =====================================================================
-- "Hỏi AI" chat history (run after supabase_schema_v3.sql, supabase_auth.sql)
--
-- Each chat session belongs to the logged-in account (user_email), gets a title (its first question)
-- and the time of its last message, so the chat box on every portal page can list past chats
-- ("Của tôi" / "Cả team") and search them. Team members read every chat (as before), and an
-- account may rename or delete only its own chats. Safe to run again.
-- Guest accounts: supabase_guest.sql (section 6) replaces these policies with guest-aware ones;
-- re-run it after this file.
-- =====================================================================
alter table chat_sessions add column if not exists user_email text default lower(auth.jwt() ->> 'email');
alter table chat_sessions add column if not exists title text;
alter table chat_sessions add column if not exists last_at timestamptz default now();
create index if not exists chat_sessions_last_idx on chat_sessions (last_at desc);
create index if not exists chat_sessions_email_idx on chat_sessions (user_email, last_at desc);

-- title = first question, last_at = time of the last message
create or replace function chat_touch_session() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update chat_sessions s
     set last_at = new.created_at,
         title = case when s.title is null and new.role = 'user' then left(regexp_replace(new.content, '\s+', ' ', 'g'), 120) else s.title end
   where s.id = new.session_id;
  return new;
end $$;
revoke all on function chat_touch_session() from public, anon, authenticated;
drop trigger if exists chat_messages_touch on chat_messages;
create trigger chat_messages_touch after insert on chat_messages for each row execute function chat_touch_session();

-- existing chats
update chat_sessions s set
  title = coalesce(s.title, (select left(regexp_replace(m.content, '\s+', ' ', 'g'), 120) from chat_messages m where m.session_id = s.id and m.role = 'user' order by m.id limit 1)),
  last_at = coalesce((select max(m.created_at) from chat_messages m where m.session_id = s.id), s.started_at);

-- a new chat is always the caller's own
drop policy if exists "member insert chat_sessions" on chat_sessions;
create policy "member insert chat_sessions" on chat_sessions for insert to authenticated
  with check (is_member() and (user_email is null or user_email = lower(auth.jwt() ->> 'email')));

-- own chats: rename / delete (messages go with the session: on delete cascade)
drop policy if exists "own update chat_sessions" on chat_sessions;
create policy "own update chat_sessions" on chat_sessions for update to authenticated
  using (is_member() and user_email = lower(auth.jwt() ->> 'email'))
  with check (user_email = lower(auth.jwt() ->> 'email'));
drop policy if exists "own delete chat_sessions" on chat_sessions;
create policy "own delete chat_sessions" on chat_sessions for delete to authenticated
  using (is_member() and user_email = lower(auth.jwt() ->> 'email'));
grant update (title), delete on chat_sessions to authenticated;

-- check
select policyname, cmd from pg_policies where tablename = 'chat_sessions' order by policyname;
