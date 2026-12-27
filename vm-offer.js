// VM deal page: one ASIN with everything a PIC needs to decide on the VM's price, and the three answers (VmOffer.open), used by vm-deal.js, which
// passes itself in as `page`. What the numbers mean and what stands in the way is in vm-decide.js (VmDecide), the saves are decide_vm_deal() and
// save_vm_items(), and return_vm_deal() of the leader. Trying a price saves nothing.
window.VmOffer = (function(){
'use strict';
const {esc, selectAll} = V2.h, VL = window.VmList, VQ = window.VmQuote, WD = window.VmDecide, DR = window.DealRules, DA = window.DealActual;
const $ = id => document.getElementById(id);
const dm = d => d.slice(8, 10) + '/' + d.slice(5, 7), dmy = d => dm(d) + '/' + d.slice(0, 4), int = v => Math.round(v).toLocaleString('en-US');
const pct = v => (v * 100).toFixed(1).replace('-', '−') + '%', money = v => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', {maximumFractionDigits: 0}), {usd} = WD;
const LACK = '<i class="vo-lack">thiếu</i>', or = (v, f) => v === null || v === undefined || v === '' ? LACK : f(v);
const clock = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`; };

// ---------------- data of one ASIN ----------------
// The stock and arrivals before the first day of the deal; null = the dashboard has no stock row of the SKU, or the stock could not be read
function stockOf(row, nums, month, today){
  const s = nums && nums.skus.find(x => x.sku === row.sku);
  if(!s || !(nums.sell.some(x => x.sku === row.sku) || nums.asin.some(x => x.sku === row.sku))) return null;
  try { return VL.build([s], nums, VL.startDay(month, today), INV, new Map([[row.sku, {start_date: row.start || null}]]))[0]; } catch(e){ console.error(e); return null; }
}
// What an answer rests on, read now: {facts, lowest, deals}. Throws when a read fails
async function basis(row, today){
  const DC = await V2.dealCalc(), from = WD.since(today), days = (table, col) => selectAll(table, q => q.eq('asin', row.asin).gte('day', from).lt('day', today), 'day,' + col).then(rows => rows.map(r => ({day: String(r.day).slice(0, 10), price: +r[col]})));
  const [facts, a, b, deals] = await Promise.all([DC.load(row.sku, WD.loadAt(row, new Date())), days('keepa_daily', 'buybox'), days('keepa_master_daily', 'buybox_current'),
    selectAll('deal_plan', q => q.eq('sku', row.sku), 'id,sku,type,start_date,end_date,status,removed_at')]);
  return {DC, facts, lowest: WD.lows([...a, ...b], today), deals};
}
const assess = (row, offer, b, page) => WD.assess({row, offer, facts: b.facts, lowest: b.lowest, stock: stockOf(row, page.nums(), page.month(), page.today()), deals: b.deals, today: page.today()}, b.DC, V3.cm3Calc);
// the numbers of an ASIN with a decision on other dates, for save_vm_items()
async function recount(row, start, end, page){
  await page.ready();
  const moved = {...row, start, end};
  return assess(moved, WD.terms(row), await basis(moved, page.today()), page);
}
// The Vendor Central deals of the SKU that ended and its VM deals of locked months, with what was really sold and the cost, for "Deal gần nhất". A VM deal that still runs
// is read too: its cost is not that of a Vendor Central deal on the same days
async function pastDeals(sku, today){
  const [plan, locked] = await Promise.all([selectAll('deal_plan', q => q.eq('sku', sku).lt('end_date', today), 'id,sku,type,start_date,end_date,status,removed_at,units,cost,uplift_discount,uplift_type'),
    selectAll('vm_deal_asins', q => q.eq('sku', sku).eq('final', 'run').lt('start_date', today), 'month,asin,sku,final,start_date,end_date,funding,units,total_funding,numbers')]);
  const deals = [...plan.filter(DR.runs), ...locked.map(({numbers, total_funding, ...d}) => ({...d, id: DR.vmId(d.month, d.asin), vm: true, type: 'VM Deal', cost: total_funding, uplift_discount: (numbers || {}).uplift_discount ?? null, uplift_type: (numbers || {}).uplift_type ?? null}))];
  if(!deals.length) return {deals, sales: null};
  const {data, error} = await sb.rpc('deal_sales', {p_deals: DA.ask(deals)});
  if(error) throw error;
  if(!data.costs) throw new Error('supabase_deal_actual.sql has to run again');
  return {deals, sales: DA.read(data, deals)};
}
// only shown: one that could not be read says so, and is read again with the next answer
const UNREAD = '<i class="vo-lack">chưa tải được</i>';
async function extras(row, month, today){
  const day = row.start || VL.startDay(month, today), first = month.slice(0, 8) + '01', soft = p => p.catch(e => { console.error(e); return null; });
  const [k, weeks, months, before, past] = await Promise.all([soft(selectAll('keepa_products', q => q.eq('asin', row.asin), 'asin,image')), soft(selectAll('targets_weekly', q => q.eq('sku', row.sku), 'week_start,period_start,period_end,target_units')),
    soft(selectAll('targets_monthly', q => q.eq('sku', row.sku).eq('month', first), 'target_units')), soft(selectAll('vm_deal_asins', q => q.eq('sku', row.sku).or('status.eq.accepted,final.eq.run').lt('end_date', today), 'asin,end_date,final').then(list => list.filter(d => !d.final || d.final === 'run'))), soft(pastDeals(row.sku, today))]);
  return {past, failed: !k || !weeks || !months || !before || !past, noImage: !k, image: k && k[0] && k[0].image, noTarget: !weeks || !months, target: weeks && months ? WD.dailyTarget(weeks, months[0], day) : null, before};
}

// ---------------- every round of the ASIN ----------------
// what vm_deal_value() kept of a decision; also in the history of the month
const usd2 = v => v === undefined || v === null ? '—' : usd(+v);
const dealText = v => `${v.ask_price === undefined ? `giá ${usd2(v.price)}, funding ${usd2(v.funding)}` : `đề nghị ${usd2(v.ask_price)} / ${usd2(v.ask_funding)} (VM báo ${usd2(v.price)} / ${usd2(v.funding)})`}, ${v.round === undefined ? 'giá nhập sau khi khóa kỳ' : `vòng ${+v.round}`}, ${v.start ? `${dm(v.start)}–${dm(v.end)}` : 'chưa có ngày'}, CM3 ${v.cm3 === undefined ? 'thiếu cost' : usd2(v.cm3)}${v.units === undefined ? '' : `, ${int(v.units)} unit, tổng funding $${int(v.total_funding || 0)}`}${v.reason ? `. Lý do: ${esc(v.reason)}` : ''}${v.note ? `. Ghi chú: ${esc(v.note)}` : ''}${v.warnings ? `<small class="sk-was">Cảnh báo lúc đó: ${v.warnings.map(esc).join('; ')}</small>` : ''}`;
// what vm_final_value() kept of an ASIN of a locked month
const finalText = v => v.final === 'run' ? `Sẽ chạy, ${dealText(v)}` : v.final === 'wait' ? VQ.FINAL.wait[0] : `Không chạy. Lý do: ${esc(v.why)}`;
// what the leader changed in a locked deal; a, b: vm_final_value() before and after
function movedText(a, b){
  const days = v => v.start ? `${dm(v.start)}–${dmy(v.end)}` : 'chưa có ngày', cm3 = v => v.cm3 === undefined ? 'thiếu cost' : usd2(v.cm3), units = v => v.units === undefined ? 'chưa có' : int(v.units), total = v => v.total_funding === undefined ? 'chưa có' : '$' + int(v.total_funding);
  return [['giá', v => usd2(v.price)], ['funding', v => usd2(v.funding)], ['ngày chạy', days], ['event', v => esc(v.event || 'không có')], ['CM3', cm3], ['unit', units], ['tổng funding', total], ['lý do CM3 âm', v => esc(v.reason || 'không có')]].map(([label, f]) => [label, f(a), f(b)]).filter(([, x, y]) => x !== y).map(([label, x, y]) => `${label} ${x} → <b>${y}</b>`).join(', ');
}
const DID = {accept: v => `Đồng ý: ${dealText(v)}`, counter: v => `Trả giá: ${dealText(v)}`, decline: v => `Từ chối: ${dealText(v)}`, return: v => `<b>Leader trả về</b>. Lý do: ${esc(v.return_reason)}`, dates: v => `Đổi ngày, số tính lại: ${dealText(v)}`,
  fill: v => esc(WD.lateText(v)),
  lock: v => `<b>Khóa kỳ</b>: ${finalText(v)}`, late: v => `<b>Nhập giá VM</b>: ${finalText(v)}`, drop: v => `<b>Leader không cho chạy</b>: ${finalText(v)}`,
  edit: (v, old) => `<b>Leader sửa sau khi khóa</b>: ${movedText(old, v)}. Lý do sửa: ${esc(v.why)}`, rerun: v => `<b>Leader cho chạy lại</b>: ${finalText(v)}. Lý do cho chạy lại: ${esc(v.why)}`, reason: v => `Lý do CM3 âm: ${esc(v.reason)}`};
const AFTER = ['lock', 'late', 'drop', 'edit', 'rerun', 'reason'], isAfter = x => AFTER.includes(x.c.action) || !!x.v.final;   // no round of the VM: below all of them
// The rounds in order, under each what was decided on its price. A decision knows its round, so the order does not hang on two clocks
async function pastHtml(row, month){
  const of = (t, cols, key, q) => selectAll(t, x => q(x.eq('month', month)).order(key), cols), [rounds, lines, log] = await Promise.all([of('vm_quote_rounds', 'round_no,loaded_at,loaded_by_name', 'round_no', q => q), of('vm_quote_lines', 'round_no,price,funding', 'round_no', q => q.eq('asin', row.asin)),
    of('vm_list_changes', 'id,changed_at,action,changed_by_name,old_value,new_value', 'id', q => q.or(`sku.eq."${row.sku.replace(/["\\]/g, '\\$&')}",action.eq.lock`).in('action', Object.keys(DID)))]);
  const did = log.flatMap(c => (c.action === 'dates' ? (c.new_value || {}).deals || [] : c.action === 'lock' ? c.new_value.items : [c.new_value]).filter(v => v && v.asin === row.asin).map(v => ({c, v})));
  const tr = (no, t, who, what) => `<tr><td>${no}</td><td>${t ? clock(t) : '—'}</td><td>${esc(who || '—')}</td><td class="sk-why">${what}</td></tr>`;
  return `<section><h4>Các vòng đã qua</h4><div class="tablewrap"><table><thead><tr><th>Vòng</th><th>Lúc</th><th>Ai</th><th>Việc</th></tr></thead><tbody>${lines.sort((a, b) => a.round_no - b.round_no).map(l => { const r = rounds.find(x => x.round_no === l.round_no) || {};
    return tr(`<b>${l.round_no}</b>`, r.loaded_at, r.loaded_by_name, l.price === null ? 'VM chưa báo giá' : `VM báo giá <b>${usd(l.price)}</b>, funding <b>${usd(l.funding)}</b>`) + did.filter(x => +x.v.round === l.round_no && !isAfter(x)).sort((a, b) => a.c.id - b.c.id).map(x => tr('', x.c.changed_at, x.c.changed_by_name, DID[x.c.action](x.v, x.c.old_value))).join(''); }).join('')}${did.filter(isAfter).sort((a, b) => a.c.id - b.c.id).map(x => tr('', x.c.changed_at, x.c.changed_by_name, DID[x.c.action](x.v, x.c.old_value))).join('')}</tbody></table></div></section>`;
}

