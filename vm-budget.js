// What the budget of a product line rests on, read from Supabase (window.VmBudget): the sums of deal_budget(), the Vendor Central deals and the VM deals.
// Used by VM deal (vm-offer.js: one ASIN, before and after it) and Kế hoạch deal (deal-plan.js, which has its own Vendor Central deals), so that both show the same
// level. Which deals count and the budget itself are in deal-rules.js (DealRules.vmBudget, budget, around); fetched by v2.js with those pages.
window.VmBudget = (function(){
'use strict';
const DR = window.DealRules, {missingSchema} = V2.h;
const WAIT = 30e3, KEEP = 10 * 60e3, UNREAD = 'chưa đọc được số bán để tính unit';
const DEAL_COLS = 'id,sku,type,start_date,end_date,price,funding,status,removed_at,returned_at,days,gmv,cost,units_per_day,units_from,units_to,price_now,price_source,ads_rate,lane,normal_price,cm3_normal,cm3_deal,max_funding,uplift_discount,uplift_type,units,missing';

// what the calculator needs of a SKU, kept for some minutes: the budget is read again before every answer
const memo = new Map(), forget = () => memo.clear();
function factsOf(DC, sku, at, key){
  key = sku + ' ' + key;
  const had = memo.get(key);
  if(had && Date.now() - had.at < KEEP) return had.facts;
  const facts = DC.load(sku, at);
  memo.set(key, {at: Date.now(), facts}); facts.catch(() => memo.delete(key));
  return facts;
}
const each = (list, fn) => { const queue = [...list], work = async () => { while(queue.length) await fn(queue.shift()); }; return Promise.all([1, 2, 3, 4].map(work)); };

// The VM deals for DealRules.budget. An accepted ASIN counts as it was stored, and so does every one that runs in a locked month; another one with a Manual PO is worked out here, at the latest price of the VM.
// moved: {month, skus: Set, start, end} = dates about to be saved
async function vm(DC, moved){
  let rows, items; const isOpen = r => r.status !== 'accepted' && r.final !== 'run';   // no stored numbers and days to go by
  try {
    rows = await fetchAllRows(o => sb.from('vm_deal_asins').select('month,asin,sku,status,final,manual_po,price,funding,start_date,end_date,units,total_funding', o).or('status.eq.accepted,manual_po.is.true,final.eq.run').order('month').order('asin'));
    const months = [...new Set(rows.filter(isOpen).map(r => r.month))];
    items = months.length ? await fetchAllRows(o => sb.from('vm_list_items').select('month,sku,start_date,end_date', o).in('month', months).not('start_date', 'is', null).order('month').order('sku')) : [];
  } catch(e){ if(missingSchema(e)) return []; throw e; }
  const dates = new Map(items.map(i => [i.month + i.sku, i])), old = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const list = rows.map(r => {
    const open = isOpen(r), move = moved && moved.month === r.month && moved.skus.has(r.sku), at = !open ? r : move ? {start_date: moved.start, end_date: moved.end} : dates.get(r.month + r.sku) || {};
    return {month: r.month.slice(0, 7), asin: r.asin, sku: r.sku, status: r.status, final: r.final || '', po: r.manual_po === true, price: r.price, funding: r.funding, start_date: at.start_date || null, end_date: at.end_date || null, units: open ? null : r.units, cost: open ? null : r.total_funding};
  });
  // one that ended long ago has no day left in any budget
  await each(list.filter(d => isOpen(d) && !d.final && d.price !== null && d.start_date && d.end_date >= old), async d => {
    try {
      const r = DR.work(await factsOf(DC, d.sku, DR.loadAt(d.start_date, new Date()), d.start_date), {...d, type: 'VM Deal'}, null, DC, V3.cm3Calc);
      if(r.ok && r.numbers.units !== null) Object.assign(d, {units: r.numbers.units, cost: r.numbers.units * d.funding});
    } catch(e){ console.error(e); d.unread = e && e.message === DC.NO_FORMULA ? 'chưa tải được công thức uplift' : UNREAD; }
  });
  return DR.vmBudget(list);
}
// The Vendor Central deals as Kế hoạch deal shows them: units that are not stored are worked out when they can be by now
async function vc(DC){
  const rows = await fetchAllRows(o => sb.from('deal_plan').select(DEAL_COLS, o).is('removed_at', null).order('id'));
  await each(rows.filter(d => d.units === null), async d => { try { Object.assign(d, DR.fill(d, await factsOf(DC, d.sku, new Date(), 'now'), DC, V3.cm3Calc).row); } catch(e){ console.error(e); } });
  return rows;
}
async function sums(month){
  const {data, error} = await sb.rpc('deal_budget', {p_month: month + '-01'}).abortSignal(AbortSignal.timeout(WAIT));
  if(error) throw error;
  return data;
}
// → {sums: one per month ('yyyy-mm'), deals: every deal, Vendor Central and VM}. Throws when a read fails
async function read(months, moved){
  const DC = await V2.dealCalc(), [s, a, b] = await Promise.all([Promise.all(months.map(sums)), vc(DC), vm(DC, moved)]);
  return {sums: s, deals: [...a, ...b]};
}
return {vm, read, forget};
})();
