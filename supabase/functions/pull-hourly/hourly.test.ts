import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregate, dropOpenDays, fillGlanceViews, GV_HOURLY_TAG, gvOpenDays, layoutOf, makeAggregator, normKey, wantedColumns } from "./hourly.ts";

// Synthetic values using the full hourlyUSA header, never production sales data.
const usa = {
  dept: "SSO", report_date: "2026-12-08", report_hour: "2026-12-08 18:00:00",
  country: "USA", team: "Team Example", product_line: "Cable Attachments",
  sku: "TEST", asin: "B012345678", ordered_units: 4, ordered_nmv: 90,
  ordered_gmv: 100, glance_views: 20, total_promo_spend: 10,
  vm_spend: 3, vc_spend: 5, coupon_spend: 2, ads_spend: 6,
  ads_unit_sold: 0.2, ads_click: 1.5, ads_impression: 20.5,
  ads_order: 0.2, ads_nmv: 8.67,
};

test("hourlyUSA produces hourly, daily and ASIN metrics without losing aggregate ads", () => {
  const r = aggregate([usa, { ...usa, report_hour: "2026-12-08 19:00:00" }], ["TEST"], "test");
  assert.equal(r.layout.timeKey, "report_hour");
  assert.equal(r.hours.length, 2);
  assert.deepEqual(r.hours.map(h => h.hour), [18, 19]);
  assert.equal(r.out[0].gmv, 200);
  assert.equal(r.out[0].ads, 12);
  assert.equal(r.out[0].promo, 20);
  assert.equal(r.out[0].ads_gmv, 17.34);
  assert.equal(r.out[0].ads_units, 0.4);
  assert.equal(r.out[0].total_clicks, 3);
  assert.equal(r.out[0].total_impressions, 41);
  assert.equal(r.out[0].category, "Cable Attachments");
  assert.equal(r.asinDays[0].ads, 12);
  assert.equal(r.asinDays[0].promo, 20);
  assert.equal(r.hours[0].promo, 10); // coupon is part of the total, not added twice
});

test("streaming column selection keeps every hourlyUSA field used by aggregation", () => {
  const keys = Object.keys(usa).map(normKey);
  const l = layoutOf(keys);
  assert.ok(!("missing" in l));
  const a = makeAggregator(["TEST"], "stream", l);
  a.add(Object.fromEntries(wantedColumns(l).map(([i, k]) => [k, Object.values(usa)[i]])));
  const r = a.finish();
  assert.equal(r.hours[0].ts, "2026-12-08 18:00:00");
  assert.equal(r.hours[0].ads, 6);
  assert.equal(r.hours[0].ads_gmv, 8.67);
  assert.equal(r.hours[0].clicks, 1.5);
  assert.equal(r.hours[0].impressions, 20.5);
  assert.equal(r.out[0].ads_units, 0.2);
});

test("legacy daily-total hourly export remains supported", () => {
  const r = aggregate([{ sku: "TEST", date: "2026-12-06", ordered_units: 1,
    ordered_gmv: "1,234.50", total_ads: 7, total_promo: 3,
    sb_ordered_nmv: 2, sd_ordered_nmv: 3, sp_ordered_nmv: 4 }], ["TEST"], "old");
  assert.equal(r.hours.length, 0);
  assert.equal(r.out[0].gmv, 1234.5);
  assert.equal(r.out[0].ads, 7);
  assert.equal(r.out[0].promo, 3);
  assert.equal(r.out[0].ads_gmv, 9);
});

test("legacy hour export still sums channel components and falls back to NMV", () => {
  const r = aggregate([{ sku: "TEST", date_time_local: "2026-12-06 07:00:00",
    country: "US", ordered_units: 1, ordered_nmv: 30,
    sb_spend: 1, sd_spend: 2, sp_spend: 3, coupon_spend: 4, best_deal_spend: 5,
    sb_clicks: 2, sp_clicks: 3 }], ["TEST"], "old-hour");
  assert.equal(r.hours[0].hour, 7);
  assert.equal(r.hours[0].gmv, 30);
  assert.equal(r.hours[0].ads, 6);
  assert.equal(r.hours[0].promo, 9);
  assert.equal(r.hours[0].clicks, 5);
});

