// Rules of the SKU file and the product lines (sku-file.js). node --test tests/sku-file.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
await import('../target-file.js'); await import('../sku-file.js');
const {TargetFile: TF, SkuFile: SF} = globalThis;
const lead = {lead: true}, one = {pic: 'Pic One'};
const sku = (sku, main_pl, pic, more) => ({sku, product_name: 'Name ' + sku, asin: 'B0TEST' + sku, main_pl, sub_pl: null, category: 'Cat', pic, lifecycle: 'Normal', selling_type: 'Single', channel: null, rrp: 10, ...more});
const data = {pics: ['Pic One', 'Pic Two'], lifecycles: ['NPD', 'Normal', 'Inactived'], skus: [sku('AA01', 'Line A', 'Pic One'), sku('AA02', 'Line A', 'Pic One', {lifecycle: 'Inactived'}), sku('BB01', 'Line B', 'Pic Two', {rrp: 12.5}),
  sku('MM01', 'Mixed', 'Pic One'), sku('MM02', 'Mixed', 'Pic Two')]};
const bytes = text => new TextEncoder().encode(text);
const up = (text, who = lead) => SF.review(bytes(text), data, who);
const short = r => r.changes.map(c => `${c.sku} ${c.field} ${c.from}>${c.to}`);
const why = r => r.errors.map(e => `${e.row} ${e.col}: ${e.reason}`).join('\n');
const NEW = 'SKU,Tên sản phẩm,ASIN,Main PL,PIC\n';

