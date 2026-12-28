// VM deal page: the rules (vm-list.js) with the real AMS / MOC of the Inventory tab (inventory.js), and the page itself (vm-deal.js).
// Run: node --test tests/vm-list.test.mjs   (no browser: a small stand-in database; SheetJS is downloaded once)
// Every SKU and number here is invented.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const run = code => (0, eval)(code);
const cut = (code, from, to) => { const a = code.indexOf(from), b = code.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return code.slice(a, b); };

// ---------------- stand-ins ----------------
let store = new Map();   // localStorage
let db = {}, fail = null, calls = [];
function query(name, all){
  let rows = [...all], cols = null;
  const q = {select: c => { cols = !c || c === '*' ? null : c.split(','); return q; }, in: (f, v) => { rows = rows.filter(r => v.includes(r[f])); return q; }, eq: (f, v) => { rows = rows.filter(r => r[f] === v); return q; },
    order: (f, o) => { rows.sort((a, b) => (a[f] < b[f] ? -1 : a[f] > b[f] ? 1 : 0) * (o && o.ascending === false ? -1 : 1)); return q; }, limit: n => { rows = rows.slice(0, n); return q; }, not: f => { rows = rows.filter(r => (r[f] ?? null) !== null); return q; }, is: f => { rows = rows.filter(r => (r[f] ?? null) === null); return q; }, gte: (f, v) => { rows = rows.filter(r => r[f] >= v); return q; }, range: (a, b) => { rows = rows.slice(a, b + 1); return q; },
    then: (ok, bad) => Promise.resolve(fail === name ? {data: null, error: new Error('read failed')} : {data: rows.map(r => cols ? Object.fromEntries(cols.map(c => [c, r[c]])) : r), error: null}).then(ok, bad)};
  return q;
}
const sunday = d => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - x.getUTCDay()); return x.toISOString().slice(0, 10); };
const RPC = {
  sales_date_bounds: () => [{max_date: db.sales.reduce((m, r) => r.date > m ? r.date : m, '') || null}],
  units_by_sku: a => { const rows = db.sales.filter(r => r.date >= a.p_from && r.date <= a.p_to && (!a.p_skus || a.p_skus.includes(r.sku))), key = d => a.p_grain === 'day' ? d : a.p_grain === 'month' ? d.slice(0, 8) + '01' : sunday(d);
    const periods = [...new Set(rows.map(r => key(r.date)))].sort(), units = {}; rows.forEach(r => { const u = units[r.sku] = units[r.sku] || periods.map(() => null), i = periods.indexOf(key(r.date)); u[i] = (u[i] || 0) + r.units; }); return {periods, units}; },
};
globalThis.sb = {from: t => query(t, db[t] || []), rpc: (n, args) => { calls.push(n); const v = RPC[n](args || {}); return Array.isArray(v) ? query(n, v) : Promise.resolve(fail === n ? {data: null, error: new Error('read failed')} : {data: v, error: null}); }};
globalThis.localStorage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)};
Object.assign(globalThis, {window: globalThis, addEventListener(){}, document: {baseURI: new URL("../", import.meta.url).href, getElementById: () => null, addEventListener(){}, createElement: () => ({}), head: {appendChild(){}}}});
const dash = source('js/dashboard.js');
run(cut(dash, 'const SHOW_INACTIVE_SKUS', 'function monthLabel(') + cut(dash, 'const PAGE_ASK', '// Months that have a target'));
const rpcAll = (n, p) => fetchAllRows(o => sb.rpc(n, p));
const rpcJson = (n, p) => sb.rpc(n, p).then(({data, error}) => { if(error) throw error; return data; });
const selectAll = (t, build) => fetchAllRows(() => build(sb.from(t).select('*')));
globalThis.V2 = {clearMemo(){}, hoverCard(){}, trendButton: sku => `<button data-trend="${sku}"></button>`, h: {rpcAll, rpcJson, selectAll, selectPar: selectAll, esc: v => String(v ?? ''), toast(){}, matchGS: r => matchGS(r), missingSchema: () => false}};
globalThis.ROWS = []; globalThis.GS = {};
run(cut(source('js/v2.js'), 'let plMap', 'V2.matchGS = matchGS'));   // the real quick-search match
run(source('js/inventory.js'));
['js/vm-list.js', 'js/event-pick.js', 'js/target-file.js', 'js/file-steps.js', 'js/deal-rules.js', 'js/deal-charts.js', 'js/vm-quote.js', 'js/vm-decide.js', 'js/vm-budget.js', 'js/vm-offer.js', 'js/vm-final.js', 'js/vm-lock.js', 'js/filter-pick.js'].forEach(f => run(source(f)));   // as v2.js loads them
let box = null; globalThis.FilterPick.mount = (root, o) => { box = o; return {refresh(){}, close(){}}; };   // the filter boxes: what the page gives them
V2.setGS = o => { globalThis.GS = o; globalThis.VMD.render(true); };
const VL = globalThis.VmList, INV = globalThis.INV;

// ---------------- sample data: 90 days up to 24/12/2026, 100 units a month = 10 units on 30 of the 90 days would trip the stock-out rule, so 10/3 a day ----------------
const MAX = '2026-12-24', addD = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const DAYS = Array.from({length: 90}, (_, i) => addD(MAX, i - 89));
const sells = (sku, perMonth) => DAYS.map(date => ({sku, date, units: perMonth / 30}));
const sku = (id, over = {}) => ({sku: id, asin: 'B0' + id + '0000', product_name: 'Example ' + id, main_pl: 'Line 1', pic: 'Pic A', lifecycle: 'Normal', channel: 'DI', ...over});
const stock = (id, y4a, amz = 0) => ({country: 'USA', sku: id, inv_y4a: y4a, inv_amz: amz, y4a_as_of: '2026-12-25', amz_as_of: '2026-12-20'});
const lot = (id, qty, eta, over = {}) => ({id: 1, country: 'USA', source: 'AMZ', sku: id, qty, log_date: '2026-12-25', eta_salable_date: eta, eta_salable_original: eta, ...over});
const nums = o => { const by = new Map(); (o.sales || []).forEach(r => { if(!by.has(r.sku)) by.set(r.sku, new Map()); by.get(r.sku).set(r.date, r.units); }); return {sell: o.sell || [], asin: o.asin || [], inc: o.inc || [], by, days: DAYS, max: MAX}; };
const one = (s, o, start = '2027-01-01') => VL.build([s], nums(o), start, INV)[0];
const says = (r, why, group = 'list') => { assert.equal(VL.REASON[r.why], why); assert.equal(r.group, group); };

