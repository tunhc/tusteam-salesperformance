// Dashboard main script, shared by every dashboard page (tracking-target.html, btr-tracking.html, …).
// Moved out of dashboard.html unchanged except for the tab routing: each tab is now its own page.
// =====================================================================
// SUPABASE CONFIG — fill these in from your project (Settings -> API),
// then reload this file in the browser. The anon key is meant to be
// public (protected by Row Level Security) — never put the service_role
// key here or in GitHub.
// =====================================================================
const SUPABASE_URL = 'https://zlksfonvnxqxdumwlysf.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inpsa3Nmb252bnhxeGR1bXdseXNmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU5ODYxOTUsImV4cCI6MjEwMTU2MjE5NX0.3cYQh3YudltZwyeawJPH7Oj8v-Qt48Eqnu2vWARIiio';

function showFatalBanner(msg){
  document.body.innerHTML = `<div style="max-width:640px;margin:80px auto;padding:28px;font-family:Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif;background:#fff;border:1px solid #E4E5E6;border-radius:14px;box-shadow:0 10px 30px rgba(0,40,89,.14)">
    <h2 style="color:#002859;margin-top:0">Dashboard not connected</h2>
    <p style="color:#66707C;font-size:13px;line-height:1.7">${msg}</p>
  </div>`;
}

if(SUPABASE_URL.startsWith('YOUR_') || SUPABASE_ANON_KEY.startsWith('YOUR_')){
  showFatalBanner('Open this file in a text editor and set <b>SUPABASE_URL</b> and <b>SUPABASE_ANON_KEY</b> near the top of the &lt;script&gt; section (found in your Supabase project under Settings &rarr; API), then reload this page.');
  throw new Error('Supabase not configured');
}

// persistSession: the login is kept in this browser (shared with the portal pages) until "Đăng xuất"
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {auth:{persistSession:true, autoRefreshToken:true, storage:window.localStorage}});

let DATA = { asOfDate: null, daysElapsed: 0, daysInMonth: 30 };
let ROWS = [];
let PICS = [];
let SKU_TABLE = [];   // raw skus rows of the last loadMonth, all columns (inactive SKUs included)
// SKUs with lifecycle "Inactived" in the follow-up file: kept in the database,
// left off every tab (loadMonth fills this, v2/v3 exclude their sales too).
let HIDDEN_SKUS = new Set();
// Inactived SKUs that still have a target and must stay on the dashboard (exception list).
const SHOW_INACTIVE_SKUS = new Set(['R9SH']);

