"""
Yes4All Sales Dashboard — v2 bulk loader (writes .sql files, no network).

Builds numbered SQL files you paste into Supabase → SQL Editor, in order:

  00_schema_v2.sql            copy of supabase_schema_v2.sql (run once)
  01_skus.sql                 SKU master from the follow-up "Tracking_0925" tab,
                              inventory from USA Inventory "report", labels/RRP
                              from the monthly target file
  02_targets_<yyyy_mm>.sql    monthly target (team rows, final columns AD..AH)
  03_inventory_incoming.sql   salable snapshot + weekly incoming (Y4A + AMZ)
  04_demand_forecast.sql      6-month demand (units, GMV) by SKU
  08_cm3_cost_stack.sql       CM3 calculator inputs per SKU (optional --cm3-html; needs schema v3)
  06_cm3.sql                  CM3 per unit before marketing (optional --cm3-html; always after 08)
  07_weekly_notes.sql         PIC notes from the Excel KPI tracker Week tabs (optional --kpi-tracker)
  05_market.sql               market research extracts (variation × brand,
                              brand monthly, ASIN weekly price/units)
  10_sales_history_NN.sql     daily sales, SKU × day, split into parts.
                              These rows are locked (<= LOCK_BEFORE) by a
                              trigger; each part unlocks for its own session.

Usage:
  python tools/ingest_v2.py --out ./sql_out \
      --followup "Yes4all_follow_up.xlsx" --tracking-sheet Tracking_0925 \
      --inventory "USA_Inventory_Y4A-AMZ.xlsx" \
      --target "SSO_US_Oct_Target_20260922.xlsx" --target-month 2026-10-01 --team "Team Cẩm Tú" \
      --daily "Yes4All_data_tusteam_2023-2024_daily.xlsx" "Yes4All_data_tusteam_2025_daily.xlsx" "Yes4All_data_tusteam_2026_daily.xlsx" \
      --market-dir ./Markets

Never commit the generated .sql files: they contain real sales figures.
"""
import argparse
import glob
import json
import math
import os
import re
import shutil
import warnings
from datetime import date, datetime, timedelta

import pandas as pd

warnings.filterwarnings("ignore")
SQL_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sql")


# ---------------------------------------------------------------------------
# SQL helpers
# ---------------------------------------------------------------------------
def lit(v):
    if v is None:
        return "null"
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int,)):
        return str(v)
    if isinstance(v, float):
        r = round(v, 4)
        return str(int(r)) if r == int(r) else repr(r)
    if isinstance(v, (datetime, pd.Timestamp)):
        return "'" + v.strftime("%Y-%m-%d") + "'"
    if isinstance(v, date):
        return "'" + v.isoformat() + "'"
    return "'" + str(v).replace("'", "''") + "'"


def upsert_sql(table, cols, rows, conflict, update=None, batch=1000, where=None):
    update = [c for c in (update or cols) if c not in conflict]
    out = []
    for i in range(0, len(rows), batch):
        chunk = rows[i:i + batch]
        values = ",\n".join("(" + ",".join(lit(r.get(c)) for c in cols) + ")" for r in chunk)
        sets = ", ".join(f"{c} = excluded.{c}" for c in update)
        action = f"do update set {sets}" + (f" where {where}" if where else "") if sets else "do nothing"
        out.append(f"insert into {table} ({', '.join(cols)}) values\n{values}\non conflict ({', '.join(conflict)}) {action};")
    return "\n\n".join(out)


# The Supabase SQL Editor rejects large scripts, so sales history is written
# compactly: one text line per row inside a dollar-quoted literal, split on
# "|" in SQL. Zero is written as an empty field, the date as days since
# HIST_EPOCH, category/source_file as 1-based indexes into arrays.
HIST_EPOCH = date(2023, 1, 1)


def _cnum(v):
    f = num(v)
    if f == 0:
        return ""
    return str(int(f)) if f == int(f) else repr(round(f, 6))


def compact_sales_sql(rows):
    cats = sorted({r.get("category") or "" for r in rows})
    srcs = sorted({r.get("source_file") or "" for r in rows})
    ci = {c: i + 1 for i, c in enumerate(cats)}
    si = {c: i + 1 for i, c in enumerate(srcs)}
    nums = SALES_COLS[2:-2]
    lines = []
    for r in rows:
        d = r["date"]
        d = d.date() if hasattr(d, "date") and callable(d.date) else d
        if isinstance(d, str):
            d = date.fromisoformat(d[:10])
        lines.append("|".join([str(r["sku"]), str((d - HIST_EPOCH).days)] + [_cnum(r.get(c)) for c in nums] +
                              [str(ci[r.get("category") or ""]), str(si[r.get("source_file") or ""])]))
    arr = lambda xs: "array[" + ",".join(lit(x or None) for x in xs) + "]::text[]"
    sel = ",\n  ".join([f"coalesce(nullif(f[{i + 3}], '')::numeric, 0)" for i in range(len(nums))])
    n = len(nums)
    data = "\n".join(lines)
    assert "$d$" not in data
    return (f"insert into {'sales_daily'} ({', '.join(SALES_COLS)})\n"
            f"select f[1], date '{HIST_EPOCH.isoformat()}' + f[2]::int,\n  {sel},\n"
            f"  ({arr(cats)})[f[{n + 3}]::int], ({arr(srcs)})[f[{n + 4}]::int]\n"
            f"from regexp_split_to_table($d$\n{data}\n$d$, '[\\r\\n]+') as l(x), string_to_array(x, '|') as f\n"
            f"where x <> ''\n"
            f"on conflict (sku, date) do update set {', '.join(f'{c} = excluded.{c}' for c in SALES_COLS[2:])};")


def sale_measures(get, has, daily=False):
    """Ads / promo / traffic of one row (or of whole DataFrame columns): same mapping as hourly.ts.
    get(k) -> number or Series (0 when the column is missing), has(k) -> column exists.
    Reads the per-type columns of the older exports (sb_/sd_/sp_…, total_ads, total_promo) and the
    combined ones of Hourly_/Daily_SSO_US_Data_Extraction (ads_spend / total_ads_spend, ads_nmv,
    ads_click, total_promo_spend = vm + vc + coupon, vc = price_discount + deals + point promo)."""
    S = lambda *ks: sum((get(k) for k in ks), 0)
    P = lambda k, *parts: get(k) if has(k) else S(*parts)  # combined column, else its parts (never both)
    ads_key = next((k for k in ("total_ads", "total_ads_spend", "ads_spend") if has(k)), None)
    promo_key = next((k for k in ("total_promo", "total_promo_spend") if has(k)), None)
    vc_split = has("price_discount_spend") or has("best_deal_spend")
    deals = S("best_deal_spend", "lightning_deal_spend", "point_promo_spend") + (0 if vc_split else get("vc_spend"))
    vm = S("vm_promo_spend", "vm_spend")
    return {
        "ads": get(ads_key) if ads_key else S("sb_spend", "sd_spend", "sp_spend"),
        "promo": get(promo_key) if promo_key else S("coupon_spend", "price_discount_spend", "lightning_deal_spend", "best_deal_spend", "vm_promo_spend"),
        "ads_gmv": P("ads_nmv", "sb_ordered_nmv", "sd_ordered_nmv", "sp_ordered_nmv"),
        "ads_units": P("ads_unit_sold", "sb_ordered_units", "sd_ordered_units", "sp_ordered_units"),
        "clicks": P("ads_click", "sb_clicks", "sd_clicks", "sp_clicks"),
        "impressions": P("ads_impression", "sb_impressions", "sd_impressions", "sp_impressions"),
        "glance_views": S("glance_views", "glance_view"),
        "sp_spend": P("sp_spend", "ads_spend_sproduct"), "sb_spend": P("sb_spend", "ads_spend_sbrand"),
        "sd_spend": P("sd_spend", "ads_spend_sdisplay"),
        "promo_deal": deals + (0 if daily else vm), "promo_coupon": get("coupon_spend"),
        "promo_discount": get("price_discount_spend") + (vm if daily else 0),
    }


def _norm_cols(d):
    d.columns = [re.sub(r"[\s-]+", "_", str(c).strip().lower()) for c in d.columns]
    return d


def hourly_month_rows(path, month, known_skus):
    """Aggregate an hourly sales export to one row per SKU per day (optionally
    only `month`, YYYY-MM). Same mapping as the pull-hourly Edge Function.
    Accepts "Hourly_SSO_US_Data_Extraction -- hourlyUSA" (report_date + report_hour, ads_spend,
    total_promo_spend), "SSO Data Extraction Hourly" (date, ordered_gmv, total_ads, total_promo)
    and "usa_amz_sso_hourly -- usa" (date_time_local per hour, glance_view,
    no ordered_gmv → GMV = ordered_nmv, ads/promo summed from their parts)."""
    d = _norm_cols(pd.read_excel(path))
    date_col = next(c for c in ("date", "report_date", "date_time_local", "datetime", "day") if c in d.columns)
    gmv_col = next(c for c in ("ordered_gmv", "ordered_nmv") if c in d.columns)
    d["date"] = pd.to_datetime(d[date_col]).dt.date
    if "country" in d.columns:
        d = d[d["country"].astype(str).str.strip().str.upper().isin(["USA", "US"])]
    if month:
        d = d[d["date"].map(lambda x: x.strftime("%Y-%m") == month)]
    d = d[d["sku"].astype(str).str.strip().isin(known_skus)].copy()
    d["sku"] = d["sku"].astype(str).str.strip()
    text_cols = {"date", date_col, "department", "dept", "team", "platform", "report_hour", "sku", "asin", "product_id",
                 "country", "main_category", "product_line"}
    num_cols = [c for c in d.columns if c not in text_cols]
    for c in num_cols:
        d[c] = pd.to_numeric(d[c], errors="coerce").fillna(0)
    d["_cat"] = d["main_category"] if "main_category" in d.columns else d["product_line"] if "product_line" in d.columns else None
    g = d.groupby(["sku", "date"], as_index=False).agg({**{c: "sum" for c in num_cols}, "_cat": "first"})
    src = re.sub(r"^[0-9a-f]{8}-", "", os.path.basename(path)).replace("_--_", " -- ").replace("_", " ")
    rows = []
    for r in g.to_dict("records"):
        m = sale_measures(lambda k: float(r.get(k, 0) or 0), lambda k: k in num_cols)
        rows.append({
            "sku": r["sku"], "date": r["date"],
            "units": r["ordered_units"], "gmv": r[gmv_col], "ordered_nmv": float(r.get("ordered_nmv", 0) or 0),
            "ads": m["ads"], "promo": m["promo"], "ads_gmv": m["ads_gmv"], "ads_units": m["ads_units"],
            "total_clicks": m["clicks"], "total_impressions": m["impressions"],
            "glance_views": m["glance_views"], "ordered_revenue": 0,
            "sp_spend": m["sp_spend"], "sb_spend": m["sb_spend"], "sd_spend": m["sd_spend"], "dsp_spend": 0, "aff_spend": 0,
            "promo_deal": m["promo_deal"], "promo_coupon": m["promo_coupon"], "promo_discount": m["promo_discount"],
            "customer_returns": float(r.get("customer_returns", 0) or 0),
            "category": r["_cat"] or SKU_CATEGORY.get(r["sku"]), "source_file": src,
        })
    return rows


