// VM deal page: what a PIC sees before deciding on a quote of the VM, and what stands in the way (VmDecide). No DOM, no Supabase; the page is
// vm-deal.js, the database checks who, dates, overlap and reason again (decide_vm_deal in supabase_vm_quote.sql).
// The numbers come from the deal calculator (deal-calc.js), passed in as DC, through DealRules (deal-rules.js): no formula here.
// Tests: node --test tests/vm-decide.test.mjs
globalThis.VmDecide = (function(){
'use strict';
const VL = globalThis.VmList, DR = globalThis.DealRules;
const EPS = 1e-6;
const cents = v => Math.round(v * 100 + EPS), usd = v => (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2);
const int = v => Math.round(v).toLocaleString('en-US');
const dmy = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4), span = d => `${dmy(d.start_date)}–${dmy(d.end_date)}`;
const shift = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);

// ---------------- the lowest price of 30 and 60 days (RULE-16) ----------------
const WINDOWS = [30, 60];
const since = today => shift(today, -60);   // the first day that counts
// rows: [{day, price}] of keepa_daily and keepa_master_daily together, the Buy Box of a day; the lower one of a day counts, a day without a Buy Box does not
// → [{days, n: days with a price, low}], low null = none. The days before today only
function lows(rows, today){
  const by = new Map();
  rows.forEach(({day, price}) => { if(price > 0 && day < today && day >= since(today)) by.set(day, Math.min(by.get(day) ?? Infinity, cents(price))); });
  return WINDOWS.map(days => { const vals = [...by].filter(([d]) => d >= shift(today, -days)).map(x => x[1]); return {days, n: vals.length, low: vals.length ? Math.min(...vals) / 100 : null}; });
}
// at least 5% under the lowest of 30 days, at least one cent under the lowest of 60. max = the highest price that still passes.
// state: ok, bad, few = not enough days to say it passes, none = no price at all
function marks(price, lowest){
  return lowest.map(({days, n, low}) => {
    if(!n) return {days, n, low, max: null, state: 'none', text: `Mốc ${days} ngày: chưa có giá Keepa`};
    const max = days === 30 ? Math.floor(cents(low) * 95 / 100 + EPS) : cents(low) - 1, bad = cents(price) > max, few = n < days ? `Mới có ${n}/${days} ngày giá` : '';
    return {days, n, low, max: max / 100, state: bad ? 'bad' : few ? 'few' : 'ok',
      text: bad ? `Không đạt mốc ${days} ngày: phải từ ${usd(max / 100)} trở xuống (thấp nhất ${days} ngày là ${usd(low)}${few ? `, mới có ${n}/${days} ngày giá` : ''})`
        : few ? `Mốc ${days} ngày: mới có ${n}/${days} ngày giá, chưa kết luận được` : `Đạt mốc ${days} ngày: từ ${usd(max / 100)} trở xuống`};
  });
}

// ---------------- the price a PIC tries ----------------
const number = t => { t = t.replace(',', '.'); return /^\d{1,6}(\.\d{1,2})?$/.test(t) ? +t : NaN; };
// form: {price, funding} as typed; blank = the number of the VM; mkt = the Ads %, of the list price, blank = the one the ASIN has → {price, funding, mkt: a part or null, same: price and funding are those of the VM, errors}
function trial(form, row){
  const typed = f => String(form[f] ?? '').trim(), price = typed('price') ? number(typed('price')) : row.price, funding = typed('funding') ? number(typed('funding')) : row.funding, mkt = typed('mkt') ? number(typed('mkt')) / 100 : null, errors = [];
  if(!(price > 0)) errors.push('Giá đề nghị: phải là số lớn hơn 0, tối đa 2 số lẻ.');
  if(!(funding >= 0)) errors.push('Funding đề nghị: phải là số $ mỗi unit, từ 0 trở lên, tối đa 2 số lẻ.');
  else if(row.price !== null && funding > Math.max(price, row.funding)) errors.push('Funding đề nghị: không được cao hơn giá.');   // the VM itself may quote a funding above the price
  if(mkt !== null && !(mkt <= 1)) errors.push('%Ads: phải là số từ 0 đến 100, tối đa 2 số lẻ.');
  return {price, funding, mkt, same: price === row.price && funding === row.funding, errors};
}

