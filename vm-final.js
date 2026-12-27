// VM deal page: what locking a month does to each of its ASINs, and the final file for the VM (VmFinal). No DOM, no Supabase; the dialogs are in vm-lock.js, the
// database works the result out again and stores it (lock_vm_month in supabase_vm_final.sql).
// Needs VmList, VmQuote and DealRules. Tests: node --test tests/vm-final.test.mjs
globalThis.VmFinal = (function(){
'use strict';
const VL = globalThis.VmList, DR = globalThis.DealRules;

const HANGING = 'Còn treo lúc khóa', WHY = {waiting: 'VM chưa báo giá', declined: 'PIC từ chối'};
// row: VmQuote.term() → {final, why: of one that does not run}. A Manual PO runs whatever its status is, once it has a price
const result = r => r.status === 'accepted' || (r.po && r.price !== null) ? {final: 'run', why: ''} : r.po ? {final: 'wait', why: ''} : {final: 'skip', why: WHY[r.status] || HANGING};
const OPEN = ['pending', 'counter', 'returned', 'waiting'];   // nobody has said yes or no
// Vendor Central deals on a day of this VM deal
const clashes = (row, vc) => row.start ? DR.overlaps(vc, {sku: row.sku, start_date: row.start, end_date: row.end, status: 'New'}, null) : [];

// The step before the lock. rows: VmQuote.term(); vc: rows of deal_plan; chosen: Map sku → {start, end} the leader has typed for a SKU without dates
// → {all: [{row, final, why, open, start, end, noDate, past, clash}], run, skip, wait: the same by result, open, noDates: SKUs, held: [[who they wait for (VmQuote.awaits), how many]] of the open ones}
function plan(rows, vc, today, chosen = new Map()){
  const all = rows.map(row => { const {final, why} = result(row), dated = !!row.start, own = !dated && final === 'run' && chosen.get(row.sku) || {}, start = row.start || own.start || '', end = row.end || own.end || '';
    return {row, final, why, open: OPEN.includes(row.status), start, end, noDate: final === 'run' && !dated, past: final === 'run' && !!start && start < today, clash: start && end ? clashes({...row, start, end}, vc) : []}; });
  const of = f => all.filter(x => x.final === f), open = all.filter(x => x.open), held = new Map();
  open.forEach(x => { const w = globalThis.VmQuote.awaits(x.row); held.set(w, (held.get(w) || 0) + 1); });
  return {all, run: of('run'), skip: of('skip'), wait: of('wait'), open, noDates: [...new Set(all.filter(x => x.noDate).map(x => x.row.sku))], held: [...held].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'))};
}
// what lock_vm_month() takes. now: Map asin → {numbers, warnings} of a Manual PO nobody accepted, or {numbers} of an accepted ASIN that lacked some
const items = (p, now) => p.all.map(x => ({asin: x.row.asin, version: x.row.version, ...(x.noDate ? {start: x.start, end: x.end} : {}), ...(now.get(x.row.asin) || {})}));

// The numbers an accepted ASIN lacked when it was accepted and that can be worked out now: {numbers}, null = still none. Every other number stays.
// {loss: CM3} = it runs at a loss and nobody gave a reason. The page sends such an ASIN back to its PIC before the step opens, so this one could not be saved; the step names it
function fill(row, facts, DC, cm3Calc){
  if(!row.numbers || !row.numbers.missing.length) return null;
  const r = DR.fill({...row.numbers, sku: row.sku, type: 'VM Deal', price: row.price, funding: row.funding, start_date: row.start, end_date: row.end}, facts, DC, cm3Calc);
  if(!r.more) return null;
  if(row.numbers.cm3_deal === null && r.row.cm3_deal < 0 && !row.reason && !row.po) return {loss: r.row.cm3_deal};
  return {numbers: Object.fromEntries(Object.keys(row.numbers).map(k => [k, r.row[k]]))};
}
// The budget of every PL with an ASIN that will run, as it will be after this lock. money: VmBudget.read(); month: '2027-05-01'; now: as for items().
// → the lines of DealRules.budget() with their month. What runs counts as it is about to be stored, the other VM deals as they are
const lockMonths = p => [...new Set(p.run.filter(x => x.start && x.end >= x.start).flatMap(x => DR.months({start_date: x.start, end_date: x.end})))].sort();
function budgets(p, money, month, now, skuOf, today){
  const own = p.all.map(x => { const {row} = x, n = (now.get(row.asin) || {}).numbers, units = x.final !== 'run' ? null : n ? n.units : row.status === 'accepted' ? row.units : null;
    return {month: month.slice(0, 7), asin: row.asin, sku: row.sku, status: row.status, final: x.final, po: !!row.po, price: row.price, funding: row.funding, start_date: x.start || null, end_date: x.end || null, units, cost: units === null ? null : units * row.funding}; });
  const deals = [...money.deals.filter(d => !d.vm || d.month !== month.slice(0, 7)), ...DR.vmBudget(own)], mine = new Set(p.run.map(x => (skuOf(x.row).main_pl || '').trim()));
  const of = money.sums.map(s => ({month: s.month, pls: DR.budget(s, deals, skuOf, today).pls}));
  return of.flatMap(b => b.pls.filter(q => mine.has(q.pl)).map(q => ({month: b.month, ...q}))).sort((a, b) => a.pl.localeCompare(b.pl, 'vi') || (a.month < b.month ? -1 : 1));
}
const monthOver = (month, today) => today >= VL.addMonths(month, 1);   // no first day left: a late price is no longer possible

// ---------------- the final file ----------------
// These six columns and nothing else, it leaves the company. lines: take_vm_final(), only what runs
const COLS = ['ASIN', 'Product name', 'Deal price', 'Funding', 'Start date', 'End date'];
const serial = day => Date.parse(day) / 864e5 + 25569;   // a real date in Excel, without a time zone in between
function file(XLSX, lines){
  const ws = XLSX.utils.aoa_to_sheet([COLS, ...lines.map(l => [l.asin, l.name, l.price, l.funding, serial(l.start), serial(l.end)])]), wb = XLSX.utils.book_new();
  lines.forEach((l, i) => ['0.00', '0.00', 'yyyy-mm-dd', 'yyyy-mm-dd'].forEach((z, c) => { ws['CDEF'[c] + (i + 2)].z = z; }));
  ws['!cols'] = [14, 70, 12, 12, 12, 12].map(wch => ({wch}));
  XLSX.utils.book_append_sheet(wb, ws, 'ASIN');
  return wb;
}
// "Khác file đã tải": the ASINs whose deal is not the one in the last file any more: another value in one of the columns, dropped, or running only since then.
// rows: VmQuote.term() of a locked month; last: the lines of that file, null = none yet
function changed(rows, last){
  if(!last) return new Set();
  const had = new Map(last.map(l => [l.asin, l]));
  return new Set(rows.filter(r => { const l = had.get(r.asin); return r.final !== 'run' ? !!l : !l || ['name', 'price', 'funding', 'start', 'end'].some(k => l[k] !== r[k]); }).map(r => r.asin));
}
return {HANGING, result, clashes, plan, items, fill, lockMonths, budgets, monthOver, file, changed};
})();
