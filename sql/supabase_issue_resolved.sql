-- ============================================================================
-- issue_resolved: a PIC (or a manager / leader) marks the Weekly Review issue of one SKU as handled.
-- Home "PIC ghi nhận & traffic" tiles (Block zipcode, Long shipping time, Lỗi listing) and the
-- Tracking Target "Vấn đề" filter then leave that SKU out. When a LATER Weekly Review mentions the SKU
-- again (a week after seen_week), it comes back on its own.
--
-- Run once in the Supabase SQL Editor (safe to re-run). Needs supabase_auth.sql (team_members,
-- my_profile, is_member) and supabase_home.sql (is_lead) already applied.
-- ============================================================================

create table if not exists issue_resolved (
  issue        text not null check (issue in ('zip', 'ship', 'listing')),   -- same keys as the Home tiles
  sku          text not null,
  seen_week    date not null,     -- latest Weekly Review week that mentioned the SKU when it was ticked
  resolved_by  text,              -- login e-mail
  resolved_pic text,              -- name shown next to the tick
  resolved_at  timestamptz not null default now(),
  primary key (issue, sku)
);
alter table issue_resolved enable row level security;
drop policy if exists "member read issue_resolved" on issue_resolved;
create policy "member read issue_resolved" on issue_resolved for select to authenticated using ((select is_member()));
-- no insert / update / delete policy: every write goes through resolve_issue() below

-- the PIC of the SKU, or a manager / leader, ticks (p_resolved = true) or un-ticks (false) an issue
create or replace function resolve_issue(p_issue text, p_sku text, p_seen_week date, p_resolved boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare
  me  team_members;
  who text;
  k   text := upper(trim(p_sku));
begin
  select * into me from my_profile();
  if me.username is null then raise exception 'Cần đăng nhập bằng tài khoản thành viên'; end if;
  if p_issue not in ('zip', 'ship', 'listing') then raise exception 'Vấn đề không hợp lệ: %', p_issue; end if;
  select s.pic into who from skus s where s.sku = k;
  if who is null then raise exception 'Không tìm thấy SKU %', k; end if;
  if not (me.role in ('manager', 'leader') or (me.role = 'pic' and me.pic_name is not null and me.pic_name = who)) then
    raise exception 'Chỉ PIC của SKU này hoặc manager / leader được đánh dấu đã xử lý';
  end if;
  if p_resolved then
    insert into issue_resolved (issue, sku, seen_week, resolved_by, resolved_pic)
    values (p_issue, k, coalesce(p_seen_week, current_date), lower(auth.jwt() ->> 'email'), coalesce(me.pic_name, me.display_name))
    on conflict (issue, sku) do update
      set seen_week = excluded.seen_week, resolved_by = excluded.resolved_by, resolved_pic = excluded.resolved_pic, resolved_at = now();
  else
    delete from issue_resolved where issue = p_issue and sku = k;
  end if;
end $$;
revoke all on function resolve_issue(text, text, date, boolean) from public, anon;
grant execute on function resolve_issue(text, text, date, boolean) to authenticated;

notify pgrst, 'reload schema';
