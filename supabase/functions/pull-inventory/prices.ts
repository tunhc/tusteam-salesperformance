// Price files for the "Nhảy giá" check on Tracking Target. No Deno APIs (tested with Node).
//
//  • Keepa export (US_Keepa_Raw_Auto.xlsx, sheet "Data"): row 1 "Page refreshed at …", row 2 header.
//    Column E = ASIN of the listing, column Z = "Buy Box: Current" (the price on the listing now).
//    Column A = SKU, column C = "Last update". → replace_keepa_prices()
//    Ranks for the portal home, found by header name: "Sales Rank: Current" (column V), "Sales Rank: Reference"
//    (its category, W), "Sales Rank: Subcategory Sales Ranks" ("# 6 | Plates", Y) with its "… Log Time" (X: Keepa
//    stopped logging sub ranks around 03/2026 in this export, so the home shows that date), and when an export
//    has them "Sales Rank: 30 / 90 days avg." and "Categories: Root".
//  • Optimal pricing (Yes4All_Optimal_Pricing_SKU.xlsx, sheet "Optimal pricing"): column B = SKU,
//    C = ASIN, A = PIC, U = "RRP tham chiếu" (the fixed reference price). → replace_price_reference()
import { type Cell, type Workbook, readSheetRows } from "./xlsx.ts";

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const x = typeof v === "number" ? v : parseFloat(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(x) ? Math.round(x * 100) / 100 : null;
};
const txt = (v: unknown): string | null => { const s = String(v ?? "").trim(); return s ? s : null; };
const stamp = (v: unknown): string | null => {
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v * 1440) * 60000).toISOString().slice(0, 19);
  const m = String(v ?? "").match(/(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/);
  return m ? `${m[1]}T${m[2] ?? "00:00"}:00` : null;
};
const ASIN = /^B0[0-9A-Z]{8}$/;
const COLS = Array.from({ length: 80 }, (_, i) => i);

async function sheetArrays(bytes: Uint8Array, wb: Workbook, name: string, maxRows = Infinity): Promise<Cell[][]> {
  const rows: Cell[][] = [];
  await readSheetRows(bytes, (h) => { rows.push(h.map((x) => (x === "" ? null : x))); return COLS; }, (c) => { if (rows.length < maxRows) rows.push(c); }, name, wb);
  return rows;
}

/** Name of the sheet that looks like a Keepa export, or null. Reads only the first row of each sheet
 *  (the export starts with "Commercial Input … Page refreshed at …", or directly with the header). */
export async function findKeepaSheet(bytes: Uint8Array, wb: Workbook): Promise<string | null> {
  for (const s of wb.sheets) {
    let first: string[] = [];
    await readSheetRows(bytes, (h) => { first = h; return false; }, () => {}, s.name, wb);   // false: stop after the first row
    if (first.some((c) => /^(Buy Box: Current|Commercial Input)$/.test(String(c ?? "").trim()))) return s.name;
  }
  return null;
}

/** Keepa's "Sales Rank: Subcategory Sales Ranks" cell → the first sub-category and its rank.
 *  Accepts "#12 in Kettlebells", "Kettlebells: 12", "Kettlebells 12", "12 Kettlebells", several of them
 *  separated by ";", "|", "," or new lines, or a plain number (then the name comes from "Categories: Sub"). */
