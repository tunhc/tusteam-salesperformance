// Deal calculator: CM3, units and funding of one SKU at one deal price. No screen.
// Any dashboard page:  const DC = await V2.dealCalc();
//   const r = await DC.quote({sku, price, funding, type, start: 'yyyy-mm-dd', end: 'yyyy-mm-dd'});   // funding in $ per unit
// Wrong input: {ok: false, errors: ['Giá deal: …']} and no number. Else {ok: true, missing: ['thiếu cost: FOB'], …numbers},
// a number that cannot be worked out being null. A failed read rejects the promise: it is never "missing" and never 0.
//
// No dates yet: start and end both null. CM3 and the maximum funding are there, days, units, GMV and total funding are null.
//
// The CM3 formula is V3.cm3Calc (v3.js) and the selling price is V2.priceNow (v2.js); neither is repeated here.
// The uplift factors come from the database (uplift_factor_sets, supabase_uplift_factors.sql), read by every load(): there are none in the code, and without them
// load() fails, so nobody gets units and nothing is saved. A leader changes them on Kế hoạch deal (deal-factors.js).
// The set in use may name a model (uplift_models, learned every month from the deals of the past): the uplift is then the formula of
// supabase/functions/_shared/uplift_engine.mjs and not the two tables. upliftDiscount is its part for the discount, upliftType all the rest, so that their product
// is the uplift as before; how = the parts, the range and how many deals of the SKU are behind it (null = the two tables, or factors stored with the deal).
// Several prices for one SKU: facts = await DC.load(sku) once, then DC.compute(facts, input, V3.cm3Calc) per price (null facts = unknown SKU, which compute refuses).
// cm3At is the CM3 at any price, Ads and promo rate, for what a deal really brought (deal-actual.js).
// check, missingCost, cm3At, discountUplift and compute are pure; load, facts and factors read Supabase. Tests: node --test tests/deal-calc.test.mjs
globalThis.DealCalc = (function(){
'use strict';

const LANES = ['DI', 'DS', 'SPT'], REV = {DI: 'rev_di', DS: 'rev_ds', SPT: 'rev_spt'};
const TYPES = ['Price Discount', 'Coupon', 'VPC', 'VM Deal', 'PED', 'Best Deal', 'Lightning Deal'];
const DISCOUNTS = ['0', '10', '20', '30', '40'];   // from this % off on; '0' = less than 10%
const NO_FACTORS = 'Chưa tải được hệ số uplift';
const PAGE = 'page';       // source of a cost typed on the page Chỉnh SKU (sku_cost_page in supabase_sku_cost.sql, COST_PAGE in ingest_v2.py)
const ADS_DEFAULT = .07;   // no GMV in 90 days: the same 7% as the Market calculator
const ENGINE = 'supabase/functions/_shared/uplift_engine.mjs';
const CLEAN = 60, PAID = .03, MIN_CLEAN = 10;   // units a day without promo: of the 60 days before, a day with promo up to 3% of its GMV; the same as RULE in the engine
const EPS = 1e-9;          // 1 − 27/30 is 0.0999…, and must count as 10%

const isNum = v => typeof v === 'number' && Number.isFinite(v);
// a cost as a number; blank = NaN, so that it is never taken for 0
const costOf = v => v == null || String(v).trim() === '' ? NaN : +v;

// ---------------- dates (day numbers in UTC: no time zone or DST can move a day) ----------------
const isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10);
const dayNo = iso => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && isoOf(dayNo(v)) === v;
const usToday = now => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);

// ---------------- rules ----------------
// what is wrong with the input, one line per field; [] = fine
function check(input){
  const {sku, price, funding, type, start, end} = input || {}, errors = [];
  if(typeof sku !== 'string' || !sku.trim()) errors.push('SKU: chưa có');
  const priceOk = isNum(price) && price > 0;
  if(!priceOk) errors.push('Giá deal: phải là số lớn hơn 0');
  if(!isNum(funding) || funding < 0) errors.push('Funding: phải là số $ mỗi unit, từ 0 trở lên');
  else if(priceOk && funding > price && type !== 'VM Deal') errors.push('Funding: không được cao hơn giá deal');
  if(!TYPES.includes(type)) errors.push('Loại deal: phải là một trong ' + TYPES.join(', '));
  if(start === null && end === null) return errors;   // no dates yet
  if(!isDate(start)) errors.push('Ngày bắt đầu: không phải ngày hợp lệ');
  if(!isDate(end)) errors.push('Ngày kết thúc: không phải ngày hợp lệ');
  else if(isDate(start) && end < start) errors.push('Ngày kết thúc: trước ngày bắt đầu');
  return errors;
}

