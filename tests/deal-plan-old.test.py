"""tools/deal_plan_old.py: what it takes from the sheet and what it leaves out, and that loading a file twice keeps the number of rows.
Every SKU and number here is invented.
Run: python tests/deal-plan-old.test.py                      the file only, no network
     python tests/deal-plan-old.test.py <test project ref>   also loads the sample on the test database, in a transaction that is rolled back
"""
import datetime
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest

import openpyxl

REPO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(REPO, "tools"))
import deal_plan_old  # noqa: E402

PRODUCTION = "zlksfonvnxqxdumwlysf"
REF = ""
HEAD = ["PIC", "Link promo", "SKU", "ASIN", "Product Name", "Main PL", "Lifecycle", "Salable Y4A", "Salable AMZ", "Channel", "Current Price", "Deal Type", "Start Date", "End Date", "Duration (days)",
        "Avg Daily Units (baseline)", "Discount Uplift x", "Deal Type Visibility x", "FC RS (units)", "Funding Input Type", "Funding Input Value", "% Funding", "$ Funding", "Deal Price", "Budget ($)",
        "Est. GMV Deal", "Est. Spent ($)", "Est. Platform Fee ($, ref only)", "Budget Remaining ($)", "Submitted Status", "Notes", "24/11", "27/11", "29/11"]
D = datetime.datetime
FULL = {"PIC": "Zo One", "Link promo": "Promotion Central", "SKU": "ZO01", "ASIN": "B0ZO000001", "Product Name": "Zo example one", "Main PL": "Zo Line", "Lifecycle": "Normal", "Salable Y4A": 0, "Salable AMZ": 1200,
        "Channel": "AVC", "Current Price": 30, "Deal Type": "Best Deal", "Start Date": D(2027, 1, 5), "End Date": D(2027, 1, 15), "Duration (days)": 11, "Avg Daily Units (baseline)": 10, "Discount Uplift x": 1.1,
        "Deal Type Visibility x": 1.25, "FC RS (units)": 151, "Funding Input Type": "$", "Funding Input Value": 1.5, "% Funding": 0.05, "$ Funding": 1.5, "Deal Price": 28.5, "Budget ($)": 700, "Est. GMV Deal": 4303.5,
        "Est. Spent ($)": 226.5, "Est. Platform Fee ($, ref only)": 987654, "Submitted Status": "Live", "Notes": "https://example.com/promo?id=1", "24/11": True, "27/11": False, "29/11": True}
# six rows with a SKU: two equal ones, one without dates, one without a type, one whose SKU is on no dashboard; and two without a SKU
SAMPLE = [FULL, FULL, {**FULL, "SKU": "ZO02", "Link promo": " Zo sale ", "Start Date": None, "End Date": None, "Duration (days)": None}, {**FULL, "SKU": "ZO03\u200b", "Deal Type": None, "Notes": "Đã lên, it's fine"},
          {**FULL, "SKU": "ZOXX", "Product Name": "Zo not on the dashboard", "Deal Type": "VM Deal (Vendor Manager)", "$ Funding": "#VALUE!", "Funding Input Type": "%", "Funding Input Value": 0.125}, {"SKU": "ZO01", "Deal Type": "Coupon", "Start Date": D(2026, 11, 20), "End Date": "2026-11-31"},
          {**FULL, "SKU": None}, {"PIC": "Zo One", "SKU": " "}]


def workbook(path, rows=SAMPLE, head=HEAD, sheet="5_PLAN_DEAL"):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = sheet
    for at, label in ((2, "BASIC INFO"), (10, "[PLAN DEAL]"), (32, "Pick Asin Social Post")):
        ws.cell(1, at, label)
    for c, h in enumerate(head, 1):
        ws.cell(2, c, h)
        for r, row in enumerate(rows, 3):
            ws.cell(r, c, row.get(h))
    ws["B3"].hyperlink, ws["C5"].hyperlink, ws["AE6"].hyperlink = "https://example.com/deal/1", "https://example.com/sku/2", "https://example.com/note/3"
    wb.save(path)
    return path


def script(*args):
    return subprocess.run([sys.executable, os.path.join(REPO, "tools", "deal_plan_old.py"), *args], capture_output=True, text=True, encoding="utf-8")


