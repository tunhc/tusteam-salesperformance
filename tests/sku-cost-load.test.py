"""The cost load (ingest_v2.py --cm3-html, files 06 and 08) next to costs typed on the page Chỉnh SKU (supabase_sku_cost.sql),
and the CM3 of the database next to that of the loader. TEST DATABASE ONLY: every script starts with a check for
public.test_database and ends in rollback. Every SKU and number here is invented.
Run: python tests/sku-cost-load.test.py <test project ref>
"""
import json
import os
import random
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import ingest_v2  # noqa: E402

PRODUCTION = "zlksfonvnxqxdumwlysf"
REF = ""
GUARD = """do $$ begin
  if to_regclass('public.test_database') is null then raise exception 'Not the test database (no table public.test_database): nothing was run'; end if;
end $$;
begin;
"""
FULL = {"ok": 1, "cur": "DI B", "fob": 8, "duty": 0.1, "wt": 9, "cbm": 0.02, "gmv": 33, "rdi": 15, "rds": 19, "sptp": 13}
TYPED = {"lane": "DI", "fob": "7", "duty_pct": "20", "weight_lb": "10", "cbm": "0.03", "sell_in": "14", "rrp": "30"}
SETUP = """insert into team_members (username, display_name, role) values ('zl.lead', 'Zl Lead', 'leader');
insert into skus (sku, product_name, main_pl, pic, lifecycle, channel, rrp) select v, v, 'Zl', 'Zl Pic', 'Normal', case v when 'ZL03' then 'FBA' end, 25 from unnest(array['ZL01', 'ZL02', 'ZL03', 'ZL04', 'ZL05']) v;
select set_config('request.jwt.claims', '{"role": "authenticated", "email": "zl.lead@yes4all.com"}', true);
create temp table seen (step text, r jsonb);
"""


def run(sql):
    """Runs the script on the test project, in one transaction that is rolled back. Returns the rows of its last select."""
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "t.sql")
        with open(path, "w", encoding="utf-8") as f:
            f.write(GUARD + sql + "\nrollback;\n")
        p = subprocess.run(["supabase", "db", "query", f"--remote={REF}", "-f", path, "--yes"], capture_output=True, text=True, encoding="utf-8", timeout=180)
    if p.returncode:
        raise AssertionError(p.stderr + p.stdout)
    return json.loads(p.stdout[p.stdout.index("{"):p.stdout.rindex("}") + 1])["rows"]


def typed(sku, **over):
    """The call of the page, as a leader."""
    return f"select save_sku_cost({ingest_v2.lit(sku)}, {ingest_v2.lit(json.dumps({**TYPED, **over}))});\n"


def load(products, cm3_first, between=""):
    """The two files --cm3-html writes for these products (sku → changes to FULL), in this order, and what happens between them."""
    rows = [{"sku": sku, "channel": "FBA" if sku == "ZL03" else None} for sku in ("ZL01", "ZL02", "ZL03", "ZL04", "ZL05")]
    data = {"v": "V0", "canon": "test", "built": "x", "products": [{"s": sku, **FULL, **over} for sku, over in products.items()]}
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "cm3.html")
        with open(path, "w", encoding="utf-8") as f:
            f.write('<script id="DATA" type="application/json">' + json.dumps(data) + "</script>")
        files = [ingest_v2.cm3_base_sql(ingest_v2.build_cm3(path, rows)), ingest_v2.cm3_stack_sql(path, rows)]
    return f"\n{between}\n".join(files if cm3_first else files[::-1]) + "\n"


def look(step):
    return f"""insert into seen select {ingest_v2.lit(step)}, jsonb_object_agg(s.sku, jsonb_build_array(c.fob, c.asp_canon, c.source, s.cm3_unit_base, s.cm3_source))
  from skus s left join cm3_cost_stack c on c.sku = s.sku where s.sku like 'ZL%';\n"""


SRC = "V0 · test · built x"
PAGE = [7, 30, "page", 5.1332, "page"]
FILE = [8, 33, SRC, ingest_v2.cm3_unit_base(FULL, "DI"), SRC]


