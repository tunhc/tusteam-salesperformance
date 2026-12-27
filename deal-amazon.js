// What Amazon shows for a deal: price, coupon, deal badge and BSR of every day, and whether the badge or the coupon is gone (DealAmazon). No DOM, no Supabase; the page is
// deal-plan.js, the reads come from deal_amazon() in supabase_deal_amazon.sql. The only place that says what a read means. Needs deal-rules.js and deal-actual.js.
// Tests: node --test tests/deal-amazon.test.mjs
globalThis.DealAmazon = (function(){
'use strict';

const NO_BADGE = 'Mất badge', NO_COUPON = 'Mất coupon', UNREAD = 'Chưa đọc badge', EMPTY = 'Chưa có số';
const WITH_BADGE = ['Best Deal', 'PED'], WITH_COUPON = ['Coupon', 'VPC'];   // the types with a label. A Lightning Deal runs hours, a Price Discount has no badge, a VM Deal is not known to
const FRESH = 48 * 36e5;   // Keepa looked at the product at most this long before the read, else the read says nothing
const expects = deal => WITH_BADGE.includes(deal.type) ? 'badge' : WITH_COUPON.includes(deal.type) ? 'coupon' : '';   // what has to be on the page, '' = no label
const dayNo = iso => Date.parse(iso) / 864e5, isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10), least = (a, b) => a < b ? a : b;
const usDay = at => DealRules.today(new Date(at));

// deals → what to ask deal_amazon() for: their days and the 15 days before each. asinOf(deal) = its ASIN, '' = none
const ask = (deals, asinOf) => DealActual.ask(deals, DealActual.BEFORE).map((d, i) => ({asin: asinOf(deals[i]), start_date: d.start_date, end_date: d.end_date})).filter(d => d.asin);

const badgeName = (type, text) => text || (type && type !== 'UNKNOWN' ? type[0] + type.slice(1).toLowerCase().replaceAll('_', ' ') : type ? 'Có badge' : '');
const couponName = (pct, usd) => pct ? pct + '%' : usd ? '$' + Number(usd).toFixed(2) : '';
// answer of deal_amazon() → {first: US day of the first read with a badge, '' = none; reads and daily by ASIN}
//   a read: {at, day, looked, price, badge, coupon, bsr}; badge, coupon '' = not there, null = not known. Those that say nothing are left out
function read(data){
  const reads = new Map(), daily = new Map(), put = (m, k, v) => { if(!m.has(k)) m.set(k, []); m.get(k).push(v); };
  data.reads.forEach(([asin, at, looked, keepaAt, price, type, text, pct, usd, bsr]) => {
    if(!at || (looked && (!keepaAt || Date.parse(at) - Date.parse(keepaAt) > FRESH))) return;
    const coupon = couponName(pct, usd);
    if(!looked && price === null && !coupon) return;   // a read of before the badge tells a price or a coupon it saw, never that something was not there
    put(reads, asin, {at, day: usDay(at), looked, price, badge: looked ? badgeName(type, text) : null, coupon: looked ? coupon : coupon || null, bsr});
  });
  reads.forEach(l => l.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)));
  data.daily.forEach(([asin, day, price, bsr]) => { if(!daily.has(asin)) daily.set(asin, new Map()); daily.get(asin).set(day, {price, bsr}); });
  return {first: data.first ? usDay(data.first) : '', reads, daily};
}

// null = nothing to show: not in the plan, or before its first day
//   last      the latest read in the days of the deal, null = none; none = what to say then
//   label     the label, '' = nothing to say
//   days      [{date, price, badge, coupon, bsr, unread, any}] up to today; null = not known, unread = before the dashboard read badges, any = there is something to show
//   before, during   {bsr: average, null = no day has one; days: with a BSR, of: days looked at}
function view(deal, asin, data, today){
  if(!DealActual.tracked(deal, today)) return null;
  const all = data.reads.get(asin) || [], old = data.daily.get(asin) || new Map(), byDay = new Map(all.map(r => [r.day, r])), to = least(deal.end_date, today);   // the last read of a day counts
  const of = date => { const r = byDay.get(date) || {}, k = old.get(date) || {}; return {date, price: r.price ?? k.price ?? null, badge: r.badge ?? null, coupon: r.coupon ?? null, bsr: r.bsr ?? k.bsr ?? null, unread: !data.first || date < data.first}; };
  const range = (from, n) => Array.from({length: Math.max(0, n)}, (_, i) => of(isoOf(from + i))), start = dayNo(deal.start_date);
  const mean = list => { const v = list.map(d => d.bsr).filter(b => b !== null); return {bsr: v.length ? v.reduce((t, b) => t + b, 0) / v.length : null, days: v.length, of: list.length}; };
  const days = range(start, dayNo(to) - start + 1).map(d => ({...d, any: [d.price, d.badge, d.coupon, d.bsr].some(v => v !== null)}));
  const mine = all.filter(r => r.day >= deal.start_date && r.day <= deal.end_date), last = mine[mine.length - 1] || null;
  const two = mine.filter(r => r.looked && r.day > deal.start_date).slice(-2), what = expects(deal), gone = !!what && today <= deal.end_date && two.length === 2 && two.every(r => r[what] === '');   // the first day does not count: it can start late
  return {last, none: !data.first || to < data.first ? UNREAD : EMPTY, days, before: mean(range(start - DealActual.BEFORE, DealActual.BEFORE)), during: mean(days),
    label: !gone ? '' : what === 'badge' ? NO_BADGE : NO_COUPON};
}

return {NO_BADGE, NO_COUPON, UNREAD, EMPTY, expects, ask, read, view};
})();
