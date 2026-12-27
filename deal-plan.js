// Kế hoạch deal (window.DPL): the shared plan of Vendor Central deals. A PIC enters, changes and removes the deals of their own SKUs, a
// leader or manager those of every SKU and the events; everybody else reads. A leader or manager can also send a deal back, or ask for
// something once it runs. The VM deals that run in a locked month are in the same table, read from vm_deal_asins; a leader or manager changes them with vm-locked.js. Above the plan stands the budget of a month by Main PL, with the VM deals (vm-budget.js). The expected numbers come from the deal calculator
// (V2.dealCalc) and are stored with the deal, so they stay as they were when it was saved.
// "Kế hoạch cũ" shows the rows of the old Excel plan (supabase_deal_plan_old.sql), to look up only: nothing else on the page uses them, except "Dự báo đúng tới đâu".
// What the deals really sold, their uplift against BAU and what they brought comes from deal_sales() every time the page opens and is stored nowhere; the comparison is in deal-actual.js.
// What Amazon shows for them (badge, coupon, price, BSR) comes from deal_amazon() the same way; what it means is in deal-amazon.js (DealAmazon).
// The calendar above the table shows the plan of one month as bars by Main PL, with the accepted VM deals, to look at only: deal-calendar.js (DealCalendar). Below it the CM3 of every deal without and with the deal: deal-charts.js (DealCharts).
// "Dự báo đúng tới đâu" compares expected with real units by month, and shows what the uplift factors should be, going by the finished deals of the dashboard and of the old plan: deal-forecast.js (DealForecast).
// There a leader or manager changes the factors: deal-factors.js (DealFactors). Without the factors no units are worked out and no new deal is saved.
// The rules are in deal-rules.js (DealRules), the tables and the only way to write them in supabase_deal_plan.sql.
// Loaded by v2.js the first time the tab opens; it reads the plan again every time the tab opens.
(function(){
'use strict';
const {esc, toast, missingSchema, matchGS} = V2.h, R = window.DealRules, A = window.DealActual, Z = window.DealAmazon, C = window.DealCalendar, CH = window.DealCharts, DF = window.DealFactors, FC = window.DealForecast, EP = window.EventPick, VQ = window.VmQuote;
const $ = id => document.getElementById(id);
const SAVE_WAIT = 30e3;
const NUMS = ['units_per_day', 'units_from', 'units_to', 'price_now', 'price_source', 'ads_rate', 'lane', 'normal_price', 'cm3_normal', 'cm3_deal', 'max_funding', 'uplift_discount', 'uplift_type', 'units', 'missing'];
const DEAL_COLS = 'id,sku,type,start_date,end_date,price,funding,event_id,status,promo_link,promo_code,note,reason,days,gmv,cost,version,created_at,created_by_name,updated_at,updated_by_name,removed_at,removed_by_name,returned_at,returned_by_name,return_reason,request_at,request_by_name,request_text,' + NUMS.join(',');

// ---------------- how values look ----------------
const dmy = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '—', my = m => m.slice(5, 7) + '/' + m.slice(0, 4);
const span = d => (d.start_date.slice(0, 4) === d.end_date.slice(0, 4) ? dmy(d.start_date).slice(0, 5) : dmy(d.start_date)) + '–' + dmy(d.end_date);
const when = iso => { const t = new Date(iso), p = n => String(n).padStart(2, '0'); return `${p(t.getDate())}/${p(t.getMonth() + 1)}/${t.getFullYear()} ${p(t.getHours())}:${p(t.getMinutes())}`; };
const money = (v, dec = 2) => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: dec, maximumFractionDigits: dec});
const pct = v => (v * 100).toFixed(1).replace('-', '−') + '%', int = v => Math.round(v).toLocaleString('en-US'), times = v => '×' + Math.round(v * 100) / 100;
const or = (v, f) => v === null || v === undefined ? '—' : f(v);
const cm3 = (v, of) => or(v, x => `${x < 0 ? '<b class="dp-bad">' : ''}${money(x)}${x < 0 ? '</b>' : ''}<small> ${pct(x / of)}</small>`);
const off = d => or(d.price_now, now => pct(1 - d.price / now));
const linkHtml = d => /^https?:\/\//i.test(d.promo_link || '') ? `<a href="${esc(d.promo_link)}" target="_blank" rel="noopener noreferrer">Mở link</a>` : '—';
const text = v => v ? `<div class="dp-text">${esc(v)}</div>` : '—';
const badges = d => R.labels(d).map(l => `<span class="badge ${l === R.RETURNED ? 'red' : 'amber'}">${esc(l)}</span>`).join(' ');
// the labels in the table: what the sales say, then those of the plan
const lateLabel = d => { const r = result(d), z = amazon(d); return [...(z && z.label ? [z.label] : []), ...(r && r.loss ? [A.LOSS] : [])]; }, allLabels = d => [...lateLabel(d), ...R.labels(d)];
const tableBadges = d => [...lateLabel(d).map(l => `<span class="badge red">${l}</span>`), badges(d)].filter(Boolean).join(' ');
// what a leader wrote on the deal, with who and when
const said = d => [d.returned_at && [d.return_reason, d.returned_by_name, d.returned_at, R.RETURNED], d.request_at && [d.request_text, d.request_by_name, d.request_at, 'Yêu cầu']].filter(Boolean);
const saidHtml = d => said(d).map(([t, who, at]) => `<div class="dp-text">${esc(t)}<small>\n${esc(who || 'Không rõ')} · ${when(at)}</small></div>`).join('');
const notice = html => `<div class="notice" role="alert"><span>${html}</span></div>`;
const reason = e => esc(String((e && e.message) || e).replace(/\.?$/, '.'));

// ---------------- data ----------------
let deals = null, vmDeals = [], events = [], skus = new Map(), DC = null, run = 0, saving = false, group = 'plan', lateError = '';
let live = new Map();   // id → a deal that lacks numbers, with those found now that are not stored
let editing = null, late = false; const storing = new Map();   // the deal in the open form; were its numbers left for later; id → the numbers of a deal on their way to the database
let sums = null, nowSums = null, sumsError = '', budgetMonth = '', budgetRun = 0;   // the answer of deal_budget() for the chosen month, and for this month (the promo tile)
let locked = [], vmLate = new Map(), vmNums = null, vmReading = null;   // VmQuote.term() of what runs or waits for a price in every locked month, with its month; the CM3 found for those locked without cost; stock and arrivals, read when the first VM deal is opened
let vmBudget = null, vmError = false;   // the VM deals of the budget, null = not read yet; true = they could not be read
let factors = null, factorsError = '', factorsRun = 0;   // DealCalc.factors(), to show, compare and change them: every calculation of a deal reads them itself
const F = {month: '', pl: '', pic: null, type: '', event: '', status: '', label: '', q: '', phase: '', mine: false, lost: false}, sort = {key: 'start_date', dir: -1};   // pic null = not chosen yet; mine = only the deals this PIC has to handle, short = only those that sell too little, lost = only those without their badge or coupon
let sales = null, salesError = '', salesRun = 0, salesFor = '', seenActual = new WeakMap(), seenRise = new WeakMap(), seenResult = new WeakMap(), seenDay = '';   // what the deals sold (DealActual.read); the deals it was asked for last; the comparisons and results worked out so far, on that US day
let amz = null, amzError = '', amzRun = 0, amzFor = '', seenAmz = new WeakMap(), seenAmzDay = '';   // the same for what Amazon shows (DealAmazon.read)
let view = 'table', calMonth = '', vmEvents = null; let cm3All = false, calShut = false; try { calShut = localStorage.getItem('dp-cal') === 'shut'; } catch(e){} const opened = new Set();   // the plan (calendar and table) or the forecast; the month of the calendar; event of a VM deal by month and SKU, null = not read; every deal in the CM3 chart, or the first ones; the PLs that show their SKUs
let oldPlan = null, oldError = '', oldRun = 0, oldMissing = false;   // the old plan; its own filters, so that it opens with every row and the plan keeps those chosen for it
let oldSales = null, oldSalesError = '', oldSalesRun = 0, oldSalesFor = null, noPeak = false;   // of "Dự báo đúng tới đâu": what the old deals sold, the plan and day it was asked for; without the deals of November and December
const OF = {month: '', pl: '', pic: '', type: '', status: '', q: ''}, oldSort = {key: 'row_no', dir: 1};
const lead = () => !!window.ttIsLead && ttIsLead(), mine = () => window.ttMyPic ? ttMyPic() : '';
const skuOf = d => skus.get(d.sku) || {}, ownSku = s => lead() || (!!mine() && !!s && s.pic === mine()), canEdit = d => !d.removed_at && ownSku(skus.get(d.sku));
const canAdd = () => lead() || !!mine();
const eventOf = id => events.find(e => e.id === id), eventName = d => d.event_id === null ? '' : (eventOf(d.event_id) || {}).name || d.event_name || '';
const shown = d => live.get(d.id) || d;
// the picture of the product on Amazon (keepa_products, as in Market); a frame with an icon as long as there is none
let images = new Map(), products = new Map();   // products: ASIN → its row of keepa_products, for the card on hover
const NO_PIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9"/></svg>';
const pic = (d, cls = '') => { const f = images.get(d.asin || skuOf(d).asin); const a = d.asin || skuOf(d).asin; return `<span class="dp-pic ${cls}"${a ? ` data-pid="${esc(a)}"` : ''}>${NO_PIC}${f ? `<img src="https://m.media-amazon.com/images/I/${encodeURIComponent(String(f).replace(/\.[a-z]+$/i, ''))}._SL200_.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`; };
async function loadImages(me){
  const asins = [...new Set([...skus.values(), ...deals, ...locked].map(x => x.asin).filter(Boolean))];
  let rows; try { rows = asins.length ? await V2.h.selectAll('keepa_products', q => q.in('asin', asins), 'asin,image,title,brand,buybox,new,rating,reviews,monthly_sold') : []; } catch(e){ console.warn('keepa_products', e); return; }   // the page does without
  if(me !== run) return;
  products = new Map(rows.map(k => [k.asin, k])); images = new Map(rows.filter(k => k.image).map(k => [k.asin, k.image])); if(images.size) drawTable();
}
const handle = d => !!mine() && skuOf(d).pic === mine() && R.toHandle(d);

// the accepted VM deals, and those that run in a locked month: no Vendor Central deal on their days (the database refuses it too, deal_vs_vm in supabase_vm_quote.sql)
const readLocked = () => fetchAllRows(o => sb.from('vm_deal_asins').select(VmLocked.COLS, o).in('final', ['run', 'wait']).order('month').order('asin')).catch(e => { if(missingSchema(e)) return []; throw e; });
const readVm = () => fetchAllRows(o => sb.from('vm_deal_asins').select('month,asin,sku,final,start_date,end_date,numbers', o).or('status.eq.accepted,final.eq.run').order('month').order('asin')).then(list => list.filter(d => !d.final || d.final === 'run')).catch(e => { if(missingSchema(e)) return []; throw e; });
async function readPlan(){
  const all = (table, cols) => fetchAllRows(o => sb.from(table).select(cols, o).order('id'));
  const [d, e, v, k] = await Promise.all([all('deal_plan', DEAL_COLS), all('deal_events', EP.COLS), readVm(), readLocked()]);
  return {d, e, v, k};
}
// what was read becomes the plan on screen, all at once. A row changed on this page while the plan was read is newer than what was read
function use({d, e, v, k}){
  vmDeals = v; locked = k;
  const had = new Map((deals || []).map(x => [x.id, x]));
  deals = d.map(x => { const h = had.get(x.id); return h && h.version > x.version ? h : x; }); events = EP.sort(e);
  live.forEach((v, id) => { const x = deals.find(q => q.id === id); if(!x || x.version !== v.version) live.delete(id); });
}
// Nothing can be opened from a table that is being read again: its rows may be old
const lock = on => { $('dpReload').disabled = $('dpTable').inert = $('dpCal').inert = on; ['dpAdd', 'dpEvents'].forEach(id => { if($(id)) $(id).disabled = on || !deals; }); };
// false = it could not be read
async function load(){
  const me = ++run;
  lock(true); lateError = '';
  salesFor = amzFor = ''; oldSalesFor = null; loadBudget(); loadOld(); loadFactors();
  try {
    const [plan, s, c] = await Promise.all([readPlan(), fetchAllRows(o => sb.from('skus').select('sku,asin,product_name,main_pl,sub_pl,pic,channel,lifecycle', o).order('sku')), V2.dealCalc()]);
    if(me !== run) return true;
    live = new Map(); vmLate = new Map(); vmNums = vmReading = null; use(plan); skus = new Map(s.map(x => [x.sku, {...x, hidden: isInactiveSku(x)}])); DC = c;
    if(F.pic === null) F.pic = mine() && deals.some(d => skuOf(d).pic === mine()) ? mine() : '';   // a PIC opens the tab on their own deals
    draw();
    fillAll(me); loadVmBudget(me); fillLocked(me); loadImages(me);
    return true;
  } catch(e){
    if(me !== run) return true;
    console.error(e); deals = null; $('dpTodo').innerHTML = $('dpPhases').innerHTML = $('dpOwes').innerHTML = ''; drawBudget();
    $('dpCalCard').hidden = true; $('dpTable').innerHTML = notice(missingSchema(e) ? 'Chưa có bảng: chạy <b>supabase_deal_plan.sql</b> trong SQL Editor.' : `Chưa đọc được kế hoạch deal: ${reason(e)} Bấm Tải lại để thử lại.`);
    return false;
  } finally { if(me === run) lock(false); }
}
async function loadVmBudget(me){
  let list = null;
  const events = readVmEvents().catch(e => { console.error(e); return null; });
  try { VmBudget.forget(); list = await VmBudget.vm(DC); } catch(e){ console.error(e); }
  const ev = await events;
  if(me !== run) return;
  vmBudget = list || []; vmError = !list; vmEvents = ev;
  draw();
}
// A VM deal locked without cost, and the SKU has it now: everybody sees the CM3, the page of a leader or manager stores it. Never fails
async function fillLocked(me){
  if(!locked.some(d => d.final === 'run' && d.cm3 === null)) return;
  let saved = false;
  try {
    const found = await VmLocked.fillLate(!lead() ? null : async (m, items) => {
      if(me !== run || saving) return;
      saving = true;   // no form opens on a version that is about to be an old one
      let r;
      try { r = await sb.rpc('fill_vm_final', {p_month: m, p_items: items}).abortSignal(AbortSignal.timeout(SAVE_WAIT)); } catch(e){ r = {error: e}; }
      saving = false;
      if(r.error) console.error(r.error); else saved = true;
    });
    if(me !== run || !found.size) return;
    const now = saved ? await readLocked() : locked;
    if(me !== run) return;
    vmLate = found; locked = now; draw();
  } catch(e){ console.error(e); }
}
async function readVmEvents(){
  try { return new Map((await fetchAllRows(o => sb.from('vm_list_items').select('month,sku,event_id', o).not('event_id', 'is', null).order('month').order('sku'))).map(i => [i.month.slice(0, 7) + i.sku, i.event_id])); }
  catch(e){ if(missingSchema(e)) return new Map(); throw e; }
}
// Deals saved without cost or without a selling price: everybody sees the numbers that can be worked out by now, and the page of
// somebody who may change the deal stores them. Never fails: a deal whose data cannot be read stays as it is stored.
async function fillAll(me, only){   // only = the id of one deal
  const bySku = new Map();
  deals.forEach(d => { if(!d.removed_at && R.lacks(d) && (!only || d.id === only)) bySku.set(d.sku, [...(bySku.get(d.sku) || []), d]); });
  const queue = [...bySku]; let failed = 0;
  const work = async () => { for(let next; me === run && (next = queue.shift());){
    let facts;
    try { facts = await DC.load(next[0]); } catch(e){ console.error(e); failed += next[1].length; continue; }
    for(const {id} of next[1]){
      if(me !== run) return;
      const d = deals.find(x => x.id === id);   // as it is by now
      if(!d || d.removed_at || !R.lacks(d)) continue;
      const f = R.fill(d, facts, DC, V3.cm3Calc);
      if(f.more && editing === d.id) late = true;   // stored when the form closes: it would make the version in the form an old one
      else if(f.more && canEdit(d)){
        const call = sb.rpc('fill_deal_numbers', {p_id: d.id, p_version: d.version, p_numbers: nums(f.row)}).abortSignal(AbortSignal.timeout(SAVE_WAIT)).then(r => r, e => ({error: e}));
        storing.set(d.id, call);
        const {data, error} = await call;
        storing.delete(d.id);
        if(!error){ if(deals) put(data); continue; }   // also when the plan is being read again: that may have read the row before this
        console.error(error);   // changed by somebody else meanwhile, or no answer: only shown, stored the next time the page opens
      }
      if(me === run && (deals.find(x => x.id === d.id) || {}).version === d.version) live.set(d.id, f.row);   // read again meanwhile and newer: that one stays
    }
  } };
  await Promise.all([1, 2, 3, 4].map(work));
  if(me !== run) return;
  if(!only) lateError = ''; if(failed) lateError = `Chưa đọc được giá bán, cost hoặc hệ số uplift để tính lại ${failed} deal đang thiếu số. Bấm Tải lại để thử lại.`;
  if(bySku.size) draw();
}
const nums = d => Object.fromEntries(NUMS.map(f => [f, d[f]]));
function put(row){ const i = deals.findIndex(d => d.id === row.id); if(i < 0) deals.push(row); else deals[i] = row; live.delete(row.id); }

// ---------------- table ----------------
// The VM deals of the locked months. Not in `deals`: the budget takes them from vmBudget, so each is there once
const lockedTerm = d => ({...VQ.term([d], [], new Map(), skus)[0], month: d.month}), lockedRows = () => locked.filter(d => d.final === 'run').map(d => R.vmRow(lockedTerm(d), d.cm3 === null ? vmLate.get(VmLocked.keyOf(d)) : null));
let rowsOf = {};   // the rows made last and what they were made of: a row stays the same one, so its comparison is worked out once
const lockedDeals = () => { if(rowsOf.locked !== locked || rowsOf.late !== vmLate || rowsOf.skus !== skus) rowsOf = {locked, late: vmLate, skus, rows: lockedRows()}; return rowsOf.rows; };
const everyDeal = () => [...deals.map(shown), ...lockedDeals()];
const vmButton = (what, t, label, pri) => `<button type="button" class="btn small${pri ? ' primary' : ''}" data-vm="${what}" data-vmid="${esc(R.vmId(t.month, t.asin))}" aria-label="${label} VM deal của SKU ${esc(t.sku)}">${label}</button>`;
const actualButton = d => sold(d) || seen(d) ? `<button type="button" class="btn small" data-actual="${esc(d.id)}" aria-label="Số thật từng ngày của deal ${esc(d.type)}, SKU ${esc(d.sku)}">Số thật</button>` : '';
const vmActs = (t, d) => `<span class="dp-act">${lead() && t.needsReason ? vmButton('explain', t, 'Ghi lý do', 1) : ''}${lead() ? vmButton('edit', t, 'Sửa') : ''}${vmButton('open', t, 'Xem')}${actualButton(d)}</span>`;
// key, header, number?, cell, what it sorts by (the column of the deal when left out)
const COLS = [
  ['sku', 'SKU', 0, d => `<b>${esc(d.sku)}</b>${V2.trendButton(d.sku)}`],
  ['', '', 0, d => d.vm ? vmActs(d.locked, d) : `<span class="dp-act">${canEdit(d) ? `<button type="button" class="btn small" data-edit="${d.id}" aria-label="Sửa deal ${esc(d.type)} của SKU ${esc(d.sku)}">Sửa</button>` : ''}<button type="button" class="btn small" data-log="${d.id}" aria-label="Lịch sử deal ${esc(d.type)} của SKU ${esc(d.sku)}">Lịch sử</button>${actualButton(d)}${d.request_at && canEdit(d) ? `<button type="button" class="btn small" data-settle="${d.id}" aria-label="Đánh dấu đã xử lý yêu cầu ở deal ${esc(d.type)} của SKU ${esc(d.sku)}">Đã xử lý</button>` : ''}${lead() && R.runs(d) ? ((t => `<button type="button" class="btn small" data-say="${d.id}" aria-label="${t} deal ${esc(d.type)} của SKU ${esc(d.sku)}">${t}</button>`)(R.started(d, R.today(new Date())) ? 'Yêu cầu' : 'Trả về')) : ''}</span>`],
  ['label', 'Nhãn', 0, d => tableBadges(d) + saidHtml(d) || '—', d => allLabels(d).join(' ')],
  ['ran', 'Đã chạy', 0, d => ranHtml(d), d => or0(sold(d), a => a.ran / a.total)], ['sold', 'Unit bán thật', 1, d => soldHtml(d), d => or0(sold(d), a => a.units)],
  ['up_units', 'Uplift unit', 1, d => upHtml(d, 'units'), d => or0(rise(d), u => u.units)], ['up_gv', 'Uplift GV', 1, d => upHtml(d, 'gv'), d => or0(rise(d), u => u.gv)], ['up_cr', 'Uplift CR', 1, d => upHtml(d, 'cr'), d => or0(rise(d), u => u.cr)],
  ['cm3_real', 'CM3 thật / dự kiến', 1, d => cm3RealHtml(d), d => or0(result(d), r => r.cm3)],
  ['amazon', 'Trên Amazon', 0, d => amazonHtml(d), d => (l => l ? [l.badge, l.coupon].filter(Boolean).join(' ') : null)((amazon(d) || {}).last)],
  ['gmv_real', 'GMV thật', 1, d => sold(d) ? money(sold(d).gmv, 0) : waiting(d), d => or0(sold(d), a => a.gmv)], ['promo_real', 'Promo đã chi / dự kiến', 1, d => promoHtml(d), d => or0(sold(d), a => d.vm ? a.vm : a.promo)],
  ['asin', 'ASIN', 0, d => esc(d.asin || skuOf(d).asin) || '—', d => d.asin || skuOf(d).asin || ''],
  ['name', 'Tên sản phẩm', 0, d => `<div class="name-cell" title="${esc(skuOf(d).product_name)}">${esc(skuOf(d).product_name) || '—'}</div>`, d => skuOf(d).product_name || ''],
  ['pic', 'PIC', 0, d => esc(skuOf(d).pic) || '—', d => skuOf(d).pic || ''], ['pl', 'Main PL', 0, d => esc(skuOf(d).main_pl) || '—', d => skuOf(d).main_pl || ''],
  ['type', 'Loại deal', 0, d => esc(d.type)], ['event', 'Event', 0, d => esc(eventName(d)) || '—', eventName],
  ['start_date', 'Ngày chạy', 0, d => span(d)], ['days', 'Số ngày', 1, d => d.days],
  ['price', 'Giá deal', 1, d => money(d.price)], ['funding', 'Funding mỗi unit', 1, d => `${money(d.funding)}<small> ${pct(d.funding / d.price)}</small>`],
  ['cm3_deal', 'CM3 tại giá deal', 1, d => cm3(d.cm3_deal, d.price)], ['cm3_normal', 'CM3 thường', 1, d => cm3(d.cm3_normal, d.normal_price)], ['off', '% giảm giá', 1, off, d => d.price_now === null ? null : 1 - d.price / d.price_now],
  ['uplift_discount', 'Uplift giảm giá', 1, d => or(d.uplift_discount, times)], ['uplift_type', 'Uplift ngoài giảm giá', 1, d => or(d.uplift_type, times)],
  ['units', 'Unit dự kiến', 1, d => or(d.units, int)], ['gmv', 'GMV dự kiến', 1, d => or(d.gmv, v => money(v, 0))], ['cost', 'Chi phí dự kiến', 1, d => or(d.cost, v => money(v))], ['max_funding', 'Funding tối đa', 1, d => or(d.max_funding, v => money(v))],
  ['status', 'Trạng thái', 0, d => esc(d.status), d => R.STATUSES.indexOf(d.status)], ['promo_link', 'Link promo', 0, linkHtml], ['promo_code', 'Mã promotion', 0, d => esc(d.promo_code) || '—'],
  ['note', 'Ghi chú', 0, d => text(d.note)], ['reason', 'Lý do', 0, d => text(d.reason)]];
const NONE = '-', MORE = ['type', 'event', 'status', 'label'];   // blank, in a filter; the filters behind "Bộ lọc khác"
const FILTERS = [['month', 'dpMonth', 'Tháng', R.month, my], ['pl', 'dpPl', 'Main PL', d => skuOf(d).main_pl || NONE], ['pic', 'dpPic', 'PIC', d => skuOf(d).pic || NONE], ['type', 'dpType', 'Loại deal', d => d.type],
  ['event', 'dpEvent', 'Event', d => eventName(d) || NONE, v => v === NONE ? 'Không có event' : v], ['status', 'dpStatus', 'Trạng thái', d => d.status], ['label', 'dpLabel', 'Nhãn', null, v => v === NONE ? 'Không có nhãn' : v]];
// key, header, number?, cell: the columns of the old plan (keys as in tools/deal_plan_old.py). One without a value in any row is left out.
// <key>_url = the link the cell had in the file. A cell can hold something else than its column says ("#VALUE!" in the file): that is shown as it is
const asNum = f => v => typeof v === 'number' ? f(v) : esc(v), asDay = v => /^\d{4}-\d\d-\d\d$/.test(v) ? dmy(v) : esc(v), dec2 = v => v.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const asLink = (url, html) => /^https?:\/\//i.test(url || '') ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${html}</a>` : html;
const usd = asNum(v => money(v)), usd0 = asNum(v => money(v, 0)), count = asNum(int);
const OLD_COLS = [['sku', 'SKU', 0, v => `<b>${esc(v)}</b>`], ['row_no', 'Dòng trong file', 1, String], ['asin', 'ASIN', 0, esc], ['name', 'Tên sản phẩm', 0, v => `<div class="name-cell" title="${esc(v)}">${esc(v)}</div>`], ['pic', 'PIC', 0, esc], ['pl', 'Main PL', 0, esc],
  ['lifecycle', 'Lifecycle', 0, esc], ['channel', 'Kênh', 0, esc], ['type', 'Loại deal', 0, esc], ['start_date', 'Ngày bắt đầu', 0, asDay], ['end_date', 'Ngày kết thúc', 0, asDay], ['days', 'Số ngày', 1, count],
  ['price', 'Giá deal', 1, usd], ['price_now', 'Giá đang bán', 1, usd], ['funding', 'Funding mỗi unit', 1, usd], ['funding_pct', '% funding', 1, asNum(pct)], ['funding_kind', 'Kiểu nhập funding', 0, esc], ['funding_input', 'Funding đã nhập', 1, asNum(v => v.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 4}))],
  ['units_per_day', 'Unit bán mỗi ngày', 1, asNum(dec2)], ['uplift_discount', 'Uplift giảm giá', 1, asNum(times)], ['uplift_type', 'Uplift ngoài giảm giá', 1, asNum(times)], ['units', 'Unit dự kiến', 1, count], ['gmv', 'GMV dự kiến', 1, usd0], ['cost', 'Chi phí dự kiến', 1, usd],
  ['budget', 'Ngân sách', 1, usd0], ['budget_left', 'Ngân sách còn lại', 1, usd0], ['inv_y4a', 'Tồn Y4A', 1, count], ['inv_amz', 'Tồn AMZ', 1, count],
  ['status', 'Trạng thái', 0, esc], ['promo', 'Link promo', 0, esc], ['note', 'Ghi chú', 0, (v, d) => `<div class="dp-text">${d.note_url ? esc(v) : asLink(v, esc(v))}</div>`]];
