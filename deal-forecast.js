// How right the expected units were, and what the uplift factors should be going by what the deals really did (DealForecast). To look at only: it stores nothing and
// changes no factor. No DOM, no Supabase; the page is deal-plan.js ("Dự báo đúng tới đâu"). The real units and the real uplift are those of deal-actual.js, the factors
// in use and their steps come from the deal calculator (DC.factors, DC.discountStep, DC.discountUplift): neither is repeated here. Needs deal-rules.js and deal-actual.js.
// Tests: node --test tests/deal-forecast.test.mjs
globalThis.DealForecast = (function(){
'use strict';

const R = globalThis.DealRules, A = globalThis.DealActual;
const MIN = 5;   // deals behind a factor before one is suggested
const WHY = {dates: 'thiếu hoặc sai ngày', type: 'thiếu loại deal', off: 'Rejected hoặc Cancelled', twice: 'trùng với một deal khác đã tính', noSales: 'SKU không có số bán', notRun: 'không có chi promo trong những ngày chạy, coi như không chạy',
  noDays: 'không có ngày nào có số bán trong deal hoặc trước deal', same: 'trùng ngày với deal khác', prior: 'trước đó có deal khác', low: 'trước deal bán dưới 1 unit mỗi ngày'};
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isDay = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(Date.parse(v)).toISOString().slice(0, 10) === v;
// the number in the middle: one deal that sold ten times as much does not move it
const middle = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---------------- expected units against real units ----------------
// list: [{expected, real}] → error = sum of the differences without their sign ÷ expected units, lean = (real − expected) ÷ expected; null when nothing was expected
function error(list){
  const sum = f => list.reduce((t, x) => t + f(x), 0), expected = sum(x => x.expected), real = sum(x => x.real);
  return {n: list.length, expected, real, error: expected > 0 ? sum(x => Math.abs(x.real - x.expected)) / expected : null, lean: expected > 0 ? (real - expected) / expected : null};
}
const points = v => Math.round(v * 100);   // whole %, as on screen: the change is between the two numbers that are shown
// entries: [{deal, a: DealActual.compute()}]. Only finished deals; those not in the plan any more have a = null
// → the months of their first days, latest first: {month, ...error(), deals: [{deal, expected, real}], lacks: [{deal, why}], change: % points against the month before it that has an error, from: that month}
function months(entries){
  const by = new Map();
  entries.forEach(({deal, a}) => {
    if(!a || a.left) return;
    const k = R.month(deal), m = by.get(k) || by.set(k, {deals: [], lacks: []}).get(k), why = [deal.units === null && 'unit dự kiến', a.state === 'none' && 'unit thật'].filter(Boolean);
    if(why.length) m.lacks.push({deal, why: 'thiếu ' + why.join(' và ')}); else m.deals.push({deal, expected: deal.units, real: a.units});
  });
  let last = null;
  return [...by].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([month, m]) => {
    const out = {month, ...error(m.deals), ...m, change: null, from: null};
    if(out.error !== null){ if(last) Object.assign(out, {change: points(out.error) - points(last.error), from: last.month}); last = out; }
    return out;
  }).reverse();
}

// ---------------- the deals of the old plan ----------------
// the type on the dashboard for one of the old file ("VM Deal (Vendor Manager)", "VPC - Vendor Powered Coupon"), null = none
const typeOf = (name, types) => types.find(t => String(name || '').trim().toLowerCase().startsWith(t.toLowerCase())) || null;
const same = d => [d.sku, d.type, d.start_date, d.end_date].join('|');
// rows of deal_plan_old ({row_no, sku, ...cells}) → {deals: in the shape of a deal of the plan, each once; out: [{deal, why}] that cannot be used, whatever they sold;
//   more: those of out that only lack a type: they may have run, so they can be the "other deal" of the SKU}. plan: the deals of the dashboard
function old(rows, types, plan){
  const have = new Set(plan.filter(R.runs).map(same)), first = new Map(), deals = [], out = [], more = [], off = c => /reject|cancel/i.test(c.status || ''), days = d => [d.sku, d.start_date, d.end_date].join('|');
  rows.forEach(c => {
    const price = isNum(c.price) && c.price > 0 ? c.price : null, now = isNum(c.price_now) && c.price_now > 0 ? c.price_now : null;
    const deal = {id: 'old ' + c.row_no, old: true, sku: c.sku, type: typeOf(c.type, types), start_date: c.start_date, end_date: c.end_date, price, price_now: price && now, units: null, cost: null, status: 'Completed', removed_at: null};
    const why = !isDay(c.start_date) || !isDay(c.end_date) || c.end_date < c.start_date ? WHY.dates : !deal.type ? WHY.type : off(c) ? WHY.off : have.has(same(deal)) || first.has(same(deal)) ? WHY.twice : '';
    if(!why){ first.set(same(deal), deal); deals.push(deal); return; }
    const twin = why === WHY.twice && first.get(same(deal));
    if(twin && offOf(twin) === null) Object.assign(twin, {price: deal.price, price_now: deal.price_now});   // the same deal, and only this row has both prices
    out.push({deal, why}); if(why === WHY.type && !off(c)) more.push(deal);
  });
  const typed = new Set(deals.map(days));
  return {deals, out, more: more.filter(d => !typed.has(days(d)))};   // the same days as a deal that has its type: that deal, written twice
}

// ---------------- which deals can say something about a factor ----------------
const offOf = d => d.price_now > 0 && d.price > 0 ? 1 - d.price / d.price_now : null;
// plan, before, more: [{deal, a: compute(), r: result()}] of the dashboard, of old().deals and of old().more, others: more deals of these SKUs (accepted VM deals of a month that is not locked)
// → [{deal, off: part off the price or null, uplift, before: units a day before it, days: with sales in it, why: '' = can be used, wait: not finished yet}]
function judge(plan, before, others, more = []){
  // an old deal without promo on its days did not run, so it is no "other deal" either
  const gone = ({a, r}) => !r ? '' : !r.during.days ? WHY.noDays : a.promo > 0 ? '' : r.during.perDay || r.before.perDay ? WHY.notRun : WHY.noSales;
  const kept = before.map(x => ({...x, gone: gone(x)})), twice = o => before.some(({deal: d}) => d.type === 'VM Deal' && d.sku === o.sku && d.start_date === o.start_date && d.end_date === o.end_date);   // an accepted VM deal that is in the old plan too: one deal
  const all = [...plan.map(x => x.deal), ...others.filter(o => !twice(o)), ...[...kept, ...more].filter(x => !gone(x)).map(x => x.deal)];
  return [...plan.filter(x => x.a), ...kept].map(({deal, r, gone}) => ({deal, off: offOf(deal), uplift: r && r.uplift, before: r && r.before.perDay, days: r && r.during.days, wait: !r,
    why: !r ? '' : gone || (!r.during.days || !r.before.days ? WHY.noDays : R.overlaps(all, deal, deal.id).length ? WHY.same : A.prior(deal, all).length ? WHY.prior : r.before.perDay < 1 ? WHY.low : '')}));
}
const inPeak = d => isDay(d.start_date) && isDay(d.end_date) && d.start_date <= d.end_date && R.months(d).some(m => /-1[12]$/.test(m));
// judged: judge() and the rows old() left out; noPeak: without the deals that run on a day of November or December → {use, wait, out: [{why, n}] the most first, peak: how many noPeak took away}
function choose(judged, noPeak){
  const list = noPeak ? judged.filter(x => !inPeak(x.deal)) : judged, by = new Map();
  list.forEach(x => { if(x.why) by.set(x.why, (by.get(x.why) || 0) + 1); });
  return {use: list.filter(x => !x.wait && !x.why), wait: list.filter(x => x.wait).length, out: [...by].map(([why, n]) => ({why, n})).sort((a, b) => b.n - a.n), peak: judged.length - list.length};
}

// ---------------- what the factors should be ----------------
// factors: DC.factors(), or any other set to try; deals: [{deal, off, uplift}] as in choose().use
//   suggested = the factor in use × the number in the middle of real uplift ÷ uplift by both tables, to 0.05; null = fewer than MIN deals. Each table takes the other one as right
//   times     = the number in the middle of the real uplift, of every deal of the type, also those without a discount to work out; nAll = how many
// → {type: [{key, now, n, suggested, nAll, times, deals}], discount: [{key: from this % on, now, n, suggested, deals}], flat: deals without any discount, in no row of the second table}
//   deals: as given, with expected (null = no price) and used: it is behind the suggested factor
function suggest(factors, deals, DC){
  const full = deals.map(x => { const known = x.off !== null; return {...x, used: known, step: known ? DC.discountStep(x.off, factors.discount) : null, expected: known ? factors.type[x.deal.type] * DC.discountUplift(x.off, factors.discount) : null}; });
  const row = (key, now, list) => { const on = list.filter(x => x.used); return {key, now, n: on.length, suggested: on.length < MIN ? null : Math.round(now * middle(on.map(x => x.uplift / x.expected)) * 20 + 1e-9) / 20, deals: list}; };
  return {
    type: Object.entries(factors.type).map(([t, now]) => { const list = full.filter(x => x.deal.type === t); return {...row(t, now, list), nAll: list.length, times: list.length < MIN ? null : middle(list.map(x => x.uplift))}; }),
    discount: Object.keys(factors.discount).map(Number).sort((a, b) => a - b).map(from => row(from, factors.discount[from], full.filter(x => x.step === from))),
    flat: full.filter(x => x.used && x.step === null).length};
}

// ---------------- how it looks ----------------
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const int = v => Math.round(v).toLocaleString('en-US'), my = m => m.slice(5, 7) + '/' + m.slice(0, 4), dmy = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4), times = v => '×' + (v + 1e-9).toFixed(2), pct = v => (v * 100).toFixed(1).replace('-', '−') + '%';
const leanText = v => v === null ? '—' : points(v) === 0 ? 'bán sát dự kiến' : `bán ${v < 0 ? 'thấp' : 'cao'} hơn dự kiến ${Math.abs(points(v))}%`;
const changeText = m => m.change === null ? '—' : m.change === 0 ? `Không đổi so với ${my(m.from)}` : `${m.change < 0 ? 'Giảm' : 'Tăng'} ${Math.abs(m.change)} điểm % so với ${my(m.from)}`;
const discountText = (from, keys) => { const next = keys.filter(k => k > from).sort((a, b) => a - b)[0]; return next === undefined ? `Từ ${from}% trở lên` : from === 0 ? `Dưới ${next}%` : `${from}% đến dưới ${next}%`; };
const few = n => `<span class="df-few">Chưa đủ deal <b>${n}/${MIN}</b></span>`;
const table = (head, rows) => `<div class="tablewrap df-wrap"><table><thead><tr>${head.map(([t, num]) => `<th${num ? ' class="num"' : ''}>${t}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const open = (attr, v, label, say) => `<button type="button" class="df-open" data-${attr}="${esc(v)}" aria-label="${esc(say)}">${esc(label)}</button>`;