// ---------------- the budget of the PL ----------------
// Only a warning: what cannot be read stops no answer. page.skus() = SKU → its row of skus, null = being read again
const entry = (row, month, start, end, r, status) => DR.vmBudget([{month: month.slice(0, 7), asin: row.asin, sku: row.sku, status: status || 'accepted', po: !!row.po, price: row.price, start_date: start, end_date: end, units: r.numbers.units, cost: r.total}])[0];
const MONEY_WAIT = 15e3;   // an answer waits for the budget, not for ever
const readMoney = (start, end, moved) => Promise.race([VmBudget.read(DR.months({start_date: start, end_date: end}), moved), new Promise((_, no) => { setTimeout(() => no(new Error('budget: no answer')), MONEY_WAIT); })]).catch(e => { console.error(e); return null; });
function around(money, deal, page){
  const skus = page.skus(); if(!money || !skus) throw new Error('budget not read');
  return DR.around(money.sums, money.deals, deal, d => { const s = skus.get(d.sku); return s ? {...s, hidden: isInactiveSku(s)} : {}; }, page.today());
}
const LOCKED = 'cùng deal đã khóa';
const NO_MONEY = {text: 'Ngân sách: chưa đọc được lúc quyết định', over: false};
// what the decisions keep about the budget when their dates change together. now: row → recount(); skus: all that get these dates, also those without a decision → row → text
async function budgetTexts(moved, now, skus, start, end, page){
  const month = page.month(), money = await readMoney(start, end, {month, skus: new Set(skus), start, end}), at = new Map(moved.map(r => [r, entry(r, month, start, end, now.get(r))]));
  if(money) money.deals = money.deals.map(d => { const r = moved.find(r => r.status === 'accepted' && DR.sameVm(d, at.get(r))); return r ? at.get(r) : d; });
  return new Map(moved.map(r => { try { return [r, DR.aroundText(around(money, at.get(r), page)).text]; } catch(e){ return [r, NO_MONEY.text]; } }));
}
const my = m => m.slice(5) + '/' + m.slice(0, 4), cents = v => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
function budgetHtml(a, stored){
  if(!a) return '<h4>Ngân sách của PL</h4><p>SKU đang ẩn nên không tính vào ngân sách của PL.</p>';
  const line = (m, label, p, now) => { const over = v => p.level === DR.LEVELS[4] ? '—' : v > 0 ? `<b class="dp-bad">+${cents(v)}</b>` : cents(v), n = DR.lacking(p), wait = DR.waits(p);
    return `<tr${now ? ' class="now"' : ''}><td>${my(m)}<small>${label}</small></td><td><span class="badge ${DR.LEVEL_KIND[DR.LEVELS.indexOf(p.level)]}">${p.level}</span>${now && n.vm ? `<small>${n.vm} ASIN chưa tính</small>` : ''}${now && wait ? `<small>${wait} ASIN chờ giá VM</small>` : ''}${now && n.vc ? `<small>${n.vc} deal VC chưa tính</small>` : ''}</td>${[p.promo, p.mkt].map(x => `<td class="num">${cents(x.expected)}</td><td class="num">${cents(x.target)}</td><td class="num">${over(x.diff)}</td>`).join('')}</tr>`; };
  return `<h4>Ngân sách ${esc(a.pl) || 'Chưa có Main PL'}</h4>${a.why ? `<p>Deal này chưa tính được vào ngân sách: ${esc(a.why)}.</p>` : ''}
    <div class="tablewrap"><table><thead><tr><th>Tháng</th><th>Mức</th><th class="num">Promo dự kiến</th><th class="num">Target promo</th><th class="num">Chênh lệch promo</th><th class="num">Ads + promo dự kiến</th><th class="num">Target MKT</th><th class="num">Chênh lệch MKT</th></tr></thead>
    <tbody>${a.months.map(m => line(m.month, 'chưa tính deal này', m.before) + line(m.month, 'nếu chạy deal này', m.after, true)).join('')}</tbody></table></div>
    <p class="hint">Gồm số đã chi, deal VC, VM deal đã đồng ý hoặc sẽ chạy và ASIN có Manual PO. ${stored === LOCKED ? '' : 'Chỉ cảnh báo, vẫn đồng ý được.'}${stored ? ` Deal này tính theo số đã lưu ${stored}.` : ''}</p>`;
}