export function parseSubRanks(v: unknown, subCat?: unknown): { sub_rank: number | null; sub_category: string | null } {
  const none = { sub_rank: null, sub_category: null };
  if (v === null || v === undefined || v === "") return none;
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? { sub_rank: Math.round(v), sub_category: txt(subCat)?.split(/[,;|]/)[0].trim() ?? null } : none;
  const text = String(v).trim();
  // the US Keepa export: "# 6 | Plates" (rank | sub-category), several joined by ", #" or new lines
  const k = text.match(/^#\s*([\d,]+)\s*\|\s*([^\n#]+?)\s*(?:,\s*(?=#)|\n|$)/);
  if (k) return { sub_rank: parseInt(k[1].replace(/,/g, ""), 10), sub_category: k[2].trim() };
  if (/^#?\s*[\d,.]+$/.test(text)) { const n = parseInt(text.replace(/[^\d]/g, ""), 10); return n > 0 ? { sub_rank: n, sub_category: txt(subCat)?.split(/[,;|]/)[0].trim() ?? null } : none; }
  // split into entries; a comma inside a number ("1,234") is not a separator
  const parts = text.split(/\s*(?:[;|\n]|,(?!\d{3}\b))\s*/).map((x) => x.trim()).filter(Boolean);
  for (const p of parts) {
    let m = p.match(/^#?\s*([\d,]+)\s+in\s+(.+)$/i);                     // #12 in Kettlebells
    if (m) return { sub_rank: parseInt(m[1].replace(/,/g, ""), 10), sub_category: m[2].trim() };
    m = p.match(/^(.+?)\s*[:=]\s*#?\s*([\d,]+)$/);                         // Kettlebells: 12
    if (m) return { sub_rank: parseInt(m[2].replace(/,/g, ""), 10), sub_category: m[1].trim() };
    m = p.match(/^(.*?[^\d\s#].*?)\s+#?([\d,]+)$/);                         // Kettlebells 12 / Kettlebells #12
    if (m) return { sub_rank: parseInt(m[2].replace(/,/g, ""), 10), sub_category: m[1].trim() };
    m = p.match(/^#?([\d,]+)\s+(.+)$/);                                     // 12 Kettlebells
    if (m) return { sub_rank: parseInt(m[1].replace(/,/g, ""), 10), sub_category: m[2].trim() };
  }
  return none;
}

export async function parseKeepa(bytes: Uint8Array, wb: Workbook, sheet: string) {
  const a = await sheetArrays(bytes, wb, sheet);
  const hi = a.findIndex((r) => r && r.some((c) => String(c ?? "").trim() === "Buy Box: Current"));
  if (hi < 0) throw new Error("Không thấy dòng tiêu đề có 'Buy Box: Current'");
  const h = a[hi].map((c) => String(c ?? "").trim());
  const at = (name: string, fallback: number) => { const i = h.indexOf(name, name === "ASIN" ? 2 : 0); return i >= 0 ? i : fallback; };
  // column E (index 4) = listing ASIN, column Z (index 25) = Buy Box: Current, as agreed; header names win when they moved
  const cA = h[4] === "ASIN" ? 4 : at("ASIN", 4), cZ = h[25] === "Buy Box: Current" ? 25 : at("Buy Box: Current", 25);
  const c = { sku: at("SKU", 0), upd: at("Last update", 2), bb30: at("Buy Box: 30 days avg.", -1), bb90: at("Buy Box: 90 days avg.", -1), seller: at("Buy Box: Buy Box Seller", -1),
    amz: at("Amazon: Current", -1), newc: at("New: Current", -1), rank: at("Sales Rank: Current", -1), rating: at("Reviews: Rating", -1), rc: at("Reviews: Rating Count", -1),
    rank30: at("Sales Rank: 30 days avg.", -1), rank90: at("Sales Rank: 90 days avg.", -1), root: at("Sales Rank: Reference", -1) >= 0 ? at("Sales Rank: Reference", -1) : at("Categories: Root", -1),
    subAt: h.findIndex((x) => /^sales rank:\s*subcategory sales ranks? log time$/i.test(x)), subCat: at("Categories: Sub", -1),
    subRanks: h.findIndex((x) => /^sales rank:\s*subcategory sales ranks?$/i.test(x)) };
  const refreshed = txt(a.slice(0, hi).flat().find((x) => /refreshed/i.test(String(x ?? ""))));
  const g = (r: Cell[], i: number) => (i >= 0 ? r[i] : null);
  const rows = a.slice(hi + 1).map((r) => ({
    asin: txt(r[cA]), sku: txt(g(r, c.sku)), buybox_current: num(r[cZ]), buybox_30d: num(g(r, c.bb30)), buybox_90d: num(g(r, c.bb90)),
    buybox_seller: txt(g(r, c.seller)), amazon_current: num(g(r, c.amz)), new_current: num(g(r, c.newc)), sales_rank: num(g(r, c.rank)),
    rating: num(g(r, c.rating)), rating_count: num(g(r, c.rc)), keepa_updated_at: stamp(g(r, c.upd)),
    sales_rank_30d: num(g(r, c.rank30)), sales_rank_90d: num(g(r, c.rank90)), root_category: txt(g(r, c.root)),
    ...parseSubRanks(g(r, c.subRanks), g(r, c.subCat)), sub_ranks_raw: txt(g(r, c.subRanks)), sub_rank_at: stamp(g(r, c.subAt)),
  })).filter((r) => r.asin && ASIN.test(r.asin));
  return { rows, refreshed, asinCol: cA, priceCol: cZ };
}

export const isPricing = (sheets: string[]) => sheets.some((n) => /^optimal pricing$/i.test(n.trim()));

export async function parsePricing(bytes: Uint8Array, wb: Workbook) {
  const name = wb.sheets.find((s) => /^optimal pricing$/i.test(s.name.trim()))!.name;
  const a = await sheetArrays(bytes, wb, name);
  const h = (a[0] || []).map((c) => String(c ?? "").trim());
  const at = (n: string, fb: number) => { const i = h.indexOf(n); return i >= 0 ? i : fb; };
  // column U (index 20) = "RRP tham chiếu"
  const cU = h[20] === "RRP tham chiếu" ? 20 : at("RRP tham chiếu", 20);
  const c = { pic: at("PIC", 0), sku: at("SKU", 1), asin: at("ASIN", 2), low: at("RRP lựa chọn - thấp", 21), high: at("RRP lựa chọn - cao", 22), opt: at("ASP phương án (optimal)", 18) };
  const rows = a.slice(1).map((r) => ({ sku: txt(r[c.sku]), asin: txt(r[c.asin]), pic: txt(r[c.pic]), rrp_ref: num(r[cU]), rrp_low: num(r[c.low]), rrp_high: num(r[c.high]), asp_optimal: num(r[c.opt]) }))
    .filter((r) => r.sku);
  return { rows, refCol: cU };
}

// =====================================================================
// Keepa Master Data (USA): the Data team's Keepa API dump, refreshed every morning. One sheet ("USA"),
// header on row 1 in snake_case (team_amz, asin, …, buy_box_current, monthlysold, …, run_time), the whole
// tracked market. replace_keepa_master() keeps only our ASINs (skus + team_amz = 'Team Cẩm Tú').
// Dates are Excel serials; lightning deals in Keepa minutes (since 2011-01-01 UTC); -1 / -2 = no data.
// =====================================================================
const MASTER_KEYS = ["asin", "buy_box_current", "run_time"];

/** Name of the sheet whose first row is the Keepa Master header, or null. */
export async function findKeepaMasterSheet(bytes: Uint8Array, wb: Workbook): Promise<string | null> {
  for (const s of wb.sheets) {
    let first: string[] = [];
    await readSheetRows(bytes, (h) => { first = h; return false; }, () => {}, s.name, wb);
    const h = first.map((c) => String(c ?? "").trim().toLowerCase());
    if (MASTER_KEYS.every((k) => h.includes(k))) return s.name;
  }
  return null;
}

const KEEPA_EPOCH = Date.UTC(2011, 0, 1);
const keepaMin = (v: unknown): string | null => {
  const x = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(x) && x > 0 ? new Date(KEEPA_EPOCH + x * 60000).toISOString() : null;
};
const pos = (v: unknown): number | null => { const x = num(v); return x !== null && x >= 0 ? x : null; };   // -1 / -2 = none
const int = (v: unknown): number | null => { const x = pos(v); return x === null ? null : Math.round(x); };
const bool = (v: unknown): boolean | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "boolean") return v;
  const s = String(v).trim().toLowerCase();
  return s === "1" || s === "true" ? true : s === "0" || s === "false" ? false : null;
};
/** "[-10, 0]" → 10 % off; "[1867, 0]" → $18.67 off (one-time coupon; the second number is Subscribe & Save). */
export function parseCoupon(v: unknown): { coupon: string | null; coupon_pct: number | null; coupon_amount: number | null } {
  const raw = txt(v);
  const m = raw?.match(/^\[\s*(-?\d+(?:\.\d+)?)/);
  const x = m ? parseFloat(m[1]) : NaN;
  return { coupon: raw, coupon_pct: x < 0 ? -x : null, coupon_amount: x > 0 ? Math.round(x) / 100 : null };
}

export async function parseKeepaMaster(bytes: Uint8Array, wb: Workbook, sheet: string) {
  const rows: Record<string, unknown>[] = [];
  let h: string[] = [];
  const want = new Set(["team_amz", "asin", "title", "brand", "parentasin", "leaf_cat_name", "category_tree", "buy_box_current", "buy_box_avg30",
    "buy_box_avg90", "buy_box_avg180", "buy_box_seller_id", "buy_box_is_amazon", "buy_box_is_fba", "buy_box_availability_message", "list_price_current",
    "new_price_current", "buy_box_saving_basis", "buy_box_saving_basis_type", "buy_box_saving_percentage", "monthlysold", "sales_rank_drops_30",
    "sales_rank_drops_90", "sales_rank_drops_180", "sales_rank_drops_365", "total_offer_count", "coupon", "lightning_deal_start_keepa",
    "lightning_deal_end_keepa", "stock_amazon", "stock_buy_box", "availabilityamazon", "fba_pick_and_pack_fee", "referralfeepercentage", "lastupdate", "run_time"]);
  let idx: number[] = [];
  await readSheetRows(bytes, (head) => {
    h = head.map((c) => String(c ?? "").trim().toLowerCase());
    idx = h.map((k, i) => (want.has(k) ? i : -1)).filter((i) => i >= 0);
    return idx;   // read only the columns we use (the file has ~120, some with long text)
  }, (r) => {
    const o: Record<string, Cell> = {};
    for (const ci of idx) o[h[ci]] = r[ci] ?? null;   // cells keep their column position
    const asin = txt(o.asin);
    if (!asin || !ASIN.test(asin)) return;
    const tree = txt(o.category_tree);
    rows.push({
      asin, team_amz: txt(o.team_amz), title: txt(o.title)?.slice(0, 300) ?? null, brand: txt(o.brand), parent_asin: txt(o.parentasin),
      root_category: tree ? tree.split("›")[0].trim() : null, leaf_category: txt(o.leaf_cat_name), category_tree: tree,
      buybox_current: pos(o.buy_box_current), buybox_30d: pos(o.buy_box_avg30), buybox_90d: pos(o.buy_box_avg90), buybox_180d: pos(o.buy_box_avg180),
      buybox_seller_id: txt(o.buy_box_seller_id), buybox_is_amazon: bool(o.buy_box_is_amazon), buybox_is_fba: bool(o.buy_box_is_fba),
      buybox_availability: txt(o.buy_box_availability_message), list_price: pos(o.list_price_current), new_price: pos(o.new_price_current),
      saving_basis: pos(o.buy_box_saving_basis), saving_basis_type: txt(o.buy_box_saving_basis_type), saving_pct: pos(o.buy_box_saving_percentage),
      monthly_sold: int(o.monthlysold), rank_drops_30: int(o.sales_rank_drops_30), rank_drops_90: int(o.sales_rank_drops_90),
      rank_drops_180: int(o.sales_rank_drops_180), rank_drops_365: int(o.sales_rank_drops_365), offer_count: int(o.total_offer_count),
      ...parseCoupon(o.coupon), deal_start: keepaMin(o.lightning_deal_start_keepa), deal_end: keepaMin(o.lightning_deal_end_keepa),
      stock_amazon: int(o.stock_amazon), stock_buybox: int(o.stock_buy_box),
      availability_amazon: (() => { const x = num(o.availabilityamazon); return x === null ? null : Math.round(x); })(),
      fba_fee: pos(o.fba_pick_and_pack_fee), referral_pct: pos(o.referralfeepercentage),
      keepa_last_update: stamp(o.lastupdate), run_time: stamp(o.run_time),
    });
  }, sheet, wb);
  return { rows, runTime: rows.reduce((m, r) => ((r.run_time as string) > m ? (r.run_time as string) : m), "") };
}