function monthsHtml(list){
  if(!list.length) return '<div class="empty">Chưa có deal nào đã xong để so.</div>';
  return table([['Tháng'], ['Sai số', 1], ['So với tháng trước'], ['Cả tháng'], ['Unit dự kiến', 1], ['Unit thật', 1], ['Deal đã xong', 1]], list.map(m => `<tr><td>${open('fcmonth', m.month, my(m.month), `Xem các deal của tháng ${my(m.month)}`)}</td>
    <td class="num"><b class="df-big">${m.error === null ? '—' : points(m.error) + '%'}</b></td><td>${changeText(m)}</td><td>${leanText(m.lean)}</td><td class="num">${m.n ? int(m.expected) : '—'}</td><td class="num">${m.n ? int(m.real) : '—'}</td>
    <td class="num">${m.n + m.lacks.length}${m.lacks.length ? `<small> ${m.lacks.length} deal chưa so được</small>` : ''}</td></tr>`));
}
const suggestHtml = r => r.suggested === null ? few(r.n) : `<b class="df-big">${times(r.suggested)}</b> <small>${r.n} deal</small><div class="df-way">${r.suggested > r.now ? '▲ nên cao hơn' : r.suggested < r.now ? '▼ nên thấp hơn' : '= giữ nguyên'}</div>`;
const typeHtml = s => table([['Loại deal'], ['Đang dùng', 1], ['Thật cho thấy', 1], ['Trong deal bán gấp', 1]], s.type.map(r => `<tr><td>${open('fctype', r.key, r.key, `Xem các deal ${r.key}`)}</td><td class="num">${times(r.now)}</td><td class="num">${suggestHtml(r)}</td>
  <td class="num">${r.times === null ? few(r.nAll) : `<b>${times(r.times)}</b> <small>${r.nAll} deal</small>`}</td></tr>`));
