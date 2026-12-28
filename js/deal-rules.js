// Kế hoạch deal: the rules of the plan (DealRules). No Supabase, and no DOM but for cm3Draw(); the page is deal-plan.js, the database supabase_deal_plan.sql.
// The numbers of a deal come from the deal calculator (deal-calc.js), passed in as DC: no formula here. A deal is a row of the
// table deal_plan (its column names), a form is the same with every value as text.
// Tests: node --test tests/deal-plan.test.mjs
globalThis.DealRules = (function(){
'use strict';

const TYPES = ['Best Deal', 'Lightning Deal', 'Price Discount', 'Coupon', 'VPC', 'PED'];   // the VM Deal of the calculator is no Vendor Central deal
const STATUSES = ['New', 'Submitted', 'Live', 'Completed', 'Cancelled', 'Rejected'], OFF = ['Cancelled', 'Rejected'];
const INPUTS = ['sku', 'type', 'start_date', 'end_date', 'price', 'funding'];   // what the numbers depend on
const NO_PRICE = 'thiếu giá đang bán', NO_REASON = 'còn thiếu lý do', COST = 'thiếu cost', SAID = 'Đang góp ý', OKD = 'Đã duyệt';   // SAID: a leader asked for something and the PIC has not answered yet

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
// the facts DealCalc.load found now, with the average, selling price, Ads % and uplift factors already stored with the deal in their place.
// A factor stays while what it depends on does: that of the type with the type, that of the discount with the deal price
function keepFacts(facts, saved, deal){
  if(!facts) return facts;
  const f = {...facts};
  if(saved.units_per_day !== null) Object.assign(f, {unitsPerDay: saved.units_per_day, unitsFrom: saved.units_from, unitsTo: saved.units_to});
  if(saved.ads_rate !== null) f.mktRate = f.mktRate ?? saved.ads_rate;   // of the deal only: a normal day has the Ads % of the last 90 days
  if(saved.price_now !== null) Object.assign(f, {priceNow: saved.price_now, priceSource: saved.price_source});
  f.kept = {type: saved.type === deal.type ? saved.uplift_type : null, discount: saved.price === deal.price ? saved.uplift_discount : null};
  return f;
}
// facts → the numbers of a deal. saved = the stored row the facts must keep to (a deal that runs already), with the type and price it was worked out at, or null
function work(facts, deal, saved, DC, cm3Calc){
  const r = DC.compute(saved ? keepFacts(facts, saved, deal) : facts, input(deal), cm3Calc);
  return r.ok ? {ok: true, numbers: numbers(r), how: r.how || null, parts: r.parts || null} : r;   // how, parts: shown while a deal is typed, not stored
}
// what can be said of a deal that is typed half. Its CM3 needs no type and no days, and without a price there is still that of a normal day → {ok, numbers, parts} as of work(), what is not known yet = null
function preview(facts, deal, DC, cm3Calc){
  const priced = deal.price > 0, r = DC.compute(facts, {sku: deal.sku, price: priced ? deal.price : 1, funding: priced && deal.funding >= 0 ? deal.funding : 0, type: TYPES[0], start: null, end: null}, cm3Calc);
  if(!r.ok) return r;
  return {ok: true, numbers: {...numbers(r), uplift_discount: null, uplift_type: null, ...(priced ? {} : {cm3_deal: null, max_funding: null})}, parts: priced ? r.parts : null};
}
// the Ads % typed for a deal, in percent → {rate: as a part, null = blank, error}
function adsPart(text){
  const t = trim(text).replace(',', '.'), ok = /^\d{1,3}(\.\d{1,2})?$/.test(t) && +t <= 100;
  return {rate: ok ? Math.round(+t * 100) / 1e4 : null, error: ok || !t ? '' : '%Ads: phải là số từ 0 đến 100, tối đa 2 số lẻ'};
}
// ---------------- CM3 as Khang reads it, the same box on Kế hoạch deal and VM deal ----------------
// One sum from left to right: what is left before promo and MKT − funding − Ads = profit or loss; below it the few numbers that help to decide. id = what the ids in it start with; asks = the Ads % can be typed
const CM3_TIP = '<span class="tip-h">CM3 tính thế nào?</span><span class="tip-f">CM3 chưa có promo + Ads − funding − Ads</span><span class="tip-l"><b>CM3 chưa có promo + Ads</b>: sell-in trừ FOB, thuế, vận chuyển, phí Amazon và true-up. True-up tính trên giá deal vì đó là giá khách trả.</span><span class="tip-l"><b>%Ads</b>: tính trên list price (RRP trong file cost), trừ 1,5% hoàn thẻ.</span><span class="tip-l"><b>%MKT</b> = (funding + Ads) ÷ list price.</span><span class="tip-p">Theo file CM3 Canonical v7.18.</span>';
const adsTip = asks => `<span class="tip-h">%Ads mặc định lấy từ đâu?</span><span class="tip-f">Tiền Ads ÷ GMV của SKU, 90 ngày qua</span>${asks ? '<span class="tip-l">Deal này định chạy Ads nhiều hay ít hơn thì điền số khác. Xóa trống là về số ban đầu.</span>' : ''}<span class="tip-l">Đã lưu số khác thì hiện số đã lưu. SKU chưa có GMV trong 90 ngày thì lấy 7%.</span><span class="tip-l">Đây chỉ là Ads. Cộng thêm funding mới ra %MKT ở dưới.</span>`;
const cm3Rows = (id, asks) => `<div class="cm-eq" role="group" aria-label="CM3 mỗi unit">
  <div class="cm-t"><span>CM3 chưa có promo + Ads${window.tipI ? window.tipI(CM3_TIP) : ''}</span><b id="${id}Before"></b></div><i>−</i>
  <div class="cm-mkt"><div class="cm-t less"><span>Funding</span><b id="${id}Promo"></b></div><i>−</i>
    <div class="cm-t less"><span>${asks ? `<label for="${id}Mkt">%Ads dự kiến trong deal</label>` : '%Ads dự kiến trong deal'}${window.tipI ? window.tipI(adsTip(asks)) : ''}</span><div><b id="${id}MktCost"></b>${asks ? `<span class="vo-pct">(<span><input id="${id}Mkt" inputmode="decimal" maxlength="6" autocomplete="off" aria-describedby="${id}Hint"><i>%</i></span>)</span>` : ''}<em id="${id}AdsPct"></em></div><small id="${id}Hint"></small></div>
    <p>%MKT dự kiến trong deal <b id="${id}MktPct"></b></p></div><i>=</i>
  <div class="cm-t cm-sum" id="${id}Now"><span id="${id}Label"></span><b id="${id}Cm3Val"></b><small id="${id}Cm3Pct"></small></div></div>
  <p class="cm-facts" id="${id}Facts"></p>`;
const CM3_CELLS = ['Before', 'Promo', 'AdsPct', 'MktCost', 'Hint', 'MktPct', 'Label', 'Cm3Val', 'Cm3Pct', 'Facts'];
// what stands in it: {the end of the id: html}, and kind = the class of the result. n, parts: of work() or preview(); price, funding: null = not typed yet; had: the Ads % of the last 90 days, undefined = not known;
// gmv, total: null = no units yet, for the reason units says; cost: what is missing of it, as html; lack = for a number that cannot be worked out
function cm3Cells({numbers: n, parts: p, price, funding, had, asks, gmv, total, units, cost}, {usd, pct, round}, lack){
  const c = n.cm3_deal, list = n.normal_price, spt = n.lane === 'SPT', none = spt ? '—' : lack, facts = [];
  if(cost) facts.push(cost);
  if(spt) facts.push('Lane SPT không tính funding và Ads vào CM3');
  if(n.cm3_normal !== null) facts.push(`Ngày thường ${n.cm3_normal < 0 ? 'lỗ' : 'lời'} <b>${pct(Math.abs(n.cm3_normal) / list)}</b>`);
  if(n.max_funding !== null) facts.push(n.max_funding > 0 ? `Funding tối đa để không lỗ <b>${usd(n.max_funding)}</b>` : 'Không có funding vẫn lỗ');
  facts.push(n.units === null ? `Dự kiến bán: ${units}` : `Dự kiến bán <b>${round(n.units)} unit</b>, GMV $${round(gmv)}, tổng funding $${round(total)}${forecastTip()}`);
  return {kind: c === null ? '' : c < 0 ? 'bad' : 'ok', cells: {Before: p ? usd(p.before) : spt && c !== null ? usd(c) : none, Promo: spt || funding === null ? '—' : usd(funding), AdsPct: asks || spt ? '' : `(${pct(n.ads_rate)})`, MktCost: p ? usd(Math.max(p.mkt, 0)) : none,
    Hint: spt || had === undefined || Math.abs(had - n.ads_rate) < .0005 ? '' : `90 ngày qua ${pct(had)}`, MktPct: spt || !list || funding === null ? '—' : pct(funding / list + n.ads_rate),
    Label: c === null ? 'Lời hay lỗ' : c < 0 ? 'Lỗ mỗi unit' : 'Lời mỗi unit', Cm3Val: c === null ? lack : usd(c), Cm3Pct: c === null ? '' : `${pct(c / price)} giá deal`, Facts: facts.map(f => `<span>${f}</span>`).join('')}};
}
// puts them on the page; d = null: nothing is known yet
function cm3Draw(id, d, fmt, lack){
  const {cells, kind} = d ? cm3Cells(d, fmt, lack) : {kind: '', cells: {Label: 'Lời hay lỗ', Hint: '', AdsPct: '', Cm3Pct: '', Facts: ''}};
  CM3_CELLS.forEach(k => { document.getElementById(id + k).innerHTML = cells[k] ?? '—'; });
  document.getElementById(id + 'Now').className = 'cm-t cm-sum ' + kind;
}
// a price against the one it sells at now
const againstNow = (price, now, {usd, pct}) => now === null ? 'thiếu giá đang bán' : Math.abs(price / now - 1) < .0005 ? `bằng giá đang bán ${usd(now)}` : `${price > now ? 'cao hơn' : 'giảm'} ${pct(Math.abs(1 - price / now))} so với giá đang bán ${usd(now)}`;
// how the formula came to the uplift of a deal (how of DealCalc.compute) in words → {uplift: '×2.41', range: 'thường từ 45 đến 190 unit' or '', parts: '…', weak: [why it may be far off]}; null = the two tables
function howText(how, perDay){
  if(!how) return null;
  const p = how.parts, x = v => '×' + v.toFixed(2), n = v => v.toLocaleString('en-US'), own = p.pl * p.sku, all = Object.values(p).reduce((a, b) => a * b, 1);
  const parts = [`loại deal, mức bán và số ngày ${x(p.type * p.level * p.days * p.trend)}`, `giảm giá ${x(p.discount)}`, ...(Math.abs(p.sale - 1) > 1e-9 ? [`ngày sale lớn ${x(p.sale)}`] : []), `riêng SKU này ${x(own)} (${how.deals ? how.deals + ' deal đã chạy' : 'chưa có deal nào, lấy theo Product Line'})`];
  return {uplift: x(how.uplift), range: how.unitsLow === null ? '' : `thường từ ${n(how.unitsLow)} đến ${n(how.unitsHigh)} unit`, parts: parts.join(' · ') + (Math.abs(all / how.uplift - 1) > .01 ? `, chặn ở ${x(how.uplift)}` : ''),
    weak: [...(p.sale > 1 + 1e-9 ? ['deal trùng ngày sale lớn'] : []), ...(how.deep ? ['giảm trên 40%, trước giờ gần như chưa có deal nào như vậy'] : []), ...(perDay < 3 ? ['SKU bán dưới 3 unit mỗi ngày'] : []), ...(how.deals ? [] : ['SKU chưa có deal nào để học'])]};
}
// what stands behind the (i) next to expected units, on Kế hoạch deal and VM deal. The two percentages are uplift_models.scores of 27/12/2026 (0.39 a deal, 0.18 a month), rounded: a monthly run that is more than 10 points worse is not used
const FORECAST = '<span class="tip-h">Số dự kiến tính thế nào?</span><span class="tip-f">Bán mỗi ngày × số ngày chạy × uplift</span><span class="tip-x">Ví dụ: 10 unit × 10 ngày × 2 = 200 unit</span>'
  + '<span class="tip-l"><b>Bán mỗi ngày</b>: trung bình 15 ngày gần nhất.</span><span class="tip-l"><b>Uplift</b>: trong deal bán gấp mấy lần ngày thường. Học từ deal cũ của team, mỗi tháng học lại.</span><span class="tip-l">SKU chưa có deal nào thì lấy theo Product Line.</span>'
  + '<span class="tip-h">Tin được tới đâu?</span><span class="tip-p">Đây là ước lượng. Từng deal thường lệch khoảng <b>40%</b>, cộng cả tháng khoảng <b>20%</b>.</span><span class="tip-p">Dễ lệch nhất: Prime Day, SKU chưa có deal nào, SKU bán dưới 3 unit mỗi ngày.</span>';
// before: what the number of that column is, where it is not always the expected one
const forecastTip = (before = '', after = FORECAST) => window.tipI ? window.tipI(before + after) : '';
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
const labels = d => [...d.missing, ...(needsReason(d) ? [NO_REASON] : [])];

// ---------------- other deals of the SKU ----------------
const runs = d => !d.removed_at && !OFF.includes(d.status);
// deals that share a day with this one. A deal that does not run itself overlaps with nothing
const overlaps = (deals, deal, id) => !runs(deal) ? [] : deals.filter(d => d.id !== id && d.sku === deal.sku && runs(d) && d.start_date <= deal.end_date && d.end_date >= deal.start_date)
  .sort((a, b) => a.start_date < b.start_date ? -1 : 1);
// accepted VM deals (sku, start_date, end_date) on a day of this Vendor Central deal: with one it cannot be saved
const vmClash = (vm, deal) => !runs(deal) ? [] : vm.filter(v => v.sku === deal.sku && v.start_date && v.start_date <= deal.end_date && v.end_date >= deal.start_date);
// last day of the latest deal that ended before today, null = none
const lastEnd = (deals, sku, day, id) => deals.filter(d => d.id !== id && d.sku === sku && runs(d) && d.end_date < day).reduce((m, d) => m && m > d.end_date ? m : d.end_date, null);

// ---------------- the review of a leader or manager: nobody has to, a deal runs and counts in the budget with or without it ----------------
// Only for a deal that runs or will run, up to its last day: then all of it is closed, only an OK stays to be read. VM deals never: they are decided on their own page
const live = (d, day) => !d.vm && !d.old && runs(d) && d.end_date >= day;
// where the review of a deal stands: one word for the tiles, the filter, the labels and the export.
//   "Cần duyệt": no leader looked at it, or the PIC changed it after their OK. '': nothing to review: a VM deal, one a leader typed, or it ended before anybody approved it
const REVIEWS = ['Cần duyệt', SAID, 'PIC đã phản hồi', OKD];
const review = (d, day) => d.ok_at ? OKD : !live(d, day) ? '' : d.request_at ? SAID : d.said_at ? REVIEWS[2] : d.seen_at ? '' : REVIEWS[0];
// a leader can say OK, once
const canOk = (d, day) => live(d, day) && !d.ok_at && (!d.seen_at || !!d.said_at);
// a row of deal_plan_log in words: {who: a leader ('lead') or the PIC ('pic'), did: what it was, text, moves: [field, old, new] of an edit after an OK or a góp ý}. null = no part of the talk
const MOVES = ['sku', 'type', 'start_date', 'end_date', 'price', 'funding', 'ads_rate', 'reason'];
function talk(l){
  const did = {ok: 'đã duyệt', ask: 'góp ý', reply: 'trả lời', settle: 'đã xử lý góp ý', edit: 'sửa deal', return: 'góp ý', request: 'góp ý'}[l.action], edit = l.action === 'edit';
  if(!did || (edit && !l.undid)) return null;
  return {who: ['ok', 'ask', 'return', 'request'].includes(l.action) ? 'lead' : 'pic', did: did + (edit ? l.undid === 'ok' ? ' sau khi đã duyệt' : ' sau góp ý' : ''), text: l.said || (l.new_value || {})[l.action === 'return' ? 'return_reason' : 'request_text'] || '',
    moves: edit ? diff(l.old_value, l.new_value).filter(([f]) => MOVES.includes(f)) : []};
}

// ---------------- budget ----------------
// Sums of deal_budget() + the deals → the budget of every Main PL in that month. The only place that works it out.
// Expected = spent up to sums.through + what the days after it still bring: Ads at the average of the last 15 days, promo as the
// cost of the deals, spread evenly over their days. through is one day for every PL, so no day counts twice.
//   deals  as shown in the plan (start_date, end_date, cost, units, status, removed_at), and those of vmBudget(); skuOf(deal) → {main_pl, channel, hidden: not on the dashboard}
//   → {from: first day that is not spent yet, null = none in this month; to; daysLeft; pls: [{pl, level, ads, promo, mkt, deals, out}]}
//     ads, promo, mkt = {spent, left, expected, target, diff}, diff > 0 = over; deals = [{deal, days, cost}], out = [{deal, why}] not counted
const LEVEL_KIND = ['red', 'amber', 'amber', 'green', 'gray'];   // the badge of each
const LEVELS = ['Vượt cả hai', 'Vượt promo, còn trong MKT', 'Vượt MKT do ads', 'Trong ngân sách', 'Chưa có target, chưa so được'];
const OUT_UNITS = 'chưa có unit dự kiến', OUT_HIDDEN = 'SKU đang ẩn', OUT_PRICE = 'chưa có giá VM', OUT_DATES = 'chưa có ngày chạy';
const isSpt = sku => /spt/i.test(sku.channel || '');
const dayNo = iso => Date.parse(iso) / 864e5, isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10), later = (a, b) => a > b ? a : b;
const cents = v => Math.round(v * 100);   // compared in cents: 450 + 500.0000001 is not over 950
const monthEnd = month => { const [y, m] = month.split('-').map(Number); return isoOf(Date.UTC(y, m, 0) / 864e5); };
function budget(sums, deals, skuOf){
  const first = sums.month + '-01', to = monthEnd(sums.month);
  const from = sums.through ? later(first, isoOf(dayNo(sums.through) + 1)) : first, daysLeft = Math.max(0, dayNo(to) - dayNo(from) + 1);
  const pls = new Map(sums.pls.map(p => [p.pl, {...p, promo_left: 0, deals: [], out: []}]));
  deals.forEach(deal => {
    const at = deal.start_date ? deal : {start_date: deal.month + '-01', end_date: monthEnd(deal.month)};   // a VM deal without dates belongs to its month
    const sku = skuOf(deal), start = later(from, at.start_date), end = at.end_date < to ? at.end_date : to, days = dayNo(end) - dayNo(start) + 1;
    if(!runs(deal) || isSpt(sku) || days <= 0) return;   // no day left in this month: what it cost is in the spend
    const pl = (sku.main_pl || '').trim();
    if(sku.hidden){ if(pls.has(pl)) pls.get(pl).out.push({deal, why: OUT_HIDDEN}); return; }   // its target and spend are not in the sums either
    if(!pls.has(pl)) pls.set(pl, {pl, ads_target: 0, promo_target: 0, ads_spent: 0, promo_spent: 0, ads_per_day: 0, promo_left: 0, deals: [], out: []});
    const p = pls.get(pl);
    if(deal.why) return void p.out.push({deal, why: deal.why});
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
// the part of the sums of some Main PLs and PICs (a list each, or one name; empty = all of them, '-' = the SKUs without one), and does this SKU belong to it. bySku = false: the sums do not say who has what
// (deal_budget() of before the parts), so they stay those of every PIC
function scope(sums, pl, pic){
  const names = v => [].concat(v || []).map(x => x === '-' ? '' : x.trim()), pls = names(pl), pics = names(pic), byPic = pics.length > 0 && !!sums.parts, own = p => !pls.length || pls.includes(p.pl);
  const sum = new Map();   // a PL that several of the PICs share is one line
  (byPic ? sums.parts.filter(p => pics.includes(p.pic)) : sums.pls).filter(own).forEach(p => { const t = sum.get(p.pl); if(!t) return void sum.set(p.pl, {...p}); Object.keys(p).forEach(k => { if(typeof p[k] === 'number') t[k] += p[k]; }); });
  return {sums: {...sums, pls: [...sum.values()]}, byPic: !pics.length || byPic, has: sku => own({pl: (sku.main_pl || '').trim()}) && (!byPic || pics.includes((sku.pic || '').trim()))};
}
// what the month of sums already spent on promo, all PLs together: share = part of the target, null = no target
function promoUsed(sums){
  const add = k => sums.pls.reduce((t, p) => t + p[k], 0), spent = add('promo_spent'), target = add('promo_target');
  return {spent, target, share: target > 0 ? spent / target : null, over: target > 0 && cents(spent) > cents(target)};
}
// the months a deal costs money in
function months(d){
  const out = []; let [y, m] = d.start_date.split('-').map(Number);
  for(let k; (k = `${y}-${String(m).padStart(2, '0')}`) <= d.end_date.slice(0, 7);){ out.push(k); if(++m > 12){ m = 1; y++; } }
  return out;
}

// ---------------- VM deals in the budget ----------------
// The VM deals that count, as deals for budget(): the accepted ones, and every ASIN with a Manual PO whatever its status.
//   rows: {month: 'yyyy-mm', asin, sku, status, po, price: the latest of the VM, start_date, end_date, units, cost}. units and cost: of an accepted ASIN as stored with
//     the decision, of another one at the latest price of the VM. unread = why they could not be worked out
//   final: only of a month that is closed for good: 'run' (counts, with units, cost and dates as stored then), 'skip' or 'wait' (Manual PO, waits for a price)
//   → the same with vm: true, type, days, and why: what is missing when it cannot be counted, '' = it counts
function vmBudget(rows){
  return rows.filter(r => r.final ? r.final !== 'skip' : r.status === 'accepted' || r.po).map(r => ({...r, vm: true, type: 'VM Deal', days: r.start_date ? dayNo(r.end_date) - dayNo(r.start_date) + 1 : null,
    why: r.price === null || r.final === 'wait' ? OUT_PRICE : !r.start_date ? OUT_DATES : r.units === null ? r.unread || OUT_UNITS : ''}));
}
// is this one of vmBudget() a deal to show: of a locked month what runs, else what the PIC accepted. The calendar has exactly these
const vmShown = d => !!d.start_date && (d.final ? d.final === 'run' : d.status === 'accepted');
// A VM deal that runs in a locked month as a row of the plan. t: VmQuote.term() with its month ('yyyy-mm-01'); late: the numbers with a CM3 that is not stored yet.
// It stays a row of vm_deal_asins, there is no copy in deal_plan: vm true, id a text, and no fields only a Vendor Central deal has
const VM_LOCKED = 'VM đã khóa, sẽ chạy';
const vmId = (month, asin) => `vm ${month.slice(0, 7)} ${asin}`;
const vmRow = (t, late) => money({...(late || t.numbers), id: vmId(t.month, t.asin), vm: true, final: t.final, locked: t, asin: t.asin, sku: t.sku, type: 'VM Deal', start_date: t.start, end_date: t.end, price: t.price, funding: t.funding, event_id: t.event, event_name: t.eventName, status: VM_LOCKED,
  promo_link: null, promo_code: null, note: null, reason: t.reason || (late && late.cm3_deal < 0 && t.po ? 'Manual PO' : null), removed_at: null, request_at: null, version: t.version});
// ---------------- the old Excel plan ----------------
// A row of deal_plan_old ({row_no, sku, cells}) as a row of the plan: old = its cells, id a text, type in the words of the plan. null = without its days it is no deal yet.
// Expected numbers and CM3 are blank: the file has 0 units for every deal. A price that is not above 0 is no price (the file took the funding off a price it did not have)
const OLD_TYPE = [[/^VM Deal/i, 'VM Deal'], [/^Coupon/i, 'Coupon'], [/^VPC/i, 'VPC']];
// a day the month does not have ('2026-11-31') is its last one
const oldDay = v => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v || ''); if(!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1) return null; return `${m[1]}-${m[2]}-${String(Math.min(+m[3], new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate())).padStart(2, '0')}`; };
function oldRow({row_no, sku, cells: c}){
  const start = oldDay(c.start_date), end = oldDay(c.end_date), above = v => typeof v === 'number' && v > 0 ? v : null;
  if(!start || !end || end < start) return null;
  return money({id: 'old ' + row_no, old: {...c, row_no}, sku, asin: c.asin || null, type: (OLD_TYPE.find(([is]) => is.test(c.type || '')) || [0, c.type || 'Chưa có loại'])[1], start_date: start, end_date: end, price: above(c.price), price_now: above(c.price_now), funding: typeof c.funding === 'number' && c.funding >= 0 ? c.funding : null,
    event_id: null, event_name: null, status: c.status || null, promo_link: c.promo_url || c.promo || null, promo_code: null, note: c.note === undefined || c.note === null ? null : String(c.note), reason: null, units: null, cm3_deal: null, cm3_normal: null, normal_price: null, max_funding: null, uplift_discount: null, uplift_type: null, missing: [], removed_at: null, request_at: null, version: 0});
}
const sameVm = (a, b) => !!a.vm && a.month === b.month && a.asin === b.asin;
// one deal of vmBudget() → the budget of its PL in the month of each sums, without and with it: it counts once, also when it is in deals already.
// null = its SKU is in no budget (hidden, SPT); why = it cannot be counted itself
function around(sums, deals, deal, skuOf){
  const sku = skuOf(deal), pl = (sku.main_pl || '').trim(), rest = deals.filter(d => !sameVm(d, deal));
  if(sku.hidden || isSpt(sku)) return null;
  const months = sums.map(s => { const of = list => budget(s, list, skuOf).pls.find(p => p.pl === pl); return {month: s.month, before: of(rest), after: of([...rest, deal])}; }).filter(m => m.before && m.after);
  return {pl, why: deal.why, months};
}
// what a decision keeps of it → {text, over: a month is over}
function aroundText(a){
  if(!a) return {text: 'Ngân sách: SKU đang ẩn nên không tính vào ngân sách của PL', over: false};
  return {text: `Ngân sách ${a.pl || 'Chưa có Main PL'} nếu chạy deal này: ${a.months.map(m => `${m.month.slice(5)}/${m.month.slice(0, 4)} ${m.after.level}`).join('; ')}${a.why ? ` (chưa gồm deal này: ${a.why})` : ''}`,
    over: a.months.some(m => LEVELS.indexOf(m.after.level) < 3)};
}
// how many deals of a PL its budget does not have yet: {vc: without units, vm: ASINs that lack something, without those of waits()}
const lacking = p => ({vc: p.out.filter(o => !o.deal.vm && o.why === OUT_UNITS).length, vm: p.out.filter(o => o.deal.vm && o.deal.final !== 'wait' && o.why !== OUT_HIDDEN).length});
// the ASINs of a PL that are "Manual PO, chờ giá VM" after the lock of their month: in no sum
const waits = p => p.out.filter(o => o.deal.final === 'wait' && o.why !== OUT_HIDDEN).length;

// ---------------- history ----------------
const LABEL = {sku: 'SKU', type: 'Loại deal', start_date: 'Ngày bắt đầu', end_date: 'Ngày kết thúc', price: 'Giá deal', funding: 'Funding', event: 'Event', status: 'Trạng thái', promo_link: 'Link promo', promo_code: 'Mã promotion', note: 'Ghi chú', reason: 'Lý do', return_reason: 'Góp ý', request_text: 'Góp ý',
  cm3_deal: 'CM3 tại giá deal', cm3_normal: 'CM3 thường', units: 'Unit', gmv: 'GMV', cost: 'Chi phí', max_funding: 'Funding tối đa', uplift_discount: 'Uplift giảm giá', uplift_type: 'Uplift ngoài giảm giá', units_per_day: 'Unit mỗi ngày', price_now: 'Giá đang bán', ads_rate: 'Ads %', missing: 'Đang thiếu'};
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
    if(why) errors.push(`Range chạy ${i + 1}: ${why}`); });
  return {event, errors};
}

return {TYPES, STATUSES, INPUTS, LABEL, NO_REASON, SAID, OKD, LEVELS, LEVEL_KIND, OUT_UNITS, runs, live, canOk, REVIEWS, review, talk, budget, scope, promoUsed, vmBudget, vmShown, vmId, vmRow, VM_LOCKED, oldRow, sameVm, around, aroundText, lacking, waits, months, today, started, month, loadAt, read, input, sameInputs, work, preview, adsPart, cm3Rows, cm3Cells, cm3Draw, againstNow, howText, forecastTip, fill, money, lacks, needsReason, labels, overlaps, vmClash, lastEnd, diff, readEvent};
})();
