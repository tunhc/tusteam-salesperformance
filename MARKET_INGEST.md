# Market data ingest: Helium 10 uploads + scheduled Keepa pulls

Architecture and build plan for moving the Market tab's competitor data from local files to Supabase.
Written for the engineer or agent who implements it. Read it whole before writing code; section 10 lists the
decisions still open, with the default to use if nobody answers.

Status (2026-12-17): tables and backfill written and tested locally, **not run in production yet** (phase 0 needs
the owner's approval). `supabase_market_ingest.sql` creates the 6 tables, their read access and the RPCs;
`tools/market_backfill.mjs` loads them from the local files. Edge Functions and the upload UI are not built.
Local prototypes are the reference implementations:

| Prototype | What it does today | Becomes |
|---|---|---|
| `tools/h10_import.py` | Reads Helium 10 Market Tracker exports into `local-data/h10_asin_weekly.json`, `market_asins.json`, `h10_meta.json` | Edge Function `ingest-h10` + upload UI in the Market tab |
| `tools/keepa_pull.mjs` | Pulls the full Keepa history of every listed ASIN into `<keepa-data>/raw`, builds `keepa_products`, `keepa_daily`, `keepa_deals`, `keepa_monthly` | Edge Function `pull-keepa` (every hour, writes daily rows and deals itself); the script stays for local work |
| `tools/market_backfill.mjs` | Dry run by default; `--apply` upserts the local files into the 6 tables with the service-role key | one-time load (phase 5), re-runnable |
| `tools/keepa_find.mjs` | Keepa Product Finder: proposes competitors per line | stays local for now (section 9, phase 7) |
| `market.js` → `KEEPA_API`, `KX`, `loadH10()` | Reads the tables above from `local-data/` on localhost, `off` elsewhere | reads the same table names from Supabase |

The local JSON files already have the column names of the future tables, so the dashboard code changes little.

---

## 1. Goals and non-goals

Goals
- **Helium 10 (sales):** a team member uploads Market Tracker exports from the Market tab; the server parses them
  and the market numbers update. No local script, no SQL Editor.
- **Keepa (price, rank, deals):** current price of every listed ASIN refreshed about every 2 hours, BSR (root
  category and sub-categories) with it, Buy Box of Yes4All ASINs once a day, rating/reviews once a day, deals
  detected from the price history.
- Everything follows the patterns the repo already uses (section 2), so it deploys and runs like `pull-hourly`.

Non-goals
- **No sales estimate from Keepa.** Sales come from Helium 10. The Keepa "bought in past month" market estimate
  (`keepa_monthly`, `keepaMarket()` in market.js) is not ported; it stays a local fallback (phase 8 removes it).
- No change to modules outside the Market tab, except the shared `ingest_runs` log if you reuse it.
- No automatic competitor discovery in production yet.

## 2. House patterns to follow (already in the repo)

- **Scheduled server work** = Supabase Edge Function with "Verify JWT" **off**, authenticated by a header secret
  (`x-pull-secret`), called by `pg_cron` + `pg_net` with the secret read from Vault. See
  `supabase_auto_ingest.sql` step 3 and `supabase/functions/pull-hourly/index.ts`.
- **Browser-called functions** = "Verify JWT" **on**; the page calls `sb.functions.invoke(name, {body})`; the
  function resolves the user with `db.auth.getUser(token)` and checks `is_member_email` (and the role in
  `team_members` when needed). See `supabase/functions/ai-recommend/index.ts`.
- **Writes** go through `security definer` SQL functions granted to `service_role` only (e.g. `replace_sales_days`).
- **Reads**: RLS on, policies named `member read <table>` using `(select public.is_member())`, plus
  `ai_reader read <table>` (see PART B of `supabase_auth.sql`). New tables must get both.
- **Run log**: `ingest_runs` (one row per run: source, status, rows, message).
- **Large reads from the browser**: the project's API max rows is 1000, so a table read pages 1000 rows per request.
  Anything over a few thousand rows that the page needs at once must come from an RPC that returns one `jsonb`.
- **SQL files** are standalone, safe to re-run (`create … if not exists`, `drop policy if exists`), run once in
  the SQL Editor. Put this work in a new `supabase_market_ingest.sql`.
- **Tests**: Deno tests next to the function (see `pull-hourly/hourly.test.ts`).

## 3. Data flow

```
 Team member (Market tab)                              pg_cron, every hour
   │ upload 2 files (revenue + units)                    │ net.http_post + x-pull-secret
   ▼                                                     ▼
 Storage bucket market-uploads (private)            Edge Function pull-keepa
   │ path                                              │ 1. token status of each key (/token, free)
   ▼                                                   │ 2. due ASINs (market_asins × keepa_products.fetched_at)
 Edge Function ingest-h10                              │ 3. /product in batches of ≤100 ASINs, last 35 days of history
   │ parse, validate, preview (dry run)                │ 4. parse (shared module) → keepa_apply():
   │ h10_apply(): upsert weeks, mark family repeats    │    products, daily rows of the fetched days, deals
   ▼                                                   ▼
 h10_asin_weekly, ingest_runs                       keepa_products, keepa_daily, keepa_deals, ingest_runs
                 \                                   /
                  ▼                                 ▼
   market_lines (spec configuration) + market_asins (the ASIN list: line, role, specs, active)
                                     │   Classify ASINs, hide a deal, add an ASIN: market_* RPCs
                                     ▼
          market.js (Market tab) — reads tables / RPCs, same names as local-data/
```

No raw event table, no rank snapshots and no nightly rollup: one Keepa call returns every change of the history it
covers at the same token cost, so each fetch of an ASIN recomputes its daily rows and deals of the last 35 days
directly. Re-computing after a rule change means fetching again (~750 tokens for the whole list).

## 4. Tables (`supabase_market_ingest.sql`)

The SQL file is the reference (column comments included); this section is the summary. All 6 tables: RLS on,
`member read <table>` (`(select public.is_member())`) and `ai_reader read <table>` select policies, no insert /
update / delete policy, nothing for anon. The service role (Edge Functions, backfill) writes directly; team members
write only through the `market_*` RPCs below, which check the role in `team_members`.

| Table | One row per | Purpose (what the tab shows) | Written by, when |
|---|---|---|---|
| `market_lines` | product line (~36) | spec configuration of the line (`spec_schema`: specs, single / multi, allowed values, main / sub); `main_sub_category` = the Keepa sub-category whose rank is shown as Sub Rank | backfill seeds it (main sub-category = the one most ASINs of the line rank in); managers / leaders edit it in the tab |
| `market_asins` | ASIN × line (~865) | the ASIN list: role (Yes4All / competitor), SKU, `fetch_mode` (full / lite), active; `attrs` = specs noted from the research folder, `specs` = specs set in "Classify ASINs" (win over `attrs` and the research table; a key set to null = cleared), `ful` = fulfillment | backfill seeds it from `asins.csv` + `market_asin_attrs.json`; PICs add ASINs and classify in the tab |
| `keepa_products` | ASIN (~750) | what Keepa shows now: title, brand, image, price, Buy Box, BSR, Sub Rank (main + `sub_ranks` jsonb of all), rating, reviews, 30–365-day stats; ASIN table, hover cards, landscape | `pull-keepa`: every ASIN every 2 h, rating daily, Buy Box daily for Yes4All |
| `keepa_daily` | ASIN × US Pacific day | price last / low / high, BSR, Sub Rank, monthly sold, rating, reviews, Buy Box held by Amazon; trend charts, period comparison, competitor tracking | `pull-keepa` rewrites the days its fetch covers; backfill from 2023-01-01 (~743k rows, ~93 MB) |
| `keepa_deals` | deal | price drop / lightning deal / coupon with start, end, 30-day median reference, deal price, drop %; `hidden` (+ by, at, note) when a PIC hides it in Deals alert: the row stays, later fetches keep the flag | `pull-keepa` recomputes the last 35 days of each fetched ASIN (upsert, never deletes); backfill ~11.4k rows |
| `h10_asin_weekly` | ASIN × week | Helium 10 units and revenue: market size, share, sales mix, opportunity map, scorecard; `dup_of` marks a variation family's estimate repeated on a sibling | the upload dialog (`ingest-h10`); backfill ~94k rows from the two current exports |

Run log: the shared `ingest_runs` (source `market: …`), not a table of its own. Upload history = its rows with
source `market: h10 …`.

Primary keys: `market_lines (product_line)`, `market_asins (product_line, asin)` (+ index on `asin`),
`keepa_products (asin)`, `keepa_daily (asin, day)`, `keepa_deals (asin, type, start_utc)` (+ index on `end_utc`),
`h10_asin_weekly (asin, week_start)`.

Read RPCs (the API returns at most 1000 rows per request; these return one `jsonb`, null for non-members):
- `market_h10_series()` → `{meta: {period_from, period_to, weeks, asins, files, imported_at}, asins: [{asin, brand,
  title, week[], days[], units[], revenue[], dup_of[]}]}` (~2.7 MB for 606 ASINs × 155 weeks; replaces `h10_meta`).
- `market_keepa_daily(p_asins text[], p_from date)` → `[{asin, day[], buybox[], …}]` column-wise (one line of ~30
  ASINs over a year: ~1 MB).
- `keepa_products`, `market_asins`, `market_lines` and recent `keepa_deals` are small enough to read as tables.

Write RPCs (members only, role checked, the email of the caller recorded):

| RPC | Who | Does |
|---|---|---|
| `market_set_specs(line, asin, specs jsonb)` | manager, leader, pic | replaces the ASIN's `specs` |
| `market_save_asin(line, asin, role, brand, sku, active)` | manager, leader, pic | adds an ASIN to an existing line or changes it (`source` 'manual') |
| `market_set_line(line, spec_schema, main_sub, active)` | manager, leader | changes the line's configuration (`spec_schema` must hold a `specs` array) |
| `market_hide_deal(asin, type, start, hidden, note)` | manager, leader, pic | hides a deal (or shows it again) |

Existing tables stay untouched: `keepa_prices` and `keepa_rank_daily` (Keepa Excel export through
`pull-inventory`) feed the portal home and Tracking Target; `keepa_master*` (the Data team's daily dump, team ASINs
only) is another team member's pipeline. The Market tab takes the more recent of `keepa_prices` and
`keepa_products` per ASIN. Later, one Keepa daily table for the whole team would be `keepa_daily`, which already
holds the Yes4All ASINs with Sub Rank and rating; that needs the owners of the other pipelines to agree.

## 5. Helium 10 upload (`ingest-h10`)

### 5.1 The export format (Helium 10 Market Tracker, "Export" → zip with one csv)
```
"Current period: ","December 17, 2023 - December 5, 2026"
Product,"Product Name",Brand,Total,12/17/2023,12/24/2023,…,11/29/2026
B0XXXXXXXX,"<title>","<brand>","1,234.56","12.34",…
```
- One column per week; weeks start on **Sunday**. The first and the last column are **clipped to the period**:
  days of a column = next column's date − its date; the last = period end − its date + 1.
  (A 6-month export starting Mon 1 Jun had a 6-day first week; a period ending on a Monday gives a 2-day last week.)
- Numbers carry thousands separators. **Revenue** files have two decimals (`"1,234.56"`, `0.00`); **units** files
  are integers. The kind is read from the numbers, not the file name. A user exports the two separately: one upload
  = one revenue file + one units file for the same ASINs and period.
- A week of 0 for one ASIN is real (out of stock); a week of 0 for every ASIN would be an export gap (not seen so far).
- Helium 10 gives every child of some variation families the **family's** estimate: siblings show the same units
  in the same week. Measured: 18.7 % of units in a 6-month export, 20.4 % over 3 years. Summing them counts the
  family several times (5.4).

### 5.2 Flow
1. Market tab, button "Cập nhật số bán Helium 10" (members). Dialog: pick the 2 files (zip or csv), choose
   **Gộp** (merge, default) or **Thay toàn bộ** (replace; manager / leader only).
2. Browser uploads the files to Storage bucket `market-uploads` (private) under `h10/<yyyy-mm-dd>/<uuid>-<name>`,
   then calls `sb.functions.invoke('ingest-h10', {body: {paths, mode, dry_run: true}})`.
3. Function (Verify JWT on): checks membership and role, downloads the files, unzips (only `.csv` entries, no
   paths with `..` or a leading slash; max 10 MB unzipped per file), parses, validates, returns a **preview**:
   period, kind of each file, ASINs, weeks, repeated-family share, ASINs not in `market_asins` (shown, not loaded
   into any line), active `market_asins` of the covered lines missing from the export. Nothing is written yet.
4. User confirms → same call with `dry_run: false` → `h10_apply()` in one transaction, a row in `ingest_runs`
   (source `market: h10 merge|replace`, message: who, files, period, ASINs, weeks, repeat share). The dialog shows
   "Đã nạp … · dữ liệu tới <period_to>".

### 5.3 Validation (reject with a message the user can act on)
- Not a Market Tracker export (no "Current period" line, or the header is not `Product, Product Name, Brand, Total, <dates>`).
- Two files of the same kind, or periods / week columns that differ between the two files.
- An ASIN × week present in only one of the two files: load the rest, report the count.
- `period_to` in the future, or a period shorter than one week.
- File over the size limit; more than 2 files.

### 5.4 SQL functions (service_role only)
- `h10_apply(p_rows jsonb, p_mode text)`:
  replace mode deletes all of `h10_asin_weekly` first; then upserts `p_rows` on `(asin, week_start)` (newer upload
  wins, `source` = file name), then runs `h10_mark_repeats(min_week, max_week)`.
  Use `pg_advisory_xact_lock` so two uploads never apply at once.
- `h10_mark_repeats(p_from date, p_to date)`: within each parent family (parent from `keepa_products.parent_asin`),
  week and units value, the row with the most revenue keeps the units (ties: higher ASIN), the others get `dup_of`:
  ```sql
  update h10_asin_weekly w set dup_of = null where w.week_start between p_from and p_to;
  with r as (
    select w.asin, w.week_start,
           first_value(w.asin) over f as keep, count(*) over (partition by p.parent_asin, w.week_start, w.units) n
    from h10_asin_weekly w join keepa_products p on p.asin = w.asin
    where w.week_start between p_from and p_to and w.units > 0 and p.parent_asin is not null
    window f as (partition by p.parent_asin, w.week_start, w.units order by w.revenue desc, w.asin desc)
  )
  update h10_asin_weekly w set dup_of = r.keep from r
  where r.n > 1 and r.asin <> r.keep and w.asin = r.asin and w.week_start = r.week_start;
  ```
  Parents come from Keepa, so `pull-keepa` re-runs it over all weeks once a day (cheap: ~100k rows) after Keepa
  learns new parents.

### 5.5 Port, do not reinvent
`tools/h10_import.py` is the reference: `read_export()` (format, clipped days, kind detection), the pairing of
revenue and units, the family rule. Port it to TypeScript in `supabase/functions/ingest-h10/h10.ts` and keep the
Python tool working for local use. Acceptance: the same two exports give identical rows, unit / revenue sums and
repeat share through both (section 9).

## 6. Keepa pull (`pull-keepa`)

### 6.1 Keepa facts this design relies on (measured on our 760 ASINs, Dec 2026)
- Plan: 3 keys × 5 tokens / minute, each key its own bucket. A key holds at most **300 tokens** (60 minutes of
  refill, seen with `/token` on 2026-12-17), so tokens cannot be saved up. Real budget: ~15 tokens / minute,
  ~1,800 per 2 hours, ~21,600 per day. `/token` reports `tokensLeft` and `refillRate` and costs nothing.
- `/product` costs **1 token per ASIN** (up to 100 ASINs per request). `buybox=1` adds 2 per ASIN; `rating=1` may
  add 1; `offers` adds 6 per 10 offers (not used). `stats`, `history` and `days` change the payload, not the cost.
- The response includes the change history (`csv` arrays, `salesRanks`, `couponHistory`, …): with `days=35` each
  fetch returns every change of the last 35 days, so changes between two fetches are not missed and the 30-day
  median of a deal can be computed from the same response.
- Price changes are rare: 0.12–0.15 per ASIN per day (about weekly). Keepa records BSR about 2.7 times / day on
  its own; our request makes it refresh (80 % of ASINs were updated within 1 h before our fetch, 87 % within 2 h,
  98 % within 6 h).
- Buy Box price = lowest New price (landed) on 99.4 % of 36.6k ASIN-days. So competitors use `new` (1 token);
  Buy Box (holder, Amazon or not, FBA) is fetched for Yes4All ASINs only, once a day.
- Time: Keepa minutes → epoch ms = `(t + 21564000) * 60000`. Prices are cents, `-1` = no offer. Rating is ×10.
  The parsing exists in `tools/keepa_pull.mjs`: `kt`, `CSV_TYPES`, `seriesOf`, `mainSub`, `dailyOf`, deal detection
  in `build()`.
- Not measured by us, check in the Keepa API docs (or with one test call) before relying on it: the `days`
  parameter (history limited to the last N days). If `days` is missing, request
  `history=1` and keep only the changes after the previous fetch; the cost is the same, the payload larger.

### 6.2 Passes and budget (all ASINs = active rows of `market_asins`, distinct ASIN)
| Pass | Who | Every | Params | Tokens |
|---|---|---|---|---|
| price | all active | 2 h | `stats=365&history=1&days=35` | 1 / ASIN |
| daily | competitors with `fetch_mode` full | 24 h | + `rating=1` | 1–2 / ASIN |
| daily | Yes4All | 24 h | + `rating=1&buybox=1` | 3–4 / ASIN |

A daily fetch also counts as a price fetch. With ~750 ASINs (~176 Yes4All): ~9,000 + ~750 + ~600 ≈ 10.4k tokens
per day against ~21.6k produced (3 keys), and ≤ ~1,800 per 2 h. Room left: about 1,500 hot ASINs, or the Yes4All
Buy Box every 2 h instead of daily (+~4.2k / day).

### 6.3 One run (pg_cron every hour, minute 5; also callable by hand with `{"asins": […]}` for tests)
Cadence: **one run per hour, each ASIN's price every 2 hours** (half of the list per run). The 3 keys refill
900 tokens per hour and hold at most 900, so each run starts with a full budget and nothing refilled is wasted.
A run needs ~430 tokens today (~375 price + ~55 daily share), so half the budget is headroom: up to ~1,700 hot
ASINs, and a failed run is caught up an hour later.

| Cadence (cron) | Tokens per run, today | Headroom | A failed run waits | Note |
|---|---|---|---|---|
| every 2 h | ~860 of 900 | ~40 ASINs | 2 h | half of the refill expires unused |
| **every 1 h (default)** | ~430 of 900 | ~50 % | 1 h | |
| every 10 min | ~70 of 150 | ~50 % | 10 min | 144 runs a day |

The cadence is only the cron expression (`'5 * * * *'`); the function decides what to fetch from the due list, so
changing it needs no code change. Price every hour for every ASIN also fits (~810 of 900 per run, ~19.4k of 21.6k a
day) by setting the hot interval to 1 h, at the cost of the headroom.

1. `x-pull-secret` check (Edge secret `KEEPA_PULL_SECRET`; keys in Edge secret `KEEPA_API_KEYS`, comma-separated).
2. `/token` for each key; budget = Σ tokensLeft − reserve (20).
3. Due list, oldest first, cut at the budget:
   - daily pass: ASINs whose `last_daily_fetch` is older than 24 h, at most 1/24 of them per run (spread over the day);
   - price pass: the quota is `ceil(active ASINs × run cadence ÷ 2 h)` (= half the list per hourly run) of the
     oldest `fetched_at`, plus any ASIN older than 2 h 15 min (catch-up after a failure). The quota is what spreads
     the list into two halves; without it every ASIN fetched in the first run would come due in the same run again
     two hours later.
4. Group by params, ≤100 ASINs per request, send each request to the key with the most tokens; on HTTP 429 stop
   and log. A run is ~5 requests of 100 ASINs, well inside the Edge wall-clock limit.
5. Parse (shared module, 6.5) and call `keepa_apply(p jsonb)` (service role) once per run, in one transaction:
   - upsert `keepa_products` (current values, `sub_ranks`, `fetched_at`; `last_daily_fetch` for the daily pass;
     `no_listing` when Keepa returns no title); a sub-category name Keepa has not named yet is fetched with
     `/category` (~1 token) and stored in `main_sub_category`;
   - upsert `keepa_daily` for the US Pacific days the response covers (all 35, so a late Keepa correction lands
     too): last / low / high of the day, the value carried in from the day before counts. Same rules as `dailyOf()`;
   - upsert `keepa_deals` of the last 35 days of each fetched ASIN, never touching `hidden*` and never deleting
     (a deal that no longer qualifies after a correction stays; rare). Same rules as `build()` (`DEAL_PCT=10`,
     `DEAL_H=2`, `DEAL_GAP_H=6`); the 30-day median comes from the same response.
6. Write a row in `ingest_runs` (source `market: keepa`; key suffixes only, never a full key, no ASIN or price in
   `message`).

### 6.4 Once a day (the first run after 08:00 UTC = 00:00 PT)
- `h10_mark_repeats('-infinity', 'infinity')`, for parents Keepa learned since.
- Nothing else: daily rows and deals are written by every run.

### 6.5 Shared parsing code
Move the pure parsing of `tools/keepa_pull.mjs` (`kt`, `CSV_TYPES`, `seriesOf`, `mainSub`, `dailyOf`, deal
detection) into `supabase/functions/_shared/keepa_parse.js` (plain ES module, no imports, no Node or Deno APIs)
and import it from both the Edge Function and the Node tool, so local and server agree. Same for the Helium 10
parser if you want the Node side to use it (the Python tool can stay as is).

### 6.6 Backfill (once, local): `tools/market_backfill.mjs`
Loads all 6 tables from the files the local tools already built (header of the script lists them): the ASIN list
and its research specs, `keepa_products` (+ `sub_ranks` from `raw/*.json.gz`), `keepa_daily` from 2023-01-01,
`keepa_deals`, and the current Helium 10 weeks. Keepa tables keep only the ASINs of the list.
- `node tools/market_backfill.mjs` = dry run: builds and checks every row (keys, duplicates, ASIN format, roles,
  lines), prints counts and date spans, writes nothing. Takes ~10 s.
- `--apply` writes through the REST API with `SUPABASE_SERVICE_ROLE_KEY` from `.env` (gitignored, never commit it),
  upsert by primary key in batches, 4 requests at a time; a table is written only when its checks passed; one
  `ingest_runs` row per table. `market_lines` / `market_asins` are seeded only (existing rows kept, so edits made
  in the tab survive a re-run). `--only <tables>` for part of it.
- Tested on 2026-12-17 against a local Postgres (pglite) with the real files: the SQL runs twice cleanly, every
  row loads, RLS / role checks / hide-deal / seed re-run behave as described.

## 7. Dashboard changes (`market.js`)

- `KEEPA_API.source`: `local` on localhost (unchanged), `supabase` once the tables exist (a constant flipped in
  the release, or detected by a cheap `select … limit 1`). `KX.rows()` / `KX.daily()` already read Supabase
  tables with the same names.
- **Helium 10 weeks**: ~94k rows, too many to page at 1000: `market_h10_series()` (section 4). `loadH10()` expands
  it into the rows it builds today and takes `h10_meta` from its `meta`. Cache in `sessionStorage` keyed by
  `meta.imported_at`.
- **Daily history**: `KX.daily()` calls `market_keepa_daily(asins, from)` instead of paging the table.
- `keepa_products` no longer carries `product_lines`, `role`, `our_skus`, `list_brand`: in Supabase mode `KX` fills
  them from `market_asins` (same values the local build writes).
- `market_asins`: plain table read. `attrs` replaces `market_asin_attrs`; `specs` replaces the browser's
  `mk-asin-map-v1`, and `market_lines.spec_schema` replaces `mk-spec-schema-v1`: Classify ASINs saves through
  `market_set_specs` / `market_set_line`. On first load in Supabase mode, offer once to push what the browser still
  holds in localStorage.
- `keepa_deals`: read only deals running or ended in the last 30 days (filter on `end_utc`), as the UI shows;
  hidden ones out of the list and the counts, with a "Đã ẩn (n)" toggle to see them; a hide button per row
  (`market_hide_deal`, optional note).
- The upload dialog (5.2) and a small "Danh sách ASIN" editor (`market_save_asin`: add an ASIN to a line with its
  role, deactivate).
- `keepaMarket()` and `keepa_monthly` stay only as the local fallback; in Supabase mode `keepa_monthly` does not
  exist and the code path is skipped silently.
- Keep: research files win over Helium 10 for the same line; weeks spread over days into months; only complete
  months; family repeats counted once; lines sharing competitors counted once in portfolio totals; the source chip
  "Market Helium 10 tới <period_to> · tháng đủ: <last complete month>".

## 8. Security (the repo is public)

- Never commit: keys, the service-role key, exports, `local-data/`, `<keepa-data>`, ASIN lists, test files made
  from real exports. Tests use small synthetic exports.
- Secrets live in Edge Function secrets (`KEEPA_API_KEYS`, `KEEPA_PULL_SECRET`) and Vault (the cron's copy of
  the pull secret). Logs show key suffixes only.
- RLS: members read; the service role writes; members write only through the `market_*` RPCs, which check the
  role (viewers cannot write). Storage bucket `market-uploads`: private,
  insert for members under `h10/`, no public read; the function reads with the service role.
- `ingest-h10` checks membership on every call and the role for replace mode; it unzips only `.csv` entries with
  safe names and enforces size limits.
- Why Supabase cron rather than GitHub Actions: the same pattern as `pull-hourly`, exact schedule, and Edge logs
  are private (Actions logs of a public repo are public).

## 9. Build order and acceptance

| Phase | Work | Done when |
|---|---|---|
| 0 | `supabase_market_ingest.sql` (tables, policies, RPCs) — **written, tested locally** | **Approved by the owner before running in production.** Tables exist, RLS on, a member can read, anon cannot |
| 0b | Backfill: `tools/market_backfill.mjs --apply` — **written, tested locally**; can run right after phase 0, before the functions exist | Row counts as the dry run (section 11); `keepa_daily` covers 2023-01-01 → the day of the local pull |
| 1 | Shared parsers (`_shared/keepa_parse.js`, `ingest-h10/h10.ts`) + Deno tests on synthetic files | Tests pass; clipped weeks, kind detection, family repeats and Keepa time / price conversions covered |
| 2 | `ingest-h10` + Storage bucket + upload dialog | The two current exports loaded through the dialog give the same row count, unit sum, revenue sum and repeat share as `python tools/h10_import.py --build-only` |
| 3 | `pull-keepa` + `keepa_apply()` + cron every hour (needs the Edge secrets) | Over 24 h: every active ASIN fetched 11–13 times, each run uses ≤ ~half the budget, no error in `ingest_runs`, tokens never run out, Yes4All ASINs have a Buy Box from today; `keepa_daily` of a past day matches the local build from the same raw data on a sample of ASINs; deals match |
| 6 | Dashboard in Supabase mode | Managerial hero, scorecard and a deep dive show the same numbers in local and Supabase mode for the same data; source chip shows the Helium 10 date |
| 7 | Competitor suggestions (optional) | `keepa_find.mjs` output goes to a review list instead of straight into the ASIN list |
| 8 | Cleanup | Local-only Keepa market estimate removed or kept behind localhost; README updated |

Run the repo's existing checks before each commit: grep the staged diff for keys and credentials, stage files one
by one, never `supabase/.temp/`.

## 10. Open decisions (default if nobody answers)

1. Who may upload Helium 10: **any member merges, manager / leader replace**.
2. Sub-category rank: **store all (`sub_ranks` jsonb) and the main one in columns** (decided). The tab shows the
   rank in the line's `main_sub_category` by default, BSR on a toggle.
3. ~~Rank snapshots~~: dropped (2026-12-17). Daily rows and deals are computed from the history each fetch returns.
4. Buy Box for Yes4All ASINs **daily** (not every 2 h: 3 tokens each).
5. Tiers: dropped for now; every active ASIN every 2 h. Add a column when the list outgrows the budget.
6. Helium 10 cadence: users upload when they export (no reminder). Possible later: a chip turns grey when
   `period_to` is older than 45 days (the dashboard already greys out old sources).
7. Deals: a PIC can **hide** a deal (decided 2026-12-17): the row stays with who / when / note, later fetches keep
   the flag, the tab leaves it out of the list and the counts.

## 11. Reference: what the local prototypes produce today

Dry run of `tools/market_backfill.mjs` on 2026-12-17 (size = local Postgres, tables + indexes):

| Table | Rows | Span | Size |
|---|---|---|---|
| `market_lines` | 36 | | < 0.1 MB |
| `market_asins` | 865 (745 distinct ASINs; 211 with research specs) | | 0.3 MB |
| `keepa_products` | 745 (21 products no longer in the list left out) | | 0.5 MB |
| `keepa_daily` | 742,839 | 2023-01-01 → 2026-12-16 | 93 MB |
| `keepa_deals` | 11,438 | 2023-01-06 → 2026-12-16 | 2.4 MB |
| `h10_asin_weekly` | 93,930 (606 ASINs × 155 weeks, 25 lines) | 2023-12-17 → 2026-12-05 | 28 MB |

`keepa_daily` grows ~275k rows (~35 MB) a year. One research-folder spec row (Double D Handles, B086YMVRZ5) has no
matching ASIN in the list and is not loaded.
- Lines with a research file (Supabase `market_asin_weekly` / `market_brand_monthly`) keep it as their source.
