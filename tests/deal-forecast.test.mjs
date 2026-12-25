// Kế hoạch deal, "Dự báo đúng tới đâu" (deal-forecast.js). Run: node --test tests/deal-forecast.test.mjs
// No browser, no network. Every SKU and number here is invented. The sales go through the real deal-actual.js, in the shape deal_sales() answers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), run = code => (0, eval)(code);
['deal-rules.js', 'deal-actual.js', 'deal-calc.js', 'deal-forecast.js'].forEach(f => run(source(f)));
const F = globalThis.DealForecast, A = globalThis.DealActual, DC = globalThis.DealCalc, TODAY = '2026-12-20', THROUGH = '2026-12-19';
const FACTORS = {id: 1, type: {'Price Discount': 1, Coupon: 1.15, VPC: 1.15, 'VM Deal': 1.2, PED: 1.2, 'Best Deal': 1.25, 'Lightning Deal': 1.5}, discount: {0: 1.05, 10: 1.1, 20: 1.3, 30: 1.5, 40: 2.5}};
const iso = n => new Date(n * 864e5).toISOString().slice(0, 10), no = d => Date.parse(d) / 864e5, close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

// a deal of 5 days that sold `base` units a day before it and base × times in it. price_now 100, so the price is what is left of 100%
let last = 0;
const make = (over = {}) => { const id = ++last; return {id, sku: 'T' + id, type: 'Best Deal', start_date: '2026-09-10', end_date: '2026-09-14', price: 85, price_now: 100, units: 50, cost: 50, status: 'Completed', removed_at: null, times: 1, base: 10, promo: 5, ...over}; };
// the sales of these deals as the page has them; a SKU that is there twice keeps the days of its first deal
function salesOf(deals, through = THROUGH){
  const rows = new Map(), days = {}, put = (sku, date, units, promo) => { if(date <= through && !rows.has(sku + date)) rows.set(sku + date, [sku, date, units, units * 20, promo, promo, 0, 0, 0, 0]); };
  deals.forEach(d => { if(d.none) return; for(let n = no(d.start_date); n <= no(d.end_date); n++) put(d.sku, iso(n), d.base * d.times, d.promo); });
  deals.forEach(d => { if(d.none) return; for(let n = no(d.start_date) - 15; n < no(d.start_date); n++) put(d.sku, iso(n), d.base, 0); });
  for(let n = no('2026-06-01'); n <= no(through); n++) days[iso(n)] = false;
  return A.read({through, days, sales: [...rows.values()], costs: {}}, deals);
}
const facts = (deals, sales) => deals.map(deal => { const a = A.compute(deal, sales, TODAY); return {deal, a, r: A.result(deal, a, sales, 'DI', DC, null)}; });
const judge = (plan, before = [], others = []) => { const sales = salesOf([...plan, ...before]); return F.judge(facts(plan, sales), facts(before, sales), others); };
const suggest = (plan, noPeak = false, before, others) => { const c = F.choose(judge(plan, before, others), noPeak), s = F.suggest(FACTORS, c.use, DC); return {c, type: t => s.type.find(r => r.key === t), off: k => s.discount.find(r => r.key === k), s}; };
const out = c => Object.fromEntries(c.out.map(o => [o.why, o.n]));

const done = (expected, real, over = {}) => { const deal = make({units: expected, ...over}); return {deal, a: {left: 0, state: 'done', units: real}}; };