function monthLabel(iso){
  const [y,m] = iso.split('-');
  const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return names[+m-1] + '-' + y.slice(2);
}
function daysInMonthOf(iso){
  const [y,m] = iso.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
function addMonthsIso(iso, n){
  const [y,m] = iso.split('-').map(Number);
  const d = new Date(y, m-1+n, 1);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-01';
}
function addDaysIso(iso, n){
  const d = new Date(iso+'T00:00:00');
  d.setDate(d.getDate()+n);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}

// Supabase/PostgREST caps every query at 1000 rows by default. sales_daily
// alone can exceed that within a single month (171 SKUs x 31 days), so any
// query against skus/targets_monthly/sales_daily must page through with
// .range() or rows silently go missing (this bit us: Aug data was short by
// ~150 rows, scattered across several days, until this fix).
//
// Parallel pages (opt-in): a makeQuery that takes `opts` and passes it to
// .select(cols, opts) gets the exact row count with the first page, and the
// remaining pages then go out together instead of one after another. Such a
// query must be ordered by a unique key, or parallel pages could overlap.
// A makeQuery that ignores `opts` reads page after page as before.
//
// Page size follows the server: every request asks for up to PAGE_ASK rows and the
// server returns at most its own cap ("Max rows", Supabase Settings → API; 1000 by
// default), so the first page's length is the page size. Raise "Max rows" and a
// month of sales_daily (or a whole keepa_prices) comes back in one request, with no
// code change; at 1000 it reads exactly as before.
const PAGE_ASK = 10000, PAGE_MIN = 1000;   // PAGE_MIN: the smallest cap assumed (Supabase default)
async function fetchAllRows(makeQuery){
  const page = (from, size, opts) => makeQuery(opts).range(from, from+size-1)
    .then(r => { if(r.error) throw r.error; return r; });
  const first = await page(0, PAGE_ASK, {count:'exact'});
  const firstRows = first.data || [];
  const size = firstRows.length;   // the server's cap, or the whole result when shorter
  if(size < PAGE_MIN) return firstRows;
  const counted = typeof first.count === 'number';
  if(counted){
    if(size >= first.count) return firstRows;
    const rest = await Promise.all(Array.from({length: Math.ceil(first.count/size) - 1},
      (_, i) => page((i+1)*size, size).then(r => r.data || [])));
    const all = firstRows.concat(...rest);
    if(all.length >= first.count) return all;
    // rows changed while reading: read again page by page below
  }
  let all = counted ? [] : firstRows, from = counted ? 0 : size;
  while(true){
    const {data} = await page(from, size);
    all = all.concat(data||[]);
    if(!data || data.length < size) break;
    from += size;
  }
  return all;
}

// Months that have a target. One small request through the target_months() function
// (supabase_perf.sql); until that has been run, every row's month column, page by page as before.
async function fetchMonths(){
  const {data: fn, error} = await sb.rpc('target_months');
  if(!error && Array.isArray(fn)) return fn.map(r=>r.month);
  const data = await fetchAllRows(()=> sb.from('targets_monthly').select('month').order('month', {ascending:true}));
  return [...new Set((data||[]).map(r=>r.month))];
}

// sales_daily columns the dashboard reads (loadMonth below); the table has ~25, among them long text
// (source_file, category), so asking for these only roughly halves what every page load downloads.
// customer_returns (daily export only) is read once the column exists in sales_daily: set true after supabase_returns.sql has run, otherwise every load pays one failed request before the '*' fallback
const HAS_RETURNS_COL = true;
const SALES_DAILY_COLS = 'sku,date,units,gmv,ads,promo,ads_gmv,ads_units,total_clicks,total_impressions,glance_views' + (HAS_RETURNS_COL ? ',customer_returns' : '');

// The raw rows loadMonth needs: skus, targets_monthly (for monthIso), sales_daily within that calendar month.
async function fetchMonthRaw(monthIso){
  const nextMonth = addMonthsIso(monthIso, 1);
  // Extra 13 days *before* the selected month, fetched only so Trend (below)
  // can compare two full 7-day windows even during the first ~2 weeks of a
  // new month, instead of going dark every month until day 14. Not merged
  // into `daily` — charts/DOC/date-range filters stay scoped to the selected
  // month exactly as before.
  const trendLookbackStart = addDaysIso(monthIso, -13);
  const salesOfMonth = cols => fetchAllRows(o=> sb.from('sales_daily').select(cols, o).gte('date', monthIso).lt('date', nextMonth).order('id'));
  const [skus, targets, sales, prevSales] = await Promise.all([
    fetchAllRows(()=> sb.from('skus').select('*')),
    fetchAllRows(()=> sb.from('targets_monthly').select('*').eq('month', monthIso)),
    // a database without one of these columns (older schema): all columns, as before
    salesOfMonth(SALES_DAILY_COLS).catch(e=> /column|42703/i.test(String(e && (e.message || e.code))) ? salesOfMonth('*') : Promise.reject(e)),
    fetchAllRows(o=> sb.from('sales_daily').select('sku,date,gmv', o).gte('date', trendLookbackStart).lt('date', monthIso).order('id')),
  ]);
  return {skus, targets, sales, prevSales};
}

// Builds the same ROWS/DATA shape the rest of the dashboard already expects from
// fetchMonthRaw(monthIso), or from its result when it was started earlier (boot).
async function loadMonth(monthIso, raw){
  const {skus, targets, sales, prevSales} = raw || await fetchMonthRaw(monthIso);
  SKU_TABLE = skus || [];   // V2.afterLoadMonth reads the extra SKU fields from here instead of fetching skus again

  const targetBySku = {}; (targets||[]).forEach(t=>{ targetBySku[t.sku] = t; });
  // stretch_* (supabase_stretch_target.sql) is NULL / absent for months whose target file has no stretch block
  HAS_STRETCH = (targets||[]).some(t=> t.stretch_gmv !== null && t.stretch_gmv !== undefined);
  const salesBySku = {};
  (sales||[]).forEach(s=>{
    const arr = (salesBySku[s.sku] = salesBySku[s.sku] || []);
    arr.push(s);
  });
  const prevSalesBySku = {};
  (prevSales||[]).forEach(s=>{
    const arr = (prevSalesBySku[s.sku] = prevSalesBySku[s.sku] || []);
    arr.push({date:s.date, gmv:s.gmv||0});
  });

  let maxDate = null;
  (sales||[]).forEach(s=>{ if(!maxDate || s.date > maxDate) maxDate = s.date; });
  const asOfDate = maxDate || monthIso;
  const daysElapsed = +asOfDate.slice(8,10);
  const daysInMonth = daysInMonthOf(monthIso);

  const isInactive = sk => /^inactiv/i.test(String(sk.lifecycle || '').trim()) && !SHOW_INACTIVE_SKUS.has(sk.sku);
  HIDDEN_SKUS = new Set((skus||[]).filter(isInactive).map(sk=>sk.sku));
  const rows = (skus||[]).filter(sk=>!isInactive(sk)).map(sk=>{
    const t = targetBySku[sk.sku] || {};
    const dailyRows = (salesBySku[sk.sku] || []).slice().sort((a,b)=>a.date.localeCompare(b.date));
    const daily = dailyRows.map(d=>({date:d.date, units:d.units, gmv:d.gmv, ads:d.ads, promo:d.promo, mkt:+(d.ads+d.promo).toFixed(2), adsGmv:d.ads_gmv||0, adsUnits:d.ads_units||0, clicks:d.total_clicks||0, impressions:d.total_impressions||0, glanceViews:d.glance_views||0, returns:d.customer_returns||0}));

    const actualUnits = +daily.reduce((s,d)=>s+d.units,0).toFixed(2);
    const actualGMV = +daily.reduce((s,d)=>s+d.gmv,0).toFixed(2);
    const adsActual = +daily.reduce((s,d)=>s+d.ads,0).toFixed(2);
    const promoActual = +daily.reduce((s,d)=>s+d.promo,0).toFixed(2);
    const mktActual = +(adsActual+promoActual).toFixed(2);

    const targetUnits = t.target_units || 0;
    const targetGMV = t.target_gmv || 0;
    const adsTarget = t.ads_target || 0;
    const promoTarget = t.promo_target || 0;
    const mktTarget = +(adsTarget+promoTarget).toFixed(2);
    // both target sets are kept; applyTargetMode() picks one for the Tracking tab
    const tBase = {units:targetUnits, gmv:targetGMV, ads:adsTarget, promo:promoTarget};
    const tStretch = (t.stretch_gmv === null || t.stretch_gmv === undefined) ? null
      : {units:t.stretch_units||0, gmv:t.stretch_gmv||0, ads:t.stretch_ads||0, promo:t.stretch_promo||0};

    const gmvRunrateProj = daysElapsed ? actualGMV/daysElapsed*daysInMonth : 0;
    const gmvRunratePct = targetGMV ? +(gmvRunrateProj/targetGMV*100).toFixed(1) : 0;
    const mktRunrateProj = daysElapsed ? mktActual/daysElapsed*daysInMonth : 0;
    const mktRunratePct = mktTarget ? +(mktRunrateProj/mktTarget*100).toFixed(1) : 0;

    // DOC (Days of Cover) — replaces the old static MOC Band. Velocity is the
    // trailing-7-calendar-day average units/day ending at DATA.asOfDate (the
    // freshest date actually loaded for this month; if fewer than 7 days of
    // this month's data exist yet, e.g. the first few days of a new month,
    // the window shrinks to whatever days are available rather than reaching
    // into the prior month). DOC = total salable inventory / that velocity.
    const totalInv = (sk.salable_y4a || 0) + (sk.salable_amz || 0);
    const docWindowDays = Math.min(7, daysElapsed || 0);
    let docVelocity = 0;
    if(docWindowDays > 0){
      const winStart = addDaysIso(asOfDate, -(docWindowDays - 1));
      const winUnits = daily.filter(d=> d.date >= winStart && d.date <= asOfDate).reduce((s,d)=>s+d.units, 0);
      docVelocity = winUnits / docWindowDays;
    }
    let docDays = null;       // null = N/A, Infinity = no recent sales but has stock, else a number
    let docBand = 'N/A';
    if(daily.length === 0){
      docDays = null; docBand = 'N/A';
    } else if(totalInv <= 0){
      docDays = 0; docBand = 'OOS';
    } else if(docVelocity <= 0){
      docDays = Infinity; docBand = 'DOC >90d';
    } else {
      docDays = totalInv / docVelocity;
      docBand = docDays < 14 ? 'DOC <14d' : docDays < 30 ? 'DOC 14–30d' : docDays < 90 ? 'DOC 30–90d' : 'DOC >90d';
    }
    const stockoutDate = Number.isFinite(docDays) && docDays > 0 ? addDaysIso(asOfDate, Math.round(docDays)) : null;

    // Trend (Product Performance tab): trailing-7-day GMV vs the preceding
    // 7-day window. Uses this month's daily data PLUS the trailing-13-days
    // lookback fetched above, so the two 7-day windows are real calendar
    // windows ending at asOfDate — available from day 1 of a new month
    // (reaching back into the prior month) instead of going N/A until day 14
    // every single month. Only stays N/A if there's no data at all yet
    // covering either window (e.g. a brand-new SKU with zero sales history).
    let trailing7Gmv = null, prior7Gmv = null, trendPct = null, trendLabel = 'N/A';
    const trendSource = (prevSalesBySku[sk.sku] || []).concat(daily.map(d=>({date:d.date, gmv:d.gmv})));
    if(asOfDate && trendSource.length){
      const w1Start = addDaysIso(asOfDate, -6);
      const w2End = addDaysIso(asOfDate, -7);
      const w2Start = addDaysIso(asOfDate, -13);
      trailing7Gmv = +trendSource.filter(d=> d.date>=w1Start && d.date<=asOfDate).reduce((s,d)=>s+d.gmv,0).toFixed(2);
      prior7Gmv = +trendSource.filter(d=> d.date>=w2Start && d.date<=w2End).reduce((s,d)=>s+d.gmv,0).toFixed(2);
      if(prior7Gmv > 0){
        trendPct = +((trailing7Gmv - prior7Gmv) / prior7Gmv * 100).toFixed(1);
        trendLabel = trendPct >= 15 ? 'Growing' : trendPct <= -15 ? 'Declining' : 'Stable';
      } else if(trailing7Gmv > 0){
        trendPct = Infinity; trendLabel = 'Growing';
      } else {
        trendPct = 0; trendLabel = 'Stable';
      }
    }

    return {
      sku: sk.sku, asin: sk.asin || '', pic: sk.pic || 'Unassigned', productName: sk.product_name,
      mainPL: sk.main_pl || 'Unclassified', subPL: sk.sub_pl || 'Unclassified',
      lifecycle: sk.lifecycle, sellingType: sk.selling_type, asinStatus: sk.asin_status,
      salableY4A: sk.salable_y4a || 0, salableAMZ: sk.salable_amz || 0,
      channel: sk.channel || 'N/A', portfolio: sk.portfolio || 'N/A', priority: sk.priority || 'N/A',
      moc: sk.moc || 0, mocBand: sk.moc_band || 'N/A', rrp: sk.rrp || 0,
      docVelocity, docDays, docBand, stockoutDate,
      trailing7Gmv, prior7Gmv, trendPct, trendLabel,
      inTargetFile: !!targetBySku[sk.sku], inSalesData: daily.length > 0,
      targetUnits, actualUnits, gmvRunrateProj, gmvRunratePct,
      targetGMV, actualGMV, adsTarget, promoTarget, mktTarget,
      adsActual, promoActual, mktActual, mktRunrateProj, mktRunratePct,
      tBase, tStretch,
      daily, ...gvStats(daily),
    };
  });

  DATA = { asOfDate, daysElapsed, daysInMonth };
  ROWS = rows;
  PICS = [...new Set(ROWS.map(r=>r.pic))].sort();
}

function renderHeaderAsOf(){
  document.getElementById('hdrAsOf').textContent = 'As of ' + DATA.asOfDate + ' (day ' + DATA.daysElapsed + '/' + DATA.daysInMonth + ' of month)';
}

const fmtInt = n => Math.round(n).toLocaleString('en-US');
const fmtMoney = n => '$' + (n<0?'-':'') + Math.abs(Math.round(n)).toLocaleString('en-US');
const fmtMoney2 = n => '$' + (n<0?'-':'') + Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const COLOR = {orange:'#FF7000', navy:'#002859', grey:'#E4E5E6', green:'#1E8E5A', red:'#D64545', amber:'#B8860B', line:'#E4E5E6'};

// ---------------- center-text plugin for gauges ----------------
const centerTextPlugin = {
  id: 'centerText',
  afterDraw(chart){
    const opts = chart.config.options.plugins && chart.config.options.plugins.centerText;
    if(!opts || !opts.text) return;
    const {ctx, chartArea} = chart;
    const cx = chartArea.left + chartArea.width/2;
    const cy = chartArea.top + chartArea.height/2 + (opts.offsetY||14);
    ctx.save();
    ctx.font = '800 20px Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif';
    ctx.fillStyle = opts.color || COLOR.navy;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(opts.text, cx, cy);
    if(opts.sub){
      ctx.font = '700 10px Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif';
      ctx.fillStyle = opts.subColor || '#66707C';
      ctx.fillText(opts.sub, cx, cy + 16);
    }
    ctx.restore();
  }
};
Chart.register(centerTextPlugin);

// ---------------- radial run-rate forecast marker for gauges ----------------
const gaugeMarkerPlugin = {
  id: 'gaugeMarker',
  afterDraw(chart){
    const opts = chart.config.options.plugins && chart.config.options.plugins.gaugeMarker;
    if(!opts || opts.pct===undefined) return;
    const meta = chart.getDatasetMeta(0);
    const arc = meta.data && meta.data[0];
    if(!arc) return;
    const clamped = Math.max(0, Math.min(100, opts.pct));
    const theta = Math.PI + (clamped/100)*Math.PI; // 0%=left(9 o'clock) -> 100%=right(3 o'clock), dome over top
    const cx = arc.x, cy = arc.y;
    const rOuter = arc.outerRadius + 3, rInner = arc.innerRadius - 3;
    const x1 = cx + rInner*Math.cos(theta), y1 = cy + rInner*Math.sin(theta);
    const x2 = cx + rOuter*Math.cos(theta), y2 = cy + rOuter*Math.sin(theta);
    const {ctx} = chart;
    ctx.save();
    ctx.strokeStyle = opts.color || COLOR.navy;
    ctx.lineWidth = 3;
    ctx.setLineDash([3,2]);
    ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke();
    ctx.restore();
  }
};
Chart.register(gaugeMarkerPlugin);

// ---------------- value labels on every bar / line point ----------------
// Format follows the dataset's axis title: "%" → 1.2%, "$" → $1.2k, else 1.2k.
// Stacked bars get the label inside (when the bar is tall enough), others above.
const fmtCompact = n => { const a = Math.abs(n); return a >= 1e6 ? (n/1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M' : a >= 1e3 ? (n/1e3).toFixed(a >= 1e4 ? 0 : 1) + 'k' : (+n.toFixed(a >= 100 ? 0 : 1)).toString(); };
const valueLabelPlugin = {
  id: 'valueLabels',
  afterDatasetsDraw(chart){
    if(chart.config.type === 'doughnut' || chart.config.type === 'pie') return;
    const {ctx} = chart;
    ctx.save();
    ctx.font = '700 9px Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif';
    ctx.textAlign = 'center';
    chart.data.datasets.forEach((ds, di)=>{
      const meta = chart.getDatasetMeta(di);
      if(meta.hidden || !chart.isDatasetVisible(di)) return;
      const scale = chart.scales[ds.yAxisID || 'y'] || {};
      const title = String((scale.options && scale.options.title && scale.options.title.text) || ds.label || '');
      const fmt = title.includes('%') ? v => v.toFixed(1) + '%' : title.includes('$') ? v => (v < 0 ? '-$' : '$') + fmtCompact(Math.abs(v)) : fmtCompact;
      const isBar = meta.type === 'bar', stacked = isBar && !!ds.stack;
      const color = typeof ds.borderColor === 'string' && !isBar ? ds.borderColor : (ds.backgroundColor === COLOR.grey ? '#5B6573' : ds.backgroundColor);
      meta.data.forEach((el, i)=>{
        const v = ds.data[i];
        if(v === null || v === undefined || isNaN(v) || (isBar && !v)) return;
        const {x, y} = el.getProps(['x', 'y'], true);
        if(stacked){
          const {base} = el.getProps(['base'], true);
          if(Math.abs(base - y) < 12) return;
          ctx.fillStyle = color === COLOR.orange ? '#fff' : '#1B2733'; ctx.textBaseline = 'middle';
          ctx.fillText(fmt(v), x, (y + base) / 2);
        } else {
          ctx.fillStyle = color; ctx.textBaseline = 'bottom';
          ctx.fillText(fmt(v), x, y - (isBar ? 2 : 5));
        }
      });
    });
    ctx.restore();
  }
};
Chart.register(valueLabelPlugin);

// ---------------- header ----------------
document.getElementById('hdrAsOf').textContent = 'As of ' + DATA.asOfDate + ' (day ' + DATA.daysElapsed + '/' + DATA.daysInMonth + ' of month)';

// ---------------- tabs ----------------
// Each tab has its own page (DASH_PAGES in dash-shell.js). The left menu switches between them inside
// this page (DashNav below): the URL changes, the data already loaded stays, the tab shows at once.
if(window.V2) V2.activeTab = DASH_TAB;
// Tracking Target, Ads and Product Performance are drawn only while shown: a call for a hidden one just
// marks it, and it is drawn when opened. (They used to be drawn on every page; Tracking Target alone
// then read ~10 more tables for its lost-sales card, Product Performance 4 more sales windows.)
const STALE_TABS = new Set();
const TAB_RENDER = {sales: () => renderAll(), ads: () => renderAdsTab(), perf: () => renderPerfTab()};
function hiddenTab(tab){
  if(DASH_TAB === tab){ STALE_TABS.delete(tab); return false; }
  STALE_TABS.add(tab); return true;
}
// Diary / Projects data is read the first time their tab opens (it was read on every page)
const SIDE_LOADED = new Set();
function loadSideTab(tab){
  if(SIDE_LOADED.has(tab)) return;
  const load = tab === 'diary' ? () => loadDiary().then(()=>{ renderDiaryGroupList(); renderDiaryEntries(); })
    : tab === 'projects' ? () => loadProjects().then(()=>{ renderProjectDatalist(); renderProjects(); }) : null;
  if(!load) return;
  SIDE_LOADED.add(tab);
  load().catch(err=>{ SIDE_LOADED.delete(tab); console.error(err); alert('Could not load ' + tab + ': ' + err.message); });
}
let BOOTED = false;
// what boot() does for the page's own tab, and a switch inside the page for the new one
function activateTab(tab){
  if(STALE_TABS.has(tab) && TAB_RENDER[tab]) TAB_RENDER[tab]();
  if(window.V2 && V2.onTab) V2.onTab(tab);
  loadSideTab(tab);
}
window.DashNav = function(tab, push){
  if(!DASH_PAGES[tab] || tab === DASH_TAB) return;
  if(push) history.pushState({tab}, '', DASH_PAGES[tab]);
  window.DASH_TAB = tab;
  if(window.V2) V2.activeTab = tab;
  DashShell.mark(tab);
  window.scrollTo(0, 0);
  if(BOOTED) activateTab(tab);   // still loading: boot() shows whichever tab is current once the data is in
};

// ================= SALES PERFORMANCE =================
function uniq(key){ return [...new Set(ROWS.map(r=>r[key]).filter(Boolean))].sort(); }
function uniqFrom(rows, key){ return [...new Set(rows.map(r=>r[key]).filter(Boolean))].sort(); }
function fillSelect(id, values){
  const sel = document.getElementById(id);
  values.forEach(v=>{ const o=document.createElement('option'); o.value=v; o.textContent=v; sel.appendChild(o); });
}
function fillSelectPreserve(id, values, preserveVal){
  const sel = document.getElementById(id);
  sel.innerHTML = '<option value="">All</option>';
  fillSelect(id, values);
  sel.value = (preserveVal && values.includes(preserveVal)) ? preserveVal : '';
}
// PIC narrows which Main PL show up; Main PL (and PIC) narrow which Sub PL show up.
// Re-run whenever PIC/Main PL changes, or the underlying ROWS change (month switch/reset).
function updateDependentSelects(){
  const picVal = document.getElementById('fPic').value;
  const mplSel = document.getElementById('fMainPL');
  const splSel = document.getElementById('fSubPL');
  const prevMpl = mplSel.value, prevSpl = splSel.value;

  const rowsForMpl = picVal ? ROWS.filter(r=>r.pic===picVal) : ROWS;
  fillSelectPreserve('fMainPL', uniqFrom(rowsForMpl, 'mainPL'), prevMpl);

  const mplVal = mplSel.value;
  const rowsForSpl = mplVal ? rowsForMpl.filter(r=>r.mainPL===mplVal) : rowsForMpl;
  fillSelectPreserve('fSubPL', uniqFrom(rowsForSpl, 'subPL'), prevSpl);
}
// PIC filters of Tracking Target, Ads and Product Performance. A PIC opens them on their own name
// (ttMyPic in auth.js: role "pic" in team_members); managers / leaders keep All.
const PIC_SELECTS = ['fPic','adsFPic','perfFPic'];
function applyMyPic(values){
  const mine = window.ttMyPic ? ttMyPic() : '';
  PIC_SELECTS.forEach((id, i)=>{
    const sel = document.getElementById(id); if(!sel) return;
    const want = values ? values[i] : mine;
    if(want && [...sel.options].some(o=>o.value===want)) sel.value = want;
  });
  if(document.getElementById('fPic').value) updateDependentSelects();
}
function refreshFilterSelects(){
  const prevLc = document.getElementById('fLifecycle').value;
  ['fPic','fChannel','fPortfolio','fLifecycle'].forEach(id=>{ document.getElementById(id).innerHTML = '<option value="">All</option>'; });
  fillSelect('fPic', uniq('pic'));
  fillSelect('fLifecycle', uniq('lifecycle'));
  if(prevLc && [...document.getElementById('fLifecycle').options].some(o => o.value === prevLc)) document.getElementById('fLifecycle').value = prevLc;
  fillSelect('fChannel', uniq('channel'));
  fillSelect('fPortfolio', uniq('portfolio'));
  updateDependentSelects();
}
let sortKey = 'targetGMV', sortDir = -1;
let charts = {};

function zoneColor(pct, lowerIsBetter){
  if(lowerIsBetter){
    if(pct<=100) return COLOR.green;
    if(pct<=115) return COLOR.amber;
    return COLOR.red;
  }
  if(pct>=95) return COLOR.green;
  if(pct>=70) return COLOR.amber;
  return COLOR.red;
}
function paceInfo(pct){
  if(pct>=95) return {label:'Ahead', cls:'green'};
  if(pct>=70) return {label:'On track', cls:'amber'};
  return {label:'Behind', cls:'red'};
}

function getFiltered(){
  const pic = document.getElementById('fPic').value;
  const mpl = document.getElementById('fMainPL').value;
  const spl = document.getElementById('fSubPL').value;
  const ch = document.getElementById('fChannel').value;
  const pf = document.getElementById('fPortfolio').value;
  const lc = document.getElementById('fLifecycle').value;
  const q = document.getElementById('fSearch').value.trim().toLowerCase();
  const exSpt = document.getElementById('fExcludeSpt').checked;
  return ROWS.filter(r =>
    (!pic || r.pic===pic) && (!mpl || r.mainPL===mpl) && (!spl || r.subPL===spl) &&
    (!ch || r.channel===ch) && (!pf || r.portfolio===pf) && (!lc || (r.lifecycle||'')===lc) &&
    (!exSpt || !(r.channel||'').toUpperCase().includes('SPT')) &&
    (!q || r.sku.toLowerCase().includes(q) || (r.productName||'').toLowerCase().includes(q) || (r.asin||'').toLowerCase().includes(q)) &&
    (!window.V2 || V2.matchGS(r))
  );
}

// ---- Base / Stretch target toggle (Tracking tab). Stretch comes from
// targets_monthly.stretch_* (monthly only); a month without it keeps Base and
// the Stretch button is disabled. The choice is remembered in this browser.
// Weekly targets (Lost sales / Weekly Review) stay Base: the file has no
// weekly stretch split. ----
let HAS_STRETCH = false;
let TARGET_MODE = (()=>{ try { return localStorage.getItem('targetMode') === 'stretch' ? 'stretch' : 'base'; } catch(e){ return 'base'; } })();
function stretchActive(){ return TARGET_MODE === 'stretch' && HAS_STRETCH; }

function applyTargetMode(rows){
  if(!stretchActive()) return rows;
  return rows.map(r=>{
    const s = r.tStretch || r.tBase;   // SKU missing from the stretch block: keep its base target
    const mktTarget = +(s.ads + s.promo).toFixed(2);
    return {...r, targetUnits:s.units, targetGMV:s.gmv, adsTarget:s.ads, promoTarget:s.promo, mktTarget,
      gmvRunratePct: s.gmv ? +(r.gmvRunrateProj/s.gmv*100).toFixed(1) : 0,
      mktRunratePct: mktTarget ? +(r.mktRunrateProj/mktTarget*100).toFixed(1) : 0};
  });
}

function syncTargetToggle(){
  const on = stretchActive();
  document.querySelectorAll('#targetModeToggle .cv-btn').forEach(b=>{
    const active = (b.dataset.mode === 'stretch') === on;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
    if(b.dataset.mode === 'stretch'){
      b.disabled = !HAS_STRETCH;
      b.title = HAS_STRETCH ? 'Xem tiến độ so với stretch target' : 'Tháng này chưa có stretch target';
    }
  });
}

// "Exclude SPT channel" (Tracking + Ads tabs): on by default, then the last choice is remembered in
// this browser. Restored here, at load, before the first render.
const SPT_PREFS = {fExcludeSpt:'excludeSpt', adsExcludeSpt:'adsExcludeSpt'};
function saveSptPref(id){ try { localStorage.setItem(SPT_PREFS[id], document.getElementById(id).checked ? '1' : '0'); } catch(e){} }
Object.entries(SPT_PREFS).forEach(([id, key])=>{
  const el = document.getElementById(id);
  try { const v = localStorage.getItem(key); if(v !== null) el.checked = v === '1'; } catch(e){}
  el.addEventListener('change', ()=>saveSptPref(id));
});

document.getElementById('targetModeToggle').addEventListener('click', (e)=>{
  const b = e.target.closest('.cv-btn');
  if(!b || b.disabled) return;
  TARGET_MODE = b.dataset.mode === 'stretch' ? 'stretch' : 'base';
  try { localStorage.setItem('targetMode', TARGET_MODE); } catch(err){}
  renderAll();
});

// ---- Date range: prorates target by days-in-range/days-in-month and sums
// actuals from only the days inside the range, so "Target" and run-rate
// stop meaning "full month" and instead mean "this window". ----
let RANGE_ACTIVE = false, RANGE_LABEL = '';
let EFFECTIVE_DAYS_ELAPSED = 0, EFFECTIVE_DAYS_TOTAL = 30;

function daysBetweenInclusive(a, b){
  const da = new Date(a+'T00:00:00'), db = new Date(b+'T00:00:00');
  return Math.round((db-da)/86400000) + 1;
}

// Bounds the From/To date pickers to the selected month and clears any
// range left over from a previous month, so you can't pick dates outside
// the month currently loaded.
function setDateRangeBounds(monthIso){
  const nextMonth = addMonthsIso(monthIso, 1);
  const lastDay = addDaysIso(nextMonth, -1);
  ['fDateFrom','fDateTo'].forEach(id=>{
    const el = document.getElementById(id);
    el.min = monthIso; el.max = lastDay; el.value = '';
  });
  syncRangeFields();
}

// Date filters are pick-only: a click opens the calendar, typing is blocked (Tab / Esc / Backspace / Delete
// still work, Enter / Space / ↓ open the calendar) and a value outside min..max (pasted, autofilled) is dropped.
// One delegated handler for every date field of a filter bar, including the ones the tabs render later.
(function(){
  const sel = 'input[type=date]';
  const inBar = t => t && t.matches && t.matches(sel) && t.closest('.filterbar');
  const open = el => { try { el.showPicker && el.showPicker(); } catch(_){} };
  document.addEventListener('click', e => { if(inBar(e.target)) open(e.target); });
  document.addEventListener('keydown', e => {
    if(!inBar(e.target)) return;
    if(e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown'){ e.preventDefault(); open(e.target); return; }
    if(e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();   // digits and letters
  }, true);
  document.addEventListener('paste', e => { if(inBar(e.target)) e.preventDefault(); }, true);
  document.addEventListener('change', e => {
    const el = e.target; if(!inBar(el) || !el.value) return;
    if((el.min && el.value < el.min) || (el.max && el.value > el.max)) el.value = '';
  }, true);   // capture: runs before the field's own render handler
})();

// ---- One-field date range (Tracking Target, Ads): a button that opens the calendar of the selected month; two clicks
// = from and to. The two hidden date inputs stay the source of truth (bounds, filters, reset all keep using them);
// syncRangeFields() redraws the button after any code set their values.
const RANGE_FIELDS = [];
function syncRangeFields(){ RANGE_FIELDS.forEach(f=>f.render()); }
function initRangeField(box){
  const from = document.getElementById(box.dataset.from), to = document.getElementById(box.dataset.to);
  const lbl = document.getElementById(box.dataset.label);
  const btn = document.createElement('button'), clr = document.createElement('button'), pop = document.createElement('div');
  btn.type = 'button'; btn.className = 'rf-btn'; btn.setAttribute('aria-haspopup','dialog'); btn.setAttribute('aria-expanded','false');
  if(lbl){ lbl.id = lbl.id || box.dataset.label; btn.setAttribute('aria-labelledby', lbl.id); }
  btn.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg><span class="rf-txt"></span>';
  clr.type = 'button'; clr.className = 'rf-x'; clr.hidden = true; clr.setAttribute('aria-label','Bỏ chọn, xem cả tháng'); clr.title = 'Xem cả tháng'; clr.innerHTML = '&times;';
  pop.className = 'rf-pop'; pop.hidden = true; pop.setAttribute('role','dialog'); pop.setAttribute('aria-label','Chọn khoảng ngày');
  box.append(btn, clr, pop);
  const dm = iso => iso.slice(8,10)+'/'+iso.slice(5,7);
  let pend = null, hover = null, isOpen = false;
  const bounds = () => ({min: from.min, max: from.max || to.max});
  const current = () => { const b = bounds(); if(!from.value && !to.value) return null; return [from.value || b.min, to.value || b.max]; };
  function render(){
    const b = bounds(), r = current();
    btn.disabled = !b.min;
    btn.querySelector('.rf-txt').textContent = !b.min ? '…' : !r ? 'Cả tháng' : (r[0] === r[1] ? dm(r[0]) + ' · 1 ngày' : dm(r[0]) + ' – ' + dm(r[1]) + ' · ' + daysBetweenInclusive(r[0], r[1]) + ' ngày');
    btn.classList.toggle('set', !!r);
    clr.hidden = !r;
  }
  function paint(){   // classes of the day buttons only (keeps keyboard focus)
    const r = pend ? [pend, hover || pend].sort() : current();
    pop.querySelectorAll('.rf-d').forEach(d=>{
      const v = d.dataset.d, on = !!r && v >= r[0] && v <= r[1];
      d.classList.toggle('in', on); d.classList.toggle('edge', !!r && (v === r[0] || v === r[1]));
      d.setAttribute('aria-pressed', !!r && (v === r[0] || v === r[1]));
    });
    pop.querySelector('.rf-hint').textContent = pend ? 'Chọn ngày kết thúc' : 'Chọn ngày bắt đầu, rồi ngày kết thúc';
  }
  function build(){
    const {min, max} = bounds(), y = +min.slice(0,4), m = +min.slice(5,7), first = (new Date(y, m-1, 1).getDay() + 6) % 7, n = new Date(y, m, 0).getDate();
    let cells = '<span class="rf-w">T2</span><span class="rf-w">T3</span><span class="rf-w">T4</span><span class="rf-w">T5</span><span class="rf-w">T6</span><span class="rf-w">T7</span><span class="rf-w">CN</span>' + '<span></span>'.repeat(first);
    for(let d = 1; d <= n; d++){
      const iso = y + '-' + String(m).padStart(2,'0') + '-' + String(d).padStart(2,'0'), off = iso < min || iso > max;
      cells += `<button type="button" class="rf-d" data-d="${iso}"${off ? ' disabled' : ''} aria-label="${d}/${m}/${y}">${d}</button>`;
    }
    pop.innerHTML = `<div class="rf-head"><b>Tháng ${m}/${y}</b><span class="rf-hint"></span></div><div class="rf-grid">${cells}</div>
      <div class="rf-foot"><button type="button" class="rf-q" data-q="all">Cả tháng</button><button type="button" class="rf-q" data-q="7">7 ngày gần nhất có data</button></div>`;
    paint();
  }
  function commit(a, b){
    from.value = a; to.value = b; render();
    from.dispatchEvent(new Event('change', {bubbles: true}));   // one render: the page listens to both fields
  }
  function open(){
    if(btn.disabled) return;
    pend = null; hover = null; build(); pop.hidden = false; isOpen = true; btn.setAttribute('aria-expanded','true');
    pop.style.left = ''; pop.style.right = '';
    if(pop.getBoundingClientRect().right > innerWidth - 8){ pop.style.left = 'auto'; pop.style.right = '0'; }
    const r = current(), tgt = (r && pop.querySelector(`.rf-d[data-d="${r[0]}"]:not([disabled])`)) || pop.querySelector('.rf-d:not([disabled])');
    if(tgt) tgt.focus();
  }
  function close(refocus){ if(!isOpen) return; isOpen = false; pop.hidden = true; btn.setAttribute('aria-expanded','false'); pend = null; if(refocus) btn.focus(); }
  btn.addEventListener('click', ()=> isOpen ? close(false) : open());
  clr.addEventListener('click', ()=>{ close(false); commit('', ''); btn.focus(); });
  pop.addEventListener('mouseover', e=>{ const d = e.target.closest('.rf-d'); if(d && pend){ hover = d.dataset.d; paint(); } });
  pop.addEventListener('focusin', e=>{ const d = e.target.closest('.rf-d'); if(d && pend){ hover = d.dataset.d; paint(); } });
  pop.addEventListener('click', e=>{
    const q = e.target.closest('.rf-q'), d = e.target.closest('.rf-d');
    if(q){
      const {min, max} = bounds();
      if(q.dataset.q === 'all') commit('', '');
      else { let end = max; if(DATA.asOfDate && DATA.asOfDate >= min && DATA.asOfDate < max) end = DATA.asOfDate; const st = addDaysIso(end, -6); commit(st < min ? min : st, end); }
      close(true); return;
    }
    if(!d) return;
    if(!pend){ pend = d.dataset.d; hover = pend; paint(); return; }
    const a = pend < d.dataset.d ? pend : d.dataset.d, b = pend < d.dataset.d ? d.dataset.d : pend;
    pend = null; commit(a, b); close(true);
  });
  pop.addEventListener('keydown', e=>{
    if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); close(true); return; }
    const d = e.target.closest('.rf-d'); if(!d) return;
    const step = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-7, ArrowDown:7}[e.key]; if(!step) return;
    e.preventDefault();
    let t = addDaysIso(d.dataset.d, step), el;
    while((el = pop.querySelector(`.rf-d[data-d="${t}"]`)) && el.disabled) t = addDaysIso(t, step > 0 ? 1 : -1);
    if(el) el.focus();
  });
  document.addEventListener('mousedown', e=>{ if(isOpen && !box.contains(e.target)) close(false); });
  RANGE_FIELDS.push({render});
  render();
}
document.querySelectorAll('.rf').forEach(initRangeField);

function setAdsDateBounds(monthIso){
  const nextMonth = addMonthsIso(monthIso, 1);
  const lastDay = addDaysIso(nextMonth, -1);
  // only days that actually have data can be picked
  const lastData = DATA.asOfDate && DATA.asOfDate >= monthIso && DATA.asOfDate <= lastDay ? DATA.asOfDate : lastDay;
  ['adsFDateFrom','adsFDateTo'].forEach(id=>{
    const el = document.getElementById(id);
    el.min = monthIso; el.max = lastData; el.value = '';
  });
  syncRangeFields();
  const ms = document.getElementById('fMonth'), am = document.getElementById('adsFMonth');
  if(am && ms){ am.innerHTML = ms.innerHTML; am.value = monthIso; }
}

function refreshAdsPicSelect(){
  document.getElementById('adsFPic').innerHTML = '<option value="">All</option>';
  fillSelect('adsFPic', uniq('pic'));
  document.getElementById('adsFMainPL').innerHTML = '<option value="">All</option>';
  fillSelect('adsFMainPL', uniq('mainPL'));
}

function applyDateRange(rows){
  const monthIso = document.getElementById('fMonth').value;
  const fromVal = document.getElementById('fDateFrom').value;
  const toVal = document.getElementById('fDateTo').value;

  if(!fromVal && !toVal){
    RANGE_ACTIVE = false;
    RANGE_LABEL = 'Full-month ' + monthLabel(monthIso);
    EFFECTIVE_DAYS_ELAPSED = DATA.daysElapsed;
    EFFECTIVE_DAYS_TOTAL = DATA.daysInMonth;
    return rows;
  }

  const monthEnd = addMonthsIso(monthIso,1); // exclusive
  const lastDay = addDaysIso(monthEnd, -1);
  let rangeStart = fromVal || monthIso;
  let rangeEnd = toVal || lastDay;
  if(rangeStart > rangeEnd){ const tmp = rangeStart; rangeStart = rangeEnd; rangeEnd = tmp; } // guard: From picked after To
  const daysInRange = Math.max(1, daysBetweenInclusive(rangeStart, rangeEnd));
  const factor = DATA.daysInMonth ? daysInRange / DATA.daysInMonth : 0;

  const today = todayISO();
  const elapsedEnd = rangeEnd < today ? rangeEnd : today;
  const daysElapsedInRange = elapsedEnd < rangeStart ? 0 : daysBetweenInclusive(rangeStart, elapsedEnd);

  RANGE_ACTIVE = true;
  RANGE_LABEL = rangeStart + ' → ' + rangeEnd + ' (' + daysInRange + '/' + DATA.daysInMonth + ' days)';
  EFFECTIVE_DAYS_ELAPSED = daysElapsedInRange;
  EFFECTIVE_DAYS_TOTAL = daysInRange;

  return rows.map(r=>{
    const daily = (r.daily||[]).filter(d=> d.date>=rangeStart && d.date<=rangeEnd);
    const actualUnits = +daily.reduce((s,d)=>s+d.units,0).toFixed(2);
    const actualGMV = +daily.reduce((s,d)=>s+d.gmv,0).toFixed(2);
    const adsActual = +daily.reduce((s,d)=>s+d.ads,0).toFixed(2);
    const promoActual = +daily.reduce((s,d)=>s+d.promo,0).toFixed(2);
    const mktActual = +(adsActual+promoActual).toFixed(2);

    const targetUnits = +(r.targetUnits*factor).toFixed(2);
    const targetGMV = +(r.targetGMV*factor).toFixed(2);
    const adsTarget = +(r.adsTarget*factor).toFixed(2);
    const promoTarget = +(r.promoTarget*factor).toFixed(2);
    const mktTarget = +(adsTarget+promoTarget).toFixed(2);

    const gmvRunrateProj = daysElapsedInRange ? actualGMV/daysElapsedInRange*daysInRange : 0;
    const gmvRunratePct = targetGMV ? +(gmvRunrateProj/targetGMV*100).toFixed(1) : 0;
    const mktRunrateProj = daysElapsedInRange ? mktActual/daysElapsedInRange*daysInRange : 0;
    const mktRunratePct = mktTarget ? +(mktRunrateProj/mktTarget*100).toFixed(1) : 0;

    return {...r, daily, actualUnits, actualGMV, adsActual, promoActual, mktActual,
      targetUnits, targetGMV, adsTarget, promoTarget, mktTarget,
      gmvRunrateProj, gmvRunratePct, mktRunrateProj, mktRunratePct, ...gvStats(daily)};
  });
}

function applyQuickFilters(rows){
  const invOnly = document.getElementById('qfInvPositive').checked;
  const rrOnly = document.getElementById('qfRunratePositive').checked;
  if(!invOnly && !rrOnly) return rows;
  return rows.filter(r=>{
    if(invOnly && (r.salableY4A + r.salableAMZ) <= 0) return false;
    if(rrOnly && r.gmvRunratePct === 0) return false;
    return true;
  });
}

function aggregate(rows, key){
  const groups = {};
  rows.forEach(r=>{
    const k = r[key] || 'Unclassified';
    if(!groups[k]) groups[k] = {name:k, targetGMV:0, actualGMV:0, mktTarget:0, mktActual:0, targetUnits:0, actualUnits:0, skuCount:0,
      adsTarget:0, adsActual:0, promoTarget:0, promoActual:0, gmvRunrateProj:0, mktRunrateProj:0, inv:0};
    const g = groups[k];
    g.skuCount++; g.targetGMV+=r.targetGMV; g.actualGMV+=r.actualGMV;
    g.mktTarget+=r.mktTarget; g.mktActual+=r.mktActual; g.targetUnits+=r.targetUnits; g.actualUnits+=r.actualUnits;
    g.adsTarget+=r.adsTarget; g.adsActual+=r.adsActual; g.promoTarget+=r.promoTarget; g.promoActual+=r.promoActual;
    g.gmvRunrateProj+=r.gmvRunrateProj; g.mktRunrateProj+=r.mktRunrateProj;
    g.inv += (r.salableY4A||0) + (r.salableAMZ||0);
  });
  return Object.values(groups).sort((a,b)=>b.targetGMV-a.targetGMV);
}

function runrateProj(actual){ return EFFECTIVE_DAYS_ELAPSED ? actual/EFFECTIVE_DAYS_ELAPSED*EFFECTIVE_DAYS_TOTAL : 0; }
function runratePct(actual, target){ const p = runrateProj(actual); return target ? p/target*100 : 0; }

let mocBandFilter = null;

// One filter chip of the SKU Breakdown filter panel (Inventory health / Action code / issue). A real button:
// keyboard operable, aria-pressed for the state. --c = dot colour, --bg = tint when selected.
function filterChip(attr, val, label, n, c, bg, active, title){
  return `<button type="button" class="fchip${n ? '' : ' zero'}" ${attr}="${val}" aria-pressed="${active}" style="--c:${c};--bg:${bg}"${title ? ` title="${title}"` : ''}><span class="n">${n}</span>${label}</button>`;
}
// the chips are rebuilt on every render: keep the keyboard focus on the chip that was used
function refocus(box, attr, val){ const el = box.querySelector(`[${attr}="${val}"]`); if(el) el.focus(); }

function renderMocStrip(rows){
  const order = [
    {band:'OOS', color:COLOR.red, bg:'#FBEAEA'},
    {band:'DOC <14d', color:COLOR.red, bg:'#FBEAEA'},
    {band:'DOC 14–30d', color:COLOR.amber, bg:'#FBF3DF'},
    {band:'DOC 30–90d', color:COLOR.green, bg:'#E7F5EE'},
    {band:'DOC >90d', color:COLOR.navy, bg:'#E9EEF5'},
    {band:'N/A', color:'#66707C', bg:'#EEF1F5'},
  ];
  const counts = {};
  rows.forEach(r=>{ counts[r.docBand] = (counts[r.docBand]||0)+1; });
  document.getElementById('mocStrip').innerHTML = order.map(o=>
    filterChip('data-band', o.band, o.band, counts[o.band]||0, o.color, o.bg, mocBandFilter === o.band)).join('');
}

document.getElementById('mocStrip').addEventListener('click', (e)=>{
  const chip = e.target.closest('.fchip');
  if(!chip || !chip.dataset.band) return;
  const band = chip.dataset.band;
  mocBandFilter = (mocBandFilter === band) ? null : band;
  renderAll();
  refocus(e.currentTarget, 'data-band', band);
});

// ---- Action Code Summary (Sales Performance tab) ----------------------
// Independent rule-based flags over the same trend/DOC/ads fields already
// computed per-row in loadMonth(). Unlike suggestAction() (one verdict per
// SKU, used in the Product Performance detail table), these can overlap —
// a SKU can be both "low cover" and "ads still running" at once, which is
// exactly the kind of cross-cutting question Rachel asked for.
let actionCodeFilter = null;

const ACTION_FLAGS = [
  {key:'oos', label:'OOS — restock now', color:COLOR.red, bg:'#FBEAEA',
    test:r=>r.docBand==='OOS'},
  {key:'lowcover_ads', label:'Low cover (<14d) + ads still running', color:COLOR.red, bg:'#FBEAEA',
    test:r=>(r.docBand==='OOS'||r.docBand==='DOC <14d') && r.adsActual>0},
  {key:'overstock_noads', label:'Overstock (>90d) + no ads/promo pushed', color:COLOR.navy, bg:'#E9EEF5',
    test:r=>r.docBand==='DOC >90d' && !(r.adsActual>0) && !(r.promoActual>0)},
  {key:'declining_hightacos', label:'Declining + high TACOS (>15%)', color:COLOR.amber, bg:'#FBF3DF',
    test:r=>r.trendLabel==='Declining' && r.actualGMV>0 && (r.adsActual/r.actualGMV*100)>15},
  {key:'declining_noads', label:'Declining + no ads running', color:COLOR.amber, bg:'#FBF3DF',
    test:r=>r.trendLabel==='Declining' && !(r.adsActual>0)},
  {key:'growing', label:'Growing — scale candidate', color:COLOR.green, bg:'#E7F5EE',
    test:r=>r.trendLabel==='Growing'},
];

function renderActionCodeStrip(rows){
  document.getElementById('actionCodeStrip').innerHTML = ACTION_FLAGS.map(f=>
    filterChip('data-code', f.key, f.label, rows.filter(f.test).length, f.color, f.bg, actionCodeFilter === f.key)).join('');
}

document.getElementById('actionCodeStrip').addEventListener('click', (e)=>{
  const chip = e.target.closest('.fchip');
  if(!chip || !chip.dataset.code) return;
  const code = chip.dataset.code;
  actionCodeFilter = (actionCodeFilter === code) ? null : code;
  renderAll();
  refocus(e.currentTarget, 'data-code', code);
});

// ---- SKU Breakdown header: "n / m SKU", the active issue filter (set from the home page alerts) and one
// "clear" for every filter of the panel (DOC bucket, Action code, issue, the two toggles)
function renderSbMeta(shown, total){
  const issue = window.V2 && V2.issueInfo ? V2.issueInfo() : null;
  const invOn = document.getElementById('qfInvPositive').checked, rrOn = document.getElementById('qfRunratePositive').checked;
  document.getElementById('sbCount').textContent = shown === total ? total + ' SKU' : shown + ' / ' + total + ' SKU';
  document.getElementById('sbIssueSlot').innerHTML = issue
    ? `<button type="button" class="fchip" data-clear-issue="1" aria-pressed="true" style="--c:${COLOR.amber};--bg:#FBF3DF" title="Đang lọc theo vấn đề từ trang chủ — bấm để bỏ">Vấn đề: ${issue.label} <span aria-hidden="true">&times;</span></button>` : '';
  document.getElementById('sbClear').hidden = !(mocBandFilter || actionCodeFilter || issue || invOn || rrOn);
}
function clearSbFilters(){
  mocBandFilter = null; actionCodeFilter = null;
  document.getElementById('qfInvPositive').checked = false;
  document.getElementById('qfRunratePositive').checked = false;
  if(window.V2 && V2.setIssue) V2.setIssue(null);
}
document.getElementById('sbIssueSlot').addEventListener('click', (e)=>{
  if(!e.target.closest('[data-clear-issue]')) return;
  if(window.V2 && V2.setIssue) V2.setIssue(null);
  renderAll();
});
document.getElementById('sbClear').addEventListener('click', ()=>{ clearSbFilters(); renderAll(); });

function renderKPIs(rows, fullRows){
  const t = { targetGMV:0, actualGMV:0, mktTarget:0, mktActual:0, targetUnits:0, actualUnits:0 };
  rows.forEach(r=>{ t.targetGMV+=r.targetGMV; t.actualGMV+=r.actualGMV; t.mktTarget+=r.mktTarget; t.mktActual+=r.mktActual; t.targetUnits+=r.targetUnits; t.actualUnits+=r.actualUnits; });
  const mktGmvTargetPct = t.targetGMV ? t.mktTarget/t.targetGMV*100 : 0;
  const mktGmvActualPct = t.actualGMV ? t.mktActual/t.actualGMV*100 : 0;
  const mktGmvIndex = mktGmvTargetPct ? mktGmvActualPct/mktGmvTargetPct*100 : 0;

  const periodLabel = RANGE_ACTIVE ? RANGE_LABEL : ('Full-month ' + monthLabel(document.getElementById('fMonth').value));
  const stretch = stretchActive();
  const st = stretch ? 'Stretch ' : '';
  document.getElementById('targetSectionTitle').textContent = periodLabel;   // the Base / Stretch switch in front of it names the target
  document.getElementById('actualSectionTitle').textContent = (RANGE_ACTIVE
    ? ('Actual — ' + RANGE_LABEL + ' (with run-rate projection)')
    : 'Actual — Month-to-date (with run-rate projection)') + (stretch ? ' · vs stretch target' : '');

  const kc = 'kpi target' + (stretch ? ' stretch' : '');
  document.getElementById('kpiTargetRow').innerHTML = `
    <div class="${kc}"><div class="lbl">${st}GMV Target</div><div class="val">${fmtMoney(t.targetGMV)}</div><div class="sub">${periodLabel}</div></div>
    <div class="${kc}"><div class="lbl">${stretch ? 'Stretch Marketing Budget' : 'Marketing Budget Target'}</div><div class="val">${fmtMoney(t.mktTarget)}</div><div class="sub">Ads + Promo, ${RANGE_ACTIVE?'this range':'full month'}</div></div>
    <div class="${kc}"><div class="lbl">% MKT / GMV ${stretch ? 'Stretch' : 'Target'}</div><div class="val">${mktGmvTargetPct.toFixed(1)}%</div><div class="sub">Planned marketing efficiency</div></div>
    <div class="${kc}"><div class="lbl">${st}Target Sales Units</div><div class="val">${fmtInt(t.targetUnits)}</div><div class="sub">${periodLabel}</div></div>
  `;

  const gmvRR = runratePct(t.actualGMV, t.targetGMV);
  const mktRR = runratePct(t.mktActual, t.mktTarget);
  const unitsRR = runratePct(t.actualUnits, t.targetUnits);
  const mktIdxClamped = Math.max(0, Math.min(200, mktGmvIndex));

  // "Today Must Gain" is always a full-month daily pace, regardless of any
  // date-range filter on the table/charts above — so it's computed from
  // fullRows (pic/PL-filtered only) rather than the range-scoped `rows`.
  const fullTargetGMV = (fullRows||rows).reduce((s,r)=>s+r.targetGMV, 0);
  const daysInMonth = DATA.daysInMonth;
  const gmvLiteral = t.targetGMV ? t.actualGMV/t.targetGMV*100 : 0;
  const mktLiteral = t.mktTarget ? t.mktActual/t.mktTarget*100 : 0;
  const unitsLiteral = t.targetUnits ? t.actualUnits/t.targetUnits*100 : 0;
  const gmvMustToday = daysInMonth ? fullTargetGMV/daysInMonth : 0;

  const mktProjected = runrateProj(t.mktActual);
  const mktDiff = t.mktTarget - mktProjected;
  document.getElementById('hdrMustGain').textContent = fmtMoney(gmvMustToday);
  const mktStatusEl = document.getElementById('hdrMktStatus');
  if(t.mktTarget){
    mktStatusEl.innerHTML = mktDiff >= 0
      ? `Marketing budget: <b>${fmtMoney(mktDiff)}</b> under (forecast)`
      : `Marketing budget: <b>${fmtMoney(Math.abs(mktDiff))}</b> over (forecast)`;
  } else { mktStatusEl.textContent = ''; }

  document.getElementById('kpiActualRow').innerHTML = `
    <div class="gkpi">
      <div class="lbl">GMV Actual</div><div class="gaugewrap"><canvas id="gGMV"></canvas></div>
      <div class="figures">Actual <b>${fmtMoney(t.actualGMV)}</b> / Target ${fmtMoney(t.targetGMV)}</div>
      <div class="gauge-caption"><span class="dash"></span>forecast run-rate ${gmvRR.toFixed(0)}%</div>
    </div>
    <div class="gkpi">
      <div class="lbl">Marketing $ Actual</div><div class="gaugewrap"><canvas id="gMKT"></canvas></div>
      <div class="figures">Actual <b>${fmtMoney(t.mktActual)}</b> / Target ${fmtMoney(t.mktTarget)}</div>
      <div class="gauge-caption"><span class="dash"></span>forecast run-rate ${mktRR.toFixed(0)}%</div>
    </div>
    <div class="gkpi">
      <div class="lbl">% MKT/GMV Actual (Index)</div><div class="gaugewrap"><canvas id="gIDX"></canvas></div>
      <div class="figures">Actual <b>${mktGmvActualPct.toFixed(1)}%</b> vs Target ${mktGmvTargetPct.toFixed(1)}%</div>
      <div class="gauge-caption">&lt;100% = more efficient than planned</div>
    </div>
    <div class="gkpi">
      <div class="lbl">Sales Units Actual</div><div class="gaugewrap"><canvas id="gUNIT"></canvas></div>
      <div class="figures">Actual <b>${fmtInt(t.actualUnits)}</b> / Target ${fmtInt(t.targetUnits)}</div>
      <div class="gauge-caption"><span class="dash"></span>forecast run-rate ${unitsRR.toFixed(0)}%</div>
    </div>
  `;

  if(charts.gGMV) charts.gGMV.destroy();
  if(charts.gMKT) charts.gMKT.destroy();
  if(charts.gIDX) charts.gIDX.destroy();
  if(charts.gUNIT) charts.gUNIT.destroy();
  charts.gGMV = makeGauge('gGMV', gmvLiteral, gmvRR, false);
  charts.gMKT = makeGauge('gMKT', mktLiteral, mktRR, false);
  charts.gIDX = makeGauge('gIDX', mktIdxClamped, null, true, mktGmvIndex, 'index');
  charts.gUNIT = makeGauge('gUNIT', unitsLiteral, unitsRR, false);
}

function makeGauge(canvasId, literalPct, markerPct, lowerIsBetter, displayValOverride, subText){
  const clamped = Math.max(0, Math.min(100, literalPct));
  const expectedPct = EFFECTIVE_DAYS_TOTAL ? (EFFECTIVE_DAYS_ELAPSED/EFFECTIVE_DAYS_TOTAL*100) : 100;
  const paceRatio = expectedPct ? (literalPct/expectedPct*100) : literalPct;
  const color = zoneColor(lowerIsBetter ? literalPct : paceRatio, lowerIsBetter);
  const shown = (displayValOverride!==undefined ? displayValOverride : literalPct);
  const hasMarker = (markerPct!==null && markerPct!==undefined);
  return new Chart(document.getElementById(canvasId), {
    type:'doughnut',
    data:{ datasets:[{ data:[clamped, 100-clamped], backgroundColor:[color, '#EEF1F5'], borderWidth:0 }] },
    options:{
      circumference:180, rotation:270, cutout:'72%', responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{display:false}, tooltip:{enabled:false},
        centerText:{ text: shown.toFixed(1)+'%', sub: subText || 'of target', color: color },
        gaugeMarker: hasMarker ? { pct: markerPct, color: COLOR.navy } : undefined }
    }
  });
}

function barChart(ctx, labels, target, actual){
  return new Chart(ctx, {
    type:'bar',
    data:{ labels, datasets:[
      {label:'Target', data:target, backgroundColor: COLOR.grey, borderRadius:4, barThickness:12},
      {label:'Actual MTD', data:actual, backgroundColor: COLOR.orange, borderRadius:4, barThickness:12},
    ]},
    options:{
      indexAxis:'y', responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{position:'bottom', labels:{boxWidth:10, font:{size:10.5, family:'Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'}}} },
      scales:{ x:{ grid:{color:COLOR.line} }, y:{ grid:{display:false} } }
    }
  });
}

