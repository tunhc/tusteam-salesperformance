// VM deal page: the quote file of the VM (template, reading it back, what is wrong with it) and the ASINs of a closed month with their
// status and who holds them (VmQuote). No DOM, no Supabase; the page is vm-deal.js, the database checks again (supabase_vm_quote.sql).
// Reads a file with TargetFile, needs VmList. Tests: node --test tests/vm-quote.test.mjs
globalThis.VmQuote = (function(){
'use strict';
const TF = globalThis.TargetFile, VL = globalThis.VmList;

// The first seven are those of the VM's own file, in its order, so that its rows can be pasted
const COLS = [['asin', 'ASIN'], ['price', 'Deal price'], ['funding', 'Funding'], ['vrp_missing', 'VRP missing'], ['lowest_price', 'Lowest price'], ['note', 'Note'], ['star_rating', 'Star Rating'],
  ['name', 'Product name'], ['manual_po', 'Manual PO (có / không)'], ['manual_qty', 'Số lượng Manual PO'], ['vrp', 'VRP $'], ['list_price', 'List price'], ['was_price', 'Was price']];
const LABEL = Object.fromEntries(COLS), NEEDED = ['asin', 'price', 'funding'];
const MONEY = ['price', 'funding', 'lowest_price', 'vrp', 'list_price', 'was_price'];   // $ per unit
const YES_NO = {manual_po: [['có', true], ['không', false]], vrp_missing: [['VRP Missing', true], ['VRP Exists', false]]};
const MAX = 1e8, EPS = 1e-6;   // 2.675 is 2.67499… and must round up
const SPT = /spt/i;

// status: [label, badge, held by the leader?]. A SKU without a PIC is always held by the leader
const LEADER = 'Leader';
const STATUS = {waiting: ['Chờ giá VM', 'gray', true], pending: ['Chờ PIC quyết định', 'amber', false], counter: ['PIC trả giá', 'amber', true],
  accepted: ['Đã đồng ý', 'green', true], declined: ['Đã từ chối', 'gray', false], returned: ['Leader trả về', 'red', false]};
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
      status: d.status, holder: holder(d.status, pic), extra: !!d.extra, price: d.price ?? null, funding: d.funding ?? null, round: d.price_round ?? null, noVrp: d.vrp_missing === true, needsReason: !!d.needs_reason,
      lowest: d.lowest_price ?? null, star: d.star_rating || '', note: d.note || '', po: d.manual_po ?? null, qty: d.manual_po ? d.manual_qty ?? null : null, vrp: d.vrp ?? null, list: d.list_price ?? null, was: d.was_price ?? null,
      start: it.start_date || '', end: it.end_date || '', event: it.event_id || null, rev: it.rev || 0, version: d.version ?? null,
      // the last decision, as it was stored: VmDecide.decided() says whether it still holds
      cm3: d.cm3 ?? null, reason: d.cm3_reason || '', numbers: d.numbers || null, units: d.units ?? null, total: d.total_funding ?? null, warnings: d.warnings || [], askPrice: d.ask_price ?? null, askFunding: d.ask_funding ?? null, picNote: d.pic_note || '',
      decidedAt: d.decided_at || null, decidedStart: d.start_date || '', decidedBy: d.decided_by_name || '', group: d.status === 'waiting' ? 'wait' : 'quoted'}; });
}

// rows: term()
function template(XLSX, rows){
  const ws = XLSX.utils.aoa_to_sheet([COLS.map(c => c[1]), ...rows.map(r => COLS.map(([f]) => f === 'asin' ? r.asin : f === 'name' ? r.name : null))]), wb = XLSX.utils.book_new();
  ws['!cols'] = COLS.map(([f, label]) => ({wch: f === 'name' ? 60 : Math.max(12, label.length + 2)}));
  XLSX.utils.book_append_sheet(wb, ws, 'Bao gia VM');
  return wb;
}

// The filled-in file. skus: rows of the table skus; rows: term(); listed: Set of the ASINs on the closed list.
// → {errors: [{row, asin, col, reason}] (row null = the whole file), lines: what save_vm_quote() takes, excluded: [{asin, reason}], extra, noPrice, absent: ASINs,
//    unread: names of columns nobody knows, qtyOnly: ASINs with a quantity and nothing in Manual PO}. The excluded ASINs are not checked.
function review(bytes, skus, rows, listed, XLSX){
  const out = {errors: [], lines: [], excluded: [], extra: [], noPrice: [], absent: [], unread: [], qtyOnly: []}, whole = reason => { out.errors.push({row: null, asin: '', col: '', reason}); return out; };
  let grid;
  try { grid = TF.readGrid(bytes, XLSX); } catch(e){ if(!e.fileError) throw e; return whole(e.message); }
  const [head, ...body] = grid.rows, at = new Map(), names = new Map(COLS.map(([f, l]) => [headerKey(l), f]));
  if(!head) return whole('File trống.');
  head.cells.forEach((text, i) => {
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
      else if(f === 'funding' ? x.v < 0 : !(Math.round(x.v * 100 + EPS) > 0)) fail(f, f === 'funding' ? 'Không được âm' : 'Phải lớn hơn 0');
      else if(x.v >= MAX) fail(f, 'Số quá lớn'); else line[f] = Math.round(x.v * 100 + EPS) / 100;
    }
    const has = f => cell(f) !== undefined;
    if(has('price') !== has('funding')) fail(has('price') ? 'funding' : 'price', has('price') ? 'Có giá mà thiếu funding. Không có funding thì điền 0' : 'Có funding mà thiếu giá');
    if(line.price !== null && line.funding !== null && line.funding > line.price) fail('funding', 'Cao hơn giá deal');
    for(const f in YES_NO){
      const c = cell(f), hit = c === undefined ? null : typeof c === 'object' ? undefined : YES_NO[f].find(([t]) => key(t) === key(c));
      if(hit === undefined) fail(f, `Chỉ nhận "${YES_NO[f][0][0]}", "${YES_NO[f][1][0]}" hoặc để trống`);
      line[f] = hit ? hit[1] : null;
    }
    const q = has('manual_qty') ? number(cell('manual_qty')) : {v: null};
    if(q.error || (q.v !== null && !(Number.isInteger(q.v) && q.v >= 0 && q.v < 1e9))) fail('manual_qty', q.error || 'Phải là số nguyên từ 0 trở lên');
    line.manual_qty = q.error ? null : q.v;
    for(const f of ['note', 'star_rating']){ const c = cell(f); line[f] = c === undefined || typeof c === 'object' ? null : tidy(c).slice(0, f === 'note' ? 2000 : 200); }
    if(out.errors.length > before && seen.get(asin) !== r.n) continue;   // the repeated one is counted once
    out.lines.push(line);
    if(!listed.has(asin)) out.extra.push(asin);
    if(!has('price') && !has('funding')) out.noPrice.push(asin);
    if(line.manual_qty && line.manual_po === null && !rows.some(t => t.asin === asin && t.po)) out.qtyOnly.push(asin);
  }
  out.absent = rows.filter(t => !seen.has(t.asin)).map(t => t.asin);
  out.errors.sort((a, b) => a.row - b.row);
  return out;
}

return {COLS, STATUS, LEADER, holder, term, template, review, asinOf};
})();
