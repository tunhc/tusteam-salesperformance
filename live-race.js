// =====================================================================
// TusTeam Portal · Live race (hour-level sales, dark panel)
// Moved from the dashboard's Tracking Target tab to the portal home.
//   LiveRace.mount(host, ctx)   ctx = {sb, rows, month, hasStretch, hidden, onNewData}
//   rows: one per SKU {sku, pic, mainPL, targetGMV, targetUnits, mktTarget, tBase, tStretch}
//   needs Plotly (index.html loads it)
// =====================================================================
(function(){
'use strict';
let CTX = {rows:[], hidden:new Set()};
let sb = null, HIDDEN_SKUS = new Set(), SKU = new Map();
const addDaysIso = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
// the few dashboard helpers the race uses (v2.js V2.h), standalone
const PCFG = {displaylogo:false, responsive:true, modeBarButtonsToRemove:['lasso2d','select2d','autoScale2d','toggleSpikelines']};
// Pages of 1000 rows. `first` pages go out together (a big table: 6), then each next round is larger, so 11 pages take 3 round
// trips instead of 11; a small table (first = 1) stops after one request when the page is not full.
async function fetchAllRows(makeQuery, first = 1){
  const size = 1000, get = p => makeQuery().range(p * size, p * size + size - 1).then(({data, error}) => { if(error) throw error; return data || []; });
  let all = [], p = 0, batch = first;
  for(;;){
    const res = await Promise.all(Array.from({length:batch}, (_, i) => get(p + i)));
    let short = false;
    for(const d of res){ all = all.concat(d); if(d.length < size){ short = true; break; } }
    if(short) return all;
    p += batch; batch = Math.min(batch * 2 + 2, 8);
  }
}
const HELP = {
  esc: s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])),
  dm: iso => iso.slice(8, 10) + '/' + iso.slice(5, 7),
  skuInfo: sku => SKU.get(sku),
  missingSchema: err => /does not exist|Could not find|schema cache|42P01|42883|PGRST20/.test(String(err && (err.message || err.code || err))),
  selectPar: (table, build, keys, cols = '*', first = 1) => fetchAllRows(() => { let q = sb.from(table).select(cols); if(build) q = build(q); keys.forEach(k => { q = q.order(k, {ascending:true}); }); return q; }, first),
  draw(el, data, layout){
    const g = typeof el === 'string' ? document.getElementById(el) : el; if(!g) return;
    if(typeof Plotly === 'undefined'){ g.innerHTML = '<div class="live-empty">Không tải được thư viện biểu đồ (Plotly).</div>'; return; }
    if(g._fullLayout && !g.querySelector('.main-svg')) Plotly.purge(g);
    Plotly.react(g, data, layout, PCFG);
  },
};
const H = () => HELP;

