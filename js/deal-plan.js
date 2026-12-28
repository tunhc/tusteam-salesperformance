// Kế hoạch deal (window.DPL): the shared plan of Vendor Central deals. A PIC enters, changes and removes the deals of their own SKUs, a
// leader or manager those of every SKU and the events; everybody else reads. A leader or manager can also send a deal back, or ask for
// something once it runs. The VM deals that run in a locked month are in the same table, read from vm_deal_asins; a leader or manager changes them with vm-locked.js. Above the plan stands the budget of a month by Main PL, with the VM deals (vm-budget.js). The expected numbers come from the deal calculator
// (V2.dealCalc) and are stored with the deal, so they stay as they were when it was saved.
// The deals of the old Excel plan (supabase_deal_plan_old.sql) stand among the others (DealRules.oldRow): to look at only, in no budget and not in the CM3 chart, because the file has no expected units and no CM3.
// What the deals really sold, their uplift against BAU and what they brought comes from deal_sales() every time the page opens and is stored nowhere; the comparison is in deal-actual.js.
// What Amazon shows for them (badge, coupon, price, BSR) comes from deal_amazon() the same way; what it means is in deal-amazon.js (DealAmazon).
// The calendar above the table shows the plan of one month as bars by Main PL, with the accepted VM deals, to look at only: deal-calendar.js (DealCalendar). Below it the CM3 of every deal without and with the deal: deal-charts.js (DealCharts).
// The uplift comes from a formula learned every month from the deals of the past (DealCalc.formula). Without it no units are worked out and no new deal is saved.
// The rules are in deal-rules.js (DealRules), the tables and the only way to write them in supabase_deal_plan.sql.
// Loaded by v2.js the first time the tab opens; it reads the plan again every time the tab opens.
(function(){
'use strict';
const {esc, toast, missingSchema, matchGS} = V2.h, R = window.DealRules, A = window.DealActual, Z = window.DealAmazon, C = window.DealCalendar, CH = window.DealCharts, EP = window.EventPick, FP = window.FilterPick, VQ = window.VmQuote;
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
const off = d => d.price === null ? '—' : or(d.price_now, now => pct(1 - d.price / now));
const linkHtml = d => /^https?:\/\//i.test(d.promo_link || '') ? `<a href="${esc(d.promo_link)}" target="_blank" rel="noopener noreferrer">Mở link</a>` : d.old && d.promo_link ? esc(d.promo_link) : '—';
const text = v => v ? `<div class="dp-text">${esc(v)}</div>` : '—';
const badges = d => R.labels(d).map(l => `<span class="badge ${l === R.SAID ? 'red' : 'amber'}">${esc(l)}</span>`).join(' ');
// the labels in the table: what the sales say, then those of the plan
const lateLabel = d => { const r = result(d), z = amazon(d); return [...(z && z.label ? [z.label] : []), ...(r && r.loss ? [A.LOSS] : [])]; }, allLabels = d => [...lateLabel(d), ...R.labels(d)];
const tableBadges = d => [...lateLabel(d).map(l => `<span class="badge red">${l}</span>`), badges(d)].filter(Boolean).join(' ');
// what a leader wrote on the deal, with who and when
const said = d => [d.returned_at && [d.return_reason, d.returned_by_name, d.returned_at, R.SAID], d.request_at && [d.request_text, d.request_by_name, d.request_at, R.SAID]].filter(Boolean);
const saidHtml = d => said(d).map(([t, who, at]) => `<div class="dp-text">${esc(t)}<small>\n${esc(who || 'Không rõ')} · ${when(at)}</small></div>`).join('');
const notice = html => `<div class="notice" role="alert"><span>${html}</span></div>`;
const reason = e => esc(String((e && e.message) || e).replace(/\.?$/, '.'));

// ---------------- data ----------------
let deals = null, vmDeals = [], events = [], skus = new Map(), DC = null, run = 0, saving = false, group = 'plan', lateError = '';
let live = new Map();   // id → a deal that lacks numbers, with those found now that are not stored
let editing = null, late = false; const storing = new Map();   // the deal in the open form; were its numbers left for later; id → the numbers of a deal on their way to the database
let sums = null, tileSums = new Map(), sumsError = '', budgetMonth = '', tileMonths = [], budgetRun = 0, boxes = null;   // the answer of deal_budget() for the month of the budget, and by month {data} or {error} for the promo tile: the months of the filter, else this month
let locked = [], vmLate = new Map(), vmNums = null, vmReading = null;   // VmQuote.term() of what runs or waits for a price in every locked month, with its month; the CM3 found for those locked without cost; stock and arrivals, read when the first VM deal is opened
let vmBudget = null, vmError = false;   // the VM deals of the budget, null = not read yet; true = they could not be read
const F = {pic: null, pl: [], month: [], type: [], event: [], status: [], label: [], phase: '', mine: false, lost: false}, sort = {key: 'start_date', dir: -1};   // pic null = not chosen yet; mine = only the deals with an open word of the leader (handle), short = only those that sell too little, lost = only those without their badge or coupon
let sales = null, salesError = '', salesRun = 0, salesFor = '', seenActual = new WeakMap(), seenRise = new WeakMap(), seenResult = new WeakMap(), seenDay = '';   // what the deals sold (DealActual.read); the deals it was asked for last; the comparisons and results worked out so far, on that US day
let amz = null, amzError = '', amzRun = 0, amzFor = '', seenAmz = new WeakMap(), seenAmzDay = '';   // the same for what Amazon shows (DealAmazon.read)
let calMonth = '', vmEvents = null; let cm3All = false, cm3Shut = true; try { cm3Shut = localStorage.getItem('dp-cm3') !== 'open'; } catch(e){}   // the month of the calendar; event of a VM deal by month and SKU, null = not read; every deal in the CM3 chart, or the first ones; that chart folded
let oldDeals = [], oldError = '';   // the deals of the old Excel plan, as rows of the plan. Not in `deals`: nobody changes them and no budget has them
const lead = () => !!window.ttIsLead && ttIsLead(), mine = () => window.ttMyPic ? ttMyPic() : '';
const skuOf = d => skus.get(d.sku) || {}, ownSku = s => lead() || (!!mine() && !!s && s.pic === mine()), canEdit = d => !d.old && !d.removed_at && ownSku(skus.get(d.sku));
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
const handle = d => R.toHandle(d) && (!mine() || skuOf(d).pic === mine());

// the accepted VM deals, and those that run in a locked month: no Vendor Central deal on their days (the database refuses it too, deal_vs_vm in supabase_vm_quote.sql)
const readLocked = () => fetchAllRows(o => sb.from('vm_deal_asins').select(VmLocked.COLS, o).in('final', ['run', 'wait']).order('month').order('asin')).catch(e => { if(missingSchema(e)) return []; throw e; });
const readVm = () => fetchAllRows(o => sb.from('vm_deal_asins').select('month,asin,sku,final,start_date,end_date,numbers', o).or('status.eq.accepted,final.eq.run').order('month').order('asin')).then(list => list.filter(d => !d.final || d.final === 'run')).catch(e => { if(missingSchema(e)) return []; throw e; });
async function readPlan(){
  const all = (table, cols) => fetchAllRows(o => sb.from(table).select(cols, o).order('id'));
  const [d, e, v, k, o] = await Promise.all([all('deal_plan', DEAL_COLS), all('deal_events', EP.COLS), readVm(), readLocked(), readOld()]);
  return {d, e, v, k, o};
}
// never fails: the plan is there without them. A row without days is no deal yet and stays in the database only
async function readOld(){
  oldError = '';
  try { return (await fetchAllRows(o => sb.from('deal_plan_old').select('row_no,sku,cells', o).order('row_no'))).map(R.oldRow).filter(Boolean); }
  catch(e){ console.error(e); oldError = missingSchema(e) ? 'Chưa có deal của file Excel cũ: chạy <b>supabase_deal_plan_old.sql</b> trong SQL Editor.' : `Chưa đọc được deal của file Excel cũ nên bảng và lịch <b>còn thiếu các deal đó</b>: ${reason(e)} Bấm Tải lại để thử lại.`; return []; }
}
// what was read becomes the plan on screen, all at once. A row changed on this page while the plan was read is newer than what was read
function use({d, e, v, k, o}){
  vmDeals = v; locked = k; oldDeals = o;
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
  salesFor = amzFor = ''; loadBudget(); loadFormula();
  try {
    const [plan, s, c] = await Promise.all([readPlan(), fetchAllRows(o => sb.from('skus').select('sku,asin,product_name,main_pl,sub_pl,pic,channel,lifecycle,salable_y4a,salable_amz', o).order('sku')), V2.dealCalc()]);
    if(me !== run) return true;
    live = new Map(); vmLate = new Map(); vmNums = vmReading = null; use(plan); skus = new Map(s.map(x => [x.sku, {...x, hidden: isInactiveSku(x)}])); DC = c;
    if(F.pic === null) asOpened();
    draw();
    fillAll(me); loadVmBudget(me); fillLocked(me); loadImages(me);
    return true;
  } catch(e){
    if(me !== run) return true;
    console.error(e); deals = null; listed = []; drawExport(); $('dpTodo').innerHTML = $('dpPhases').innerHTML = $('dpOwes').innerHTML = ''; drawBudget();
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
  if(!only) lateError = ''; if(failed) lateError = `Chưa đọc được giá bán, cost hoặc công thức uplift để tính lại ${failed} deal đang thiếu số. Bấm Tải lại để thử lại.`;
  if(bySku.size) draw();
}
const nums = d => Object.fromEntries(NUMS.map(f => [f, d[f]]));
function put(row){ const i = deals.findIndex(d => d.id === row.id); if(i < 0) deals.push(row); else deals[i] = row; live.delete(row.id); }

// ---------------- table ----------------
// The VM deals of the locked months. Not in `deals`: the budget takes them from vmBudget, so each is there once
const lockedTerm = d => ({...VQ.term([d], [], new Map(), skus)[0], month: d.month}), lockedRows = () => locked.filter(d => d.final === 'run').map(d => R.vmRow(lockedTerm(d), d.cm3 === null ? vmLate.get(VmLocked.keyOf(d)) : null));
let rowsOf = {};   // the rows made last and what they were made of: a row stays the same one, so its comparison is worked out once
const lockedDeals = () => { if(rowsOf.locked !== locked || rowsOf.late !== vmLate || rowsOf.skus !== skus) rowsOf = {locked, late: vmLate, skus, rows: lockedRows()}; return rowsOf.rows; };
const everyDeal = () => [...deals.map(shown), ...lockedDeals(), ...oldDeals];
const vmButton = (what, t, label, pri) => `<button type="button" class="btn small${pri ? ' primary' : ''}" data-vm="${what}" data-vmid="${esc(R.vmId(t.month, t.asin))}" aria-label="${label} VM deal của SKU ${esc(t.sku)}">${label}</button>`;
const actualButton = d => sold(d) || seen(d) ? `<button type="button" class="btn small" data-actual="${esc(d.id)}" aria-label="Số thật từng ngày của deal ${esc(d.type)}, SKU ${esc(d.sku)}">Số thật</button>` : '';
// what a leader says about a deal; the same button changes it later
const sayButton = d => !lead() || d.vm || !canEdit(d) || !R.runs(d) ? '' : `<button type="button" class="btn small" data-say="${d.id}" aria-label="Góp ý cho PIC về deal ${esc(d.type)} của SKU ${esc(d.sku)}">${(R.started(d, R.today(new Date())) ? d.request_at : d.returned_at) ? 'Sửa góp ý' : 'Góp ý cho PIC'}</button>`;
const vmActs = (t, d) => `<span class="dp-act">${lead() && t.needsReason ? vmButton('explain', t, 'Ghi lý do', 1) : ''}${lead() ? vmButton('edit', t, 'Sửa') : ''}${vmButton('open', t, 'Xem')}${actualButton(d)}</span>`;
// key, header, number?, cell, what it sorts by (the column of the deal when left out)
const COLS = [
  ['sku', 'SKU', 0, d => `<b>${esc(d.sku)}</b>${V2.trendButton(d.sku)}`],
  ['', '', 0, d => d.vm ? vmActs(d.locked, d) : `<span class="dp-act">${canEdit(d) ? `<button type="button" class="btn small" data-edit="${d.id}" aria-label="Sửa deal ${esc(d.type)} của SKU ${esc(d.sku)}">Sửa</button>` : ''}${d.old ? '' : `<button type="button" class="btn small" data-log="${d.id}" aria-label="Lịch sử deal ${esc(d.type)} của SKU ${esc(d.sku)}">Lịch sử</button>`}${actualButton(d)}${d.request_at && canEdit(d) ? `<button type="button" class="btn small" data-settle="${d.id}" aria-label="Đánh dấu đã xử lý góp ý ở deal ${esc(d.type)} của SKU ${esc(d.sku)}">Đã xử lý</button>` : ''}${sayButton(d)}</span>`],
  ['label', 'Nhãn', 0, d => tableBadges(d) + saidHtml(d) || '—', d => allLabels(d).join(' ')],
  ['ran', 'Đã chạy', 0, d => ranHtml(d), d => or0(sold(d), a => a.ran / a.total)], ['sold', 'Unit bán thật', 1, d => soldHtml(d), d => or0(sold(d), a => a.units)],
  ['up_units', 'Uplift unit', 1, d => upHtml(d, 'units'), d => or0(rise(d), u => u.units)], ['up_gv', 'Uplift GV', 1, d => upHtml(d, 'gv'), d => or0(rise(d), u => u.gv)], ['up_cr', 'Uplift CR', 1, d => upHtml(d, 'cr'), d => or0(rise(d), u => u.cr)],
  ['cm3_real', 'CM3 thật / Plan', 1, d => cm3RealHtml(d), d => or0(made(d), r => r.cm3)], ['cm3_total', 'Tổng CM3 tới nay', 1, d => totalCell(d), d => totalOf(d)],
  ['amazon', 'Trên Amazon', 0, d => amazonHtml(d), d => (l => l ? [l.badge, l.coupon].filter(Boolean).join(' ') : null)((amazon(d) || {}).last)],
  ['gmv_real', 'GMV thật', 1, d => sold(d) ? money(sold(d).gmv, 0) : waiting(d), d => or0(sold(d), a => a.gmv)], ['promo_real', 'Promo đã chi / Plan', 1, d => promoHtml(d), d => or0(sold(d), a => d.vm ? a.vm : a.promo)],
  ['asin', 'ASIN', 0, d => esc(d.asin || skuOf(d).asin) || '—', d => d.asin || skuOf(d).asin || ''],
  ['name', 'Tên sản phẩm', 0, d => `<div class="name-cell" title="${esc(skuOf(d).product_name)}">${esc(skuOf(d).product_name) || '—'}</div>`, d => skuOf(d).product_name || ''],
  ['pic', 'PIC', 0, d => esc(skuOf(d).pic) || '—', d => skuOf(d).pic || ''], ['pl', 'Main PL', 0, d => esc(skuOf(d).main_pl) || '—', d => skuOf(d).main_pl || ''],
  ['type', 'Loại deal', 0, d => esc(d.type)], ['event', 'Event', 0, d => esc(eventName(d)) || '—', eventName],
  ['start_date', 'Ngày chạy', 0, d => span(d)], ['days', 'Số ngày', 1, d => d.days],
  ['price', 'Giá deal', 1, d => or(d.price, v => money(v))], ['funding', 'Funding mỗi unit', 1, d => or(d.funding, v => `${money(v)}${d.price === null ? '' : `<small> ${pct(v / d.price)}</small>`}`)],
  ['cm3_deal', 'CM3 tại giá deal', 1, d => cm3(d.cm3_deal, d.price)], ['cm3_normal', 'CM3 thường', 1, d => cm3(d.cm3_normal, d.normal_price)], ['off', '% giảm giá', 1, off, d => d.price_now === null || d.price === null ? null : 1 - d.price / d.price_now],
  ['uplift_discount', 'Uplift giảm giá', 1, d => or(d.uplift_discount, times)], ['uplift_type', 'Uplift ngoài giảm giá', 1, d => or(d.uplift_type, times)],
  ['units', 'Unit Plan', 1, d => or(d.units, int)], ['gmv', 'GMV Plan', 1, d => or(d.gmv, v => money(v, 0))], ['cost', 'Chi phí Plan', 1, d => or(d.cost, v => money(v))], ['max_funding', 'Funding tối đa', 1, d => or(d.max_funding, v => money(v))],
  ['status', 'Trạng thái', 0, d => esc(d.status) || '—', d => R.STATUSES.indexOf(d.status)], ['promo_link', 'Link promo', 0, linkHtml], ['promo_code', 'Mã promotion', 0, d => esc(d.promo_code) || '—'],
  ['note', 'Ghi chú', 0, d => text(d.note)], ['reason', 'Lý do', 0, d => text(d.reason)]];
const NONE = '-';   // blank, in a filter
const FILTERS = [['pic', 'dpPic', 'PIC', d => skuOf(d).pic || NONE], ['pl', 'dpPl', 'Main PL', d => skuOf(d).main_pl || NONE], ['month', 'dpMonth', 'Tháng', null, my], ['type', 'dpType', 'Loại deal', d => d.type],
  ['event', 'dpEvent', 'Event', d => eventName(d) || NONE, v => v === NONE ? 'Không có event' : v], ['status', 'dpStatus', 'Trạng thái', d => d.status || NONE], ['label', 'dpLabel', 'Nhãn', null, v => v === NONE ? 'Không có nhãn' : v]];
// a deal is in every month it runs in, as on the calendar
const valuesOf = (key, d) => key === 'month' ? R.months(d) : key === 'label' ? (l => l.length ? l.map(R.labelKind) : [NONE])(allLabels(d)) : [FILTERS.find(f => f[0] === key)[3](d)];
// but = the filter that does not count: 'month' on the calendar, which has its own
const on = k => !!(F[k] && F[k].length), passes = (d, but) => FILTERS.every(([k]) => !on(k) || k === but || valuesOf(k, d).some(v => F[k].includes(v)))
  && (!F.mine || handle(d)) && (!F.lost || lost(d));
// the quick search of the top bar is the search of this page: a SKU, a Main or Old PL, or a text in SKU, ASIN, name and PL. '' = nothing is searched, or a tile shows its own deals whatever is searched
const searched = () => F.mine || F.lost ? '' : GS.sku || (GS.pl ? GS.pl.name : GS.text);
const quick = d => (s => matchGS({sku: d.sku, asin: s.asin || d.asin, productName: s.product_name, mainPL: s.main_pl || 'Unclassified', subPL: s.sub_pl || 'Unclassified', pic: s.pic || 'Unassigned'}))(skuOf(d)), found = d => F.mine || F.lost || quick(d);
function draw(){
  if(!deals) return;
  if(F.mine && !deals.some(handle)) F.mine = false;   // all handled
  if(F.lost && !everyDeal().some(lost)) F.lost = false;
  drawFilters(); drawTodo(); drawSums(); drawTable();
}
// the Main PLs of the picked PICs
const plsOfPic = () => [...new Set([...everyDeal(), ...vmOnCalendar()].filter(d => valuesOf('pic', d).some(v => F.pic.includes(v))).flatMap(d => valuesOf('pl', d)))];
// what a box offers: every value with the number of deals it gives under the other filters. Main PL: only those of the picked PICs. cal = the accepted deals of an open VM month: on the calendar, not in the table yet
function optionsOf(k){
  const mineOnly = k === 'pl' && on('pic'), of = d => !mineOnly || valuesOf('pic', d).some(v => F.pic.includes(v)), here = everyDeal().filter(of), cal = vmOnCalendar().filter(d => d.vm && !d.final && of(d));
  const list = [...new Set([...here, ...cal].flatMap(d => valuesOf(k, d)))].sort((a, b) => (a === NONE) - (b === NONE) || a.localeCompare(b, 'vi'));
  if(k === 'status') list.sort((a, b) => (a === NONE) - (b === NONE) || R.STATUSES.indexOf(a) - R.STATUSES.indexOf(b));
  F[k].forEach(v => { if(!list.includes(v)) list.push(v); });   // a chosen one stays
  const left = here.filter(d => !!d.removed_at === (group === 'gone') && passes(d, k) && found(d) && (group !== 'plan' || !F.phase || phaseOf(d) === F.phase)), open = new Set(cal.flatMap(d => valuesOf(k, d))), now = R.today(new Date()).slice(0, 7);
  const n = new Map(); left.forEach(d => new Set(valuesOf(k, d)).forEach(v => n.set(v, (n.get(v) || 0) + 1)));
  return {all: left.length, hint: mineOnly ? 'Main PL của ' + pickedText('pic') : '', list: list.map(v => ({v, text: pickText(k, v), n: n.get(v) || 0, tag: k === 'month' && v === now ? 'tháng này' : !n.get(v) && open.has(v) ? 'VM chưa khóa' : ''}))};
}
const drawFilters = () => boxes.refresh();
const boxed = () => !!F.phase || FILTERS.some(([k]) => on(k));   // by the boxes and the tiles by state
const filtered = () => !!(searched() || F.phase || F.mine || F.lost) || boxed();
// what the page opens with: the deals of this month, a PIC on their own, everybody else on those of the team
const asOpened = () => { const me = mine(); F.pic = me ? [me] : []; F.month = [R.today(new Date()).slice(0, 7)]; };
// a value of a filter as it is read on the page
const pickText = (k, v) => { const label = FILTERS.find(f => f[0] === k)[4]; return v === NONE && !label ? 'Chưa có' : label ? label(v) : v; };
const pickedText = k => k === 'month' ? FP.months(F.month) : FP.names(F[k].map(v => pickText(k, v)));
// what is filtered now, in words: 'PIC … · Tháng 10/2026'; '' = nothing. month = say the month too (the calendar has its own)
const filterText = month => [searched() && `tìm "${searched()}"`, ...FILTERS.filter(([k]) => on(k) && (month || k !== 'month')).map(([k, , name]) => `${name} ${pickedText(k)}`), F.phase && PHASES.find(p => p[0] === F.phase)[1].toLowerCase(), F.mine && 'có góp ý', F.lost && 'mất badge hoặc coupon'].filter(Boolean).join(' · ');
// how many deals are left of all, and what filters besides the boxes
function drawClear(shown, all){
  $('dpClear').hidden = !filtered(); const t = filterText(true); $('dpWhat').textContent = t ? 'Đang lọc: ' + t : '';
  const by = [searched() && `Tìm “${esc(searched())}”`, F.phase && PHASES.find(p => p[0] === F.phase)[1], F.mine && 'Có góp ý', F.lost && 'Mất badge, coupon'].filter(Boolean).map(x => ` <span class="dp-by">${x}</span>`).join('');   // set in the top bar, by a tile or a button, so in no box
  $('dpCount').innerHTML = `${filtered() ? `Đang xem <b>${int(shown)}</b> / ${int(all)}` : `Tất cả <b>${int(all)}</b>`} deal${group === 'gone' ? ' đã bỏ' : ''}${by}`;
}
// one filter changed: the tiles, the calendar with its chart, the budget and the table follow. The calendar goes to the month that is picked, of several to the one picked last
function setFilter(k, list){
  F[k] = list;
  if(k === 'month' && list.length){ calMonth = list[list.length - 1]; cm3All = false; }
  if(k === 'pic' && on('pl')){ const his = plsOfPic(); F.pl = F.pl.filter(pl => his.includes(pl)); }   // a Main PL the picked PICs do not have goes away
  if(deals){ drawFilters(); drawTable(); drawSums(); }
}
const clearFilters = () => { FILTERS.forEach(([k]) => { F[k] = []; }); F.phase = ''; };
// The tile of what a leader said and nobody has settled: to a PIC on their own deals, to everybody else on those of the team. A click shows exactly these
function drawTodo(){
  const n = deals.filter(handle).length, own = !!mine(), tile = $('dpTodo');
  if(own && window.ttDealNotes) ttDealNotes(n);   // the red number in the menu
  tile.className = 'dp-tile' + (n && own ? ' warn' : ''); tile.disabled = !n; tile.setAttribute('aria-pressed', String(F.mine));
  tile.innerHTML = `<span class="dp-t">Góp ý</span><b class="dp-n">${n}</b><span class="dp-s">${!n ? 'chưa có góp ý nào' : own ? 'chờ bạn xử lý' : 'chờ PIC xử lý'}</span>`;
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
// what a deal brought up to now, with the real Ads and promo; null = no day with sales yet, or nothing to show. result(): of a finished one only, which is what says "Lỗ"
const result = d => { const a = actual(d); return a && !a.left ? made(d) : null; };
function made(row){
  const d = shown(row), a = actual(row);
  if(!a) return null;
  if(!seenResult.has(d)) seenResult.set(d, A.soFar(d, a, sales, skuOf(d).channel, DC, V3.cm3Calc));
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
  return `<div class="dp-real">${[l.badge === null ? Z.UNREAD : thing('Badge', l.badge), thing('Coupon', l.coupon), l.price === null ? 'Không có giá Buy Box' : `<b>${money(l.price)}</b>${d.price === null ? '' : ` / giá deal ${money(d.price)}`}`].filter(Boolean).map(t => `<div>${t}</div>`).join('')}<small>đọc ${readAt(l.at)}, giờ US Pacific</small></div>`;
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
const LATER = 'Có khi deal có số bán';
const up = v => '×' + (v + 1e-9).toFixed(2), first = t => t[0].toUpperCase() + t.slice(1);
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
  const r = made(d);
  if(!r) return notYet(d);
  return `<div class="dp-real">${r.cm3 === null ? esc(first(r.noCm3)) : `<b class="${r.loss ? 'dp-bad' : 'dp-good'}">${money(r.cm3)}</b>`} / ${plannedCm3(d)}<div><small>${r.cm3 === null ? r.spent ? wasted(actual(d)) : '' : `mỗi unit, ${result(d) ? 'cả deal' : 'tới nay'} ${money(r.total)}`}</small></div></div>`;
}
function resultHtml(d, a, item){
  const r = made(d);
  if(!r) return `<p>CM3 thật: <b>${LATER}</b>.</p>`;
  return `<div class="sk-cm3"><span>CM3 thật${a.left ? ' tới nay' : ''}, mỗi unit</span><b${r.loss ? ' class="bad"' : ''}>${r.cm3 === null ? esc(first(r.noCm3)) : money(r.cm3)}</b><small>${r.cm3 === null ? r.spent ? wasted(a) : '' : `${a.left ? 'tổng tới nay' : 'cả deal'} ${money(r.total)}`}</small></div>
    ${r.loss && !a.left && d.cm3_deal > 0 ? notice(`Plan lời <b>${money(d.cm3_deal)}</b> mỗi unit, thật lỗ <b>${money(-r.cm3)}</b> mỗi unit.`) : ''}
    <div class="dp-nums">${item('CM3 Plan, mỗi unit', plannedCm3(d))}
      ${r.price === null ? '' : item('Giá bán trung bình', money(r.price), d.price === null ? '' : `giá deal ${money(d.price)}`)}${item('Ads đã chi', money(a.ads), a.gmv > 0 ? `${pct(a.ads / a.gmv)} GMV` : '')}</div>`;
}
// ---------------- the short table: one line a deal, everything else opens under it ----------------
const PHASES = [['now', 'Đang chạy'], ['next', 'Sắp chạy'], ['done', 'Đã xong'], ['off', 'Không chạy']];
const phaseOf = d => { const day = R.today(new Date()); return !R.runs(d) ? 'off' : day < d.start_date ? 'next' : day <= d.end_date ? 'now' : 'done'; };
const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const bar = ratio => `<span class="dp-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(1, ratio)) * 100}%"></i></span>`;
const two = (big, small) => `<div class="dp-two"><span>${big}</span>${small ? `<small>${small}</small>` : ''}</div>`, lines = (...l) => l.filter(Boolean).map(t => `<span class="dp-ln">${t}</span>`).join(' ');   // lines: each on its own line, never broken
function dealCell(d){
  const s = skuOf(d), own = esc(s.pic || '');
  return `<div class="dp-deal">${pic(d)}<div class="dp-deal-t"><div><b>${esc(d.sku)}</b>${V2.trendButton(d.sku)}<span class="dp-type mk-dk ${C.kind(d.type)}">${esc(d.type)}</span></div><div class="dp-pname" title="${esc(s.product_name)}">${esc(s.product_name) || 'Chưa có tên'}</div>${own ? `<small>${own}</small>` : ''}${allLabels(d).length ? `<div class="dp-labels">${tableBadges(d)}</div>` : ''}${saidHtml(d)}</div></div>`;
}
function timeCell(d){
  const p = phaseOf(d), day = R.today(new Date()), n = p === 'next' ? gap(day, d.start_date) : gap(d.start_date, day) + 1;
  return two(span(d), `<span class="dp-st ${p}">${p === 'now' ? `Đang chạy, ngày ${n}/${d.days}` : p === 'next' ? n === 1 ? 'Mai bắt đầu' : `Sắp chạy, còn ${n} ngày` : p === 'done' ? `Đã xong, ${d.days} ngày` : d.removed_at ? 'Đã bỏ' : esc(d.status)}</span>`) + (p === 'now' ? bar(n / d.days) : '');
}
// that column has real sales, and the expected number as long as there are none: the note says which, and explains the expected one only where the table has one
const sellTip = list => { const guess = list.some(d => !sold(d) && d.units !== null);
  return R.forecastTip(`<span class="tip-h">Số bán ở đây là số nào?</span><span class="tip-l"><b>Đang chạy, đã xong</b>: số thật. Là mọi unit SKU bán trong những ngày chạy deal, tới ngày có số mới nhất.</span><span class="tip-l"><b>Chưa có số bán</b>: số Plan, có chữ "Plan" ở dưới.</span>`, guess ? undefined : ''); };
function sellCell(d){
  const a = sold(d);
  if(a) return two(`<b>${int(a.units)}</b> unit`, `${(a.units / a.ran).toFixed(1)}/ngày`);
  return d.units === null ? two('—', 'chưa có unit Plan') : two(`${int(d.units)} unit`, `Plan${phaseOf(d) === 'next' || phaseOf(d) === 'off' ? '' : actual(d) === undefined && !salesError ? ', đang đọc số bán' : ', chưa có số bán'}`);
}
function upCell(d){
  const u = rise(d), list = ups(u);
  return !u ? two('—', phaseOf(d) === 'next' ? 'có khi deal chạy' : '') : !list.length ? two('—', u.why) : `<div class="dp-up">${list.map(([k, label, v]) => `<span title="${fromTo(u, k)}"><b>${up(v)}</b><small>${label}</small></span>`).join('')}</div>`;
}
// under the big number of the two CM3 columns while the deal runs: it is the real one of the days so far
const real = d => result(d) ? '' : 'tới nay';
function gainCell(d){
  const r = made(d), plan = d.cm3_deal === null ? '' : `Plan ${money(d.cm3_deal)}`;
  if(r && r.cm3 !== null) return two(`<b class="${r.loss ? 'dp-bad' : 'dp-good'}">${money(r.cm3)}</b>`, lines(real(d), plan));
  return d.cm3_deal === null ? two('—', d.old ? phaseOf(d) === 'done' ? r ? esc(r.noCm3) : '' : 'có khi deal xong' : 'chưa tính được, thiếu cost hoặc giá') : two(d.cm3_deal < 0 ? `<b class="dp-bad">${money(d.cm3_deal)}</b>` : money(d.cm3_deal), `Plan${r ? ', thật chưa tính được' : ''}`);
}
// the CM3 of all units: real up to the latest day with sales, the expected one of the whole deal as long as there are no sales. Without a unit sold what Ads and promo cost is all there is
const plannedTotal = d => d.cm3_deal === null || d.units === null ? null : d.cm3_deal * d.units;
const realTotal = d => { const r = made(d); return !r ? null : r.total !== null ? r.total : sold(d) && sold(d).units <= 0 && r.spent ? -r.spent : null; };
const totalOf = d => realTotal(d) ?? (made(d) ? null : plannedTotal(d));
function totalCell(d){
  const r = made(d), v = realTotal(d), plan = plannedTotal(d), whole = plan === null ? '' : `Plan ${money(plan, 0)}`;
  if(v !== null) return two(`<b class="${v < 0 ? 'dp-bad' : 'dp-good'}">${money(v, 0)}</b>`, r.total === null ? 'chưa bán, đã tốn Ads và promo' : lines(real(d), whole));
  if(r) return two('—', esc(r.noCm3).toLowerCase());
  return plan === null ? two('—', d.old ? '' : 'chưa có Plan') : two(plan < 0 ? `<b class="dp-bad">${money(plan, 0)}</b>` : money(plan, 0), 'Plan');
}
const UNIT_TIP = '<span class="tip-h">Hai số CM3/unit khác nhau thế nào?</span><span class="tip-l"><b>Số lớn</b>: số thật, tính từ giá bán trung bình, Ads và promo thật của những ngày deal đã chạy.</span><span class="tip-l"><b>Plan</b>: tính lúc lưu deal, từ giá deal, funding và %Ads dự kiến. Số này giữ nguyên để so.</span><span class="tip-p">Số thật thấp hơn Plan nhiều thì xem lại Ads và promo khi deal còn chạy. Deal chưa có số bán thì chỉ có số Plan.</span>';
const TOTAL_TIP = '<span class="tip-h">Total CM3 tính thế nào?</span><span class="tip-f">CM3/unit × số bán</span><span class="tip-l"><b>Đang chạy</b>: số thật từ ngày đầu deal tới ngày có số bán mới nhất, không tính hôm nay.</span><span class="tip-l"><b>Đã trừ Ads và promo thật</b>: toàn bộ Ads và promo của SKU trong những ngày đó, không phải %Ads dự kiến.</span><span class="tip-l"><b>Plan</b>: CM3/unit Plan × số bán Plan của <b>cả deal</b>, nên deal đang chạy thì số thật thường còn thấp hơn.</span>';
function spendCell(d){
  const a = sold(d);
  return !a ? two(or(d.cost, v => money(v)), d.cost === null ? 'chưa có Plan' : 'Plan') : two(`<b>${money(d.vm ? a.vm : a.promo)}</b>${d.cost === null ? '' : ` / ${money(d.cost)}`}`, a.over ? `<span class="dp-bad">vượt ${money(a.over)}</span>` : d.cost === null ? 'chưa có Plan' : a.used === null ? '' : `đã dùng ${pct(a.used)}`);
}
function siteCell(d){
  const z = amazon(d), l = z && z.last;
  if(!l) return two('—', z === undefined ? amzError ? 'chưa đọc được' : 'đang đọc' : z ? esc(z.none).toLowerCase() : phaseOf(d) === 'next' ? 'chưa chạy' : '');
  return two(l.badge || l.coupon ? esc([l.badge, l.coupon].filter(Boolean).join(', ')) : l.badge === null ? 'Chưa đọc badge' : 'Không có badge', l.price === null ? 'không có Buy Box' : `đang bán ${money(l.price)}`);
}
// the one thing to do on this deal now; the rest is in what opens under it
const nextAct = d => d.vm ? lead() && d.locked.needsReason ? vmButton('explain', d.locked, 'Ghi lý do', 1) : vmButton('open', d.locked, 'Xem')
  : !canEdit(d) ? '' : d.request_at ? `<button type="button" class="btn small${lead() ? '' : ' primary'}" data-settle="${d.id}" aria-label="Đánh dấu đã xử lý góp ý ở deal ${esc(d.type)} của SKU ${esc(d.sku)}">Đã xử lý</button>` : `<button type="button" class="btn small${d.returned_at && !lead() ? ' primary' : ''}" data-edit="${d.id}" aria-label="Sửa deal ${esc(d.type)} của SKU ${esc(d.sku)}">Sửa</button>`;
const CHEV = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
const SHORT_COLS = [['sku', 'Deal', 0, dealCell], ['start_date', 'Dates', 0, timeCell], ['price', 'Deal price', 0, d => two(d.price === null ? '—' : `<b>${money(d.price)}</b>`, lines(d.price === null ? 'file chưa có giá' : d.price_now === null || d.price_now === undefined ? '' : `giảm ${off(d)}`, d.funding === null ? 'chưa có funding' : `funding ${money(d.funding)}`))], ['sold', 'Units sold', 0, sellCell], ['up_units', 'Uplift vs BAU', 0, upCell], ['cm3_deal', 'CM3/unit', 0, gainCell], ['cm3_total', 'Total CM3', 0, totalCell], ['cost', 'Promo cost', 0, spendCell], ['amazon', 'On Amazon', 0, siteCell],
  ['', '', 0, d => `<div class="dp-do">${nextAct(d)}<button type="button" class="dp-chev" data-row="${esc(d.id)}" aria-expanded="${openRows.has(String(d.id))}" aria-label="Chi tiết deal ${esc(d.type)} của SKU ${esc(d.sku)}">${CHEV}</button>${sayButton(d)}</div>`]];
// What the line of the deal does not say yet: together they have every column of the full table. [key of COLS, its name here: the heading above says the rest, its cell when it differs, of which deals]
const change = k => d => (u => u ? u[k] === null ? `<small>${noUp(u, k)}</small>` : `${ofDay(u.bau, k)} → <b>${ofDay(u.now, k)}</b>` : waiting(d))(rise(d));
// of the SKU as it is on the dashboard now, also for a deal of the old Excel file; stock: the sellable units of the Inventory tab
const ofSku = (d, k) => { const v = skuOf(d)[k]; return typeof v === 'number' ? int(Math.max(0, v)) : esc(v) || 'Chưa có'; };
const EXPECTED = 'Plan', DETAIL = [['Kết quả thật', [['ran', 'Đã chạy'], ['gmv_real', 'GMV'], ['cm3_real', 'CM3 / Plan'], ['promo_real', 'Promo / Plan', null, d => d.vm], ['amazon', 'Trên Amazon']]],
  ['BAU → trong deal', [['up_units', 'Unit mỗi ngày', change('units')], ['up_gv', 'GV mỗi ngày', change('gv')], ['up_cr', 'CR', change('cr')]]],
  [EXPECTED, [['units', 'Unit'], ['gmv', 'GMV'], ['cost', 'Chi phí'], ['cm3_deal', 'CM3 tại giá deal'], ['cm3_normal', 'CM3 thường'], ['uplift_discount', 'Uplift giảm giá'], ['uplift_type', 'Uplift ngoài giảm giá'], ['max_funding', 'Funding tối đa']]],
  ['Thông tin khác', [['asin', 'ASIN'], ['channel', 'Kênh', d => ofSku(d, 'channel')], ['lifecycle', 'Lifecycle', d => ofSku(d, 'lifecycle')], ['inv_y4a', 'Tồn Y4A hiện nay', d => ofSku(d, 'salable_y4a')], ['inv_amz', 'Tồn AMZ hiện nay', d => ofSku(d, 'salable_amz')], ['status', 'Trạng thái'], ['days', 'Số ngày'], ['event', 'Event'], ['promo_code', 'Mã promotion'], ['promo_link', 'Link promo'], ['reason', 'Lý do'], ['note', 'Ghi chú']]]];
const openRows = new Set(); let full = false; try { full = localStorage.getItem('dp-cols') === 'full'; } catch(e){}
const detailHtml = d => `<div class="dp-more"><div class="dp-more-act">${COLS[1][3](d)}${V2.trendButton(d.sku, 'Xem sức bán')}</div><div class="dp-more-g">${DETAIL.filter(x => !d.old || x[0] !== EXPECTED).map(([title, items]) => `<section><h4>${title}${title === EXPECTED ? R.forecastTip() : ''}</h4><dl>${items.filter(x => !x[3] || x[3](d)).map(([k, label, cell]) => [label, (cell || COLS.find(c => c[0] === k)[3])(d)]).filter(x => !d.old || x[1] !== '—').map(([label, html]) => `<div><dt>${label}</dt><dd>${html}</dd></div>`).join('')}</dl></section>`).join('')}</div></div>`;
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
function byPl(list){
  const phase = d => PHASES.findIndex(p => p[0] === phaseOf(d));
  return [...new Set(list.map(plOf))].sort((a, b) => !a - !b || a.localeCompare(b, 'vi')).map(pl => [pl, list.filter(d => plOf(d) === pl).sort((a, b) => phase(a) - phase(b))]);
}
function shortHtml(list){
  const parts = byPl(list);
  return `<div class="tablewrap dp-short"><table><thead><tr>${headHtml(SHORT_COLS, sort, {sold: sellTip(parts.flatMap(p => p[1])), ...(window.tipI ? {cm3_deal: window.tipI(UNIT_TIP), cm3_total: window.tipI(TOTAL_TIP)} : {})})}</tr></thead>${parts.map(([pl, rows]) => `<tbody>${plHead(pl, rows)}${shutPls.has(pl) ? '' : rows.map(d => { const on = openRows.has(String(d.id));
    return `<tr class="dp-row${on ? ' on' : ''}" data-id="${esc(d.id)}">${SHORT_COLS.map(c => `<td data-l="${c[1]}">${c[3](d)}</td>`).join('')}</tr>${on ? `<tr class="dp-open"><td colspan="${SHORT_COLS.length}">${detailHtml(d)}</td></tr>` : ''}`; }).join('')}</tbody>`).join('')}</table></div>`;
}
// what runs, what comes and what is done, of the deals the other filters leave: a click shows only those
function drawPhases(list){
  const on = group === 'plan', by = k => list.filter(d => phaseOf(d) === k); $('dpPhases').hidden = !on; if(!on) return;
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
    <div class="dp-nums">${item('Unit Plan, cả deal' + R.forecastTip(), or(d.units, int))}${bsrHtml(d, item)}</div>
    <div class="tablewrap dp-wrap"><table><thead><tr><th>Promo đã chi</th><th class="num">Số tiền</th></tr></thead><tbody>${[...(d.vm ? [[`VM (${money(d.funding)} × ${int(a.units)} unit)`, a.vm]] : []), ['Deal', a.deal], ['Coupon', a.coupon], ['Discount', a.discount], ...(a.other ? [['Chưa rõ loại', a.other]] : [])].map(([t, v]) => `<tr><td>${t}</td><td class="num">${money(v)}</td></tr>`).join('')}
      <tr><td><b>Tổng</b></td><td class="num"><b>${money(a.promo)}</b></td></tr><tr><td>${d.vm ? 'Funding VM Plan cả deal' : 'Chi phí Plan cả deal'}</td><td class="num">${or(d.cost, v => money(v))}${a.used === null ? '' : `<small> đã dùng ${pct(a.used)}</small>`}${a.over ? ` <span class="dp-bad">vượt ${money(a.over)}</span>` : ''}</td></tr></tbody></table></div>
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
const onCalendar = () => [...[...deals.map(shown), ...oldDeals].filter(R.runs), ...vmOnCalendar()].filter(d => passes(d, 'month') && found(d) && (!F.phase || phaseOf(d) === F.phase))
  .map(d => ({deal: d, vm: !!d.vm, sku: d.sku, asin: d.asin || skuOf(d).asin || '', pl: (skuOf(d).main_pl || '').trim(), a: actual(d), r: result(d)}));
// the deals of the calendar for the CM3 chart. An accepted VM deal of a month that is not locked has the numbers stored when the PIC accepted it
function cm3Chart(all){
  const list = all.filter(x => !x.deal.old);   // the old file has no CM3
  const own = new Map(vmDeals.map(d => [R.vmId(d.month, d.asin), d.numbers || {}]));
  return CH.cm3(list.map(({deal: d}) => { const n = d.vm && !d.locked ? own.get(d.id) || {} : d; return {deal: {id: d.id, sku: d.sku, asin: d.asin, pl: plOf(d) || 'Chưa có Main PL', type: d.type, start_date: d.start_date, end_date: d.end_date, cm3_normal: n.cm3_normal, cm3_deal: n.cm3_deal, missing: n.missing, lane: n.lane}, channel: skuOf(d).channel}; }), calMonth);
}
function drawCalendar(){
  $('dpCalCard').hidden = false;
  const box = $('dpCal'), day = R.today(new Date()), had = box.querySelector('.dc-cal'), at = had && had.dataset.month === calMonth ? [had.scrollLeft, had.scrollTop] : null, on = document.activeElement;
  const key = on && box.contains(on) ? ['deal', 'step', 'now', 'cm3', 'cm3all', 'lost', 'chart'].map(k => on.dataset[k] !== undefined && `[data-${k}="${CSS.escape(on.dataset[k])}"]`).find(Boolean) : '';
  const list = onCalendar(), rows = C.rows(list, calMonth, day), gone = everyDeal().filter(lost).length;
  const wait = [!sales && !salesError && everyDeal().some(d => A.tracked(d, day)) && 'số bán thật', !vmBudget && 'VM deal'].filter(Boolean);
  const chart = cm3Chart(list), html = `<div class="dc-bar-top"><h3>Lịch deal</h3><div class="dc-nav" role="group" aria-label="Chọn tháng"><button type="button" class="btn small" data-step="-1" aria-label="Tháng trước">‹</button><b role="status">Tháng ${my(calMonth)}</b><button type="button" class="btn small" data-step="1" aria-label="Tháng sau">›</button>${calMonth === day.slice(0, 7) ? '' : '<button type="button" class="btn small" data-now="">Tháng này</button>'}</div>
      <small>${[wait.length && `Đang tải ${wait.join(' và ')}…`, filterText() && 'Đang lọc: ' + esc(filterText()), rows.length && `${rows.length} Main PL`].filter(Boolean).join(' ')}</small>${gone ? `<button type="button" class="dp-chip" data-lost="" aria-pressed="${F.lost}" title="Hai lần đọc gần nhất không thấy trên Amazon">${gone} deal mất badge, coupon</button>` : ''}</div>
    ${vmError ? notice('Chưa đọc được VM deal của kỳ chưa khóa nên lịch <b>còn thiếu các deal đó</b>. Bấm Tải lại để thử lại.') : vmBudget && !vmEvents && on('event') ? notice('Chưa đọc được event của VM deal nên bộ lọc Event có thể thiếu VM deal. Bấm Tải lại để thử lại.') : ''}
    ${rows.length ? C.legendHtml() + C.calendarHtml(rows, calMonth, day, sku => pic({sku}, 'sm')) : '<div class="empty">Không có deal nào trong tháng này</div>'}
    ${list.some(x => !x.deal.old && C.place(x.deal, calMonth)) ? `<div class="dc-cm3"><h4 class="dc-h">Lời mỗi unit: giá thường và khi chạy deal</h4>${cm3Shut && chart.loss ? `<b class="dp-bad">${chart.loss} deal lỗ</b>` : ''}<button type="button" class="btn small" data-chart="" aria-expanded="${!cm3Shut}">${cm3Shut ? 'Xem biểu đồ' : 'Thu gọn'}</button></div>${cm3Shut ? '' : `<div class="hint">Theo từng Main PL, deal lời ít nhất hoặc lỗ nằm trên cùng. Chỉ gồm deal bắt đầu trong tháng này, theo số dự kiến đã lưu. Bấm một dòng để xem deal.</div>${CH.cm3Html(chart, cm3All, d => pic(d, 'sm'))}`}` : ''}`;
  if(box.was === html) return;   // one that is open or in the hand stays as it is
  box.innerHTML = box.was = html;
  const now = box.querySelector('.dc-cal');
  if(now){ now.dataset.month = calMonth; now.scrollLeft = at ? at[0] : calMonth === day.slice(0, 7) ? (+day.slice(8) - 4) * C.DAY : 0;   // a narrow screen opens at today
    if(at) now.scrollTop = at[1]; }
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
    <div class="dp-nums">${item('Main PL', esc(skuOf(d).main_pl) || 'Chưa có')}${item('Ngày chạy', span(d), `${d.days} ngày`)}${item('Giá deal', or(d.price, v => money(v)))}${item('Funding mỗi unit', or(d.funding, v => money(v)))}${item('Unit dự kiến' + R.forecastTip(), d.units === null ? 'Chưa có' : int(d.units))}${real}</div>
    ${d.vm ? `<p>${esc(d.status)}. ${open ? 'Chỉ để xem, sửa ở trang VM deal.' : 'Chỉ leader sửa được, ở phần Bảng hoặc trang VM deal.'}</p>` : ''}`, [...(a || seen(d) ? [['Số thật từng ngày', box => { box.close(); showActual(d.id); }]] : []), ['Đóng', close, true]]);
}

// ---------------- budget ----------------
// the months the sums are about
const monthsOn = () => on('month') ? [...F.month] : [R.today(new Date()).slice(0, 7)];
// keep = the months read already are not read again
async function loadBudget(keep){
  const me = ++budgetRun;
  tileMonths = monthsOn(); if(!budgetMonth) budgetMonth = tileMonths[tileMonths.length - 1];
  const need = [...new Set([budgetMonth, ...tileMonths])].filter(m => !keep || !(tileSums.get(m) || {}).data);
  $('dpBudget').inert = true;
  const ask = async m => { try { return await sb.rpc('deal_budget', {p_month: m + '-01'}).abortSignal(AbortSignal.timeout(SAVE_WAIT)); } catch(e){ return {error: e}; } };
  const got = await Promise.all(need.map(ask));
  if(me !== budgetRun) return;
  need.forEach((m, i) => tileSums.set(m, got[i])); const r = tileSums.get(budgetMonth); drawPromo();
  $('dpBudget').inert = false;
  if(r.error) console.error(r.error);
  sums = r.error ? null : r.data;
  sumsError = !r.error ? '' : missingSchema(r.error) ? 'Chưa có ngân sách: chạy <b>supabase_deal_plan.sql</b> trong SQL Editor.' : `Chưa đọc được ngân sách: ${reason(r.error)} Bấm Tải lại để thử lại.`;
  drawBudget();
}
const levelBadge = p => `<span class="badge ${R.LEVEL_KIND[R.LEVELS.indexOf(p.level)]}">${p.level}</span>`;
const plName = p => esc(p.pl) || 'Chưa có Main PL', over = (p, v) => p.level === R.LEVELS[4] ? '—' : v > 0 ? `<b class="dp-bad">+${money(v)}</b>` : money(v);
// the promo tile is that of the months, Main PLs and PICs that are picked on top; the budget too, of one month: the one picked last, or another one picked in its table
function drawSums(){
  const m = monthsOn(); if(m.join() !== tileMonths.join()){ budgetMonth = m[m.length - 1]; loadBudget(true); }
  drawPromo(); drawBudget();
}
const plOn = () => on('pl') ? F.pl : (searched() && GS.pl && GS.pl.kind === 'mainPL' ? GS.pl.name === 'Unclassified' ? NONE : GS.pl.name : '');   // a Main PL picked in the top bar counts too
const scoped = of => R.scope(of, plOn(), F.pic), budget = () => { const p = scoped(sums); return R.budget(p.sums, [...deals.map(shown), ...vmBudget].filter(d => p.has(skuOf(d))), skuOf, R.today(new Date())); };
// said where a number is not that of the PIC picked on top
const wide = of => !on('pic') ? 'cả team' : of.byPic ? '' : 'của mọi PIC';
const lackHtml = p => { const n = R.lacking(p), wait = R.waits(p); return (n.vc ? `<small> ${n.vc} deal chưa được tính (${R.OUT_UNITS})</small>` : '') + (n.vm ? `<small> VM deal: ${n.vm} ASIN chưa tính</small>` : '') + (wait ? `<small> Manual PO: ${wait} ASIN chờ giá VM</small>` : ''); };
// the tile of the promo already spent, against its target; several months are added up
function drawPromo(){
  const got = tileMonths.map(m => tileSums.get(m)), ready = got.length > 0 && got.every(Boolean), parts = ready && got.every(g => g.data) ? got.map(g => scoped(g.data)) : null, many = tileMonths.length > 1;
  const u = parts && R.promoUsed({pls: parts.flatMap(p => p.sums.pls)}), upTo = parts && parts.map(p => p.sums).filter(s => s.through >= s.month + '-01').map(s => s.through).sort().pop() || '', who = parts && wide(parts[0]) ? ', ' + wide(parts[0]) : '';
  $('dpPromo').className = 'dp-tile' + (u && u.over ? ' warn' : '');
  $('dpPromo').innerHTML = `<span class="dp-t">Promo đã xài ${many ? tileMonths.length + ' tháng' : my(tileMonths[0])}</span><b class="dp-n">${!ready ? '…' : !u ? '!' : upTo ? '$' + Math.round(u.spent).toLocaleString('en-US') : '—'}</b><span class="dp-s">${!ready ? 'đang tải' : !u ? 'chưa đọc được' : !upTo ? many ? 'các tháng này chưa có số' : 'tháng này chưa có số'
    : u.share === null ? 'chưa có target' + who : `<b>${Math.round(u.share * 100)}%</b> target $${Math.round(u.target).toLocaleString('en-US')}${who}<span class="dp-bar"><i style="width:${Math.min(100, u.share * 100).toFixed(1)}%"></i></span>`}</span>`;
  $('dpPromo').title = upTo ? `${many ? [...tileMonths].sort().map(my).join(', ') + '. ' : ''}Không tính SPT, đến hết ${dmy(upTo)}` : '';
}
// the tile that opens the budget of every PL
function budTile(title, n, text, cls){ $('dpBudFold').className = 'dp-tile bud ' + cls; $('dpBudFold').innerHTML = `<span class="dp-t">${title}</span><b class="dp-n">${n}</b><span class="dp-s">${text}</span><span class="dp-go">${$('dpBudCard').hidden ? 'Xem từng PL' : 'Đóng'}</span>`; }
function drawBudget(){
  const box = $('dpBudget');
  if(sumsError || !sums || !deals){ budTile('Ngân sách', sumsError ? '!' : '…', sumsError ? 'chưa đọc được' : 'đang tính', ''); if(sumsError || (sums && !deals)) box.innerHTML = notice(sumsError || 'Chưa đọc được kế hoạch deal nên chưa có ngân sách.'); return; }
  if(sums.month !== budgetMonth) return budTile(`Ngân sách ${my(budgetMonth)}`, '…', 'đang tính', '');   // another month is on its way
  if(!vmBudget){ if(!box.innerHTML) box.innerHTML = '<div class="empty">Đang tính ngân sách, gồm cả VM deal…</div>'; return; }   // the levels come at once
  const b = budget(); levels = new Map(b.pls.map(p => [p.pl || '', p])); drawLevels();
  const day = R.today(new Date()).slice(0, 7), html = [...new Set([day, budgetMonth, ...sums.months, ...deals.filter(R.runs).flatMap(R.months), ...vmBudget.flatMap(d => d.start_date ? R.months(d) : [d.month])])].sort().reverse().map(m => `<option value="${m}">${my(m)}</option>`).join('');
  if($('dpBudMonth').was !== html) $('dpBudMonth').innerHTML = $('dpBudMonth').was = html;
  $('dpBudMonth').value = budgetMonth;
  const passed = b.pls.filter(p => R.LEVELS.indexOf(p.level) < 3).length, compared = b.pls.filter(p => p.level !== R.LEVELS[4]).length;
  budTile(`Ngân sách ${my(budgetMonth)}${wide(scoped(sums)) ? ', ' + wide(scoped(sums)) : ''}`, compared ? `${passed}<small> / ${compared} PL</small>` : '—', compared ? passed ? 'vượt target promo hoặc MKT' : 'không PL nào vượt target' : 'chưa có target để so', passed ? 'warn' : '');
  const at = box.querySelector('.tablewrap'), top = at && [at.scrollLeft, at.scrollTop];
  const past = sums.through && sums.through >= sums.month + '-01', spentTo = past ? (sums.through < b.to ? sums.through : b.to) : '';
  box.innerHTML = `${vmError ? notice('Chưa đọc được VM deal nên ngân sách bên dưới <b>chưa gồm VM deal</b>. Bấm Tải lại để thử lại.') : ''}<div class="hint">${on('pic') && scoped(sums).byPic ? `Chỉ tính SKU của <b>${esc(pickedText('pic'))}</b>. ` : ''}${spentTo ? `Đã chi tính đến hết ${dmy(spentTo)}` : 'Tháng này chưa có số đã chi'}${b.daysLeft ? `, còn lại ${b.daysLeft} ngày từ ${dmy(b.from)}` : ', tháng đã đủ số đã chi'}. ${R.LEVELS.map(l => [l, b.pls.filter(p => p.level === l).length]).filter(x => x[1]).map(([l, n]) => `${l}: <b>${n}</b>`).join(' · ')}</div>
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

// ---------------- uplift formula ----------------
// every calculation of a deal reads the formula itself; this only says on top of the page that it is not there
let formulaRun = 0;
async function loadFormula(){
  const me = ++formulaRun;
  let error = null;
  try { await (await V2.dealCalc()).formula(); } catch(e){ error = e; console.error(e); }
  if(me !== formulaRun) return;
  $('dpNoFormula').innerHTML = !error ? '' : notice(`<b>Chưa tải được công thức uplift</b> nên chưa tính được unit và chưa lưu được deal mới. ${error.cause && missingSchema(error.cause) ? 'Chạy <b>supabase_uplift_monthly.sql</b> trong SQL Editor.' : 'Bấm Tải lại để thử lại.'}`);
}

// ---------------- table of deals ----------------
// cols = [key, header, number?], by = the column it is sorted by and the direction, cell(column, row)
const headHtml = (cols, by, tips = {}) => cols.map(([k, label, num]) => !k ? '<th></th>' :
    `<th${num ? ' class="num"' : ''} aria-sort="${by.key === k ? by.dir > 0 ? 'ascending' : 'descending' : 'none'}"><button type="button" class="sk-sort" data-sort="${k}">${label}${by.key === k ? by.dir > 0 ? ' ▲' : ' ▼' : ''}</button>${tips[k] || (k === 'units' ? R.forecastTip() : '')}</th>`).join('');
const tableHtml = (cols, list, by, cell, attr = () => '') => `<div class="tablewrap sk-wrap dp-wrap"><table><thead><tr>${headHtml(cols, by)}</tr></thead>
    <tbody>${list.map(d => `<tr${attr(d)}>${cols.map(c => `<td${c[2] ? ' class="num"' : ''}>${cell(c, d)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const kindOf = d => d.old ? 2 : d.vm ? 1 : 0;   // rows that are equal in the sorted column: Vendor Central, VM, old file
const compare = (by, dir) => (a, b) => { const x = by(a), y = by(b); if(x === y) return 0; if(x === null) return 1; if(y === null) return -1; return dir * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'vi')); };   // blanks last
function drawTable(){
  if(!deals) return;

  const vmRows = lockedDeals(), hit = [...deals.map(shown), ...vmRows, ...oldDeals].filter(d => passes(d) && found(d)), gone = hit.filter(d => d.removed_at), n = {plan: hit.length - gone.length, gone: gone.length};
  $('dpGroups').innerHTML = [['plan', 'Trong kế hoạch'], ['gone', 'Đã bỏ']].map(([g, label]) => `<button class="cv-btn${g === group ? ' active' : ''}" type="button" data-g="${g}" aria-pressed="${g === group}">${label} · ${n[g]}</button>`).join('');
  $('dpCols').innerHTML = [[false, 'Gọn'], [true, 'Đầy đủ']].map(([v, label]) => `<button class="cv-btn${v === full ? ' active' : ''}" type="button" data-c="${v}" aria-pressed="${v === full}" title="${v ? 'Mọi cột trên một bảng, kéo ngang để xem' : 'Mỗi deal một dòng, bấm vào dòng để xem chi tiết'}">${label}</button>`).join('');
  drawPhases(hit.filter(d => !d.removed_at));
  $('dpLate').innerHTML = (lateError ? notice(esc(lateError)) : '') + (salesError ? notice(salesError) : '') + (amzError ? notice(amzError) : '') + (oldError ? notice(oldError) : '');
  $('dpThrough').innerHTML = !sales ? '' : sales.through ? `Số bán thật tới hết ngày <b>${dmy(sales.through)}</b>, không tính hôm nay.` : 'Chưa có ngày nào có số bán.';
  $('dpWait').innerHTML = waitHtml();
  drawCalendar();
  const col = COLS.find(c => c[0] === sort.key), by = col[4] || (d => d[sort.key]);
  const cmp = compare(by, sort.dir);
  const list = hit.filter(d => !!d.removed_at === (group === 'gone') && (group !== 'plan' || !F.phase || phaseOf(d) === F.phase)).sort((a, b) => cmp(a, b) || (kindOf(a) - kindOf(b) || (typeof a.id === 'number' ? b.id - a.id : a.id < b.id ? -1 : 1)));
  const all = [...deals, ...vmRows, ...oldDeals].filter(d => !!d.removed_at === (group === 'gone')), hidden = !list.length && searched() && boxed() ? all.filter(quick).length : 0;   // hidden = found by the search, but the boxes leave them out
  drawClear(list.length, all.length);
  drawFull(group === 'gone' ? [] : list.filter(d => !d.old));
  const box = $('dpTable').querySelector('.tablewrap'), at = box && [box.scrollLeft, box.scrollTop];
  $('dpTable').innerHTML = list.length ? full ? tableHtml(COLS, list, sort, (c, d) => c[3](d), d => ` data-id="${d.id}"`) : shortHtml(list)
    : `<div class="empty">${group === 'gone' ? 'Không có deal nào đã bỏ' : 'Không có deal nào'}${all.length ? ' khớp bộ lọc' : group === 'gone' ? '' : ' trong kế hoạch'}.${hidden ? `<div class="dp-hid">“${esc(searched())}” có <b>${hidden}</b> deal ngoài bộ lọc đang chọn. <button type="button" class="btn small" data-widen>Xem ${hidden} deal này</button></div>` : ''}</div>`;
  listed = full ? list : byPl(list).flatMap(p => p[1]); drawExport();
  drawLevels(); const now = $('dpTable').querySelector('.tablewrap'); if(at && now){ now.scrollLeft = at[0]; now.scrollTop = at[1]; }
  loadSales(); loadAmazon();   // here, not in draw(): a filter alone can be the first to show a deal of a new US day
}
// ---------------- export (Excel) ----------------
// Every deal of the table (its filters and its order; a PL folded away counts too) with everything the page knows about it, as numbers and dates Excel can sort and add up.
// A new column of COLS or DETAIL goes here too. [heading, value, format]; blank = not known, never 0
const X_MONEY = '#,##0.00', X_PCT = '0.0%', X_INT = '#,##0', X_TIMES = '0.00', X_DAY = 'dd/mm/yyyy';
const perUnit = (v, of) => v === null || v === undefined || !of ? null : v / of, stamp = v => v ? when(v) : '';
const lastRead = d => (amazon(d) || {}).last || null, unread = v => v === null ? '' : v || 'Không có';
const XCOLS = [
  ['SKU', d => d.sku], ['ASIN', d => asinOf(d)], ['Tên sản phẩm', d => skuOf(d).product_name], ['PIC', d => skuOf(d).pic], ['Main PL', d => skuOf(d).main_pl], ['Sub PL', d => skuOf(d).sub_pl], ['Kênh', d => skuOf(d).channel], ['Lifecycle', d => skuOf(d).lifecycle],
  ['Tồn Y4A hiện nay', d => skuOf(d).salable_y4a, X_INT], ['Tồn AMZ hiện nay', d => skuOf(d).salable_amz, X_INT],
  ['Nguồn deal', d => d.vm ? 'VM deal đã khóa' : d.old ? 'File Excel cũ' : 'Vendor Central'], ['Loại deal', d => d.type], ['Event', eventName], ['Giai đoạn', d => d.removed_at ? 'Đã bỏ' : PHASES.find(p => p[0] === phaseOf(d))[1]], ['Trạng thái', d => d.status], ['Nhãn', d => allLabels(d).join('; ')],
  ['Ngày bắt đầu', d => d.start_date, X_DAY], ['Ngày kết thúc', d => d.end_date, X_DAY], ['Số ngày', d => d.days, X_INT],
  ['Giá deal', d => d.price, X_MONEY], ['Giá lúc lưu deal', d => d.price_now, X_MONEY], ['Nguồn giá lúc lưu', d => d.price_source], ['% giảm giá', d => d.price === null || !d.price_now ? null : 1 - d.price / d.price_now, X_PCT],
  ['Funding mỗi unit', d => d.funding, X_MONEY], ['Funding % giá deal', d => perUnit(d.funding, d.price), X_PCT], ['Funding tối đa', d => d.max_funding, X_MONEY],
  ['Plan: unit/ngày trước deal', d => d.units_per_day, X_TIMES], ['Plan: uplift giảm giá', d => d.uplift_discount, X_TIMES], ['Plan: uplift ngoài giảm giá', d => d.uplift_type, X_TIMES], ['Plan: unit', d => d.units, X_INT], ['Plan: GMV', d => d.gmv, X_MONEY], ['Plan: chi phí promo', d => d.cost, X_MONEY], ['Plan: %Ads', d => d.ads_rate, X_PCT], ['Plan: lane', d => d.lane],
  ['Plan: giá thường', d => d.normal_price, X_MONEY], ['Plan: CM3/unit giá thường', d => d.cm3_normal, X_MONEY], ['Plan: CM3/unit giá deal', d => d.cm3_deal, X_MONEY], ['Plan: CM3 % giá deal', d => perUnit(d.cm3_deal, d.price), X_PCT], ['Plan: tổng CM3', plannedTotal, X_MONEY],
  ['Thật: số ngày đã chạy', d => or0(actual(d), a => a.ran), X_INT], ['Thật: số ngày còn lại', d => or0(actual(d), a => a.left), X_INT], ['Thật: ngày thiếu số', d => or0(actual(d), a => dayList(a.missing))],
  ['Thật: unit', d => or0(sold(d), a => a.units), X_INT], ['Thật: unit/ngày', d => or0(sold(d), a => a.units / a.ran), X_TIMES], ['Thật: % unit Plan', d => or0(sold(d), a => perUnit(a.units, d.units)), X_PCT], ['Thật: GMV', d => or0(sold(d), a => a.gmv), X_MONEY], ['Thật: NMV', d => or0(sold(d), a => a.nmv), X_MONEY], ['Thật: giá bán trung bình', d => or0(made(d), r => r.price), X_MONEY],
  ['Thật: glance views', d => or0(rise(d), u => u.now.gvDays ? u.now.gv : null), X_INT], ['Thật: CR', d => or0(rise(d), u => u.now.cr), X_PCT], ['Thật: Ads đã chi', d => or0(sold(d), a => a.ads), X_MONEY], ['Thật: promo của deal', d => or0(sold(d), a => d.vm ? a.vm : a.promo), X_MONEY], ['Thật: % chi phí Plan đã dùng', d => or0(sold(d), a => a.used), X_PCT], ['Thật: vượt chi phí Plan', d => or0(sold(d), a => a.over || null), X_MONEY],
  ['Thật: cả promo của SKU', d => or0(sold(d), a => a.promo), X_MONEY], ['Promo: VM', d => or0(sold(d), a => d.vm ? a.vm : null), X_MONEY], ['Promo: deal', d => or0(sold(d), a => a.deal), X_MONEY], ['Promo: coupon', d => or0(sold(d), a => a.coupon), X_MONEY], ['Promo: discount', d => or0(sold(d), a => a.discount), X_MONEY], ['Promo: chưa rõ loại', d => or0(sold(d), a => a.other || null), X_MONEY],
  ['Thật: CM3/unit', d => or0(made(d), r => r.cm3), X_MONEY], ['Thật: tổng CM3', realTotal, X_MONEY], ['Lời / lỗ', d => (r => !r || r.cm3 === null ? '' : (r.loss ? 'Lỗ' : 'Lời') + (result(d) ? '' : ' tới nay'))(made(d))], ['Vì sao chưa có CM3 thật', d => or0(made(d), r => r.noCm3 && first(r.noCm3))],
  ['BAU: số ngày tính', d => or0(rise(d), u => u.bau.days), X_INT], ['BAU: unit/ngày', d => or0(rise(d), u => u.bau.perDay), X_TIMES], ['BAU: GV/ngày', d => or0(rise(d), u => u.bau.gvPerDay), X_INT], ['BAU: CR', d => or0(rise(d), u => u.bau.cr), X_PCT], ['Uplift unit', d => or0(rise(d), u => u.units), X_TIMES], ['Uplift GV', d => or0(rise(d), u => u.gv), X_TIMES], ['Uplift CR', d => or0(rise(d), u => u.cr), X_TIMES], ['Vì sao chưa có uplift', d => or0(rise(d), u => u.why && first(u.why))],
  ['Amazon: badge', d => or0(lastRead(d), l => unread(l.badge))], ['Amazon: coupon', d => or0(lastRead(d), l => unread(l.coupon))], ['Amazon: giá đang bán', d => or0(lastRead(d), l => l.price), X_MONEY], ['Amazon: đọc lúc (US Pacific)', d => or0(lastRead(d), l => readAt(l.at))], ['BSR trước deal', d => or0(amazon(d), z => z.before.bsr), X_INT], ['BSR trong deal', d => or0(amazon(d), z => z.during.bsr), X_INT],
  ['Trùng ngày với', d => sales ? A.shared(d, everyDeal(), sales, R.today(new Date())).map(x => `${x.type} ${span(x)}`).join('; ') : ''], ['Mã promotion', d => d.promo_code], ['Link promo', d => d.promo_link], ['Ghi chú', d => d.note], ['Lý do', d => d.reason], ['Góp ý của leader', d => said(d).map(([t, who, at]) => `${t} (${who || 'Không rõ'}, ${when(at)})`).join('\n')],
  ['Tạo bởi', d => d.created_by_name], ['Tạo lúc', d => stamp(d.created_at)], ['Sửa bởi', d => d.updated_by_name], ['Sửa lúc', d => stamp(d.updated_at)], ['Bỏ bởi', d => d.removed_by_name], ['Bỏ lúc', d => stamp(d.removed_at)]];
// the days of "Số thật", one row a deal and day
const XDAYS = [['SKU'], ['Main PL'], ['PIC'], ['Loại deal'], ['Deal từ', X_DAY], ['Deal đến', X_DAY], ['Ngày', X_DAY], ['Unit', X_INT], ['GV', X_INT], ['CR', X_PCT], ['GMV', X_MONEY], ['NMV', X_MONEY], ['Chi phí VM', X_MONEY], ['Cả promo của SKU', X_MONEY], ['Giá đang bán', X_MONEY], ['Badge'], ['Coupon'], ['BSR', X_INT], ['Ghi chú']];
function xDays(d){
  const a = actual(d), z = amazon(d), of = new Map((a ? a.days : []).map(x => [x.date, x])), on = new Map((z ? z.days : []).filter(x => x.any).map(x => [x.date, x])), s = skuOf(d);
  return [...new Set([...of.keys(), ...on.keys()])].sort().map(date => { const x = of.get(date), m = on.get(date) || {}, ok = x && !x.missing;
    return [d.sku, s.main_pl, s.pic, d.type, d.start_date, d.end_date, date, ok ? x.units : null, ok && x.gv > 0 ? x.gv : null, ok && x.gv > 0 ? Math.max(0, x.units) / x.gv : null, ok ? x.gmv : null, ok ? x.nmv : null, ok && d.vm ? x.vm : null, ok ? x.promo : null, m.price, unread(m.badge ?? null), unread(m.coupon ?? null), m.bsr, ok ? '' : 'Chưa có số bán']; });
}
let listed = [];   // the deals of the table, in its order
const reading = list => list.some(d => (actual(d) === undefined && !salesError) || (amazon(d) === undefined && !amzError));
function drawExport(){
  const b = $('dpExport'), wait = reading(listed);
  b.disabled = !listed.length || wait; b.title = !listed.length ? 'Không có deal nào để xuất' : wait ? 'Đang tải số bán thật và số trên Amazon' : `Tải Excel ${listed.length} deal đang hiện trong bảng, đủ mọi cột và số từng ngày`;
}
// rows → a sheet; formats = the format of each column. A day ('yyyy-mm-dd') becomes a date of Excel
function sheet(X, head, rows, formats, wide = {}){
  const ws = X.utils.aoa_to_sheet([head, ...rows.map(r => r.map((v, i) => v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v)) ? null : formats[i] === X_DAY && v ? Date.parse(v) / 864e5 + 25569 : v))]);
  formats.forEach((z, c) => { if(z) for(let r = 1; r <= rows.length; r++){ const cell = ws[X.utils.encode_cell({r, c})]; if(cell && cell.t === 'n') cell.z = z; } });
  ws['!cols'] = head.map(h => ({wch: wide[h] || Math.max(11, h.length + 2)})); ws['!autofilter'] = {ref: ws['!ref']};
  return ws;
}
async function exportDeals(){
  const b = $('dpExport'); if(!deals || b.disabled) return;
  b.disabled = true; b.setAttribute('aria-busy', 'true');
  try {
    const list = listed, what = filterText(true), gone = group === 'gone';   // as at the click
    const rows = list.map(d => XCOLS.map(c => c[1](d))), days = list.flatMap(xDays), through = sales && sales.through, lack = [salesError && 'số bán thật, uplift và CM3 thật', amzError && 'badge, coupon, giá và BSR trên Amazon', oldError && 'deal của file Excel cũ'].filter(Boolean);
    const about = [['Phần của kế hoạch', gone ? 'Đã bỏ' : 'Trong kế hoạch'], ['Số deal', list.length], ['Bộ lọc', what || 'Không lọc'], ['Xuất lúc', when(new Date().toISOString())], ['Số bán thật tới hết ngày', through ? dmy(through) : 'Chưa có'], ...(lack.length ? [['Chưa đọc được khi xuất', lack.join('; ')]] : []), [],
      ['Ô trống', 'Chưa có số hoặc chưa tính được, không phải bằng 0.'], ['Plan', 'Số dự kiến, tính lúc lưu deal và giữ nguyên sau đó.'], ['Thật', 'Mọi unit, GMV, Ads và promo của SKU trong những ngày deal chạy, tới ngày có số mới nhất. Hai deal của một SKU trùng ngày thì cả hai cùng có số của ngày đó, đừng cộng lại (xem cột "Trùng ngày với").'],
      ['Thật: promo của deal', 'VM deal đã khóa: chỉ funding × unit. Deal khác: mọi promo của SKU, không gồm chi phí VM.'], ['Thật: tổng CM3', 'CM3 thật mỗi unit × số bán. Deal chưa bán được unit nào: phần Ads và promo đã tốn.'], ['BAU', `Trung bình mỗi ngày trong ${A.BAU} ngày trước deal, bỏ ngày có funding và ngày hết hàng.`], ['Uplift', 'Trong deal gấp mấy lần BAU.'], ['Amazon', 'Lần đọc Keepa gần nhất trong những ngày deal chạy.'], ['Tồn kho, PIC, Main PL, kênh', 'Của SKU hiện nay, không phải lúc chạy deal.']];
    await window.ttXLSX();
    const X = window.XLSX, wb = X.utils.book_new(), text = {'Tên sản phẩm': 44, 'Link promo': 30, 'Ghi chú': 30, 'Lý do': 30, 'Góp ý của leader': 40, 'Nhãn': 26, 'Vì sao chưa có CM3 thật': 34, 'Vì sao chưa có uplift': 34, 'Main PL': 22, 'Event': 20};
    X.utils.book_append_sheet(wb, sheet(X, XCOLS.map(c => c[0]), rows, XCOLS.map(c => c[2]), text), 'Các deal');
    if(days.length) X.utils.book_append_sheet(wb, sheet(X, XDAYS.map(c => c[0]), days, XDAYS.map(c => c[1]), {'Main PL': 22}), 'Từng ngày');
    const info = X.utils.aoa_to_sheet(about); info['!cols'] = [{wch: 28}, {wch: 120}]; X.utils.book_append_sheet(wb, info, 'Thông tin');
    X.writeFile(wb, `Yes4All_Ke_hoach_deal${gone ? '_da_bo' : ''}_${F.month.length ? [...F.month].sort().join('_') : 'tat_ca'}_${R.today(new Date())}.xlsx`);
    toast(`Đã xuất ${list.length} deal`);
  } catch(e){ console.error(e); toast('Không xuất được file: ' + ((e && e.message) || e)); }
  finally { b.removeAttribute('aria-busy'); drawExport(); }
}
const say = html => { $('dpMsg').innerHTML = html; };
// the ASINs that wait for a price of the VM after the lock, by PL: in no sum and not in the table
function waitHtml(){
  const by = new Map(); locked.filter(d => d.final === 'wait').forEach(d => { const k = `${skuOf(d).main_pl || 'Chưa có Main PL'} (kỳ ${my(d.month)})`; by.set(k, (by.get(k) || 0) + 1); });
  return by.size ? `Manual PO chưa có trong bảng và ngân sách: ${[...by].map(([k, n]) => `${esc(k)} <b>${n} ASIN chờ giá VM</b>`).join(' · ')}. Leader nhập giá ở trang <a href="vm-deal.html">VM deal</a>.` : '';
}
// ---------------- a locked VM deal ----------------
// what the dialogs of VM deal (vm-offer.js, vm-locked.js) need of this page
const readNums = () => vmReading ||= INV.fresh([...skus.keys()], [...skus.values()].filter(s => !s.hidden).map(s => s.sku)).then(n => { const v = vmNums = {skus: [...skus.values()], ...n}; return INV.demand([...skus.keys()], n).then(d => { v.demand = d; }, e => console.error(e)); }).catch(e => { console.error(e); vmReading = null; });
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
function numbersHtml(d, how, had){
  const h = R.howText(how, d.units_per_day);
  const item = (label, v, note) => `<div><span>${label}</span><b>${v}</b>${note ? `<small>${note}</small>` : ''}</div>`;
  return `${badges(d) ? `<div>${badges(d)}</div>` : ''}
    <div class="dp-nums">${item('CM3 thường', or(d.cm3_normal, v => money(v)), or(d.cm3_normal, v => pct(v / d.normal_price)))}${item('List price (RRP)', or(d.normal_price, v => money(v)), 'trong file cost, để tính %Ads và %MKT')}${item('Ads 90 ngày qua', or(had, pct), `trong deal ${pct(d.ads_rate)}`)}${item('Funding tối đa', or(d.max_funding, v => money(v)), 'để CM3 không âm')}${item('% giảm giá', off(d), or(d.price_now, v => 'giá đang bán ' + money(v)))}
      ${item('Uplift giảm giá', or(d.uplift_discount, times))}${item('Uplift ngoài giảm giá', times(d.uplift_type))}${item('Unit dự kiến' + R.forecastTip(), or(d.units, int), `${d.units_per_day.toFixed(1)} mỗi ngày × ${d.days} ngày${h ? ' ' + h.uplift : ''}`)}
      ${item('GMV dự kiến', or(d.gmv, v => money(v, 0)))}${item('Chi phí dự kiến', or(d.cost, v => money(v)), 'unit × funding')}</div>
    ${h ? `<p>${h.range ? `<b>${h.range.replace(/^t/, 'T')}</b> (8 trên 10 deal cũ nằm trong khoảng như vậy).` : ''}${h.weak.length ? ` Dễ lệch nhiều vì ${esc(h.weak.join(', '))}.` : ''}<br>Uplift ${h.uplift} = ${esc(h.parts)}.</p>` : ''}
    <p>Số bán trung bình của ${dmy(d.units_from).slice(0, 5)}–${dmy(d.units_to)}${d.price_source ? `, giá đang bán theo ${esc(d.price_source)}` : ''}.</p>`;
}
// The figures of a deal while it is typed and before it is saved, as on the decision of a VM deal: the price, the CM3 as one sum, the rest folded. id = what the ids start with; asks = the Ads % can be typed
const FMT = {usd: v => money(v), pct, round: int};
const figuresHtml = (id, asks) => `<div id="${id}Sum" role="status"></div><section class="vo-cm3">${R.cm3Rows(id, asks)}</section><details class="vo-all" id="${id}More" hidden><summary>Xem thêm số liệu</summary><div id="${id}Nums" class="dp-box"></div></details>`;
// d: the deal with its numbers, price and funding null while they are not typed; q: {parts, had, how} of the numbers; whole = all six inputs are there. d null: no numbers, why = what to do about it
function drawFigures(id, d, q, whole, asks, why){
  $(id + 'More').hidden = !d || !whole;
  if(!d){ $(id + 'Sum').innerHTML = `<p>${why}</p>`; return R.cm3Draw(id, null); }
  const now = d.price_now, noCost = d.missing.find(m => m.startsWith('thiếu cost'));
  $(id + 'Sum').innerHTML = `<p class="cm-offer">${d.price !== null ? `Giá deal <b>${money(d.price)}</b>, ${R.againstNow(d.price, now, FMT)}` : `${now === null ? 'Thiếu giá đang bán' : `Đang bán <b>${money(now)}</b>`}. Điền giá deal để xem lời hay lỗ.`}</p>`;
  R.cm3Draw(id, {numbers: d, parts: q.parts, price: d.price, funding: d.funding, had: q.had, asks, gmv: d.gmv, total: d.cost, units: whole ? 'thiếu giá đang bán' : 'điền đủ loại deal, ngày, giá và funding', cost: noCost && esc(noCost.replace(/^t/, 'T'))}, FMT, noCost ? '<i class="vo-lack">thiếu</i>' : '—');
  $(id + 'Nums').innerHTML = whole ? numbersHtml(d, q.how, q.had) : '';
}
// a new deal in one line, and what is optional and filled in
const dealLine = d => `<p class="cm-offer"><b>${esc(d.type)}</b>, chạy <b>${span(d)}</b> (${d.days} ngày), trạng thái ${esc(d.status)}${d.event ? `, event ${esc(d.event)}` : ''}</p>${[['reason', d.reason], ['promo_code', d.promo_code], ['promo_link', d.promo_link], ['note', d.note]].filter(x => x[1]).map(([f, v]) => `<p class="cm-more">${R.LABEL[f]}: ${esc(v)}</p>`).join('')}`;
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
  let seen = 0, busy = false, adsTyped = false;   // adsTyped: the Ads % is no longer the one proposed
  const d = dialog(old ? `Sửa deal ${old.type} của SKU ${old.sku}` : 'Thêm deal', `${begun ? '<p>Deal đã đến ngày bắt đầu: không đổi được SKU, và số dự kiến tính theo mức bán, giá đang bán, Ads và uplift lúc lưu deal.</p>' : ''}${old ? said(old).map(([t, who, at, what]) => notice(`<b>${what}</b> (${esc(who || 'Không rõ')}, ${when(at)}): ${esc(t)}`)).join('') : ''}${old && old.returned_at ? '<p>Sửa loại deal, ngày, giá deal, funding, SKU hoặc lý do rồi lưu thì nhãn "Góp ý" mất.</p>' : ''}<div class="sk-form">
      <label>SKU<input id="dpf_sku" list="dpf_skus" value="${v('sku')}" autocomplete="off" maxlength="20" placeholder="Gõ SKU hoặc tên"${begun ? ' disabled' : ''}></label>
      <label>Loại deal<select id="dpf_type">${options(R.TYPES.map(t => [t]), old && old.type, 'Chọn loại…')}</select></label>
      <p class="wide" id="dpfSku"></p>
      ${EP.fields(events, old && old.event_id, 'dpf_event_id', 'dpfSlot')}
      <label class="dp-l">Ngày bắt đầu<input type="date" id="dpf_start_date" value="${v('start_date')}"></label><label>Ngày kết thúc<input type="date" id="dpf_end_date" value="${v('end_date')}"></label>
      <label class="dp-l">Giá deal ($)<input id="dpf_price" value="${v('price')}" inputmode="decimal" maxlength="12" autocomplete="off"></label><label>Funding ($ mỗi unit)<input id="dpf_funding" value="${v('funding')}" inputmode="decimal" maxlength="12" autocomplete="off"></label></div>
      <div id="dpfOver" role="status"></div>${figuresHtml('dpf', !begun)}
      <div class="sk-form"><label class="wide" id="dpfReasonBox">Lý do chạy dù CM3 âm<textarea id="dpf_reason" rows="2" maxlength="2000">${v('reason')}</textarea></label>
      <label>Trạng thái<select id="dpf_status">${options(R.STATUSES.map(s => [s]), old ? old.status : 'New')}</select></label><label>Mã promotion<input id="dpf_promo_code" value="${v('promo_code')}" maxlength="100" autocomplete="off"></label>
      <label class="wide">Link promo<input id="dpf_promo_link" type="url" value="${v('promo_link')}" maxlength="1000" autocomplete="off" placeholder="https://"></label>
      <label class="wide">Ghi chú<textarea id="dpf_note" rows="2" maxlength="2000">${v('note')}</textarea></label></div>
      <datalist id="dpf_skus">${[...skus.values()].filter(ownSku).map(s => `<option value="${esc(s.sku)}">${esc(s.product_name)}</option>`).join('')}</datalist>`,
    [['Hủy', close], ['Tiếp tục', next, true]], old ? [['Bỏ deal', () => removeDeal(old, d)]] : []);
  d.classList.add('dp-wide');
  hold(d, id);
  // US midnight went by while the form was open: the stored average, price and Ads count from now on, so the form starts again
  const dayCame = () => { if(!old || R.started(old, R.today(new Date())) === begun) return false;
    say(notice(`Chưa lưu gì. Deal ${esc(old.type)} của SKU ${esc(old.sku)} vừa đến ngày bắt đầu (giờ US Pacific) nên cách tính số dự kiến đổi. Bấm Sửa để làm lại.`)); d.close(); return true; };
  const FIELDS = ['sku', 'type', 'event_id', 'start_date', 'end_date', 'price', 'funding', 'reason', 'status', 'promo_code', 'promo_link', 'note'];
  const form = () => Object.fromEntries(FIELDS.map(f => [f, $('dpf_' + f).value]));
  // the Ads % of the deal: as typed, else the one stored with it; null = that of the last 90 days. From the first day on the stored one stays
  const rateOf = deal => begun ? null : (adsTyped ? R.adsPart($('dpfMkt').value).rate : null) ?? (old && deal.sku === old.sku ? old.ads_rate : null);
  async function facts(deal){
    const at = R.loadAt(begun ? old.start_date : deal.start_date || R.today(new Date()), new Date()), key = deal.sku + ' ' + R.today(at);
    if(!cache.has(key)){ const p = DC.load(deal.sku, at); cache.set(key, p); p.catch(() => cache.delete(key)); }
    const f = await cache.get(key), rate = rateOf(deal); return f && rate !== null ? {...f, mktRate: rate} : f;
  }
  // the numbers of the deal as typed: those stored with it while neither its six inputs nor its Ads % changed. whole = all six are there
  async function quote(deal, whole = true){
    const kept = whole && old && R.sameInputs(deal, old) && (begun || rateOf(deal) === old.ads_rate);
    let f, r;
    try { f = await facts(deal); r = whole ? R.work(f, deal, begun ? old : null, DC, V3.cm3Calc) : R.preview(f, deal, DC, V3.cm3Calc); } catch(e){ if(!kept) throw e; console.error(e); }   // the stored numbers need nothing, only the lines of the CM3 do
    const had = f ? f.adsRate : undefined;
    if(!kept) return {...r, had};
    const numbers = nums(shown(old)), p = r && r.parts;
    return {ok: true, kept, numbers, had, parts: p && numbers.cm3_deal !== null ? {...p, before: numbers.cm3_deal + deal.funding + p.mkt} : null};
  }
  const fieldOf = e => ({SKU: 'sku', 'Loại deal': 'type', 'Ngày bắt đầu': 'start_date', 'Ngày kết thúc': 'end_date', 'Giá deal': 'price', Funding: 'funding', 'Lý do': 'reason', 'Link promo': 'promo_link'})[e.split(':')[0]];
  const askReason = on => { $('dpfReasonBox').hidden = !on && !$('dpf_reason').value.trim(); };
  async function show(){
    const me = ++seen, f = form(), {deal} = R.read(f, DC), s = skus.get(deal.sku), last = s && R.lastEnd(deals, deal.sku, R.today(new Date()), id);
    $('dpfSku').innerHTML = !f.sku.trim() ? '' : !s ? `SKU ${esc(deal.sku)} không có trên dashboard.` : `${ownSku(s) ? '' : `<b class="dp-bad">SKU này không thuộc bạn.</b> `}<b>${esc(s.product_name)}</b><br>${esc([s.asin || 'chưa có ASIN', s.main_pl, s.pic].filter(Boolean).join(' · '))}<br>Deal gần nhất kết thúc: <b>${last ? dmy(last) : 'chưa có'}</b> ${V2.trendButton(s.sku, 'Xem sức bán')}`;
    const bad = DC.check(R.input(deal)), blank = R.INPUTS.some(k => !f[k].trim()), wrong = [...bad.filter(e => f[fieldOf(e)].trim()), R.adsPart(begun ? '' : $('dpfMkt').value).error].filter(Boolean);
    const vm = bad.some(e => /^(SKU|Ngày)/.test(e)) ? [] : vmClash(deal, old);
    $('dpfOver').innerHTML = (vm.length ? notice(`<b>Chưa lưu được.</b> ${esc(vmClashText(deal, vm))}.`) : '') + (bad.some(e => /^(SKU|Ngày)/.test(e)) ? '' : overlapHtml(R.overlaps([...deals, ...oldDeals], deal, id)));
    const none = why => { askReason(false); if(!s && !adsTyped && !begun) $('dpfMkt').value = ''; drawFigures('dpf', null, null, false, !begun, why); };
    if(!s) return none('Chọn SKU để xem list price, %Ads và CM3. Điền thêm giá deal và funding là thấy lời hay lỗ.');
    if(wrong.length) return none(wrong.map(e => esc(e) + '.').join('<br>'));
    if(!$('dpfSum').querySelector('.cm-offer')) none('Đang lấy giá, cost và số bán…');
    let q;
    try { q = await quote(deal, !blank); } catch(e){ console.error(e); q = {ok: false, errors: ['Chưa tính được số dự kiến: ' + String((e && e.message) || e)]}; }
    if(me !== seen || !d.open) return;   // typed on meanwhile
    if(!q.ok) return none(q.errors.map(e => esc(e.replace(/\.?$/, '.'))).join('<br>'));
    askReason(q.numbers.cm3_deal < 0);
    draw1(blank ? {...deal, price: deal.price > 0 ? deal.price : null, funding: deal.funding >= 0 ? deal.funding : null, ...q.numbers, gmv: null, cost: null} : R.money({...deal, ...q.numbers}), q, !blank);
  }
  function draw1(row, q, whole){
    const ads = $('dpfMkt');
    if(ads){ if(!adsTyped && document.activeElement !== ads) ads.value = +(row.ads_rate * 100).toFixed(1); ads.disabled = busy || row.lane === 'SPT'; }
    drawFigures('dpf', row, q, whole, !begun);
  }
  const pick = EP.bind($('dpf_event_id'), $('dpfSlot'), $('dpf_start_date'), $('dpf_end_date'), () => events);
  let wait = 0;
  d.oninput = e => { if(busy) return; tell(d, '');
    pick(e.target);
    if(e.target.id === 'dpfMkt') adsTyped = !!e.target.value.trim();   // emptied = the proposed one again
    if(e.target.id === 'dpf_sku' && !begun){ adsTyped = false; $('dpfMkt').value = ''; }   // another SKU, another Ads %
    seen++; clearTimeout(wait); wait = setTimeout(show, 250); };
  show();

  const fail = errors => { tell(d, errors.map(e => e.replace(/\.?$/, '.')).join(' '), true);
    const f = fieldOf(errors[0]), el = errors[0].startsWith('%Ads') ? $('dpfMkt') : f && $('dpf_' + f); if(el) el.focus(); };
  async function next(){
    if(busy || saving || dayCame()) return;
    const {deal, errors} = R.read(form(), DC), s = skus.get(deal.sku);
    if(!errors.length && !s) errors.push(`SKU: ${deal.sku} không có trên dashboard`);
    else if(!errors.length && !ownSku(s)) errors.push(`SKU: ${deal.sku} không thuộc bạn`);
    const ads = begun ? {error: ''} : R.adsPart($('dpfMkt').value); if(ads.error) errors.push(ads.error);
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
    draw1(full, q, true);
    if(R.needsReason(full)){ askReason(true); return fail([`Lý do: CM3 tại giá deal đang âm (${money(full.cm3_deal)}), ghi lý do mới lưu được`]); }
    tell(d, '');
    const changes = R.diff(old && {...shown(old), event: eventName(old) || null}, full);
    if(old && !changes.length) return tell(d, 'Chưa có gì thay đổi.', true);
    const box = confirmBox(old ? 'Lưu thay đổi?' : 'Lưu deal vào kế hoạch?', `<p>${esc(s.sku)} · ${esc(s.product_name)}. Deal thuộc tháng ${my(R.month(deal))}.</p>${overlapHtml(R.overlaps([...deals, ...oldDeals], deal, id))}
      ${old ? changesHtml(changes) : dealLine(full)}${q.kept ? '<p>Số dự kiến giữ như lúc lưu trước.</p>' : figuresHtml('dpc', false)}`, 'Xác nhận lưu',
      () => dayCame() ? box.close() : send(box, () => sb.rpc('save_deal', {p_id: id, p_version: old && old.version, p_deal: deal, p_numbers: q.numbers}), row => { put(row); group = 'plan';
        if(F.mine && !handle(row) && (!old || !deals.some(handle))) F.mine = false;   // a new deal, or the last one handled: back to the whole plan
        if(F.lost && !lost(row) && (!old || !everyDeal().some(lost))) F.lost = false;
        if(!found(row)) say(notice(`Đã lưu deal của SKU <b>${esc(row.sku)}</b>. Bảng đang không hiện deal này vì ô tìm nhanh ở đầu trang.`));
        else if(!F.mine && !F.lost && (!passes(row) || (F.phase && phaseOf(row) !== F.phase))) clearFilters();   // the deal just saved is on screen
        if(!C.place(row, calMonth)) calMonth = R.month(row);
        draw(); toast(old ? 'Đã lưu thay đổi' : 'Đã thêm deal vào kế hoạch'); }, d));
    if(!q.kept){ box.classList.add('dp-wide'); drawFigures('dpc', full, q, true, false); }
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
  const begun = R.started(old, R.today(new Date())), had = (begun ? old.request_text : old.return_reason) || '';
  const d = dialog(`Góp ý cho PIC, deal ${old.type} của SKU ${old.sku}`, `<p>${span(old)}, PIC ${esc(skuOf(old).pic) || 'chưa có'}. ${begun ? 'PIC thấy góp ý khi mở trang, làm xong thì bấm "Đã xử lý".'
      : 'PIC thấy góp ý khi mở trang. Deal tạm không tính vào ngân sách cho đến khi PIC sửa, hoặc đến ngày chạy.'}</p><div class="sk-form"><label class="wide">PIC cần làm gì?<textarea id="dpsText" rows="3" maxlength="2000">${esc(had)}</textarea></label></div>`,
    [['Hủy', close], ['Gửi góp ý', () => {
      const t = $('dpsText').value.trim();
      if(!t || t === had){ $('dpsText').focus(); return tell(d, t ? 'Nội dung chưa đổi.' : 'Bạn chưa ghi góp ý.', true); }
      send(d, () => begun ? sb.rpc('request_deal', {p_id: id, p_version: old.version, p_text: t}) : sb.rpc('return_deal', {p_id: id, p_version: old.version, p_reason: t}), row => { put(row); draw(); toast('Đã gửi góp ý'); });
    }, true]]);
  hold(d, id); $('dpsText').focus();
}
async function settle(id){
  if(!await stored(id)) return;
  const old = deals && deals.find(d => d.id === id);
  if(!old || !old.request_at || !canEdit(old) || saving || document.querySelector('dialog[open]')) return;
  const box = confirmBox('Đã xử lý góp ý?', `<p><b>${esc(old.type)}</b> của SKU <b>${esc(old.sku)}</b>, ${span(old)}.</p>${notice(`${esc(old.request_text)} (${esc(old.request_by_name || 'Không rõ')}, ${when(old.request_at)})`)}<p>Góp ý rời danh sách cần xử lý và vẫn xem được trong lịch sử.</p>`, 'Đã xử lý',
    () => send(box, () => sb.rpc('settle_deal_request', {p_id: id, p_version: old.version}), row => { put(row); draw(); toast('Đã xử lý góp ý'); }));
  hold(box, id);
}

// ---------------- history ----------------
const AS = {price: v => money(v), funding: v => money(v), cm3_deal: v => money(v), cm3_normal: v => money(v), cost: v => money(v), max_funding: v => money(v), price_now: v => money(v), gmv: v => money(v, 0), units: int, units_per_day: v => (+v).toFixed(1),
  ads_rate: pct, uplift_discount: times, uplift_type: times, start_date: dmy, end_date: dmy};
const valueText = (f, v) => v === null || v === '' ? '<i>trống</i>' : esc((AS[f] || String)(v));
const changesHtml = (list, fresh) => `<div class="tablewrap"><table><thead><tr><th>Mục</th>${fresh ? '<th>Giá trị</th>' : '<th>Đang có</th><th>Đổi thành</th>'}</tr></thead><tbody>${list.map(([f, a, b]) =>
  `<tr><td>${R.LABEL[f]}</td>${fresh ? '' : `<td class="sk-why">${valueText(f, a)}</td>`}<td class="sk-why"><b>${valueText(f, b)}</b></td></tr>`).join('')}</tbody></table></div>`;
const ACTION = {create: 'tạo deal', edit: 'sửa deal', fill: 'mở trang, dashboard tính thêm số còn thiếu', remove: 'bỏ deal', return: 'góp ý cho PIC', request: 'góp ý cho PIC', settle: 'đánh dấu góp ý đã xử lý'};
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
const RULES = '<b>Plan</b> = số dự kiến, được tính lúc lưu và giữ nguyên khi giá, số bán hay cost đổi sau đó; sửa SKU, loại, ngày, giá deal hoặc funding thì tính lại.<br>• <b>BAU</b> = mức trung bình mỗi ngày trong 30 ngày trước deal, chỉ lấy ngày không có funding và còn hàng. Ngày hết hàng: tồn kho bằng 0 và không bán được, hoặc bán dưới 15% mức thường ngày của SKU bán từ 7 unit mỗi ngày.<br>• <b>Uplift</b> = trong deal gấp mấy lần BAU, tính riêng cho Unit, GV (glance views) và CR (unit ÷ GV).<br>• <b>Promo đã chi</b> = mọi promo của SKU trong những ngày deal chạy; chi phí VM chỉ tính ở VM Deal.<br>• <b>CM3 thật</b> (tính tới nay khi deal đang chạy) = cùng cách tính với CM3 Plan, nhưng dùng giá bán trung bình, Ads và promo thật của SKU trong các ngày deal chạy. <b>Total CM3</b> = CM3 thật mỗi unit × số bán. Deal xong mà âm thì có nhãn <b>Lỗ</b>.<br>• <b>Trên Amazon</b> = badge, coupon và giá đọc từ Keepa, khoảng 2 tiếng một lần khi deal đang chạy. Hai lần đọc liền nhau không thấy: Best Deal, PED có nhãn <b>Mất badge</b>; Coupon, VPC có nhãn <b>Mất coupon</b>. Lần không đọc được thì bỏ qua.<br>• <b>Unit</b> = số bán trung bình 15 ngày × số ngày × uplift. Uplift tính bằng công thức học từ các deal đã chạy, mỗi tháng học lại một lần; deal đã lưu giữ số cũ.<br>• <b>Chi phí</b> = unit × funding mỗi unit.<br>• Deal thiếu cost hoặc thiếu giá đang bán có nhãn, và tự có số khi SKU đủ dữ liệu.<br><b>VM Deal</b> trong bảng là các ASIN "Sẽ chạy" của những kỳ đã khóa, chỉ leader sửa hoặc bỏ được. Chi phí VM thật = funding mỗi unit × unit khách đặt của từng ngày.<br>Deal thuộc tháng của ngày bắt đầu, ngày tính theo giờ US Pacific.';

const BUDGET = 'Ngân sách của cả Main PL trong một tháng, không tính hàng SPT. Bộ lọc của bảng deal không đổi phần này.<br>• <b>Promo dự kiến</b> = promo đã chi + chi phí các deal trong những ngày còn lại (chi phí mỗi deal chia đều theo ngày).<br>• <b>Ads dự kiến</b> = Ads đã chi + Ads trung bình 15 ngày gần nhất × số ngày còn lại.<br>• So với target thường của tháng, không dùng stretch. Bằng đúng target là không vượt.<br>• Không tính SKU đang ẩn, deal đã bỏ, Cancelled, Rejected, và deal có góp ý mà PIC chưa sửa, chưa đến ngày chạy.<br>Vượt ngân sách chỉ là cảnh báo, vẫn lưu deal được.';
function build(page){
  // the buttons of the page stand next to its title, in the header that all pages share (dashboard.css shows them on this page only)
  document.querySelectorAll('header .dp-top').forEach(x => x.remove());
  if(lead() || canAdd()) document.querySelector('header').insertAdjacentHTML('beforeend', `<div class="dp-top">${lead() ? '<button class="btn" type="button" id="dpEvents">Event</button>' : ''}${canAdd() ? '<button class="btn primary" type="button" id="dpAdd">+ Thêm deal</button>' : ''}</div>`);
  page.innerHTML = `
    <div class="card dp-flt" role="group" aria-label="Bộ lọc của cả trang"><div class="dp-fs-g">${FILTERS.map(([k, id, label]) => FP.html(k, id, label)).join('')}</div>
      <div class="dp-fr"><span id="dpCount" role="status">Đang tải…</span><button class="btn small" id="dpClear" type="button" hidden>Xóa lọc</button><button class="btn small" id="dpReload" type="button">↻ Tải lại</button></div></div>
    <div id="dpNoFormula" role="status"></div><div id="dpOwes" role="status"></div>
    <div class="dp-tiles"><div id="dpPhases" role="group" aria-label="Lọc theo giai đoạn"></div><button type="button" id="dpTodo" class="dp-tile" disabled></button><div id="dpPromo" class="dp-tile"><span class="dp-t">Promo đã xài</span><b class="dp-n">…</b></div><button type="button" id="dpBudFold" class="dp-tile bud" aria-controls="dpBudCard"></button></div>
    <div class="card" id="dpBudCard" hidden><div class="sk-head"><h3>Ngân sách theo Main PL ${window.tipI ? tipI(BUDGET) : ''}</h3><div class="sk-tools"><div class="fld"><label for="dpBudMonth">Tháng ngân sách</label><select class="sk-sel" id="dpBudMonth"></select></div></div></div>
      <div id="dpBudget"><div class="empty">Đang tính ngân sách…</div></div></div>
    <div class="card" id="dpCalCard" hidden><div id="dpCal"></div></div>
    <div class="card dp-main"><div class="dp-main-h"><h3>Các deal ${window.tipI ? tipI(`Deal Vendor Central, VM deal đã khóa và deal của file Excel trước đây (chỉ để xem, không tính vào ngân sách). ${canAdd() ? lead() ? 'Bạn nhập và sửa được deal của mọi SKU.' : 'Bạn nhập và sửa được deal các SKU của mình.' : 'Bạn xem được kế hoạch, không sửa được.'}<br>• ${RULES}`) : ''}</h3>
        <div class="cv-toggle" id="dpGroups" role="group" aria-label="Phần của kế hoạch"></div><div class="cv-toggle seg" id="dpCols" role="group" aria-label="Số cột"></div><button type="button" class="btn small dp-exp" id="dpExport" disabled><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/></svg>Export Excel</button><small id="dpWhat"></small></div>
      <div class="v2-note sk-msg" id="dpMsg" role="status"></div><div class="sk-msg" id="dpLate" role="status"></div><div class="hint" id="dpWait"></div>
      <div id="dpTable"><div class="empty">Đang tải kế hoạch deal…</div></div>
      <div class="dp-notes"><div class="hint" id="dpThrough"></div><div class="hint" id="dpFull"></div></div></div>`;
  calMonth = R.today(new Date()).slice(0, 7);
  boxes = FP.mount(page.querySelector('.dp-fs-g'), {ready: () => !!deals, get: k => F[k] || [], set: setFilter, text: pickText, words: pickedText, options: optionsOf});
  // only the deals with a word of the leader (mine) or without their badge (lost); again = as the page opens
  const only = (k, at) => { if(!deals) return; const on = !F[k]; F.mine = F.lost = false; clearFilters(); F[k] = on; if(!on) asOpened(); group = 'plan'; draw(); const b = at(); if(b) b.focus({preventScroll: true}); };
  $('dpTodo').onclick = () => only('mine', () => $('dpTodo'));
  // the budget of every PL opens from its tile; the choice is kept in this browser
  const fold = shut => { $('dpBudCard').hidden = shut; $('dpBudFold').setAttribute('aria-expanded', String(!shut)); const go = $('dpBudFold').querySelector('.dp-go'); if(go) go.textContent = shut ? 'Xem từng PL' : 'Đóng'; };
  let shut = true; try { shut = localStorage.getItem('dp-budget') !== 'open'; } catch(e){} fold(shut);
  $('dpBudFold').onclick = () => { shut = !shut; fold(shut); try { localStorage.setItem('dp-budget', shut ? 'shut' : 'open'); } catch(e){} };
  $('dpBudMonth').onchange = e => { budgetMonth = e.target.value; loadBudget(); };
  $('dpBudget').onclick = e => { const b = e.target.closest('[data-pl]'); if(b && deals && sums) budgetDetail(b.dataset.pl); };
  $('dpPhases').onclick = e => { const b = e.target.closest('[data-phase]'); if(!b || !deals) return; const k = b.dataset.phase; F.phase = F.phase === k ? '' : k; drawTable(); $('dpPhases').querySelector(`[data-phase="${k}"]`).focus(); };
  $('dpClear').onclick = () => { if(!deals) return; F.mine = F.lost = false; clearFilters(); if(searched()) V2.setGS({}); else draw(); $('dpPic').focus(); };   // setGS draws the page
  $('dpCols').onclick = e => { const b = e.target.closest('[data-c]'); if(!b || !deals) return; full = b.dataset.c === 'true'; try { localStorage.setItem('dp-cols', full ? 'full' : 'short'); } catch(e){} drawTable(); $('dpCols').querySelector('.active').focus(); };
  $('dpExport').onclick = exportDeals;
  $('dpOwes').onclick = e => { const vm = e.target.closest('[data-vm]'); if(vm) onVm(vm); };
  $('dpReload').onclick = () => { V2.clearMemo(); say(''); load(); };
  $('dpGroups').onclick = e => { const b = e.target.closest('[data-g]'); if(b && deals){ group = b.dataset.g; drawFilters(); drawTable(); $('dpGroups').querySelector('.active').focus(); } };
  if($('dpAdd')) $('dpAdd').onclick = () => editDeal(null);
  if($('dpEvents')) $('dpEvents').onclick = () => { if(deals) eventBox.list(); };
  V2.hoverCard($('dpTable'), productOf); V2.hoverCard($('dpCal'), productOf);
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch(e){} };
  $('dpCal').onclick = e => {
    const at = k => e.target.closest(`[data-${k}]`), dl = at('deal'), c3 = at('cm3'), mv = at('step') || at('now');
    if(dl) return showDeal(dl.dataset.deal);
    if(c3) return showDeal(c3.dataset.cm3);
    if(at('lost')) return only('lost', () => $('dpCal').querySelector('[data-lost]'));
    if(at('cm3all')) cm3All = !cm3All;
    else if(at('chart')){ cm3Shut = !cm3Shut; keep('dp-cm3', cm3Shut ? 'shut' : 'open'); }
    else if(mv){ cm3All = false; calMonth = mv.dataset.step ? C.step(calMonth, +mv.dataset.step) : R.today(new Date()).slice(0, 7); if(F.month.length === 1){ F.month = [calMonth]; drawFilters(); drawTable(); drawSums(); } }   // with one month picked on top the whole page goes along
    else return;
    drawCalendar(); if(!$('dpCal').contains(document.activeElement)) $('dpCal').querySelector('[data-step]').focus();
  };
  $('dpTable').onclick = e => {
    if(e.target.closest('[data-widen]')){ clearFilters(); draw(); $('dpClear').focus(); return; }   // only what is searched is left
    const s = e.target.closest('[data-sort]'), ed = e.target.closest('[data-edit]'), lg = e.target.closest('[data-log]'), sy = e.target.closest('[data-say]'), st = e.target.closest('[data-settle]'), ac = e.target.closest('[data-actual]'), vm = e.target.closest('[data-vm]');
    if(vm) onVm(vm);
    const sh = e.target.closest('[data-shut]'); if(sh){ const pl = sh.dataset.shut; if(!shutPls.delete(pl)) shutPls.add(pl); drawTable(); $('dpTable').querySelector(`[data-shut="${CSS.escape(pl)}"]`).focus({preventScroll: true}); return; }
    const row = e.target.closest('.dp-row'), key = row && row.dataset.id;   // a click anywhere on a deal opens what is under it, one on a button does what it says
    if(row && (e.target.closest('[data-row]') || (!e.target.closest('button, a') && !String(getSelection())))){ if(!openRows.delete(key)) openRows.add(key); drawTable(); $('dpTable').querySelector(`[data-row="${CSS.escape(key)}"]`).focus({preventScroll: true}); return; }
    if(s){ const k = s.dataset.sort; sort.dir = sort.key === k ? -sort.dir : COLS.find(c => c[0] === k)[2] ? -1 : 1; sort.key = k; drawTable(); $('dpTable').querySelector(`[data-sort="${k}"]`).focus(); }
    if(ed) editDeal(+ed.dataset.edit);
    if(lg) showLog(+lg.dataset.log);
    if(sy) sayOn(+sy.dataset.say);
    if(st) settle(+st.dataset.settle);
    if(ac) showActual(ac.dataset.actual);
  };
}
// again = the page is open already and only the quick search of the top bar changed
function render(again){
  if(!$('dpTable')) build($('view-plan'));
  if(again){ F.mine = F.lost = false; if(deals) draw(); } else if(!saving) load();
}
window.DPL = {render};
})();
