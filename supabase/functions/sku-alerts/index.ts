// Supabase Edge Function: sku-alerts — data for the SKU alerts on the portal home (supabase_sku_alerts.sql)
//
//  • POST {"job":"keepa"} (or an empty body): reads our ASINs from the Keepa API — Buy Box now / 30 / 90 / 180 days,
//    parent ASIN, list price, bought last month, offers, coupon — into keepa_master + keepa_master_daily
//    (upsert_keepa_api). Only ASINs not read yet today (VN day) are asked for, 100 per request, until the Keepa
//    tokens run out or ~110 s have passed: the hourly schedule (pg_cron) finishes the list over the day whatever the
//    token plan. Keepa: domain 1 (amazon.com), stats=180, buybox=1 (≈ 3 tokens per ASIN), history=0.
//  • POST the daily crawl file "Ineligible adgroup -- INELIGIBLE ASIN.xlsx" as the body (Power Automate: SharePoint
//    "Get file content" → HTTP, Body = the File Content; raw bytes, base64 or {"$content": …} all work): log_date, country, sku, account_name, asin, …,
//    delivery_status, delivery_reasons. Only our ASINs / SKUs are kept, one row per day per ASIN
//    (load_ads_ineligible). The days in the file replace what was stored for them.
//  • POST the daily Vendor DF suppression file "SUPPRESSION DATA" the same way (sheet with Country, Run Date, ASIN, Cost,
//    Suppression Reason, Suggested Action): only our ASINs are kept, one row per run day × country × ASIN
//    (load_df_suppression, supabase_df_suppression.sql). A file is told apart by its columns, not by its name.
//
// Auth (Verify JWT OFF): header x-pull-secret = Vault "sku_alerts_secret" (pg_cron) or the INVENTORY_SECRET /
// PULL_SECRET env of the other pull functions (Power Automate); or a signed-in team member (Authorization: Bearer
// <user token>, is_member()).
// The Keepa API key is read from Vault ("keepa_api_key") through sku_alerts_config(); it is never in the code.
import { createClient } from "npm:@supabase/supabase-js@2";
import { type Cell, openWorkbook, readSheetRows, type Workbook } from "./xlsx.ts";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-pull-secret, x-file-name", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const isXlsx = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;
const b64ToBytes = (s: string) => { const bin = atob(s), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

// Request body → { file } (xlsx bytes) or { job } (JSON / empty). Accepts raw bytes, bare base64 text, or the
// {"$content": base64} JSON Power Automate sends for "Get file content" (same rule as pull-hourly).
function readBody(b: Uint8Array): { file?: Uint8Array; job?: string } {
  if (!b.length) return { job: "keepa" };
  if (isXlsx(b)) return { file: b };
  const text = new TextDecoder().decode(b).trim().replace(/^"|"$/g, "");
  if (text.startsWith("UEsDB")) { const f = b64ToBytes(text); if (isXlsx(f)) return { file: f }; }
  let j: unknown;
  try { j = JSON.parse(text); } catch { j = undefined; }
  if (j && typeof j === "object") {
    const o = j as { $content?: unknown; body?: { $content?: unknown }; job?: unknown };
    const c = o.$content ?? o.body?.$content;
    if (typeof c === "string") { const f = b64ToBytes(c); if (isXlsx(f)) return { file: f }; }
    if (typeof o.job === "string") return { job: o.job };
    if (!("$content" in o) && !o.body) return { job: "keepa" };
  }
  throw new Error(`Body không phải file .xlsx hay {"job":"keepa"} (bắt đầu bằng "${text.slice(0, 40)}"). Ở action HTTP của Power Automate, Body phải là File Content của bước Get file content.`);
}

// ---------------------------------------------------------------- Keepa
const KEEPA_EPOCH = 21564000;   // Keepa minutes start at 2011-01-01 UTC
const kmin = (m: unknown) => (typeof m === "number" && m > 0 ? new Date((m + KEEPA_EPOCH) * 60000).toISOString() : null);
const cents = (v: unknown) => (typeof v === "number" && v > 0 ? Math.round(v) / 100 : null);
const at = (a: unknown, i: number) => (Array.isArray(a) ? a[i] : undefined);
const int = (v: unknown) => (typeof v === "number" && v >= 0 ? Math.round(v) : null);
const BUY_BOX = 18, NEW = 1, LIST = 4, COUNT_NEW = 11;   // Keepa csv / stats indexes

// deno-lint-ignore no-explicit-any
export function keepaRow(p: any) {
  const s = p.stats ?? {};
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
  };
}