// PIC Progress summary table (replaces the old GMV/MKT bar-chart pair).
// Colors on Actual-side metrics reuse zoneColor() — the same ahead/on-track/
// behind (green>=95/amber>=70/red<70) and lower-is-better (MKT/GMV index)
// bands already used for the gauges above and the Ads Performance tab.
let picSortKey = 'targetGMV', picSortDir = -1; // default: highest GMV target first

function renderPicProgressTable(byPic){
  const derived = byPic.map(g=>{
    const gmvProgressPct = g.targetGMV ? g.actualGMV/g.targetGMV*100 : 0;
    const gmvRunratePct = g.targetGMV ? g.gmvRunrateProj/g.targetGMV*100 : 0;
    const gmvRemaining = g.targetGMV - g.actualGMV;
    const mktSpentPct = g.mktTarget ? g.mktActual/g.mktTarget*100 : 0;
    const targetMktGmvPct = g.targetGMV ? g.mktTarget/g.targetGMV*100 : 0;
    const currentMktGmvPct = g.actualGMV ? g.mktActual/g.actualGMV*100 : 0;
    const mktGmvIndex = targetMktGmvPct ? currentMktGmvPct/targetMktGmvPct*100 : 0;
    const adsSpentPct = g.adsTarget ? g.adsActual/g.adsTarget*100 : 0;
    const promoSpentPct = g.promoTarget ? g.promoActual/g.promoTarget*100 : 0;
    return {...g, gmvProgressPct, gmvRunratePct, gmvRemaining, mktSpentPct, targetMktGmvPct, currentMktGmvPct, mktGmvIndex, adsSpentPct, promoSpentPct};
  });

  const sorted = [...derived].sort((a,b)=>{
    let va = a[picSortKey], vb = b[picSortKey];
    if(typeof va === 'string') return picSortDir*va.localeCompare(vb);
    return picSortDir*((va||0)-(vb||0));
  });

  document.getElementById('picProgressTbody').innerHTML = sorted.map(g=>{
    const progColor = zoneColor(g.gmvProgressPct, false);
    const rrColor = zoneColor(g.gmvRunratePct, false);
    const spentColor = zoneColor(g.mktSpentPct, false);
    const idxColor = zoneColor(g.mktGmvIndex, true);
    const adsColor = zoneColor(g.adsSpentPct, false);
    const promoColor = zoneColor(g.promoSpentPct, false);
    return `<tr>
      <td><a href="#" class="pic-link" data-pic="${String(g.name).replace(/"/g,'&quot;')}" title="Lọc toàn tab theo ${String(g.name).replace(/"/g,'&quot;')}" style="color:var(--navy);font-weight:800;text-decoration:none;border-bottom:1px dashed var(--navy)">${g.name}</a>${document.getElementById('fPic').value===g.name?' <span class="badge amber">đang lọc</span>':''}</td>
      <td class="num">${fmtMoney(g.targetGMV)}</td>
      <td class="num" style="color:${progColor};font-weight:700">${fmtMoney2(g.actualGMV)}</td>
      <td class="num" style="color:${progColor};font-weight:700">${g.gmvProgressPct.toFixed(0)}%</td>
      <td class="num" style="color:${rrColor};font-weight:700">${g.gmvRunratePct.toFixed(0)}%</td>
      <td class="num">${fmtMoney(g.gmvRemaining)}</td>
      <td class="num">${fmtMoney(g.mktTarget)}</td>
      <td class="num" style="color:${spentColor};font-weight:700">${fmtMoney2(g.mktActual)}</td>
      <td class="num" style="color:${spentColor};font-weight:700">${g.mktSpentPct.toFixed(0)}%</td>
      <td class="num">${g.targetMktGmvPct.toFixed(1)}%</td>
      <td class="num" style="color:${idxColor};font-weight:700">${g.currentMktGmvPct.toFixed(1)}%</td>
      <td class="num">${fmtMoney(g.adsTarget)}</td>
      <td class="num" style="color:${adsColor};font-weight:700">${fmtMoney2(g.adsActual)}</td>
      <td class="num">${fmtMoney(g.promoTarget)}</td>
      <td class="num" style="color:${promoColor};font-weight:700">${g.promoSpentPct.toFixed(0)}%</td>
    </tr>`;
  }).join('') || '<tr><td colspan="15" style="text-align:center;padding:20px;color:#66707C">No data</td></tr>';
}

