// Kế hoạch deal, Lịch (deal-calendar.js). Run: node --test tests/deal-calendar.test.mjs
// No browser, no network. Every SKU and number here is invented. The units come from the real deal-actual.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

['deal-rules.js', 'deal-actual.js', 'deal-calendar.js'].forEach(f => (0, eval)(readFileSync(new URL('../' + f, import.meta.url), 'utf8')));
const A = globalThis.DealActual, C = globalThis.DealCalendar, TODAY = '2026-12-09', M = '2026-12';
const d = n => '2026-12-' + String(n).padStart(2, '0');
let id = 0;
const deal = (sku, from, to, over = {}) => ({id: ++id, sku, type: 'Coupon', start_date: from, end_date: to, units: 100, cost: 100, status: 'Live', removed_at: null, ...over});
// sold: [[sku, day, units]]; the team has sales on every day of 20/11 to 08/12
const team = Object.fromEntries(Array.from({length: 19}, (_, i) => [new Date(Date.UTC(2026, 10, 20 + i)).toISOString().slice(0, 10), false]));
const entries = (deals, sold = [], pl = {}) => { const sales = A.read({through: d(8), days: team, sales: sold.map(([s, day, u]) => [s, day, u, u * 20, 0, 0, 0, 0, 0])}, deals);
  return deals.map(x => ({deal: x, vm: false, sku: x.sku, pl: pl[x.sku] || 'PL A', a: A.compute(x, sales, TODAY), r: null})); };
const bars = (deals, month = M) => C.rows(entries(deals), month, TODAY);