test("explicit zero totals take precedence over component metrics", () => {
  const r = aggregate([{ ...usa, total_ads: 0, total_promo: 0,
    ads_nmv: 0, sb_ordered_nmv: 99, ads_click: 0, sb_clicks: 99 }], ["TEST"], "mixed");
  assert.equal(r.out[0].ads, 0);
  assert.equal(r.out[0].promo, 0);
  assert.equal(r.out[0].ads_gmv, 0);
  assert.equal(r.out[0].total_clicks, 0);
});

test("daily format and USA/managed-SKU filtering remain intact", () => {
  const r = aggregate([{ sku: "TEST", Day: "2026-12-08", product_line: "Example",
    ordered_units: 1, ordered_gmv: 20, total_ads: 2, total_promo: 1 }], ["TEST"], "daily");
  assert.equal(r.layout.kind, "daily");
  assert.equal(r.out[0].category, "Example");
  const filtered = aggregate([usa, { ...usa, country: "CAN" }, { ...usa, sku: "UNKNOWN" }], ["TEST"], "filter");
  assert.equal(filtered.out[0].gmv, 100);
  assert.equal(filtered.why.notUsa, 1);
  assert.equal(filtered.why.unmanagedSku, 1);
});

// All 38 headers verified in sheet USA of the new Daily SSO US workbook.
// Values are synthetic; shipped/returns/DSP attribution are intentionally distinct
// so that accidental substitution or double-counting is visible.
const dailyUSA = {
  dept: "SSO", report_date: "2026-12-08", country: "USA", platform: "AVC",
  product_line: "Cable Attachments", asin: "B012345678", sku: "TEST",
  ordered_units: 4, ordered_nmv: 90, ordered_gmv: 100,
  shipped_units: 8, shipped_nmv: 180, shipped_gmv: 200, glance_views: 20,
  customer_returns: 1, total_promo_spend: 10, vm_spend: 1, vc_spend: 2,
  coupon_spend: 2, total_ads_spend: 12, ads_unit_sold: 0.5, ads_click: 1.5,
  ads_impression: 20.5, ads_order: 0.5, ads_nmv: 8.67,
  ads_spend_sproduct: 3, ads_spend_sdisplay: 2, ads_spend_sbrand: 5,
  dsp_spend: 2, dsp_unit_sold: 2, dsp_click: 4, dsp_impression: 40,
  dsp_order: 2, dsp_nmv: 50, price_discount_spend: 1, best_deal_spend: 2,
  lightning_deal_spend: 1, point_promo_spend: 1,
};

test("new daily USA schema is daily and retains total, channel and DSP metrics", () => {
  assert.equal(Object.keys(dailyUSA).length, 38);
  const r = aggregate([dailyUSA], ["TEST"], "Daily SSO US Data Extraction -- USA.xlsx");
  assert.equal(r.layout.kind, "daily");
  assert.equal(r.layout.dateKey, "report_date");
  assert.equal(r.hours.length, 0);
  assert.equal(r.out[0].units, 4);
  assert.equal(r.out[0].gmv, 100); // shipped_gmv must not replace ordered_gmv
  assert.equal(r.out[0].ordered_nmv, 90);
  assert.equal(r.out[0].ads, 12); // total, not total + components or total + DSP
  assert.equal(r.out[0].sp_spend, 3);
  assert.equal(r.out[0].sd_spend, 2);
  assert.equal(r.out[0].sb_spend, 5);
  assert.equal(r.out[0].dsp_spend, 2);
  assert.equal(r.out[0].promo, 10);
  // vc_spend = price_discount + best_deal + lightning_deal + point_promo (checked on the real workbook):
  // deals = best 2 + lightning 1 + point 1; discount = price_discount 1 + vm 1 (as load_daily's VM_promo_spend)
  assert.equal(r.out[0].promo_deal, 4);
  assert.equal(r.out[0].promo_discount, 2);
  assert.equal(r.out[0].promo_coupon, 2);
  assert.equal(r.out[0].ads_gmv, 8.67);
  assert.equal(r.out[0].ads_units, 0.5);
  assert.equal(r.out[0].total_clicks, 1.5);
  assert.equal(r.out[0].total_impressions, 20.5);
  assert.equal(r.out[0].glance_views, 20);
  assert.equal(r.out[0].category, "Cable Attachments");
  assert.equal(r.asinDays[0].ads, 12);
  assert.equal(r.asinDays[0].promo, 10);
  assert.equal(r.out[0].ordered_revenue, 0); // no confirmed equivalent in the new export
  assert.equal(r.out[0].customer_returns, 1); // units returned, not shipped_units / ordered_units
});