test('the template: every SKU for a lead, their own for a PIC; uploaded untouched it changes nothing', () => {
  const t = SF.template(data, lead);
  assert.equal(t.length, 6); assert.equal(SF.template(data, one).length, 4);
  for(const [rows, who] of [[t, lead], [SF.template(data, one), one]]){ const r = SF.review(bytes(TF.toCsv(rows)), data, who); assert.deepEqual([r.errors, r.changes, r.adds], [[], [], []]); }
});
test('a blank cell, a column or a SKU left out keeps what is stored', () => {
  assert.deepEqual(short(up('SKU,Lifecycle,PIC,Old PL\nAA01,NPD,,\nBB01,,,Old\n')), ['AA01 lifecycle Normal>NPD', 'BB01 sub_pl null>Old']);
});
test('every field, with decimal comma and other capitals', () => {
  const r = up('SKU;Tên sản phẩm;ASIN;Old PL;Category;Lifecycle;Selling type;Kênh;RRP\nbb01;Mới;b0newasin1;Old;C2;npd;Combo;DI;13,99\n');
  assert.deepEqual(short(r), ['BB01 product_name Name BB01>Mới', 'BB01 asin B0TESTBB01>B0NEWASIN1', 'BB01 sub_pl null>Old', 'BB01 category Cat>C2', 'BB01 lifecycle Normal>NPD', 'BB01 selling_type Single>Combo', 'BB01 channel null>DI', 'BB01 rrp 12.5>13.99']);
});
test('a PIC change on one row goes to the whole line, SKUs outside the file too', () => {
  const r = up('SKU,PIC\nAA01,Pic Two\n');
  assert.deepEqual(short(r), ['AA01 pic Pic One>Pic Two', 'AA02 pic Pic One>Pic Two']);
  assert.deepEqual(r.lines.pics, [{pl: 'Line A', from: ['Pic One'], to: 'Pic Two', n: 2}]);
  assert.match(why(up('SKU,PIC\nMM01,Pic Two\nMM02,Pic One\n')), /2 PIC: Product Line Mixed có nhiều PIC/);
  assert.deepEqual(short(up('SKU,PIC\nMM01,Pic Two\nMM02,Pic Two\n')), ['MM01 pic Pic One>Pic Two']);
});
test('a SKU that moves takes the PIC of its new line, also with its old PIC still in the file', () => {
  for(const f of ['SKU,Main PL\nAA01,line  b\n', 'SKU,Main PL,PIC\nAA01,Line B,Pic One\n', 'SKU,Main PL,PIC\nAA01,Line B,Pic Two\n'])
    assert.deepEqual(short(up(f)), ['AA01 main_pl Line A>Line B', 'AA01 pic Pic One>Pic Two']);
  assert.deepEqual(short(up('SKU,Main PL\nAA01,Mixed\n')), ['AA01 main_pl Line A>Mixed']);
});
test('a new line name, a rename and a merge', () => {
  const r = up('SKU,Main PL\nAA01,Line N\nAA02,line n\n');
  assert.deepEqual(short(r), ['AA01 main_pl Line A>Line N', 'AA02 main_pl Line A>Line N']); assert.deepEqual(r.lines, {pics: [], fresh: ['Line N'], gone: ['Line A']});
  assert.deepEqual(up('SKU,Main PL\nBB01,Line A\n').lines, {pics: [], fresh: [], gone: ['Line B']});
  assert.match(why(up('SKU,Main PL\nAA01,Line N\nBB01,Line N\n')), /cần một PIC, đang có: Pic One, Pic Two/);
});
test('new SKUs: into a line, with a new line, and what is missing', () => {
  const r = up(NEW + 'NN01,New one,B0TESTNN01,Line A,\nNN02,New two,B0TESTNN02,Line N,Pic Two\n');
  assert.deepEqual(r.errors, []); assert.deepEqual(r.adds.map(a => [a.sku, a.main_pl, a.pic, a.lifecycle]), [['NN01', 'Line A', 'Pic One', null], ['NN02', 'Line N', 'Pic Two', null]]);
  assert.match(why(up(NEW + 'NN01,New,B0TESTNN01,,Pic One\n')), /2 Main PL: SKU mới cần có Main PL/);
  assert.match(why(up(NEW + 'NN01,New,B0TESTNN01,Line N,\n')), /cần có PIC/);
  assert.match(why(up(NEW + 'NN01,New,B0TESTNN01,Line A,Pic Two\n')), /Line A do Pic One giữ/);
  assert.match(why(up(NEW + 'NN01,New,B0TESTAA01,Line A,\n')), /đang dùng cho SKU AA01/);
});
test('a file that is refused names the row and the value', () => {
  assert.match(why(up('SKU,PIC\nAA01,Pic On\n')), /2 PIC: "Pic On" không có trong danh sách/);
  assert.match(why(up('SKU,Lifecycle\nAA01,Norml\n')), /2 Lifecycle: "Norml"/);
  assert.match(why(up('SKU,PIC\nAA01,\nAA01,\n')), /3 SKU: SKU lặp lại/);
  assert.match(why(up('SKU,Pics\nAA01,x\n')), /1 Pics: Cột này không có/);
  assert.match(why(up('PIC\nPic One\n')), /Thiếu cột SKU/);
  assert.match(why(up('SKU,PIC\n1.00E+23,Pic One\n')), /không phải mã SKU/);
  assert.match(why(up('SKU,RRP\nAA01,abc\n')), /2 RRP: "abc" không phải số/);
  assert.match(why(up('')), /không có dòng SKU/);
});
test('a PIC: the lifecycle of their own SKUs, nothing else', () => {
  assert.deepEqual(short(up('SKU,Lifecycle\nAA01,NPD\n', one)), ['AA01 lifecycle Normal>NPD']);
  assert.match(why(up('SKU,Lifecycle\nBB01,NPD\n', one)), /không thuộc bạn/);
  assert.match(why(up('SKU,PIC\nAA01,Pic Two\n', one)), /PIC: PIC chỉ đổi được lifecycle/);
  assert.match(why(up(NEW + 'NN01,New,B0TESTNN01,Line A,Pic One\n', one)), /cần leader hoặc manager/);
});
test('the page can clear a field that may be empty, not the others', () => {
  assert.deepEqual(short(SF.plan([{n: null, sku: 'BB01', v: {category: null, rrp: null}}], data, lead)), ['BB01 category Cat>null', 'BB01 rrp 12.5>null']);
  assert.match(why(SF.plan([{n: null, sku: 'BB01', v: {product_name: null}}], data, lead)), /Không được để trống/);
});
test('the names Market matches its lines by are the ones the page warns about', () => {
  const src = readFileSync(new URL('../market.js', import.meta.url), 'utf8'), rules = src.slice(src.indexOf('const LINE_SKUS'), src.indexOf('};', src.indexOf('const LINE_SKUS')));
  const of = f => [...new Set([...rules.matchAll(new RegExp(`r\\.${f} === '([^']+)'`, 'g'))].map(m => m[1]))].sort();
  assert.deepEqual(of('mainPL'), [...SF.MARKET_NAMES.main_pl].sort()); assert.deepEqual(of('subPL'), [...SF.MARKET_NAMES.sub_pl].sort());
});
