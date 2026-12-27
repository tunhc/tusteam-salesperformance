// VM deal page, for the leader: the step that locks a month (VmLock.open), and what is left to do after it for a Manual PO that waits for the price of the VM: its price
// (VmLock.late) or "Không chạy" (VmLock.drop). Used by vm-deal.js, which passes itself in as `page`.
// The rules are in vm-final.js (VmFinal), the numbers come from vm-offer.js and vm-decide.js, the saves are in supabase_vm_final.sql.
window.VmLock = (function(){
'use strict';
const {esc} = V2.h, VL = window.VmList, VQ = window.VmQuote, WD = window.VmDecide, DR = window.DealRules, VF = window.VmFinal;
const $ = id => document.getElementById(id);
const my = m => m.slice(5, 7) + '/' + m.slice(0, 4), dm = d => d.slice(8, 10) + '/' + d.slice(5, 7), dmy = d => dm(d) + '/' + d.slice(0, 4), int = v => Math.round(v).toLocaleString('en-US'), {usd} = WD;
const picName = p => p === VL.NOBODY ? 'Chưa có PIC' : p, badge = (text, kind) => `<span class="badge ${kind}">${text}</span>`;
const vcText = list => list.map(d => `${d.type} ${dm(d.start_date)}–${dmy(d.end_date)}`).join(', ');
const close = d => d.close();

// ---------------- the step ----------------
// again: {note, dates}: the list changed while the leader was looking, so it is shown anew, with the dates that were typed
async function open(page, again = {}){
  if(page.busy()) return;
  const m = page.month(), title = `Khóa kỳ ${my(m)}`, wait = page.dialog(title, '<p>Đang lấy báo giá và quyết định mới nhất…</p>', [['Quay lại', close]]);
  wait.dataset.wait = '1';
  const fresh = await page.fresh();
  if(!wait.isConnected || page.month() !== m) return;   // the leader went back
  close(wait);
  if(!fresh) return;   // the page says what could not be read
  const list = page.list();
  if(list.locked_at) return page.say(`Kỳ ${my(m)} vừa được ${list.locked_by_name || 'người khác'} khóa.`);
  const today = page.today(), chosen = new Map(again.dates || []), facts = new Map(), now = new Map(), failed = new Map(), losses = new Map(), done = new Set();   // now: asin → what goes along with the lock, and what is shown
  let p = VF.plan(page.rows(), page.vc(), today, chosen), working = false, turn = 0;
  const poRun = x => x.final === 'run' && x.row.status !== 'accepted', lacking = x => x.row.status === 'accepted' && x.row.numbers && x.row.numbers.missing.length > 0;
  const basis = row => { if(!facts.has(row.asin)){ const b = VmOffer.basis(row, today); facts.set(row.asin, b); b.catch(() => facts.delete(row.asin)); } return facts.get(row.asin); };
  // the numbers of one ASIN on the days it has: a Manual PO at the price of the VM, an accepted one only where something was missing
  async function count(x){
    const {row, start, end} = x, key = row.asin;
    try {
      const b = await basis({...row, start, end});
      if(poRun(x)){
        const moved = {...row, start, end, must: true}, r = VmOffer.assess(moved, {price: row.price, funding: row.funding}, b, page);
        if(!r.ok) throw new Error(r.errors.join(' '));
        now.set(key, {numbers: r.numbers, warnings: r.issues.map(i => i.text)});
      } else { const n = VF.fill(row, b.facts, b.DC, V3.cm3Calc); if(n && n.numbers) now.set(key, n); else if(n) losses.set(key, n.loss); }
      failed.delete(key);
    } catch(e){ console.error(e); if(poRun(x)) failed.set(key, (e && e.message) || String(e)); }   // an accepted one keeps what it has
    done.add(key);
  }
  const badDates = sku => { const c = chosen.get(sku) || {}; return VL.badDates(m, today, c.start || '', c.end || ''); };
  const ready = x => !x.noDate || !badDates(x.row.sku);
  async function countAll(list){ const queue = list.filter(x => (poRun(x) && ready(x)) || lacking(x)), work = async () => { for(let x; (x = queue.shift());) await count(x); }; await page.ready(); await Promise.all([1, 2, 3, 4].map(work)); }

  const d = page.dialog(title, `${again.note ? `<div class="notice"><span><b>Chưa khóa.</b> ${esc(again.note)}</span></div>` : ''}<div id="vkSum"></div><div id="vkDates"></div><div id="vkNote"></div><section id="vkMoney" class="vo-bud" aria-live="polite"></section><div id="vkLists" class="vo-more"></div>
    <p>Khóa rồi thì <b>không mở lại được</b>: PIC không đổi được giá, ngày hay quyết định, và không nhận thêm báo giá. Bấm Quay lại thì chưa có gì thay đổi.</p>`, [['Quay lại', x => { if(!working) x.close(); }], [title, submit, true]]);
  d.classList.add('vo', 'vk');
  const say = (msg, calm) => page.dlgSay(d, msg, calm);

  if(p.noDates.length) $('vkDates').innerHTML = `<div class="notice"><div class="vk-dates"><b>Phải chọn ngày cho ${p.noDates.length} SKU trước khi khóa.</b> Có Manual PO nên sẽ chạy, nhưng chưa có ngày.${VF.monthOver(m, today) ? ` Tháng ${my(m)} đã hết nên không chọn được ngày nào. Nếu VM bỏ Manual PO, đưa lên vòng báo giá có cột Manual PO là "không".` : ''}
    ${p.noDates.map(k => { const x = p.all.find(q => q.row.sku === k), c = chosen.get(k) || {}, last = new Date(Date.parse(VL.addMonths(m, 1)) - 864e5).toISOString().slice(0, 10), min = m > today ? m : today;
      return `<div class="vk-day"><span><b>${esc(k)}</b> ${esc(x.row.name)}<small>PIC ${esc(picName(x.row.pic))}</small></span><label>Ngày bắt đầu<input type="date" data-day="${esc(k)}" data-of="start" min="${min}" max="${last}" value="${esc(c.start || '')}"></label><label>Ngày kết thúc<input type="date" data-day="${esc(k)}" data-of="end" min="${min}" value="${esc(c.end || '')}"></label></div>`; }).join('')}</div></div>`;
  $('vkDates').oninput = e => { const k = e.target.dataset.day; if(!k) return; chosen.set(k, {...chosen.get(k), [e.target.dataset.of]: e.target.value}); say(''); recount(k); };
  async function recount(sku){
    const me = ++turn; p = VF.plan(page.rows(), page.vc(), today, chosen);
    p.all.filter(x => x.row.sku === sku && x.noDate).forEach(x => now.delete(x.row.asin)); draw();
    await countAll(p.all.filter(x => x.row.sku === sku && x.noDate)); if(d.isConnected && me === turn){ draw(); budget(); }
  }
  // the level of every PL with what will run; a warning only, also when it cannot be read
  let asked = 0;
  async function budget(){
    const me = ++asked, months = VF.lockMonths(p), box = html => { $('vkMoney').innerHTML = `<h4>Ngân sách của PL sau khi khóa</h4>${html}`; };
    if(!months.length) return void ($('vkMoney').innerHTML = '');
    if(!$('vkMoney').innerHTML) box('<p>Đang tính ngân sách của PL…</p>');
    let list = null;
    try {
      const money = await Promise.race([VmBudget.read(months), new Promise((_, no) => { setTimeout(() => no(new Error('budget: no answer')), 15e3); })]), skus = page.skus();
      if(skus) list = VF.budgets(p, money, m, now, x => { const s = skus.get(x.sku); return s ? {...s, hidden: isInactiveSku(s)} : {}; }, today);
    } catch(e){ console.error(e); }
    if(!d.isConnected || me !== asked) return;
    if(!list) return box('<p>Chưa đọc được ngân sách nên chưa biết PL nào vượt. Vẫn khóa được, đóng rồi mở lại để thử lại.</p>');
    const cents = v => (v < 0 ? '−$' : '$') + Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}), over = (q, v) => q.level === DR.LEVELS[4] ? '—' : v > 0 ? `<b class="dp-bad">+${cents(v)}</b>` : cents(v);
    const lack = q => { const n = DR.lacking(q), w = DR.waits(q); return (n.vm ? `<small>${n.vm} ASIN chưa tính</small>` : '') + (n.vc ? `<small>${n.vc} deal VC chưa tính</small>` : '') + (w ? `<small>${w} ASIN chờ giá VM</small>` : ''); };
    box(!list.length ? '<p>SKU sẽ chạy đều đang ẩn nên không tính vào ngân sách.</p>' : `<div class="tablewrap"><table><thead><tr><th>Main PL</th><th>Tháng</th><th>Mức</th><th class="num">Promo dự kiến</th><th class="num">Chênh lệch promo</th><th class="num">Ads + promo dự kiến</th><th class="num">Chênh lệch MKT</th></tr></thead><tbody>${list.map(q =>
      `<tr><td><b>${esc(q.pl) || 'Chưa có Main PL'}</b></td><td>${q.month.slice(5)}/${q.month.slice(0, 4)}</td><td><span class="badge ${DR.LEVEL_KIND[DR.LEVELS.indexOf(q.level)]}">${q.level}</span>${lack(q)}</td><td class="num">${cents(q.promo.expected)}</td><td class="num">${over(q, q.promo.diff)}</td><td class="num">${cents(q.mkt.expected)}</td><td class="num">${over(q, q.mkt.diff)}</td></tr>`).join('')}</tbody></table></div><p class="hint">Tính theo các ASIN sẽ chạy, deal VC và số đã chi. Vượt ngân sách vẫn khóa được.</p>`);
  }

  const table = (heads, body) => `<div class="tablewrap"><table><thead><tr>${heads.map(h => `<th${/^(Giá|CM3|Unit)/.test(h) ? ' class="num"' : ''}>${h}${h === 'Unit' ? DR.forecastTip() : ''}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
  const td = (v, num) => `<td${num ? ' class="num"' : ''}>${v}</td>`, days = x => x.start && x.end ? `${dm(x.start)}–${dmy(x.end)}` : x.noDate ? '<b class="dp-bad">Chưa có ngày</b>' : 'chưa chọn';
  const who = x => td(`<b>${esc(x.row.sku)}</b>`) + td(esc(x.row.asin)) + td(esc(picName(x.row.pic))) + td(badge(...VQ.STATUS[x.row.status])) + td(esc(VQ.awaits(x.row) || '—')) + td(days(x));
  const stuck = x => x.open && x.clash.length ? `${badge('Vướng deal VC', 'red')} ${esc(vcText(x.clash))}` : '';
  // the numbers a running ASIN will be stored with
  function money(x){
    const {row} = x, n = now.get(row.asin), v = n ? n.numbers : poRun(x) ? null : {cm3_deal: row.cm3, units: row.units, missing: (row.numbers || {missing: []}).missing};
    if(lacking(x) && !done.has(row.asin)) return td('đang tính…', 1) + td('đang tính…', 1);
    if(!v) return td(failed.has(row.asin) ? '<b class="dp-bad">chưa tính được</b>' : ready(x) ? 'đang tính…' : '—', 1) + td('—', 1);
    return td(losses.has(row.asin) ? `<span class="dp-bad">${usd(losses.get(row.asin))}</span><small class="sk-was">chưa có lý do</small>` : v.cm3_deal === null ? 'thiếu cost' : `<span${v.cm3_deal < 0 ? ' class="dp-bad"' : ''}>${usd(v.cm3_deal)}</span>${v.cm3_deal < 0 ? `<small class="sk-was">${esc(poRun(x) ? 'Manual PO' : row.reason || 'Manual PO')}</small>` : ''}`, 1) + td(v.units === null ? 'thiếu giá bán' : int(v.units), 1);
  }
  function draw(){
    const n = a => a.length, po = p.run.filter(poRun), names = a => a.map(x => `<b>${esc(x.row.sku)}</b>`).join(', '), by = Object.keys(VQ.STATUS).map(s => [s, p.open.filter(x => x.row.status === s).length]).filter(x => x[1]);
    $('vkSum').innerHTML = `<div class="vk-sum"><div class="run"><b>${n(p.run)}</b><span>Sẽ chạy</span><small>${n(p.run) - n(po)} đã đồng ý${n(po) ? `, ${n(po)} Manual PO chưa đồng ý, chạy theo giá VM` : ''}</small></div><div class="skip"><b>${n(p.skip)}</b><span>Không chạy</span><small>${n(p.skip.filter(x => x.open))} còn treo, ${n(p.skip.filter(x => !x.open))} PIC đã từ chối</small></div>
      <div class="wait"><b>${n(p.wait)}</b><span>Manual PO, chờ giá VM</span><small>${n(p.wait) ? 'nhập giá sau khi khóa' : 'không có'}</small></div></div>
      <p>${p.open.length ? `<b>Còn treo ${p.open.length} ASIN</b>: ${by.map(([s, k]) => `${k} ${VQ.STATUS[s][0]}`).join(' · ')}<br>Đang chờ: ${p.held.map(([h, k]) => `<b>${esc(h)}</b> ${k}`).join(' · ')}` : 'Không còn ASIN nào treo.'}</p>`;
    const hit = po.filter(x => x.clash.length), loss = p.run.filter(x => losses.has(x.row.asin)), past = p.run.filter(x => x.past), notes = [
      ...(p.wait.length ? [`${names(p.wait)} có Manual PO nhưng <b>chưa có giá VM</b>: khóa được, không có trong danh sách gửi VM cho tới khi bạn nhập giá.`] : []),
      ...(loss.length ? [`${names(loss)}: đã có cost và <b>CM3 âm, nhưng PIC chưa ghi lý do</b>. Bấm Quay lại, rồi Tải lại để đưa về PIC. Khóa bây giờ thì vẫn chạy và CM3 lưu là thiếu.`] : []),
      ...hit.map(x => `<b>${esc(x.row.sku)}</b> (${dm(x.start)}–${dm(x.end)}) <b>trùng ngày với deal VC</b> ${esc(vcText(x.clash))}. Có Manual PO nên vẫn chạy; PIC ${esc(picName(x.row.pic))} cần dời hoặc bỏ deal VC ở Kế hoạch deal.`),
      ...(past.length ? [`${past.map(x => `<b>${esc(x.row.sku)}</b> (${dm(x.start)})`).join(', ')}: <b>ngày bắt đầu đã qua</b>, hôm nay là ${dm(today)} theo giờ US Pacific.`] : [])];
    $('vkNote').innerHTML = notes.length ? `<ul class="vo-issues">${notes.map(t => `<li>${badge('Lưu ý', 'amber')}<span>${t}</span></li>`).join('')}</ul>` : '';
    const HEAD = ['SKU', 'ASIN', 'PIC', 'Lúc này', 'Đang chờ ai', 'Ngày chạy'], price = x => td(x.row.price === null ? '—' : `${usd(x.row.price)} / ${usd(x.row.funding)}`, 1), at = $('vkLists').scrollTop;
    const groups = Object.keys(VQ.STATUS).map(s => [s, p.skip.filter(x => x.row.status === s)]).filter(g => g[1].length);
    $('vkLists').innerHTML = `<section><h4>Sẽ chạy · ${n(p.run)}</h4>${n(p.run) ? table([...HEAD, 'Giá / funding', 'CM3 mỗi unit', 'Unit', 'Lưu ý'], p.run.map(x => `<tr>${who(x)}${price(x)}${money(x)}${td([poRun(x) ? badge('Manual PO', 'amber') : '', stuck(x)].filter(Boolean).join(' '))}</tr>`).join('')) : '<p>Không có ASIN nào.</p>'}</section>
      ${n(p.wait) ? `<section><h4>Manual PO, chờ giá VM · ${n(p.wait)}</h4>${table([...HEAD, 'Lưu ý'], p.wait.map(x => `<tr>${who(x)}${td(stuck(x))}</tr>`).join(''))}</section>` : ''}
      <section><h4>Không chạy · ${n(p.skip)}</h4>${n(p.skip) ? table([...HEAD, 'Giá / funding', 'Lý do sau khi khóa', 'Lưu ý'], groups.map(([s, a]) => `<tr class="vk-g"><td colspan="9">${VQ.STATUS[s][0]} · ${a.length}</td></tr>` + a.map(x => `<tr>${who(x)}${price(x)}${td(esc(x.why))}${td(stuck(x))}</tr>`).join('')).join('')) : '<p>Không có ASIN nào.</p>'}</section>`;
    $('vkLists').scrollTop = at;
  }
  async function submit(){
    if(working || page.busy()) return;
    const bad = p.noDates.map(k => [k, badDates(k)]).find(x => x[1]);
    if(bad){ d.querySelector(`[data-day="${CSS.escape(bad[0])}"]`).focus(); return say(`${bad[0]}: ${bad[1]}`); }
    working = true; d.querySelectorAll('.dpw-act button, #vkDates input').forEach(e => { e.disabled = true; }); say('Đang tính số dự kiến…', true);
    await first; await countAll(p.all.filter(x => poRun(x) && !now.has(x.row.asin)));
    if(!d.isConnected) return;
    working = false; d.querySelectorAll('.dpw-act button, #vkDates input').forEach(e => { e.disabled = false; }); say(''); draw();
    const none = p.run.filter(x => poRun(x) && !now.has(x.row.asin));
    if(none.length) return say(`Chưa tính được số của ${none.map(x => x.row.sku).join(', ')} nên chưa khóa: ${failed.get(none[0].row.asin) || 'chưa đọc được dữ liệu'}. Bấm Khóa kỳ để thử lại.`);
    page.ask(`${title}?`, `<div class="vk-sum"><div class="run"><b>${p.run.length}</b><span>Sẽ chạy</span></div><div class="skip"><b>${p.skip.length}</b><span>Không chạy</span></div><div class="wait"><b>${p.wait.length}</b><span>Manual PO, chờ giá VM</span></div></div><p>Mỗi kỳ chỉ khóa một lần, <b>không mở lại được</b>. Khóa xong thì tải danh sách cuối để gửi VM.</p>`, 'Xác nhận khóa', 'lock_vm_month',
      {p_month: m, p_rev: list.rev, p_round: list.round_no, p_items: VF.items(p, now)}, () => { d.close(); page.locked(); }, b => {
        if(b.code === '22023') return say(b.message);
        d.close();
        if(b.code === 'PT409' && !(page.list() || {}).locked_at) open(page, {note: b.message, dates: chosen}); else page.say(b.message);
      });
  }
  draw();
  const first = countAll(p.all).then(() => { if(d.isConnected){ draw(); budget(); } });
}

