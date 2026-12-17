// Supabase Edge Function: sku-alerts — data for the SKU alerts on the portal home (supabase_sku_alerts.sql)
//
//  • POST {"job":"keepa"} (or an empty body): reads our ASINs from the Keepa API — Buy Box now / 30 / 90 / 180 days,
//    parent ASIN, list price, bought last month, offers, coupon — into keepa_master + keepa_master_daily
//    (upsert_keepa_api). Only ASINs not read yet today (VN day) are asked for, 100 per request and key, until the
//    Keepa tokens of every key run out or ~110 s have passed: the hourly schedule (pg_cron) finishes the list over the day whatever the
//    token plan. Keepa: domain 1 (amazon.com), stats=180, buybox=1 (≈ 3 tokens per ASIN), history=0.
//  • POST the daily crawl file "Ineligible adgroup -- INELIGIBLE ASIN.xlsx" as the body (Power Automate: SharePoint
//    "Get file content" → HTTP, Body = the File Content; raw bytes, base64 or {"$content": …} all work): log_date, country, sku, account_name, asin, …,
//    delivery_status, delivery_reasons. Only our ASINs / SKUs are kept, one row per day per ASIN
//    (load_ads_ineligible). The days in the file replace what was stored for them.
//
// Auth (Verify JWT OFF): header x-pull-secret = Vault "sku_alerts_secret" (pg_cron) or the INVENTORY_SECRET /
// PULL_SECRET env of the other pull functions (Power Automate); or a signed-in team member (Authorization: Bearer
// <user token>, is_member()).
// The Keepa API keys are read from Vault ("keepa_api_key" + comma-separated "keepa_api_keys") through
// sku_alerts_config(); they are never in the code. Several keys are used in parallel (see keepaJob).
import { createClient } from "npm:@supabase/supabase-js@2";
import { type Cell, openWorkbook, readSheetRows } from "./xlsx.ts";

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

// Several Keepa keys (Vault keepa_api_key + keepa_api_keys): each key has its own token bucket, so every round the
// ASINs due are split between the keys that still have tokens and asked for in parallel (one request per key).
// A key out of tokens, or refused by Keepa (wrong / expired key), sits out for the rest of the run.
type KeyState = { key: string; tag: string; left: number | null; out: string; asins: number; calls: number };
const TOKENS_PER_ASIN = 3;

async function keepaCall(k: KeyState, batch: string[]) {
  const url = `https://api.keepa.com/product?key=${encodeURIComponent(k.key)}&domain=1&asin=${batch.join(",")}&stats=180&buybox=1&history=0`;
  const res = await fetch(url); k.calls++;
  const body = await res.json().catch(() => ({}));
  if (typeof body.tokensLeft === "number") k.left = body.tokensLeft;
  const err = body.error ? JSON.stringify(body.error) : "";
  if (res.status === 429 || /token/i.test(err)) {
    // asked for more than the key holds: next round asks for what its tokens cover, else it sits out
    if (!(k.left !== null && k.left >= TOKENS_PER_ASIN && k.left < batch.length * TOKENS_PER_ASIN))
      k.out = `hết token (refill sau ${Math.round((body.refillIn ?? 0) / 1000)} s)`;
    return null;
  }
  if (!res.ok || !Array.isArray(body.products)) { k.out = `Keepa ${res.status}: ${(err || JSON.stringify(body)).slice(0, 120)}`; return null; }
  if (k.left !== null && k.left < TOKENS_PER_ASIN) k.out = `hết token (còn ${k.left})`;
  k.asins += batch.length;
  // ASINs Keepa does not know still count as read today (empty row) so the next run moves on
  const got = new Map(body.products.filter((p: { asin?: string }) => p && p.asin).map((p: { asin: string }) => [p.asin, keepaRow(p)]));
  return batch.map((a) => got.get(a) ?? { asin: a, parent_asin: null });
}

