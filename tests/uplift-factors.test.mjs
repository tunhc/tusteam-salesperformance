// The uplift factors out of the database: the same units as before (E08-REQ-09), stored factors that stay (E08-REQ-14), no units without factors (E08-REQ-18) and the
// rules of the page that changes them (deal-factors.js). On the real calculator (deal-calc.js), rules (deal-rules.js, vm-decide.js) and CM3 formula (v3.js).
// Run: node --test tests/uplift-factors.test.mjs   (no browser, no network). Every SKU and number here is invented. The database side is in tests/uplift-factors.test.sql.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { UPLIFT } from './uplift-start.mjs';
import * as ENGINE from '../supabase/functions/_shared/uplift_engine.mjs';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8'), run = code => (0, eval)(code);
globalThis.window = globalThis;
['deal-calc.js', 'deal-rules.js', 'vm-list.js', 'vm-decide.js', 'deal-actual.js', 'deal-forecast.js', 'deal-factors.js'].forEach(f => run(source(f)));
const v3 = source('v3.js'), from = v3.indexOf('const R_LB'), end = v3.indexOf('\n}', v3.indexOf('function cm3Calc')) + 2, cm3Calc = run(`(() => { ${v3.slice(from, end)} return cm3Calc; })()`);
const {DealCalc: DC, DealRules: R, VmDecide: WD, DealFactors: DF} = globalThis;

const COST = {sku: 'AAA1', lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12};
const FACTS = {uplift: UPLIFT, sku: 'AAA1', channel: 'DI', cost: COST, adsRate: .07, unitsPerDay: 10, unitsFrom: '2026-12-10', unitsTo: '2026-12-24', priceNow: 30, priceSource: 'Buy Box (Keepa)'};
const DEAL = {sku: 'AAA1', type: 'Best Deal', start_date: '2027-01-05', end_date: '2027-01-14', price: 25.5, funding: 1.5};   // 10 days, 15% off
const NEW = {id: 2, type: {...UPLIFT.type, 'Best Deal': 1.1, 'VM Deal': 1.5}, discount: {...UPLIFT.discount, 10: 1.4}};
const work = (facts = {}, deal = {}, saved = null) => { const r = R.work({...FACTS, ...facts}, {...DEAL, ...deal}, saved, DC, cm3Calc); assert.ok(r.ok, r.errors); return r.numbers; };
const stored = (facts, deal = {}) => ({...DEAL, ...deal, ...work(facts, deal)});

