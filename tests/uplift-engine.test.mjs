// The formula behind the expected units of a deal (supabase/functions/_shared/uplift_engine.mjs). Run: node --test tests/uplift-engine.test.mjs
// No network. Every SKU and number here is invented: sales are made with known effects, and the engine has to find them again.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as E from '../supabase/functions/_shared/uplift_engine.mjs';

const FROM = '2025-01-01', D0 = Date.parse(FROM) / 864e5, iso = n => new Date((D0 + n) * 864e5).toISOString().slice(0, 10), at = d => Date.parse(d) / 864e5 - D0;
const near = (a, b, by, text) => assert.ok(Math.abs(a / b - 1) <= by, `${text || ''} ${a} is not within ${by * 100}% of ${b}`);
const blank = (sku, pl, days, base) => ({sku, pl, units: Array(days).fill(base), gmv: Array(days).fill(base * 20), promo: Array(days).fill(0), deal: Array(days).fill(0), coupon: Array(days).fill(0), discount: Array(days).fill(0), price: Array(days).fill(20)});
const put = (s, from, days, {times, off = .1, kind = 'deal'}) => { for(let i = from; i < from + days; i++){ s.units[i] = Math.round(s.units[i] * times * 1000) / 1000; s.gmv[i] = s.units[i] * 20; s.promo[i] = s[kind][i] = s.gmv[i] * .12; s.price[i] = 20 * (1 - off); } return s; };
const history = (skus, days = skus[0].units.length) => ({from: FROM, to: iso(days - 1), days, skus});
// deals whose uplift is exactly 1.5 (best deal ×1.2, VM ×1.3), ×e^(2 × discount), × what the SKU does
const OWN = {S0: 1.3, S1: 1.3, S2: .8};
function made(){
  const skus = Array.from({length: 12}, (_, k) => blank('S' + k, 'Line ' + (k % 3), 700, 10));
  skus.forEach((s, k) => { for(let j = 0; j < 10; j++){ const kind = ['deal', 'coupon', 'discount'][(k + j) % 3], off = [.05, .1, .2, .3][(k + 2 * j) % 4]; put(s, 40 + j * 65 + k, 7, {kind, off, times: 1.5 * {deal: 1.2, coupon: 1, discount: 1.3}[kind] * Math.exp(2 * off) * (OWN[s.sku] || 1)}); } });
  return history(skus);
}

