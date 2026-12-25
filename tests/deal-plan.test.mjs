// Kế hoạch deal: the rules of the plan (deal-rules.js) on the real calculator (deal-calc.js) and the real CM3 formula (v3.js).
// Run: node --test tests/deal-plan.test.mjs   (no browser, no network). Every SKU and number here is invented.
// The database side is in tests/deal-plan.test.sql; the 15 days before a deal that runs already in tests/deal-calc.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const run = code => (0, eval)(code);
globalThis.window = globalThis;
run(source('deal-calc.js')); run(source('deal-rules.js'));
const v3 = source('v3.js'), from = v3.indexOf('const R_LB'), fn = v3.indexOf('function cm3Calc'), end = v3.indexOf('\n}', fn) + 2;
assert.ok(from > 0 && fn > from);
const cm3Calc = run(`(() => { ${v3.slice(from, end)} return cm3Calc; })()`);
const R = globalThis.DealRules, DC = globalThis.DealCalc;

const COST = {sku: 'AAA1', lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12};
const FACTS = {sku: 'AAA1', channel: 'DI', cost: COST, adsRate: .07, unitsPerDay: 10, unitsFrom: '2026-12-10', unitsTo: '2026-12-24', priceNow: 30, priceSource: 'Buy Box (Keepa)'};
const DEAL = {sku: 'AAA1', type: 'Best Deal', start_date: '2027-01-05', end_date: '2027-01-15', price: 25, funding: 1.5, event_id: null, status: 'New', promo_link: null, promo_code: null, note: null, reason: null};
const FORM = {...DEAL, price: '25', funding: '1.5', event_id: '', promo_link: '', promo_code: '', note: '', reason: ''};
const work = (facts, deal = {}, saved = null) => R.work({...FACTS, ...facts}, {...DEAL, ...deal}, saved, DC, cm3Calc);
const stored = (facts, deal = {}) => R.money({id: 1, version: 1, removed_at: null, ...DEAL, ...deal, ...work(facts, deal).numbers});
const near = (a, b, tol = .005) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${a} is not ${b}`);

test('E03-REQ-01, 03, 04: the sample deal as columns of the plan', () => {
  const d = stored();
  near(d.cm3_deal, .29); near(d.cm3_normal, 3.04); near(d.max_funding, 1.76, 1e-9);
  assert.deepEqual([d.units, d.gmv, d.cost, d.days, d.uplift_discount, d.uplift_type, d.price_now, d.lane], [151, 3775, 226.5, 11, 1.1, 1.25, 30, 'DI']);
  assert.deepEqual(d.missing, []); assert.deepEqual(R.labels(d), []); assert.equal(R.month(d), '2027-01'); assert.equal(R.needsReason(d), false);
});
test('E03-REQ-02, 20, 25: the form', () => {
  const errors = over => R.read({...FORM, ...over}, DC).errors;
  assert.deepEqual(R.read(FORM, DC), {deal: DEAL, errors: []});
  assert.deepEqual(R.read({...FORM, sku: ' aaa1 ', price: '25,5', event_id: '7', status: 'Live', promo_link: ' https://example.com/a ', reason: ' x '}, DC).deal, {...DEAL, price: 25.5, event_id: 7, status: 'Live', promo_link: 'https://example.com/a', reason: 'x'});
  assert.equal(R.TYPES.length, 6); R.TYPES.forEach(type => assert.deepEqual(errors({type}), []));
  [[{type: 'VM Deal'}, 'Loại deal'], [{type: ''}, 'Loại deal'], [{sku: ' '}, 'SKU'], [{price: '0'}, 'Giá deal'], [{price: '2e1'}, 'Giá deal'], [{price: '1.234,5'}, 'Giá deal'], [{price: ''}, 'Giá deal'], [{funding: ''}, 'Funding'], [{funding: '-1'}, 'Funding'], [{funding: '25.01'}, 'Funding'],
    [{end_date: '2027-01-04'}, 'Ngày kết thúc'], [{start_date: ''}, 'Ngày bắt đầu'], [{promo_link: 'javascript:alert(1)'}, 'Link promo'], [{promo_link: 'https://a b'}, 'Link promo']].forEach(([over, field]) => {
    const e = errors(over); assert.equal(e.length, 1, JSON.stringify(over) + e); assert.ok(e[0].startsWith(field + ':'), e[0]); });
  assert.deepEqual(errors({funding: '0'}), []); assert.deepEqual(errors({funding: '25'}), []);
});
test('E03-REQ-05: a negative CM3 needs a reason; a rounding rest is no loss', () => {
  const d = stored({}, {funding: 3});
  near(d.cm3_deal, -1.39); assert.equal(R.needsReason(d), true); assert.deepEqual(R.labels(d), ['còn thiếu lý do']);
  assert.equal(R.needsReason({...d, reason: '  '}), true); assert.equal(R.needsReason({...d, reason: 'clear stock'}), false);
  const zero = R.work(FACTS, DEAL, null, {compute: () => ({ok: true, missing: [], cm3Deal: -1e-12, cm3Normal: 1})}, cm3Calc).numbers;
  assert.ok(Object.is(zero.cm3_deal, 0)); assert.equal(R.needsReason({...zero, reason: null}), false);
  assert.equal(R.needsReason({cm3_deal: null, reason: null}), false);
});
test('E03-REQ-06: what is missing is named, the rest is there', () => {
  const noCost = stored({cost: {...COST, fob: null, asp_canon: 0}}), noPrice = stored({priceNow: null}), neither = stored({cost: null, priceNow: null});
  assert.deepEqual(R.labels(noCost), ['thiếu cost: FOB, RRP']); assert.deepEqual([noCost.cm3_deal, noCost.lane, noCost.units, noCost.cost], [null, null, 151, 226.5]);
  assert.deepEqual(R.labels(noPrice), ['thiếu giá đang bán']); assert.deepEqual([noPrice.units, noPrice.gmv, noPrice.cost], [null, null, null]); near(noPrice.cm3_deal, .29);
  assert.equal(neither.missing.length, 2); assert.equal(R.labelKind(neither.missing[0]), 'thiếu cost'); assert.equal(R.labelKind(neither.missing[1]), 'thiếu giá đang bán');
});
test('E03-REQ-07: cost or price that came later, on the average, price and Ads stored with the deal', () => {
  const noCost = stored({cost: null}, {funding: 3}), later = {...FACTS, unitsPerDay: 99, adsRate: .5, priceNow: 50};
  const f = R.fill(noCost, later, DC, cm3Calc);
  assert.equal(f.more, true); near(f.row.cm3_deal, -1.39); assert.deepEqual([f.row.units, f.row.units_per_day, f.row.price_now, f.row.ads_rate, f.row.lane], [151, 10, 30, .07, 'DI']);
  assert.deepEqual(R.labels(f.row), ['còn thiếu lý do']);
  const noPrice = stored({priceNow: null}), g = R.fill(noPrice, {...later, cost: {...COST, fob: 1}}, DC, cm3Calc);
  assert.equal(g.more, true); assert.deepEqual([g.row.price_now, g.row.units_per_day, g.row.uplift_discount], [50, 10, 2.5]); assert.equal(g.row.units, Math.round(10 * 11 * 2.5 * 1.25)); near(g.row.cost, g.row.units * 1.5);
  assert.equal(g.row.cm3_deal, noPrice.cm3_deal, 'the CM3 that was stored stays');
  assert.deepEqual(R.fill(noPrice, {...later, cost: null}, DC, cm3Calc).row.missing, [], 'nor does a cost that is gone since bring a label back');
  const still = R.fill(noCost, {...later, cost: {...COST, fob: null}}, DC, cm3Calc);
  assert.equal(still.more, false); assert.deepEqual(still.row.missing, ['thiếu cost: FOB']);
  assert.deepEqual(R.fill(noCost, null, DC, cm3Calc), {row: noCost, more: false});
});
test('E03-REQ-09: a deal that runs keeps its average, price and Ads; the cost is the one of now', () => {
  const old = stored(), now = {unitsPerDay: 50, unitsFrom: '2027-01-01', unitsTo: '2027-01-07', adsRate: .3, priceNow: 26};
  const r = work({...now, cost: {...COST, fob: 8}}, {end_date: '2027-01-08'}, old).numbers;
  assert.equal(r.units, Math.round(10 * 4 * 1.1 * 1.25)); assert.deepEqual([r.units_per_day, r.units_from, r.price_now, r.price_source, r.ads_rate], [10, '2026-12-10', 30, 'Buy Box (Keepa)', .07]);
  assert.ok(r.cm3_deal < old.cm3_deal - 1);
  const noPrice = work(now, {}, stored({priceNow: null})).numbers;
  assert.deepEqual([noPrice.price_now, noPrice.units_per_day], [26, 10], 'what was not stored is taken now');
});
test('E03-REQ-08: only the six inputs ask for new numbers', () => {
  assert.equal(R.sameInputs({...DEAL, note: 'x', status: 'Live', reason: 'y', event_id: 3}, stored()), true);
  Object.entries({sku: 'BBB2', type: 'PED', start_date: '2027-01-04', end_date: '2027-01-16', price: 24, funding: 0}).forEach(([f, v]) => assert.equal(R.sameInputs({...DEAL, [f]: v}, stored()), false, f));
});
test('E03-REQ-54, 55: US Pacific days', () => {
  const now = new Date('2027-01-05T09:00:00+07:00');
  assert.equal(R.today(now), '2027-01-04'); assert.equal(R.started(DEAL, R.today(now)), false); assert.equal(R.started(DEAL, '2027-01-05'), true);
  assert.equal(R.loadAt('2027-01-05', now), now); assert.equal(R.loadAt('2027-01-04', now), now);
  ['2027-01-03', '2026-07-01'].forEach(d => assert.equal(R.today(R.loadAt(d, now)), d));
});
test('E03-REQ-10: deals of the same SKU on the same days', () => {
  const coupon = {id: 1, sku: 'AAA1', type: 'Coupon', start_date: '2027-01-05', end_date: '2027-01-10', status: 'New', removed_at: null}, deal = (a, b, more) => ({...DEAL, start_date: '2027-01-' + a, end_date: '2027-01-' + b, ...more});
  const n = (list, d, id = null) => R.overlaps(list, d, id).length;
  assert.deepEqual(R.overlaps([coupon], deal('08', '14'), null), [coupon]); assert.equal(n([coupon], deal('11', '14')), 0); assert.equal(n([coupon], deal('10', '14')), 1); assert.equal(n([coupon], deal('01', '05')), 1); assert.equal(n([coupon], deal('01', '31')), 1);
  [{status: 'Cancelled'}, {status: 'Rejected'}, {removed_at: '2026-12-25'}, {sku: 'BBB2'}].forEach(x => assert.equal(n([{...coupon, ...x}], deal('08', '14')), 0, JSON.stringify(x)));
  assert.equal(n([coupon], deal('08', '14'), 1), 0, 'not with itself'); assert.equal(n([coupon], deal('08', '14', {status: 'Cancelled'})), 0, 'a cancelled deal overlaps with nothing');
});
test('E03-REQ-26: when the latest deal ended', () => {
  const d = (id, end_date, more) => ({id, sku: 'AAA1', end_date, status: 'Completed', removed_at: null, ...more});
  const list = [d(1, '2026-12-01'), d(2, '2026-12-10'), d(3, '2026-12-25'), d(4, '2026-12-20', {status: 'Rejected'}), d(5, '2026-12-21', {removed_at: 'x'}), d(6, '2026-12-22', {sku: 'BBB2'}), d(7, '2026-12-19', {status: 'Cancelled'})];
  assert.equal(R.lastEnd(list, 'AAA1', '2026-12-25', null), '2026-12-10'); assert.equal(R.lastEnd(list, 'AAA1', '2026-12-25', 2), '2026-12-01'); assert.equal(R.lastEnd(list, 'CCC3', '2026-12-25', null), null);
});
test('E03-REQ-22: old and new value of what changed', () => {
  const a = {...stored(), event: null}, b = {...a, price: 24, event: 'NYNU', missing: ['thiếu cost: FOB']};
  assert.deepEqual(R.diff(a, b), [['price', 25, 24], ['event', null, 'NYNU'], ['missing', null, 'thiếu cost: FOB']]);
  assert.ok(R.diff(null, a).some(([f, x, y]) => f === 'price' && x === null && y === 25)); assert.deepEqual(R.diff(a, a), []);
});
test('E03-REQ-13, 14: events', () => {
  const none = {start: '', end: ''}, form = {name: ' NYNU  2027 ', start_date: '2027-01-05', end_date: '2027-01-15', slots: [{start: '2027-01-05', end: '2027-01-08'}, none, {start: '2027-01-15', end: '2027-01-15'}]}, others = [{id: 4, name: 'nynu 2027'}];
  const r = R.readEvent(form, [], null); assert.deepEqual(r.errors, []); assert.equal(r.event.name, 'NYNU 2027'); assert.equal(r.event.slots.length, 2);
  const why = (over, list = [], id = null) => R.readEvent({...form, ...over}, list, id).errors;
  assert.deepEqual(why({}, others), ['Tên event: đã có event "nynu 2027"']); assert.deepEqual(why({}, others, 4), []);
  assert.ok(why({name: ' '})[0].startsWith('Tên event')); assert.ok(why({end_date: '2027-01-04', slots: []})[0].startsWith('Ngày kết thúc: trước'));
  assert.deepEqual(why({slots: [none, {start: '2027-01-14', end: '2027-01-16'}, none]}), ['Khoảng mẫu 2: nằm ngoài ngày của event']); assert.equal(why({slots: [{start: '2027-01-04', end: '2027-01-06'}]}).length, 1);
  assert.equal(why({slots: [{start: '2027-01-08', end: ''}]}).length, 1); assert.equal(why({slots: [{start: '2027-01-08', end: '2027-01-07'}]}).length, 1);
});