const OLD_FILTERS = {month: d => /^\d{4}-\d\d-/.test(d.start_date) ? d.start_date.slice(0, 7) : NONE, pl: d => d.pl || NONE, pic: d => d.pic || NONE, type: d => d.type || NONE, status: d => d.status || NONE};
const oldHit = d => Object.entries(OLD_FILTERS).every(([k, v]) => !OF[k] || v(d) === OF[k]) && (!OF.q || [d.sku, d.asin, d.name].join(' ').toLowerCase().includes(OF.q.trim().toLowerCase()))
  && matchGS({sku: d.sku, asin: d.asin, productName: d.name, mainPL: d.pl || 'Unclassified', subPL: skuOf(d).sub_pl || 'Unclassified', pic: d.pic || 'Unassigned'});
const valuesOf = (key, d) => key === 'label' ? (l => l.length ? l.map(R.labelKind) : [NONE])(allLabels(d)) : [FILTERS.find(f => f[0] === key)[3](d)];
const typed = d => !F.q || [d.sku, d.asin || skuOf(d).asin, skuOf(d).product_name].join(' ').toLowerCase().includes(F.q.trim().toLowerCase());
const passes = (d, cal) => FILTERS.every(([k]) => !F[k] || (cal && k === 'month') || valuesOf(k, d).includes(F[k])) && typed(d)
  && (!F.mine || handle(d)) && (!F.lost || lost(d));
// the quick search of the top bar
const quick = d => (s => matchGS({sku: d.sku, asin: s.asin, productName: s.product_name, mainPL: s.main_pl || 'Unclassified', subPL: s.sub_pl || 'Unclassified', pic: s.pic || 'Unassigned'}))(skuOf(d)), found = d => F.mine || F.lost || quick(d);
// the filters "Dự báo đúng tới đâu" has, for the error of the months: the others are not on screen there and count for nothing
const FC_FILTERS = ['pl', 'pic', 'type'], inError = d => FC_FILTERS.every(k => !F[k] || valuesOf(k, d).includes(F[k])) && typed(d) && quick(d);
function draw(){
  if(!deals) return;
  if(F.mine && !deals.some(handle)) F.mine = false;   // all handled
  if(F.lost && !everyDeal().some(lost)) F.lost = false;
  drawFilters(); drawTodo(); drawBudget(); drawTable();
}
// the filters of what is on screen: the plan, or the old plan with its own choices and without the two it has no column for
const inFc = () => view === 'forecast', inOld = () => view === 'table' && group === 'old', chosen = () => inOld() ? OF : F;
function drawFilters(){
  const rows = inOld() ? oldPlan || [] : [...deals.map(shown), ...vmOnCalendar()], F = chosen(), values = inOld() ? (k, d) => [OLD_FILTERS[k](d)] : valuesOf;
  if($('dpQ').value !== F.q) $('dpQ').value = F.q;
  FILTERS.forEach(([k, id, , , label]) => {
    const off = inOld() ? !OLD_FILTERS[k] : inFc() && !FC_FILTERS.includes(k);
    $(id).closest('.fld').style.display = off ? 'none' : '';
    if(off) return;
    const list = [...new Set(rows.flatMap(d => values(k, d)))].sort((a, b) => (a === NONE) - (b === NONE) || a.localeCompare(b, 'vi'));
    if(k === 'status') list.sort((a, b) => (a === NONE) - (b === NONE) || R.STATUSES.indexOf(a) - R.STATUSES.indexOf(b));
    if(F[k] && !list.includes(F[k])) list.push(F[k]);   // the chosen one stays
    const html = '<option value="">Tất cả</option>' + list.map(v => `<option value="${esc(v)}"${v === F[k] ? ' selected' : ''}>${esc(v === NONE && (!label || k === 'month') ? 'Chưa có' : label ? label(v) : v)}</option>`).join('');
    if($(id).was !== html) $(id).innerHTML = $(id).was = html;   // one that is open stays open
    $(id).value = F[k];
  });
  drawClear();
}
// a filter of the plan is on; month = that of the table and the PIC's own deals, which the tab opens on, count too
const filtered = month => !!(F.q || F.phase || F.mine || F.lost) || FILTERS.some(([k]) => F[k] && (month || (k !== 'month' && !(k === 'pic' && F.pic === mine()))));
// how many of the folded filters are on, and the button that clears every filter of what is on screen
function drawClear(){
  const c = chosen(), n = MORE.filter(k => c[k] && $(FILTERS.find(f => f[0] === k)[1]).closest('.fld').style.display !== 'none').length, any = c === F ? filtered(true) : !!c.q || FILTERS.some(([k]) => c[k]);
  $('dpMoreBtn').innerHTML = `Bộ lọc khác${n ? ` <b class="dp-count">${n}</b>` : ''}`; $('dpClear').hidden = !any;
}
const clearFilters = () => { FILTERS.forEach(([k, id]) => { F[k] = $(id).value = ''; }); F.q = $('dpQ').value = F.phase = ''; };
// The tile of what needs a look: what a leader wants of this PIC, deals without their badge or coupon. Each count is a filter
function drawTodo(){
  const every = everyDeal(), list = deals.filter(handle), back = list.filter(d => d.returned_at).length, ask = list.filter(d => d.request_at).length, gone = every.filter(lost).length;
  const n = new Set([...list.map(d => d.id), ...every.filter(lost).map(d => d.id)]).size, day = R.today(new Date()), reading = !amz && !amzError && every.some(d => A.tracked(d, day));
  const chip = (k, count, label, tip) => !count ? '' : `<button type="button" class="dp-chip" data-${k} aria-pressed="${F[k]}" title="${tip}">${count} ${label}</button>`;
  $('dpTodo').className = 'dp-tile' + (n ? ' warn' : '');
  $('dpTodo').innerHTML = `<span class="dp-t">Cần xem lại</span><b class="dp-n">${reading && !n ? '…' : n}</b><span class="dp-chips">${chip('mine', list.length, back && ask ? 'leader trả về hoặc yêu cầu' : back ? 'leader trả về' : 'có yêu cầu', 'Deal leader trả về hoặc yêu cầu bạn xử lý')}${chip('lost', gone, 'mất badge, coupon', 'Hai lần đọc gần nhất không thấy trên Amazon')}${n ? '' : reading ? 'đang đọc Amazon' : amzError ? 'chưa đọc được badge' : 'không có deal nào'}</span>`;
  const owes = lead() ? locked.filter(d => d.final === 'run' && d.needs_reason) : [];
  $('dpOwes').innerHTML = owes.length ? notice(`<b>${owes.length} VM deal đã khóa có CM3 âm, chưa có lý do</b>. Deal vẫn chạy, ghi lý do cho từng deal: ${owes.map(d => `${esc(d.sku)} (${my(d.month)}) ${vmButton('explain', d, 'Ghi lý do')}`).join(' ')}`) : '';
}

