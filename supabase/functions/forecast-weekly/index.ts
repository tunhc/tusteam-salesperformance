// Supabase Edge Function: forecast-weekly — the weekly rolling forecast of every SKU (supabase_forecast_weekly.sql).
//
// POST (empty body): reads the last 78 complete weeks (Sunday–Saturday, US Pacific) of sales_daily per SKU of the
// table skus, runs the engine (../_shared/forecast_engine.mjs: cleaning, 7 models, backtest, score = WAPE + |Bias|
// + 0.1 × MAPE) and upserts one row per SKU into forecast_weekly for the run week (the Sunday after the last
// complete week). Running it again the same week replaces that week's rows. Logged in ingest_runs ('forecast: weekly').
// Optional body {"run_week": "YYYY-MM-DD"} (a Sunday) re-runs a past week from the sales before it.
//
// Auth (Verify JWT OFF): header x-pull-secret = Vault "forecast_weekly_secret" (pg_cron, forecast_weekly_enqueue()).
import { createClient } from "npm:@supabase/supabase-js@2";
import { forecastSeries } from "../_shared/forecast_engine.mjs";

const WEEKS = 78, HORIZON = 20, DAY = 864e5;
const json = (body: unknown, status = 200) => Response.json(body, { status });
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addD = (s: string, n: number) => iso(Date.parse(s + "T00:00:00Z") + n * DAY);
const sunday = (s: string) => addD(s, -new Date(s + "T00:00:00Z").getUTCDay());
const usToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const r3 = (v: number | null) => v == null ? null : Math.round(v * 1000) / 1000;

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: secret } = await db.rpc("forecast_weekly_secret");
  const given = req.headers.get("x-pull-secret") ?? "";
  if (!secret || given !== secret) return json({ error: "Unauthorized" }, 401);

  const log = (status: string, message: string, rows = 0) =>
    db.from("ingest_runs").insert({ source: "forecast: weekly", status, rows_loaded: rows, message: message.slice(0, 500) });
  try {
    const body = await req.json().catch(() => ({}));
    const runWeek = /^\d{4}-\d{2}-\d{2}$/.test(body?.run_week ?? "") ? sunday(body.run_week) : sunday(usToday());
    const salesTo = addD(runWeek, -1), from = addD(runWeek, -WEEKS * 7);
    const weeks: string[] = []; for (let w = from; w < runWeek; w = addD(w, 7)) weeks.push(w);
    const idx = new Map(weeks.map((w, i) => [w, i]));

    const { data: skus, error: e1 } = await db.from("skus").select("sku").limit(100000);
    if (e1) throw new Error("skus: " + e1.message);
    // weekly units, 13 weeks per request (the RPC returns at most the server's row cap per call)
    const by = new Map<string, number[]>();
    for (let a = from; a <= salesTo; a = addD(a, 13 * 7)) {
      const b = addD(a, 13 * 7 - 1) < salesTo ? addD(a, 13 * 7 - 1) : salesTo;
      for (let off = 0; ; off += 1000) {
        const { data, error } = await db.rpc("sales_trend_by_sku", { p_from: a, p_to: b, p_grain: "week", p_skus: null }).range(off, off + 999);
        if (error) throw new Error("sales_trend_by_sku: " + error.message);
        for (const r of data ?? []) {
          const i = idx.get(String(r.period).slice(0, 10)); if (i == null) continue;
          if (!by.has(r.sku)) by.set(r.sku, Array(weeks.length).fill(0));
          by.get(r.sku)![i] += +r.units || 0;
        }
        if (!data || data.length < 1000) break;
      }
    }
    const { data: mx } = await db.from("sales_daily").select("date").lte("date", salesTo).order("date", { ascending: false }).limit(1);
    const lastSale = mx?.[0]?.date ?? null;

    const rows = [];
    for (const { sku } of skus ?? []) {
      const y = by.get(sku); if (!y || !y.some((v) => v > 0)) continue;   // never sold in 78 weeks: nothing to forecast
      const f = forecastSeries(y, HORIZON);
      const scores = Object.fromEntries(Object.entries(f.scores).map(([m, s]: [string, any]) => [m, { wape: r3(s.wape), mape: r3(s.mape), bias: r3(s.bias), score: r3(s.score) }]));
      rows.push({ run_week: runWeek, sku, sales_to: salesTo, model: f.model, wape: r3(f.wape), mape: r3(f.mape), bias: r3(f.bias), score: r3(f.score),
        fc: f.fc.map((v: number) => Math.round(v * 100) / 100), scores, n_cens: f.nCens, n_spike: f.nSpike, created_at: new Date().toISOString() });
    }
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await db.from("forecast_weekly").upsert(rows.slice(i, i + 500), { onConflict: "run_week,sku" });
      if (error) throw new Error("forecast_weekly: " + error.message);
    }
    const mix: Record<string, number> = {}; rows.forEach((r) => mix[r.model] = (mix[r.model] || 0) + 1);
    const note = lastSale && lastSale < salesTo ? `; sales only through ${lastSale}` : "";
    await log(note ? "partial" : "ok", `run_week=${runWeek}; skus=${rows.length}; ` + Object.entries(mix).map(([m, n]) => `${m} ${n}`).join(", ") + note, rows.length);
    return json({ ok: true, run_week: runWeek, sales_to: salesTo, skus: rows.length, mix, last_sale: lastSale });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await log("error", msg);
    return json({ ok: false, error: msg }, 500);
  }
});