// ---------------- the numbers and what to look at before pressing ----------------
const DECIDED = ['accepted', 'counter', 'declined', 'returned'];
const decided = row => DECIDED.includes(row.status) && !!row.decidedAt;
// the price and funding the decision of an ASIN rests on
const terms = row => row.status === 'counter' && row.final !== 'run' ? {price: row.askPrice, funding: row.askFunding} : {price: row.price, funding: row.funding};
const dealOf = (row, {price, funding}) => ({sku: row.sku, type: 'VM Deal', price, funding, start_date: row.start || null, end_date: row.end || null});
// the numbers stored with a decision and the price they were worked out at, for DealRules.work(): an ASIN back with its PIC may have another price of the VM by now
const stored = row => ({...row.numbers, type: 'VM Deal', price: row.status === 'accepted' || row.final || !row.before ? row.price : row.before.price});
// the moment for DealCalc.load: a deal that runs already takes the average before its first day
const loadAt = (row, now) => row.start ? DR.loadAt(row.start, now) : now;

// what is wrong with the stock for these units, '' = nothing. Also for a Vendor Central deal (Kế hoạch deal)
function shortOf(units, stock){
  const sold = !!stock && stock.left !== undefined, have = stock ? Math.floor((sold ? stock.left : stock.tot + stock.inc) + EPS) : null;   // without the forecast nothing is taken off for the sales until then
  if(have === null) return 'Chưa có số tồn kho, chưa biết có đủ hàng không';
  return units > have ? `Thiếu ${int(units - have)} unit hàng: dự kiến bán ${int(units)}, ${sold ? `tới ngày deal còn ${int(have)} (tồn và hàng về, đã trừ số bán tới lúc đó)` : `có ${int(have)} (tồn và hàng về trước ngày deal)`}` : '';
}
// row: VmQuote.term(), with the dates to look at; offer: {price, funding, mkt: the Ads % typed, as a part}; facts: DealCalc.load(); lowest: lows(); stock: a row of VmList.build(), null = not known;
// deals: Vendor Central deals (rows of deal_plan); today: US Pacific.
// row.must, or row.final 'run': a Manual PO at the lock of the month or after it. It runs, so an overlap and a first day that is over are only named. must false with final 'run':
// the leader changes a locked deal, an overlap stops it (vm-locked.js); row.kept = stored() of it when it has reached its first day
// → {ok: false, errors} or {ok, numbers: as stored with the decision, gmv, total, marks, needsReason, issues: [{text, stop}]}; stop = it cannot be accepted with this
function assess({row, offer, facts: read, lowest, stock, deals, today}, DC, cm3Calc){
  const had = row.kept || row.numbers, rate = offer.mkt ?? (had ? had.ads_rate : null), facts = read && rate !== null ? {...read, mktRate: rate} : read;   // Ads %: typed now, else kept from the last decision, else the 90 days
  const deal = dealOf(row, offer), again = (!!row.needsReason || row.status === 'returned') && !!row.numbers && row.decidedStart === row.start,   // it was accepted on these days and only lacks its reason, or the leader sent it back
    first = row.decidedStart || row.start,   // the first day it was decided on: row.start may be the one that is being chosen
    running = !!first && first <= today && !!row.numbers && (row.status === 'accepted' || row.final === 'run' || again);   // from its first day on its selling price is the deal price: it keeps what it was decided on, like a VC deal
  const must = row.must ?? row.final === 'run', r = DR.work(facts, deal, row.kept !== undefined ? row.kept : running ? stored(row) : null, DC, cm3Calc);
  if(!r.ok) return r;
  const n = r.numbers, issues = [], add = (text, stop = false) => issues.push({text, stop}), checks = marks(offer.price, lowest);
  if(!row.start) add('Chưa chọn ngày chạy', true);
  else if(row.start < today && (must || row.final === 'run')) add(`Ngày bắt đầu ${dmy(row.start)} đã qua (giờ US Pacific)`);
  else if(row.start < today && row.status !== 'accepted' && !again) add(`Ngày bắt đầu ${dmy(row.start)} đã qua (giờ US Pacific), cần chọn lại ngày`, true);
  const clash = row.start ? DR.overlaps(deals, {...deal, status: 'New'}, null) : [];
  if(clash.length) add(`Trùng ngày với deal VC: ${clash.map(d => `${d.type} ${span(d)}`).join(', ')}. Dời hoặc bỏ deal đó ở Kế hoạch deal${must ? '' : ', hoặc đổi ngày'}`, !must);
  if(n.cm3_deal !== null && n.cm3_deal < 0) add('CM3 âm');
  n.missing.forEach(m => add(m.startsWith('thiếu cost') ? `Thiếu cost, không tính được CM3${m.slice('thiếu cost'.length)}` : 'Thiếu giá đang bán, chưa tính được unit'));
  checks.filter(m => m.state !== 'ok').forEach(m => add(m.text));
  const short = shortOf(n.units, stock); if(short) add(short);
  return {ok: true, numbers: n, how: r.how, parts: r.parts, gmv: n.units === null ? null : n.units * offer.price, total: n.units === null ? null : n.units * offer.funding, marks: checks, clash, issues, needsReason: n.cm3_deal !== null && n.cm3_deal < 0 && !row.po};
}

