// The uplift formula in the calculator: the units it gives, stored numbers that stay (E08-REQ-14), no units without it (E08-REQ-18), and how it is read and shown.
// On the real calculator (deal-calc.js), rules (deal-rules.js, vm-decide.js), CM3 formula (v3.js) and engine (uplift_engine.mjs). The rules about stored deals use the simple stand-in.
// Run: node --test tests/uplift-formula.test.mjs   (no browser, no network). Every SKU and number here is invented. The database side is in tests/uplift-monthly.test.sql.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DISCOUNT, TYPE, UPLIFT, stand } from './uplift-stand.mjs';
import * as ENGINE from '../supabase/functions/_shared/uplift_engine.mjs';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8'), run = code => (0, eval)(code);
globalThis.window = globalThis;
['js/deal-calc.js', 'js/deal-rules.js', 'js/vm-list.js', 'js/vm-decide.js', 'js/deal-actual.js'].forEach(f => run(source(f)));
const v3 = source('js/v3.js'), from = v3.indexOf('const R_LB'), end = v3.indexOf('\n}', v3.indexOf('function cm3Calc')) + 2, cm3Calc = run(`(() => { ${v3.slice(from, end)} return cm3Calc; })()`);
const {DealCalc: DC, DealRules: R, VmDecide: WD} = globalThis;

const COST = {sku: 'AAA1', lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12};
const FACTS = {uplift: UPLIFT, sku: 'AAA1', channel: 'DI', cost: COST, adsRate: .07, unitsPerDay: 10, unitsFrom: '2026-12-10', unitsTo: '2026-12-24', priceNow: 30, priceSource: 'Buy Box (Keepa)'};
const DEAL = {sku: 'AAA1', type: 'Best Deal', start_date: '2027-01-05', end_date: '2027-01-14', price: 25.5, funding: 1.5};   // 10 days, 15% off
const NEW = stand({...TYPE, 'Best Deal': 1.1, 'VM Deal': 1.5}, {...DISCOUNT, 10: 1.4});
const work = (facts = {}, deal = {}, saved = null) => { const r = R.work({...FACTS, ...facts}, {...DEAL, ...deal}, saved, DC, cm3Calc); assert.ok(r.ok, r.errors); return r.numbers; };
const stored = (facts, deal = {}) => ({...DEAL, ...deal, ...work(facts, deal)});

