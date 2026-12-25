// VM deal page: which SKUs to ask the VM a deal for in a month, and why (VmList). No DOM, no Supabase; the page is vm-deal.js.
// Stock, AMS 3M, MOC 3M and the arrival date come from inventory.js (INV): the Inventory Tracking tab uses the same functions.
// Tests: node --test tests/vm-list.test.mjs
globalThis.VmList = (function(){
'use strict';

const LIMIT = 3;       // months of cover: above it a SKU is suggested
const MIN_IDLE = 20;   // units (Y4A + AMZ, without arrivals): a SKU with no sales in 3 months is suggested from here up
const EPS = 1e-9;      // 300 ÷ 99.99999999999999 must not count as above 3
const over = moc => moc !== null && moc > LIMIT + EPS;

const REASON = {over: 'MOC trên 3', coming: 'Hàng sắp về', nosales: '3 tháng không có số bán',
  spt: 'SPT, không tham gia VM deal', under: 'MOC từ 3 trở xuống', few: `3 tháng không có số bán, tồn dưới ${MIN_IDLE} unit`, empty: 'Hết hàng, 3 tháng không có số bán'};
const SUGGESTED = ['over', 'coming', 'nosales'];

// deals run on US Pacific days
const today = now => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);
const addMonths = (month, n) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 10);
// the day a deal without a chosen date is taken to start: the first of the month, or today once that is past
const startDay = (month, day) => month > day ? month : day;

// Is the lot in the US and sellable before the deal starts? A lot past its date that is still in the tracker did not arrive: not counted.
const arrives = (lot, start, INV) => { const eta = INV.etaFile(lot); return lot.country === 'USA' && !!eta && eta >= lot.log_date && eta < start; };

// skus: rows of the table skus. nums = {sell, asin, inc: rows of the inventory tables, by: Map sku → Map date → units, days: dates with sales data, max: latest sales date}
// → one row per SKU, in the order given: group 'list' (suggested), 'noasin' (would be, but has no ASIN) or 'out'
function build(skus, nums, start, INV){
  const m3 = INV.m3(nums.days, nums.max), sell = new Map(nums.sell.map(r => [r.sku, r]));
  if(!m3.days.length) throw new Error('Không có ngày bán nào trong 3 tháng');   // AMS would be unknown, not 0
  const group = rows => { const m = new Map(); rows.forEach(r => { if(!m.has(r.sku)) m.set(r.sku, []); m.get(r.sku).push(r); }); return m; };
  const asins = group(nums.asin), lots = group(nums.inc.filter(l => arrives(l, start, INV)));
  return skus.map(s => {
    const {y4a, amz, tot} = INV.stock(sell.get(s.sku), asins.get(s.sku) || []);
    const a = INV.ams(nums.by.get(s.sku), m3.days, m3.cal), inc = (lots.get(s.sku) || []).reduce((t, l) => t + (+l.qty || 0), 0);
    const moc = INV.moc(tot, a), after = INV.moc(tot + inc, a), asin = String(s.asin || '').trim();
    const why = /spt/i.test(s.channel || '') ? 'spt' : moc === null ? (tot >= MIN_IDLE ? 'nosales' : tot > 0 ? 'few' : 'empty') : over(moc) ? 'over' : over(after) ? 'coming' : 'under';
    return {sku: s.sku, asin, name: s.product_name || '', pic: s.pic || 'Unassigned', pl: s.main_pl || '', subPl: s.sub_pl || '', lifecycle: s.lifecycle || '', channel: s.channel || '',
      y4a, amz, tot, inc, ams: a.ams, moc, after, why, group: !SUGGESTED.includes(why) ? 'out' : asin ? 'list' : 'noasin'};
  });
}

return {build, startDay, today, addMonths, REASON};
})();