// an accepted ASIN, or one that runs after the lock, that had no cost: the numbers stored with it and the CM3 of now; null = still none
// a CM3 that was stored later, for the history. v: the new value; status 'pending' only means "back to the PIC" before the lock, after it the status is the one of the lock
const lateText = v => `Đã có cost, CM3 ${usd(v.cm3)}` + (v.cm3 >= 0 ? '' : v.final ? v.reason ? `. Lý do: ${v.reason}` : ': âm, chưa có lý do' : v.status === 'pending' ? ': âm nên cần lý do' : '');
const lacksCost = row => (row.final ? row.final === 'run' : row.status === 'accepted') && row.cm3 === null && !!row.numbers;
function withCost(row, facts, DC, cm3Calc){
  const r = DR.work(facts, dealOf(row, row), stored(row), DC, cm3Calc);
  return r.ok && r.numbers.cm3_deal !== null ? r.numbers : null;
}
// target units of a day: the weekly split of its month when the SKU has one, else the monthly target spread evenly, as in Tồn kho vs target; null = no target
function dailyTarget(weeks, monthly, day){
  const first = day.slice(0, 8) + '01', last = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0)).toISOString().slice(0, 10), span = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5 + 1;
  const inMonth = weeks.map(w => { const a = String(w.period_start || w.week_start).slice(0, 10); return {a, b: String(w.period_end || shift(String(w.week_start).slice(0, 10), 6)).slice(0, 10), units: +w.target_units || 0}; }).filter(w => w.b >= first && w.a <= last);
  if(inMonth.length){ const w = inMonth.find(w => day >= w.a && day <= w.b); return w ? w.units / span(w.a, w.b) : null; }
  return monthly && +monthly.target_units > 0 ? +monthly.target_units / span(first, last) : null;
}
// the ASINs somebody has to decide on: their own; a leader also those of nobody
// nobody once the month is locked
const waits = (row, me, lead) => !row.final && (row.status === 'pending' || row.status === 'returned') && ((!!me && row.pic === me) || (lead && row.pic === VL.NOBODY));

return {lows, marks, since, trial, shortOf, assess, decided, terms, stored, loadAt, lateText, lacksCost, withCost, dailyTarget, waits, usd};
})();