// the lane of the cost row, as in the Market calculator; null when the row has none, or when the SKU's channel is filled with
// something else (FBA…; ingest.py writes a blank one as N/A): the row may still say DI from an older load, or from before the channel was edited.
// A lane typed on the page was chosen for the cost, so it counts whatever the channel
function laneOf(cost, channel){
  const c = String(channel || '').trim().toUpperCase(), lane = cost && cost.lane;
  return LANES.includes(lane) && (cost.source === PAGE || !c || c === 'N/A' || LANES.some(l => c.startsWith(l))) ? lane : null;
}
// names of the cost inputs a SKU has no value for; cost = its cm3_inputs row, or null; channel = skus.channel.
// 0 is no value, except for duty. Without a known lane nobody can say which sell-in is needed: it is named only when there is none at all.
function missingCost(cost, channel){
  const k = cost || {}, has = f => costOf(k[f]) > 0, lane = laneOf(cost, channel), known = lane != null, out = [];
  if(!known) out.push('lane');
  if(!has('fob')) out.push('FOB');
  if(!(costOf(k.duty) >= 0)) out.push('thuế');
  if(!has('weight_lb')) out.push('cân nặng');
  if(!has('cbm')) out.push('CBM');
  if(known ? !has(REV[lane]) : !LANES.some(l => has(REV[l]))) out.push(known ? 'sell-in ' + lane : 'sell-in');
  if(!has('asp_canon')) out.push('RRP');
  return out;
}

const fine = v => Math.round(v * 1e4) / 1e4;   // as stored with the deal: the units are worked out from the rounded factors, so anybody can check them
// the step of a discount (0.15 = 15% off) in a table of the factors: its key, null = no discount
function discountStep(off, table){
  return off <= EPS ? null : Object.keys(table).map(Number).filter(from => off >= from / 100 - EPS).reduce((a, b) => Math.max(a, b));
}
// at or above the selling price: 1
function discountUplift(off, table){
  const step = discountStep(off, table);
  return step === null ? 1 : table[step];
}

// highest funding per unit, in whole cents and at most the deal price, that keeps CM3 from going negative.
// CM3 only falls as funding rises, so the cents can be halved
function maxFunding(price, cm3At){
  const ok = cents => cm3At(cents / 100) >= -EPS;
  if(!ok(0)) return 0;
  let lo = 0, hi = Math.floor(price * 100 + 1e-6);
  while(lo < hi){ const mid = Math.ceil((lo + hi) / 2); if(ok(mid)) lo = mid; else hi = mid - 1; }
  return lo / 100;
}

// The CM3 per unit of a SKU that lacks no cost: (selling price, Ads and promo as parts of it) → $. Expected and real CM3 both come from here
function cm3At(cost, channel, cm3Calc){
  const lane = laneOf(cost, channel), k = {...cost};
  ['fob', 'duty', 'weight_lb', 'cbm', 'asp_canon', REV[lane]].forEach(f => { k[f] = +k[f]; });
  // sell-in per unit stays as it is: a deal lowers the selling price, not the price Amazon buys at
  return (price, adsRate, promoRate) => cm3Calc(k, lane, price, k[REV[lane]], adsRate, promoRate).cm3;
}