// ---------------- rules ----------------
test('REQ-05, 09: above 3 is suggested, 3 and below is not', () => {
  const moc = (n, y4a, amz) => { const r = one(sku('AAA1'), {sell: [stock('AAA1', y4a, amz)], sales: sells('AAA1', 100)}); assert.equal(r.moc.toFixed(2), n); return r; };
  says(moc('3.10', 200, 110), 'MOC trên 3');
  says(moc('3.01', 301, 0), 'MOC trên 3');
  says(moc('3.00', 0, 300), 'MOC từ 3 trở xuống', 'out');
  says(moc('1.00', 100, 0), 'MOC từ 3 trở xuống', 'out');
  const none = one(sku('AAA1'), {});
  says(none, 'Hết hàng, 3 tháng không có số bán', 'out'); assert.equal(none.moc, null); assert.equal(none.after, null);
});
test('REQ-04: compared before rounding, and exactly 3 stays exactly 3 whatever the AMS', () => {
  const r = one(sku('AAA1'), {sell: [stock('AAA1', 300.4)], sales: sells('AAA1', 100)});
  assert.equal(r.moc.toFixed(2), '3.00'); says(r, 'MOC trên 3');
  for(let ams = 1; ams <= 400; ams++) says(one(sku('AAA1'), {sell: [stock('AAA1', ams * 3)], sales: sells('AAA1', ams)}), 'MOC từ 3 trở xuống', 'out');
});
test('REQ-06, 13: arrivals before the provisional day lift the MOC above 3', () => {
  const o = {sell: [stock('AAA1', 200)], sales: sells('AAA1', 100), inc: [lot('AAA1', 150, '2026-12-28')]};
  assert.equal(VL.startDay('2027-01-01', '2026-12-25'), '2027-01-01');
  const r = one(sku('AAA1'), o);
  says(r, 'Hàng sắp về'); assert.equal(r.inc, 150); assert.equal(r.moc.toFixed(2), '2.00'); assert.equal(r.after.toFixed(2), '3.50');
  // the list of the month in progress, on the 15th: today, so the lot of the 20th does not count
  const start = VL.startDay('2026-12-01', '2026-12-15'); assert.equal(start, '2026-12-15');
  const now = {...o, inc: [lot('AAA1', 70, '2026-12-10', {log_date: '2026-12-09'}), lot('AAA1', 150, '2026-12-20', {log_date: '2026-12-09'})]};
  const m = one(sku('AAA1'), now, start); assert.equal(m.inc, 70); says(m, 'MOC từ 3 trở xuống', 'out'); assert.equal(m.after.toFixed(2), '2.70');
  // today is the day in US Pacific: 1/1 07:00 in Vietnam is still 31/12 there
  assert.equal(VL.today(new Date('2027-01-01T07:00:00+07:00')), '2026-12-31'); assert.equal(VL.today(new Date('2027-01-01T15:01:00+07:00')), '2027-01-01');
});
test('REQ-07: which lots count', () => {
  const inc = l => one(sku('AAA1'), {sell: [stock('AAA1', 200)], sales: sells('AAA1', 100), inc: [l]}).inc;
  assert.equal(inc(lot('AAA1', 150, '2026-12-31')), 150, 'to an Amazon warehouse');
  assert.equal(inc(lot('AAA1', 150, '2026-12-31', {source: 'Y4A'})), 150, 'to a Y4A warehouse');
  assert.equal(inc(lot('AAA1', 150, null, {eta_salable_original: '2026-12-31'})), 150, 'only an Original ETA');
  assert.equal(inc(lot('AAA1', 150, '2026-12-25')), 150, 'due on the day of the file');
  assert.equal(inc(lot('AAA1', 150, '2027-01-01')), 0, 'on the first day of the deal');
  assert.equal(inc(lot('AAA1', 150, '2026-12-24')), 0, 'past its date in the file');
  assert.equal(inc(lot('AAA1', 150, '2027-01-05', {eta_salable_original: '2026-12-31'})), 0, 'the Current ETA decides');
  assert.equal(inc(lot('AAA1', 150, null)), 0, 'no date');
  assert.equal(inc(lot('AAA1', 150, '2026-12-31', {country: 'CAN'})), 0, 'another country');
});
test('REQ-08: no sales in 3 months', () => {
  const has = one(sku('AAA1'), {sell: [stock('AAA1', 200)], sales: sells('BBB2', 5)});
  says(has, '3 tháng không có số bán'); assert.equal(has.moc, null); assert.equal(has.ams, 0);
  // from 20 units up, Y4A and Amazon together; arrivals do not count towards the 20
  const left = (y4a, amz, inc = []) => one(sku('AAA1'), {sell: [stock('AAA1', y4a, amz)], inc});
  says(left(12, 8), '3 tháng không có số bán'); says(left(20, 0), '3 tháng không có số bán');
  for(const r of [left(12, 7), left(19, 0), left(0, 1), left(12, 7, [lot('AAA1', 150, '2026-12-28')])]){ says(r, '3 tháng không có số bán, tồn dưới 20 unit', 'out'); assert.equal(r.moc, null); }
  says(one(sku('AAA1', {asin: null}), {sell: [stock('AAA1', 19)]}), '3 tháng không có số bán, tồn dưới 20 unit', 'out');
  says(one(sku('AAA1'), {inc: [lot('AAA1', 500, '2026-12-28')]}), 'Hết hàng, 3 tháng không có số bán', 'out');
  says(one(sku('AAA1'), {}), 'Hết hàng, 3 tháng không có số bán', 'out');
});
test('REQ-10, 11, 12: SPT, lifecycle, no ASIN', () => {
  const o = {sell: [stock('AAA1', 1000)], sales: sells('AAA1', 100)};
  for(const channel of ['AVC spt', 'SPT DI', 'Spt']) says(one(sku('AAA1', {channel}), o), 'SPT, không tham gia VM deal', 'out');
  says(one(sku('AAA1', {channel: 'SPT', asin: ''}), o), 'SPT, không tham gia VM deal', 'out');
  for(const lifecycle of ['Withdrawal', 'Inactived']){ const r = one(sku('AAA1', {lifecycle}), o); says(r, 'MOC trên 3'); assert.equal(r.lifecycle, lifecycle); }
  for(const asin of [null, '', '  ']) says(one(sku('AAA1', {asin}), o), 'MOC trên 3', 'noasin');
  says(one(sku('AAA1', {asin: null}), {}), 'Hết hàng, 3 tháng không có số bán', 'out');
});
test('no sales day at all is an error, never "no sales"', () => {
  assert.throws(() => VL.build([sku('AAA1')], {...nums({sell: [stock('AAA1', 200)]}), days: []}, '2027-01-01', INV));
});