document.querySelectorAll('#picProgressTable thead th').forEach(th=>{
  th.addEventListener('click', ()=>{
    const k = th.dataset.k;
    if(picSortKey===k) picSortDir *= -1; else { picSortKey=k; picSortDir=-1; }
    renderAll();
  });
});

// Click a PIC name: filter the whole Tracking tab to that PIC (click again to clear)
document.getElementById('picProgressTbody').addEventListener('click', (e)=>{
  const a = e.target.closest('.pic-link');
  if(!a) return;
  e.preventDefault();
  const sel = document.getElementById('fPic');
  sel.value = sel.value === a.dataset.pic ? '' : a.dataset.pic;
  updateDependentSelects();
  renderAll();
  if(sel.value) document.getElementById('plProgressTable').scrollIntoView({behavior:'smooth', block:'start'});
});

// Product Line Progress summary table (replaces the old GMV/MKT bar-chart
// pair). % STR (Sell-Through Rate) is a proxy = actual units sold / (actual
// units sold + current on-hand inventory), since we don't keep a
// beginning-of-month inventory snapshot to compute a "true" sell-through.
let plSortKey = 'targetGMV', plSortDir = -1; // default: highest GMV target first

function renderPlProgressTable(byMain){
  const derived = byMain.map(g=>{
    const gmvProgressPct = g.targetGMV ? g.actualGMV/g.targetGMV*100 : 0;
    const gmvRunratePct = g.targetGMV ? g.gmvRunrateProj/g.targetGMV*100 : 0;
    const targetMktGmvPct = g.targetGMV ? g.mktTarget/g.targetGMV*100 : 0;
    const actualMktGmvPct = g.actualGMV ? g.mktActual/g.actualGMV*100 : 0;
    const mktGmvProgressPct = targetMktGmvPct ? actualMktGmvPct/targetMktGmvPct*100 : 0;
    const strDenom = (g.actualUnits||0) + (g.inv||0);
    const strPct = strDenom ? (g.actualUnits||0)/strDenom*100 : 0;
    return {...g, gmvProgressPct, gmvRunratePct, targetMktGmvPct, actualMktGmvPct, mktGmvProgressPct, strPct};
  });

  const sorted = [...derived].sort((a,b)=>{
    let va = a[plSortKey], vb = b[plSortKey];
    if(typeof va === 'string') return plSortDir*va.localeCompare(vb);
    return plSortDir*((va||0)-(vb||0));
  });

  document.getElementById('plProgressTbody').innerHTML = sorted.map(g=>{
    const progColor = zoneColor(g.gmvProgressPct, false);
    const rrColor = zoneColor(g.gmvRunratePct, false);
    const mktProgColor = zoneColor(g.mktGmvProgressPct, true);
    const strColor = zoneColor(g.strPct, false);
    return `<tr class="pl-row" data-name="${g.name.replace(/"/g,'&quot;')}" style="cursor:pointer" title="Click to filter SKU Breakdown to ${g.name}">
      <td><b>${g.name}</b></td>
      <td class="num">${fmtMoney(g.targetGMV)}</td>
      <td class="num" style="color:${progColor};font-weight:700">${fmtMoney2(g.actualGMV)}</td>
      <td class="num" style="color:${progColor};font-weight:700">${g.gmvProgressPct.toFixed(0)}%</td>
      <td class="num" style="color:${rrColor};font-weight:700">${g.gmvRunratePct.toFixed(0)}%</td>
      <td class="num">${g.targetMktGmvPct.toFixed(1)}%</td>
      <td class="num">${g.actualMktGmvPct.toFixed(1)}%</td>
      <td class="num" style="color:${mktProgColor};font-weight:700">${g.mktGmvProgressPct.toFixed(0)}%</td>
      <td class="num" style="color:${strColor};font-weight:700">${g.strPct.toFixed(0)}%</td>
    </tr>`;
  }).join('') || '<tr><td colspan="9" style="text-align:center;padding:20px;color:#66707C">No data</td></tr>';
}

document.querySelectorAll('#plProgressTable thead th').forEach(th=>{
  th.addEventListener('click', ()=>{
    const k = th.dataset.k;
    if(plSortKey===k) plSortDir *= -1; else { plSortKey=k; plSortDir=-1; }
    renderAll();
  });
});

// Clicking a Product Line row jumps the Main PL filter to that line and
// scrolls down to the (now-filtered) SKU Breakdown table.
document.getElementById('plProgressTbody').addEventListener('click', (e)=>{
  const tr = e.target.closest('.pl-row');
  if(!tr) return;
  // Clear PIC first so the Main PL option list isn't pre-narrowed and the
  // clicked line is guaranteed to exist as an option, then select it.
  document.getElementById('fPic').value = '';
  updateDependentSelects();
  const mplSel = document.getElementById('fMainPL');
  mplSel.value = tr.dataset.name;
  updateDependentSelects();
  renderAll();
  document.getElementById('skuTable').scrollIntoView({behavior:'smooth', block:'start'});
});

