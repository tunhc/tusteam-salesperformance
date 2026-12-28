// Deal calculator (deal-calc.js): CM3, units and funding of a SKU at one deal price.
// Run: node --test tests/deal-calc.test.mjs   (no browser, no network: the real v2.js, v3.js and market.js on a small stand-in database)
// Every SKU and number here is invented.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPLIFT } from './uplift-stand.mjs';
import { afterEach, beforeEach, mock, test } from 'node:test';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const run = code => (0, eval)(code);
const cut = (code, from, to) => { const a = code.indexOf(from), b = code.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return code.slice(a, b); };

// ---------------- stand-ins for the browser and Supabase ----------------
const els = new Map(), el = id => { if(!els.has(id)) els.set(id, {value: '', innerHTML: '', textContent: '', dataset: {}, querySelector: () => null}); return els.get(id); };
let scripts = [], scriptFails = false;
Object.assign(globalThis, {window: globalThis, ROWS: [], addEventListener(){}, localStorage: {getItem: () => null, setItem(){}}, location: {hostname: 'example.test', search: '', hash: ''},
  document: {createElement: () => ({}), getElementById: el, querySelector: () => null, querySelectorAll: () => [], addEventListener(){},
    head: {appendChild(s){ if(!s.src) return; const file = s.src.split('?')[0]; scripts.push(file);
      setImmediate(() => { if(scriptFails) return s.onerror(new Error('offline')); run(source(file)); s.onload(); }); }}}});

let db;   // {skus, keepa_prices, keepa_products, sales_daily, cost: cm3_inputs rows, fail: a table or function whose read fails}
function reply(name, rows){ return db.fail === name ? {data: null, error: new Error('read failed: ' + name)} : {data: rows, error: null}; }
function query(name, all){
  let rows = [...all], cols = null;   // cols: the columns asked for, cut out when the query resolves; null = all
  const only = r => cols ? Object.fromEntries(cols.filter(c => c in r).map(c => [c, r[c]])) : r;
  const q = {select: c => { cols = !c || c === '*' ? null : c.split(',').map(x => x.trim()); return q; }, eq: (f, v) => keep(r => r[f] === v), in: (f, v) => keep(r => v.includes(r[f])), ilike: () => q, lt: (f, v) => keep(r => r[f] < v), gt: (f, v) => keep(r => r[f] > v),
    order: (f, o) => { rows.sort((a, b) => (a[f] < b[f] ? -1 : a[f] > b[f] ? 1 : 0) * (o && o.ascending === false ? -1 : 1)); return q; },
    limit: n => { rows = rows.slice(0, n); return q; }, range: (a, b) => { rows = rows.slice(a, b + 1); return q; },
    then: (ok, bad) => Promise.resolve(reply(name, rows.map(only))).then(ok, bad)};
  const keep = f => { rows = rows.filter(f); return q; };
  return q;
}
const RPC = {
  cm3_inputs: a => db.cost.filter(c => c.sku === a.p_sku),
  sales_date_bounds: () => [{max_date: db.sales_daily.reduce((m, r) => r.date > m ? r.date : m, '')}],
  sales_trend: a => {
    const by = new Map();
    db.sales_daily.filter(r => r.date >= a.p_from && r.date <= a.p_to && a.p_skus.includes(r.sku)).forEach(r => {
      const period = a.p_grain === 'day' ? r.date : r.date.slice(0, 7) + '-01', t = by.get(period) || {period, units: 0, gmv: 0, ads: 0, promo: 0};
      ['units', 'gmv', 'ads', 'promo'].forEach(f => { t[f] += r[f] || 0; }); by.set(period, t);
    });
    return [...by.values()];
  },
  sales_trend_by_sku: () => [], forecast_baseline_months: () => [], inventory_snapshot_dates: () => [],
};
const TRACKING = {uplift_models: [{id: 1, model: {}}], deal_events: [], targets_weekly: [], incoming_detail: [], price_reference: [{sku: 'AAA1', rrp_ref: 35}]};   // what Tracking Target reads as well
globalThis.sb = {from: t => query(t, db[t] || TRACKING[t]), rpc: (name, args) => query(name, RPC[name](args))};
const dash = source('js/dashboard.js');
run(cut(dash, 'function addDaysIso(', '// Supabase/PostgREST caps') + cut(dash, 'const PAGE_ASK', '// Months that have a target') + dash.match(/function todayISO\(\)\{[^]*?\n\}/)[0]);
run(source('js/v2.js')); run(source('js/v3.js'));
run(source('js/market.js').replace(/\}\)\(\);\s*$/, 'root.marketCalc = {CALC, calcLoad, calcCompute, D, mergeKeepaProducts};\n})();'));
V2.h.draw = () => {};
const DC = await V2.dealCalc(); DC.importEngine = async () => UPLIFT.engine;

