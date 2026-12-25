// Kế hoạch deal: the rules of the plan (DealRules). No DOM, no Supabase; the page is deal-plan.js, the database supabase_deal_plan.sql.
// The numbers of a deal come from the deal calculator (deal-calc.js), passed in as DC: no formula here. A deal is a row of the
// table deal_plan (its column names), a form is the same with every value as text.
// Tests: node --test tests/deal-plan.test.mjs
globalThis.DealRules = (function(){
'use strict';

const TYPES = ['Best Deal', 'Lightning Deal', 'Price Discount', 'Coupon', 'VPC', 'PED'];   // the VM Deal of the calculator is no Vendor Central deal
const STATUSES = ['New', 'Submitted', 'Live', 'Completed', 'Cancelled', 'Rejected'], OFF = ['Cancelled', 'Rejected'];
const INPUTS = ['sku', 'type', 'start_date', 'end_date', 'price', 'funding'];   // what the numbers depend on
const NO_PRICE = 'thiếu giá đang bán', NO_REASON = 'còn thiếu lý do', COST = 'thiếu cost', RETURNED = 'Leader trả về', ASKED = 'Có yêu cầu';

// ---------------- days: deals run on US Pacific days, written yyyy-mm-dd ----------------
const today = now => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);
const started = (deal, day) => deal.start_date <= day;
const month = deal => deal.start_date.slice(0, 7);
// the moment to hand to DealCalc.load: the 15 days of the average end before the deal starts, also when that is behind us
const loadAt = (start, now) => start < today(now) ? new Date(start + 'T20:00:00Z') : now;

// ---------------- the form ----------------
const trim = v => String(v ?? '').trim();
const number = v => { const t = trim(v).replace(',', '.'); return /^\d{1,6}(\.\d{1,4})?$/.test(t) ? +t : NaN; };
// → {deal, errors: ['Ô: vì sao']}. The checks of the calculator, then what only the plan has
function read(form, DC){
  const text = f => trim(form[f]) || null;
  const deal = {sku: trim(form.sku).toUpperCase(), type: form.type, start_date: form.start_date, end_date: form.end_date, price: number(form.price), funding: number(form.funding), event_id: form.event_id ? +form.event_id : null,
    status: form.status || 'New', promo_link: text('promo_link'), promo_code: text('promo_code'), note: text('note'), reason: text('reason')};
  const errors = DC.check(input(deal));
  if(deal.type && !TYPES.includes(deal.type) && !errors.some(e => e.startsWith('Loại deal'))) errors.push('Loại deal: phải là một trong ' + TYPES.join(', '));
  if(deal.promo_link && !/^https?:\/\/\S+$/i.test(deal.promo_link)) errors.push('Link promo: phải bắt đầu bằng http:// hoặc https:// và không có khoảng trắng');
  return {deal, errors};
}
const input = d => ({sku: d.sku, price: d.price, funding: d.funding, type: d.type, start: d.start_date, end: d.end_date});
const sameInputs = (a, b) => INPUTS.every(f => a[f] === b[f]);

// ---------------- numbers ----------------
// what the calculator returned, as columns of the plan. CM3 to 6 decimals: a rest of 1e-15 is no loss
function numbers(r){
  const cm3 = v => v === null ? null : Math.round(v * 1e6) / 1e6 + 0;   // + 0: no −0
  return {units_per_day: r.unitsPerDay, units_from: r.unitsFrom, units_to: r.unitsTo, price_now: r.priceNow, price_source: r.priceSource, ads_rate: r.adsRate, lane: r.cm3Deal === null ? null : r.lane, normal_price: r.normalPrice,
    cm3_normal: cm3(r.cm3Normal), cm3_deal: cm3(r.cm3Deal), max_funding: r.maxFunding, uplift_discount: r.upliftDiscount, uplift_type: r.upliftType, units: r.units, missing: r.missing};
}
// the facts DealCalc.load found now, with the average, selling price and Ads % already stored with the deal in their place
function keepFacts(facts, saved){
  if(!facts) return facts;
  const f = {...facts};
  if(saved.units_per_day !== null) Object.assign(f, {unitsPerDay: saved.units_per_day, unitsFrom: saved.units_from, unitsTo: saved.units_to});
  if(saved.ads_rate !== null) f.adsRate = saved.ads_rate;
  if(saved.price_now !== null) Object.assign(f, {priceNow: saved.price_now, priceSource: saved.price_source});
  return f;
}
// facts → the numbers of a deal. saved = the stored row the facts must keep to (a deal that runs already), or null
function work(facts, deal, saved, DC, cm3Calc){
  const r = DC.compute(saved ? keepFacts(facts, saved) : facts, input(deal), cm3Calc);
  return r.ok ? {ok: true, numbers: numbers(r)} : r;
}
const lacks = d => d.missing.length > 0;
// a stored deal that lacks numbers, with those that can be worked out now. What is stored stays.
// → {row: as to show it, more: there is a number to store}
function fill(row, facts, DC, cm3Calc){
  const r = work(facts, row, row, DC, cm3Calc);
  if(!r.ok) return {row, more: false};
  const out = {...row};
  Object.keys(r.numbers).forEach(f => { if(f !== 'missing' && row[f] === null) out[f] = r.numbers[f]; });
  out.missing = r.numbers.missing.filter(m => m === NO_PRICE ? out.units === null : out.cm3_deal === null);
  return {row: money(out), more: (row.cm3_deal === null && out.cm3_deal !== null) || (row.units === null && out.units !== null)};
}
// the columns the database works out itself
function money(d){
  const days = (Date.parse(d.end_date) - Date.parse(d.start_date)) / 864e5 + 1;
  return {...d, days, gmv: d.units === null ? null : d.units * d.price, cost: d.units === null ? null : d.units * d.funding};
}
const needsReason = d => d.cm3_deal !== null && d.cm3_deal < 0 && !trim(d.reason);
const labels = d => [...(d.returned_at ? [RETURNED] : []), ...(d.request_at ? [ASKED] : []), ...d.missing, ...(needsReason(d) ? [NO_REASON] : [])];
const labelKind = l => l.startsWith(COST) ? COST : l;   // for the filter: whatever cost it is

// ---------------- other deals of the SKU ----------------
const runs = d => !d.removed_at && !OFF.includes(d.status);
// deals that share a day with this one. A deal that does not run itself overlaps with nothing
const overlaps = (deals, deal, id) => !runs(deal) ? [] : deals.filter(d => d.id !== id && d.sku === deal.sku && runs(d) && d.start_date <= deal.end_date && d.end_date >= deal.start_date)
  .sort((a, b) => a.start_date < b.start_date ? -1 : 1);
// accepted VM deals (sku, start_date, end_date) on a day of this Vendor Central deal: with one it cannot be saved
const vmClash = (vm, deal) => !runs(deal) ? [] : vm.filter(v => v.sku === deal.sku && v.start_date && v.start_date <= deal.end_date && v.end_date >= deal.start_date);
// last day of the latest deal that ended before today, null = none
const lastEnd = (deals, sku, day, id) => deals.filter(d => d.id !== id && d.sku === sku && runs(d) && d.end_date < day).reduce((m, d) => m && m > d.end_date ? m : d.end_date, null);

// ---------------- sent back or asked for by a leader ----------------
const toHandle = d => !d.removed_at && !!(d.returned_at || d.request_at);
// does this edit deal with a deal that was sent back: one of the six inputs or the reason changed (save_deal says the same)
const settles = (old, deal) => !sameInputs(old, deal) || (old.reason || null) !== (deal.reason || null);

// ---------------- budget ----------------
// Sums of deal_budget() + the deals → the budget of every Main PL in that month. The only place that works it out.
// Expected = spent up to sums.through + what the days after it still bring: Ads at the average of the last 15 days, promo as the
// cost of the deals, spread evenly over their days. through is one day for every PL, so no day counts twice.
//   deals  as shown in the plan (start_date, end_date, cost, units, status, removed_at, returned_at); skuOf(deal) → {main_pl, channel, hidden: not on the dashboard}
//   → {from: first day that is not spent yet, null = none in this month; to; daysLeft; pls: [{pl, level, ads, promo, mkt, deals, out}]}
//     ads, promo, mkt = {spent, left, expected, target, diff}, diff > 0 = over; deals = [{deal, days, cost}], out = [{deal, why}] not counted
const LEVELS = ['Vượt cả hai', 'Vượt promo, còn trong MKT', 'Vượt MKT do ads', 'Trong ngân sách', 'Chưa có target, chưa so được'];
const OUT_UNITS = 'chưa có unit dự kiến', OUT_RETURNED = 'leader trả về', OUT_HIDDEN = 'SKU đang ẩn';
const isSpt = sku => /spt/i.test(sku.channel || '');
const dayNo = iso => Date.parse(iso) / 864e5, isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10), later = (a, b) => a > b ? a : b;
const cents = v => Math.round(v * 100);   // compared in cents: 450 + 500.0000001 is not over 950
function budget(sums, deals, skuOf, today){
  const [y, m] = sums.month.split('-').map(Number), first = sums.month + '-01', to = isoOf(Date.UTC(y, m, 0) / 864e5);
  const from = sums.through ? later(first, isoOf(dayNo(sums.through) + 1)) : first, daysLeft = Math.max(0, dayNo(to) - dayNo(from) + 1);
  const pls = new Map(sums.pls.map(p => [p.pl, {...p, promo_left: 0, deals: [], out: []}]));
  deals.forEach(deal => {
    const sku = skuOf(deal), start = later(from, deal.start_date), end = deal.end_date < to ? deal.end_date : to, days = dayNo(end) - dayNo(start) + 1;
    if(!runs(deal) || isSpt(sku) || days <= 0) return;   // no day left in this month: what it cost is in the spend
    const pl = (sku.main_pl || '').trim();
    if(sku.hidden){ if(pls.has(pl)) pls.get(pl).out.push({deal, why: OUT_HIDDEN}); return; }   // its target and spend are not in the sums either
    if(!pls.has(pl)) pls.set(pl, {pl, ads_target: 0, promo_target: 0, ads_spent: 0, promo_spent: 0, ads_per_day: 0, promo_left: 0, deals: [], out: []});
    const p = pls.get(pl);
    if(deal.returned_at && !started(deal, today)) return void p.out.push({deal, why: OUT_RETURNED});
    if(deal.units === null) return void p.out.push({deal, why: OUT_UNITS});
    const cost = deal.cost * days / (dayNo(deal.end_date) - dayNo(deal.start_date) + 1);
    p.promo_left += cost; p.deals.push({deal, days, cost});
  });
  const line = (spent, left, target) => ({spent, left, expected: spent + left, target, diff: (cents(spent + left) - cents(target)) / 100});
  const list = [...pls.values()].map(p => {
    const ads = line(p.ads_spent, p.ads_per_day * daysLeft, p.ads_target), promo = line(p.promo_spent, p.promo_left, p.promo_target), mkt = line(ads.spent + promo.spent, ads.left + promo.left, ads.target + promo.target);
    const level = cents(mkt.target) === 0 ? LEVELS[4] : promo.diff > 0 ? LEVELS[mkt.diff > 0 ? 0 : 1] : LEVELS[mkt.diff > 0 ? 2 : 3];
    return {pl: p.pl, level, ads, promo, mkt, deals: p.deals, out: p.out};
  });
  list.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || a.pl.localeCompare(b.pl, 'vi'));
  return {from: daysLeft ? from : null, to, daysLeft, pls: list};
}
// the months a deal costs money in
function months(d){
  const out = []; let [y, m] = d.start_date.split('-').map(Number);
  for(let k; (k = `${y}-${String(m).padStart(2, '0')}`) <= d.end_date.slice(0, 7);){ out.push(k); if(++m > 12){ m = 1; y++; } }
  return out;
}

