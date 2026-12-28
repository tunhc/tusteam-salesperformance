// A VM deal after the lock of its month: once in the plan, once on the calendar, once in the budget (deal-rules.js, vm-budget.js, deal-calendar.js, vm-final.js), and the rules
// of a change by the leader (vm-decide.js), on the real calculator and CM3 formula. Run: node --test tests/vm-locked.test.mjs   (no browser, no network). Everything here is invented.
// The database side is in tests/vm-locked.test.sql.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPLIFT } from './uplift-stand.mjs';
import { test } from 'node:test';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const run = code => (0, eval)(code);
globalThis.window = globalThis;
globalThis.V2 = {h: {missingSchema: e => e.code === '42P01'}};
['js/deal-calc.js', 'js/deal-rules.js', 'js/deal-calendar.js', 'js/vm-list.js', 'js/vm-quote.js', 'js/vm-decide.js', 'js/vm-final.js', 'js/vm-budget.js'].forEach(f => run(source(f)));
const v3 = source('js/v3.js'), from = v3.indexOf('const R_LB'), fn = v3.indexOf('function cm3Calc'), end = v3.indexOf('\n}', fn) + 2;
globalThis.V3 = {cm3Calc: run(`(() => { ${v3.slice(from, end)} return cm3Calc; })()`)};
const {DealRules: R, DealCalc: DC, DealCalendar: C, VmQuote: VQ, VmDecide: WD, VmFinal: VF, VmBudget: B} = globalThis;

const MONTH = '2039-05-01', TODAY = '2039-04-20', SKUS = new Map('abcdefgh'.split('').map(k => [k, {sku: k, asin: 'B0' + k, product_name: 'Example ' + k, pic: 'Pic', main_pl: k < 'e' ? 'Line A' : 'Line B', channel: 'DI'}])), skuOf = d => SKUS.get(d.sku) || {};
const NUMS = {units_per_day: 10, units_from: '2039-04-01', units_to: '2039-04-15', price_now: 30, price_source: 'Buy Box (Keepa)', ads_rate: .07, lane: 'DI', normal_price: 30, cm3_normal: 3, cm3_deal: 1, max_funding: 4, uplift_discount: 1.1, uplift_type: 1.2, units: 100, missing: []};
const raw = (sku, more = {}) => ({month: MONTH, asin: 'B0' + sku, sku, status: 'accepted', final: null, manual_po: null, price: 25, funding: 3, price_round: 1, version: 2, start_date: '2039-05-05', end_date: '2039-05-08', numbers: NUMS, cm3: 1, units: 100, total_funding: 300, gmv: 2500, ...more});
// a table that knows the filter of the page: only the rows it asks for come back
const says = (r, or) => !or || or.split(',').some(c => { const [f, op, v] = c.split('.'); return op === 'eq' ? r[f] === v : String(r[f]) === v; });
const db = tables => { globalThis.sb = {from: t => { const q = {t}; ['select', 'in', 'not', 'is', 'order'].forEach(f => { q[f] = () => q; }); q.or = x => { q.f = x; return q; }; return q; }}; globalThis.fetchAllRows = async make => { const q = make(); return (tables[q.t] || []).filter(r => says(r, q.f)); }; };
const sums = {month: '2039-05', through: '2039-04-19', months: [], pls: ['Line A', 'Line B'].map(pl => ({pl, ads_target: 2000, promo_target: 400, ads_spent: 0, promo_spent: 0, ads_per_day: 0}))};
const level = list => R.budget(sums, list, skuOf, TODAY).pls.map(p => [p.pl, p.promo.expected, p.level, p.deals.map(x => x.deal.sku).join(), R.waits(p)]);
const term = rows => rows.map(d => ({...VQ.term([d], [], new Map(), SKUS)[0], month: d.month})), planRows = rows => term(rows.filter(d => d.final === 'run')).map(t => R.vmRow(t));
const calendar = async rows => { db({vm_deal_asins: rows}); const list = (await B.vm(DC)).filter(R.vmShown).map(d => ({deal: {...d, id: R.vmId(d.month, d.asin)}, vm: true, sku: d.sku, pl: skuOf(d).main_pl, a: null, r: null})); return C.rows(list, '2039-05', TODAY).flatMap(p => p.items.map(i => i.deal.id)).sort(); };