function renderCharts(rows){
  const byPic = aggregate(rows,'pic');
  renderPicProgressTable(byPic);

  const byMain = aggregate(rows,'mainPL');
  renderPlProgressTable(byMain);

  const dailyMap = {};
  rows.forEach(r=> (r.daily||[]).forEach(pt=>{
    if(!dailyMap[pt.date]) dailyMap[pt.date] = {date:pt.date, gmv:0, mkt:0, ads:0, promo:0, units:0, adsGmv:0, adsUnits:0, impressions:0, clicks:0, glanceViews:0, returns:0};
    const d = dailyMap[pt.date];
    d.gmv += pt.gmv; d.mkt += pt.mkt; d.ads += pt.ads||0; d.promo += pt.promo||0;
    d.units += pt.units||0; d.adsGmv += pt.adsGmv||0; d.adsUnits += pt.adsUnits||0;
    d.impressions += pt.impressions||0; d.clicks += pt.clicks||0; d.glanceViews += pt.glanceViews||0; d.returns += pt.returns||0;
  }));
  lastDailyArr = Object.values(dailyMap).sort((a,b)=>a.date.localeCompare(b.date));
  renderDailyChart();
}

// Daily Trends chart — one horizontally-scrollable Chart.js instance reused
// across 5 toggle-able "views" so a single chart can surface GMV, units,
// MKT fee, ads $, promo $, organic vs ads GMV, and (where the data exists)
// Glance Views / Conversion Rate, without cramming a long month.
let lastDailyArr = [];
let dailyChartView = 'gmvMkt';
const DAILY_CHART_HINTS = {
  gmvMkt: 'Columns = GMV per day &middot; Line = total Marketing fee (Ads + Promo) per day &middot; Scroll horizontally on long months',
  gmvBreakdown: 'Cột = Tổng GMV, chia 2 màu: xám Organic, cam Ads GMV (tối đa bằng Tổng) &middot; Tam giác đỏ &quot;+x&quot; = phần Ads ghi nhận vượt Tổng (Amazon tính theo ngày click, cửa sổ 7–14 ngày, gồm halo; không phải return) &middot; Đường = % GMV từ Ads',
  spend: 'Columns = Ads $ vs Promo $ per day &middot; Line = combined Marketing fee (Ads + Promo)',
  units: 'Cột = Tổng units, chia 2 màu: xám Organic, cam units từ Ads (tối đa bằng Tổng) &middot; Tam giác đỏ &quot;+x&quot; = phần Ads ghi nhận vượt Tổng (attribution theo ngày click, không phải return) &middot; Đường = ASP',
  glance: 'Columns = Glance Views per day (Amazon detail-page views) &middot; Line = Conversion Rate (Units &divide; Glance Views). Ngày chưa có glance view để trống; ngày file daily chưa chốt traffic dùng GV tạm từ file hourly.',
};

let dailyGrain = 'day';
function renderDailyChart(){
  if(window.V2 && V2.dailyTrend && typeof Plotly !== 'undefined'){
    const rt = (dailyChartView === 'units' || dailyChartView === 'gmvBreakdown') && lastDailyArr.some(d => d.returns > 0) ? ' &middot; Cột tím dưới 0 = Return' + (dailyChartView === 'units' ? ' (units)' : ' (GMV ước tính = units return × ASP ngày)') + ', chỉ có ở ngày đã có file daily' : '';
    document.getElementById('dailyChartHint').innerHTML = DAILY_CHART_HINTS[dailyChartView] + rt + ' &middot; Kéo khung ở thanh bên dưới chart để chọn giai đoạn';
    V2.dailyTrend(lastDailyArr, dailyChartView, dailyGrain, 'dailyPlot');
    return;
  }
  document.getElementById('dailyChartLegacy').hidden = false;
  if(charts.daily) charts.daily.destroy();
  const dailyArr = lastDailyArr;
  const labels = dailyArr.map(d=>d.date);

  document.getElementById('dailyChartHint').innerHTML = DAILY_CHART_HINTS[dailyChartView];

  // Widen the scroll container on long months (~34px/day) so bars never get
  // crammed; short months just fill the card at 100% width.
  const inner = document.getElementById('chartDailyInner');
  inner.style.width = Math.max(100, dailyArr.length*3.4) + '%';

  let datasets, scales;
  if(dailyChartView === 'gmvBreakdown'){
    const organic = dailyArr.map(d=>+(d.gmv-d.adsGmv).toFixed(2));
    const adsGmv = dailyArr.map(d=>+d.adsGmv.toFixed(2));
    datasets = [
      {type:'bar', label:'Organic GMV', data:organic, backgroundColor:COLOR.grey, yAxisID:'y', stack:'gmv', borderRadius:4, order:2},
      {type:'bar', label:'Ads GMV', data:adsGmv, backgroundColor:COLOR.orange, yAxisID:'y', stack:'gmv', borderRadius:4, order:2},
      {type:'line', label:'Total GMV', data:dailyArr.map(d=>+d.gmv.toFixed(2)), borderColor:COLOR.navy, backgroundColor:COLOR.navy, yAxisID:'y', tension:.3, pointRadius:3, pointBackgroundColor:COLOR.navy, order:1},
    ];
    scales = { y:{ position:'left', grid:{color:COLOR.line}, title:{display:true,text:'GMV $',font:{size:10}}, stacked:true } };
  } else if(dailyChartView === 'spend'){
    datasets = [
      {type:'bar', label:'Ads $', data:dailyArr.map(d=>+d.ads.toFixed(2)), backgroundColor:COLOR.orange, yAxisID:'y', borderRadius:4, order:3},
      {type:'bar', label:'Promo $', data:dailyArr.map(d=>+d.promo.toFixed(2)), backgroundColor:COLOR.grey, yAxisID:'y', borderRadius:4, order:3},
      {type:'line', label:'Marketing fee $ (Ads + Promo)', data:dailyArr.map(d=>+d.mkt.toFixed(2)), borderColor:COLOR.navy, backgroundColor:COLOR.navy, yAxisID:'y', tension:.3, pointRadius:3, pointBackgroundColor:COLOR.navy, order:1},
    ];
    scales = { y:{ position:'left', grid:{color:COLOR.line}, title:{display:true,text:'$',font:{size:10}} } };
  } else if(dailyChartView === 'units'){
    datasets = [
      {type:'bar', label:'Units sold', data:dailyArr.map(d=>+d.units.toFixed(0)), backgroundColor:COLOR.grey, yAxisID:'y', borderRadius:4, order:2},
      {type:'line', label:'Ads-driven units', data:dailyArr.map(d=>+d.adsUnits.toFixed(0)), borderColor:COLOR.orange, backgroundColor:COLOR.orange, yAxisID:'y', tension:.3, pointRadius:3, pointBackgroundColor:COLOR.orange, order:1},
    ];
    scales = { y:{ position:'left', grid:{color:COLOR.line}, title:{display:true,text:'Units',font:{size:10}} } };
  } else if(dailyChartView === 'glance'){
    // days without glance views stay blank (no stand-in from ad impressions / clicks)
    const gv = d => d.glanceViews > 0 ? d.glanceViews : null;
    const cvr = dailyArr.map(d=> d.glanceViews > 0 ? +(d.units/d.glanceViews*100).toFixed(2) : null);
    datasets = [
      {type:'bar', label:'Glance Views', data:dailyArr.map(d=>gv(d) === null ? null : +gv(d).toFixed(0)), backgroundColor:COLOR.grey, yAxisID:'y', borderRadius:4, order:2},
      {type:'line', label:'Conversion Rate %', data:cvr, borderColor:COLOR.navy, backgroundColor:COLOR.navy, yAxisID:'y1', tension:.3, pointRadius:3, pointBackgroundColor:COLOR.navy, order:1},
    ];
    scales = {
      y:{ position:'left', grid:{color:COLOR.line}, title:{display:true,text:'Glance Views',font:{size:10}} },
      y1:{ position:'right', grid:{display:false}, title:{display:true,text:'Conversion Rate %',font:{size:10}}, ticks:{callback:v=>v+'%'} },
    };
  } else { // gmvMkt (default)
    const dailyPctMktGmv = dailyArr.map(d=> d.gmv ? +(d.mkt/d.gmv*100).toFixed(2) : 0);
    datasets = [
      {type:'bar', label:'GMV', data:dailyArr.map(d=>+d.gmv.toFixed(2)), backgroundColor:COLOR.grey, yAxisID:'y', borderRadius:4, order:3},
      {type:'line', label:'Marketing fee $', data:dailyArr.map(d=>+d.mkt.toFixed(2)), borderColor:COLOR.orange, backgroundColor:COLOR.orange, yAxisID:'y1', tension:.3, pointRadius:4, pointBackgroundColor:COLOR.orange, order:1},
      {type:'line', label:'% MKT/GMV', data:dailyPctMktGmv, borderColor:COLOR.navy, backgroundColor:COLOR.navy, borderDash:[5,3], yAxisID:'y2', tension:.3, pointRadius:3, pointBackgroundColor:COLOR.navy, order:0},
    ];
    scales = {
      y:{ position:'left', grid:{color:COLOR.line}, title:{display:true,text:'GMV $',font:{size:10}} },
      y1:{ position:'right', grid:{display:false}, title:{display:true,text:'Marketing fee $',font:{size:10}} },
      y2:{ position:'right', grid:{display:false}, title:{display:true,text:'% MKT/GMV',font:{size:10}}, ticks:{callback:v=>v+'%'} },
    };
  }

  charts.daily = new Chart(document.getElementById('chartDaily'), {
    data:{ labels, datasets },
    options:{ responsive:true, maintainAspectRatio:false, layout:{padding:{top:14}},
      plugins:{ legend:{position:'bottom', labels:{boxWidth:10,font:{size:10.5,family:'Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif'}}} },
      scales
    }
  });
}

document.getElementById('dailyGrainToggle').addEventListener('click', (e)=>{
  const btn = e.target.closest('.cv-btn'); if(!btn) return;
  document.querySelectorAll('#dailyGrainToggle .cv-btn').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active'); dailyGrain = btn.dataset.grain; renderDailyChart();
});
document.getElementById('dailyChartToggle').addEventListener('click', (e)=>{
  const btn = e.target.closest('.cv-btn');
  if(!btn) return;
  document.querySelectorAll('#dailyChartToggle .cv-btn').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  dailyChartView = btn.dataset.view;
  renderDailyChart();
});

