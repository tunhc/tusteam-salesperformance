"""The old deal plan (sheet 5_PLAN_DEAL of the promotion planning file) as a SQL file for the table deal_plan_old.

  python tools/deal_plan_old.py "C:/.../Promotion Planning_Tracker-2026.xlsx" --out "C:/.../deal_plan_old_upsert.sql"

It only reads the file and writes the SQL; it connects to no database. --out must be outside the repo: the SQL holds real figures.
Every row with a SKU is taken as it is, equal rows and blank cells too. Left out: rows without a SKU, the columns under
"Pick Asin Social Post", and the platform fee. The SQL replaces every row of the table, so loading a file twice changes nothing.
Run supabase_deal_plan_old.sql before it. Tests: python tests/deal-plan-old.test.py
"""
import argparse
import datetime
import json
import os
import sys
import unicodedata
import warnings

REPO = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SHEET = "5_PLAN_DEAL"
# header in the file → key in deal_plan_old.cells; deal-plan.js (OLD_COLS) shows these keys
COLUMNS = {
    "PIC": "pic", "Link promo": "promo", "SKU": "sku", "ASIN": "asin", "Product Name": "name", "Main PL": "pl", "Lifecycle": "lifecycle",
    "Salable Y4A": "inv_y4a", "Salable AMZ": "inv_amz", "Channel": "channel", "Current Price": "price_now", "Deal Type": "type",
    "Start Date": "start_date", "End Date": "end_date", "Duration (days)": "days", "Avg Daily Units (baseline)": "units_per_day",
    "Discount Uplift x": "uplift_discount", "Deal Type Visibility x": "uplift_type", "FC RS (units)": "units",
    "Funding Input Type": "funding_kind", "Funding Input Value": "funding_input", "% Funding": "funding_pct", "$ Funding": "funding",
    "Deal Price": "price", "Budget ($)": "budget", "Est. GMV Deal": "gmv", "Est. Spent ($)": "cost", "Budget Remaining ($)": "budget_left",
    "Submitted Status": "status", "Notes": "note",
}
SKIP_HEADER = "Est. Platform Fee ($, ref only)"
SKIP_GROUP = "Pick Asin Social Post"   # in the row above the headers


def clean(v):
    """A cell as JSON: a date as yyyy-mm-dd, a number as it is, a text without the spaces and invisible characters around it. Blank = None."""
    if isinstance(v, datetime.datetime):
        return v.date().isoformat() if v.time() == datetime.time() else v.isoformat(" ")
    if isinstance(v, datetime.date):
        return v.isoformat()
    if v is None or isinstance(v, (bool, int, float)):
        return v
    s = str(v)
    edge = lambda c: c.isspace() or unicodedata.category(c) == "Cf"   # Cf: zero-width characters
    while s and edge(s[0]):
        s = s[1:]
    while s and edge(s[-1]):
        s = s[:-1]
    return s or None


def read(path):
    """(rows with a SKU as [{row_no, sku, cells}], numbers of the rows that hold something but no SKU)"""
    import openpyxl
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")   # openpyxl does not know the drop-downs of the file
        wb = openpyxl.load_workbook(path, data_only=True)
    if SHEET not in wb.sheetnames:
        sys.exit(f"File không có sheet {SHEET}.")
    ws = wb[SHEET]
    head = next((r for r in range(1, 11) if {"SKU", "Deal Type"} <= {clean(c.value) for c in ws[r]}), None)
    if not head:
        sys.exit(f"Không thấy dòng tiêu đề (SKU, Deal Type) ở 10 dòng đầu của sheet {SHEET}.")
    keys, unknown, group = {}, [], None
    for col in range(1, ws.max_column + 1):
        if head > 1:
            group = clean(ws.cell(head - 1, col).value) or group
        h = clean(ws.cell(head, col).value)
        if h == SKIP_HEADER or group == SKIP_GROUP:
            continue
        if h in COLUMNS and COLUMNS[h] not in keys.values():
            keys[col] = COLUMNS[h]
        elif any(clean(ws.cell(r, col).value) is not None for r in range(head + 1, ws.max_row + 1)):
            unknown.append(f"{openpyxl.utils.get_column_letter(col)} ({h or 'không có tiêu đề'})")
    missing = [h for h, k in COLUMNS.items() if k not in keys.values()]
    if missing or unknown:
        sys.exit("Các cột không khớp, chưa ghi gì." + (f" Thiếu: {', '.join(missing)}." if missing else "") + (f" Không nhận ra: {', '.join(unknown)}." if unknown else ""))
    rows, no_sku = [], []
    for r in range(head + 1, ws.max_row + 1):
        cells = {k: clean(ws.cell(r, col).value) for col, k in keys.items()}
        cells = {k: v for k, v in cells.items() if v is not None}
        for col, k in keys.items():
            link = ws.cell(r, col).hyperlink
            if k in cells and link and link.target:
                cells[k + "_url"] = link.target
        sku = cells.pop("sku", None)   # a link on it stays, as sku_url
        if sku is not None:
            rows.append({"row_no": r, "sku": str(sku), "cells": cells})
        elif cells:
            no_sku.append(r)
    return rows, no_sku


def load_sql(rows):
    """Replaces the whole table. For one transaction: main() puts begin and commit around it."""
    data = json.dumps(rows, ensure_ascii=False, allow_nan=False).replace("'", "''")
    return f"""delete from deal_plan_old;
insert into deal_plan_old (row_no, sku, cells) select row_no, sku, cells from jsonb_to_recordset('{data}'::jsonb) r(row_no int, sku text, cells jsonb);
do $$ begin
  if (select count(*) from deal_plan_old) <> {len(rows)} then raise exception 'deal_plan_old: not {len(rows)} rows, nothing was loaded'; end if;
end $$;
"""


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("xlsx")
    ap.add_argument("--out", required=True, help="the .sql file to write, outside the repo")
    a = ap.parse_args()
    out = os.path.realpath(a.out)
    inside = os.path.normcase(out).startswith(os.path.normcase(REPO) + os.sep)
    folder = os.path.dirname(out)
    while not inside and folder != os.path.dirname(folder):   # another checkout of the repo is no place for it either
        inside = os.path.exists(os.path.join(folder, ".git"))
        folder = os.path.dirname(folder)
    if inside:
        sys.exit("--out phải nằm ngoài repo: file SQL chứa số thật.")
    rows, no_sku = read(a.xlsx)
    if not rows:
        sys.exit("Không có dòng nào có SKU, chưa ghi gì.")
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write("begin;\n" + load_sql(rows) + "commit;\nselect count(*) old_rows from deal_plan_old;\n")
    same = len(rows) - len({(r["sku"], r["cells"].get("type"), r["cells"].get("start_date"), r["cells"].get("end_date")) for r in rows})
    print(f"Đọc được {len(rows)} dòng có SKU ở sheet {SHEET}, trong đó {same} dòng trùng SKU, loại và ngày với một dòng khác.")
    if no_sku:
        print(f"Bỏ qua {len(no_sku)} dòng không có SKU: dòng {', '.join(map(str, no_sku))} của sheet.")
    print(f"Đã ghi {out}")


if __name__ == "__main__":
    main()