test("hourly rows carry no returns and the column is parsed for the daily layout", () => {
  const h = aggregate([usa], ["TEST"], "test");
  assert.equal(h.out[0].customer_returns, 0);
  const l = layoutOf(Object.keys(dailyUSA));
  assert.ok(!("missing" in l));
  assert.ok(wantedColumns(l).some(([, k]) => k === "customer_returns"));
});

test("streaming daily selection preserves all mapped fields and sums platforms once", () => {
  const l = layoutOf(Object.keys(dailyUSA));
  assert.ok(!("missing" in l));
  const a = makeAggregator(["TEST"], "daily", l);
  for (const platform of ["AVC", "ASC"]) {
    const row = { ...dailyUSA, platform };
    a.add(Object.fromEntries(wantedColumns(l).map(([i, k]) => [k, Object.values(row)[i]])));
  }
  const r = a.finish();
  assert.equal(r.out.length, 1);
  assert.equal(r.out[0].gmv, 200);
  assert.equal(r.out[0].ads, 24);
  assert.equal(r.out[0].promo, 20);
  assert.equal(r.out[0].dsp_spend, 4);
  assert.equal(r.out[0].sp_spend, 6);
  assert.equal(r.out[0].sd_spend, 4);
  assert.equal(r.out[0].sb_spend, 10);
  assert.equal(r.out[0].total_clicks, 3);
  assert.equal(r.hours.length, 0);
});

test("daily total and legacy channel zeros retain precedence over aliases", () => {
  const r = aggregate([{ ...dailyUSA, total_ads: 0, total_promo: 0,
    sp_spend: 0, sd_spend: 0, sb_spend: 0 }], ["TEST"], "daily");
  assert.equal(r.out[0].ads, 0);
  assert.equal(r.out[0].promo, 0);
  assert.equal(r.out[0].sp_spend, 0);
  assert.equal(r.out[0].sd_spend, 0);
  assert.equal(r.out[0].sb_spend, 0);
});

test("daily-looking headers with report_hour remain hourly", () => {
  const r = aggregate([{ ...dailyUSA, report_hour: "2026-12-08 18:00:00" }], ["TEST"], "hourly");
  assert.equal(r.layout.kind, "hourly");
  assert.equal(r.hours[0].hour, 18);
  assert.equal(r.hours[0].ads, 12);
});

test("hourlyUSA promo parts add up to total_promo_spend", () => {
  // the hourly file has no vc split: vc (deals / discounts) + vm go to promo_deal, coupon to promo_coupon
  const r = aggregate([usa], ["TEST"], "Hourly_SSO_US_Data_Extraction -- hourlyUSA.xlsx");
  assert.equal(r.out[0].promo, 10);
  assert.equal(r.out[0].promo_deal, 8);
  assert.equal(r.out[0].promo_coupon, 2);
  assert.equal(r.out[0].promo_discount, 0);
});