const css = document.createElement('style');
css.textContent = `
.live{--bg:#0B1220;--bg2:#121B2E;--ink:#E8EEF7;--mute:#8A97AD;--line:#223049;--gmv:#d95926;--gmv2:#FF8A3D;--mkt:#3987e5;--ok:#199e70;
  background:radial-gradient(120% 140% at 0% 0%,#16223B 0%,var(--bg) 55%,#070C16 100%);color:var(--ink);border-radius:18px;padding:18px 20px 16px;margin:0 0 18px;box-shadow:0 18px 40px rgba(7,12,22,.35);border:1px solid #1C2840;position:relative;overflow:hidden}
.live:before{content:'';position:absolute;inset:0;background:repeating-linear-gradient(90deg,rgba(255,255,255,.018) 0 1px,transparent 1px 64px);pointer-events:none}
.live-h{display:flex;align-items:center;gap:12px;flex-wrap:wrap;position:relative}
.live-h h2{margin:0;font-size:17px;letter-spacing:.6px;font-weight:900;text-transform:uppercase}
.live-h h2 em{font-style:normal;color:var(--gmv2)}
.live-dot{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:800;color:#FF6B5B;letter-spacing:1px}
.live-dot:before{content:'';width:8px;height:8px;border-radius:50%;background:#FF4D3A;box-shadow:0 0 0 0 rgba(255,77,58,.7);animation:livePulse 1.6s infinite}
@keyframes livePulse{0%{box-shadow:0 0 0 0 rgba(255,77,58,.6)}70%{box-shadow:0 0 0 9px rgba(255,77,58,0)}100%{box-shadow:0 0 0 0 rgba(255,77,58,0)}}
.live-sub{color:var(--mute);font-size:12px}
.live-ctl{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.live-ctl select,.live-ctl button{background:#16213A;color:var(--ink);border:1px solid #2A3A5A;border-radius:9px;padding:6px 10px;font-family:inherit;font-size:12px;cursor:pointer}
.live-ctl button.on{background:var(--gmv);border-color:var(--gmv);color:#fff}
.live-ctl button:focus-visible,.live-ctl select:focus-visible{outline:2px solid var(--gmv2);outline-offset:2px}
.live-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin:14px 0 6px;position:relative}
.live-k{background:rgba(255,255,255,.03);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.live-k .k{font-size:10.5px;color:var(--mute);font-weight:800;letter-spacing:.6px;text-transform:uppercase}
.live-k .v{font-size:22px;font-weight:900;margin-top:2px;font-variant-numeric:tabular-nums}
.live-k .v.gmv{color:var(--gmv2);font-size:28px;text-shadow:0 0 18px rgba(255,138,61,.35)}
.live-k .d{font-size:11.5px;color:var(--mute);margin-top:2px}.live-k .d b.up{color:#3FD39B}.live-k .d b.dn{color:#FF7A6B}
.live-grid{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:14px;position:relative}
.live-card{background:rgba(255,255,255,.025);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
.live-card h3{margin:0 0 2px;font-size:13px;font-weight:800;color:var(--ink)}.live-card .hint{color:var(--mute);font-size:11.5px;margin-bottom:8px}
.lane{display:grid;grid-template-columns:150px minmax(0,1fr) 128px;gap:10px;align-items:center;padding:7px 0;border-bottom:1px dashed #1E2B44}
.lane:last-child{border-bottom:0}
.lane .nm{font-weight:800;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lane .nm small{display:block;color:var(--mute);font-weight:600;font-size:10.5px}
.track{position:relative;height:26px;border-radius:13px;background:linear-gradient(90deg,#0F1729,#152038);border:1px solid #22314F;overflow:visible}
.track .fill{position:absolute;left:0;top:0;bottom:0;border-radius:13px;background:linear-gradient(90deg,rgba(217,89,38,.25),var(--gmv) 70%,var(--gmv2));transition:width .55s cubic-bezier(.2,.8,.2,1);max-width:100%}
.track .runner{position:absolute;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:#fff;color:#0B1220;font-weight:900;font-size:11px;display:grid;place-items:center;box-shadow:0 0 0 3px var(--gmv),0 0 16px rgba(255,138,61,.65);transition:left .55s cubic-bezier(.2,.8,.2,1);z-index:2}
.lane.lead .runner{box-shadow:0 0 0 3px #F5C542,0 0 22px rgba(245,197,66,.85)}
.track .pace{position:absolute;top:-4px;bottom:-4px;width:2px;background:#9FB3D1;opacity:.75;border-radius:2px;z-index:1}
.track .flag{position:absolute;right:-2px;top:-9px;font-size:13px}
.lane .num{text-align:right;font-variant-numeric:tabular-nums}.lane .num b{font-size:14px}.lane .num small{display:block;color:var(--mute);font-size:10.5px}
.live-row{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px;position:relative}
.live .plot{height:300px}.live .plot.sm{height:330px}
.live-legend{display:flex;gap:14px;flex-wrap:wrap;font-size:11px;color:var(--mute);margin-top:6px}.live-legend span:before{content:'';display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:5px;vertical-align:middle;background:var(--c)}
.live-empty{color:var(--mute);padding:18px 4px}
.live-clock{display:flex;flex-direction:column;align-items:flex-start;line-height:1.1;padding:4px 12px;border-left:1px solid #2A3A5A;margin-left:4px}
.live-clock .ck-t{font-size:20px;font-weight:900;font-variant-numeric:tabular-nums;color:#fff;letter-spacing:.5px}.live-clock .ck-t small{font-size:12px;color:var(--mute);font-weight:700}
.live-clock .ck-z{font-size:10.5px;color:#7FB2F0;font-weight:800;letter-spacing:.4px}.live-clock .ck-s{font-size:10px;color:var(--mute)}
.live-clock .ck-t:before{content:'🇺🇸 ';font-size:13px}
.live .seg{display:inline-flex;border:1px solid #2A3A5A;border-radius:9px;overflow:hidden}.live .seg button{border:0;border-radius:0;background:#16213A}.live .seg button+button{border-left:1px solid #2A3A5A}
.live .seg button.on{background:var(--gmv);color:#fff}
.live .seg button:disabled{opacity:.4;cursor:not-allowed}
.live>.live-sub{margin-top:6px;position:relative}
/* portal.css has its own .seg / .hint: keep the race's dark controls */
.live .seg{background:transparent;padding:0;gap:0}.live .seg button{color:var(--ink);padding:6px 10px;font-size:12px;font-weight:600;box-shadow:none}
.live .seg button.on{box-shadow:none}.live h2,.live h3{color:var(--ink)}
@media (max-width:900px){.live-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.live-grid,.live-row{grid-template-columns:1fr}.lane{grid-template-columns:96px minmax(0,1fr) 92px}}
@media (prefers-reduced-motion:reduce){.track .fill,.track .runner{transition:none}.live-dot:before{animation:none}}
`;
document.head.appendChild(css);

// Tracking: live race (hour-level sales, dark panel)
//  - Ngày: one day by hour (sales_hourly), vs the day before / same day last week
//  - MTD:  month start → chosen day by day (sales_daily), vs target pace
//  - checks ingest_runs every 5 min and reloads when a new hourly load has landed (the source file is often
//    refreshed after the :05 flow run, so a fixed :07 refresh kept showing the previous hour), US Pacific clock
// =====================================================================
const LV = {date:null, dates:[], follow:true, by:'pic', mode:'day', rows:null, key:'', lastHour:{}, cur:null, playing:false, timer:null, clock:null, lastRefresh:0,
  // Base / Stretch target of the race (targets_monthly.stretch_*), remembered in this browser, separate from the Target section's switch
  target:(() => { try { return localStorage.getItem('lvTarget') === 'stretch' ? 'stretch' : 'base'; } catch(e){ return 'base'; } })()};
// stretch data loaded for the month of the race (CTX.hasStretch)
const liveHasStretch = () => !!CTX.hasStretch;
const LIVE_C = {gmv:'#d95926', gmv2:'#FF8A3D', mkt:'#3987e5', ok:'#199e70', ink:'#E8EEF7', mute:'#8A97AD', grid:'#1E2B44', y:'#7C8BA6', w:'#5A6A86'};
const LIVE_POLL_MS = 5 * 60 * 1000;
const liveLay = extra => Object.assign({paper_bgcolor:'rgba(0,0,0,0)', plot_bgcolor:'rgba(0,0,0,0)', font:{family:'Calibri, Segoe UI, Roboto, Arial, sans-serif', color:LIVE_C.ink, size:11.5},
  margin:{l:48, r:14, t:8, b:34}, hoverlabel:{bgcolor:'#0F1729', bordercolor:'#2A3A5A', font:{color:LIVE_C.ink, size:12}}, showlegend:false}, extra || {});
