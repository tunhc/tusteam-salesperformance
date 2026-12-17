# Market data ingest: Helium 10 uploads + scheduled Keepa pulls

Architecture and build plan for moving the Market tab's competitor data from local files to Supabase.
Written for the engineer or agent who implements it. Read it whole before writing code; section 10 lists the
decisions still open, with the default to use if nobody answers.

Status (2026-12-17): designed, not built. Local prototypes exist and are the reference implementations:

| Prototype | What it does today | Becomes |
|---|---|---|
| `tools/h10_import.py` | Reads Helium 10 Market Tracker exports into `local-data/h10_asin_weekly.json`, `market_asins.json`, `h10_meta.json` | Edge Function `ingest-h10` + upload UI in the Market tab |
| `tools/keepa_pull.mjs` | Pulls the full Keepa history of every listed ASIN into `<keepa-data>/raw`, builds `keepa_products`, `keepa_daily`, `keepa_deals`, `keepa_monthly` | Edge Function `pull-keepa` (every hour) + nightly SQL rollups; the script stays for backfill and local work |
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
   ▼                                                   │ 2. due ASINs (market_asins × keepa_products.last_*)
 Edge Function ingest-h10                              │ 3. /product in batches of ≤100 ASINs
   │ parse, validate, preview (dry run)                │ 4. keepa_apply(): products, price events,
   │ h10_apply(): upsert weeks, mark family repeats    │    rank snapshot, Buy Box, run log
   ▼                                                   ▼
 h10_uploads, h10_asin_weekly                       keepa_products, keepa_price_events,
                                                    keepa_rank_snap, keepa_buybox, keepa_runs
              \                                      │
               \                     pg_cron nightly │ keepa_rollup(): keepa_daily, keepa_deals,
                \                                    │ retention; h10_mark_repeats() refresh
                 ▼                                   ▼
             market_asins (the ASIN list: product line, role, tier, active)
                                     │
                                     ▼
          market.js (Market tab) — reads tables / RPCs, same names as local-data/
```

## 4. Tables (`supabase_market_ingest.sql`)

All tables: RLS on, `member read` + `ai_reader read` select policies, no insert/update/delete policies (writes only
through the service-role functions below). Sketch; adjust types if needed, keep the names.

```sql
-- The ASIN list: which ASINs the Market tab follows, in which product line, as Yes4All or competitor.
-- Replaces <keepa-data>/asins.csv. One ASIN may be in several lines.
create table if not exists market_asins (
  product_line text not null,
  asin         text not null check (asin ~ '^B0[A-Z0-9]{8}$'),
  role         text not null check (role in ('Yes4All', 'competitor')),
  brand        text,
  sku          text,                 -- Yes4All only
  source       text,                 -- 'research folder', 'Keepa finder: …', 'manual', …
  tier         text not null default 'hot' check (tier in ('hot', 'cold')),  -- hot = price every 2 h, cold = daily
  active       boolean not null default true,
  added_by     text, added_at timestamptz not null default now(), note text,
  primary key (product_line, asin)
);

-- ---------------- Helium 10
create table if not exists h10_uploads (
  id           bigint generated always as identity primary key,
  uploaded_by  text not null, uploaded_at timestamptz not null default now(),
  mode         text not null check (mode in ('merge', 'replace')),
  files        jsonb not null,       -- [{name, storage_path, sha256, kind: 'revenue'|'units', asins, weeks}]
  period_from  date, period_to date, -- the "Current period" line of the exports; period_to = last day of data
  asins int, weeks int, rows_loaded int,
  repeat_units_pct numeric,          -- share of units that were a family estimate repeated on siblings
  status       text not null check (status in ('preview', 'loaded', 'replaced', 'error')),
  message      text
);
create table if not exists h10_asin_weekly (
  asin        text not null,
  week_start  date not null,         -- Sunday, or the period start for a clipped first week
  days        smallint not null,     -- 7, fewer for a week clipped by the export period
  units       numeric not null,
  revenue     numeric not null,
  brand       text, title text,
  dup_of      text,                  -- sibling ASIN that keeps this family estimate (see 5.4); null = counted
  upload_id   bigint references h10_uploads(id),
  imported_at timestamptz not null default now(),
  primary key (asin, week_start)
);
-- what the dashboard shows as "Helium 10 tới …"
create or replace view h10_meta as
  select min(period_from) period_from, max(period_to) period_to,
         (select count(distinct asin) from h10_asin_weekly) asins,
         (select count(distinct week_start) from h10_asin_weekly) weeks,
         max(uploaded_at) imported_at
  from h10_uploads where status = 'loaded';