class Load(unittest.TestCase):
    def test_a_complete_file_row_wins_and_anything_less_leaves_a_typed_cost(self):
        for cm3_first in (True, False):
            with self.subTest(cm3_first=cm3_first):
                got = {r["step"]: r["r"] for r in run(
                    SETUP + typed("ZL01") + typed("ZL02") + typed("ZL03") + look("typed")
                    # ZL02 is not in the first file; ZL03 is an FBA SKU: its cost is never complete in a file; ZL04 was never typed
                    + load({"ZL01": {}, "ZL03": {}, "ZL04": {}}, cm3_first) + look("first")
                    # now it is, without the sell-in of its lane; ZL04 changes, ZL05 is new and lacks FOB
                    + load({"ZL02": {"rdi": None}, "ZL04": {"fob": 9}, "ZL05": {"fob": None}}, cm3_first) + look("second")
                    + load({"ZL02": {"duty": None}, "ZL03": {"fob": 0.00001}}, cm3_first) + look("third")
                    + "select * from seen;")}
                self.assertEqual([got["typed"][s] for s in ("ZL01", "ZL02", "ZL03")], [PAGE] * 3)
                self.assertEqual([got["first"][s] for s in ("ZL01", "ZL02", "ZL03", "ZL04")], [FILE, PAGE, PAGE, FILE])
                self.assertEqual([got["second"][s] for s in ("ZL01", "ZL02", "ZL03")], [FILE, PAGE, PAGE])
                self.assertEqual(got["second"]["ZL04"], [9, 33, SRC, ingest_v2.cm3_unit_base({**FULL, "fob": 9}, "DI"), SRC])
                # nothing typed: an incomplete row is written as it always was
                self.assertEqual(got["second"]["ZL05"], [None, 33, SRC, ingest_v2.cm3_unit_base({**FULL, "fob": None}, "DI"), SRC])
                self.assertEqual(got["third"], got["second"])

    def test_a_save_on_the_page_between_08_and_06_leaves_cost_and_cm3_together(self):
        def save(sku, want):
            """Opened after 08, so with the version of now: 'ok' or the error code it must give."""
            return f"""do $$ declare got text := 'ok'; begin
  begin perform save_sku_cost('{sku}', '{json.dumps(TYPED)}', (select sku_cost_version(c) from cm3_cost_stack c where sku = '{sku}'));
  exception when others then got := sqlstate; end;
  if got <> '{want}' then raise exception 'save of {sku}: % instead of {want}', got; end if;
end $$;"""
        # ZL01 was typed before and is complete in the file; ZL02 lacks FOB there, so 06 has a CM3 for it too
        got = run(SETUP + typed("ZL01", fob="5") + load({"ZL01": {}, "ZL02": {"fob": None}}, False, save("ZL01", "22023") + save("ZL02", "ok")) + look("end") + "select r from seen;")[0]["r"]
        self.assertEqual((got["ZL01"], got["ZL02"]), (FILE, PAGE))

    def test_the_same_cost_gives_the_same_cm3_through_the_page_and_the_script(self):
        want = {}
        script = SETUP
        for sku, lane, rev, key in (("ZL01", "DI", "14.25", "rdi"), ("ZL02", "DS", "18.4", "rds"), ("ZL04", "SPT", "12.35", "sptp")):
            script += typed(sku, lane=lane, sell_in=rev, duty_pct="1.1", weight_lb="31.5", cbm_note="ignored", cm3_unit_base="99")
            want[sku] = ingest_v2.cm3_unit_base({"ok": 1, "fob": 7, "duty": 0.011, "wt": 31.5, "cbm": 0.03, "gmv": 30, key: float(rev)}, lane)
        got = run(script + "select sku, cm3_unit_base from skus where sku like 'ZL%' and cm3_unit_base is not null;")
        self.assertEqual({r["sku"]: float(r["cm3_unit_base"]) for r in got}, want)

    def test_the_formula_of_the_database_is_that_of_the_loader(self):
        rnd = random.Random(20261225)
        rows, up = [], 0
        for i in range(3000):
            lane = ("DI", "DS", "SPT")[i % 3]
            rrp = round(rnd.uniform(5, 400), 2)
            p = {"ok": 1, "gmv": rrp, "fob": round(rrp * rnd.uniform(0.05, 0.6), 4), "duty": rnd.choice([0, round(rnd.uniform(0, 0.9), 4)]),
                 "wt": round(rnd.uniform(0.1, 120), 3), "cbm": round(rnd.uniform(0.0005, 0.6), 5)}
            rev = round(rrp * rnd.uniform(0.3, 0.95), 2)
            p[{"DI": "rdi", "DS": "rds", "SPT": "sptp"}[lane]] = rev
            want = ingest_v2.cm3_unit_base(p, lane)
            nets = lane != "SPT" and (rrp - rev + rev * (0.015 if lane == "DI" else 0.1425)) / rrp < (0.505 if lane == "DI" else 0.4)
            up += nets
            rows.append({"lane": lane, "fob": p["fob"], "duty": p["duty"], "weight_lb": p["wt"], "cbm": p["cbm"], "asp_canon": rrp,
                         {"DI": "rev_di", "DS": "rev_ds", "SPT": "rev_spt"}[lane]: rev, "want": want})
        self.assertTrue(300 < up < 1700, up)   # with and without the true-up
        got = run(f"""with t as (select sku_cost_cm3(jsonb_populate_record(null::cm3_cost_stack, r - 'want')) got, r from jsonb_array_elements({ingest_v2.lit(json.dumps(rows))}::jsonb) r)
          select count(*) n, count(*) filter (where got is distinct from (r ->> 'want')::numeric) bad, (array_agg(jsonb_build_array(r, got)) filter (where got is distinct from (r ->> 'want')::numeric))[1:3] examples from t;""")[0]
        self.assertEqual((int(got["n"]), int(got["bad"])), (3000, 0), got["examples"])


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1].startswith("-"):
        sys.exit("Usage: python tests/sku-cost-load.test.py <test project ref>")
    REF = sys.argv.pop(1)
    if REF == PRODUCTION:
        sys.exit("That is the production project: nothing was run")
    unittest.main()
