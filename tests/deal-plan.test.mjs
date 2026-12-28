// Kế hoạch deal: the rules of the plan (deal-rules.js) on the real calculator (deal-calc.js) and the real CM3 formula (v3.js).
// Run: node --test tests/deal-plan.test.mjs   (no browser, no network). Every SKU and number here is invented.
// The database side is in tests/deal-plan.test.sql; the 15 days before a deal that runs already in tests/deal-calc.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPLIFT } from './uplift-stand.mjs';
import { test } from 'node:test';

const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const run = code => (0, eval)(code);
globalThis.window = globalThis;
run(source('js/deal-calc.js')); run(source('js/deal-rules.js'));
const v3 = source('js/v3.js'), from = v3.indexOf('const R_LB'), fn = v3.indexOf('function cm3Calc'), end = v3.indexOf('\n}', fn) + 2;
assert.ok(from > 0 && fn > from);
const cm3Calc = run(`(() => { ${v3.slice(from, end)} return cm3Calc; })()`);
const R = globalThis.DealRules, DC = globalThis.DealCalc;

const COST = {sku: 'AAA1', lane: 'DI', fob: 7, duty: .2, weight_lb: 10, cbm: .03, asp_canon: 30, rev_di: 14, rev_ds: 18, rev_spt: 12};
const FACTS = {uplift: UPLIFT, sku: 'AAA1', channel: 'DI', cost: COST, adsRate: .07, unitsPerDay: 10, unitsFrom: '2026-12-10', unitsTo: '2026-12-24', priceNow: 30, priceSource: 'Buy Box (Keepa)'};
const DEAL = {sku: 'AAA1', type: 'Best Deal', start_date: '2027-01-05', end_date: '2027-01-15', price: 25, funding: 1.5, event_id: null, status: 'New', promo_link: null, promo_code: null, note: null, reason: null};
const FORM = {...DEAL, price: '25', funding: '1.5', event_id: '', promo_link: '', promo_code: '', note: '', reason: ''};
const work = (facts, deal = {}, saved = null) => R.work({...FACTS, ...facts}, {...DEAL, ...deal}, saved, DC, cm3Calc);
const stored = (facts, deal = {}) => R.money({id: 1, version: 1, removed_at: null, ...DEAL, ...deal, ...work(facts, deal).numbers});
const near = (a, b, tol = .005) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${a} is not ${b}`);

test('E03-REQ-01, 03, 04: the sample deal as columns of the plan', () => {
  const d = stored();
  near(d.cm3_deal, .50); near(d.cm3_normal, 3.04); near(d.max_funding, 2.17, 1e-9);
  assert.deepEqual([d.units, d.gmv, d.cost, d.days, d.uplift_discount, d.uplift_type, d.price_now, d.lane], [151, 3775, 226.5, 11, 1.1, 1.25, 30, 'DI']);
  assert.deepEqual(d.missing, []); assert.deepEqual(R.labels(d), []); assert.equal(R.month(d), '2027-01'); assert.equal(R.needsReason(d), false);
});
test('E03-REQ-02, 20, 25: the form', () => {
  const errors = over => R.read({...FORM, ...over}, DC).errors;
  assert.deepEqual(R.read(FORM, DC), {deal: DEAL, errors: []});
  assert.deepEqual(R.read({...FORM, sku: ' aaa1 ', price: '25,5', event_id: '7', status: 'Live', promo_link: ' https://example.com/a ', reason: ' x '}, DC).deal, {...DEAL, price: 25.5, event_id: 7, status: 'Live', promo_link: 'https://example.com/a', reason: 'x'});
  assert.equal(R.TYPES.length, 6); R.TYPES.forEach(type => assert.deepEqual(errors({type}), []));
  [[{type: 'VM Deal'}, 'Loại deal'], [{type: ''}, 'Loại deal'], [{sku: ' '}, 'SKU'], [{price: '0'}, 'Giá deal'], [{price: '2e1'}, 'Giá deal'], [{price: '1.234,5'}, 'Giá deal'], [{price: ''}, 'Giá deal'], [{funding: ''}, 'Funding'], [{funding: '-1'}, 'Funding'], [{funding: '25.01'}, 'Funding'],
    [{end_date: '2027-01-04'}, 'Ngày kết thúc'], [{start_date: ''}, 'Ngày bắt đầu'], [{promo_link: 'javascript:alert(1)'}, 'Link promo'], [{promo_link: 'https://a b'}, 'Link promo']].forEach(([over, field]) => {
    const e = errors(over); assert.equal(e.length, 1, JSON.stringify(over) + e); assert.ok(e[0].startsWith(field + ':'), e[0]); });
  assert.deepEqual(errors({funding: '0'}), []); assert.deepEqual(errors({funding: '25'}), []);
});
test('E03-REQ-05: a negative CM3 needs a reason; a rounding rest is no loss', () => {
  const d = stored({}, {funding: 3});
  near(d.cm3_deal, -.62); assert.equal(R.needsReason(d), true); assert.deepEqual(R.labels(d), ['còn thiếu lý do']);
  assert.equal(R.needsReason({...d, reason: '  '}), true); assert.equal(R.needsReason({...d, reason: 'clear stock'}), false);
  const zero = R.work(FACTS, DEAL, null, {compute: () => ({ok: true, missing: [], cm3Deal: -1e-12, cm3Normal: 1})}, cm3Calc).numbers;
  assert.ok(Object.is(zero.cm3_deal, 0)); assert.equal(R.needsReason({...zero, reason: null}), false);
  assert.equal(R.needsReason({cm3_deal: null, reason: null}), false);
});
test('E03-REQ-06: what is missing is named, the rest is there', () => {
  const noCost = stored({cost: {...COST, fob: null, asp_canon: 0}}), noPrice = stored({priceNow: null}), neither = stored({cost: null, priceNow: null});
  assert.deepEqual(R.labels(noCost), ['thiếu cost: FOB, RRP']); assert.deepEqual([noCost.cm3_deal, noCost.lane, noCost.units, noCost.cost], [null, null, 151, 226.5]);
  assert.deepEqual(R.labels(noPrice), ['thiếu giá đang bán']); assert.deepEqual([noPrice.units, noPrice.gmv, noPrice.cost], [null, null, null]); near(noPrice.cm3_deal, .50);
  assert.equal(neither.missing.length, 2); assert.match(neither.missing[0], /^thiếu cost/); assert.equal(neither.missing[1], 'thiếu giá đang bán');
});
test('E03-REQ-07: cost or price that came later, on the average, price and Ads stored with the deal', () => {
  const noCost = stored({cost: null}, {funding: 3}), later = {...FACTS, unitsPerDay: 99, adsRate: .5, priceNow: 50};
  const f = R.fill(noCost, later, DC, cm3Calc);
  assert.equal(f.more, true); near(f.row.cm3_deal, -.62); assert.deepEqual([f.row.units, f.row.units_per_day, f.row.price_now, f.row.ads_rate, f.row.lane], [151, 10, 30, .07, 'DI']);
  assert.deepEqual(R.labels(f.row), ['còn thiếu lý do']);
  const noPrice = stored({priceNow: null}), g = R.fill(noPrice, {...later, cost: {...COST, fob: 1}}, DC, cm3Calc);
  assert.equal(g.more, true); assert.deepEqual([g.row.price_now, g.row.units_per_day, g.row.uplift_discount], [50, 10, 2.5]); assert.equal(g.row.units, Math.round(10 * 11 * 2.5 * 1.25)); near(g.row.cost, g.row.units * 1.5);
  assert.equal(g.row.cm3_deal, noPrice.cm3_deal, 'the CM3 that was stored stays');
  assert.deepEqual(R.fill(noPrice, {...later, cost: null}, DC, cm3Calc).row.missing, [], 'nor does a cost that is gone since bring a label back');
  const still = R.fill(noCost, {...later, cost: {...COST, fob: null}}, DC, cm3Calc);
  assert.equal(still.more, false); assert.deepEqual(still.row.missing, ['thiếu cost: FOB']);
  assert.deepEqual(R.fill(noCost, null, DC, cm3Calc), {row: noCost, more: false});
});
test('E03-REQ-09: a deal that runs keeps its average, price and Ads; the cost is the one of now', () => {
  const old = stored(), now = {unitsPerDay: 50, unitsFrom: '2027-01-01', unitsTo: '2027-01-07', adsRate: .3, priceNow: 26};
  const r = work({...now, cost: {...COST, fob: 8}}, {end_date: '2027-01-08'}, old).numbers;
  assert.equal(r.units, Math.round(10 * 4 * 1.1 * 1.25)); assert.deepEqual([r.units_per_day, r.units_from, r.price_now, r.price_source, r.ads_rate], [10, '2026-12-10', 30, 'Buy Box (Keepa)', .07]);
  assert.ok(r.cm3_deal < old.cm3_deal - 1);
  const noPrice = work(now, {}, stored({priceNow: null})).numbers;
  assert.deepEqual([noPrice.price_now, noPrice.units_per_day], [26, 10], 'what was not stored is taken now');
});
test('the Ads % typed for a deal: it moves the CM3 of the deal, not that of a normal day, and is stored', () => {
  const plain = work().numbers, typed = R.work({...FACTS, mktRate: .1}, DEAL, null, DC, cm3Calc);
  assert.equal(typed.numbers.ads_rate, .1); assert.equal(typed.numbers.cm3_normal, plain.cm3_normal); near(plain.cm3_deal - typed.numbers.cm3_deal, 30 * .03 * .985, .02);
  const p = typed.parts; near(p.before - p.promo - p.mkt, typed.numbers.cm3_deal, 1e-5); near(p.before, work().parts.before, 1e-9);
  // once it runs, the stored one stays, and a normal day keeps the 90 days
  const later = work({}, {end_date: '2027-01-08'}, R.money({...DEAL, ...typed.numbers})).numbers; assert.equal(later.ads_rate, .1); near(later.cm3_deal, typed.numbers.cm3_deal, 1e-6); near(later.cm3_normal, plain.cm3_normal, 1e-6);
  [['', null, false], [' 4,5 ', .045, false], ['2.9', .029, false], ['0', 0, false], ['100', 1, false], ['100.1', null, true], ['-1', null, true], ['1.234', null, true], ['x', null, true]].forEach(([t, rate, bad]) => { const a = R.adsPart(t); assert.deepEqual([a.rate, !!a.error], [rate, bad], t); });
});
test('a deal typed half: CM3 without type and days, that of a normal day without a price', () => {
  const half = over => R.preview(FACTS, {...DEAL, type: '', start_date: '', end_date: '', ...over}, DC, cm3Calc), full = work();
  const a = half({}); assert.equal(a.numbers.cm3_deal, full.numbers.cm3_deal); assert.deepEqual(a.parts, full.parts); assert.deepEqual([a.numbers.units, a.numbers.uplift_type, a.numbers.uplift_discount], [null, null, null]);
  assert.equal(half({funding: NaN}).numbers.cm3_deal, work({}, {funding: 0}).numbers.cm3_deal);
  const none = half({price: NaN, funding: NaN}); assert.deepEqual([none.numbers.cm3_deal, none.numbers.max_funding, none.parts], [null, null, null]); assert.deepEqual([none.numbers.cm3_normal, none.numbers.normal_price, none.numbers.ads_rate, none.numbers.price_now], [full.numbers.cm3_normal, 30, .07, 30]);
  assert.deepEqual(R.preview({...FACTS, cost: null}, DEAL, DC, cm3Calc).numbers.missing.length, 1); assert.equal(R.preview(null, DEAL, DC, cm3Calc).ok, false);
});
test('the CM3 as one sum: what stands in it', () => {
  const f = {usd: v => (v < 0 ? '-' : '') + Math.abs(v).toFixed(2), pct: v => (v * 100).toFixed(1) + '%', round: v => String(Math.round(v))};
  const show = (r, over = {}) => R.cm3Cells({...r, price: 25, funding: 1.5, had: .029, asks: true, gmv: 3775, total: 226.5, units: 'why', ...over}, f, 'thiếu'), c = show(work()).cells;
  assert.deepEqual([c.MktPct, c.Promo, c.Cm3Val, c.Hint, c.Label, c.AdsPct, show(work()).kind], ['12.0%', '1.50', '0.50', '90 ngày qua 2.9%', 'Lời mỗi unit', '', 'ok']); near(+c.Before - +c.Promo - +c.MktCost, +c.Cm3Val, .011);
  assert.ok(/lời <b>10\.1%/.test(c.Facts) && c.Facts.includes('không lỗ <b>2.17</b>') && c.Facts.includes('<b>151 unit</b>, GMV $3775, tổng funding $227'), c.Facts);
  assert.equal(show(work(), {had: .07}).cells.Hint, '', 'the 90 days are named only when they differ'); assert.equal(show(work(), {asks: false}).cells.AdsPct, '(7.0%)');
  const loss = show(work({}, {funding: 3}), {funding: 3}); assert.deepEqual([loss.kind, loss.cells.Label, loss.cells.Cm3Val], ['bad', 'Lỗ mỗi unit', '-0.62']);
  const spt = show(work({channel: 'SPT DOM', cost: {...COST, lane: 'SPT'}})).cells; assert.deepEqual([spt.MktPct, spt.Promo, spt.MktCost], ['—', '—', '—']); assert.equal(spt.Before, spt.Cm3Val); assert.ok(spt.Facts.includes('Lane SPT'));
  const lost = show(work({cost: null}), {cost: 'Thiếu cost: FOB'}); assert.deepEqual([lost.kind, lost.cells.Before, lost.cells.Cm3Val, lost.cells.MktPct, lost.cells.Cm3Pct, lost.cells.Label], ['', 'thiếu', 'thiếu', '—', '', 'Lời hay lỗ']); assert.ok(lost.cells.Facts.startsWith('<span>Thiếu cost: FOB'));
  assert.ok(show(work({priceNow: null})).cells.Facts.includes('Dự kiến bán: why'));
  for(const id of ['vo', 'dpf']) for(const asks of [true, false]){ const html = R.cm3Rows(id, asks); [...Object.keys(c), 'Now'].forEach(k => assert.equal(html.split(`id="${id}${k}"`).length, 2, id + k)); assert.equal(html.includes('<input'), asks); }
  const now = (p, n) => R.againstNow(p, n, f); assert.deepEqual([now(25, null), now(27, 30), now(33, 30), now(30, 30)], ['thiếu giá đang bán', 'giảm 10.0% so với giá đang bán 30.00', 'cao hơn 10.0% so với giá đang bán 30.00', 'bằng giá đang bán 30.00']);
});
test('E03-REQ-08: only the six inputs ask for new numbers', () => {
  assert.equal(R.sameInputs({...DEAL, note: 'x', status: 'Live', reason: 'y', event_id: 3}, stored()), true);
  Object.entries({sku: 'BBB2', type: 'PED', start_date: '2027-01-04', end_date: '2027-01-16', price: 24, funding: 0}).forEach(([f, v]) => assert.equal(R.sameInputs({...DEAL, [f]: v}, stored()), false, f));
});
test('E03-REQ-54, 55: US Pacific days', () => {
  const now = new Date('2027-01-05T09:00:00+07:00');
  assert.equal(R.today(now), '2027-01-04'); assert.equal(R.started(DEAL, R.today(now)), false); assert.equal(R.started(DEAL, '2027-01-05'), true);
  assert.equal(R.loadAt('2027-01-05', now), now); assert.equal(R.loadAt('2027-01-04', now), now);
  ['2027-01-03', '2026-07-01'].forEach(d => assert.equal(R.today(R.loadAt(d, now)), d));
});
test('E03-REQ-10: deals of the same SKU on the same days', () => {
  const coupon = {id: 1, sku: 'AAA1', type: 'Coupon', start_date: '2027-01-05', end_date: '2027-01-10', status: 'New', removed_at: null}, deal = (a, b, more) => ({...DEAL, start_date: '2027-01-' + a, end_date: '2027-01-' + b, ...more});
  const n = (list, d, id = null) => R.overlaps(list, d, id).length;
  assert.deepEqual(R.overlaps([coupon], deal('08', '14'), null), [coupon]); assert.equal(n([coupon], deal('11', '14')), 0); assert.equal(n([coupon], deal('10', '14')), 1); assert.equal(n([coupon], deal('01', '05')), 1); assert.equal(n([coupon], deal('01', '31')), 1);
  [{status: 'Cancelled'}, {status: 'Rejected'}, {removed_at: '2026-12-25'}, {sku: 'BBB2'}].forEach(x => assert.equal(n([{...coupon, ...x}], deal('08', '14')), 0, JSON.stringify(x)));
  assert.equal(n([coupon], deal('08', '14'), 1), 0, 'not with itself'); assert.equal(n([coupon], deal('08', '14', {status: 'Cancelled'})), 0, 'a cancelled deal overlaps with nothing');
});
test('E03-REQ-26: when the latest deal ended', () => {
  const d = (id, end_date, more) => ({id, sku: 'AAA1', end_date, status: 'Completed', removed_at: null, ...more});
  const list = [d(1, '2026-12-01'), d(2, '2026-12-10'), d(3, '2026-12-25'), d(4, '2026-12-20', {status: 'Rejected'}), d(5, '2026-12-21', {removed_at: 'x'}), d(6, '2026-12-22', {sku: 'BBB2'}), d(7, '2026-12-19', {status: 'Cancelled'})];
  assert.equal(R.lastEnd(list, 'AAA1', '2026-12-25', null), '2026-12-10'); assert.equal(R.lastEnd(list, 'AAA1', '2026-12-25', 2), '2026-12-01'); assert.equal(R.lastEnd(list, 'CCC3', '2026-12-25', null), null);
});
test('E03-REQ-22: old and new value of what changed', () => {
  const a = {...stored(), event: null}, b = {...a, price: 24, event: 'NYNU', missing: ['thiếu cost: FOB']};
  assert.deepEqual(R.diff(a, b), [['price', 25, 24], ['event', null, 'NYNU'], ['missing', null, 'thiếu cost: FOB']]);
  assert.ok(R.diff(null, a).some(([f, x, y]) => f === 'price' && x === null && y === 25)); assert.deepEqual(R.diff(a, a), []);
});
test('Range chạy: as many as needed, up to the limit the database has too', () => {
  const slots = Array.from({length: 12}, (_, i) => ({start: `2027-01-${String(i + 5).padStart(2, '0')}`, end: `2027-01-${String(i + 5).padStart(2, '0')}`})), r = R.readEvent({name: 'Example', start_date: '2027-01-05', end_date: '2027-01-20', slots}, [], null);
  assert.deepEqual(r.errors, []); assert.equal(r.event.slots.length, 12);
  const most = +readFileSync(new URL('../js/event-pick.js', import.meta.url), 'utf8').match(/MOST = (\d+)/)[1], sql = readFileSync(new URL('../sql/supabase_deal_plan.sql', import.meta.url), 'utf8');
  assert.deepEqual([...new Set([...sql.matchAll(/jsonb_array_length\((?:v_)?slots\) (?:<=|>) (\d+)/g)].map(m => +m[1]))], [most]);
});
test('E03-REQ-13, 14: events', () => {
  const none = {start: '', end: ''}, form = {name: ' NYNU  2027 ', start_date: '2027-01-05', end_date: '2027-01-15', slots: [{start: '2027-01-05', end: '2027-01-08'}, none, {start: '2027-01-15', end: '2027-01-15'}]}, others = [{id: 4, name: 'nynu 2027'}];
  const r = R.readEvent(form, [], null); assert.deepEqual(r.errors, []); assert.equal(r.event.name, 'NYNU 2027'); assert.equal(r.event.slots.length, 2);
  const why = (over, list = [], id = null) => R.readEvent({...form, ...over}, list, id).errors;
  assert.deepEqual(why({}, others), ['Tên event: đã có event "nynu 2027"']); assert.deepEqual(why({}, others, 4), []);
  assert.ok(why({name: ' '})[0].startsWith('Tên event')); assert.ok(why({end_date: '2027-01-04', slots: []})[0].startsWith('Ngày kết thúc: trước'));
  assert.deepEqual(why({slots: [none, {start: '2027-01-14', end: '2027-01-16'}, none]}), ['Range chạy 2: nằm ngoài ngày của event']); assert.equal(why({slots: [{start: '2027-01-04', end: '2027-01-06'}]}).length, 1);
  assert.equal(why({slots: [{start: '2027-01-08', end: ''}]}).length, 1); assert.equal(why({slots: [{start: '2027-01-08', end: '2027-01-07'}]}).length, 1);
});

// ---------------- budget (3.2): one Main PL "Line A" unless said, target promo 1,000 and Ads 2,000 ----------------
const PL = {pl: 'Line A', ads_target: 2000, promo_target: 1000, ads_spent: 0, promo_spent: 0, ads_per_day: 0};
const SKUS = {AAA1: {main_pl: 'Line A', channel: 'DI'}, SPT1: {main_pl: 'Line A', channel: 'AVC SPT'}, BBB1: {main_pl: 'Line B', channel: null}};
const deal = (o = {}) => ({id: 1, sku: 'AAA1', type: 'Best Deal', status: 'New', removed_at: null, request_at: null, units: 100, start_date: '2027-01-06', end_date: '2027-01-15', cost: 1000, ...o});
const budget = (pls, deals = [], {month = '2027-01', through = '2027-01-10', today = '2027-01-11'} = {}) => R.budget({month, through, months: [], pls: pls.map(p => ({...PL, ...p}))}, deals, d => SKUS[d.sku] || {}, today);
const lineA = (...a) => budget(...a).pls.find(p => p.pl === 'Line A');

test('E03-REQ-27, 32: the four levels; equal to the target is not over', () => {
  const level = (promo, ads) => lineA([{promo_spent: promo, ads_spent: ads}]).level;
  assert.equal(level(1000, 2000), 'Trong ngân sách');
  assert.equal(level(1200, 1500), 'Vượt promo, còn trong MKT');
  assert.equal(level(900, 2300), 'Vượt MKT do ads');
  assert.equal(level(1200, 2000), 'Vượt cả hai');
  assert.equal(level(1000.01, 1000), 'Vượt promo, còn trong MKT');
  assert.equal(level(999.9000000001 + .1, 2000), 'Trong ngân sách');   // a rounding rest is not over
});
test('E03-REQ-32: the stretch target is not looked at', () => {
  assert.equal(lineA([{promo_spent: 1200, stretch_ads: 9000, stretch_promo: 9000}]).level, 'Vượt promo, còn trong MKT');
});
test('E03-REQ-28, 29: a deal over two months', () => {
  const d = deal({start_date: '2027-01-27', end_date: '2027-02-05'}), at = {through: '2026-12-24', today: '2026-12-25'};
  const jan = lineA([{}], [d], at), feb = lineA([{}], [d], {...at, month: '2027-02'});
  near(jan.promo.expected, 500, 1e-9); near(feb.promo.expected, 500, 1e-9);
  assert.deepEqual([jan.deals[0].days, feb.deals[0].days], [5, 5]);
  assert.equal(lineA([{}], [d], {...at, month: '2027-03'}).deals.length, 0);
  assert.deepEqual(R.months(d), ['2027-01', '2027-02']); assert.deepEqual(R.months({start_date: '2026-12-30', end_date: '2027-02-01'}), ['2026-12', '2027-01', '2027-02']);
});
test('E03-REQ-28, 30, 31: no day counts twice', () => {
  const p = lineA([{ads_spent: 300, ads_per_day: 40, promo_spent: 450}], [deal()]);
  assert.deepEqual([p.ads.spent, p.ads.left, p.ads.expected], [300, 840, 1140]);
  assert.deepEqual([p.promo.spent, p.promo.left, p.promo.expected], [450, 500, 950]);
  assert.deepEqual([p.mkt.spent, p.mkt.left, p.mkt.expected, p.mkt.target, p.mkt.diff], [750, 1340, 2090, 3000, -910]);
  assert.equal(p.level, 'Trong ngân sách');
  // the sales of yesterday are not in yet: the day before counts as spent, two days more are left
  near(lineA([{promo_spent: 450}], [deal()], {through: '2027-01-08'}).promo.left, 700, 1e-9);
});
test('E03-REQ-31: a month that is over, one to come, and no sales at all', () => {
  const over = budget([{ads_spent: 100, ads_per_day: 40, promo_spent: 70}], [deal()], {through: '2027-02-10', today: '2027-02-11'});
  assert.deepEqual([over.from, over.daysLeft, over.pls[0].ads.expected, over.pls[0].promo.expected, over.pls[0].deals.length], [null, 0, 100, 70, 0]);
  const last = budget([{ads_per_day: 40}], [], {through: '2027-01-30', today: '2027-01-31'}); assert.deepEqual([last.from, last.daysLeft], ['2027-01-31', 1]);
  const next = budget([{ads_per_day: 40}], [], {month: '2028-02'}); assert.deepEqual([next.from, next.to, next.daysLeft, next.pls[0].ads.expected], ['2028-02-01', '2028-02-29', 29, 1160]);
  assert.deepEqual(budget([{}], [], {through: null}).from, '2027-01-01');
});
test('E03-REQ-33: no target', () => {
  const none = 'Chưa có target, chưa so được';
  assert.equal(lineA([{ads_target: 0, promo_target: 0, promo_spent: 500}]).level, none);
  assert.equal(budget([], [deal()]).pls[0].level, none);
  assert.equal(lineA([{promo_target: 0, promo_spent: 1}]).level, 'Vượt promo, còn trong MKT');   // a target for Ads only is a target
});
test('E03-REQ-34, 35: which deals count', () => {
  const all = [deal(), deal({id: 2, removed_at: 'x', cost: 7}), deal({id: 3, status: 'Cancelled', cost: 7}), deal({id: 4, status: 'Rejected', cost: 7}),
    deal({id: 5, request_at: 'x', start_date: '2027-01-12', end_date: '2027-01-13', cost: 7}), deal({id: 6, seen_at: null, start_date: '2027-01-11', end_date: '2027-01-20', cost: 200}), deal({id: 7, units: null, cost: null})];
  const p = lineA([{}], all);
  near(p.promo.left, 707, 1e-9); assert.deepEqual(p.deals.map(x => x.deal.id), [1, 5, 6]);   // also with an open question of the leader, or never looked at
  assert.deepEqual(p.out.map(x => [x.deal.id, x.why]), [[7, 'chưa có unit dự kiến']]);
});
test('E03-REQ-56: a deal of an SPT SKU is left out', () => {
  const p = lineA([{}], [deal(), deal({id: 2, sku: 'SPT1'}), deal({id: 3, sku: 'BBB1'})]);
  near(p.promo.left, 500, 1e-9); assert.deepEqual([p.deals.length, p.out.length], [1, 0]);
});
test('a deal of a hidden SKU is named, not counted, and makes no PL of its own', () => {
  const at = {month: '2027-01', through: '2027-01-10', months: []}, hidden = () => ({main_pl: 'Line A', channel: 'DI', hidden: true});
  const p = R.budget({...at, pls: [PL]}, [deal()], hidden, '2027-01-11').pls[0];
  assert.deepEqual([p.promo.left, p.deals.length, p.out.map(x => x.why)], [0, 0, ['SKU đang ẩn']]);
  assert.deepEqual(R.budget({...at, pls: []}, [deal()], hidden, '2027-01-11').pls, []);
});
test('E03-REQ-37: the parts add up, the worst PL first', () => {
  const b = budget([{pl: 'Line C', ads_target: 0, promo_target: 0}, {ads_spent: 10, promo_spent: 20}, {pl: 'Line B', promo_spent: 5000}], [deal(), deal({id: 2, sku: 'BBB1'})]);
  assert.deepEqual(b.pls.map(p => p.pl), ['Line B', 'Line A', 'Line C']);
  b.pls.forEach(p => { near(p.deals.reduce((t, x) => t + x.cost, 0), p.promo.left, 1e-9); near(p.ads.expected + p.promo.expected, p.mkt.expected, 1e-9); });
});
test('the review: where it stands, only for a deal that is not over', () => {
  const at = '2027-01-01', d = {...stored(), request_at: null, ok_at: null, seen_at: null, start_date: '2027-01-05', end_date: '2027-01-10', status: 'New', removed_at: null}, fine = {...d, ok_at: 'x', seen_at: 'x'}, said = {...d, seen_at: 'x', said_at: 'x'}, open = {...said, request_at: 'x'};
  assert.deepEqual([d, open, said, fine, {...d, seen_at: 'x'}, {...d, vm: true}, {...d, old: {}}, {...open, status: 'Cancelled'}, {...said, removed_at: 'x'}].map(x => R.review(x, at)), ['Cần duyệt', 'Đang góp ý', 'PIC đã phản hồi', 'Đã duyệt', ...Array(5).fill('')]);
  // the same while it runs, up to its last day; then all is closed and only the OK stays
  assert.deepEqual([d, open, said, fine].map(x => R.review(x, '2027-01-10')), ['Cần duyệt', 'Đang góp ý', 'PIC đã phản hồi', 'Đã duyệt']); assert.deepEqual([d, open, said, fine].map(x => R.review(x, '2027-01-11')), ['', '', '', 'Đã duyệt']);
  assert.deepEqual([d, said, open, fine, {...d, seen_at: 'x'}, {...said, vm: true}].map(x => R.canOk(x, at)), [true, true, true, false, false, false]); assert.deepEqual(['2027-01-10', '2027-01-11'].map(day => R.canOk(said, day)), [true, false]);
  assert.deepEqual([d, open, fine].map(R.labels), [[], [], []]);   // the labels of the plan are another thing
});
test('the talk about a deal: who said what, and what an edit changed', () => {
  assert.deepEqual(R.talk({action: 'ask', said: 'too dear', undid: null}), {who: 'lead', did: 'góp ý', text: 'too dear', moves: []});
  assert.deepEqual(R.talk({action: 'reply', said: 'season', undid: 'ask'}), {who: 'pic', did: 'trả lời', text: 'season', moves: []});
  assert.deepEqual(R.talk({action: 'edit', undid: 'ok', old_value: {price: 25, units: 100, note: null}, new_value: {price: 24, units: 120, note: 'n'}}), {who: 'pic', did: 'sửa deal sau khi đã duyệt', text: '', moves: [['price', 25, 24]]});
  for(const action of ['create', 'edit', 'fill', 'remove']) assert.equal(R.talk({action, undid: null, old_value: null, new_value: {price: 1}}), null, action);
  assert.equal(R.talk({action: 'return', new_value: {return_reason: 'old way'}}).text, 'old way');   // a row of before 28/12/2026
});

test('promo already spent this month: all PLs together, as a part of the target', () => {
  const used = pls => R.promoUsed({pls: pls.map(p => ({...PL, ...p}))});
  assert.deepEqual(used([{promo_spent: 250}, {pl: 'Line B', promo_spent: 500, promo_target: 500}]), {spent: 750, target: 1500, share: .5, over: false});
  assert.equal(used([{promo_spent: 1000}]).over, false); assert.equal(used([{promo_spent: 1000.01}]).over, true);
  assert.deepEqual(used([{promo_spent: 40, promo_target: 0}]), {spent: 40, target: 0, share: null, over: false});
  assert.deepEqual(used([]), {spent: 0, target: 0, share: null, over: false});
});
test('a row of the old Excel plan as a row of the plan', () => {
  const cells = {asin: 'B000000001', type: 'VM Deal (Vendor Manager)', start_date: '2026-11-19', end_date: '2026-11-30', price: 20, price_now: 25, funding: 5, units: 0, gmv: 0, cost: 0, promo: 'BFCM 26', pic: 'A', inv_amz: 0};
  const row = (over, no = 7) => R.oldRow({row_no: no, sku: 'AAA1', cells: {...cells, ...over}}), d = row({});
  assert.deepEqual([d.id, d.sku, d.type, d.days, d.price, d.funding, d.units, d.cost, d.cm3_deal, d.promo_link, d.status], ['old 7', 'AAA1', 'VM Deal', 12, 20, 5, null, null, null, 'BFCM 26', null]);
  assert.deepEqual(d.old, {...cells, row_no: 7}); assert.deepEqual(R.labels(d), []); assert.ok(R.runs(d)); assert.equal(R.lacks(d), false);
  assert.equal(row({type: 'Coupon (ASC)'}).type, 'Coupon'); assert.equal(row({type: 'VPC - Vendor Powered Coupon'}).type, 'VPC'); assert.equal(row({type: 'Best Deal'}).type, 'Best Deal');
  assert.equal(R.runs(row({status: 'Rejected'})), false);
  assert.equal(row({end_date: '2026-11-31'}).end_date, '2026-11-30');   // a day November does not have
  [{start_date: undefined}, {end_date: '#VALUE!'}, {end_date: '2026-11-01'}, {start_date: '2026-13-01'}].forEach(over => assert.equal(row(over), null, JSON.stringify(over)));
  const bad = row({price: -5, price_now: 0, funding: '#VALUE!'}); assert.deepEqual([bad.price, bad.price_now, bad.funding, bad.old.price], [null, null, null, -5]);
  assert.deepEqual(R.overlaps([d], {...DEAL, start_date: '2026-11-30', end_date: '2026-12-02'}, null), [d]);
});
test('the budget of a PIC and of a Main PL', () => {
  const row = (pl, pic, promo) => ({pl, pic, ads_target: 10, promo_target: 100, ads_spent: 1, promo_spent: promo, ads_per_day: 1}), all = row('L1', undefined, 50); delete all.pic; all.promo_target = 200;
  const sums = {month: '2037-03', through: '2037-03-10', months: [], pls: [all, {...row('', undefined, 5)}], parts: [row('L1', 'A', 20), row('L1', 'B', 30), row('', '', 5)]};
  const promo = (pl, pic, of = sums) => R.promoUsed(R.scope(of, pl, pic).sums).spent;
  assert.deepEqual([promo('', ''), promo('L1', ''), promo('', 'A'), promo('L1', 'B'), promo('-', ''), promo('', '-'), promo('L2', '')], [55, 50, 20, 30, 5, 5, 0]);
  const a = R.scope(sums, '', 'A'); assert.equal(a.byPic, true); assert.deepEqual([a.has({main_pl: ' L1 ', pic: 'A'}), a.has({main_pl: 'L1', pic: 'B'}), a.has({})], [true, false, false]);
  assert.deepEqual([R.scope(sums, '-', '').has({}), R.scope(sums, '', '-').has({pic: null}), R.scope(sums, '', '').has({pic: 'B'})], [true, true, true]);
  assert.deepEqual([promo([], ['A', 'B']), promo(['L1', '-'], []), promo(['L1'], ['A', '-']), promo(['L2'], ['A'])], [50, 55, 20, 0]);
  const two = R.scope(sums, [], ['A', 'B']); assert.deepEqual([two.sums.pls.length, two.sums.pls[0].promo_target, two.has({main_pl: 'L1', pic: 'B'}), two.has({main_pl: 'L1'})], [1, 200, true, false]);   // a PL of both is one line
  assert.equal(sums.parts[0].promo_spent, 20);   // the answer itself is not touched
  const {parts, ...before} = sums, old = R.scope(before, '', 'A');   // a database without the parts: the numbers of every PIC, and it says so
  assert.equal(old.byPic, false); assert.equal(promo('', 'A', before), 55); assert.equal(old.has({main_pl: 'L1', pic: 'B'}), true);
});
