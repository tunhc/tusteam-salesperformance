// The two charts of deal-charts.js. Run: node --test tests/deal-charts.test.mjs
// No browser, no network. Every SKU, ASIN and number here is invented. The ASINs come from the real vm-quote.js, the result of a lock from the real vm-final.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

['js/deal-rules.js', 'js/target-file.js', 'js/vm-list.js', 'js/vm-quote.js', 'js/vm-final.js', 'js/deal-charts.js'].forEach(f => (0, eval)(readFileSync(new URL('../' + f, import.meta.url), 'utf8')));
const {DealCharts: CH, VmQuote: VQ, VmFinal: VF} = globalThis, M = '2026-12';
let id = 0;
const deal = (sku, cm3_normal, cm3_deal, more = {}) => ({deal: {id: ++id, sku, type: 'Coupon', start_date: '2026-12-05', end_date: '2026-12-08', cm3_normal, cm3_deal, missing: [], lane: 'DI', ...more}, channel: more.channel ?? 'DI'});
const lines = html => html.match(/<button type="button" class="ch-deal"[\s\S]*?<\/button>/g) || [], words = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('E07-REQ-53, 54: the two stored numbers of every deal; a loss is said in words', () => {
  const c = CH.cm3([deal('S1', 6, 1.5), deal('S2', 2, -.8)], M), html = CH.cm3Html(c, false), l = lines(html);
  assert.deepEqual(c.deals.map(d => [d.sku, d.cm3_normal, d.cm3_deal]), [['S2', 2, -.8], ['S1', 6, 1.5]]);
  assert.equal(words(l[0]), 'S2 Coupon, 05/12–08/12 $2.00 Lỗ −$0.80'); assert.equal(words(l[1]), 'S1 Coupon, 05/12–08/12 $6.00 $1.50');
  assert.match(l[0], /aria-label="[^"]*lỗ, giảm \$2\.80 mỗi unit"/); assert.match(words(html), /1\/2 deal lỗ/);
  assert.match(html, /<span class="ch-l zero"[^>]*>\$0<\/span>/);
});
test('E07-REQ-54: the axis has $0 and holds every number, whatever the numbers are', () => {
  for(const v of [[6, 1.5, 2, -.8], [3, 4], [-3, -9.5], [0, 0], [.02, -.01], [1200, 5], [7]]){
    const a = CH.axis(v); assert.ok(a.ticks.includes(0), String(v)); assert.ok(a.ticks.length >= 2 && a.ticks.length <= 8, a.ticks.join());
    v.forEach(x => assert.ok(a.at(x) >= -1e-6 && a.at(x) <= 100 + 1e-6, `${x} of ${v}`)); assert.equal(new Set(a.ticks.map(a.label)).size, a.ticks.length);
  }
  const a = CH.axis([6, 1.5, 2, -.8]); assert.deepEqual(a.ticks, [-2, 0, 2, 4, 6]); assert.equal(a.at(0), 25); assert.equal(a.at(6), 100);
});
test('E07-REQ-55: 18 deals, 4 at a loss: 15 lines, the worst first, then all; $0 is no loss', () => {
  const e = [-1, 4, -3, 0, 1, 2, 3, 5, 6, 7, -2, 8, 9, 10, 11, 12, -.5, 13].map((v, i) => deal('S' + i, 20, v)), c = CH.cm3(e, M), html = CH.cm3Html(c, false);
  assert.equal(c.loss, 4); assert.match(words(html), /4\/18 deal lỗ/); assert.match(html, /Xem hết 18 deal/); assert.equal(lines(html).length, 15);
  assert.deepEqual(c.deals.slice(0, 5).map(d => d.cm3_deal), [-3, -2, -1, -.5, 0]); assert.match(words(lines(html)[0]), /Lỗ −\$3\.00/);
  assert.equal(lines(CH.cm3Html(c, true)).length, 18);
  assert.doesNotMatch(CH.cm3Html(CH.cm3(e.slice(0, 15), M), false), /Xem hết/);
});
test('E07-REQ-56, 57: without one of the numbers, or of the SPT channel: not drawn, never $0, and said why', () => {
  const c = CH.cm3([deal('S1', 6, 1.5), deal('S2', null, null, {missing: ['thiếu cost: FOB', 'thiếu giá đang bán']}), deal('S3', 5, null), deal('S4', undefined, undefined, {missing: undefined}), deal('S5', 3, 2, {channel: 'SPT'}), deal('S6', null, null, {channel: 'DI/SPT'}), deal('S7', 3, 2, {lane: 'SPT'})], M);
  assert.deepEqual([c.deals.map(d => d.sku), c.loss, c.spt], [['S1'], 0, 3]);
  assert.deepEqual(c.lacks.map(l => [l.deal.sku, l.why]), [['S2', 'thiếu cost: FOB'], ['S3', 'thiếu CM3 tại giá deal'], ['S4', 'thiếu CM3 thường và CM3 tại giá deal']]);
  const t = words(CH.cm3Html(c, false)); assert.match(t, /0\/1 deal lỗ/); assert.match(t, /3 deal chưa vẽ được vì thiếu số/); assert.match(t, /S2 Coupon, 05\/12–08\/12: thiếu cost: FOB/); assert.match(t, /3 deal SPT không vẽ: CM3 của SPT chưa gồm funding/);
  const none = CH.cm3Html(CH.cm3([deal('S5', 3, 2, {channel: 'SPT'})], M), false); assert.equal(lines(none).length, 0); assert.match(none, /1 deal SPT/);
});
test('E07-REQ-53: only deals that begin in the month', () => {
  const c = CH.cm3([deal('S1', 6, 1, {start_date: '2026-11-28'}), deal('S2', 6, 1, {start_date: '2026-12-31', end_date: '2027-01-03'}), deal('S3', 6, 1, {start_date: '2027-01-01', end_date: '2027-01-02'})], M);
  assert.deepEqual(c.deals.map(d => d.sku), ['S2']); assert.match(CH.cm3Html(CH.cm3([], M), false), /Không có deal nào bắt đầu trong tháng này/);
});
test('with Main PLs the deals of a PL are together, the PL with the lowest CM3 first, each with its picture', () => {
  const c = CH.cm3([['S1', 1, 'PL A'], ['S2', -1, 'PL <B>'], ['S3', 3, 'PL <B>'], ['S4', 2, 'PL A']].map(([sku, v, pl]) => { const e = deal(sku, 9, v); e.deal.pl = pl; return e; }), M), html = CH.cm3Html(c, false, d => `<i data-pic="${d.sku}"></i>`);
  assert.deepEqual([...html.matchAll(/data-pic="(\w+)"/g)].map(m => m[1]), ['S2', 'S3', 'S1', 'S4']);
  assert.match(html, /PL &lt;B&gt;<\/b> <small>2 deal, <span class="dp-bad">1 lỗ/); assert.match(html, /PL A<\/b> <small>2 deal<\/small>/);
});
test('texts of the data are escaped', () => assert.doesNotMatch(CH.cm3Html(CH.cm3([deal('<b>x', 6, 1), deal('<b>y', null, null, {missing: ['thiếu cost: <i>']})], M), false), /<b>x|<b>y|<i>/));

