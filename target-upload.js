// Up target tab (window.UPT): the leader or manager downloads the month's template, fills it in, uploads it
// back and sees every error, or a preview of what would change, then confirms. Reading and saving are one database
// function each (supabase_target_upload.sql): the database checks the role and that the month did not change since.
// All rules are in target-file.js (TargetFile). Loaded by v2.js the first time the tab opens.
(function(){
'use strict';
const TF = window.TargetFile, {esc} = V2.h;
const $ = id => document.getElementById(id);
const MONTHS_AHEAD = 2;   // the month list: this month and the next two; a past month cannot be picked
let monthRun = 0, fileRun = 0;   // a newer month or file makes results still loading out of date
let saving = false;

const monthName = m => TF.monthText(m).slice(1);
const fmtOf = m => m === 'unit' ? fmtInt : fmtMoney;
const fmtDelta = (m, v) => (Math.round(v) > 0 ? '+' : Math.round(v) < 0 ? '−' : '') + fmtOf(m)(Math.abs(v));
const fmtExact = v => v.toLocaleString('en-US', {maximumFractionDigits: 2});
const notice = html => `<div class="notice" role="alert"><span>${html}</span></div>`;
const reason = e => esc((e && e.message) || e);
const sentence = e => reason(e).replace(/\.?$/, '.');

// What the database holds for the month, read fresh each time (never the rows cached at page load)
async function readMonthData(month){
  const {data, error} = await sb.rpc('target_month', {p_month: month});
  if(error) throw error;
  return {...data, month, skus: data.skus.map(s => ({sku: s.sku, name: s.product_name, hidden: isInactiveSku(s)}))};
}

// ---------------- template download ----------------
async function download(){
  const month = $('upMonth').value, run = monthRun, status = $('upStatus');
  status.textContent = 'Đang tạo file mẫu…';
  try{
    const data = await readMonthData(month);
    if(run !== monthRun) return;
    const rows = TF.template(data);
    if(rows.length < 2) throw new Error('không có SKU nào đang hiện trên dashboard');
    const blob = new Blob([TF.toCsv(rows)], {type: 'text/csv;charset=utf-8'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `Target_${month.slice(0, 7)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
    status.textContent = `Đã tạo ${a.download}: ${rows.length - 1} SKU.`;
  }catch(e){
    console.error(e);
    if(run === monthRun) status.innerHTML = notice('Không tạo được file mẫu: ' + reason(e) + '. Thử lại sau.');
  }
}

// ---------------- upload ----------------
async function openFile(file){
  if(saving) return;
  await review(file.name, () => file.arrayBuffer().then(b => new Uint8Array(b), () => { throw new Error('trình duyệt không mở được file. Đóng file trong Excel rồi chọn lại'); }));
}
// readBytes: the file's bytes, kept so the same file can be reviewed again against the current target
async function review(name, readBytes){
  const month = $('upMonth').value, mRun = monthRun, fRun = ++fileRun, out = $('upOut');
  const current = () => mRun === monthRun && fRun === fileRun;
  out.innerHTML = `<div class="empty">Đang đọc ${esc(name)}…</div>`;
  try{
    const bytes = await readBytes();
    const [data, XLSX] = await Promise.all([readMonthData(month), TF.isZip(bytes) ? ttXLSX() : null]);
    if(!current()) return;
    const r = TF.review(bytes, data, XLSX);
    if(r.errors.length){ out.innerHTML = errorsHtml(name, r.errors); return; }
    out.innerHTML = previewHtml(name, r.preview, new Map(data.skus.map(s => [s.sku, s.name])));
    if($('upConfirm')) $('upConfirm').onclick = () => save(name, bytes, data, r.preview);
  }catch(e){
    console.error(e);
    if(current()) out.innerHTML = notice(`Chưa kiểm tra được ${esc(name)}: ${reason(e)}. Target đang có không đổi.`);
  }
}

// ---------------- saving ----------------
const SAVE_WAIT = 60e3;   // the database gives up long before this
function lockPage(on){
  saving = on;
  [$('upMonth'), $('upPick'), $('upFile'), $('upConfirm')].forEach(el => { if(el){ el.disabled = on; el.style.opacity = on ? '.5' : ''; } });
}
async function save(name, bytes, data, p){
  if(saving) return;
  lockPage(true);
  $('upSaving').textContent = 'Đang lưu, đừng đóng trang…';
  let res;
  try{
    res = await sb.rpc('confirm_target_upload', {p_month: data.month, p_version: data.version, p_file: name, p_monthly: p.save.monthly, p_weekly: p.save.weekly})
      .abortSignal(AbortSignal.timeout(SAVE_WAIT));
  }catch(e){ res = {error: e}; }
  lockPage(false);
  const {data: saved, error, status} = res, out = $('upOut');
  if(!error){ dropLoadedData(); out.innerHTML = savedHtml(name, p.month, saved); return; }
  console.error(error);
  const again = html => {
    out.innerHTML = `<div class="notice" role="alert"><span>${html}</span><button class="btn" type="button" id="upAgain" style="margin-left:auto;white-space:nowrap">Xem lại file này</button></div>`;
    $('upAgain').onclick = () => { if(!saving) review(name, async () => bytes); };
  };
  if(error.code === 'PT409') again(`Chưa lưu: ${sentence(error)} Target đang có không bị file này thay. Xem lại ${esc(name)} so với target hiện tại rồi xác nhận lại.`);
  // no answer, or the connection broke before the end: it may have been saved
  else if(!status || !error.code || /^(08|57P|PGRST001)/.test(error.code)){
    dropLoadedData();
    again(`Không nhận được trả lời từ database nên không biết target tháng ${monthName(p.month)} đã được lưu hay chưa. Xem lại file này: nếu cột "Đang có" đã bằng cột "Mới" thì target đã được lưu.`);
  }
  else $('upSaving').innerHTML = notice(`Chưa lưu được: ${sentence(error)} Target đang có không đổi.`);
}
// The rows this page loaded are from before the upload: the next tab opens as a new page instead of
// switching inside this one (DashNav in dashboard.js). On Back / Forward the address has already changed.
function dropLoadedData(){
  window.DashNav = (tab, push) => {
    if(!DASH_PAGES[tab] || tab === DASH_TAB) return;
    if(push) location.href = DASH_PAGES[tab]; else location.reload();
  };
}

// ---------------- results ----------------
const table = (heads, rows, foot) => `<div class="tablewrap"><table><thead><tr>${heads.map(([h, num]) => `<th${num ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.join('')}${foot || ''}</tbody></table></div>`;
const card = (title, hint, body) => `<div class="card"><h3>${title}</h3><div class="hint">${hint}</div>${body}</div>`;
// one line that opens on click
const fold = (line, hint, body) => `<details class="card rs-grp" style="margin:0 0 16px"><summary style="font-size:12.5px;font-weight:700">${line}</summary><div class="hint" style="margin-top:8px">${hint}</div>${body}</details>`;
const metricHeads = TF.METRICS.map(m => [TF.LABEL[m], true]);
const metricCells = x => TF.METRICS.map(m => `<td class="num">${fmtOf(m)(x[m])}</td>`).join('');
// only when the page was left open into a new month
const pastNotice = month => TF.isPastMonth(month, todayISO()) ? notice(`Tháng ${monthName(month)} đã qua. Kiểm tra lại xem có chọn đúng tháng không.`) : '';

function errorsHtml(name, errors){
  return card(`File bị từ chối: ${errors.length} lỗi`, `${esc(name)} · Target đang có không đổi. Sửa các chỗ dưới đây rồi chọn lại file. Nếu sai cột hoặc sai tháng, tải lại file mẫu của tháng ${monthName($('upMonth').value)}.`,
    table([['Dòng', true], ['Cột'], ['Lý do']], errors.map(e => `<tr><td class="num">${e.row === null ? 'Cả file' : e.row}</td><td>${esc(e.col)}</td><td style="white-space:normal">${esc(e.reason)}</td></tr>`)));
}

function previewHtml(name, p, names){
  const losing = p.missing.filter(x => x.losing).length, hiddenLosing = p.missing.filter(x => x.hidden).length;
  const totals = TF.METRICS.map(m => { const d = p.next[m] - p.current[m];
    return `<tr><td><b>${TF.LABEL[m]}</b></td><td class="num">${fmtOf(m)(p.current[m])}</td><td class="num"><b>${fmtOf(m)(p.next[m])}</b></td><td class="num">${fmtDelta(m, d)}${p.current[m] ? ` (${fmtDelta('unit', d / p.current[m] * 100)}%)` : ''}</td></tr>`; });
  let h = pastNotice(p.month) + card(`Xem trước target tháng ${monthName(p.month)}`,
    `${esc(name)} · ${p.count} SKU có target trong file. Target đang có chỉ đổi sau khi bấm xác nhận ở cuối trang.`,
    table([['Chỉ số'], ['Đang có', true], ['Mới', true], ['Thay đổi', true]], totals)
    + (hiddenLosing ? `<div class="hint" style="margin:10px 0 0">"Đang có" khớp Tracking Target nên không gồm ${hiddenLosing} SKU đang ẩn còn target: ${TF.METRICS.map(m => TF.LABEL[m] + ' ' + fmtOf(m)(p.hiddenCurrent[m])).join(' · ')}.</div>` : ''));
  // SKUs losing their target stay in sight; those that had none are only counted
  const never = p.missing.filter(x => !x.losing), hiddenTag = x => x.hidden ? ' <span class="badge gray">Đang ẩn</span>' : '';
  if(losing) h += card(`SKU sẽ mất target: ${losing}`, 'File thay cả tháng chứ không cộng thêm, nên các SKU đang có target mà không có trong file sẽ mất target.',
    table([['SKU'], ['Sản phẩm'], ...metricHeads.map(([l]) => [l + ' đang có', true])], p.missing.filter(x => x.losing).map(x =>
      `<tr><td><b>${esc(x.sku)}</b>${hiddenTag(x)}</td><td>${esc(names.get(x.sku))}</td>${metricCells(x.now)}</tr>`)));
  if(never.length) h += fold(`${never.length} SKU chưa có target và cũng không có trong file`, 'Không đổi gì so với hiện tại.',
    table([['SKU'], ['Sản phẩm']], never.map(x => `<tr><td><b>${esc(x.sku)}</b></td><td>${esc(names.get(x.sku))}</td></tr>`)));
  if(p.excluded.length) h += card(`SKU bị loại: ${p.excluded.length}`, 'Các SKU này không hiện trên dashboard nên không tính vào tổng mới.',
    table([['Dòng', true], ['SKU'], ['Lý do'], ...metricHeads], p.excluded.map(x =>
      `<tr><td class="num">${x.row}</td><td><b>${esc(x.sku)}</b></td><td>${x.hidden ? 'Đang ẩn (Inactived)' : 'Không có trên dashboard'}</td>${metricCells(x)}</tr>`),
      `<tr><td></td><td><b>Tổng</b></td><td></td>${metricCells(p.excludedSum)}</tr>`));
  if(p.gaps.length) h += fold(`<span class="badge amber">Cảnh báo</span> ${new Set(p.gaps.map(g => g.sku)).size} SKU có tổng các tuần lệch số tháng`, 'Tuần để trống cạnh tuần đã điền được tính là 0, tuần đã khóa để trống được tính theo số lúc khóa. Chỉ cảnh báo, không chặn file.',
    table([['SKU'], ['Chỉ số'], ['Số tháng', true], ['Tổng các tuần', true], ['Lệch', true]], p.gaps.map(g =>
      `<tr><td><b>${esc(g.sku)}</b></td><td>${TF.LABEL[g.metric]}</td><td class="num">${fmtExact(g.month)}</td><td class="num">${fmtExact(g.weeks)}</td><td class="num"><span class="badge amber">${g.gap > 0 ? 'thừa' : 'thiếu'} ${fmtExact(Math.abs(g.gap))}</span></td></tr>`)));
  if(p.ignored.length) h += notice(`${p.ignored.length} dòng để trống cả Unit, GMV, Ads, Promo nhưng có số tuần hoặc stretch. Các số đó bị bỏ qua: ${p.ignored.map(r => `dòng ${r.row}${r.sku ? ' (' + esc(r.sku) + ')' : ''}`).join(', ')}.`);
  return h + confirmHtml(p);
}
function confirmHtml(p){
  if(!p.count) return notice('Không có gì để lưu: file không có SKU nào vừa có target vừa hiện trên dashboard. Target đang có không đổi.');
  const keeps = [];
  if(p.locked.length) keeps.push(`<b>Tuần đã khóa</b> giữ nguyên target lúc khóa, số trong file cho các tuần này không được lưu: ${p.locked.map(TF.weekLabel).join(', ')}.`);
  if(p.stretchKept) keeps.push(`<b>Stretch:</b> ${p.stretchKept} SKU để trống ô stretch nên giữ số stretch đang có.`);
  if(p.byDay) keeps.push(`<b>Chia theo ngày:</b> ${p.byDay} SKU để trống mọi tuần chưa khóa của ít nhất một chỉ số, nên số tháng được chia đều theo ngày.`);
  return card('Xác nhận', `Target của cả tháng ${monthName(p.month)} được thay bằng file này. Bản cũ được giữ lại trong database.`,
    keeps.map(k => `<p style="margin:0 0 8px;font-size:12.5px">${k}</p>`).join('')
    + `<button class="btn primary" type="button" id="upConfirm">Xác nhận thay target tháng ${monthName(p.month)}</button> <span class="v2-note" id="upSaving" role="status"></span>`);
}
function savedHtml(name, month, x){
  return card(`<span class="badge green">Đã lưu</span> Target tháng ${monthName(month)}`, `${esc(name)} · ${x.skus} SKU · Mọi người tải lại trang là thấy số mới.`,
    table(metricHeads, [`<tr>${metricCells(x)}</tr>`]) + `<p style="margin:12px 0 0"><a class="btn" href="${DASH_PAGES.sales}" style="display:inline-block;text-decoration:none">Mở Tracking Target</a></p>`);
}

// ---------------- page ----------------
function onMonth(){
  monthRun++;
  $('upStatus').textContent = '';
  $('upOut').innerHTML = '';
}
function render(){
  const view = $('view-up');
  if(!window.ttIsLead || !ttIsLead()){
    view.innerHTML = notice('Bạn không có quyền mở trang Up target. Trang này chỉ dành cho leader và manager.');
    return;
  }
  if($('upMonth')) return;   // already open: keep the chosen month and the result on screen
  const now = todayISO().slice(0, 7) + '-01';
  const months = Array.from({length: MONTHS_AHEAD + 1}, (_, i) => addMonthsIso(now, i));
  view.innerHTML = `<div class="filterbar">
      <div class="fld"><label for="upMonth">Tháng</label><select id="upMonth">${months.map(m => `<option value="${m}"${m === now ? ' selected' : ''}>${monthName(m)}</option>`).join('')}</select></div>
      <button class="btn" type="button" id="upCsv">Tải file mẫu CSV</button>
      <div class="v2-note" id="upStatus" role="status"></div>
    </div>
    <div class="card"><h3>Up file target</h3>
      <div class="hint">Điền vào file mẫu của đúng tháng đang chọn rồi up lại. Mỗi SKU có target cần đủ Unit, GMV, Ads, Promo; SKU không có target thì để trống cả bốn ô. File thay target của cả tháng, không cộng thêm.</div>
      <div class="empty" id="upDrop">Kéo thả file .xlsx hoặc .csv vào đây, hoặc <button class="btn primary" type="button" id="upPick">Chọn file</button>
        <input type="file" id="upFile" accept=".xlsx,.xls,.csv" hidden></div></div>
    <div id="upOut" aria-live="polite"></div>`;
  $('upMonth').onchange = onMonth;
  $('upCsv').onclick = download;
  const input = $('upFile'), drop = $('upDrop');
  $('upPick').onclick = () => input.click();
  input.onchange = () => { const f = input.files[0]; input.value = ''; if(f) openFile(f); };   // cleared: the same file can be picked again after editing
  const over = on => { drop.style.borderColor = on ? 'var(--orange)' : ''; };
  drop.ondragover = e => { e.preventDefault(); over(true); };
  drop.ondragleave = () => over(false);
  drop.ondrop = e => { e.preventDefault(); over(false); const f = e.dataTransfer.files[0]; if(f) openFile(f); };
}

window.UPT = {render};
})();
