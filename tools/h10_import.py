#!/usr/bin/env python3
"""Helium 10 Market Tracker exports -> weekly sales per ASIN, saved on this machine (nothing goes to Supabase).

    python tools/h10_import.py EXPORT.zip [EXPORT2.zip ...]     add these exports, then rebuild the tables
    python tools/h10_import.py --replace NEW.zip NEW2.zip       the new exports replace every saved one (the old ones
                                                                move to <out>/helium10/exports/replaced/<time>/)
    python tools/h10_import.py --build-only                     rebuild the tables from the exports already saved

An export is a zip (or the csv inside it) of the Market Tracker table: a line "Current period: ", "<from> - <to>",
then Product, Product Name, Brand, Total and one column per week (weeks start on Sunday; the first and the last
column are clipped to the period). One export holds revenue ($, two decimals), another one units for the same ASINs
and weeks: the kind of each file is read from its numbers. Several pairs (other ASINs, other periods) add up; for the
same ASIN and week the most recent export wins.

Options
  --out DIR    data folder (default: KEEPA_OUT, else <home>/Documents/keepa-data); the exports are copied to
               <out>/helium10/exports/ and the merged table is written to <out>/helium10/h10_weekly.csv
  --list FILE  ASIN list with product_line, role, brand, asin, sku, source (default: <out>/asins.csv), the same list
               as the Keepa puller: it says which product line(s) an ASIN belongs to
  --dash DIR   also write the dashboard tables there (default: <repo>/local-data, gitignored; "none" = skip)

Dashboard tables, shaped like the Supabase tables they will become (same names and columns):
  h10_asin_weekly.json   one row per ASIN x week: asin, week_start, days (7, fewer for a clipped week), units,
                         revenue, brand, title, dup_of, source, imported_at
  market_asins.json      the ASIN list: product_line, role, brand, asin, sku, source
  h10_meta.json          period of the exports (period_from / period_to = the last day of data), weeks, ASINs,
                         files, imported_at: the dashboard says how recent the Helium 10 numbers are
dup_of: Helium 10 gives every child of some variation families the family's estimate (same units in the same week).
Summing them counts the family several times, so in a week where children of one parent (parent ASIN from the Keepa
products table) show the same units, the child with the most revenue keeps them and the others point to it.
They are business data: the folders are gitignored and must never be committed.
"""
import csv
import io
import json
import os
import re
import shutil
import sys
import zipfile
from datetime import date, datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
args = sys.argv[1:]


def opt(name, default):
    if "--" + name in args:
        i = args.index("--" + name)
        if i + 1 < len(args):
            v = args[i + 1]
            del args[i:i + 2]
            return v
    return default


OUT = os.path.abspath(opt("out", os.environ.get("KEEPA_OUT") or os.path.join(os.path.expanduser("~"), "Documents", "keepa-data")))
LIST = os.path.abspath(opt("list", os.path.join(OUT, "asins.csv")))
_dash = opt("dash", os.path.join(ROOT, "local-data"))
DASH = None if _dash == "none" else os.path.abspath(_dash)
BUILD_ONLY = "--build-only" in args
REPLACE = "--replace" in args
FILES = [a for a in args if not a.startswith("--")]
H10 = os.path.join(OUT, "helium10")
EXPORTS = os.path.join(H10, "exports")
sys.stdout.reconfigure(encoding="utf-8")


def num(s):
    s = str(s or "").replace(",", "").replace("$", "").strip()
    try:
        return float(s)
    except ValueError:
        return None


def mdy(s):
    return datetime.strptime(s.strip(), "%m/%d/%Y").date()


