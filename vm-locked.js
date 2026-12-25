// A VM deal of a locked month, for the leader (VmLocked): change it, drop it, let an ASIN that did not run run after all (edit, drop), and say why one that was locked
// without cost runs at a loss (explain). fillLate: the CM3 of those that got their cost since. Used by VM deal (vm-deal.js) and Kế hoạch deal (deal-plan.js), which pass
// themselves in as `page`: {month, today, nums, ready, busy, events, eventName, dialog, dlgSay, ask, saved, say}. row: VmQuote.term() of an ASIN with `final`.
// The numbers come from vm-offer.js and vm-decide.js, the saves are in supabase_vm_final.sql, which checks everything again.
window.VmLocked = (function(){
'use strict';
const {esc} = V2.h, VL = window.VmList, VQ = window.VmQuote, WD = window.VmDecide, EP = window.EventPick;
const $ = id => document.getElementById(id);
const dm = d => d.slice(8, 10) + '/' + d.slice(5, 7), dmy = d => dm(d) + '/' + d.slice(0, 4), my = m => m.slice(5, 7) + '/' + m.slice(0, 4), {usd} = WD;
const AUTO = 'Manual PO';   // the reason the database writes by itself
const about = row => `<p><b>${esc(row.name)}</b> · ${esc(row.asin)} · PIC ${esc(row.pic === VL.NOBODY ? 'Chưa có PIC' : row.pic)}${row.po ? ' · <span class="badge amber">Manual PO</span>' : ''}</p>`;
const remind = text => `<div class="notice"><span><b>${text}</b></span></div>`;
const ASK = 'Hỏi VM trước, deal có thể không hủy được', ASK_AGAIN = 'Hỏi VM trước';
const refused = (d, page) => bad => { if(bad.code === '22023') page.dlgSay(d, bad.message); else { d.close(); page.say(bad.message); } };
const free = page => !page.busy() && !document.querySelector('dialog[open]');

// what Kế hoạch deal reads of vm_deal_asins for VmQuote.term(): everything the dialog of an ASIN shows, so the columns of readList() in vm-deal.js and the month
const COLS = 'month,asin,sku,extra,status,price,funding,price_round,vrp_missing,lowest_price,note,star_rating,manual_po,manual_qty,vrp,list_price,was_price,needs_reason,version,cm3,cm3_reason,numbers,units,total_funding,warnings,ask_price,ask_funding,pic_note,start_date,end_date,final,final_reason,final_at,final_by_name,gmv,event_id,event_name,decided_at,decided_by_name,decided_round,return_reason,returned_at,returned_by_name';

// row.final 'run' = change it, 'skip' = let it run after all; that one needs a price of the VM and gets new dates
function edit(row, page){
  if(!free(page)) return;
  const again = row.final === 'skip', m = page.month(), today = page.today(), begun = !again && row.start <= today, first = m > today ? m : today, last = new Date(Date.parse(VL.addMonths(m, 1)) - 864e5).toISOString().slice(0, 10);
  if(again && row.price === null) return page.say(`${row.sku} chưa có giá VM nên không cho chạy được.`);
  const was = {price: String(row.price), funding: String(row.funding), start: again ? '' : row.start, end: again ? '' : row.end, event: String(row.event ?? ''), reason: again || row.reason === AUTO ? '' : row.reason};
  const events = page.events(), gone = row.event !== null && !events.some(e => e.id === row.event);   // its event was deleted since
  let b = null, timer = 0, working = false;
  const d = page.dialog(again ? `Cho ${row.sku} chạy lại` : `Sửa VM deal đã khóa của ${row.sku}`, `${remind(again ? ASK_AGAIN : ASK)}${about(row)}
    ${again ? `<p>Không chạy vì: <b>${esc(row.finalWhy)}</b>. Lưu xong thì ASIN thành "Sẽ chạy", vào Kế hoạch deal và có trong lần tải danh sách cuối tiếp theo.</p>` : begun ? '<p>Deal đã đến ngày bắt đầu: số dự kiến tính theo mức bán, giá đang bán, Ads và hệ số uplift đã lưu cùng deal, cost của bây giờ.</p>' : ''}
    <div class="sk-form"><label>Giá deal của VM ($)<input id="vePrice" inputmode="decimal" maxlength="12" autocomplete="off" value="${was.price}"></label><label>Funding ($ mỗi unit)<input id="veFunding" inputmode="decimal" maxlength="12" autocomplete="off" value="${was.funding}"></label>
      ${EP.fields(events, was.event, 'veEvent', 'veSlot', [['', 'Không có'], ...(gone ? [[row.event, page.eventName(row) || 'Event đã xóa']] : [])])}
      <label class="dp-l">Ngày bắt đầu<input type="date" id="veFrom" max="${last}" value="${was.start}"></label><label>Ngày kết thúc<input type="date" id="veTo" value="${was.end}"></label></div>
    <p>${again && row.start ? `Ngày chọn lúc trước: ${dm(row.start)}–${dmy(row.end)}, chọn lại ngày. ` : ''}Ngày bắt đầu nằm trong tháng ${my(m)}, từ hôm nay trở đi theo giờ US Pacific. Ngày kết thúc được sang tháng sau.</p>
    <div id="veLook" role="status"></div>
    <div class="sk-form"><label class="wide">${again ? 'Lý do cho chạy lại' : 'Lý do sửa'} (bắt buộc)<textarea id="veWhy" rows="2" maxlength="2000"></textarea></label>
      <label class="wide" id="veReasonBox"${was.reason ? '' : ' hidden'}>Lý do chạy dù CM3 âm<textarea id="veReason" rows="2" maxlength="2000">${esc(was.reason)}</textarea></label></div>`,
    [...(again ? [] : [['Bỏ deal', x => { if(!working){ x.close(); drop(row, page); } }, 'left']]), ['Hủy', x => { if(!working) x.close(); }], ['Tiếp tục', submit, true]]);
  d.classList.add('vk');
  $('veFrom').min = begun ? row.start : first; $('veTo').min = $('veFrom').value || first;
  const typed = () => {
    const [price, funding, start, end] = ['vePrice', 'veFunding', 'veFrom', 'veTo'].map(k => $(k).value.trim()), t = WD.trial({price, funding}, {price: null, funding: null}), errors = t.errors.map(e => e.replace('Giá đề nghị', 'Giá deal').replace('Funding đề nghị', 'Funding'));
    if(!funding) errors.push('Funding: chưa có. VM không trả funding thì điền 0.');
    const days = VL.badDates(m, today, start, end, again ? undefined : row.start); if(days) errors.push(days);
    return {price: t.price, funding: t.funding, start, end, event: $('veEvent').value ? +$('veEvent').value : null, why: $('veWhy').value.trim(), reason: $('veReasonBox').hidden ? '' : $('veReason').value.trim(), errors};
  };
  const same = t => !again && t.price === row.price && t.funding === row.funding && t.start === row.start && t.end === row.end, moved = t => again || t.start !== row.start || t.end !== row.end;
  // the numbers of t; those of now when nothing they depend on is new. row.must false: a Vendor Central deal on its days stops it, unless there is a Manual PO
  const work = t => same(t) ? {ok: true, kept: true, numbers: row.numbers, gmv: row.gmv, total: row.total, issues: [], clash: [], needsReason: !row.po && row.cm3 !== null && row.cm3 < 0}
    : VmOffer.assess({...row, final: 'run', price: t.price, funding: t.funding, start: t.start, end: t.end, must: !!row.po, kept: begun ? WD.stored(row) : null}, t, b, page);
  const read = async () => { await page.ready(); b = await VmOffer.basis({...row, start: again ? '' : row.start}, today); };
  const stopOf = (r, t) => moved(t) && !row.po && r.clash.length ? r.issues.find(i => i.stop).text + '.' : '';
  function look(){
    if(!d.isConnected) return;
    const t = typed(), r = t.errors.length || (!b && !same(t)) ? null : work(t);
    $('veLook').innerHTML = !r ? '' : !r.ok ? `<p class="dp-bad">${r.errors.map(esc).join('<br>')}</p>` : r.kept ? '<p>Số dự kiến giữ như đang lưu.</p>' : VmOffer.verdict(r, t) + VmOffer.issuesHtml(r);
    if(r && r.ok) $('veReasonBox').hidden = !r.needsReason;
  }
  const pick = EP.bind($('veEvent'), $('veSlot'), $('veFrom'), $('veTo'), () => events);
  d.addEventListener('input', e => { page.dlgSay(d, ''); pick(e.target); if($('veFrom').value) $('veTo').min = $('veFrom').value; clearTimeout(timer); timer = setTimeout(look, 150); });
  look(); read().then(look).catch(e => console.error(e));   // read again before it is saved
  async function submit(){
    if(working || page.busy()) return;
    const t = typed(), stop = (msg, id) => { if(id) $(id).focus(); page.dlgSay(d, msg); };
    if(t.errors.length) return stop(t.errors[0]);
    if(same(t) && t.event === row.event && (!t.reason || t.reason === was.reason)) return stop('Chưa đổi gì so với deal đang có.');
    if(!t.why) return stop(again ? 'Ghi lý do cho chạy lại.' : 'Ghi lý do sửa.', 'veWhy');
    working = true; const fields = [...d.querySelectorAll('button, input, select, textarea')].filter(e => !e.disabled); fields.forEach(e => { e.disabled = true; }); page.dlgSay(d, 'Đang tính số dự kiến…', true);
    let r = null, why = '';
    try { if(!same(t)) await read(); r = work(t); if(!r.ok) why = r.errors.join(' '); } catch(e){ console.error(e); why = 'Chưa lấy được số mới nhất nên chưa lưu: ' + ((e && e.message) || e); }
    if(!d.isConnected) return;
    working = false; fields.forEach(e => { e.disabled = false; }); page.dlgSay(d, why);
    if(why) return;
    look();
    const clash = stopOf(r, t); if(clash) return stop(clash);
    const reason = r.needsReason ? $('veReason').value.trim() : '';
    if(r.needsReason && !reason) return stop(`CM3 đang âm (${usd(r.numbers.cm3_deal)} mỗi unit). Ghi thêm lý do chạy dù CM3 âm, lý do sửa không thay được.`, 'veReason');
    const name = id => id === null ? 'không có' : id === row.event ? page.eventName(row) : (events.find(e => e.id === id) || {}).name, line = (label, a, z) => again ? `<li>${label}: <b>${esc(z)}</b></li>` : a === z ? '' : `<li>${label}: ${esc(a)} → <b>${esc(z)}</b></li>`;
    const loss = r.numbers.cm3_deal !== null && r.numbers.cm3_deal < 0;
    page.ask(again ? `Cho ${row.sku} chạy lại?` : `Lưu thay đổi của ${row.sku}?`, `${remind(again ? ASK_AGAIN : ASK)}<ul class="fs-tips">${line('Giá', usd(row.price), usd(t.price))}${line('Funding', usd(row.funding), usd(t.funding))}${line('Ngày chạy', row.start ? `${dm(row.start)}–${dmy(row.end)}` : '', `${dm(t.start)}–${dmy(t.end)}`)}${line('Event', name(row.event), name(t.event))}</ul>
      ${r.kept ? '' : VmOffer.verdict(r, t) + VmOffer.issuesHtml(r)}<p>${again ? 'Lý do cho chạy lại' : 'Lý do sửa'}: <b>${esc(t.why)}</b></p>${loss ? `<p>Lý do CM3 âm: <b>${esc(reason || (again ? '' : row.reason) || AUTO)}</b></p>` : ''}`, again ? 'Xác nhận cho chạy' : 'Xác nhận sửa', 'edit_vm_deal',
      {p_month: m, p_asin: row.asin, p_version: row.version, p_price: t.price, p_funding: t.funding, p_start: t.start, p_end: t.end, p_event: t.event, p_numbers: r.kept ? null : r.numbers, p_warnings: r.issues.map(i => i.text), p_why: t.why, p_reason: reason || null},
      () => { d.close(); page.saved(again ? `${row.sku} sẽ chạy. Tải lại danh sách cuối để gửi VM.` : `Đã sửa ${row.sku}. Tải lại danh sách cuối để gửi VM.`); }, refused(d, page), d);
  }
}
function drop(row, page){
  if(!free(page)) return;
  const d = page.dialog(`Bỏ VM deal của ${row.sku}`, `${remind(ASK)}${about(row)}<p>${dm(row.start)}–${dmy(row.end)}, giá ${usd(row.price)}, funding ${usd(row.funding)}. Bỏ rồi thì deal thành "Không chạy", rời Kế hoạch deal và ngân sách.</p><label>Lý do (bắt buộc)<textarea id="veWhy" rows="2" maxlength="2000"></textarea></label>`, [['Hủy', x => x.close()], ['Bỏ deal', () => {
    const why = $('veWhy').value.trim();
    if(!why){ $('veWhy').focus(); return page.dlgSay(d, 'Ghi lý do bỏ deal.'); }
    page.ask(`Bỏ VM deal của ${row.sku}?`, `${remind(ASK)}<p>Lý do: <b>${esc(why)}</b></p>`, 'Xác nhận bỏ deal', 'drop_vm_deal', {p_month: page.month(), p_asin: row.asin, p_version: row.version, p_reason: why},
      () => { d.close(); page.saved(`${row.sku}: Không chạy. Tải lại danh sách cuối để gửi VM.`); }, refused(d, page), d);
  }, true]]);
}
function explain(row, page){
  if(!free(page)) return;
  const d = page.dialog(`Lý do CM3 âm của ${row.sku}`, `${about(row)}<p>Deal khóa lúc thiếu cost, giờ đã có cost: lỗ <b class="dp-bad">${usd(Math.abs(row.cm3))}</b> mỗi unit. Deal vẫn chạy.</p><label>Lý do chạy dù CM3 âm<textarea id="veReason" rows="2" maxlength="2000"></textarea></label>`, [['Hủy', x => x.close()], ['Lưu lý do', () => {
    const why = $('veReason').value.trim();
    if(!why){ $('veReason').focus(); return page.dlgSay(d, 'Ghi lý do vì sao deal vẫn chạy.'); }
    page.ask(`Lưu lý do của ${row.sku}?`, `<p>Lý do CM3 âm: <b>${esc(why)}</b></p>`, 'Xác nhận lưu', 'explain_vm_deal', {p_month: page.month(), p_asin: row.asin, p_version: row.version, p_reason: why}, () => { d.close(); page.saved(`Đã lưu lý do của ${row.sku}`); }, refused(d, page), d);
  }, true]]);
}

// The deals of every locked month that run without a CM3, worked out with the cost of now → Map 'month asin' → numbers, for those that have it by now.
// store(month, items): saves those of a month with fill_vm_final(); only for a leader or manager, null for everybody else. Never while a form is open: its version would be an old one
const keyOf = r => r.month + ' ' + r.asin;
async function fillLate(store){
  const rows = await fetchAllRows(o => sb.from('vm_deal_asins').select('month,asin,sku,status,final,price,funding,start_date,end_date,cm3,numbers,version', o).eq('final', 'run').is('cm3', null).order('month').order('asin')), found = new Map(), queue = [...rows];
  if(!rows.length) return found;
  const DC = await V2.dealCalc();
  const work = async () => { for(let r; (r = queue.shift());) try { const row = {...r, start: r.start_date, end: r.end_date}, n = WD.withCost(row, await DC.load(r.sku, WD.loadAt(row, new Date())), DC, V3.cm3Calc); if(n) found.set(keyOf(r), n); } catch(e){ console.error(e); } };
  await Promise.all([1, 2, 3, 4].map(work));
  if(store && found.size){
    while(document.querySelector('dialog[open]')) await new Promise(ok => setTimeout(ok, 300));
    for(const m of new Set(rows.filter(r => found.has(keyOf(r))).map(r => r.month))) await store(m, rows.filter(r => r.month === m && found.has(keyOf(r))).map(r => ({asin: r.asin, version: r.version, numbers: found.get(keyOf(r))})));
  }
  return found;
}
return {COLS, ASK, ASK_AGAIN, edit, drop, explain, fillLate, keyOf};
})();
