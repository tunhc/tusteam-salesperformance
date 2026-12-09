-- Stretch target per SKU per month, next to the base target in targets_monthly.
-- Source: the monthly target file's "Stretch target" block (Dec.2026: columns Y:AB
-- "Stretch target units", "Stretch target GMV", "Stretch Ads budget", "Stretch promotion budget").
-- NULL = the file has no stretch target for that month: the dashboard then shows the base target
-- and disables the Stretch toggle. The file gives no weekly split, so targets_weekly stays base only.
-- Safe to re-run.

alter table targets_monthly add column if not exists stretch_units numeric;
alter table targets_monthly add column if not exists stretch_gmv   numeric;
alter table targets_monthly add column if not exists stretch_ads   numeric;
alter table targets_monthly add column if not exists stretch_promo numeric;

comment on column targets_monthly.stretch_units is 'Stretch target units (target file "Stretch target units"); NULL = no stretch target';
comment on column targets_monthly.stretch_gmv   is 'Stretch target GMV (target file "Stretch target GMV")';
comment on column targets_monthly.stretch_ads   is 'Stretch Ads budget (target file "Stretch Ads budget")';
comment on column targets_monthly.stretch_promo is 'Stretch promotion budget (target file "Stretch promotion budget")';
