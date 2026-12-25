// Up target tab (window.UPT): the leader or manager downloads the month's template, fills it in, uploads it
// back and sees every error, or a preview of what would change. It only reads the database: nothing is saved.
// All rules are in target-file.js (TargetFile). Loaded by v2.js the first time the tab opens.
(function(){
'use strict';
const TF = window.TargetFile, {esc} = V2.h;
const $ = id => document.getElementById(id);
const MONTHS_AROUND = 12;   // the month list: 12 back to 12 ahead
let monthRun = 0, fileRun = 0;   // a newer month or file makes results still loading out of date

const monthName = m => TF.monthText(m).slice(1);
const fmtOf = m => m === 'unit' ? fmtInt : fmtMoney;
const fmtDelta = (m, v) => (Math.round(v) > 0 ? '+' : Math.round(v) < 0 ? '−' : '') + fmtOf(m)(Math.abs(v));
const fmtExact = v => v.toLocaleString('en-US', {maximumFractionDigits: 2});
const notice = html => `<div class="notice" role="alert"><span>${html}</span></div>`;
const reason = e => esc((e && e.message) || e);

// What the database holds for the month, read fresh each time (never the rows cached at page load)
async function readMonthData(month){
  const next = addMonthsIso(month, 1);
  const [skus, monthly, weekly, locks] = await Promise.all([
    fetchAllRows(o => sb.from('skus').select('sku,lifecycle,product_name', o).order('sku')),
    fetchAllRows(o => sb.from('targets_monthly').select('sku,month,target_units,target_gmv,ads_target,promo_target,stretch_units,stretch_gmv,stretch_ads,stretch_promo', o).eq('month', month).order('sku')),
    fetchAllRows(o => sb.from('targets_weekly').select('sku,period_start,period_end,target_units,target_gmv,ads_target,promo_target', o).gte('period_start', month).lt('period_start', next).order('sku').order('period_start')),
    fetchAllRows(o => sb.from('review_weeks').select('week_start,week_end,frozen_at', o).not('frozen_at', 'is', null).lt('week_start', next).gte('week_end', month).order('week_start')),
  ]);
  return {month, monthly, weekly, locks, skus: skus.map(s => ({sku: s.sku, name: s.product_name, hidden: isInactiveSku(s)}))};
}

// ---------------- template download ----------------
async function download(kind){
  const month = $('upMonth').value, run = monthRun, status = $('upStatus');
  status.textContent = 'Đang tạo file mẫu…';
  try{
    const [data, XLSX] = await Promise.all([readMonthData(month), kind === 'xlsx' ? ttXLSX() : null]);
    if(run !== monthRun) return;
    const rows = TF.template(data);
    if(rows.length < 2) throw new Error('không có SKU nào đang hiện trên dashboard');
    const blob = kind === 'xlsx' ? new Blob([TF.toXlsx(rows, XLSX)], {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
      : new Blob([TF.toCsv(rows)], {type: 'text/csv;charset=utf-8'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `Target_${month.slice(0, 7)}.${kind}`;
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
  const month = $('upMonth').value, mRun = monthRun, fRun = ++fileRun, out = $('upOut');
  const current = () => mRun === monthRun && fRun === fileRun;
  out.innerHTML = `<div class="empty">Đang đọc ${esc(file.name)}…</div>`;
  try{
    const bytes = new Uint8Array(await file.arrayBuffer().catch(() => { throw new Error('trình duyệt không mở được file. Đóng file trong Excel rồi chọn lại'); }));
    const [data, XLSX] = await Promise.all([readMonthData(month), TF.isZip(bytes) ? ttXLSX() : null]);
    if(!current()) return;
    const r = TF.review(bytes, data, XLSX);
    out.innerHTML = r.errors.length ? errorsHtml(file.name, r.errors) : previewHtml(file.name, r.preview, new Map(data.skus.map(s => [s.sku, s.name])));
  }catch(e){
    console.error(e);
    if(current()) out.innerHTML = notice(`Chưa kiểm tra được ${esc(file.name)}: ${reason(e)}. Target đang có không đổi.`);
  }
}

// ---------------- results ----------------
const table = (heads, rows, foot) => `<div class="tablewrap"><table><thead><tr>${heads.map(([h, num]) => `<th${num ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.join('')}${foot || ''}</tbody></table></div>`;
const card = (title, hint, body) => `<div class="card"><h3>${title}</h3><div class="hint">${hint}</div>${body}</div>`;
const metricHeads = TF.METRICS.map(m => [TF.LABEL[m], true]);
const metricCells = x => TF.METRICS.map(m => `<td class="num">${fmtOf(m)(x[m])}</td>`).join('');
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
    `${esc(name)} · ${p.count} SKU có target trong file. <b>Chưa lưu gì:</b> đây chỉ là bản xem trước, target đang có không đổi.`,
    table([['Chỉ số'], ['Đang có', true], ['Mới', true], ['Thay đổi', true]], totals)
    + (hiddenLosing ? `<div class="hint" style="margin:10px 0 0">"Đang có" khớp Tracking Target nên không gồm ${hiddenLosing} SKU đang ẩn còn target: ${TF.METRICS.map(m => TF.LABEL[m] + ' ' + fmtOf(m)(p.hiddenCurrent[m])).join(' · ')}.</div>` : ''));
  if(p.missing.length) h += card(`SKU sẽ không có target: ${p.missing.length}`, `${losing} SKU sẽ mất target đang có của tháng, vì file thay cả tháng chứ không cộng thêm.`,
    table([['SKU'], ['Sản phẩm'], ['Tình trạng'], ...metricHeads.map(([l]) => [l + ' đang có', true])], p.missing.map(x =>
      `<tr><td><b>${esc(x.sku)}</b></td><td>${esc(names.get(x.sku))}</td><td>${x.losing ? '<span class="badge red">Sẽ mất target</span>' : '<span class="badge gray">Chưa có target</span>'}${x.hidden ? ' <span class="badge gray">Đang ẩn</span>' : ''}</td>${metricCells(x.now)}</tr>`)));
  if(p.excluded.length) h += card(`SKU bị loại: ${p.excluded.length}`, 'Các SKU này không hiện trên dashboard nên không tính vào tổng mới.',
    table([['Dòng', true], ['SKU'], ['Lý do'], ...metricHeads], p.excluded.map(x =>
      `<tr><td class="num">${x.row}</td><td><b>${esc(x.sku)}</b></td><td>${x.hidden ? 'Đang ẩn (Inactived)' : 'Không có trên dashboard'}</td>${metricCells(x)}</tr>`),
      `<tr><td></td><td><b>Tổng</b></td><td></td>${metricCells(p.excludedSum)}</tr>`));
  if(p.gaps.length) h += card(`Tổng các tuần lệch số tháng: ${p.gaps.length}`, 'Tuần để trống cạnh tuần đã điền được tính là 0. Chỉ cảnh báo, không chặn file.',
    table([['SKU'], ['Chỉ số'], ['Số tháng', true], ['Tổng các tuần', true], ['Lệch', true]], p.gaps.map(g =>
      `<tr><td><b>${esc(g.sku)}</b></td><td>${TF.LABEL[g.metric]}</td><td class="num">${fmtExact(g.month)}</td><td class="num">${fmtExact(g.weeks)}</td><td class="num"><span class="badge amber">${g.gap > 0 ? 'thừa' : 'thiếu'} ${fmtExact(Math.abs(g.gap))}</span></td></tr>`)));
  if(p.ignored.length) h += notice(`${p.ignored.length} dòng để trống cả Unit, GMV, Ads, Promo nhưng có số tuần hoặc stretch. Các số đó bị bỏ qua: ${p.ignored.map(r => `dòng ${r.row}${r.sku ? ' (' + esc(r.sku) + ')' : ''}`).join(', ')}.`);
  return h;
}

// ---------------- page ----------------
function onMonth(){
  monthRun++;
  $('upStatus').textContent = '';
  $('upOut').innerHTML = '';
  $('upPast').innerHTML = pastNotice($('upMonth').value);
}
function render(){
  const view = $('view-up');
  if(!window.ttIsLead || !ttIsLead()){
    view.innerHTML = notice('Bạn không có quyền mở trang Up target. Trang này chỉ dành cho leader và manager.');
    return;
  }
  if($('upMonth')) return;   // already open: keep the chosen month and the result on screen
  const now = todayISO().slice(0, 7) + '-01';
  const months = Array.from({length: 2 * MONTHS_AROUND + 1}, (_, i) => addMonthsIso(now, i - MONTHS_AROUND));
  view.innerHTML = `<div class="filterbar">
      <div class="fld"><label for="upMonth">Tháng</label><select id="upMonth">${months.map(m => `<option value="${m}"${m === now ? ' selected' : ''}>${monthName(m)}</option>`).join('')}</select></div>
      <button class="btn" type="button" id="upXlsx">Tải file mẫu Excel</button>
      <button class="btn" type="button" id="upCsv">Tải file mẫu CSV</button>
      <div class="v2-note" id="upStatus" role="status"></div>
    </div>
    <div id="upPast"></div>
    <div class="card"><h3>Up file target</h3>
      <div class="hint">Điền vào file mẫu của đúng tháng đang chọn rồi up lại. Mỗi SKU có target cần đủ Unit, GMV, Ads, Promo; SKU không có target thì để trống cả bốn ô. File thay target của cả tháng, không cộng thêm.</div>
      <div class="empty" id="upDrop">Kéo thả file .xlsx hoặc .csv vào đây, hoặc <button class="btn primary" type="button" id="upPick">Chọn file</button>
        <input type="file" id="upFile" accept=".xlsx,.xls,.csv" hidden></div></div>
    <div id="upOut" aria-live="polite"></div>`;
  $('upMonth').onchange = onMonth;
  $('upXlsx').onclick = () => download('xlsx');
  $('upCsv').onclick = () => download('csv');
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
