// VM deal page: the rules (vm-list.js) with the real AMS / MOC of the Inventory tab (inventory.js), and the page itself (vm-deal.js).
// Run: node --test tests/vm-list.test.mjs   (no browser, no network: a small stand-in database)
// Every SKU and number here is invented.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const run = code => (0, eval)(code);
const cut = (code, from, to) => { const a = code.indexOf(from), b = code.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return code.slice(a, b); };

// ---------------- stand-ins ----------------
let store = new Map();   // localStorage
let db = {}, fail = null, calls = [];
function query(name, all){
  let rows = [...all], cols = null;
  const q = {select: c => { cols = !c || c === '*' ? null : c.split(','); return q; }, eq: (f, v) => { rows = rows.filter(r => r[f] === v); return q; },
    order: (f, o) => { rows.sort((a, b) => (a[f] < b[f] ? -1 : a[f] > b[f] ? 1 : 0) * (o && o.ascending === false ? -1 : 1)); return q; }, limit: n => { rows = rows.slice(0, n); return q; }, range: (a, b) => { rows = rows.slice(a, b + 1); return q; },
    then: (ok, bad) => Promise.resolve(fail === name ? {data: null, error: new Error('read failed')} : {data: rows.map(r => cols ? Object.fromEntries(cols.map(c => [c, r[c]])) : r), error: null}).then(ok, bad)};
  return q;
}
const RPC = {
  sales_date_bounds: () => [{max_date: db.sales.reduce((m, r) => r.date > m ? r.date : m, '') || null}],
  sales_trend_by_sku: a => db.sales.filter(r => r.date >= a.p_from && r.date <= a.p_to && (!a.p_skus || a.p_skus.includes(r.sku))).map(r => ({period: r.date, sku: r.sku, units: r.units})),
};
globalThis.sb = {from: t => query(t, db[t] || []), rpc: (n, args) => { calls.push(n); return query(n, RPC[n](args || {})); }};
globalThis.localStorage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)};
Object.assign(globalThis, {window: globalThis, addEventListener(){}, document: {baseURI: new URL("../", import.meta.url).href, getElementById: () => null, addEventListener(){}, createElement: () => ({}), head: {appendChild(){}}}});
const dash = source('dashboard.js');
run(cut(dash, 'const SHOW_INACTIVE_SKUS', 'function monthLabel(') + cut(dash, 'const PAGE_ASK', '// Months that have a target'));
const rpcAll = (n, p) => fetchAllRows(o => sb.rpc(n, p));
const selectAll = (t, build) => fetchAllRows(() => build(sb.from(t).select('*')));
globalThis.V2 = {clearMemo(){}, h: {rpcAll, selectAll, selectPar: selectAll, esc: v => String(v ?? ''), toast(){}, matchGS: r => matchGS(r), missingSchema: () => false}};
globalThis.ROWS = []; globalThis.GS = {};
run(cut(source('v2.js'), 'let plMap', 'V2.matchGS = matchGS'));   // the real quick-search match
run(source('inventory.js'));
run(source('vm-list.js'));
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
  sb.rpc = (n, a) => { const q = rpc(n, a), then = q.then; if(a && a.p_grain === 'week') q.then = (ok, bad) => gate.then(() => then(ok, bad)); return q; };
  try { const loading = INV._load(); await page(); go(); await loading; INV._compute(); assert.ok(INV._state.sales, 'its sales arrived last'); } finally { sb.rpc = rpc; }
  assert.equal(INV._state.rows.length, 10, 'loading: it still gets its rows');
});
test('one formula: MOC 3M and its parts are computed in inventory.js only', () => {
  const rules = source('vm-list.js') + source('vm-deal.js'), inv = source('inventory.js');
  assert.doesNotMatch(rules, /OOS_SHARE|median|\* 30|\/ (a|r)\.ams/);
  assert.equal(inv.match(/tot \/ a\.ams/g).length, 1);
  assert.equal(inv.match(/a\.sellable_on_hand_units \|\| 0/g).length, 1);
});

// ---------------- the page ----------------
function fakePage(){
  const byId = new Map();
  const make = id => { let html = ''; const el = {id, hidden: false, disabled: false, value: '', textContent: '', dataset: {}, insertAdjacentHTML(_, h){ html = h + html; }, querySelector: () => ({focus(){}}),
    get innerHTML(){ return html; }, set innerHTML(v){ html = v; for(const m of v.matchAll(/\bid="([^"]+)"/g)) make(m[1]); }}; byId.set(id, el); return el; };
  make('view-vm');
  return id => byId.get(id) || null;
}
async function open(){
  const $ = fakePage(); globalThis.document = {getElementById: $}; globalThis.ttIsLead = () => true; globalThis.ttMyPic = () => '';
  const real = Date; globalThis.Date = class extends real { constructor(...a){ super(...(a.length ? a : ['2026-12-25T10:00:00+07:00'])); } static now(){ return new real('2026-12-25T10:00:00+07:00').getTime(); } };
  const log = console.error; console.error = () => {};
  try { run(source('vm-deal.js')); globalThis.VMD.render(); for(let i = 0; i < 500 && $('vmReload').disabled; i++) await new Promise(r => setImmediate(r)); }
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
  for(const [what, name] of [['sales_trend_by_sku', 'số bán'], ['sales_date_bounds', 'số bán'], ['inventory_sellable', 'tồn kho'], ['amz_inventory_asin', 'tồn kho'], ['incoming_detail', 'hàng về'], ['skus', 'danh sách SKU']]){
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
