// The calendar of Kế hoạch deal (DealCalendar): the deals of one month as bars by Main PL, a PL opens into a row per SKU, and below it what every PL
// sold against what it should have. No DOM, no Supabase, no formula for units: deal-plan.js picks the deals and hands in what deal-actual.js worked out.
// An entry is {deal, vm, pl, sku, asin, a, r}: deal = {id, type, start_date, end_date}, vm = a VM deal (own look), pl = '' without one, asin = for the card of the product on hover,
// a = DealActual.compute(), r = DealActual.result(); both null for a VM deal of a month that is not locked, and undefined or null while there is nothing to go by.
// Tests: node --test tests/deal-calendar.test.mjs
globalThis.DealCalendar = (function(){
'use strict';

const DAY = 26;   // px, the narrowest a day gets (--dc-day in dashboard.css)
const OUT = 4;   // days of room after the end of the month, for the words of a deal that begins there; a deal that goes on runs through it
const LIMIT = 1.5;   // the scale of the comparison ends at 150% of what should have been sold
const STATUS = {next: ['○', 'Chưa chạy'], run: ['●', 'Đang chạy'], short: ['▼', 'Đang hụt'], done: ['✓', 'Đã xong'], late: ['▽', 'Xong, bán hụt'], loss: ['✕', 'Lỗ thật']};
// The colour of a type, and its short name on the hover card, are those of the Deals alert on Home (dwKind, DW_SHORT in home.js; .k-* in dashboard.css)
const KIND = {'Best Deal': 'bd', 'Lightning Deal': 'bd', PED: 'prime', 'Price Discount': 'drop', Coupon: 'cpn', VPC: 'cpn'}, NAME = {'Best Deal': 'BD', 'Lightning Deal': 'Lightning', Coupon: 'Cpn', 'VM Deal': 'VM'};
const kind = type => 'k-' + (KIND[type] || 'amz');
// how deep, against the price of the day the deal was saved: 'BD −20%', a coupon 'Cpn 20%', '' = not known
const depth = d => { const v = d.price_now > 0 && (d.price ?? null) !== null ? Math.round((1 - d.price / d.price_now) * 100) : 0; return v > 0 ? (d.type === 'Coupon' ? '' : '−') + v + '%' : ''; };
const called = d => [NAME[d.type] || d.type, depth(d)].filter(Boolean).join(' ');
const NO_PL = 'Chưa có Main PL';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const dayNo = iso => Date.parse(iso) / 864e5, dm = d => d.slice(8, 10) + '/' + d.slice(5, 7), int = v => Math.round(v).toLocaleString('en-US');
const size = month => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const step = (month, by) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7); };
const name = pl => pl || NO_PL, byName = (a, b) => name(a.pl).localeCompare(name(b.pl), 'vi');

// a key of STATUS. Without sales to go by (a VM deal of an open month, or not read yet) the days alone say it
function status({deal, a, r}, today){
  if(today < deal.start_date) return 'next';
  if(!a) return deal.end_date < today ? 'done' : 'run';
  if(r && r.loss) return 'loss';
  return a.left ? a.short ? 'short' : 'run' : a.short ? 'late' : 'done';
}

// ---------------- bars ----------------
// the days of the month a deal runs on, 1 = the first; before, after = it goes on in another month. null = not in this month
function place(deal, month){
  const first = dayNo(month + '-01'), n = size(month), from = dayNo(deal.start_date) - first + 1, to = dayNo(deal.end_date) - first + 1;
  return to < 1 || from > n ? null : {from: Math.max(1, from), to: Math.min(n, to), before: from < 1, after: to > n};
}
// A bar says picture, SKU and type, in full; how deep the deal is stands on the hover card. A trouble is written out, a deal that is over has a tick
const TROUBLE = {short: '▼ đang hụt', late: '▼ bán hụt', loss: '✕ lỗ thật'}, after = i => TROUBLE[i.status] || (i.status === 'done' ? '✓' : '');
// px: the picture and the edges, the SKU, the type, the state
const width = i => 44 + i.sku.length * 7.6 + 14 + i.deal.type.length * 6.6 + (after(i) ? after(i).length * 6.2 + 8 : 0);
// the words always begin where the bar begins and go on after a short one. a, b = first and last day the bar takes with its words
const room = (i, n) => ({...i, a: i.from, b: Math.max(i.after ? n + OUT : i.to, Math.min(n + OUT, i.from + Math.ceil(width(i) / DAY) - 1))});
// bars of one row that meet go on different lines (lane, from 0), words included
function lanes(items){
  const ends = [];
  return [...items].sort((x, y) => x.from - y.from || y.to - x.to).map(i => { let lane = ends.findIndex(e => e < i.a); if(lane < 0) lane = ends.length; ends[lane] = i.b; return {...i, lane}; }).sort((x, y) => x.from - y.from || x.lane - y.lane);
}
// → [{pl, count, short, items, skus: [{sku, items}]}], the PL with the most deals that sell too little first
function rows(entries, month, today){
  const n = size(month), pls = new Map();
  entries.forEach(e => {
    const at = place(e.deal, month);
    if(!at) return;
    if(!pls.has(e.pl)) pls.set(e.pl, {pl: e.pl, all: []});
    pls.get(e.pl).all.push(room({...e, ...at, status: status(e, today)}, n));
  });
  return [...pls.values()].map(({pl, all}) => ({pl, count: all.length, short: all.filter(i => i.status === 'short').length, items: lanes(all),
    skus: [...new Set(all.map(i => i.sku))].sort((a, b) => a.localeCompare(b, 'vi')).map(sku => ({sku, items: lanes(all.filter(i => i.sku === sku))}))}))
    .sort((a, b) => b.short - a.short || byName(a, b));
}