// ---------------- steps ----------------
const SKUS = new Map(Array.from({length: 12}, (_, i) => ['SKU' + (i + 1), {sku: 'SKU' + (i + 1), product_name: 'Example', pic: 'Pic A', main_pl: 'Line'}]));
const row = (i, status, more = {}) => ({asin: 'B0CHTEST' + String(i).padStart(2, '0'), sku: 'SKU' + i, status, price: status === 'waiting' ? null : 25, funding: status === 'waiting' ? null : 3, version: 1, ...more});
const term = list => VQ.term(list, [], new Map(), SKUS), TEN = more => ['waiting', 'waiting', 'pending', 'counter', 'declined', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted'].map((s, i) => row(i + 1, s, (more || {})[i + 1]));
const locked = list => term(list).map(r => ({...r, final: VF.result(r).final})), nums = list => list.map(s => s.n), parts = list => list.map(p => [p.key, p.n]);

test('E07-REQ-59, 60, 62: 10 asked, a month that is not locked', () => {
  const s = CH.steps(term(TEN()), {quoted: true, locked: false});
  assert.deepEqual(nums(s), [10, 8, 5, null]); assert.deepEqual(s.map(x => x.share), [1, .8, .5, null]);
  assert.deepEqual(s.map(x => parts(x.out)), [[], [['waiting', 2]], [['pending', 1], ['counter', 1], ['declined', 1]], []]);
  assert.equal(s[3].wait, 'Chưa khóa kỳ'); assert.equal(CH.worst(s), 'Rơi nhiều nhất trước bước "PIC đồng ý": 3 ASIN');
  const t = words(CH.stepsHtml(s, '')); assert.match(t, /Hỏi VM 10 100%/); assert.match(t, /Có giá VM 8 80%/); assert.match(t, /PIC đồng ý 5 50%/); assert.match(t, /Sẽ chạy Chưa khóa kỳ/); assert.doesNotMatch(t, /\b0\b/);
});
test('E07-REQ-61: a countered ASIN with a Manual PO runs, and is not among those the PIC agreed to', () => {
  const s = CH.steps(locked(TEN({4: {manual_po: true}})), {quoted: true, locked: true});
  assert.deepEqual(nums(s), [10, 8, 5, 6]); assert.deepEqual(parts(s[3].more), [['po', 1]]); assert.deepEqual(s[3].out, []);
  assert.match(words(CH.stepsHtml(s, '')), /Sẽ chạy 6 60% Gồm: 5 PIC đồng ý 1 Manual PO/);
});
test('E07-REQ-60, 61: dropped and run again after the lock; every step adds up', () => {
  const list = locked(TEN({1: {manual_po: true}})).map((r, i) => i === 5 ? {...r, final: 'skip'} : i === 4 ? {...r, final: 'run'} : r), s = CH.steps(list, {quoted: true, locked: true});
  assert.deepEqual(nums(s), [10, 8, 5, 5]); assert.deepEqual(parts(s[3].out), [['dropped', 1]]); assert.deepEqual(parts(s[3].more), [['rerun', 1]]);
  s.slice(1).forEach((x, i) => assert.equal(x.n - x.more.reduce((t, p) => t + p.n, 0) + x.out.reduce((t, p) => t + p.n, 0), s[i].n, x.label));
  assert.match(CH.worst(CH.steps(locked([row(1, 'waiting'), row(2, 'declined'), row(3, 'accepted')]), {quoted: true, locked: true})), /"Có giá VM" và "PIC đồng ý": 1 ASIN/);
});
test('E07-REQ-60: all four groups between a price and the answer of the PIC', () => {
  const s = CH.steps(term([row(1, 'returned'), row(2, 'returned'), row(3, 'pending'), row(4, 'accepted')]), {quoted: true, locked: false});
  assert.deepEqual(parts(s[2].out), [['pending', 1], ['returned', 2]]);
});
test('E07-REQ-62: before the first quote the later steps say so, no 0', () => {
  const asked = VQ.term([], [{sku: 'SKU1', asin: 'B0CHTEST01', name: 'Example', added: false}, {sku: 'SKU2', asin: 'B0CHTEST02', name: 'Example', added: false}], new Map(), SKUS), s = CH.steps(asked, {quoted: false, locked: false});
  assert.deepEqual(nums(s), [2, null, null, null]); assert.deepEqual(s.slice(1).map(x => x.wait), Array(3).fill('Chưa có báo giá')); assert.equal(CH.worst(s), ''); assert.doesNotMatch(words(CH.stepsHtml(s, '')), /\b0\b|undefined|null/);
});
test('E07-REQ-63: the ASINs behind every number are as many as the number', () => {
  const list = locked(TEN({4: {manual_po: true}})), s = CH.steps(list, {quoted: true, locked: true});
  s.flatMap(x => [x, ...x.out, ...x.more]).forEach(p => assert.equal(list.filter(r => CH.inPart(r, p.key)).length, p.n, p.key));
  assert.deepEqual(list.filter(r => CH.inPart(r, 'declined')).map(r => r.sku), ['SKU5']); assert.match(CH.stepsHtml(s, 'declined'), /data-part="declined" aria-pressed="true"/);
  assert.match(CH.stepsHtml(CH.steps([], {quoted: true, locked: true}), ''), /Không có ASIN nào khớp/);
});
