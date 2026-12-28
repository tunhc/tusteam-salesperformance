// Kế hoạch deal: badge, coupon, price and BSR on Amazon (deal-amazon.js). Run: node --test tests/deal-amazon.test.mjs
// No browser, no network. Every SKU, ASIN and number here is invented. The database side is in tests/deal-amazon.test.sql, the job in supabase/functions/sku-alerts/keepa.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

['js/deal-rules.js', 'js/deal-actual.js', 'js/deal-amazon.js'].forEach(f => (0, eval)(readFileSync(new URL('../' + f, import.meta.url), 'utf8')));
const Z = globalThis.DealAmazon, A = globalThis.DealActual, ASIN = 'B0TEST0001';
const day = n => '2027-01-' + String(n).padStart(2, '0');
const DEAL = {id: 1, sku: 'AAA1', type: 'Best Deal', start_date: day(5), end_date: day(14), price: 25, units: 100, cost: 300, status: 'Live', removed_at: null}, deal = over => ({...DEAL, ...over});
// the job reads at 18:17 UTC, 10:17 in US Pacific; Keepa looked at the product 5 hours before
const at = n => day(n) + 'T18:17:00+00:00', BADGE = 'Limited time deal';
const got = (n, {badge = null, type = badge && 'LIMITED_TIME_DEAL', pct = null, usd = null, price = 29, bsr = 4000, keepa = day(n) + 'T13:00:00+00:00', looked = true, when = at(n)} = {}) => [ASIN, when, looked, keepa, price, type, badge, pct, usd, bsr];
const yes = n => got(n, {badge: BADGE, pct: 10}), no = n => got(n), nothing = n => got(n, {keepa: null, price: null, bsr: null});
const view = (over, reads, today = 8, {daily = [], first = at(1)} = {}) => Z.view(deal(over), ASIN, Z.read({first, reads, daily}), day(today));
const label = (...x) => view(...x).label;