SKU_CATEGORY = {}  # filled from --known-skus (category column) when available


def hourly_hour_sql(path, known_skus):
    """Hour-level rows (sales_hourly) from an export with date_time_local / report_hour; None otherwise."""
    d = _norm_cols(pd.read_excel(path))
    tcol = next((c for c in ("date_time_local", "datetime", "date_time", "report_hour") if c in d.columns), None)
    if not tcol:
        return None, 0
    t = pd.to_datetime(d[tcol]).dt.round("min")
    d["date"], d["hour"] = t.dt.date, t.dt.hour
    if "country" in d.columns:
        d = d[d["country"].astype(str).str.strip().str.upper().isin(["USA", "US"])]
    d = d[d["sku"].astype(str).str.strip().isin(known_skus)].copy()
    d["sku"] = d["sku"].astype(str).str.strip()
    num = lambda c: pd.to_numeric(d[c], errors="coerce").fillna(0) if c in d.columns else 0
    m = sale_measures(num, lambda c: c in d.columns)
    out = pd.DataFrame({"sku": d["sku"], "date": d["date"], "hour": d["hour"], "units": num("ordered_units"),
                        "gmv": num("ordered_gmv") if "ordered_gmv" in d.columns else num("ordered_nmv"),
                        **{k: m[k] for k in ("ads", "promo", "ads_gmv", "clicks", "impressions", "glance_views")}})
    g = out.groupby(["sku", "date", "hour"], as_index=False).sum()
    g = g[(g[["units", "gmv", "ads", "promo", "clicks", "glance_views"]] != 0).any(axis=1)]
    g["ts"] = g.apply(lambda r: f"{r['date']} {int(r['hour']):02d}:00:00", axis=1)
    src = re.sub(r"^[0-9a-f]{8}-", "", os.path.basename(path)).replace("_--_", " -- ").replace("_", " ")
    g["source_file"] = src
    recs = [{k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items()} for r in g.to_dict("records")]
    days = sorted({r["date"] for r in recs})
    cols = ["sku", "ts", "date", "hour", "units", "gmv", "ads", "promo", "ads_gmv", "clicks", "impressions", "glance_views", "source_file"]
    sql = ("-- hour-level sales for the live race; replaces " + ", ".join(map(str, days)) + "\n"
           "delete from sales_hourly where date in (" + ", ".join(f"'{x}'" for x in days) + ");\n\n"
           + upsert_sql("sales_hourly", cols, recs, ["sku", "ts"], batch=2000))
    return sql, len(recs)


def replace_days_sql(rows):
    """Replace exactly the days present in the export (other days untouched)."""
    days = sorted({r["date"] for r in rows})
    lst = ", ".join(f"'{d}'" for d in days)
    return (f"begin;\n-- replace {len(days)} day(s): {days[0]} → {days[-1]}; other days are not touched\n"
            f"delete from sales_daily where date in ({lst});\n\n" + compact_sales_sql(rows) + "\n\ncommit;")


def overwrite_month_sql(rows, month):
    first = date.fromisoformat(month + "-01")
    nxt = date(first.year + (first.month == 12), first.month % 12 + 1, 1)
    return (f"begin;\n-- replace every {month} row (also SKUs missing from the new file)\n"
            f"delete from sales_daily where date >= '{first}' and date < '{nxt}';\n\n"
            + compact_sales_sql(rows) + "\n\ncommit;")


def _row_bytes(r):
    return len(str(r["sku"])) + 6 + sum(len(_cnum(r.get(c))) + 1 for c in SALES_COLS[2:-2]) + 6


def market_research_sql(reports, insights, tables):
    jl = lambda v: lit(json.dumps(v, ensure_ascii=False, default=str)) + "::jsonb"
    out = ["truncate market_insights, market_tables, market_reports;"]
    out.append(upsert_sql("market_reports", ["source", "category", "kind", "title", "pic", "product_line", "plan_date"],
                          [{k: (str(v) if v is not None else None) for k, v in r.items()} for r in reports], ["source"]))
    cols = ["category", "source", "sheet", "section", "label", "content", "sort"]
    for i in range(0, len(insights), 40):
        vals = ",\n".join("(" + ",".join(lit(x.get(c)) for c in cols) + ")" for x in insights[i:i + 40])
        out.append(f"insert into market_insights ({', '.join(cols)}) values\n{vals};")
    for i in range(0, len(tables), 10):
        vals = ",\n".join("(" + ",".join([lit(t["category"]), lit(t["source"]), lit(t["sheet"]), lit(t["section"]), lit(t["title"]),
                                             jl(t["columns"]), jl(t["rows"]), lit(t["sort"])]) + ")" for t in tables[i:i + 10])
        out.append(f"insert into market_tables (category, source, sheet, section, title, columns, rows, sort) values\n{vals};")
    return "\n\n".join(out)


def split_by_size(rows, max_bytes, render):
    """Split rows so each rendered part stays under max_bytes (~3 KB reserved for the SQL around the data)."""
    parts, cur, size = [], [], 3000
    for r in rows:
        b = _row_bytes(r)
        if cur and size + b > max_bytes:
            parts.append(cur); cur, size = [], 3000
        cur.append(r); size += b
    if cur:
        parts.append(cur)
    out = []
    for c in parts:
        body = render(c)
        assert len(body.encode()) <= max_bytes, "part larger than expected"
        out.append((c, body))
    return out


def num(v, default=0.0):
    try:
        if v is None or (isinstance(v, str) and not v.strip()):
            return default
        f = float(v)
        return default if math.isnan(f) else f
    except (TypeError, ValueError):
        return default


def txt(v):
    if v is None:
        return None
    if isinstance(v, float) and math.isnan(v):
        return None
    s = str(v).strip()
    return s or None


def write(out_dir, name, body, header=""):
    path = os.path.join(out_dir, name)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(f"-- {name} · generated {datetime.now():%Y-%m-%d %H:%M} by ingest_v2.py\n{header}\n{body}\n")
    print(f"  wrote {name:34s} {os.path.getsize(path)/1e6:6.2f} MB", flush=True)
    return path


def write_split(out_dir, stem, body, header="", max_bytes=600_000):
    """Write body as stem.sql, or stem_1.sql, stem_2.sql … split between
    statements when it is too large for the Supabase SQL Editor."""
    if len(body.encode()) <= max_bytes:
        return [write(out_dir, f"{stem}.sql", body, header)]
    stmts = [x for x in re.split(r"\n\n(?=insert into |truncate |delete from |update |select )", body) if x.strip()]
    parts, cur = [], ""
    for st in stmts:
        if cur and len((cur + st).encode()) > max_bytes:
            parts.append(cur); cur = ""
        cur += ("\n\n" if cur else "") + st
    parts.append(cur)
    return [write(out_dir, f"{stem}_{i + 1}.sql", b, header + f"\n-- part {i + 1}/{len(parts)}, run in order")
            for i, b in enumerate(parts)]


# ---------------------------------------------------------------------------
# 1) SKU master
# ---------------------------------------------------------------------------
def load_tracking(path, sheet):
    t = pd.read_excel(path, sheet_name=sheet, header=3)
    t = t[t["SKU"].notna()].copy()
    # some SKUs carry a zero-width space ("XVH2\u200b"), which made a second skus row
    t["SKU"] = t["SKU"].astype(str).str.replace(r"[\u200b-\u200d\ufeff]", "", regex=True).str.strip()
    # one row per ASIN: keep the SKU's active ASIN row when it has one
    active = t["ASIN status"].astype(str).str.lower().eq("active") if "ASIN status" in t else False
    return t.assign(_active=active).sort_values("_active", ascending=False, kind="stable").drop_duplicates("SKU").drop(columns="_active")


def load_inventory_report(path):
    raw = pd.read_excel(path, sheet_name="report", header=None)
    head = raw.iloc[3].tolist()
    week_row = raw.iloc[1].tolist()
    body = raw.iloc[4:].copy()
    body.columns = range(body.shape[1])
    snap = raw.iloc[1, 5]
    snapshot_date = pd.Timestamp(snap).date() if isinstance(snap, (datetime, pd.Timestamp)) else date.today()
    idx = {h: i for i, h in enumerate(head) if isinstance(h, str) and not h.startswith("incoming_")}
    inc_cols = [i for i, h in enumerate(head) if isinstance(h, str) and h.startswith("incoming_")]
    half = len(inc_cols) // 2
    y4a_cols, amz_cols = inc_cols[:half], inc_cols[half:]
    per_sku, incoming = {}, {}
    for _, r in body.iterrows():
        sku = txt(r[idx["SKU"]])
        if not sku:
            continue
        rec = per_sku.setdefault(sku, {"salable_y4a": 0.0, "salable_amz": 0.0, "asin_status": None, "seen_y4a": False})
        # Y4A stock is per SKU and repeated on every ASIN row; AMZ stock is per ASIN.
        if not rec["seen_y4a"]:
            rec["salable_y4a"] = num(r[idx["SALABLE Y4A"]])
            rec["seen_y4a"] = True
            for c in y4a_cols:
                q = num(r[c])
                if q:
                    wk = pd.Timestamp(week_row[c]).date()
                    incoming.setdefault((sku, wk), [0.0, 0.0])[0] += q
        rec["salable_amz"] += num(r[idx["SALABLE AMZ"]])
        st = txt(r[idx["ASIN STATUS"]])
        if st == "active" or rec["asin_status"] is None:
            rec["asin_status"] = st
        for c in amz_cols:
            q = num(r[c])
            if q:
                wk = pd.Timestamp(week_row[c]).date()
                incoming.setdefault((sku, wk), [0.0, 0.0])[1] += q
    return snapshot_date, per_sku, incoming


# ---------------------------------------------------------------------------
# BTR tracking: Amazon "Born-to-run Alert" file and per-ASIN inventory
# ---------------------------------------------------------------------------
def asin_inventory_rows(path):
    """Sheet "report" of Yes4All_US_Inventory_<date>.xlsx → one row per SKU × ASIN (SSO only)."""
    raw = pd.read_excel(path, sheet_name="report", header=None)
    head = [str(h).strip() if isinstance(h, str) else h for h in raw.iloc[3].tolist()]
    m = re.search(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2})", str(raw.iloc[0, 0]))
    snap = m.group(1) + ":00" if m else None
    col = {h: i for i, h in enumerate(head) if isinstance(h, str) and not h.startswith("incoming_")}
    rows, seen = [], set()
    for r in raw.iloc[4:].itertuples(index=False):
        sku, asin = txt(r[col["SKU"]]), txt(r[col["ASIN"]])
        if not sku or not re.fullmatch(r"B0[0-9A-Z]{8}", asin or "") or txt(r[col["DEP."]]) != "SSO" or (sku, asin) in seen:
            continue
        seen.add((sku, asin))
        rows.append({"sku": sku, "asin": asin, "asin_status": txt(r[col["ASIN STATUS"]]) or None, "dep": "SSO",
                     "salable_y4a": num(r[col["SALABLE Y4A"]]), "salable_amz": num(r[col["SALABLE AMZ"]]),
                     "incoming_y4a": num(r[col["Incoming Y4A"]]), "incoming_amz": num(r[col["Incoming AMZ"]]), "snapshot_at": snap})
    return rows