// ---------------- history ----------------
const LABEL = {sku: 'SKU', type: 'Loại deal', start_date: 'Ngày bắt đầu', end_date: 'Ngày kết thúc', price: 'Giá deal', funding: 'Funding', event: 'Event', status: 'Trạng thái', promo_link: 'Link promo', promo_code: 'Mã promotion', note: 'Ghi chú', reason: 'Lý do', return_reason: RETURNED, request_text: 'Yêu cầu của leader',
  cm3_deal: 'CM3 tại giá deal', cm3_normal: 'CM3 thường', units: 'Unit', gmv: 'GMV', cost: 'Chi phí', max_funding: 'Funding tối đa', uplift_discount: 'Uplift giảm giá', uplift_type: 'Uplift loại deal', units_per_day: 'Unit mỗi ngày', price_now: 'Giá đang bán', ads_rate: 'Ads %', missing: 'Đang thiếu'};
// [field, old, new] of what differs between two values of the history; old or new null = all blank
function diff(a, b){
  const v = (o, f) => { const x = o ? o[f] ?? null : null; return Array.isArray(x) ? x.join('; ') || null : x; };
  return Object.keys(LABEL).map(f => [f, v(a, f), v(b, f)]).filter(([, x, y]) => x !== y);
}

// ---------------- events ----------------
// form = {name, start_date, end_date, slots: [{start, end}]}, a range with both days blank is left out → {event, errors}
function readEvent(form, events, id){
  const event = {name: trim(form.name).replace(/\s+/g, ' '), start_date: form.start_date, end_date: form.end_date, slots: form.slots.filter(s => s.start || s.end)}, errors = [];
  const {start_date: a, end_date: b} = event, same = events.find(e => e.id !== id && e.name.toLowerCase() === event.name.toLowerCase());
  if(!event.name) errors.push('Tên event: chưa có'); else if(same) errors.push(`Tên event: đã có event "${same.name}"`);
  if(!a) errors.push('Ngày bắt đầu: chưa có');
  if(!b) errors.push('Ngày kết thúc: chưa có'); else if(a && b < a) errors.push('Ngày kết thúc: trước ngày bắt đầu');
  form.slots.forEach((s, i) => { if(!s.start && !s.end) return;
    const why = !s.start || !s.end ? 'cần cả hai ngày' : s.end < s.start ? 'ngày kết thúc trước ngày bắt đầu' : (a && s.start < a) || (b && s.end > b) ? 'nằm ngoài ngày của event' : '';
    if(why) errors.push(`Khoảng mẫu ${i + 1}: ${why}`); });
  return {event, errors};
}

return {TYPES, STATUSES, LABEL, NO_REASON, RETURNED, ASKED, LEVELS, OUT_UNITS, runs, toHandle, settles, budget, months, today, started, month, loadAt, read, input, sameInputs, work, fill, money, lacks, needsReason, labels, labelKind, overlaps, vmClash, lastEnd, diff, readEvent};
})();
