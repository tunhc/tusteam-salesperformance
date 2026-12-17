#!/usr/bin/env node
// tools/market_backfill.mjs: one-time load of the Market tab tables (supabase_market_ingest.sql) from the local files.
//
//   node tools/market_backfill.mjs                    dry run: builds every row, checks it, prints counts. Writes nothing.
//   node tools/market_backfill.mjs --apply            writes to Supabase (upsert by primary key, safe to re-run)
//   --only market_asins,keepa_daily                   some tables only (market_lines must exist before market_asins)
//   --keepa-data DIR    output folder of tools/keepa_pull.mjs (default KEEPA_OUT, else <home>/Documents/keepa-data)
//   --local-data DIR    dashboard tables of the local tools (default <repo>/local-data)
//   --daily-from DATE   first day of keepa_daily (default 2023-01-01)
//
// Sources:
//   market_lines, market_asins  <keepa-data>/asins.csv (the ASIN list), <local-data>/market_asin_attrs.json (specs noted
//                               from the research folder), <local-data>/keepa_products.json (main sub-category of a line)
//   keepa_products              <local-data>/keepa_products.json, sub_ranks from <keepa-data>/raw/*.json.gz
//   keepa_daily                 <keepa-data>/daily.csv
//   keepa_deals                 <local-data>/keepa_deals.json
//   h10_asin_weekly             <local-data>/h10_asin_weekly.json (tools/h10_import.py): only the weeks the Market tab
//                               counts (units > 0, revenue > 0, not repeated on a variation sibling)
//   h10_asin_titles             the Helium 10 title of each ASIN of that file (once per ASIN)
// Keepa tables keep only the ASINs of the list.
//
// market_lines and market_asins are only seeded: a row that already exists is left as it is, so edits made in the
// dashboard survive a re-run. The other tables are overwritten row by row (keepa_deals keeps its hidden flag).
//
// --apply needs SUPABASE_SERVICE_ROLE_KEY, from the environment or from .env at the repo root. .env is gitignored:
// never commit it and never paste the key anywhere else. SUPABASE_URL defaults to the dashboard's project.
// One row per table goes to ingest_runs (source 'market: backfill <table>').

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import {fileURLToPath, pathToFileURL} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TABLES = ['market_lines', 'market_asins', 'keepa_products', 'keepa_daily', 'keepa_deals', 'h10_asin_weekly', 'h10_asin_titles'];
const PK = {market_lines: 'product_line', market_asins: 'product_line,asin', keepa_products: 'asin', keepa_daily: 'asin,day',
  keepa_deals: 'asin,type,start_utc', h10_asin_weekly: 'asin,week_start', h10_asin_titles: 'asin'};
const SEED_ONLY = new Set(['market_lines', 'market_asins']);
const BATCH = {keepa_daily: 2000};

// ---------------------------------------------------------------- small helpers
const isAsin = a => /^B0[A-Z0-9]{8}$/.test(a);
const nul = v => (v === '' || v === undefined || v === null ? null : v);
const num = v => { v = nul(v); if(v === null) return null; const x = typeof v === 'number' ? v : Number(v); return Number.isFinite(x) ? x : null; };
const int = v => { const x = num(v); return x === null ? null : Math.round(x); };
const bool = v => (v === true || v === 'true' ? true : v === false || v === 'false' ? false : null);
const txt = v => { v = nul(v); return v === null ? null : String(v).trim() || null; };
// Keepa tool times are UTC 'YYYY-MM-DD HH:MM' (or ISO already)
const utc = v => { v = txt(v); if(!v) return null; if(/Z$|[+-]\d\d:?\d\d$/.test(v)) return v; const s = v.replace(' ', 'T'); return (s.length === 16 ? s + ':00' : s) + 'Z'; };
const day = v => { v = txt(v); return v && /^\d{4}-\d\d-\d\d/.test(v) ? v.slice(0, 10) : null; };