// a and e accepted, b a Manual PO nobody accepted, c declined, d a Manual PO without a price
const facts = {uplift: UPLIFT, channel: 'DI', cost: {lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12}, adsRate: .07, unitsPerDay: 10, unitsFrom: '2039-04-01', unitsTo: '2039-04-15', priceNow: 30, priceSource: 'Buy Box (Keepa)'};
const BEFORE = [raw('a'), raw('e'), raw('b', {status: 'pending', manual_po: true, start_date: null, end_date: null, numbers: null, cm3: null, units: null, total_funding: null}), raw('c', {status: 'declined'}), raw('d', {status: 'waiting', manual_po: true, price: null, funding: null, start_date: null, end_date: null, numbers: null, cm3: null, units: null, total_funding: null})];
const ITEMS = ['a', 'b', 'c', 'e'].map(sku => ({month: MONTH, sku, start_date: '2039-05-05', end_date: '2039-05-08'}));
const row = (r, over = {}) => ({...VQ.term([r], [], new Map(ITEMS.map(i => [i.sku, i])), SKUS)[0], ...over});

test('E06-REQ-23, 24: the budget is the same right before the lock, in its step and right after it', async () => {
  const load = {...DC, load: async () => facts}, ofB = DC.compute(facts, {sku: 'b', type: 'VM Deal', price: 25, funding: 3, start: '2039-05-05', end: '2039-05-08'}, V3.cm3Calc);
  db({vm_deal_asins: BEFORE, vm_list_items: ITEMS}); B.forget(); const money = await B.vm(load), before = level(money).map(x => x.slice(0, 4));
  assert.deepEqual(before, [['Line A', 300 + ofB.units * 3, 'Vượt promo, còn trong MKT', 'a,b', 0].slice(0, 4), ['Line B', 300, 'Trong ngân sách', 'e']]);
  const p = VF.plan(BEFORE.map(r => row(r)), [], TODAY), now = new Map([['B0b', {numbers: {...NUMS, units: ofB.units}}]]), step = VF.budgets(p, {sums: [sums], deals: money}, MONTH, now, skuOf);
  assert.deepEqual(VF.lockMonths(p), ['2039-05']); assert.deepEqual(step.map(q => [q.pl, q.promo.expected, q.level, q.deals.map(x => x.deal.sku).join()]), before); assert.deepEqual(step.map(R.waits), [1, 0]);
  const after = BEFORE.map(r => ({...r, final: VF.result(row(r)).final, ...(r.sku === 'b' ? {start_date: '2039-05-05', end_date: '2039-05-08', numbers: NUMS, units: ofB.units, total_funding: ofB.units * 3} : {})}));
  db({vm_deal_asins: after}); const list = await B.vm(load); assert.deepEqual(level(list), [[...before[0], 1], [...before[1], 0]]); assert.deepEqual(planRows(after).map(d => d.sku), ['a', 'e', 'b']);
});
test('E06-REQ-22, 24: a deal is once in the plan, on the calendar and in the budget; dropped, it is in none of them', async () => {
  const rows = [raw('a', {final: 'run'}), raw('b', {final: 'run', status: 'pending', manual_po: true}), raw('c', {final: 'skip', status: 'declined'}), raw('d', {final: 'wait', status: 'waiting', manual_po: true, price: null, funding: null, start_date: null, end_date: null, numbers: null}), raw('e', {final: 'run', status: 'returned'})];   // e: runs again after the lock, no Manual PO
  const ids = ['a', 'b', 'e'].map(k => R.vmId(MONTH, 'B0' + k)), plan = r => planRows(r).map(d => d.id).sort();
  assert.deepEqual(plan(rows), ids); assert.deepEqual(await calendar(rows), ids); db({vm_deal_asins: rows}); assert.deepEqual(level(await B.vm(DC)).map(x => [x[1], x[3], x[4]]), [[600, 'a,b', 1], [300, 'e', 0]]);
  const less = rows.map(r => r.sku === 'a' ? {...r, final: 'skip'} : r);   // accepted, and dropped by the leader: its status stays
  assert.deepEqual(plan(less), ids.slice(1)); assert.deepEqual(await calendar(less), ids.slice(1)); db({vm_deal_asins: less}); assert.equal(level(await B.vm(DC))[0][1], 300);
});
test('E06-REQ-22: what the row of the plan has, and its labels', () => {
  const [t] = term([raw('a', {final: 'run', cm3: null, numbers: {...NUMS, cm3_deal: null, cm3_normal: null, lane: null, normal_price: null, max_funding: null, missing: ['thiếu cost: FOB']}, event_id: 7, event_name: 'Example event'})]), d = R.vmRow(t);
  assert.deepEqual([d.type, d.sku, d.start_date, d.end_date, d.days, d.units, d.cost, d.funding, d.gmv, d.uplift_discount, d.uplift_type, d.event_id, d.event_name], ['VM Deal', 'a', '2039-05-05', '2039-05-08', 4, 100, 300, 3, 2500, 1.1, 1.2, 7, 'Example event']); assert.deepEqual(R.labels(d), ['thiếu cost: FOB']);
  const late = R.vmRow(t, {...NUMS, cm3_deal: -1}); assert.equal(late.cm3_deal, -1); assert.deepEqual(R.labels(late), ['còn thiếu lý do']); assert.equal(R.review(d, '2026-01-01'), '', 'nobody can send it back');
});
test('E06-REQ-26, 28: a change by the leader: an overlap stops it without a Manual PO, a running deal keeps its plan', () => {
  const vc = [{id: 1, sku: 'a', type: 'Best Deal', start_date: '2039-05-08', end_date: '2039-05-09', status: 'New', removed_at: null}], base = {offer: {price: 25, funding: 3}, facts, lowest: [], stock: null, deals: vc};
  const look = (more, today = TODAY) => WD.assess({...base, today, row: {...term([raw('a', {final: 'run', status: 'returned'})])[0], ...more}}, DC, V3.cm3Calc), stops = r => r.issues.filter(i => i.stop).length;
  assert.equal(stops(look({must: false})), 1); assert.equal(stops(look({must: true})), 0); assert.equal(look({must: true}).clash.length, 1); assert.equal(stops(look({})), 0, 'only looked at');
  assert.equal(stops(look({must: false, end: '2039-05-07', kept: NUMS}, '2039-05-06')), 0, 'a first day that is past does not stop it');
  const kept = look({must: false, end: '2039-05-07', kept: {...NUMS, units_per_day: 5, price_now: 40, ads_rate: .01}}, '2039-05-05').numbers; assert.deepEqual([kept.units_per_day, kept.price_now, kept.ads_rate], [5, 40, .01]);
  assert.equal(look({must: false, kept: null}, '2039-05-06').numbers.units_per_day, 10);
  assert.equal(WD.assess({...base, today: TODAY, offer: {price: 25, funding: 1}, row: {...term([raw('a', {final: 'run'})])[0], must: false}}, DC, V3.cm3Calc).needsReason, false); assert.equal(WD.assess({...base, today: TODAY, offer: {price: 12, funding: 3}, row: {...term([raw('a', {final: 'run'})])[0], must: false}}, DC, V3.cm3Calc).needsReason, true);
});
test('E06-REQ-30: only a deal that runs waits for its cost', () => {
  const lacks = more => WD.lacksCost(term([raw('a', {cm3: null, ...more})])[0]);
  assert.deepEqual([lacks({}), lacks({final: 'run'}), lacks({final: 'run', status: 'pending'}), lacks({final: 'skip'})], [true, true, true, false]);
});
test('E06-REQ-30: a late CM3: a Manual PO at a loss owes no reason, and the history says what happened after the lock', () => {
  const late = {...NUMS, cm3_deal: -2}, of = more => R.vmRow(term([raw('a', {final: 'run', cm3: null, ...more})])[0], late);
  assert.deepEqual(R.labels(of({status: 'pending', manual_po: true})), []); assert.equal(of({manual_po: true}).reason, 'Manual PO'); assert.deepEqual(R.labels(of({})), ['còn thiếu lý do']);
  const say = v => WD.lateText({status: 'pending', ...v});
  assert.match(say({cm3: -2}), /âm nên cần lý do/); assert.doesNotMatch(say({final: 'run', cm3: 2}), /âm/);
  assert.match(say({final: 'run', cm3: -2, reason: 'Manual PO'}), /Lý do: Manual PO/); assert.match(say({final: 'run', cm3: -2}), /chưa có lý do/);
});
test('both pages read everything the dialog of an ASIN shows', () => {
  const cols = (file, from) => { const s = source(file), i = s.indexOf(from) + from.length; return s.slice(i, s.indexOf("'", i)).split(','); };
  const page = cols('js/vm-deal.js', "all('vm_deal_asins', '"), plan = cols('js/vm-locked.js', "const COLS = '"); assert.ok(page.length > 30); assert.deepEqual(page.filter(c => !plan.includes(c)), []);
});
