// Kế hoạch deal: what a deal really sold against its plan (deal-actual.js). Run: node --test tests/deal-actual.test.mjs
// No browser, no network. Every SKU and number here is invented. The database side is in tests/deal-actual.test.sql.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

['deal-rules.js', 'deal-actual.js'].forEach(f => (0, eval)(readFileSync(new URL('../' + f, import.meta.url), 'utf8')));
const A = globalThis.DealActual, TODAY = '2027-01-09';
const day = n => '2027-01-' + String(n).padStart(2, '0');
// 10 days, 05 to 14/01, 100 units and $300 planned; the sales reach 08/01, the fourth day
const DEAL = {id: 1, sku: 'AAA1', type: 'Best Deal', start_date: day(5), end_date: day(14), units: 100, cost: 300, status: 'Live', removed_at: null, returned_at: null};
const deal = over => ({...DEAL, ...over});
const row = (n, units, promo = 0, sku = 'AAA1', split = [promo, 0, 0]) => [sku, day(n), units, units * 25, promo, ...split];
const team = (from, to, not = [], hourly = []) => Object.fromEntries(Array.from({length: to - from + 1}, (_, i) => from + i).filter(n => !not.includes(n)).map(n => [day(n), hourly.includes(n)]));
const sales = (rows, asked = [DEAL], days = team(1, 8), through = day(8)) => A.read({through, days, sales: rows}, asked);
const sold = (units, over = {}, ...rest) => A.compute(deal(over), sales([row(5, units)], [deal(over)], ...rest), TODAY);

