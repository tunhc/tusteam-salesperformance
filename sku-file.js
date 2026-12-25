// SKU list rules of the pages Chỉnh PIC and Chỉnh SKU: the CSV template, the uploaded file, and what a set of edits does to the
// product lines. Pure logic: no DOM, no Supabase, so tests/sku-file.test.mjs runs exactly this code. The page is
// sku-list.js; the database checks the same rules again (supabase_sku_edit.sql). Reads a file with TargetFile.
//
// `data` = what sku_list() returned: {skus: [{sku, product_name, …}], pics: [], lifecycles: []}
// `who`  = {lead: true} for a leader or manager, {pic: 'name'} for a PIC
globalThis.SkuFile = (function(){
'use strict';
const TF = globalThis.TargetFile;
const COLS = [['SKU', 'sku'], ['Tên sản phẩm', 'product_name'], ['ASIN', 'asin'], ['Main PL', 'main_pl'], ['Old PL', 'sub_pl'], ['Category', 'category'],
  ['PIC', 'pic'], ['Lifecycle', 'lifecycle'], ['Selling type', 'selling_type'], ['Kênh', 'channel'], ['RRP', 'rrp']];
const LABEL = Object.fromEntries(COLS.map(([l, f]) => [f, l]));
const FIELDS = COLS.map(c => c[1]).slice(1);
const NEEDED = ['product_name', 'asin', 'main_pl', 'pic'];   // of a new SKU
// Names tab Market knows some of its lines by (LINE_SKUS in market.js; a test keeps the two the same)
const MARKET_NAMES = {main_pl: ['Tricep Ropes', 'Special Shape Kettlebells', 'Adjustable Kettlebells', 'Cement - Adjustable Dumbbells', 'Adjustable Dumbbells', 'Standard Balance Pads', 'Rocker Wooden Balance Board'],
  sub_pl: ['Kettlebell Soft', 'Cement Dumbbell', 'Dumbbell Adjustable']};
const usedByMarket = (field, v) => (MARKET_NAMES[field] || []).includes(v) || (field === 'sub_pl' && /neoprene/i.test(v || ''));

const tidy = v => String(v).normalize('NFC').replace(/\s+/g, ' ').trim();
const key = v => tidy(v || '').toLowerCase();   // the same name whatever the capitals and spaces
const same = (field, a, b) => field === 'rrp' ? (a === null || a === undefined ? null : +a) === (b === null || b === undefined ? null : +b) : (a || null) === (b || null);
const distinct = list => [...new Set(list)];
const plText = pl => pl || '(chưa có Main PL)';

function template(data, who){
  return [COLS.map(c => c[0])].concat(data.skus.filter(s => who.lead || s.pic === who.pic).map(s => COLS.map(([, f]) => s[f] === undefined || s[f] === '' ? null : s[f])));
}

// rows: [{n: line in the file (null = from a form), sku, v: {field: value, null = cleared; a field left out = kept}}]
// → {errors: [{row, col, reason}]} or {errors: [], changes, adds, lines}, changes and adds as save_sku_changes() takes them.
// lines = {pics: [{pl, from, to, n}] whole lines that get another PIC, fresh: names no SKU has now, gone: names no SKU keeps}
function plan(rows, data, who){
  const errors = [], fail = (r, col, reason) => errors.push({row: r.n, sku: r.sku, col, reason});
  const bySku = new Map(data.skus.map(s => [s.sku, s])), after = new Map(data.skus.map(s => [s.sku, {...s}])), seen = new Set(), ok = [];
  for(const r of rows){
    const cur = bySku.get(r.sku);
    if(!/^[0-9A-Z]{4}$/.test(r.sku)){ fail(r, 'SKU', r.sku ? `"${r.sku}" không phải mã SKU (4 chữ hoặc số). Excel có thể đã đổi mã này thành số` : 'Thiếu mã SKU'); continue; }
    if(seen.has(r.sku)){ fail(r, 'SKU', 'SKU lặp lại'); continue; }
    seen.add(r.sku);
    const v = {};
    for(const f of FIELDS) if(r.v[f] !== undefined && !(cur && same(f, cur[f], r.v[f]))) v[f] = r.v[f];
    if(!cur && !who.lead){ fail(r, 'SKU', 'Không có trên dashboard. SKU mới cần leader hoặc manager thêm'); continue; }
    if(cur && !who.lead && Object.keys(v).length){
      if(cur.pic !== who.pic){ fail(r, 'SKU', 'SKU này không thuộc bạn'); continue; }
      const other = Object.keys(v).filter(f => f !== 'lifecycle');
      if(other.length){ other.forEach(f => fail(r, LABEL[f], 'PIC chỉ đổi được lifecycle')); continue; }
    }
    const bad = errors.length;
    if(!cur) NEEDED.filter(f => f !== 'pic' && !v[f]).forEach(f => fail(r, LABEL[f], 'SKU mới cần có ' + LABEL[f]));
    for(const f of [...NEEDED, 'lifecycle']) if(cur && v[f] === null) fail(r, LABEL[f], 'Không được để trống');
    if(v.asin && !/^[A-Z0-9]{10}$/.test(v.asin)) fail(r, 'ASIN', `"${v.asin}" không phải ASIN (10 chữ hoặc số)`);
    if(v.pic && !data.pics.includes(v.pic)) fail(r, 'PIC', `"${v.pic}" không có trong danh sách: ${data.pics.join(', ')}`);
    if(v.lifecycle && !data.lifecycles.includes(v.lifecycle)) fail(r, 'Lifecycle', `"${v.lifecycle}" không có trong danh sách: ${data.lifecycles.join(', ')}`);
    if(v.rrp !== undefined && v.rrp !== null && !(v.rrp >= 0 && v.rrp < 1e6)) fail(r, 'RRP', 'Phải là số từ 0 trở lên');
    for(const f of ['product_name', 'main_pl', 'sub_pl', 'category', 'selling_type', 'channel']) if(v[f] && v[f].length > 200) fail(r, LABEL[f], 'Dài quá 200 ký tự');
    if(errors.length > bad) continue;
    ok.push({r, cur, v});
    after.set(r.sku, {...(cur || {sku: r.sku}), ...v});
  }
  if(errors.length) return {errors};

  // the PIC goes with the line. stay = its SKUs now that stay in it, join = new or moved here
  const plOf = s => s.main_pl || '', now = new Map(), touched = new Map();
  data.skus.forEach(s => { const pl = plOf(s); if(!now.has(pl)) now.set(pl, []); now.get(pl).push(s); });
  for(const x of ok){ const pl = plOf(after.get(x.r.sku)), joins = !x.cur || plOf(x.cur) !== pl; if(joins || x.v.pic){ if(!touched.has(pl)) touched.set(pl, {join: [], stay: []}); touched.get(pl)[joins ? 'join' : 'stay'].push(x); } }
  const pics = [];
  for(const [pl, t] of touched){
    const stay = (now.get(pl) || []).filter(s => plOf(after.get(s.sku)) === pl), had = distinct(stay.map(s => s.pic)), asked = distinct(t.stay.map(x => x.v.pic));
    if(asked.length > 1){ t.stay.forEach(x => fail(x.r, 'PIC', `Product Line ${plText(pl)} có nhiều PIC trong file: ${asked.join(', ')}. Mỗi line chỉ có một PIC`)); continue; }
    if(!stay.length){   // a new name: the SKUs bring the PIC
      const brought = distinct(t.join.map(x => after.get(x.r.sku).pic || ''));
      if(brought.length > 1) t.join.forEach(x => fail(x.r, 'PIC', `Product Line mới ${plText(pl)} cần một PIC, đang có: ${brought.map(p => p || '(trống)').join(', ')}`));
      else if(!brought[0]) t.join.forEach(x => fail(x.r, 'PIC', `Product Line mới ${plText(pl)} cần có PIC`));
      continue;
    }
    const to = asked[0] || (had.length === 1 ? had[0] : null);   // null = the line has several and keeps them
    for(const x of t.join){
      const mine = after.get(x.r.sku);
      if(to ? x.v.pic && x.v.pic !== to : !had.includes(mine.pic))
        fail(x.r, 'PIC', to ? `Product Line ${plText(pl)} do ${to} giữ. Để trống ô PIC, hoặc đổi PIC cho cả line` : `Product Line ${plText(pl)} đang có nhiều PIC (${had.join(', ')}). Chọn một PIC cho line trước`);
      else if(to) mine.pic = to;
    }
    if(asked.length){ stay.forEach(s => { after.get(s.sku).pic = to; }); if(had.some(p => p !== to)) pics.push({pl, from: had, to, n: stay.length}); }
  }
  // one ASIN per SKU
  const asins = new Map(); after.forEach(s => { if(s.asin) asins.set(s.asin, [...(asins.get(s.asin) || []), s.sku]); });
  ok.filter(x => x.v.asin && asins.get(x.v.asin).length > 1).forEach(x => fail(x.r, 'ASIN', `${x.v.asin} đang dùng cho SKU ${asins.get(x.v.asin).filter(s => s !== x.r.sku).join(', ')}`));
  if(errors.length) return {errors};

  const changes = [], adds = [];
  after.forEach((s, sku) => { const cur = bySku.get(sku);
    if(!cur) adds.push(Object.fromEntries([['sku', sku], ...FIELDS.map(f => [f, s[f] === undefined ? null : s[f]])]));
    else FIELDS.forEach(f => { if(!same(f, cur[f], s[f])) changes.push({sku, field: f, from: cur[f] === undefined ? null : cur[f], to: s[f] === undefined ? null : s[f]}); }); });
  const left = new Set([...after.values()].map(plOf));
  return {errors: [], changes, adds, lines: {pics, fresh: [...left].filter(pl => pl && !now.has(pl)), gone: [...now.keys()].filter(pl => pl && !left.has(pl))}};
}

// The uploaded file → the same result as plan(). Only the SKU column is needed: a column or a cell left out keeps what is stored.
function review(bytes, data, who, XLSX){
  const whole = reason => ({errors: [{row: null, col: '', reason}]});
  let grid;
  try { grid = TF.readGrid(bytes, XLSX); } catch(e){ if(!e.fileError) throw e; return whole(e.message); }
  const [head, ...body] = grid.rows;
  if(!head || !body.length) return whole('File không có dòng SKU nào.');
  const errors = [], at = new Map(), names = new Map(COLS.map(([l, f]) => [key(l), f]));
  for(let i = 0; i < head.cells.length; i++){
    const text = head.cells[i]; if(text === undefined) continue;
    const f = names.get(key(text));
    if(!f) errors.push({row: head.n, col: tidy(text), reason: 'Cột này không có trong file mẫu'});
    else if(at.has(f)) errors.push({row: head.n, col: LABEL[f], reason: 'Cột lặp lại'});
    else at.set(f, i);
  }
  if(!at.has('sku')) errors.push({row: head.n, col: 'SKU', reason: 'Thiếu cột SKU ở dòng đầu'});
  if(errors.length) return {errors};
  const rrpText = body.map(r => r.cells[at.get('rrp')]).filter(v => typeof v === 'string'), number = TF.numberReader(rrpText, grid.delim);
  // a name typed with other capitals or spaces is the one already in use
  const known = (list, v) => list.find(x => key(x) === key(v)) || v, lines = distinct(data.skus.map(s => s.main_pl).filter(Boolean));
  const rows = body.map(r => {
    const v = {}, sku = r.cells[at.get('sku')];
    for(const [f, i] of at){
      const c = r.cells[i]; if(f === 'sku' || c === undefined) continue;
      if(typeof c === 'object'){ errors.push({row: r.n, col: LABEL[f], reason: 'Ô bị lỗi trong Excel'}); continue; }
      if(f === 'rrp'){ const x = number(c); if(x.error) errors.push({row: r.n, col: 'RRP', reason: x.error}); else v.rrp = +x.v.toFixed(4); continue; }
      const t = tidy(c);
      if(f === 'asin') v.asin = t.toUpperCase();
      else if(f === 'pic') v.pic = known(data.pics, t);
      else if(f === 'lifecycle') v.lifecycle = known(data.lifecycles, t);
      else if(f === 'main_pl'){ v.main_pl = known(lines, t); if(!lines.includes(v.main_pl)) lines.push(v.main_pl); }
      else v[f] = t;
    }
    return {n: r.n, sku: sku === undefined || typeof sku === 'object' ? '' : tidy(sku).toUpperCase(), v};
  });
  const p = plan(rows, data, who);
  return errors.length || p.errors.length ? {errors: errors.concat(p.errors).sort((a, b) => a.row - b.row)} : p;
}

// ---------------- cost (table cm3_cost_stack, saved by supabase_sku_cost.sql, which checks the same rules again) ----------------
// The lane and the RRP of the cost are not the channel and the RRP of the SKU: they always carry their own names
const COST = [['lane', 'Lane tính cost'], ['fob', 'FOB'], ['duty_pct', 'Thuế %'], ['weight_lb', 'Cân nặng (lb)'], ['cbm', 'CBM'], ['sell_in', 'Sell-in'], ['rrp', 'RRP tính cost']];
const COST_LABEL = Object.fromEntries(COST), MISSING = {lane: 'lane tính cost', RRP: 'RRP tính cost'};
const plain = v => (+v).toFixed(8).replace(/\.?0+$/, '');   // 0.00000005, not 5e-8

// s = a row of sku_list(), cost = its row of sku_costs() or undefined, DC = DealCalc (deal-calc.js)
// → missing: names of what its CM3 lacks; page: typed on the page; canEdit: this person may type it. A complete cost of the file is changed in the file
function costState(s, cost, who, DC){
  const missing = DC.missingCost(cost || null, s.channel).map(m => MISSING[m] || m), page = !!cost && cost.source === DC.PAGE;
  return {missing, page, canEdit: (!!who.lead || (!!who.pic && s.pic === who.pic)) && (page || missing.length > 0)};
}
// what the form opens with, as text: the stored values, and the lane of the SKU's channel when the cost has none
function costForm(s, cost, DC){
  const k = cost || {}, channel = String(s.channel || '').trim().toUpperCase(), num = v => +v > 0 ? plain(v) : '';
  return {lane: DC.laneOf(k, s.channel) || DC.LANES.find(l => channel.startsWith(l)) || '', fob: num(k.fob), duty_pct: k.duty === null || k.duty === undefined ? '' : plain(k.duty * 100),
    weight_lb: num(k.weight_lb), cbm: num(k.cbm), rrp: num(k.asp_canon), sell: Object.fromEntries(DC.LANES.map(l => [l, num(k[DC.REV[l]])]))};
}
// typed = {lane, fob, duty_pct, weight_lb, cbm, sell_in, rrp} as typed → {errors: [{field, col, reason}]}
// or {errors: [], send: what save_sku_cost() takes, cost: the row it will store, given the one that is there (stored)}
function checkCost(typed, stored, DC){
  const errors = [], send = {}, lane = DC.LANES.includes(typed.lane) ? typed.lane : null;
  if(lane) send.lane = lane; else errors.push({field: 'lane', col: COST_LABEL.lane, reason: 'chọn DI, DS hoặc SPT'});
  for(const [f, label] of COST.slice(1)){
    const t = tidy(typed[f] ?? '').replace(/^(\d+),(\d+)$/, '$1.$2');   // a decimal comma
    const reason = !t ? 'chưa có số' : !/^\d{1,6}(\.\d{1,8})?$/.test(t) ? (/^-\s*\d/.test(t) ? (f === 'duty_pct' ? 'không được âm' : 'phải lớn hơn 0') : 'phải là số, ví dụ 12.5 (tối đa 6 chữ số và 8 số lẻ)')
      : f === 'duty_pct' ? (+t >= 100 ? 'phải nhỏ hơn 100' : '') : +t === 0 ? 'phải lớn hơn 0' : '';
    if(reason) errors.push({field: f, col: f === 'sell_in' && lane ? label + ' ' + lane : label, reason}); else send[f] = t;
  }
  if(errors.length) return {errors};
  const n = f => +send[f];
  return {errors, send, cost: {...stored, lane, fob: n('fob'), duty: +(n('duty_pct') / 100).toFixed(10), weight_lb: n('weight_lb'), cbm: n('cbm'), asp_canon: n('rrp'), [DC.REV[lane]]: n('sell_in'), source: DC.PAGE}};
}
const sameCost = (a, b) => !!a && !!b && a.source === b.source && a.lane === b.lane && ['fob', 'duty', 'weight_lb', 'cbm', 'asp_canon', 'rev_di', 'rev_ds', 'rev_spt'].every(f => (a[f] ?? null) === (b[f] ?? null));

return {COLS, LABEL, FIELDS, MARKET_NAMES, usedByMarket, tidy, key, template, plan, review, COST_LABEL, costState, costForm, checkCost, sameCost};
})();