test('E07-REQ-27, 28, 33: a row per PL, every deal under one SKU, first and last day both count', () => {
  const list = [deal('A1', d(1), d(5)), deal('A1', d(20), d(20)), deal('A2', d(7), d(31)), deal('B1', d(5), d(14)), deal('B1', d(28), d(30))];
  const r = C.rows(entries(list, [['B1', d(5), 5], ['A2', d(7), 10]], {B1: 'PL B'}), M, TODAY);
  assert.deepEqual(r.map(p => [p.pl, p.count, p.short, p.skus.map(s => [s.sku, s.items.length])]), [['PL B', 2, 1, [['B1', 2]]], ['PL A', 3, 0, [['A1', 2], ['A2', 1]]]]);   // PL B sells too little: first
  const a1 = r[1].skus[0].items; assert.deepEqual(a1.map(i => [i.from, i.to]), [[1, 5], [20, 20]]);
  assert.equal((C.calendarHtml(r, M, TODAY, new Set(['PL A', 'PL B'])).match(/data-deal=/g) || []).length, 5);   // open or closed, every deal is one bar
  assert.equal((C.calendarHtml(r, M, TODAY, new Set()).match(/data-deal=/g) || []).length, 5);
});
test('E07-REQ-29: deals that meet are on different lines, also where only their words would meet', () => {
  const lane = (...list) => bars(list)[0].items.map(i => i.lane);
  assert.deepEqual(lane(deal('A1', d(1), d(10)), deal('A1', d(9), d(20))), [0, 1]);
  assert.deepEqual(lane(deal('A1', d(1), d(10)), deal('A1', d(10), d(20))), [0, 1]);
  assert.deepEqual(lane(deal('A1', d(1), d(10)), deal('A1', d(11), d(20))), [0, 0]);
  assert.deepEqual(lane(deal('A1', d(20), d(20)), deal('A1', d(21), d(28))), [0, 1]);   // one day: the words stand on the next days
  // whatever the days: no two bars of a line share a day, and none leaves the month
  const many = Array.from({length: 60}, (_, i) => { const from = 1 + i * 7 % 31; return deal('A' + i % 3, d(from), d(Math.min(31, from + i * 5 % 9)), {type: i % 2 ? 'Lightning Deal' : 'PED'}); });
  bars(many).forEach(p => [p, ...p.skus].forEach(({items}) => items.forEach((x, k) => { assert.ok(x.a >= 1 && x.b <= 31 + C.OUT && x.a <= x.from && x.b >= x.to); items.slice(k + 1).forEach(y => assert.ok(x.lane !== y.lane || x.b < y.a || y.b < x.a)); })));
});
test('E07-REQ-30: a deal over two months is in both and says so', () => {
  const x = deal('A1', '2026-12-27', '2027-01-05'), at = m => { const i = bars([x], m)[0].items[0]; return [i.from, i.to, i.before, i.after]; };
  assert.deepEqual(at('2026-12'), [27, 31, false, true]); assert.deepEqual(at('2027-01'), [1, 5, true, false]);
  assert.deepEqual([bars([x], '2026-11'), bars([x], '2027-02')], [[], []]);
  assert.match(C.calendarHtml(bars([x]), M, TODAY, new Set()), /còn tiếp ở tháng sau/); assert.match(C.calendarHtml(bars([x], '2027-01'), '2027-01', TODAY, new Set()), /còn từ tháng trước/);
  assert.deepEqual([C.step('2026-12', 1), C.step('2027-01', -1), C.size('2028-02'), C.size('2026-11')], ['2027-01', '2026-12', 29, 30]);
});
test('E07-REQ-31: every state has its own symbol and words, today is marked in its month only', () => {
  const of = (x, sold = [], r = null) => C.status({...entries([x], sold)[0], r}, TODAY);
  assert.equal(of(deal('A1', d(10), d(12))), 'next');
  assert.equal(of(deal('A1', d(9), d(12))), 'run');   // starts today, no sales yet
  assert.equal(of(deal('A1', d(5), d(14)), [['A1', d(5), 40]]), 'run');
  assert.equal(of(deal('A1', d(5), d(14)), [['A1', d(5), 31]]), 'short');
  assert.equal(of(deal('A1', d(1), d(5)), [['A1', d(2), 80]]), 'done');
  assert.equal(of(deal('A1', d(1), d(5)), [['A1', d(2), 79]]), 'late');
  assert.equal(of(deal('A1', d(1), d(5)), [['A1', d(2), 79]], {loss: true}), 'loss');
  assert.deepEqual([d(1), d(9), d(10)].map((x, i) => C.status({deal: deal('A1', x, [d(8), d(9), d(12)][i]), a: null, r: null}, TODAY)), ['done', 'run', 'next']);   // a VM deal: by its days
  assert.equal(new Set(Object.values(C.STATUS).map(s => s[0])).size, 6);
  const html = m => C.calendarHtml(bars([deal('A1', d(1), '2027-01-05')], m), m, TODAY, new Set());
  assert.match(html(M), /Hôm nay/); assert.doesNotMatch(html('2027-01'), /Hôm nay/);
});
test('E07-REQ-34, 36: the PL that lacks most first; a deal without expected units is counted apart', () => {
  // 4 of 10 days ran: 100 planned = 40, 125 planned = 50
  const list = [deal('B1', d(5), d(14), {units: 125}), deal('A1', d(5), d(14)), deal('A2', d(5), d(14), {units: null, cost: null}), deal('C1', d(12), d(14))], pl = {B1: 'PL B', C1: 'PL C'};
  const sum = C.compare(entries(list, [['A1', d(5), 20], ['A1', d(8), 11], ['A2', d(6), 9], ['B1', d(7), 60]], pl), M);
  assert.deepEqual(sum.map(p => [p.pl, p.units, p.expected, p.ratio, p.short, p.deals, p.noPlan, p.shared]), [['PL A', 31, 40, .775, true, 1, 1, 0], ['PL B', 60, 50, 1.2, false, 1, 0, 0]]);
  const html = C.chartHtml(sum); assert.match(html, /31 \/ 40/); assert.match(html, /77\.5%/); assert.match(html, /1 deal chưa có unit dự kiến/);
  const only = C.compare(entries([list[2], list[0]], [['A2', d(6), 9]], pl), M); assert.deepEqual(only.map(p => [p.pl, p.ratio]), [['PL B', 0], ['PL A', null]]);   // nothing to compare: last
  assert.equal(C.compare(entries([deal('A1', d(5), d(14), {units: 100})], [['A1', d(5), 32]]), M)[0].short, false);   // 80% is not short
});
test('E07-REQ-34: the whole deal counts, in a month in which it ran', () => {
  const list = entries([deal('A1', '2026-11-29', d(8), {units: 100})], [['A1', '2026-11-29', 10], ['A1', d(2), 70]]);
  [M, '2026-11'].forEach(m => assert.deepEqual(C.compare(list, m).map(p => [p.units, p.expected]), [[80, 100]]));
  assert.deepEqual(C.compare(entries([deal('A1', d(5), '2027-01-05')], [['A1', d(5), 1]]), '2027-01'), []);   // no day of January has sales yet
});
test('E07-REQ-51: a VM deal of a locked month has the states of the others and is in the sums, once', () => {
  const vm = deal('A2', d(5), d(14), {vm: true, final: 'run', funding: 3}), list = entries([deal('A1', d(5), d(14)), vm], [['A1', d(5), 40], ['A2', d(6), 31]]); list[1].vm = true;
  assert.deepEqual(C.compare(list, M).map(p => [p.pl, p.deals, p.units, p.expected]), [['PL A', 2, 71, 80]]);
  assert.deepEqual(list.map(e => C.status(e, TODAY)), ['run', 'short']);
  assert.deepEqual(C.compare([{...list[1], a: null}], M), []);   // of a month that is not locked
});
test('E07-REQ-35: a day of two deals of a SKU counts once', () => {
  const two = [deal('A1', d(5), d(7), {units: 10}), deal('A1', d(7), d(8), {units: 4})];
  const [p] = C.compare(entries(two, [['A1', d(7), 7]]), M); assert.deepEqual([p.units, p.expected, p.shared], [7, 14, 1]);
  assert.match(C.chartHtml([p]), /tính chung/);
  const [q] = C.compare(entries([two[0], {...two[1], sku: 'A2'}], [['A1', d(7), 7], ['A2', d(7), 7]]), M); assert.deepEqual([q.units, q.shared], [14, 0]);   // two SKUs: both
});
test('text of the plan is no html', () => {
  const e = {...entries([deal('A1', d(1), d(3))])[0], pl: '<img src=x>', sku: '"><b>'}, r = C.rows([e], M, TODAY);
  const html = C.calendarHtml(r, M, TODAY, new Set()) + C.calendarHtml(r, M, TODAY, new Set(['<img src=x>'])) + C.chartHtml(C.compare([e], M));
  assert.doesNotMatch(html, /<img|"><b>"/);
});
test('a bar says picture, SKU and type in the colour of the type, with the ASIN for the card on hover; the card has the short name and the depth', () => {
  const pic = sku => `<i data-pic="${sku}"></i>`, html = (list, open = new Set()) => C.calendarHtml(C.rows(list, M, TODAY), M, TODAY, open, pic);
  const [x] = entries([deal('A1', d(1), d(20), {type: 'Best Deal', price: 32, price_now: 40})]);
  assert.match(html([{...x, asin: 'B0TEST0001'}]), /class="dc-bar k-bd [^>]*data-pid="B0TEST0001".*<i data-pic="A1"><\/i><b>A1<\/b><em>Best Deal<\/em>/s); assert.doesNotMatch(html([x]), /data-pid/);   // no ASIN, no card
  globalThis.DealRules.TYPES.forEach(t => assert.ok(C.KIND[t], t)); assert.equal(C.kind('VM Deal'), 'k-amz');
  assert.deepEqual([['Coupon', 32, 40], ['Lightning Deal', 30, 40], ['PED', 40, 40], ['PED', 45, 40], ['VPC', null, 40], ['VM Deal', 32, null]].map(([type, price, price_now]) => C.called({type, price, price_now})), ['Cpn 20%', 'Lightning −25%', 'PED', 'PED', 'VPC', 'VM']);
  // a trouble is written out next to them, a deal that is over has a tick
  const [late, done] = entries([deal('A1', d(1), d(5)), deal('A2', d(1), d(5))], [['A1', d(2), 10], ['A2', d(2), 90]]); assert.match(html([late]), /<small>▼ bán hụt<\/small>/); assert.match(html([done]), /<small>✓<\/small>/);
});
test('the words always begin where the bar begins; after the end of the month there is room for them, and a deal that goes on runs through it', () => {
  [d(4), d(16), d(26), d(31)].forEach(from => { const i = bars([deal('A1-LONG-SKU-NAME-1', from, from, {type: 'Lightning Deal'})])[0].items[0]; assert.ok(i.a === i.from && i.b > i.to && i.b <= 31 + C.OUT, from); });
  assert.equal(bars([deal('A1', d(5), '2027-01-05')])[0].items[0].b, 31 + C.OUT);
});
test('pictures: one on every bar, whether the PL is open or not', () => {
  const r = bars([deal('A1', d(1), d(3)), deal('A2', d(5), d(6))]), n = open => (C.calendarHtml(r, M, TODAY, open, sku => `<i data-pic="${sku}"></i>`).match(/data-pic=/g) || []).length;
  assert.equal(n(new Set()), 2); assert.equal(n(new Set(r.map(p => p.pl))), 2);
});