// ---------------- the sample SKU ----------------
const COST = {sku: 'AAA1', lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12};
const DEAL = {sku: 'AAA1', price: 25, funding: 3, type: 'VM Deal', start: '2027-01-05', end: '2027-01-15'};
const NOW = new Date('2026-12-20T09:00:00+07:00');   // 09:00 in Vietnam = still 19/12 in US Pacific
const day = n => new Date(Date.UTC(2026, 11, 19 - n)).toISOString().slice(0, 10);   // n days before the US day in progress
const sold = (from, to, units, more = {}) => Array.from({length: to - from + 1}, (_, i) => ({sku: 'AAA1', date: day(from + i), units, gmv: units * 30, ads: 0, promo: 0, ...more}));
const facts = (over = {}) => ({uplift: UPLIFT, cost: COST, adsRate: .07, unitsPerDay: 10, priceNow: 30, priceSource: 'Buy Box (Keepa)', ...over});
const calc = (over = {}, input = {}) => DC.compute(facts(over), {...DEAL, ...input}, V3.cm3Calc);
const cost = over => ({cost: {...COST, ...over}});
const near = (a, b, tol = .005) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${a} is not ${b}`);

beforeEach(() => {
  db = {skus: [{sku: 'AAA1', asin: 'B0TEST0001', channel: 'DI'}, {sku: 'BBB2', asin: null, channel: null}], cost: [COST], keepa_prices: [{asin: 'B0TEST0001', sku: 'AAA1', buybox_current: 30}], keepa_products: [],
    sales_daily: [...sold(1, 15, 10, {ads: 21}), ...sold(0, 0, 2, {ads: 4.2})]};   // 15 full days, then 2 units so far today
  V2.clearMemo(); scripts = []; scriptFails = false; els.clear();
  mock.timers.enable({apis: ['Date'], now: NOW});
});
afterEach(() => { mock.timers.reset(); mock.restoreAll(); delete V2.state.priceCheck; });   // also when a test fails half way

// ---------------- numbers ----------------
test('E02-REQ-01, 02, 06, 07, 12, 14: the sample deal, from the page call to the numbers', async () => {
  const r = await (await V2.dealCalc()).quote(DEAL);
  assert.equal(r.ok, true); assert.deepEqual(r.missing, []);
  near(r.cm3Deal, -.62); near(r.cm3DealPct, -.025, .0005); near(r.cm3DealPct, r.cm3Deal / 25, 1e-12);
  assert.equal(r.days, 11); assert.equal(r.unitsPerDay, 10); assert.equal(r.upliftDiscount, 1.1); assert.equal(r.upliftType, 1.2);
  assert.equal(r.units, 145); assert.equal(r.gmv, 3625); assert.equal(r.totalFunding, 435);
  near(r.adsRate, .07, 1e-12); assert.equal(r.priceNow, 30); near(r.maxFunding, 2.17, 1e-9);
  assert.deepEqual([r.lane, r.unitsFrom, r.unitsTo], ['DI', day(15), day(1)]);
});
test('E03-REQ-55: with a moment of its first day, a deal that runs already gets the average of the 15 days before it', async () => {
  const at = n => new Date(day(n) + 'T20:00:00Z'), latest = await DC.load('AAA1');
  db.sales_daily = [...sold(0, 3, 50, {ads: 105}), ...sold(4, 18, 10, {ads: 21}), ...sold(19, 40, 90, {ads: 189})]; V2.clearMemo();
  const r = await DC.load('AAA1', at(3));
  assert.deepEqual([r.unitsPerDay, r.unitsFrom, r.unitsTo], [10, day(18), day(4)]); assert.equal(r.priceNow, latest.priceNow); near(r.adsRate, .07, 1e-12);
  db.sales_daily = [...sold(0, 10, 50, {ads: 105}), ...sold(121, 135, 8, {ads: 1000})]; V2.clearMemo();
  const old = await DC.load('AAA1', at(120));
  assert.deepEqual([old.unitsPerDay, old.unitsFrom], [8, day(135)], 'also when it started more than 90 days ago'); near(old.adsRate, .07, 1e-12);
});
test('E02-REQ-03, 04: Ads % of the last 90 days, not rounded; 7% without GMV', async () => {
  const ads = async (gmv, spent) => { V2.clearMemo(); db.sales_daily = [{sku: 'AAA1', date: day(0), units: 1, gmv: 0, ads: 0}, {sku: 'AAA1', date: day(89), units: 1, gmv, ads: spent}, {sku: 'AAA1', date: day(90), units: 1, gmv: 5000, ads: 5000}]; return DC.quote(DEAL); };
  const a = await ads(10000, 700), b = await ads(10000, 1400), c = await ads(9000, 700);
  near(a.adsRate, .07, 1e-12); near(b.adsRate, .14, 1e-12); near(c.adsRate, 700 / 9000, 1e-12);
  assert.ok(b.cm3Deal < a.cm3Deal && b.cm3Normal < a.cm3Normal);
  db.sales_daily.forEach(r => { r.sku = 'BBB2'; }); V2.clearMemo();
  const none = await DC.load('AAA1', NOW);
  assert.equal(none.adsRate, .07); assert.equal(none.unitsPerDay, 0);
});
test('E02-REQ-05: normal CM3 at the RRP of the cost source, no funding', () => {
  const r = calc();
  near(r.cm3Normal, 3.04); near(r.cm3NormalPct, .101, .0005); assert.equal(r.normalPrice, 30);
  assert.equal(calc({}, {price: 20, funding: 5}).cm3Normal, r.cm3Normal);
});
test('E02-REQ-02, 05: CM3 of lanes DS and SPT, against numbers worked out by hand from the cost stack', () => {
  const ds = calc(cost({lane: 'DS'})), spt = calc(cost({lane: 'SPT'})), rich = calc(cost({lane: 'DS', rev_ds: 24}), {price: 40, funding: 2});
  near(ds.cm3Normal, -1.1687, 1e-4); near(ds.cm3Deal, -4.1687, 1e-4); assert.equal(ds.maxFunding, 0);
  near(rich.cm3Deal, 1.9763, 1e-4); assert.equal(rich.maxFunding, 3.97);
  near(spt.cm3Normal, 3.6137, 1e-4); near(spt.cm3Deal, 3.6137, 1e-4);   // SPT: neither the deal price nor the funding is in its formula
});
test('E02-REQ-07: 15 complete US days, a day without sales is 0', async () => {
  const f = await DC.load('AAA1', NOW);
  assert.equal(f.unitsPerDay, 10); assert.deepEqual([f.unitsFrom, f.unitsTo], [day(15), day(1)]);
  // the SKU stopped selling 5 days ago while the team went on: it falls towards 0
  db.sales_daily = [...sold(6, 30, 15), {sku: 'BBB2', date: day(1), units: 4, gmv: 40, ads: 0}]; V2.clearMemo();
  near((await DC.load('AAA1', NOW)).unitsPerDay, 10, 1e-12);
  // a day with ads only is not a day with sales
  db.sales_daily = [...sold(2, 16, 10), ...sold(1, 1, 0, {ads: 9})]; V2.clearMemo();
  assert.deepEqual([(await DC.load('AAA1', NOW)).unitsTo, (await DC.load('AAA1', NOW)).unitsPerDay], [day(2), 10]);
});
test('more units returned than sold in the 15 days: 0 a day, never below; Ads % stays 7%, never a negative rate', async () => {
  db.sales_daily = [...sold(1, 14, 1, {ads: 5}), ...sold(15, 15, -40)];   // GMV of the 90 days is below 0, with Ads spent
  const f = await DC.load('AAA1', NOW);
  assert.equal(f.unitsPerDay, 0); assert.equal(f.adsRate, .07);
  const r = await DC.quote(DEAL); assert.deepEqual([r.units, r.gmv, r.totalFunding], [0, 0, 0]);
});
test('E02-REQ-07: only the final number of units is rounded', () => {
  assert.equal(calc({unitsPerDay: 1 / 3}, {type: 'Price Discount', price: 30, end: '2027-01-07'}).units, 1);
  assert.equal(calc({unitsPerDay: .5}, {type: 'Price Discount', price: 30, end: '2027-01-05'}).units, 1);
  assert.equal(calc({unitsPerDay: .5}, {type: 'Lightning Deal', price: 27, end: '2027-01-07'}).units, 2);   // 2.475; rounding before the uplifts gives 3
  assert.equal(calc({unitsPerDay: 0}).units, 0);
});
test('E02-REQ-10, 11: Buy Box, then the 7-day price, then "thiếu giá đang bán"', async () => {
  const price = async rows => { db.keepa_prices = rows; V2.clearMemo(); const f = await DC.load('AAA1', NOW); return [f.priceNow, f.priceSource]; };
  db.sales_daily = [...sold(0, 6, 1, {gmv: 28}), ...sold(7, 20, 1, {gmv: 99})];
  assert.deepEqual(await price([{asin: 'B0TEST0001', sku: 'AAA1', buybox_current: 31}, {asin: 'B0TEST0009', sku: 'AAA1', buybox_current: 40}]), [31, 'Buy Box (Keepa)']);
  assert.deepEqual(await price([{asin: 'B0TEST0009', sku: 'AAA1', buybox_current: 40}]), [40, 'Buy Box (Keepa)']);
  assert.deepEqual(await price([{asin: 'B0TEST0001', sku: 'AAA1', buybox_current: null}]), [28, 'ASP 7 ngày']);
  db.sales_daily = sold(0, 1, 1, {ads: 2.1});   // 2 units in 7 days: the dashboard takes no price from fewer than 3
  assert.deepEqual(await price([]), [null, null]);
  const r = await DC.quote(DEAL);
  assert.deepEqual(r.missing, ['thiếu giá đang bán']);
  assert.deepEqual([r.units, r.gmv, r.totalFunding, r.upliftDiscount], [null, null, null, null]);
  near(r.cm3Deal, -.62); near(r.cm3Normal, 3.04);
});
test('Tracking Target still loads the price maps itself', async () => {
  db.keepa_prices = [{asin: 'B0TEST0001', sku: 'AAA1', buybox_current: 31, keepa_updated_at: '2026-12-18'}, {asin: 'B0TEST0009', sku: 'BBB2', buybox_current: 40, keepa_updated_at: '2026-12-17'}, {asin: 'B0TEST0008', sku: 'BBB2', buybox_current: 41, keepa_updated_at: '2026-12-16'}];
  el('fMonth').value = '2026-12-01'; let card = el('supplyCard');
  mock.method(document, 'querySelector', s => { const c = s === '#supplyCard' ? card : null; if(c) card = null; return c; });   // there to start the load, gone when it would be drawn
  V2.renderTrackingExtras([]);   // the real lsLoad
  for(let i = 0; i < 200 && !V2.state.priceCheck; i++) await new Promise(setImmediate);
  const P = V2.state.priceCheck; assert.equal(P.loaded, true); assert.equal(P.keepaAt, '2026-12-18');
  const now = r => { const {cur, ref} = V2.priceNow(r); return [cur, ref]; };
  assert.deepEqual([now({sku: 'AAA1', asin: 'B0TEST0001'}), now({sku: 'BBB2', rrp: 45})], [[31, 35], [40, 45]]);
});
test('the price rule still reads the maps of Tracking Target when none are given', () => {
  const r = {sku: 'AAA1', asin: 'B0TEST0001'};
  assert.equal(V2.priceNow(r).cur, null);
  V2.state.priceCheck = V2.priceMaps([{asin: 'B0TEST0001', sku: 'AAA1', buybox_current: 33}]);
  assert.equal(V2.priceNow(r).cur, 33); assert.equal(V2.priceNow(r, V2.priceMaps([])).cur, null);
});

// ---------------- two Keepa sources, one price ----------------
// the price of AAA1 as Tracking Target shows it, through the real lsLoad; a new month each time, or the page keeps what it has loaded
let month = 0;
async function trackingPrice(r = {sku: 'AAA1', asin: 'B0TEST0001'}){
  delete V2.state.priceCheck; V2.clearMemo();
  el('fMonth').value = `${2030 + Math.floor(month / 12)}-${String(month++ % 12 + 1).padStart(2, '0')}-01`; let card = el('supplyCard');
  const q = mock.method(document, 'querySelector', s => { const c = s === '#supplyCard' ? card : null; if(c) card = null; return c; });
  V2.renderTrackingExtras([]);
  for(let i = 0; i < 200 && !V2.state.priceCheck; i++) await new Promise(setImmediate);
  q.mock.restore(); assert.ok(V2.state.priceCheck, 'Tracking Target did not load');
  const p = V2.priceNow({...r, sig: {units7: 7, asp7: 28}}); return [p.cur, p.curSrc];
}
const OLD = '2026-12-17T12:19:00', NEW = '2026-12-19T13:06:00+00:00';   // as the API returns them: no time zone in keepa_prices
const file = (buybox_current, keepa_updated_at = OLD, more) => [{asin: 'B0TEST0001', sku: 'AAA1', buybox_current, keepa_updated_at, ...more}];
const api = (buybox, keepa_last_update = NEW, more) => [{asin: 'B0TEST0001', buybox, keepa_last_update, no_listing: false, ...more}];
const BB = 'Buy Box (Keepa)', ASP = 'ASP 7 ngày';
const SOURCES = [
  ['the newer API row wins', file(30), api(24), [24, BB]],
  ['the older API row loses', file(30, '2026-12-19T13:06:00'), api(24, '2026-12-18T13:06:00+00:00'), [30, BB]],
  ['a time without a zone is UTC: 13:06 is after 12:59 UTC', file(30, '2026-12-19T13:06:00'), api(24, '2026-12-19T12:59:00+00:00'), [30, BB]],
  ['the same moment keeps the export', file(30, '2026-12-19T13:06:00'), api(24), [30, BB]],
  ['newer without a Buy Box: the 7-day price, not the older Buy Box', file(30), api(null), [28, ASP]],
  ['older without a Buy Box changes nothing', file(30, '2026-12-20T00:00:00'), api(null), [30, BB]],
  ['the export has no Buy Box, the newer API row has', file(null), api(24), [24, BB]],
  ['only in the export', file(30), [], [30, BB]],
  ['only in the API', [], api(24), [24, BB]],
  ['only in the API, without a Buy Box', [], api(null), [28, ASP]],
  ['in neither', [], [], [28, ASP]],
  ['a product Keepa has no listing for does not count', file(30), api(null, NEW, {no_listing: true}), [30, BB]],
];
test('Buy Box from the newer of keepa_prices and keepa_products, in the calculator and in Tracking Target', async () => {
  db.sales_daily = sold(0, 6, 1, {gmv: 28});
  for(const [name, prices, products, want] of SOURCES){
    Object.assign(db, {keepa_prices: prices, keepa_products: products}); V2.clearMemo();
    const f = await DC.load('AAA1', NOW);
    assert.deepEqual([f.priceNow, f.priceSource], want, 'calculator: ' + name);
    assert.deepEqual(await trackingPrice(), want, 'Tracking Target: ' + name);
  }
});
test('a SKU without an ASIN on the dashboard gets the newer price of the ASIN the export names', async () => {
  db.skus[0].asin = null; db.sales_daily = sold(0, 6, 1, {gmv: 28}); db.keepa_prices = file(30);
  for(const [buybox, want] of [[24, [24, BB]], [null, [28, ASP]]]){
    db.keepa_products = api(buybox); V2.clearMemo();
    const f = await DC.load('AAA1', NOW);
    assert.deepEqual([f.priceNow, f.priceSource], want); assert.deepEqual(await trackingPrice({sku: 'AAA1'}), want);
  }
});
test('the newer price sets the discount uplift of the deal', async () => {
  assert.equal((await DC.quote(DEAL)).upliftDiscount, 1.1);   // 25 against 30
  db.keepa_products = api(25); const r = await DC.quote(DEAL);
  assert.equal(r.upliftDiscount, 1); assert.equal(r.units, 132); near(r.cm3Deal, -.62);   // 10 a day x 11 days x 1.2; CM3 does not move
});
test('the Market tab picks the same Buy Box', () => {
  for(const [name, prices, products] of SOURCES){
    marketCalc.D.keepa = new Map(prices.map(r => [r.asin, r])); marketCalc.D.kx = {prod: new Map(products.map(p => [p.asin, p]))};
    marketCalc.mergeKeepaProducts();
    const mk = marketCalc.D.keepa.get('B0TEST0001'), tt = V2.priceMaps(prices, products).kByAsin.get('B0TEST0001');
    assert.equal(mk && mk.buybox_current, tt && tt.buybox_current, name);
  }
});
test('keepa_products cannot be read: the calculator says so, Tracking Target opens on the export prices', async () => {
  const warn = mock.method(console, 'warn', () => {});
  db.keepa_products = api(24); db.fail = 'keepa_products';
  await assert.rejects(DC.load('AAA1', NOW), {message: 'read failed: keepa_products'});
  assert.deepEqual(await trackingPrice(), [30, BB]);
  assert.ok(warn.mock.calls.some(c => c.arguments[0] === 'keepa_products'));
});

test('E02-REQ-13: funding stays in $ per unit, % is only for display', () => {
  const r = calc({}, {price: 30, funding: 3});
  assert.equal(r.funding, 3); near(r.fundingPct, .1, 1e-12); assert.equal(r.totalFunding, r.units * 3);
});
test('E02-REQ-15: maximum funding', () => {
  assert.equal(calc().maxFunding, 2.17);
  assert.ok(calc({}, {funding: 2.17}).cm3Deal >= 0); assert.ok(calc({}, {funding: 2.18}).cm3Deal < 0);
  const loss = calc({}, {price: 15, funding: 0}); assert.ok(loss.cm3Deal < 0); assert.equal(loss.maxFunding, 0);
  assert.equal(calc(cost({fob: null})).maxFunding, null);
  const spt = calc(cost({lane: 'SPT'})); assert.equal(spt.maxFunding, null); assert.equal(typeof spt.cm3Deal, 'number');
  // never above the deal price, whatever the formula says
  assert.equal(DC.compute(facts(), {...DEAL, price: 5.55}, () => ({cm3: 1})).maxFunding, 5.55);
});
test('the CM3 of a deal = what is left before promo and MKT, less both; a typed %MKT moves the deal, not a normal day', () => {
  for(const lane of ['DI', 'DS']) for(const mktRate of [undefined, 0, .05, .2]){
    const r = calc({...cost({lane}), mktRate}), p = r.parts, rate = mktRate ?? .07; near(p.before - p.promo - p.mkt, r.cm3Deal, 1e-9);
    assert.deepEqual([p.list, p.promo, r.adsRate], [30, 3, rate]); near(p.mkt, 30 * rate * .985, 30 * rate * .03 + 1e-9); near(r.cm3Normal, calc(cost({lane})).cm3Normal, 1e-12); near(p.before, calc(cost({lane})).parts.before, 1e-9);
  }
  assert.ok(calc({mktRate: 0}).maxFunding > calc().maxFunding); assert.equal(calc(cost({lane: 'SPT'})).parts, null); assert.equal(calc(cost({fob: null})).parts, null);
});
test('E02-REQ-16: missing cost is named, units stay', () => {
  const miss = c => { const r = calc(c); assert.deepEqual([r.units, r.gmv, r.totalFunding], [145, 3625, 435]); if(r.missing.length) assert.deepEqual([r.cm3Deal, r.cm3DealPct, r.cm3Normal, r.cm3NormalPct, r.maxFunding], [null, null, null, null, null]); return r.missing; };
  assert.deepEqual(miss({cost: null}), ['thiếu cost: lane, FOB, thuế, cân nặng, CBM, sell-in, RRP']);
  assert.deepEqual(miss(cost({lane: 'DS', rev_ds: null})), ['thiếu cost: sell-in DS']);
  assert.deepEqual(miss(cost({fob: null})), ['thiếu cost: FOB']); assert.deepEqual(miss(cost({fob: 0})), ['thiếu cost: FOB']); assert.deepEqual(miss(cost({fob: ''})), ['thiếu cost: FOB']);
  assert.deepEqual(miss(cost({asp_canon: 0})), ['thiếu cost: RRP']); assert.deepEqual(miss(cost({cbm: null})), ['thiếu cost: CBM']); assert.deepEqual(miss(cost({weight_lb: 0})), ['thiếu cost: cân nặng']);
  assert.deepEqual(miss(cost({duty: null})), ['thiếu cost: thuế']); assert.deepEqual(miss(cost({fob: null, asp_canon: null})), ['thiếu cost: FOB, RRP']);
  assert.deepEqual(miss(cost({lane: 'FBA'})), ['thiếu cost: lane']); assert.deepEqual(miss(cost({lane: null})), ['thiếu cost: lane']);
  assert.deepEqual(miss(cost({rev_ds: null, rev_spt: null})), []);   // only the sell-in of the SKU's own lane is needed
  const free = calc(cost({duty: 0})); assert.deepEqual(free.missing, []); assert.ok(free.cm3Deal > calc().cm3Deal);
});
test('E02-REQ-16: a SKU without a cost row, read from the database', async () => {
  db.cost = [];
  const r = await DC.quote(DEAL);
  assert.equal(r.cm3Deal, null); assert.equal(r.units, 145); assert.match(r.missing[0], /^thiếu cost: lane, FOB/);
});
test('E02-REQ-16: a channel outside DI, DS and SPT has no lane, whatever the stored row says', async () => {
  const lane = async (channel, stored) => { db.skus[0].channel = channel; db.cost = [{...COST, lane: stored}]; const r = await DC.quote(DEAL); assert.equal(r.units, 145); return [r.lane, r.cm3Deal == null, r.maxFunding, r.missing.join()]; };
  for(const stored of ['DI', 'DS', null]) for(const channel of ['FBA', ' fba ', 'FBA DI']) assert.deepEqual(await lane(channel, stored), [null, true, null, 'thiếu cost: lane'], channel + ' over ' + stored);
  // no channel, or one of the three: the lane of the cost row counts, as in the Market calculator
  for(const [channel, stored] of [[null, 'DS'], ['', 'DI'], ['  ', 'DI'], ['N/A', 'DI'], [' n/a ', 'DS'], ['DI', 'DS'], ['ds', 'DS']]) assert.deepEqual((await lane(channel, stored)).slice(0, 2), [stored, false], channel + ' over ' + stored);
  assert.deepEqual((await lane('SPT DOM', 'SPT')).slice(0, 2), ['SPT', false]);
  assert.deepEqual(DC.missingCost(COST, 'FBA'), ['lane']); assert.deepEqual(DC.missingCost(COST, 'DI'), []); assert.deepEqual(DC.missingCost(COST), []);
});
test('E02-REQ-24: a lane typed on the page counts whatever the channel', () => {
  const typed = {...COST, source: DC.PAGE};
  for(const channel of ['FBA', 'FBA DI', 'DS', null]){ assert.deepEqual(DC.missingCost(typed, channel), []); assert.equal(DC.laneOf(typed, channel), 'DI'); near(calc({cost: typed, channel}).cm3Normal, 3.04); }
  assert.deepEqual(DC.missingCost({...typed, lane: null}, 'FBA'), ['lane']); assert.deepEqual(DC.missingCost({...COST, source: 'V0 · test'}, 'FBA'), ['lane']);
});
test('an SKU typed with spaces around it is the same SKU', async () => {
  const typed = {...DEAL, sku: '  AAA1 '}, r = await DC.quote(typed);
  assert.equal(r.units, 145); near(r.cm3Deal, -.62); assert.equal(typed.sku, '  AAA1 ');
  assert.match((await DC.quote({...DEAL, sku: '   '})).errors[0], /^SKU/);
  const f = await DC.load(' AAA1 ', NOW); assert.equal(f.sku, 'AAA1'); assert.equal(f.unitsPerDay, 10);
});
test('E02-REQ-17: wrong input names the field and gives no number', async () => {
  const refused = async (over, field) => { const r = await DC.quote({...DEAL, ...over}); assert.deepEqual(Object.keys(r), ['ok', 'errors']); assert.equal(r.ok, false); assert.equal(r.errors.length, 1); assert.match(r.errors[0], field); assert.deepEqual(calc({}, over), r); };
  await refused({price: 0}, /^Giá deal/); await refused({price: '25'}, /^Giá deal/); await refused({price: NaN}, /^Giá deal/);
  await refused({funding: -1}, /^Funding/); await refused({type: 'Best Deal', funding: 30}, /^Funding/); assert.equal(calc({}, {funding: 30}).ok, true, 'the VM may fund more than the price that is left'); await refused({funding: null}, /^Funding/);
  await refused({end: '2027-01-04'}, /^Ngày kết thúc/); await refused({start: '2027-02-30', end: '2027-03-05'}, /^Ngày bắt đầu/); await refused({end: ''}, /^Ngày kết thúc/);
  await refused({type: 'Flash'}, /^Loại deal/); await refused({type: 'constructor'}, /^Loại deal/); await refused({sku: ''}, /^SKU/);
  assert.equal(DC.check({...DEAL, price: 0, funding: -1, type: ''}).length, 3); assert.deepEqual(DC.check({...DEAL, funding: 25, end: DEAL.start}), []);
  const unknown = {ok: false, errors: ['SKU: ZZZ9 không có trên dashboard']};
  assert.deepEqual(await DC.quote({...DEAL, sku: ' ZZZ9 '}), unknown);
  assert.equal(await DC.load('ZZZ9', NOW), null); assert.deepEqual(DC.compute(null, {...DEAL, sku: 'ZZZ9'}, V3.cm3Calc), unknown);
  assert.match(DC.compute(null, {...DEAL, price: 0}, V3.cm3Calc).errors.join(), /^Giá deal[^,]*$/);
});
test('a failed read is an error, not missing data', async () => {
  for(const name of ['skus', 'cm3_inputs', 'sales_date_bounds', 'sales_daily', 'sales_trend', 'keepa_prices', 'keepa_products']){ db.fail = name; V2.clearMemo(); await assert.rejects(DC.quote(DEAL), {message: 'read failed: ' + name}, name); }
  // the read works again: so does the next quote, without waiting
  db.fail = null; assert.equal((await DC.quote(DEAL)).units, 145);
});
test('a failed date read kept by the page does not block a quote', async () => {
  db.fail = 'sales_date_bounds'; V2.prefetch(); assert.equal(await V2.maxDateP(), null);
  db.fail = null; assert.equal(await V2.maxDateP(), null);   // what the page keeps for 10 minutes
  assert.equal((await DC.quote(DEAL)).units, 145);
});

// ---------------- one formula, reachable from every page ----------------
const openMarket = async row => { db.cost = [row]; V2.clearMemo(); els.clear(); marketCalc.CALC.sku = null; el('mkcHist'); await marketCalc.calcLoad('AAA1'); };
const marketCm3 = () => { const m = el('mkcCards').innerHTML.match(/<small>CM3 \/ unit<\/small><b[^>]*>(−?)\$([\d.]+)<\/b>/); return (m[1] ? '-' : '') + m[2]; };
test('E02-REQ-18: the same CM3 as the Market calculator at a price without promo; a deal: the customer pays the deal price, Ads are a part of the list price', async () => {
  const fixed = {'DI 25 3': '-0.62', 'DS 25 3': '-4.17', 'SPT 25 3': '3.61', 'DI 22 5.5': '-3.98', 'DS 22 5.5': '-7.53'};   // by hand from the sheet Formula_Usage v7.3
  for(const [lane, rev] of [['DI', 14], ['DS', 18], ['SPT', 12]]) for(const [price, funding] of [[25, 3], [30, 0], [22, 5.5]]){
    await openMarket({...COST, lane});
    assert.equal(el('mkcLane').value, lane); assert.equal(el('mkcAds').value, '7.0');
    Object.assign(el('mkcScale'), {value: '0'}); el('mkcPrice').value = String(price); el('mkcRev').value = String(rev); el('mkcPromo').value = String(funding / price * 100);
    marketCalc.calcCompute();
    const r = await DC.quote({...DEAL, price, funding});
    assert.equal(r.lane, lane); if(!funding || lane === 'SPT') assert.equal(marketCm3(), r.cm3Deal.toFixed(2), `${lane} ${price} ${funding}`);
    if(fixed[`${lane} ${price} ${funding}`]) assert.equal(r.cm3Deal.toFixed(2), fixed[`${lane} ${price} ${funding}`]);
  }
});
test('INV-2: the Market calculator opens a row of the new loader as it opened the old one', async () => {
  const opened = async row => { await openMarket(row); return [el('mkcLane').value, el('mkcRev').value, el('mkcPrice').value, marketCm3()]; };
  // no lane named anywhere: DI before, null now. A blank cost: 0 before, null now (tests/ingest-cm3.test.py)
  for(const over of [{}, {duty: 0}, {fob: 0}, {cbm: 0, weight_lb: 0}, {rev_ds: 0, rev_spt: 0}, {rev_di: 0}, {asp_canon: 0}]) for(const [before, now] of [['DI', null], ['DS', 'DS'], ['SPT', 'SPT']]){
    const old = {...COST, ...over, lane: before}, fresh = {...old, ...Object.fromEntries(Object.keys(over).map(f => [f, null])), lane: now};
    const a = await opened(old), b = await opened(fresh);
    assert.equal(a[0], before); assert.deepEqual(b, a, before + ' ' + JSON.stringify(over));
  }
});
test('E02-REQ-01: deal-calc.js is fetched once, and again after a failure', async () => {
  delete globalThis.DealCalc; run(source('js/v2.js'));   // a page just opened
  mock.method(console, 'error', () => {});
  scriptFails = true; await assert.rejects(V2.dealCalc(), /Không tải được bộ tính/);
  scriptFails = false; const [a, b] = await Promise.all([V2.dealCalc(), V2.dealCalc()]);
  assert.equal(a, b); assert.equal(typeof a.quote, 'function'); assert.deepEqual(scripts, ['js/deal-calc.js', 'js/deal-calc.js']);
  a.importEngine = async () => UPLIFT.engine; assert.equal((await a.quote(DEAL)).units, 145);
});

test('the CM3 of many SKUs at once rests on the same numbers as one SKU, with or without the right to read every cost', async () => {
  const skus = db.skus.map(s => s.sku), one = new Map(); for(const s of skus) one.set(s, await DC.facts(s, NOW));
  const to = RPC.sales_date_bounds()[0].max_date;
  RPC.sales_by_sku = a => { assert.equal(a.p_to, to); assert.equal((new Date(a.p_to) - new Date(a.p_from)) / 864e5, 89);
    return skus.map(sku => ({sku, ...RPC.sales_trend({...a, p_grain: 'day', p_skus: [sku]}).reduce((t, r) => ({gmv: t.gmv + r.gmv, ads: t.ads + r.ads}), {gmv: 0, ads: 0})})); };
  const same = m => { assert.deepEqual([...m.keys()].sort(), [...skus].sort()); skus.forEach(s => { const f = one.get(s), g = m.get(s); near(g.adsRate, f.adsRate, 1e-9); assert.equal(g.channel, f.channel); assert.deepEqual(g.cost, f.cost); }); };
  const rpc = sb.rpc; let costs = {data: null, error: new Error('no right')}; sb.rpc = (name, ...a) => name === 'sku_costs' ? Promise.resolve(costs) : rpc.call(sb, name, ...a);
  try {
    V2.clearMemo(); same(await DC.factsOf([...skus, skus[0], 'NOSUCH']));
    costs = {data: Object.fromEntries(db.cost.map(c => [c.sku, c])), error: null}; V2.clearMemo(); same(await DC.factsOf(skus));
  } finally { delete RPC.sales_by_sku; sb.rpc = rpc; }
});