test('E08-REQ-14: 138 units before, 121 for a new deal after; a deal before its first day is worked out with the formula of now when it is changed', () => {
  assert.equal(work().units, 138); assert.equal(work({uplift: stand({...TYPE, 'Best Deal': 1.1}, DISCOUNT)}).units, 121);
});
test('E08-REQ-14: from the first day on a deal keeps each factor while its type and price stay', () => {
  const old = stored(), of = deal => { const n = work({uplift: NEW, unitsPerDay: 99, priceNow: 50}, deal, old); return [n.uplift_discount, n.uplift_type, n.units]; };
  assert.deepEqual(of({end_date: '2027-01-08', funding: 1}), [1.1, 1.25, 55], 'days and funding');
  assert.deepEqual(of({price: 27}), [1.4, 1.25, 175], 'another price: only the factor of the discount');
  assert.deepEqual(of({type: 'Coupon'}), [1.1, 1.15, 127], 'another type: only the factor of the type');
});
test('E08-REQ-14: numbers that come later rest on the factors stored with the deal', () => {
  const noPrice = stored({priceNow: null}); assert.deepEqual([noPrice.units, noPrice.uplift_type], [null, 1.25]);
  const f = R.fill({...noPrice, version: 1}, {...FACTS, uplift: NEW}, DC, cm3Calc);
  assert.deepEqual([f.row.uplift_type, f.row.uplift_discount, f.row.units], [1.25, 1.4, 175], 'units = the two factors on the row');
  const noCost = stored({cost: null}), g = R.fill({...noCost, version: 1}, {...FACTS, uplift: NEW}, DC, cm3Calc); assert.equal(g.more, true); assert.equal(g.row.units, 138);
});
test('E08-REQ-14: VM deals: a decided one that runs and one of a locked month keep their factors, also when the VM changed the price meanwhile', () => {
  const vm = {type: 'VM Deal'}, numbers = work({}, vm), row = {sku: 'AAA1', price: 25.5, funding: 1.5, start: DEAL.start_date, end: DEAL.end_date, status: 'accepted', numbers, cm3: 1, before: {price: 25.5, funding: 1.5}, decidedStart: DEAL.start_date};
  const look = (r, offer = r, today = '2027-01-08') => { const x = WD.assess({row: r, offer: {price: offer.price, funding: offer.funding}, facts: {...FACTS, uplift: NEW}, lowest: WD.lows([], today), stock: null, deals: [], today}, DC, cm3Calc).numbers; return [x.uplift_discount, x.uplift_type, x.units]; };
  assert.deepEqual(look(row), [1.1, 1.2, numbers.units]); assert.deepEqual(look({...row, end: '2027-01-08'}), [1.1, 1.2, 53]);
  assert.deepEqual(look({...row, end: '2027-01-15'}, undefined, '2027-01-05'), [1.1, 1.2, 145], 'on its first day already'); assert.deepEqual(look({...row, end: '2027-01-15'}, undefined, '2027-01-04'), [1.4, 1.5, 231], 'the day before it is worked out again');
  assert.deepEqual(look({...row, start: '2027-01-09', end: '2027-01-18'}, undefined, '2027-01-06'), [1.1, 1.2, 132], 'moved to later days once it runs');
  assert.deepEqual(look({...row, status: 'returned', price: 27}), [1.4, 1.2, 168], 'sent back, and the VM has another price: its discount is a new one');
  assert.deepEqual(look({...row, final: 'run', price: 27, before: {price: 25.5}, numbers: {...numbers, uplift_discount: 1.1}}), [1.1, 1.2, numbers.units], 'the leader changed the price after the lock: the numbers are those of that price');
  assert.deepEqual(look(row, {price: 27, funding: 1.5}), [1.4, 1.2, 168], 'a price that is tried');
  assert.deepEqual(look({...row, status: 'pending', numbers: null, before: null}, undefined, '2027-01-02'), [1.4, 1.5, 210], 'nobody decided yet: the factors of now');
  const late = WD.withCost({...row, final: 'run', cm3: null}, {...FACTS, uplift: NEW}, DC, cm3Calc); assert.equal(late.units, numbers.units);
});
test('E08-REQ-18: without the formula there are no units and nothing to save; the CM3 without dates needs none', () => {
  const r = R.work({...FACTS, uplift: undefined}, DEAL, null, DC, cm3Calc); assert.deepEqual(r, {ok: false, errors: ['Chưa tải được công thức uplift']});
  const c = DC.compute({...FACTS, uplift: undefined}, {sku: 'AAA1', price: 30, funding: 0, type: 'Coupon', start: null, end: null}, cm3Calc); assert.equal(c.ok, true); assert.equal(c.cm3Normal.toFixed(2), '3.04'); assert.equal(c.units, null);
});
// ---------------- the formula learned from past deals ----------------
const MODEL = {v: 1, start: .3, coef: {off: 2, deal: .2, discount: .1, level: -.1, days: .1, trend: .4, prime: 1, bfcm: .5}, pl: {'Line A': .1}, sku: {AAA1: [.05, 4]}, n: 90, range: [.5, 2]};
const LEARNED = {model: MODEL, engine: ENGINE, prime: [['2027-07-13', '2027-07-16']]}, WITH = {...FACTS, uplift: LEARNED, pl: 'Line A', unitsClean: FACTS.unitsPerDay};
test('formula: the product of the two stored factors is the uplift of the engine, and the units follow from them', () => {
  const r = R.work(WITH, DEAL, null, DC, cm3Calc), n = r.numbers, days = (Date.parse(DEAL.end_date) - Date.parse(DEAL.start_date)) / 864e5 + 1;
  const p = ENGINE.predict(MODEL, {kind: ENGINE.KIND[DEAL.type], off: 1 - DEAL.price / FACTS.priceNow, base: FACTS.unitsPerDay, base60: FACTS.unitsPerDay, days, prime: 0, bfcm: 0, sku: 'AAA1', pl: 'Line A'});
  assert.ok(Math.abs(n.uplift_discount * n.uplift_type - p.uplift) < 5e-4); assert.equal(n.units, Math.round(FACTS.unitsPerDay * days * n.uplift_discount * n.uplift_type + 1e-6));
  assert.deepEqual([r.how.deals, r.how.unitsLow, r.how.unitsHigh], [4, Math.round(n.units * .5), n.units * 2]);
  const before = R.work(FACTS, DEAL, null, DC, cm3Calc); assert.notEqual(before.numbers.units, n.units);
  ['cm3_deal', 'cm3_normal', 'max_funding', 'units_per_day'].forEach(f => assert.equal(n[f], before.numbers[f], f));   // only the units change
});
test('formula: Prime days of an event count, a price at or above the selling price is no discount', () => {
  const at = (more, o = WITH) => R.work(o, {...DEAL, ...more}, null, DC, cm3Calc).numbers;
  assert.ok(at({start_date: '2027-07-13', end_date: '2027-07-16'}).uplift_type / at({start_date: '2027-08-13', end_date: '2027-08-16'}).uplift_type > 2.7);
  assert.equal(at({price: FACTS.priceNow}).uplift_discount, 1); assert.equal(at({price: FACTS.priceNow + 5}).uplift_discount, 1);
  const none = R.work({...WITH, priceNow: null}, DEAL, null, DC, cm3Calc); assert.deepEqual([none.numbers.units, none.numbers.uplift_discount, none.how, none.numbers.uplift_type > 0], [null, null, null, true]);   // the database wants the second factor also without a price
});
test('formula: a stored deal keeps its factors, without dates there is no uplift', () => {
  const saved = {...DEAL, ...R.work(FACTS, DEAL, null, DC, cm3Calc).numbers}, r = R.work(WITH, DEAL, saved, DC, cm3Calc);
  assert.deepEqual([r.numbers.uplift_type, r.numbers.uplift_discount, r.numbers.units, r.how], [saved.uplift_type, saved.uplift_discount, saved.units, null]);
  const c = DC.compute(WITH, {sku: 'AAA1', price: 25, funding: 1, type: 'VM Deal', start: null, end: null}, cm3Calc); assert.deepEqual([c.ok, c.units, c.upliftType, c.upliftDiscount], [true, null, null, null]);
});
test('E08-REQ-18: formula() takes the newest row with the engine and the Prime days, and throws when any part of it cannot be read', async () => {
  const row = {id: 7, model: MODEL, sales_to: '2026-12-26', deals: 90, skus: 20, created_at: 'x'}, asked = [];
  let models = {data: [row], error: null}, events = {data: [{start_date: '2027-07-13', end_date: '2027-07-16'}], error: null}, load = async () => ENGINE;
  const q = (t, v) => { const o = {then: (a, b) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v)).then(a, b)}; ['select', 'order', 'ilike', 'limit'].forEach(k => { o[k] = (...a) => { asked.push([t, k, ...a]); return o; }; }); return o; };
  globalThis.sb = {from: t => { assert.ok(['uplift_models', 'deal_events'].includes(t), t); return q(t, t === 'uplift_models' ? models : events); }};
  const real = DC.importEngine; DC.importEngine = () => load();
  const bad = why => assert.rejects(DC.formula(), e => e.message === 'Chưa tải được công thức uplift' && !!e.cause, why);
  load = async () => { throw new Error('offline'); }; await bad('no engine');
  load = async () => ENGINE; asked.length = 0; const f = await DC.formula();
  assert.deepEqual([f.model, f.about.id, f.about.deals, f.prime], [MODEL, 7, 90, [['2027-07-13', '2027-07-16']]]);
  assert.deepEqual(asked.filter(a => a[0] === 'uplift_models' && a[1] !== 'select'), [['uplift_models', 'order', 'id', {ascending: false}], ['uplift_models', 'limit', 1]]);
  const good = models; for(models of [{data: [], error: null}, {data: [{...row, model: {...MODEL, coef: {}}}], error: null}, {data: null, error: {code: '42P01', message: 'x'}}, new Error('offline')]) await bad();
  models = good; events = {data: null, error: {message: 'x'}}; await bad('no events');
  DC.importEngine = real;
});
test('formula: every deal type of the page has a kind', () => { DC.TYPES.forEach(t => assert.ok(ENGINE.KIND[t], t)); });
test('formula in words: the parts, the range, and why it may be far off', () => {
  const h = R.howText(R.work(WITH, DEAL, null, DC, cm3Calc).how, 10); assert.match(h.range, /^thường từ [\d,]+ đến [\d,]+ unit$/); assert.match(h.parts, /giảm giá ×.* · riêng SKU này ×1\.16 \(4 deal đã chạy\)$/); assert.deepEqual(h.weak, []);
  const w = R.howText(R.work({...WITH, sku: 'NEW'}, {...DEAL, start_date: '2027-07-13', end_date: '2027-07-16'}, null, DC, cm3Calc).how, 1.2); assert.equal(w.weak.length, 3); assert.match(w.parts, /ngày sale lớn ×2\.72.*chưa có deal nào/); assert.equal(R.howText(null, 1), null);
});