const discountHtml = s => { const keys = s.discount.map(r => r.key); return table([['Mức giảm giá'], ['Đang dùng', 1], ['Thật cho thấy', 1]], s.discount.map(r => { const t = discountText(r.key, keys); return `<tr><td>${open('fcoff', r.key, t, `Xem các deal giảm giá ${t}`)}</td><td class="num">${times(r.now)}</td><td class="num">${suggestHtml(r)}</td></tr>`; })); };
// what the suggestion rests on. c: choose()
function countsHtml(c, s){
  const own = c.use.filter(x => !x.deal.old).length, blank = c.use.filter(x => x.off === null).length;
  const lines = [...c.out.map(o => `<b>${o.n} deal</b> bị loại: ${o.why}`), c.wait && `<b>${c.wait} deal</b> chưa xong`, c.peak && `<b>${c.peak} deal</b> đang bỏ: có chạy trong tháng 11 hoặc 12`,
    blank && `<b>${blank} deal</b> dùng được nhưng thiếu giá nên không biết giảm bao nhiêu %: chỉ tính ở cột "Trong deal bán gấp"`, s.flat && `<b>${s.flat} deal</b> dùng được nhưng không giảm giá: không nằm ở dòng nào của bảng mức giảm`].filter(Boolean);
  return `<p>Dùng được <b>${c.use.length} deal</b>: ${own} deal trên dashboard, ${c.use.length - own} deal trong Kế hoạch cũ.</p>${lines.length ? `<ul>${lines.map(t => `<li>${t}</li>`).join('')}</ul>` : ''}`;
}