def short_pic(name):
    """Full Vietnamese name in the Alert file → the dashboard's 2-word PIC [Tên + Họ]: "Lâm Anh Thư" → "Thư Lâm"."""
    w = (txt(name) or "").split()
    return f"{w[-1]} {w[0]}" if len(w) > 1 else (w[0] if w else None)


def btr_rows(path, asin_to_sku, manager="Nguyen Tu"):
    """Born-to-run Alert export (header on row 2) → btr_offers rows.
    Keeps the rows of one Sales Manager (column "Sales Manager", blank = all) that already have a Sell-through
    start date: rows not accepted, still waiting for the FC receipt ("TBD") or DI rows not submitted have none.
    One Offer can hold several ASINs, so a row is keyed by Offer + ASIN."""
    raw = pd.read_excel(path, header=None)
    m = re.search(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})", str(raw.iloc[0, 0]))
    updated = m.group(1) if m else None
    head = [str(h).strip() if isinstance(h, str) else h for h in raw.iloc[1].tolist()]
    col = {h: i for i, h in enumerate(head) if isinstance(h, str)}
    need = ["Offer", "ASIN", "Sell-through start date", "Sell-through end date", "Days Remaining", "Submitted quantity", "Sold quantity"]
    miss = [c for c in need if c not in col]
    if miss:
        raise SystemExit(f"BTR file thiếu cột: {miss}")
    g = lambda r, c: r[col[c]] if c in col else None
    out = []
    for r in raw.iloc[2:].itertuples(index=False):
        asin = txt(g(r, "ASIN"))
        if not re.fullmatch(r"B0[0-9A-Z]{8}", asin or ""):
            continue
        if manager and "Sales Manager" in col and (txt(g(r, "Sales Manager")) or "").lower() != manager.lower():
            continue
        if pd.isna(g(r, "Sell-through start date")) or pd.isna(g(r, "Sell-through end date")):
            continue
        st, en = pd.Timestamp(g(r, "Sell-through start date")).date(), pd.Timestamp(g(r, "Sell-through end date")).date()
        vr, est, cost, ret = num(g(r, "Vendor responsible quantity")), num(g(r, "Est. Qty Sold by ST End")), num(g(r, "Product cost")), num(g(r, "Est. Retention End"))
        unsold = vr - est
        out.append({"offer_id": txt(g(r, "Offer")), "asin": asin, "sku": asin_to_sku.get(asin), "pic": short_pic(g(r, "Sales PIC")),
                    "sales_manager": txt(g(r, "Sales Manager")), "sales_channel": txt(g(r, "Sales Channel")),
                    "submission_date": pd.Timestamp(g(r, "Submission date")).date() if not pd.isna(g(r, "Submission date")) else None,
                    "po_count": num(g(r, "PO Count")) if "PO Count" in col else None,
                    "retention_fees": num(g(r, "Retention fees"), None) if "Retention fees" in col else None,
                    "retention_agreement_id": txt(g(r, "Retention fees agreement ID")),
                    "product_title": re.sub(r"[\u200b-\u200d\ufeff]", "", txt(g(r, "Product Title")) or "").strip() or None, "offer_name": txt(g(r, "Offer name")) or None,
                    "offer_state": txt(g(r, "Offer state")) or None, "status": txt(g(r, "Status")) or None,
                    "st_start": st, "st_end": en, "as_of": en - timedelta(days=int(num(g(r, "Days Remaining")))),
                    "submitted_qty": num(g(r, "Submitted quantity")), "accepted_qty": num(g(r, "Accepted quantity")), "vendor_resp_qty": vr,
                    "product_cost": cost, "sold_qty": num(g(r, "Sold quantity")), "est_sold_end": est, "est_retention": ret,
                    "retention_rate": round(ret / (unsold * cost), 6) if unsold > 0 and cost > 0 and ret > 0 else None,
                    "ad_spend": num(g(r, "Ad Spend (ST window)")), "promo_spend": num(g(r, "Promo Spend (ST window)")),
                    "alert_level": txt(g(r, "Alert Level")) or None, "action_code": txt(g(r, "Action Code")) or None,
                    "link": txt(g(r, "Link")) or None, "file_updated_at": updated})
    return out


def asin_daily_rows(paths, skus, date_from, date_to=None):
    """Sales per ASIN per day from exports that carry an ASIN column (daily / hourly / usa_amz_sso_hourly),
    same mapping as pull-hourly. When two files cover the same day, the later file in `paths` wins."""
    import openpyxl
    want = {s.upper() for s in skus}
    by_day = {}                                    # date -> {(asin): row}
    for path in paths:
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        ws = next(w for w in wb.worksheets if any(str(c).strip().lower() == "sku" for c in next(w.iter_rows(max_row=1, values_only=True)) if c))
        it = ws.iter_rows(values_only=True)
        h = [re.sub(r"[\s-]+", "_", str(c).strip().lower()) if c is not None else "" for c in next(it)]
        col = {k: i for i, k in enumerate(h) if k}
        dk = next(k for k in ("date", "day", "report_date", "date_time_local", "report_hour") if k in col)
        ak = "asin" if "asin" in col else "product_id"
        gk = next(k for k in ("ordered_gmv", "ordered_revenue_gmv", "ordered_nmv") if k in col)
        g = lambda r, k: r[col[k]] if k in col and col[k] < len(r) else None
        file_days = {}
        for r in it:
            sku = (txt(g(r, "sku")) or "").replace("\u200b", "").upper()
            if sku not in want or ("country" in col and (txt(g(r, "country")) or "").upper() not in ("USA", "US")):
                continue
            d = g(r, dk)
            if isinstance(d, (int, float)):
                d = datetime(1899, 12, 30) + timedelta(days=float(d) + 1e-6)
            elif isinstance(d, str):
                try:
                    d = datetime.fromisoformat(d.strip()[:10])
                except ValueError:
                    continue
            if not hasattr(d, "date"):
                continue
            d = d.date()
            asin = (txt(g(r, ak)) or "").upper()
            if d < date_from or (date_to and d > date_to) or not re.fullmatch(r"B0[0-9A-Z]{8}", asin):
                continue
            m = sale_measures(lambda k: num(g(r, k)), lambda k: k in col)
            ads, promo = m["ads"], m["promo"]
            x = file_days.setdefault(d, {}).setdefault(asin, {"asin": asin, "date": d.isoformat(), "sku": sku, "units": 0.0, "gmv": 0.0, "ads": 0.0, "promo": 0.0, "glance_views": 0.0})
            x["units"] += num(g(r, "ordered_units")); x["gmv"] += num(g(r, gk)); x["ads"] += ads; x["promo"] += promo
            x["glance_views"] += num(g(r, "glance_views")) + num(g(r, "glance_view"))
        by_day.update(file_days)                   # later file replaces whole days
        print(f"  {os.path.basename(path)}: {len(file_days)} days", flush=True)
    rows = [dict(v, **{k: round(v[k], 4) for k in ("units", "gmv", "ads", "promo", "glance_views")}) for d in sorted(by_day) for v in by_day[d].values()]
    return [r for r in rows if r["units"] or r["gmv"] or r["ads"] or r["promo"] or r["glance_views"]]


# ---------------------------------------------------------------------------
# Monthly + weekly targets from "SSO_US_<Mon>.<year>_Target_<date>_Team_*.xlsx", PIC from the follow-up
# ---------------------------------------------------------------------------
def followup_pic_rows(path, sheet):
    """Tracking sheet of the follow-up (header on row 4): SKUs that have a PIC. Rows without a PIC are left out."""
    import openpyxl
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True)[sheet]
    rows = list(ws.iter_rows(values_only=True))
    h = [str(c).strip() if c is not None else "" for c in rows[3]]
    col = {k: i for i, k in enumerate(h) if k}
    def g(r, k):  # Excel error cells (#N/A, #REF!…) count as empty
        v = r[col[k]] if k in col and col[k] < len(r) else None
        return None if isinstance(v, str) and re.fullmatch(r"#[A-Z/0!?]+[!?]?", v.strip()) else v
    out, no_pic = {}, []
    for r in rows[4:]:
        sku = (txt(g(r, "SKU")) or "").replace("\u200b", "").strip().upper()
        if not re.fullmatch(r"[0-9A-Z]{4}", sku):
            continue
        pic = (txt(g(r, "PIC")) or "").strip()
        if not pic:
            no_pic.append(sku)
            continue
        out[sku] = {"sku": sku, "pic": pic, "lifecycle": txt(g(r, "Lifecycle")) or None,
                    "product_name": (txt(g(r, "Product Name")) or "").replace("\u200b", "").strip() or None,
                    "main_pl": txt(g(r, "New Product line")) or None, "category": txt(g(r, "Category")) or None,
                    "selling_type": txt(g(r, "Selling type")) or None, "asin": txt(g(r, "ASIN")) or None,
                    "asin_status": txt(g(r, "ASIN status")) or None,
                    "salable_y4a": num(g(r, "SALABLE Y4A")), "salable_amz": num(g(r, "SALABLE AMZ"))}
    return out, no_pic


