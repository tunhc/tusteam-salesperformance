// Locking a month of VM deals and the final file for the VM (vm-final.js), with the rows of vm-quote.js, the warnings of vm-decide.js, the real calculator (deal-calc.js)
// and the real CM3 formula (v3.js). Run: node --test tests/vm-final.test.mjs   (no browser; the first run fetches the SheetJS file of the page). Every SKU, ASIN, name and number here is invented.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { UPLIFT } from './uplift-stand.mjs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const run = code => (0, eval)(code);
['js/deal-calc.js', 'js/deal-rules.js', 'js/target-file.js', 'js/vm-list.js', 'js/vm-quote.js', 'js/vm-decide.js', 'js/vm-final.js'].forEach(f => run(source(f)));
const v3 = source('js/v3.js'), from = v3.indexOf('const R_LB'), fn = v3.indexOf('function cm3Calc'), end = v3.indexOf('\n}', fn) + 2;
const cm3Calc = run(`(() => { ${v3.slice(from, end)} return cm3Calc; })()`);
const {DealCalc: DC, DealRules: DR, VmQuote: VQ, VmDecide: WD, VmFinal: VF} = globalThis;
const url = readFileSync(new URL('../js/dash-shell.js', import.meta.url), 'utf8').match(/https:[^']+xlsx\.full\.min\.js/)[0], cached = join(tmpdir(), 'tusteam-' + url.replace(/\W+/g, '-') + '.cjs');   // the SheetJS file of the page
if(!existsSync(cached)){ const res = await fetch(url); assert.ok(res.ok, `SheetJS: HTTP ${res.status}`); writeFileSync(cached + process.pid, Buffer.from(await res.arrayBuffer())); renameSync(cached + process.pid, cached); }
const XLSX = createRequire(import.meta.url)(cached);
const TODAY = '2026-12-28', asin = i => 'B0VFTEST' + String(i).padStart(2, '0');
const SKUS = new Map(Array.from({length: 12}, (_, i) => ['SKU' + (i + 1), {sku: 'SKU' + (i + 1), asin: asin(i + 1), product_name: 'Example ' + (i + 1), pic: i % 2 ? 'Pic B' : 'Pic A', main_pl: 'Line', channel: 'DI'}]));
const deal = (i, status, more = {}) => ({asin: asin(i), sku: 'SKU' + i, status, price: status === 'waiting' ? null : 25, funding: status === 'waiting' ? null : 3, price_round: status === 'waiting' ? null : 1, version: 2, ...more});
const dates = (...is) => new Map(is.map(i => ['SKU' + i, {sku: 'SKU' + i, start_date: '2027-01-05', end_date: '2027-01-08', rev: 1}]));
const term = (deals, items = dates(1, 2, 3, 4, 5, 6, 7, 8, 9, 10)) => VQ.term(deals, [], items, SKUS);
const vc = (i, start_date, end_date, more = {}) => ({id: i, sku: 'SKU' + i, type: 'Best Deal', start_date, end_date, status: 'New', removed_at: null, ...more});
const po = {manual_po: true};

test('E06-REQ-01, 04, 05, 07: every status, without and with a Manual PO, ends in one group', () => {
  const st = ['accepted', 'pending', 'counter', 'returned', 'waiting', 'declined'], rows = term([...st.map((s, i) => deal(i + 1, s)), ...st.slice(0, 5).map((s, i) => deal(i + 7, s, po))]);
  const before = JSON.stringify(rows), p = VF.plan(rows, [vc(2, '2027-01-08', '2027-01-09'), vc(1, '2027-01-08', '2027-01-09')], TODAY);
  assert.equal(p.run.length + p.skip.length + p.wait.length, 11); assert.equal(new Set(p.all.map(x => x.row.asin)).size, 11); assert.equal(JSON.stringify(rows), before, 'nothing is changed');
  assert.deepEqual(p.run.map(x => x.row.sku), ['SKU1', 'SKU7', 'SKU8', 'SKU9', 'SKU10']); assert.deepEqual(p.wait.map(x => x.row.sku), ['SKU11']);
  assert.deepEqual(p.skip.map(x => [x.row.status, x.why]), [['pending', 'Còn treo lúc khóa'], ['counter', 'Còn treo lúc khóa'], ['returned', 'Còn treo lúc khóa'], ['waiting', 'VM chưa báo giá'], ['declined', 'PIC từ chối']]);
  assert.deepEqual(p.open.map(x => [x.row.status, x.row.holder]), [['pending', 'Pic B'], ['counter', 'Leader'], ['returned', 'Pic B'], ['waiting', 'Leader'], ['pending', 'Pic B'], ['counter', 'Leader'], ['returned', 'Pic B'], ['waiting', 'Leader']]);
  assert.deepEqual(p.held, [['Pic B', 4], ['Leader', 2], ['VM', 2]]);
  assert.deepEqual(p.open.filter(x => x.clash.length).map(x => [x.row.sku, x.clash[0].type, x.clash[0].start_date]), [['SKU2', 'Best Deal', '2027-01-08']]);
});
test('E06-REQ-06, 09, 11: the dates chosen in the step, a first day that is past, and what goes along', () => {
  const rows = term([deal(1, 'pending', po), deal(11, 'counter', po), deal(12, 'waiting', po), deal(2, 'pending')], dates(1, 2)), p = VF.plan(rows, [], '2027-01-06');
  assert.deepEqual([p.noDates, p.run.map(x => [x.noDate, x.past])], [['SKU11'], [[false, true], [true, false]]]); assert.equal(p.skip[0].past, false, 'one that does not run');
  const q = VF.plan(rows, [vc(11, '2027-01-12', '2027-01-13')], '2027-01-06', new Map([['SKU11', {start: '2027-01-10', end: '2027-01-12'}], ['SKU1', {start: '2027-01-30', end: '2027-01-30'}]]));
  assert.equal(q.run[1].clash.length, 1); assert.equal(q.run[0].start, '2027-01-05', 'dates of the list are not typed over');
  assert.deepEqual(VF.items(q, new Map([[asin(11), {numbers: {units: 1}, warnings: ['x']}]])), [{asin: asin(1), version: 2}, {asin: asin(11), version: 2, start: '2027-01-10', end: '2027-01-12', numbers: {units: 1}, warnings: ['x']}, {asin: asin(12), version: 2}, {asin: asin(2), version: 2}]);
});
test('E06-REQ-08: only Vendor Central deals that run and share a day', () => {
  const [row] = term([deal(1, 'pending', po)]), hit = (...a) => VF.clashes(row, [vc(1, ...a)]).length;
  assert.deepEqual([hit('2027-01-07', '2027-01-09'), hit('2027-01-09', '2027-01-10'), hit('2027-01-07', '2027-01-09', {status: 'Cancelled'}), hit('2027-01-07', '2027-01-09', {status: 'Rejected'}), hit('2027-01-07', '2027-01-09', {removed_at: 'x'}), hit('2027-01-07', '2027-01-09', {sku: 'SKU2'})], [1, 0, 0, 0, 0, 0]);
  assert.equal(VF.clashes({...row, start: '', end: ''}, [vc(1, '2027-01-07', '2027-01-09')]).length, 0);
});

const COST = {lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12};
const facts = (more = {}) => ({uplift: UPLIFT, sku: 'SKU1', channel: 'DI', cost: COST, adsRate: .07, unitsPerDay: 10, unitsFrom: '2026-12-13', unitsTo: '2026-12-27', priceNow: 30, priceSource: 'Buy Box (Keepa)', ...more});
const numbers = (f, price = 25, funding = 3) => DR.work(f, {sku: 'SKU1', type: 'VM Deal', price, funding, start_date: '2027-01-05', end_date: '2027-01-08'}, null, DC, cm3Calc).numbers;
test('E06-REQ-03: an accepted ASIN keeps its numbers, only what was missing is filled in', () => {
  const at = (f, more = {}) => term([deal(1, 'accepted', {numbers: numbers(f), decided_at: 'x', start_date: '2027-01-05', ...more})])[0], fill = (row, f) => VF.fill(row, f, DC, cm3Calc);
  assert.equal(fill(at(facts()), facts({unitsPerDay: 99, priceNow: 28})), null, 'nothing was missing');
  const noPrice = at(facts({priceNow: null})), {numbers: n} = fill(noPrice, facts({unitsPerDay: 99, adsRate: .5}));
  assert.deepEqual([n.units_per_day, n.ads_rate, n.price_now, n.missing, n.cm3_deal], [10, .07, 30, [], noPrice.numbers.cm3_deal]); assert.ok(n.units > 0); assert.deepEqual(Object.keys(n).sort(), Object.keys(numbers(facts())).sort());
  const noCost = at(facts({cost: null}), {funding: 0}); assert.equal(fill(noCost, facts({cost: null})), null, 'still none');
  const {numbers: got} = fill(noCost, facts()); assert.ok(got.cm3_deal !== null); assert.deepEqual(got.missing, []);
  // a loss nobody gave a reason for is named, not stored
  const loss = facts({cost: {...COST, fob: 40}}); const none = fill(noCost, loss); assert.ok(none.loss < 0 && !none.numbers); assert.ok(fill({...noCost, reason: 'Đẩy tồn'}, loss).numbers.cm3_deal < 0); assert.ok(fill({...noCost, po: true}, loss).numbers.cm3_deal < 0);
});
test('E06-REQ-05, 08, 09: a Manual PO at the lock: its price is that of the VM, an overlap and a past day are only named', () => {
  const row = {...term([deal(1, 'counter', {...po, ask_price: 24, ask_funding: 3})])[0], must: true}, look = (r, today) => WD.assess({row: r, offer: {price: r.price, funding: r.funding}, facts: facts({cost: {...COST, fob: 40}}), lowest: WD.lows([], today), stock: null, deals: [vc(1, '2027-01-08', '2027-01-09')], today}, DC, cm3Calc);
  const a = look(row, '2027-01-06'), text = a.issues.map(i => i.text).join('|'); assert.ok(a.ok && a.numbers.cm3_deal < 0 && !a.needsReason); assert.ok(a.issues.every(i => !i.stop), text); assert.match(text, /05\/01\/2027 đã qua \(giờ US Pacific\)\|/); assert.match(text, /Trùng ngày với deal VC: Best Deal 08\/01\/2027–09\/01\/2027\. Dời hoặc bỏ deal đó ở Kế hoạch deal\|/); assert.match(text, /CM3 âm/);
  assert.ok(look({...row, must: false}, '2027-01-06').issues.filter(i => i.stop).length === 2, 'before the lock both still stop it');
});
test('after the lock: status, holder, dates and who has to decide', () => {
  const rows = term([deal(1, 'counter', {...po, final: 'run', start_date: '2027-01-20', end_date: '2027-01-21', ask_price: 24, ask_funding: 5}), deal(2, 'pending', {final: 'skip', final_reason: 'Còn treo lúc khóa'}), deal(3, 'waiting', {...po, final: 'wait'}), deal(4, 'returned', {final: 'skip'})]);
  assert.deepEqual(rows.map(r => [r.state, r.group, r.holder, r.start, VQ.LABELS[r.state][0]]), [['run', 'run', 'Leader', '2027-01-20', 'Sẽ chạy'], ['skip', 'skip', 'Leader', '2027-01-05', 'Không chạy'], ['wait', 'late', 'Leader', '2027-01-05', 'Manual PO, chờ giá VM'], ['skip', 'skip', 'Leader', '2027-01-05', 'Không chạy']]);
  assert.deepEqual(rows.map(VQ.awaits), ['', '', 'Leader', ''], 'locked: only a Manual PO without a price still waits for somebody'); assert.equal(VQ.awaits({...rows[0], needsReason: true}), 'Leader');
  assert.deepEqual(['waiting', 'pending', 'returned', 'counter', 'accepted', 'declined'].map((s, i) => VQ.awaits(term([deal(i + 1, s)])[0])), ['VM', 'Pic B', 'Pic A', 'Leader', 'Leader', '']);
  assert.ok(rows.every(r => !WD.waits(r, r.pic, true))); assert.deepEqual(WD.terms(rows[0]), {price: 25, funding: 3});
  const sent = {id: 1, action: 'ask_file', round: 1, items: [{asin: asin(1), price: 24, funding: 5}, {asin: asin(2), price: 24, funding: 5}]}; assert.ok(VQ.follow(rows, [], [sent]).every(r => !r.sentChanged), 'no counter is open any more');
  assert.deepEqual(term([deal(1, 'pending')]).map(r => [r.state, r.final, r.group]), [['pending', '', 'quoted']]);
});
test('E06-REQ-18: a late price until the last day of the month', () => {
  assert.deepEqual(['2027-01-31', '2027-02-01', '2026-12-28'].map(d => VF.monthOver('2027-01-01', d)), [false, true, false]); assert.equal(VF.monthOver('2026-12-01', '2027-01-01'), true);
});

test('E06-REQ-14: the final file: six columns, one row per deal that runs, in English, nothing of ours in any part of it', () => {
  const secret = {sku: 'SECRETSKU', pic: 'Secret Pic', cm3: 1.2345, units: 98765, reason: 'Secret reason', event: 'Secret event'};
  const lines = [1, 2, 3, 4, 5].map(i => ({asin: asin(i), name: i === 2 ? '=1+1 & "Example" <2>' : 'Example ' + i, price: 25 + i / 4, funding: 3, start: '2027-01-05', end: i === 5 ? '2027-02-02' : '2027-01-08', ...secret}));
  const wb = VF.file(XLSX, lines), buf = XLSX.write(wb, {type: 'buffer', bookType: 'xlsx'}), got = XLSX.read(buf, {type: 'buffer', cellFormula: true, cellNF: true}), ws = got.Sheets[got.SheetNames[0]];
  assert.equal(got.SheetNames.length, 1); assert.ok((got.Workbook.Sheets || []).every(s => !s.Hidden)); assert.equal(ws['!ref'], 'A1:F6');
  const grid = XLSX.utils.sheet_to_json(ws, {header: 1, raw: false}); assert.deepEqual(grid[0], ['ASIN', 'Product name', 'Deal price', 'Funding', 'Start date', 'End date']);
  assert.deepEqual(grid.slice(1), lines.map(l => [l.asin, l.name, l.price.toFixed(2), '3.00', l.start, l.end])); assert.deepEqual([ws.C2.t, ws.E2.t, ws.E2.v], ['n', 'n', 46392], 'numbers and a real date');
  assert.ok(!Object.values(ws).some(c => c.f || c.c), 'no formula, no comment');
  const parts = XLSX.CFB.read(buf, {type: 'buffer'}), all = parts.FileIndex.map(f => f.content ? Buffer.from(f.content).toString('utf8') : '').join('\n');
  assert.equal(parts.FullPaths.filter(p => /worksheets\/[^/]+\.xml$/.test(p)).length, 1); for(const v of Object.values(secret)) assert.ok(!all.includes(String(v)), String(v));
  assert.doesNotMatch(all, /<dc:creator>[^<]|<cp:lastModifiedBy>[^<]|<Company>[^<]|<dc:title>[^<]|<definedName/); assert.doesNotMatch(all, /[À-ỹ]/, 'no Vietnamese letter, also not in the name of the sheet');
});
test('E06-REQ-21: what is not in the last file as it is now', () => {
  const run = (i, more = {}) => deal(i, 'accepted', {final: 'run', start_date: '2027-01-05', end_date: '2027-01-08', ...more}), line = (i, more = {}) => ({asin: asin(i), name: 'Example ' + i, price: 25, funding: 3, start: '2027-01-05', end: '2027-01-08', ...more});
  const off = (deals, last) => [...VF.changed(term(deals), last)];
  assert.deepEqual(off([run(1), run(2)], null), [], 'no file yet'); assert.deepEqual(off([run(1), run(2)], [line(1), line(2)]), []);
  for(const more of [{price: 24}, {funding: 2}, {start: '2027-01-04'}, {end: '2027-01-09'}, {name: 'Old name'}]) assert.deepEqual(off([run(1), run(2)], [line(1, more), line(2)]), [asin(1)], JSON.stringify(more));
  assert.deepEqual(off([run(1), run(2), deal(3, 'waiting', {...po, final: 'wait'})], [line(1)]), [asin(2)], 'runs only since then'); assert.deepEqual(off([run(1), deal(2, 'accepted', {final: 'skip'})], [line(1), line(2)]), [asin(2)], 'dropped');
});