// ---------------- sold against what should have been sold ----------------
// The deals with a day of sales in this month, each with all its numbers as in the table: also the part of it in the other month.
// → [{pl, units, expected, ratio, short, deals, noPlan, shared}], the lowest ratio first
//   units: a day on which two of these deals of a SKU ran counts once (shared = days like that); noPlan = deals without expected units, not in the sums; ratio null = nothing to compare
function compare(entries, month){
  const pls = new Map();
  entries.filter(e => e.a && e.a.days.some(d => !d.missing && d.date.slice(0, 7) === month)).forEach(e => {
    if(!pls.has(e.pl)) pls.set(e.pl, {pl: e.pl, units: 0, expected: 0, deals: 0, noPlan: 0, shared: 0, seen: new Set()});
    const p = pls.get(e.pl);
    if(e.a.expected === null) return void p.noPlan++;
    p.deals++; p.expected += e.a.expected;
    e.a.days.forEach(d => { const key = e.sku + ' ' + d.date; if(!p.seen.has(key)){ p.seen.add(key); p.units += d.units; } else if(!d.missing) p.shared++; });
  });
  return [...pls.values()].map(({seen, ...p}) => { const ratio = p.expected > 0 ? p.units / p.expected : null; return {...p, ratio, short: ratio !== null && ratio < .8 - 1e-9}; })
    .sort((a, b) => (a.ratio === null) - (b.ratio === null) || a.ratio - b.ratio || byName(a, b));
}

