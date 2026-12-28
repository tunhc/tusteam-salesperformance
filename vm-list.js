// VM deal page: which SKUs to ask the VM a deal for in a month, and why, who is done, and the file for the VM (VmList).
// No DOM, no Supabase; the page is vm-deal.js.
// Stock, AMS 3M, MOC 3M and the arrival date come from inventory.js (INV): the Inventory Tracking tab uses the same functions.
// Tests: node --test tests/vm-list.test.mjs
globalThis.VmList = (function(){
'use strict';

const LIMIT = 3;       // months of cover: above it a SKU is suggested
const MIN_IDLE = 20;   // units (Y4A + AMZ, without arrivals): a SKU with no sales in 3 months is suggested from here up
const NOBODY = 'Unassigned';   // the PIC of a SKU without one, as in the database functions
const EPS = 1e-9;      // 300 ÷ 99.99999999999999 must not count as above 3
const over = moc => moc !== null && moc > LIMIT + EPS;

const REASON = {over: 'MOC trên 3', coming: 'Hàng sắp về', nosales: '3 tháng không có số bán',
  spt: 'SPT, không tham gia VM deal', under: 'MOC từ 3 trở xuống', few: `3 tháng không có số bán, tồn dưới ${MIN_IDLE} unit`, empty: 'Hết hàng, 3 tháng không có số bán',
  added: 'PIC thêm', lapsed: 'Không còn đạt luật'};   // the last two: on the list whatever the rule says
const SUGGESTED = ['over', 'coming', 'nosales'];

// deals run on US Pacific days
const today = now => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);
const addMonths = (month, n) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 10);
// the day a deal without a chosen date is taken to start: the first of the month, or today once that is past
const startDay = (month, day) => month > day ? month : day;

// Is the lot in the US and sellable before the deal starts? A lot past its date that is still in the tracker did not arrive: not counted.
const arrives = (lot, start, INV) => { const eta = INV.etaFile(lot); return lot.country === 'USA' && !!eta && eta >= lot.log_date && eta < start; };

// skus: rows of the table skus. nums = {sell, asin, inc: rows of the inventory tables, by: Map sku → Map date → units, days: dates with sales data, max: latest sales date, first: Map sku → first day of sales of those that are new in the 3 months, demand: INV.demand(), left out = not read}
// items: Map sku → its row of vm_list_items (what people decided). A chosen start date takes the place of `start` for that SKU.
// → one row per SKU, in the order given: group 'list' (suggested, added, dated or with an event), 'noasin' (would be, but has no ASIN), 'removed' or 'out'
function build(skus, nums, start, INV, items = new Map()){
  const m3 = {...INV.m3(nums.days, nums.max), first: nums.first}, sell = new Map(nums.sell.map(r => [r.sku, r]));
  if(!m3.days.length) throw new Error('Không có ngày bán nào trong 3 tháng');   // AMS would be unknown, not 0
  const group = rows => { const m = new Map(); rows.forEach(r => { if(!m.has(r.sku)) m.set(r.sku, []); m.get(r.sku).push(r); }); return m; };
  const startOf = sku => (items.get(sku) || {}).start_date || start;
  const asins = group(nums.asin), lots = group(nums.inc.filter(l => arrives(l, startOf(l.sku), INV)));
  return skus.map(s => {
    const {y4a, amz, tot} = INV.stock(sell.get(s.sku), asins.get(s.sku) || []);
    const a = INV.amsIn(s.sku, nums.by.get(s.sku), m3), inc = (lots.get(s.sku) || []).reduce((t, l) => t + (+l.qty || 0), 0);
    const moc = INV.moc(tot, a), after = INV.moc(tot + inc, a), asin = String(s.asin || '').trim();
    // what is left on the first day of the deal, once the sales until then are taken off; undefined = the forecast is not there
    const left = nums.demand ? INV.stockOn(tot, (lots.get(s.sku) || []).map(l => ({day: INV.etaFile(l), qty: +l.qty || 0})), nums.demand, s.sku, startOf(s.sku)) : undefined;
    const why = /spt/i.test(s.channel || '') ? 'spt' : moc === null ? (tot >= MIN_IDLE ? 'nosales' : tot > 0 ? 'few' : 'empty') : over(moc) ? 'over' : over(after) ? 'coming' : 'under';
    const it = items.get(s.sku) || {}, listed = why !== 'spt' && (SUGGESTED.includes(why) || !!it.added || !!it.start_date || !!it.event_id);
    return row({sku: s.sku, asin, name: s.product_name || '', pic: s.pic || NOBODY, pl: s.main_pl || '', subPl: s.sub_pl || '', lifecycle: s.lifecycle || '', channel: s.channel || '',
      y4a, amz, tot, inc, left, ams: a.ams, moc, after, why, added: !!it.added, group: it.removed && why !== 'spt' ? 'removed' : !listed ? 'out' : asin ? 'list' : 'noasin'}, it);
  });
}
// The numbers of now of the ASINs with a quote. deals: rows with {sku, start}; year: INV.year(), null = not read (yet).
// → Map sku → {ams3, amsY, moc3, mocY, y4a, amz, inv, inc, sold, invDeal}; null = unknown (no stock row, or nothing sold), undefined = the year or the forecast is not there.
// invDeal = inv + inc − sold: sold is what the forecast sells before the first day, as far as there is stock for it
function now(deals, nums, year, start, INV){
  const starts = new Map(deals.map(r => [r.sku, {start_date: r.start || null}])), has = new Set([...nums.sell, ...nums.asin].map(r => r.sku));
  return new Map(build(nums.skus.filter(s => starts.has(s.sku)), nums, start, INV, starts).map(r => {
    const known = has.has(r.sku), of = v => known ? v : null, y = year ? INV.amsIn(r.sku, year.by.get(r.sku), year) : undefined;
    return [r.sku, {ams3: r.ams, amsY: y && y.ams, moc3: of(r.moc), mocY: y && of(INV.moc(r.tot, y)), y4a: of(r.y4a), amz: of(r.amz), inv: of(r.tot), inc: of(r.inc), sold: r.left === undefined ? undefined : of(r.tot + r.inc - r.left), invDeal: r.left === undefined ? undefined : of(r.left)}];
  }));
}
// what a row of the page has besides the numbers: the stored decision, and the reasons it shows
function row(r, it = {}){
  const fits = SUGGESTED.includes(r.why), on = r.group === 'list' || r.group === 'noasin';
  return {...r, start: it.start_date || '', end: it.end_date || '', event: it.event_id || null, rev: it.rev || 0, by: it.updated_by_name || '',
    back: fits || r.added || it.start_date || it.event_id ? 'restore' : 'add',   // how a removed one gets back on the list: as it was, or by hand when nothing else puts it there
    reasons: !on ? [r.why] : [...(r.added ? ['added'] : []), ...(fits ? [r.why] : r.added ? [] : ['lapsed'])]};
}
// a closed list: the stored lines, with the dates and the event as they are now (vm_list_items), the only things that still change
const closed = (lines, items) => lines.map(l => row({sku: l.sku, asin: l.asin, name: l.product_name, pic: l.pic, pl: l.main_pl || '', subPl: l.sub_pl || '', lifecycle: l.lifecycle || '', channel: l.channel || '',
  y4a: l.y4a, amz: l.amz, tot: l.y4a + l.amz, inc: l.inc, ams: l.ams, moc: l.moc, after: l.moc_after, why: l.why, added: l.added, group: 'list'}, items.get(l.sku)));

