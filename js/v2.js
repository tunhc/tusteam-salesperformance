// =====================================================================
// Yes4All Sales Dashboard — v2 modules
// Loaded after the main <script> in dashboard.js and shares its globals
// (sb, ROWS, DATA, COLOR, fmtMoney, fmtInt, addDaysIso, todayISO, ...).
//   · Global quick search (SKU / ASIN / product name) for every tab
//   · Tracking Target extras: Lost sales / Tồn cao, issue flags (action labels + the ?issue= filter)
//   · Product Performance tab (merged Sales + Product Performance: scope bar,
//     overview, GMV change breakdown, trends, drivers, profit, inventory vs
//     demand, relationship explorer, SKU table + SKU detail)
//   · Weekly Review tab (frozen weekly snapshot, PIC notes, knowledge hub,
//     action tracker, rule-based + AI recommendations)
//   · Ads Performance extras (weekly ads charts, product-line recommendations)
//   · Tab routing + shared helpers (V2.h) for v3.js, inventory.js, market.js
// =====================================================================
(function(){
'use strict';
const V2 = window.V2 = {};
const GS = window.GS = { sku: null, text: '', pl: null };   // pl = {kind: 'mainPL' | 'subPL', name}

// ---------------------------------------------------------------- helpers
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const div = (a, b) => (b ? a / b : NaN);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const f$ = v => !isNum(v) ? '—' : (v < 0 ? '-$' : '$') + (Math.abs(v) >= 1e6 ? (Math.abs(v)/1e6).toFixed(2) + 'M' : Math.abs(v) >= 1e4 ? (Math.abs(v)/1e3).toFixed(1) + 'K' : Math.round(Math.abs(v)).toLocaleString('en-US'));
const f$2 = v => !isNum(v) ? '—' : '$' + v.toFixed(2);
const fN = v => !isNum(v) ? '—' : Math.abs(v) >= 1e6 ? (v/1e6).toFixed(2) + 'M' : Math.abs(v) >= 1e4 ? (v/1e3).toFixed(1) + 'K' : Math.round(v).toLocaleString('en-US');
const fP = (v, d = 1) => !isNum(v) ? '—' : (v * 100).toFixed(d) + '%';
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const mLabel = iso => MONTHS[+iso.slice(5, 7) - 1] + '-' + iso.slice(2, 4);
const dm = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7);
const dowOf = iso => new Date(iso + 'T00:00:00').getDay();
const sundayOf = iso => addDaysIso(iso, -dowOf(iso));
const addMonths = (iso, n) => { const d = new Date(+iso.slice(0,4), +iso.slice(5,7) - 1 + n, +iso.slice(8,10) || 1); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); };
const daysIn = iso => new Date(+iso.slice(0,4), +iso.slice(5,7), 0).getDate();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function toast(msg){ const t = document.createElement('div'); t.textContent = msg; t.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:#002859;color:#fff;padding:9px 16px;border-radius:20px;font-weight:700;font-size:12.5px;z-index:300'; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); }
function deltaHtml(cur, prev, lowerBetter, isRate){
  if(!isNum(cur) || !isNum(prev) || (!isRate && prev === 0)) return '<span class="dl flat">n/a</span>';
  const d = isRate ? cur - prev : cur / prev - 1;
  const good = lowerBetter ? d < 0 : d > 0;
  const cls = Math.abs(d) < (isRate ? 0.001 : 0.005) ? 'flat' : good ? 'up' : 'down';
  return `<span class="dl ${cls}">${d >= 0 ? '▲' : '▼'} ${isRate ? (d >= 0 ? '+' : '') + (d*100).toFixed(1) + ' pt' : (d >= 0 ? '+' : '') + (d*100).toFixed(1) + '%'}</span>`;
}
function spark(values, color){
  const v = values.filter(isNum); if(v.length < 2) return '';
  const mn = Math.min(...v), mx = Math.max(...v), W = 160, H = 26, p = 3;
  const x = i => p + i * (W - 2*p) / (values.length - 1), y = val => H - p - (mx === mn ? .5 : (val - mn) / (mx - mn)) * (H - 2*p);
  const pts = values.map((val, i) => isNum(val) ? `${x(i).toFixed(1)},${y(val).toFixed(1)}` : null).filter(Boolean);
  const li = values.length - 1;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>${isNum(values[li]) ? `<circle cx="${x(li)}" cy="${y(values[li])}" r="2.4" fill="${color}"/>` : ''}</svg>`;
}
function pearson(xs, ys){ const n = xs.length; if(n < 3) return NaN; const mx = xs.reduce((a,b)=>a+b)/n, my = ys.reduce((a,b)=>a+b)/n; let sxy=0,sxx=0,syy=0; for(let i=0;i<n;i++){ sxy+=(xs[i]-mx)*(ys[i]-my); sxx+=(xs[i]-mx)**2; syy+=(ys[i]-my)**2; } return sxy/Math.sqrt(sxx*syy); }
function ranks(a){ const idx = a.map((v,i)=>[v,i]).sort((p,q)=>p[0]-q[0]); const r = new Array(a.length); let i=0; while(i<idx.length){ let j=i; while(j+1<idx.length && idx[j+1][0]===idx[i][0]) j++; for(let k=i;k<=j;k++) r[idx[k][1]]=(i+j)/2+1; i=j+1; } return r; }
function ols(xs, ys){ const n = xs.length, mx = xs.reduce((a,b)=>a+b)/n, my = ys.reduce((a,b)=>a+b)/n; let sxy=0,sxx=0; for(let i=0;i<n;i++){ sxy+=(xs[i]-mx)*(ys[i]-my); sxx+=(xs[i]-mx)**2; } const b = sxy/sxx; return {b, a: my - b*mx}; }
const strength = r => { const a = Math.abs(r); return !isNum(r) ? 'không đủ dữ liệu' : a < .1 ? 'gần như không có' : a < .3 ? 'yếu' : a < .5 ? 'vừa' : a < .7 ? 'khá mạnh' : 'mạnh'; };

// all rows of an RPC; pages sized by the server's row cap (fetchAllRows in dashboard.js)
function rpcAllRaw(name, params){
  return fetchAllRows(o => sb.rpc(name, params, o));
}
// Read-only sales RPCs: the same call (name + parameters) within RPC_MEMO_MS shares one request.
// Tabs ask for the same windows (last 7 days, the 7 before…), and since tabs switch inside the page
// (dash-shell.js) a tab opened again does not read them again. Each caller gets its own copy of the rows.
const RPC_MEMO = new Map(), RPC_MEMO_MS = 10 * 60e3;
const RPC_MEMO_FN = new Set(['sales_by_sku', 'sales_trend', 'sales_trend_by_sku', 'forecast_baseline_months', 'inventory_snapshot_dates']);
async function rpcAll(name, params){
  if(!RPC_MEMO_FN.has(name)) return rpcAllRaw(name, params);
  const key = name + ' ' + JSON.stringify(params || {});
  let m = RPC_MEMO.get(key);
  if(!m || Date.now() - m.at > RPC_MEMO_MS){
    const e = m = {at: Date.now(), p: rpcAllRaw(name, params)};
    RPC_MEMO.set(key, e);
    e.p.catch(() => { if(RPC_MEMO.get(key) === e) RPC_MEMO.delete(key); });   // a failed call is not kept
  }
  return (await m.p).map(r => ({...r}));
}
// a sales RPC that answers with one JSON value instead of rows, kept as long as the ones above. The value is shared: read it, do not change it
function rpcJson(name, params){
  const key = name + ' ' + JSON.stringify(params || {});
  let m = RPC_MEMO.get(key);
  if(!m || Date.now() - m.at > RPC_MEMO_MS){
    const e = m = {at: Date.now(), p: Promise.resolve(sb.rpc(name, params)).then(({data, error}) => { if(error) throw error; return data; })};
    RPC_MEMO.set(key, e);
    e.p.catch(() => { if(RPC_MEMO.get(key) === e) RPC_MEMO.delete(key); });
  }
  return m.p;
}
// "↻ Tải lại" buttons: read everything again
// V2.booting: a tab is open while boot() (dashboard.js) still reads the month, a promise until then. CORE stays meanwhile: it was read just now, and boot() would read it a second time
V2.clearMemo = () => { RPC_MEMO.clear(); if(!V2.booting) CORE = null; };
// All rows of a query (cols: the columns to read, all by default). The first page also returns
// the row count; the pages after it are then requested together instead of one after another,
// sized by the server's row cap (fetchAllRows in dashboard.js).
function selectAll(table, build, cols){
  return fetchAllRows(o => { let q = sb.from(table).select(cols || '*', o); if(build) q = build(q); return q; });
}
// selectAll with the pages after the first fetched in parallel (fetchAllRows in dashboard.js).
// keys: the table's unique key columns, so the parallel pages never overlap.
function selectPar(table, build, keys){
  return fetchAllRows(o => { let q = sb.from(table).select('*', o); if(build) q = build(q); keys.forEach(k => { q = q.order(k, {ascending:true}); }); return q; });
}
const missingSchema =err => /does not exist|Could not find|schema cache|42P01|42883|PGRST20/.test(String(err && (err.message || err.code || err)));
const schemaHint = '<div class="notice">Cần chạy <b>00_schema_v2.sql</b> và các file dữ liệu trong Supabase SQL Editor để mở tính năng này.</div>';

// metric catalog --------------------------------------------------------
const SUM_KEYS = ['gv_units','units','gmv','ads','promo','ads_gmv','ads_units','clicks','impressions','glance_views','cm3','cm3_gmv','cm3_units','cm3_base','cm3_mkt','sp_spend','sb_spend','sd_spend','dsp_spend','promo_deal','promo_coupon','promo_discount'];
function emptyAgg(){ const a = {}; SUM_KEYS.forEach(k => a[k] = 0); return a; }
let GV_RPC = false; // the database RPCs return gv_units (units on days with glance views)
function addInto(a, r){ if(r && 'gv_units' in r) GV_RPC = true; SUM_KEYS.forEach(k => { a[k] += +r[k] || 0; }); return a; }
function derive(a){
  a.mkt = a.ads + a.promo; a.asp = div(a.gmv, a.units); a.mktGmv = div(a.mkt, a.gmv); a.tacos = div(a.ads, a.gmv);
  a.promoGmv = div(a.promo, a.gmv); a.acos = div(a.ads, a.ads_gmv); a.cr = div(GV_RPC ? a.gv_units : a.units, a.glance_views); a.ctr = div(a.clicks, a.impressions); a.acr = div(a.ads_units, a.clicks);
  a.adShare = div(a.ads_units, a.units); a.cm3Pct = div(a.cm3, a.cm3_gmv); a.cm3Unit = div(a.cm3, a.units); a.mktUnit = div(a.mkt, a.units);
  return a;
}
const M = {
  gmv:{l:'GMV', f:f$}, units:{l:'Units', f:fN}, asp:{l:'ASP', f:f$2}, mkt:{l:'MKT $', f:f$, inv:1}, ads:{l:'Ads $', f:f$, inv:1},
  promo:{l:'Promo $', f:f$, inv:1}, ads_units:{l:'Ads units', f:fN}, glance_views:{l:'Glance views', f:fN}, cm3:{l:'CM3 $ (ước tính)', f:f$},
  mktGmv:{l:'%MKT/GMV', f:fP, inv:1, rate:1}, tacos:{l:'TACOS', f:fP, inv:1, rate:1}, promoGmv:{l:'%Promo/GMV', f:fP, inv:1, rate:1},
  acos:{l:'ACOS', f:fP, inv:1, rate:1}, cr:{l:'CR (units/GV)', f:v=>fP(v,2), rate:1}, ctr:{l:'CTR (click/impr.)', f:v=>fP(v,2), rate:1}, acr:{l:'CR Ads (units/click)', f:v=>fP(v,2), rate:1},
  adShare:{l:'% Ads units', f:fP, rate:1}, cm3Pct:{l:'CM3 %', f:fP, rate:1}, cm3Unit:{l:'CM3 / unit', f:f$2}, mktUnit:{l:'MKT / unit', f:f$2, inv:1},
  gmvYoy:{l:'GMV YoY %', f:fP, rate:1}, clicks:{l:'Clicks', f:fN}, impressions:{l:'Impressions', f:fN},
};
const ABS_KEYS = ['gmv','units','asp','mkt','ads','promo','ads_units','glance_views','cm3'];
const RATE_KEYS = ['mktGmv','tacos','acos','promoGmv','cr','ctr','adShare','cm3Pct'];

// SKU master (from ROWS built by loadMonth) -------------------------------
function master(){ return ROWS; }
function skuInfo(sku){ return ROWS.find(r => r.sku === sku); }
// p_skus for the trend RPCs: null (= every SKU) only when the scope is all of
// ROWS and no inactive SKU is hidden, else the explicit list.
function skuParam(rows){ return rows.length === ROWS.length && !HIDDEN_SKUS.size ? null : rows.map(r => r.sku); }
function stockOf(r){ return (r.salableY4A || 0) + (r.salableAMZ || 0); }
function withCm3(sku, row){
  const k = skuInfo(sku);
  const o = {...row};
  if(k && isNum(k.cm3Base)){
    o.cm3_mkt = k.cm3Lane === 'SPT' ? 0 : (+row.ads || 0) * 0.985 + (+row.promo || 0);
    o.cm3_base = (+row.units || 0) * k.cm3Base;
    o.cm3 = o.cm3_base - o.cm3_mkt;
    o.cm3_gmv = +row.gmv || 0; o.cm3_units = +row.units || 0;
  } else { o.cm3 = 0; o.cm3_gmv = 0; o.cm3_units = 0; o.cm3_base = 0; o.cm3_mkt = 0; }
  return o;
}
// Main PL (new) / Old PL of a row: rows of other tabs (inventory follow-up, ...) may not carry them, so look the SKU up
let plMap = null, plFor = null;
function plOf(r){
  if(r.mainPL !== undefined || r.subPL !== undefined) return r;
  if(plFor !== ROWS || !plMap || plMap.size !== ROWS.length){ plFor = ROWS; plMap = new Map(ROWS.map(x => [x.sku, x])); }
  return plMap.get(r.sku) || {};
}
// one lower-case haystack per row: SKU, ASIN, product name, Main PL, Old PL (the separator keeps a query from spanning two fields)
const gsHay = r => { const p = plOf(r); return [r.sku, r.asin, r.productName, p.mainPL, p.subPL].map(v => String(v || '').toLowerCase()).join('\u0001'); };
function matchGS(r){
  if(GS.sku) return r.sku === GS.sku;
  if(GS.pl) return plOf(r)[GS.pl.kind] === GS.pl.name;
  if(GS.text) return gsHay(r).includes(GS.text.toLowerCase());
  return true;
}
V2.matchGS = matchGS; V2.setGS = setGS;

// ---------------------------------------------------------------- Plotly
const PAL = { s1:'#E86A10', s2:'#2a78d6', s3:'#1baf7a', other:'#A3ACB8', ink:'#1B2733', muted:'#66707C', line:'#E4E5E6', navy:'#002859', good:'#1E8E5A', warn:'#B8860B', crit:'#D64545', neg:'#D64545', mid:'#E9EBEE', pos:'#2a78d6' };
const CAT5 = ['#2a78d6','#eb6834','#1baf7a','#eda100','#e87ba4'];
const PCFG = {displaylogo:false, responsive:true, modeBarButtonsToRemove:['lasso2d','select2d','autoScale2d','toggleSpikelines']};
const ax = extra => Object.assign({gridcolor:'#EEF0F3', linecolor:PAL.line, zeroline:false, tickfont:{color:PAL.muted, size:11}, title:{font:{color:PAL.muted, size:11}}}, extra || {});
function lay(extra){
  return Object.assign({
    paper_bgcolor:'rgba(0,0,0,0)', plot_bgcolor:'rgba(0,0,0,0)', font:{family:'Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif', size:11.5, color:PAL.ink},
    margin:{l:58, r:16, t:12, b:44}, hoverlabel:{bgcolor:'#fff', bordercolor:PAL.line, font:{color:PAL.ink, family:'Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif', size:11.5}},
    legend:{orientation:'h', y:-0.18, x:0, font:{color:PAL.muted, size:11}}, xaxis:ax(), yaxis:ax(),
  }, extra || {});
}
const divScale = [[0, PAL.neg], [.5, PAL.mid], [1, PAL.pos]];
// Value labels on every line / bar trace (the user wants the numbers on the
// chart, not only in the hover). Format follows the trace's value axis: % axes
// → 0.0%, $ axes → $1.2k, else 1.2k. Long series are thinned to ~24 labels
// (always keeping the last point). Traces that already set text/texttemplate,
// markers-only scatters, hidden helpers and pies/treemaps are left alone.
function valueLabels(data, layout){
  const L = layout || {}, stacked = /stack|relative/.test(L.barmode || '');
  const axisOf = (t, dir) => L[dir + 'axis' + String(t[dir + 'axis'] || dir).slice(1)] || {};
  const linesOn = new Map(); // lines sharing a panel alternate above / below the point
  const isLine = t => t && (t.type || 'scatter') === 'scatter' && (t.mode || 'lines').includes('lines');
  const lineAxes = new Set((data || []).filter(isLine).map(t => t.yaxis || 'y'));
  return (data || []).map(t => {
    if(!t || t.text != null || t.texttemplate != null || t.visible === false || t.visible === 'legendonly' || t.hoverinfo === 'skip' || t.hoverinfo === 'none') return t;
    const type = t.type || 'scatter', mode = t.mode || 'lines';
    if(type !== 'bar' && !(type === 'scatter' && mode.includes('lines'))) return t;
    const dir = type === 'bar' && t.orientation === 'h' ? 'x' : 'y', vals = t[dir] || [];
    const n = vals.length; if(!n) return t;
    const axis = axisOf(t, dir), tf = String(axis.tickformat || '');
    const fmt = tf.includes('%') ? '.1%' : /f$/.test(tf) ? tf : '.3~s';
    const tpl = '%{' + dir + ':' + (axis.tickprefix === '$' && !tf.includes('%') ? '$' : '') + fmt + '}' + (axis.ticksuffix || '');
    const step = Math.ceil(n / 24), last = vals.reduce((k, v, i) => (v == null || v === '' ? k : i), -1);
    const texttemplate = vals.map((v, i) => v == null || v === '' || (type === 'bar' && +v === 0) || (i % step && i !== last) ? '' : tpl);
    const color = (t.line && typeof t.line.color === 'string' && t.line.color) || (t.marker && typeof t.marker.color === 'string' && t.marker.color) || PAL.muted;
    // bars stacked or sharing their axis with a line: label inside the bar (Plotly picks a contrasting colour)
    const inside = type === 'bar' && (stacked || (t.orientation !== 'h' && lineAxes.has(t.yaxis || 'y')));
    const o = {...t, texttemplate, textfont:{size:9, ...(inside ? {} : {color}), ...(t.textfont || {})}, cliponaxis:false};
    if(type === 'bar'){ o.textposition = inside ? 'inside' : 'outside'; o.constraintext = 'none'; if(inside) o.insidetextanchor = stacked ? 'middle' : 'end'; }
    else { const k = t.yaxis || 'y', i = linesOn.get(k) || 0; linesOn.set(k, i + 1); o.mode = mode + '+text'; o.textposition = i % 2 ? 'bottom center' : 'top center'; }
    return o;
  });
}
// Value labels are drawn with cliponaxis:false (so the top labels are not cut),
// which also lets the label of a bar that is cut by the left edge of the zoomed
// range (centre outside the plot) spill over the y-axis tick labels. After every
// render, hide the labels that start left of the plot area.
function trimEdgeLabels(g){
  if(!g || !g.querySelector) return;
  const plot = g.querySelector('.draglayer .nsewdrag'); if(!plot) return;
  const left = plot.getBoundingClientRect().left;
  g.querySelectorAll('.cartesianlayer text.bartext, .cartesianlayer .textpoint text').forEach(t => {
    t.style.display = t.getBoundingClientRect().left < left - 0.5 ? 'none' : '';
  });
}
function draw(el, data, layout){ data = valueLabels(data, layout); if(typeof Plotly === 'undefined'){ (typeof el === 'string' ? document.getElementById(el) : el).innerHTML = '<div class="notice">Không tải được thư viện biểu đồ (Plotly).</div>'; return; } const g = typeof el === 'string' ? document.getElementById(el) : el; if(g && g._fullLayout && !g.querySelector('.main-svg')) Plotly.purge(g);
  try { Plotly.react(g, data, layout, PCFG); }
  finally {
    if(g && g.on){ if(g._edgeFn) g.removeListener('plotly_afterplot', g._edgeFn); g._edgeFn = () => trimEdgeLabels(g); g.on('plotly_afterplot', g._edgeFn); setTimeout(g._edgeFn, 0); }
  } }
function chipRow(el, items, isOn, onClick, swatch){
  el.querySelectorAll('.cv-btn').forEach(c => c.remove());
  items.forEach(m => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'cv-btn' + (isOn(m) ? ' active' : '');
    b.innerHTML = (swatch && isOn(m) ? `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${swatch(m)};margin-right:5px"></span>` : '') + esc(m.l);
    b.onclick = () => onClick(m); el.appendChild(b);
  });
}

// =====================================================================
// Shared loaders (after each month load)
// =====================================================================
V2.state = { maxDate: null, lockBefore: null, schemaOk: true, incoming: new Map(), demand: new Map(), recent: new Map(), notes: [] };
// Month-independent lookups (latest sales dates, recent sales windows, incoming, demand forecast, PIC notes):
// read once and reused for CORE_MS (a month change used to read them all again), and started by
// V2.prefetch() as soon as the page has a session, in parallel with the month's own data (dashboard.js boot).
let CORE = null;
const CORE_MS = 10 * 60e3;
function corePhase2(asOf){
  const wk0 = sundayOf(asOf);
  const recentP = Promise.all([
    rpcAll('sales_by_sku', {p_from: addDaysIso(asOf, -6), p_to: asOf}),
    rpcAll('sales_by_sku', {p_from: addDaysIso(asOf, -13), p_to: addDaysIso(asOf, -7)}),
    rpcAll('sales_by_sku', {p_from: addDaysIso(asOf, -34), p_to: addDaysIso(asOf, -7)}),
  ]);
  // incoming_weekly keeps every snapshot (15k+ rows from this week on); only the latest one is used,
  // so ask for its date first and read just that snapshot (was ~16 pages, ~10 s)
  const incP = sb.from('incoming_weekly').select('snapshot_date').gte('week_start', wk0).order('snapshot_date', {ascending:false}).limit(1)
    .then(r => { if(r.error) throw r.error; return r.data && r.data[0] ? r.data[0].snapshot_date : null; })
    .then(async latest => ({latest, rows: latest ? await selectAll('incoming_weekly', q => q.gte('week_start', wk0).eq('snapshot_date', latest)) : []}));
  const demP = selectAll('demand_forecast_monthly', q => q.gte('month', asOf.slice(0, 7) + '-01'), 'sku,month,units');
  const notesP = coreNotes(asOf);
  // a failure is handled where the result is applied
  [recentP, incP, demP].forEach(p => p.catch(() => {}));
  return {asOf, recentP, incP, demP, notesP};
}
// PIC notes change when a weekly review is saved: only the first month load uses the prefetched copy
function coreNotes(asOf){ const p = selectAll('weekly_reviews', q => q.gte('week_start', addDaysIso(asOf, -42))); p.catch(() => {}); return p; }
function coreFetch(){
  if(CORE && Date.now() - CORE.at < CORE_MS) return CORE;
  const gvMaxP = sb.from('sales_daily').select('date').gt('glance_views', 0).order('date', {ascending:false}).limit(1)
    .then(r => (r.data && r.data[0] && r.data[0].date) || null, () => null);
  const boundsP = sb.rpc('sales_date_bounds').then(r => ({b: r.data}), e => ({err: e}));
  // everything else only needs the latest sales date: start it as soon as that is known
  const phase2P = boundsP.then(x => x.b && x.b[0] && x.b[0].max_date ? corePhase2(x.b[0].max_date) : null);
  return CORE = {at: Date.now(), gvMaxP, boundsP, phase2P};
}
V2.prefetch = () => { coreFetch(); };
// latest sales date (sales_date_bounds), shared with the Inventory tab; null when not available
V2.maxDateP = () => (CORE && Date.now() - CORE.at < CORE_MS ? CORE.boundsP : sb.rpc('sales_date_bounds').then(r => ({b: r.data}), e => ({err: e}))).then(x => (x.b && x.b[0] && x.b[0].max_date) || null);
// Browser cache (dashboard.js BootCache): the month-independent lookups as plain data, once they are all
// in, or null when one of them failed (nothing is cached then).
V2.coreSnapshot = async function(){
  const C = CORE; if(!C) return null;
  try {
    const [gvMax, bounds, p2] = await Promise.all([C.gvMaxP, C.boundsP, C.phase2P]);
    const P2 = p2 || C.phase2;
    if(bounds.err || !P2) return null;
    const [recent, inc, dem] = await Promise.all([P2.recentP, P2.incP, P2.demP]);
    return {gvMax, bounds, asOf: P2.asOf, recent, inc, dem};
  } catch(e){ return null; }
};
// ...and back: CORE from a cached snapshot. PIC notes are read fresh (they change when a review is saved);
// the three recent sales windows also answer the same rpcAll calls of other tabs.
V2.seedCore = function(s){
  const P2 = {asOf: s.asOf, recentP: Promise.resolve(s.recent), incP: Promise.resolve(s.inc), demP: Promise.resolve(s.dem), notesP: coreNotes(s.asOf)};
  const mx = s.bounds.b && s.bounds.b[0] && s.bounds.b[0].max_date;
  CORE = {at: Date.now(), gvMaxP: Promise.resolve(s.gvMax), boundsP: Promise.resolve(s.bounds), phase2P: Promise.resolve(mx === s.asOf ? P2 : null), phase2: P2};
  const now = Date.now(), put = (params, rows) => RPC_MEMO.set('sales_by_sku ' + JSON.stringify(params), {at: now, p: Promise.resolve(rows)});
  put({p_from: addDaysIso(s.asOf, -6), p_to: s.asOf}, s.recent[0]);
  put({p_from: addDaysIso(s.asOf, -13), p_to: addDaysIso(s.asOf, -7)}, s.recent[1]);
  put({p_from: addDaysIso(s.asOf, -34), p_to: addDaysIso(s.asOf, -7)}, s.recent[2]);
};
V2.afterLoadMonth = async function(){
  const S = V2.state;
  const C = coreFetch();
  const [gvMax, skus, bounds] = await Promise.all([
    C.gvMaxP,
    // loadMonth has just read the skus table (all columns): reuse it
    (typeof SKU_TABLE !== 'undefined' && SKU_TABLE.length ? Promise.resolve(SKU_TABLE) : selectAll('skus', q => q)).catch(e => { console.warn(e); return null; }),
    C.boundsP,
  ]);
  S.gvMax = gvMax;
  // extra SKU fields not mapped by loadMonth
  if(skus){
    const bySku = new Map(skus.map(s => [s.sku, s]));
    ROWS.forEach(r => { const s = bySku.get(r.sku) || {}; r.cm3Base = s.cm3_unit_base == null ? null : +s.cm3_unit_base; r.cm3Lane = s.cm3_lane || null; r.blockAds = s.block_ads || ''; r.labels = s.labels || ''; r.category = s.category || ''; r.normalAsp = s.normal_asp == null ? null : +s.normal_asp; r.asinStatus = s.asin_status || r.asinStatus; });
  }
  if(bounds.err) S.schemaOk = !missingSchema(bounds.err);
  else {
    const b = bounds.b;
    if(b && b[0]){ S.maxDate = b[0].max_date; S.lockBefore = b[0].lock_before; }
    S.schemaOk = true;
  }
  if(!S.maxDate) S.maxDate = DATA.asOfDate || todayISO();
  const asOf = S.maxDate;
  // started by coreFetch once the latest sales date was known (else now, from the month's own latest date)
  let P2 = await C.phase2P;
  if(!P2 || P2.asOf !== asOf) P2 = C.phase2 && C.phase2.asOf === asOf ? C.phase2 : (C.phase2 = corePhase2(asOf));
  const {recentP, incP, demP} = P2;
  const notesP = P2.notesTaken ? coreNotes(asOf) : P2.notesP; P2.notesTaken = true;
  // recent windows for price / glance-view signals
  try {
    const [w7, p7, w28] = await recentP;
    const m7 = new Map(w7.map(r => [r.sku, r])), mp = new Map(p7.map(r => [r.sku, r])), m28 = new Map(w28.map(r => [r.sku, r]));
    S.recent = new Map();
    ROWS.forEach(r => {
      const a = m7.get(r.sku), p = mp.get(r.sku), b = m28.get(r.sku);
      const x = { units7: +(a?.units || 0), gmv7: +(a?.gmv || 0), ads7: +(a?.ads || 0), gv7: +(a?.glance_views || 0), gvPrev7: +(p?.glance_views || 0),
        gmvPrev7: +(p?.gmv || 0), adsPrev7: +(p?.ads || 0), clicks7: +(a?.clicks || 0), impr7: +(a?.impressions || 0), adsUnits7: +(a?.ads_units || 0), adsGmv7: +(a?.ads_gmv || 0), gvUnits7: +(a?.gv_units ?? a?.units ?? 0),
        clicksPrev7: +(p?.clicks || 0), imprPrev7: +(p?.impressions || 0), adsUnitsPrev7: +(p?.ads_units || 0), gvUnitsPrev7: +(p?.gv_units ?? p?.units ?? 0), units28: +(b?.units || 0) + +(a?.units || 0) * 0, gmv28: +(b?.gmv || 0), unitsPrev7: +(p?.units || 0) };
      x.asp7 = div(x.gmv7, x.units7); x.asp28 = div(+(b?.gmv || 0), +(b?.units || 0));
      x.vel = (x.units7 + (+(b?.units || 0))) / 35; // units/day over the last 5 weeks
      S.recent.set(r.sku, x); Object.assign(r, {sig: x});
    });
    // DOC fallback: early in a month (e.g. the 1st) the selected month has no
    // sales yet, so the main script leaves every SKU at N/A. Use the last 7
    // days of data actually loaded instead.
    ROWS.forEach(r => {
      if(r.docBand !== 'N/A' || !r.sig) return;
      const inv = stockOf(r), vel = r.sig.units7 / 7;
      r.docVelocity = vel; r.docFromRecent = asOf;
      if(inv <= 0){ r.docDays = 0; r.docBand = 'OOS'; r.stockoutDate = null; }
      else if(vel <= 0){ r.docDays = Infinity; r.docBand = 'DOC >90d'; r.stockoutDate = null; }
      else { r.docDays = inv / vel; r.docBand = r.docDays < 14 ? 'DOC <14d' : r.docDays < 30 ? 'DOC 14–30d' : r.docDays < 90 ? 'DOC 30–90d' : 'DOC >90d'; r.stockoutDate = addDaysIso(asOf, Math.round(r.docDays)); }
    });
  } catch(e){ if(missingSchema(e)) S.schemaOk = false; console.warn(e); }
  // incoming + demand (optional tables)
  try {
    const {latest, rows: inc} = await incP;
    S.incoming = new Map(); S.incomingAsOf = latest;
    inc.forEach(r => { const a = S.incoming.get(r.sku) || []; a.push({week: r.week_start, qty: (+r.qty_y4a || 0) + (+r.qty_amz || 0), amz: +r.qty_amz || 0}); S.incoming.set(r.sku, a); });
    const dem = await demP;
    S.demand = new Map(); dem.forEach(r => { const a = S.demand.get(r.sku) || []; a.push({month: r.month, units: +r.units || 0}); S.demand.set(r.sku, a); });
  } catch(e){ console.warn(e); }
  // recent PIC notes for listing issues (zip block, long shipping...)
  try {
    S.notes = await notesP;
  } catch(e){ S.notes = []; }
  // issues a PIC ticked as handled (supabase_issue_resolved.sql); the table may not exist yet
  try { S.resolved = new Map((await selectAll('issue_resolved')).map(x => [x.issue + '|' + x.sku, x])); } catch(e){ S.resolved = new Map(); }
  initSearch();
  // the tab may have been opened while these lookups were still loading (incoming, demand, DOC fallback): draw it again
  if(SPbuilt){ SPdirty = true; if(V2.activeTab === 'perf') V2.onTab('perf'); }
  if(window.INV && window.INV.repaintBlock) window.INV.repaintBlock();   // Inventory Tracking's Tồn kho vs nhu cầu uses the same incoming / demand
};

// =====================================================================
// Global quick search
// =====================================================================
let searchInit = false, hl = -1, hits = [];
// Product lines whose name contains the query: Main PL first (an exact name, then the biggest line), then Old PL
function plMatches(q){
  const m = new Map();
  ROWS.forEach(r => [['mainPL', 'Main PL'], ['subPL', 'Old PL']].forEach(([kind, tag]) => { const n = r[kind]; if(n && n.toLowerCase().includes(q)){ const k = kind + '\u0001' + n, e = m.get(k) || {kind, tag, name: n, n: 0}; e.n++; m.set(k, e); } }));
  return [...m.values()].sort((a, b) => (b.name.toLowerCase() === q) - (a.name.toLowerCase() === q) || (b.kind === 'mainPL') - (a.kind === 'mainPL') || b.n - a.n);
}
function initSearch(){
  if(searchInit) return; searchInit = true;
  const inp = $('#gSearch'), drop = $('#gSearchDrop');
  let best = null, navd = false;   // best Main PL of the query; navd = the arrow keys moved onto a SKU row
  const renderDrop = () => {
    const q = inp.value.trim().toLowerCase();
    if(q.length < 2){ drop.hidden = true; hits = []; best = null; return; }
    // product lines whose name contains the query; Enter picks the best Main PL (the highlighted row)
    const plHits = plMatches(q).slice(0, 6); best = plHits.find(e => e.kind === 'mainPL') || null; navd = false;
    hits = ROWS.filter(r => gsHay(r).includes(q))
      .sort((a, b) => (b.sku.toLowerCase() === q) - (a.sku.toLowerCase() === q) || (b.actualGMV || 0) - (a.actualGMV || 0)).slice(0, 14);
    hl = best ? -1 : hits.length ? 0 : -1;
    const plRows = plHits.map(e => `<div class="gs-item gs-pl${e === best ? ' hl' : ''}" data-pl="${e.kind}" data-name="${esc(e.name)}"><b class="gs-tag">${e.tag}</b><span class="nm">${esc(e.name)}</span><span class="asin">${e.n} SKU</span>${e === best ? '<span class="gs-go">↵ Enter</span>' : ''}</div>`).join('');
    drop.innerHTML = plRows + (hits.length ? hits.map((r, i) => `<div class="gs-item${i === hl ? ' hl' : ''}" data-sku="${esc(r.sku)}"><b>${esc(r.sku)}</b><span class="asin">${esc(r.asin || '')}</span><span class="nm">${esc(r.productName || '')}</span></div>`).join('') : plRows ? '' : '<div class="gs-item">Không tìm thấy</div>')
      + `<div class="gs-item" data-text="1" style="color:var(--muted)">↵ Lọc tất cả kết quả chứa “${esc(inp.value.trim())}”</div>`;
    drop.hidden = false;
  };
  inp.addEventListener('input', renderDrop);
  inp.addEventListener('focus', renderDrop);
  inp.addEventListener('keydown', e => {
    if(e.key === 'ArrowDown' || e.key === 'ArrowUp'){ e.preventDefault(); if(!hits.length) return; navd = true; hl = e.key === 'ArrowDown' ? (hl + 1) % hits.length : (hl <= 0 ? hits.length - 1 : hl - 1);
      $$('#gSearchDrop .gs-item.hl').forEach(el => el.classList.toggle('hl', false));
      const row = $$('#gSearchDrop .gs-item[data-sku]')[hl]; if(row){ row.classList.add('hl'); row.scrollIntoView({block: 'nearest'}); } }
    else if(e.key === 'Enter'){
      e.preventDefault();
      const q = inp.value.trim().toLowerCase();
      if(!q){ setGS({}); return; }
      const exact = ROWS.find(r => r.sku.toLowerCase() === q || (r.asin || '').toLowerCase() === q);
      const pls = q.length >= 2 ? plMatches(q) : [], main = pls.find(x => x.kind === 'mainPL'), oldExact = pls.find(x => x.kind === 'subPL' && x.name.toLowerCase() === q);
      if(exact) setGS({sku: exact.sku});
      else if(navd && hits[hl]) setGS({sku: hits[hl].sku});                 // the user moved onto a SKU row
      else if(main) setGS({pl: {kind: main.kind, name: main.name}});        // "cable" -> the matching Main PL
      else if(oldExact) setGS({pl: {kind: oldExact.kind, name: oldExact.name}});
      else if(hits.length === 1) setGS({sku: hits[0].sku});
      else setGS({text: inp.value.trim()});
    }
    else if(e.key === 'Escape'){ drop.hidden = true; }
  });
  drop.addEventListener('mousedown', e => {
    const it = e.target.closest('.gs-item'); if(!it) return; e.preventDefault();
    if(it.dataset.pl) setGS({pl: {kind: it.dataset.pl, name: it.dataset.name}});
    else if(it.dataset.sku) setGS({sku: it.dataset.sku}); else if(it.dataset.text) setGS({text: inp.value.trim()});
  });
  document.addEventListener('click', e => { if(!e.target.closest('.gsearch')) drop.hidden = true; });
}
function setGS(o){
  GS.sku = o.sku || null; GS.pl = o.sku ? null : (o.pl || null); GS.text = o.sku || o.pl ? '' : (o.text || '');
  $('#gSearchDrop').hidden = true;
  $('#gSearch').value = GS.sku || (GS.pl ? GS.pl.name : GS.text);
  const label = GS.sku ? (GS.sku + ' · ' + ((skuInfo(GS.sku) || {}).productName || '').slice(0, 38)) : GS.pl ? (GS.pl.kind === 'mainPL' ? 'Main PL' : 'Old PL') + ': ' + GS.pl.name : GS.text ? '“' + GS.text + '”' : '';
  $('#gSearchChip').innerHTML = label ? `<span class="gs-chip">Đang lọc: ${esc(label)} <button type="button" aria-label="Bỏ lọc tìm kiếm" id="gsClear">×</button></span>` : '';
  const b = $('#gsClear'); if(b) b.onclick = () => setGS({});
  if(GS.sku && V2.activeTab === 'perf') SP.openedFor = GS.sku;   // renderSP must not open a second modal
  rerenderAllTabs();
  if(GS.sku && V2.activeTab === 'perf') openSkuDetail(GS.sku);
}
function rerenderAllTabs(){
  try { renderAll(); } catch(e){ console.warn(e); }
  try { renderAdsTab(); } catch(e){ console.warn(e); }
  SPdirty = true; WRdirty = true; ADSdirty = true;
  V2.onTab(V2.activeTab, true);
}

// =====================================================================
// Tracking Target extras: Lost sales / Tồn cao + issue flags (action labels, ?issue= filter)
// =====================================================================
let issueFilter = null;
function priceOf(r){ return r.rrp > 0 ? r.rrp : (r.normalAsp > 0 ? r.normalAsp : (r.actualUnits ? r.actualGMV / r.actualUnits : 0)); }
// ---------------------------------------------------------------------
// Lost sales / tồn cao (replaces the DOC table). Always measured against the target.
//   Demand   = weekly target (targets_weekly) for the days left of the month; monthly target spread
//              evenly when a SKU has no weekly split
//   Supply   = current stock + incoming per week (new ETA). "ETA thận trọng" (default): goods already
//              past their ETA / due this week arrive one week later, because ETAs keep slipping
//   Lost     = day by day, demand the stock cannot cover × target price (target GMV ÷ target units)
//   Kế hoạch = the same simulation with the forecast baseline (inventory file used for the target:
//              forecast_baseline_*, else an inventory snapshot): lost if goods had come as planned;
//              "do hàng trễ" = lost − lost theo kế hoạch
//   Δ tồn    = (tồn hiện tại + hàng về trong tháng + đã bán từ mốc) − (tồn mốc + hàng về trong tháng theo mốc)
//   Tồn dư   = stock left at month end in the same simulation; potential GMV = tồn dư × giá target
// ---------------------------------------------------------------------
const LS = { key: '', data: null, loading: false, open: new Set(), openX: new Set(), rows: [], base: null, eta: 'safe', tab: 'lost', how: false };
try { LS.base = localStorage.getItem('lsBase') || null; LS.eta = localStorage.getItem('lsEta') || 'safe'; LS.tab = localStorage.getItem('lsTab') === 'excess' ? 'excess' : 'lost'; } catch(_){}
const monthEndOf = m => addDaysIso(addMonthsIsoV2(m, 1), -1);
function addMonthsIsoV2(m, n){ const d = new Date(m + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); }
const daysIncl = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
const amzUrl = asin => 'https://www.amazon.com/dp/' + encodeURIComponent(asin);
// SKU → listing link (opens Amazon; clicks do not reach the row)
function skuLink(sku, asin){ const a = asin || (skuInfo(sku) || {}).asin; return a ? `<a href="${amzUrl(a)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" title="Mở listing ${esc(a)} trên Amazon" style="color:var(--navy);font-weight:700;text-decoration:none;border-bottom:1px dashed var(--navy)">${esc(sku)}</a>` : `<b>${esc(sku)}</b>`; }
V2.skuLink = skuLink;
async function lsLoad(month){
  const asOf = V2.state.maxDate || todayISO(), mEnd = monthEndOf(month);
  const [bases, dates, tw, lines, prices, keepa, keepaApi] = await Promise.all([
    rpcAll('forecast_baseline_months', {}).catch(() => []),
    rpcAll('inventory_snapshot_dates', {}).catch(() => []),
    selectAll('targets_weekly', q => q.gte('week_start', addDaysIso(month, -6)).lte('week_start', mEnd)).catch(() => []),
    selectAll('incoming_detail', q => q.eq('country', 'USA'), 'sku,qty,eta_salable_date,eta_salable_original,on_time_status').catch(() => []),   // the 5 of ~30 columns used below
    selectAll('price_reference', null, 'sku,rrp_ref').catch(() => []),
    selectAll('keepa_prices', null, 'asin,sku,buybox_current,keepa_updated_at').catch(() => []),   // priceNow / issue monitor read only these
    // ordered: pull-keepa rewrites rows all the time, and unordered pages could miss some. A failed read leaves the prices of keepa_prices
    selectAll('keepa_products', q => q.order('asin'), 'asin,buybox,keepa_last_update,no_listing').catch(e => { console.warn('keepa_products', e); return []; }),
  ]);
  // baseline options: the forecast file of the month first, then inventory snapshots
  const opts = [];
  bases.filter(b => String(b.month).slice(0, 10) === month).forEach(b => opts.push({id: 'file:' + month, label: `File forecast ${month.slice(5, 7)}/${month.slice(0, 4)} (${dm(String(b.as_of || '').slice(0, 10) || month)} ${String(b.as_of || '').slice(11, 16)})`, kind: 'file', date: String(b.as_of || month).slice(0, 10)}));
  dates.filter(d => d.has_incoming).map(d => String(d.snapshot_date).slice(0, 10)).forEach(d => opts.push({id: 'snap:' + d, label: 'Snapshot ' + dm(d), kind: 'snap', date: d}));
  const base = opts.find(o => o.id === LS.base) || opts[0] || null;
  let bStock = new Map(), bInc = [];
  if(base && base.kind === 'file'){
    const [a, b] = await Promise.all([selectAll('forecast_baseline_inventory', q => q.eq('month', month)), selectAll('forecast_baseline_incoming', q => q.eq('month', month))]);
    a.forEach(x => bStock.set(x.sku, (+x.salable_y4a || 0) + (+x.salable_amz || 0)));
    bInc = b.map(x => ({sku: x.sku, week: String(x.week_start).slice(0, 10), qty: (+x.qty_y4a || 0) + (+x.qty_amz || 0)}));
  } else if(base){
    const [a, b] = await Promise.all([selectAll('inventory_snapshot', q => q.eq('snapshot_date', base.date)), selectAll('incoming_weekly', q => q.eq('snapshot_date', base.date).lte('week_start', mEnd))]);
    a.forEach(x => bStock.set(x.sku, (+x.salable_y4a || 0) + (+x.salable_amz || 0)));
    bInc = b.map(x => ({sku: x.sku, week: String(x.week_start).slice(0, 10), qty: (+x.qty_y4a || 0) + (+x.qty_amz || 0)}));
  }
  const soldSince = base && base.date < asOf ? await rpcAll('sales_by_sku', {p_from: addDaysIso(base.date, 1), p_to: asOf}) : [];
  const by = (a, f) => { const m = new Map(); a.forEach(x => m.set(x.sku, (m.get(x.sku) || 0) + f(x))); return m; };
  const group = a => { const m = new Map(); a.forEach(x => { if(!m.has(x.sku)) m.set(x.sku, []); m.get(x.sku).push(x); }); return m; };
  // current price vs the fixed reference price (Optimal Pricing col U), Buy Box from Keepa (col Z)
  const ref = new Map(prices.map(p => [p.sku, p]));
  const maps = priceMaps(keepa, keepaApi);
  V2.state.priceCheck = {ref, ...maps, loaded: true, keepaAt: [...maps.kByAsin.values()].reduce((m, k) => k.keepa_updated_at > m ? k.keepa_updated_at : m, '')};
  return {opts, base, month, mEnd, asOf, bStock, bInc: group(bInc), tw: group(tw.map(x => ({...x, week_start: String(x.week_start).slice(0, 10), period_start: String(x.period_start || x.week_start).slice(0, 10), period_end: String(x.period_end || addDaysIso(String(x.week_start).slice(0, 10), 6)).slice(0, 10)}))),
    sold: by(soldSince, x => +x.units || 0),
    slipOut: by(lines.filter(l => l.eta_salable_original && l.eta_salable_original <= mEnd && l.eta_salable_date > mEnd), x => +x.qty || 0),
    overdue: by(lines.filter(l => l.on_time_status === 'delay vs current'), x => +x.qty || 0)};
}
// target units per day from the weekly split (or the monthly target spread evenly)
function demandOf(r, D){
  const w = (D.tw.get(r.sku) || []).filter(x => x.period_end >= D.month && x.period_start <= D.mEnd);
  if(w.length) return day => { const x = w.find(x => day >= x.period_start && day <= x.period_end); return x ? (+x.target_units || 0) / daysIncl(x.period_start, x.period_end) : 0; };
  const per = (r.targetUnits || 0) / daysIncl(D.month, D.mEnd); return () => per;
}
// target GMV from the month start up to a day (weekly split when there is one)
function targetGmvTo(r, D, day){
  const w = (D.tw.get(r.sku) || []).filter(x => x.period_end >= D.month && x.period_start <= D.mEnd);
  if(!w.length) return (r.targetGMV || 0) * Math.max(0, daysIncl(D.month, day)) / daysIncl(D.month, D.mEnd);
  return w.reduce((t, x) => { const a = x.period_start < D.month ? D.month : x.period_start, b = x.period_end < day ? x.period_end : day;
    return b < a ? t : t + (+x.target_gmv || 0) * daysIncl(a, b) / daysIncl(x.period_start, x.period_end); }, 0);
}
function simulate(start, arrivals, dem, from, to){   // arrivals: Map day → units
  let st = start, lost = 0, first = null;
  for(let day = from; day <= to; day = addDaysIso(day, 1)){
    st += arrivals.get(day) || 0;
    const d = dem(day), miss = Math.max(0, d - st);
    if(miss > 1e-9 && first === null) first = day;
    lost += miss; st = Math.max(0, st - d);
  }
  return {lost, first, left: st};
}
function lsCompute(rows, D){
  const from = addDaysIso(D.asOf, 1), wk0 = sundayOf(from);
  const shift = LS.eta === 'safe' ? 7 : 0;
  return rows.map(r => {
    const price = r.targetUnits > 0 && r.targetGMV > 0 ? r.targetGMV / r.targetUnits : priceOf(r);
    const stock = Math.max(0, stockOf(r)), dem = demandOf(r, D);
    // supply now: incoming per week (latest snapshot); weeks already started (incl. goods past ETA) arrive now (+7 days in safe mode)
    const inc = (V2.state.incoming.get(r.sku) || []).filter(w => w.week <= D.mEnd);
    const arr = new Map(); inc.forEach(w => { const d = w.week <= wk0 ? addDaysIso(from, shift) : w.week; arr.set(d, (arr.get(d) || 0) + w.qty); });
    const now = simulate(stock, arr, dem, from, D.mEnd);
    const incNow = inc.reduce((t, w) => t + w.qty, 0);
    // supply as planned at the forecast baseline
    const bi = (D.bInc.get(r.sku) || []).filter(w => w.week <= D.mEnd), bStock = D.bStock.get(r.sku) || 0, sold = D.sold.get(r.sku) || 0;
    const parr = new Map(); let pStart = bStock - sold;
    bi.forEach(w => { if(w.week <= wk0) pStart += w.qty; else parr.set(w.week, (parr.get(w.week) || 0) + w.qty); });
    const plan = D.base ? simulate(Math.max(0, pStart), parr, dem, from, D.mEnd) : {lost: 0, left: 0};
    const incF = bi.reduce((t, w) => t + w.qty, 0);
    const delta = stock + incNow + sold - (bStock + incF);
    const need = Math.max(0, (r.targetUnits || 0) - (r.actualUnits || 0));
    const delayLost = Math.max(0, now.lost - plan.lost);
    return {r, sku: r.sku, asin: r.asin, pl: r.mainPL || 'Unclassified', name: r.productName || '', pic: r.pic, price, stock, incNow, stockF: bStock, incF, sold, delta, need,
      lost: now.lost, lostGmv: now.lost * price, firstShort: now.first, planLost: plan.lost, delayGmv: delayLost * price, planGmv: Math.min(now.lost, plan.lost) * price,
      surplus: now.left, potGmv: now.left * price, doc: r.docDays, slipOut: D.slipOut.get(r.sku) || 0, overdue: D.overdue.get(r.sku) || 0};
  });
}
function renderDocStats(rows){
  const el = $('#supplyCard'); if(!el) return;
  LS.rows = rows;
  const month = document.getElementById('fMonth').value;
  const key = month + '|' + (LS.base || '') + '|' + (V2.state.maxDate || '') + '|' + (V2.state.incomingAsOf || '');
  const head = (sub, ctrl) => `<div class="sc-top"><div class="sc-ttl"><h3>Tồn kho vs target</h3>${sub ? `<div class="sc-sub">${sub}</div>` : ''}</div>${ctrl || ''}</div>`;
  if(LS.key !== key && !LS.loading){
    LS.loading = true; el.innerHTML = head('') + '<div class="sc-empty">Đang tải target tuần, tồn kho lúc forecast và giá…</div>';
    lsLoad(month).then(d => { LS.data = d; LS.key = key; }).catch(e => { LS.data = {error: e}; LS.key = key; }).finally(() => { LS.loading = false; defsCache = issueDefs(); renderDocStats(LS.rows); });
    return;
  }
  if(LS.loading) return;
  const D = LS.data || {};
  if(D.error){ el.innerHTML = head('') + `<div class="sc-empty">${missingSchema(D.error) ? 'Cần chạy <b>supabase_pricing_baseline.sql</b> và <b>supabase_inventory_tracking.sql</b>.' : 'Không tải được: ' + esc(D.error.message || D.error)}</div>`; return; }
  const X = lsCompute(rows, D);
  const n0 = v => fmtInt(Math.round(v)), sgn = v => (v > 0 ? '+' : '') + n0(v), red = v => v >= 0.5 ? `<b style="color:var(--red)">${f$(v)}</b>` : '—';
  const group = (list, val) => { const g = new Map(); list.forEach(x => { const a = g.get(x.pl) || {pl: x.pl, items: [], stock: 0, delta: 0, units: 0, gmv: 0, delay: 0, plan: 0, inc: 0, docN: 0, docS: 0};
    a.items.push(x); a.stock += x.stock; a.delta += x.delta; a.inc += x.incNow; a.units += val === 'lost' ? x.lost : x.surplus; a.gmv += val === 'lost' ? x.lostGmv : x.potGmv; a.delay += x.delayGmv; a.plan += x.planGmv;
    if(isNum(x.doc) && isFinite(x.doc)){ a.docN += x.stock; a.docS += x.doc * x.stock; } g.set(x.pl, a); });
    return [...g.values()].sort((a, b) => b.gmv - a.gmv); };
  const docTxt = v => !isNum(v) ? '—' : !isFinite(v) ? '∞' : v > 999 ? '>999' : Math.round(v) + 'd';
  // ---- numbers of both views: they are the two tabs' headline
  const L = X.filter(x => x.lost >= 0.5), GL = group(L, 'lost'), totL = L.reduce((t, x) => t + x.lostGmv, 0), totD = L.reduce((t, x) => t + x.delayGmv, 0);
  const tgtLeft = X.reduce((t, x) => t + x.need * x.price, 0), unitsL = L.reduce((t, x) => t + x.lost, 0), slipL = L.reduce((t, x) => t + x.slipOut, 0);
  const E = X.filter(x => x.surplus >= 1 && x.potGmv >= 1), GE = group(E, 'excess'), totE = E.reduce((t, x) => t + x.potGmv, 0), unitsE = E.reduce((t, x) => t + x.surplus, 0), doc90 = E.filter(x => x.doc > 90).length;
  const tab = LS.tab === 'excess' ? 'excess' : 'lost';
  const ico = d => `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {open: ico('<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>'), shut: ico('<path d="m7 20 5-5 5 5M7 4l5 5 5-5"/>'), info: ico('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'), clock: ico('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>')};
  const kpi = (k, label, val, chip, meta) => `<button type="button" role="tab" class="sc-kpi ${k}" id="scTab-${k}" data-tab="${k}" aria-selected="${tab === k}" aria-controls="scPanel" tabindex="${tab === k ? 0 : -1}">
      <span class="k"><i class="dot" aria-hidden="true"></i>${label}</span><span class="vr"><span class="v">${val}</span>${chip ? `<span class="c">${chip}</span>` : ''}</span><span class="m">${meta}</span></button>`;
  const pick = `<select id="lsBase" aria-label="Mốc forecast">${D.opts.map(o => `<option value="${o.id}"${D.base && o.id === D.base.id ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  const segBtn = (v, t) => `<button type="button" data-eta="${v}" aria-pressed="${LS.eta === v}">${t}</button>`;
  const ctrl = `<div class="sc-set" role="group" aria-label="Giả định của mô phỏng"><span class="sc-set-t">Giả định</span>
      <label class="sc-opt"><span>Mốc forecast</span>${pick}</label>
      <span class="sc-opt"><span id="lblEta">ETA hàng đã quá hạn</span>${tipI('Hàng đã quá ETA / đến hạn tuần này: <b>Thận trọng</b> = coi như về trễ thêm 1 tuần; <b>Theo tracker</b> = giữ ngày trong file.')}<span class="sc-seg" role="group" aria-labelledby="lblEta">${segBtn('safe', 'Thận trọng +1 tuần')}${segBtn('file', 'Theo tracker')}</span></span></div>`;
  // split bar of the selected view: lost = late goods vs short even on plan; excess = GMV of SKUs > 90 days of cover vs the rest
  const split = (a, aLbl, aVal, bLbl, bVal, b) => { const t = a + b, pa = t > 0 ? a / t * 100 : 0;
    return `<div class="sc-split-w"><div class="sc-split" role="img" aria-label="${aLbl} ${Math.round(pa)}%, ${bLbl} ${Math.round(100 - pa)}%"><i style="width:${pa.toFixed(1)}%"></i><b style="width:${(100 - pa).toFixed(1)}%"></b></div>
      <div class="sc-leg"><span class="a"><u></u>${aLbl} <b>${aVal}</b></span><span class="b"><u></u>${bLbl} <b>${bVal}</b></span></div></div>`; };
  const e90 = E.filter(x => x.doc > 90).reduce((t, x) => t + x.potGmv, 0);
  const stats = tab === 'lost'
    ? (D.base && totL > 0 ? split(totD, 'Do hàng trễ', f$(totD), 'Thiếu từ kế hoạch', f$(totL - totD), totL - totD) : '<span class="sc-note">Chưa có mốc forecast để tách nguyên nhân</span>') + (slipL ? `<span class="sc-slip">${ICON.clock}<b>${n0(slipL)}</b> units bị lùi ETA khỏi tháng</span>` : '')
    : (totE > 0 ? split(e90, 'DOC > 90 ngày', f$(e90), 'Còn lại', f$(totE - e90), totE - e90) : '<span class="sc-note">Không có SKU dư tồn</span>');
  const how = tab === 'lost'
    ? `So với <b>target tuần</b> ${dm(addDaysIso(D.asOf, 1))} → ${dm(D.mEnd)}: mỗi ngày, phần target units mà tồn + hàng về (theo ETA) không đủ bán × giá target (target GMV ÷ units). <b>Do hàng trễ</b> = lost sẽ không có nếu hàng về đúng mốc forecast; <b>Thiếu từ kế hoạch</b> = vẫn thiếu dù hàng về đúng kế hoạch. <b>Δ tồn</b> = (tồn nay + hàng về + đã bán từ mốc) − (tồn mốc + hàng về theo mốc).`
    : `<b>Tồn dư cuối tháng</b> = tồn còn lại tới ${dm(D.mEnd)} sau khi bán đủ target tuần (cùng mô phỏng với Lost sales). <b>Potential GMV</b> = tồn dư × giá target: GMV kéo thêm được nếu đẩy deal / ads. <b>Δ tồn</b> dương = nhiều hàng hơn lúc làm target. <b>DOC</b> = tồn ÷ tốc độ bán 5 tuần.`;
  const openSet = tab === 'lost' ? LS.open : LS.openX, groups = tab === 'lost' ? GL : GE, allOpen = groups.length > 0 && groups.every(g => openSet.has(g.pl));
  // ---- table of the selected tab
  let table;
  if(tab === 'lost'){
    table = `<table class="ls-table"><thead><tr><th>Product line / SKU</th><th class="num">Tồn hiện tại</th><th class="num">Hàng về trong tháng</th><th class="num">Δ tồn vs forecast</th><th class="num">Units thiếu</th><th class="num">Lost GMV</th><th class="num">Do hàng trễ</th></tr></thead><tbody>
    ${GL.map(g => `<tr class="ls-pl clickable" data-pl="${esc(g.pl)}" tabindex="0" aria-expanded="${LS.open.has(g.pl)}"><td><span class="tw">${LS.open.has(g.pl) ? '▾' : '▸'}</span><b>${esc(g.pl)}</b> <span class="v2-note">${g.items.length} SKU</span></td><td class="num">${n0(g.stock)}</td><td class="num">${n0(g.inc)}</td>
        <td class="num" style="color:${g.delta < 0 ? 'var(--red)' : 'var(--green)'}">${sgn(g.delta)}</td><td class="num">${n0(g.units)}</td><td class="num">${red(g.gmv)}</td><td class="num">${g.delay >= 0.5 ? f$(g.delay) : '—'}</td></tr>` +
      (LS.open.has(g.pl) ? g.items.sort((a, b) => b.lostGmv - a.lostGmv).map(x => `<tr class="ls-sku clickable" data-sku="${esc(x.sku)}" title="${esc(x.name)} · PIC ${esc(x.pic)} · mốc forecast: tồn ${n0(x.stockF)} + về ${n0(x.incF)} · đã bán từ mốc ${n0(x.sold)} · target còn lại ${n0(x.need)} · giá target ${f$2(x.price)}${x.firstShort ? ' · thiếu hàng từ ' + dm(x.firstShort) : ''}">
          <td style="padding-left:30px">${skuLink(x.sku, x.asin)} <span class="v2-note">${esc(x.name.slice(0, 28))}</span>${x.slipOut ? ` <span class="rec p1">${n0(x.slipOut)} u trễ ra khỏi tháng</span>` : ''}${x.overdue ? ` <span class="rec p2">${n0(x.overdue)} u quá ETA</span>` : ''}</td>
          <td class="num">${n0(x.stock)}</td><td class="num">${n0(x.incNow)}</td><td class="num" style="color:${x.delta < 0 ? 'var(--red)' : 'var(--green)'}">${sgn(x.delta)}</td><td class="num">${n0(x.lost)}${x.firstShort ? `<span class="v2-note" style="display:block">từ ${dm(x.firstShort)}</span>` : ''}</td><td class="num">${red(x.lostGmv)}</td><td class="num">${x.delayGmv >= 0.5 ? f$(x.delayGmv) : '—'}</td></tr>`).join('') : '')).join('')
      || '<tr><td colspan="7" class="sc-empty">Không SKU nào thiếu hàng so với target còn lại.</td></tr>'}
    ${GL.length ? `<tr class="ls-tot"><td>Tổng</td><td class="num">${n0(GL.reduce((t, g) => t + g.stock, 0))}</td><td class="num">${n0(GL.reduce((t, g) => t + g.inc, 0))}</td><td class="num">${sgn(GL.reduce((t, g) => t + g.delta, 0))}</td><td class="num">${n0(GL.reduce((t, g) => t + g.units, 0))}</td><td class="num" style="color:var(--red)">${f$(totL)}</td><td class="num">${f$(totD)}</td></tr>` : ''}
    </tbody></table>`;
  } else {
    table = `<table class="ls-table"><thead><tr><th>Product line / SKU</th><th class="num">Tồn hiện tại</th><th class="num">Δ tồn vs forecast</th><th class="num">Tồn dư cuối tháng</th><th class="num">Potential GMV</th><th class="num">DOC</th></tr></thead><tbody>
    ${GE.map(g => `<tr class="ls-pl clickable" data-plx="${esc(g.pl)}" tabindex="0" aria-expanded="${LS.openX.has(g.pl)}"><td><span class="tw">${LS.openX.has(g.pl) ? '▾' : '▸'}</span><b>${esc(g.pl)}</b> <span class="v2-note">${g.items.length} SKU</span></td><td class="num">${n0(g.stock)}</td>
        <td class="num" style="color:${g.delta < 0 ? 'var(--red)' : 'var(--green)'}">${sgn(g.delta)}</td><td class="num">${n0(g.units)}</td><td class="num"><b style="color:var(--green)">${f$(g.gmv)}</b></td><td class="num">${g.docN ? docTxt(g.docS / g.docN) : '—'}</td></tr>` +
      (LS.openX.has(g.pl) ? g.items.sort((a, b) => b.potGmv - a.potGmv).map(x => `<tr class="ls-sku clickable" data-sku="${esc(x.sku)}" title="${esc(x.name)} · PIC ${esc(x.pic)} · hàng về trong tháng ${n0(x.incNow)} · target còn lại ${n0(x.need)} · giá target ${f$2(x.price)}">
          <td style="padding-left:30px">${skuLink(x.sku, x.asin)} <span class="v2-note">${esc(x.name.slice(0, 30))}</span></td><td class="num">${n0(x.stock)}</td><td class="num" style="color:${x.delta < 0 ? 'var(--red)' : 'var(--green)'}">${sgn(x.delta)}</td>
          <td class="num">${n0(x.surplus)}</td><td class="num">${f$(x.potGmv)}</td><td class="num"${x.doc > 90 ? ' style="color:var(--red);font-weight:800"' : ''}>${docTxt(x.doc)}</td></tr>`).join('') : '')).join('')
      || '<tr><td colspan="6" class="sc-empty">Không có SKU dư tồn.</td></tr>'}
    ${GE.length ? `<tr class="ls-tot"><td>Tổng</td><td class="num">${n0(GE.reduce((t, g) => t + g.stock, 0))}</td><td class="num">${sgn(GE.reduce((t, g) => t + g.delta, 0))}</td><td class="num">${n0(GE.reduce((t, g) => t + g.units, 0))}</td><td class="num" style="color:var(--green)">${f$(totE)}</td><td></td></tr>` : ''}
    </tbody></table>`;
  }
  const scrolled = el.querySelector('.tablewrap'), keepTop = scrolled ? scrolled.scrollTop : 0;
  el.innerHTML = head(`Mô phỏng ${dm(addDaysIso(D.asOf, 1))} → ${dm(D.mEnd)} theo target tuần`, ctrl) +
    `<div class="sc-kpis" role="tablist" aria-label="Góc nhìn: thiếu hàng hay dư tồn">
      ${kpi('lost', 'Lost sales · thiếu hàng', f$(totL), tgtLeft ? fP(totL / tgtLeft, 1) + ' target còn lại' : '', `${L.length} SKU · ${n0(unitsL)} units thiếu`)}
      ${kpi('excess', 'Tồn cao · dư cuối tháng', f$(totE), doc90 ? doc90 + ' SKU DOC > 90 ngày' : '', `Potential GMV · ${E.length} SKU · ${n0(unitsE)} units dư`)}
    </div>
    <div class="sc-tools"><div class="sc-stats">${stats}</div>
      <div class="sc-acts">${groups.length ? `<button type="button" class="sc-btn" id="scToggleAll">${allOpen ? ICON.shut + 'Thu gọn tất cả' : ICON.open + 'Mở tất cả product line'}</button>` : ''}<button type="button" class="sc-btn${LS.how ? ' on' : ''}" id="scHow" aria-expanded="${LS.how}" aria-controls="scHowBox">${ICON.info}Cách tính</button></div></div>
    <div class="sc-how" id="scHowBox"${LS.how ? '' : ' hidden'}>${how}</div>
    <div class="tablewrap sc-table" id="scPanel" role="tabpanel" aria-labelledby="scTab-${tab}" style="max-height:480px">${table}</div>`;
  const wrap = el.querySelector('.tablewrap'); if(wrap) wrap.scrollTop = keepTop;
  const b = $('#lsBase'); if(b) b.onchange = e => { LS.base = e.target.value; try { localStorage.setItem('lsBase', LS.base); } catch(_){} LS.key = ''; renderDocStats(LS.rows); };
  el.querySelectorAll('.sc-seg button').forEach(bn => bn.onclick = () => { if(LS.eta === bn.dataset.eta) return; LS.eta = bn.dataset.eta; try { localStorage.setItem('lsEta', LS.eta); } catch(_){} renderDocStats(LS.rows); const again = el.querySelector(`.sc-seg button[data-eta="${LS.eta}"]`); if(again) again.focus(); });
  const goTab = k => { LS.tab = k; try { localStorage.setItem('lsTab', LS.tab); } catch(_){} renderDocStats(LS.rows); const again = el.querySelector(`.sc-kpi[data-tab="${LS.tab}"]`); if(again) again.focus(); };
  el.querySelectorAll('.sc-kpi').forEach(t => { t.onclick = () => goTab(t.dataset.tab); t.onkeydown = e => { if(e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End'){ e.preventDefault(); goTab(e.key === 'ArrowRight' || e.key === 'End' ? 'excess' : 'lost'); } }; });
  const how_ = $('#scHow'); if(how_) how_.onclick = () => { LS.how = !LS.how; how_.setAttribute('aria-expanded', LS.how); how_.classList.toggle('on', LS.how); $('#scHowBox').hidden = !LS.how; };
  const all = $('#scToggleAll'); if(all) all.onclick = () => { allOpen ? openSet.clear() : groups.forEach(g => openSet.add(g.pl)); renderDocStats(LS.rows); };
  const toggle = (set, k) => { set.has(k) ? set.delete(k) : set.add(k); renderDocStats(LS.rows); const tr = [...el.querySelectorAll('tr.ls-pl')].find(x => (x.dataset.pl || x.dataset.plx) === k); if(tr) tr.focus(); };
  el.querySelectorAll('tr[data-pl]').forEach(t => { t.onclick = () => toggle(LS.open, t.dataset.pl); t.onkeydown = e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); toggle(LS.open, t.dataset.pl); } }; });
  el.querySelectorAll('tr[data-plx]').forEach(t => { t.onclick = () => toggle(LS.openX, t.dataset.plx); t.onkeydown = e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); toggle(LS.openX, t.dataset.plx); } }; });
  el.querySelectorAll('tr.ls-sku').forEach(t => t.onclick = () => setGS({sku: t.dataset.sku}));
}

// SKU-level issue flags. Source noted per flag so the team knows what to trust.
const NOTE_RX = { zip: /zip ?code|zipcode|block zip|block sale/i, ship: /shipping|giao hàng|1-2 days|available in/i, listing: /bung listing|suppress|mất badge|badge|item highlight|listing bị|merge listing|bị block/i };
// The PIC's Lost estimates ("Lost ~$1,000", "giảm 75%") and the issue tiles are on the portal home page (home.js);
// here the same note patterns only drive the zip / shipping / listing flags of the SKU table.
function notesMentions(){
  const out = { zip: new Set(), ship: new Set(), listing: new Set() }, wk = { zip: new Map(), ship: new Map(), listing: new Map() };
  [...(V2.state.notes || [])].sort((a, b) => String(a.week_start).localeCompare(String(b.week_start))).forEach(n => {
    String(n.issue_text || '').split(/\n+/).forEach(line => {
      const skus = [...new Set((line.match(/\b[A-Z0-9]{4}\b/g) || []).filter(x => /[A-Z]/.test(x) && skuInfo(x)))];
      if(!skus.length) return;
      Object.keys(NOTE_RX).forEach(k => { if(NOTE_RX[k].test(line)) skus.forEach(s => { out[k].add(s); wk[k].set(s, String(n.week_start).slice(0, 10)); }); });
    });
  });
  const R = V2.state.resolved;   // handled and not mentioned again since
  if(R && R.size) Object.keys(wk).forEach(k => wk[k].forEach((w, s) => { const x = R.get(k + '|' + s); if(x && String(x.seen_week).slice(0, 10) >= w) out[k].delete(s); }));
  return out;
}
// a timestamp in ms; one without a time zone is UTC (keepa_prices.keepa_updated_at)
function utcMs(s){
  if(!s) return NaN;
  const iso = String(s).replace(' ', 'T');
  return Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(iso) ? iso : iso + 'Z');
}
// Keepa reaches the database twice: the Excel export (keepa_prices) and the hourly API pull (keepa_products). Per ASIN the newer
// snapshot counts, as a whole: true = use the API row p, false = stay with the export row k (undefined = none). The Market tab asks this too.
function keepaApiNewer(p, k){
  const at = p.keepa_last_update;
  return !(p.no_listing || (k && (!at || utcMs(k.keepa_updated_at) >= utcMs(at))));
}
// keepa_prices and keepa_products rows → the two maps priceNow reads. A newer row without a Buy Box stays without one: the older price is not used
function priceMaps(keepa, api){
  const kByAsin = new Map(keepa.map(k => [k.asin, k])), kBySku = new Map();
  (api || []).forEach(p => { const k = kByAsin.get(p.asin); if(keepaApiNewer(p, k)) kByAsin.set(p.asin, {asin: p.asin, sku: k ? k.sku : null, buybox_current: p.buybox ?? null, keepa_updated_at: p.keepa_last_update}); });
  kByAsin.forEach(k => { if(k.sku && k.buybox_current != null && !kBySku.has(k.sku)) kBySku.set(k.sku, k); });
  return {kByAsin, kBySku};
}
// Buy Box now (Keepa col Z) vs reference RRP (Optimal Pricing col U); fallback: ASP 7 days / RRP of the target file
// P: the maps to look the prices up in; default = those Tracking Target has loaded
function priceNow(r, P){
  P = P || V2.state.priceCheck || {};
  const ref = P.ref && P.ref.get(r.sku);
  const k = (P.kByAsin && r.asin && P.kByAsin.get(r.asin)) || (P.kBySku && P.kBySku.get(r.sku));
  const refPrice = ref && ref.rrp_ref > 0 ? +ref.rrp_ref : (r.rrp > 0 ? r.rrp : null);
  const cur = k && k.buybox_current > 0 ? +k.buybox_current : (r.sig && r.sig.units7 >= 3 && isNum(r.sig.asp7) ? r.sig.asp7 : null);
  return {cur, ref: refPrice, curSrc: k && k.buybox_current > 0 ? 'Buy Box (Keepa)' : 'ASP 7 ngày', refSrc: ref && ref.rrp_ref > 0 ? 'RRP tham chiếu (Optimal Pricing)' : 'RRP target file'};
}
V2.priceNow = priceNow; V2.priceMaps = priceMaps; V2.keepaApiNewer = keepaApiNewer;
function issueDefs(){
  const nm = notesMentions();
  return [
    {key:'blockAds', label:'Ineligible ads', src:'Target file', test:r => /block/i.test(r.blockAds || '') && !/not predominantly|no observation/i.test(r.blockAds || ''), sev:'crit'},
    {key:'zip', label:'Block zipcode', src:'Ghi chú PIC', test:r => nm.zip.has(r.sku), sev:'crit'},
    {key:'ship', label:'Long shipping time', src:'Ghi chú PIC', test:r => nm.ship.has(r.sku), sev:'warn'},
    {key:'listing', label:'Bung / lỗi listing', src:'Ghi chú PIC', test:r => nm.listing.has(r.sku), sev:'warn'},
    // one price issue, ±10%: current Buy Box (Keepa) vs RRP tham chiếu (Optimal Pricing col U)
    {key:'price', label:'Nhảy giá (Buy Box vs RRP tham chiếu ±10%)', src:'Keepa · Optimal Pricing', test:r => { const p = priceNow(r); return p.cur > 0 && p.ref > 0 && Math.abs(p.cur / p.ref - 1) > .10; }, sev:'warn'},
    {key:'gvDrop', label:'Glance view giảm > 30% WoW', src:'Sales daily', test:r => r.sig && r.sig.gvPrev7 >= 200 && r.sig.gv7 > 0 && r.sig.gv7 < r.sig.gvPrev7 * .7, sev:'warn'},
  ];
}
let defsCache = null;
const defs = () => defsCache || (defsCache = issueDefs());
V2.renderTrackingExtras = function(rows){ defsCache = issueDefs(); renderDocStats(rows); };
V2.applyIssueFilter = function(rows){ if(!issueFilter) return rows; const d = defs().find(x => x.key === issueFilter); return d ? rows.filter(d.test) : rows; };
// The issue tiles live on the portal home page (Cảnh báo SKU); a tile links here as tracking-target.html?issue=<key>.
// The filter shows as a removable chip in the SKU Breakdown panel (dashboard.js renderSbMeta).
const ISSUE_KEYS = ['blockAds', 'zip', 'ship', 'listing', 'price', 'gvDrop'];
let issueScroll = false;
try { const q = new URLSearchParams(location.search).get('issue'); if(ISSUE_KEYS.includes(q)){ issueFilter = q; issueScroll = true; } } catch(_){}
V2.setIssue = function(k){ issueFilter = ISSUE_KEYS.includes(k) ? k : null; issueScroll = false; };
V2.issueInfo = function(){ const d = issueFilter && defs().find(x => x.key === issueFilter); return d ? {key: d.key, label: esc(d.label.split(' (')[0])} : null; };
V2.issueScrollOnce = function(){ if(!issueScroll || !issueFilter) return false; issueScroll = false; return true; };
V2.actionLabels = function(r){
  const out = [];
  ACTION_FLAGS.forEach(f => { if(f.key !== 'growing' && f.test(r)) out.push(`<span class="rec ${/OOS|Low cover/.test(f.label) ? 'p1' : 'p2'}" title="${esc(f.label)}">${esc(f.label.split(' — ')[0].split(' + ')[0])}</span>`); });
  defs().forEach(d => { if(d.test(r)) out.push(`<span class="rec ${d.sev === 'crit' ? 'p1' : 'p2'}" title="Nguồn: ${esc(d.src)}">${esc(d.label.split(' (')[0])}</span>`); });
  if(!out.length && r.trendLabel === 'Growing') out.push('<span class="rec ok">Growing</span>');
  return out.join('') || '<span class="v2-note">—</span>';
};


// =====================================================================
// Tracking Target: Daily Trends (Plotly, day/week, draggable range)
// =====================================================================
V2.dailyTrend = function(arr, view, grain, elId){
  let rows = arr;
  if(grain === 'week'){
    const m = new Map();
    arr.forEach(d => { const k = sundayOf(d.date); const a = m.get(k) || {date:k, gmv:0, mkt:0, ads:0, promo:0, units:0, adsGmv:0, adsUnits:0, impressions:0, clicks:0, glanceViews:0, gvUnits:0, returns:0};
      ['gmv','mkt','ads','promo','units','adsGmv','adsUnits','impressions','clicks','glanceViews','returns'].forEach(q => a[q] += d[q] || 0);
      if(d.glanceViews > 0) a.gvUnits += d.units || 0; // CR of the week: only days that have glance views
      m.set(k, a); });
    rows = [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  const x = rows.map(d => d.date);
  // days without glance views stay blank (no stand-in from ad impressions / clicks)
  const gv = d => d.glanceViews > 0 ? d.glanceViews : null;
  const cr = d => d.glanceViews > 0 ? (d.gvUnits ?? d.units) / d.glanceViews : null;
  // Total vs ads-attributed (GMV / units): bar = total, diamond = ads-attributed on the same axis.
  // Amazon attributes ads by click date over a 7-14 day window (halo included), so ads can exceed
  // the day's total; the old stack (total - ads) went negative. Now such a day shows the diamond
  // ABOVE the bar, in red and labelled, instead of a floating bar below zero.
  const fmtMoney = v => v >= 1e3 ? '$' + (v / 1e3).toFixed(v >= 1e4 ? 0 : 1) + 'k' : '$' + Math.round(v), fmtUnit = v => Math.round(v) ? String(Math.round(v)) : '';   // whole units; a value that rounds to 0 gets no label
  const thin = (vals, f) => { const step = Math.ceil(vals.length / 24), last = vals.length - 1; return vals.map((v, i) => v > 0 && (!(i % step) || i === last) ? f(v) : ''); };
  const ADS_STYLE = 'stack'; // 'stack' = organic + ads columns capped at total | 'line' = gray total column + dashed ads line
  const totalVsAds = (tk, ak, nT, nA, f, hf) => {
    const tot = rows.map(d => d[tk] || 0), ads = rows.map(d => d[ak] || 0), over = rows.map((d, i) => ads[i] > tot[i] + 1e-9);
    if(ADS_STYLE === 'stack'){
      // two-colour column that always adds up to the day's total: organic + (ads capped at total); the part of ads above the total is a red triangle on top
      const adsIn = tot.map((t, i) => Math.min(ads[i], t)), orgn = tot.map((t, i) => Math.max(t - ads[i], 0));
      const cd = rows.map((d, i) => [ads[i], tot[i], tot[i] ? ads[i] / tot[i] : null]);
      return [
        {type:'bar', x, y:orgn, name:'Organic', marker:{color:PAL.other}, yaxis:'y', customdata:tot, text:thin(orgn, f), textposition:'inside', insidetextanchor:'middle', constraintext:'none', textfont:{size:9, color:PAL.ink}, cliponaxis:false, hovertemplate:`Organic %{y:${hf}}<extra></extra>`},
        {type:'bar', x, y:adsIn, name:nA, marker:{color:PAL.s1}, yaxis:'y', customdata:cd, text:thin(adsIn, f), textposition:'inside', insidetextanchor:'middle', constraintext:'none', textfont:{size:9, color:PAL.ink}, cliponaxis:false, hovertemplate:`${nA} %{customdata[0]:${hf}} (%{customdata[2]:.0%} tổng) · Tổng %{customdata[1]:${hf}}<extra></extra>`},
        {type:'scatter', mode:'markers+text', x, y:tot.map((t, i) => over[i] ? t : null), name:'Ads vượt Tổng (attribution)\u2003\u2003', yaxis:'y', marker:{symbol:'triangle-up', size:9, color:PAL.crit},
          text:thin(ads.map((v, i) => over[i] ? v - tot[i] : 0), v => { const t = f(v).replace('$', ''); return t ? '+' + t : ''; }).map((t, i) => over[i] ? t : ''), textposition:'top center', textfont:{size:9, color:PAL.crit}, cliponaxis:false, hoverinfo:'skip'}];
    }
    return [
      {type:'bar', x, y:tot, name:nT, marker:{color:'#A3ACB8'}, yaxis:'y', text:thin(tot, f), textposition:'inside', insidetextanchor:'end', constraintext:'none', textfont:{size:9, color:PAL.ink}, cliponaxis:false,
        customdata:rows.map((d, i) => Math.max(tot[i] - ads[i], 0)), hovertemplate:`${nT} %{y:${hf}} · organic %{customdata:${hf}}<extra></extra>`},
      {type:'scatter', mode:'lines+markers+text', x, y:ads, name:nA, yaxis:'y', line:{color:PAL.s1, width:1.5, dash:'dash'}, marker:{symbol:'diamond', size:over.map(o => o ? 10 : 8), color:over.map(o => o ? PAL.crit : PAL.s1), opacity:1, line:{color:'#fff', width:1}},
        text:thin(ads, f).map((t, i) => over[i] ? t : ''), textposition:'top center', textfont:{size:9, color:PAL.crit}, cliponaxis:false,
        customdata:rows.map((d, i) => tot[i] ? ads[i] / tot[i] : null), hovertemplate:`${nA} %{y:${hf}} (%{customdata:.0%} tổng)<extra></extra>`},
      // legend-only key for the red state
      {type:'scatter', mode:'markers', x:[null], y:[null], name:'Ads vượt Tổng (attribution)\u2003\u2003', marker:{symbol:'diamond', size:9, color:PAL.crit}, yaxis:'y', hoverinfo:'skip'}];
  };
  // Returns (customer_returns of the daily export, units only) drawn below zero in purple. GMV returned = units returned x that day's ASP (an estimate).
  const returnsTrace = money => {
    if(!rows.some(d => d.returns > 0)) return [];
    const v = rows.map(d => d.returns > 0 ? (money ? (d.units ? d.returns * d.gmv / d.units : 0) : d.returns) : 0), f = money ? fmtMoney : fmtUnit;
    const share = rows.map(d => d.units > 0 ? `${(d.returns / d.units * 100).toFixed(1)}% units đặt cùng ngày` : 'ngày không có đơn');
    return [{type:'bar', x, y:v.map(n => -n), name:money ? 'Return (ước tính GMV)' : 'Return (units)', marker:{color:'#7B61B8'}, yaxis:'y', customdata:v.map((n, i) => [n, share[i]]), cliponaxis:false,
      text:thin(v, f).map(t => t ? '-' + t : ''), textposition:'outside', textfont:{size:9, color:'#7B61B8'},
      hovertemplate:money ? 'Return ~%{customdata[0]:$,.0f} · %{customdata[1]}<extra></extra>' : 'Return %{customdata[0]:,.0f} units · %{customdata[1]}<extra></extra>'}];
  };
  let traces = [], panels = 2, titles = [];
  if(view === 'gmvBreakdown'){
    traces = [...totalVsAds('gmv', 'adsGmv', 'Tổng GMV', 'Ads GMV', fmtMoney, '$,.0f'), ...returnsTrace(true),
      {type:'scatter', mode:'lines+markers', x, y:rows.map(d => d.gmv ? d.adsGmv / d.gmv : null), name:'% GMV từ Ads', line:{color:'#2a78d6', width:2}, marker:{size:5}, yaxis:'y2', hovertemplate:'%{y:.1%}<extra>% GMV từ Ads</extra>'}];
    titles = ['GMV $', '% từ Ads'];
  } else if(view === 'spend'){
    traces = [{type:'bar', x, y:rows.map(d => d.ads), name:'Ads $', marker:{color:'#E86A10'}, yaxis:'y', hovertemplate:'Ads %{y:$,.0f}<extra></extra>'},
      {type:'bar', x, y:rows.map(d => d.promo), name:'Promo $', marker:{color:'#2a78d6'}, yaxis:'y', hovertemplate:'Promo %{y:$,.0f}<extra></extra>'},
      {type:'scatter', mode:'lines+markers', x, y:rows.map(d => d.gmv ? d.mkt / d.gmv : null), name:'% MKT/GMV', line:{color:'#002859', width:2}, marker:{size:5}, yaxis:'y2', hovertemplate:'%{y:.1%}<extra>% MKT/GMV</extra>'}];
    titles = ['MKT $', '% MKT/GMV'];
  } else if(view === 'units'){
    traces = [...totalVsAds('units', 'adsUnits', 'Tổng units', 'Units từ Ads', fmtUnit, ',.0f'), ...returnsTrace(false),
      {type:'scatter', mode:'lines+markers', x, y:rows.map(d => d.units ? d.gmv / d.units : null), name:'ASP', line:{color:'#002859', width:2}, marker:{size:5}, yaxis:'y2', hovertemplate:'ASP %{y:$,.2f}<extra></extra>'}];
    titles = ['Units', 'ASP $'];
  } else if(view === 'glance'){
    traces = [{type:'bar', x, y:rows.map(gv), name:'Glance views', marker:{color:'#A3ACB8'}, yaxis:'y', hovertemplate:'GV %{y:,.0f}<extra></extra>'},
      {type:'scatter', mode:'lines+markers', x, y:rows.map(cr), name:'Conversion rate', line:{color:'#1baf7a', width:2}, marker:{size:5}, yaxis:'y2', hovertemplate:'%{y:.2%}<extra>CR</extra>'}];
    titles = ['Glance views', 'CR'];
  } else {
    traces = [{type:'bar', x, y:rows.map(d => d.gmv), name:'GMV', marker:{color:'#A3ACB8'}, yaxis:'y', hovertemplate:'GMV %{y:$,.0f}<extra></extra>'},
      {type:'bar', x, y:rows.map(d => d.mkt), name:'Marketing fee $', marker:{color:'#E86A10'}, yaxis:'y2', hovertemplate:'MKT %{y:$,.0f}<extra></extra>'},
      {type:'scatter', mode:'lines+markers', x, y:rows.map(d => d.gmv ? d.mkt / d.gmv : null), name:'% MKT/GMV', line:{color:'#002859', width:2}, marker:{size:5}, yaxis:'y3', hovertemplate:'%{y:.1%}<extra>% MKT/GMV</extra>'}];
    titles = ['GMV $', 'MKT $', '% MKT/GMV']; panels = 3;
  }
  // Returns are by return date, so they are not subtracted from the columns (period total: Issue monitor card)
  const pct = t => /%|CR/.test(t), money = t => /\$/.test(t);
  const doms = panels === 3 ? [[.56, 1], [.30, .50], [0, .24]] : [[.42, 1], [0, .34]];
  const L = lay({barmode:'relative', bargap:.25, hovermode:'x unified', margin:{l:62, r:16, t:6, b:40}, legend:{orientation:'h', y:1.08, x:0, font:{size:11, color:PAL.muted}},
    grid:{rows:panels, columns:1, subplots: panels === 3 ? [['xy'],['xy2'],['xy3']] : [['xy'],['xy2']], roworder:'top to bottom'}});
  const lastAxis = 'y' + (panels === 1 ? '' : panels);
  // period bar (HTML, under the chart) replaces Plotly's range slider: one pale overview series + a draggable window
  const ovKey = view === 'units' ? 'units' : view === 'glance' ? 'glanceViews' : 'gmv', ovName = view === 'units' ? 'Units' : view === 'glance' ? 'Glance views' : 'GMV';
  const pb = V2.periodBar(elId, {x, v:rows.map(d => Math.max(0, +d[ovKey] || 0)), grain, name:ovName + (grain === 'week' ? ' theo tuần' : ' theo ngày')});
  L.xaxis = ax({anchor: lastAxis, type:'date', tickformat:'%d/%m', range: pb ? pb.range : undefined});
  L.dragmode = 'pan';
  titles.forEach((t, i) => { L['yaxis' + (i ? i + 1 : '')] = ax({domain: doms[i], title:{text:t, font:{size:10.5, color:PAL.muted}}, tickformat: pct(t) ? '.0%' : '~s', tickprefix: money(t) && !pct(t) ? '$' : '', rangemode:'tozero', fixedrange:true}); });
  // before draw(): Plotly.react throws (c2l) when the subplot count changes, e.g. from the 3-panel GMV & MKT view; that must not skip the badge
  V2.legendInfo(elId, view === 'gmvBreakdown' || view === 'units' ? 'Ads vượt Tổng' : null);
  try { draw(elId, traces, L); } finally { if(pb) pb.attach(); }
};

// ---------------------------------------------------------------- period bar (under the Daily Trends chart)
// Plotly's own range slider redraws every trace and label in miniature. This one is a thin slider: drag the filled range
// (move) or either handle (resize), or click the track to centre the range there; a readout shows the dates. It drives xaxis.range and follows the
// chart when the user pans it.
const DAY_MS = 864e5, isoMs = s => Date.parse(String(s).replace(' ', 'T').slice(0, 19) + (String(s).length > 10 ? '' : 'T00:00:00') + 'Z'), msIso = t => new Date(t).toISOString().slice(0, 10);
const dmLbl = t => { const d = new Date(t); return String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
V2.periodBar = function(elId, o){
  const gd = document.getElementById(elId); if(!gd || !o.x.length) return null;
  const week = o.grain === 'week', month = o.grain === 'month', step = month ? 30.4375 * DAY_MS : week ? 7 * DAY_MS : DAY_MS, padL = step * .55, padR = step * .55, unit = month ? 'tháng' : week ? 'tuần' : 'ngày';   // bars are centred on their date: half a step keeps the first / last one whole
  const t = o.x.map(isoMs), n = t.length, E0 = t[0] - padL, E1 = t[n - 1] + padR, span = E1 - E0, minSpan = 3 * step;
  const startFor = k => k >= n ? E0 : t[n - k] - padL;
  const lbl = v => month ? String(new Date(v).getUTCMonth() + 1).padStart(2, '0') + '/' + String(new Date(v).getUTCFullYear()).slice(2) : dmLbl(v);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const prev = gd._pb;
  const keep = prev && prev.grain === o.grain && prev.b - prev.a >= minSpan && (o.full ? prev.E0 === E0 && prev.E1 === E1 : prev.a >= E0 - step && prev.b <= E1 + step);
  let st = keep ? {a: Math.max(E0, prev.a), b: Math.min(E1, prev.b)} : o.full ? {a: E0, b: E1} : {a: startFor(week ? 8 : 14), b: E1};
  // the first / last bar sits on a date: snap the window to whole bars (days, or weeks)
  const snapC = c => t.reduce((m, v) => Math.abs(v - c) < Math.abs(m - c) ? v : m, t[0]);   // nearest bar (also right for months)
  const idx = v => t.indexOf(v);
  const snapWin = (a, b) => { a = Math.max(E0, snapC(a + padL) - padL); b = Math.min(E1, snapC(b - padR) + padR); return [a, Math.max(b, a + minSpan)]; };
  const fullIso = v => new Date(Math.round(v)).toISOString().slice(0, 19).replace('T', ' ');   // keep the half-step padding (a bare date would cut the end bars)
  const range = () => [fullIso(st.a), fullIso(st.b)];

  let el = gd._pbEl; if(!el){ el = gd._pbEl = document.createElement('div'); el.className = 'pb'; gd.insertAdjacentElement('afterend', el); }
  const pct = v => ((v - E0) / span * 100).toFixed(3);
  // a thin slider: a track, the selected range filled in, a round handle at each end, the range readout on the right
  el.innerHTML = `<div class="pb-strip" role="group" aria-label="Kéo để chọn khoảng ${unit}">
      <div class="pb-win"><span class="pb-h l" role="slider" tabindex="0" aria-label="Đầu khoảng"></span><span class="pb-h r" role="slider" tabindex="0" aria-label="Cuối khoảng"></span></div>
    </div><div class="pb-read" aria-live="polite"></div>`;
  const $ = q => el.querySelector(q), strip = $('.pb-strip'), win = $('.pb-win'), hl = $('.pb-h.l'), hr = $('.pb-h.r');
  const paint = () => {
    const l = pct(st.a), r = pct(st.b);
    win.style.left = l + '%'; win.style.width = (r - l) + '%';
    const aV = snapC(st.a + padL), bV = snapC(st.b - padR), days = idx(bV) - idx(aV) + 1;
    $('.pb-read').innerHTML = `<b>${lbl(aV)}</b> – <b>${lbl(bV)}</b> <span>· ${Math.max(1, days)} ${unit}</span>`;
    [[hl, aV], [hr, bV]].forEach(([h, v], i) => { h.setAttribute('aria-valuemin', 0); h.setAttribute('aria-valuemax', 100); h.setAttribute('aria-valuenow', Math.round((v - E0) / span * 100)); h.setAttribute('aria-valuetext', lbl(v)); });
  };
  // push the range to the chart live while dragging: one relayout at a time, always with the latest range (no waiting for the drop)
  let busy = false, again = false;
  const flush = () => {
    if(busy){ again = true; return; }
    busy = true; gd._pbBusy = true;
    const done = () => { busy = false; gd._pbBusy = false; if(again){ again = false; flush(); } };
    try { Promise.resolve(Plotly.relayout(gd, {'xaxis.range': range()})).then(done, done); } catch(_){ done(); }
  };
  const push = () => flush();
  const set = (a, b, now = true) => { st = {a, b}; gd._pb = {grain: o.grain, a, b, E0, E1}; paint(); push(now); };
  gd._pb = {grain: o.grain, a: st.a, b: st.b, E0, E1};
  paint();

  // drag: handles resize, the window moves, a click elsewhere centres the window there
  let drag = null;
  strip.onpointerdown = e => {
    const w = strip.getBoundingClientRect().width, mode = e.target === hl ? 'l' : e.target === hr ? 'r' : win.contains(e.target) ? 'm' : 'c';
    let a = st.a, b = st.b;
    if(mode === 'c'){ const c = E0 + (e.clientX - strip.getBoundingClientRect().left) / w * span, h = (b - a) / 2; a = clamp(c - h, E0, E1 - (b - a)); b = a + (b - a); set(a, b); }
    drag = {mode: mode === 'c' ? 'm' : mode, x: e.clientX, a, b, w}; try { strip.setPointerCapture(e.pointerId); } catch(_){} e.preventDefault();
    if(document.activeElement && document.activeElement !== e.target) { /* keep keyboard focus on the handle that was grabbed */ }
    (mode === 'l' ? hl : mode === 'r' ? hr : null)?.focus();
  };
  strip.onpointermove = e => {
    if(!drag) return; const dt = (e.clientX - drag.x) / drag.w * span; let {a, b} = drag;
    if(drag.mode === 'm'){ const len = b - a; a = clamp(a + dt, E0, E1 - len); b = a + len; }
    else if(drag.mode === 'l') a = clamp(a + dt, E0, b - minSpan);
    else b = clamp(b + dt, a + minSpan, E1);
    set(a, b);
  };
  const end = () => { if(!drag) return; drag = null; const [a, b] = snapWin(st.a, st.b); set(a, b, true); };
  strip.onpointerup = end; strip.onpointercancel = end;
  [[hl, 'l'], [hr, 'r']].forEach(([h, side]) => h.onkeydown = e => {
    const k = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1}[e.key]; if(!k) return; e.preventDefault();
    const d = k * step * (e.shiftKey ? 7 : 1);
    if(side === 'l') set(clamp(st.a + d, E0, st.b - minSpan), st.b); else set(st.a, clamp(st.b + d, st.a + minSpan, E1));
  });
  return {range: range(), attach: () => {
    // the chart was panned: follow it. (Plotly keeps listeners on a div it has plotted; replace ours each render.)
    if(!gd.on) return; if(gd._pbFn) gd.removeListener('plotly_relayout', gd._pbFn);
    gd._pbFn = ev => {
      if(!ev || gd._pbBusy) return; let a, b;   // ignore the echo of our own relayout
      if(ev['xaxis.range[0]'] !== undefined){ a = isoMs(ev['xaxis.range[0]']); b = isoMs(ev['xaxis.range[1]']); }
      else if(Array.isArray(ev['xaxis.range'])){ a = isoMs(ev['xaxis.range'][0]); b = isoMs(ev['xaxis.range'][1]); }
      else if(ev['xaxis.autorange']){ a = E0; b = E1; } else return;
      a = clamp(a, E0, E1); b = clamp(b, E0, E1); if(b - a < minSpan) return;
      st = {a, b}; gd._pb = {grain: o.grain, a, b, E0, E1}; paint();
    };
    gd.on('plotly_relayout', gd._pbFn);
  }};
};

// "i" icon next to a legend entry (Plotly legends have no tooltips): an HTML badge placed over the legend text, re-placed after every redraw.
const LEGEND_INFO = ['Ads lớn hơn Tổng của ngày (không phải do return).',
  'Amazon tính Ads theo ngày click (7–14 ngày, gồm halo sang ASIN khác), Tổng theo ngày đặt hàng. SB chia units/GMV cho nhiều ASIN cũng có thể góp phần (chưa tách được).'];
V2.legendInfo = function(elId, match){
  const gd = document.getElementById(elId); if(!gd) return;
  gd._infoMatch = match;
  if(!gd._infoPut){
    // Plotly drops its own event handlers when a chart is redrawn from scratch, so watch the DOM instead: any legend change re-places the badge
    gd._infoPut = () => {
      const old = gd.querySelector('.tt-info');
      const t = gd._infoMatch ? [...gd.querySelectorAll('.legend .legendtext')].find(n => (n.textContent || '').includes(gd._infoMatch)) : null;
      if(!t){ if(old) old.remove(); return; }
      const r = t.getBoundingClientRect(), h = gd.getBoundingClientRect(); if(!r.width) return;   // hidden tab: measure again when it shows
      // the legend name ends with two em spaces that leave room for the badge
      const left = Math.round(r.right - h.left - 18) + 'px', top = Math.round(r.top - h.top + r.height / 2 - 8) + 'px';
      if(old && old.style.left === left && old.style.top === top) return;
      if(old) old.remove();
      const b = document.createElement('span'); b.className = 'tt-info'; b.tabIndex = 0; b.setAttribute('role', 'img'); b.setAttribute('aria-label', LEGEND_INFO.join(' '));
      b.style.left = left; b.style.top = top;
      b.innerHTML = '<i>i</i><span class="tt-pop"></span>'; const pop = b.querySelector('.tt-pop');
      LEGEND_INFO.forEach(p => { const d = document.createElement('div'); d.textContent = p; pop.appendChild(d); });
      gd.appendChild(b);
    };
    gd._infoSoon = () => { if(gd._infoTimer) return; gd._infoTimer = setTimeout(() => { gd._infoTimer = 0; gd._infoPut(); }, 30); };
    if(window.MutationObserver) new MutationObserver(recs => {
      if(recs.every(r => r.type === 'childList' && r.target === gd && [...r.addedNodes, ...r.removedNodes].every(n => n.classList && n.classList.contains('tt-info')))) return; // our own badge
      gd._infoSoon();
    }).observe(gd, {childList:true, subtree:true, attributes:true, attributeFilter:['transform']});
    if(window.ResizeObserver) new ResizeObserver(gd._infoSoon).observe(gd);
    if(getComputedStyle(gd).position === 'static') gd.style.position = 'relative';
  }
  gd._infoSoon(); setTimeout(gd._infoSoon, 300); setTimeout(gd._infoSoon, 1000);
};

// =====================================================================
// Rule-based recommendations (daily; used by Weekly Review, SKU detail, Ads)
// c = current window, p = previous window, t = target for the window (optional)
// =====================================================================
function recsFor(k, c, p, t){
  const out = []; const add = (pr, text) => out.push({p: pr, text});
  const stock = stockOf(k || {}), weeklyUnits = Math.max(c.units || 0, (p && p.units) || 0) || 0;
  const cover = weeklyUnits ? stock / weeklyUnits : Infinity; // in windows (≈ weeks for a weekly window)
  const pc = (a, b) => b ? a / b - 1 : NaN;
  const gvW = p ? pc(c.glance_views, p.glance_views) : NaN, adsW = p ? pc(c.ads, p.ads) : NaN, gmvW = p ? pc(c.gmv, p.gmv) : NaN;
  const crC = isNum(c.cr) ? c.cr : div(c.units, c.glance_views), crP = p ? (isNum(p.cr) ? p.cr : div(p.units, p.glance_views)) : NaN;
  const ctrC = div(c.clicks, c.impressions), ctrP = p ? div(p.clicks, p.impressions) : NaN;
  const acrC = div(c.ads_units, c.clicks), acrP = p ? div(p.ads_units, p.clicks) : NaN;
  const aspC = div(c.gmv, c.units), aspP = p ? div(p.gmv, p.units) : NaN;
  const acos = div(c.ads, c.ads_gmv), tacos = div(c.ads, c.gmv);
  if(stock <= 0 && c.ads > 5) add(1, `Hết hàng nhưng vẫn tiêu ads ${f$(c.ads)} → tạm dừng/giảm campaign`);
  else if(stock > 0 && cover < 2 && weeklyUnits >= 3) add(1, `Tồn ${fmtInt(stock)} chỉ đủ ~${cover.toFixed(1)} tuần → giảm ads, theo dõi hàng về`);
  if(!(c.glance_views > 0)) { /* current window has no glance-view data (hourly source) */ }
  else if(isNum(gvW) && p.glance_views >= 150 && gvW < -.25 && isNum(adsW) && adsW < -.25) add(1, `Glance view ${fP(gvW,0)} cùng Ads ${fP(adsW,0)} → check campaign (budget, trạng thái, bid)`);
  else if(isNum(gvW) && p.glance_views >= 150 && gvW < -.25) add(2, `Glance view ${fP(gvW,0)} (${fN(p.glance_views)}→${fN(c.glance_views)}) dù ads không giảm → check ranking/keyword, listing (suppressed, buy box, badge)`);
  if(isNum(crC) && isNum(crP) && c.glance_views >= 150 && crC < crP * .75) add(2, `CR giảm ${fP(crP,1)} → ${fP(crC,1)} → check giá, buy box, review, deal đối thủ`);
  if(isNum(ctrC) && isNum(ctrP) && c.impressions >= 2000 && p.impressions >= 2000 && ctrC < ctrP * .75) add(2, `CTR ads giảm ${fP(ctrP,2)} → ${fP(ctrC,2)} (${fN(p.impressions)}→${fN(c.impressions)} impr.) → check main image, giá hiển thị, badge/coupon, vị trí ads`);
  if(isNum(acrC) && isNum(acrP) && c.clicks >= 60 && p.clicks >= 60 && acrC < acrP * .7) add(2, `CR ads giảm ${fP(acrP,1)} → ${fP(acrC,1)} (units/click) → check giá, buy box, review, search term kém`);
  if(k && k.rrp > 0 && isNum(aspC) && c.units >= 3 && Math.abs(aspC / k.rrp - 1) > .10) add(2, `Nhảy giá: ASP ${f$2(aspC)} ${aspC > k.rrp ? 'cao' : 'thấp'} hơn giá chốt ${f$2(k.rrp)} (${fP(aspC / k.rrp - 1, 0)})`);
  else if(isNum(aspC) && isNum(aspP) && c.units >= 3 && p.units >= 3 && Math.abs(aspC / aspP - 1) > .10) add(3, `Giá thay đổi ${fP(aspC / aspP - 1, 0)} so với kỳ trước (${f$2(aspP)} → ${f$2(aspC)})`);
  if(isNum(acos) && acos > .40 && c.ads > 50) add(2, `ACOS ${fP(acos,0)} trên ${f$(c.ads)} ads → hạ bid, thêm negative keyword, cắt search term lỗ`);
  if(t && t.gmv >= 100 && c.gmv <= 0 && stock > 0) add(1, `Có tồn ${fmtInt(stock)} và target ${f$(t.gmv)} nhưng không bán được → check listing (inactive/suppressed), buy box, giá`);
  else if(t && t.gmv >= 100 && c.gmv > 0 && c.gmv < t.gmv * .8 && cover >= 4 && (!isNum(tacos) || tacos < .05)) add(2, `Mới đạt ${fP(c.gmv / t.gmv, 0)} target tuần, TACOS chỉ ${fP(tacos,1)} và tồn đủ → tăng budget ads cho keyword chuyển đổi`);
  if(cover > 16 && isNum(gmvW) && gmvW < 0 && stock > 0) add(3, `Tồn ~${Math.round(cover)} tuần và số bán giảm ${fP(gmvW,0)} → cân nhắc coupon/deal để xả`);
  if(isNum(gmvW) && gmvW > .3 && p && p.gmv > 100 && cover >= 4) add(4, `Đang tăng ${fP(gmvW,0)} → giữ ngân sách, không đổi giá`);
  return out.sort((a, b) => a.p - b.p);
}
const recChip = r => `<span class="rec ${r.p === 1 ? 'p1' : r.p === 2 ? 'p2' : r.p === 4 ? 'ok' : 'p3'}" title="${esc(r.text)}">${esc(r.text.split(' → ')[0].slice(0, 44))}</span>`;

// AI call through the ai-recommend Edge Function --------------------------
async function askAI(scope, key, context, outEl, force){
  { const t = JSON.stringify(context); let h = 0; for(let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; key = key + ' · data ' + (V2.state.maxDate || '') + ' #' + (h >>> 0).toString(36); }
  outEl.hidden = false; outEl.textContent = 'Đang hỏi AI…';
  try {
    const {data, error} = await sb.functions.invoke('ai-recommend', {body: {scope, scope_key: key, as_of: V2.state.maxDate || todayISO(), context, force: !!force}});
    if(error){ let msg = error.message; try { const j = await error.context.json(); msg = j.error || (j.code === 'WORKER_RESOURCE_LIMIT' ? 'Server hết thời gian xử lý (giới hạn 150 giây). Thử lại.' : j.message) || msg; } catch(_){} throw new Error(msg); }
    if(data && data.error) throw new Error(data.error);
    outEl.innerHTML = `<div style="font-size:10.5px;color:var(--muted);margin-bottom:6px">${data.cached ? 'Kết quả đã lưu hôm nay' : 'Mới tạo'} · ${esc(data.model || '')} <button class="btn small" type="button" data-reask>Hỏi lại</button></div>` + esc(data.answer);
    const b = outEl.querySelector('[data-reask]'); if(b) b.onclick = () => askAI(scope, key, context, outEl, true);
  } catch(e){
    const em = String(e.message || e), setup = /ANTHROPIC_API_KEY|API key|not found|404|Failed to send/i.test(em);
    outEl.innerHTML = `<b>Chưa gọi được AI:</b> ${esc(em)}<br><span class="v2-note">${setup ? 'Kiểm tra Edge Function <code>ai-recommend</code> đã deploy và secret <code>ANTHROPIC_API_KEY</code> (xem README). ' : ''}Các khuyến nghị theo rule bên trên vẫn chạy bình thường.</span>`;
  }
}

// =====================================================================
// PRODUCT PERFORMANCE tab (the former Sales Performance and Product
// Performance tabs, merged). One scope bar (PIC, product line, channel,
// lifecycle, SPT, search) and two modes:
//   · Phân tích kỳ: any period vs the comparison period. Everything of the
//     old Sales Performance tab plus the period charts of the old Product
//     Performance tab, and a GMV bridge (traffic × CR × price).
//   One page, every section follows the period of the scope bar. The SKU table also carries
//   the old Product Performance columns (Trend, DOC, Suggested Action) and its chips.
// Metric definitions are unchanged: same RPCs (sales_by_sku / sales_trend),
// same CM3 estimate (withCm3), same 7-day trend rule (±15 %) and the same
// Suggested Action rule. Targets stay in the Tracking Target tab.
// =====================================================================
let SPdirty = true, SPbuilt = false;
const SP = { from:null, to:null, period:'mtd', compare:'yoy', pic:'', mpl:'', spl:'', ch:'', lcOff:new Set(), q:'', exSpt:false,
  grain:'auto', abs:'gmv', rates:['mktGmv','tacos','cr'], relLevel:'mpl', preset:'promoAds', x:'promo', y:'ads', s:'gmv',
  sortKey:'gmv', sortDir:-1, skuView:(() => { try { return localStorage.getItem('pp.skuView') === 'full' ? 'full' : 'compact'; } catch(_){ return 'compact'; } })(), cur:new Map(), prev:new Map(), key:'', tok:0, rows:[], burn:new Set(), burnMed:null, drv:'mpl', drvSort:'auto',
  wKey:'', w1:new Map(), w2:new Map(), health:null, act:null, showAll:false, pendingGo:null };
const PERIODS = [['mtd','MTD'],['7','7 ngày'],['30','30 ngày'],['90','90 ngày'],['lm','Tháng trước'],['qtd','QTD'],['ytd','YTD'],['12m','12 tháng']];
const JUMPS = [['paOverview','Tổng quan'],['paTrend','Xu hướng'],['paWhy','Vì sao thay đổi'],['paDrivers','Đóng góp'],['paSku','Bảng SKU'],['paProfit','Lợi nhuận & MKT'],['paRel','Tương quan']];
function periodRange(p){
  const mx = V2.state.maxDate || todayISO(); let f = mx, t = mx;
  if(p === 'mtd') f = mx.slice(0, 8) + '01';
  else if(p === '7') f = addDaysIso(mx, -6);
  else if(p === '30') f = addDaysIso(mx, -29);
  else if(p === '90') f = addDaysIso(mx, -89);
  else if(p === 'lm'){ f = addMonths(mx.slice(0, 8) + '01', -1); t = addDaysIso(mx.slice(0, 8) + '01', -1); }
  else if(p === 'qtd'){ const q = Math.floor((+mx.slice(5, 7) - 1) / 3) * 3 + 1; f = mx.slice(0, 5) + String(q).padStart(2, '0') + '-01'; }
  else if(p === 'ytd') f = mx.slice(0, 4) + '-01-01';
  else if(p === '12m') f = addDaysIso(addMonths(mx, -12), 1);
  return [f, t];
}
const navH = () => { const n = $('nav.tabs'); if(n) document.documentElement.style.setProperty('--nav-h', n.offsetHeight + 'px'); };
const sgn$ = v => (v < 0 ? '−' : '+') + f$(Math.abs(v));
const dmy = iso => iso ? `${dm(iso)}/${iso.slice(2, 4)}` : '—';
const rpcMap = (f, t) => rpcAll('sales_by_sku', {p_from: f, p_to: t});
// jump to a section: fold the scope bar first so the heading lands right under it
function spGoTo(id){
  const el = $('#' + id), sc = $('#ppScope'); if(!el || !sc) return;
  if(!/Overview$/.test(id)){ sc.classList.add('compact'); sc.classList.remove('open'); document.documentElement.style.setProperty('--pp-scope-h', sc.offsetHeight + 'px'); }
  el.scrollIntoView({behavior:'smooth', block:'start'});
}
function spBuild(){
  const v = $('#view-perf');
  const tog = (id, items, attr) => `<div class="cv-toggle" id="${id}">${items.map(([k, l]) => `<button class="cv-btn" data-${attr}="${k}" type="button">${l}</button>`).join('')}</div>`;
  // section header: title (+ ⓘ), the question it answers, controls on the right
  const head = (title, q, ctl, tip) => `<div class="pp-h"><div class="pp-ht"><h2>${title}${tip ? tipI(tip) : ''}</h2><span class="pp-q">${q}</span></div>${ctl ? `<div class="pp-h-ctl">${ctl}</div>` : ''}</div>`;
  v.innerHTML = `
  <div class="pp-scope" id="ppScope">
    <div class="pp-scope-row">
      <div class="pp-time">
        <div class="fld"><label>Kỳ phân tích</label>${tog('spPresets', PERIODS, 'p')}</div>
        <div class="fld"><label for="spFrom">Từ – đến</label><div class="pp-dates"><input type="date" id="spFrom" aria-label="Từ ngày"><span aria-hidden="true">–</span><input type="date" id="spTo" aria-label="Đến ngày"></div></div>
        <div class="fld"><label for="spCompare">So với</label><select id="spCompare"><option value="yoy">Cùng kỳ năm trước</option><option value="pop">Kỳ liền trước</option></select></div>
      </div>
    </div>
    <div class="pp-scope-row">
      <div class="fld"><label for="spPic">PIC</label><select id="spPic"></select></div>
      <div class="fld"><label for="spMpl">Main PL</label><select id="spMpl"></select></div>
      <div class="fld"><label for="spSpl">Old Product Line</label><select id="spSpl"></select></div>
      <div class="fld"><label for="spCh">Channel</label><select id="spCh"></select></div>
      <div class="fld pp-ms" id="spLcWrap"><label id="spLcLbl" for="spLc">Lifecycle</label><button type="button" id="spLc" class="pp-ms-btn" aria-haspopup="true" aria-expanded="false" aria-controls="spLcPop">All</button><div class="pp-ms-pop" id="spLcPop" role="group" aria-labelledby="spLcLbl" hidden></div></div>
      <div class="fld"><label for="spQ">Tìm SKU / tên / ASIN</label><input type="search" id="spQ" class="pp-q-in" placeholder="VD: DAT7, dumbbell, B0…"></div>
      <label class="pp-check pp-check-b"><input type="checkbox" id="spExSpt"> Exclude SPT</label>
      <button class="pp-reset" id="spReset" type="button" title="Bỏ mọi bộ lọc của tab (giữ kỳ)">Xóa bộ lọc</button>
    </div>
    <div class="pp-scope-line"><div class="pp-crumbs"><button class="pp-edit" id="spEdit" type="button" aria-expanded="false">Bộ lọc ▾</button><div id="spCrumbs" class="pp-crumbs"></div></div>
      <nav class="pp-jump" id="spJump" aria-label="Đi tới phần"></nav></div>
  </div>
  <div id="spSchema"></div>

  <div class="pp-pane" id="ppA">
    <div class="pp-chap"><span>Kết quả</span></div>
    <section class="pp-sec" id="paOverview">
      ${head('<span id="spPeriodTitle">Tổng quan</span>', 'Kỳ này đang ra sao so với kỳ so sánh?', '', 'Ô lớn: 6 chỉ số chính, kèm đường 12 tháng gần nhất theo tháng (điểm cuối là tháng đang chạy nên thường thấp hơn). Dải bên dưới: các chỉ số phụ. Màu xanh lá / đỏ = tốt hơn / kém hơn kỳ so sánh (với chi phí, giảm là tốt).')}
      <div class="pp-kpis" id="spTiles"></div>
      <div class="pp-strip" id="spStrip"></div>
      </div>
    </section>

    <section class="pp-sec" id="paTrend">
      ${head('Xu hướng', 'Chỉ số chính và tỷ lệ thay đổi thế nào theo thời gian?', tog('spGrain', [['auto','Tự động'],['day','Ngày'],['week','Tuần'],['month','Tháng']], 'g'), 'Panel trên: chỉ số chính (cột = kỳ đang xem, đường chấm = kỳ so sánh; khi so với năm trước, đường chấm lùi 364 ngày để cùng thứ trong tuần, còn ô tổng quan so cùng ngày lịch). Panel dưới: tối đa 3 tỷ lệ %. Kéo thanh dưới chart để chọn giai đoạn. Ngày cuối của tháng hiện tại có thể chưa đủ (dữ liệu theo giờ).')}
      <div class="card">
        <div class="pp-chips">
          <div class="chipbar" id="spAbs"><span class="lbl2">Chỉ số chính</span></div>
          <div class="chipbar" id="spRates"><span class="lbl2">Tỷ lệ (≤3)</span></div>
        </div>
        <div id="spTrend" class="plot xl"></div>
      </div>
    </section>

    <div class="pp-chap"><span>Nguyên nhân</span></div>
    <section class="pp-sec" id="paWhy">
      ${head('Vì sao GMV thay đổi?', 'Do traffic, chuyển đổi hay giá bán, và GMV đang nằm ở nhóm nào?')}
      <div class="grid-5-7">
        <div class="card"><h3><span id="spWfTitle">Phân rã thay đổi GMV</span>${tipI(WF_TIP)}</h3><div class="pp-sum" id="spWfSum"></div><div id="spWf" class="plot"></div><div class="pp-foot" id="spWfHint"></div></div>
        <div class="card" id="paMix"><h3>Cơ cấu GMV theo Main PL${tipI('Diện tích = GMV của kỳ đang chọn; màu càng đậm = chiếm càng nhiều GMV. Mỗi ô ghi GMV, % trên tổng và CM3 %. Main PL chiếm từ 0,5% GMV có ô riêng (tối đa 15; trên điện thoại từ 5%, tối đa 6), còn lại gộp vào ô xám “Khác”: bấm ô đó để mở từng Main PL bên trong (màu khi mở theo tỷ trọng trong nhóm Khác). Rê chuột để xem thêm.')}</h3><div class="pp-sum" id="spTreeHint"></div><div id="spTree" class="plot"></div></div>
      </div>
    </section>

    <section class="pp-sec" id="paDrivers">
      ${head('Đóng góp theo nhóm và SKU', 'Product line và SKU nào kéo GMV lên hoặc xuống, và vì sao?', tog('spDrvLevel', [['mpl','Main PL'],['spl','Old PL'],['sku','SKU']], 'l'))}
      <div class="pp-drvgrid">
      <div class="card">
        <h3><span id="spDrvTitle">Theo product line</span>${tipI('Thay đổi GMV so với kỳ so sánh, tách thành phần do traffic (glance views), chuyển đổi (CR) và giá bán (ASP), chỉ tính trên doanh số có GV (SKU hoặc ngày không có GV, vd. SPT, không được tính); yếu tố lớn nhất của mỗi dòng in đậm. Mặc định xếp theo mức đóng góp vào thay đổi; bấm tiêu đề cột để sắp xếp khác. Bấm một dòng để đi sâu một cấp (Main PL → Old PL → SKU); ở cấp SKU, bấm để mở chi tiết.')}</h3>
        <div class="pp-sum" id="spDrvHint"></div>
        <div class="tablewrap" style="max-height:520px"><table id="spDrv" class="pp-drv pp-tbl"></table></div>
      </div>
      <div class="card pp-mvcard">
        <h3><span id="spMoverTitle">SKU kéo giảm / kéo tăng</span>${tipI('GMV kỳ đang xem so với kỳ so sánh, xếp theo $ thay đổi, top 10 mỗi chiều; đi theo cấp đang chọn ở bảng bên trái. Bấm một dòng để đi sâu một cấp, hoặc mở chi tiết SKU.')}</h3>
        <div class="pp-sum" id="spMoverHint"></div>
        <div id="spMovers"></div>
      </div>
      </div>
    </section>

    <div class="pp-chap"><span>Hành động</span></div>
    <section class="pp-sec" id="paSku">
      ${head('Bảng SKU & hành động đề xuất', 'SKU nào cần xử lý trước, và làm gì?', `<span class="pp-meta" id="spSkuN"></span>${tog('spView', [['compact','Gọn'],['full','Đầy đủ']], 'v')}<label class="pp-check"><input type="checkbox" id="spShowAll"> Hiện cả SKU không có dữ liệu</label>
          <button class="btn small pp-dl" id="spExport" type="button" title="Mẫu SKU breakdown của tab Sales Performance cũ">${ICON_DL}SKU breakdown</button>
          <button class="btn small pp-dl" id="spBExport" type="button" title="Mẫu Product Performance Detail của tab Product Performance cũ">${ICON_DL}Product Performance</button>`, 'Số liệu tính trong kỳ đang chọn. Trend = GMV 7 ngày gần nhất so với 7 ngày liền trước (±15%), luôn là 7 ngày mới nhất. DOC theo tháng đang chọn ở tab Tracking Target. Suggested Action là gợi ý theo rule (tồn kho trước, rồi trend, rồi hiệu quả ads trong kỳ), không phải kết luận cuối. Hai hàng chip lọc bảng. Bấm tiêu đề cột để sắp xếp, bấm một dòng để mở chi tiết SKU, bấm mã SKU để mở listing Amazon.')}
      <div class="card">
        <div class="pp-tri" id="spActs"></div>
        <div class="pp-sum" id="spBHint"></div>
        <div class="tablewrap pp-sku6" style="max-height:290px"><table id="spSkuTable" class="pp-tbl"></table></div></div>
    </section>

    <section class="pp-sec" id="paProfit">
      ${head('Lợi nhuận và chi phí marketing', 'Main PL nào có lãi, SKU nào đang “đốt tiền”?')}
      <div class="pp-sum" id="pvNav"></div>
      <div class="grid-5-7">
        <div class="card"><h3><span id="pvCm3Title">CM3 theo Main PL</span>${tipI('CM3 ước tính (sau marketing) của kỳ đang chọn, chỉ trên SKU có cost stack. Cột xanh = lãi, đỏ = lỗ; nhãn ghi CM3 $ và CM3 %. Hiện tối đa 8 cột lãi nhiều nhất và 8 cột lỗ nhiều nhất. Khi bộ lọc Main PL / Old PL để All: mỗi cột là một Main PL, bấm để xem từng SKU của Main PL đó. Khi đã lọc một PL: mỗi cột là một SKU (GMV ≥ $50), bấm để mở chi tiết SKU.')}</h3><div class="pp-sum" id="pvCm3Hint"></div><div id="pvCm3" class="plot tall"></div></div>
        <div class="card"><h3><span id="pvBurnMapTitle">Ma trận MKT × CM3</span>${tipI('Trục ngang %MKT/GMV, trục dọc CM3 %, kích thước = GMV; chỉ tính phần có cost stack và GMV ≥ $100. Theo Main PL: hai đường chia là trung vị của các Main PL, bấm một chấm để xem SKU bên trong. Theo SKU: đường chia là trung vị của mọi SKU trong phạm vi đang lọc, nên “đốt tiền” ở đây khớp với bảng bên dưới; bấm một chấm để mở chi tiết SKU. Góc dưới-phải (đỏ) = chi MKT trên trung vị nhưng CM3 dưới trung vị.')}</h3><div class="pp-sum" id="pvBurnHint"></div><div id="pvBurn" class="plot tall"></div></div>
      </div>
      <div class="card pp-g"><h3><span id="pvBurnTitle">SKU chi MKT cao, CM3 thấp</span>${tipI('SKU có %MKT/GMV trên trung vị và CM3 % dưới trung vị của mọi SKU trong phạm vi đang lọc (GMV ≥ $100, có cost stack), xếp theo MKT fee; khi đang mở một Main PL thì chỉ còn SKU của Main PL đó. Đề xuất xem lại bid/deal hoặc giá. Bấm một dòng để mở chi tiết SKU.')}</h3>
        <div class="tablewrap" style="max-height:420px"><table id="pvBurnTbl" class="pp-tbl"></table></div></div>
    </section>

    <div class="pp-chap"><span>Khám phá</span></div>
    <section class="pp-sec" id="paRel">
      ${head('Tương quan giữa các chỉ số', 'Hai chỉ số có đi cùng nhau không? (giá, MKT, CM3, traffic)', tog('spLevel', [['spl','Old PL'],['mpl','Main PL'],['sku','SKU']], 'l'), 'Mỗi chấm là một group hoặc SKU. Đường gạch là xu hướng (OLS); hai đường xám là trung vị. Đây là tương quan mô tả, không phải quan hệ nhân quả.')}
      <div class="card">
        <div class="chipbar" id="spPreset" style="margin:0 0 6px"></div>
        <div class="chipbar" id="spCustom" hidden style="margin-bottom:6px">
          <div class="fld"><label for="spCx">Trục X</label><select id="spCx"></select></div><div class="fld"><label for="spCy">Trục Y</label><select id="spCy"></select></div><div class="fld"><label for="spCs">Kích thước</label><select id="spCs"></select></div></div>
        <div class="grid-8-4 pp-g0"><div id="spRel" class="plot tall"></div><div><div class="corr" id="spCorr"></div><div class="readout" id="spRead"></div></div></div>
      </div>
    </section>
  </div>`;
  navH(); window.addEventListener('resize', navH);
  v.addEventListener('keydown', e => { if((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"], tr.clickable')){ e.preventDefault(); e.target.click(); } });
  [SP.from, SP.to] = periodRange(SP.period);
  // a PIC opens the tab on their own products (auth.js ttMyPic)
  { const mine = window.ttMyPic ? ttMyPic() : ''; if(mine && ROWS.some(r => r.pic === mine)) SP.pic = mine; }
  // the scope bar folds to one line once the page scrolls past the first section (always on phones)
  const sc = $('#ppScope'), small = window.matchMedia('(max-width:760px)');
  const setH = () => document.documentElement.style.setProperty('--pp-scope-h', sc.offsetHeight + 'px');
  if(window.ResizeObserver) new ResizeObserver(setH).observe(sc); setH();
  const fold = () => { if(!v.classList.contains('active')) return; const sec = $('#paTrend'), y = window.scrollY, top = sec ? sec.offsetTop - 40 : 400;
    if(small.matches || y > top) sc.classList.add('compact'); else if(y < top - 160){ sc.classList.remove('compact'); sc.classList.remove('open'); }
    $('#spEdit').setAttribute('aria-expanded', sc.classList.contains('open') ? 'true' : 'false'); };
  window.addEventListener('scroll', fold, {passive:true}); small.addEventListener && small.addEventListener('change', fold); fold();
  $('#spEdit').onclick = () => { sc.classList.toggle('open'); fold(); };
  // the jump bar marks the section being read
  if(window.IntersectionObserver){ const spy = new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting) $$('#spJump a').forEach(a => { const on = a.getAttribute('href') === '#' + e.target.id; a.classList.toggle('on', on); if(on) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current'); }); }), {rootMargin:'-30% 0px -65% 0px'});
    $$('#ppA .pp-sec').forEach(x => spy.observe(x)); }
  ['#spCx','#spCy','#spCs'].forEach(id => { const el = $(id); ['gmv','units','asp','mkt','ads','promo','ads_units','glance_views','cm3','mktGmv','tacos','acos','promoGmv','cr','cm3Pct','cm3Unit','mktUnit','gmvYoy'].forEach(k => { const o = document.createElement('option'); o.value = k; o.textContent = M[k].l; el.appendChild(o); }); });
  const onDates = () => { SP.period = 'custom'; SP.from = $('#spFrom').value || SP.from; SP.to = $('#spTo').value || SP.to; if(SP.from > SP.to) [SP.from, SP.to] = [SP.to, SP.from]; renderSP(false); };
  $('#spFrom').onchange = onDates; $('#spTo').onchange = onDates;
  $('#spPresets').onclick = e => { const b = e.target.closest('[data-p]'); if(!b) return; SP.period = b.dataset.p; [SP.from, SP.to] = periodRange(SP.period); renderSP(false); };
  $('#spCompare').onchange = () => { SP.compare = $('#spCompare').value; renderSP(false); };
  const onScope = () => { renderSP(false); };
  $('#spPic').onchange = () => { SP.pic = $('#spPic').value;
    // drop a Main PL / Old PL the new PIC does not have, instead of showing an empty tab
    const mine = ROWS.filter(r => !SP.pic || r.pic === SP.pic);
    if(SP.mpl && !mine.some(r => r.mainPL === SP.mpl)){ SP.mpl = ''; SP.drv = 'mpl'; }
    if(SP.spl && !mine.some(r => r.subPL === SP.spl && (!SP.mpl || r.mainPL === SP.mpl))){ SP.spl = ''; if(SP.drv === 'sku') SP.drv = SP.mpl ? 'spl' : 'mpl'; }
    onScope(); };
  $('#spMpl').onchange = () => { SP.mpl = $('#spMpl').value; SP.spl = ''; SP.drv = SP.mpl ? 'spl' : 'mpl'; onScope(); };
  $('#spSpl').onchange = () => { SP.spl = $('#spSpl').value; if(SP.spl) SP.drv = 'sku'; onScope(); };
  $('#spCh').onchange = () => { SP.ch = $('#spCh').value; onScope(); };
  // Lifecycle: every value ticked by default; untick NPD, Decline… to leave them out (this tab only)
  const lcOpen = on => { $('#spLcPop').hidden = !on; $('#spLc').setAttribute('aria-expanded', on ? 'true' : 'false'); };
  $('#spLc').onclick = e => { e.stopPropagation(); lcOpen($('#spLcPop').hidden); };
  $('#spLcPop').onclick = e => { e.stopPropagation(); if(e.target.closest('[data-lc-all]')){ SP.lcOff = new Set(); onScope(); } };
  $('#spLcPop').onchange = e => { const c = e.target.closest('input[type=checkbox]'); if(!c) return;
    const v = c.value, all = $$('#spLcPop input[type=checkbox]');
    if(!c.checked && all.every(x => !x.checked)){ c.checked = true; return; }   // keep at least one lifecycle
    if(c.checked) SP.lcOff.delete(v); else SP.lcOff.add(v); onScope(); };
  document.addEventListener('click', () => { if($('#spLcPop') && !$('#spLcPop').hidden) lcOpen(false); });
  document.addEventListener('keydown', e => { if(e.key === 'Escape' && $('#spLcPop') && !$('#spLcPop').hidden){ lcOpen(false); $('#spLc').focus(); } });
  $('#spExSpt').onchange = () => { SP.exSpt = $('#spExSpt').checked; onScope(); };
  let qt = null; $('#spQ').oninput = () => { clearTimeout(qt); qt = setTimeout(() => { SP.q = $('#spQ').value.trim().toLowerCase(); onScope(); }, 250); };
  $('#spReset').onclick = () => { SP.pic = SP.mpl = SP.spl = SP.ch = SP.q = ''; SP.lcOff = new Set(); SP.exSpt = false; SP.health = SP.act = null; SP.drv = 'mpl'; $('#spQ').value = ''; if(GS.sku || GS.text){ setGS({}); return; } onScope(); };
  $('#spCrumbs').onclick = e => { const b = e.target.closest('[data-crumb]'); if(!b) return; const c = b.dataset.crumb;
    if(c === 'gs'){ setGS({}); return; }
    if(c === 'all'){ SP.mpl = SP.spl = ''; SP.drv = 'mpl'; } else if(c === 'mpl'){ SP.spl = ''; SP.drv = 'spl'; }
    else if(c === 'spl'){ SP.spl = ''; SP.drv = SP.mpl ? 'spl' : 'mpl'; } else if(c === 'exSpt') SP.exSpt = false; else if(c === 'q'){ SP.q = ''; $('#spQ').value = ''; } else if(c === 'lcOff') SP.lcOff = new Set(); else SP[c] = '';
    onScope(); };
  $('#spJump').onclick = e => { const a = e.target.closest('a'); if(!a) return; e.preventDefault(); spGoTo(a.getAttribute('href').slice(1)); };
  $('#spGrain').onclick = e => { const b = e.target.closest('[data-g]'); if(!b) return; SP.grain = b.dataset.g; spTrend(); };
  $('#spLevel').onclick = e => { const b = e.target.closest('[data-l]'); if(!b) return; SP.relLevel = b.dataset.l; spRel(); };
  $('#spDrvLevel').onclick = e => { const b = e.target.closest('[data-l]'); if(!b) return; SP.drv = b.dataset.l; spDrivers(); spMovers(); };
  $('#spShowAll').onchange = () => { SP.showAll = $('#spShowAll').checked; spSkuTable(); };
  $('#spView').onclick = e => { const b = e.target.closest('[data-v]'); if(!b) return; SP.skuView = b.dataset.v; try { localStorage.setItem('pp.skuView', SP.skuView); } catch(_){} spSkuTable(); };
  $('#spActs').onclick = e => { const b = e.target.closest('[data-a],[data-t]'); if(!b) return;
    if(b.dataset.a === 'clear'){ SP.act = SP.health = null; }
    else if(b.dataset.t) SP.health = SP.health === b.dataset.t ? null : b.dataset.t;
    else SP.act = SP.act === b.dataset.a ? null : b.dataset.a;
    spHealth(); spSkuTable(); };
  ['#spCx','#spCy','#spCs'].forEach(id => $(id).onchange = () => { SP.x = $('#spCx').value; SP.y = $('#spCy').value; SP.s = $('#spCs').value; spRel(); });
  $('#spExport').onclick = spExport; $('#spBExport').onclick = spBExport;
  SPbuilt = true;
}
// Dropdowns cascade (PIC → Main PL → Old PL) so a combination with no SKU cannot be picked; refreshed on each render.
function spSelects(){
  const opts = (id, vals, cur) => { const el = $(id); if(cur && !vals.includes(cur)) vals = [cur, ...vals]; el.innerHTML = '<option value="">All</option>' + vals.map(v => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join(''); el.value = cur || ''; };
  const uq = (rows, k) => [...new Set(rows.map(r => r[k]).filter(Boolean))].sort();
  const byPic = ROWS.filter(r => !SP.pic || r.pic === SP.pic), byMpl = byPic.filter(r => !SP.mpl || r.mainPL === SP.mpl);
  opts('#spPic', uq(ROWS, 'pic'), SP.pic); opts('#spMpl', uq(byPic, 'mainPL'), SP.mpl); opts('#spSpl', uq(byMpl, 'subPL'), SP.spl);
  opts('#spCh', uq(ROWS, 'channel'), SP.ch); spLcUi();
  $('#spExSpt').checked = SP.exSpt; $('#spCompare').value = SP.compare;
  if(document.activeElement !== $('#spQ')) $('#spQ').value = SP.q;
  $('#spFrom').value = SP.from; $('#spTo').value = SP.to; const mx = V2.state.maxDate || ''; $('#spFrom').max = mx; $('#spTo').max = mx;
  $$('#spPresets .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.p === SP.period));
}
// Lifecycle checklist (button label: All, the ticked values when there are 1–2, else n/total)
const LC_NONE = '(Trống)';
function spLcUi(){
  const vals = [...new Set(ROWS.map(r => r.lifecycle || ''))].sort((a, b) => !a ? 1 : !b ? -1 : a.localeCompare(b));
  [...SP.lcOff].forEach(v => { if(!vals.includes(v)) SP.lcOff.delete(v); });
  const on = vals.filter(v => !SP.lcOff.has(v)), name = v => v || LC_NONE;
  const btn = $('#spLc'); btn.textContent = !SP.lcOff.size ? 'All' : on.length <= 2 ? on.map(name).join(', ') : `${on.length}/${vals.length} lifecycle`;
  btn.classList.toggle('on', SP.lcOff.size > 0); btn.title = SP.lcOff.size ? 'Đang bỏ: ' + [...SP.lcOff].map(name).join(', ') : 'Tất cả lifecycle';
  $('#spLcPop').innerHTML = `<button type="button" class="pp-linkbtn" data-lc-all="1"${SP.lcOff.size ? '' : ' disabled'}>Chọn tất cả</button>` +
    vals.map(v => `<label class="pp-ms-opt"><input type="checkbox" value="${esc(v)}"${SP.lcOff.has(v) ? '' : ' checked'}> ${esc(name(v))}<span class="v2-note">${ROWS.filter(r => (r.lifecycle || '') === v).length}</span></label>`).join('');
}
function spJumpUi(){ if(!$('#spJump').children.length) $('#spJump').innerHTML = JUMPS.map(([id, l]) => `<a href="#${id}">${l}</a>`).join(''); }
// the two 7-day windows of the old Product Performance trend rule, ending on the latest data date
function spWin(){ const mx = V2.state.maxDate || todayISO(); return {f1: addDaysIso(mx, -6), t1: mx, f2: addDaysIso(mx, -13), t2: addDaysIso(mx, -7)}; }
function spComparePeriod(S = SP){
  if(S.compare === 'yoy') return [addMonths(S.from, -12), addMonths(S.to, -12)];
  const n = daysBetweenInclusive(S.from, S.to); return [addDaysIso(S.from, -n), addDaysIso(S.from, -1)];
}
function spScope(ignore){
  return ROWS.filter(r => (!SP.pic || r.pic === SP.pic) && (ignore === 'mpl' || !SP.mpl || r.mainPL === SP.mpl) && (ignore === 'spl' || ignore === 'mpl' || !SP.spl || r.subPL === SP.spl) && (!SP.ch || r.channel === SP.ch) && !SP.lcOff.has(r.lifecycle || '')
    && (!SP.q || [r.sku, r.productName, r.asin, r.mainPL, r.subPL, r.pic].join(' ').toLowerCase().includes(SP.q)) && (!SP.exSpt || !(r.channel || '').toUpperCase().includes('SPT')) && matchGS(r));
}
function aggFor(rows, map){ const a = emptyAgg(); rows.forEach(r => { const x = map.get(r.sku); if(x) addInto(a, x); }); return derive(a); }
const cmpLabel = () => SP.compare === 'yoy' ? 'vs LY' : 'vs kỳ trước';
// Old Product Performance rule: trend = GMV of the last 7 days vs the 7 days before, ±15 %.
function trendOf(sku){
  const a = SP.w1.get(sku), b = SP.w2.get(sku), t7 = +(a && a.gmv) || 0, p7 = +(b && b.gmv) || 0;
  let trendPct = null, trendLabel = 'N/A';
  if(a || b){
    if(p7 > 0){ trendPct = +((t7 - p7) / p7 * 100).toFixed(1); trendLabel = trendPct >= 15 ? 'Growing' : trendPct <= -15 ? 'Declining' : 'Stable'; }
    else if(t7 > 0){ trendPct = Infinity; trendLabel = 'Growing'; }
    else { trendPct = 0; trendLabel = 'Stable'; }
  }
  return {t7, p7, trendPct, trendLabel};
}
// Rule-based flag of the old Product Performance tab: stock risk first, then trend, then ads efficiency.
function suggestAction(r){
  if(r.docBand === 'OOS') return {label:'Restock now — OOS', cls:'red'};
  if(r.docBand === 'DOC <14d') return {label:'Reorder soon (<14d cover)', cls:'red'};
  if(r.trendLabel === 'Declining' && r.docBand === 'DOC >90d') return {label:'Overstock — push promo / clear', cls:'gray'};
  const tacos = r.actualGMV ? (r.adsActual / r.actualGMV * 100) : null;
  if(r.trendLabel === 'Declining' && r.adsActual > 0 && tacos !== null && tacos > 15) return {label:'Declining + high TACOS — review ads/price', cls:'amber'};
  if(r.trendLabel === 'Declining' && !(r.adsActual > 0)) return {label:'Declining, no ads running — consider launching', cls:'amber'};
  if(r.trendLabel === 'Declining') return {label:'Declining — check listing/competition/price', cls:'amber'};
  if(r.trendLabel === 'Growing') return {label:'Growing — maintain / scale', cls:'green'};
  if(r.trendLabel === 'Stable') return {label:'Stable — monitor', cls:'gray'};
  return {label:'Not enough data yet', cls:'gray'};
}
const ACTIONS = ['Restock now — OOS','Reorder soon (<14d cover)','Overstock — push promo / clear','Declining + high TACOS — review ads/price','Declining, no ads running — consider launching','Declining — check listing/competition/price','Growing — maintain / scale','Stable — monitor','Not enough data yet'];

// GMV bridge: GMV = glance views × CR × ASP, only on the sales that have glance views: SKU/days with no
// glance view (e.g. SPT, hourly-only days) are left out of both periods. LMDI split: the parts add up exactly
// to the change g1 − g0 of that GMV.
function decomp(c, p){
  const parts = a => { const u = +a.units || 0, g = +a.gmv || 0, gv = +a.glance_views || 0, gu = GV_RPC ? (+a.gv_units || 0) : u;
    const asp = u > 0 ? g / u : 0, ok = gv > 0 && gu > 0 && asp > 0, ggv = ok ? gu * asp : 0;
    return {g, gv, cr: gv > 0 ? gu / gv : 0, asp, ggv, ok}; };
  const a = parts(c), b = parts(p), out = {g0: b.ggv, g1: a.ggv, d: a.ggv - b.ggv, tr:0, cr:0, asp:0, na:false};
  if(a.ok && b.ok){ const L = Math.abs(a.ggv - b.ggv) < 1e-9 ? a.ggv : (a.ggv - b.ggv) / Math.log(a.ggv / b.ggv);
    out.tr = L * Math.log(a.gv / b.gv); out.cr = L * Math.log(a.cr / b.cr); out.asp = L * Math.log(a.asp / b.asp); }
  else if((a.g > 0 && a.gv <= 0) || (b.g > 0 && b.gv <= 0)) out.na = true;   // sold but no glance views recorded on one side
  else out.tr = a.ggv - b.ggv;                                                // listing started or stopped selling
  return out;
}
const FACT = [['tr','traffic (glance views)'],['cr','chuyển đổi (CR)'],['asp','giá bán (ASP)']];
const mainFactor = D => { if(D.na) return ''; const sg = Math.sign(D.d) || 1, f = FACT.filter(x => Math.sign(D[x[0]]) === sg).sort((a, b) => Math.abs(D[b[0]]) - Math.abs(D[a[0]]))[0]; return f && Math.abs(D[f[0]]) >= 1 ? f[1] : ''; };
function drawWf(id, g0, g1, D, l0, l1){
  // Drawn as floating bars (not Plotly's waterfall) so the two totals can follow the tab's colours:
  // grey = comparison period, blue = this period; green / red = a part that raised / lowered GMV.
  const el = $('#' + id); if(window.Plotly && el.data) Plotly.purge(el);
  if(!(g0 > 0) || D.na){ el.innerHTML = `<div class="v2-note pp-empty">${!(g0 > 0) ? 'Kỳ so sánh không có doanh số, không phân rã được.' : 'Một trong hai kỳ có doanh số nhưng không có glance view, nên không tách được traffic và chuyển đổi.'}</div>`; return; }
  const steps = [['Traffic<br>(glance views)', D.tr], ['Chuyển đổi<br>(CR)', D.cr], ['Giá bán<br>(ASP)', D.asp]];
  const lv = [g0]; steps.forEach(s => lv.push(lv[lv.length - 1] + s[1]));
  const lo = Math.min(...lv, g1), hi = Math.max(...lv, g1), span = Math.max(hi - lo, hi * .04);
  const pct = v => (v >= 0 ? '+' : '−') + Math.abs(v / g0 * 100).toFixed(1) + '%';
  const br = t => t.replace(/^GMV /, 'GMV<br>');
  const x = [br(l0), ...steps.map(s => s[0]), br(l1)];
  const base = [0, ...steps.map((s, i) => Math.min(lv[i], lv[i + 1])), 0];
  const y = [g0, ...steps.map(s => Math.abs(s[1])), g1];
  const col = [PAL.other, ...steps.map(s => s[1] < 0 ? PAL.crit : PAL.good), '#2a78d6'];
  const txt = [`<b>${f$(g0)}</b>`, ...steps.map(s => `<b>${sgn$(s[1])}</b><br>${pct(s[1])}`), `<b>${f$(g1)}</b>`];
  const hov = [`${l0}: ${f$(g0)}`, ...steps.map(s => `${s[0].replace('<br>', ' ')}: ${sgn$(s[1])} (${pct(s[1])} so với ${l0.replace(/^GMV /, '')})`), `${l1}: ${f$(g1)} (${pct(g1 - g0)})`];
  const n = x.length, conn = lv.map((v, i) => ({type:'line', xref:'x', yref:'y', x0:i + .36, x1:i + .64, y0:v, y1:v, line:{color:'#B8C0CC', width:1, dash:'dot'}}));
  draw(id, [{type:'bar', x, y, base, marker:{color:col, line:{width:0}}, width:.72, text:txt, textposition:'outside', cliponaxis:false, textfont:{size:11, color:PAL.ink},
    customdata:hov, hovertemplate:'%{customdata}<extra></extra>'}],
    lay({showlegend:false, height:innerWidth > 1100 ? 400 : 320, bargap:.28, margin:{l:56, r:10, t:30, b:44}, shapes:conn,
      xaxis:ax({tickfont:{size:11, color:PAL.ink}, fixedrange:true, range:[-.6, n - .4]}), yaxis:ax({tickprefix:'$', tickformat:'~s', fixedrange:true, range:[Math.max(0, lo - span * .9), hi + span * .5]})}));
}
const WF_TIP = `GMV = Glance views × CR × ASP. Mỗi cột giữa là phần GMV thay đổi do một yếu tố; các phần cộng lại đúng bằng mức thay đổi (phân rã LMDI). Chỉ tính doanh số có glance view: SKU hoặc ngày không ghi nhận GV (vd. kênh SPT, ngày chỉ có file hourly) không được tính vào GMV của cả hai kỳ, nên hai cột GMV ở đây có thể thấp hơn ô GMV phía trên. Trục dọc không bắt đầu từ 0.<br><br><b>Cách tính</b> (trên tổng của nhóm đang lọc, kỳ này so với kỳ so sánh)<ul><li>CR = units ÷ glance views (chỉ units của ngày có GV); ASP = GMV ÷ units; GMV có GV = GV × CR × ASP.</li><li>Mỗi cột = L × ln(chỉ số kỳ này ÷ kỳ so sánh), với L = (G₁ − G₀) ÷ ln(G₁ ÷ G₀) và G = GMV có GV. Vì ln GV + ln CR + ln ASP = ln G nên ba cột cộng lại đúng bằng G₁ − G₀, không có phần dư.</li><li>Cách đọc: “Traffic −$10K” nghĩa là nếu chỉ lượt xem thay đổi, CR và giá giữ nguyên, thì GMV đổi khoảng −$10K.</li><li>Vì tính trên tổng nhóm, CR và ASP gồm cả thay đổi cơ cấu sản phẩm (SKU rẻ bán nhiều lên thì ASP nhóm giảm dù không SKU nào giảm giá). Muốn biết SKU nào kéo số, xem bảng Đóng góp ở cấp SKU: cột Do traffic / Do CR / Do giá được tính riêng cho từng SKU.</li><li>Một kỳ có doanh số mà không có GV: không tách được. Một bên không có doanh số (listing mới hoặc đã ngừng bán): toàn bộ phần chênh tính vào Traffic.</li></ul>`;
const ICON_DL = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>';
const wfNote = (to) => V2.state.gvMax && to > V2.state.gvMax ? `Glance view chỉ có tới ${dm(V2.state.gvMax)}; doanh số sau ngày đó không được tính vào GMV kỳ này ở đây (kỳ so sánh vẫn tính đủ ngày).` : '';

async function renderSP(refetch = true){
  if(!SPbuilt) spBuild();
  if(SP.period !== 'custom') [SP.from, SP.to] = periodRange(SP.period);   // follows the latest data date
  spSelects(); spJumpUi();
  if(!V2.state.schemaOk) $('#spSchema').innerHTML = schemaHint;
  const tok = ++SP.tok, mx = V2.state.maxDate || todayISO();
  if(refetch || SP.wKey !== mx){
    try { const w = spWin(), [w1, w2] = await Promise.all([rpcMap(w.f1, w.t1), rpcMap(w.f2, w.t2)]);
      if(tok !== SP.tok) return; SP.w1 = new Map(w1.map(r => [r.sku, r])); SP.w2 = new Map(w2.map(r => [r.sku, r])); SP.wKey = mx; }
    catch(e){ if(tok !== SP.tok) return; console.error(e); if(missingSchema(e)) $('#spSchema').innerHTML = schemaHint; toast('Không tải được dữ liệu 7 ngày: ' + (e.message || e)); }
  }
  if(tok !== SP.tok) return;
  await renderA(refetch, tok);
  if(tok !== SP.tok) return;
  SPdirty = false;
  if(SP.pendingGo){ const id = SP.pendingGo; SP.pendingGo = null; setTimeout(() => spGoTo(id), 60); }
  if(GS.sku && SP.openedFor !== GS.sku){ SP.openedFor = GS.sku; openSkuDetail(GS.sku); }
  if(!GS.sku) SP.openedFor = null;
}
function spCrumbs(scope){
  const chip = (key, label) => `<button type="button" class="pp-chip" data-crumb="${key}" title="Bỏ bộ lọc này">${esc(label)} <span aria-hidden="true">×</span></button>`;
  const path = [`<button type="button" class="pp-crumb${!SP.mpl ? ' on' : ''}" data-crumb="all">${SP.pic ? 'Danh mục của ' + esc(SP.pic) : 'Toàn bộ danh mục'}</button>`];
  if(SP.mpl) path.push(`<button type="button" class="pp-crumb${!SP.spl ? ' on' : ''}" data-crumb="mpl">${esc(SP.mpl)}</button>`);
  if(SP.mpl && SP.spl) path.push(`<span class="pp-crumb on">${esc(SP.spl)}</span>`);
  const chips = [SP.pic && chip('pic', 'PIC: ' + SP.pic), (!SP.mpl && SP.spl) && chip('spl', 'Old PL: ' + SP.spl), SP.ch && chip('ch', 'Channel: ' + SP.ch), SP.lcOff.size && chip('lcOff', 'Bỏ lifecycle: ' + [...SP.lcOff].map(v => v || LC_NONE).join(', ')),
    SP.exSpt && chip('exSpt', 'Không gồm SPT'), SP.q && chip('q', 'Tìm: ' + SP.q), (GS.sku || GS.text) && chip('gs', 'Tìm toàn trang: ' + (GS.sku || GS.text))].filter(Boolean);
  const live = SP.to >= (V2.state.lockBefore || '9999') ? ' · tháng hiện tại cập nhật theo giờ' : '';
  const [pf, pt] = spComparePeriod(), when = `${dmy(SP.from)}→${dmy(SP.to)} so với ${dmy(pf)}→${dmy(pt)}`;
  $('#spCrumbs').innerHTML = `<span class="pp-path">${path.join('<span class="pp-gt" aria-hidden="true">›</span>')}</span>${chips.join('')}
    <span class="pp-meta">${scope.length}/${ROWS.length} SKU · ${when} · data tới ${dm(V2.state.maxDate || SP.to)}${live}</span>`;
}

// =============================== PHÂN TÍCH KỲ ===============================
async function renderA(refetch, tok){
  const [pf, pt] = spComparePeriod(), key = [SP.from, SP.to, pf, pt].join('|');
  if(refetch || key !== SP.key){
    $('#spPeriodTitle').textContent = 'Đang tải…';
    try {
      const [cur, prev] = await Promise.all([rpcMap(SP.from, SP.to), rpcMap(pf, pt)]);
      if(tok !== SP.tok) return;
      SP.cur = new Map(cur.map(r => [r.sku, withCm3(r.sku, r)])); SP.prev = new Map(prev.map(r => [r.sku, withCm3(r.sku, r)])); SP.key = key;
    } catch(e){ if(tok !== SP.tok) return; console.error(e); if(missingSchema(e)) $('#spSchema').innerHTML = schemaHint; $('#spPeriodTitle').textContent = 'Không tải được dữ liệu: ' + (e.message || e); return; }
  }
  if(tok !== SP.tok) return;
  const scope = spScope();
  cm3Blend = blendFor(scope);
  SP.rows = spEnrich(scope);
  spBurn();
  spCrumbs(scope);
  $('#spPeriodTitle').textContent = `Tổng quan · ${dm(SP.from)}/${SP.from.slice(0, 4)} → ${dm(SP.to)}/${SP.to.slice(0, 4)}`;
  spTiles(scope); spWhy(scope); spTrend(); spDrivers(); spMovers(); spTree(); spProfit(); spRel(); spHealth(); spSkuTable();
}
function spEnrich(scope){
  return scope.map(k => {
    const a = derive(addInto(emptyAgg(), SP.cur.get(k.sku) || {})), p = derive(addInto(emptyAgg(), SP.prev.get(k.sku) || {}));
    const vel = k.sig && isNum(k.sig.vel) ? k.sig.vel * 7 : 0, st = stockOf(k);
    return {...a, sku:k.sku, asin:k.asin, productName:k.productName, pic:k.pic, mainPL:k.mainPL, subPL:k.subPL, rrp:k.rrp, p,
      prevGmv:p.gmv, gmvD: p.gmv ? a.gmv / p.gmv - 1 : NaN, stock:st, cover: vel ? st / vel : (st > 0 ? Infinity : NaN), docDays:k.docDays, docBand:k.docBand, ...trendOf(k.sku)};
  }).map(o => { o.action = suggestAction({...o, actualGMV:o.gmv, adsActual:o.ads}); return o; });
}
// "MKT cao, CM3 thấp": %MKT/GMV above and CM3 % below the scope's medians (SKUs with GMV ≥ $100 and a cost stack) — the old burn map.
function spBurn(){
  const b = SP.rows.filter(r => r.gmv >= 100 && isNum(r.cm3Pct) && isNum(r.mktGmv));
  const med = arr => { const s = [...arr].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] || 0; };
  const mM = med(b.map(r => r.mktGmv)), mC = med(b.map(r => r.cm3Pct));
  SP.burn = new Set(b.filter(r => r.mktGmv > mM && r.cm3Pct < mC).map(r => r.sku)); SP.burnMed = {mM, mC, n:b.length};
}
function gvTile(k, c, p, to, cmpLabel, spark){
  const gvMax = V2.state.gvMax, sp = spark ? `<div class="spk" data-k="${k}"></div>` : '';
  const lbl = `<div class="k">${M[k].l}</div>`;
  if(!(c.glance_views > 0)) return `<div class="tile">${lbl}<div class="v">—</div><div class="d"><span>kỳ này không có GV (chỉ file hourly)${gvMax ? ' · GV tới ' + dm(gvMax) : ''}</span></div>${sp}</div>`;
  const partial = gvMax && to > gvMax;
  if(k === 'glance_views' && partial) return `<div class="tile">${lbl}<div class="v">${M[k].f(c[k])}</div><div class="d"><span>GV chỉ có tới ${dm(gvMax)}</span></div>${sp}</div>`;
  return `<div class="tile">${lbl}<div class="v">${M[k].f(c[k])}</div><div class="d">${deltaHtml(c[k], p[k], M[k].inv, M[k].rate)}<span>${cmpLabel}${partial ? ' · GV tới ' + dm(gvMax) : ''}</span></div>${sp}</div>`;
}
let cm3Blend = null;
function blendFor(scope){
  const c = aggFor(scope, SP.cur);
  return {base: div(c.cm3_base, c.cm3_units), unitShare: div(c.cm3_units, c.units), gmvShare: div(c.cm3_gmv, c.gmv), mktShare: div(c.cm3_mkt, c.ads * .985 + c.promo)};
}
function withCm3Trend(r, scope){
  const b = cm3Blend || blendFor(scope);
  const o = {...r};
  if(isNum(b.base) && isNum(b.unitShare)){
    o.cm3 = (+r.units || 0) * b.unitShare * b.base - ((+r.ads || 0) * .985 + (+r.promo || 0)) * (isNum(b.mktShare) ? b.mktShare : 1);
    o.cm3_gmv = (+r.gmv || 0) * (isNum(b.gmvShare) ? b.gmvShare : 0);
  } else { o.cm3 = 0; o.cm3_gmv = 0; }
  return o;
}

// ---- Tổng quan: the 17 metrics of the old Sales Performance tiles (6 large + 11 compact, each with a 12-month sparkline)
//      plus the old Product Performance tile "SKU tăng / giảm" ----
const KPI_MAIN = ['gmv','units','asp','mktGmv','cm3','cm3Pct'];
// two rows, related metrics side by side: spend next to its ratio; traffic → conversion, organic then ads
const KPI_MORE = [
  {l:'Chi phí MKT', d:'Ads + Promo', ks:['mkt','ads','tacos','acos','promo','promoGmv']},
  {l:'Traffic & chuyển đổi', d:'Organic, rồi Ads', ks:['glance_views','cr','ctr','acr','ads_units','skuUD']},
];
// Secondary metrics: one compact cell each (value + change), no sparkline
function stripCell(k, c, p){
  const gvMax = V2.state.gvMax; let v = M[k].f(c[k]), d = deltaHtml(c[k], p[k], M[k].inv, M[k].rate), title = '';
  if(k === 'glance_views' || k === 'cr'){
    if(!(c.glance_views > 0)){ v = '—'; d = '<span class="dl flat">không có GV</span>'; title = 'Kỳ này chỉ có file hourly (không có cột glance view)' + (gvMax ? '; GV có tới ' + dm(gvMax) : ''); }
    else if(gvMax && SP.to > gvMax){ title = 'Chỉ tính trên ngày có GV (tới ' + dm(gvMax) + '); sau đó file hourly không có GV'; if(k === 'glance_views') d = '<span class="dl flat">tới ' + dm(gvMax) + '</span>'; }
  }
  if(!M[k].rate && isNum(c[k]) && isNum(p[k]) && p[k] > 0 && p[k] < Math.abs(c[k]) * .05){ d = '<span class="dl flat">kỳ so sánh ≈ 0</span>'; title = `Kỳ so sánh chỉ có ${M[k].f(p[k])}, % thay đổi không có ý nghĩa`; }
  else if(isNum(p[k]) && !title) title = 'Kỳ so sánh: ' + M[k].f(p[k]);
  return `<div class="pp-sc"${title ? ` title="${esc(title)}"` : ''}><span class="k">${M[k].l}</span><b>${v}</b>${d}</div>`;
}
// Return text at the top right of the Units tile: customer_returns of the daily export, counted on the return date (days that only have the hourly
// file count 0). Read from sales_daily apart from the aggregate RPCs (only rows with a return, 2 columns) and kept per period,
// so a filter change only re-sums it.
const RET_ICO = '<svg viewBox="0 0.8 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3 2.5 6.5 6 10"/><path d="M2.5 6.5H10a3.5 3.5 0 0 1 0 7H7"/></svg>';
const RET_BAD = 0.08;   // return rate above this turns the chip red
async function spReturns(scope, c, p, cmp){
  const [pf, pt] = spComparePeriod(), key = [SP.from, SP.to, pf, pt].join('|');
  const paint = () => {
    const el = $('#spRet'); if(!el) return;
    const R = SP.ret, put = (a, b, t, bad) => { el.classList.toggle('bad', !!bad); el.innerHTML = `${RET_ICO}Return ${a}${b ? ' ' + b : ''}`; el.title = t; };
    if(!R || R.key !== key){ put('…', '', 'Đang tải return'); return; }
    if(R.err){ put('—', '', 'Chưa tải được return'); return; }
    const sum = m => scope.reduce((t, r) => t + (m.get(r.sku) || 0), 0), cu = sum(R.cur), pu = sum(R.prev);
    const cr = div(cu, c.units), pr = div(pu, p.units);
    const bad = isNum(cr) && cr > RET_BAD;
    put(fN(cu), '· ' + fP(cr), (bad ? `Return rate trên ${RET_BAD * 100}%. ` : '') + `Return units (customer_returns của file daily) · rate = return / units kỳ này. ${cmp}: ${fN(pu)} · ${fP(pr)}. Tính theo ngày hoàn, không phải ngày đặt; ngày chỉ có file hourly tính 0, nên kỳ rất gần hiện tại thường thấp hơn thực tế.`, bad);
  };
  paint();
  if(SP.ret && SP.ret.key === key) return;
  const tok = SP.tok, load = (f, t) => selectAll('sales_daily', q => q.gt('customer_returns', 0).gte('date', f).lte('date', t).order('id'), 'sku,customer_returns')
    .then(rows => { const m = new Map(); rows.forEach(r => m.set(r.sku, (m.get(r.sku) || 0) + (+r.customer_returns || 0))); return m; });
  try {
    const [cur, prev] = await Promise.all([load(SP.from, SP.to), load(pf, pt)]);
    if(tok !== SP.tok) return;
    SP.ret = {key, cur, prev};
  } catch(e){ if(tok !== SP.tok) return; console.warn('returns', e); SP.ret = {key, err:true}; }
  paint();
}
async function spTiles(scope){
  const c = aggFor(scope, SP.cur), p = aggFor(scope, SP.prev), cmp = cmpLabel();
  const tile = (k, big) => {
    if(k === 'glance_views' || k === 'cr') return gvTile(k, c, p, SP.to, cmp, true);
    let d = deltaHtml(c[k], p[k], M[k].inv, M[k].rate), t = '';
    if(!M[k].rate && isNum(c[k]) && isNum(p[k]) && p[k] > 0 && p[k] < Math.abs(c[k]) * .05){ d = '<span class="dl flat">kỳ so sánh ≈ 0</span>'; t = ` title="Kỳ so sánh chỉ có ${esc(M[k].f(p[k]))}, % thay đổi không có ý nghĩa"`; }
    return `<div class="tile${big ? ' pp-kpi' : ''}${k === 'gmv' ? ' pp-hero' : ''}"${t}><div class="k${k === 'units' ? ' pp-kr' : ''}">${M[k].l}${k === 'units' ? '<span class="pp-ret" id="spRet"></span>' : ''}</div><div class="v">${M[k].f(c[k])}</div><div class="d">${d}<span>${cmp}${big ? ' · ' + M[k].f(p[k]) : ''}</span></div><div class="spk" data-k="${k}"></div></div>`;
  };
  const grow = SP.rows.filter(r => r.prevGmv > 0 && r.gmv - r.prevGmv > 0).length, decl = SP.rows.filter(r => r.prevGmv > 0 && r.gmv - r.prevGmv < 0).length;
  $('#spTiles').innerHTML = KPI_MAIN.map(k => tile(k, true)).join('');
  const skuUD = `<div class="pp-sc" title="Số SKU có GMV ở kỳ so sánh mà GMV kỳ này cao hơn / thấp hơn"><span class="k">SKU tăng / giảm</span><b><span class="pp-pos">${grow}</span> / <span class="pp-neg">${decl}</span></b><span class="pp-sc-n">SKU có data kỳ so sánh</span></div>`;
  $('#spStrip').innerHTML = KPI_MORE.map(g => `<div class="pp-strip-l">${g.l}<small>${g.d} · ${cmp}</small></div>` + g.ks.map(k => k === 'skuUD' ? skuUD : stripCell(k, c, p)).join('')).join('');
  spReturns(scope, c, p, cmp);
  const tok = SP.tok;
  try {
    const to = SP.to, from = addMonths(to.slice(0, 8) + '01', -11);
    const tr = await rpcAll('sales_trend', {p_from: from, p_to: to, p_grain: 'month', p_skus: skuParam(scope)});
    if(tok !== SP.tok) return;
    const rows = tr.map(r => derive(addInto(emptyAgg(), withCm3Trend(r, scope))));
    $$('#ppA .pp-kpis .spk').forEach(el => { el.innerHTML = spark(rows.map(a => a[el.dataset.k]), el.closest('.pp-hero') ? '#BFD8F7' : '#2a78d6'); el.title = '12 tháng gần nhất'; });
  } catch(e){ console.warn(e); }
}

// ---- Vì sao GMV thay đổi: bridge + the few facts worth acting on, each one a shortcut ----
function spWhy(scope){
  const c = aggFor(scope, SP.cur), p = aggFor(scope, SP.prev), D = decomp(c, p);
  $('#spWfTitle').textContent = `Phân rã thay đổi GMV ${cmpLabel()}`;
  $('#spWfHint').innerHTML = wfNote(SP.to);
  { const d = D.d, f = mainFactor(D);   // GMV of the sales with glance views, as in the bridge
    $('#spWfSum').innerHTML = D.g0 > 0 && !D.na ? `GMV có GV <b>${f$(D.g0)}</b> → <b>${f$(D.g1)}</b> <span class="${d < 0 ? 'pp-neg' : 'pp-pos'}"><b>${sgn$(d)}</b> (${d >= 0 ? '+' : ''}${(d / D.g0 * 100).toFixed(1)}%)</span>${f ? ` · yếu tố lớn nhất: <b>${f}</b>` : ''}` : ''; }
  drawWf('spWf', D.g0, D.g1, D, SP.compare === 'yoy' ? 'GMV năm trước' : 'GMV kỳ trước', 'GMV kỳ này');
}

function spGrain(S = SP){
  if(S.grain !== 'auto') return S.grain;
  const n = daysBetweenInclusive(S.from, S.to);
  return n <= 62 ? 'day' : n <= 400 ? 'week' : 'month';
}
// S: the choices (period, comparison, grain, metrics); at: where it is drawn, for which SKUs and how CM3 is worked out.
// Product Performance draws it with its own scope, the pop-up of one SKU (V2.openTrend) with its own S and at
const TREND_AT = {id:'sp', skus:() => skuParam(spScope()), cm3:() => { const scope = spScope(); return r => withCm3Trend(r, scope); }};
async function spTrend(S = SP, at = TREND_AT){
  const el = k => '#' + at.id + k, again = () => spTrend(S, at);
  $$(el('Grain') + ' .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.g === S.grain));
  const rateColors = CAT5.slice(0, 3);
  chipRow($(el('Abs')), ABS_KEYS.map(k => ({k, l:M[k].l})), m => m.k === S.abs, m => { S.abs = m.k; again(); });
  chipRow($(el('Rates')), RATE_KEYS.map(k => ({k, l:M[k].l})), m => S.rates.includes(m.k), m => { if(S.rates.includes(m.k)) S.rates = S.rates.filter(x => x !== m.k); else { S.rates.push(m.k); if(S.rates.length > 3) S.rates.shift(); } again(); }, m => rateColors[S.rates.indexOf(m.k)]);
  const cm3 = at.cm3(), g = spGrain(S), skus = at.skus();
  const [pf, pt] = spComparePeriod(S);
  let cur, prev; const tt = S.trTok = (S.trTok || 0) + 1;
  try { [cur, prev] = await Promise.all([rpcAll('sales_trend', {p_from: S.from, p_to: S.to, p_grain: g, p_skus: skus}), rpcAll('sales_trend', {p_from: pf, p_to: pt, p_grain: g, p_skus: skus})]); }
  catch(e){ if(tt === S.trTok && $(el('Trend'))){ if(at.none) at.none(null); $(el('Trend')).innerHTML = '<div class="notice">Không tải được trend: ' + esc(e.message || e) + '</div>'; } return; }
  if(tt !== S.trTok || !$(el('Trend'))) return;   // a newer request (grain, chip, scope) is on its way, or the pop-up is closed
  if(at.none && at.none(cur, prev)) return;
  const shift = S.compare === 'yoy' ? (g === 'month' ? (iso => addMonths(iso, 12)) : (iso => addDaysIso(iso, 364))) : (iso => addDaysIso(iso, daysBetweenInclusive(S.from, S.to)));
  const prevBy = new Map(prev.map(r => [ g === 'month' ? shift(r.period) : (g === 'week' ? sundayOf(shift(r.period)) : shift(r.period)), derive(addInto(emptyAgg(), cm3(r)))]));
  const cA = cur.map(r => derive(addInto(emptyAgg(), cm3(r))));
  const x = cur.map(r => r.period);
  const am = M[S.abs]; const money = ['gmv','mkt','ads','promo','cm3','asp'].includes(S.abs);
  const fmtX = g === 'month' ? '%b-%y' : '%d/%m';
  const data = [
    {type:'bar', x, y:cA.map(a => a[S.abs]), name:am.l + ' kỳ này', marker:{color:'#2a78d6'}, xaxis:'x', yaxis:'y', hovertemplate:`%{x|${g === 'month' ? '%b-%Y' : '%d/%m/%Y'}}<br>${am.l}: ${money ? '$' : ''}%{y:,.${S.abs === 'asp' ? 2 : 0}f}<extra></extra>`},
    {type:'scatter', mode:'lines+markers', x, y:x.map(p => { const a = prevBy.get(p); return a ? a[S.abs] : null; }), name:am.l + (S.compare === 'yoy' ? ' năm trước' : ' kỳ trước'), line:{color:'#8A94A3', width:1.6, dash:'dot'}, marker:{size:4, color:'#8A94A3'}, xaxis:'x', yaxis:'y', hovertemplate:`${S.compare === 'yoy' ? 'LY' : 'Kỳ trước'}: ${money ? '$' : ''}%{y:,.${S.abs === 'asp' ? 2 : 0}f}<extra></extra>`},
  ];
  S.rates.forEach((k, i) => data.push({type:'scatter', mode:'lines+markers', x, y:cA.map(a => a[k]), name:M[k].l, line:{color:rateColors[i], width:2}, marker:{size:6, color:rateColors[i], line:{width:1.5, color:'#fff'}}, xaxis:'x', yaxis:'y2', hovertemplate:`${M[k].l}: %{y:.${k === 'cr' || k === 'ctr' ? 2 : 1}%}<extra></extra>`}));
  const pb = V2.periodBar(at.id + 'Trend', {x, grain:g, full:true});   // thin slider under the chart: narrow / slide the window live
  draw(at.id + 'Trend', data, lay({
    grid:{rows:2, columns:1, subplots:[['xy'],['xy2']], roworder:'top to bottom'}, dragmode:'pan',
    xaxis:ax({anchor:'y2', type:'date', tickformat:fmtX, range: pb ? pb.range : undefined}), yaxis:ax({domain:[.44, 1], title:{text:am.l, font:{color:PAL.muted, size:11}}, tickprefix:money ? '$' : '', tickformat:S.abs === 'asp' ? ',.0f' : '~s', rangemode:'tozero', fixedrange:true}),
    yaxis2:ax({domain:[0, .36], title:{text:'Tỷ lệ', font:{color:PAL.muted, size:11}}, tickformat:'.0%', rangemode:'tozero', fixedrange:true}),
    hovermode:'x unified', bargap:.3, margin:{l:62, r:16, t:30, b:40}, legend:{orientation:'h', y:1.02, yanchor:'bottom', x:0, font:{color:PAL.muted, size:11}},
  }));
  if(pb) pb.attach();
}
function groupAgg(rows, keyFn, map){
  const g = new Map();
  rows.forEach(r => { const k = keyFn(r) || 'Unclassified'; if(!g.has(k)) g.set(k, {rows:[], a:emptyAgg()}); const e = g.get(k); e.rows.push(r); const x = map.get(r.sku); if(x) addInto(e.a, x); });
  g.forEach(e => derive(e.a));
  return g;
}

// ---- Đóng góp: GMV change per group (Main PL → Old PL → SKU), split into traffic / CR / price.
//      At Old PL level this is the old "Xếp hạng" table (Old PL, GMV, so sánh, CM3 %) with more columns. ----
const LVL = {mpl:['Main PL', r => r.mainPL], spl:['Old PL', r => r.subPL], sku:['SKU', r => r.sku]};
function spDrivers(){
  $$('#spDrvLevel .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.l === SP.drv));
  const [lname, kf] = LVL[SP.drv], scope = spScope(), z = derive(emptyAgg());
  const cur = groupAgg(scope, kf, SP.cur), prev = groupAgg(scope, kf, SP.prev), c = aggFor(scope, SP.cur), p = aggFor(scope, SP.prev);
  const mk = (k, e, pmap, nm) => { const pe = pmap.get(k), pa = pe ? pe.a : z, pg = pa.gmv; return {k, n:e.rows.length, name: nm ? e.rows[0].productName || '' : '', a:e.a, pg, d:e.a.gmv - pg, dp: pg ? e.a.gmv / pg - 1 : NaN, D:decomp(e.a, pa)}; };
  let items = [...cur].map(([k, e]) => mk(k, e, prev, SP.drv === 'sku')).filter(x => x.a.gmv > 0 || x.pg > 0);
  // No Main PL / Old PL filter: a click on a group opens its SKUs right under it (several can be open);
  // with a PL filter set, a click drills down a level as before
  const inline = SP.drv !== 'sku' && !SP.mpl && !SP.spl;
  if(!SP.drvOpen) SP.drvOpen = new Set();
  const isOpen = k => inline && SP.drvOpen.has(SP.drv + '|' + k);
  const subsOf = x => { const rs = cur.get(x.k).rows, sc = groupAgg(rs, r => r.sku, SP.cur), sp = groupAgg(rs, r => r.sku, SP.prev);
    return [...sc].map(([k, e]) => mk(k, e, sp, true)).filter(y => y.a.gmv > 0 || y.pg > 0).sort(srt); };
  const T = decomp(c, p), totD = c.gmv - p.gmv;
  const sk = SP.drvSort === 'auto' ? (totD < 0 ? 'd' : 'dr') : SP.drvSort, by = f => (a, b) => f(a) - f(b);
  const srt = {gmv:(a, b) => b.a.gmv - a.a.gmv, d:by(x => x.d), dr:(a, b) => b.d - a.d, dp:by(x => isNum(x.dp) ? x.dp : 1e9), name:(a, b) => String(a.k).localeCompare(String(b.k)),
    tr:by(x => x.D.tr), cr:by(x => x.D.cr), asp:by(x => x.D.asp)}[sk] || ((a, b) => b.a.gmv - a.a.gmv);
  items.sort(srt);
  const total = items.length, cut = SP.drv === 'sku' ? 60 : 999; items = items.slice(0, cut);
  $('#spDrvTitle').textContent = 'Theo ' + lname + (SP.spl ? ' trong ' + SP.spl : SP.mpl ? ' trong ' + SP.mpl : '');
  $('#spDrvHint').innerHTML = `${total} ${lname} · so ${SP.compare === 'yoy' ? 'với cùng kỳ năm trước' : 'với kỳ liền trước'} · ${SP.drv === 'sku' ? 'bấm một SKU để mở chi tiết' : inline ? 'bấm một dòng để xem các SKU bên trong' : 'bấm một dòng để đi sâu một cấp'}${total > cut ? ` · hiện ${cut}/${total} SKU theo thứ tự đang chọn (đủ danh sách ở Bảng SKU)` : ''}`;
  const arrow = k => sk === k ? ' ▾' : (k === 'd' && sk === 'dr') ? ' ▴' : '';
  const pct = x => isNum(x.dp) ? `<span class="${x.dp < 0 ? 'pp-neg' : 'pp-pos'}">${x.dp >= 0 ? '+' : ''}${(x.dp * 100).toFixed(1)}%</span>` : (x.a.gmv > 0 ? '<span class="v2-note">mới</span>' : '—');
  const fcells = D => { if(D.na) return '<td class="num v2-note" colspan="3" title="Một trong hai kỳ có doanh số nhưng không có glance view">không tách được</td>';
    const big = mainFactor(D); return FACT.map(([k, l]) => { const v = D[k]; return `<td class="num"><span class="${v < -.5 ? 'pp-neg' : v > .5 ? 'pp-pos' : 'v2-note'}${l === big && Math.abs(v) >= 1 ? ' pp-strong' : ''}">${Math.abs(v) < .5 ? '0' : sgn$(v)}</span></td>`; }).join(''); };
  const CHEV = '<svg class="pp-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const row = (x, sub, base, open) => `<tr class="clickable${sub ? ' pp-sub' : ''}${!sub && (x.k === SP.mpl || x.k === SP.spl) ? ' sel' : ''}${open ? ' open' : ''}" tabindex="0" data-k="${esc(x.k)}"${sub ? ' data-sub="1"' : ''}${inline && !sub ? ` aria-expanded="${!!open}"` : ''} title="${esc(sub ? 'Bấm để mở chi tiết SKU' : isNum(totD) && totD ? `Đóng góp ${fP(x.d / totD, 0)} vào tổng thay đổi ${sgn$(totD)}` : '')}">
      <td class="pp-drv-nm">${inline && !sub ? CHEV : ''}<span class="t">${esc(x.k)}</span>${x.name ? `<span class="v2-note">${esc(x.name.slice(0, 44))}</span>` : `<span class="v2-note">${x.n} SKU</span>`}<div class="pp-share"><span style="width:${(base ? Math.max(0, x.a.gmv) / base * 100 : 0).toFixed(1)}%"></span></div></td>
      <td class="num">${f$(x.a.gmv)}</td><td class="num">${pct(x)}</td>${fcells(x.D)}<td class="num">${fP(x.a.mktGmv)}</td><td class="num">${fP(x.a.cm3Pct)}</td></tr>`;
  const th = (k, l, cls, tip) => `<th${k ? ` data-s="${k}"` : ''} class="${cls || ''}"${tip ? ` title="${esc(tip)}"` : ''}>${l}${k ? arrow(k) : ''}</th>`;
  $('#spDrv').innerHTML = `<thead><tr>${th('name', lname)}${th('gmv', 'GMV', 'num')}${th('dp', 'Δ % ' + cmpLabel(), 'num')}${th('tr', 'Do traffic', 'num', 'Phần Δ GMV do glance views thay đổi')}${th('cr', 'Do CR', 'num', 'Phần Δ GMV do tỷ lệ chuyển đổi (units/GV) thay đổi')}${th('asp', 'Do giá', 'num', 'Phần Δ GMV do ASP thay đổi')}${th('', '%MKT/GMV', 'num')}${th('', 'CM3 %', 'num')}</tr></thead><tbody>
    <tr class="pp-tot"><td><b>Tổng</b> <span class="v2-note">${scope.length} SKU</span></td><td class="num"><b>${f$(c.gmv)}</b></td><td class="num">${pct({dp: p.gmv ? c.gmv / p.gmv - 1 : NaN, a:c})}</td>${fcells(T)}<td class="num">${fP(c.mktGmv)}</td><td class="num">${fP(c.cm3Pct)}</td></tr>` +
    items.map(x => { const open = isOpen(x.k), subs = open ? subsOf(x) : [], SUB_MAX = 30;
      return row(x, false, c.gmv, open) + (open ? subs.slice(0, SUB_MAX).map(y => row(y, true, x.a.gmv)).join('') +
        `<tr class="pp-sub pp-more"><td colspan="8">${subs.length > SUB_MAX ? `Hiện ${SUB_MAX}/${subs.length} SKU theo thứ tự đang chọn · ` : subs.length ? '' : 'Không có SKU nào có GMV trong hai kỳ · '}<button type="button" class="pp-linkbtn" data-drill="${esc(x.k)}">Lọc trang theo ${esc(x.k)} ›</button></td></tr>` : ''); }).join('') + '</tbody>';
  $$('#spDrv th[data-s]').forEach(t => t.onclick = () => { const s = t.dataset.s; SP.drvSort = s === 'd' && sk === 'd' ? 'dr' : s; spDrivers(); });
  $$('#spDrv tr.clickable').forEach(tr => { const go = () => { const k = tr.dataset.k;
      if(tr.dataset.sub){ openSkuDetail(k); return; }
      if(inline){ spDrvToggle(k); return; }
      spDrill(SP.drv, k); };
    tr.onclick = e => { if(e.target.closest('a,button')) return; go(); }; });   // Enter / Space: the view's keydown handler clicks tr.clickable
  $$('#spDrv [data-drill]').forEach(b => b.onclick = () => spDrill(SP.drv, b.dataset.drill));
}
// open / close a group's SKUs in the Đóng góp table, keeping keyboard focus on its row
function spDrvToggle(k, keepOpen){
  const o = SP.drv + '|' + k; if(!SP.drvOpen) SP.drvOpen = new Set();
  if(SP.drvOpen.has(o) && !keepOpen) SP.drvOpen.delete(o); else SP.drvOpen.add(o);
  spDrivers();
  const tr = $$('#spDrv tr.clickable:not([data-sub])').find(t => t.dataset.k === k); if(tr) tr.focus({preventScroll:true});
  return tr;
}
// the old behaviour: filter the page to the group and go one level down (Main PL → Old PL → SKU)
function spDrill(lvl, k){
  if(lvl === 'mpl'){ SP.mpl = k; SP.spl = ''; SP.drv = 'spl'; }
  else if(lvl === 'spl'){ SP.spl = k; SP.drv = 'sku'; }
  else { openSkuDetail(k); return; }
  renderSP(false);
}
// ---- Product mix (treemap of the old Sales Performance tab) ----
// ---- Kéo giảm / kéo tăng: top 10 each way, period vs comparison. Follows the level picked in the
//      Đóng góp table (Main PL / Old PL / SKU); a click drills down the same way the table does. ----
function spMovers(){
  const lvl = SP.drv, [lname, kf] = LVL[lvl], isSku = lvl === 'sku';
  let xs;
  if(isSku) xs = SP.rows.map(r => ({k:r.sku, r, now:r.gmv, was:r.prevGmv}));
  else {
    const g = new Map();
    SP.rows.forEach(r => { const k = kf(r) || 'Unclassified'; const e = g.get(k) || {k, n:0, now:0, was:0}; e.n++; e.now += r.gmv || 0; e.was += r.prevGmv || 0; g.set(k, e); });
    xs = [...g.values()];
  }
  xs.forEach(x => { x.d = +(x.now - x.was).toFixed(2); });
  const dn = xs.filter(x => x.d < 0).sort((a, b) => a.d - b.d).slice(0, 10), up = xs.filter(x => x.d > 0).sort((a, b) => b.d - a.d).slice(0, 10);
  const maxD = Math.max(1, ...[...dn, ...up].map(x => Math.abs(x.d)));
  const stopped = xs.filter(x => x.was > 50 && x.now <= 0).sort((a, b) => b.was - a.was);
  $('#spMoverTitle').textContent = lname + ' kéo giảm / kéo tăng';
  $('#spMoverHint').innerHTML = stopped.length ? `<span class="pp-neg"><b>${stopped.length} ${lname} không còn doanh số</b></span> (kỳ so sánh ${f$(stopped.reduce((t, x) => t + x.was, 0))}): ${stopped.slice(0, 8).map(x => esc(x.k)).join(', ')}${stopped.length > 8 ? '…' : ''}` : `Top 10 mỗi chiều, ${cmpLabel()}`;
  const nm = x => isSku
    ? `<b>${esc(x.k)}</b>${SP.pic ? '' : `<small>${esc(x.r.pic || '')}</small>`}<span>${esc(x.r.productName || '')}</span>`
    : `<b>${esc(x.k)}</b><span>${x.n} SKU</span>`;
  const tip = x => isSku ? `${x.r.productName || ''} · ${x.r.pic || ''} · ${f$(x.was)} → ${f$(x.now)}` : `${x.k} · ${x.n} SKU · ${f$(x.was)} → ${f$(x.now)}`;
  const item = x => `<div class="pp-mv${isSku ? '' : ' grp'}${!isSku && (x.k === SP.mpl || x.k === SP.spl) ? ' sel' : ''}" role="button" tabindex="0" data-k="${esc(x.k)}" title="${esc(tip(x))}">
    <div class="nm">${nm(x)}</div>
    <div class="pp-mv-bar"><span class="${x.d < 0 ? 'neg' : 'pos'}" style="width:${(Math.abs(x.d) / maxD * 100).toFixed(1)}%"></span></div>
    <div class="num ${x.d < 0 ? 'pp-neg' : 'pp-pos'}">${sgn$(x.d)}</div><div class="num pc">${x.was > 0 ? (x.d >= 0 ? '+' : '') + (x.d / x.was * 100).toFixed(0) + '%' : 'mới'}</div></div>`;
  $('#spMovers').innerHTML = `<div class="pp-mvcol"><div class="pp-mv-h neg">Kéo giảm</div>${dn.map(item).join('') || `<div class="v2-note pp-mv-empty">Không có ${lname} giảm trong phạm vi này.</div>`}</div>
    <div class="pp-mvcol"><div class="pp-mv-h pos">Kéo tăng</div>${up.map(item).join('') || `<div class="v2-note pp-mv-empty">Không có ${lname} tăng trong phạm vi này.</div>`}</div>`;
  // no PL filter: open the group's SKUs in the Đóng góp table and bring it into view; with a filter, drill down as before
  const go = k => {
    if(!isSku && !SP.mpl && !SP.spl){ const tr = spDrvToggle(k, true); if(tr) tr.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center'}); return; }
    spDrill(lvl, k);
  };
  $$('#spMovers .pp-mv').forEach(el => { el.onclick = () => go(el.dataset.k); });   // Enter / Space: the view's keydown handler clicks [role=button]
}
function spTree(){
  // Treemap of GMV by Main PL, one hue: the darker the tile, the bigger its share of GMV (5 steps of the
  // dashboard blue; white text on the 2 dark steps, navy on the light ones, all >= 6:1 contrast).
  // Up to 15 Main PLs with >= 0.5% of GMV get a tile; the rest fold into one grey "Khác" tile, so no tile is
  // too small to read. Long names on small tiles break onto two lines instead of shrinking.
  const narrow = innerWidth < 760, scope = spScope('mpl'), TOP = narrow ? 6 : 15, MIN_SH = narrow ? .05 : .005;   // phones: fewer, bigger tiles
  const cur = groupAgg(scope, r => r.mainPL || '(trống)', SP.cur), prev = groupAgg(scope, r => r.mainPL || '(trống)', SP.prev);
  const all = [...cur].filter(([, e]) => e.a.gmv > 0).sort((x, y) => y[1].a.gmv - x[1].a.gmv);
  const el = $('#spTree');
  if(!all.length){ if(window.Plotly && el.data) Plotly.purge(el); el.innerHTML = '<div class="v2-note pp-empty">Không có doanh số trong phạm vi này.</div>'; return; }
  const sumA = list => derive(list.reduce((acc, [, e]) => addInto(acc, e.a), emptyAgg()));
  const pgOf = k => { const pe = prev.get(k); return pe ? pe.a.gmv : 0; };
  const tot = all.reduce((t, [, e]) => t + e.a.gmv, 0);
  let cut = all.findIndex(([, e], i) => i >= TOP || e.a.gmv / tot < MIN_SH); if(cut < 0 || cut >= all.length - 1) cut = all.length;   // folding a single tile helps nobody
  const items = all.slice(0, cut).map(([k, e]) => ({k, n:e.rows.length, a:e.a, pg:pgOf(k)}));
  const rest = all.slice(cut);
  const OTHER = rest.length ? `Khác (${rest.length} Main PL)` : null;
  // the folded Main PLs are children of "Khác": clicking it opens the group (each of them gets a tile),
  // "Quay lại" in the line above closes it; with one of them picked as the filter, the chart opens on the group
  const kids = rest.map(([k, e]) => ({k, n:e.rows.length, a:e.a, pg:pgOf(k), kid:true}));
  const restTot = kids.reduce((t, x) => t + x.a.gmv, 0);
  if(OTHER) items.push({k:OTHER, other:true, names:rest.map(([k]) => k), n:kids.reduce((t, x) => t + x.n, 0), a:sumA(rest), pg:kids.reduce((t, x) => t + x.pg, 0)});
  const inOther = !!(OTHER && SP.mpl && kids.some(x => x.k === SP.mpl));
  const open = !!OTHER && (SP.treeOther === undefined ? inOther : SP.treeOther);
  const nodes = [...items, ...kids];
  const RAMP = ['#174f96', '#2563b8', '#7fb0ea', '#a9cbf2', '#cfe1f8'], GREY = '#D5DAE1';
  const step = sh => sh >= .2 ? 0 : sh >= .1 ? 1 : sh >= .05 ? 2 : sh >= .03 ? 3 : 4;
  const kidStep = sh => sh >= .25 ? 1 : sh >= .12 ? 2 : sh >= .06 ? 3 : 4;       // shade by share inside "Khác"
  const fade = (hex, al) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${al})`; };
  const stepOf = x => x.kid ? kidStep(x.a.gmv / (restTot || 1)) : step(x.a.gmv / tot);
  const fill = nodes.map(x => x.other ? GREY : RAMP[stepOf(x)]);
  const dark = nodes.map(x => !x.other && stepOf(x) <= 1);
  const on = x => !SP.mpl || SP.mpl === x.k || (x.other && inOther);   // with a Main PL picked, the others fade
  const ROOT = 'Tất cả Main PL';
  const pctTxt = v => (v * 100).toFixed(1) + '%';
  const wrap = (t, sh) => { if(sh >= (narrow ? .3 : .08) || t.length <= 16) return esc(t); const w = t.split(' '); let best = 1, bd = 1e9;
    for(let i = 1; i < w.length; i++){ const d = Math.abs(w.slice(0, i).join(' ').length - w.slice(i).join(' ').length); if(d < bd){ bd = d; best = i; } }
    return w.length > 1 ? esc(w.slice(0, best).join(' ')) + '<br>' + esc(w.slice(best).join(' ')) : esc(t); };
  draw('spTree', [{
    type:'treemap', labels:[ROOT, ...nodes.map(x => x.k)], parents:['', ...nodes.map(x => x.kid ? OTHER : ROOT)],
    values:[tot, ...nodes.map(x => x.a.gmv)], branchvalues:'total', sort:false, maxdepth:2, level: open ? OTHER : '',
    marker:{colors:['rgba(0,0,0,0)', ...nodes.map((x, i) => on(x) ? fill[i] : fade(fill[i], .28))], cornerradius:6, pad:{t:0, l:0, r:0, b:0},
      line:{width:[0, ...nodes.map(x => SP.mpl === x.k ? 3 : 2)], color:['#fff', ...nodes.map(x => SP.mpl === x.k ? '#FF7000' : '#fff')]}},
    text:['', ...nodes.map(x => `<span style="font-size:13px">${f$(x.a.gmv)} · ${pctTxt(x.a.gmv / tot)}</span><br><span style="font-size:12px">CM3 ${isNum(x.a.cm3Pct) ? fP(x.a.cm3Pct) : '—'}</span>${x.other ? '<br><span style="font-size:12px">▸ Bấm để mở</span>' : ''}`)],
    texttemplate:'<b>%{customdata[7]}</b><br>%{text}', textposition:'top left',
    textfont:{family:'Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif', size:15,
      color:['#fff', ...nodes.map((x, i) => !on(x) ? PAL.muted : dark[i] ? '#fff' : PAL.navy)]},
    customdata:[['', '', '', '', '', '', '', ''], ...nodes.map(x => [
      f$(x.a.gmv) + ' · ' + pctTxt(x.a.gmv / tot) + ' tổng',
      x.pg ? `${SP.compare === 'yoy' ? 'cùng kỳ năm trước' : 'kỳ trước'} ${f$(x.pg)} (${x.a.gmv >= x.pg ? '+' : ''}${pctTxt(x.a.gmv / x.pg - 1)})` : 'kỳ so sánh không có doanh số',
      x.n + ' SKU', Math.round(x.a.units).toLocaleString('en-US'), fP(x.a.mktGmv), f$(x.a.cm3) + ' · ' + fP(x.a.cm3Pct),
      x.other ? x.names.slice(0, 10).join(', ') + (x.names.length > 10 ? '…' : '') + ' · bấm để mở / thu lại' : 'Bấm để lọc cả tab theo Main PL này',
      x.other ? esc(x.k) : wrap(x.k, x.kid ? x.a.gmv / (restTot || 1) : x.a.gmv / tot)])],
    hovertemplate:'<b>%{label}</b> · %{customdata[2]}<br>GMV %{customdata[0]}<br>So với %{customdata[1]}<br>Units %{customdata[3]} · %MKT/GMV %{customdata[4]}<br>CM3 %{customdata[5]}<br><i>%{customdata[6]}</i><extra></extra>',
    hoverlabel:{bgcolor:'#fff', bordercolor:PAL.line, font:{color:PAL.ink, size:12}},
    tiling:{pad:0, packing:'squarify'}, pathbar:{visible:false},
  }], lay({margin:{l:0, r:0, t:0, b:0}, height:440}));
  const hint = $('#spTreeHint'), setOpen = v => { SP.treeOther = v; spTree(); };
  if(hint) hint.innerHTML = open ? `Đang mở <b>${esc(OTHER)}</b> (màu theo tỷ trọng trong nhóm) · <button type="button" class="pp-linkbtn" id="spTreeBack">‹ Quay lại tất cả Main PL</button>`
    : `Bấm một ô để lọc cả tab theo Main PL đó, bấm lại để bỏ lọc.${OTHER ? ' Bấm ô “Khác” để xem các Main PL nhỏ bên trong.' : ''}`;
  if(open) $('#spTreeBack').onclick = () => setOpen(false);
  if(el.removeAllListeners) el.removeAllListeners('plotly_treemapclick');
  if(el.on) el.on('plotly_treemapclick', ev => { const m = ev.points[0].label;
    if(m === ROOT){ if(open) setOpen(false); return false; }
    if(m === OTHER){ setOpen(!open); return false; }
    if(kids.some(x => x.k === m)) SP.treeOther = true;
    SP.mpl = SP.mpl === m ? '' : m; SP.spl = ''; SP.drv = SP.mpl ? 'spl' : 'mpl'; renderSP(false); return false; });
}
// ---- Lợi nhuận & MKT: by Main PL while the tab's Main PL / Old PL filters are on All; a click on a Main PL
//      (bar or dot) opens its SKUs here only, without touching the tab filters; with a PL filtered, SKUs directly ----
function pfState(){
  if(SP.mpl || SP.spl) return {sku:true, pick:'', rows:SP.rows};
  const kf = r => r.mainPL || 'Unclassified';
  let pick = SP.pf || '';
  if(pick && !SP.rows.some(r => kf(r) === pick)) pick = '';
  return {kf, sku:!!pick, pick, rows: pick ? SP.rows.filter(r => kf(r) === pick) : SP.rows};
}
function pfOpen(k){ SP.pf = k || ''; spProfit(); }
function spProfit(){
  const st = pfState();
  $('#pvNav').innerHTML = SP.mpl || SP.spl ? `Đang xem từng SKU trong <b>${esc(SP.spl || SP.mpl)}</b> (theo bộ lọc của tab) · bấm một SKU để mở chi tiết.`
    : st.pick ? `<button type="button" class="pp-linkbtn" id="pvBack">‹ Tất cả Main PL</button> › <b>${esc(st.pick)}</b> · ${st.rows.length} SKU · bấm một SKU để mở chi tiết.`
    : 'Đang xem theo <b>Main PL</b> · bấm một Main PL (cột hoặc chấm) để xem từng SKU bên trong.';
  if(st.pick) $('#pvBack').onclick = () => pfOpen('');
  spCm3(st); spBurnMap(st); spBurnTable(st);
}
function spCm3(st){
  // CM3 $ per Main PL (or per SKU once opened): the 8 biggest earners on top, the 8 biggest losses below
  const isSku = st.sku, lname = isSku ? 'SKU' : 'Main PL', el = $('#pvCm3');
  $('#pvCm3Title').textContent = 'CM3 theo ' + lname + (st.pick ? ' · ' + st.pick : '');
  const xs = (isSku ? st.rows.map(r => ({k:r.sku, a:r, n:1, name:r.productName || ''}))
    : [...groupAgg(spScope(), st.kf, SP.cur)].map(([k, e]) => ({k, a:e.a, n:e.rows.length, name:''})))
    .filter(x => isNum(x.a.cm3Pct) && isNum(x.a.cm3) && x.a.gmv >= (isSku ? 50 : 1));
  const pos = xs.filter(x => x.a.cm3 > 0).sort((a, b) => b.a.cm3 - a.a.cm3), neg = xs.filter(x => x.a.cm3 < 0).sort((a, b) => b.a.cm3 - a.a.cm3);
  const loss = neg.reduce((t, x) => t + x.a.cm3, 0);
  $('#pvCm3Hint').innerHTML = xs.length ? `${pos.length} ${lname} lãi · ${neg.length ? `<span class="pp-neg"><b>${neg.length} ${lname} lỗ</b> (${f$(loss)})</span>` : 'không ' + lname + ' nào lỗ'}${pos.length > 8 || neg.length > 8 ? ' · hiện 8 lãi nhất và 8 lỗ nhất' : ''}${isSku ? '' : ' · bấm một cột để xem SKU'}` : '';
  if(!xs.length){ if(window.Plotly && el.data) Plotly.purge(el); el.innerHTML = `<div class="v2-note pp-empty">Không có ${lname} nào có cost stack${isSku ? ' và GMV ≥ $50' : ''}.</div>`; return; }
  const shown = [...pos.slice(0, 8), ...neg.slice(-8)];                // top to bottom: biggest profit … biggest loss
  const cut = (t, n) => t.length > n ? t.slice(0, n - 1) + '…' : t;
  const lab = shown.map(x => cut(x.k, isSku ? 14 : 26)).map((t, i, all) => all.indexOf(t) < i ? t + '\u200b'.repeat(i) : t);   // equal labels would merge into one bar
  const mx = Math.max(1, ...shown.map(x => Math.abs(x.a.cm3)));
  draw('pvCm3', [{type:'bar', orientation:'h', y:lab, x:shown.map(x => x.a.cm3), marker:{color:shown.map(x => x.a.cm3 < 0 ? PAL.crit : PAL.pos)},
    text:shown.map(x => `${f$(x.a.cm3)} · ${fP(x.a.cm3Pct)}`), textposition:'outside', cliponaxis:false, textfont:{size:10.5, color:PAL.ink},
    customdata:shown.map(x => [x.k, isSku ? x.name.slice(0, 55) : x.n + ' SKU', f$(x.a.gmv), fP(x.a.mktGmv), isSku ? 'Bấm để mở chi tiết SKU' : 'Bấm để xem SKU của Main PL này']),
    hovertemplate:'<b>%{customdata[0]}</b> · %{customdata[1]}<br>CM3 %{x:$,.0f} · %{text}<br>GMV %{customdata[2]} · %MKT/GMV %{customdata[3]}<br><i>%{customdata[4]}</i><extra></extra>'}],
    lay({height:Math.max(260, shown.length * 26 + 56), bargap:.32, showlegend:false, margin:{l:8, r:12, t:8, b:34},
      xaxis:ax({tickprefix:'$', tickformat:'~s', range:[Math.min(0, ...shown.map(x => x.a.cm3)) - mx * .45, Math.max(0, ...shown.map(x => x.a.cm3)) + mx * .45], fixedrange:true}),
      yaxis:ax({automargin:true, autorange:'reversed', tickfont:{size:11, color:PAL.ink}, fixedrange:true}),
      shapes:[{type:'line', xref:'x', yref:'paper', x0:0, x1:0, y0:0, y1:1, line:{color:PAL.muted, width:1}}]}));
  if(el.removeAllListeners) el.removeAllListeners('plotly_click');
  if(el.on) el.on('plotly_click', ev => { const x = shown[ev.points[0].pointIndex]; if(!x) return; if(isSku) openSkuDetail(x.k); else pfOpen(x.k); });
}
function spBurnMap(st){
  // %MKT/GMV × CM3 %, split at the medians into four labelled quadrants; the bottom-right one ("đốt tiền":
  // MKT above the median, CM3 below) is red and its biggest spenders are named on the chart.
  // Main PL view: medians of the Main PLs. SKU view: medians of every SKU in the tab scope (SP.burn), so the
  // red corner matches the table below even with one Main PL opened.
  const isSku = st.sku, lname = isSku ? 'SKU' : 'Main PL', el = $('#pvBurn');
  $('#pvBurnMapTitle').textContent = 'Ma trận MKT × CM3 · ' + (st.pick ? st.pick : 'theo ' + lname);
  let b, mM, mC, burn;
  if(isSku){
    b = st.rows.filter(r => isNum(r.cm3Pct) && isNum(r.mktGmv) && r.gmv >= 100).map(r => ({key:r.sku, sub:(r.productName || '').slice(0, 55), gmv:r.gmv, mkt:r.mkt, mktGmv:r.mktGmv, cm3Pct:r.cm3Pct}));
    ({mM, mC} = SP.burnMed || {mM:0, mC:0}); burn = new Set(b.filter(p => SP.burn.has(p.key)).map(p => p.key));
  } else {
    b = [...groupAgg(spScope(), st.kf, SP.cur)].map(([k, e]) => ({key:k, sub:e.rows.length + ' SKU', gmv:e.a.gmv, mkt:e.a.mkt, mktGmv:e.a.mktGmv, cm3Pct:e.a.cm3Pct}))
      .filter(p => isNum(p.cm3Pct) && isNum(p.mktGmv) && p.gmv >= 100);
    const med = arr => { const s = [...arr].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] || 0; };
    mM = med(b.map(p => p.mktGmv)); mC = med(b.map(p => p.cm3Pct));
    burn = new Set(b.filter(p => p.mktGmv > mM && p.cm3Pct < mC).map(p => p.key));
  }
  if(!b.length){ $('#pvBurnHint').innerHTML = ''; if(window.Plotly && el.data) Plotly.purge(el); el.innerHTML = `<div class="v2-note pp-empty">Không có ${lname} nào có cost stack và GMV ≥ $100.</div>`; return; }
  const mxG = Math.max(1, ...b.map(p => p.gmv)), size = p => (isSku ? 7 : 10) + (isSku ? 24 : 30) * Math.sqrt(p.gmv / mxG);
  // a few extreme points (tiny GMV, huge %MKT) would squeeze everyone else into a corner: the axes stop a bit past
  // the 95th percentile and those points sit on the edge as an arrow (the hover keeps their real values)
  const qt = (arr, f) => { const v = [...arr].sort((m, n) => m - n); return v[Math.min(v.length - 1, Math.floor(f * (v.length - 1)))]; };
  const xsA = b.map(p => p.mktGmv), ysA = b.map(p => p.cm3Pct);
  const xCap = Math.max(mM * 2, qt(xsA, .95) * 1.15, .05), yFloor = Math.min(mC - .05, qt(ysA, .05) - .05), yCeil = Math.max(mC + .05, qt(ysA, .95) + .05);
  const px = p => Math.min(p.mktGmv, xCap), py = p => Math.max(yFloor, Math.min(yCeil, p.cm3Pct));
  const sym = p => p.mktGmv > xCap ? 'triangle-right' : p.cm3Pct < yFloor ? 'triangle-down' : p.cm3Pct > yCeil ? 'triangle-up' : 'circle';
  const clipped = b.some(p => sym(p) !== 'circle');
  $('#pvBurnHint').innerHTML = `${b.length} ${lname}${st.pick ? ` trong <b>${esc(st.pick)}</b>` : ''} · ${isSku ? 'trung vị mọi SKU đang lọc' : 'trung vị'} %MKT/GMV <b>${fP(mM)}</b>, CM3 <b>${fP(mC)}</b> · <span class="pp-neg"><b>${burn.size} ${lname}</b> ở góc “đốt tiền”</span>${isSku ? '' : ' · bấm một chấm để xem SKU'}${clipped ? ' · ▶ ▼ = nằm ngoài trục, rê chuột để xem số' : ''}`;
  const pad = (lo, hi) => { const d = Math.max(hi - lo, .02) * .08; return [lo - d, hi + d]; };
  const xr = pad(Math.min(0, ...b.map(px)), Math.max(mM + .01, ...b.map(px))), yr = pad(Math.min(mC - .01, ...b.map(py)), Math.max(mC + .01, ...b.map(py)));
  // names on the chart: the 5 biggest spenders of the red corner, as boxed labels on a thin leader line. Each label
  // tries a few spots around its dot and keeps the first one that stays inside the plot and clears the other
  // labels and the named dots (rough pixel maths from the element size, good enough to avoid collisions).
  const namedL = [...b].filter(p => burn.has(p.key)).sort((p, q) => q.mkt - p.mkt).slice(0, 5);
  const short = t => t.length > 18 ? t.slice(0, 17) + '…' : t;
  const W = (el.clientWidth || 640) - 66, Hh = (el.clientHeight || 420) - 76;
  const toX = v => (v - xr[0]) / (xr[1] - xr[0]) * W, toY = v => (1 - (v - yr[0]) / (yr[1] - yr[0])) * Hh;
  const dots = b.map(p => ({x:toX(px(p)), y:toY(py(p)), r:size(p) / 2}));
  const boxes = [], hit = (a, c) => a.x0 < c.x1 && c.x0 < a.x1 && a.y0 < c.y1 && c.y0 < a.y1;
  const labels = namedL.map(p => {
    const x = toX(px(p)), y = toY(py(p)), t = short(p.key), w = t.length * 6 + 10, h = 17, r = size(p) / 2;
    const side = x > W * .6 ? -1 : 1, d = r + 14;
    const cand = [[0, -d - 8], [side * (d + w / 2), 0], [0, d + 8], [side * (d + w / 2 - 10), -d], [side * (d + w / 2 - 10), d], [-side * (d + w / 2), 0], [0, -d - 30], [0, d + 30]];
    let best = null, bestScore = 1e9;
    for(const [ox, oy] of cand){
      const bx = {x0:x + ox - w / 2, x1:x + ox + w / 2, y0:y + oy - h / 2, y1:y + oy + h / 2};
      let sc = (bx.x0 < 0 || bx.x1 > W || bx.y0 < 0 || bx.y1 > Hh) ? 100 : 0;
      sc += boxes.filter(o => hit(o, bx)).length * 10 + dots.filter(o => hit({x0:o.x - o.r, x1:o.x + o.r, y0:o.y - o.r, y1:o.y + o.r}, bx)).length;
      if(sc < bestScore){ bestScore = sc; best = [ox, oy, bx]; } if(!sc) break;
    }
    boxes.push(best[2]);
    return {x:px(p), y:py(p), xref:'x', yref:'y', ax:best[0], ay:best[1], text:esc(t), showarrow:true, arrowhead:0, arrowwidth:1, arrowcolor:'#B8BFC8', standoff:r,
      font:{size:10.5, color:PAL.crit}, bgcolor:'rgba(255,255,255,.94)', bordercolor:'#F0B9B9', borderwidth:1, borderpad:2};
  });
  const trace = (rs, name, color, op) => ({type:'scatter', mode:'markers', name, x:rs.map(px), y:rs.map(py),
    marker:{size:rs.map(size), symbol:rs.map(sym), color, opacity:op, line:{width:1.2, color:'#fff'}},
    customdata:rs.map(p => [p.key, p.sub, p.gmv, p.mkt, p.mktGmv, p.cm3Pct, isSku ? 'Bấm để mở chi tiết SKU' : 'Bấm để xem SKU của Main PL này']),
    hovertemplate:'<b>%{customdata[0]}</b> · %{customdata[1]}<br>%MKT/GMV %{customdata[4]:.1%} · CM3 %{customdata[5]:.1%}<br>GMV %{customdata[2]:$,.0f} · MKT %{customdata[3]:$,.0f}<br><i>%{customdata[6]}</i><extra></extra>'});
  const shapes = [{type:'rect', xref:'x', yref:'y', x0:mM, x1:xr[1], y0:yr[0], y1:mC, fillcolor:'rgba(214,69,69,.08)', line:{width:0}, layer:'below'},
    {type:'line', xref:'x', yref:'paper', x0:mM, x1:mM, y0:0, y1:1, line:{color:'#C9CED6', width:1.2}}, {type:'line', xref:'paper', yref:'y', x0:0, x1:1, y0:mC, y1:mC, line:{color:'#C9CED6', width:1.2}}];
  if(yr[0] < 0 && yr[1] > 0) shapes.push({type:'line', xref:'paper', yref:'y', x0:0, x1:1, y0:0, y1:0, line:{color:PAL.crit, width:1, dash:'dot'}});
  draw('pvBurn', [trace(b.filter(p => !burn.has(p.key)), lname + ' khác', PAL.pos, .55), trace(b.filter(p => burn.has(p.key)), 'Đốt tiền: MKT cao · CM3 thấp (vùng đỏ)', PAL.crit, .85)],
    lay({xaxis:ax({tickformat:'.0%', range:xr, title:{text:'%MKT/GMV →', font:{size:11, color:PAL.muted}}}), yaxis:ax({tickformat:'.0%', range:yr}),
      legend:{orientation:'h', x:0, y:1.02, yanchor:'bottom', font:{size:11, color:PAL.muted}}, margin:{l:56, r:10, t:30, b:46}, hovermode:'closest', shapes,
      annotations:[{xref:'paper', yref:'paper', x:0, y:1, xanchor:'right', yanchor:'bottom', xshift:-6, text:'CM3 % ↑', showarrow:false, font:{size:11, color:PAL.muted}}, ...labels]}));
  if(el.removeAllListeners) el.removeAllListeners('plotly_click');
  if(el.on) el.on('plotly_click', ev => { const k = ev.points[0].customdata[0]; if(!k) return; if(isSku) openSkuDetail(k); else pfOpen(k); });
}
function spBurnTable(st){
  const rs = st.rows.filter(r => SP.burn.has(r.sku)).sort((a, b) => b.mkt - a.mkt);
  $('#pvBurnTitle').textContent = `SKU chi MKT cao, CM3 thấp${st.pick ? ' trong ' + st.pick : ''} · ${rs.length} SKU`;
  $('#pvBurnTbl').innerHTML = '<thead><tr><th>SKU</th><th>Tên</th><th>PIC</th><th>Main PL</th><th class="num">GMV</th><th class="num">MKT fee</th><th class="num">%MKT/GMV</th><th class="num">CM3 %</th><th class="num">CM3 $</th></tr></thead><tbody>' +
    (rs.map(p => `<tr class="clickable" tabindex="0" data-sku="${esc(p.sku)}"><td><b>${esc(p.sku)}</b></td><td><span class="name-cell" title="${esc(p.productName)}">${esc((p.productName || '').slice(0, 60))}</span></td><td>${esc(p.pic || '')}</td><td>${esc(p.mainPL || '')}</td><td class="num">${f$(p.gmv)}</td><td class="num">${f$(p.mkt)}</td><td class="num pp-neg"><b>${fP(p.mktGmv)}</b></td><td class="num"><b style="color:${p.cm3Pct < 0 ? 'var(--red)' : 'var(--amber)'}">${fP(p.cm3Pct)}</b></td><td class="num">${f$(p.cm3)}</td></tr>`).join('')
      || '<tr><td colspan="9" class="v2-note" style="text-align:center;padding:16px">Không có SKU nào trong vùng này.</td></tr>') + '</tbody>';
  $$('#pvBurnTbl tr.clickable').forEach(tr => tr.onclick = () => openSkuDetail(tr.dataset.sku));
}

const PRESETS = [
  {id:'promoAds', l:'Promo vs Ads', x:'promo', y:'ads', s:'gmv', read:'Chấm cao (nhiều Ads) mà xanh = Ads hiệu quả; chấm lệch phải và đỏ = phụ thuộc Promo, margin âm.'},
  {id:'priceCm3', l:'Giá × chi phí MKT × CM3', x:'asp', y:'cm3Unit', s:'mktUnit', read:'Bong bóng to (MKT/unit cao) nằm dưới vạch 0 = marketing ăn hết margin. Giá cao không đồng nghĩa CM3 tốt.'},
  {id:'mktGrowth', l:'%MKT/GMV vs tăng trưởng', x:'mktGmv', y:'gmvYoy', s:'gmv', read:'Tương quan yếu = chi thêm MKT không kéo theo tăng trưởng. Tìm các chấm góc dưới-phải (chi nhiều, tăng ít).'},
  {id:'adsUnits', l:'Ads $ vs Ads units', x:'ads', y:'ads_units', s:'gmv', read:'Độ dốc = số unit mua được trên mỗi $ ads. Chấm dưới đường xu hướng = kém hiệu quả hơn mặt bằng chung.'},
  {id:'gvCr', l:'Glance view vs CR', x:'glance_views', y:'cr', s:'gmv', read:'Nhiều traffic mà CR thấp: xem lại giá, hình ảnh, review. Ít traffic mà CR cao: nên tăng ads.'},
  {id:'tacosCm3', l:'TACOS vs CM3 %', x:'tacos', y:'cm3Pct', s:'gmv', read:'Tương quan âm mạnh = CM3 nhạy với chi ads; nên đặt trần TACOS theo group.'},
  {id:'custom', l:'Tùy chọn…'},
];
function spRel(){
  chipRow($('#spPreset'), PRESETS, p => p.id === SP.preset, p => { SP.preset = p.id; if(p.id !== 'custom'){ SP.x = p.x; SP.y = p.y; SP.s = p.s; } spRel(); });
  $$('#spLevel .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.l === SP.relLevel));
  $('#spCustom').hidden = SP.preset !== 'custom'; $('#spCx').value = SP.x; $('#spCy').value = SP.y; $('#spCs').value = SP.s;
  const scope = spScope();
  const keyFn = SP.relLevel === 'spl' ? r => r.subPL : SP.relLevel === 'mpl' ? r => r.mainPL : r => r.sku;
  const cur = groupAgg(scope, keyFn, SP.cur), prev = groupAgg(scope, keyFn, SP.prev);
  let pts = [...cur].map(([k, e]) => { const a = e.a; const p = prev.get(k); a.gmvYoy = p && p.a.gmv ? a.gmv / p.a.gmv - 1 : NaN; a.key = k; a.pl = e.rows[0].mainPL; a.name = e.rows[0].productName; return a; })
    .filter(a => a.gmv > 0 && isNum(a[SP.x]) && isNum(a[SP.y]));
  if(SP.relLevel === 'sku') pts = pts.sort((a, b) => b.gmv - a.gmv).slice(0, 300);
  const xs = pts.map(a => a[SP.x]), ys = pts.map(a => a[SP.y]);
  const r = pearson(xs, ys), rho = pearson(ranks(xs), ranks(ys));
  const sz = pts.map(a => Math.max(0, a[SP.s]) || 0), smax = Math.max(1e-9, ...sz);
  const mx = M[SP.x], my = M[SP.y], ms = M[SP.s];
  const tf = m => m.rate ? '.1%' : ['asp','cm3Unit','mktUnit'].includes(Object.keys(M).find(k => M[k] === m)) ? '$,.2f' : ['units','ads_units','glance_views','clicks','impressions'].includes(Object.keys(M).find(k => M[k] === m)) ? ',.0f' : '$,.0f';
  const maxAbs = Math.max(.05, ...pts.map(a => Math.abs(a.cm3Pct)).filter(isNum));
  const topN = [...pts].sort((a, b) => b.gmv - a.gmv).slice(0, SP.relLevel === 'sku' ? 0 : 5).map(a => a.key);
  const data = [{type:'scatter', mode:'markers+text', x:xs, y:ys, text:pts.map(a => topN.includes(a.key) ? a.key : ''), textposition:'top center', textfont:{size:10, color:PAL.muted},
    marker:{size:sz.map(s => 8 + 32 * Math.sqrt(s / smax)), color:pts.map(a => isNum(a.cm3Pct) ? a.cm3Pct : 0), colorscale:divScale, cmin:-maxAbs, cmax:maxAbs, cmid:0, opacity:.85, line:{width:1.5, color:'#fff'},
      colorbar:{title:{text:'CM3 %', font:{size:10.5, color:PAL.muted}}, tickformat:'.0%', thickness:10, len:.7, outlinewidth:0, tickfont:{color:PAL.muted}}},
    customdata:pts.map(a => [a.key, a.pl, a.gmv, a.cm3Pct, a[SP.s], (a.name || '').slice(0, 60)]),
    hovertemplate:`<b>%{customdata[0]}</b>${SP.relLevel === 'sku' ? '<br>%{customdata[5]}<br>%{customdata[1]}' : ''}<br>${mx.l}: %{x:${tf(mx)}}<br>${my.l}: %{y:${tf(my)}}<br>${ms.l}: %{customdata[4]:${tf(ms)}}<br>GMV %{customdata[2]:$,.0f} · CM3 %{customdata[3]:.1%}<extra></extra>`, showlegend:false}];
  if(pts.length >= 3){ const {a, b} = ols(xs, ys); const lo = Math.min(...xs), hi = Math.max(...xs); data.push({type:'scatter', mode:'lines', x:[lo, hi], y:[a + b*lo, a + b*hi], line:{color:PAL.ink, width:1.4, dash:'dash'}, hoverinfo:'skip', showlegend:false}); }
  const med = arr => { const s = [...arr].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const shapes = pts.length ? [{type:'line', xref:'x', yref:'paper', x0:med(xs), x1:med(xs), y0:0, y1:1, line:{color:'#D5D9DF', width:1.3}}, {type:'line', xref:'paper', yref:'y', x0:0, x1:1, y0:med(ys), y1:med(ys), line:{color:'#D5D9DF', width:1.3}}] : [];
  if(['cm3','cm3Unit','cm3Pct','gmvYoy'].includes(SP.y)) shapes.push({type:'line', xref:'paper', yref:'y', x0:0, x1:1, y0:0, y1:0, line:{color:PAL.crit, width:1.4, dash:'dot'}});
  const tick = m => m.rate ? {tickformat:'.0%'} : ['units','ads_units','glance_views'].includes(Object.keys(M).find(k => M[k] === m)) ? {tickformat:'~s'} : {tickprefix:'$', tickformat:'~s'};
  draw('spRel', data, lay({xaxis:ax({title:{text:mx.l, font:{color:PAL.muted, size:11}}, ...tick(mx)}), yaxis:ax({title:{text:my.l, font:{color:PAL.muted, size:11}}, ...tick(my)}), shapes, margin:{l:62, r:8, t:8, b:46}, hovermode:'closest'}));
  $('#spCorr').innerHTML = `<div class="box"><div class="t">Pearson r</div><div class="v">${isNum(r) ? r.toFixed(2) : '—'}</div><span class="badge ${Math.abs(r) >= .5 ? 'green' : Math.abs(r) >= .3 ? 'amber' : 'gray'}">${strength(r)}</span></div><div class="box"><div class="t">Spearman ρ</div><div class="v">${isNum(rho) ? rho.toFixed(2) : '—'}</div><div class="t">theo thứ hạng, ít bị outlier kéo</div></div><div class="box"><div class="t">R²</div><div class="v">${isNum(r) ? (r*r).toFixed(2) : '—'}</div><div class="t">n = ${pts.length}</div></div>`;
  const pr = PRESETS.find(p => p.id === SP.preset);
  $('#spRead').innerHTML = `<b>Đọc nhanh:</b>${isNum(r) ? ` ${mx.l} càng cao thì ${my.l} càng ${r > 0 ? 'cao' : 'thấp'}.` : ''}${pr && pr.read ? ' ' + tipI(esc(pr.read)) : ''}<br><span class="v2-note">Size = ${esc(ms.l)} · màu = CM3 %</span>`;
}

// ---- Tồn kho vs nhu cầu (same simulation as before; the cover chart became an inline bar in the table) ----
function weeklyDemand(k, weeks){
  const dem = V2.state.demand.get(k.sku);
  const vel = k.sig && isNum(k.sig.vel) ? k.sig.vel * 7 : (k.docVelocity || 0) * 7;
  return weeks.map(ws => {
    if(dem && dem.length){ const mid = addDaysIso(ws, 3); const m = dem.find(d => d.month.slice(0, 7) === mid.slice(0, 7)); if(m) return m.units * 7 / daysIn(mid); }
    return vel;
  });
}
// =====================================================================
// Tồn kho vs nhu cầu: the block of Inventory Tracking (was also a Product Performance section).
// Tồn = salable Y4A + AMZ, incoming = incoming file by arrival week, nhu cầu = 6-month demand of the target
// file (else 5-week sales velocity). Rows are Main PLs with their SKUs listed right under them (open by default,
// the chevron folds one Main PL; a Main PL row is its name only); a click on any row charts that line. When the page scope is already one
// Main PL / Old PL / SKU, rows are the SKUs alone.
// =====================================================================
function invCalc(scope, h, keyFn){
  const asOf = V2.state.maxDate || todayISO();
  const start = addDaysIso(sundayOf(asOf), 7);
  const weeks = Array.from({length: h}, (_, i) => addDaysIso(start, 7 * i));
  const byKey = new Map();
  scope.forEach(k => { const key = keyFn(k) || 'Unclassified'; if(!byKey.has(key)) byKey.set(key, []); byKey.get(key).push(k); });
  return {weeks, rows: [...byKey].map(([key, ks]) => {
    let onhand = 0, onAmz = 0; const inc = new Array(h).fill(0), incA = new Array(h).fill(0), dem = new Array(h).fill(0); let fromForecast = 0;
    ks.forEach(k => { onhand += stockOf(k); onAmz += k.salableAMZ || 0;
      (V2.state.incoming.get(k.sku) || []).forEach(x => { const i = weeks.indexOf(sundayOf(x.week)); if(i >= 0){ inc[i] += x.qty; incA[i] += x.amz || 0; } });
      weeklyDemand(k, weeks).forEach((v, i) => dem[i] += v); if(V2.state.demand.has(k.sku)) fromForecast++; });
    let bal = onhand, balA = onAmz, stockout = null, lost = 0; const end = [], endAmz = [];
    for(let i = 0; i < h; i++){ bal += inc[i]; const sold = Math.min(bal, dem[i]); lost += dem[i] - sold; bal -= sold; end.push(bal); if(stockout === null && dem[i] > .5 && bal <= .5) stockout = i + 1;
      balA += incA[i]; balA -= Math.min(balA, dem[i]); endAmz.push(balA); }   // Tồn AMZ: the same demand served from the Amazon warehouse only
    const avg = dem.reduce((x, y) => x + y, 0) / h, noDem = avg < .05;   // no demand: cover has no meaning (was ∞)
    const coverNow = noDem ? null : onhand / avg, coverEnd = noDem ? null : bal / avg;
    const status = noDem ? 'idle' : stockout !== null ? 'short' : coverEnd > 16 ? 'over' : coverEnd < 4 ? 'watch' : 'ok';
    return {key, n: ks.length, skus: ks.map(k => k.sku), onhand, onAmz, inc, incA, dem, end, endAmz, totalInc: inc.reduce((x, y) => x + y, 0), avg, coverNow, coverEnd, stockout, lost, status, fromForecast,
      name: ks.length === 1 ? ks[0].productName || '' : '', pic: ks.length === 1 ? ks[0].pic || '' : '', pl: ks[0].mainPL || ''};
  }).filter(r => r.onhand > 0 || r.avg > 0.1 || r.totalInc > 0).sort((x, y) => (isNum(x.coverNow) ? x.coverNow : 1e9) - (isNum(y.coverNow) ? y.coverNow : 1e9) || y.onhand - x.onhand)};
}
const INVST = {short:['red','Thiếu hàng'], watch:['amber','Sát ngưỡng'], ok:['green','Khỏe'], over:['gray','Dư hàng'], idle:['gray','Không có nhu cầu']};
// o: {el:{sum, hTog, hint, title, info?, proj, table} (elements), scope:() => ROWS rows, flat:() => bool,
//     st:{h, sel ('pl:<Main PL>' or a SKU), closed (Set of folded Main PLs)}, fit?(table) (sizes the table's scroll box),
//     picker? (SKU select next to the chart title), history?(skus) => {weeks, y} (weekly units sold before the projection),
//     info?(el, {sku, skus}) (fills el under the chart title)}
function invBlock(o){
  const st = o.st, flat = o.flat(), all = o.scope(), h = st.h, E = o.el;
  if(!st.closed) st.closed = new Set();
  const {weeks, rows: skus} = invCalc(all, h, k => k.sku), pls = flat ? [] : invCalc(all, h, k => k.mainPL).rows;
  const plOf = r => r.pl || 'Unclassified', bySel = k => !k ? null : k.startsWith('pl:') ? pls.find(r => 'pl:' + r.key === k) : skus.find(r => r.key === k);
  if(E.hTog) E.hTog.querySelectorAll('.cv-btn').forEach(b => b.classList.toggle('active', +b.dataset.h === h));
  const n = s => skus.filter(r => r.status === s).length;
  if(E.sum) E.sum.innerHTML = skus.length ? `<span class="badge red">${n('short')} SKU thiếu hàng</span><span class="badge amber">${n('watch')} sát ngưỡng</span><span class="badge green">${n('ok')} khỏe</span><span class="badge gray">${n('over')} dư hàng</span>${n('idle') ? `<span class="badge gray">${n('idle')} không có nhu cầu</span>` : ''}` : '';
  const S = V2.state, asOf = `${S.incomingAsOf ? ` · tồn kho tới ${dm(S.incomingAsOf)}` : ''} · dự phóng ${h} tuần`;
  const allOpen = pls.every(p => !st.closed.has(p.key));
  E.hint.innerHTML = flat ? `Mỗi dòng là một SKU${asOf} · bấm một dòng để xem dự phóng của nó`
    : `Mỗi Main PL kèm các SKU bên trong${asOf} · bấm một dòng để xem dự phóng · <button type="button" class="pp-linkbtn" data-all="1">${allOpen ? 'Gập hết SKU' : 'Mở hết SKU'}</button>`;
  const ab = E.hint.querySelector('[data-all]'); if(ab) ab.onclick = () => { if(allOpen) pls.forEach(p => st.closed.add(p.key)); else st.closed.clear(); invBlock(o); };
  if(!bySel(st.sel)) st.sel = flat ? (skus[0] ? skus[0].key : null) : (pls[0] ? 'pl:' + pls[0].key : null);
  const cap = 40, w = v => (Math.min(cap, isNum(v) ? v : cap) / cap * 100).toFixed(1), wk = v => isNum(v) ? v.toFixed(1) + ' w' : '<span class="v2-note" title="Không có nhu cầu dự báo: không tính được số tuần cover">—</span>';
  const row = (r, key, cls, label, attr) => `<tr class="clickable${cls}${key === st.sel ? ' sel' : ''}" tabindex="0" data-k="${esc(key)}"${attr || ''}><td class="pp-inv-nm">${label}</td>
      <td><span class="badge ${INVST[r.status][0]}">${INVST[r.status][1]}</span></td><td class="num">${fmtInt(r.onhand)}</td><td class="num">${fmtInt(r.totalInc)}</td><td class="num">${fN(r.avg)}</td>
      <td><div class="pp-cov"><div class="pp-cov-bar"><span class="st-${r.status}" style="width:${r.coverNow == null ? 0 : w(r.coverNow)}%"></span><i style="left:10%"></i><i style="left:40%"></i></div><b>${wk(r.coverNow)}</b></div></td>
      <td class="num">${wk(r.coverEnd)}</td><td class="num"${r.stockout ? ` title="Tuần thứ ${r.stockout} của dự phóng (tuần bắt đầu Chủ nhật)"` : ''}>${r.stockout ? 'W ' + dm(weeks[r.stockout - 1]) : '—'}</td><td class="num">${r.lost > .5 ? fmtInt(r.lost) : '—'}</td><td class="v2-note">${r.fromForecast ? r.fromForecast + '/' + r.n + ' SKU forecast' : 'tốc độ bán'}</td></tr>`;
  const nm = r => `<b>${o.skuLink ? o.skuLink(r.key) : esc(r.key)}</b><span class="v2-note">${esc((r.name || '').slice(0, 38))}${r.pic ? ' · ' + esc(r.pic) : ''}</span>`;
  const CHEV = '<svg class="pp-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const grp = (p, open, subs) => `<button type="button" class="pp-inv-tg" data-tg="${esc(p.key)}" aria-expanded="${open}" aria-label="${open ? 'Gập' : 'Mở'} các SKU của ${esc(p.key)}" title="${open ? 'Gập' : 'Mở'} các SKU">${CHEV}</button><b>${esc(p.key)}</b><span class="v2-note">${subs} SKU</span>`;
  const body = flat ? skus.map(r => row(r, r.key, '', nm(r))).join('')
    : pls.map(p => { const open = !st.closed.has(p.key), subs = skus.filter(r => plOf(r) === p.key);
        return `<tr class="clickable pp-grp${open ? ' open' : ''}${'pl:' + p.key === st.sel ? ' sel' : ''}" tabindex="0" data-k="${esc('pl:' + p.key)}"><td class="pp-inv-nm" colspan="10">${grp(p, open, subs.length)}</td></tr>` + (open ? subs.map(r => row(r, r.key, ' pp-sub', nm(r))).join('') : ''); }).join('');
  E.table.innerHTML = `<thead><tr><th>${flat ? 'SKU' : 'Main PL / SKU'}</th><th>Trạng thái</th><th class="num">Tồn</th><th class="num">Incoming</th><th class="num">Nhu cầu/tuần</th><th>Cover hiện tại</th><th class="num">Cover cuối kỳ</th><th class="num" title="Tuần đầu tiên tồn chạm 0 trong dự phóng (ngày bắt đầu tuần, Chủ nhật)">Hết hàng</th><th class="num">Units có thể mất</th><th title="Số SKU có nhu cầu từ forecast trong file target; còn lại dùng tốc độ bán">Nguồn nhu cầu</th></tr></thead><tbody>` +
    (body || '<tr><td colspan="10" class="v2-note" style="text-align:center;padding:16px">Không có tồn kho hoặc nhu cầu trong phạm vi này.</td></tr>') + '</tbody>';
  E.table.querySelectorAll('tr.clickable').forEach(tr => tr.onclick = e => { if(e.target.closest('a,button')) return; st.sel = tr.dataset.k; invBlock(o); });
  E.table.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => { const k = b.dataset.tg; if(st.closed.has(k)) st.closed.delete(k); else st.closed.add(k);
    invBlock(o); const nb = [...E.table.querySelectorAll('[data-tg]')].find(x => x.dataset.tg === k); if(nb) nb.focus({preventScroll: true}); });
  if(o.fit) o.fit(E.table);
  const r = bySel(st.sel), el = E.proj;
  if(!r){ E.title.innerHTML = ''; if(E.info) E.info.innerHTML = ''; if(window.Plotly && el.data) Plotly.purge(el); el.innerHTML = ''; return; }
  const one = st.sel.startsWith('pl:') ? null : r.key, label = r.key;
  const pick = o.picker ? `<label class="ivb-pick"><span>Chọn SKU</span><select${one ? '' : ' class="ph"'}>${'<option value="" disabled hidden' + (one ? '' : ' selected') + '>Chọn một SKU…</option>' + all.slice().sort((x, y) => x.sku.localeCompare(y.sku))
    .map(k => `<option value="${esc(k.sku)}"${k.sku === one ? ' selected' : ''}>${esc(k.sku)} · ${esc((k.productName || '').slice(0, 40))}</option>`).join('')}</select></label>` : '';
  E.title.innerHTML = `<span class="ivb-tt">Dự phóng tồn kho · ${esc(label)} <span class="badge ${INVST[r.status][0]}">${INVST[r.status][1]}</span><span class="v2-note">${r.n === 1 && r.name ? esc(r.name.slice(0, 50)) : r.n + ' SKU'}</span></span>${pick}`;
  const sel = E.title.querySelector('.ivb-pick select'); if(sel) sel.onchange = () => { if(sel.value) invFocus(o, sel.value); };   // one SKU at a time
  if(E.info) o.info ? o.info(E.info, {sku: one, skus: r.skus}) : E.info.innerHTML = '';
  const wl = weeks.map(x => 'W ' + dm(x)), H0 = o.history ? o.history(r.skus) : null, hl = H0 ? H0.weeks.map(x => 'W ' + dm(x)) : [];
  const incY = r.inc.map((v, i) => Math.max(0, v - r.incA[i]));
  const tr = [];
  if(hl.length) tr.push({type:'scatter', mode:'lines', x:hl, y:H0.y, name:'Bán thực tế / tuần', line:{color:'#8A94A6', width:2}, hovertemplate:'Đã bán: %{y:,.0f}<extra></extra>'});
  tr.push({type:'bar', x:wl, y:r.incA, name:'Hàng về Amazon', marker:{color:'#F2A766'}, hovertemplate:'Về Amazon: %{y:,.0f}<extra></extra>'},
    {type:'bar', x:wl, y:incY, name:'Hàng về Y4A', marker:{color:'#F8D3AE'}, hovertemplate:'Về Y4A: %{y:,.0f}<extra></extra>'},
    {type:'scatter', mode:'lines+markers', x:wl, y:r.end, name:'Tồn AMZ + Y4A cuối tuần', fill:'tozeroy', fillcolor:'rgba(0,40,89,.08)', line:{color:PAL.navy, width:2.2},
      marker:{size:r.end.map(v => v <= .5 ? 9 : 5), color:r.end.map(v => v <= .5 ? PAL.crit : PAL.navy), line:{width:1.5, color:'#fff'}}, hovertemplate:'Tồn AMZ + Y4A: %{y:,.0f}<extra></extra>'},
    {type:'scatter', mode:'lines', x:wl, y:r.endAmz, name:'Tồn AMZ cuối tuần', texttemplate:'', line:{color:PAL.navy, width:1.6, dash:'dash'}, hovertemplate:'Tồn AMZ: %{y:,.0f}<extra></extra>'},
    {type:'scatter', mode:'lines', x:wl, y:r.dem, name:'Nhu cầu dự báo / tuần', texttemplate:'', line:{color:'#2a78d6', width:1.8, dash:'dot'}, hovertemplate:'Nhu cầu: %{y:,.0f}<extra></extra>'});
  const cats = [...hl, ...wl.filter(x => !hl.includes(x))];
  // a little room under 0, so the red stock-out points at 0 sit inside the plot, not on the week labels
  const top = Math.max(1, ...r.inc, ...r.end, ...r.dem, ...(H0 ? H0.y : [])) * 1.1;
  // history in a light band, so past and projection read apart
  const shapes = hl.length ? [{type:'rect', xref:'x', yref:'paper', x0:-.5, x1:hl.length - .5, y0:0, y1:1, fillcolor:'rgba(138,148,166,.07)', line:{width:0}, layer:'below'}] : [];
  const notes = hl.length ? [{xref:'x', yref:'paper', x:(hl.length - 1) / 2, y:1, yanchor:'bottom', text:'Đã bán', showarrow:false, font:{size:10, color:PAL.muted}},
    {xref:'x', yref:'paper', x:hl.length + (wl.length - 1) / 2, y:1, yanchor:'bottom', text:'Dự phóng', showarrow:false, font:{size:10, color:PAL.muted}}] : [];
  draw(el, tr, lay({barmode:'stack', bargap:.45, height:320, xaxis:ax({type:'category', categoryorder:'array', categoryarray:cats, tickfont:{size:10, color:PAL.muted}}),
    yaxis:ax({title:{text:'Units', font:{color:PAL.muted, size:11}}, range:[-top * .06, top], tickformat:'~s', zeroline:true, zerolinecolor:'#D5DBE5'}), shapes, annotations:notes,
    margin:{l:52, r:8, t:18, b:40}, legend:{orientation:'h', y:-.16, x:0, traceorder:'normal', font:{color:PAL.muted, size:11}}, hovermode:'x unified'}));
}
// open the block on one SKU (its Main PL unfolded, the SKU charted and scrolled into the table's view)
function invFocus(o, skuCode){
  const k = o.scope().find(x => x.sku === skuCode); if(!k) return false;
  if(o.st.closed) o.st.closed.delete(k.mainPL || 'Unclassified');
  o.st.sel = skuCode; invBlock(o);
  const t = o.el.table, tr = t && [...t.querySelectorAll('tr.clickable')].find(x => x.dataset.k === skuCode), w = tr && tr.closest('.tablewrap');
  if(w) w.scrollTop = Math.max(0, tr.offsetTop - (t.tHead ? t.tHead.offsetHeight : 0));
  return true;
}
V2.invBlock = invBlock; V2.invFocus = invFocus;
// ---- Bảng SKU: the old Sales Performance "SKU breakdown" plus the old Product Performance Detail columns, chips and export ----
// Gọn: what to act on; Đầy đủ adds the marketing / traffic detail. DOC, Tồn and Cover are one "Tồn kho" column,
// RRP sits under ASP when it differs, TACOS is in the %MKT/GMV tooltip, PIC hides when one PIC is filtered.
// The two Excel exports keep every old column.
const SP_COL_L = {sku:'SKU · Product name', pic:'PIC', mainPL:'Main PL / Old PL', action:'Suggested Action', trendPct:'Trend 7 ngày', inv:'Tồn kho', gmv:'GMV', gmvD:'So sánh',
  units:'Units', asp:'ASP', ads:'Ads', acos:'ACOS', promo:'Promo', mktGmv:'%MKT/GMV', glance_views:'GV', cr:'CR', cm3Pct:'CM3 %'};
const SP_VIEW = {compact:['sku','action','trendPct','inv','gmv','gmvD','units','mktGmv','cm3Pct'],
  full:['sku','pic','mainPL','action','trendPct','inv','gmv','gmvD','units','asp','ads','acos','promo','mktGmv','glance_views','cr','cm3Pct']};
const spCols = () => SP_VIEW[SP.skuView].filter(k => !(k === 'pic' && SP.pic)).map(k => [k, SP_COL_L[k]]);
const TXT_COLS = ['sku','productName','pic','mainPL','subPL','action'];
const LEFT_COLS = [...TXT_COLS, 'trendPct'];
const skuLinkCell = r => r.asin ? `<a href="https://www.amazon.com/dp/${encodeURIComponent(r.asin)}" target="_blank" rel="noopener noreferrer" class="pp-sku" title="Mở listing ${esc(r.asin)} trên Amazon" onclick="event.stopPropagation()">${esc(r.sku)}</a>` : `<b>${esc(r.sku)}</b>`;
let spSkuRows = [];
function spSkuTable(){
  // rows: what either old table showed (Sales Performance: GMV now / before or stock; Product Performance: GMV, ads or a 7-day trend);
  // "Hiện cả SKU không có dữ liệu" shows every SKU in scope, like unticking the old "Ẩn SKU không có data"
  const base = SP.rows.filter(r => SP.showAll || r.gmv > 0 || r.prevGmv > 0 || r.stock > 0 || r.ads > 0 || r.trendLabel !== 'N/A');
  let rows = base;
  if(SP.health) rows = rows.filter(HEALTH_BY[SP.health].t);
  if(SP.act) rows = rows.filter(r => r.action.label === SP.act);
  const k = SP.sortKey, num = v => isNum(v) ? v : (v === Infinity ? 1e12 : -1e12), val = (r, c) => c === 'action' ? r.action.label : c === 'inv' ? (r.docDays == null ? 1e11 : r.docDays) : r[c];
  spSkuRows = [...rows].sort((a, b) => { const va = val(a, k), vb = val(b, k); if(typeof va === 'string' || typeof vb === 'string') return SP.sortDir * String(va || '').localeCompare(String(vb || '')); return SP.sortDir * (num(va) - num(vb)); });
  const hiddenN = SP.rows.length - base.length, w = spWin();
  $('#spSkuN').textContent = spSkuRows.length + ' SKU';
  $('#spBHint').innerHTML = `<b>${spSkuRows.length}/${SP.rows.length} SKU</b>${hiddenN && !SP.showAll ? ` · ${hiddenN} SKU không có GMV, tồn, ads hay trend đang ẩn` : ''}${SP.health || SP.act ? ' · <b>đang lọc theo chip</b>' : ''} · số liệu ${dm(SP.from)}→${dm(SP.to)} · Trend ${dm(w.f1)}→${dm(w.t1)} so với ${dm(w.f2)}→${dm(w.t2)}`;
  const cell = (r, c) => {
    switch(c){
      case 'sku': return `<div class="pp-two">${skuLinkCell(r)}<span class="name-cell" title="${esc(r.productName)}">${esc(r.productName || '')}</span></div>`;
      case 'pic': return esc(r.pic || '');
      case 'mainPL': return `<div class="pp-two"><span class="name-cell" title="${esc(r.mainPL)}">${esc(r.mainPL || '')}</span><span class="name-cell" title="${esc(r.subPL)}">${esc(r.subPL || '')}</span></div>`;
      case 'action': return `<span class="pp-st pp-st-act ${r.action.cls}">${esc(r.action.label)}</span>`;
      case 'trendPct': { const cls = r.trendLabel === 'Declining' ? 'neg' : r.trendLabel === 'Growing' ? 'pos' : 'mut';
        if(r.trendLabel === 'N/A') return '<span class="pp-tx mut">N/A</span>';
        const v = isNum(r.trendPct) ? (r.trendPct > 0 ? '+' : r.trendPct < 0 ? '−' : '') + Math.abs(r.trendPct).toFixed(1) + '%' : 'new';
        return `<span class="pp-tx ${cls}" title="${esc(`${fmtMoney(r.p7)} → ${fmtMoney(r.t7)}`)}">${v}</span> <small class="pp-tx-l">${esc(r.trendLabel)}</small>`; }
      case 'inv': { // stock, with DOC under it; OOS replaces both
        const cls = r.docBand === 'OOS' || r.docBand === 'DOC <14d' ? 'neg' : r.docBand === 'DOC 14–30d' ? 'warn' : '';
        const doc = r.docDays === null || r.docDays === undefined ? '' : r.docDays === 0 ? 'OOS' : !isNum(r.docDays) ? '∞' : Math.round(r.docDays) + ' ngày';
        const tipT = `Tồn ${fN(r.stock)} · DOC ${doc || 'N/A'} (tháng đang chọn ở Tracking Target) · cover ${isNum(r.cover) ? r.cover.toFixed(1) + ' tuần' : '—'} theo tốc độ bán 5 tuần`;
        if(doc === 'OOS') return `<div class="pp-two r" title="${esc(tipT)}"><span class="pp-tx neg">OOS</span>${r.stock > 0 ? `<small class="pp-tx-l">${fN(r.stock)} tồn</small>` : ''}</div>`;
        return `<div class="pp-two r" title="${esc(tipT)}"><span class="pp-tx">${fN(r.stock)}</span>${doc ? `<small class="pp-tx ${cls || 'mut'} pp-sm">DOC ${doc}</small>` : ''}</div>`; }
      case 'asp': { if(!(r.asp > 0)) return r.rrp > 0 ? `<div class="pp-two r">—<small class="pp-tx-l">RRP ${f$2(r.rrp)}</small></div>` : '—';
        const off = r.rrp > 0 && Math.abs(r.asp - r.rrp) / r.rrp > .02;
        return off ? `<div class="pp-two r" title="Giá bán trung bình so với giá niêm yết"><span>${f$2(r.asp)}</span><small class="pp-tx-l">RRP ${f$2(r.rrp)}</small></div>` : f$2(r.asp); }
      case 'mktGmv': return `<span title="${esc(`Ads ÷ GMV (TACOS) ${fP(r.tacos)} · Promo ÷ GMV ${r.gmv > 0 ? fP((r.promo || 0) / r.gmv) : '—'}`)}">${fP(r.mktGmv)}</span>`;
      case 'gmvD': return deltaHtml(r.gmv, r.prevGmv);
      case 'gmv': case 'ads': case 'promo': return f$(r[c]);
      case 'units': case 'glance_views': return fN(r[c]);
      case 'cr': return fP(r.cr, 2);
      default: return fP(r[c]);
    }
  };
  const tip = {sku:'Sắp xếp theo mã SKU', mainPL:'Sắp xếp theo Main PL', gmvD:`GMV kỳ đang xem ${cmpLabel()}`, inv:'Tồn sellable, dòng dưới là DOC (days of cover) theo tháng đang chọn ở Tracking Target; rê chuột để xem cover theo tốc độ bán 5 tuần', mktGmv:'(Ads + Promo) ÷ GMV; rê chuột vào ô để xem TACOS', cr:'Units / glance views, chỉ trên ngày có glance view',
    trendPct:`GMV ${dm(w.f1)}→${dm(w.t1)} so với ${dm(w.f2)}→${dm(w.t2)}; ±15% = Growing / Declining`, action:'Gợi ý theo rule của tab Product Performance cũ'};
  const COLS = spCols();
  $$('#spView .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.v === SP.skuView));
  $('#spSkuTable').classList.toggle('pp-compact', SP.skuView === 'compact');
  $('#spSkuTable').innerHTML = `<thead><tr>${COLS.map(([k2, l]) => `<th data-k="${k2}" class="c-${k2}${LEFT_COLS.includes(k2) ? '' : ' num'}"${tip[k2] ? ` title="${esc(tip[k2])}"` : ''}${SP.sortKey === k2 ? ` aria-sort="${SP.sortDir < 0 ? 'descending' : 'ascending'}"` : ''}>${k2 === 'gmvD' ? 'Δ GMV ' + cmpLabel() : l}${SP.sortKey === k2 ? (SP.sortDir < 0 ? ' ▾' : ' ▴') : ''}</th>`).join('')}</tr></thead><tbody>` +
    (spSkuRows.map(r => `<tr class="clickable" tabindex="0" data-sku="${esc(r.sku)}">${COLS.map(([c]) => `<td class="c-${c}${LEFT_COLS.includes(c) ? '' : ' num'}">${cell(r, c)}</td>`).join('')}</tr>`).join('')
      || `<tr><td colspan="${COLS.length}" class="v2-note" style="text-align:center;padding:24px">Không có SKU nào khớp bộ lọc hiện tại.</td></tr>`) + '</tbody>';
  $$('#spSkuTable th').forEach(th => th.onclick = () => { const k2 = th.dataset.k; if(SP.sortKey === k2) SP.sortDir *= -1; else { SP.sortKey = k2; SP.sortDir = TXT_COLS.includes(k2) || k2 === 'trendPct' || k2 === 'inv' ? 1 : -1; } spSkuTable(); });
  $$('#spSkuTable tr.clickable').forEach(tr => tr.onclick = () => openSkuDetail(tr.dataset.sku));
  spSkuFit();
}
// at most 6 rows on screen, the rest scrolls under the sticky header (290px fallback while the table is hidden);
// row heights change with the window width, so it is measured again after a resize
let spFitT = 0;
if(typeof window !== 'undefined') window.addEventListener('resize', () => { clearTimeout(spFitT); spFitT = setTimeout(spSkuFit, 150); });
function spSkuFit(){
  const wrap = $('#spSkuTable') && $('#spSkuTable').parentElement, rs = $$('#spSkuTable tbody tr'), hd = $('#spSkuTable thead');
  if(!wrap || !hd || !hd.offsetHeight) return;
  wrap.style.maxHeight = rs.length > 6 ? (hd.offsetHeight + rs.slice(0, 6).reduce((t, r) => t + r.offsetHeight, 0) + 2) + 'px' : '';
}
function spExport(){
  if(!window.XLSX) return ttWithXLSX(spExport);   // SheetJS loads on first use (dash-shell.js)
  if(!spSkuRows.length){ toast('Không có dòng nào để export'); return; }
  const data = spSkuRows.map(r => ({SKU:r.sku, ASIN:r.asin, 'Product name':r.productName, PIC:r.pic, 'Main PL':r.mainPL, 'Old PL':r.subPL, GMV:+r.gmv.toFixed(2), 'GMV so sánh':+(r.prevGmv || 0).toFixed(2), Units:r.units, ASP:isNum(r.asp) ? +r.asp.toFixed(2) : '', RRP:r.rrp || '', Ads:+r.ads.toFixed(2), ACOS:isNum(r.acos) ? +r.acos.toFixed(4) : '', TACOS:isNum(r.tacos) ? +r.tacos.toFixed(4) : '', Promo:+r.promo.toFixed(2), '%MKT/GMV':isNum(r.mktGmv) ? +r.mktGmv.toFixed(4) : '', 'Glance views':r.glance_views, CR:isNum(r.cr) ? +r.cr.toFixed(4) : '', 'CM3 %':isNum(r.cm3Pct) ? +r.cm3Pct.toFixed(4) : '', 'Tồn':r.stock, 'Cover (tuần)':isNum(r.cover) ? +r.cover.toFixed(1) : '', 'Trend 7 ngày %':isNum(r.trendPct) ? r.trendPct : '', 'Trend':r.trendLabel, 'DOC (days)':r.docDays === null || r.docDays === undefined ? 'N/A' : r.docDays === 0 ? 'OOS' : !isNum(r.docDays) ? '999+' : Math.round(r.docDays), 'Suggested Action':r.action.label}));
  const ws = XLSX.utils.json_to_sheet(data); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'SKU breakdown');
  XLSX.writeFile(wb, `Yes4All_Sales_${SP.from}_${SP.to}.xlsx`);
}

// Product health buckets of the old tab (+ the old Trend filter's "Not enough data yet"); counts cover every SKU in scope, as before.
const HEALTH = [
  {k:'Declining', l:'Declining', c:'red', tip:'Giảm ≥ 15% so với 7 ngày trước', t:r => r.trendLabel === 'Declining'},
  {k:'Stable', l:'Stable', c:'gray', tip:'Trong khoảng ±15%', t:r => r.trendLabel === 'Stable', hide:true},
  {k:'Growing', l:'Growing', c:'green', tip:'Tăng ≥ 15% so với 7 ngày trước', t:r => r.trendLabel === 'Growing'},
  {k:'atRisk', l:'Stock risk (OOS/<14d)', c:'red', tip:'DOC = OOS hoặc dưới 14 ngày', t:r => r.docBand === 'OOS' || r.docBand === 'DOC <14d', hide:true},
  {k:'overstock', l:'Overstock (>90d)', c:'navy', tip:'DOC trên 90 ngày', t:r => r.docBand === 'DOC >90d', hide:true},
  {k:'na', l:'Chưa đủ data', c:'gray', tip:'Chưa có lịch sử bán trong 14 ngày gần nhất', t:r => r.trendLabel === 'N/A'},
];
const HEALTH_BY = Object.fromEntries(HEALTH.map(h => [h.k, h]));
function spHealth(){
  const base = SP.rows, actCls = Object.fromEntries(base.map(r => [r.action.label, r.action.cls]));
  if(SP.health && HEALTH_BY[SP.health] && HEALTH_BY[SP.health].hide) SP.health = null;
  const acts = ACTIONS.map(a => { const n = base.filter(r => r.action.label === a).length; return n ? `<button type="button" class="pp-tchip ${actCls[a] || 'gray'}${SP.act === a ? ' on' : ''}" data-a="${esc(a)}" aria-pressed="${SP.act === a}"><b>${n}</b> ${esc(a)}</button>` : ''; }).join('');
  const trend = HEALTH.filter(h => !h.hide).map(h => { const n = base.filter(h.t).length; return n ? `<button type="button" class="pp-tchip ${h.c}${SP.health === h.k ? ' on' : ''}" data-t="${h.k}" aria-pressed="${SP.health === h.k}" title="${esc(h.tip)}"><b>${n}</b> ${h.l}</button>` : ''; }).join('');
  $('#spActs').innerHTML = '<span class="lbl2">Lọc nhanh</span><div class="pp-tri-c">' + acts + (trend ? '<span class="pp-tsep" aria-hidden="true"></span><span class="pp-tlbl">Trend 7 ngày</span>' + trend : '') +
    (SP.act || SP.health ? '<button type="button" class="pp-tchip clear" data-a="clear">× Bỏ lọc</button>' : '') + '</div>';
}
// the old Product Performance Detail export, on the rows the table shows; GMV / Ads / TACOS are the selected period
function spBExport(){
  if(!window.XLSX) return ttWithXLSX(spBExport);
  if(!spSkuRows.length){ toast('Không có dòng nào để export'); return; }
  const data = spSkuRows.map(r => ({
    'PIC': r.pic, 'Main PL': r.mainPL, 'SKU': r.sku, 'Product Name': r.productName || '',
    'Trend %': isNum(r.trendPct) ? r.trendPct : '', 'Trend': r.trendLabel,
    'DOC (days)': r.docDays === null || r.docDays === undefined ? 'N/A' : r.docDays === 0 ? 'OOS' : !isNum(r.docDays) ? '999+' : Math.round(r.docDays),
    'TACOS %': r.gmv ? +(r.ads / r.gmv * 100).toFixed(1) : '',
    'Ads Spend (kỳ)': r.ads, 'GMV (kỳ)': r.gmv, 'Kỳ': `${dm(SP.from)} → ${dm(SP.to)}`,
    'Suggested Action': r.action.label,
  }));
  const ws = XLSX.utils.json_to_sheet(data); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Product Performance');
  XLSX.writeFile(wb, `Yes4All_Product_Performance_${($('#fMonth') || {}).value || ''}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// SKU detail modal --------------------------------------------------------
async function openSkuDetail(sku){
  const k = skuInfo(sku); if(!k) return;
  const from = SP.from || addDaysIso(V2.state.maxDate || todayISO(), -29), to = SP.to || V2.state.maxDate || todayISO();
  const wrap = document.createElement('div'); wrap.className = 'v2-modal';
  wrap.innerHTML = `<div class="panel" role="dialog" aria-label="Chi tiết SKU ${esc(sku)}"><button class="x" type="button" aria-label="Đóng">×</button>
    <h3 style="margin:0;color:var(--navy)">${esc(sku)} · ${esc(k.productName || '')}</h3>
    <div class="v2-note" style="margin:3px 0 10px">${esc(k.pic || '')} · ${esc(k.mainPL || '')} / ${esc(k.subPL || '')} · ${esc(k.channel || '')} · ${k.asin ? `<a href="https://www.amazon.com/dp/${encodeURIComponent(k.asin)}" target="_blank" rel="noopener noreferrer">Mở listing ${esc(k.asin)} ↗</a>` : ''} · ${dm(from)} → ${dm(to)}</div>
    <div class="sd-ctx" id="sdCtx" hidden></div><div class="tiles" id="sdTiles"></div><div id="sdTrend" class="plot tall"></div>
    <div class="grid-7-5" style="margin-top:10px"><div><h4 style="margin:0 0 6px;color:var(--navy)">Tín hiệu khác${tipI('So 7 ngày gần nhất với 7 ngày liền trước, theo quy tắc cố định. Tự cập nhật khi có số mới.')}</h4><div id="sdRecs"></div>
      <button class="btn primary small" type="button" id="sdAsk" style="margin-top:8px">Hỏi AI cho SKU này</button><div class="ai-box" id="sdAI" hidden></div></div>
      <div><h4 style="margin:0 0 6px;color:var(--navy)">Tồn kho & incoming</h4><div id="sdInv" class="v2-note"></div></div></div></div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onk); };
  wrap.querySelector('.x').onclick = close; wrap.addEventListener('click', e => { if(e.target === wrap) close(); });
  function onk(e){ if(e.key === 'Escape') close(); }
  document.addEventListener('keydown', onk);
  { // same verdict as the SKU table, so the modal never contradicts the row the user clicked
    const r = SP.rows.find(x => x.sku === sku), host = wrap.querySelector('#sdCtx');
    if(r && host){ const doc = r.docDays === null || r.docDays === undefined ? 'N/A' : r.docDays === 0 ? 'OOS' : !isNum(r.docDays) ? '∞' : Math.round(r.docDays) + ' ngày';
      host.innerHTML = `${r.action ? `<span class="lb">Suggested action</span><span class="badge ${r.action.cls}">${esc(r.action.label)}</span><span class="lb">·</span>` : ''}<span class="lb">DOC</span><b>${doc}</b><span class="lb">· Trend 7 ngày</span><b>${r.trendLabel === 'N/A' ? 'N/A' : (isNum(r.trendPct) ? (r.trendPct > 0 ? '+' : '') + r.trendPct.toFixed(1) + '%' : 'mới')}</b><span class="v2-note">(${f$(r.p7)} → ${f$(r.t7)})</span>`; host.hidden = false; }
  }
  const n = daysBetweenInclusive(from, to); const g = n <= 92 ? 'day' : 'week';
  const [pf, pt] = [addMonths(from, -12), addMonths(to, -12)];
  let cur = [], ly = [], c = {}, p = {};
  try {
    [cur, ly] = await Promise.all([rpcAll('sales_trend', {p_from: from, p_to: to, p_grain: g, p_skus: [sku]}), rpcAll('sales_trend', {p_from: pf, p_to: pt, p_grain: g, p_skus: [sku]})]);
    c = derive(addInto(emptyAgg(), withCm3(sku, cur.reduce((a, r) => addInto(a, r), emptyAgg()))));
    p = derive(addInto(emptyAgg(), withCm3(sku, ly.reduce((a, r) => addInto(a, r), emptyAgg()))));
  } catch(e){ wrap.querySelector('#sdTrend').innerHTML = '<div class="notice">Không tải được: ' + esc(e.message || e) + '</div>'; }
  wrap.querySelector('#sdTiles').innerHTML = ['gmv','units','asp','ads','acos','tacos','ctr','acr','promo','glance_views','cr','cm3Pct'].map(key => (key === 'glance_views' || key === 'cr')
    ? gvTile(key, c, p, to, 'vs LY', false)
    : `<div class="tile"><div class="k">${M[key].l}</div><div class="v">${M[key].f(c[key])}</div><div class="d">${deltaHtml(c[key], p[key], M[key].inv, M[key].rate)}<span>vs LY</span></div></div>`).join('');
  const x = cur.map(r => r.period), A = cur.map(r => derive(addInto(emptyAgg(), r)));
  const lyBy = new Map(ly.map(r => [g === 'week' ? sundayOf(addDaysIso(r.period, 364)) : addDaysIso(r.period, 364), +r.gmv || 0]));
  draw(wrap.querySelector('#sdTrend'), [
    {type:'bar', x, y:A.map(a => a.gmv), name:'GMV', marker:{color:'#2a78d6'}, xaxis:'x', yaxis:'y', hovertemplate:'GMV %{y:$,.0f}<extra></extra>'},
    {type:'scatter', mode:'lines', x, y:x.map(d => lyBy.get(d) ?? null), name:'GMV năm trước', line:{color:'#8A94A3', dash:'dot', width:1.5}, xaxis:'x', yaxis:'y', hovertemplate:'LY %{y:$,.0f}<extra></extra>'},
    {type:'bar', x, y:A.map(a => a.glance_views > 0 ? a.glance_views : null), name:'Glance views', marker:{color:'#A3ACB8'}, xaxis:'x', yaxis:'y2', hovertemplate:'GV %{y:,.0f}<extra></extra>'},
    {type:'scatter', mode:'lines+markers', x, y:A.map(a => a.tacos), name:'TACOS', line:{color:CAT5[1], width:2}, marker:{size:5}, xaxis:'x', yaxis:'y3', hovertemplate:'TACOS %{y:.1%}<extra></extra>'},
    {type:'scatter', mode:'lines+markers', x, y:A.map(a => a.cr), name:'CR', line:{color:CAT5[2], width:2}, marker:{size:5}, xaxis:'x', yaxis:'y3', hovertemplate:'CR %{y:.2%}<extra></extra>'},
  ], lay({grid:{rows:3, columns:1, subplots:[['xy'],['xy2'],['xy3']], roworder:'top to bottom'}, xaxis:ax({anchor:'y3', type:'date', tickformat:'%d/%m'}),
    yaxis:ax({domain:[.58, 1], tickprefix:'$', tickformat:'~s', title:{text:'GMV', font:{size:10.5, color:PAL.muted}}}), yaxis2:ax({domain:[.32, .52], tickformat:'~s', title:{text:'GV', font:{size:10.5, color:PAL.muted}}}), yaxis3:ax({domain:[0, .26], tickformat:'.0%', title:{text:'%', font:{size:10.5, color:PAL.muted}}}),
    hovermode:'x unified', margin:{l:58, r:12, t:6, b:52}, legend:{orientation:'h', y:-.12, x:0, font:{size:10.5, color:PAL.muted}}}));
  // recommendations: last 7 days vs previous 7 days from the loaded signals
  const s = k.sig || {};
  const cw = {units:s.units7 || 0, gmv:s.gmv7 || 0, ads:s.ads7 || 0, glance_views:s.gv7 || 0, ads_gmv:s.adsGmv7 || NaN, promo:0, clicks:s.clicks7 || 0, impressions:s.impr7 || 0, ads_units:s.adsUnits7 || 0, cr:div(s.gvUnits7, s.gv7), ctr:div(s.clicks7, s.impr7), acr:div(s.adsUnits7, s.clicks7)};
  const pw = {units:s.unitsPrev7 || 0, gmv:s.gmvPrev7 || 0, ads:s.adsPrev7 || 0, glance_views:s.gvPrev7 || 0, clicks:s.clicksPrev7 || 0, impressions:s.imprPrev7 || 0, ads_units:s.adsUnitsPrev7 || 0, cr:div(s.gvUnitsPrev7, s.gvPrev7), ctr:div(s.clicksPrev7, s.imprPrev7), acr:div(s.adsUnitsPrev7, s.clicksPrev7)};
  const recs = recsFor(k, cw, pw, null);
  wrap.querySelector('#sdRecs').innerHTML = recs.length ? '<ul style="margin:0;padding-left:18px">' + recs.map(r => `<li style="margin-bottom:4px"><span class="rec ${r.p === 1 ? 'p1' : r.p === 2 ? 'p2' : r.p === 4 ? 'ok' : 'p3'}">${r.p === 1 ? 'Cao' : r.p === 2 ? 'TB' : r.p === 4 ? 'Tốt' : 'Thấp'}</span> ${esc(r.text)}</li>`).join('') + '</ul>' : '<span class="v2-note">Không có tín hiệu bất thường trong 7 ngày gần nhất.</span>';
  const inc = (V2.state.incoming.get(sku) || []).sort((a, b) => a.week.localeCompare(b.week));
  wrap.querySelector('#sdInv').innerHTML = `Tồn Y4A <b>${fmtInt(k.salableY4A)}</b> · AMZ <b>${fmtInt(k.salableAMZ)}</b> · tốc độ ~${fN((s.vel || 0) * 7)} units/tuần<br>` + (inc.length ? 'Incoming: ' + inc.map(x => `${dm(x.week)}: <b>${fmtInt(x.qty)}</b>`).join(' · ') : 'Không có incoming trong file tồn kho.') + (k.rrp ? `<br>RRP ${f$2(k.rrp)} · ASP 7 ngày ${f$2(s.asp7)}` : '');
  wrap.querySelector('#sdAsk').onclick = () => askAI('sku', sku, {sku, product: k.productName, pic: k.pic, main_pl: k.mainPL, old_pl: k.subPL, channel: k.channel, rrp: k.rrp, period: {from, to}, current: pick(c), last_year: pick(p), last_7d: cw, prev_7d: pw, data_latest_date: V2.state.maxDate, metric_notes: 'ctr = clicks/impressions; acr = ads_units/clicks; cr = units/glance_views chỉ trên ngày có glance view', stock: {y4a: k.salableY4A, amz: k.salableAMZ, incoming: inc}, rule_recommendations: recs.map(r => r.text)}, wrap.querySelector('#sdAI'));
}
const pick = a => { const o = {}; ['gmv','units','asp','ads','promo','ads_gmv','ads_units','glance_views','clicks','impressions','acos','tacos','cr','ctr','acr','mktGmv','cm3Pct'].forEach(k => { if(isNum(a[k])) o[k] = +(+a[k]).toFixed(4); }); return o; };
V2.openSkuDetail = openSkuDetail;

// ---- Sức bán của một SKU: the same Xu hướng chart in a pop-up, for one SKU. The deal pages open it (button data-trend);
//      the period, comparison and metrics chosen are kept until the page is left, so several SKUs are looked at the same way ----
const TR = {period:'30', from:null, to:null, compare:'yoy', grain:'auto', abs:'gmv', rates:['mktGmv','tacos','cr']};
const ICON_TREND = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2v11.5H14"/><path d="m5 10 3-3.5 2 2L13.5 4"/></svg>';
// the button: an icon next to a SKU in a table, or with its text (label) in a dialog
V2.trendButton = (sku, label) => !sku ? '' : `<button type="button" class="${label ? 'btn small tr-open' : 'tr-icon'}" data-trend="${esc(sku)}"${label ? '' : ` title="Xem sức bán" aria-label="Xem sức bán của ${esc(sku)}"`}>${ICON_TREND}${label ? `<span>${esc(label)}</span>` : ''}</button>`;
V2.openTrend = function(sku){
  if(V2.booting){ toast('Đang tải số bán…'); V2.booting.then(() => V2.openTrend(sku)); return; }   // the pop-up needs the month's rows
  if($('#trTrend')) return;
  const k = skuInfo(sku) || {}, tog = (id, items, attr) => `<div class="cv-toggle" id="${id}">${items.map(([v, l]) => `<button class="cv-btn" data-${attr}="${v}" type="button">${l}</button>`).join('')}</div>`;
  const d = document.createElement('dialog'); d.className = 'dpw-box tr-dlg'; d.setAttribute('aria-label', 'Sức bán của ' + sku);
  d.innerHTML = `<div class="tr-top"><div><h3>Sức bán của ${esc(sku)}</h3><p>${[esc(k.productName || ''), k.pic && 'PIC ' + esc(k.pic), esc(k.mainPL || ''), k.asin && `<a href="https://www.amazon.com/dp/${encodeURIComponent(k.asin)}" target="_blank" rel="noopener noreferrer">${esc(k.asin)}</a>`].filter(Boolean).join(' · ')}</p></div><button type="button" class="tr-x" aria-label="Đóng">×</button></div>
    <div class="pp-time"><div class="fld"><label>Kỳ phân tích</label>${tog('trPresets', PERIODS, 'p')}</div>
      <div class="fld"><label for="trFrom">Từ – đến</label><div class="pp-dates"><input type="date" id="trFrom" aria-label="Từ ngày"><span aria-hidden="true">–</span><input type="date" id="trTo" aria-label="Đến ngày"></div></div>
      <div class="fld"><label for="trCompare">So với</label><select id="trCompare"><option value="yoy">Cùng kỳ năm trước</option><option value="pop">Kỳ liền trước</option></select></div></div>
    <div class="pp-h"><div class="pp-ht"><h2>Xu hướng</h2><span class="pp-q">Chỉ số chính và tỷ lệ thay đổi thế nào theo thời gian?</span></div><div class="pp-h-ctl">${tog('trGrain', [['auto','Tự động'],['day','Ngày'],['week','Tuần'],['month','Tháng']], 'g')}</div></div>
    <div class="card"><div class="pp-chips"><div class="chipbar" id="trAbs"><span class="lbl2">Chỉ số chính</span></div><div class="chipbar" id="trRates"><span class="lbl2">Tỷ lệ (≤3)</span></div></div>
      <div id="trNone" class="v2-note pp-empty" role="status">Đang tải số bán…</div><div id="trTrend" class="plot xl"></div></div>`;
  const at = {id:'tr', skus:() => [sku], cm3:() => r => withCm3(sku, r), none:(cur, prev) => { const no = !!cur && !cur.length;   // null: the read failed, the chart's own place says so
    $('#trNone').textContent = no ? `${sku} không có số bán từ ${dmy(TR.from)} đến ${dmy(TR.to)}${prev.length ? ', kỳ so sánh thì có' : ''}. Chọn kỳ dài hơn để xem.` : ''; d.classList.toggle('none', no); return no; }};
  const go = () => {
    if(TR.period !== 'custom') [TR.from, TR.to] = periodRange(TR.period);
    $$('#trPresets .cv-btn').forEach(b => { const on = b.dataset.p === TR.period; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    $('#trFrom').value = TR.from; $('#trTo').value = TR.to; $('#trCompare').value = TR.compare; ['#trFrom', '#trTo'].forEach(i => { $(i).max = V2.state.maxDate || ''; });
    spTrend(TR, at);
  };
  d.onclose = () => { const g = $('#trTrend'); if(window.Plotly && g && g._fullLayout) Plotly.purge(g); d.remove(); };
  d.onclick = e => { if(e.target === d) d.close(); };   // the grey around it
  document.body.appendChild(d); d.showModal();
  d.querySelector('.tr-x').onclick = () => d.close();
  $('#trPresets').onclick = e => { const b = e.target.closest('[data-p]'); if(b){ TR.period = b.dataset.p; go(); } };
  $('#trGrain').onclick = e => { const b = e.target.closest('[data-g]'); if(b){ TR.grain = b.dataset.g; go(); } };
  $('#trCompare').onchange = e => { TR.compare = e.target.value; go(); };
  $('#trFrom').onchange = $('#trTo').onchange = () => { TR.period = 'custom'; TR.from = $('#trFrom').value || TR.from; TR.to = $('#trTo').value || TR.to; if(TR.from > TR.to) [TR.from, TR.to] = [TR.to, TR.from]; go(); };
  go();
};
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-trend]'); if(b) V2.openTrend(b.dataset.trend); });

// ---- Hover card of an ASIN ([data-pid]): picture, title, price now, rating, sold in a month. Market, VM deal and Kế hoạch deal.
//      of(asin, element) → a row of keepa_products, plus y4a (our own brand), badge (deal on Amazon) with kind (its colour, .k-*) and deal (html: our deal); what is missing is left out.
//      The title tooltip under it is held back while the card shows, so the two do not stack ----
let pidBox = null;
V2.hoverCard = function(view, of){
  const at = e => e.target.closest && e.target.closest('[data-pid]'), hide = () => { if(pidBox) pidBox.classList.remove('show'); };
  const place = (x, y, up) => { const w = pidBox.offsetWidth, h = pidBox.offsetHeight;
    pidBox.style.left = Math.max(8, x + 14 + w > innerWidth - 8 ? x - w - 14 : x + 14) + 'px'; pidBox.style.top = Math.max(8, y + 16 + h > innerHeight - 8 ? up - h - 12 : y + 16) + 'px'; };
  const show = a => {
    const asin = a.dataset.pid, k = of(asin, a) || {}, price = isNum(k.buybox) ? k.buybox : k.new;
    const img = k.image ? `https://m.media-amazon.com/images/I/${encodeURIComponent(String(k.image).replace(/\.[a-z]+$/i, ''))}._SL200_.jpg` : '';
    const meta = [isNum(price) ? `${f$2(price)}${isNum(k.buybox) ? '' : ' <span>New</span>'}` : '', isNum(k.rating) ? `★ ${(+k.rating).toFixed(1)} <span>(${fN(k.reviews || 0)})</span>` : '',
      isNum(k.monthly_sold) && k.monthly_sold > 0 ? `${fN(k.monthly_sold)}+ <span>/ tháng</span>` : ''].filter(Boolean);
    const tip = a.closest('[title]'); if(tip){ tip.dataset.ttl = tip.title; tip.removeAttribute('title'); }
    if(!pidBox){ pidBox = document.createElement('div'); pidBox.className = 'mk-pid'; pidBox.setAttribute('role', 'tooltip'); addEventListener('scroll', hide, {passive: true, capture: true}); }
    const host = a.closest('dialog') || document.body; if(pidBox.parentNode !== host) host.appendChild(pidBox);   // an open dialog lies above everything outside it
    pidBox.innerHTML = `${img ? `<img src="${img}" alt="" referrerpolicy="no-referrer">` : '<div class="nb">Chưa có ảnh</div>'}<div class="bd"><div class="br${k.y4a ? ' y' : ''}">${esc(k.brand || '—')} · ${esc(asin)}</div><div class="tt">${esc(k.title || 'Chưa có tiêu đề')}</div>${k.badge ? `<div class="amzb"><span class="mk-amzb ${k.kind || ''}">${esc(k.badge)}</span></div>` : ''}
      ${meta.length ? `<div class="mt">${meta.map(x => `<b>${x}</b>`).join('')}</div>` : ''}${k.deal ? `<div class="own">${k.deal}</div>` : ''}</div>`;
    pidBox.classList.add('show');
  };
  const back = a => { hide(); const t = a.closest('[data-ttl]'); if(t){ t.title = t.dataset.ttl; delete t.dataset.ttl; } };
  view.addEventListener('mouseover', e => { const a = at(e); if(a && !a.contains(e.relatedTarget)){ show(a); place(e.clientX, e.clientY, e.clientY); } });
  view.addEventListener('mouseout', e => { const a = at(e); if(a && !a.contains(e.relatedTarget)) back(a); });
  view.addEventListener('mousemove', e => { if(!pidBox || !pidBox.classList.contains('show')) return; if(at(e)) place(e.clientX, e.clientY, e.clientY); else hide(); });   // else: the table was drawn again under the pointer
  view.addEventListener('focusin', e => { const a = at(e); if(a && a === e.target && a.matches(':focus-visible')){ show(a); const r = a.getBoundingClientRect(); place(r.left, r.bottom - 8, r.top); } });
  view.addEventListener('focusout', e => { const a = at(e); if(a && a === e.target) back(a); });
  view.addEventListener('click', hide, true);
};

// =====================================================================
// WEEKLY REVIEW tab
// =====================================================================
let WRdirty = true, WRbuilt = false;
const WR = { ws:null, pl:null, open:new Set(), data:null, weeks:[], reviews:[], actions:[], versions:[], ai:[], dueDow:2, dueTime:'17:00' };
const CODES = ['INV','LIS','PRC','MKT','Others'];
const CODE_RX = {
  INV:/(tồn|stock|\boos\b|hết hàng|hàng về|về hàng|incoming|replenish|\bmoc\b|inventory|lô hàng)/i,
  LIS:/(listing|badge|hình|image|review|block|zip ?code|zipcode|shipping|kiện case|\bcase\b|swatch|content|item highlight)/i,
  PRC:/(giá|price|\brrp\b|coupon|\bmap\b|discount|ppm)/i,
  MKT:/(\bads?\b|promo|deal|\bbd\b|\bcamp|acos|tacos|budget|spend|traffic|keyword)/i,
};
const SKU_STOP = new Set(['ASIN','PUSH','DEAL','BEST','PRIME','TYPE','CASE','ACOS','TACOS']);
function parseIssues(text){
  return String(text || '').split(/\n+/).map(t => t.replace(/^[\s\-•*·]+/, '').trim()).filter(t => t.length > 3).map(t => {
    const hits = CODES.slice(0, 4).map(c => ({c, i: t.search(CODE_RX[c])})).filter(h => h.i >= 0).sort((a, b) => a.i - b.i).map(h => h.c);
    return {text: t, codes: hits.length ? hits : ['Others'], skus: [...new Set((t.match(/\b[A-Z0-9]{4}\b/g) || []).filter(x => /[A-Z]/.test(x) && !SKU_STOP.has(x)))]};
  });
}
function parseActions(text, ws){
  const out = []; let cur = null; const y = +ws.slice(0, 4); const def = addDaysIso(ws, 13);
  String(text || '').split(/\n+/).forEach(raw => {
    let t = raw.trim(); if(!t) return;
    const m = t.match(/^(\d{1,2})\/(\d{1,2})\s*[:\-]?\s*(.*)$/);
    if(m){ const mo = +m[2]; const yy = mo < +ws.slice(5, 7) - 6 ? y + 1 : y; cur = yy + '-' + String(mo).padStart(2, '0') + '-' + String(+m[1]).padStart(2, '0'); t = m[3].trim(); if(!t) return; }
    t = t.replace(/^[\-•*·]+\s*/, ''); if(t.length < 3) return;
    out.push({text: t, due: cur || def, dated: !!cur, skus: [...new Set((t.match(/\b[A-Z0-9]{4}\b/g) || []).filter(x => /[A-Z]/.test(x) && !SKU_STOP.has(x)))]});
  });
  return out;
}
function wrBuild(){
  const v = $('#view-wr');
  v.innerHTML = `
  <div class="filterbar">
    <div class="fld"><label for="wrWeek">Tuần review (CN → T7)${tipI('Tuần bán hàng tính từ Chủ nhật đến thứ Bảy. <b>Hạn nhập diễn giải: 17:00 thứ Ba tuần sau.</b><br>Trước giờ đó tab mở tuần vừa kết thúc; sau giờ đó mở tuần đang chạy (nhập sớm). Muốn nhập tuần khác thì đổi ở ô “Tuần review”.')}</label><select id="wrWeek" style="min-width:300px"></select></div>
    <div class="fld"><label for="wrPic">PIC</label><select id="wrPic"><option value="">Tất cả PIC</option></select></div>
    <div class="fld"><label for="wrPlSel">Product line</label><select id="wrPlSel" style="min-width:200px"></select></div>
    <button class="btn" type="button" id="wrFreeze" title="Chụp snapshot số liệu tuần đã đủ 7 ngày để số không đổi khi data cập nhật. Hệ thống tự khóa khi có data thứ Hai tuần sau.">Khóa số liệu tuần (snapshot)</button>
    <span class="result-count" id="wrStatus"></span>
  </div>
  <div class="lockbar" id="wrLock"></div>
  <div class="card"><h3 style="margin:0 0 3px" id="wrTargetTitle">Target theo tuần</h3>
    <div class="tablewrap" style="max-height:340px"><table id="wrTarget"></table></div></div>
  <div class="review-layout">
    <div class="card" style="margin:0">
      <h3 style="margin:0 0 3px">Snapshot tuần theo Main PL${tipI('Số liệu đủ tuần (khóa sau khi chụp snapshot).<br>Bấm ▸ để xem từng SKU kèm khuyến nghị (rê chuột lên nhãn để đọc đủ); bấm tên group để mở ô diễn giải bên phải.')}</h3>
      <div class="tablewrap" style="max-height:680px"><table id="wrTable"></table></div>
    </div>
    <div class="card editor-card" style="margin:0" id="wrEditor"></div>
  </div>
  <div class="section-title">Nhật ký nhập liệu của PIC</div>
  <div class="card"><h3 style="margin:0 0 3px">Tổng hợp theo PIC</h3><div class="hint" id="wrLogHint"></div><div class="tablewrap" style="max-height:320px"><table id="wrLogSum"></table></div>
    <h3 style="margin:14px 0 3px">Log từng lần lưu</h3><div class="tablewrap" style="max-height:320px"><table id="wrLog"></table></div></div>
  <div class="card"><h3 style="margin:0 0 3px">Toàn bộ nội dung PIC đã nhập</h3><div id="wrFull"></div></div>
  <div class="card"><h3 style="margin:0 0 3px">Issue theo mã & theo dõi action đề xuất${tipI('Trái: issue PIC ghi, tự tách theo mã. Phải: action PIC đề xuất (ô Hành động) và AI đề xuất (nút “Hỏi AI cho group này”); bấm “＋ Action” để đưa đề xuất AI vào Action tracker.')}</h3><div class="grid2" style="margin-top:8px"><div id="wrIssueBreak"></div><div id="wrActTrack"></div></div></div>
  <div class="section-title">Knowledge hub</div>
  <div class="tiles" id="wrHubTiles"></div>
  <div class="grid-7-5"><div class="card" style="margin:0"><h3 style="margin:0 0 3px">Vấn đề theo mã, theo tuần</h3><div class="hint">INV tồn kho · LIS listing · PRC giá · MKT ads/promo</div><div id="wrIssuePlot" class="plot"></div></div>
    <div class="card" style="margin:0"><h3 style="margin:0 0 3px">Vấn đề lặp lại (≥ 2 tuần)</h3><div class="tablewrap" style="max-height:300px"><table id="wrRecur"></table></div></div></div>
  <div class="card"><h3 style="margin:0 0 3px">Action tracker${tipI('Deadline lấy từ “dd/mm:” trong ô Hành động; không ghi ngày thì mặc định thứ Bảy tuần kế tiếp.')}</h3><div class="board" id="wrBoard" style="margin-top:8px"></div></div>`;
  const today = todayISO(); const thisSun = sundayOf(today);
  WR.weeks = Array.from({length: 10}, (_, i) => addDaysIso(thisSun, -7 * i));
  const sel = $('#wrWeek'); const act = activeWeek();
  WR.weeks.forEach(w => { const o = document.createElement('option'); o.value = w; o.textContent = wrWeekLabel(w, act); sel.appendChild(o); });
  WR.ws = act; sel.value = WR.ws;
  [...new Set([...PIC_LIST, ...ROWS.map(r => r.pic).filter(p => p && p !== 'Unassigned')])].sort().forEach(p => { const o = document.createElement('option'); o.value = p; o.textContent = p; $('#wrPic').appendChild(o); });
  sel.onchange = () => { WR.ws = sel.value; WR.pl = null; WR.open.clear(); renderWR(); };
  $('#wrPic').onchange = () => { WR.pl = null; wrTable(); wrPlSelect(); wrEditor(); wrPanels(); wrTargetsDraw(); };
  $('#wrPlSel').onchange = () => { WR.pl = $('#wrPlSel').value || null; wrTable(); wrEditor(); const ed = $('#wrEditor'); if(ed) ed.scrollIntoView({behavior:'smooth', block:'nearest'}); };
  $('#wrFreeze').onclick = async () => { try { const {data, error} = await sb.rpc('freeze_review_week', {p_week_start: WR.ws}); if(error) throw error; if(data) WR.tw = null; toast(data ? `Đã chụp snapshot ${data} SKU` : 'Tuần này đã khóa hoặc chưa kết thúc'); renderWR(); } catch(e){ toast('Không chụp được: ' + (e.message || e)); } };
  WRbuilt = true;
}
function activeWeek(){ const last = addDaysIso(sundayOf(todayISO()), -7); return new Date() < dueOf(last) ? last : sundayOf(todayISO()); }
const fdow = d => ['CN','T2','T3','T4','T5','T6','T7'][d.getDay()] + ' ' + String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
function wrWeekLabel(w, act){
  const now = new Date(), due = dueOf(w), ended = now >= new Date(addDaysIso(weekEnd(w), 1) + 'T00:00:00');
  const st = w === act ? (ended ? '● đang nhập' : '● đang chạy, nhập sớm') : !ended ? 'chưa kết thúc · nhập sớm' : now < due ? 'đang nhập' : 'đã qua hạn';
  return `W${String(weekNo(w)).padStart(2, '0')} · ${dm(weekFrom(w))} → ${dm(weekEnd(w))} · hạn ${fdow(due)} · ${st}`;
}
function timingOf(iso, ws){ const t = new Date(iso); return t < new Date(addDaysIso(weekEnd(ws), 1) + 'T00:00:00') ? ['green', 'Nhập sớm'] : t <= dueOf(ws) ? ['green', 'Đúng hạn'] : ['red', 'Trễ']; }
// Week number as the target files count it: W1 = the first full Sunday → Saturday week of the
// year (first Sunday on or after 1 Jan), so 01/11/2026 → 07/11/2026 is W44.
function weekNo(sun){
  const first = y => { const j = new Date(y, 0, 1); return new Date(y, 0, 1 + (7 - j.getDay()) % 7); };
  const d = new Date(sun + 'T00:00:00'); let f = first(d.getFullYear()); if(d < f) f = first(d.getFullYear() - 1);
  return Math.floor(Math.round((d - f) / 864e5) / 7) + 1;
}
// Days of a review week: Sunday → Saturday, except where the weekly targets say otherwise: the last
// week of a month runs to the month end (Nov 2026: W47 = 22/11 → 30/11) and the week after it
// starts the day after (01/12).
function weekEnd(ws){ return (WR.cut && WR.cut[ws]) || addDaysIso(ws, 6); }
function weekFrom(ws){ return (WR.from && WR.from[ws]) || ws; }
// data is complete once the second day after the week has data (Monday for a Saturday end)
function weekDone(ws){ const e = addDaysIso(weekEnd(ws), 1), m = addDaysIso(ws, 7); return (V2.state.maxDate || '') > (e > m ? e : m); }
function dueOf(ws){ return new Date(addDaysIso(weekEnd(ws), 1 + WR.dueDow) + 'T' + WR.dueTime + ':00'); }
function snapOf(ws){ return new Date(addDaysIso(weekEnd(ws), 2) + 'T06:00:00'); }
async function loadWeek(ws){
  const we = weekEnd(ws), wf = weekFrom(ws); const today = todayISO();
  let frozen = null;
  try { const {data} = await sb.from('review_weeks').select('*').eq('week_start', ws); frozen = data && data[0] && data[0].frozen_at ? data[0] : null; } catch(e){}
  // auto-freeze once Monday after the week has data (weekend numbers have settled)
  if(!frozen && (weekDone(ws) || new Date() >= snapOf(ws))){
    try { const {data} = await sb.rpc('freeze_review_week', {p_week_start: ws}); if(data){ WR.tw = null; const r = await sb.from('review_weeks').select('*').eq('week_start', ws); frozen = r.data && r.data[0]; } } catch(e){}
  }
  const bySku = new Map();
  if(frozen){
    const rows = await selectAll('review_snapshot', q => q.eq('week_start', ws));
    rows.forEach(r => bySku.set(r.sku, {c:{units:+r.units||0, gmv:+r.gmv||0, ads:+r.ads||0, promo:+r.promo||0, ads_gmv:+r.ads_gmv||0, ads_units:+r.ads_units||0, clicks:+r.clicks||0, impressions:+r.impressions||0, glance_views:+r.glance_views||0},
      p:{units:+r.prev_units||0, gmv:+r.prev_gmv||0, ads:+r.prev_ads||0, promo:+r.prev_promo||0, ads_gmv:+r.prev_ads_gmv||0, glance_views:+r.prev_glance_views||0, clicks:+r.prev_clicks||0},
      t:{units:+r.target_units||0, gmv:+r.target_gmv||0, ads:+r.ads_budget||0, promo:+r.promo_budget||0}, stock:(+r.salable_y4a||0) + (+r.salable_amz||0)}));
    return {frozen, bySku, live:false};
  }
  const to = we < (V2.state.maxDate || today) ? we : (V2.state.maxDate || today);
  const [cur, prev] = await Promise.all([rpcAll('sales_by_sku', {p_from: wf, p_to: to}), rpcAll('sales_by_sku', {p_from: addDaysIso(ws, -7), p_to: addDaysIso(ws, -1)})]);
  const tBy = await weekTargets(ws, we, wf);
  const pBy = new Map(prev.map(r => [r.sku, r]));
  const keys = new Set([...cur.map(r => r.sku), ...prev.map(r => r.sku), ...tBy.keys()]);
  const cBy = new Map(cur.map(r => [r.sku, r]));
  keys.forEach(sku => { const c = cBy.get(sku) || {}, p = pBy.get(sku) || {}; const k = skuInfo(sku);
    bySku.set(sku, {c:{units:+c.units||0, gmv:+c.gmv||0, ads:+c.ads||0, promo:+c.promo||0, ads_gmv:+c.ads_gmv||0, ads_units:+c.ads_units||0, clicks:+c.clicks||0, impressions:+c.impressions||0, glance_views:+c.glance_views||0},
      p:{units:+p.units||0, gmv:+p.gmv||0, ads:+p.ads||0, promo:+p.promo||0, ads_gmv:+p.ads_gmv||0, glance_views:+p.glance_views||0, clicks:+p.clicks||0}, t:tBy.get(sku) || {units:0, gmv:0, ads:0, promo:0}, stock: k ? stockOf(k) : 0}); });
  return {frozen:null, bySku, live:true, liveTo:to};
}
// Targets of the review week ws..we per SKU: the weekly split of the target file (targets_weekly), and for a
// month of the week without one, that month's target per day (review_week_pieces in supabase_target_upload.sql).
async function weekTargets(ws, we, wf){
  wf = wf || ws;
  const tBy = new Map(); const put = (sku, o) => tBy.set(sku, o);
  let wk = [];
  try { wk = await selectAll('targets_weekly', q => q.eq('week_start', ws)); } catch(e){ wk = []; }
  if(wk.length){ wk.forEach(t => { const o = tBy.get(t.sku) || {units:0, gmv:0, ads:0, promo:0}; o.units += +t.target_units||0; o.gmv += +t.target_gmv||0; o.ads += +t.ads_target||0; o.promo += +t.promo_target||0; put(t.sku, o); }); }
  const months = [...new Set([wf.slice(0, 7), we.slice(0, 7)])].filter(m => !wk.some(t => t.period_start.slice(0, 7) === m)).map(m => m + '-01');
  if(!months.length) return tBy;
  let tg = [];
  try { tg = await selectAll('targets_monthly', q => q.in('month', months)); } catch(e){}
  const nd = Math.round((new Date(we + 'T00:00:00') - new Date(wf + 'T00:00:00')) / 864e5) + 1;
  tg.forEach(t => { let f = 0; for(let i = 0; i < nd; i++){ const d = addDaysIso(wf, i); if(d.slice(0, 7) === t.month.slice(0, 7)) f += 1 / daysIn(d); } const o = tBy.get(t.sku) || {units:0, gmv:0, ads:0, promo:0}; o.units += (+t.target_units||0) * f; o.gmv += (+t.target_gmv||0) * f; o.ads += (+t.ads_target||0) * f; o.promo += (+t.promo_target||0) * f; tBy.set(t.sku, o); });
  return tBy;
}
// Locked weeks with their days (supabase_target_upload.sql); none when that record cannot be read
const lockedWeeks = build => selectAll('review_weeks', q => build(q.not('frozen_at', 'is', null).not('week_from', 'is', null)), 'week_start,week_from,week_end').catch(() => []);
// Days of the review weeks that are not Sunday → Saturday: cut {week_start: last day}, from {week_start: first day}.
// Same rule as freeze_review_week (supabase_target_upload.sql): a weekly target may make its week longer (last week of a
// month) and the next week then starts the day after; one that covers fewer days does not cut the week. A locked week
// keeps the days it was locked with, whatever was loaded since. Tested in tests/target-file.test.mjs.
function reviewWeekDays(rows, locks){
  const end = {}, beg = {}, locked = new Set(locks.map(l => l.week_start)), cut = {}, from = {};
  rows.forEach(r => { if(!(end[r.week_start] >= r.period_end)) end[r.week_start] = r.period_end; if(!(beg[r.week_start] <= r.period_start)) beg[r.week_start] = r.period_start; });
  locks.forEach(l => { end[l.week_start] = l.week_end; if(l.week_from > l.week_start) from[l.week_start] = l.week_from; });
  Object.entries(end).forEach(([w, e]) => {
    const sat = addDaysIso(w, 6), next = addDaysIso(w, 7), free = addDaysIso(e, 1);
    if(e > sat || (locked.has(w) && e !== sat)) cut[w] = e;
    if(e > sat && !locked.has(next)){ const f = beg[next] < free ? beg[next] : free; if(f > next) from[next] = f; }
  });
  return {cut, from};
}
async function loadCuts(){
  try {
    const rows = await selectAll('targets_weekly', q => q.gte('week_start', addDaysIso(WR.weeks[WR.weeks.length - 1], -7)).lte('week_start', addDaysIso(WR.weeks[0], 35)));
    Object.assign(WR, reviewWeekDays(rows, await lockedWeeks(q => q.gte('week_start', addDaysIso(WR.weeks[WR.weeks.length - 1], -7)).lte('week_start', addDaysIso(WR.weeks[0], 35)))));
  } catch(e){}
  const act = activeWeek(); [...$('#wrWeek').options].forEach(o => o.textContent = wrWeekLabel(o.value, act));
  WR.ws = act; $('#wrWeek').value = act;   // the default week depends on the week ends
}
async function renderWR(){
  if(!WRbuilt){ wrBuild(); await loadCuts(); }
  $('#wrStatus').textContent = 'Đang tải…';
  try { WR.data = await loadWeek(WR.ws); }
  catch(e){ $('#wrStatus').textContent = ''; $('#wrTable').innerHTML = missingSchema(e) ? '<tr><td>' + schemaHint + '</td></tr>' : '<tr><td>Không tải được: ' + esc(e.message || e) + '</td></tr>'; return; }
  try { WR.reviews = await selectAll('weekly_reviews', q => q.gte('week_start', addDaysIso(WR.weeks[WR.weeks.length - 1], -56))); } catch(e){ WR.reviews = []; }
  await reloadActions();
  try { WR.versions = await selectAll('weekly_review_versions', q => q.eq('week_start', WR.ws)); }
  catch(e){ const ids = WR.reviews.filter(r => r.week_start === WR.ws).map(r => r.id); try { WR.versions = ids.length ? await selectAll('weekly_review_versions', q => q.in('review_id', ids)) : []; } catch(_){ WR.versions = []; } }
  try { WR.ai = (await selectAll('ai_recommendations', q => q.eq('scope', 'main_pl').gte('as_of', WR.ws))).filter(a => String(a.scope_key).includes(' · ' + WR.ws)); } catch(e){ WR.ai = []; }
  $('#wrStatus').innerHTML = WR.data.frozen ? `<span class="badge green">Đã khóa ${new Date(WR.data.frozen.frozen_at).toLocaleString('vi-VN')}</span>` : `<span class="badge amber">Chưa khóa · số liệu live tới ${dm(WR.data.liveTo)}</span>`;
  $('#wrFreeze').disabled = !!WR.data.frozen || !weekDone(WR.ws);
  wrLock(); wrTable(); wrPlSelect(); wrEditor(); wrHub(); wrPanels(); WRdirty = false;
  wrTargets().catch(e => console.warn(e));
}
// The weeks of the month with the locked ones in place: a locked week takes its days, and what is left of another
// week keeps a share of that week's target (src = the week it is part of). Tested in tests/target-file.test.mjs.
function mergeLockedWeeks(weeks, locks){
  if(!locks.length) return weeks;
  const open = weeks.flatMap(w => {
    const runs = [];
    for(let d = w.ps, run = null; d <= w.pe; d = addDaysIso(d, 1)){
      if(locks.some(l => l.ps <= d && d <= l.pe)) run = null;
      else if(run) run.pe = d;
      else runs.push(run = {ws:d === w.ps ? w.ws : sundayOf(d), ps:d, pe:d, src:w});
    }
    return runs;
  });
  return open.concat(locks).sort((a, b) => a.ps < b.ps ? -1 : 1);
}
// Weekly targets of the month of the selected week: one row per calendar week (Sunday → Saturday,
// cut at the month ends), targets from targets_weekly or the monthly target prorated per day,
// actuals from sales_daily for the same days. A locked week shows the target it was locked with
// (review_week_targets). Follows the PIC filter and the global search.
async function wrTargets(){
  const m0 = WR.ws.slice(0, 8) + '01';
  if(!WR.tw || WR.tw.month !== m0){
    const mEnd = addDaysIso(addMonths(m0, 1), -1);
    const weeks = []; for(let w = sundayOf(m0); w <= mEnd; w = addDaysIso(w, 7)) weeks.push({ws:w, ps:w < m0 ? m0 : w, pe:addDaysIso(w, 6) > mEnd ? mEnd : addDaysIso(w, 6)});
    let wk = [], mt = [];
    try { wk = (await selectAll('targets_weekly', q => q.gte('period_start', m0).lte('period_start', mEnd))); } catch(e){ wk = []; }
    if(wk.length){   // the file's weeks (the last one may run to the month end)
      const per = new Map(); wk.forEach(t => { const k = t.period_start; if(!per.has(k)) per.set(k, {ws:t.week_start, ps:t.period_start, pe:t.period_end}); else if(t.period_end > per.get(k).pe) per.get(k).pe = t.period_end; });
      weeks.length = 0; [...per.values()].sort((a, b) => a.ps < b.ps ? -1 : 1).forEach(w => weeks.push(w));
    }
    try { mt = await selectAll('targets_monthly', q => q.eq('month', m0)); } catch(e){ mt = []; }
    const locks = await lockedWeeks(q => q.lte('week_from', mEnd).gte('week_end', m0)).then(async ls => {
      const rows = ls.length ? await selectPar('review_week_targets', q => q.gte('period_start', m0).lte('period_start', mEnd), ['week_start', 'period_start', 'sku']) : [];
      return ls.map(l => ({ws:l.week_start, ps:l.week_from < m0 ? m0 : l.week_from, pe:l.week_end > mEnd ? mEnd : l.week_end, locked:rows.filter(r => r.week_start === l.week_start)}));
    }).catch(() => []);
    const dim = daysIn(m0), mx = V2.state.maxDate || todayISO(), daysOf = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5) + 1;
    const all = mergeLockedWeeks(weeks, locks);
    for(const w of all){
      const src = w.src || w, rows = w.locked || wk.filter(t => t.period_start === src.ps);
      const days = daysOf(w.ps, w.pe), part = w.locked ? 1 : days / daysOf(src.ps, src.pe);
      w.weekly = w.locked ? wk.some(t => t.period_start === w.ps) : rows.length > 0;
      w.t = new Map((rows.length || w.locked ? rows.map(t => [t.sku, {gmv:(+t.target_gmv||0) * part, ads:(+t.ads_target||0) * part, promo:(+t.promo_target||0) * part, units:(+t.target_units||0) * part}])
        : mt.map(t => [t.sku, {gmv:(+t.target_gmv||0) * days / dim, ads:(+t.ads_target||0) * days / dim, promo:(+t.promo_target||0) * days / dim, units:(+t.target_units||0) * days / dim}])));
      w.to = w.pe < mx ? w.pe : mx;
      w.started = w.ps <= mx;
      w.a = w.started ? new Map((await rpcAll('sales_by_sku', {p_from:w.ps, p_to:w.to})).map(r => [r.sku, r])) : new Map();
    }
    WR.tw = {month:m0, weeks:all, weeklyFile: all.some(w => w.weekly)};
  }
  wrTargetsDraw();
}
function wrTargetsDraw(){
  if(!WR.tw || !$('#wrTarget')) return;
  const pic = $('#wrPic').value;
  const ok = sku => { const k = skuInfo(sku); return k ? (!pic || k.pic === pic) && matchGS(k) : !pic; };
  const tot = {t:{gmv:0, ads:0, promo:0, units:0}, a:{gmv:0, ads:0, promo:0, units:0}};
  const pctT = (a, t) => { const v = div(a, t); return isNum(v) ? `<span style="color:${v >= .95 ? 'var(--green)' : v >= .8 ? 'var(--amber)' : 'var(--red)'};font-weight:700">${fP(v, 0)}</span>` : '—'; };
  const pctB = (a, t) => { const v = div(a, t); return isNum(v) ? `<span style="color:${v <= 1 ? 'var(--green)' : v <= 1.15 ? 'var(--amber)' : 'var(--red)'};font-weight:700">${fP(v, 0)}</span>` : '—'; };
  const line = (attrs, lbl, dates, t, a, started) => `<tr ${attrs}><td><b>${lbl}</b></td><td>${dates}</td>
    <td class="num g1">${f$(t.gmv)}</td><td class="num">${started ? f$(a.gmv) : '—'}</td><td class="num">${started ? pctT(a.gmv, t.gmv) : ''}</td>
    <td class="num g1">${f$(t.ads)}</td><td class="num">${started ? f$(a.ads) : '—'}</td><td class="num">${started ? pctB(a.ads, t.ads) : ''}</td>
    <td class="num g1">${f$(t.promo)}</td><td class="num">${started ? f$(a.promo) : '—'}</td><td class="num">${started ? pctB(a.promo, t.promo) : ''}</td>
    <td class="num g1">${f$(t.ads + t.promo)}</td><td class="num">${started ? f$(a.ads + a.promo) : '—'}</td><td class="num">${started ? pctB(a.ads + a.promo, t.ads + t.promo) : ''}</td>
    <td class="num g1">${fN(t.units)}</td><td class="num">${started ? fN(a.units) : '—'}</td><td class="num">${started ? pctT(a.units, t.units) : ''}</td></tr>`;
  const body = WR.tw.weeks.map(w => {
    const t = {gmv:0, ads:0, promo:0, units:0}, a = {gmv:0, ads:0, promo:0, units:0};
    w.t.forEach((v, sku) => { if(ok(sku)) ['gmv','ads','promo','units'].forEach(k => t[k] += v[k]); });
    w.a.forEach((r, sku) => { if(ok(sku)){ a.gmv += +r.gmv||0; a.ads += +r.ads||0; a.promo += +r.promo||0; a.units += +r.units||0; } });
    ['gmv','ads','promo','units'].forEach(k => { tot.t[k] += t[k]; tot.a[k] += a[k]; });
    const partial = w.started && w.to < w.pe ? ` <span class="v2-note">(số tới ${dm(w.to)})</span>` : '';
    return line(`data-ws="${w.ws}" class="clickable${w.ws === WR.ws ? ' sel' : ''}"`, 'W' + String(weekNo(w.ws)).padStart(2, '0'),
      `${dm(w.ps)} → ${dm(w.pe)}${partial}${w.weekly ? '' : ' <span class="v2-note">· chia theo ngày</span>'}${w.locked ? ' <span class="v2-note">· đã khóa</span>' : ''}`, t, a, w.started);
  }).join('');
  const mLbl = WR.tw.month.slice(5, 7) + '/' + WR.tw.month.slice(0, 4);
  $('#wrTargetTitle').innerHTML = `Target theo tuần · tháng ${mLbl}${pic ? ' · ' + esc(pic) : ''}` + tipI((WR.tw.weeklyFile ? 'Target tuần = phân bổ theo tuần trong file target tháng (GMV theo units của tuần)' : 'Tháng này chưa có target tuần: lấy target tháng chia theo số ngày') + '.<br>Tuần đã khóa giữ target lúc khóa.<br>Tuần cuối kéo tới cuối tháng. Thực tế = số bán đúng các ngày đó.<br>MKT = Ads + Promo; Ads / Promo / MKT dưới 100% budget là xanh.<br>Bấm một dòng để mở tuần đó bên dưới.');
  $('#wrTarget').innerHTML = `<thead><tr><th>Tuần</th><th>Ngày</th><th class="num g1">Target GMV</th><th class="num">GMV</th><th class="num">%</th><th class="num g1">Ads budget</th><th class="num">Ads</th><th class="num">%</th><th class="num g1">Promo budget</th><th class="num">Promo</th><th class="num">%</th><th class="num g1">MKT budget</th><th class="num">MKT</th><th class="num">%</th><th class="num g1">Target units</th><th class="num">Units</th><th class="num">%</th></tr></thead><tbody>`
    + body + line('class="total" style="border-top:2px solid var(--navy)"', 'Tổng tháng', '', tot.t, tot.a, true) + '</tbody>';
  $$('#wrTarget tr[data-ws]').forEach(tr => tr.onclick = () => { const ws = tr.dataset.ws; const sel = $('#wrWeek');
    if(![...sel.options].some(o => o.value === ws)){ toast('Tuần này chưa tới'); return; }
    sel.value = ws; WR.ws = ws; WR.pl = null; WR.open.clear(); renderWR(); });
}
function wrLock(){
  const ws = WR.ws, we = weekEnd(ws), snap = snapOf(ws), due = dueOf(ws), now = new Date();
  const complete = weekDone(ws);
  const phase = !complete ? 0 : !(WR.data && WR.data.frozen) ? 1 : now < due ? 2 : 3;
  const fdt = d => ['CN','T2','T3','T4','T5','T6','T7'][d.getDay()] + ' ' + String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const steps = [['Tuần bán hàng', dm(weekFrom(ws)) + ' → ' + dm(we), 'Số còn thay đổi'], ['Khóa số liệu (snapshot)', WR.data && WR.data.frozen ? fdt(new Date(WR.data.frozen.frozen_at)) : 'khi có data ' + dm(addDaysIso(we, 2)), 'Tự khóa khi có data ngày thứ 2 sau tuần (thường T2)'], ['Hạn nhập diễn giải', fdt(due), 'PIC nhập trước hạn = On time'], ['Sau hạn', 'Vẫn mở', 'Gắn nhãn Late']];
  $('#wrLock').innerHTML = steps.map((s, i) => `<div class="step ${i < phase ? 'done' : ''} ${i === phase ? 'now' : ''}"><span class="lbl" style="font-size:10px;font-weight:800;color:var(--muted);text-transform:uppercase">${s[0]}</span><span class="when">${s[1]}</span><span class="v2-note">${s[2]}${i === phase ? ' · <b>đang ở bước này</b>' : ''}</span></div>`).join('');
}
// stock now (skus, refreshed by the tracker load) + incoming in the current week and the 3 next (incoming_weekly, new ETA)
function invNow(k){
  const asOf = V2.state.maxDate || todayISO(), from = sundayOf(asOf), to = addDaysIso(from, 27);
  const inc4 = (V2.state.incoming.get(k.sku) || []).filter(w => w.week >= from && w.week <= to).reduce((t, w) => t + w.qty, 0);
  return {amz: Math.max(0, k.salableAMZ || 0), y4a: Math.max(0, k.salableY4A || 0), inc4};
}
function wrPlStats(picArg){
  const pic = picArg === undefined ? $('#wrPic').value : picArg;
  const g = new Map();
  WR.data.bySku.forEach((x, sku) => {
    const k = skuInfo(sku); if(!k || !matchGS(k) || (pic && k.pic !== pic)) return;
    const pl = k.mainPL || 'Unclassified';
    if(!g.has(pl)) g.set(pl, {pl, pics:{}, c:emptyAgg(), p:emptyAgg(), t:{units:0, gmv:0, ads:0, promo:0}, stock:0, amz:0, y4a:0, inc4:0, skus:[]});
    const e = g.get(pl); addInto(e.c, x.c); addInto(e.p, x.p); ['units','gmv','ads','promo'].forEach(q => e.t[q] += x.t[q] || 0); e.stock += x.stock; e.pics[k.pic] = (e.pics[k.pic] || 0) + 1;
    const inv = invNow(k); e.amz += inv.amz; e.y4a += inv.y4a; e.inc4 += inv.inc4;
    e.skus.push({sku, k, ...x, ...inv, recs: recsFor(k, x.c, x.p, x.t)});
  });
  g.forEach(e => { derive(e.c); derive(e.p); e.pic = Object.entries(e.pics).sort((a, b) => b[1] - a[1])[0]?.[0] || ''; e.ach = e.t.gmv ? e.c.gmv / e.t.gmv : NaN; e.recs = e.skus.flatMap(s => s.recs.filter(r => r.p <= 2).map(r => ({...r, sku:s.sku}))); });
  return [...g.values()].filter(e => e.c.gmv > 0 || e.p.gmv > 0 || e.t.gmv > 0).sort((a, b) => b.c.gmv - a.c.gmv);
}
const autoSt = ach => !isNum(ach) ? ['gray','Không có target'] : ach >= .95 ? ['green','Đạt tiến độ'] : ach >= .8 ? ['amber','Cần chú ý'] : ['red','Chậm tiến độ'];
function reviewOf(ws, pl){ return WR.reviews.find(r => r.week_start === ws && r.main_pl === pl); }
function wrTable(){
  const stats = wrPlStats(); WR.stats = stats;
  if(!WR.pl || !stats.find(s => s.pl === WR.pl)) WR.pl = (stats.find(s => !reviewOf(WR.ws, s.pl) && autoSt(s.ach)[0] !== 'green') || stats[0] || {}).pl || null;
  // columns grouped by what they are measured against: GMV vs target, Ads vs ads budget, Promo vs promo budget
  const pctT = (a, t) => { const v = div(a, t); return isNum(v) ? `<span style="color:${v >= .95 ? 'var(--green)' : v >= .8 ? 'var(--amber)' : 'var(--red)'};font-weight:700">${fP(v, 0)}</span>` : '—'; };
  const pctB = (a, t) => { const v = div(a, t); return isNum(v) ? `<span style="color:${v <= 1 ? 'var(--green)' : v <= 1.15 ? 'var(--amber)' : 'var(--red)'};font-weight:700">${fP(v, 0)}</span>` : '—'; };
  const row = (e) => { const c = e.c, p = e.p, t = e.t || {}; const now = (e.amz || 0) + (e.y4a || 0);
    const cover = (c.units || 0) ? now / c.units : (now > 0 ? Infinity : NaN);
    const snapTip = `Tồn lúc ${WR.data && WR.data.frozen ? 'chốt tuần' : 'tải tuần'}: ${fN(e.stock)} (AMZ + Y4A)`;
    return `<td class="num g1${(e.amz || 0) <= 0 ? ' wr-zero' : ''}" title="${snapTip}">${fN(e.amz || 0)}</td><td class="num" title="${snapTip}">${fN(e.y4a || 0)}</td>
      <td class="num" title="Hàng về (AMZ + Y4A) tuần này + 3 tuần tới">${e.inc4 ? fN(e.inc4) : '—'}</td>
      <td class="num" title="Tồn AMZ + Y4A đủ bán bao nhiêu tuần theo units tuần này"${isNum(cover) && cover < 2 ? ' style="color:var(--red);font-weight:700"' : ''}>${isNum(cover) ? (cover > 99 ? '>99' : cover.toFixed(1)) + 'w' : cover === Infinity ? '∞' : '—'}</td>
      <td class="num g1">${t.gmv ? f$(t.gmv) : '—'}</td><td class="num">${f$(c.gmv)}</td><td class="num">${pctT(c.gmv, t.gmv)}</td><td class="num">${deltaHtml(c.gmv, p.gmv)}</td><td class="num">${fN(c.units)}${t.units ? `<span class="v2-note"> / ${fN(t.units)}</span>` : ''}</td><td class="num">${f$2(div(c.gmv, c.units))}</td>
      <td class="num g1">${t.ads ? f$(t.ads) : '—'}</td><td class="num">${f$(c.ads)}</td><td class="num">${pctB(c.ads, t.ads)}</td><td class="num">${fP(div(c.ads, c.ads_gmv), 0)}</td><td class="num">${fP(div(c.ads, c.gmv))}</td>
      <td class="num g1">${t.promo ? f$(t.promo) : '—'}</td><td class="num">${f$(c.promo)}</td><td class="num">${pctB(c.promo, t.promo)}</td>
      <td class="num g1">${fP(div(c.ads + c.promo, c.gmv))}${t.gmv ? `<span class="v2-note"> / ${fP(div((t.ads || 0) + (t.promo || 0), t.gmv))}</span>` : ''}</td>
      <td class="num g1">${fN(c.glance_views)} ${deltaHtml(c.glance_views, p.glance_views)}</td><td class="num">${fP(div(c.units, c.glance_views), 1)}</td>`; };
  const G = (label, n, tip) => `<th colspan="${n}" class="grp" title="${tip}">${label}</th>`;
  $('#wrTable').innerHTML = `<thead><tr class="grp-row"><th colspan="3"></th>${G('Tồn kho (hiện tại)', 4, '')}${G('GMV · so với target tuần', 6, '')}${G('Ads · so với budget tuần', 5, '')}${G('Promo · so với budget tuần', 3, '')}${G('MKT', 1, '')}${G('Traffic', 2, '')}<th colspan="2"></th></tr>
    <tr><th>Group / SKU</th><th>Diễn giải</th><th>Tự động</th>
      <th class="num g1">Tồn AMZ</th><th class="num">Tồn Y4A</th><th class="num">Về 4W</th><th class="num">Cover</th>
      <th class="num g1">Target</th><th class="num">GMV</th><th class="num">% target</th><th class="num">WoW</th><th class="num">Units / target</th><th class="num">ASP</th>
      <th class="num g1">Budget</th><th class="num">Ads</th><th class="num">% budget</th><th class="num">ACOS</th><th class="num">TACOS</th>
      <th class="num g1">Budget</th><th class="num">Promo</th><th class="num">% budget</th>
      <th class="num g1" title="(Ads + Promo) / GMV · sau dấu / là target">%MKT/GMV</th>
      <th class="num g1">Glance views</th><th class="num">CR</th><th>Khuyến nghị</th><th>PIC</th></tr></thead><tbody>` +
    stats.map(e => { const rv = reviewOf(WR.ws, e.pl); const st = autoSt(e.ach); const open = WR.open.has(e.pl);
      const note = rv ? `<span class="badge ${rv.is_late ? 'amber' : 'green'}">${rv.is_late ? 'Late' : 'Đã nhập'}</span>` : (st[0] === 'green' ? '<span class="badge gray">Không bắt buộc</span>' : '<span class="badge red">Thiếu</span>');
      const head = `<tr class="clickable${e.pl === WR.pl ? ' sel' : ''}" data-pl="${esc(e.pl)}"><td style="white-space:normal;min-width:170px"><span class="wr-tog" data-pl="${esc(e.pl)}" style="cursor:pointer;display:inline-block;width:14px">${open ? '▾' : '▸'}</span><b>${esc(e.pl)}</b> <span class="v2-note">${e.skus.length} SKU</span></td><td>${note}</td><td><span class="badge ${st[0]}">${st[1]}</span></td>${row(e)}<td>${e.recs.slice(0, 3).map(r => recChip(r)).join('')}${e.recs.length > 3 ? `<span class="v2-note">+${e.recs.length - 3}</span>` : ''}</td><td>${esc(e.pic)}</td></tr>`;
      const subs = open ? e.skus.sort((a, b) => b.c.gmv - a.c.gmv).map(s => `<tr class="sub"><td style="white-space:normal">${s.k.asin ? `<a href="https://www.amazon.com/dp/${encodeURIComponent(s.k.asin)}" target="_blank" rel="noopener noreferrer"><b>${esc(s.sku)}</b></a>` : `<b>${esc(s.sku)}</b>`} <span class="v2-note">${esc((s.k.productName || '').slice(0, 42))}</span></td><td></td><td></td>${row({c:s.c, p:s.p, t:s.t, stock:s.stock, amz:s.amz, y4a:s.y4a, inc4:s.inc4})}<td>${s.recs.map(r => recChip(r)).join('') || '<span class="v2-note">—</span>'}</td><td></td></tr>`).join('') : '';
      return head + subs; }).join('') + '</tbody>';
  $$('#wrTable .wr-tog').forEach(t => t.onclick = ev => { ev.stopPropagation(); const pl = t.dataset.pl; WR.open.has(pl) ? WR.open.delete(pl) : WR.open.add(pl); wrTable(); });
  $$('#wrTable tr.clickable').forEach(tr => tr.onclick = () => { WR.pl = tr.dataset.pl; wrTable(); wrEditor(); });
}
function wrEditor(){
  const el = $('#wrEditor'); const e = (WR.stats || []).find(s => s.pl === WR.pl);
  if(!e){ el.innerHTML = '<span class="v2-note">Chọn một group bên trái.</span>'; return; }
  const rv = reviewOf(WR.ws, e.pl) || {};
  const owners = [...new Set(ROWS.map(r => r.pic).filter(Boolean))].sort();
  el.innerHTML = `<h3 style="margin:0 0 8px">${esc(e.pl)}</h3>
    <div style="display:flex;gap:8px;margin-bottom:8px"><div style="flex:1"><label class="lbl2" for="edSt">Trạng thái</label><select id="edSt">${['Đạt tiến độ','Cần chú ý','Chậm tiến độ'].map(s => `<option ${((rv.status || autoSt(e.ach)[1]) === s) ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div style="flex:1"><label class="lbl2" for="edOw">Owner</label><select id="edOw">${[...new Set([...PIC_LIST, ...owners])].map(o => `<option ${((rv.owner || $('#wrPic').value || e.pic) === o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div></div>
    <label class="lbl2" for="edIs">Vấn đề / Follow-up (mỗi ý một dòng)</label><textarea id="edIs" placeholder="VD: 5SU6 OOS, hàng về giữa tháng&#10;D5XI mất badge Best Deal">${esc(rv.issue_text || '')}</textarea>
    <label class="lbl2" for="edAc" style="margin-top:6px;display:block">Hành động tiếp theo (ghi “dd/mm:” để đặt deadline)</label><textarea id="edAc" placeholder="VD: 02/10: Kiện case long shipping cho 4M82&#10;Push ads vào SKU còn stock">${esc(rv.action_text || '')}</textarea>
    <div class="lbl2" style="margin-top:6px">Hệ thống tự bóc tách</div><div class="parsed" id="edParsed"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn primary" id="edSave" type="button">Lưu diễn giải</button><button class="btn" id="edAI" type="button">Hỏi AI cho group này</button><span class="v2-note" id="edVer">${rv.id ? 'Lần lưu cuối ' + new Date(rv.updated_at).toLocaleString('vi-VN') + (rv.is_late ? ' · Late' : '') : 'Chưa có diễn giải tuần này.'}</span></div>
    <div class="lbl2" style="margin-top:10px">Khuyến nghị theo rule (${e.recs.length})</div>
    <ul style="margin:4px 0 0;padding-left:18px;font-size:12px;max-height:190px;overflow:auto">${e.recs.slice(0, 12).map(r => `<li><b>${esc(r.sku)}</b>: ${esc(r.text)}</li>`).join('') || '<li class="v2-note">Không có tín hiệu ưu tiên cao/TB.</li>'}</ul>
    <div class="ai-box" id="edAIbox" hidden></div>`;
  const parsed = () => { const iss = parseIssues($('#edIs').value), acts = parseActions($('#edAc').value, WR.ws);
    $('#edParsed').innerHTML = (iss.length || acts.length) ? iss.map(i => `<div class="it"><span>${i.codes.map(c => `<span class="codeb ${c}">${c}</span>`).join(' ')}</span><span>${esc(i.text)}</span><span class="meta">${i.skus.map(s => `<span class="skutag">${esc(s)}</span>`).join(' ')}</span></div>`).join('') + acts.map(a => `<div class="it"><span class="badge gray">Action</span><span>${esc(a.text)}</span><span class="meta">hạn ${dm(a.due)}${a.dated ? '' : ' (mặc định)'}</span></div>`).join('') : '<span class="v2-note">Gõ vào hai ô trên, phần tách issue/action sẽ hiện ở đây.</span>'; };
  $('#edIs').oninput = parsed; $('#edAc').oninput = parsed; parsed();
  $('#edSave').onclick = async () => {
    const issue = $('#edIs').value.trim(), action = $('#edAc').value.trim();
    if(!issue && !action){ toast('Nhập ít nhất một vấn đề hoặc hành động'); return; }
    const btn = $('#edSave'); btn.disabled = true; btn.textContent = 'Đang lưu…';
    try {
      // make sure the week row exists (due time) before saving so the Late flag is right
      try { const {data: n} = await sb.rpc('freeze_review_week', {p_week_start: WR.ws}); if(n){ WR.tw = null; wrTargets().catch(e => console.warn(e)); } } catch(_){ }
      const {data, error} = await sb.from('weekly_reviews').upsert({week_start: WR.ws, main_pl: e.pl, owner: $('#edOw').value, status: $('#edSt').value, issue_text: issue, action_text: action}, {onConflict: 'week_start,main_pl'}).select().single();
      if(error) throw error;
      const acts = parseActions(action, WR.ws);
      const old = WR.actions.filter(a => a.review_id === data.id);
      const keepDone = new Set(old.filter(a => a.status === 'Done').map(a => a.text));
      await sb.from('review_actions').delete().eq('review_id', data.id);
      if(acts.length){ const {error: e2} = await sb.from('review_actions').insert(acts.map(a => ({review_id: data.id, week_start: WR.ws, main_pl: e.pl, owner: $('#edOw').value, text: a.text, due_date: a.due, due_from_text: a.dated, skus: a.skus, status: keepDone.has(a.text) ? 'Done' : 'Open'}))); if(e2) throw e2; }
      toast(data.is_late ? 'Đã lưu · gắn nhãn Late (sau hạn)' : 'Đã lưu diễn giải');
      WR.reviews = await selectAll('weekly_reviews', q => q.gte('week_start', addDaysIso(WR.weeks[WR.weeks.length - 1], -56)));
      await reloadActions();
      try { WR.versions = await selectAll('weekly_review_versions', q => q.eq('week_start', WR.ws)); } catch(_){ }
      V2.state.notes = WR.reviews; wrTable(); wrPlSelect(); wrEditor(); wrHub(); wrPanels();
    } catch(err){ toast('Không lưu được: ' + (err.message || err)); btn.disabled = false; btn.textContent = 'Lưu diễn giải'; }
  };
  $('#edAI').onclick = async () => { await askAI('main_pl', e.pl + ' · ' + WR.ws, {week: {start: WR.ws, end: weekEnd(WR.ws), frozen: !!WR.data.frozen}, main_pl: e.pl, pic: e.pic,
    totals: {current: pick(e.c), previous_week: pick(e.p), target_week: e.t, stock: e.stock},
    skus: e.skus.sort((a, b) => b.c.gmv - a.c.gmv).slice(0, 25).map(s => ({sku: s.sku, name: s.k.productName, rrp: s.k.rrp, current: pick(derive(addInto(emptyAgg(), s.c))), previous_week: pick(derive(addInto(emptyAgg(), s.p))), target_week: s.t, stock: s.stock, rule_recommendations: s.recs.map(r => r.text)})),
    pic_notes: {issues: $('#edIs').value, actions: $('#edAc').value}}, $('#edAIbox'));
    try { WR.ai = (await selectAll('ai_recommendations', q => q.eq('scope', 'main_pl').gte('as_of', WR.ws))).filter(a => String(a.scope_key).includes(' · ' + WR.ws)); } catch(_){ }
    wrPanels(); };
}
function wrHub(){
  const today = todayISO();
  const issues = WR.reviews.flatMap(r => parseIssues(r.issue_text).map(i => ({...i, ws: r.week_start, pl: r.main_pl})));
  const stats = WR.stats || [];
  const need = stats.filter(s => autoSt(s.ach)[0] !== 'green' && autoSt(s.ach)[0] !== 'gray');
  const done = need.filter(s => reviewOf(WR.ws, s.pl)).length;
  const open = WR.actions.filter(a => a.status === 'Open'), overdue = open.filter(a => a.due_date < today);
  const wk = issues.filter(i => i.ws === WR.ws); const cc = {}; wk.forEach(i => i.codes.forEach(c => cc[c] = (cc[c] || 0) + 1));
  const top = Object.entries(cc).filter(([c]) => c !== 'Others').sort((a, b) => b[1] - a[1])[0] || Object.entries(cc).sort((a, b) => b[1] - a[1])[0];
  $('#wrHubTiles').innerHTML = [['Group cần diễn giải', `${done}/${need.length}`, need.length && done < need.length ? '<span class="dl down">còn thiếu</span>' : '<span class="dl up">đủ</span>'], ['Issue tuần này', fmtInt(wk.length), ''], ['Mã nổi bật', top ? top[0] : '—', top ? top[1] + ' lần' : ''], ['Action đang mở', fmtInt(open.length), ''], ['Quá hạn', fmtInt(overdue.length), overdue.length ? '<span class="dl down">cần xử lý</span>' : '<span class="dl up">0</span>']]
    .map(([k, v, d]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join('');
  const weeks = [...WR.weeks].reverse().slice(-8);
  draw('wrIssuePlot', CODES.map((c, i) => ({type:'bar', name:c, x:weeks.map(w => 'W' + weekNo(w)), y:weeks.map(w => issues.filter(x => x.ws === w && x.codes.includes(c)).length), marker:{color:CAT5[i], line:{color:'#fff', width:2}}, hovertemplate:`%{x} · ${c}: %{y}<extra></extra>`})),
    lay({barmode:'stack', bargap:.45, yaxis:ax({title:{text:'Số issue', font:{size:11, color:PAL.muted}}, rangemode:'tozero'}), margin:{l:48, r:8, t:6, b:52}, legend:{orientation:'h', y:-.22, x:0, font:{size:11, color:PAL.muted}}}));
  const rec = new Map();
  issues.forEach(i => i.codes.forEach(c => { const k = i.pl + '|' + c; if(!rec.has(k)) rec.set(k, {pl:i.pl, c, weeks:new Set(), last:'', lastWs:''}); const r = rec.get(k); r.weeks.add(i.ws); if(i.ws >= r.lastWs){ r.lastWs = i.ws; r.last = i.text; } }));
  const rr = [...rec.values()].filter(r => r.weeks.size >= 2).sort((a, b) => b.weeks.size - a.weeks.size);
  $('#wrRecur').innerHTML = '<thead><tr><th>Group</th><th>Mã</th><th class="num">Số tuần</th><th>Ghi chú gần nhất</th></tr></thead><tbody>' + (rr.length ? rr.map(r => `<tr><td>${esc(r.pl)}</td><td><span class="codeb ${r.c}">${r.c}</span></td><td class="num">${r.weeks.size}</td><td style="white-space:normal;min-width:220px">${esc(r.last)}</td></tr>`).join('') : '<tr><td colspan="4" class="v2-note">Chưa có vấn đề lặp lại.</td></tr>') + '</tbody>';
  renderBoard(today, open, overdue);
}


// Product line picker (follows the PIC filter) -----------------------------
function wrPlSelect(){
  const sel = $('#wrPlSel'); if(!sel) return;
  const stats = WR.stats || [];
  sel.innerHTML = stats.map(e => { const rv = reviewOf(WR.ws, e.pl); const st = autoSt(e.ach)[0];
    const tag = rv ? '✓' : (st === 'green' || st === 'gray') ? '·' : '✗';
    return `<option value="${esc(e.pl)}">${tag} ${esc(e.pl)}${e.pic ? ' — ' + esc(e.pic) : ''}</option>`; }).join('') || '<option value="">(không có group)</option>';
  if(WR.pl) sel.value = WR.pl;
}

// Log + summary + full text + issue / action tracking ----------------------
const wrNorm = t => String(t || '').toLowerCase().replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
function wrPanels(){
  if(!$('#wrLogSum')) return;
  const ws = WR.ws, pic = $('#wrPic').value;
  const all = wrPlStats('');
  const plPic = new Map(all.map(e => [e.pl, e.pic]));
  const weekRv = WR.reviews.filter(r => r.week_start === ws);
  const ownerOf = r => r.owner || plPic.get(r.main_pl) || 'Chưa gán';
  const vers = (WR.versions || []).map(v => { const r = weekRv.find(x => x.id === v.review_id) || {}; return {...v, pl: v.main_pl || r.main_pl, who: v.owner || ownerOf(r)}; }).sort((a, b) => a.saved_at.localeCompare(b.saved_at));
  const firstOf = new Map(), cntOf = new Map();
  vers.forEach(v => { if(!firstOf.has(v.review_id)) firstOf.set(v.review_id, v.saved_at); cntOf.set(v.review_id, (cntOf.get(v.review_id) || 0) + 1); });
  const first = r => firstOf.get(r.id) || r.updated_at;
  const need = e => { const st = autoSt(e.ach)[0]; return st !== 'green' && st !== 'gray'; };
  const due = dueOf(ws), now = new Date();
  $('#wrLogHint').innerHTML = `Hạn ${fdow(due)} ${now > due ? '<span class="badge red">đã qua hạn</span>' : '<span class="badge amber">còn ' + Math.max(0, Math.ceil((due - now) / 36e5)) + ' giờ</span>'}` + tipI('“Bắt buộc” = group chưa đạt tiến độ target tuần.<br>Bấm một dòng để lọc theo PIC đó.');
  // summary per PIC
  const pics = [...new Set([...PIC_LIST, ...all.map(e => e.pic), ...weekRv.map(ownerOf)].filter(p => p && p !== 'Unassigned'))].sort();
  const sum = pics.map(p => {
    const groups = all.filter(e => e.pic === p), req = groups.filter(need);
    const rvs = weekRv.filter(r => ownerOf(r) === p);
    const t = rvs.map(r => timingOf(first(r), ws)[1]);
    const miss = req.filter(e => !reviewOf(ws, e.pl));
    const times = rvs.map(r => first(r)).sort(), lasts = rvs.map(r => r.updated_at).sort();
    return {p, groups: groups.length, req: req.length, done: rvs.length, early: t.filter(x => x === 'Nhập sớm').length, ontime: t.filter(x => x === 'Đúng hạn').length, late: t.filter(x => x === 'Trễ').length, miss, first: times[0], last: lasts[lasts.length - 1], edits: rvs.reduce((a, r) => a + Math.max(0, (cntOf.get(r.id) || 1) - 1), 0)};
  }).filter(x => x.groups || x.done);
  $('#wrLogSum').innerHTML = `<thead><tr><th>PIC</th><th class="num">Group phụ trách</th><th class="num">Bắt buộc</th><th class="num">Đã nhập</th><th class="num">Nhập sớm</th><th class="num">Đúng hạn</th><th class="num">Trễ</th><th>Chưa nhập (bắt buộc)</th><th>Lưu lần đầu</th><th>Lưu gần nhất</th><th class="num">Số lần sửa</th></tr></thead><tbody>` +
    sum.map(x => `<tr class="clickable${x.p === pic ? ' sel' : ''}" data-pic="${esc(x.p)}"><td><b>${esc(x.p)}</b></td><td class="num">${x.groups}</td><td class="num">${x.req}</td><td class="num">${x.done}</td><td class="num">${x.early || ''}</td><td class="num">${x.ontime || ''}</td><td class="num" style="${x.late ? 'color:var(--red);font-weight:800' : ''}">${x.late || ''}</td>
      <td style="white-space:normal;min-width:180px">${x.miss.length ? x.miss.map(e => `<span class="badge ${now > due ? 'red' : 'amber'}" style="margin:1px">${esc(e.pl)}</span>`).join(' ') : (x.req ? '<span class="badge green">đủ</span>' : '<span class="v2-note">—</span>')}</td>
      <td>${x.first ? fdow(new Date(x.first)) : '—'}</td><td>${x.last ? fdow(new Date(x.last)) : '—'}</td><td class="num">${x.edits || ''}</td></tr>`).join('') + '</tbody>';
  $$('#wrLogSum tr.clickable').forEach(tr => tr.onclick = () => { const v = tr.dataset.pic; $('#wrPic').value = $('#wrPic').value === v ? '' : v; $('#wrPic').onchange(); });
  // per-save log
  const seen = new Set();
  const log = vers.map(v => { const isNew = !seen.has(v.review_id); seen.add(v.review_id); return {...v, isNew}; }).filter(v => !pic || v.who === pic).reverse();
  $('#wrLog').innerHTML = '<thead><tr><th>Thời gian lưu</th><th>PIC</th><th>Group</th><th>Loại</th><th>So với hạn</th><th>Tóm tắt</th></tr></thead><tbody>' +
    (log.map(v => { const tm = timingOf(v.saved_at, ws); const iss = parseIssues(v.issue_text), acts = parseActions(v.action_text, ws);
      return `<tr><td>${fdow(new Date(v.saved_at))}</td><td>${esc(v.who)}</td><td>${esc(v.pl || '')}</td><td>${v.isNew ? '<span class="badge green">Tạo mới</span>' : '<span class="badge gray">Cập nhật</span>'}</td><td><span class="badge ${tm[0]}">${tm[1]}</span></td>
        <td style="white-space:normal;min-width:260px">${iss.length} issue · ${acts.length} action${iss[0] ? ' — ' + esc(iss[0].text.slice(0, 110)) : ''}</td></tr>`; }).join('') || '<tr><td colspan="6" class="v2-note">Chưa có lần lưu nào trong tuần này' + (pic ? ' của ' + esc(pic) : '') + '.</td></tr>') + '</tbody>';
  // full text of what PICs entered
  const scope = (WR.stats || []);
  const blocks = scope.map(e => ({e, rv: reviewOf(ws, e.pl)})).filter(x => x.rv || need(x.e));
  $('#wrFull').innerHTML = blocks.length ? blocks.map(({e, rv}) => {
    if(!rv) return `<div class="rv-full miss"><div class="rv-h"><b>${esc(e.pl)}</b><span>${esc(e.pic)}</span><span class="badge ${now > due ? 'red' : 'amber'}">Chưa nhập</span><button class="btn small" type="button" data-edit="${esc(e.pl)}">Nhập</button></div></div>`;
    const tm = timingOf(first(rv), ws);
    return `<div class="rv-full"><div class="rv-h"><b>${esc(e.pl)}</b><span>${esc(ownerOf(rv))}</span><span class="badge ${rv.status === 'Đạt tiến độ' ? 'green' : rv.status === 'Chậm tiến độ' ? 'red' : 'amber'}">${esc(rv.status || '')}</span><span class="badge ${tm[0]}">${tm[1]}</span>${rv.is_late ? '<span class="badge red">Late</span>' : ''}
        <span class="v2-note">lưu đầu ${fdow(new Date(first(rv)))} · gần nhất ${fdow(new Date(rv.updated_at))} · ${cntOf.get(rv.id) || 1} lần lưu</span><button class="btn small" type="button" data-edit="${esc(e.pl)}">Sửa</button></div>
      <div class="rv-cols"><div><div class="lbl2">Vấn đề / Follow-up</div><div class="rv-tx">${esc(rv.issue_text || '—')}</div></div><div><div class="lbl2">Hành động tiếp theo</div><div class="rv-tx">${esc(rv.action_text || '—')}</div></div></div></div>`;
  }).join('') : '<span class="v2-note">Chưa có nội dung cho bộ lọc này.</span>';
  $$('#wrFull [data-edit]').forEach(b => b.onclick = () => { WR.pl = b.dataset.edit; wrTable(); wrPlSelect(); wrEditor(); $('#wrEditor').scrollIntoView({behavior:'smooth', block:'start'}); });
  // issues by code
  const rvScope = weekRv.filter(r => !pic || ownerOf(r) === pic);
  const issues = rvScope.flatMap(r => parseIssues(r.issue_text).map(i => ({...i, pl: r.main_pl, who: ownerOf(r)})));
  $('#wrIssueBreak').innerHTML = `<div class="lbl2" style="margin-bottom:4px">Issue theo mã (${issues.length})</div>` + (issues.length ? CODES.map(c => { const list = issues.filter(i => i.codes.includes(c)); if(!list.length) return '';
    return `<details open class="rs-grp" style="margin-bottom:6px"><summary style="cursor:pointer;font-weight:800"><span class="codeb ${c}">${c}</span> ${list.length} issue</summary><ul style="margin:4px 0 0;padding-left:18px;font-size:12.3px">${list.map(i => `<li style="margin-bottom:3px"><b>${esc(i.pl)}</b> <span class="v2-note">${esc(i.who)}</span>: ${esc(i.text)} ${i.skus.map(k => `<span class="skutag">${esc(k)}</span>`).join(' ')}</li>`).join('')}</ul></details>`; }).join('') : '<span class="v2-note">Chưa có issue nào được nhập.</span>');
  // actions: PIC-proposed + AI-proposed
  const acts = (WR.actions || []).filter(a => a.week_start === ws && (!pic || a.owner === pic || plPic.get(a.main_pl) === pic));
  const have = new Set((WR.actions || []).map(a => wrNorm(a.text)));
  const latestAi = new Map();
  (WR.ai || []).forEach(a => { const pl = String(a.scope_key).split(' · ')[0]; const cur = latestAi.get(pl); if(!cur || a.created_at > cur.created_at) latestAi.set(pl, a); });
  const aiRows = [];
  latestAi.forEach((a, pl) => { if(pic && plPic.get(pl) !== pic) return;
    String(a.answer || '').split('\n').map(l => l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.+)$/)).filter(Boolean).map(m => m[1].replace(/\*\*/g, '').trim()).filter(t => t.length > 8)
      .slice(0, 8).forEach(t => aiRows.push({pl, text: t, at: a.created_at, exists: have.has(wrNorm(t))})); });
  const stB = a => a.status === 'Done' ? `<span class="badge green">Xong${a.done_by ? ' · ' + esc(a.done_by) : ''}</span>` : a.due_date < todayISO() ? '<span class="badge red">Quá hạn</span>' : '<span class="badge amber">Đang mở</span>';
  $('#wrActTrack').innerHTML = `<div class="lbl2" style="margin-bottom:4px">Action đề xuất (${acts.length} đã tạo · ${aiRows.filter(r => !r.exists).length} đề xuất AI chưa tạo)</div>
    <div class="tablewrap" style="max-height:460px"><table><thead><tr><th>Group</th><th>Nguồn</th><th>Action</th><th>Owner</th><th>Hạn</th><th>Trạng thái</th></tr></thead><tbody>` +
    acts.map(a => `<tr><td>${esc(a.main_pl)}</td><td>${a.created_by === 'AI' ? '<span class="badge gray">AI</span>' : a.review_id ? 'PIC' : 'Tạo tay'}</td><td style="white-space:normal;min-width:200px">${esc(a.text)}</td><td>${esc(a.owner || '')}</td><td>${dm(a.due_date)}</td><td>${stB(a)}</td></tr>`).join('') +
    aiRows.filter(r => !r.exists).map((r, i) => `<tr style="background:#FFF8F1"><td>${esc(r.pl)}</td><td><span class="badge amber">AI đề xuất</span></td><td style="white-space:normal;min-width:200px">${esc(r.text)}</td><td>${esc(plPic.get(r.pl) || '')}</td><td>—</td><td><button class="btn small" type="button" data-aiact="${i}">＋ Action</button></td></tr>`).join('') +
    ((acts.length || aiRows.length) ? '' : '<tr><td colspan="6" class="v2-note">Chưa có action.</td></tr>') + '</tbody></table></div>';
  const pending = aiRows.filter(r => !r.exists);
  $$('#wrActTrack [data-aiact]').forEach(b => b.onclick = async () => { const r = pending[+b.dataset.aiact]; b.disabled = true;
    const {error} = await sb.from('review_actions').insert({review_id: null, week_start: ws, main_pl: r.pl, owner: plPic.get(r.pl) || null, text: r.text.slice(0, 500), due_date: addDaysIso(ws, 13), status: 'Open', created_by: 'AI',
      skus: [...new Set((r.text.match(/\b[A-Z0-9]{4}\b/g) || []).filter(x => /[A-Z]/.test(x) && !SKU_STOP.has(x)))]});
    if(error){ toast('Không tạo được: ' + error.message); b.disabled = false; return; }
    toast('Đã đưa vào Action tracker'); await reloadActions(); wrHub(); wrPanels(); });
}

// Action tracker ---------------------------------------------------------
const PIC_LIST = ['Anh Trình', 'An Trịnh', 'Thư Lâm', 'Như Bùi', 'Nhi Diệp', 'Khang Trương'];
V2.PIC_LIST = PIC_LIST;
const fdt = iso => { if(!iso) return ''; const d = new Date(iso); return String(d.getDate()).padStart(2,'0') + '/' + String(d.getMonth()+1).padStart(2,'0') + ' ' + String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0'); };
function picOptions(sel){ const names = [...new Set([...PIC_LIST, ...ROWS.map(r => r.pic).filter(p => p && p !== 'Unassigned')])]; return names.map(n => `<option ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join(''); }
function renderBoard(today, open, overdue){
  const logsBy = new Map(); (WR.logs || []).forEach(l => { const a = logsBy.get(l.action_id) || []; a.push(l); logsBy.set(l.action_id, a); });
  const card = a => { const logs = (logsBy.get(a.id) || []).sort((x, y) => y.created_at.localeCompare(x.created_at)); const done = a.status === 'Done';
    return `<div class="act" data-card="${a.id}"><div>${esc(a.text)}</div>
      <div class="foot"><span>${esc(a.main_pl)}</span><span>· ${esc(a.owner || '')}</span><span>· hạn ${dm(a.due_date)}</span>${(a.skus || []).map(x => `<span class="skutag">${esc(x)}</span>`).join('')}${a.review_id ? '' : '<span class="badge gray">tạo tay</span>'}</div>
      ${done ? `<div style="margin-top:4px;font-size:11.5px;color:var(--green);font-weight:700">✓ ${esc(a.done_by || '')} · ${fdt(a.done_at)}${a.done_note ? ` <span style="color:var(--ink);font-weight:500">— ${esc(a.done_note)}</span>` : ''}</div>` : ''}
      ${logs.length ? `<div style="margin-top:4px;border-left:2px solid var(--line);padding-left:7px;font-size:11.3px;color:var(--muted)">${logs.slice(0, 3).map(l => `<div><b>${esc(l.pic || '')}</b> ${fdt(l.created_at)}: ${esc(l.note || l.status || '')}</div>`).join('')}${logs.length > 3 ? `<div>+${logs.length - 3} cập nhật cũ hơn</div>` : ''}</div>` : ''}
      <div class="foot" style="margin-top:5px">${done ? `<button class="btn small" type="button" data-act="reopen">Mở lại</button>` : `<button class="btn small" type="button" data-act="log">Cập nhật</button><button class="btn small primary" type="button" data-act="done">Xong</button>`}</div>
      <div class="actform" hidden></div></div>`; };
  const col = (title, list, cls) => `<div class="bcol"><h4><span>${title}</span><span class="badge ${cls}">${list.length}</span></h4>${list.slice(0, 40).map(card).join('') || '<span class="v2-note">Trống</span>'}${list.length > 40 ? `<span class="v2-note">+${list.length - 40} action khác</span>` : ''}</div>`;
  const doneList = WR.actions.filter(a => a.status === 'Done').sort((a, b) => String(b.done_at || '').localeCompare(String(a.done_at || '')));
  const mpls = [...new Set(ROWS.map(r => r.mainPL).filter(Boolean))].sort();
  $('#wrBoard').innerHTML = `<div style="grid-column:1/-1;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn primary small" type="button" id="newActBtn">＋ Tạo action mới</button></div>
    <div id="newActForm" class="entry-form" style="grid-column:1/-1;margin:0" hidden>
      <div class="row"><div class="fld" style="flex:1;min-width:160px"><label for="naPl">Product group</label><select id="naPl">${mpls.map(m => `<option>${esc(m)}</option>`).join('')}</select></div>
        <div class="fld" style="width:170px"><label for="naOwner">Owner</label><select id="naOwner">${picOptions('')}</select></div>
        <div class="fld" style="width:150px"><label for="naDue">Deadline</label><input type="date" id="naDue" value="${addDaysIso(today, 7)}"></div>
        <div class="fld" style="width:160px"><label for="naSku">SKU (cách nhau dấu phẩy)</label><input type="text" id="naSku" placeholder="D5XI, DXD3"></div></div>
      <div class="row"><div class="fld" style="flex:1"><label for="naText">Nội dung action</label><textarea id="naText" placeholder="VD: Kiện case block zipcode cho 5SU6"></textarea></div></div>
      <button class="btn primary" type="button" id="naSave">Lưu action</button> <button class="btn" type="button" id="naCancel">Hủy</button></div>` +
    col('Quá hạn', overdue, 'red') + col('Đang mở', open.filter(a => a.due_date >= today), 'amber') + col('Hoàn thành', doneList, 'green');
  $('#newActBtn').onclick = () => { $('#newActForm').hidden = !$('#newActForm').hidden; };
  $('#naCancel').onclick = () => { $('#newActForm').hidden = true; };
  $('#naSave').onclick = async () => {
    const text = $('#naText').value.trim(); if(!text){ toast('Nhập nội dung action'); return; }
    const skus = $('#naSku').value.split(/[,\s]+/).map(x => x.trim().toUpperCase()).filter(Boolean);
    const row = {week_start: WR.ws, main_pl: $('#naPl').value, owner: $('#naOwner').value, text, due_date: $('#naDue').value || addDaysIso(today, 7), due_from_text: true, skus, status: 'Open', created_by: $('#naOwner').value};
    const {error} = await sb.from('review_actions').insert(row);
    if(error){ toast('Không lưu được: ' + error.message); return; }
    toast('Đã tạo action'); await reloadActions(); wrHub();
  };
  $$('#wrBoard [data-card]').forEach(cardEl => {
    const id = +cardEl.dataset.card, a = WR.actions.find(x => x.id === id), form = cardEl.querySelector('.actform');
    cardEl.querySelectorAll('[data-act]').forEach(btn => btn.onclick = async () => {
      const kind = btn.dataset.act;
      if(kind === 'reopen'){ const {error} = await sb.from('review_actions').update({status:'Open', done_at:null, done_by:null, done_note:null}).eq('id', id); if(error){ toast(error.message); return; }
        await sb.from('review_action_logs').insert({action_id:id, pic:a.done_by || a.owner, status:'Open', note:'Mở lại action'}); await reloadActions(); wrHub(); return; }
      form.hidden = false;
      form.innerHTML = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"><select class="ap" style="border:1px solid var(--line);border-radius:7px;padding:5px 8px;font-size:11.5px">${picOptions(a.owner)}</select>
        <textarea class="an" placeholder="${kind === 'done' ? 'Kết quả / ghi chú khi hoàn thành' : 'Cập nhật tiến độ'}" style="flex:1;min-width:160px;min-height:44px;border:1px solid var(--line);border-radius:7px;padding:5px 8px;font-size:11.5px;font-family:inherit"></textarea></div>
        <div style="display:flex;gap:6px;margin-top:5px"><button class="btn small primary" type="button" data-ok>${kind === 'done' ? 'Xác nhận hoàn thành' : 'Lưu cập nhật'}</button><button class="btn small" type="button" data-x>Hủy</button></div>`;
      form.querySelector('[data-x]').onclick = () => { form.hidden = true; };
      form.querySelector('[data-ok]').onclick = async () => {
        const pic = form.querySelector('.ap').value, note = form.querySelector('.an').value.trim();
        if(kind === 'log' && !note){ toast('Nhập nội dung cập nhật'); return; }
        if(kind === 'done'){ const {error} = await sb.from('review_actions').update({status:'Done', done_at:new Date().toISOString(), done_by:pic, done_note:note || null}).eq('id', id); if(error){ toast(error.message); return; } }
        const {error: e2} = await sb.from('review_action_logs').insert({action_id:id, pic, note: note || (kind === 'done' ? 'Hoàn thành' : ''), status: kind === 'done' ? 'Done' : 'Open'});
        if(e2){ toast(e2.message); return; }
        toast(kind === 'done' ? 'Đã đánh dấu hoàn thành' : 'Đã lưu cập nhật'); await reloadActions(); wrHub();
      };
    });
  });
}
async function reloadActions(){
  try { WR.actions = await selectAll('review_actions', q => q.order('due_date', {ascending:true})); } catch(e){ WR.actions = []; }
  try { WR.logs = await selectAll('review_action_logs', q => q.order('created_at', {ascending:false})); } catch(e){ WR.logs = []; }
}

// =====================================================================
// ADS PERFORMANCE extras
// =====================================================================
let ADSdirty = true;
const AD = { weeks: 12 };
function adsBuild(){
  const host = $('#adsV2'); if(!host || host.dataset.built) return;
  host.dataset.built = '1';
  host.innerHTML = `<div class="section-title">Ads trend & khuyến nghị theo product line</div>
  <div class="card"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><h3 style="margin:0">Ads theo tuần${tipI('Theo bộ lọc PIC / Product Line và ô tìm kiếm chung.<br>ACOS = Ads ÷ Ads GMV · TACOS = Ads ÷ tổng GMV · CTR = click ÷ impression · CR Ads = ads units ÷ click · CR = units ÷ GV.<br>Glance views và CR chỉ có ở các ngày nạp từ file daily.')}</h3>
    <div class="cv-toggle" id="adWeeks"><button class="cv-btn" data-w="8" type="button">8 tuần</button><button class="cv-btn" data-w="12" type="button">12 tuần</button><button class="cv-btn" data-w="26" type="button">26 tuần</button><button class="cv-btn" data-w="52" type="button">52 tuần</button></div></div>
    <div id="adTrend" class="plot xl"></div></div>
  <div class="card"><h3 style="margin:0 0 3px">Khuyến nghị theo product line${tipI('Gợi ý xét theo thứ tự ưu tiên:<br>1. Hết hàng mà vẫn chạy ads.<br>2. Lượt xem trang và CTR giảm cùng lúc với ads (nên kiểm tra campaign).<br>3. Tỷ lệ chuyển đổi (CR) giảm.<br>4. ACOS cao.<br>Lượt xem trang chỉ dùng được khi kỳ đó có file daily.')}</h3><div class="hint" id="adRecHint"></div><div id="adRecs"></div></div>`;
  $('#adWeeks').onclick = e => { const b = e.target.closest('[data-w]'); if(!b) return; AD.weeks = +b.dataset.w; renderAdsV2(); };
}
async function renderAdsV2(){
  adsBuild(); if(!$('#adsV2')) return;
  $$('#adWeeks .cv-btn').forEach(b => b.classList.toggle('active', +b.dataset.w === AD.weeks));
  const rows = adsGetFilteredRows().filter(matchGS);
  const skus = skuParam(rows);
  const mx = V2.state.maxDate || todayISO();
  const lastFullSun = addDaysIso(sundayOf(mx), dowOf(mx) === 6 ? 0 : -7);
  const from = addDaysIso(lastFullSun, -7 * (AD.weeks - 1));
  let tr;
  try { tr = await rpcAll('sales_trend', {p_from: from, p_to: mx, p_grain: 'week', p_skus: skus}); }
  catch(e){ $('#adTrend').innerHTML = missingSchema(e) ? schemaHint : '<div class="notice">Không tải được: ' + esc(e.message || e) + '</div>'; return; }
  const x = tr.map(r => r.period), A = tr.map(r => derive(addInto(emptyAgg(), r)));
  const partial = x.length && addDaysIso(x[x.length - 1], 6) > mx;
  draw('adTrend', [
    ...[['sp_spend','SP'],['sb_spend','SB'],['sd_spend','SD'],['dsp_spend','DSP']].map(([k, l], i) => ({type:'bar', x, y:A.map(a => a[k]), name:l, marker:{color:CAT5[i], line:{color:'#fff', width:1}}, xaxis:'x', yaxis:'y', hovertemplate:`${l}: %{y:$,.0f}<extra></extra>`})),
    {type:'scatter', mode:'lines+markers', x, y:A.map(a => a.acos), name:'ACOS', line:{color:CAT5[0], width:2}, marker:{size:5}, xaxis:'x', yaxis:'y2', hovertemplate:'ACOS %{y:.1%}<extra></extra>'},
    {type:'scatter', mode:'lines+markers', x, y:A.map(a => a.tacos), name:'TACOS', line:{color:CAT5[1], width:2}, marker:{size:5}, xaxis:'x', yaxis:'y2', hovertemplate:'TACOS %{y:.1%}<extra></extra>'},
    {type:'scatter', mode:'lines+markers', x, y:A.map(a => a.ctr), name:'CTR (click/impr.)', line:{color:CAT5[3], width:2}, marker:{size:5}, xaxis:'x', yaxis:'y3', hovertemplate:'CTR %{y:.2%}<extra></extra>'},
    {type:'scatter', mode:'lines+markers', x, y:A.map(a => a.acr), name:'CR Ads (units/click)', line:{color:CAT5[4], width:2}, marker:{size:5}, xaxis:'x', yaxis:'y3', hovertemplate:'CR Ads %{y:.2%}<extra></extra>'},
    {type:'bar', x, y:A.map(a => a.glance_views > 0 ? a.glance_views : null), name:'Glance views', marker:{color:'#A3ACB8'}, xaxis:'x', yaxis:'y4', hovertemplate:'GV %{y:,.0f}<extra></extra>'},
    {type:'scatter', mode:'lines+markers', x, y:A.map(a => a.glance_views > 0 ? a.cr : null), name:'CR (units/GV)', line:{color:CAT5[2], width:2}, marker:{size:5}, xaxis:'x', yaxis:'y5', hovertemplate:'CR %{y:.2%}<extra></extra>'},
  ], lay({barmode:'stack', grid:{rows:5, columns:1, subplots:[['xy'],['xy2'],['xy3'],['xy4'],['xy5']], roworder:'top to bottom'}, xaxis:ax({anchor:'y5', type:'date', tickformat:'%d/%m'}),
    yaxis:ax({domain:[.68, 1], tickprefix:'$', tickformat:'~s', title:{text:'Ads $', font:{size:10.5, color:PAL.muted}}}), yaxis2:ax({domain:[.50, .63], tickformat:'.0%', title:{text:'ACOS/TACOS', font:{size:10.5, color:PAL.muted}}, rangemode:'tozero'}),
    yaxis3:ax({domain:[.32, .45], tickformat:'.1%', title:{text:'CTR · CR Ads', font:{size:10.5, color:PAL.muted}}, rangemode:'tozero'}),
    yaxis4:ax({domain:[.16, .27], tickformat:'~s', title:{text:'GV', font:{size:10.5, color:PAL.muted}}}), yaxis5:ax({domain:[0, .11], tickformat:'.1%', title:{text:'CR', font:{size:10.5, color:PAL.muted}}, rangemode:'tozero'}),
    hovermode:'x unified', margin:{l:62, r:12, t:6, b:52}, legend:{orientation:'h', y:-.08, x:0, font:{size:11, color:PAL.muted}},
    shapes: partial ? [{type:'rect', xref:'x', yref:'paper', x0:addDaysIso(x[x.length - 1], -3), x1:addDaysIso(x[x.length - 1], 3), y0:0, y1:1, fillcolor:'rgba(255,112,0,.06)', line:{width:0}}] : []}));
  // recommendations: the latest 7 days of loaded data vs the 7 days before, per SKU, grouped by Main PL
  const ws = addDaysIso(mx, -6), pws = addDaysIso(mx, -13);
  let curA, prevA;
  try { [curA, prevA] = await Promise.all([rpcAll('sales_by_sku', {p_from: ws, p_to: mx}), rpcAll('sales_by_sku', {p_from: pws, p_to: addDaysIso(mx, -7)})]); }
  catch(e){ $('#adRecs').innerHTML = '<div class="notice">' + esc(e.message || e) + '</div>'; return; }
  const cur = new Map(curA.map(r => [r.sku, r])), prev = new Map(prevA.map(r => [r.sku, r]));
  $('#adRecHint').innerHTML = `${dm(ws)}–${dm(mx)} so với 7 ngày trước (${dm(pws)}–${dm(addDaysIso(mx, -7))})`;
  const byPl = new Map();
  rows.forEach(k => { const c = cur.get(k.sku), p = prev.get(k.sku); if(!c && !p) return;
    const cc = derive(addInto(emptyAgg(), c || {})), pp = derive(addInto(emptyAgg(), p || {}));
    const recs = recsFor(k, cc, pp, null).filter(r => r.p <= 3);
    const e = byPl.get(k.mainPL) || {pl:k.mainPL, c:emptyAgg(), p:emptyAgg(), items:[]}; addInto(e.c, cc); addInto(e.p, pp);
    recs.forEach(r => e.items.push({sku:k.sku, name:k.productName, r, impact: Math.abs((pp.gmv || 0) - (cc.gmv || 0)) + (cc.ads || 0)}));
    byPl.set(k.mainPL, e); });
  const pls = [...byPl.values()].map(e => { derive(e.c); derive(e.p); return e; }).filter(e => e.items.length || e.c.gmv > 0).sort((a, b) => b.c.gmv - a.c.gmv);
  const short = n => { const m = String(n || '').match(/(\d+(?:\.\d+)?\s?(?:lbs?|lb|kg|in|inch|"|pcs))/i); return m ? m[1] : String(n || '').slice(0, 26); };
  $('#adRecs').innerHTML = pls.map(e => `<details ${e.items.some(i => i.r.p === 1) ? 'open' : ''} style="border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin-bottom:8px;background:#fff">
      <summary style="cursor:pointer;font-weight:800;color:var(--navy)">${esc(e.pl)} <span class="v2-note" style="font-weight:600">· GMV ${f$(e.c.gmv)} ${deltaHtml(e.c.gmv, e.p.gmv)} · Ads ${f$(e.c.ads)} · ACOS ${fP(e.c.acos, 0)} · TACOS ${fP(e.c.tacos)} · GV ${deltaHtml(e.c.glance_views, e.p.glance_views)} · ${e.items.length} khuyến nghị</span></summary>
      <ul style="margin:6px 0 4px;padding-left:18px;font-size:12.3px">${e.items.sort((a, b) => a.r.p - b.r.p || b.impact - a.impact).map(i => `<li style="margin-bottom:3px"><span class="rec ${i.r.p === 1 ? 'p1' : i.r.p === 2 ? 'p2' : 'p3'}">${i.r.p === 1 ? 'Cao' : i.r.p === 2 ? 'TB' : 'Thấp'}</span> <b>${esc(i.sku)}</b> <span class="v2-note">(${esc(short(i.name))})</span>: ${esc(i.r.text)}</li>`).join('') || '<li class="v2-note">Không có tín hiệu bất thường.</li>'}</ul>
      <button class="btn small" type="button" data-ai="${esc(e.pl)}">Hỏi AI cho ${esc(e.pl)}</button><div class="ai-box" hidden></div></details>`).join('') || '<span class="v2-note">Không có dữ liệu trong bộ lọc.</span>';
  $$('#adRecs [data-ai]').forEach(b => b.onclick = () => { const e = pls.find(x => x.pl === b.dataset.ai); askAI('main_pl', 'ads · ' + e.pl + ' · ' + ws + '→' + mx, {focus: 'Amazon Ads của product line', period: {current: ws + ' → ' + mx, previous: pws + ' → ' + addDaysIso(mx, -7), data_latest_date: mx}, metric_notes: 'ctr = clicks/impressions; acr = ads_units/clicks (CR ads); cr = units/glance_views chỉ có khi kỳ có glance view (file daily)', main_pl: e.pl, totals: {current_7d: pick(e.c), previous_7d: pick(e.p)}, findings: e.items.map(i => ({sku: i.sku, name: i.name, finding: i.r.text}))}, b.nextElementSibling); });
  ADSdirty = false;
}

// =====================================================================
// MARKET tab: lives in market.js (window.MKT). V2.onTab routes to it below.
// =====================================================================

// =====================================================================
// Tab routing
// =====================================================================
V2.activeTab = 'sales';
// market.js is loaded by market.html only. When the Market tab is opened from another dashboard page
// (in-page switch, dash-shell.js), it is fetched the first time and drawn once it is in.
let MKTload = null;
function loadMarket(){
  if(MKTload) return;
  const v = document.getElementById('view-mk'); if(v && !v.innerHTML.trim()) v.innerHTML = '<div class="v2-note" style="padding:14px 4px">Đang tải tab Market…</div>';
  MKTload = new Promise((ok, fail) => { const s = document.createElement('script'); s.src = 'js/market.js?v=' + (window.DASH_V || Date.now()); s.onload = ok; s.onerror = fail; document.head.appendChild(s); })
    .then(() => { if(V2.activeTab === 'mk' && window.MKT) MKT.render(); },
          () => { MKTload = null; if(v) v.innerHTML = '<div class="notice">Không tải được market.js. Tải lại trang để thử lại.</div>'; });
}
// Update target: target-file.js (the rules) then target-upload.js (window.UPT), fetched the first time the tab opens.
const SCRIPT_V = window.DASH_V || Date.now(), scriptUrl = f => 'js/' + f + '?v=' + SCRIPT_V;
const addScript = f => new Promise((ok, fail) => { const s = document.createElement('script'); s.src = scriptUrl(f); s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
// The scripts of a tab run step by step (a step needs the one before), but all are downloaded at once: step after step over the network cost about 2 s.
// The page of a tab asks for its scripts right here, while the dashboard is still reading its data
const TAB_STEPS = {
  up: [['target-file.js', 'file-steps.js'], ['target-upload.js']],
  sku: [['target-file.js', 'file-steps.js'], ['sku-file.js'], ['sku-list.js']],
  vm: [['vm-list.js', 'event-pick.js', 'target-file.js', 'file-steps.js', 'deal-rules.js', 'deal-actual.js', 'deal-charts.js', 'filter-pick.js'], ['vm-quote.js', 'vm-decide.js', 'vm-budget.js'], ['vm-offer.js', 'vm-final.js'], ['vm-lock.js', 'vm-locked.js'], ['vm-deal.js']],
  plan: [['deal-rules.js', 'deal-actual.js', 'deal-amazon.js', 'deal-calendar.js', 'deal-charts.js', 'event-pick.js', 'vm-list.js', 'filter-pick.js'], ['vm-budget.js', 'vm-quote.js', 'vm-decide.js'], ['vm-offer.js'], ['vm-locked.js'], ['deal-plan.js']]};
const asked = new Set();
function askScripts(tab){
  const also = tab === 'vm' || tab === 'plan' ? ['deal-calc.js'] : [];   // V2.dealCalc() runs it when it is needed
  [...TAB_STEPS[tab].flat(), ...also].forEach(f => { if(asked.has(f)) return; asked.add(f); const l = document.createElement('link'); l.rel = 'preload'; l.as = 'script'; l.href = scriptUrl(f); document.head.appendChild(l); });
}
const loadSteps = tab => { askScripts(tab); return TAB_STEPS[tab].reduce((p, step) => p.then(() => Promise.all(step.map(addScript))), Promise.resolve()); };
{ const t = window.DASH_TAB === 'pic' ? 'sku' : window.DASH_TAB; if(TAB_STEPS[t]) askScripts(t); }
let UPTload = null;
function loadUpTarget(){
  if(UPTload) return;
  const v = document.getElementById('view-up'); if(v) v.innerHTML = '<div class="v2-note" style="padding:14px 4px">Đang tải trang Update target…</div>';
  UPTload = loadSteps('up')
    .then(() => { if(V2.activeTab === 'up') UPT.render(); })
    .catch(e => { console.error(e); UPTload = null; if(v) v.innerHTML = '<div class="notice">Không tải được trang Update target. Tải lại trang để thử lại.</div>'; });
}
// Chỉnh PIC and Chỉnh SKU: target-file.js (reads the file), sku-file.js (the rules), sku-list.js (window.SKUP), the same way.
// Two pages, one script and one section (#view-sku): a change not saved yet stays when going from one to the other
let SKUPload = null;
const isSkuTab = t => t === 'pic' || t === 'sku';
function loadSkuList(){
  if(SKUPload) return;
  const v = document.getElementById('view-sku'); if(v) v.innerHTML = '<div class="v2-note" style="padding:14px 4px">Đang tải…</div>';
  SKUPload = loadSteps('sku').then(() => { if(isSkuTab(V2.activeTab)) SKUP.render(); })
    .catch(e => { console.error(e); SKUPload = null; if(v) v.innerHTML = '<div class="notice">Không tải được trang này. Tải lại trang để thử lại.</div>'; });
}
// VM deal: vm-list.js, vm-quote.js, deal-rules.js and vm-decide.js (the rules; the quote file is read with target-file.js), deal-actual.js (the last deal), deal-charts.js (the ASINs through every step), event-pick.js and filter-pick.js (the filter boxes), then vm-budget.js (the budget of the PL), vm-offer.js (one ASIN), vm-final.js and vm-lock.js (locking the month), vm-locked.js (a deal after the lock) and vm-deal.js (window.VMD), the same way
let VMload = null;
function loadVmDeal(){
  if(VMload) return;
  const v = document.getElementById('view-vm'); if(v) v.innerHTML = '<div class="v2-note" style="padding:14px 4px">Đang tải trang VM deal…</div>';
  VMload = loadSteps('vm').then(() => { if(V2.activeTab === 'vm') VMD.render(); })
    .catch(e => { console.error(e); VMload = null; if(v) v.innerHTML = '<div class="notice">Không tải được trang VM deal. Tải lại trang để thử lại.</div>'; });
}
// Kế hoạch deal: deal-rules.js (the rules), deal-actual.js (sold against planned), deal-amazon.js (badge, coupon, price and BSR on Amazon), event-pick.js and filter-pick.js, then vm-budget.js (the VM deals in the budget) and deal-plan.js (window.DPL), with deal-calendar.js (the calendar), and deal-charts.js (CM3 with and without the deals), the same way.
// The locked VM deals in it are opened and changed with the scripts of VM deal: vm-list.js, vm-quote.js, vm-decide.js, vm-offer.js and vm-locked.js
let DPLload = null;
function loadDealPlan(){
  if(DPLload) return;
  const v = document.getElementById('view-plan'); if(v) v.innerHTML = '<div class="v2-note" style="padding:14px 4px">Đang tải trang Kế hoạch deal…</div>';
  DPLload = loadSteps('plan').then(() => { if(V2.activeTab === 'plan') DPL.render(); })
    .catch(e => { console.error(e); DPLload = null; if(v) v.innerHTML = '<div class="notice">Không tải được trang Kế hoạch deal. Tải lại trang để thử lại.</div>'; });
}
// Deal calculator: a promise of DealCalc (deal-calc.js), fetched on the first call; after a failure the next call tries again
let DEALload = null;
V2.dealCalc = function(){
  if(!DEALload) DEALload = addScript('deal-calc.js').then(() => { if(!window.DealCalc) throw new Error('deal-calc.js'); return window.DealCalc; })
    .catch(e => { console.error(e); DEALload = null; throw new Error('Không tải được bộ tính giá deal (deal-calc.js).'); });
  return DEALload;
};
// After a save on Update target, Chỉnh PIC or Chỉnh SKU: the rows this page loaded are from before it, so the next tab opens as a new page
// instead of switching inside this one (DashNav in dashboard.js). On Back / Forward the address has already changed.
V2.staleData = function(){
  window.DashNav = (tab, push) => {
    if(!DASH_PAGES[tab] || tab === DASH_TAB) return;
    if(push) location.href = DASH_PAGES[tab]; else location.reload();
  };
};
// again: the tab is on screen already and only the quick search changed
V2.onTab = function(tab, again){
  V2.activeTab = tab;
  if(tab === 'up'){ if(window.UPT) UPT.render(); else loadUpTarget(); return; }   // reads its own data, needs no ROWS
  if(isSkuTab(tab)){ if(window.SKUP) SKUP.render(); else loadSkuList(); return; }   // same
  if(tab === 'vm'){ if(window.VMD) VMD.render(again); else loadVmDeal(); return; }   // same
  if(tab === 'plan'){ if(window.DPL) DPL.render(again); else loadDealPlan(); return; }   // same
  if(!ROWS.length) return;
  if(tab === 'perf'){ if(SPdirty || !SPbuilt) renderSP(!SPbuilt); }
  else if(tab === 'wr'){ if(WRdirty || !WRbuilt) renderWR(); }
  else if(tab === 'ads'){ if(ADSdirty) renderAdsV2(); }
  else if(tab === 'mk'){ if(window.MKT) MKT.render(); else loadMarket(); }
  if(window.V3 && V3.onTab) V3.onTab(tab);
  setTimeout(() => $$('#view-' + tab + ' .js-plotly-plot').forEach(p => { try { Plotly.Plots.resize(p); } catch(_){ } }), 60);
};
V2.h = { $, $$, esc, div, isNum, f$, f$2, fN, fP, dm, mLabel, sundayOf, addMonths, daysIn, rpcAll, rpcJson, selectAll, selectPar, missingSchema, draw, lay, ax, PAL, CAT5, divScale, deltaHtml, toast, skuInfo, stockOf, matchGS, derive, emptyAgg, addInto, withCm3, recsFor, pearson, ols, strength, utcMs };
V2.onMonthChange = function(){ SPdirty = true; WRdirty = true; ADSdirty = true; V2.onTab(V2.activeTab); };
V2.onAdsFilter = function(){ ADSdirty = true; if(V2.activeTab === 'ads') renderAdsV2(); };
})();
