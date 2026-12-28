// The filter boxes of Kế hoạch deal (filter-pick.js): the words and the search. Run: node --test tests/filter-pick.test.mjs   (no browser). The names are invented.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

globalThis.window = globalThis;
globalThis.V2 = {h: {esc: v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')}};
(0, eval)(readFileSync(new URL('../js/filter-pick.js', import.meta.url), 'utf8'));
const FP = globalThis.FilterPick;

test('picking and taking off a value', () => {
  assert.deepEqual(FP.toggle([], 'A'), ['A']); assert.deepEqual(FP.toggle(['A'], 'B'), ['A', 'B']); assert.deepEqual(FP.toggle(['A', 'B'], 'A'), ['B']);
});
test('the picked values in words', () => {
  assert.equal(FP.names([]), ''); assert.equal(FP.names(['A', 'B', 'C']), 'A, B, C'); assert.equal(FP.names(['A', 'B', 'C', 'D']), 'A, B và 2 mục khác');
});
test('the search needs no accents, and the words in any order', () => {
  assert.ok(FP.matches('Đặng Thị Bưởi', 'dang')); assert.ok(FP.matches('Đặng Thị Bưởi', ' buoi DANG ')); assert.ok(FP.matches('Đặng Thị Bưởi', '')); assert.ok(!FP.matches('Đặng Thị Bưởi', 'cam'));
});
test('the picked months: in order, a year said once', () => {
  assert.equal(FP.months(['2036-12']), '12/2036'); assert.equal(FP.months(['2036-12', '2036-11']), '11, 12/2036'); assert.equal(FP.months(['2037-03', '2036-11', '2036-12']), '11, 12/2036, 03/2037');
  assert.equal(FP.months(['2036-08', '2036-09', '2036-10', '2036-12']), '4 tháng');
});
