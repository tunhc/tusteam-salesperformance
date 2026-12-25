// Monthly target file of the "Up target" tab: every rule about the template and the uploaded file.
// Pure logic: no DOM, no Supabase. SheetJS is passed in where an .xlsx is written or read, so
// tests/target-file.test.mjs runs exactly this code. The page itself is target-upload.js.
//
// `data` in the functions below is what the database holds for one month:
//   {month: 'yyyy-mm-01', skus: [{sku, hidden}], monthly: targets_monthly rows of the month,
//    weekly: targets_weekly rows with period_start in the month, locks: review_weeks rows}
// `hidden` = not shown on Tracking Target (isInactiveSku in dashboard.js).
globalThis.TargetFile = (function(){
'use strict';

const METRICS = ['unit', 'gmv', 'ads', 'promo'];
const LABEL = {unit: 'Unit', gmv: 'GMV', ads: 'Ads', promo: 'Promo'};
const WEEK_METRICS = ['unit', 'ads', 'promo'];   // the weekly split has no GMV column
const BASE = {unit: 'target_units', gmv: 'target_gmv', ads: 'ads_target', promo: 'promo_target'};
const STRETCH = {unit: 'stretch_units', gmv: 'stretch_gmv', ads: 'stretch_ads', promo: 'stretch_promo'};
const SHEET = 'Target';
const SKU_RE = /^[0-9A-Z]{4}$/;
const WEEK_HEADER = /^(Unit|Ads|Promo) \d{2}\/\d{2}(–\d{2}\/\d{2})?$/;

// ---------------- dates (day numbers in UTC: no time zone or DST can move a day) ----------------
const dayNo = iso => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
const isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10);
const isSaturday = n => new Date(n * 864e5).getUTCDay() === 6;
const lastDay = month => { const [y, m] = month.split('-').map(Number); return isoOf(Date.UTC(y, m, 0) / 864e5); };
const ddmm = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7);
const monthText = month => 'T' + month.slice(5, 7) + '/' + month.slice(0, 4);   // the T keeps Excel from turning it into a date
const isPastMonth = (month, today) => month.slice(0, 7) < today.slice(0, 7);
function readMonth(v){
  const m = typeof v === 'string' && /^T?(\d{1,2})\/(\d{4})$/i.exec(v);
  return m && +m[1] >= 1 && +m[1] <= 12 ? m[2] + '-' + m[1].padStart(2, '0') + '-01' : null;
}

// ---------------- weeks ----------------
// Marks already in use stay as they are: the month's weekly target periods, then locked review weeks
// (cut to the month and to days not covered yet). The days left are split Sunday to Saturday; odd days
// at either end of the month are a week of their own.
function weekMarks(month, weekly, locks){
  const first = dayNo(month), last = dayNo(lastDay(month)), covered = new Set(), marks = [];
  const add = (a, b) => { marks.push({start: isoOf(a), end: isoOf(b)}); for(let d = a; d <= b; d++) covered.add(d); };
  const addFree = (from, to, sundayToSaturday) => {
    let a = null;
    for(let d = from; d <= to; d++){
      if(covered.has(d)){ if(a !== null) add(a, d - 1); a = null; continue; }
      if(a === null) a = d;
      if(d === to || (sundayToSaturday && isSaturday(d))){ add(a, d); a = null; }
    }
  };
  const periods = new Map();
  (weekly || []).forEach(w => {
    const a = dayNo(w.period_start);
    if(a >= first && a <= last) periods.set(a, Math.max(periods.get(a) || a, dayNo(w.period_end)));
  });
  const starts = [...periods.keys()].sort((x, y) => x - y);
  starts.forEach((a, i) => add(a, Math.min(periods.get(a), last, i + 1 < starts.length ? starts[i + 1] - 1 : last)));
  (locks || []).filter(w => w.frozen_at).sort((x, y) => x.week_start < y.week_start ? -1 : 1)
    .forEach(w => addFree(Math.max(first, dayNo(w.week_start)), Math.min(last, dayNo(w.week_end)), false));
  addFree(first, last, true);
  return marks.sort((x, y) => x.start < y.start ? -1 : 1);
}
const weekLabel = w => ddmm(w.start) + (w.end === w.start ? '' : '–' + ddmm(w.end));
function readWeekLabel(label, month){
  const m = /^(\d{2})\/(\d{2})(?:–(\d{2})\/(\d{2}))?$/.exec(label);
  if(!m) return null;
  const y = month.slice(0, 4);
  return {start: `${y}-${m[2]}-${m[1]}`, end: m[3] ? `${y}-${m[4]}-${m[3]}` : `${y}-${m[2]}-${m[1]}`};
}

