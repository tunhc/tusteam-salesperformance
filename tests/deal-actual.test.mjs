// Kế hoạch deal: what a deal really sold against its plan (deal-actual.js). Run: node --test tests/deal-actual.test.mjs
// No browser, no network. Every SKU and number here is invented. The database side is in tests/deal-actual.test.sql.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPLIFT } from './uplift-start.mjs';
import { test } from 'node:test';

const source = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8'), run = code => (0, eval)(code);
['deal-rules.js', 'deal-actual.js', 'deal-calc.js'].forEach(f => run(source(f)));
const v3 = source('v3.js'), cm3Calc = run('(() => {' + v3.slice(v3.indexOf('const R_LB'), v3.indexOf('V3.cm3Calc = cm3Calc')) + 'return cm3Calc; })()');   // the real formula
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

// ---------------- what a finished deal brought (story 7.2) ----------------
// 10 days, 05 to 14/01, sales to the last day; the 15 days before it are 21/12 to 04/01
const DC = globalThis.DealCalc, NOW = day(15), COST = {sku: 'AAA1', lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12};
const date = n => new Date(Date.UTC(2027, 0, n)).toISOString().slice(0, 10);   // 0 = 31/12
const PLAN = {...DEAL, price: 25, funding: 3, cm3_deal: 1.2, uplift_discount: 1.3, uplift_type: 1.25, units: 100};
const range = (from, to, f) => Array.from({length: to - from + 1}, (_, i) => f(from + i));
const sell = (n, units, gmv = units * 25, promo = 0, ads = 0) => ['AAA1', date(n), units, gmv, promo, promo, 0, 0, ads];
function brought(rows, {over = {}, cost = COST, channel = 'DI', gone = [], through = date(14), now = NOW} = {}){
  const d = {...PLAN, ...over}, days = Object.fromEntries(range(-20, 14, date).filter(x => !gone.includes(x)).map(x => [x, false]));
  const s = A.read({through, days, sales: rows, costs: cost ? {AAA1: cost} : {}}, [d]);
  return A.result(d, A.compute(d, s, now), s, channel, DC, cm3Calc);
}
const near = (a, b) => assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('E07-REQ-16: units a day in the deal against the 15 days right before it, not against the average of the plan', () => {
  assert.deepEqual(A.ask([PLAN]), [{sku: 'AAA1', start_date: '2026-12-21', end_date: '2027-01-14'}]);
  // 120 units on the 15 days, 160 on the 10; a day earlier and nothing after it count
  const r = brought([sell(-11, 999), ...range(-10, 4, n => sell(n, 8)), ...range(5, 14, n => sell(n, 16))], {over: {units_per_day: 5}});
  near(r.uplift, 2); near(r.planned, 1.625); assert.deepEqual([r.before, r.during], [{days: 15, perDay: 8}, {days: 10, perDay: 16}]);
  assert.equal(brought([sell(5, 1)], {over: {uplift_discount: null}}).planned, null);
});
test('E07-REQ-17: a day nobody has sales for is left out, a day without a row of the SKU is 0', () => {
  const r = brought([...range(-10, 2, n => sell(n, 7)), ...range(5, 13, n => sell(n, 9))], {gone: [date(4), date(14)]});   // 03/01: no row, 04/01 and 14/01: nobody
  assert.deepEqual([r.before.days, r.during.days], [14, 9]); near(r.before.perDay, 91 / 14); near(r.during.perDay, 9); near(r.uplift, 9 / 6.5);
});
test('E07-REQ-18: nothing sold before, or no day with sales: said, no number', () => {
  [[sell(5, 10)], [sell(1, -3), sell(5, 10)]].forEach(rows => { const r = brought(rows); assert.deepEqual([r.uplift, r.noUplift], [null, 'trước deal không có số bán']); });
  assert.equal(brought([sell(5, 10)], {gone: range(-10, 4, date)}).noUplift, 'trước deal không có số bán');
  const none = brought([sell(1, 5)], {gone: range(5, 14, date)}); assert.deepEqual([none.uplift, none.cm3, none.noUplift, none.noCm3], [null, null, ...Array(2).fill('trong deal không có ngày nào có số bán')]);
  assert.equal(brought([sell(1, 5)]).uplift, 0);   // sold before, nothing in the deal: that is a number
});
test('E07-REQ-19: another deal on one of the 15 days before', () => {
  const other = (id, a, b, over = {}) => ({id, sku: 'AAA1', type: 'Coupon', start_date: date(a), end_date: date(b), status: 'Live', removed_at: null, ...over});
  const coupon = other(2, -5, -1), vm = {month: '2026-12-01', asin: 'B0TEST0001', sku: 'AAA1', type: 'VM Deal', start_date: date(-20), end_date: date(-10)}, into = other(9, 4, 8);
  const none = [other(3, -5, -1, {status: 'Cancelled'}), other(4, -5, -1, {status: 'Rejected'}), other(5, -5, -1, {removed_at: 'x'}), other(6, -5, -1, {sku: 'BBB2'}), other(7, -20, -11), other(8, 5, 6), {...vm, start_date: null, end_date: null}];
  assert.deepEqual(A.prior(PLAN, [PLAN, into, coupon, ...none, vm]), [vm, coupon, into]);
});
test('E07-REQ-20: the calculator with the real price, Ads and promo; equal to the plan when they are', () => {
  for(const [channel, lane] of [['DI', 'DI'], ['DS', 'DS'], ['SPT DOM', 'SPT']]){
    const cost = {...COST, lane}, plan = (price, funding) => DC.compute({cost, channel, adsRate: .07, unitsPerDay: 1, priceNow: 30, uplift: UPLIFT}, {sku: 'AAA1', price, funding, type: 'Coupon', start: day(5), end: day(14)}, cm3Calc).cm3Deal;
    const real = price => brought([sell(5, 4, 4 * price, 12, 4 * price * .07), sell(9, 6, 6 * price, 18, 6 * price * .07)], {cost, channel});   // $3 of promo a unit, 7% Ads
    [25, 21].forEach(price => { const r = real(price); assert.ok(Math.abs(r.cm3 - plan(price, 3)) < 1e-6, `${lane} ${price}: ${r.cm3}`); assert.ok(Math.abs(r.total - 10 * plan(price, 3)) < 1e-5); });
  }
  const r = brought([sell(5, 10, 250, 30, 17.5)]); assert.equal(r.cm3.toFixed(2), '-1.39');   // worked out by hand for the sample deal of tests/deal-calc.test.mjs
  assert.ok(brought([sell(5, 10, 250, 30, 60)]).cm3 < r.cm3);   // more Ads, less left
});
test('E07-REQ-21: below 0 is a loss', () => {
  assert.equal(brought([sell(5, 10, 250, 30, 17.5)]).loss, true); const r = brought([sell(5, 10, 300)]); assert.deepEqual([r.loss, r.cm3 > 0], [false, true]);
});
test('E07-REQ-22: no real CM3 without cost or without a unit sold', () => {
  const lack = (cost, channel) => brought([sell(1, 5), sell(5, 10)], {cost, channel}).noCm3;
  assert.equal(lack({...COST, fob: null}), 'thiếu cost: FOB'); assert.match(lack(null), /^thiếu cost: lane, FOB/); assert.equal(lack(COST, 'FBA'), 'thiếu cost: lane');
  const r = brought([sell(1, 5), sell(5, 0, 0, 12, 30)]); assert.deepEqual([r.cm3, r.total, r.noCm3, r.spent, r.loss, r.price], [null, null, 'Không bán được unit nào', 42, false, null]);
  assert.equal(brought([sell(5, 3, 0)]).noCm3, 'có unit bán nhưng không có GMV');
});
test('E07-REQ-23: what a finished deal still lacks', () => {
  const full = brought([sell(1, 5), sell(5, 10)]); assert.deepEqual(A.lacks(PLAN, full), []);
  assert.deepEqual(A.lacks({...PLAN, units: null, cm3_deal: null}, brought([sell(5, 10)], {cost: {...COST, fob: 0}})), ['unit dự kiến', 'CM3 dự kiến', 'uplift thật (trước deal không có số bán)', 'CM3 thật (thiếu cost: FOB)']);
});
test('E07-REQ-24: the latest deal that is done', () => {
  const d = (id, a, b, over = {}) => ({...PLAN, id, start_date: date(a), end_date: date(b), ...over}), all = [d(1, -9, -5), d(2, 1, 3), d(3, 5, 20), d(4, 2, 4, {status: 'Cancelled'}), d(5, 13, 15)];
  const of = through => A.lastDone(all, A.read({through, days: {}, sales: [], costs: {}}, all), date(16));
  assert.equal(of(date(14)).id, 2); assert.equal(of(date(15)).id, 5); assert.equal(of(date(-6)), null); assert.equal(of(null), null);
});
test('E07-REQ-25: nothing before the sales of the last day are in', () => {
  const rows = [sell(1, 5), sell(5, 10)];
  assert.equal(brought(rows, {through: date(13)}), null); assert.equal(brought(rows, {now: date(4)}), null); assert.equal(brought(rows, {over: {status: 'Cancelled'}}), null);
  const r = brought(rows); assert.ok(r.uplift > 0 && r.cm3 !== null);
});