// ---------------- what people decided: added, removed, dates (vm_list_items) ----------------
const CLOSED = {...{month: '2027-01-01', status: 'closed', opened_at: '2026-12-25T03:00:00Z', opened_by_name: 'Lead'}, rev: 4, close_no: 1, closed_at: '2026-12-26T03:00:00Z', closed_by_name: 'Lead'};
const it = (id, over = {}) => ({sku: id, added: false, removed: false, start_date: null, end_date: null, event_id: null, rev: 1, updated_by_name: 'Pic A', ...over});
const with1 = (o, item, s = sku('AAA1')) => VL.build([s], nums(o), '2027-01-01', INV, new Map([['AAA1', item]]))[0];
const tags = r => r.reasons.map(k => VL.REASON[k]);
const selling = (y4a, inc = []) => ({sell: [stock('AAA1', y4a)], sales: sells('AAA1', 100), inc});
test('4.2 REQ-19: a removed ASIN stays out whatever the stock does, and goes back as it was', () => {
  for(const y4a of [310, 100, 900]){ const r = with1(selling(y4a), it('AAA1', {removed: true})); assert.equal(r.group, 'removed'); assert.equal(r.by, 'Pic A'); }
  assert.equal(with1(selling(310), it('AAA1', {removed: true})).back, 'restore');
  assert.equal(with1(selling(100), it('AAA1', {removed: true, added: true})).back, 'restore');
  assert.equal(with1(selling(100), it('AAA1', {removed: true})).back, 'add', 'the rule would leave it out: it has to be added by hand');
  assert.equal(with1(selling(310), it('AAA1')).group, 'list');
});
test('4.2 REQ-20, 21: an added one is on the list as "PIC thêm", with the reason of the rule when it fits', () => {
  const r = with1(selling(100), it('AAA1', {added: true})); assert.equal(r.group, 'list'); assert.deepEqual(tags(r), ['PIC thêm']); assert.equal(r.moc.toFixed(2), '1.00');
  assert.deepEqual(tags(with1(selling(310), it('AAA1', {added: true}))), ['PIC thêm', 'MOC trên 3']);
  assert.deepEqual(tags(with1({}, it('AAA1', {added: true}))), ['PIC thêm']);
  // became SPT, or lost its ASIN, after it was added or dated
  for(const more of [{added: true}, {start_date: '2027-01-10', end_date: '2027-01-12'}, {removed: true}]) assert.equal(with1(selling(900), it('AAA1', more), sku('AAA1', {channel: 'AVC SPT'})).group, 'out');
  assert.equal(with1(selling(100), it('AAA1', {added: true}), sku('AAA1', {asin: ''})).group, 'noasin');
});
test('4.2 REQ-25, 20: the arrivals and the reason go by the chosen date', () => {
  const on = (d, more) => it('AAA1', {start_date: d, end_date: '2027-01-20', ...more}), lots = eta => [lot('AAA1', 150, eta)];
  const a = with1(selling(200, lots('2026-12-28')), on('2027-01-10')); assert.deepEqual(tags(a), ['Hàng sắp về']); assert.equal(a.start, '2027-01-10');
  const later = with1(selling(200, lots('2027-01-20')), on('2027-01-10')); assert.equal(later.group, 'list'); assert.deepEqual(tags(later), ['Không còn đạt luật']); assert.equal(later.inc, 0);
  assert.equal(with1(selling(200, lots('2027-01-20')), it('AAA1')).group, 'out', 'without a date it leaves');
  const b = d => with1(selling(200, lots('2027-01-08')), on(d, {added: true}));
  assert.deepEqual(tags(b('2027-01-10')), ['PIC thêm', 'Hàng sắp về']); assert.equal(b('2027-01-10').inc, 150); assert.deepEqual(tags(b('2027-01-05')), ['PIC thêm']);
  // only the SKU with the date counts to it
  const o = {sell: [stock('AAA1', 200), stock('BBB2', 200)], sales: [...sells('AAA1', 100), ...sells('BBB2', 100)], inc: [lot('AAA1', 150, '2027-01-08'), lot('BBB2', 150, '2027-01-08')]};
  assert.deepEqual(VL.build([sku('AAA1'), sku('BBB2')], nums(o), '2027-01-01', INV, new Map([['AAA1', on('2027-01-10')]])).map(r => r.inc), [150, 0]);
});
test('4.3 REQ-24: an ASIN with an event stays on the list like one with a date; the suggestion stays what the rule says', () => {
  const r = with1(selling(100), it('AAA1', {event_id: 7})); assert.equal(r.group, 'list'); assert.deepEqual(tags(r), ['Không còn đạt luật']); assert.equal(r.event, 7); assert.equal(r.start, '');
  assert.deepEqual(tags(with1(selling(310), it('AAA1', {event_id: 7}))), ['MOC trên 3']); assert.equal(with1(selling(310), it('AAA1')).event, null);
  assert.equal(with1(selling(100), it('AAA1', {event_id: 7, removed: true})).back, 'restore');
  assert.equal(with1(selling(900), it('AAA1', {event_id: 7}), sku('AAA1', {channel: 'AVC SPT'})).group, 'out');
});
test('4.2 REQ-22, 23: which dates are refused, on 20/01/2027', () => {
  const bad = (a, b) => VL.badDates('2027-01-01', '2027-01-20', a, b);
  assert.equal(bad('2027-01-27', '2027-02-05'), ''); assert.equal(bad('2027-01-20', '2027-01-20'), '');
  assert.match(bad('2027-01-05', '2027-01-10'), /05\/01\/2027 đã qua/); assert.match(bad('2027-02-01', '2027-02-05'), /trong tháng 01\/2027/); assert.match(bad('2026-01-27', '2027-02-05'), /trong tháng/);
  assert.match(bad('2027-01-25', '2027-01-22'), /Ngày kết thúc/); assert.match(bad('2027-01-25', ''), /cả ngày/); assert.match(bad('', '2027-01-25'), /cả ngày/);
});
test('4.2 REQ-28, 29, 30: progress per PIC', () => {
  const r = (id, pic, group, s = '') => ({sku: id, pic, group, start: s}), mark = (pic, skus, changed = false) => ({pic, skus, changed});
  const rows = [r('A1', 'Pic A', 'list', '2027-01-05'), r('A2', 'Pic A', 'list'), r('A3', 'Pic A', 'removed'), r('A4', 'Pic A', 'out'), r('B1', 'Pic B', 'removed'), r('C1', 'Pic C', 'out'), r('U1', VL.NOBODY, 'list'), r('N1', 'Pic D', 'noasin')];
  const of = marks => Object.fromEntries(VL.progress(rows, marks).map(p => [p.pic, [p.skus.length, p.nodate, p.done]]));
  assert.deepEqual(of([]), {'Pic A': [2, 1, false], 'Pic B': [0, 0, false], Unassigned: [1, 1, false]});
  assert.deepEqual(of([mark('Pic A', ['A2', 'A1']), mark('Pic B', []), mark('Unassigned', ['U1'])]), {'Pic A': [2, 1, true], 'Pic B': [0, 0, true], Unassigned: [1, 1, true]});
  assert.equal(of([mark('Pic A', ['A1', 'A2'], true)])['Pic A'][2], false, 'somebody added or removed one');
  for(const had of [['A1'], ['A1', 'A2', 'A4'], ['A1', 'A4'], ['A1', 'A1']]) assert.equal(of([mark('Pic A', had)])['Pic A'][2], false, 'the stock changed the list: ' + had);
});

// ---------------- the closed list and the file for the VM ----------------
const line = (id, over = {}) => ({sku: id, asin: 'B0' + id + '0000', product_name: 'Example ' + id, pic: 'Pic A', main_pl: 'Line 1', sub_pl: null, lifecycle: 'Normal', channel: 'DI', added: false, why: 'over',
  start_date: null, end_date: null, y4a: 300, amz: 10, inc: 0, ams: 100, moc: 3.1, moc_after: 3.1, month: '2027-01-01', close_no: 1, ...over});
