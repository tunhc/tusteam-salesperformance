// Up target: template, reading a file back, validation and preview (target-file.js).
// Run: node --test tests/target-file.test.mjs   (downloads the site's SheetJS build once, kept in the temp folder)
// Every SKU and number here is invented.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import '../target-file.js';

const TF = globalThis.TargetFile;
const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

// the very SheetJS file ttXLSX() loads in the browser; no network and no cached copy = the tests fail
const url = source('dash-shell.js').match(/https:[^']+xlsx\.full\.min\.js/)[0];
const cached = join(tmpdir(), 'tusteam-' + url.replace(/\W+/g, '-') + '.cjs');
if(!existsSync(cached)){
  const res = await fetch(url);
  assert.ok(res.ok, `SheetJS: HTTP ${res.status} for ${url}`);
  writeFileSync(cached + process.pid, Buffer.from(await res.arrayBuffer()));
  renameSync(cached + process.pid, cached);
}
const XLSX = createRequire(import.meta.url)(cached);

// ---------------- helpers ----------------
const utf8 = text => new TextEncoder().encode(text);
// what Excel on a western Windows writes for "CSV (Comma delimited)": one byte per character, en dash = 0x96
const ansi = text => Uint8Array.from([...text.replace('\uFEFF', '')], ch => ch === '–' ? 0x96 : ch.charCodeAt(0));
const month = (sku, unit, gmv, ads, promo, stretch = {}) => ({sku, target_units: unit, target_gmv: gmv, ads_target: ads, promo_target: promo,
  stretch_units: null, stretch_gmv: null, stretch_ads: null, stretch_promo: null, ...stretch});
const week = (sku, period_start, period_end, unit = 0, ads = 0, promo = 0) => ({sku, period_start, period_end, target_units: unit, target_gmv: 0, ads_target: ads, promo_target: promo});
const lock = (week_start, week_end, frozen_at = '2026-01-01T00:00:00Z') => ({week_start, week_end, frozen_at});
const dataOf = (m, o = {}) => ({month: m, skus: [{sku: 'AAA1', hidden: false}, {sku: 'BBB2', hidden: false}], monthly: [], weekly: [], locks: [], ...o});
const labels = (m, weekly, locks) => TF.weekMarks(m, weekly, locks).map(TF.weekLabel);

// a filled file: the month's template header, then one row per object {SKU, Unit, …} (Tháng filled in unless given)
const fileRows = (data, objects) => { const head = TF.template(data)[0]; return [head, ...objects.map(o => head.map(h => ({Tháng: TF.monthText(data.month), ...o})[h] ?? null))]; };
const csv = rows => utf8(TF.toCsv(rows));
const reviewCsv = (data, objects) => TF.review(csv(fileRows(data, objects)), data, XLSX);
const full = (SKU, Unit = 100, GMV = 2000, Ads = 50, Promo = 30, more = {}) => ({SKU, Unit, GMV, Ads, Promo, ...more});
// what Excel writes after opening the file: its own delimiter and decimal mark, no quotes unless needed
const resave = (rows, delim, decimal) => rows.map(r => r.map(v => v === null ? '' : typeof v === 'number' ? String(v).replace('.', decimal) : v).join(delim) + '\r\n').join('');

const nov = dataOf('2026-11-01', {
  skus: [{sku: 'AAA1', hidden: false}, {sku: '0012', hidden: false}, {sku: 'CCC3', hidden: false}, {sku: 'HID9', hidden: true}],
  monthly: [month('AAA1', 100.5, 2010.25, 50, 0, {stretch_units: 120, stretch_gmv: 2400, stretch_ads: 0, stretch_promo: 10}), month('0012', 40, 900, 12.75, 8), month('HID9', 7, 70, 7, 7)],
  weekly: ['AAA1', 'HID9'].flatMap(s => [week(s, '2026-11-01', '2026-11-07', 20, 10), week(s, '2026-11-08', '2026-11-14', 20.5, 10), week(s, '2026-11-15', '2026-11-21', 30, 10), week(s, '2026-11-22', '2026-11-30', 30, 20)]),
  locks: [lock('2026-11-01', '2026-11-07'), lock('2026-11-08', '2026-11-14'), lock('2026-11-22', '2026-11-30'), lock('2026-11-29', '2026-12-05')],
});

// ---------------- E01-REQ-02: template ----------------
test('E01-REQ-02 template has every visible SKU, all columns, and the same cells in Excel and CSV', () => {
  const data = dataOf('2027-02-01', {skus: [{sku: 'BBB2', hidden: false}, {sku: '0012', hidden: false}, {sku: 'HID9', hidden: true}], monthly: [month('BBB2', 1234.5, 99999.99, 0, 3)]});
  const rows = TF.template(data);
  assert.deepEqual(rows[0], ['Tháng', 'SKU', 'Unit', 'GMV', 'Ads', 'Promo',
    ...['Unit', 'Ads', 'Promo'].flatMap(m => ['01/02–06/02', '07/02–13/02', '14/02–20/02', '21/02–27/02', '28/02'].map(w => m + ' ' + w)),
    'Stretch Unit', 'Stretch GMV', 'Stretch Ads', 'Stretch Promo']);
  assert.deepEqual(rows.slice(1).map(r => r.slice(0, 6)), [['T02/2027', '0012', null, null, null, null], ['T02/2027', 'BBB2', 1234.5, 99999.99, 0, 3]]);

  const x = TF.readGrid(TF.toXlsx(rows, XLSX), XLSX).rows, c = TF.readGrid(csv(rows), XLSX).rows;
  const asText = g => g.map(r => ({n: r.n, cells: Array.from(r.cells, v => v === undefined ? '' : String(v))}));
  assert.deepEqual(asText(x), asText(c));
  assert.equal(x.length, 3);
});

test('E01-REQ-02 xlsx: sheet Target, month and SKU are text cells, blanks are absent', () => {
  const rows = TF.template(dataOf('2027-02-01', {skus: [{sku: '0012', hidden: false}], monthly: [month('0012', 0.1 + 0.2, 1, 2, null)]}));
  const wb = XLSX.read(TF.toXlsx(rows, XLSX), {type: 'array', cellNF: true}), ws = wb.Sheets.Target;
  assert.deepEqual([ws.A2.t, ws.A2.v, ws.A2.z], ['s', 'T02/2027', '@']);
  assert.deepEqual([ws.B2.t, ws.B2.v, ws.B2.z], ['s', '0012', '@']);
  assert.deepEqual([ws.C2.t, ws.C2.v], ['n', 0.1 + 0.2]);
  assert.equal(ws.F2, undefined);
});

// ---------------- weeks ----------------
test('E01-REQ-34 weekly periods in use are kept exactly', () => {
  assert.deepEqual(labels(nov.month, nov.weekly, nov.locks), ['01/11–07/11', '08/11–14/11', '15/11–21/11', '22/11–30/11']);
});
test('E01-REQ-34 only a locked week: kept, cut to the month, the other days split Sunday to Saturday', () => {
  assert.deepEqual(labels('2026-12-01', [], [lock('2026-11-29', '2026-12-05')]), ['01/12–05/12', '06/12–12/12', '13/12–19/12', '20/12–26/12', '27/12–31/12']);
  assert.deepEqual(labels('2026-11-01', [], [lock('2026-11-22', '2026-11-30')]), ['01/11–07/11', '08/11–14/11', '15/11–21/11', '22/11–30/11']);
  assert.deepEqual(labels('2026-11-01', [], [lock('2026-11-22', '2026-11-30', null)]).slice(-2), ['22/11–28/11', '29/11–30/11'], 'a week not locked yet is no mark');
});
test('E01-REQ-39 no marks: odd days at both ends are weeks of their own', () => {
  assert.deepEqual(labels('2027-01-01', [], []), ['01/01–02/01', '03/01–09/01', '10/01–16/01', '17/01–23/01', '24/01–30/01', '31/01']);
  assert.deepEqual(labels('2027-02-01', [], []), ['01/02–06/02', '07/02–13/02', '14/02–20/02', '21/02–27/02', '28/02']);
});
test('every day of a month is in exactly one week, whatever the marks', () => {
  const locks = [lock('2027-03-07', '2027-03-13'), lock('2027-03-28', '2027-04-03')];
  for(const [m, weekly] of [['2027-03-01', [week('AAA1', '2027-03-10', '2027-03-16')]], ['2028-02-01', []], ['2026-11-01', nov.weekly]]){
    const marks = TF.weekMarks(m, weekly, locks), days = marks.flatMap(w => { const o = []; for(let d = +w.start.slice(8); d <= +w.end.slice(8); d++) o.push(d); return o; });
    assert.deepEqual(days, Array.from({length: new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate()}, (_, i) => i + 1));
  }
});
test('E01-REQ-40 week names show their dates and read back to them, also after an Excel re-save', () => {
  const data = dataOf('2027-01-01'), marks = TF.weekMarks(data.month, [], []), rows = TF.template(data);
  assert.equal(TF.weekLabel(marks[0]), '01/01–02/01');
  assert.equal(TF.weekLabel(marks.at(-1)), '31/01');
  for(const bytes of [csv(rows), TF.toXlsx(rows, XLSX), ansi(resave(rows, ';', ','))]){
    const names = TF.readGrid(bytes, XLSX).rows[0].cells.filter(h => h.startsWith('Ads ')).map(h => h.slice(4));
    assert.deepEqual(names.map(n => TF.readWeekLabel(n, data.month)), marks);
  }
});

// ---------------- E01-REQ-41: prefill ----------------
test('E01-REQ-41 prefilled with the current values; no value = blank, a stored 0 stays 0', () => {
  const [head, ...rows] = TF.template(nov), of = sku => Object.fromEntries(rows.find(r => r[1] === sku).map((v, i) => [head[i], v]));
  assert.deepEqual(rows.map(r => r[1]), ['0012', 'AAA1', 'CCC3']);
  const a = of('AAA1');
  assert.deepEqual([a.Unit, a.GMV, a.Ads, a.Promo], [100.5, 2010.25, 50, 0]);
  assert.deepEqual([a['Unit 08/11–14/11'], a['Ads 22/11–30/11'], a['Promo 01/11–07/11']], [20.5, 20, 0]);
  assert.deepEqual([a['Stretch Unit'], a['Stretch GMV'], a['Stretch Ads'], a['Stretch Promo']], [120, 2400, 0, 10]);
  assert.deepEqual([of('0012')['Unit 01/11–07/11'], of('0012')['Stretch Unit']], [null, null]);
  assert.ok(rows.find(r => r[1] === 'CCC3').slice(2).every(v => v === null));
});
test('E01-REQ-41 re-uploading the template unchanged keeps the totals; a month without target is all blank', () => {
  for(const bytes of [csv(TF.template(nov)), TF.toXlsx(TF.template(nov), XLSX)]){
    const r = TF.review(bytes, nov, XLSX);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.preview.next, r.preview.current);
    assert.deepEqual(r.preview.next, {unit: 140.5, gmv: 2910.25, ads: 62.75, promo: 8});
    assert.deepEqual(r.preview.gaps, []);
  }
  assert.ok(TF.template({...nov, month: '2027-02-01', monthly: [], weekly: [], locks: []}).slice(1).every(r => r.slice(2).every(v => v === null)));
});

// ---------------- E01-REQ-03: the same content from every kind of file ----------------
test('E01-REQ-03 xlsx, CSV and CSV re-saved by Excel give the same result', () => {
  const data = dataOf('2027-02-01', {monthly: [month('AAA1', 1, 2, 3, 4), month('BBB2', 5, 6, 7, 8)]});
  const rows = fileRows(data, [full('AAA1', 1234.5, 98765.25, 0, 12.125, {'Unit 01/02–06/02': 1000.5, 'Stretch GMV': 1.234}), full('ZZZ9', 1, 2, 3, 4)]);
  const variants = {xlsx: TF.toXlsx(rows, XLSX), csv: csv(rows),
    'comma utf-8': utf8('\uFEFF' + resave(rows, ',', '.')), 'comma ansi': ansi(resave(rows, ',', '.')),
    'semicolon utf-8': utf8('\uFEFF' + resave(rows, ';', ',')), 'semicolon ansi': ansi(resave(rows, ';', ',')), tab: utf8(resave(rows, '\t', '.'))};
  const parsed = b => { const {errors, weeks, rows} = TF.check(TF.readGrid(b, XLSX), data); return {errors, weeks, rows}; };
  const want = parsed(variants.xlsx);
  assert.deepEqual(want.errors, []);
  assert.deepEqual([want.rows[0].unit, want.rows[0].gmv, want.rows[0].stretch.gmv, want.rows[0].weeks[0].unit], [1234.5, 98765.25, 1.234, 1000.5]);
  for(const [name, bytes] of Object.entries(variants)){
    assert.deepEqual(parsed(bytes), want, name);
    assert.deepEqual(TF.review(bytes, data, XLSX), TF.review(variants.xlsx, data, XLSX), name);
  }
});
test('E01-REQ-03 thousands separators, $ and spaces in text numbers', () => {
  const data = dataOf('2027-02-01'), units = (o, delim, dec) => TF.review(utf8(resave(fileRows(data, [full('AAA1', ...o)]), delim, dec)), data, XLSX).preview.next;
  assert.deepEqual(units(['"1,234"', '"$12,345.60"', '1 000', '$ 5'], ',', '.'), {unit: 1234, gmv: 12345.6, ads: 1000, promo: 5});
  assert.deepEqual(units(['1.234', '$12.345,60', '1\u00a0000', '5'], ';', ','), {unit: 1234, gmv: 12345.6, ads: 1000, promo: 5});
  assert.deepEqual(units(['1.234', '2.5', '3', '4'], ';', ','), {unit: 1.234, gmv: 2.5, ads: 3, promo: 4}, '; file whose numbers prove a decimal point');
  assert.deepEqual(units(['1.234', '"2,5"', '3', '4'], ',', '.'), {unit: 1234, gmv: 2.5, ads: 3, promo: 4}, ', file whose numbers prove a decimal comma');
});
test('E01-REQ-03 1.234 in a file that proves both decimal styles is an error, not a guess', () => {
  const r = reviewCsv(dataOf('2027-02-01'), [full('AAA1', '1.234', '1,5', '2.5', '1234')]);
  assert.deepEqual(r.errors.map(e => [e.row, e.col]), [[2, 'Unit']]);
  assert.match(r.errors[0].reason, /1\.234/);
});
test('CSV: blank rows count in the row number, quotes and unclosed quotes', () => {
  const data = dataOf('2027-02-01'), [head, a] = fileRows(data, [full('AAA1')]).map(r => r.map(v => v ?? '').join(','));
  const bad = a.replace('100', 'abc'), blank = ','.repeat(head.split(',').length - 1);
  assert.equal(TF.review(utf8([head, blank, '', bad].join('\r\n')), data, XLSX).errors[0].row, 4);
  assert.equal(TF.review(utf8([head, a.replace('100', '"1,000"')].join('\n')), data, XLSX).preview.next.unit, 1000);
  assert.match(TF.review(utf8([head, a.replace('AAA1', '"AAA1'), a].join('\n')), data, XLSX).errors[0].reason, /Dòng 2/);
});

// ---------------- E01-REQ-04: wrong template ----------------
test('E01-REQ-04 missing, renamed, extra and repeated columns are each named', () => {
  const data = dataOf('2027-02-01'), rows = fileRows(data, [full('AAA1')]), p = rows[0].indexOf('Promo');
  const errs = f => TF.review(csv(rows.map((r, i) => f([...r], i))), data, XLSX).errors.map(e => [e.row, e.col, e.reason.split(/[ ,]/).slice(0, 2).join(' ')]);
  assert.deepEqual(errs(r => { r.splice(p, 1); return r; }), [[null, 'Promo', 'Thiếu cột']]);
  assert.deepEqual(errs((r, i) => { if(!i) r[p] = 'Promotion'; return r; }), [[null, 'Promo', 'Thiếu cột'], [null, 'Promotion', 'Cột lạ']]);
  assert.deepEqual(errs((r, i) => [...r, i ? 'Example' : 'PIC']), [[null, 'PIC', 'Cột lạ']]);
  assert.deepEqual(errs((r, i) => [...r, i ? 5 : 'Unit']), [[null, 'Unit', 'Cột lặp']]);
  assert.deepEqual(errs((r, i) => [...r, i ? 5 : null]).map(e => e[2]), ['Cột có']);
});
test('E01-REQ-04 columns in another order, extra spaces and decomposed accents are still the template', () => {
  const data = dataOf('2027-02-01'), rows = fileRows(data, [full('AAA1')]).map(r => [...r].reverse());
  rows[0] = rows[0].map(h => ' ' + h.normalize('NFD').replace(' ', '  ') + ' ');
  assert.deepEqual(TF.review(csv(rows), data, XLSX).preview.next, {unit: 100, gmv: 2000, ads: 50, promo: 30});
});
test('E01-REQ-04 a file of another month: only the month is reported, both for blank and filled templates', () => {
  const feb = dataOf('2027-02-01'), mar = dataOf('2027-03-01');
  for(const rows of [TF.template(feb), fileRows(feb, [full('AAA1')])]){
    const {errors} = TF.review(csv(rows), mar, XLSX);
    assert.deepEqual(errors.map(e => e.col), ['Tháng']);
    assert.match(errors[0].reason, /02\/2027.*03\/2027/);
  }
  assert.deepEqual(TF.review(csv(fileRows(feb, [{...full('AAA1'), Tháng: '02/2027'}])), feb, XLSX).errors, []);
  assert.deepEqual(reviewCsv(feb, [full('AAA1'), {...full('BBB2'), Tháng: 'T03/2027'}]).errors.map(e => [e.row, e.col]), [[3, 'Tháng']]);
});
test('files that are not a template at all are rejected with a message', () => {
  const data = dataOf('2027-02-01'), reasonOf = b => TF.review(b, data, XLSX).errors[0].reason;
  assert.match(reasonOf(Uint8Array.of(0xD0, 0xCF, 0x11, 0xE0, 0, 0)), /\.xlsx/);
  assert.match(reasonOf(Uint8Array.of(0x50, 0x4B, 3, 4, 1, 2, 3)), /Không đọc được/);
  assert.match(reasonOf(Uint8Array.of(0x25, 0x50, 0, 1)), /không phải Excel/);
  assert.match(reasonOf(new Uint8Array()), /trống/);
  assert.match(reasonOf(csv(fileRows(data, []))), /không có dòng SKU/);
});

// ---------------- E01-REQ-05: bad rows ----------------
test('E01-REQ-05 every bad cell is listed with row, column and reason; a row blank in all four is no error', () => {
  const data = dataOf('2027-02-01'), objects = [full('AAA1', 1, 2, null, 4), full('BBB2', 'abc'), full('CCC3', 1, -5), full('DDD4'), full('ddd4 '), full('12'), {SKU: 'EEE5'}];
  const rows = fileRows(data, objects);
  for(const bytes of [csv(rows), TF.toXlsx(rows, XLSX)]){
    const {errors, preview} = TF.review(bytes, data, XLSX);
    assert.equal(preview, undefined);
    assert.deepEqual(errors.map(e => [e.row, e.col]), [[2, 'Ads'], [3, 'Unit'], [4, 'GMV'], [6, 'SKU'], [7, 'SKU']]);
    ['trống', 'không phải số', 'âm', 'lặp lại', 'Excel'].forEach((word, i) => assert.match(errors[i].reason, new RegExp(word)));
  }
});
test('E01-REQ-05 week and stretch cells are checked too; Excel errors and TRUE are not numbers', () => {
  const data = dataOf('2027-02-01');
  assert.deepEqual(reviewCsv(data, [full('AAA1', 1, 2, 3, 4, {'Ads 28/02': 'x', 'Stretch GMV': -1})]).errors.map(e => e.col), ['Ads 28/02', 'Stretch GMV']);
  const wb = XLSX.read(TF.toXlsx(fileRows(data, [full('AAA1')]), XLSX), {type: 'array'});
  Object.assign(wb.Sheets.Target, {C2: {t: 'e', v: 0x07}, D2: {t: 'b', v: true}});
  assert.deepEqual(TF.review(new Uint8Array(XLSX.write(wb, {type: 'array', bookType: 'xlsx'})), data, XLSX).errors.map(e => e.col), ['Unit', 'GMV']);
});
test('a row blank in all four with week or stretch numbers is accepted, with a note that they are ignored', () => {
  const {errors, preview} = reviewCsv(dataOf('2027-02-01'), [full('AAA1'), {SKU: 'BBB2', 'Unit 28/02': 5}]);
  assert.deepEqual(errors, []);
  assert.deepEqual(preview.ignored, [{row: 3, sku: 'BBB2'}]);
  assert.deepEqual(preview.missing.map(x => x.sku), ['BBB2'], 'no target in the file');
});
test('xlsx: a column formatted down to the last row does not slow the reading', () => {
  const data = dataOf('2027-02-01'), wb = XLSX.read(TF.toXlsx(fileRows(data, [full('AAA1')]), XLSX), {type: 'array'});
  wb.Sheets.Target['!ref'] = 'A1:XFD1048576';
  const t = Date.now(), g = TF.readGrid(new Uint8Array([0x50, 0x4B, 3, 4]), {...XLSX, read: () => wb});
  assert.equal(g.rows.length, 2);
  assert.ok(Date.now() - t < 1000);
});

// ---------------- E01-REQ-06: nothing is written ----------------
test('E01-REQ-06 neither script can write to the database', () => {
  for(const name of ['target-file.js', 'target-upload.js'])
    for(const call of ['.insert(', '.update(', '.upsert(', '.delete(', '.rpc(']) assert.ok(!source(name).includes(call), `${name} has ${call}`);
});

// ---------------- preview ----------------
const team = dataOf('2027-02-01', {
  skus: [{sku: 'AAA1', hidden: false}, {sku: 'BBB2', hidden: false}, {sku: 'CCC3', hidden: false}, {sku: 'HID9', hidden: true}, {sku: 'HID8', hidden: true}],
  monthly: [month('AAA1', 10, 100, 5, 1), month('BBB2', 20, 200, 6, 2), month('HID9', 40, 400, 7, 3)],
});
test('E01-REQ-07 new total = file without excluded SKUs, current total = visible SKUs', () => {
  const {preview: p} = reviewCsv(team, [full('AAA1', 1, 2, 3, 4), full('CCC3', 10, 20, 30, 40), full('ZZZ9', 1000, 1000, 1000, 1000)]);
  assert.deepEqual(p.next, {unit: 11, gmv: 22, ads: 33, promo: 44});
  assert.deepEqual(p.current, {unit: 30, gmv: 300, ads: 11, promo: 3});
  assert.deepEqual(p.hiddenCurrent, {unit: 40, gmv: 400, ads: 7, promo: 3});
});
test('E01-REQ-08 SKUs without a target in the file are listed, the ones losing one are marked', () => {
  const {preview: p} = reviewCsv(team, [full('AAA1')]);
  assert.deepEqual(p.missing.map(x => [x.sku, x.losing, x.hidden]), [['BBB2', true, false], ['HID9', true, true], ['CCC3', false, false]]);
});
test('E01-REQ-08 having a target: any of the four stored, or a weekly target', () => {
  const data = dataOf('2027-02-01', {skus: ['AAA1', 'BBB2', 'CCC3', 'DDD4'].map(sku => ({sku, hidden: false})),
    monthly: [month('BBB2', null, null, 0, null), month('CCC3', null, null, null, null)], weekly: [week('DDD4', '2027-02-01', '2027-02-06')]});
  assert.deepEqual(reviewCsv(data, [full('AAA1')]).preview.missing.map(x => [x.sku, x.losing]), [['BBB2', true], ['DDD4', true], ['CCC3', false]]);
});
test('E01-REQ-09 unknown and hidden SKUs are excluded, listed and summed', () => {
  const {preview: p} = reviewCsv(team, [full('AAA1', 1, 2, 3, 4), full('ZZZ9', 5, 50, 500, 0.5), full('HID9', 6, 60, 600, 0.25)]);
  assert.deepEqual(p.excluded.map(x => [x.row, x.sku, x.hidden, x.unit]), [[3, 'ZZZ9', false, 5], [4, 'HID9', true, 6]]);
  assert.deepEqual(p.excludedSum, {unit: 11, gmv: 110, ads: 1100, promo: 0.75});
  assert.deepEqual(p.next, {unit: 1, gmv: 2, ads: 3, promo: 4});
  assert.ok(p.missing.some(x => x.sku === 'HID9' && x.losing));
});
test('E01-REQ-10 only a month before the current one is past', () => {
  assert.deepEqual(['2026-11-01', '2026-12-01', '2027-01-01', '2025-12-01'].map(m => TF.isPastMonth(m, '2026-12-25')), [true, false, false, true]);
});
test('E01-REQ-11 one warning for weeks 10 units short; under 1 is rounding, all weeks blank is no split', () => {
  const data = dataOf('2027-02-01', {skus: ['AAA1', 'BBB2', 'CCC3'].map(sku => ({sku, hidden: false}))});
  const {preview: p} = reviewCsv(data, [full('AAA1', 100, 2000, 50, 30, {'Unit 01/02–06/02': 60, 'Unit 07/02–13/02': 30}),
    full('BBB2', 100, 2000, 50, 30, {'Unit 01/02–06/02': 99.5, 'Ads 28/02': 50}), full('CCC3')]);
  assert.deepEqual(p.gaps, [{sku: 'AAA1', metric: 'unit', month: 100, weeks: 90, gap: -10}]);
});

test('the hidden rule is the one of Tracking Target (dashboard.js)', () => {
  const code = source('dashboard.js');
  const rule = new Function(code.match(/const SHOW_INACTIVE_SKUS = .*/)[0] + '\n' + code.match(/function isInactiveSku.*/)[0] + '\nreturn isInactiveSku;')();
  assert.deepEqual([{sku: 'AAA1', lifecycle: ' Inactived'}, {sku: 'AAA1', lifecycle: 'Normal'}, {sku: 'AAA1', lifecycle: null}, {sku: 'R9SH', lifecycle: 'Inactived'}].map(rule), [true, false, false, false]);
});