test('episodes: a deal is a run of days with promo over 3% of GMV, one day without it does not end it', () => {
  const s = put(blank('A', 'P', 120, 10), 60, 5, {times: 2, off: .2}); s.promo[62] = s.deal[62] = 0;
  const [d, ...rest] = E.episodes(history([s]));
  assert.equal(rest.length, 0);
  assert.deepEqual([d.sku, d.kind, d.start, d.end, d.days, d.base, d.base60, d.sold, d.on, d.uplift], ['A', 'deal', iso(60), iso(64), 5, 10, 10, 100, 5, 2]);
  near(d.off, .2, 1e-9);
  const small = put(blank('B', 'P', 120, 10), 60, 5, {times: 2}); small.promo = small.promo.map(v => v / 6);   // 2% of GMV
  assert.equal(E.episodes(history([small])).length, 0);
});
test('episodes: left out are deals that still run, one day only, over 30 days, right after another one, on a SKU under 1 unit a day, or without a price', () => {
  const one = (from, days, more = {}, base = 10) => put(blank('A', 'P', 120, base), from, days, {times: 2, ...more});
  const n = s => E.episodes(history([s])).length;
  assert.equal(n(one(115, 5)), 0, 'still running'); assert.equal(n(one(60, 1)), 0, 'one day'); assert.equal(n(one(40, 31)), 0, 'too long'); assert.equal(n(one(60, 5, {}, .5)), 0, 'slow'); assert.equal(n(one(5, 5)), 0, 'nothing before it');
  const gone = one(60, 5); gone.price.fill(0); assert.equal(n(gone), 0, 'no price');
  assert.deepEqual(E.episodes(history([put(one(50, 6), 60, 5, {times: 2})])).map(d => d.start), [iso(50)], 'the second one follows the first');
});
test('sale days: Black Friday to Cyber Monday of any year, Prime Day from the list and from the events', () => {
  assert.deepEqual(E.saleShare('2026-11-26', '2026-11-30'), {prime: 0, bfcm: 1});
  assert.deepEqual(E.saleShare('2027-11-24', '2027-11-25'), {prime: 0, bfcm: .5});   // Thanksgiving 2027 is the 25th
  assert.deepEqual(E.saleShare('2026-06-22', '2026-06-25'), {prime: .75, bfcm: 0});
  assert.equal(E.saleShare('2027-07-10', '2027-07-13').prime, 0);
  assert.equal(E.saleShare('2027-07-10', '2027-07-13', [['2027-07-12', '2027-07-15']]).prime, .5);
});
test('fit: the effects the sales were made with are found again, for a SKU with deals of its own and for one without', () => {
  const deals = E.episodes(made()), m = E.fit(deals), x = {kind: 'deal', off: .2, base: 10, base60: 10, days: 7, prime: 0, bfcm: 0, pl: 'Line 1', sku: 'S4'}, p = o => E.predict(m, {...x, ...o});
  assert.equal(deals.length, 120); assert.ok(E.usable(JSON.parse(JSON.stringify(m))));
  near(p({}).uplift, 1.5 * 1.2 * Math.exp(.4), .08, 'best deal');
  near(p({kind: 'discount'}).uplift / p({kind: 'coupon'}).uplift, 1.3, .06, 'VM against coupon');
  near(p({off: .3}).uplift / p({off: .1}).uplift, Math.exp(.4), .06, 'discount');
  assert.equal(p({off: 0}).discount, 1);
  assert.ok(p({sku: 'S1'}).uplift > p({sku: 'S4'}).uplift * 1.1 && p({sku: 'S1'}).n === 10, 'a SKU that always sells better');
  const none = p({sku: 'new', pl: 'nowhere'}); assert.deepEqual([none.n, none.parts.sku, none.parts.pl], [0, 1, 1]);
  near(p({}).discount * p({}).other, p({}).uplift, 1e-12, 'two factors, one uplift');
});
test('a discount over 40% counts as 40% and says so', () => {
  const m = E.fit(E.episodes(made())), p = off => E.predict(m, {kind: 'deal', off, base: 10, base60: 10, days: 7, prime: 0, bfcm: 0, sku: 'S4', pl: 'Line 1'});
  assert.equal(p(.6).uplift, p(.4).uplift); assert.deepEqual([p(.4).deep, p(.6).deep], [false, true]); assert.ok(p(.4).uplift > p(.3).uplift);
});
test('predict: stays between the limits, whatever is typed', () => {
  const m = E.fit(E.episodes(made())), x = {kind: 'deal', off: .9, base: 0, base60: null, days: 400, prime: 1, bfcm: 1, sku: 'S1', pl: 'Line 1'};
  for(const o of [{}, {off: -1}, {base: 1e6}, {base60: 1e6}]){ const v = E.predict(m, {...x, ...o}).uplift; assert.ok(v >= E.RULE.minUplift && v <= E.RULE.maxUplift, String(v)); }
});
test('backtest: a month is forecast from the deals before it only, and learn() says how the model in use did since', () => {
  const h = made(), deals = E.episodes(h), r = E.learn(h);
  assert.ok(r.scores.all.error < .15 && r.scores.total < .1, JSON.stringify(r.scores));
  assert.equal(r.scores.since, null); assert.equal(r.model.range.length, 2); assert.equal(r.skus, 12);
  // other sales in the last month change nothing in the months before it
  const last = r.scores.months.at(-1).month, other = made(); other.skus.forEach(s => { for(let i = at(last + '-01'); i < s.units.length; i++) if(s.promo[i]) s.units[i] *= 3; });
  assert.deepEqual(E.learn(other).scores.months.slice(0, -1), r.scores.months.slice(0, -1));
  const to = deals[99].end, was = E.fit(deals.slice(0, 80)), s = E.learn(h, {inUse: {model: was, to}}).scores.since;
  assert.equal(s.n, deals.filter(d => d.start > to).length); assert.ok(s.error < .2);
});
test('too few deals: no formula rather than a bad one', () => { const h = made(); h.skus = h.skus.slice(0, 4); assert.throws(() => E.learn(h), /60 needed/); });
test('a formula that comes out clearly worse does not take the place of the one before', () => {
  const of = (error, deals = 100) => ({deals, scores: {all: {error}}}), r = E.learn(made());
  assert.equal(E.refuse(r, null), ''); assert.equal(E.refuse(r, r), ''); assert.equal(E.refuse(of(.45, 71), of(.36)), '', 'a bit worse is how it goes');
  assert.match(E.refuse(of(.5), of(.39)), /error 50%, it was 39%/); assert.match(E.refuse(of(.39, 69), of(.39)), /69 deals, there were 100/);
  assert.match(E.refuse(of(.61), null), /at most 60%/); assert.match(E.refuse(of(.61), of(.6)), /at most 60%/); assert.equal(E.refuse({deals: 100, scores: {since: null}}, null), 'no backtest');
});
test('the same two numbers in the page and in the engine', () => {   // deal-calc.js works out the units on days without promo itself
  const src = readFileSync(new URL('../js/deal-calc.js', import.meta.url), 'utf8').match(/CLEAN = (\d+), PAID = (\.\d+), MIN_CLEAN = (\d+)/);
  assert.deepEqual(src.slice(1).map(Number), [E.RULE.clean, E.RULE.promo, E.RULE.minClean]);
});