// Glance views and CR (units on days that have glance views ÷ glance views) from a SKU's daily[]
function gvStats(daily){
  let gv = 0, gvUnits = 0;
  (daily||[]).forEach(d=>{ if(d.glanceViews > 0){ gv += d.glanceViews; gvUnits += Math.max(0, d.units); } }); // returns (negative units) do not count
  return { glanceViews: gv, cr: gv ? +(gvUnits/gv*100).toFixed(2) : null };
}
let lastSortedRows = [];
function renderTable(rows){
  const sorted = [...rows].sort((a,b)=>{
    const va=a[sortKey], vb=b[sortKey];
    if(typeof va === 'string') return sortDir*va.localeCompare(vb);
    return sortDir*((va||0)-(vb||0));
  });
  lastSortedRows = sorted;
  // glance views can be missing for some days (e.g. a file without the column): say which days CR covers
  const allDays = new Set(), gvDays = new Set();
  rows.forEach(r=>(r.daily||[]).forEach(d=>{ if(d.units || d.gmv) allDays.add(d.date); if(d.glanceViews > 0) gvDays.add(d.date); }));
  const gvNote = document.getElementById('skuGvNote');
  if(gvNote){
    const g = [...gvDays].sort(), dmy = iso => iso.slice(8,10) + '/' + iso.slice(5,7);
    gvNote.hidden = !allDays.size || [...allDays].every(d => gvDays.has(d));
    gvNote.textContent = !gvDays.size ? `⚠ Chưa có glance view cho ${allDays.size} ngày đang xem — cột Glance views / CR để trống.`
      : `⚠ Glance view chỉ có ${gvDays.size}/${allDays.size} ngày đang xem (${dmy(g[0])}${g.length > 1 ? ' → ' + dmy(g[g.length-1]) : ''}). CR chỉ tính trên những ngày có glance view.`;
  }
  document.getElementById('skuTbody').innerHTML = sorted.map(r=>{
    const gmvPace = paceInfo(r.gmvRunratePct);
    const mktPace = paceInfo(r.mktRunratePct);
    const flag = (!r.inTargetFile) ? '<span class="tag" style="background:#FBEAEA;color:#D64545">No target</span>' : (!r.inSalesData ? '<span class="tag" style="background:#FBF3DF;color:#B8860B">No sales data</span>' : '');
    const skuCell = r.asin
      ? `<a href="https://www.amazon.com/dp/${encodeURIComponent(r.asin)}" target="_blank" rel="noopener noreferrer" title="Open ${r.asin} on Amazon" style="color:var(--navy);font-weight:700;text-decoration:none;border-bottom:1px dashed var(--navy)">${r.sku}</a>`
      : `<b>${r.sku}</b>`;
    const docCls = r.docBand==='OOS' || r.docBand==='DOC <14d' ? 'red' : r.docBand==='DOC 14–30d' ? 'amber' : r.docBand==='DOC 30–90d' ? 'green' : 'gray';
    const docLabel = r.docDays===null ? 'N/A' : r.docDays===0 ? 'OOS' : !Number.isFinite(r.docDays) ? '∞' : Math.round(r.docDays)+'d';
    const docTitle = r.docDays===null ? 'No sales data this month to compute velocity'
      : r.docDays===0 ? 'Out of stock (0 units salable)'
      : !Number.isFinite(r.docDays) ? 'No sales in the last 7 days — has stock, will not run out at current pace'
      : `Trailing 7-day velocity: ${r.docVelocity.toFixed(2)} units/day. Projected stockout: ${r.stockoutDate}`;
    const docCell = `<span class="badge ${docCls}" title="${docTitle}">${docLabel}</span>`;
    return `<tr>
      <td>${r.pic}</td><td>${r.mainPL}</td><td>${r.subPL}</td>
      <td>${skuCell} ${flag}</td>
      <td class="name-cell" title="${(r.productName||'').replace(/"/g,'&quot;')}">${r.productName||''}</td>
      <td>${r.channel}</td><td>${r.portfolio}</td><td>${docCell}</td>
      <td class="num">${fmtInt(r.salableY4A)}</td>
      <td class="num">${fmtInt(r.salableAMZ)}</td>
      <td class="num">${fmtMoney(r.targetGMV)}</td>
      <td class="num">${fmtMoney2(r.actualGMV)}</td>
      <td><div class="progress-cell"><span class="badge ${gmvPace.cls}">${r.gmvRunratePct.toFixed(0)}%</span></div></td>
      <td class="num">${fmtMoney(r.mktTarget)}</td>
      <td class="num">${fmtMoney2(r.mktActual)}</td>
      <td><div class="progress-cell"><span class="badge ${mktPace.cls}">${r.mktRunratePct.toFixed(0)}%</span></div></td>
      <td class="num">${fmtInt(r.targetUnits)}</td>
      <td class="num">${fmtInt(r.actualUnits)}</td>
      <td style="white-space:normal;min-width:180px">${window.V2 ? V2.actionLabels(r) : ''}</td>
      <td class="num">${r.glanceViews ? fmtInt(r.glanceViews) : '—'}</td>
      <td class="num">${r.cr === null || r.cr === undefined ? '—' : r.cr.toFixed(2) + '%'}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="21" style="text-align:center;padding:24px;color:#66707C">No SKU matches the current filters</td></tr>';
}

document.querySelectorAll('#skuTable thead th').forEach(th=>{
  th.addEventListener('click', ()=>{
    const k = th.dataset.k;
    if(sortKey===k) sortDir *= -1; else { sortKey=k; sortDir=-1; }
    renderAll();
  });
});

function renderAll(){
  if(hiddenTab('sales')) return;
  syncTargetToggle();
  const baseFiltered = getFiltered();
  const filtered = applyTargetMode(baseFiltered);
  const rangedRows = applyDateRange(filtered);
  document.getElementById('resultCount').textContent = rangedRows.length + ' / ' + ROWS.length + ' SKU';
  renderMocStrip(rangedRows);
  renderActionCodeStrip(rangedRows);
  renderKPIs(rangedRows, filtered);
  renderCharts(rangedRows);
  // Lost sales / Tồn cao run on the weekly target split, which is base only
  if(window.V2 && V2.renderTrackingExtras) V2.renderTrackingExtras(stretchActive() ? applyDateRange(baseFiltered) : rangedRows);
  let tableRows = applyQuickFilters(rangedRows);
  if(mocBandFilter) tableRows = tableRows.filter(r=>r.docBand===mocBandFilter);
  if(actionCodeFilter){
    const flag = ACTION_FLAGS.find(f=>f.key===actionCodeFilter);
    if(flag) tableRows = tableRows.filter(flag.test);
  }
  if(window.V2 && V2.applyIssueFilter) tableRows = V2.applyIssueFilter(tableRows);
  renderSbMeta(tableRows.length, rangedRows.length);
  renderTable(tableRows);
  if(window.V2 && V2.issueScrollOnce && V2.issueScrollOnce()) requestAnimationFrame(()=>document.getElementById('skuTable').scrollIntoView({behavior:'smooth', block:'start'}));
}

// Export exactly what's on screen (current filters + sort) to a .xlsx file
function exportSkuTable(){
  if(!window.XLSX) return ttWithXLSX(exportSkuTable);   // SheetJS loads on first use (dash-shell.js)
  if(!lastSortedRows.length){ alert('No rows to export — adjust your filters first.'); return; }
  const tg = stretchActive() ? 'Stretch Target' : 'Target';
  const data = lastSortedRows.map(r=>({
    'PIC': r.pic, 'Main PL': r.mainPL, 'Sub PL': r.subPL, 'SKU': r.sku, 'Product Name': r.productName||'',
    'Channel': r.channel, 'Portfolio': r.portfolio,
    'DOC (days)': r.docDays===null ? 'N/A' : r.docDays===0 ? 'OOS' : !Number.isFinite(r.docDays) ? '999+' : Math.round(r.docDays),
    'DOC Band': r.docBand, 'Stockout Date': r.stockoutDate || '',
    'Inv Y4A': r.salableY4A, 'Inv AMZ': r.salableAMZ,
    [tg + ' GMV']: r.targetGMV, 'Actual GMV': r.actualGMV, 'GMV Run-rate %': +r.gmvRunratePct.toFixed(1),
    [tg + ' MKT $']: r.mktTarget, 'Actual MKT $': r.mktActual, 'MKT Run-rate %': +r.mktRunratePct.toFixed(1),
    [tg + ' Units']: r.targetUnits, 'Actual Units': r.actualUnits,
    'Glance Views': r.glanceViews || 0, 'CR %': r.cr === null || r.cr === undefined ? '' : r.cr,
  }));
  const ws = XLSX.utils.json_to_sheet(data);
  ws['!cols'] = Object.keys(data[0]).map(k => ({ wch: Math.max(k.length, 12) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'SKU Breakdown');
  const month = document.getElementById('fMonth').value || '';
  const stamp = new Date().toISOString().slice(0,10);
  XLSX.writeFile(wb, `Yes4All_SKU_Breakdown_${month}_${stamp}.xlsx`);
}

// ================= ADS PERFORMANCE =================
// KPI = always the full-month target (never prorated). Actual = summed from
// each SKU's `daily[]` entries, optionally scoped to the Actual-from/to
// range (defaults to every day loaded this month). Remain Daily and
// Timegone/Day Left always use the real calendar (DATA.daysElapsed /
// DATA.daysInMonth), independent of the Actual date-range filter.
let adsExpanded = new Set();

function adsGroupBy(rows, keyFn){
  const map = new Map();
  rows.forEach(r=>{
    const k = keyFn(r) || 'Unclassified';
    if(!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  });
  return map;
}

function adsActualsFor(rows, fromVal, toVal){
  let GMV=0, RS=0, AdsSpend=0, AdsGMV=0, AdsRS=0, Clicks=0, Impressions=0;
  rows.forEach(r=>{
    (r.daily||[]).forEach(d=>{
      if(fromVal && d.date<fromVal) return;
      if(toVal && d.date>toVal) return;
      GMV+=d.gmv; RS+=d.units; AdsSpend+=d.ads; AdsGMV+=d.adsGmv; AdsRS+=d.adsUnits;
      Clicks+=d.clicks||0; Impressions+=d.impressions||0;
    });
  });
  return {GMV:+GMV.toFixed(2), RS:+RS.toFixed(2), AdsSpend:+AdsSpend.toFixed(2), AdsGMV:+AdsGMV.toFixed(2), AdsRS:+AdsRS.toFixed(2), Clicks:+Clicks.toFixed(0), Impressions:+Impressions.toFixed(0)};
}

// Daily breakdown table (bottom of Ads Performance tab): one row per date in
// the filtered range, columns = Total GMV, Total Spend, Total Clicks, Total
// Impressions, Total Ordered Units (store-wide, not just ads-attributed),
// ACOS (ads spend / ads-attributed GMV) and TACOS (ads spend / total GMV).
function adsDailyBreakdown(rows, fromVal, toVal){
  const byDate = {};
  rows.forEach(r=>{
    (r.daily||[]).forEach(d=>{
      if(fromVal && d.date<fromVal) return;
      if(toVal && d.date>toVal) return;
      const g = byDate[d.date] = byDate[d.date] || {date:d.date, spend:0, clicks:0, impressions:0, units:0, adsGmv:0, adsUnits:0, gmv:0};
      g.spend += d.ads; g.clicks += d.clicks||0; g.impressions += d.impressions||0;
      g.units += d.units; g.adsGmv += d.adsGmv; g.adsUnits += d.adsUnits||0; g.gmv += d.gmv;
    });
  });
  return Object.values(byDate).sort((a,b)=>a.date.localeCompare(b.date)).map(g=>({
    date: g.date,
    gmv: +g.gmv.toFixed(2),
    spend: +g.spend.toFixed(2),
    clicks: +g.clicks.toFixed(0),
    impressions: +g.impressions.toFixed(0),
    units: +g.units.toFixed(0),
    ctr: g.impressions ? g.clicks/g.impressions*100 : null,
    acr: g.clicks ? g.adsUnits/g.clicks*100 : null,
    acos: g.adsGmv ? +(g.spend/g.adsGmv*100).toFixed(1) : null,
    tacos: g.gmv ? +(g.spend/g.gmv*100).toFixed(1) : null,
  }));
}

function renderAdsDailyTable(rows, fromVal, toVal){
  const daily = adsDailyBreakdown(rows, fromVal, toVal);
  document.getElementById('adsDailyBody').innerHTML = daily.map(d=>`<tr>
    <td>${d.date}</td>
    <td class="num">${fmtMoney2(d.gmv)}</td>
    <td class="num">${fmtMoney2(d.spend)}</td>
    <td class="num">${fmtInt(d.clicks)}</td>
    <td class="num">${fmtInt(d.impressions)}</td>
    <td class="num">${fmtInt(d.units)}</td>
    <td class="num">${d.ctr===null?'—':d.ctr.toFixed(2)+'%'}</td>
    <td class="num">${d.acr===null?'—':d.acr.toFixed(1)+'%'}</td>
    <td class="num">${d.acos===null?'—':d.acos.toFixed(1)+'%'}</td>
    <td class="num">${d.tacos===null?'—':d.tacos.toFixed(1)+'%'}</td>
  </tr>`).join('') || '<tr><td colspan="10" style="text-align:center;padding:20px;color:#66707C">No data in this range</td></tr>';
}

function adsKPIFor(rows){
  let GMV=0, RS=0, AdsSpend=0;
  rows.forEach(r=>{ GMV+=r.targetGMV; RS+=r.targetUnits; AdsSpend+=r.adsTarget; });
  return {GMV:+GMV.toFixed(2), RS:+RS.toFixed(2), AdsSpend:+AdsSpend.toFixed(2)};
}

function computeAdsMetrics(rows, fromVal, toVal){
  const kpi = adsKPIFor(rows);
  const act = adsActualsFor(rows, fromVal, toVal);
  const dayLeft = Math.max(0, DATA.daysInMonth - DATA.daysElapsed);

  const kpiTACOS = kpi.GMV ? kpi.AdsSpend/kpi.GMV*100 : 0;
  const actACOS = act.AdsGMV ? act.AdsSpend/act.AdsGMV*100 : 0;
  const actTACOS = act.GMV ? act.AdsSpend/act.GMV*100 : 0;
  const actPctAdsGMV = act.GMV ? act.AdsGMV/act.GMV*100 : 0;
  const actAdsCPU = act.AdsRS ? act.AdsGMV/act.AdsRS : 0;

  const remGMV = dayLeft ? (kpi.GMV-act.GMV)/dayLeft : 0;
  const remRS = dayLeft ? (kpi.RS-act.RS)/dayLeft : 0;
  const remAdsSpend = dayLeft ? (kpi.AdsSpend-act.AdsSpend)/dayLeft : 0;
  const remTACOS = remGMV ? remAdsSpend/remGMV*100 : 0;

  const achGMV = kpi.GMV ? act.GMV/kpi.GMV*100 : 0;
  const achRS = kpi.RS ? act.RS/kpi.RS*100 : 0;
  const achAdsSpend = kpi.AdsSpend ? act.AdsSpend/kpi.AdsSpend*100 : 0;
  const achTACOS = kpiTACOS ? actTACOS/kpiTACOS*100 : 0;

  return {
    kpi: {...kpi, TACOS:kpiTACOS},
    act: {...act, ACOS:actACOS, TACOS:actTACOS, pctAdsGMV:actPctAdsGMV, AdsCPU:actAdsCPU},
    remain: {GMV:remGMV, RS:remRS, AdsSpend:remAdsSpend, TACOS:remTACOS},
    achievement: {GMV:achGMV, RS:achRS, AdsSpend:achAdsSpend, TACOS:achTACOS},
  };
}

function adsGetFilteredRows(){
  const pic = document.getElementById('adsFPic').value;
  const mpl = document.getElementById('adsFMainPL').value;
  const exSpt = document.getElementById('adsExcludeSpt').checked;
  return ROWS.filter(r=> (!pic || r.pic===pic) && (!mpl || r.mainPL===mpl) && (!exSpt || !(r.channel||'').toUpperCase().includes('SPT')) && (!window.V2 || V2.matchGS(r)));
}

function pct1(v){ return (Number.isFinite(v)?v:0).toFixed(1)+'%'; }
function pct0(v){ return (Number.isFinite(v)?v:0).toFixed(0)+'%'; }

function renderAdsTimeStrip(){
  const timegone = DATA.daysElapsed, dayLeft = Math.max(0, DATA.daysInMonth-DATA.daysElapsed);
  const monthIso = document.getElementById('fMonth').value;
  const f = document.getElementById('adsFDateFrom').value || monthIso, t = document.getElementById('adsFDateTo').value || DATA.asOfDate || '';
  const dmy = d => d ? d.slice(8,10) + '/' + d.slice(5,7) : '—';
  document.getElementById('adsTimeStrip').innerHTML =
    '<span class="lbl">' + monthLabel(monthIso) + '</span>' +
    `<span class="moc-chip" style="background:#E7F5EE;color:${COLOR.green}">Actual: <span class="n" style="margin:0 3px">${dmy(f)} → ${dmy(t)}</span> (data tới ${dmy(DATA.asOfDate)})</span>` +
    (timegone > 0 && timegone < 5 ? `<span class="moc-chip" style="background:#FBF3DF;color:#B8860B">Tháng này mới có ${timegone} ngày data — chọn tháng trước ở ô Tháng để xem cả tháng</span>` : '') +
    `<span class="moc-chip" style="background:#E9EEF5;color:${COLOR.navy}"><span class="n">${timegone}</span> Timegone</span>` +
    `<span class="moc-chip" style="background:#FBF3DF;color:#B8860B"><span class="n">${dayLeft}</span> Day Left</span>` +
    `<span class="moc-chip" style="background:#EEF1F5;color:#66707C"><span class="n">${DATA.daysInMonth}</span> Days in month</span>`;
}

// Red/green verdict per metric: GMV/RS/AdsSpend judged pace-adjusted vs
// full-month target (higher=better); TACOS judged the opposite way (lower
// actual-vs-target ratio = more efficient = green). Reuses the same
// zoneColor() thresholds (95/70, or 100/115 for lower-is-better) already
// used for the Sales Performance gauges, just applied to Ads metrics.
function adsVerdicts(m){
  return {
    GMV: zoneColor(m.achievement.GMV, false),
    RS: zoneColor(m.achievement.RS, false),
    AdsSpend: zoneColor(m.achievement.AdsSpend, false),
    TACOS: zoneColor(m.achievement.TACOS, true),
  };
}

function renderAdsOverview(rows, fromVal, toVal){
  const byPic = adsGroupBy(rows, r=>r.pic);
  const picNames = [...byPic.keys()].sort();
  const rowsHtml = picNames.map(pic=>{
    const m = computeAdsMetrics(byPic.get(pic), fromVal, toVal);
    const v = adsVerdicts(m);
    return `<tr>
      <td><b>${pic}</b></td>
      <td class="num grp-kpi">${fmtMoney(m.kpi.GMV)}</td><td class="num grp-kpi">${fmtInt(m.kpi.RS)}</td><td class="num grp-kpi">${fmtMoney(m.kpi.AdsSpend)}</td><td class="num grp-kpi">${pct1(m.kpi.TACOS)}</td>
      <td class="num grp-actual" style="color:${v.GMV}">${fmtMoney(m.act.GMV)}</td><td class="num grp-actual" style="color:${v.RS}">${fmtInt(m.act.RS)}</td><td class="num grp-actual" style="color:${v.AdsSpend}">${fmtMoney(m.act.AdsSpend)}</td><td class="num grp-actual">${fmtMoney(m.act.AdsGMV)}</td><td class="num grp-actual">${fmtInt(m.act.AdsRS)}</td><td class="num grp-actual" style="color:${v.TACOS}">${pct1(m.act.ACOS)}</td><td class="num grp-actual" style="color:${v.TACOS}">${pct1(m.act.TACOS)}</td>
      <td class="num grp-remain">${fmtMoney(m.remain.GMV)}</td><td class="num grp-remain">${fmtInt(m.remain.RS)}</td><td class="num grp-remain">${fmtMoney(m.remain.AdsSpend)}</td><td class="num grp-remain">${pct1(m.remain.TACOS)}</td>
      <td class="num grp-ach" style="color:${v.GMV}">${pct0(m.achievement.GMV)}</td><td class="num grp-ach" style="color:${v.RS}">${pct0(m.achievement.RS)}</td><td class="num grp-ach" style="color:${v.AdsSpend}">${pct0(m.achievement.AdsSpend)}</td><td class="num grp-ach" style="color:${v.TACOS}">${pct0(m.achievement.TACOS)}</td>
    </tr>`;
  }).join('');

  const total = computeAdsMetrics(rows, fromVal, toVal);
  const tv = adsVerdicts(total);
  const totalHtml = `<tr style="background:#F5F7FA;font-weight:700">
    <td>TOTAL</td>
    <td class="num grp-kpi">${fmtMoney(total.kpi.GMV)}</td><td class="num grp-kpi">${fmtInt(total.kpi.RS)}</td><td class="num grp-kpi">${fmtMoney(total.kpi.AdsSpend)}</td><td class="num grp-kpi">${pct1(total.kpi.TACOS)}</td>
    <td class="num grp-actual" style="color:${tv.GMV}">${fmtMoney(total.act.GMV)}</td><td class="num grp-actual" style="color:${tv.RS}">${fmtInt(total.act.RS)}</td><td class="num grp-actual" style="color:${tv.AdsSpend}">${fmtMoney(total.act.AdsSpend)}</td><td class="num grp-actual">${fmtMoney(total.act.AdsGMV)}</td><td class="num grp-actual">${fmtInt(total.act.AdsRS)}</td><td class="num grp-actual" style="color:${tv.TACOS}">${pct1(total.act.ACOS)}</td><td class="num grp-actual" style="color:${tv.TACOS}">${pct1(total.act.TACOS)}</td>
    <td class="num grp-remain">${fmtMoney(total.remain.GMV)}</td><td class="num grp-remain">${fmtInt(total.remain.RS)}</td><td class="num grp-remain">${fmtMoney(total.remain.AdsSpend)}</td><td class="num grp-remain">${pct1(total.remain.TACOS)}</td>
    <td class="num grp-ach" style="color:${tv.GMV}">${pct0(total.achievement.GMV)}</td><td class="num grp-ach" style="color:${tv.RS}">${pct0(total.achievement.RS)}</td><td class="num grp-ach" style="color:${tv.AdsSpend}">${pct0(total.achievement.AdsSpend)}</td><td class="num grp-ach" style="color:${tv.TACOS}">${pct0(total.achievement.TACOS)}</td>
  </tr>`;

  document.getElementById('adsOverviewBody').innerHTML = totalHtml + rowsHtml ||
    '<tr><td colspan="19" style="text-align:center;padding:20px;color:#66707C">No data</td></tr>';
}

function adsDetailRowHTML(level, key, label, pic, m, expanded, expandable){
  const indent = level*18;
  const arrow = expandable
    ? `<span class="ads-toggle" data-key="${key.replace(/"/g,'&quot;')}" style="cursor:pointer;display:inline-block;width:14px">${expanded?'▾':'▸'}</span>`
    : '<span style="display:inline-block;width:14px"></span>';
  const weight = level===0 ? 'font-weight:700' : (level===1 ? 'font-weight:600' : '');
  const v = adsVerdicts(m);
  return `<tr style="${weight}">
    <td style="padding-left:${8+indent}px">${arrow}${label}</td>
    <td>${pic||''}</td>
    <td class="num grp-kpi">${fmtMoney(m.kpi.GMV)}</td><td class="num grp-kpi">${fmtInt(m.kpi.RS)}</td><td class="num grp-kpi">${fmtMoney(m.kpi.AdsSpend)}</td><td class="num grp-kpi">${pct1(m.kpi.TACOS)}</td>
    <td class="num grp-actual" style="color:${v.GMV}">${fmtMoney(m.act.GMV)}</td><td class="num grp-actual" style="color:${v.RS}">${fmtInt(m.act.RS)}</td><td class="num grp-actual" style="color:${v.AdsSpend}">${fmtMoney(m.act.AdsSpend)}</td><td class="num grp-actual" style="color:${v.TACOS}">${pct1(m.act.ACOS)}</td><td class="num grp-actual" style="color:${v.TACOS}">${pct1(m.act.TACOS)}</td><td class="num grp-actual">${pct1(m.act.pctAdsGMV)}</td><td class="num grp-actual">${fmtMoney2(m.act.AdsCPU)}</td>
    <td class="num grp-ach" style="color:${v.GMV}">${pct0(m.achievement.GMV)}</td><td class="num grp-ach" style="color:${v.RS}">${pct0(m.achievement.RS)}</td><td class="num grp-ach" style="color:${v.AdsSpend}">${pct0(m.achievement.AdsSpend)}</td><td class="num grp-ach" style="color:${v.TACOS}">${pct0(m.achievement.TACOS)}</td>
  </tr>`;
}

