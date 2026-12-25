# Yes4All Sales Performance Dashboard

Live Amazon Vendor/Seller sales dashboard for Yes4All — targets vs. actuals by PIC/Product Line, inventory health, weekly review + action tracker, market research, an AI chat box, and Projects tracking. Reads and writes a Supabase (Postgres) backend directly from the browser.

**Live site:** `https://tunhc.github.io/tusteam-salesperformance/` is the TusTeam Portal; each dashboard tab is its own page (`tracking-target.html`, `btr-tracking.html`, …); old `…/#tab` and `dashboard.html#tab` links redirect there. Enable in repo Settings → Pages → source: `main` / root, if not already on.

## Files

| File | Purpose |
|---|---|
| `tracking-target.html`, `btr-tracking.html`, `inventory-tracking.html`, `product-performance.html`, `weekly-review.html`, `ads-performance.html`, `vm-deal.html`, `market.html`, `target-upload.html` (leader / manager only), `pic-list.html` (leader / manager only), `sku-list.html` (leader / manager / PIC) (+ hidden `projects.html`) | One page per dashboard tab. Each sets `DASH_TAB` and loads the shared files below. A left menu (same items as the portal menu) replaces the old row of tabs. Opened directly (link, bookmark, reload) a page loads the dashboard; from the menu the tab switches inside the already-loaded page (the URL still changes), so the data is not loaded again. |
| `dashboard.css`, `dash-shell.js`, `dashboard.js` | Shared by every dashboard page: the styles, the left menu + header + views markup, and the main script (formerly all inside `dashboard.html`). `dashboard.html` now only forwards old links (`dashboard.html#btr`) to the matching page. The first rows a page needs are kept in the browser (IndexedDB) for up to 30 minutes and dropped as soon as a sales load, a target upload or a PIC / lifecycle change finishes (`ingest_runs`); signing out clears them. Page size follows Supabase "Max rows" (Settings → API): raise it to 10000 and big tables come back in one request. |
| `supabase_schema.sql` | Table definitions + Row Level Security policies. Run once per Supabase project. |
| `ingest.py` | Loads new source files (follow-up Excel, target HTML, sales Excel) into Supabase. |
| `SETUP_DATABASE.md` | Full setup walkthrough — Supabase project, keys, first data load. |
| `v2.js` | v2 modules loaded by every dashboard page: global quick search, Tracking extras (Lost sales / Tồn cao, issue flags and action labels), Product Performance (the former Sales Performance and Product Performance tabs, merged), Weekly Review, Ads recommendations, tab routing and the shared helpers (`V2.h`). |
| `v3.js` | v3 modules: the CM3 cost cascade (`V3.cm3Calc`, used by the Market calculator and the deal calculator `deal-calc.js`), the research library used by the Market tab, Projects quick entry, BTR renderer. |
| `market.js` | Market tab (`window.MKT`), loaded by `market.html`: Daily / PIC view and Managerial view. See "Market tab" below. |
| `target-upload.js` + `target-file.js` | Update target page (`window.UPT`), fetched by `v2.js` the first time the tab opens: the page, and every rule about the template and the uploaded file (`TargetFile`: no DOM, no Supabase). It reads and saves through `supabase_target_upload.sql`. Tests: `node --test tests/target-file.test.mjs`. See "Monthly target, weekly target and PIC" below. |
| `sku-list.js` + `sku-file.js` | Chỉnh PIC and Chỉnh SKU pages (`window.SKUP`), fetched by `v2.js` the first time one of them opens: the pages, and every rule about its file and about what an edit does to the product lines (`SkuFile`: no DOM, no Supabase; reads files with `TargetFile`). It reads and saves through `supabase_sku_edit.sql`. Tests: `node --test tests/sku-file.test.mjs`. See "Chỉnh PIC and Chỉnh SKU" below. |
| `vm-deal.js` + `vm-list.js` + `supabase_vm_list.sql` | VM deal page (`window.VMD`), fetched by `v2.js` the first time the tab opens: the page, the rules that suggest a SKU (`VmList`: no DOM, no Supabase; stock, AMS and MOC from `inventory.js`), and the monthly lists (`vm_lists`, `open_vm_list`: leader / manager only; the browser can only read the table). Run the SQL after `supabase_auth.sql`, `supabase_guest.sql`, `supabase_home.sql`; safe to re-run. Tests: `node --test tests/vm-list.test.mjs`, `tests/vm-list.test.sql` (test database only). See "VM deal tab" below. |
| `file-steps.js` | The "1 download, 2 drop the edited file" block (`FileSteps`), the same on Update target, Chỉnh PIC and Chỉnh SKU. Fetched by `v2.js` with those pages. |
| `deal-calc.js` | The deal calculator (`DealCalc`, no screen): CM3, units, GMV and funding of one SKU at one deal price. Any dashboard page gets it with `V2.dealCalc()`, which fetches the file on the first call; no script tag needed. Tests: `node --test tests/deal-calc.test.mjs`. See "Data notes" below. |
| `supabase_schema_v2.sql` | v2 tables, history lock, weekly snapshot function, aggregate RPCs. Run once after `supabase_schema.sql`; safe to re-run. |
| `supabase_schema_v3.sql` | v3 tables: chat sessions/messages, read-only `ai_query` for the chat, action logs, `project_updates`, `cm3_cost_stack`. Run after v2; safe to re-run. |
| `market_research.py` | Extracts every table and written analysis from the Strategy Plan workbooks and HTML market reports (used by `ingest_v2.py --market-dir`). Cost/CM3 columns are dropped. |
| `ingest_v2.py` | Bulk loader: turns the source Excel/HTML files into numbered `.sql` files to paste into the SQL Editor (see below). |
| `supabase/functions/ai-recommend/` | Edge Function behind the “Hỏi AI” buttons (Claude API). |
| `supabase/functions/pull-hourly/` + `supabase_auto_ingest.sql` | Hourly auto-load of the SSO Data Extraction Hourly Excel from its SharePoint/OneDrive link (pg_cron → Edge Function → `replace_sales_days`). |
| `supabase_stretch_target.sql` | Stretch target columns on `targets_monthly` (`stretch_units`, `stretch_gmv`, `stretch_ads`, `stretch_promo`) behind the Base / Stretch toggle of the Tracking tab. Safe to re-run. |
| `supabase_weekly_targets.sql` | Weekly targets for the Weekly Review (`targets_weekly`; the last week of a month runs to the month end). `freeze_review_week`, which locks a week with them, is in `supabase_target_upload.sql`. Safe to re-run. |
| `supabase_target_upload.sql` | Saving from the Update target page: `confirm_target_upload` (replaces a month in one transaction, leader / manager only), `target_month` (what the tab reads), `target_versions` (every target a month has had), `freeze_review_week` and `review_week_targets` (each SKU's target when a review week was locked). The browser can only read the target tables. Run after `supabase_weekly_targets.sql`, `supabase_stretch_target.sql`, `supabase_auto_ingest.sql`, `supabase_auth.sql` and `supabase_home.sql`, and again after `supabase_schema_v2.sql`, which holds an older `freeze_review_week`; safe to re-run. The query at its end must return 0 and 0. Tests: `tests/target-upload.test.sql`, on the test database only. |
| `supabase_sku_edit.sql` | Saving from Chỉnh PIC and Chỉnh SKU: `sku_list` (what the pages read), `save_sku_changes` (leader / manager: every field, new SKUs, deleting unused SKUs; PIC: lifecycle of their own SKUs; one save = all or nothing), `sku_changes` (who changed what, old and new value). The browser can only read `skus`. Run after `supabase_auth.sql`, `supabase_home.sql`, `supabase_auto_ingest.sql`; safe to re-run. |
| `supabase_btr.sql` | BTR Tracking tab (Amazon Born To Run): `btr_offers` (keyed by Offer + ASIN: one Offer can hold several ASINs), `asin_inventory`, `sales_asin_daily` + `replace_sales_asin_days`. Safe to re-run. `ingest_v2.py --btr <Born-to-run Alert.xlsx>` keeps the rows of Sales Manager `Nguyen Tu` (`--btr-manager`) that have a Sell-through start date, shortens Sales PIC to the dashboard's 2-word name (Lâm Anh Thư → Thư Lâm) and maps ASIN → SKU from the follow-up (`skus.asin`). |
| `inventory.js` + `supabase_inventory_tracking.sql` + `supabase/functions/pull-inventory/` | Inventory Tracking tab: stock, incoming by the new ETA logic (Amazon vs Y4A warehouse), delayed POs/containers, the **Tồn kho vs nhu cầu** block (`V2.invBlock` in `v2.js`, the Product Performance numbers: salable Y4A + AMZ, incoming by week, 6-month demand else 5-week velocity; Main PL rows (name only) with their SKUs open under them, a chevron folds one Main PL, 6 rows on screen then scroll, a click on any row charts it; one Main PL / Old PL / SKU filtered = SKU rows only) below the tab's own per-SKU table (MOC / AMS / OOS, this tab's weekly forecast; 6 rows on screen, the rest scroll; sorted by the earliest stock-out; the Flag column was dropped, flags stay in the Excel export and the AI input), in place of the old 1-SKU forecast chart. Rows are Main PLs (a click opens its SKUs); the chart shows 16 weeks sold, then the projection with incoming split Amazon / Y4A and two stock lines (AMZ + Y4A, Amazon only); a SKU (clicked in the table, the weekly grid, the lot list, or picked in *Chọn SKU*) also shows its forecast model / WAPE / Bias, Vendor Central numbers, suggestions and a link to its lots. A SKU with no demand shows *Không có nhu cầu* and no cover. AI suggestions; the tracker file is uploaded from the tab. |
| `eta-sellable.html` | Reference page on the Incoming Tracker and ETA sellable logic (sellable stock, 4-leg ETA, pending PO / FIFO, physical and on-time status, 6-month dispute rule), part of the Inventory handbook in the Knowledge Hub (`handbooks.html?id=inventory&doc=eta`), linked from the Inventory Tracking tab ("Hiểu thêm về ETA"). Opened directly, it redirects to the hub. Source: the ETA Sellable Logic deck. |
| `product-lifecycle.html` | Product Lifecycle & Withdrawal, in the Channels handbook of the Knowledge Hub (`handbooks.html?id=channels&cat=lifecycle&doc=lifecycle`): the 5 lifecycle states (NPD, Normal, Decline, Withdrawal, Obsoleted) and how the 11 old ones map to them, the Withdrawal proposal workflow as an interactive swimlane (Planning / SGD / CCO / T&I / Sale Head, pick a scenario to highlight its path), and the Inventory Scenario Matrix (listing and DS / WH / DI / INT (DI) per scenario). Its content sits in one JSON block (`#lcData`) that the page and `tools/build_kb.py` both read. Source: Withdrawal_Workflow_05_10_v2.xlsx. |
| `born-to-run.html` | Reference page on Amazon Born to Run (program, Sell-through Period, Retention Fee formula, Returns, Flex), part of the Inventory handbook in the Knowledge Hub (`handbooks.html?id=inventory&doc=btr`), linked from the BTR Tracking tab. Opened directly, it redirects to the hub. Source: Vendor Central Born to Run Program Policy. |
| `supabase_kb.sql` | AI knowledge hub: `kb_articles` (one row per article / handbook section, with its Knowledge Hub link), the accent-insensitive search `kb_search()` used by the chat, the `kb_catalog` view (what the hub holds, put in the chat's prompt) and `chat_messages.kb_used` (sections an answer cites). Holds the hand-checked Born to Run article. Safe to re-run. |
| `supabase_kb_hub.sql` + `tools/build_kb.py` | The whole Knowledge Hub as chat knowledge: every handbook (Channels incl. Product Lifecycle & Withdrawal, Promotion, Advertising, Listing content incl. the black keyword list, Inventory/ETA) cut into one row per section, plus the glossary and the Q&A from `portal.js`. **Generated:** after editing a handbook, the glossary or the Q&A run `python3 tools/build_kb.py` and paste `supabase_kb_hub.sql` into the SQL Editor (after `supabase_kb.sql`). Holds only handbook text, no sales figures. |
| `ai-chat.js` + `supabase_chat.sql` | The "Hỏi AI" box on every portal page (home, team, Knowledge Hub, dashboard pages): full-screen mode, hide (— or Esc), chat history of the whole team ("Của tôi" / "Cả team") with search over questions and answers; each chat belongs to the logged-in account, which can rename or delete only its own. Run `supabase_chat.sql` once. |
| `supabase/functions/ai-chat/` | Edge Function behind the chat box: answers data questions with read-only SQL (`run_sql`), looks up the Knowledge Hub (`search_knowledge` → `kb_search`) for concepts, rules and playbooks, and links the two (the team's numbers against the handbook's thresholds and rules); cited sections show under the answer. |
| `auth.js` + `supabase_auth.sql` + `LOGIN_SETUP.md` | Team login (company email + password, remembered on each browser; first login sets a personal password). Every page shows the login screen before loading data; `supabase_auth.sql` refuses accounts not in `team_members` and, once run in full, locks every table to logged-in team members. Follow `LOGIN_SETUP.md` in order. The account seed (`team_seed.sql`) holds personal data and is never committed. |
| `index.html`, `org.html`, `people.html`, `handbooks.html`, `glossary.html` + `portal.js` / `portal.css` | TusTeam Portal (site root). Sales and Market open the dashboard pages (`tracking-target.html`, …); same login as the dashboard. Phone / birthday / onboard date come from `team_members` after login. Who runs which product group / Product Line comes from `skus` (`loadLines` in `portal.js`, `team.js`), so a PIC change shows up there too; Inactived SKUs are left out as on the dashboard. |
| `home.js` + `live-race.js` + `supabase_home.sql` | Portal home: greeting, US clock (Pacific + Eastern), month progress (GMV vs target, MKT spent vs budget, %MKT/GMV vs target, CM3 estimate with the dashboard's cost-stack formula), the live race (moved from Tracking Target), product line ranking (Keepa main rank + sub rank with the date Keepa logged it, change vs ~7 days ago from `keepa_rank_daily`, GMV / MKT / CM3 / sell-through MTD) and the Amazon news board (`amazon_news`). A `pic` account sees its own products; `manager` / `leader` see the team and each PIC. The dashboard tabs (Tracking Target, Sales Performance, BTR, Inventory, Ads, Product Performance) also open on the PIC's own name (`ttMyPic()` in `auth.js`), "All" one click away. |
| `prototype/redesign.html` | Early layout proposal with generated sample data (kept for reference). |
| `supabase_perf.sql` | Load speed: Row Level Security checked once per query instead of once per row (the dashboard's queries were 1–4.5 s, some timed out), an index for the latest incoming snapshot, and `target_months()` for the month picker. Changes no permission. Run once in the SQL Editor; safe to re-run. Applied to production on 15/12/2026. |

## Security — read before touching this repo

This repo is **public**. That's fine for the dashboard pages / the portal — they only contain the Supabase **anon** key, which is meant to be public and is restricted by Row Level Security (read-only on sales data, read+write only on notes, actions, projects and chat logs).

**Never commit any of the following:**
- The Supabase `service_role` key (bypasses all security — only used locally/by Claude when running `ingest.py`, never in this repo).
- Generated `*_upsert.sql` files (`followup_upsert.sql`, `target_upsert.sql`, `sales_upsert.sql`) — these contain real SKU-level sales and target figures. They're one-time-use files you paste into the Supabase SQL Editor and discard; the database is the source of truth, not git history.
- Raw source files (the Amazon Follow-up Excel, SSO planning HTML/Excel exports) — same reason.
- `team_seed.sql` or any file with team phone numbers, birthdays or passwords.

## Updating data

Attach the new Excel/HTML export in a Cowork chat with Claude and ask it to ingest — Claude runs `ingest.py` and hands back a `.sql` file to paste into Supabase's SQL Editor. See `SETUP_DATABASE.md` for details.


## v2 setup (one time)

1. **Generate the SQL files** (locally or ask Claude in chat — never commit the output, it contains real figures):

   ```bash
   python ingest_v2.py --out ./sql_out \
     --followup "Yes4all_follow_up.xlsx" --tracking-sheet Tracking_0925 \
     --inventory "USA_Inventory_Y4A-AMZ.xlsx" \
     --target "SSO_US_Oct_Target_20260922.xlsx" --target-month 2026-10-01 --team "Team Cẩm Tú" \
     --daily "Yes4All_data_tusteam_2023-2024_daily.xlsx" "Yes4All_data_tusteam_2025_daily.xlsx" "Yes4All_data_tusteam_2026_daily.xlsx" \
     --market-dir ./Markets --cm3-html "Y4A_CM3_by_Lane_V98_v73_Sep21_2026.html" \
     --kpi-tracker "SSO_Sales_KPI_Tracker_Sep2026_ver2.0.xlsx"
   ```

2. **Paste them into Supabase → SQL Editor in this order:** `00_schema_v2.sql`, `00b_schema_v3.sql` (= `supabase_schema_v3.sql`), `01_skus.sql`, `02_targets_*.sql`, `03_inventory_incoming.sql`, `04_demand_forecast.sql`, `05_market*.sql`, `06_cm3.sql`, `08_cm3_cost_stack.sql`, `09_market_research.sql`, every `10_sales_history_NN.sql`, then `07_weekly_notes.sql` (it snapshots weeks, so it needs the sales rows first). Every file is an upsert: re-running is safe. Every file is kept under 600 KB because the SQL Editor rejects large scripts (“Query is too large”); sales history is written in a compact one-line-per-row format for the same reason. Lower `--max-part-kb` if the editor still complains.

3. **History lock.** Rows in `sales_daily` dated before `data_locks.lock_before` (2026-09-01) are read-only: inserts, updates and deletes on them are skipped silently, so the hourly Power Automate sync can never overwrite final months. The history files unlock only their own session. To move the lock forward after a month closes: `update data_locks set lock_before = '2026-10-01' where table_name = 'sales_daily';`

4. **Weekly snapshot.** `00_schema_v2.sql` schedules `freeze_review_week` every Monday 06:00 Vietnam time with `pg_cron` (enable it under Database → Extensions if the notice says it is missing). The dashboard also freezes an ended week the first time someone opens it after Monday 06:00. Notes saved after the deadline (default Tuesday 12:00) are flagged Late; every save is kept in `weekly_review_versions`.

5. **AI recommendations (optional).** Deploy `supabase/functions/ai-recommend/index.ts` as an Edge Function named `ai-recommend`, keep “Verify JWT” on, and add the secret `ANTHROPIC_API_KEY` (and optionally `AI_DAILY_LIMIT`, default 150 answers per 24 h). If your key is not scoped to a workspace (the API answers “must include the anthropic-workspace-id header”), also add `ANTHROPIC_WORKSPACE_ID` (Claude Console → Settings → Workspaces). Answers are cached per SKU / product line / day in `ai_recommendations`. Without it, the rule-based recommendations still work and the “Hỏi AI” buttons show a setup message.

6. **AI chat box.** Deploy `supabase/functions/ai-chat/index.ts` as an Edge Function named `ai-chat` (Verify JWT on, same secrets as above; `AI_DAILY_LIMIT` there defaults to 300 questions per 24 h). Users enter name + team before chatting; every question and answer is stored in `chat_sessions` / `chat_messages` (not readable with the anon key). Data questions run through `ai_query()`, which accepts a single SELECT, runs as the SELECT-only role `ai_reader`, returns at most 300 rows and times out after 8 s.

7. **RRP.** Issue flags such as “Bung giá” compare the 7-day ASP with `skus.rrp`. Keep RRP fresh: `update skus set rrp = … where sku = …;` (or regenerate `01_skus.sql` from a new target file).

### Data notes

- CM3 is an estimate: `units × cm3_unit_base − Ads × 0.985 − Promo` (non-SPT lanes), where `cm3_unit_base` is the V9.8 lane cost stack evaluated without marketing. `08_cm3_cost_stack.sql` stores the per-SKU cost inputs (FOB, duty, freight, fees) used by the Market tab's price calculator. The table has no RLS policy; the dashboard reads one SKU at a time through `cm3_inputs()`, which anyone with the anon key can call. If cost data must stay internal, turn on Supabase Auth and revoke `cm3_inputs` from `anon`.
- **Deal calculator** (`deal-calc.js`): the one place that works out a deal price. `const DC = await V2.dealCalc(); const r = await DC.quote({sku, price, funding, type, start, end})`, with `funding` in $ per unit, `type` one of `DC.TYPES`, dates `yyyy-mm-dd`.
  - *Several prices for one SKU*: read once, compute many times: `const f = await DC.load(sku)` (`null` = no such SKU, which `compute` refuses with an error), then `DC.compute(f, {sku, price, funding, type, start, end}, V3.cm3Calc)` for each price. `quote` = check + `load` + `compute`: each call reads the SKU, cost, dates and Buy Box again, while the sales rows are kept for 10 minutes (`V2.h.rpcAll`).
  - *CM3* (`cm3Deal`, `cm3Normal`, and `…Pct` = CM3 ÷ the price used) comes from `V3.cm3Calc`, the formula of the Market calculator: there is no second one. Deal CM3 = the deal price, promo % = funding ÷ deal price, sell-in per unit unchanged. Normal CM3 = the RRP of the cost source, no funding. Ads % = Ads ÷ GMV of the SKU over the 90 days up to the latest sales date, not rounded; 7% without GMV. The Market calculator rounds Ads % to 0.1 and scales sell-in with the price by default: choose *Giữ nguyên* there to compare.
  - *Units* = average units per day over 15 days × days of the deal (start and end both count) × discount uplift × deal type uplift, rounded once at the end. The 15 days (`unitsFrom` to `unitsTo` in the result) end on the team's latest day with sales before today in US Pacific; a day without sales is 0, and the average is never below 0 when returns outweigh sales. Price now = `V2.priceNow`: Buy Box (Keepa, as old as the last Keepa load), else the 7-day price when at least 3 units sold. Discount = 1 − deal price ÷ price now.

    | Discount | Uplift | Deal type | Uplift |
    |---|---|---|---|
    | None (deal price at or above price now) | × 1 | Price Discount | × 1 |
    | Below 10% | × 1.05 | Coupon, VPC | × 1.15 |
    | From 10% | × 1.1 | VM Deal, PED | × 1.2 |
    | From 20% | × 1.3 | Best Deal | × 1.25 |
    | From 30% | × 1.5 | Lightning Deal | × 1.5 |
    | From 40% | × 2.5 | | |

  - *Money*: `gmv` = units × deal price; `totalFunding` = units × funding, without platform fees; `maxFunding` = the highest funding per unit, in whole cents, that keeps deal CM3 from going negative (0 when it already is, `null` for lane SPT, whose CM3 has no funding in it).
  - *What is missing* is in `r.missing`, and the numbers that need it are `null`, never 0: `thiếu cost: FOB, RRP` (lane, FOB, duty, weight, CBM, the lane's sell-in, RRP; 0 counts as missing except for duty) or `thiếu giá đang bán`. Wrong input gives `{ok: false, errors}` and no number; a failed read rejects the promise.
  - *Lane* = the lane of the cost row, as in the Market calculator. It counts as missing when the row has none, or when `skus.channel` is filled with something that does not start with DI, DS or SPT (FBA), whatever the cost row says; `N/A`, which `ingest.py` writes for a blank channel, counts as blank.
  - `ingest_v2.py` writes a blank cost as `null`, and a `null` lane when neither the channel nor the file names one, so a reload does not hide either; the Market calculator still opens such a row on DI (`python tests/ingest-cm3.test.py`).
- The current hourly file (`Hourly_SSO_US_Data_Extraction -- hourlyUSA.xlsx`) has glance views, Ordered GMV, combined ads (`ads_spend`, `ads_nmv`, `ads_click`…) and `total_promo_spend`, but no SP/SB/SD split and no deal/discount split: `sp_/sb_/sd_spend` stay 0 and the whole `vc_spend` + `vm_spend` goes to `promo_deal` until the daily file replaces the day.
- The Product Diary tab was removed; its old tables are untouched. Projects now use `project_updates` (old `project_log` rows are copied over once by the v3 schema).
- Market tab: see the "Market tab (market intelligence)" section below. Re-running `09_market_research.sql` replaces the research library.

## Automatic hourly load (no manual upload)

**Power Automate (push, works with view-only access):** Scheduled cloud flow every hour →
SharePoint *Get file content* (the `Hourly_SSO_US_Data_Extraction -- hourlyUSA.xlsx` file, sheet `hourlyUSA`) → *HTTP* POST to
`https://<project>.supabase.co/functions/v1/pull-hourly` with headers `x-pull-secret: <PULL_SECRET>`,
`x-file-name: Hourly_SSO_US_Data_Extraction -- hourlyUSA.xlsx`, body = *File Content*. Add `x-dry-run: 1` for a test run
that writes nothing.

Columns read (Dec 2026 format): `report_date`, `report_hour` (the hour), `country`, `product_line`, `sku`, `asin`,
`ordered_units`, `ordered_nmv`, `ordered_gmv`, `glance_views`, `total_promo_spend` (= `vm_spend` + `vc_spend` + `coupon_spend`),
`ads_spend`, `ads_unit_sold`, `ads_click`, `ads_impression`, `ads_nmv`. The file holds ~8 days, newest first; only the newest
2 days are parsed per run (`x-days: N` to change, `x-days: 0` for all 8).

**Daily file** (`Daily_SSO_US_Data_Extraction -- USA.xlsx`, sheet `USA`, once a day): same endpoint, `x-file-name:
Daily_SSO_US_Data_Extraction -- USA.xlsx` (the name must contain "daily": days loaded from it are final and the hourly
flow no longer overwrites them). Reads `total_ads_spend` (= `ads_spend_sproduct` + `ads_spend_sdisplay` + `ads_spend_sbrand`),
`dsp_spend`, `total_promo_spend`, `price_discount_spend` / `best_deal_spend` / `lightning_deal_spend` / `point_promo_spend`,
`vm_spend`, `coupon_spend`, `glance_views`. Its newest days often carry ads only (no units / GMV / glance views yet):
those days are skipped (`openDaysSkipped` in the response) so the hourly numbers stay until the daily closes them.
Older exports (`usa_amz_sso_hourly -- usa`, `SSO Data Extraction Hourly`, `Yes4All_data_tusteam_<year>_daily`) are still read.

Promo subcategories: in the daily file `vc_spend` = `price_discount_spend` + `best_deal_spend` + `lightning_deal_spend`
+ `point_promo_spend` (checked on every row of the Dec 2026 workbook), so `promo_deal` = best + lightning + point,
`promo_discount` = price discount + `vm_spend` (as the old `VM_promo_spend`), `promo_coupon` = coupon; the three add up to
`promo`. When a file has both a combined column (`ads_nmv`, `ads_click`…) and the old per-type ones, the combined one is
used, never both.

**First run after deploying `pull-hourly`** (a GitHub commit does not update the deployed function; deploy
`index.ts`, `hourly.ts`, `xlsx.ts`):

1. Point the flow's SharePoint step at the new file, then test with headers `x-dry-run: 1`, `x-days: 0`, `x-force: 1`.
   Hourly: expect `kind: hourly`, `hourRows` > 0. Daily: `kind: daily`, `hourRows: 0`, the ads-only days listed in
   `openDaysSkipped`. Nothing is written.
2. Remove `x-dry-run`, keep `x-days: 0` and `x-force: 1`, run once to reload every day in the file
   (`x-force` because the unchanged-file check would otherwise skip a workbook already marked loaded).
   If the full hourly file exceeds the Edge CPU limit, use `x-days: 4` or similar instead.
3. Remove `x-days` and `x-force` for the usual sync (hourly: newest 2 days).

Parser checks (Node 22.18+): `node --test supabase/functions/pull-hourly/hourly.test.ts`.

**Pull (function downloads the link itself):**

1. Run `supabase_auto_ingest.sql` in the SQL Editor (creates `ingest_runs` and `replace_sales_days`).
2. Deploy `supabase/functions/pull-hourly/` (both files) as Edge Function `pull-hourly` with **Verify JWT off**.
3. Edge Function secrets: `PULL_SECRET` (any long random string), `HOURLY_FILE_URL` (the Excel sharing link).
   The link must download without a Microsoft login ("Anyone with the link", view only). If company policy blocks that,
   register an Azure app with Microsoft Graph application permission `Files.Read.All` (admin consent) and add
   `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` instead.
4. Enable the `pg_net` extension, then run the schedule block at the end of `supabase_auto_ingest.sql` (every hour at :07).
5. Check: `select * from ingest_runs order by ran_at desc limit 20;` — `ok` = loaded, `skipped` = file unchanged, `error` = message says why.

Each run replaces exactly the days present in the file (one transaction); days before `data_locks.lock_before` are never touched.

## Product Performance tab (Sales Performance + Product Performance, merged)

One page that scrolls top to bottom. Every section follows the period chosen in the scope bar; to look at the last 7 days, pick the *7 ngày* preset. `sales-performance.html` and `dashboard.html#sp` (the old Sales Performance links) open this tab. Monthly target and pace stay in Tracking Target only.

- **Scope bar (sticky):**
  - Period presets or a custom range, and a comparison (same period last year / previous period).
  - PIC → Main PL → Old PL: each list only offers values that exist under the one above.
  - Channel, Lifecycle, a search box (SKU / ASIN / name / PL / PIC) and Exclude SPT. Lifecycle (this tab only) is a checklist: every value ticked by default (incl. "(Trống)" for SKUs without one); untick NPD, Decline… to leave them out, at least one stays ticked; "Chọn tất cả" or the chip × ticks all again.
  - The breadcrumb line always states the scope, SKU count and dates.
  - Once you scroll, the bar folds to that line; *Bộ lọc ▾* opens it again.
- **Sections, top to bottom,** grouped under four headings (Kết quả → Nguyên nhân → Hành động → Khám phá). Each section states the question it answers; longer explanations sit behind the ⓘ next to a title, and the jump links in the scope bar mark the section being read.
  - **Kết quả · Overview:** main KPI tiles with 12-month sparklines (GMV as the dark lead tile) and two rows of secondary metrics with related ones side by side: MKT spend (MKT $, Ads $, TACOS, ACOS, Promo $, %Promo/GMV) and traffic & conversion (glance views, CR, CTR, CR Ads, Ads units, SKUs up / down).
  - **Kết quả · Trend:** main metric vs comparison, up to 3 rates, with the period slider under the chart.
  - **Nguyên nhân · Vì sao thay đổi (why it changed):** GMV change split into traffic (glance views), conversion (CR) and price (ASP). Only sales with glance views count: SKU/days without GV (SPT, hourly-only days) are left out of both bars of GMV, so they can sit below the GMV tile. The split is LMDI, so the parts add up exactly to the change. Drawn as a bridge: comparison GMV in grey, this period in blue, each part green (raised GMV) or red (lowered it) with its $ and % of the comparison GMV; a line above it states the change and its largest factor. Next to it, *Cơ cấu GMV theo Main PL*: a treemap in one hue, darker meaning a bigger share of GMV (5 steps of the dashboard blue, text contrast at least 6:1). Each tile shows GMV, share and CM3 %. Main PLs with at least 3% of GMV get a tile (up to 10; on phones at least 5%, up to 6); the rest fold into a grey “Khác” tile. A click filters by that Main PL and fades the others.
  - **Nguyên nhân · Drivers:** a table by Main PL / Old PL / SKU showing GMV, Δ %, the split of the change (traffic, CR, price; sales with GV only), %MKT/GMV and CM3 %, sorted by contribution to the change. The Δ $ bars live only in *kéo giảm / kéo tăng*, not in the table. Beside it, *kéo giảm / kéo tăng* lists the top 10 each way at the same level, names those that stopped selling. With no Main PL / Old PL filter set, a click on a group row (or on a *kéo giảm / kéo tăng* item) opens its SKUs inline under the row, several groups can be open at once, a click on a SKU opens its detail, and the *Lọc trang theo … ›* link at the bottom filters the page to that group. With a PL filter set, a click drills down one level as before. The level switch sits in the section header.
  - **Hành động · SKU table:** two views, *Gọn* (default, remembered per browser: SKU · Suggested Action · Trend 7 ngày · Tồn kho · GMV · Δ GMV · Units · %MKT/GMV · CM3 %) and *Đầy đủ* (adds PIC, Main PL / Old PL, ASP, Ads, ACOS, Promo, GV, CR). DOC, Tồn and Cover are one *Tồn kho* column (stock with DOC under it, OOS in red; cover in the tooltip); RRP shows under ASP only when the price is more than 2% off it; TACOS is in the %MKT/GMV tooltip; PIC hides while one PIC is filtered. The SKU column stays fixed when the table scrolls sideways. At most 6 rows show at once; the rest scroll under the fixed header. Above it one *Lọc nhanh* chip row filters the table: Suggested Action, then Trend 7 ngày (Declining, Growing, Chưa đủ data); the old stock-health chips (Stock risk, Overstock) were the same SKUs as Restock / Reorder / Overstock and are gone. Rows are the SKUs either old table showed; *Hiện cả SKU không có dữ liệu* shows every SKU in scope. Two exports: the old *SKU breakdown* file (now with Trend, DOC and Suggested Action added) and the old *Product Performance* file.
  - **Hành động · Profit & MKT:** by Main PL first, then by SKU. While the tab's Main PL / Old PL filters are on All, *CM3 theo Main PL* (horizontal bars of CM3 $, blue profit, red loss, labelled $ and %, the 8 biggest earners and the 8 biggest losses) and the *MKT × CM3* matrix (one dot per Main PL, split at the Main PLs' medians, the “đốt tiền” corner shaded red; its 5 biggest spenders get boxed labels that dodge each other and the plot edges) show one bar / dot per Main PL. Clicking one opens its SKUs in this section only (the tab filters stay as they are; “‹ Tất cả Main PL” goes back): bars per SKU, the matrix per SKU split at the medians of every SKU in scope, and the *MKT cao, CM3 thấp* table narrowed to that Main PL. With a Main PL or Old PL already filtered, the section shows SKUs straight away.
  - **Tồn kho** is no longer a section of this tab: the *Tồn kho vs nhu cầu* block lives in the Inventory Tracking tab (its code, `invCalc` / `invBlock`, stays in `v2.js`).
  - **Khám phá · Relationship explorer.**
- **Changes from the two old tabs, on request:**
  - No Target section.
  - The old Product Performance period selector (default 30 days) is gone: its GMV, Ads and TACOS columns, and the ads part of Suggested Action, use the period of the scope bar.
  - The separate 7-day KPI tiles, 7-day waterfall and Top Movers tables are gone; the 7-day preset covers them.
  - The YoY growth bar chart is gone; the SKU movers panel shows the same SKUs with $ and % change.
  - The log-scale *CM3 vs GMV* bubble chart became the *CM3 theo nhóm* bars (same CM3 estimate, read by group instead of by dot).
- **Drill-down:** clicking a driver row, a movers row or a treemap tile filters the whole tab (Main PL → Old PL → SKU); the breadcrumb steps back up. In the treemap, Main PLs beyond the 15 biggest (or under 0.5% of GMV) fold into a grey “Khác” tile; clicking it opens the group so each of them gets its own tile (“Quay lại” closes it), and picking one of them as the filter opens the group by itself. SKU rows open the SKU detail, which starts with the same Suggested Action, DOC and trend as the table.
- **Nothing is collapsed or hidden behind a toggle.**
- **Metrics and rules are unchanged** from the two old tabs:
  - The metric definitions and the RPCs (`sales_by_sku`, `sales_trend`).
  - The CM3 estimate and the Suggested Action rule.
  - Trend: always the latest 7 days vs the 7 before, ±15 %, whatever period is chosen.
  - Burn: GMV ≥ $100, has a cost stack, %MKT/GMV above the median and CM3 % below the median.
- When a comparison value is under 5 % of the current one, the tile shows "kỳ so sánh ≈ 0" instead of a huge percentage.

## BTR Tracking tab (Amazon Born To Run)

1. Run `supabase_btr.sql` once.
2. Turn the two exports into SQL (files land in the `--out` folder; paste them in the SQL Editor, never commit them):
   `python ingest_v2.py --out sql_out --btr "Born-to-run Alert - SSO.xlsx" --asin-inventory Yes4All_US_Inventory_<date>.xlsx`
   → `18_asin_inventory.sql` (run first: it also maps BTR ASINs to SKUs) and `17_btr_offers.sql`.
   Re-run with a newer alert file / inventory file whenever they change.
3. Redeploy `pull-hourly`: every hourly load then also writes sales per ASIN (`product_id`) to `sales_asin_daily`, shown per ASIN under each SKU.

How the tab counts:
- The alert file only gives the campaign: ST Start / ST End, submitted (and vendor responsible) quantity, product cost and Amazon's retention estimate. Sales, MKT and inventory are our own numbers.
- **Sold** = actual units of the SKU (`sales_daily`, all its ASINs, refreshed every hour) from ST Start to ST End. The part sold on the BTR ASIN (`sales_asin_daily`) is shown under it; a SKU's second ASIN (an Amazon listing error) is listed for its stock and sales.
  ASIN history before the hourly load started: `python ingest_v2.py --out sql_out --btr … --asin-inventory … --asin-backfill <daily export> <hourly files…> --asin-from 2026-08-22 --asin-to <last full day>` → `20_sales_asin_backfill.sql` (files oldest first; a later file wins for the days it covers).
- **Run-rate**: Est End Qty = Sold ÷ days passed × ST days (both inclusive; the current day counts by the hours loaded); Est % = Est End Qty ÷ Submitted qty.
- **Est. Retention** = (Vendor responsible qty − Est End Qty) × product cost × retention rate; the rate per offer is taken from Amazon's own estimate in the alert file (median of the other offers when missing).
- **Current MKT fee** = actual ads + promo of the SKU (`sales_daily`) in the same window.
- One row per SKU (its BTR ASIN); the SKU's other ASINs are listed under it for their stock. Inactive ASINs without stock are hidden.

## Monthly target, weekly target and PIC (from the target file + follow-up)

1. Run `supabase_weekly_targets.sql`, then `supabase_target_upload.sql`, once.
2. `python ingest_v2.py --out sql_out --month-target "SSO_US_<Mon>.<year>_Target_<date>_Team_*.xlsx" --target-month 2026-11-01 --pic-followup y4a_follow_up.xlsx [--pic-sheet Tracking_0925]`
   → `21_skus_pic_<yyyy_mm>.sql` (PIC + lifecycle per SKU from the follow-up; new SKUs added; rows without a PIC left out),
   `22_targets_<yyyy_mm>.sql` (columns AD units / AE GMV / AF Ads / AG Promo; replaces the month),
   `23_targets_weekly_<yyyy_mm>.sql` (the file's weekly split of units / Ads / Promo; weekly GMV follows weekly units).
   Run them in that order.
- Weeks are Sunday → Saturday, numbered from the first full week of the year (01/11/2026 → W44). The last week of a month runs to the month end, as in the file ("W47 (incl 29&30/11)": W47 = 22/11 → 30/11); the week after it starts the next day (01/12). Due date and auto-freeze follow the week's last day.
- Monthly Ads / Promo: from Dec.2026 the file's "Sau update" block (BY:BZ, the sums of the revised weekly Ads / Promo runs) is used, so the monthly MKT target equals the weekly split.
- **Stretch target** (Dec.2026 on, columns Y:AB "Stretch target units / GMV / Ads budget / promotion budget"): run `supabase_stretch_target.sql` once, then either the full load above (22_targets also writes `stretch_*`) or, for a month whose base target is already loaded, only the stretch part:
  `python ingest_v2.py --out sql_out --stretch-target "SSO_US_<Mon>.<year> Target_<date>.xlsx" --target-month 2026-12-01` → `24_stretch_targets_<yyyy_mm>.sql` (updates the SKUs already in `targets_monthly` for the month, nothing else).
  The Tracking tab's **Base target / Stretch target** toggle (next to the Target title) switches the target cards, gauges, run-rates, PIC / Product line progress, the SKU table and its export; the choice is remembered per browser. Months without stretch data keep Base (button disabled). The live race (now on the portal home, `live-race.js`) has its own Base / Stretch switch (remembered separately). The file has no weekly stretch split, so Lost sales / Tồn cao / Issue monitor and the Weekly Review stay on the base target.
- **Exclude SPT channel** (Tracking and Ads Performance tabs) is on by default; after that each tab remembers the last choice in the browser. Reset filters turns it back on.
- Weekly Review: the "Target theo tuần" table lists the month's weeks with target vs actual GMV / Ads / Promo / units; the weekly snapshot groups its columns by what they are measured against (GMV vs target, Ads vs ads budget, Promo vs promo budget). Months without weekly targets fall back to the monthly target prorated per day. A week across two months keeps all its days and is locked with both months' targets, also when only one of them has weekly targets yet (`reviewWeekDays` in `v2.js` and `freeze_review_week` follow the same rule). A locked week keeps the days and the target it was locked with in both tables (`review_weeks.week_from` / `week_end`, `review_week_targets`), whatever is uploaded or loaded later; it is marked "đã khóa". Only an admin re-freeze (`freeze_review_week(…, true)`, which the weekly notes SQL of `ingest_v2.py` runs for every week in the tracker) takes a new lock, from the targets stored at that moment.

**Update target page** (`target-upload.html`, opened from the account menu at the top right of the dashboard and the portal, or Ctrl K on the portal; it is not in the left menu. Leader and manager only: others get no menu item and a no-permission notice on the direct link). It checks the file, shows a preview, and saves once the leader or manager confirms. The scripts above still work beside it.

1. Pick the month (this month or one of the next two) and download the template (CSV; the upload takes .csv and .xlsx). It has one row per SKU shown on Tracking Target (`isInactiveSku` in `dashboard.js` is the one rule for hidden SKUs), prefilled with that month's own target, weekly target and stretch target; no value = blank.
2. Columns: `Tháng` (text, `T02/2027`), `SKU`, `Unit`, `GMV`, `Ads`, `Promo`, then `Unit` / `Ads` / `Promo` per week (`Unit 01/02–06/02`), then `Stretch Unit / GMV / Ads / Promo`. Only this template is accepted: a missing, renamed, extra or repeated column or another month rejects the file.
3. Weeks: locked review weeks (`review_weeks.frozen_at`) cut to the month, then the month's `targets_weekly` periods on the other days, then the remaining days split Sunday → Saturday, odd days at either end of the month as a week of their own. If these change after the download (a week gets locked), download the template again.
4. Upload `.xlsx` or `.csv` (also a CSV re-saved by Excel with `,` or `;`, decimal point or comma). Every bad cell is listed with row, column and reason: one of the four month numbers blank, not a number, negative, SKU not 4 letters / digits, SKU repeated. A row blank in all four = no target for that SKU.
5. The preview: new against current totals (current = the Tracking Target cards with Base, Exclude SPT off, all PICs, whole month), SKUs that lose their target, hidden ones included (a file replaces the month, it never adds), SKUs excluded because they are not on the dashboard, and two lines that open on click: SKUs that have no target now nor in the file, and SKUs whose weeks do not add up to the month (a gap under 1 unit or $1 is rounding).
6. The confirm button replaces the whole month in one transaction, or changes nothing. It is refused when the month's target, a locked week, the SKU list or a lifecycle changed since the preview: review the same file again. If no answer comes back the page says it does not know, and a request sent twice is saved once.
   - **Kept:** a blank stretch cell keeps that SKU's stored number for that metric; a locked week keeps its lock-time target, and the numbers typed for it are not saved. `skus` is never written.
   - **Gone:** a SKU without a target in the file loses its month target, its stretch and its open weeks. Hidden and unknown SKUs are never saved.
   - **Weeks:** a metric with every open week blank = month ÷ days of the month × days of the week (a number left alone in a locked week, as the template fills it in, is no split). Otherwise the weeks are as typed, blank = 0; the difference a locked week causes is not spread over the others. Weekly GMV = month GMV × the week's units ÷ the units of all weeks, or by day without units.
   - **Versions:** each confirm adds a row to `target_versions` (who, when, file, totals, every month and week row). The target it replaces is saved first as `before` when no version holds it yet (first upload of a month, or a script load since). There is no screen for them yet.
   - Everyone sees the new target on the next page load: the confirm writes a row to `ingest_runs` (source `target: upload`), which drops the copies kept by the dashboard, the portal home and the live race.
7. Tests: `node --test tests/target-file.test.mjs` for the file rules, the locked weeks of Weekly Review and the home copy; `node --test tests/target-upload-page.test.mjs` for confirming on the page; `supabase db query --remote=<test project> -f tests/target-upload.test.sql --yes` for the database (exit 0 = passed; it rolls back, and refuses to run without the table `public.test_database`, which only the test project has).

**Chỉnh PIC and Chỉnh SKU** (`pic-list.html`, `sku-list.html`, in the account menu next to Update target, or Ctrl K on the portal; not in the left menu). Separate from the target file. Chỉnh PIC is the table of product lines, Chỉnh SKU the table of SKUs: two pages, one script and one section (`#view-sku`), so an unsaved change on one is kept, and saved together, when going to the other.

- **Who:** leader and manager change every field, add and delete, on both pages. Chỉnh PIC is theirs only; a PIC gets Chỉnh SKU, where they change the lifecycle of their own SKUs (`skus.pic` = their `team_members.pic_name`), reads the others, and has no PIC picker. Viewer and guest get no menu item, a no-permission notice on the direct link, and an error from the database.
- **PIC goes with the product line:** it is chosen per Main PL and set on every SKU of it, hidden ones too; the database refuses a change that would leave a line with two PICs. A line that has two today shows "Nhiều PIC" until one is chosen.
- **Choices:** PIC = active names of `team_members`, or anybody who has a SKU. Lifecycle = NPD, Normal, Decline, Withdrawal, Obsoleted (the handbook's five), then any other value in use (Inactived, Turnkey…); no free text, because filters and alerts compare the exact value. The "Sắp hết hàng" alert counts only Normal, Introduction and Turnkey.
- **Product lines** are the Main PL names on the SKUs; there is no table of lines, so a line needs at least one SKU. "+ Thêm Product Line" moves the picked SKUs into a new name. "Sửa" renames a line, or merges it when the name exists already; two names that differ only by capitals are refused. When a whole line moves, its weekly reviews, action items and diary move with it.
- **Deleting a line** asks what happens to its SKUs: move to another line, hide (Inactived), or delete for good. Only SKUs with no sales, target or other history can be deleted (`sku_used`); the database checks it again.
- **SKU form:** name, ASIN (unique), Main PL, Old PL, category, lifecycle, selling type, channel, RRP. The SKU code itself is not editable. A new SKU needs SKU, ASIN, name and Main PL, and a PIC when the line is new; it gets sales from the next load.
- **File:** "Sửa bằng file" opens the two steps: 1 download a CSV of every SKU the person may edit, all fields filled in; 2 drop or choose the edited .csv or .xlsx. Only the SKU column is required: a missing column, an empty cell and a SKU not in the file all keep what is there. A SKU not on the dashboard is added. One changed PIC in a line applies to the whole line. Any wrong row refuses the whole file, with row, column and reason; nothing is saved before the review.
- **Market** matches some lines by name (`LINE_SKUS` in `market.js`, copied in `MARKET_NAMES` of `sku-file.js`; a test keeps them equal): the review warns when a rename touches one.
- **Hidden SKUs** are in the list, marked "Đang ẩn". Setting Inactived hides a SKU from every tab: the review says so first. Setting another value brings it back with its target and sales.
- **Saving:** changes are marked in the table, reviewed together, then saved in one transaction or not at all. In the review "Quay lại" has the focus and saving opens after 0.6 s, so a second Enter or a double click does not save; deleting SKUs and merging lines also need a tick. There is no undo button: the old values are in `sku_changes`. It is refused when somebody changed one of the values since the table was read. Each save adds rows to `sku_changes` and one to `ingest_runs` (source `sku: edit`), so everybody sees it on the next page load.
- A PIC change moves the SKU's past months to the new PIC too: only the current PIC is stored.
- `21_skus_pic_<yyyy_mm>.sql` (step 2 above) and `01_skus.sql` still overwrite the SKUs with the source files: do not run them any more once the team edits here.
- Tests: `node --test tests/sku-file.test.mjs` for the file and product line rules; `supabase db query --remote=<test project> -f tests/sku-edit.test.sql --yes` for the database (exit 0 = passed; it rolls back).


## Market tab (market intelligence)

Code: `market.js`, loaded by `market.html` (menu Sales Performance → Market; same login as the other dashboard pages). When Market is opened from another dashboard page (tabs switch inside the page), `v2.js` fetches `market.js` the first time (`loadMarket`). Flow: Portfolio → Product line → Spec → SKU / ASIN. No table, RPC or pipeline was added for it; it only reads what the dashboard already had.

**Two views**, picked in the left menu under Market (`market.html?view=daily` or `?view=managerial`; without the parameter the last view used opens). *Daily · PIC view*: a header card for the product line (one-sentence verdict, brand share bar, KPI ribbon), Action center, the filter panel of the line (period, specs, market incl. Y4A SKU), Sales mix (Yes4All + top 5 brands, the rest in one group) with ASP / BSR by group under it, Bảng ASIN (hover an ASIN for its image), Competitor price-drop alerts. *Managerial view*: a portfolio header card (verdict sentence, market mosaic where column width = market size, orange = Yes4All share and the dashed tick = share in the comparison period, KPI ribbon), Market opportunity map (quality of growth = Share Δ × Δ CM3 %, or attractiveness = size × growth), growth gap bars (Yes4All growth − market growth per line, in two equal halves, faster and slower than the market, each scrolling on its own; the card is as tall as the map), Portfolio scorecard, then a deep dive of one product line (verdict, brand share bar, KPIs, Market mix theo spec, competitive landscape / price ladder, máy tính Giá → CM3). Section titles state the finding and are computed from the same numbers as the charts; orange is used for Yes4All only.

**Filters.** The "Phạm vi" bar at the top of the page (PIC, Main PL, Product line, Kỳ, So với, Exclude SPT) applies to the whole tab. In the Managerial view the bar also has **Ẩn line đã withdrawal / không có SKU Y4A** (on by default, remembered per browser): it drops from the portfolio blocks and the deep dive list every product line with no Yes4All SKU still selling (all its SKUs Inactived / Withdrawal / Obsoleted, or none at all); the number in brackets is how many lines of the current PIC / Main PL it hides. The dashed "Lọc trong product line" bar (Specs, Brand, Fulfillment, Channel / Portfolio / Lifecycle of Yes4All SKUs) applies only to the blocks of the product line that is open; Y4A SKU filters never remove competitor ASINs.

**Sources.**

| Block | Source |
|---|---|
| Market size, share, growth, sales mix, price / units by week | Helium 10 weeks (`h10_asin_weekly`, see below). The research-file tables (`market_asin_weekly`, `market_brand_monthly`, `market_variation*`, `market_tables`, `market_reports`) are no longer read by the Market tab. |
| ASIN list and specs (Size, Color, Material, Type…) | competitor tables in `market_tables` + Yes4All SKUs of the line |
| Current price, 30 / 90-day average, Buy Box holder (Amazon or not), Amazon price, lowest New price, BSR, rating | `keepa_prices` (snapshot) |
| BSR by day of Yes4All ASINs (Daily view trend chart "BSR", BSR change in the ASIN table) | `keepa_rank_daily` (kept from 14/12/2026, one row per ASIN per day; competitors have no daily history) |
| Buy Box signal in Action center | `keepa_prices`: a Yes4All ASIN with no Buy Box, or a DI ASIN whose Buy Box is not Amazon's |
| GMV, CM3 %, Δ CM3 of Yes4All | `sales_trend_by_sku` RPC (month grain, last 27 months, one month per call because longer ranges can hit the database statement timeout for signed-in users) + the existing CM3 estimate, on the same months as the market data of the line |
| Giá → CM3 calculator | `cm3_inputs` RPC (cost stack V9.8) + weekly price / units history of the SKU |
| Stock signal in Action center | DOC of the SKUs already on the page |

**Rules worth knowing.**

- A product line = one line of the Market ASIN list (`market_lines` / `market_asins`). Its SKUs are the team's SKUs whose ASIN the list marks Yes4All, plus the rules of `LINE_SKUS` at the top of `market.js` (by Main PL / Sub PL; the narrower rule first). SKUs that no line claims are grouped by Main PL as lines with internal numbers only.
- Research files are static, so a period (1M / 3M / 6M / 1, 2 or 3 years) is the last N months **that the source of each line has**, and YTD runs from January to that last month,, not the last N months from today. The chip "Market data tới …" in the scope bar shows where the source ends. CM3 is computed on those same months.
- The Kỳ button opens one popup with the presets and a calendar (from / to date) for a custom period, kept per view. The same calendar months apply to every source, so a line without data in them shows as unavailable rather than falling back to other months. Monthly sources use the months the range covers for at least half of their days; the Daily view uses weeks with at least 4 of their 7 days in the range for up to 100 days, months beyond. The popup shows what the range becomes before it is applied, and the period in use (preset or custom) is printed next to the Kỳ buttons.
- The comparison period ("So với": kỳ liền trước / cùng kỳ năm trước) is chosen in the scope bar or the Daily filter panel (same setting). The cards above the Sales mix compare with it: totals and average per bucket in %, the Yes4All share in pp, and the biggest group of the comparison period.
- Share = Yes4All revenue ÷ revenue of all brands of the line in Helium 10.
- `SRC_UNITS` lists the files whose "revenue" column is really units (Soft Kettlebells: it matches Yes4All internal units, not GMV). Those lines are shown in units and are left out of the $ totals.
- Price-drop alerts are a price signal from Keepa (Buy Box at least 5% under the 90-day average), not confirmed deals.
- The ASIN table has "Copy … ASIN" buttons: every ASIN shown, and the ones missing from the Keepa export (add them to Keepa to get price, Buy Box and BSR). The ASINs of a line come from its research tables (any column holding an ASIN) and the team's SKUs.
- The Keepa export currently has no "Sales Rank: 30 / 90 days avg.", "Categories: Root" or sub-category rank columns (all empty in `keepa_prices`); adding them to the export fills them without code changes.
- Specs of an ASIN and the spec configuration of a line ("Classify ASINs") are saved in Supabase for a line of the Market ASIN list, shared by the team (`supabase_market_specs.sql`: `market_patch_specs` sets / removes some specs on one or more ASINs, `market_save_schema` replaces the line's configuration and carries renamed specs; PIC, leader, manager; viewers see the drawer read-only). Other lines, ASINs not in `market_asins` and local mode keep a temporary browser copy (`localStorage`). The browser never overrides Supabase on those lines: Supabase is the only source, the page only holds what it loaded.
- In the calculator the demand curve is anchored on the last 4 complete weeks of the SKU; an implausible SKU elasticity (outside −8…−0.3, or almost no price change) falls back to the elasticity between the ASINs of the line, and if there is none the units estimate shows "Data unavailable".

**Source coverage:** Supabase provides Keepa BSR history and deal type and timing for tracked ASINs. Sales metrics require Market Research or a Helium 10 export. The Keepa monthly estimate is available in local mode. Scheduled Keepa refresh, Helium 10 upload from Market, and shared edits from Classify ASINs are pending.

**Moving to Supabase:** [MARKET_INGEST.md](MARKET_INGEST.md) is the architecture and build plan for Helium 10 uploads from the Market tab and the scheduled Keepa pull (tables, Edge Functions, cron, dashboard changes, acceptance per phase).
- `supabase_market_ingest.sql` creates the six Market tables: `market_lines` (spec configuration per product line), `market_asins` (the ASIN list with specs), `keepa_products`, `keepa_daily`, `keepa_deals` (with a hidden flag a PIC can set) and `h10_asin_weekly`. It also sets member-only read access and the role-checked write RPCs (`market_set_specs`, `market_save_asin`, `market_set_line`, `market_hide_deal`). Applied and backfilled in production on 2026-12-17. The tab reads through `market_h10_catalog_v2` / `market_h10_batch_v2` (`supabase_market_h10_v2.sql`) and `market_keepa_daily_v2` (`supabase_market_keepa_daily_v2.sql`).
- `supabase_market_slim.sql` (applied 2026-12-17, the database was at its 500 MB limit) keeps in `h10_asin_weekly` only the weeks the tab counts (units and revenue > 0, not a repeated variation estimate) and moves the title to `h10_asin_titles`; `keepa_daily` keeps only `buybox`, `amazon`, `new`, `bsr`, `sub_rank`. The current rating, reviews, monthly sold and Buy Box owner stay in `keepa_products`. The removed data was exported to CSV first.
- `node tools/market_backfill.mjs` loads those tables (and `h10_asin_titles`) from the local files (`<keepa-data>` and `local-data/`), skipping the Helium 10 weeks and Keepa columns the database no longer keeps. Without flags it is a dry run that checks every row and writes nothing. `--apply` upserts the rows with `SUPABASE_SERVICE_ROLE_KEY` from `.env` (gitignored, never commit it). A re-run keeps edits made in the tab.

**Helium 10 import (local).** `python tools/h10_import.py EXPORT.zip [...]` reads Helium 10 Market Tracker exports (one with revenue, one with units, the same ASINs and weeks; the kind of each file is read from its numbers), copies them to `<keepa-data>/helium10/exports/` and rebuilds `local-data/h10_asin_weekly.json` (ASIN × week: units, revenue, days, brand, title, `dup_of`) and `local-data/market_asins.json` (the ASIN list with product lines) — gitignored business data, shaped like the Supabase tables they will become. `--build-only` rebuilds from the saved exports; a newer export wins for the same ASIN and week; `--replace NEW.zip NEW2.zip` makes the new exports the only ones (the old move to `exports/replaced/<time>/`). It also writes `local-data/h10_meta.json` (period of the exports, ASINs, import time): the source chip says "Market Helium 10 tới <last day> · tháng đủ: <last complete month>", and the managerial view shows "Helium 10 tới <last day>".

- Which lines: every line the ASIN list puts an ASIN in. Since 2026-12-17 Helium 10 is the only source of market sales: the lines that used a research file moved to Helium 10, whose weeks run to the latest import instead of mid-2026. Competitor specs and fulfillment of those lines were copied once from the research tables into `market_asins.attrs` / `ful` (`supabase_market_h10_v2.sql`). The weeks become research-style weekly rows of the line, so the line gets the full weekly treatment (sales mix by spec, price / units by week, units per ASIN). Source chip "Market Helium 10", scorecard pill "Helium 10".
- Weeks and months: Helium 10 weeks start on Sunday and the export clips the first and last week to its period. Every weekly source (research files too) is now spread over the days of each week, so a week across two months counts in both, and only months whose every day is covered are kept. Weekly charts use whole weeks only. When a 3-month window has no full comparison period in whole weeks, the daily view compares complete months.
- Loading (hosted): `market_h10_catalog_v2` returns the ASINs, the export period and a version; `market_h10_batch_v2` returns only the weeks the tab counts (units and revenue above 0, no `dup_of`), about 3 MB for all ASINs instead of about 10 MB. The browser keeps the series in IndexedDB until the version changes (a new import or a change of the ASIN list).
- Variation families: Helium 10 gives every child of some families the family's estimate (the same units in the same week; 18.7% of all units in the first export). In such a week the child with the most revenue keeps the units and the others carry `dup_of` and are not counted.
- Lines that share their competitor set (Combo Cable Attachment / Attachments, Balance Pads / Massage Balance Pads) are one market: the line with fewer SKUs stays out of the portfolio totals (pill "Helium 10 · trùng").
- The Yes4All SKUs of a line are those whose ASIN the list puts in the line as Yes4All, also in weeks without sales.

**Keepa API puller (local).** `tools/keepa_pull.mjs` fetches the full Keepa history of a list of ASINs and saves it on your machine; it writes nothing to Supabase and needs no npm package (Node 18+).

- Dashboard: the script writes `local-data/keepa_products.json`, `local-data/keepa_deals.json` and `local-data/keepa_daily/<ASIN>.json` (gitignored business data). Hosted Market pages read Supabase. Localhost reads those files by default. Open `market.html?market-source=supabase` on localhost to use the hosted data source.
- Keepa price chart: under the Sales mix, the ASP / BSR block has a third option, **Giá Keepa**: per group of the stack, the median of the visible ASINs' daily Keepa price (lowest New, else Buy Box; New is there on about 91 % of the days and within 0.1–0.3 % of the Buy Box), then the median of the days of each bucket. It is a listed price; ASP stays Helium 10 revenue ÷ units, the price things sold at. The hosted tab reads it with `market_keepa_daily_v2` (`supabase_market_keepa_daily_v2.sql`), which sends only BSR and that price.
- Sub Rank: the rank in the line's sub-category (set in Cấu hình line, else `market_lines.main_sub_category`). The ASP / BSR block has a **Sub Rank** option drawn like BSR, counting only ASINs whose own main sub-category is the line's (the daily `keepa_daily.sub_rank` is a rank there). The ASIN table has a Sub Rank column: the current rank there (`keepa_products.main_sub_rank`, else `sub_ranks` for an ASIN ranked there as a second sub-category) and its 7-day move; the tooltip shows the ASIN's own main sub-category when it differs.
- What they add in the Market tab: the snapshot of an ASIN is the more recent of the Keepa export and the API (also for the ASINs missing from the export); the trend chart gets "Giá Keepa", "BSR" and "Bán/tháng" by day for every ASIN of the list (competitors included, also in lines without a research file); the ASIN table gets "Bán/tháng" (Amazon's "bought in past month", a lower bound) and the sub-category rank in the BSR tooltip; the deal card lists price drops, lightning deals and coupons with start, end and depth.
- Market estimate from Keepa: every line without a monthly series in a research file (no file, a competitor table only, or a one-period snapshot) gets its market from `keepa_monthly`: per ASIN and complete month, units = Amazon's "bought in past month" averaged over the month, × the month's mean price; summed by brand over the line's ASINs (the list's ASINs of the line + the team's SKUs; children of one parent with an identical series count once). It needs at least one competitor with sales. The lines are marked "Keepa" (line picker group, scope chip, scorecard pill) and use the same blocks as a brand-monthly research file, with spec filters and spec stacks since the rows are per ASIN. Checked on Tricep Ropes against Helium 10 (same ASINs, 2025-01 → 2026-08): units and revenue ≈ 60% of Helium 10 (the badge is a lower bound and hidden under 50 / month), Yes4All share within 0.5–3.5 pt per quarter. So read the share, not the size; a Yes4All ASIN selling under 50 / month counts 0.
- Finding competitors: `tools/keepa_find.mjs` runs Keepa Product Finder per line (keywords, category, a price band around the line's Yes4All prices, 50+ sold / month, sorted by monthly sold) from a spec at `<out>/find.json`, adds the best sellers to the list with `fetch=lite`, and `--prune` drops the ones whose title fails the line's patterns and any Yes4All ASIN. About 11 tokens per query; the puller fetches `fetch=lite` ASINs without Buy Box and rating (1 token each; `--lite` does it for any run).
- Lines without a research table in Supabase: the ASINs the list puts in a line (`product_lines` of `keepa_products`) join its ASIN table, so their competitors show up with Keepa price, BSR, monthly sold and deals. Their specs come from `local-data/market_asin_attrs.json` (future table `market_asin_attrs`: `product_line`, `asin`, `brand`, `ful`, `attrs` as JSON), noted by hand from the research folder (segment, grip, finish, length…); they fill the spec columns and "Classify ASINs" like the columns of a research table, which wins where both have a value.

- Keys: put `KEEPA_API_KEYS=key1,key2` in `.env` at the repo root (in `.gitignore`; never commit a key). The script sends each call to the key with the most tokens and waits for the refill when none has enough (5 tokens / minute per key).
- Cost: about 4 tokens per ASIN (1 + Buy Box 2 + rating history 1). The length of the history does not change the cost, so every call takes all of it (prices and BSR from when Keepa started tracking the ASIN, "bought in past month" from about 08/2023).
- List: `<out>/asins.csv` with a column `asin` and optional `product_line`, `role` (Yes4All / competitor), `brand`, `sku`.
- Run: `node tools/keepa_pull.mjs` (all ASINs of the list; ASINs fetched in the last 20 hours are skipped, so an interrupted run resumes), `--asins B0…,B0…` (only these), `--build-only` (rebuild the CSVs from the saved files, no tokens), `--out DIR` (default `Documents/keepa-data` in your user folder; keep it outside the repo: it is business data). Other options are listed at the top of the script.
- Output: `raw/<ASIN>.json.gz` (the Keepa answer as is), `products.csv` (one row per ASIN: current price, Buy Box holder, BSR, main sub-category rank, monthly sold, rating, 30–365-day stats), `history.csv` (every change, UTC), `daily.csv` (one row per ASIN per US Pacific day from 2023: last / low / high, carried forward), `deals.csv` (price ≥ 10% under the median of the 30 days before for 2 hours or more, drops less than 6 hours apart counted as one; lightning deals; coupons; with start and end; `--deal-pct`), `categories.csv`, `runs.csv`.

## Inventory Tracking tab (tồn kho + incoming theo ETA mới)

Source: `For_Sales_Incoming_Tracker.xlsx` — sheets `01_AMZ_incoming_details` (hàng về kho Amazon, bán AVC), `02_Y4A_incoming_details` (hàng về kho Y4A — control được, request kéo về sớm), `04_AMZ_sellable details`, `06_ USA_Sellable INV`, `07_INT Sellable INV`. Sheet 03 (Wayfair) is not loaded.

**Setup (one time)**
1. Run `supabase_inventory_tracking.sql` in the SQL Editor (safe to re-run), then `supabase_inventory_daily.sql` (daily snapshot, see below).
2. Optional: redeploy `supabase/functions/ai-chat` so the chat box knows the new tables.

**One source for stock + incoming, loaded automatically.** The tracker file is the only source for `skus.salable_*`, `inventory_snapshot`, `incoming_weekly`, `asin_inventory` (BTR tab) and the new tables. There is no upload button: the data only comes in through the Edge Function `pull-inventory`, which writes through `inv_upload` → `inv_upload_finish`.
- **Power Automate flow "Y4A Inventory → Supabase"** (hourly): Power Automate posts the file (SharePoint *Get file content* → HTTP POST `https://<project>.supabase.co/functions/v1/pull-inventory`, headers `x-pull-secret: <INVENTORY_SECRET>`, `x-file-name: For_Sales_Incoming_Tracker.xlsx`, body = file content), or set secret `INVENTORY_FILE_URL` to the sharing link and call it with an empty body. The function detects the format from the sheet names (it still reads the old `USA Inventory Y4A-AMZ.xlsx` / sheet `report`, only for rollback). Test first with header `x-dry-run: 1` (parses, writes nothing, returns row counts). Unchanged files are skipped (`ingest_runs`, source `auto: tracker …`). If the function ever hits the Edge CPU limit, set `INVENTORY_COUNTRIES=USA` to load fewer rows.
- Do not load the old inventory file any more (old Power Automate flow, or `ingest_v2.py --inventory`): it would write `incoming_weekly` / `skus` with the old ETA logic.
- Check: `select ran_at, source, status, message from ingest_runs where source like 'auto: tracker%' order by ran_at desc limit 10;`

**What a load does**: each load replaces the previous file; USA lines are also appended to `incoming_eta_log` (one row per PO line per file date) so ETA changes are kept over time (`incoming_eta_changes`). It also refreshes `skus.salable_*`, `inventory_snapshot` and `incoming_weekly` (USA, team SKUs) so DOC / incoming on Tracking Target use the same data. Lines already past their ETA are counted in the week of the file date.

**Lịch sử tồn kho (daily snapshot)**: each load replaces the file, so a sheet that jumps (e.g. the AMZ sellable sheet falling to a few hundred units) or stops updating could not be traced. `supabase_inventory_daily.sql` adds `inventory_daily`: one row per team SKU per day (Vietnam time) with what the last load of that day said — sellable AMZ / Y4A, AMZ in-transit, open incoming AMZ / Y4A, the as-of date of each sheet, number of loads. A trigger on `inventory_uploads` (one row per load, written by `inv_upload_finish`) captures it, so the load function is unchanged and a failure only logs a warning. Days before the first live capture are rebuilt from `inventory_snapshot` + `incoming_eta_log` (`backfill = true`, no in-transit; incoming per warehouse is null when that warehouse had no incoming file that day). Only the last 90 days are kept (today and the 90 days before it): every capture deletes older days. Running the file again does not count as a load and never writes rebuilt rows into live days. The tab shows it above the *Tồn kho vs nhu cầu* block: a daily chart of the SKUs in the filters (30 / 60 / 90 days), split like *Incoming theo tuần*: stacked columns by Main PL, or by SKU once one Main PL is in scope (7 largest + Khác, same colours as the Incoming chart; AMZ + Y4A / AMZ / Y4A), or *Tổng AMZ / Y4A* lines with AMZ in-transit and incoming (◆ = the AMZ or Y4A total moved ≥ 40% vs the day before and it was not an arrival (incoming / AMZ in-transit fell by as much) or Y4A stock shipped to Amazon; ○ = the sheet's as-of date is 2+ days old). A Chart / Bảng toggle (as on *Incoming theo tuần*) swaps the chart for a day grid: one row per Main PL / SKU (a Tổng row first; on *Tổng AMZ / Y4A* one row per measure), one column per day with the newest on the right, a cell that moved ≥ 20 u and ≥ 40% vs the previous captured day tinted red ▼ / green ▲, ◆ / ○ on the day headers, and the change over the range in the last column. Export writes the totals and every SKU × day. Until the file is run the section reads `inventory_snapshot` (stock only).

**How the tab counts**
- `on_time_status` from the file: `normal`; `delay vs expected` = current ETA later than the original ETA (slip days = ETA now − ETA original); `delay vs current` = ETA already passed and the goods are not sellable yet (days past ETA = file date − ETA).
- ETA for projections: "ETA trong file", or "ETA thận trọng" = ETA + the average slip seen in the file for the same source × physical status (overdue lines: file date + 7 days).
- Forecast (USA only; `sales_daily` is Amazon US), **run once a week**, not on every page load: Edge Function `forecast-weekly` (pg_cron `forecast-weekly`, Sunday 22:23 UTC = Sunday 14:23 US Pacific = Monday 05:23 VN) → table `forecast_weekly` (one row per SKU per run week, past runs kept). Engine `supabase/functions/_shared/forecast_engine.mjs`: per SKU, 78 complete weeks of units; weeks far below the weeks around them (< 20%, stock-outs) are not scored and are refilled to fit, promo spikes (> 3×) are capped at 3× to fit; 7 models (MA4, MA8, MA13, SES, Holt damped, Croston, Ensemble) are backtested over 12 origins × 8 weeks; score = WAPE + |Bias| + 0.1 × MAPE, lowest wins. Backtest on 40 SKUs × 5 origins: 8-week total error 49% (the previous WAPE-only engine with a seasonal model: 63%). The tab reads the latest run (shifted to the current week, up to 4 weeks old); a SKU the run has no forecast for is computed in the browser with the same module and marked "tạm". Setup: run `supabase_forecast_weekly.sql`, deploy `supabase/functions/forecast-weekly` (Verify JWT off; it imports `../_shared/forecast_engine.mjs`), then `select public.forecast_weekly_enqueue();` once and check `ingest_runs` (source `forecast: weekly`).
- Projection (16 weeks): stock AMZ + Amazon incoming in the week − forecast → OOS week and lost units; a second line adds Y4A stock and Y4A incoming. Risk: OOS ≤ 2 weeks / within 8 weeks, PO past ETA, ETA slipped, high stock (> 26 weeks of total cover). Suggestions are rule-based; "🤖 AI phân tích" sends the risk SKUs and delayed POs to the `ai-recommend` Edge Function.

## VM deal tab (danh sách ASIN hỏi VM mỗi tháng)

A leader or manager opens one list per month (this month or a later one, US Pacific). While it is open the page suggests the SKUs to ask the VM (Amazon) a deal for, with the reason. Everybody who can sign in reads it. **Setup:** run `supabase_vm_list.sql` once.

- **Nothing about the SKUs is stored**: `vm_lists` holds only the month, its status and who opened it. The suggestions are worked out in the browser from the latest stock, arrivals and sales each time the tab opens (or ↻ Tải lại), and the page names the date of each file.
- **One MOC**: stock, AMS 3M, MOC 3M and the arrival date are the functions of the Inventory Tracking tab (`INV.stock`, `INV.ams`, `INV.m3`, `INV.moc`, `INV.etaFile` in `inventory.js`). `INV.fresh` reads the numbers and marks those of the Inventory tab as older; that tab reads its own again when it opens next, so both show the same MOC. Compared with 3 before rounding, shown with two decimals.
- **Day the deal starts**: no ASIN has a date yet, so the first of the month, or today (US Pacific) once that is past; shown as "Ngày tạm".
- **Arrivals that count**: every lot to the US, Amazon or Y4A warehouse, whose Current ETA (Original ETA when there is none) is from its file date up to the day before the deal starts. A lot past its ETA, or without any date, does not count.
- **All SKUs of `skus`**, also those with lifecycle Inactived, which the other tabs hide. The first row that fits decides:

  | SKU | Where | Reason |
  |---|---|---|
  | Channel contains "SPT" | Không được gợi ý | SPT, không tham gia VM deal |
  | No sales in 3 months, 20 units or more in stock (Y4A + AMZ, arrivals not counted) | Gợi ý | 3 tháng không có số bán (MOC "—") |
  | No sales in 3 months, 1 to 19 units (even with arrivals) | Không được gợi ý | 3 tháng không có số bán, tồn dưới 20 unit |
  | No sales in 3 months, no stock (even with arrivals) | Không được gợi ý | Hết hàng, 3 tháng không có số bán |
  | MOC above 3 | Gợi ý | MOC trên 3 |
  | MOC with the arrivals above 3 | Gợi ý | Hàng sắp về |
  | The rest | Không được gợi ý | MOC từ 3 trở xuống |

  A suggested SKU without an ASIN goes to "Thiếu ASIN" instead.
- **A read that fails or comes back empty** (stock, arrivals, sales) shows an error and suggests nothing.

## Tracking Target: tồn kho vs target (lost sales / tồn cao, replaces the DOC table)

Always measured against the **target** (`targets_weekly`, the weekly split of the month target; the monthly target spread evenly when a SKU has no weekly split). Price = target GMV ÷ target units of the month.

One card (**Tồn kho vs target**) with two views of the same simulation; the two headline tabs (Lost sales · Tồn cao) show the totals and switch the table below (the choice is remembered). "Cách tính" opens the explanation, "Mở tất cả product line" expands every row.

- **Lost sales theo product line** (expand to SKUs; the SKU code opens the Amazon listing, the row filters the dashboard):
  - Day by day from tomorrow to month end: the target units that current stock + incoming per week cannot cover. Incoming comes from the incoming tracker (new ETA). **ETA thận trọng** (default) moves goods already past their ETA / due this week one week later, because ETAs keep slipping; "ETA theo tracker" uses them as they are.
  - **Mốc forecast**: the inventory file the target was built on, stored per month in `forecast_baseline_inventory` / `forecast_baseline_incoming` (Nov-2026 = `Yes4All_US_Inventory_10282026.xlsx`, 28/10 09:05); daily inventory snapshots can be picked instead. The same simulation on the baseline gives the lost "if goods had come as planned": **Do hàng trễ** = lost − that; the rest is short even on plan.
  - **Δ tồn** = (current stock + incoming in the month + sold since the baseline) − (baseline stock + incoming in the month at the baseline).
  - Units whose original ETA was inside the month but moved past month end, and units past ETA, are tagged per SKU.
  - Nov-2026 check on real data (108 SKUs with a target, $419K target left from 11/11): even spread $11.3K · weekly target + tracker ETA $9.3K · **weekly target + cautious ETA $10.5K** (used) · if goods had come as the 28/10 file planned $4.2K.
- **Tồn cao theo product line**: stock left at month end in the same simulation, potential GMV at the target price, DOC for reference.
- **Issue monitor moved to the portal home page** (Cảnh báo SKU, second row **PIC ghi nhận & traffic**): *Block zipcode*, *Long shipping time*, *Lỗi listing* (PIC notes of the last 6 weeks of Weekly Review) and *Glance view giảm* (> 30% WoW, previous week ≥ 200 GV). Each tile shows **Lost $X (Y% target MTD)**: the PIC's estimate when a note has one for the SKU on a line naming that issue ("Lost ~$1,000", "Hụt $1106", "sức bán giảm khoảng 75%" × target GMV MTD), else the gap to the target GMV MTD. Opening a tile lists the SKUs with the PIC's note; "Lọc trong SKU Breakdown" opens `tracking-target.html?issue=<zip|ship|listing|gvDrop>` with the table filtered (removable chip in the SKU Breakdown panel). The same flags still label each SKU in the **Action gợi ý** column. The patterns and thresholds live in `v2.js` (`NOTE_RX`, `issueDefs`) and are mirrored in `home.js` (`NOTE_RX`, `EST_*`, `ISSUE_TILES`): change both together. Ineligible ads, Buy Box vs OPR and listing split (parent changed) are the other tiles of the same section (their own data, `supabase_sku_alerts.sql`).

**SKU Breakdown filter panel**: the Inventory health (DOC bucket) chips and the Action code chips are filters of the table, so they sit in the SKU Breakdown card together with *Inv > 0*, *GMV run-rate ≠ 0* and one "Xoá lọc" button (the page-level filter bar at the top is unchanged).

**Loading the price files and the forecast baseline** (Edge Function `pull-inventory`, same URL and `x-pull-secret` as the tracker flow; `supabase_pricing_baseline.sql` creates the tables, run once):
- Keepa export (its link is updated continuously): a Power Automate flow like the tracker one — *Get file content* of `US_Keepa_Raw_Auto.xlsx` → HTTP POST, header `x-file-name: US_Keepa_Raw_Auto.xlsx`. Detected from its first row; replaces `keepa_prices`.
- Optimal Pricing (`Yes4All_Optimal_Pricing_SKU.xlsx`, sheet *Optimal pricing*): POST it whenever the fixed prices change; replaces `price_reference`.
- Forecast baseline of a new month: POST the inventory file used for the target (old *report* format) with header `x-forecast-month: 2026-12`.

## Tracker file layout (USA_SSO_For_Sale_Incoming_tracker, from 17/11/2026)

`pull-inventory` reads both the new file and the earlier `For_Sales_Incoming_Tracker.xlsx` (the header row is found by its column names; USA only by default, `INVENTORY_COUNTRIES` to change):

| Sheet | Used for |
|---|---|
| `AMZ_Incoming_details` | Amazon PO lines (incoming to Amazon) |
| `Y4A_Incoming_details` | incoming to the Y4A warehouses, per SKU |
| `Sellable INV` | **column E `inv_y4a` only** (Y4A stock); its `inv_amz` is not used |
| `AMZ sellable inv details` | Amazon stock per ASIN: **column I `sellable_on_hand_inventory_units`** (summed per SKU); column M `sellable_in_transit_units` |
| `AMZ_incoming_pivot`, `Y4A_Incoming_pivot` | ignored |

- SKUs that are only in `AMZ sellable inv details` are added with Y4A stock 0.
- **AMZ in-transit** is kept apart (`inventory_sellable.amz_in_transit`). The part the incoming tracker does not already list for the same ASIN as shipped (Pipeline / In land transit) is added as incoming line `AMZ in-transit (VC)`, due this week (`amz_in_transit_new`); the rest is already counted through its PO lines, so nothing is counted twice. Nov-2026 file: 60,764 units in transit, 2,686 not in the tracker.
- Inventory Tracking shows the column **AMZ IN-TRANSIT** next to SALABLE AMZ.
