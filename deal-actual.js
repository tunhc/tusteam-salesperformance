// What a deal really sold against its plan, and what it brought once it is done: real uplift and real CM3 (DealActual). No DOM, no Supabase; the page is deal-plan.js, the sales come from
// deal_sales() in supabase_deal_actual.sql. The only place that compares the two. It takes any deal with sku, start_date, end_date,
// units and cost (units, cost null = not known), and status, removed_at as in the table deal_plan. Needs deal-rules.js (DealRules); the CM3 comes from the deal calculator (deal-calc.js), passed in as DC.
// Tests: node --test tests/deal-actual.test.mjs
globalThis.DealActual = (function(){
'use strict';

const SHORT = 'Đang hụt', DONE_SHORT = 'Xong, bán hụt', DONE = 'Đã xong', NO_SALES = 'Chưa có số bán', LOSS = 'Lỗ thật';
const BEFORE = 15;   // days before the first one that the real uplift compares with
const dayNo = iso => Date.parse(iso) / 864e5, isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10), least = (a, b) => a < b ? a : b;

// the deals that have sales to look up: in the plan, not Cancelled or Rejected, first day reached
const tracked = (deal, today) => DealRules.runs(deal) && DealRules.started(deal, today);
const key = d => d.sku + ' ' + d.start_date + ' ' + d.end_date;   // what the sales of a deal depend on

// deals → what to ask deal_sales() for: their days and the days before them
const ask = deals => deals.map(d => ({sku: d.sku, start_date: isoOf(dayNo(d.start_date) - BEFORE), end_date: d.end_date}));
// answer of deal_sales(ask(asked)) → the sales to look up in, and the cost of every SKU
function read(data, asked){
  const rows = new Map(data.sales.map(([sku, date, units, gmv, promo, deal, coupon, discount, ads]) => [sku + ' ' + date, {units, gmv, promo, deal, coupon, discount, ads}]));
  return {through: data.through, days: data.days, rows, costs: data.costs, asked: new Set(asked.map(key))};
}

// null = nothing to show (not in the plan any more, or before its first day), undefined = the sales of this deal were not read yet
//   state     'none' no day with sales yet, 'running', 'done' the sales reach the last day
//   ran, left, missing   days with sales, days after the latest day with sales, days before it on which nobody of the team has sales
//   units, gmv, promo, deal, coupon, discount, ads   sums over days; other = promo the file put in none of the three
//   expected  units it should have sold by now: spread evenly over the days of the deal; the whole plan once it is done. null = no plan
//   ratio     units / expected, null = cannot be compared; short = below 80%; label = what to call it, '' = nothing to say
//   used, over   promo / cost of the whole deal (null = no cost), $ above that cost (0 = not above)
//   unsplit   days with the hourly file only: deal and discount are in one sum
//   days      [{date, missing, units, gmv, promo, expected}]
function compute(deal, sales, today){
  if(!tracked(deal, today)) return null;
  if(!sales.asked.has(key(deal))) return undefined;
  const total = dayNo(deal.end_date) - dayNo(deal.start_date) + 1, to = sales.through ? least(deal.end_date, sales.through) : '';
  const days = [], sum = {units: 0, gmv: 0, promo: 0, deal: 0, coupon: 0, discount: 0, ads: 0}, perDay = deal.units === null ? null : deal.units / total;
  for(let n = dayNo(deal.start_date); to && n <= dayNo(to); n++){
    const date = isoOf(n), r = sales.rows.get(deal.sku + ' ' + date), missing = !(date in sales.days);
    if(r) Object.keys(sum).forEach(f => { sum[f] += r[f]; });
    days.push({date, missing, units: r ? r.units : 0, gmv: r ? r.gmv : 0, promo: r ? r.promo : 0, expected: missing ? null : perDay});
  }
  const missing = days.filter(d => d.missing).map(d => d.date), ran = days.length - missing.length, left = total - days.length;
  const out = {total, ran, left, missing, days, ...sum, other: Math.round((sum.promo - sum.deal - sum.coupon - sum.discount) * 100) / 100, unsplit: days.filter(d => sales.days[d.date]).map(d => d.date)};
  if(!ran) return {...out, state: 'none', expected: null, ratio: null, short: false, label: NO_SALES, used: null, over: 0};
  const done = left === 0, share = done ? total : ran;   // units × total against plan × share: no rounding on the way to 80%
  const expected = deal.units === null ? null : deal.units * share / total, short = expected !== null && sum.units * total * 5 < deal.units * share * 4;
  return {...out, state: done ? 'done' : 'running', expected, ratio: expected ? sum.units / expected : null, short, label: short ? done ? DONE_SHORT : SHORT : done ? DONE : '',
    used: deal.cost ? sum.promo / deal.cost : null, over: deal.cost === null ? 0 : Math.max(0, Math.round(sum.promo * 100) - Math.round(deal.cost * 100)) / 100};
}

// the other deals of the SKU that ran on a day of this one: the sales of that day are in both
function shared(deal, deals, sales, today){
  const of = d => { const a = compute(d, sales, today); return a ? a.days.filter(x => !x.missing).map(x => x.date) : []; }, mine = new Set(of(deal));
  return !mine.size ? [] : deals.filter(d => d !== deal && d.id !== deal.id && d.sku === deal.sku && of(d).some(x => mine.has(x))).sort((a, b) => a.start_date < b.start_date ? -1 : 1);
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
//   uplift, noUplift     units a day in the deal / units a day before it, or null and why
//   cm3, total, noCm3    $ per unit and for all units sold, from the calculator at the average price with the real Ads and promo; or null and why
//   loss, spent          CM3 below 0; Ads and promo spent
//   planned              expected uplift, null = not known
function result(deal, a, sales, channel, DC, cm3Calc){
  if(!a || a.left) return null;
  const from = dayNo(deal.start_date), during = average(deal, sales, from, dayNo(deal.end_date)), before = average(deal, sales, from - BEFORE, from - 1), cost = sales.costs[deal.sku] || null, lack = DC.missingCost(cost, channel);
  const noUplift = !during.days ? 'trong deal không có ngày nào có số bán' : !before.perDay ? 'trước deal không có số bán' : '';
  const noCm3 = !during.days ? 'trong deal không có ngày nào có số bán' : a.units <= 0 ? 'Không bán được unit nào' : lack.length ? 'thiếu cost: ' + lack.join(', ') : a.gmv <= 0 ? 'có unit bán nhưng không có GMV' : '';
  const cm3 = noCm3 ? null : Math.round(DC.cm3At(cost, channel, cm3Calc)(a.gmv / a.units, a.ads / a.gmv, a.promo / a.gmv) * 1e6) / 1e6 + 0;   // 6 decimals, as the expected one is stored
  return {during, before, uplift: noUplift ? null : during.perDay / before.perDay, noUplift, cm3, total: cm3 === null ? null : cm3 * a.units, noCm3, loss: cm3 !== null && cm3 < 0, price: a.units > 0 ? a.gmv / a.units : null, spent: a.ads + a.promo,
    planned: deal.uplift_discount && deal.uplift_type ? deal.uplift_discount * deal.uplift_type : null};
}
// the deals of the SKU on one of the 15 days before this one. others = Vendor Central deals and accepted VM deals (sku, start_date, end_date)
function prior(deal, others){
  const from = isoOf(dayNo(deal.start_date) - BEFORE);
  return others.filter(d => d !== deal && d.sku === deal.sku && DealRules.runs(d) && d.start_date && d.start_date < deal.start_date && d.end_date >= from).sort((x, y) => x.start_date < y.start_date ? -1 : 1);
}
// what a finished deal lacks of expected and real numbers, [] = it has them all. r = result()
const lacks = (deal, r) => [deal.units === null && 'unit dự kiến', deal.cm3_deal === null && 'CM3 dự kiến', r.uplift === null && `uplift thật (${r.noUplift})`, r.cm3 === null && `CM3 thật (${r.noCm3})`].filter(Boolean);
// the latest deal the sales reach the last day of, null = none
const lastDone = (deals, sales, today) => deals.filter(d => { const a = compute(d, sales, today); return a && !a.left; }).reduce((m, d) => m && (m.end_date + m.start_date >= d.end_date + d.start_date) ? m : d, null);

return {SHORT, DONE_SHORT, DONE, NO_SALES, LOSS, BEFORE, tracked, key, ask, read, compute, shared, result, prior, lacks, lastDone};
})();
