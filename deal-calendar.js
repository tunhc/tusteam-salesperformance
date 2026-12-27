// The calendar of Kế hoạch deal (DealCalendar): the deals of one month as bars by Main PL, a PL opens into a row per SKU, and below it the uplift of
// every PL against BAU. No DOM, no Supabase, no formula: deal-plan.js picks the deals and hands in what deal-actual.js (DealActual) worked out, which also sums the uplifts.
// An entry is {deal, vm, pl, sku, asin, a, u, r}: deal = {id, type, start_date, end_date}, vm = a VM deal (own look), pl = '' without one, asin = for the card of the product on hover,
// a = DealActual.compute(), u = DealActual.uplift(), r = DealActual.result(); all null for a VM deal of a month that is not locked, and undefined or null while there is nothing to go by.
// Tests: node --test tests/deal-calendar.test.mjs
globalThis.DealCalendar = (function(){
'use strict';

const DAY = 26;   // px, the narrowest a day gets (--dc-day in dashboard.css)
const OUT = 4;   // days of room after the end of the month, for the words of a deal that begins there; a deal that goes on runs through it
const LIMIT = 5;   // the scale of the uplift goes to the highest one, at least ×2 and at most this
const STATUS = {next: ['○', 'Chưa chạy'], run: ['●', 'Đang chạy'], done: ['✓', 'Đã xong'], loss: ['✕', 'Lỗ thật']};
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
  return a.left ? 'run' : 'done';
}

// ---------------- bars ----------------
// the days of the month a deal runs on, 1 = the first; before, after = it goes on in another month. null = not in this month
function place(deal, month){
  const first = dayNo(month + '-01'), n = size(month), from = dayNo(deal.start_date) - first + 1, to = dayNo(deal.end_date) - first + 1;
  return to < 1 || from > n ? null : {from: Math.max(1, from), to: Math.min(n, to), before: from < 1, after: to > n};
}
// A bar says picture, SKU and type, in full; how deep the deal is stands on the hover card. A trouble is written out, a deal that is over has a tick
const after = i => i.status === 'loss' ? '✕ lỗ thật' : i.status === 'done' ? '✓' : '';
// px: the picture and the edges, the SKU, the type, the state
const width = i => 44 + i.sku.length * 7.6 + 14 + i.deal.type.length * 6.6 + (after(i) ? after(i).length * 6.2 + 8 : 0);
// the words always begin where the bar begins and go on after a short one. a, b = first and last day the bar takes with its words
const room = (i, n) => ({...i, a: i.from, b: Math.max(i.after ? n + OUT : i.to, Math.min(n + OUT, i.from + Math.ceil(width(i) / DAY) - 1))});
// bars of one row that meet go on different lines (lane, from 0), words included
function lanes(items){
  const ends = [];
  return [...items].sort((x, y) => x.from - y.from || y.to - x.to).map(i => { let lane = ends.findIndex(e => e < i.a); if(lane < 0) lane = ends.length; ends[lane] = i.b; return {...i, lane}; }).sort((x, y) => x.from - y.from || x.lane - y.lane);
}
// → [{pl, count, items, skus: [{sku, items}]}]
function rows(entries, month, today){
  const n = size(month), pls = new Map();
  entries.forEach(e => {
    const at = place(e.deal, month);
    if(!at) return;
    if(!pls.has(e.pl)) pls.set(e.pl, {pl: e.pl, all: []});
    pls.get(e.pl).all.push(room({...e, ...at, status: status(e, today)}, n));
  });
  return [...pls.values()].map(({pl, all}) => ({pl, count: all.length, items: lanes(all),
    skus: [...new Set(all.map(i => i.sku))].sort((a, b) => a.localeCompare(b, 'vi')).map(sku => ({sku, items: lanes(all.filter(i => i.sku === sku))}))}))
    .sort(byName);
}

// ---------------- uplift against BAU ----------------
// The deals with a day of sales in this month, each whole: also the part of it in the other month.
// → [{pl, units, gv, cr, deals, none}], the highest uplift in units first. units, gv, cr = times BAU of all of them together, null = cannot be said; none = deals without BAU, not in them
function compare(entries, month){
  const pls = new Map();
  entries.filter(e => e.u && e.a.days.some(d => !d.missing && d.date.slice(0, 7) === month)).forEach(e => { if(!pls.has(e.pl)) pls.set(e.pl, []); pls.get(e.pl).push(e.u); });
  return [...pls].map(([pl, all]) => { const on = all.filter(u => u.units !== null); return {pl, ...globalThis.DealActual.together(on), deals: on.length, none: all.length - on.length}; })
    .sort((a, b) => (a.units === null) - (b.units === null) || b.units - a.units || byName(a, b));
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
const PHASE = [['now', 'đang chạy', ['run']], ['next', 'sắp chạy', ['next']], ['done', 'đã xong', ['done', 'loss']]];
function calendarHtml(list, month, today, open, pic = () => ''){
  const n = size(month), all = n + OUT, now = today.slice(0, 7) === month ? +today.slice(8) : 0, part = v => +(v / all * 100).toFixed(3) + '%', first = (new Date(month + '-01T00:00:00Z').getUTCDay() + 6) % 7;   // 0 = Monday
  const weekend = i => (first + i) % 7 > 4, days = Array.from({length: n}, (_, i) => i);
  const back = days.filter(i => weekend(i) && (!i || !weekend(i - 1))).map(i => `<i class="dc-we" style="left:${part(i)};width:${part(weekend(i + 1) && i + 1 < n ? 2 : 1)}"></i>`).join('') + `<i class="dc-out" style="left:${part(n)}"></i>` + (now ? `<i class="dc-now" style="left:${part(now - .5)}"></i>` : '');
  const track = items => `<div class="dc-track">${back}${items.map(i => bar(i, month, pic)).join('')}</div>`;
  const next = step(month, 1);
  return `<div class="dc-cal" style="--dc-n:${all}"><div class="dc-in"><div class="dc-days">${days.map(i => `<span class="${i + 1 === now ? 'now' : weekend(i) ? 'we' : ''}"${i + 1 === now ? ' title="Hôm nay"><small>Hôm nay</small' : ''}><b>${i + 1}</b></span>`).join('')}<span class="dc-next" style="grid-column:span ${OUT}">T${+next.slice(5)} »</span></div>
    ${list.map(p => { const on = open.has(p.pl), by = PHASE.map(([k, t, of]) => [k, t, p.items.filter(i => of.includes(i.status)).length]).filter(x => x[2]);
      return `<div class="dc-pl"><div class="dp-plh"><div class="dc-stick"><button type="button" class="dp-plb" data-open="${esc(p.pl)}" aria-expanded="${on}">${CHEV}<b>${esc(name(p.pl))}</b></button><span class="dp-plc">${by.map(([k, t, c]) => `<span class="dp-st ${k}">${c} ${t}</span>`).join('')}</span></div></div></div>
      ${on ? p.skus.map(s => track(s.items)).join('') : track(p.items)}`; }).join('')}</div></div>`;
}
const TYPES = [['bd', 'Best Deal, Lightning Deal'], ['prime', 'PED'], ['amz', 'VM Deal'], ['drop', 'Price Discount'], ['cpn', 'Coupon, VPC']];
const legendHtml = () => `<div class="dc-legend dc-lg">${TYPES.map(([k, t]) => `<span class="k-${k}"><i class="dc-sq"></i>${t}</span>`).join('')}<span class="dc-sep"></span><span><i class="dc-k run"></i>Đang chạy</span><span><i class="dc-k"></i>Chưa chạy</span><span>✓ Đã xong</span><span class="dp-bad">✕ Lỗ thật</span></div>`;
const times = v => '×' + (v + 1e-9).toFixed(2);
function chartHtml(list){
  const top = Math.min(LIMIT, Math.max(2, ...list.map(p => p.units || 0))), wide = v => (Math.min(v, top) / top * 100).toFixed(2) + '%';
  return `<div class="dc-legend"><span><span class="dc-key sold"></span>Unit mỗi ngày trong deal</span><span><i class="dc-bau" aria-hidden="true"></i>BAU (×1)</span></div>
    <div class="dc-chart">${list.map(p => `<div class="dc-line"><b class="dc-pn">${esc(name(p.pl))}</b>${p.units === null ? '<span class="dc-plot none"></span>' : `<span class="dc-plot" aria-hidden="true"><span class="sold" style="width:${wide(p.units)}"></span><span class="bau" style="left:${wide(1)}"></span>${p.units > top ? '<i>»</i>' : ''}</span>`}
        <span class="dc-val">${p.units === null ? 'Chưa có BAU để so' : `Unit <b>${times(p.units)}</b>${p.gv === null ? '' : ` · GV <b>${times(p.gv)}</b>`}${p.cr === null ? '' : ` · CR <b>${times(p.cr)}</b>`}`}</span>${p.none && p.deals ? `<small>${p.none} deal chưa có BAU, không tính vào đây.</small>` : ''}</div>`).join('')}</div>`;
}

return {DAY, OUT, STATUS, KIND, kind, called, depth, size, step, status, place, room, lanes, rows, compare, calendarHtml, legendHtml, chartHtml};
})();