def read_export(name, text):
    """-> (kind, {asin: {brand, title, weeks: {week_start: (value, days)}}}, period_to)"""
    rows = list(csv.reader(io.StringIO(text)))
    if len(rows) < 3 or not rows[0] or "period" not in rows[0][0].lower():
        raise SystemExit(f"{name}: not a Helium 10 Market Tracker export (no 'Current period' line)")
    to = datetime.strptime(rows[0][1].split(" - ")[1].strip(), "%B %d, %Y").date()
    head = [h.strip() for h in rows[1]]
    if head[:4] != ["Product", "Product Name", "Brand", "Total"]:
        raise SystemExit(f"{name}: unexpected columns {head[:4]}")
    weeks = [mdy(h) for h in head[4:]]
    days = [((weeks[i + 1] if i + 1 < len(weeks) else to + timedelta(days=1)) - w).days for i, w in enumerate(weeks)]
    out, decimals = {}, 0
    for r in rows[2:]:
        asin = (r[0] if r else "").strip()
        if not re.fullmatch(r"B0[A-Z0-9]{8}", asin):
            continue
        cells = r[4:4 + len(weeks)]
        decimals += sum(1 for c in cells if re.search(r"\.\d\d$", c.strip()))
        out[asin] = {"brand": r[2].strip(), "title": r[1].strip()[:200],
                     "weeks": {w.isoformat(): (num(c) or 0.0, d) for w, c, d in zip(weeks, cells, days)}}
    return ("revenue" if decimals else "units"), out, to


def load_files(paths):
    """every csv of the given zips / csvs -> list of (name, text)"""
    out = []
    for p in paths:
        if p.lower().endswith(".zip"):
            with zipfile.ZipFile(p) as z:
                for n in z.namelist():
                    if n.lower().endswith(".csv") and not n.startswith(("/", "\\")) and ".." not in n:
                        out.append((os.path.basename(p) + "!" + n, z.read(n).decode("utf-8-sig")))
        else:
            out.append((os.path.basename(p), open(p, encoding="utf-8-sig").read()))
    return out