def month_target_rows(path, month):
    """Final target per SKU and its weekly split, read from the last plan block of the sheet: the block
    labelled on row 2 ("Bottom up Plan" at AC, and from Nov.2026 a revised "Final" block after it), each
    laid out RRP | Final target unit | Final target GMV | Ads | Promo | week units… | week Ads… | week Promo…
    (one column per week; the last week column covers the rest of the month, e.g. "W47 (incl 29&30/11)"
    = 22/11 → 30/11); from Dec.2026 a revised week Ads run and week Promo run follow "Note" and are used,
    with the monthly Ads / Promo from the "Sau update" block (their sums), and the "Stretch target" block
    (stretch units / GMV / Ads / Promo, monthly only) is read into stretch_* when the file has it.
    Weekly GMV = weekly units × RRP.
    Weeks are calendar weeks Sunday → Saturday starting at the month start; the last file week
    runs to the month end."""
    import calendar
    import openpyxl
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    # the "<Mon>.<year> Target" sheet (Dec.2026 has a pivot "Sheet2" in front of it), else the first sheet
    ws = next((w for w in wb.worksheets if "target" in w.title.lower()), wb.worksheets[0])
    rows = list(ws.iter_rows(values_only=True))
    hdr = rows[2]
    L = lambda c: openpyxl.utils.column_index_from_string(c) - 1
    # plan blocks: a label on row 2 at or after AC above an "RRP" header; the last one is the final plan
    starts = [i for i in range(L("AC"), len(hdr)) if txt(rows[1][i] if i < len(rows[1]) else None) and str(hdr[i] or "").strip() == "RRP"]
    if not starts:
        raise SystemExit("File target không có khối kế hoạch (nhãn ở dòng 2 trên cột RRP, từ cột AC)")
    b = starts[-1]
    block_end = len(hdr)
    U, G, A, P = b + 1, b + 2, b + 3, b + 4
    # SKU column: C until Nov.2026; from Dec.2026 the file starts with a PIC column, so SKU moves to D
    S = next((i for i in range(L("F")) if str(hdr[i] or "").strip() == "SKU"), L("C"))
    expect = {"SKU": (S, "SKU"), "units": (U, "Final target unit"), "GMV": (G, "Final target GMV"), "Ads": (A, "Ads"), "Promo": (P, "Promo")}
    bad = [f"{k}: cột {openpyxl.utils.get_column_letter(i + 1)}={hdr[i]!r}" for k, (i, v) in expect.items() if str(hdr[i] or "").strip() != v]
    if bad:
        raise SystemExit("File target không đúng cột mong đợi: " + ", ".join(bad))
    print(f"  target block: {txt(rows[1][b])} (cột {openpyxl.utils.get_column_letter(b + 1)})")
    # From Dec.2026 a "Sau update" block (row-2 label above Ads | Promo, BY:BZ) gives the revised monthly
    # Ads / Promo = the sum of the revised week runs; use it so the monthly MKT target equals the weekly split.
    upd = next((i for i in range(P + 1, len(hdr) - 1) if "sau update" in str(txt(rows[1][i] if i < len(rows[1]) else None) or "").lower()
                and str(hdr[i] or "").strip() == "Ads" and str(hdr[i + 1] or "").strip() == "Promo"), None)
    if upd is not None:
        A, P_m = upd, upd + 1
        print(f"  monthly Ads / Promo: 'Sau update' (cột {openpyxl.utils.get_column_letter(A + 1)}:{openpyxl.utils.get_column_letter(P_m + 1)})")
    else:
        P_m = P
    # Stretch target (Dec.2026 on, Y:AB): found by header name; absent = no stretch target (NULL)
    hpos = {str(h).strip().lower(): i for i, h in enumerate(hdr) if h is not None}
    st_cols = {k: hpos.get(h) for k, h in (("stretch_units", "stretch target units"), ("stretch_gmv", "stretch target gmv"),
                                           ("stretch_ads", "stretch ads budget"), ("stretch_promo", "stretch promotion budget"))}
    has_stretch = all(v is not None for v in st_cols.values())
    if any(v is not None for v in st_cols.values()) and not has_stretch:
        raise SystemExit(f"File target: thiếu cột stretch: {[k for k, v in st_cols.items() if v is None]}")
    if has_stretch:
        print(f"  stretch target: cột {openpyxl.utils.get_column_letter(st_cols['stretch_units'] + 1)}:{openpyxl.utils.get_column_letter(st_cols['stretch_promo'] + 1)}")
    wk_cols = [i for i in range(P + 1, block_end) if re.match(r"^W\d+", str(hdr[i] or ""))]
    # week columns come in runs that each start again at the first week label: units, Ads, Promo.
    # From Dec.2026 the file adds a revised Ads run and Promo run after "Note" (BO:BS, BT:BX):
    # units = first run, Ads / Promo = the last two runs.
    first_wk = str(hdr[wk_cols[0]]).strip() if wk_cols else None
    runs = []
    for i in wk_cols:
        if str(hdr[i]).strip() == first_wk or not runs:
            runs.append([])
        runs[-1].append(i)
    if len(runs) < 3 or len({len(r) for r in runs}) != 1:
        raise SystemExit(f"File target: không tách được các khối tuần (units / Ads / Promo): {[len(r) for r in runs]}")
    n = len(runs[0])
    units_c, ads_c, promo_c = runs[0], runs[-2], runs[-1]
    print(f"  week columns: units {openpyxl.utils.get_column_letter(units_c[0] + 1)}, Ads {openpyxl.utils.get_column_letter(ads_c[0] + 1)}, Promo {openpyxl.utils.get_column_letter(promo_c[0] + 1)} ({n} weeks)")
    # calendar weeks of the month (Sunday start), cut at the month ends
    first = month
    last = date(month.year, month.month, calendar.monthrange(month.year, month.month)[1])
    sun = first - timedelta(days=(first.weekday() + 1) % 7)
    cal = []
    while sun <= last:
        cal.append((sun, max(sun, first), min(sun + timedelta(days=6), last)))
        sun += timedelta(days=7)
    # file week k = calendar week k, the last file week takes every remaining calendar week
    groups = [[cal[k]] for k in range(n - 1)] + [cal[n - 1:]]
    monthly, weekly = [], []
    for r in rows[3:]:
        sku = (txt(r[S]) or "").replace("\u200b", "").strip().upper()
        if not re.fullmatch(r"[0-9A-Z]{4}", sku):
            continue
        mu, mg, ma, mp = (num(r[c]) for c in (U, G, A, P_m))
        rrp = num(r[b])
        m = {"sku": sku, "month": first, "target_units": round(mu, 4), "target_gmv": round(mg, 4),
             "ads_target": round(ma, 4), "promo_target": round(mp, 4)}
        if has_stretch:
            m.update({k: round(num(r[c]), 4) for k, c in st_cols.items()})
        monthly.append(m)
        for k, grp in enumerate(groups):
            wu, wa, wp = num(r[units_c[k]]), num(r[ads_c[k]]), num(r[promo_c[k]])
            wsun, ps, pe = grp[0][0], grp[0][1], grp[-1][2]   # the last file week runs to the month end
            # weekly GMV = weekly units × RRP (block's RRP column); without an RRP, the monthly GMV split by units
            gmv = wu * rrp if rrp else mg * wu / mu if mu else mg * ((pe - ps).days + 1) / last.day
            weekly.append({"sku": sku, "week_start": wsun, "period_start": ps, "period_end": pe,
                           "target_units": round(wu, 4), "target_gmv": round(gmv, 4),
                           "ads_target": round(wa, 4), "promo_target": round(wp, 4),
                           "source": os.path.basename(path)})
    return monthly, weekly


STRETCH_COLS = ["stretch_units", "stretch_gmv", "stretch_ads", "stretch_promo"]


def write_stretch_targets(out_dir, target_path, month, skus=None):
    """Only the stretch target of a month (stretch_* of targets_monthly), for a month whose base target is
    already loaded: updates the rows that exist, touches nothing else. `skus` limits it to those SKUs."""
    monthly, _ = month_target_rows(target_path, month)
    rows = [r for r in monthly if "stretch_gmv" in r and (skus is None or r["sku"] in skus)]
    if not rows:
        raise SystemExit("File target không có khối Stretch target (Stretch target units / GMV / Ads budget / promotion budget)")
    values = ",\n".join("(" + ",".join(lit(r[c]) for c in ["sku"] + STRETCH_COLS) + ")" for r in rows)
    body = (f"update targets_monthly t set {', '.join(f'{c} = v.{c}' for c in STRETCH_COLS)}, updated_at = now()\n"
            f"from (values\n{values}\n) as v(sku, {', '.join(STRETCH_COLS)})\nwhere t.sku = v.sku and t.month = '{month}';")
    tot = lambda k: sum(r[k] for r in rows)
    tag = f"{month:%Y_%m}"
    write(out_dir, f"24_stretch_targets_{tag}.sql", body,
          header=f"-- {len(rows)} SKUs · stretch GMV {tot('stretch_gmv'):,.0f} · Ads {tot('stretch_ads'):,.0f} · Promo {tot('stretch_promo'):,.0f} · units {tot('stretch_units'):,.0f}"
                 "\n-- needs supabase_stretch_target.sql; only updates SKUs already in targets_monthly for the month")
    return rows


def write_month_targets(out_dir, target_path, month, followup_path, sheet):
    pics, no_pic = followup_pic_rows(followup_path, sheet)
    monthly, weekly = month_target_rows(target_path, month)
    keep = set(pics)
    skipped = sorted({r["sku"] for r in monthly} - keep)
    monthly = [r for r in monthly if r["sku"] in keep]
    weekly = [r for r in weekly if r["sku"] in keep]
    tag = f"{month:%Y_%m}"
    # 1) SKU master: new SKUs inserted whole; existing SKUs only get the new PIC and lifecycle
    cols = ["sku", "pic", "lifecycle", "product_name", "main_pl", "category", "selling_type", "asin", "asin_status", "salable_y4a", "salable_amz"]
    body = upsert_sql("skus", cols, list(pics.values()), ["sku"], update=["pic", "lifecycle"])
    write(out_dir, f"21_skus_pic_{tag}.sql", body,
          header=f"-- {len(pics)} SKUs with a PIC in {sheet} (PIC + lifecycle updated; new SKUs added) · {len(no_pic)} rows without PIC left out")
    # 2) monthly target (replaces the month); stretch_* only when the file has a stretch block
    stretch = any("stretch_gmv" in r for r in monthly)
    mcols = ["sku", "month", "target_units", "target_gmv", "ads_target", "promo_target"] + (STRETCH_COLS if stretch else [])
    body = f"delete from targets_monthly where month = '{month}';\n\n" + upsert_sql("targets_monthly", mcols, monthly, ["sku", "month"])
    tot = lambda k: sum(r.get(k) or 0 for r in monthly)
    write(out_dir, f"22_targets_{tag}.sql", body,
          header=f"-- {len(monthly)} SKUs · GMV {tot('target_gmv'):,.0f} · Ads {tot('ads_target'):,.0f} · Promo {tot('promo_target'):,.0f} · units {tot('target_units'):,.0f}"
                 + (f"\n-- stretch: GMV {tot('stretch_gmv'):,.0f} · Ads {tot('stretch_ads'):,.0f} · Promo {tot('stretch_promo'):,.0f} · units {tot('stretch_units'):,.0f}"
                    " · needs supabase_stretch_target.sql" if stretch else "")
                 + (f"\n-- left out (no PIC in follow-up): {', '.join(skipped)}" if skipped else "") + "\n-- run 21_skus_pic first")
    # 3) weekly target (needs supabase_weekly_targets.sql)
    wcols = ["sku", "week_start", "period_start", "period_end", "target_units", "target_gmv", "ads_target", "promo_target", "source"]
    body = f"delete from targets_weekly where period_start >= '{month}' and period_start < '{(month.replace(day=28) + timedelta(days=4)).replace(day=1)}';\n\n" + upsert_sql(
        "targets_weekly", wcols, weekly, ["sku", "period_start"])
    write(out_dir, f"23_targets_weekly_{tag}.sql", body, header=f"-- {len(weekly)} SKU-week rows · needs supabase_weekly_targets.sql")
    return monthly, weekly, skipped, no_pic


BTR_COLS = ["offer_id", "asin", "sku", "pic", "sales_manager", "sales_channel", "submission_date", "po_count", "retention_fees",
            "retention_agreement_id", "product_title", "offer_name", "offer_state", "status", "st_start", "st_end", "as_of",
            "submitted_qty", "accepted_qty", "vendor_resp_qty", "product_cost", "sold_qty", "est_sold_end", "est_retention",
            "retention_rate", "ad_spend", "promo_spend", "alert_level", "action_code", "link", "file_updated_at"]
INV_COLS = ["sku", "asin", "asin_status", "dep", "salable_y4a", "salable_amz", "incoming_y4a", "incoming_amz", "snapshot_at"]