// ---------------- VM deals of a locked month (story 7.4) ----------------
// 11 days, 05 to 15/01, 110 units planned, $3 a unit; the sales reach 08/01, the fourth day
const VM = {...DEAL, id: 'vm 2027-01 B0TEST0001', vm: true, final: 'run', type: 'VM Deal', end_date: day(15), units: 110, funding: 3, cost: 330, status: 'VM đã khóa, sẽ chạy'};
const vm = over => ({...VM, ...over});
const line = (n, units, deal, coupon, discount, other = 0, sku = 'AAA1') => [sku, day(n), units, units * 25, deal + coupon + discount + other, deal, coupon, discount, 0];
const look = (d, rows, all = [d], hourly = []) => A.compute(d, sales(rows, all, team(1, 8, [], hourly)), TODAY);
const kinds = a => [a.vm, a.deal, a.coupon, a.discount, a.other, a.promo];

test('E07-REQ-40: a VM deal is compared with its plan as any other deal', () => {
  const a = look(VM, [line(5, 10, 0, 0, 30), line(6, 6, 0, 0, 18), line(7, 7, 0, 0, 21), line(8, 5, 0, 0, 15)]);
  assert.deepEqual([a.units, a.expected, a.ran, a.left, a.state, a.label, a.days.length], [28, 40, 4, 7, 'running', 'Đang hụt', 4]);
  assert.equal(look(vm({end_date: day(8), units: 28}), [line(5, 28, 0, 0, 84)]).label, 'Đã xong');
});
test('E07-REQ-41: no real numbers for what does not run in a locked month', () => {
  [{final: 'skip'}, {final: 'wait'}, {final: ''}, {final: null}, {final: undefined}, {start_date: day(10)}].forEach(o => assert.equal(look(vm(o), [line(5, 10, 0, 0, 30)]), null, JSON.stringify(o)));
  // and one that does not run costs a Vendor Central deal nothing
  assert.deepEqual(kinds(look(DEAL, [line(5, 10, 0, 0, 75)], [DEAL, vm({final: 'skip'})])), [0, 0, 0, 75, 0, 75]);
});
test('E07-REQ-42, 43: funding × units of every day, against the funding of the whole deal', () => {
  const a = look(vm({cost: 60}), [line(5, 20, 0, 0, 60), line(6, 10, 0, 0, 30), line(7, 0, 0, 5, 0), line(8, -2, 0, 0, 0)]);
  assert.deepEqual(a.days.map(d => d.vm), [60, 30, 0, 0]); assert.deepEqual([a.vm, a.used, a.over, a.promo], [90, 1.5, 30, 95]);   // the coupon is no cost of the VM deal
  assert.deepEqual([look(vm({funding: .1}), [line(5, 3, 0, 0, 1), line(6, 3, 0, 0, 1)])].map(x => [x.days[0].vm, x.vm]), [[.3, .6]]);
  const none = look(vm({cost: null}), [line(5, 20, 0, 0, 60)]); assert.deepEqual([none.used, none.over], [null, 0]);
});
test('E07-REQ-44: taken out of the kind the file has it in, the sum stays that of the file', () => {
  assert.deepEqual(kinds(look(VM, [line(5, 20, 0, 0, 75)])), [60, 0, 0, 15, 0, 75]);              // the example of the ticket: daily file
  assert.deepEqual(kinds(look(VM, [line(5, 10, 50, 0, 0)], [VM], [5])), [30, 20, 0, 0, 0, 50]);   // hourly file only
  const a = look(VM, [line(5, 20, 7, 4, 75, 2), line(6, 10, 50, 1, 9)], [VM], [6]); assert.deepEqual(kinds(a), [90, 27, 5, 24, 2, 148]); assert.deepEqual(a.days.map(d => d.promo).slice(0, 2), [88, 60]);
});
test('E07-REQ-45: the file has less than the VM deal costs', () => {
  const a = look(VM, [line(5, 20, 0, 5, 40), line(6, 10, 0, 0, 30)]);
  assert.deepEqual(kinds(a), [90, 0, 5, 0, 0, 95]); assert.deepEqual([a.under, a.days.map(d => [d.promo, d.under]).slice(0, 2)], [20, [[65, 20], [30, 0]]]);
  assert.deepEqual(kinds(look(VM, [line(5, 20, 50, 0, 100)], [VM], [5])), [60, 0, 0, 100, 0, 160]);   // hourly: only the kind deal holds it
});
test('E07-REQ-46: a Vendor Central deal on the same days has no VM cost in it', () => {
  const vc = deal({end_date: day(6), cost: 100}), rows = [line(5, 20, 10, 0, 75), line(6, 10, 10, 0, 20), line(7, 10, 0, 0, 30)], all = [vc, VM], s = sales(rows, all);
  const a = A.compute(vc, s, TODAY), b = A.compute(VM, s, TODAY);
  assert.deepEqual([kinds(a), a.units, a.elsewhere, a.used, a.over, a.under], [[0, 20, 0, 15, 0, 35], 30, 90, .35, 0, 0]);
  assert.deepEqual([kinds(b), b.units, b.elsewhere, b.under], [[120, 20, 0, 15, 0, 155], 40, 0, 10]);
  assert.deepEqual([A.shared(vc, all, s, TODAY), A.shared(VM, all, s, TODAY)], [[VM], [vc]]);
  // two VM deals of a SKU over the end of a month: each its own, together once out of the file
  const next = vm({id: 'vm 2027-02 B0TEST0001', start_date: day(6), funding: 1}), two = sales([line(6, 10, 0, 0, 45)], [VM, next]);
  assert.deepEqual([VM, next].map(d => kinds(A.compute(d, two, TODAY))), [[30, 0, 0, 5, 0, 35], [10, 0, 0, 5, 0, 15]]);
});
test('INV-2: the numbers of a Vendor Central deal that meets no VM deal do not change', () => {
  const rows = [line(5, 10, 10, 5, 15, 2), line(6, 7, 20.13, 0, 0), line(7, 8, 0, 3.1, .2), line(8, 9, 1, 1, 1), line(5, 9, 0, 0, 50, 0, 'BBB2')], d = deal({end_date: day(7)}), hourly = [6];
  const away = [vm({start_date: day(8)}), vm({sku: 'BBB2'}), vm({start_date: day(1), end_date: day(4)})], alone = look(d, rows, [d], hourly), beside = look(d, rows, [d, ...away], hourly);
  assert.deepEqual(beside, alone); assert.deepEqual([kinds(beside).map(v => +v.toFixed(2)), beside.units, +beside.used.toFixed(6), beside.over], [[0, 30.13, 8.1, 15.2, 2, 55.43], 25, .184767, 0]);
  const real = more => { const x = {...PLAN}, s = A.read({through: date(14), days: Object.fromEntries(range(-10, 14, n => [date(n), false])), sales: [sell(1, 5), sell(5, 10, 250, 30, 17.5)], costs: {AAA1: COST}}, [x, ...more]); return A.result(x, A.compute(x, s, NOW), s, 'DI', DC, cm3Calc); };
  assert.deepEqual(real([vm({sku: 'BBB2'}), vm({start_date: date(-9), end_date: date(4)})]), real([]));
});
test('E07-REQ-47: the VM cost is in the real CM3 once', () => {
  const x = {...PLAN, vm: true, final: 'run', funding: 3}, plan = DC.compute({cost: COST, channel: 'DI', adsRate: .07, unitsPerDay: 1, priceNow: 30, uplift: UPLIFT}, {sku: 'AAA1', price: 25, funding: 3, type: 'VM Deal', start: day(5), end: day(14)}, cm3Calc).cm3Deal;
  const real = discount => { const s = A.read({through: date(14), days: Object.fromEntries(range(-10, 14, n => [date(n), false])), sales: [sell(1, 5), ['AAA1', day(5), 10, 250, discount, 0, 0, discount, 17.5]], costs: {AAA1: COST}}, [x]); return A.result(x, A.compute(x, s, NOW), s, 'DI', DC, cm3Calc); };
  assert.ok(Math.abs(real(30).cm3 - plan) < 1e-6); assert.ok(Math.abs(real(12).cm3 - plan) < 1e-6, 'the file has less');   // only VM promo
  near(real(30).total, real(30).cm3 * 10); assert.ok(real(45).cm3 < plan); near(real(30).uplift, 3);   // 5 in 15 days, 10 in 10
});
test('E07-REQ-48: another funding counts for every day, and the history says from what and when', () => {
  const rows = [line(5, 20, 0, 0, 60), line(6, 10, 0, 0, 30)]; assert.deepEqual(look(vm({funding: 2}), rows).days.slice(0, 2).map(d => d.vm), [40, 20]);
  assert.equal(A.compute(vm({funding: 2}), sales(rows, [VM]), TODAY), undefined);   // read with the old funding: asked again, so that a Vendor Central deal beside it changes too
  const log = (action, a, b, at) => ({action, old_value: a, new_value: {asin: 'B0TEST0001', ...b}, changed_at: at, changed_by_name: 'Lead'}), f = v => ({funding: v});
  assert.deepEqual(A.fundingMoves([log('edit', f(3), f(3), 'a'), log('edit', f(3), f(2), 'b'), {...log('edit', f(9), f(8), 'x'), new_value: {asin: 'B0OTHER', funding: 8}}], 'B0TEST0001'), [{from: 3, to: 2, at: 'b', by: 'Lead'}]);
  assert.deepEqual(A.fundingMoves([log('late', {}, f(3), 'a'), log('drop', f(3), {}, 'b'), log('rerun', {}, f(2.5), 'c')], 'B0TEST0001').map(m => [m.from, m.to, m.at]), [[3, 2.5, 'c']]);
  assert.deepEqual(A.fundingMoves([log('rerun', {}, f(2), 'a')], 'B0TEST0001'), []);
});
test('E07-REQ-49, 50: a VM deal can be the latest one, and lacks what any deal lacks', () => {
  const vc = {...PLAN, start_date: date(-9), end_date: date(-5)}, done = vm({start_date: day(1), end_date: day(4)}), s = A.read({through: day(8), days: team(1, 8), sales: [], costs: {}}, [vc, done, VM]);
  assert.equal(A.lastDone([vc, done, VM], s, TODAY), done); assert.deepEqual(A.lacks({...done, cm3_deal: null}, {uplift: 1, cm3: null, noCm3: 'thiếu cost: FOB'}), ['CM3 dự kiến', 'CM3 thật (thiếu cost: FOB)']);
});
