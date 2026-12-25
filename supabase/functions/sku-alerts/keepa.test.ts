// Keepa answers of our own ASINs → what is stored. Run: node --test supabase/functions/sku-alerts/keepa.test.ts
// No network. The answers are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { keepaBatch } from "./keepa.ts";

const NOW = Date.parse("2027-01-07T18:17:00Z"), minutes = (iso: string) => Date.parse(iso) / 60000 - 21564000;
const current = Array(20).fill(-1); current[1] = 2950; current[3] = 4321; current[4] = 3999; current[11] = 2; current[18] = 2900;
const product = (over = {}) => ({ asin: "B0TEST0001", title: "Made up", parentAsin: "B0TESTPAR1", lastUpdate: minutes("2027-01-07T13:00:00Z"), stats: { current }, coupon: [-10, 0], ...over });
const deal = { dealType: "LIMITED_TIME_DEAL", badge: "Limited time deal", accessType: "ALL" };
// deno-lint-ignore no-explicit-any
const one = (p: any) => keepaBatch(["B0TEST0001"], [p], NOW)[0] as any;

test("E07-REQ-66: badge, BSR and times; price and coupon as before", () => {
  const r = one(product({ deals: [deal] }));
  assert.deepEqual([r.badge_read, r.badge_type, r.badge_text, r.bsr, r.keepa_last_update], [true, "LIMITED_TIME_DEAL", "Limited time deal", 4321, "2027-01-07T13:00:00"]);
  assert.deepEqual([r.buybox_current, r.list_price, r.new_price, r.coupon_pct, r.coupon_amount, r.parent_asin, r.offer_count], [29, 39.99, 29.5, 10, null, "B0TESTPAR1", 2]);
  assert.equal(one(product({ coupon: [500, 0] })).coupon_amount, 5);
});
test("E07-REQ-66: no badge, no BSR", () => {
  for (const deals of [undefined, null, []]) { const r = one(product({ deals })); assert.deepEqual([r.badge_read, r.badge_type, r.badge_text], [true, null, null]); }
  assert.equal(one(product({ stats: { current: current.map((v, i) => i === 3 ? -1 : v) } })).bsr, null);
  const clock = one(product({ deals: [{ dealType: "LIGHTNING_DEAL", badge: "Ends in 02:10:00" }] })); assert.deepEqual([clock.badge_type, clock.badge_text], ["LIGHTNING_DEAL", null]);   // as for competitors: a clock is no name
});
test("E07-REQ-68: an ASIN Keepa does not answer has a row without an update time", () => {
  const rows = keepaBatch(["B0TEST0001", "B0TEST0002"], [null, product()], NOW);
  assert.deepEqual(rows[1], { asin: "B0TEST0002", parent_asin: null, badge_read: true }); assert.equal(rows.length, 2);
});
