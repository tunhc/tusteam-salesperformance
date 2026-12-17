#!/usr/bin/env node
// Keepa competitor finder: the best sellers of a product line from Keepa Product Finder, added to the ASIN list
// of the puller (tools/keepa_pull.mjs) as competitors to fetch in lite mode. Nothing goes to Supabase.
//
//   node tools/keepa_find.mjs                 run every query of the spec, add the new ASINs to the list
//   node tools/keepa_find.mjs --dry           run the queries, print what would be added, change nothing
//   node tools/keepa_find.mjs --prune         after the pull: drop the found ASINs whose title fails the line's
//                                             include / exclude patterns (no tokens)
//
// Options
//   --out DIR      keepa-data folder (default: KEEPA_OUT, else <home>/Documents/keepa-data), as the puller
//   --spec FILE    the queries (default: <out>/find.json), a JSON array of
//                    {"line": "Slant Boards", "title": "slant board", "category": 3407861, "price": "auto" | [lo, hi],
//                     "top": 30, "include": "regex", "exclude": "regex", "same_as": "other line"}
//                  title = keywords the title must hold; category = Keepa category id (optional);
//                  price "auto" = 0.5 × the lowest to 2 × the highest current price of the line's Yes4All ASINs;
//                  top = how many best sellers to keep (by "bought in past month", 50+ only);
//                  same_as = no query: the line gets the competitors the list already has for that line.
//   --lines A,B    only these lines of the spec
//
// Cost: about 11 tokens per query of 50 results. The ASINs added are marked fetch=lite: the puller fetches them
// without Buy Box and rating (1 token each), enough for price, BSR and monthly sold history.
// Keys: as the puller (KEEPA_API_KEYS in .env at the repo root, never committed).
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
const LIST = path.join(OUT, 'asins.csv'), SPEC = path.resolve(opt('spec', path.join(OUT, 'find.json'))), RAW = path.join(OUT, 'raw');
const KEYS = (process.env.KEEPA_API_KEYS || process.env.KEEPA_API_KEY || '').split(',').map(s => s.trim()).filter(Boolean);
const DRY = flag('dry'), PRUNE = flag('prune'), ONLY = opt('lines') ? new Set(opt('lines').split(',').map(s => s.trim())) : null;
const log = s => { const line = `${new Date().toISOString().slice(0, 19).replace('T', ' ')}  find: ${s}`; console.log(line); fs.appendFileSync(path.join(OUT, 'pull.log'), line + '\n'); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- the ASIN list (same CSV as the puller; the column fetch is added when missing)
const COLS = ['product_line', 'role', 'brand', 'asin', 'sku', 'in_keepa', 'source', 'fetch'];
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
  return rest.map(r => Object.fromEntries(h.map((k, i) => [k.trim().toLowerCase(), (r[i] ?? '').trim()])));
}
const cell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const writeList = rows => { fs.copyFileSync(LIST, LIST + '.bak'); fs.writeFileSync(LIST + '.tmp', [COLS.join(','), ...rows.map(r => COLS.map(k => cell(r[k])).join(','))].join('\r\n') + '\r\n'); fs.renameSync(LIST + '.tmp', LIST); };
const rawOf = a => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(RAW, a + '.json.gz')))).product; } catch { return null; } };
const curPrice = p => { const s = p && p.stats && p.stats.current; if(!s) return null; const v = [s[18], s[1], s[0]].find(x => x != null && x > 0); return v ? v / 100 : null; };

async function keepa(ep, params){
  for(let attempt = 0; ; attempt++){
    const st = await Promise.all(KEYS.map(async k => ({k, left: (await (await fetch(`https://api.keepa.com/token?key=${encodeURIComponent(k)}`)).json()).tokensLeft})));
    const best = st.sort((a, b) => b.left - a.left)[0];
    if(best.left < 12){ log(`waiting 1 min for tokens (most left: ${best.left})`); await sleep(60000); continue; }
    const r = await fetch(`https://api.keepa.com/${ep}?key=${encodeURIComponent(best.k)}&` + new URLSearchParams(params));   // never log the URL: it holds the key
    const j = await r.json().catch(() => null);
    if(r.status === 429){ await sleep(60000); continue; }
    if(!r.ok){ if(r.status >= 500 && attempt < 3){ await sleep(10000); continue; } throw new Error(`${ep}: ${j && j.error ? JSON.stringify(j.error).slice(0, 200) : 'HTTP ' + r.status}`); }
    return j;
  }
}