// deno-lint-ignore no-explicit-any
async function keepaJob(db: any, key: string) {
  const t0 = Date.now(); let read = 0, calls = 0, tokensLeft: number | null = null, stop = "";
  while (Date.now() - t0 < 110_000) {
    const due = await db.rpc("keepa_asins_due", { p_limit: 100 });
    if (due.error) throw due.error;
    const asins: string[] = (due.data ?? []).map((r: { asin: string }) => r.asin);
    if (!asins.length) { stop = "xong: mọi ASIN đã đọc hôm nay"; break; }
    // enough tokens for the batch? (≈ 3 per ASIN with buybox=1) — otherwise ask for what the tokens cover
    let batch = asins;
    if (tokensLeft !== null && tokensLeft < batch.length * 3) {
      batch = asins.slice(0, Math.floor(Math.max(0, tokensLeft) / 3));
      if (!batch.length) { stop = `hết token Keepa (còn ${tokensLeft}), chạy tiếp lần sau`; break; }
    }
    const url = `https://api.keepa.com/product?key=${encodeURIComponent(key)}&domain=1&asin=${batch.join(",")}&stats=180&buybox=1&history=0`;
    const res = await fetch(url); calls++;
    const body = await res.json().catch(() => ({}));
    if (typeof body.tokensLeft === "number") tokensLeft = body.tokensLeft;
    if (res.status === 429 || (body.error && /token/i.test(JSON.stringify(body.error)))) { stop = `hết token Keepa (refill sau ${Math.round((body.refillIn ?? 0) / 1000)} s)`; break; }
    if (!res.ok || !Array.isArray(body.products)) throw new Error(`Keepa ${res.status}: ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
    // ASINs Keepa does not know still count as read today (empty row) so the next run moves on
    const got = new Map(body.products.filter((p: { asin?: string }) => p && p.asin).map((p: { asin: string }) => [p.asin, keepaRow(p)]));
    const rows = batch.map((a) => got.get(a) ?? { asin: a, parent_asin: null });
    const up = await db.rpc("upsert_keepa_api", { p_rows: rows });
    if (up.error) throw up.error;
    read += batch.length;
    if (batch.length < asins.length) { stop = `hết token Keepa (còn ${tokensLeft}), chạy tiếp lần sau`; break; }
  }
  return { job: "keepa", asins_read: read, keepa_calls: calls, tokens_left: tokensLeft, note: stop || "dừng sau ~110 s, chạy tiếp lần sau", ms: Date.now() - t0 };
}

// ---------------------------------------------------------------- Ineligible ASIN crawl file
const excelTime = (v: Cell): string | null => {
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86400) * 1000).toISOString().slice(0, 19);
  const m = String(v ?? "").match(/(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/);
  return m ? `${m[1]}T${m[2] ?? "00:00"}` : null;
};
const NEED = ["log_date", "sku", "asin", "account_name", "ad_group_name", "lifecycle", "delivery_status", "delivery_reasons"];

// deno-lint-ignore no-explicit-any
async function ineligibleJob(db: any, bytes: Uint8Array, fileName: string, wb: Workbook) {
  const [pa, sk] = await Promise.all([db.from("product_asins").select("asin,sku"), db.from("skus").select("sku,asin")]);
  if (pa.error) throw pa.error; if (sk.error) throw sk.error;
  const asins = new Set<string>([...pa.data.map((r: { asin: string }) => r.asin), ...sk.data.map((r: { asin: string }) => r.asin).filter(Boolean)]);
  const skus = new Set<string>(sk.data.map((r: { sku: string }) => r.sku));
  let idx: Record<string, number> = {}; let total = 0; const days = new Set<string>();
  const rows: Record<string, unknown>[] = [];
  const found = await readSheetRows(bytes, (h) => {
    const low = h.map((x) => String(x ?? "").trim().toLowerCase());
    if (!NEED.every((k) => low.includes(k))) return false;
    idx = Object.fromEntries(NEED.map((k) => [k, low.indexOf(k)]));
    return NEED.map((k) => idx[k]);
  }, (c) => {
    const t = excelTime(c[idx.log_date]); if (!t) return;
    total++; days.add(t.slice(0, 10));
    const asin = String(c[idx.asin] ?? "").trim().toUpperCase(), sku = String(c[idx.sku] ?? "").trim();
    if (!asins.has(asin) && !skus.has(sku)) return;
    rows.push({ log_at: t, sku, asin, account_name: c[idx.account_name], ad_group_name: c[idx.ad_group_name], lifecycle: c[idx.lifecycle],
      delivery_status: c[idx.delivery_status], delivery_reasons: c[idx.delivery_reasons] });
  }, undefined, wb);
  if (!found) throw new Error("Không thấy sheet có cột log_date, sku, asin, delivery_status, delivery_reasons (file Ineligible ASIN)");
  // one marker row per day of the file so days where none of ours is listed are cleared too
  for (const d of days) rows.push({ log_at: `${d}T00:00:00`, sku: null, asin: null });
  const r = await db.rpc("load_ads_ineligible", { p_rows: rows, p_source: fileName || "Ineligible ASIN file" });
  if (r.error) throw r.error;
  return { job: "ineligible", sheet: found.sheet, file_rows: total, days: days.size, ours: rows.length - days.size, result: r.data };
}

// ---------------------------------------------------------------- Vendor DF offer suppression file
const SUP = ["country", "run date", "asin", "cost", "suppression reason", "suggested action"];
// Run Date: an Excel serial, ISO text, or US "12/23/2026 8:02" (AM/PM allowed) as the CSV export writes it
const runTime = (v: Cell): string | null => {
  const m = String(v ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?)?$/i);
  if (!m) return excelTime(v);
  let h = +(m[4] ?? 0); const ap = (m[7] ?? "").toUpperCase();
  if (ap === "PM" && h < 12) h += 12; if (ap === "AM" && h === 12) h = 0;
  const p2 = (x: number | string) => String(x).padStart(2, "0");
  return `${m[3]}-${p2(m[1])}-${p2(m[2])}T${p2(h)}:${p2(m[5] ?? 0)}:${p2(m[6] ?? 0)}`;
};

// deno-lint-ignore no-explicit-any
async function suppressionJob(db: any, bytes: Uint8Array, fileName: string, wb: Workbook) {
  let idx: Record<string, number> = {};
  const rows: Record<string, unknown>[] = [];
  const found = await readSheetRows(bytes, (h) => {
    const low = h.map((x) => String(x ?? "").trim().toLowerCase());
    if (!SUP.every((k) => low.includes(k))) return false;
    idx = Object.fromEntries(SUP.map((k) => [k, low.indexOf(k)]));
    return SUP.map((k) => idx[k]);
  }, (c) => {
    const t = runTime(c[idx["run date"]]), asin = String(c[idx.asin] ?? "").trim().toUpperCase();
    if (!t || !asin) return;
    const cost = c[idx.cost];
    rows.push({ run_at: t, country: c[idx.country], asin, cost: typeof cost === "number" ? cost : Number.isFinite(parseFloat(String(cost))) ? parseFloat(String(cost)) : null,
      reason: c[idx["suppression reason"]], action: c[idx["suggested action"]] });
  }, undefined, wb);
  if (!found) throw new Error("Không thấy sheet có cột Country, Run Date, ASIN, Suppression Reason (file SUPPRESSION DATA)");
  const r = await db.rpc("load_df_suppression", { p_rows: rows, p_source: fileName || "SUPPRESSION DATA" });
  if (r.error) throw r.error;
  return { job: "suppression", sheet: found.sheet, file_rows: rows.length, result: r.data };
}

// Which file is this? Reads only the first row of each sheet.
async function fileKind(bytes: Uint8Array, wb: Workbook): Promise<"ineligible" | "suppression"> {
  let kind: "ineligible" | "suppression" | null = null;
  await readSheetRows(bytes, (h) => {
    const low = h.map((x) => String(x ?? "").trim().toLowerCase());
    if (!kind && SUP.every((k) => low.includes(k))) kind = "suppression";
    else if (!kind && NEED.every((k) => low.includes(k))) kind = "ineligible";
    return false;
  }, () => {}, undefined, wb);
  return kind ?? "ineligible";   // unknown → the Ineligible reader, which names the columns it misses
}

// ---------------------------------------------------------------- entry
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    const cfg = await db.rpc("sku_alerts_config");
    if (cfg.error) throw cfg.error;
    const { keepa_key, secret } = cfg.data ?? {};
    // who is calling
    const given = req.headers.get("x-pull-secret") ?? "";
    const envSecrets = [secret, Deno.env.get("INVENTORY_SECRET"), Deno.env.get("PULL_SECRET")].filter(Boolean);
    let ok = !!given && envSecrets.includes(given);
    if (!ok) {
      const tok = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (tok) {
        // a team member, not a guest: is_member() is also true for guests in read-only calls (supabase_guest.sql)
        const { data: u, error: ue } = await db.auth.getUser(tok);
        const email = u?.user?.email;
        if (!ue && email) {
          const m = await db.rpc("is_member_email", { e: email });
          ok = !m.error && m.data === true;
        }
      }
    }
    if (!ok) return json({ error: "Unauthorized" }, 401);

    const { file, job } = readBody(new Uint8Array(await req.arrayBuffer()));
    if (file) {
      let name = req.headers.get("x-file-name") ?? "";
      try { name = decodeURIComponent(name); } catch { /* keep as sent */ }
      const wb = await openWorkbook(file);
      return json(await ((await fileKind(file, wb)) === "suppression" ? suppressionJob(db, file, name, wb) : ineligibleJob(db, file, name, wb)));
    }
    if (job !== "keepa") return json({ error: `job không hợp lệ: ${job}` }, 400);
    if (!keepa_key) throw new Error("Chưa có Keepa API key trong Vault (keepa_api_key)");
    return json(await keepaJob(db, keepa_key));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e) }, 500);
  }
});