// ---------------- a Manual PO that waits for its price ----------------
const about = row => `<p><b>${esc(row.name)}</b> · ${esc(row.asin)} · PIC ${esc(picName(row.pic))}${row.qty === null ? '' : ` · Manual PO ${int(row.qty)} unit`}</p>`;
const refused = (d, page) => bad => { if(bad.code === '22023') page.dlgSay(d, bad.message); else { d.close(); page.say(bad.message); } };
function late(row, page){
  if(page.busy() || document.querySelector('dialog[open]')) return;
  const m = page.month(), today = page.today(), min = m > today ? m : today, last = new Date(Date.parse(VL.addMonths(m, 1)) - 864e5).toISOString().slice(0, 10), keep = row.start >= min;
  let b = null, timer = 0, working = false;
  const d = page.dialog(`Nhập giá VM cho ${row.sku}`, `${about(row)}<div class="sk-form"><label>Giá deal của VM ($)<input id="vlPrice" inputmode="decimal" maxlength="12" autocomplete="off"></label><label>Funding ($ mỗi unit)<input id="vlFunding" inputmode="decimal" maxlength="12" autocomplete="off"></label>
      <label>Ngày bắt đầu<input type="date" id="vlFrom" min="${min}" max="${last}" value="${keep ? row.start : ''}"></label><label>Ngày kết thúc<input type="date" id="vlTo" min="${min}" value="${keep ? row.end : ''}"></label></div>
    <p>${row.start && !keep ? `Ngày đã chọn trước đó (${dm(row.start)}–${dmy(row.end)}) đã qua, chọn ngày mới. ` : ''}Ngày bắt đầu nằm trong tháng ${my(m)}, theo giờ US Pacific. Lưu xong thì ASIN thành "Sẽ chạy" và có trong lần tải danh sách cuối tiếp theo.</p><div id="vlLook" role="status"></div>`,
    [['Hủy', x => { if(!working) x.close(); }], ['Lưu giá, cho chạy', submit, true]]);
  d.classList.add('vk');
  const typed = () => {
    const [price, funding, start, end] = ['vlPrice', 'vlFunding', 'vlFrom', 'vlTo'].map(k => $(k).value.trim()), t = WD.trial({price, funding}, {price: null, funding: null}), errors = t.errors.map(e => e.replace('Giá đề nghị', 'Giá deal').replace('Funding đề nghị', 'Funding'));
    if(!funding) errors.push('Funding: chưa có. VM không trả funding thì điền 0.');
    const days = VL.badDates(m, today, start, end); if(days) errors.push(days);
    return {price: t.price, funding: t.funding, start, end, errors};
  };
  const work = t => VmOffer.assess({...row, price: t.price, funding: t.funding, start: t.start, end: t.end, must: true}, t, b, page), read = async () => { await page.ready(); b = await VmOffer.basis({...row, start: ''}, today); };
  function look(){ if(!b || !d.isConnected) return; const t = typed(), r = t.errors.length ? null : work(t); $('vlLook').innerHTML = !r ? '' : r.ok ? VmOffer.verdict(r, t) + VmOffer.issuesHtml(r) : ''; }
  d.addEventListener('input', () => { page.dlgSay(d, ''); if($('vlFrom').value) $('vlTo').min = $('vlFrom').value; clearTimeout(timer); timer = setTimeout(look, 150); });
  read().then(look).catch(e => console.error(e));   // read again before it is saved
  async function submit(){
    if(working || page.busy()) return;
    const t = typed();
    if(t.errors.length) return page.dlgSay(d, t.errors[0]);
    working = true; d.querySelectorAll('button, input').forEach(e => { e.disabled = true; }); page.dlgSay(d, 'Đang tính số dự kiến…', true);
    let r = null, why = '';
    try { await read(); r = work(t); if(!r.ok) why = r.errors.join(' '); } catch(e){ console.error(e); why = 'Chưa lấy được số mới nhất nên chưa lưu: ' + ((e && e.message) || e); }
    if(!d.isConnected) return;
    working = false; d.querySelectorAll('button, input').forEach(e => { e.disabled = false; }); page.dlgSay(d, why);
    if(why) return;
    look();
    page.ask(`Cho ${row.sku} chạy theo giá VM?`, `<p>Giá <b>${usd(t.price)}</b>, funding <b>${usd(t.funding)}</b>, chạy ${dm(t.start)}–${dmy(t.end)}.</p>${VmOffer.verdict(r, t)}${VmOffer.issuesHtml(r)}${r.numbers.cm3_deal !== null && r.numbers.cm3_deal < 0 ? '<p>Lý do: <b>Manual PO</b></p>' : ''}`, 'Xác nhận cho chạy', 'price_vm_late',
      {p_month: m, p_asin: row.asin, p_version: row.version, p_price: t.price, p_funding: t.funding, p_start: t.start, p_end: t.end, p_numbers: r.numbers, p_warnings: r.issues.map(i => i.text)},
      () => { d.close(); page.saved(`${row.sku} sẽ chạy. Tải lại danh sách cuối để gửi VM.`); }, refused(d, page));
  }
}
function drop(row, page){
  if(page.busy() || document.querySelector('dialog[open]')) return;
  const d = page.dialog(`Không chạy ${row.sku}`, `${about(row)}<div class="notice"><span>ASIN này có Manual PO. Chỉ bấm Không chạy khi VM đã đồng ý bỏ, hoặc ngày chạy không còn dùng được.</span></div><label>Lý do<textarea id="vlWhy" rows="2" maxlength="2000"></textarea></label>`, [['Hủy', close], ['Không chạy', () => {
    const why = $('vlWhy').value.trim();
    if(!why){ $('vlWhy').focus(); return page.dlgSay(d, 'Ghi lý do vì sao Manual PO này không chạy.'); }
    page.ask(`Không chạy ${row.sku}?`, `<p>${esc(row.sku)} sẽ thành "Không chạy" và không có trong danh sách gửi VM.</p><p>Lý do: <b>${esc(why)}</b></p>`, 'Xác nhận không chạy', 'drop_vm_late', {p_month: page.month(), p_asin: row.asin, p_version: row.version, p_reason: why},
      () => { d.close(); page.saved(`${row.sku}: Không chạy`); }, refused(d, page));
  }, true]]);
}
return {open, late, drop, vcText};
})();
