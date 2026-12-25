// One Keepa answer → the rows upsert_keepa_api stores (supabase_sku_alerts.sql). No network, no database.
// Tests: node --test supabase/functions/sku-alerts/keepa.test.ts
import { amazonDeal } from "../_shared/keepa_parse.mjs";

const KEEPA_EPOCH = 21564000;   // Keepa minutes start at 2011-01-01 UTC
const kmin = (m: unknown) => (typeof m === "number" && m > 0 ? new Date((m + KEEPA_EPOCH) * 60000).toISOString() : null);
const cents = (v: unknown) => (typeof v === "number" && v > 0 ? Math.round(v) / 100 : null);
const at = (a: unknown, i: number) => (Array.isArray(a) ? a[i] : undefined);
const int = (v: unknown) => (typeof v === "number" && v >= 0 ? Math.round(v) : null);
const BUY_BOX = 18, NEW = 1, LIST = 4, COUNT_NEW = 11, SALES = 3;   // Keepa csv / stats indexes

// deno-lint-ignore no-explicit-any
export function keepaRow(p: any, now: number) {
  const s = p.stats ?? {}, badge = amazonDeal(p, now);
  const tree = Array.isArray(p.categoryTree) ? p.categoryTree.map((c: { name: string }) => c.name).filter(Boolean) : [];
  const coupon = Array.isArray(p.coupon) ? p.coupon : null;   // [one-time, subscribe & save]: < 0 = % off, > 0 = cents off
  const bb = cents(at(s.current, BUY_BOX)) ?? (typeof s.buyBoxPrice === "number" && s.buyBoxPrice > 0
    ? (s.buyBoxPrice + Math.max(0, s.buyBoxShipping ?? 0)) / 100 : null);
  return {
    asin: p.asin, title: typeof p.title === "string" ? p.title.slice(0, 300) : null, brand: p.brand ?? null,
    parent_asin: typeof p.parentAsin === "string" ? p.parentAsin : "",
    root_category: tree[0] ?? null, leaf_category: tree.length ? tree[tree.length - 1] : null, category_tree: tree.join(" › ") || null,
    buybox_current: bb, buybox_30d: cents(at(s.avg30, BUY_BOX)), buybox_90d: cents(at(s.avg90, BUY_BOX)), buybox_180d: cents(at(s.avg180, BUY_BOX)),
    buybox_seller_id: s.buyBoxSellerId ?? null, buybox_is_amazon: typeof s.buyBoxIsAmazon === "boolean" ? s.buyBoxIsAmazon : null,
    buybox_is_fba: typeof s.buyBoxIsFBA === "boolean" ? s.buyBoxIsFBA : null,
    list_price: cents(at(s.current, LIST)), new_price: cents(at(s.current, NEW)), monthly_sold: int(p.monthlySold),
    rank_drops_30: int(s.salesRankDrops30), rank_drops_90: int(s.salesRankDrops90), rank_drops_180: int(s.salesRankDrops180),
    rank_drops_365: int(s.salesRankDrops365), offer_count: int(at(s.current, COUNT_NEW)),
    coupon: coupon ? JSON.stringify(coupon) : null,
    coupon_pct: coupon && coupon[0] < 0 ? -coupon[0] : null, coupon_amount: coupon && coupon[0] > 0 ? coupon[0] / 100 : null,
    deal_start: null, deal_end: null,
    availability_amazon: typeof p.availabilityAmazon === "number" ? p.availabilityAmazon : null,
    fba_fee: cents(p.fbaFees?.pickAndPackFee), referral_pct: typeof p.referralFeePercentage === "number" ? p.referralFeePercentage : null,
    keepa_last_update: kmin(p.lastUpdate)?.slice(0, 19) ?? null,
    // no badge = both null; badge_read tells the database that this version looked
    badge_read: true, badge_type: badge?.deal_type ?? null, badge_text: badge?.badge ?? null, bsr: int(at(s.current, SALES)) || null,
  };
}

// one row for every ASIN asked for. One Keepa does not know still counts as read today, so the next run moves on; without keepa_last_update it says nothing
// about price, coupon or badge
// deno-lint-ignore no-explicit-any
export function keepaBatch(asins: string[], products: any[], now: number) {
  const got = new Map(products.filter((p) => p && p.asin).map((p) => [p.asin, keepaRow(p, now)]));
  return asins.map((a) => got.get(a) ?? { asin: a, parent_asin: null, badge_read: true });
}