def write_btr(out_dir, btr_path, inv_path, manager="Nguyen Tu"):
    inv = asin_inventory_rows(inv_path) if inv_path else []
    if inv:
        body = "delete from asin_inventory;\n\n" + upsert_sql("asin_inventory", INV_COLS, inv, ["sku", "asin"])
        write_split(out_dir, "18_asin_inventory", body, header=f"-- {len(inv)} SKU × ASIN rows (SSO) · snapshot {inv[0]['snapshot_at']} · needs supabase_btr.sql")
    if btr_path:
        a2s = {r["asin"]: r["sku"] for r in inv}
        rows = btr_rows(btr_path, a2s, manager)
        body = upsert_sql("btr_offers", BTR_COLS, rows, ["offer_id", "asin"]) + "\n\nupdate btr_offers set loaded_at = now();"
        # ASIN → SKU: the follow-up's ASIN (skus) first, then the per-ASIN inventory
        body += "\n\nupdate btr_offers b set sku = s.sku from skus s where s.asin = b.asin and b.sku is distinct from s.sku;"
        body += "\n\nupdate btr_offers b set sku = i.sku from asin_inventory i where b.sku is null and i.asin = b.asin;"
        write(out_dir, "17_btr_offers.sql", body, header=f"-- {len(rows)} BTR ASINs (Sales Manager {manager or 'all'}, with a Sell-through start date) · "
              f"file {rows[0]['file_updated_at'] if rows else '?'} · needs supabase_btr.sql")


def load_target(path, team):
    t = pd.read_excel(path, sheet_name=0, header=1)
    c = list(t.columns)
    t["SKU"] = t[c[0]].astype(str).str.strip()
    t["_team"] = t[c[6]].astype(str)
    # final columns AD..AH (0-based 29..33): units, GMV, MKT plan, Ads, Promo
    t["_units"] = pd.to_numeric(t[c[29]], errors="coerce")
    t["_gmv"] = pd.to_numeric(t[c[30]], errors="coerce")
    t["_mkt"] = pd.to_numeric(t[c[31]], errors="coerce")
    t["_ads"] = pd.to_numeric(t[c[32]], errors="coerce")
    t["_promo"] = pd.to_numeric(t[c[33]], errors="coerce")
    labels = {}
    for _, r in t.iterrows():
        labels[r["SKU"]] = {
            "asin_target": txt(r[c[1]]), "product_name": txt(r[c[2]]), "category": txt(r[c[3]]),
            "product_line": txt(r[c[4]]), "channel": txt(r[c[7]]), "moc": num(r[c[8]], None),
            "moc_band": txt(r[c[9]]), "portfolio": txt(r[c[10]]), "block_ads": txt(r[c[11]]),
            "war_plan": txt(r[c[12]]), "labels": txt(r[c[13]]), "po_treatment": txt(r[c[14]]),
            "rrp": num(r[c[15]], None), "normal_asp": num(r[c[16]], None), "team": r["_team"],
        }
    team_rows = t[(t["_team"] == team) & (t["_units"].notna() | t["_gmv"].notna())]
    return labels, team_rows


def build_skus(tracking, inv, target_labels, team_rows):
    rows = []
    seen = set()

    def base(sku):
        lab = target_labels.get(sku, {})
        iv = inv.get(sku, {})
        return {
            "sku": sku, "channel": lab.get("channel"), "portfolio": lab.get("portfolio"),
            "moc": lab.get("moc"), "moc_band": lab.get("moc_band"), "rrp": lab.get("rrp"),
            "block_ads": lab.get("block_ads"), "labels": lab.get("labels"), "war_plan": lab.get("war_plan"),
            "po_treatment": lab.get("po_treatment"), "normal_asp": lab.get("normal_asp"),
            "salable_y4a": iv.get("salable_y4a", 0.0), "salable_amz": iv.get("salable_amz", 0.0),
            "asin_status": iv.get("asin_status"),
        }

    for _, r in tracking.iterrows():
        sku = r["SKU"]
        rec = base(sku)
        rec.update({
            "product_name": txt(r.get("Product Name")), "asin": txt(r.get("ASIN")), "pic": txt(r.get("PIC")),
            "main_pl": txt(r.get("New Product line")), "sub_pl": txt(r.get("Old Product Line")),
            "category": txt(r.get("Category")), "lifecycle": txt(r.get("Lifecycle")),
            "selling_type": txt(r.get("Selling type")),
        })
        if sku not in inv:  # fall back to the follow-up file's own stock columns
            rec["salable_y4a"] = num(r.get("SALABLE Y4A"))
            rec["salable_amz"] = num(r.get("SALABLE AMZ"))
            rec["asin_status"] = txt(r.get("ASIN status"))
        rows.append(rec)
        seen.add(sku)
    # target rows for the team that are missing from the follow-up list
    for _, r in team_rows.iterrows():
        sku = r["SKU"]
        if sku in seen:
            continue
        lab = target_labels.get(sku, {})
        rec = base(sku)
        rec.update({"product_name": lab.get("product_name"), "asin": (lab.get("asin_target") or "").split(";")[0].strip() or None,
                    "pic": None, "main_pl": lab.get("product_line"), "sub_pl": None, "category": lab.get("category"),
                    "lifecycle": None, "selling_type": None})
        rows.append(rec)
        seen.add(sku)
    return rows


# ---------------------------------------------------------------------------
# 2) Daily sales history
# ---------------------------------------------------------------------------
SALES_COLS = ["sku", "date", "units", "gmv", "ads", "promo", "ads_gmv", "ads_units", "total_clicks",
              "total_impressions", "glance_views", "ordered_revenue", "ordered_nmv", "sp_spend", "sb_spend",
              "sd_spend", "dsp_spend", "aff_spend", "promo_deal", "promo_coupon", "promo_discount", "customer_returns", "category", "source_file"]


def load_daily_sso(path):
    """"Daily_SSO_US_Data_Extraction -- USA" (report_date, one row per SKU per ASIN per day) → sales_daily rows.
    Its newest days can carry ads only (sales not closed yet): days without any units, GMV or glance views
    are left out, as in pull-hourly, so the hourly load keeps them."""
    d = _norm_cols(pd.read_excel(path))
    d["report_date"] = pd.to_datetime(d["report_date"], errors="coerce")
    d = d[d["report_date"].notna() & d["sku"].notna()].copy()
    if "country" in d.columns:
        d = d[d["country"].astype(str).str.strip().str.upper().isin(["USA", "US"])]
    f = lambda c: pd.to_numeric(d[c], errors="coerce").fillna(0) if c in d.columns else 0
    m = sale_measures(f, lambda c: c in d.columns, daily=True)
    out = pd.DataFrame({
        "sku": d["sku"].astype(str).str.replace("\u200b", "").str.strip(), "date": d["report_date"].dt.date,
        "units": f("ordered_units"), "gmv": f("ordered_gmv"), "ads": m["ads"], "promo": m["promo"],
        "ads_gmv": m["ads_gmv"], "ads_units": m["ads_units"], "total_clicks": m["clicks"], "total_impressions": m["impressions"],
        "glance_views": m["glance_views"], "ordered_revenue": 0, "ordered_nmv": f("ordered_nmv"),
        "sp_spend": m["sp_spend"], "sb_spend": m["sb_spend"], "sd_spend": m["sd_spend"], "dsp_spend": f("dsp_spend"), "aff_spend": 0,
        "promo_deal": m["promo_deal"], "promo_coupon": m["promo_coupon"], "promo_discount": m["promo_discount"],
        "customer_returns": f("customer_returns"),
        "category": d["product_line"].astype(str) if "product_line" in d.columns else None, "source_file": os.path.basename(path),
    })
    day = out.groupby("date")[["units", "gmv", "glance_views"]].sum()
    open_days = day[(day == 0).all(axis=1)].index
    if len(open_days):
        print(f"  {os.path.basename(path)}: skip {len(open_days)} day(s) without sales yet: {', '.join(map(str, sorted(open_days)))}", flush=True)
    return out[~out["date"].isin(open_days)]


def load_daily(paths):
    """Daily exports: "Yes4All_data_tusteam_<year>_daily" (Day / SKU) and "Daily_SSO_US_Data_Extraction" (report_date)."""
    frames, sso = [], []
    for p in paths:
        if "report_date" in _norm_cols(pd.read_excel(p, nrows=0)).columns:
            sso.append(load_daily_sso(p))
            continue
        d = pd.read_excel(p)
        d["Day"] = pd.to_datetime(d["Day"], errors="coerce")
        d = d[d["Day"].notna() & d["SKU"].notna()].copy()
        d["_src"] = os.path.basename(p)
        frames.append(d)
    if not frames:
        return _group_daily(pd.concat(sso, ignore_index=True))
    d = pd.concat(frames, ignore_index=True)
    d["SKU"] = d["SKU"].astype(str).str.strip()
    f = lambda c: pd.to_numeric(d[c], errors="coerce").fillna(0) if c in d else 0
    out = pd.DataFrame({
        "sku": d["SKU"], "date": d["Day"].dt.date,
        "units": f("Ordered_units"), "gmv": f("Ordered GMV"), "ads": f("Total ADS"), "promo": f("Total Promo"),
        "ads_gmv": f("Sb_ordered_nmv") + f("Sd_ordered_nmv") + f("Sp_ordered_nmv"),
        "ads_units": f("Sb_ordered_units") + f("Sd_ordered_units") + f("Sp_ordered_units"),
        "total_clicks": f("Sb_clicks") + f("Sd_clicks") + f("Sp_clicks"),
        "total_impressions": f("Sb_impressions") + f("Sd_impressions") + f("Sp_impressions"),
        "glance_views": f("Glance_views"), "ordered_revenue": f("Ordered_revenue"), "ordered_nmv": f("Ordered_nmv"),
        "sp_spend": f("sp_spend"), "sb_spend": f("sb_spend"), "sd_spend": f("sd_spend"),
        "dsp_spend": f("dsp_spend"), "aff_spend": f("aff_spend"),
        "promo_deal": f("Best_deal_spend") + f("Lightning_deal_spend"),
        "promo_coupon": f("Coupon_spend"),
        "promo_discount": f("Price_discount_spend") + f("VM_promo_spend"),
        "customer_returns": f("Customer_returns"),  # older workbook format: normally absent → 0
        "category": d["product_line"].astype(str), "source_file": d["_src"],
    })
    if sso:  # days the Daily_SSO_US export covers come from it only
        new_days = set(pd.concat(sso)["date"])
        out = out[~out["date"].isin(new_days)]
    return _group_daily(pd.concat([out] + sso, ignore_index=True))


def _group_daily(out):
    num_cols = [c for c in SALES_COLS if c not in ("sku", "date", "category", "source_file")]
    g = out.groupby(["sku", "date"], as_index=False).agg({**{c: "sum" for c in num_cols}, "category": "first", "source_file": "first"})
    for c in num_cols:
        g[c] = g[c].round(2)
    return g


# ---------------------------------------------------------------------------
# 3) Market research extracts
# ---------------------------------------------------------------------------
def _grab_json(h, start):
    i = h.find("{", start)
    depth = 0
    for j in range(i, len(h)):
        if h[j] == "{":
            depth += 1
        elif h[j] == "}":
            depth -= 1
            if depth == 0:
                return json.loads(h[i:j + 1])
    return None


def _mon(label):
    for fmt in ("%b-%y", "%b'%y", "%b %Y"):
        try:
            return datetime.strptime(label.strip(), fmt).date().replace(day=1)
        except ValueError:
            pass
    return None