const liveAx = extra => Object.assign({gridcolor:LIVE_C.grid, zeroline:false, linecolor:'#2A3A5A', tickfont:{color:LIVE_C.mute, size:10.5}}, extra || {});
const liveMoney = v => '$' + Math.round(v).toLocaleString('en-US');
const liveDay = iso => +iso.slice(8, 10);
const liveMonthStart = iso => iso.slice(0, 8) + '01';
const liveDim = iso => new Date(+iso.slice(0, 4), +iso.slice(5, 7), 0).getDate();
async function liveLastHour(d){
  if(d in LV.lastHour) return LV.lastHour[d];
  const r = await sb.from('sales_hourly').select('hour').eq('date', d).order('hour', {ascending:false}).limit(1);
  return (LV.lastHour[d] = !r.error && r.data && r.data[0] ? +r.data[0].hour : -1);
}
// Hourly rows are ~20 pages of 1000: kept in this browser's IndexedDB (one slot per view, signed-in user only) and reused
// while no load has finished since (ingest_runs.id of the latest ok run is one tiny request), so a visit or a refresh
// without new data does not download them again. Max 24 h; the home page clears them on sign-out.
const LvCache = (() => {
  let dbP = null;
  const open = () => dbP || (dbP = new Promise((ok, fail) => {
    if(!window.indexedDB) return fail(new Error('no IndexedDB'));
    const r = indexedDB.open('tt-live', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); r.onblocked = () => fail(new Error('blocked'));
  }));
  const run = (mode, fn) => open().then(db => new Promise((ok, fail) => {
    const t = db.transaction('kv', mode), req = fn(t.objectStore('kv'));
    t.oncomplete = () => ok(req.result); t.onerror = t.onabort = () => fail(t.error);
  }));
  const within = (p, ms) => Promise.race([p, new Promise(ok => setTimeout(() => ok(null), ms))]);   // IndexedDB can hang (private windows)
  return {
    get: slot => within(run('readonly', st => st.get(slot)), 1500).catch(() => null),
    put: (slot, v) => within(run('readwrite', st => st.put(v, slot)), 5000).catch(() => {}),
    clear: () => within(run('readwrite', st => st.clear()), 1500).catch(() => {}),
  };
})();
async function liveIngestId(){
  try { const r = await sb.from('ingest_runs').select('id').eq('status', 'ok').order('ran_at', {ascending:false}).limit(1); return r.data && r.data[0] ? r.data[0].id : null; }
  catch(e){ return null; }
}
async function liveUid(){ try { return ((await sb.auth.getSession()).data.session || {user:{}}).user.id || ''; } catch(e){ return ''; } }
async function liveCached(slot, key, fetcher, pre){
  const [ing, uid] = await Promise.all([pre ? pre.ing : liveIngestId(), pre ? pre.uid : liveUid()]), ok = ing !== null && !!uid;
  const c = ok ? await LvCache.get(slot) : null;
  if(c && c.key === key && c.ing === ing && c.uid === uid && Date.now() - c.at < 24 * 3600e3) return c.rows;
  const rows = await fetcher();
  if(ok) LvCache.put(slot, {key, ing, uid, at:Date.now(), rows});   // ing was read before the rows: a load landing meanwhile only makes the copy look older
  return rows;
}
async function liveLoad(){
  const h = H();
  // warm() (called when the home page mounts) already started the latest-day lookup, the ingest id and the session: use them once
  const pre = LV.pre; LV.pre = null;
  if(!LV.dates.length){
    const r = await (pre ? pre.last : sb.from('sales_hourly').select('date').order('date', {ascending:false}).limit(1));
    if(r.error) throw r.error;
    const last = r.data && r.data[0] && r.data[0].date; if(!last) return false;
    LV.dates = Array.from({length:14}, (_, i) => addDaysIso(last, -i));
    if(LV.follow || !LV.dates.includes(LV.date)){
      LV.date = last; LV.follow = true;
      // just past midnight (US) the new day is nearly empty: open the previous day until 05h is in
      if(LV.mode === 'day' && await liveLastHour(last) < 5) LV.date = addDaysIso(last, -1);
    }
  }
  const d0 = LV.date;
  if(LV.mode === 'mtd'){
    const key = 'mtd|' + d0;
    if(LV.key !== key){
      LV.rows = (await liveCached('mtd', key, () => h.selectPar('sales_daily', q => q.gte('date', liveMonthStart(d0)).lte('date', d0), ['id'], 'id,sku,date,units,gmv,ads,promo,total_clicks,glance_views', 6), pre))
        .filter(r => !HIDDEN_SKUS.has(r.sku))
        .map(r => ({sku:r.sku, date:r.date, units:r.units, gmv:r.gmv, ads:r.ads, promo:r.promo, clicks:r.total_clicks, glance_views:r.glance_views}));
      LV.key = key;
    }
  } else {
    const want = [d0, addDaysIso(d0, -1), addDaysIso(d0, -7)], key = 'day|' + want.join('|');
    if(LV.key !== key){ LV.rows = (await liveCached('day', key, () => h.selectPar('sales_hourly', q => q.in('date', want), ['sku', 'ts'], 'sku,ts,date,hour,units,gmv,ads,promo,clicks,glance_views', 6), pre)).filter(r => !HIDDEN_SKUS.has(r.sku)); LV.key = key; }
  }
  await liveLastHour(d0);
  return true;
}
function liveAgg(rows){ const a = {units:0, gmv:0, ads:0, promo:0, clicks:0, gv:0}; rows.forEach(r => { a.units += +r.units || 0; a.gmv += +r.gmv || 0; a.ads += +r.ads || 0; a.promo += +r.promo || 0; a.clicks += +r.clicks || 0; a.gv += +r.glance_views || 0; }); a.mkt = a.ads + a.promo; return a; }
function liveCum(rows, upto){ const by = Array(24).fill(0); rows.forEach(r => { by[+r.hour] += +r.gmv || 0; }); let c = 0; return by.map((v, i) => i <= upto ? (c += v) : null); }
// targets of the month being raced (only when the loaded month is that month)
function liveTargets(d0){
  const month = CTX.month || '';
  const ok = month.slice(0, 7) === d0.slice(0, 7) && CTX.rows.length > 0;
  const stretch = LV.target === 'stretch' && liveHasStretch();
  const t = {ok, gmv:0, units:0, mkt:0, by:new Map(), stretch, lbl: stretch ? 'stretch target' : 'target'};
  if(!ok) return t;
  // ROWS always carry the base target; stretch per SKU in r.tStretch (base when a SKU has none)
  CTX.rows.forEach(r => {
    const s = stretch ? (r.tStretch || r.tBase) : null;
    const gmv = s ? s.gmv : (r.targetGMV || 0);
    t.gmv += gmv; t.units += s ? s.units : (r.targetUnits || 0); t.mkt += s ? s.ads + s.promo : (r.mktTarget || 0);
    const g = LV.by === 'pic' ? (r.pic || 'Unassigned') : (r.mainPL || 'Unclassified'); t.by.set(g, (t.by.get(g) || 0) + gmv); });
  t.ok = t.gmv > 0; return t;
}
function liveClock(){
  const el = document.getElementById('lvClock'); if(!el) return;
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {timeZone:'America/Los_Angeles', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false, weekday:'short', month:'2-digit', day:'2-digit', timeZoneName:'short'}).formatToParts(now);
  const g = k => (parts.find(p => p.type === k) || {}).value || '';
  const vn = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Ho_Chi_Minh', hour:'2-digit', minute:'2-digit', hour12:false}).format(now);
  const mins = LV.lastLoad ? Math.max(0, Math.round((now - new Date(LV.lastLoad)) / 60000)) : null;
  el.innerHTML = `<span class="ck-t">${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}<small>:${g('second')}</small></span><span class="ck-z">${g('timeZoneName')} · ${g('weekday')} ${g('day')}/${g('month')}</span><span class="ck-s">VN ${vn}${mins === null ? '' : ' · dữ liệu nạp ' + mins + '′ trước'}</span>`;
}
// latest successful hourly load (ingest_runs is publicly readable)
async function liveLatestLoad(){
  try {
    const r = await sb.from('ingest_runs').select('id, ran_at').eq('status', 'ok').like('source', '%hourly%').order('ran_at', {ascending:false}).limit(1);
    return r.data && r.data[0] ? r.data[0] : null;
  } catch(e){ return null; }
}
function liveSchedule(){
  clearTimeout(LV.timer);
  LV.timer = setTimeout(async () => {
    const last = await liveLatestLoad();
    if(last && LV.lastLoadId != null && last.id !== LV.lastLoadId) liveRefreshAll();
    if(last){ LV.lastLoadId = last.id; LV.lastLoad = last.ran_at; }
    liveSchedule();
  }, LIVE_POLL_MS);
}
// reload the live race and, when it is safe, the month data behind the other Tracking cards
async function liveRefreshAll(){
  if(document.visibilityState !== 'visible'){ LV.pending = true; return; }
  LV.pending = false; LV.lastRefresh = Date.now();
  if(!LV.playing){ LV.key = ''; LV.dates = []; LV.lastHour = {}; LV.cur = null; renderLive().catch(e => console.warn(e)); }
  // the page that mounted the race reloads its own month numbers (home: progress + ranking)
  if(typeof CTX.onNewData === 'function') CTX.onNewData();
}
// the panel's height is remembered so the next visit can hold that space (home.js sets it on #hmLive) and nothing below jumps
const LV_H = 'lvHeight';
function liveSettle(){
  const host = document.getElementById('liveRace'); if(!host) return;
  const box = host.parentElement;
  setTimeout(() => {   // after Plotly has drawn
    const hh = host.offsetHeight; if(hh > 240){ try { localStorage.setItem(LV_H, String(hh)); } catch(e){} }
    if(box){ box.style.minHeight = ''; box.classList.remove('hm-hold'); }
  }, 600);
}
async function renderLive(){ try { return await renderLive0(); } finally { liveSettle(); } }
async function renderLive0(){
  const host = document.getElementById('liveRace'); if(!host) return;
  const h = H();
  try { if(!(await liveLoad())){ host.innerHTML = ''; return; } }
  catch(e){ host.innerHTML = h.missingSchema(e) ? '' : `<div class="live"><div class="live-empty">Không tải được số theo giờ: ${h.esc(e.message || e)}</div></div>`; return; }
  if(!host.dataset.built){
    host.dataset.built = '1';
    host.innerHTML = `<div class="live" role="region" aria-label="Live race">
      <div class="live-h"><span class="live-dot">LIVE</span><h2><em>Live race</em></h2>
        <div class="live-clock" id="lvClock" title="Giờ Mỹ (Los Angeles, Pacific Time). Dashboard kiểm tra mỗi 5 phút và tự làm mới ngay khi có lần nạp dữ liệu mới."></div>
        <div class="live-ctl"><div class="seg" role="group" aria-label="Khoảng thời gian"><button type="button" data-mode="day">Ngày</button><button type="button" data-mode="mtd">MTD</button></div>
          <select id="lvDate" aria-label="Ngày"></select>
          <div class="seg" role="group" aria-label="Nhóm theo"><button type="button" data-by="pic">PIC</button><button type="button" data-by="pl">Product line</button></div>
          <div class="seg" role="group" aria-label="Target"><button type="button" data-tg="base">Base</button><button type="button" data-tg="stretch">Stretch</button></div>
          <button type="button" id="lvPlay" title="Phát lại cuộc đua">▶ Replay</button></div></div>
      <div class="live-sub" id="lvSub"></div>
      <div class="live-kpis" id="lvKpis"></div>
      <div class="live-grid"><div class="live-card"><h3>Đường đua GMV</h3><div class="hint" id="lvLaneHint"></div><div id="lvLanes"></div></div>
        <div class="live-card"><h3 id="lvCumT"></h3><div class="hint" id="lvCumH"></div><div id="lvCum" class="plot"></div><div class="live-legend" id="lvLeg"></div></div></div>
      <div class="live-row"><div class="live-card"><h3>Top Product line · GMV</h3><div class="hint" id="lvTopGH"></div><div id="lvTopG" class="plot sm"></div></div>
        <div class="live-card"><h3>Top Product line · MKT spend</h3><div class="hint">Ads + promo; nhãn là %MKT/GMV — cao là đang đốt tiền. Rê chuột để xem SKU tốn nhất.</div><div id="lvTopM" class="plot sm"></div></div></div></div>`;
    host.querySelector('#lvDate').onchange = e => { LV.date = e.target.value; LV.follow = e.target.selectedIndex === 0; LV.cur = null; renderLive(); };
    host.querySelectorAll('[data-by]').forEach(b => b.onclick = () => { LV.by = b.dataset.by; renderLive(); });
    host.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { if(LV.mode === b.dataset.mode || LV.playing) return; LV.mode = b.dataset.mode; LV.cur = null; renderLive(); });
    host.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => { if(b.disabled || LV.target === b.dataset.tg) return;
      LV.target = b.dataset.tg; try { localStorage.setItem('lvTarget', LV.target); } catch(e){} renderLive(); });
    host.querySelector('#lvPlay').onclick = () => liveReplay();
    liveClock(); clearInterval(LV.clock); LV.clock = setInterval(liveClock, 1000);
    liveLatestLoad().then(l => { if(l){ LV.lastLoadId = l.id; LV.lastLoad = l.ran_at; } });
    liveSchedule();
    document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible' && (LV.pending || Date.now() - LV.lastRefresh > 65 * 60 * 1000 && LV.lastRefresh)) liveRefreshAll(); });
    LV.lastRefresh = Date.now();
  }
  const d0 = LV.date, mtd = LV.mode === 'mtd';
  const sel = host.querySelector('#lvDate');
  sel.innerHTML = LV.dates.map(d => `<option value="${d}" ${d === d0 ? 'selected' : ''}>${mtd ? 'MTD tới ' : ''}${['CN','T2','T3','T4','T5','T6','T7'][new Date(d + 'T00:00:00').getDay()]} ${h.dm(d)}</option>`).join('');
  host.querySelectorAll('[data-by]').forEach(b => b.classList.toggle('on', b.dataset.by === LV.by));
  host.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === LV.mode));
  const T = liveTargets(d0);
  host.querySelectorAll('[data-tg]').forEach(b => {
    b.classList.toggle('on', (b.dataset.tg === 'stretch') === T.stretch);
    if(b.dataset.tg === 'stretch'){ b.disabled = !liveHasStretch(); b.title = b.disabled ? 'Tháng này chưa có stretch target' : 'Đua theo stretch target'; }
  });
  const lastHour = LV.lastHour[d0] ?? -1, hh = x => String(x).padStart(2, '0');
  host.querySelector('#lvSub').textContent = (mtd ? `Từ ${h.dm(liveMonthStart(d0))} tới ${h.dm(d0)}` : `Ngày ${h.dm(d0)}`) +
    (lastHour >= 0 ? ` · số tới ${hh(lastHour)}:59 ngày ${h.dm(d0)} (giờ trong file hourly)` : ' · chưa có số theo giờ cho ngày này') + ' · tự làm mới khi có dữ liệu mới (kiểm tra mỗi 5 phút)';
  // Plotly loads beside the page (index.html, ttPlotlyP): wait for it here, after the shell is up and the rows are in
  if(typeof Plotly === 'undefined' && window.ttPlotlyP) await window.ttPlotlyP.catch(() => {});
  if(mtd) liveRenderMtd(d0, lastHour, T); else liveRenderDay(d0, lastHour, T);
}

