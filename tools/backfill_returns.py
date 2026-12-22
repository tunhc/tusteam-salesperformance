"""Backfill sales_daily.customer_returns from Daily SSO US Data Extraction exports (CSV or XLSX).

Only the one column is touched: an UPDATE per (sku, date) that already exists in sales_daily, so units / GMV /
ads / promo are never rewritten (replace_sales_days would delete and rebuild the whole day). Rows with 0 returns
are skipped (the column defaults to 0), so the script can be re-run safely.

Several files may overlap; for a date the file passed LAST wins (pass them oldest first, or let --sort-by-mtime
do it). Days a file has not closed yet (no ordered units for any SKU) are ignored.

  python tools/backfill_returns.py "Daily SSO ... (1).csv" "Daily SSO ... (4).csv" --out backfill_customer_returns.sql
  python tools/backfill_returns.py Downloads/Daily*.csv --sort-by-mtime --out ...

Run supabase_returns.sql (the column) first, then paste the generated SQL into the Supabase SQL Editor.
The script only reads the files and writes the SQL; it never connects to the database.
"""
import argparse
import os
import sys

import pandas as pd

ZW = "\u200b\u200c\u200d\ufeff"


def read_any(path):
    if path.lower().endswith((".xlsx", ".xls")):
        return pd.read_excel(path)
    for enc in ("utf-8", "cp1252", "latin-1"):
        try:
            return pd.read_csv(path, encoding=enc, low_memory=False)
        except UnicodeDecodeError:
            continue
    raise SystemExit(f"cannot decode {path}")


def returns_by_sku_day(path):
    d = read_any(path)
    d.columns = [str(c).strip().lower().replace(" ", "_").replace("-", "_") for c in d.columns]
    for need in ("report_date", "sku", "ordered_units", "customer_returns"):
        if need not in d.columns:
            raise SystemExit(f"{os.path.basename(path)}: missing column {need} (is it the Daily export? the hourly one has no returns)")
    if "country" in d.columns:
        d = d[d["country"].astype(str).str.strip().str.upper().isin(["USA", "US"])]
    d["date"] = pd.to_datetime(d["report_date"], errors="coerce").dt.date
    d = d[d["date"].notna() & d["sku"].notna()].copy()
    d["sku"] = d["sku"].astype(str).str.strip().str.strip(ZW).str.strip()
    for c in ("ordered_units", "customer_returns"):
        d[c] = pd.to_numeric(d[c], errors="coerce").fillna(0)
    sold = d.groupby("date")["ordered_units"].sum()
    closed = set(sold[sold > 0].index)
    g = d[d["date"].isin(closed)].groupby(["sku", "date"], as_index=False)["customer_returns"].sum()
    return {(r.sku, r.date): float(r.customer_returns) for r in g.itertuples()}, closed


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--out", required=True)
    ap.add_argument("--sort-by-mtime", action="store_true", help="oldest file first, so the newest file wins per date")
    ap.add_argument("--chunk", type=int, default=3000, help="rows per statement (the SQL Editor rejects very large scripts)")
    a = ap.parse_args()
    files = sorted(a.files, key=os.path.getmtime) if a.sort_by_mtime else a.files

    merged, day_src = {}, {}
    for f in files:
        vals, closed = returns_by_sku_day(f)
        for day in closed:  # this file replaces whatever older files said about the day
            for k in [k for k in merged if k[1] == day]:
                del merged[k]
            day_src[day] = os.path.basename(f)
        merged.update(vals)
    rows = sorted((s, d, v) for (s, d), v in merged.items() if v > 0)
    if not rows:
        raise SystemExit("no returns > 0 found")

    days = sorted({d for _, d, _ in rows})
    out = [f"-- customer_returns backfill: {len(rows)} SKU-days with returns, {days[0]} → {days[-1]}, "
           f"{int(sum(v for _, _, v in rows))} units. Updates that one column only.",
           "-- Run supabase_returns.sql first (adds the column). Days before data_locks.lock_before are skipped by the lock trigger.", "begin;"]
    for i in range(0, len(rows), a.chunk):
        chunk = rows[i:i + a.chunk]
        data = "\n".join(f"{s.replace('|', '')}|{d.isoformat()}|{v:g}" for s, d, v in chunk)
        assert "$d$" not in data
        out.append("update sales_daily sd set customer_returns = v.n\n"
                   "from (select upper(f[1]) as sku, f[2]::date as date, f[3]::numeric as n\n"
                   f"      from regexp_split_to_table($d$\n{data}\n$d$, '[\\r\\n]+') as l(x), string_to_array(x, '|') as f where x <> '') v\n"
                   "where upper(sd.sku) = v.sku and sd.date = v.date;")
    out.append("commit;")
    out.append("-- check: select date, sum(customer_returns) from sales_daily where date >= '" + days[0].isoformat() + "' group by 1 order by 1;")
    with open(a.out, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n\n".join(out) + "\n")
    print(f"{len(rows)} SKU-days, {len(days)} days ({days[0]} -> {days[-1]}), {int(sum(v for _, _, v in rows))} units -> {a.out}")
    by_file = {}
    for d in days:
        by_file.setdefault(day_src[d], []).append(d)
    for f, ds in by_file.items():
        print(f"  {f}: {len(ds)} day(s) {min(ds)} -> {max(ds)}")


if __name__ == "__main__":
    sys.exit(main())
