// What a deal really sold against its plan (DealActual). No DOM, no Supabase; the page is deal-plan.js, the sales come from
// deal_sales() in supabase_deal_actual.sql. The only place that compares the two. It takes any deal with sku, start_date, end_date,
// units and cost (units, cost null = not known), and status, removed_at as in the table deal_plan. Needs deal-rules.js (DealRules).
// Tests: node --test tests/deal-actual.test.mjs
globalThis.DealActual = (function(){
'use strict';

const SHORT = 'Đang hụt', DONE_SHORT = 'Xong, bán hụt', DONE = 'Đã xong', NO_SALES = 'Chưa có số bán';
const dayNo = iso => Date.parse(iso) / 864e5, isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10), least = (a, b) => a < b ? a : b;

// the deals that have sales to look up: in the plan, not Cancelled or Rejected, first day reached
const tracked = (deal, today) => DealRules.runs(deal) && DealRules.started(deal, today);
const key = d => d.sku + ' ' + d.start_date + ' ' + d.end_date;   // what the sales of a deal depend on

// answer of deal_sales() → the sales to look up in. asked = the deals it was asked for
function read(data, asked){
  const rows = new Map(data.sales.map(([sku, date, units, gmv, promo, deal, coupon, discount]) => [sku + ' ' + date, {units, gmv, promo, deal, coupon, discount}]));
  return {through: data.through, days: data.days, rows, asked: new Set(asked.map(key))};
}

// null = nothing to show (not in the plan any more, or before its first day), undefined = the sales of this deal were not read yet
//   state     'none' no day with sales yet, 'running', 'done' the sales reach the last day
//   ran, left, missing   days with sales, days after the latest day with sales, days before it on which nobody of the team has sales
//   units, gmv, promo, deal, coupon, discount   sums over days; other = promo the file put in none of the three
//   expected  units it should have sold by now: spread evenly over the days of the deal; the whole plan once it is done. null = no plan
//   ratio     units / expected, null = cannot be compared; short = below 80%; label = what to call it, '' = nothing to say
//   used, over   promo / cost of the whole deal (null = no cost), $ above that cost (0 = not above)
//   unsplit   days with the hourly file only: deal and discount are in one sum
//   days      [{date, missing, units, gmv, promo, expected}]
function compute(deal, sales, today){
  if(!tracked(deal, today)) return null;
  if(!sales.asked.has(key(deal))) return undefined;
  const total = dayNo(deal.end_date) - dayNo(deal.start_date) + 1, to = sales.through ? least(deal.end_date, sales.through) : '';
  const days = [], sum = {units: 0, gmv: 0, promo: 0, deal: 0, coupon: 0, discount: 0}, perDay = deal.units === null ? null : deal.units / total;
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

return {SHORT, DONE_SHORT, DONE, NO_SALES, tracked, key, read, compute, shared};
})();