// ---------------- what it looks like ----------------
const item = (label, value, more) => `<div><span>${label}</span><b>${value}</b>${more ? `<small>${more}</small>` : ''}</div>`;
const group = (title, items) => `<section><h4>${title}</h4><div class="dp-nums">${items.join('')}</div></section>`;
const NODATE = '<i class="vo-lack">chọn ngày để tính</i>';
const COST_LINK = '<a href="sku-list.html" target="_blank" rel="noopener">Mở Chỉnh SKU để điền</a>';

// the answer to "lời hay lỗ, bán được bao nhiêu"
function verdict(r, offer, trying){
  const n = r.numbers, c = n.cm3_deal, noCost = n.missing.find(m => m.startsWith('thiếu cost'));
  const units = n.units === null ? (n.missing.includes('thiếu giá đang bán') ? 'Chưa tính được unit: thiếu giá đang bán' : 'Chọn ngày chạy để tính unit, GMV và tổng funding') : `Dự kiến bán <b>${int(n.units)} unit</b> · GMV <b>${money(r.gmv)}</b> · tổng funding <b>${money(r.total)}</b>`;
  return `<div class="vo-sum ${c === null ? 'na' : c < 0 ? 'bad' : 'ok'}"><small>${trying ? 'Đang thử, chưa lưu' : 'Theo giá VM'}: giá ${usd(offer.price)}, funding ${usd(offer.funding)}</small>
    <strong>${c === null ? `Chưa biết lời hay lỗ` : `${c < 0 ? 'Lỗ' : 'Lời'} ${usd(Math.abs(c))} mỗi unit`}</strong>${c === null ? `<span>${esc(noCost || '')} · ${COST_LINK}</span>` : `<span>CM3 ${pct(c / offer.price)}, bình thường ${or(n.cm3_normal, v => `${usd(v)} (${pct(v / n.normal_price)})`)}</span>`}<span>${units}</span></div>`;
}
const issuesHtml = (r, line) => r.issues.length || (line && line.over) ? `<ul class="vo-issues">${[...r.issues, ...(line && line.over ? [line] : [])].map(i => `<li class="${i.stop ? 'stop' : ''}"><span class="badge ${i.stop ? 'red' : 'amber'}">${i.stop ? 'Phải xử lý' : 'Lưu ý'}</span><span>${esc(i.text)}${i.text.startsWith('Thiếu cost') ? ` · ${COST_LINK}` : ''}</span></li>`).join('')}</ul>`
  : '<p class="vo-fine"><span class="badge green">Ổn</span> Không vướng gì.</p>';
