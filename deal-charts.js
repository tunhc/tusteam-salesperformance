// Two charts to look at only (DealCharts): what a deal leaves of the profit of a unit (Kế hoạch deal, "Lịch") and how many ASINs get through every step with the VM (VM deal).
// No DOM, no Supabase, no formula for CM3: deal-plan.js hands in the numbers stored with the deals, vm-deal.js the rows of VmQuote.term().
// Tests: node --test tests/deal-charts.test.mjs
globalThis.DealCharts = (function(){
'use strict';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const dm = d => d.slice(8, 10) + '/' + d.slice(5, 7), days = d => dm(d.start_date) + '–' + dm(d.end_date), usd = (v, dec = 2) => (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(dec);

// ---------------- CM3 without and with the deal ----------------
const FIRST = 15;   // so many deals before "Xem hết"
const SPT = 'CM3 của SPT chưa gồm funding';
// deal.pl = its Main PL: cm3Html puts the deals of a PL together, the PL with the lowest CM3 first; left out = one list. pic(deal) = html of its picture
// entries: [{deal: {id, sku, type, start_date, end_date, cm3_normal, cm3_deal, missing, lane}, channel}]: the deals of the calendar, with the two numbers stored with each.
// Only those that begin in the month. → {deals: that can be drawn, the lowest CM3 at the deal price first; loss: how many of them lose money; lacks: [{deal, why}]; spt: how many}
function cm3(entries, month){
  const own = entries.filter(e => e.deal.start_date.slice(0, 7) === month), spt = e => /spt/i.test(e.channel || '') || e.deal.lane === 'SPT', rest = own.filter(e => !spt(e)).map(e => e.deal), num = v => typeof v === 'number', full = d => num(d.cm3_normal) && num(d.cm3_deal);
  const why = d => (d.missing || []).filter(m => m.startsWith('thiếu cost')).join('; ') || 'thiếu ' + [!num(d.cm3_normal) && 'CM3 thường', !num(d.cm3_deal) && 'CM3 tại giá deal'].filter(Boolean).join(' và ');
  const deals = rest.filter(full).sort((a, b) => a.cm3_deal - b.cm3_deal || a.sku.localeCompare(b.sku, 'vi') || (a.start_date < b.start_date ? -1 : 1));
  return {deals, loss: deals.filter(d => d.cm3_deal < 0).length, lacks: rest.filter(d => !full(d)).map(deal => ({deal, why: why(deal)})), spt: own.length - rest.length};
}
// round numbers for the $ axis, around every value and $0
function axis(values){
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values), raw = (hi - lo || 1) / 4, ten = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find(k => k * ten >= raw - 1e-9) * ten;
  const from = Math.floor(lo / step + 1e-9), to = Math.max(from + 1, Math.ceil(hi / step - 1e-9)), dec = step >= 1 ? 0 : 2;
  return {ticks: Array.from({length: to - from + 1}, (_, i) => +((from + i) * step).toFixed(6)), at: v => (v / step - from) / (to - from) * 100, label: v => usd(v, dec)};
}
function cm3Html(c, all, pic = () => ''){
  const x = axis(c.deals.flatMap(d => [d.cm3_normal, d.cm3_deal])), pos = v => `left:${x.at(v).toFixed(2)}%`, list = all ? c.deals : c.deals.slice(0, FIRST);
  const grid = x.ticks.map(t => `<i class="ch-t${t === 0 ? ' zero' : ''}" style="${pos(t)}"></i>`).join('');
  const line = d => { const loss = d.cm3_deal < 0, dealLeft = d.cm3_deal <= d.cm3_normal, kind = loss ? ' loss' : '', diff = d.cm3_normal - d.cm3_deal, change = `${diff < 0 ? 'thêm' : 'giảm'} ${usd(Math.abs(diff))} mỗi unit`;
    const num = (v, left, html, cls) => `<span class="ch-v ${left ? 'l' : 'r'}${cls}" style="${pos(v)}">${html}</span>`, say = `SKU ${d.sku}, ${d.type}, ${days(d)}: CM3 thường ${usd(d.cm3_normal)}, CM3 tại giá deal ${usd(d.cm3_deal)}${loss ? ', lỗ' : ''}, ${change}`;
    return `<button type="button" class="ch-deal" data-cm3="${esc(d.id)}" aria-label="${esc(say)}" title="${esc(say)}"><span class="ch-n">${pic(d)}<span><b>${esc(d.sku)}</b> <small>${esc(d.type)}, ${days(d)}</small></span></span><span class="ch-plot">${grid}
      <i class="ch-link${kind}" style="left:${Math.min(x.at(d.cm3_normal), x.at(d.cm3_deal)).toFixed(2)}%;width:${Math.abs(x.at(d.cm3_normal) - x.at(d.cm3_deal)).toFixed(2)}%"></i><i class="ch-dot was" style="${pos(d.cm3_normal)}"></i><i class="ch-dot${kind}" style="${pos(d.cm3_deal)}"></i>
      ${num(d.cm3_normal, !dealLeft, usd(d.cm3_normal), '')}${num(d.cm3_deal, dealLeft, `${loss ? '<b>Lỗ</b> ' : ''}<b>${usd(d.cm3_deal)}</b>`, kind)}</span></button>`; };
  const head = pl => { const own = c.deals.filter(d => d.pl === pl), loss = own.filter(d => d.cm3_deal < 0).length; return pl ? `<div class="ch-pl"><b>${esc(pl)}</b> <small>${own.length} deal${loss ? `, <span class="dp-bad">${loss} lỗ</span>` : ''}</small></div>` : ''; };
  const out = [c.lacks.length && `<details${c.lacks.length > 5 ? '' : ' open'}><summary>${c.lacks.length} deal chưa vẽ được vì thiếu số</summary><ul>${c.lacks.map(({deal: d, why}) => `<li><b>${esc(d.sku)}</b> ${esc(d.type)}, ${days(d)}: ${esc(why)}</li>`).join('')}</ul></details>`, c.spt && `<p>${c.spt} deal SPT không vẽ: ${SPT}.</p>`].filter(Boolean).join('');
  return `${c.deals.length ? `<p class="ch-sum"><b${c.loss ? ' class="dp-bad"' : ''}>${c.loss}/${c.deals.length} deal lỗ</b></p>
    <div class="dc-legend"><span><span class="ch-key was"></span>CM3 thường: giá thường, chưa có funding</span><span><span class="ch-key"></span>CM3 tại giá deal: đã trừ funding</span><span><span class="ch-key loss"></span>Lỗ: CM3 tại giá deal dưới $0</span></div>
    <div class="ch-cm3"><div class="ch-axis" aria-hidden="true"><span class="ch-n"></span><span class="ch-plot">${x.ticks.map(t => `<span class="ch-l${t === 0 ? ' zero' : ''}" style="${pos(t)}">${x.label(t)}</span>`).join('')}</span></div>${[...new Set(list.map(d => d.pl))].map(pl => head(pl) + list.filter(d => d.pl === pl).map(line).join('')).join('')}</div>
    ${c.deals.length > FIRST ? `<button type="button" class="btn small" data-cm3all="">${all ? `Chỉ xem ${FIRST} deal đầu` : `Xem hết ${c.deals.length} deal`}</button>` : ''}` : c.lacks.length || c.spt ? '' : '<div class="empty">Không có deal nào bắt đầu trong tháng này</div>'}${out ? `<div class="ch-out">${out}</div>` : ''}`;
}

// ---------------- ASINs through the steps with the VM ----------------
const NO_QUOTE = 'Chưa có báo giá', NOT_LOCKED = 'Chưa khóa kỳ';
const agreed = r => r.status === 'accepted', runs = r => r.final === 'run';
// step: label and the ASINs that got to it. out: the ASINs of the step before that did not. more: those that run although the PIC did not agree
const STEPS = [
  {key: 'asked', label: 'Hỏi VM', is: () => true, out: []},
  {key: 'priced', label: 'Có giá VM', is: r => r.price !== null, out: [{key: 'waiting', label: 'Chờ giá VM', is: r => r.price === null}]},
  {key: 'agreed', label: 'PIC đồng ý', is: r => r.price !== null && agreed(r), out: [['pending', 'Chờ PIC'], ['counter', 'PIC trả giá'], ['declined', 'PIC từ chối'], ['returned', 'Leader trả về']].map(([key, label]) => ({key, label, is: r => r.price !== null && r.status === key}))},
  {key: 'run', label: 'Sẽ chạy', is: runs, out: [{key: 'dropped', label: 'Không chạy', is: r => agreed(r) && !runs(r)}],
    more: [{key: 'po', label: 'Manual PO', is: r => runs(r) && !agreed(r) && r.po === true}, {key: 'rerun', label: 'Leader cho chạy lại', is: r => runs(r) && !agreed(r) && r.po !== true}]}];
const PARTS = new Map(STEPS.flatMap(s => [s, ...s.out, ...(s.more || [])]).map(p => [p.key, p]));
const has = key => PARTS.has(key), inPart = (row, key) => PARTS.get(key).is(row), labelOf = key => PARTS.get(key).label;
// rows: VmQuote.term(); quoted: the month has a round of quotes; locked: it is locked
// → [{key, label, wait: why the step is not there yet, '' = it is; n, share: of the first step; out, more: [{key, label, n}] without the empty ones}]
function steps(rows, {quoted, locked}){
  const count = p => rows.filter(p.is).length, some = list => (list || []).map(p => ({key: p.key, label: p.label, n: count(p)})).filter(p => p.n);
  return STEPS.map((s, i) => { const wait = !i ? '' : !quoted ? NO_QUOTE : s.key === 'run' && !locked ? NOT_LOCKED : '', n = wait ? null : count(s);
    return {key: s.key, label: s.label, wait, n, share: wait || !rows.length ? null : n / rows.length, out: wait ? [] : some(s.out), more: wait ? [] : some(s.more)}; });
}
// where most ASINs are lost, in words; '' = nowhere
function worst(list){
  const lost = list.map(s => ({label: s.label, n: s.out.reduce((t, p) => t + p.n, 0)})), top = Math.max(...lost.map(s => s.n));
  return top ? `Rơi nhiều nhất trước bước ${lost.filter(s => s.n === top).map(s => `"${s.label}"`).join(' và ')}: ${top} ASIN` : '';
}
// picked: the key of the step or group whose ASINs are in the table, '' = none
function stepsHtml(list, picked){
  const total = list[0].n, pct = v => Math.round(v * 100) + '%', wide = n => `width:${(n / total * 100).toFixed(2)}%`;
  const attr = (p, say) => `type="button" data-part="${p.key}" aria-pressed="${p.key === picked}" aria-label="${esc(say)}"`, chip = (p, key = '') => `<button class="ch-chip${key}" ${attr(p, `${p.label}: ${p.n} ASIN, xem ở bảng bên dưới`)}><b>${p.n}</b> ${p.label}</button>`;
  if(!total) return '<div class="empty">Không có ASIN nào khớp bộ lọc PIC, Main PL.</div>';
  return `<div class="ch-steps">${list.map(s => { const other = s.more.reduce((t, p) => t + p.n, 0);
    return `${s.out.length ? `<div class="ch-drop"><span>Rơi lại:</span>${s.out.map(p => chip(p)).join('')}</div>` : ''}
    ${s.wait ? `<div class="ch-step off"><span class="ch-n">${s.label}</span><span class="ch-wait">${s.wait}</span></div>`
      : `<button class="ch-step" ${attr(s, `${s.label}: ${s.n} ASIN, ${pct(s.share)} của ${list[0].label}, xem ở bảng bên dưới`)}><span class="ch-n">${s.label}</span><span class="ch-bar">${s.n > other ? `<i style="${wide(s.n - other)}"></i>` : ''}${other ? `<i class="other" style="${wide(other)}"></i>` : ''}</span><span class="ch-c"><b>${s.n}</b> ${pct(s.share)}</span></button>`}
    ${other ? `<div class="ch-drop"><span>Gồm:</span>${s.n > other ? `<span class="ch-of"><b>${s.n - other}</b> PIC đồng ý</span>` : ''}${s.more.map(p => chip(p, ' other')).join('')}</div>` : ''}`; }).join('')}</div>`;
}

return {FIRST, cm3, axis, cm3Html, steps, worst, has, inPart, labelOf, stepsHtml};
})();