CATEGORY_BY_FILE = [
    (r"tricep rope", "Tricep Ropes"), (r"soft.?kettlebell", "Soft Kettlebells"), (r"adjustable.?kettlebell", "Adjustable Kettlebells"),
    (r"3-handle", "3-Handle Kettlebells"), (r"adj(ustable)?.?(cast iron)?.?dumbbell", "Adjustable Dumbbells"), (r"cement", "Cement Dumbbells"),
    (r"neoprene", "Neoprene Dumbbells"), (r"balance.?board", "Balance Boards"), (r"balance.?pad", "Balance Pads"),
]


def category_of(fname):
    low = fname.lower()
    for rx, cat in CATEGORY_BY_FILE:
        if re.search(rx, low):
            return cat
    return os.path.splitext(fname)[0]


def parse_market(market_dir):
    variation, brand_monthly, asin_weekly, var_monthly = [], [], [], []
    seen_var = set()
    # xlsx "1.Market": blocks that start with a "Brand name" header row
    for path in sorted(glob.glob(os.path.join(market_dir, "*.xlsx"))):
        cat = category_of(os.path.basename(path))
        try:
            sheet = pd.read_excel(path, sheet_name="1.Market", header=None)
        except Exception:
            continue
        rows = sheet.values.tolist()
        for i, row in enumerate(rows):
            cells = [c for c in row]
            if not any(isinstance(c, str) and c.strip().lower() == "brand name" for c in cells):
                continue
            title = " ".join(str(c) for c in (rows[i - 1] if i else []) if isinstance(c, str)).lower()
            metric = "price" if "price" in title or "asp" in title else "revenue"
            start = next(j for j, c in enumerate(cells) if isinstance(c, str) and c.strip().lower() == "brand name")
            head = cells[start:]
            var_idx = []
            for j, h in enumerate(head):
                if j == 0 or not isinstance(h, (str, int, float)) or (isinstance(h, float) and math.isnan(h)):
                    continue
                hs = str(h).strip()
                if re.search(r"asin|link|total|rating|rank|discount|note|pattern", hs, re.I):
                    if re.search(r"total|rating|rank|discount|pattern|note", hs, re.I) and var_idx:
                        break
                    continue
                var_idx.append((start + j, hs))
            for r in rows[i + 1:i + 40]:
                name = r[start]
                if not isinstance(name, str) or not name.strip() or name.strip().lower() in ("total", "min price", "median price", "y4a vs med", "brand name"):
                    break
                for j, var in var_idx:
                    v = r[j] if j < len(r) else None
                    try:
                        v = float(v)
                    except (TypeError, ValueError):
                        continue
                    if math.isnan(v) or v <= 0:
                        continue
                    key = (cat, var, name.strip(), metric)
                    if key in seen_var:
                        continue
                    seen_var.add(key)
                    variation.append({"category": cat, "attribute": "variation", "variation": var, "brand": name.strip(),
                                      "metric": metric, "value": round(v, 2), "period": "Apr-Jun 2026", "source": os.path.basename(path)})
    # HTML reports with embedded data
    for path in sorted(glob.glob(os.path.join(market_dir, "*.html"))):
        cat = category_of(os.path.basename(path))
        h = open(path, encoding="utf-8", errors="ignore").read()
        src = os.path.basename(path)
        m = re.search(r"const MKT_DATA\s*=", h)
        if m:
            d = _grab_json(h, m.end())
            for s in d.get("series", []):
                for lab, v in zip(d["labels"], s["values"]):
                    mo = _mon(lab)
                    if mo and v is not None:
                        brand_monthly.append({"category": cat, "month": mo, "brand": s["brand"], "revenue": v, "units": None, "avg_price": None, "source": src})
        i = h.find("window.PXDATA=")
        if i > 0:
            d = _grab_json(h, i)
            dates = [datetime.strptime(x, "%m/%d/%Y").date() for x in d["dates"]]
            for s in d["series"]:
                for dt, p, u in zip(dates, s.get("p", []), s.get("u", [])):
                    if p is None and not u:
                        continue
                    asin_weekly.append({"category": cat, "asin": s["a"], "brand": s["b"], "title": (s.get("n") or "")[:200],
                                        "week_start": dt, "price": p, "units": u or 0, "source": src})
        for m in re.finditer(r'window\.SCDATA\["(\w+)"\]=', h):
            d = _grab_json(h, m.end() - 1)
            if not d or d.get("mode") not in (None, "units", "rev", "revenue", "gmv"):
                pass
            k = h.rfind("<h", 0, h.find('id="' + m.group(1) + '"'))
            heading = re.sub("<[^>]+>", "", h[k:k + 200]).lower()
            attr = "color" if "color" in heading else "size" if ("length" in heading or "size" in heading) else "weight" if "weight" in heading else "variation"
            for var in d.get("k", []):
                for lab, v in zip(d["m"], d["d"].get(var, [])):
                    mo = _mon(lab)
                    if mo and v is not None:
                        var_monthly.append({"category": cat, "attribute": attr, "variation": var, "month": mo, "value": v,
                                            "mode": str(d.get("mode") or ""), "source": src + "#" + m.group(1)})
    # brand × variation tables and per-line brand monthly data in the HTML reports
    import market_research as mr
    html_tables = []
    for path in sorted(glob.glob(os.path.join(market_dir, "*.html"))):
        raw = open(path, encoding="utf-8", errors="ignore").read()
        brand_monthly.extend(mr.json_brand_monthly(raw, os.path.basename(path)))
        html_tables.extend(mr.html_research(path, category_of(os.path.basename(path)))[2])
    for v in mr.variation_from_tables(html_tables):
        key = (v["category"], v["variation"], v["brand"], v["metric"])
        if key not in seen_var:
            seen_var.add(key)
            variation.append(v)
    bm = {}
    for r in brand_monthly:
        bm[(r["category"], r["month"], r["brand"])] = r
    brand_monthly = list(bm.values())
    # dedupe var_monthly (charts can repeat)
    uniq = {}
    for r in var_monthly:
        uniq[(r["category"], r["attribute"], r["variation"], r["month"], r["mode"])] = r
    return variation, brand_monthly, asin_weekly, list(uniq.values())


# ---------------------------------------------------------------------------
# 4) CM3 base per unit (from the Y4A CM3 by Lane V9.8 HTML)
#    Ported from yes4all-sales-dashboard/prepare_cm3_mart.py, evaluated with
#    Ads% = Promo% = 0 so only the per-unit margin before marketing is stored.
#    The dashboard then estimates CM3 = units × cm3_unit_base − Ads × 0.985 − Promo
#    (non-SPT lanes). FOB, duty and the other cost inputs never leave this script.
# ---------------------------------------------------------------------------
R_LB = {"DI": 0.00617589, "SPT": 0.00617589, "DS": 0.11579795}
R_CBM = {"DI": 6.207626, "SPT": 6.207626, "DS": 116.392987}
CU_LB, CU_CBM = 0.00634563, 6.378239
ARD = {"DI": 135, "DS": 168, "SPT": 35}
FRATE = 0.115 / 365


def lane_of(channel, canonical):
    c = (channel or "").upper().strip()
    for lane in ("SPT", "DS", "DI"):
        if c.startswith(lane):
            return lane
    cur = (canonical or "").upper()
    return "SPT" if "SPT" in cur else "DS" if "DS" in cur else "DI"


def stack_lane(channel, canonical):
    """Lane written to cm3_cost_stack: lane_of, but none where it falls back to DI and neither the channel nor the file
    names a lane. The Market calculator opens a row without a lane on DI, so it shows the same either way."""
    lane = lane_of(channel, canonical)
    named = (channel or "").upper().strip().startswith("DI") or "DI" in (canonical or "").upper()
    return lane if lane != "DI" or named else None


def cm3_unit_base(p, lane):
    if not p.get("ok"):
        return None
    asp = num(p.get("gmv"))
    revenue = num(p.get({"DI": "rdi", "DS": "rds", "SPT": "sptp"}[lane]))
    if asp <= 0 or revenue <= 0:
        return None
    fob, duty, wt, cbm = num(p.get("fob")), num(p.get("duty")), num(p.get("wt")), num(p.get("cbm"))
    c = {k: 0.0 for k in ["fob", "tariff", "inb", "cirro", "vt", "perf", "stor", "pp", "lm", "ads"]}
    c["fob"] = -fob
    c["tariff"] = -fob * duty
    c["inb"] = -max(wt * R_LB[lane], cbm * R_CBM[lane])
    nmv = revenue if lane == "SPT" else asp
    if lane == "DI":
        c["vt"], c["perf"] = -revenue * 0.01, -revenue * 0.005
    elif lane == "DS":
        c["cirro"] = -max(wt * CU_LB, cbm * CU_CBM)
        c["vt"], c["perf"] = -revenue * 0.1375, -revenue * 0.005
        c["stor"] = -cbm * 20.10
        c["pp"] = -(1.50 + max(wt - 20, 0) * 0.10)
    ar = ARD[lane]
    io = 0 if lane in ("DI", "SPT") else 60
    fin = (c["fob"] * (ar - 120) + c["tariff"] * (ar - 68) + (c["inb"] + c["cirro"]) * (ar - io)
           + (c["pp"] + c["lm"]) * (ar - 103)) * FRATE
    pre_tu = revenue + sum(c.values()) + fin
    true_up = 0.0
    if lane in ("DI", "DS") and nmv > 0:
        csa = 0.505 if lane == "DI" else 0.40
        net_ppm = (nmv - revenue + abs(c["vt"]) + abs(c["perf"])) / nmv
        true_up = max(0.0, csa - net_ppm) * nmv
    return round(pre_tu - true_up, 4)


# cm3_cost_stack.source of a cost typed on the page Chỉnh SKU (supabase_sku_cost.sql). Only a complete row of the file
# replaces such a cost; 06 and 08 follow the same rule (cost_complete). Run 08 first: from then on the page refuses to edit a
# complete cost, so no save between the two can leave the cost of the file next to the CM3 of a typed one.
COST_PAGE = "page"


def cm3_payload(html_path):
    """The data block of the CM3 file: (products by SKU, source text)."""
    with open(html_path, encoding="utf-8") as fh:
        html = fh.read()
    payload = json.loads(re.search(r'<script id="DATA" type="application/json">(.*?)</script>', html, re.S).group(1))
    return {str(p["s"]).strip(): p for p in payload["products"]}, f"{payload.get('v')} · {payload.get('canon')} · built {payload.get('built')}"


def stack_row(r, p, src):
    """Row of cm3_cost_stack for one SKU. A blank cost is None, never 0: the deal calculator (deal-calc.js) names what is missing."""
    return {"sku": r["sku"], "lane": stack_lane(r.get("channel"), p.get("cur")), "fob": num(p.get("fob"), None), "duty": num(p.get("duty"), None),
            "weight_lb": num(p.get("wt"), None), "cbm": num(p.get("cbm"), None), "asp_canon": num(p.get("gmv"), None), "rev_di": num(p.get("rdi"), None),
            "rev_ds": num(p.get("rds"), None), "rev_spt": num(p.get("sptp"), None), "source": src}