function liveRenderDay(d0, lastHour, T){
  const h = H(), d1 = addDaysIso(d0, -1), d7 = addDaysIso(d0, -7);
  const today = LV.rows.filter(r => r.date === d0), yday = LV.rows.filter(r => r.date === d1), lw = LV.rows.filter(r => r.date === d7);
  const last = today.length ? Math.max(...today.map(r => +r.hour)) : -1;
  const upto = LV.cur === null ? last : LV.cur, hh = String(Math.max(upto, 0)).padStart(2, '0');
  const cur = today.filter(r => +r.hour <= upto);
  const t = liveAgg(cur), y = liveAgg(yday.filter(r => +r.hour <= upto));
  const dl = (a, b, inv) => { if(!b) return ''; const p = a / b - 1; const good = inv ? p < 0 : p > 0; return `<b class="${good ? 'up' : 'dn'}">${p > 0 ? '▲' : '▼'} ${Math.abs(p * 100).toFixed(1)}%</b> vs cùng giờ hôm trước`; };
  liveKpiHtml([
    ['GMV tới ' + hh + 'h', liveMoney(t.gmv), dl(t.gmv, y.gmv), 'gmv'],
    ['Units', Math.round(t.units).toLocaleString('en-US'), dl(t.units, y.units)],
    ['MKT spend', liveMoney(t.mkt), dl(t.mkt, y.mkt, true)],
    ['%MKT / GMV', t.gmv ? (t.mkt / t.gmv * 100).toFixed(1) + '%' : '—', y.gmv ? 'hôm trước ' + (y.mkt / y.gmv * 100).toFixed(1) + '%' : ''],
    ['CR (units/GV)', t.gv ? (t.units / t.gv * 100).toFixed(2) + '%' : '—', t.gv ? Math.round(t.gv).toLocaleString('en-US') + ' glance views' : ''],
  ]);
  // lanes: GMV of the day ÷ daily target (month target ÷ days); pace from yesterday's hourly curve
  const dim = liveDim(d0);
  const yc = liveCum(yday, 23), ytot = yc[23] || 0, pace = ytot ? (yc[Math.max(upto, 0)] || 0) / ytot : (upto + 1) / 24;
  liveLanes(cur, T, 1 / dim, pace, T.ok ? `Vị trí = GMV ÷ ${T.lbl} ngày (${T.lbl} tháng ÷ ${dim}). Cờ 🏁 = 100%; vạch dọc = mức cần có tới ${hh}h (${Math.round(pace * 100)}% theo nhịp ngày hôm trước).` : '', '% target ngày');
  const x = Array.from({length:24}, (_, i) => i);
  document.getElementById('lvCumT').textContent = 'GMV cộng dồn theo giờ';
  document.getElementById('lvCumH').textContent = 'Đường cam = ngày đang xem · nét đứt = hôm trước · chấm = cùng ngày tuần trước.';
  document.getElementById('lvLeg').innerHTML = `<span style="--c:${LIVE_C.gmv2}">Ngày ${h.dm(d0)}</span><span style="--c:${LIVE_C.y}">Hôm trước</span><span style="--c:${LIVE_C.w}">Tuần trước</span>`;
  // no value labels on this chart (too busy): texttemplate:'' opts out of draw()'s valueLabels
  h.draw('lvCum', [
    {type:'scatter', texttemplate:'', mode:'lines', x, y:liveCum(lw, 23), name:'Tuần trước', line:{color:LIVE_C.w, width:1.6, dash:'dot'}, hovertemplate:'Tuần trước %{x}h: %{y:$,.0f}<extra></extra>'},
    {type:'scatter', texttemplate:'', mode:'lines', x, y:liveCum(yday, 23), name:'Hôm trước', line:{color:LIVE_C.y, width:1.8, dash:'dash'}, hovertemplate:'Hôm trước %{x}h: %{y:$,.0f}<extra></extra>'},
    {type:'scatter', texttemplate:'', mode:'lines+markers', x, y:liveCum(today, upto), name:'Ngày đang xem', line:{color:LIVE_C.gmv2, width:3, shape:'spline'}, marker:{size:6, color:LIVE_C.gmv2, line:{color:'#0B1220', width:2}}, fill:'tozeroy', fillcolor:'rgba(217,89,38,.12)', hovertemplate:'%{x}h: %{y:$,.0f}<extra></extra>'},
  ], liveLay({xaxis:liveAx({range:[-0.3, 23.3], dtick:3, ticksuffix:'h'}), yaxis:liveAx({tickprefix:'$', tickformat:'~s', rangemode:'tozero'}), hovermode:'x unified'}));
  document.getElementById('lvTopGH').textContent = `Ngày ${h.dm(d0)}, tới ${hh}h. Rê chuột để xem SKU bán chạy nhất.`;
  liveTops(cur);
}
function liveRenderMtd(d0, lastHour, T){
  const h = H(), dim = liveDim(d0), dEnd = liveDay(d0);
  const upto = LV.cur === null ? dEnd : LV.cur;
  const cur = LV.rows.filter(r => liveDay(r.date) <= upto);
  // share of the month elapsed: full days before the last one + hours of the last one
  const lastFrac = upto === dEnd ? (lastHour >= 0 ? (lastHour + 1) / 24 : 1) : 1;
  const frac = (upto - 1 + lastFrac) / dim;
  const t = liveAgg(cur);
  liveKpiHtml([
    ['GMV MTD', liveMoney(t.gmv), T.ok ? `<b class="${t.gmv >= T.gmv * frac ? 'up' : 'dn'}">${Math.round(t.gmv / (T.gmv * frac) * 100)}%</b> target tới nay · ${Math.round(t.gmv / T.gmv * 100)}% target tháng` : '', 'gmv'],
    ['Units MTD', Math.round(t.units).toLocaleString('en-US'), T.ok && T.units ? `<b class="${t.units >= T.units * frac ? 'up' : 'dn'}">${Math.round(t.units / (T.units * frac) * 100)}%</b> target tới nay` : ''],
    ['MKT spend MTD', liveMoney(t.mkt), T.ok && T.mkt ? `<b class="${t.mkt <= T.mkt * frac ? 'up' : 'dn'}">${Math.round(t.mkt / (T.mkt * frac) * 100)}%</b> ngân sách tới nay` : ''],
    ['%MKT / GMV', t.gmv ? (t.mkt / t.gmv * 100).toFixed(1) + '%' : '—', T.ok && T.mkt ? 'target ' + (T.mkt / T.gmv * 100).toFixed(1) + '%' : ''],
    ['CR (units/GV)', t.gv ? (t.units / t.gv * 100).toFixed(2) + '%' : '—', t.gv ? Math.round(t.gv).toLocaleString('en-US') + ' glance views' : ''],
  ]);
  liveLanes(cur, T, frac, null, T.ok ? `Vị trí = GMV MTD ÷ ${T.lbl} tới ${h.dm(liveMonthStart(d0).slice(0, 8) + String(upto).padStart(2, '0'))} (target tháng × ${Math.round(frac * 100)}%). Cờ 🏁 = đúng tiến độ; qua cờ là đang vượt target. Số nhỏ bên phải: % tiến độ · % target cả tháng.` : '', '% tiến độ', frac);
  // cumulative by day vs straight-line target
  const by = Array(dim).fill(0); cur.forEach(r => { by[liveDay(r.date) - 1] += +r.gmv || 0; });
  let c = 0; const act = by.map((v, i) => i < upto ? (c += v) : null);
  const x = Array.from({length:dim}, (_, i) => i + 1);
  const tr = [];
  const xEnd = Math.min(dim, Math.max(upto + 3, 7)), xt = x.slice(0, xEnd);
  const tName = T.stretch ? 'Stretch target' : 'Target';
  if(T.ok) tr.push({type:'scatter', texttemplate:'', mode:'lines', x:xt, y:xt.map(d => T.gmv * d / dim), name:tName, line:{color:LIVE_C.y, width:1.8, dash:'dash'}, hovertemplate:tName + ' tới ngày %{x}: %{y:$,.0f}<extra></extra>'});
  tr.push({type:'scatter', texttemplate:'', mode:'lines+markers', x:xt, y:act.slice(0, xEnd), name:'Thực tế', line:{color:LIVE_C.gmv2, width:3}, marker:{size:6, color:LIVE_C.gmv2, line:{color:'#0B1220', width:2}}, fill:'tozeroy', fillcolor:'rgba(217,89,38,.12)',
    customdata:by.slice(0, xEnd).map((v, i) => i < upto ? v : null), hovertemplate:'Ngày %{x}: %{y:$,.0f} (trong ngày %{customdata:$,.0f})<extra></extra>'});
  document.getElementById('lvCumT').textContent = 'GMV cộng dồn theo ngày (MTD)';
  document.getElementById('lvCumH').textContent = T.ok ? `Đường cam = thực tế · nét đứt = ${T.lbl} chia đều theo ngày (cả tháng ${liveMoney(T.gmv)}). Cam nằm trên nét đứt là đang vượt ${T.lbl}.` : 'Chưa có target cho tháng này (file target của tháng này chưa được nạp).';
  document.getElementById('lvLeg').innerHTML = `<span style="--c:${LIVE_C.gmv2}">Thực tế</span>` + (T.ok ? `<span style="--c:${LIVE_C.y}">${tName}</span>` : '');
  h.draw('lvCum', tr, liveLay({xaxis:liveAx({range:[0.5, xEnd + 0.5], dtick:xEnd > 14 ? 5 : 1}), yaxis:liveAx({tickprefix:'$', tickformat:'~s', rangemode:'tozero'}), hovermode:'x unified'}));
  document.getElementById('lvTopGH').textContent = `Từ ${h.dm(liveMonthStart(d0))} tới ngày ${upto}. Rê chuột để xem SKU bán chạy nhất.`;
  liveTops(cur);
}
function liveKpiHtml(items){
  document.getElementById('lvKpis').innerHTML = items.map(([k, v, d, c]) => `<div class="live-k"><div class="k">${k}</div><div class="v ${c || ''}">${v}</div><div class="d">${d || '&nbsp;'}</div></div>`).join('');
}
// lanes: tShare = part of the month target that counts (1/dim for a day, 1 for MTD); pace = 0..1 where the group should be by now
function liveLanes(cur, T, tShare, pace, hint, pctLabel, monthFrac){
  const h = H();
  const groupOf = sku => { const k = h.skuInfo(sku); return !k ? 'Khác' : LV.by === 'pic' ? (k.pic || 'Unassigned') : (k.mainPL || 'Unclassified'); };
  const g = new Map(); cur.forEach(r => { const k = groupOf(r.sku); const a = g.get(k) || {k, gmv:0, mkt:0}; a.gmv += +r.gmv || 0; a.mkt += (+r.ads || 0) + (+r.promo || 0); g.set(k, a); });
  T.by.forEach((v, k) => { if(!g.has(k) && v * tShare > 50) g.set(k, {k, gmv:0, mkt:0}); });
  let list = [...g.values()].map(a => ({...a, t:(T.by.get(a.k) || 0) * tShare})).filter(a => a.gmv > 0 || a.t > 0);
  const hasT = list.some(a => a.t > 0), maxG = Math.max(1, ...list.map(a => a.gmv));
  list.forEach(a => { a.pct = a.t ? a.gmv / a.t : NaN; a.pos = hasT ? (a.t ? Math.min(1.15, a.pct) / 1.15 : 0) : a.gmv / maxG; });
  list.sort((a, b) => (hasT ? (isFinite(b.pct) ? b.pct : -1) - (isFinite(a.pct) ? a.pct : -1) : b.gmv - a.gmv) || b.gmv - a.gmv);
  list = list.slice(0, LV.by === 'pic' ? 8 : 12);
  document.getElementById('lvLaneHint').innerHTML = hasT ? hint : 'Không có target cho tháng này: vị trí so với người dẫn đầu.';
  const pacePos = pace === null ? '0' : (Math.min(1.15, pace) / 1.15 * 100).toFixed(1);
  const num = a => `<b>${liveMoney(a.gmv)}</b><small>${hasT && a.t ? Math.round(a.pct * 100) + pctLabel + (monthFrac ? ' · ' + Math.round(a.pct * monthFrac * 100) + '% tháng' : '') : ''}</small>`;
  const nm = (a, i) => `${i === 0 && a.gmv > 0 ? '🥇 ' : ''}${h.esc(a.k)}<small>MKT ${liveMoney(a.mkt)}${a.gmv ? ' · ' + Math.round(a.mkt / a.gmv * 100) + '%' : ''}</small>`;
  const lanes = document.getElementById('lvLanes');
  const same = lanes.children.length === list.length && [...lanes.children].every((c, i) => c.dataset.k === list[i].k) && lanes.dataset.t === String(hasT);
  if(same){ list.forEach((a, i) => { const c = lanes.children[i]; c.querySelector('.fill').style.width = (a.pos * 100).toFixed(1) + '%'; c.querySelector('.runner').style.left = (a.pos * 100).toFixed(1) + '%'; c.querySelector('.num').innerHTML = num(a); c.querySelector('.nm').innerHTML = nm(a, i); c.classList.toggle('lead', i === 0 && a.gmv > 0); const p = c.querySelector('.pace'); if(p) p.style.left = pacePos + '%'; }); return; }
  lanes.dataset.t = String(hasT);
  lanes.innerHTML = list.map((a, i) => `<div class="lane${i === 0 && a.gmv > 0 ? ' lead' : ''}" data-k="${h.esc(a.k)}"><div class="nm" title="${h.esc(a.k)}">${nm(a, i)}</div>
    <div class="track"><div class="fill" style="width:${(a.pos * 100).toFixed(1)}%"></div>${hasT && a.t ? `${pace === null ? '' : `<div class="pace" style="left:${pacePos}%"></div>`}<span class="flag" style="right:${(100 - 100 / 1.15).toFixed(1)}%">🏁</span>` : ''}<div class="runner" style="left:${(a.pos * 100).toFixed(1)}%">${i + 1}</div></div>
    <div class="num">${num(a)}</div></div>`).join('') || '<div class="live-empty">Chưa có doanh số.</div>';
}
// top product lines (SKU detail in the tooltip)
function liveTops(cur){
  const h = H();
  const byPl = new Map(); cur.forEach(r => { const k = h.skuInfo(r.sku); const pl = (k && k.mainPL) || 'Unclassified';
    const a = byPl.get(pl) || {pl, gmv:0, mkt:0, sk:new Map()}; const g = +r.gmv || 0, m = (+r.ads || 0) + (+r.promo || 0); a.gmv += g; a.mkt += m;
    const x = a.sk.get(r.sku) || {gmv:0, mkt:0}; x.gmv += g; x.mkt += m; a.sk.set(r.sku, x); byPl.set(pl, a); });
  const narrow = (document.getElementById('lvTopG') || {}).clientWidth < 520;
  const lab = s => narrow && s.pl.length > 14 ? s.pl.slice(0, 13) + '…' : s.pl;
  const topSk = (s, key) => [...s.sk].sort((a, b) => b[1][key] - a[1][key]).slice(0, 3).filter(([, v]) => v[key] > 0).map(([sku, v]) => sku + ' ' + liveMoney(v[key])).join(' · ') || '—';
  const tg = [...byPl.values()].filter(s => s.gmv > 0).sort((a, b) => b.gmv - a.gmv).slice(0, 10).reverse();
  const tm = [...byPl.values()].filter(s => s.mkt > 0).sort((a, b) => b.mkt - a.mkt).slice(0, 10).reverse();
  const barLay = () => liveLay({margin:{l:narrow ? 100 : 170, r:narrow ? 70 : 84, t:4, b:26}, xaxis:liveAx({tickprefix:'$', tickformat:'~s', rangemode:'tozero'}), yaxis:liveAx({automargin:false, tickfont:{color:LIVE_C.ink, size:11.5}}), bargap:.35});
  const empty = (id, msg) => { const el = document.getElementById(id); if(window.Plotly && el._fullLayout) Plotly.purge(el); el.innerHTML = `<div class="live-empty">${msg}</div>`; };
  if(tg.length) h.draw('lvTopG', [{type:'bar', orientation:'h', y:tg.map(lab), x:tg.map(s => s.gmv), marker:{color:LIVE_C.gmv, line:{color:'#0B1220', width:2}}, text:tg.map(s => liveMoney(s.gmv)), textposition:'outside', textfont:{color:LIVE_C.ink, size:11}, cliponaxis:false,
    customdata:tg.map(s => [s.mkt, s.gmv ? s.mkt / s.gmv : 0, s.pl, topSk(s, 'gmv')]), hovertemplate:'<b>%{customdata[2]}</b><br>GMV %{x:$,.0f}<br>MKT %{customdata[0]:$,.0f} (%{customdata[1]:.0%})<br>Top SKU: %{customdata[3]}<extra></extra>'}], barLay());
  else empty('lvTopG', 'Chưa có doanh số.');
  if(tm.length) h.draw('lvTopM', [{type:'bar', orientation:'h', y:tm.map(lab), x:tm.map(s => s.mkt), marker:{color:LIVE_C.mkt, line:{color:'#0B1220', width:2}}, text:tm.map(s => liveMoney(s.mkt) + (s.gmv ? ' · ' + Math.round(s.mkt / s.gmv * 100) + '%' : ' · no GMV')), textposition:'outside', textfont:{color:LIVE_C.ink, size:11}, cliponaxis:false,
    customdata:tm.map(s => [s.gmv, s.pl, topSk(s, 'mkt')]), hovertemplate:'<b>%{customdata[1]}</b><br>MKT %{x:$,.0f}<br>GMV %{customdata[0]:$,.0f}<br>Tốn nhất: %{customdata[2]}<extra></extra>'}], barLay());
  else empty('lvTopM', 'Chưa có chi phí MKT.');
}
// replay: hour by hour (Ngày) or day by day (MTD)
function liveReplay(){
  if(LV.playing || !LV.rows) return;
  const mtd = LV.mode === 'mtd';
  const rows = mtd ? LV.rows : LV.rows.filter(r => r.date === LV.date); if(!rows.length) return;
  const first = mtd ? 1 : 0, last = mtd ? liveDay(LV.date) : Math.max(...rows.map(r => +r.hour));
  const lab = v => mtd ? 'ngày ' + v : String(v).padStart(2, '0') + 'h';
  LV.playing = true; LV.cur = first;
  const btn = document.getElementById('lvPlay'); btn.classList.add('on');
  const step = () => { renderLive(); btn.textContent = '■ ' + lab(LV.cur);
    if(LV.cur >= last){ LV.playing = false; LV.cur = null; btn.classList.remove('on'); btn.textContent = '▶ Replay'; renderLive(); return; }
    LV.cur++; setTimeout(step, mtd ? 800 : 650); };
  step();
}