// ---------------- what the deals really sold ----------------
// the comparison of a deal as shown in the table; null = nothing to show, undefined = not read yet
function actual(row){
  const d = shown(row), day = R.today(new Date());
  if(!sales) return A.tracked(d, day) ? undefined : null;
  if(day !== seenDay){ seenDay = day; seenActual = new WeakMap(); seenRise = new WeakMap(); seenResult = new WeakMap(); }
  if(!seenActual.has(d)) seenActual.set(d, A.compute(d, sales, day));
  return seenActual.get(d);
}
const or0 = (a, f) => a ? f(a) : null, sold = d => { const a = actual(d); return a && a.state !== 'none' ? a : null; };
// its uplift against BAU, also while it runs; null = no day with sales yet, or nothing to show
function rise(row){
  const d = shown(row), a = actual(row);
  if(!a) return null;
  if(!seenRise.has(d)) seenRise.set(d, A.uplift(d, a, sales));
  return seenRise.get(d);
}
// what a finished deal brought; null = not done yet, or nothing to show
function result(row){
  const d = shown(row), a = actual(row);
  if(!a) return null;
  if(!seenResult.has(d)) seenResult.set(d, A.result(d, a, sales, skuOf(d).channel, DC, V3.cm3Calc));
  return seenResult.get(d);
}
// deals to look at first: a PIC sees their own, a leader or manager those of the team
const toWatch = d => lead() || (!!mine() && skuOf(d).pic === mine()), lost = d => { const z = amazon(d); return !!z && !!z.label && toWatch(d); };
// Asks for the sales when they are not those of the deals on screen: after the plan was read, and after a deal got other days
async function loadSales(){
  const day = R.today(new Date()), list = everyDeal().filter(d => A.tracked(d, day)), want = day + [...new Set(list.map(A.key))].sort().join();
  if(want === salesFor) return;   // read, on its way, or failed: Tải lại asks again
  salesFor = want;
  const me = ++salesRun;
  let r;
  try { r = await sb.rpc('deal_sales', {p_deals: A.ask(list)}).abortSignal(AbortSignal.timeout(SAVE_WAIT)); } catch(e){ r = {error: e}; }
  if(me !== salesRun) return;
  if(!r.error && !r.data.costs) r = {error: {code: 'PGRST202'}};   // deal_sales() of before the results: the file has to run again
  if(r.error) console.error(r.error);
  sales = r.error ? null : A.read(r.data, list); seenActual = new WeakMap(); seenRise = new WeakMap(); seenResult = new WeakMap();
  salesError = !r.error ? '' : missingSchema(r.error) ? 'Chưa có số bán thật của deal: chạy <b>supabase_deal_actual.sql</b> trong SQL Editor.' : `Chưa đọc được số bán thật nên chưa có uplift và chưa biết deal nào lời hay lỗ: ${reason(r.error)} Bấm Tải lại để thử lại.`;
  draw();
}
// ---------------- what Amazon shows ----------------
const asinOf = d => d.asin || skuOf(d).asin || '';
// what is known of a deal; null = nothing to show, undefined = not read yet, or it could not be read
function amazon(row){
  const d = shown(row), day = R.today(new Date());
  if(!amz) return A.tracked(d, day) ? undefined : null;
  if(day !== seenAmzDay){ seenAmzDay = day; seenAmz = new WeakMap(); }
  if(!seenAmz.has(d)) seenAmz.set(d, Z.view(d, asinOf(d), amz, day));
  return seenAmz.get(d);
}
const seen = d => { const z = amazon(d); return !!z && z.days.some(x => x.any); };
async function loadAmazon(){
  const day = R.today(new Date()), list = everyDeal().filter(d => A.tracked(d, day)), ask = Z.ask(list, asinOf), want = day + [...new Set(ask.map(x => Object.values(x).join(' ')))].sort().join();
  if(want === amzFor) return;
  amzFor = want;
  const me = ++amzRun;
  let r;
  try { r = await sb.rpc('deal_amazon', {p_deals: ask}).abortSignal(AbortSignal.timeout(SAVE_WAIT)); } catch(e){ r = {error: e}; }
  if(me !== amzRun) return;
  if(r.error) console.error(r.error);
  amz = r.error ? null : Z.read(r.data); seenAmz = new WeakMap();
  amzError = !r.error ? '' : missingSchema(r.error) ? 'Chưa có badge, coupon và giá trên Amazon: chạy <b>supabase_deal_amazon.sql</b> trong SQL Editor.' : `Chưa đọc được badge, coupon và giá trên Amazon nên chưa biết deal nào đang mất: ${reason(r.error)} Bấm Tải lại để thử lại.`;
  draw();
}
const usTime = new Intl.DateTimeFormat('en-GB', {timeZone: 'America/Los_Angeles', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
const readAt = at => usTime.format(new Date(at)).replace(',', '');
const thing = (what, v) => v === null ? '' : v ? `${what}: <b>${esc(v)}</b>` : `Không có ${what.toLowerCase()}`;
function amazonHtml(d){
  const z = amazon(d), l = z && z.last;
  if(!z) return z === undefined && !amzError ? '<small>Đang tải…</small>' : '—';
  if(!l) return z.none;
  return `<div class="dp-real">${[l.badge === null ? Z.UNREAD : thing('Badge', l.badge), thing('Coupon', l.coupon), l.price === null ? 'Không có giá Buy Box' : `<b>${money(l.price)}</b> / giá deal ${money(d.price)}`].filter(Boolean).map(t => `<div>${t}</div>`).join('')}<small>đọc ${readAt(l.at)}, giờ US Pacific</small></div>`;
}
const rank = v => '#' + int(v), bsrOf = (item, label, x, what) => item(label, x.bsr === null ? 'chưa có số' : rank(x.bsr), x.bsr === null ? '' : `trung bình ${what}, có BSR ${x.days}/${x.of} ngày`);
// BSR of a deal, before and in it; what stands there when Amazon could not be read
const bsrHtml = (d, item) => { const z = amazon(d); return !z ? item('BSR', amzError ? 'chưa đọc được' : 'đang tải…') : bsrOf(item, 'BSR trước deal', z.before, `${A.BEFORE} ngày trước`) + bsrOf(item, 'BSR trong deal', z.during, 'các ngày deal chạy'); };
// the days of a deal: what was sold (a = null: no sales yet) and what Amazon showed. The reads can go on after the last day with sales
function daysHtml(d, a){
  const z = amazon(d), sales = a ? a.days : [], on = new Map((z ? z.days : []).map(x => [x.date, x])), days = [...sales, ...[...on.values()].filter(x => x.any && !sales.some(s => s.date === x.date)).map(x => ({date: x.date, later: true}))];
  const has = (v, f) => v === null || v === undefined ? '—' : v === '' ? 'Không có' : f(v), num = t => `<td class="num">${t}</td>`;
  const amount = (x, v) => num(x.later || (x.missing && !v) ? '—' : or(v, y => money(y)));
  return `<div class="tablewrap dp-wrap"><table><thead><tr><th>Ngày</th>${a ? `<th class="num">Bán thật</th><th class="num">GV</th><th class="num">CR</th><th class="num">GMV</th>${d.vm ? '<th class="num">Chi phí VM</th>' : ''}<th class="num">${d.vm ? 'Cả promo' : 'Promo đã chi'}</th>` : ''}<th class="num">Giá đang bán</th><th>Badge</th><th>Coupon</th><th class="num">BSR</th>${a ? '<th class="num">NMV</th>' : ''}</tr></thead><tbody>${days.map(x => { const m = on.get(x.date) || {};
    return `<tr><td>${dmy(x.date)}</td>${a ? `<td class="num${x.missing ? ' dp-bad' : ''}">${x.later ? '—' : x.missing ? 'thiếu số' : int(x.units)}</td>${num(x.gv > 0 ? int(x.gv) : '—')}${num(x.gv > 0 ? pct(Math.max(0, x.units) / x.gv) : '—')}${amount(x, x.gmv)}${d.vm ? amount(x, x.vm) : ''}${amount(x, x.promo)}` : ''}${num(has(m.price, v => money(v)))}<td${m.badge === '' && Z.expects(d) === 'badge' ? ' class="dp-bad"' : ''}>${m.unread && m.badge === null ? Z.UNREAD : has(m.badge, esc)}</td><td${m.coupon === '' && Z.expects(d) === 'coupon' ? ' class="dp-bad"' : ''}>${has(m.coupon, esc)}</td>${num(has(m.bsr, rank))}${a ? amount(x, x.nmv) : ''}</tr>`; }).join('')}
      ${a ? `<tr><td><b>Tổng</b></td><td class="num"><b>${int(a.units)}</b></td>${(n => `<td class="num"><b>${n.gv ? int(n.gv) : '—'}</b></td><td class="num"><b>${or(n.cr, pct)}</b></td>`)(rise(d).now)}<td class="num"><b>${money(a.gmv)}</b></td>${d.vm ? `<td class="num"><b>${money(a.vm)}</b></td>` : ''}<td class="num"><b>${money(a.promo)}</b></td><td colspan="4"></td><td class="num"><b>${or(a.nmv, v => money(v))}</b></td></tr>` : ''}</tbody></table></div>`;
}
const lostHtml = d => { const z = amazon(d); return z && z.label ? notice(`<b>${z.label}</b>: hai lần đọc gần nhất không thấy trên Amazon. Kiểm tra trên Vendor Central.`) : ''; };
const waiting = d => actual(d) === undefined && !salesError ? '<small>Đang tải…</small>' : '—';
const dayList = list => list.map(d => dmy(d).slice(0, 5)).join(', ');
const sharedHtml = d => { const list = sales ? A.shared(d, everyDeal(), sales, R.today(new Date())) : []; return list.length ? `Số thật đang tính chung với ${list.map(x => `${esc(x.type)} ${span(x)}`).join(', ')}` : ''; };
function ranHtml(d){
  const a = actual(d);
  if(!a) return waiting(d);
  const also = sharedHtml(d);
  return `<div class="dp-real">${a.state === 'none' ? A.NO_SALES : `<div>${a.left ? `${a.ran} ngày, còn ${a.left}` : `${a.ran} ngày, đã xong`}</div>`}${a.missing.length ? `<div class="dp-bad">thiếu số ngày ${dayList(a.missing)}</div>` : ''}${also ? `<small>${also}</small>` : ''}</div>`;
}
function soldHtml(d){
  const a = sold(d);
  return a ? `<b>${int(a.units)}</b>` : waiting(d);
}
function promoHtml(d){
  const a = sold(d);
  if(!a) return waiting(d);
  return `<b>${money(d.vm ? a.vm : a.promo)}</b> / ${or(d.cost, v => money(v))}${a.used === null ? '' : `<small> ${pct(a.used)}</small>`}${a.over ? `<div class="dp-bad">vượt ${money(a.over)}</div>` : ''}${d.vm ? `<div class="dp-real"><small>${a.promo > a.vm ? `funding VM, cả promo ${money(a.promo)}` : 'funding VM'}</small></div>` : ''}`;
}
// ---------------- what a finished deal brought ----------------
const LATER = 'Có khi deal xong';
const up = v => '×' + (v + 1e-9).toFixed(2), gain = v => `${v < 0 ? 'Lỗ' : 'Lời'} ${money(Math.abs(v))}`, first = t => t[0].toUpperCase() + t.slice(1);
const notYet = d => actual(d) === undefined ? waiting(d) : R.runs(d) ? `<small>${LATER}</small>` : '—';
const plannedCm3 = d => d.cm3_deal === null ? 'chưa có' : money(d.cm3_deal), wasted = a => `Đã tốn ${money(a.ads)} Ads và ${money(a.promo)} promo`;
const UPS = [['units', 'Unit'], ['gv', 'GV'], ['cr', 'CR']], ups = u => u ? UPS.map(([k, label]) => [k, label, u[k]]).filter(x => x[2] !== null) : [];
// a number of BAU and of the deal, as text: units and glance views a day, CR in %
const ofDay = (t, k) => k === 'cr' ? or(t.cr, pct) : or(k === 'gv' ? t.gvPerDay : t.perDay, v => v < 100 ? v.toFixed(1) : int(v)), fromTo = (u, k) => `BAU ${ofDay(u.bau, k)} → ${ofDay(u.now, k)}${k === 'cr' ? '' : ' mỗi ngày'}`;
const noUp = (u, k) => k === 'units' || !u.bau.days ? first(u.why) : 'Chưa có glance views';
function upHtml(d, k){
  const u = rise(d);
  return !u ? waiting(d) : `<div class="dp-real">${u[k] === null ? `<small>${noUp(u, k)}</small>` : `<b>${up(u[k])}</b><div><small>${fromTo(u, k)}</small></div>`}</div>`;
}
// BAU, the deal and how many times, one line for each of the three; and which days BAU is made of
function riseHtml(d){
  const u = rise(d), left = [u.funded && `${u.funded} ngày có funding`, u.oos && `${u.oos} ngày hết hàng`, u.missing && `${u.missing} ngày chưa có số bán`].filter(Boolean);
  return `<div class="tablewrap dp-wrap dp-rise"><table><thead><tr><th>Mỗi ngày</th><th class="num">BAU</th><th class="num">Trong deal</th><th class="num">Uplift</th></tr></thead><tbody>${UPS.map(([k, label]) => `<tr><td>${label}</td><td class="num">${ofDay(u.bau, k)}</td><td class="num">${ofDay(u.now, k)}</td><td class="num"><b>${or(u[k], up)}</b></td></tr>`).join('')}</tbody></table></div>
    <p class="hint">${u.why ? `Chưa tính được uplift: ${u.why}.` : left.length ? `BAU là trung bình ${u.bau.days} trong ${A.BAU} ngày trước deal, đã bỏ ${left.join(', ')}.` : `BAU là trung bình ${A.BAU} ngày trước deal, không ngày nào có funding hay hết hàng.`}</p>`;
}
function cm3RealHtml(d){
  const r = result(d);
  if(!r) return notYet(d);
  return `<div class="dp-real">${r.cm3 === null ? esc(first(r.noCm3)) : `<b class="${r.loss ? 'dp-bad' : 'dp-good'}">${gain(r.cm3)}</b>`} / ${plannedCm3(d)}<div><small>${r.cm3 === null ? r.spent ? wasted(actual(d)) : '' : `mỗi unit, cả deal ${gain(r.total).toLowerCase()}`}</small></div></div>`;
}
function resultHtml(d, a, item){
  const r = result(d);
  if(!r) return `<p>CM3 thật: <b>${LATER}</b>.</p>`;
  return `<div class="sk-cm3"><span>CM3 thật, mỗi unit</span><b${r.loss ? ' class="bad"' : ''}>${r.cm3 === null ? esc(first(r.noCm3)) : gain(r.cm3)}</b><small>${r.cm3 === null ? r.spent ? wasted(a) : '' : `cả deal ${gain(r.total).toLowerCase()}`}</small></div>
    ${r.loss && d.cm3_deal > 0 ? notice(`Dự kiến lời <b>${money(d.cm3_deal)}</b> mỗi unit, thật lỗ <b>${money(-r.cm3)}</b> mỗi unit.`) : ''}
    <div class="dp-nums">${item('CM3 dự kiến, mỗi unit', plannedCm3(d))}
      ${r.price === null ? '' : item('Giá bán trung bình', money(r.price), `giá deal ${money(d.price)}`)}${item('Ads đã chi', money(a.ads), a.gmv > 0 ? `${pct(a.ads / a.gmv)} GMV` : '')}</div>`;
}
// ---------------- the short table: one line a deal, everything else opens under it ----------------
const PHASES = [['now', 'Đang chạy'], ['next', 'Sắp chạy'], ['done', 'Đã xong'], ['off', 'Không chạy']];
const phaseOf = d => { const day = R.today(new Date()); return !R.runs(d) ? 'off' : day < d.start_date ? 'next' : day <= d.end_date ? 'now' : 'done'; };
const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const bar = ratio => `<span class="dp-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(1, ratio)) * 100}%"></i></span>`;
const two = (big, small) => `<div class="dp-two"><span>${big}</span>${small ? `<small>${small}</small>` : ''}</div>`;
function dealCell(d){
  const s = skuOf(d), own = esc(s.pic || '');
  return `<div class="dp-deal">${pic(d)}<div class="dp-deal-t"><div><b>${esc(d.sku)}</b>${V2.trendButton(d.sku)}<span class="dp-type mk-dk ${C.kind(d.type)}">${esc(d.type)}</span></div><div class="dp-pname" title="${esc(s.product_name)}">${esc(s.product_name) || 'Chưa có tên'}</div>${own ? `<small>${own}</small>` : ''}${allLabels(d).length ? `<div class="dp-labels">${tableBadges(d)}</div>` : ''}${saidHtml(d)}</div></div>`;
}
function timeCell(d){
  const p = phaseOf(d), day = R.today(new Date()), n = p === 'next' ? gap(day, d.start_date) : gap(d.start_date, day) + 1;
  return two(span(d), `<span class="dp-st ${p}">${p === 'now' ? `Đang chạy, ngày ${n}/${d.days}` : p === 'next' ? n === 1 ? 'Mai bắt đầu' : `Sắp chạy, còn ${n} ngày` : p === 'done' ? `Đã xong, ${d.days} ngày` : d.removed_at ? 'Đã bỏ' : esc(d.status)}</span>`) + (p === 'now' ? bar(n / d.days) : '');
}
function sellCell(d){
  const a = sold(d);
  if(a) return two(`<b>${int(a.units)}</b> unit`, `${(a.units / a.ran).toFixed(1)}/ngày`);
  return d.units === null ? two('—', 'chưa có unit dự kiến') : two(`${int(d.units)} unit`, `dự kiến${phaseOf(d) === 'next' || phaseOf(d) === 'off' ? '' : actual(d) === undefined && !salesError ? ', đang đọc số bán' : ', chưa có số bán'}`);
}
function upCell(d){
  const u = rise(d), list = ups(u);
  return !u ? two('—', phaseOf(d) === 'next' ? 'có khi deal chạy' : '') : !list.length ? two('—', u.why) : `<div class="dp-up">${list.map(([k, label, v]) => `<span title="${fromTo(u, k)}"><b>${up(v)}</b><small>${label}</small></span>`).join('')}</div>`;
}
function gainCell(d){
  const r = result(d), plan = d.cm3_deal === null ? '' : `dự kiến ${money(d.cm3_deal)}`;
  if(r && r.cm3 !== null) return two(`<b class="${r.loss ? 'dp-bad' : 'dp-good'}">${gain(r.cm3)}</b>`, plan);
  return d.cm3_deal === null ? two('—', 'chưa tính được, thiếu cost hoặc giá') : two(d.cm3_deal < 0 ? `<b class="dp-bad">${gain(d.cm3_deal)}</b>` : money(d.cm3_deal), `dự kiến${r ? ', thật chưa tính được' : ''}`);
}
function spendCell(d){
  const a = sold(d);
  return !a ? two(or(d.cost, v => money(v)), d.cost === null ? 'chưa có dự kiến' : 'dự kiến') : two(`<b>${money(d.vm ? a.vm : a.promo)}</b>${d.cost === null ? '' : ` / ${money(d.cost)}`}`, a.over ? `<span class="dp-bad">vượt ${money(a.over)}</span>` : d.cost === null ? 'chưa có dự kiến' : a.used === null ? '' : `đã dùng ${pct(a.used)}`);
}
function siteCell(d){
  const z = amazon(d), l = z && z.last;
  if(!l) return two('—', z === undefined ? amzError ? 'chưa đọc được' : 'đang đọc' : z ? esc(z.none).toLowerCase() : phaseOf(d) === 'next' ? 'chưa chạy' : '');
  return two(l.badge || l.coupon ? esc([l.badge, l.coupon].filter(Boolean).join(', ')) : l.badge === null ? 'Chưa đọc badge' : 'Không có badge', l.price === null ? 'không có Buy Box' : `đang bán ${money(l.price)}`);
}
// the one thing to do on this deal now; the rest is in what opens under it
const nextAct = d => d.vm ? lead() && d.locked.needsReason ? vmButton('explain', d.locked, 'Ghi lý do', 1) : vmButton('open', d.locked, 'Xem')
  : !canEdit(d) ? '' : d.request_at ? `<button type="button" class="btn small primary" data-settle="${d.id}" aria-label="Đánh dấu đã xử lý yêu cầu ở deal ${esc(d.type)} của SKU ${esc(d.sku)}">Đã xử lý</button>` : `<button type="button" class="btn small${d.returned_at ? ' primary' : ''}" data-edit="${d.id}" aria-label="Sửa deal ${esc(d.type)} của SKU ${esc(d.sku)}">Sửa</button>`;
const CHEV = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
const SHORT_COLS = [['sku', 'Deal', 0, dealCell], ['start_date', 'Ngày chạy', 0, timeCell], ['price', 'Giá deal', 0, d => two(`<b>${money(d.price)}</b>`, `${d.price_now === null || d.price_now === undefined ? '' : `giảm ${off(d)}, `}funding ${money(d.funding)}`)], ['sold', 'Bán được', 0, sellCell], ['up_units', 'Uplift so với BAU', 0, upCell], ['cm3_deal', 'Lời mỗi unit', 0, gainCell], ['cost', 'Chi phí promo', 0, spendCell], ['amazon', 'Trên Amazon', 0, siteCell],
  ['', '', 0, d => `<div class="dp-do">${nextAct(d)}<button type="button" class="dp-chev" data-row="${esc(d.id)}" aria-expanded="${openRows.has(String(d.id))}" aria-label="Chi tiết deal ${esc(d.type)} của SKU ${esc(d.sku)}">${CHEV}</button></div>`]];
// What the line of the deal does not say yet: together they have every column of the full table. [key of COLS, its name here: the heading above says the rest, its cell when it differs, of which deals]
const change = k => d => (u => u ? u[k] === null ? `<small>${noUp(u, k)}</small>` : `${ofDay(u.bau, k)} → <b>${ofDay(u.now, k)}</b>` : waiting(d))(rise(d));
const DETAIL = [['Kết quả thật', [['ran', 'Đã chạy'], ['gmv_real', 'GMV'], ['cm3_real', 'CM3 / dự kiến'], ['promo_real', 'Promo / dự kiến', null, d => d.vm], ['amazon', 'Trên Amazon']]],
  ['BAU → trong deal', [['up_units', 'Unit mỗi ngày', change('units')], ['up_gv', 'GV mỗi ngày', change('gv')], ['up_cr', 'CR', change('cr')]]],
  ['Dự kiến', [['units', 'Unit'], ['gmv', 'GMV'], ['cost', 'Chi phí'], ['cm3_deal', 'CM3 tại giá deal'], ['cm3_normal', 'CM3 thường'], ['uplift_discount', 'Uplift giảm giá'], ['uplift_type', 'Uplift ngoài giảm giá'], ['max_funding', 'Funding tối đa']]],
  ['Thông tin khác', [['asin', 'ASIN'], ['status', 'Trạng thái'], ['days', 'Số ngày'], ['event', 'Event'], ['promo_code', 'Mã promotion'], ['promo_link', 'Link promo'], ['reason', 'Lý do'], ['note', 'Ghi chú']]]];
const openRows = new Set(); let full = false; try { full = localStorage.getItem('dp-cols') === 'full'; } catch(e){}
const detailHtml = d => `<div class="dp-more"><div class="dp-more-act">${COLS[1][3](d)}${V2.trendButton(d.sku, 'Xem sức bán')}</div><div class="dp-more-g">${DETAIL.map(([title, items]) => `<section><h4>${title}</h4><dl>${items.filter(x => !x[3] || x[3](d)).map(([k, label, cell]) => `<div><dt>${label}</dt><dd>${(cell || COLS.find(c => c[0] === k)[3])(d)}</dd></div>`).join('')}</dl></section>`).join('')}</div></div>`;
// by Main PL, those without one last; in a PL what runs first, then what comes, what is done and what was cancelled. shutPls = the PLs folded away
const shutPls = new Set(), plOf = d => (skuOf(d).main_pl || '').trim();
// the uplift of all these deals together, in words: 'Unit ×1.4 · GV ×1.2 · CR ×1.2', '' = none of them has one
const upSum = list => (u => ups(u).map(([, label, v]) => `${label} <b>${up(v)}</b>`).join(' · '))(A.together(list.map(rise).filter(u => u && u.units !== null)));
function plHead(pl, rows){
  const by = PHASES.map(([k, label]) => [rows.filter(d => phaseOf(d) === k), label, k]).filter(x => x[0].length), t = group === 'gone' ? '' : upSum(rows.filter(d => phaseOf(d) === 'now')), shut = shutPls.has(pl);
  return `<tr class="dp-sec"><th colspan="${SHORT_COLS.length}" scope="colgroup"><div class="dp-plh"><button type="button" class="dp-plb" data-shut="${esc(pl)}" aria-expanded="${!shut}">${CHEV}<b>${esc(pl) || 'Chưa có Main PL'}</b></button>${shut ? `<span class="dp-pics">${rows.filter((d, i) => rows.findIndex(x => x.sku === d.sku) === i).slice(0, 5).map(d => pic(d, 'sm')).join('')}</span>` : ''}
    <span class="dp-plc">${group === 'gone' ? `${rows.length} deal` : by.map(([l, label, k]) => `<span class="dp-st ${k}">${l.length} ${label.toLowerCase()}</span>`).join('')}</span>${t ? `<span title="Uplift so với BAU của các deal đang chạy">${t}</span>` : ''}<span class="dp-lv" data-lv="${esc(pl)}"></span></div></th></tr>`;
}
// how a PL stands against its budget of the month, once the budget is there; without a target nothing is said
let levels = new Map();
const drawLevels = () => $('dpTable').querySelectorAll('[data-lv]').forEach(at => { const p = group === 'plan' && levels.get(at.dataset.lv); at.innerHTML = p && p.level !== R.LEVELS[4] ? `<small>Ngân sách ${my(budgetMonth)}</small> ${levelBadge(p)}` : ''; });
function shortHtml(list){
  const phase = d => PHASES.findIndex(p => p[0] === phaseOf(d)), parts = [...new Set(list.map(plOf))].sort((a, b) => !a - !b || a.localeCompare(b, 'vi')).map(pl => [pl, list.filter(d => plOf(d) === pl).sort((a, b) => phase(a) - phase(b))]);
  return `<div class="tablewrap dp-short"><table><thead><tr>${headHtml(SHORT_COLS, sort)}</tr></thead>${parts.map(([pl, rows]) => `<tbody>${plHead(pl, rows)}${shutPls.has(pl) ? '' : rows.map(d => { const on = openRows.has(String(d.id));
    return `<tr class="dp-row${on ? ' on' : ''}" data-id="${esc(d.id)}">${SHORT_COLS.map(c => `<td data-l="${c[1]}">${c[3](d)}</td>`).join('')}</tr>${on ? `<tr class="dp-open"><td colspan="${SHORT_COLS.length}">${detailHtml(d)}</td></tr>` : ''}`; }).join('')}</tbody>`).join('')}</table></div>`;
}
// what runs, what comes and what is done, of the deals the other filters leave: a click shows only those
function drawPhases(list){
  const on = view === 'table' && group === 'plan', by = k => list.filter(d => phaseOf(d) === k); $('dpPhases').hidden = !on; if(!on) return;
  const now = by('now'), next = by('next'), done = by('done'), t = upSum(now), res = done.map(result).filter(Boolean), won = res.filter(r => r.cm3 !== null && !r.loss).length, bad = res.filter(r => r.cm3 !== null && r.loss).length;
  const say = {now: t ? `${t}<br>so với BAU` : now.length ? now.some(sold) ? 'chưa có BAU để so' : 'chưa có số bán' : 'chưa có deal nào', next: next.length ? `gần nhất ${dmy(next.map(d => d.start_date).sort()[0]).slice(0, 5)}` : 'chưa có deal nào',
    done: !done.length ? 'chưa có deal nào' : [won && `${won} lời`, bad && `${bad} lỗ`, done.length - won - bad && `${done.length - won - bad} chưa tính được lời lỗ`].filter(Boolean).join(', ')};
  $('dpPhases').innerHTML = [['now', now], ['next', next], ['done', done]].map(([k, l]) => `<button type="button" class="dp-tile ${k}" data-phase="${k}" aria-pressed="${F.phase === k}"><span class="dp-t">${PHASES.find(p => p[0] === k)[1]}</span><b class="dp-n">${l.length}</b><span class="dp-s">${say[k]}</span></button>`).join('');
}
// how many finished deals have every expected and real number, and which do not
const incomplete = list => list.map(d => ({d, r: result(d)})).filter(x => x.r).map(x => ({...x, lacks: A.lacks(shown(x.d), x.r, rise(x.d))}));
function drawFull(list){
  const done = incomplete(list), open = done.filter(x => x.lacks.length);
  $('dpFull').innerHTML = !done.length ? '' : `Deal đã xong trong bảng: <b>${done.length - open.length}/${done.length} deal đủ số</b> dự kiến và số thật.${open.length ? ` <button type="button" class="btn small" data-full>Xem ${open.length} deal thiếu số</button>` : ''}`;
  $('dpFull').onclick = e => { if(!e.target.closest('[data-full]') || document.querySelector('dialog[open]')) return;
    dialog(`${open.length} deal đã xong còn thiếu số`, `<div class="tablewrap dp-wrap"><table><thead><tr><th>SKU</th><th>Loại deal</th><th>Ngày chạy</th><th>Đang thiếu</th></tr></thead><tbody>${open.map(({d, lacks}) => `<tr><td><b>${esc(d.sku)}</b></td><td>${esc(d.type)}</td><td>${span(d)}</td><td class="sk-why">${lacks.map(t => esc(first(t))).join('<br>')}</td></tr>`).join('')}</tbody></table></div>`, [['Đóng', close, true]]).classList.add('dp-wide'); };
}
function showActual(id){
  const d = deals && everyDeal().find(x => String(x.id) === String(id)), a = d && sold(d);
  if(!(a || (d && seen(d))) || document.querySelector('dialog[open]')) return;
  const item = (label, v, note) => `<div><span>${label}</span><b>${v}</b>${note ? `<small>${note}</small>` : ''}</div>`, title = `Số thật của ${d.vm ? '' : 'deal '}${d.type}, SKU ${d.sku}`;
  if(!a){ dialog(title, `<p>${span(d)}. ${salesError ? 'Chưa đọc được số bán' : actual(d) === undefined ? 'Đang tải số bán, mở lại sau' : A.NO_SALES}.</p>${lostHtml(d)}<div class="dp-nums">${bsrHtml(d, item)}</div>${daysHtml(d, null)}`, [['Đóng', close, true]]).classList.add('dp-wide', 'dp-days'); return; }
  const also = sharedHtml(d);
  const box = dialog(title, `<p>${span(d)}. Số bán tới hết ngày ${dmy(sales.through)}. ${a.ran} ngày đã chạy${a.left ? `, còn ${a.left}` : ''}. ${V2.trendButton(d.sku, 'Xem sức bán')}</p>
    ${a.label ? `<div></div>` : ''}
    ${a.missing.length ? notice(`Thiếu số ngày ${dayList(a.missing)}: chưa có số bán của cả team nên không tính là ngày đã chạy.`) : ''}${also ? notice(also + '.') : ''}${d.vm ? '<div class="dp-moved" role="status"></div>' : ''}
    ${lostHtml(d)}${riseHtml(d)}${resultHtml(d, a, item)}
    <div class="dp-nums">${item('Unit dự kiến, cả deal', or(d.units, int))}${bsrHtml(d, item)}</div>
    <div class="tablewrap dp-wrap"><table><thead><tr><th>Promo đã chi</th><th class="num">Số tiền</th></tr></thead><tbody>${[...(d.vm ? [[`VM (${money(d.funding)} × ${int(a.units)} unit)`, a.vm]] : []), ['Deal', a.deal], ['Coupon', a.coupon], ['Discount', a.discount], ...(a.other ? [['Chưa rõ loại', a.other]] : [])].map(([t, v]) => `<tr><td>${t}</td><td class="num">${money(v)}</td></tr>`).join('')}
      <tr><td><b>Tổng</b></td><td class="num"><b>${money(a.promo)}</b></td></tr><tr><td>${d.vm ? 'Funding VM dự kiến cả deal' : 'Chi phí dự kiến cả deal'}</td><td class="num">${or(d.cost, v => money(v))}${a.used === null ? '' : `<small> đã dùng ${pct(a.used)}</small>`}${a.over ? ` <span class="dp-bad">vượt ${money(a.over)}</span>` : ''}</td></tr></tbody></table></div>
    ${a.unsplit.length ? `<p>Ngày ${dayList(a.unsplit)} mới có file theo giờ: chưa tách được deal và discount, đang nằm chung ở Deal.</p>` : ''}
    ${a.under ? notice(`File ghi thấp hơn chi phí VM <b>${money(a.under)}</b> (${a.days.filter(x => x.under).map(x => `${dmy(x.date).slice(0, 5)}: ${money(x.under)}`).join(', ')}). Trang lấy số tính ra: funding × unit.`) : ''}${a.elsewhere ? `<p>Promo và CM3 ở đây chưa gồm ${money(a.elsewhere)} chi phí VM của các ngày trùng: đã tính ở VM deal.</p>` : ''}
    ${daysHtml(d, a)}`, [['Đóng', close, true]]);
  box.classList.add('dp-wide', 'dp-days');
  if(d.vm) showMoved(box.querySelector('.dp-moved'), d);
}
// what the leader changed of the funding after the lock: the cost of every day above is at the funding of now
async function showMoved(at, d){
  try {
    const log = await fetchAllRows(o => sb.from('vm_list_changes').select('id,action,old_value,new_value,changed_at,changed_by_name', o).eq('month', d.locked.month).eq('sku', d.sku).in('action', ['late', 'edit', 'drop', 'rerun']).order('id')), moves = A.fundingMoves(log, d.asin);
    if(moves.length) at.innerHTML = notice(`Funding đã đổi: ${moves.map(m => `<b>${money(m.from)} → ${money(m.to)}</b> lúc ${when(m.at)}${m.by ? ` (${esc(m.by)})` : ''}`).join('; ')}. Mọi ngày tính theo ${money(d.funding)}.`);
  } catch(e){ console.error(e); at.innerHTML = notice('Chưa đọc được lịch sử đổi funding.'); }
}

// ---------------- calendar ----------------
// The one place that says which VM deals are on the calendar, in the shape of a deal of the plan: of a locked month the rows of the table, which are compared with the
// sales, else the accepted ones, from the budget (VmBudget.vm), one for each ASIN of a month.
const vmOnCalendar = () => [...lockedDeals(), ...(vmBudget || []).filter(d => !d.final && R.vmShown(d)).map(d => ({...d, id: R.vmId(d.month, d.asin), status: 'VM đã đồng ý', event_id: (vmEvents && vmEvents.get(d.month + d.sku)) ?? null, missing: []}))];
// what the filters leave, but for the month, which is that of the calendar: the plan without removed, Cancelled and Rejected deals, and the VM deals
const onCalendar = () => [...deals.map(shown).filter(R.runs), ...vmOnCalendar()].filter(d => passes(d, true) && found(d) && (!F.phase || phaseOf(d) === F.phase))
  .map(d => ({deal: d, vm: !!d.vm, sku: d.sku, asin: d.asin || skuOf(d).asin || '', pl: (skuOf(d).main_pl || '').trim(), a: actual(d), r: result(d)}));
// the deals of the calendar for the CM3 chart. An accepted VM deal of a month that is not locked has the numbers stored when the PIC accepted it
function cm3Chart(list){
  const own = new Map(vmDeals.map(d => [R.vmId(d.month, d.asin), d.numbers || {}]));
  return CH.cm3(list.map(({deal: d}) => { const n = d.vm && !d.locked ? own.get(d.id) || {} : d; return {deal: {id: d.id, sku: d.sku, asin: d.asin, pl: plOf(d) || 'Chưa có Main PL', type: d.type, start_date: d.start_date, end_date: d.end_date, cm3_normal: n.cm3_normal, cm3_deal: n.cm3_deal, missing: n.missing, lane: n.lane}, channel: skuOf(d).channel}; }), calMonth);
}
function drawCalendar(){
  $('dpCalCard').hidden = inFc(); if(inFc()) return;
  const box = $('dpCal'), day = R.today(new Date()), had = box.querySelector('.dc-cal'), at = had && had.dataset.month === calMonth ? had.scrollLeft : null, on = document.activeElement;
  const key = on && box.contains(on) ? ['deal', 'open', 'step', 'now', 'cm3', 'cm3all', 'cal'].map(k => on.dataset[k] !== undefined && `[data-${k}="${CSS.escape(on.dataset[k])}"]`).find(Boolean) : '';
  const list = onCalendar(), rows = C.rows(list, calMonth, day);
  const wait = [!sales && !salesError && everyDeal().some(d => A.tracked(d, day)) && 'số bán thật', !vmBudget && 'VM deal'].filter(Boolean);
  const html = `<div class="dc-bar-top"><h3>Lịch deal</h3><div class="dc-nav" role="group" aria-label="Chọn tháng"><button type="button" class="btn small" data-step="-1" aria-label="Tháng trước">‹</button><b role="status">Tháng ${my(calMonth)}</b><button type="button" class="btn small" data-step="1" aria-label="Tháng sau">›</button>${calMonth === day.slice(0, 7) ? '' : '<button type="button" class="btn small" data-now="">Tháng này</button>'}</div>
      <small>${[wait.length && `Đang tải ${wait.join(' và ')}…`, filtered() && 'Đang lọc như bảng bên dưới'].filter(Boolean).join(' ')}</small><div class="dc-fold"><button type="button" class="btn small" data-cal="" aria-expanded="${!calShut}">${calShut ? 'Mở lịch' : 'Thu gọn'}</button></div></div>
    ${calShut ? '' : `    ${vmError ? notice('Chưa đọc được VM deal của kỳ chưa khóa nên lịch <b>còn thiếu các deal đó</b>. Bấm Tải lại để thử lại.') : vmBudget && !vmEvents && F.event ? notice('Chưa đọc được event của VM deal nên bộ lọc Event có thể thiếu VM deal. Bấm Tải lại để thử lại.') : ''}
    ${rows.length ? C.legendHtml() + C.calendarHtml(rows, calMonth, day, opened, sku => pic({sku}, 'sm')) : '<div class="empty">Không có deal nào trong tháng này</div>'}
    ${rows.length ? `<h4 class="dc-h">Lời mỗi unit: giá thường và khi chạy deal</h4><div class="hint">Theo từng Main PL, deal lời ít nhất hoặc lỗ nằm trên cùng. Chỉ gồm deal bắt đầu trong tháng này, theo số dự kiến đã lưu. Bấm một dòng để xem deal.</div>${CH.cm3Html(cm3Chart(list), cm3All, d => pic(d, 'sm'))}` : ''}`}`;
  if(box.was === html) return;   // one that is open or in the hand stays as it is
  box.innerHTML = box.was = html;
  const now = box.querySelector('.dc-cal');
  if(now){ now.dataset.month = calMonth; now.scrollLeft = at !== null ? at : calMonth === day.slice(0, 7) ? (+day.slice(8) - 4) * C.DAY : 0; }   // a narrow screen opens at today
  const back = key && box.querySelector(key); if(back) back.focus({preventScroll: true});
}
// The card of the product (V2.hoverCard) on a picture, on a bar of the calendar and on a line of the CM3 chart, as in the Deals alert of Home: those two also say the deal and,
// while it runs, the badge Amazon shows
function productOf(asin, el){
  const k = products.get(asin) || {}, at = el.closest('[data-deal], [data-cm3]'), x = at && onCalendar().find(e => String(e.deal.id) === (at.dataset.deal || at.dataset.cm3));
  const d = x ? x.deal : [...skus.values()].find(s => s.asin === asin) || {}, s = x && C.status(x, R.today(new Date())), z = x && s === 'run' ? amazon(d) : null;
  const sku = d.sku || '';
  return {...k, brand: sku || k.brand || 'Yes4All', title: k.title || (skus.get(sku) || {}).product_name, badge: x ? (z && z.last && z.last.badge) || d.type : '', kind: x ? C.kind(d.type) : '',
    deal: x ? `${esc(C.called({...d, price_now: null}))}${C.depth(d) ? ` <b>${C.depth(d)}</b>` : ''}${(d.price ?? null) !== null ? ` · ${d.price_now > d.price ? money(d.price_now) + ' → ' : ''}<b>${money(d.price)}</b>` : ''} · ${span(d)}<div class="${s}">${C.STATUS[s].join(' ')}</div>` : ''};
}
function showDeal(id){
  const d = onCalendar().map(x => x.deal).find(x => String(x.id) === id);
  if(!d || document.querySelector('dialog[open]')) return;
  const s = C.status({deal: d, a: actual(d), r: result(d)}, R.today(new Date())), a = sold(d), open = d.vm && !d.final, item = (label, v, note) => `<div><span>${label}</span><b>${v}</b>${note ? `<small>${note}</small>` : ''}</div>`;
  const real = open ? s === 'next' ? '' : item('Unit bán thật', '—', 'Có khi kỳ đã khóa') : a ? item('Unit bán thật', int(a.units), a.left && d.end_date < R.today(new Date()) ? 'Còn chờ số bán ngày cuối' : '') + ups(rise(d)).map(([k, label, v]) => item(`Uplift ${label}`, up(v), fromTo(rise(d), k))).join('')
    : s === 'next' ? '' : item('Unit bán thật', '—', actual(d) === undefined ? salesError ? 'Chưa đọc được số bán' : 'Đang tải…' : A.NO_SALES);
  dialog(`${d.type}, SKU ${d.sku}`, `<div class="dp-who">${pic(d, 'lg')}<div><b>${esc(skuOf(d).product_name) || ''}</b>${V2.trendButton(d.sku, 'Xem sức bán')}</div></div><div class="dc-legend"><span><span class="dc-key ${s}"><i class="dc-i" aria-hidden="true">${C.STATUS[s][0]}</i></span><b>${C.STATUS[s][1]}</b></span></div>${lostHtml(d)}
    <div class="dp-nums">${item('Main PL', esc(skuOf(d).main_pl) || 'Chưa có')}${item('Ngày chạy', span(d), `${d.days} ngày`)}${item('Giá deal', or(d.price, v => money(v)))}${item('Funding mỗi unit', or(d.funding, v => money(v)))}${item('Unit dự kiến', d.units === null ? 'Chưa có' : int(d.units))}${real}</div>
    ${d.vm ? `<p>${esc(d.status)}. ${open ? 'Chỉ để xem, sửa ở trang VM deal.' : 'Chỉ leader sửa được, ở phần Bảng hoặc trang VM deal.'}</p>` : ''}`, [...(a || seen(d) ? [['Số thật từng ngày', box => { box.close(); showActual(d.id); }]] : []), ['Đóng', close, true]]);
}

// ---------------- how right the forecast was ----------------
const fcOld = plan => FC.old(oldPlan || [], DC.TYPES, plan);
// what the old deals sold, asked for only once this part is open: the page itself does not wait for them
async function loadForecast(){
  const day = R.today(new Date());
  if((!oldPlan && !oldError) || (oldSalesFor && oldSalesFor.plan === oldPlan && oldSalesFor.day === day)) return;
  oldSalesFor = {plan: oldPlan, day};
  const me = ++oldSalesRun, o = fcOld([]), list = [...o.deals, ...o.more].filter(d => A.tracked(d, day));
  oldSales = null; oldSalesError = '';   // nothing of an earlier read is shown for this one
  let r;
  try { r = list.length ? await sb.rpc('deal_sales', {p_deals: A.ask(list, A.BEFORE)}).abortSignal(AbortSignal.timeout(SAVE_WAIT)) : {data: null}; if(!r.error && r.data && !r.data.costs) r = {error: {code: 'PGRST202'}}; } catch(e){ r = {error: e}; }
  if(me !== oldSalesRun) return;
  if(r.error) console.error(r.error);
  oldSales = r.error || !r.data ? null : A.read(r.data, list);
  oldSalesError = r.error ? `Chưa đọc được số bán của deal cũ nên chưa có gợi ý: ${reason(r.error)} Bấm Tải lại để thử lại.` : '';
  if(inFc()) drawTable();
}
let fcShown = {months: [], suggest: null, use: null};   // what is on screen, for the lists behind a number and for whoever changes a factor; use: the deals behind the suggestions
function drawForecast(){
  const box = $('dpTable'), day = R.today(new Date()), on = document.activeElement, key = on && box.contains(on) ? ['fcmonth', 'fctype', 'fcoff', 'fcpeak', 'factors', 'factorlog', 'model', 'usemodel', 'tables'].map(k => on.dataset[k] !== undefined && `[data-${k}="${CSS.escape(on.dataset[k])}"]`).find(Boolean) : '';
  const plan = everyDeal(), noSales = salesError ? '<div class="empty">Chưa đọc được số bán thật nên chưa so được.</div>' : '<div class="empty">Đang tải số bán thật…</div>';
  fcShown = {months: sales ? FC.months(plan.filter(inError).map(deal => ({deal, a: actual(deal)}))) : [], suggest: null, use: null};
  const two = (type, discount) => `<div class="df-two">${[['type', 'dpfType', 'Theo loại deal', type], ['discount', 'dpfDiscount', 'Theo mức giảm giá', discount]].map(([t, id, title, html]) => `<section id="${id}"><div class="sk-head"><h5>${title}</h5>${lead() && factors && factors.modelId === null ? `<button type="button" class="btn small" data-factors="${t}" aria-label="Đổi hệ số ${title.toLowerCase()}">Đổi hệ số</button>` : ''}</div>${html}</section>`).join('')}</div>`;
  let facts = noSales;
  if(!factors) facts = `<div class="empty">${factorsError ? 'Chưa tải được hệ số uplift.' : 'Đang tải hệ số uplift…'}</div>`;
  else if(sales && (oldSalesError || (oldError && oldPlan === null && !oldMissing))) facts = notice(oldSalesError || oldError);
  else if(sales && (!oldSalesFor || oldSalesFor.plan !== oldPlan)) facts = '<div class="empty">Đang tính hệ số từ các deal đã xong…</div>';
  else if(sales){
    const old = fcOld(plan), of = d => { const a = oldSales ? A.compute(d, oldSales, day) || null : null; return {deal: d, a, r: A.result(d, a, oldSales, skuOf(d).channel, DC, V3.cm3Calc)}; };
    const judged = [...FC.judge(plan.filter(R.runs).map(deal => ({deal, a: actual(deal), r: result(deal)})), old.deals.map(of), vmDeals.filter(d => !d.final && d.start_date), old.more.map(of)), ...old.out];
    const c = FC.choose(judged, noPeak), s = fcShown.suggest = FC.suggest(factors, c.use, DC);
    fcShown.use = c.use;
    facts = `${oldPlan && oldPlan.length ? '' : notice('<b>Chưa có deal cũ</b>: hệ số bên dưới chỉ tính theo deal trên dashboard.')}
      ${two(FC.typeHtml(s), FC.discountHtml(s))}
      <div class="df-count">${FC.countsHtml(c, s)}</div>`;
  }
  if(factors && !fcShown.suggest) facts += two(DF.plainHtml('type', factors), DF.plainHtml('discount', factors));   // no suggestion yet, or none to be had: the factors are there all the same
  box.innerHTML = `<h4 class="dc-h">Unit dự kiến và unit bán thật, theo tháng</h4><div class="hint">Sai số càng nhỏ, dự báo càng đúng. Tháng tính theo ngày bắt đầu deal, theo bộ lọc PIC, Main PL, Loại deal ở trên. Bấm một tháng để xem từng deal.</div>
    ${sales ? FC.monthsHtml(fcShown.months) : noSales}
    ${factors ? DF.modelsHtml(factorsPage) : ''}
    <div class="df-head"><div><h4 class="dc-h">${factors && factors.modelId !== null ? 'Hai bảng hệ số cũ, không còn dùng' : 'Hệ số nên là bao nhiêu'} ${window.tipI ? tipI(FACTS) : ''}</h4><div class="hint">Hệ số = deal làm số bán tăng mấy lần. Tính trên deal đã xong của cả team, không theo bộ lọc. Bấm một dòng để xem từng deal.</div></div>
      <div class="dp-act"><button type="button" class="btn small" data-factorlog="">Lịch sử hệ số</button><button type="button" class="btn small" data-fcpeak="" aria-pressed="${noPeak}">${noPeak ? '✓ ' : ''}Bỏ deal tháng 11 và 12</button></div></div>
    ${factors && factors.modelId !== null ? notice('Đơn vị dự kiến đang tính bằng <b>công thức</b> ở trên. Hai bảng này giữ lại để xem và để quay về khi cần.'.replace('Đơn vị', 'Unit')) : notice('<b>Mỗi lần chỉ đổi một bảng, đổi cả hai là tăng hai lần.</b> Đổi xong một bảng, gợi ý của bảng kia tự tính lại. Deal đã lưu giữ nguyên số cũ.')}${facts}`;
  const back = key && box.querySelector(key); if(back) back.focus({preventScroll: true});
}
function showForecast(b){
  const {months, suggest: s} = fcShown, {fcmonth, fctype, fcoff} = b.dataset, m = fcmonth !== undefined && months.find(x => x.month === fcmonth), t = fctype !== undefined && s && s.type.find(x => x.key === fctype), o = fcoff !== undefined && s && s.discount.find(x => String(x.key) === fcoff);
  if(!(m || t || o) || document.querySelector('dialog[open]')) return;
  dialog(m ? `Deal đã xong, tháng ${my(m.month)}` : t ? `Các deal ${t.key} đã dùng` : `Các deal giảm giá ${FC.discountText(o.key, s.discount.map(x => x.key)).toLowerCase()} đã dùng`, m ? FC.monthDeals(m) : FC.factorDeals(t || o), [['Đóng', close, true]]).classList.add('dp-wide');
}

// ---------------- budget ----------------
async function loadBudget(){
  const me = ++budgetRun;
  if(!budgetMonth) budgetMonth = R.today(new Date()).slice(0, 7);
  $('dpBudget').inert = true;
  const now = R.today(new Date()).slice(0, 7), ask = async m => { try { return await sb.rpc('deal_budget', {p_month: m + '-01'}).abortSignal(AbortSignal.timeout(SAVE_WAIT)); } catch(e){ return {error: e}; } };
  const [r, n] = await Promise.all([ask(budgetMonth), budgetMonth !== now && ask(now)]);
  if(me !== budgetRun) return;
  nowSums = (n || r).error ? null : (n || r).data; drawPromo();
  $('dpBudget').inert = false;
  if(r.error) console.error(r.error);
  sums = r.error ? null : r.data;
  sumsError = !r.error ? '' : missingSchema(r.error) ? 'Chưa có ngân sách: chạy <b>supabase_deal_plan.sql</b> trong SQL Editor.' : `Chưa đọc được ngân sách: ${reason(r.error)} Bấm Tải lại để thử lại.`;
  drawBudget();
}
const levelBadge = p => `<span class="badge ${R.LEVEL_KIND[R.LEVELS.indexOf(p.level)]}">${p.level}</span>`;
const plName = p => esc(p.pl) || 'Chưa có Main PL', over = (p, v) => p.level === R.LEVELS[4] ? '—' : v > 0 ? `<b class="dp-bad">+${money(v)}</b>` : money(v);
const budget = () => R.budget(sums, [...deals.map(shown), ...vmBudget], skuOf, R.today(new Date()));
const lackHtml = p => { const n = R.lacking(p), wait = R.waits(p); return (n.vc ? `<small> ${n.vc} deal chưa được tính (${R.OUT_UNITS})</small>` : '') + (n.vm ? `<small> VM deal: ${n.vm} ASIN chưa tính</small>` : '') + (wait ? `<small> Manual PO: ${wait} ASIN chờ giá VM</small>` : ''); };
// the tile of the promo this month already spent, against its target: the whole team, whatever the filters and the month of the budget say
function drawPromo(){
  const month = R.today(new Date()).slice(0, 7), u = nowSums && R.promoUsed(nowSums), upTo = nowSums && nowSums.through >= month + '-01' ? nowSums.through : '';
  $('dpPromo').className = 'dp-tile' + (u && u.over ? ' warn' : '');
  $('dpPromo').innerHTML = `<span class="dp-t">Promo đã xài ${my(month)}</span><b class="dp-n">${!u ? '!' : upTo ? '$' + Math.round(u.spent).toLocaleString('en-US') : '—'}</b><span class="dp-s">${!u ? 'chưa đọc được' : !upTo ? 'tháng này chưa có số'
    : u.share === null ? 'chưa có target' : `<b>${Math.round(u.share * 100)}%</b> target $${Math.round(u.target).toLocaleString('en-US')}<span class="dp-bar"><i style="width:${Math.min(100, u.share * 100).toFixed(1)}%"></i></span>`}</span>`;
  $('dpPromo').title = upTo ? `Cả team, không tính SPT, đến hết ${dmy(upTo)}` : '';
}
// the tile that opens the budget of every PL
function budTile(title, n, text, cls){ $('dpBudFold').className = 'dp-tile bud ' + cls; $('dpBudFold').innerHTML = `<span class="dp-t">${title}</span><b class="dp-n">${n}</b><span class="dp-s">${text}</span><span class="dp-go">${$('dpBudCard').hidden ? 'Xem từng PL' : 'Đóng'}</span>`; }
function drawBudget(){
  const box = $('dpBudget');
  if(sumsError || !sums || !deals){ budTile('Ngân sách', sumsError ? '!' : '…', sumsError ? 'chưa đọc được' : 'đang tính', ''); if(sumsError || (sums && !deals)) box.innerHTML = notice(sumsError || 'Chưa đọc được kế hoạch deal nên chưa có ngân sách.'); return; }
  if(!vmBudget){ if(!box.innerHTML) box.innerHTML = '<div class="empty">Đang tính ngân sách, gồm cả VM deal…</div>'; return; }   // the levels come at once
  const b = budget(); levels = new Map(b.pls.map(p => [p.pl || '', p])); drawLevels();
  const day = R.today(new Date()).slice(0, 7), html = [...new Set([day, budgetMonth, ...sums.months, ...deals.filter(R.runs).flatMap(R.months), ...vmBudget.flatMap(d => d.start_date ? R.months(d) : [d.month])])].sort().reverse().map(m => `<option value="${m}">${my(m)}</option>`).join('');
  if($('dpBudMonth').was !== html) $('dpBudMonth').innerHTML = $('dpBudMonth').was = html;
  $('dpBudMonth').value = budgetMonth;
  const passed = b.pls.filter(p => R.LEVELS.indexOf(p.level) < 3).length, compared = b.pls.filter(p => p.level !== R.LEVELS[4]).length;
  budTile(`Ngân sách ${my(budgetMonth)}`, compared ? `${passed}<small> / ${compared} PL</small>` : '—', compared ? passed ? 'vượt target promo hoặc MKT' : 'không PL nào vượt target' : 'chưa có target để so', passed ? 'warn' : '');
  const at = box.querySelector('.tablewrap'), top = at && [at.scrollLeft, at.scrollTop];
  const past = sums.through && sums.through >= sums.month + '-01', spentTo = past ? (sums.through < b.to ? sums.through : b.to) : '';
  box.innerHTML = `${vmError ? notice('Chưa đọc được VM deal nên ngân sách bên dưới <b>chưa gồm VM deal</b>. Bấm Tải lại để thử lại.') : ''}<div class="hint">${spentTo ? `Đã chi tính đến hết ${dmy(spentTo)}` : 'Tháng này chưa có số đã chi'}${b.daysLeft ? `, còn lại ${b.daysLeft} ngày từ ${dmy(b.from)}` : ', tháng đã đủ số đã chi'}. ${R.LEVELS.map(l => [l, b.pls.filter(p => p.level === l).length]).filter(x => x[1]).map(([l, n]) => `${l}: <b>${n}</b>`).join(' · ')}</div>
    <div class="tablewrap sk-wrap dp-wrap dp-bud"><table><thead><tr><th>Main PL</th><th></th><th>Mức</th><th class="num">Promo dự kiến</th><th class="num">Target promo</th><th class="num">Chênh lệch promo</th><th class="num">Ads + promo dự kiến</th><th class="num">Target MKT</th><th class="num">Chênh lệch MKT</th></tr></thead>
    <tbody>${b.pls.map(p => `<tr><td><b>${plName(p)}</b></td><td><button type="button" class="btn small" data-pl="${esc(p.pl)}" aria-label="Chi tiết ngân sách ${plName(p)}">Chi tiết</button></td><td>${levelBadge(p)}${lackHtml(p)}</td>
      ${[p.promo, p.mkt].map(x => `<td class="num">${money(x.expected)}</td><td class="num">${money(x.target)}</td><td class="num">${over(p, x.diff)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const now = box.querySelector('.tablewrap'); if(top){ now.scrollLeft = top[0]; now.scrollTop = top[1]; }
}
function budgetDetail(pl){
  const b = budget(), p = b.pls.find(x => x.pl === pl), name = d => `<td><b>${esc(d.sku)}</b>${d.vm ? `<small> ${esc(d.asin)}</small>` : ''}</td><td>${d.vm ? `Kỳ ${my(d.month)}${d.status === 'accepted' ? '' : d.final === 'run' ? d.po ? ', Manual PO' : ', leader cho chạy lại' : d.final ? ', Manual PO chờ giá VM' : ', Manual PO chưa đồng ý'}` : esc(d.type)}</td><td>${d.start_date ? span(d) : 'chưa chọn'}</td>`;
  // the Vendor Central deals and the VM deals, each with its own sum
  const part = (is, title, second) => { const list = p.deals.filter(x => is(x.deal)), out = p.out.filter(x => is(x.deal));
    return `<h4>${title}: ${money(list.reduce((t, x) => t + x.cost, 0))}</h4>${list.length ? `<div class="tablewrap dp-wrap"><table><thead><tr><th>Deal góp vào</th><th>${second}</th><th>Ngày chạy</th><th class="num">Chi phí cả deal</th><th class="num">Số ngày được tính</th><th class="num">Tính vào tháng</th></tr></thead><tbody>${list.map(x => `<tr>${name(x.deal)}<td class="num">${money(x.deal.cost)}</td><td class="num">${x.days} / ${x.deal.days}</td><td class="num">${money(x.cost)}</td></tr>`).join('')}</tbody></table></div>` : '<p>Không có deal nào góp vào những ngày còn lại của tháng.</p>'}
    ${out.length ? `<div class="tablewrap dp-wrap"><table><thead><tr><th>Deal chưa được tính</th><th>${second}</th><th>Ngày chạy</th><th>Vì sao</th></tr></thead><tbody>${out.map(x => `<tr>${name(x.deal)}<td>${esc(x.why)}</td></tr>`).join('')}</tbody></table></div>` : ''}`; };
  if(!p || document.querySelector('dialog[open]')) return;
  dialog(`Ngân sách ${p.pl || 'Chưa có Main PL'} tháng ${my(sums.month)}`, `<div>${levelBadge(p)}</div>
    <div class="tablewrap dp-wrap"><table><thead><tr><th></th><th class="num">Đã chi</th><th class="num">Phần còn lại</th><th class="num">Dự kiến cả tháng</th><th class="num">Target</th><th class="num">Chênh lệch</th></tr></thead><tbody>${[['Ads', p.ads], ['Promo', p.promo], ['Ads + promo', p.mkt]].map(([t, x]) =>
      `<tr><td><b>${t}</b></td><td class="num">${money(x.spent)}</td><td class="num">${money(x.left)}</td><td class="num">${money(x.expected)}</td><td class="num">${money(x.target)}</td><td class="num">${over(p, x.diff)}</td></tr>`).join('')}</tbody></table></div>
    <p>Ads còn lại = Ads trung bình 15 ngày gần nhất × ${b.daysLeft} ngày còn lại. Promo còn lại = chi phí của các deal bên dưới trong những ngày đó.</p>
    ${part(d => !d.vm, 'Deal VC', 'Loại deal')}
    ${vmError ? notice('Chưa đọc được VM deal.') : part(d => d.vm && !d.final, 'VM deal, kỳ chưa khóa', 'Kỳ') + ([...p.deals, ...p.out].some(x => x.deal.final) ? part(d => !!d.final, 'VM deal, kỳ đã khóa', 'Kỳ') : '')}`, [['Đóng', close, true]]).classList.add('dp-wide');
}

// ---------------- uplift factors ----------------
async function loadFactors(){
  const me = ++factorsRun;
  let row = null, error = null;
  try { [row] = await Promise.all([(await V2.dealCalc()).factors(), DF.loadModels()]); } catch(e){ error = e; console.error(e); }
  if(me !== factorsRun) return;
  factors = row;
  factorsError = !error ? '' : `<b>Chưa tải được hệ số uplift</b> nên chưa tính được unit và chưa lưu được deal mới. ${error.cause && missingSchema(error.cause) ? 'Chạy <b>supabase_uplift_factors.sql</b> trong SQL Editor.' : 'Bấm Tải lại để thử lại.'}`;
  drawFactors();
}
function drawFactors(){
  $('dpNoFactors').innerHTML = factorsError ? notice(factorsError) : '';
  if(inFc() && deals) drawTable();
}
const factorsPage = {dialog, tell: (...a) => tell(...a), close: d => d.close(), confirmBox, send, lead, when, set: () => factors, suggest: () => fcShown.suggest, use: () => fcShown.use, DC: () => DC,
  saved: async (row, msg) => { if(row.model_id) await loadFactors(); else { factorsRun++; factors = DC.factorsOf(row); drawFactors(); } VmBudget.forget(); loadVmBudget(run); toast(msg); },
  conflict: async (open, msg) => { await loadFactors(); if(msg || !factors) say(notice(`<b>Chưa lưu hệ số.</b> ${esc(msg || 'Có người vừa đổi trước bạn.')} Xem bộ đang dùng rồi làm lại.`)); if(factors && V2.activeTab === 'plan') open(); }};

// ---------------- old plan ----------------
async function loadOld(){
  const me = ++oldRun;
  let rows, error = null;
  try { rows = await fetchAllRows(o => sb.from('deal_plan_old').select('row_no,sku,cells', o).order('row_no')); } catch(e){ error = e; console.error(e); }
  if(me !== oldRun) return;
  oldMissing = !!error && missingSchema(error);
  oldPlan = error ? null : rows.map(r => ({...r.cells, row_no: r.row_no, sku: r.sku}));
  oldError = !error ? '' : missingSchema(error) ? 'Chưa có bảng: chạy <b>supabase_deal_plan_old.sql</b> trong SQL Editor.' : `Chưa đọc được kế hoạch cũ: ${reason(error)} Bấm Tải lại để thử lại.`;
  if(deals && inOld()) drawFilters();
  drawTable();
}
function oldHtml(hit){
  if(oldError) return notice(oldError);
  if(!oldPlan) return '<div class="empty">Đang tải kế hoạch cũ…</div>';
  if(!oldPlan.length) return '<div class="empty">Chưa nạp kế hoạch cũ.</div>';
  const has = (d, k) => (d[k] ?? null) !== null, cols = OLD_COLS.filter(([k]) => oldPlan.some(d => has(d, k)));
  const [k, , number] = cols.find(c => c[0] === oldSort.key) || cols[1], cmp = compare(d => has(d, k) && (!number || typeof d[k] === 'number') ? d[k] : null, oldSort.dir);
  return `<div class="hint">Kế hoạch deal trong file Excel trước đây, giữ đúng như file. Chỉ để xem: không sửa được, không tính vào ngân sách và cảnh báo trùng ngày.</div>${hit.length
    ? tableHtml(cols, [...hit].sort((a, b) => cmp(a, b) || a.row_no - b.row_no), oldSort, ([key, , , cell], d) => has(d, key) ? asLink(d[key + '_url'], cell(d[key], d)) : '') : '<div class="empty">Không có dòng nào khớp bộ lọc.</div>'}`;
}

// ---------------- table of deals ----------------
// cols = [key, header, number?], by = the column it is sorted by and the direction, cell(column, row)
const headHtml = (cols, by) => cols.map(([k, label, num]) => !k ? '<th></th>' :
    `<th${num ? ' class="num"' : ''} aria-sort="${by.key === k ? by.dir > 0 ? 'ascending' : 'descending' : 'none'}"><button type="button" class="sk-sort" data-sort="${k}">${label}${by.key === k ? by.dir > 0 ? ' ▲' : ' ▼' : ''}</button></th>`).join('');
const tableHtml = (cols, list, by, cell, attr = () => '') => `<div class="tablewrap sk-wrap dp-wrap"><table><thead><tr>${headHtml(cols, by)}</tr></thead>
    <tbody>${list.map(d => `<tr${attr(d)}>${cols.map(c => `<td${c[2] ? ' class="num"' : ''}>${cell(c, d)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const compare = (by, dir) => (a, b) => { const x = by(a), y = by(b); if(x === y) return 0; if(x === null) return 1; if(y === null) return -1; return dir * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'vi')); };   // blanks last
function drawTable(){
  if(!deals) return;
  $('dpView').innerHTML = [['table', 'Kế hoạch'], ['forecast', 'Dự báo đúng tới đâu']].map(([v, label]) => `<button class="cv-btn${v === view ? ' active' : ''}" type="button" data-v="${v}" aria-pressed="${v === view}">${label}</button>`).join('');
  $('dpGroups').style.display = view !== 'table' ? 'none' : '';
  const vmRows = lockedDeals(), hit = [...deals.map(shown), ...vmRows].filter(d => passes(d) && found(d)), gone = hit.filter(d => d.removed_at), n = {plan: hit.length - gone.length, gone: gone.length}, oldRows = (oldPlan || []).filter(oldHit); n.old = oldPlan ? oldRows.length : '—';
  $('dpGroups').innerHTML = [['plan', 'Trong kế hoạch'], ['gone', 'Đã bỏ'], ['old', 'Kế hoạch cũ']].map(([g, label]) => `<button class="cv-btn${g === group ? ' active' : ''}" type="button" data-g="${g}" aria-pressed="${g === group}">${label} · ${n[g]}</button>`).join('');
  $('dpCols').innerHTML = [[false, 'Gọn'], [true, 'Đầy đủ']].map(([v, label]) => `<button class="cv-btn${v === full ? ' active' : ''}" type="button" data-c="${v}" aria-pressed="${v === full}" title="${v ? 'Mọi cột trên một bảng, kéo ngang để xem' : 'Mỗi deal một dòng, bấm vào dòng để xem chi tiết'}">${label}</button>`).join('');
  $('dpCols').style.display = view !== 'table' || group === 'old' ? 'none' : ''; $('dpHead').textContent = {table: group === 'old' ? 'Kế hoạch cũ' : 'Các deal', forecast: 'Dự báo đúng tới đâu'}[view];
  drawPhases(hit.filter(d => !d.removed_at)); drawClear();
  $('dpLate').innerHTML = (lateError ? notice(esc(lateError)) : '') + (salesError ? notice(salesError) : '') + (amzError ? notice(amzError) : '');
  $('dpThrough').innerHTML = !sales || inOld() ? '' : sales.through ? `Số bán thật tới hết ngày <b>${dmy(sales.through)}</b>, không tính hôm nay.` : 'Chưa có ngày nào có số bán.';
  $('dpWait').innerHTML = inOld() || inFc() ? '' : waitHtml();
  drawCalendar();
  if(inFc()){ drawFull([]); drawForecast(); loadSales(); loadAmazon(); loadForecast(); return; }
  const col = COLS.find(c => c[0] === sort.key), by = col[4] || (d => d[sort.key]);
  const cmp = compare(by, sort.dir);
  const list = hit.filter(d => !!d.removed_at === (group === 'gone') && (group !== 'plan' || !F.phase || phaseOf(d) === F.phase)).sort((a, b) => cmp(a, b) || (a.vm || b.vm ? !!a.vm - !!b.vm || (a.id < b.id ? -1 : 1) : b.id - a.id));
  drawFull(inOld() || group === 'gone' ? [] : list);
  const box = $('dpTable').querySelector('.tablewrap'), at = box && [box.scrollLeft, box.scrollTop];
  $('dpTable').innerHTML = inOld() ? oldHtml(oldRows) : list.length ? full ? tableHtml(COLS, list, sort, (c, d) => c[3](d), d => ` data-id="${d.id}"`) : shortHtml(list)
    : `<div class="empty">${group === 'gone' ? 'Không có deal nào đã bỏ' : 'Không có deal nào'}${[...deals, ...vmRows].some(d => !!d.removed_at === (group === 'gone')) ? ' khớp bộ lọc' : group === 'gone' ? '' : ' trong kế hoạch'}.</div>`;
  drawLevels(); const now = $('dpTable').querySelector('.tablewrap'); if(at && now){ now.scrollLeft = at[0]; now.scrollTop = at[1]; }
  loadSales(); loadAmazon();   // here, not in draw(): a filter alone can be the first to show a deal of a new US day
}
const say = html => { $('dpMsg').innerHTML = html; };
// the ASINs that wait for a price of the VM after the lock, by PL: in no sum and not in the table
function waitHtml(){
  const by = new Map(); locked.filter(d => d.final === 'wait').forEach(d => { const k = `${skuOf(d).main_pl || 'Chưa có Main PL'} (kỳ ${my(d.month)})`; by.set(k, (by.get(k) || 0) + 1); });
  return by.size ? `Manual PO chưa có trong bảng và ngân sách: ${[...by].map(([k, n]) => `${esc(k)} <b>${n} ASIN chờ giá VM</b>`).join(' · ')}. Leader nhập giá ở trang <a href="vm-deal.html">VM deal</a>.` : '';
}
// ---------------- a locked VM deal ----------------
// what the dialogs of VM deal (vm-offer.js, vm-locked.js) need of this page
const readNums = () => vmReading ||= INV.fresh([...skus.keys()], [...skus.values()].filter(s => !s.hidden).map(s => s.sku)).then(n => { vmNums = {skus: [...skus.values()], ...n}; }).catch(e => { console.error(e); vmReading = null; });
const vmPage = t => ({month: () => t.month, today: () => R.today(new Date()), lead, nums: () => vmNums, skus: () => skus, ready: readNums, busy: () => saving, can: () => false, events: () => events, eventName: r => (eventOf(r.event) || {}).name || r.eventName || '',
  say: msg => say(msg ? notice(esc(msg)) : ''), dialog: (title, body, buttons) => dialog(title, body, buttons.filter(b => b[2] !== 'left'), buttons.filter(b => b[2] === 'left').map(b => b.slice(0, 2))), dlgSay: (d, msg, calm) => tell(d, msg, !calm),
  ask: (title, body, label, name, args, done, fail, under) => { const box = confirmBox(title, body, label, () => send(box, () => sb.rpc(name, args), done, under)); }, saved: msg => { toast(msg); load(); }});
function onVm(b){
  const d = locked.find(x => R.vmId(x.month, x.asin) === b.dataset.vmid), t = d && lockedTerm(d);
  if(!t || saving || document.querySelector('dialog[open]')) return;
  (b.dataset.vm === 'open' ? VmOffer : VmLocked)[b.dataset.vm](t, vmPage(t));
}

// ---------------- dialogs ----------------
// title, body, buttons on the right ([label, handler, primary]), optional ones on the left. The same box as Chỉnh SKU
function dialog(title, body, buttons, left = []){
  const d = document.createElement('dialog');
  d.className = 'dpw-box sk-dlg'; d.setAttribute('aria-label', title);
  d.innerHTML = `<h3>${esc(title)}</h3>${body}<div class="dpw-msg" role="status"></div><div class="dpw-act"></div>`;
  const act = d.querySelector('.dpw-act');
  left.concat(buttons).forEach(([label, fn, pri], i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = pri ? 'pri' : i < left.length ? 'sk-del' : ''; b.onclick = () => fn(d); act.appendChild(b); });
  document.body.appendChild(d);
  d.oncancel = e => { if(saving) e.preventDefault(); };
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}
const tell = (d, msg, bad) => { const m = d.querySelector('.dpw-msg'); m.className = 'dpw-msg' + (bad ? ' bad' : ''); m.textContent = msg; };
const close = d => d.close();
// The last step before something is written: the button works a moment later, so one more Enter or a double click does nothing
function confirmBox(title, body, label, go){
  const d = dialog(title, body, [['Quay lại', close], [label, go, true]]), ok = d.querySelector('.pri');
  ok.disabled = true; setTimeout(() => { if(!saving) ok.disabled = false; }, 600);
  d.querySelector('.dpw-act button').focus();
  return d;
}
// call() = the database function, done(its answer) = once it is saved. d = the dialog it was asked from, under = the form below it; conflict(why) = somebody else was first: instead of reading the plan again
async function send(d, call, done, under, conflict){
  if(saving) return;
  saving = true;
  const buttons = d.querySelectorAll('.dpw-act button');
  buttons.forEach(b => { b.disabled = true; }); tell(d, 'Đang lưu…');
  let r;
  try { r = await call().abortSignal(AbortSignal.timeout(SAVE_WAIT)); } catch(e){ r = {error: e}; }
  saving = false;
  const {data, error, status} = r, unknown = error && (!status || !error.code || /^(08|57P|PGRST001)/.test(error.code));   // no answer: it may have been saved
  if(error && !unknown && error.code !== 'PT409'){
    console.error(error); buttons.forEach(b => { b.disabled = false; }); tell(d, 'Chưa lưu được: ' + String(error.message || error), true);
    return;
  }
  d.close(); if(under) under.close();
  if(!error){ say(''); done(data); return; }
  console.error(error);
  if(conflict && !unknown) return conflict(String(error.message));
  const read = await load();
  say(notice(!read ? `${unknown ? 'Không nhận được trả lời từ database, chưa biết đã lưu hay chưa' : 'Chưa lưu gì. ' + reason(error).replace(/\.$/, '')}, và chưa đọc lại được bảng. Bấm Tải lại rồi kiểm tra trước khi làm lại.` : unknown ? 'Không nhận được trả lời từ database, chưa biết đã lưu hay chưa. Bảng đã được đọc lại, kiểm tra trước khi làm lại.' : `Chưa lưu gì. ${reason(error)} Bảng đã lấy số mới nhất, xem lại rồi làm lại.`));
}

// ---------------- form: deal ----------------
// how: of R.work(), when the formula was used for exactly these numbers
function numbersHtml(d, how){
  const h = R.howText(how, d.units_per_day);
  const item = (label, v, note) => `<div><span>${label}</span><b>${v}</b>${note ? `<small>${note}</small>` : ''}</div>`;
  return `${badges(d) ? `<div>${badges(d)}</div>` : ''}
    <div class="sk-cm3"><span>CM3 tại giá deal, mỗi unit</span><b${d.cm3_deal < 0 ? ' class="bad"' : ''}>${or(d.cm3_deal, v => money(v))}</b>${d.cm3_deal === null ? '' : `<small>${pct(d.cm3_deal / d.price)} của giá deal</small>`}</div>
    <div class="dp-nums">${item('CM3 thường', or(d.cm3_normal, v => money(v)), or(d.cm3_normal, v => pct(v / d.normal_price)))}${item('Funding tối đa', or(d.max_funding, v => money(v)), 'để CM3 không âm')}${item('% giảm giá', off(d), or(d.price_now, v => 'giá đang bán ' + money(v)))}
      ${item('Uplift giảm giá', or(d.uplift_discount, times))}${item('Uplift ngoài giảm giá', times(d.uplift_type))}${item('Unit dự kiến', or(d.units, int), `${d.units_per_day.toFixed(1)} mỗi ngày × ${d.days} ngày${h ? ' ' + h.uplift : ''}`)}
      ${item('GMV dự kiến', or(d.gmv, v => money(v, 0)))}${item('Chi phí dự kiến', or(d.cost, v => money(v)), 'unit × funding')}</div>
    ${h ? `<p>${h.range ? `<b>${h.range.replace(/^t/, 'T')}</b> (8 trên 10 deal cũ nằm trong khoảng như vậy).` : ''}${h.weak.length ? ` Dễ lệch nhiều vì ${esc(h.weak.join(', '))}.` : ''}<br>Uplift ${h.uplift} = ${esc(h.parts)}.</p>` : ''}
    <p>Số bán trung bình của ${dmy(d.units_from).slice(0, 5)}–${dmy(d.units_to)}${d.price_source ? `, giá đang bán theo ${esc(d.price_source)}` : ''}, Ads ${pct(d.ads_rate)} GMV.</p>`;
}
// a deal that shares days with a Manual PO since before the lock keeps them: only new days or another SKU are looked at
const vmClash = (deal, old) => old && R.runs(old) && ['sku', 'start_date', 'end_date'].every(k => old[k] === deal[k]) ? [] : R.vmClash(vmDeals, deal), vmClashText = (deal, list) => list.some(v => v.final) ? `Trùng ngày với VM deal đã khóa của SKU ${deal.sku}: ${list.map(span).join(', ')}. Chọn ngày khác. VM deal đã khóa chỉ leader dời hoặc bỏ được` : `Trùng ngày với VM deal đã đồng ý của SKU ${deal.sku}: ${list.map(span).join(', ')}. Chọn ngày khác, hoặc đổi VM deal ở trang VM deal trước`;
const overlapHtml = list => list.length ? notice(`SKU này đã có deal trùng ngày: ${list.map(d => `<b>${esc(d.type)}</b> ${span(d)}`).join(', ')}. Vẫn lưu được.`) : '';
const options = (list, now, blank) => (blank === undefined ? '' : `<option value="">${blank}</option>`) + list.map(([v, label]) => `<option value="${esc(v)}"${String(v) === String(now ?? '') ? ' selected' : ''}>${esc(label ?? v)}</option>`).join('');

// waits for the numbers of a deal that are on their way to the database; false = another tab was opened meanwhile
async function stored(id){ if(storing.has(id)){ await storing.get(id); await null; if(V2.activeTab !== 'plan') return false; } return true; }
// while this dialog is open the numbers of the deal are not stored: that would make its version an old one
function hold(d, id){ editing = id; late = false; d.addEventListener('close', () => { editing = null; if(late){ late = false; fillAll(run, id); } }); }

// id = null: a new deal
async function editDeal(id){
  if(!await stored(id)) return;
  const old = id === null ? null : deals && deals.find(d => d.id === id);
  if(!deals || saving || document.querySelector('dialog[open]') || (id !== null && (!old || !canEdit(old)))) return;
  const now = new Date(), begun = !!old && R.started(old, R.today(now)), v = f => esc(old ? old[f] ?? '' : ''), cache = new Map();
  let seen = 0, busy = false;
  const d = dialog(old ? `Sửa deal ${old.type} của SKU ${old.sku}` : 'Thêm deal', `${begun ? '<p>Deal đã đến ngày bắt đầu: không đổi được SKU, và số dự kiến tính theo mức bán, giá đang bán, Ads và hệ số uplift lúc lưu deal.</p>' : ''}${old ? said(old).map(([t, who, at, what]) => notice(`<b>${what}</b> (${esc(who || 'Không rõ')}, ${when(at)}): ${esc(t)}`)).join('') : ''}${old && old.returned_at ? '<p>Sửa loại deal, ngày, giá deal, funding, SKU hoặc lý do rồi lưu thì nhãn "Leader trả về" mất.</p>' : ''}<div class="sk-form">
      <label>SKU<input id="dpf_sku" list="dpf_skus" value="${v('sku')}" autocomplete="off" maxlength="20" placeholder="Gõ SKU hoặc tên"${begun ? ' disabled' : ''}></label>
      <label>Loại deal<select id="dpf_type">${options(R.TYPES.map(t => [t]), old && old.type, 'Chọn loại…')}</select></label>
      <p class="wide" id="dpfSku"></p>
      ${EP.fields(events, old && old.event_id, 'dpf_event_id', 'dpfSlot')}
      <label class="dp-l">Ngày bắt đầu<input type="date" id="dpf_start_date" value="${v('start_date')}"></label><label>Ngày kết thúc<input type="date" id="dpf_end_date" value="${v('end_date')}"></label>
      <label class="dp-l">Giá deal ($)<input id="dpf_price" value="${v('price')}" inputmode="decimal" maxlength="12" autocomplete="off"></label><label>Funding ($ mỗi unit)<input id="dpf_funding" value="${v('funding')}" inputmode="decimal" maxlength="12" autocomplete="off"></label></div>
      <div id="dpfOver" role="status"></div><div id="dpfNums" class="dp-box" role="status"></div>
      <div class="sk-form"><label class="wide" id="dpfReasonBox">Lý do chạy dù CM3 âm<textarea id="dpf_reason" rows="2" maxlength="2000">${v('reason')}</textarea></label>
      <label>Trạng thái<select id="dpf_status">${options(R.STATUSES.map(s => [s]), old ? old.status : 'New')}</select></label><label>Mã promotion<input id="dpf_promo_code" value="${v('promo_code')}" maxlength="100" autocomplete="off"></label>
      <label class="wide">Link promo<input id="dpf_promo_link" type="url" value="${v('promo_link')}" maxlength="1000" autocomplete="off" placeholder="https://"></label>
      <label class="wide">Ghi chú<textarea id="dpf_note" rows="2" maxlength="2000">${v('note')}</textarea></label></div>
      <datalist id="dpf_skus">${[...skus.values()].filter(ownSku).map(s => `<option value="${esc(s.sku)}">${esc(s.product_name)}</option>`).join('')}</datalist>`,
    [['Hủy', close], ['Tiếp tục', next, true]], old ? [['Bỏ deal', () => removeDeal(old, d)]] : []);
  hold(d, id);
  // US midnight went by while the form was open: the stored average, price and Ads count from now on, so the form starts again
  const dayCame = () => { if(!old || R.started(old, R.today(new Date())) === begun) return false;
    say(notice(`Chưa lưu gì. Deal ${esc(old.type)} của SKU ${esc(old.sku)} vừa đến ngày bắt đầu (giờ US Pacific) nên cách tính số dự kiến đổi. Bấm Sửa để làm lại.`)); d.close(); return true; };
  const FIELDS = ['sku', 'type', 'event_id', 'start_date', 'end_date', 'price', 'funding', 'reason', 'status', 'promo_code', 'promo_link', 'note'];
  const form = () => Object.fromEntries(FIELDS.map(f => [f, $('dpf_' + f).value]));
  // the numbers of the deal as typed: those stored with it while none of its six inputs changed
  async function quote(deal){
    if(old && R.sameInputs(deal, old)) return {ok: true, numbers: nums(shown(old))};
    const at = R.loadAt(begun ? old.start_date : deal.start_date, new Date()), key = deal.sku + ' ' + R.today(at);
    if(!cache.has(key)){ const p = DC.load(deal.sku, at); cache.set(key, p); p.catch(() => cache.delete(key)); }
    return R.work(await cache.get(key), deal, begun ? old : null, DC, V3.cm3Calc);
  }
  const askReason = on => { $('dpfReasonBox').hidden = !on && !$('dpf_reason').value.trim(); };
  async function show(){
    const me = ++seen, f = form(), {deal} = R.read(f, DC), s = skus.get(deal.sku), last = s && R.lastEnd(deals, deal.sku, R.today(new Date()), id);
    $('dpfSku').innerHTML = !f.sku.trim() ? '' : !s ? `SKU ${esc(deal.sku)} không có trên dashboard.` : `${ownSku(s) ? '' : `<b class="dp-bad">SKU này không thuộc bạn.</b> `}<b>${esc(s.product_name)}</b><br>${esc([s.asin || 'chưa có ASIN', s.main_pl, s.pic].filter(Boolean).join(' · '))}<br>Deal gần nhất kết thúc: <b>${last ? dmy(last) : 'chưa có'}</b> ${V2.trendButton(s.sku, 'Xem sức bán')}`;
    const bad = DC.check(R.input(deal)), blank = ['sku', 'type', 'start_date', 'end_date', 'price', 'funding'].some(k => !f[k].trim());
    const vm = bad.some(e => /^(SKU|Ngày)/.test(e)) ? [] : vmClash(deal, old);
    $('dpfOver').innerHTML = (vm.length ? notice(`<b>Chưa lưu được.</b> ${esc(vmClashText(deal, vm))}.`) : '') + (bad.some(e => /^(SKU|Ngày)/.test(e)) ? '' : overlapHtml(R.overlaps(deals, deal, id)));
    if(blank || bad.length || !s){ askReason(false); $('dpfNums').innerHTML = `<p>${blank || !bad.length ? 'Điền SKU, loại deal, ngày, giá deal và funding để xem số dự kiến.' : bad.map(e => esc(e) + '.').join('<br>')}</p>`; return; }
    if(!$('dpfNums').querySelector('.sk-cm3')) $('dpfNums').innerHTML = '<p>Đang tính số dự kiến…</p>';
    let q;
    try { q = await quote(deal); } catch(e){ console.error(e); q = {ok: false, errors: ['Chưa tính được số dự kiến: ' + String((e && e.message) || e)]}; }
    if(me !== seen || !d.open) return;   // typed on meanwhile
    askReason(q.ok && q.numbers.cm3_deal < 0);
    $('dpfNums').innerHTML = q.ok ? numbersHtml(R.money({...deal, ...q.numbers}), q.how) : `<p>${q.errors.map(e => esc(e.replace(/\.?$/, '.'))).join('<br>')}</p>`;
  }
  const pick = EP.bind($('dpf_event_id'), $('dpfSlot'), $('dpf_start_date'), $('dpf_end_date'), () => events);
  let wait = 0;
  d.oninput = e => { if(busy) return; tell(d, '');
    pick(e.target);
    seen++; clearTimeout(wait); wait = setTimeout(show, 250); };
  show();

  const fail = errors => { tell(d, errors.map(e => e.replace(/\.?$/, '.')).join(' '), true);
    const f = {SKU: 'sku', 'Loại deal': 'type', 'Ngày bắt đầu': 'start_date', 'Ngày kết thúc': 'end_date', 'Giá deal': 'price', Funding: 'funding', 'Lý do': 'reason', 'Link promo': 'promo_link'}[errors[0].split(':')[0]]; if(f) $('dpf_' + f).focus(); };
  async function next(){
    if(busy || saving || dayCame()) return;
    const {deal, errors} = R.read(form(), DC), s = skus.get(deal.sku);
    if(!errors.length && !s) errors.push(`SKU: ${deal.sku} không có trên dashboard`);
    else if(!errors.length && !ownSku(s)) errors.push(`SKU: ${deal.sku} không thuộc bạn`);
    if(errors.length) return fail(errors);
    const fields = [...d.querySelectorAll('input, select, textarea, .dpw-act button')].filter(x => !x.disabled);
    busy = true; clearTimeout(wait); seen++; fields.forEach(x => { x.disabled = true; }); tell(d, 'Đang tính số dự kiến…');
    let q, why = '';
    try { cache.clear(); use(await readPlan()); q = await quote(deal); } catch(e){ console.error(e); why = String((e && e.message) || e); }   // the plan and the prices as they are now
    busy = false; fields.forEach(x => { x.disabled = false; });
    if(!d.open) return;
    const cur = old && deals.find(x => x.id === id);
    if(!why && old && (!cur || cur.removed_at || cur.version !== old.version)){ d.close(); draw(); say(notice(`Chưa lưu gì. Deal này vừa được ${esc((cur && cur.updated_by_name) || 'người khác')} đổi hoặc bỏ. Bảng đã lấy số mới nhất, xem lại rồi sửa lần nữa.`)); return; }
    if(!why && !q.ok) return fail(q.errors);
    if(why) return tell(d, `Chưa tính được số dự kiến nên chưa lưu được: ${why.replace(/\.?$/, '.')} Bấm Tiếp tục để thử lại.`, true);
    const full = R.money({...deal, ...q.numbers, event: eventName(deal) || null, return_reason: old && !R.settles(old, deal) ? old.return_reason : null, request_text: old && old.request_text});
    const vm = vmClash(deal, old);
    if(vm.length) return fail(['Ngày bắt đầu: ' + vmClashText(deal, vm)]);
    if(deal.event_id !== null && !eventOf(deal.event_id)) return tell(d, 'Event: event đã chọn không còn nữa, chọn lại.', true);
    $('dpfNums').innerHTML = numbersHtml(full, q.how);
    if(R.needsReason(full)){ askReason(true); return fail([`Lý do: CM3 tại giá deal đang âm (${money(full.cm3_deal)}), ghi lý do mới lưu được`]); }
    tell(d, '');
    const changes = R.diff(old && {...shown(old), event: eventName(old) || null}, full);
    if(old && !changes.length) return tell(d, 'Chưa có gì thay đổi.', true);
    const skip = old ? [] : ['cm3_deal', 'cm3_normal', 'units', 'gmv', 'cost', 'max_funding', 'uplift_discount', 'uplift_type', 'units_per_day', 'price_now', 'ads_rate', 'missing'];
    const box = confirmBox(old ? 'Lưu thay đổi?' : 'Lưu deal vào kế hoạch?', `<p>${esc(s.sku)} · ${esc(s.product_name)}. Deal thuộc tháng ${my(R.month(deal))}.</p>${overlapHtml(R.overlaps(deals, deal, id))}
      ${changesHtml(changes.filter(([f]) => !skip.includes(f)), !old)}${old && R.sameInputs(deal, old) ? '<p>Số dự kiến giữ như lúc lưu trước.</p>' : `<div class="dp-box">${numbersHtml(full, q.how)}</div>`}`, 'Xác nhận lưu',
      () => dayCame() ? box.close() : send(box, () => sb.rpc('save_deal', {p_id: id, p_version: old && old.version, p_deal: deal, p_numbers: q.numbers}), row => { put(row); group = 'plan';
        if(F.mine && !handle(row) && (!old || !deals.some(handle))) F.mine = false;   // a new deal, or the last one handled: back to the whole plan
        if(F.lost && !lost(row) && (!old || !everyDeal().some(lost))) F.lost = false;
        if(!found(row)) say(notice(`Đã lưu deal của SKU <b>${esc(row.sku)}</b>. Bảng đang không hiện deal này vì ô tìm nhanh ở đầu trang.`));
        else if(!F.mine && !F.lost && (!passes(row) || (F.phase && phaseOf(row) !== F.phase))) clearFilters();   // the deal just saved is on screen
        if(!C.place(row, calMonth)) calMonth = R.month(row);
        draw(); toast(old ? 'Đã lưu thay đổi' : 'Đã thêm deal vào kế hoạch'); }, d));
  }
}
function removeDeal(old, form){
  const s = skuOf(old), box = confirmBox('Bỏ deal khỏi kế hoạch?', `<p><b>${esc(old.type)}</b> của SKU <b>${esc(old.sku)}</b> ${esc(s.product_name)}, ${span(old)}.</p><p>Deal rời kế hoạch và vẫn xem được cùng lịch sử ở bộ lọc "Đã bỏ".</p>`, 'Bỏ deal',
    () => send(box, () => sb.rpc('remove_deal', {p_id: old.id, p_version: old.version}), row => { put(row); draw(); toast('Đã bỏ deal'); }, form));
}

// ---------------- a leader sends a deal back, or asks for something once it runs ----------------
async function sayOn(id){
  if(!await stored(id)) return;
  const old = deals && deals.find(d => d.id === id);
  if(!old || !lead() || !canEdit(old) || saving || document.querySelector('dialog[open]')) return;
  const begun = R.started(old, R.today(new Date())), had = (begun ? old.request_text : old.return_reason) || '', what = begun ? 'Yêu cầu' : 'Lý do trả về';
  const d = dialog(begun ? `Yêu cầu PIC xử lý deal ${old.type} của SKU ${old.sku}` : `Trả về deal ${old.type} của SKU ${old.sku}`, `<p>${span(old)}, PIC ${esc(skuOf(old).pic) || 'chưa có'}. ${begun ? 'Deal đã đến ngày bắt đầu nên không trả về được. PIC thấy yêu cầu này khi mở trang và xử lý trên Vendor Central.'
      : 'Deal ở lại kế hoạch với nhãn "Leader trả về" và chưa tính vào ngân sách, cho đến khi PIC sửa hoặc đến ngày chạy.'}</p><div class="sk-form"><label class="wide">${what}<textarea id="dpsText" rows="3" maxlength="2000">${esc(had)}</textarea></label></div>`,
    [['Hủy', close], [begun ? 'Lưu yêu cầu' : 'Trả về', () => {
      const t = $('dpsText').value.trim();
      if(!t || t === had){ $('dpsText').focus(); return tell(d, t ? 'Nội dung chưa đổi.' : `${what}: cần ghi nội dung.`, true); }
      send(d, () => begun ? sb.rpc('request_deal', {p_id: id, p_version: old.version, p_text: t}) : sb.rpc('return_deal', {p_id: id, p_version: old.version, p_reason: t}), row => { put(row); draw(); toast(begun ? 'Đã lưu yêu cầu' : 'Đã trả deal về'); });
    }, true]]);
  hold(d, id); $('dpsText').focus();
}
async function settle(id){
  if(!await stored(id)) return;
  const old = deals && deals.find(d => d.id === id);
  if(!old || !old.request_at || !canEdit(old) || saving || document.querySelector('dialog[open]')) return;
  const box = confirmBox('Đã xử lý yêu cầu?', `<p><b>${esc(old.type)}</b> của SKU <b>${esc(old.sku)}</b>, ${span(old)}.</p>${notice(`${esc(old.request_text)} (${esc(old.request_by_name || 'Không rõ')}, ${when(old.request_at)})`)}<p>Yêu cầu rời danh sách cần xử lý và vẫn xem được trong lịch sử.</p>`, 'Đã xử lý',
    () => send(box, () => sb.rpc('settle_deal_request', {p_id: id, p_version: old.version}), row => { put(row); draw(); toast('Đã xử lý yêu cầu'); }));
  hold(box, id);
}

// ---------------- history ----------------
const AS = {price: v => money(v), funding: v => money(v), cm3_deal: v => money(v), cm3_normal: v => money(v), cost: v => money(v), max_funding: v => money(v), price_now: v => money(v), gmv: v => money(v, 0), units: int, units_per_day: v => (+v).toFixed(1),
  ads_rate: pct, uplift_discount: times, uplift_type: times, start_date: dmy, end_date: dmy};
const valueText = (f, v) => v === null || v === '' ? '<i>trống</i>' : esc((AS[f] || String)(v));
const changesHtml = (list, fresh) => `<div class="tablewrap"><table><thead><tr><th>Mục</th>${fresh ? '<th>Giá trị</th>' : '<th>Đang có</th><th>Đổi thành</th>'}</tr></thead><tbody>${list.map(([f, a, b]) =>
  `<tr><td>${R.LABEL[f]}</td>${fresh ? '' : `<td class="sk-why">${valueText(f, a)}</td>`}<td class="sk-why"><b>${valueText(f, b)}</b></td></tr>`).join('')}</tbody></table></div>`;
const ACTION = {create: 'tạo deal', edit: 'sửa deal', fill: 'mở trang, dashboard tính thêm số còn thiếu', remove: 'bỏ deal', return: 'trả deal về', request: 'ghi yêu cầu', settle: 'đánh dấu yêu cầu đã xử lý'};
async function showLog(id){
  const deal = deals.find(d => d.id === id), d = dialog(`Lịch sử deal ${deal.type} của SKU ${deal.sku}`, '<div class="dp-log" id="dpLog"><p>Đang tải lịch sử…</p></div>', [['Đóng', close, true]]);
  try {
    const rows = await fetchAllRows(o => sb.from('deal_plan_log').select('id,changed_at,action,old_value,new_value,changed_by_name', o).eq('deal_id', id).order('id'));
    if(d.open) $('dpLog').innerHTML = rows.reverse().map(r => `<section><p><b>${esc(r.changed_by_name || 'Không rõ')}</b> ${ACTION[r.action] || esc(r.action)} · ${when(r.changed_at)}</p>
      <div class="tablewrap"><table><thead><tr><th>Mục</th><th>Giá trị cũ</th><th>Giá trị mới</th></tr></thead><tbody>${r.action === 'remove' ? '<tr><td>Deal</td><td>Trong kế hoạch</td><td><b>Đã bỏ</b></td></tr>'
        : R.diff(r.old_value, r.new_value).map(([f, a, b]) => `<tr><td>${R.LABEL[f]}</td><td class="sk-why">${valueText(f, a)}</td><td class="sk-why"><b>${valueText(f, b)}</b></td></tr>`).join('')}</tbody></table></div></section>`).join('');
  } catch(e){ console.error(e); if(d.open) $('dpLog').innerHTML = notice(`Chưa đọc được lịch sử: ${reason(e)}`); }
}

// ---------------- events ----------------
// the dialogs are those of event-pick.js, the same as on VM deal
const eventBox = EP.manage({events: () => events, dialog, tell: (d, text) => tell(d, text, !!text), close, confirm: confirmBox, read: R.readEvent, save: (d, rpc, args, ok, under) => send(d, () => sb.rpc(rpc, args), ok, under),
  saved: e => { events = EP.sort(events.filter(x => x.id !== e.id).concat(e)); draw(); }, removed: old => { events = events.filter(x => x.id !== old.id); deals.forEach(x => { if(x.event_id === old.id) x.event_id = null; }); draw(); }});

// ---------------- page ----------------
const RULES = 'Số dự kiến được tính lúc lưu và giữ nguyên khi giá, số bán hay cost đổi sau đó; sửa SKU, loại, ngày, giá deal hoặc funding thì tính lại.<br>• <b>BAU</b> = mức trung bình mỗi ngày trong 30 ngày trước deal, chỉ lấy ngày không có funding và còn hàng. Ngày hết hàng: tồn kho bằng 0 và không bán được, hoặc bán dưới 15% mức thường ngày của SKU bán từ 7 unit mỗi ngày.<br>• <b>Uplift</b> = trong deal gấp mấy lần BAU, tính riêng cho Unit, GV (glance views) và CR (unit ÷ GV).<br>• <b>Promo đã chi</b> = mọi promo của SKU trong những ngày deal chạy; chi phí VM chỉ tính ở VM Deal.<br>• <b>CM3 thật</b> (khi deal xong) = cùng cách tính với CM3 dự kiến, nhưng dùng giá bán trung bình, Ads và promo thật của SKU trong các ngày deal chạy. Âm là <b>Lỗ thật</b>.<br>• <b>Trên Amazon</b> = badge, coupon và giá Keepa đọc mỗi ngày một lần. Hai lần đọc liền nhau không thấy: Best Deal, PED có nhãn <b>Mất badge</b>; Coupon, VPC có nhãn <b>Mất coupon</b>. Lần không đọc được thì bỏ qua.<br>• <b>Unit</b> = số bán trung bình 15 ngày × số ngày × uplift giảm giá × uplift loại deal. Leader đổi hai hệ số này ở nút <b>Dự báo đúng tới đâu</b>; deal đã lưu giữ số cũ.<br>• <b>Chi phí</b> = unit × funding mỗi unit.<br>• Deal thiếu cost hoặc thiếu giá đang bán có nhãn, và tự có số khi SKU đủ dữ liệu.<br><b>VM Deal</b> trong bảng là các ASIN "Sẽ chạy" của những kỳ đã khóa, chỉ leader sửa hoặc bỏ được. Chi phí VM thật = funding mỗi unit × unit khách đặt của từng ngày.<br>Deal thuộc tháng của ngày bắt đầu, ngày tính theo giờ US Pacific.';
const FACTS = 'Mỗi deal đã xong được so: thật bán gấp mấy lần, và hai bảng hệ số đang dùng cho ra gấp mấy lần.<br>• <b>Thật cho thấy</b> = hệ số đang dùng × số ở giữa của (thật ÷ dự kiến). Số ở giữa: xếp các deal từ thấp đến cao rồi lấy deal đứng giữa, nên một deal bán đột biến không kéo lệch.<br>• <b>Trong deal bán gấp</b> = số ở giữa của unit mỗi ngày trong deal ÷ unit mỗi ngày của 15 ngày trước đó. Số này gồm cả phần do giảm giá, không dùng làm hệ số.<br>• Mỗi bảng được tính như thể bảng kia đã đúng. Vì vậy chỉ đổi một bảng.<br>• Dòng có dưới 5 deal thì chưa đưa ra hệ số.';
const BUDGET = 'Ngân sách của cả Main PL trong một tháng, không tính hàng SPT. Bộ lọc của bảng deal không đổi phần này.<br>• <b>Promo dự kiến</b> = promo đã chi + chi phí các deal trong những ngày còn lại (chi phí mỗi deal chia đều theo ngày).<br>• <b>Ads dự kiến</b> = Ads đã chi + Ads trung bình 15 ngày gần nhất × số ngày còn lại.<br>• So với target thường của tháng, không dùng stretch. Bằng đúng target là không vượt.<br>• Không tính SKU đang ẩn, deal đã bỏ, Cancelled, Rejected, và deal bị trả về chưa đến ngày chạy.<br>Vượt ngân sách chỉ là cảnh báo, vẫn lưu deal được.';
function build(page){
  const box = ([, id, label]) => `<div class="fld"><label for="${id}">${label}</label><select id="${id}"><option value="">Tất cả</option></select></div>`;
  page.innerHTML = `<div class="dp-top"><div class="cv-toggle seg" id="dpView" role="group" aria-label="Cách xem"></div><div class="dp-top-act">${lead() ? '<button class="btn" type="button" id="dpEvents">Event</button>' : ''}${canAdd() ? '<button class="btn primary" type="button" id="dpAdd">+ Thêm deal</button>' : ''}</div></div>
    <div id="dpNoFactors" role="status"></div><div id="dpOwes" role="status"></div>
    <div class="dp-tiles"><div id="dpPhases" role="group" aria-label="Lọc theo giai đoạn"></div><div id="dpTodo" class="dp-tile" role="status"></div><div id="dpPromo" class="dp-tile"><span class="dp-t">Promo đã xài</span><b class="dp-n">…</b></div><button type="button" id="dpBudFold" class="dp-tile bud" aria-controls="dpBudCard"></button></div>
    <div class="card" id="dpBudCard" hidden><div class="sk-head"><h3>Ngân sách theo Main PL ${window.tipI ? tipI(BUDGET) : ''}</h3><div class="sk-tools"><div class="fld"><label for="dpBudMonth">Tháng ngân sách</label><select class="sk-sel" id="dpBudMonth"></select></div></div></div>
      <div id="dpBudget"><div class="empty">Đang tính ngân sách…</div></div></div>
    <div class="card" id="dpCalCard" hidden><div id="dpCal"></div></div>
    <div class="card dp-main"><div class="dp-main-h"><h3><span id="dpHead">Các deal</span> ${window.tipI ? tipI(`Deal Vendor Central và VM deal đã khóa. ${canAdd() ? lead() ? 'Bạn nhập và sửa được deal của mọi SKU.' : 'Bạn nhập và sửa được deal các SKU của mình.' : 'Bạn xem được kế hoạch, không sửa được.'}<br>• ${RULES}`) : ''}</h3>
        <div class="cv-toggle" id="dpGroups" role="group" aria-label="Phần của kế hoạch"></div><div class="cv-toggle seg" id="dpCols" role="group" aria-label="Số cột"></div></div>
      <div class="filterbar"><div class="fld dp-find"><label for="dpQ">Tìm SKU</label><input type="text" id="dpQ" placeholder="SKU, ASIN hoặc tên" autocomplete="off"></div>
        ${FILTERS.filter(f => !MORE.includes(f[0])).map(box).join('')}
        <div class="dp-fbtn"><button class="btn small" id="dpMoreBtn" type="button" aria-expanded="false" aria-controls="dpMore">Bộ lọc khác</button><button class="btn small" id="dpClear" type="button" hidden>Xóa lọc</button><button class="btn small" id="dpReload" type="button">↻ Tải lại</button></div>
        <div id="dpMore" hidden>${FILTERS.filter(f => MORE.includes(f[0])).map(box).join('')}</div></div>
      <div class="v2-note sk-msg" id="dpMsg" role="status"></div><div class="sk-msg" id="dpLate" role="status"></div><div class="hint" id="dpWait"></div>
      <div id="dpTable"><div class="empty">Đang tải kế hoạch deal…</div></div>
      <div class="dp-notes"><div class="hint" id="dpThrough"></div><div class="hint" id="dpFull"></div></div></div>`;
  calMonth = R.today(new Date()).slice(0, 7);
  FILTERS.forEach(([k, id]) => { $(id).onchange = e => { chosen()[k] = e.target.value; if(k === 'month' && !inOld() && /^\d{4}-\d\d/.test(e.target.value)){ calMonth = e.target.value.slice(0, 7); cm3All = false; } drawTable(); }; });   // the calendar goes to the month of the table
  $('dpTodo').onclick = e => { const vm = e.target.closest('[data-vm]'); if(vm) return onVm(vm);
    const to = e.target.closest('[data-lost]') ? 'lost' : e.target.closest('[data-mine]') ? 'mine' : ''; if(!to || !deals) return;
    const on = !F[to]; F.mine = F.lost = false; F[to] = on; clearFilters(); group = 'plan'; view = 'table'; draw(); const b = $('dpTodo').querySelector(`[data-${to}]`); if(b) b.focus(); };
  // the budget of every PL opens from its tile; the choice is kept in this browser
  const fold = shut => { $('dpBudCard').hidden = shut; $('dpBudFold').setAttribute('aria-expanded', String(!shut)); const go = $('dpBudFold').querySelector('.dp-go'); if(go) go.textContent = shut ? 'Xem từng PL' : 'Đóng'; };
  let shut = true; try { shut = localStorage.getItem('dp-budget') !== 'open'; } catch(e){} fold(shut);
  $('dpBudFold').onclick = () => { shut = !shut; fold(shut); try { localStorage.setItem('dp-budget', shut ? 'shut' : 'open'); } catch(e){} };
  $('dpBudMonth').onchange = e => { budgetMonth = e.target.value; loadBudget(); };
  $('dpBudget').onclick = e => { const b = e.target.closest('[data-pl]'); if(b && deals && sums) budgetDetail(b.dataset.pl); };
  $('dpPhases').onclick = e => { const b = e.target.closest('[data-phase]'); if(!b || !deals) return; const k = b.dataset.phase; F.phase = F.phase === k ? '' : k; drawTable(); $('dpPhases').querySelector(`[data-phase="${k}"]`).focus(); };
  $('dpMoreBtn').onclick = () => { const on = $('dpMore').hidden; $('dpMore').hidden = !on; $('dpMoreBtn').setAttribute('aria-expanded', String(on)); };
  $('dpClear').onclick = () => { if(!deals) return; if(inOld()) Object.keys(OF).forEach(k => { OF[k] = ''; }); else { F.mine = F.lost = false; clearFilters(); } draw(); $('dpQ').focus(); };
  $('dpCols').onclick = e => { const b = e.target.closest('[data-c]'); if(!b || !deals) return; full = b.dataset.c === 'true'; try { localStorage.setItem('dp-cols', full ? 'full' : 'short'); } catch(e){} drawTable(); $('dpCols').querySelector('.active').focus(); };
  $('dpOwes').onclick = e => { const vm = e.target.closest('[data-vm]'); if(vm) onVm(vm); };
  $('dpQ').oninput = e => { chosen().q = e.target.value; drawTable(); };
  $('dpReload').onclick = () => { V2.clearMemo(); say(''); load(); };
  $('dpGroups').onclick = e => { const b = e.target.closest('[data-g]'); if(b && deals){ group = b.dataset.g; drawFilters(); drawTable(); $('dpGroups').querySelector('.active').focus(); } };
  $('dpView').onclick = e => { const b = e.target.closest('[data-v]'); if(!b || !deals) return;
    view = b.dataset.v;
    drawFilters(); drawTable(); $('dpView').querySelector('.active').focus(); };
  if($('dpAdd')) $('dpAdd').onclick = () => editDeal(null);
  if($('dpEvents')) $('dpEvents').onclick = () => { if(deals) eventBox.list(); };
  V2.hoverCard($('dpTable'), productOf); V2.hoverCard($('dpCal'), productOf);
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch(e){} };
  $('dpCal').onclick = e => {
    const at = k => e.target.closest(`[data-${k}]`), dl = at('deal'), c3 = at('cm3'), op = at('open'), mv = at('step') || at('now');
    if(dl) return showDeal(dl.dataset.deal);
    if(c3) return showDeal(c3.dataset.cm3);
    if(op){ const pl = op.dataset.open; if(!opened.delete(pl)) opened.add(pl); }
    else if(at('cm3all')) cm3All = !cm3All;
    else if(at('cal')){ calShut = !calShut; keep('dp-cal', calShut ? 'shut' : 'open'); }
    else if(mv){ cm3All = false; calMonth = mv.dataset.step ? C.step(calMonth, +mv.dataset.step) : R.today(new Date()).slice(0, 7); }
    else return;
    drawCalendar(); if(!$('dpCal').contains(document.activeElement)) $('dpCal').querySelector('[data-step]').focus();
  };
  $('dpTable').onclick = e => {
    const s = e.target.closest('[data-sort]'), ed = e.target.closest('[data-edit]'), lg = e.target.closest('[data-log]'), sy = e.target.closest('[data-say]'), st = e.target.closest('[data-settle]'), ac = e.target.closest('[data-actual]'), vm = e.target.closest('[data-vm]');
    if(vm) onVm(vm);
    const sh = e.target.closest('[data-shut]'); if(sh){ const pl = sh.dataset.shut; if(!shutPls.delete(pl)) shutPls.add(pl); drawTable(); $('dpTable').querySelector(`[data-shut="${CSS.escape(pl)}"]`).focus({preventScroll: true}); return; }
    const row = e.target.closest('.dp-row'), key = row && row.dataset.id;   // a click anywhere on a deal opens what is under it, one on a button does what it says
    if(row && (e.target.closest('[data-row]') || (!e.target.closest('button, a') && !String(getSelection())))){ if(!openRows.delete(key)) openRows.add(key); drawTable(); $('dpTable').querySelector(`[data-row="${CSS.escape(key)}"]`).focus({preventScroll: true}); return; }
    if(s){ const k = s.dataset.sort, [by, cols] = inOld() ? [oldSort, OLD_COLS] : [sort, COLS]; by.dir = by.key === k ? -by.dir : cols.find(c => c[0] === k)[2] ? -1 : 1; by.key = k; drawTable(); $('dpTable').querySelector(`[data-sort="${k}"]`).focus(); }
    if(ed) editDeal(+ed.dataset.edit);
    if(lg) showLog(+lg.dataset.log);
    if(sy) sayOn(+sy.dataset.say);
    if(st) settle(+st.dataset.settle);
    if(ac) showActual(ac.dataset.actual);
    const fo = e.target.closest('[data-fcmonth], [data-fctype], [data-fcoff]'); if(fo) showForecast(fo);
    const fb = e.target.closest('[data-factors]'); if(fb && !saving) DF.edit(fb.dataset.factors, factorsPage);
    if(e.target.closest('[data-factorlog]') && !saving) DF.log(factorsPage);
    const mb = e.target.closest('[data-model]'); if(mb) DF.showModel(mb.dataset.model, factorsPage);
    const ub = e.target.closest('[data-usemodel], [data-tables]'); if(ub && !saving) DF.useModel(ub.dataset.usemodel ?? null, factorsPage);
    if(e.target.closest('[data-fcpeak]')){ noPeak = !noPeak; drawTable(); }
  };
}
// again = the page is open already and only the quick search of the top bar changed
function render(again){
  if(!$('dpTable')) build($('view-plan'));
  if(again){ F.mine = F.lost = false; if(deals) draw(); } else if(!saving) load();
}
window.DPL = {render};
})();
