// =====================================================================
// Inventory Tracking tab — Commercial · US · Team Tú
// Mục tiêu: PIC xem nhanh tồn, biết hàng về tuần nào, tìm đúng PO cần follow.
//
// Data (supabase_inventory_tracking.sql), loaded automatically every hour from
// "For_Sales_Incoming_Tracker.xlsx" by the Edge Function pull-inventory (Power Automate):
//   incoming_detail     01_AMZ_incoming_details (source AMZ: hàng về kho Amazon, AVC)
//                       02_Y4A_incoming_details (source Y4A: hàng về kho mình, kéo sớm được)
//   inventory_sellable  06_ USA_Sellable INV + 07_INT Sellable INV (tồn Y4A / AMZ per SKU)
//   amz_inventory_asin  04_AMZ_sellable details (Vendor Central per ASIN: sellable on-hand)
//   incoming_eta_log    USA lines of every load → ETA history (cột Lịch sử ETA của danh sách lô)
//   inventory_daily     one row per SKU per day (supabase_inventory_daily.sql, trigger on every load) → Lịch sử tồn kho
// Sales: sales_daily (RPC units_by_sku, day + week grain).
// PIC / Main PL / SKU: follow-up (ROWS, table skus).
//
// Layout (top → bottom):
//   bộ lọc · ngày dữ liệu · Incoming theo tuần (chart chính, 3 chế độ) · KPI ·
//   Theo dõi theo SKU (AMS / MOC / OOS, 6 dòng rồi cuộn) · Lịch sử tồn kho (snapshot mỗi ngày) ·
//   Tồn kho vs nhu cầu (khối chung với Product Performance: V2.invBlock — Main PL kèm SKU, 6 dòng rồi cuộn, chart dự phóng) · Incoming PO (trạng thái + danh sách lô) ·
//   Tổng hợp theo PIC · Phân tích hàng trễ (thu gọn)
//
// on_time_status in the file:
//   normal · delay vs expected = ETA hiện tại lùi so với ETA ban đầu ·
//   delay vs current = đã quá ETA mà chưa thành sellable (quá hạn)
//
// Forecast (USA): chạy 1 lần mỗi tuần (Edge Function forecast-weekly, pg_cron Chủ nhật) → bảng forecast_weekly.
// Mỗi SKU: làm sạch tuần hết hàng / tuần sale đột biến, backtest 7 mô hình (MA4, MA8, MA13, SES, Holt damped,
// Croston, Ensemble) 12 mốc × 8 tuần, chọn điểm WAPE + |Bias| + 0.1 MAPE thấp nhất (supabase/functions/_shared/forecast_engine.mjs).
// Dùng cho bộ lọc Rủi ro, chart theo SKU, tổng hợp PIC và AI.
// =====================================================================
(function(){
const root = typeof window !== 'undefined' ? window : globalThis;
const INV = root.INV = root.INV || {};
const H = () => root.V2.h;
// SKU → Amazon listing (helper from v2.js; plain bold text when the SKU has no ASIN)
const link = sku => (root.V2 && root.V2.skuLink ? root.V2.skuLink(sku) : '<b>' + String(sku) + '</b>');
const DAY = 86400000;

// ---------------------------------------------------------------- dates
const iso = d => d.toISOString().slice(0, 10);
const addD = (s, n) => iso(new Date(Date.parse(s + 'T00:00:00Z') + n * DAY));
const dow = s => new Date(s + 'T00:00:00Z').getUTCDay();
const sunday = s => addD(s, -dow(s));
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
const md = s => s ? s.slice(5, 7) + '/' + s.slice(8, 10) : '—';
const mdy = s => s ? s.slice(5, 7) + '/' + s.slice(8, 10) + '/' + s.slice(0, 4) : '—';
const maxOf = a => a.filter(Boolean).sort().pop() || null;

// ---------------------------------------------------------------- forecast
// The weekly run (Edge Function forecast-weekly, every Sunday, supabase_forecast_weekly.sql) stores each SKU's model
// and forecast in forecast_weekly; the tab reads the latest run, so the model and the numbers stay fixed for the week.
// The same engine (supabase/functions/_shared/forecast_engine.mjs) is loaded here only for a SKU the run has no
// forecast for (new SKU, or no run yet / older than 4 weeks): that one is marked "tạm".
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const ENGINE = 'supabase/functions/_shared/forecast_engine.mjs';
let engineP = null;
const loadEngine = () => engineP || (engineP = import(new URL(ENGINE, document.baseURI).href).then(m => { INV.forecastSeries = m.forecastSeries; INV.FC_RULE = m.FC_RULE; return m; }));
INV.FC_RULE = 'Forecast chạy mỗi tuần (Chủ nhật): mỗi SKU backtest 7 mô hình, chọn điểm WAPE + |Bias| + 0.1 × MAPE thấp nhất.';
// latest weekly run: Map sku → row, the run week and when it ran (none: table missing or empty)
async function loadForecasts(){
  try {
    const last = await sb.from('forecast_weekly').select('run_week,created_at').order('run_week', {ascending: false}).limit(1);
    if(last.error) throw last.error;
    const w = last.data && last.data[0]; if(!w) return {week: null, by: new Map()};
    const rows = await H().selectAll('forecast_weekly', q => q.eq('run_week', w.run_week));
    return {week: w.run_week, at: rows.reduce((m, r) => r.created_at > m ? r.created_at : m, ''), by: new Map(rows.map(r => [r.sku, r]))};
  } catch(e){ console.warn('forecast_weekly', e); return {week: null, by: new Map()}; }
}

// ---------------------------------------------------------------- AMS (average monthly sales)
// Rule, per SKU and per period:
//   1) chỉ xét "ngày có dữ liệu" = ngày sales_daily có số (của bất kỳ SKU nào). Ngày không có file
//      là ngày THIẾU DỮ LIỆU và bị bỏ qua; ngày có dữ liệu mà SKU không có dòng = bán 0.
//   2) median daily units của SKU trên các ngày có dữ liệu (trước khi loại ngày nào).
//   3) ngày có units < 15% × median = nghi OOS → loại.
//   4) AMS = tổng units các ngày hợp lệ ÷ số ngày hợp lệ × 30.
//   5) median = 0 → không xác định được OOS: AMS tính trên mọi ngày có dữ liệu,
//      ghi "Không đủ baseline để xác định OOS".
//   6) SKU mới bán trong kỳ (năm hoặc 3M) chỉ xét từ ngày đầu tiên có bán (INV.amsIn). Mới = 12 tháng trước kỳ không bán.
const OOS_SHARE = 0.15;
const median = a => { if(!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
INV.AMS_RULE = 'AMS = tổng units các ngày hợp lệ ÷ số ngày hợp lệ × 30.\n' +
  '• Chỉ tính ngày có dữ liệu sales (ngày không có file = thiếu dữ liệu, bỏ qua; ngày có file mà SKU không bán = 0).\n' +
  '• Median daily sales của từng SKU trong kỳ, tính trước khi loại ngày.\n' +
  '• Ngày có sales < 15% × median = nghi OOS → loại khỏi AMS.\n' +
  '• Median = 0: tính trên mọi ngày có dữ liệu, ghi "Không đủ baseline để xác định OOS".\n' +
  '• SKU mới bán trong kỳ (12 tháng trước đó không bán): tính từ ngày đầu tiên có bán.\n' +
  'MOC = SALABLE AMZ+Y4A ÷ AMS của kỳ tương ứng (— nếu AMS = 0 hoặc thiếu dữ liệu).';
// series: Map date → units (only the SKU's rows), dataDays: sorted ISO dates of the period that have data,
// calDays: calendar days of the period. Returns the AMS and how it was obtained.
INV.ams = function(series, dataDays, calDays){
  const nData = dataDays.length, nMissing = Math.max(0, (calDays || nData) - nData);
  if(!nData) return {ams: null, median: null, nData, nValid: 0, nOos: 0, nMissing, note: 'Không có dữ liệu sales trong kỳ'};
  const vals = dataDays.map(d => Math.max(0, +(series && series.get(d)) || 0));
  const med = median(vals), total = vals.reduce((s, v) => s + v, 0);
  if(med <= 0) return {ams: total / nData * 30, median: 0, nData, nValid: nData, nOos: 0, nMissing, note: 'Không đủ baseline để xác định OOS'};
  const valid = vals.filter(v => v >= OOS_SHARE * med);
  return {ams: valid.reduce((s, v) => s + v, 0) / valid.length * 30, median: med, nData, nValid: valid.length, nOos: nData - valid.length, nMissing, note: ''};
};
// AMS of a SKU in a period, 3M or the year. P: {from, days, cal, first: Map sku → its first day of sales, only of SKUs that began after `from` (newcomers)}
INV.amsIn = function(sku, series, P){
  const since = P.first && P.first.get(sku); if(!since) return INV.ams(series, P.days, P.cal);
  return {...INV.ams(series, P.days.filter(d => d >= since), P.cal - daysBetween(P.from, since)), since};
};
// The other parts of MOC 3M. The VM deal page (vm-list.js) uses these same functions, so there is one formula.
// Sellable stock of a SKU: s = its inventory_sellable row, As = its amz_inventory_asin rows.
// SALABLE AMZ = Amazon sellable on-hand (AMZ sellable inv details col I, sum over the SKU's ASINs); SKU without ASIN rows → inv_amz of the file
INV.stock = function(s, As){
  const amzSrc = As.some(a => a.sellable_on_hand_units != null) ? 'asin' : 'file';
  const amz = Math.max(0, amzSrc === 'asin' ? As.reduce((t, a) => t + (+a.sellable_on_hand_units || 0), 0) : +(s && s.inv_amz) || 0);
  const y4a = Math.max(0, +(s && s.inv_y4a) || 0);
  return {amzSrc, amz, y4a, tot: amz + y4a};
};
// "3M" = the 90 days up to the latest sales date; days: the ISO dates that have sales data
INV.m3 = (days, max) => { const from = addD(max, -89); return {days: days.filter(d => d >= from && d <= max), cal: 90, from}; };
// "năm" next to 3M on the VM deal page: this year. In its first 90 days it has less to say than 3M, so the whole year before stands there
INV.yearOf = max => { const y = +max.slice(0, 4), year = String(addD(max, -89) < y + '-01-01' ? y - 1 : y); return {year, from: year + '-01-01', to: [year + '-12-31', max].sort()[0]}; };
INV.moc = (tot, a) => a && a.ams > 0 ? tot / a.ams : null;
// "ETA trong file": Current ETA, else Original ETA; null when the tracker has neither
INV.etaFile = r => r.eta_salable_date || r.eta_salable_original || null;

// ---------------------------------------------------------------- state
const IV = {country: 'USA', pic: '', pl: '', spl: '', sku: '', src: '', risk: '', q: '', etaMode: 'file', gran: 'week', dwk: 0, mode: 'pl',
  data: null, newer: null, loadedFor: null, sales: null, daily: null, rows: [], sort: 'oosSort', dir: 1, sel: null,
  lf: null, ghost: false, view: 'chart', grid: 'inc', memo: {pl: new Map(), sku: new Map()}};
const HZN = 16;   // weeks on the chart / projection
// USA only; the SKU list, PIC, Main PL / Sub PL and lifecycle come from the follow-up (table skus)
const followUp = () => (typeof ROWS !== 'undefined' && Array.isArray(ROWS) ? ROWS : []);
const C = {amz:'#2a78d6', amzD:'#9EC3EF', amzO:'#D64545', y4a:'#1baf7a', y4aD:'#9ADBC2', fc:'#E86A10', stock:'#002859', act:'#66707C', warn:'#eda100', other:'#A3ACB8'};
// categorical slots in fixed order (validated default palette); a 9th series folds into "Khác"
const CAT = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
const STAGES = ['Pre-pipeline', 'In production', 'Pipeline', 'In land transit'];
const STAGE_C = {'Pre-pipeline': '#C6DBF2', 'In production': '#86B2E6', 'Pipeline': '#3F7FD0', 'In land transit': '#1D4F91', 'Khác': C.other};
const STATUS_VI = {'normal': 'Đúng hạn', 'delay vs expected': 'Trễ so với ETA ban đầu', 'delay vs current': 'Quá ETA, chưa về'};
const MODE_VI = {pl: 'Main PL', sku: 'SKU', stage: 'Hàng đang ở đâu'};
const OTHER = 'Khác';

// ---------------------------------------------------------------- load
async function load(){
  const h = H(), c = IV.country;
  // sales start as soon as the date bounds are known, in parallel with the inventory tables
  // (they used to wait for the inventory to finish first)
  const needSales = c === 'USA' && (!IV.sales || !IV.daily);
  const sales = !needSales ? null : (window.V2 && V2.maxDateP ? V2.maxDateP() : sb.rpc('sales_date_bounds').then(b => b.data && b.data[0] && b.data[0].max_date, e => { console.warn(e); return null; }))   // shared with the dashboard's own lookup (v2.js coreFetch)
    .then(async max => {
      if(!max) return;
      const key = cacheKey(c, max), hit = !IV.noCache && readSalesCache(key);
      if(hit){ IV.sales = hit.sales; IV.daily = hit.daily; IV.salesCachedAt = hit.at; return; }
      await Promise.all([
        IV.sales ? null : loadSales(max).then(s => { IV.sales = s; }),
        IV.daily ? null : loadDaily(max).then(d => { IV.daily = d; }),
      ]);
      IV.salesCachedAt = null; IV.noCache = false;
      if(IV.sales && IV.daily) writeSalesCache(key, IV.sales, IV.daily);
    });
  const fcRunP = c === 'USA' ? loadForecasts() : Promise.resolve({week: null, by: new Map()});
  const [inc, sell, asin, ups] = await Promise.all([
    selectPar('incoming_detail', q => q.eq('country', c)),
    h.selectAll('inventory_sellable', q => q.eq('country', c)),
    h.selectAll('amz_inventory_asin', q => q.eq('country', c)).catch(() => []),
    sb.from('inventory_uploads').select('*').order('uploaded_at', {ascending: false}).limit(1).then(r => r.data || [], () => []),
  ]);
  IV.data = {inc, sell, asin, up: ups[0] || null};
  IV.loadedFor = c;
  await sales;
  IV.fcRun = await fcRunP;
  const S = IV.sales, wk0 = S ? addD(S.lastSat, 1) : null;
  const usable = IV.fcRun.week && wk0 && daysBetween(IV.fcRun.week, wk0) <= 28;
  if(S && [...S.by.keys()].some(k => !usable || !IV.fcRun.by.has(k))) await loadEngine().catch(e => console.warn('forecast engine', e));
}
// all rows of a table: the first page brings the row count, the other pages are then fetched in parallel
// ordered by id (fetchAllRows in dashboard.js, page size = the server's row cap); page by page if that fails
async function selectPar(table, build){
  try { return await fetchAllRows(o => build(sb.from(table).select('*', o)).order('id', {ascending: true})); }
  catch(e){ return H().selectAll(table, build); }
}
// ---- browser cache of the sales history (it changes once a day): reused while the latest sales date,
// the country and the follow-up SKU list are the same, for at most CACHE_H hours. "↻ Tải lại" bypasses it.
const CACHE_K = 'iv.salesCache.v1', CACHE_H = 6;
function cacheKey(c, max){ const sk = (skuScope() || []).slice().sort().join(','); let x = 0; for(let i = 0; i < sk.length; i++) x = (x * 31 + sk.charCodeAt(i)) | 0; return c + '|' + max + '|' + sk.length + ':' + x; }
function readSalesCache(key){
  try {
    const o = JSON.parse(localStorage.getItem(CACHE_K) || 'null');
    if(!o || o.key !== key || Date.now() - o.at > CACHE_H * 3600e3) return null;
    const S = o.sales, D = o.daily; if(!D.first || !D.first3) return null;   // kept by an older version of the page
    const sales = {weeks: S.weeks, maxDate: S.maxDate, lastSat: S.lastSat, by: new Map(Object.entries(S.by))};
    const by = new Map(Object.entries(D.by).map(([k, [di, u]]) => [k, new Map(di.map((d, j) => [D.dataDays[d], u[j]]))]));
    return {at: o.at, sales, daily: {from: D.from, maxDate: D.maxDate, year: D.year, dataDays: D.dataDays, by, first: new Map(D.first), first3: new Map(D.first3)}};
  } catch(e){ return null; }
}
function writeSalesCache(key, sales, daily){
  try {
    const di = new Map(daily.dataDays.map((d, i) => [d, i])), by = {};
    daily.by.forEach((m, k) => { const a = [], u = []; m.forEach((v, d) => { if(di.has(d)){ a.push(di.get(d)); u.push(v); } }); by[k] = [a, u]; });
    localStorage.setItem(CACHE_K, JSON.stringify({key, at: Date.now(),
      sales: {weeks: sales.weeks, maxDate: sales.maxDate, lastSat: sales.lastSat, by: Object.fromEntries(sales.by)},
      daily: {from: daily.from, maxDate: daily.maxDate, year: daily.year, dataDays: daily.dataDays, by, first: [...daily.first], first3: [...daily.first3]}}));
  } catch(e){ try { localStorage.removeItem(CACHE_K); } catch(_){} }   // quota / private mode: just don't cache
}
// only the follow-up SKUs (the tab never shows others); empty follow-up → every SKU
const skuScope = () => { const s = [...new Set(followUp().map(r => r.sku).filter(Boolean))]; return s.length ? s : null; };
// complete weeks of sales per SKU (Sunday start), 78 weeks back — forecast
async function loadSales(max, skus = skuScope()){
  const h = H();
  try {
    const lastSat = dow(max) === 6 ? max : addD(sunday(max), -1);
    const from = addD(sunday(lastSat), -77 * 7);
    const rows = await unitsOf(from, lastSat, 'week', skus);
    const weeks = []; for(let w = from; w <= lastSat; w = addD(w, 7)) weeks.push(w);
    const idx = new Map(weeks.map((w, i) => [w, i])), by = new Map();
    rows.forEach((m, sku) => { const a = Array(weeks.length).fill(0); m.forEach((u, w) => { if(idx.has(w)) a[idx.get(w)] += u; }); by.set(sku, a); });
    return {weeks, by, maxDate: max, lastSat};
  } catch(e){ console.warn(e); return null; }
}
// daily units per SKU from Jan 1 of the latest sales year (or 90 days back, whichever is earlier)
// to the latest sales date — AMS <năm> / AMS 3M / MTD.
async function loadDaily(max){
  try {
    const yStart = max.slice(0, 4) + '-01-01', from = [yStart, addD(max, -89)].sort()[0];
    const [by, prior, prior3] = await Promise.all([unitsOf(from, max, 'day', skuScope()), yearBefore(yStart, skuScope()), yearBefore(addD(max, -89), skuScope())]);
    const dataDays = daysOf([...by.values()]), first = newcomers(by, dataDays.filter(d => d >= yStart), prior), first3 = newcomers(by, INV.m3(dataDays, max).days, prior3);
    return {from, maxDate: max, year: max.slice(0, 4), dataDays, by, first, first3};
  } catch(e){ console.warn(e); return null; }
}
// units per SKU and day, week (its Sunday) or month (its 1st): Map sku → Map date → units (skus null = every SKU). A failed read rejects.
// units_by_sku() (supabase_units_by_sku.sql) answers half a year of days at once, weeks and months whole; a date without a row for the SKU is not in its Map
async function unitsOf(from, max, grain, skus){
  const n = grain === 'day' ? 182 : 3650, parts = []; for(let a = from; a <= max; a = addD(a, n)){ const b = addD(a, n - 1); parts.push(H().rpcJson('units_by_sku', {p_from: a, p_to: b < max ? b : max, p_grain: grain, p_skus: skus})); }
  const by = new Map();
  (await Promise.all(parts)).forEach(({periods, units}) => Object.entries(units).forEach(([sku, list]) => {
    if(!by.has(sku)) by.set(sku, new Map()); const m = by.get(sku);
    list.forEach((u, i) => { if(u !== null) m.set(periods[i], (m.get(periods[i]) || 0) + (+u || 0)); }); }));
  return by;
}
// The SKUs that began to sell inside a period (days: its days with data) → Map sku → first day with units.
// One that sold in the 12 months before the period is not new: its days of 0 at the start count
// (before: yearBefore(from), asked together with the period itself)
const yearBefore = (from, skus) => unitsOf(addD(from, -365), addD(from, -1), 'month', skus);
function newcomers(by, days, before){
  const first = new Map();
  if(days.length) by.forEach((m, sku) => { const d = days.find(x => m.get(x) > 0); if(d && d > days[0]) first.set(sku, d); });
  before.forEach((m, sku) => { if([...m.values()].some(u => u > 0)) first.delete(sku); });
  return first;
}
const daysOf = series => [...new Set(series.flatMap(m => [...m.keys()]))].sort();
// ---- the numbers behind MOC 3M and the arrivals, read again for the VM deal page (vm-deal.js), hidden SKUs included.
// skus: every SKU to read; shown: those the dashboard shows, whose sales days are the "ngày có dữ liệu" of AMS, as on this tab.
// Unlike load() above, a read that fails or comes back empty rejects, with .what = what is missing: nothing may be suggested from it.
INV.fresh = async function(skus, shown){
  if(V2.clearMemo) V2.clearMemo();
  const h = H(), c = 'USA';
  const need = (what, p, some) => Promise.resolve(p).then(v => { if(some && !v.length) throw new Error('chưa có dữ liệu'); return v; }).catch(e => { throw Object.assign(new Error(String((e && e.message) || e)), {what}); });
  const sales = (async () => {
    const {data, error} = await sb.rpc('sales_date_bounds'); if(error) throw error;
    const max = data && data[0] && data[0].max_date; if(!max) throw new Error('chưa có dữ liệu');
    const [by, prior] = await Promise.all([unitsOf(addD(max, -89), max, 'day', skus), yearBefore(addD(max, -89), skus)]), days = daysOf(shown.map(s => by.get(s)).filter(Boolean));
    if(!days.length) throw new Error('chưa có dữ liệu');
    return {max, by, days, first: newcomers(by, days, prior)};
  })();
  const [inc, sell, asin, sold] = await Promise.all([
    need('hàng về', h.selectPar('incoming_detail', q => q.eq('country', c), ['id']), true),
    need('tồn kho', h.selectPar('inventory_sellable', q => q.eq('country', c), ['sku']), true),
    need('tồn kho', h.selectPar('amz_inventory_asin', q => q.eq('country', c), ['asin'])),
    need('số bán', sales)]);
  const kept = readSalesCache(cacheKey(c, sold.max));
  if(!kept || !sameSales(kept.daily, sold, shown)) try { localStorage.removeItem(CACHE_K); } catch(e){}
  IV.newer = {sold, shown};
  return {inc, sell, asin, ...sold};
};
// the sales of the year for INV.ams(), next to `sold`, what INV.fresh gave: only the days before its 3 months are read.
// → {year, from, days, cal, by, first} for INV.amsIn(); as on this tab, the days with data are those of the SKUs the dashboard shows
INV.year = async function(skus, shown, sold){
  const {year, from, to} = INV.yearOf(sold.max), [old, prior] = await Promise.all([unitsOf(from, [to, addD(sold.max, -90)].sort()[0], 'day', [...new Set([...skus, ...shown])]), yearBefore(from, skus)]);
  const days = [...daysOf(shown.map(s => old.get(s)).filter(Boolean)), ...sold.days.filter(d => d >= from && d <= to)];
  const by = new Map(skus.map(s => [s, new Map([...(old.get(s) || []), ...(sold.by.get(s) || [])])]));
  return {year, from, days, cal: daysBetween(from, to) + 1, by, first: newcomers(by, days, prior)};
};
// are the 3 months of sales in D (IV.daily) the ones INV.fresh just read?
function sameSales(D, sold, shown){
  if(!D || D.maxDate !== sold.max) return false;
  const m3 = INV.m3(D.dataDays, D.maxDate).days;
  return m3.join() === sold.days.join() && shown.every(s => { const a = D.by.get(s), b = sold.by.get(s); return m3.every(d => ((a && a.get(d)) || 0) === ((b && b.get(d)) || 0)); });
}
// The Inventory tab must show the same MOC as the VM deal page: after an INV.fresh it reads its stock again when it opens next, and its
// sales history only when that differs. Only INV.render calls this: INV.fresh may end while this tab is open or loading, and must not empty it.
function dropOlder(){
  if(!IV.newer) return;
  const {sold, shown} = IV.newer; IV.newer = null; IV.data = null;
  if(IV.daily && !sameSales(IV.daily, sold, shown)) IV.sales = IV.daily = null;
}
// ---------------------------------------------------------------- compute
// expected extra delay per source × physical status, learned from the file itself:
// mean of max(0, ETA now − ETA original) over lines that have an original ETA.
function slipBuffers(inc){
  const g = new Map();
  inc.forEach(r => { if(!r.eta_salable_original || !r.eta_salable_date) return; const k = r.source + '|' + (r.physical_status || '');
    const a = g.get(k) || {s: 0, n: 0}; a.s += Math.max(0, daysBetween(r.eta_salable_original, r.eta_salable_date)); a.n++; g.set(k, a); });
  const out = new Map(); g.forEach((a, k) => out.set(k, a.n ? Math.round(a.s / a.n) : 0)); return out;
}
// ETA used by the projection: due / no-ETA lines are put at the file date (+1 week when cautious)
function etaOf(r, logDate, buf){
  const base = r.eta_salable_date || logDate;
  if(IV.etaMode !== 'safe') return base < logDate ? logDate : base;
  if(base < logDate) return addD(logDate, 7);                        // quá hạn: giả định về trong 1 tuần
  return addD(base, buf.get(r.source + '|' + (r.physical_status || '')) || 0);
}
// the weekly run's forecast of a SKU, from week wk0 on (fc[0] = the run week); null when none or older than 4 weeks
function storedFc(sku, wk0, R){
  const r = R && R.by.get(sku); if(!r) return null;
  const off = Math.round(daysBetween(r.run_week, wk0) / 7); if(off < 0 || off > 4) return null;
  const fc = (r.fc || []).slice(off).map(Number); while(fc.length < HZN + 1) fc.push(fc.length ? fc[fc.length - 1] : 0);
  const num = v => v == null ? null : +v;
  return {model: r.model, wape: num(r.wape), mape: num(r.mape), bias: num(r.bias), score: num(r.score), fc, scores: r.scores || {},
    nCens: r.n_cens, nSpike: r.n_spike, runWeek: r.run_week};
}
// The demand of a SKU by week, from week wk0 on: the weekly run, else the engine on hist (its complete weeks of sales). null = never sold, no forecast
function forecastOf(sku, hist, amz, wk0, run){
  if(!hist) return null;
  let f = storedFc(sku, wk0, run);
  if(!f && INV.forecastSeries) f = {...INV.forecastSeries(hist, HZN + 1), temp: true};
  // out of stock now and the last 4 weeks fell below half of weeks 5–12: sales were capped by stock,
  // not by demand, so use the level before the stock-out
  const r4 = mean(hist.slice(-4).map(v => Math.max(0, v))), r12 = mean(hist.slice(-12, -4).map(v => Math.max(0, v)));
  if(amz <= 0 && r12 > 0 && r4 < r12 * 0.5){ f = {...f, model: 'OOS-adjusted', wape: null, mape: null, bias: null, fc: Array(HZN + 1).fill(r12)}; }
  return f;
}
// The same demand for the VM deal page. nums: what INV.fresh gave → {wk0, from: the first day still to be sold, by: Map sku → units a week from wk0 on}; a SKU that never sold is not in `by`.
// Rejects when the sales cannot be read
INV.demand = async function(skus, nums){
  const log = nums.inc.reduce((m, r) => r.log_date > m ? r.log_date : m, '') || iso(new Date()), wk0 = sunday(log);
  const [run, S] = await Promise.all([loadForecasts(), loadSales(nums.max, skus)]); if(!S) throw new Error('Chưa đọc được số bán để forecast');
  if(skus.some(s => S.by.has(s) && !storedFc(s, wk0, run))) await loadEngine();
  const stock = new Map(nums.sell.map(r => [r.sku, r])), asins = new Map(); nums.asin.forEach(r => { if(!asins.has(r.sku)) asins.set(r.sku, []); asins.get(r.sku).push(r); });
  const by = new Map(); skus.forEach(s => { const f = forecastOf(s, S.by.get(s), INV.stock(stock.get(s), asins.get(s) || []).amz, wk0, run); if(f) by.set(s, f.fc); });
  return {wk0, from: nums.max >= wk0 ? addD(nums.max, 1) : wk0, by};
};
// Stock on the morning of `start`: day by day the lots that arrive (lots: [{day, qty}]) less a seventh of the week's demand, never below 0, as the projection of this tab does by week.
// After the last week of the forecast its last week goes on
INV.stockOn = function(tot, lots, demand, sku, start){
  const fc = demand.by.get(sku), at = new Map(); let st = tot;
  lots.forEach(l => { if(l.day < demand.from) st += l.qty; else if(l.day < start) at.set(l.day, (at.get(l.day) || 0) + l.qty); });
  for(let d = demand.from; d < start; d = addD(d, 1)){ st += at.get(d) || 0; if(fc) st = Math.max(0, st - Math.max(0, fc[Math.min(fc.length - 1, Math.floor(daysBetween(demand.wk0, d) / 7))]) / 7); }
  return st;
};
function compute(){
  const h = H(), D = IV.data; if(!D) return;
  const info = new Map(followUp().map(r => [r.sku, r]));
  const logDate = D.inc.reduce((m, r) => r.log_date > m ? r.log_date : m, '') || iso(new Date());
  const wk0 = sunday(logDate), weeks = Array.from({length: HZN}, (_, i) => addD(wk0, i * 7));
  const buf = slipBuffers(D.inc); IV.buf = buf; IV.logDate = logDate; IV.weeks = weeks;
  // day view: one bucket per day from the earliest file date through the Saturday of week 16 (shown 4 weeks at a time)
  const d0 = D.inc.reduce((m, r) => r.log_date && (!m || r.log_date < m) ? r.log_date : m, '') || logDate, nd = daysBetween(d0, addD(wk0, HZN * 7 - 1)) + 1;
  IV.d0 = d0; IV.nd = nd;
  const dayOf = s => { const i = daysBetween(d0, s); return i >= nd ? 'after' : Math.max(0, i); };
  const sell = new Map(D.sell.map(r => [r.sku, r]));
  const asinBy = new Map(); D.asin.forEach(r => { if(!r.sku) return; if(!asinBy.has(r.sku)) asinBy.set(r.sku, []); asinBy.get(r.sku).push(r); });
  const lines = D.inc.map(r => {
    const qty = +r.qty || 0, cur = INV.etaFile(r) || r.log_date;   // no Current ETA in the tracker: Original ETA, else the file date
    // lot without an Original ETA in the tracker: treated as on time (Original ETA = Current ETA)
    const orig0 = r.eta_salable_original || cur || null;
    const slip = orig0 && cur ? daysBetween(orig0, cur) : null;   // Delay Days
    const due = cur < r.log_date;                                           // đã đến hạn, vẫn incoming
    const overdue = due ? daysBetween(cur, r.log_date) : 0;
    const etaUse = due ? null : IV.etaMode === 'safe' ? addD(cur, buf.get(r.source + '|' + (r.physical_status || '')) || 0) : cur;
    const wi = etaUse ? Math.floor(daysBetween(wk0, etaUse) / 7) : null;
    const bucket = due ? 'due' : wi >= HZN ? 'after' : Math.max(0, wi);
    // "cột ma": the week the lot was planned in by its Original ETA (no buffer); past → 'due', none → null
    const org = orig0, owi = org && org >= r.log_date ? Math.floor(daysBetween(wk0, org) / 7) : null;
    const obucket = !org ? null : org < r.log_date ? 'due' : owi >= HZN ? 'after' : Math.max(0, owi);
    const db = due ? 'due' : dayOf(etaUse), dob = !org ? null : org < r.log_date ? 'due' : dayOf(org);
    const k = info.get(r.sku) || {};
    return {...r, qty, slip, overdue, due, etaUse, bucket, obucket, db, dob, eta: etaOf(r, r.log_date, buf),
      pl: k.mainPL || r.product_line || '—', pic: k.pic || 'Unassigned',
      stage: STAGES.includes(r.physical_status) ? r.physical_status : OTHER};
  });
  IV.lines = lines; applyGran();
  const bySku = new Map(); lines.forEach(l => { if(!bySku.has(l.sku)) bySku.set(l.sku, []); bySku.get(l.sku).push(l); });
  // AMS periods
  const DD = IV.daily, S = IV.sales;
  let per = null;
  if(DD){
    const yStart = DD.year + '-01-01', mStart = DD.maxDate.slice(0, 8) + '01';
    per = {ytd: {days: DD.dataDays.filter(d => d >= yStart), cal: daysBetween(yStart, DD.maxDate) + 1, from: yStart, first: DD.first},
           m3: {...INV.m3(DD.dataDays, DD.maxDate), first: DD.first3}, mStart};
    IV.per = per;
  }
  const skus = new Set(followUp().map(r => r.sku));   // every SKU of the follow-up, also those without stock or incoming
  const rows = [];
  for(const sku of skus){
    const k = info.get(sku) || {}, s = sell.get(sku) || {}, L = bySku.get(sku) || [], As = asinBy.get(sku) || [];
    const {amz, amzSrc, y4a, tot} = INV.stock(s, As);
    // Amazon sellable IN-TRANSIT (col M of "AMZ sellable inv details"), shown apart from on-hand; the part the incoming
    // tracker does not list as shipped is already an incoming line "AMZ in-transit (VC)" (arrives this week)
    const amzIt = Math.max(0, As.some(a => a.sellable_in_transit_units != null) ? As.reduce((t, a) => t + (+a.sellable_in_transit_units || 0), 0) : +s.amz_in_transit || 0);
    const amzItNew = Math.max(0, +s.amz_in_transit_new || 0);
    const incA = Array(HZN).fill(0), incY = Array(HZN).fill(0);
    L.forEach(l => { const i = Math.floor(daysBetween(wk0, l.eta) / 7); if(i >= HZN) return; (l.source === 'AMZ' ? incA : incY)[Math.max(0, i)] += l.qty; });
    // demand (forecast)
    let f = null, hist = null;
    if(S && S.by.has(sku)){
      hist = S.by.get(sku); f = forecastOf(sku, hist, amz, wk0, IV.fcRun);
    }
    const fcW = f ? f.fc.slice(0, HZN) : null;
    if(fcW && S && S.maxDate >= wk0){ // part of week 0 already sold: count only the days left
      const left = Math.max(0, 7 - (daysBetween(wk0, S.maxDate) + 1)); fcW[0] = fcW[0] * left / 7;
    }
    const proj = (start, inc) => { let st = start, oosWk = null, lost = 0, nShort = 0, backWk = null; const p = [];
      for(let i = 0; i < HZN; i++){ st += inc[i]; const d = fcW ? fcW[i] : 0; const short = d > 0 && st < d;
        if(short && oosWk === null) oosWk = i; if(short) nShort++; if(!short && oosWk !== null && backWk === null && i > oosWk) backWk = i;
        lost += Math.max(0, d - st); st = Math.max(0, st - d); p.push(st); }
      return {p, oosWk, lost, nShort, backWk}; };
    const pA = proj(amz, incA), pT = proj(tot, incA.map((v, i) => v + incY[i]));
    const nextOf = src => L.filter(l => l.source === src).sort((a, b) => a.eta < b.eta ? -1 : 1)[0] || null;
    const nA = nextOf('AMZ'), nY = nextOf('Y4A');
    const dl = L.filter(l => l.on_time_status === 'delay vs expected'), od = L.filter(l => l.on_time_status === 'delay vs current');
    const sum = (a, key = 'qty') => a.reduce((t, x) => t + (+x[key] || 0), 0);
    const fc4 = fcW ? mean(f.fc.slice(0, 4)) : null, act4 = hist ? mean(hist.slice(-4)) : null;
    const woc = fc4 > 0 ? amz / fc4 : null, wocT = fc4 > 0 ? tot / fc4 : null;
    // AMS / MOC / MTD
    const ser = DD ? DD.by.get(sku) || new Map() : null;
    const a26 = per ? INV.amsIn(sku, ser, per.ytd) : null, a3 = per ? INV.amsIn(sku, ser, per.m3) : null;
    let mtd = null; if(DD){ mtd = 0; ser.forEach((v, d) => { if(d >= per.mStart && d <= DD.maxDate) mtd += v; }); }
    const moc26 = INV.moc(tot, a26), moc3 = INV.moc(tot, a3);
    // risk + suggestion (forecast based; bộ lọc Rủi ro). OOS = tồn AMZ + Y4A cộng mọi hàng về (cả 2 kho) không đủ forecast;
    // AMZ-only shortage (hàng còn ở Y4A) is a transfer action, not an OOS.
    let risk = 'OK', why = [], rank = 5;
    const oT = pT.oosWk, oA = pA.oosWk;
    if(fcW && oT !== null && oT < 8){
      rank = oT <= 2 ? 1 : 2; risk = oT <= 2 ? 'OOS ≤2 tuần' : 'OOS trong 8 tuần';
      const nX = [nA, nY].filter(Boolean).sort((a, b) => a.eta < b.eta ? -1 : 1)[0];
      why.push(`Hết hàng cả AMZ + Y4A từ tuần ${md(weeks[oT])}` + (nX ? `, lô kế tiếp ${md(nX.eta)} (${nX.source})` : ', chưa có hàng về'));
      if(oA !== null && oA < oT) why.push(`AMZ hết trước từ tuần ${md(weeks[oA])}: cần book DS từ Y4A`);
      const yEarly = L.filter(l => l.source === 'Y4A' && (!nA || l.eta < nA.eta));
      if(yEarly.length) why.push(`Y4A về ${md(yEarly[0].eta)}${yEarly[0].container_number ? ' (' + yEarly[0].container_number + ')' : ''} sớm hơn AMZ: request kéo hàng về sớm`);
      else if(nY) why.push(`Hàng Y4A ${nY.container_number ? nY.container_number + ' ' : ''}ETA ${md(nY.eta)}: hỏi kéo sớm`);
      if(rank === 1) why.push('Giảm ads / promo để giữ tồn tới khi hàng về');
    } else if(od.length){ rank = 3; risk = 'Hàng quá ETA'; why.push(`${Math.round(sum(od))} units đã quá ETA mà chưa về: follow-up Amazon / forwarder`); }
    else if(dl.length && sum(dl) > 0){ rank = 4; risk = 'ETA bị lùi'; why.push(`ETA lùi tối đa ${Math.max(...dl.map(l => l.slip || 0))} ngày trên ${Math.round(sum(dl))} units`); }
    if(fc4 > 0 && wocT > 26){ if(rank >= 4){ rank = 4; risk = 'Tồn cao'; } why.push(`Tồn + hàng về đủ ~${Math.round(wocT)} tuần: cân nhắc dời hàng về / đẩy bán`); }
    if(!fcW && tot > 0 && rank === 5){ risk = 'Chưa có forecast'; rank = 6; }
    if(!L.length && tot <= 0 && !(fc4 > 0) && !(a3 && a3.ams > 0) && !mtd) continue;   // nothing to track: no stock, no incoming, no sales
    // Flag: concrete reasons, most urgent first
    const flags = [];
    const dueL = L.filter(l => l.due), lateL = L.filter(l => !l.due && (l.slip || 0) > 0);
    if(tot <= 0) flags.push({r: 1, t: 'Hết hàng cả 2 kho', c: 'red'});
    if(tot > 0 && (risk === 'OOS ≤2 tuần' || risk === 'OOS trong 8 tuần')) flags.push({r: risk === 'OOS ≤2 tuần' ? 1 : 2, t: `Nguy cơ OOS (AMZ + Y4A) tuần ${md(weeks[oT])}`, c: risk === 'OOS ≤2 tuần' ? 'red' : 'amber'});
    if(tot > 0 && amz <= 0) flags.push({r: 2, t: `AMZ hết hàng, Y4A còn ${Math.round(y4a).toLocaleString('en-US')}: cần book DS`, c: 'amber'});
    if(dueL.length) flags.push({r: 2, t: `ETA đã đến hạn, vẫn incoming: ${Math.round(sum(dueL)).toLocaleString('en-US')} u (quá tối đa ${Math.max(...dueL.map(l => l.overdue))} ngày)`, c: 'red'});
    if(lateL.length) flags.push({r: 3, t: `ETA bị lùi tối đa ${Math.max(...lateL.map(l => l.slip))} ngày: ${Math.round(sum(lateL)).toLocaleString('en-US')} u`, c: 'amber'});
    if(tot > 0 && moc3 != null && moc3 < 1 && !flags.some(x => x.r <= 2)) flags.push({r: 2, t: `Tồn thấp: MOC 3M ${moc3.toFixed(1)} tháng`, c: 'amber'});
    if(moc3 != null && moc3 > 6) flags.push({r: 4, t: `Tồn cao: MOC 3M ${moc3.toFixed(1)} tháng`, c: 'gray'});
    flags.sort((a, b) => a.r - b.r);
    rows.push({sku, name: k.productName || s.product_name || (L[0] || {}).product_name || '', pl: k.mainPL || (L[0] || {}).product_line || '', subPl: k.subPL || '', lifecycle: k.lifecycle || '', pic: k.pic || 'Unassigned',
      dept: s.department || (L[0] || {}).department || '', amz, amzSrc, amzIt, amzItNew, y4a, tot, incA, incY,
      incAmzTot: sum(L.filter(l => l.source === 'AMZ')), incY4aTot: sum(L.filter(l => l.source === 'Y4A')),
      delayQty: sum(dl), overdueQty: sum(od), maxSlip: dl.length ? Math.max(...dl.map(l => l.slip || 0)) : 0, maxOverdue: od.length ? Math.max(...od.map(l => l.overdue)) : 0,
      nA, nY, f, hist, fcW, fc4, act4, woc, wocT, pA, pT, risk, why, riskRank: rank, lines: L, asins: As,
      oosWk: oT, lost: pT.lost, oosWkAmz: oA, lostAmz: pA.lost, model: f ? f.model : '', acc: f && f.wape != null ? Math.max(0, 1 - f.wape) : null, wape: f ? f.wape : null, mape: f ? f.mape : null, bias: f ? f.bias : null,
      a26, a3, ams26: a26 ? a26.ams : null, ams3: a3 ? a3.ams : null, moc26, moc3, mtd, flags, flagRank: flags.length ? flags[0].r * 10 + (9 - Math.min(9, flags.length)) : 99});
  }
  IV.rows = rows;
}

// ---------------------------------------------------------------- filters
const splOf = r => r.subPl || 'Unclassified';
// header quick search ("Tìm nhanh SKU / ASIN / tên sản phẩm", window.GS): same match as the other tabs, on the follow-up row
let gsMap = null, gsFor = null;
const gsOk = r => {
  const G = window.GS; if(!G || (!G.sku && !G.text && !G.pl)) return true;
  if(G.sku) return r.sku === G.sku;
  const fu = followUp(); if(gsFor !== fu){ gsFor = fu; gsMap = new Map(fu.map(x => [x.sku, x])); }
  const k = gsMap.get(r.sku) || {sku: r.sku, productName: r.name, asin: '', mainPL: r.pl, subPL: r.subPl};
  return window.V2 && V2.matchGS ? V2.matchGS(k) : true;
};
const inScope = (r, skip) => gsOk(r) && (skip === 'pic' || !IV.pic || r.pic === IV.pic) && (!IV.pl || r.pl === IV.pl) && (!IV.spl || splOf(r) === IV.spl) && (!IV.sku || r.sku === IV.sku) &&
  (!IV.risk || r.risk === IV.risk) && (!IV.q || [r.sku, r.name, r.pl, r.subPl].join(' ').toLowerCase().includes(IV.q));
const filtered = () => IV.rows.filter(r => inScope(r));
const srcOk = l => !IV.src || l.source === IV.src;
// PIC → Main PL list of that person; PIC + Main PL → Sub PL list (as on Product Performance); all three → SKU list
function fillFilters(){
  const h = H(), host = document.getElementById('view-inv'); if(!host) return;
  const opt = (list, cur, lbl) => '<option value="">All</option>' + list.map(v => `<option value="${h.esc(v)}"${v === cur ? ' selected' : ''}>${h.esc(lbl ? lbl(v) : v)}</option>`).join('');
  const pics = [...new Set(IV.rows.map(r => r.pic).filter(Boolean))].sort();
  const pls = [...new Set(IV.rows.filter(r => !IV.pic || r.pic === IV.pic).map(r => r.pl).filter(Boolean))].sort();
  const spls = [...new Set(IV.rows.filter(r => (!IV.pic || r.pic === IV.pic) && (!IV.pl || r.pl === IV.pl)).map(splOf))].sort();
  const skuRows = IV.rows.filter(r => (!IV.pic || r.pic === IV.pic) && (!IV.pl || r.pl === IV.pl) && (!IV.spl || splOf(r) === IV.spl)).sort((a, b) => a.sku.localeCompare(b.sku));
  const names = new Map(skuRows.map(r => [r.sku, r.name]));
  host.querySelector('#ivPic').innerHTML = opt(pics, IV.pic);
  host.querySelector('#ivPl').innerHTML = opt(pls, IV.pl);
  host.querySelector('#ivSpl').innerHTML = opt(spls, IV.spl);
  host.querySelector('#ivSku').innerHTML = opt(skuRows.map(r => r.sku), IV.sku, s => s + ' · ' + String(names.get(s) || '').slice(0, 34));
}
// chart mode follows the filters: Main PL selected (or a Sub PL that sits in one Main PL) → SKU,
// else (PIC, a Sub PL across several Main PL, or nothing) → Main PL. "Hàng đang ở đâu" is a deliberate view and is kept.
function autoMode(){
  if(IV.mode === 'stage') return;
  const onePl = IV.spl && new Set(IV.rows.filter(r => splOf(r) === IV.spl && (!IV.pic || r.pic === IV.pic)).map(r => r.pl)).size === 1;
  IV.mode = IV.pl || onePl ? 'sku' : 'pl';
}
// drop a Sub PL / SKU that is no longer in the narrower scope
function trimFilters(){
  const ok = r => (!IV.pic || r.pic === IV.pic) && (!IV.pl || r.pl === IV.pl);
  if(IV.spl && !IV.rows.some(r => ok(r) && splOf(r) === IV.spl)) IV.spl = '';
  if(IV.sku && !IV.rows.some(r => ok(r) && (!IV.spl || splOf(r) === IV.spl) && r.sku === IV.sku)) IV.sku = '';
}
function setSpl(v){ IV.spl = v; trimFilters(); autoMode(); fillFilters(); paint(); }
function setPic(v){
  IV.pic = v;
  if(IV.pl && !IV.rows.some(r => r.pl === IV.pl && (!v || r.pic === v))) IV.pl = '';
  trimFilters(); autoMode(); fillFilters(); paint();
}
function setPl(v){
  IV.pl = v;
  trimFilters(); autoMode(); fillFilters(); paint();
}

// ---------------------------------------------------------------- render
INV.render = async function(){
  const host = document.getElementById('view-inv'); if(!host) return;
  const h = H();
  if(!host.dataset.built){ build(host); host.dataset.built = '1'; }
  dropOlder();
  if(!IV.data || IV.loadedFor !== IV.country){
    host.querySelector('#ivBody').innerHTML = '<tr><td colspan="14" style="padding:18px;color:var(--muted)">Đang tải tồn kho, incoming và số bán…</td></tr>';
    try { await load(); }
    catch(e){ IV.data = null; host.querySelector('#ivBody').innerHTML = `<tr><td colspan="14" style="padding:18px;color:var(--muted)">${h.missingSchema(e) ? 'Chưa có bảng: chạy <b>supabase_inventory_tracking.sql</b> trong SQL Editor.' : 'Không tải được: ' + h.esc(e.message || e)}</td></tr>`; return; }
    compute();
    // a PIC opens the tab on their own products (auth.js ttMyPic), once
    if(!IV.picInit){ IV.picInit = true; const mine = window.ttMyPic ? ttMyPic() : ''; if(mine && IV.rows.some(r => r.pic === mine)) IV.pic = mine; }
    if(IV.pic && !IV.rows.some(r => r.pic === IV.pic)) IV.pic = '';
    trimFilters();
    fillFilters();
  }
  paint();
};
function build(host){
  const h = H(), yr = String(new Date().getFullYear());
  host.innerHTML = `<div class="filterbar iv-filters">
      <div class="fld"><label for="ivPic">PIC</label><select id="ivPic"><option value="">All</option></select></div>
      <div class="fld"><label for="ivPl">Main PL</label><select id="ivPl"><option value="">All</option></select></div>
      <div class="fld"><label for="ivSpl">Old Product Line</label><select id="ivSpl"><option value="">All</option></select></div>
      <div class="fld"><label for="ivSku">SKU</label><select id="ivSku"><option value="">All</option></select></div>
      <div class="fld"><label for="ivSrc2">Kho đến</label><select id="ivSrc2"><option value="">AMZ + Y4A</option><option value="AMZ">AMZ (kho Amazon)</option><option value="Y4A">Y4A (kho mình)</option></select></div>
      <div class="fld"><label for="ivRisk">Rủi ro</label><select id="ivRisk"><option value="">All</option><option>OOS ≤2 tuần</option><option>OOS trong 8 tuần</option><option>Hàng quá ETA</option><option>ETA bị lùi</option><option>Tồn cao</option><option>OK</option></select></div>
      <div class="fld"><label for="ivEta">ETA</label><select id="ivEta"><option value="file">ETA trong file</option><option value="safe">ETA thận trọng (+ độ trễ TB)</option></select></div>
      <div class="fld"><label for="ivQ">Tìm SKU / tên</label><input id="ivQ" type="search" placeholder="VD: DXD3, Kettlebell…"></div>
      <div class="fld"><label>&nbsp;</label><button class="btn small" id="ivReload" type="button" title="Tải lại từ database (kể cả số bán lưu tạm)">↻ Tải lại</button></div>
      <div class="fld"><label>&nbsp;</label><a class="btr-learn" href="handbooks.html?id=inventory&doc=eta" target="_blank" rel="noopener">&#128216; Hiểu thêm về ETA</a></div>
    </div>
    <div class="btr-src iv-asof" id="ivSrc"></div>
    <div class="card iv-hero">
      <div class="iv-head"><div class="iv-title"><h3 style="margin:0" id="ivHeroTitle">Incoming theo tuần</h3>
        <div class="iv-seg" id="ivView" role="tablist" aria-label="Kiểu xem"><button class="iv-seg-btn" data-v="chart" type="button" role="tab"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 14h12M4 12V7M8 12V3M12 12V9" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>Chart</button><button class="iv-seg-btn" data-v="table" type="button" role="tab"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M2 7h12M2 10h12M6 3v10" stroke="currentColor" stroke-width="1.4"/></svg>Bảng</button></div>
        <div class="iv-seg" id="ivGran" role="tablist" aria-label="Xem theo"><button class="iv-seg-btn" data-gr="week" type="button" role="tab">Tuần</button><button class="iv-seg-btn" data-gr="day" type="button" role="tab">Ngày</button></div>
        <span class="iv-dwin" id="ivDwin" style="display:none"><button type="button" data-s="-1" title="Lùi 1 tuần" aria-label="Lùi 1 tuần">◀</button><span id="ivDwinLbl"></span><button type="button" data-s="1" title="Tới 1 tuần" aria-label="Tới 1 tuần">▶</button></span></div>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <div class="cv-toggle" id="ivGridMode" role="group" aria-label="Nội dung bảng" style="display:none"><button class="cv-btn" data-g="inc" type="button">Hàng về</button><button class="cv-btn" data-g="proj" type="button">Tồn dự phóng (AMZ + Y4A)</button></div>
        <span id="ivChartCtl" style="display:contents"><label class="iv-ghost-tg"><input type="checkbox" id="ivGhost"> Cột ma: kế hoạch theo ETA ban đầu</label>
        <span class="iv-def" tabindex="0" role="button" aria-label="Xem định nghĩa cột ma">ⓘ Xem định nghĩa<span class="iv-def-pop" role="tooltip">
          <b>Cột ma (viền nét đứt) = kế hoạch theo ETA ban đầu</b>
          <span class="iv-def-p">Ở mỗi cột tuần: units của các lô lẽ ra về tuần đó theo <b>Original ETA</b>. Cột ma cao hơn cột màu = hàng bị lùi / kéo đi khỏi tuần đó; thấp hơn = tuần đó nhận hàng dồn tới. Rê chuột vào đỉnh cột ma để xem chi tiết; bấm để lọc danh sách lô.</span>
          <b>Cột “Đã đến hạn, vẫn incoming”</b>
          <span class="iv-def-p"><b>Cột màu:</b> các lô có <b>Current ETA đã qua</b> (trước ngày của file incoming) mà vẫn còn trong tracker, tức là đến hạn rồi nhưng chưa thành hàng sellable. Đây là những lô cần follow ngay.</span>
          <span class="iv-def-p"><b>Cột ma:</b> các lô có <b>Original ETA đã qua</b>, tức là theo kế hoạch ban đầu lẽ ra đã về rồi. Cột này không phải một tuần cụ thể mà cộng dồn mọi lô trễ so với kế hoạch tính tới hôm nay, nên thường cao hơn nhiều so với các cột tuần.</span>
          <b>Cách đọc chênh lệch</b>
          <span class="iv-def-p">• <b>Vẫn quá hạn, chưa về:</b> Original ETA và Current ETA đều đã qua.<br>• <b>Đã dời ETA ra sau (trễ):</b> Original ETA đã qua, nhưng Current ETA được dời sang tuần sau, nên lô nằm ở cột tuần mới, không còn ở cột này.<br>• <b>Lô kéo sớm tới:</b> Original ETA ở tuần sau, nhưng Current ETA bị dời sớm hơn rồi đã qua mà hàng chưa về, nên lô rơi vào cột này.<br>• <b>Cột ma cao hơn cột màu</b> nghĩa là phần lớn hàng trễ đã được hẹn lại ngày mới; phần đó xem ở các cột tuần phía sau.</span>
          <b>Ghi chú</b>
          <span class="iv-def-p">Chỉ tính các lô còn trong tracker (lô đã về thì không còn). Lô thiếu Original ETA được coi là đúng hạn (Original = Current).</span>
        </span></span>
        <div class="cv-toggle" id="ivMode" role="group" aria-label="Chia màu theo"><button class="cv-btn" data-m="pl" type="button">Main PL</button><button class="cv-btn" data-m="sku" type="button">SKU</button><button class="cv-btn" data-m="stage" type="button">Hàng đang ở đâu</button></div>${tipI("Khi đã lọc 1 Main PL (hoặc 1 Old Product Line thuộc 1 Main PL), biểu đồ tự chia màu theo SKU. Khi lọc PIC thì chia theo Main PL.")}</span></div></div>
      <div class="hint" id="ivWeeklyHint" style="margin:6px 0 0"></div>
      <div class="iv-special" id="ivSpecial"></div>
      <div id="ivWeekly" class="plot" style="height:420px"></div>
      <div id="ivGridWrap" hidden><div class="tablewrap iv-grid" style="height:420px;max-height:420px"><table id="ivGrid"><thead id="ivGridHead"></thead><tbody id="ivGridBody"></tbody></table></div></div>
    </div>
    <div class="kpis iv-kpis" id="ivKpis"></div>
    <div class="card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap"><h3 style="margin:0">Theo dõi theo SKU</h3>
        <div style="display:flex;gap:8px"><button class="btn small" id="ivAi" type="button">🤖 AI phân tích &amp; đề xuất</button><button class="btn small" id="ivExport" type="button">&#128190; Export Excel</button></div></div>
      <div id="ivAiOut" class="ai-out" hidden style="white-space:pre-wrap;font-size:12.5px;background:#F7F9FC;border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:10px 0"></div>
      <div class="hint" id="ivTableHint"></div>
      <div class="tablewrap" style="max-height:330px"><table id="ivTable"><thead><tr>
        <th data-k="pic">PIC</th><th data-k="pl">Main PL</th><th data-k="sku">SKU</th>
        <th data-k="tot" class="num">SALABLE AMZ+Y4A</th>
        <th data-k="y4a" class="num">SALABLE Y4A</th>
        <th data-k="amz" class="num">SALABLE AMZ</th>
        <th data-k="amzIt" class="num" title="Hàng đã xuất tới kho Amazon, chưa nhận. Số nhỏ = phần chưa có trong incoming tracker (tính như hàng về tuần này); phần còn lại đã nằm trong incoming theo ETA của lô">AMZ IN-TRANSIT</th>
        <th data-k="inc4" class="num" title="Lô chưa đến hạn có ETA trong tuần này + 3 tuần tới (tuần bắt đầu CN), theo ETA và kho đến đang chọn">Incoming 4W</th>
        <th data-k="moc26" class="num" data-rule="1">MOC <span class="iv-yr">${yr}</span></th><th data-k="moc3" class="num" data-rule="1">MOC 3M</th>
        <th data-k="ams26" class="num" data-rule="1">AMS <span class="iv-yr">${yr}</span></th><th data-k="ams3" class="num" data-rule="1">AMS 3M</th>
        <th data-k="mtd" class="num">MTD Sale</th>
        <th data-k="oosSort" class="num" title="Tồn AMZ + Y4A + hàng về (theo ETA đang chọn) − forecast mỗi tuần.&#10;Từ = tuần đầu thiếu hàng · số tuần thiếu trong 16 tuần tới · tuần có hàng lại.&#10;Mất = units forecast không đáp ứng được trong 16 tuần.&#10;Kho Amazon hết trước (Y4A còn) → “AMZ cần book DS”.">OOS (AMZ + Y4A)</th>
      </tr></thead><tbody id="ivBody"></tbody></table></div>
    </div>
    <div class="iv-sec"><div class="iv-sec-t">Lịch sử tồn kho</div><div class="iv-sec-d">Số tồn trong file nguồn mỗi ngày, để thấy ngày nào số bị nhảy hoặc file không cập nhật · chuyển sang Bảng để xem số từng ngày</div></div>
    <div class="card ivs" id="ivSnap">
      <div class="ivs-head"><div class="iv-title"><h3 style="margin:0">Snapshot tồn kho mỗi ngày${tipI("Mỗi lần tải file tracker (~5 lần/ngày) ghi lại tồn AMZ, tồn Y4A, AMZ in-transit và incoming đang mở của từng SKU; mỗi ngày (giờ VN) giữ số của lần tải cuối; chỉ lưu 90 ngày gần nhất. Chart / Bảng cộng các SKU theo bộ lọc ở trên.<br><b>Số nhảy mạnh</b> (◆ đỏ): tồn AMZ hoặc Y4A của cả nhóm đổi ≥ 40% so với ngày trước mà không phải hàng về (incoming / in-transit giảm tương ứng) hay Y4A chuyển sang AMZ.<br><b>File chưa cập nhật</b> (○ xám): ngày as-of của sheet tồn cũ từ 2 ngày trở lên, hoặc (với số dựng lại) tồn AMZ giữ nguyên y hệt ngày trước.<br><b>Bảng</b>: mỗi cột một ngày (mới nhất bên phải); ô đổi ≥ 20 u và ≥ 40% so với ngày có số trước đó tô đỏ ▼ (giảm) / xanh ▲ (tăng); · là ngày không có snapshot. Rê chuột lên ô để xem số trước → sau.")}</h3>
        <div class="iv-seg" id="ivsView" role="tablist" aria-label="Kiểu xem lịch sử tồn kho"><button class="iv-seg-btn" data-v="chart" type="button" role="tab"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 14h12M4 12V7M8 12V3M12 12V9" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>Chart</button><button class="iv-seg-btn" data-v="table" type="button" role="tab"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M2 7h12M2 10h12M6 3v10" stroke="currentColor" stroke-width="1.4"/></svg>Bảng</button></div></div>
        <div class="ivs-ctl"><span class="ivs-badges" id="ivsSum"></span>
          <div class="cv-toggle" id="ivsRange" role="group" aria-label="Khoảng thời gian"><button class="cv-btn" data-r="30" type="button">30 ngày</button><button class="cv-btn" data-r="60" type="button">60 ngày</button><button class="cv-btn" data-r="90" type="button">90 ngày</button></div>
          <button class="btn small" id="ivsExport" type="button" title="Tải Excel: tổng theo ngày + từng SKU từng ngày (theo bộ lọc và khoảng đang chọn)">&#128190; Export</button></div></div>
      <div class="ivs-src" id="ivsSrc"></div>
      <div class="ivs-bar"><span class="ivs-lbl">Chia màu theo</span><div class="cv-toggle" id="ivsSplit" role="group" aria-label="Chia màu theo"><button class="cv-btn" data-v="total" type="button">Tổng AMZ / Y4A</button><button class="cv-btn" data-v="pl" type="button">Main PL</button><button class="cv-btn" data-v="sku" type="button">SKU</button></div>
        <span class="ivs-lbl" id="ivsMetricLbl">Số tồn</span><div class="cv-toggle" id="ivsMetric" role="group" aria-label="Số tồn"><button class="cv-btn" data-m="tot" type="button">AMZ + Y4A</button><button class="cv-btn" data-m="amz" type="button">AMZ</button><button class="cv-btn" data-m="y4a" type="button">Y4A</button></div>${tipI("Main PL / SKU: chart chồng mỗi ngày theo nhóm (7 nhóm lớn nhất + Khác), cùng màu với chart Incoming theo tuần; bảng có mỗi nhóm một dòng, dòng Tổng ở trên. Mặc định giống chart đó: chia theo Main PL, hoặc theo SKU khi đã lọc 1 Main PL.<br>Tổng AMZ / Y4A: chart là các đường tồn AMZ, Y4A, AMZ in-transit, incoming; bảng có mỗi số một dòng.")}</div>
      <div id="ivsChart" class="plot" role="img" style="height:320px"></div>
      <div id="ivsGridWrap" hidden><div class="tablewrap iv-grid" style="max-height:380px"><table id="ivsGrid"></table></div></div>
    </div>
    <div class="iv-sec"><div class="iv-sec-t">Dự phóng tồn kho</div><div class="iv-sec-d">Theo Main PL, bấm để xem từng SKU · bấm một dòng ở bảng SKU hoặc danh sách lô để mở SKU đó</div></div>
    <div class="card ivb" id="ivBlock">
      <div class="ivb-head"><h3 style="margin:0">Tồn kho vs nhu cầu${tipI('Cùng khối với Product Performance, cùng cách tính bên đó. Tồn Y4A + AMZ (USA Inventory) + incoming theo tuần về, trừ nhu cầu dự báo (6-month demand trong file target; SKU không có thì dùng tốc độ bán 5 tuần gần nhất). Thiếu hàng = tồn chạm 0 trong horizon; khỏe = 4–16 tuần cover cuối kỳ; dư = trên 16 tuần. Thanh cover cắt ở 40 tuần, hai vạch là 4 và 16 tuần. Biểu đồ: 16 tuần đã bán (vùng xám) rồi dự phóng; cột = hàng về kho Amazon / Y4A; hai đường tồn = AMZ + Y4A và riêng kho Amazon (cùng nhu cầu, chỉ tính hàng về Amazon). Bấm một Main PL để xem dự phóng và từng SKU bên trong; bấm một SKU (hoặc chọn ở ô Chọn SKU) để xem dự phóng, forecast và số Vendor Central của nó.<br>Bảng Theo dõi theo SKU bên trên giữ cách tính riêng của tab này (forecast theo tuần, AMS / MOC).')}</h3>
        <div class="ivb-ctl"><span class="pp-badges" id="ivbSum"></span><div class="cv-toggle" id="ivbH"><button class="cv-btn" data-h="8" type="button">8 tuần</button><button class="cv-btn" data-h="12" type="button">12 tuần</button><button class="cv-btn" data-h="26" type="button">26 tuần</button></div></div></div>
      <div class="pp-sum" id="ivbHint"></div>
      <div id="ivbTitle" class="pp-proj-t"></div><div id="ivbInfo" class="ivb-info"></div><div id="ivbProj" class="plot pp-proj"></div>
      <div class="tablewrap" style="max-height:330px"><table id="ivbTable" class="pp-inv pp-tbl"></table></div>
    </div>
    <div class="iv-sec"><div class="iv-sec-t">Follow-up PO</div></div>
    <div class="card" id="ivPoCard">
      <h3 style="margin:0">Incoming PO theo trạng thái</h3>
      <div class="hint" style="margin-top:3px">Bấm một thanh để lọc danh sách lô bên dưới</div>
      <div id="ivPoStatus" class="plot" style="height:230px;min-height:230px"></div>
      <div id="ivLots">
        <div class="iv-lots-head"><h3 style="margin:0;font-size:13.5px">Danh sách lô</h3><div id="ivLsum" style="font-size:12.5px"></div></div>
        <div class="iv-lotbar">
          <input id="ivLq" type="search" placeholder="Tìm PO / SKU / container…" aria-label="Tìm PO, SKU, container">
          <label>ETA / tuần<select id="ivLwk"></select></label>
          <label>Delay Status<select id="ivLst"><option value="">Tất cả</option>${PO_ST.map(s => `<option>${s}</option>`).join('')}</select></label>
          <label>Stage<select id="ivLstage"><option value="">Tất cả</option>${[...STAGES, OTHER].map(s => `<option>${s}</option>`).join('')}</select></label>
          <label>Kho đến<select id="ivLsrc"><option value="">AMZ + Y4A</option><option value="AMZ">AMZ</option><option value="Y4A">Y4A</option></select></label>
          <label class="iv-ghost-tg" style="flex-direction:row;text-transform:none;letter-spacing:0;font-size:11.5px" title="Ngày đặt, ship, cảng và lịch sử ETA của từng lô"><input type="checkbox" id="ivLwide"> Hiện cột hành trình</label>
          <span id="ivLgrp"></span>
          <button type="button" class="btn small" id="ivLreset">✕ Bỏ lọc lô</button>
        </div>
        <div id="ivLtable"></div>
      </div>
    </div>
    <div class="iv-sec"><div class="iv-sec-t">Phân tích</div></div>
    <div class="card iv-pics-card"><div class="iv-pics-head"><h3 style="margin:0">Tổng hợp theo PIC</h3><span class="hint" style="margin:0">Bấm một dòng để lọc cả trang, bấm lại để bỏ lọc</span></div>
      <div class="tablewrap" style="max-height:none"><table id="ivPicTable"><thead><tr>
        <th>PIC</th><th class="num">SKU</th><th class="num">Tồn AMZ+Y4A</th>
        <th class="num">Về 4 tuần</th>
        <th class="num">OOS ≤2 tuần</th><th class="num" title="Hết hàng trong 3–8 tuần tới">OOS 8 tuần</th><th class="num">Quá ETA (u)</th>
        <th class="num" title="MOC 3M = SALABLE AMZ+Y4A ÷ AMS 3M (số tháng tồn)">Tồn cao (MOC 3M &gt; 6)</th><th class="num" title="Forecast không đáp ứng được trong 16 tuần, của SKU OOS trong 8 tuần">Units có thể mất</th>
      </tr></thead><tbody id="ivPicBody"></tbody></table></div></div>
    <div class="card iv-late" id="ivLate"><h3 style="margin:0">Phân tích hàng trễ</h3>
      <div class="iv-late-grid">
        <div><div class="hint" style="margin:8px 0 4px"><b>Hàng trễ theo Main PL</b>${tipI("Units có ETA lùi so với ban đầu và đã quá ETA. Rê chuột để xem số SKU và số ngày trễ.")}</div><div id="ivPlDelay" class="plot" style="height:360px;min-height:360px"></div></div>
        <div><div class="hint" style="margin:8px 0 4px"><b>ETA bị lùi bao nhiêu ngày</b>${tipI("Phân bố ETA hiện tại − ETA ban đầu (theo units). Đây là độ trễ TB cộng thêm khi chọn ETA thận trọng.")}</div><div id="ivSlip" class="plot" style="height:360px;min-height:360px"></div></div>
      </div>
    </div>`;
  const $ = s => host.querySelector(s), re = () => paint();
  $('#ivPic').onchange = e => setPic(e.target.value);
  $('#ivPl').onchange = e => setPl(e.target.value);
  $('#ivSpl').onchange = e => setSpl(e.target.value);
  $('#ivSku').onchange = e => { IV.sku = e.target.value; re(); };
  $('#ivSrc2').onchange = e => { IV.src = e.target.value; re(); };
  $('#ivRisk').onchange = e => { IV.risk = e.target.value; re(); };
  $('#ivEta').onchange = e => { IV.etaMode = e.target.value; compute(); re(); };
  $('#ivQ').oninput = e => { IV.q = e.target.value.trim().toLowerCase(); re(); };
  $('#ivReload').onclick = () => { if(window.V2 && V2.clearMemo) V2.clearMemo(); IV.data = null; IV.sales = null; IV.daily = null; IV.noCache = true; IV.hist = new Map(); INV.render(); };
  $('#ivExport').onclick = exportXlsx;
  $('#ivAi').onclick = () => askAi(false);
  host.querySelectorAll('#ivMode .cv-btn').forEach(b => b.onclick = () => { IV.mode = b.dataset.m; paintWeekly(); });
  $('#ivGhost').onchange = e => { IV.ghost = e.target.checked; paintWeekly(); };
  host.querySelectorAll('#ivView .iv-seg-btn').forEach(b => b.onclick = () => { IV.view = b.dataset.v; paintWeekly(); });
  host.querySelectorAll('#ivGran .iv-seg-btn').forEach(b => b.onclick = () => { if(IV.gran === b.dataset.gr) return; IV.gran = b.dataset.gr; applyGran();
    if(IV.lf){ IV.lf.wk = ''; IV.lf.owk = ''; } paintWeekly(); syncLotBar(); renderLots(); });
  host.querySelectorAll('#ivDwin button').forEach(b => b.onclick = () => shiftDay(+b.dataset.s));
  host.querySelectorAll('#ivGridMode .cv-btn').forEach(b => b.onclick = () => { IV.grid = b.dataset.g; paintWeekly(); });
  host.querySelector('#ivbH').onclick = e => { const b = e.target.closest('[data-h]'); if(!b) return; IVB.st.h = +b.dataset.h; paintInvBlock(); };
  host.querySelectorAll('#ivTable thead th[data-k]').forEach(th => th.onclick = () => { const k = th.dataset.k; if(IV.sort === k) IV.dir *= -1; else { IV.sort = k; IV.dir = ['pic','sku','pl','flagRank','oosSort'].includes(k) ? 1 : -1; } re(); });
  host.querySelectorAll('#ivTable thead th[data-rule]').forEach(th => th.title = INV.AMS_RULE);
  bindLotBar(host);
  snapBind(host);
}

const fi = v => v == null || isNaN(v) ? '—' : Math.round(v).toLocaleString('en-US');
const f1 = v => v == null || !isFinite(v) ? '—' : v > 99 ? '>99' : v.toFixed(1);
const sumQ = a => a.reduce((t, l) => t + (l.qty || 0), 0);
// lines in scope: SKUs that pass the filters, and the selected destination warehouse
function scopeLines(rows){ const keep = new Set((rows || filtered()).map(r => r.sku)); return IV.lines.filter(l => keep.has(l.sku) && srcOk(l)); }

function paint(){
  const h = H(), D = IV.data; if(!D) return;
  const rows = filtered(), lines = scopeLines(rows);
  // data dates of every source
  const up = D.up, logA = maxOf(D.inc.filter(l => l.source === 'AMZ').map(l => l.log_date)), logY = maxOf(D.inc.filter(l => l.source === 'Y4A').map(l => l.log_date));
  const y4aAt = maxOf(D.sell.map(r => r.y4a_as_of)), amzAt = maxOf(D.asin.map(r => r.log_date)) || maxOf(D.sell.map(r => r.amz_as_of));
  const st = (k, v, t, tip) => `<span${t ? ` title="${h.esc(t)}"` : ''}>${k}: <b>${v}</b>${tip ? tipI(tip) : ''}</span>`;
  document.getElementById('ivSrc').innerHTML =
    st('Inventory as of', `Y4A ${mdy(y4aAt)} · AMZ ${mdy(amzAt)}`, '') +
    st('Incoming as of', `AMZ ${mdy(logA)} · Y4A ${mdy(logY)}`, '') +
    st('Sales through', (IV.daily ? mdy(IV.daily.maxDate) : IV.sales ? mdy(IV.sales.maxDate) : '—') + (IV.salesCachedAt ? ' <span class="iv-cache">· lưu tạm lúc ' + new Date(IV.salesCachedAt).toTimeString().slice(0, 5) + '</span>' : ''),
      IV.salesCachedAt ? 'Số bán đang dùng bản lưu tạm trên máy (tự làm mới khi có ngày mới hoặc sau ' + CACHE_H + ' giờ); bấm ↻ Tải lại để lấy ngay' : '') +
    st('Forecast', IV.fcRun && IV.fcRun.week ? 'bản tuần ' + mdy(IV.fcRun.week) + (rows.some(r => r.f && r.f.temp) ? ` · ${rows.filter(r => r.f && r.f.temp).length} SKU tạm` : '') : 'tạm (chưa có bản tuần)',
      '', 'Forecast chạy mỗi tuần (CN 14:23 giờ Pacific = sáng T2 VN), số giữ nguyên cả tuần.' + (IV.fcRun && IV.fcRun.at ? ' Lần chạy: ' + new Date(IV.fcRun.at).toLocaleString('vi-VN') + '.' : '') +
      ' SKU mới chưa có trong bản tuần được tính tạm trên trình duyệt bằng cùng mô hình.') +
    (up ? `<span>Cập nhật: <b>${(d => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)(new Date(up.uploaded_at))}</b> (mỗi giờ)</span>` : '<span>Chưa có lần cập nhật nào (chờ flow tự động)</span>') +
    `<span>USA · <b>${rows.length}</b>/${IV.rows.length} SKU của follow-up</span>`;
  paintWeekly(rows, lines);
  // KPIs
  const sum = (a, f) => a.reduce((t, x) => t + (f(x) || 0), 0);
  const dl = lines.filter(l => l.on_time_status === 'delay vs expected'), od = lines.filter(l => l.on_time_status === 'delay vs current');
  const tot = sumQ(lines), slipAvg = sum(dl, l => (l.slip || 0) * l.qty) / (sumQ(dl) || 1), odAvg = sum(od, l => l.overdue * l.qty) / (sumQ(od) || 1);
  const oos2 = rows.filter(r => r.risk === 'OOS ≤2 tuần').length, oos8 = rows.filter(r => r.risk === 'OOS trong 8 tuần').length;
  const accRows = rows.filter(r => r.acc != null && r.fc4 > 0), acc = sum(accRows, r => r.acc * r.fc4) / (sum(accRows, r => r.fc4) || 1);
  const mix = {}; accRows.forEach(r => mix[r.model] = (mix[r.model] || 0) + 1);
  const biasW = sum(accRows, r => (r.bias || 0) * r.fc4) / (sum(accRows, r => r.fc4) || 1);
  document.getElementById('ivKpis').innerHTML = [
    ['Incoming', fi(tot) + ' u', `${new Set(lines.map(l => l.sku)).size} SKU · AMZ ${fi(sumQ(lines.filter(l => l.source === 'AMZ')))} / Y4A ${fi(sumQ(lines.filter(l => l.source === 'Y4A')))}`],
    ['ETA lùi so với ban đầu', fi(sumQ(dl)) + ' u', `${tot ? (sumQ(dl) / tot * 100).toFixed(0) : 0}% units · ${new Set(dl.map(l => l.sku)).size} SKU · lùi TB ${slipAvg.toFixed(0)} ngày`],
    ['Quá ETA, chưa về', fi(sumQ(od)) + ' u', `${new Set(od.map(l => l.sku)).size} SKU · quá TB ${odAvg.toFixed(0)} ngày`],
    ['Tồn sellable', fi(sum(rows, r => r.tot)) + ' u', `AMZ ${fi(sum(rows, r => r.amz))} · Y4A ${fi(sum(rows, r => r.y4a))} · AMZ in-transit ${fi(sum(rows, r => r.amzIt))} (${fi(sum(rows, r => r.amzItNew))} chưa có trong incoming)`],
    ['Nguy cơ OOS (AMZ + Y4A)', `${oos2 + oos8} SKU`, `${oos2} SKU ≤ 2 tuần · ${oos8} SKU trong 8 tuần · mất ~${fi(sum(rows.filter(r => r.oosWk !== null && r.oosWk < 8), r => r.lost))} u / ${HZN} tuần`],
    ['Forecast' + tipI('Số % = độ chính xác khi chạy thử lại trên dữ liệu quá khứ (100% trừ sai số WAPE).<br>bias = dự báo thường lệch bao nhiêu so với thực tế (tính trên dự báo 4 tuần).<br>Phần sau: số SKU theo từng mô hình.'), accRows.length ? (acc * 100).toFixed(0) + '%' : '—', accRows.length ? `bias ${biasW > 0 ? '+' : ''}${(biasW * 100).toFixed(0)}% · ` + Object.entries(mix).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m} ${n}`).join(', ') : 'chưa có số bán'],
  ].map(([k, v, s]) => `<div class="kpi"><div class="lbl">${k}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');
  paintInvBlock();
  paintTable(rows);
  paintPo(lines);
  paintPic();
  paintLate(lines);
  snapPaint();
}

// ---------------------------------------------------------------- 1) Incoming theo tuần
// move the 4-week day window; a day filter on the lot list that leaves the window is dropped
function shiftDay(n){
  IV.dwk = Math.max(0, Math.min(HZN - DWIN, (IV.dwk || 0) + n));
  if(IV.lf && /^\d+$/.test(IV.lf.wk || '')){ const {s, e} = dayWin(); if(+IV.lf.wk < s || +IV.lf.wk > e) IV.lf.wk = ''; }
  if(IV.lf && /^\d+$/.test(IV.lf.owk || '')){ const {s, e} = dayWin(); if(+IV.lf.owk < s || +IV.lf.owk > e) IV.lf.owk = ''; }
  paintWeekly(); syncLotBar(); renderLots();
}
// chart buckets follow the Tuần / Ngày toggle; l.bucket stays weekly (Incoming 4W, OOS, export)
function applyGran(){ const d = IV.gran === 'day'; (IV.lines || []).forEach(l => { l.cb = d ? l.db : l.bucket; l.cob = d ? l.dob : l.obucket; }); }
const DOW_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const dayAt = c => addD(IV.d0, +c), dowVi = s => DOW_VI[dow(s)];
const unitVi = () => IV.gran === 'day' ? 'ngày' : 'tuần';
// day view window: 4 weeks at a time (week k → k+3 of the 16), first window starts at the file date
const DWIN = 4;
function dayWin(){
  const k = Math.max(0, Math.min(HZN - DWIN, IV.dwk || 0)), w0 = IV.weeks[0];
  const s = k === 0 ? 0 : Math.max(0, daysBetween(IV.d0, addD(w0, 7 * k))), e = Math.min(IV.nd - 1, daysBetween(IV.d0, addD(w0, 7 * (k + DWIN))) - 1);
  return {k, s, e};
}
function weekCats(){
  if(IV.gran === 'day'){
    const {s, e} = dayWin(), cats = ['due', ...Array.from({length: e - s + 1}, (_, i) => s + i), 'after'], end = addD(IV.d0, IV.nd);
    const lbl = c => c === 'due' ? 'Đã đến hạn,<br>vẫn incoming' : c === 'after' ? 'Từ<br>' + md(end) : dowVi(dayAt(c)) + '<br>' + md(dayAt(c));
    const plain = c => c === 'due' ? 'ETA đã đến hạn, vẫn incoming' : c === 'after' ? 'Sau ' + HZN + ' tuần (từ ' + md(end) + ')' : 'Ngày ' + dowVi(dayAt(c)) + ' ' + md(dayAt(c));
    return {cats, lbl, plain};
  }
  const W = IV.weeks;
  const cats = ['due', ...W.map((_, i) => i), 'after'];
  const lbl = c => c === 'due' ? 'Đã đến hạn,<br>vẫn incoming' : c === 'after' ? 'Từ ' + md(addD(W[0], HZN * 7)) : (c === 0 ? 'Tuần này<br>' : '') + md(W[c]);
  const plain = c => c === 'due' ? 'ETA đã đến hạn, vẫn incoming' : c === 'after' ? 'Từ ' + md(addD(W[0], HZN * 7)) + ' trở đi' : 'Tuần ' + md(W[c]) + ' → ' + md(addD(W[c], 6));
  return {cats, lbl, plain};
}
// one click handler per chart (Plotly.purge drops listeners, so re-bind after every draw)
function onClick(g, fn){
  if(!g || !g.on) return;
  if(g.removeAllListeners) g.removeAllListeners('plotly_click');
  g.on('plotly_click', ev => { const p = ev && ev.points && ev.points[0]; if(p && p.customdata) fn(p); });
}
const groupOf = (l, mode) => mode === 'sku' ? l.sku : mode === 'stage' ? l.stage : l.pl;
// colours follow the entity: a PL / SKU keeps its slot while it stays on the chart
function colorsFor(keys, memo){
  const out = new Map(), used = new Set();
  keys.forEach(k => { const c = memo.get(k); if(c && !used.has(c)){ out.set(k, c); used.add(c); } });
  keys.forEach(k => { if(out.has(k)) return; const c = CAT.find(x => !used.has(x)); out.set(k, c); used.add(c); memo.set(k, c); });
  return out;
}
function seriesOf(lines, mode){
  if(mode === 'stage') return {keys: [...STAGES, OTHER].filter(s => lines.some(l => l.stage === s)), top: null, color: k => STAGE_C[k]};
  const tot = new Map(); lines.forEach(l => { const g = groupOf(l, mode); tot.set(g, (tot.get(g) || 0) + l.qty); });
  const ranked = [...tot.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  const top = ranked.length > CAT.length ? ranked.slice(0, CAT.length - 1) : ranked;
  const cmap = colorsFor(top, IV.memo[mode]);
  return {keys: ranked.length > top.length ? [...top, OTHER] : top, top: new Set(top), color: k => k === OTHER ? C.other : cmap.get(k)};
}
// short labels of a week bucket, for the "bị đẩy" tooltips
const bucketShort = c => { const W = IV.weeks; if(c === 'due') return 'đã qua';
  if(IV.gran === 'day') return c === 'after' ? 'sau ' + md(addD(IV.d0, IV.nd - 1)) : 'ngày ' + md(dayAt(c)); if(c === 'after') return 'sau ' + md(addD(W[0], HZN * 7 - 1)); return 'tuần ' + md(W[+c]); };
// time order of week buckets: ETA đã qua < tuần 0..15 < sau 16 tuần — tells a delay (later) from a pull-in (earlier)
const bOrd = c => c === 'due' ? -1 : c === 'after' ? 1e6 : +c;
const ghostFrom = (o, c) => (bOrd(o) < bOrd(c) ? 'lùi từ ' : 'kéo sớm từ ') + (o === 'due' ? 'ETA ban đầu đã qua' : bucketShort(o));
const ghostTo = k => k === 'due' ? 'quá hạn, chưa về' : bucketShort(k);
function paintWeekly(rows, lines){
  const h = H(); if(!IV.data) return;
  rows = rows || filtered(); lines = lines || scopeLines(rows);
  document.querySelectorAll('#ivMode .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.m === IV.mode));
  const table = IV.view === 'table';
  document.querySelectorAll('#ivView .iv-seg-btn').forEach(b => { b.classList.toggle('active', b.dataset.v === IV.view); b.setAttribute('aria-selected', b.dataset.v === IV.view); });
  document.querySelectorAll('#ivGran .iv-seg-btn').forEach(b => { b.classList.toggle('active', b.dataset.gr === IV.gran); b.setAttribute('aria-selected', b.dataset.gr === IV.gran); });
  document.getElementById('ivGran').style.display = table && IV.grid === 'proj' ? 'none' : '';
  { const dw = IV.gran === 'day' && !(table && IV.grid === 'proj'), el = document.getElementById('ivDwin'); el.style.display = dw ? '' : 'none';
    if(dw){ const {k, s: ds, e: de} = dayWin(); document.getElementById('ivDwinLbl').textContent = `Tuần ${k + 1}–${k + DWIN} · ${md(dayAt(ds))} → ${md(dayAt(de))}`;
      el.querySelector('[data-s="-1"]').disabled = k <= 0; el.querySelector('[data-s="1"]').disabled = k >= HZN - DWIN; } }
  document.getElementById('ivHeroTitle').textContent = IV.gran === 'day' && !(table && IV.grid === 'proj') ? 'Incoming theo ngày' : 'Incoming theo tuần';
  document.querySelectorAll('#ivGridMode .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.g === IV.grid));
  document.getElementById('ivGridMode').style.display = table ? '' : 'none'; document.getElementById('ivChartCtl').style.display = table ? 'none' : 'contents';
  document.getElementById('ivWeekly').style.display = table ? 'none' : ''; document.getElementById('ivGridWrap').hidden = !table;
  // day view: the 'sau 4 tuần' column would dwarf the daily bars, so it becomes a chip instead
  const wc = weekCats(), {lbl, plain} = wc, cats = IV.gran === 'day' ? wc.cats.filter(c => c !== 'after') : wc.cats, mode = IV.mode, S = seriesOf(lines, mode);
  const keyOf = l => mode !== 'stage' && S.top && !S.top.has(groupOf(l, mode)) ? OTHER : groupOf(l, mode);
  const x = cats.map(lbl), ci = new Map(cats.map((c, i) => [c, i]));
  const cell = new Map(), det = new Map();
  lines.forEach(l => { const k = keyOf(l) + '|' + ci.get(l.cb); cell.set(k, (cell.get(k) || 0) + l.qty);
    const d = det.get(k) || {st: {}, src: {AMZ: 0, Y4A: 0}, sku: new Map(), lots: 0, from: new Map()}; d.st[l.stage] = (d.st[l.stage] || 0) + l.qty; d.src[l.source] = (d.src[l.source] || 0) + l.qty;
    const o = l.cob == null ? 'none' : l.cob === l.cb ? 'same' : String(l.cob); d.from.set(o, (d.from.get(o) || 0) + l.qty);
    d.sku.set(l.sku, (d.sku.get(l.sku) || 0) + l.qty); d.lots++; det.set(k, d); });
  // hover detail of one segment: where the goods are (% per stage), destination warehouse, and for "Khác" / Main PL the SKUs inside
  const pct = (v, t) => t ? Math.round(v / t * 100) + '%' : '—';
  const hov = (k, i) => { const d = det.get(k + '|' + i); if(!d) return ''; const t = cell.get(k + '|' + i) || 0, out = [];
    if(mode !== 'stage') out.push('<b>Hàng đang ở đâu</b>', ...[...STAGES, OTHER].filter(st => d.st[st]).map(st => `${st}: ${pct(d.st[st], t)} · ${fi(d.st[st])} u`));
    out.push(`<b>Kho đến</b>: AMZ ${pct(d.src.AMZ, t)} · Y4A ${pct(d.src.Y4A, t)}`);
    if(mode !== 'sku' || k === OTHER){ const top = [...d.sku.entries()].sort((a, b) => b[1] - a[1]); out.push(`<b>${top.length} SKU</b>${top.length > 1 ? ', nhiều nhất' : ''}: ` + top.slice(0, 3).map(([s, q]) => `${s} ${fi(q)} u`).join(' · ') + (top.length > 3 ? ' · …' : '')); }
    if(d.from.size > 1 || !d.from.has('same')){
      const moved = [...d.from.entries()].filter(([o]) => o !== 'same' && o !== 'none').sort((a, b) => b[1] - a[1]);
      out.push('<b>Theo ETA ban đầu</b>: ' + [d.from.get('same') ? `đúng ${unitVi()} này ${fi(d.from.get('same'))} u` : '', ...moved.slice(0, 3).map(([o, q]) => `${ghostFrom(o, cats[i])} ${fi(q)} u`), moved.length > 3 ? '…' : '', d.from.get('none') ? `không có ETA ban đầu ${fi(d.from.get('none'))} u` : ''].filter(Boolean).join(' · '));
    }
    out.push(`${d.lots} lô`);
    return out.join('<br>'); };
  const special = cats.map(c => c === 'due');
  const nameOf = k => mode === 'sku' && k !== OTHER ? k + ' · ' + String(((IV.rows.find(r => r.sku === k) || {}).name) || '').slice(0, 22) : k;
  const traces = S.keys.map(k => ({type: 'bar', name: nameOf(k), x, y: cats.map((_, i) => cell.get(k + '|' + i) || 0), texttemplate: '',
    marker: {color: S.color(k), line: {color: '#fff', width: 1}, pattern: {shape: special.map(s => s ? '/' : ''), fillmode: 'overlay', fgcolor: 'rgba(255,255,255,.6)', size: 7, solidity: .3}},
    customdata: cats.map((c, i) => [String(c), plain(c), k, hov(k, i)]), hovertemplate: '<b>%{fullData.name}</b><br>%{customdata[1]}: <b>%{y:,.0f} u</b><br>%{customdata[3]}<extra>bấm để xem lô</extra>'}));
  // legend swatches without the stripe pattern of the first two columns (one legend entry per series, toggles its bars)
  traces.forEach(t => { t.legendgroup = t.name; t.showlegend = false; });
  S.keys.forEach(k => traces.push({type: 'bar', name: nameOf(k), legendgroup: nameOf(k), x: [x[2]], y: [null], marker: {color: S.color(k)}, hoverinfo: 'skip', texttemplate: ''}));
  const totals = cats.map((_, i) => S.keys.reduce((t, k) => t + (cell.get(k + '|' + i) || 0), 0));
  const nz = totals.map((v, i) => v ? i : -1).filter(i => i >= 0);   // non-empty columns only: Plotly.react loses labels next to empty-text points
  traces.push({type: 'scatter', mode: 'text', x: nz.map(i => x[i]), y: nz.map(i => totals[i]), text: nz.map(i => fi(totals[i])), textposition: 'top center', textfont: {size: 10.5, color: '#1B2733'}, hoverinfo: 'skip', showlegend: false, cliponaxis: false});
  // cột ma: per column, units of the lots still incoming whose Original ETA fell in that week (dashed outline, no fill)
  const plan = cats.map(c => sumQ(lines.filter(l => l.cob === c)));
  // ghost tooltip as two sums that add up:
  //   Kế hoạch = giữ tuần này + bị đẩy đi        Thực tế = giữ tuần này + dồn tới (from other weeks / no Original ETA)
  const wkS = k => k === 'due' ? 'quá hạn' : k === 'none' ? 'không có ETA ban đầu' : bucketShort(k), U = unitVi(), day = IV.gran === 'day';
  const split = (L, key) => { const m = new Map(); L.forEach(l => { const k = l[key] == null ? 'none' : String(l[key]); m.set(k, (m.get(k) || 0) + l.qty); });
    const a = [...m.entries()].sort((x, y) => y[1] - x[1]); return a.slice(0, 3).map(([k, q]) => `${key === 'cob' && k === 'due' ? 'ETA ban đầu đã qua' : wkS(k)} ${fi(q)}`).join(' · ') + (a.length > 3 ? ' · …' : ''); };
  // which Main PL / SKU / stage (per the selected mode) moved, and to / from which weeks
  // one indented line per Main PL / SKU / stage (per the selected mode), with the weeks it went to / came from
  const byGroup = (L, key, arrow) => {
    if(!L.length) return '';
    const g = new Map(); L.forEach(l => { const k = groupOf(l, mode), a = g.get(k) || {q: 0, w: []}; a.q += l.qty; a.w.push(l); g.set(k, a); });
    const top = [...g.entries()].sort((a, b) => b[1].q - a[1].q), n = 4;
    return top.slice(0, n).map(([k, a]) => `<br>&nbsp;&nbsp;&nbsp;• ${k}${mode === 'sku' ? ' · ' + String(((IV.rows.find(r => r.sku === k) || {}).name) || '').slice(0, 18) : ''}: <b>${fi(a.q)} u</b> ${arrow} ${split(a.w, key)}`).join('') +
      (top.length > n ? `<br>&nbsp;&nbsp;&nbsp;• +${top.length - n} ${MODE_VI[mode]} khác: ${fi(top.slice(n).reduce((t, e) => t + e[1].q, 0))} u` : '');
  };
  // reads top → bottom: plan, what stayed, what left (later = trễ / earlier = kéo sớm), what arrived (from earlier weeks = trễ tới / from later weeks = kéo sớm tới),
  // actual = stayed + arrived. Direction comes from the week order, so an ETA moved earlier is never called "bị đẩy".
  const pc = (v, t) => t ? ` (${Math.round(v / t * 100)}%)` : '';
  const part = (L, title, key, arrow, color) => L.length ? `<br>${title}: <b style="color:${color}">${fi(sumQ(L))} u</b> ${arrow} ${split(L, key)}` + byGroup(L, key, arrow) : '';
  const ghostShapes = [], ghostTip = cats.map((c, i) => {
    if(!plan[i]) return '';
    const o = bOrd(c), L = lines.filter(l => l.cob === c), keep = L.filter(l => l.cb === c);
    const outLate = L.filter(l => l.cb !== c && bOrd(l.cb) > o), outEarly = L.filter(l => l.cb !== c && bOrd(l.cb) < o);
    const inn = lines.filter(l => l.cb === c && l.cob !== c), inLate = inn.filter(l => bOrd(l.cob) < o), inEarly = inn.filter(l => bOrd(l.cob) > o);
    const same = sumQ(keep), due = c === 'due', here = due ? 'ở cột này' : U + ' này', d = totals[i] - plan[i];
    return `<b>Kế hoạch ban đầu</b> (theo Original ETA): <b>${fi(plan[i])} u</b> · ${L.length} lô` +
      `<br>${due ? 'Vẫn quá hạn, chưa về' : 'Vẫn về đúng ' + U + ' này'}: ${fi(same)} u${pc(same, plan[i])}` +
      part(outLate, due ? 'Đã dời ETA ra sau (trễ)' : `Bị lùi sang ${U} sau (trễ)`, 'cb', '→', '#D64545') +
      part(outEarly, `Được kéo sớm sang ${U} trước`, 'cb', '→', '#1E8E5A') +
      part(inLate, `Lô trễ dồn tới từ ${U} trước`, 'cob', '←', '#D64545') +
      part(inEarly, `Lô kéo sớm tới từ ${U} sau`, 'cob', '←', '#1E8E5A') +
      `<br><b>Thực tế đang về ${here}: ${fi(totals[i])} u</b> = ${fi(same)} ${due ? 'vẫn quá hạn' : 'đúng ' + U}${inLate.length ? ` + ${fi(sumQ(inLate))} trễ tới` : ''}${inEarly.length ? ` + ${fi(sumQ(inEarly))} kéo sớm tới` : ''}` +
      `<br><span style="color:${d < 0 ? '#D64545' : '#1E8E5A'}">${d < 0 ? 'Thiếu' : d > 0 ? 'Dư' : 'Bằng'} ${fi(Math.abs(d))} u so với kế hoạch</span>`;
  });
  if(IV.ghost){
    plan.forEach((v, i) => { if(v) ghostShapes.push({type: 'rect', xref: 'x', yref: 'y', x0: i - 0.46, x1: i + 0.46, y0: 0, y1: v, fillcolor: 'rgba(0,0,0,0)', line: {color: '#1B2733', width: 1.3, dash: 'dash'}, layer: 'above'}); });
    traces.push({type: 'scatter', mode: 'markers', name: 'Kế hoạch theo ETA ban đầu', x, y: plan.map(v => v || null), showlegend: false, legendgroup: 'ghost',
      marker: {symbol: 'line-ew', size: 40, color: 'rgba(0,0,0,0)', line: {color: 'rgba(0,0,0,0)', width: 6}},
      customdata: cats.map((c, i) => ['ghost', String(c), ghostTip[i]]), hovertemplate: '%{customdata[2]}<extra>bấm để xem lô</extra>'});
    traces.push({type: 'scatter', mode: 'lines', name: 'Cột ma = kế hoạch theo ETA ban đầu', x: [x[2]], y: [null], line: {color: '#1B2733', width: 1.3, dash: 'dash'}, hoverinfo: 'skip', legendgroup: 'ghost'});
  }
  const afterEmpty = !day && !totals[totals.length - 1] && !(IV.ghost && plan[plan.length - 1]);
  const W = IV.weeks;
  // day view: dotted line at each Sunday (start of a week)
  const wkLines = day ? cats.map((c, i) => typeof c === 'number' && c > 0 && dow(dayAt(c)) === 0 ? {type: 'line', xref: 'x', yref: 'paper', x0: i - 0.5, x1: i - 0.5, y0: 0, y1: 1, line: {color: '#B9C0C8', width: 1, dash: 'dot'}} : null).filter(Boolean) : [];
  if(!table) h.draw('ivWeekly', traces, h.lay({barmode: 'stack', bargap: day ? .18 : .28, hovermode: 'closest', hoverlabel: {bgcolor: '#fff', bordercolor: '#E4E5E6', align: 'left', font: {color: '#1B2733', size: 11.5}}, margin: {l: 56, r: 12, t: 30, b: 58},
    legend: {orientation: 'h', y: 1.1, x: 0, font: {size: 10.5}, traceorder: 'normal'},
    xaxis: h.ax({type: 'category', categoryorder: 'array', categoryarray: x, range: [-0.5, x.length - (afterEmpty ? 1.5 : 0.5)], tickfont: {size: day ? 9.5 : 10.5, color: '#66707C'},
      title: {text: (day ? 'Ngày (đường chấm = đầu tuần, Chủ nhật)' : 'Tuần (bắt đầu Chủ nhật)') + (IV.etaMode === 'safe' ? ' theo ETA thận trọng = Current Sellable ETA + độ trễ TB' : ' theo Current Sellable ETA'), font: {size: 11, color: '#66707C'}}}),
    yaxis: h.ax({tickformat: ',.0f', title: {text: 'Incoming units', font: {size: 11, color: '#66707C'}}}),
    shapes: [{type: 'rect', xref: 'x', yref: 'paper', x0: -0.5, x1: 0.5, y0: 0, y1: 1, fillcolor: '#FBF3DF', opacity: .55, line: {width: 0}, layer: 'below'},
             {type: 'line', xref: 'x', yref: 'paper', x0: 0.5, x1: 0.5, y0: 0, y1: 1, line: {color: '#B8860B', width: 1, dash: 'dot'}}, ...wkLines, ...ghostShapes]}));
  const g = document.getElementById('ivWeekly');
  if(!table) onClick(g, p => { if(p.customdata[0] === 'ghost') return openLots({kind: 'orig', cat: p.customdata[1]}); const [c, , k] = p.customdata; openLots({kind: 'week', cat: c, group: k, mode: IV.mode}); });
  // separately visible: lots past their ETA and lots without an ETA
  const due = lines.filter(l => l.due), sk = a => new Set(a.map(l => l.sku)).size;
  document.getElementById('ivSpecial').innerHTML =
    `<button type="button" class="iv-chip red" data-c="due"${due.length ? '' : ' disabled'}><b>${fi(sumQ(due))} u</b> ETA đã đến hạn, vẫn incoming <span>${due.length} lô · ${sk(due)} SKU${due.length ? ' · quá tối đa ' + Math.max(...due.map(l => l.overdue)) + ' ngày' : ''}</span></button>` +
    `<span class="iv-chip plain"><b>${fi(sumQ(lines.filter(l => typeof l.bucket === 'number' && l.bucket < 4)))} u</b> về trong 4 tuần tới <span>tuần ${md(W[0])} → ${md(addD(W[3], 6))}</span></span>`;
  if(IV.gran === 'day'){ const {k, s: ds, e: de} = dayWin(), num = l => typeof l.cb === 'number';
    const bf = lines.filter(l => num(l) && l.cb < ds), af = lines.filter(l => l.cb === 'after' || (num(l) && l.cb > de));
    document.getElementById('ivSpecial').innerHTML += (k > 0 ? `<button type="button" class="iv-chip plain" data-shift="${-DWIN}"${bf.length ? '' : ' disabled'}><b>${fi(sumQ(bf))} u</b> về trước ${md(dayAt(ds))} <span>${bf.length} lô · ◀ xem 4 tuần trước</span></button>` : '') +
      `<button type="button" class="iv-chip plain" data-shift="${DWIN}"${k < HZN - DWIN ? '' : ' disabled'}><b>${fi(sumQ(af))} u</b> về sau ${md(dayAt(de))} <span>${af.length} lô · xem 4 tuần sau ▶</span></button>`;
    document.querySelectorAll('#ivSpecial button[data-shift]').forEach(b => b.onclick = () => shiftDay(+b.dataset.shift)); }
  document.querySelectorAll('#ivSpecial button[data-c]').forEach(b => b.onclick = () => openLots({kind: 'week', cat: b.dataset.c, group: null, mode: IV.mode}));
  const wkHint = document.getElementById('ivWeeklyHint');
  wkHint.innerHTML = mode !== 'stage' && S.top && S.keys.includes(OTHER) ? `Top ${S.top.size}, còn lại gộp vào “Khác”` : '';
  if(table){
    wkHint.innerHTML = IV.grid === 'inc'
      ? `<b style="color:#2a78d6">Xanh dương</b> = về kho Amazon · <b style="color:#1baf7a">xanh lá</b> = về kho Y4A · nền vàng = có lô bị lùi ETA`
      : `Tồn cuối tuần (sau hàng về, trừ forecast) · ô đỏ = tuần thiếu hàng`;
    paintGrid(rows, lines);
  }
  wkHint.style.display = wkHint.innerHTML ? '' : 'none';
}
// Bảng hàng về theo tuần (the chart as a table): one row per SKU, one column per week
function paintGrid(rows, lines){
  const h = H(), {cats, plain} = weekCats(), W = IV.weeks, proj = IV.grid === 'proj';
  const bySku = new Map(); lines.forEach(l => { if(!bySku.has(l.sku)) bySku.set(l.sku, []); bySku.get(l.sku).push(l); });
  // SKUs with lots past ETA first, then by the earliest week something arrives, then the rest
  const first = r => { const L = bySku.get(r.sku) || []; return L.length ? Math.min(...L.map(l => bOrd(l.cb))) : 1e7; };
  const list = proj ? rows.filter(r => r.fcW).sort((a, b) => (a.oosWk ?? 99) - (b.oosWk ?? 99) || a.sku.localeCompare(b.sku))
                    : [...rows].sort((a, b) => first(a) - first(b) || a.sku.localeCompare(b.sku));
  const day = IV.gran === 'day' && !proj;
  const colCats = proj ? W.map((_, i) => i) : day ? cats.filter(c => c !== 'after') : cats;
  const head = c => c === 'due' ? 'Đã đến hạn' : c === 'after' ? 'Sau<br>' + md(day ? addD(IV.d0, IV.nd - 1) : addD(W[0], HZN * 7)) : day ? dowVi(dayAt(c)) + '<br>' + md(dayAt(c)) : (c === 0 ? 'Tuần này' : 'Tuần') + '<br>' + md(W[c]);
  const wkStart = c => day && typeof c === 'number' && c > 0 && dow(dayAt(c)) === 0 ? ' g-sun' : '';
  document.getElementById('ivGridHead').innerHTML = `<tr><th class="g-sku">SKU</th><th class="g-pl">Main PL</th><th class="g-inv num">Tồn AMZ</th><th class="g-inv2 num">Tồn Y4A</th>` +
    colCats.map(c => `<th class="num g-wk${c === 'due' ? ' g-hdue' : ''}${wkStart(c)}" title="${h.esc(plain(c))}">${head(c)}</th>`).join('') + (proj ? '' : '<th class="num g-wk">Tổng<br>về</th>') + '</tr>';
  const tip = ls => ls.map(l => `${l.source === 'AMZ' ? 'Amazon' : 'Y4A'} ${fi(l.qty)} u · ${l.po_name}${l.container_number ? ' · ' + l.container_number : ''} · ETA ${md(l.eta_salable_date)}${l.eta_salable_original && l.eta_salable_original !== l.eta_salable_date ? ' (ban đầu ' + md(l.eta_salable_original) + ')' : ''} · ${l.physical_status || ''}${l.due ? ' · QUÁ ETA ' + l.overdue + 'n' : (l.slip || 0) > 0 ? ' · lùi ' + l.slip + 'n' : ''}`).join('\n');
  document.getElementById('ivGridBody').innerHTML = list.slice(0, 600).map(r => {
    const L = bySku.get(r.sku) || [];
    let cells;
    if(!proj) cells = colCats.map(c => { const ls = L.filter(l => l.cb === c); if(!ls.length) return `<td class="num g-c${c === 'due' ? ' g-cdue' : ''}${wkStart(c)}"></td>`;
        const a = sumQ(ls.filter(l => l.source === 'AMZ')), y = sumQ(ls.filter(l => l.source === 'Y4A'));
        const cls = c === 'due' ? ' g-od' : ls.some(l => (l.slip || 0) > 0) ? ' g-dl' : '';
        return `<td class="num g-c${cls}${wkStart(c)}" data-c="${c}" title="${h.esc(tip(ls))}">${a ? `<span class="g-a">${fi(a)}</span>` : ''}${y ? `<span class="g-y">${fi(y)}</span>` : ''}</td>`; }).join('') +
        `<td class="num"><b>${fi(sumQ(L))}</b></td>`;
    else cells = W.map((_, i) => { const inc = r.incA[i] + r.incY[i], prev = i === 0 ? r.tot : r.pT.p[i - 1], short = r.fcW[i] > 0 && prev + inc < r.fcW[i];
        return `<td class="num g-c${short ? ' g-od' : ''}" title="${h.esc(`Tuần ${md(W[i])}: tồn đầu ${fi(prev)} + hàng về ${fi(inc)} (AMZ ${fi(r.incA[i])} · Y4A ${fi(r.incY[i])}) − forecast ${r.fcW[i].toFixed(1)} → tồn cuối ${fi(r.pT.p[i])}${short ? ' · THIẾU HÀNG' : ''}`)}">${fi(r.pT.p[i])}</td>`; }).join('');
    return `<tr data-sku="${h.esc(r.sku)}"${IV.sel === r.sku ? ' class="sel"' : ''}><td class="g-sku" title="${h.esc(r.sku + ' · ' + r.name)}">${link(r.sku)} <span class="g-nm">${h.esc(r.name)}</span></td>
      <td class="g-pl" title="${h.esc(r.pl + (r.subPl && r.subPl !== 'Unclassified' ? ' · ' + r.subPl : ''))}">${h.esc(r.pl)}</td><td class="num g-inv">${fi(r.amz)}</td><td class="num g-inv2">${fi(r.y4a)}</td>${cells}</tr>`;
  }).join('') || `<tr><td colspan="${colCats.length + 5}" style="padding:18px;color:var(--muted)">${proj ? 'Không có SKU nào có forecast trong phạm vi đang lọc.' : 'Không có SKU nào khớp bộ lọc.'}</td></tr>`;
  document.querySelectorAll('#ivGridBody tr[data-sku]').forEach(t => {
    t.querySelectorAll('td[data-c]').forEach(td => td.onclick = e => { e.stopPropagation(); openLots({kind: 'week', cat: td.dataset.c, group: t.dataset.sku, mode: 'sku'}); });
    t.querySelector('.g-sku').onclick = () => focusSku(t.dataset.sku);
  });
}

// ---------------------------------------------------------------- Tồn kho vs nhu cầu (shared block, v2.js V2.invBlock)
// Same block as Product Performance: Main PL rows with their SKUs open under them, a click charts the line;
// the table shows 6 rows and scrolls (fitTable).
// Scope = the SKUs this tab's filters keep; numbers are Product Performance's (salable Y4A + AMZ, incoming
// file by week, 6-month demand else 5-week velocity). The SKU table below keeps this tab's own forecast.
const IVB = {el: {}, st: {h: 12, sel: null, closed: new Set()}, skuLink: s => link(s), picker: true, fit: t => fitTable(t),
  scope: () => { const keep = new Set(filtered().map(r => r.sku)); return followUp().filter(k => keep.has(k.sku)); },
  flat: () => !!(IV.pl || IV.spl || IV.sku),
  // units sold per week, the 16 last complete weeks (loadSales), summed over the SKUs of the line
  history: skus => { const S = IV.sales; if(!S || !S.weeks) return null; const by = new Map(IV.rows.map(r => [r.sku, r])), n = Math.min(16, S.weeks.length);
    const y = new Array(n).fill(0); let any = false;
    skus.forEach(k => { const r = by.get(k); if(r && r.hist){ any = true; r.hist.slice(-n).forEach((v, i) => y[i] += Math.max(0, +v || 0)); } });
    return any ? {weeks: S.weeks.slice(-n), y} : null; },
  info: (el, c) => skuInfo(el, c)};
function paintInvBlock(){
  const g = id => document.getElementById(id);
  if(!root.V2 || !root.V2.invBlock || !IV.data || !g('ivbTable')) return;
  IVB.el = {sum: g('ivbSum'), hTog: g('ivbH'), hint: g('ivbHint'), title: g('ivbTitle'), info: g('ivbInfo'), proj: g('ivbProj'), table: g('ivbTable')};
  root.V2.invBlock(IVB);
}
INV.repaintBlock = paintInvBlock;   // v2.js calls it once incoming / demand have loaded
// forecast model of one SKU, its backtest WAPE / MAPE / Bias and the runners-up (lowest score first)
const fcPct = v => v == null ? '—' : (v * 100).toFixed(0) + '%';
const fcSgn = v => v == null ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(0) + '%';
function fcInfo(r){
  const h = H(), f = r.f, alt = Object.entries(f.scores || {}).sort((a, b) => a[1].score - b[1].score);
  const cl = [f.nCens ? f.nCens + ' tuần nghi hết hàng' : '', f.nSpike ? f.nSpike + ' tuần sale đột biến' : ''].filter(Boolean).join(', ');
  const tip = h.esc(INV.FC_RULE) + (f.wape != null ? '<br>MAPE <b>' + fcPct(f.mape) + '</b>' : '') +
    (alt.length > 1 ? '<br>So sánh điểm: ' + alt.slice(0, 5).map(([m, x]) => h.esc(m) + ' ' + x.score.toFixed(2)).join(', ') : '') +
    (cl ? '<br>Đã làm sạch ' + cl : '') + (f.runWeek && !f.temp ? '<br>Bản tuần ' + md(f.runWeek) : '');
  return `<span>Forecast<b>${h.esc(r.model)}</b>${tipI(tip)}</span>` + (f.wape != null ? `<span>WAPE<b>${fcPct(f.wape)}</b></span><span>Bias<b>${fcSgn(f.bias)}</b></span>` : '') +
    (f.temp ? '<span><i>tạm, tính trên trình duyệt</i></span>' : '');
}
// the line under the block's chart title: this tab's stock split, AMS / MOC, forecast model, Vendor Central,
// suggestions and the lots of the SKU (a Main PL gets the sums only)
function skuInfo(el, c){
  const h = H(), by = new Map(IV.rows.map(r => [r.sku, r])), R = c.skus.map(k => by.get(k)).filter(Boolean), r = c.sku ? by.get(c.sku) : null;
  if(!R.length){ el.innerHTML = ''; return; }
  const kv = (k, v) => `<span>${k}<b>${v}</b></span>`, tot = key => R.reduce((t, x) => t + (+x[key] || 0), 0);
  const L = R.flatMap(x => x.lines), due = L.filter(l => l.due).length;
  let html = '<div class="ivb-kv">' + kv('Tồn AMZ', fi(tot('amz'))) + kv('AMZ in-transit', fi(tot('amzIt'))) + kv('Tồn Y4A', fi(tot('y4a')));
  if(r) html += kv('AMS 3M', r.ams3 == null ? '—' : r.ams3.toFixed(1)) + kv('MOC 3M', f1(r.moc3)) + (r.f ? fcInfo(r) : '<span>Chưa có số bán để forecast</span>');
  else html += kv('AMS 3M', fi(tot('ams3')));
  html += `<span>Lô đang về<b>${L.length}</b>${L.length ? ` · ${fi(sumQ(L))} u` : ''}${due ? ` · <b class="ivb-red">${due} lô đã đến hạn</b>` : ''}</span>`;
  if(r && L.length) html += '<button type="button" class="pp-linkbtn" data-lots="1">Xem các lô trong Danh sách lô ↓</button>';
  html += '</div>';
  if(r && r.asins.length) html += r.asins.map(a => `<div class="ivb-kv ivb-vc"><span class="ivb-lbl">Vendor Central · ${h.esc(a.asin)}</span>` + kv('On hand', fi(a.sellable_on_hand_units)) + kv('In transit', fi(a.sellable_in_transit_units)) +
    kv('Open PO', fi(a.open_po_units)) + kv('Aged 90+', fi(a.aged_90_units)) + kv('Confirm', a.vendor_confirmation_rate == null ? '—' : (a.vendor_confirmation_rate * 100).toFixed(0) + '%') +
    kv('Fill', a.receive_fill_rate == null ? '—' : (a.receive_fill_rate * 100).toFixed(0) + '%') + kv('OOS', a.procurable_oos_rate == null ? '—' : (a.procurable_oos_rate * 100).toFixed(1) + '%') + '</div>').join('');
  if(r && r.why.length) html += `<div class="ivb-kv ivb-why"><span class="ivb-lbl">Gợi ý</span>${r.why.map(w => `<span class="badge amber">${h.esc(w)}</span>`).join('')}</div>`;
  el.innerHTML = html;
  const b = el.querySelector('[data-lots]');
  if(b) b.onclick = () => { IV.lf = {...LF0(), sku: r.sku}; IV.lotWide = true; syncLotBar(); renderLots(); document.getElementById('ivLots').scrollIntoView({behavior: 'smooth', block: 'start'}); };
}
// a SKU clicked in the SKU table, the weekly grid or the lot list: open it in the block and scroll there
function focusSku(sku){
  IV.sel = sku;
  if(IVB.el.table && root.V2 && root.V2.invFocus) root.V2.invFocus(IVB, sku);
  const b = document.getElementById('ivBlock'); if(b) b.scrollIntoView({behavior: 'smooth', block: 'start'});
}

// ---------------------------------------------------------------- 2) Theo dõi theo SKU
// Cell colour scales (light tints, text stays dark; the number is always shown):
//   MOC <năm> / MOC 3M     đỏ (<1 tháng, nguy cơ OOS) → vàng (1) → xanh (2–4, khỏe) → cam (≥8, tồn cao)
//   SALABLE AMZ+Y4A        tháng tồn so với AMS 3M: đỏ (0) → vàng (1) → xanh (≥2)
//   Incoming 4W            tháng bán mà lô 4 tuần tới bù được (÷ AMS 3M): đỏ (0) → vàng (0.5) → xanh (≥1);
//                          không tô khi tồn hiện tại đã đủ ≥ 2 tháng (không về cũng không sao)
// SKU không có AMS 3M: không tô.
const HEAT = {red: [244, 199, 195], yel: [251, 236, 186], grn: [204, 235, 214], org: [250, 214, 178]};
const SC_MOC = [[0, HEAT.red], [1, HEAT.yel], [2, HEAT.grn], [4, HEAT.grn], [8, HEAT.org]];
const SC_STOCK = [[0, HEAT.red], [1, HEAT.yel], [2, HEAT.grn]];
const SC_INC = [[0, HEAT.red], [0.5, HEAT.yel], [1, HEAT.grn]];
// AMS năm: rank among the SKUs on screen, đỏ (bán ít) → vàng → xanh (bán chạy)
const SC_AMS = [[0, HEAT.red], [0.5, HEAT.yel], [1, HEAT.grn]];
// Units có thể mất (PIC table): white → red
const SC_LOST = [[0, [255, 255, 255]], [1, [240, 160, 156]]];
function heat(v, stops){
  if(v == null || !isFinite(v)) return '';
  let c = stops[stops.length - 1][1];
  if(v <= stops[0][0]) c = stops[0][1];
  else for(let i = 1; i < stops.length; i++) if(v <= stops[i][0]){ const [x0, a] = stops[i - 1], [x1, b] = stops[i], t = (v - x0) / (x1 - x0); c = a.map((ch, k) => Math.round(ch + (b[k] - ch) * t)); break; }
  return ` style="background:rgb(${c.join(',')})"`;
}
const HEAT_LEGEND = `<span class="iv-heat"><i style="background:rgb(${HEAT.red})"></i>thiếu<i style="background:rgb(${HEAT.yel})"></i>sát ngưỡng<i style="background:rgb(${HEAT.grn})"></i>khỏe<i style="background:rgb(${HEAT.org})"></i>tồn cao</span>`;
function paintTable(rows){
  const h = H(), DD = IV.daily, yr = DD ? DD.year : (IV.logDate || iso(new Date())).slice(0, 4);
  document.querySelectorAll('#ivTable .iv-yr').forEach(s => s.textContent = yr);
  // Incoming 4W: lots not yet due, ETA in the current week + the 3 next (Sunday start), per the selected warehouse
  rows.forEach(r => { const L = r.lines.filter(l => srcOk(l) && typeof l.bucket === 'number' && l.bucket < 4); r.inc4 = sumQ(L); r.inc4L = L; r.oosSort = r.oosWk === null ? 999 : r.oosWk; });
  const val = (r, k) => r[k];
  const tr = [...rows].sort((a, b) => { const va = val(a, IV.sort), vb = val(b, IV.sort); const c = typeof va === 'string' || typeof vb === 'string' ? String(va ?? '').localeCompare(String(vb ?? '')) : (va ?? -1e18) - (vb ?? -1e18); return IV.dir * c || a.sku.localeCompare(b.sku); });
  IV.sorted = tr;
  const dmyOf = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
  const amsTip = (a, label) => !a ? 'Chưa có số bán theo ngày' : `${label}: ${a.ams == null ? '—' : a.ams.toFixed(1) + ' u/tháng'}\n` + (a.since ? `SKU mới: tính từ ${dmyOf(a.since)}, ngày đầu tiên có bán\n` : '') +
    `${a.nData} ngày có dữ liệu · ${a.nMissing} ngày thiếu dữ liệu (bỏ qua)\n` +
    (a.note ? a.note : `Median ${a.median.toFixed(2)} u/ngày → ngưỡng OOS ${(a.median * OOS_SHARE).toFixed(2)} · loại ${a.nOos} ngày nghi OOS · còn ${a.nValid} ngày hợp lệ`) + '\n\n' + INV.AMS_RULE;
  const amsCell = (a, label, bg) => `<td class="num"${bg || ''} title="${h.esc(amsTip(a, label))}">${a && a.ams != null ? a.ams.toFixed(1) : '—'}${a && a.note === 'Không đủ baseline để xác định OOS' ? '<span class="vs">không đủ baseline</span>' : a && a.nOos ? `<span class="vs">loại ${a.nOos} ngày OOS</span>` : ''}${a && a.since ? `<span class="vs">từ ${dmyOf(a.since).slice(0, 5)}</span>` : ''}</td>`;
  const mocCell = (m, a, color) => `<td class="num"${color ? heat(m, SC_MOC) : ''} title="${m == null ? (a && a.ams === 0 ? 'AMS = 0' : 'Thiếu dữ liệu') : (color ? 'Đỏ &lt; 1 tháng · xanh 2–4 · cam ≥ 8 (tồn cao)' : '')}">${m == null ? '—' : f1(m)}</td>`;
  const stockHeat = r => r.ams3 > 0 ? heat(r.tot / r.ams3, SC_STOCK) : '';
  // OOS AMZ: since which week, for how long, units lost (16-week projection, same as the old dashboard)
  const oosCell = r => {
    if(!r.fcW) return '<td class="num" title="Chưa có số bán để forecast">—</td>';
    const amzNote = r.oosWkAmz !== null && (r.oosWk === null || r.oosWkAmz < r.oosWk) ? `\nRiêng kho Amazon: hết từ tuần ${md(IV.weeks[r.oosWkAmz])} nếu không book DS từ Y4A (mất ~${fi(r.lostAmz)} u)` : '';
    if(r.oosWk === null) return `<td class="num" title="${h.esc(`Đủ hàng (AMZ + Y4A + hàng về) cho ${HZN} tuần forecast${amzNote}`)}">—${amzNote ? '<span class="vs">AMZ cần book DS</span>' : ''}</td>`;
    const now = r.oosWk === 0 && r.tot <= 0, from = now ? 'Đang hết' : 'Từ ' + md(IV.weeks[r.oosWk]);
    const back = r.pT.backWk !== null ? 'đủ hàng lại lần đầu tuần ' + md(IV.weeks[r.pT.backWk]) + (r.pT.nShort > r.pT.backWk - r.oosWk ? ', sau đó còn thiếu tiếp' : '') : `chưa đủ hàng lại trong ${HZN} tuần`;
    return `<td class="num iv-oos" title="${h.esc(`${from} · thiếu hàng ${r.pT.nShort}/${HZN} tuần · ${back}\nMất ~${fi(r.lost)} u (forecast ${r.fc4 == null ? '—' : r.fc4.toFixed(1)} u/tuần, mô hình ${r.model})${amzNote}`)}"><b style="color:var(--red)">${from}</b><span class="vs">${r.pT.nShort} tuần · mất ~${fi(r.lost)} u</span></td>`;
  };
  const amsSorted = rows.map(r => r.ams26).filter(v => v > 0).sort((a, b) => a - b);
  const amsHeat = v => { if(!(v > 0) || !amsSorted.length) return ''; let lo = 0, hi = amsSorted.length; while(lo < hi){ const m = (lo + hi) >> 1; if(amsSorted[m] < v) lo = m + 1; else hi = m; }
    const t = amsSorted.length > 1 ? lo / (amsSorted.length - 1) : 1; return heat(t, SC_AMS); };
  const incHeat = r => !(r.ams3 > 0) || (r.moc3 != null && r.moc3 >= 2) ? '' : heat(r.inc4 / r.ams3, SC_INC);
  const incTitle = r => (r.ams3 > 0 ? `Bù được ${(r.inc4 / r.ams3).toFixed(1)} tháng bán (÷ AMS 3M)` + (r.moc3 != null && r.moc3 >= 2 ? ' · tồn hiện tại đã đủ ≥ 2 tháng nên không tô màu' : '') + '\n' : '') + incTip(r.inc4L);
  const incTip = L => L.map(l => `${l.source} ${fi(l.qty)} u · ETA ${md(l.eta_salable_date)}${l.etaUse && l.etaUse !== l.eta_salable_date ? ' (dùng ' + md(l.etaUse) + ')' : ''} · ${l.po_name}${l.container_number ? ' · ' + l.container_number : ''}`).join('\n');
  const dmd = DD ? md(DD.maxDate) : '';
  document.getElementById('ivTableHint').innerHTML = (DD ? '' : '<b>Chưa tải được số bán theo ngày: AMS / MOC / MTD để trống.</b> ') + 'Màu ô: ' + HEAT_LEGEND + ' (so với AMS 3M của SKU)' +
    tipI('SALABLE = tồn sellable on-hand (AMZ theo ASIN). Incoming 4W = lô chưa đến hạn, ETA tuần ' + md(IV.weeks[0]) + ' → ' + md(addD(IV.weeks[3], 6)) + (IV.src ? ' · chỉ kho ' + IV.src : '') + '.' +
      (DD ? '<br>AMS ' + yr + ': ' + md(IV.per.ytd.from) + ' → ' + dmd + ' · AMS 3M: ' + md(IV.per.m3.from) + ' → ' + dmd + ' (90 ngày) · MTD: từ ' + md(IV.per.mStart) + '.' : '') +
      '<br>SALABLE / MOC = số tháng tồn; Incoming 4W = số tháng bán mà lô 4 tuần tới bù được; màu AMS ' + yr + ' = xếp hạng giữa các SKU đang lọc (đỏ bán ít → xanh bán chạy).' +
      '<br>Rê chuột vào ô AMS / MOC để xem rule và số ngày bị loại; bấm một dòng để mở SKU đó ở khối Tồn kho vs nhu cầu bên dưới.');
  document.getElementById('ivBody').innerHTML = tr.slice(0, 600).map(r => `<tr class="main${IV.sel === r.sku ? ' sel' : ''}" data-sku="${h.esc(r.sku)}" style="cursor:pointer">
      <td>${h.esc(r.pic)}</td><td>${h.esc(r.pl)}${r.subPl && r.subPl !== 'Unclassified' ? `<span class="vs">${h.esc(r.subPl)}</span>` : ''}</td>
      <td>${link(r.sku)}<span class="vs" title="${h.esc(r.name)}">${h.esc(r.name.slice(0, 34))}</span></td>
      <td class="num"${stockHeat(r)} title="${r.ams3 > 0 ? 'Đủ bán ' + (r.tot / r.ams3).toFixed(1) + ' tháng theo AMS 3M · đỏ ≈ 0 · xanh ≥ 2 tháng' : 'Chưa có AMS 3M: không tô màu'}"><b>${fi(r.tot)}</b></td><td class="num">${fi(r.y4a)}</td>
      <td class="num${r.amz <= 0 ? ' iv-zero' : ''}"${r.amzSrc === 'file' ? ' title="Không có dòng ASIN: dùng tồn AMZ của Sellable INV"' : ''}>${fi(r.amz)}</td>
      <td class="num" title="${r.amzIt ? h.esc(`In-transit ${fi(r.amzIt)} u · ${r.amzItNew ? fi(r.amzItNew) + ' u chưa có trong incoming → tính về tuần này · ' : ''}${fi(r.amzIt - r.amzItNew)} u đã có trong incoming (theo ETA lô)`) : ''}">${r.amzIt ? fi(r.amzIt) + (r.amzItNew ? `<span class="vs">+${fi(r.amzItNew)} về tuần này</span>` : '') : '—'}</td>
      <td class="num"${incHeat(r)} title="${h.esc(incTitle(r))}">${r.inc4 ? fi(r.inc4) : '—'}</td>
      ${mocCell(r.moc26, r.a26, true)}${mocCell(r.moc3, r.a3)}${amsCell(r.a26, 'AMS ' + yr, amsHeat(r.ams26))}${amsCell(r.a3, 'AMS 3M')}
      <td class="num">${r.mtd == null ? '—' : fi(r.mtd)}</td>
      ${oosCell(r)}</tr>`).join('')
    || '<tr><td colspan="14" style="padding:18px;color:var(--muted)">Không có SKU nào khớp bộ lọc' + (IV.data.inc.length ? '' : ' (chưa có dữ liệu: chờ flow tự động mỗi giờ)') + '.</td></tr>';
  document.querySelectorAll('#ivBody tr[data-sku]').forEach(t => t.onclick = () => { IV.sel = t.dataset.sku; document.querySelectorAll('#ivBody tr.sel').forEach(x => x.classList.remove('sel')); t.classList.add('sel'); focusSku(t.dataset.sku); });
  document.querySelectorAll('#ivTable thead th[data-k]').forEach(th => th.setAttribute('aria-sort', th.dataset.k === IV.sort ? (IV.dir > 0 ? 'ascending' : 'descending') : 'none'));
  fitTable();
}
// at most 6 rows on screen, the rest scrolls under the sticky header (330px fallback while hidden); measured
// again after a resize, row heights change with the window width. Theo dõi theo SKU and Tồn kho vs nhu cầu.
function fitTable(el){
  const t = el || document.getElementById('ivTable'), hd = t && t.tHead; if(!hd || !hd.offsetHeight) return;
  const rs = [...t.tBodies[0].rows];
  t.parentElement.style.maxHeight = rs.length > 6 ? (hd.offsetHeight + rs.slice(0, 6).reduce((a, r) => a + r.offsetHeight, 0) + 2) + 'px' : '';
}
let fitT = 0;
if(typeof window !== 'undefined') window.addEventListener('resize', () => { clearTimeout(fitT); fitT = setTimeout(() => { fitTable(); fitTable(document.getElementById('ivbTable')); }, 150); });

// ---------------------------------------------------------------- 3) Incoming PO
const PO_ST = ['Đúng hạn', 'Trễ so với ETA ban đầu', 'Quá ETA, chưa về', 'Khác'];
const poStatus = l => STATUS_VI[l.on_time_status] || 'Khác';
function paintPo(lines){
  const h = H(), cats = PO_ST.filter(s => lines.some(l => poStatus(l) === s));
  const tr = ['AMZ', 'Y4A'].filter(s => !IV.src || s === IV.src).map(src => ({type: 'bar', orientation: 'h', name: src === 'AMZ' ? 'Về kho Amazon' : 'Về kho Y4A', y: cats, marker: {color: src === 'AMZ' ? C.amz : C.y4a, line: {color: '#fff', width: 1}},
    x: cats.map(c => sumQ(lines.filter(l => l.source === src && poStatus(l) === c))), customdata: cats.map(c => [c, src]),
    hovertemplate: '%{y} · ' + src + ': %{x:,.0f} u<extra>bấm để xem lô</extra>'}));
  if(!cats.length){ document.getElementById('ivPoStatus').innerHTML = '<div class="hint" style="padding:20px">Không có hàng đang về trong phạm vi đang lọc.</div>'; }
  else h.draw('ivPoStatus', tr, h.lay({barmode: 'stack', hovermode: 'closest', margin: {l: 160, r: 40, t: 6, b: 30}, legend: {orientation: 'h', y: -0.18, x: 0, font: {size: 10.5}, traceorder: 'normal'},
    yaxis: h.ax({type: 'category', categoryorder: 'array', categoryarray: [...cats].reverse(), automargin: false}), xaxis: h.ax({tickformat: ',.0f'})}));
  const g = document.getElementById('ivPoStatus');
  if(cats.length) onClick(g, p => openLots({kind: 'status', status: p.customdata[0], src: p.customdata[1]}));
  renderLots(lines);
}
// Danh sách lô: always the lots in scope, with its own filters. A click on the charts / chips above
// sets these filters (week + series, or PO status + warehouse), so the list shows exactly those lots.
const LF0 = () => ({q: '', wk: '', status: '', stage: '', src: '', group: null, owk: '', sku: ''});
function openLots(sel){
  const f = LF0();
  if(sel.kind === 'status'){ f.status = sel.status; f.src = sel.src || ''; }
  else if(sel.kind === 'orig') f.owk = String(sel.cat);
  else { f.wk = String(sel.cat); if(sel.group != null) f.group = {mode: sel.mode, key: sel.group}; }
  IV.lf = f; syncLotBar(); renderLots();
  const el = document.getElementById('ivLots'); if(el) el.scrollIntoView({behavior: 'smooth', block: 'start'});
}
function lotFilter(lines){
  const f = IV.lf || LF0(), q = f.q.trim().toLowerCase();
  const wk = f.wk === '' ? null : /^\d+$/.test(f.wk) ? +f.wk : f.wk;
  let inGroup = () => true;
  if(f.group){
    const {mode, key} = f.group;
    if(key === OTHER && mode !== 'stage'){ const S = seriesOf(scopeLines(), mode); inGroup = l => !S.top.has(groupOf(l, mode)); }
    else inGroup = l => groupOf(l, mode) === key;
  }
  const owk = !f.owk ? null : /^\d+$/.test(f.owk) ? +f.owk : f.owk;
  return lines.filter(l => (wk === null || l.cb === wk) && (owk === null || l.cob === owk) && (!f.sku || l.sku === f.sku) && (!f.status || poStatus(l) === f.status) && (!f.stage || l.stage === f.stage) &&
    (!f.src || l.source === f.src) && inGroup(l) && (!q || [l.po_name, l.sku, l.container_number, l.pl, l.pic].join(' ').toLowerCase().includes(q)));
}
// put the current lot filters into the controls (week options follow the weeks of the chart)
function syncLotBar(){
  const h = H(), f = IV.lf || LF0(), $ = id => document.getElementById(id); if(!$('ivLwk')) return;
  const {cats, plain} = weekCats();
  $('ivLwk').innerHTML = '<option value="">Tất cả</option>' + cats.map(c => `<option value="${c}"${String(c) === f.wk ? ' selected' : ''}>${h.esc(plain(c))}</option>`).join('');
  $('ivLq').value = f.q; $('ivLst').value = f.status; $('ivLstage').value = f.stage; $('ivLsrc').value = f.src;
  $('ivLgrp').innerHTML = (f.sku ? `<button type="button" class="iv-chip plain iv-grp" data-x="sku" title="Bỏ lọc SKU">SKU: <b>${h.esc(f.sku)}</b> ✕</button>` : '') + (f.group ? `<button type="button" class="iv-chip plain iv-grp" data-x="group" title="Bỏ lọc nhóm này">${h.esc(MODE_VI[f.group.mode])}: <b>${h.esc(f.group.key)}</b> ✕</button>` : '') +
    (f.owk ? `<button type="button" class="iv-chip plain iv-grp" data-x="owk" title="Bỏ lọc này">ETA ban đầu: <b>${h.esc(f.owk === 'due' ? 'đã qua' : f.owk === 'after' ? bucketShort('after') : bucketShort(f.owk))}</b> ✕</button>` : '');
  $('ivLgrp').querySelectorAll('button').forEach(g => g.onclick = () => { if(g.dataset.x === 'group') IV.lf.group = null; else if(g.dataset.x === 'sku') IV.lf.sku = ''; else IV.lf.owk = ''; syncLotBar(); renderLots(); });
  $('ivLwide').checked = !!IV.lotWide;
}
function bindLotBar(host){
  const $ = s => host.querySelector(s), set = (k, v) => { IV.lf = IV.lf || LF0(); IV.lf[k] = v; renderLots(); };
  $('#ivLq').oninput = e => set('q', e.target.value);
  $('#ivLwk').onchange = e => set('wk', e.target.value);
  $('#ivLst').onchange = e => set('status', e.target.value);
  $('#ivLstage').onchange = e => set('stage', e.target.value);
  $('#ivLsrc').onchange = e => set('src', e.target.value);
  $('#ivLreset').onclick = () => { IV.lf = LF0(); syncLotBar(); renderLots(); };
  $('#ivLwide').onchange = e => { IV.lotWide = e.target.checked; renderLots(); };
}
function renderLots(lines){
  const h = H(), host = document.getElementById('ivLtable'); if(!host || !IV.lines) return;
  if(!document.getElementById('ivLwk').options.length) syncLotBar();
  lines = lines || scopeLines();
  const L = lotFilter(lines), f = IV.lf || LF0();
  const on = !!(f.q || f.wk !== '' || f.status || f.stage || f.src || f.group || f.owk || f.sku), wide = !!IV.lotWide;
  L.sort((a, b) => (b.overdue - a.overdue) || String(a.eta_salable_date || '9999').localeCompare(String(b.eta_salable_date || '9999')) || a.sku.localeCompare(b.sku));
  const badge = l => `<span class="badge ${l.on_time_status === 'delay vs current' ? 'red' : l.on_time_status === 'delay vs expected' ? 'amber' : l.on_time_status === 'normal' ? 'green' : 'gray'}">${h.esc(STATUS_VI[l.on_time_status] || l.on_time_status || '—')}</span>${l.due ? `<span class="vs">quá ${l.overdue} ngày</span>` : ''}`;
  const sgn = v => v == null ? '—' : v > 0 ? `<b style="color:var(--red)">+${v}</b>` : v < 0 ? `<b style="color:var(--green)">${v}</b>` : '0';
  document.getElementById('ivLsum').innerHTML = `<b>${L.length}</b> lô · <b>${fi(sumQ(L))}</b> u${on ? ` <span style="color:var(--muted)">(lọc từ ${lines.length} lô)</span>` : ''}`;
  const J = wide ? '<th>Ngày đặt</th><th>Ship dự kiến</th><th>Ship thực tế</th><th title="ATA cảng nếu đã tới, không thì ETA cảng">ETA cảng</th>' : '';
  const shown = L.slice(0, 500);
  host.innerHTML = `<div class="tablewrap" style="max-height:460px"><table id="ivLotTable"><thead><tr><th>PO</th><th>SKU</th><th>Container</th><th>Kho đến</th><th class="num">Qty</th><th>Stage</th>${J}
      <th>Original ETA</th><th>Current ETA</th><th class="num" title="Current ETA − Original ETA">Delay Days</th><th>Delay Status</th>${wide ? '<th title="Các lần ETA đổi (ngày cập nhật trong ngoặc)">Lịch sử ETA</th>' : ''}</tr></thead>
    <tbody>${shown.map((l, i) => `<tr data-sku="${h.esc(l.sku)}" style="cursor:pointer"><td>${h.esc(l.po_name)}</td><td>${link(l.sku)}<span class="vs">${h.esc(l.pic)} · ${h.esc(l.pl)}</span></td><td>${h.esc(l.container_number || '—')}</td>
      <td>${l.source === 'AMZ' ? 'Amazon' : 'Y4A'}${l.channel ? ' · ' + h.esc(l.channel) : ''}</td><td class="num">${fi(l.qty)}</td><td>${h.esc(l.physical_status || '—')}</td>
      ${wide ? `<td>${mdy(l.ordered_date)}</td><td>${mdy(l.expected_ship_date)}</td><td>${mdy(l.actual_ship_date)}</td><td>${mdy(l.ata_pod || l.eta_pod)}${l.ata_pod ? '<span class="vs">đã tới cảng</span>' : ''}</td>` : ''}
      <td>${l.eta_salable_original ? mdy(l.eta_salable_original) : l.eta_salable_date ? mdy(l.eta_salable_date) + '<span class="vs">trống: coi = Current</span>' : '—'}</td><td><b>${mdy(l.eta_salable_date)}</b></td><td class="num">${sgn(l.slip)}</td><td>${badge(l)}</td>${wide ? `<td class="iv-hist" data-i="${i}">…</td>` : ''}</tr>`).join('') || `<tr><td colspan="${wide ? 15 : 10}" style="color:var(--muted)">Không có lô nào khớp bộ lọc.</td></tr>`}</tbody></table></div>
    ${L.length > 500 ? '<div class="hint">Hiện 500 lô đầu · lọc thêm hoặc Export Excel</div>' : ''}`;
  host.querySelectorAll('tbody tr[data-sku]').forEach(t => t.onclick = () => focusSku(t.dataset.sku));
  if(wide) fillHistory(host, shown);
}
// Lịch sử ETA (incoming_eta_log, one row per lot per tracker load), fetched per SKU and cached
async function fillHistory(host, shown){
  const h = H(), tok = IV.histTok = (IV.histTok || 0) + 1; IV.hist = IV.hist || new Map();
  const need = [...new Set(shown.map(l => l.sku))].filter(s => !IV.hist.has(s));
  try {
    for(let i = 0; i < need.length; i += 80){
      const part = need.slice(i, i + 80), rows = await h.selectAll('incoming_eta_log', q => q.eq('country', IV.country).in('sku', part).order('log_date'));
      part.forEach(s => IV.hist.set(s, []));
      rows.forEach(x => IV.hist.get(x.sku).push(x));
    }
  } catch(e){ console.warn('incoming_eta_log', e); if(tok === IV.histTok) host.querySelectorAll('td.iv-hist').forEach(td => td.textContent = '—'); return; }
  if(tok !== IV.histTok) return;
  host.querySelectorAll('td.iv-hist').forEach(td => {
    const l = shown[+td.dataset.i]; if(!l) return;
    const hs = (IV.hist.get(l.sku) || []).filter(x => x.source === l.source && x.po_name === l.po_name && (x.container_number || '') === (l.container_number || ''));
    const seq = []; hs.forEach(x => { if(!seq.length || seq[seq.length - 1].eta !== x.eta_salable_date) seq.push({at: x.log_date, eta: x.eta_salable_date}); });
    td.innerHTML = seq.length > 1 ? seq.map(s => `${md(s.eta)}<span style="color:var(--muted);font-size:10px"> (${md(s.at)})</span>`).join(' → ') : hs.length ? `<span style="color:var(--muted)">chưa đổi (${hs.length} lần cập nhật)</span>` : '—';
  });
}

// ---------------------------------------------------------------- Tổng hợp theo PIC: one row per PIC + team total, right above the chart.
// Uses every filter except PIC (so a click can switch PIC); same definitions as the SKU table.
function paintPic(){
  const h = H(), body = document.getElementById('ivPicBody'); if(!body) return;
  const add = (a, r) => {
    const inc4 = sumQ(r.lines.filter(l => srcOk(l) && typeof l.bucket === 'number' && l.bucket < 4)), due = sumQ(r.lines.filter(l => l.due && srcOk(l)));
    a.n++; a.tot += r.tot; a.ams3 += r.ams3 > 0 ? r.ams3 : 0; a.inc4 += inc4; a.due += due;
    if(r.risk === 'OOS ≤2 tuần') a.o2++; if(r.risk === 'OOS trong 8 tuần') a.o8++; if(r.oosWk !== null && r.oosWk < 8) a.lost += r.lost;
    if(r.tot > 0 && r.amz <= 0) a.ds++; if(r.moc3 != null && r.moc3 > 6) a.high++; };
  const blank = pic => ({pic, n: 0, tot: 0, ams3: 0, inc4: 0, due: 0, o2: 0, o8: 0, lost: 0, ds: 0, high: 0});
  const byPic = new Map(), all = blank('Tổng team');
  IV.rows.filter(r => inScope(r, 'pic')).forEach(r => { if(!byPic.has(r.pic)) byPic.set(r.pic, blank(r.pic)); add(byPic.get(r.pic), r); add(all, r); });
  const pics = [...byPic.values()].sort((a, b) => (b.o2 * 1e6 + b.o8 * 1e3 + b.ds * 10) - (a.o2 * 1e6 + a.o8 * 1e3 + a.ds * 10) || a.pic.localeCompare(b.pic));
  const cnt = (v, c) => v ? `<b style="color:var(--${c})">${fi(v)}</b>` : '<span class="iv-z">—</span>';
  // Units có thể mất: white → red by size, relative to the largest PIC (total row not shaded)
  const maxLost = Math.max(0, ...pics.map(a => a.lost));
  const lostCell = (v, total) => `<td class="num"${!total && v > 0 && maxLost > 0 ? heat(v / maxLost, SC_LOST) : ''}>${v ? fi(v) : '<span class="iv-z">—</span>'}</td>`;
  const row = (a, total) => {
    return `<tr data-pic="${total ? '' : h.esc(a.pic)}" class="${total ? 'iv-tot' : ''}${!total && IV.pic === a.pic ? ' sel' : ''}">
      <td>${total ? '<b>Tổng team</b>' + (IV.pic ? '<span class="vs">bấm để bỏ lọc</span>' : '') : `<b>${h.esc(a.pic)}</b>`}</td><td class="num">${a.n}</td><td class="num">${fi(a.tot)}</td><td class="num">${fi(a.inc4)}</td>
      <td class="num">${cnt(a.o2, 'red')}</td><td class="num">${cnt(a.o8, 'amber')}</td><td class="num">${cnt(a.due, 'red')}</td>
      <td class="num">${a.high || '<span class="iv-z">—</span>'}</td>${lostCell(a.lost, total)}</tr>`; };
  body.innerHTML = pics.length ? pics.map(a => row(a, false)).join('') + row(all, true) : '<tr><td colspan="9" style="padding:14px;color:var(--muted)">Chưa có dữ liệu.</td></tr>';
  body.querySelectorAll('tr[data-pic]').forEach(t => t.onclick = () => setPic(!t.dataset.pic || IV.pic === t.dataset.pic ? '' : t.dataset.pic));
}

// ---------------------------------------------------------------- 4) Phân tích hàng trễ (collapsed by default)
function paintLate(lines){
  const h = H(); if(!IV.data) return;
  lines = lines || scopeLines();
  const sum = (a, f) => a.reduce((t, x) => t + (f(x) || 0), 0);
  const lay = x => h.lay(Object.assign({margin: {l: 52, r: 12, t: 6, b: 50}, barmode: 'stack', hovermode: 'x unified', legend: {orientation: 'h', y: -0.22, x: 0, font: {size: 10.5}}}, x));
  const byPl = new Map(); lines.forEach(l => { if(l.on_time_status !== 'delay vs expected' && l.on_time_status !== 'delay vs current') return; const a = byPl.get(l.pl) || {d: 0, o: 0, po: new Set(), slip: 0}; if(l.on_time_status === 'delay vs current') a.o += l.qty; else a.d += l.qty; a.po.add(l.sku); a.slip = Math.max(a.slip, l.slip || 0, l.overdue); byPl.set(l.pl, a); });
  const pl = [...byPl.entries()].sort((a, b) => (a[1].d + a[1].o) - (b[1].d + b[1].o)).slice(-12);
  const mx = Math.max(1, ...pl.map(p => p[1].d + p[1].o)), lbl = v => v >= mx * 0.07 ? fi(v) : '';
  const tot = pl.map(p => p[1].d + p[1].o);
  if(pl.length) h.draw('ivPlDelay', [
    {type: 'bar', orientation: 'h', y: pl.map(p => p[0]), x: pl.map(p => p[1].d), name: 'ETA lùi', marker: {color: C.warn, line: {color: '#fff', width: 1}}, text: pl.map(p => lbl(p[1].d)), textposition: 'inside', insidetextanchor: 'middle', textfont: {size: 10},
      customdata: pl.map(p => [p[1].po.size, p[1].slip, p[1].o]), hovertemplate: '<b>%{y}</b><br>ETA lùi: %{x:,.0f} u<br>Quá ETA: %{customdata[2]:,.0f} u<br>%{customdata[0]} SKU · trễ tối đa %{customdata[1]} ngày<extra></extra>'},
    {type: 'bar', orientation: 'h', y: pl.map(p => p[0]), x: pl.map(p => p[1].o), name: 'Quá ETA', marker: {color: C.amzO, line: {color: '#fff', width: 1}}, text: pl.map(p => lbl(p[1].o)), textposition: 'inside', insidetextanchor: 'middle', textfont: {size: 10},
      customdata: pl.map(p => [p[1].po.size, p[1].slip, p[1].d]), hovertemplate: '<b>%{y}</b><br>Quá ETA: %{x:,.0f} u<br>ETA lùi: %{customdata[2]:,.0f} u<br>%{customdata[0]} SKU · trễ tối đa %{customdata[1]} ngày<extra></extra>'},
    {type: 'scatter', mode: 'text', y: pl.map(p => p[0]), x: tot, text: tot.map(v => '  ' + fi(v)), textposition: 'middle right', textfont: {size: 10, color: '#1B2733'}, hoverinfo: 'skip', showlegend: false, cliponaxis: false},
  ], lay({margin: {l: 160, r: 50, t: 6, b: 40}, hovermode: 'closest', bargap: .3, legend: {orientation: 'h', y: -0.12, x: 0, font: {size: 10.5}, traceorder: 'normal'},
    yaxis: h.ax({automargin: false, tickfont: {size: 10.5}}), xaxis: h.ax({tickformat: ',.0f'})}));
  else document.getElementById('ivPlDelay').innerHTML = '<div class="hint" style="padding:20px">Không có hàng trễ trong phạm vi đang lọc.</div>';
  const bins = [[-999, 0, '≤0'], [1, 7, '1–7'], [8, 14, '8–14'], [15, 30, '15–30'], [31, 60, '31–60'], [61, 9999, '>60']];
  const wS = lines.filter(l => l.slip != null);
  h.draw('ivSlip', ['AMZ', 'Y4A'].filter(s => !IV.src || s === IV.src).map(src => ({type: 'bar', name: src === 'AMZ' ? 'Về kho Amazon' : 'Về kho Y4A', x: bins.map(b => b[2] + ' ngày'), marker: {color: src === 'AMZ' ? C.amz : C.y4a},
    y: bins.map(b => sum(wS.filter(l => l.source === src && l.slip >= b[0] && l.slip <= b[1]), l => l.qty)), hovertemplate: '%{x}: %{y:,.0f} u<extra></extra>'})), lay({barmode: 'group', yaxis: h.ax({tickformat: ',.0f'})}));
  setTimeout(() => ['ivPlDelay', 'ivSlip'].forEach(id => { const g = document.getElementById(id); try { if(g && g._fullLayout) Plotly.Plots.resize(g); } catch(_){ } }), 30);
}

// ---------------------------------------------------------------- export + AI
function exportXlsx(){
  if(!window.XLSX) return ttWithXLSX(exportXlsx);   // SheetJS loads on first use (dash-shell.js)
  if(typeof XLSX === 'undefined') return;
  const rows = filtered(), wb = XLSX.utils.book_new(), yr = IV.daily ? IV.daily.year : (IV.logDate || iso(new Date())).slice(0, 4);
  rows.forEach(r => { if(r.inc4 == null) r.inc4 = sumQ(r.lines.filter(l => srcOk(l) && typeof l.bucket === 'number' && l.bucket < 4)); });
  const n1 = v => v == null || !isFinite(v) ? '' : +v.toFixed(1);
  const a = rows.map(r => ({'PIC': r.pic, 'Main PL': r.pl, 'Old Product Line': r.subPl, 'SKU': r.sku, 'Product': r.name, 'Lifecycle': r.lifecycle,
    'SALABLE AMZ+Y4A': r.tot, 'SALABLE Y4A': r.y4a, 'SALABLE AMZ (on-hand)': r.amz, 'AMZ in-transit': r.amzIt, 'AMZ in-transit not in incoming': r.amzItNew, 'SALABLE AMZ source': r.amzSrc === 'asin' ? 'AMZ sellable inv details' : 'Sellable INV',
    'Incoming 4W': r.inc4, ['MOC ' + yr]: n1(r.moc26), ['AMS ' + yr]: n1(r.ams26), 'MOC 3M': n1(r.moc3), 'AMS 3M': n1(r.ams3), 'MTD Sale': r.mtd == null ? '' : r.mtd,
    ['AMS ' + yr + ' note']: r.a26 ? (r.a26.since ? `SKU mới, tính từ ${r.a26.since} · ` : '') + (r.a26.note || `loại ${r.a26.nOos} ngày nghi OOS / ${r.a26.nData} ngày có dữ liệu`) : '', 'AMS 3M note': r.a3 ? (r.a3.since ? `SKU mới, tính từ ${r.a3.since} · ` : '') + (r.a3.note || `loại ${r.a3.nOos} ngày nghi OOS / ${r.a3.nData} ngày có dữ liệu`) : '',
    'Flag': r.flags.map(f => f.t).join(' · '),
    'Sales / week (4w)': n1(r.act4), 'Forecast / week (4w)': n1(r.fc4), 'Model': r.model, 'Backtest accuracy': r.acc == null ? '' : +r.acc.toFixed(3), 'Backtest WAPE': r.wape == null ? '' : +r.wape.toFixed(3), 'Backtest MAPE': r.mape == null ? '' : +r.mape.toFixed(3), 'Backtest bias': r.bias == null ? '' : +r.bias.toFixed(3),
    'WOC AMZ': n1(r.woc), 'WOC total': n1(r.wocT), 'OOS week (AMZ+Y4A)': r.oosWk === null ? '' : IV.weeks[r.oosWk], 'Lost units (16w)': Math.round(r.lost), 'OOS week (AMZ only)': r.oosWkAmz === null ? '' : IV.weeks[r.oosWkAmz], 'Lost units AMZ only (16w)': Math.round(r.lostAmz),
    'Incoming AMZ': r.incAmzTot, 'Incoming Y4A': r.incY4aTot, 'Units ETA slipped': r.delayQty, 'Max slip days': r.maxSlip, 'Units past ETA': r.overdueQty, 'Risk': r.risk, 'Suggestion': r.why.join(' · '),
    ...Object.fromEntries(IV.weeks.map((w, i) => ['Proj AMZ ' + w, r.fcW ? Math.round(r.pA.p[i]) : '']))}));
  const b = scopeLines(rows).map(l => ({'Source': l.source, 'Channel / WH': l.channel, 'PIC': l.pic, 'Main PL': l.pl, 'SKU': l.sku, 'ASIN': l.asin, 'PO': l.po_name, 'Container': l.container_number, 'Qty': l.qty,
    'Stage': l.physical_status, 'Delay Status': l.on_time_status, 'Ordered': l.ordered_date, 'Expected ship': l.expected_ship_date, 'Actual ship': l.actual_ship_date, 'ETA POD': l.eta_pod,
    'Original ETA': l.eta_salable_original, 'Current ETA': l.eta_salable_date, 'Delay Days': l.slip, 'ETA due, still incoming': l.due ? 'yes' : '', 'Days past ETA': l.overdue || '',
    'Chart week': typeof l.bucket === 'number' ? IV.weeks[l.bucket] : l.bucket === 'due' ? 'ETA đã đến hạn' : 'Sau ' + HZN + ' tuần', 'ETA used (projection)': l.eta}));
  if(a.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(a), 'SKU tracking');
  if(b.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(b), 'Incoming PO lines');
  if(wb.SheetNames.length) XLSX.writeFile(wb, `Yes4All_Inventory_Tracking_${IV.country}_${IV.logDate}.xlsx`);
}
async function askAi(force){
  const h = H(), out = document.getElementById('ivAiOut'), rows = filtered();
  const pick = rows.filter(r => r.riskRank <= 4 || r.risk === 'Tồn cao' || r.flagRank < 40).sort((a, b) => a.flagRank - b.flagRank || a.riskRank - b.riskRank).slice(0, 40);
  const context = {
    market: IV.country, file_date: IV.logDate, sales_through: IV.daily ? IV.daily.maxDate : null, eta_mode: IV.etaMode === 'safe' ? 'ETA + độ trễ trung bình theo trạng thái' : 'ETA trong file',
    definitions: {AMZ: 'hàng về kho Amazon (AVC), không kéo sớm được', Y4A: 'hàng về kho Y4A, có thể request kéo về sớm', 'delay vs expected': 'ETA hiện tại lùi so với ETA ban đầu', 'delay vs current': 'đã quá ETA mà chưa thành sellable',
      ams: 'units/tháng, loại ngày nghi OOS (< 15% median)', moc: 'tháng tồn = SALABLE AMZ+Y4A / AMS', inc_4w: 'lô chưa đến hạn về trong 4 tuần tới', oos_week: 'tuần tổng tồn AMZ + Y4A (cộng hàng về cả 2 kho) không đủ forecast', oos_week_amz_only: 'tuần riêng kho Amazon hết nếu không book DS từ Y4A'},
    kpis: document.getElementById('ivKpis').innerText.replace(/\n+/g, ' | '),
    skus: pick.map(r => ({sku: r.sku, name: r.name.slice(0, 60), pl: r.pl, pic: r.pic, inv_amz: r.amz, inv_y4a: r.y4a, inc_4w: r.inc4, ams_3m: r.ams3 == null ? null : +r.ams3.toFixed(1), moc_3m: r.moc3 == null ? null : +r.moc3.toFixed(1), mtd: r.mtd,
      fc_wk: r.fc4 == null ? null : +r.fc4.toFixed(1), oos_week: r.oosWk === null ? null : IV.weeks[r.oosWk], oos_week_amz_only: r.oosWkAmz === null ? null : IV.weeks[r.oosWkAmz], lost_units_16w: Math.round(r.lost),
      next_amz: r.nA ? {eta: r.nA.eta, qty: r.nA.qty, status: r.nA.on_time_status} : null, next_y4a: r.nY ? {eta: r.nY.eta, qty: r.nY.qty, container: r.nY.container_number} : null,
      units_slipped: r.delayQty, max_slip_days: r.maxSlip, units_past_eta: r.overdueQty, risk: r.risk, flags: r.flags.map(f => f.t)})),
  };
  const question = `Bạn là chuyên gia supply chain + Amazon Vendor (AVC) của Yes4All. Dựa trên dữ liệu tồn kho, incoming, AMS/MOC và forecast dưới đây (ETA của nhà máy/forwarder thường bị trễ), hãy:
1) Liệt kê tối đa 8 hành động ưu tiên: SKU nào cần kéo hàng Y4A về sớm / đẩy tồn Y4A sang Amazon, PO/lô nào đã đến hạn mà chưa về cần follow-up gấp, SKU nào nên giảm ads/promo để giữ tồn, SKU nào tồn cao cần đẩy bán hoặc dời hàng về.
2) Nêu rủi ro trễ hàng theo product line và ước tính units có thể mất.
Trích số cụ thể (SKU, ngày, units). Trả lời tiếng Việt, gạch đầu dòng, ghi mức ưu tiên Cao/Trung bình/Thấp.`;
  out.hidden = false; out.textContent = 'Đang hỏi AI…';
  try {
    let hsh = 0; const t = JSON.stringify(context); for(let i = 0; i < t.length; i++) hsh = (hsh * 31 + t.charCodeAt(i)) | 0;
    const {data, error} = await sb.functions.invoke('ai-recommend', {body: {scope: 'inventory', scope_key: IV.country + ' · ' + IV.logDate + ' #' + (hsh >>> 0).toString(36), as_of: IV.logDate, question, context, force: !!force}});
    if(error){ let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch(_){} throw new Error(m); }
    if(data && data.error) throw new Error(data.error);
    out.innerHTML = `<div style="font-size:10.5px;color:var(--muted);margin-bottom:6px">${data.cached ? 'Kết quả đã lưu' : 'Mới tạo'} · ${h.esc(data.model || '')} <button class="btn small" type="button" id="ivAiRe">Hỏi lại</button></div>` + h.esc(data.answer);
    document.getElementById('ivAiRe').onclick = () => askAi(true);
  } catch(e){
    out.innerHTML = `<b>Chưa gọi được AI:</b> ${h.esc(e.message || e)}<br><span style="color:var(--muted)">Cần Edge Function <code>ai-recommend</code> và secret <code>ANTHROPIC_API_KEY</code> (xem README). Cột "Flag" theo rule vẫn chạy bình thường.</span>`;
  }
}

// ---------------------------------------------------------------- Lịch sử tồn kho (snapshot mỗi ngày)
// Table inventory_daily (supabase_inventory_daily.sql): one row per team SKU per capture day (Vietnam time) holding
// what the tracker file said at the last load of that day, so a source that jumps or stops updating can be traced.
// Until that file is run, inventory_snapshot is read instead (stock only, keyed by the file's as-of date).
// Chart or table (like Incoming theo tuần), SKUs of the tab's filters, one column per day:
//   Tổng AMZ / Y4A   lines of AMZ / Y4A stock, AMZ in-transit, incoming (table: one row each)
//   Main PL / SKU    stacked columns of the picked stock per group, 7 largest + Khác (table: every group, one row each)
// Days whose numbers jump or whose sheet did not update are marked. Loaded only when the section comes near the screen.
const SN = {range: 30, data: null, loading: null, err: '', errRange: 0, gen: 0, watch: false, near: false, split: '', metric: 'tot', view: 'chart'};
const SN_METRIC = {tot: 'Tồn AMZ + Y4A', amz: 'Tồn AMZ', y4a: 'Tồn Y4A'};
const SN_COLS = 'capture_date,sku,salable_amz,salable_y4a,amz_in_transit,incoming_amz,incoming_y4a,in_file,amz_as_of,y4a_as_of,inc_amz_as_of,inc_y4a_as_of,loads,loaded_at,backfill';
const SN_JUMP = .4;    // a total that moves by 40% or more of the day before
const SN_MIN = 20;     // table cells: a change of at least 20 u and 40% is coloured
const vnToday = () => iso(new Date(Date.now() + 7 * 3600e3));
const num = v => v == null || v === '' ? null : +v;
const sgn = v => v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(Math.round(v)).toLocaleString('en-US');
// split: what was clicked, else the rule of Incoming theo tuần (autoMode): SKU once one Main PL is picked (or an Old PL
// that sits in one Main PL), else Main PL
const snapSplit = () => SN.split || (IV.pl || (IV.spl && new Set(IV.rows.filter(r => splOf(r) === IV.spl && (!IV.pic || r.pic === IV.pic)).map(r => r.pl)).size === 1) ? 'sku' : 'pl');
const snapScope = () => filtered().map(r => r.sku);

// read the range once the section is near the screen; a longer range than the one held reads again
// (an error stops it for that range and shorter ones until ↻ Tải lại; a ↻ Tải lại during a read drops that read)
function snapEnsure(){
  if(SN.loading || (SN.err && SN.range <= SN.errRange) || (SN.data && SN.data.from <= addD(vnToday(), -SN.range))) return;
  const g = SN.gen, r = SN.range;
  SN.loading = snapLoad(r).then(D => { if(g === SN.gen){ SN.data = D; SN.err = ''; SN.errRange = 0; } },
      e => { if(g === SN.gen){ console.warn('inventory_daily', e); SN.err = String(e && e.message || e); SN.errRange = r; } })
    .then(() => { if(g !== SN.gen) return; SN.loading = null; snapPaint(); });
}
async function snapLoad(days){
  const h = H(), from = addD(vnToday(), -days);
  let rows, src = 'daily';
  try { rows = await h.selectAll('inventory_daily', q => q.gte('capture_date', from).order('capture_date', {ascending: true}).order('sku', {ascending: true}), SN_COLS); }
  catch(e){
    if(!h.missingSchema(e)) throw e;
    src = 'legacy';
    rows = (await h.selectAll('inventory_snapshot', q => q.gte('snapshot_date', from).order('snapshot_date', {ascending: true}).order('sku', {ascending: true}), 'snapshot_date,sku,salable_amz,salable_y4a'))
      .map(r => ({capture_date: r.snapshot_date, sku: r.sku, salable_amz: r.salable_amz, salable_y4a: r.salable_y4a, in_file: true, backfill: true}));
  }
  const by = new Map(), meta = new Map();
  rows.forEach(r => {
    const d = String(r.capture_date).slice(0, 10);
    if(!by.has(d)){ by.set(d, new Map()); meta.set(d, {amzAt: null, y4aAt: null, iaAt: null, iyAt: null, loads: 0, at: null, bf: false}); }
    by.get(d).set(r.sku, {amz: num(r.salable_amz) || 0, y4a: num(r.salable_y4a) || 0, it: num(r.amz_in_transit), ia: num(r.incoming_amz), iy: num(r.incoming_y4a), inFile: r.in_file !== false});
    const m = meta.get(d), mx = (a, b) => b && (!a || b > a) ? String(b).slice(0, 10) : a;
    m.amzAt = mx(m.amzAt, r.amz_as_of); m.y4aAt = mx(m.y4aAt, r.y4a_as_of); m.iaAt = mx(m.iaAt, r.inc_amz_as_of); m.iyAt = mx(m.iyAt, r.inc_y4a_as_of);
    m.loads = Math.max(m.loads, +r.loads || 0); if(r.loaded_at && (!m.at || r.loaded_at > m.at)) m.at = r.loaded_at; if(r.backfill) m.bf = true;
  });
  const have = [...by.keys()].sort();
  return {from, src, by, meta, have, firstLive: have.find(d => !meta.get(d).bf) || null};
}
function snapDays(D){
  const last = D.have[D.have.length - 1]; if(!last) return [];
  const out = []; for(let d = addD(last, -(SN.range - 1)); d <= last; d = addD(d, 1)) out.push(d);
  return out;
}
// totals per day of the scope; null = no capture that day
function snapTotals(D, skus, days){
  return days.map(d => {
    const m = D.by.get(d); if(!m) return null;
    const t = {d, amz: 0, y4a: 0, it: null, inc: null, ia: null, iy: null, meta: D.meta.get(d)};
    skus.forEach(k => { const r = m.get(k); if(!r) return; t.amz += r.amz; t.y4a += r.y4a;
      if(r.it != null) t.it = (t.it || 0) + r.it;
      if(r.ia != null) t.ia = (t.ia || 0) + r.ia;
      if(r.iy != null) t.iy = (t.iy || 0) + r.iy; });
    t.tot = t.amz + t.y4a;
    t.inc = t.ia == null && t.iy == null ? null : (t.ia || 0) + (t.iy || 0);
    return t;
  });
}
function snapCalc(D, skus){
  const days = snapDays(D), T = snapTotals(D, skus, days), before = D.have.filter(d => d < days[0]).pop();
  return {days, T, F: snapFlags(T, skus.length >= 5, before ? snapTotals(D, skus, [before])[0] : null)};
}
// what moved between two captures without being a source change: arrivals into a warehouse (its incoming, and for
// AMZ the VC in-transit, fell by as much) and Y4A stock shipped to Amazon (AMZ in-transit / incoming / stock rose)
const grew = (p, t, k) => t[k] != null && p[k] != null ? Math.max(0, t[k] - p[k]) : 0;
const fell = (p, t, k) => t[k] != null && p[k] != null ? Math.max(0, p[k] - t[k]) : 0;
const arrived = (p, t, k) => k === 'amz' ? fell(p, t, 'ia') + fell(p, t, 'it') : fell(p, t, 'iy');
const toAmz = (p, t) => grew(p, t, 'it') + grew(p, t, 'ia') + grew(p, t, 'amz');
// why a day is marked, from the totals of the scope against the previous day with a capture (p0: the one before the range)
function snapFlags(T, many, p0){
  let p = p0 || null;
  return T.map(t => {
    if(!t) return null;
    const f = {jump: [], stale: []};
    if(p){
      [['amz', 'Tồn AMZ'], ['y4a', 'Tồn Y4A']].forEach(([k, lbl]) => {
        const a = p[k], b = t[k], dlt = b - a;
        if(Math.max(a, b) < 50 || (a > 0 && Math.abs(dlt) < SN_JUMP * a)) return;   // ≥ 40% of the day before (or up from 0)
        if(dlt > 0 && arrived(p, t, k) >= .5 * dlt) return;
        if(k === 'y4a' && dlt < 0 && toAmz(p, t) >= .5 * -dlt) return;
        f.jump.push(`${lbl} ${sgn(dlt)} (${fi(a)} → ${fi(b)}${a > 0 ? `, ${dlt > 0 ? '+' : '−'}${Math.round(Math.abs(dlt) / a * 100)}%` : ''})`);
      });
    }
    const m = t.meta;
    [['amzAt', 'Tồn AMZ'], ['y4aAt', 'Tồn Y4A']].forEach(([k, lbl]) => {
      if(m[k]){ const age = daysBetween(m[k], t.d); if(age >= 2) f.stale.push(`${lbl}: file as-of ${md(m[k])} (cũ ${age} ngày)`); }
      // rebuilt days have no as-of date: Amazon sells every day, so an AMZ total of 5+ SKUs equal to the day before means the
      // sheet was not refreshed (Y4A stock often stays the same for days, so it is not checked this way)
      else if(k === 'amzAt' && many && p && m.bf && p.amz > 0 && p.amz === t.amz) f.stale.push(`${lbl} giữ nguyên so với ${md(p.d)}`);
    });
    p = t;
    return f.jump.length || f.stale.length ? f : null;
  });
}
// the picked stock per group (Main PL or SKU) per day, largest over the range first (a group the source dropped to 0 stays
// near the top); null = no capture that day
function snapGroupRows(D, skus, days, mode, metric){
  const info = new Map(IV.rows.map(r => [r.sku, r])), key = k => mode === 'sku' ? k : ((info.get(k) || {}).pl || '(Chưa có Main PL)');
  const v = r => metric === 'amz' ? r.amz : metric === 'y4a' ? r.y4a : r.amz + r.y4a;
  const per = new Map(), has = days.map(d => D.by.has(d));
  days.forEach((d, i) => { const m = D.by.get(d); if(!m) return;
    skus.forEach(k => { const r = m.get(k); if(!r) return; const g = key(k);
      if(!per.has(g)) per.set(g, days.map(() => null));
      per.get(g)[i] = (per.get(g)[i] || 0) + v(r); }); });
  const lastOf = a => { for(let i = a.length - 1; i >= 0; i--) if(a[i] != null) return a[i]; return 0; };
  const sum = a => a.reduce((t, x) => t + (x || 0), 0);
  return [...per.entries()].map(([g, a]) => ({g, y: a.map((x, i) => has[i] ? x || 0 : null)}))
    .sort((a, b) => sum(b.y) - sum(a.y) || lastOf(b.y) - lastOf(a.y) || String(a.g).localeCompare(String(b.g)));
}
// chart series: the 7 largest groups + Khác; colours read from the Incoming chart's memo without writing into it
function snapGroups(D, skus, days, mode, metric){
  const ranked = snapGroupRows(D, skus, days, mode, metric);
  const top = ranked.length > CAT.length ? ranked.slice(0, CAT.length - 1) : ranked, rest = ranked.slice(top.length);
  const cmap = colorsFor(top.map(x => x.g), new Map(IV.memo[mode]));
  const out = top.map(x => ({g: x.g, name: x.g, color: cmap.get(x.g), y: x.y}));
  if(rest.length) out.push({g: OTHER, name: `${OTHER} (${rest.length} ${mode === 'sku' ? 'SKU' : 'Main PL'})`, color: C.other,
    y: days.map((d, i) => rest.reduce((t, x) => x.y[i] == null ? t : (t || 0) + x.y[i], null))});
  return out;
}

function snapPaint(){
  const host = document.getElementById('ivSnap'); if(!host || !IV.data) return;
  if(!SN.watch){
    SN.watch = true;
    if(typeof IntersectionObserver === 'undefined') SN.near = true;
    else { const io = new IntersectionObserver(es => { if(es.some(x => x.isIntersecting)){ io.disconnect(); SN.near = true; snapEnsure(); } }, {rootMargin: '600px 0px'}); io.observe(host); }
  }
  if(SN.near) snapEnsure();
  const h = H(), $ = s => host.querySelector(s);
  host.querySelectorAll('#ivsRange .cv-btn').forEach(b => b.classList.toggle('active', +b.dataset.r === SN.range));
  host.querySelectorAll('#ivsView .iv-seg-btn').forEach(b => { const on = b.dataset.v === SN.view; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
  // a new Main PL / Old PL filter goes back to the automatic split, as on Incoming theo tuần
  const plKey = IV.pl + '|' + IV.spl; if(SN.plKey !== undefined && SN.plKey !== plKey) SN.split = ''; SN.plKey = plKey;
  const split = snapSplit(), stack = split !== 'total', mk = SN.metric, table = SN.view === 'table';
  host.querySelectorAll('#ivsSplit .cv-btn').forEach(b => { const on = b.dataset.v === split; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
  host.querySelectorAll('#ivsMetric .cv-btn').forEach(b => { const on = b.dataset.m === mk; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
  $('#ivsMetric').style.display = $('#ivsMetricLbl').style.display = stack ? '' : 'none';
  $('#ivsChart').style.display = table ? 'none' : ''; $('#ivsGridWrap').hidden = !table;
  const D = SN.data;
  const empty = msg => { $('#ivsSum').innerHTML = ''; $('#ivsSrc').innerHTML = msg; $('#ivsChart').innerHTML = ''; $('#ivsGrid').innerHTML = ''; };
  if(!D) return empty(SN.err ? `Không tải được lịch sử tồn kho: ${h.esc(SN.err)}` : 'Đang tải lịch sử tồn kho…');
  const skus = snapScope(), {days, T, F} = snapCalc(D, skus);
  const have = days.filter((d, i) => T[i]);
  if(!have.length) return empty('Chưa có snapshot nào trong khoảng này.');
  const last = T[days.indexOf(have[have.length - 1])], lm = last.meta;
  // source line
  const when = lm.at ? (d => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)(new Date(lm.at)) : '';
  $('#ivsSrc').innerHTML = D.src === 'legacy'
    ? 'Đang đọc <b>inventory_snapshot</b> (chưa chạy <b>supabase_inventory_daily.sql</b>): chỉ có tồn AMZ / Y4A, mỗi ngày là lần tải cuối theo ngày as-of của file.'
    : `Mỗi lần tải file (~5 lần/ngày) ghi lại số của từng SKU; mỗi ngày giữ lần tải cuối (giờ VN).${when ? ` Lần tải cuối: <b>${when}</b>${lm.loads > 1 ? ` (${lm.loads} lần hôm ${md(last.d)})` : ''}.` : ''}` +
      (D.firstLive && D.firstLive > days[0] ? ` Trước ${md(D.firstLive)} là số dựng lại từ inventory_snapshot + incoming_eta_log (không có in-transit; incoming có thể hơi cao).` : '');
  if(D.from > addD(vnToday(), -SN.range)) $('#ivsSrc').innerHTML += SN.loading ? ' <b class="ivs-warn">Đang tải thêm ngày cũ hơn…</b>'
    : SN.err ? ` <b class="ivs-warn">Không tải được ngày cũ hơn: ${h.esc(SN.err)} · bấm ↻ Tải lại.</b>` : '';
  // badges
  const nJump = F.filter(f => f && f.jump.length).length, gaps = days.filter((d, i) => !T[i] && d > D.have[0]);
  const nGapLive = D.src === 'daily' && D.firstLive ? gaps.filter(d => d >= D.firstLive).length : 0, nGapOld = gaps.length - nGapLive;
  const staleNow = F[days.indexOf(last.d)] ? F[days.indexOf(last.d)].stale : [];
  $('#ivsSum').innerHTML = (nJump ? `<span class="badge red">${nJump} ngày số nhảy mạnh</span>` : '<span class="badge green">Không có ngày nhảy mạnh</span>') +
    staleNow.map(s => `<span class="badge gray" title="${h.esc(s)}">${h.esc(s.replace(/^Tồn /, ''))}</span>`).join('') +
    (nGapLive ? `<span class="badge amber" title="Ngày không có lần tải file nào">${nGapLive} ngày không có lần tải</span>` : '') +
    (nGapOld ? `<span class="badge gray" title="Ngày trước khi lưu mỗi ngày mà bảng cũ inventory_snapshot không có số (file không đổi ngày as-of hoặc không tải)">${nGapOld} ngày không có snapshot</span>` : '');
  // marks of a day for the stock on screen: on AMZ / Y4A alone, only that warehouse's
  const lbl = mk === 'amz' ? 'Tồn AMZ' : mk === 'y4a' ? 'Tồn Y4A' : '';
  const mine = a => !stack || !lbl ? a : a.filter(s => s.startsWith(lbl));
  const FM = F.map(f => f && {jump: mine(f.jump), stale: mine(f.stale)});
  if(table) return snapTable(D, skus, days, T, FM, split, mk);
  // chart
  const X = days, val = k => T.map(t => t ? t[k] : null);
  const delta = k => T.map((t, i) => { if(!t) return ''; let j = i - 1; while(j >= 0 && !T[j]) j--; return j < 0 || T[j][k] == null || t[k] == null ? '' : `(${sgn(t[k] - T[j][k])})`; });
  const line = (k, name, color, extra) => Object.assign({type: 'scatter', mode: 'lines+markers', name, x: X, y: val(k), customdata: delta(k), connectgaps: false, texttemplate: '',
    line: {color, width: 2, shape: 'linear'}, marker: {color, size: 4}, hovertemplate: `${name}: <b>%{y:,.0f}</b> %{customdata}<extra></extra>`}, extra || {});
  let tr, G = [];
  if(stack){
    G = snapGroups(D, skus, days, split, mk);
    const dl = y => y.map((v, i) => { if(v == null) return ''; let j = i - 1; while(j >= 0 && y[j] == null) j--; return j < 0 ? '' : `(${sgn(v - y[j])})`; });
    tr = G.map(s => ({type: 'bar', name: s.name, x: X, y: s.y, customdata: dl(s.y), marker: {color: s.color, line: {width: 0}}, texttemplate: '', textposition: 'none',
      hovertemplate: '%{fullData.name}: <b>%{y:,.0f}</b> %{customdata}<extra></extra>'}));
    tr.push(line(mk, SN_METRIC[mk] + ' (tổng)', C.stock, {mode: 'markers', marker: {color: 'rgba(0,0,0,0)', size: 1}, showlegend: false}));   // the total in the hover
  } else {
    tr = [
      line('tot', 'Tồn AMZ + Y4A', C.stock, {line: {color: C.stock, width: 3}, marker: {color: C.stock, size: 5}}),
      line('amz', 'Tồn AMZ', C.amz),
      line('y4a', 'Tồn Y4A', C.y4a)];
    if(T.some(t => t && t.it != null)) tr.push(line('it', 'AMZ in-transit', C.amz, {line: {color: C.amz, width: 1.5, dash: 'dot'}, marker: {color: C.amz, size: 3}}));
    if(T.some(t => t && t.inc != null)) tr.push(line('inc', 'Incoming đang mở', C.fc, {line: {color: C.fc, width: 1.5, dash: 'dash'}, marker: {color: C.fc, size: 3}, visible: 'legendonly'}));
  }
  // marks: on the columns, at the top of the day's stack; on the lines, on the total (jump) / the stale warehouse
  const jx = [], jy = [], jt = [], sx = [], sy = [], st = [];
  FM.forEach((f, i) => { if(!f) return;
    if(f.jump.length){ jx.push(X[i]); jy.push(stack ? T[i][mk] : T[i].tot); jt.push(f.jump.join('<br>')); }
    if(f.stale.length){ sx.push(X[i]); sy.push(stack ? T[i][mk] : f.stale.some(z => z.includes('AMZ')) ? T[i].amz : T[i].y4a); st.push(f.stale.join('<br>')); } });
  if(jx.length) tr.push({type: 'scatter', mode: 'markers', name: 'Số nhảy mạnh', x: jx, y: jy, customdata: jt, marker: {symbol: 'diamond', size: 12, color: C.amzO, line: {color: '#fff', width: 1.5}},
    hovertemplate: '<b>Số nhảy mạnh</b><br>%{customdata}<extra></extra>'});
  if(sx.length) tr.push({type: 'scatter', mode: 'markers', name: 'File chưa cập nhật', x: sx, y: sy, customdata: st, marker: {symbol: 'circle-open', size: 11, color: C.act, line: {width: 2}},
    hovertemplate: '<b>File chưa cập nhật</b><br>%{customdata}<extra></extra>'});
  const g = $('#ivsChart'), li = days.indexOf(last.d);
  g.setAttribute('aria-label', `Tồn kho theo ngày, ${md(days[0])} đến ${md(last.d)}: AMZ + Y4A ${fi(last.tot)} u (AMZ ${fi(last.amz)}, Y4A ${fi(last.y4a)})` +
    (stack ? `; ${SN_METRIC[mk]} chia theo ${split === 'sku' ? 'SKU' : 'Main PL'}: ` + G.map(s => `${s.name} ${fi(s.y[li])}`).join(', ') : '') + (nJump ? `, ${nJump} ngày số nhảy mạnh` : '') +
    '. Bấm nút Bảng để xem số từng ngày.');
  h.draw(g, tr, h.lay({hovermode: 'x unified', barmode: 'stack', bargap: .18, margin: {l: 56, r: 14, t: 10, b: 52}, legend: {orientation: 'h', y: -0.2, x: 0, font: {size: 11}, traceorder: 'normal'},
    xaxis: Object.assign(h.ax(), {type: 'date', tickformat: '%m/%d', hoverformat: '%a %m/%d', range: [addD(days[0], -1) + ' 12:00', last.d + ' 12:00'], fixedrange: true}),
    yaxis: Object.assign(h.ax(), {rangemode: 'tozero', tickformat: ',.0f', fixedrange: true})}));
}

// table view: one row per group (or per measure on Tổng AMZ / Y4A), one column per day, newest on the right (scrolled
// there). A cell that moved ≥ 40% and ≥ 20 u against the day before is red (down) / green (up), with ▼ / ▲.
function snapTable(D, skus, days, T, F, split, mk){
  const h = H(), el = document.getElementById('ivsGrid'), info = new Map(IV.rows.map(r => [r.sku, r]));
  const i0 = Math.max(0, T.findIndex(Boolean));   // no columns before the first snapshot
  days = days.slice(i0); T = T.slice(i0); F = F.slice(i0);
  let rows;
  if(split === 'total'){
    rows = [['tot', 'Tồn AMZ + Y4A'], ['amz', 'Tồn AMZ'], ['y4a', 'Tồn Y4A'], ['it', 'AMZ in-transit'], ['ia', 'Incoming AMZ'], ['iy', 'Incoming Y4A']]
      .filter(([k]) => T.some(t => t && t[k] != null)).map(([k, l]) => ({name: l, y: T.map(t => t ? t[k] : null), total: k === 'tot'}));
  } else {
    rows = [{name: 'Tổng · ' + SN_METRIC[mk], y: T.map(t => t ? t[mk] : null), total: true},
      ...snapGroupRows(D, skus, days, split, mk).map(x => split === 'sku' ? {sku: x.g, name: x.g, pl: (info.get(x.g) || {}).pl || '', nm: (info.get(x.g) || {}).name || '', y: x.y} : {name: x.g, y: x.y})];
  }
  const sku = split === 'sku';
  const head = days.map((d, i) => { const f = F[i], mark = f ? (f.jump.length ? '<span class="ivs-hj" aria-hidden="true">◆</span>' : '') + (f.stale.length ? '<span class="ivs-hs" aria-hidden="true">○</span>' : '') : '';
    const tip = md(d) + (f ? ': ' + [...f.jump, ...f.stale].join(' · ') : '') + (T[i] ? '' : ': không có snapshot');
    return `<th class="num g-wk${f && f.jump.length ? ' ivs-hjump' : ''}${dow(d) === 0 ? ' g-sun' : ''}" title="${h.esc(tip)}">${mark}${dowVi(d)}<br>${md(d)}</th>`; }).join('');
  const cell = (y, i) => {
    const v = y[i]; if(v == null) return `<td class="num ivs-na${dow(days[i]) === 0 ? ' g-sun' : ''}" title="${md(days[i])}: không có snapshot">·</td>`;
    let j = i - 1; while(j >= 0 && y[j] == null) j--;
    const p = j < 0 ? null : y[j], dl = p == null ? 0 : v - p;
    const big = p != null && Math.abs(dl) >= SN_MIN && (p === 0 || Math.abs(dl) >= SN_JUMP * p);
    const tip = md(days[i]) + ': ' + (p == null ? fi(v) : `${fi(p)} → ${fi(v)} (${sgn(dl)})`);
    return `<td class="num${big ? (dl < 0 ? ' ivs-dn' : ' ivs-up') : ''}${dow(days[i]) === 0 ? ' g-sun' : ''}" title="${h.esc(tip)}">${big ? (dl < 0 ? '▼' : '▲') : ''}${fi(v)}</td>`;
  };
  const chg = y => { const a = y.filter(v => v != null); return a.length > 1 ? a[a.length - 1] - a[0] : null; };
  el.innerHTML = `<thead><tr><th class="g-sku">${sku ? 'SKU' : split === 'pl' ? 'Main PL' : 'Chỉ số'}</th>${sku ? '<th class="g-pl">Main PL</th>' : ''}${head}<th class="num g-wk" title="Ngày có số cuối − ngày có số đầu của khoảng đang xem">Đổi từ<br>${md(days[0])}</th></tr></thead><tbody>` +
    rows.map(r => { const c = chg(r.y);
      return `<tr${r.total ? ' class="ivs-tot"' : ''}><td class="g-sku" title="${h.esc(r.sku ? r.sku + ' · ' + r.nm : r.name)}">${r.sku ? `${link(r.sku)} <span class="g-nm">${h.esc(r.nm)}</span>` : h.esc(r.name)}</td>` +
        (sku ? `<td class="g-pl" title="${h.esc(r.pl || '')}">${h.esc(r.pl || '')}</td>` : '') + r.y.map((_, i) => cell(r.y, i)).join('') +
        `<td class="num"><span class="ivs-d ${c < 0 ? 'neg' : c > 0 ? 'pos' : ''}">${sgn(c)}</span></td></tr>`; }).join('') + '</tbody>';
  el.classList.toggle('ivs-gsku', sku);
  const w = document.getElementById('ivsGridWrap').firstElementChild; w.scrollLeft = w.scrollWidth;   // newest days in view
}

// every SKU of the scope, every day of the range, plus the totals per day
function snapExport(){
  if(!window.XLSX) return ttWithXLSX(snapExport);
  const D = SN.data; if(!D) return;
  const skus = snapScope(), {days, T, F} = snapCalc(D, skus), info = new Map(IV.rows.map(r => [r.sku, r]));
  const a = [];
  days.forEach(d => { const m = D.by.get(d); if(!m) return; const me = D.meta.get(d);
    skus.forEach(k => { const r = m.get(k); if(!r) return; const f = info.get(k) || {};
      a.push({'Ngày': d, 'SKU': k, 'Tên': f.name || '', 'Main PL': f.pl || '', 'PIC': f.pic || '', 'Tồn AMZ': r.amz, 'Tồn Y4A': r.y4a, 'AMZ in-transit': r.it, 'Incoming AMZ': r.ia, 'Incoming Y4A': r.iy,
        'Có trong file': r.inFile ? 'x' : '', 'AMZ as-of': me.amzAt || '', 'Y4A as-of': me.y4aAt || '', 'Số lần tải': me.loads, 'Lần tải cuối': me.at || '', 'Dựng lại': me.bf ? 'x' : ''}); }); });
  const b = T.map((t, i) => t && {'Ngày': t.d, 'Tồn AMZ + Y4A': t.tot, 'Tồn AMZ': t.amz, 'Tồn Y4A': t.y4a, 'AMZ in-transit': t.it, 'Incoming đang mở': t.inc,
    'Ghi chú': F[i] ? [...F[i].jump, ...F[i].stale].join('; ') : ''}).filter(Boolean);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(b), 'Tổng theo ngày');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(a), 'Theo SKU');
  XLSX.writeFile(wb, `Yes4All_Inventory_Snapshot_${days[0]}_${days[days.length - 1]}.xlsx`);
}
function snapBind(host){
  host.querySelectorAll('#ivsRange .cv-btn').forEach(b => b.onclick = () => { SN.range = +b.dataset.r; snapPaint(); });
  host.querySelectorAll('#ivsView .iv-seg-btn').forEach(b => b.onclick = () => { SN.view = b.dataset.v; snapPaint(); });
  host.querySelector('#ivsExport').onclick = snapExport;
  host.querySelectorAll('#ivsSplit .cv-btn').forEach(b => b.onclick = () => { SN.split = b.dataset.v; snapPaint(); });
  host.querySelectorAll('#ivsMetric .cv-btn').forEach(b => b.onclick = () => { SN.metric = b.dataset.m; snapPaint(); });
  host.querySelector('#ivReload').addEventListener('click', () => { SN.gen++; SN.loading = null; SN.data = null; SN.err = ''; SN.errRange = 0; });
}
INV._snap = SN;

// styles
if(typeof document !== 'undefined'){
  const css = document.createElement('style');
  css.textContent = `.iv-kpis{grid-template-columns:repeat(6,minmax(0,1fr))}
.iv-filters{margin-bottom:8px}
.iv-filters select{min-width:0;width:140px;text-overflow:ellipsis}
.iv-filters #ivPic{width:150px} .iv-filters #ivPl{width:170px} .iv-filters #ivSpl{width:190px} .iv-filters #ivSku{width:220px} .iv-filters #ivEta{width:170px}
.iv-filters input[type=search]{width:160px;min-width:0}
@media (max-width:760px){.iv-filters select,.iv-filters #ivPic,.iv-filters #ivPl,.iv-filters #ivSpl,.iv-filters #ivSku,.iv-filters #ivEta,.iv-filters input[type=search]{width:100%}}
.iv-filters input[type=search]{border:1px solid var(--line);border-radius:8px;padding:7px 10px;font-size:12.5px;background:#fff;color:var(--ink);font-family:inherit}
.iv-asof{margin:0 0 12px;padding:0 2px}
.iv-hero{border-top:3px solid var(--orange)}
.iv-cache{font-weight:600;color:var(--muted)}
.iv-sec{margin:28px 0 12px;padding:2px 0 2px 12px;border-left:4px solid var(--navy)}
.iv-sec-t{font-size:15px;font-weight:900;color:var(--navy);letter-spacing:.2px}
.iv-sec-d{font-size:11.5px;color:var(--muted);margin-top:2px}
.ivs{border-top:3px solid var(--navy)}
.ivs-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:6px}
.ivs-ctl{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ivs-badges{display:flex;gap:6px;flex-wrap:wrap}
.ivs-src{font-size:12px;color:var(--muted);line-height:1.45;margin:0 0 6px}
.ivs-src b{color:var(--ink)}
.ivs-warn{color:var(--amber)}
.ivs-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:2px 0 4px}
.ivs-lbl{font-size:11px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.3px}
.ivs-lbl:not(:first-child){margin-left:8px}
.ivs-d{font-weight:700;white-space:nowrap}.ivs-d.neg{color:var(--red)}.ivs-d.pos{color:var(--green)}
#ivsGrid{border-collapse:separate;border-spacing:0}
#ivsGrid th{white-space:nowrap;padding:5px 6px;font-size:10px;line-height:1.2;cursor:default;z-index:2}
#ivsGrid td{white-space:nowrap;padding:3px 7px;font-size:11.5px;line-height:1.35}
#ivsGrid .g-wk{min-width:50px;text-align:center}
#ivsGrid td.num{text-align:right;font-variant-numeric:tabular-nums}
#ivsGrid .g-nm{font-size:10.5px;color:var(--muted)}
#ivsGrid .g-sku,#ivsGrid .g-pl{position:sticky;z-index:1;background:var(--card,#fff)}
#ivsGrid thead .g-sku,#ivsGrid thead .g-pl{z-index:3;background:var(--navy)}
#ivsGrid .g-sku{left:0;min-width:170px;max-width:170px;overflow:hidden;text-overflow:ellipsis;box-shadow:2px 0 0 var(--line)}
#ivsGrid.ivs-gsku .g-sku{box-shadow:none}
#ivsGrid .g-pl{left:170px;min-width:130px;max-width:130px;overflow:hidden;text-overflow:ellipsis;box-shadow:2px 0 0 var(--line)}
#ivsGrid td.ivs-dn{background:#FDE8E8;color:var(--red);font-weight:700}
#ivsGrid td.ivs-up{background:#E3F4EC;color:#0B7A50;font-weight:700}
#ivsGrid td.ivs-na{color:#B9C0C8;text-align:center}
#ivsGrid tr.ivs-tot td{font-weight:800;background:#F1F4F8}
#ivsGrid thead th.ivs-hjump{background:#8A2424}
.ivs-hj{color:#FFC2C2;margin-right:2px}.ivs-hs{color:#D5DAE0;margin-right:2px}
#ivsGrid tbody tr:hover td{filter:brightness(.97)}
.iv-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.iv-head h3{font-size:16px}
.iv-title{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.iv-seg{display:inline-flex;border:1px solid var(--navy);border-radius:8px;overflow:hidden;background:#fff}
.iv-seg-btn{display:inline-flex;align-items:center;gap:5px;border:0;background:transparent;color:var(--navy);font:700 11.5px/1 inherit;font-family:inherit;padding:6px 12px;cursor:pointer}
.iv-seg-btn+.iv-seg-btn{border-left:1px solid var(--navy)}
.iv-seg-btn:hover{background:#EEF1F5}
.iv-seg-btn.active{background:var(--navy);color:#fff}
#ivGran .iv-seg-btn{padding:6px 10px}
.iv-dwin{display:inline-flex;align-items:stretch;border:1.5px solid var(--orange);border-radius:8px;overflow:hidden;background:#FFF3EA;box-shadow:0 1px 3px rgba(255,112,0,.18)}
.iv-dwin button{border:0;background:var(--orange);color:#fff;padding:0 12px;cursor:pointer;font-weight:800;font-size:13px;line-height:1;font-family:inherit;display:inline-flex;align-items:center;gap:4px}
.iv-dwin button:hover:not(:disabled){background:var(--orange-dark)}
.iv-dwin button:disabled{background:#F4D9C4;color:#fff;cursor:default}
#ivDwinLbl{min-width:170px;padding:7px 10px;text-align:center;white-space:nowrap;font-weight:800;font-size:12.5px;line-height:1;color:var(--navy)}
.iv-grid .g-sun{border-left:1px dashed #B9C0C8}
.iv-special{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 2px}
.iv-chip{display:inline-flex;align-items:baseline;gap:6px;border:1px solid var(--line);background:#fff;border-radius:20px;padding:5px 12px;font-size:12px;color:var(--ink);font-family:inherit;cursor:pointer}
.iv-chip span{font-size:11px;color:var(--muted)}
.iv-chip.red{border-color:#F0C4C4;background:var(--red-bg)} .iv-chip.red b{color:var(--red)}
.iv-chip.amber{border-color:#E9D8A6;background:var(--amber-bg)} .iv-chip.amber b{color:var(--amber)}
.iv-chip.plain{cursor:default} .iv-chip b{color:var(--navy)}
.iv-chip[disabled]{opacity:.55;cursor:default}
.iv-chip:not([disabled]):not(.plain):hover{filter:brightness(.97)}
#ivTable .vs,#ivLotTable .vs{font-size:10.5px;color:var(--muted);display:block}
#ivTable td.iv-zero{color:var(--red);font-weight:800}
.iv-heat{display:inline-flex;align-items:center;gap:4px;margin:0 2px}
.iv-heat i{display:inline-block;width:14px;height:10px;border-radius:3px;margin-left:6px;border:1px solid rgba(0,0,0,.06)}
#ivTable tr.sel td{background:#FFF3EA}
#ivTable tbody tr:hover td,#ivLotTable tbody tr:hover td{background:#F7F9FC}
.iv-pics-card{padding:12px 16px}
#ivGrid{border-collapse:separate;border-spacing:0}
#ivGrid th{white-space:nowrap;padding:5px 6px;font-size:10px;line-height:1.2}
#ivGrid td{white-space:nowrap;padding:3px 6px;font-size:11.5px;line-height:1.35}
#ivGrid .g-wk{min-width:52px;text-align:center}
#ivGrid td.g-c{text-align:center;font-size:11.5px;cursor:pointer}
#ivGrid td.g-c:empty{cursor:default}
#ivGrid .g-a{color:#2a78d6;font-weight:800}
#ivGrid .g-y{color:#1baf7a;font-weight:800}
#ivGrid .g-a+.g-y{margin-left:5px}
#ivGrid .g-nm{font-size:10.5px;color:var(--muted)}
#ivGrid td.g-dl{background:#FFF6DB}
#ivGrid td.g-od{background:#FDE8E8}
#ivGrid td.g-cdue{background:#FBF8EE}
#ivGrid thead .g-hdue{background:#5A4A12}
#ivGrid .vs{font-size:10.5px;color:var(--muted);display:block}
#ivGrid .g-sku,#ivGrid .g-pl,#ivGrid .g-inv,#ivGrid .g-inv2{position:sticky;z-index:1;background:var(--card,#fff)}
#ivGrid thead th{z-index:2}
#ivGrid thead .g-sku,#ivGrid thead .g-pl,#ivGrid thead .g-inv,#ivGrid thead .g-inv2{z-index:3;background:var(--navy)}
#ivGrid .g-sku{left:0;min-width:170px;max-width:170px;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
#ivGrid .g-pl{left:170px;min-width:130px;max-width:130px;overflow:hidden;text-overflow:ellipsis}
#ivGrid .g-inv{left:300px;min-width:58px}
#ivGrid .g-inv2{left:358px;min-width:58px;box-shadow:2px 0 0 var(--line)}
#ivGrid tbody tr:hover td{filter:brightness(.98)}
#ivGrid tr.sel td.g-sku{background:#FFF3EA}
.iv-pics-head{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:8px}
#ivPicTable td,#ivPicTable th{padding:6px 10px}
#ivPicTable tbody tr{cursor:pointer}
#ivPicTable tbody tr:hover td{background:#F7F9FC}
#ivPicTable tr.sel td{background:#FFF3EA}
#ivPicTable tr.sel td:first-child{box-shadow:inset 3px 0 0 var(--orange)}
#ivPicTable tr.iv-tot td{border-top:2px solid var(--line);background:#F7F9FC}
#ivPicTable .vs{font-size:10.5px;color:var(--muted);display:block;font-weight:400}
#ivPicTable .iv-z{color:#B8BFC8}
.iv-lots-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin:12px 0 6px;font-size:12.5px}
.iv-lotbar{display:flex;gap:8px 12px;flex-wrap:wrap;align-items:end;margin:0 0 8px}
.iv-lotbar label{display:flex;flex-direction:column;gap:3px;font-size:10px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.3px}
.iv-lotbar select,.iv-lotbar input{border:1px solid var(--line);border-radius:8px;padding:6px 9px;font-size:12px;background:#fff;color:var(--ink);font-family:inherit;min-width:130px}
.iv-lotbar input{min-width:210px}
.iv-lotbar input[type=checkbox]{min-width:0;width:auto;padding:0;margin:0}
.iv-lotbar label.iv-ghost-tg{align-self:center;padding-top:14px}
.iv-grp{cursor:pointer}
.iv-dlots{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px;font-size:12.5px}
#ivLotTable td.iv-hist{white-space:normal;min-width:180px}
.iv-def{position:relative;font-size:11.5px;font-weight:700;color:var(--navy);cursor:help;border-bottom:1px dashed var(--navy);white-space:nowrap;outline:none}
.iv-def-pop{display:none;position:absolute;right:0;top:calc(100% + 8px);width:480px;max-width:calc(100vw - 40px);z-index:30;background:#fff;border:1px solid var(--line);border-radius:10px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,40,89,.14);font-weight:400;color:var(--ink);white-space:normal;text-align:left;line-height:1.45;cursor:default}
.iv-def:hover .iv-def-pop,.iv-def:focus .iv-def-pop,.iv-def:focus-within .iv-def-pop{display:block}
.iv-def-pop>b{display:block;color:var(--navy);margin-top:8px;font-size:12px}
.iv-def-pop>b:first-child{margin-top:0}
.iv-def-p{display:block;margin-top:3px;font-size:11.5px}
.iv-ghost-tg{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:700;color:var(--navy);cursor:pointer;white-space:nowrap}
#ivLotTable td{white-space:nowrap}
.iv-late-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}
@media (max-width:1100px){.iv-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.iv-late-grid{grid-template-columns:1fr}}`;
  document.head.appendChild(css);
}
INV._state = IV; INV._load = load; INV._dropOlder = dropOlder; INV._compute = compute;
})();