test('E08-REQ-09: 49 deals of every type and discount step are exactly what the code with its own factors gave (uplift-before.json, made with it)', () => {
  const before = JSON.parse(source('tests/uplift-before.json'));
  assert.equal(before.length, 49); assert.equal(new Set(before.map(b => b[0])).size, 7); assert.deepEqual([...new Set(before.map(b => b[4]))].sort(), [1, 1.05, 1.1, 1.3, 1.5, 2.5]);
  before.forEach(b => { const [type, price, unitsPerDay, end_date] = b, m = R.money({...DEAL, type, price, end_date, ...work({unitsPerDay}, {type, price, end_date})});
    assert.deepEqual([type, price, unitsPerDay, end_date, m.uplift_discount, m.uplift_type, m.units, m.gmv, m.cost, m.cm3_deal, m.cm3_normal, m.max_funding], b); });
});
test('E08-REQ-09: no factor is left in the code', () => {
  const code = source('deal-calc.js'); [/1\.05/, /1\.15/, /1\.25/, /2\.5\b/].forEach(x => assert.doesNotMatch(code.replace(/^\s*\/\/.*$/gm, '').replace(/\/\/.*$/gm, ''), x));
});
test('E08-REQ-14: 138 units before, 121 for a new deal after; a deal before its first day takes the new factor when it is changed', () => {
  assert.equal(work().units, 138); assert.equal(work({uplift: {...UPLIFT, type: NEW.type}}).units, 121);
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
test('E08-REQ-18: without factors there are no units and nothing to save; the CM3 without dates needs none', () => {
  const r = R.work({...FACTS, uplift: undefined}, DEAL, null, DC, cm3Calc); assert.deepEqual(r, {ok: false, errors: ['Chưa tải được hệ số uplift']});
  const c = DC.compute({...FACTS, uplift: undefined}, {sku: 'AAA1', price: 30, funding: 0, type: 'Coupon', start: null, end: null}, cm3Calc); assert.equal(c.ok, true); assert.equal(c.cm3Normal.toFixed(2), '3.04'); assert.equal(c.units, null);
});
test('E08-REQ-18: factors() takes the newest set, and throws rather than guess', async () => {
  let reply; const asked = [];
  globalThis.sb = {from: t => { const q = {select: c => { asked.push(t, c); return q; }, order: (c, o) => { asked.push(c, o.ascending); return q; }, limit: async () => { if(reply instanceof Error) throw reply; return reply; }}; return q; }};
  reply = {data: [NEW], error: null}; assert.deepEqual(await DC.factors(), {...NEW, modelId: null}); assert.deepEqual(asked, ['uplift_factor_sets', 'id,type,discount,model_id', 'id', false]);
  reply = {data: [{...NEW, type: Object.fromEntries(Object.entries(NEW.type).reverse())}], error: null}; assert.deepEqual(Object.keys((await DC.factors()).type), DC.TYPES, 'the database has its own order');
  const {VPC, ...lacks} = UPLIFT.type;
  for(const bad of [{data: null, error: {code: '42P01', message: 'x'}}, new Error('offline'), {data: [], error: null}, {data: [{...UPLIFT, type: lacks}], error: null}, {data: [{...UPLIFT, discount: {...UPLIFT.discount, 20: '1.3'}}], error: null}, {data: [{id: 1, type: null, discount: null}], error: null}]){
    reply = bad; await assert.rejects(DC.factors(), e => e.message === 'Chưa tải được hệ số uplift' && !!e.cause); }
});
test('E08-REQ-16: a factor as typed', () => {
  assert.deepEqual(['1.1', ' 1,1 ', '0.5', '5', '1.10', '1.100', '.75', '3.'].map(t => DF.parse(t).value), [1.1, 1.1, .5, 5, 1.1, 1.1, .75, 3]);
  [['0.4', /0.5 đến 5/], ['0.49', /0.5 đến 5/], ['5.1', /0.5 đến 5/], ['-1', /0.5 đến 5/], ['1.234', /2 số lẻ/], ['', /chưa có số/], ['abc', /phải là số/], ['1e0', /phải là số/], ['1.1x', /phải là số/], ['1 1', /phải là số/], ['1,000.5', /phải là số/]].forEach(([t, why]) => assert.match(DF.parse(t).error || 'none', why, t));
});
test('E08-REQ-10, 16: one table as typed: every line goes along, errors by line, a deeper discount with a lower factor is only a warning', () => {
  const typed = {...UPLIFT.type, 'Lightning Deal': '1,4'}, r = DF.review('type', UPLIFT.type, typed);
  assert.deepEqual([r.errors, r.changes, r.warnings], [[], [['Lightning Deal', 1.5, 1.4]], []]); assert.deepEqual(r.factors, {...UPLIFT.type, 'Lightning Deal': 1.4});
  assert.deepEqual(DF.review('type', UPLIFT.type, {...UPLIFT.type}).changes, []);
  assert.deepEqual(DF.review('type', UPLIFT.type, {...typed, VPC: '9'}).errors, [{key: 'VPC', text: 'VPC: phải từ 0.5 đến 5'}]);
  const low = DF.review('discount', UPLIFT.discount, {...UPLIFT.discount, 30: '1.2'}); assert.deepEqual(low.errors, []); assert.equal(low.warnings.length, 1); assert.match(low.warnings[0], /30% đến dưới 40%.*×1\.20.*20% đến dưới 30%.*×1\.30/);
  assert.deepEqual(DF.review('discount', UPLIFT.discount, {...UPLIFT.discount, 20: '1.5'}).warnings, [], 'the same is fine');
});
// deals behind the suggestions, as DealForecast.choose().use gives them: 10 units a day before, 10 days
const past = (type, off, uplift, start = '2026-10-01', over = {}) => ({deal: {id: type + start + uplift, sku: 'AAA1', type, start_date: start, end_date: start.slice(0, 8) + '20'}, off, uplift, before: 10, days: 10, ...over});
test('E08-REQ-11: the error of the finished deals with the factors in use and with the new ones, and one of them before and after', () => {
  const to = v => ({...UPLIFT, type: {...UPLIFT.type, 'Best Deal': v}}), use = [past('Best Deal', .15, 1.21), past('Best Deal', .15, 1.1, '2026-12-05'), past('Coupon', .15, 1.265, '2026-12-08'), past('Best Deal', null, 9)];
  const good = DF.preview(UPLIFT, to(1.1), use, DC);   // in use 138, 138, 127 (rounded); real 121, 110, 126 or 127
  assert.deepEqual([good.n, good.moved, good.before.expected, good.after.expected, good.worse], [3, 2, 403, 369, false]); assert.ok(good.after.error < good.before.error);
  assert.deepEqual([good.example.deal.start_date, good.example.was, good.example.now, good.example.real], ['2026-12-05', 138, 121, 110], 'the latest deal the change is about');
  assert.equal(DF.preview(UPLIFT, to(2), use, DC).worse, true);
  const none = DF.preview(UPLIFT, {...UPLIFT, type: {...UPLIFT.type, PED: 3}}, use, DC); assert.deepEqual([none.moved, none.worse, none.example], [0, false, null]);
  const off = DF.preview(UPLIFT, {...UPLIFT, discount: {...UPLIFT.discount, 10: 1.5}}, [...use, past('Best Deal', 0, 1.25)], DC); assert.deepEqual([off.n, off.moved], [4, 3], 'a deal without a discount keeps × 1');
  assert.deepEqual(DF.preview(UPLIFT, to(2), [], DC).n, 0);
  assert.deepEqual(DF.sample(UPLIFT, to(1.1), DC), {type: 'Best Deal', off: 15, was: 138, now: 121}); assert.deepEqual(DF.sample(UPLIFT, {...UPLIFT, discount: {...UPLIFT.discount, 30: 2}}, DC), {type: 'Best Deal', off: 35, was: 188, now: 250});
});
test('E08-REQ-12, 13: the suggested factors where there are enough deals, the others as they are; the other table is worked out again with the new ones', () => {
  const FC = globalThis.DealForecast, use = [1, 2, 3, 4, 5].map(i => past('Best Deal', .15, 1.1, `2026-10-0${i}`)), s = FC.suggest(UPLIFT, use, DC), f = DF.filled('type', UPLIFT.type, s.type);
  assert.deepEqual(f, {...Object.fromEntries(Object.entries(UPLIFT.type).map(([k, v]) => [k, String(v)])), 'Best Deal': '1'}); assert.equal(DF.filled('discount', UPLIFT.discount, s.discount)[10], '0.9');
  const r = DF.review('type', UPLIFT.type, f), again = FC.suggest({...UPLIFT, type: r.factors}, use, DC); assert.deepEqual(r.changes, [['Best Deal', 1.25, 1]]);
  assert.equal(DF.filled('discount', UPLIFT.discount, again.discount)[10], '1.1', 'the difference is gone, it is not put right twice');
});
test('E08-REQ-15: the history: what each change replaced, newest first; an old set used again can change both tables', () => {
  const start = {...UPLIFT, changed: 'start'}, a = {...start, id: 2, changed: 'type', type: {...start.type, VPC: 2}}, b = {...a, id: 3, changed: 'discount', discount: {...a.discount, 40: 3}}, c = {...start, id: 4, changed: 'restore', restored_id: 1};
  assert.deepEqual(DF.history([start, a, b, c]).map(h => [h.set.id, h.first, h.tables]), [[4, false, [['type', [['VPC', 2, 1.15]]], ['discount', [['40', 3, 2.5]]]]], [3, false, [['discount', [['40', 2.5, 3]]]]], [2, false, [['type', [['VPC', 1.15, 2]]]]], [1, true, []]]);
  assert.equal(DF.same(c, start), true); assert.equal(DF.same(c, b), false);
});
test('the lines of the page are those of the calculator', () => {
  assert.deepEqual(DF.ORDER.type, DC.TYPES); assert.deepEqual(DF.ORDER.discount, DC.DISCOUNTS);
});

// ---------------- the formula learned from past deals ----------------
const MODEL = {v: 1, start: .3, coef: {off: 2, deal: .2, discount: .1, level: -.1, days: .1, trend: .4, prime: 1, bfcm: .5}, pl: {'Line A': .1}, sku: {AAA1: [.05, 4]}, n: 90, range: [.5, 2]};
const LEARNED = {...UPLIFT, modelId: 7, model: MODEL, engine: ENGINE, prime: [['2027-07-13', '2027-07-16']]}, WITH = {...FACTS, uplift: LEARNED, pl: 'Line A', unitsClean: FACTS.unitsPerDay};
test('formula: the product of the two stored factors is the uplift of the engine, and the units follow from them', () => {
  const r = R.work(WITH, DEAL, null, DC, cm3Calc), n = r.numbers, days = (Date.parse(DEAL.end_date) - Date.parse(DEAL.start_date)) / 864e5 + 1;
  const p = ENGINE.predict(MODEL, {kind: ENGINE.KIND[DEAL.type], off: 1 - DEAL.price / FACTS.priceNow, base: FACTS.unitsPerDay, base60: FACTS.unitsPerDay, days, prime: 0, bfcm: 0, sku: 'AAA1', pl: 'Line A'});
  assert.ok(Math.abs(n.uplift_discount * n.uplift_type - p.uplift) < 5e-4); assert.equal(n.units, Math.round(FACTS.unitsPerDay * days * n.uplift_discount * n.uplift_type + 1e-6));
  assert.deepEqual([r.how.deals, r.how.unitsLow, r.how.unitsHigh], [4, Math.round(n.units * .5), n.units * 2]);
  const before = R.work(FACTS, DEAL, null, DC, cm3Calc); assert.equal(before.how, null); assert.notEqual(before.numbers.units, n.units);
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
test('formula: factors() brings the model with it, and throws when any part of it cannot be read', async () => {
  let models = {data: [{id: 7, model: MODEL, sales_to: '2026-12-26', deals: 90, skus: 20, created_at: 'x'}], error: null}, events = {data: [{start_date: '2027-07-13', end_date: '2027-07-16'}], error: null}, load = async () => ENGINE;
  const q = v => { const o = {select: () => o, eq: () => o, order: () => o, ilike: () => o, limit: () => o, then: (a, b) => Promise.resolve(v).then(a, b)}; return o; };
  globalThis.sb = {from: t => q(t === 'uplift_models' ? models : t === 'deal_events' ? events : {data: [{...UPLIFT, model_id: 7}], error: null})};
  const real = DC.importEngine; DC.importEngine = () => load();
  const bad = () => assert.rejects(DC.factors(), e => e.message === DC.NO_FACTORS && !!e.cause);
  load = async () => { throw new Error('offline'); }; await bad();
  load = async () => ENGINE; const f = await DC.factors(); assert.deepEqual([f.modelId, f.model, f.prime, f.about.deals], [7, MODEL, [['2027-07-13', '2027-07-16']], 90]);
  const good = models; for(models of [{data: [], error: null}, {data: [{id: 7, model: {...MODEL, coef: {}}}], error: null}, {data: null, error: {message: 'x'}}]) await bad();
  models = good; events = {data: null, error: {message: 'x'}}; await bad();
  DC.importEngine = real;
});
test('formula in words: the parts, the range, and why it may be far off', () => {
  const h = R.howText(R.work(WITH, DEAL, null, DC, cm3Calc).how, 10); assert.match(h.range, /^thường từ [\d,]+ đến [\d,]+ unit$/); assert.match(h.parts, /giảm giá ×.* · riêng SKU này ×1\.16 \(4 deal đã chạy\)$/); assert.deepEqual(h.weak, []);
  const w = R.howText(R.work({...WITH, sku: 'NEW'}, {...DEAL, start_date: '2027-07-13', end_date: '2027-07-16'}, null, DC, cm3Calc).how, 1.2); assert.equal(w.weak.length, 3); assert.match(w.parts, /ngày sale lớn ×2\.72.*chưa có deal nào/); assert.equal(R.howText(null, 1), null);
});
test('history: a formula in use counts as a change, also with the same two tables', () => {
  assert.ok(DF.same({...UPLIFT, modelId: null}, {...UPLIFT, model_id: null}) && !DF.same({...UPLIFT, modelId: null}, {...UPLIFT, model_id: 7}) && DF.same({...UPLIFT, modelId: 7}, {...UPLIFT, model_id: 7}));
  const parts = Object.fromEntries(DF.partsOf(MODEL).map(x => [x[0], x[1]])); assert.ok(Math.abs(parts['Giảm 20%'] - Math.exp(.4)) < 1e-9 && parts['Best Deal, chưa giảm giá'] > parts['Coupon, chưa giảm giá']);
});