-- ---------------- Keepa
create table if not exists keepa_products (   -- current state, 1 row per ASIN, overwritten by each fetch
  asin text primary key,
  title text, brand text, list_brand text, manufacturer text, model text, color text, size text,
  parent_asin text, variations int, root_category text,
  image text,             -- main image file name on m.media-amazon.com/images/I/ (product.images, MAIN), for hover cards
  main_sub_category_id bigint, main_sub_category text, main_sub_rank numeric, bsr numeric,
  new numeric,            -- lowest New price incl. shipping (landed), USD: the price shown for competitors
  amazon numeric, list_price numeric, offers_new int,
  new_avg30 numeric, new_avg90 numeric,                    -- from Keepa stats, used for deal detection
  buybox numeric, buybox_seller text, buybox_is_amazon boolean, buybox_is_fba boolean,   -- Yes4All daily pass only
  buybox_avg30 numeric, buybox_avg90 numeric,
  rating numeric, reviews int, monthly_sold int,           -- monthly_sold comes free; not used for market size
  coupon_pct_now numeric, coupon_usd_now numeric, lightning_deal_now numeric,
  listed_since timestamptz, tracking_since timestamptz,
  keepa_last_update timestamptz,     -- product.lastUpdate: when Keepa itself last refreshed it
  last_price_change timestamptz,
  last_price_fetch timestamptz,      -- our last 1-token fetch
  last_daily_fetch timestamptz,      -- our last daily pass (rating, Buy Box for Yes4All)
  no_listing boolean not null default false   -- Keepa returned no title: skip daily history requests
);
-- one row per change of a price-like value (Keepa csv history), never per fetch
create table if not exists keepa_price_events (
  asin   text not null,
  metric text not null,   -- new | amazon | list_price | lightning_deal | buybox | coupon_pct | coupon_usd | offers_new
  ts     timestamptz not null,   -- when Keepa saw the change
  value  numeric,                -- null = no offer / out of stock at that moment
  primary key (asin, metric, ts)
);
-- one row per ASIN per fetch: rank changes continuously, so it is sampled
create table if not exists keepa_rank_snap (
  asin text not null, fetched_at timestamptz not null,
  keepa_at timestamptz,          -- keepa_last_update at fetch time (how fresh the rank is)
  bsr numeric, root_category text,
  main_sub_category_id bigint, main_sub_rank numeric,
  sub_ranks jsonb,               -- {"<category id>": rank, …} every sub-category the ASIN ranks in
  primary key (asin, fetched_at)
);
create table if not exists keepa_buybox (       -- Yes4All ASINs, daily pass
  asin text not null, fetched_at timestamptz not null,
  price numeric, seller_id text, is_amazon boolean, is_fba boolean,
  primary key (asin, fetched_at)
);
create table if not exists keepa_daily (        -- nightly rollup; same columns as local-data/keepa_daily/<ASIN>.json
  asin text not null, day date not null,        -- US Pacific day
  buybox numeric, buybox_low numeric, amazon numeric, new numeric, new_low numeric,
  bsr numeric, bsr_best numeric, sub_rank numeric, rating numeric, reviews int, offers_new int,
  buybox_is_amazon boolean,
  primary key (asin, day)
);
create table if not exists keepa_deals (        -- nightly; same columns as local-data/keepa_deals.json
  asin text not null, type text not null, metric text, start_utc timestamptz not null, end_utc timestamptz,
  hours numeric, ref_price numeric, deal_price numeric, drop_pct numeric, coupon text,
  primary key (asin, type, start_utc)
);
create table if not exists keepa_categories (id bigint primary key, name text);
create table if not exists keepa_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(), finished_at timestamptz,
  pass text,                       -- price | daily | mixed
  asins_due int, asins_requested int, asins_ok int, asins_missing int,
  tokens_before int, tokens_used int, tokens_after int,
  keys jsonb,                      -- [{"key": "…abcd" (last 4 only), "left": n}]
  status text not null, message text
);
```

Existing tables stay: `keepa_prices` and `keepa_rank_daily` (from the Keepa Excel export through `pull-inventory`)
feed the portal home and Tracking Target. The Market tab already takes the more recent of `keepa_prices` and
`keepa_products` per ASIN; keep that until the export is retired.

Indexes: `keepa_price_events (asin, ts desc)`, `keepa_rank_snap (fetched_at)`, `h10_asin_weekly (week_start)`,
`market_asins (asin)`.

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
   into any line), active `market_asins` of the covered lines missing from the export. Writes `h10_uploads` with
   status `preview`.
4. User confirms → same call with `dry_run: false, upload_id` → `h10_apply()` in one transaction, status `loaded`,
   a row in `ingest_runs` (source `h10`). The dialog shows "Đã nạp … · dữ liệu tới <period_to>".

### 5.3 Validation (reject with a message the user can act on)
- Not a Market Tracker export (no "Current period" line, or the header is not `Product, Product Name, Brand, Total, <dates>`).
- Two files of the same kind, or periods / week columns that differ between the two files.
- An ASIN × week present in only one of the two files: load the rest, report the count.
- `period_to` in the future, or a period shorter than one week.
- File over the size limit; more than 2 files.

### 5.4 SQL functions (service_role only)
- `h10_apply(p_upload_id bigint, p_rows jsonb, p_mode text)`:
  replace mode deletes all of `h10_asin_weekly` and sets earlier uploads to `replaced`; then upserts `p_rows`
  on `(asin, week_start)` (newer upload wins), then runs `h10_mark_repeats(min_week, max_week)`.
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
  Parents come from Keepa, so the nightly job re-runs it over all weeks (cheap: ~100k rows) after Keepa learns new parents.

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
- The response includes the change history (`csv` arrays, `salesRanks`, `couponHistory`, …): with `days=2` each
  fetch returns every change of the last 2 days, so changes between two fetches are not missed.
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
| price | all active, tier hot | 2 h | `stats=90&history=1&days=2` | 1 / ASIN |
| price | tier cold | 24 h | same | 1 / ASIN |
| daily | competitors | 24 h | + `rating=1` | 1–2 / ASIN |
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
   - price pass: the quota is `ceil(hot ASINs × run cadence ÷ hot interval)` (= half the hot list for 1 h ÷ 2 h)
     of the oldest `last_price_fetch`, plus any ASIN older than the interval + 15 min (catch-up after a failure).
     The quota is what spreads the list into two halves; without it every ASIN fetched in the first run would come
     due in the same run again two hours later.
   - cold tier: same rule with its 24 h interval.
4. Group by params, ≤100 ASINs per request, send each request to the key with the most tokens; on HTTP 429 stop
   and log. A run is ~5 requests of 100 ASINs, well inside the Edge wall-clock limit.
5. Parse (shared module, 6.5) and call `keepa_apply(p jsonb)` once per run:
   - upsert `keepa_products` (current values from `stats.current` and product fields; set `last_price_fetch`,
     and `last_daily_fetch` for the daily pass; `no_listing` when Keepa returns no title);
   - insert `keepa_price_events` from the series of the last 2 days, `on conflict do nothing`;
   - insert one `keepa_rank_snap` row per ASIN;
   - insert `keepa_buybox` rows (Yes4All daily pass) and their `buybox` events;
   - upsert `keepa_categories` for unknown category ids (`/category`, ~1 token, cache).
6. Write `keepa_runs` (key suffixes only, never a full key, no ASIN or price in `message`).

### 6.4 Nightly (pg_cron, 08:30 UTC = 00:30 PT)
`keepa_rollup()`:
- `keepa_daily` for the last 3 US Pacific days: per metric last value of the day, low/high during the day (carry
  the last value from before the day), from `keepa_price_events` and `keepa_rank_snap`; rating/reviews from the
  last daily fetch. Same rules as `dailyOf()` in keepa_pull.mjs.
- `keepa_deals` for the last 45 days: price ≥10 % under its 30-day median for ≥2 h, drops less than 6 h apart are
  one deal; lightning deals and coupons from their events. Same rules as `build()` in keepa_pull.mjs
  (`DEAL_PCT=10`, `DEAL_H=2`, `DEAL_GAP_H=6`).
- delete `keepa_rank_snap` older than 90 days (events, daily and deals are kept).
- `h10_mark_repeats('-infinity', 'infinity')`.

### 6.5 Shared parsing code
Move the pure parsing of `tools/keepa_pull.mjs` (`kt`, `CSV_TYPES`, `seriesOf`, `mainSub`, `dailyOf`, deal
detection) into `supabase/functions/_shared/keepa_parse.js` (plain ES module, no imports, no Node or Deno APIs)
and import it from both the Edge Function and the Node tool, so local and server agree. Same for the Helium 10
parser if you want the Node side to use it (the Python tool can stay as is).

### 6.6 Backfill (once, local)
`tools/keepa_backfill.mjs`: from the local `raw/*.json.gz` (full history already pulled) write `keepa_price_events`
(last 400 days), `keepa_daily` (from 2023-01-01), `keepa_deals`, `keepa_products` through the REST API with the
service-role key read from `.env` (`SUPABASE_SERVICE_ROLE_KEY`; `.env` is gitignored, never commit it). Batches of
1,000 rows, upsert. ~765k daily rows: run it from a terminal, not the SQL Editor.
Helium 10 history needs no backfill: upload the current exports through the new dialog.

## 7. Dashboard changes (`market.js`)

- `KEEPA_API.source`: `local` on localhost (unchanged), `supabase` once the tables exist (a constant flipped in
  the release, or detected by a cheap `select … limit 1`). `KX.rows()` / `KX.daily()` already read Supabase
  tables with the same names.
- **Helium 10 weeks**: ~100k rows, too many to page at 1000. Add an RPC `market_h10_series()` returning one
  `jsonb`: per ASIN `{asin, brand, title, w0, days[], units[], revenue[], dup_of[]}` (weeks as arrays from `w0`),
  ~1–2 MB. `loadH10()` expands it into the rows it builds today. Cache in `sessionStorage` keyed by
  `h10_meta.imported_at`.
- `market_asins`: plain table read (hundreds of rows). `h10_meta`: the view.
- `keepa_deals`: read only deals running or ended in the last 30 days (filter on `end_utc`), as the UI shows.
- The upload dialog (5.2) and, for managers, a small "Danh sách ASIN" editor for `market_asins`
  (add ASIN to a line with role, deactivate). Writes through an RPC that checks the role.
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
- RLS: members read; nobody writes except the service-role functions. Storage bucket `market-uploads`: private,
  insert for members under `h10/`, no public read; the function reads with the service role.
- `ingest-h10` checks membership on every call and the role for replace mode; it unzips only `.csv` entries with
  safe names and enforces size limits.
- Why Supabase cron rather than GitHub Actions: the same pattern as `pull-hourly`, exact schedule, and Edge logs
  are private (Actions logs of a public repo are public).

## 9. Build order and acceptance

| Phase | Work | Done when |
|---|---|---|
| 0 | `supabase_market_ingest.sql` (tables, view, policies, functions); seed `market_asins` from the local `asins.csv` with a one-off script | **Approved by the owner before running in production.** Tables exist, RLS on, a member can read, anon cannot |
| 1 | Shared parsers (`_shared/keepa_parse.js`, `ingest-h10/h10.ts`) + Deno tests on synthetic files | Tests pass; clipped weeks, kind detection, family repeats and Keepa time / price conversions covered |
| 2 | `ingest-h10` + Storage bucket + upload dialog | The two current exports loaded through the dialog give the same row count, unit sum, revenue sum and repeat share as `python tools/h10_import.py --build-only` |
| 3 | `pull-keepa` + cron every hour | Over 24 h: every hot ASIN has 11–13 `keepa_rank_snap` rows, each run uses ≤ ~half the budget, `keepa_runs` has no error, tokens never run out, Yes4All ASINs have a `keepa_buybox` row |
| 4 | `keepa_rollup()` nightly | `keepa_daily` of a past day matches the local build from the same raw data on a sample of ASINs; deals match |
| 5 | Backfill script | `keepa_daily` covers 2023-01-01 → today; the trend chart shows history in Supabase mode |
| 6 | Dashboard in Supabase mode | Managerial hero, scorecard and a deep dive show the same numbers in local and Supabase mode for the same data; source chip shows the Helium 10 date |
| 7 | Competitor suggestions (optional) | `keepa_find.mjs` output goes to a review list instead of straight into the ASIN list |
| 8 | Cleanup | Local-only Keepa market estimate removed or kept behind localhost; README updated |

Run the repo's existing checks before each commit: grep the staged diff for keys and credentials, stage files one
by one, never `supabase/.temp/`.

## 10. Open decisions (default if nobody answers)

1. Who may upload Helium 10: **any member merges, manager / leader replace**.
2. Sub-category rank: **store all (`sub_ranks` jsonb) and the main one in columns**.
3. Keep 2-hour rank snapshots for **90 days**, then only the daily rollup.
4. Buy Box for Yes4All ASINs **daily** (not every 2 h: 3 tokens each).
5. Tiers: **every ASIN hot** for now; `tier` exists for when the list grows.
6. Helium 10 cadence: users upload when they export (no reminder). Possible later: a chip turns grey when
   `period_to` is older than 45 days (the dashboard already greys out old sources).

## 11. Reference: what the local prototypes produce today

- `h10_asin_weekly`: 606 ASINs × 155 weeks (17 Dec 2023 → 5 Dec 2026), ~94k rows, 25 product lines.
- `market_asins`: ~865 rows (~745 distinct ASINs) across 36 lines; Yes4All ASINs are the team's SKUs.
- `keepa_products`: ~766 rows; `keepa_daily` ~765k rows from 2023-01-01; `keepa_deals` ~12k.
- Lines with a research file (Supabase `market_asin_weekly` / `market_brand_monthly`) keep it as their source.