function renderAdsDetail(rows, fromVal, toVal){
  const html = [];
  const mainGroups = adsGroupBy(rows, r=>r.mainPL);
  [...mainGroups.entries()].sort((a,b)=>a[0].localeCompare(b[0])).forEach(([mainPL, mainRows])=>{
    const mKey = 'M::'+mainPL;
    const mExpanded = adsExpanded.has(mKey);
    const mm = computeAdsMetrics(mainRows, fromVal, toVal);
    html.push(adsDetailRowHTML(0, mKey, mainPL, '', mm, mExpanded, true));

    if(mExpanded){
      const subGroups = adsGroupBy(mainRows, r=>r.subPL);
      [...subGroups.entries()].sort((a,b)=>a[0].localeCompare(b[0])).forEach(([subPL, subRows])=>{
        const sKey = 'S::'+mainPL+'::'+subPL;
        const sExpanded = adsExpanded.has(sKey);
        const sm = computeAdsMetrics(subRows, fromVal, toVal);
        html.push(adsDetailRowHTML(1, sKey, subPL, '', sm, sExpanded, true));

        if(sExpanded){
          [...subRows].sort((a,b)=>a.sku.localeCompare(b.sku)).forEach(skuRow=>{
            const km = computeAdsMetrics([skuRow], fromVal, toVal);
            const label = skuRow.sku + (skuRow.productName ? (' — '+skuRow.productName) : '');
            html.push(adsDetailRowHTML(2, 'K::'+skuRow.sku, label, skuRow.pic, km, false, false));
          });
        }
      });
    }
  });

  const tbody = document.getElementById('adsDetailBody');
  tbody.innerHTML = html.join('') || '<tr><td colspan="16" style="text-align:center;padding:24px;color:#66707C">No data</td></tr>';
  tbody.querySelectorAll('.ads-toggle').forEach(el=>{
    el.addEventListener('click', ()=>{
      const key = el.dataset.key;
      if(adsExpanded.has(key)) adsExpanded.delete(key); else adsExpanded.add(key);
      renderAdsTab();
    });
  });
}

function renderAdsTab(){
  if(hiddenTab('ads')) return;
  if(!ROWS.length) return;
  const rows = adsGetFilteredRows();
  const fromVal = document.getElementById('adsFDateFrom').value;
  const toVal = document.getElementById('adsFDateTo').value;
  document.getElementById('adsResultCount').textContent = rows.length + ' / ' + ROWS.length + ' SKU';
  renderAdsTimeStrip();
  renderAdsOverview(rows, fromVal, toVal);
  renderAdsDetail(rows, fromVal, toVal);
  renderAdsDailyTable(rows, fromVal, toVal);
}

// ================= PRODUCT PERFORMANCE =================
let perfSortKey = 'trendPct', perfSortDir = 1; // ascending by default: worst decliners float to the top

function perfGetFilteredRows(){
  const pic = document.getElementById('perfFPic').value;
  const mpl = document.getElementById('perfFMainPL').value;
  const lifecycle = document.getElementById('perfFLifecycle').value;
  const trend = document.getElementById('perfFTrend').value;
  const src = window.V3 && V3.perfApply ? V3.perfApply(ROWS) : ROWS;
  return src.filter(r=>
    (!pic || r.pic===pic) && (!mpl || r.mainPL===mpl) && (!lifecycle || r.lifecycle===lifecycle) && (!trend || r.trendLabel===trend) && (!window.V2 || V2.matchGS(r))
  );
}

function refreshPerfSelects(){
  document.getElementById('perfFPic').innerHTML = '<option value="">All</option>';
  fillSelect('perfFPic', uniq('pic'));
  document.getElementById('perfFMainPL').innerHTML = '<option value="">All</option>';
  fillSelect('perfFMainPL', uniq('mainPL'));
  document.getElementById('perfFLifecycle').innerHTML = '<option value="">All</option>';
  fillSelect('perfFLifecycle', uniq('lifecycle'));
}

// ---- Product Health chip drill-down (Product Performance tab) ----------
let perfHealthFilter = null;
const PERF_HEALTH_TESTS = {
  Declining: r=>r.trendLabel==='Declining',
  Stable: r=>r.trendLabel==='Stable',
  Growing: r=>r.trendLabel==='Growing',
  atRisk: r=>r.docBand==='OOS' || r.docBand==='DOC <14d',
  overstock: r=>r.docBand==='DOC >90d',
};

// Rule-based flag: stock risk first (can't sell what you don't have / dead
// capital sitting in overstock), then trend, then whether ads spend lines up
// with the trend. Meant as a starting point for the team to triage, not a
// final verdict — always sanity-check against listing/competition context.
function suggestAction(r){
  if(r.docBand==='OOS') return {label:'Restock now — OOS', cls:'red'};
  if(r.docBand==='DOC <14d') return {label:'Reorder soon (<14d cover)', cls:'red'};
  if(r.trendLabel==='Declining' && r.docBand==='DOC >90d') return {label:'Overstock — push promo / clear', cls:'gray'};
  const tacos = r.actualGMV ? (r.adsActual/r.actualGMV*100) : null;
  if(r.trendLabel==='Declining' && r.adsActual>0 && tacos!==null && tacos>15) return {label:'Declining + high TACOS — review ads/price', cls:'amber'};
  if(r.trendLabel==='Declining' && !(r.adsActual>0)) return {label:'Declining, no ads running — consider launching', cls:'amber'};
  if(r.trendLabel==='Declining') return {label:'Declining — check listing/competition/price', cls:'amber'};
  if(r.trendLabel==='Growing') return {label:'Growing — maintain / scale', cls:'green'};
  if(r.trendLabel==='Stable') return {label:'Stable — monitor', cls:'gray'};
  return {label:'Not enough data yet', cls:'gray'};
}

function renderPerfKpiStrip(rows){
  const c = {Declining:0, Stable:0, Growing:0, atRisk:0, overstock:0};
  rows.forEach(r=>{
    if(r.trendLabel==='Declining') c.Declining++;
    else if(r.trendLabel==='Stable') c.Stable++;
    else if(r.trendLabel==='Growing') c.Growing++;
    if(r.docBand==='OOS' || r.docBand==='DOC <14d') c.atRisk++;
    if(r.docBand==='DOC >90d') c.overstock++;
  });
  const chips = [
    {key:'Declining', n:c.Declining, label:'Declining', color:COLOR.red, bg:'#FBEAEA'},
    {key:'Stable', n:c.Stable, label:'Stable', color:'#66707C', bg:'#EEF1F5'},
    {key:'Growing', n:c.Growing, label:'Growing', color:COLOR.green, bg:'#E7F5EE'},
    {key:'atRisk', n:c.atRisk, label:'Stock risk (OOS/<14d)', color:COLOR.red, bg:'#FBEAEA'},
    {key:'overstock', n:c.overstock, label:'Overstock (>90d)', color:COLOR.navy, bg:'#E9EEF5'},
  ];
  document.getElementById('perfKpiStrip').innerHTML = '<span class="lbl">Product health (this view, SKU count) — click a bucket to filter the detail table below</span>' +
    chips.map(o=>{
      const active = perfHealthFilter === o.key;
      return `<span class="moc-chip clickable${active?' active':''}" data-health="${o.key}" style="background:${o.bg};color:${o.color}"><span class="n">${o.n}</span> ${o.label}</span>`;
    }).join('') +
    (perfHealthFilter ? `<span class="moc-chip clear-chip" data-clear="1" style="background:#fff;color:#66707C;border:1px dashed #C7CFDA">&times; Clear</span>` : '');
}

document.getElementById('perfKpiStrip').addEventListener('click', (e)=>{
  const chip = e.target.closest('.moc-chip');
  if(!chip) return;
  if(chip.dataset.clear){ perfHealthFilter = null; renderPerfTab(); return; }
  const key = chip.dataset.health;
  if(!key) return;
  perfHealthFilter = (perfHealthFilter === key) ? null : key;
  renderPerfTab();
});

function perfMoverRowHTML(r, delta){
  return `<tr><td><b>${r.sku}</b></td>
    <td class="name-cell" title="${(r.productName||'').replace(/"/g,'&quot;')}">${r.productName||''}</td>
    <td>${r.pic}</td>
    <td class="num">${fmtMoney(r.prior7Gmv)}</td><td class="num">${fmtMoney(r.trailing7Gmv)}</td>
    <td class="num" style="color:${delta<0?COLOR.red:COLOR.green};font-weight:700">${delta<0?'-':'+'}${fmtMoney(Math.abs(delta))}</td>
    <td class="num" style="color:${delta<0?COLOR.red:COLOR.green};font-weight:700">${Number.isFinite(r.trendPct)?(r.trendPct>0?'+':'')+r.trendPct.toFixed(1)+'%':'new'}</td>
  </tr>`;
}

function renderPerfMovers(rows){
  const withTrend = rows.filter(r=>r.trendLabel!=='N/A');
  const byDelta = withTrend.map(r=>({r, delta:+(r.trailing7Gmv - r.prior7Gmv).toFixed(2)}));
  const decliners = byDelta.filter(x=>x.delta<0).sort((a,b)=>a.delta-b.delta).slice(0,10);
  const growers = byDelta.filter(x=>x.delta>0).sort((a,b)=>b.delta-a.delta).slice(0,10);
  document.getElementById('perfDeclinersBody').innerHTML = decliners.map(x=>perfMoverRowHTML(x.r, x.delta)).join('')
    || '<tr><td colspan="7" style="text-align:center;padding:16px;color:#66707C">No decliners in this view</td></tr>';
  document.getElementById('perfGrowersBody').innerHTML = growers.map(x=>perfMoverRowHTML(x.r, x.delta)).join('')
    || '<tr><td colspan="7" style="text-align:center;padding:16px;color:#66707C">No growers in this view</td></tr>';
}

let lastSortedPerfRows = [];
function renderPerfTable(rows){
  const sorted = [...rows].sort((a,b)=>{
    let va = a[perfSortKey], vb = b[perfSortKey];
    if(perfSortKey==='tacos'){ va = a.actualGMV? a.adsActual/a.actualGMV*100 : -1; vb = b.actualGMV? b.adsActual/b.actualGMV*100 : -1; }
    if(typeof va === 'string') return perfSortDir*va.localeCompare(vb);
    va = Number.isFinite(va) ? va : (va===Infinity?1e15:-1e15);
    vb = Number.isFinite(vb) ? vb : (vb===Infinity?1e15:-1e15);
    return perfSortDir*((va||0)-(vb||0));
  });
  lastSortedPerfRows = sorted;
  document.getElementById('perfTbody').innerHTML = sorted.map(r=>{
    const skuCell = r.asin
      ? `<a href="https://www.amazon.com/dp/${encodeURIComponent(r.asin)}" target="_blank" rel="noopener noreferrer" title="Open ${r.asin} on Amazon" style="color:var(--navy);font-weight:700;text-decoration:none;border-bottom:1px dashed var(--navy)">${r.sku}</a>`
      : `<b>${r.sku}</b>`;
    const trendCls = r.trendLabel==='Declining' ? 'red' : r.trendLabel==='Growing' ? 'green' : r.trendLabel==='Stable' ? 'gray' : 'gray';
    const trendLbl = r.trendLabel==='N/A' ? 'N/A' : (Number.isFinite(r.trendPct) ? (r.trendPct>0?'+':'')+r.trendPct.toFixed(1)+'%' : 'new') + ' ' + r.trendLabel;
    const docCls = r.docBand==='OOS' || r.docBand==='DOC <14d' ? 'red' : r.docBand==='DOC 14–30d' ? 'amber' : r.docBand==='DOC 30–90d' ? 'green' : 'gray';
    const docLabel = r.docDays===null ? 'N/A' : r.docDays===0 ? 'OOS' : !Number.isFinite(r.docDays) ? '∞' : Math.round(r.docDays)+'d';
    const tacos = r.actualGMV ? (r.adsActual/r.actualGMV*100) : null;
    const action = suggestAction(r);
    return `<tr>
      <td>${r.pic}</td><td>${r.mainPL}</td>
      <td>${skuCell}</td>
      <td class="name-cell" title="${(r.productName||'').replace(/"/g,'&quot;')}">${r.productName||''}</td>
      <td><span class="badge ${trendCls}">${trendLbl}</span></td>
      <td><span class="badge ${docCls}">${docLabel}</span></td>
      <td class="num">${tacos===null?'—':tacos.toFixed(1)+'%'}</td>
      <td class="num">${fmtMoney2(r.adsActual)}</td>
      <td class="num">${fmtMoney2(r.actualGMV)}</td>
      <td><span class="badge ${action.cls}">${action.label}</span></td>
    </tr>`;
  }).join('') || '<tr><td colspan="10" style="text-align:center;padding:24px;color:#66707C">No SKU matches the current filters</td></tr>';
}

function renderPerfTab(){
  if(hiddenTab('perf')) return;
  if(!ROWS.length) return;
  if(window.V3 && V3.perfEnsure && V3.perfEnsure()) return; // period data is loading; renders again when ready
  const rows = perfGetFilteredRows();
  document.getElementById('perfResultCount').textContent = rows.length + ' / ' + ROWS.length + ' SKU';
  renderPerfKpiStrip(rows);
  renderPerfMovers(rows);
  let tableRows = perfHealthFilter ? rows.filter(PERF_HEALTH_TESTS[perfHealthFilter]) : rows;
  if(document.getElementById('perfHideNoData').checked) tableRows = tableRows.filter(r => r.actualGMV > 0 || r.adsActual > 0 || r.trendLabel !== 'N/A');
  renderPerfTable(tableRows);
  if(window.V3 && V3.renderPerfCharts) V3.renderPerfCharts(rows);
}

function exportPerfTable(){
  if(!window.XLSX) return ttWithXLSX(exportPerfTable);   // SheetJS loads on first use (dash-shell.js)
  if(!lastSortedPerfRows.length){ alert('No rows to export — adjust your filters first.'); return; }
  const data = lastSortedPerfRows.map(r=>{
    const tacos = r.actualGMV ? (r.adsActual/r.actualGMV*100) : null;
    return {
      'PIC': r.pic, 'Main PL': r.mainPL, 'SKU': r.sku, 'Product Name': r.productName||'',
      'Trend %': Number.isFinite(r.trendPct)?r.trendPct:'', 'Trend': r.trendLabel,
      'DOC (days)': r.docDays===null?'N/A':r.docDays===0?'OOS':!Number.isFinite(r.docDays)?'999+':Math.round(r.docDays),
      'TACOS %': tacos===null?'':+tacos.toFixed(1),
      'Ads Spend (kỳ)': r.adsActual, 'GMV (kỳ)': r.actualGMV, 'Kỳ': (window.V3 && V3.perfLabel) ? V3.perfLabel() : '',
      'Suggested Action': suggestAction(r).label,
    };
  });
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Product Performance');
  XLSX.writeFile(wb, `Yes4All_Product_Performance_${document.getElementById('fMonth').value}_${new Date().toISOString().slice(0,10)}.xlsx`);
}

document.querySelectorAll('#perfTable thead th').forEach(th=>{
  th.addEventListener('click', ()=>{
    const k = th.dataset.k;
    if(perfSortKey===k) perfSortDir *= -1; else { perfSortKey=k; perfSortDir=1; }
    renderPerfTab();
  });
});

