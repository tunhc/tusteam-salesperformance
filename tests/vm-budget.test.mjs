// The budget of a product line with the VM deals in it (deal-rules.js) and what is read for it (vm-budget.js), on the real calculator (deal-calc.js) and the
// real CM3 formula (v3.js). Run: node --test tests/vm-budget.test.mjs   (no browser, no network). Every SKU and number here is invented.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPLIFT } from './uplift-stand.mjs';
import { test } from 'node:test';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const run = code => (0, eval)(code);
globalThis.window = globalThis;
globalThis.V2 = {h: {missingSchema: e => e.code === '42P01'}};
['js/deal-calc.js', 'js/deal-rules.js', 'js/vm-budget.js'].forEach(f => run(source(f)));
const v3 = source('js/v3.js'), from = v3.indexOf('const R_LB'), fn = v3.indexOf('function cm3Calc'), end = v3.indexOf('\n}', fn) + 2;
assert.ok(from > 0 && fn > from);
globalThis.V3 = {cm3Calc: run(`(() => { ${v3.slice(from, end)} return cm3Calc; })()`)};
const R = globalThis.DealRules, B = globalThis.VmBudget;

// nothing is spent yet in 05/2027: promo 1,000 and Ads 2,000 are the targets, promo_spent and ads_per_day as given
const TODAY = '2027-04-20', skuOf = d => ({H: {main_pl: 'Line A', channel: 'DI', hidden: true}, S: {main_pl: 'Line A', channel: 'SPT'}, B: {main_pl: 'Line B', channel: 'DI'}}[d.sku] || {main_pl: 'Line A', channel: 'DI'});
const sums = (over = {}, month = '2027-05') => ({month, through: '2027-04-19', months: [], pls: ['Line A', 'Line B'].map(pl => ({pl, ads_target: 2000, promo_target: 1000, ads_spent: 0, promo_spent: 0, ads_per_day: 0, ...over}))});
const vm = (asin, over = {}) => ({month: '2027-05', asin, sku: asin, status: 'accepted', po: false, price: 25, start_date: '2027-05-05', end_date: '2027-05-14', units: 100, cost: 300, ...over});
const lineA = (rows, s = sums()) => R.budget(s, R.vmBudget(rows), skuOf, TODAY).pls.find(p => p.pl === 'Line A');
const counted = p => p.deals.map(x => x.deal.asin).sort().join(), left = p => p.out.map(x => [x.deal.asin, x.why]);

test('E05-REQ-52: which ASINs count, one of each status, without and with a Manual PO', () => {
  const st = ['waiting', 'pending', 'counter', 'accepted', 'declined', 'returned'], none = {units: null, cost: null, price: null};
  const p = lineA(st.flatMap(status => [vm(status, {status, ...(status === 'waiting' ? none : {})}), vm(status + '-po', {status, po: true, ...(status === 'waiting' ? none : {})})]).filter(d => d.asin !== 'declined-po'));   // a Manual PO cannot be declined
  assert.equal(counted(p), 'accepted,accepted-po,counter-po,pending-po,returned-po');
  assert.equal(p.promo.expected, 1500); assert.equal(p.level, 'Vượt promo, còn trong MKT');
  assert.deepEqual(left(p), [['waiting-po', 'chưa có giá VM']]);
});
test('E05-REQ-52: a month that is closed for good: only what runs, as stored then', () => {
  const p = lineA([vm('a', {final: 'run', cost: 200}), vm('b', {final: 'run', status: 'pending', po: true, cost: 50}), vm('c', {final: 'skip', status: 'accepted'}), vm('d', {final: 'skip', po: true}), vm('e', {final: 'wait', po: true, price: null, units: null, cost: null})]);
  assert.equal(counted(p), 'a,b'); assert.equal(p.promo.expected, 250); assert.deepEqual(left(p), [['e', 'chưa có giá VM']]);
});
test('E05-REQ-54: what cannot be counted is counted as missing, in the month it belongs to', () => {
  const rows = [vm('noprice', {status: 'waiting', po: true, price: null, units: null, cost: null}), vm('nodate', {status: 'pending', po: true, start_date: null, end_date: null, units: null, cost: null}), vm('nounits', {units: null, cost: null}), vm('unread', {status: 'pending', po: true, units: null, cost: null, unread: 'không đọc được'}), vm('fine')];
  const p = lineA(rows); assert.deepEqual(left(p), [['noprice', 'chưa có giá VM'], ['nodate', 'chưa có ngày chạy'], ['nounits', 'chưa có unit dự kiến'], ['unread', 'không đọc được']]);
  assert.deepEqual(R.lacking(p), {vc: 0, vm: 4}); assert.equal(p.promo.expected, 300);
  assert.deepEqual(R.lacking(lineA(rows, sums({}, '2027-06'))), {vc: 0, vm: 0}, 'not in another month');
  assert.deepEqual(R.lacking(lineA([vm('H', {units: null, cost: null}), vm('S', {units: null, cost: null})])), {vc: 0, vm: 0}, 'a hidden and an SPT SKU are in no budget');
  const vc = {sku: 'V', status: 'New', start_date: '2027-05-01', end_date: '2027-05-02', units: null, cost: null};
  assert.deepEqual(R.lacking(R.budget(sums(), [vc, ...R.vmBudget(rows)], skuOf, TODAY).pls.find(p => p.pl === 'Line A')), {vc: 1, vm: 4});
});

