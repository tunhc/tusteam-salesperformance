import { createClient } from "npm:@supabase/supabase-js@2";
import { keepaRows } from "../_shared/keepa_rows.mjs";

const EDGE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(EDGE_URL, SERVICE_KEY, {auth:{persistSession:false}});
const BATCHES_PER_HOUR = 12;
const ASINS_PER_RUN = 90;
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
  if (!["cron", "hourly", "check", "dry_run", "sync"].includes(mode)) return json({error:"Unknown mode"}, 400);
  const hourly = mode === "hourly";
  const scheduled = hourly || mode === "cron";
  const hour = Number(req.headers.get("x-market-keepa-hour"));
  const stepHeader = req.headers.get("x-market-keepa-step");
  const step = Number(stepHeader);
  if (hourly && (hour !== Math.floor(Number(ts) / 3600) || stepHeader == null ||
      !Number.isInteger(step) || step < 0 || step >= BATCHES_PER_HOUR)) {
    return json({error:"Invalid scheduled batch"}, 400);
  }
  const asins = list ? [...new Set(list.split(","))] : null;
  if (scheduled || mode === "check") {
    if (asins) return json({error:"This mode does not accept an ASIN list"}, 400);
  } else if (!asins?.length || asins.length > 20 || asins.some(a => !/^B0[A-Z0-9]{8}$/.test(a))) {
    return json({error:"Supply 1–20 tracked ASINs"}, 400);
  }
  let config;
  try { config = await rpc("market_keepa_config"); } catch { return json({error:"Keepa configuration unavailable"}, 500); }
  const signedMessage = `market-keepa:${ts}:${mode}:${hourly ? `${hour}:${step}` : list}`;
  if (!await validSignature(config.signing_secret ?? "", signature, signedMessage)) {
    return json({error:"Unauthorized"}, 401);
  }
  // Minute-based hourly slots stay ahead of the old five-minute slots during rollout.
  const slot = hourly ? hour * 60 + step : scheduled ? Math.floor(Number(ts) / 300) : null;

  const keys = Array.isArray(config.keys) ? config.keys as string[] : [];
  const checked = await Promise.all(keys.map(async (key, i) => {
    const {status, data} = await keepaRequest("/token", key);
    return {slot:i + 1, key, status, left:Number(data?.tokensLeft ?? 0),
      refill:Math.max(0, Number(data?.refillRate ?? 0) - Number(data?.tokenFlowReduction ?? 0))};
  }));
  if (mode === "check") return json({keys:checked.map(({slot, status, left, refill}) => ({slot, status, left, refill}))});
  const quotas: KeyQuota[] = checked.filter(row => row.status === 200 && Number.isFinite(row.left));
  const batchShare = Math.floor(quotas.reduce((sum, row) => sum + row.refill, 0) * 60 / BATCHES_PER_HOUR);
  let budget = quotas.reduce((sum, row) => sum + Math.max(0, row.left), 0);
  if (scheduled) budget = Math.min(budget, batchShare);
  if (budget < 1) return json({status:"no_tokens", availableKeys:quotas.length});

  const run = crypto.randomUUID();
  const limit = Math.min(ASINS_PER_RUN, budget);
  let claimed = false, requested = 0, written = 0, dailyRows = 0, deals = 0, amazonOn = 0, tokens = 0, failures = 0;
  let status = "error";
  try {
    const result = await rpc("market_keepa_claim", {p_run:run, p_slot:slot, p_asins:asins, p_limit:limit});
    if (!result.claimed) return json({status:"already_running"});
    claimed = true;
    const candidates = result.candidates as Candidate[];
    requested = candidates.length;
    for (const groupMode of ["buybox", "rating", "price"] as const) {
      const queue = candidates.filter(row => row.mode === groupMode);
      const perAsin = cost[groupMode];
      while (queue.length && budget >= perAsin) {
        const quota = quotas.reduce<KeyQuota | null>((best, q) => !best || q.left > best.left ? q : best, null);
        if (!quota || quota.left < perAsin) break;
        const count = Math.min(queue.length, REQUEST_ASINS, Math.floor(quota.left / perAsin), Math.floor(budget / perAsin));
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
        const dealScope = rows.flatMap(r => (r.dealScope ? [r.dealScope] : []));
        const amazonDeals = rows.flatMap(r => (r.amazonDeal ? [r.amazonDeal] : []));
        if (rows.length && mode !== "dry_run") {
          await rpc("market_keepa_apply", {p_run:run, p_products:rows.map(r => r.product), p_daily:daily, p_deals:episodes,
            p_deal_scope:dealScope, p_amazon_deals:amazonDeals});
        }
        written += rows.length;
        dailyRows += daily.length;
        deals += episodes.length;
        amazonOn += amazonDeals.filter(d => d.deal).length;
      }
    }
    status = failures || written < requested ? "partial" : requested ? "ok" : "skipped";
    return json({status, mode, ...(hourly ? {hour, step} : {}), requested, processed:written, dailyRows, deals, amazonDeals:amazonOn, tokens, failures});
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Keepa batch failed");
    return json({status, requested, processed:written, dailyRows, deals, tokens, failures}, 500);
  } finally {
    if (claimed) {
      try {
        await rpc("market_keepa_finish", {p_run:run, p_status:mode === "dry_run" && status !== "error" ? "dry_run" : status,
          p_requested:requested, p_written:mode === "dry_run" ? 0 : written,
          p_message:`mode=${mode}; ${hourly ? `hour=${hour}; step=${step + 1}; ` : ""}processed=${written}; daily=${dailyRows}; deals=${deals}; amazon_deals=${amazonOn}; tokens=${tokens}; failures=${failures}`});
        // A partial batch that still wrote rows (a Keepa hiccup on one request) keeps the hour going;
        // nothing written means Keepa is down or out of tokens, so the hour stops there.
        const progressed = status === "ok" || (status === "partial" && written > 0);
        if (hourly && progressed && requested === limit && step + 1 < BATCHES_PER_HOUR) {
          try { await rpc("market_keepa_enqueue_hour", {p_hour:hour, p_step:step + 1}); }
          catch { console.error("Could not enqueue the next Keepa hourly batch"); }
        }
      } catch { console.error("Keepa run logging failed"); }
    }
  }
});
