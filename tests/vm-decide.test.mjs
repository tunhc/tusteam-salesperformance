// VM deal: what a PIC sees before deciding (vm-decide.js), on the real calculator (deal-calc.js), the real rules of the plan (deal-rules.js) and the
// real CM3 formula (v3.js). Run: node --test tests/vm-decide.test.mjs   (no browser, no network). Every SKU and number here is invented.
// The database side is in tests/vm-decide.test.sql.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPLIFT } from './uplift-stand.mjs';
import { test } from 'node:test';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const run = code => (0, eval)(code);
globalThis.window = globalThis;
['js/deal-calc.js', 'js/deal-rules.js', 'js/vm-list.js', 'js/vm-decide.js'].forEach(f => run(source(f)));
const v3 = source('js/v3.js'), from = v3.indexOf('const R_LB'), fn = v3.indexOf('function cm3Calc'), end = v3.indexOf('\n}', fn) + 2;
assert.ok(from > 0 && fn > from);
const cm3Calc = run(`(() => { ${v3.slice(from, end)} return cm3Calc; })()`);
const WD = globalThis.VmDecide, DC = globalThis.DealCalc;

const TODAY = '2026-12-25', shift = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const COST = {sku: 'AAA1', lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12};
const FACTS = {uplift: UPLIFT, sku: 'AAA1', channel: 'DI', cost: COST, adsRate: .07, unitsPerDay: 10, unitsFrom: '2026-12-10', unitsTo: '2026-12-24', priceNow: 30, priceSource: 'Buy Box (Keepa)'};
const ROW = {sku: 'AAA1', asin: 'B0TEST0001', pic: 'Pic A', status: 'pending', price: 25, funding: 1.5, po: null, start: '2027-01-05', end: '2027-01-15', numbers: null, cm3: null, decidedAt: null, askPrice: null, askFunding: null};
const days = (n, price, back = 1) => Array.from({length: n}, (_, i) => ({day: shift(TODAY, -(back + i)), price}));
const PLENTY = {tot: 900, inc: 0}, LOW = WD.lows(days(60, 30), TODAY);
const look = (over = {}) => { const row = {...ROW, ...over.row}; return WD.assess({row, offer: over.offer || row, facts: {...FACTS, ...over.facts}, lowest: over.lowest || LOW, stock: 'stock' in over ? over.stock : PLENTY, deals: over.deals || [], today: over.today || TODAY}, DC, cm3Calc); };
const texts = r => r.issues.map(i => i.text), near = (a, b, tol = .005) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${a} is not ${b}`);

test('E05-REQ-19: the numbers are those of the calculator, for three ASINs', () => {
  for(const [row, facts] of [[{}, {}], [{price: 21, funding: 3, end: '2027-01-08'}, {unitsPerDay: 3.4}], [{price: 40, funding: 0, start: '2027-01-31', end: '2027-02-02'}, {adsRate: .11, priceNow: 42}]]){
    const r = look({row, facts}), w = {...ROW, ...row}, c = DC.compute({...FACTS, ...facts}, {sku: 'AAA1', type: 'VM Deal', price: w.price, funding: w.funding, start: w.start, end: w.end}, cm3Calc);
    assert.equal(c.upliftType, 1.2); near(r.numbers.cm3_deal, c.cm3Deal, 1e-6); near(r.numbers.cm3_normal, c.cm3Normal, 1e-6);
    assert.deepEqual([r.numbers.units, r.gmv, r.total, r.numbers.max_funding, r.numbers.uplift_discount], [c.units, c.gmv, c.totalFunding, c.maxFunding, c.upliftDiscount]);
  }
});
test('E05-REQ-19: no dates: CM3 and maximum funding, no units; with dates nothing else changes', () => {
  const r = look({row: {start: '', end: ''}}), dated = look();
  assert.deepEqual([r.numbers.units, r.gmv, r.total], [null, null, null]); assert.deepEqual(r.numbers.missing, []);
  assert.equal(r.numbers.cm3_deal, dated.numbers.cm3_deal); assert.equal(r.numbers.max_funding, dated.numbers.max_funding);
  assert.deepEqual(r.issues, [{text: 'Chưa chọn ngày chạy', stop: true}]); assert.deepEqual(dated.issues, []);
  const one = {sku: 'AAA1', type: 'VM Deal', price: 25, funding: 1, start: null, end: '2027-01-05'};
  assert.equal(DC.compute(FACTS, one, cm3Calc).ok, false, 'one date is no date'); assert.equal(DC.compute(FACTS, {...one, end: undefined, start: undefined}, cm3Calc).ok, false, 'left out is a mistake');
});
test('E05-REQ-20: the marks of 30 and 60 days, in cents', () => {
  const low = (a, b) => [{days: 30, n: 30, low: a}, {days: 60, n: 60, low: b}], say = (p, a, b) => WD.marks(p, low(a, b)).map(m => [m.state, m.max]);
  assert.deepEqual(say(28.5, 30, 29), [['ok', 28.5], ['ok', 28.99]]);
  assert.deepEqual(say(28.5, 30, 28), [['ok', 28.5], ['bad', 27.99]]); assert.match(WD.marks(28.5, low(30, 28))[1].text, /Không đạt mốc 60 ngày: phải từ \$27\.99 trở xuống/);
  assert.deepEqual(say(29, 30, 30), [['bad', 28.5], ['ok', 29.99]]); assert.match(WD.marks(29, low(30, 30))[0].text, /Không đạt mốc 30 ngày: phải từ \$28\.50 trở xuống/);
  assert.equal(say(28.51, 30, 30)[0][0], 'bad'); assert.equal(say(29.99, 40, 30)[1][0], 'ok'); assert.equal(say(30, 40, 30)[1][0], 'bad');
  for(let c = 100; c <= 20000; c += 7){ const max = Math.floor(c * 95 / 100); assert.equal(say(max / 100, c / 100, 999)[0][0], 'ok', c); assert.equal(say((max + 1) / 100, c / 100, 999)[0][0], 'bad', c); }
  assert.ok(texts(look({row: {price: 29}})).some(t => t.startsWith('Không đạt mốc 30')) && !look({row: {price: 29}}).issues.some(i => i.stop), 'a warning, no stop');
});
test('E05-REQ-21: days with a price', () => {
  assert.deepEqual(WD.lows([], TODAY), [{days: 30, n: 0, low: null}, {days: 60, n: 0, low: null}]);
  const none = WD.marks(20, WD.lows([], TODAY)); assert.ok(none.every(m => m.state === 'none' && /chưa có giá Keepa/.test(m.text)));
  const few = WD.marks(20, WD.lows(days(12, 30), TODAY)); assert.match(few[0].text, /mới có 12\/30 ngày/); assert.match(few[1].text, /mới có 12\/60 ngày/); few.forEach(m => { assert.equal(m.state, 'few'); assert.doesNotMatch(m.text, /^Đạt/); });
  assert.equal(WD.marks(29, WD.lows(days(12, 30), TODAY))[0].state, 'bad', 'too high for the days there are');
  // both tables: the lower one of a day; no price is no day; today and the 61st day do not count
  const rows = [{day: '2026-12-24', price: 31}, {day: '2026-12-24', price: 29}, {day: '2026-12-23', price: 0}, {day: '2026-12-22', price: NaN}, {day: TODAY, price: 1}, {day: shift(TODAY, -31), price: 20}, {day: shift(TODAY, -60), price: 15}, {day: shift(TODAY, -61), price: 2}];
  assert.deepEqual(WD.lows(rows, TODAY), [{days: 30, n: 1, low: 29}, {days: 60, n: 3, low: 15}]);
  assert.equal(WD.lows([{day: shift(TODAY, -30), price: 9}], TODAY)[0].n, 1, 'the 30th day counts');
  assert.ok(LOW.every(l => l.n === l.days));
});
test('E05-REQ-24, 25: a loss needs a reason, a missing cost does not', () => {
  const loss = look({row: {funding: 3}}); near(loss.numbers.cm3_deal, -.62); assert.equal(loss.needsReason, true); assert.ok(texts(loss).includes('CM3 âm')); assert.ok(!loss.issues.some(i => i.stop));
  assert.equal(look({row: {funding: 3, po: true}}).needsReason, false); assert.equal(look().needsReason, false);
  const no = look({facts: {cost: {...COST, fob: null}}}); assert.equal(no.needsReason, false); assert.equal(no.numbers.cm3_deal, null); assert.deepEqual(no.issues, [{text: 'Thiếu cost, không tính được CM3: FOB', stop: false}]);
  const noPrice = look({facts: {priceNow: null, priceSource: null}}); assert.deepEqual(texts(noPrice), ['Thiếu giá đang bán, chưa tính được unit']);
});
test('E05-REQ-27, 28: the price a PIC tries', () => {
  const vm = {price: 25, funding: 3}, t = (price, funding) => WD.trial({price, funding}, vm);
  assert.deepEqual(t('', '5'), {price: 25, funding: 5, mkt: null, same: false, errors: []}); assert.deepEqual(t('24', ''), {price: 24, funding: 3, mkt: null, same: false, errors: []}); assert.deepEqual(t('24,5', '4').price, 24.5);
  assert.equal(t('', '').same, true); assert.equal(t('25.00', '3').same, true);
  for(const [p, f] of [['', '30'], ['0', '0'], ['abc', ''], ['', '-1'], ['24.001', ''], ['', '1e1'], ['', '10%']]) assert.ok(t(p, f).errors.length, `${p} / ${f}`);
  const rich = (price, funding) => WD.trial({price, funding}, {price: 25, funding: 30}).errors.length; assert.deepEqual([rich('24', ''), rich('', '31'), WD.trial({price: '25', funding: '30'}, {price: null, funding: null}).errors.length], [0, 1, 0], 'the VM quoted a funding above the price');
  const a = look(), b = look({offer: {price: 24, funding: 4}}); assert.ok(b.numbers.cm3_deal < a.numbers.cm3_deal); assert.equal(b.total, b.numbers.units * 4); assert.notEqual(a.marks[0].text, look({offer: {price: 29, funding: 1}}).marks[0].text);
});
test('%Ads: typed as a percentage, kept from the last decision, else the 90 days', () => {
  const t = mkt => WD.trial({mkt}, {price: 25, funding: 3}); assert.deepEqual([t('5').mkt, t('4,5').mkt, t('0').mkt, t(' ').mkt], [.05, .045, 0, null]); assert.equal(t('5').same, true);
  for(const bad of ['-1', '101', 'x', '5%']) assert.match(t(bad).errors.join(), /^%Ads/, bad); assert.equal(t('100').errors.length, 0);
  const rate = (row, mkt) => look({row, offer: {price: ROW.price, funding: ROW.funding, mkt}}).numbers.ads_rate, had = {numbers: {...look().numbers, ads_rate: .12}};
  assert.deepEqual([rate({}, null), rate({}, .05), rate({}, 0), rate(had, null), rate(had, .05)], [.07, .05, 0, .12, .05]);
  assert.ok(look({offer: {price: ROW.price, funding: ROW.funding, mkt: .2}}).numbers.cm3_deal < look().numbers.cm3_deal);
});
test('E05-REQ-23, 30: what stops an acceptance', () => {
  const stops = r => r.issues.filter(i => i.stop).map(i => i.text), vc = (a, b, more) => ({id: 1, sku: 'AAA1', type: 'Best Deal', start_date: a, end_date: b, status: 'New', removed_at: null, ...more});
  assert.match(stops(look({row: {start: '2026-12-24', end: '2027-01-02'}}))[0], /24\/12\/2026 đã qua/); assert.deepEqual(stops(look({row: {start: TODAY, end: '2027-01-02'}})), []);
  const on = look({deals: [vc('2027-01-15', '2027-01-20')], row: {po: true}}); assert.match(stops(on)[0], /Trùng ngày với deal VC: Best Deal 15\/01\/2027–20\/01\/2027/); assert.equal(on.clash.length, 1);
  for(const d of [vc('2027-01-16', '2027-01-20'), vc('2027-01-01', '2027-01-04'), vc('2027-01-05', '2027-01-20', {status: 'Cancelled'}), vc('2027-01-05', '2027-01-20', {status: 'Rejected'}), vc('2027-01-05', '2027-01-20', {removed_at: 'x'}), vc('2027-01-05', '2027-01-20', {sku: 'BBB2'})]) assert.deepEqual(stops(look({deals: [d]})), []);
});
test('E05-REQ-31: a Vendor Central deal against the accepted VM deals', () => {
  const R = globalThis.DealRules, vm = [{sku: 'AAA1', start_date: '2027-01-05', end_date: '2027-01-10'}], vc = (a, b, more) => ({sku: 'AAA1', start_date: a, end_date: b, status: 'New', ...more});
  assert.equal(R.vmClash(vm, vc('2027-01-10', '2027-01-12')).length, 1); assert.equal(R.vmClash(vm, vc('2027-01-11', '2027-01-12')).length, 0); assert.equal(R.vmClash(vm, vc('2027-01-10', '2027-01-12', {status: 'Cancelled'})).length, 0); assert.equal(R.vmClash(vm, vc('2027-01-10', '2027-01-12', {sku: 'BBB2'})).length, 0);
});
test('E05-REQ-32: units against the stock and what arrives before the deal', () => {
  const units = look().numbers.units, at = have => texts(look({stock: {tot: have - 50, inc: 50}}));
  assert.deepEqual(at(units), []); assert.match(at(units - 50)[0], /^Thiếu 50 unit hàng/); assert.ok(!look({stock: {tot: 0, inc: 0}}).issues.some(i => i.stop));
  const left = texts(look({stock: {tot: units + 500, inc: 0, left: units - 20.5}})); assert.match(left[0], /^Thiếu 21 unit hàng.*đã trừ số bán tới lúc đó/); assert.deepEqual(texts(look({stock: {tot: 0, inc: 0, left: units}})), []);
  assert.match(texts(look({stock: null}))[0], /Chưa có số tồn kho/);
});
test('E05-REQ-26: the CM3 once the cost is there, on what was decided', () => {
  const row = {...ROW, status: 'accepted', decidedAt: 'x', numbers: look({facts: {cost: null}}).numbers};
  assert.equal(WD.lacksCost(row), true); assert.equal(WD.lacksCost({...row, cm3: 1}), false); assert.equal(WD.lacksCost({...row, status: 'counter'}), false);
  const n = WD.withCost(row, {...FACTS, unitsPerDay: 99, priceNow: 50}, DC, cm3Calc); assert.equal(n.cm3_deal, look().numbers.cm3_deal); assert.deepEqual([n.units, n.price_now], [row.numbers.units, 30], 'sales and price of the decision');
  assert.equal(WD.withCost(row, {...FACTS, cost: null}, DC, cm3Calc), null);
});
test('E05-REQ-35: a deal that runs keeps the price and the sales it was decided on', () => {
  const was = look().numbers, row = {status: 'accepted', decidedAt: 'x', numbers: was, end: '2027-01-20'}, r = look({row, today: '2027-01-08', facts: {priceNow: 25, unitsPerDay: 40}});
  assert.deepEqual([r.numbers.price_now, r.numbers.units_per_day], [30, 10]);
});
test('a deal that never ran takes the numbers of now; one that only lacks its reason can be accepted again', () => {
  const was = look().numbers, now = {today: '2027-01-08', facts: {priceNow: 26, unitsPerDay: 40}}, r = look({...now, row: {status: 'pending', numbers: was, decidedStart: '2027-01-05'}});
  assert.deepEqual([r.numbers.price_now, r.numbers.units_per_day], [26, 40]); assert.ok(r.issues.some(i => i.stop));
  const again = look({...now, row: {status: 'pending', needsReason: true, numbers: was, decidedStart: '2027-01-05'}}); assert.deepEqual([again.numbers.price_now, again.numbers.units_per_day], [30, 10]); assert.ok(!again.issues.some(i => i.stop));
  assert.ok(look({...now, row: {status: 'pending', needsReason: true, numbers: was, decidedStart: '2027-01-04'}}).issues.some(i => i.stop), 'on other days it is a new deal');
});
test('E05-REQ-36: what waits for whom', () => {
  const of = (status, pic) => ({status, pic}), n = (me, lead) => [of('pending', 'Pic A'), of('returned', 'Pic A'), of('pending', 'Pic B'), of('pending', 'Unassigned'), of('declined', 'Pic A'), of('counter', 'Pic A'), of('accepted', 'Pic A'), of('waiting', 'Pic A')].filter(r => WD.waits(r, me, lead)).length;
  assert.deepEqual([n('Pic A', false), n('Pic B', false), n('', true), n('', false), n('Pic A', true)], [2, 1, 1, 0, 3]);
});
test('E05-REQ-18: target of a day', () => {
  const week = (a, b, target_units) => ({week_start: a, period_start: a, period_end: b, target_units});
  assert.equal(WD.dailyTarget([week('2027-01-04', '2027-01-10', 70)], {target_units: 310}, '2027-01-05'), 10); assert.equal(WD.dailyTarget([], {target_units: 310}, '2027-01-05'), 10); assert.equal(WD.dailyTarget([week('2026-12-07', '2026-12-13', 70)], {target_units: 62}, '2027-01-05'), 2);
  assert.equal(WD.dailyTarget([], undefined, '2027-01-05'), null); assert.equal(WD.dailyTarget([], {target_units: 0}, '2027-01-05'), null);
});
test('E05-REQ-47: a deal that was sent back while it runs: accepted again on its own days, with the selling price it was decided on', () => {
  const stored = {...look().numbers}, run = {status: 'returned', start: '2026-12-20', end: '2026-12-30', decidedStart: '2026-12-20', decidedAt: 'x', numbers: stored}, now = {priceNow: 25};
  const r = look({row: run, facts: now}); assert.ok(!r.issues.some(i => i.stop), texts(r).join()); assert.equal(r.numbers.price_now, 30);
  assert.ok(look({row: {...run, start: '2026-12-21'}, facts: now}).issues.some(i => i.stop && i.text.includes('đã qua')), 'not on other past days');
});