// ---------------- template ----------------
function columnsOf(weeks){
  return [{name: 'Tháng', kind: 'month'}, {name: 'SKU', kind: 'sku'},
    ...METRICS.map(metric => ({name: LABEL[metric], kind: 'base', metric})),
    ...WEEK_METRICS.flatMap(metric => weeks.map((w, week) => ({name: LABEL[metric] + ' ' + weekLabel(w), kind: 'week', metric, week}))),
    ...METRICS.map(metric => ({name: 'Stretch ' + LABEL[metric], kind: 'stretch', metric}))];
}
const numOrNull = v => v === null || v === undefined || v === '' ? null : Number(v);

// The template as rows of cells, header first: every visible SKU, filled with the month's own current values (null = blank)
function template(data){
  const weeks = weekMarks(data.month, data.weekly, data.locks), cols = columnsOf(weeks);
  const monthly = new Map(data.monthly.map(t => [t.sku, t])), weekly = new Map(data.weekly.map(w => [w.sku + '|' + w.period_start, w]));
  const cell = (c, sku) => {
    if(c.kind === 'month') return monthText(data.month);
    if(c.kind === 'sku') return sku;
    const row = c.kind === 'week' ? weekly.get(sku + '|' + weeks[c.week].start) : monthly.get(sku);
    return row ? numOrNull(row[(c.kind === 'stretch' ? STRETCH : BASE)[c.metric]]) : null;
  };
  const skus = data.skus.filter(s => !s.hidden).map(s => s.sku).sort();
  return [cols.map(c => c.name), ...skus.map(sku => cols.map(c => cell(c, sku)))];
}
function toCsv(rows){
  const cell = v => v === null ? '' : /[",;\t\r\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  return '\uFEFF' + rows.map(r => r.map(cell).join(',') + '\r\n').join('');
}
function toXlsx(rows, XLSX){
  const ws = {'!ref': XLSX.utils.encode_range({s: {r: 0, c: 0}, e: {r: rows.length - 1, c: rows[0].length - 1}}),
    '!cols': rows[0].map(h => ({wch: Math.max(9, h.length + 2)}))};
  rows.forEach((row, r) => row.forEach((v, c) => {
    if(v !== null) ws[XLSX.utils.encode_cell({r, c})] = typeof v === 'number' ? {t: 'n', v} : {t: 's', v, z: '@'};
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, SHEET);
  return new Uint8Array(XLSX.write(wb, {type: 'array', bookType: 'xlsx', compression: true}));
}

// ---------------- reading a file into one grid ----------------
// {rows: [{n: Excel row number, cells: []}], delim}: a cell is a trimmed text, a number, or NOT_NUMBER
// (Excel error, TRUE/FALSE); blank cells are left out and rows without any cell are dropped.
const NOT_NUMBER = {notNumber: true};
const fileError = message => Object.assign(new Error(message), {fileError: true});
const clean = s => String(s).normalize('NFC').trim();
const isZip = b => b[0] === 0x50 && b[1] === 0x4B && b[2] === 3 && b[3] === 4;
const isOldXls = b => b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0;

function readGrid(bytes, XLSX){
  if(isOldXls(bytes)) throw fileError('File .xls hoặc file có mật khẩu không đọc được. Mở bằng Excel, lưu lại dạng .xlsx (không đặt mật khẩu) rồi up lại.');
  if(isZip(bytes)) return readXlsx(bytes, XLSX);
  if(bytes.includes(0)) throw fileError('File không phải Excel (.xlsx) hoặc CSV.');
  return readCsv(bytes);
}
function readXlsx(bytes, XLSX){
  let ws;
  try { const wb = XLSX.read(bytes, {type: 'array'}); ws = wb.Sheets[SHEET] || wb.Sheets[wb.SheetNames[0]]; } catch(_){ ws = null; }
  if(!ws) throw fileError('Không đọc được file Excel này. Mở bằng Excel, lưu lại dạng .xlsx rồi up lại.');
  const rows = new Map();
  // the cells that exist, not !ref: a formatted empty column can claim a million rows
  for(const key of Object.keys(ws)){
    if(key[0] === '!') continue;
    const c = ws[key], at = XLSX.utils.decode_cell(key);
    let v;
    if(c.t === 'n' && typeof c.v === 'number') v = c.v;
    else if(c.t === 'b' || c.t === 'e') v = NOT_NUMBER;
    else { v = clean(c.v ?? ''); if(!v) continue; }
    if(!rows.has(at.r)) rows.set(at.r, []);
    rows.get(at.r)[at.c] = v;
  }
  return {delim: null, rows: [...rows].sort((x, y) => x[0] - y[0]).map(([r, cells]) => ({n: r + 1, cells}))};
}
// Own reader: SheetJS guesses dates and numbers in a CSV
function readCsv(bytes){
  let text;
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes); } catch(_){ text = new TextDecoder('windows-1252').decode(bytes); }
  const header = text.split(/\r\n|\r|\n/).find(l => /[^\s,;"]/.test(l)) || '';
  const delim = [',', ';', '\t'].map(d => [d, header.split(d).length]).sort((x, y) => y[1] - x[1])[0][0];
  const rows = [];
  let cells = [], field = '', quoted = false, quoteRow = 0, n = 1;
  const endField = () => { cells.push(field); field = ''; };
  const endRow = () => {
    endField();
    const kept = [];
    cells.forEach((v, i) => { v = clean(v); if(v) kept[i] = v; });
    if(kept.length) rows.push({n, cells: kept});
    cells = []; n++;
  };
  for(let i = 0; i < text.length; i++){
    const ch = text[i];
    if(quoted){
      if(ch !== '"') field += ch;
      else if(text[i + 1] === '"'){ field += '"'; i++; }
      else quoted = false;
    }
    else if(ch === '"' && !field){ quoted = true; quoteRow = n; }
    else if(ch === delim) endField();
    else if(ch === '\n' || ch === '\r'){ if(ch === '\r' && text[i + 1] === '\n') i++; endRow(); }
    else field += ch;
  }
  if(quoted) throw fileError(`Dòng ${quoteRow} có dấu ngoặc kép (") mở mà không đóng.`);
  if(field || cells.length) endRow();
  return {rows, delim};
}

// ---------------- numbers typed as text ----------------
const NUMBER = {
  dot: /^[+-]?(?=[.]?\d)(?:\d+|[1-9]\d{0,2}(?:,\d{3})+)?(?:\.\d*)?(?:e[+-]?\d+)?$/i,     // 1,234.5
  comma: /^[+-]?(?=[,]?\d)(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)?(?:,\d*)?(?:e[+-]?\d+)?$/i,   // 1.234,5
};
function readings(text){
  const s = text.replace(/[$\s]/g, '');
  const ok = v => v !== null && Number.isFinite(v) ? v : null;
  return {dot: ok(NUMBER.dot.test(s) ? Number(s.replace(/,/g, '')) : null),
    comma: ok(NUMBER.comma.test(s) ? Number(s.replace(/\./g, '').replace(',', '.')) : null)};
}
// Returns read(cell) → {v} or {error}. The decimal mark is decided once for the whole file; when the file
// proves both styles, a value that differs between them is an error, never a guess.
function numberReader(texts, delim){
  let dot = false, comma = false;
  texts.forEach(t => { const r = readings(t); if(r.dot !== null && r.comma === null) dot = true; if(r.comma !== null && r.dot === null) comma = true; });
  const usual = delim === ';' ? 'comma' : 'dot';
  const style = dot && comma ? null : dot ? 'dot' : comma ? 'comma' : usual;
  return cell => {
    if(typeof cell === 'number') return {v: cell};
    if(cell === NOT_NUMBER) return {error: 'Không phải số'};
    const r = readings(cell);
    if(r.dot === null && r.comma === null) return {error: `"${cell}" không phải số`};
    if(style) return {v: r[style]};
    if(r.dot !== null && r.comma !== null && r.dot !== r.comma)
      return {error: `"${cell}" không rõ dấu thập phân: file có cả số kiểu 1,234.5 và 1.234,5. Gõ lại theo một kiểu`};
    return {v: r.dot !== null ? r.dot : r.comma};
  };
}

// ---------------- validation ----------------
const columnLetter = i => { let s = ''; for(i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
const headerText = v => typeof v === 'string' ? v.replace(/\s+/g, ' ') : v === NOT_NUMBER ? '(lỗi)' : String(v);

// {errors: [{row, col, reason}]} (row null = the whole file), errors empty when the file is accepted, then also
// weeks and rows: [{row, sku, empty, extra, unit, gmv, ads, promo, weeks: [{unit, ads, promo}], stretch: {…}}].
// empty = none of the four month numbers is filled; extra = such a row still has week / stretch numbers.
function check(grid, data){
  const errors = [], fail = (row, col, reason) => errors.push({row, col, reason});
  const [head, ...body] = grid.rows;
  if(!head) return {errors: [{row: null, col: '', reason: 'File trống'}]};
  const weeks = weekMarks(data.month, data.weekly, data.locks), cols = columnsOf(weeks), byName = new Map(cols.map(c => [c.name, c]));
  const at = new Map(), unknown = [], repeated = [];   // at: column name → position in the file
  const width = Math.max(...grid.rows.map(r => r.cells.length));
  for(let i = 0; i < width; i++){
    if(head.cells[i] === undefined){
      if(body.some(r => r.cells[i] !== undefined)) unknown.push({name: `(cột ${columnLetter(i)})`, reason: 'Cột có dữ liệu nhưng không có tên'});
      continue;
    }
    const name = headerText(head.cells[i]);
    if(at.has(name)) repeated.push({name, reason: `Cột lặp lại (cột ${columnLetter(at.get(name))} và ${columnLetter(i)})`});
    else if(byName.has(name)) at.set(name, i);
    else unknown.push({name, reason: `Cột lạ, file mẫu không có (cột ${columnLetter(i)})`});
  }

  // the month first: a file of another month has other week columns, which would only be noise
  const cellOf = (r, name) => at.has(name) ? r.cells[at.get(name)] : undefined;
  const months = [...new Set(body.map(r => readMonth(cellOf(r, 'Tháng'))).filter(Boolean))].sort();
  const otherMonth = months.length > 0 && !months.includes(data.month);
  if(otherMonth) fail(null, 'Tháng', `File là của tháng ${months.map(m => monthText(m).slice(1)).join(', ')}, đang chọn tháng ${monthText(data.month).slice(1)}`);
  const noise = name => otherMonth && WEEK_HEADER.test(name);
  cols.forEach(c => { if(!at.has(c.name) && !noise(c.name)) fail(null, c.name, 'Thiếu cột này'); });
  unknown.concat(repeated).forEach(c => { if(!noise(c.name)) fail(null, c.name, c.reason); });
  if(!errors.length && !body.length) fail(null, '', 'File không có dòng SKU nào');
  if(errors.length) return {errors};

  const numberCols = cols.filter(c => c.metric);
  const read = numberReader(body.flatMap(r => numberCols.map(c => cellOf(r, c.name)).filter(v => typeof v === 'string')), grid.delim);
  const seen = new Map(), rows = [];
  body.forEach(r => {
    const skuCell = cellOf(r, 'SKU'), sku = skuCell === undefined || skuCell === NOT_NUMBER ? '' : String(skuCell).toUpperCase();
    const filled = kind => numberCols.some(c => (c.kind === 'base') === kind && cellOf(r, c.name) !== undefined);
    const row = {row: r.n, sku, empty: !filled(true), extra: false, weeks: weeks.map(() => ({unit: null, ads: null, promo: null})), stretch: {}};
    if(row.empty){ row.extra = filled(false); rows.push(row); return; }   // no target typed for this SKU: not an error
    const month = cellOf(r, 'Tháng');
    if(month === undefined) fail(r.n, 'Tháng', 'Để trống');
    else if(readMonth(month) !== data.month) fail(r.n, 'Tháng', readMonth(month) ? `Khác tháng đang chọn (${monthText(data.month)})` : `Không đọc được tháng, cần ghi ${monthText(data.month)}`);
    if(!sku) fail(r.n, 'SKU', 'Để trống hoặc bị lỗi');
    else if(!SKU_RE.test(sku)) fail(r.n, 'SKU', `"${sku}" không đúng mã SKU 4 chữ hoặc số` + (sku.length !== 4 ? '. Có thể Excel đã đổi mã khi mở file CSV (0012 thành 12): dùng file mẫu Excel' : ''));
    else if(seen.has(sku)) fail(r.n, 'SKU', `${sku} lặp lại, đã có ở dòng ${seen.get(sku)}`);
    else seen.set(sku, r.n);
    numberCols.forEach(c => {
      const cell = cellOf(r, c.name), target = c.kind === 'week' ? row.weeks[c.week] : c.kind === 'stretch' ? row.stretch : row;
      target[c.metric] = null;
      if(cell === undefined){ if(c.kind === 'base') fail(r.n, c.name, 'Để trống. Không có target thì gõ 0'); return; }
      const {v, error} = read(cell);
      if(error) fail(r.n, c.name, error);
      else if(v < 0) fail(r.n, c.name, `Số âm (${v})`);
      else target[c.metric] = v;
    });
    rows.push(row);
  });
  return errors.length ? {errors} : {errors, weeks, rows};
}

// ---------------- preview ----------------
const zero = () => ({unit: 0, gmv: 0, ads: 0, promo: 0});
const addUp = (sum, x) => { METRICS.forEach(m => { sum[m] += x[m] || 0; }); return sum; };

// What the accepted file would change. `parsed` = result of check() without errors.
function preview(parsed, data){
  const visible = new Set(data.skus.filter(s => !s.hidden).map(s => s.sku)), hidden = new Set(data.skus.filter(s => s.hidden).map(s => s.sku));
  const monthly = new Map(data.monthly.map(t => [t.sku, t]));
  const nowOf = sku => { const t = monthly.get(sku) || {}, o = {}; METRICS.forEach(m => { o[m] = Number(t[BASE[m]]) || 0; }); return o; };
  const hasTarget = new Set(data.monthly.filter(t => METRICS.some(m => numOrNull(t[BASE[m]]) !== null)).map(t => t.sku).concat(data.weekly.map(w => w.sku)));

  const filled = parsed.rows.filter(r => !r.empty), kept = filled.filter(r => visible.has(r.sku)), inFile = new Set(filled.map(r => r.sku));
  const missing = [...visible].filter(sku => !inFile.has(sku)).concat([...hidden].filter(sku => hasTarget.has(sku)))
    .map(sku => ({sku, hidden: hidden.has(sku), losing: hasTarget.has(sku), now: nowOf(sku)}))
    .sort((x, y) => y.losing - x.losing || (x.sku < y.sku ? -1 : 1));

  const listed = new Set(inFile);
  const out = parsed.rows.filter(r => !visible.has(r.sku) && SKU_RE.test(r.sku) && (!r.empty || (!listed.has(r.sku) && listed.add(r.sku))))
    .map(r => ({sku: r.sku, row: r.row, hidden: hidden.has(r.sku), unit: r.unit || 0, gmv: r.gmv || 0, ads: r.ads || 0, promo: r.promo || 0}));

  // blank weeks beside filled ones count as 0; a metric with every week blank has no split to compare
  const gaps = [];
  kept.forEach(r => WEEK_METRICS.forEach(m => {
    const typed = r.weeks.map(w => w[m]).filter(v => v !== null);
    if(!typed.length) return;
    const weeks = typed.reduce((s, v) => s + v, 0), gap = +(weeks - r[m]).toFixed(6);
    if(Math.abs(gap) >= 1) gaps.push({sku: r.sku, metric: m, month: r[m], weeks, gap});   // under 1 unit / $1 is rounding
  }));

  return {
    month: data.month, count: kept.length,
    current: [...visible].reduce((s, sku) => addUp(s, nowOf(sku)), zero()),
    next: kept.reduce(addUp, zero()),
    hiddenCurrent: missing.filter(x => x.hidden).reduce((s, x) => addUp(s, x.now), zero()),
    missing, excluded: out, excludedSum: out.reduce(addUp, zero()), gaps,
    ignored: parsed.rows.filter(r => r.extra).map(r => ({row: r.row, sku: r.sku})),
  };
}

// The whole way from the file's bytes: {errors} when rejected, {errors: [], preview} when accepted
function review(bytes, data, XLSX){
  let grid;
  try { grid = readGrid(bytes, XLSX); }
  catch(e){ if(!e.fileError) throw e; return {errors: [{row: null, col: '', reason: e.message}]}; }
  const parsed = check(grid, data);
  return parsed.errors.length ? {errors: parsed.errors} : {errors: [], preview: preview(parsed, data)};
}

return {METRICS, LABEL, monthText, isPastMonth, weekMarks, weekLabel, readWeekLabel, template, toCsv, toXlsx, isZip, readGrid, check, preview, review};
})();