// what the leader wants done, before anything else, and the price of the VM when it changed since
const returnedHtml = row => row.status !== 'returned' ? '' : `<div class="notice"><span><b>Leader trả về: ${esc(row.returnReason)}</b><br>${esc(row.returnedBy)}, ${clock(row.returnedAt)}. ${row.po ? 'Đồng ý lại hoặc trả giá.' : 'Đồng ý lại, trả giá hoặc từ chối.'}${row.newPrice ? `<br><b>VM đã đổi giá</b>: ${usd(row.before.price)} / ${usd(row.before.funding)} → ${usd(row.price)} / ${usd(row.funding)}` : ''}</span></div>`;
// the decision as it was stored
function decisionHtml(row){
  if(!WD.decided(row)) return row.needsReason ? '<div class="notice"><span><b>CM3 âm, cần lý do</b>: đồng ý lại kèm lý do, trả giá hoặc từ chối.</span></div>' : '';
  if(row.status === 'returned' && row.newPrice) return `<div class="vo-was"><b>Đã đồng ý</b> · ${esc(row.decidedBy)} ${clock(row.decidedAt)}<br>Giá cũ của VM: ${usd(row.before.price)}, funding ${usd(row.before.funding)}</div>`;   // the numbers of then are in the rounds below
  const t = WD.terms(row), cm3 = row.cm3 ?? null, cost = row.numbers && row.numbers.missing.find(m => m.startsWith('thiếu cost'));
  return `<div class="vo-was"><b>${VQ.STATUS[row.status === 'returned' ? 'accepted' : row.status][0]}</b> · ${esc(row.decidedBy)} ${clock(row.decidedAt)}<br>${row.status === 'counter' ? 'Đề nghị' : 'Giá'} ${usd(t.price)}, funding ${usd(t.funding)} · CM3 ${cm3 === null ? cost ? esc(cost) : LACK : usd(cm3)} · ${row.units === null ? 'chưa có unit' : `${int(row.units)} unit, tổng funding ${money(row.total)}`}
    ${row.reason ? `<br>Lý do: ${esc(row.reason)}` : ''}${row.picNote ? `<br>Ghi chú: ${esc(row.picNote)}` : ''}${row.warnings.filter(w => w.startsWith('Ngân sách')).map(w => `<br>${esc(w)}`).join('')}<small>Số lưu lúc quyết định. Bên dưới là số của hôm nay.</small></div>`;
}
// what the lock made of it, and what it runs with
function finalHtml(row){
  const back = row.status === 'returned' ? ` (${esc(row.returnReason)})` : '', was = row.status === 'accepted' ? '' : `<br>Lúc khóa: ${VQ.STATUS[row.status][0]}${back}`;
  if(row.final !== 'run') return `<div class="notice"><span><b>${VQ.FINAL[row.final][0]}</b>${row.finalWhy ? `: ${esc(row.finalWhy)}` : ''}<br>${esc(row.finalBy)}, ${clock(row.finalAt)}. ${row.final === 'wait' ? 'Leader nhập giá hoặc bấm Không chạy ở bảng.' : 'Kỳ đã khóa nên không quyết định được nữa.'}${row.final === 'skip' ? was : ''}</span></div>`;
  const cost = row.numbers.missing.find(m => m.startsWith('thiếu cost'));
  return `<div class="vo-was"><b>${VQ.FINAL.run[0]}</b> · ${esc(row.finalBy)} ${clock(row.finalAt)}<br>Giá ${usd(row.price)}, funding ${usd(row.funding)} · CM3 ${row.cm3 === null ? cost ? esc(cost) : LACK : usd(row.cm3)} · ${row.units === null ? 'thiếu giá đang bán, chưa có unit' : `${int(row.units)} unit, GMV ${money(row.gmv)}, tổng funding ${money(row.total)}`}
    ${row.reason ? `<br>Lý do: ${esc(row.reason)}` : ''}${was}${row.warnings.map(w => `<small>${esc(w)}</small>`).join('')}<small>Số lưu lúc khóa kỳ hoặc lần leader sửa sau cùng. Bên dưới là số của hôm nay.</small></div>${row.needsReason ? '<div class="notice"><span><b>CM3 âm, chưa có lý do.</b> Deal vẫn chạy, leader cần ghi lý do.</span></div>' : ''}`;
}
function head(row, x, lane){
  const img = x && x.image ? `<img src="https://m.media-amazon.com/images/I/${encodeURIComponent(String(x.image).replace(/\.[a-z]+$/i, ''))}._SL200_.jpg" alt="">` : `<div class="vo-noimg">${!x ? '…' : x.noImage ? 'chưa tải được ảnh' : 'thiếu ảnh'}</div>`;
  const po = row.po === null ? LACK : row.po ? `<span class="badge amber">Có, phải chạy</span> ${or(row.qty, v => int(v) + ' unit')}` : 'Không';
  return `<div class="vo-head">${img}<div><b>${esc(row.name) || LACK}</b><span>${esc(row.sku)} · <a href="https://www.amazon.com/dp/${encodeURIComponent(row.asin)}" target="_blank" rel="noopener noreferrer">${esc(row.asin)}</a> · PIC ${row.pic === VL.NOBODY ? LACK : esc(row.pic)}</span>
    <span>Main PL ${or(row.pl, esc)} · Lifecycle ${or(row.lifecycle, esc)} · Lane ${lane === undefined ? '…' : or(lane, esc)}</span><span>Manual PO: ${po}</span></div></div>`;
}
function groups(row, offer, b, r, stock, x, today){
  const n = r && r.numbers, f = b.facts, now = f && f.priceNow > 0 ? f.priceNow : null, box = f && f.priceSource === 'Buy Box (Keepa)', vc = DR.lastEnd(b.deals, row.sku, today, null), ended = [vc, ...(x.before || []).map(d => d.end_date)].filter(Boolean).sort().pop();
  const low = ({days, n: got, low: v}) => item(`Thấp nhất ${days} ngày`, v === null ? LACK : usd(v), v === null ? 'chưa có giá Keepa' : got < days ? `mới có ${got}/${days} ngày` : '');
  const dated = v => !row.start ? NODATE : v;
  return (row.price === null ? '' : group('VM báo' + (row.round ? ` (vòng ${row.round})` : ''), [item('Giá deal', usd(row.price), now ? `${row.price > now ? 'cao hơn' : 'giảm'} ${pct(Math.abs(1 - row.price / now))} so với giá đang bán` : '% giảm: thiếu giá đang bán'), item('Funding mỗi unit', usd(row.funding), pct(row.funding / row.price) + ' giá deal'),
      ...[[row.prev, v => `So với vòng ${v.round}`], [row.asked, () => 'So với PIC đề nghị']].filter(x => x[0]).map(([v, label]) => item(label(v), `giá ${VQ.diff(row.price, v.price)}, funding ${VQ.diff(row.funding, v.funding)}`, `từ ${usd(v.price)} / ${usd(v.funding)}`)),
      item('Lowest price', or(row.lowest, usd)), item('Note của VM', or(row.note, esc))]))
    + (n ? group(`Dự kiến ở giá ${usd(offer.price)}, funding ${usd(offer.funding)}`, [item('CM3 thường', or(n.cm3_normal, usd), n.cm3_normal === null ? '' : pct(n.cm3_normal / n.normal_price)), item('CM3 tại giá deal', n.cm3_deal === null ? LACK : `<span class="${n.cm3_deal < 0 ? 'dp-bad' : ''}">${usd(n.cm3_deal)}</span>`, n.cm3_deal === null ? '' : pct(n.cm3_deal / offer.price)),
      item('Funding tối đa để không lỗ', or(n.max_funding, usd)), item('Uplift', n.uplift_discount === null ? LACK : `×${n.uplift_discount} ×${n.uplift_type}`, 'giảm giá × VM Deal'), item('Bán trung bình', `${n.units_per_day.toFixed(1)}/ngày`, `${dm(n.units_from)}–${dm(n.units_to)}`),
      item('Unit', dated(or(n.units, int))), item('GMV', dated(or(r.gmv, money))), item('Tổng funding', dated(or(r.total, money)))]) : '')
    + group('Giá tham chiếu', [item('Buy Box', box ? usd(now) : LACK, !box && now ? `đang dùng ${esc(f.priceSource)}: ${usd(now)}` : ''), ...b.lowest.map(low), ...(row.vrp !== null || row.noVrp ? [item('VRP', or(row.vrp, usd), row.noVrp ? 'VM báo thiếu VRP' : '')] : []), ...[['List price', row.list], ['Was price', row.was]].filter(x => x[1] !== null).map(([label, v]) => item(label, usd(v)))])
    + group('Tồn và nhu cầu', [item('Tồn Y4A', or(stock && stock.y4a, int)), item('Tồn AMZ', or(stock && stock.amz, int)), item('Hàng về trước ngày deal', or(stock && stock.inc, int), row.start ? '' : 'tính tới ngày tạm'), item('AMS 3M', or(stock && stock.ams, v => v.toFixed(1))),
      item('MOC 3M', or(stock && stock.moc, v => v.toFixed(2))), item('MOC gồm hàng về', or(stock && stock.after, v => v.toFixed(2))), item('Target mỗi ngày', x.noTarget ? UNREAD : or(x.target, v => v.toFixed(1) + ' unit'))])
    + group('Deal gần nhất', lastItems(x, f, ended, today));
}
// the latest finished deal and what it brought, as on Kế hoạch deal. ended = the last day of the latest deal, VM deals too: named when it is a later one
function lastItems(x, f, ended, today){
  if(!x.past) return [item('Deal', UNREAD), item('Uplift thật', UNREAD), item('CM3 thật', UNREAD)];
  const {deals, sales} = x.past, d = sales && DA.lastDone(deals, sales, today), r = d && DA.result(d, DA.compute(d, sales, today), sales, f && f.channel, window.DealCalc, V3.cm3Calc);
  const later = !x.before ? [item('Kết thúc', UNREAD)] : ended && !(d && d.end_date >= ended) ? [item('Deal kết thúc sau cùng', dmy(ended), 'chưa có kết quả thật')] : [];
  if(!r) return [item('Deal', 'chưa có'), ...later];
  const up = v => '×' + (v + 1e-9).toLocaleString('en-US', {minimumFractionDigits: 1, maximumFractionDigits: 2});
  return [item('Deal', esc(d.type), `${dm(d.start_date)}–${dmy(d.end_date)}`), item('Uplift thật', r.uplift === null ? 'Không tính được' : up(r.uplift), r.uplift === null ? r.noUplift : r.planned === null ? '' : `dự kiến ${up(r.planned)}`),
    item('CM3 thật mỗi unit', r.cm3 === null ? esc(r.noCm3) : `<span class="${r.loss ? 'dp-bad' : 'dp-good'}">${r.loss ? 'Lỗ' : 'Lời'} ${usd(Math.abs(r.cm3))}</span>`), ...later];
}