test('4.2 REQ-31, 36: a closed list shows what was stored; only the dates are those of now', () => {
  const [a, b] = VL.closed([line('AAA1', {added: true, why: 'under', moc: 1.5}), line('BBB2', {start_date: '2027-01-05', end_date: '2027-01-06', why: 'under'})],
    new Map([['AAA1', it('AAA1', {added: true, start_date: '2027-01-10', end_date: '2027-01-12', rev: 7})], ['BBB2', it('BBB2', {rev: 3})]]));
  assert.deepEqual([a.name, a.moc, a.tot, a.group, a.start, a.end, a.rev], ['Example AAA1', 1.5, 310, 'list', '2027-01-10', '2027-01-12', 7]); assert.deepEqual(tags(a), ['PIC thêm']);
  assert.deepEqual([b.start, b.rev], ['', 3], 'dates taken off after the closing'); assert.deepEqual(tags(b), ['Không còn đạt luật']);
});
test('4.3 REQ-46: a closed list shows the event of now, not the one of the closing', () => {
  const [a, b] = VL.closed([line('AAA1', {event_id: 7, event_name: 'Old event'}), line('BBB2', {event_id: 7, event_name: 'Old event'})], new Map([['AAA1', it('AAA1', {event_id: 8})], ['BBB2', it('BBB2')]]));
  assert.deepEqual([a.event, b.event], [8, null]);
});
test('4.2 REQ-37, 38: the file read back: ASIN and Product name, one row per ASIN, nothing else', async () => {
  const url = source('js/dash-shell.js').match(/https:[^']+xlsx\.full\.min\.js/)[0], cached = join(tmpdir(), 'tusteam-' + url.replace(/\W+/g, '-') + '.cjs');   // the SheetJS file of the page
  if(!existsSync(cached)){ const res = await fetch(url); assert.ok(res.ok, `SheetJS: HTTP ${res.status}`); writeFileSync(cached + process.pid, Buffer.from(await res.arrayBuffer())); renameSync(cached + process.pid, cached); }
  const XLSX = createRequire(import.meta.url)(cached);
  const file = (lines, items = new Map()) => XLSX.write(VL.vmFile(XLSX, VL.closed(lines, items)), {type: 'buffer', bookType: 'xlsx'});
  const dated = {start_date: '2027-01-27', end_date: '2027-02-05'}, five = ['AAA1', 'BBB2', 'CCC3', 'DDD4', 'EEE5'].map((k, i) => line(k, {pic: 'Secret Pic', channel: 'Secret lane', main_pl: 'Secret line', ams: 7771.5, moc: 7772.5, y4a: 7773, amz: 7774, inc: 7775, event_id: 7776, event_name: 'Secret event', ...(i < 2 ? dated : {})}));
  const buf = file(five, new Map([['AAA1', it('AAA1', dated)], ['BBB2', it('BBB2', dated)]])), wb = XLSX.read(buf, {type: 'buffer', bookProps: false});
  assert.deepEqual(wb.SheetNames, ['ASIN']); assert.ok(!(wb.Workbook && wb.Workbook.Names && wb.Workbook.Names.length)); assert.ok((wb.Workbook.Sheets || []).every(s => !s.Hidden));
  assert.deepEqual(XLSX.utils.sheet_to_json(wb.Sheets.ASIN, {header: 1}), [['ASIN', 'Product name'], ...five.map(l => [l.asin, l.product_name])]);
  const parts = XLSX.CFB.read(buf, {type: 'buffer'}), all = parts.FileIndex.map(f => f.content ? Buffer.from(f.content).toString('utf8') : '').join('\n');
  assert.match(all, /Example AAA1/); assert.match(all, /<Application>/, 'the properties are among the parts');
  for(const secret of [/Secret/, /777\d/, /2027|27\/01|46414/, /MOC|AMS|PIC|SKU/, />AAA1</]) assert.doesNotMatch(all, secret);
  // two SKUs, one ASIN: the name of the one with more stock, whichever comes first
  const twin = [line('AAA1', {y4a: 5, amz: 5}), line('BBB2'), line('CCC3', {asin: 'B0AAA10000', y4a: 6, amz: 5})];
  for(const lines of [twin, [...twin].reverse()]){ const got = XLSX.utils.sheet_to_json(XLSX.read(file(lines)).Sheets.ASIN); assert.equal(got.length, 2); assert.equal(got.find(r => r.ASIN === 'B0AAA10000')['Product name'], 'Example CCC3'); }
});

// ---------------- the same MOC as the Inventory tab ----------------
const TEN = Array.from({length: 10}, (_, i) => sku('SK' + String(i).padStart(2, '0')));
function sample(){
  const HID = sku('HID1', {lifecycle: 'Inactived'});
  // SK3 was out of stock for 20 days, SK4 sells now and then, SK5 not at all, SK6 has its Amazon stock per ASIN; nobody has a row on 5/12
  const sales = TEN.flatMap((s, i) => i === 5 ? [] : DAYS.filter(d => d !== '2026-12-05').map((date, n) => ({sku: s.sku, date, units: i === 3 && n < 20 ? 0 : i === 4 ? (n % 7 ? 0 : 9) : (n * (i + 3)) % 11 + i})));
  sales.push({sku: 'HID1', date: '2026-12-05', units: 40}, ...sells('HID1', 60).filter(r => r.date !== '2026-12-05'));
  return {skus: [...TEN, HID], sales, inventory_sellable: [...TEN.map((s, i) => stock(s.sku, 37 * i, 90 + 211 * i)), stock('HID1', 700)],
    amz_inventory_asin: [{country: 'USA', asin: 'B0A', sku: 'SK06', sellable_on_hand_units: 40, log_date: '2026-12-20'}, {country: 'USA', asin: 'B0B', sku: 'SK06', sellable_on_hand_units: 13, log_date: '2026-12-20'}],
    incoming_detail: [lot('SK01', 50, '2026-12-28')], inventory_uploads: [], forecast_weekly: [], vm_lists: [{month: '2027-01-01', status: 'open', opened_at: '2026-12-25T03:00:00Z', opened_by_name: 'Lead'}]};
}
const tab = async () => { globalThis.ROWS = db.skus.filter(s => !isInactiveSku(s)).map(s => ({sku: s.sku, productName: s.product_name, mainPL: s.main_pl, pic: s.pic, lifecycle: s.lifecycle, asin: s.asin}));
  INV._dropOlder(); await INV._load(); INV._compute(); return new Map(INV._state.rows.map(r => [r.sku, r])); };
const page = async () => { const shown = db.skus.filter(s => !isInactiveSku(s)).map(s => s.sku), n = await INV.fresh(db.skus.map(s => s.sku), shown); return new Map(VL.build(db.skus, n, '2027-01-01', INV).map(r => [r.sku, r])); };
test('REQ-04: MOC, AMS and stock equal those of the Inventory tab for every SKU it shows', async () => {
  db = sample(); fail = null; store = new Map(); Object.assign(INV._state, {sales: null, daily: null});
  const [vm, inv] = [await page(), await tab()];
  assert.equal(inv.size, 10); assert.equal(vm.size, 11);
  inv.forEach((r, k) => { assert.equal(vm.get(k).moc, r.moc3, k); assert.equal(vm.get(k).ams, r.ams3, k); assert.equal(vm.get(k).tot, r.tot, k); });
  assert.equal(new Set([...inv.values()].map(r => r.moc3)).size, 10);
  assert.equal(vm.get('SK06').amz, 53);
});
// ---------------- the numbers of now next to a quote ----------------
const yearDays = (from, to) => { const out = []; for(let d = from; d <= to; d = addD(d, 1)) out.push(d); return out; };
test('AMS and MOC of 3M and of the year, and the stock, equal those of the Inventory tab', async () => {
  db = sample(); fail = null; store = new Map(); Object.assign(INV._state, {sales: null, daily: null});
  // the months before the 3 months: more sales, 40 days out of stock for SK03, a day nobody has a row of
  db.sales.push(...yearDays('2025-11-01', addD(DAYS[0], -1)).filter(d => d !== '2026-03-03').flatMap((date, n) => TEN.flatMap((s, i) => i === 5 ? [] : [{sku: s.sku, date, units: i === 3 && n % 300 < 40 ? 0 : 10 + i + n % 5}])));
  const shown = TEN.map(s => s.sku), n = await INV.fresh(db.skus.map(s => s.sku), shown), y = await INV.year(db.skus.map(s => s.sku), shown, n), inv = await tab();
  assert.equal(y.year, '2026'); assert.equal(y.days[0], '2026-01-01'); assert.equal(y.days.at(-1), MAX); assert.ok(!y.days.includes('2026-03-03')); assert.equal(y.cal, 358);
  const now = VL.now(TEN.map(s => ({sku: s.sku, start: ''})), {...n, skus: db.skus}, y, '2027-01-01', INV); assert.equal(now.size, 10);
  inv.forEach((r, k) => { const x = now.get(k); assert.deepEqual([x.ams3, x.amsY, x.moc3, x.mocY, x.inv], [r.ams3, r.ams26, r.moc3, r.moc26, r.tot], k); });
  assert.notEqual(now.get('SK03').amsY, now.get('SK03').ams3); assert.ok(inv.get('SK03').a26.nOos >= 40);
});
test('the year next to 3M: the running one, and in its first 90 days the whole year before', () => {
  assert.deepEqual(INV.yearOf('2026-12-27'), {year: '2026', from: '2026-01-01', to: '2026-12-27'});
  assert.deepEqual(INV.yearOf('2027-01-02'), {year: '2026', from: '2026-01-01', to: '2026-12-31'});
  assert.equal(INV.yearOf('2027-03-30').year, '2026'); assert.equal(INV.yearOf('2027-03-31').year, '2027');
});
test('AMS of the year before, read in January: no day of the new year in it, no day twice', async () => {
  const one = yearDays('2025-12-20', '2027-01-05').map(date => ({sku: 'SK00', date, units: date.startsWith('2026') ? 2 : 50}));
  db = {...sample(), sales: one}; const n = await INV.fresh(['SK00'], ['SK00']), y = await INV.year(['SK00'], ['SK00'], n);
  assert.equal(y.year, '2026'); assert.equal(y.days.length, 365); assert.equal(new Set(y.days).size, 365); assert.equal(INV.amsIn('SK00', y.by.get('SK00'), y).ams, 60);
});
test('AMS of the year of a SKU that began to sell in it: from its first day with sales, on both pages', async () => {
  fail = null; store = new Map(); Object.assign(INV._state, {sales: null, daily: null});
  const all = yearDays('2025-06-01', MAX), of = (id, from, units) => all.filter(d => d >= from).map(date => ({sku: id, date, units}));
  // SK00 the whole time; SK01 new on 20/11; SK02 sold in 2025, then nothing until 1/11; SK03 new on 1/11 with a row of 0 before; SK04 new, 6 days out of stock
  db = {...sample(), sales: [...of('SK00', '2025-06-01', 5), ...of('SK01', '2026-11-20', 2), ...of('SK02', '2026-11-01', 2), {sku: 'SK02', date: '2025-08-01', units: 9},
    {sku: 'SK03', date: '2026-10-20', units: 0}, ...of('SK03', '2026-11-01', 3), ...of('SK04', '2026-11-01', 4).map((r, i) => i > 9 && i < 16 ? {...r, units: 0} : r)]};
  const shown = TEN.map(s => s.sku), n = await INV.fresh(shown, shown), y = await INV.year(shown, shown, n), inv = await tab();
  const now = VL.now(TEN.map(s => ({sku: s.sku, start: ''})), {...n, skus: db.skus}, y, '2027-01-01', INV), year = k => now.get(k).amsY;
  assert.deepEqual([...y.first.keys()].sort(), ['SK01', 'SK03', 'SK04']); assert.equal(y.first.get('SK03'), '2026-11-01');
  assert.deepEqual(['SK00', 'SK01', 'SK03', 'SK04'].map(year), [150, 60, 90, 120]); assert.ok(year('SK02') < 10, 'an old SKU that came back counts its days of 0');
  assert.deepEqual(['SK00', 'SK01', 'SK03', 'SK04'].map(k => now.get(k).ams3), [150, 60, 90, 120], '3M too'); assert.ok(now.get('SK02').ams3 > 55, 'a year without sales before the 3 months: new again');
  inv.forEach((r, k) => { assert.equal(r.ams26, now.get(k).amsY, k); assert.equal(r.moc26, now.get(k).mocY, k); assert.equal(r.ams3, now.get(k).ams3, k); });
  assert.equal(inv.get('SK01').a26.since, '2026-11-20'); assert.equal(inv.get('SK01').a26.nMissing, 0); assert.equal(inv.get('SK04').a26.nOos, 6);
  INV._state.sales = INV._state.daily = null; calls = []; const again = await tab();   // from the browser's copy
  assert.ok(!calls.includes('units_by_sku')); assert.equal(again.get('SK01').ams26, 60); assert.equal(again.get('SK01').ams3, 60);
});
test('stock until the deal: with the lots that arrive before its own first day, less the forecast until then; what is unknown stays unknown', () => {
  const o = nums({sell: [stock('AAA1', 200, 50)], sales: sells('AAA1', 100), inc: [lot('AAA1', 150, '2027-01-08')]}); o.skus = [sku('AAA1'), sku('BBB2')];
  const all = start => VL.now([{sku: 'AAA1', start}, {sku: 'BBB2', start: ''}], o, null, '2027-01-01', INV), of = start => all(start).get('AAA1'), none = of('');
  assert.deepEqual([none.inv, none.inc, none.invDeal, none.sold, none.y4a, none.amz], [250, 0, undefined, undefined, 200, 50], 'no forecast yet: not a number without the sales');
  assert.equal(none.amsY, undefined); assert.equal(none.mocY, undefined);   // the year was not read yet
  // 70 a week, then 140 from 3 January, 7 from the 10th on; the first day still to be sold is 28 December
  const demand = o.demand = {wk0: '2026-12-27', from: '2026-12-28', by: new Map([['AAA1', [70, 140, 7]]])}, near = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, `${x} is not ${y}`);
  near(of('').invDeal, 250 - 4 * 10); near(of('').sold, 40); near(of('2027-01-05').invDeal, 250 - 6 * 10 - 2 * 20);
  near(of('2027-01-08').invDeal, 250 - 60 - 5 * 20); near(of('2027-01-09').invDeal, 90 + 150 - 20); near(of('2027-01-24').invDeal, 90 + 150 - 40 - 14);   // the lot counts from its day on; after the last week the last one goes on
  near(of('2026-12-28').invDeal, 250); near(of('2026-12-20').invDeal, 250);
  demand.by.set('AAA1', [700, 700, 700]); near(of('2027-01-07').invDeal, 0); near(of('2027-01-07').sold, 250); near(of('2027-01-09').invDeal, 50);   // never below 0: what could not be sold is not taken off the next lot
  demand.by.delete('AAA1'); near(of('2027-01-11').invDeal, 400);   // it never sold: nothing to take off
  const b = all('').get('BBB2'); assert.deepEqual([b.inv, b.invDeal, b.sold, b.moc3], [null, null, null, null], 'no stock row is not a stock of 0');
});
test('stock until the deal equals the projection of the Inventory tab at the end of a week', async () => {
  db = sample(); fail = null; store = new Map(); Object.assign(INV._state, {sales: null, daily: null, fcRun: null, etaMode: 'file'});
  db.incoming_detail = db.incoming_detail.filter(l => !INV.etaFile(l) || INV.etaFile(l) >= l.log_date);   // the tab puts a lot past its ETA in this week, the VM page leaves it out
  const shown = TEN.map(s => s.sku), log = db.incoming_detail.reduce((m, r) => r.log_date > m ? r.log_date : m, ''), wk = sunday(log), n = await INV.fresh(db.skus.map(s => s.sku), shown);
  // a weekly run for some SKUs, the engine for the others
  db.forecast_weekly = TEN.slice(0, 5).map((s, i) => ({sku: s.sku, run_week: wk, created_at: wk, model: 'x', fc: Array.from({length: 17}, (_, k) => 3 + i + k % 3)}));
  n.demand = await INV.demand(db.skus.map(s => s.sku), n); const inv = await tab(); let seen = 0;
  for(const w of [2, 4, 8]){ const now = VL.now(TEN.map(s => ({sku: s.sku, start: addD(wk, w * 7)})), {...n, skus: db.skus}, null, '2027-01-01', INV);
    inv.forEach((r, k) => { if(!r.fcW || r.pT.p.slice(0, w).some(v => v === 0)) return; const x = now.get(k); if(x.invDeal === null) return; seen++; assert.ok(Math.abs(x.invDeal - r.pT.p[w - 1]) < 1e-6, `${k} week ${w}: ${x.invDeal} is not ${r.pT.p[w - 1]}`); }); }
  assert.ok(seen > 10, 'compared ' + seen); assert.ok(TEN.slice(0, 5).every(s => n.demand.by.get(s.sku)[0] < 12)); db.forecast_weekly = [];
});
test('REQ-04, 14: numbers that change while the Inventory tab has older ones kept: both show the new ones', async () => {
  db = sample(); store = new Map(); Object.assign(INV._state, {sales: null, daily: null});
  const before = await tab(); assert.ok(store.get('iv.salesCache.v1'), 'the tab keeps its sales history');
  db.sales.filter(r => r.sku === 'SK01' && r.date === MAX)[0].units += 300;            // the hourly load, same latest day
  db.inventory_sellable.find(r => r.sku === 'SK02').inv_y4a = 5;
  const vm = await page(), inv = await tab();
  ['SK01', 'SK02'].forEach(k => { assert.notEqual(inv.get(k).moc3, before.get(k).moc3); assert.equal(vm.get(k).moc, inv.get(k).moc3); });
  calls = []; await page(); await tab(); assert.equal(calls.filter(n => n === 'sales_date_bounds').length, 1, 'nothing changed: the tab does not read its sales history again');
});
test('INV.fresh that ends while the Inventory tab is open or loading does not empty it', async () => {
  db = sample(); store = new Map(); Object.assign(INV._state, {data: null, sales: null, daily: null, newer: null});
  await tab(); db.sales.filter(r => r.sku === 'SK01' && r.date === MAX)[0].units += 300;
  const {data, sales, daily} = INV._state; await page();
  assert.ok(INV._state.data === data && INV._state.sales === sales && INV._state.daily === daily, 'open: what it shows stays');
  INV._dropOlder(); assert.ok(!INV._state.data && !INV._state.sales && !INV._state.daily, 'the next opening reads again');
  const rpc = sb.rpc; let go; const gate = new Promise(r => { go = r; });   // the tab's sales are slow, the VM page's are not
  sb.rpc = (n, a) => { const q = rpc(n, a), then = q.then; if(a && a.p_grain === 'week') q.then = (ok, bad) => gate.then(() => then.call(q, ok, bad)); return q; };
  try { const loading = INV._load(); await page(); go(); await loading; INV._compute(); assert.ok(INV._state.sales, 'its sales arrived last'); } finally { sb.rpc = rpc; }
  assert.equal(INV._state.rows.length, 10, 'loading: it still gets its rows');
});
test('one formula: MOC 3M and its parts are computed in inventory.js only', () => {
  const rules = source('js/vm-list.js') + source('js/vm-deal.js'), inv = source('js/inventory.js');
  assert.doesNotMatch(rules, /OOS_SHARE|median|\* 30|\/ (a|r)\.ams/);
  assert.equal(inv.match(/tot \/ a\.ams/g).length, 1);
  assert.equal(inv.match(/a\.sellable_on_hand_units \|\| 0/g).length, 1);
});

// ---------------- the page ----------------
function fakePage(){
  const byId = new Map();
  const make = id => { let html = ''; const el = {id, hidden: false, disabled: false, value: '', textContent: '', dataset: {}, insertAdjacentHTML(_, h){ html = h + html; }, querySelector: () => null, contains: () => true, append(){},
    get innerHTML(){ return html; }, set innerHTML(v){ html = v; for(const m of v.matchAll(/\bid="([^"]+)"/g)) make(m[1]); }}; byId.set(id, el); return el; };
  make('view-vm');
  return id => byId.get(id) || null;
}
// role: 'lead', a PIC name, or '' = a viewer
async function open(role = 'lead'){
  const $ = fakePage(); globalThis.document = {getElementById: $}; globalThis.ttIsLead = () => role === 'lead'; globalThis.ttMyPic = () => role === 'lead' ? '' : role;
  const real = Date; globalThis.Date = class extends real { constructor(...a){ super(...(a.length ? a : ['2026-12-25T10:00:00+07:00'])); } static now(){ return new real('2026-12-25T10:00:00+07:00').getTime(); } };
  const log = console.error; console.error = () => {};
  try { run(source('js/vm-deal.js')); globalThis.VMD.render(); for(let i = 0; i < 500 && $('vmReload').disabled; i++) await new Promise(r => setImmediate(r)); }
  finally { globalThis.Date = real; console.error = log; }
  assert.equal($('vmReload').disabled, false);
  return $;
}
test('the page: opens on the list ahead, says which day and which file it uses', async () => {
  db = sample(); fail = null;
  const $ = await open();
  assert.equal($('vmBody').hidden, false);
  assert.match($('vmInfo').innerHTML, /01\/2027.*đang mở.*Ngày tạm: <b>01\/01\/2027<\/b>.*Y4A 25\/12\/2026 · AMZ 20\/12\/2026.*24\/12\/2026/);
  assert.match($('vmTable').innerHTML, /data-sku="HID1"/);
});
test('the quick search of the top bar: Old PL, a SKU without a PL, text', async () => {
  db = sample(); db.skus[1].sub_pl = 'Old line'; db.skus[2].main_pl = null;
  const found = async gs => { Object.assign(GS, {sku: '', pl: null, text: ''}, gs); const $ = await open();
    return [...$('vmGroups').innerHTML.matchAll(/· (\d+)/g)].reduce((t, m) => t + +m[1], 0); };
  try {
    assert.equal(await found({}), 11);
    assert.equal(await found({pl: {kind: 'subPL', name: 'Old line'}}), 1);
    assert.equal(await found({pl: {kind: 'mainPL', name: 'Unclassified'}}), 1);
    assert.equal(await found({pl: {kind: 'mainPL', name: 'Line 1'}}), 10);
    assert.equal(await found({text: 'old li'}), 1);
    assert.equal(await found({sku: 'SK03'}), 1);
  } finally { globalThis.GS = {}; }
});
test('REQ-18: a read that fails or is empty: an error and no suggestion', async () => {
  for(const [what, name] of [['units_by_sku', 'số bán'], ['sales_date_bounds', 'số bán'], ['inventory_sellable', 'tồn kho'], ['amz_inventory_asin', 'tồn kho'], ['incoming_detail', 'hàng về'], ['skus', 'danh sách SKU']]){
    db = sample(); fail = what;
    const $ = await open();
    assert.equal($('vmBody').hidden, true, what); assert.equal($('vmTable').innerHTML, '', what);
    assert.match($('vmState').innerHTML, new RegExp('Không tải được ' + name), what);
  }
  fail = null;
  for(const what of ['sales', 'inventory_sellable', 'incoming_detail']){
    db = {...sample(), [what]: []};
    const $ = await open();
    assert.equal($('vmTable').innerHTML, '', what + ' empty'); assert.match($('vmState').innerHTML, /chưa có dữ liệu/);
  }
});
test('4.2 the page: who gets which buttons, before and after the closing', async () => {
  const as = async (role, o = {}) => { db = {...sample(), vm_list_items: [{month: '2027-01-01', ...it('SK09', {removed: true})}], ...o}; ['SK01', 'HID1'].forEach(k => { db.skus.find(s => s.sku === k).pic = 'Pic B'; }); const $ = await open(role); return {$, table: $('vmTable').innerHTML, acts: $('vmActs').innerHTML, pics: $('vmPics').innerHTML}; };
  const count = (s, rx) => (s.match(rx) || []).length;
  const rows = {lead: await as('lead'), pic: await as('Pic A'), view: await as('')}, n = count(rows.view.table, /data-row=/g);
  assert.ok(n > 3); assert.equal(count(rows.lead.table, /data-row=/g), n);
  assert.equal(count(rows.lead.table, /data-op="remove"/g), n); assert.equal(count(rows.lead.table, /data-pick=/g), n); assert.equal(count(rows.lead.table, /data-dates=/g), n);
  assert.equal(count(rows.view.table + rows.view.pics, /<button class="btn/g), 0); assert.equal(count(rows.view.acts, /<button/g), 1, 'the history'); assert.equal(count(rows.view.table, /type="checkbox"/g), 0);
  assert.equal(count(rows.pic.table, /data-op="remove"/g), count(rows.pic.table, /data-row=/g));
  assert.match(rows.lead.acts, /data-act="close"/); assert.doesNotMatch(rows.lead.acts, /data-act="(file|reopen)"/); for(const k of ['pic', 'view']) assert.doesNotMatch(rows[k].acts, /data-act="(close|file|reopen)"/);
  assert.equal(count(rows.pic.pics, /data-done=/g), 0); assert.match(rows.pic.acts, /data-done="Pic A">Xong</); assert.doesNotMatch(rows.lead.acts + rows.view.acts, /data-done=/); assert.equal(count(rows.lead.pics, /data-done=/g), 0, 'nobody reports for a PIC'); assert.equal(count(rows.lead.pics, /data-who=/g), 2); assert.deepEqual(['lead', 'pic', 'view'].map(k => rows[k].$('vmProg').hidden), [false, true, false], 'the progress of the others is not for a PIC');
  // closed: from the stored lines, also when the numbers of today cannot be read
  const shut = {vm_lists: [CLOSED], vm_list_lines: [line('SK01'), line('SK02'), line('SK03', {close_no: 2})]};
  fail = 'sales_date_bounds';
  try {
    const c = await as('lead', shut); assert.equal(c.$('vmBody').hidden, false); assert.equal(count(c.table, /data-row=/g), 2); assert.doesNotMatch(c.table, /data-op=/); assert.equal(count(c.table, /data-dates=/g), 2);
    assert.match(c.acts, /data-act="file"/); assert.match(c.acts, /data-act="reopen"/); assert.doesNotMatch(c.acts, /data-act="close"/); assert.doesNotMatch(c.pics, /data-done=/); assert.match(c.$('vmInfo').innerHTML, /đã chốt/);
    // the ASIN is with the PIC of today, not with the one of the closing (SK01 has moved to Pic B)
    const p = await as('Pic B', shut), todo = p.$('vmTodo'); assert.doesNotMatch(p.acts, /data-act="(file|reopen)"/);
    // before the VM's first quote a PIC has nothing to do: a card says so and the table is only to be read
    assert.equal(todo.hidden, false); assert.match(todo.innerHTML, /Đang chờ VM báo giá, bạn chưa cần làm gì/); assert.match(todo.innerHTML, /ASIN của bạn hiện ngay ở đây/); assert.equal(p.$('vmTitle').textContent, 'Danh sách chờ funding VM'); assert.equal(p.$('vmGroups').innerHTML, ''); assert.doesNotMatch(todo.innerHTML, /<button/);
    assert.equal(count(p.table, /data-row=/g) > 0, true); assert.doesNotMatch(p.table, /data-dates=|data-pick=/); assert.match(p.table, /Chưa chọn/); assert.equal(c.$('vmTodo').hidden, true, 'the leader has the file to send'); assert.equal(c.$('vmProg').hidden, true, 'no PIC has anything to do'); assert.doesNotMatch(c.$('vmSum').innerHTML, /PIC đã xong/);
  } finally { fail = null; }
});
test('the page: a PIC gets their own ASINs only, whatever month and filter; everybody else chooses the PIC', async () => {
  const past = {...CLOSED, month: '2026-12-01'}; db = {...sample(), vm_lists: [...sample().vm_lists, past], vm_list_lines: [line('SK01', {month: '2026-12-01', pic: 'Pic B'})]}; db.skus.find(s => s.sku === 'SK01').pic = 'Pic B';
  const $ = await open('Pic A'), skus = get => [...get('vmTable').innerHTML.matchAll(/data-row="([^"]+)"/g)].map(m => m[1]), own = db.skus.filter(s => s.pic === 'Pic A').map(s => s.sku), pics = () => skus($).length && skus($).every(k => own.includes(k));
  const to = async m => { $('vmMonth').onchange({target: {value: m}}); for(let i = 0; i < 500 && ($('vmReload').disabled || !i); i++) await new Promise(r => setImmediate(r)); };
  assert.ok(pics()); assert.doesNotMatch($('vmTable').innerHTML, /data-l="PIC"/, 'the column would say their own name in every row'); assert.equal($('vmClear').hidden, true, 'their own ASINs are no filter'); await to('2026-12-01'); assert.match($('vmTable').innerHTML, /Bạn không có ASIN nào ở phần này/);
  await to('2027-01-01'); assert.ok(pics(), 'back');
  $('vmPl').focus = () => {}; V2.setGS({text: 'zzz'}); assert.match($('vmTable').innerHTML, /khớp bộ lọc/); assert.match($('vmCount').innerHTML, /Tìm “zzz”/); assert.equal($('vmClear').hidden, false); $('vmClear').onclick(); assert.equal($('vmClear').hidden, true); assert.ok(pics(), 'clearing the filters does not bring the ASINs of the others');
  db.skus.find(s => s.sku === 'SK05').pic = 'Pic B'; const all = await open('lead'); assert.match(all('vmTable').innerHTML, /data-l="PIC"/); assert.deepEqual(box.options('pic').list.map(x => x.v), ['Pic A', 'Pic B']);
  // several PICs, and Main PL follows them
  const of = who => db.skus.filter(s => who.includes(s.pic)).map(s => s.sku), n = box.options('pic').list.map(x => x.n); assert.deepEqual(n, [6, 1]); box.set('pic', ['Pic A', 'Pic B']); assert.equal(skus(all).length, n[0] + n[1]); box.set('pic', ['Pic B']); assert.equal(skus(all).length, n[1]); assert.ok(skus(all).every(k => of(['Pic B']).includes(k)));
  db.skus.filter(s => s.pic === 'Pic B').forEach(s => { s.main_pl = 'Line 9'; }); const two = await open('lead'); assert.ok(box.options('pl').list.some(x => x.v === 'Line 1')); box.set('pl', ['Line 1', 'Line 9']); box.set('pic', ['Pic B']); assert.deepEqual([box.options('pl').list.map(x => x.v), box.get('pl')], [['Line 9'], ['Line 9']], 'a Main PL that is not theirs goes away'); assert.deepEqual(skus(two), ['SK05']);
});
test('a quoted month: under the status of each ASIN who it waits for, and the filter of it', async () => {
  const of = (sku, status, more = {}) => ({month: '2027-01-01', asin: line(sku).asin, sku, status, version: 1, price: status === 'waiting' ? null : 20, funding: status === 'waiting' ? null : 2, price_round: 1, ...more});
  const month = {vm_lists: [{...CLOSED, round_no: 1}], vm_list_lines: [line('SK01'), line('SK02'), line('SK03')], vm_quote_rounds: [{month: '2027-01-01', round_no: 1, file_name: 'x.csv', loaded_at: '2026-12-24T01:00:00Z', loaded_by_name: 'Lead'}],
    vm_deal_asins: [of('SK01', 'pending'), of('SK02', 'declined'), of('SK03', 'waiting')], vm_quote_lines: [], vm_list_changes: [], deal_plan: []};
  const at = async (role, edit = () => {}) => { db = {...sample(), ...month}; db.skus.forEach(k => { if(['SK01', 'SK02', 'SK03'].includes(k.sku)) k.pic = 'Pic A'; }); edit(); return open(role); };
  const $ = await at('lead'), t = $('vmTable').innerHTML; assert.match(t, /data-row="SK01"[^]*?Chờ PIC quyết định[^]*?data-l="PIC">Pic A</); assert.equal(t.match(/Đang chờ /g), null, 'its PIC has a column; a declined ASIN waits for nobody');
  assert.equal($('vmProg').hidden, false, 'with the prices the progress is back');
  assert.deepEqual(box.options('holder').list.map(x => [x.text, x.n]), [['Pic A', 1], ['VM', 1], ['Không chờ ai', 1]]);
  box.set('holder', ['-']); assert.deepEqual([...$('vmTable').innerHTML.matchAll(/data-row="([^"]+)"/g)].map(m => m[1]), ['SK02']);
  box.set('holder', ['VM']); assert.match($('vmTable').innerHTML, /data-row="SK03"/);
  // a PIC has one list, without parts: what waits for them, what they answered, what waits for the VM; the numbers of the closing under each ASIN and the filter "Lý do" with them
  const own = await at('Pic A'), sections = get => [...get('vmTable').innerHTML.matchAll(/data-shut="part (\w+)"[^]*?<b>([^<]*)<\/b>/g)].map(m => m.slice(1)); assert.equal(own('vmGroups').innerHTML, ''); assert.deepEqual(sections(own), [['todo', 'Cần bạn quyết định · 1'], ['did', 'Đã quyết định · 1'], ['vm', 'Chờ VM báo giá · 1']]);
  assert.match(own('vmTable').innerHTML, /data-row="SK02"[^]*?vm-said no[^]*?Từ chối/); assert.match(own('vmTodo').innerHTML, /Bạn đã quyết định <b>1\/2<\/b> ASIN[^]*data-next/); assert.equal(own('vmWhy').disabled, false);
  box.set('holder', ['VM']); assert.deepEqual(sections(own), [['vm', 'Chờ VM báo giá · 1']]);
  const end = await at('Pic A', () => { db.vm_deal_asins = [of('SK01', 'counter', {ask_price: 19, ask_funding: 2, decided_at: '2026-12-24T02:00:00Z', decided_by_name: 'A'}), of('SK02', 'declined')]; }); assert.match(end('vmTodo').innerHTML, /xong cả 2 ASIN[^]*1 ASIN trả giá đang chờ VM/); assert.doesNotMatch(end('vmTodo').innerHTML, /data-next/); assert.match(end('vmTable').innerHTML, /Trả giá \$19\.00 \/ \$2\.00/);
  assert.match((await at(''))('vmTable').innerHTML, /Chờ PIC quyết định · 1/, 'who only looks has the same list');
  // one line a PIC, by who has the SKU today; and the round the month is in
  const all = await at('lead');
  const nums = get => [...get('vmPics').innerHTML.matchAll(/<t[dh] class="num[^>]*>(?:<i[^>]*><\/i>)?([^<]*)/g)].map(m => m[1]); assert.deepEqual(nums(all).slice(0, 14), ['Check', 'Đồng ý', 'Trả giá', 'Từ chối', 'Chờ quyết định', 'Chờ giá VM', 'Thiếu ngày', '3', '0', '0', '1', '1', '1', '3']);
  assert.match(all('vmFlow').innerHTML, /PIC quyết định <span class="vm-round">Vòng 1<\/span>/); const again = await at('lead', () => { db.vm_deal_asins = [of('SK01', 'counter', {ask_price: 19, ask_funding: 2}), of('SK02', 'declined')]; });
  const moved = await at('lead', () => { db.skus.find(k => k.sku === 'SK01').pic = 'Pic Mới'; }); assert.match(moved('vmPics').innerHTML, /data-who="Pic Mới"/); assert.match(moved('vmProgSum').innerHTML, /1\/2 PIC<\/b> còn ASIN chờ quyết định/); assert.match(moved('vmPics').innerHTML, /Cả team/);
  assert.match(again('vmFlow').innerHTML, /Hỏi giá VM <span class="vm-round">Vòng 2<\/span><\/b><small>1 ASIN trả giá: gửi file/, 'every PIC has answered: the next round'); assert.match(again('vmActs').innerHTML, /Chỉ tải ASIN trả giá \(1\)/);
});
test('every row has the button for how the SKU sells, also for somebody who can change nothing', async () => {
  db = sample(); const table = (await open(''))('vmTable').innerHTML, n = r => (table.match(r) || []).length; assert.ok(n(/data-row=/g) > 3); assert.equal(n(/data-trend=/g), n(/data-row=/g));
});
test('the picture card: on the SKU, the ASIN and the name of a row, open and closed; the page does without the pictures', async () => {
  for(const more of [{}, {vm_lists: [CLOSED], vm_list_lines: [line('SK01'), line('SK02')]}]) for(const broken of [null, 'keepa_products']){
    db = {...sample(), ...more}; fail = broken; const table = (await open(''))('vmTable').innerHTML; fail = null;
    const row = table.match(/<tr[^>]* data-row=[^]*?<\/tr>/)[0], asin = row.match(/data-pid="([^"]+)"/)[1];
    assert.ok(row.split(`data-pid="${asin}"`).length - 1 >= 3); assert.ok(row.includes(`href="https://www.amazon.com/dp/${asin}"`));
  }
});
test('the table: every column is in the row or opens under it', () => {
  const code = source('js/vm-deal.js'), keys = s => [...s.matchAll(/\['([a-zA-Z0-9]+)', '/g)].map(m => m[1]), part = (from, to) => cut(code, from, to);
  const full = {list: keys(part('const COLS = [', '\nconst usd')), deal: keys(part('const DEAL_COLS = [', '// what the PICs ask for')), ask: keys(part('const ASK_COLS = [', '\nconst columnsOf'))};
  const detail = part('const DETAIL = {', '\nconst kindOf');
  for(const [kind, next] of [['list', 'deal'], ['deal', 'ask'], ['ask', '\0']]){
    const at = detail.indexOf(kind + ': ['), end = detail.indexOf('\n  ' + next + ': ['), own = detail.slice(at, end < 0 ? undefined : end);
    assert.ok(full[kind].length > 6); for(const k of full[kind]) assert.ok(['sku', 'start'].includes(k) || own.includes(`'${k}'`), `${kind}: ${k}`);
  }
});
test('Range chạy: the ranges that may start in the month are on the page, the leader makes them there', async () => {
  const ev = (id, name, slots) => ({id, name, start_date: '2027-01-05', end_date: '2027-01-15', slots, version: 1});
  const at = async (role, deal_events, more = {}) => { db = {...sample(), deal_events, ...more}; const box = (await open(role))('vmEv'); return {html: box.innerHTML, hidden: box.hidden}; };
  const two = [ev(1, 'NYNU', [{start: '2027-01-05', end: '2027-01-08'}, {start: '2027-01-11', end: '2027-01-15'}]), ev(2, 'Whole', []), {...ev(3, 'Other month', []), start_date: '2027-02-01', end_date: '2027-02-05'}];
  const a = await at('lead', two); assert.deepEqual([...a.html.matchAll(/ev-tag"><b>([^<]+)<\/b> ([^<]+)</g)].map(m => m[1] + ' ' + m[2]), ['05/01–08/01 NYNU', '05/01–15/01 Whole', '11/01–15/01 NYNU']); assert.match(a.html, /data-act="events"/);
  const p = await at('Pic A', two); assert.doesNotMatch(p.html, /data-act=/); assert.equal((await at('Pic A', [])).hidden, true); assert.match((await at('lead', [])).html, /Chưa có range nào.*data-act="events"/);
});
test('4.3 the page: the event of each ASIN, for everybody, open and closed', async () => {
  const EVENT = {id: 7, name: 'Example <event>', start_date: '2027-01-05', end_date: '2027-01-15', slots: [], version: 1}, items = [{month: '2027-01-01', ...it('SK01', {event_id: 7})}];
  for(const more of [{}, {vm_lists: [CLOSED], vm_list_lines: [line('SK01'), line('SK02')]}]) for(const role of ['lead', '']){
    db = {...sample(), deal_events: [EVENT], vm_list_items: items, ...more};
    const table = (await open(role))('vmTable').innerHTML; assert.equal(table.match(/Example <event>/g).length, 1); assert.match(table, /data-row="SK01"[^]*?Example <event>/);
  }
});
test('4.2 REQ-37: the month cannot change while the file is made, and can again afterwards', async () => {
  db = {...sample(), vm_lists: [CLOSED], vm_list_lines: [line('SK01')]}; const $ = await open('lead');
  let go, got = []; const book = {utils: {aoa_to_sheet: a => ({a}), book_new: () => ({}), book_append_sheet: (wb, ws) => { wb.ws = ws; }}, writeFile: (wb, name) => got.push([name, wb.ws.a.length])};
  globalThis.ttXLSX = () => new Promise(ok => { go = () => ok(book); });
  $('vmTop').onclick({target: {closest: () => ({dataset: {act: 'file'}})}});
  assert.equal($('vmMonth').disabled, true, 'locked meanwhile');
  go(); for(let i = 0; i < 50 && !got.length; i++) await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  assert.deepEqual(got, [['Yes4All_VM_deal_2027-01.xlsx', 2]]); assert.equal($('vmMonth').disabled, false, 'free again');
});