const cells = d => `<td><b>${esc(d.sku)}</b>${d.old ? '<small> kế hoạch cũ</small>' : ''}</td><td>${esc(d.type)}</td><td>${dmy(d.start_date)} – ${dmy(d.end_date)}</td><td class="num">${offOf(d) === null ? '—' : pct(offOf(d))}</td>`, HEAD = [['SKU'], ['Loại deal'], ['Ngày chạy'], ['% giảm giá', 1]];
const byDay = (a, b) => a.deal.start_date < b.deal.start_date ? 1 : a.deal.start_date > b.deal.start_date ? -1 : a.deal.sku.localeCompare(b.deal.sku, 'vi');
const monthDeals = m => (m.deals.length ? table([...HEAD, ['Unit dự kiến', 1], ['Unit thật', 1], ['Chênh lệch', 1]], [...m.deals].sort(byDay).map(x => `<tr>${cells(x.deal)}<td class="num">${int(x.expected)}</td><td class="num">${int(x.real)}</td><td class="num">${x.real < x.expected ? '−' : x.real > x.expected ? '+' : ''}${int(Math.abs(x.real - x.expected))}</td></tr>`)) : '')
  + (m.lacks.length ? `<h4>${m.lacks.length} deal chưa so được</h4>${table([...HEAD, ['Vì sao']], [...m.lacks].sort(byDay).map(x => `<tr>${cells(x.deal)}<td>${x.why}</td></tr>`))}` : '');
// the deals behind a factor. Those without a discount are only behind "Trong deal bán gấp"
function factorDeals(r){
  const part = list => table([...HEAD, ['Dự kiến bán gấp', 1], ['Thật bán gấp', 1]], [...list].sort(byDay).map(x => `<tr>${cells(x.deal)}<td class="num">${x.expected === null ? '—' : times(x.expected)}</td><td class="num"><b>${times(x.uplift)}</b></td></tr>`)), on = r.deals.filter(x => x.used), rest = r.deals.filter(x => !x.used);
  return (on.length ? part(on) : '<p>Chưa có deal nào dùng được cho hệ số này.</p>') + (rest.length ? `<h4>${rest.length} deal thiếu giá, chỉ tính ở cột "Trong deal bán gấp"</h4>${part(rest)}` : '');
}

return {MIN, WHY, error, months, old, judge, choose, suggest, leanText, changeText, discountText, monthsHtml, typeHtml, discountHtml, countsHtml, monthDeals, factorDeals};
})();