class File(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.xlsx, self.sql = os.path.join(self.tmp.name, "plan.xlsx"), os.path.join(self.tmp.name, "plan.sql")

    def rows(self, **kw):
        return deal_plan_old.read(workbook(self.xlsx, **kw))

    def test_rows_as_in_the_file(self):   # E03-REQ-46, 47
        rows, no_sku = self.rows()
        self.assertEqual([(r["row_no"], r["sku"]) for r in rows], [(3, "ZO01"), (4, "ZO01"), (5, "ZO02"), (6, "ZO03"), (7, "ZOXX"), (8, "ZO01")])
        self.assertEqual(no_sku, [9, 10])
        one, two = dict(rows[0]["cells"]), rows[1]["cells"]
        self.assertEqual(one.pop("promo_url"), "https://example.com/deal/1")
        self.assertEqual(one, two)
        self.assertEqual(two, {"pic": "Zo One", "promo": "Promotion Central", "asin": "B0ZO000001", "name": "Zo example one", "pl": "Zo Line", "lifecycle": "Normal", "inv_y4a": 0, "inv_amz": 1200, "channel": "AVC",
                               "price_now": 30, "type": "Best Deal", "start_date": "2027-01-05", "end_date": "2027-01-15", "days": 11, "units_per_day": 10, "uplift_discount": 1.1, "uplift_type": 1.25, "units": 151,
                               "funding_kind": "$", "funding_input": 1.5, "funding_pct": 0.05, "funding": 1.5, "price": 28.5, "budget": 700, "gmv": 4303.5, "cost": 226.5, "status": "Live", "note": "https://example.com/promo?id=1"})
        self.assertFalse({"start_date", "end_date", "days"} & set(rows[2]["cells"]))
        self.assertEqual(rows[2]["cells"]["promo"], "Zo sale")
        self.assertNotIn("type", rows[3]["cells"])
        self.assertEqual((rows[2]["cells"]["sku_url"], rows[3]["cells"]["note_url"], rows[3]["cells"]["note"]), ("https://example.com/sku/2", "https://example.com/note/3", "Đã lên, it's fine"))
        self.assertEqual(rows[4]["cells"]["funding"], "#VALUE!")
        self.assertEqual(rows[5]["cells"], {"type": "Coupon", "start_date": "2026-11-20", "end_date": "2026-11-31"})   # no such day: the text of the file

    def test_prints_the_number_and_writes_the_sql(self):   # E03-REQ-50
        p = script(workbook(self.xlsx), "--out", self.sql)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("Đọc được 6 dòng có SKU", p.stdout)
        self.assertIn("Bỏ qua 2 dòng không có SKU: dòng 9, 10", p.stdout)
        with open(self.sql, encoding="utf-8") as f:
            sql = f.read()
        self.assertTrue(sql.startswith("begin;\n") and "commit;" in sql)
        self.assertNotIn("987654", sql)   # the platform fee
        self.assertIn("it''s fine", sql)

    def test_nothing_into_the_repo(self):   # E03-REQ-50
        workbook(self.xlsx)
        out = os.path.join(REPO, "zo-test-old-plan.sql")
        self.addCleanup(lambda: os.path.exists(out) and os.remove(out))
        p = script(self.xlsx, "--out", out)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("ngoài repo", p.stderr)
        self.assertFalse(os.path.exists(out))

    def test_another_layout_is_refused(self):
        for what, kw in {"Thiếu: Deal Price": {"head": [h if h != "Deal Price" else None for h in HEAD]}, "Không nhận ra: AI \\(Extra\\)": {"head": HEAD[:31] + [None] * 3 + ["Extra"], "rows": [{**FULL, "Extra": 1}]},
                         "không có sheet": {"sheet": "Other"}}.items():
            if "Extra" in what:   # past the social columns their group label still counts: a label of its own
                workbook(self.xlsx, **kw)
                wb = openpyxl.load_workbook(self.xlsx)
                wb.active["AI1"] = "Other group"
                wb.save(self.xlsx)
                with self.assertRaisesRegex(SystemExit, what):
                    deal_plan_old.read(self.xlsx)
                continue
            with self.assertRaisesRegex(SystemExit, what):
                self.rows(**kw)

    def test_the_page_shows_every_column(self):   # E03-REQ-46
        with open(os.path.join(REPO, "deal-plan.js"), encoding="utf-8") as f:
            block = re.search(r"const FILE_COLS = (.*?)\nconst fileHtml", f.read(), re.S).group(1)
        line = {"sku", "asin", "name", "pl", "type", "days", "funding_kind"}   # on the line of the deal itself, or next to the funding as typed
        self.assertEqual(set(re.findall(r"\['(\w+)', '", block)) | line, set(deal_plan_old.COLUMNS.values()) | {"row_no"})

    def test_load_twice(self):   # E03-REQ-47, 49
        if not REF:
            self.skipTest("no test project given")
        load = deal_plan_old.load_sql(self.rows()[0])
        with open(self.sql, "w", encoding="utf-8") as f:
            f.write("do $$ begin if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if; end $$;\nbegin;\n"
                    + "insert into deal_plan_old (row_no, sku, cells) values (99999, 'ZO99', '{}');\n" + load + load
                    + "select count(*) n, count(*) filter (where cells = (select cells from deal_plan_old where row_no = 4)) same, max(cells ->> 'note') filter (where row_no = 6) note, jsonb_typeof((select cells -> 'price' from deal_plan_old where row_no = 3)) price from deal_plan_old;\nrollback;\n")
        p = subprocess.run(["supabase", "db", "query", f"--remote={REF}", "-f", self.sql, "--yes"], capture_output=True, text=True, encoding="utf-8", timeout=120)
        self.assertEqual(p.returncode, 0, p.stderr + p.stdout)
        got = json.loads(p.stdout[p.stdout.index("{"):p.stdout.rindex("}") + 1])["rows"]
        self.assertEqual(got, [{"n": 6, "same": 1, "note": "Đã lên, it's fine", "price": "number"}])


if __name__ == "__main__":
    if len(sys.argv) > 1 and not sys.argv[1].startswith("-"):
        REF = sys.argv.pop(1)
        if REF == PRODUCTION:
            sys.exit("Never on production.")
    unittest.main()