// ---------------- html ----------------
const icon = s => `<i class="dc-i ${s}" aria-hidden="true">${STATUS[s][0]}</i>`;
function bar(i, month, pic){
  const total = i.b - i.a + 1, len = (i.after ? i.b : i.to) - i.from + 1, days = dm(i.deal.start_date) + '–' + dm(i.deal.end_date), end = after(i);
  const on = [i.before && 'còn từ tháng trước', i.after && 'còn tiếp ở tháng sau'].filter(Boolean).map(t => ', ' + t).join('');
  const say = `${i.deal.type}, SKU ${i.sku}, ${days}, ${STATUS[i.status][1].toLowerCase()}${i.vm ? ', VM deal, chỉ để xem' : ''}${on}`;
  return `<button type="button" class="dc-bar ${kind(i.deal.type)} ${i.status}${i.vm ? ' vm' : ''}${i.before ? ' before' : ''}${i.after ? ' after' : ''}" data-deal="${esc(i.deal.id)}"${i.asin ? ` data-pid="${esc(i.asin)}"` : ''} style="grid-column:${i.a}/${i.b + 1};grid-row:${i.lane + 1}" aria-label="${esc(say)}" title="${esc(say)}"><span class="dc-b" style="width:${+(len / total * 100).toFixed(3)}%"></span><span class="dc-t">${pic(i.sku)}<b>${esc(i.sku)}</b><em>${esc(i.deal.type)}</em>${end ? `<small>${end}</small>` : ''}</span></button>`;
}
// open = the PLs that show a row per SKU, else the deals of the PL stand as close as they can. Every deal is there once
// pic(sku) = html of its picture
const CHEV = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
const PHASE = [['now', 'đang chạy', ['run', 'short']], ['next', 'sắp chạy', ['next']], ['done', 'đã xong', ['done', 'late', 'loss']]];
function calendarHtml(list, month, today, open, pic = () => ''){
  const n = size(month), all = n + OUT, now = today.slice(0, 7) === month ? +today.slice(8) : 0, part = v => +(v / all * 100).toFixed(3) + '%', first = (new Date(month + '-01T00:00:00Z').getUTCDay() + 6) % 7;   // 0 = Monday
  const weekend = i => (first + i) % 7 > 4, days = Array.from({length: n}, (_, i) => i);
  const back = days.filter(i => weekend(i) && (!i || !weekend(i - 1))).map(i => `<i class="dc-we" style="left:${part(i)};width:${part(weekend(i + 1) && i + 1 < n ? 2 : 1)}"></i>`).join('') + `<i class="dc-out" style="left:${part(n)}"></i>` + (now ? `<i class="dc-now" style="left:${part(now - .5)}"></i>` : '');
  const track = items => `<div class="dc-track">${back}${items.map(i => bar(i, month, pic)).join('')}</div>`;
  const next = step(month, 1);
  return `<div class="dc-cal" style="--dc-n:${all}"><div class="dc-in"><div class="dc-days">${days.map(i => `<span class="${i + 1 === now ? 'now' : weekend(i) ? 'we' : ''}"${i + 1 === now ? ' title="Hôm nay"><small>Hôm nay</small' : ''}><b>${i + 1}</b></span>`).join('')}<span class="dc-next" style="grid-column:span ${OUT}">T${+next.slice(5)} »</span></div>
    ${list.map(p => { const on = open.has(p.pl), by = PHASE.map(([k, t, of]) => [k, t, p.items.filter(i => of.includes(i.status)).length]).filter(x => x[2]);
      return `<div class="dc-pl"><div class="dp-plh"><button type="button" class="dp-plb" data-open="${esc(p.pl)}" aria-expanded="${on}">${CHEV}<b>${esc(name(p.pl))}</b></button><span class="dp-plc">${by.map(([k, t, c]) => `<span class="dp-st ${k}">${c} ${t}</span>`).join('')}${p.short ? `<span class="dp-bad">${STATUS.short[0]} ${p.short} đang hụt</span>` : ''}</span></div></div>
      ${on ? p.skus.map(s => track(s.items)).join('') : track(p.items)}`; }).join('')}</div></div>`;
}
const TYPES = [['bd', 'Best Deal, Lightning Deal'], ['prime', 'PED'], ['amz', 'VM Deal'], ['drop', 'Price Discount'], ['cpn', 'Coupon, VPC']];
const legendHtml = () => `<div class="dc-legend dc-lg">${TYPES.map(([k, t]) => `<span class="k-${k}"><i class="dc-sq"></i>${t}</span>`).join('')}<span class="dc-sep"></span><span><i class="dc-k run"></i>Đang chạy</span><span><i class="dc-k"></i>Chưa chạy</span><span>✓ Đã xong</span><span class="dp-bad">▼ Bán hụt trên 20%</span><span class="dp-bad">✕ Lỗ thật</span></div>`;
function chartHtml(list){
  const wide = r => Math.min(r, LIMIT) / LIMIT * 100;
  return `<div class="dc-legend"><span><span class="dc-key plan"></span>Đáng lẽ đã bán (100%)</span><span><span class="dc-key sold"></span>Bán thật</span><span><span class="dc-key bad"></span>Bán thật, ${STATUS.short[0]} hụt trên 20%</span></div>
    <div class="dc-chart">${list.map(p => { const pct = p.ratio === null ? '' : (p.ratio * 100).toFixed(1).replace('-', '−') + '%', notes = [p.noPlan && `${p.noPlan} deal chưa có unit dự kiến, chưa so được`, p.shared && 'Có ngày hai deal tính chung số bán, chỉ cộng một lần'].filter(Boolean);
      return `<div class="dc-line"><b class="dc-pn">${esc(name(p.pl))}</b>${p.ratio === null ? '<span class="dc-plot none"></span>' : `<span class="dc-plot" aria-hidden="true" title="Bán thật ${int(p.units)}, đáng lẽ ${int(p.expected)}"><span class="plan" style="width:${wide(1).toFixed(2)}%"></span><span class="sold${p.short ? ' bad' : ''}" style="width:${Math.max(0, wide(p.ratio)).toFixed(2)}%"></span>${p.ratio > LIMIT ? '<i>»</i>' : ''}</span>`}
        <span class="dc-val">${p.deals ? `<b>${int(p.units)} / ${int(p.expected)}</b> unit${pct ? ` · <b>${pct}</b>` : ''}${p.short ? ` <span class="dp-bad">${STATUS.short[0]} hụt</span>` : ''}` : 'Chưa so được'}</span>${notes.length ? `<small>${notes.join('. ')}.</small>` : ''}</div>`; }).join('')}</div>`;
}

return {DAY, OUT, STATUS, KIND, kind, called, depth, size, step, status, place, room, lanes, rows, compare, calendarHtml, legendHtml, chartHtml};
})();
