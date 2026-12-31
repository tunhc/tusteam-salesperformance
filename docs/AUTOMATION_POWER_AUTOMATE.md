# Hourly auto-sync: SharePoint -> Supabase (Power Automate, no Claude involved)

Runs entirely inside Microsoft 365 + Supabase — nothing depends on a Claude/Cowork session being open, so it keeps running even when you're not chatting with Claude.

Two pieces: a small Supabase Edge Function (`ingest-sales`, already written — see `ingest-sales/index.ts`) that knows how to aggregate and upsert rows, and a Power Automate flow that reads the Excel file every hour and calls it.

## 1. Turn the sheet into an Excel Table (one-time)

Power Automate's "List rows present in a table" action only works on a formatted Excel Table, not a plain range.

1. Open `SSO Data Extraction Hourly -- hourly.xlsx` on SharePoint.
2. Select the header row + all data rows on the `hourly` sheet.
3. **Insert -> Table** (make sure "My table has headers" is checked).
4. Name the table (Table Design -> Table Name), e.g. `hourly`. Save.

New rows added to the bottom of this table each hour will automatically be picked up next sync — no need to redo this step.

## 2. Deploy the Edge Function

1. Supabase Dashboard -> **Edge Functions** -> **Deploy a new function**.
2. Name it `ingest-sales`, paste the contents of `ingest-sales/index.ts`.
3. Before deploying, **disable "Verify JWT"** for this function (Power Automate can't send a Supabase login token — this function checks its own secret instead, see next step).
4. Deploy. Note the function URL, shown as something like:
   `https://zlksfonvnxqxdumwlysf.supabase.co/functions/v1/ingest-sales`
5. Go to the function's **Secrets** tab -> add `INGEST_SECRET` = any long random string you make up (e.g. a password generator, 32+ characters). Save it somewhere — you'll paste the same value into the Power Automate flow.
   (`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are provided automatically by Supabase — you don't set those.)

## 3. Build the Power Automate flow

**Create -> Scheduled cloud flow**
- Run this flow: every `1` `Hour`.

**+ New step -> Excel Online (Business) -> List rows present in a table**
- Location: SharePoint site (Data Sciences - Data Analytics Partner)
- Document Library: wherever the file lives
- File: `SSO Data Extraction Hourly -- hourly.xlsx`
- Table: `hourly` (the table you named in step 1)

**+ New step -> Select**
- From: `value` (output of the List rows step)
- Map each field:
  | Map to | Formula |
  |---|---|
  | `sku` | `item()?['sku']` |
  | `date` | `formatDateTime(item()?['date'], 'yyyy-MM-dd')` |
  | `ordered_units` | `item()?['ordered_units']` |
  | `ordered_gmv` | `item()?['ordered_gmv']` |
  | `total_ads` | `item()?['total_ads']` |
  | `total_promo` | `item()?['total_promo']` |

**+ New step -> HTTP**
- Method: `POST`
- URI: the function URL from step 2.4 (`.../functions/v1/ingest-sales`)
- Headers:
  | Key | Value |
  |---|---|
  | `Content-Type` | `application/json` |
  | `x-ingest-secret` | the `INGEST_SECRET` value you set in step 2.5 |
- Body (switch to raw/expression mode):
  ```
  {
    "rows": @{body('Select')}
  }
  ```

Save, then **Test -> Manually** once to confirm it runs. The HTTP action's response body will show `{"ok":true,"received":...,"upserted":...}` if it worked — `upserted` should roughly match how many (sku, date) combinations exist in the current file, scoped to Rachel's managed SKUs.

## What this does and doesn't do

- Only touches `sales_daily` (and never adds new SKUs — rows for SKUs not already in the `skus` table are silently skipped, same rule as `ingest.py --skus-from`).
- Safe to run every hour indefinitely — it's an upsert keyed on (sku, date), so re-processing the same rows just overwrites that day's totals with the latest numbers from the file.
- Does **not** touch `targets_monthly` or the follow-up-derived identity fields (PIC, Main PL, etc.) — those still update manually via `ingest.py` when Rachel sends a new follow-up/target file, since those don't change hourly.
- If the flow ever fails silently, check Power Automate's run history (Interruptable — "28-day run history") and the Supabase Edge Function's **Logs** tab for the actual error.

## Daily: Ineligible ASIN crawl file -> SKU alerts (home page)

The home page tile "Ineligible Ads" reads `ads_ineligible_daily`, filled by the Edge Function `sku-alerts`
(already deployed, Verify JWT off). Only the team's ASINs are kept; the days in the file replace what was stored.

1. Trigger: **Recurrence** once a day after the crawl finishes (or SharePoint **When a file is created or modified (properties only)** on the crawl folder).
2. **SharePoint → Get file content using path**: the file `Ineligible adgroup -- INELIGIBLE ASIN.xlsx`.
3. **HTTP**:
   - Method `POST`, URI `https://zlksfonvnxqxdumwlysf.supabase.co/functions/v1/sku-alerts`
   - Headers: `x-pull-secret` = the same secret the other pull flows use (`INVENTORY_SECRET` / `PULL_SECRET`),
     `x-file-name` = `Ineligible adgroup -- INELIGIBLE ASIN.xlsx`
   - Body: the **File Content** of step 2 (raw, base64 or the `{"$content": …}` object all work).
4. A good run answers `{"job":"ineligible", "days": …, "ours": …}`. An error answers 500 with the reason in `error`.

## Daily: Vendor DS (dropship) suppression file -> "Block DS" (home page)

The home page tile "Block DS" reads `v_alert_suppression` (`supabase_df_suppression.sql`), filled by the same
Edge Function `sku-alerts`. The function tells this file apart from the Ineligible file by its columns
(Country, Run Date, ASIN, Cost, Suppression Reason, Suggested Action), so the file name does not matter.
Only USA rows of the team's ASINs are kept (CAN is skipped); the run days in the file replace what was stored. A separate flow from the
Ineligible one, so one file failing does not stop the other.

Quickest build: open the Ineligible flow, **Save as** a copy, then change the trigger, the file and `x-file-name`; the URI and
the `x-pull-secret` header stay. New flows made by Save as start **turned off**.

1. Trigger: **Recurrence**, every 1 Day, time zone (UTC+07:00) Bangkok, Hanoi, Jakarta, at 9:00 and 13:00 (hours `9,13`, minutes
   `0`). The Run Date is about 08:00; the second run catches a file saved late. Sending the same file twice is safe.
2. **SharePoint → Get file content**: site Data Sciences - Data Analytics Partner, the file `SUPPRESSION DATA` (.xlsx, sheet
   `Data`), picked with the folder icon. The sheet does not need to be an Excel Table.
3. **HTTP** (keep the name `HTTP`, step 4 refers to it): same as the Ineligible flow (`POST .../functions/v1/sku-alerts`, header
   `x-pull-secret`), header `x-file-name` = `SUPPRESSION DATA.xlsx`, Body = the **File Content** of step 2.
4. **Condition**, so a stale or wrong file does not pass unseen. Left side, as an expression; `is equal to`; right side the
   expression `true`:
   ```
   and(equals(body('HTTP')?['job'],'suppression'),contains(string(body('HTTP')?['result']?['days']),convertTimeZone(utcNow(),'UTC','SE Asia Standard Time','yyyy-MM-dd')))
   ```
   Settings → **Run after** HTTP: tick *is successful*, *has failed* and *has timed out*. Branch **False**: send an email or a
   Teams message with `string(body('HTTP'))`. Branch True: empty.
5. A good run answers `{"job":"suppression", "sheet":"Data", "file_rows": …, "result":{"ours": …, "days":["<today>"]}}`.
   `"job":"keepa"` means the Body was empty: the function answers 200 but no file was read. 401 = wrong `x-pull-secret`.
   An old date in `days` = SharePoint still holds an old file. Check in the database:
   `select * from df_suppression_runs order by run_day desc limit 5;`

`need_action` is false when Amazon's suggested action is "From time to time, Direct Fulfillment offers are
temporarily suppressed …" (Amazon reinstates the offer by itself); the tile counts only the others.

DS ships from the Y4A warehouses, so the tile counts, and the list opens on, only the ASINs whose SKU has stock there
(`skus.salable_y4a` > 0) or a lot arriving there within 30 days of the file date (`incoming_detail`, source Y4A; a lot
past its ETA does not count). **Tất cả** above the list brings back the ones without it (mostly SPT and DI items). The filter
is in `home.js` (`supIn`); the view and the tables still hold every ASIN.
