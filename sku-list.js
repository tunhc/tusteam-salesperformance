// SKU & PIC tab (window.SKUP): who owns a product line and the lifecycle of a SKU, changed in the tables, reviewed, then
// saved together. The PIC is chosen per Main PL and goes to every SKU of it; the lifecycle is chosen per SKU.
// Leader and manager change both; a PIC changes the lifecycle of their own SKUs and reads the rest.
// Reading and saving are one database function each (supabase_sku_edit.sql), which checks the role again.
// Loaded by v2.js the first time the tab opens.
(function(){
'use strict';
const {esc, toast} = V2.h;
const $ = id => document.getElementById(id);
const VIEWS = {
  pl: {tab: 'PIC theo Product Line', find: 'Tìm Product Line', ph: 'Tên PL, SKU hoặc ASIN', sort: 'pl', cols: [['pl', 'Main PL'], ['n', 'Số SKU'], ['', 'Lifecycle'], ['pic', 'PIC']],
    hint: 'Chọn PIC mới cho một Product Line thì mọi SKU trong line chuyển theo, kể cả SKU đang ẩn.'},
  sku: {tab: 'Lifecycle theo SKU', find: 'Tìm SKU', ph: 'SKU, ASIN hoặc tên', sort: 'sku', cols: [['sku', 'SKU'], ['name', 'Sản phẩm'], ['main_pl', 'Main PL'], ['pic', 'PIC'], ['lifecycle', 'Lifecycle']],
    hint: 'Chọn lifecycle mới ngay trong bảng, sửa nhiều SKU rồi lưu một lần.'}};
const SAVE_WAIT = 30e3;
let data = null, bySku = new Map(), lines = new Map(), run = 0, saving = false, view = 'sku';
// what is changed and not saved: Main PL → new PIC, SKU → new lifecycle. Only where it differs from the stored value
const edits = {pl: new Map(), sku: new Map()};
const F = {q: '', pic: null, lc: ''}, sort = {key: 'sku', dir: 1};   // pic null = not chosen yet

const lead = () => ttIsLead(), mine = () => ttMyPic();
const canLife = r => lead() || (!!mine() && r.pic === mine());
const plOf = r => r.main_pl || '';
const hides = (r, lifecycle) => isInactiveSku({sku: r.sku, lifecycle});
const shown = v => v ? esc(v) : '<i>trống</i>';
const nEdits = () => edits.pl.size + edits.sku.size;
const notice = html => `<div class="notice" role="alert"><span>${html}</span></div>`;
const reason = e => esc(String((e && e.message) || e).replace(/\.?$/, '.'));

// ---------------- data ----------------
// [value, how many], the most first
const countBy = (list, f) => { const n = new Map(); list.forEach(x => n.set(f(x), (n.get(f(x)) || 0) + 1)); return [...n].sort((a, b) => b[1] - a[1]); };
// The list as the database holds it now (never the rows cached at page load). An edit already stored is dropped.
async function load(){
  const r = ++run;
  const {data: d, error} = await sb.rpc('sku_list');
  if(error) throw error;
  if(r !== run) return;
  data = d; bySku = new Map(d.skus.map(s => [s.sku, s])); lines = new Map();
  d.skus.forEach(s => { const pl = plOf(s); if(!lines.has(pl)) lines.set(pl, {pl, rows: [], pics: new Map()}); const l = lines.get(pl); l.rows.push(s); l.pics.set(s.pic, (l.pics.get(s.pic) || 0) + 1); });
  lines.forEach(l => { l.n = l.rows.length; l.life = countBy(l.rows, s => s.lifecycle || ''); l.pic = l.pics.size === 1 ? l.rows[0].pic : null; });   // pic null = more than one
  edits.pl.forEach((v, pl) => { if(!lines.has(pl) || lines.get(pl).pic === v || !lead()) edits.pl.delete(pl); });
  edits.sku.forEach((v, sku) => { const s = bySku.get(sku); if(!s || s.lifecycle === v || !canLife(s)) edits.sku.delete(sku); });
}
// one row per SKU, as save_sku_changes() takes them
const changes = () => [...edits.pl].flatMap(([pl, to]) => lines.get(pl).rows.filter(s => s.pic !== to).map(s => ({sku: s.sku, field: 'pic', from: s.pic, to})))
  .concat([...edits.sku].map(([sku, to]) => ({sku, field: 'lifecycle', from: bySku.get(sku).lifecycle, to})));
const picsText = l => l.pic !== null ? shown(l.pic) : [...l.pics].sort((a, b) => b[1] - a[1]).map(([p, n]) => `${shown(p)} ${n} SKU`).join(', ');

// ---------------- tables ----------------
const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const hit = (q, r) => fold([r.sku, r.asin, r.name].join(' ')).includes(q);
// filters look at the stored values, so a row stays where it is while it is being changed
function skuRows(skipLifecycle){
  const q = fold(F.q.trim());
  return data.skus.filter(r => (!F.pic || r.pic === F.pic) && (skipLifecycle || !F.lc || (r.lifecycle || '-') === F.lc) && (!q || hit(q, r)));
}
function plRows(skipPic){
  const q = fold(F.q.trim());
  return [...lines.values()].filter(l => (skipPic || !F.pic || l.pics.has(F.pic)) && (!q || fold(l.pl).includes(q) || l.rows.some(r => hit(q, r))));
}
// v = edits.pl | edits.sku, k = its key, was = the stored value (as text for "trước")
function picker(kind, k, was, wasText, list, label){
  const m = edits[kind], on = m.has(k), now = on ? m.get(k) : was;
  return `<div class="sk-cell"><select class="sk-sel${on ? ' on' : ''}" data-k="${esc(k)}" aria-label="${esc(label)}">${now ? '' : `<option value="" selected disabled>${kind === 'pl' && lines.get(k).pics.size > 1 ? 'Nhiều PIC' : 'Chọn…'}</option>`}${list.map(v =>
    `<option${v === now ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>${on || (kind === 'pl' && was === null) ? `<span class="sk-was">${on ? 'trước: ' : ''}${wasText}${on ? ` <button type="button" data-undo="${esc(k)}" aria-label="Hoàn tác ${esc(label)}">Hoàn tác</button>` : ''}</span>` : ''}</div>`;
}
const plHtml = l => `<tr data-row="${esc(l.pl)}"><td><b>${shown(l.pl)}</b></td><td class="num">${l.n}</td><td class="sk-life">${l.life.map(([v, n]) => `<span class="badge gray">${v ? esc(v) : 'Chưa có'} · ${n}</span>`).join(' ')}</td><td>${picker('pl', l.pl, l.pic, picsText(l), data.pics, 'PIC của ' + (l.pl || 'SKU chưa có PL'))}</td></tr>`;
const skuHtml = r => { const to = edits.pl.get(plOf(r));
  return `<tr data-row="${esc(r.sku)}"><td><b>${esc(r.sku)}</b>${hides(r, r.lifecycle) ? ' <span class="badge gray">Đang ẩn</span>' : ''}</td>
  <td class="sk-name" title="${esc(r.name)}">${esc(r.name)}${r.asin ? `<small>${esc(r.asin)}</small>` : ''}</td><td>${esc(r.main_pl)}</td><td>${shown(r.pic)}${to && to !== r.pic ? `<span class="sk-was">sẽ là ${esc(to)}</span>` : ''}</td>
  <td>${canLife(r) ? picker('sku', r.sku, r.lifecycle, shown(r.lifecycle), data.lifecycles, 'Lifecycle của ' + r.sku) : shown(r.lifecycle)}</td></tr>`; };
const allPics = () => [...new Set(data.skus.map(r => r.pic).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
const chip = (kind, now, v, label, c) => `<button class="cv-btn${now === v ? ' active' : ''}" type="button" data-${kind}="${esc(v)}" aria-pressed="${now === v}">${esc(label)} · ${c}</button>`;
const rowHtml = k => view === 'pl' ? plHtml(lines.get(k)) : skuHtml(bySku.get(k));
function drawTable(){
  const V = VIEWS[view], id = view === 'pl' ? 'pl' : 'sku';
  $('skLcBox').hidden = $('skPicBox').hidden = view === 'pl'; $('skPicsBox').hidden = view !== 'pl';
  if(view === 'pl'){
    const all = plRows(true), n = new Map(allPics().map(p => [p, 0])); all.forEach(l => l.pics.forEach((_, p) => { if(p) n.set(p, n.get(p) + 1); }));
    $('skPics').innerHTML = chip('pic', F.pic, '', 'Tất cả', all.length) + [...n].map(([p, c]) => chip('pic', F.pic, p, p, c)).join('');
  }
  if(view === 'sku'){
    const all = skuRows(true), n = {}; all.forEach(r => { const v = r.lifecycle || '-'; n[v] = (n[v] || 0) + 1; });
    if(F.lc && !n[F.lc]) n[F.lc] = 0;   // the chosen one stays clickable
    $('skLc').innerHTML = chip('lc', F.lc, '', 'Tất cả', all.length) + Object.keys(n).sort((a, b) => n[b] - n[a]).map(v => chip('lc', F.lc, v, v === '-' ? 'Chưa có' : v, n[v])).join('');
  }
  const cmp = (a, b) => sort.key === 'n' ? a.n - b.n : String(a[sort.key] || '').localeCompare(String(b[sort.key] || ''), 'vi');
  const rows = (view === 'pl' ? plRows() : skuRows(false)).sort((a, b) => sort.dir * cmp(a, b) || (a[id] < b[id] ? -1 : 1));
  $('skTable').innerHTML = rows.length ? `<div class="tablewrap sk-wrap${view === 'pl' ? ' pl' : ''}"><table><thead><tr>${V.cols.map(([k, l]) => !k ? `<th>${l}</th>` :
    `<th${k === 'n' ? ' class="num"' : ''} aria-sort="${sort.key === k ? sort.dir > 0 ? 'ascending' : 'descending' : 'none'}"><button type="button" class="sk-sort" data-sort="${k}">${l}${sort.key === k ? sort.dir > 0 ? ' ▲' : ' ▼' : ''}</button></th>`).join('')}</tr></thead><tbody>${rows.map(r => rowHtml(r[id])).join('')}</tbody></table></div>`
    : `<div class="empty">Không có ${view === 'pl' ? 'Product Line' : 'SKU'} nào khớp bộ lọc.</div>`;
  drawBar();
}
function drawRow(k){
  const tr = [...$('skTable').querySelectorAll('tr[data-row]')].find(t => t.dataset.row === k);
  if(tr) tr.outerHTML = rowHtml(k);
  const el = [...$('skTable').querySelectorAll('.sk-sel')].find(s => s.dataset.k === k);
  if(el) el.focus();
  drawBar();
}
const countText = () => [edits.pl.size && `${edits.pl.size} Product Line đổi PIC`, edits.sku.size && `${edits.sku.size} SKU đổi lifecycle`].filter(Boolean).join(', ');
function drawBar(){ const n = nEdits(); $('skBar').classList.toggle('on', !!n); $('skClear').disabled = $('skReview').disabled = !n; $('skCount').textContent = n ? countText() + ', chưa lưu' : ''; }
// everything that depends on which table is shown
function setView(v){
  view = v; F.q = ''; F.lc = ''; sort.key = VIEWS[v].sort; sort.dir = 1;
  $('skQ').value = ''; $('skQ').placeholder = VIEWS[v].ph; $('skQL').textContent = VIEWS[v].find;
  $('skH').textContent = VIEWS[v].tab;
  $('skHint').textContent = lead() ? VIEWS[v].hint : 'Bạn đổi được lifecycle các SKU của mình. Muốn đổi PIC thì nhờ leader hoặc manager.';
  document.querySelectorAll('#skView .cv-btn').forEach(b => { const on = b.dataset.view === v; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
}

// ---------------- review and save ----------------
function openReview(){
  const list = changes(); if(!nEdits() || saving) return;
  const gone = list.filter(c => c.field === 'lifecycle' && hides(bySku.get(c.sku), c.to) && !hides(bySku.get(c.sku), c.from));
  const back = list.filter(c => c.field === 'lifecycle' && hides(bySku.get(c.sku), c.from) && !hides(bySku.get(c.sku), c.to));
  const names = l => l.map(c => `<b>${esc(c.sku)}</b>`).join(', ');
  const d = document.createElement('dialog');
  d.className = 'dpw-box sk-dlg'; d.setAttribute('aria-labelledby', 'skDlgH');
  d.innerHTML = `<h3 id="skDlgH">Lưu thay đổi?</h3><p>${countText()}.</p>
    ${gone.length ? notice(`${names(gone)} sẽ biến mất khỏi mọi tab vì lifecycle là Inactived. Target và số bán vẫn được giữ, muốn mở lại thì đổi lifecycle ở trang này.`) : ''}
    <div class="tablewrap"><table><thead><tr><th>PL / SKU</th><th>Mục</th><th>Đang có</th><th>Đổi thành</th></tr></thead><tbody>${[...edits.pl].map(([pl, to]) => { const l = lines.get(pl);
      return `<tr><td><b>${shown(pl)}</b> <span class="v2-note">${l.n} SKU</span></td><td>PIC</td><td>${picsText(l)}</td><td><b>${esc(to)}</b></td></tr>`; }).join('')}${[...edits.sku].sort().map(([sku, to]) =>
      `<tr><td><b>${esc(sku)}</b></td><td>Lifecycle</td><td>${shown(bySku.get(sku).lifecycle)}</td><td><b>${esc(to)}</b></td></tr>`).join('')}</tbody></table></div>
    ${back.length ? `<p>${names(back)} sẽ hiện lại trên các tab.</p>` : ''}
    ${edits.pl.size ? '<p>Đổi PIC thì số của các tháng trước cũng tính cho PIC mới.</p>' : ''}
    <div class="dpw-msg" role="status" id="skDlgMsg"></div>
    <div class="dpw-act"><button type="button" id="skBack">Quay lại</button><button type="button" class="pri" id="skSave">Xác nhận lưu</button></div>`;
  document.body.appendChild(d);
  d.oncancel = e => { if(saving) e.preventDefault(); };
  d.onclose = () => d.remove();
  $('skBack').onclick = () => d.close();
  $('skSave').onclick = () => save(d, list);
  d.showModal();
  $('skSave').focus();
}
async function save(d, list){
  if(saving) return;
  saving = true;
  $('skSave').disabled = $('skBack').disabled = true;
  $('skDlgMsg').className = 'dpw-msg'; $('skDlgMsg').textContent = 'Đang lưu…';
  let res;
  try { res = await sb.rpc('save_sku_changes', {p_changes: list}).abortSignal(AbortSignal.timeout(SAVE_WAIT)); }
  catch(e){ res = {error: e}; }
  const {error, status} = res;
  const unknown = error && (!status || !error.code || /^(08|57P|PGRST001)/.test(error.code));   // no answer: it may have been saved
  saving = false;
  if(error && !unknown && error.code !== 'PT409'){
    console.error(error);
    $('skSave').disabled = $('skBack').disabled = false;
    $('skDlgMsg').className = 'dpw-msg bad'; $('skDlgMsg').textContent = 'Chưa lưu được: ' + String(error.message || error);
    return;
  }
  d.close();
  if(!error){ edits.pl.clear(); edits.sku.clear(); V2.staleData(); toast('Đã lưu thay đổi'); }
  else if(unknown) V2.staleData();
  await refresh();
  if(!error) $('skMsg').innerHTML = '<span class="badge green">Đã lưu</span> Mọi người tải lại trang là thấy.';
  else if(!unknown) $('skMsg').innerHTML = notice(`Chưa lưu gì. ${reason(error)} Bảng đã lấy số mới nhất, xem lại rồi lưu lần nữa.`);
  else $('skMsg').innerHTML = notice(nEdits() ? 'Không nhận được trả lời từ database. Các thay đổi còn đánh dấu trong bảng là chưa được lưu, bấm lưu lại.' : 'Mạng chập chờn lúc lưu, nhưng các thay đổi đã được lưu đủ.');
}
async function refresh(){
  try { await load(); drawTable(); }
  catch(e){ console.error(e); $('skTable').innerHTML = notice(`Chưa đọc được danh sách SKU: ${reason(e)} Tải lại trang để thử lại.`); }
}

// ---------------- page ----------------
async function render(){
  const page = $('view-sku');
  if(!window.ttIsLead || !(lead() || mine())){
    page.innerHTML = notice('Bạn không có quyền mở trang SKU & PIC. Trang này dành cho leader, manager và PIC.');
    return;
  }
  if(!$('skTable')){
    page.innerHTML = `${lead() ? `<div class="target-head"><div class="cv-toggle" id="skView" role="group" aria-label="Bảng đang xem">${Object.entries(VIEWS).map(([k, v]) =>
        `<button class="cv-btn" type="button" data-view="${k}">${v.tab}</button>`).join('')}</div></div>` : ''}
      <div class="filterbar">
        <div class="fld"><label for="skQ" id="skQL"></label><input type="text" id="skQ" autocomplete="off"></div>
        <div class="fld" id="skPicBox"><label for="skPic">PIC</label><select id="skPic"></select></div>
        <div class="fld sk-lc" id="skPicsBox"><label id="skPicsL">PIC</label><div class="cv-toggle" id="skPics" role="group" aria-labelledby="skPicsL"></div></div>
        <div class="fld sk-lc" id="skLcBox"><label id="skLcL">Lifecycle</label><div class="cv-toggle" id="skLc" role="group" aria-labelledby="skLcL"></div></div>
      </div>
      <div class="card"><div class="sk-head"><div><h3 id="skH"></h3><div class="hint" id="skHint"></div></div>
          <div class="sk-bar" id="skBar"><b id="skCount" role="status"></b><button class="btn" type="button" id="skClear" disabled>Bỏ hết</button><button class="btn primary" type="button" id="skReview" disabled>Xem lại và lưu</button></div></div>
        <div class="v2-note sk-msg" id="skMsg" role="status"></div>
        <div id="skTable"><div class="empty">Đang tải danh sách SKU…</div></div></div>`;
    setView(lead() ? 'pl' : 'sku');
    if($('skView')) $('skView').onclick = e => { const b = e.target.closest('[data-view]'); if(b && data && b.dataset.view !== view){ setView(b.dataset.view); drawTable(); } };
    $('skQ').oninput = e => { F.q = e.target.value; if(data) drawTable(); };
    $('skPic').onchange = e => { F.pic = e.target.value; drawTable(); };
    $('skPics').onclick = e => { const b = e.target.closest('[data-pic]'); if(!b) return; F.pic = $('skPic').value = b.dataset.pic; drawTable(); const on = $('skPics').querySelector('.active'); if(on) on.focus(); };
    $('skLc').onclick = e => { const b = e.target.closest('[data-lc]'); if(!b) return; F.lc = b.dataset.lc; drawTable(); const on = $('skLc').querySelector('.active'); if(on) on.focus(); };
    $('skTable').onchange = e => { const k = e.target.dataset.k; if(k === undefined) return;
      const was = view === 'pl' ? lines.get(k).pic : bySku.get(k).lifecycle;
      if(e.target.value === was) edits[view].delete(k); else edits[view].set(k, e.target.value);
      $('skMsg').innerHTML = ''; drawRow(k); };
    $('skTable').onclick = e => {
      const s = e.target.closest('[data-sort]'), u = e.target.closest('[data-undo]');
      if(s){ const k = s.dataset.sort; sort.dir = sort.key === k ? -sort.dir : 1; sort.key = k; drawTable(); $('skTable').querySelector(`[data-sort="${k}"]`).focus(); }
      if(u){ edits[view].delete(u.dataset.undo); drawRow(u.dataset.undo); }
    };
    $('skClear').onclick = () => { edits.pl.clear(); edits.sku.clear(); drawTable(); $('skQ').focus(); };
    $('skReview').onclick = openReview;
    window.addEventListener('beforeunload', e => { if(nEdits()) e.preventDefault(); });
  }
  if(saving) return;
  await refresh();
  if(!data) return;
  if(F.pic === null) F.pic = !lead() && data.skus.some(r => r.pic === mine()) ? mine() : '';   // a PIC opens the tab on their own SKUs
  $('skPic').innerHTML = '<option value="">Tất cả</option>' + allPics().map(p => `<option${p === F.pic ? ' selected' : ''}>${esc(p)}</option>`).join('');
  drawTable();
}

window.SKUP = {render};
})();
