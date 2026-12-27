// What a deal really sold, its uplift against BAU, and what it brought once it is done: real CM3 (DealActual). No DOM, no Supabase; the page is deal-plan.js, the sales come from
// deal_sales() in supabase_deal_actual.sql. The only place that works these out. It takes any deal with sku, start_date, end_date,
// units and cost (units, cost null = not known), and status, removed_at as in the table deal_plan. A VM deal has vm: true, final and funding too. Needs deal-rules.js (DealRules); the CM3 comes from the deal calculator (deal-calc.js), passed in as DC.
// Tests: node --test tests/deal-actual.test.mjs
globalThis.DealActual = (function(){
'use strict';

const NO_SALES = 'Chưa có số bán', LOSS = 'Lỗ thật';
const BAU = 30;   // days before the first one that BAU is taken from
const BEFORE = 15;   // days before the first one that the uplift factors are held against (deal-forecast.js), and the BSR before a deal
const OOS_SHARE = .15, STEADY = 7;   // a day below 15% of the median counts as out of stock, as in Inventory (INV.ams); only of a SKU that sells 7 a day or more: a slower one has days of 0 with stock
const cents = v => Math.round(v * 100) / 100;
const dayNo = iso => Date.parse(iso) / 864e5, isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10), least = (a, b) => a < b ? a : b;

// the deals that have sales to look up: in the plan, not Cancelled or Rejected, first day reached; a VM deal only when it runs in a locked month
const tracked = (deal, today) => DealRules.runs(deal) && (!deal.vm || deal.final === 'run') && DealRules.started(deal, today);
const key = d => d.sku + ' ' + d.start_date + ' ' + d.end_date + (d.vm ? ' ' + d.funding : '');   // what the sales of a deal depend on

// deals → what to ask deal_sales() for: their days and the days before them
const ask = (deals, before = BAU) => deals.map(d => ({sku: d.sku, start_date: isoOf(dayNo(d.start_date) - before), end_date: d.end_date}));
// answer of deal_sales(ask(asked)) → the sales to look up in, the VM deals that cost money in them, and the cost of every SKU
function read(data, asked){
  const rows = new Map(data.sales.map(([sku, date, units, gmv, promo, deal, coupon, discount, ads, nmv = null, gv = 0]) => [sku + ' ' + date, {units, gmv, promo, deal, coupon, discount, ads, nmv, gv}]));
  return {through: data.through, days: data.days, rows, costs: data.costs, oos: new Set((data.oos || []).map(([sku, date]) => sku + ' ' + date)), asked: new Set(asked.map(key)), vm: asked.filter(d => d.vm && d.final === 'run')};
}

// ---------------- what the VM deals cost ----------------
// The files have no cost of a VM deal by itself: it is funding × units ordered, and the file has it inside another kind: in deal while only the hourly file is in,
// in discount once the daily file is (hourly.ts). It is taken out there, so nothing counts twice.
const vmCost = (d, r) => cents(d.funding * Math.max(0, r.units));
// the promo of one day of a SKU as this deal shows it: a VM deal with its own cost, every deal without that of the others
//   vm = own cost, elsewhere = that of other VM deals, under = $ the file has less than the VM deals cost: then the worked out cost counts, and the kind is 0
function promoOf(deal, r, sales, date){
  const on = sales.vm.filter(d => d.sku === deal.sku && d.start_date <= date && date <= d.end_date);
  if(!on.length) return {...r, vm: 0, elsewhere: 0, under: 0};
  const kind = sales.days[date] ? 'deal' : 'discount', all = cents(on.reduce((t, d) => t + vmCost(d, r), 0)), vm = deal.vm ? vmCost(deal, r) : 0, rest = Math.max(0, cents(r[kind] - all));
  return {...r, [kind]: all ? rest : r[kind], promo: all ? cents(r.promo - r[kind] + rest + vm) : r.promo, vm, elsewhere: cents(all - vm), under: vm ? Math.max(0, cents(all - r[kind])) : 0};
}
// What the leader changed of the funding after the lock. log: the rows of vm_list_changes of the month of the deal, oldest first → [{from, to, at, by}].
// An ASIN that does not run keeps no funding in the history, so one that runs again is compared with what it had before
function fundingMoves(log, asin){
  const out = []; let last = null;
  log.filter(c => c.new_value && c.new_value.asin === asin).forEach(c => {
    const of = v => v && v.funding !== undefined && v.funding !== null ? +v.funding : null, from = of(c.old_value) ?? last, to = of(c.new_value);
    if(from !== null && to !== null && from !== to) out.push({from, to, at: c.changed_at, by: c.changed_by_name || ''});
    last = to ?? from;
  });
  return out;
}

// null = nothing to show (not in the plan any more, or before its first day), undefined = the sales of this deal were not read yet
//   state     'none' no day with sales yet, 'running', 'done' the sales reach the last day
//   ran, left, missing   days with sales, days after the latest day with sales, days before it on which nobody of the team has sales
//   units, gmv, promo, deal, coupon, discount, ads   sums over days; other = promo the file put in none of the three
//   vm, elsewhere, under   see promoOf(): vm is in promo, elsewhere (the cost of other VM deals on these days) is not
//   used, over   what the deal spent / cost of the whole deal (null = no cost), $ above that cost (0 = not above). Spent = promo, of a VM deal its own cost only
//   unsplit   days with the hourly file only: deal and discount are in one sum
//   nmv       real NMV over days, null = deal_sales() of before the NMV
//   days      [{date, missing, units, gv, gmv, nmv, promo, vm, under}]
function compute(deal, sales, today){
  if(!tracked(deal, today)) return null;
  if(!sales.asked.has(key(deal))) return undefined;
  const total = dayNo(deal.end_date) - dayNo(deal.start_date) + 1, to = sales.through ? least(deal.end_date, sales.through) : '';
  const days = [], sum = {units: 0, gmv: 0, promo: 0, deal: 0, coupon: 0, discount: 0, ads: 0, vm: 0, elsewhere: 0, under: 0};
  let nmv = 0;
  for(let n = dayNo(deal.start_date); to && n <= dayNo(to); n++){
    const date = isoOf(n), row = sales.rows.get(deal.sku + ' ' + date), missing = !(date in sales.days), r = row && promoOf(deal, row, sales, date);
    if(r){ Object.keys(sum).forEach(f => { sum[f] += r[f]; }); nmv = nmv === null || r.nmv === null ? null : nmv + r.nmv; }
    days.push({date, missing, units: r ? r.units : 0, gv: r ? r.gv : 0, gmv: r ? r.gmv : 0, nmv: r ? r.nmv : 0, promo: r ? r.promo : 0, vm: r ? r.vm : 0, under: r ? r.under : 0});
  }
  const missing = days.filter(d => d.missing).map(d => d.date), ran = days.length - missing.length, left = total - days.length, spent = deal.vm ? sum.vm : sum.promo;
  const out = {total, ran, left, missing, days, ...sum, nmv: nmv === null ? null : cents(nmv), other: Math.round((sum.promo - sum.deal - sum.coupon - sum.discount - sum.vm) * 100) / 100, unsplit: days.filter(d => sales.days[d.date]).map(d => d.date)};
  if(!ran) return {...out, state: 'none', used: null, over: 0};
  return {...out, state: left ? 'running' : 'done',
    used: deal.cost ? spent / deal.cost : null, over: deal.cost === null ? 0 : Math.max(0, Math.round(spent * 100) - Math.round(deal.cost * 100)) / 100};
}

// the other deals of the SKU that ran on a day of this one: the sales of that day are in both
function shared(deal, deals, sales, today){
  const of = d => { const a = compute(d, sales, today); return a ? a.days.filter(x => !x.missing).map(x => x.date) : []; }, mine = new Set(of(deal));
  return !mine.size ? [] : deals.filter(d => d !== deal && d.id !== deal.id && d.sku === deal.sku && of(d).some(x => mine.has(x))).sort((a, b) => a.start_date < b.start_date ? -1 : 1);
}

// ---------------- uplift against BAU ----------------
const middle = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// units, glance views and conversion rate of some days. A day without glance views has not been read: it counts for the units only. Returns do not count, as on Overview
function traffic(rows){
  const seen = rows.filter(r => r.gv > 0), sum = (l, f) => l.reduce((t, r) => t + f(r), 0), units = Math.max(0, sum(rows, r => r.units)), gv = sum(seen, r => r.gv), sold = sum(seen, r => Math.max(0, r.units));
  return {days: rows.length, units, perDay: rows.length ? units / rows.length : null, gvDays: seen.length, gv, gvPerDay: seen.length ? gv / seen.length : null, sold, cr: gv ? sold / gv : null};
}
// BAU = the average of the days, out of the 30 right before the deal, on which the SKU had no funding (promo, or a VM deal) and was not out of stock. A day without a row of the SKU is 0 units.
// a = compute(deal, …). null = the deal has no day with sales yet. Works while the deal runs too
//   bau, now      traffic() of those days and of the days of the deal so far
//   funded, oos   how many of the 30 days were left out for it (missing: nobody of the team has sales)
//   units, gv, cr   how many times BAU, null = cannot be said; why = why units cannot, '' = it can
function uplift(deal, a, sales){
  if(!a || !a.ran) return null;
  const from = dayNo(deal.start_date), rowOf = date => sales.rows.get(deal.sku + ' ' + date) || {units: 0, gv: 0, promo: 0}, before = [], out = {funded: 0, oos: 0, missing: 0};
  for(let n = from - BAU; n < from; n++){
    const date = isoOf(n), r = rowOf(date);
    if(!(date in sales.days)) out.missing++;
    else if(r.promo > 0 || sales.vm.some(d => d.sku === deal.sku && d.start_date <= date && date <= d.end_date)) out.funded++;
    else before.push({...r, none: sales.oos.has(deal.sku + ' ' + date)});
  }
  const usual = middle(before.map(r => r.units)), kept = before.filter(r => !(r.units <= 0 && r.none) && !(usual >= STEADY && r.units < OOS_SHARE * usual)); out.oos = before.length - kept.length;
  const bau = traffic(kept), now = traffic(a.days.filter(d => !d.missing));
  const why = bau.days ? bau.units ? '' : `${BAU} ngày trước deal không bán được unit nào` : out.missing === BAU ? `${BAU} ngày trước deal chưa có số bán` : `${BAU} ngày trước deal ngày nào cũng có funding hoặc hết hàng`;
  return {bau, now, ...out, ...together([{bau, now}]), why};
}
// the uplift of several deals as one: what they had against what BAU would have given on the same days, so a deal that sells more counts for more. For one deal: now ÷ BAU
function together(list){
  const times = (l, top, under) => { const u = l.reduce((t, x) => t + under(x), 0); return u > 0 ? l.reduce((t, x) => t + top(x), 0) / u : null; };
  const views = list.filter(x => x.bau.gv && x.now.gvDays), usualViews = x => x.bau.gvPerDay * x.now.gvDays, gv = times(views, x => x.now.gv, usualViews), sold = times(views, x => x.now.sold, x => x.bau.cr * usualViews(x));
  return {units: times(list.filter(x => x.bau.units), x => x.now.units, x => x.bau.perDay * x.now.days), gv, cr: gv && sold !== null ? sold / gv : null};
}

// ---------------- what a finished deal brought ----------------
// units a day over the days of the range with sales of the team; a day without a row of the SKU is 0. Returns can outweigh sales
function average(deal, sales, from, to){
  let units = 0, days = 0;
  for(let n = from; n <= to; n++){ const date = isoOf(n), r = sales.rows.get(deal.sku + ' ' + date); if(date in sales.days){ days++; if(r) units += r.units; } }
  return {days, perDay: days ? Math.max(0, units) / days : null};
}
// a = compute(deal, …); channel = skus.channel of the SKU. null = the deal is not done yet, or has no sales to look at
//   during, before   {days with sales, perDay} of the deal and of the 15 days before it
//   uplift, noUplift     units a day in the deal / units a day before it, or null and why. Only for the factors of the calculator, which multiply the average of 15 days: the page shows uplift()
//   cm3, total, noCm3    $ per unit and for all units sold, from the calculator at the average price with the real Ads and promo; or null and why
//   loss, spent          CM3 below 0; Ads and promo spent
function result(deal, a, sales, channel, DC, cm3Calc){
  if(!a || a.left) return null;
  const from = dayNo(deal.start_date), during = average(deal, sales, from, dayNo(deal.end_date)), before = average(deal, sales, from - BEFORE, from - 1), cost = sales.costs[deal.sku] || null, lack = DC.missingCost(cost, channel);
  const noUplift = !during.days ? 'trong deal không có ngày nào có số bán' : !before.perDay ? 'trước deal không có số bán' : '';
  const noCm3 = !during.days ? 'trong deal không có ngày nào có số bán' : a.units <= 0 ? 'Không bán được unit nào' : lack.length ? 'thiếu cost: ' + lack.join(', ') : a.gmv <= 0 ? 'có unit bán nhưng không có GMV' : '';
  const cm3 = noCm3 ? null : Math.round(DC.cm3At(cost, channel, cm3Calc)(a.gmv / a.units, a.ads / a.gmv, a.promo / a.gmv) * 1e6) / 1e6 + 0;   // 6 decimals, as the expected one is stored
  return {during, before, uplift: noUplift ? null : during.perDay / before.perDay, noUplift, cm3, total: cm3 === null ? null : cm3 * a.units, noCm3, loss: cm3 !== null && cm3 < 0, price: a.units > 0 ? a.gmv / a.units : null, spent: a.ads + a.promo};
}
// the deals of the SKU on one of the 15 days before this one. others = Vendor Central deals and accepted VM deals (sku, start_date, end_date)
function prior(deal, others){
  const from = isoOf(dayNo(deal.start_date) - BEFORE);
  return others.filter(d => d !== deal && d.sku === deal.sku && DealRules.runs(d) && d.start_date && d.start_date < deal.start_date && d.end_date >= from).sort((x, y) => x.start_date < y.start_date ? -1 : 1);
}
// what a finished deal lacks of expected and real numbers, [] = it has them all. r = result(), u = uplift()
const lacks = (deal, r, u) => [deal.units === null && 'unit dự kiến', deal.cm3_deal === null && 'CM3 dự kiến', !u ? 'uplift so với BAU' : u.why && `uplift so với BAU (${u.why})`, r.cm3 === null && `CM3 thật (${r.noCm3})`].filter(Boolean);
// the latest deal the sales reach the last day of, null = none
const lastDone = (deals, sales, today) => deals.filter(d => { const a = compute(d, sales, today); return a && !a.left; }).reduce((m, d) => m && (m.end_date + m.start_date >= d.end_date + d.start_date) ? m : d, null);

return {NO_SALES, LOSS, BAU, BEFORE, tracked, key, ask, read, fundingMoves, compute, shared, uplift, together, result, prior, lacks, lastDone};
})();
