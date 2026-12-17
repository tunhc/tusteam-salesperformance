#!/usr/bin/env node
// Keepa puller: the full Keepa history of a list of ASINs, saved on this machine (nothing goes to Supabase).
//
//   node tools/keepa_pull.mjs                     fetch every ASIN of the list, then build the CSVs
//   node tools/keepa_pull.mjs --build-only        rebuild the CSVs from the saved raw files (no tokens)
//   node tools/keepa_pull.mjs --asins B0X,B0Y     fetch only these ASINs (the build still covers every saved ASIN)
//
// Options
//   --out DIR            output folder (default: KEEPA_OUT, else <home>/Documents/keepa-data)
//   --list FILE          ASIN list, CSV with a column asin and optional product_line, role, brand, sku
//                        (default: <out>/asins.csv; one ASIN may appear on several rows, e.g. in two lines)
//   --fresh HOURS        skip ASINs fetched less than HOURS ago (default 20; 0 refetches everything).
//                        This is also how an interrupted run resumes.
//   --offers             also fetch live offers and stock (about +6 tokens per ASIN)
//   --lite               fetch without Buy Box and rating history (1 token per ASIN, 100 per call): prices, BSR and
//                        monthly sold only. ASINs the list marks fetch=lite (column fetch) are always fetched this way.
//   --daily-from DATE    first day of daily.csv and deals.csv (default 2023-01-01)
//   --deal-pct N         a price at least N% under its 30-day median counts as a deal (default 10)
//   --deal-hours N       ... for at least N hours (default 2); drops less than 6 hours apart are one deal
//   --dash DIR           also write the dashboard tables there (default: <repo>/local-data, gitignored; "none" = skip)
//
// Keys: KEEPA_API_KEYS (comma-separated) from the environment or from .env at the repo root. .env is in
// .gitignore: never commit a key. Each call goes to the key with the most tokens left; when none has enough,
// the script waits for the refill (5 tokens / minute per key on the current plan).
// Cost seen: 3 tokens per ASIN (1 + Buy Box 2), up to +1 when Keepa refreshes the rating history. The length
// of the history does not change the cost, so every call takes all of it.
//
// Output (<out>)
//   raw/<ASIN>.json.gz          the Keepa product object as returned, the source of every file below
//   raw/_index.json             ASIN → time of the last fetch
//   products.csv                one row per ASIN: list info, title, brand, current prices, Buy Box holder, BSR,
//                               main sub-category rank, monthly sold, rating, 30 / 90 / 180 / 365-day stats
//   history.csv                 one row per ASIN × metric × change (UTC), all the history Keepa has
//   daily.csv                   one row per ASIN × US Pacific day from --daily-from: last / low / high of each
//                               metric, the last value carried forward on days without a change
//   deals.csv                   price drops, lightning deals and coupons since --daily-from, with start and end
//   categories.csv              category id → name
//   snapshots/products_<day>.csv  products.csv of each run
//   runs.csv, pull.log          one row per run (ASINs, tokens, keys by their last 4 characters) and the log
//
// Dashboard tables (--dash): the rows the Market tab reads, shaped like the Supabase tables they will become
// (same names and columns): keepa_products.json, keepa_deals.json, keepa_daily/<ASIN>.json, keepa_monthly.json, keepa_meta.json.
// keepa_monthly (also monthly.csv): one row per ASIN × complete month from 2023-09 with units = mean of "bought in past
// month" over the days (0 when Amazon shows none), price = mean Buy Box (else New, else Amazon), rev = units × price.
// They are business data: the folder is gitignored and must never be committed.
//
// Units: prices in USD (empty = no offer at that moment), ranks as numbers, rating in stars (0–5),
// monthly_sold = Amazon's "bought in past month" (a lower bound: 50+, 100+, …, 1K+, …).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = n => argv.includes('--' + n);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };

(function loadEnv(){
  const f = path.join(ROOT, '.env'); if(!fs.existsSync(f)) return;
  for(const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)){
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if(m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
})();

const OUT = path.resolve(opt('out', process.env.KEEPA_OUT || path.join(os.homedir(), 'Documents', 'keepa-data')));
const LIST = path.resolve(opt('list', path.join(OUT, 'asins.csv')));
const RAW = path.join(OUT, 'raw'), INDEX = path.join(RAW, '_index.json'), CATS = path.join(OUT, 'categories.json');
const FRESH_H = +opt('fresh', 20), OFFERS = flag('offers'), BUILD_ONLY = flag('build-only'), LITE = flag('lite');
const MONTHLY_FROM = '2023-09-01';   // first complete month of Amazon's "bought in past month" in Keepa
const DAILY_FROM = opt('daily-from', '2023-01-01'), DEAL_PCT = +opt('deal-pct', 10), DEAL_H = +opt('deal-hours', 2), DEAL_GAP_H = 6;
const DASH = opt('dash', path.join(ROOT, 'local-data')) === 'none' ? null : path.resolve(opt('dash', path.join(ROOT, 'local-data')));
const KEYS = (process.env.KEEPA_API_KEYS || process.env.KEEPA_API_KEY || '').split(',').map(s => s.trim()).filter(Boolean);
const AMAZON_SELLER = 'ATVPDKIKX0DER';

fs.mkdirSync(RAW, {recursive: true});
const logFile = path.join(OUT, 'pull.log');
const log = s => { const line = `${new Date().toISOString().slice(0, 19).replace('T', ' ')}  ${s}`; console.log(line); fs.appendFileSync(logFile, line + '\n'); };
const die = s => { log('ERROR ' + s); process.exit(1); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mask = k => '…' + k.slice(-4);
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJSON = (f, o) => { fs.writeFileSync(f + '.tmp', JSON.stringify(o)); fs.renameSync(f + '.tmp', f); };

// ---------------------------------------------------------------- ASIN list
function parseCSV(text){
  const rows = []; let row = [], f = '', q = false; text = text.replace(/^﻿/, '');
  for(let i = 0; i < text.length; i++){
    const c = text[i];
    if(q){ if(c === '"'){ if(text[i + 1] === '"'){ f += '"'; i++; } else q = false; } else f += c; }
    else if(c === '"') q = true;
    else if(c === ','){ row.push(f); f = ''; }
    else if(c === '\n' || c === '\r'){ if(c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if(f !== '' || row.length){ row.push(f); rows.push(row); }
  const [h, ...rest] = rows.filter(r => r.some(x => x !== ''));
  if(!h) return [];
  return rest.map(r => Object.fromEntries(h.map((k, i) => [k.trim().toLowerCase(), (r[i] ?? '').trim()])));
}
function loadList(){
  const by = new Map(); if(!fs.existsSync(LIST)) return by;
  for(const r of parseCSV(fs.readFileSync(LIST, 'utf8'))){
    const a = (r.asin || '').toUpperCase(); if(!/^[A-Z0-9]{10}$/.test(a)) continue;
    const e = by.get(a) || {asin: a, lines: new Set(), roles: new Set(), skus: new Set(), brands: new Set(), lite: true};
    if(r.product_line) e.lines.add(r.product_line); if(r.role) e.roles.add(r.role); if(r.sku) e.skus.add(r.sku); if(r.brand) e.brands.add(r.brand);
    if(r.fetch !== 'lite') e.lite = false;   // lite only when every row of the ASIN says so
    by.set(a, e);
  }
  return by;
}

// ---------------------------------------------------------------- Keepa calls and tokens
async function keepa(ep, key, params){
  const url = `https://api.keepa.com/${ep}?key=${encodeURIComponent(key)}&` + new URLSearchParams(params);
  for(let attempt = 0; ; attempt++){
    let r, j;
    try { r = await fetch(url); j = await r.json(); }
    catch(e){ if(attempt >= 4) throw new Error(`${ep}: ${e.message}`); await sleep(5000 * (attempt + 1)); continue; }   // never log the URL: it holds the key
    if(r.status === 429){ const w = Math.max(5000, (j && j.refillIn) || 60000); log(`  ${mask(key)}: out of tokens, waiting ${Math.round(w / 1000)}s`); await sleep(w + 1000); continue; }
    if(!r.ok){
      const msg = j && j.error ? JSON.stringify(j.error).slice(0, 200) : 'HTTP ' + r.status;
      if(r.status >= 500 && attempt < 4){ await sleep(10000 * (attempt + 1)); continue; }
      throw new Error(`${ep} (${mask(key)}): ${msg}`);
    }
    return j;
  }
}
const tokens = new Map();   // key → {left, rate}
async function tokenStatus(key){ const j = await keepa('token', key, {}); tokens.set(key, {left: j.tokensLeft, rate: j.refillRate || 5}); }
async function pickKey(need){
  for(;;){
    for(const k of KEYS) await tokenStatus(k);   // free call
    const best = KEYS.map(k => ({k, ...tokens.get(k)})).sort((a, b) => b.left - a.left)[0];
    if(best.left >= need) return best;
    const mins = Math.min(...KEYS.map(k => { const s = tokens.get(k); return Math.max(0, need - s.left) / s.rate; }));
    const ms = Math.max(30000, Math.ceil(mins) * 60000);
    log(`  waiting ${(ms / 60000).toFixed(1)} min for tokens (most left: ${best.left} on ${mask(best.k)}, need ${need})`);
    await sleep(ms);
  }
}

async function fetchAll(asins, lite){
  const idx = readJSON(INDEX, {}), now = Date.now();
  const todo = asins.filter(a => !(FRESH_H > 0 && idx[a] && now - Date.parse(idx[a]) < FRESH_H * 36e5));
  log(`fetch: ${asins.length} ASIN${lite ? ' (lite: no Buy Box, no rating)' : ''}, ${asins.length - todo.length} fetched in the last ${FRESH_H}h (skipped), ${todo.length} to fetch · keys ${KEYS.map(mask).join(', ')}${OFFERS && !lite ? ' · with offers' : ''}`);
  const offers = OFFERS && !lite, BATCH = lite ? 100 : offers ? 5 : 10;
  let used = 0, done = 0, costPer = lite ? 1 : offers ? 10 : 4;
  const missing = [], usedBy = {}, t0 = Date.now();
  for(let i = 0; i < todo.length;){
    const {k, left} = await pickKey(Math.ceil(costPer));
    const n = Math.max(1, Math.min(BATCH, todo.length - i, Math.floor(left / costPer)));
    const batch = todo.slice(i, i + n);
    const params = lite ? {domain: 1, stats: 365, history: 1} : {domain: 1, stats: 365, buybox: 1, rating: 1, history: 1, ...(offers ? {offers: 20, stock: 1} : {})};
    const j = await keepa('product', k, {...params, asin: batch.join(',')});
    tokens.set(k, {left: j.tokensLeft, rate: j.refillRate || 5});
    used += j.tokensConsumed || 0; usedBy[mask(k)] = (usedBy[mask(k)] || 0) + (j.tokensConsumed || 0);
    const got = new Set(), at = new Date().toISOString();
    for(const p of j.products || []){
      if(!p || !p.asin) continue;
      got.add(p.asin);
      if(!p.title && !p.csv) missing.push(p.asin);
      fs.writeFileSync(path.join(RAW, p.asin + '.json.gz'), zlib.gzipSync(JSON.stringify({fetched_at: at, params, product: p})));
      idx[p.asin] = at;
    }
    batch.filter(a => !got.has(a)).forEach(a => missing.push(a));
    writeJSON(INDEX, idx);
    i += n; done += n; costPer = Math.max(1, used / done) + .5;
    const perMin = done / Math.max(.1, (Date.now() - t0) / 60000);
    log(`  [${i}/${todo.length}] ${n} ASIN, ${j.tokensConsumed} tokens on ${mask(k)} (left ${j.tokensLeft}) · about ${Math.round((todo.length - i) / perMin)} min to go`);
  }
  return {requested: asins.length, fetched: done, skipped: asins.length - todo.length, missing, used, usedBy};
}

// category names: from each product's category tree, the rest looked up once and cached
async function fetchCategories(){
  const cache = readJSON(CATS, {}), ids = new Set();
  for(const p of eachRaw()){
    (p.categoryTree || []).forEach(c => { if(c && c.catId && !cache[c.catId]) cache[c.catId] = c.name; });
    Object.keys(p.salesRanks || {}).forEach(id => ids.add(String(id)));
    if(p.rootCategory) ids.add(String(p.rootCategory));
  }
  const miss = [...ids].filter(id => !cache[id]);
  let used = 0;
  for(let i = 0; i < miss.length; i += 10){
    const chunk = miss.slice(i, i + 10), {k} = await pickKey(2);
    const j = await keepa('category', k, {domain: 1, category: chunk.join(','), parents: 0});
    used += j.tokensConsumed || 0;
    for(const [id, c] of Object.entries(j.categories || {})) if(c && c.name) cache[id] = c.name;
    chunk.forEach(id => { if(!cache[id]) cache[id] = ''; });
  }
  writeJSON(CATS, cache);
  if(miss.length) log(`categories: looked up ${miss.length} names, ${used} tokens`);
  return used;
}

// ---------------------------------------------------------------- parsing
const kt = t => (t + 21564000) * 60000;                                   // Keepa minutes → epoch ms
const usd = v => v == null || v < 0 ? null : v / 100;
const posNum = v => v == null || v < 0 ? null : v;
// csv index → [metric, value parser, step (3 = price + shipping)]
const CSV_TYPES = {
  0: ['amazon', usd], 1: ['new', usd], 2: ['used', usd], 3: ['bsr', posNum], 4: ['list_price', usd],
  7: ['new_fbm', usd, 3], 8: ['lightning_deal', usd], 9: ['warehouse', usd], 10: ['new_fba', usd],
  11: ['offers_new', posNum], 12: ['offers_used', posNum], 16: ['rating', v => v == null || v < 0 ? null : v / 10],
  17: ['reviews', posNum], 18: ['buybox', usd, 3],
};
function* eachRaw(){
  for(const f of fs.readdirSync(RAW).filter(f => f.endsWith('.json.gz')).sort()){
    let o; try { o = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(RAW, f)))); } catch(e){ log(`skip ${f}: ${e.message}`); continue; }
    if(o && o.product){ o.product._fetched_at = o.fetched_at; yield o.product; }
  }
}
// every history of a product as Map metric → [{t, v}] sorted by time
function seriesOf(p){
  const S = new Map(), put = (m, t, v) => { if(!S.has(m)) S.set(m, []); S.get(m).push({t, v}); };
  for(const [i, [m, fn, step = 2]] of Object.entries(CSV_TYPES)){
    const a = p.csv && p.csv[i]; if(!Array.isArray(a)) continue;
    for(let k = 0; k + step - 1 < a.length; k += step){
      const raw = step === 3 ? (a[k + 1] < 0 ? a[k + 1] : a[k + 1] + Math.max(0, a[k + 2])) : a[k + 1];
      put(m, kt(a[k]), fn(raw));
    }
  }
  for(const [id, a] of Object.entries(p.salesRanks || {})){
    if(String(id) === String(p.salesRankReference) && S.has('bsr')) continue;
    for(let k = 0; k + 1 < a.length; k += 2) put('sub_rank:' + id, kt(a[k]), posNum(a[k + 1]));
  }
  const ms = p.monthlySoldHistory; if(Array.isArray(ms)) for(let k = 0; k + 1 < ms.length; k += 2) put('monthly_sold', kt(ms[k]), posNum(ms[k + 1]));
  const ch = p.couponHistory;
  if(Array.isArray(ch)) for(let k = 0; k + 2 < ch.length; k += 3){
    const v = ch[k + 1], t = kt(ch[k]);   // one-time coupon: negative = percent off, positive = cents off, 0 = none
    put('coupon_pct', t, v < 0 ? -v : 0); put('coupon_usd', t, v > 0 ? v / 100 : 0);
  }
  const bs = p.buyBoxSellerIdHistory;
  if(Array.isArray(bs)) for(let k = 0; k + 1 < bs.length; k += 2){ const id = String(bs[k + 1]); put('buybox_seller', kt(+bs[k]), id === '-1' || id === '-2' ? null : id); }
  for(const a of S.values()) a.sort((x, y) => x.t - y.t);
  return S;
}
const last = a => a && a.length ? a[a.length - 1].v : null;
// the sub-category the product is ranked in most over the last 365 days
function mainSub(S){
  const since = Date.now() - 365 * 864e5;
  return [...S.keys()].filter(m => m.startsWith('sub_rank:')).map(m => ({m, n: S.get(m).filter(x => x.t >= since && x.v != null).length, t: S.get(m).at(-1).t}))
    .sort((a, b) => b.n - a.n || b.t - a.t)[0]?.m || null;
}

// US Pacific day of an instant (cached by hour)
const ptFmt = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'});
const dayCache = new Map();
const ptDay = ms => { const h = Math.floor(ms / 36e5); let d = dayCache.get(h); if(!d){ d = ptFmt.format(new Date(h * 36e5)); dayCache.set(h, d); } return d; };
function dayRange(from, to){ const out = []; for(let t = Date.parse(from + 'T12:00:00Z'), e = Date.parse(to + 'T12:00:00Z'); t <= e; t += 864e5) out.push(new Date(t).toISOString().slice(0, 10)); return out; }
// per day: value at the end of the day, lowest and highest value during the day (the carried value included)
function dailyOf(a, days){
  const res = new Array(days.length); let j = 0, cur = null;
  if(!a) return res.fill({last: null, lo: null, hi: null});
  while(j < a.length && ptDay(a[j].t) < days[0]){ cur = a[j].v; j++; }
  for(let d = 0; d < days.length; d++){
    let lo = typeof cur === 'number' ? cur : Infinity, hi = typeof cur === 'number' ? cur : -Infinity;
    while(j < a.length && ptDay(a[j].t) <= days[d]){ cur = a[j].v; if(typeof cur === 'number'){ lo = Math.min(lo, cur); hi = Math.max(hi, cur); } j++; }
    res[d] = {last: cur, lo: lo === Infinity ? null : lo, hi: hi === -Infinity ? null : hi};
  }
  return res;
}
const median = a => { if(!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---------------------------------------------------------------- CSV output
const cell = v => v == null || (typeof v === 'number' && !isFinite(v)) ? '' : typeof v === 'number' ? String(Math.round(v * 10000) / 10000)
  : /[",\n\r]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
function writer(file, header){
  const tmp = file + '.tmp', ws = fs.createWriteStream(tmp); ws.write('﻿' + header.join(',') + '\n'); let n = 0;
  return {
    async row(arr){ n++; if(!ws.write(arr.map(cell).join(',') + '\n')) await new Promise(r => ws.once('drain', r)); },
    async close(){ await new Promise(r => ws.end(r)); fs.renameSync(tmp, file); return n; },
  };
}
const iso = ms => ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '';
const ktIso = t => t > 0 ? iso(kt(t)) : '';
const statAt = (st, key, i) => { const a = st && st[key]; if(!a) return null; const v = a[i]; return Array.isArray(v) ? v[1] : v; };

// main product image: the file name on m.media-amazon.com/images/I/ (Keepa "images", older objects "imagesCSV")
function mainImage(p){
  const im = Array.isArray(p.images) ? (p.images.find(x => x && x.variant === 'MAIN') || p.images[0]) : null;
  if(im && (im.l || im.m)) return im.l || im.m;
  return p.imagesCSV ? String(p.imagesCSV).split(',')[0] || null : null;
}
async function build(list){
  const cats = readJSON(CATS, {}), today = ptDay(Date.now());
  const PCOLS = ['asin', 'product_lines', 'role', 'our_skus', 'list_brand', 'title', 'brand', 'manufacturer', 'parent_asin', 'variations', 'color', 'size', 'model',
    'root_category', 'bsr', 'main_sub_category_id', 'main_sub_category', 'main_sub_rank', 'buybox', 'buybox_seller', 'buybox_is_amazon', 'buybox_is_fba', 'amazon', 'new', 'new_fba', 'list_price',
    'offers_new', 'rating', 'reviews', 'monthly_sold', 'buybox_avg30', 'buybox_avg90', 'buybox_avg180', 'buybox_avg365', 'buybox_low365', 'buybox_high365', 'new_avg30', 'new_avg90',
    'amazon_oos_pct30', 'amazon_oos_pct90', 'coupon_pct_now', 'coupon_usd_now', 'lightning_deal_now', 'listed_since', 'tracking_since', 'keepa_last_update', 'last_price_change', 'fetched_at', 'url', 'image'];
  const P = writer(path.join(OUT, 'products.csv'), PCOLS);
  const dashProducts = [], dashDeals = [];
  if(DASH){ fs.rmSync(path.join(DASH, 'keepa_daily'), {recursive: true, force: true}); fs.mkdirSync(path.join(DASH, 'keepa_daily'), {recursive: true}); }
  const H = writer(path.join(OUT, 'history.csv'), ['asin', 'ts_utc', 'metric', 'value']);
  const DM = ['buybox', 'amazon', 'new', 'new_fba', 'list_price', 'lightning_deal', 'coupon_pct', 'coupon_usd', 'bsr', 'sub_rank', 'monthly_sold', 'rating', 'reviews', 'offers_new', 'buybox_seller'];
  const DCOLS = ['date', 'asin', 'buybox', 'buybox_low', 'buybox_high', 'amazon', 'amazon_low', 'new', 'new_low', 'new_fba', 'list_price', 'lightning_deal_low',
    'coupon_pct', 'coupon_usd', 'bsr', 'bsr_best', 'sub_rank', 'sub_rank_best', 'monthly_sold', 'rating', 'reviews', 'offers_new', 'buybox_seller', 'buybox_is_amazon'];
  const D = writer(path.join(OUT, 'daily.csv'), DCOLS);
  // keepa_daily (dashboard): one file per ASIN (asin = the file name), only the columns the Market tab reads
  const DASH_DAILY = new Set(['date', 'buybox', 'buybox_low', 'amazon', 'new', 'new_low', 'bsr', 'bsr_best', 'sub_rank', 'monthly_sold', 'rating', 'reviews', 'offers_new', 'coupon_pct', 'lightning_deal_low', 'buybox_is_amazon']);
  const X = writer(path.join(OUT, 'deals.csv'), ['asin', 'product_lines', 'role', 'brand', 'type', 'metric', 'start_utc', 'end_utc', 'hours', 'ref_price', 'deal_price', 'drop_pct', 'coupon']);
  const MO = writer(path.join(OUT, 'monthly.csv'), ['asin', 'month', 'units', 'price', 'rev', 'days']), dashMonthly = [], thisMonth = today.slice(0, 7) + '-01';
  let nP = 0;
  for(const p of eachRaw()){
    const a = p.asin, L = list.get(a), S = seriesOf(p), st = p.stats || {}, sub = mainSub(S), subId = sub ? sub.slice(9) : null;
    const lines = L ? [...L.lines].join('; ') : '', role = L ? (L.roles.has('Yes4All') ? 'Yes4All' : [...L.roles].join('; ')) : '', brand = p.brand || (L ? [...L.brands].join('; ') : '');
    const seller = last(S.get('buybox_seller')) || st.buyBoxSellerId || null;
    // ---- products
    const pr = {asin: a, product_lines: lines, role, our_skus: L ? [...L.skus].join('; ') : '', list_brand: L ? [...L.brands].join('; ') : '', title: p.title, brand: p.brand, manufacturer: p.manufacturer,
      parent_asin: p.parentAsin, variations: (p.variations || []).length || null, color: p.color, size: p.size, model: p.model,
      root_category: cats[p.salesRankReference] || cats[p.rootCategory] || p.rootCategory || '', bsr: last(S.get('bsr')), main_sub_category_id: subId, main_sub_category: subId ? cats[subId] || '' : '', main_sub_rank: sub ? last(S.get(sub)) : null,
      buybox: last(S.get('buybox')) ?? usd(st.buyBoxPrice), buybox_seller: seller, buybox_is_amazon: seller ? seller === AMAZON_SELLER : (st.buyBoxIsAmazon ?? null), buybox_is_fba: st.buyBoxIsFBA ?? null,
      amazon: last(S.get('amazon')), new: last(S.get('new')), new_fba: last(S.get('new_fba')), list_price: last(S.get('list_price')), offers_new: last(S.get('offers_new')), rating: last(S.get('rating')), reviews: last(S.get('reviews')),
      monthly_sold: p.monthlySold ?? last(S.get('monthly_sold')),
      buybox_avg30: usd(statAt(st, 'avg30', 18)), buybox_avg90: usd(statAt(st, 'avg90', 18)), buybox_avg180: usd(statAt(st, 'avg180', 18)), buybox_avg365: usd(statAt(st, 'avg365', 18) ?? statAt(st, 'avg', 18)),
      buybox_low365: usd(statAt(st, 'minInInterval', 18)), buybox_high365: usd(statAt(st, 'maxInInterval', 18)), new_avg30: usd(statAt(st, 'avg30', 1)), new_avg90: usd(statAt(st, 'avg90', 1)),
      amazon_oos_pct30: statAt(st, 'outOfStockPercentage30', 0), amazon_oos_pct90: statAt(st, 'outOfStockPercentage90', 0),
      coupon_pct_now: last(S.get('coupon_pct')) || null, coupon_usd_now: last(S.get('coupon_usd')) || null, lightning_deal_now: last(S.get('lightning_deal')),
      listed_since: ktIso(p.listedSince), tracking_since: ktIso(p.trackingSince), keepa_last_update: ktIso(p.lastUpdate), last_price_change: ktIso(p.lastPriceChange), fetched_at: p._fetched_at, url: `https://www.amazon.com/dp/${a}`, image: mainImage(p)};
    await P.row(PCOLS.map(k => pr[k]));
    dashProducts.push(pr);
    nP++;
    // ---- history: every change Keepa has
    for(const [m, arr] of S) for(const x of arr) await H.row([a, iso(x.t), m, x.v]);
    // ---- daily, from the first day with a price or a rank
    const firstT = Math.min(...['buybox', 'new', 'amazon', 'bsr'].map(m => S.get(m)?.[0]?.t ?? Infinity));
    if(isFinite(firstT)){
      const start = [DAILY_FROM, ptDay(firstT)].sort()[1], days = dayRange(start, today);
      const dd = Object.fromEntries(DM.map(m => [m, dailyOf(S.get(m === 'sub_rank' ? sub : m), days)]));
      const dash = [];
      for(let d = 0; d < days.length; d++){
        const g = m => dd[m][d], sel = g('buybox_seller').last;
        const row = [days[d], a, g('buybox').last, g('buybox').lo, g('buybox').hi, g('amazon').last, g('amazon').lo, g('new').last, g('new').lo, g('new_fba').last, g('list_price').last, g('lightning_deal').lo,
          g('coupon_pct').last || null, g('coupon_usd').last || null, g('bsr').last, g('bsr').lo, g('sub_rank').last, g('sub_rank').lo, g('monthly_sold').last, g('rating').last, g('reviews').last, g('offers_new').last,
          sel, sel ? sel === AMAZON_SELLER : null];
        await D.row(row);
        // dashboard row: the keepa_daily columns, empty ones left out (they read as null)
        const o = {}; DCOLS.forEach((k, i) => { const v = row[i]; if(DASH_DAILY.has(k) && v != null && v !== '') o[k === 'date' ? 'day' : k] = typeof v === 'number' ? Math.round(v * 100) / 100 : v; });
        dash.push(o);
      }
      if(DASH) fs.writeFileSync(path.join(DASH, 'keepa_daily', a + '.json'), JSON.stringify(dash));
      // ---- monthly market estimate: units = mean of "bought in past month" over the days of the month (none shown = 0),
      // price = mean Buy Box (else New, else Amazon) over the days with a price; complete months from MONTHLY_FROM only
      const mon = new Map();
      for(let d = 0; d < days.length; d++){
        const m = days[d].slice(0, 7) + '-01'; if(m < MONTHLY_FROM || m >= thisMonth) continue;
        const e = mon.get(m) || {n: 0, ms: 0, pn: 0, ps: 0}; mon.set(m, e);
        e.n++; e.ms += dd.monthly_sold[d].last || 0;
        const pr = dd.buybox[d].last ?? dd.new[d].last ?? dd.amazon[d].last; if(typeof pr === 'number' && pr > 0){ e.pn++; e.ps += pr; }
      }
      for(const [m, e] of mon){
        const units = e.ms / e.n, price = e.pn ? e.ps / e.pn : null;
        const r = {asin: a, month: m, units: Math.round(units * 10) / 10, price: price == null ? null : Math.round(price * 100) / 100, rev: price == null ? null : Math.round(units * price), days: e.n};
        await MO.row(Object.values(r));
        if(units > 0) dashMonthly.push(r);
      }
      // ---- deals: price under the median of the 30 days before, lightning deals, coupons
      const pm = (S.get('buybox') || []).some(x => x.v != null) ? 'buybox' : 'new', pd = dd[pm], from = Date.parse(DAILY_FROM + 'T00:00:00Z');
      const ref = days.map((_, d) => { const w = []; for(let k = Math.max(0, d - 30); k < d; k++) if(pd[k].last != null) w.push(pd[k].last); return w.length >= 10 ? median(w) : null; });
      const dayIdx = new Map(days.map((x, i) => [x, i])), refAt = t => ref[dayIdx.get(ptDay(t))] ?? null;
      // episodes: {type, metric, t (start), end (null = still on), ref, low, coupon}
      const eps = [], ep = (type, metric, e, end) => eps.push({type, metric, ...e, end});
      let open = null;
      for(const x of (S.get(pm) || []).filter(x => x.t >= from)){
        const r = refAt(x.t), isDeal = x.v != null && r != null && x.v <= r * (1 - DEAL_PCT / 100);
        if(isDeal && !open) open = {t: x.t, ref: r, low: x.v};
        else if(isDeal) open.low = Math.min(open.low, x.v);
        else if(open){ ep('price_drop', pm, open, x.t); open = null; }
      }
      if(open) ep('price_drop', pm, open, null);
      open = null;
      for(const x of (S.get('lightning_deal') || []).filter(x => x.t >= from)){
        if(x.v != null && !open) open = {t: x.t, ref: refAt(x.t), low: x.v};
        else if(x.v != null) open.low = Math.min(open.low, x.v);
        else if(open){ ep('lightning_deal', 'lightning_deal', open, x.t); open = null; }
      }
      if(open) ep('lightning_deal', 'lightning_deal', open, null);
      open = null;
      const cp = S.get('coupon_pct') || [], cu = S.get('coupon_usd') || [];
      for(let k = 0; k < cp.length; k++){
        if(cp[k].t < from) continue;
        const label = cp[k].v ? cp[k].v + '%' : cu[k] && cu[k].v ? '$' + cu[k].v.toFixed(2) : '';
        if(label && !open) open = {t: cp[k].t, ref: refAt(cp[k].t), low: null, coupon: label};
        else if(label && open && open.coupon !== label){ ep('coupon', 'coupon', open, cp[k].t); open = {t: cp[k].t, ref: refAt(cp[k].t), low: null, coupon: label}; }
        else if(!label && open){ ep('coupon', 'coupon', open, cp[k].t); open = null; }
      }
      if(open) ep('coupon', 'coupon', open, null);
      // price drops: one deal when less than DEAL_GAP_H hours apart, and only when it lasts DEAL_H hours or more
      const merged = [];
      for(const e of eps){
        const prev = merged.length ? merged[merged.length - 1] : null;
        if(e.type === 'price_drop' && prev && prev.type === 'price_drop' && prev.end != null && e.t - prev.end < DEAL_GAP_H * 36e5){ prev.end = e.end; prev.low = Math.min(prev.low, e.low); }
        else merged.push({...e});
      }
      const now = Date.now();
      for(const e of merged){
        if(e.type === 'price_drop' && (e.end ?? now) - e.t < DEAL_H * 36e5) continue;
        const r = {asin: a, product_lines: lines, role, brand, type: e.type, metric: e.metric, start_utc: iso(e.t), end_utc: e.end ? iso(e.end) : '',
          hours: e.end ? Math.round((e.end - e.t) / 36e5 * 10) / 10 : null, ref_price: e.ref, deal_price: e.low,
          drop_pct: e.ref && e.low != null ? Math.round((1 - e.low / e.ref) * 1000) / 10 : null, coupon: e.coupon || null};
        await X.row(Object.values(r));
        dashDeals.push(r);
      }
    }
  }
  const counts = {products: await P.close(), history: await H.close(), daily: await D.close(), deals: await X.close(), monthly: await MO.close()};
  if(DASH){   // the dashboard tables (gitignored folder): see the header of this file
    writeJSON(path.join(DASH, 'keepa_products.json'), dashProducts);
    writeJSON(path.join(DASH, 'keepa_deals.json'), dashDeals);
    writeJSON(path.join(DASH, 'keepa_monthly.json'), dashMonthly);
    writeJSON(path.join(DASH, 'keepa_meta.json'), {built_at: new Date().toISOString(), daily_from: DAILY_FROM, deal_pct: DEAL_PCT, deal_hours: DEAL_H, monthly_from: MONTHLY_FROM,
      monthly_to: dashMonthly.reduce((m, r) => (r.month > m ? r.month : m), ''), products: dashProducts.length, deals: dashDeals.length});
    log(`dashboard tables → ${DASH}`);
  }
  const C = writer(path.join(OUT, 'categories.csv'), ['category_id', 'name']); for(const [id, n] of Object.entries(cats)) await C.row([id, n]); await C.close();
  fs.mkdirSync(path.join(OUT, 'snapshots'), {recursive: true});
  fs.copyFileSync(path.join(OUT, 'products.csv'), path.join(OUT, 'snapshots', `products_${today}.csv`));
  log(`build: ${counts.products} products · ${counts.history} history rows · ${counts.daily} daily rows · ${counts.deals} deals → ${OUT}`);
  return counts;
}

// ---------------------------------------------------------------- main
const list = loadList();
let asins = [...list.keys()];
const only = opt('asins');
if(only) asins = only.split(',').map(s => s.trim().toUpperCase()).filter(a => /^[A-Z0-9]{10}$/.test(a));
const started = new Date().toISOString();
let run = null, catTokens = 0;
if(!BUILD_ONLY){
  if(!KEYS.length) die('No Keepa key: set KEEPA_API_KEYS in .env at the repo root (comma-separated).');
  if(!asins.length) die(`No ASIN: put a list at ${LIST} (column asin) or pass --asins.`);
  // lite: --lite for every ASIN, else the ASINs the list marks fetch=lite (found competitors)
  const isLite = a => LITE || !!(list.get(a) && list.get(a).lite);
  const parts = [[asins.filter(a => !isLite(a)), false], [asins.filter(isLite), true]].filter(([g]) => g.length);
  for(const [g, lite] of parts){
    const r = await fetchAll(g, lite);
    run = run ? {requested: run.requested + r.requested, fetched: run.fetched + r.fetched, skipped: run.skipped + r.skipped, missing: [...run.missing, ...r.missing], used: run.used + r.used,
      usedBy: Object.fromEntries([...new Set([...Object.keys(run.usedBy), ...Object.keys(r.usedBy)])].map(k => [k, (run.usedBy[k] || 0) + (r.usedBy[k] || 0)]))} : r;
  }
  catTokens = await fetchCategories();
  if(run.missing.length) log(`not found on Keepa (${run.missing.length}): ${run.missing.join(', ')}`);
}
const counts = await build(list);
if(run){
  const f = path.join(OUT, 'runs.csv'), head = !fs.existsSync(f);
  fs.appendFileSync(f, (head ? 'started_utc,finished_utc,requested,fetched,skipped,not_found,tokens_products,tokens_categories,tokens_by_key,history_rows,deals\n' : '')
    + [started, new Date().toISOString(), run.requested, run.fetched, run.skipped, run.missing.length, run.used, catTokens, Object.entries(run.usedBy).map(([k, v]) => k + ' ' + v).join(' / '), counts.history, counts.deals].map(cell).join(',') + '\n');
}