const VC = {id: 1, sku: 'V', type: 'Best Deal', status: 'New', start_date: '2027-05-01', end_date: '2027-05-03', days: 3, units: 90, cost: 900};
const look = (rows, deal, s = [sums()]) => R.around(s, [VC, ...R.vmBudget(rows)], R.vmBudget([deal])[0], skuOf, TODAY);
test('E05-REQ-51: before and after, the level goes with the funding that is tried', () => {
  const a = look([], vm('x', {cost: 150})), m = a.months[0];   // $100 of promo left, $2,100 of Ads + promo
  assert.deepEqual([m.before.level, m.before.promo.expected, m.after.level, m.after.promo.expected, m.after.promo.diff, m.after.mkt.diff], ['Trong ngân sách', 900, 'Vượt promo, còn trong MKT', 1050, 50, -1950]);
  assert.deepEqual(R.aroundText(a), {text: 'Ngân sách Line A nếu chạy deal này: 05/2027 Vượt promo, còn trong MKT', over: true});
  const less = look([], vm('x', {cost: 80})); assert.deepEqual([less.months[0].after.level, R.aroundText(less).over], ['Trong ngân sách', false]);
  assert.equal(look([], vm('B', {cost: 80})).months[0].before.promo.expected, 0, 'the PL of the ASIN');
});
test('E05-REQ-51: a deal over two months', () => {
  const d = vm('x', {start_date: '2027-05-29', end_date: '2027-06-07', cost: 1000}), a = look([], d, [sums(), sums({promo_target: 500}, '2027-06')]);
  assert.deepEqual(a.months.map(m => [m.month, Math.round(m.after.promo.left - m.before.promo.left), m.after.level]), [['2027-05', 300, 'Vượt promo, còn trong MKT'], ['2027-06', 700, 'Vượt promo, còn trong MKT']]);
  assert.equal(R.aroundText(a).text, 'Ngân sách Line A nếu chạy deal này: 05/2027 Vượt promo, còn trong MKT; 06/2027 Vượt promo, còn trong MKT');
});
test('E05-REQ-53: the deal counts once, accepted or with a Manual PO; another ASIN of the SKU stays', () => {
  for(const row of [vm('x'), vm('x', {status: 'pending', po: true}), vm('x', {status: 'returned', po: true})]){
    const m = look([row, vm('y', {sku: 'x', cost: 10}), vm('x', {month: '2027-04', start_date: '2027-05-20', end_date: '2027-05-21', cost: 7})], vm('x', {cost: 250})).months[0];
    assert.deepEqual([m.before.promo.expected, m.after.promo.expected], [917, 1167], row.status);
  }
});
test('a deal that cannot be counted leaves the budget as it is and says so; a hidden SKU has none', () => {
  const a = look([], vm('x', {units: null, cost: null})); assert.equal(a.months[0].after.promo.expected, 900);
  assert.deepEqual(R.aroundText(a), {text: 'Ngân sách Line A nếu chạy deal này: 05/2027 Trong ngân sách (chưa gồm deal này: chưa có unit dự kiến)', over: false});
  assert.equal(look([], vm('H')), null); assert.equal(look([], vm('S')), null); assert.match(R.aroundText(null).text, /SKU đang ẩn/);
});