def cost_complete(row, channel):
    """Does a stack_row hold all its CM3 needs, as it will be stored (lit: 4 decimals)? The rule of sku_cost_complete
    (supabase_sku_cost.sql) and DealCalc.missingCost (deal-calc.js); channel = that of the SKU row of this load."""
    c = (channel or "").upper().strip()
    if row["lane"] is None or not (c in ("", "N/A") or c.startswith(("DI", "DS", "SPT"))):
        return False
    stored = {k: None if lit(v) == "null" else float(lit(v)) for k, v in row.items() if k not in ("sku", "lane", "source")}
    needed = ["fob", "weight_lb", "cbm", "asp_canon", {"DI": "rev_di", "DS": "rev_ds", "SPT": "rev_spt"}[row["lane"]]]
    return all((stored[k] or 0) > 0 for k in needed) and stored["duty"] is not None and stored["duty"] >= 0


def cm3_stack_sql(html_path, sku_rows):
    products, src = cm3_payload(html_path)
    full, part = [], []
    for r in sku_rows:
        p = products.get(r["sku"])
        if not p or not p.get("ok"):
            continue
        row = stack_row(r, p, src)
        (full if cost_complete(row, r.get("channel")) else part).append(row)
    cols = ["sku", "lane", "fob", "duty", "weight_lb", "cbm", "asp_canon", "rev_di", "rev_ds", "rev_spt", "source"]
    return "\n\n".join(filter(None, [
        upsert_sql("cm3_cost_stack", cols, full, ["sku"]),
        upsert_sql("cm3_cost_stack", cols, part, ["sku"], where=f"cm3_cost_stack.source is distinct from {lit(COST_PAGE)}")]))


def cm3_base_sql(rows):
    """rows of build_cm3 → 06_cm3.sql"""
    return "\n".join(
        f"update skus set cm3_unit_base = {lit(r['cm3_unit_base'])}, cm3_lane = {lit(r['cm3_lane'])}, cm3_source = {lit(r['cm3_source'])} where sku = {lit(r['sku'])}"
        + ("" if r["complete"] else f" and not exists (select 1 from cm3_cost_stack c where c.sku = skus.sku and c.source = {lit(COST_PAGE)})") + ";"
        for r in rows)


def build_cm3(html_path, sku_rows):
    products, src = cm3_payload(html_path)
    out = []
    for r in sku_rows:
        p = products.get(r["sku"])
        if not p:
            continue
        lane = lane_of(r.get("channel"), p.get("cur"))
        base = cm3_unit_base(p, lane)
        if base is not None:
            out.append({"sku": r["sku"], "cm3_unit_base": base, "cm3_lane": lane, "cm3_source": src,
                        "complete": cost_complete(stack_row(r, p, src), r.get("channel"))})
    return out


# ---------------------------------------------------------------------------
# 5) PIC weekly notes from the Excel KPI tracker (tabs "Week 1".."Week 4")
#    → weekly_reviews + review_actions, so the knowledge hub starts with history.
#    Week boundaries come from the tracker's Config tab (Sunday → Saturday).
# ---------------------------------------------------------------------------
SKU_STOP = {"ASIN", "PUSH", "DEAL", "BEST", "PRIME", "TYPE", "CASE", "ACOS", "TACOS"}


def parse_actions(text, ws):
    out, cur = [], None
    default_due = ws + pd.Timedelta(days=13)
    for raw in str(text or "").splitlines():
        t = raw.strip()
        if not t:
            continue
        m = re.match(r"^(\d{1,2})/(\d{1,2})\s*[:\-]?\s*(.*)$", t)
        if m:
            day, mon = int(m.group(1)), int(m.group(2))
            year = ws.year + (1 if mon < ws.month - 6 else 0)
            try:
                cur = pd.Timestamp(year=year, month=mon, day=day)
            except ValueError:
                cur = None
            t = m.group(3).strip()
            if not t:
                continue
        t = re.sub(r"^[\-•*·]+\s*", "", t)
        if len(t) < 3:
            continue
        skus = sorted({x for x in re.findall(r"\b[A-Z0-9]{4}\b", t) if re.search(r"[A-Z]", x) and x not in SKU_STOP})
        out.append({"text": t, "due": (cur or default_due).date(), "dated": cur is not None, "skus": skus})
    return out


def build_weekly_notes(tracker_path):
    xl = pd.ExcelFile(tracker_path)
    cfg = pd.read_excel(tracker_path, sheet_name="Config", header=None)
    starts = {}
    for _, r in cfg.iterrows():
        cells = list(r.values)
        for i, c in enumerate(cells):
            m = re.match(r"Tuần (\d) - Bắt đầu", str(c))
            if not m:
                continue
            date_cell = next((x for x in cells[i + 1:] if isinstance(x, (datetime, pd.Timestamp))), None)
            if date_cell is not None:
                starts[int(m.group(1))] = pd.Timestamp(date_cell).normalize()
    reviews, actions = [], []
    for n, ws in sorted(starts.items()):
        sheet = f"Week {n}"
        if sheet not in xl.sheet_names:
            continue
        t = pd.read_excel(tracker_path, sheet_name=sheet)
        col = lambda *names: next((c for c in t.columns if any(nm.lower() in str(c).lower() for nm in names)), None)
        c_pl, c_st, c_is, c_ow, c_ac, c_pic = col("Product Line"), col("Trạng thái"), col("Vấn đề", "Issues"), col("Owner"), col("Hành động", "Next action"), col("PIC")
        for _, r in t.iterrows():
            issue, action = txt(r.get(c_is)) if c_is else None, txt(r.get(c_ac)) if c_ac else None
            pl = txt(r.get(c_pl))
            if not pl or not (issue or action):
                continue
            owner = txt(r.get(c_ow)) or txt(r.get(c_pic))
            reviews.append({"week_start": ws.date(), "main_pl": pl, "owner": owner, "status": txt(r.get(c_st)),
                            "issue_text": issue, "action_text": action})
            for a in parse_actions(action, ws):
                actions.append({"week_start": ws.date(), "main_pl": pl, "owner": owner, **a})
    return sorted(starts.values()), reviews, actions


def weekly_notes_sql(tracker_path):
    weeks, reviews, actions = build_weekly_notes(tracker_path)
    parts = ["-- Freeze the weekly snapshots first (admin run, so re-freezing is allowed).",
             "select set_config('app.import_notes', 'on', false);"]
    parts += [f"select freeze_review_week({lit(w.date())}, true);" for w in weeks]
    if reviews:
        parts.append(upsert_sql("weekly_reviews", ["week_start", "main_pl", "owner", "status", "issue_text", "action_text"],
                                reviews, ["week_start", "main_pl"]))
    for a in actions:
        arr = "array[" + ",".join(lit(s) for s in a["skus"]) + "]::text[]" if a["skus"] else "'{}'::text[]"
        parts.append(
            "insert into review_actions (review_id, week_start, main_pl, owner, text, due_date, due_from_text, skus) "
            f"select id, {lit(a['week_start'])}, {lit(a['main_pl'])}, {lit(a['owner'])}, {lit(a['text'])}, {lit(a['due'])}, {lit(a['dated'])}, {arr} "
            f"from weekly_reviews w where w.week_start = {lit(a['week_start'])} and w.main_pl = {lit(a['main_pl'])} "
            f"and not exists (select 1 from review_actions x where x.review_id = w.id and x.text = {lit(a['text'])});")
    parts.append("select set_config('app.import_notes', 'off', false);")
    return "\n".join(parts), len(reviews), len(actions)