window.LiveRace = {
  // start what does not need the month rows (latest hourly day + its last hour, latest load id, session) as the page mounts
  warm(client){
    sb = client;
    const last = Promise.resolve(sb.from('sales_hourly').select('date').order('date', {ascending:false}).limit(1))
      .then(async r => { if(!r.error && r.data && r.data[0]) await liveLastHour(r.data[0].date); return r; });
    last.catch(() => {});
    LV.pre = {ing: liveIngestId(), uid: liveUid(), last};
  },
  mount(host, ctx){
    CTX = Object.assign({rows:[], hidden:new Set()}, ctx || {});
    sb = CTX.sb; HIDDEN_SKUS = CTX.hidden || new Set();
    SKU = new Map(CTX.rows.map(r => [r.sku, r]));
    // the race draws into #liveRace (its ids are fixed): one inside the page's own container
    if(host && !host.querySelector('#liveRace')) host.innerHTML = '<div id="liveRace"></div>';
    return renderLive();
  },
  // new month numbers on the page (targets / SKU owners): redraw with them
  clearCache(){ return LvCache.clear(); },
  update(ctx){ Object.assign(CTX, ctx || {}); HIDDEN_SKUS = CTX.hidden || HIDDEN_SKUS; SKU = new Map(CTX.rows.map(r => [r.sku, r])); if(!LV.playing) return renderLive(); },
};
})();