// ---------------- the dialog ----------------
// page: {month, today, now: the row as it is now, nums, ready, can, busy, dialog, ask, save…} of vm-deal.js
async function open(row, page){
  const may = page.can(row), priced = row.status !== 'waiting', back = row.status === 'accepted' && page.lead() && !row.final, month = page.month(), today = page.today();
  let b = null, x = null, money, wait = 0, working = false;   // money: undefined = being read, null = could not be read
  const buttons = [['Đóng', d => d.close()], ...(may ? [['Chọn ngày, event', d => { if(!working){ d.close(); page.dates(row); } }]] : []),
    ...(back ? [['Trả về PIC', () => giveBack(), true]] : []),
    ...(may && priced ? [['Từ chối', () => answer('decline')], ['Trả giá', () => answer('counter')], [`Đồng ý giá ${usd(row.price)}`, () => answer('accept'), !back]] : [])];
  const d = page.dialog(`${row.sku} · ${VQ.LABELS[row.state][0]}`, `<div id="voHead">${head(row, null)}</div>
    <p class="vo-day">Ngày chạy: <b>${row.start ? `${dmy(row.start)} – ${dmy(row.end)}` : 'chưa chọn'}</b> · Event: <b>${esc(page.eventName(row)) || 'không có'}</b> ${V2.trendButton(row.sku, 'Xem sức bán')}</p>
    ${row.final ? finalHtml(row) + (row.final === 'skip' && row.status !== 'returned' ? decisionHtml({...row, needsReason: false}) : '') : priced ? returnedHtml(row) + decisionHtml(row) : '<div class="notice"><span><b>Chờ giá VM.</b> Có giá rồi mới quyết định được, giờ chỉ chọn ngày và event.</span></div>'}
    <div id="voSum" role="status"><p>Đang lấy giá, cost, tồn kho và số bán…</p></div>
    <section id="voMoney" class="vo-bud" aria-live="polite"></section>
    ${may && priced ? `<div class="sk-form vo-try"><label>Thử giá khác ($)<input id="voPrice" inputmode="decimal" maxlength="12" autocomplete="off" placeholder="${row.price.toFixed(2)}"></label><label>Thử funding khác ($ mỗi unit)<input id="voFunding" inputmode="decimal" maxlength="12" autocomplete="off" placeholder="${row.funding.toFixed(2)}"></label>
      <label class="wide"><span id="voNoteLabel">Lý do hoặc ghi chú</span><textarea id="voNote" rows="2" maxlength="2000"></textarea></label></div>` : ''}
    <div id="voMore" class="vo-more"></div>${priced || row.final ? '<div id="voPast" class="vo-more"></div>' : ''}`, buttons);
  d.classList.add('vo');
  const say = msg => page.dlgSay(d, msg), typed = () => WD.trial(may && priced ? {price: $('voPrice').value, funding: $('voFunding').value} : {}, row);
  const inert = on => { working = on; d.querySelectorAll('.dpw-act button, .vo-try input, .vo-try textarea').forEach(e => { e.disabled = on; }); };
  // the PL without and with this deal at t. An accepted one that nobody changes counts as stored, as on Kế hoạch deal; kept = what is about to be saved
  const isStored = t => (row.status === 'accepted' || row.final === 'run') && t.same;
  function budgetAt(r, t, kept){
    let deal = entry(row, month, row.start, row.end, r);
    if(!kept && isStored(t) && money) deal = money.deals.find(q => DR.sameVm(q, deal)) || deal;
    return around(money, deal, page);
  }
  function lineOf(r, t, kept){ if(!row.start) return null; try { return DR.aroundText(budgetAt(r, t, kept)); } catch(e){ return NO_MONEY; } }
  function drawMoney(r, t){
    const say = text => `<h4>Ngân sách của PL</h4><p>${text}</p>`;
    let html;
    if(row.final && row.final !== 'run') html = say('Kỳ đã khóa và ASIN này không chạy, nên không tính vào ngân sách của PL.');
    else if(!priced) html = say('Có giá VM rồi mới tính được ngân sách với deal này.');
    else if(!row.start) html = say('Chọn ngày chạy để xem PL có vượt ngân sách không.');
    else if(!r || !r.ok) html = say('Sửa giá và funding đang thử để xem ngân sách.');
    else if(money === undefined) html = say('Đang tính ngân sách của PL…');
    else try { html = budgetHtml(budgetAt(r, t), !isStored(t) ? '' : row.final ? LOCKED : 'lúc đồng ý'); } catch(e){ html = say('Chưa đọc được ngân sách. Vẫn quyết định được, đóng rồi mở lại để thử lại.'); }
    const at = $('voMoney').querySelector('.tablewrap'), left = at ? at.scrollLeft : 0;
    $('voMoney').innerHTML = html;
    if(left && $('voMoney').querySelector('.tablewrap')) $('voMoney').querySelector('.tablewrap').scrollLeft = left;
  }
  function draw(){
    if(!b || !x) return;
    const stock = stockOf(row, page.nums(), month, today), t = typed(), good = priced && !t.errors.length, r = good ? assess(row, t, b, page) : null, at = b.facts ? b.DC.laneOf(b.facts.cost, b.facts.channel) : null;
    $('voHead').innerHTML = head(row, x, at);
    drawMoney(r, t);
    if(r && !r.ok){ $('voSum').innerHTML = `<p>${r.errors.map(esc).join('<br>')}</p>`; return; }
    $('voSum').innerHTML = !priced ? '' : t.errors.length ? `<p class="dp-bad">${t.errors.map(esc).join('<br>')}</p>` : verdict(r, t, !t.same) + issuesHtml(r, money === undefined ? null : lineOf(r, t));
    $('voMore').innerHTML = groups(row, t.errors.length ? row : t, b, r, stock, x, today);
    if($('voNoteLabel')){ const base = assess(row, row, b, page); $('voNoteLabel').textContent = base.ok && base.needsReason ? `Lý do hoặc ghi chú (đồng ý giá ${usd(row.price)} thì bắt buộc ghi lý do vì CM3 âm)` : 'Lý do hoặc ghi chú (không bắt buộc)'; }
  }
  const readBudget = async () => { if(priced && row.start) money = await readMoney(row.start, row.end); };
  async function read(){ await page.ready(); [b, x] = await Promise.all([basis(row, today), x && !x.failed ? x : extras(row, month, today)]); }
  d.addEventListener('input', () => { say(''); clearTimeout(wait); wait = setTimeout(draw, 120); });

  // the leader: the PIC decides again
  function giveBack(){
    if(working || page.busy()) return;
    const why = $('voNote').value.trim();
    if(!why){ $('voNote').focus(); return say('Ghi lý do trả về vào ô "Lý do hoặc ghi chú" để PIC biết phải sửa gì, rồi bấm lại Trả về PIC.'); }
    page.ask(`Trả ${row.sku} về PIC?`, `<p>${row.pic === VL.NOBODY ? 'SKU chưa có PIC nên vẫn chờ leader quyết định.' : `<b>${esc(row.pic)}</b> sẽ thấy lý do này và quyết định lại.`}</p><p>Lý do: <b>${esc(why)}</b></p>`, 'Xác nhận trả về', 'return_vm_deal', {p_month: month, p_asin: row.asin, p_version: row.version, p_reason: why},
      () => { d.close(); page.saved(`Đã trả ${row.sku} về PIC`); }, bad => { if(bad.code === '22023') say(bad.message); else { d.close(); page.say(bad.message); } });
  }
  async function answer(action){
    if(working || page.busy()) return;
    const t = action === 'counter' ? typed() : {price: row.price, funding: row.funding, errors: []}, note = $('voNote').value.trim(), stop = msg => { say(msg); };
    if(t.errors.length) return stop(t.errors.join(' '));
    if(action === 'counter' && t.same) return stop('Gõ giá hoặc funding muốn đề nghị, khác số của VM, rồi bấm Trả giá.');
    if(action === 'decline' && row.po) return stop('ASIN có Manual PO nên phải chạy, không từ chối được. Vẫn trả giá được.');
    if(action === 'accept' && !row.start) return stop('Chưa chọn ngày chạy. Bấm "Chọn ngày, event" rồi quay lại đồng ý.');
    inert(true); say('');
    let r, why = '';
    try { await Promise.all([read(), readBudget()]); r = assess(row, t, b, page); if(!r.ok) why = r.errors.join(' '); } catch(e){ console.error(e); why = 'Chưa lấy được số mới nhất nên chưa lưu: ' + ((e && e.message) || e); }
    if(!d.isConnected) return;
    inert(false);
    if(why) return stop(why);
    draw();
    if(action === 'accept'){
      const stops = r.issues.filter(i => i.stop);
      if(stops.length) return stop(stops.map(i => i.text + '.').join(' '));
      if(r.needsReason && !note){ $('voNote').focus(); return stop(`CM3 đang âm (${usd(r.numbers.cm3_deal)} mỗi unit). Ghi lý do rồi mới đồng ý được.`); }
    }
    const [title, label, done] = {accept: [`Đồng ý chạy ${row.sku}?`, 'Xác nhận đồng ý', 'Đã đồng ý'], counter: [`Trả giá ${row.sku}?`, 'Xác nhận trả giá', 'Đã trả giá'], decline: [`Từ chối ${row.sku}?`, 'Xác nhận từ chối', 'Đã từ chối']}[action];
    const line = lineOf(r, t, true);   // kept with the decision, also when the PL is within its budget
    const auto = action === 'accept' && !note && r.numbers.cm3_deal !== null && r.numbers.cm3_deal < 0 ? 'Manual PO' : '';   // the database writes it
    page.ask(title, `<p>${action === 'counter' ? `Đề nghị giá <b>${usd(t.price)}</b>, funding <b>${usd(t.funding)}</b> (VM báo ${usd(row.price)} / ${usd(row.funding)}).` : `Giá VM <b>${usd(t.price)}</b>, funding <b>${usd(t.funding)}</b>.`} ${row.start ? `Chạy ${dm(row.start)}–${dmy(row.end)}.` : 'Chưa chọn ngày chạy.'}</p>
      ${action === 'decline' ? '' : verdict(r, t, action === 'counter') + issuesHtml(r, line)}${note || auto ? `<p>${action === 'counter' ? 'Ghi chú' : 'Lý do'}: <b>${esc(note || auto)}</b></p>` : ''}`, label, 'decide_vm_deal',
      {p_month: month, p_asin: row.asin, p_version: row.version, p_action: action, p_numbers: r.numbers, p_warnings: [...r.issues, ...(line ? [line] : [])].map(i => i.text), p_note: note || null, p_price: action === 'counter' ? t.price : null, p_funding: action === 'counter' ? t.funding : null},
      () => { d.close(); page.saved(`${done} ${row.sku}`); }, bad => { if(bad.code === '22023') say(bad.message); else { d.close(); page.say(bad.message); } });
  }
  if(priced || row.final) pastHtml(row, month).catch(e => { console.error(e); return `<section><h4>Các vòng đã qua</h4>${UNREAD}</section>`; }).then(html => { if(d.isConnected) $('voPast').innerHTML = html; });
  readBudget().then(() => { if(d.isConnected && !working) draw(); });
  try { await read(); if(d.isConnected) draw(); }
  catch(e){ console.error(e); if(d.isConnected) $('voSum').innerHTML = `<div class="notice"><span>Chưa lấy được giá, cost hoặc số bán: ${esc(String((e && e.message) || e))}. Đóng rồi mở lại để thử lại.</span></div>`; }
}
return {open, recount, basis, assess, verdict, issuesHtml, budgetTexts, dealText, finalText, movedText, usd2};
})();