const spec = JSON.parse(fs.readFileSync(SPEC, 'utf8')).filter(s => !ONLY || ONLY.has(s.line));
let list = parseCSV(fs.readFileSync(LIST, 'utf8'));
const inLine = line => new Set(list.filter(r => r.product_line === line).map(r => r.asin.toUpperCase()));

if(PRUNE){
  // found rows whose title fails the line's patterns, and Yes4All ASINs (they belong to the team's own lines)
  const drop = new Set();
  for(const s of spec){
    const inc = s.include ? new RegExp(s.include, 'i') : null, exc = s.exclude ? new RegExp(s.exclude, 'i') : null;
    for(const r of list.filter(r => r.product_line === s.line && /^(Keepa finder|Same competitors)/.test(r.source))){
      const p = rawOf(r.asin); if(!p) continue;
      const t = p.title || '', own = /^yes4all/i.test(p.brand || '') || /^yes4all/i.test(t);
      if(own || (inc && !inc.test(t)) || (exc && exc.test(t))){ drop.add(s.line + '|' + r.asin); log(`prune ${s.line}${own ? ' (Yes4All)' : ''}: ${r.asin} ${t.slice(0, 90)}`); }
    }
  }
  if(drop.size){ list = list.filter(r => !drop.has(r.product_line + '|' + r.asin)); writeList(list); }
  log(`prune: ${drop.size} rows dropped`);
  process.exit(0);
}

if(!KEYS.length){ console.error('No key: put KEEPA_API_KEYS=key1,key2 in .env at the repo root.'); process.exit(1); }
const add = []; let used = 0;
for(const s of spec){
  const have = inLine(s.line);
  if(s.same_as){
    const rows = [...list, ...add].filter(r => r.product_line === s.same_as && r.role !== 'Yes4All' && !have.has(r.asin.toUpperCase()));   // queries above included
    rows.forEach(r => add.push({...r, product_line: s.line, source: `Same competitors as ${s.same_as}`}));
    log(`${s.line}: ${rows.length} competitors of ${s.same_as}`); continue;
  }
  let band = Array.isArray(s.price) ? s.price : null;
  if(s.price === 'auto'){
    const ps = list.filter(r => r.product_line === s.line && r.role === 'Yes4All').map(r => curPrice(rawOf(r.asin))).filter(Boolean);
    band = ps.length ? [Math.floor(Math.min(...ps) * .5), Math.ceil(Math.max(...ps) * 2)] : null;
  }
  const sel = {title: s.title, monthlySold_gte: 50, sort: [['monthlySold', 'desc']], perPage: Math.max(50, s.top || 30), page: 0,
    ...(s.category ? {categories_include: [s.category]} : {}), ...(band ? {current_BUY_BOX_SHIPPING_gte: band[0] * 100, current_BUY_BOX_SHIPPING_lte: band[1] * 100} : {})};
  const j = await keepa('query', {domain: 1, selection: JSON.stringify(sel)});
  used += j.tokensConsumed || 0;
  const found = (j.asinList || []).slice(0, s.top || 30), fresh = found.filter(a => !have.has(a));
  log(`${s.line}: "${s.title}"${s.category ? ' in ' + s.category : ''}${band ? ` $${band[0]}–${band[1]}` : ''} → ${j.totalResults} selling 50+/month, top ${found.length}, ${fresh.length} new · ${j.tokensConsumed} tokens`);
  fresh.forEach(a => add.push({product_line: s.line, role: 'competitor', brand: '', asin: a, sku: '', in_keepa: 'no', source: `Keepa finder: ${s.title}`, fetch: 'lite'}));
}
log(`${add.length} rows to add, ${used} tokens${DRY ? ' (dry run, list unchanged)' : ''}`);
if(!DRY && add.length) writeList([...list, ...add]);
console.log('ASINS=' + [...new Set(add.filter(r => r.fetch === 'lite').map(r => r.asin))].join(','));
