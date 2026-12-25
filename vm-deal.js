// VM deal page (window.VMD): the leader opens a month's list, the page suggests the ASINs to ask the VM for, with the reason. The PICs
// add and remove ASINs, choose dates and an event and report "Xong"; the leader closes the list and downloads the file for the VM.
// The rules are in vm-list.js (VmList), the numbers come from inventory.js (INV.fresh), the lists and every save from supabase_vm_list.sql.
// Loaded by v2.js the first time the tab opens; it reads the numbers again every time the tab opens.
(function(){
'use strict';
const {esc, toast, missingSchema, matchGS} = V2.h, VL = window.VmList, EP = window.EventPick;
const $ = id => document.getElementById(id);
const my = m => m.slice(5, 7) + '/' + m.slice(0, 4), dm = d => d.slice(8, 10) + '/' + d.slice(5, 7), dmy = d => d ? dm(d) + '/' + d.slice(0, 4) : '—';
const two = n => String(n).padStart(2, '0'), at = t => { const d = new Date(t); return `${two(d.getDate())}/${two(d.getMonth() + 1)}`; }, clock = t => { const d = new Date(t); return `${at(t)} ${two(d.getHours())}:${two(d.getMinutes())}`; };
const int = v => Math.round(v).toLocaleString('en-US');
const SAVE_WAIT = 30e3, HISTORY = 300;
const GROUPS = {list: 'Trong danh sách', removed: 'Đã bớt', out: 'Không được gợi ý', noasin: 'Thiếu ASIN'};
const HINT = {list: 'Các ASIN sẽ hỏi VM trong tháng này. Phần gợi ý tính lại theo số mới nhất mỗi lần mở trang.', pick: 'Bấm Bớt để bỏ một ASIN, + Thêm ASIN để tìm và thêm. Đánh dấu nhiều ASIN để chọn ngày, event hoặc bớt cùng lúc.',
  removed: 'ASIN đã bớt không tự vào lại khi tồn kho đổi. Bấm Lấy lại để đưa về danh sách.',
  noasin: 'SKU nên hỏi VM nhưng chưa có ASIN, nên chưa vào danh sách. Bổ sung ASIN ở trang Chỉnh SKU.',
  out: 'SKU không đạt luật gợi ý. Vẫn muốn hỏi VM thì bấm Thêm. SKU kênh SPT không thêm được.',
  closed: 'Danh sách và số liệu lúc chốt. Không thêm hay bớt ASIN được nữa, ngày chạy và event vẫn chọn được.'};
const badge = {over: 'amber', coming: 'amber', nosales: 'red', added: 'gray', lapsed: 'gray'};
const cover = v => v === null ? '—' : v.toFixed(2);
const sortCover = (r, k) => r[k] === null ? (r.tot > 0 ? Infinity : -1) : r[k];   // stock without sales lasts for ever
const picName = p => p === VL.NOBODY ? 'Chưa có PIC' : p;
// key ('' = cannot be sorted), header, number?, cell, what it sorts by (the cell's field when left out)
const COLS = [['sku', 'SKU', 0, r => can(r) && r.group === 'list' ? `<label class="vm-pick"><input type="checkbox" data-pick="${esc(r.sku)}"${picked.has(r.sku) ? ' checked' : ''}><b>${esc(r.sku)}</b></label>` : `<b>${esc(r.sku)}</b>`],
  ['', '', 0, r => action(r)], ['asin', 'ASIN', 0, r => esc(r.asin) || '—'], ['name', 'Tên sản phẩm', 0, r => esc(r.name)],
  ['why', 'Lý do', 0, r => r.reasons.map(k => badge[k] ? `<span class="badge ${badge[k]}">${VL.REASON[k]}</span>` : VL.REASON[k]).join(' ') + (r.group === 'removed' && r.by ? `<small class="sk-was">${esc(r.by)} bớt</small>` : ''), r => r.reasons.map(k => VL.REASON[k]).join()],
  ['start', 'Ngày chạy', 0, r => dates(r)], ['event', 'Event', 0, r => esc(eventName(r)) || '—', r => eventName(r)],
  ['moc', 'MOC 3M', 1, r => cover(r.moc), r => sortCover(r, 'moc')], ['after', 'MOC sau khi cộng', 1, r => cover(r.after), r => sortCover(r, 'after')],
  ['inc', 'Hàng về trước ngày deal', 1, r => int(r.inc)], ['ams', 'AMS 3M', 1, r => r.ams.toFixed(1)], ['y4a', 'Tồn Y4A', 1, r => int(r.y4a)], ['amz', 'Tồn AMZ', 1, r => int(r.amz)],
  ['pic', 'PIC', 0, r => esc(picName(r.pic))], ['pl', 'Main PL', 0, r => esc(r.pl) || '—'], ['lifecycle', 'Lifecycle', 0, r => esc(r.lifecycle) || '—'], ['channel', 'Kênh', 0, r => esc(r.channel) || '—']];

// lists: every month that was opened. detail: what people decided on the list of `month` ({month, items, done, lines, events}). owners: SKU → PIC now
let lists = null, listsError = '', detail = null, nums = null, numsError = '', owners = new Map(), rows = [], month = null, start = '', run = 0, listRun = 0, busy = false;
const F = {pic: null, pl: '', lc: '', why: '', q: ''}, sort = {key: 'moc', dir: -1}, picked = new Set();   // pic null = not chosen yet
let group = 'list';

const today = () => VL.today(new Date()), thisMonth = () => today().slice(0, 8) + '01';
const listOf = m => (lists || []).find(l => l.month === m), isClosed = () => !!month && (listOf(month) || {}).status === 'closed';
const lead = () => !!window.ttIsLead && ttIsLead(), mine = () => window.ttMyPic ? ttMyPic() : '';
const can = r => lead() || (!!mine() && (owners.get(r.sku) || r.pic) === mine());   // the database checks it again
const eventName = r => (detail.events.find(e => e.id === r.event) || {}).name || '';
const listed = () => rows.filter(r => r.group === 'list');
const notice = html => `<div class="notice">${html}</div>`;
const say = text => { $('vmSay').innerHTML = text ? notice(esc(text)) : ''; };
const reason = e => esc(String((e && e.message) || e).replace(/\.?$/, '.'));

// ---------------- data ----------------
// The lists first, then what belongs to the month: a change in between makes rev too old, never too new, so the database refuses to close it.
async function readList(m){
  const {data, error} = await sb.from('vm_lists').select('month,status,opened_at,opened_by_name,rev,close_no,closed_at,closed_by_name').order('month');
  if(error) throw error;
  // the latest list still ahead, else next month: the one to open
  m = m || [...data].reverse().map(x => x.month).find(x => x >= thisMonth()) || VL.addMonths(thisMonth(), 1);
  const l = data.find(x => x.month === m), all = (t, cols, key) => fetchAllRows(o => sb.from(t).select(cols, o).eq('month', m).order(key));
  const [items, done, lines, events] = !l ? [[], [], [], []] : await Promise.all([all('vm_list_items', 'sku,added,removed,start_date,end_date,event_id,rev,updated_by_name', 'sku'), all('vm_list_done', 'pic,skus,changed,done_at,done_by_name', 'pic'),
    l.status === 'closed' ? readLines(m, l.close_no) : [], fetchAllRows(o => sb.from('deal_events').select(EP.COLS, o).order('id'))]);
  return {lists: data, month: m, detail: {month: m, items: new Map(items.map(i => [i.sku, i])), done, lines, events: EP.sort(events)}};
}
const readLines = (m, no) => fetchAllRows(o => sb.from('vm_list_lines').select('sku,asin,product_name,pic,main_pl,sub_pl,lifecycle,channel,added,why,start_date,end_date,y4a,amz,inc,ams,moc,moc_after', o).eq('month', m).eq('close_no', no).order('sku'));
async function refreshList(){
  const me = ++listRun;
  try { const r = await readList(month); if(me !== listRun) return; ({lists, month, detail} = r); listsError = ''; }
  catch(e){ if(me !== listRun) return; console.error(e); lists = detail = null;
    listsError = missingSchema(e) ? 'Chưa có bảng: chạy <b>supabase_deal_plan.sql</b> rồi <b>supabase_vm_list.sql</b> trong SQL Editor.' : 'Không tải được danh sách VM: ' + reason(e) + ' Bấm Tải lại để thử lại.'; }
  draw();
}
async function loadNumbers(){
  const skus = await fetchAllRows(o => sb.from('skus').select('sku,asin,product_name,main_pl,sub_pl,pic,lifecycle,channel', o).order('sku')).catch(e => { throw Object.assign(new Error(e.message || e), {what: 'danh sách SKU'}); });
  owners = new Map(skus.map(s => [s.sku, s.pic || VL.NOBODY]));
  // every SKU, also those the other tabs hide
  return {skus, ...await INV.fresh(skus.map(s => s.sku), skus.filter(s => !isInactiveSku(s)).map(s => s.sku))};
}
async function load(){
  const me = ++run;
  $('vmReload').disabled = true; nums = null; numsError = ''; listsError = ''; detail = null; say(''); draw();
  const [n] = await Promise.all([loadNumbers().then(value => ({value}), error => ({error})), refreshList()]);
  if(me !== run) return;   // a newer load is on its way
  $('vmReload').disabled = false;
  if(n.error){ console.error(n.error); numsError = `Không tải được ${n.error.what || 'số liệu'}, nên trang chưa gợi ý SKU nào và chưa chốt được danh sách: ${reason(n.error)} Bấm Tải lại để thử lại.`; }
  else { nums = n.value;
    // a PIC opens the tab on their own SKUs
    if(F.pic === null) F.pic = mine() && nums.skus.some(s => s.pic === mine()) ? mine() : ''; }
  draw();
}
// One save: the call, then the list as the database has it now, whatever the answer was: somebody else may have changed it, or the answer
// got lost. → null when saved, else {code, message}. Nothing on the page can be pressed meanwhile.
async function save(name, args){
  busy = true; lock(); say('');
  let res;
  try { res = await sb.rpc(name, args).abortSignal(AbortSignal.timeout(SAVE_WAIT)); } catch(e){ res = {error: e}; }
  await refreshList();
  busy = false; draw();
  if(!res.error) return null;
  console.error(res.error);
  return res.status && res.error.code ? {code: res.error.code, message: String(res.error.message)}
    : {code: '', message: 'Không nhận được trả lời từ database, chưa biết đã lưu hay chưa. Xem lại bảng, chưa có thì làm lại.'};
}
const CARDS = ['vmTop', 'vmBody', 'vmProg'];
const lock = () => { CARDS.forEach(id => { $(id).inert = busy; }); $('vmMonth').disabled = !month || busy; };

// ---------------- page ----------------
function monthOptions(){
  const now = thisMonth(), all = new Set((lists || []).map(l => l.month));
  for(let i = -1; i <= 12; i++) all.add(VL.addMonths(now, i));
  if(month) all.add(month);
  return [...all].sort().map(m => `<option value="${m}"${m === month ? ' selected' : ''}>${my(m)}${listOf(m) ? listOf(m).status === 'closed' ? ' · đã chốt' : ' · đã mở' : ''}</option>`).join('');
}
function draw(){
  if(month) $('vmMonth').innerHTML = monthOptions();
  lock();
  const l = month && listOf(month), show = on => { CARDS.forEach(id => { $(id).hidden = !on; }); }, box = html => { show(false); $('vmState').innerHTML = html; };
  rows = [];
  $('vmInfo').innerHTML = '';
  if(listsError) return box(notice(listsError));
  if(!month || !lists) return box('<div class="empty">Đang tải danh sách, tồn kho, hàng về và số bán…</div>');
  if(!l) return box(month < thisMonth() ? notice(`Tháng ${my(month)} đã qua, không mở được danh sách.`)
    : `<div class="empty"><p>Tháng ${my(month)} chưa mở danh sách VM.</p>${lead() ? `<button class="btn primary" type="button" id="vmOpen"${busy ? ' disabled' : ''}>${busy ? 'Đang mở…' : `Mở danh sách tháng ${my(month)}`}</button>` : 'Leader hoặc manager mở danh sách ở trang này.'}</div>`);
  const info = [], who = (name, t, what) => `${name ? `, ${esc(name)} ${what}` : ''} ngày ${t}`;
  if(l.status === 'closed') info.push(`Danh sách tháng <b>${my(month)}</b>: <b>đã chốt</b>${who(l.closed_by_name, clock(l.closed_at), 'chốt')}`);
  else {
    start = VL.startDay(month, today());
    info.push(`Danh sách tháng <b>${my(month)}</b>: <b>đang mở</b>${who(l.opened_by_name, at(l.opened_at), 'mở')}`, `Ngày tạm: <b>${dmy(start)}</b> (ASIN chưa chọn ngày thì hàng về tính tới trước ngày này)`);
    if(nums){
      const last = (a, f) => a.map(r => r[f]).filter(Boolean).sort().pop();
      info.push(`Tồn kho tới: <b>Y4A ${dmy(last(nums.sell, 'y4a_as_of'))} · AMZ ${dmy(last(nums.asin, 'log_date') || last(nums.sell, 'amz_as_of'))}</b>`, `File hàng về: <b>${dmy(last(nums.inc, 'log_date'))}</b>`, `Số bán tới: <b>${dmy(nums.max)}</b>`);
    }
  }
  $('vmInfo').innerHTML = info.map(x => `<span>${x}</span>`).join('');
  if(!detail || detail.month !== month) return box('<div class="empty">Đang tải danh sách…</div>');
  if(l.status === 'closed') rows = VL.closed(detail.lines, detail.items);
  else {
    if(numsError) return box(notice(numsError));
    if(!nums) return box('<div class="empty">Đang tải tồn kho, hàng về và số bán…</div>');
    try { rows = VL.build(nums.skus, nums, start, INV, detail.items); } catch(e){ console.error(e); return box(notice('Chưa tính được gợi ý: ' + reason(e))); }
  }
  $('vmState').innerHTML = ''; show(true);
  drawProgress(); drawFilters(); drawTable();
}
function drawProgress(){
  const list = VL.progress(rows, detail.done), closed = isClosed(), me = mine(), own = me && list.find(p => p.pic === me), sum = f => list.reduce((t, p) => t + f(p), 0);
  const b = (attr, label, pri) => `<button class="btn${pri ? ' primary' : ''}" type="button" ${attr}>${label}</button>`, state = p => p.done ? '<span class="badge green">Đã xong</span>' : '<span class="badge gray">Chưa xong</span>';
  const note = p => p.done ? `${esc(p.mark.done_by_name || '')} ${at(p.mark.done_at)}` : p.mark && !closed ? `Danh sách đã đổi sau lần báo xong ${at(p.mark.done_at)}` : '';
  // the line on top: a PIC's own part, else the whole list
  $('vmSum').innerHTML = own ? `<b>Phần của bạn: ${own.skus.length} ASIN</b> · ${own.nodate} chưa có ngày ${state(own)} <small class="sk-was">${note(own)}</small>`
    : `<b>${sum(p => p.skus.length)} ASIN</b> · ${sum(p => p.nodate)} chưa có ngày · ${list.filter(p => p.done).length}/${list.length} PIC đã xong` + (closed || !lead() ? '' : ' <small class="sk-was">Chốt xong thì tải được file gửi VM.</small>');
  $('vmActs').innerHTML = (own && !own.done && !closed ? b(`data-done="${esc(me)}"`, 'Xong', 1) : '') + (!lead() ? '' : closed ? b('data-act="file"', 'Tải file gửi VM', 1) + b('data-act="reopen"', 'Mở lại') : b('data-act="close"', 'Chốt danh sách', 1)) + b('data-act="history"', 'Lịch sử');
  $('vmPics').innerHTML = !list.length ? '<div class="empty">Chưa có ASIN nào trong danh sách.</div>' : `<div class="tablewrap"><table><thead><tr><th>PIC</th><th class="num">ASIN</th><th class="num">Chưa có ngày</th><th>Trạng thái</th></tr></thead><tbody>${list.map(p =>
    `<tr><td><b>${esc(picName(p.pic))}</b></td><td class="num">${p.skus.length}</td><td class="num">${p.nodate}</td><td><div class="sk-cell">${state(p)}${lead() && !p.done && !closed ? `<button class="btn small" type="button" data-done="${esc(p.pic)}">Báo xong thay</button>` : ''}<small class="sk-was">${note(p)}</small></div></td></tr>`).join('')}</tbody></table></div>`;
}
const text = v => v || '-';   // '-' = blank, in a filter
const inFilter = r => (!F.pic || r.pic === F.pic) && (!F.pl || text(r.pl) === F.pl) && (!F.lc || text(r.lifecycle) === F.lc) && (!F.why || r.reasons.includes(F.why))
  && (!F.q || [r.sku, r.asin, r.name].join(' ').toLowerCase().includes(F.q.trim().toLowerCase()))
  && matchGS({sku: r.sku, asin: r.asin, productName: r.name, mainPL: r.pl || 'Unclassified', subPL: r.subPl || 'Unclassified', pic: r.pic});   // blank = 'Unclassified' in the quick search, as in ROWS
function drawFilters(){
  const values = (f, of) => [...new Set((of || rows).map(r => text(r[f])))].sort((a, b) => (a === '-') - (b === '-') || a.localeCompare(b, 'vi'));
  const fill = (id, key, list, label) => { if(F[key] && !list.includes(F[key])) F[key] = '';
    $(id).innerHTML = '<option value="">Tất cả</option>' + list.map(v => `<option value="${esc(v)}"${v === F[key] ? ' selected' : ''}>${esc(label ? label(v) : v === '-' ? 'Chưa có' : v)}</option>`).join(''); };
  fill('vmPic', 'pic', values('pic'), picName);
  fill('vmPl', 'pl', values('pl', rows.filter(r => !F.pic || r.pic === F.pic)));
  fill('vmLc', 'lc', values('lifecycle'));
  fill('vmWhy', 'why', Object.keys(VL.REASON).filter(k => rows.some(r => r.reasons.includes(k))), k => VL.REASON[k]);
}
// the button of a row: what this person can do with it, or why nobody can
function action(r){
  const b = (op, label, pri) => `<button class="btn small${pri ? ' primary' : ''}" type="button" data-op="${op}" data-sku="${esc(r.sku)}" aria-label="${label} ${esc(r.sku)}">${label}</button>`;
  if(r.group === 'noasin' || (r.group === 'out' && r.why !== 'spt' && !r.asin)) return '<i>Thiếu ASIN</i>';
  if(r.why === 'spt') return '<i>Không thêm được</i>';
  return !can(r) ? '' : r.group === 'list' ? b('remove', 'Bớt') : r.group === 'removed' ? b('back', 'Lấy lại', 1) : b('add', '+ Thêm', 1);
}
function dates(r){
  const t = r.start && `${dm(r.start)} – ${dm(r.end)}`;
  return (r.group === 'list' && can(r) ? `<button class="btn small" type="button" data-dates="${esc(r.sku)}" aria-label="Chọn ngày ${esc(r.sku)}">${t || 'Chọn ngày'}</button>` : t || '—') + (r.start && r.start < today() ? ' <small class="sk-was">Đã qua</small>' : '');
}
let shown = [];   // the rows of the table
function drawTable(){
  const closed = isClosed(), hit = rows.filter(inFilter), n = {list: 0, removed: 0, out: 0, noasin: 0}; hit.forEach(r => { n[r.group]++; });
  const editor = lead() || !!mine(), wrap = $('vmTable').querySelector('.tablewrap'), was = wrap && [$('vmTable').dataset.of, wrap.scrollTop, wrap.scrollLeft], of = [month, closed, group, sort.key, sort.dir].join();
  if(closed) group = 'list';
  $('vmGroups').innerHTML = (closed ? ['list'] : Object.keys(GROUPS)).map(g => `<button class="cv-btn${g === group ? ' active' : ''}" type="button" data-g="${g}" aria-pressed="${g === group}">${closed ? 'Đã chốt' : GROUPS[g]} · ${n[g]}</button>`).join('')
    + (editor && !closed && group === 'list' ? '<button class="btn small primary" type="button" data-find>+ Thêm ASIN</button>' : '');
  const cols = COLS.filter(c => c[1] || (editor && !closed)), col = COLS.find(c => c[0] === sort.key), by = col[4] || (r => r[sort.key]);
  shown = hit.filter(r => r.group === group).sort((a, b) => { const x = by(a), y = by(b); return sort.dir * (col[2] ? (x === y ? 0 : x - y) : String(x).localeCompare(String(y), 'vi')) || (a.sku < b.sku ? -1 : 1); });
  const pickable = group === 'list' ? shown.filter(can) : [];
  [...picked].forEach(k => { if(!pickable.some(r => r.sku === k)) picked.delete(k); });   // only what is on screen can be chosen
  const head = ([k, label, num]) => !k ? '<th></th>' : `<th${num ? ' class="num"' : ''} aria-sort="${sort.key === k ? sort.dir > 0 ? 'ascending' : 'descending' : 'none'}">${k === 'sku' && pickable.length ? '<input type="checkbox" id="vmAll" aria-label="Chọn tất cả"> ' : ''}<button type="button" class="sk-sort" data-sort="${k}">${label}${sort.key === k ? sort.dir > 0 ? ' ▲' : ' ▼' : ''}</button></th>`;
  $('vmTable').innerHTML = shown.length ? `<div class="tablewrap sk-wrap"><table><thead><tr>${cols.map(head).join('')}</tr></thead>
    <tbody>${shown.map(r => `<tr data-row="${esc(r.sku)}">${cols.map(([k, , num, cell]) => `<td${num ? ' class="num"' : k === 'name' ? ` class="name-cell" title="${esc(r.name)}"` : ''}>${cell(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : `<div class="empty">Không có SKU nào${rows.some(r => r.group === group) ? ' khớp bộ lọc' : ' ở phần này'}.</div>`;
  $('vmTable').dataset.of = of;
  $('vmHint').textContent = closed ? HINT.closed : group === 'list' && pickable.length ? '' : HINT[group];   // the bar below has the hint then
  const now = $('vmTable').querySelector('.tablewrap');
  if(was && now && was[0] === of){ now.scrollTop = was[1]; now.scrollLeft = was[2]; }   // the same table after a save: stay where the reader was
  drawBar(pickable.length);
}
function drawBar(pickable){
  const n = picked.size, all = $('vmAll'), bar = $('vmBar');
  if(all && pickable !== undefined) all.dataset.n = pickable;
  if(all){ all.checked = n > 0 && n === +all.dataset.n; all.indeterminate = n > 0 && !all.checked; }
  bar.className = 'sk-bar vm-bar' + (n ? ' on' : '');
  bar.innerHTML = n ? `<b>Đã chọn ${n} ASIN</b><button class="btn small primary" type="button" data-bar="dates">Chọn ngày, event</button>${isClosed() ? '' : '<button class="btn small" type="button" data-bar="remove">Bớt khỏi danh sách</button>'}<button class="btn small" type="button" data-bar="none">Bỏ chọn</button>`
    : $('vmAll') && !isClosed() ? `<span class="hint">${HINT.pick}</span>` : '';
}

// ---------------- dialogs ----------------
// buttons: [label, handler, primary or 'left']; the message line is .dpw-msg
function dialog(title, body, buttons){
  const d = document.createElement('dialog');
  d.className = 'dpw-box sk-dlg'; d.setAttribute('aria-label', title);
  d.innerHTML = `<h3>${esc(title)}</h3>${body}<div class="dpw-msg" role="status"></div><div class="dpw-act"></div>`;
  buttons.forEach(([label, fn, kind]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = kind === 'left' ? 'sk-del' : kind ? 'pri' : ''; b.onclick = () => fn(d); d.querySelector('.dpw-act').appendChild(b); });
  d.oncancel = e => { if(busy) e.preventDefault(); };
  d.onclose = () => d.remove();
  document.body.appendChild(d); d.showModal();
  return d;
}
const close = d => d.close();
const dlgSay = (d, msg) => { const m = d.querySelector('.dpw-msg'); m.className = 'dpw-msg bad'; m.textContent = msg; };
// A dialog that asks before a save. The button opens a moment later and "Quay lại" has the focus: the second click of a double click must not confirm
function ask(title, body, label, name, args, done){
  const d = dialog(title, body, [['Quay lại', close], [label, async x => {
    if(busy) return;
    x.querySelectorAll('button').forEach(b => { b.disabled = true; });
    const bad = await save(name, args);
    x.close();
    if(bad) say(bad.message); else toast(done);
  }, true]]);
  const ok = d.querySelector('.pri'); ok.disabled = true; setTimeout(() => { if(!busy) ok.disabled = false; }, 600);
  d.querySelector('.dpw-act button').focus();
}
// The dates and the event of one or several ASINs. What the reader leaves as it was is not sent, so ASINs with different dates or events keep them
function openDates(list){
  const m = month, day = today(), last = VL.addMonths(m, 1), end = new Date(Date.parse(last) - 864e5).toISOString().slice(0, 10), one = list[0], many = list.length > 1;
  const same = list.every(r => r.start === one.start && r.end === one.end), sameEvent = list.every(r => r.event === one.event), KEEP = 'keep';
  const was = {from: same ? one.start : '', to: same ? one.end : '', event: sameEvent ? String(one.event || '') : KEEP};
  // event: undefined = as it is, null = none; from '' = the dates as they are, null = none
  const send = async (d, event, from, to) => {
    if(busy) return;
    const items = list.map(r => ({sku: r.sku, rev: r.rev, ...(event === undefined ? {} : {event})}));
    const bad = await save('save_vm_items', {p_month: m, p_op: event === undefined ? 'dates' : 'event', p_items: items, p_start: from || null, p_end: to || null});
    if(bad && bad.code === '22023') return dlgSay(d, bad.message);
    d.close();
    if(bad) say(bad.message); else { picked.clear(); drawTable();
      const gone = list.filter(r => !listed().some(x => x.sku === r.sku)).map(r => r.sku);   // the dates or the event were all that kept them on the list
      if(gone.length) say(`${gone.join(', ')} không còn đạt luật và không còn ngày chạy hay event, nên đã rời danh sách. Vẫn muốn hỏi VM thì thêm lại ở phần Không được gợi ý.`);
      const what = [event !== undefined && 'event', from !== '' && 'ngày'].filter(Boolean).join(' và ');
      toast(from === null ? `Đã xóa ngày của ${list.length} ASIN` : `Đã lưu ${what} cho ${list.length} ASIN`); }
  };
  const submit = x => {
    const [from, to, event] = ['vmFrom', 'vmTo', 'vmEvent'].map(k => $(k).value), dated = from !== was.from || to !== was.to, other = event !== was.event;
    if(!dated && !other) return from ? close(x) : dlgSay(x, 'Chưa chọn event hay ngày chạy.');
    const bad = !dated ? '' : !from && !to ? 'Muốn bỏ ngày chạy thì bấm Xóa ngày.' : VL.badDates(m, today(), from, to);
    if(bad) dlgSay(x, bad); else send(x, other ? (event ? +event : null) : undefined, dated ? from : '', dated ? to : '');
  };
  const d = dialog(many ? `Ngày chạy và event cho ${list.length} ASIN` : `Ngày chạy và event cho ${one.sku}`, `<p>${many ? list.map(r => esc(r.sku)).join(', ') : esc(one.name)}</p>
    <div class="sk-form">${EP.fields(detail.events, was.event, 'vmEvent', 'vmSlot', [...(sameEvent ? [] : [[KEEP, 'Giữ event đang có']]), ['', 'Không có']])}
      <label class="dp-l">Ngày bắt đầu<input type="date" id="vmFrom" name="from" min="${m > day ? m : day}" max="${end}" value="${was.from}"></label>
      <label>Ngày kết thúc<input type="date" id="vmTo" name="to" min="${m > day ? m : day}" value="${was.to}"></label></div>
    <p>${same ? '' : 'Các ASIN đang có ngày khác nhau, để trống thì giữ nguyên. '}Ngày bắt đầu nằm trong tháng ${my(m)}, theo giờ US Pacific. Ngày kết thúc được sang tháng sau.</p>`,
    [...(list.some(r => r.start) ? [['Xóa ngày', x => send(x, undefined, null, null), 'left']] : []), ['Hủy', close], ['Lưu', submit, true]]);
  const events = detail.events, pick = EP.bind($('vmEvent'), $('vmSlot'), $('vmFrom'), $('vmTo'), () => events);
  d.oninput = e => { pick(e.target); dlgSay(d, ''); const from = $('vmFrom').value; if(from) $('vmTo').min = from; };
}
// add, remove, back: `list` = the rows
async function change(op, list){
  if(busy || !list.length) return;
  const as = op === 'back' ? list[0].back : op, bad = await save('save_vm_items', {p_month: month, p_op: as, p_items: list.map(r => ({sku: r.sku, rev: r.rev}))});
  if(bad) return say(bad.message);
  picked.clear(); drawTable();
  const what = list.length > 1 ? `${list.length} ASIN` : list[0].sku;
  toast(op === 'remove' ? `Đã bớt ${what}, lấy lại được ở phần Đã bớt` : `Đã đưa ${what} vào danh sách`);
  const b = $('vmGroups').querySelector('.active'); if(b) b.focus({preventScroll: true});   // the button that was pressed is gone
}
async function reportDone(pic){
  if(busy) return;
  const p = VL.progress(rows, detail.done).find(x => x.pic === pic), bad = p && await save('mark_vm_done', {p_month: month, p_pic: pic, p_skus: p.skus});
  if(bad) say(bad.message); else toast(`Đã báo xong: ${picName(pic)}`);
}
// The leader closes the numbers of this moment: everything is read again first, and the dialog says what that changed in the list
async function closeList(){
  if(busy) return;
  const m = month, seen = new Map(listed().map(r => [r.sku, r])), wait = dialog(`Chốt danh sách tháng ${my(m)}`, '<p>Đang lấy số mới nhất…</p>', [['Quay lại', close]]);
  await load();
  if(!wait.isConnected || month !== m) return;   // the leader went back
  wait.close();
  if(numsError || listsError || $('vmBody').hidden) return;   // the page says what could not be read, and that it cannot be closed
  if(isClosed()) return say('Danh sách này vừa được chốt.');
  const now = listed(), had = new Set(now.map(r => r.sku));
  if(!now.length) return say('Danh sách trống, chưa chốt được.');
  const into = now.filter(r => !seen.has(r.sku)).map(r => esc(r.sku)), out = [...seen.keys()].filter(k => !had.has(k)).map(esc), pics = VL.progress(rows, detail.done).filter(p => !p.done).map(p => esc(picName(p.pic)));
  const nodate = now.filter(r => !r.start).length, noasin = rows.filter(r => r.group === 'noasin').length, other = now.filter(r => seen.has(r.sku) && seen.get(r.sku).asin !== r.asin).map(r => `${esc(r.sku)} (${esc(seen.get(r.sku).asin)} → ${esc(r.asin)})`), moved = into.length || out.length || other.length;
  const line = r => ({sku: r.sku, asin: r.asin, name: r.name, pic: r.pic, why: r.why, y4a: r.y4a, amz: r.amz, inc: r.inc, ams: r.ams, moc: r.moc, after: r.after});
  ask(`Chốt danh sách tháng ${my(m)}?`, (moved ? notice(`<span>Danh sách vừa đổi so với lúc bạn xem.${into.length ? `<br>Mới vào: <b>${into.join(', ')}</b>` : ''}${out.length ? `<br>Vừa rời: <b>${out.join(', ')}</b>` : ''}${other.length ? `<br>Đổi mã ASIN: <b>${other.join(', ')}</b>` : ''}</span>`) : '')
    + (pics.length ? notice(`<span>PIC chưa báo xong: <b>${pics.join(', ')}</b>. Vẫn chốt được.</span>`) : '')
    + `<p><b>${now.length} ASIN</b> của mọi PIC sẽ vào file gửi VM${nodate ? `, trong đó ${nodate} ASIN chưa có ngày` : ''}.${noasin ? ` ${noasin} SKU thiếu ASIN không vào danh sách.` : ''}</p><p>Chốt rồi thì không thêm hay bớt ASIN được nữa.</p>`,
    moved ? `Đã xem, chốt ${now.length} ASIN` : `Chốt ${now.length} ASIN`, 'close_vm_list', {p_month: m, p_rev: listOf(m).rev, p_lines: now.map(line)}, `Đã chốt danh sách tháng ${my(m)}`);
}
// the list as the database has it closed now, not the one on screen: somebody may have reopened it
async function downloadFile(){
  if(busy) return;
  const m = month;
  busy = true; lock(); say('');
  let problem = '';
  try {
    const XLSX = await ttXLSX(), r = await readList(m), l = r.lists.find(x => x.month === m);
    if(l.status !== 'closed') problem = 'Danh sách vừa được mở lại nên chưa tải được file. Chốt xong rồi tải.';
    else XLSX.writeFile(VL.vmFile(XLSX, VL.closed(r.detail.lines, r.detail.items)), `Yes4All_VM_deal_${m.slice(0, 7)}.xlsx`);
  } catch(e){ console.error(e); problem = 'Chưa tải được file: ' + ((e && e.message) || e); }
  busy = false;
  if(problem) await refreshList(); else lock();
  say(problem);
}
const reopen = () => ask(`Mở lại danh sách tháng ${my(month)}?`, '<p>Danh sách trở về trạng thái đang mở, PIC thêm và bớt được. ASIN đã thêm, đã bớt, ngày chạy, event và trạng thái xong giữ nguyên.</p><p>Bản đã chốt vẫn xem được trong Lịch sử. File đã tải trước đó có thể không còn đúng.</p>',
  'Mở lại', 'reopen_vm_list', {p_month: month}, `Đã mở lại danh sách tháng ${my(month)}`);
async function openHistory(){
  const m = month, d = dialog(`Lịch sử danh sách tháng ${my(m)}`, '<div class="vm-hist">Đang tải…</div>', [['Đóng', close]]), box = d.querySelector('.vm-hist');
  const state = v => v && v.removed ? 'đã bớt' : v && v.added ? 'PIC thêm' : 'theo luật', days = v => v && v.start ? `${dm(v.start)} – ${dm(v.end)}` : 'chưa có ngày', event = v => v && v.event ? esc(v.event) : 'không có event', n = v => v && v.skus ? `${v.skus.length} ASIN${v.changed ? ', đã đổi' : ''}` : 'chưa xong';
  const TEXT = {open: () => 'Mở danh sách', add: c => `Thêm <b>${esc(c.sku)}</b>: ${state(c.old_value)} → ${state(c.new_value)}`, remove: c => `Bớt <b>${esc(c.sku)}</b>: ${state(c.old_value)} → ${state(c.new_value)}`, restore: c => `Lấy lại <b>${esc(c.sku)}</b>: ${state(c.old_value)} → ${state(c.new_value)}`,
    dates: c => { const [a, b] = [c.old_value, c.new_value], ev = event(a) !== event(b), day = days(a) !== days(b) || !ev;   // one entry for both
      return [day && `Ngày chạy <b>${esc(c.sku)}</b>: ${days(a)} → ${days(b)}`, ev && `Event <b>${esc(c.sku)}</b>: ${event(a)} → ${event(b)}`].filter(Boolean).join('<br>'); }, done: c => `Báo xong <b>${esc(picName(c.pic))}</b>: ${n(c.old_value)} → ${n(c.new_value)}`,
    close: c => `Chốt lần ${+c.new_value.close_no}: ${+c.new_value.count} ASIN <span class="sk-was"><button type="button" data-no="${+c.new_value.close_no}">Xem ASIN</button></span>`, reopen: c => `Mở lại danh sách đã chốt lần ${+c.old_value.close_no}`};
  try {
    const read = () => sb.from('vm_list_changes').select('id,changed_at,action,sku,pic,old_value,new_value,changed_by_name').eq('month', m).order('id', {ascending: false}).limit(HISTORY);
    // the closings always, however many dates were changed since
    const [last, main] = await Promise.all([read(), read().in('action', ['open', 'close', 'reopen'])]);
    if(last.error || main.error) throw last.error || main.error;
    const cut = last.data.length === HISTORY, data = [...last.data, ...main.data.filter(c => cut && c.id < last.data[HISTORY - 1].id)];
    box.innerHTML = `<div class="tablewrap"><table><thead><tr><th>Lúc</th><th>Ai</th><th>Việc</th></tr></thead><tbody>${data.map(c => `<tr><td>${clock(c.changed_at)}</td><td>${esc(c.changed_by_name || '—')}</td><td class="sk-why">${TEXT[c.action](c)}</td></tr>`).join('')}</tbody></table></div>${cut ? `<p>${HISTORY} thay đổi mới nhất, và mọi lần mở, chốt, mở lại.</p>` : ''}`;
  } catch(e){ console.error(e); box.innerHTML = notice('Không tải được lịch sử: ' + reason(e)); }
  box.onclick = async e => { const b = e.target.closest('[data-no]'); if(!b) return;
    b.disabled = true;
    try { b.parentElement.innerHTML = (await readLines(m, +b.dataset.no)).map(l => `${esc(l.asin)} · ${esc(l.sku)} · ${esc(l.product_name)}`).join('<br>'); } catch(x){ console.error(x); b.disabled = false; b.textContent = 'Chưa tải được, thử lại'; } };
}
async function openList(){
  const m = month;
  if(busy || !confirm(`Mở danh sách VM tháng ${my(m)}? Mỗi tháng chỉ có một danh sách.`)) return;
  busy = true; draw();
  const bad = await save('open_vm_list', {p_month: m});
  if(bad) say(bad.message); else toast(`Đã mở danh sách tháng ${my(m)}`);
}
function build(page){
  const fld = (id, label) => `<div class="fld"><label for="${id}">${label}</label><select id="${id}"></select></div>`;
  page.innerHTML = `<div class="filterbar">${fld('vmMonth', 'Tháng')}${fld('vmPic', 'PIC')}${fld('vmPl', 'Main PL')}${fld('vmLc', 'Lifecycle')}${fld('vmWhy', 'Lý do')}
      <div class="fld"><label for="vmQ">Tìm SKU</label><input type="text" id="vmQ" placeholder="SKU, ASIN hoặc tên" autocomplete="off"></div>
      <div class="fld"><label>&nbsp;</label><button class="btn small" id="vmReload" type="button">↻ Tải lại</button></div></div>
    <div class="btr-src" id="vmInfo"></div>
    <div id="vmSay" role="alert"></div>
    <div id="vmState" role="status"></div>
    <div class="card vm-top" id="vmTop" hidden><div id="vmSum"></div><div class="sk-tools" id="vmActs"></div></div>
    <div class="card" id="vmBody" hidden><div class="sk-head"><div><h3>ASIN hỏi VM ${window.tipI ? tipI(RULES) : ''}</h3><div class="hint" id="vmHint"></div></div><div class="cv-toggle" id="vmGroups" role="group" aria-label="Phần của danh sách"></div></div>
      <div id="vmBar"></div><div id="vmTable"></div></div>
    <div class="card" id="vmProg" hidden><div class="sk-head"><h3>Tiến độ từng PIC</h3></div><div id="vmPics"></div></div>`;
  $('vmMonth').onchange = e => { month = e.target.value; detail = null; picked.clear(); say(''); draw(); refreshList(); };
  [['vmPic', 'pic'], ['vmPl', 'pl'], ['vmLc', 'lc'], ['vmWhy', 'why']].forEach(([id, k]) => { $(id).onchange = e => { F[k] = e.target.value; if(rows.length){ drawFilters(); drawTable(); } }; });
  $('vmQ').oninput = e => { F.q = e.target.value; if(rows.length) drawTable(); };
  $('vmReload').onclick = () => { if(!busy) load(); };
  $('vmState').onclick = e => { if(e.target.closest('#vmOpen')) openList(); };
  $('vmTop').onclick = $('vmProg').onclick = e => { const b = e.target.closest('[data-act],[data-done]'); if(!b) return;
    if(b.dataset.done) reportDone(b.dataset.done); else ({close: closeList, file: downloadFile, reopen, history: openHistory})[b.dataset.act](); };
  $('vmGroups').onclick = e => { const b = e.target.closest('[data-g],[data-find]'); if(!b) return;
    group = b.dataset.g || 'out'; picked.clear();
    if(b.dataset.g) drawTable(); else { F.why = F.lc = ''; drawFilters(); drawTable(); }   // "+ Thêm ASIN": to the SKUs that can be added, ready to search
    if(b.dataset.g) $('vmGroups').querySelector('.active').focus(); else $('vmQ').focus(); };
  $('vmBar').onclick = e => { const b = e.target.closest('[data-bar]'); if(!b) return; const list = shown.filter(r => picked.has(r.sku));
    if(b.dataset.bar === 'dates') openDates(list); else if(b.dataset.bar === 'remove') change('remove', list); else { picked.clear(); drawTable(); } };
  $('vmTable').onchange = e => { const k = e.target.dataset.pick, boxes = () => $('vmTable').querySelectorAll('[data-pick]');
    if(k) picked[e.target.checked ? 'add' : 'delete'](k); else if(e.target.id === 'vmAll') boxes().forEach(x => { x.checked = e.target.checked; picked[x.checked ? 'add' : 'delete'](x.dataset.pick); }); else return;
    drawBar(); };
  $('vmTable').onclick = e => { const b = e.target.closest('[data-sort],[data-op],[data-dates]'); if(!b) return;
    const row = k => shown.filter(r => r.sku === k);
    if(b.dataset.op) return change(b.dataset.op, row(b.dataset.sku));
    if(b.dataset.dates) return openDates(row(b.dataset.dates));
    const k = b.dataset.sort; sort.dir = sort.key === k ? -sort.dir : COLS.find(c => c[0] === k)[2] ? -1 : 1; sort.key = k; drawTable(); $('vmTable').querySelector(`[data-sort="${k}"]`).focus(); };
}
const RULES = 'MOC = tồn bán được (Y4A + AMZ) ÷ AMS 3M, cùng cách tính với Inventory Tracking.<br>• <b>MOC trên 3</b>: gợi ý.<br>• <b>Hàng sắp về</b>: MOC từ 3 trở xuống, nhưng vượt 3 khi cộng các lô có ETA trước ngày deal. Lô đã quá ETA mà chưa về thì không cộng.<br>• <b>3 tháng không có số bán</b>: gợi ý khi còn từ 20 unit trở lên (Y4A + AMZ, không tính hàng sắp về).<br>• <b>PIC thêm</b>: thêm bằng tay. <b>Không còn đạt luật</b>: đã chọn ngày hoặc event nên vẫn ở danh sách dù số đã đổi.<br>SKU Withdrawal và Inactived theo cùng luật. Kênh SPT không tham gia.';
// again = the page is open already and only the quick search of the top bar changed
function render(again){
  if(!$('vmBody')) build($('view-vm'));
  if(again){ if(rows.length) drawTable(); }
  else if(!busy) load();
}
window.VMD = {render};
})();
