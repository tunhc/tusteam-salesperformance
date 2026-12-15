-- ============================================================================
-- TusTeam Portal home (index.html, home.js) — safe to re-run
--
--   is_lead()     true for a "manager" / "leader" account (team_members.role)
--   amazon_news   "Bản tin update của Amazon": every member reads, manager / leader post, pin, delete
--   amazon_news_scans + daily pg_cron job: the AI scan (edge function amazon-news-scan) adds labelled news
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
create policy "member read amazon_news"  on amazon_news for select to authenticated using ((select public.is_member()));
create policy "lead insert amazon_news"  on amazon_news for insert to authenticated with check ((select public.is_lead()));
create policy "lead update amazon_news"  on amazon_news for update to authenticated using ((select public.is_lead())) with check ((select public.is_lead()));
create policy "lead delete amazon_news"  on amazon_news for delete to authenticated using ((select public.is_lead()));

revoke all on amazon_news from anon;
grant select, insert, update, delete on amazon_news to authenticated;
do $$ begin execute 'grant select on amazon_news to ai_reader'; exception when undefined_object then null; end $$;

-- ---------------------------------------------------------------------------
-- AI news scan (edge function amazon-news-scan): labels on each item, one row per scan
-- ---------------------------------------------------------------------------
alter table amazon_news add column if not exists source      text not null default 'manual';
alter table amazon_news add column if not exists source_name text;
alter table amazon_news add column if not exists tags        text[] not null default '{}';
alter table amazon_news add column if not exists impact      text;
alter table amazon_news drop constraint if exists amazon_news_source_check;
alter table amazon_news add constraint amazon_news_source_check check (source in ('manual', 'ai'));
alter table amazon_news drop constraint if exists amazon_news_impact_check;
alter table amazon_news add constraint amazon_news_impact_check check (impact is null or impact in ('Cao', 'Trung bình', 'Thấp'));
-- the same article is stored once (the scan skips urls it already has)
create unique index if not exists amazon_news_url_key on amazon_news (url);

create table if not exists amazon_news_scans (
  id          bigint generated always as identity primary key,
  ran_at      timestamptz not null default now(),
  finished_at timestamptz,
  trigger     text,                 -- 'auto' (pg_cron) or 'manual: <email>'
  status      text not null default 'running' check (status in ('running', 'ok', 'error')),
  since       date,                 -- news searched from this day
  found       int, added int, searches int,
  model       text,
  message     text
);
create index if not exists idx_amazon_news_scans on amazon_news_scans (ran_at desc);
alter table amazon_news_scans enable row level security;
drop policy if exists "member read amazon_news_scans" on amazon_news_scans;
create policy "member read amazon_news_scans" on amazon_news_scans for select to authenticated using ((select public.is_member()));
revoke all on amazon_news_scans from anon;
grant select on amazon_news_scans to authenticated;

-- Every morning 07:13 Vietnam time (00:13 UTC) pg_cron calls the function with a key kept in Vault;
-- the function checks it with news_scan_key_ok() (service_role only). The key is created here once,
-- randomly, and never leaves the database.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'news_scan_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'news_scan_secret');
  end if;
end $$;
create or replace function news_scan_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_key = (select decrypted_secret from vault.decrypted_secrets where name = 'news_scan_secret'), false)
$$;
revoke all on function news_scan_key_ok(text) from public, anon, authenticated;
grant execute on function news_scan_key_ok(text) to service_role;
create extension if not exists pg_net;
select cron.unschedule('amazon-news-scan') where exists (select 1 from cron.job where jobname = 'amazon-news-scan');
select cron.schedule('amazon-news-scan', '13 0 * * *', $job$
  select net.http_post(
    url := 'https://zlksfonvnxqxdumwlysf.supabase.co/functions/v1/amazon-news-scan',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-pull-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'news_scan_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 20000)
$job$);

-- check: policies of the new table
select policyname, cmd, roles from pg_policies where tablename = 'amazon_news' order by policyname;