// facts = what load() returns, null = no such SKU; cm3Calc = V3.cm3Calc
// facts.uplift = the factors in use. facts.kept = {discount, type}: the factors stored with a deal that stay as they are (deal-rules.js), null = take the one in use
function compute(facts, input, cm3Calc){
  const errors = check(input);
  if(!errors.length && !facts) errors.push('SKU: ' + input.sku.trim() + ' không có trên dashboard');
  if(!errors.length && !facts.uplift && input.start !== null) errors.push(NO_FACTORS);
  if(errors.length) return {ok: false, errors};
  const {price, funding, type, start, end} = input, {cost, channel, adsRate, unitsPerDay, unitsFrom, unitsTo, priceNow, priceSource, uplift, kept} = facts;
  const model = uplift && uplift.model, days = start === null ? null : dayNo(end) - dayNo(start) + 1, off = priceNow > 0 ? 1 - price / priceNow : 0;
  const learned = model && days !== null ? uplift.engine.predict(model, {kind: uplift.engine.KIND[type], off: off > EPS ? off : 0, base: unitsPerDay, base60: facts.unitsClean ?? null, days, ...uplift.engine.saleShare(start, end, uplift.prime), sku: facts.sku, pl: facts.pl}) : null;
  const typeNow = !uplift ? null : model ? learned && fine(learned.other) : uplift.type[type], discountNow = !uplift ? null : model ? learned && fine(learned.discount) : discountUplift(off, uplift.discount);
  const missing = [], noCost = missingCost(cost, channel), lane = laneOf(cost, channel), hasPrice = priceNow > 0;
  const out = {ok: true, missing, lane, adsRate,
    normalPrice: null, cm3Normal: null, cm3NormalPct: null, cm3Deal: null, cm3DealPct: null, maxFunding: null,
    funding, fundingPct: funding / price, priceNow: hasPrice ? priceNow : null, priceSource: hasPrice ? priceSource : null,
    days, unitsPerDay, unitsFrom, unitsTo, upliftDiscount: null, upliftType: (kept && kept.type) ?? typeNow,
    units: null, gmv: null, totalFunding: null, how: null};
  if(noCost.length) missing.push('thiếu cost: ' + noCost.join(', '));
  else {
    const at = cm3At(cost, channel, cm3Calc), cm3 = (p, fund) => at(p, adsRate, fund / p), rrp = +cost.asp_canon;
    out.normalPrice = rrp; out.cm3Normal = cm3(rrp, 0); out.cm3NormalPct = out.cm3Normal / rrp;
    out.cm3Deal = cm3(price, funding); out.cm3DealPct = out.cm3Deal / price;
    if(lane !== 'SPT') out.maxFunding = maxFunding(price, f => cm3(price, f));   // SPT: funding is not in its CM3
  }
  if(!hasPrice) missing.push('thiếu giá đang bán');
  else {
    out.upliftDiscount = (kept && kept.discount) ?? discountNow;
    if(out.days !== null){
      out.units = Math.round(unitsPerDay * out.days * out.upliftDiscount * out.upliftType + 1e-6);
      out.gmv = out.units * price; out.totalFunding = out.units * funding;
      if(learned && !(kept && (kept.type ?? kept.discount ?? null) !== null)) out.how = {parts: learned.parts, deals: learned.n, deep: learned.deep, uplift: learned.uplift, low: learned.low, high: learned.high,
        unitsLow: learned.low === null ? null : Math.round(out.units * learned.low), unitsHigh: learned.high === null ? null : Math.round(out.units * learned.high)};
    }
  }
  return out;
}

