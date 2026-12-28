// Rules of the SKU file and the product lines (sku-file.js). node --test tests/sku-file.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
await import('../js/target-file.js'); await import('../js/sku-file.js'); await import('../js/deal-calc.js');
const {TargetFile: TF, SkuFile: SF, DealCalc: DC} = globalThis;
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
  const src = readFileSync(new URL('../js/market.js', import.meta.url), 'utf8'), rules = src.slice(src.indexOf('const LINE_SKUS'), src.indexOf('};', src.indexOf('const LINE_SKUS')));
  const of = f => [...new Set([...rules.matchAll(new RegExp(`r\\.${f} === '([^']+)'`, 'g'))].map(m => m[1]))].sort();
  assert.deepEqual(of('mainPL'), [...SF.MARKET_NAMES.main_pl].sort()); assert.deepEqual(of('subPL'), [...SF.MARKET_NAMES.sub_pl].sort());
});

// ---------------- cost ----------------
const COST = {lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: null, rev_spt: null, source: 'V0 · file', version: 'v1'};
const TYPED = {lane: 'DI', fob: '7', duty_pct: '20', weight_lb: '10', cbm: '0.03', sell_in: '14', rrp: '30'};
const state = (s, cost, who = lead) => SF.costState(s, cost, who, DC), check = (over, stored) => SF.checkCost({...TYPED, ...over}, stored, DC);
const bad = over => check(over).errors.map(e => `${e.col}: ${e.reason}`);
test('E02-REQ-19, 20: what a cost lacks, by the names of the page', () => {
  const s = data.skus[0];
  assert.deepEqual(state(s, undefined).missing, ['lane tính cost', 'FOB', 'thuế', 'cân nặng', 'CBM', 'sell-in', 'RRP tính cost']);
  assert.deepEqual(state(s, {...COST, lane: 'DS'}).missing, ['sell-in DS']);
  assert.deepEqual(state(s, COST).missing, []);
  assert.deepEqual(state({...s, channel: 'FBA'}, COST).missing, ['lane tính cost']); assert.deepEqual(state({...s, channel: 'FBA'}, {...COST, source: 'page'}).missing, []);
});
test('RULE-12, E02-REQ-29: who gets the button, and for which cost', () => {
  const own = data.skus[0], other = data.skus[2], page = {...COST, source: 'page'}, can = (s, cost, who) => state(s, cost, who).canEdit;
  assert.deepEqual([can(own, undefined, one), can(own, page, one), can(own, COST, one)], [true, true, false]);
  assert.deepEqual([can(other, undefined, one), can(other, page, one)], [false, false]);
  assert.deepEqual([can(other, undefined, lead), can(other, page, lead), can(other, COST, lead)], [true, true, false]);
  assert.deepEqual([can({...own, pic: null}, undefined, {pic: null}), can({...own, pic: ''}, undefined, {pic: ''})], [false, false]);
});
test('E02-REQ-23: every bad value is named, duty may be 0', () => {
  assert.deepEqual(bad({fob: ''}), ['FOB: chưa có số']); assert.deepEqual(bad({fob: '0'}), ['FOB: phải lớn hơn 0']); assert.deepEqual(bad({fob: '-1'}), ['FOB: phải lớn hơn 0']);
  for(const v of ['abc', '1e3', '1.234,5', '1,234.5', '.5', '5.', '1234567', '0.123456789', 'NaN', 'Infinity', '$7']) assert.match(bad({fob: v}).join(), /^FOB: phải là số[^;]*$/, v);
  for(const [f, name] of [['weight_lb', 'Cân nặng (lb)'], ['cbm', 'CBM'], ['sell_in', 'Sell-in DI'], ['rrp', 'RRP tính cost']]) for(const v of ['', 'x', '0', '0,00', '-1']) assert.ok(bad({[f]: v}).join().startsWith(name + ': '), f + v);
  assert.deepEqual(bad({duty_pct: '100'}), ['Thuế %: phải nhỏ hơn 100']); assert.deepEqual(bad({duty_pct: '-1'}), ['Thuế %: không được âm']); assert.deepEqual(bad({duty_pct: ''}), ['Thuế %: chưa có số']);
  assert.deepEqual(bad({duty_pct: '0'}), []); assert.deepEqual(bad({duty_pct: '99.9'}), []);
  assert.deepEqual(bad({lane: '', sell_in: ''}), ['Lane tính cost: chọn DI, DS hoặc SPT', 'Sell-in: chưa có số']);
  assert.equal(check({lane: 'FBA', fob: '', rrp: 'x'}).errors.length, 3);
});
test('E02-REQ-21, 32: what is sent holds no CM3; the row keeps the sell-in of the other lanes', () => {
  const r = check({lane: 'DS', fob: ' 6,5 ', duty_pct: '1.1', sell_in: '18', cm3_unit_base: '99'}, COST);
  assert.deepEqual(r.send, {lane: 'DS', fob: '6.5', duty_pct: '1.1', weight_lb: '10', cbm: '0.03', sell_in: '18', rrp: '30'});
  assert.deepEqual([r.cost.fob, r.cost.duty, r.cost.rev_di, r.cost.rev_ds, r.cost.source], [6.5, .011, 14, 18, 'page']);
  assert.ok(SF.sameCost(r.cost, {...r.cost, version: 'v2'})); assert.ok(!SF.sameCost(COST, check({}, COST).cost)); assert.ok(!SF.sameCost(undefined, r.cost));
  assert.ok(SF.sameCost({...check({}).cost, rev_ds: null, rev_spt: null}, check({}).cost));
});
test('the form opens on the stored cost, and typed back unchanged it is the same cost', () => {
  const s = data.skus[0], page = {...COST, duty: .011, cbm: 0.00000005, source: 'page'}, f = SF.costForm(s, page, DC);
  assert.deepEqual(f, {lane: 'DI', fob: '7', duty_pct: '1.1', weight_lb: '10', cbm: '0.00000005', rrp: '30', sell: {DI: '14', DS: '', SPT: ''}});
  assert.ok(SF.sameCost(page, SF.checkCost({...f, sell_in: f.sell[f.lane]}, page, DC).cost));
  assert.equal(SF.costForm({...s, channel: ' spt dom'}, undefined, DC).lane, 'SPT'); assert.equal(SF.costForm({...s, channel: 'FBA'}, COST, DC).lane, ''); assert.equal(SF.costForm(s, undefined, DC).lane, '');
  assert.deepEqual([SF.costForm(s, {...COST, fob: 0, duty: 0, asp_canon: 100}, DC)].map(x => [x.fob, x.duty_pct, x.rrp])[0], ['', '0', '100']);
});
test('the word for a cost typed on the page is one word in SQL, Python and JavaScript', () => {
  const at = (file, re) => readFileSync(new URL('../' + file, import.meta.url), 'utf8').match(re)[1];
  assert.deepEqual([at('sql/supabase_sku_cost.sql', /function sku_cost_page\(\)[^$]*\$\$ select '(\w+)'/), at('tools/ingest_v2.py', /^COST_PAGE = "(\w+)"/m)], [DC.PAGE, DC.PAGE]);
});