// ---------------- vm-budget.js ----------------
const COST = {sku: 'AAA1', lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12};
const FACTS = {uplift: UPLIFT, sku: 'AAA1', channel: 'DI', cost: COST, adsRate: .07, unitsPerDay: 10, unitsFrom: '2027-04-05', unitsTo: '2027-04-19', priceNow: 30, priceSource: 'Buy Box (Keepa)'};
const soon = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), MONTH = soon(5).slice(0, 8) + '01';
const db = (tables, fail) => { globalThis.sb = {from: t => { const q = {t}; ['select', 'or', 'in', 'not', 'is', 'order'].forEach(f => { q[f] = () => q; }); return q; }}; globalThis.fetchAllRows = async make => { const {t} = make(); if(fail) throw fail; return tables[t] || []; }; };
const DC = (facts, seen = []) => ({...globalThis.DealCalc, load: async sku => { seen.push(sku); if(facts instanceof Error) throw facts; return {...FACTS, ...facts}; }});
const raw = (asin, over) => ({month: MONTH, asin, sku: asin, status: 'pending', manual_po: true, price: 25, funding: 2, start_date: null, end_date: null, units: null, total_funding: null, ...over});
test('E05-REQ-52: an accepted ASIN as stored; a Manual PO at the latest price of the VM, on the dates of the list', async () => {
  B.forget(); db({vm_deal_asins: [raw('acc', {status: 'accepted', manual_po: null, start_date: soon(5), end_date: soon(6), units: 11, total_funding: 33}), raw('po', {status: 'counter', start_date: soon(1), end_date: soon(1), units: 999, total_funding: 9999}), raw('nodate')], vm_list_items: [{month: MONTH, sku: 'po', start_date: soon(5), end_date: soon(14)}]});
  const seen = [], [acc, po, nodate] = await B.vm(DC({}, seen));
  assert.deepEqual([acc.units, acc.cost, acc.why, acc.month], [11, 33, '', MONTH.slice(0, 7)]);
  assert.deepEqual([po.start_date, po.units, po.cost], [soon(5), 132, 264]);   // 10 a day × 10 days × 1.1 for 17% off × 1.2 for a VM deal
  assert.equal(nodate.why, 'chưa có ngày chạy'); assert.deepEqual(seen, ['po'], 'only what is needed is read');
});
test('E05-REQ-52, a locked month: what runs counts as the lock stored it, also a Manual PO nobody accepted; the rest does not count', async () => {
  B.forget(); const on = {start_date: soon(5), end_date: soon(6)}; db({vm_deal_asins: [raw('acc', {status: 'accepted', final: 'run', ...on, units: 11, total_funding: 33}), raw('po', {status: 'counter', final: 'run', ...on, units: 7, total_funding: 14}), raw('skip', {final: 'skip'}), raw('wait', {status: 'waiting', final: 'wait', price: null, funding: null})], vm_list_items: ['po', 'skip', 'wait'].map(sku => ({month: MONTH, sku, start_date: soon(8), end_date: soon(9)}))});
  const seen = [], list = await B.vm(DC({}, seen)), of = sku => list.find(d => d.sku === sku); assert.deepEqual(['acc', 'po'].map(k => [of(k).units, of(k).cost, of(k).start_date, of(k).why]), [[11, 33, soon(5), ''], [7, 14, soon(5), '']]);
  assert.ok(!of('skip')); assert.equal(of('wait').why, 'chưa có giá VM'); assert.deepEqual(seen, [], 'nothing is worked out again');
});
test('dates about to be saved, a read that fails, tables that are not there', async () => {
  B.forget(); db({vm_deal_asins: [raw('po')], vm_list_items: []});
  const [d] = await B.vm(DC({}), {month: MONTH, skus: new Set(['po']), start: soon(5), end: soon(5)}); assert.deepEqual([d.start_date, d.why], [soon(5), '']);
  B.forget(); db({vm_deal_asins: [raw('po')], vm_list_items: [{month: MONTH, sku: 'po', start_date: soon(5), end_date: soon(5)}]});
  const err = console.error; console.error = () => {};
  try { assert.equal((await B.vm(DC(new Error('x'))))[0].why, 'chưa đọc được số bán để tính unit'); } finally { console.error = err; }
  db({}, {code: '42P01'}); assert.deepEqual(await B.vm(DC({})), []);
  db({}, new Error('down')); await assert.rejects(B.vm(DC({})));
});