// ================= PRODUCT DIARY (live — Supabase diary_entries/diary_followups) =================
function todayISO(){
  const d = new Date();
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}
function escapeHtml(s){ return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

let diaryGroups = [];
let diaryEntries = {};
let activeGroup = null;

function defaultPicFor(group){
  const counts = {};
  ROWS.filter(r=>r.mainPL===group).forEach(r=>{ counts[r.pic] = (counts[r.pic]||0)+1; });
  let best=null, bestN=-1;
  Object.entries(counts).forEach(([p,n])=>{ if(n>bestN){best=p;bestN=n;} });
  return best || PICS[0];
}

async function loadDiary(){
  const [{data: entries, error: e1}, {data: followups, error: e2}] = await Promise.all([
    sb.from('diary_entries').select('*').order('created_at', {ascending:true}),
    sb.from('diary_followups').select('*').order('created_at', {ascending:true}),
  ]);
  if(e1) throw e1; if(e2) throw e2;
  const byEntry = {};
  (followups||[]).forEach(f=>{ (byEntry[f.entry_id] = byEntry[f.entry_id]||[]).push({date:f.followup_date, text:f.text}); });
  diaryEntries = {};
  (entries||[]).forEach(e=>{
    const shaped = {id:e.id, date:e.entry_date, pic:e.pic, code:e.code, note:e.note, status:e.status, followups: byEntry[e.id]||[]};
    (diaryEntries[e.main_pl] = diaryEntries[e.main_pl]||[]).push(shaped);
  });
}

function renderDiaryGroupList(){
  document.getElementById('diaryGroupList').innerHTML = diaryGroups.map(g=>{
    const cnt = ROWS.filter(r=>r.mainPL===g).length;
    return `<div class="group-item ${g===activeGroup?'active':''}" data-g="${g.replace(/"/g,'&quot;')}"><span>${g}</span><span class="cnt">${cnt} SKU</span></div>`;
  }).join('');
  document.querySelectorAll('.group-item').forEach(el=>el.addEventListener('click', ()=>{
    activeGroup = el.dataset.g;
    document.getElementById('diaryPic').value = defaultPicFor(activeGroup);
    renderDiaryGroupList(); renderDiaryEntries();
  }));
}

function renderDiaryEntries(){
  document.getElementById('diaryGroupLabel').value = activeGroup;
  const list = diaryEntries[activeGroup] || [];
  const box = document.getElementById('diaryEntries');
  box.innerHTML = list.length ? list.slice().reverse().map(e=>`
    <div class="entry" data-id="${e.id}">
      <div class="hd">
        <span class="code-badge code-${e.code}">${e.code}</span>
        <span>${e.date} &middot; ${e.pic}</span>
        <span class="status-tag status-${e.status.toLowerCase()}">${e.status}</span>
      </div>
      <div class="txt">${escapeHtml(e.note)}</div>
      ${e.followups.map(fu=>`<div class="followup">${fu.date}: ${escapeHtml(fu.text)}</div>`).join('')}
      <div class="entry-actions">
        <select class="statusSel">
          <option ${e.status==='Open'?'selected':''}>Open</option>
          <option ${e.status==='Done'?'selected':''}>Done</option>
          <option ${e.status==='Issue'?'selected':''}>Issue</option>
          <option ${e.status==='Cancel'?'selected':''}>Cancel</option>
        </select>
        <input type="text" class="noteInput" placeholder="Add a note (optional)">
        <button class="btn small saveBtn">Save</button>
      </div>
    </div>
  `).join('') : '<div class="empty">No action plan yet for this group. Add the first entry using the form above.</div>';

  box.querySelectorAll('.entry').forEach(el=>{
    const id = el.dataset.id;
    el.querySelector('.saveBtn').addEventListener('click', async ()=>{
      const btn = el.querySelector('.saveBtn');
      const newStatus = el.querySelector('.statusSel').value;
      const noteVal = el.querySelector('.noteInput').value.trim();
      btn.disabled = true; btn.textContent = 'Saving...';
      try{
        const {error: eu} = await sb.from('diary_entries').update({status:newStatus}).eq('id', id);
        if(eu) throw eu;
        if(noteVal){
          const {error: ei} = await sb.from('diary_followups').insert({entry_id:id, followup_date: todayISO(), text: noteVal});
          if(ei) throw ei;
        }
        await loadDiary();
        renderDiaryEntries();
      }catch(err){
        alert('Could not save: ' + err.message);
        btn.disabled = false; btn.textContent = 'Save';
      }
    });
  });
}

document.getElementById('btnAddDiary').addEventListener('click', async ()=>{
  const note = document.getElementById('diaryNote').value.trim();
  if(!note){ alert('Enter an action plan note before saving.'); return; }
  const date = document.getElementById('diaryDate').value || todayISO();
  const pic = document.getElementById('diaryPic').value || PICS[0];
  const code = document.getElementById('diaryCode').value;
  const btn = document.getElementById('btnAddDiary');
  btn.disabled = true; btn.textContent = 'Saving...';
  try{
    const {error} = await sb.from('diary_entries').insert({main_pl: activeGroup, code, pic, note, entry_date: date, status:'Open'});
    if(error) throw error;
    document.getElementById('diaryNote').value='';
    await loadDiary();
    renderDiaryEntries();
  }catch(err){
    alert('Could not save: ' + err.message);
  }
  btn.disabled = false; btn.textContent = '+ Add action';
});

// ================= PROJECTS (live — Supabase projects/project_log) =================
let projects = []; // {id, name, progress:[{date,text}], issues:[{date,text}]}

function mmddyyyy(dateStr){
  if(!dateStr) return todayISO();
  const [y,m,d] = dateStr.split('-');
  return `${m}/${d}/${y}`;
}

async function loadProjects(){
  const [{data: projs, error: e1}, {data: logs, error: e2}] = await Promise.all([
    sb.from('projects').select('*').order('created_at', {ascending:true}),
    sb.from('project_log').select('*').order('created_at', {ascending:true}),
  ]);
  if(e1) throw e1; if(e2) throw e2;
  const byProj = {};
  (logs||[]).forEach(l=>{
    const arr = (byProj[l.project_id] = byProj[l.project_id] || {progress:[], issues:[]});
    (l.log_type==='progress'?arr.progress:arr.issues).push({date: mmddyyyy(l.log_date), text:l.text});
  });
  projects = (projs||[]).map(p=>({id:p.id, name:p.name, progress:(byProj[p.id]||{}).progress||[], issues:(byProj[p.id]||{}).issues||[]}));
}

async function findOrCreateProjectId(name){
  let p = projects.find(x=>x.name.toLowerCase()===name.toLowerCase());
  if(p) return p.id;
  const {data, error} = await sb.from('projects').insert({name}).select().single();
  if(error){
    await loadProjects();
    const again = projects.find(x=>x.name.toLowerCase()===name.toLowerCase());
    if(again) return again.id;
    throw error;
  }
  return data.id;
}

function renderProjectDatalist(){
  document.getElementById('projList').innerHTML = projects.map(p=>`<option value="${p.name.replace(/"/g,'&quot;')}">`).join('');
}
function renderProjects(){
  const tbody = document.getElementById('projTbody');
  tbody.innerHTML = projects.length ? projects.map(p=>`
    <tr>
      <td class="proj-name">${escapeHtml(p.name)}</td>
      <td class="cell-log">${p.progress.length ? p.progress.slice().reverse().map(e=>`<div>${e.date}: ${escapeHtml(e.text)}</div>`).join('') : '<span style="color:#66707C">&mdash;</span>'}</td>
      <td class="cell-log">${p.issues.length ? p.issues.slice().reverse().map(e=>`<div>${e.date}: ${escapeHtml(e.text)}</div>`).join('') : '<span style="color:#66707C">&mdash;</span>'}</td>
    </tr>
  `).join('') : '<tr><td colspan="3" style="text-align:center;padding:22px;color:#66707C">No projects yet. Add the first update using the form above.</td></tr>';
}
document.getElementById('btnAddProj').addEventListener('click', async ()=>{
  const name = document.getElementById('projName').value.trim();
  const note = document.getElementById('projNote').value.trim();
  if(!name){ alert('Enter or select a project name.'); return; }
  if(!note){ alert('Enter a note before saving.'); return; }
  const type = document.getElementById('projType').value;
  const dateIso = document.getElementById('projDate').value || todayISO();
  const btn = document.getElementById('btnAddProj');
  btn.disabled = true; btn.textContent = 'Saving...';
  try{
    const pid = await findOrCreateProjectId(name);
    const {error} = await sb.from('project_log').insert({project_id: pid, log_type: type, log_date: dateIso, text: note});
    if(error) throw error;
    document.getElementById('projNote').value='';
    await loadProjects();
    renderProjectDatalist(); renderProjects();
  }catch(err){
    alert('Could not save: ' + err.message);
  }
  btn.disabled = false; btn.textContent = '+ Add update';
});

// ================= BROWSER CACHE =================
// The rows a page load reads first (month list, skus, targets and sales of the month, and the
// month-independent lookups of v2.js) are kept in this browser's IndexedDB. The next load, a reload,
// another dashboard page or a visit from the portal, uses them instead of ~15 requests while
//   · they are at most BOOT_CACHE_MS old (skus and targets are loaded by hand, not logged anywhere), and
//   · no sales load has finished since (ingest_runs, written by every hourly load: one tiny request).
// One copy per browser, for the signed-in user only; signing out clears it.
const BOOT_CACHE_MS = 30 * 60e3;
const BOOT_CACHE_V = 'b1|' + SALES_DAILY_COLS;   // shape of what is stored; a change drops old copies
function latestIngest(){
  return sb.from('ingest_runs').select('ran_at').eq('status', 'ok').order('ran_at', {ascending:false}).limit(1)
    .then(r => { if(r.error) throw r.error; return r.data && r.data[0] ? r.data[0].ran_at : null; });
}
const BootCache = (()=>{
  const KEY = 'boot';
  let dbP = null;
  const open = () => dbP || (dbP = new Promise((ok, fail) => {
    const r = indexedDB.open('tt-dashboard', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); r.onblocked = () => fail(new Error('blocked'));
  }));
  const run = (mode, fn) => open().then(db => new Promise((ok, fail) => {
    const t = db.transaction('kv', mode), req = fn(t.objectStore('kv'));
    t.oncomplete = () => ok(req.result); t.onerror = t.onabort = () => fail(t.error);
  }));
  // IndexedDB can be missing or hang (private windows): never wait more than 1.5 s for it
  const within = (p, ms) => Promise.race([p, new Promise(ok => setTimeout(() => ok(null), ms))]);
  return {
    // the stored copy when it can be used, else null
    async check(uid, ingestP){
      try{
        const e = await within(run('readonly', s => s.get(KEY)), 1500);
        if(!e || e.v !== BOOT_CACHE_V || e.uid !== uid || !(Date.now() - e.at < BOOT_CACHE_MS)) return null;
        const latest = await ingestP;   // throws if ingest_runs cannot be read: no cache then
        return latest === e.ingestAt ? e : null;
      }catch(_){ return null; }
    },
    // stores this load (after it has shown): only when every part of it came back without error
    async save(w, d){
      try{
        const [ingestAt, core] = await Promise.all([w.ingestP, window.V2 && V2.coreSnapshot ? V2.coreSnapshot() : null]);
        if(!core) return;
        await within(run('readwrite', s => s.put({v: BOOT_CACHE_V, uid: w.uid, at: w.at, ingestAt, months: d.months, month: d.month, raw: d.raw, core}, KEY)), 5000);
      }catch(_){}
    },
    clear(){ return within(run('readwrite', s => s.clear()), 1500).catch(()=>{}); },
  };
})();

// ================= BOOT =================
async function boot(){
  // With a session already on this browser, the data requests start now, alongside the login check
  // (my_profile) instead of after it: the month list, this month's rows (the usual pick) and the
  // month-independent lookups (V2.prefetch). Signed out: nothing is requested.
  // A copy of the last load kept in this browser (BootCache, max 30 minutes, dropped as soon as new sales
  // are loaded) replaces those requests when it is still good.
  const thisMonth = todayISO().slice(0,7) + '-01';
  // team login (auth.js, LOGIN_SETUP.md): remembered on this browser; shows the login screen when signed out
  const loginP = ttRequireLogin(sb);
  let early = null, toCache = null;
  try{
    const {data: {session}} = await sb.auth.getSession();
    if(!session) BootCache.clear();   // signed out: no data of the last user stays in this browser
    else {
      const ingestP = latestIngest();
      ingestP.catch(()=>{});
      const hit = await BootCache.check(session.user.id, ingestP);
      if(hit){
        if(window.V2 && V2.seedCore) V2.seedCore(hit.core);
        early = {months: Promise.resolve(hit.months), raw: Promise.resolve(hit.raw), month: hit.month};
      } else {
        if(window.V2 && V2.prefetch) V2.prefetch();
        early = {months: fetchMonths(), raw: fetchMonthRaw(thisMonth), month: thisMonth};
        early.months.catch(()=>{}); early.raw.catch(()=>{});   // a failure shows below, where they are used
        toCache = {uid: session.user.id, ingestP, at: Date.now()};
      }
    }
  }catch(_){}
  if(!(await loginP)) return;
  if(DASH_TAB === 'mk' && window.MKT?.prefetch) MKT.prefetch();
  try{
    const months = await (early ? early.months : fetchMonths());
    if(!months.length){
      showFatalBanner('No target data found yet. From a terminal with SUPABASE_URL / SUPABASE_SERVICE_KEY set, run: <code>python ingest.py target "SSO_US_....html"</code> then reload this page.');
      return;
    }
    const monthSel = document.getElementById('fMonth');
    monthSel.innerHTML = months.map(m=>`<option value="${m}">${monthLabel(m)}</option>`).join('');
    const selected = months.includes(thisMonth) ? thisMonth : ([...months].reverse().find(m => m <= thisMonth) || months[months.length-1]);
    monthSel.value = selected;

    const raw = early && selected === early.month ? await early.raw : await fetchMonthRaw(selected);
    await loadMonth(selected, raw);
    if(window.V2 && V2.afterLoadMonth) await V2.afterLoadMonth();
    // Plotly loads alongside the data (page <head>, ttPlotlyP); the charts below need it. If it failed,
    // the charts show their usual "could not load" notice.
    if(typeof Plotly === 'undefined' && window.ttPlotlyP) await window.ttPlotlyP.catch(()=>{});
    renderHeaderAsOf();
    setDateRangeBounds(selected);
    setAdsDateBounds(selected);

    refreshFilterSelects();
    refreshAdsPicSelect();
    refreshPerfSelects();
    applyMyPic();   // a PIC opens every tab on their own products (auth.js ttMyPic), "All" stays one click away
    renderAdsTab();
    renderPerfTab();

    monthSel.addEventListener('change', async ()=>{
      const keepPic = PIC_SELECTS.map(id=>document.getElementById(id).value);
      await loadMonth(monthSel.value);
      if(window.V2 && V2.afterLoadMonth) await V2.afterLoadMonth();
      renderHeaderAsOf();
      setDateRangeBounds(monthSel.value);
      setAdsDateBounds(monthSel.value);
      refreshFilterSelects();
      refreshAdsPicSelect();
      refreshPerfSelects();
      applyMyPic(keepPic);   // the PIC picked before the month change stays
      adsExpanded.clear();
      renderAll();
      renderAdsTab();
      renderPerfTab();
      if(window.V2 && V2.onMonthChange) V2.onMonthChange();
    });
    document.getElementById('perfFPic').addEventListener('change', renderPerfTab);
    document.getElementById('perfFMainPL').addEventListener('change', renderPerfTab);
    document.getElementById('perfFLifecycle').addEventListener('change', renderPerfTab);
    document.getElementById('perfFTrend').addEventListener('change', renderPerfTab);
    document.getElementById('perfBtnReset').addEventListener('click', ()=>{
      document.getElementById('perfFPic').value = '';
      document.getElementById('perfFMainPL').value = '';
      document.getElementById('perfFLifecycle').value = '';
      document.getElementById('perfFTrend').value = '';
      perfHealthFilter = null;
      renderPerfTab();
    });
    document.getElementById('btnExportPerf').addEventListener('click', exportPerfTable);
    document.getElementById('perfHideNoData').addEventListener('change', renderPerfTab);
    document.getElementById('adsFPic').addEventListener('change', ()=>{ renderAdsTab(); if(window.V2) V2.onAdsFilter(); });
    document.getElementById('adsFMainPL').addEventListener('change', ()=>{ renderAdsTab(); if(window.V2) V2.onAdsFilter(); });
    ['adsFDateFrom','adsFDateTo'].forEach(id=>document.getElementById(id).addEventListener('change', renderAdsTab));
    document.getElementById('adsFMonth').addEventListener('change', e=>{ monthSel.value = e.target.value; monthSel.dispatchEvent(new Event('change')); });
    document.getElementById('adsExcludeSpt').addEventListener('change', ()=>{ renderAdsTab(); if(window.V2) V2.onAdsFilter(); });
    document.getElementById('adsBtnReset').addEventListener('click', ()=>{
      document.getElementById('adsFPic').value = '';
      document.getElementById('adsFMainPL').value = '';
      document.getElementById('adsFDateFrom').value = '';
      document.getElementById('adsFDateTo').value = '';
      syncRangeFields();
      document.getElementById('adsExcludeSpt').checked = true;   // back to the default (SPT excluded), remembered
      saveSptPref('adsExcludeSpt');
      adsExpanded.clear();
      renderAdsTab();
    });
    document.getElementById('fPic').addEventListener('change', ()=>{ updateDependentSelects(); renderAll(); });
    document.getElementById('fMainPL').addEventListener('change', ()=>{ updateDependentSelects(); renderAll(); });
    ['fSubPL','fChannel','fPortfolio','fLifecycle'].forEach(id=>document.getElementById(id).addEventListener('change', renderAll));
    document.getElementById('fSearch').addEventListener('input', renderAll);
    ['fDateFrom','fDateTo'].forEach(id=>document.getElementById(id).addEventListener('change', renderAll));
    ['qfInvPositive','qfRunratePositive'].forEach(id=>document.getElementById(id).addEventListener('change', renderAll));
    document.getElementById('fExcludeSpt').addEventListener('change', renderAll);
    document.getElementById('btnExportSku').addEventListener('click', exportSkuTable);
    document.getElementById('btnReset').addEventListener('click', ()=>{
      ['fPic','fChannel','fPortfolio','fLifecycle'].forEach(id=>document.getElementById(id).value='');
      updateDependentSelects();
      document.getElementById('fSearch').value='';
      document.getElementById('fDateFrom').value='';
      document.getElementById('fDateTo').value='';
      syncRangeFields();
      document.getElementById('qfInvPositive').checked=false;
      document.getElementById('qfRunratePositive').checked=false;
      document.getElementById('fExcludeSpt').checked=true;   // back to the default (SPT excluded), remembered
      saveSptPref('fExcludeSpt');
      mocBandFilter = null;
      actionCodeFilter = null;
      if(window.V2 && V2.setIssue) V2.setIssue(null);
      renderAll();
    });
    renderAll();

    diaryGroups = [...new Set(ROWS.map(r=>r.mainPL))].sort();
    activeGroup = diaryGroups[0];
    const diaryPicSel = document.getElementById('diaryPic');
    PICS.forEach(p=>{ const o=document.createElement('option'); o.value=p; o.textContent=p; diaryPicSel.appendChild(o); });
    diaryPicSel.value = defaultPicFor(activeGroup);
    document.getElementById('diaryDate').value = todayISO();
    document.getElementById('projDate').value = todayISO();

    // the current tab (the menu may have switched it while loading); Diary / Projects read their data here
    BOOTED = true;
    activateTab(DASH_TAB);
    if(toCache) BootCache.save(toCache, {months, month: selected, raw});
    // SheetJS for the Excel buttons, once the page has finished loading and is idle (started earlier it
    // would keep the tab's loading spinner going)
    const xlsxIdle = () => (window.requestIdleCallback || (f=>setTimeout(f, 2000)))(()=>{ if(window.ttXLSX) ttXLSX().catch(()=>{}); });
    if(document.readyState === 'complete') xlsxIdle(); else window.addEventListener('load', xlsxIdle, {once: true});
  }catch(err){
    console.error(err);
    showFatalBanner('Could not load data from Supabase: ' + err.message + '<br><br>Check that SUPABASE_URL / SUPABASE_ANON_KEY are correct and that the schema (supabase_schema.sql) has been run.');
  }
}
boot();
