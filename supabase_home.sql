-- ============================================================================
-- TusTeam Portal home (index.html, home.js) — safe to re-run
--
--   is_lead()     true for a "manager" / "leader" account (team_members.role)
--   amazon_news   "Bản tin update của Amazon": every member reads, manager / leader post, pin, delete
--
-- Run AFTER supabase_auth.sql PART A (team_members, is_member, member_email).
-- The ranking on the home also needs supabase_pricing_baseline.sql (re-run it: new Keepa rank columns and
-- the keepa_rank_daily history) and the pull-inventory function deployed again; then re-run PART B.
-- ============================================================================

create or replace function is_lead() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_members t
                 where t.active and t.role in ('manager', 'leader')
                   and member_email(t.username) = lower(auth.jwt() ->> 'email'))
$$;
revoke all on function is_lead() from public, anon;
grant execute on function is_lead() to authenticated, service_role;

create table if not exists amazon_news (
  id           bigint generated always as identity primary key,
  title        text not null check (length(btrim(title)) between 1 and 200),
  summary      text check (summary is null or length(summary) <= 1200),
  url          text check (url is null or url ~* '^https?://'),
  category     text not null default 'Khác',
  published_on date not null default (now() at time zone 'Asia/Ho_Chi_Minh')::date,
  pinned       boolean not null default false,
  created_by   text default lower(auth.jwt() ->> 'email'),
  created_at   timestamptz not null default now()
);
create index if not exists idx_amazon_news_date on amazon_news (pinned desc, published_on desc, id desc);

alter table amazon_news enable row level security;
drop policy if exists "member read amazon_news" on amazon_news;
drop policy if exists "lead insert amazon_news" on amazon_news;
drop policy if exists "lead update amazon_news" on amazon_news;
drop policy if exists "lead delete amazon_news" on amazon_news;
create policy "member read amazon_news"  on amazon_news for select to authenticated using (public.is_member());
create policy "lead insert amazon_news"  on amazon_news for insert to authenticated with check (public.is_lead());
create policy "lead update amazon_news"  on amazon_news for update to authenticated using (public.is_lead()) with check (public.is_lead());
create policy "lead delete amazon_news"  on amazon_news for delete to authenticated using (public.is_lead());

revoke all on amazon_news from anon;
grant select, insert, update, delete on amazon_news to authenticated;
do $$ begin execute 'grant select on amazon_news to ai_reader'; exception when undefined_object then null; end $$;

-- check: policies of the new table
select policyname, cmd, roles from pg_policies where tablename = 'amazon_news' order by policyname;
