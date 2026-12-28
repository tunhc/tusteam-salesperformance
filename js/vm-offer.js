// VM deal page: one ASIN with everything a PIC needs to decide on the VM's price, and the three answers (VmOffer.open), used by vm-deal.js, which
// passes itself in as `page`. What the numbers mean and what stands in the way is in vm-decide.js (VmDecide), the saves are answer_vm_deal(), with the
// dates and the event in the same save, and return_vm_deal() of the leader. Trying a price or other days saves nothing.
window.VmOffer = (function(){
'use strict';
const {esc, selectAll} = V2.h, VL = window.VmList, VQ = window.VmQuote, WD = window.VmDecide, DR = window.DealRules, DA = window.DealActual, EP = window.EventPick;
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
  const [plan, locked] = await Promise.all([selectAll('deal_plan', q => q.eq('sku', sku).lt('end_date', today), 'id,sku,type,start_date,end_date,status,removed_at,units,cost'),
    selectAll('vm_deal_asins', q => q.eq('sku', sku).eq('final', 'run').lt('start_date', today), 'month,asin,sku,final,start_date,end_date,funding,units,total_funding')]);
  const deals = [...plan.filter(DR.runs), ...locked.map(({total_funding, ...d}) => ({...d, id: DR.vmId(d.month, d.asin), vm: true, type: 'VM Deal', cost: total_funding}))];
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
const DID = {accept: v => `Đồng ý: ${dealText(v)}`, counter: v => `Trả giá: ${dealText(v)}`, decline: v => `Từ chối: ${dealText(v)}`, return: v => `<b>Trả về</b>. Lý do: ${esc(v.return_reason)}`, dates: v => `Đổi ngày, số tính lại: ${dealText(v)}`,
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
  return DR.around(money.sums, money.deals, deal, d => { const s = skus.get(d.sku); return s ? {...s, hidden: isInactiveSku(s)} : {}; });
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
function budgetHtml(a, stored, can = 'đồng ý'){
  if(!a) return '<h4>Ngân sách của PL</h4><p>SKU đang ẩn nên không tính vào ngân sách của PL.</p>';
  const line = (m, label, p, now) => { const over = v => p.level === DR.LEVELS[4] ? '—' : v > 0 ? `<b class="dp-bad">+${cents(v)}</b>` : cents(v), n = DR.lacking(p), wait = DR.waits(p);
    return `<tr${now ? ' class="now"' : ''}><td>${my(m)}<small>${label}</small></td><td><span class="badge ${DR.LEVEL_KIND[DR.LEVELS.indexOf(p.level)]}">${p.level}</span>${now && n.vm ? `<small>${n.vm} ASIN chưa tính</small>` : ''}${now && wait ? `<small>${wait} ASIN chờ giá VM</small>` : ''}${now && n.vc ? `<small>${n.vc} deal VC chưa tính</small>` : ''}</td>${[p.promo, p.mkt].map(x => `<td class="num">${cents(x.expected)}</td><td class="num">${cents(x.target)}</td><td class="num">${over(x.diff)}</td>`).join('')}</tr>`; };
  return `<h4>Ngân sách ${esc(a.pl) || 'Chưa có Main PL'}</h4>${a.why ? `<p>Deal này chưa tính được vào ngân sách: ${esc(a.why)}.</p>` : ''}
    <div class="tablewrap"><table><thead><tr><th>Tháng</th><th>Mức</th><th class="num">Promo dự kiến</th><th class="num">Target promo</th><th class="num">Chênh lệch promo</th><th class="num">Ads + promo dự kiến</th><th class="num">Target MKT</th><th class="num">Chênh lệch MKT</th></tr></thead>
    <tbody>${a.months.map(m => line(m.month, 'chưa tính deal này', m.before) + line(m.month, 'nếu chạy deal này', m.after, true)).join('')}</tbody></table></div>
    <p class="hint">Gồm số đã chi, deal VC, VM deal đã đồng ý hoặc sẽ chạy và ASIN có Manual PO. ${stored === LOCKED ? '' : `Chỉ cảnh báo, vẫn ${can} được.`}${stored ? ` Deal này tính theo số đã lưu ${stored}.` : ''}</p>`;
}

// ---------------- what it looks like ----------------
const item = (label, value, more) => `<div><span>${label}</span><b>${value}</b>${more ? `<small>${more}</small>` : ''}</div>`;
const group = (title, items) => `<section><h4>${title}</h4><div class="dp-nums">${items.join('')}</div></section>`;
const NODATE = '<i class="vo-lack">chọn ngày để tính</i>';
const COST_LINK = '<a href="sku-list.html" target="_blank" rel="noopener">Mở Chỉnh SKU để điền</a>';

// the answer to "lời hay lỗ, bán được bao nhiêu"
function verdict(r, offer, trying){
  const n = r.numbers, c = n.cm3_deal, noCost = n.missing.find(m => m.startsWith('thiếu cost'));
  const units = n.units === null ? (n.missing.includes('thiếu giá đang bán') ? 'Chưa tính được unit: thiếu giá đang bán' : 'Chọn ngày chạy để tính unit, GMV và tổng funding') : `Dự kiến bán <b>${int(n.units)} unit</b> · GMV <b>${money(r.gmv)}</b> · tổng funding <b>${money(r.total)}</b>${DR.forecastTip()}`;
  return `<div class="vo-sum ${c === null ? 'na' : c < 0 ? 'bad' : 'ok'}"><small>${trying ? 'Đang thử, chưa lưu' : 'Theo giá VM'}: giá ${usd(offer.price)}, funding ${usd(offer.funding)}</small>
    <strong>${c === null ? `Chưa biết lời hay lỗ` : `${c < 0 ? 'Lỗ' : 'Lời'} ${usd(Math.abs(c))} mỗi unit`}</strong>${c === null ? `<span>${esc(noCost || '')} · ${COST_LINK}</span>` : `<span>CM3 ${pct(c / offer.price)}, bình thường ${or(n.cm3_normal, v => `${usd(v)} (${pct(v / n.normal_price)})`)}</span>`}<span>${units}</span></div>`;
}
const issuesHtml = (r, line) => r.issues.length || (line && line.over) ? `<ul class="vo-issues">${[...r.issues, ...(line && line.over ? [line] : [])].map(i => `<li class="${i.stop ? 'stop' : ''}"><span class="badge ${i.stop ? 'red' : 'amber'}">${i.stop ? 'Phải xử lý' : 'Lưu ý'}</span><span>${esc(i.text)}${i.text.startsWith('Thiếu cost') ? ` · ${COST_LINK}` : ''}</span></li>`).join('')}</ul>`
  : '<p class="vo-fine"><span class="badge green">Ổn</span> Không vướng gì.</p>';
// what the leader wants done, before anything else, and the price of the VM when it changed since
const returnedHtml = row => row.status !== 'returned' ? '' : `<div class="notice"><span><b>Trả về: ${esc(row.returnReason)}</b><br>${esc(row.returnedBy)}, ${clock(row.returnedAt)}. ${row.po ? 'Đồng ý lại hoặc trả giá.' : 'Đồng ý lại, trả giá hoặc từ chối.'}${row.newPrice ? `<br><b>VM đã đổi giá</b>: ${usd(row.before.price)} / ${usd(row.before.funding)} → ${usd(row.price)} / ${usd(row.funding)}` : ''}</span></div>`;
// the decision as it was stored
function decisionHtml(row){
  if(!WD.decided(row)) return row.needsReason ? '<div class="notice"><span><b>CM3 âm, cần lý do</b>: đồng ý lại kèm lý do, trả giá hoặc từ chối.</span></div>' : '';
  if(row.status === 'returned' && row.newPrice) return `<div class="vo-was"><b>Đã đồng ý</b> · ${esc(row.decidedBy)} ${clock(row.decidedAt)}<br>Giá cũ của VM: ${usd(row.before.price)}, funding ${usd(row.before.funding)}</div>`;   // the numbers of then are in the rounds below
  const t = WD.terms(row), cm3 = row.cm3 ?? null, cost = row.numbers && row.numbers.missing.find(m => m.startsWith('thiếu cost'));
  return `<div class="vo-was"><b>${VQ.STATUS[row.status === 'returned' ? 'accepted' : row.status][0]}</b> · ${esc(row.decidedBy)} ${clock(row.decidedAt)}<br>${row.status === 'counter' ? 'Đề nghị' : 'Giá'} ${usd(t.price)}, funding ${usd(t.funding)} · CM3 ${cm3 === null ? cost ? esc(cost) : LACK : usd(cm3)}${row.numbers ? `, Ads ${pct(row.numbers.ads_rate)}` : ''} · ${row.units === null ? 'chưa có unit' : `${int(row.units)} unit, tổng funding ${money(row.total)}`}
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
function head(row, x){
  const img = x && x.image ? `<img src="https://m.media-amazon.com/images/I/${encodeURIComponent(String(x.image).replace(/\.[a-z]+$/i, ''))}._SL200_.jpg" alt="">` : `<div class="vo-noimg">${!x ? '…' : x.noImage ? 'chưa tải được ảnh' : 'thiếu ảnh'}</div>`;
  return `<div class="vo-head">${img}<div><b>${esc(row.name) || LACK}</b><span>${esc(row.sku)} · <a href="https://www.amazon.com/dp/${encodeURIComponent(row.asin)}" target="_blank" rel="noopener noreferrer">${esc(row.asin)}</a>${row.pl ? ` · ${esc(row.pl)}` : ''}</span>
    <span class="vo-tags">${row.po ? `<span class="badge amber">Manual PO${row.qty === null ? '' : ` ${int(row.qty)} unit`}, phải chạy</span>` : ''}${V2.trendButton(row.sku, 'Xem sức bán')}</span></div></div>`;
}
// row.vc = a Vendor Central deal in the shape of an ASIN of the VM: nothing of the VM is said about it
function groups(row, offer, b, r, stock, x, today, lane){
  const n = r && r.numbers, how = n && DR.howText(r.how, n.units_per_day), f = b.facts, now = f && f.priceNow > 0 ? f.priceNow : null, box = f && f.priceSource === 'Buy Box (Keepa)', vc = DR.lastEnd(b.deals, row.sku, today, null), ended = [vc, ...(x.before || []).map(d => d.end_date)].filter(Boolean).sort().pop();
  const low = ({days, n: got, low: v}) => item(`Thấp nhất ${days} ngày`, v === null ? LACK : usd(v), v === null ? 'chưa có giá Keepa' : got < days ? `mới có ${got}/${days} ngày` : '');
  const dated = v => !row.start ? NODATE : v;
  return (row.price === null || row.vc ? '' : group('VM báo' + (row.round ? ` (vòng ${row.round})` : ''), [item('Giá deal', usd(row.price), now ? `${row.price > now ? 'cao hơn' : 'giảm'} ${pct(Math.abs(1 - row.price / now))} so với giá đang bán` : '% giảm: thiếu giá đang bán'), item('Funding mỗi unit', usd(row.funding), pct(row.funding / row.price) + ' giá deal'),
      ...[[row.prev, v => `So với vòng ${v.round}`], [row.asked, () => 'So với PIC đề nghị']].filter(x => x[0]).map(([v, label]) => item(label(v), `giá ${VQ.diff(row.price, v.price)}, funding ${VQ.diff(row.funding, v.funding)}`, `từ ${usd(v.price)} / ${usd(v.funding)}`)),
      item('Lowest price', or(row.lowest, usd)), item('Note của VM', or(row.note, esc))]))
    + (n ? group(`Dự kiến ở giá ${usd(offer.price)}, funding ${usd(offer.funding)}`, [item('CM3 thường', or(n.cm3_normal, usd), n.cm3_normal === null ? '' : pct(n.cm3_normal / n.normal_price)), item('List price (RRP)', or(n.normal_price, usd), 'trong file cost, để tính %Ads và %MKT'), item('Ads 90 ngày qua', f ? pct(f.adsRate) : LACK, `trong deal ${pct(n.ads_rate)}`), item('CM3 tại giá deal', n.cm3_deal === null ? LACK : `<span class="${n.cm3_deal < 0 ? 'dp-bad' : ''}">${usd(n.cm3_deal)}</span>`, n.cm3_deal === null ? '' : pct(n.cm3_deal / offer.price)),
      item('Funding tối đa để không lỗ', or(n.max_funding, usd)), item('Uplift' + DR.forecastTip(), n.uplift_discount === null ? n.price_now === null ? LACK : NODATE : how ? how.uplift : `×${Math.round(n.uplift_discount * 100) / 100} ×${Math.round(n.uplift_type * 100) / 100}`, how ? esc(how.parts) : 'giảm giá × phần còn lại'), item('Bán trung bình', or(n.units_per_day, v => `${v.toFixed(1)}/ngày`), n.units_from && n.units_to ? `${dm(n.units_from)}–${dm(n.units_to)}` : ''),
      item('Unit', dated(or(n.units, int)), !row.start || !how ? '' : esc([how.range, how.weak.length && 'Dễ lệch: ' + how.weak.join(', ')].filter(Boolean).join('. '))), item('GMV', dated(or(r.gmv, money))), item('Tổng funding', dated(or(r.total, money)))]) : '')
    + group('Giá tham chiếu', [item('Buy Box', box ? usd(now) : LACK, !box && now ? `đang dùng ${esc(f.priceSource)}: ${usd(now)}` : ''), ...b.lowest.map(low), ...(row.vrp !== null || row.noVrp ? [item('VRP', or(row.vrp, usd), row.noVrp ? 'VM báo thiếu VRP' : '')] : []), ...[['List price', row.list], ['Was price', row.was]].filter(x => x[1] !== null).map(([label, v]) => item(label, usd(v)))])
    + group('Tồn và nhu cầu', [item('Tồn Y4A', or(stock && stock.y4a, int)), item('Tồn AMZ', or(stock && stock.amz, int)), item('Hàng về trước ngày deal', or(stock && stock.inc, int), row.start ? '' : 'tính tới ngày tạm'), item('Tồn tới ngày deal', or(stock && stock.left, v => int(Math.floor(v + 1e-9))), 'đã trừ số bán dự kiến'), item('AMS 3M', or(stock && stock.ams, v => v.toFixed(1))),
      item('MOC 3M', or(stock && stock.moc, v => v.toFixed(2))), item('MOC gồm hàng về', or(stock && stock.after, v => v.toFixed(2))), item('Target mỗi ngày', x.noTarget ? UNREAD : or(x.target, v => v.toFixed(1) + ' unit'))])
    + group('Deal gần nhất', lastItems(x, f, ended, today))
    + group('Sản phẩm', [item('PIC', row.pic === VL.NOBODY ? LACK : esc(row.pic)), item('Main PL', or(row.pl, esc)), item('Lifecycle', or(row.lifecycle, esc)), item('Lane', or(lane, esc)), ...(row.vc ? [] : [item('Manual PO', row.po === null ? LACK : row.po ? 'Có, phải chạy' : 'Không', row.po && row.qty !== null ? `${int(row.qty)} unit` : '')])]);
}
// the latest finished deal and what it brought, as on Kế hoạch deal. ended = the last day of the latest deal, VM deals too: named when it is a later one
function lastItems(x, f, ended, today){
  if(!x.past) return [item('Deal', UNREAD), item('Uplift so với BAU', UNREAD), item('CM3 thật', UNREAD)];
  const {deals, sales} = x.past, d = sales && DA.lastDone(deals, sales, today), a = d && DA.compute(d, sales, today), u = d && DA.uplift(d, a, sales), r = d && DA.result(d, a, sales, f && f.channel, window.DealCalc, V3.cm3Calc);
  const later = !x.before ? [item('Kết thúc', UNREAD)] : ended && !(d && d.end_date >= ended) ? [item('Deal kết thúc sau cùng', dmy(ended), 'chưa có kết quả thật')] : [];
  if(!r) return [item('Deal', 'chưa có'), ...later];
  const up = v => '×' + (v + 1e-9).toFixed(2);
  return [item('Deal', esc(d.type), `${dm(d.start_date)}–${dmy(d.end_date)}`), item('Uplift so với BAU', !u || u.units === null ? 'Không tính được' : `Unit ${up(u.units)}`, !u ? DA.NO_SALES.toLowerCase() : u.why || [u.gv !== null && `GV ${up(u.gv)}`, u.cr !== null && `CR ${up(u.cr)}`].filter(Boolean).join(', ')),
    item('CM3 thật mỗi unit', r.cm3 === null ? esc(r.noCm3) : `<span class="${r.loss ? 'dp-bad' : 'dp-good'}">${r.loss ? 'Lỗ' : 'Lời'} ${usd(Math.abs(r.cm3))}</span>`), ...later];
}

// ---------------- the dialog ----------------
const TICK = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>';
// what is on the table; trying: not the VM's own numbers
const offerHtml = (row, offer, now, trying) => `<p class="cm-offer">${trying ? `Bạn đề nghị <b>${usd(offer.price)}</b>, funding <b>${usd(offer.funding)}</b>, ${DR.againstNow(offer.price, now, {usd, pct})}<small>VM báo ${usd(row.price)}, funding ${usd(row.funding)}</small>`
  : `VM báo <b>${usd(offer.price)}</b>, funding <b>${usd(offer.funding)}</b>, ${DR.againstNow(offer.price, now, {usd, pct})}`}</p>`;
// what is still to be looked at; the missing dates and the loss are already on screen
function notesHtml(r, line){
  const list = [...r.issues, ...(line && line.over ? [line] : [])].filter(i => i.text !== 'Chưa chọn ngày chạy' && i.text !== 'CM3 âm' && !i.text.startsWith('Thiếu cost'));
  return list.length ? `<ul class="vo-notes">${list.map(i => `<li class="${i.stop ? 'stop' : ''}">${i.stop ? '<b>Phải xử lý:</b> ' : ''}${esc(i.text)}</li>`).join('')}</ul>` : '';
}
const ANSWERS = {accept: ['accepted', 'Đã đồng ý'], counter: ['counter', 'Đã trả giá'], decline: ['declined', 'Đã từ chối']};
// The answer is given in two steps on one screen: the days, then yes, another price or no; one button saves both (answer_vm_deal). Everything else about the ASIN is folded below.
// Who only looks, or an ASIN without a price, gets the same figures without the steps.
// page: {month, today, now: the row as it is now, nums, ready, can, busy, dialog, save, progress…} of vm-deal.js
async function open(row, page){
  const may = page.can(row), priced = row.status !== 'waiting', asks = may && priced, back = row.status === 'accepted' && page.lead() && !row.final, month = page.month(), today = page.today();
  const quick = asks ? page.ranges() : [], had = {start: row.start || '', end: row.end || '', event: row.event || null}, only = !row.start && !WD.decided(row) && quick.length === 1 ? quick[0] : null;   // one range for everybody: it is the proposal
  const mine = WD.decided(row) && row.status !== 'returned' && !row.needsReason ? Object.keys(ANSWERS).find(k => ANSWERS[k][0] === row.status) : '', wrote = !mine ? '' : row.reason && !(row.po && row.reason === 'Manual PO') ? row.reason : row.picNote || '';   // the answer it has, to change it
  let b = null, x = null, money, wait = 0, later = 0, turn = 0, working = false, pick = mine || '', seen = '', after = null, mktTyped = false;   // mktTyped: the %MKT is no longer the one proposed; money: undefined = being read, null = could not be read; seen: the numbers on screen; after: what the last screen says
  const opt = (k, title, more, off) => `<label class="vo-opt ${k}${off ? ' off' : ''}"><input type="radio" name="voPick" value="${k}"${pick === k ? ' checked' : ''}${off ? ' disabled' : ''}><span><b>${title}</b><small>${more}</small></span></label>`;
  const at = only || had, steps = !asks ? '' : `
    <section class="vo-step"><h4><i>1</i>Chọn ngày chạy</h4>${quick.length ? `<div class="vo-quick" role="group" aria-label="Range chạy leader đã tạo">${EP.chips(quick)}</div>` : ''}
      <div class="vo-days"><label>Từ ngày<input type="date" id="voFrom" min="${month > today ? month : today}" max="${new Date(Date.parse(VL.addMonths(month, 1)) - 864e5).toISOString().slice(0, 10)}" value="${at.start}"></label><label>Đến ngày<input type="date" id="voTo" min="${month > today ? month : today}" value="${at.end}"></label>${EP.fields(page.events(), only ? only.id : had.event, 'voEvent', '')}</div></section>
    <section class="vo-step"><h4 id="voAsk"><i>2</i>Trả lời VM</h4><div class="vo-opts" role="radiogroup" aria-labelledby="voAsk">${opt('accept', 'Đồng ý', `Chạy giá ${usd(row.price)}, funding ${usd(row.funding)}`)}${opt('counter', 'Trả giá', 'Xin giá hoặc funding khác')}${opt('decline', 'Từ chối', row.po ? 'Có Manual PO nên phải chạy' : 'Không chạy deal này', row.po)}${back ? opt('return', 'Trả về PIC', 'PIC xem lại và quyết định lại') : ''}</div>
      <div class="vo-form" id="voForm" hidden><div class="vo-ask" id="voTry"><label>Giá đề nghị ($)<input id="voPrice" inputmode="decimal" maxlength="12" autocomplete="off" value="${row.status === 'counter' ? row.askPrice.toFixed(2) : ''}" placeholder="${row.price.toFixed(2)}"></label><label>Funding đề nghị ($ mỗi unit)<input id="voFunding" inputmode="decimal" maxlength="12" autocomplete="off" value="${row.status === 'counter' ? row.askFunding.toFixed(2) : ''}" placeholder="${row.funding.toFixed(2)}"></label><small id="voTip"></small></div>
        <label><span id="voNoteLabel"></span><textarea id="voNote" rows="2" maxlength="2000">${esc(wrote)}</textarea></label></div></section>`;
  const buttons = [['Đóng', d => d.close()], ...(may && !priced ? [['Chọn ngày, event', d => { d.close(); page.dates(row); }]] : []), ...(asks ? [['Lưu', () => go(), true]] : [])];
  const d = page.dialog(asks ? `${WD.decided(row) && row.status !== 'returned' ? 'Đổi quyết định' : 'Quyết định'} ${row.sku}` : `${row.sku} · ${VQ.LABELS[row.state][0]}`, `<div id="voHead">${head(row, null)}</div>
    ${asks ? '' : `<p class="vo-day">Ngày chạy: <b>${row.start ? `${dmy(row.start)} – ${dmy(row.end)}` : 'chưa chọn'}</b> · Event: <b>${esc(page.eventName(row)) || 'không có'}</b></p>`}
    ${row.final ? finalHtml(row) + (row.final === 'skip' && row.status !== 'returned' ? decisionHtml({...row, needsReason: false}) : '') : priced ? returnedHtml(row) + decisionHtml(row) : '<div class="notice"><span><b>Chờ giá VM.</b> Có giá rồi mới quyết định được, giờ chỉ chọn ngày và event.</span></div>'}
    <div id="voSum" role="status"><p>Đang lấy giá, cost, tồn kho và số bán…</p></div>${priced ? `<section id="voCm3" class="vo-cm3" hidden>${DR.cm3Rows('vo', asks)}</section>` : ''}<div id="voNotes"></div>${steps}
    <details class="vo-all"${asks ? '' : ' open'}><summary>Xem thêm số liệu</summary><section id="voMoney" class="vo-bud" aria-live="polite"></section><div id="voMore" class="vo-more"></div>${priced || row.final ? '<div id="voPast" class="vo-more"></div>' : ''}</details>`, buttons);
  d.classList.add('vo');
  const val = id => $(id).value, days = () => asks ? {start: val('voFrom'), end: val('voTo'), event: val('voEvent') ? +val('voEvent') : null} : had;
  const badDays = q => !q.start && !q.end || q.start === had.start && q.end === had.end ? '' : VL.badDates(month, today, q.start, q.end, had.start);
  const moved = q => q.start !== had.start || q.end !== had.end;
  const cur = () => { const q = days(), ok = q.start && q.end && !badDays(q); return {...row, start: ok ? q.start : '', end: ok ? q.end : ''}; };   // the ASIN on the days that are chosen
  const typed = () => WD.trial({...(asks && pick === 'counter' ? {price: val('voPrice'), funding: val('voFunding')} : {}), ...(mktTyped ? {mkt: val('voMkt')} : {})}, row), note = () => val('voNote').trim();
  const say = (msg, el) => { page.dlgSay(d, msg); if(el){ el.focus(); el.scrollIntoView({block: 'nearest'}); } };
  const ok = d.querySelector('.pri'), inert = on => { working = on; d.querySelectorAll('.dpw-act button, .vo-cm3 input, .vo-step input, .vo-step select, .vo-step textarea, .vo-step button').forEach(e => { e.disabled = on || e.value === 'decline' && !!row.po; }); };
  // the PL without and with this deal at t. An accepted one that nobody changes counts as stored, as on Kế hoạch deal; kept = what is about to be saved
  const isStored = t => (row.status === 'accepted' || row.final === 'run') && t.same && !moved(days());
  function budgetAt(r, t, kept){
    const c = cur(); let deal = entry(row, month, c.start, c.end, r);
    if(!kept && isStored(t) && money) deal = money.deals.find(q => DR.sameVm(q, deal)) || deal;
    return around(money, deal, page);
  }
  function lineOf(r, t, kept){ if(!cur().start) return null; try { return DR.aroundText(budgetAt(r, t, kept)); } catch(e){ return NO_MONEY; } }
  function drawMoney(r, t){
    const say = text => `<h4>Ngân sách của PL</h4><p>${text}</p>`;
    let html;
    if(row.final && row.final !== 'run') html = say('Kỳ đã khóa và ASIN này không chạy, nên không tính vào ngân sách của PL.');
    else if(!priced) html = say('Có giá VM rồi mới tính được ngân sách với deal này.');
    else if(!cur().start) html = say('Chọn ngày chạy để xem PL có vượt ngân sách không.');
    else if(!r || !r.ok) html = say('Sửa giá và funding đang thử để xem ngân sách.');
    else if(money === undefined) html = say('Đang tính ngân sách của PL…');
    else try { html = budgetHtml(budgetAt(r, t), !isStored(t) ? '' : row.final ? LOCKED : 'lúc đồng ý'); } catch(e){ html = say('Chưa đọc được ngân sách. Vẫn quyết định được, đóng rồi mở lại để thử lại.'); }
    const box = $('voMoney').querySelector('.tablewrap'), left = box ? box.scrollLeft : 0;
    $('voMoney').innerHTML = html;
    if(left && $('voMoney').querySelector('.tablewrap')) $('voMoney').querySelector('.tablewrap').scrollLeft = left;
  }
  // what the chosen answer needs, and what the button does. r = the numbers at the price of the VM, null = not read yet; now = those at the price that is typed
  function drawSteps(r, now){
    if(!asks) return;
    const q = days(), lost = r && r.ok && r.needsReason, n = r && r.ok ? r.numbers.max_funding : null;
    d.querySelectorAll('.ev-chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.a === q.start && c.dataset.b === q.end && +c.dataset.ev === q.event)));
    if(q.start) $('voTo').min = q.start;
    d.classList.toggle('try', pick === 'counter');   // the figures stay in sight while a price is typed
    $('voForm').hidden = !pick; $('voTry').hidden = pick !== 'counter';
    const tried = pick === 'counter' && now && now.ok && !typed().same && now.numbers.cm3_deal !== null ? ` Ở giá đề nghị: ${now.numbers.cm3_deal < 0 ? 'lỗ' : 'lời'} ${usd(Math.abs(now.numbers.cm3_deal))} mỗi unit.` : '';
    $('voTip').textContent = (n === null ? '' : n > 0 ? `Ở giá VM ${usd(row.price)}, funding từ ${usd(n)} trở xuống thì không lỗ.` : `Ở giá VM ${usd(row.price)} thì không có funding vẫn lỗ, nên xin giá cao hơn.`) + tried;
    $('voNoteLabel').textContent = pick === 'return' ? 'Lý do trả về (bắt buộc)' : pick === 'accept' && lost ? 'Vì sao vẫn chạy dù lỗ? (bắt buộc)' : pick === 'decline' ? 'Lý do (không bắt buộc)' : 'Ghi chú (không bắt buộc)';
    if(!working) ok.textContent = {accept: `Đồng ý funding ${usd(row.funding)}`, counter: 'Lưu trả giá', decline: 'Từ chối', return: 'Trả về PIC'}[pick] || 'Lưu quyết định';
  }
  function drawCm3(r, t, f){
    const box = $('voCm3'); if(!box) return;
    box.hidden = !r || !r.ok; if(box.hidden) return;
    const n = r.numbers, noCost = n.missing.find(m => m.startsWith('thiếu cost'));   // the boxes stay while a number is typed
    if(asks && !mktTyped && document.activeElement !== $('voMkt')) $('voMkt').value = +(n.ads_rate * 100).toFixed(1);
    if(asks) $('voMkt').disabled = n.lane === 'SPT' || working;
    DR.cm3Draw('vo', {numbers: n, parts: r.parts, price: t.price, funding: t.funding, had: f ? f.adsRate : undefined, asks, gmv: r.gmv, total: r.total, units: cur().start ? 'thiếu giá đang bán' : 'chọn ngày chạy để tính', cost: noCost && `${esc(noCost.replace(/^t/, 'T'))} · ${COST_LINK}`}, {usd, pct, round: int}, LACK);
  }
  const mark = r => r && r.ok ? JSON.stringify([r.numbers.cm3_deal, r.numbers.units, r.issues]) : '';
  function draw(){
    if(!b || !x) return drawSteps(null);
    const c = cur(), stock = stockOf(c, page.nums(), month, today), t = typed(), good = priced && !t.errors.length, r = good ? assess(c, t, b, page) : null, lane = b.facts ? b.DC.laneOf(b.facts.cost, b.facts.channel) : null, now = b.facts && b.facts.priceNow > 0 ? b.facts.priceNow : null;
    $('voHead').innerHTML = head(row, x);
    drawMoney(r, t); drawSteps(!priced ? null : t.same && r ? r : assess(c, {price: row.price, funding: row.funding, mkt: t.mkt !== null && t.mkt <= 1 ? t.mkt : null}, b, page), r); if(!t.errors.length) drawCm3(r, t, b.facts);
    seen = mark(r);
    if(r && !r.ok){ $('voSum').innerHTML = `<p>${r.errors.map(esc).join('<br>')}</p>`; $('voNotes').innerHTML = ''; return; }
    $('voSum').innerHTML = !priced ? '' : t.errors.length ? `<p class="dp-bad">${t.errors.map(esc).join('<br>')}</p>` : offerHtml(row, t, now, !t.same);
    $('voNotes').innerHTML = r ? notesHtml(r, money === undefined ? null : lineOf(r, t)) : '';
    $('voMore').innerHTML = groups(c, t.errors.length ? row : t, b, r, stock, x, today, lane);
  }
  const readBudget = async () => { const c = cur(), m = priced && c.start ? await readMoney(c.start, c.end, moved(days()) ? {month, skus: new Set([row.sku]), start: c.start, end: c.end} : undefined) : undefined; return () => { money = m; }; };
  const read = async () => { await page.ready(); const c = cur(), got = await Promise.all([basis(c, today), x && !x.failed && x.day === c.start ? x : extras(c, month, today)]); got[1].day = c.start; return () => { [b, x] = got; }; };
  // reads for the days that are chosen now; an answer for the days of before is thrown away
  async function refresh(){
    const me = ++turn, put = f => { if(me === turn && d.isConnected && !working){ f(); draw(); } };
    money = undefined;
    readBudget().then(put);
    try { put(await read()); }
    catch(e){ console.error(e); if(me === turn && d.isConnected) $('voSum').innerHTML = `<div class="notice"><span>Chưa lấy được giá, cost hoặc số bán: ${esc(String((e && e.message) || e))}. Đóng rồi mở lại để thử lại.</span></div>`; }
  }
  const daysMoved = () => { clearTimeout(later); draw(); later = setTimeout(refresh, 250); };
  if(asks) d.addEventListener('input', e => { say(''); if(e.target.name === 'voPick'){ pick = e.target.value; if(pick === mine && !note()) $('voNote').value = wrote; else if(pick !== mine && note() === wrote) $('voNote').value = ''; draw(); $('voForm').scrollIntoView({block: 'nearest', behavior: 'smooth'}); return; }
    if(e.target.id === 'voMkt') mktTyped = !!val('voMkt').trim();   // emptied = the proposed one again
    if(['voFrom', 'voTo'].includes(e.target.id)) return daysMoved();
    clearTimeout(wait); wait = setTimeout(draw, 120); });
  d.addEventListener('click', e => { const c = e.target.closest('.ev-chip'); if(!c || working) return; say(''); $('voEvent').value = c.dataset.ev; $('voFrom').value = c.dataset.a; $('voTo').value = c.dataset.b; daysMoved(); });

  async function send(name, args, text){
    inert(true); ok.textContent = 'Đang lưu…'; const bad = await page.save(name, args);
    if(!bad) return done(text);
    inert(false); draw();
    if(bad.code === '22023') say(bad.message); else { d.close(); page.say(bad.message); }
  }
  async function go(){
    if(working || page.busy()) return;
    const q = days(), c = cur(), t = typed(), dates = pick !== 'decline' && moved(q), event = pick !== 'decline' && q.event !== had.event;
    if(!pick) return say('Chọn Đồng ý, Trả giá hoặc Từ chối ở bước 2.', d.querySelector('[name=voPick]'));
    if(pick === 'return') return note() ? send('return_vm_deal', {p_month: month, p_asin: row.asin, p_version: row.version, p_reason: note()}, `Đã trả ${row.sku} về PIC`) : say('Ghi lý do để PIC biết phải sửa gì.', $('voNote'));
    if(t.errors.length) return say(t.errors.join(' '), $(t.errors[0].startsWith('%Ads') ? 'voMkt' : 'voPrice'));
    if(pick === 'counter' && t.same) return say('Gõ giá hoặc funding muốn xin, khác số của VM.', $('voPrice'));
    if(pick === 'accept' && !q.start) return say('Chọn ngày chạy ở bước 1 rồi mới đồng ý được.', d.querySelector('.ev-chip') || $('voFrom'));
    if(dates && badDays(q)) return say(badDays(q), $('voFrom'));
    const newMkt = t.mkt !== null && row.numbers && Math.abs(t.mkt - row.numbers.ads_rate) > 1e-9;
    if(pick === mine && !dates && !event && !newMkt && note() === wrote && (pick !== 'counter' || t.price === row.askPrice && t.funding === row.askFunding)) return say('Chưa có gì thay đổi so với lần quyết định trước.');
    clearTimeout(wait); clearTimeout(later); if(b) draw();
    const before = seen, others = dates ? page.rows().filter(o => o.sku === row.sku && o.asin !== row.asin && o.version !== null) : []; turn++;   // others: a second ASIN of this SKU gets the same days
    let r, why = '', again = new Map();
    inert(true); ok.textContent = 'Đang kiểm tra số mới nhất…'; say('');
    try { (await Promise.all([read(), readBudget()])).forEach(f => f()); r = assess(c, t, b, page); if(!r.ok) why = r.errors.join(' ');
      for(const o of others.filter(WD.decided)){ const y = await recount(o, c.start, c.end, page); if(!y.ok) why = `${o.asin}: ${y.errors.join(' ')}`; again.set(o, y); } }
    catch(e){ console.error(e); why = 'Chưa lấy được số mới nhất nên chưa lưu: ' + ((e && e.message) || e); }
    if(!d.isConnected) return;
    inert(false); if(b) draw();
    if(why) return say(why);
    if(mark(r) !== before) return say('Số vừa được cập nhật. Xem lại rồi bấm lần nữa.');
    if(pick === 'accept'){
      const stops = r.issues.filter(i => i.stop);
      if(stops.length) return say(stops.map(i => i.text + '.').join(' '), $('voFrom'));
      if(r.needsReason && !note()) return say(`Deal đang lỗ ${usd(Math.abs(r.numbers.cm3_deal))} mỗi unit. Ghi lý do rồi mới đồng ý được.`, $('voNote'));
    }
    const line = lineOf(r, t, true);   // kept with the decision, also when the PL is within its budget
    const item = !dates && !event ? null : {sku: row.sku, rev: row.rev, ...(event ? {event: q.event} : {}), ...(dates ? {deals: [{asin: row.asin, version: row.version}, ...others.map(o => ({asin: o.asin, version: o.version, ...(again.has(o) ? {numbers: again.get(o).numbers, warnings: again.get(o).issues.map(i => i.text)} : {})}))], ...(note() ? {reason: note()} : {})} : {})};
    const numbers = pick === 'decline' && moved(q) ? assess(row, t, b, page).numbers : r.numbers;   // a declined ASIN keeps the days it has
    after = {accept: [`Giá ${usd(row.price)}, funding ${usd(row.funding)}, chạy ${dm(c.start || today)}–${dmy(c.end || today)}.`, 'Deal chạy khi leader khóa kỳ.'], counter: [`Đề nghị giá ${usd(t.price)}, funding ${usd(t.funding)}${c.start ? `, chạy ${dm(c.start)}–${dmy(c.end)}` : ''}.`, 'Khi VM trả lời, ASIN này hiện lại ở phần cần bạn quyết định.'], decline: ['ASIN này không chạy trong kỳ này.', '']}[pick];
    send('answer_vm_deal', {p_month: month, p_asin: row.asin, p_version: row.version, p_action: pick, p_numbers: numbers, p_warnings: [...r.issues, ...(line ? [line] : [])].map(i => i.text), p_note: note() || null, p_price: pick === 'counter' ? t.price : null, p_funding: pick === 'counter' ? t.funding : null,
      p_item: item, p_dates: dates, p_start: dates ? q.start || null : null, p_end: dates ? q.end || null : null}, `${ANSWERS[pick][1]} ${row.sku}`);
  }
  // saved: what was answered, how many are left, and the next one. Without own ASINs (a leader who answers for a PIC) back to the list
  function done(text){
    const p = after && page.progress();
    if(!p){ d.close(); return page.saved(text); }
    page.saved('');
    const act = d.querySelector('.dpw-act'), btn = (label, pri, fn) => { const e = document.createElement('button'); e.type = 'button'; e.className = pri ? 'pri' : ''; e.textContent = label; e.onclick = () => { d.close(); if(fn) fn(); }; act.appendChild(e); return e; };
    d.classList.add('vo-end'); [...d.children].forEach(e => { if(!e.classList.contains('dpw-foot')) e.remove(); }); page.dlgSay(d, ''); act.innerHTML = '';
    d.insertAdjacentHTML('afterbegin', `<div class="vo-ok" role="status"><i>${TICK}</i><h3>${esc(text)}</h3><p>${after[0]}${after[1] ? `<br>${after[1]}` : ''}</p>${progressHtml(p)}</div>`);
    if(p.next) btn('Về danh sách'); const main = btn(p.next ? `ASIN tiếp theo: ${p.next.sku}` : 'Về danh sách', true, p.next && (() => open(p.next, page)));
    main.disabled = true; setTimeout(() => { main.disabled = false; if(d.isConnected) main.focus(); }, 500);   // not the second click of a double click
  }
  if(priced || row.final) pastHtml(row, month).catch(e => { console.error(e); return `<section><h4>Các vòng đã qua</h4>${UNREAD}</section>`; }).then(html => { if($('voPast') && d.isConnected) $('voPast').innerHTML = html; });
  drawSteps(null); refresh();
}
// how far this person is: also on top of the page
const progressHtml = p => `<div class="vo-prog"><span>${p.done === p.total ? `Bạn đã quyết định xong cả ${p.total} ASIN` : `Bạn đã quyết định <b>${p.done}/${p.total}</b> ASIN`}</span><span class="vo-bar" aria-hidden="true"><i style="width:${p.total ? Math.round(p.done / p.total * 100) : 0}%"></i></span></div>`;
return {open, recount, basis, extras, stockOf, readMoney, budgetHtml, head, groups, LACK, assess, verdict, issuesHtml, budgetTexts, dealText, finalText, movedText, usd2, progressHtml, TICK};
})();
