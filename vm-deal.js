// VM deal page (window.VMD): the leader opens a month's list, the page suggests the ASINs to ask the VM for, with the reason.
// The rules are in vm-list.js (VmList), the numbers come from inventory.js (INV.fresh), the lists from supabase_vm_list.sql.
// Loaded by v2.js the first time the tab opens; it reads the numbers again every time the tab opens.
(function(){
'use strict';
const {esc, toast, missingSchema, matchGS} = V2.h, VL = window.VmList;
const $ = id => document.getElementById(id);
const my = m => m.slice(5, 7) + '/' + m.slice(0, 4), dmy = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '—';
const int = v => Math.round(v).toLocaleString('en-US');
const GROUPS = {list: 'Gợi ý', noasin: 'Thiếu ASIN', out: 'Không được gợi ý'};
const HINT = {list: 'SKU nên hỏi VM trong tháng này. Danh sách tính lại theo số mới nhất mỗi lần mở trang.',
  noasin: 'SKU đạt luật nhưng chưa có ASIN, nên chưa vào danh sách. Bổ sung ASIN ở trang Chỉnh SKU.',
  out: 'SKU không đạt luật và SKU kênh SPT, để kiểm tra lại khi cần.'};
const badge = {over: 'amber', coming: 'amber', nosales: 'red'};
// key, header, number?, cell, what it sorts by (the cell's field when left out)
const COLS = [['sku', 'SKU', 0, r => `<b>${esc(r.sku)}</b>`], ['asin', 'ASIN', 0, r => esc(r.asin) || '—'], ['name', 'Tên sản phẩm', 0, r => esc(r.name)],
  ['why', 'Lý do', 0, r => badge[r.why] ? `<span class="badge ${badge[r.why]}">${VL.REASON[r.why]}</span>` : VL.REASON[r.why], r => VL.REASON[r.why]],
  ['moc', 'MOC 3M', 1, r => cover(r.moc), r => sortCover(r, 'moc')], ['after', 'MOC sau khi cộng', 1, r => cover(r.after), r => sortCover(r, 'after')],
  ['inc', 'Hàng về trước ngày deal', 1, r => int(r.inc)], ['ams', 'AMS 3M', 1, r => r.ams.toFixed(1)], ['y4a', 'Tồn Y4A', 1, r => int(r.y4a)], ['amz', 'Tồn AMZ', 1, r => int(r.amz)],
  ['pic', 'PIC', 0, r => esc(r.pic)], ['pl', 'Main PL', 0, r => esc(r.pl) || '—'], ['lifecycle', 'Lifecycle', 0, r => esc(r.lifecycle) || '—'], ['channel', 'Kênh', 0, r => esc(r.channel) || '—']];
const cover = v => v === null ? '—' : v.toFixed(2);
const sortCover = (r, k) => r[k] === null ? (r.tot > 0 ? Infinity : -1) : r[k];   // stock without sales lasts for ever

let lists = null, listsError = '', nums = null, numsError = '', rows = [], month = null, start = '', run = 0, opening = false;
const F = {pic: null, pl: '', lc: '', why: '', q: ''}, sort = {key: 'moc', dir: -1};   // pic null = not chosen yet
let group = 'list';

const thisMonth = () => VL.today(new Date()).slice(0, 8) + '01';
const listOf = m => (lists || []).find(l => l.month === m);
const notice = html => `<div class="notice">${html}</div>`;
const reason = e => esc(String((e && e.message) || e).replace(/\.?$/, '.'));

// ---------------- data ----------------
async function loadLists(){
  const {data, error} = await sb.from('vm_lists').select('month,status,opened_at,opened_by_name').order('month');
  if(error) throw error;
  lists = data;
}
async function loadNumbers(){
  const skus = await fetchAllRows(o => sb.from('skus').select('sku,asin,product_name,main_pl,sub_pl,pic,lifecycle,channel', o).order('sku')).catch(e => { throw Object.assign(new Error(e.message || e), {what: 'danh sách SKU'}); });
  // every SKU, also those the other tabs hide
  return {skus, ...await INV.fresh(skus.map(s => s.sku), skus.filter(s => !isInactiveSku(s)).map(s => s.sku))};
}
async function load(){
  const me = ++run;
  $('vmReload').disabled = true; nums = null; numsError = ''; listsError = ''; draw();
  const [l, n] = await Promise.allSettled([loadLists(), loadNumbers()]);
  if(me !== run) return;   // a newer load is on its way
  $('vmReload').disabled = false;
  if(l.status === 'rejected'){ console.error(l.reason); lists = null;
    listsError = missingSchema(l.reason) ? 'Chưa có bảng: chạy <b>supabase_vm_list.sql</b> trong SQL Editor.' : 'Không tải được các danh sách đã mở: ' + reason(l.reason) + ' Bấm Tải lại để thử lại.'; }
  if(n.status === 'rejected'){ console.error(n.reason); numsError = `Không tải được ${n.reason.what || 'số liệu'}, nên trang chưa gợi ý SKU nào: ${reason(n.reason)} Bấm Tải lại để thử lại.`; }
  else { nums = n.value;
    // a PIC opens the tab on their own SKUs
    if(F.pic === null){ const mine = window.ttMyPic ? ttMyPic() : ''; F.pic = mine && nums.skus.some(s => s.pic === mine) ? mine : ''; } }
  // the latest list still ahead, else next month: the one to open
  if(!month) month = [...(lists || [])].reverse().map(x => x.month).find(m => m >= thisMonth()) || VL.addMonths(thisMonth(), 1);
  draw();
}

// ---------------- page ----------------
function monthOptions(){
  const now = thisMonth(), all = new Set((lists || []).map(l => l.month));
  for(let i = -1; i <= 12; i++) all.add(VL.addMonths(now, i));
  if(month) all.add(month);
  return [...all].sort().map(m => `<option value="${m}"${m === month ? ' selected' : ''}>${my(m)}${listOf(m) ? ' · đã mở' : ''}</option>`).join('');
}
function draw(){
  if(month) $('vmMonth').innerHTML = monthOptions();
  $('vmMonth').disabled = !month || opening;
  const l = month && listOf(month), box = html => { $('vmBody').hidden = true; $('vmState').innerHTML = html; };
  rows = [];
  $('vmInfo').innerHTML = '';
  if(listsError) return box(notice(listsError));
  if(!month || !lists) return box('<div class="empty">Đang tải danh sách, tồn kho, hàng về và số bán…</div>');
  if(!l) return box(month < thisMonth() ? notice(`Tháng ${my(month)} đã qua, không mở được danh sách.`)
    : `<div class="empty"><p>Tháng ${my(month)} chưa mở danh sách VM.</p>${window.ttIsLead && ttIsLead() ? `<button class="btn primary" type="button" id="vmOpen"${opening ? ' disabled' : ''}>${opening ? 'Đang mở…' : `Mở danh sách tháng ${my(month)}`}</button>` : 'Leader hoặc manager mở danh sách ở trang này.'}</div>`);
  start = VL.startDay(month, VL.today(new Date()));
  const at = new Date(l.opened_at);
  const info = [`Danh sách tháng <b>${my(month)}</b>: <b>đang mở</b>${l.opened_by_name ? `, ${esc(l.opened_by_name)} mở` : ''} ngày ${String(at.getDate()).padStart(2, '0')}/${String(at.getMonth() + 1).padStart(2, '0')}`,
    `Ngày tạm: <b>${dmy(start)}</b> (chưa ASIN nào chọn ngày, hàng về tính tới trước ngày này)`];
  if(nums){
    const last = (a, f) => a.map(r => r[f]).filter(Boolean).sort().pop();
    info.push(`Tồn kho tới: <b>Y4A ${dmy(last(nums.sell, 'y4a_as_of'))} · AMZ ${dmy(last(nums.asin, 'log_date') || last(nums.sell, 'amz_as_of'))}</b>`, `File hàng về: <b>${dmy(last(nums.inc, 'log_date'))}</b>`, `Số bán tới: <b>${dmy(nums.max)}</b>`);
  }
  $('vmInfo').innerHTML = info.map(x => `<span>${x}</span>`).join('');
  if(numsError) return box(notice(numsError));
  if(!nums) return box('<div class="empty">Đang tải tồn kho, hàng về và số bán…</div>');
  try { rows = VL.build(nums.skus, nums, start, INV); } catch(e){ console.error(e); return box(notice('Chưa tính được gợi ý: ' + reason(e))); }
  $('vmState').innerHTML = ''; $('vmBody').hidden = false;
  drawFilters(); drawTable();
}
const text = v => v || '-';   // '-' = blank, in a filter
const inFilter = (r, skip) => (skip === 'pic' || !F.pic || r.pic === F.pic) && (skip === 'pl' || !F.pl || text(r.pl) === F.pl) && (!F.lc || text(r.lifecycle) === F.lc) && (!F.why || r.why === F.why)
  && (!F.q || [r.sku, r.asin, r.name].join(' ').toLowerCase().includes(F.q.trim().toLowerCase()))
  && matchGS({sku: r.sku, asin: r.asin, productName: r.name, mainPL: r.pl || 'Unclassified', subPL: r.subPl || 'Unclassified', pic: r.pic});   // blank = 'Unclassified' in the quick search, as in ROWS
function drawFilters(){
  const values = (f, of) => [...new Set((of || rows).map(r => text(r[f])))].sort((a, b) => (a === '-') - (b === '-') || a.localeCompare(b, 'vi'));
  const fill = (id, key, list, label) => { if(F[key] && !list.includes(F[key])) F[key] = '';
    $(id).innerHTML = '<option value="">Tất cả</option>' + list.map(v => `<option value="${esc(v)}"${v === F[key] ? ' selected' : ''}>${esc(label ? label(v) : v === '-' ? 'Chưa có' : v)}</option>`).join(''); };
  fill('vmPic', 'pic', values('pic'));
  fill('vmPl', 'pl', values('pl', rows.filter(r => !F.pic || r.pic === F.pic)));
  fill('vmLc', 'lc', values('lifecycle'));
  fill('vmWhy', 'why', Object.keys(VL.REASON).filter(k => rows.some(r => r.why === k)), k => VL.REASON[k]);
}
function drawTable(){
  const hit = rows.filter(r => inFilter(r)), n = {list: 0, noasin: 0, out: 0}; hit.forEach(r => { n[r.group]++; });
  $('vmGroups').innerHTML = Object.keys(GROUPS).map(g => `<button class="cv-btn${g === group ? ' active' : ''}" type="button" data-g="${g}" aria-pressed="${g === group}">${GROUPS[g]} · ${n[g]}</button>`).join('');
  $('vmHint').textContent = HINT[group];
  const col = COLS.find(c => c[0] === sort.key), by = col[4] || (r => r[sort.key]);
  const show = hit.filter(r => r.group === group).sort((a, b) => { const x = by(a), y = by(b); return sort.dir * (col[2] ? (x === y ? 0 : x - y) : String(x).localeCompare(String(y), 'vi')) || (a.sku < b.sku ? -1 : 1); });
  $('vmTable').innerHTML = show.length ? `<div class="tablewrap sk-wrap"><table><thead><tr>${COLS.map(([k, label, num]) => `<th${num ? ' class="num"' : ''} aria-sort="${sort.key === k ? sort.dir > 0 ? 'ascending' : 'descending' : 'none'}"><button type="button" class="sk-sort" data-sort="${k}">${label}${sort.key === k ? sort.dir > 0 ? ' ▲' : ' ▼' : ''}</button></th>`).join('')}</tr></thead>
    <tbody>${show.map(r => `<tr data-sku="${esc(r.sku)}">${COLS.map(([k, , num, cell]) => `<td${num ? ' class="num"' : k === 'name' ? ` class="name-cell" title="${esc(r.name)}"` : ''}>${cell(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : `<div class="empty">Không có SKU nào${rows.some(r => r.group === group) ? ' khớp bộ lọc' : ' ở phần này'}.</div>`;
}
async function openList(){
  const m = month;
  if(opening || !confirm(`Mở danh sách VM tháng ${my(m)}? Mỗi tháng chỉ có một danh sách.`)) return;
  opening = true; draw();
  let error;
  try { ({error} = await sb.rpc('open_vm_list', {p_month: m})); } catch(e){ error = e; }
  // whatever the answer, the lists are read again: somebody else may have opened the month, or the answer got lost
  try { await loadLists(); } catch(e){ console.error(e); if(!error) error = e; }
  opening = false; draw();
  if(!error) toast(`Đã mở danh sách tháng ${my(m)}`);
  else { console.error(error); $('vmState').insertAdjacentHTML('afterbegin', notice(`${listOf(m) ? '' : 'Chưa mở được danh sách. '}${reason(error)}`)); }
}
function build(page){
  const fld = (id, label) => `<div class="fld"><label for="${id}">${label}</label><select id="${id}"></select></div>`;
  page.innerHTML = `<div class="filterbar">${fld('vmMonth', 'Tháng')}${fld('vmPic', 'PIC')}${fld('vmPl', 'Main PL')}${fld('vmLc', 'Lifecycle')}${fld('vmWhy', 'Lý do')}
      <div class="fld"><label for="vmQ">Tìm SKU</label><input type="text" id="vmQ" placeholder="SKU, ASIN hoặc tên" autocomplete="off"></div>
      <div class="fld"><label>&nbsp;</label><button class="btn small" id="vmReload" type="button">↻ Tải lại</button></div></div>
    <div class="btr-src" id="vmInfo"></div>
    <div id="vmState" role="status"></div>
    <div class="card" id="vmBody" hidden><div class="sk-head"><div><h3>ASIN hỏi VM ${window.tipI ? tipI(RULES) : ''}</h3><div class="hint" id="vmHint"></div></div><div class="cv-toggle" id="vmGroups" role="group" aria-label="Phần của danh sách"></div></div>
      <div id="vmTable"></div></div>`;
  $('vmMonth').onchange = e => { month = e.target.value; draw(); };
  [['vmPic', 'pic'], ['vmPl', 'pl'], ['vmLc', 'lc'], ['vmWhy', 'why']].forEach(([id, k]) => { $(id).onchange = e => { F[k] = e.target.value; if(rows.length){ drawFilters(); drawTable(); } }; });
  $('vmQ').oninput = e => { F.q = e.target.value; if(rows.length) drawTable(); };
  $('vmReload').onclick = load;
  $('vmState').onclick = e => { if(e.target.closest('#vmOpen')) openList(); };
  $('vmGroups').onclick = e => { const b = e.target.closest('[data-g]'); if(b){ group = b.dataset.g; drawTable(); $('vmGroups').querySelector('.active').focus(); } };
  $('vmTable').onclick = e => { const b = e.target.closest('[data-sort]'); if(!b) return; const k = b.dataset.sort;
    sort.dir = sort.key === k ? -sort.dir : COLS.find(c => c[0] === k)[2] ? -1 : 1; sort.key = k; drawTable(); $('vmTable').querySelector(`[data-sort="${k}"]`).focus(); };
}
const RULES = 'MOC = tồn bán được (Y4A + AMZ) ÷ AMS 3M, cùng cách tính với Inventory Tracking.<br>• <b>MOC trên 3</b>: gợi ý.<br>• <b>Hàng sắp về</b>: MOC từ 3 trở xuống, nhưng vượt 3 khi cộng các lô có ETA trước ngày deal. Lô đã quá ETA mà chưa về thì không cộng.<br>• <b>3 tháng không có số bán</b>: gợi ý khi còn từ 20 unit trở lên (Y4A + AMZ, không tính hàng sắp về).<br>SKU Withdrawal và Inactived theo cùng luật. Kênh SPT không tham gia.';
// again = the page is open already and only the quick search of the top bar changed
function render(again){
  if(!$('vmBody')) build($('view-vm'));
  if(again){ if(rows.length) drawTable(); }
  else if(!opening) load();
}
window.VMD = {render};
})();
