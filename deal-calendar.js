// The calendar of Kế hoạch deal (DealCalendar): the deals of one month as bars, a row per Main PL that opens into its SKUs, and below it what every PL
// sold against what it should have. No DOM, no Supabase, no formula for units: deal-plan.js picks the deals and hands in what deal-actual.js worked out.
// An entry is {deal, vm, pl, sku, asin, a, r}: deal = {id, type, start_date, end_date}, vm = a VM deal (own look), pl = '' without one, asin = for the card of the product on hover,
// a = DealActual.compute(), r = DealActual.result(); both null for a VM deal of a month that is not locked, and undefined or null while there is nothing to go by.
// Tests: node --test tests/deal-calendar.test.mjs
globalThis.DealCalendar = (function(){
'use strict';

const DAY = 28;   // px, the narrowest a day gets (--dc-day in dashboard.css)
const LIMIT = 1.5;   // the scale of the comparison ends at 150% of what should have been sold
const STATUS = {next: ['○', 'Chưa chạy'], run: ['●', 'Đang chạy'], short: ['▼', 'Đang hụt'], done: ['✓', 'Đã xong'], late: ['▽', 'Xong, bán hụt'], loss: ['✕', 'Lỗ thật']};
// the colour of a type, the groups of the Deals alert on Home and Market (.mk-dk in dashboard.css): deal badge red, Prime blue, other Amazon deal purple, a lower price amber, coupon green
const KIND = {'Best Deal': 'bd', 'Lightning Deal': 'bd', PED: 'prime', 'Price Discount': 'drop', Coupon: 'cpn', VPC: 'cpn'}, kind = type => 'k-' + (KIND[type] || 'amz');
// 'Best Deal −20%', against the price of the day the deal was saved, and with the SKU the chip of the Deals alert
const called = d => d.type + (d.price_now > 0 && (d.price ?? null) !== null && Math.round((1 - d.price / d.price_now) * 100) > 0 ? ` −${Math.round((1 - d.price / d.price_now) * 100)}%` : '');
const chip = (sku, d) => `<span class="mk-dk dc-c ${kind(d.type)}">${esc(sku)}<em>${esc(called(d))}</em></span>`;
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
// what a bar says: picture, SKU and type. Its colour is that of the type; how full it is, the symbol and, for a trouble, the words tell the state
const trouble = i => ['short', 'late', 'loss'].includes(i.status) ? STATUS[i.status][1].toLowerCase() : '';
// px: the picture, the SKU, the type, the symbol, the trouble
const width = i => 29 + 18 + i.sku.length * 8 + 5 + called(i.deal).length * 6.8 + 18 + (trouble(i) ? trouble(i).length * 6.6 + 6 : 0);
// That stands above the bar and always begins where the bar begins; only at the end of the month it moves left as far as it has to.
// a, b = first and last day the bar takes with its words
function room(i, n){
  const need = Math.ceil(width(i) / DAY), a = Math.max(1, Math.min(i.from, n - need + 1));
  return {...i, a, b: Math.max(i.to, Math.min(n, a + need - 1))};
}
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
  const total = i.b - i.a + 1, len = i.to - i.from + 1, part = v => +(v / total * 100).toFixed(3) + '%', left = part(i.from - i.a), days = dm(i.deal.start_date) + '–' + dm(i.deal.end_date);
  const on = [i.before && 'còn từ tháng trước', i.after && 'còn tiếp ở tháng sau'].filter(Boolean).map(t => ', ' + t).join('');
  const say = `${i.deal.type}, SKU ${i.sku}, ${days}, ${STATUS[i.status][1].toLowerCase()}${i.vm ? ', VM deal, chỉ để xem' : ''}${on}`;
  return `<button type="button" class="dc-bar ${kind(i.deal.type)} ${i.status}${i.vm ? ' vm' : ''}" data-deal="${esc(i.deal.id)}"${i.asin ? ` data-pid="${esc(i.asin)}"` : ''} style="grid-column:${i.a}/${i.b + 1};grid-row:${i.lane + 1}" aria-label="${esc(say)}" title="${esc(say)}"><span class="dc-l"><span style="flex:0 9999 ${left}"></span><span class="dc-t">${pic(i.sku)}${chip(i.sku, i.deal)}${icon(i.status)}${trouble(i) ? `<small class="${i.status}">${trouble(i)}</small>` : ''}</span></span><span class="dc-b${i.before ? ' before' : ''}${i.after ? ' after' : ''}" style="margin-left:${left};width:${part(len)}">${i.before ? '<i aria-hidden="true">«</i>' : ''}${i.after ? '<i class="dc-on" aria-hidden="true">»</i>' : ''}</span></button>`;
}
// open = the PLs that show their SKUs. An open PL has its bars in the rows of the SKUs, so every deal is there once
// pic(sku) = html of its picture, on every bar; a closed PL also shows those of its first SKUs
function calendarHtml(list, month, today, open, pic = () => ''){
  const n = size(month), now = today.slice(0, 7) === month ? +today.slice(8) : 0, line = now ? `<span class="dc-now" style="left:${(now - 1) / n * 100}%;width:${100 / n}%"></span>` : '';
  const track = items => `<div class="dc-track">${line}${items.map(i => bar(i, month, pic)).join('')}</div>`;
  return `<div class="dc-cal" style="--dc-n:${n}"><div class="dc-in"><div class="dc-row dc-head"><div class="dc-name">Main PL</div><div class="dc-days">${Array.from({length: n}, (_, i) => `<span${i + 1 === now ? ' class="now" title="Hôm nay"' : ''}>${i + 1 === now ? '<b>Hôm nay</b>' : ''}${i + 1}</span>`).join('')}</div></div>
    ${list.map(p => { const on = open.has(p.pl); return `<div class="dc-row dc-pl"><div class="dc-name"><button type="button" data-open="${esc(p.pl)}" aria-expanded="${on}"><span aria-hidden="true">${on ? '▾' : '▸'}</span> <b>${esc(name(p.pl))}</b></button><small>${p.count} deal${p.short ? `, <span class="dp-bad">${STATUS.short[0]} ${p.short} đang hụt</span>` : ''}</small>${on ? '' : `<span class="dc-pics">${p.skus.slice(0, 5).map(s => pic(s.sku)).join('')}</span>`}</div>${track(on ? [] : p.items)}</div>
      ${on ? p.skus.map(s => `<div class="dc-row dc-sku"><div class="dc-name">${pic(s.sku)}${esc(s.sku)}</div>${track(s.items)}</div>`).join('') : ''}`; }).join('')}</div></div>`;
}
const TYPES = [['k-bd', 'Best Deal, Lightning Deal'], ['k-prime', 'PED'], ['k-drop', 'Price Discount'], ['k-cpn', 'Coupon, VPC'], ['k-amz', 'VM Deal, viền đứt']];
const legendHtml = () => `<div class="dc-legend"><b>Màu:</b>${TYPES.map(([k, t]) => `<span><span class="dc-k ${k}${k === 'k-amz' ? ' vm' : ''}"></span>${t}</span>`).join('')}</div>
  <div class="dc-legend"><b>Tình trạng:</b>${Object.entries(STATUS).map(([k, [, label]]) => `<span><span class="dc-k ${k}"></span>${icon(k)}${label}</span>`).join('')}<span><b>« »</b> còn tiếp ở tháng khác</span><span><span class="dc-key now"></span>Hôm nay</span></div>`;
function chartHtml(list){
  const wide = r => Math.min(r, LIMIT) / LIMIT * 100;
  return `<div class="dc-legend"><span><span class="dc-key plan"></span>Đáng lẽ đã bán (100%)</span><span><span class="dc-key sold"></span>Bán thật</span><span><span class="dc-key bad"></span>Bán thật, ${STATUS.short[0]} hụt trên 20%</span></div>
    <div class="dc-chart">${list.map(p => { const pct = p.ratio === null ? '' : (p.ratio * 100).toFixed(1).replace('-', '−') + '%', notes = [p.noPlan && `${p.noPlan} deal chưa có unit dự kiến, chưa so được`, p.shared && 'Có ngày hai deal tính chung số bán, chỉ cộng một lần'].filter(Boolean);
      return `<div class="dc-line"><b class="dc-pn">${esc(name(p.pl))}</b>${p.ratio === null ? '<span class="dc-plot none"></span>' : `<span class="dc-plot" aria-hidden="true" title="Bán thật ${int(p.units)}, đáng lẽ ${int(p.expected)}"><span class="plan" style="width:${wide(1).toFixed(2)}%"></span><span class="sold${p.short ? ' bad' : ''}" style="width:${Math.max(0, wide(p.ratio)).toFixed(2)}%"></span>${p.ratio > LIMIT ? '<i>»</i>' : ''}</span>`}
        <span class="dc-val">${p.deals ? `<b>${int(p.units)} / ${int(p.expected)}</b> unit${pct ? ` · <b>${pct}</b>` : ''}${p.short ? ` <span class="dp-bad">${STATUS.short[0]} hụt</span>` : ''}` : 'Chưa so được'}</span>${notes.length ? `<small>${notes.join('. ')}.</small>` : ''}</div>`; }).join('')}</div>`;
}

return {DAY, STATUS, KIND, kind, chip, size, step, status, place, room, lanes, rows, compare, calendarHtml, legendHtml, chartHtml};
})();
