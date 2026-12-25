// Chỉnh PIC and Chỉnh SKU (window.SKUP): the SKU list of the dashboard. Leader and manager add, change and remove SKUs and product
// lines (a line = the SKUs that carry its name), in the tables, in a form, or with a CSV file. The PIC is chosen per Main PL
// and goes to every SKU of it. A PIC changes the lifecycle of their own SKUs and reads the rest.
// Whatever the way, it is reviewed first and saved by one database function (supabase_sku_edit.sql), which checks it again.
// The rules are in sku-file.js (SkuFile). Loaded by v2.js the first time the tab opens.
(function(){
'use strict';
const {esc, toast} = V2.h, FS = window.FileSteps, SF = window.SkuFile, TF = window.TargetFile;
const $ = id => document.getElementById(id);
const VIEWS = {
  pl: {tab: 'Product Line', find: 'Tìm Product Line', ph: 'Tên PL, SKU hoặc ASIN', sort: 'pl', cols: [['pl', 'Main PL'], ['n', 'Số SKU'], ['', 'Lifecycle'], ['pic', 'PIC'], ['', '']],
    hint: 'Chọn PIC mới cho một Product Line thì mọi SKU trong line chuyển theo, kể cả SKU đang ẩn. Bấm Sửa để đổi tên, gộp hoặc xóa line.'},
  sku: {tab: 'SKU', find: 'Tìm SKU', ph: 'SKU, ASIN hoặc tên', sort: 'sku', cols: [['sku', 'SKU'], ['product_name', 'Sản phẩm'], ['main_pl', 'Main PL'], ['pic', 'PIC'], ['lifecycle', 'Lifecycle'], ['', '']],
    hint: 'Chọn lifecycle mới ngay trong bảng, sửa nhiều SKU rồi lưu một lần. Bấm Sửa để đổi tên, ASIN, Main PL và các trường khác.'}};
const SAVE_WAIT = 30e3;
let data = null, bySku = new Map(), lines = new Map(), run = 0, saving = false, view = 'sku';
// what is changed and not saved: Main PL → new PIC, SKU → new lifecycle. Only where it differs from the stored value
const edits = {pl: new Map(), sku: new Map()};
const F = {q: '', pic: null, lc: ''}, sort = {key: 'sku', dir: 1};   // pic null = not chosen yet

const lead = () => ttIsLead(), mine = () => ttMyPic(), who = () => lead() ? {lead: true} : {pic: mine()};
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
const hit = (q, r) => fold([r.sku, r.asin, r.product_name].join(' ')).includes(q);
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
const editButton = (k, label) => `<button type="button" class="btn small" data-edit="${esc(k)}" aria-label="${esc(label)}">Sửa</button>`;
const plHtml = l => `<tr data-row="${esc(l.pl)}"><td><b>${shown(l.pl)}</b></td><td class="num">${l.n}</td><td class="sk-life">${l.life.map(([v, n]) => `<span class="badge gray">${v ? esc(v) : 'Chưa có'} · ${n}</span>`).join(' ')}</td><td>${picker('pl', l.pl, l.pic, picsText(l), data.pics, 'PIC của ' + (l.pl || 'SKU chưa có PL'))}</td><td>${editButton(l.pl, 'Sửa Product Line ' + l.pl)}</td></tr>`;
const skuHtml = r => { const to = edits.pl.get(plOf(r));
  return `<tr data-row="${esc(r.sku)}"><td><b>${esc(r.sku)}</b>${hides(r, r.lifecycle) ? ' <span class="badge gray">Đang ẩn</span>' : ''}</td>
  <td class="sk-name" title="${esc(r.product_name)}">${esc(r.product_name)}${r.asin ? `<small>${esc(r.asin)}</small>` : ''}</td><td>${esc(r.main_pl)}</td><td>${shown(r.pic)}${to && to !== r.pic ? `<span class="sk-was">sẽ là ${esc(to)}</span>` : ''}</td>
  <td>${canLife(r) ? picker('sku', r.sku, r.lifecycle, shown(r.lifecycle), data.lifecycles, 'Lifecycle của ' + r.sku) : shown(r.lifecycle)}</td>${lead() ? `<td>${editButton(r.sku, 'Sửa SKU ' + r.sku)}</td>` : ''}</tr>`; };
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
  $('skTable').innerHTML = rows.length ? `<div class="tablewrap sk-wrap${view === 'pl' ? ' pl' : ''}"><table><thead><tr>${V.cols.filter((c, i) => lead() || c[1]).map(([k, l]) => !k ? `<th>${l}</th>` :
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
  if($('skAdd')) $('skAdd').textContent = v === 'pl' ? '+ Thêm Product Line' : '+ Thêm SKU';
  $('skHint').textContent = lead() ? VIEWS[v].hint : 'Bạn đổi được lifecycle các SKU của mình. Muốn đổi PIC hay thông tin khác thì nhờ leader hoặc manager.';
}

// ---------------- review and save ----------------
// what = {changes, adds, dels, lines} as SkuFile.plan() returns it (dels = SKUs to delete), shown before anything is saved
const NONE = {changes: [], adds: [], dels: [], lines: {pics: [], fresh: [], gone: []}};
const pendingEdits = () => ({...NONE, changes: changes(), lines: {...NONE.lines, pics: [...edits.pl].map(([pl, to]) => ({pl, to, from: [...lines.get(pl).pics.keys()], n: lines.get(pl).n}))}});
const sum = w => [w.adds.length && `${w.adds.length} SKU mới`, w.dels.length && `xóa ${w.dels.length} SKU`, w.lines.pics.length && `${w.lines.pics.length} Product Line đổi PIC`,
  (n => n && `${n} SKU thay đổi`)(new Set(w.changes.filter(c => !w.lines.pics.some(l => c.field === 'pic' && c.to === l.to && plOf(bySku.get(c.sku)) === l.pl)).map(c => c.sku)).size)].filter(Boolean).join(', ');
const fieldText = (f, v) => v === null || v === '' ? '<i>trống</i>' : f === 'rrp' ? '$' + esc(v) : esc(v);
function reviewHtml(w){
  const row = (who, note, what, from, to) => `<tr><td><b>${who}</b>${note ? ` <span class="v2-note">${note}</span>` : ''}</td><td>${what}</td><td>${from}</td><td><b>${to}</b></td></tr>`;
  const rows = [], done = new Set(), id = c => c.sku + '|' + c.field, merged = [];
  // a line that is renamed or merged as a whole is one row, not one per SKU
  w.lines.gone.forEach(pl => { const moves = w.changes.filter(c => c.field === 'main_pl' && c.from === pl), to = [...new Set(moves.map(c => c.to))];
    if(moves.length !== lines.get(pl).n || to.length !== 1) return;
    const joins = !w.lines.fresh.includes(to[0]); if(joins) merged.push([pl, to[0]]);
    moves.forEach(c => { done.add(id(c)); if(joins) done.add(c.sku + '|pic'); });
    rows.push(row(shown(pl), moves.length + ' SKU', joins ? 'Gộp vào line' : 'Đổi tên line', shown(pl), esc(to[0]))); });
  w.lines.pics.forEach(l => { w.changes.forEach(c => { if(c.field === 'pic' && c.to === l.to && plOf(bySku.get(c.sku)) === l.pl) done.add(id(c)); }); rows.push(row(shown(l.pl), l.n + ' SKU', 'PIC', l.from.map(shown).join(', '), esc(l.to))); });
  w.adds.forEach(s => rows.push(row(esc(s.sku), '', 'SKU mới', '', `${esc(s.product_name)}<span class="sk-was">${esc([s.asin, s.main_pl, s.pic, s.lifecycle || 'chưa có lifecycle'].join(' · '))}</span>`)));
  w.changes.filter(c => !done.has(id(c))).forEach(c => rows.push(row(esc(c.sku), '', SF.LABEL[c.field], fieldText(c.field, c.from), fieldText(c.field, c.to))));
  w.dels.forEach(k => rows.push(row(esc(k), '', 'Xóa SKU', esc(bySku.get(k).product_name), 'Xóa hẳn')));

  const life = w.changes.filter(c => c.field === 'lifecycle'), names = l => l.map(c => `<b>${esc(c.sku || c)}</b>`).join(', '), some = l => l.length > 12 ? `<b>${l.length} SKU</b>` : names(l);
  const gone = life.filter(c => hides(bySku.get(c.sku), c.to) && !hides(bySku.get(c.sku), c.from)), back = life.filter(c => hides(bySku.get(c.sku), c.from) && !hides(bySku.get(c.sku), c.to));
  const market = [...w.lines.gone.filter(pl => SF.usedByMarket('main_pl', pl)), ...new Set(w.changes.filter(c => c.field === 'sub_pl' && SF.usedByMarket('sub_pl', c.from)).map(c => c.from))];
  return `<p>${sum(w)}.</p>
    ${gone.length ? notice(`${some(gone)} sẽ biến mất khỏi mọi tab vì lifecycle là Inactived. Target và số bán vẫn được giữ, muốn mở lại thì đổi lifecycle ở trang này.`) : ''}
    ${w.lines.fresh.length ? notice(`Tên Product Line mới: ${names(w.lines.fresh)}. Kiểm tra lại chính tả.`) : ''}
    ${merged.length ? notice(merged.map(([x, y]) => `<b>${esc(x)}</b> sẽ gộp vào <b>${esc(y)}</b>, số bán và target tính chung.`).join(' ') + ' Sau khi gộp không tách lại tự động được.') : ''}
    ${market.length ? notice(`Tab Market đang nhận SKU theo tên ${names(market)}. Đổi tên thì cần sửa cả tab Market, nếu không SKU có thể rơi khỏi nhóm so sánh.`) : ''}
    <div class="tablewrap"><table><thead><tr><th>PL / SKU</th><th>Mục</th><th>Đang có</th><th>Đổi thành</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    ${back.length ? `<p>${some(back)} sẽ hiện lại trên các tab.</p>` : ''}
    ${w.changes.some(c => c.field === 'pic') ? '<p>Đổi PIC thì số của các tháng trước cũng tính cho PIC mới.</p>' : ''}
    ${w.adds.length ? '<p>SKU mới có số bán từ lần nạp kế tiếp.</p>' : ''}`;
}
// what a save cannot simply be edited back from: SKUs deleted, a line merged into another that exists already. '' = nothing
function noWayBack(w){
  const joins = w.lines.gone.filter(pl => w.changes.some(c => c.field === 'main_pl' && c.from === pl && !w.lines.fresh.includes(c.to)));
  return [w.dels.length && `xóa hẳn ${w.dels.length} SKU`, joins.length && `gộp ${joins.map(esc).join(', ')} vào line khác`].filter(Boolean).join(', ');
}
// a dialog of the page: title, body, buttons on the right ([label, handler, primary]), optional ones on the left
function dialog(title, body, buttons, left){
  const d = document.createElement('dialog');
  d.className = 'dpw-box sk-dlg'; d.setAttribute('aria-label', title.replace(/<[^>]*>/g, ''));
  d.innerHTML = `<h3>${title}</h3>${body}<div class="dpw-msg" role="status" id="skDlgMsg"></div><div class="dpw-act" id="skDlgAct"></div>`;
  const act = d.querySelector('#skDlgAct');
  (left || []).concat(buttons).forEach(([label, fn, pri], i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = pri ? 'pri' : i < (left || []).length ? 'sk-del' : ''; b.onclick = () => fn(d); act.appendChild(b); });
  document.body.appendChild(d);
  d.oncancel = e => { if(saving) e.preventDefault(); };
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}
const dlgSay = (d, text, bad) => { const m = d.querySelector('#skDlgMsg'); m.className = 'dpw-msg' + (bad ? ' bad' : ''); m.textContent = text; };
const close = d => d.close();
// back = what "Quay lại" returns to (a form that is still open under this dialog stays as it was)
function openReview(w, under){
  if(saving) return;
  if(!w.changes.length && !w.adds.length && !w.dels.length){ if(under) dlgSay(under, 'Chưa có gì thay đổi.', true); return; }
  const risk = noWayBack(w);
  const d = dialog('Lưu thay đổi?', reviewHtml(w) + (risk ? `<label class="sk-opt"><input type="checkbox" id="skSure"><span><b>Mình đã kiểm tra: ${risk}</b><small>Không có nút hoàn tác cho việc này.</small></span></label>` : ''),
    [['Quay lại', close], ['Xác nhận lưu', x => save(x, w, under), true]]);
  // one more Enter, or the second click of a double click, must not save: "Quay lại" has the focus and saving opens a moment later
  const ok = d.querySelector('.pri'), sure = $('skSure');
  let wait = true;
  const draw = () => { ok.disabled = wait || (!!sure && !sure.checked); };
  if(sure) sure.onchange = draw;
  draw(); setTimeout(() => { wait = false; if(!saving) draw(); }, 600);
  d.querySelector('#skDlgAct button').focus();
}
async function save(d, w, under){
  if(saving) return;
  saving = true;
  const buttons = d.querySelectorAll('#skDlgAct button'), text = v => v === null ? null : String(v);
  buttons.forEach(b => { b.disabled = true; });
  dlgSay(d, 'Đang lưu…');
  let res;
  try { res = await sb.rpc('save_sku_changes', {p_changes: w.changes.map(c => ({...c, from: text(c.from), to: text(c.to)})), p_new: w.adds, p_delete: w.dels}).abortSignal(AbortSignal.timeout(SAVE_WAIT)); }
  catch(e){ res = {error: e}; }
  const {error, status} = res;
  const unknown = error && (!status || !error.code || /^(08|57P|PGRST001)/.test(error.code));   // no answer: it may have been saved
  saving = false;
  if(error && !unknown && error.code !== 'PT409'){
    console.error(error);
    buttons.forEach(b => { b.disabled = false; });
    dlgSay(d, 'Chưa lưu được: ' + String(error.message || error), true);
    return;
  }
  d.close(); if(under) under.close();
  if(!error){ w.changes.forEach(c => { if(c.field === 'lifecycle') edits.sku.delete(c.sku); }); w.lines.pics.forEach(l => edits.pl.delete(l.pl)); V2.staleData(); toast('Đã lưu thay đổi'); }
  else if(unknown) V2.staleData();
  const before = data;
  await refresh();
  if(!error) say('<span class="badge green">Đã lưu</span> Mọi người tải lại trang là thấy.');
  else if(!unknown) say(notice(`Chưa lưu gì. ${reason(error)} Bảng đã lấy số mới nhất, xem lại rồi lưu lần nữa.`));
  else say(notice(data === before ? 'Không nhận được trả lời từ database, chưa biết đã lưu hay chưa. Tải lại trang rồi kiểm tra.'
    : isStored(w) ? 'Mạng chập chờn lúc lưu, nhưng các thay đổi đã được lưu đủ.' : 'Không nhận được trả lời từ database và thay đổi chưa được lưu. Làm lại lần nữa.'));
}
const say = html => { $('skMsg').innerHTML = html; };
const isStored = w => w.adds.every(s => bySku.has(s.sku)) && w.dels.every(k => !bySku.has(k)) && w.changes.every(c => bySku.has(c.sku) && String(bySku.get(c.sku)[c.field] ?? '') === String(c.to ?? ''));

// ---------------- forms: product line, SKU ----------------
const values = f => [...new Set(data.skus.map(s => s[f]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
const options = (list, now, blank) => (blank && !now ? `<option value="" selected${blank === true ? '' : ' disabled'}>${blank === true ? '' : blank}</option>` : '') + list.map(v => `<option${v === now ? ' selected' : ''}>${esc(v)}</option>`).join('');
const datalist = (id, list) => `<datalist id="${id}">${list.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
const lineNamed = name => [...lines.keys()].find(pl => pl && SF.key(pl) === SF.key(name));   // whatever the capitals and spaces
// checks the rows and goes on to the review, or says in the form what is wrong
function submit(d, rows, dels){
  const p = rows.length ? SF.plan(rows, data, who()) : {...NONE, errors: []};
  if(p.errors.length){ const e = p.errors[0]; dlgSay(d, `${e.col}: ${e.reason}.`, true); return; }
  openReview({...NONE, ...p, dels: dels || []}, d);
}
const rowsOf = (list, v) => list.map(s => ({n: null, sku: s.sku, v}));

function editLine(pl){
  const l = lines.get(pl);
  const d = dialog('Sửa Product Line', `<div class="sk-form">
      <label class="wide">Tên Product Line<input id="skfName" value="${esc(pl)}" list="skfLines" autocomplete="off" maxlength="200"></label>
      <label class="wide">PIC<select id="skfPic">${options(data.pics, l.pic, 'Nhiều PIC')}</select></label></div>${datalist('skfLines', values('main_pl'))}
      <p id="skfNote"></p><p>${l.n} SKU: ${l.rows.slice(0, 12).map(s => esc(s.sku)).join(', ')}${l.n > 12 ? ` và ${l.n - 12} SKU khác` : ''}</p>`,
    [['Hủy', close], ['Tiếp tục', () => {
      const name = SF.tidy($('skfName').value), into = joins(); if(!name){ dlgSay(d, 'Nhập tên Product Line.', true); return; }
      const pic = $('skfPic').value, v = {main_pl: into || name}; if(!into && pic) v.pic = pic;
      submit(d, rowsOf(l.rows, v));
    }, true]], [['Xóa line', () => { d.close(); deleteLine(pl); }]]);
  const joins = () => { const x = lineNamed($('skfName').value); return x !== undefined && x !== pl ? x : null; };
  $('skfName').oninput = () => { const into = joins(), t = into && lines.get(into); $('skfPic').disabled = !!into;
    $('skfNote').textContent = into ? `Line ${into} đã có: ${l.n} SKU sẽ gộp vào đó và theo PIC ${t.pic || 'của line đó'}.` : ''; dlgSay(d, ''); };
}
// a line is its SKUs: it goes when they move to another one, or are deleted
function deleteLine(pl){
  const l = lines.get(pl), used = l.rows.filter(s => s.used).length, others = values('main_pl').filter(x => x !== pl), toHide = l.rows.filter(s => !hides(s, s.lifecycle));
  const opt = (v, title, text, off) => `<label class="sk-opt${off ? ' off' : ''}"><input type="radio" name="skfDel" value="${v}"${off ? ' disabled' : ''}><span><b>${title}</b><small>${text}</small></span></label>`;
  const d = dialog(`Xóa Product Line ${shown(pl)}`, `<p>Line này có ${l.n} SKU. Chọn cách xử lý các SKU đó:</p>
      ${opt('move', 'Chuyển sang line khác', 'Số bán, target, review đi theo. Line này hết SKU nên tự mất.', !others.length)}
      <select id="skfTo" aria-label="Chuyển sang line" hidden>${options(others, '', 'Chọn line…')}</select>
      ${opt('hide', 'Ẩn cả line', toHide.length ? `Chuyển ${toHide.length} SKU sang Inactived. Line biến mất khỏi các tab, vẫn mở lại được ở trang này.` : 'Mọi SKU của line đang ẩn rồi.', !toHide.length)}
      ${opt('drop', 'Xóa hẳn SKU', used ? `Không được: ${used} SKU đã có số bán hoặc target.` : 'Chưa SKU nào có số bán hay target nên xóa được. Dùng khi tạo nhầm.', !!used)}`,
    [['Hủy', close], ['Tiếp tục', () => {
      const how = (d.querySelector('[name=skfDel]:checked') || {}).value, to = $('skfTo').value;
      if(!how || (how === 'move' && !to)){ dlgSay(d, how ? 'Chọn line nhận các SKU này.' : 'Chọn một cách.', true); return; }
      if(how === 'move') submit(d, rowsOf(l.rows, {main_pl: to})); else if(how === 'hide') submit(d, rowsOf(toHide, {lifecycle: 'Inactived'})); else submit(d, [], l.rows.map(s => s.sku));
    }, true]]);
  d.onchange = () => { $('skfTo').hidden = (d.querySelector('[name=skfDel]:checked') || {}).value !== 'move'; dlgSay(d, ''); };
}
function addLine(){
  const picked = new Set();
  const d = dialog('Thêm Product Line', `<div class="sk-form"><label class="wide">Tên Product Line<input id="skfName" autocomplete="off" maxlength="200"></label>
      <label class="wide">PIC<select id="skfPic">${options(data.pics, '', 'Chọn PIC…')}</select></label>
      <label class="wide">Chọn SKU chuyển vào line này<input id="skfQ" placeholder="Tìm SKU, ASIN, tên hoặc line" autocomplete="off"></label></div>
      <div class="sk-pick" id="skfList" role="group" aria-label="SKU"></div>
      <p>Một line cần ít nhất 1 SKU. SKU chưa có trên dashboard thì dùng Thêm SKU hoặc Sửa bằng file, gõ tên line mới ở ô Main PL.</p>`,
    [['Hủy', close], ['Tiếp tục', () => {
      const name = SF.tidy($('skfName').value), pic = $('skfPic').value;
      if(!name || !pic || !picked.size){ dlgSay(d, !name ? 'Nhập tên Product Line.' : !pic ? 'Chọn PIC cho line.' : 'Chọn ít nhất 1 SKU.', true); return; }
      if(lineNamed(name)){ dlgSay(d, `Đã có line ${lineNamed(name)}. Dùng tên khác, hoặc bấm Sửa ở line đó.`, true); return; }
      submit(d, rowsOf([...picked].map(k => bySku.get(k)), {main_pl: name, pic}));
    }, true]]);
  const draw = () => { const q = fold($('skfQ').value.trim()), all = data.skus.filter(s => picked.has(s.sku) || !q || hit(q, s) || fold(s.main_pl).includes(q)).sort((a, b) => picked.has(b.sku) - picked.has(a.sku));
    $('skfList').innerHTML = all.map(s => `<label><input type="checkbox" value="${esc(s.sku)}"${picked.has(s.sku) ? ' checked' : ''}><b>${esc(s.sku)}</b><span>${esc(s.product_name)}</span><small>${esc(s.main_pl)}</small></label>`).join('') || '<div class="empty">Không có SKU nào khớp.</div>'; };
  $('skfQ').oninput = draw; draw();
  $('skfList').onchange = e => { if(e.target.checked) picked.add(e.target.value); else picked.delete(e.target.value); dlgSay(d, picked.size ? `Đã chọn ${picked.size} SKU.` : ''); };
}
// sku = null: a new one
function editSku(sku){
  const s = sku ? bySku.get(sku) : {sku: '', lifecycle: 'NPD'}, v = f => esc(s[f] ?? '');
  const input = (f, more, cls) => `<label${cls ? ` class="${cls}"` : ''}>${SF.LABEL[f]}<input id="skf_${f}" value="${v(f)}" autocomplete="off" ${more || 'maxlength="200"'}></label>`, listed = f => `list="skl_${f}" maxlength="200"`;
  const d = dialog(sku ? `Sửa SKU ${esc(sku)}` : 'Thêm SKU', `<div class="sk-form">
      ${sku ? '' : input('sku', 'maxlength="4" placeholder="4 chữ hoặc số"')}${input('asin', 'maxlength="10" placeholder="B0…"')}
      ${sku ? `<label>Lifecycle<select id="skf_lifecycle">${options(data.lifecycles, s.lifecycle, 'Chọn…')}</select></label>` : ''}
      ${input('product_name', '', 'wide')}
      ${input('main_pl', listed('main_pl') + ' placeholder="Chọn line có sẵn hoặc gõ tên mới"')}<label>PIC<select id="skf_pic"></select></label>
      ${input('sub_pl', listed('sub_pl'))}${input('category', listed('category'))}
      ${sku ? '' : `<label>Lifecycle<select id="skf_lifecycle">${options(data.lifecycles, s.lifecycle)}</select></label>`}
      ${input('selling_type', listed('selling_type'))}${input('channel', listed('channel'))}${input('rrp', 'inputmode="decimal" maxlength="12"')}</div>
      ${['main_pl', 'sub_pl', 'category', 'selling_type', 'channel'].map(f => datalist('skl_' + f, values(f))).join('')}<p id="skfNote"></p>`,
    [['Hủy', close], ['Tiếp tục', () => {
      const out = {}, get = f => SF.tidy($('skf_' + f).value);
      SF.FIELDS.forEach(f => { out[f] = get(f) || null; });
      if(out.asin) out.asin = out.asin.toUpperCase();
      if(out.main_pl) out.main_pl = lineNamed(out.main_pl) || out.main_pl;
      if($('skf_pic').disabled || !out.pic) delete out.pic;   // the line decides
      if(!out.lifecycle && !(sku && s.lifecycle)) delete out.lifecycle;
      if(out.rrp !== null){ out.rrp = Number(out.rrp.replace(',', '.')); if(Number.isNaN(out.rrp)){ dlgSay(d, 'RRP: phải là số, ví dụ 29.99.', true); return; } }
      else if(sku && !s.rrp) delete out.rrp;
      const id = sku || get('sku').toUpperCase();
      if(!sku && bySku.has(id)){ dlgSay(d, `SKU ${id} đã có trên dashboard, tìm trong bảng rồi bấm Sửa.`, true); return; }
      submit(d, [{n: null, sku: id, v: out}]);
    }, true]], sku ? [['Xóa SKU', () => { if(s.used) dlgSay(d, 'SKU đã có số bán hoặc target nên không xóa được. Chuyển lifecycle sang Inactived để ẩn.', true); else submit(d, [], [sku]); }]] : null);
  // the PIC follows the line; only a new line needs one chosen
  const pic = () => { const name = $('skf_main_pl').value, pl = lineNamed(name), l = pl && lines.get(pl), isNew = !!SF.tidy(name) && !l, was = $('skf_pic').value;
    $('skf_pic').disabled = !isNew;
    $('skf_pic').innerHTML = isNew ? options(data.pics, was || s.pic, 'Chọn PIC…') : options(l && l.pic ? [l.pic] : s.pic ? [s.pic] : [], l ? l.pic || s.pic : '', '—');
    $('skfNote').textContent = isNew ? 'Line này chưa có, sẽ được tạo mới.' : l ? 'PIC theo Product Line. Muốn đổi thì sửa ở trang Chỉnh PIC.' : ''; };
  $('skf_main_pl').oninput = pic; pic();
}

// ---------------- file ----------------
function fileDialog(){
  const n = SF.template(data, who()).length - 1;
  const d = dialog('Sửa bằng file', FS.html('sk', {down: 'Tải danh sách hiện tại', button: 'Tải CSV', downNote: `${n} SKU, đã điền sẵn mọi cột.`, up: 'Kéo thả file đã sửa vào đây', upNote: '.csv hoặc .xlsx. Xem lại rồi mới lưu.'})
    + (lead() ? '<ul class="fs-tips"><li>Ô để trống và SKU không có trong file: giữ nguyên.</li><li>Thêm dòng có mã SKU mới: thêm SKU đó.</li><li>Đổi PIC ở một SKU: cả Product Line đổi theo.</li></ul>'
      : '<ul class="fs-tips"><li>Chỉ sửa cột Lifecycle, các cột khác để nguyên.</li><li>SKU không có trong file: giữ nguyên.</li></ul>'), [['Đóng', close]]);
  FS.wire('sk', download, f => openFile(f, d));
}
function download(){
  const rows = SF.template(data, who()), a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([TF.toCsv(rows)], {type: 'text/csv;charset=utf-8'})); a.download = `SKU_${todayISO()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  $('skStatus').textContent = `Đã tạo ${a.download}: ${rows.length - 1} SKU.`;
}
// under = the dialog above: stays open below an error, so the corrected file can be dropped again
async function openFile(file, under){
  if(saving || !data) return;
  dlgSay(under, `Đang đọc ${file.name}…`);
  try{
    const bytes = new Uint8Array(await file.arrayBuffer().catch(() => { throw new Error('trình duyệt không mở được file. Đóng file trong Excel rồi chọn lại'); }));
    const [XLSX] = await Promise.all([TF.isZip(bytes) ? ttXLSX() : null, refresh()]);   // against the list as it is now
    const r = SF.review(bytes, data, who(), XLSX);
    if(!under.open) return;
    dlgSay(under, '');
    if(r.errors.length) dialog(`File bị từ chối: ${r.errors.length} lỗi`, `<p>${esc(file.name)}. Chưa có gì thay đổi. Sửa các chỗ dưới đây rồi up lại.</p>
      <div class="tablewrap"><table><thead><tr><th class="num">Dòng</th><th>Cột</th><th>Lý do</th></tr></thead><tbody>${r.errors.map(e => `<tr><td class="num">${e.row === null ? 'Cả file' : e.row}</td><td>${esc(e.col)}</td><td class="sk-why">${esc(e.reason)}</td></tr>`).join('')}</tbody></table></div>`, [['Đóng', close, true]]);
    else if(!r.changes.length && !r.adds.length) dlgSay(under, `${file.name}: giống hệt danh sách đang có, không có gì để lưu.`);
    else openReview({...NONE, ...r}, under);
  }catch(e){ console.error(e); dlgSay(under, `Chưa đọc được ${file.name}: ${String((e && e.message) || e).replace(/\.?$/, '.')} Chưa có gì thay đổi.`, true); }
}
async function refresh(){
  try { await load(); drawTable(); }
  catch(e){ console.error(e); $('skTable').innerHTML = notice(`Chưa đọc được danh sách SKU: ${reason(e)} Tải lại trang để thử lại.`); }
}

// ---------------- page ----------------
async function render(){
  const page = $('view-sku');
  const want = V2.activeTab === 'pic' ? 'pl' : 'sku';   // two pages, one table each
  if(!window.ttIsLead || !(lead() || (mine() && want === 'sku'))){
    page.innerHTML = notice(want === 'pl' ? 'Bạn không có quyền mở trang Chỉnh PIC. Trang này dành cho leader và manager.' : 'Bạn không có quyền mở trang Chỉnh SKU. Trang này dành cho leader, manager và PIC.');
    return;
  }
  if(!$('skTable')){
    page.innerHTML = `<div class="filterbar">
        <div class="fld"><label for="skQ" id="skQL"></label><input type="text" id="skQ" autocomplete="off"></div>
        <div class="fld" id="skPicBox"><label for="skPic">PIC</label><select id="skPic"></select></div>
        <div class="fld sk-lc" id="skPicsBox"><label id="skPicsL">PIC</label><div class="cv-toggle" id="skPics" role="group" aria-labelledby="skPicsL"></div></div>
        <div class="fld sk-lc" id="skLcBox"><label id="skLcL">Lifecycle</label><div class="cv-toggle" id="skLc" role="group" aria-labelledby="skLcL"></div></div>
        <div class="sk-tools">${lead() ? '<button class="btn" type="button" id="skAdd"></button>' : ''}<button class="btn sk-filebtn" type="button" id="skByFile">${FS.icon('sheet')}Sửa bằng file</button></div>
      </div>
      <div class="card"><div class="sk-head"><div><h3 id="skH"></h3><div class="hint" id="skHint"></div></div>
          <div class="sk-bar" id="skBar"><b id="skCount" role="status"></b><button class="btn" type="button" id="skClear" disabled>Bỏ hết</button><button class="btn primary" type="button" id="skReview" disabled>Xem lại và lưu</button></div></div>
        <div class="v2-note sk-msg" id="skMsg" role="status"></div>
        <div id="skTable"><div class="empty">Đang tải danh sách SKU…</div></div></div>`;
    setView(want);
    $('skQ').oninput = e => { F.q = e.target.value; if(data) drawTable(); };
    $('skPic').onchange = e => { F.pic = e.target.value; drawTable(); };
    $('skPics').onclick = e => { const b = e.target.closest('[data-pic]'); if(!b) return; F.pic = $('skPic').value = b.dataset.pic; drawTable(); const on = $('skPics').querySelector('.active'); if(on) on.focus(); };
    $('skLc').onclick = e => { const b = e.target.closest('[data-lc]'); if(!b) return; F.lc = b.dataset.lc; drawTable(); const on = $('skLc').querySelector('.active'); if(on) on.focus(); };
    $('skTable').onchange = e => { const k = e.target.dataset.k; if(k === undefined) return;
      const was = view === 'pl' ? lines.get(k).pic : bySku.get(k).lifecycle;
      if(e.target.value === was) edits[view].delete(k); else edits[view].set(k, e.target.value);
      $('skMsg').innerHTML = ''; drawRow(k); };
    $('skTable').onclick = e => {
      const s = e.target.closest('[data-sort]'), ed = e.target.closest('[data-edit]'), u = e.target.closest('[data-undo]');
      if(s){ const k = s.dataset.sort; sort.dir = sort.key === k ? -sort.dir : 1; sort.key = k; drawTable(); $('skTable').querySelector(`[data-sort="${k}"]`).focus(); }
      if(ed) (view === 'pl' ? editLine : editSku)(ed.dataset.edit);
      if(u){ edits[view].delete(u.dataset.undo); drawRow(u.dataset.undo); }
    };
    $('skClear').onclick = () => { edits.pl.clear(); edits.sku.clear(); drawTable(); $('skQ').focus(); };
    $('skReview').onclick = () => openReview(pendingEdits());
    if($('skAdd')) $('skAdd').onclick = () => { if(data) (view === 'pl' ? addLine : () => editSku(null))(); };
    $('skByFile').onclick = () => { if(data && !saving) fileDialog(); };
    window.addEventListener('beforeunload', e => { if(nEdits()) e.preventDefault(); });
  }
  if(view !== want){ setView(want); say(''); if(data) drawTable(); }
  if(saving) return;
  await refresh();
  if(!data) return;
  if(F.pic === null) F.pic = !lead() && data.skus.some(r => r.pic === mine()) ? mine() : '';   // a PIC opens the tab on their own SKUs
  $('skPic').innerHTML = '<option value="">Tất cả</option>' + allPics().map(p => `<option${p === F.pic ? ' selected' : ''}>${esc(p)}</option>`).join('');
  drawTable();
}

window.SKUP = {render};
})();