test("daily days with ads only (sales not closed yet) are dropped", () => {
  const open = { ...dailyUSA, report_date: "2026-12-09", ordered_units: 0, ordered_nmv: 0, ordered_gmv: 0, glance_views: 0 };
  const r = aggregate([dailyUSA, open], ["TEST"], "daily");
  assert.equal(r.out.length, 2);
  const { res, openDays } = dropOpenDays(r);
  assert.deepEqual(openDays, ["2026-12-09"]);
  assert.deepEqual(res.out.map((x) => x.date), ["2026-12-08"]);
  assert.deepEqual(res.asinDays.map((x) => x.date), ["2026-12-08"]);
  // a day where only some SKUs sold is kept whole
  const partial = dropOpenDays(aggregate([dailyUSA, { ...open, report_date: "2026-12-08", sku: "TEST2" }], ["TEST", "TEST2"], "daily"));
  assert.deepEqual(partial.openDays, []);
  assert.equal(partial.res.out.length, 2);  // glance views and ads with no sales for any SKU: still open (sales not closed yet)
  const gvOnly = dropOpenDays(aggregate([dailyUSA, { ...open, glance_views: 150 }], ["TEST"], "daily"));
  assert.deepEqual(gvOnly.openDays, ["2026-12-09"]);
  assert.deepEqual(gvOnly.res.out.map((x) => x.date), ["2026-12-08"]);
});

test("daily days sold before their traffic (no glance view for any SKU) are GV open", () => {
  const noGv = { ...dailyUSA, report_date: "2026-12-07", glance_views: 0 };
  const r = dropOpenDays(aggregate([dailyUSA, noGv, { ...noGv, sku: "TEST2", ordered_units: 0, ordered_gmv: 0 }], ["TEST", "TEST2"], "daily"));
  // sales are closed, so the day is loaded, but its glance views are not
  assert.deepEqual(r.openDays, []);
  assert.deepEqual(gvOpenDays(r.res.out), ["2026-12-07"]);
  // one SKU with glance views is enough for the day to count as closed
  assert.deepEqual(gvOpenDays(aggregate([noGv, { ...noGv, sku: "TEST2", glance_views: 3 }], ["TEST", "TEST2"], "daily").out), []);
});

test("GV-open days keep the daily sales and take glance views from the hourly file", () => {
  const noGv = { ...dailyUSA, report_date: "2026-12-07", glance_views: 0 };
  const r = aggregate([dailyUSA, noGv], ["TEST", "TEST2"], "daily.xlsx");
  const gv = new Map([["TEST|2026-12-07", 31], ["TEST2|2026-12-07", 5], ["TEST|2026-12-08", 99]]);
  const f = fillGlanceViews(r.out, gvOpenDays(r.out), gv, "daily.xlsx");
  assert.deepEqual(f.days, ["2026-12-07"]);
  assert.equal(f.skuDays, 2);
  const at = (sku: string, date: string) => f.rows.find((x) => x.sku === sku && x.date === date)!;
  // the closed day is untouched
  assert.equal(at("TEST", "2026-12-08").glance_views, 20);
  assert.equal(at("TEST", "2026-12-08").source_file, "daily.xlsx");
  // the open day keeps units / GMV / ads from the export, glance views from hourly, tagged
  const d = at("TEST", "2026-12-07");
  assert.equal(d.units, 4);
  assert.equal(d.gmv, 100);
  assert.equal(d.ads, 12);
  assert.equal(d.glance_views, 31);
  assert.equal(d.source_file, "daily.xlsx" + GV_HOURLY_TAG);
  assert.match(d.source_file, /daily/i); // the hourly flow must still treat the day as daily
  // a SKU with traffic but no row in the export gets a glance-view-only row
  const extra = at("TEST2", "2026-12-07");
  assert.equal(extra.units, 0);
  assert.equal(extra.glance_views, 5);
});

test("GV-open days without hourly glance views stay as they are", () => {
  const r = aggregate([{ ...dailyUSA, glance_views: 0 }], ["TEST"], "daily.xlsx");
  const f = fillGlanceViews(r.out, gvOpenDays(r.out), new Map([["TEST|2026-12-08", 0]]), "daily.xlsx");
  assert.deepEqual(f.days, []);
  assert.equal(f.rows, r.out);
  assert.equal(f.rows[0].glance_views, 0);
});