def main():
    os.makedirs(EXPORTS, exist_ok=True)
    for p in FILES:
        if not os.path.exists(p):
            raise SystemExit(f"not found: {p}")
    if REPLACE and FILES:
        old = [f for f in os.listdir(EXPORTS) if f.lower().endswith((".zip", ".csv"))]
        if old:
            dst = os.path.join(EXPORTS, "replaced", datetime.now().strftime("%Y%m%d-%H%M%S"))
            os.makedirs(dst, exist_ok=True)
            for f in old:
                shutil.move(os.path.join(EXPORTS, f), os.path.join(dst, f))
            print(f"  {len(old)} saved export(s) moved to {dst}")
    for p in FILES:
        if not os.path.exists(p):
            raise SystemExit(f"not found: {p}")
        shutil.copy2(p, os.path.join(EXPORTS, os.path.basename(p)))
    if not FILES and not BUILD_ONLY:
        raise SystemExit("give the export files, or --build-only")
    # every saved export, oldest first, so the most recent one wins
    saved = sorted((os.path.join(EXPORTS, f) for f in os.listdir(EXPORTS) if f.lower().endswith((".zip", ".csv"))), key=os.path.getmtime)
    cells, info, periods = {}, {}, []
    for name, text in load_files(saved):
        kind, rows, to = read_export(name, text)
        frm = datetime.strptime(text.split("\n", 1)[0].split(",", 1)[1].strip().strip('"').split(" - ")[0].strip(), "%B %d, %Y").date()
        periods.append((frm, to, name))
        print(f"  {name}: {kind}, {len(rows)} ASIN, {frm} .. {to}")
        for asin, o in rows.items():
            info[asin] = {"brand": o["brand"], "title": o["title"], "source": name.split("!")[0]}
            for w, (v, d) in o["weeks"].items():
                c = cells.setdefault((asin, w), {"days": d})
                c[kind] = v
                c["days"] = d
    weekly = []
    for (asin, w), c in sorted(cells.items()):
        if "units" not in c or "revenue" not in c:
            continue   # only one of the two files has this ASIN x week
        weekly.append({"asin": asin, "week_start": w, "days": c["days"], "units": round(c["units"], 2), "revenue": round(c["revenue"], 2),
                       "brand": info[asin]["brand"], "title": info[asin]["title"], "dup_of": None, "source": info[asin]["source"]})
    lonely = sum(1 for c in cells.values() if "units" not in c or "revenue" not in c)
    if lonely:
        print(f"  {lonely} ASIN x week in only one of revenue / units: left out")

    # children of one parent with the same units in the same week: one family estimate, counted once
    parent = {}
    prod_path = os.path.join(DASH or os.path.join(ROOT, "local-data"), "keepa_products.json")
    if os.path.exists(prod_path):
        prods = json.load(open(prod_path, encoding="utf-8"))
        for p in (prods if isinstance(prods, list) else prods.get("rows", [])):
            if p.get("parent_asin"):
                parent[p["asin"]] = p["parent_asin"]
    else:
        print("  keepa_products.json not found: no parent ASINs, variation families are not de-duplicated")
    fam = {}
    for r in weekly:
        if r["units"] > 0 and r["asin"] in parent:
            fam.setdefault((parent[r["asin"]], r["week_start"], r["units"]), []).append(r)
    dup_units = 0
    for rs in fam.values():
        if len(rs) < 2:
            continue
        keep = max(rs, key=lambda r: (r["revenue"], r["asin"]))
        for r in rs:
            if r is not keep:
                r["dup_of"] = keep["asin"]
                dup_units += r["units"]
    tot_units = sum(r["units"] for r in weekly)
    print(f"  {len(weekly)} ASIN x week, {len({r['asin'] for r in weekly})} ASIN, weeks {weekly[0]['week_start'] if weekly else '-'} .. "
          f"{max((r['week_start'] for r in weekly), default='-')}; family estimate repeated on siblings: {dup_units:,.0f} units "
          f"({100 * dup_units / tot_units if tot_units else 0:.1f}%), counted once")

    with open(os.path.join(H10, "h10_weekly.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(weekly[0].keys()) if weekly else ["asin"])
        w.writeheader()
        w.writerows(weekly)

    lst = list(csv.DictReader(open(LIST, encoding="utf-8-sig"))) if os.path.exists(LIST) else []
    listed = {r["asin"] for r in lst}
    have = {r["asin"] for r in weekly}
    lines = {r["product_line"] for r in lst if r["asin"] in have}
    miss = sorted({r["asin"] for r in lst if r["product_line"] in lines} - have)
    print(f"  ASIN list {len(listed)}: {len(listed & have)} with Helium 10 weeks, in {len(lines)} product lines; "
          f"ASINs of those lines missing from the exports: {len(miss)}{' (' + ', '.join(miss) + ')' if miss and len(miss) <= 20 else ''}")
    extra = sorted(have - listed)
    if extra:
        print(f"  in the exports but not in the ASIN list (no product line, not shown): {', '.join(extra[:20])}{' ...' if len(extra) > 20 else ''}")

    if DASH:
        os.makedirs(DASH, exist_ok=True)
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        for r in weekly:
            r["imported_at"] = now
        json.dump(weekly, open(os.path.join(DASH, "h10_asin_weekly.json"), "w", encoding="utf-8"), ensure_ascii=False)
        ma = [{k: (r.get(k) or None) for k in ("product_line", "role", "brand", "asin", "sku", "source")} for r in lst]
        json.dump(ma, open(os.path.join(DASH, "market_asins.json"), "w", encoding="utf-8"), ensure_ascii=False)
        meta = {"period_from": min(p[0] for p in periods).isoformat() if periods else None,
                "period_to": max(p[1] for p in periods).isoformat() if periods else None,
                "weeks": len({r["week_start"] for r in weekly}), "asins": len(have),
                "files": sorted({p[2].split("!")[0] for p in periods}), "imported_at": now}
        json.dump(meta, open(os.path.join(DASH, "h10_meta.json"), "w", encoding="utf-8"), ensure_ascii=False)
        print(f"  dashboard tables -> {DASH}: h10_asin_weekly ({len(weekly)}), market_asins ({len(ma)}), h10_meta "
              f"(data {meta['period_from']} .. {meta['period_to']})")


if __name__ == "__main__":
    main()