test('E07-REQ-01, 03, 04, 10: four of ten days', () => {
  const a = A.compute(DEAL, sales([row(5, 10, 30), row(6, 9, 20), row(7, 8, 40), row(8, 11, 30)]), TODAY);
  assert.deepEqual([a.units, a.gmv, a.promo, a.ran, a.left, a.expected, a.ratio, a.state, a.label], [38, 950, 120, 4, 6, 40, .95, 'running', '']);
  assert.deepEqual(a.days.map(d => [d.date, d.units, d.expected, d.gmv, d.promo]), [[day(5), 10, 10, 250, 30], [day(6), 9, 10, 225, 20], [day(7), 8, 10, 200, 40], [day(8), 11, 10, 275, 30]]);
});
test('E07-REQ-03: a day nobody has sales for does not count; a day without a row of the SKU is 0 units', () => {
  const a = A.compute(DEAL, sales([row(5, 10), row(8, 10)], [DEAL], team(1, 8, [7])), TODAY);
  assert.deepEqual([a.missing, a.ran, a.left, a.expected, a.units], [[day(7)], 3, 6, 30, 20]);
  assert.deepEqual(a.days.map(d => [d.missing, d.units, d.expected]), [[false, 10, 10], [false, 0, 10], [true, 0, null], [false, 10, 10]]);
  assert.equal(a.label, 'Đang hụt');   // 20 of 30
});
test('E07-REQ-04, 05: below 80%, before any rounding', () => {
  [[45, ''], [38, ''], [32, ''], [31, 'Đang hụt']].forEach(([units, label]) => { const a = sold(units); assert.deepEqual([a.expected, a.label, a.short], [40, label, label !== ''], units); });
  // 33 units in 9 days, 7 days: 25.67 expected, 80% of it is 20.53
  const nine = {units: 33, end_date: day(13), start_date: day(5)}, week = [team(1, 11), day(11)];
  [[21, false], [20, true]].forEach(([units, short]) => assert.equal(A.compute(deal(nine), sales([row(5, units)], [deal(nine)], ...week), day(12)).short, short, units));
  assert.deepEqual([sold(0, {units: 0}).short, sold(0, {units: 0}).ratio], [false, null]);
});
test('E07-REQ-06: a finished deal is compared with the whole plan, and is not "Đang hụt"', () => {
  const over = {end_date: day(8)};
  [[79, 'Xong, bán hụt', true], [80, 'Đã xong', false], [120, 'Đã xong', false]].forEach(([units, label, short]) => { const a = sold(units, over); assert.deepEqual([a.state, a.label, a.short, a.expected, a.left], ['done', label, short, 100, 0], units); });
  assert.equal(sold(79, over, team(1, 8, [6])).expected, 100);   // also with a day missing
  assert.equal(sold(50, {end_date: day(9)}).state, 'running');   // the sales of the last day are not in yet
});
test('E07-REQ-07: nothing to compare yet', () => {
  const a = sold(0, {start_date: TODAY}); assert.deepEqual([a.state, a.label, a.ran, a.left, a.days.length, a.expected], ['none', 'Chưa có số bán', 0, 6, 0, null]);
  assert.equal(sold(0, {}, team(1, 4)).state, 'none');   // days reached, none with sales
  assert.equal(A.compute(DEAL, sales([], [DEAL], {}, null), TODAY).state, 'none');   // no sales at all
  const b = sold(12, {units: null, cost: null}); assert.deepEqual([b.units, b.expected, b.ratio, b.short, b.label, b.used, b.over], [12, null, null, false, '', null, 0]);
  assert.equal(sold(0, {start_date: day(10)}), null);
});
test('E07-REQ-08: promo spent against the cost of the whole deal', () => {
  const spent = (promo, cost = 300) => { const a = A.compute(deal({cost}), sales([row(5, 40, promo)]), TODAY); return [a.used, a.over]; };
  assert.deepEqual(spent(120), [.4, 0]); assert.deepEqual(spent(300), [1, 0]); assert.equal(spent(340)[1], 40); assert.deepEqual(spent(5, 0), [null, 5]);
});
test('E07-REQ-09: promo by kind, and the days that are not split yet', () => {
  const a = A.compute(DEAL, sales([row(5, 10, 30, 'AAA1', [10, 5, 15]), row(6, 10, 20, 'AAA1', [20, 0, 0]), row(8, 10, 9, 'AAA1', [4, 3, 0])], [DEAL], team(1, 8, [], [4, 6])), TODAY);
  assert.deepEqual([a.promo, a.deal, a.coupon, a.discount, a.other, a.unsplit], [59, 34, 8, 15, 2, [day(6)]]);
});
test('E07-REQ-11: two deals of a SKU on the same days', () => {
  const b = deal({id: 2, type: 'Coupon', start_date: day(7), end_date: day(9)}), c = deal({id: 3, start_date: day(9), end_date: day(9)}), other = deal({id: 4, sku: 'BBB2'}), off = deal({id: 5, status: 'Cancelled'}), next = deal({id: 6, start_date: day(1), end_date: day(4)});
  const all = [DEAL, b, c, other, off, next], s = sales([row(4, 9), row(5, 1), row(6, 2), row(7, 3), row(8, 4)], all);
  assert.deepEqual([DEAL, b, next].map(d => A.compute(d, s, TODAY).units), [10, 7, 9]);
  assert.deepEqual([DEAL, b, c, next].map(d => A.shared(d, all, s, TODAY).map(x => x.id)), [[2], [1], [], []]);
});
test('E07-REQ-12: which deals have sales', () => {
  const has = over => sold(10, over) !== null;
  [{removed_at: '2027-01-06T00:00:00Z'}, {status: 'Cancelled'}, {status: 'Rejected'}, {start_date: day(10)}].forEach(o => assert.equal(has(o), false, JSON.stringify(o)));
  [{}, {returned_at: '2027-01-04T00:00:00Z'}, {status: 'New'}, {status: 'Completed'}].forEach(o => assert.equal(has(o), true, JSON.stringify(o)));   // the SKU itself, hidden or SPT, is not looked at
});
test('a deal whose days changed after the sales were read waits for them', () => {
  const s = sales([row(5, 10)]);
  assert.equal(A.compute(deal({end_date: day(20)}), s, TODAY), undefined); assert.ok(A.compute(deal({units: 7, price: 1}), s, TODAY));
});
