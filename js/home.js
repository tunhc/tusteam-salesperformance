// =====================================================================
// TusTeam Portal · home page data (loaded by index.html after portal.js)
//   · US clock in the hero
//   · SKU alerts (supabase_sku_alerts.sql): OOS risk, Ineligible Ads, price out of OPR, listing split; plus the
//     issues PIC notes / traffic show (block zipcode, long shipping, listing errors, glance view drop), formerly the
//     Issue monitor of Tracking Target
//   · Month progress: GMV vs target, MKT spent vs target, %MKT/GMV vs target, CM3 (estimate)
//       a PIC sees their own products; manager / leader see the team and every PIC (auth.js ttIsLead)
//   · Live race (live-race.js, moved here from the dashboard's Tracking Target)
//   · Product line ranking: Keepa main rank (BSR) + sub rank, up / down, with GMV, MKT, CM3, sell-through
//   · Amazon news (amazon_news, supabase_home.sql): AI scans Amazon US news every morning
//     (edge function amazon-news-scan, labelled + stored); manager / leader can scan now, post, pin, delete
// Same numbers as the dashboard: targets_monthly (base target), sales_daily, skus (PIC, product line,
// stock, CM3 cost stack: CM3 = units × cm3_unit_base − (ads × 0.985 + promo), SPT lane without MKT).
// =====================================================================
(function(){
'use strict';
const HOME = window.HOME = {};
const S = {sb:null, month:'', asOf:'', day:0, dim:30, rows:[], hidden:new Set(), keepa:new Map(), hist:new Map(), keepaAt:'', histOk:false,
  news:[], newsOk:true, scanLast:null, scanOk:null, scanning:false, newsCat:'', lead:false, mine:'', scope:'', open:new Set(), sort:'gmv', dir:-1, newsForm:false, loading:false, err:'', retDone:false};

// ---------------------------------------------------------------- helpers
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const div = (a, b) => (b ? a / b : NaN);
const f$ = v => !isNum(v) ? '—' : (v < 0 ? '−$' : '$') + (Math.abs(v) >= 1e6 ? (Math.abs(v) / 1e6).toFixed(2) + 'M' : Math.abs(v) >= 1e4 ? (Math.abs(v) / 1e3).toFixed(1) + 'K' : Math.round(Math.abs(v)).toLocaleString('en-US'));
const fP = (v, d = 1) => !isNum(v) ? '—' : (v * 100).toFixed(d) + '%';
const fN = v => !isNum(v) ? '—' : Math.round(v).toLocaleString('en-US');
const dm = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '';
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dimOf = iso => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 0)).getUTCDate();
// today in the US (Pacific), the day the sales files are on
const usToday = () => new Intl.DateTimeFormat('en-CA', {timeZone:'America/Los_Angeles', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());
const amz = asin => 'https://www.amazon.com/dp/' + encodeURIComponent(asin);
// Pages of 1000 rows. `first` pages go out together (big tables: 6), each next round is larger, so 11 pages take 3 round trips
// instead of 11. A small table (first = 1) stops after one request when the page is not full.
async function pageAll(make, first = 1){
  const size = 1000, get = p => make().range(p * size, p * size + size - 1).then(({data, error}) => { if(error) throw error; return data || []; });
  let all = [], p = 0, batch = first;
  for(;;){
    const res = await Promise.all(Array.from({length:batch}, (_, i) => get(p + i)));
    let short = false;
    for(const d of res){ all = all.concat(d); if(d.length < size){ short = true; break; } }
    if(short) return all;
    p += batch; batch = Math.min(batch * 2 + 2, 8);
  }
}
const missing = e => /does not exist|Could not find|schema cache|42P01|42883|42703|PGRST20/.test(String(e && (e.message || e.code || e)));

// ---------------------------------------------------------------- US clock (hero)
function clockHTML(){
  const now = new Date();
  const part = (tz, o) => new Intl.DateTimeFormat('en-US', Object.assign({timeZone:tz, hour12:false}, o)).formatToParts(now).reduce((a, p) => (a[p.type] = p.value, a), {});
  const pt = part('America/Los_Angeles', {hour:'2-digit', minute:'2-digit', second:'2-digit', weekday:'short', day:'2-digit', month:'2-digit', timeZoneName:'short'});
  const et = part('America/New_York', {hour:'2-digit', minute:'2-digit', timeZoneName:'short'});
  const vn = part('Asia/Ho_Chi_Minh', {hour:'2-digit', minute:'2-digit'});
  const h = x => x === '24' ? '00' : x;
  return `<span class="uc-flag" aria-hidden="true">🇺🇸</span><span>Bây giờ ở Mỹ</span><b class="uc-t">${h(pt.hour)}:${pt.minute}<small>:${pt.second}</small></b>`
    + `<span class="uc-z">${pt.timeZoneName} · ${pt.weekday} ${pt.day}/${pt.month}</span><span class="uc-s">East coast ${h(et.hour)}:${et.minute} ${et.timeZoneName} · VN ${h(vn.hour)}:${vn.minute}</span>`;
}
let clockTimer = null;
HOME.startClock = function(){
  const tick = () => { const el = document.getElementById('usClock'); if(el) el.innerHTML = clockHTML(); else clearInterval(clockTimer); };
  clearInterval(clockTimer); tick(); clockTimer = setInterval(tick, 1000);
};

// ---------------------------------------------------------------- load
async function load(){
  const sb = S.sb, today = usToday();
  const mr = await sb.from('targets_monthly').select('month').lte('month', today.slice(0, 7) + '-01').order('month', {ascending:false}).limit(1);
  if(mr.error) throw mr.error;
  S.month = mr.data && mr.data[0] ? mr.data[0].month : '';
  if(!S.month) throw new Error('Chưa có file target nào trong Supabase.');
  const next = addDays(S.month, dimOf(S.month));
  // the page only needs each SKU's total for the month (sales_by_sku: ~330 rows, one request) and the last day with data
  const [skus, targets, sums, asOf] = await Promise.all([
    pageAll(() => sb.from('skus').select('*').order('sku')),
    pageAll(() => sb.from('targets_monthly').select('*').eq('month', S.month).order('sku')),
    sb.rpc('sales_by_sku', {p_from:S.month, p_to:addDays(next, -1)}).then(r => { if(r.error) throw r.error; return r.data || []; }),
    sb.from('sales_daily').select('date').gte('date', S.month).lt('date', next).order('date', {ascending:false}).limit(1)
      .then(r => { if(r.error) throw r.error; return r.data && r.data[0] ? r.data[0].date : ''; }),
  ]);
  const tBy = new Map(targets.map(t => [t.sku, t]));
  const aBy = new Map(sums.map(r => [r.sku, {units:+r.units || 0, gmv:+r.gmv || 0, ads:+r.ads || 0, promo:+r.promo || 0}]));
  S.asOf = asOf; S.dim = dimOf(S.month); S.day = asOf ? +asOf.slice(8, 10) : 0;
  // SKUs "Inactived" in the follow-up stay off, as on the dashboard (R9SH kept: it still has a target)
  const inactive = k => /^inactiv/i.test(String(k.lifecycle || '').trim()) && k.sku !== 'R9SH';
  S.hidden = new Set(skus.filter(inactive).map(k => k.sku));
  // stock in the Y4A warehouses per SKU (Block DS: an offer without it cannot ship from us, so it is not urgent)
  S.y4a = new Map(skus.map(k => [k.sku, +k.salable_y4a || 0]));
  S.invAt = skus.reduce((d, k) => k.inventory_as_of && String(k.inventory_as_of) > d ? String(k.inventory_as_of) : d, '');
  S.rows = skus.filter(k => !inactive(k)).map(k => {
    const t = tBy.get(k.sku) || {}, a = aBy.get(k.sku) || {units:0, gmv:0, ads:0, promo:0};
    const base = k.cm3_unit_base == null || k.cm3_unit_base === '' ? null : +k.cm3_unit_base, spt = k.cm3_lane === 'SPT';
    const cm3 = (u, ads, promo) => base === null ? 0 : u * base - (spt ? 0 : ads * 0.985 + promo);
    const tUnits = +t.target_units || 0, tGmv = +t.target_gmv || 0, tAds = +t.ads_target || 0, tPromo = +t.promo_target || 0;
    return {
      sku:k.sku, asin:k.asin || '', pic:k.pic || 'Unassigned', mainPL:k.main_pl || 'Unclassified', subPL:k.sub_pl || '', name:k.product_name || '',
      stock:(+k.salable_y4a || 0) + (+k.salable_amz || 0), hasCm3:base !== null,
      units:a.units, gmv:a.gmv, mkt:a.ads + a.promo, cm3:cm3(a.units, a.ads, a.promo), cm3g:base === null ? 0 : a.gmv,
      tUnits, tGmv, tMkt:tAds + tPromo, tCm3:cm3(tUnits, tAds, tPromo), tCm3g:base === null ? 0 : tGmv,
      // shape the live race expects
      targetGMV:tGmv, targetUnits:tUnits, mktTarget:tAds + tPromo, tBase:{units:tUnits, gmv:tGmv, ads:tAds, promo:tPromo},
      tStretch:t.stretch_gmv === null || t.stretch_gmv === undefined ? null : {units:+t.stretch_units || 0, gmv:+t.stretch_gmv || 0, ads:+t.stretch_ads || 0, promo:+t.stretch_promo || 0},
    };
  });
  S.hasStretch = targets.some(t => t.stretch_gmv !== null && t.stretch_gmv !== undefined);
  // the PIC-note / glance view block only needs the month, as-of day and S.rows (all set above): start it now so it runs
  // next to the Keepa / news / returns pages below instead of after everything
  S.issuesP = loadIssues().catch(e => { console.warn('issues', e); Object.assign(IS.ok, {notes:false, tw:false, gv:false, gvp:false}); IS.loaded = true; }).then(() => renderAlerts());
  // Keepa ranks (Ranking card) and returns (Return tile) carry on after this returns, so the race and the first screen
  // do not wait for them
  S.retP = loadReturns(); S.keepaP = loadKeepa();
}
// Customer returns (daily export only), rolling 30 days ending at the latest day with data, by SKU. Returns are by return
// date; the hourly export has none. If sales_daily has no customer_returns column yet, S.retOk = false and the tile says so.
const RET_DAYS = 30;
async function loadReturns(){
  // built aside and swapped in at the end: a refresh behind the cached paint must not show an empty Return tile meanwhile
  const ret = new Map(), retTo = S.asOf || usToday(), retFrom = addDays(retTo, 1 - RET_DAYS); let ok = true;
  try {
    const d = await pageAll(() => S.sb.from('sales_daily').select('sku,date,units,gmv,customer_returns').gte('date', retFrom).lte('date', retTo).order('id'), 6);
    d.forEach(r => { const a = ret.get(r.sku) || {ret:0, retG:0, units:0, gmv:0}, q = +r.customer_returns || 0;
      a.ret += q; a.units += +r.units || 0; a.gmv += +r.gmv || 0; if(q > 0 && +r.units > 0) a.retG += q * (+r.gmv || 0) / +r.units; ret.set(r.sku, a); });
  } catch(e){ if(!missing(e)) console.warn('returns', e); ok = false; }
  S.ret = ret; S.retOk = ok; S.retFrom = retFrom; S.retTo = retTo; S.retDone = true;
}
async function loadKeepa(){
  const asins = [...new Set(S.rows.map(r => r.asin).filter(Boolean))];
  const keepa = new Map(), hist = new Map(); let keepaAt = '', liveN = 0, fileAt = '';   // swapped into S at the end (see loadReturns)
  if(!asins.length){ Object.assign(S, {keepa, hist, keepaAt, liveN, fileAt, histOk:false, histFrom:''}); return; }
  const chunks = []; for(let i = 0; i < asins.length; i += 150) chunks.push(asins.slice(i, i + 150));
  const since = addDays(usToday(), -35);
  const rows = (table, cols, q) => Promise.all(chunks.map(c => pageAll(() => q(S.sb.from(table).select(cols).in('asin', c)))))
    .then(p => p.flat(), e => { if(!missing(e)) console.warn(table, e); return []; });
  // Rank comes from the Keepa API pull (pull-keepa, hourly: keepa_products now + keepa_daily per day). The Keepa file
  // (keepa_prices / keepa_rank_daily, via pull-inventory) is only the fallback for an ASIN the API has no rank for.
  const [live, daily, file, fileHist] = await Promise.all([
    rows('keepa_products', 'asin,bsr,root_category,main_sub_category,main_sub_rank,fetched_at', q => q),
    rows('keepa_daily', 'asin,day,bsr,sub_rank', q => q.gte('day', since).order('asin').order('day')),
    rows('keepa_prices', '*', q => q),
    rows('keepa_rank_daily', 'asin,day,sales_rank,sub_rank,sub_category,sub_rank_at', q => q.gte('day', since).order('asin').order('day')),
  ]);
  const fileBy = new Map(file.map(k => [k.asin, k]));
  live.filter(p => p.bsr != null).forEach(p => {
    const f = fileBy.get(p.asin) || {}, ownSub = p.main_sub_rank != null;
    keepa.set(p.asin, {asin:p.asin, live:true, sales_rank:p.bsr, root_category:p.root_category || f.root_category,
      sub_rank:ownSub ? p.main_sub_rank : f.sub_rank, sub_category:ownSub ? p.main_sub_category : f.sub_category,
      sub_rank_at:ownSub ? null : f.sub_rank_at, sales_rank_30d:f.sales_rank_30d, loaded_at:p.fetched_at});
    liveN++; if((p.fetched_at || '') > keepaAt) keepaAt = p.fetched_at;
  });
  file.forEach(k => { if((k.loaded_at || '') > fileAt) fileAt = k.loaded_at; if(!keepa.has(k.asin)) keepa.set(k.asin, k); });
  // daily rank history: up / down vs 7 days ago, sparkline. The API's days for an ASIN it ranks, else the file's.
  daily.filter(h => h.bsr != null).forEach(h => { const l = hist.get(h.asin) || []; l.push({asin:h.asin, day:h.day, sales_rank:h.bsr, sub_rank:h.sub_rank}); hist.set(h.asin, l); });
  fileHist.forEach(h => { if(keepa.get(h.asin)?.live) return; const l = hist.get(h.asin) || []; l.push(h); hist.set(h.asin, l); });
  Object.assign(S, {keepa, hist, keepaAt, liveN, fileAt, histOk:hist.size > 0, histFrom:[...hist.values()].flat().reduce((m, x) => !m || x.day < m ? x.day : m, '')});
}
async function loadNews(){
  try {
    const r = await S.sb.from('amazon_news').select('*').order('pinned', {ascending:false}).order('published_on', {ascending:false}).order('id', {ascending:false}).limit(30);
    if(r.error) throw r.error;
    S.news = r.data || []; S.newsOk = true;
  } catch(e){ S.news = []; S.newsOk = !missing(e); if(S.newsOk) console.warn('news', e); }
  // last AI scan (amazon_news_scans): shown in the header so "no new item" reads as checked, not stale
  try {
    const q = await S.sb.from('amazon_news_scans').select('ran_at,finished_at,status,added,found,message').order('ran_at', {ascending:false}).limit(10);
    if(q.error) throw q.error;
    S.scanLast = (q.data || [])[0] || null; S.scanOk = (q.data || []).find(x => x.status === 'ok') || null;
  } catch(e){ S.scanLast = S.scanOk = null; }
}

// ---------------------------------------------------------------- aggregates
function agg(rows){
  const a = {n:rows.length, units:0, gmv:0, mkt:0, cm3:0, cm3g:0, tUnits:0, tGmv:0, tMkt:0, tCm3:0, tCm3g:0, stock:0, cm3n:0};
  rows.forEach(r => { ['units','gmv','mkt','cm3','cm3g','tUnits','tGmv','tMkt','tCm3','tCm3g','stock'].forEach(k => { a[k] += r[k] || 0; }); if(r.hasCm3) a.cm3n++; });
  a.mktPct = div(a.mkt, a.gmv); a.tMktPct = div(a.tMkt, a.tGmv);
  a.cm3Pct = div(a.cm3, a.cm3g); a.tCm3Pct = div(a.tCm3, a.tCm3g);
  a.str = div(a.units, a.units + a.stock);
  return a;
}
const frac = () => S.day && S.dim ? S.day / S.dim : 0;
const scopeRows = () => S.rows.filter(r => !S.scope || r.pic === S.scope);
// higher-is-better pace: actual ÷ (target × share of the month gone)
function tone(actual, target, lowerBetter){
  const f = frac(); if(!target || !f) return 'neu';
  const r = actual / (target * f);
  if(lowerBetter) return r <= 1 ? 'good' : r <= 1.1 ? 'warn' : 'crit';
  return r >= 1 ? 'good' : r >= .9 ? 'warn' : 'crit';
}
const TONE_TXT = {good:'Đúng / vượt tiến độ', warn:'Hơi chậm', crit:'Chậm tiến độ', neu:'Chưa có target'};
const TONE_TXT_MKT = {good:'Trong ngân sách', warn:'Hơi vượt nhịp chi', crit:'Chi vượt nhịp', neu:'Chưa có ngân sách'};

// ---------------------------------------------------------------- progress
function bar(actual, target, t){
  const w = target ? Math.min(100, actual / target * 100) : 0, f = frac();
  return `<div class="pbar ${t}" role="img" aria-label="${target ? Math.round(actual / target * 100) + '% target tháng' : 'chưa có target'}"><i style="width:${w.toFixed(1)}%"></i>${target && f ? `<em style="left:${(f * 100).toFixed(1)}%" title="Mức cần có tới hôm nay (${Math.round(f * 100)}% tháng)"></em>` : ''}</div>`;
}
function cards(a){
  const f = frac();
  const gT = tone(a.gmv, a.tGmv), mT = tone(a.mkt, a.tMkt, true);
  const pctT = !isNum(a.mktPct) || !isNum(a.tMktPct) ? 'neu' : a.mktPct <= a.tMktPct ? 'good' : a.mktPct <= a.tMktPct + .02 ? 'warn' : 'crit';
  const cT = a.cm3n ? tone(a.cm3, a.tCm3) : 'neu';
  const runrate = f ? a.gmv / f : NaN;
  const card = (k, t, label, val, of, body, foot) => `<div class="pc ${t}"><div class="pk">${label}<span class="chip ${t}">${k}</span></div><div class="pv">${val}${of ? `<small> / ${of}</small>` : ''}</div>${body}<div class="pf">${foot}</div></div>`;
  return `<div class="pcards">
    ${card(TONE_TXT[gT], gT, 'GMV đạt được', f$(a.gmv), f$(a.tGmv) + ' target', bar(a.gmv, a.tGmv, gT),
      a.tGmv ? `<b>${fP(a.gmv / a.tGmv, 0)}</b> target tháng · <b>${fP(div(a.gmv, a.tGmv * f), 0)}</b> tiến độ · run-rate ≈ ${f$(runrate)}` : 'Chưa có target GMV')}
    ${card(TONE_TXT_MKT[mT], mT, 'MKT đã chi', f$(a.mkt), f$(a.tMkt) + ' ngân sách', bar(a.mkt, a.tMkt, mT),
      a.tMkt ? `<b>${fP(a.mkt / a.tMkt, 0)}</b> ngân sách tháng · còn ${f$(a.tMkt - a.mkt)}` : 'Chưa có ngân sách MKT')}
    ${card(pctT === 'neu' ? '—' : pctT === 'good' ? 'Thấp hơn target' : 'Cao hơn target', pctT, '%MKT / GMV', fP(a.mktPct), 'target ' + fP(a.tMktPct), '',
      isNum(a.mktPct) && isNum(a.tMktPct) ? `${a.mktPct <= a.tMktPct ? 'Thấp hơn' : 'Cao hơn'} target <b>${Math.abs((a.mktPct - a.tMktPct) * 100).toFixed(1)} điểm %</b>` : '')}
    ${card(cT === 'neu' ? 'Ước tính' : TONE_TXT[cT], cT, 'CM3 (ước tính)', f$(a.cm3), a.cm3n ? f$(a.tCm3) + ' target' : '', a.cm3n ? bar(Math.max(0, a.cm3), Math.max(0, a.tCm3), cT) : '',
      a.cm3n ? `CM3 <b>${fP(a.cm3Pct)}</b> GMV (target ${fP(a.tCm3Pct)}) · ${a.cm3n}/${a.n} SKU có cost stack` : 'Chưa có cost stack CM3 cho các SKU này')}
  </div>`;
}
function picTable(){
  const pics = [...new Set(S.rows.map(r => r.pic))].filter(p => S.rows.some(r => r.pic === p && (r.tGmv || r.gmv)));
  const list = pics.map(p => ({p, a:agg(S.rows.filter(r => r.pic === p))})).sort((x, y) => div(y.a.gmv, y.a.tGmv) - div(x.a.gmv, x.a.tGmv) || y.a.gmv - x.a.gmv);
  const person = window.TT_PEOPLE_BY_PIC || {};
  const cell = (act, tgt, t, txt) => `<div class="tc">${bar(act, tgt, t)}<span>${txt}</span></div>`;
  return `<div class="ptbl"><table><thead><tr><th>PIC</th><th>GMV vs target</th><th>MKT đã chi vs ngân sách</th><th class="num">%MKT / GMV</th><th class="num">CM3 (ước tính)</th></tr></thead><tbody>
    ${list.map(({p, a}) => { const gT = tone(a.gmv, a.tGmv), mT = tone(a.mkt, a.tMkt, true), who = person[p];
      const pctT = !isNum(a.mktPct) || !isNum(a.tMktPct) ? '' : a.mktPct <= a.tMktPct ? 'good' : 'crit';
      return `<tr data-scope="${esc(p)}" class="${S.scope === p ? 'on' : ''}" title="Xem riêng ${esc(p)}">
        <td><div class="who">${who ? who.avatar : ''}<div><b>${esc(p)}</b><small>${who ? esc(who.role) : ''}</small></div></div></td>
        <td>${cell(a.gmv, a.tGmv, gT, `<b>${f$(a.gmv)}</b> / ${f$(a.tGmv)} · ${a.tGmv ? fP(a.gmv / a.tGmv, 0) : '—'}`)}</td>
        <td>${cell(a.mkt, a.tMkt, mT, `<b>${f$(a.mkt)}</b> / ${f$(a.tMkt)} · ${a.tMkt ? fP(a.mkt / a.tMkt, 0) : '—'}`)}</td>
        <td class="num"><b class="${pctT}">${fP(a.mktPct)}</b><small>target ${fP(a.tMktPct)}</small></td>
        <td class="num"><b>${f$(a.cm3)}</b><small>${a.cm3n ? fP(a.cm3Pct) + ' GMV · target ' + fP(a.tCm3Pct) : 'chưa có cost stack'}</small></td></tr>`; }).join('')}
  </tbody></table></div>`;
}
function renderProgress(){
  const el = document.getElementById('hmProgress'); if(!el) return;
  if(S.err){ el.innerHTML = `<div class="card"><h3>Tiến độ tháng</h3><div class="hint">Không tải được số: ${esc(S.err)}</div></div>`; return; }
  if(!S.month){ el.innerHTML = `<div class="card"><h3>Tiến độ tháng</h3><div class="hint">Đang tải số…</div></div>`; return; }
  const a = agg(scopeRows()), mLbl = 'tháng ' + +S.month.slice(5, 7) + '/' + S.month.slice(0, 4);
  const pics = [...new Set(S.rows.map(r => r.pic))].filter(p => S.rows.some(r => r.pic === p && (r.tGmv || r.gmv))).sort();
  const who = S.scope ? S.scope : 'cả team';
  const sel = S.lead ? `<label class="scope">Xem theo <select id="hmScope"><option value="">Cả team</option>${pics.map(p => `<option ${p === S.scope ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>` : '';
  el.innerHTML = `<div class="card"><div class="ch"><div><h3>Tiến độ ${mLbl} · ${esc(who)}${tipI(`Vạch dọc trên thanh = mức cần có tới hôm nay (${Math.round(frac() * 100)}% tháng, ngày ${S.day}/${S.dim}).${!S.lead && S.mine ? '<br>Đang xem sản phẩm của mình.' : ''}`)}</h3>
      <div class="hint">${S.asOf ? `Số tới hết ${dm(S.asOf)} (giờ Mỹ) · target Base` : 'Tháng này chưa có số bán'}</div></div>
      <div class="ch-r">${sel}<a class="btn" href="tracking-target.html">Mở Tracking Target</a></div></div>
    ${cards(a)}
    ${S.lead ? `<h4 class="sub-h">Theo từng PIC</h4>${picTable()}` : ''}
  </div>`;
  const s = document.getElementById('hmScope'); if(s) s.onchange = () => { S.scope = s.value; S.open.clear(); renderAlerts(); renderProgress(); renderRank(); };
  el.querySelectorAll('tr[data-scope]').forEach(tr => tr.onclick = () => { S.scope = S.scope === tr.dataset.scope ? '' : tr.dataset.scope; S.open.clear(); renderAlerts(); renderProgress(); renderRank(); });
}

// ---------------------------------------------------------------- competitor deals (Market tab data)
// RPC market_deal_watch (supabase_market_deal_watch.sql): per Market product line the top-3 competitor brands by Helium 10
// revenue (the "key" ones) and every competitor brand with a deal running now. A deal = keepa_deals row of a competitor
// ASIN with end_utc null and not hidden, the same rule as the Market tab's Deals alert. Shown as one tile of the alerts grid.
const DW = {loaded:false, ok:false, data:null};
const DW_T = {amazon_deal:'Amazon deal', price_drop:'Giảm giá', lightning_deal:'Lightning', coupon:'Coupon'};
// amazon_deal = the deal Keepa reports on the product page: its badge ("Limited time deal"), else its dealType
// short names first (BD = Limited time deal, Countdown = "Ends in …"), else the badge, else the dealType
const DW_SHORT = {LIMITED_TIME_DEAL:'BD', COUNTDOWN_ENDS_IN:'Countdown'};
const DW_KIND = {PRIME_EXCLUSIVE:'Prime exclusive deal', PRIME_DAY:'Prime Day deal', APP_ONLY:'Deal chỉ trên app'};
const dwType = d => d.type !== 'amazon_deal' ? DW_T[d.type] || d.type
  : DW_SHORT[d.dtype] || d.badge || DW_KIND[d.dtype] || String(d.dtype || 'Amazon deal').replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
async function loadDeals(){
  try {
    const r = await S.sb.rpc('market_deal_watch', {p_weeks:13, p_top:3});
    if(r.error) throw r.error;
    DW.data = r.data; DW.ok = !!(r.data && Array.isArray(r.data.lines));
  } catch(e){ console.warn('deal watch', e); DW.ok = false; DW.data = null; }
  DW.loaded = true;
}
const dealPct = d => +d.drop > 0 ? '−' + Math.round(d.drop) + '%' : d.coupon || '';
// colour group of a deal (portal.css .dw-k-*): bd = BD / Countdown / lightning deal, prime = a Prime deal, amz = another
// Amazon deal, drop = the seller cut the price (no Amazon badge), cpn = coupon. DW_KINDS: strongest first, with the legend
const DW_KINDS = [['bd', 'BD / Countdown'], ['prime', 'Prime deal'], ['amz', 'Deal Amazon khác'], ['drop', 'Seller giảm giá'], ['cpn', 'Coupon']];
const dwKind = d => d.type === 'coupon' ? 'cpn' : d.type === 'price_drop' ? 'drop' : d.type === 'lightning_deal' ? 'bd'
  : ['LIMITED_TIME_DEAL', 'COUNTDOWN_ENDS_IN'].includes(d.dtype) ? 'bd' : /PRIME/.test((d.dtype || '') + ' ' + (d.access || '')) ? 'prime' : 'amz';
const dwRank = k => DW_KINDS.findIndex(x => x[0] === k);
// the badge as Amazon shows it: Keepa's badge text; a countdown ("Ends in 23:24:53") counted again from its end time
const dwBadge = d => {
  if(!d || d.type !== 'amazon_deal') return '';
  if(d.badge) return d.badge;
  const left = d.ends ? Date.parse(String(d.ends).replace(' ', 'T')) - Date.now() : NaN;
  if(d.dtype === 'COUNTDOWN_ENDS_IN' && left > 0){ const s = Math.floor(left / 1000), p = n => String(n).padStart(2, '0'); return `Ends in ${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; }
  return '';
};
// one entry per ASIN that has a deal (an ASIN can have several: price drop + coupon…), deepest first
function dealInfo(ds){
  const by = new Map(); ds.forEach(d => (by.get(d.asin) || by.set(d.asin, []).get(d.asin)).push(d));
  const asins = [...by].map(([asin, l]) => {
    const depth = Math.max(0, ...l.map(d => +d.drop > 0 ? +d.drop : 0)), coup = (l.find(d => d.coupon) || {}).coupon || '';
    // a price drop reads "−17%", a coupon "Cpn 10%" (so it is not mistaken for a price cut), both when the ASIN has both
    // an Amazon deal leads with its name: "BD −17%"
    const amz = l.find(d => d.type === 'amazon_deal');
    const main = [amz ? dwType(amz) : '', depth ? '−' + Math.round(depth) + '%' : ''].filter(Boolean).join(' ');
    const parts = [main, coup ? 'Cpn ' + coup : ''].filter(Boolean);
    // the chip takes the colour of the strongest deal of the ASIN; its coupon part stays coupon-green
    const kind = l.map(dwKind).sort((a, b) => dwRank(a) - dwRank(b))[0];
    return {asin, deals:l, depth, kind, main, coup, label: parts.length ? parts.join(' · ') : DW_T[l[0].type] || 'Deal',
      fresh: l.some(d => Date.now() - Date.parse(String(d.start).replace(' ', 'T')) < 3 * 864e5)};
  }).sort((x, y) => y.depth - x.depth || x.asin.localeCompare(y.asin));
  return {n:asins.length, asins, depth:asins.length ? asins[0].depth : 0, fresh:asins.some(x => x.fresh)};
}
const amzUrl = asin => 'https://www.amazon.com/dp/' + encodeURIComponent(asin);
const keepaImg = i => i ? `https://m.media-amazon.com/images/I/${encodeURIComponent(String(i).replace(/\.[a-z]+$/i, ''))}._SL200_.jpg` : '';
// hover card of an ASIN, same content as the Market tab's (Keepa image, brand, title, Buy Box, rating, bought last month) plus the deal
let PIDC = null;
function pidMove(e){
  if(!PIDC || !PIDC.classList.contains('show')) return;
  const w = PIDC.offsetWidth, h = PIDC.offsetHeight; let x = e.clientX + 14, y = e.clientY + 16;
  if(x + w > innerWidth - 8) x = e.clientX - w - 14; if(y + h > innerHeight - 8) y = e.clientY - h - 12;
  PIDC.style.left = Math.max(8, x) + 'px'; PIDC.style.top = Math.max(8, y) + 'px';
}
function pidShow(e){
  const a = e.target.closest && e.target.closest('[data-pid]'); if(!a || a.contains(e.relatedTarget) || !DW.data) return;
  const asin = a.dataset.pid, k = (DW.data.asins || {})[asin] || {};
  const ds = JSON.parse(a.dataset.deals || '[]');
  const price = isNum(+k.b) && k.b !== null ? +k.b : isNum(+k.n) && k.n !== null ? +k.n : NaN;
  const img = keepaImg(k.i), badge = dwBadge(ds.find(d => d.type === 'amazon_deal'));
  const meta = [isNum(price) ? `${f$(price)}${k.b !== null ? '' : ' <span>New</span>'}` : '', k.r != null ? `★ ${(+k.r).toFixed(1)} <span>(${fN(k.rv || 0)})</span>` : '', +k.ms > 0 ? `${fN(+k.ms)}+ <span>/ tháng</span>` : ''].filter(Boolean);
  const dl = ds.map(d => `<div>${esc(dwType(d))}${dealPct(d) ? ' <b>' + esc(dealPct(d)) + '</b>' : ''}${+d.ref > 0 && +d.price > 0 ? ` · ${f$(+d.ref)} → <b>${f$(+d.price)}</b>` : ''} · từ ${String(d.start).slice(8, 10)}/${String(d.start).slice(5, 7)}</div>`).join('');
  if(!PIDC){ PIDC = document.createElement('div'); PIDC.className = 'hm-pid'; PIDC.setAttribute('role', 'tooltip'); document.body.appendChild(PIDC); }
  PIDC.innerHTML = `${img ? `<img src="${img}" alt="" referrerpolicy="no-referrer">` : '<div class="nb">Chưa có ảnh</div>'}<div class="bd"><div class="br">${esc(a.dataset.brand || k.br || '—')} · ${esc(asin)}</div>
    <div class="tt">${esc(k.t || 'Chưa có tiêu đề')}</div>${badge ? `<div class="amzb"><span>${esc(badge)}</span></div>` : ''}${meta.length ? `<div class="mt">${meta.map(x => `<b>${x}</b>`).join('')}</div>` : ''}<div class="dl">${dl}</div></div>`;
  PIDC.classList.add('show'); pidMove(e);
}
function pidHide(e){
  const a = e.target.closest && e.target.closest('[data-pid]'); if(!a || a.contains(e.relatedTarget)) return;
  if(PIDC) PIDC.classList.remove('show');
}
document.addEventListener('mouseover', pidShow); document.addEventListener('mousemove', pidMove); document.addEventListener('mouseout', pidHide);
document.addEventListener('scroll', () => { if(PIDC) PIDC.classList.remove('show'); }, true);
// the product lines in scope (a PIC: the lines their SKUs sit in), sorted by name, with key / non-key competitors and their deals
function dealView(){
  if(!DW.ok) return null;
  const skus = new Set(scopeRows().map(r => String(r.sku || '').toUpperCase()));
  const lines = DW.data.lines.filter(l => !S.scope || (l.skus || []).some(k => skus.has(String(k).toUpperCase())))
    .sort((a, b) => a.line.localeCompare(b.line, undefined, {numeric:true}));
  const view = lines.map(l => {
    // sold = Keepa "bought in past month" (keepa_products.monthly_sold, a lower bound) added up over the brand's ASINs on deal
    const soldOf = info => info.asins.reduce((t, x) => t + (+((DW.data.asins || {})[x.asin] || {}).ms || 0), 0);
    const bs = l.brands.map(b => { const info = b.deals.length ? dealInfo(b.deals) : null; return {...b, info, sold: info ? soldOf(info) : 0}; });
    // every competitor brand with a deal running in the line, best sellers first (units sold last month), then most ASINs on deal, then name
    return {line:l.line, at:l.at || null, brands:bs.filter(b => b.info).sort((a, b) => b.sold - a.sold || b.info.n - a.info.n || a.brand.localeCompare(b.brand))};
  });
  const hit = view.filter(v => v.brands.length), all = new Set();
  view.forEach(v => v.brands.forEach(b => all.add(b.brand.toLowerCase())));
  return {view, hit, quiet:view.filter(v => !hit.includes(v)), nAll:all.size};
}
// the table behind the tile: one row per product line (sorted by name, fixed height) with the competitors that run a deal
function dealTable(){
  const V = DW.view || dealView();
  if(!V) return '<div class="muted al-none">Chưa đọc được dữ liệu deal đối thủ từ Market.</div>';
  // the latest Keepa fetch over the competitor ASINs of the lines shown (not one time per ASIN)
  const lastAt = V.view.map(v => v.at).filter(Boolean).sort().pop(), upd = lastAt && window.ttLastUpdate ? ttLastUpdate(lastAt) : '';
  // "Thiếu ASIN?" (asin-track.js): a PIC adds competitor ASINs a line is missing, tracked for price only
  const canAdd = !!(window.ttCanTrackAsins && ttCanTrackAsins() && V.view.length);
  const addMain = canAdd ? `<button type="button" class="btn" data-atk="">${window.ttAsinPlus || ''}Thiếu ASIN đối thủ?</button>` : '';
  if(!V.hit.length) return `<div class="muted al-none">Không đối thủ nào đang chạy deal trong các product line này.</div>${canAdd ? `<div class="al-foot al-foot-row"><div class="hint">${upd ? upd + ' · ' : ''}Thêm ASIN đối thủ còn thiếu để theo dõi giá và deal.</div>${addMain}</div>` : upd ? `<div class="hint al-foot">${upd}</div>` : ''}`;
  // "Sai đối thủ?" (asin-track.js): the same people remove ASINs that are not competitors of a line, picked from a list.
  // Both buttons sit once in the footer (each dialog has its own product line picker), not on every row.
  const rmMain = canAdd && window.ttRemoveAsins ? `<button type="button" class="btn dw-rm" data-atk-rm="">${window.ttAsinMinus || ''}Sai đối thủ?</button>` : '';
  const chipText = x => x.main || x.coup ? `${esc(x.main)}${x.coup ? `${x.main ? ' · ' : ''}<span class="dw-cp">Cpn ${esc(x.coup)}</span>` : ''}` : esc(x.label);
  const asinLink = (x, brand) => `<a class="dw-a dw-k-${x.kind}" data-pid="${esc(x.asin)}" data-brand="${esc(brand)}" data-deals="${esc(JSON.stringify(x.deals))}" href="${amzUrl(x.asin)}" target="_blank" rel="noopener noreferrer">${x.fresh ? '<u>Mới</u>' : ''}${esc(x.asin)}<em>${chipText(x)}</em></a>`;
  // legend: only the colour groups the table shows
  const shown = new Set(V.hit.flatMap(v => v.brands.flatMap(b => b.info.asins.flatMap(x => [x.kind, x.coup ? 'cpn' : '']))));
  const legend = `<span class="dw-lg">${DW_KINDS.filter(([k]) => shown.has(k)).map(([k, t]) => `<span class="dw-k-${k}"><i></i>${t}</span>`).join('')}</span>`;
  const fK = v => v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(Math.round(v));
  const entry = b => `<div class="dw-e"><b>${esc(b.brand)}</b>${b.sold ? `<span class="dw-ms" title="Keepa: đã bán trong tháng qua, cộng các ASIN đang deal (số thấp nhất Amazon công bố)">${fK(b.sold)}+/th</span>` : ''}<span class="dw-as">${b.info.asins.map(x => asinLink(x, b.brand)).join('')}</span></div>`;
  return `<div class="ptbl dw-t"><table><thead><tr><th>Product line</th><th>Đối thủ đang chạy deal${tipI('Deal lấy từ Keepa, cùng nguồn Deals alert tab Market. <b>1K+/th</b> = số bán trong tháng qua (“bought in past month” của Keepa), cộng các ASIN đang deal của brand (số thấp nhất Amazon công bố, có thể thiếu); brand bán nhiều nhất đứng trước. Màu chip = loại deal mạnh nhất của ASIN (chú thích bên cạnh). <b>BD</b> = Limited time deal, <b>Countdown</b> = deal đếm ngược (Amazon gắn badge, theo Keepa), <b>Cpn</b> = coupon, <b>−17%</b> = giảm giá. Rê chuột vào ASIN để xem sản phẩm, bấm để mở Amazon.')}${legend}</th></tr></thead><tbody>
    ${V.hit.map(v => `<tr><td class="dw-pln"><b>${esc(v.line)}</b><small>${v.brands.length} đối thủ</small></td>
        <td><div class="dw-cell">${v.brands.map(entry).join('')}</div></td></tr>`).join('')}</tbody></table></div>
    <div class="al-foot al-foot-row"><div class="hint">${upd ? upd + ' · ' : ''}<a href="${DASH_PAGE.mk}">Mở Market</a>${V.quiet.length ? ` · Không có deal: ${V.quiet.map(v => esc(v.line)).join(', ')}` : ''}</div>${canAdd ? `<div class="dw-acts">${addMain}${rmMain}</div>` : ''}</div>`;
}
// the lines offered are those of the card (a PIC's own lines when scoped); after a save the deal watch is read again
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-atk]'); if(!b || !window.ttTrackAsins) return;
  const V = DW.view || dealView(); if(!V) return;
  ttTrackAsins({sb:S.sb, lines:V.view.map(v => v.line), line:b.dataset.atk || '', onDone: r => { if((r.added || []).length) loadDeals().then(() => renderAlerts()); }});
});
// "Sai đối thủ?": the lines of the table, each with its ASINs on deal as shown (Keepa image and title, deal label), to
// pick a line, tick and remove (asin-track.js, RPC market_remove_competitor); then the deal watch is read again
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-atk-rm]'); if(!b || !window.ttRemoveAsins) return;
  const V = DW.view || dealView(); if(!V) return;
  const K = DW.data.asins || {};
  const groups = V.hit.map(v => ({line:v.line, items:v.brands.flatMap(br => br.info.asins.map(x => ({asin:x.asin, brand:br.brand, label:x.label, title:(K[x.asin] || {}).t, img:keepaImg((K[x.asin] || {}).i)})))}));
  ttRemoveAsins({sb:S.sb, groups, line:b.dataset.atkRm || '', note:'ASIN đang chạy deal của line. ASIN khác: xóa ở bảng ASIN tab Market.',
    onDone: () => loadDeals().then(() => renderAlerts())});
});