// deno-lint-ignore no-explicit-any
async function keepaJob(db: any, keys: string[]) {
  const t0 = Date.now();
  const ks: KeyState[] = keys.map((key, i) => ({ key, tag: `key ${i + 1} (…${key.slice(-4)})`, left: null, out: "", asins: 0, calls: 0 }));
  let read = 0, stop = "";
  while (Date.now() - t0 < 110_000) {
    const live = ks.filter((k) => !k.out);
    if (!live.length) { stop = "mọi key Keepa đã hết token, chạy tiếp lần sau"; break; }
    // what each live key can afford this round (unknown tokens = a full request of 100)
    const cap = live.map((k) => Math.min(100, k.left === null ? 100 : Math.floor(k.left / TOKENS_PER_ASIN)));
    const due = await db.rpc("keepa_asins_due", { p_limit: cap.reduce((a, b) => a + b, 0) || 1 });
    if (due.error) throw due.error;
    const asins: string[] = (due.data ?? []).map((r: { asin: string }) => r.asin);
    if (!asins.length) { stop = "xong: mọi ASIN đã đọc hôm nay"; break; }
    const jobs: Promise<Record<string, unknown>[] | null>[] = [];
    let pos = 0;
    live.forEach((k, i) => {
      if (cap[i] <= 0) { k.out = `hết token (còn ${k.left})`; return; }
      const batch = asins.slice(pos, pos + cap[i]); pos += batch.length;
      if (batch.length) jobs.push(keepaCall(k, batch));
    });
    if (!jobs.length) continue;
    const rows = (await Promise.all(jobs)).filter((r): r is Record<string, unknown>[] => !!r).flat();
    if (rows.length) {
      const up = await db.rpc("upsert_keepa_api", { p_rows: rows });
      if (up.error) throw up.error;
      read += rows.length;
    }
  }
  return {
    job: "keepa", asins_read: read, note: stop || "dừng sau ~110 s, chạy tiếp lần sau", ms: Date.now() - t0,
    keys: ks.map((k) => ({ key: k.tag, asins: k.asins, calls: k.calls, tokens_left: k.left, status: k.out || "ok" })),
  };
}

// ---------------------------------------------------------------- Ineligible ASIN crawl file
const excelTime = (v: Cell): string | null => {
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86400) * 1000).toISOString().slice(0, 19);
  const m = String(v ?? "").match(/(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/);
  return m ? `${m[1]}T${m[2] ?? "00:00"}` : null;
};
const NEED = ["log_date", "sku", "asin", "account_name", "ad_group_name", "lifecycle", "delivery_status", "delivery_reasons"];

// deno-lint-ignore no-explicit-any
async function ineligibleJob(db: any, bytes: Uint8Array, fileName: string) {
  const wb = await openWorkbook(bytes);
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

// ---------------------------------------------------------------- entry
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    const cfg = await db.rpc("sku_alerts_config");
    if (cfg.error) throw cfg.error;
    const { keepa_key, keepa_keys, secret } = cfg.data ?? {};
    const keys: string[] = Array.isArray(keepa_keys) && keepa_keys.length ? keepa_keys : keepa_key ? [keepa_key] : [];
    // who is calling
    const given = req.headers.get("x-pull-secret") ?? "";
    const envSecrets = [secret, Deno.env.get("INVENTORY_SECRET"), Deno.env.get("PULL_SECRET")].filter(Boolean);
    let ok = !!given && envSecrets.includes(given);
    if (!ok) {
      const tok = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (tok) {
        const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${tok}` } }, auth: { persistSession: false } });
        const m = await user.rpc("is_member");
        ok = !m.error && m.data === true;
      }
    }
    if (!ok) return json({ error: "Unauthorized" }, 401);

    const { file, job } = readBody(new Uint8Array(await req.arrayBuffer()));
    if (file) {
      let name = req.headers.get("x-file-name") ?? "";
      try { name = decodeURIComponent(name); } catch { /* keep as sent */ }
      return json(await ineligibleJob(db, file, name));
    }
    if (job !== "keepa") return json({ error: `job không hợp lệ: ${job}` }, 400);
    if (!keys.length) throw new Error("Chưa có Keepa API key trong Vault (keepa_api_key / keepa_api_keys)");
    return json(await keepaJob(db, keys));
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e) }, 500);
  }
});