// ---------------- data ----------------
// The factors in use, read each time: {id, type: {'Best Deal': 1.25, …}, discount: {'0': 1.05, '10': 1.1, …}}. Never a number of the code in their place: throws when they
// cannot be read, are not there yet or lack one. `cause` = what the database said
// a row of uplift_factor_sets → {id, type, discount} with the lines in the order of the page (the database has its own), or null when a factor is missing
function factorsOf(row){
  const part = (table, keys) => Object.fromEntries(keys.map(k => [k, (table || {})[k]])), out = row && {id: row.id, type: part(row.type, TYPES), discount: part(row.discount, DISCOUNTS), modelId: row.model_id ?? null};
  return out && [...Object.values(out.type), ...Object.values(out.discount)].every(v => isNum(v) && v > 0) ? out : null;
}
async function factors(){
  const fail = cause => { throw new Error(NO_FACTORS, {cause}); };
  let r;
  try { r = await sb.from('uplift_factor_sets').select('id,type,discount,model_id').order('id', {ascending: false}).limit(1); } catch(e){ fail(e); }
  if(r.error) fail(r.error);
  const set = factorsOf((r.data || [])[0]) || fail(new Error('uplift_factor_sets: no complete set'));
  if(set.modelId === null) return set;
  try { return await withModel(set); } catch(e){ return fail(e); }
}
// a set that names a model → the same with {model, engine, prime: the days of the events with "Prime" in their name}. Throws when any of it cannot be read: never the two tables in its place
let engineLoad = null;
const engine = () => engineLoad || (engineLoad = DealCalc.importEngine().catch(e => { engineLoad = null; throw e; }));
async function withModel(set){
  const rows = r => { if(r.error) throw r.error; return r.data || []; };
  const [E, models, events] = await Promise.all([engine(), sb.from('uplift_models').select('id,model,sales_to,deals,skus,created_at').eq('id', set.modelId).then(rows), sb.from('deal_events').select('start_date,end_date').ilike('name', '%prime%').then(rows)]);
  if(!models[0] || !E.usable(models[0].model)) throw new Error('uplift_models: no usable model ' + set.modelId);
  const {model, ...about} = models[0];
  return {...set, model, about, engine: E, prime: events.map(e => [e.start_date, e.end_date])};
}
// the Keepa rows V2.priceMaps needs for one SKU: the export by ASIN and by SKU, then the API rows of every ASIN found
async function keepaMaps(sku, asin){
  const h = V2.h, cols = 'asin,sku,buybox_current,keepa_updated_at';
  const [byAsin, bySku] = await Promise.all([
    asin ? h.selectAll('keepa_prices', q => q.eq('asin', asin), cols) : [],
    h.selectAll('keepa_prices', q => q.eq('sku', sku), cols),
  ]);
  const file = [...byAsin, ...bySku], asins = [...new Set([asin, ...file.map(k => k.asin)].filter(Boolean))];
  return V2.priceMaps(file, asins.length ? await h.selectAll('keepa_products', q => q.in('asin', asins), 'asin,buybox,keepa_last_update,no_listing') : []);
}
// What the numbers of a SKU rest on; null when the dashboard has no such SKU. Throws when a read fails.
// The 15 days of unitsPerDay end before the US day of `now`: pass a moment of the first deal day for a deal that is running already.
// Ads % and the selling price are always the latest.
async function load(sku, now){
  const [f, uplift] = await Promise.all([facts(sku, now), factors()]);
  return f && {...f, uplift};
}
// the same without the factors: enough for the CM3 (compute without dates), never for units
async function facts(sku, now = new Date()){
  sku = String(sku).trim();
  const h = V2.h, rows = r => { if(r.error) throw r.error; return r.data || []; };
  const [skus, cost, bounds, soldDays] = await Promise.all([
    h.selectAll('skus', q => q.eq('sku', sku), 'sku,asin,channel,main_pl'),
    sb.rpc('cm3_inputs', {p_sku: sku}).then(rows),
    // not V2.maxDateP(): it answers null when its read fails, and keeps that for 10 minutes
    sb.rpc('sales_date_bounds').then(rows),
    // the team's latest day with sales before today in US Pacific: today is still running
    sb.from('sales_daily').select('date').lt('date', usToday(now)).gt('units', 0).order('date', {ascending: false}).limit(1).then(rows),
  ]);
  if(!skus.length) return null;
  const maxDate = bounds[0] && bounds[0].max_date;
  if(!maxDate || !soldDays.length) throw new Error('Dashboard chưa có ngày bán nào.');   // empty sales_daily; a failed read has thrown above
  const last = dayNo(String(soldDays[0].date).slice(0, 10)), to = Math.max(dayNo(String(maxDate).slice(0, 10)), last), {asin, channel} = skus[0];
  const [daily, maps] = await Promise.all([
    h.rpcAll('sales_trend', {p_from: isoOf(Math.min(to - 89, last - CLEAN + 1)), p_to: isoOf(to), p_grain: 'day', p_skus: [sku]}),
    keepaMaps(sku, asin),
  ]);
  const total = (field, from, upTo) => daily.reduce((t, r) => { const d = dayNo(String(r.period).slice(0, 10)); return d >= from && d <= upTo ? t + (+r[field] || 0) : t; }, 0);
  const gmv90 = total('gmv', to - 89, to), units7 = total('units', to - 6, to);
  // a day without a row had neither sales nor promo
  const paid = new Set(daily.filter(r => (+r.promo || 0) > PAID * Math.max(+r.gmv || 0, 1)).map(r => dayNo(String(r.period).slice(0, 10)))), clean = Array.from({length: CLEAN}, (_, i) => last - i).filter(d => !paid.has(d)), cleanSet = new Set(clean);
  const unitsClean = clean.length < MIN_CLEAN ? null : Math.max(0, daily.reduce((t, r) => cleanSet.has(dayNo(String(r.period).slice(0, 10))) ? t + (+r.units || 0) : t, 0) / clean.length);
  const p = V2.priceNow({sku, asin, sig: {units7, asp7: total('gmv', to - 6, to) / units7}}, maps);
  return {sku, channel, pl: (skus[0].main_pl || '').trim(), unitsClean, cost: cost[0] || null, adsRate: gmv90 > 0 ? total('ads', to - 89, to) / gmv90 : ADS_DEFAULT,
    unitsPerDay: Math.max(0, total('units', last - 14, last) / 15),   // returns can outweigh sales
    unitsFrom: isoOf(last - 14), unitsTo: isoOf(last), priceNow: p.cur, priceSource: p.cur > 0 ? p.curSrc : null};
}

async function quote(input){
  const errors = check(input);
  if(errors.length) return {ok: false, errors};
  return compute(await load(input.sku), input, V3.cm3Calc);
}

return {importEngine: () => import(new URL(ENGINE, document.baseURI).href), TYPES, DISCOUNTS, NO_FACTORS, LANES, REV, PAGE, check, laneOf, missingCost, cm3At, discountStep, discountUplift, compute, factorsOf, withModel, factors, facts, load, quote};
})();