// ---------------------------------------------------------------- ranking (Keepa)
// rank at least 6 days ago (closest to 7) from the daily history, else Keepa's 30-day average
function rankNow(asin){
  const k = S.keepa.get(asin) || {}, h = S.hist.get(asin) || [];
  const cur = isNum(+k.sales_rank) && k.sales_rank !== null ? +k.sales_rank : null;
  const sub = k.sub_rank !== null && k.sub_rank !== undefined ? +k.sub_rank : null;
  // compare with the day closest to 7 days ago among the last 10 days (at least 1 day old: the history starts
  // the day supabase_pricing_baseline.sql runs), else Keepa's 30-day average when the export has it
  const today = usToday(), target = addDays(today, -7);
  const pool = h.filter(x => x.sales_rank && x.day < today && x.day >= addDays(today, -10));
  const past = pool.slice().sort((a, b) => Math.abs(Date.parse(a.day) - Date.parse(target)) - Math.abs(Date.parse(b.day) - Date.parse(target)))[0];
  let mainRef = null, subRef = null, ref = '';
  if(past){ mainRef = +past.sales_rank; subRef = past.sub_rank ? +past.sub_rank : null; ref = (past.day <= addDays(today, -6) ? '7 ngày trước' : 'ngày') + ' ' + dm(past.day); }
  else if(k.sales_rank_30d){ mainRef = +k.sales_rank_30d; ref = 'trung bình 30 ngày (Keepa)'; }
  // Keepa logs sub ranks rarely (this export: last around 03/2026): an old one is shown with its date, without a change
  const subAt = k.sub_rank_at ? String(k.sub_rank_at).slice(0, 10) : '';
  const subOld = !!subAt && subAt < addDays(today, -14);
  if(subOld || (past && past.sub_rank_at && k.sub_rank_at && String(past.sub_rank_at) === String(k.sub_rank_at))) subRef = null;
  const spark = h.filter(x => x.sales_rank).map(x => +x.sales_rank);
  return {cur, sub, subCat:k.sub_category || '', subAt, subOld, mainRef, subRef, ref, spark, root:k.root_category || ''};
}
// rank: lower is better, so the change shown is ref − now (positive = up the list)
function delta(now, ref){
  if(!isNum(now) || !isNum(ref) || !ref) return '';
  const d = ref - now, p = d / ref;
  if(Math.abs(p) < .02) return `<span class="rk flat" title="Gần như không đổi">● 0%</span>`;
  return `<span class="rk ${d > 0 ? 'up' : 'dn'}" title="${d > 0 ? 'Tăng hạng' : 'Tụt hạng'} ${fN(Math.abs(d))} bậc">${d > 0 ? '▲' : '▼'} ${Math.abs(p * 100).toFixed(0)}%</span>`;
}
function sparkSvg(vals){
  if(vals.length < 3) return '';
  const w = 74, h = 22, lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  // rank 1 at the top: invert
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(2 + (v - lo) / span * (h - 4)).toFixed(1)}`).join(' ');
  const up = vals[vals.length - 1] <= vals[0];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${up ? 'var(--good)' : 'var(--crit)'}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}
const rankTxt = v => isNum(v) ? '#' + fN(v) : '—';
function plRows(){
  const by = new Map();
  scopeRows().forEach(r => { const l = by.get(r.mainPL) || []; l.push(r); by.set(r.mainPL, l); });
  return [...by].map(([pl, rows]) => {
    const a = agg(rows);
    // the product line's lead listing: best seller this month with a Keepa rank (else the best ranked)
    const ranked = rows.filter(r => r.asin && rankNow(r.asin).cur);
    const lead = ranked.slice().sort((x, y) => y.gmv - x.gmv || rankNow(x.asin).cur - rankNow(y.asin).cur)[0] || null;
    const rk = lead ? rankNow(lead.asin) : null;
    const pics = [...new Set(rows.map(r => r.pic))];
    return {pl, rows, a, lead, rk, pics, best:ranked.length ? Math.min(...ranked.map(r => rankNow(r.asin).cur)) : null,
      chg:rk && rk.cur && rk.mainRef ? (rk.mainRef - rk.cur) / rk.mainRef : null};
  }).filter(x => x.a.gmv || x.a.tGmv || x.lead);
}
const SORTS = {gmv:x => x.a.gmv, pct:x => div(x.a.gmv, x.a.tGmv), mkt:x => x.a.mktPct, cm3:x => x.a.cm3, str:x => x.a.str, rank:x => x.rk && x.rk.cur ? -x.rk.cur : -Infinity, chg:x => x.chg ?? -Infinity, sub:x => x.rk && x.rk.sub ? -x.rk.sub : -Infinity};
function renderRank(){
  const el = document.getElementById('hmRank'); if(!el) return;
  if(!S.month){ el.innerHTML = ''; return; }
  const list = plRows();
  const key = SORTS[S.sort] || SORTS.gmv;
  list.sort((x, y) => { const a = key(x), b = key(y); const A = isNum(a) ? a : -1e15, B = isNum(b) ? b : -1e15; return (B - A) * -S.dir || y.a.gmv - x.a.gmv; });
  const nRank = S.rows.filter(r => r.asin && S.keepa.get(r.asin) && S.keepa.get(r.asin).sales_rank).length;
  const th = (k, t, cls = '') => `<th class="${cls} sortable${S.sort === k ? ' on' : ''}" data-sort="${k}">${t}${S.sort === k ? (S.dir < 0 ? ' ▾' : ' ▴') : ''}</th>`;
  const kpiCells = a => `<td class="num"><b>${f$(a.gmv)}</b><small>${a.tGmv ? fP(a.gmv / a.tGmv, 0) + ' target' : 'không target'}</small></td>
    <td class="num"><b>${f$(a.mkt)}</b><small class="${isNum(a.mktPct) && isNum(a.tMktPct) ? (a.mktPct <= a.tMktPct ? 'good' : 'crit') : ''}">${fP(a.mktPct)} GMV</small></td>
    <td class="num"><b>${a.cm3n ? f$(a.cm3) : '—'}</b><small>${a.cm3n ? fP(a.cm3Pct) : ''}</small></td>
    <td class="num"><b>${fP(a.str, 0)}</b><small>tồn ${fN(a.stock)}</small></td>`;
  const rankCells = (rk, asin) => !rk || !rk.cur ? `<td class="muted">${asin ? 'Keepa chưa có rank' : 'Chưa có ASIN'}</td><td></td>` :
    `<td><div class="rkc"><b>${rankTxt(rk.cur)}</b>${delta(rk.cur, rk.mainRef)}${sparkSvg(rk.spark)}</div><small>${esc(rk.root || 'Main category')}${rk.ref ? ' · so với ' + rk.ref : ''}</small></td>
     <td>${rk.sub ? `<div class="rkc${rk.subOld ? ' old' : ''}"><b>${rankTxt(rk.sub)}</b>${rk.subOld ? '' : delta(rk.sub, rk.subRef)}</div><small>${esc(rk.subCat || 'Sub category')}${rk.subAt ? ` · <span class="${rk.subOld ? 'stale' : ''}">Keepa ghi ${dm(rk.subAt)}/${rk.subAt.slice(2, 4)}</span>` : ''}</small>` : '<span class="muted">—</span>'}</td>`;
  const body = list.map(x => {
    const open = S.open.has(x.pl);
    const skus = open ? x.rows.slice().sort((p, q) => q.gmv - p.gmv).map(r => {
      const rk = r.asin ? rankNow(r.asin) : null, a = agg([r]);
      return `<tr class="sk"><td><a href="${amz(r.asin)}" target="_blank" rel="noopener" title="${esc(r.name)}">${esc(r.sku)}</a><small>${esc(r.asin || '')}${S.lead && !S.scope ? ' · ' + esc(r.pic) : ''}</small></td>${rankCells(rk, r.asin)}${kpiCells(a)}</tr>`; }).join('') : '';
    return `<tr class="pl${open ? ' open' : ''}" data-pl="${esc(x.pl)}"><td><b><span class="twi">${open ? '▾' : '▸'}</span>${esc(x.pl)}</b><small>${x.rows.length} SKU${x.lead ? ' · dẫn đầu ' + esc(x.lead.sku) : ''}${S.lead && !S.scope ? ' · ' + esc(x.pics.join(', ')) : ''}</small></td>${rankCells(x.rk, x.lead && x.lead.asin)}${kpiCells(x.a)}</tr>${skus}`;
  }).join('');
  const fdt = at => at ? new Date(at).toLocaleString('vi-VN', {hour:'2-digit', minute:'2-digit', day:'2-digit', month:'2-digit'}) : '';
  const kt = fdt(S.keepaAt), fileOnly = new Set(S.rows.filter(r => r.asin && S.keepa.get(r.asin) && !S.keepa.get(r.asin).live && S.keepa.get(r.asin).sales_rank).map(r => r.asin)).size;
  const src = S.liveN ? `Keepa API · cập nhật ${kt}${fileOnly > 0 ? ` · ${fileOnly} ASIN lấy từ file Keepa${S.fileAt ? ' (nạp ' + fdt(S.fileAt) + ')' : ''}` : ''}`
    : `Keepa file${S.fileAt ? ' · nạp ' + fdt(S.fileAt) : ''}`;
  el.innerHTML = `<div class="card"><div class="ch"><div><h3>Ranking & tóm tắt theo Product line${S.scope ? ' · ' + esc(S.scope) : ''}${tipI(`<b>Main rank</b> = BSR category gốc; <b>Sub rank</b> = hạng trong sub-category (Keepa cập nhật không đều: số cũ hơn 14 ngày hiện màu xám và không dùng để so sánh).<br>▲ xanh = tăng hạng so với ~7 ngày trước (lịch sử từ ${S.histFrom ? dm(S.histFrom) : '—'}).<br>Mỗi product line hiện listing bán chạy nhất có rank; bấm để xem từng SKU.<br>GMV / MKT / CM3 tính từ đầu tháng. STR = units ÷ (units + tồn hiện tại).`)}</h3>
      <div class="hint">${src}</div></div>
      <div class="ch-r"><span class="chip neu">${list.length} product line · ${nRank} ASIN có rank</span></div></div>
    
    <div class="ptbl rank"><table><thead><tr><th>Product line</th>${th('rank', 'Main rank')}${th('sub', 'Sub rank')}${th('gmv', 'GMV MTD', 'num')}${th('mkt', 'MKT', 'num')}${th('cm3', 'CM3', 'num')}${th('str', 'STR', 'num')}</tr></thead>
    <tbody>${body || '<tr><td colspan="7" class="muted">Không có product line nào.</td></tr>'}</tbody></table></div></div>`;
  el.querySelectorAll('tr.pl').forEach(tr => tr.onclick = e => { if(e.target.closest('a')) return; const k = tr.dataset.pl; S.open.has(k) ? S.open.delete(k) : S.open.add(k); renderRank(); });
  el.querySelectorAll('th[data-sort]').forEach(t => t.onclick = () => { const k = t.dataset.sort; if(S.sort === k) S.dir *= -1; else { S.sort = k; S.dir = -1; } renderRank(); });
}

// ---------------------------------------------------------------- Amazon news
// labels written by the AI scan (amazon-news-scan CATEGORIES) + the older manual ones
const CATS = [['Phí & thanh toán', '#c53030'], ['Chính sách', '#257de0'], ['Promotion & Deals', '#f47230'], ['Quảng cáo', '#6a4ce2'], ['Listing & nội dung', '#00a888'],
  ['FBA & tồn kho', '#a06a00'], ['Vendor Central (1P)', '#0B3E7A'], ['Sự kiện & mùa vụ', '#d6336c'], ['Công cụ & báo cáo', '#2b8a8a'], ['Khác', '#5f6b7c'],
  ['Policy', '#257de0'], ['Fees', '#c53030'], ['Promotion', '#f47230'], ['Advertising', '#6a4ce2'], ['Listing', '#00a888'], ['Inventory', '#a06a00']];
const catColor = c => (CATS.find(x => x[0] === c) || ['', '#5f6b7c'])[1];
const fdt = t => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleString('vi-VN', {timeZone:'Asia/Ho_Chi_Minh', day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit'}); };
async function scanNow(){
  S.scanning = true; renderNews();
  const r = await S.sb.functions.invoke('amazon-news-scan', {body:{}});
  if(r.error){ S.scanning = false; renderNews(); alert('Không chạy được quét tin: ' + (r.error.context && r.error.context.status === 401 ? 'chỉ quản lý / leader.' : r.error.message)); return; }
  if(r.data && r.data.skipped){ S.scanning = false; renderNews(); alert(r.data.message); return; }
  // the scan runs 1–3 minutes in the background: check every 15 s, up to 5 minutes
  const t0 = Date.now();
  const poll = async () => {
    await loadNews();
    if(S.scanLast && S.scanLast.status === 'running' && Date.now() - t0 < 5 * 60000){ renderNews(); setTimeout(poll, 15000); return; }
    S.scanning = false; renderNews();
  };
  setTimeout(poll, 20000);
}
function renderNews(){
  const el = document.getElementById('hmNews'); if(!el) return;
  const fd = d => d ? dm(d) + '/' + d.slice(0, 4) : '';
  const cats = [...new Set(S.news.map(n => n.category || 'Khác'))];
  if(S.newsCat && !cats.includes(S.newsCat)) S.newsCat = '';
  const shown = S.news.filter(n => !S.newsCat || (n.category || 'Khác') === S.newsCat);
  const impact = v => v ? `<span class="nimp ${v === 'Cao' ? 'hi' : v === 'Thấp' ? 'lo' : 'md'}">Ảnh hưởng ${esc(v.toLowerCase())}</span>` : '';
  const items = shown.map(n => `<div class="nw${n.pinned ? ' pin' : ''}"><div class="nh"><span class="ncat" style="--c:${catColor(n.category)}">${esc(n.category || 'Khác')}</span>${impact(n.impact)}<span class="nd">${n.pinned ? '📌 ' : ''}${fd(n.published_on)}${n.source_name ? ' · ' + esc(n.source_name) : ''}${n.source === 'ai' ? ' · <b class="nai" title="AI tìm và tóm tắt từ nguồn bên dưới">AI</b>' : ''}</span>
      ${S.lead ? `<span class="nact"><button type="button" data-pin="${n.id}">${n.pinned ? 'Bỏ ghim' : 'Ghim'}</button><button type="button" data-del="${n.id}">Xóa</button></span>` : ''}</div>
      <div class="nt">${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)} ↗</a>` : esc(n.title)}</div>${n.summary ? `<div class="ns">${esc(n.summary)}</div>` : ''}${(n.tags || []).length ? `<div class="ntags">${n.tags.map(t => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}</div>`).join('');
  const last = S.scanLast, ok = S.scanOk;
  const running = last && last.status === 'running' && Date.now() - Date.parse(last.ran_at) < 10 * 60000;
  const scanLine = S.scanning || running ? '<span class="nscan run">AI đang quét tin Amazon…</span>'
    : ok ? `<span class="nscan">AI quét lúc ${fdt(ok.finished_at || ok.ran_at)} · ${ok.added ? ok.added + ' tin mới' : 'không có tin mới'}</span>${last && last.status === 'error' ? `<span class="nscan err" title="${esc(last.message || '')}">Lần quét ${fdt(last.ran_at)} bị lỗi</span>` : ''}`
    : last && last.status === 'error' ? `<span class="nscan err" title="${esc(last.message || '')}">Lần quét ${fdt(last.ran_at)} bị lỗi</span>` : '';
  const form = S.lead && S.newsForm ? `<form class="nform" id="hmNewsForm">
      <input name="title" required maxlength="200" placeholder="Tiêu đề, VD: Amazon đổi phí FBA từ 15/01">
      <div class="row"><select name="category">${CATS.slice(0, 10).map(c => `<option>${c[0]}</option>`).join('')}</select><input name="published_on" type="date" value="${new Date().toISOString().slice(0, 10)}"><input name="url" type="url" placeholder="Link nguồn (Seller Central, Vendor Central…)"></div>
      <textarea name="summary" rows="3" maxlength="1200" placeholder="Tóm tắt: thay đổi gì, ảnh hưởng gì tới team, cần làm gì"></textarea>
      <div class="row end"><span id="hmNewsErr" class="err"></span><button type="button" class="btn" id="hmNewsCancel">Hủy</button><button class="btn pri" type="submit">Đăng tin</button></div></form>` : '';
  el.innerHTML = `<div class="card news"><div class="ch"><div><h3>Bản tin update của Amazon${tipI('AI quét tin Amazon US mỗi sáng: phí, chính sách, promotion, quảng cáo, FBA, Vendor Central…')}</h3>${scanLine ? `<div class="nscans">${scanLine}</div>` : ''}</div>
      ${S.lead && S.newsOk ? `<div class="nbtns"><button class="btn" type="button" id="hmNewsScan" ${S.scanning ? 'disabled' : ''}>${S.scanning ? 'Đang quét…' : '↻ Quét ngay'}</button><button class="btn pri" type="button" id="hmNewsAdd">${S.newsForm ? 'Đang soạn…' : '+ Thêm tin'}</button></div>` : ''}</div>
    ${cats.length > 1 ? `<div class="nfilter"><button type="button" data-cat="" class="${S.newsCat ? '' : 'on'}">Tất cả</button>${cats.map(c => `<button type="button" data-cat="${esc(c)}" class="${S.newsCat === c ? 'on' : ''}" style="--c:${catColor(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
    ${!S.newsOk ? '<div class="note">Chưa có bảng tin: chạy <b>supabase_home.sql</b> trong Supabase SQL Editor.</div>' : ''}
    ${form}<div class="nlist">${items || (S.newsOk ? '<div class="muted">Chưa có tin nào. AI sẽ quét vào sáng mai' + (S.lead ? ', hoặc bấm Quét ngay' : '') + '.</div>' : '')}</div></div>`;
  const scan = document.getElementById('hmNewsScan'); if(scan) scan.onclick = scanNow;
  el.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { S.newsCat = b.dataset.cat; renderNews(); });
  const add = document.getElementById('hmNewsAdd'); if(add) add.onclick = () => { S.newsForm = true; renderNews(); const t = el.querySelector('input[name=title]'); if(t) t.focus(); };
  const cancel = document.getElementById('hmNewsCancel'); if(cancel) cancel.onclick = () => { S.newsForm = false; renderNews(); };
  const f = document.getElementById('hmNewsForm');
  if(f) f.onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f)); const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    const row = {title:d.title.trim(), category:d.category, summary:d.summary.trim() || null, url:d.url.trim() || null, published_on:d.published_on || null, source:'manual'};
    const r = await S.sb.from('amazon_news').insert(row);
    if(r.error){ btn.disabled = false; document.getElementById('hmNewsErr').textContent = /row-level|permission/i.test(r.error.message) ? 'Chỉ quản lý / leader đăng được tin.' : r.error.message; return; }
    S.newsForm = false; await loadNews(); renderNews();
  };
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if(!confirm('Xóa tin này?')) return; const r = await S.sb.from('amazon_news').delete().eq('id', +b.dataset.del); if(r.error) return alert(r.error.message); await loadNews(); renderNews(); });
  el.querySelectorAll('[data-pin]').forEach(b => b.onclick = async () => { const n = S.news.find(x => x.id === +b.dataset.pin); const r = await S.sb.from('amazon_news').update({pinned:!n.pinned}).eq('id', n.id); if(r.error) return alert(r.error.message); await loadNews(); renderNews(); });
}

// ---------------------------------------------------------------- PIC-noted issues + traffic (was the Issue monitor)
// Block zipcode / long shipping / listing errors come from the PIC notes of the Weekly Review (last 6 weeks), the
// glance view drop from sales_by_sku (last 7 days vs the 7 before). Same patterns and thresholds as the SKU flags
// of Tracking Target (v2.js NOTE_RX / issueDefs): keep the two in step, the tiles link there with ?issue=<key>.
// Lost = the PIC's own estimate when a note has one ("Lost ~$1,000", "giảm 75%"), else the gap to the target GMV MTD.
const IS = {loaded:false, ok:{}, notes:[], res:new Map(), doneOpen:new Set(), tw:new Map(), gvCur:new Map(), gvPrev:new Map()};
const NOTE_RX = {zip:/zip ?code|zipcode|block zip|block sale/i, ship:/shipping|giao hàng|1-2 days|available in/i, listing:/bung listing|suppress|mất badge|badge|item highlight|listing bị|merge listing|bị block/i};
// which issue a PIC estimate belongs to: the issue named on the same line (none named → every issue of the SKU)
const EST_RX = {blockAds:/block ads|ineligible|bị block ads|chặn ads/i, zip:NOTE_RX.zip, ship:NOTE_RX.ship, listing:NOTE_RX.listing, price:/giá|price|buy ?box|rrp/i, gvDrop:/glance|traffic|impression/i};
const EST_USD = /(?:lost|loss|hụt|mất|thiệt hại)\s*(?:khoảng|~|≈|\s)*\$\s*~?\s*([\d][\d.,]*)\s*(k)?/i;
const EST_PCT = /(?:giảm|mất|drop|down|hụt)\s*(?:khoảng|~|≈|\s)*(\d{1,3})\s*%/i;
const ISSUE_TILES = [  // tile key → issue key of Tracking Target
  {tab:'zip',   key:'zip',     tone:'crit', label:'Block zipcode',      chip:'Mất bán theo vùng', src:'Ghi chú PIC'},
  {tab:'ship',  key:'ship',    tone:'warn', label:'Long shipping time', chip:'Giao chậm',         src:'Ghi chú PIC'},
  {tab:'lnote', key:'listing', tone:'warn', label:'Lỗi listing',        chip:'PIC báo',           src:'Ghi chú PIC'},
  {tab:'gv',    key:'gvDrop',  tone:'warn', label:'Glance view giảm',   chip:'> 30% WoW',         src:'Sales daily', what:'glance view 7 ngày gần nhất giảm hơn 30% so với 7 ngày trước (tuần trước ≥ 200 GV)'},
];
// issues a PIC / leader ticked as handled (supabase_issue_resolved.sql); a SKU stays hidden until a LATER Weekly Review mentions it again
const resMap = rows => new Map(rows.map(x => [x.issue + '|' + x.sku, x]));
const fetchResolved = () => pageAll(() => S.sb.from('issue_resolved').select('issue,sku,seen_week,resolved_pic,resolved_at').order('issue').order('sku'));
async function loadIssues(){
  const sb = S.sb, asOf = S.asOf, mEnd = addDays(S.month, S.dim - 1);
  const get = (k, p) => p.then(d => { IS.ok[k] = true; return d; }, e => { IS.ok[k] = false; if(!missing(e)) console.warn(k, e); return []; });
  const win = (from, to) => sb.rpc('sales_by_sku', {p_from:from, p_to:to}).then(r => { if(r.error) throw r.error; return r.data || []; });
  const [notes, tw, w7, p7, res] = await Promise.all([
    get('notes', pageAll(() => sb.from('weekly_reviews').select('week_start,owner,issue_text').gte('week_start', addDays(asOf || usToday(), -42)).order('week_start').order('id'))),
    get('tw', pageAll(() => sb.from('targets_weekly').select('sku,period_start,period_end,target_gmv').gte('period_end', S.month).lte('period_start', mEnd).order('sku').order('period_start'))),
    get('gv', asOf ? win(addDays(asOf, -6), asOf) : Promise.resolve([])),
    get('gvp', asOf ? win(addDays(asOf, -13), addDays(asOf, -7)) : Promise.resolve([])),
    get('res', fetchResolved()),
  ]);
  IS.notes = notes; IS.tw = new Map(); IS.res = resMap(res);
  tw.forEach(x => { const a = IS.tw.get(x.sku) || []; a.push({period_start:String(x.period_start).slice(0, 10), period_end:String(x.period_end).slice(0, 10), target_gmv:+x.target_gmv || 0}); IS.tw.set(x.sku, a); });
  IS.gvCur = new Map(w7.map(x => [x.sku, +x.glance_views || 0])); IS.gvPrev = new Map(p7.map(x => [x.sku, +x.glance_views || 0]));
  IS.loaded = true;
}
const dIncl = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
// target GMV from the start of the month to `day`: the weekly split when the SKU has one, else the monthly target spread evenly
function targetTo(r, day){
  const mEnd = addDays(S.month, S.dim - 1), w = (IS.tw.get(r.sku) || []).filter(x => x.period_end >= S.month && x.period_start <= mEnd);
  if(!w.length) return (r.tGmv || 0) * Math.max(0, dIncl(S.month, day)) / dIncl(S.month, mEnd);
  return w.reduce((t, x) => { const a = x.period_start < S.month ? S.month : x.period_start, b = x.period_end < day ? x.period_end : day;
    return b < a ? t : t + x.target_gmv * dIncl(a, b) / dIncl(x.period_start, x.period_end); }, 0);
}
function parseNotes(){
  const known = new Set(S.rows.map(r => r.sku));
  const out = {zip:new Set(), ship:new Set(), listing:new Set(), est:new Map(), text:{zip:new Map(), ship:new Map(), listing:new Map()}};
  IS.notes.slice().sort((a, b) => String(a.week_start).localeCompare(String(b.week_start))).forEach(n => {   // latest week wins
    String(n.issue_text || '').split(/\n+/).forEach(line => {
      const skus = [...new Set((line.match(/\b[A-Z0-9]{4}\b/g) || []).filter(x => /[A-Z]/.test(x) && known.has(x)))];
      if(!skus.length) return;
      Object.keys(NOTE_RX).forEach(k => { if(NOTE_RX[k].test(line)) skus.forEach(s => { out[k].add(s); out.text[k].set(s, {week:String(n.week_start).slice(0, 10), owner:n.owner, text:line.trim().slice(0, 200)}); }); });
      const u = line.match(EST_USD), pc = line.match(EST_PCT), cats = Object.keys(EST_RX).filter(k => EST_RX[k].test(line));
      const put = e => skus.forEach(s => { const m = out.est.get(s) || new Map(); (cats.length ? cats : ['*']).forEach(k => m.set(k, e)); out.est.set(s, m); });
      if(u){ const v = parseFloat(u[1].replace(/,/g, '')) * (u[2] ? 1000 : 1); if(v > 0) put({usd:v / skus.length}); }
      else if(pc){ const v = +pc[1] / 100; if(v > 0 && v <= 1) put({pct:v}); }
    });
  });
  return out;
}
// SKUs of the current scope hit by each issue tile, with the lost estimate per SKU
function issueHits(){
  const rows = scopeRows(), n = parseNotes(), day = S.asOf, hits = {zip:[], ship:[], lnote:[], gv:[]}, done = {zip:[], ship:[], lnote:[]};
  const lost = (r, key) => {
    const t = day ? targetTo(r, day) : 0, m = n.est.get(r.sku), e = m && (m.get(key) || m.get('*'));
    if(e && e.usd) return {lost:e.usd, tgt:t, pic:true};
    if(e && e.pct) return {lost:e.pct * t, tgt:t, pic:true};
    return {lost:Math.max(0, t - r.gmv), tgt:t, pic:false};
  };
  rows.forEach(r => {
    [['zip', 'zip', 'zip'], ['ship', 'ship', 'ship'], ['lnote', 'listing', 'listing']].forEach(([tab, nk, ek]) => { if(n[nk].has(r.sku)){
      const note = n.text[nk].get(r.sku), h = Object.assign({r, note, issue:ek}, lost(r, ek)), rv = IS.res.get(ek + '|' + r.sku);
      if(rv && String(rv.seen_week).slice(0, 10) >= note.week){ h.res = rv; done[tab].push(h); } else hits[tab].push(h);
    } });
    const cur = IS.gvCur.get(r.sku) || 0, prev = IS.gvPrev.get(r.sku) || 0;
    if(prev >= 200 && cur > 0 && cur < prev * .7) hits.gv.push(Object.assign({r, cur, prev}, lost(r, 'gvDrop')));
  });
  Object.values(hits).forEach(l => l.sort((a, b) => b.lost - a.lost));
  Object.values(done).forEach(l => l.sort((a, b) => b.lost - a.lost));
  hits.done = done;
  return hits;
}
function issueSum(list){
  const lost = list.reduce((t, h) => t + h.lost, 0), tgt = list.reduce((t, h) => t + h.tgt, 0);
  return {n:list.length, lost, pct:tgt ? Math.min(1, lost / tgt) : NaN, nPic:list.filter(h => h.pic).length, gmv:list.reduce((t, h) => t + h.r.gmv, 0)};
}
function issueTable(tab, list, done){
  const T = ISSUE_TILES.find(t => t.tab === tab), head = cols => `<thead><tr>${cols.map(c => `<th${c[1] ? ' class="num"' : ''}>${c[0]}</th>`).join('')}</tr></thead>`;
  const can = h => tab !== 'gv' && IS.ok.res === true && (S.lead || (S.mine && h.r.pic === S.mine));
  const solveBtn = (h, on) => `<button type="button" class="btn al-solve${on ? '' : ' undo'}" data-solve="${on ? 1 : 0}" data-issue="${h.issue}" data-sku="${esc(h.r.sku)}" data-week="${esc(h.note.week)}">${on ? '✓ Đã xử lý' : 'Hoàn tác'}</button>`;
  const doneBox = done && done.length ? `<details class="al-done" data-tab="${tab}"${IS.doneOpen.has(tab) ? ' open' : ''}><summary>Đã xử lý · ${done.length} SKU</summary>
    <table><tbody>${done.map(h => `<tr><td><b>${esc(h.r.sku)}</b></td><td>${esc(h.r.name || '—')}</td><td>${esc(h.r.pic || '')}</td><td class="muted">${esc(h.note.text)}</td><td class="muted">Xử lý bởi ${esc(h.res.resolved_pic || '—')}${h.res.resolved_at ? ' · ' + dmy(String(h.res.resolved_at).slice(0, 10)) : ''}</td><td>${can(h) ? solveBtn(h, false) : ''}</td></tr>`).join('')}</tbody></table></details>` : '';
  if(!list.length) return `${tab !== 'gv' && doneBox ? '<div class="muted al-none">Tất cả SKU được nhắc đã được đánh dấu xử lý.</div>' + doneBox : ''}${tab !== 'gv' && doneBox ? '' : `<div class="muted al-none">${tab === 'gv' ? 'Không có SKU nào giảm glance view quá 30% so với tuần trước.' : 'Không có SKU nào được PIC nhắc trong 6 tuần Weekly Review gần nhất.'}</div>`}`;
  const prod = h => `<b>${esc(h.r.name || '—')}</b><small>${esc([h.r.mainPL, h.r.subPL].filter(Boolean).join(' · '))}</small>`;
  const sku = h => `<b>${esc(h.r.sku)}</b><small>${h.r.asin ? `<a href="${amz(h.r.asin)}" target="_blank" rel="noopener noreferrer">${esc(h.r.asin)} ↗</a>` : ''}</small>`;
  const lostCell = h => `<td class="num"><b class="${T.tone}">${h.lost >= 1 ? f$(h.lost) : '—'}</b><small>${h.pic ? 'PIC ước tính' : 'hụt so với target MTD'}</small></td>`;
  const detail = h => tab === 'gv'
    ? `<td><b class="crit">${fP(h.cur / h.prev - 1, 0)}</b><small>${fN(h.prev)} → ${fN(h.cur)} GV</small></td>`
    : `<td class="al-why">${esc(h.note.text)}<small>Tuần ${dmy(h.note.week)}${h.note.owner ? ' · ' + esc(h.note.owner) : ''}</small></td>`;
  const sum = issueSum(list);
  return `<div class="ptbl"><table>${head([['SKU / ASIN'], ['Sản phẩm'], ['PIC'], ['GMV MTD', 1], ['Lost ước tính', 1], [tab === 'gv' ? 'Glance view 7 ngày vs 7 ngày trước' : 'Ghi chú PIC']].concat(tab !== 'gv' && IS.ok.res === true ? [['']] : []))}<tbody>
    ${list.map(h => `<tr><td>${sku(h)}</td><td>${prod(h)}</td><td>${esc(h.r.pic || '')}</td><td class="num">${f$(h.r.gmv)}<small>target ${f$(h.tgt)}</small></td>${lostCell(h)}${detail(h)}${tab !== 'gv' && IS.ok.res === true ? `<td class="al-act">${can(h) ? solveBtn(h, true) : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>${doneBox}
    <div class="al-foot al-foot-row"><div class="hint">${isNum(sum.pct) ? `Tổng Lost ${f$(sum.lost)}, tức ${fP(sum.pct, 0)} target MTD` : 'Lost'}${tipI(`Lost = ước tính của PIC trong ghi chú Weekly Review nếu có (“Lost ~$1,000”, “giảm 75%”), không thì = phần hụt so với target GMV MTD (target tuần) của SKU.${tab === 'gv' ? '<br>' + T.what : ''}`)}</div>
      <a class="btn" href="tracking-target.html?issue=${T.key}">Lọc trong SKU Breakdown ›</a></div>`;
}

// ---------------------------------------------------------------- SKU alerts (supabase_sku_alerts.sql)
// 4 + 4 tiles: OOS risk (MOC < 1), Ineligible Ads (daily crawl file), price out of the OPR (Keepa Buy Box), listing split
// (parent ASIN changed). A PIC sees their products; manager / leader the team or the PIC picked above.
const AL = {oos:[], ads:[], sup:[], price:[], listing:[], ok:{}, tab:'', supAll:false, inY:null, oprN:null, asinN:null, keepaN:null, keepaAt:''};
const vnToday = () => new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Ho_Chi_Minh', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());
function inMonth(rows){
  const m = new Map();
  rows.forEach(x => { const q = +x.qty || 0, eta = String(x.eta_salable_date || ''), at = String(x.log_date || ''); if(!(q > 0) || !eta || eta < at || eta > addDays(at, 30)) return;
    const a = m.get(x.sku) || {q:0, eta}; a.q += q; if(eta < a.eta) a.eta = eta; m.set(x.sku, a); });
  return m;
}
async function loadAlerts(){
  const sb = S.sb;
  const view = (k, v) => pageAll(() => sb.from(v).select('*').order('asin')).then(d => { AL[k] = d; AL.ok[k] = true; }).catch(e => { AL[k] = []; AL.ok[k] = false; if(!missing(e)) console.warn(v, e); });
  const cnt = q => q.then(r => r.error ? null : r.count).catch(() => null);
  // lots on the way to the Y4A warehouses with an ETA in the 30 days from the file date, per SKU {q, eta: the first one}. A lot
  // past its ETA does not count, as in "Incoming 4W" of Inventory Tracking. null = could not be read.
  const inY = pageAll(() => sb.from('incoming_detail').select('sku,qty,eta_salable_date,log_date').eq('source', 'Y4A').eq('country', 'USA').lte('eta_salable_date', addDays(vnToday(), 31)).order('id'))
    .then(d => { AL.inY = inMonth(d); AL.ok.inY = true; }).catch(e => { AL.inY = null; AL.ok.inY = false; console.warn('incoming_detail', e); });
  const [, , , , , oprN, asinN, keepaN, last] = await Promise.all([
    view('oos', 'v_alert_oos'), view('ads', 'v_alert_ads'), view('price', 'v_alert_price'), view('listing', 'v_alert_listing'),
    view('sup', 'v_alert_suppression'),
    cnt(sb.from('price_reference').select('sku', {count:'exact', head:true}).not('rrp_low', 'is', null).not('rrp_high', 'is', null)),
    cnt(sb.from('v_keepa_watch').select('asin', {count:'exact', head:true})),
    cnt(sb.from('keepa_master_daily').select('asin', {count:'exact', head:true}).eq('day', vnToday())),
    sb.from('keepa_master').select('run_time').order('run_time', {ascending:false}).limit(1).then(r => r.data && r.data[0] ? r.data[0].run_time : '', () => ''),
    inY,
  ]);
  Object.assign(AL, {oprN, asinN, keepaN, keepaAt:last});
}
// return rate (units returned ÷ units ordered): < 5% green, 5% – < 8% amber, ≥ 8% red
const RET_MIN_UNITS = 10;   // sold units in the 30 days below which the rate is too noisy to colour / count
const retTone = (p, units) => !isNum(p) ? 'good' : units !== undefined && units < RET_MIN_UNITS ? '' : p >= .08 ? 'crit' : p >= .05 ? 'warn' : 'good';
const alScope = list => list.filter(r => !S.scope || r.pic === S.scope);
const prodCell = r => `<b>${esc(r.product_name || '—')}</b><small>${esc([r.main_pl, r.sub_pl].filter(Boolean).join(' · ') || r.category || '')}</small>`;
const skuCell = r => `<b>${esc(r.sku || '—')}</b><small>${r.asin ? `<a href="${amz(r.asin)}" target="_blank" rel="noopener noreferrer">${esc(r.asin)} ↗</a>` : ''}</small>`;
const fMoney = v => v === null || v === undefined || v === '' ? '—' : '$' + (+v).toFixed(2);
const dmy = d => d ? dm(String(d).slice(0, 10)) : '';
// Amazon's suggested action for a suppressed DS (dropship) offer, in short (the full English text stays in the tooltip)
const supTodo = r => [...new Set((r.actions || []).map(a => /^From time to time/i.test(a) ? 'Amazon tạm ẩn, tự mở lại' : /contact Amazon Support/i.test(a) ? 'Liên hệ Amazon Support'
  : /cost of this offer/i.test(a) ? 'Cost cao: cập nhật cost để Amazon đánh giá lại' : /cost information/i.test(a) ? 'Nhập cost: Items › Edit Item Costs'
  : /weight/i.test(a) ? 'Nhập weight: multi-box feed / Edit Item' : a))];
// Block DS: DS ships from the Y4A warehouses, so the tile and the list keep the ASINs with stock there or a lot arriving within
// a month (AL.inY); AL.supAll shows every one (SPT and DI items without goods of ours, for the most part). Stock not read (the
// month load failed) = nothing is filtered out.
const supY4a = r => S.y4a ? S.y4a.get(r.sku) || 0 : NaN;
const supInc = r => AL.inY ? AL.inY.get(r.sku) || {q:0, eta:''} : null;
const supIn = r => !(supY4a(r) <= 0) || (supInc(r) || {q:0}).q > 0;
function alTable(tab){
  if(tab === 'deal') return dealTable();
  if(ISSUE_TILES.some(t => t.tab === tab)){ const H = issueHits(); return issueTable(tab, H[tab], H.done[tab]); }
  const head = cols => `<thead><tr>${cols.map(c => `<th${c[1] ? ' class="num"' : ''}>${c[0]}</th>`).join('')}</tr></thead>`;
  const none = t => `<div class="muted al-none">${t}</div>`;
  if(tab === 'oos'){
    const l = alScope(AL.oos).sort((a, b) => a.moc - b.moc);
    if(!l.length) return none('Không có SKU nào sắp hết hàng.');
    return `<div class="ptbl"><table>${head([['SKU / ASIN'], ['Sản phẩm'], ['PIC'], ['Lifecycle'], ['Tồn Y4A + AMZ', 1], ['AMS 3M', 1], ['MOC', 1], ['']])}<tbody>
      ${l.map(r => `<tr><td>${skuCell(r)}</td><td>${prodCell(r)}</td><td>${esc(r.pic || '')}</td><td>${esc(r.lifecycle || '')}</td>
        <td class="num"><b>${fN(+r.stock)}</b><small>${fN(+r.stock_y4a)} + ${fN(+r.stock_amz)}</small></td><td class="num">${fN(+r.ams_3m)}</td>
        <td class="num"><b class="crit">${(+r.moc).toFixed(2)}</b><small>${Math.max(0, Math.round(+r.moc * 30))} ngày</small></td>
        <td><span class="chip ${r.level === 'OOS' ? 'crit' : 'warn'}">${r.level === 'OOS' ? 'Đã hết hàng' : 'Hết trong 4 tuần'}</span></td></tr>`).join('')}</tbody></table></div>
      <div class="hint al-foot">Tồn tới ${dmy(l[0].inventory_as_of)} · bán tới ${dmy(l[0].sales_to)}${tipI('MOC = tồn (SALABLE Y4A + AMZ) ÷ AMS 3M, cùng cách tính với Inventory Tracking.')}</div>`;
  }
  if(tab === 'ads'){
    const l = alScope(AL.ads).sort((a, b) => (b.ineligible - a.ineligible) || String(a.sku).localeCompare(String(b.sku)));
    if(!l.length) return none('File Ineligible hôm nay không có sản phẩm nào của team.');
    return `<div class="ptbl"><table>${head([['SKU / ASIN'], ['Sản phẩm'], ['PIC'], ['Trạng thái'], ['Lý do'], ['Account / ad group'], ['Từ ngày']])}<tbody>
      ${l.map(r => `<tr><td>${skuCell(r)}</td><td>${prodCell(r)}</td><td>${esc(r.pic || '')}</td>
        <td><span class="chip ${r.ineligible ? 'crit' : 'warn'}">${esc(r.delivery_status || '—')}</span></td>
        <td class="al-why">${esc(r.delivery_reasons || '')}</td><td class="al-why"><small>${esc(r.accounts || '')}</small><small>${esc(r.ad_groups || '')}</small></td>
        <td>${dmy(r.since)}</td></tr>`).join('')}</tbody></table></div>
      <div class="hint al-foot">File ngày ${dmy(l[0].day)}, chỉ ASIN của team</div>`;
  }
  if(tab === 'sup'){
    const every = alScope(AL.sup || []).sort((a, b) => (b.need_action - a.need_action) || String(a.sku).localeCompare(String(b.sku)));
    if(!every.length) return none('File Suppression hôm nay không có ASIN DS nào của team bị block.');
    const l = AL.supAll ? every : every.filter(supIn), nAct = l.filter(r => r.need_action).length, nOut = every.filter(r => !supIn(r)).length;
    const seg = (all, t) => `<button type="button" data-supall="${all ? 1 : 0}" class="${AL.supAll === all ? 'on' : ''}" aria-pressed="${AL.supAll === all}">${t}</button>`;
    const bar = `<div class="al-foot-row" style="margin-bottom:8px"><div class="seg" role="group" aria-label="Lọc theo hàng ở kho Y4A">${seg(false, 'Có hàng Y4A')}${seg(true, 'Tất cả')}</div>
      <div class="hint">${[`<b>${nAct}</b> ASIN cần cập nhật`, l.length > nAct ? `${l.length - nAct} Amazon tự mở lại` : '', nOut ? `${AL.supAll ? 'gồm' : 'đã loại'} ${nOut} ASIN không có hàng Y4A` : ''].filter(Boolean).join(' · ')}</div></div>`;
    if(!l.length) return bar + none('Không có ASIN nào bị block DS mà có hàng ở kho Y4A (tồn hoặc incoming 1M).');
    return `${bar}<div class="ptbl"><table>${head([['SKU / ASIN'], ['Sản phẩm'], ['PIC'], ['Tồn Y4A', 1], ['Incoming Y4A 1M', 1], ['Lý do'], ['Việc cần làm'], ['Cost', 1], ['Từ ngày']])}<tbody>
      ${l.map(r => `<tr><td>${skuCell(r)}</td><td>${prodCell(r)}</td><td>${esc(r.pic || '')}</td><td class="num"><b>${fN(supY4a(r))}</b></td>
        <td class="num">${(i => !i ? '—' : i.q > 0 ? `<b>${fN(i.q)}</b><small>từ ${dmy(i.eta)}</small>` : '0')(supInc(r))}</td>
        <td>${(r.reasons || []).map(x => `<span class="chip ${r.need_action && x !== 'Inventory management' ? 'crit' : 'warn'}">${esc(x)}</span>`).join(' ')}</td>
        <td class="al-why" title="${esc((r.actions || []).join('\n'))}">${supTodo(r).map(x => `<small>${esc(x)}</small>`).join('')}</td>
        <td class="num">${fMoney(r.cost)}</td><td>${dmy(r.since)}</td></tr>`).join('')}</tbody></table></div>
      <div class="hint al-foot">File ngày ${dmy(l[0].day)}, chỉ USA và ASIN của team, bỏ SKU đã ngưng. <b>${!S.y4a ? 'Chưa đọc được tồn kho nên chưa loại SKU nào' : AL.supAll ? 'Đang hiện cả SKU không có hàng ở kho Y4A' : `Đã loại SKU không có hàng ở kho Y4A (hết tồn${AL.inY ? ' và không có incoming trong 1 tháng tới' : '; chưa đọc được incoming'})`}</b>${S.invAt ? `, số kho ngày ${dmy(S.invAt)}` : ''}${tipI('Tồn Y4A = SALABLE Y4A. Incoming Y4A 1M = hàng về kho Y4A có ETA trong 30 ngày tính từ ngày file; lô đã quá ETA mà chưa về thì không tính. Cùng nguồn với Inventory Tracking. Vendor Central, DS (dropship, Amazon gọi là Direct Fulfillment): offer bị ẩn thì khách không mua được qua DS. Đỏ = team cần cập nhật (cost, weight) hoặc liên hệ Amazon Support. Vàng = Amazon tạm ẩn vì tồn kho, tự mở lại, không cần làm gì. Rê chuột lên cột “Việc cần làm” để xem nguyên văn của Amazon.')}</div>`;
  }
  if(tab === 'price'){
    const l = alScope(AL.price).sort((a, b) => Math.abs(b.diff_pct) - Math.abs(a.diff_pct));
    if(!l.length) return none('Không có SKU nào lệch OPR.');
    return `<div class="ptbl"><table>${head([['SKU / ASIN'], ['Sản phẩm'], ['PIC'], ['Buy Box', 1], ['OPR', 1], ['Lệch', 1], ['']])}<tbody>
      ${l.map(r => { const up = +r.diff > 0; return `<tr><td>${skuCell(r)}</td><td>${prodCell(r)}</td><td>${esc(r.pic || '')}</td>
        <td class="num"><b>${fMoney(r.buybox_current)}</b><small>${r.buybox_is_amazon ? 'Amazon giữ Buy Box' : r.buybox_is_amazon === false ? 'Seller khác giữ Buy Box' : ''}</small></td>
        <td class="num">${fMoney(r.opr_low)} – ${fMoney(r.opr_high)}</td>
        <td class="num"><b class="${up ? 'up' : 'dn'}">${up ? '+' : '−'}$${Math.abs(+r.diff).toFixed(2)}</b><small>${up ? '+' : '−'}${Math.abs(+r.diff_pct).toFixed(1)}%</small></td>
        <td><span class="chip ${up ? 'warn' : 'crit'}">${up ? '▲ Cao hơn OPR' : '▼ Thấp hơn OPR'}</span></td></tr>`; }).join('')}</tbody></table></div>
      <div class="hint al-foot">Buy Box Keepa đọc lúc ${fdt(AL.keepaAt)}${tipI('So với Optimal Price Range (OPR, thấp – cao). Lệch tính tới mép gần nhất của khoảng.')}</div>`;
  }
  if(tab === 'ret'){
    const pls = new Map();
    alScope(S.rows).forEach(r => { const x = S.ret && S.ret.get(r.sku); if(!x) return; const a = pls.get(r.mainPL) || {pl:r.mainPL, ret:0, retG:0, units:0, gmv:0, skus:[]};
      a.units += x.units; a.gmv += x.gmv; if(x.ret > 0){ a.ret += x.ret; a.retG += x.retG; a.skus.push({sku:r.sku, ret:x.ret, units:x.units, rate:x.units > 0 ? x.ret / x.units : NaN}); } pls.set(r.mainPL, a); });
    pls.forEach((a, k) => { if(!a.ret) pls.delete(k); });
    const worst = a => Math.max(0, ...a.skus.map(s => isNum(s.rate) && s.units >= RET_MIN_UNITS ? s.rate : 0)), hi = a => worst(a) >= .05;
    const l = [...pls.values()].sort((a, b) => (hi(b) - hi(a)) || (b.retG - a.retG));
    if(!l.length) return none('Chưa có return nào trong 30 ngày qua.');
    return `<div class="ptbl"><table>${head([['Product line'], ['GMV ước tính', 1], ['Return (units)', 1], ['% units đặt', 1], ['SKU có return', 1], ['SKU return cao / nhiều nhất']])}<tbody>
      ${l.map(a => `<tr><td><b>${esc(a.pl)}</b></td><td class="num"><b>${f$(a.retG)}</b><small>${a.gmv > 0 ? fP(a.retG / a.gmv) + ' GMV đặt' : ''}</small></td><td class="num">${fN(a.ret)}</td>
        <td class="num">${a.units > 0 ? `<span class="chip ${retTone(a.ret / a.units)}">${fP(a.ret / a.units)}</span>` : '—'}</td><td class="num">${a.skus.length}</td>
        <td>${(sk => sk.filter(x => x.hi).concat(sk.filter(x => !x.hi).slice(0, Math.max(0, 3 - sk.filter(x => x.hi).length))))(a.skus.map(x => (x.hi = x.rate >= .05 && x.units >= RET_MIN_UNITS, x)).sort((x, y) => y.hi - x.hi || y.ret - x.ret)).map(r => `<small><b>${esc(r.sku)}</b> · ${fN(r.ret)} units · <span class="chip ${retTone(r.rate, r.units)}" title="${r.units} units đặt${r.units < RET_MIN_UNITS ? ` (dưới ${RET_MIN_UNITS} units nên không tính cảnh báo)` : ''}">${fP(r.rate)}</span></small>`).join('')}</td></tr>`).join('')}</tbody></table></div>
      <div class="hint al-foot">30 ngày gần nhất (${dm(S.retFrom)} – ${dm(S.retTo)})${tipI(`Tỷ lệ = units return ÷ units đặt: xanh &lt; 5%, vàng ≥ 5%, đỏ ≥ 8% (chỉ ASIN bán ≥ ${RET_MIN_UNITS} units/30 ngày). Tính theo <b>ngày return</b> nên có thể lớn hơn đơn đặt cùng ngày. GMV ước tính = units return × ASP ngày đó. Chỉ có ở ngày đã có file daily.`)}</div>`;
  }
  const l = alScope(AL.listing).sort((a, b) => String(a.since || '').localeCompare(String(b.since || '')));
  if(!l.length) return none('Không có listing nào bị bung.');
  return `<div class="ptbl"><table>${head([['SKU / ASIN (child)'], ['Sản phẩm'], ['PIC'], ['Parent đã chốt'], ['Parent hiện tại'], ['Từ ngày'], ['']])}<tbody>
    ${l.map(r => `<tr><td>${skuCell(r)}</td><td>${prodCell(r)}</td><td>${esc(r.pic || '')}</td>
      <td>${r.parent_ok ? `<a href="${amz(r.parent_ok)}" target="_blank" rel="noopener noreferrer">${esc(r.parent_ok)}</a>` : '—'}</td>
      <td>${r.parent_now ? `<a href="${amz(r.parent_now)}" target="_blank" rel="noopener noreferrer">${esc(r.parent_now)}</a>` : '<span class="muted">không còn parent</span>'}<small><span class="chip crit">${esc(r.change)}</span></small></td>
      <td>${dmy(r.since)}</td>
      <td>${S.lead ? `<button class="btn" type="button" data-accept="${esc(r.asin)}">Chốt parent mới</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
    <div class="hint al-foot">Parent do Keepa đọc mỗi ngày${tipI('So với parent đã chốt (lần đọc đầu tiên, hoặc leader chốt lại). Vẫn báo tới khi gộp lại hoặc leader chốt parent mới.')}</div>`;
}
// two blocks on the home page: what the system detects by itself vs what the PICs wrote in their Weekly Review notes
const AL_SYS = ['oos', 'ads', 'sup', 'price', 'ret', 'listing', 'deal', 'gv'], AL_PIC = ISSUE_TILES.filter(t => t.src === 'Ghi chú PIC').map(t => t.tab);
const AL_GRP = [
  {id:'sys', title:'Hệ thống auto', keys:AL_SYS, sub:'Tự tính từ tồn kho, Ads, Block DS, Keepa, return, glance view, deal đối thủ; cập nhật mỗi ngày.',
   icon:'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg>'},
  {id:'pic', title:'PIC note', keys:AL_PIC, sub:'PIC ghi trong Weekly Review (6 tuần gần nhất). Bấm “Đã xử lý” để ẩn SKU tới khi tuần sau nhắc lại.',
   icon:'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'},
];
// small inline icons (not text glyphs, which render differently per font): check, exclamation, chevron, info
const ICO = {
  ok:  '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>',
  bad: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M8 3.2v5.6M8 12.6v.1"/></svg>',
  go:  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg>',
  info:'<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6.5"/><path d="M8 7.2v3.6"/><circle cx="8" cy="4.9" r=".5" fill="currentColor"/></svg>',
};
function renderAlerts(){
  const el = document.getElementById('hmAlerts'); if(!el) return;
  if(!AL.loaded || !S.retDone){ el.innerHTML = `<div class="card"><h3>Cảnh báo SKU</h3><div class="hint">Đang tải…</div></div>`; return; }
  const oos = alScope(AL.oos), ads = alScope(AL.ads), price = alScope(AL.price), lst = alScope(AL.listing);
  const sup = alScope(AL.sup || []), supAct = sup.filter(r => r.need_action && supIn(r)), supOut = sup.filter(r => r.need_action && !supIn(r)).length, supWhy = {};
  supAct.forEach(r => (r.reasons || []).forEach(x => { if(x !== 'Inventory management') supWhy[x] = (supWhy[x] || 0) + 1; }));
  const supDay = (AL.sup || [])[0] ? AL.sup[0].day : '';
  const zero = oos.filter(r => r.level === 'OOS').length, inel = ads.filter(r => r.ineligible).length;
  const hi = price.filter(r => +r.diff > 0).length, lo = price.length - hi;
  const others = {}; ads.filter(r => !r.ineligible).forEach(r => { const k = r.delivery_status || 'khác'; others[k] = (others[k] || 0) + 1; });
  const adsDay = AL.ads[0] ? AL.ads[0].day : '';
  const miss = k => AL.ok[k] === false ? '<b>Chưa đọc được dữ liệu</b>' : '';
  // only groups with something to look at get a tile; the quiet ones are collected into one line of chips
  const DV = DW.view = dealView();
  if(DW.loaded) AL.ok.deal = DW.ok;
  const quiet = [], shown = [], strip = h => String(h || '').replace(/<[^>]+>/g, '');
  const unitOf = k => k === 'deal' ? 'đối thủ' : k === 'ads' || k === 'sup' || k === 'listing' || k === 'ret' ? 'ASIN' : 'SKU';
  const tile = (k, n, tone, label, chip, foot, note, big, wait, src) => {
    if(wait && k !== 'deal') return '';
    const bad = !!miss(k) || /Chưa đọc được/.test(foot);
    if(!n && k !== 'deal'){ quiet.push({k, label, bad, foot: miss(k) || foot, go: (k === 'ret' && rU > 0) || (k === 'sup' && sup.length > 0) || (k === 'deal' && !!(DV && DV.hit.length)) || !!(H && H.done && H.done[k] && H.done[k].length)}); return ''; }
    // the tile keeps three things: name, number, one line of reason. The criterion (chip), the source and the
    // small print (note) move into the tooltip; the whole tile opens the list, so there is no separate "Xem ›".
    const tip = [chip && `Tiêu chí: ${strip(chip)}`, src && `Nguồn: ${src}`, note && !miss(k) && strip(note)].filter(Boolean).join(' · ');
    shown.push({k, tone, html: `<button type="button" class="pc al ${tone}${AL.tab === k ? ' on' : ''}" data-al="${k}" aria-expanded="${AL.tab === k}"${tip ? ` title="${esc(tip)}"` : ''}>
      <div class="pk"><span class="al-nm">${label}</span></div>
      <div class="pv">${fN(n)}<small> ${unitOf(k)}</small><span class="al-go">${ICO.go}</span></div>
      <div class="pf" title="${esc(strip(miss(k) || foot))}">${miss(k) || foot}</div></button>`});
    return '';
  };
  const rr = alScope(S.rows).map(r => S.ret && S.ret.get(r.sku)).filter(Boolean), rU = rr.reduce((t, r) => t + r.ret, 0), rG = rr.reduce((t, r) => t + r.retG, 0), rUnits = rr.reduce((t, r) => t + r.units, 0), rGmv = rr.reduce((t, r) => t + r.gmv, 0);
  // the tile is red as soon as one ASIN has a return rate ≥ 8% (amber ≥ 5%), whatever the team average is
  const retHi = {red:0, amber:0}, byAsin = new Map();
  alScope(S.rows).forEach(r => { const x = S.ret && S.ret.get(r.sku); if(!x) return; const k = r.asin || r.sku, a = byAsin.get(k) || {ret:0, units:0}; a.ret += x.ret; a.units += x.units; byAsin.set(k, a); });
  byAsin.forEach(a => { if(!(a.units > 0)) return; const t = retTone(a.ret / a.units, a.units); if(t === 'crit') retHi.red++; else if(t === 'warn') retHi.amber++; });
  AL.ok.ret = S.retOk !== false;
  // second row: issues the PIC notes / traffic show, with the lost estimate (loads after the first paint)
  const H = IS.loaded ? issueHits() : null;
  const pic = ISSUE_TILES.map(t => {
    if(!IS.loaded) return tile(t.tab, 0, t.tone, t.label, t.chip, 'Đang đọc ghi chú PIC và glance view…', '', null, true);
    const bad = t.tab === 'gv' ? IS.ok.gv === false || IS.ok.gvp === false : IS.ok.notes === false;
    const sum = issueSum(H[t.tab]);
    const foot = bad ? '<b>Chưa đọc được dữ liệu</b>' : sum.n ? (sum.lost >= 1 ? `Lost <b>${f$(sum.lost)}</b>${isNum(sum.pct) ? ` (${fP(sum.pct, 0)} target MTD)` : ''}` : 'Chưa hụt so với target MTD') : (t.tab === 'gv' ? 'Không SKU nào giảm quá 30%' : H.done[t.tab].length ? `Đã xử lý ${H.done[t.tab].length} SKU` : 'Không SKU nào được PIC nhắc');
    return tile(t.tab, bad ? 0 : sum.n, t.tone, t.label, t.chip, foot, sum.n && !bad ? `GMV MTD ${f$(sum.gmv)}${sum.nPic ? ` · ${sum.nPic} SKU dùng ước tính PIC` : ''}` : '', null, false, t.src === 'Ghi chú PIC' ? '' : t.src);
  });
  const who = S.scope ? S.scope : 'cả team';
  const nPicGroups = H ? ISSUE_TILES.filter(t => H[t.tab].length).length : 0;
  const groups = [oos.length, inel, supAct.length, price.length, lst.length, retHi.red + retHi.amber, DV ? DV.nAll : 0].filter(Boolean).length + nPicGroups, total = 6 + (DW.ok ? 1 : 0) + (IS.loaded ? ISSUE_TILES.length : 0);
  const list = keys => keys.includes(AL.tab) ? `<div class="al-list">${alTable(AL.tab)}</div>` : '';
  [
    tile('oos', oos.length, 'crit', 'Sắp hết hàng', 'MOC < 1', `${zero ? `<b>${zero}</b> đã hết · ` : ''}hết hàng trong 4 tuần`, 'Lifecycle Normal / Introduction / Turnkey', null, false),
    tile('ads', inel, 'crit', 'Ineligible Ads', 'Ads không chạy', Object.entries(others).map(([s, n]) => `+ <b>${n}</b> ${esc(s)}`).join(' · ') || '', adsDay ? `File ngày ${dmy(adsDay)}` : 'Chưa có file', null, false),
    tile('sup', supAct.length, 'crit', 'Block DS', 'Suppressed, cần cập nhật, có hàng Y4A (tồn hoặc incoming 1M)', [...Object.entries(supWhy).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([x, n]) => `<b>${n}</b> ${esc(x)}`)].join(' · ') || (supDay ? (supOut ? 'Không ASIN nào có hàng Y4A bị block' : 'Không ASIN nào bị block') : 'Chưa có file'), supDay ? `File ngày ${dmy(supDay)}${supOut ? ` · ${supOut} ASIN khác bị block nhưng không có hàng Y4A` : ''}` : 'Chưa có file', null, false, 'Vendor Central DS'),
    tile('price', price.length, 'warn', 'Giá lệch OPR', 'Ngoài khoảng', `<span class="up">▲ ${hi}</span> cao hơn · <span class="dn">▼ ${lo}</span> thấp hơn`, `So với Buy Box Keepa${AL.oprN !== null ? ` · ${AL.oprN} SKU có OPR` : ''}`, null, false),
    tile('ret', retHi.red + retHi.amber, retHi.red ? 'crit' : 'warn', 'Return', retHi.red ? 'Return ≥ 8%' : 'Return ≥ 5%', `<b>${f$(rG)}</b> GMV${rUnits > 0 ? ' · ' + fP(rU / rUnits) + ' units đặt' : ''}`, `${retHi.red ? `<b>${retHi.red}</b> ASIN từ 8%` : ''}${retHi.red && retHi.amber ? ' · ' : ''}${retHi.amber ? `<b>${retHi.amber}</b> ASIN từ 5% – 8%` : ''}${retHi.red + retHi.amber ? ' · ' : ''}30 ngày gần nhất (${dm(S.retFrom)} – ${dm(S.retTo)}), GMV ước tính theo ngày return`, null, false),
    tile('listing', lst.length, 'crit', 'Bung listing', 'Đổi parent', '', '', null, false),
    tile('deal', DV ? DV.nAll : 0, !DW.loaded ? 'neu' : DV && DV.nAll ? 'warn' : DV ? 'good' : 'neu', 'Deal đối thủ', DV && DV.nAll ? 'Đang chạy deal' : DV ? 'Không có deal' : '—',
      !DW.loaded ? 'Đang tải…' : DV ? (DV.nAll ? `ở <b>${DV.hit.length}</b> product line` : 'Không đối thủ nào đang deal') : '<b>Chưa đọc được dữ liệu</b>',
      '', null, false, 'Market')];
  const ORD = [...AL_SYS, ...AL_PIC], ordOf = k => ORD.indexOf(k);
  shown.sort((x, y) => (x.tone === 'crit' ? 0 : 1) - (y.tone === 'crit' ? 0 : 1) || ordOf(x.k) - ordOf(y.k));
  quiet.sort((x, y) => ordOf(x.k) - ordOf(y.k));
  const okChip = x => x.go
    ? `<button type="button" class="al-ok go${AL.tab === x.k ? ' on' : ''}" data-al="${x.k}" aria-expanded="${AL.tab === x.k}" title="${esc(strip(x.foot))}"><i aria-hidden="true">${ICO.ok}</i>${x.label}<em aria-hidden="true">${ICO.go}</em></button>`
    : `<span class="al-ok${x.bad ? ' bad' : ''}" title="${esc(strip(x.foot))}"><i aria-hidden="true">${x.bad ? ICO.bad : ICO.ok}</i>${x.label}</span>`;
  // one block per source: header (what it is + how many groups need a look), its tiles, the opened table, the quiet ones
  const grp = g => {
    const sh = shown.filter(x => g.keys.includes(x.k)), qt = quiet.filter(x => g.keys.includes(x.k));
    const need = sh.filter(x => x.tone === 'crit' || x.tone === 'warn'), worst = need.some(x => x.tone === 'crit') ? 'crit' : 'warn';
    const loading = g.id === 'pic' && !IS.loaded;
    // one plain count per block (the red pill stays only in the card header above)
    const chip = loading ? '<span class="al-cnt">Đang đọc…</span>' : need.length ? `<span class="al-cnt ${worst}">${need.length}/${sh.length + qt.length} cần xem</span>` : '<span class="al-cnt good">Không có gì cần xử lý</span>';
    const open = g.keys.includes(AL.tab) && sh.some(x => x.k === AL.tab) ? list([AL.tab]) : '';
    return `<section class="al-grp ${g.id}" aria-label="${esc(g.title)}"><div class="al-gh"><span class="al-gic" aria-hidden="true">${g.icon}</span><h4>${g.title}</h4>${tipI(esc(g.sub))}${chip}</div>
      ${sh.length ? `<div class="pcards alg">${sh.map(x => x.html).join('')}</div>` : ''}${open}
      ${loading ? '<div class="al-wait">Đang đọc ghi chú PIC…</div>' : ''}</section>`;
  };
  el.innerHTML = `<div class="card"><div class="ch"><div><h3>Cảnh báo SKU · ${esc(who)} <span class="chip ${groups ? 'crit' : 'good'}">${groups ? groups + '/' + total + ' nhóm cần xem' : 'Không có gì cần xử lý'}</span>${S.stale ? '<span class="chip neu">Đang cập nhật…</span>' : ''}</h3></div>
</div>
    ${AL_GRP.map(grp).join('')}
    ${quiet.length ? `<div class="al-quiet"><span class="al-quiet-t">Ổn</span>${quiet.map(okChip).join('')}</div>${quiet.some(x => x.go && x.k === AL.tab) ? list([AL.tab]) : ''}` : ''}</div>`;
  el.querySelectorAll('[data-al]').forEach(b => b.onclick = () => { AL.tab = AL.tab === b.dataset.al ? '' : b.dataset.al; renderAlerts(); });
  el.querySelectorAll('[data-supall]').forEach(b => b.onclick = () => { AL.supAll = b.dataset.supall === '1'; renderAlerts(); });
  el.querySelectorAll('details.al-done').forEach(d => d.addEventListener('toggle', () => { d.open ? IS.doneOpen.add(d.dataset.tab) : IS.doneOpen.delete(d.dataset.tab); }));
  el.querySelectorAll('[data-solve]').forEach(b => b.onclick = async e => {
    e.stopPropagation(); b.disabled = true;
    const r = await S.sb.rpc('resolve_issue', {p_issue:b.dataset.issue, p_sku:b.dataset.sku, p_seen_week:b.dataset.week || null, p_resolved:b.dataset.solve === '1'});
    if(r.error){ b.disabled = false; return alert(/PIC của SKU|manager|leader/i.test(r.error.message) ? 'Chỉ PIC của SKU này hoặc manager / leader đánh dấu được.' : r.error.message); }
    try { IS.res = resMap(await fetchResolved()); } catch(_){}
    renderAlerts();
  });
  el.querySelectorAll('[data-accept]').forEach(b => b.onclick = async () => {
    if(!confirm(`Chốt parent hiện tại của ${b.dataset.accept} làm chuẩn mới? Listing này sẽ hết báo bung.`)) return;
    b.disabled = true;
    const r = await S.sb.rpc('accept_listing_parent', {p_asin:b.dataset.accept});
    if(r.error){ b.disabled = false; return alert(/leader|permission|denied/i.test(r.error.message) ? 'Chỉ quản lý / leader chốt được.' : r.error.message); }
    await loadAlerts(); renderAlerts();
  });
}

// ---------------------------------------------------------------- live race
let raceMounted = false;
function renderRace(){
  const el = document.getElementById('hmLive'); if(!el || !window.LiveRace || !S.month) return;
  const ctx = {sb:S.sb, rows:S.rows, month:S.month, hasStretch:S.hasStretch, hidden:S.hidden, onNewData:() => refresh(true)};
  if(!raceMounted){ raceMounted = true; LiveRace.mount(el, ctx).catch(e => console.warn('live race', e)); }
  else { const r = LiveRace.update(ctx); if(r && r.catch) r.catch(e => console.warn(e)); }
}

// ---------------------------------------------------------------- browser cache (stale-while-revalidate)
// Everything the home page reads (month rows, Keepa ranks, news, returns, the alert views, PIC notes, deal watch) is kept in
// this browser's IndexedDB after a load that came back without error. The next visit paints from it at once, tagged
// "Đang cập nhật…", while the normal load runs behind it and replaces it. So the numbers on screen are never more than one
// load old, and a copy older than HC_MAX_AGE (a day or two later) is not used, nor one from before the last change of a target, PIC or lifecycle on the dashboard. One copy per browser, for the signed-in user
// only; signing out clears it. Maps / Sets are stored as they are (structured clone).
const HC_MAX_AGE = 6 * 3600e3, HC_V = 'h4';
const HC_KEYS = {S:['month', 'asOf', 'day', 'dim', 'hidden', 'rows', 'y4a', 'invAt', 'hasStretch', 'keepa', 'hist', 'keepaAt', 'histOk', 'histFrom', 'liveN', 'fileAt', 'news', 'newsOk', 'scanLast', 'scanOk', 'ret', 'retOk', 'retFrom', 'retTo'],
  AL:['oos', 'ads', 'sup', 'inY', 'price', 'listing', 'ok', 'oprN', 'asinN', 'keepaN', 'keepaAt'], IS:['notes', 'ok', 'res', 'tw', 'gvCur', 'gvPrev'], DW:['ok', 'data']};
// Id of the last change made on Up target or SKU & PIC (run log), null = none yet, undefined = could not be read. Read before the data
// it goes with, so a copy never claims an upload it does not hold.
const targetUpload = () => S.sb.from('ingest_runs').select('id').or('source.like."target:%",source.like."sku:%"').eq('status', 'ok').order('id', {ascending:false}).limit(1)
  .then(r => r.error ? undefined : r.data && r.data[0] ? r.data[0].id : null, () => undefined);
const usableCopy = (e, uid, upload, now) => !!e && e.v === HC_V && e.uid === uid && upload !== undefined && e.target === upload && now - e.at < HC_MAX_AGE;
const HomeCache = (() => {
  let dbP = null;
  const open = () => dbP || (dbP = new Promise((ok, fail) => {
    if(!window.indexedDB) return fail(new Error('no IndexedDB'));
    const r = indexedDB.open('tt-home', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); r.onblocked = () => fail(new Error('blocked'));
  }));
  const run = (mode, fn) => open().then(db => new Promise((ok, fail) => {
    const t = db.transaction('kv', mode), req = fn(t.objectStore('kv'));
    t.oncomplete = () => ok(req.result); t.onerror = t.onabort = () => fail(t.error);
  }));
  const within = (p, ms) => Promise.race([p, new Promise(ok => setTimeout(() => ok(null), ms))]);   // IndexedDB can hang (private windows)
  const pick = (o, keys) => keys.reduce((a, k) => (a[k] = o[k], a), {});
  return {
    async read(uid, targetP){
      try { const e = await within(run('readonly', st => st.get('snap')), 1500), upload = await targetP;
        return usableCopy(e, uid, upload, Date.now()) ? e : null; } catch(_){ return null; }
    },
    async write(uid, target){
      if(target === undefined) return;
      try { await within(run('readwrite', st => st.put({v:HC_V, uid, target, at:Date.now(), S:pick(S, HC_KEYS.S), AL:pick(AL, HC_KEYS.AL), IS:pick(IS, HC_KEYS.IS), DW:pick(DW, HC_KEYS.DW)}, 'snap')), 5000); } catch(_){}
    },
    clear(){ return within(run('readwrite', st => st.clear()), 1500).catch(() => {}); },
    apply(e){ Object.assign(S, e.S, {retDone:true}); Object.assign(AL, e.AL, {loaded:true}); Object.assign(IS, e.IS, {loaded:true}); Object.assign(DW, e.DW, {loaded:true}); },
  };
})();
// a load worth keeping: the page data and every alert source came back, nothing reported as unreadable
const cacheable = () => !S.err && S.rows.length && IS.loaded && DW.ok && S.retOk !== false && S.newsOk !== false
  && ['oos', 'ads', 'sup', 'inY', 'price', 'listing'].every(k => AL.ok[k] === true) && ['notes', 'tw', 'gv', 'gvp', 'res'].every(k => IS.ok[k] === true);

// ---------------------------------------------------------------- mount
// Each part is drawn as soon as its own data is in, not after the slowest one:
//   month rows → live race starts, progress;  alert views + returns → alerts;  news → news;  Keepa ranks (slowest) → ranking.
async function refresh(quiet, targetP = targetUpload()){
  if(S.loading) return; S.loading = true;
  const target = await targetP;
  const al = loadAlerts().catch(e => console.warn('alerts', e)).then(() => { AL.loaded = true; });
  const newsP = loadNews().then(() => renderNews());
  S.retP = S.keepaP = null;
  try { await load(); S.err = ''; if(!quiet) renderRace(); }   // the race only needs the month rows: start it before anything else finishes
  catch(e){ S.err = e.message || String(e); S.retDone = true; console.warn(e); }
  renderProgress();
  await Promise.all([al, S.retP]);
  S.loading = false;
  renderAlerts();
  await Promise.all([S.keepaP, newsP]);
  renderRank(); renderNews();
  if(quiet && raceMounted && window.LiveRace) LiveRace.update({rows:S.rows, month:S.month, hasStretch:S.hasStretch, hidden:S.hidden});
  // the PIC notes and deal watch finish on their own: once they are in, the screen is no longer a cached copy
  await Promise.all([S.issuesP, S.dealsP]).catch(() => {});
  if(S.stale){ S.stale = false; renderAlerts(); renderProgress(); renderRank(); renderNews(); }
  settleSpace();
  if(S.uid && cacheable()) HomeCache.write(S.uid, target);
}
// Space for the parts that are still loading: each keeps the height it had last time (browser storage), or a typical one on the
// first visit, so what sits below does not jump when it fills. settleSpace() stores the real heights once everything has drawn.
const HOLD = {hmAlerts:600, hmProgress:250, hmLive:1020, hmRank:420, hmNews:810}, HOLD_KEY = 'hmHeights';
function holdSpace(){
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(HOLD_KEY) || '{}') || {}; saved.hmLive = +localStorage.getItem('lvHeight') || 0; } catch(_){}
  Object.keys(HOLD).forEach(id => { const el = document.getElementById(id); if(!el) return; const h = +saved[id]; el.style.minHeight = (h > 120 && h < 2400 ? h : HOLD[id]) + 'px'; el.classList.add('hm-hold'); });
}
function settleSpace(){
  const out = {};
  Object.keys(HOLD).forEach(id => {
    const el = document.getElementById(id); if(!el || id === 'hmLive') return;   // the race settles itself (live-race.js)
    el.style.minHeight = ''; el.classList.remove('hm-hold');
    const h = Math.round(el.getBoundingClientRect().height); if(h > 120) out[id] = h;
  });
  try { localStorage.setItem(HOLD_KEY, JSON.stringify(out)); } catch(_){}
}
HOME.mount = async function(sb){
  S.sb = sb;
  holdSpace();   // first thing, before any await: the page is laid out at its usual height from the start
  if(window.LiveRace && LiveRace.warm) LiveRace.warm(sb);
  S.lead = !!(window.ttIsLead && ttIsLead());
  S.mine = window.ttMyPic ? ttMyPic() : '';
  // a PIC sees only their products; manager / leader (or an account not yet in team_members) the whole team
  S.scope = S.lead ? '' : S.mine;
  HOME.startClock();
  try { S.uid = ((await sb.auth.getSession()).data.session || {user:{}}).user.id || ''; } catch(_){ S.uid = ''; }
  try { sb.auth.onAuthStateChange(ev => { if(ev === 'SIGNED_OUT'){ HomeCache.clear(); if(window.LiveRace && LiveRace.clearCache) LiveRace.clearCache(); } }); } catch(_){}   // no data of the last user stays here
  const targetP = targetUpload(), hit = S.uid ? await HomeCache.read(S.uid, targetP) : null;
  if(hit){ HomeCache.apply(hit); S.stale = true; }
  // hold the space the race took last time, so what sits below it does not jump when it appears (live-race.js clears this once drawn)
  renderAlerts(); renderProgress(); if(hit){ renderNews(); renderRank(); renderRace(); }
  S.dealsP = loadDeals().then(() => renderAlerts());
  return refresh(false, targetP);
};
})();
