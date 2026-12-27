// VM deal page: the quote file of the VM (template, reading it back, what is wrong with it) and the ASINs of a closed month with their
// status and who holds them (VmQuote). No DOM, no Supabase; the page is vm-deal.js, the database checks again (supabase_vm_quote.sql).
// Reads a file with TargetFile, needs VmList. Tests: node --test tests/vm-quote.test.mjs
globalThis.VmQuote = (function(){
'use strict';
const TF = globalThis.TargetFile, VL = globalThis.VmList;

// The first six are those of the VM's own file, in its order; its Star Rating is not read. The template has them and Manual PO. The others are read when somebody adds them
const COLS = [['asin', 'ASIN'], ['price', 'Deal price'], ['funding', 'Funding'], ['vrp_missing', 'VRP missing'], ['lowest_price', 'Lowest price'], ['note', 'Note'],
  ['name', 'Product name'], ['manual_po', 'Manual PO (ghi "có" nếu có)'], ['manual_qty', 'Số lượng Manual PO'], ['vrp', 'VRP $'], ['list_price', 'List price'], ['was_price', 'Was price']];
const TEMPLATE = COLS.filter(([f], i) => i < 6 || f === 'manual_po'), IGNORED = ['star rating'];
const LABEL = Object.fromEntries(COLS), NEEDED = ['asin', 'price', 'funding'];
const MONEY = ['price', 'funding', 'lowest_price', 'vrp', 'list_price', 'was_price'];   // $ per unit
const YES_NO = {manual_po: [['có', true], ['không', false], ['.', true]], vrp_missing: [['VRP Missing', true], ['VRP Exists', false]]};
const MAX = 1e8, EPS = 1e-6;   // 2.675 is 2.67499… and must round up
const SPT = /spt/i;

// status: [label, badge, held by the leader?]. A SKU without a PIC is always held by the leader
const LEADER = 'Leader';
const STATUS = {waiting: ['Chờ giá VM', 'gray', true], pending: ['Chờ PIC quyết định', 'amber', false], counter: ['PIC trả giá', 'amber', true],
  accepted: ['Đã đồng ý', 'green', true], declined: ['Đã từ chối', 'gray', false], returned: ['Leader trả về', 'red', false]};
// what the lock of the month made of an ASIN (vm_deal_asins.final): label, badge. From then on the leader holds all of them
const FINAL = {run: ['Sẽ chạy', 'green'], skip: ['Không chạy', 'gray'], wait: ['Manual PO, chờ giá VM', 'amber']}, LABELS = {...STATUS, ...FINAL};
const DECISIONS = ['accept', 'counter', 'decline'];   // decide_vm_deal()
// "Đang chờ ai": who the next step of an ASIN waits for, '' = nobody. Not the holder in two cases: the VM while there is no price, and nobody once it was declined or locked
const awaits = r => r.final ? r.final === 'wait' || (r.final === 'run' && r.needsReason) ? LEADER : '' : r.status === 'waiting' ? 'VM' : r.status === 'declined' ? '' : r.holder;
const holder = (status, pic) => STATUS[status][2] || pic === VL.NOBODY ? LEADER : pic;

const tidy = v => String(v).normalize('NFC').replace(/\s+/g, ' ').trim();
const key = v => tidy(v).toLowerCase();
const headerKey = v => key(v).replace(/^(manual po) ?\(.*\)$/, '$1');   // "Manual PO" is enough; "Funding (%)" is not Funding
const asinOf = v => String(v ?? '').trim().toUpperCase();

// The ASINs of a closed month, one row each. deals: rows of vm_deal_asins, empty before the first quote: then those of the closed list, all waiting.
// lines: VmList.closed(); skus: Map sku → row of the table skus: PIC and product line are those of now
function term(deals, lines, items, skus){
  const from = new Map(lines.map(l => [l.sku, l]));
  const rows = deals.length ? deals : VL.perAsin(lines).map(l => ({asin: asinOf(l.asin), sku: l.sku, status: 'waiting'}));
  return rows.map(d => { const s = skus.get(d.sku), l = from.get(d.sku) || {}, it = items.get(d.sku) || {}, pic = (s ? s.pic : l.pic) || VL.NOBODY;
    return {sku: d.sku, asin: d.asin, name: (s ? s.product_name : l.name) || '', pic, pl: (s ? s.main_pl : l.pl) || '', subPl: (s ? s.sub_pl : l.subPl) || '', lifecycle: (s ? s.lifecycle : l.lifecycle) || '', channel: (s ? s.channel : l.channel) || '',
      status: d.status, final: d.final || '', state: d.final || d.status, holder: d.final ? LEADER : holder(d.status, pic), extra: !!d.extra, price: d.price ?? null, funding: d.funding ?? null, round: d.price_round ?? null, noVrp: d.vrp_missing === true, needsReason: !!d.needs_reason,
      lowest: d.lowest_price ?? null, note: d.note || '', po: d.manual_po ?? null, qty: d.manual_po ? d.manual_qty ?? null : null, vrp: d.vrp ?? null, list: d.list_price ?? null, was: d.was_price ?? null,
      // the days of one that runs after the lock are its own: the leader may have chosen them
      start: (d.final === 'run' ? d.start_date : it.start_date) || '', end: (d.final === 'run' ? d.end_date : it.end_date) || '', event: (d.final ? d.event_id : it.event_id) || null, eventName: (d.final && d.event_name) || '', rev: it.rev || 0, version: d.version ?? null,
      // the last decision, as it was stored: VmDecide.decided() says whether it still holds
      cm3: d.cm3 ?? null, reason: d.cm3_reason || '', numbers: d.numbers || null, units: d.units ?? null, total: d.total_funding ?? null, warnings: d.warnings || [], askPrice: d.ask_price ?? null, askFunding: d.ask_funding ?? null, picNote: d.pic_note || '',
      decidedAt: d.decided_at || null, decidedStart: d.start_date || '', decidedBy: d.decided_by_name || '', decidedRound: d.decided_round ?? null,
      returnReason: d.status === 'returned' ? d.return_reason || '' : '', returnedAt: d.returned_at || null, returnedBy: d.returned_by_name || '', 
      finalWhy: d.final_reason || '', finalAt: d.final_at || null, finalBy: d.final_by_name || '', gmv: d.gmv ?? null, group: d.final ? {run: 'run', skip: 'skip', wait: 'late'}[d.final] : d.status === 'waiting' ? 'wait' : 'quoted'}; });
}

// What the earlier rounds say about each ASIN. rows: term(); lines: rows of vm_quote_lines with a price; log: rows of vm_list_changes, oldest first, as vm-deal.js reads
// them: {action, asin, round, price, funding} of a decision (the price asked for), {action: 'ask_file', round, items, changed_at, changed_by_name} of a file for the VM.
// → rows with prev: the round with a price before the latest one; asked: what the PIC asked for before the latest round, and did not take back in that round;
//   sent: the ASIN in the last file made since its latest price, sentChanged: the PIC asks for something else now, or for nothing;
//   before: the price and funding the last decision was made on, newPrice: the VM has another one by now
function follow(rows, lines, log){
  const priced = new Map(), last = new Map(), files = log.filter(c => c.action === 'ask_file');
  lines.forEach(l => { if(!priced.has(l.asin)) priced.set(l.asin, []); priced.get(l.asin).push(l); });
  log.forEach(c => { if(DECISIONS.includes(c.action)) last.set(c.asin + ' ' + c.round, c); });   // the last one of a round counts
  const same = (a, b) => a.price === b.price && a.funding === b.funding, top = a => a.reduce((x, y) => !x || y.round_no > x.round_no ? y : x, null);
  return rows.map(r => {
    const mine = priced.get(r.asin) || [], prev = top(mine.filter(l => l.round_no < r.round)), was = mine.find(l => l.round_no === r.decidedRound) || null;
    let asked = null; for(let n = (r.round || 0) - 1; n > 0 && !asked; n--){ const c = last.get(r.asin + ' ' + n); if(c && c.action === 'counter') asked = {price: c.price, funding: c.funding, round: n}; }
    const file = r.round === null ? null : [...files].reverse().find(f => f.round >= r.round && f.items.some(i => i.asin === r.asin)), item = file && file.items.find(i => i.asin === r.asin);
    return {...r, prev: prev && {price: prev.price, funding: prev.funding, round: prev.round_no}, asked, sent: item ? {price: item.price, funding: item.funding, at: file.changed_at, by: file.changed_by_name || ''} : null,
      sentChanged: !!item && !r.final && !(r.status === 'counter' && same(item, {price: r.askPrice, funding: r.askFunding})), before: was && {price: was.price, funding: was.funding}, newPrice: !!was && !same(was, r)};
  });
}
// +$1.00, −$1.00
const diff = (now, then) => { const c = Math.round(now * 100) - Math.round(then * 100); return (c > 0 ? '+' : c < 0 ? '−' : '') + '$' + Math.abs(c / 100).toFixed(2); };

// The file for the VM with what the PICs ask for: these four columns and nothing else, it leaves the company. lines: take_vm_counters()
const ASK_COLS = ['ASIN', 'Product name', 'Deal price', 'Funding ($ per unit)'];
function askFile(XLSX, lines){
  const ws = XLSX.utils.aoa_to_sheet([ASK_COLS, ...lines.map(l => [l.asin, l.name, l.price, l.funding])]), wb = XLSX.utils.book_new();
  lines.forEach((l, i) => ['C', 'D'].forEach(c => { ws[c + (i + 2)].z = '0.00'; }));
  ws['!cols'] = [{wch: 14}, {wch: 70}, {wch: 12}, {wch: 20}];
  XLSX.utils.book_append_sheet(wb, ws, 'ASIN');
  return wb;
}

// The ASINs the template is filled in with: every one for the first round, afterwards those that wait for the VM. rows: term()
const toQuote = (rows, rounds) => rounds ? rows.filter(r => r.status === 'counter' || r.status === 'waiting') : rows;
// rows: toQuote()
function template(XLSX, rows){
  const ws = XLSX.utils.aoa_to_sheet([TEMPLATE.map(c => c[1]), ...rows.map(r => [r.asin])]), wb = XLSX.utils.book_new();
  ws['!cols'] = TEMPLATE.map(([f, label]) => ({wch: f === 'note' ? 40 : Math.max(14, label.length + 2)}));
  XLSX.utils.book_append_sheet(wb, ws, 'Bao gia VM');
  return wb;
}

// The filled-in file. skus: rows of the table skus; rows: term(); listed: Set of the ASINs on the closed list.
// → {errors: [{row, asin, col, reason}] (row null = the whole file), lines: what save_vm_quote() takes, excluded: [{asin, reason}], extra, noPrice, absent: ASINs,
//    unread: names of columns nobody knows, qtyOnly: ASINs with a quantity and nothing in Manual PO, high: ASINs whose funding is above the price}. The excluded ASINs are not checked.
function review(bytes, skus, rows, listed, XLSX){
  const out = {errors: [], lines: [], excluded: [], extra: [], noPrice: [], absent: [], unread: [], qtyOnly: [], high: []}, whole = reason => { out.errors.push({row: null, asin: '', col: '', reason}); return out; };
  let grid;
  try { grid = TF.readGrid(bytes, XLSX); } catch(e){ if(!e.fileError) throw e; return whole(e.message); }
  const [head, ...body] = grid.rows, at = new Map(), names = new Map(COLS.map(([f, l]) => [headerKey(l), f]));
  if(!head) return whole('File trống.');
  head.cells.forEach((text, i) => {
    if(typeof text !== 'object' && IGNORED.includes(headerKey(text))) return;
    const f = typeof text === 'object' ? undefined : names.get(headerKey(text));
    if(!f) out.unread.push(typeof text === 'object' ? '(lỗi)' : tidy(text)); else if(at.has(f)) out.errors.push({row: head.n, asin: '', col: LABEL[f], reason: 'Cột lặp lại'}); else at.set(f, i);
  });
  NEEDED.filter(f => !at.has(f)).forEach(f => out.errors.push({row: head.n, asin: '', col: LABEL[f], reason: `Thiếu cột ${LABEL[f]} ở dòng đầu`}));
  if(out.errors.length) return out;

  // 1. what is not ours goes out first
  const team = new Map();   // ASIN → may it be in a VM deal?
  skus.forEach(s => { const a = asinOf(s.asin); if(a) team.set(a, team.get(a) || !SPT.test(s.channel || '')); });
  const kept = [], gone = new Set();
  for(const r of body){
    const cell = f => r.cells[at.get(f)], raw = cell('asin'), asin = typeof raw === 'object' ? '' : asinOf(raw);
    if(!asin){ if(raw !== undefined || COLS.some(([f]) => f !== 'name' && cell(f) !== undefined)) out.errors.push({row: r.n, asin: '', col: LABEL.asin, reason: raw === undefined ? 'Thiếu ASIN' : 'Ô bị lỗi trong Excel'}); continue; }
    if(team.get(asin)) kept.push({r, asin, cell});
    else if(!gone.has(asin)){ gone.add(asin); out.excluded.push({asin, reason: team.has(asin) ? 'Chỉ thuộc SKU kênh SPT' : 'Không có trên dashboard'}); }
  }
  if(!kept.length && !gone.size && !out.errors.length) return whole('File không có dòng ASIN nào.');

  // 2. the rest, cell by cell
  const number = TF.numberReader(kept.flatMap(k => [...MONEY, 'manual_qty'].map(k.cell)).filter(v => typeof v === 'string' && !v.includes('%')), grid.delim), seen = new Map();
  for(const {r, asin, cell} of kept){
    const line = {asin}, before = out.errors.length, fail = (f, reason) => out.errors.push({row: r.n, asin, col: LABEL[f], reason});
    if(seen.has(asin)) fail('asin', `ASIN lặp lại, đã có ở dòng ${seen.get(asin)}`); else seen.set(asin, r.n);
    for(const f of MONEY){
      const c = cell(f); line[f] = null;
      if(c === undefined) continue;
      if((r.percent || []).includes(at.get(f)) || (typeof c === 'string' && c.includes('%'))){ fail(f, `Đang ghi bằng %. Điền ${f === 'funding' ? 'funding ' : ''}bằng $ mỗi unit`); continue; }
      const x = number(c);
      if(x.error) fail(f, x.error);
      else if(f === 'lowest_price' && x.v === 0) continue;   // how the VM writes that there is none
      else if(f === 'funding' ? x.v < 0 : !(Math.round(x.v * 100 + EPS) > 0)) fail(f, f === 'funding' ? 'Không được âm' : 'Phải lớn hơn 0');
      else if(x.v >= MAX) fail(f, 'Số quá lớn'); else line[f] = Math.round(x.v * 100 + EPS) / 100;
    }
    const has = f => cell(f) !== undefined;
    if(has('price') !== has('funding')) fail(has('price') ? 'funding' : 'price', has('price') ? 'Có giá mà thiếu funding. Không có funding thì điền 0' : 'Có funding mà thiếu giá');
    for(const f in YES_NO){
      const c = cell(f), hit = c === undefined ? null : typeof c === 'object' ? undefined : YES_NO[f].find(([t]) => key(t) === key(c));
      if(hit === undefined) fail(f, f === 'manual_po' ? 'Ghi "có" nếu có Manual PO, không có thì để trống' : `Chỉ nhận "${YES_NO[f][0][0]}", "${YES_NO[f][1][0]}" hoặc để trống`);
      line[f] = hit ? hit[1] : null;
    }
    const q = has('manual_qty') ? number(cell('manual_qty')) : {v: null};
    if(q.error || (q.v !== null && !(Number.isInteger(q.v) && q.v >= 0 && q.v < 1e9))) fail('manual_qty', q.error || 'Phải là số nguyên từ 0 trở lên');
    line.manual_qty = q.error ? null : q.v;
    const note = cell('note'); line.note = note === undefined || typeof note === 'object' ? null : tidy(note).slice(0, 2000);
    if(out.errors.length > before && seen.get(asin) !== r.n) continue;   // the repeated one is counted once
    out.lines.push(line);
    if(!listed.has(asin)) out.extra.push(asin);
    if(!has('price') && !has('funding')) out.noPrice.push(asin);
    if(line.price !== null && line.funding > line.price) out.high.push(asin);   // more than half off: it happens, and it is worth a look
    if(line.manual_qty && line.manual_po === null && !rows.some(t => t.asin === asin && t.po)) out.qtyOnly.push(asin);
  }
  out.absent = rows.filter(t => !seen.has(t.asin)).map(t => t.asin);
  out.errors.sort((a, b) => a.row - b.row);
  return out;
}

return {COLS, STATUS, FINAL, LABELS, LEADER, DECISIONS, holder, awaits, term, follow, diff, askFile, toQuote, template, review, asinOf};
})();
