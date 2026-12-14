// =====================================================================
// Yes4All Sales Dashboard — v2 modules
// Loaded after the main <script> in index.html and shares its globals
// (sb, ROWS, DATA, COLOR, fmtMoney, fmtInt, addDaysIso, todayISO, ...).
//   · Global quick search (SKU / ASIN / product name) for every tab
//   · Tracking Target extras: DOC inventory value, issue monitor, action labels
//   · Product Performance tab (merged Sales + Product Performance: scope bar,
//     overview, target pace, trends, drivers, SKU triage + detail, inventory
//     vs demand, relationship explorer)
//   · Weekly Review tab (frozen weekly snapshot, PIC notes, knowledge hub,
//     action tracker, rule-based + AI recommendations)
//   · Ads Performance extras (weekly ads charts, product-line recommendations)
//   · Market tab (brand map, variation price ladder, price vs sales)
// =====================================================================
(function(){
'use strict';
const V2 = window.V2 = {};
const GS = window.GS = { sku: null, text: '' };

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

async function rpcAll(name, params){
  const size = 1000; let from = 0, all = [];
  for(;;){
    const {data, error} = await sb.rpc(name, params).range(from, from + size - 1);
    if(error) throw error;
    all = all.concat(data || []);
    if(!data || data.length < size) break;
    from += size;
  }
  return all;
}
async function selectAll(table, build){
  const size = 1000; let from = 0, all = [];
  for(;;){
    let q = sb.from(table).select('*');
    if(build) q = build(q);
    const {data, error} = await q.range(from, from + size - 1);
    if(error) throw error;
    all = all.concat(data || []);
    if(!data || data.length < size) break;
    from += size;
  }
  return all;
}
// selectAll with the pages after the first fetched in parallel (fetchAllRows in index.html).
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
function matchGS(r){
  if(GS.sku) return r.sku === GS.sku;
  if(GS.text){ const q = GS.text.toLowerCase(); return r.sku.toLowerCase().includes(q) || (r.productName || '').toLowerCase().includes(q) || (r.asin || '').toLowerCase().includes(q); }
  return true;
}
V2.matchGS = matchGS;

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
function draw(el, data, layout){ data = valueLabels(data, layout); if(typeof Plotly === 'undefined'){ (typeof el === 'string' ? document.getElementById(el) : el).innerHTML = '<div class="notice">Không tải được thư viện biểu đồ (Plotly).</div>'; return; } const g = typeof el === 'string' ? document.getElementById(el) : el; if(g && g._fullLayout && !g.querySelector('.main-svg')) Plotly.purge(g); Plotly.react(g, data, layout, PCFG); }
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
V2.afterLoadMonth = async function(){
  const S = V2.state;
  // The lookups below used to run one after another; the independent ones now go out together.
  const [gvMax, skus, bounds] = await Promise.all([
    sb.from('sales_daily').select('date').gt('glance_views', 0).order('date', {ascending:false}).limit(1)
      .then(r => (r.data && r.data[0] && r.data[0].date) || null, () => null),
    // loadMonth has just read the skus table (all columns): reuse it
    (typeof SKU_TABLE !== 'undefined' && SKU_TABLE.length ? Promise.resolve(SKU_TABLE) : selectAll('skus', q => q)).catch(e => { console.warn(e); return null; }),
    sb.rpc('sales_date_bounds').then(r => ({b: r.data}), e => ({err: e})),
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
  // everything below only needs asOf: start it all now, apply in the original order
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
  const demP = selectAll('demand_forecast_monthly', q => q.gte('month', asOf.slice(0, 7) + '-01'));
  const notesP = selectAll('weekly_reviews', q => q.gte('week_start', addDaysIso(asOf, -42)));
  // a failure is handled where the result is applied
  [recentP, incP, demP, notesP].forEach(p => p.catch(() => {}));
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
    inc.forEach(r => { const a = S.incoming.get(r.sku) || []; a.push({week: r.week_start, qty: (+r.qty_y4a || 0) + (+r.qty_amz || 0)}); S.incoming.set(r.sku, a); });
    const dem = await demP;
    S.demand = new Map(); dem.forEach(r => { const a = S.demand.get(r.sku) || []; a.push({month: r.month, units: +r.units || 0}); S.demand.set(r.sku, a); });
  } catch(e){ console.warn(e); }
  // recent PIC notes for listing issues (zip block, long shipping...)
  try {
    S.notes = await notesP;
  } catch(e){ S.notes = []; }
  initSearch();
  // the tab may have been opened while these lookups were still loading (incoming, demand, DOC fallback): draw it again
  if(SPbuilt){ SPdirty = true; if(V2.activeTab === 'perf') V2.onTab('perf'); }
};

// =====================================================================
// Global quick search
// =====================================================================
let searchInit = false, hl = -1, hits = [];
function initSearch(){
  if(searchInit) return; searchInit = true;
  const inp = $('#gSearch'), drop = $('#gSearchDrop');
  const renderDrop = () => {
    const q = inp.value.trim().toLowerCase();
    if(q.length < 2){ drop.hidden = true; return; }
    hits = ROWS.filter(r => r.sku.toLowerCase().includes(q) || (r.asin || '').toLowerCase().includes(q) || (r.productName || '').toLowerCase().includes(q))
      .sort((a, b) => (b.sku.toLowerCase() === q) - (a.sku.toLowerCase() === q) || (b.actualGMV || 0) - (a.actualGMV || 0)).slice(0, 14);
    hl = hits.length ? 0 : -1;
    drop.innerHTML = (hits.length ? hits.map((r, i) => `<div class="gs-item${i === hl ? ' hl' : ''}" data-sku="${esc(r.sku)}"><b>${esc(r.sku)}</b><span class="asin">${esc(r.asin || '')}</span><span class="nm">${esc(r.productName || '')}</span></div>`).join('') : '<div class="gs-item">Không tìm thấy</div>')
      + `<div class="gs-item" data-text="1" style="color:var(--muted)">↵ Lọc tất cả kết quả chứa “${esc(inp.value.trim())}”</div>`;
    drop.hidden = false;
  };
  inp.addEventListener('input', renderDrop);
  inp.addEventListener('focus', renderDrop);
  inp.addEventListener('keydown', e => {
    if(e.key === 'ArrowDown' || e.key === 'ArrowUp'){ e.preventDefault(); if(!hits.length) return; hl = (hl + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; $$('#gSearchDrop .gs-item[data-sku]').forEach((el, i) => el.classList.toggle('hl', i === hl)); }
    else if(e.key === 'Enter'){
      e.preventDefault();
      const q = inp.value.trim().toLowerCase();
      if(!q){ setGS({}); return; }
      const exact = ROWS.find(r => r.sku.toLowerCase() === q || (r.asin || '').toLowerCase() === q);
      if(exact) setGS({sku: exact.sku});
      else if(hits.length === 1 || (hl > 0 && hits[hl])) setGS({sku: hits[hl].sku});
      else setGS({text: inp.value.trim()});
    }
    else if(e.key === 'Escape'){ drop.hidden = true; }
  });
  drop.addEventListener('mousedown', e => {
    const it = e.target.closest('.gs-item'); if(!it) return; e.preventDefault();
    if(it.dataset.sku) setGS({sku: it.dataset.sku}); else if(it.dataset.text) setGS({text: inp.value.trim()});
  });
  document.addEventListener('click', e => { if(!e.target.closest('.gsearch')) drop.hidden = true; });
}
function setGS(o){
  GS.sku = o.sku || null; GS.text = o.sku ? '' : (o.text || '');
  $('#gSearchDrop').hidden = true;
  $('#gSearch').value = GS.sku || GS.text;
  const label = GS.sku ? (GS.sku + ' · ' + ((skuInfo(GS.sku) || {}).productName || '').slice(0, 38)) : GS.text ? '“' + GS.text + '”' : '';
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
  V2.onTab(V2.activeTab);
}

// =====================================================================
// Tracking Target extras: DOC value + issue monitor + action labels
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
const LS = { key: '', data: null, loading: false, open: new Set(), openX: new Set(), rows: [], base: null, eta: 'safe' };
try { LS.base = localStorage.getItem('lsBase') || null; LS.eta = localStorage.getItem('lsEta') || 'safe'; } catch(_){}
const monthEndOf = m => addDaysIso(addMonthsIsoV2(m, 1), -1);
function addMonthsIsoV2(m, n){ const d = new Date(m + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); }
const daysIncl = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
const amzUrl = asin => 'https://www.amazon.com/dp/' + encodeURIComponent(asin);
// SKU → listing link (opens Amazon; clicks do not reach the row)
function skuLink(sku, asin){ const a = asin || (skuInfo(sku) || {}).asin; return a ? `<a href="${amzUrl(a)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" title="Mở listing ${esc(a)} trên Amazon" style="color:var(--navy);font-weight:700;text-decoration:none;border-bottom:1px dashed var(--navy)">${esc(sku)}</a>` : `<b>${esc(sku)}</b>`; }
V2.skuLink = skuLink;
async function lsLoad(month){
  const asOf = V2.state.maxDate || todayISO(), mEnd = monthEndOf(month);
  const [bases, dates, tw, lines, prices, keepa] = await Promise.all([
    rpcAll('forecast_baseline_months', {}).catch(() => []),
    rpcAll('inventory_snapshot_dates', {}).catch(() => []),
    selectAll('targets_weekly', q => q.gte('week_start', addDaysIso(month, -6)).lte('week_start', mEnd)).catch(() => []),
    selectAll('incoming_detail', q => q.eq('country', 'USA')).catch(() => []),
    selectAll('price_reference').catch(() => []),
    selectAll('keepa_prices').catch(() => []),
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
  const kByAsin = new Map(keepa.map(k => [k.asin, k])), kBySku = new Map(); keepa.forEach(k => { if(k.sku && k.buybox_current != null && !kBySku.has(k.sku)) kBySku.set(k.sku, k); });
  V2.state.priceCheck = {ref, kByAsin, kBySku, loaded: true, keepaAt: keepa.reduce((m, k) => k.keepa_updated_at > m ? k.keepa_updated_at : m, '')};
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
  const elL = $('#lostCard'), elX = $('#excessCard'); if(!elL || !elX) return;
  LS.rows = rows;
  const month = document.getElementById('fMonth').value;
  const key = month + '|' + (LS.base || '') + '|' + (V2.state.maxDate || '') + '|' + (V2.state.incomingAsOf || '');
  if(LS.key !== key && !LS.loading){
    LS.loading = true; elL.innerHTML = '<h3 style="margin:0">Lost sales theo product line</h3><div class="hint" style="margin-top:8px">Đang tải target tuần, tồn kho lúc forecast và giá…</div>'; elX.innerHTML = '';
    lsLoad(month).then(d => { LS.data = d; LS.key = key; }).catch(e => { LS.data = {error: e}; LS.key = key; }).finally(() => { LS.loading = false; defsCache = issueDefs(); renderDocStats(LS.rows); renderIssueMonitor(LS.rows); });
    return;
  }
  if(LS.loading) return;
  const D = LS.data || {};
  if(D.error){ elL.innerHTML = `<h3 style="margin:0">Lost sales theo product line</h3><div class="hint" style="margin-top:8px">${missingSchema(D.error) ? 'Cần chạy <b>supabase_pricing_baseline.sql</b> và <b>supabase_inventory_tracking.sql</b>.' : 'Không tải được: ' + esc(D.error.message || D.error)}</div>`; elX.innerHTML = ''; return; }
  const X = lsCompute(rows, D);
  const pick = `<select id="lsBase" title="Tồn kho + incoming dùng làm mốc forecast">${D.opts.map(o => `<option value="${o.id}"${D.base && o.id === D.base.id ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
  const etaPick = `<select id="lsEta" title="Hàng đã quá ETA / đến hạn tuần này"><option value="safe"${LS.eta === 'safe' ? ' selected' : ''}>ETA thận trọng (+1 tuần)</option><option value="file"${LS.eta === 'file' ? ' selected' : ''}>ETA theo tracker</option></select>`;
  const n0 = v => fmtInt(Math.round(v)), sgn = v => (v > 0 ? '+' : '') + n0(v), red = v => v >= 0.5 ? `<b style="color:var(--red)">${f$(v)}</b>` : '—';
  const group = (list, val) => { const g = new Map(); list.forEach(x => { const a = g.get(x.pl) || {pl: x.pl, items: [], stock: 0, delta: 0, units: 0, gmv: 0, delay: 0, plan: 0, inc: 0, docN: 0, docS: 0};
    a.items.push(x); a.stock += x.stock; a.delta += x.delta; a.inc += x.incNow; a.units += val === 'lost' ? x.lost : x.surplus; a.gmv += val === 'lost' ? x.lostGmv : x.potGmv; a.delay += x.delayGmv; a.plan += x.planGmv;
    if(isNum(x.doc) && isFinite(x.doc)){ a.docN += x.stock; a.docS += x.doc * x.stock; } g.set(x.pl, a); });
    return [...g.values()].sort((a, b) => b.gmv - a.gmv); };
  // ---- lost sales
  const L = X.filter(x => x.lost >= 0.5), GL = group(L, 'lost'), totL = L.reduce((t, x) => t + x.lostGmv, 0), totD = L.reduce((t, x) => t + x.delayGmv, 0);
  const tgtLeft = X.reduce((t, x) => t + x.need * x.price, 0);
  elL.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:end;gap:10px;flex-wrap:wrap"><h3 style="margin:0">Lost sales theo product line</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><div class="fld"><label for="lsBase" style="font-size:10.5px;font-weight:800;color:var(--muted);display:block">Mốc forecast</label>${pick}</div>
      <div class="fld"><label for="lsEta" style="font-size:10.5px;font-weight:800;color:var(--muted);display:block">ETA</label>${etaPick}</div></div></div>
    <div class="hint">So với <b>target tuần</b> từ ${dm(addDaysIso(D.asOf, 1))} tới ${dm(D.mEnd)}: mỗi ngày, units target mà tồn hiện tại + hàng về (theo ETA) không đủ để bán × giá target (target GMV ÷ target units). "Do hàng trễ" = phần lost không có nếu hàng về đúng như mốc forecast; "thiếu từ kế hoạch" = vẫn thiếu dù hàng về đúng kế hoạch. Δ tồn = (tồn hiện tại + hàng về trong tháng + đã bán từ mốc) − (tồn mốc + hàng về trong tháng theo mốc). Bấm product line để xem SKU; bấm mã SKU để mở listing, bấm dòng để lọc dashboard.</div>
    <div class="readout" style="margin:8px 0 10px">Lost GMV còn lại tháng này: <b style="color:var(--red)">${f$(totL)}</b> (${tgtLeft ? fP(totL / tgtLeft, 1) : '—'} target còn lại) · <b>${L.length}</b> SKU · ${n0(L.reduce((t, x) => t + x.lost, 0))} units${D.base ? ` · do hàng trễ <b>${f$(totD)}</b>, thiếu từ kế hoạch ${f$(totL - totD)}` : ''}${L.some(x => x.slipOut) ? ` · <b>${n0(L.reduce((t, x) => t + x.slipOut, 0))}</b> units bị lùi ETA ra khỏi tháng` : ''}</div>
    <div class="tablewrap" style="max-height:520px"><table class="ls-table"><thead><tr><th>Product line / SKU</th><th class="num">Tồn hiện tại</th><th class="num">Hàng về trong tháng</th><th class="num">Δ tồn vs forecast</th><th class="num">Units thiếu</th><th class="num">Lost GMV</th><th class="num">Do hàng trễ</th></tr></thead><tbody>
    ${GL.map(g => `<tr class="ls-pl clickable" data-pl="${esc(g.pl)}"><td><b>${LS.open.has(g.pl) ? '▾' : '▸'} ${esc(g.pl)}</b> <span class="v2-note">${g.items.length} SKU</span></td><td class="num">${n0(g.stock)}</td><td class="num">${n0(g.inc)}</td>
        <td class="num" style="color:${g.delta < 0 ? 'var(--red)' : 'var(--green)'}">${sgn(g.delta)}</td><td class="num">${n0(g.units)}</td><td class="num">${red(g.gmv)}</td><td class="num">${g.delay >= 0.5 ? f$(g.delay) : '—'}</td></tr>` +
      (LS.open.has(g.pl) ? g.items.sort((a, b) => b.lostGmv - a.lostGmv).map(x => `<tr class="ls-sku clickable" data-sku="${esc(x.sku)}" title="${esc(x.name)} · PIC ${esc(x.pic)} · mốc forecast: tồn ${n0(x.stockF)} + về ${n0(x.incF)} · đã bán từ mốc ${n0(x.sold)} · target còn lại ${n0(x.need)} · giá target ${f$2(x.price)}${x.firstShort ? ' · thiếu hàng từ ' + dm(x.firstShort) : ''}">
          <td style="padding-left:22px">${skuLink(x.sku, x.asin)} <span class="v2-note">${esc(x.name.slice(0, 28))}</span>${x.slipOut ? ` <span class="rec p1" title="Hàng dự kiến về trong tháng nhưng ETA đã lùi sang tháng sau">${n0(x.slipOut)} u trễ ra khỏi tháng</span>` : ''}${x.overdue ? ` <span class="rec p2" title="Đã quá ETA mà chưa về">${n0(x.overdue)} u quá ETA</span>` : ''}</td>
          <td class="num">${n0(x.stock)}</td><td class="num">${n0(x.incNow)}</td><td class="num" style="color:${x.delta < 0 ? 'var(--red)' : 'var(--green)'}">${sgn(x.delta)}</td><td class="num">${n0(x.lost)}${x.firstShort ? `<span class="v2-note" style="display:block">từ ${dm(x.firstShort)}</span>` : ''}</td><td class="num">${red(x.lostGmv)}</td><td class="num">${x.delayGmv >= 0.5 ? f$(x.delayGmv) : '—'}</td></tr>`).join('') : '')).join('')
      || '<tr><td colspan="7" style="padding:14px;color:var(--muted)">Không SKU nào thiếu hàng so với target còn lại.</td></tr>'}
    ${GL.length ? `<tr style="font-weight:800;background:#F5F7FA"><td>Tổng</td><td class="num">${n0(GL.reduce((t, g) => t + g.stock, 0))}</td><td class="num">${n0(GL.reduce((t, g) => t + g.inc, 0))}</td><td class="num">${sgn(GL.reduce((t, g) => t + g.delta, 0))}</td><td class="num">${n0(GL.reduce((t, g) => t + g.units, 0))}</td><td class="num" style="color:var(--red)">${f$(totL)}</td><td class="num">${f$(totD)}</td></tr>` : ''}
    </tbody></table></div>`;
  // ---- high stock
  const E = X.filter(x => x.surplus >= 1 && x.potGmv >= 1), GE = group(E, 'excess'), totE = E.reduce((t, x) => t + x.potGmv, 0);
  const docTxt = v => !isNum(v) ? '—' : !isFinite(v) ? '∞' : v > 999 ? '>999' : Math.round(v) + 'd';
  elX.innerHTML = `<h3 style="margin:0">Tồn cao theo product line</h3>
    <div class="hint">Tồn dư cuối tháng = tồn còn lại tới ${dm(D.mEnd)} sau khi bán đủ target tuần (cùng mô phỏng bên trái). Potential GMV = tồn dư × giá target: GMV có thể kéo thêm nếu đẩy deal / ads. Δ tồn dương = có nhiều hàng hơn lúc làm target. DOC (tồn ÷ tốc độ bán 5 tuần) để tham khảo mức dư.</div>
    <div class="readout" style="margin:8px 0 10px">Potential GMV: <b style="color:var(--green)">${f$(totE)}</b> · <b>${E.length}</b> SKU dư · ${n0(E.reduce((t, x) => t + x.surplus, 0))} units · ${E.filter(x => x.doc > 90).length} SKU DOC &gt; 90 ngày</div>
    <div class="tablewrap" style="max-height:520px"><table class="ls-table"><thead><tr><th>Product line / SKU</th><th class="num">Tồn hiện tại</th><th class="num">Δ tồn vs forecast</th><th class="num">Tồn dư cuối tháng</th><th class="num">Potential GMV</th><th class="num">DOC</th></tr></thead><tbody>
    ${GE.map(g => `<tr class="ls-pl clickable" data-plx="${esc(g.pl)}"><td><b>${LS.openX.has(g.pl) ? '▾' : '▸'} ${esc(g.pl)}</b> <span class="v2-note">${g.items.length} SKU</span></td><td class="num">${n0(g.stock)}</td>
        <td class="num" style="color:${g.delta < 0 ? 'var(--red)' : 'var(--green)'}">${sgn(g.delta)}</td><td class="num">${n0(g.units)}</td><td class="num"><b style="color:var(--green)">${f$(g.gmv)}</b></td><td class="num">${g.docN ? docTxt(g.docS / g.docN) : '—'}</td></tr>` +
      (LS.openX.has(g.pl) ? g.items.sort((a, b) => b.potGmv - a.potGmv).map(x => `<tr class="ls-sku clickable" data-sku="${esc(x.sku)}" title="${esc(x.name)} · PIC ${esc(x.pic)} · hàng về trong tháng ${n0(x.incNow)} · target còn lại ${n0(x.need)} · giá target ${f$2(x.price)}">
          <td style="padding-left:22px">${skuLink(x.sku, x.asin)} <span class="v2-note">${esc(x.name.slice(0, 30))}</span></td><td class="num">${n0(x.stock)}</td><td class="num" style="color:${x.delta < 0 ? 'var(--red)' : 'var(--green)'}">${sgn(x.delta)}</td>
          <td class="num">${n0(x.surplus)}</td><td class="num">${f$(x.potGmv)}</td><td class="num"${x.doc > 90 ? ' style="color:var(--red);font-weight:800"' : ''}>${docTxt(x.doc)}</td></tr>`).join('') : '')).join('')
      || '<tr><td colspan="6" style="padding:14px;color:var(--muted)">Không có SKU dư tồn.</td></tr>'}
    ${GE.length ? `<tr style="font-weight:800;background:#F5F7FA"><td>Tổng</td><td class="num">${n0(GE.reduce((t, g) => t + g.stock, 0))}</td><td class="num">${sgn(GE.reduce((t, g) => t + g.delta, 0))}</td><td class="num">${n0(GE.reduce((t, g) => t + g.units, 0))}</td><td class="num" style="color:var(--green)">${f$(totE)}</td><td></td></tr>` : ''}
    </tbody></table></div>`;
  const b = $('#lsBase'); if(b) b.onchange = e => { LS.base = e.target.value; try { localStorage.setItem('lsBase', LS.base); } catch(_){} LS.key = ''; renderDocStats(LS.rows); };
  const et = $('#lsEta'); if(et) et.onchange = e => { LS.eta = e.target.value; try { localStorage.setItem('lsEta', LS.eta); } catch(_){} renderDocStats(LS.rows); };
  elL.querySelectorAll('tr[data-pl]').forEach(t => t.onclick = () => { const k = t.dataset.pl; LS.open.has(k) ? LS.open.delete(k) : LS.open.add(k); renderDocStats(LS.rows); });
  elX.querySelectorAll('tr[data-plx]').forEach(t => t.onclick = () => { const k = t.dataset.plx; LS.openX.has(k) ? LS.openX.delete(k) : LS.openX.add(k); renderDocStats(LS.rows); });
  [elL, elX].forEach(el => el.querySelectorAll('tr.ls-sku').forEach(t => t.onclick = () => setGS({sku: t.dataset.sku})));
}

// SKU-level issue flags. Source noted per flag so the team knows what to trust.
const NOTE_RX = { zip: /zip ?code|zipcode|block zip|block sale/i, ship: /shipping|giao hàng|1-2 days|available in/i, listing: /bung listing|suppress|mất badge|badge|item highlight|listing bị|merge listing|bị block/i };
// which issue a PIC estimate belongs to: the issue named on the same line (none named → every issue of the SKU)
const EST_RX = { blockAds: /block ads|ineligible|bị block ads|chặn ads/i, zip: NOTE_RX.zip, ship: NOTE_RX.ship, listing: NOTE_RX.listing, price: /giá|price|buy ?box|rrp/i, gvDrop: /glance|traffic|impression/i };
// PIC estimates in Weekly Review notes, e.g. "JHEV … Lost ~$1,000 tuần này", "Lost $~400", "Hụt $1106",
// "36DB … sức bán giảm khoảng 75%". Latest week wins; an amount on a line with several SKUs is split evenly.
const EST_USD = /(?:lost|loss|hụt|mất|thiệt hại)\s*(?:khoảng|~|≈|\s)*\$\s*~?\s*([\d][\d.,]*)\s*(k)?/i;
const EST_PCT = /(?:giảm|mất|drop|down|hụt)\s*(?:khoảng|~|≈|\s)*(\d{1,3})\s*%/i;
function notesMentions(){
  const out = { zip: new Set(), ship: new Set(), listing: new Set(), est: new Map() };
  [...(V2.state.notes || [])].sort((a, b) => String(a.week_start).localeCompare(String(b.week_start))).forEach(n => {
    String(n.issue_text || '').split(/\n+/).forEach(line => {
      const skus = [...new Set((line.match(/\b[A-Z0-9]{4}\b/g) || []).filter(x => /[A-Z]/.test(x) && skuInfo(x)))];
      if(!skus.length) return;
      Object.keys(NOTE_RX).forEach(k => { if(NOTE_RX[k].test(line)) skus.forEach(s => out[k].add(s)); });
      const u = line.match(EST_USD), pc = line.match(EST_PCT);
      const cats = Object.keys(EST_RX).filter(k => EST_RX[k].test(line));
      const put = e => skus.forEach(s => { const m = out.est.get(s) || new Map(); (cats.length ? cats : ['*']).forEach(k => m.set(k, e)); out.est.set(s, m); });
      if(u){ const v = parseFloat(u[1].replace(/,/g, '')) * (u[2] ? 1000 : 1); if(v > 0) put({usd: v / skus.length, week: n.week_start, owner: n.owner, text: line.trim().slice(0, 160)}); }
      else if(pc){ const v = +pc[1] / 100; if(v > 0 && v <= 1) put({pct: v, week: n.week_start, owner: n.owner, text: line.trim().slice(0, 160)}); }
    });
  });
  return out;
}
// Buy Box now (Keepa col Z) vs reference RRP (Optimal Pricing col U); fallback: ASP 7 days / RRP of the target file
function priceNow(r){
  const P = V2.state.priceCheck || {}, ref = P.ref && P.ref.get(r.sku);
  const k = (P.kByAsin && r.asin && P.kByAsin.get(r.asin)) || (P.kBySku && P.kBySku.get(r.sku));
  const refPrice = ref && ref.rrp_ref > 0 ? +ref.rrp_ref : (r.rrp > 0 ? r.rrp : null);
  const cur = k && k.buybox_current > 0 ? +k.buybox_current : (r.sig && r.sig.units7 >= 3 && isNum(r.sig.asp7) ? r.sig.asp7 : null);
  return {cur, ref: refPrice, curSrc: k && k.buybox_current > 0 ? 'Buy Box (Keepa)' : 'ASP 7 ngày', refSrc: ref && ref.rrp_ref > 0 ? 'RRP tham chiếu (Optimal Pricing)' : 'RRP target file'};
}
function issueDefs(){
  const nm = notesMentions();
  V2.state.picEst = nm.est;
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
// Lost sales of the SKUs hit by an issue: the PIC's estimate when the notes have one, else the gap to
// the target MTD (weekly split). % impact = lost ÷ target GMV MTD of those SKUs.
function issueImpact(hit, key){
  const D = LS.data; if(!D || D.error || !D.tw) return null;
  const asOf = D.asOf; let lost = 0, tgt = 0, nPic = 0, nData = 0;
  hit.forEach(r => {
    const t = targetGmvTo(r, D, asOf); tgt += t;
    const m = V2.state.picEst && V2.state.picEst.get(r.sku), e = m && (m.get(key) || m.get('*'));
    if(e && e.usd){ lost += e.usd; nPic++; }
    else if(e && e.pct){ lost += e.pct * t; nPic++; }
    else { const g = Math.max(0, t - (r.actualGMV || 0)); if(g > 0){ lost += g; nData++; } }
  });
  return {lost, pct: tgt ? Math.min(1, lost / tgt) : null, nPic, nData};
}
function renderIssueMonitor(rows){
  const el = $('#issueCard'); if(!el) return;
  const list = defs(), P = V2.state.priceCheck || {};
  el.innerHTML = `<h3 style="margin:0 0 4px">Issue monitor</h3><div class="hint">Đếm số SKU theo từng vấn đề trong bộ lọc hiện tại; bấm một ô để lọc bảng SKU Breakdown. <b>Lost</b> = ước tính của PIC trong ghi chú Weekly Review khi có (“Lost ~$1,000”, “giảm 75%”), còn lại = phần hụt so với target GMV MTD (target tuần) của các SKU đó; (% impact) = lost ÷ target GMV MTD. Nhảy giá: Buy Box hiện tại (Keepa${P.keepaAt ? ', ' + esc(String(P.keepaAt).slice(5, 16).replace('T', ' ')) : ''}) so với RRP tham chiếu (file Optimal Pricing, cột U), lệch quá ±10%.</div>
    <div class="issue-grid" style="margin-top:8px">${list.map(d => { const hit = rows.filter(d.test); const g = hit.reduce((s, r) => s + (r.actualGMV || 0), 0); const c = d.sev === 'crit' ? COLOR.red : COLOR.amber;
      const im = hit.length ? issueImpact(hit, d.key) : null;
      const imTxt = im && im.lost >= 1 ? `<span class="s" style="color:var(--ink)">Lost <b style="color:${c}">${f$(im.lost)}</b>${isNum(im.pct) ? ` (${fP(im.pct, 0)} impact)` : ''}${im.nPic ? ` · <span class="src-tag" title="Số SKU dùng ước tính của PIC">PIC ${im.nPic}</span>` : ''}</span>` : '';
      return `<div class="issue${issueFilter === d.key ? ' active' : ''}" data-k="${d.key}" role="button" tabindex="0"><span class="n" style="color:${hit.length ? c : '#66707C'}">${hit.length}</span><span class="t">${esc(d.label)}</span>${imTxt}<span class="s">GMV MTD ${f$(g)} · <span class="src-tag">${esc(d.src)}</span></span></div>`; }).join('')}</div>`;
  el.querySelectorAll('.issue').forEach(x => x.onclick = () => { issueFilter = issueFilter === x.dataset.k ? null : x.dataset.k; renderAll(); $('#skuTable').scrollIntoView({behavior:'smooth', block:'start'}); });
}
let defsCache = null;
const defs = () => defsCache || (defsCache = issueDefs());
V2.renderTrackingExtras = function(rows){ defsCache = issueDefs(); renderDocStats(rows); renderIssueMonitor(rows); };
V2.applyIssueFilter = function(rows){ if(!issueFilter) return rows; const d = defs().find(x => x.key === issueFilter); return d ? rows.filter(d.test) : rows; };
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
    arr.forEach(d => { const k = sundayOf(d.date); const a = m.get(k) || {date:k, gmv:0, mkt:0, ads:0, promo:0, units:0, adsGmv:0, adsUnits:0, impressions:0, clicks:0, glanceViews:0, gvUnits:0};
      ['gmv','mkt','ads','promo','units','adsGmv','adsUnits','impressions','clicks','glanceViews'].forEach(q => a[q] += d[q] || 0);
      if(d.glanceViews > 0) a.gvUnits += d.units || 0; // CR of the week: only days that have glance views
      m.set(k, a); });
    rows = [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
  const x = rows.map(d => d.date);
  // days without glance views stay blank (no stand-in from ad impressions / clicks)
  const gv = d => d.glanceViews > 0 ? d.glanceViews : null;
  const cr = d => d.glanceViews > 0 ? (d.gvUnits ?? d.units) / d.glanceViews : null;
  let traces = [], panels = 2, titles = [];
  if(view === 'gmvBreakdown'){
    traces = [{type:'bar', x, y:rows.map(d => d.gmv - d.adsGmv), name:'Organic GMV', marker:{color:'#A3ACB8'}, yaxis:'y', hovertemplate:'Organic %{y:$,.0f}<extra></extra>'},
      {type:'bar', x, y:rows.map(d => d.adsGmv), name:'Ads GMV', marker:{color:'#E86A10'}, yaxis:'y', hovertemplate:'Ads GMV %{y:$,.0f}<extra></extra>'},
      {type:'scatter', mode:'lines+markers', x, y:rows.map(d => d.gmv ? d.adsGmv / d.gmv : null), name:'% GMV từ Ads', line:{color:'#2a78d6', width:2}, marker:{size:5}, yaxis:'y2', hovertemplate:'%{y:.1%}<extra>% GMV từ Ads</extra>'}];
    titles = ['GMV $', '% từ Ads'];
  } else if(view === 'spend'){
    traces = [{type:'bar', x, y:rows.map(d => d.ads), name:'Ads $', marker:{color:'#E86A10'}, yaxis:'y', hovertemplate:'Ads %{y:$,.0f}<extra></extra>'},
      {type:'bar', x, y:rows.map(d => d.promo), name:'Promo $', marker:{color:'#2a78d6'}, yaxis:'y', hovertemplate:'Promo %{y:$,.0f}<extra></extra>'},
      {type:'scatter', mode:'lines+markers', x, y:rows.map(d => d.gmv ? d.mkt / d.gmv : null), name:'% MKT/GMV', line:{color:'#002859', width:2}, marker:{size:5}, yaxis:'y2', hovertemplate:'%{y:.1%}<extra>% MKT/GMV</extra>'}];
    titles = ['MKT $', '% MKT/GMV'];
  } else if(view === 'units'){
    traces = [{type:'bar', x, y:rows.map(d => d.units - d.adsUnits), name:'Units organic', marker:{color:'#A3ACB8'}, yaxis:'y', hovertemplate:'Organic %{y:,.0f}<extra></extra>'},
      {type:'bar', x, y:rows.map(d => d.adsUnits), name:'Units từ Ads', marker:{color:'#E86A10'}, yaxis:'y', hovertemplate:'Ads units %{y:,.0f}<extra></extra>'},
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
  const pct = t => /%|CR/.test(t), money = t => /\$/.test(t);
  const doms = panels === 3 ? [[.56, 1], [.30, .50], [0, .24]] : [[.42, 1], [0, .34]];
  const L = lay({barmode:'stack', bargap:.25, hovermode:'x unified', margin:{l:62, r:16, t:6, b:40}, legend:{orientation:'h', y:1.08, x:0, font:{size:11, color:PAL.muted}},
    grid:{rows:panels, columns:1, subplots: panels === 3 ? [['xy'],['xy2'],['xy3']] : [['xy'],['xy2']], roworder:'top to bottom'}});
  const lastAxis = 'y' + (panels === 1 ? '' : panels);
  const show = grain === 'week' ? 8 : 14;
  L.xaxis = ax({anchor: lastAxis, type:'date', tickformat: grain === 'week' ? '%d/%m' : '%d/%m', rangeslider:{visible:true, thickness:.07, bgcolor:'#F4F6F9', bordercolor:PAL.line},
    range: x.length > show ? [addDaysIso(x[x.length - show], grain === 'week' ? -3 : -1), addDaysIso(x[x.length - 1], grain === 'week' ? 4 : 1)] : undefined});
  titles.forEach((t, i) => { L['yaxis' + (i ? i + 1 : '')] = ax({domain: doms[i], title:{text:t, font:{size:10.5, color:PAL.muted}}, tickformat: pct(t) ? '.0%' : '~s', tickprefix: money(t) && !pct(t) ? '$' : '', rangemode:'tozero'}); });
  draw(elId, traces, L);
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
//   · Hành động hôm nay: last 7 days vs the 7 days before, Top Movers,
//     product health and Suggested Action per SKU (old Product Performance).
// Metric definitions are unchanged: same RPCs (sales_by_sku / sales_trend),
// same CM3 estimate (withCm3), same 7-day trend rule (±15 %) and the same
// Suggested Action rule. Targets stay in the Tracking Target tab.
// =====================================================================
let SPdirty = true, SPbuilt = false;
const SP = { mode:'period', from:null, to:null, period:'mtd', compare:'yoy', pic:'', mpl:'', spl:'', ch:'', lc:'', q:'', exSpt:false,
  grain:'auto', abs:'gmv', rates:['mktGmv','tacos','cr'], relLevel:'mpl', preset:'promoAds', x:'promo', y:'ads', s:'gmv', h:12, invSel:null,
  sortKey:'gmv', sortDir:-1, cur:new Map(), prev:new Map(), key:'', tok:0, rows:[], burn:new Set(), burnMed:null, drv:'mpl', drvSort:'auto',
  bPeriod:'30', bKey:'', bCur:new Map(), wKey:'', w1:new Map(), w2:new Map(), bRows:[], health:null, act:null, hideNoData:true, bSortKey:'trendPct', bSortDir:1, pendingGo:null };
try { const m = localStorage.getItem('ppMode'); if(m === 'period' || m === 'today') SP.mode = m; } catch(_){}
const PERIODS = [['mtd','MTD'],['7','7 ngày'],['30','30 ngày'],['90','90 ngày'],['lm','Tháng trước'],['qtd','QTD'],['ytd','YTD'],['12m','12 tháng']];
const B_PERIODS = [['7','7 ngày'],['30','30 ngày'],['90','90 ngày'],['mtd','MTD'],['ytd','YTD']];
const JUMPS = {
  period:[['paOverview','Tổng quan'],['paWhy','Vì sao thay đổi'],['paTrend','Xu hướng'],['paDrivers','Đóng góp'],['paMix','Cơ cấu'],['paProfit','Lợi nhuận & MKT'],['paRel','Tương quan'],['paInv','Tồn kho'],['paSku','Bảng SKU']],
  today:[['pbOverview','7 ngày gần nhất'],['pbMovers','Top movers'],['pbList','Danh sách SKU']],
};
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
function spSetMode(m, go){
  if(m !== SP.mode){ SP.mode = m; try { localStorage.setItem('ppMode', m); } catch(_){} }
  SP.pendingGo = go || null;
  if(!go) window.scrollTo({top:0});
  renderSP(false);
}

function spBuild(){
  const v = $('#view-perf');
  const tog = (id, items, attr) => `<div class="cv-toggle" id="${id}">${items.map(([k, l]) => `<button class="cv-btn" data-${attr}="${k}" type="button">${l}</button>`).join('')}</div>`;
  v.innerHTML = `
  <div class="pp-scope" id="ppScope">
    <div class="pp-scope-row">
      <div class="pp-mode" id="spMode" role="tablist" aria-label="Chế độ xem">
        <button type="button" role="tab" data-mode="period" aria-controls="ppA"><b>Phân tích kỳ</b><small>Kỳ tự chọn · so với kỳ trước hoặc năm trước</small></button>
        <button type="button" role="tab" data-mode="today" aria-controls="ppB"><b>Hành động hôm nay</b><small>7 ngày gần nhất · SKU cần xử lý</small></button>
      </div>
      <div class="pp-time" data-for="period">
        <div class="fld"><label>Kỳ phân tích</label>${tog('spPresets', PERIODS, 'p')}</div>
        <div class="fld"><label for="spFrom">Từ – đến</label><div class="pp-dates"><input type="date" id="spFrom" aria-label="Từ ngày"><span aria-hidden="true">–</span><input type="date" id="spTo" aria-label="Đến ngày"></div></div>
        <div class="fld"><label for="spCompare">So với</label><select id="spCompare"><option value="yoy">Cùng kỳ năm trước</option><option value="pop">Kỳ liền trước</option></select></div>
      </div>
      <div class="pp-time" data-for="today">
        <div class="fld"><label>Trend 7 ngày</label><div class="pp-fixed" id="spBWin"></div></div>
        <div class="fld"><label>GMV · Ads · TACOS trong bảng tính theo</label>${tog('spBPer', B_PERIODS, 'b')}</div>
      </div>
    </div>
    <div class="pp-scope-row">
      <div class="fld"><label for="spPic">PIC</label><select id="spPic"></select></div>
      <div class="fld"><label for="spMpl">Main PL</label><select id="spMpl"></select></div>
      <div class="fld"><label for="spSpl">Old Product Line</label><select id="spSpl"></select></div>
      <div class="fld"><label for="spCh">Channel</label><select id="spCh"></select></div>
      <div class="fld"><label for="spLc">Lifecycle</label><select id="spLc"></select></div>
      <div class="fld"><label for="spQ">Tìm SKU / tên / ASIN</label><input type="search" id="spQ" class="pp-q-in" placeholder="VD: DAT7, dumbbell, B0…"></div>
      <label class="pp-check pp-check-b"><input type="checkbox" id="spExSpt"> Exclude SPT</label>
      <button class="pp-reset" id="spReset" type="button" title="Bỏ mọi bộ lọc của tab (giữ chế độ và kỳ)">Xóa bộ lọc</button>
    </div>
    <div class="pp-scope-line"><div class="pp-crumbs"><button class="pp-edit" id="spEdit" type="button" aria-expanded="false">Bộ lọc ▾</button><div id="spCrumbs" class="pp-crumbs"></div></div>
      <nav class="pp-jump" id="spJump" aria-label="Đi tới phần"></nav></div>
  </div>
  <div id="spSchema"></div>

  <div class="pp-pane" id="ppA" role="tabpanel" aria-label="Phân tích kỳ">
    <section class="pp-sec" id="paOverview">
      <div class="pp-h"><h2 id="spPeriodTitle">Tổng quan</h2><span class="pp-q">Kỳ này đang ra sao so với kỳ so sánh?</span></div>
      <div class="pp-kpis" id="spTiles"></div>
      <div class="pp-cap">Đường nhỏ trong mỗi ô: 12 tháng gần nhất theo tháng (điểm cuối là tháng đang chạy nên thường thấp hơn).</div>
      <div class="pp-strip" id="spStrip"></div>
    </section>

    <section class="pp-sec" id="paWhy">
      <div class="pp-h"><h2>Vì sao GMV thay đổi?</h2><span class="pp-q">Do traffic, chuyển đổi hay giá bán, và nhóm nào kéo số?</span></div>
      <div class="grid-5-7">
        <div class="card"><h3 class="pp-h3i"><span id="spWfTitle">Phân rã thay đổi GMV</span>${WF_HOWTO.replace(/__ID__/g, 'spWfHow')}</h3><div class="hint" id="spWfHint"></div><div id="spWf" class="plot"></div></div>
        <div class="card"><h3>Đọc nhanh</h3><div class="hint">Tự tổng hợp từ số liệu đang lọc. Bấm một dòng để đi tới phần chi tiết.</div><div id="spInsights"></div></div>
      </div>
    </section>

    <section class="pp-sec" id="paTrend">
      <div class="pp-h"><h2>Xu hướng</h2><span class="pp-q">Chỉ số chính và tỷ lệ thay đổi thế nào theo thời gian?</span>
        <div class="pp-h-ctl">${tog('spGrain', [['auto','Tự động'],['day','Ngày'],['week','Tuần'],['month','Tháng']], 'g')}</div></div>
      <div class="card">
        <div class="hint">Panel trên: chỉ số chính (cột = kỳ đang xem, đường chấm = kỳ so sánh; khi so với năm trước, đường chấm lùi 364 ngày để cùng thứ trong tuần, còn ô tổng quan so cùng ngày lịch). Panel dưới: tối đa 3 tỷ lệ %. Hai panel dùng chung trục thời gian. Ngày cuối của tháng hiện tại có thể chưa đủ (dữ liệu theo giờ).</div>
        <div class="chipbar" id="spAbs" style="margin:6px 0 4px"><span class="lbl2">Chỉ số chính</span></div>
        <div class="chipbar" id="spRates"><span class="lbl2">Tỷ lệ (≤3)</span></div>
        <div id="spTrend" class="plot xl"></div>
      </div>
    </section>

    <section class="pp-sec" id="paDrivers">
      <div class="pp-h"><h2>Đóng góp theo nhóm và SKU</h2><span class="pp-q">Product line và SKU nào kéo GMV lên hoặc xuống, và vì sao?</span></div>
      <div class="pp-drvgrid">
      <div class="card">
        <div class="pp-card-h"><h3 id="spDrvTitle">Theo product line</h3>${tog('spDrvLevel', [['mpl','Main PL'],['spl','Old PL'],['sku','SKU']], 'l')}</div>
        <div class="hint" id="spDrvHint"></div>
        <div class="tablewrap" style="max-height:520px"><table id="spDrv" class="pp-drv pp-tbl"></table></div>
      </div>
      <div class="card pp-mvcard">
        <div class="pp-card-h"><h3>SKU kéo giảm / kéo tăng</h3>${tog('spMover', [['cmp','Kỳ vs kỳ so sánh'],['7d','7 ngày vs 7 ngày trước']], 'm')}</div>
        <div class="hint" id="spMoverHint"></div>
        <div id="spMovers"></div>
      </div>
      </div>
    </section>

    <section class="pp-sec" id="paMix">
      <div class="pp-h"><h2>Cơ cấu sản phẩm và tăng trưởng</h2><span class="pp-q">GMV đang nằm ở nhóm nào, và SKU nào tăng hoặc giảm mạnh nhất?</span></div>
      <div class="grid2">
        <div class="card"><h3>Product mix · Main PL → Old PL</h3><div class="hint">Diện tích = GMV. Mỗi màu là một Main PL (7 nhóm GMV lớn nhất; các nhóm còn lại màu xám), các ô bên trong là Old PL. Mỗi ô ghi GMV và CM3 %; rê chuột xem thêm units, %MKT/GMV, ACOS, CM3 $ và thay đổi so với kỳ so sánh. Bấm tên Main PL để lọc theo Main PL, bấm một ô Old PL để lọc theo Old PL.</div><div id="spTree" class="plot tall"></div></div>
        <div class="card"><h3 id="spYoyTitle">Tăng trưởng GMV so với kỳ so sánh</h3><div class="hint" id="spYoyHint"></div><div id="spYoy" class="plot tall"></div></div>
      </div>
    </section>

    <section class="pp-sec" id="paProfit">
      <div class="pp-h"><h2>Lợi nhuận và chi phí marketing</h2><span class="pp-q">SKU nào có lãi, SKU nào đang “đốt tiền”?</span></div>
      <div class="grid2 pp-g0">
        <div class="card"><h3>CM3 vs GMV</h3><div class="hint">Mỗi chấm là một SKU (GMV ≥ $50, có cost stack), số liệu của kỳ đang chọn. Kích thước = MKT fee, màu = CM3 %. Dưới đường 0 = đang lỗ sau marketing. Bấm một chấm để mở chi tiết SKU.</div><div id="pvCm3" class="plot tall"></div></div>
        <div class="card"><h3>%MKT/GMV vs CM3 % · tìm SKU “đốt tiền”</h3><div class="hint" id="pvBurnHint"></div><div id="pvBurn" class="plot tall"></div></div>
      </div>
      <div class="card pp-g"><h3 id="pvBurnTitle">SKU chi MKT cao, CM3 thấp</h3><div class="hint">Các SKU ở vùng đỏ của biểu đồ trên, xếp theo MKT fee. Đề xuất xem lại bid/deal hoặc giá. Bấm một dòng để mở chi tiết SKU.</div>
        <div class="tablewrap" style="max-height:420px"><table id="pvBurnTbl" class="pp-tbl"></table></div></div>
    </section>

    <section class="pp-sec" id="paRel">
      <div class="pp-h"><h2>Relationship explorer</h2><span class="pp-q">Hai chỉ số có đi cùng nhau không? (giá, MKT, CM3, traffic)</span>
        <div class="pp-h-ctl">${tog('spLevel', [['spl','Old PL'],['mpl','Main PL'],['sku','SKU']], 'l')}</div></div>
      <div class="card">
        <div class="hint">Mỗi chấm là một group hoặc SKU. Đường gạch là xu hướng (OLS); hai đường xám là trung vị. Đây là tương quan mô tả, không phải quan hệ nhân quả.</div>
        <div class="chipbar" id="spPreset" style="margin:6px 0"></div>
        <div class="chipbar" id="spCustom" hidden style="margin-bottom:6px">
          <div class="fld"><label for="spCx">Trục X</label><select id="spCx"></select></div><div class="fld"><label for="spCy">Trục Y</label><select id="spCy"></select></div><div class="fld"><label for="spCs">Kích thước</label><select id="spCs"></select></div></div>
        <div class="grid-8-4 pp-g0"><div id="spRel" class="plot tall"></div><div><div class="corr" id="spCorr"></div><div class="readout" id="spRead"></div></div></div>
      </div>
    </section>

    <section class="pp-sec" id="paInv">
      <div class="pp-h"><h2>Tồn kho vs nhu cầu</h2><span class="pp-q">Nhóm nào sắp thiếu hoặc dư hàng trong vài tuần tới?</span>
        <div class="pp-h-ctl"><span class="pp-badges" id="spInvSum"></span>${tog('spH', [['8','8 tuần'],['12','12 tuần'],['26','26 tuần']], 'h')}</div></div>
      <div class="card">
        <div class="hint" id="spInvHint"></div>
        <div id="spProjTitle" class="pp-proj-t"></div><div id="spProj" class="plot pp-proj"></div>
        <div class="tablewrap" style="max-height:470px"><table id="spInvTable" class="pp-inv pp-tbl"></table></div>
      </div>
    </section>

    <section class="pp-sec" id="paSku">
      <div class="pp-h"><h2>Bảng SKU</h2><span class="pp-q">Số liệu từng SKU trong kỳ đang chọn</span>
        <div class="pp-h-ctl"><span class="pp-meta" id="spSkuN"></span><button class="btn small" id="spExport" type="button">&#128190; Export to Excel</button></div></div>
      <div class="card"><div class="hint">Bấm tiêu đề cột để sắp xếp. Bấm một dòng để mở chi tiết SKU (trend, tồn kho, khuyến nghị); bấm mã SKU để mở listing Amazon. Hiện các SKU có GMV ở kỳ này hoặc kỳ so sánh, hoặc còn tồn.</div>
        <div class="tablewrap" style="max-height:620px"><table id="spSkuTable" class="pp-tbl"></table></div></div>
    </section>
  </div>

  <div class="pp-pane" id="ppB" role="tabpanel" aria-label="Hành động hôm nay">
    <section class="pp-sec" id="pbOverview">
      <div class="pp-h"><h2 id="spBTitle">7 ngày gần nhất</h2><span class="pp-q">7 ngày qua bán ra sao so với 7 ngày trước đó, và vì sao?</span></div>
      <div class="grid-7-5 pp-g0">
        <div><div class="pp-kpis4" id="spBTiles"></div><div class="card pp-g"><h3>Đọc nhanh</h3><div id="spBRead"></div></div></div>
        <div class="card"><h3 class="pp-h3i"><span>Phân rã thay đổi GMV 7 ngày</span>${WF_HOWTO.replace(/__ID__/g, 'spWf7How')}</h3><div class="hint" id="spWf7Hint"></div><div id="spWf7" class="plot"></div></div>
      </div>
    </section>

    <section class="pp-sec" id="pbMovers">
      <div class="pp-h"><h2>Top movers · GMV 7 ngày gần nhất so với 7 ngày trước</h2><span class="pp-q">SKU nào tăng hoặc giảm nhiều nhất?</span></div>
      <div class="card"><div class="hint">Xếp theo $ thay đổi giữa hai cửa sổ 7 ngày gần nhất (lùi sang tháng trước nếu cần, nên dùng được cả ngày đầu tháng). Bỏ qua SKU chưa có lịch sử bán. Bấm một dòng để mở chi tiết SKU.</div>
        <div class="grid2 pp-g0">
          <div><h4 class="pp-mv-h neg">▼ Biggest Decliners</h4><div class="tablewrap"><table id="spDn" class="pp-tbl"></table></div></div>
          <div><h4 class="pp-mv-h pos">▲ Biggest Growers</h4><div class="tablewrap"><table id="spUp" class="pp-tbl"></table></div></div>
        </div></div>
    </section>

    <section class="pp-sec" id="pbList">
      <div class="pp-h"><h2>Danh sách SKU · Product Performance Detail</h2><span class="pp-q">SKU nào cần xử lý, và nên làm gì?</span>
        <div class="pp-h-ctl"><label class="pp-check"><input type="checkbox" id="spHideNoData" checked> Ẩn SKU không có data</label><button class="btn small" id="spBExport" type="button">&#128190; Export to Excel</button></div></div>
      <div class="card">
        <div class="pp-tri" id="spHealth"></div>
        <div class="pp-tri" id="spActs"></div>
        <div class="hint" id="spBHint"></div>
        <div class="tablewrap" style="max-height:620px"><table id="spPerfTable" class="pp-tbl"></table></div>
      </div>
    </section>
  </div>`;
  navH(); window.addEventListener('resize', navH);
  v.addEventListener('keydown', e => { if((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"], tr.clickable')){ e.preventDefault(); e.target.click(); } });
  [SP.from, SP.to] = periodRange(SP.period);
  // the scope bar folds to one line once the page scrolls past the first section (always on phones)
  const sc = $('#ppScope'), small = window.matchMedia('(max-width:760px)');
  const setH = () => document.documentElement.style.setProperty('--pp-scope-h', sc.offsetHeight + 'px');
  if(window.ResizeObserver) new ResizeObserver(setH).observe(sc); setH();
  const fold = () => { if(!v.classList.contains('active')) return; const sec = $(SP.mode === 'today' ? '#pbMovers' : '#paWhy'), y = window.scrollY, top = sec ? sec.offsetTop - 40 : 400;
    if(small.matches || y > top) sc.classList.add('compact'); else if(y < top - 160){ sc.classList.remove('compact'); sc.classList.remove('open'); }
    $('#spEdit').setAttribute('aria-expanded', sc.classList.contains('open') ? 'true' : 'false'); };
  window.addEventListener('scroll', fold, {passive:true}); small.addEventListener && small.addEventListener('change', fold); fold();
  $('#spEdit').onclick = () => { sc.classList.toggle('open'); fold(); };
  ['#spCx','#spCy','#spCs'].forEach(id => { const el = $(id); ['gmv','units','asp','mkt','ads','promo','ads_units','glance_views','cm3','mktGmv','tacos','acos','promoGmv','cr','cm3Pct','cm3Unit','mktUnit','gmvYoy'].forEach(k => { const o = document.createElement('option'); o.value = k; o.textContent = M[k].l; el.appendChild(o); }); });
  $('#spMode').onclick = e => { const b = e.target.closest('[data-mode]'); if(b && b.dataset.mode !== SP.mode) spSetMode(b.dataset.mode); };
  const onDates = () => { SP.period = 'custom'; SP.from = $('#spFrom').value || SP.from; SP.to = $('#spTo').value || SP.to; if(SP.from > SP.to) [SP.from, SP.to] = [SP.to, SP.from]; renderSP(false); };
  $('#spFrom').onchange = onDates; $('#spTo').onchange = onDates;
  $('#spPresets').onclick = e => { const b = e.target.closest('[data-p]'); if(!b) return; SP.period = b.dataset.p; [SP.from, SP.to] = periodRange(SP.period); renderSP(false); };
  $('#spCompare').onchange = () => { SP.compare = $('#spCompare').value; renderSP(false); };
  $('#spBPer').onclick = e => { const b = e.target.closest('[data-b]'); if(!b) return; SP.bPeriod = b.dataset.b; renderSP(false); };
  const onScope = () => { SP.invSel = null; renderSP(false); };
  $('#spPic').onchange = () => { SP.pic = $('#spPic').value;
    // drop a Main PL / Old PL the new PIC does not have, instead of showing an empty tab
    const mine = ROWS.filter(r => !SP.pic || r.pic === SP.pic);
    if(SP.mpl && !mine.some(r => r.mainPL === SP.mpl)){ SP.mpl = ''; SP.drv = 'mpl'; }
    if(SP.spl && !mine.some(r => r.subPL === SP.spl && (!SP.mpl || r.mainPL === SP.mpl))){ SP.spl = ''; if(SP.drv === 'sku') SP.drv = SP.mpl ? 'spl' : 'mpl'; }
    onScope(); };
  $('#spMpl').onchange = () => { SP.mpl = $('#spMpl').value; SP.spl = ''; SP.drv = SP.mpl ? 'spl' : 'mpl'; onScope(); };
  $('#spSpl').onchange = () => { SP.spl = $('#spSpl').value; if(SP.spl) SP.drv = 'sku'; onScope(); };
  $('#spCh').onchange = () => { SP.ch = $('#spCh').value; onScope(); };
  $('#spLc').onchange = () => { SP.lc = $('#spLc').value; onScope(); };
  $('#spExSpt').onchange = () => { SP.exSpt = $('#spExSpt').checked; onScope(); };
  let qt = null; $('#spQ').oninput = () => { clearTimeout(qt); qt = setTimeout(() => { SP.q = $('#spQ').value.trim().toLowerCase(); onScope(); }, 250); };
  $('#spReset').onclick = () => { SP.pic = SP.mpl = SP.spl = SP.ch = SP.lc = SP.q = ''; SP.exSpt = false; SP.health = SP.act = null; SP.drv = 'mpl'; $('#spQ').value = ''; if(GS.sku || GS.text){ setGS({}); return; } onScope(); };
  $('#spCrumbs').onclick = e => { const b = e.target.closest('[data-crumb]'); if(!b) return; const c = b.dataset.crumb;
    if(c === 'gs'){ setGS({}); return; }
    if(c === 'all'){ SP.mpl = SP.spl = ''; SP.drv = 'mpl'; } else if(c === 'mpl'){ SP.spl = ''; SP.drv = 'spl'; }
    else if(c === 'spl'){ SP.spl = ''; SP.drv = SP.mpl ? 'spl' : 'mpl'; } else if(c === 'exSpt') SP.exSpt = false; else if(c === 'q'){ SP.q = ''; $('#spQ').value = ''; } else SP[c] = '';
    onScope(); };
  $('#spJump').onclick = e => { const a = e.target.closest('a'); if(!a) return; e.preventDefault(); spGoTo(a.getAttribute('href').slice(1)); };
  $('#spGrain').onclick = e => { const b = e.target.closest('[data-g]'); if(!b) return; SP.grain = b.dataset.g; spTrend(); };
  $('#spLevel').onclick = e => { const b = e.target.closest('[data-l]'); if(!b) return; SP.relLevel = b.dataset.l; spRel(); };
  $('#spH').onclick = e => { const b = e.target.closest('[data-h]'); if(!b) return; SP.h = +b.dataset.h; spInv(); };
  $('#spMover').onclick = e => { const b = e.target.closest('[data-m]'); if(!b) return; SP.mover = b.dataset.m; spMovers(); };
  $('#spDrvLevel').onclick = e => { const b = e.target.closest('[data-l]'); if(!b) return; SP.drv = b.dataset.l; spDrivers(); };
  $('#spHideNoData').onchange = () => { SP.hideNoData = $('#spHideNoData').checked; spPerfTable(); };
  $('#spHealth').onclick = e => { const b = e.target.closest('[data-t]'); if(!b) return; SP.health = b.dataset.t === 'clear' || SP.health === b.dataset.t ? null : b.dataset.t; spHealth(); spPerfTable(); };
  $('#spActs').onclick = e => { const b = e.target.closest('[data-a]'); if(!b) return; SP.act = b.dataset.a === 'clear' || SP.act === b.dataset.a ? null : b.dataset.a; spHealth(); spPerfTable(); };
  const onAct = e => { const b = e.target.closest('[data-act]'); if(!b) return; const a = b.dataset.act, i = a.indexOf(':'), kind = a.slice(0, i), val = a.slice(i + 1);
    if(kind === 'go') spGoTo(val);
    else if(kind === 'mpl'){ SP.mpl = val; SP.spl = ''; SP.drv = 'spl'; onScope(); }
    else if(kind === 'spl'){ SP.spl = val; SP.drv = 'sku'; onScope(); }
    else if(kind === 'sku') openSkuDetail(val);
    else if(kind === 'health'){ SP.health = val; SP.act = null; if(SP.mode === 'today'){ spHealth(); spPerfTable(); spGoTo('pbList'); } else spSetMode('today', 'pbList'); }
    else if(kind === 'mode') spSetMode(val); };
  $('#spInsights').onclick = onAct; $('#spBRead').onclick = onAct;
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
  opts('#spCh', uq(ROWS, 'channel'), SP.ch); opts('#spLc', uq(ROWS, 'lifecycle'), SP.lc);
  $('#spExSpt').checked = SP.exSpt; $('#spCompare').value = SP.compare;
  if(document.activeElement !== $('#spQ')) $('#spQ').value = SP.q;
  $('#spFrom').value = SP.from; $('#spTo').value = SP.to; const mx = V2.state.maxDate || ''; $('#spFrom').max = mx; $('#spTo').max = mx;
  $$('#spPresets .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.p === SP.period));
  $$('#spBPer .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.b === SP.bPeriod));
  const w = spWin(); $('#spBWin').textContent = `${dm(w.f1)} → ${dm(w.t1)} so với ${dm(w.f2)} → ${dm(w.t2)}`;
}
function spModeUi(){
  const a = SP.mode !== 'today';
  $('#ppA').hidden = !a; $('#ppB').hidden = a;
  $$('#spMode [data-mode]').forEach(b => { const on = (b.dataset.mode === 'today') !== a; b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1; });
  $$('#ppScope .pp-time').forEach(g => { g.hidden = (g.dataset.for === 'today') === a; });
  $('#spJump').innerHTML = JUMPS[a ? 'period' : 'today'].map(([id, l]) => `<a href="#${id}">${l}</a>`).join('');
}
// the two 7-day windows of the old Product Performance trend rule, ending on the latest data date
function spWin(){ const mx = V2.state.maxDate || todayISO(); return {f1: addDaysIso(mx, -6), t1: mx, f2: addDaysIso(mx, -13), t2: addDaysIso(mx, -7)}; }
function spComparePeriod(){
  if(SP.compare === 'yoy') return [addMonths(SP.from, -12), addMonths(SP.to, -12)];
  const n = daysBetweenInclusive(SP.from, SP.to); return [addDaysIso(SP.from, -n), addDaysIso(SP.from, -1)];
}
function spScope(ignore){
  return ROWS.filter(r => (!SP.pic || r.pic === SP.pic) && (!SP.mpl || r.mainPL === SP.mpl) && (ignore === 'spl' || !SP.spl || r.subPL === SP.spl) && (!SP.ch || r.channel === SP.ch) && (!SP.lc || (r.lifecycle || '') === SP.lc)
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

// GMV bridge: GMV = glance views × CR × ASP on the sales that have glance views, plus the
// sales without (SKU/days with no glance view, e.g. SPT). LMDI split: the parts add up exactly to the change.
function decomp(c, p){
  const parts = a => { const u = +a.units || 0, g = +a.gmv || 0, gv = +a.glance_views || 0, gu = GV_RPC ? (+a.gv_units || 0) : u;
    const asp = u > 0 ? g / u : 0, ok = gv > 0 && gu > 0 && asp > 0, ggv = ok ? gu * asp : 0;
    return {g, gv, cr: gv > 0 ? gu / gv : 0, asp, ggv, non: g - ggv, ok}; };
  const a = parts(c), b = parts(p), out = {d: a.g - b.g, tr:0, cr:0, asp:0, non: a.non - b.non, na:false};
  if(a.ok && b.ok){ const L = Math.abs(a.ggv - b.ggv) < 1e-9 ? a.ggv : (a.ggv - b.ggv) / Math.log(a.ggv / b.ggv);
    out.tr = L * Math.log(a.gv / b.gv); out.cr = L * Math.log(a.cr / b.cr); out.asp = L * Math.log(a.asp / b.asp); }
  else if((a.g > 0 && a.gv <= 0) || (b.g > 0 && b.gv <= 0)) out.na = true;   // sold but no glance views recorded on one side
  else out.tr = a.ggv - b.ggv;                                                // listing started or stopped selling
  return out;
}
const FACT = [['tr','traffic (glance views)'],['cr','chuyển đổi (CR)'],['asp','giá bán (ASP)']];
const mainFactor = D => { if(D.na) return ''; const sg = Math.sign(D.d) || 1, f = FACT.filter(x => Math.sign(D[x[0]]) === sg).sort((a, b) => Math.abs(D[b[0]]) - Math.abs(D[a[0]]))[0]; return f && Math.abs(D[f[0]]) >= 1 ? f[1] : ''; };
function drawWf(id, g0, g1, D, l0, l1){
  const el = $('#' + id); if(window.Plotly && el.data) Plotly.purge(el);
  if(!(g0 > 0) || D.na){ el.innerHTML = `<div class="v2-note pp-empty">${!(g0 > 0) ? 'Kỳ so sánh không có doanh số, không phân rã được.' : 'Một trong hai kỳ có doanh số nhưng không có glance view, nên không tách được traffic và chuyển đổi.'}</div>`; return; }
  const steps = [['Traffic (GV)', D.tr], ['Chuyển đổi (CR)', D.cr], ['Giá bán (ASP)', D.asp]]; if(Math.abs(D.non) >= 1) steps.push(['Không có GV', D.non]);
  const lv = [g0]; steps.forEach(s => lv.push(lv[lv.length - 1] + s[1])); lv.push(g1);
  const lo = Math.min(...lv), hi = Math.max(...lv), span = Math.max(hi - lo, hi * .04);
  draw(id, [{type:'waterfall', x:[l0, ...steps.map(s => s[0]), l1], y:[g0, ...steps.map(s => s[1]), g1], measure:['absolute', ...steps.map(() => 'relative'), 'total'],
    text:[f$(g0), ...steps.map(s => sgn$(s[1])), f$(g1)], textposition:'outside', cliponaxis:false, textfont:{size:11, color:PAL.ink},
    connector:{line:{color:'#C9CED6', width:1, dash:'dot'}}, increasing:{marker:{color:PAL.good}}, decreasing:{marker:{color:PAL.crit}}, totals:{marker:{color:'#2a78d6'}},
    hovertemplate:'%{x}: %{text}<extra></extra>'}],
    lay({showlegend:false, height:330, margin:{l:56, r:10, t:22, b:36}, xaxis:ax({tickfont:{size:11, color:PAL.ink}}), yaxis:ax({tickprefix:'$', tickformat:'~s', range:[Math.max(0, lo - span * .9), hi + span * .45]})}));
}
const WF_HOWTO = `<span class="pp-info" tabindex="0" role="button" aria-label="Cách tính phân rã GMV" aria-describedby="__ID__"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="7.25" y="7" width="1.5" height="4.5" rx=".6" fill="currentColor"/><circle cx="8" cy="4.9" r=".95" fill="currentColor"/></svg><span class="pp-info-pop" role="tooltip" id="__ID__"><b>Cách tính</b> (trên tổng của nhóm đang lọc, kỳ này so với kỳ so sánh)<ul><li>CR = units ÷ glance views (chỉ units của ngày có GV); ASP = GMV ÷ units; GMV có GV = GV × CR × ASP.</li><li>Mỗi cột = L × ln(chỉ số kỳ này ÷ kỳ so sánh), với L = (G₁ − G₀) ÷ ln(G₁ ÷ G₀) và G = GMV có GV. Vì ln GV + ln CR + ln ASP = ln G nên ba cột cộng lại đúng bằng G₁ − G₀, không có phần dư.</li><li>Không có GV = phần doanh số không có GV kỳ này − kỳ so sánh.</li><li>Cách đọc: “Traffic −$10K” nghĩa là nếu chỉ lượt xem thay đổi, CR và giá giữ nguyên, thì GMV đổi khoảng −$10K.</li><li>Vì tính trên tổng nhóm, CR và ASP gồm cả thay đổi cơ cấu sản phẩm (SKU rẻ bán nhiều lên thì ASP nhóm giảm dù không SKU nào giảm giá). Muốn biết SKU nào kéo số, xem bảng Đóng góp ở cấp SKU: cột Do traffic / Do CR / Do giá được tính riêng cho từng SKU.</li><li>Một kỳ có doanh số mà không có GV: không tách được. Một bên không có doanh số (listing mới hoặc đã ngừng bán): toàn bộ phần chênh tính vào Traffic.</li></ul></span></span>`;
const wfNote = (to) => `GMV = Glance views × CR × ASP. Mỗi cột giữa là phần GMV thay đổi do một yếu tố; các phần cộng lại đúng bằng mức thay đổi (phân rã LMDI). “Không có GV” = doanh số của SKU hoặc ngày không ghi nhận glance view (vd. kênh SPT). Trục dọc không bắt đầu từ 0.${V2.state.gvMax && to > V2.state.gvMax ? ` Glance view chỉ có tới ${dm(V2.state.gvMax)}; doanh số sau ngày đó nằm ở “Không có GV”.` : ''}`;
const insList = out => out.length ? '<ul class="pp-ins">' + out.map(o => `<li><button type="button" class="pp-ins-i ${o.sev}" data-act="${esc(o.act)}"><span class="dot" aria-hidden="true"></span><span>${o.html}</span></button></li>`).join('') + '</ul>'
  : '<div class="v2-note">Không có tín hiệu nổi bật trong phạm vi đang lọc.</div>';
const decTxt = D => D.na ? '' : `: traffic ${sgn$(D.tr)}, chuyển đổi ${sgn$(D.cr)}, giá ${sgn$(D.asp)}${Math.abs(D.non) >= 1 ? `, không có GV ${sgn$(D.non)}` : ''}`;

async function renderSP(refetch = true){
  if(!SPbuilt) spBuild();
  if(SP.period !== 'custom') [SP.from, SP.to] = periodRange(SP.period);   // follows the latest data date
  spSelects(); spModeUi();
  if(!V2.state.schemaOk) $('#spSchema').innerHTML = schemaHint;
  const tok = ++SP.tok, mx = V2.state.maxDate || todayISO();
  if(refetch || SP.wKey !== mx){
    try { const w = spWin(), [w1, w2] = await Promise.all([rpcMap(w.f1, w.t1), rpcMap(w.f2, w.t2)]);
      if(tok !== SP.tok) return; SP.w1 = new Map(w1.map(r => [r.sku, r])); SP.w2 = new Map(w2.map(r => [r.sku, r])); SP.wKey = mx; }
    catch(e){ if(tok !== SP.tok) return; console.error(e); if(missingSchema(e)) $('#spSchema').innerHTML = schemaHint; toast('Không tải được dữ liệu 7 ngày: ' + (e.message || e)); }
  }
  if(tok !== SP.tok) return;
  if(SP.mode === 'today') await renderB(refetch, tok); else await renderA(refetch, tok);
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
  const chips = [SP.pic && chip('pic', 'PIC: ' + SP.pic), (!SP.mpl && SP.spl) && chip('spl', 'Old PL: ' + SP.spl), SP.ch && chip('ch', 'Channel: ' + SP.ch), SP.lc && chip('lc', 'Lifecycle: ' + SP.lc),
    SP.exSpt && chip('exSpt', 'Không gồm SPT'), SP.q && chip('q', 'Tìm: ' + SP.q), (GS.sku || GS.text) && chip('gs', 'Tìm toàn trang: ' + (GS.sku || GS.text))].filter(Boolean);
  const live = (SP.mode === 'today' ? V2.state.maxDate : SP.to) >= (V2.state.lockBefore || '9999') ? ' · tháng hiện tại cập nhật theo giờ' : '';
  let when;
  if(SP.mode === 'today'){ const w = spWin(), [bf, bt] = periodRange(SP.bPeriod); when = `Hành động hôm nay · trend ${dmy(w.f1)}→${dmy(w.t1)} so với ${dmy(w.f2)}→${dmy(w.t2)} · bảng ${dmy(bf)}→${dmy(bt)}`; }
  else { const [pf, pt] = spComparePeriod(); when = `Phân tích kỳ · ${dmy(SP.from)}→${dmy(SP.to)} so với ${dmy(pf)}→${dmy(pt)}`; }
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
  spTiles(scope); spWhy(scope); spTrend(); spDrivers(); spMovers(); spTree(); spYoy(); spCm3(); spBurnMap(); spBurnTable(); spRel(); spInv(); spSkuTable();
}
function spEnrich(scope){
  return scope.map(k => {
    const a = derive(addInto(emptyAgg(), SP.cur.get(k.sku) || {})), p = derive(addInto(emptyAgg(), SP.prev.get(k.sku) || {}));
    const vel = k.sig && isNum(k.sig.vel) ? k.sig.vel * 7 : 0, st = stockOf(k);
    return {...a, sku:k.sku, asin:k.asin, productName:k.productName, pic:k.pic, mainPL:k.mainPL, subPL:k.subPL, rrp:k.rrp, p,
      prevGmv:p.gmv, gmvD: p.gmv ? a.gmv / p.gmv - 1 : NaN, stock:st, cover: vel ? st / vel : (st > 0 ? Infinity : NaN), docDays:k.docDays, docBand:k.docBand, ...trendOf(k.sku)};
  });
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
  if(!(c.glance_views > 0)) return `<div class="tile">${lbl}<div class="v">—</div><div class="d"><span title="File daily có glance view${gvMax ? ' tới ' + dm(gvMax) : ''}; các ngày sau đó nạp từ file hourly (không có cột glance view)">kỳ này chỉ có file hourly (không có GV)${gvMax ? ' · GV có tới ' + dm(gvMax) : ''}</span></div>${sp}</div>`;
  const partial = gvMax && to > gvMax;
  if(k === 'glance_views' && partial) return `<div class="tile">${lbl}<div class="v">${M[k].f(c[k])}</div><div class="d"><span>chỉ tính tới ${dm(gvMax)} (sau đó file hourly không có GV)</span></div>${sp}</div>`;
  return `<div class="tile">${lbl}<div class="v">${M[k].f(c[k])}</div><div class="d">${deltaHtml(c[k], p[k], M[k].inv, M[k].rate)}<span>${cmpLabel}${partial ? ' · tính trên ngày có GV (tới ' + dm(gvMax) + ')' : ''}</span></div>${sp}</div>`;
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
const KPI_MORE = ['mkt','ads','tacos','acos','ctr','acr','promo','promoGmv','ads_units','glance_views','cr'];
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
async function spTiles(scope){
  const c = aggFor(scope, SP.cur), p = aggFor(scope, SP.prev), cmp = cmpLabel();
  const tile = (k, big) => {
    if(k === 'glance_views' || k === 'cr') return gvTile(k, c, p, SP.to, cmp, true);
    let d = deltaHtml(c[k], p[k], M[k].inv, M[k].rate), t = '';
    if(!M[k].rate && isNum(c[k]) && isNum(p[k]) && p[k] > 0 && p[k] < Math.abs(c[k]) * .05){ d = '<span class="dl flat">kỳ so sánh ≈ 0</span>'; t = ` title="Kỳ so sánh chỉ có ${esc(M[k].f(p[k]))}, % thay đổi không có ý nghĩa"`; }
    return `<div class="tile${big ? ' pp-kpi' : ''}"${t}><div class="k">${M[k].l}</div><div class="v">${M[k].f(c[k])}</div><div class="d">${d}<span>${cmp}${big ? ' · ' + M[k].f(p[k]) : ''}</span></div><div class="spk" data-k="${k}"></div></div>`;
  };
  const grow = SP.rows.filter(r => r.prevGmv > 0 && r.gmv - r.prevGmv > 0).length, decl = SP.rows.filter(r => r.prevGmv > 0 && r.gmv - r.prevGmv < 0).length;
  $('#spTiles').innerHTML = KPI_MAIN.map(k => tile(k, true)).join('');
  $('#spStrip').innerHTML = `<div class="pp-strip-l">Chỉ số phụ<small>${cmp}</small></div>` + KPI_MORE.map(k => stripCell(k, c, p)).join('') +
    `<div class="pp-sc" title="Số SKU có GMV ở kỳ so sánh mà GMV kỳ này cao hơn / thấp hơn"><span class="k">SKU tăng / giảm</span><b><span class="pp-pos">${grow}</span> / <span class="pp-neg">${decl}</span></b><span class="pp-sc-n">SKU có data kỳ so sánh</span></div>`;
  const tok = SP.tok;
  try {
    const to = SP.to, from = addMonths(to.slice(0, 8) + '01', -11);
    const tr = await rpcAll('sales_trend', {p_from: from, p_to: to, p_grain: 'month', p_skus: skuParam(scope)});
    if(tok !== SP.tok) return;
    const rows = tr.map(r => derive(addInto(emptyAgg(), withCm3Trend(r, scope))));
    $$('#ppA .pp-kpis .spk').forEach(el => { el.innerHTML = spark(rows.map(a => a[el.dataset.k]), '#2a78d6'); el.title = '12 tháng gần nhất'; });
  } catch(e){ console.warn(e); }
}

// ---- Vì sao GMV thay đổi: bridge + the few facts worth acting on, each one a shortcut ----
function spWhy(scope){
  const c = aggFor(scope, SP.cur), p = aggFor(scope, SP.prev), D = decomp(c, p);
  $('#spWfTitle').textContent = `Phân rã thay đổi GMV ${cmpLabel()}`;
  $('#spWfHint').innerHTML = wfNote(SP.to);
  drawWf('spWf', p.gmv, c.gmv, D, SP.compare === 'yoy' ? 'GMV năm trước' : 'GMV kỳ trước', 'GMV kỳ này');
  const out = [], sum = (rs, f) => rs.reduce((t, r) => t + (f(r) || 0), 0);
  if(p.gmv > 0){
    const d = c.gmv - p.gmv;
    out.push({sev: d < 0 ? 'red' : 'green', html:`GMV ${d < 0 ? 'giảm' : 'tăng'} <b>${fP(Math.abs(c.gmv / p.gmv - 1))}</b> (${sgn$(d)}) ${cmpLabel()}${decTxt(D)}`, act:'go:paTrend'});
    const lvl = SP.spl ? 'sku' : SP.mpl ? 'spl' : 'mpl', kf = LVL[lvl][1], g = groupAgg(scope, kf, SP.cur), gp = groupAgg(scope, kf, SP.prev), z = derive(emptyAgg());
    const ds = [...g.keys()].map(k => ({k, D: decomp(g.get(k).a, gp.get(k) ? gp.get(k).a : z)})).sort((a, b) => d < 0 ? a.D.d - b.D.d : b.D.d - a.D.d);
    const top = ds[0];
    if(top && Math.sign(top.D.d) === Math.sign(d)){ const f = mainFactor(top.D);
      out.push({sev: d < 0 ? 'red' : 'green', html:`${d < 0 ? 'Giảm' : 'Tăng'} nhiều nhất ở ${LVL[lvl][0]} <b>${esc(top.k)}</b> (${sgn$(top.D.d)})${f ? ', chủ yếu do ' + f : ''}`, act: lvl + ':' + top.k}); }
  }
  const stopped = SP.rows.filter(r => r.prevGmv > 50 && r.gmv <= 0);
  if(stopped.length) out.push({sev:'red', html:`<b>${stopped.length} SKU</b> không còn doanh số so với kỳ so sánh (kỳ so sánh ${f$(sum(stopped, r => r.prevGmv))})`, act:'go:paDrivers'});
  if(SP.burn.size) out.push({sev:'amber', html:`<b>${SP.burn.size} SKU</b> chi MKT cao nhưng CM3 thấp (MKT ${f$(sum(SP.rows.filter(r => SP.burn.has(r.sku)), r => r.mkt))})`, act:'go:paProfit'});
  const inv = invRows().rows, short = inv.filter(r => r.status === 'short').length;
  if(short) out.push({sev:'amber', html:`<b>${short} ${inv[0].n === 1 && (SP.mpl || SP.spl || GS.sku) ? 'SKU' : 'Main PL'}</b> sẽ thiếu hàng trong ${SP.h} tuần tới theo dự phóng tồn kho`, act:'go:paInv'});
  const risk = SP.rows.filter(HEALTH_BY.atRisk.t), dec = SP.rows.filter(HEALTH_BY.Declining.t);
  if(risk.length) out.push({sev:'red', html:`<b>${risk.length} SKU</b> sắp hết hoặc đã hết hàng (OOS / dưới 14 ngày tồn) · mở ở Hành động hôm nay`, act:'health:atRisk'});
  if(dec.length) out.push({sev:'red', html:`<b>${dec.length} SKU</b> giảm hơn 15% trong 7 ngày gần nhất · mở ở Hành động hôm nay`, act:'health:Declining'});
  $('#spInsights').innerHTML = insList(out);
}

function spGrain(){
  if(SP.grain !== 'auto') return SP.grain;
  const n = daysBetweenInclusive(SP.from, SP.to);
  return n <= 62 ? 'day' : n <= 400 ? 'week' : 'month';
}
async function spTrend(){
  $$('#spGrain .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.g === SP.grain));
  const rateColors = CAT5.slice(0, 3);
  chipRow($('#spAbs'), ABS_KEYS.map(k => ({k, l:M[k].l})), m => m.k === SP.abs, m => { SP.abs = m.k; spTrend(); });
  chipRow($('#spRates'), RATE_KEYS.map(k => ({k, l:M[k].l})), m => SP.rates.includes(m.k), m => { if(SP.rates.includes(m.k)) SP.rates = SP.rates.filter(x => x !== m.k); else { SP.rates.push(m.k); if(SP.rates.length > 3) SP.rates.shift(); } spTrend(); }, m => rateColors[SP.rates.indexOf(m.k)]);
  const scope = spScope(); const g = spGrain();
  const skus = skuParam(scope);
  const [pf, pt] = spComparePeriod();
  let cur, prev; const tt = SP.trTok = (SP.trTok || 0) + 1;
  try { [cur, prev] = await Promise.all([rpcAll('sales_trend', {p_from: SP.from, p_to: SP.to, p_grain: g, p_skus: skus}), rpcAll('sales_trend', {p_from: pf, p_to: pt, p_grain: g, p_skus: skus})]); }
  catch(e){ if(tt === SP.trTok) $('#spTrend').innerHTML = '<div class="notice">Không tải được trend: ' + esc(e.message || e) + '</div>'; return; }
  if(tt !== SP.trTok) return;   // a newer request (grain, chip, scope) is on its way
  const shift = SP.compare === 'yoy' ? (g === 'month' ? (iso => addMonths(iso, 12)) : (iso => addDaysIso(iso, 364))) : (iso => addDaysIso(iso, daysBetweenInclusive(SP.from, SP.to)));
  const prevBy = new Map(prev.map(r => [ g === 'month' ? shift(r.period) : (g === 'week' ? sundayOf(shift(r.period)) : shift(r.period)), derive(addInto(emptyAgg(), withCm3Trend(r, scope)))]));
  const cA = cur.map(r => derive(addInto(emptyAgg(), withCm3Trend(r, scope))));
  const x = cur.map(r => r.period);
  const am = M[SP.abs]; const money = ['gmv','mkt','ads','promo','cm3','asp'].includes(SP.abs);
  const fmtX = g === 'month' ? '%b-%y' : '%d/%m';
  const data = [
    {type:'bar', x, y:cA.map(a => a[SP.abs]), name:am.l + ' kỳ này', marker:{color:'#2a78d6'}, xaxis:'x', yaxis:'y', hovertemplate:`%{x|${g === 'month' ? '%b-%Y' : '%d/%m/%Y'}}<br>${am.l}: ${money ? '$' : ''}%{y:,.${SP.abs === 'asp' ? 2 : 0}f}<extra></extra>`},
    {type:'scatter', mode:'lines+markers', x, y:x.map(p => { const a = prevBy.get(p); return a ? a[SP.abs] : null; }), name:am.l + (SP.compare === 'yoy' ? ' năm trước' : ' kỳ trước'), line:{color:'#8A94A3', width:1.6, dash:'dot'}, marker:{size:4, color:'#8A94A3'}, xaxis:'x', yaxis:'y', hovertemplate:`${SP.compare === 'yoy' ? 'LY' : 'Kỳ trước'}: ${money ? '$' : ''}%{y:,.${SP.abs === 'asp' ? 2 : 0}f}<extra></extra>`},
  ];
  SP.rates.forEach((k, i) => data.push({type:'scatter', mode:'lines+markers', x, y:cA.map(a => a[k]), name:M[k].l, line:{color:rateColors[i], width:2}, marker:{size:6, color:rateColors[i], line:{width:1.5, color:'#fff'}}, xaxis:'x', yaxis:'y2', hovertemplate:`${M[k].l}: %{y:.${k === 'cr' || k === 'ctr' ? 2 : 1}%}<extra></extra>`}));
  draw('spTrend', data, lay({
    grid:{rows:2, columns:1, subplots:[['xy'],['xy2']], roworder:'top to bottom'},
    xaxis:ax({anchor:'y2', type:'date', tickformat:fmtX}), yaxis:ax({domain:[.44, 1], title:{text:am.l, font:{color:PAL.muted, size:11}}, tickprefix:money ? '$' : '', tickformat:SP.abs === 'asp' ? ',.0f' : '~s', rangemode:'tozero'}),
    yaxis2:ax({domain:[0, .36], title:{text:'Tỷ lệ', font:{color:PAL.muted, size:11}}, tickformat:'.0%', rangemode:'tozero'}),
    hovermode:'x unified', bargap:.3, margin:{l:62, r:16, t:8, b:60}, legend:{orientation:'h', y:-.14, x:0, font:{color:PAL.muted, size:11}},
  }));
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
  let items = [...cur].map(([k, e]) => { const pe = prev.get(k), pa = pe ? pe.a : z, pg = pa.gmv; return {k, n:e.rows.length, name: SP.drv === 'sku' ? e.rows[0].productName || '' : '', a:e.a, pg, d:e.a.gmv - pg, dp: pg ? e.a.gmv / pg - 1 : NaN, D:decomp(e.a, pa)}; })
    .filter(x => x.a.gmv > 0 || x.pg > 0);
  const T = decomp(c, p), totD = c.gmv - p.gmv;
  const sk = SP.drvSort === 'auto' ? (totD < 0 ? 'd' : 'dr') : SP.drvSort, by = f => (a, b) => f(a) - f(b);
  const srt = {gmv:(a, b) => b.a.gmv - a.a.gmv, d:by(x => x.d), dr:(a, b) => b.d - a.d, dp:by(x => isNum(x.dp) ? x.dp : 1e9), name:(a, b) => String(a.k).localeCompare(String(b.k)),
    tr:by(x => x.D.tr), cr:by(x => x.D.cr), asp:by(x => x.D.asp), non:by(x => x.D.non)}[sk] || ((a, b) => b.a.gmv - a.a.gmv);
  items.sort(srt);
  const total = items.length, cut = SP.drv === 'sku' ? 60 : 999; items = items.slice(0, cut);
  const maxD = Math.max(1, ...items.map(x => Math.abs(x.d)));
  $('#spDrvTitle').textContent = 'Theo ' + lname + (SP.spl ? ' trong ' + SP.spl : SP.mpl ? ' trong ' + SP.mpl : '');
  $('#spDrvHint').innerHTML = `Δ GMV = thay đổi ${SP.compare === 'yoy' ? 'so với cùng kỳ năm trước' : 'so với kỳ liền trước'} (thanh trái giảm, phải tăng), tách thành phần do traffic (glance views), chuyển đổi (CR), giá bán (ASP) và doanh số không có GV; yếu tố lớn nhất của mỗi dòng in đậm. ${SP.drv === 'sku' ? 'Bấm một SKU để mở chi tiết.' : 'Bấm một dòng để đi sâu một cấp.'} Mặc định xếp theo mức đóng góp vào thay đổi; bấm tiêu đề cột để sắp xếp khác.${total > cut ? ` Hiện ${cut}/${total} SKU theo thứ tự đang chọn (đủ danh sách ở Bảng SKU).` : ''}`;
  const arrow = k => sk === k ? ' ▾' : (k === 'd' && sk === 'dr') ? ' ▴' : '';
  const dcell = (d, pg) => `<div class="pp-dcell"><div class="pp-div"><span class="bar ${d < 0 ? 'neg' : 'pos'}" style="width:${(Math.abs(d) / maxD * 50).toFixed(1)}%"></span></div><span class="pp-dv ${d < 0 ? 'neg' : d > 0 ? 'pos' : ''}">${pg || d ? sgn$(d) : '—'}</span></div>`;
  const pct = x => isNum(x.dp) ? `<span class="${x.dp < 0 ? 'pp-neg' : 'pp-pos'}">${x.dp >= 0 ? '+' : ''}${(x.dp * 100).toFixed(1)}%</span>` : (x.a.gmv > 0 ? '<span class="v2-note">mới</span>' : '—');
  const fcells = D => { if(D.na) return '<td class="num v2-note" colspan="3" title="Một trong hai kỳ có doanh số nhưng không có glance view">không tách được</td>' + `<td class="num">${sgn$(D.non)}</td>`;
    const big = mainFactor(D); return FACT.map(([k, l]) => { const v = D[k]; return `<td class="num"><span class="${v < -.5 ? 'pp-neg' : v > .5 ? 'pp-pos' : 'v2-note'}${l === big && Math.abs(v) >= 1 ? ' pp-strong' : ''}">${Math.abs(v) < .5 ? '0' : sgn$(v)}</span></td>`; }).join('') + `<td class="num v2-note">${Math.abs(D.non) < .5 ? '0' : sgn$(D.non)}</td>`; };
  const th = (k, l, cls, tip) => `<th${k ? ` data-s="${k}"` : ''} class="${cls || ''}"${tip ? ` title="${esc(tip)}"` : ''}>${l}${k ? arrow(k) : ''}</th>`;
  $('#spDrv').innerHTML = `<thead><tr>${th('name', lname)}${th('gmv', 'GMV', 'num')}${th('d', 'Δ GMV ' + cmpLabel(), '', 'Bấm lần nữa để đảo chiều')}${th('dp', 'Δ %', 'num')}${th('tr', 'Do traffic', 'num', 'Phần Δ GMV do glance views thay đổi')}${th('cr', 'Do CR', 'num', 'Phần Δ GMV do tỷ lệ chuyển đổi (units/GV) thay đổi')}${th('asp', 'Do giá', 'num', 'Phần Δ GMV do ASP thay đổi')}${th('non', 'Không có GV', 'num', 'Thay đổi của doanh số không ghi nhận glance view (vd. SPT)')}${th('', '%MKT/GMV', 'num')}${th('', 'CM3 %', 'num')}</tr></thead><tbody>
    <tr class="pp-tot"><td><b>Tổng</b> <span class="v2-note">${scope.length} SKU</span></td><td class="num"><b>${f$(c.gmv)}</b></td><td><div class="pp-dcell"><span class="v2-note">tổng</span><span class="pp-dv ${totD < 0 ? 'neg' : totD > 0 ? 'pos' : ''}">${p.gmv || totD ? sgn$(totD) : '—'}</span></div></td><td class="num">${pct({dp: p.gmv ? c.gmv / p.gmv - 1 : NaN, a:c})}</td>${fcells(T)}<td class="num">${fP(c.mktGmv)}</td><td class="num">${fP(c.cm3Pct)}</td></tr>` +
    items.map(x => `<tr class="clickable${x.k === SP.mpl || x.k === SP.spl ? ' sel' : ''}" tabindex="0" data-k="${esc(x.k)}" title="${esc(isNum(totD) && totD ? `Đóng góp ${fP(x.d / totD, 0)} vào tổng thay đổi ${sgn$(totD)}` : '')}">
      <td class="pp-drv-nm"><span class="t">${esc(x.k)}</span>${x.name ? `<span class="v2-note">${esc(x.name.slice(0, 44))}</span>` : `<span class="v2-note">${x.n} SKU</span>`}<div class="pp-share"><span style="width:${(c.gmv ? Math.max(0, x.a.gmv) / c.gmv * 100 : 0).toFixed(1)}%"></span></div></td>
      <td class="num">${f$(x.a.gmv)}</td><td>${dcell(x.d, x.pg)}</td><td class="num">${pct(x)}</td>${fcells(x.D)}<td class="num">${fP(x.a.mktGmv)}</td><td class="num">${fP(x.a.cm3Pct)}</td></tr>`).join('') + '</tbody>';
  $$('#spDrv th[data-s]').forEach(t => t.onclick = () => { const s = t.dataset.s; SP.drvSort = s === 'd' && sk === 'd' ? 'dr' : s; spDrivers(); });
  $$('#spDrv tr.clickable').forEach(tr => tr.onclick = () => { const k = tr.dataset.k;
    if(SP.drv === 'mpl'){ SP.mpl = k; SP.spl = ''; SP.drv = 'spl'; }
    else if(SP.drv === 'spl'){ SP.spl = k; SP.drv = 'sku'; }
    else { openSkuDetail(k); return; }
    SP.invSel = null; renderSP(false); });
}
// ---- Product mix (treemap of the old Sales Performance tab) ----
// ---- SKU kéo giảm / kéo tăng: top 10 each way, period vs comparison or last 7 days vs the 7 before ----
function spMovers(){
  $$('#spMover .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.m === (SP.mover || 'cmp')));
  const cmp = SP.mover !== '7d', w = spWin();
  const xs = SP.rows.filter(r => cmp || r.trendLabel !== 'N/A').map(r => { const now = cmp ? r.gmv : r.t7, was = cmp ? r.prevGmv : r.p7; return {r, now, was, d: +(now - was).toFixed(2)}; });
  const dn = xs.filter(x => x.d < 0).sort((a, b) => a.d - b.d).slice(0, 10), up = xs.filter(x => x.d > 0).sort((a, b) => b.d - a.d).slice(0, 10);
  const maxD = Math.max(1, ...[...dn, ...up].map(x => Math.abs(x.d)));
  const stopped = cmp ? xs.filter(x => x.was > 50 && x.now <= 0).sort((a, b) => b.was - a.was) : [];
  $('#spMoverHint').innerHTML = (cmp ? `GMV kỳ đang xem so với ${SP.compare === 'yoy' ? 'cùng kỳ năm trước' : 'kỳ liền trước'}, xếp theo $ thay đổi.` : `GMV ${dm(w.f1)}→${dm(w.t1)} so với ${dm(w.f2)}→${dm(w.t2)}, xếp theo $ thay đổi.`) + ' Bấm một SKU để mở chi tiết.' +
    (stopped.length ? ` <b>${stopped.length} SKU không còn doanh số</b> (kỳ so sánh ${f$(stopped.reduce((t, x) => t + x.was, 0))}): ${stopped.slice(0, 8).map(x => esc(x.r.sku)).join(', ')}${stopped.length > 8 ? '…' : ''}.` : '');
  const item = x => `<div class="pp-mv" role="button" tabindex="0" data-sku="${esc(x.r.sku)}" title="${esc(x.r.productName || '')} · ${esc(x.r.pic || '')} · ${f$(x.was)} → ${f$(x.now)}">
    <div class="nm"><b>${esc(x.r.sku)}</b>${SP.pic ? '' : `<small>${esc(x.r.pic || '')}</small>`}<span>${esc(x.r.productName || '')}</span></div>
    <div class="pp-mv-bar"><span class="${x.d < 0 ? 'neg' : 'pos'}" style="width:${(Math.abs(x.d) / maxD * 100).toFixed(1)}%"></span></div>
    <div class="num ${x.d < 0 ? 'pp-neg' : 'pp-pos'}">${sgn$(x.d)}</div><div class="num pc">${x.was > 0 ? (x.d >= 0 ? '+' : '') + (x.d / x.was * 100).toFixed(0) + '%' : 'mới'}</div></div>`;
  $('#spMovers').innerHTML = `<div class="pp-mvcol"><div class="pp-mv-h neg">Kéo giảm</div>${dn.map(item).join('') || '<div class="v2-note pp-mv-empty">Không có SKU giảm trong phạm vi này.</div>'}</div>
    <div class="pp-mvcol"><div class="pp-mv-h pos">Kéo tăng</div>${up.map(item).join('') || '<div class="v2-note pp-mv-empty">Không có SKU tăng trong phạm vi này.</div>'}</div>`;
  $$('#spMovers .pp-mv').forEach(el => { el.onclick = () => openSkuDetail(el.dataset.sku); el.onkeydown = e => { if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); openSkuDetail(el.dataset.sku); } }; });
}
function spTree(){
  // Main PL → Old PL. Each Main PL gets its own colour (the Inventory tab's palette, ranked by GMV;
  // past the 7th the groups are grey), Old PL tiles sit inside it. CM3 % is in every label and tooltip.
  const scope = spScope('spl');
  const cur = groupAgg(scope, r => (r.mainPL || '(trống)') + '\u0001' + (r.subPL || '(trống)'), SP.cur), prev = groupAgg(scope, r => (r.mainPL || '(trống)') + '\u0001' + (r.subPL || '(trống)'), SP.prev);
  const mains = new Map();
  [...cur].filter(([, e]) => e.a.gmv > 0).forEach(([k, e]) => { const [m, sp] = k.split('\u0001'); if(!mains.has(m)) mains.set(m, {gmv:0, kids:[]}); const M_ = mains.get(m); M_.gmv += e.a.gmv; M_.kids.push({k, sp, e, p: prev.get(k)}); });
  const ranked = [...mains.entries()].sort((x, y) => y[1].gmv - x[1].gmv);
  const CAT8 = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6'], GREY = '#A3ACB8', darkText = new Set(['#eda100', '#e87ba4', GREY]);
  const mAgg = new Map([...groupAgg(scope, r => r.mainPL || '(trống)', SP.cur)]), mPrev = groupAgg(scope, r => r.mainPL || '(trống)', SP.prev);
  const ids = [], labels = [], parents = [], values = [], colors = [], text = [], tcol = [], lw = [], lc = [], cd = [];
  const cdOf = (a, p) => [a.gmv, a.units, a.mktGmv, a.acos, a.cm3, a.cm3Pct, p && p.gmv ? a.gmv / p.gmv - 1 : NaN];
  ranked.forEach(([m, M_], i) => {
    const c = i < CAT8.length ? CAT8[i] : GREY, a = (mAgg.get(m) || {a:{}}).a, pm = mPrev.get(m);
    ids.push('M\u0001' + m); labels.push(m); parents.push(''); values.push(M_.gmv); colors.push(c); tcol.push(darkText.has(c) ? PAL.ink : '#fff');
    text.push(`<b>${esc(m)}</b> · ${f$(M_.gmv)}`); lw.push(SP.mpl === m ? 4 : 3); lc.push(SP.mpl === m ? '#FF7000' : '#fff'); cd.push(cdOf(a, pm && pm.a));
    M_.kids.sort((x, y) => y.e.a.gmv - x.e.a.gmv).forEach(kd => {
      ids.push('S\u0001' + kd.k); labels.push(kd.sp); parents.push('M\u0001' + m); values.push(kd.e.a.gmv); colors.push(c); tcol.push(darkText.has(c) ? PAL.ink : '#fff');
      text.push(`<b>${esc(kd.sp)}</b><br>${f$(kd.e.a.gmv)}<br>CM3 ${isNum(kd.e.a.cm3Pct) ? fP(kd.e.a.cm3Pct) : '—'}`);
      lw.push(SP.spl === kd.sp ? 4 : 1.5); lc.push(SP.spl === kd.sp ? '#FF7000' : 'rgba(255,255,255,.85)'); cd.push(cdOf(kd.e.a, kd.p && kd.p.a));
    });
  });
  const el = $('#spTree');
  if(!ids.length){ if(window.Plotly && el.data) Plotly.purge(el); el.innerHTML = '<div class="v2-note pp-empty">Không có doanh số trong phạm vi này.</div>'; return; }
  draw('spTree', [{
    type:'treemap', ids, labels, parents, values, branchvalues:'total', sort:false,
    marker:{colors, pad:{t:22, l:3, r:3, b:3}, line:{width:lw, color:lc}},
    customdata:cd, text, texttemplate:'%{text}', textposition:'top left',
    textfont:{family:'Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif', size:11.5, color:tcol},
    hovertemplate:'<b>%{label}</b><br>GMV: %{customdata[0]:$,.0f} (so sánh %{customdata[6]:+.1%})<br>Units: %{customdata[1]:,.0f}<br>%MKT/GMV: %{customdata[2]:.1%}<br>ACOS: %{customdata[3]:.1%}<br>CM3: %{customdata[4]:$,.0f} · %{customdata[5]:.1%}<extra>Bấm để lọc</extra>',
    tiling:{pad:2}, pathbar:{visible:false}, maxdepth:2,
  }], lay({margin:{l:0, r:0, t:0, b:0}, height:520}));
  if(el.removeAllListeners) el.removeAllListeners('plotly_treemapclick');
  if(el.on) el.on('plotly_treemapclick', ev => { const id = ev.points[0].id || '', [kind, m, sp] = id.split('\u0001');
    if(kind === 'M'){ SP.mpl = SP.mpl === m ? '' : m; SP.spl = ''; SP.drv = SP.mpl ? 'spl' : 'mpl'; }
    else if(kind === 'S'){ SP.spl = SP.spl === sp ? '' : sp; if(SP.spl) SP.drv = 'sku'; }
    else return false;
    SP.invSel = null; renderSP(false); return false; });
}
// ---- GMV growth of the 25 SKUs that moved most (the old Product Performance YoY chart; follows "So với") ----
function spYoy(){
  const cmpTxt = SP.compare === 'yoy' ? 'cùng kỳ năm trước' : 'kỳ liền trước';
  const pts = SP.rows.map(r => ({sku:r.sku, name:r.productName || '', gmv:r.gmv, ly:r.prevGmv, d:r.gmv - r.prevGmv, yoy: r.prevGmv ? r.gmv / r.prevGmv - 1 : NaN}));
  const stopped = pts.filter(p => p.ly > 50 && p.gmv <= 0).sort((a, b) => b.ly - a.ly);
  const y = pts.filter(p => p.ly > 50 && p.gmv > 0 && isNum(p.yoy)).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 25).sort((a, b) => a.yoy - b.yoy);
  $('#spYoyTitle').textContent = `Tăng trưởng GMV so với ${cmpTxt}`;
  $('#spYoyHint').innerHTML = `25 SKU thay đổi GMV lớn nhất (theo $), chỉ tính SKU còn bán kỳ này. Vạch giữa là 0%: phải tăng, trái giảm. Bấm một thanh để mở chi tiết SKU.${stopped.length ? ` <b>${stopped.length} SKU không còn doanh số</b> so với ${cmpTxt} (GMV kỳ so sánh ${f$(stopped.reduce((t, p) => t + p.ly, 0))}): ${stopped.slice(0, 8).map(p => esc(p.sku)).join(', ')}${stopped.length > 8 ? '…' : ''}.` : ''}`;
  if(!y.length){ const el = $('#spYoy'); if(window.Plotly && el.data) Plotly.purge(el); el.innerHTML = '<div class="v2-note pp-empty">Không có SKU nào có doanh số ở cả hai kỳ.</div>'; return; }
  draw('spYoy', [{type:'bar', orientation:'h', y:y.map(p => p.sku), x:y.map(p => Math.max(-1, Math.min(2, p.yoy))), marker:{color:y.map(p => p.yoy >= 0 ? '#2a78d6' : '#D64545')},
    text:y.map(p => (p.yoy >= 0 ? '+' : '') + (p.yoy * 100).toFixed(0) + '%'), textposition:'outside', textfont:{size:10, color:PAL.muted}, cliponaxis:false,
    customdata:y.map(p => [p.name.slice(0, 55), p.gmv, p.ly, p.d]), hovertemplate:`<b>%{y}</b> %{customdata[0]}<br>GMV %{customdata[1]:$,.0f} vs ${SP.compare === 'yoy' ? 'LY' : 'kỳ trước'} %{customdata[2]:$,.0f}<br>Δ %{customdata[3]:$,.0f}<extra></extra>`}],
    lay({xaxis:ax({tickformat:'.0%', zeroline:true, zerolinecolor:'#C9CED6', zerolinewidth:2, range:[-1.15, 2.25], title:{text:`${SP.compare === 'yoy' ? 'YoY' : 'So với kỳ trước'} % (cắt ở −100% / +200%)`, font:{size:11}}}), yaxis:ax({automargin:true, tickfont:{size:10}}), margin:{l:8, r:30, t:8, b:44}, showlegend:false, height:Math.max(520, y.length * 18 + 70),
      shapes:[{type:'rect', xref:'x', yref:'paper', x0:-1.15, x1:0, y0:0, y1:1, fillcolor:'rgba(214,69,69,.04)', line:{width:0}, layer:'below'}, {type:'rect', xref:'x', yref:'paper', x0:0, x1:2.25, y0:0, y1:1, fillcolor:'rgba(42,120,214,.04)', line:{width:0}, layer:'below'}]}));
  spClick('spYoy', ev => ev.points[0].y);
}
function spClick(id, skuOf){ const el = $('#' + id); if(el.removeAllListeners) el.removeAllListeners('plotly_click'); if(el.on) el.on('plotly_click', ev => { const s = skuOf(ev); if(s) openSkuDetail(s); }); }
// ---- CM3 vs GMV and the burn map (old Product Performance charts) ----
function spCm3(){
  const c = SP.rows.filter(r => isNum(r.cm3Pct) && r.gmv >= 50), mxM = Math.max(1, ...c.map(p => p.mkt)), mxA = Math.min(.5, Math.max(.05, ...c.map(p => Math.abs(p.cm3Pct)).filter(isNum)));
  const top = [...c].sort((a, b) => b.gmv - a.gmv).slice(0, 6).map(p => p.sku);
  if(!c.length){ const el = $('#pvCm3'); if(window.Plotly && el.data) Plotly.purge(el); el.innerHTML = '<div class="v2-note pp-empty">Không có SKU nào có cost stack và GMV ≥ $50.</div>'; return; }
  draw('pvCm3', [{type:'scatter', mode:'markers+text', x:c.map(p => p.gmv), y:c.map(p => p.cm3), text:c.map(p => top.includes(p.sku) ? p.sku : ''), textposition:'top center', textfont:{size:10, color:PAL.muted},
    marker:{size:c.map(p => 8 + 30 * Math.sqrt(Math.max(0, p.mkt) / mxM)), color:c.map(p => p.cm3Pct), colorscale:divScale, cmin:-mxA, cmax:mxA, cmid:0, opacity:.85, line:{width:1.4, color:'#fff'}, colorbar:{title:{text:'CM3 %', font:{size:10.5}}, tickformat:'.0%', thickness:10, len:.7, outlinewidth:0}},
    customdata:c.map(p => [p.sku, (p.productName || '').slice(0, 55), p.mkt, p.cm3Pct, p.mainPL]), hovertemplate:'<b>%{customdata[0]}</b> %{customdata[1]}<br>%{customdata[4]}<br>GMV %{x:$,.0f} · CM3 %{y:$,.0f} (%{customdata[3]:.1%})<br>MKT fee %{customdata[2]:$,.0f}<extra></extra>'}],
    lay({xaxis:ax({type:'log', tickprefix:'$', title:{text:'GMV (log)', font:{size:11}}}), yaxis:ax({tickprefix:'$', tickformat:'~s', title:{text:'CM3 $', font:{size:11}}}), shapes:[{type:'line', xref:'paper', yref:'y', x0:0, x1:1, y0:0, y1:0, line:{color:PAL.crit, width:1.3, dash:'dot'}}], margin:{l:60, r:8, t:8, b:46}, hovermode:'closest'}));
  spClick('pvCm3', ev => ev.points[0].customdata[0]);
}
function spBurnMap(){
  const b = SP.rows.filter(r => isNum(r.cm3Pct) && isNum(r.mktGmv) && r.gmv >= 100), {mM, mC} = SP.burnMed || {mM:0, mC:0};
  $('#pvBurnHint').innerHTML = `Mỗi chấm là một SKU có GMV ≥ $100 và cost stack. Vùng đỏ nhạt (góc dưới-phải) = %MKT/GMV trên trung vị (${fP(mM)}) nhưng CM3 % dưới trung vị (${fP(mC)}) của phạm vi đang lọc. Kích thước = GMV. Bấm một chấm để mở chi tiết SKU.`;
  if(!b.length){ const el = $('#pvBurn'); if(window.Plotly && el.data) Plotly.purge(el); el.innerHTML = '<div class="v2-note pp-empty">Không có SKU nào đủ điều kiện.</div>'; return; }
  const mxG = Math.max(1, ...b.map(p => p.gmv));
  draw('pvBurn', [{type:'scatter', mode:'markers', x:b.map(p => p.mktGmv), y:b.map(p => p.cm3Pct), marker:{size:b.map(p => 7 + 26 * Math.sqrt(p.gmv / mxG)), color:b.map(p => SP.burn.has(p.sku) ? '#D64545' : '#2a78d6'), opacity:.75, line:{width:1.3, color:'#fff'}},
    customdata:b.map(p => [p.sku, (p.productName || '').slice(0, 55), p.gmv, p.mkt]), hovertemplate:'<b>%{customdata[0]}</b> %{customdata[1]}<br>%MKT/GMV %{x:.1%} · CM3 %{y:.1%}<br>GMV %{customdata[2]:$,.0f} · MKT %{customdata[3]:$,.0f}<extra></extra>'}],
    lay({xaxis:ax({tickformat:'.0%', title:{text:'%MKT/GMV', font:{size:11}}}), yaxis:ax({tickformat:'.0%', title:{text:'CM3 %', font:{size:11}}}), showlegend:false, margin:{l:56, r:8, t:8, b:46}, hovermode:'closest',
      shapes:[{type:'rect', xref:'x', yref:'y', x0:mM, x1:Math.max(mM + .01, ...b.map(p => p.mktGmv)) * 1.05, y0:Math.min(mC - .01, ...b.map(p => p.cm3Pct)) * 1.1 - .02, y1:mC, fillcolor:'rgba(214,69,69,.07)', line:{width:0}, layer:'below'},
        {type:'line', xref:'x', yref:'paper', x0:mM, x1:mM, y0:0, y1:1, line:{color:'#D5D9DF', width:1.2}}, {type:'line', xref:'paper', yref:'y', x0:0, x1:1, y0:mC, y1:mC, line:{color:'#D5D9DF', width:1.2}}]}));
  spClick('pvBurn', ev => ev.points[0].customdata[0]);
}
function spBurnTable(){
  const rs = SP.rows.filter(r => SP.burn.has(r.sku)).sort((a, b) => b.mkt - a.mkt);
  $('#pvBurnTitle').textContent = `SKU chi MKT cao, CM3 thấp · ${rs.length} SKU`;
  $('#pvBurnTbl').innerHTML = '<thead><tr><th>SKU</th><th>Tên</th><th>PIC</th><th>Main PL</th><th class="num">GMV</th><th class="num">MKT fee</th><th class="num">%MKT/GMV</th><th class="num">CM3 %</th><th class="num">CM3 $</th></tr></thead><tbody>' +
    (rs.map(p => `<tr class="clickable" tabindex="0" data-sku="${esc(p.sku)}"><td><b>${esc(p.sku)}</b></td><td><span class="name-cell" title="${esc(p.productName)}">${esc((p.productName || '').slice(0, 60))}</span></td><td>${esc(p.pic || '')}</td><td>${esc(p.mainPL || '')}</td><td class="num">${f$(p.gmv)}</td><td class="num">${f$(p.mkt)}</td><td class="num pp-neg"><b>${fP(p.mktGmv)}</b></td><td class="num"><b style="color:${p.cm3Pct < 0 ? 'var(--red)' : 'var(--amber)'}">${fP(p.cm3Pct)}</b></td><td class="num">${f$(p.cm3)}</td></tr>`).join('')
      || '<tr><td colspan="9" class="v2-note" style="text-align:center;padding:16px">Không có SKU nào trong vùng này.</td></tr>') + '</tbody>';
  $$('#pvBurnTbl tr.clickable').forEach(tr => tr.onclick = () => openSkuDetail(tr.dataset.sku));
}

const PRESETS = [
  {id:'promoAds', l:'Promo vs Ads', x:'promo', y:'ads', s:'gmv', read:'Chấm cao (nhiều Ads) mà màu xanh dương = Ads đang hiệu quả; chấm lệch phải và đỏ = phụ thuộc Promo nhưng margin âm.'},
  {id:'priceCm3', l:'Giá × chi phí MKT × CM3', x:'asp', y:'cm3Unit', s:'mktUnit', read:'Bong bóng to (MKT/unit cao) nằm dưới vạch 0 = marketing đang ăn hết margin. Giá cao không tự động đồng nghĩa CM3 tốt.'},
  {id:'mktGrowth', l:'%MKT/GMV vs tăng trưởng', x:'mktGmv', y:'gmvYoy', s:'gmv', read:'Tương quan yếu nghĩa là chi thêm MKT không đi kèm tăng trưởng. Tìm các chấm góc dưới-phải (chi nhiều, tăng ít).'},
  {id:'adsUnits', l:'Ads $ vs Ads units', x:'ads', y:'ads_units', s:'gmv', read:'Độ dốc là số unit mua được trên mỗi $ ads. Chấm nằm dưới đường xu hướng đang kém hiệu quả hơn mặt bằng chung.'},
  {id:'gvCr', l:'Glance view vs CR', x:'glance_views', y:'cr', s:'gmv', read:'Nhiều traffic mà CR thấp: xem lại giá, hình ảnh, review. Ít traffic mà CR cao: nên tăng ads.'},
  {id:'tacosCm3', l:'TACOS vs CM3 %', x:'tacos', y:'cm3Pct', s:'gmv', read:'Tương quan âm mạnh nghĩa là CM3 nhạy với chi ads; nên đặt trần TACOS theo group.'},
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
  $('#spRead').innerHTML = `<b>Đọc nhanh:</b> tương quan ${strength(r)}${isNum(r) ? ` (${mx.l} càng cao thì ${my.l} càng ${r > 0 ? 'cao' : 'thấp'})` : ''}. ${pr && pr.read ? esc(pr.read) : ''}<br><span class="v2-note">Kích thước = ${esc(ms.l)}, màu = CM3 %.</span>`;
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
function invRows(){
  const asOf = V2.state.maxDate || todayISO();
  const start = addDaysIso(sundayOf(asOf), 7);
  const weeks = Array.from({length: SP.h}, (_, i) => addDaysIso(start, 7 * i));
  const scope = spScope();
  const byKey = new Map();
  const keyFn = SP.mpl || SP.spl || GS.sku ? (r => r.sku) : (r => r.mainPL);
  scope.forEach(k => { const key = keyFn(k); if(!byKey.has(key)) byKey.set(key, []); byKey.get(key).push(k); });
  return {weeks, rows: [...byKey].map(([key, ks]) => {
    let onhand = 0; const inc = new Array(SP.h).fill(0), dem = new Array(SP.h).fill(0); let fromForecast = 0;
    ks.forEach(k => { onhand += stockOf(k); (V2.state.incoming.get(k.sku) || []).forEach(x => { const i = weeks.indexOf(sundayOf(x.week)); if(i >= 0) inc[i] += x.qty; else if(x.week < weeks[0]) onhand += 0; }); const d = weeklyDemand(k, weeks); d.forEach((v, i) => dem[i] += v); if(V2.state.demand.has(k.sku)) fromForecast++; });
    let bal = onhand, stockout = null, lost = 0; const end = [];
    for(let i = 0; i < SP.h; i++){ bal += inc[i]; const sold = Math.min(bal, dem[i]); lost += dem[i] - sold; bal -= sold; end.push(bal); if(stockout === null && dem[i] > .5 && bal <= .5) stockout = i + 1; }
    const avg = dem.reduce((a, b) => a + b, 0) / SP.h;
    const coverNow = avg ? onhand / avg : Infinity, coverEnd = avg ? bal / avg : Infinity;
    const status = stockout !== null ? 'short' : coverEnd > 16 ? 'over' : coverEnd < 4 ? 'watch' : 'ok';
    return {key, n: ks.length, onhand, inc, dem, end, totalInc: inc.reduce((a, b) => a + b, 0), avg, coverNow, coverEnd, stockout, lost, status, fromForecast, name: ks.length === 1 ? ks[0].productName : ''};
  }).filter(r => r.onhand > 0 || r.avg > 0.1 || r.totalInc > 0).sort((a, b) => (isNum(a.coverNow) ? a.coverNow : 1e9) - (isNum(b.coverNow) ? b.coverNow : 1e9))};
}
const INVST = {short:['red','Thiếu hàng'], watch:['amber','Sát ngưỡng'], ok:['green','Khỏe'], over:['gray','Dư hàng']};
function spInv(){
  $$('#spH .cv-btn').forEach(b => b.classList.toggle('active', +b.dataset.h === SP.h));
  const {weeks, rows} = invRows(), S = V2.state, sku = rows.length && rows[0].n === 1 && (SP.mpl || SP.spl || GS.sku), lvl = sku ? 'SKU' : 'Main PL';
  const n = s => rows.filter(r => r.status === s).length;
  $('#spInvSum').innerHTML = rows.length ? `<span class="badge red">${n('short')} thiếu hàng</span><span class="badge amber">${n('watch')} sát ngưỡng</span><span class="badge green">${n('ok')} khỏe</span><span class="badge gray">${n('over')} dư hàng</span>` : '';
  $('#spInvHint').innerHTML = `Mỗi dòng là một ${lvl}. Tồn Y4A + AMZ (USA Inventory${S.incomingAsOf ? ' ' + dm(S.incomingAsOf) : ''}) + incoming theo tuần về, trừ nhu cầu dự báo (6-month demand trong file target; SKU không có thì dùng tốc độ bán 5 tuần gần nhất), dự phóng ${SP.h} tuần. Thiếu hàng = tồn chạm 0 trong horizon; khỏe = 4–16 tuần cover cuối kỳ; dư = &gt; 16 tuần. Thanh cover cắt ở 40 tuần, hai vạch là 4 và 16 tuần. Bấm một dòng trong bảng để xem dự phóng theo tuần ở biểu đồ.`;
  if(!rows.find(r => r.key === SP.invSel)) SP.invSel = rows.length ? rows[0].key : null;
  const cap = 40, w = v => (Math.min(cap, isNum(v) ? v : cap) / cap * 100).toFixed(1), wk = v => isNum(v) ? v.toFixed(1) + ' w' : '∞';
  $('#spInvTable').innerHTML = `<thead><tr><th>${lvl}</th><th>Trạng thái</th><th class="num">Tồn</th><th class="num">Incoming</th><th class="num">Nhu cầu/tuần</th><th>Cover hiện tại</th><th class="num">Cover cuối kỳ</th><th class="num" title="Tuần đầu tiên tồn chạm 0 trong dự phóng">Hết hàng</th><th class="num">Units có thể mất</th><th title="Số SKU có nhu cầu từ forecast trong file target; còn lại dùng tốc độ bán">Nguồn nhu cầu</th></tr></thead><tbody>` +
    (rows.map(r => `<tr class="clickable${r.key === SP.invSel ? ' sel' : ''}" tabindex="0" data-k="${esc(r.key)}"><td class="pp-inv-nm"><b>${esc(r.key)}</b>${r.name ? `<span class="v2-note">${esc(r.name.slice(0, 38))}</span>` : `<span class="v2-note">${r.n} SKU</span>`}</td>
      <td><span class="badge ${INVST[r.status][0]}">${INVST[r.status][1]}</span></td><td class="num">${fmtInt(r.onhand)}</td><td class="num">${fmtInt(r.totalInc)}</td><td class="num">${fN(r.avg)}</td>
      <td><div class="pp-cov"><div class="pp-cov-bar"><span class="st-${r.status}" style="width:${w(r.coverNow)}%"></span><i style="left:10%"></i><i style="left:40%"></i></div><b>${wk(r.coverNow)}</b></div></td>
      <td class="num">${wk(r.coverEnd)}</td><td class="num">${r.stockout ? 'tuần ' + r.stockout : '—'}</td><td class="num">${r.lost > .5 ? fmtInt(r.lost) : '—'}</td><td class="v2-note">${r.fromForecast ? r.fromForecast + '/' + r.n + ' SKU forecast' : 'tốc độ bán'}</td></tr>`).join('')
      || '<tr><td colspan="10" class="v2-note" style="text-align:center;padding:16px">Không có tồn kho hoặc nhu cầu trong phạm vi này.</td></tr>') + '</tbody>';
  $$('#spInvTable tr.clickable').forEach(tr => tr.onclick = () => { SP.invSel = tr.dataset.k; spInv(); });
  const r = rows.find(x => x.key === SP.invSel), el = $('#spProj');
  if(!r){ $('#spProjTitle').innerHTML = ''; if(window.Plotly && el.data) Plotly.purge(el); el.innerHTML = ''; return; }
  const wl = weeks.map(x => 'W ' + dm(x));
  $('#spProjTitle').innerHTML = `Dự phóng tồn kho · ${esc(r.key)} <span class="badge ${INVST[r.status][0]}">${INVST[r.status][1]}</span><span class="v2-note">${r.name ? esc(r.name.slice(0, 50)) : r.n + ' SKU'}</span>`;
  draw('spProj', [
    {type:'bar', x:wl, y:r.dem, name:'Nhu cầu dự báo', marker:{color:'#2a78d6'}, hovertemplate:'%{x}<br>Nhu cầu: %{y:,.0f}<extra></extra>'},
    {type:'bar', x:wl, y:r.inc, name:'Incoming', marker:{color:'#E86A10'}, hovertemplate:'%{x}<br>Incoming: %{y:,.0f}<extra></extra>'},
    {type:'scatter', mode:'lines+markers', x:wl, y:r.end, name:'Tồn cuối tuần', line:{color:PAL.ink, width:2}, marker:{size:6, color:r.end.map(v => v <= .5 ? PAL.crit : PAL.ink), line:{width:1.5, color:'#fff'}}, hovertemplate:'%{x}<br>Tồn cuối: %{y:,.0f}<extra></extra>'},
  ], lay({barmode:'group', bargap:.35, height:300, xaxis:ax({tickfont:{size:10, color:PAL.muted}}), yaxis:ax({title:{text:'Units', font:{color:PAL.muted, size:11}}, rangemode:'tozero', tickformat:'~s'}), margin:{l:52, r:8, t:6, b:40}, legend:{orientation:'h', y:1.12, x:1, xanchor:'right', font:{color:PAL.muted, size:11}}, hovermode:'x unified'}));
}

// ---- Bảng SKU (the old Sales Performance "SKU breakdown": same columns, rows and export) ----
const SP_COLS = [
  ['sku','SKU · Product name'],['pic','PIC'],['mainPL','Main PL / Old PL'],['gmv','GMV'],['gmvD','So sánh'],['units','Units'],['asp','ASP'],['rrp','RRP'],
  ['ads','Ads'],['acos','ACOS'],['tacos','TACOS'],['promo','Promo'],['mktGmv','%MKT/GMV'],['glance_views','GV'],['cr','CR'],['cm3Pct','CM3 %'],['stock','Tồn'],['cover','Cover (tuần)'],
];
const TXT_COLS = ['sku','productName','pic','mainPL','subPL'];
const skuLinkCell = r => r.asin ? `<a href="https://www.amazon.com/dp/${encodeURIComponent(r.asin)}" target="_blank" rel="noopener noreferrer" class="pp-sku" title="Mở listing ${esc(r.asin)} trên Amazon" onclick="event.stopPropagation()">${esc(r.sku)}</a>` : `<b>${esc(r.sku)}</b>`;
let spSkuRows = [];
function spSkuTable(){
  spSkuRows = SP.rows.filter(r => r.gmv > 0 || r.prevGmv > 0 || r.stock > 0);
  const k = SP.sortKey, num = v => isNum(v) ? v : (v === Infinity ? 1e12 : -1e12);
  spSkuRows.sort((a, b) => { const va = a[k], vb = b[k]; if(typeof va === 'string' || typeof vb === 'string') return SP.sortDir * String(va || '').localeCompare(String(vb || '')); return SP.sortDir * (num(va) - num(vb)); });
  $('#spSkuN').textContent = spSkuRows.length + ' SKU';
  const cell = (r, c) => {
    switch(c){
      case 'sku': return `<div class="pp-two">${skuLinkCell(r)}<span class="name-cell" title="${esc(r.productName)}">${esc(r.productName || '')}</span></div>`;
      case 'pic': return esc(r.pic || '');
      case 'mainPL': return `<div class="pp-two"><span class="name-cell" title="${esc(r.mainPL)}">${esc(r.mainPL || '')}</span><span class="name-cell" title="${esc(r.subPL)}">${esc(r.subPL || '')}</span></div>`;
      case 'gmvD': return deltaHtml(r.gmv, r.prevGmv);
      case 'gmv': case 'ads': case 'promo': return f$(r[c]);
      case 'asp': case 'rrp': return r[c] > 0 ? f$2(r[c]) : '—';
      case 'units': case 'glance_views': case 'stock': return fN(r[c]);
      case 'cover': return isNum(r.cover) ? `<span class="badge ${r.cover < 2 ? 'red' : r.cover < 4 ? 'amber' : r.cover > 16 ? 'gray' : 'green'}">${r.cover.toFixed(1)}</span>` : (r.cover === Infinity ? '∞' : '—');
      case 'cr': return fP(r.cr, 2);
      default: return fP(r[c]);
    }
  };
  const tip = {sku:'Sắp xếp theo mã SKU', mainPL:'Sắp xếp theo Main PL', gmvD:`GMV kỳ đang xem ${cmpLabel()}`, cover:'Tuần cover theo tốc độ bán 5 tuần', cr:'Units / glance views, chỉ trên ngày có glance view'};
  $('#spSkuTable').innerHTML = `<thead><tr>${SP_COLS.map(([k2, l]) => `<th data-k="${k2}" class="${TXT_COLS.includes(k2) ? '' : 'num'}"${tip[k2] ? ` title="${esc(tip[k2])}"` : ''}${SP.sortKey === k2 ? ` aria-sort="${SP.sortDir < 0 ? 'descending' : 'ascending'}"` : ''}>${k2 === 'gmvD' ? 'Δ GMV ' + cmpLabel() : l}${SP.sortKey === k2 ? (SP.sortDir < 0 ? ' ▾' : ' ▴') : ''}</th>`).join('')}</tr></thead><tbody>` +
    (spSkuRows.map(r => `<tr class="clickable" tabindex="0" data-sku="${esc(r.sku)}">${SP_COLS.map(([c]) => `<td class="${TXT_COLS.includes(c) ? '' : 'num'}">${cell(r, c)}</td>`).join('')}</tr>`).join('')
      || `<tr><td colspan="${SP_COLS.length}" class="v2-note" style="text-align:center;padding:24px">Không có SKU nào khớp bộ lọc hiện tại.</td></tr>`) + '</tbody>';
  $$('#spSkuTable th').forEach(th => th.onclick = () => { const k2 = th.dataset.k; if(SP.sortKey === k2) SP.sortDir *= -1; else { SP.sortKey = k2; SP.sortDir = TXT_COLS.includes(k2) ? 1 : -1; } spSkuTable(); });
  $$('#spSkuTable tr.clickable').forEach(tr => tr.onclick = () => openSkuDetail(tr.dataset.sku));
}
function spExport(){
  if(!spSkuRows.length){ toast('Không có dòng nào để export'); return; }
  const data = spSkuRows.map(r => ({SKU:r.sku, ASIN:r.asin, 'Product name':r.productName, PIC:r.pic, 'Main PL':r.mainPL, 'Old PL':r.subPL, GMV:+r.gmv.toFixed(2), 'GMV so sánh':+(r.prevGmv || 0).toFixed(2), Units:r.units, ASP:isNum(r.asp) ? +r.asp.toFixed(2) : '', RRP:r.rrp || '', Ads:+r.ads.toFixed(2), ACOS:isNum(r.acos) ? +r.acos.toFixed(4) : '', TACOS:isNum(r.tacos) ? +r.tacos.toFixed(4) : '', Promo:+r.promo.toFixed(2), '%MKT/GMV':isNum(r.mktGmv) ? +r.mktGmv.toFixed(4) : '', 'Glance views':r.glance_views, CR:isNum(r.cr) ? +r.cr.toFixed(4) : '', 'CM3 %':isNum(r.cm3Pct) ? +r.cm3Pct.toFixed(4) : '', 'Tồn':r.stock, 'Cover (tuần)':isNum(r.cover) ? +r.cover.toFixed(1) : ''}));
  const ws = XLSX.utils.json_to_sheet(data); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'SKU breakdown');
  XLSX.writeFile(wb, `Yes4All_Sales_${SP.from}_${SP.to}.xlsx`);
}

// ============================= HÀNH ĐỘNG HÔM NAY =============================
// GMV / Ads / TACOS of the table follow the chosen window (old Product Performance period, default 30 days);
// trend and Top Movers are always the last 7 days vs the 7 days before.
async function renderB(refetch, tok){
  const [bf, bt] = periodRange(SP.bPeriod), key = bf + '|' + bt;
  if(SP.bPeriod === '7'){ SP.bCur = SP.w1; SP.bKey = key; }
  else if(refetch || key !== SP.bKey){
    $('#spBTitle').textContent = 'Đang tải…';
    try { const r = await rpcMap(bf, bt); if(tok !== SP.tok) return; SP.bCur = new Map(r.map(x => [x.sku, x])); SP.bKey = key; }
    catch(e){ if(tok !== SP.tok) return; console.error(e); if(missingSchema(e)) $('#spSchema').innerHTML = schemaHint; $('#spBTitle').textContent = 'Không tải được dữ liệu: ' + (e.message || e); return; }
  }
  if(tok !== SP.tok) return;
  const scope = spScope();
  SP.bRows = scope.map(k => { const c = SP.bCur.get(k.sku) || {}, gmv = +c.gmv || 0, ads = +c.ads || 0;
    const o = {sku:k.sku, asin:k.asin, productName:k.productName, pic:k.pic, mainPL:k.mainPL, actualGMV:gmv, adsActual:ads, tacos: gmv ? ads / gmv * 100 : null, docDays:k.docDays, docBand:k.docBand, ...trendOf(k.sku)};
    o.action = suggestAction(o); return o; });
  spCrumbs(scope);
  spBOverview(scope); spBMovers(); spHealth(); spPerfTable();
}
function spBOverview(scope){
  const w = spWin(), c = aggFor(scope, SP.w1), p = aggFor(scope, SP.w2), D = decomp(c, p), cmp = 'vs 7 ngày trước';
  $('#spBTitle').textContent = `7 ngày gần nhất · ${dm(w.f1)} → ${dm(w.t1)}`;
  $('#spBTiles').innerHTML = ['gmv','units','asp','ads','tacos','glance_views','cr','ctr'].map(k => (k === 'glance_views' || k === 'cr') ? gvTile(k, c, p, w.t1, cmp, false)
    : `<div class="tile"><div class="k">${M[k].l}</div><div class="v">${M[k].f(c[k])}</div><div class="d">${deltaHtml(c[k], p[k], M[k].inv, M[k].rate)}<span>${cmp} · ${M[k].f(p[k])}</span></div></div>`).join('');
  $('#spWf7Hint').innerHTML = `${dm(w.f1)}→${dm(w.t1)} so với ${dm(w.f2)}→${dm(w.t2)}. ${wfNote(w.t1)}${w.t1 >= (V2.state.lockBefore || '9999') ? ` Ngày ${dm(w.t1)} có thể chưa đủ (dữ liệu theo giờ).` : ''}`;
  drawWf('spWf7', p.gmv, c.gmv, D, '7 ngày trước', '7 ngày gần nhất');
  const out = [], base = SP.bRows;
  if(p.gmv > 0){ const d = c.gmv - p.gmv; out.push({sev: d < 0 ? 'red' : 'green', html:`GMV 7 ngày ${d < 0 ? 'giảm' : 'tăng'} <b>${fP(Math.abs(c.gmv / p.gmv - 1))}</b> (${sgn$(d)})${decTxt(D)}`, act:'go:pbMovers'}); }
  [['atRisk', 'red', n => `<b>${n} SKU</b> sắp hết hoặc đã hết hàng (OOS / dưới 14 ngày tồn)`], ['Declining', 'red', n => `<b>${n} SKU</b> giảm hơn 15% so với 7 ngày trước`],
   ['overstock', 'navy', n => `<b>${n} SKU</b> tồn trên 90 ngày`], ['Growing', 'green', n => `<b>${n} SKU</b> tăng hơn 15% so với 7 ngày trước`]].forEach(([k, sev, f]) => { const n = base.filter(HEALTH_BY[k].t).length; if(n) out.push({sev, html:f(n), act:'health:' + k}); });
  $('#spBRead').innerHTML = insList(out);
}
function spBMovers(){
  const xs = SP.bRows.filter(r => r.trendLabel !== 'N/A').map(r => ({r, d: +(r.t7 - r.p7).toFixed(2)}));
  const dn = xs.filter(x => x.d < 0).sort((a, b) => a.d - b.d).slice(0, 10), up = xs.filter(x => x.d > 0).sort((a, b) => b.d - a.d).slice(0, 10);
  const maxD = Math.max(1, ...[...dn, ...up].map(x => Math.abs(x.d)));
  const head = '<thead><tr><th>SKU</th><th>Product Name</th><th>PIC</th><th class="num">Prior 7d</th><th class="num">Last 7d</th><th class="num">Δ $</th><th class="num">Δ %</th></tr></thead>';
  const row = x => { const r = x.r, neg = x.d < 0; return `<tr class="clickable" tabindex="0" data-sku="${esc(r.sku)}"><td><b>${esc(r.sku)}</b></td><td><span class="name-cell pp-name-s" title="${esc(r.productName)}">${esc(r.productName || '')}</span></td><td>${esc(r.pic || '')}</td>
    <td class="num">${fmtMoney(r.p7)}</td><td class="num">${fmtMoney(r.t7)}</td><td class="num"><div class="pp-dbar"><span class="${neg ? 'neg' : 'pos'}" style="width:${(Math.abs(x.d) / maxD * 100).toFixed(1)}%"></span></div><b class="${neg ? 'pp-neg' : 'pp-pos'}">${neg ? '-' : '+'}${fmtMoney(Math.abs(x.d))}</b></td>
    <td class="num"><b class="${neg ? 'pp-neg' : 'pp-pos'}">${isNum(r.trendPct) ? (r.trendPct > 0 ? '+' : '') + r.trendPct.toFixed(1) + '%' : 'new'}</b></td></tr>`; };
  $('#spDn').innerHTML = head + '<tbody>' + (dn.map(row).join('') || '<tr><td colspan="7" class="v2-note" style="text-align:center;padding:16px">No decliners in this view</td></tr>') + '</tbody>';
  $('#spUp').innerHTML = head + '<tbody>' + (up.map(row).join('') || '<tr><td colspan="7" class="v2-note" style="text-align:center;padding:16px">No growers in this view</td></tr>') + '</tbody>';
  $$('#spDn tr.clickable, #spUp tr.clickable').forEach(tr => tr.onclick = () => openSkuDetail(tr.dataset.sku));
}
// Product health buckets of the old tab (+ the old Trend filter's "Not enough data yet"); counts cover every SKU in scope, as before.
const HEALTH = [
  {k:'Declining', l:'Declining', c:'red', tip:'Giảm ≥ 15% so với 7 ngày trước', t:r => r.trendLabel === 'Declining'},
  {k:'Stable', l:'Stable', c:'gray', tip:'Trong khoảng ±15%', t:r => r.trendLabel === 'Stable'},
  {k:'Growing', l:'Growing', c:'green', tip:'Tăng ≥ 15% so với 7 ngày trước', t:r => r.trendLabel === 'Growing'},
  {k:'atRisk', l:'Stock risk (OOS/<14d)', c:'red', tip:'DOC = OOS hoặc dưới 14 ngày', t:r => r.docBand === 'OOS' || r.docBand === 'DOC <14d'},
  {k:'overstock', l:'Overstock (>90d)', c:'navy', tip:'DOC trên 90 ngày', t:r => r.docBand === 'DOC >90d'},
  {k:'na', l:'Not enough data yet', c:'gray', tip:'Chưa có lịch sử bán trong 14 ngày gần nhất', t:r => r.trendLabel === 'N/A'},
];
const HEALTH_BY = Object.fromEntries(HEALTH.map(h => [h.k, h]));
function spHealth(){
  const base = SP.bRows, actCls = Object.fromEntries(base.map(r => [r.action.label, r.action.cls]));
  $('#spHealth').innerHTML = '<span class="lbl2">Product health</span><div class="pp-tri-c">' + HEALTH.map(h => `<button type="button" class="pp-tchip ${h.c}${SP.health === h.k ? ' on' : ''}" data-t="${h.k}" aria-pressed="${SP.health === h.k}" title="${esc(h.tip)}"><b>${base.filter(h.t).length}</b> ${h.l}</button>`).join('') +
    (SP.health ? '<button type="button" class="pp-tchip clear" data-t="clear">× Bỏ lọc</button>' : '') + '</div>';
  $('#spActs').innerHTML = '<span class="lbl2">Suggested action</span><div class="pp-tri-c">' + ACTIONS.map(a => { const n = base.filter(r => r.action.label === a).length; return n ? `<button type="button" class="pp-tchip ${actCls[a] || 'gray'}${SP.act === a ? ' on' : ''}" data-a="${esc(a)}" aria-pressed="${SP.act === a}"><b>${n}</b> ${esc(a)}</button>` : ''; }).join('') +
    (SP.act ? '<button type="button" class="pp-tchip clear" data-a="clear">× Bỏ lọc</button>' : '') + '</div>';
}
let spPerfRows = [];
const PERF_COLS = [['sku','SKU'],['productName','Product Name'],['pic','PIC'],['mainPL','Main PL'],['trendPct','Trend (7d vs prior)'],['docDays','DOC'],['tacos','TACOS',1],['adsActual','Ads Spend',1],['actualGMV','GMV',1],['action','Suggested Action']];
function spPerfTable(){
  const w = spWin(), [bf, bt] = periodRange(SP.bPeriod), lbl = (B_PERIODS.find(p => p[0] === SP.bPeriod) || ['', SP.bPeriod])[1];
  let rows = SP.bRows;
  if(SP.health) rows = rows.filter(HEALTH_BY[SP.health].t);
  if(SP.act) rows = rows.filter(r => r.action.label === SP.act);
  const before = rows.length;
  if(SP.hideNoData) rows = rows.filter(r => r.actualGMV > 0 || r.adsActual > 0 || r.trendLabel !== 'N/A');
  const hidden = before - rows.length;
  const k = SP.bSortKey, d = SP.bSortDir;
  spPerfRows = [...rows].sort((a, b) => {
    let va = k === 'action' ? a.action.label : a[k], vb = k === 'action' ? b.action.label : b[k];
    if(k === 'tacos'){ va = a.actualGMV ? a.adsActual / a.actualGMV * 100 : -1; vb = b.actualGMV ? b.adsActual / b.actualGMV * 100 : -1; }
    if(typeof va === 'string') return d * va.localeCompare(vb || '');
    va = isNum(va) ? va : (va === Infinity ? 1e15 : -1e15); vb = isNum(vb) ? vb : (vb === Infinity ? 1e15 : -1e15);
    return d * ((va || 0) - (vb || 0));
  });
  $('#spBHint').innerHTML = `<b>${spPerfRows.length}/${SP.bRows.length} SKU</b>${hidden ? ` · <span class="pp-neg">${hidden} SKU khớp bộ lọc nhưng đang ẩn vì không có GMV, ads và trend</span> (bỏ tick “Ẩn SKU không có data” để xem)` : ''}. Trend = GMV ${dm(w.f1)}→${dm(w.t1)} so với ${dm(w.f2)}→${dm(w.t2)} (±15%). GMV, Ads Spend và TACOS tính trong ${lbl} (${dm(bf)}→${dm(bt)}). DOC theo tháng đang chọn ở tab Tracking Target. Suggested Action là gợi ý theo rule (tồn kho trước, rồi trend, rồi hiệu quả ads), không phải kết luận cuối. Hai hàng chip ở trên lọc bảng này. Bấm tiêu đề cột để sắp xếp, bấm một dòng để mở chi tiết SKU, bấm mã SKU để mở listing Amazon.`;
  const head = {adsActual:`Ads Spend (${lbl})`, actualGMV:`GMV (${lbl})`};
  $('#spPerfTable').innerHTML = `<thead><tr>${PERF_COLS.map(([c, l, n]) => `<th data-k="${c}" class="${n ? 'num' : ''}"${k === c ? ` aria-sort="${d < 0 ? 'descending' : 'ascending'}"` : ''}>${head[c] || l}${k === c ? (d < 0 ? ' ▾' : ' ▴') : ''}</th>`).join('')}</tr></thead><tbody>` +
    (spPerfRows.map(r => {
      const trendCls = r.trendLabel === 'Declining' ? 'red' : r.trendLabel === 'Growing' ? 'green' : 'gray';
      const trendLbl = r.trendLabel === 'N/A' ? 'N/A' : (isNum(r.trendPct) ? (r.trendPct > 0 ? '+' : '') + r.trendPct.toFixed(1) + '%' : 'new') + ' ' + r.trendLabel;
      const docCls = r.docBand === 'OOS' || r.docBand === 'DOC <14d' ? 'red' : r.docBand === 'DOC 14–30d' ? 'amber' : r.docBand === 'DOC 30–90d' ? 'green' : 'gray';
      const docLabel = r.docDays === null || r.docDays === undefined ? 'N/A' : r.docDays === 0 ? 'OOS' : !isNum(r.docDays) ? '∞' : Math.round(r.docDays) + 'd';
      return `<tr class="clickable" tabindex="0" data-sku="${esc(r.sku)}"><td>${skuLinkCell(r)}</td><td><span class="name-cell pp-name" title="${esc(r.productName)}">${esc(r.productName || '')}</span></td><td>${esc(r.pic || '')}</td><td>${esc(r.mainPL || '')}</td>
        <td><span class="badge ${trendCls}" title="${esc(`${fmtMoney(r.p7)} → ${fmtMoney(r.t7)}`)}">${trendLbl}</span></td><td><span class="badge ${docCls}">${docLabel}</span></td>
        <td class="num">${r.tacos === null ? '—' : r.tacos.toFixed(1) + '%'}</td><td class="num">${fmtMoney2(r.adsActual)}</td><td class="num">${fmtMoney2(r.actualGMV)}</td><td><span class="badge ${r.action.cls}">${esc(r.action.label)}</span></td></tr>`; }).join('')
      || '<tr><td colspan="10" class="v2-note" style="text-align:center;padding:24px">No SKU matches the current filters</td></tr>') + '</tbody>';
  $$('#spPerfTable th').forEach(th => th.onclick = () => { const c = th.dataset.k; if(SP.bSortKey === c) SP.bSortDir *= -1; else { SP.bSortKey = c; SP.bSortDir = 1; } spPerfTable(); });
  $$('#spPerfTable tr.clickable').forEach(tr => tr.onclick = () => openSkuDetail(tr.dataset.sku));
}
function spBExport(){
  if(!spPerfRows.length){ alert('No rows to export — adjust your filters first.'); return; }
  const [bf, bt] = periodRange(SP.bPeriod);
  const data = spPerfRows.map(r => ({
    'PIC': r.pic, 'Main PL': r.mainPL, 'SKU': r.sku, 'Product Name': r.productName || '',
    'Trend %': isNum(r.trendPct) ? r.trendPct : '', 'Trend': r.trendLabel,
    'DOC (days)': r.docDays === null || r.docDays === undefined ? 'N/A' : r.docDays === 0 ? 'OOS' : !isNum(r.docDays) ? '999+' : Math.round(r.docDays),
    'TACOS %': r.tacos === null ? '' : +r.tacos.toFixed(1),
    'Ads Spend (kỳ)': r.adsActual, 'GMV (kỳ)': r.actualGMV, 'Kỳ': `${dm(bf)} → ${dm(bt)}`,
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
    <div class="grid-7-5" style="margin-top:10px"><div><h4 style="margin:0 0 6px;color:var(--navy)">Tín hiệu khác · 7 ngày gần nhất (rule)</h4><div id="sdRecs"></div>
      <button class="btn primary small" type="button" id="sdAsk" style="margin-top:8px">Hỏi AI cho SKU này</button><div class="ai-box" id="sdAI" hidden></div></div>
      <div><h4 style="margin:0 0 6px;color:var(--navy)">Tồn kho & incoming</h4><div id="sdInv" class="v2-note"></div></div></div></div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onk); };
  wrap.querySelector('.x').onclick = close; wrap.addEventListener('click', e => { if(e.target === wrap) close(); });
  function onk(e){ if(e.key === 'Escape') close(); }
  document.addEventListener('keydown', onk);
  { // same verdict as the Product Performance Detail table, so the modal never contradicts the row the user clicked
    const r = SP.bRows.find(x => x.sku === sku) || SP.rows.find(x => x.sku === sku), host = wrap.querySelector('#sdCtx');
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
    <div class="fld"><label for="wrWeek">Tuần review (CN → T7)</label><select id="wrWeek" style="min-width:300px"></select></div>
    <div class="fld"><label for="wrPic">PIC</label><select id="wrPic"><option value="">Tất cả PIC</option></select></div>
    <div class="fld"><label for="wrPlSel">Product line</label><select id="wrPlSel" style="min-width:200px"></select></div>
    <button class="btn" type="button" id="wrFreeze" title="Khóa số liệu tuần đã đủ 7 ngày để số không đổi khi data hourly/daily cập nhật sau đó. Hệ thống tự khóa khi đã có data thứ Hai tuần sau.">Khóa số liệu tuần (snapshot)</button>
    <span class="result-count" id="wrStatus"></span>
  </div>
  <div class="v2-note" id="wrRule" style="margin:-4px 2px 10px"></div>
  <div class="lockbar" id="wrLock"></div>
  <div class="card"><h3 style="margin:0 0 3px" id="wrTargetTitle">Target theo tuần</h3>
    <div class="hint" id="wrTargetHint"></div>
    <div class="tablewrap" style="max-height:340px"><table id="wrTarget"></table></div></div>
  <div class="review-layout">
    <div class="card" style="margin:0">
      <h3 style="margin:0 0 3px">Snapshot tuần theo Main PL</h3>
      <div class="hint">Số liệu đầy đủ của tuần (khóa khi đã chụp snapshot). Bấm ▸ để xem từng SKU kèm khuyến nghị; rê chuột lên nhãn khuyến nghị để đọc đầy đủ. Bấm tên group để mở ô diễn giải bên phải.</div>
      <div class="tablewrap" style="max-height:680px"><table id="wrTable"></table></div>
    </div>
    <div class="card editor-card" style="margin:0" id="wrEditor"></div>
  </div>
  <div class="section-title">Nhật ký nhập liệu của PIC</div>
  <div class="card"><h3 style="margin:0 0 3px">Tổng hợp theo PIC</h3><div class="hint" id="wrLogHint"></div><div class="tablewrap" style="max-height:320px"><table id="wrLogSum"></table></div>
    <h3 style="margin:14px 0 3px">Log từng lần lưu</h3><div class="hint">Mỗi lần PIC bấm “Lưu diễn giải” là một dòng. Nhập sớm = lưu khi tuần chưa kết thúc · Đúng hạn = trước 17:00 thứ Ba · Trễ = sau hạn.</div><div class="tablewrap" style="max-height:320px"><table id="wrLog"></table></div></div>
  <div class="card"><h3 style="margin:0 0 3px">Toàn bộ nội dung PIC đã nhập</h3><div class="hint">Nguyên văn ô Vấn đề và Hành động của từng group trong tuần, theo bộ lọc PIC. Bấm “Sửa” để mở ô nhập bên trên.</div><div id="wrFull"></div></div>
  <div class="card"><h3 style="margin:0 0 3px">Issue theo mã & theo dõi action đề xuất</h3><div class="hint">Trái: các issue PIC ghi, tự tách theo mã. Phải: action PIC đề xuất (từ ô Hành động) và action AI đề xuất (từ nút “Hỏi AI cho group này”); bấm “＋ Action” để đưa đề xuất AI vào Action tracker.</div><div class="grid2" style="margin-top:8px"><div id="wrIssueBreak"></div><div id="wrActTrack"></div></div></div>
  <div class="section-title">Knowledge hub</div>
  <div class="tiles" id="wrHubTiles"></div>
  <div class="grid-7-5"><div class="card" style="margin:0"><h3 style="margin:0 0 3px">Vấn đề theo mã, theo tuần</h3><div class="hint">INV tồn kho · LIS listing · PRC giá · MKT ads/promo · Others. Tách tự động từ ô “Vấn đề” mỗi khi PIC lưu.</div><div id="wrIssuePlot" class="plot"></div></div>
    <div class="card" style="margin:0"><h3 style="margin:0 0 3px">Vấn đề lặp lại (≥ 2 tuần)</h3><div class="hint">Cùng group + cùng mã xuất hiện nhiều tuần = vấn đề gốc cần xử lý dứt điểm.</div><div class="tablewrap" style="max-height:300px"><table id="wrRecur"></table></div></div></div>
  <div class="card"><h3 style="margin:0 0 3px">Action tracker</h3><div class="hint">Deadline lấy từ “dd/mm:” trong ô Hành động; không ghi ngày thì mặc định thứ Bảy tuần kế tiếp.</div><div class="board" id="wrBoard" style="margin-top:8px"></div></div>`;
  const today = todayISO(); const thisSun = sundayOf(today);
  WR.weeks = Array.from({length: 10}, (_, i) => addDaysIso(thisSun, -7 * i));
  const sel = $('#wrWeek'); const act = activeWeek();
  WR.weeks.forEach(w => { const o = document.createElement('option'); o.value = w; o.textContent = wrWeekLabel(w, act); sel.appendChild(o); });
  WR.ws = act; sel.value = WR.ws;
  $('#wrRule').innerHTML = `Quy tắc: tuần bán hàng CN → T7, <b>hạn nhập diễn giải 17:00 thứ Ba tuần kế tiếp</b>. Trước 17:00 thứ Ba, tab mặc định mở tuần vừa kết thúc; sau đó chuyển sang tuần đang chạy (PIC được nhập sớm). Đổi tuần ở ô “Tuần review” khi cần nhập lại tuần khác.`;
  [...new Set([...PIC_LIST, ...ROWS.map(r => r.pic).filter(p => p && p !== 'Unassigned')])].sort().forEach(p => { const o = document.createElement('option'); o.value = p; o.textContent = p; $('#wrPic').appendChild(o); });
  sel.onchange = () => { WR.ws = sel.value; WR.pl = null; WR.open.clear(); renderWR(); };
  $('#wrPic').onchange = () => { WR.pl = null; wrTable(); wrPlSelect(); wrEditor(); wrPanels(); wrTargetsDraw(); };
  $('#wrPlSel').onchange = () => { WR.pl = $('#wrPlSel').value || null; wrTable(); wrEditor(); const ed = $('#wrEditor'); if(ed) ed.scrollIntoView({behavior:'smooth', block:'nearest'}); };
  $('#wrFreeze').onclick = async () => { try { const {data, error} = await sb.rpc('freeze_review_week', {p_week_start: WR.ws}); if(error) throw error; toast(data ? `Đã chụp snapshot ${data} SKU` : 'Tuần này đã khóa hoặc chưa kết thúc'); renderWR(); } catch(e){ toast('Không chụp được: ' + (e.message || e)); } };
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
    try { const {data} = await sb.rpc('freeze_review_week', {p_week_start: ws}); if(data){ const r = await sb.from('review_weeks').select('*').eq('week_start', ws); frozen = r.data && r.data[0]; } } catch(e){}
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
// Targets of the review week ws..we per SKU: the weekly split of the target file (targets_weekly)
// when this week has one, else the monthly target prorated per day.
async function weekTargets(ws, we, wf){
  wf = wf || ws;
  const tBy = new Map(); const put = (sku, o) => tBy.set(sku, o);
  let wk = [];
  try { wk = await selectAll('targets_weekly', q => q.eq('week_start', ws)); } catch(e){ wk = []; }
  if(wk.length){ wk.forEach(t => { const o = tBy.get(t.sku) || {units:0, gmv:0, ads:0, promo:0}; o.units += +t.target_units||0; o.gmv += +t.target_gmv||0; o.ads += +t.ads_target||0; o.promo += +t.promo_target||0; put(t.sku, o); }); return tBy; }
  const months = [...new Set([wf.slice(0, 7), we.slice(0, 7)])].map(m => m + '-01');
  let tg = [];
  try { tg = await selectAll('targets_monthly', q => q.in('month', months)); } catch(e){}
  const nd = Math.round((new Date(we + 'T00:00:00') - new Date(wf + 'T00:00:00')) / 864e5) + 1;
  tg.forEach(t => { let f = 0; for(let i = 0; i < nd; i++){ const d = addDaysIso(wf, i); if(d.slice(0, 7) === t.month.slice(0, 7)) f += 1 / daysIn(d); } const o = tBy.get(t.sku) || {units:0, gmv:0, ads:0, promo:0}; o.units += (+t.target_units||0) * f; o.gmv += (+t.target_gmv||0) * f; o.ads += (+t.ads_target||0) * f; o.promo += (+t.promo_target||0) * f; tBy.set(t.sku, o); });
  return tBy;
}
// Weeks whose weekly targets end before Saturday (cut at the month end): {week_start: period_end}
async function loadCuts(){
  WR.cut = WR.cut || {};
  try {
    const rows = await selectAll('targets_weekly', q => q.gte('week_start', addDaysIso(WR.weeks[WR.weeks.length - 1], -7)).lte('week_start', addDaysIso(WR.weeks[0], 35)));
    WR.from = WR.from || {};
    const end = {}, beg = {};
    rows.forEach(r => { if(!end[r.week_start] || r.period_end > end[r.week_start]) end[r.week_start] = r.period_end; if(!beg[r.week_start] || r.period_start < beg[r.week_start]) beg[r.week_start] = r.period_start; });
    Object.entries(end).forEach(([w, e]) => { if(e !== addDaysIso(w, 6)) WR.cut[w] = e; if(e > addDaysIso(w, 6) && !beg[addDaysIso(w, 7)]) WR.from[addDaysIso(w, 7)] = addDaysIso(e, 1); });
    Object.entries(beg).forEach(([w, b]) => { if(b > w) WR.from[w] = b; });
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
// Weekly targets of the month of the selected week: one row per calendar week (Sunday → Saturday,
// cut at the month ends), targets from targets_weekly or the monthly target prorated per day,
// actuals from sales_daily for the same days. Follows the PIC filter and the global search.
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
    const dim = daysIn(m0), mx = V2.state.maxDate || todayISO();
    for(const w of weeks){
      const rows = wk.filter(t => t.period_start === w.ps);
      const days = Math.round((new Date(w.pe + 'T00:00:00') - new Date(w.ps + 'T00:00:00')) / 864e5) + 1;
      w.weekly = rows.length > 0;
      w.t = new Map((rows.length ? rows.map(t => [t.sku, {gmv:+t.target_gmv||0, ads:+t.ads_target||0, promo:+t.promo_target||0, units:+t.target_units||0}])
        : mt.map(t => [t.sku, {gmv:(+t.target_gmv||0) * days / dim, ads:(+t.ads_target||0) * days / dim, promo:(+t.promo_target||0) * days / dim, units:(+t.target_units||0) * days / dim}])));
      w.to = w.pe < mx ? w.pe : mx;
      w.started = w.ps <= mx;
      w.a = w.started ? new Map((await rpcAll('sales_by_sku', {p_from:w.ps, p_to:w.to})).map(r => [r.sku, r])) : new Map();
    }
    WR.tw = {month:m0, weeks, weeklyFile: weeks.some(w => w.weekly)};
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
      `${dm(w.ps)} → ${dm(w.pe)}${partial}${w.weekly ? '' : ' <span class="v2-note">· chia theo ngày</span>'}`, t, a, w.started);
  }).join('');
  const mLbl = WR.tw.month.slice(5, 7) + '/' + WR.tw.month.slice(0, 4);
  $('#wrTargetTitle').textContent = `Target theo tuần · tháng ${mLbl}${pic ? ' · ' + pic : ''}`;
  $('#wrTargetHint').innerHTML = (WR.tw.weeklyFile ? 'Target tuần lấy từ phân bổ theo tuần trong file target tháng (GMV tuần = units tuần × RRP); ' : 'Tháng này chưa có target tuần: target tháng chia theo số ngày; ')
    + 'tuần cuối kéo tới ngày cuối tháng. Thực tế = số bán trong đúng các ngày đó. MKT budget (marketing fee) = Ads budget + Promo budget. Ads / Promo / MKT: dưới 100% budget là xanh. Bấm một dòng để mở tuần đó bên dưới.';
  $('#wrTarget').innerHTML = `<thead><tr><th>Tuần</th><th>Ngày</th><th class="num g1">Target GMV</th><th class="num">GMV</th><th class="num">%</th><th class="num g1">Ads budget</th><th class="num">Ads</th><th class="num">%</th><th class="num g1">Promo budget</th><th class="num">Promo</th><th class="num">%</th><th class="num g1" title="Marketing fee budget = Ads budget + Promo budget">MKT budget</th><th class="num" title="Marketing fee thực tế = Ads + Promo">MKT</th><th class="num">%</th><th class="num g1">Target units</th><th class="num">Units</th><th class="num">%</th></tr></thead><tbody>`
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
  const steps = [['Tuần bán hàng', dm(weekFrom(ws)) + ' → ' + dm(we), 'Data còn cập nhật, số còn thay đổi'], ['Khóa số liệu (snapshot)', WR.data && WR.data.frozen ? fdt(new Date(WR.data.frozen.frozen_at)) : 'khi có data ' + dm(addDaysIso(we, 2)), 'Tự khóa khi đã có data ngày thứ 2 sau khi tuần kết thúc (thường là thứ Hai), để số các ngày cuối tuần kịp cập nhật đủ (kiểm tra mỗi giờ)'], ['Hạn nhập diễn giải', fdt(due), 'PIC nhập trước hạn = On time'], ['Sau hạn', 'Vẫn mở', 'Nhập được, gắn nhãn Late, lưu mọi version']];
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
      <td class="num" title="Hàng về (AMZ + Y4A) tuần này + 3 tuần tới, theo ETA của incoming tracker">${e.inc4 ? fN(e.inc4) : '—'}</td>
      <td class="num" title="Số tuần tồn hiện tại (AMZ + Y4A) đủ bán theo số units của tuần đang xem"${isNum(cover) && cover < 2 ? ' style="color:var(--red);font-weight:700"' : ''}>${isNum(cover) ? (cover > 99 ? '>99' : cover.toFixed(1)) + 'w' : cover === Infinity ? '∞' : '—'}</td>
      <td class="num g1">${t.gmv ? f$(t.gmv) : '—'}</td><td class="num">${f$(c.gmv)}</td><td class="num">${pctT(c.gmv, t.gmv)}</td><td class="num">${deltaHtml(c.gmv, p.gmv)}</td><td class="num">${fN(c.units)}${t.units ? `<span class="v2-note"> / ${fN(t.units)}</span>` : ''}</td><td class="num">${f$2(div(c.gmv, c.units))}</td>
      <td class="num g1">${t.ads ? f$(t.ads) : '—'}</td><td class="num">${f$(c.ads)}</td><td class="num">${pctB(c.ads, t.ads)}</td><td class="num">${fP(div(c.ads, c.ads_gmv), 0)}</td><td class="num">${fP(div(c.ads, c.gmv))}</td>
      <td class="num g1">${t.promo ? f$(t.promo) : '—'}</td><td class="num">${f$(c.promo)}</td><td class="num">${pctB(c.promo, t.promo)}</td>
      <td class="num g1">${fP(div(c.ads + c.promo, c.gmv))}${t.gmv ? `<span class="v2-note"> / ${fP(div((t.ads || 0) + (t.promo || 0), t.gmv))}</span>` : ''}</td>
      <td class="num g1">${fN(c.glance_views)} ${deltaHtml(c.glance_views, p.glance_views)}</td><td class="num">${fP(div(c.units, c.glance_views), 1)}</td>`; };
  const G = (label, n, tip) => `<th colspan="${n}" class="grp" title="${tip}">${label}</th>`;
  $('#wrTable').innerHTML = `<thead><tr class="grp-row"><th colspan="3"></th>${G('Tồn kho (hiện tại)', 4, 'Tồn sellable hiện tại theo file tracker; hàng về 4 tuần theo ETA mới')}${G('GMV · so với target tuần', 6, 'Target tuần = phân bổ theo tuần trong file target (hoặc target tháng chia theo ngày nếu tháng đó chưa có)')}${G('Ads · so với budget tuần', 5, '')}${G('Promo · so với budget tuần', 3, '')}${G('MKT', 1, '')}${G('Traffic', 2, '')}<th colspan="2"></th></tr>
    <tr><th>Group / SKU</th><th>Diễn giải</th><th>Tự động</th>
      <th class="num g1">Tồn AMZ</th><th class="num">Tồn Y4A</th><th class="num">Về 4W</th><th class="num">Cover</th>
      <th class="num g1">Target</th><th class="num">GMV</th><th class="num">% target</th><th class="num">WoW</th><th class="num" title="Units thực tế / target units tuần">Units / target</th><th class="num">ASP</th>
      <th class="num g1">Budget</th><th class="num">Ads</th><th class="num">% budget</th><th class="num">ACOS</th><th class="num">TACOS</th>
      <th class="num g1">Budget</th><th class="num">Promo</th><th class="num">% budget</th>
      <th class="num g1" title="(Ads + Promo) / GMV thực tế · sau dấu / là mức của target">%MKT/GMV</th>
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
  el.innerHTML = `<h3 style="margin:0">${esc(e.pl)}</h3><div class="v2-note" style="margin:2px 0 8px">GMV ${f$(e.c.gmv)} (${fP(div(e.c.gmv, e.p.gmv) - 1)} WoW) · target ${fP(e.ach, 0)} · Ads ${f$(e.c.ads)} · TACOS ${fP(e.c.tacos)} · GV ${fN(e.c.glance_views)}</div>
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
      try { await sb.rpc('freeze_review_week', {p_week_start: WR.ws}); } catch(_){ }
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
  $('#wrLogHint').innerHTML = `Tuần ${dm(weekFrom(ws))} → ${dm(weekEnd(ws))} · hạn ${fdow(due)} ${now > due ? '<span class="badge red">đã qua hạn</span>' : '<span class="badge amber">còn ' + Math.max(0, Math.ceil((due - now) / 36e5)) + ' giờ</span>'} · “Bắt buộc” = group chưa đạt tiến độ target tuần. Bấm một dòng để lọc theo PIC đó.`;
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
    ((acts.length || aiRows.length) ? '' : '<tr><td colspan="6" class="v2-note">Chưa có action. PIC ghi ở ô Hành động, hoặc bấm “Hỏi AI cho group này” để có đề xuất.</td></tr>') + '</tbody></table></div>';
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
  $('#wrBoard').innerHTML = `<div style="grid-column:1/-1;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn primary small" type="button" id="newActBtn">＋ Tạo action mới</button><span class="v2-note">Bấm “Cập nhật” để ghi tiến độ, “Xong” để đóng action kèm tên PIC và thời gian.</span></div>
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
  <div class="card"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><h3 style="margin:0">Ads theo tuần</h3>
    <div class="cv-toggle" id="adWeeks"><button class="cv-btn" data-w="8" type="button">8 tuần</button><button class="cv-btn" data-w="12" type="button">12 tuần</button><button class="cv-btn" data-w="26" type="button">26 tuần</button><button class="cv-btn" data-w="52" type="button">52 tuần</button></div></div>
    <div class="hint">Theo bộ lọc PIC / Product Line ở trên và ô tìm kiếm chung. Panel 1: chi tiêu theo loại campaign. Panel 2: ACOS (Ads ÷ Ads GMV) và TACOS (Ads ÷ tổng GMV). Panel 3: CTR (click ÷ impression) và CR Ads (ads units ÷ click) — có cả trong file hourly. Panel 4–5: glance views và CR (units ÷ GV), chỉ có ở các ngày nạp từ file daily.</div>
    <div id="adTrend" class="plot xl"></div></div>
  <div class="card"><h3 style="margin:0 0 3px">Khuyến nghị theo product line</h3><div class="hint" id="adRecHint"></div><div id="adRecs"></div></div>`;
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
  $('#adRecHint').innerHTML = `Dữ liệu mới nhất: 7 ngày ${dm(ws)}–${dm(mx)} so với 7 ngày trước (${dm(pws)}–${dm(addDaysIso(mx, -7))}). Có CTR (click ÷ impression) và CR Ads (ads units ÷ click) từ dữ liệu ads; glance view chỉ dùng khi kỳ có file daily. Rule ưu tiên: hết hàng vẫn chạy ads → glance view/CTR giảm cùng ads (check campaign) → CR giảm → ACOS cao.`;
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
// MARKET tab
// =====================================================================
let MKbuilt = false;
const MK = { cat:null, attr:null, data:null };
async function renderMK(){
  const v = $('#view-mk');
  if(!MKbuilt){
    v.innerHTML = `<div class="filterbar"><div class="fld"><label>Category</label><div class="cv-toggle" id="mkCats"></div></div><span class="result-count" id="mkSrc"></span></div>
      <div class="tiles mk-q" id="mkTiles"></div>
      <div class="card mk-q"><h3 style="margin:0 0 3px" id="mkMapTitle">Brand map theo thời gian</h3><div class="hint" id="mkMapHint"></div><div id="mkMap" class="plot xl"></div></div>
      <div class="grid2 mk-q"><div class="card"><h3 style="margin:0 0 3px">Price ladder theo variation</h3><div class="hint">Mỗi hàng là một variation. Chấm đặt tại giá của brand, kích thước = doanh thu của brand trong variation đó. Vạch xám = khoảng giá thị trường.</div><div id="mkLadder" class="plot tall"></div></div>
        <div class="card"><h3 style="margin:0 0 3px">Giá vs số bán</h3><div class="hint" id="mkPsHint"></div><div id="mkPs" class="plot tall"></div><div class="readout" id="mkEl"></div></div></div>
      <div id="mkResearch"></div>
      <div id="mkCalcHost"></div>
      <div class="card mk-q"><h3 style="margin:0 0 3px">Market size theo variation</h3><div class="hint">Nguồn: biểu đồ market size by color/length/size trong file nghiên cứu.</div><div class="cv-toggle" id="mkAttr" style="margin:6px 0"></div><div id="mkVar" class="plot tall"></div></div>`;
    MKbuilt = true;
  }
  if(!MK.data){
    try {
      const [vr, bm, aw, vm] = await Promise.all([selectAll('market_variation'), selectAll('market_brand_monthly'), selectAll('market_asin_weekly'), selectAll('market_variation_monthly')]);
      MK.data = {vr, bm, aw, vm};
      MK.rcats = window.V3 && V3.researchCategories ? await V3.researchCategories() : [];
    } catch(e){ $('#mkTiles').innerHTML = missingSchema(e) ? schemaHint : '<div class="notice">Không tải được: ' + esc(e.message || e) + '</div>'; return; }
  }
  const D = MK.data;
  const cats = [...new Set([...D.vr, ...D.bm, ...D.aw, ...D.vm].map(r => r.category).concat(MK.rcats || []))].filter(Boolean).sort();
  if(!cats.length){ $('#mkTiles').innerHTML = '<div class="notice">Chưa có dữ liệu market. Chạy 05_market.sql.</div>'; return; }
  if(!MK.cat || !cats.includes(MK.cat)) MK.cat = cats.includes('Tricep Ropes') ? 'Tricep Ropes' : cats[0];
  chipRow($('#mkCats'), cats.map(c => ({l:c})), c => c.l === MK.cat, c => { MK.cat = c.l; MK.attr = null; renderMK(); });
  const aw = D.aw.filter(r => r.category === MK.cat), bm = D.bm.filter(r => r.category === MK.cat), vr = D.vr.filter(r => r.category === MK.cat), vm = D.vm.filter(r => r.category === MK.cat);
  const hasQ = aw.length || bm.length || vr.length || vm.length;
  $$('#view-mk .mk-q').forEach(e => e.hidden = !hasQ);
  const mkCard = (id, on) => { const c = $('#' + id).closest('.card'); if(c) c.hidden = !on; };
  ['mkMap', 'mkLadder', 'mkPs', 'mkVar'].forEach(id => mkCard(id, !!hasQ));
  if(window.V3 && V3.renderResearch) V3.renderResearch($('#mkResearch'), MK.cat);
  $('#mkSrc').textContent = hasQ ? 'Biểu đồ từ: ' + [...new Set([...aw, ...bm, ...vr, ...vm].map(r => (r.source || '').split('#')[0]))].join(', ') : 'Category này chỉ có bảng đối thủ (không có số liệu theo tháng/variation để vẽ biểu đồ).';
  if(!hasQ){ if(window.V3 && V3.renderCalc) V3.renderCalc($('#mkCalcHost')); return; }
  // monthly brand revenue: from ASIN weekly (price × units) or the brand monthly table
  let monthly = [];
  if(aw.length){
    const g = new Map();
    aw.forEach(r => { if(!isNum(+r.price) || +r.price <= 0) return; const m = r.week_start.slice(0, 7) + '-01'; const k = m + '|' + r.brand; const e = g.get(k) || {month:m, brand:r.brand, rev:0, units:0}; e.rev += (+r.price) * (+r.units || 0); e.units += +r.units || 0; g.set(k, e); });
    monthly = [...g.values()].map(e => ({...e, price: e.units ? e.rev / e.units : NaN}));
  } else if(bm.length){ monthly = bm.map(r => ({month:r.month, brand:r.brand, rev:+r.revenue || 0, units:+r.units || NaN, price: isNum(+r.avg_price) && +r.avg_price > 0 ? +r.avg_price : NaN})); }
  let months = [...new Set(monthly.map(r => r.month))].sort();
  // drop a trailing month that is only partly covered by weekly data
  if(aw.length && months.length){ const lm = months[months.length - 1]; const wks = new Set(aw.filter(r => r.week_start.slice(0, 7) === lm.slice(0, 7)).map(r => r.week_start)).size; if(wks < 4){ monthly = monthly.filter(r => r.month !== lm); months = months.slice(0, -1); } }
  const totBy = new Map(); monthly.forEach(r => totBy.set(r.month, (totBy.get(r.month) || 0) + r.rev));
  monthly.forEach(r => r.share = div(r.rev, totBy.get(r.month)));
  const lastM = months[months.length - 1];
  const rankLast = monthly.filter(r => r.month === lastM).sort((a, b) => b.rev - a.rev);
  const y4a = b => /yes4all|y4a/i.test(b);
  const focus = [...new Set([...rankLast.filter(r => y4a(r.brand)).map(r => r.brand), ...rankLast.filter(r => !y4a(r.brand)).slice(0, 2).map(r => r.brand)])];
  const colorOf = b => y4a(b) ? PAL.s1 : b === focus.filter(x => !y4a(x))[0] ? PAL.s2 : b === focus.filter(x => !y4a(x))[1] ? PAL.s3 : PAL.other;
  const y4Last = rankLast.find(r => y4a(r.brand)), y4Prev = monthly.find(r => y4a(r.brand) && r.month === months[Math.max(0, months.length - 13)]);
  $('#mkTiles').innerHTML = [
    ['Quy mô ' + (lastM ? mLabel(lastM) : ''), f$(totBy.get(lastM)), months.length > 12 ? deltaHtml(totBy.get(lastM), totBy.get(months[months.length - 13])) + '<span>YoY</span>' : ''],
    ['Thị phần Yes4All (tập brand trong file)', y4Last ? fP(y4Last.share) : '—', y4Last && y4Prev ? deltaHtml(y4Last.share, y4Prev.share, false, true) + '<span>vs 12 tháng</span>' : '<span>chưa có trong nguồn</span>'],
    ['Xếp hạng Yes4All', y4Last ? '#' + (rankLast.findIndex(r => y4a(r.brand)) + 1) + ' / ' + rankLast.length : '—', ''],
    ['Brand dẫn đầu', rankLast[0] ? rankLast[0].brand : '—', rankLast[0] ? fP(rankLast[0].share) : ''],
  ].map(([k, v2, d]) => `<div class="tile"><div class="k">${k}</div><div class="v">${esc(v2)}</div><div class="d">${d}</div></div>`).join('');
  if(monthly.length){
    const hasPrice = monthly.some(r => isNum(r.price));
    $('#mkMapTitle').textContent = hasPrice ? 'Brand map: giá × thời gian × thị phần' : 'Brand map: thị phần theo thời gian';
    $('#mkMapHint').textContent = (hasPrice ? 'Trục dọc = giá bán trung bình (doanh thu ÷ units), trục ngang = tháng, kích thước = doanh thu. ' : 'Nguồn này chỉ có doanh thu theo brand, nên trục dọc là thị phần. ') + 'Yes4All màu cam, 2 đối thủ lớn nhất màu xanh, các brand khác màu xám. Kéo thanh trượt bên dưới để phóng to/thu nhỏ khoảng thời gian.';
    const brands = [...new Set(monthly.map(r => r.brand))].sort((a, b) => (focus.includes(b) - focus.includes(a)));
    const maxRev = Math.max(1, ...monthly.map(r => r.rev));
    let otherShown = false;
    const traces = brands.map(b => { const rs = monthly.filter(r => r.brand === b).sort((a, c) => a.month.localeCompare(c.month)); const hi = focus.includes(b); const leg = hi || !otherShown; if(!hi) otherShown = true;
      return {type:'scatter', mode:'lines+markers', name: hi ? b : 'Brand khác', legendgroup: hi ? b : 'other', showlegend: leg, x: rs.map(r => r.month), y: rs.map(r => hasPrice ? r.price : r.share),
        line:{color:colorOf(b), width: hi ? 1.6 : .8, shape:'spline'}, opacity: hi ? 1 : .5, marker:{size: rs.map(r => 7 + 40 * Math.sqrt(r.rev / maxRev)), color:colorOf(b), opacity: hi ? .78 : .38, line:{width:1.4, color:'#fff'}},
        customdata: rs.map(r => [r.share, r.rev, r.units]), hovertemplate:`<b>${esc(b)}</b> · %{x|%b-%y}<br>${hasPrice ? 'Giá TB: %{y:$.2f}<br>' : ''}Thị phần: %{customdata[0]:.1%}<br>Doanh thu: %{customdata[1]:$,.0f}<extra></extra>`}; });
    draw('mkMap', traces, lay({xaxis:ax({type:'date', tickformat:'%b-%y', rangeslider:{visible:true, thickness:.07, bgcolor:'#F4F6F9', bordercolor:PAL.line}, range: months.length > 13 ? [months[months.length - 13], addDaysIso(lastM, 27)] : undefined}),
      yaxis:ax(hasPrice ? {tickprefix:'$', title:{text:'Giá trung bình', font:{size:11, color:PAL.muted}}} : {tickformat:'.0%', title:{text:'Thị phần', font:{size:11, color:PAL.muted}}}), hovermode:'closest', margin:{l:60, r:110, t:8, b:30}, legend:{orientation:'h', y:1.1, x:0, font:{size:11, color:PAL.muted}},
      annotations: rankLast.filter(r => focus.includes(r.brand)).sort((a, b) => (hasPrice ? b.price - a.price : b.share - a.share)).map((r, i, arr) => ({x:lastM, y: hasPrice ? r.price : r.share, text:`<b>${esc(r.brand)}</b> ${fP(r.share, 0)}`, xanchor:'left', xshift:22, yshift:(arr.length - 1) * 7 - i * 14, showarrow:false, font:{size:10.5, color:PAL.ink}}))}));
  } else { mkCard('mkMap', false); }
  // ladder
  const prices = vr.filter(r => r.metric === 'price'), revs = vr.filter(r => r.metric === 'revenue');
  if(prices.length){
    const vars = [...new Set(prices.map(r => r.variation))];
    const brands = [...new Set(prices.map(r => r.brand))];
    const revOf = (b, v2) => { const r = revs.find(x => x.brand === b && x.variation === v2); return r ? +r.value : 0; };
    const vTot = new Map(vars.map(v2 => [v2, revs.filter(r => r.variation === v2).reduce((s, r) => s + (+r.value || 0), 0)]));
    const ladderFocus = [...new Set([...brands.filter(y4a), ...[...brands].sort((a, b) => revs.filter(r => r.brand === b).reduce((s, r) => s + +r.value, 0) - revs.filter(r => r.brand === a).reduce((s, r) => s + +r.value, 0)).filter(b => !y4a(b)).slice(0, 2)])];
    const lc = b => y4a(b) ? PAL.s1 : b === ladderFocus.filter(x => !y4a(x))[0] ? PAL.s2 : b === ladderFocus.filter(x => !y4a(x))[1] ? PAL.s3 : PAL.other;
    let oth = false;
    draw('mkLadder', brands.map(b => { const ps = prices.filter(r => r.brand === b); const hi = ladderFocus.includes(b); const leg = hi || !oth; if(!hi) oth = true;
      return {type:'scatter', mode:'markers', name: hi ? b : 'Brand khác', legendgroup: hi ? b : 'o', showlegend: leg, y: ps.map(r => r.variation), x: ps.map(r => +r.value),
        marker:{size: ps.map(r => 9 + 30 * Math.sqrt(div(revOf(b, r.variation), vTot.get(r.variation)) || 0)), color: lc(b), opacity: hi ? .85 : .4, line:{width:1.4, color:'#fff'}},
        customdata: ps.map(r => [div(revOf(b, r.variation), vTot.get(r.variation))]), hovertemplate:`<b>${esc(b)}</b> · %{y}<br>Giá: %{x:$.2f}<br>Thị phần trong variation: %{customdata[0]:.0%}<extra></extra>`}; }),
      lay({xaxis:ax({tickprefix:'$', title:{text:'Giá', font:{size:11, color:PAL.muted}}}), yaxis:ax({type:'category', categoryorder:'array', categoryarray: vars, automargin:true, autorange:'reversed'}), hovermode:'closest', margin:{l:10, r:16, t:8, b:54},
        shapes: vars.map(v2 => { const ps = prices.filter(r => r.variation === v2).map(r => +r.value); return {type:'line', xref:'x', yref:'y', x0:Math.min(...ps), x1:Math.max(...ps), y0:v2, y1:v2, line:{color:'#E4E7EC', width:6}, layer:'below'}; })}));
  } else { mkCard('mkLadder', false); }
  // price vs sales
  if(aw.length){
    const lastW = aw.reduce((m, r) => r.week_start > m ? r.week_start : m, '');
    const since = addDaysIso(lastW, -56);
    const g = new Map(); aw.filter(r => r.week_start > since && +r.price > 0).forEach(r => { const e = g.get(r.asin) || {asin:r.asin, brand:r.brand, title:r.title, p:0, u:0, n:0}; e.p += +r.price; e.u += +r.units || 0; e.n++; g.set(r.asin, e); });
    const pts = [...g.values()].map(e => ({...e, price: e.p / e.n, units: e.u / e.n})).filter(e => e.units > 0);
    $('#mkPsHint').textContent = `Mỗi chấm là một ASIN, trung bình 8 tuần gần nhất (tới ${dm(lastW)}). Trục log. Đường gạch = độ co giãn giá ước tính từ toàn bộ ASIN.`;
    const lx = pts.map(p => Math.log(p.price)), ly2 = pts.map(p => Math.log(p.units));
    const fit = pts.length >= 3 ? ols(lx, ly2) : null;
    const pmin = Math.min(...pts.map(p => p.price)), pmax = Math.max(...pts.map(p => p.price));
    const curve = Array.from({length: 24}, (_, i) => pmin * Math.pow(pmax / pmin, i / 23));
    const bset = [...new Set(pts.map(p => p.brand))]; let oth = false;
    draw('mkPs', [...bset.map(b => { const ps = pts.filter(p => p.brand === b); const hi = focus.includes(b); const leg = hi || !oth; if(!hi) oth = true;
      return {type:'scatter', mode:'markers', name: hi ? b : 'Brand khác', legendgroup: hi ? b : 'o', showlegend: leg, x: ps.map(p => p.price), y: ps.map(p => p.units), marker:{size: hi ? 10 : 8, color: colorOf(b), opacity: hi ? .85 : .45, line:{width:1.4, color:'#fff'}}, customdata: ps.map(p => [p.asin, (p.title || '').slice(0, 60)]), hovertemplate:`<b>${esc(b)}</b> %{customdata[0]}<br>%{customdata[1]}<br>Giá %{x:$.2f} · %{y:,.0f} units/tuần<extra></extra>`}; }),
      ...(fit ? [{type:'scatter', mode:'lines', name:'Xu hướng', x:curve, y:curve.map(p => Math.exp(fit.a + fit.b * Math.log(p))), line:{color:PAL.ink, width:1.4, dash:'dash'}, hoverinfo:'skip'}] : [])],
      lay({xaxis:ax({type:'log', tickprefix:'$', title:{text:'Giá (log)', font:{size:11, color:PAL.muted}}}), yaxis:ax({type:'log', tickformat:'~s', title:{text:'Units / tuần (log)', font:{size:11, color:PAL.muted}}}), hovermode:'closest', margin:{l:60, r:10, t:8, b:54}}));
    $('#mkEl').innerHTML = fit ? `<b>Độ co giãn ≈ ${fit.b.toFixed(2)}</b>: giá cao hơn 10% thì số bán thấp hơn khoảng ${Math.abs(fit.b * 10).toFixed(0)}% ở mặt bằng category (n = ${pts.length} ASIN). Đây là tương quan giữa các ASIN, chưa tách ảnh hưởng của review, ranking hay ads.` : '';
  } else { mkCard('mkPs', false); $('#mkPsHint').textContent = ''; $('#mkEl').innerHTML = ''; }
  // variation monthly
  const attrs = [...new Set(vm.map(r => r.attribute))];
  if(attrs.length){
    if(!MK.attr || !attrs.includes(MK.attr)) MK.attr = attrs[0];
    chipRow($('#mkAttr'), attrs.map(a => ({l:a})), a => a.l === MK.attr, a => { MK.attr = a.l; renderMK(); });
    const rows = vm.filter(r => r.attribute === MK.attr); const modes = [...new Set(rows.map(r => r.mode))]; const rr = rows.filter(r => r.mode === modes[0]);
    const vars = [...new Set(rr.map(r => r.variation))];
    draw('mkVar', vars.map((v2, i) => { const s = rr.filter(r => r.variation === v2).sort((a, b) => a.month.localeCompare(b.month)); return {type:'scatter', mode:'lines', stackgroup:'one', name:v2, x:s.map(r => r.month), y:s.map(r => +r.value), line:{width:1, color: i < 5 ? CAT5[i] : PAL.other}, hovertemplate:`${esc(v2)}: %{y:,.0f}<extra></extra>`}; }),
      lay({xaxis:ax({type:'date', tickformat:'%b-%y'}), yaxis:ax({tickformat:'~s', title:{text: 'Market size (' + (modes[0] || 'giá trị') + ')', font:{size:11, color:PAL.muted}}}), hovermode:'x unified', margin:{l:56, r:10, t:8, b:54}}));
  } else { $('#mkAttr').innerHTML = '';
    const revs2 = vr.filter(r => r.metric === 'revenue');
    if(revs2.length){
      // no monthly data: market size per variation, stacked by brand, from the brand × variation table
      const vars = [...new Set(revs2.map(r => r.variation))];
      const tot = new Map(); revs2.forEach(r => tot.set(r.brand, (tot.get(r.brand) || 0) + +r.value));
      const brands = [...tot.keys()].sort((a, b) => tot.get(b) - tot.get(a));
      const y4a = b => /yes4all|y4a/i.test(b);
      const pal = [PAL.s2, PAL.s3, '#7A8AA0', '#A3ACB8', '#C3CAD4'];
      let k = 0;
      draw('mkVar', brands.map(b => ({type:'bar', name:b, x:vars, y:vars.map(v2 => { const r = revs2.find(x => x.brand === b && x.variation === v2); return r ? +r.value : 0; }),
        marker:{color: y4a(b) ? PAL.s1 : pal[Math.min(k++, pal.length - 1)]}, hovertemplate:`<b>${esc(b)}</b> · %{x}<br>%{y:,.0f}<extra></extra>`})),
        lay({barmode:'stack', xaxis:ax({type:'category'}), yaxis:ax({tickformat:'~s', title:{text:'Market size (theo file)', font:{size:11, color:PAL.muted}}}), hovermode:'closest', legend:{orientation:'h', y:-0.18}}));
    } else mkCard('mkVar', false);
  }
  { const g = $('#mkLadder').closest('.grid2'); if(g) g.hidden = !hasQ || [...g.querySelectorAll(':scope > .card')].every(c => c.hidden); }
  if(window.V3 && V3.renderCalc) V3.renderCalc($('#mkCalcHost'));
}

// =====================================================================
// Tab routing
// =====================================================================
V2.activeTab = 'sales';
V2.onTab = function(tab){
  V2.activeTab = tab;
  if(!ROWS.length) return;
  if(tab === 'perf'){ if(SPdirty || !SPbuilt) renderSP(!SPbuilt); }
  else if(tab === 'wr'){ if(WRdirty || !WRbuilt) renderWR(); }
  else if(tab === 'ads'){ if(ADSdirty) renderAdsV2(); }
  else if(tab === 'mk'){ renderMK(); }
  if(window.V3 && V3.onTab) V3.onTab(tab);
  setTimeout(() => $$('#view-' + tab + ' .js-plotly-plot').forEach(p => { try { Plotly.Plots.resize(p); } catch(_){ } }), 60);
};
V2.h = { $, $$, esc, div, isNum, f$, f$2, fN, fP, dm, mLabel, sundayOf, addMonths, daysIn, rpcAll, selectAll, selectPar, missingSchema, draw, lay, ax, PAL, CAT5, divScale, deltaHtml, toast, skuInfo, stockOf, matchGS, derive, emptyAgg, addInto, withCm3, recsFor, pearson, ols, strength };
V2.onMonthChange = function(){ SPdirty = true; WRdirty = true; ADSdirty = true; V2.onTab(V2.activeTab); };
V2.onAdsFilter = function(){ ADSdirty = true; if(V2.activeTab === 'ads') renderAdsV2(); };
})();