test('E08-REQ-01: 100 and 50 expected, 80 and 60 sold', () => {
  const [m, ...rest] = F.months([done(100, 80), done(50, 60)]);
  assert.deepEqual([rest.length, m.month, m.n, m.expected, m.real, m.error, m.change], [0, '2026-09', 2, 150, 140, .2, null]);
  assert.equal(F.leanText(m.lean), 'bán thấp hơn dự kiến 7%');
  assert.deepEqual([.1, 0, .001, null].map(F.leanText), ['bán cao hơn dự kiến 10%', 'bán sát dự kiến', 'bán sát dự kiến', '—']);
  assert.match(F.monthsHtml([m]), /20%[\s\S]*bán thấp hơn dự kiến 7%[\s\S]*150[\s\S]*140/);
});
test('E08-REQ-01, RULE-17: a deal over two months belongs to the month it begins in; one that still runs is not there', () => {
  const over = done(10, 10, {start_date: '2026-09-29', end_date: '2026-10-03'}), running = {deal: make({start_date: '2026-10-01'}), a: {left: 2, state: 'running', units: 3}};
  assert.deepEqual(F.months([over, running]).map(m => [m.month, m.n]), [['2026-09', 1]]);
});
test('E08-REQ-02: 35% then 20% is 15 points less; a month without a comparable deal is skipped', () => {
  const at = (m, e, r) => done(e, r, {start_date: `2026-${m}-02`, end_date: `2026-${m}-03`});
  const list = F.months([at('10', 100, 80), at('07', 100, 135), {...at('08', 1, 1), deal: make({units: null, start_date: '2026-08-02', end_date: '2026-08-03'})}]);
  assert.deepEqual(list.map(m => [m.month, m.change, m.from]), [['2026-10', -15, '2026-07'], ['2026-08', null, null], ['2026-07', null, null]]);
  assert.equal(F.changeText(list[0]), 'Giảm 15 điểm % so với 07/2026');
  assert.equal(F.changeText({change: 3, from: '2026-07'}), 'Tăng 3 điểm % so với 07/2026');
});
test('E08-REQ-03: Cancelled, removed, "Không chạy" and a deal without expected units change no error', () => {
  const deals = [make({units: 100, times: 1.6}), make({units: 50, times: 1.2}), make({units: 500, status: 'Cancelled'}), make({units: 500, status: 'Rejected'}), make({units: 500, removed_at: 'x'}), make({units: 500, vm: true, final: 'skip', type: 'VM Deal', funding: 1}), make({units: null}), make({units: 60, vm: true, final: 'run', type: 'VM Deal', funding: 1, times: 1.2})];
  const [m] = F.months(facts(deals, salesOf(deals)));
  assert.deepEqual([m.n, m.expected, m.real, m.lacks.length, m.lacks[0].why], [3, 210, 200, 1, 'thiếu unit dự kiến']);   // 80, 60 and the VM deal 60
  close(m.error, 30 / 210);
  assert.match(F.monthsHtml([m]), /1 deal chưa so được/);
});

// 15% off a Best Deal: both tables give 1.25 × 1.1 = 1.375
const seven = [.5, .7, .8, .88, 1, 1.1, 1.3].map(k => k * 1.375);
test('E08-REQ-04: seven Best Deals, 0.88 in the middle: 1.10 instead of 1.25', () => {
  const x = suggest(seven.map(times => make({times}))), best = x.type('Best Deal'), ten = x.off(10);
  assert.deepEqual([best.now, best.n, best.suggested, ten.now, ten.n, ten.suggested], [1.25, 7, 1.1, 1.1, 7, .95]);   // 1.1 × 0.88 = 0.968
  assert.match(F.typeHtml(x.s), /×1\.10<\/b> <small>7 deal/);
});
test('E08-REQ-04: the factors come in, none is written here: other factors, other suggestion', () => {
  const use = F.choose(judge(seven.map(times => make({times}))), false).use, s = F.suggest({type: {'Best Deal': 2}, discount: {0: 1, 10: 1.1}}, use, DC);
  assert.equal(s.type[0].suggested, 1.1);   // the same evidence: 1.25 × 0.88 whatever is in use
  assert.equal(s.discount[1].suggested, .6);   // half of it: the type takes the rest
});
test('E08-REQ-04: the steps of a discount are those of the calculator; an even number of deals takes the middle of two', () => {
  const at = price => Array.from({length: 6}, (_, i) => make({price, times: [1, 1, 2, 3, 5, 5][i], type: 'Price Discount'}));
  assert.deepEqual([[95, 0], [90, 10], [80, 20], [70, 30], [55, 40]].map(([p, k]) => { const r = suggest(at(p)).off(k); return [r.n, r.suggested]; }), Array(5).fill([6, 2.5]));
  const flat = suggest(at(100)); assert.deepEqual([flat.s.flat, flat.s.discount.reduce((t, r) => t + r.n, 0), flat.type('Price Discount').suggested], [6, 0, 2.5]);
});
test('E08-REQ-05: one deal that sold six times as much moves nothing; one with a Coupon right before it is left out', () => {
  const list = [...seven.slice(0, 6), 6].map(times => make({times})), late = make({times: 3}), coupon = make({sku: late.sku, type: 'Coupon', start_date: '2026-09-01', end_date: '2026-09-03', base: 0});
  const x = suggest([...list, late, coupon]);
  assert.deepEqual([x.type('Best Deal').n, x.type('Best Deal').suggested], [7, 1.1]);
  assert.equal(out(x.c)['trước đó có deal khác'], 1);
  assert.match(F.countsHtml(x.c, x.s), /<b>1 deal<\/b> bị loại: trước đó có deal khác/);
});
test('E08-REQ-05: same days, sales under one a day, and what is not finished; a Cancelled deal is no other deal', () => {
  const a = make(), b = make({sku: a.sku, type: 'Coupon', start_date: '2026-09-14', end_date: '2026-09-15'}), low = make({base: .9}), runs = make({start_date: '2026-12-18', end_date: '2026-12-25'}), vm = make(), fine = make(), off = make({sku: fine.sku, type: 'Coupon', status: 'Cancelled'});
  const {c} = suggest([a, b, low, runs, vm, fine, off], false, [], [{sku: vm.sku, start_date: '2026-09-14', end_date: '2026-09-20'}]);
  assert.deepEqual([out(c), c.wait, c.use.map(x => x.deal.id)], [{'trùng ngày với deal khác': 3, 'trước deal bán dưới 1 unit mỗi ngày': 1}, 1, [fine.id]]);
});
test('E08-REQ-06: three deals suggest nothing', () => {
  const x = suggest([1, 2, 3].map(times => make({times, type: 'Lightning Deal'}))), r = x.type('Lightning Deal');
  assert.deepEqual([r.n, r.suggested, r.times], [3, null, null]);
  assert.match(F.typeHtml(x.s), /Lightning Deal<\/button><\/td><td class="num">×1\.50<\/td><td class="num"><span class="df-few">Chưa đủ deal <b>3\/5/);
});
test('E08-REQ-07: the list behind a number has exactly its deals', () => {
  const x = suggest([...seven.map(times => make({times})), make({type: 'Coupon'})]), html = F.factorDeals(x.type('Best Deal')), rows = html.match(/<tr><td>/g).length;
  assert.deepEqual([rows, x.type('Best Deal').deals.map(d => d.deal.type)], [7, Array(7).fill('Best Deal')]);
  assert.match(html, /15\.0%<\/td><td class="num">×1\.38/);
});

