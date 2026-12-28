-- ============================================================================
-- Weekly targets (Weekly Review). Run once in the SQL Editor (safe to re-run).
--   targets_weekly: target per SKU per review week, from the monthly target file's weekly split
--   (ingest_v2.py --month-target → 23_targets_weekly_<yyyy_mm>.sql).
--   week_start is the Sunday of the review week; period_start / period_end are the days the
--   target covers. The last week of a month runs to the month end, e.g. Nov 2026:
--   W47 = 22/11 → 30/11 (9 days, as in the target file).
-- freeze_review_week (supabase_target_upload.sql) uses these targets when a week has them and freezes exactly the period's
-- days; the week after an extended week starts the day after it (01/12 after W47 of Nov).
-- Weeks without weekly targets behave as before (monthly target prorated per day, 7 days).
-- ============================================================================

create table if not exists targets_weekly (
  sku           text not null references skus(sku) on delete cascade,
  week_start    date not null,          -- Sunday of the review week
  period_start  date not null,
  period_end    date not null,
  target_units  numeric default 0,
  target_gmv    numeric default 0,
  ads_target    numeric default 0,
  promo_target  numeric default 0,
  source        text,
  updated_at    timestamptz not null default now(),
  primary key (sku, period_start)
);
create index if not exists idx_targets_weekly_week on targets_weekly(week_start);
create index if not exists idx_targets_weekly_period on targets_weekly(period_start);
alter table targets_weekly enable row level security;
drop policy if exists "public read targets_weekly" on targets_weekly;
create policy "public read targets_weekly" on targets_weekly for select using (true);
do $$ begin grant select on targets_weekly to ai_reader; exception when undefined_object then null; end $$;

-- freeze_review_week (locks a review week with these targets) is in supabase_target_upload.sql, with the
-- record of each locked week's target: re-running this file does not touch it.
