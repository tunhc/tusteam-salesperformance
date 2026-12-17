import { createClient } from "npm:@supabase/supabase-js@2";
import { keepaRows } from "../_shared/keepa_rows.mjs";

const EDGE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(EDGE_URL, SERVICE_KEY, {auth:{persistSession:false}});
const INTERVAL_MINUTES = 5;
const ASINS_PER_RUN = 90;
const RESERVE_PER_KEY = 15;
const REQUEST_ASINS = 25;
const encoder = new TextEncoder();
const json = (body: object, status = 200) => Response.json(body, {status});
const cost = {price:1, rating:2, buybox:4};
type Mode = keyof typeof cost;
type Candidate = {asin:string; own:boolean; mode:Mode};
type KeyQuota = {key:string; left:number; refill:number};
type KeepaProduct = {asin:string; [field:string]:unknown};

async function rpc(name: string, args = {}) {
  const {data, error} = await db.rpc(name, args);
  if (error) throw new Error(`${name} failed (${error.code || "database"})`);
  return data;
}

function hex(value: string) {
  return Uint8Array.from(value.match(/../g) ?? [], pair => parseInt(pair, 16));
}

async function validSignature(secret: string, signature: string, message: string) {
  if (!/^[a-f0-9]{64}$/.test(secret)) return false;
  const key = await crypto.subtle.importKey("raw", hex(secret), {name:"HMAC", hash:"SHA-256"}, false, ["verify"]);
  return await crypto.subtle.verify("HMAC", key, hex(signature), encoder.encode(message));
}

async function keepaRequest(path: string, key: string, params = {}) {
  const url = new URL(path, "https://api.keepa.com");
  url.searchParams.set("key", key);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
  try {
    const response = await fetch(url, {signal:AbortSignal.timeout(12000)});
    const status = response.status;
    // Never log the request URL, provider response text, or exception.
    return {status, data:response.ok ? await response.json() : null};
  } catch {
    return {status:0, data:null};
  }
}