test('E07-REQ-70: the example of the ticket, and the label goes when the badge is back', () => {
  assert.equal(label({}, [yes(6), no(7)], 7), ''); assert.equal(label({}, [yes(6), no(7), no(8)]), 'Mất badge');
  assert.equal(label({}, [yes(6), nothing(7), no(8)]), ''); assert.equal(label({}, [yes(6), nothing(7), no(8), no(9)], 9), 'Mất badge');
  assert.equal(label({}, [yes(6), no(7), no(8), yes(9)], 9), ''); assert.equal(label({}, [no(6), yes(7), no(8)]), '');
});
test('E07-REQ-68: badge, no data, no badge, no badge: the label only at the fourth read', () => {
  const reads = [yes(6), nothing(7), no(8), no(9)];
  assert.deepEqual([6, 7, 8, 9].map(n => label({}, reads.slice(0, n - 5), n)), ['', '', '', 'Mất badge']);
});
test('E07-REQ-68: Keepa looked more than 48 hours before the read: no data, of anything', () => {
  const old = (n, h) => got(n, {keepa: new Date(Date.parse(at(n)) - h * 36e5).toISOString()});
  assert.equal(label({}, [old(7, 48), old(8, 48)]), 'Mất badge'); assert.equal(label({}, [old(7, 48), old(8, 48.1)]), '');
  const v = view({}, [yes(7), old(8, 49)]); assert.equal(v.last.day, day(7)); assert.deepEqual([v.days[3].price, v.days[3].badge, v.days[3].coupon, v.days[3].bsr, v.days[3].any], [null, null, null, null, false]);
});
test('E07-REQ-70, 71: the four types, and back', () => {
  for(const [type, name] of [['Best Deal', 'Mất badge'], ['PED', 'Mất badge'], ['Coupon', 'Mất coupon'], ['VPC', 'Mất coupon']]){ assert.equal(label({type}, [yes(6), no(7), no(8)]), name, type); assert.equal(label({type}, [no(6), no(7), yes(8)]), '', type); }
  assert.equal(label({type: 'Coupon'}, [got(7, {badge: BADGE}), got(8, {badge: BADGE})]), 'Mất coupon'); assert.equal(label({type: 'Best Deal'}, [got(7, {pct: 10}), got(8, {usd: 5})]), 'Mất badge');
  assert.equal(label({type: 'Coupon'}, [got(7, {usd: 5}), no(8)]), '');
});
test('E07-REQ-70: only reads after the first day, and only while the deal runs', () => {
  assert.equal(label({}, [no(3), no(4), no(5), no(6)], 6), ''); assert.equal(label({}, [no(5), no(6), no(7)], 7), 'Mất badge');
  assert.equal(label({end_date: day(8)}, [no(7), no(8)], 8), 'Mất badge'); assert.equal(label({end_date: day(8)}, [no(7), no(8), no(9)], 9), '');
});
test('E07-REQ-72: the types without a label show what was read', () => {
  for(const over of [{type: 'Lightning Deal'}, {type: 'Price Discount'}, {type: 'VM Deal', vm: true, final: 'run'}]){ const v = view(over, [no(6), no(7), no(8)]); assert.deepEqual([v.label, v.last.badge, v.last.coupon, v.last.price], ['', '', '', 29], over.type); }
});
test('E07-REQ-69: what the column says', () => {
  const v = view({}, [yes(6), got(8, {badge: BADGE, usd: 5})]); assert.deepEqual([v.last.badge, v.last.coupon, v.last.price, v.last.at], [BADGE, '$5.00', 29, at(8)]);
  assert.equal(view({}, [got(8, {type: 'PRIME_EXCLUSIVE'})]).last.badge, 'Prime exclusive'); assert.equal(view({}, [got(8, {type: 'UNKNOWN'})]).last.badge, 'Có badge');
  assert.equal(view({start_date: day(9)}, [yes(8)]), null); assert.equal(view({status: 'Cancelled'}, [yes(8)]), null);
  assert.equal(view({end_date: day(7)}, [yes(6), got(7, {price: 27}), yes(8)], 12).last.price, 27);   // done: the last read in its days
  const none = view({}, [yes(3)]); assert.deepEqual([none.last, none.none], [null, 'Chưa có số']);
});
test('E07-REQ-74: a read at 01:17 on 08/01 in Vietnam is of 07/01', () => {
  const v = view({}, [got(7, {when: '2027-01-08T01:17:00+07:00', badge: BADGE})]);
  assert.deepEqual(v.days.map(d => [d.date, d.badge, d.any]), [[day(5), null, false], [day(6), null, false], [day(7), BADGE, true], [day(8), null, false]]);
});
test('E07-REQ-74: two reads on one US day: the later one that says something', () => {
  const v = view({}, [got(7, {when: day(7) + 'T16:17:00+00:00', badge: BADGE}), got(7, {when: day(7) + 'T17:17:00+00:00', price: 26}), got(7, {when: day(7) + 'T18:17:00+00:00', keepa: null})]);
  assert.deepEqual([v.days[2].badge, v.days[2].price], ['', 26]);
});
test('E07-REQ-75: BSR of the 15 days before and of the days of the deal, from keepa_daily where the job has none', () => {
  const before = Array.from({length: 15}, (_, i) => [ASIN, new Date(Date.parse(day(5)) - (i + 1) * 864e5).toISOString().slice(0, 10), 31, 8000 + (i % 3) * 1000]);
  const v = view({}, [got(6, {bsr: 3000}), got(7, {bsr: null})], 8, {daily: [...before, [ASIN, '2026-12-20', 31, 1], [ASIN, day(5), 30, 5000], [ASIN, day(6), 30, 9999], [ASIN, day(7), 30, 4000]]});
  assert.deepEqual([v.before, v.during], [{bsr: 9000, days: 15, of: 15}, {bsr: 4000, days: 3, of: 4}]);
  assert.deepEqual(v.days.map(d => d.price), [30, 29, 29, null]);
  const none = view({}, [], 8); assert.deepEqual([none.before.bsr, none.before.days, none.during.bsr], [null, 0, null]);
});
test('E07-REQ-77: the deal began 3 days before the dashboard read badges', () => {
  const old = n => got(n, {looked: false, keepa: null, bsr: null}), v = view({}, [old(5), old(6), old(7), no(8)], 8, {first: at(8)});
  assert.deepEqual(v.days.map(d => [d.unread, d.badge, d.coupon, d.price]), [[true, null, null, 29], [true, null, null, 29], [true, null, null, 29], [false, '', '', 29]]);
  assert.equal(v.label, ''); assert.equal(label({type: 'Coupon'}, [old(5), old(6), old(7), no(8)], 8, {first: at(8)}), '');
  assert.equal(view({}, [], 8, {first: null}).none, 'Chưa đọc badge'); assert.ok(view({}, [], 8, {first: null}).days.every(d => d.unread));
  assert.equal(view({}, [got(6, {looked: false, keepa: null, pct: 15})], 8, {first: null}).days[1].coupon, '15%');
});
test('what is asked: the days and 15 before, not without an ASIN', () => {
  assert.deepEqual(Z.ask([deal(), deal({sku: 'NONE'})], d => d.sku === 'NONE' ? '' : ASIN), [{asin: ASIN, start_date: '2026-12-21', end_date: day(14)}]);
});
test('E07-REQ-76: real NMV is the sum of the days, null while the database does not send it', () => {
  const row = (n, units, nmv) => ['AAA1', day(n), units, units * 25, 0, 0, 0, 0, 0, ...(nmv === undefined ? [] : [nmv])], days = Object.fromEntries([5, 6, 7].map(n => [day(n), false]));
  const sum = rows => A.compute(DEAL, A.read({through: day(7), days, sales: rows}, [DEAL]), day(8));
  const a = sum([row(5, 10, 200.5), row(6, 5, 100), row(7, 4, 80.25)]); assert.deepEqual([a.nmv, a.days.map(d => d.nmv)], [380.75, [200.5, 100, 80.25]]);
  assert.equal(sum([row(5, 10), row(6, 5)]).nmv, null);
});