// ---------------- the old plan ----------------
const row = (row_no, over = {}) => ({row_no, sku: 'OLD' + row_no, type: 'Best Deal', start_date: '2026-09-10', end_date: '2026-09-14', price: 85, price_now: 100, ...over});
const withSales = (d, over = {}) => Object.assign(d, {base: 10, times: 2, promo: 5}, over);
test('E08-REQ-20: every old deal once, and why the others are left out', () => {
  const mine = make({times: 2}), rows = [row(1), row(2, {start_date: '2026-11-30', end_date: '2026-11-31'}), row(3), row(4, {sku: 'OLD3'}), row(5, {sku: mine.sku}), row(6), row(7, {price_now: undefined}), row(8, {start_date: undefined}), row(9, {type: undefined}), row(10, {status: 'Rejected'}), row(11, {status: 'Cancelled'}), row(12), row(13, {price_now: '#VALUE!'})];
  const {deals, out: left} = F.old(rows, DC.TYPES, [mine]);
  deals.forEach(d => withSales(d, d.sku === 'OLD6' ? {promo: 0} : d.sku === 'OLD12' ? {none: true} : {}));
  const c = F.choose([...judge([mine], deals), ...left], false), s = F.suggest(FACTORS, c.use, DC), best = s.type.find(r => r.key === 'Best Deal');
  assert.deepEqual(out(c), {'thiếu hoặc sai ngày': 2, 'trùng với một deal khác đã tính': 2, 'Rejected hoặc Cancelled': 2, 'thiếu loại deal': 1, 'không có chi promo trong những ngày chạy, coi như không chạy': 1, 'SKU không có số bán': 1});
  assert.deepEqual(c.use.map(x => x.deal.sku), [mine.sku, 'OLD1', 'OLD3', 'OLD7', 'OLD13']);
  assert.deepEqual([best.n, best.suggested, best.nAll, best.times], [3, null, 5, 2]);   // the two without a price only sell "gấp"
  assert.deepEqual(best.deals.filter(x => !x.used).map(x => x.deal.sku), ['OLD7', 'OLD13']);
  assert.match(F.factorDeals(best), /2 deal thiếu giá/);
});
test('E08-REQ-20: the types of the old file, and the row of a pair that has the prices', () => {
  const names = [['VM Deal (Vendor Manager)', 'VM Deal'], ['VPC - Vendor Powered Coupon', 'VPC'], ['Coupon (ASC)', 'Coupon'], ['Price Discount', 'Price Discount'], ['Lightning Deal', 'Lightning Deal']];
  assert.deepEqual(F.old(names.map(([type], i) => row(i, {type})), DC.TYPES, []).deals.map(d => d.type), names.map(n => n[1]));
  assert.equal(F.old([row(1, {type: 'Social post'})], DC.TYPES, []).out[0].why, 'thiếu loại deal');
  const {deals} = F.old([row(1, {price_now: null}), row(2, {sku: 'OLD1'})], DC.TYPES, []); assert.deepEqual([deals.length, deals[0].price_now], [1, 100]);
});
test('E08-REQ-20: an old deal that did not run is no "other deal"; a Cancelled one of the dashboard does not hide the old one', () => {
  const {deals} = F.old([row(1), row(2, {sku: 'OLD1', type: 'Coupon', start_date: '2026-09-01', end_date: '2026-09-03'})], DC.TYPES, []); withSales(deals[0]); withSales(deals[1], {base: 10, times: 1, promo: 0});
  assert.deepEqual(F.choose(judge([], deals), false).use.map(x => x.deal.id), ['old 1']);
  assert.equal(F.old([row(1)], DC.TYPES, [make({sku: 'OLD1', status: 'Cancelled'})]).deals.length, 1);
});
test('E08-REQ-05: an old deal without a type is still the "other deal" of its SKU when it ran, and not when it did not', () => {
  const rows = [row(1, {type: undefined, start_date: '2026-09-01', end_date: '2026-09-05'}), row(2, {sku: 'OLD1'}), row(3, {type: undefined}), row(4, {sku: 'OLD3'}), row(5, {type: undefined, status: 'Cancelled'})];
  [[5, 'trước đó có deal khác'], [0, '']].forEach(([promo, why]) => {
    const {deals, more, out: left} = F.old(rows, DC.TYPES, []); withSales(more[0], {promo}); deals.forEach(d => withSales(d));
    assert.deepEqual([more.map(d => d.id), left.length], [['old 1'], 3]);   // row 3 is row 4 without its type, row 5 did not run
    const sales = salesOf([...deals, ...more]), j = F.judge([], facts(deals, sales), [], facts(more, sales));
    assert.deepEqual(j.map(x => [x.deal.id, x.why]), [['old 2', why], ['old 4', '']]);
  });
});
test('E08-REQ-20: an old VM deal that is also an accepted one of a month nobody locked counts once', () => {
  const {deals} = F.old([row(1, {type: 'VM Deal (Vendor Manager)'})], DC.TYPES, []), at = {sku: 'OLD1', start_date: '2026-09-10', end_date: '2026-09-14'}; withSales(deals[0]);
  assert.deepEqual([judge([], deals, [at])[0].why, judge([], deals, [{...at, end_date: '2026-09-13'}])[0].why], ['', 'trùng ngày với deal khác']);
});
test('E08-REQ-20: no old plan', () => {
  assert.deepEqual(F.old([], DC.TYPES, []), {deals: [], out: [], more: []});
  assert.equal(suggest(seven.map(times => make({times}))).type('Best Deal').suggested, 1.1);
});
test('E08-REQ-22: without November and December four of six are left', () => {
  const list = [make(), make(), make(), make({start_date: '2026-10-10', end_date: '2026-10-12'}), make({start_date: '2026-10-30', end_date: '2026-11-01'}), make({start_date: '2026-11-20', end_date: '2026-11-22'})], all = suggest(list), few = suggest(list, true);
  assert.deepEqual([all.type('Best Deal').n, all.type('Best Deal').suggested, all.c.peak], [6, .9, 0]);   // 1.25 ÷ 1.375 = 0.909
  assert.deepEqual([few.type('Best Deal').n, few.type('Best Deal').suggested, few.type('Best Deal').times, few.off(10).n, few.c.peak], [4, null, null, 4, 2]);
  assert.match(F.typeHtml(few.s), /Chưa đủ deal <b>4\/5/);
});
test('the calculator hands out the factors it uses itself', async () => {
  assert.deepEqual((({type, discount}) => ({type, discount}))(await DC.factors()), {type: FACTORS.type, discount: FACTORS.discount});
  assert.doesNotMatch(source('deal-forecast.js'), /\b1\.(05|1|15|2|25|3|5)\b|trung vị/);
});