Deno.serve(async req => {
  if (req.method !== "POST") return json({error:"Method not allowed"}, 405);
  const ts = req.headers.get("x-market-keepa-ts") ?? "";
  const signature = req.headers.get("x-market-keepa-signature") ?? "";
  if (!/^\d{10}$/.test(ts) || !/^[a-f0-9]{64}$/.test(signature) || Math.abs(Date.now() / 1000 - Number(ts)) > 120) {
    return json({error:"Unauthorized"}, 401);
  }
  const mode = req.headers.get("x-market-keepa-mode") ?? "cron";
  const list = req.headers.get("x-market-keepa-asins") ?? "";
  if (!["cron", "check", "dry_run", "sync"].includes(mode)) return json({error:"Unknown mode"}, 400);
  const asins = list ? [...new Set(list.split(","))] : null;
  if (mode === "cron" || mode === "check") {
    if (asins) return json({error:"This mode does not accept an ASIN list"}, 400);
  } else if (!asins?.length || asins.length > 20 || asins.some(a => !/^B0[A-Z0-9]{8}$/.test(a))) {
    return json({error:"Supply 1–20 tracked ASINs"}, 400);
  }
  let config;
  try { config = await rpc("market_keepa_config"); } catch { return json({error:"Keepa configuration unavailable"}, 500); }
  if (!await validSignature(config.signing_secret ?? "", signature, `market-keepa:${ts}:${mode}:${list}`)) {
    return json({error:"Unauthorized"}, 401);
  }
  const manual = mode !== "cron";
  const slot = manual ? null : Math.floor(Number(ts) / (INTERVAL_MINUTES * 60));

  const keys = Array.isArray(config.keys) ? config.keys as string[] : [];
  const checked = await Promise.all(keys.map(async (key, i) => {
    const {status, data} = await keepaRequest("/token", key);
    return {slot:i + 1, key, status, left:Number(data?.tokensLeft ?? 0),
      refill:Math.max(0, Number(data?.refillRate ?? 0) - Number(data?.tokenFlowReduction ?? 0))};
  }));
  if (mode === "check") return json({keys:checked.map(({slot, status, left, refill}) => ({slot, status, left, refill}))});
  const quotas: KeyQuota[] = checked.filter(row => row.status === 200 && Number.isFinite(row.left));
  const reserve = manual ? 0 : RESERVE_PER_KEY;
  const hourlyShare = Math.floor(quotas.reduce((sum, row) => sum + row.refill, 0) * INTERVAL_MINUTES);
  let budget = quotas.reduce((sum, row) => sum + Math.max(0, row.left - reserve), 0);
  if (!manual) budget = Math.min(budget, hourlyShare);
  if (budget < 1) return json({status:"no_tokens", availableKeys:quotas.length});

  const run = crypto.randomUUID();
  let claimed = false, requested = 0, written = 0, dailyRows = 0, deals = 0, tokens = 0, failures = 0;
  let status = "error";
  try {
    const result = await rpc("market_keepa_claim", {p_run:run, p_slot:slot, p_asins:asins, p_limit:Math.min(ASINS_PER_RUN, budget)});
    if (!result.claimed) return json({status:"already_running"});
    claimed = true;
    const candidates = result.candidates as Candidate[];
    requested = candidates.length;
    for (const groupMode of ["buybox", "rating", "price"] as const) {
      const queue = candidates.filter(row => row.mode === groupMode);
      const perAsin = cost[groupMode];
      while (queue.length && budget >= perAsin) {
        const quota = quotas.reduce<KeyQuota | null>((best, q) => !best || q.left > best.left ? q : best, null);
        if (!quota || quota.left - reserve < perAsin) break;
        const count = Math.min(queue.length, REQUEST_ASINS, Math.floor((quota.left - reserve) / perAsin), Math.floor(budget / perAsin));
        const batch = queue.slice(0, count);
        const {data} = await keepaRequest("/product", quota.key, {
          domain:1, history:1, days:65, stats:365, asin:batch.map(row => row.asin).join(","),
          ...(groupMode !== "price" ? {rating:1} : {}),
          ...(groupMode === "buybox" ? {buybox:1} : {}),
        });
        if (!data) { quota.left = 0; failures++; continue; }
        const spent = Number(data.tokensConsumed ?? count * perAsin);
        quota.left = Number(data.tokensLeft ?? quota.left - spent);
        budget -= spent;
        tokens += spent;
        queue.splice(0, count);
        const productsByAsin = new Map<string, KeepaProduct>();
        const products: unknown[] = Array.isArray(data.products) ? data.products : [];
        for (const value of products) {
          const p = value as KeepaProduct | null;
          if (typeof p?.asin === "string") productsByAsin.set(p.asin, p);
        }
        const rows = batch.flatMap(row => {
          const product = productsByAsin.get(row.asin);
          return product ? [keepaRows(product, groupMode, Date.now(), !row.own)] : [];
        });
        failures += batch.length - rows.length;
        const daily = rows.flatMap(r => r.daily), episodes = rows.flatMap(r => r.deals);
        if (rows.length && mode !== "dry_run") {
          await rpc("market_keepa_apply", {p_run:run, p_products:rows.map(r => r.product), p_daily:daily, p_deals:episodes});
        }
        written += rows.length;
        dailyRows += daily.length;
        deals += episodes.length;
      }
    }
    status = failures || written < requested ? "partial" : requested ? "ok" : "skipped";
    return json({status, mode, requested, processed:written, dailyRows, deals, tokens, failures});
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Keepa batch failed");
    return json({status, requested, processed:written, dailyRows, deals, tokens, failures}, 500);
  } finally {
    if (claimed) {
      try {
        await rpc("market_keepa_finish", {p_run:run, p_status:mode === "dry_run" && status !== "error" ? "dry_run" : status,
          p_requested:requested, p_written:mode === "dry_run" ? 0 : written,
          p_message:`mode=${mode}; processed=${written}; daily=${dailyRows}; deals=${deals}; tokens=${tokens}; failures=${failures}`});
      } catch { console.error("Keepa run logging failed"); }
    }
  }
});