// marks: rows of vm_list_done → per PIC with something on the list or removed from it: how many ASINs, how many without dates, done or not.
// Done holds for the ASINs the PIC reported: one more or one less, also through the stock, and it is over.
function progress(rows, marks){
  const by = new Map(), of = pic => { if(!by.has(pic)) by.set(pic, {pic, skus: [], nodate: 0}); return by.get(pic); };
  rows.forEach(r => { if(r.group === 'removed') of(r.pic); if(r.group === 'list'){ const p = of(r.pic); p.skus.push(r.sku); if(!r.start) p.nodate++; } });
  return [...by.values()].map(p => { const mark = marks.find(m => m.pic === p.pic) || null, had = new Set(mark ? mark.skus : []);
    return {...p, mark, done: !!mark && !mark.changed && had.size === p.skus.length && p.skus.every(k => had.has(k))}; }).sort((a, b) => a.pic.localeCompare(b.pic, 'vi'));
}
// what is wrong with these dates for a list of that month ('' = nothing); save_vm_items() checks the same. was = the first day it has already: that one may be past
const dmy = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
const badDates = (month, day, start, end, was) => !start || !end ? 'Chọn cả ngày bắt đầu và ngày kết thúc.' : start.slice(0, 7) !== month.slice(0, 7) ? `Ngày bắt đầu phải nằm trong tháng ${dmy(month).slice(3)}.`
  : start < day && start !== was ? `Ngày bắt đầu ${dmy(start)} đã qua: hôm nay là ${dmy(day)} theo giờ US Pacific.` : end < start ? 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' : '';
// Two SKUs with one ASIN: one row, that of the SKU with more stock
function perAsin(rows){
  const best = new Map();
  rows.forEach(r => { const had = best.get(r.asin); if(!had || r.tot > had.tot) best.set(r.asin, r); });
  return [...best.values()];
}
// The file for the VM: ASIN and name, nothing else.
function vmFile(XLSX, rows){
  const ws = XLSX.utils.aoa_to_sheet([['ASIN', 'Product name'], ...perAsin(rows).map(r => [r.asin, r.name])]), wb = XLSX.utils.book_new();
  ws['!cols'] = [{wch: 14}, {wch: 70}];
  XLSX.utils.book_append_sheet(wb, ws, 'ASIN');
  return wb;
}

return {build, now, closed, progress, badDates, perAsin, vmFile, startDay, today, addMonths, REASON, NOBODY};
})();