// CSV with quotes ("a, b" and "" inside quotes); one record per line is enough for these files
export function csvLine(line){
  const out = []; let cur = '', q = false;
  for(let i = 0; i < line.length; i++){
    const c = line[i];
    if(q){ if(c === '"'){ if(line[i + 1] === '"'){ cur += '"'; i++; } else q = false; } else cur += c; }
    else if(c === '"') q = true; else if(c === ','){ out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}
function readCsv(file){
  const lines = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(l => l.length);
  const head = csvLine(lines[0]);
  return lines.slice(1).map(l => { const v = csvLine(l); return Object.fromEntries(head.map((h, i) => [h, v[i] ?? ''])); });
}
async function* streamCsv(file){
  const rl = readline.createInterface({input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity});
  let head = null;
  for await (let l of rl){ if(!l) continue; if(!head){ head = csvLine(l.replace(/^﻿/, '')); continue; } const v = csvLine(l); yield Object.fromEntries(head.map((h, i) => [h, v[i] ?? ''])); }
}
const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// ---------------------------------------------------------------- sources
export function sources(o = {}){
  const kd = path.resolve(o.keepaData || process.env.KEEPA_OUT || path.join(os.homedir(), 'Documents', 'keepa-data'));
  const ld = path.resolve(o.localData || path.join(ROOT, 'local-data'));
  return {kd, ld, dailyFrom: o.dailyFrom || '2023-01-01'};
}

// The ASIN list, the attrs and the products, loaded once
export function loadBase(src){
  const list = readCsv(path.join(src.kd, 'asins.csv')).map(r => ({...r, asin: String(r.asin).trim().toUpperCase(), product_line: String(r.product_line).trim()}));
  const attrs = fs.existsSync(path.join(src.ld, 'market_asin_attrs.json')) ? readJSON(path.join(src.ld, 'market_asin_attrs.json')) : [];
  const prods = readJSON(path.join(src.ld, 'keepa_products.json'));
  return {list, attrs, prods, listed: new Set(list.map(r => r.asin))};
}

// market_lines: every line of the list; main sub-category = the one most of its ASINs rank in
export function rowsLines(b){
  const sub = new Map(b.prods.map(p => [p.asin, txt(p.main_sub_category)]));
  const by = new Map();
  b.list.forEach(r => { if(!by.has(r.product_line)) by.set(r.product_line, new Map()); const s = sub.get(r.asin); if(s){ const m = by.get(r.product_line); m.set(s, (m.get(s) || 0) + 1); } });
  return [...by].sort((x, y) => x[0].localeCompare(y[0])).map(([line, m]) => ({product_line: line, spec_schema: null,
    main_sub_category: [...m].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]?.[0] ?? null, active: true, updated_by: 'backfill'}));
}

// market_asins: the list, with the specs noted from the research folder
export function rowsAsins(b, report = {}){
  const at = new Map(b.attrs.map(r => [r.product_line + '|' + String(r.asin).toUpperCase(), r]));
  const used = new Set();
  const rows = b.list.map(r => {
    const k = r.product_line + '|' + r.asin, a = at.get(k); if(a) used.add(k);
    return {product_line: r.product_line, asin: r.asin, role: txt(r.role), brand: txt(r.brand), sku: txt(r.sku), source: txt(r.source),
      fetch_mode: r.fetch === 'lite' ? 'lite' : 'full', active: true, attrs: a && a.attrs ? a.attrs : {}, ful: a ? txt(a.ful) : null, added_by: 'backfill'};
  });
  report.attrs_unmatched = [...at.keys()].filter(k => !used.has(k));
  return rows;
}

// sub_ranks of an ASIN from its raw Keepa product: {"<category id>": last rank}
function subRanks(src, asin){
  const f = path.join(src.kd, 'raw', asin + '.json.gz'); if(!fs.existsSync(f)) return null;
  try {
    const o = JSON.parse(zlib.gunzipSync(fs.readFileSync(f))), sr = o && o.product && o.product.salesRanks; if(!sr) return null;
    const out = {}; for(const [id, a] of Object.entries(sr)) if(Array.isArray(a) && a.length >= 2){ const v = a[a.length - 1]; if(v > 0) out[id] = v; }
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}

export function rowsProducts(src, b, report = {}){
  const out = []; report.skipped_not_listed = 0;
  for(const p of b.prods){
    if(!b.listed.has(p.asin)){ report.skipped_not_listed++; continue; }
    out.push({asin: p.asin, title: txt(p.title), brand: txt(p.brand), manufacturer: txt(p.manufacturer), model: txt(p.model), color: txt(p.color), size: txt(p.size),
      parent_asin: txt(p.parent_asin), variations: int(p.variations), image: txt(p.image), root_category: txt(p.root_category), bsr: int(p.bsr),
      main_sub_category_id: int(p.main_sub_category_id), main_sub_category: txt(p.main_sub_category), main_sub_rank: int(p.main_sub_rank), sub_ranks: subRanks(src, p.asin),
      buybox: num(p.buybox), buybox_seller: txt(p.buybox_seller), buybox_is_amazon: bool(p.buybox_is_amazon), buybox_is_fba: bool(p.buybox_is_fba),
      amazon: num(p.amazon), new: num(p.new), new_fba: num(p.new_fba), list_price: num(p.list_price), offers_new: int(p.offers_new),
      rating: num(p.rating), reviews: int(p.reviews), monthly_sold: int(p.monthly_sold),
      buybox_avg30: num(p.buybox_avg30), buybox_avg90: num(p.buybox_avg90), buybox_avg180: num(p.buybox_avg180), buybox_avg365: num(p.buybox_avg365),
      buybox_low365: num(p.buybox_low365), buybox_high365: num(p.buybox_high365), new_avg30: num(p.new_avg30), new_avg90: num(p.new_avg90),
      amazon_oos_pct30: num(p.amazon_oos_pct30), amazon_oos_pct90: num(p.amazon_oos_pct90),
      coupon_pct_now: num(p.coupon_pct_now), coupon_usd_now: num(p.coupon_usd_now), lightning_deal_now: num(p.lightning_deal_now),
      listed_since: utc(p.listed_since), tracking_since: utc(p.tracking_since), keepa_last_update: utc(p.keepa_last_update),
      last_price_change: utc(p.last_price_change), fetched_at: utc(p.fetched_at), last_daily_fetch: null, no_listing: !txt(p.title)});
  }
  return out;
}

// keepa_daily, streamed (about 765k rows)
export async function* rowsDaily(src, b, report = {}){
  report.skipped_not_listed = 0; report.skipped_before = 0;
  for await (const r of streamCsv(path.join(src.kd, 'daily.csv'))){
    if(!b.listed.has(r.asin)){ report.skipped_not_listed++; continue; }
    const d = day(r.date); if(!d || d < src.dailyFrom){ report.skipped_before++; continue; }
    // only the columns keepa_daily keeps (supabase_market_slim.sql)
    yield {asin: r.asin, day: d, buybox: num(r.buybox), amazon: num(r.amazon), new: num(r.new), bsr: int(r.bsr), sub_rank: int(r.sub_rank)};
  }
}

// keepa_deals: no hidden columns, so a re-run keeps what a PIC hid
export function rowsDeals(src, b, report = {}){
  report.skipped_not_listed = 0;
  return readJSON(path.join(src.ld, 'keepa_deals.json')).filter(r => (b.listed.has(r.asin) ? true : (report.skipped_not_listed++, false))).map(r => ({
    asin: r.asin, type: r.type, metric: txt(r.metric), start_utc: utc(r.start_utc), end_utc: utc(r.end_utc), hours: num(r.hours),
    ref_price: num(r.ref_price), deal_price: num(r.deal_price), drop_pct: num(r.drop_pct), coupon: txt(r.coupon)}));
}

export function rowsH10(src, b, report = {}){
  const rows = readJSON(path.join(src.ld, 'h10_asin_weekly.json'));
  report.not_listed = new Set(rows.filter(r => !b.listed.has(r.asin)).map(r => r.asin)).size;   // kept: sales of the line still count
  const out = rows.map(r => ({asin: r.asin, week_start: day(r.week_start), days: int(r.days) ?? 7, units: num(r.units) ?? 0, revenue: num(r.revenue) ?? 0,
    brand: txt(r.brand), dup_of: txt(r.dup_of), imported_at: utc(r.imported_at)}));
  // weeks the Market tab never reads (no sales, or the estimate repeated on a variation sibling) are not stored
  const kept = out.filter(r => r.units > 0 && r.revenue > 0 && !r.dup_of);
  report.skipped_unused = out.length - kept.length;
  return kept;
}

// h10_asin_titles: one title per ASIN (the greatest, as max(title) in SQL)
export function rowsH10Titles(src){
  const best = new Map();
  for(const r of readJSON(path.join(src.ld, 'h10_asin_weekly.json'))){
    const t = txt(r.title); if(!t) continue;
    const cur = best.get(r.asin); if(!cur || t > cur.title) best.set(r.asin, {asin: r.asin, title: t, imported_at: utc(r.imported_at)});
  }
  return [...best.values()];
}

// ---------------------------------------------------------------- checks
const ROLE = new Set(['Yes4All', 'competitor']), DEAL = new Set(['price_drop', 'lightning_deal', 'coupon']);
export function checker(table, ctx = {}){
  const keys = new Set(), errs = [], pk = PK[table].split(','), s = {rows: 0, dupes: 0, min: null, max: null};
  const bad = (r, why) => { if(errs.length < 20) errs.push(`${why}: ${JSON.stringify(r).slice(0, 160)}`); else errs.length === 20 && errs.push('…'); };
  const span = v => { if(!v) return; if(!s.min || v < s.min) s.min = v; if(!s.max || v > s.max) s.max = v; };
  return {
    add(r){
      s.rows++; const k = pk.map(c => r[c]).join('|'); if(keys.has(k)) s.dupes++; else keys.add(k);
      if(pk.some(c => r[c] == null || r[c] === '')) bad(r, 'missing key');
      if('asin' in r && !isAsin(r.asin)) bad(r, 'ASIN');
      if(table === 'market_asins'){ if(!ROLE.has(r.role)) bad(r, 'role'); if(ctx.lines && !ctx.lines.has(r.product_line)) bad(r, 'line'); }
      if(table === 'keepa_daily') span(r.day);
      if(table === 'keepa_deals'){ if(!DEAL.has(r.type)) bad(r, 'type'); if(isNaN(Date.parse(r.start_utc))) bad(r, 'start_utc'); span(r.start_utc); }
      if(table === 'h10_asin_weekly'){ if(!(r.units >= 0) || !(r.revenue >= 0)) bad(r, 'units / revenue'); span(r.week_start); }
    },
    done(){ if(s.dupes) errs.unshift(`${s.dupes} duplicate primary keys`); return {...s, errors: errs}; },
  };
}

// ---------------------------------------------------------------- Supabase (PostgREST)
function loadEnv(){
  const f = path.join(ROOT, '.env'); if(!fs.existsSync(f)) return;
  for(const l of fs.readFileSync(f, 'utf8').split(/\r?\n/)){
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if(m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
function rest(){
  const url = (process.env.SUPABASE_URL || 'https://zlksfonvnxqxdumwlysf.supabase.co').replace(/\/$/, ''), key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY missing: put it in .env at the repo root (gitignored) for --apply.');
  const h = {apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json'};
  async function post(table, rows, prefer, q = ''){
    for(let t = 1; ; t++){
      let res, body = '';
      try { res = await fetch(`${url}/rest/v1/${table}${q}`, {method: 'POST', headers: {...h, Prefer: prefer}, body: JSON.stringify(rows)}); body = res.ok ? '' : await res.text(); }
      catch(e){ if(t >= 4) throw e; await new Promise(r => setTimeout(r, 1500 * t)); continue; }
      if(res.ok) return;
      if(res.status >= 500 && t < 4){ await new Promise(r => setTimeout(r, 1500 * t)); continue; }
      throw new Error(`${table}: HTTP ${res.status} ${body.slice(0, 300)}`);
    }
  }
  return {
    upsert: (table, rows) => post(table, rows, `resolution=${SEED_ONLY.has(table) ? 'ignore' : 'merge'}-duplicates,return=minimal`, `?on_conflict=${PK[table]}`),
    log: (table, n, msg) => post('ingest_runs', [{source: 'market: backfill ' + table, status: 'ok', rows_in: n, rows_loaded: n, message: msg}], 'return=minimal'),
  };
}

// writes rows in batches, 4 requests at a time
function writer(api, table){
  const size = BATCH[table] || 1000, inflight = new Set(); let buf = [], sent = 0, err = null;
  const flush = async () => {
    if(!buf.length) return; const rows = buf; buf = [];
    const p = api.upsert(table, rows).then(() => { sent += rows.length; }, e => { err = err || e; }).finally(() => inflight.delete(p));
    inflight.add(p); if(inflight.size >= 4) await Promise.race(inflight);
    if(err) throw err;
  };
  return {
    async add(r){ buf.push(r); if(buf.length >= size) await flush(); },
    async close(){ await flush(); await Promise.all(inflight); if(err) throw err; return sent; },
  };
}

// ---------------------------------------------------------------- main
async function main(){
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : undefined; };
  const apply = args.includes('--apply'), only = opt('only') ? opt('only').split(',').map(s => s.trim()) : TABLES;
  const unknown = only.filter(t => !TABLES.includes(t)); if(unknown.length) throw new Error('unknown table: ' + unknown.join(', '));
  loadEnv();
  const src = sources({keepaData: opt('keepa-data'), localData: opt('local-data'), dailyFrom: opt('daily-from')});
  console.log(`${apply ? 'APPLY' : 'dry run (add --apply to write)'} · keepa-data ${src.kd} · local-data ${src.ld} · daily from ${src.dailyFrom}`);
  const api = apply ? rest() : null, b = loadBase(src);
  const lines = new Set(b.list.map(r => r.product_line));
  const rowsOf = (table, rep) => table === 'market_lines' ? rowsLines(b) : table === 'market_asins' ? rowsAsins(b, rep) : table === 'keepa_products' ? rowsProducts(src, b, rep)
    : table === 'keepa_daily' ? rowsDaily(src, b, rep) : table === 'keepa_deals' ? rowsDeals(src, b, rep)
    : table === 'h10_asin_titles' ? rowsH10Titles(src) : rowsH10(src, b, rep);
  for(const table of TABLES.filter(t => only.includes(t))){
    // 1) build and check every row; 2) only when nothing failed, build again and write
    let t0 = Date.now(), rep = {}, chk = checker(table, {lines}), bytes = 0;
    for await (const r of rowsOf(table, rep)){ chk.add(r); bytes += JSON.stringify(r).length; }
    const s = chk.done();
    const extra = Object.entries(rep).map(([k, v]) => `${k} ${Array.isArray(v) ? v.length + (v.length ? ' (' + v.slice(0, 3).join(', ') + ')' : '') : v}`).join(' · ');
    console.log(`${table.padEnd(16)} ${String(s.rows).padStart(7)} rows${s.min ? ` · ${s.min.slice(0, 10)} → ${s.max.slice(0, 10)}` : ''} · ~${(bytes / 1048576).toFixed(1)} MB JSON`
      + `${extra ? ' · ' + extra : ''} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    s.errors.forEach(e => console.log('   ! ' + e));
    if(s.errors.length){ console.log(`   ${table} not written: fix the rows above first.`); process.exitCode = 1; if(apply) break; continue; }
    if(!api) continue;
    t0 = Date.now(); const w = writer(api, table);
    for await (const r of rowsOf(table, {})) await w.add(r);
    const sent = await w.close();
    console.log(`   written ${sent} rows${SEED_ONLY.has(table) ? ' (existing rows left as they are)' : ''} · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await api.log(table, sent, `${s.rows} rows from local files${s.min ? `, ${s.min.slice(0, 10)} → ${s.max.slice(0, 10)}` : ''}`);
  }
}

if(process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch(e => { console.error(e.message || e); process.exit(1); });
