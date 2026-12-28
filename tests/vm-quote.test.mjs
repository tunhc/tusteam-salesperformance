// VM deal page: the quote file of the VM and the status of every ASIN (vm-quote.js).
// Run: node --test tests/vm-quote.test.mjs   (SheetJS is downloaded once)
// Every ASIN, SKU and number here is invented.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import '../js/target-file.js';
import '../js/vm-list.js';
import '../js/vm-quote.js';

const VQ = globalThis.VmQuote, VL = globalThis.VmList;
const url = readFileSync(new URL('../js/dash-shell.js', import.meta.url), 'utf8').match(/https:[^']+xlsx\.full\.min\.js/)[0], cached = join(tmpdir(), 'tusteam-' + url.replace(/\W+/g, '-') + '.cjs');   // the SheetJS file of the page
if(!existsSync(cached)){ const res = await fetch(url); assert.ok(res.ok, `SheetJS: HTTP ${res.status}`); writeFileSync(cached + process.pid, Buffer.from(await res.arrayBuffer())); renameSync(cached + process.pid, cached); }
const XLSX = createRequire(import.meta.url)(cached);

const HEAD = ['ASIN', 'Deal price', 'Funding', 'VRP missing', 'Lowest price', 'Note', 'Product name', 'Manual PO (ghi "có" nếu có)', 'Số lượng Manual PO', 'VRP $', 'List price', 'Was price'];
const asin = i => 'B0TEST' + String(i).padStart(4, '0');
const sku = (i, over = {}) => ({sku: 'T' + String(i).padStart(3, '0'), asin: asin(i), product_name: 'Example ' + i, main_pl: 'Line 1', pic: 'Pic A', lifecycle: 'Normal', channel: 'DI', ...over});
const SKUS = [...Array.from({length: 12}, (_, i) => sku(i + 1)), sku(20, {channel: 'AVC SPT'}), sku(21, {lifecycle: 'Inactived'})];
const line = (i, over = {}) => ({sku: 'T' + String(i).padStart(3, '0'), asin: asin(i), name: 'Example ' + i, pic: 'Pic A', pl: 'Line 1', tot: 100, ...over});
const catalog = skus => new Map(skus.map(s => [s.sku, s]));
const term = (lines, deals = [], skus = SKUS) => VQ.term(deals, lines, new Map(), catalog(skus));
const FIVE = [1, 2, 3, 4, 5].map(i => line(i));
const xlsx = (rows, touch) => { const ws = XLSX.utils.aoa_to_sheet(rows), wb = XLSX.utils.book_new(); if(touch) touch(ws); XLSX.utils.book_append_sheet(wb, ws, 'Sheet1'); return new Uint8Array(XLSX.write(wb, {type: 'array', bookType: 'xlsx'})); };
const csv = text => new TextEncoder().encode(text);
const review = (bytes, lines = FIVE, skus = SKUS) => VQ.review(bytes, skus, term(lines, [], skus), new Set(lines.map(l => l.asin)), XLSX);
const read = (rows, touch) => review(xlsx([HEAD, ...rows], touch));
const wrong = r => r.errors.map(e => [e.row, e.asin, e.col]);
const good = (i, over = {}) => Object.assign([asin(i), 20, 2], over);   // {4: 15} = column E

test('REQ-01: the template has the columns of the VM without Star Rating, and eight rows of the VM pasted over it', () => {
  const lines = [...FIVE, line(6, {asin: asin(1), tot: 900, name: 'More stock'})];   // two SKUs, one ASIN: one row
  const skus = SKUS.map(s => s.sku === 'T006' ? {...s, asin: asin(1), product_name: 'More stock'} : s);
  const wb = VQ.template(XLSX, term(lines, [], skus)), sheet = XLSX.read(XLSX.write(wb, {type: 'array'}), {type: 'array'}), ws = sheet.Sheets[sheet.SheetNames[0]], rows = XLSX.utils.sheet_to_json(ws, {header: 1, defval: null});
  assert.deepEqual(rows[0], ['ASIN', 'Deal price', 'Funding', 'VRP missing', 'Lowest price', 'Note', 'Manual PO (ghi "có" nếu có)']); assert.equal(rows.length, 6);
  assert.deepEqual(rows.slice(1).map(r => r[0]).sort(), [1, 2, 3, 4, 5].map(asin));
  rows.slice(1).forEach(r => r.slice(1).forEach(v => assert.equal(v, null)));
  // unfilled it is a file without prices, not a wrong one
  const empty = VQ.review(new Uint8Array(XLSX.write(wb, {type: 'array'})), skus, term(lines, [], skus), new Set(lines.map(l => l.asin)), XLSX);
  assert.deepEqual([empty.errors, empty.lines.length, empty.noPrice.length], [[], 5, 5]);

  const acc = '_($* #,##0.00_);_($* \\(#,##0.00\\);_($* "-"??_);_(@_)';
  const paste = Array.from({length: 8}, (_, i) => [asin(i + 1), 20 + i, i ? 1.5 + i : 0, i === 7 ? null : 'VRP Exists', 19.99, 'Note ' + i, i === 1 ? 'có' : i === 2 ? '.' : null]); paste[7][1] = paste[7][2] = null; paste[7][3] = 'VRP Missing';
  XLSX.utils.sheet_add_aoa(ws, paste, {origin: 'A2'}); for(let r = 2; r <= 9; r++) if(ws['C' + r]) ws['C' + r].z = acc;
  const got = review(new Uint8Array(XLSX.write(sheet, {type: 'array', bookType: 'xlsx'})));
  assert.deepEqual(got.errors, []); assert.equal(got.lines.length, 8);
  assert.deepEqual(got.lines[0], {asin: asin(1), price: 20, funding: 0, lowest_price: 19.99, vrp: null, list_price: null, was_price: null, manual_po: null, vrp_missing: false, manual_qty: null, note: 'Note 0'});
  assert.deepEqual([got.lines[7].price, got.lines[7].funding, got.lines[7].vrp_missing], [null, null, true]); assert.deepEqual(got.noPrice, [asin(8)]); assert.deepEqual(got.lines.map(l => l.manual_po), [null, true, true, null, null, null, null, null]);
  assert.equal(review(xlsx([['ASIN', 'Deal price', 'Funding', 'Manual PO (có / không)'], [asin(1), 20, 2, 'có']])).lines[0].manual_po, true, 'an older template');
});
test('REQ-02, 07, 08: twelve ASINs: nine taken, one of them added by the VM, three left out with their reason', () => {
  const listed = [1, 2, 3, 4, 5, 6, 7, 21].map(i => line(i)), rows = [1, 2, 3, 4, 5, 6, 7, 21, 9].map(i => good(i));
  const r = review(xlsx([HEAD, ...rows, good(98), good(99), good(20)]), listed);
  assert.deepEqual(r.errors, []); assert.equal(r.lines.length, 9); assert.deepEqual(r.extra, [asin(9)]); assert.ok(r.lines.some(l => l.asin === asin(21)), 'an Inactived SKU is taken');
  assert.deepEqual(r.excluded, [{asin: asin(98), reason: 'Không có trên dashboard'}, {asin: asin(99), reason: 'Không có trên dashboard'}, {asin: asin(20), reason: 'Chỉ thuộc SKU kênh SPT'}]);
  assert.deepEqual(read([good(1)]).absent, [2, 3, 4, 5].map(asin));
  // an ASIN of an SPT SKU and of another one is ours, in either order
  for(const more of [[...SKUS, sku(30, {asin: asin(20)})], [sku(30, {asin: asin(20)}), ...SKUS]]) assert.equal(review(xlsx([HEAD, good(20)]), FIVE, more).lines.length, 1);
  assert.equal(read([good(1, {0: ' b0test0001 '})]).lines[0].asin, asin(1), 'spaces and small letters');
});
test('REQ-05: every kind of wrong cell is named with its row and column', () => {
  const r = read([good(1, {2: 0}), good(2, {1: 0}), good(3, {2: -1}), good(4, {2: 'abc'}), good(5, {1: null}), good(6, {2: null}), good(7, {7: 'maybe'}), good(8, {3: 'Missing'}), good(9, {9: 0}), good(10, {1: 'abc'}), good(11, {8: 2.5}), good(1), good(12, {4: -3}), [null, 20, 2]]);
  assert.deepEqual(wrong(r), [[3, asin(2), 'Deal price'], [4, asin(3), 'Funding'], [5, asin(4), 'Funding'], [6, asin(5), 'Deal price'], [7, asin(6), 'Funding'], [8, asin(7), HEAD[7]], [9, asin(8), 'VRP missing'], [10, asin(9), 'VRP $'],
    [11, asin(10), 'Deal price'], [12, asin(11), HEAD[8]], [13, asin(1), 'ASIN'], [14, asin(12), 'Lowest price'], [15, '', 'ASIN']]);
  assert.match(r.errors[10].reason, /lặp lại, đã có ở dòng 2/); assert.ok(r.errors.every(e => e.reason));
  for(const c of ['ASIN', 'Deal price', 'Funding']){ const e = review(xlsx([HEAD.filter(h => h !== c), good(1)])).errors; assert.deepEqual([e.length, e[0].col, e[0].row], [1, c, 1]); }
  assert.equal(review(xlsx([[...HEAD, 'Funding'], good(1)])).errors[0].reason, 'Cột lặp lại');
  // the file of the VM as it is, with its Star Rating, is enough, and a column nobody knows is named
  const seven = review(xlsx([['asin', 'DEAL PRICE', ' Funding ', 'VRP missing', 'Lowest price', 'Note', 'Star Rating', 'Vendor'], good(1, {7: 'x'})])); assert.deepEqual([seven.errors, seven.lines.length, seven.unread], [[], 1, ['Vendor']]);
  assert.deepEqual(review(xlsx([['ASIN', 'Deal price', 'Funding', 'Manual PO'], [asin(1), 20, 2, 'có']])).lines[0].manual_po, true);
});
test('REQ-05: a mistake in a row that is left out does not stop the file', () => {
  const r = read([good(1), [asin(99), 20, null], [asin(99), 'x', '10%', 'zz'], good(20, {1: -5})]);
  assert.deepEqual(r.errors, []); assert.deepEqual([r.lines.length, r.excluded.length], [1, 2]);
  assert.match(review(csv('')).errors[0].reason, /trống/); assert.match(review(xlsx([HEAD])).errors[0].reason, /không có dòng/);
  assert.equal(review(new Uint8Array([0xD0, 0xCF, 0x11, 0xE0])).errors.length, 1);
});
test('REQ-05: the words and numbers that are taken', () => {
  const r = read([good(1, {3: 'VRP Exists', 7: 'có', 8: 500}), good(2, {3: ' vrp  missing', 7: 'KHÔNG'}), good(3, {7: 'co\u0301'}), good(4, {1: '$1,234.50', 2: '$2.505'}), good(5, {1: 20.000000001, 2: 20})]);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.lines.map(l => [l.vrp_missing, l.manual_po, l.manual_qty]), [[false, true, 500], [true, false, null], [null, true, null], [null, null, null], [null, null, null]]);
  assert.deepEqual([r.lines[3].price, r.lines[3].funding, r.lines[4].price], [1234.5, 2.51, 20], 'whole cents');
  for(const word of ['yes', 'co', '1', 'x']) assert.equal(wrong(read([good(1, {7: word})])).length, 1, word);
  assert.equal(read([good(1, {1: .004, 2: 0})]).errors[0].col, 'Deal price', 'less than a cent');
  assert.deepEqual(read([good(1, {8: 500})]).qtyOnly, [asin(1)]); assert.deepEqual(read([good(1, {7: 'có', 8: 500})]).qtyOnly, []);
  // a CSV with decimal commas
  const c = review(csv('ASIN;Deal price;Funding\r\n' + asin(1) + ';19,99;2,5\r\n')); assert.deepEqual([c.errors, c.lines[0].price, c.lines[0].funding], [[], 19.99, 2.5]);
});
test('the file of the VM as it is: a lowest price of 0 is none, a funding above the price is taken and named', () => {
  const r = read([good(1, {4: 0}), good(2, {1: null, 2: null, 3: 'VRP Missing', 4: 0}), good(3, {1: 20, 2: 20.01, 4: 19}), good(4, {1: 20, 2: 20, 4: 19}), good(99, {1: 20, 2: 30})]);
  assert.deepEqual([r.errors, r.lines.map(l => l.lowest_price === null), r.high], [[], [true, true, false, false], [asin(3)]]);
});
test('REQ-06: funding in %, as text or as the format of the cell', () => {
  const r = read([good(1, {2: '10%'}), good(2, {2: .1}), good(3, {2: .1})], ws => { ws.C3.z = '0%'; });
  assert.deepEqual(wrong(r), [[2, asin(1), 'Funding'], [3, asin(2), 'Funding']]); r.errors.forEach(e => assert.match(e.reason, /\$ mỗi unit/));
  assert.equal(review(csv('ASIN,Deal price,Funding (%)\n' + asin(1) + ',20,10\n')).errors[0].col, 'Funding', 'a column in % is not the funding column');
  assert.deepEqual(read([good(99, {2: '10%'}), good(1)]).errors, [], 'of a row that is left out');
  assert.equal(review(csv('ASIN,Deal price,Funding\n' + asin(1) + ',20,10 %\n')).errors.length, 1);
});
test('REQ-10, 11: one status and one holder for every ASIN', () => {
  const statuses = ['waiting', 'pending', 'counter', 'accepted', 'declined', 'returned'];
  assert.deepEqual(statuses.map(s => VQ.STATUS[s][0]), ['Chờ giá VM', 'Chờ PIC quyết định', 'PIC trả giá', 'Đã đồng ý', 'Đã từ chối', 'Trả về']);
  assert.deepEqual(statuses.map(s => VQ.holder(s, 'Pic A')), ['Leader', 'Pic A', 'Leader', 'Leader', 'Pic A', 'Pic A']);
  statuses.forEach(s => assert.equal(VQ.holder(s, VL.NOBODY), 'Leader'));
  // before the first quote: the ASINs of the closed list, one row for two SKUs with one ASIN
  const before = term([...FIVE, line(6, {asin: asin(1), tot: 900})]);
  assert.deepEqual(before.map(r => [r.asin, r.status, r.holder, r.group]), [1, 2, 3, 4, 5].map(i => [asin(i), 'waiting', 'Leader', 'wait'])); assert.equal(before[0].sku, 'T006');
  // afterwards: the PIC and the product line are those the SKU has now, not those of the closing
  const deal = (i, over) => ({asin: asin(i), sku: 'T' + String(i).padStart(3, '0'), status: 'pending', price: 20, funding: 2, price_round: 1, ...over});
  const [a, b, c, d] = VQ.term([deal(1), deal(2), deal(9, {extra: true}), deal(3, {status: 'waiting', price: null, funding: null, price_round: null, vrp_missing: true, manual_po: true, manual_qty: 500})], FIVE, new Map([['T001', {start_date: '2027-02-05', end_date: '2027-02-08'}]]),
    catalog(SKUS.map(s => s.sku === 'T001' ? {...s, pic: 'Pic B', main_pl: 'Line 2'} : s.sku === 'T002' ? {...s, pic: null} : s)));
  assert.deepEqual([a.pic, a.holder, a.pl, a.start, a.group], ['Pic B', 'Pic B', 'Line 2', '2027-02-05', 'quoted']); assert.equal(b.holder, 'Leader'); assert.deepEqual([c.extra, c.holder], [true, 'Pic A']);
  assert.deepEqual([d.group, d.noVrp, d.po, d.qty, d.holder], ['wait', true, true, 500, 'Leader']);
});
const deal = (i, status, over = {}) => ({asin: asin(i), sku: 'T' + String(i).padStart(3, '0'), status, ...(status === 'waiting' ? {} : {price: 25, funding: 3, price_round: 1, decided_round: 1}), ...over});
test('E05-REQ-41: the file for the VM: four columns, one sheet, nothing of ours anywhere in it', () => {
  const secret = {sku: 'SECRETSKU', pic: 'Secret Pic', start: '2027-01-05', cm3: 1.2345, picNote: 'Secret note', units: 98765};
  const wb = VQ.askFile(XLSX, [1, 2, 3].map(i => ({asin: asin(i), name: i === 2 ? '=1+1 & "Example" <2>' : 'Example ' + i, price: 25, funding: 3 + i / 4, ...secret}))), buf = XLSX.write(wb, {type: 'buffer', bookType: 'xlsx'}), got = XLSX.read(buf, {type: 'buffer', cellFormula: true});
  assert.equal(got.SheetNames.length, 1); assert.ok((got.Workbook.Sheets || []).every(s => !s.Hidden));
  assert.deepEqual(XLSX.utils.sheet_to_json(got.Sheets[got.SheetNames[0]], {header: 1}), [['ASIN', 'Product name', 'Deal price', 'Funding ($ per unit)'], [asin(1), 'Example 1', 25, 3.25], [asin(2), '=1+1 & "Example" <2>', 25, 3.5], [asin(3), 'Example 3', 25, 3.75]]);
  assert.ok(!Object.values(got.Sheets[got.SheetNames[0]]).some(c => c.f || c.c), 'no formula, no comment');
  // every part of the package: sheets, properties, names
  const parts = XLSX.CFB.read(buf, {type: 'buffer'}), all = parts.FileIndex.map(f => f.content ? Buffer.from(f.content).toString('utf8') : '').join('\n');
  assert.equal(parts.FullPaths.filter(p => /worksheets\/[^/]+\.xml$/.test(p)).length, 1); for(const v of Object.values(secret)) assert.ok(!all.includes(String(v)), String(v));
  assert.doesNotMatch(all, /<dc:creator>[^<]|<cp:lastModifiedBy>[^<]|<Company>[^<]|<dc:title>[^<]|<definedName/);
});
test('E05-REQ-43: the template of a later round: two countered, one waiting, and a row added by hand is taken', () => {
  const rows = term(FIVE, [deal(1, 'counter'), deal(2, 'counter'), deal(3, 'waiting'), ...[4, 5, 6, 7].map(i => deal(i, 'accepted')), deal(8, 'returned'), deal(9, 'declined'), deal(10, 'pending')]);
  assert.equal(VQ.toQuote(rows, 0).length, 10, 'the first round: all of them');
  const wb = VQ.template(XLSX, VQ.toQuote(rows, 1)), ws = wb.Sheets[wb.SheetNames[0]], grid = XLSX.utils.sheet_to_json(ws, {header: 1, defval: null});
  assert.deepEqual(grid[0], [...HEAD.slice(0, 6), HEAD[7]]); assert.deepEqual(grid.slice(1).map(r => r[0]), [1, 2, 3].map(asin));
  XLSX.utils.sheet_add_aoa(ws, [[asin(1), 25, 4], [asin(2), 25, 4], [asin(3), 25, 4], [asin(4), 24, 3]], {origin: 'A2'});
  const r = VQ.review(new Uint8Array(XLSX.write(wb, {type: 'array', bookType: 'xlsx'})), SKUS, rows, new Set(FIVE.map(l => l.asin)), XLSX);
  assert.deepEqual([r.errors, r.lines.map(l => l.asin), r.excluded], [[], [1, 2, 3, 4].map(asin), []]);
});
test('E05-REQ-44: the latest round next to the one before and to what the PIC asked for', () => {
  const q = (round_no, i, price, funding) => ({round_no, asin: asin(i), price, funding}), did = (id, action, i, round, price, funding) => ({id, action, asin: asin(i), round, price, funding});
  const now = (deals, lines, log) => VQ.follow(term(FIVE, deals), lines, log), diffs = (r, k) => [r[k] && VQ.diff(r.price, r[k].price), r[k] && VQ.diff(r.funding, r[k].funding)];
  let [r] = now([deal(1, 'pending', {funding: 4, price_round: 2})], [q(1, 1, 25, 3), q(2, 1, 25, 4)], [did(1, 'counter', 1, 1, 25, 5)]);
  assert.deepEqual([diffs(r, 'prev'), diffs(r, 'asked')], [['$0.00', '+$1.00'], ['$0.00', '−$1.00']]);
  // rounds without a price for it are no rounds of it; also in any order
  [r] = now([deal(1, 'pending', {price: 24, price_round: 4})], [q(4, 1, 24, 3), q(1, 1, 25, 3), q(3, 2, 9, 1)], []); assert.deepEqual([r.prev.round, diffs(r, 'prev'), r.asked], [1, ['−$1.00', '$0.00'], null]);
  // one round: nothing to compare; asked for on the latest one: not compared with itself
  [r] = now([deal(1, 'counter', {ask_price: 25, ask_funding: 5})], [q(1, 1, 25, 3)], [did(1, 'counter', 1, 1, 25, 5)]); assert.deepEqual([r.prev, r.asked], [null, null]);
  // the last answer of a round counts: a counter that was taken back before the VM answered is none
  const two = [deal(1, 'pending', {funding: 4, price_round: 2})], lines = [q(1, 1, 25, 3), q(2, 1, 25, 4)];
  assert.equal(now(two, lines, [did(1, 'counter', 1, 1, 25, 5), did(2, 'accept', 1, 1)])[0].asked, null); assert.equal(now(two, lines, [did(1, 'accept', 1, 1), did(2, 'counter', 1, 1, 25, 6), did(3, 'counter', 1, 1, 25, 5)])[0].asked.funding, 5);
  // what a row had before is all still there
  const [plain] = term(FIVE, [deal(1, 'pending', {was_price: 31, list_price: 32, vrp: 30})]), [more] = VQ.follow([plain], lines, []); for(const k in plain) assert.deepEqual(more[k], plain[k], k);
  assert.equal(now([deal(1, 'waiting')], [], [])[0].prev, null); assert.equal(VQ.diff(10.1, 10.2), '−$0.10');
});
test('E05-REQ-42, 48: changed after the file for the VM; another price while it was sent back', () => {
  const file = (id, round, ...items) => ({id, action: 'ask_file', round, changed_at: '2026-12-25T10:0' + id + ':00Z', changed_by_name: 'Lead', items: items.map(([i, price, funding]) => ({asin: asin(i), price, funding}))}), ask = {ask_price: 25, ask_funding: 5};
  const of = (d, ...files) => VQ.follow(term(FIVE, [d]), [], files)[0], sent = file(1, 1, [1, 25, 5], [2, 25, 5]);
  assert.deepEqual([of(deal(1, 'counter', ask), sent).sent, of(deal(1, 'counter', ask), sent).sentChanged], [{price: 25, funding: 5, at: '2026-12-25T10:01:00Z', by: 'Lead'}, false]);
  assert.equal(of(deal(1, 'counter', {...ask, ask_funding: 6}), sent).sentChanged, true); assert.equal(of(deal(1, 'accepted'), sent).sentChanged, true, 'the PIC takes the price after all');
  assert.equal(of(deal(1, 'counter', {...ask, ask_funding: 6}), sent, file(2, 1, [1, 25, 6])).sentChanged, false, 'the last file counts'); assert.equal(of(deal(1, 'counter', {...ask, ask_funding: 6}), sent, file(2, 1, [2, 25, 5])).sentChanged, true, 'the last one it is in');
  for(const d of [deal(3, 'counter', ask), deal(1, 'pending', {price_round: 2})]){ const r = of(d, sent); assert.deepEqual([r.sent, r.sentChanged], [null, false], 'not in a file, or the VM has answered it'); }
  const back = deal(1, 'returned', {price: 24, price_round: 2, return_reason: 'Funding thấp', returned_at: 'x', returned_by_name: 'Lead'}), lines = [{round_no: 1, asin: asin(1), price: 25, funding: 3}, {round_no: 2, asin: asin(1), price: 24, funding: 3}], [r] = VQ.follow(term(FIVE, [back]), lines, []);
  assert.deepEqual([r.status, r.holder, r.returnReason, r.returnedBy, r.before, r.newPrice], ['returned', 'Pic A', 'Funding thấp', 'Lead', {price: 25, funding: 3}, true]); assert.equal(term(FIVE, [{...back, status: 'pending'}])[0].returnReason, '', 'an answered one is over');
});
