"""Cost rows written by ingest_v2.py --cm3-html: a blank cost, and a lane that neither the channel nor the file
names, stay visible as null, so the deal calculator (deal-calc.js) can name them. The CM3 per unit stored on skus is not touched by that.
Run: python tests/ingest-cm3.test.py   (no database; every SKU and number here is invented)
"""
import json
import os
import re
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import ingest_v2  # noqa: E402

FULL = {"ok": 1, "cur": "DI B", "fob": 7, "duty": 0.2, "wt": 10, "cbm": 0.03, "gmv": 30, "rdi": 14, "rds": 18, "sptp": 12}
COLS = ["sku", "lane", "fob", "duty", "weight_lb", "cbm", "asp_canon", "rev_di", "rev_ds", "rev_spt"]


def load(*skus):
    """skus: (sku, channel, changes to FULL) -> ({sku: cost row as SQL literals}, {sku: row of build_cm3})"""
    products = [{"s": sku, **FULL, **over} for sku, _, over in skus]
    rows = [{"sku": sku, "channel": channel} for sku, channel, _ in skus]
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "cm3.html")
        with open(path, "w", encoding="utf-8") as f:
            f.write('<script id="DATA" type="application/json">' + json.dumps({"v": "V0", "canon": "test", "built": "x", "products": products}) + "</script>")
        sql, base = ingest_v2.cm3_stack_sql(path, rows), ingest_v2.build_cm3(path, rows)
    found = (dict(zip(COLS, line.split(","))) for line in re.findall(r"^\((.*)\)[,]?$", sql, re.M))
    return {r["sku"].strip("'"): r for r in found}, {r["sku"]: r for r in base}


class CostStack(unittest.TestCase):
    def test_full_cost(self):
        stack, base = load(("AAA1", "DI", {}))
        self.assertEqual(stack["AAA1"], dict(zip(COLS, ["'AAA1'", "'DI'", "7", "0.2", "10", "0.03", "30", "14", "18", "12"])))
        self.assertEqual(base["AAA1"]["cm3_lane"], "DI")

    def test_blank_is_null_and_zero_stays_zero(self):
        fields = {"fob": "fob", "duty": "duty", "wt": "weight_lb", "cbm": "cbm", "gmv": "asp_canon", "rdi": "rev_di", "rds": "rev_ds", "sptp": "rev_spt"}
        for key, col in fields.items():
            for blank in (None, "", " ", float("nan")):
                self.assertEqual(load(("AAA1", "DI", {key: blank}))[0]["AAA1"][col], "null", (key, blank))
            self.assertEqual(load(("AAA1", "DI", {key: 0}))[0]["AAA1"][col], "0", key)

    def test_lane(self):
        for channel, cur, lane in [("DI", "DI B", "'DI'"), ("DS", "DI B", "'DS'"), ("SPT DOM", "DI B", "'SPT'"), (" di ", "DS", "'DI'"),
                                   (None, "DS", "'DS'"), ("", "SPT", "'SPT'"), (None, "DI B", "'DI'"),
                                   # another channel: the lane of the file, as before, or the Market calculator would open on another one
                                   ("FBA", "DI B", "'DI'"), ("FBA", "DS", "'DS'"), ("FBA", "SPT", "'SPT'"),
                                   # no lane named anywhere: it was DI
                                   ("FBA", "FBA", "null"), ("FBA", None, "null"), (None, "FBA", "null"), ("", "", "null"), (None, None, "null"),
                                   ("DI", "FBA", "'DI'"), ("DS", None, "'DS'")]:
            self.assertEqual(load(("AAA1", channel, {"cur": cur}))[0]["AAA1"]["lane"], lane, (channel, cur))

    def test_cm3_unit_base_is_as_before(self):
        _, base = load(("AAA1", "DI", {}), ("AAA2", "DS", {}), ("AAA3", "SPT DI", {}), ("AAA4", "FBA", {}), ("AAA5", "DI", {"fob": None}), ("AAA6", "DI", {"gmv": None}), ("AAA7", None, {"cur": None}))
        self.assertEqual({k: (v["cm3_unit_base"], v["cm3_lane"]) for k, v in base.items()}, EXPECTED)

    def test_only_a_complete_row_may_replace_a_cost_typed_on_the_page(self):
        def rule(channel, over):
            """(is it in the insert that spares typed costs, does its line of 06 spare them)"""
            products = [{"s": "AAA1", **FULL, **over}]
            with tempfile.TemporaryDirectory() as d:
                path = os.path.join(d, "cm3.html")
                with open(path, "w", encoding="utf-8") as f:
                    f.write('<script id="DATA" type="application/json">' + json.dumps({"v": "V0", "canon": "test", "built": "x", "products": products}) + "</script>")
                rows = [{"sku": "AAA1", "channel": channel}]
                stack, base = ingest_v2.cm3_stack_sql(path, rows), ingest_v2.cm3_base_sql(ingest_v2.build_cm3(path, rows))
            return stack.endswith("where cm3_cost_stack.source is distinct from 'page';"), base.endswith("c.source = 'page');") if base else None
        whole, less = (False, False), (True, True)
        for channel in ("DI", None, "", " n/a ", "N/A", "SPT DOM", " ds"):
            self.assertEqual(rule(channel, {}), whole, channel)
        for channel in ("FBA", "FBA DI", "N/A x"):
            self.assertEqual(rule(channel, {}), less, channel)
        self.assertEqual(rule(None, {"cur": None}), less)
        self.assertEqual(rule("DI", {"duty": 0}), whole)
        self.assertEqual(rule("DI", {"rds": None, "sptp": 0}), whole)   # only the sell-in of the lane
        for over in ({"fob": None}, {"fob": 0}, {"duty": None}, {"duty": -0.1}, {"wt": ""}, {"cbm": 0}, {"cbm": 0.00004}, {"fob": 0.00001}):   # the last two are stored as 0
            self.assertEqual(rule("DI", over), less, over)
        for over in ({"gmv": None}, {"rdi": None}):   # no CM3 at all: nothing for 06 to write
            self.assertEqual(rule("DI", over), (True, None), over)


# what the loader gave for these rows before the cost rows started to carry nulls
EXPECTED = {"AAA1": (5.1332, "DI"), "AAA2": (0.9428, "DS"), "AAA3": (3.6137, "SPT"), "AAA4": (5.1332, "DI"), "AAA5": (13.5959, "DI"), "AAA7": (5.1332, "DI")}

if __name__ == "__main__":
    unittest.main()