# ---------------------------------------------------------------------------
def write_market(out, market_dir):
    print("market")
    variation, brand_monthly, asin_weekly, var_monthly = parse_market(market_dir)
    body = "\n\n".join(filter(None, [
        "truncate market_variation, market_brand_monthly, market_asin_weekly, market_variation_monthly;",
        upsert_sql("market_variation", ["category", "attribute", "variation", "brand", "metric", "value", "period", "source"], variation,
                   ["category", "variation", "brand", "metric"]) if variation else "",
        upsert_sql("market_brand_monthly", ["category", "month", "brand", "revenue", "units", "avg_price", "source"], brand_monthly,
                   ["category", "month", "brand"]) if brand_monthly else "",
        upsert_sql("market_asin_weekly", ["category", "asin", "brand", "title", "week_start", "price", "units", "source"], asin_weekly,
                   ["asin", "week_start"]) if asin_weekly else "",
        upsert_sql("market_variation_monthly", ["category", "attribute", "variation", "month", "value", "mode", "source"], var_monthly,
                   ["category", "attribute", "variation", "month", "mode"]) if var_monthly else "",
    ]))
    write_split(out, "05_market", body, header=f"-- variation rows {len(variation)}, brand-month {len(brand_monthly)}, asin-week {len(asin_weekly)}, variation-month {len(var_monthly)}")

    print("market research library")
    from market_research import market_library
    reports, tables = market_library(market_dir, category_of)
    insights = []  # the Market tab shows market & competitor data only
    schema = open(os.path.join(SQL_DIR, "supabase_schema_v3.sql"), encoding="utf-8").read()
    ddl = schema[schema.index("-- 6) Market research library"):].split("\n", 1)[1]
    write_split(out, "09_market_research", market_research_sql(reports, insights, tables),
                header=f"-- {len(reports)} reports, {len(tables)} market/competitor tables · creates its tables if missing\n" + ddl)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--followup")
    ap.add_argument("--tracking-sheet", default="Tracking_0925")
    ap.add_argument("--inventory")
    ap.add_argument("--target")
    ap.add_argument("--target-month", help="first day of the target month, e.g. 2026-10-01")
    ap.add_argument("--team", default="Team Cẩm Tú")
    ap.add_argument("--daily", nargs="+")
    ap.add_argument("--market-dir")
    ap.add_argument("--cm3-html", help="Y4A_CM3_by_Lane_V98_*.html")
    ap.add_argument("--kpi-tracker", help="SSO_Sales_KPI_Tracker_*.xlsx (Week 1..4 PIC notes)")
    ap.add_argument("--lock-before", default="2026-09-01")
    ap.add_argument("--hourly", help="SSO Data Extraction Hourly export: overwrite one month of sales_daily (see --overwrite-month)")
    ap.add_argument("--overwrite-month", help="YYYY-MM to replace with the --hourly file, e.g. 2026-09 (deletes the whole month first)")
    ap.add_argument("--max-part-kb", type=int, default=600, help="max size of each sales history file (SQL Editor limit)")
    ap.add_argument("--month-target", help="SSO_US_<Mon>.<year>_Target_*.xlsx → 21_skus_pic / 22_targets / 23_targets_weekly (needs --target-month, --pic-followup)")
    ap.add_argument("--pic-followup", help="with --month-target: follow-up workbook whose tracking sheet gives the PIC per SKU")
    ap.add_argument("--pic-sheet", default="Tracking_0925", help="with --month-target: sheet of --pic-followup")
    ap.add_argument("--stretch-target", help="SSO_US_<Mon>.<year>_Target_*.xlsx → 24_stretch_targets.sql: only the stretch target, for a month already loaded (needs --target-month)")
    ap.add_argument("--btr",help="Born-to-run Alert export (.xlsx) → 17_btr_offers.sql")
    ap.add_argument("--btr-manager", default="Nguyen Tu", help="with --btr: keep the rows of this Sales Manager (empty string = all)")
    ap.add_argument("--asin-inventory", help="Yes4All_US_Inventory_<date>.xlsx (sheet report) → 18_asin_inventory.sql (per SKU × ASIN)")
    ap.add_argument("--asin-backfill", nargs="+", help="exports with an ASIN column, oldest first → 20_sales_asin_backfill.sql (sales_asin_daily)")
    ap.add_argument("--asin-skus", help="with --asin-backfill: comma-separated SKUs (default: the SKUs in --btr)")
    ap.add_argument("--asin-from", default="2026-08-01", help="with --asin-backfill: first day to load")
    ap.add_argument("--asin-to", help="with --asin-backfill: last day to load (leave out a partial last day; pull-hourly fills the recent days)")
    ap.add_argument("--known-skus", help="with --hourly only: 01_skus.sql (or a text file, one SKU per line) listing the managed SKUs")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)

    if a.hourly:
        # one-month overwrite from the hourly export, no other inputs needed
        if not a.known_skus:
            ap.error("--hourly needs --known-skus (and optionally --overwrite-month YYYY-MM)")
        txt = open(a.known_skus, encoding="utf-8").read()
        known = set(re.findall(r"^\('([^']+)',", txt, re.M)) or {l.strip() for l in txt.splitlines() if l.strip()}
        # category is the 7th column of 01_skus.sql rows (sku, product_name, asin, pic, main_pl, sub_pl, category, ...)
        for m in re.finditer(r"^\('([^']+)',(?:(?:'(?:[^']|'')*'|null),){5}'((?:[^']|'')*)'", txt, re.M):
            SKU_CATEGORY[m.group(1)] = m.group(2).replace("''", "'")
        rows = hourly_month_rows(a.hourly, a.overwrite_month, known)
        tot = sum(r["gmv"] for r in rows)
        info = f"-- {len(rows)} SKU-day rows, {len({r['sku'] for r in rows})} SKUs, GMV {tot:,.2f} · source {rows[0]['source_file'] if rows else a.hourly}"
        if a.overwrite_month:
            write(a.out, f"11_sales_{a.overwrite_month.replace('-', '_')}_overwrite.sql", overwrite_month_sql(rows, a.overwrite_month), header=info)
        elif rows:
            d0, d1 = min(r["date"] for r in rows), max(r["date"] for r in rows)
            name = f"12_sales_{d0:%Y_%m_%d}" + (f"_to_{d1:%Y_%m_%d}" if d1 != d0 else "") + ".sql"
            write(a.out, name, replace_days_sql(rows), header=info)
            hsql, hn = hourly_hour_sql(a.hourly, known)
            if hsql:
                write_split(a.out, name[:-4].replace("12_sales", "12b_sales_hourly"), hsql, header=f"-- {hn} SKU-hour rows (activity only) · needs sales_hourly (16_auto_ingest.sql)")
        if not a.followup:
            return
    if a.month_target and not a.followup:
        if not (a.target_month and a.pic_followup):
            ap.error("--month-target needs --target-month and --pic-followup")
        monthly, weekly, skipped, no_pic = write_month_targets(a.out, a.month_target, date.fromisoformat(a.target_month), a.pic_followup, a.pic_sheet)
        print(f"  {len(monthly)} SKU targets, {len(weekly)} SKU-weeks; no PIC: {len(no_pic)} follow-up rows; targets left out: {skipped}")
        return
    if a.stretch_target and not a.followup:
        if not a.target_month:
            ap.error("--stretch-target needs --target-month")
        rows = write_stretch_targets(a.out, a.stretch_target, date.fromisoformat(a.target_month))
        print(f"  {len(rows)} SKU stretch targets (file rows; the update only touches SKUs loaded for the month)")
        return
    if (a.btr or a.asin_inventory or a.asin_backfill) and not a.followup:
        if a.btr or a.asin_inventory:
            write_btr(a.out, a.btr, a.asin_inventory, a.btr_manager)  # BTR tab files only
        if a.asin_backfill:
            skus = [x.strip() for x in (a.asin_skus or "").split(",") if x.strip()] or \
                [r["sku"] for r in btr_rows(a.btr, {r["asin"]: r["sku"] for r in asin_inventory_rows(a.asin_inventory)}, a.btr_manager) if r["sku"]]
            rows = asin_daily_rows(a.asin_backfill, skus, date.fromisoformat(a.asin_from), date.fromisoformat(a.asin_to) if a.asin_to else None)
            body = f"select replace_sales_asin_days({lit(json.dumps(rows))}::jsonb, 'backfill');"
            write(a.out, "20_sales_asin_backfill.sql", body, header=f"-- {len(rows)} ASIN-day rows · {len(set(r['sku'] for r in rows))} SKUs · {rows[0]['date'] if rows else ''} → {rows[-1]['date'] if rows else ''} · needs supabase_btr.sql")
        return
    if a.market_dir and not a.followup:
        write_market(a.out, a.market_dir)  # market files only
        return
    for req in ("followup", "inventory", "target", "target_month", "daily"):
        if not getattr(a, req):
            ap.error(f"--{req.replace('_', '-')} is required for a full build")

    print("schema")
    shutil.copy(os.path.join(SQL_DIR, "supabase_schema_v2.sql"), os.path.join(a.out, "00_schema_v2.sql"))

    print("sku master")
    tracking = load_tracking(a.followup, a.tracking_sheet)
    snapshot_date, inv, incoming = load_inventory_report(a.inventory)
    labels, team_rows = load_target(a.target, a.team)
    skus = build_skus(tracking, inv, labels, team_rows)
    daily = load_daily(a.daily)
    known = {r["sku"] for r in skus}
    for sku in sorted(set(daily["sku"]) - known):  # sales for SKUs not in the follow-up list
        cat = daily.loc[daily["sku"] == sku, "category"].iloc[0]
        skus.append({"sku": sku, "main_pl": cat, "product_name": None})
    sku_cols = ["sku", "product_name", "asin", "pic", "main_pl", "sub_pl", "category", "lifecycle", "selling_type",
                "asin_status", "salable_y4a", "salable_amz", "channel", "portfolio", "moc", "moc_band", "rrp",
                "block_ads", "labels", "war_plan", "po_treatment", "normal_asp"]
    for r in skus:
        r["inventory_as_of"] = snapshot_date
    write(a.out, "01_skus.sql", upsert_sql("skus", sku_cols + ["inventory_as_of"], skus, ["sku"]))

    if a.cm3_html:
        rows = build_cm3(a.cm3_html, skus)
        write(a.out, "08_cm3_cost_stack.sql", cm3_stack_sql(a.cm3_html, skus), header="-- CM3 calculator inputs (V9.8). Run this BEFORE 06_cm3.sql.\n"
              "-- Read through cm3_inputs() (one SKU) and sku_costs() (every cost, for a PIC, leader or manager);\n"
              "-- sku_changes keeps the old and new cost of each save on the page Chỉnh SKU (leader and manager).")
        write(a.out, "06_cm3.sql", cm3_base_sql(rows), header=f"-- CM3 base per unit for {len(rows)} SKUs. Run this AFTER 08_cm3_cost_stack.sql:\n"
              "-- the other way round, a cost saved on the page Chỉnh SKU in between leaves a CM3 that does not belong to the cost.")

    print("targets")
    tm = a.target_month
    trows = [{"sku": r["SKU"], "month": tm, "target_units": round(num(r["_units"]), 2), "target_gmv": round(num(r["_gmv"]), 2),
              "ads_target": round(num(r["_ads"]), 2), "promo_target": round(num(r["_promo"]), 2)} for _, r in team_rows.iterrows()]
    tot = {k: round(sum(x[k] for x in trows)) for k in ("target_units", "target_gmv", "ads_target", "promo_target")}
    write(a.out, f"02_targets_{tm[:7].replace('-', '_')}.sql",
          upsert_sql("targets_monthly", ["sku", "month", "target_units", "target_gmv", "ads_target", "promo_target"], trows, ["sku", "month"]),
          header=f"-- {len(trows)} SKUs · totals {tot}")

    print("inventory + incoming")
    scope = known | set(daily["sku"])
    inv_rows = [{"sku": s, "snapshot_date": snapshot_date, "salable_y4a": v["salable_y4a"], "salable_amz": v["salable_amz"]}
                for s, v in inv.items() if s in scope]
    inc_rows = [{"sku": s, "week_start": wk, "qty_y4a": q[0], "qty_amz": q[1], "snapshot_date": snapshot_date}
                for (s, wk), q in incoming.items() if s in scope]
    body = (f"delete from incoming_weekly where snapshot_date = {lit(snapshot_date)};\n\n"
            + upsert_sql("inventory_snapshot", ["sku", "snapshot_date", "salable_y4a", "salable_amz"], inv_rows, ["sku", "snapshot_date"]) + "\n\n"
            + upsert_sql("incoming_weekly", ["sku", "week_start", "qty_y4a", "qty_amz", "snapshot_date"], inc_rows, ["sku", "week_start", "snapshot_date"]))
    write(a.out, "03_inventory_incoming.sql", body)

    print("demand forecast")
    dem = pd.read_excel(a.target, sheet_name=[s for s in pd.ExcelFile(a.target).sheet_names if s.lower().startswith("6 months demand team")][0], header=2)
    months = pd.date_range(tm, periods=6, freq="MS")
    frows = []
    for _, r in dem.iterrows():
        sku = txt(r["SKU"])
        if not sku:
            continue
        for i, mo in enumerate(months):
            frows.append({"sku": sku, "month": mo.date(), "units": round(num(r.iloc[7 + i]), 2), "gmv": round(num(r.iloc[13 + i]), 2),
                          "source": os.path.basename(a.target)})
    frows = [f for f in frows if f["sku"] in known]
    write(a.out, "04_demand_forecast.sql", upsert_sql("demand_forecast_monthly", ["sku", "month", "units", "gmv", "source"], frows, ["sku", "month"]))

    if a.market_dir:
        write_market(a.out, a.market_dir)

    if a.kpi_tracker:
        print("weekly notes")
        body, nr, na = weekly_notes_sql(a.kpi_tracker)
        write(a.out, "07_weekly_notes.sql", body, header=f"-- {nr} PIC notes, {na} actions · run after the sales files")

    print("sales history")
    hist = daily[daily["date"] < pd.Timestamp(a.lock_before).date()].sort_values(["date", "sku"])
    recs = hist.to_dict("records")
    parts = split_by_size(recs, a.max_part_kb * 1000, compact_sales_sql)
    for p, (chunk, body) in enumerate(parts):
        header = ("-- unlock locked history for this session only (see trg_sales_daily_lock)\n"
                  "select set_config('app.unlock_history', 'on', false);\n"
                  f"-- rows {len(chunk)} · {chunk[0]['date']} → {chunk[-1]['date']}")
        write(a.out, f"10_sales_history_{p + 1:02d}.sql", body +
              "\n\nselect set_config('app.unlock_history', 'off', false);", header=header)
    parts = len(parts)
    print(f"done: {len(skus)} SKUs, {len(trows)} target rows, {len(recs)} sales rows in {parts} parts")


if __name__ == "__main__":
    main()
