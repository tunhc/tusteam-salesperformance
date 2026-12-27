// Supabase Edge Function: uplift-monthly — learns the formula behind the expected units of a deal again (supabase_uplift_monthly.sql).
//
// POST (empty body): reads the last 26 months of daily sales, promo and Buy Box (uplift_history), finds the deals of the past in them, learns the
// formula (../_shared/uplift_engine.mjs), forecasts each of the last 12 months from the deals before it to say how right it is, and writes one row into
// uplift_models. The formula in use stays: a leader or manager changes it on Kế hoạch deal. Logged in ingest_runs ('uplift: monthly').
// Optional body {"dry": true}: the scores only, nothing is written.
//
// Auth (Verify JWT OFF): header x-pull-secret = Vault "uplift_monthly_secret" (pg_cron, uplift_monthly_enqueue()).
import { createClient } from "npm:@supabase/supabase-js@2";
import { learn } from "../_shared/uplift_engine.mjs";

const MONTHS = 26;   // 24 months of deals and the 60 days before the first one
const json = (body: unknown, status = 200) => Response.json(body, { status });
const pct = (v: number | null | undefined) => v == null ? "–" : Math.round(v * 100) + "%";

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: secret } = await db.rpc("uplift_monthly_secret");
  const given = req.headers.get("x-pull-secret") ?? "";
  if (!secret || given !== secret) return json({ error: "Unauthorized" }, 401);

  const log = (status: string, message: string, rows = 0) =>
    db.from("ingest_runs").insert({ source: "uplift: monthly", status, rows_loaded: rows, message: message.slice(0, 500) });
  const read = async (name: string, q: PromiseLike<{ data: any; error: any }>) => { const { data, error } = await q; if (error) throw new Error(`${name}: ${error.message}`); return data; };
  try {
    const dry = (await req.json().catch(() => ({})))?.dry === true;
    const now = new Date(), from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - MONTHS, 1)).toISOString().slice(0, 10);
    const [history, sets, events] = await Promise.all([
      read("uplift_history", db.rpc("uplift_history", { p_from: from })),
      read("uplift_factor_sets", db.from("uplift_factor_sets").select("type,discount,model_id").order("id", { ascending: false }).limit(1)),
      read("deal_events", db.from("deal_events").select("start_date,end_date").ilike("name", "%prime%")),
    ]);
    if (!sets[0]) throw new Error("uplift_factor_sets: no set");
    const used = sets[0].model_id == null ? null : await read("uplift_models", db.from("uplift_models").select("model,sales_to").eq("id", sets[0].model_id).single());
    const r = learn(history, sets[0], { prime: events.map((e: any) => [e.start_date, e.end_date]), inUse: used && { model: used.model, to: used.sales_to } });
    let id = null;
    if (!dry) id = (await read("uplift_models", db.from("uplift_models").insert({ sales_from: from, sales_to: history.to, deals: r.deals, skus: r.skus, model: r.model, scores: r.scores }).select("id").single())).id;
    const s: any = r.scores;
    await log("ok", `${dry ? "dry run" : "model " + id}; sales to ${history.to}; deals=${r.deals}; skus=${r.skus}; error ${pct(s.all?.error)} (two tables ${pct(s.tables?.error)})`, dry ? 0 : 1);
    return json({ ok: true, id, sales_to: history.to, deals: r.deals, skus: r.skus, scores: r.scores });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await log("error", msg);
    return json({ ok: false, error: msg }, 500);
  }
});
