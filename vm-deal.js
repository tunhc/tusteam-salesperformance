// VM deal page (window.VMD): the leader opens a month's list, the page suggests the ASINs to ask the VM for, with the reason. The PICs
// add and remove ASINs, choose dates and an event and report "Xong"; the leader closes the list and downloads the file for the VM, then uploads what the VM
// quotes, round by round: every ASIN has a status and somebody who holds it. The PIC opens an ASIN (vm-offer.js) and accepts, counters or declines. The leader downloads
// the prices the PICs ask for, sends an accepted ASIN back with the reason, and in the end locks the month (vm-lock.js), downloads the final list for the VM and changes or drops a locked deal when it has to be (vm-locked.js).
// The rules are in vm-list.js (VmList), vm-quote.js (VmQuote), vm-decide.js (VmDecide) and vm-final.js (VmFinal), the numbers come from inventory.js (INV.fresh), the lists, the quotes and every
// save from supabase_vm_list.sql, supabase_vm_quote.sql and supabase_vm_final.sql.
// Loaded by v2.js the first time the tab opens; it reads the numbers again every time the tab opens.
(function(){
'use strict';
const {esc, toast, missingSchema, matchGS} = V2.h, VL = window.VmList, VQ = window.VmQuote, EP = window.EventPick, WD = window.VmDecide, VF = window.VmFinal, CH = window.DealCharts, FP = window.FilterPick;
const $ = id => document.getElementById(id);
const my = m => m.slice(5, 7) + '/' + m.slice(0, 4), dm = d => d.slice(8, 10) + '/' + d.slice(5, 7), dmy = d => d ? dm(d) + '/' + d.slice(0, 4) : '—';
const two = n => String(n).padStart(2, '0'), at = t => { const d = new Date(t); return `${two(d.getDate())}/${two(d.getMonth() + 1)}`; }, clock = t => { const d = new Date(t); return `${at(t)} ${two(d.getHours())}:${two(d.getMinutes())}`; };
const int = v => Math.round(v).toLocaleString('en-US');
const SAVE_WAIT = 30e3, HISTORY = 300;
const GROUPS = {list: 'Danh sách check funding', removed: 'Không check funding', out: 'Không được gợi ý', noasin: 'Thiếu ASIN'};
const CLOSED = {quoted: 'Có giá VM', counter: 'PIC trả giá', wait: 'Chờ giá VM', run: 'Sẽ chạy', skip: 'Không chạy', late: 'Manual PO, chờ giá VM', one: 'Tất cả', list: 'Đã chốt', step: 'Từ biểu đồ'};   // the parts of a closed list; run, skip and late take the place of the first three once the month is locked. All but 'list' hold the ASINs of VQ.term(). step: those picked in the chart of the steps, only there while they are. one: for everybody but the leader, all of them in one list, by what became of them (SECTIONS)
const HINT = {list: 'Các ASIN sẽ hỏi VM trong tháng này. Phần gợi ý tính lại theo số mới nhất mỗi lần mở trang.', pick: 'Đánh dấu nhiều ASIN để chọn ngày, event hoặc bỏ check funding cùng lúc.',
  removed: 'ASIN PIC chọn không check funding tháng này. Không tự vào lại khi tồn kho đổi. Bấm Lấy lại để đưa về danh sách.',
  noasin: 'SKU nên hỏi VM nhưng chưa có ASIN, nên chưa vào danh sách. Bổ sung ASIN ở trang Chỉnh SKU.',
  out: 'SKU không đạt luật gợi ý. Vẫn muốn hỏi VM thì bấm Thêm. SKU kênh SPT không thêm được.',
  asked: 'Danh sách đã chốt, đang chờ VM báo giá. Không thêm hay bỏ ASIN được nữa. Ngày chạy và event vẫn đổi được, vì file gửi VM không có ngày.',
  quiet: 'Số liệu lúc chốt danh sách.',
  closed: 'Danh sách và số liệu lúc chốt. Không thêm hay bỏ ASIN được nữa, ngày chạy và event vẫn chọn được.',
  quoted: 'Giá và funding của vòng mới nhất có giá cho ASIN đó. Mở một ASIN để xem lời lỗ rồi quyết định. CM3 tính theo giá và funding VM báo. Unit và tổng funding là số lúc quyết định.', counter: 'Giá PIC muốn xin VM. Bấm "Chỉ tải ASIN trả giá" ở trên để lấy file gửi VM, file có mọi ASIN đang trả giá.', wait: 'ASIN chưa có giá VM ở vòng nào: chưa quyết định được, vẫn chọn được ngày và event.',
  run: 'Các VM deal đã khóa, đúng số trong danh sách cuối gửi VM. Unit và tổng funding là số lưu lúc khóa, hoặc lúc leader sửa sau cùng.', skip: 'ASIN không chạy trong kỳ này và lý do. Leader cho chạy lại được ASIN đã có giá VM.', late: 'Có Manual PO nên vẫn phải chạy, nhưng VM chưa báo giá. Leader nhập giá khi có, hoặc bấm Không chạy và ghi lý do.', locked: 'Danh sách và số liệu lúc chốt.', step: 'Đúng các ASIN đang chọn trên biểu đồ.'};
const badge = {over: 'amber', coming: 'amber', nosales: 'red', added: 'gray', lapsed: 'gray'};
const cover = v => v === null ? '—' : v.toFixed(2);
const sortCover = (r, k) => r[k] === null ? (r.tot > 0 ? Infinity : -1) : r[k];   // stock without sales lasts for ever
const picName = p => p === VL.NOBODY ? 'Chưa có PIC' : p;
// The ASIN opens its page on Amazon; the pointer on it, on the SKU or on the name shows the card of the product (V2.hoverCard), as in Market
const asinLink = a => `<a class="vm-asin" data-pid="${esc(a)}" href="https://www.amazon.com/dp/${encodeURIComponent(a)}" target="_blank" rel="noopener noreferrer">${esc(a)}</a>`;
const asinCell = r => r.asin ? asinLink(r.asin) : '—';
const pid = r => r.asin ? ` data-pid="${esc(r.asin)}"` : '';
// ASIN → its row of keepa_products, null = asked and not there (yet). Read after the table is drawn; the page does without
const products = new Map();
async function loadProducts(of = shown.map(r => r.asin)){
  const asins = [...new Set(of)].filter(a => a && !products.has(a));
  asins.forEach(a => products.set(a, null));
  for(let i = 0; i < asins.length; i += 200) V2.h.selectAll('keepa_products', q => q.in('asin', asins.slice(i, i + 200)), 'asin,image,title,brand,buybox,new,rating,reviews,monthly_sold')
    .then(list => { list.forEach(k => products.set(k.asin, k)); fillPics(); }, e => { console.warn('keepa_products', e); asins.slice(i, i + 200).forEach(a => products.delete(a)); });
}
const productOf = asin => { const k = products.get(asin) || {}, r = shown.find(x => x.asin === asin) || {}; return {...k, brand: k.brand || 'Yes4All', title: k.title || r.name, y4a: true}; };
// key ('' = cannot be sorted), header, number?, cell, what it sorts by (the cell's field when left out)
const COLS = [['sku', 'SKU', 0, r => esc(r.sku)],
  ['', '', 0, r => action(r)], ['asin', 'ASIN', 0, asinCell], ['name', 'Tên sản phẩm', 0, r => esc(r.name)],
  ['why', 'Lý do', 0, r => r.reasons.map(k => badge[k] ? `<span class="badge ${badge[k]}">${VL.REASON[k]}</span>` : VL.REASON[k]).join(' ') + (r.group === 'removed' && r.by ? `<small class="sk-was">${esc(r.by)} chọn không check</small>` : ''), r => r.reasons.map(k => VL.REASON[k]).join()],
  ['start', 'Ngày chạy', 0, r => dates(r)], ['event', 'Event', 0, r => esc(eventName(r)) || '—', r => eventName(r)],
  ['moc', 'MOC 3M', 1, r => cover(r.moc), r => sortCover(r, 'moc')], ['after', 'MOC sau khi cộng', 1, r => cover(r.after), r => sortCover(r, 'after')],
  ['inc', 'Hàng về trước ngày deal', 1, r => int(r.inc)], ['ams', 'AMS 3M', 1, r => r.ams.toFixed(1)], ['y4a', 'Tồn Y4A', 1, r => int(r.y4a)], ['amz', 'Tồn AMZ', 1, r => int(r.amz)],
  ['pic', 'PIC', 0, r => esc(picName(r.pic))], ['pl', 'Main PL', 0, r => esc(r.pl) || '—'], ['lifecycle', 'Lifecycle', 0, r => esc(r.lifecycle) || '—'], ['channel', 'Kênh', 0, r => esc(r.channel) || '—']];

const usd = v => v === null ? '—' : '$' + v.toFixed(2);
const small = (...a) => a.filter(Boolean).map(x => `<small class="sk-was">${x}</small>`).join('');
// the latest round next to the one before, and next to what the PIC asked for; k: price or funding
const versus = (r, k) => small(r.prev && `${VQ.diff(r[k], r.prev[k])} so với vòng ${r.prev.round}`, r.asked && `${VQ.diff(r[k], r.asked[k])} so với PIC đề nghị`);
const CHANGED = '<span class="badge red">Đã đổi sau khi gửi VM</span>';
const decidedOf = r => r.final === 'run' || WD.decided(r) && !(r.status === 'returned' && r.newPrice);   // sent back, and another price since: the numbers were those of the old one
// the CM3 of an accepted ASIN that got its cost since, before somebody who may change it has opened the page: worked out here, for everybody
const costs = new Map(), costKey = r => [month, r.asin, r.version].join(), late = r => costs.get(costKey(r)) || null;
const cm3Of = r => !decidedOf(r) && !r.needsReason ? null : r.cm3 ?? (late(r) ? late(r).cm3_deal : null);
const noCost = r => { const m = WD.lacksCost(r) && !late(r) && r.numbers.missing.find(x => x.startsWith('thiếu cost')); return m ? `<small class="sk-was"><b>Thiếu cost, không tính được CM3</b>${esc(m.slice('thiếu cost'.length))} · <a href="sku-list.html">Chỉnh SKU</a></small>` : ''; };
// what stands next to the status of an ASIN of a locked month
const OFF_FILE = '<span class="badge red">Khác file đã tải</span>';
const finalNotes = r => (r.offFile ? ' ' + OFF_FILE : '') + (r.clash.length ? ` <span class="badge red">Trùng deal VC</span>${small(esc(VmLock.vcText(r.clash)))}` : '') + (r.final === 'skip' ? small(`Lý do: <b>${esc(r.finalWhy)}</b>`) : '')
  + (r.final === 'run' && r.status !== 'accepted' ? small(r.po ? 'Manual PO, chưa ai đồng ý' : 'Leader cho chạy lại') : '') + (r.final === 'wait' && r.start && r.start < today() ? ' <span class="badge red">Đã qua ngày bắt đầu</span>' : '') + (r.final === 'run' ? noCost(r) : '');
// what the leader can still do with an ASIN after the lock; one that waits for a price has its own buttons
const lockedActs = r => { const b = (what, label, pri) => `<button class="btn small${pri ? ' primary' : ''}" type="button" data-locked="${what}" data-asin="${esc(r.asin)}" aria-label="${label} ${esc(r.sku)}">${label}</button>`;
  return r.final === 'run' ? (r.needsReason ? b('explain', 'Ghi lý do', 1) : '') + b('edit', 'Sửa') : r.price !== null && !VF.monthOver(month, today()) ? b('edit', 'Cho chạy lại') : ''; };
// what else is to be known of the status of an ASIN of a closed month
const statusNotes = r => (r.final ? finalNotes(r) : '') + (r.final ? '' : r.noVrp && r.status === 'waiting' ? ' <span class="badge red">Thiếu VRP</span>' : '') + (r.needsReason && r.final !== 'skip' ? r.final ? ' <span class="badge red">CM3 âm, chưa có lý do</span>' : '<small class="sk-was">CM3 âm, cần lý do</small>' : '') + (r.status === 'returned' && !r.final ? small(`Lý do: <b>${esc(r.returnReason)}</b>`, `${esc(r.returnedBy)} trả ${clock(r.returnedAt)}`) : '') + (lead() && r.sentChanged ? ' ' + CHANGED : '') + (r.final ? '' : noCost(r));
const statusBadge = r => `<span class="badge ${VQ.LABELS[r.state][1]}">${VQ.LABELS[r.state][0]}</span>`;
// the answer of the PIC as a record: a tick, what was said and when
const SAID = {accepted: ['ok', () => 'Đồng ý'], counter: ['ask', r => `Trả giá ${usd(r.askPrice)} / ${usd(r.askFunding)}`], declined: ['no', () => 'Từ chối']};
const answerCell = r => r.final || !SAID[r.status] ? (r.status === 'pending' && !r.final ? `<span class="vm-none">${solo() ? 'Chưa quyết định' : `Chờ ${esc(r.awaits)}`}</span>` : statusBadge(r)) + statusNotes(r)
  : `<span class="vm-said ${SAID[r.status][0]}">${VmOffer.TICK}${SAID[r.status][1](r)}</span>${small(r.decidedAt && `${solo() ? '' : esc(r.decidedBy) + ' '}${clock(r.decidedAt)}`, r.status === 'counter' && 'chờ VM trả lời')}${statusNotes(r)}`;
// The numbers of now next to a quote. live: what was asked for them, undefined = not asked, null = on its way, false = could not be read. stockNow: VL.now()
let live = {}, stockNow = null;
const WAIT = '<span class="vm-none" title="Đang tải">…</span>', yearNow = () => live.year ? live.year.year : INV.yearOf(nums ? nums.max : today()).year;
const ask1 = (k, read) => { if(live[k] !== undefined) return; const me = live; me[k] = null; read().catch(e => { console.error(e); return false; }).then(v => { me[k] = v; if(me === live && deals.length) drawTable(); }); };
// the first day of an ASIN without one: that of the month's only range, which the decision proposes too, else the provisional day
const firstDay = () => { const q = detail && detail.events ? quickRanges() : []; return q.length === 1 ? q[0].start : VL.startDay(month, today()); };
function readNow(){
  const asins = deals.map(r => r.asin).sort(), get = (t, cols) => V2.h.selectAll(t, q => q.in('asin', asins), cols);
  live.ask = 'price ' + asins.join();   // other ASINs, other prices
  ask1(live.ask, () => Promise.all([get('keepa_prices', 'asin,sku,buybox_current,keepa_updated_at'), get('keepa_products', 'asin,buybox,keepa_last_update,no_listing')]).then(x => V2.priceMaps(...x)));
  const skus = deals.filter(r => r.price !== null).map(r => r.sku).sort(); live.cost = 'cost ' + skus.join();
  if(skus.length) ask1(live.cost, async () => { const DC = await V2.dealCalc(); return {DC, of: await DC.factsOf(skus)}; });
  if(nums) ask1('year', () => INV.year(nums.skus.map(s => s.sku), nums.skus.filter(s => !isInactiveSku(s)).map(s => s.sku), nums));
  if(nums) ask1('demand', async () => { const n = nums; n.demand = await INV.demand(n.skus.map(s => s.sku), n); return true; });
  try { stockNow = nums && VL.now(deals, nums, live.year || null, firstDay(), INV); } catch(e){ console.error(e); stockNow = new Map(); }
  ['ams', 'moc'].forEach(k => { dealCol(k + 'Y')[1] = `${k.toUpperCase()} ${yearNow()}`; });
}
// The CM3 of every ASIN with a price, decided or not: at the VM's price and funding, with the Ads % of the last 90 days. undefined = on its way, null = no price or not read, else {v} or {missing}
const vmCm3 = r => { const m = live[live.cost]; if(r.price === null || r.funding === null || m === false) return null; if(!m) return undefined;
  const f = m.of.get(r.sku); if(!f) return null; const c = m.DC.compute(f, {sku: r.sku, price: r.price, funding: r.funding, type: 'VM Deal', start: null, end: null}, V3.cm3Calc);
  return !c.ok ? null : c.cm3Deal === null ? {missing: c.missing.find(x => x.startsWith('thiếu cost')) || 'thiếu cost'} : {v: c.cm3Deal}; };
// the CM3 stored with the decision stands under it when it is another one: another Ads % was typed, the PIC asks for another price, or a number has changed since
const vmCm3Cell = r => { const c = vmCm3(r), was = cm3Of(r), old = was !== null && !(c && c.v !== undefined && Math.abs(c.v - was) < .005) && c !== undefined ? small(`${r.status === 'counter' && !r.final ? 'giá PIC' : 'đã chốt'} ${WD.usd(was)}`) : '';
  return (c === undefined ? WAIT : c === null ? '—' : c.missing ? `<span class="vm-none" title="${esc(c.missing)}">Thiếu cost</span>` : `<span${c.v < 0 ? ' class="dp-bad"' : ''}>${WD.usd(c.v)}</span>`) + old; };
const whyLoss = r => small(r.reason && cm3Of(r) !== null && `CM3 âm, lý do: <b>${esc(r.reason)}</b>`);
// the Buy Box of Keepa, the same row the decision dialog takes; no price of our own sales in its place
const priceNow = r => { const m = live[live.ask]; return m ? V2.priceNow({sku: r.sku, asin: r.asin}, m).cur : null; };
const nowPrice = r => live[live.ask] === null ? WAIT : usd(priceNow(r) || null);
const nowOf = (r, k) => ((stockNow && stockNow.get(r.sku)) || {})[k] ?? null;
const nowCell = (k, f) => r => { const v = nowOf(r, k); return v !== null ? f(v) : (!nums && !numsError) || (k.endsWith('Y') && nums && !live.year && live.year !== false) || ((k === 'invDeal' || k === 'sold') && nums && live.demand === null) ? WAIT : '—'; };
const nowSort = k => r => nowOf(r, k) ?? (k.startsWith('moc') && nowOf(r, 'inv') > 0 ? Infinity : -1);   // stock without sales lasts for ever
const f1 = v => v.toFixed(1);
// The numbers of now: one a column, the exact ones are under the row. [key, label, how it is shown]
const NUMBERS = [['ams3', 'AMS 3M', int], ['amsY', 'AMS năm', int], ['moc3', 'MOC 3M', f1], ['mocY', 'MOC năm', f1], ['inv', 'Tồn nay', int], ['invDeal', 'Tồn tới deal', int]].map(([k, label, f]) => [k, label, nowCell(k, f)]);
// The table of the ASINs with a quote has two rows of heads: what belongs together under one name, so what is compared stands side by side. key → [group, short name there]
const UNDER = {now: ['Giá', 'Hiện tại'], price: ['Giá', 'VM báo'], funding: ['Giá', 'Funding'], ams3: ['AMS', '3M'], amsY: ['AMS', ''], moc3: ['MOC', '3M'], mocY: ['MOC', ''], inv: ['Tồn kho', 'Nay'], invDeal: ['Tồn kho', 'Tới deal'], cm3vm: ['CM3', 'Mỗi unit'],
  status: ['Quyết định', 'Trả lời'], units: ['Quyết định', 'Dự kiến'], start: ['Quyết định', 'Ngày chạy']};
const isNum = k => ['Giá', 'AMS', 'MOC', 'Tồn kho', 'CM3'].includes((UNDER[k] || [])[0]), underOf = k => UNDER[k][1] || yearNow(), nameOf = (k, label) => label.replace('năm', yearNow());
// the VM's price next to the price now
const offNow = r => { const now = priceNow(r); if(!(now > 0) || r.price === null) return ''; const d = r.price / now - 1; return `<small class="sk-was${d >= 0 ? ' dp-bad' : ''}" title="So với giá hiện tại">${d < 0 ? '−' : '+'}${Math.abs(d * 100).toFixed(1)}%</small>`; };
const NOW_TIP = {AMS: () => '<span class="tip-h">AMS và MOC tính thế nào?</span><span class="tip-l"><b>AMS</b>: số bán trung bình mỗi 30 ngày. Ngày nghi hết hàng không tính vào.</span><span class="tip-l"><b>MOC</b>: tồn hiện tại đủ bán mấy tháng (tồn ÷ AMS).</span>'
    + `<span class="tip-l"><b>SKU mới bán</b>: tính từ ngày đầu tiên có bán.</span><span class="tip-l"><b>3M</b>: 90 ngày gần nhất. <b>${yearNow()}</b>: ${INV.yearOf(nums ? nums.max : today()).to.endsWith('-12-31') ? 'cả năm' : 'từ đầu năm tới nay'}.</span><span class="tip-p">Cùng cách tính với tab Inventory.</span>`,
  'Tồn kho': () => `<span class="tip-h">Tồn kho</span><span class="tip-l"><b>Nay</b>: hàng bán được đang có ở Y4A và Amazon.</span><span class="tip-l"><b>Tới deal</b>: tồn nay cộng hàng về, trừ số bán dự kiến tới ngày deal bắt đầu. ASIN chưa chọn ngày thì tính tới ${dmy(firstDay())}.</span><span class="tip-p">Số bán dự kiến là forecast mỗi tuần của tab Inventory. Lô đã quá ETA mà chưa về thì không tính.</span>`,
  CM3: () => '<span class="tip-h">CM3 mỗi unit nếu nhận giá VM</span><span class="tip-l">Tính theo <b>giá và funding VM báo</b>, với <b>%Ads 90 ngày gần nhất</b> của SKU. SKU chưa có bán thì lấy 7%.</span><span class="tip-l">Muốn thử %Ads khác thì mở ASIN đó.</span><span class="tip-l"><b>đã chốt</b>: CM3 lưu lúc quyết định, chỉ hiện khi khác số trên. <b>giá PIC</b>: CM3 tại giá PIC đề nghị.</span>'};
// the same for the ASINs of a closed month (rows of VQ.term())
const DEAL_COLS = [['sku', 'SKU', 0, r => esc(r.sku)], ['', '', 0, r => r.final ? `<span class="vk-act">${r.final === 'wait' && lead() ? `${VF.monthOver(month, today()) ? '' : `<button class="btn small primary" type="button" data-late="${esc(r.asin)}" aria-label="Nhập giá ${esc(r.sku)}">Nhập giá</button>`}<button class="btn small" type="button" data-drop="${esc(r.asin)}" aria-label="Không chạy ${esc(r.sku)}">Không chạy</button>` : lead() ? lockedActs(r) : ''}<button class="btn small" type="button" data-open="${esc(r.asin)}" aria-label="Mở ${esc(r.sku)}">Xem</button></span>` : `<button class="btn small${WD.waits(r, mine(), lead()) ? ' primary' : ''}" type="button" data-open="${esc(r.asin)}" ${can(r) && r.status !== 'waiting' ? r.status === 'pending' || r.status === 'returned' ? `aria-label="Quyết định ${esc(r.sku)}">Quyết định` : `title="Đổi quyết định" aria-label="Đổi quyết định ${esc(r.sku)}">Đổi` : `aria-label="Xem ${esc(r.sku)}">Xem`}</button>`], ['asin', 'ASIN', 0, r => asinCell(r) + (r.extra ? ' <span class="badge gray">VM tự thêm</span>' : '')], ['name', 'Tên sản phẩm', 0, r => esc(r.name)],
  ['status', 'Trạng thái', 0, r => statusBadge(r) + statusNotes(r), r => VQ.LABELS[r.state][0]],
  ['now', 'Giá hiện tại', 1, r => nowPrice(r), r => priceNow(r) ?? -1], ['ams3', 'AMS 3M', 1, nowCell('ams3', f1), nowSort('ams3')], ['amsY', 'AMS năm', 1, nowCell('amsY', f1), nowSort('amsY')], ['moc3', 'MOC 3M', 1, nowCell('moc3', cover), nowSort('moc3')], ['mocY', 'MOC năm', 1, nowCell('mocY', cover), nowSort('mocY')],
  ['inv', 'Tồn hiện tại', 1, nowCell('inv', int), nowSort('inv')], ['nowY4a', 'Tồn Y4A', 1, nowCell('y4a', int)], ['nowAmz', 'Tồn AMZ', 1, nowCell('amz', int)], ['nowInc', 'Hàng về trước ngày deal', 1, nowCell('inc', int)], ['nowSold', 'Dự kiến bán tới ngày deal', 1, nowCell('sold', int)], ['invDeal', 'Tồn tới ngày deal', 1, nowCell('invDeal', int), nowSort('invDeal')],
  ['holder', 'Đang chờ ai', 0, r => esc(r.awaits) || 'Không chờ ai'], ['price', 'Giá VM', 1, r => usd(r.price) + versus(r, 'price')], ['funding', 'Funding / unit', 1, r => usd(r.funding) + versus(r, 'funding')], ['round', 'Vòng', 1, r => r.round ?? '—'],
  ['ask', 'PIC đề nghị', 1, r => r.status === 'counter' ? `${usd(r.askPrice)} / ${usd(r.askFunding)}` : '—', r => r.status === 'counter' ? r.askPrice : -1],
  ['cm3vm', 'CM3 tại giá VM', 1, vmCm3Cell, r => (vmCm3(r) || {}).v ?? -Infinity], ['cm3', 'CM3 lúc quyết định', 1, r => { const v = cm3Of(r); return v === null ? '—' : `<span${v < 0 ? ' class="dp-bad"' : ''}>${WD.usd(v)}</span>${r.reason ? `<small class="sk-was">${esc(r.reason)}</small>` : ''}`; }, r => cm3Of(r) ?? -Infinity], ['units', 'Unit dự kiến', 1, r => decidedOf(r) && r.units !== null ? int(r.units) : '—', r => decidedOf(r) ? r.units ?? -1 : -1], ['total', 'Tổng funding', 1, r => decidedOf(r) && r.total !== null ? '$' + int(r.total) : '—', r => decidedOf(r) ? r.total ?? -1 : -1],
  ['po', 'Manual PO', 0, r => r.po === null ? '—' : r.po ? 'Có' + (r.qty === null ? '' : ` · ${int(r.qty)}`) : 'Không', r => r.po ? 1 : r.po === null ? 3 : 2], ['start', 'Ngày chạy', 0, r => dates(r)], ['event', 'Event', 0, r => esc(eventName(r)) || '—', r => eventName(r)],
  ['lowest', 'Lowest price', 1, r => usd(r.lowest)], ['note', 'Note của VM', 0, r => esc(r.note) || '—'], ['vrp', 'VRP', 1, r => usd(r.vrp)], ['list', 'List price', 1, r => usd(r.list)], ['was', 'Was price', 1, r => usd(r.was)],
  ['pic', 'PIC', 0, r => esc(picName(r.pic))], ['pl', 'Main PL', 0, r => esc(r.pl) || '—'], ['lifecycle', 'Lifecycle', 0, r => esc(r.lifecycle) || '—'], ['channel', 'Kênh', 0, r => esc(r.channel) || '—']];
// what the PICs ask for, for the leader
const dealCol = k => DEAL_COLS.find(c => c[0] === k), missingOf = r => ((r.numbers || {}).missing || []).find(m => m.startsWith('thiếu cost'));
const ASK_COLS = [dealCol('sku'), dealCol(''),
  ['sent', 'File gửi VM', 0, r => !r.sent ? 'Chưa tải' : (r.sentChanged ? CHANGED : 'Đã tải') + small(`${esc(r.sent.by)} tải ${clock(r.sent.at)}${r.sentChanged ? `, trong file là ${usd(r.sent.price)} / ${usd(r.sent.funding)}` : ''}`), r => !r.sent ? 0 : r.sentChanged ? 1 : 2],
  dealCol('asin'), dealCol('name'), ['price', 'Giá VM', 1, r => usd(r.price)], ['askPrice', 'Giá PIC đề nghị', 1, r => `<b>${usd(r.askPrice)}</b>`], ['dPrice', 'Chênh lệch giá', 1, r => VQ.diff(r.askPrice, r.price), r => r.askPrice - r.price],
  ['funding', 'Funding VM', 1, r => usd(r.funding)], ['askFunding', 'Funding PIC đề nghị', 1, r => `<b>${usd(r.askFunding)}</b>`], ['dFunding', 'Chênh lệch funding', 1, r => VQ.diff(r.askFunding, r.funding), r => r.askFunding - r.funding],
  ['cm3', 'CM3 tại giá đề nghị', 1, r => r.cm3 === null ? esc(missingOf(r) || '—') : `<span${r.cm3 < 0 ? ' class="dp-bad"' : ''}>${WD.usd(r.cm3)}</span>`, r => r.cm3 ?? -Infinity], ['pic', 'PIC', 0, r => esc(picName(r.pic))], ['picNote', 'Ghi chú của PIC', 0, r => esc(r.picNote) || '—']];
const columnsOf = g => g === 'counter' ? ASK_COLS : ['one', 'quoted', 'wait', 'run', 'skip', 'late', 'step'].includes(g) ? DEAL_COLS : COLS;

// ---------------- the compact table ----------------
// One line an ASIN, by Main PL, with its picture; the rest of the columns opens under the row. Each short column sorts by its key
const ICON_BOX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9"/></svg>';
const CHEV = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
const imgOf = asin => { const f = (products.get(asin) || {}).image; return f ? `<img src="https://m.media-amazon.com/images/I/${encodeURIComponent(String(f).replace(/\.[a-z]+$/i, ''))}._SL200_.jpg" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''; };
const pic = (r, cls = '') => `<span class="dp-pic ${cls}"${pid(r)}${r.asin ? ` data-img="${esc(r.asin)}"` : ''}>${ICON_BOX}${imgOf(r.asin)}</span>`;
const pair = (a, ...b) => `<span class="dp-two"><span>${a}</span>${b.filter(Boolean).map(x => `<small>${x}</small>`).join('')}</span>`;
const pickable = r => may(r) && r.group !== 'out' && r.group !== 'removed' && r.group !== 'noasin';
const cellOf = (cols, k) => cols.find(c => c[0] === k)[3];
const whoCell = r => `<div class="dp-deal vm-who">${pickable(r) ? `<label class="vm-box"><input type="checkbox" data-pick="${esc(r.sku)}" aria-label="Chọn ${esc(r.sku)}"${picked.has(r.sku) ? ' checked' : ''}></label>` : ''}${pic(r)}<div class="dp-deal-t"><span class="vm-sku"><b${pid(r)}>${esc(r.sku)}</b>${V2.trendButton(r.sku)}${r.extra ? '<span class="badge gray">VM tự thêm</span>' : ''}</span><span class="dp-pname" title="${esc(r.name)}"${pid(r)}>${esc(r.name)}</span><small>${asinCell(r)}${group === 'one' && r.pl ? ` · ${esc(r.pl)}` : ''}</small></div></div>`;
const whenCell = r => pair(dates(r), esc(eventName(r)));
const doCell = act => r => `<div class="dp-do">${act(r)}<button type="button" class="dp-chev" data-more="${esc(r.sku)}" aria-expanded="${openRows.has(r.sku)}" aria-label="Chi tiết ${esc(r.sku)}">${CHEV}</button></div>`;
const picCell = r => esc(picName(r.pic)), listCell = k => cellOf(COLS, k), dealCell = k => cellOf(DEAL_COLS, k);
const unitsCell = r => decidedOf(r) && r.units !== null ? pair(`<b>${int(r.units)}</b> unit`, r.total !== null && `funding ${dealCell('total')(r)}`, r.po && `Manual PO${r.qty === null ? '' : ` ${int(r.qty)}`}`) : r.po ? pair('—', `Manual PO${r.qty === null ? '' : ` ${int(r.qty)}`}`) : '—';
// in the table the price of the round before and the one the PIC asked for; the differences are under the row
const earlier = (r, k) => small(r.prev && `vòng ${r.prev.round} ${usd(r.prev[k])}`, r.asked && `PIC ${usd(r.asked[k])}`);
const SHORT = {
  list: [['sku', 'ASIN', whoCell], ['why', 'Lý do', r => listCell('why')(r)], ['moc', 'MOC 3M', r => pair(`<b>${cover(r.moc)}</b>`, r.after !== r.moc && `${cover(r.after)} khi cộng ${int(r.inc)} hàng về`)],
    ['y4a', 'Tồn kho', r => pair(`<b>${int(r.y4a + r.amz)}</b> unit`, `Y4A ${int(r.y4a)} · AMZ ${int(r.amz)}`)], ['ams', 'AMS 3M', r => r.ams.toFixed(1)], ['start', 'Ngày chạy', whenCell], ['pic', 'PIC', picCell], ['', '', doCell(r => isClosed() ? '' : listCell('')(r))]],
  deal: [['sku', 'ASIN', whoCell], ['now', 'Giá hiện tại', r => dealCell('now')(r)], ['price', 'Giá VM', r => `<b>${usd(r.price)}</b>${offNow(r)}${earlier(r, 'price')}` + (r.status === 'counter' ? small(`PIC ${usd(r.askPrice)}`) : '')],
    ['funding', 'Funding / unit', r => usd(r.funding) + earlier(r, 'funding') + (r.status === 'counter' ? small(`PIC ${usd(r.askFunding)}`) : '')], ...NUMBERS, ['cm3vm', 'CM3 tại giá VM', vmCm3Cell],
    ['status', 'Trạng thái', r => dealCell('status')(r) + (r.awaits && r.status !== 'waiting' && r.awaits !== r.pic ? small(`Đang chờ ${solo() && r.awaits === mine() ? 'bạn' : esc(r.awaits)}`) : '') + whyLoss(r)],
    ['units', 'Dự kiến', r => unitsCell(r)], ['start', 'Ngày chạy', whenCell], ['pic', 'PIC', picCell], ['', '', doCell(r => dealCell('')(r))]],
  one: [['sku', 'ASIN', whoCell], ['now', 'Giá hiện tại', r => dealCell('now')(r)], ['price', 'Giá VM', r => r.price === null ? '—' : `<b>${usd(r.price)}</b>${offNow(r)}${earlier(r, 'price')}`], ['funding', 'Funding / unit', r => usd(r.funding) + earlier(r, 'funding')], ...NUMBERS, ['cm3vm', 'CM3 tại giá VM', vmCm3Cell],
    ['status', 'Quyết định', r => answerCell(r) + whyLoss(r)],
    ['units', 'Dự kiến', r => unitsCell(r)], ['start', 'Ngày chạy', r => pair(!r.final && (r.status === 'pending' || r.status === 'returned') ? r.start ? `${dm(r.start)} – ${dm(r.end)}` : '—' : dates(r), esc(eventName(r)))], ['pic', 'PIC', picCell], ['', '', doCell(r => dealCell('')(r))]],
  ask: [['sku', 'ASIN', whoCell], ['askPrice', 'Giá PIC đề nghị', r => pair(`<b>${usd(r.askPrice)}</b>`, `VM ${usd(r.price)}, chênh ${VQ.diff(r.askPrice, r.price)}`)], ['askFunding', 'Funding PIC đề nghị', r => pair(`<b>${usd(r.askFunding)}</b>`, `VM ${usd(r.funding)}, chênh ${VQ.diff(r.askFunding, r.funding)}`)],
    ['cm3', 'CM3 tại giá đề nghị', r => cellOf(ASK_COLS, 'cm3')(r)], ['sent', 'File gửi VM', r => cellOf(ASK_COLS, 'sent')(r)], ['pic', 'PIC', r => picCell(r) + small(esc(r.picNote))], ['', '', doCell(r => dealCell('')(r))]]};
// what opens under a row: every column of COLS, DEAL_COLS and ASK_COLS, but the SKU, the buttons and the dates, which stand in the row
const DETAIL = {list: [['Tồn kho và sức bán', ['moc', 'after', 'inc', 'ams', 'y4a', 'amz']], ['Sản phẩm', ['name', 'asin', 'pl', 'lifecycle', 'channel']], ['Deal', ['why', 'event', 'pic']]],
  deal: [['VM báo giá', ['now', 'price', 'funding', 'round', 'cm3vm', 'lowest', 'vrp', 'list', 'was', 'note']], ['Quyết định', ['status', 'holder', 'ask', 'cm3', 'units', 'total', 'po']], ['Tồn kho và sức bán hiện nay', ['ams3', 'amsY', 'moc3', 'mocY', 'inv', 'nowY4a', 'nowAmz', 'nowInc', 'nowSold', 'invDeal']], ['Sản phẩm', ['name', 'asin', 'event', 'pic', 'pl', 'lifecycle', 'channel']]],
  ask: [['Giá', ['price', 'askPrice', 'dPrice']], ['Funding', ['funding', 'askFunding', 'dFunding', 'cm3']], ['PIC và file', ['name', 'asin', 'pic', 'picNote', 'sent']]]};
DETAIL.one = DETAIL.deal;
const kindOf = cols => cols === COLS ? 'list' : cols === ASK_COLS ? 'ask' : group === 'one' ? 'one' : 'deal';
const AT_CLOSE = ['why', 'moc', 'after', 'inc', 'ams', 'y4a', 'amz'], closedOf = r => rows.find(x => x.sku === r.sku);   // the numbers of the closing, which the one list has under each ASIN
const openRows = new Set(), shutPls = new Set(), plOf = r => (r.pl || '').trim();
const EXTRA = ['vrp', 'list', 'was'];   // not in the VM's file: shown when somebody added them
const detailHtml = (r, cols) => `<div class="dp-more"><div class="dp-more-g vm-more-g">${DETAIL[kindOf(cols)].map(([title, keys]) => `<section><h4>${title}</h4><dl>${keys.filter(k => !(EXTRA.includes(k) && r[k] === null)).map(k => cols.find(c => c[0] === k)).map(c => `<div><dt>${c[1]}</dt><dd>${c[3](r)}</dd></div>`).join('')}</dl></section>`).join('')}${group === 'one' && closedOf(r) ? `<section><h4>Lúc chốt danh sách</h4><dl>${AT_CLOSE.map(k => COLS.find(c => c[0] === k)).map(c => `<div><dt>${c[1]}</dt><dd>${c[3](closedOf(r))}</dd></div>`).join('')}</dl></section>` : ''}</div></div>`;
// The one list: first what this person has to do, then what is done, then what waits for somebody else. [key, title, which ASINs]
const SECTIONS = {asked: [['todo', () => solo() ? 'Cần bạn quyết định' : 'Chờ PIC quyết định', r => r.status === 'pending' || r.status === 'returned'], ['did', () => 'Đã quyết định', r => !!SAID[r.status]], ['vm', () => 'Chờ VM báo giá', r => r.status === 'waiting']],
  locked: [['run', () => 'Sẽ chạy', r => r.final === 'run'], ['late', () => 'Manual PO, chờ giá VM', r => r.final === 'wait'], ['skip', () => 'Không chạy', r => r.final === 'skip']]};
const sectionsNow = () => SECTIONS[isLocked() ? 'locked' : 'asked'], sectionKey = r => 'part ' + (sectionsNow().find(s => s[2](r)) || [''])[0], partOf = r => group === 'one' ? sectionKey(r) : plOf(r);
function sectionHead([key, title], list, span){
  const shut = shutPls.has('part ' + key), n = s => list.filter(r => r.status === s).length, said = key !== 'did' ? [] : [['đồng ý', n('accepted')], ['trả giá', n('counter')], ['từ chối', n('declined')]].filter(x => x[1]);
  return `<tr class="dp-sec vm-sec ${key}"><th colspan="${span}" scope="colgroup"><div class="dp-plh"><button type="button" class="dp-plb" data-shut="part ${key}" aria-expanded="${!shut}">${CHEV}<b>${title()} · ${list.length}</b></button>${shut ? `<span class="dp-pics">${list.slice(0, 5).map(r => pic(r, 'sm')).join('')}</span>` : ''}<span class="dp-plc">${said.length > 1 ? said.map(([label, k]) => `<span>${k} ${label}</span>`).join('') : ''}</span></div></th></tr>`;
}
function plHead(pl, list, span){
  const shut = shutPls.has(pl), by = new Map(); if(list[0].state) list.forEach(r => by.set(r.state, (by.get(r.state) || 0) + 1));
  const nodate = list.filter(r => r.group === 'list' && !r.state && !r.start).length;
  return `<tr class="dp-sec"><th colspan="${span}" scope="colgroup"><div class="dp-plh"><button type="button" class="dp-plb" data-shut="${esc(pl)}" aria-expanded="${!shut}">${CHEV}<b>${esc(pl) || 'Chưa có Main PL'}</b></button>${shut ? `<span class="dp-pics">${list.slice(0, 5).map(r => pic(r, 'sm')).join('')}</span>` : ''}<span class="dp-plc"><span>${list.length} ASIN</span>${nodate ? `<span>${nodate} chưa có ngày</span>` : ''}${[...by].map(([k, n]) => `<span>${n} ${VQ.LABELS[k][0].replace(/^.(?![A-Z])/, c => c.toLowerCase())}</span>`).join('')}</span></div></th></tr>`;
}
// the PLs in the order of their first ASIN, so what waits for this person stays on top
const firstOf = (sc, i) => UNDER[sc[i][0]] && (!i || (UNDER[sc[i - 1][0]] || [])[0] !== UNDER[sc[i][0]][0]);   // the first column of a group
function groupHead(sc, head){
  const top = sc.map(([k, label], i) => !UNDER[k] ? head([k, label], ' rowspan="2"') : !firstOf(sc, i) ? '' : `<th class="vm-g" scope="colgroup" colspan="${sc.filter(c => (UNDER[c[0]] || [])[0] === UNDER[k][0]).length}">${UNDER[k][0]}${NOW_TIP[UNDER[k][0]] && window.tipI ? window.tipI(NOW_TIP[UNDER[k][0]]()) : ''}</th>`).join('');
  return `<tr class="vm-gr">${top}</tr><tr class="vm-sub">${sc.map(([k, label], i) => UNDER[k] ? head([k, underOf(k), isNum(k)], firstOf(sc, i) ? ' data-g' : '', nameOf(k, label)) : '').join('')}</tr>`;
}
// nothing decided yet: the answer takes the place of the empty cells after it, not three dashes in a row
function groupCells(sc, r){
  const all = sc.map(([k, label, cell]) => [k, nameOf(k, label), cell(r)]), at = all.findIndex(c => c[0] === 'status'), empty = html => html.replace(/<[^>]*>/g, '') === '—';
  let span = 1; while(['units', 'start'].includes(all[at + span][0]) && empty(all[at + span][2])) span++;
  if(span < 3) span = 1;
  return all.map(([k, label, html], i) => i > at && i < at + span ? '' : `<td class="k-${k}${isNum(k) ? ' num' : ''}${firstOf(sc, i) ? ' vm-g' : ''}"${i === at && span > 1 ? ` colspan="${span}"` : ''} data-l="${label}">${html === '—' ? '<span class="vm-none">—</span>' : html}</td>`).join('');
}
function shortHtml(list, cols, head){
  const twoRows = cols === DEAL_COLS;
  const sc = SHORT[kindOf(cols)].filter(c => c[0] !== 'pic' || !solo()), parts = new Map(); if(group === 'one') sectionsNow().forEach(s => { if(list.some(s[2])) parts.set('part ' + s[0], []); }); list.forEach(r => { const k = partOf(r); if(!parts.has(k)) parts.set(k, []); parts.get(k).push(r); });
  return `<div class="tablewrap dp-short vm-short ${kindOf(cols)}"><table><thead>${twoRows ? groupHead(sc, head) : `<tr>${sc.map(([k, label]) => head([k, label])).join('')}</tr>`}</thead>${[...parts].map(([pl, part]) => `<tbody>${group === 'one' ? sectionHead(sectionsNow().find(s => 'part ' + s[0] === pl), part, sc.length) : plHead(pl, part, sc.length)}${shutPls.has(pl) ? '' : part.map(r => { const on = openRows.has(r.sku);
    return `<tr class="dp-row${on ? ' on' : ''}" data-row="${esc(r.sku)}">${twoRows ? groupCells(sc, r) : sc.map(([, label, cell]) => `<td data-l="${label}">${cell(r)}</td>`).join('')}</tr>${on ? `<tr class="dp-open"><td colspan="${sc.length}">${detailHtml(r, cols)}</td></tr>` : ''}`; }).join('')}</tbody>`).join('')}</table></div>`;
}
// the pictures arrive after the table: put in without drawing it again
const fillPics = () => { const box = $('vmTable'); if(box && box.querySelectorAll) box.querySelectorAll('[data-img]').forEach(p => { if(!p.querySelector('img')) p.insertAdjacentHTML('beforeend', imgOf(p.dataset.img)); }); };

// lists: every month that was opened. detail: what people decided on the list of `month` ({month, items, done, lines, asins, round, quotes, log, events, vc: Vendor Central deals}). catalog: SKU → its row of
// skus now, null = not read; owners: SKU → PIC now. deals: the ASINs of a closed month (VQ.term, VQ.follow)
// left: what still needs somebody in every locked month, null = no month is locked: {waits: Manual POs without a price [{month, sku, start}], hits: those on the days of a
// Vendor Central deal [{month, sku, start, end, clash}], owes: deals at a loss without a reason [{month, sku}]}
let left = null, lists = null, listsError = '', detail = null, nums = null, numsError = '', owners = new Map(), catalog = null, rows = [], deals = [], month = null, start = '', run = 0, listRun = 0, busy = false;
let numsReady = Promise.resolve();   // over when the stock and sales were read, or could not be
const F = {pic: null, pl: [], lc: [], why: [], st: [], holder: [], todo: false}, SORT = {list: {key: 'moc', dir: -1}, deal: {key: 'pic', dir: 1}, counter: {key: 'pic', dir: 1}}, picked = new Set();   // the picked values of every filter; pic null = not chosen yet
let group = '', sort = SORT.list;   // group '' = the first part of the list
let step = '', before = null;   // group 'step': the step or group of the chart in the table (DealCharts); the part and the filters from before it was picked

const today = () => VL.today(new Date()), thisMonth = () => today().slice(0, 8) + '01';
const listOf = m => (lists || []).find(l => l.month === m), isClosed = () => !!month && (listOf(month) || {}).status === 'closed', isLocked = () => !!month && !!(listOf(month) || {}).locked_at;
const lead = () => !!window.ttIsLead && ttIsLead(), mine = () => window.ttMyPic ? ttMyPic() : '';
const solo = () => !!mine() && !lead();   // a PIC: the page has their own ASINs only, so there is no filter PIC
const can = r => !isLocked() && (lead() || (!!mine() && (owners.get(r.sku) || r.pic) === mine()));   // the database checks it again. Nobody once the month is locked
// A PIC while the VM has not quoted yet: nothing to do, so the ASINs are only to be read. The dates are chosen when the price is in
const unquoted = () => isClosed() && !isLocked() && !!detail && !detail.round, waiting = () => unquoted() && solo(), may = r => can(r) && !waiting();
const eventName = r => (detail.events.find(e => e.id === r.event) || {}).name || r.eventName || '';
const listed = () => rows.filter(r => r.group === 'list');
const notice = html => `<div class="notice">${html}</div>`;
const say = text => { $('vmSay').innerHTML = text ? notice(esc(text)) : ''; };
const reason = e => esc(String((e && e.message) || e).replace(/\.?$/, '.'));

// ---------------- data ----------------
// The lists first, then what belongs to the month: a change in between makes rev too old, never too new, so the database refuses to close it.
async function readList(m){
  const {data, error} = await sb.from('vm_lists').select('month,status,opened_at,opened_by_name,rev,close_no,closed_at,closed_by_name,round_no,locked_at,locked_by_name').order('month');
  if(error) throw error;
  // the latest list still ahead, else next month: the one to open
  m = m || [...data].reverse().map(x => x.month).find(x => x >= thisMonth()) || VL.addMonths(thisMonth(), 1);
  const l = data.find(x => x.month === m), all = (t, cols, key) => fetchAllRows(o => sb.from(t).select(cols, o).eq('month', m).order(key));
  const [items, done, lines, asins, round, quotes, log, events, vc] = !l ? [[], [], [], [], [], [], [], [], []] : await Promise.all([all('vm_list_items', 'sku,added,removed,start_date,end_date,event_id,rev,updated_by_name', 'sku'), all('vm_list_done', 'pic,skus,changed,done_at,done_by_name', 'pic'),
    l.status === 'closed' ? readLines(m, l.close_no) : [],
    l.round_no ? all('vm_deal_asins', 'asin,sku,extra,status,price,funding,price_round,vrp_missing,lowest_price,note,manual_po,manual_qty,vrp,list_price,was_price,needs_reason,version,cm3,cm3_reason,numbers,units,total_funding,warnings,ask_price,ask_funding,pic_note,start_date,end_date,final,final_reason,final_at,final_by_name,gmv,event_id,event_name,decided_at,decided_by_name,decided_round,return_reason,returned_at,returned_by_name', 'asin') : [],
    l.round_no ? fetchAllRows(o => sb.from('vm_quote_rounds').select('round_no,file_name,loaded_at,loaded_by_name', o).eq('month', m).eq('round_no', l.round_no).order('round_no')) : [],
    l.round_no ? fetchAllRows(o => sb.from('vm_quote_lines').select('round_no,asin,price,funding', o).eq('month', m).not('price', 'is', null).order('round_no').order('asin')) : [],
    l.round_no ? fetchAllRows(o => sb.from('vm_list_changes').select('id,changed_at,action,changed_by_name,asin:new_value->>asin,round:new_value->round,price:new_value->ask_price,funding:new_value->ask_funding,items:new_value->items', o).eq('month', m).in('action', [...VQ.DECISIONS, 'ask_file', 'final_file']).order('id')) : [],
    fetchAllRows(o => sb.from('deal_events').select(EP.COLS, o).order('id')), l.round_no ? readVc([...new Set([m, today()])].sort()[0]) : []]);
  return {lists: data, month: m, detail: {month: m, items: new Map(items.map(i => [i.sku, i])), done, lines, asins, round: round[0] || null, quotes, log, vc, events: EP.sort(events)}};
}
const readVc = from => fetchAllRows(o => sb.from('deal_plan').select('id,sku,type,start_date,end_date,status,removed_at', o).is('removed_at', null).gte('end_date', from).order('id'));
// what is still open in the locked months, whichever month is on screen: Manual POs without a price, and those on the days of a Vendor Central deal
async function readLeft(all){
  if(!all.some(l => l.locked_at)) return null;
  const rows = await fetchAllRows(o => sb.from('vm_deal_asins').select('month,asin,sku,final,manual_po,needs_reason,start_date,end_date', o).in('final', ['wait', 'run']).or('manual_po.is.true,needs_reason.is.true').order('month').order('asin')), waits = rows.filter(r => r.final === 'wait'), runs = rows.filter(r => r.final === 'run' && r.manual_po && r.end_date >= today());
  const months = [...new Set(waits.map(r => r.month))], [items, vc] = await Promise.all([months.length ? fetchAllRows(o => sb.from('vm_list_items').select('month,sku,start_date', o).in('month', months).not('start_date', 'is', null).order('month').order('sku')) : [], runs.length ? readVc(today()) : []]);
  return {owes: rows.filter(r => r.final === 'run' && r.needs_reason).map(r => ({month: r.month, sku: r.sku})), waits: waits.map(r => ({month: r.month, sku: r.sku, start: (items.find(i => i.month === r.month && i.sku === r.sku) || {}).start_date || ''})), hits: runs.map(r => ({month: r.month, sku: r.sku, start: r.start_date, end: r.end_date})).map(r => ({...r, clash: VF.clashes(r, vc)})).filter(r => r.clash.length)};
}
const readLines = (m, no) => fetchAllRows(o => sb.from('vm_list_lines').select('sku,asin,product_name,pic,main_pl,sub_pl,lifecycle,channel,added,why,start_date,end_date,y4a,amz,inc,ams,moc,moc_after', o).eq('month', m).eq('close_no', no).order('sku'));
async function refreshList(){
  const me = ++listRun;
  try { const r = await readList(month), l = await readLeft(r.lists); if(me !== listRun) return; ({lists, month, detail} = r); left = l; listsError = ''; }
  catch(e){ if(me !== listRun) return; console.error(e); lists = detail = null;
    listsError = missingSchema(e) ? 'Chưa có bảng: chạy <b>supabase_deal_plan.sql</b>, <b>supabase_vm_list.sql</b>, <b>supabase_vm_quote.sql</b> rồi <b>supabase_vm_final.sql</b> trong SQL Editor.' : 'Không tải được danh sách VM: ' + reason(e) + ' Bấm Tải lại để thử lại.'; }
  draw(); lateCosts();
}
// the deals of every locked month that got their cost since: the page of a leader stores it, whichever month is on screen (the others see it: readCosts)
let filling = null;
const lateLocked = () => { if(filling || !lead() || !(lists || []).some(l => l.locked_at)) return;
  filling = VmLocked.fillLate(async (m, items) => { if(busy) return; const bad = await save('fill_vm_final', {p_month: m, p_items: items}); if(bad) console.error(bad); }).catch(e => console.error(e)).finally(() => { filling = null; }); };
async function readSkus(){
  const skus = await fetchAllRows(o => sb.from('skus').select('sku,asin,product_name,main_pl,sub_pl,pic,lifecycle,channel', o).order('sku')).catch(e => { throw Object.assign(new Error(e.message || e), {what: 'danh sách SKU'}); });
  owners = new Map(skus.map(s => [s.sku, s.pic || VL.NOBODY])); catalog = new Map(skus.map(s => [s.sku, s]));
  // a PIC opens the tab on their own SKUs
  if(F.pic === null){ F.pic = mine() && skus.some(s => s.pic === mine()) ? [mine()] : []; F.own = on('pic'); }
  return skus;
}
async function loadNumbers(){
  const skus = await readSkus();
  if(isClosed()) draw();   // a closed list does not wait for the numbers
  // every SKU, also those the other tabs hide
  return {skus, ...await INV.fresh(skus.map(s => s.sku), skus.filter(s => !isInactiveSku(s)).map(s => s.sku))};
}
async function load(){
  const me = ++run;
  $('vmReload').disabled = true; nums = catalog = null; live = {}; numsError = ''; listsError = ''; detail = null; costs.clear(); VmBudget.forget(); say(''); draw();
  const reading = loadNumbers().then(value => ({value}), error => ({error}));
  numsReady = reading.then(n => { if(me === run && n.value) nums = n.value; });
  const [n] = await Promise.all([reading, refreshList()]);
  if(me !== run) return;   // a newer load is on its way
  $('vmReload').disabled = false;
  if(n.error){ console.error(n.error); numsError = `Không tải được ${n.error.what || 'số liệu'}, nên trang chưa gợi ý SKU nào và chưa chốt được danh sách: ${reason(n.error)} Bấm Tải lại để thử lại.`; }
  else nums = n.value;
  draw(); lateCosts(); lateLocked();
}
// Accepted without a cost, and the SKU has it now: everybody sees the CM3, and the page of somebody who may change the ASIN stores it
// (fill_vm_cm3). Never fails: what cannot be read stays as it is stored
let costing = Promise.resolve();   // over when the costs that arrived late were read and stored
const lateCosts = () => (costing = Promise.all([costing, readCosts().catch(e => console.error(e))]));
async function readCosts(){
  const m = month, list = deals.filter(r => WD.lacksCost(r) && !costs.has(costKey(r)));
  if(!list.length) return storeCosts();
  list.forEach(r => costs.set(costKey(r), null));
  const queue = [...list], keys = new Map(list.map(r => [r, costKey(r)]));
  const work = async () => { for(let r; (r = queue.shift());) try { const DC = await V2.dealCalc(); costs.set(keys.get(r), WD.withCost(r, await DC.load(r.sku, WD.loadAt(r, new Date())), DC, V3.cm3Calc)); } catch(e){ console.error(e); costs.delete(keys.get(r)); } };
  await Promise.all([1, 2, 3, 4].map(work));
  if(month !== m || !deals.length) return;
  if(list.some(r => costs.get(keys.get(r)))) drawTable();
  return storeCosts();
}
// not under an open form: the version in it would be an old one. Called again when the form closes
async function storeCosts(){
  const list = deals.filter(r => WD.lacksCost(r) && can(r) && late(r) && !late(r).sent);   // sent: it was refused, so it is only shown until the page is read again
  if(!list.length || busy || document.querySelector('dialog[open]:not([data-wait])')) return;
  const m = month, items = list.map(r => ({asin: r.asin, version: r.version, numbers: late(r)}));
  list.forEach(r => costs.set(costKey(r), {...late(r), sent: true}));
  const bad = await save('fill_vm_cm3', {p_month: m, p_items: items});
  if(bad) console.error(bad); else if(month === m){ const back = deals.filter(r => r.needsReason && items.some(i => i.asin === r.asin)).map(r => r.sku); if(back.length) say(`${back.join(', ')} đã có cost và CM3 đang âm, nên về "Chờ PIC quyết định". Mở ASIN để ghi lý do hoặc đổi quyết định.`); }
}
// One save: the call, then the list as the database has it now, whatever the answer was: somebody else may have changed it, or the answer
// got lost. → null when saved, else {code, message}. Nothing on the page can be pressed meanwhile.
// got: takes what the function returned
async function save(name, args, got){
  busy = true; lock(); say('');
  let res;
  try { res = await sb.rpc(name, args).abortSignal(AbortSignal.timeout(SAVE_WAIT)); } catch(e){ res = {error: e}; }
  await refreshList();
  busy = false; draw();
  if(!res.error){ if(got) got(res.data); return null; }
  console.error(res.error);
  return res.status && res.error.code ? {code: res.error.code, message: String(res.error.message)}
    : {code: '', message: 'Không nhận được trả lời từ database, chưa biết đã lưu hay chưa. Xem lại bảng, chưa có thì làm lại.'};
}
const CARDS = ['vmTodo', 'vmTop', 'vmQuote', 'vmChart', 'vmBody', 'vmProg'];
const lock = () => { CARDS.forEach(id => { $(id).inert = busy; }); $('vmMonth').disabled = !month || busy; };

// ---------------- page ----------------
function monthOptions(){
  const now = thisMonth(), all = new Set((lists || []).map(l => l.month));
  for(let i = -1; i <= 12; i++) all.add(VL.addMonths(now, i));
  if(month) all.add(month);
  return [...all].sort().map(m => `<option value="${m}"${m === month ? ' selected' : ''}>${my(m)}${listOf(m) ? listOf(m).locked_at ? ' · đã khóa' : listOf(m).status === 'closed' ? ' · đã chốt' : ' · đã mở' : ''}</option>`).join('');
}
function draw(){
  if(month) $('vmMonth').innerHTML = monthOptions();
  lock();
  const l = month && listOf(month), show = on => { CARDS.forEach(id => { $(id).hidden = !on; }); }, box = html => { show(false); $('vmState').innerHTML = html; };
  rows = []; deals = [];
  $('vmInfo').innerHTML = ''; drawLeft();
  if(listsError) return box(notice(listsError));
  if(!month || !lists) return box('<div class="empty">Đang tải danh sách, tồn kho, hàng về và số bán…</div>');
  if(!l) return box(month < thisMonth() ? notice(`Tháng ${my(month)} đã qua, không mở được danh sách.`)
    : `<div class="empty"><p>Tháng ${my(month)} chưa mở danh sách VM.</p>${lead() ? `<button class="btn primary" type="button" id="vmOpen"${busy ? ' disabled' : ''}>${busy ? 'Đang mở…' : `Mở danh sách tháng ${my(month)}`}</button>` : 'Leader hoặc manager mở danh sách ở trang này.'}</div>`);
  const info = [], who = (name, t, what) => `${name ? `, ${esc(name)} ${what}` : ''} ngày ${t}`;
  if(l.locked_at) info.push(`Kỳ <b>${my(month)}</b>: <b>đã khóa</b>${who(l.locked_by_name, clock(l.locked_at), 'khóa')}, không mở lại được`);
  if(l.status === 'closed') info.push(`Danh sách tháng <b>${my(month)}</b>: <b>đã chốt</b>${who(l.closed_by_name, clock(l.closed_at), 'chốt')}`);
  else {
    start = VL.startDay(month, today());
    info.push(`Danh sách tháng <b>${my(month)}</b>: <b>đang mở</b>${who(l.opened_by_name, at(l.opened_at), 'mở')}`, `Ngày tạm: <b>${dmy(start)}</b> (ASIN chưa chọn ngày thì hàng về tính tới trước ngày này)`);
    if(nums){
      const last = (a, f) => a.map(r => r[f]).filter(Boolean).sort().pop();
      info.push(`Tồn kho tới: <b>Y4A ${dmy(last(nums.sell, 'y4a_as_of'))} · AMZ ${dmy(last(nums.asin, 'log_date') || last(nums.sell, 'amz_as_of'))}</b>`, `File hàng về: <b>${dmy(last(nums.inc, 'log_date'))}</b>`, `Số bán tới: <b>${dmy(nums.max)}</b>`);
    }
  }
  $('vmInfo').innerHTML = info.map(x => `<span>${x}</span>`).join('');
  if(!detail || detail.month !== month) return box('<div class="empty">Đang tải danh sách…</div>');
  if(l.status === 'closed'){
    if(detail.round) $('vmInfo').innerHTML += `<span>Báo giá VM: <b>vòng ${detail.round.round_no}</b>${who(detail.round.loaded_by_name, clock(detail.round.loaded_at), 'đưa lên')}, file ${esc(detail.round.file_name)}</span>`;
    if(!catalog && !numsError) return box('<div class="empty">Đang tải danh sách SKU…</div>');
    rows = VL.closed(detail.lines, detail.items);
    if(catalog) deals = VQ.follow(VQ.term(detail.asins, rows, detail.items, catalog), detail.quotes, detail.log);   // without the SKU list nobody knows who holds an ASIN now
    const file = lastFile(), off = VF.changed(deals, file && file.items); deals = deals.map(r => ({...r, awaits: VQ.awaits(r), offFile: off.has(r.asin), clash: r.final === 'run' ? VF.clashes(r, detail.vc) : []}));
    if(l.locked_at){ const runs = new Map(deals.filter(r => r.final === 'run').map(r => [r.sku, r])); rows = rows.map(r => runs.has(r.sku) ? {...r, start: runs.get(r.sku).start, end: runs.get(r.sku).end} : r); }   // the days it runs
  }
  else {
    if(numsError) return box(notice(numsError));
    if(!nums) return box('<div class="empty">Đang tải tồn kho, hàng về và số bán…</div>');
    try { rows = VL.build(nums.skus, nums, start, INV, detail.items); } catch(e){ console.error(e); return box(notice('Chưa tính được gợi ý: ' + reason(e))); }
  }
  $('vmState').innerHTML = ''; show(true); $('vmQuote').hidden = l.status !== 'closed' || !lead() || !!l.locked_at;
  drawTodo(); drawProgress(); drawFilters(); drawTable();
}
const lastFile = () => [...detail.log].reverse().find(c => c.action === 'final_file') || null;   // the last final list that was downloaded
// First of all, whichever month is on screen: the Manual POs of locked months without a price, for the leader; those on the days of a Vendor Central deal, for the PIC
function drawLeft(){
  const waits = left && lead() ? left.waits : [], owes = left && lead() ? left.owes : [], hits = left && catalog ? left.hits.filter(r => lead() || (!!mine() && owners.get(r.sku) === mine())) : [], months = [...new Set(waits.map(r => r.month))];
  $('vmLeft').hidden = !waits.length && !hits.length && !owes.length;
  $('vmLeft').innerHTML = months.map(m => { const own = waits.filter(r => r.month === m), past = own.filter(r => r.start && r.start < today()); return `<div class="card vm-top vm-todo"><b class="vm-n">${own.length}</b><span>ASIN "Manual PO, chờ giá VM", kỳ ${my(m)}${past.length ? ` <span class="badge red">Đã qua ngày bắt đầu: ${past.length}</span> ${past.map(r => esc(r.sku)).join(', ')}` : ''}</span><button class="btn primary" type="button" data-left="${m}">Mở ${own.length} ASIN này</button></div>`; }).join('')
    + [...new Set(owes.map(r => r.month))].map(m => { const own = owes.filter(r => r.month === m); return `<div class="card vm-top vm-todo"><b class="vm-n">${own.length}</b><span>VM deal đã khóa có <b>CM3 âm, chưa có lý do</b>, kỳ ${my(m)}: ${own.map(r => esc(r.sku)).join(', ')}. Deal vẫn chạy.</span><button class="btn primary" type="button" data-left="${m}" data-part="run">Mở để ghi lý do</button></div>`; }).join('')
    + (hits.length ? notice(`<span><b>${hits.length} VM deal đã khóa đang trùng ngày với deal VC.</b> Có Manual PO nên vẫn chạy: dời hoặc bỏ deal VC ở <a href="deal-plan.html">Kế hoạch deal</a>.${hits.map(r => `<br><b>${esc(r.sku)}</b> VM deal ${dm(r.start)}–${dmy(r.end)}, deal VC ${esc(VmLock.vcText(r.clash))}${lead() ? ` · PIC ${esc(picName(owners.get(r.sku) || VL.NOBODY))}` : ''}`).join('')}</span>`) : '');
}
const CHECK = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.5 3 3 6-7"/></svg>';
// what waits for this person, before anything else; the button shows exactly those
const todo = () => deals.filter(r => WD.waits(r, mine(), lead()));
// how far this person is with the ASINs that have a price, and which one comes next: in the order of the table, the ones sent back first
const own = () => deals.filter(r => !r.final && r.pic === mine() && r.status !== 'waiting');
function progress(){
  const left = todo(), of = own(), at = r => { const i = shown.indexOf(r); return i < 0 ? shown.length : i; };
  return {total: of.length, done: of.filter(r => !left.includes(r)).length, next: [...left].sort((a, b) => (b.status === 'returned') - (a.status === 'returned') || at(a) - at(b))[0] || null};
}
const CLOCK = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
function waitHtml(){
  const own = rows.some(r => r.group === 'list' && can(r));
  return `${CLOCK}<span><b>Đang chờ VM báo giá, bạn chưa cần làm gì.</b> ${own ? 'Khi có giá, ASIN của bạn hiện ngay ở đây để đồng ý, trả giá hoặc từ chối.' : `Bạn không có ASIN nào trong danh sách tháng ${my(month)}.`}</span>`;
}
function drawTodo(){
  $('vmTodo').className = 'card vm-top vm-todo' + (waiting() ? ' wait' : '');
  if(waiting()){ F.todo = false; $('vmTodo').hidden = false; $('vmTodo').innerHTML = waitHtml(); return; }
  if(oneList() && solo() && !isLocked()){ F.todo = false; const p = progress(), asks = own().filter(r => r.status === 'counter').length, sent = todo().filter(r => r.status === 'returned').length; $('vmTodo').hidden = false; $('vmTodo').className += p.total && !p.next ? ' end' : '';
    $('vmTodo').innerHTML = !p.total ? `${CLOCK}<span>VM chưa báo giá ASIN nào của bạn trong tháng ${my(month)}.</span>` : `${p.next ? '' : `<i class="vm-tick">${VmOffer.TICK}</i>`}${VmOffer.progressHtml(p)}${p.next ? `<button class="btn primary" type="button" data-next>${!p.done ? 'Quyết định từng ASIN' : p.total - p.done > 1 ? 'Quyết định tiếp' : 'Quyết định ASIN cuối'}</button>` : ''}${sent ? `<span class="badge red">${sent} ASIN bị trả về</span>` : ''}${!p.next && asks ? `<span class="vm-none">${asks} ASIN trả giá đang chờ VM. VM trả lời thì ASIN hiện lại để bạn quyết định.</span>` : ''}`; return; }
  const n = todo().length, back = todo().filter(r => r.status === 'returned').length, any = !!detail.round && !!catalog && !isLocked() && (!!mine() || (lead() && n > 0));
  if(!n) F.todo = false;
  $('vmTodo').hidden = !any;
  $('vmTodo').innerHTML = !any ? '' : n ? `<b class="vm-n">${n}</b><span>ASIN đang chờ bạn quyết định, tháng ${my(month)}${back ? `, trong đó <b>${back} ASIN bị trả về</b>` : ''}</span><button class="btn${F.todo ? '' : ' primary'}" type="button" data-todo>${F.todo ? 'Xem lại tất cả' : `Mở ${n} ASIN này`}</button>` : `<span class="badge green">Xong</span><span>Không còn ASIN nào chờ bạn quyết định, tháng ${my(month)}</span>`;
}
function drawProgress(){
  const list = VL.progress(rows, detail.done), closed = isClosed(), me = mine(), own = me && list.find(p => p.pic === me), sum = f => list.reduce((t, p) => t + f(p), 0);
  const quoted = closed && detail.round, count = (of, f) => of.filter(f).length, asking = deals.filter(r => r.status === 'counter'), inPart = me ? deals.filter(r => r.pic === me) : [];
  const b = (attr, label, pri) => `<button class="btn${pri ? ' primary' : ''}" type="button" ${attr}>${label}</button>`, state = p => p.done ? '<span class="badge green">Đã xong</span>' : '<span class="badge gray">Chưa xong</span>';
  const note = p => p.done ? `${esc(p.mark.done_by_name || '')} ${at(p.mark.done_at)}` : p.mark && !closed ? `Danh sách đã đổi sau lần báo xong ${at(p.mark.done_at)}` : '';
  // the line on top: a PIC's own part, else the whole list
  const locked = isLocked(), of = me && inPart.length ? inPart : deals, cnt = f => count(of, r => r.final === f), file = lastFile(), off = count(deals, r => r.offFile);
  $('vmSum').innerHTML = locked && deals.length ? `<b>${of === inPart ? 'Phần của bạn: ' : ''}${cnt('run')} ASIN sẽ chạy</b> · ${cnt('skip')} không chạy · ${cnt('wait')} Manual PO chờ giá VM${!lead() ? '' : ` <small class="sk-was">${file ? `Danh sách cuối: ${esc(file.changed_by_name || '')} tải ${clock(file.changed_at)}` : 'Chưa tải danh sách cuối để gửi VM'}</small>`}${off ? ` ${OFF_FILE} <small class="sk-was">${off} ASIN, cần tải và gửi lại VM</small>` : ''}`
    : quoted && inPart.length ? `<b>Phần của bạn: ${inPart.length} ASIN</b>${solo() ? '' : ` · ${count(inPart, r => WD.waits(r, me, false))} đang chờ bạn`}${count(inPart, r => r.status === 'waiting') ? ` · ${count(inPart, r => r.status === 'waiting')} chờ VM báo giá` : ''}`
    : quoted && deals.length ? `<b>${deals.length} ASIN</b> · ${count(deals, r => r.price !== null)} có giá VM · ${count(deals, r => r.status === 'counter')} PIC trả giá · ${count(deals, r => r.status === 'waiting')} chờ giá VM · ${count(deals, r => r.extra)} VM tự thêm`
    : own && waiting() ? `<b>Phần của bạn: ${own.skus.length} ASIN</b>${own.done ? ` <small class="sk-was">Bạn đã báo xong danh sách ${at(own.mark.done_at)}</small>` : ''}`
    : own ? `<b>Phần của bạn: ${own.skus.length} ASIN</b> · ${own.nodate} chưa có ngày ${state(own)} <small class="sk-was">${note(own)}</small>`
    : `<b>${sum(p => p.skus.length)} ASIN</b> · ${sum(p => p.nodate)} chưa có ngày${unquoted() ? '' : ` · ${list.filter(p => p.done).length}/${list.length} PIC đã xong`}` + (closed || !lead() ? closed && lead() ? ' <small class="sk-was">Có báo giá của VM rồi mới khóa kỳ được.</small>' : '' : ' <small class="sk-was">Chốt xong thì tải được file gửi VM và đưa báo giá lên.</small>');
  $('vmActs').innerHTML = (own && !own.done && !closed ? b(`data-done="${esc(me)}"`, 'Xong', 1) : '') + (!lead() ? '' : locked ? count(deals, r => r.final === 'run') ? b('data-act="final"', 'Tải danh sách cuối', !file || off) : '' : closed ? b('data-act="file"', 'Tải file gửi VM', !quoted) + (quoted ? asking.length ? b('data-act="asks"', `Chỉ tải ASIN trả giá (${asking.length})`, 1) : '' : b('data-act="reopen"', 'Mở lại')) + (quoted ? b('data-act="lock"', 'Khóa kỳ', !asking.length) : '') : b('data-act="close"', 'Chốt danh sách', 1)) + b('data-act="history"', 'Lịch sử');
  // first of all for the leader and the manager, last for viewers and guests; a PIC has their own part in the line on top
  const slot = $(lead() ? 'vmProgTop' : 'vmProgEnd'); if(!slot.contains($('vmProg'))) slot.append($('vmProg')); $('vmProg').hidden = solo() || unquoted();   // nor while everybody waits for the VM: no PIC has anything to do
  const people = list.filter(p => p.pic !== VL.NOBODY), now = quoted ? [...new Set(deals.map(r => r.pic))].filter(p => p !== VL.NOBODY) : [], left = now.filter(p => deals.some(r => WD.waits(r, p, false))).length;   // now: who has the SKU today, not at the closing
  $('vmProgSum').innerHTML = !people.length ? '' : (locked ? '' : quoted ? left ? `<b>${left}/${now.length} PIC</b> còn ASIN chờ quyết định. ` : 'Mọi PIC đã quyết định xong. ' : `<b>${people.filter(p => p.done).length}/${people.length} PIC</b> đã xong. `) + 'Bấm một PIC để chỉ xem ASIN của người đó.';
  $('vmPics').innerHTML = !list.length ? '<div class="empty">Chưa có ASIN nào trong danh sách.</div>' : picTable(list, {quoted, locked, closed, state, note});
  drawFlow({quoted, people}); drawRanges();
}
// One line a PIC: how many ASINs and what became of them, as a bar and in numbers; a press on the line shows only theirs. [label, colour of the bar, is it this one?]
// Open: with or without dates; with the prices of the VM: the answers; locked: what runs. "Chờ" stays pale in the bar: the bar fills up as the answers come
const PARTS = {open: [['Có ngày chạy', 'ok', r => !!r.start], ['Chưa có ngày', 'todo', r => !r.start]],
  quoted: [['Đồng ý', 'ok', r => r.status === 'accepted'], ['Trả giá', 'ask', r => r.status === 'counter'], ['Từ chối', 'no', r => r.status === 'declined'], ['Chờ quyết định', 'todo', r => r.status === 'pending' || r.status === 'returned'], ['Chờ giá VM', 'vm', r => r.status === 'waiting', 1]],
  locked: [['Sẽ chạy', 'ok', r => r.final === 'run'], ['Không chạy', 'no', r => r.final === 'skip'], ['Chờ giá VM', 'vm', r => r.final === 'wait', 1]]};
function picTable(list, {quoted, locked, closed, state, note}){
  const of = quoted ? deals : rows.filter(r => r.group === 'list'), who = quoted ? [...new Set(of.map(r => r.pic))].sort((a, b) => a.localeCompare(b, 'vi')).map(pic => list.find(p => p.pic === pic) || {pic}) : list;   // with prices: who has the SKU today, also one the VM added
  const parts = PARTS[locked ? 'locked' : quoted ? 'quoted' : 'open'].filter(([, , is, rare]) => !rare || of.some(is)), noDate = quoted && !locked && of.some(r => !r.start);
  const line = (own, head, last) => { const n = parts.map(([, , is]) => own.filter(is).length), all = own.length, num = (v, cls = '') => `<td class="num${v ? '' : ' nil'}${cls}">${v}</td>`;
    return `${head}<td class="vm-pg-bar"><span aria-hidden="true">${parts.map(([, cls], i) => n[i] ? `<i class="${cls}" style="flex-grow:${n[i]}"></i>` : '').join('')}</span></td>${num(all, ' all')}${n.map((v, i) => num(v, parts[i][1] === 'todo' && v ? ' due' : '')).join('')}${noDate ? num(own.filter(r => !r.start).length) : ''}${closed ? '' : `<td>${last}</td>`}</tr>`; };
  return `<table class="vm-pg"><thead><tr><th>PIC</th><th class="vm-pg-bar"></th><th class="num">Check</th>${parts.map(([label, cls]) => `<th class="num"><i class="${cls}" aria-hidden="true"></i>${label}</th>`).join('')}${noDate ? '<th class="num">Thiếu ngày</th>' : ''}${closed ? '' : '<th>Báo xong</th>'}</tr></thead><tbody>${who.map(p => { const nobody = p.pic === VL.NOBODY, when = nobody || !p.mark ? '' : note(p);
      return line(of.filter(r => r.pic === p.pic), `<tr${when && closed ? ` title="Báo xong danh sách: ${esc(when)}"` : ''}><td><button type="button" data-who="${esc(p.pic)}" aria-pressed="${F.pic.includes(p.pic)}">${esc(picName(p.pic))}</button></td>`, nobody ? '<span class="badge amber">Cần gán PIC</span>' : `${state(p)}${when ? `<small>${when}</small>` : ''}`); }).join('')}</tbody>${who.length > 1 ? `<tfoot>${line(of, '<tr><td>Cả team</td>', '')}</tfoot>` : ''}</table>`;
}
// The four steps of a month, and in which one it is. Under each: who did it and when, or what is to be done.
// A round is for the whole month. Once every PIC has answered and somebody asks for another price, the month is back at "Hỏi giá VM", with the next round
function drawFlow({quoted, people}){
  const l = listOf(month), done = (name, t, what) => [what, name && esc(name), t].filter(Boolean).join(' '), of = (...s) => deals.filter(r => !r.final && s.includes(r.status)).length, wait = of('pending', 'returned'), asks = of('counter'),
    no = quoted ? detail.round.round_no : 0, again = !!no && !wait && asks > 0, now = l.locked_at ? 4 : again ? 1 : quoted ? 2 : l.status === 'closed' ? 1 : 0;
  const ask = again ? lead() ? `${asks} ASIN trả giá: gửi file, chờ VM trả lời` : `${asks} ASIN trả giá, đang chờ VM trả lời` : lead() ? 'Gửi file, chờ VM báo giá' : 'Đang chờ VM báo giá';
  const steps = [['PIC chọn ASIN', `${people.filter(p => p.done).length}/${people.length} PIC đã xong`, done(l.closed_by_name, l.closed_at && clock(l.closed_at), 'Chốt:')], ['Hỏi giá VM', now === 1 ? ask : 'Chốt danh sách rồi gửi file cho VM', quoted && done(detail.round.loaded_by_name, clock(detail.round.loaded_at), `Vòng ${no}:`)],
    ['PIC quyết định', now === 2 ? wait ? `${wait} ASIN chờ quyết định${asks && lead() ? `, xong hết thì gửi VM vòng ${no + 1}` : ''}` : 'Không còn ASIN chờ quyết định' : again ? `Đã trả lời hết vòng ${no}` : 'Đồng ý, trả giá hoặc từ chối', l.locked_at && `${deals.filter(r => r.status === 'accepted').length} ASIN đồng ý`], ['Khóa kỳ', 'Gửi danh sách cuối cho VM', l.locked_at && done(l.locked_by_name, clock(l.locked_at), 'Khóa:')]];
  const round = now === 1 ? no + 1 : now === 2 ? no : 0;
  $('vmFlow').innerHTML = steps.map(([title, todo, past], i) => `<li class="${i < now ? 'done' : i === now ? 'now' : ''}"${i === now ? ' aria-current="step"' : ''}><span class="vm-dot" aria-hidden="true">${i < now ? CHECK : i + 1}</span><span><b>${title}${round && i === now ? ` <span class="vm-round">Vòng ${round}</span>` : ''}</b><small>${i < now ? past : todo}</small></span></li>`).join('');
}
// ---------------- the ASINs through every step ----------------
// The chart follows the filters PIC and Main PL. What is pressed in it is in the table with exactly these ASINs: the other filters are blank meanwhile and come back with "Bỏ chọn"
const inChart = (r, but) => has('pic', but, text(r.pic), owners.get(r.sku)) && has('pl', but, text(r.pl)), stepRows = () => deals.filter(r => inChart(r) && CH.inPart(r, step));
const OTHER = ['lc', 'why', 'st', 'holder'];
function drawChart(){
  const there = isClosed() && deals.length > 0, box = $('vmChart'), had = document.activeElement, key = had && box.contains(had) && had.dataset.part;
  box.hidden = !there;
  if(!there) return;
  const list = CH.steps(deals.filter(r => inChart(r)), {quoted: !!detail.round, locked: isLocked()}), who = [on('pic') && (solo() ? 'bạn' : words('pic')), on('pl') && words('pl')].filter(Boolean).join(' · ');
  $('vmSteps').innerHTML = `<div class="hint">${who ? `Chỉ gồm ASIN của <b>${esc(who)}</b>` : 'Mọi PIC và Main PL'}. Bấm một bước hay một nhóm để xem đúng các ASIN đó ở bảng.</div>${CH.worst(list) ? `<p class="ch-sum"><b>${CH.worst(list)}</b></p>` : ''}${CH.stepsHtml(list, group === 'step' ? step : '')}`;
  const back = key && box.querySelector(`[data-part="${key}"]`); if(back) back.focus({preventScroll: true});
}
function pickStep(key){
  if(group === 'step' && step === key) return leaveStep();
  if(group !== 'step'){ before = {group, todo: F.todo, ...Object.fromEntries(OTHER.map(k => [k, F[k]]))}; F.todo = false; OTHER.forEach(k => { F[k] = []; }); }
  step = key; group = 'step'; picked.clear(); drawTodo(); drawFilters(); drawTable();
  const row = [...$('vmTable').querySelectorAll('tbody tr')].slice(0, 4).pop(); if(row) row.scrollIntoView({block: 'nearest', behavior: 'smooth'});
}
// Back to the part and the filters of before, without drawing. Every way out of a step goes through here
function restore(){
  if(group !== 'step') return;
  group = before.group; OTHER.forEach(k => { F[k] = before[k]; });
}
function leaveStep(){
  if(group !== 'step') return;
  restore(); F.todo = before.todo; picked.clear(); drawTodo(); drawFilters(); drawTable();
}
const text = v => v || '-';   // '-' = blank, in a filter
const BOXES = [['pic', 'vmPic', 'PIC'], ['pl', 'vmPl', 'Main PL'], ['st', 'vmSt', 'Trạng thái'], ['holder', 'vmHolder', 'Đang chờ ai'], ['lc', 'vmLc', 'Lifecycle'], ['why', 'vmWhy', 'Lý do']];
let boxes = null;   // the filter boxes (filter-pick.js)
const on = k => !!(F[k] && F[k].length), has = (k, but, ...v) => !on(k) || k === but || v.some(x => F[k].includes(x));   // but = the filter that does not count
// a value of a filter as it is read on the page, and the picked ones
const label = (k, v) => k === 'pic' ? picName(v) : k === 'st' ? VQ.LABELS[v][0] : k === 'why' ? VL.REASON[v] : v === '-' ? k === 'holder' ? 'Không chờ ai' : 'Chưa có' : v, words = k => FP.names(F[k].map(v => label(k, v)));
// the quick search of the top bar is the search of this page; blank = 'Unclassified' there, as in ROWS. Not in "đang chờ bạn" and not in a step of the chart: those show exactly their ASINs
const searched = () => F.todo || group === 'step' ? '' : GS.sku || (GS.pl ? GS.pl.name : GS.text) || '';
const quick = r => matchGS({sku: r.sku, asin: r.asin, productName: r.name, mainPL: r.pl || 'Unclassified', subPL: r.subPl || 'Unclassified', pic: r.pic});
const reasonsOf = r => r.reasons || (closedOf(r) || {}).reasons || [];
// a closed line is found under the PIC of the closing and under the one its SKU has now; the reasons are those of the list, status and holder those of the quoted month
const passes = (r, but) => (!r.status || (has('st', but, r.state) && has('holder', but, text(r.awaits)))) && has('pic', but, text(r.pic), owners.get(r.sku)) && has('pl', but, text(r.pl)) && has('lc', but, text(r.lifecycle)) && ((!r.reasons && group !== 'one') || has('why', but, ...reasonsOf(r))) && quick(r);
const inFilter = r => F.todo ? !!r.status && WD.waits(r, mine(), lead()) : passes(r);
const inPart = (r, g) => g === 'one' ? !!r.status : g === 'counter' ? r.status === 'counter' && !r.final : r.group === g;
// the PIC that is filtered, in the progress
const markPic = () => { const box = $('vmPics'); if(box.querySelectorAll) box.querySelectorAll('[data-who]').forEach(b => b.setAttribute('aria-pressed', String(F.pic.includes(b.dataset.who)))); };
// what a filter can be: Main PL only those of the picked PICs
function valuesOf(k){
  const values = (f, of) => [...new Set((of || [...rows, ...deals]).map(r => text(r[f])))].sort((a, b) => (a === '-') - (b === '-') || a.localeCompare(b, 'vi'));
  return k === 'pl' ? values('pl', [...rows, ...deals].filter(r => has('pic', '', text(r.pic), owners.get(r.sku)))) : k === 'st' ? Object.keys(VQ.LABELS).filter(s => deals.some(r => r.state === s)) : k === 'holder' ? values('awaits', deals)
    : k === 'why' ? Object.keys(VL.REASON).filter(w => rows.some(r => r.reasons.includes(w))) : values(k === 'lc' ? 'lifecycle' : 'pic');
}
// what a box offers: every value with the number of ASINs it gives in this part under the other filters. A status or a holder that this part does not have: those it finds elsewhere, where the page goes then
function optionsOf(k){
  const inStep = group === 'step' && (k === 'pic' || k === 'pl'), g = group === 'step' ? before.group : group, of = r => k === 'pic' ? [text(r.pic), owners.get(r.sku)] : k === 'pl' ? [text(r.pl)] : k === 'lc' ? [text(r.lifecycle)] : k === 'st' ? [r.state] : k === 'holder' ? [text(r.awaits)] : reasonsOf(r);
  const left = inStep ? deals.filter(r => CH.inPart(r, step) && inChart(r, k)) : [...rows, ...deals].filter(r => inPart(r, g) && passes(r, k)), count = list => { const n = new Map(); list.forEach(r => new Set(of(r)).forEach(v => n.set(v, (n.get(v) || 0) + 1))); return n; };
  const n = count(left), far = k === 'st' || k === 'holder' ? count(deals.filter(r => passes(r, k))) : new Map();
  return {all: left.length, hint: k === 'pl' && on('pic') && !solo() ? 'Main PL của ' + words('pic') : '', list: valuesOf(k).map(v => ({v, text: label(k, v), n: n.get(v) || far.get(v) || 0, tag: ''}))};
}
function drawFilters(){
  if(F.own && !on('pic') && valuesOf('pic').includes(mine())) F.pic = [mine()];   // the month before had no ASIN of this PIC
  if(solo()) F.pic = [mine()];
  if($('vmPic').parentElement) $('vmPic').parentElement.hidden = solo();
  BOXES.forEach(([k]) => { if(!(k === 'pic' && solo())){ const list = valuesOf(k); F[k] = (F[k] || []).filter(v => list.includes(v)); } });   // a value this month or this PIC does not have goes away
  boxes.refresh(); markPic();
}
// the button that clears the filters is there while one is on
const boxed = () => BOXES.some(([k]) => on(k) && !(k === 'pic' && solo())), filtered = () => boxed() || !!searched();
// how many ASINs of the part are left, and what is searched in the top bar
function drawCount(all){
  const few = filtered() || F.todo || group === 'step';
  $('vmClear').hidden = !filtered();
  $('vmCount').innerHTML = `${few ? `Đang xem <b>${shown.length}</b> / ${all}` : `Tất cả <b>${all}</b>`} ${group in CLOSED ? 'ASIN' : 'SKU'}${searched() ? ` <span class="dp-by">Tìm “${esc(searched())}”</span>` : ''}`;
}
// the button of a row: what this person can do with it, or why nobody can
function action(r){
  const b = (op, label, pri) => `<button class="btn small${pri ? ' primary' : ''}" type="button" data-op="${op}" data-sku="${esc(r.sku)}" aria-label="${label} ${esc(r.sku)}">${label}</button>`;
  if(r.group === 'noasin' || (r.group === 'out' && r.why !== 'spt' && !r.asin)) return '<i>Thiếu ASIN</i>';
  if(r.why === 'spt') return '<i>Không thêm được</i>';
  return !can(r) ? '' : r.group === 'list' ? b('remove', 'Không check') : r.group === 'removed' ? b('back', 'Lấy lại', 1) : b('add', '+ Thêm', 1);
}
function dates(r){
  const t = r.start && `${dm(r.start)} – ${dm(r.end)}`;
  return (r.group in CLOSED && may(r) ? `<button class="btn small" type="button" data-dates="${esc(r.sku)}" aria-label="Chọn ngày ${esc(r.sku)}">${t || 'Chọn ngày'}</button>` : t || (can(r) && waiting() ? '<span class="vm-none">Chưa chọn</span>' : '—')) + (r.start && r.start < today() ? ' <small class="sk-was">Đã qua</small>' : '');
}
let shown = [];   // the rows of the table
const oneList = () => isClosed() && !!detail && !!detail.round && !lead() && !!catalog;   // the leader keeps the parts: PIC trả giá has the state of the file for the VM
function drawTable(){
  if(oneList() && group !== 'step') group = 'one';
  const closed = isClosed(), all = [...rows, ...deals], hit = all.filter(inFilter), parts = !closed ? Object.keys(GROUPS) : oneList() ? ['one'] : isLocked() ? ['run', 'skip', ...(deals.some(r => r.final === 'wait') ? ['late'] : []), 'list'] : detail.round ? ['quoted', ...(lead() ? ['counter'] : []), 'wait', 'list'] : ['list'];   // before the first quote every ASIN of the closed list waits for a price: one part, not the same ASINs twice
  if(closed && group === 'step') parts.push('step');
  const n = Object.fromEntries(parts.map(g => [g, g === 'step' ? stepRows().length : hit.filter(r => inPart(r, g)).length]));
  if(!parts.includes(group)) group = parts[0];
  if(closed && (on('st') || on('holder') || F.todo) && !n[group]) group = ['quoted', 'wait', 'run', 'skip', 'late'].find(g => n[g]) || group;   // a status or a holder is found where it is
  const ofDeals = group in CLOSED && group !== 'list', columns = columnsOf(group); sort = group === 'counter' ? SORT.counter : ofDeals ? SORT.deal : SORT.list;
  $('vmWhy').disabled = ofDeals && group !== 'one';   // the reasons are those of the list, status and holder those of the quoted month
  ['vmSt', 'vmHolder'].forEach(id => { $(id).disabled = !ofDeals; $(id).parentElement && ($(id).parentElement.hidden = !closed || !detail.round); });
  drawChart(); if(ofDeals) readNow();
  const editor = lead() || !!mine(), wrap = $('vmTable').querySelector('.tablewrap'), was = wrap && [$('vmTable').dataset.of, wrap.scrollTop, wrap.scrollLeft], of = [month, closed, group, group === 'step' && step, sort.key, sort.dir].join();
  const po = lead() ? deals.filter(r => r.status === 'waiting' && r.po && !r.final) : [];
  $('vmWarn').innerHTML = closed && !catalog ? notice('Không tải được danh sách SKU nên chưa hiện được giá VM. Bấm Tải lại để thử lại.')
    : po.length ? notice(`<span><b>${po.length} ASIN có Manual PO nhưng chưa có giá VM</b>: ${po.map(r => `${esc(r.asin)} (${esc(r.sku)})`).join(', ')}. Lấy giá từ VM trước khi khóa kỳ.</span>`) : '';
  $('vmTitle').textContent = closed && !detail.round && !isLocked() ? 'Danh sách chờ funding VM' : group === 'one' && solo() ? 'ASIN của bạn' : 'ASIN hỏi VM';
  $('vmGroups').innerHTML = parts.length === 1 ? '' : parts.filter(g => g !== 'one').map(g => `<button class="cv-btn${g === group ? ' active' : ''}" type="button" data-g="${g}" aria-pressed="${g === group}">${g === 'step' ? `${CLOSED.step}: ${CH.labelOf(step)}` : closed && g === 'list' && !detail.round ? CLOSED.wait : (closed ? CLOSED : GROUPS)[g]} · ${n[g] || 0}</button>`).join('')
    + (group === 'step' ? '<button class="btn small" type="button" data-unpick>Bỏ chọn</button>' : '')
    + (editor && !closed && group === 'list' ? '<button class="btn small" type="button" data-find>+ Thêm ASIN</button>' : '');
  const col = columns.find(c => c[0] === sort.key), by = col[4] || (r => r[sort.key]);
  const first = r => r.final === 'run' && r.needsReason || r.offFile || r.clash && r.clash.length ? 0 : (r.status === 'returned' || !lead()) && WD.waits(r, mine(), lead()) ? 0 : 1;   // sent back to this person, and for a PIC every ASIN that waits for them: on top, whatever the table is sorted by
  shown = (group === 'step' ? stepRows() : hit.filter(r => inPart(r, group))).sort((a, b) => { const x = by(a), y = by(b); return first(a) - first(b) || sort.dir * (col[2] ? (x === y ? 0 : x - y) : String(x).localeCompare(String(y), 'vi')) || (a.sku < b.sku ? -1 : 1); });
  const kept = group in CLOSED ? shown.filter(r => may(r) && !shutPls.has(partOf(r))) : [];
  [...picked].forEach(k => { if(!kept.some(r => r.sku === k)) picked.delete(k); });   // only what is on screen can be chosen
  const head = ([k, label, num], more = '', name = '') => !k ? `<th${more}></th>` : `<th${more}${num ? ' class="num"' : ''} aria-sort="${sort.key === k ? sort.dir > 0 ? 'ascending' : 'descending' : 'none'}">${k === 'sku' && kept.length ? '<input type="checkbox" id="vmAll" aria-label="Chọn tất cả"> ' : ''}<button type="button" class="sk-sort" data-sort="${k}"${name && name !== label ? ` aria-label="${name}"` : ''}>${label}${sort.key === k ? sort.dir > 0 ? ' ▲' : ' ▼' : ''}</button>${k === 'units' ? DealRules.forecastTip() : ''}</th>`;
  const of1 = all.filter(r => (group === 'step' ? !!r.status : inPart(r, group)) && (!solo() || has('pic', '', text(r.pic), owners.get(r.sku)))), found = !shown.length && searched() && boxed() ? of1.filter(quick).length : 0;   // found by the search, but the boxes leave them out
  drawCount(of1.length); if(boxes) boxes.refresh();
  $('vmTable').innerHTML = shown.length ? shortHtml(shown, columns, head)
    : `<div class="empty">${solo() && !filtered() && !F.todo ? 'Bạn không có ASIN nào ở phần này' : `Không có SKU nào${all.some(r => inPart(r, group)) ? ' khớp bộ lọc' : ' ở phần này'}`}.${found ? `<div class="dp-hid">“${esc(searched())}” có <b>${found}</b> ASIN ngoài bộ lọc đang chọn. <button type="button" class="btn small" data-widen>Xem ${found} ASIN này</button></div>` : ''}</div>`;
  $('vmTable').dataset.of = of;
  $('vmHint').textContent = group === 'one' ? '' : ofDeals ? HINT[group] + (group === 'quoted' && lead() ? ' Deal đã đồng ý mà chưa ổn: mở ra, chọn Trả về PIC và ghi lý do.' : '') : closed ? isLocked() ? HINT.locked : detail.round ? HINT.closed : waiting() ? HINT.quiet : HINT.asked : group === 'list' && kept.length ? '' : HINT[group];   // the bar below has the hint then
  const now = $('vmTable').querySelector('.tablewrap');
  if(was && now && was[0] === of){ now.scrollTop = was[1]; now.scrollLeft = was[2]; }   // the same table after a save: stay where the reader was
  drawBar(kept.length); loadProducts();
}
function drawBar(pickable){
  const n = picked.size, all = $('vmAll'), bar = $('vmBar');
  if(all && pickable !== undefined) all.dataset.n = pickable;
  if(all){ all.checked = n > 0 && n === +all.dataset.n; all.indeterminate = n > 0 && !all.checked; }
  bar.className = 'sk-bar vm-bar' + (n ? ' on' : '');
  bar.innerHTML = n ? `<b>Đã chọn ${n} ASIN</b><button class="btn small primary" type="button" data-bar="dates">Chọn ngày, event</button>${isClosed() ? '' : '<button class="btn small" type="button" data-bar="remove">Không check funding</button>'}<button class="btn small" type="button" data-bar="none">Bỏ chọn</button>`
    : $('vmAll') && !isClosed() ? `<span class="hint">${HINT.pick}</span>` : '';
}

// ---------------- dialogs ----------------
// buttons: [label, handler, primary or 'left']; the message line is .dpw-msg
function dialog(title, body, buttons){
  const d = document.createElement('dialog');
  d.className = 'dpw-box sk-dlg'; d.setAttribute('aria-label', title);
  d.innerHTML = `<h3>${esc(title)}</h3>${body}<div class="dpw-foot"><div class="dpw-msg" role="status"></div><div class="dpw-act"></div></div>`;
  buttons.forEach(([label, fn, kind]) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.className = kind === 'left' ? 'sk-del' : kind ? 'pri' : ''; b.onclick = () => fn(d); d.querySelector('.dpw-act').appendChild(b); });
  d.oncancel = e => { if(busy) e.preventDefault(); };
  d.onclose = () => { d.remove(); storeCosts(); };
  document.body.appendChild(d); d.showModal();
  return d;
}
const close = d => d.close();
const dlgSay = (d, msg, calm) => { const m = d.querySelector('.dpw-msg'); m.className = calm ? 'dpw-msg' : 'dpw-msg bad'; m.textContent = msg; };
// what the dialog of one ASIN (vm-offer.js) needs of this page
const offerPage = {month: () => month, today, lead, nums: () => nums, skus: () => catalog, ready: () => numsReady, busy: () => busy, can: r => can(r), eventName: r => eventName(r), say, dialog, dlgSay, ask: (...a) => ask(...a), dates: r => openDates(deals.filter(x => x.asin === r.asin)), saved: text => { drawTable(); if(text) toast(text); },
  // the days and the event in the same dialog, one save for all of it, and how far this person is afterwards (null: they answered for somebody else)
  save: (...a) => save(...a), ranges: () => quickRanges(), progress: () => { const p = progress(); return mine() && p.total || p.next ? p : null; },
  // and what the lock (vm-lock.js) and a change after it (vm-locked.js) need
  events: () => detail.events,
  rows: () => deals, vc: () => detail ? detail.vc : [], list: () => listOf(month), fresh, locked: () => { restore(); group = 'run'; draw(); toast(`Đã khóa kỳ ${my(month)}`); $('vmHead').scrollIntoView({block: 'center', behavior: 'smooth'}); }};
// the quotes, decisions, SKUs, late costs and Vendor Central deals as they are now, before the month is locked. → false = the page says why not
async function fresh(){
  say('');
  try { await readSkus(); } catch(e){ console.error(e); say(`Chưa tải được ${e.what || 'số liệu'} nên chưa khóa được: ${(e && e.message) || e}`); return false; }
  costs.clear();   // one that had no cost when the page opened may have it by now
  await refreshList(); await costing; await numsReady;
  if(listsError || !detail) return false;
  if(!detail.round){ say(`Kỳ ${my(month)} chưa có báo giá nào của VM nên chưa khóa được.`); return false; }
  return true;
}
// A dialog that asks before a save. The button opens a moment later and "Quay lại" has the focus: the second click of a double click must not confirm
// done: the message once it is saved, or what to do then
// fail: what to do when it was refused, else the page says why
function ask(title, body, label, name, args, done, fail){
  const d = dialog(title, body, [['Quay lại', close], [label, async x => {
    if(busy) return;
    x.querySelectorAll('button').forEach(b => { b.disabled = true; });
    const bad = await save(name, args);
    x.close();
    if(bad) (fail || (b => say(b.message)))(bad); else if(typeof done === 'function') done(); else toast(done);
  }, true]]);
  const ok = d.querySelector('.pri'); ok.disabled = true; setTimeout(() => { if(!busy) ok.disabled = false; }, 600);
  d.querySelector('.dpw-act button').focus();
  return d;
}
// The dates and the event of one or several ASINs. What the reader leaves as it was is not sent, so ASINs with different dates or events keep them
function openDates(all){
  if(isClosed() && detail.round && !catalog) return say('Chưa tải được danh sách SKU nên chưa đổi ngày được. Bấm Tải lại để thử lại.');
  const list = all.filter((r, i) => all.findIndex(x => x.sku === r.sku) === i);   // dates and event belong to the SKU, also when it has two ASINs in the month
  const m = month, day = today(), last = VL.addMonths(m, 1), end = new Date(Date.parse(last) - 864e5).toISOString().slice(0, 10), one = list[0], many = list.length > 1;
  const same = list.every(r => r.start === one.start && r.end === one.end), sameEvent = list.every(r => r.event === one.event), KEEP = 'keep';
  const was = {from: same ? one.start : '', to: same ? one.end : '', event: sameEvent ? String(one.event || '') : KEEP};
  // event: undefined = as it is, null = none; from '' = the dates as they are, null = none
  // an ASIN with a decision gets the numbers of the new dates with them (vm_deal_moved)
  // the rows as they are when the form opens: the page may read everything again meanwhile
  const known = new Map(list.map(r => [r.sku, deals.filter(q => q.sku === r.sku && q.version !== null)])), quoted = r => known.get(r.sku), decided = list.flatMap(quoted).filter(WD.decided);
  let counting = false;
  const send = async (d, event, from, to) => {
    if(busy || counting) return;
    const moved = from !== '' && decided.filter(r => r.start !== (from || '') || r.end !== (to || '')), now = new Map(); let money = new Map(); const note = $('vmReason') ? $('vmReason').value.trim() : '';
    if(moved && moved.length){
      const held = moved.filter(r => r.status === 'accepted'), names = a => a.map(r => r.sku).join(', ');
      if(from === null && held.length) return dlgSay(d, `${names(held)} đã đồng ý nên không bỏ trống ngày được. Đổi sang ngày khác, hoặc đổi quyết định trước.`);
      counting = true; const press = [...d.querySelectorAll('.dpw-act button')]; press.forEach(b => { b.disabled = true; }); dlgSay(d, 'Đang tính lại số dự kiến…', true);
      let why = '';
      try { const queue = [...moved], work = async () => { for(let r; (r = queue.shift());) now.set(r, await VmOffer.recount(r, from || '', to || '', offerPage)); }; await Promise.all([1, 2, 3, 4].map(work)); if(from && moved.every(r => now.get(r).ok)) money = await VmOffer.budgetTexts(moved, now, list.map(r => r.sku), from, to, offerPage); }
      catch(e){ console.error(e); why = 'Chưa tính lại được số dự kiến nên chưa lưu: ' + ((e && e.message) || e); }
      counting = false; press.forEach(b => { b.disabled = false; });
      if(!d.isConnected) return;
      const wrong = moved.find(r => now.has(r) && !now.get(r).ok), clash = held.filter(r => !why && !wrong && now.get(r).clash.length);
      if(why || wrong) return dlgSay(d, why || `${wrong.sku}: ${now.get(wrong).errors.join(' ')}`);
      if(clash.length) return dlgSay(d, clash.map(r => `${r.sku}: ${now.get(r).issues.find(i => i.stop && i.text.startsWith('Trùng')).text}.`).join(' '));
      const need = held.filter(r => now.get(r).needsReason && !r.reason);
      if(need.length && !note){ $('vmReasonBox').hidden = false; $('vmReason').focus(); return dlgSay(d, `CM3 của ${need.map(r => `${r.sku} (${WD.usd(now.get(r).numbers.cm3_deal)})`).join(', ')} đang âm ở ngày mới. Ghi lý do rồi bấm Lưu lại.`); }
    }
    const items = list.map(r => ({sku: r.sku, rev: r.rev, ...(event === undefined ? {} : {event}), deals: quoted(r).map(q => ({asin: q.asin, version: q.version, ...(now.has(q) ? {numbers: now.get(q).numbers, warnings: [...now.get(q).issues.map(i => i.text), ...(money.has(q) ? [money.get(q)] : [])]} : {})})),
      ...(note && quoted(r).some(q => now.has(q) && now.get(q).needsReason) ? {reason: note} : {})}));
    const bad = await save('save_vm_items', {p_month: m, p_op: from === '' ? 'event' : 'dates', p_items: items, p_start: from || null, p_end: to || null});
    if(bad && bad.code === '22023') return dlgSay(d, bad.message);
    d.close();
    if(bad) say(bad.message); else { picked.clear(); drawTable();
      const gone = isClosed() ? [] : list.filter(r => !listed().some(x => x.sku === r.sku)).map(r => r.sku);   // the dates or the event were all that kept them on the list
      if(gone.length) say(`${gone.join(', ')} không còn đạt luật và không còn ngày chạy hay event, nên đã rời danh sách. Vẫn muốn hỏi VM thì thêm lại ở phần Không được gợi ý.`);
      const what = [event !== undefined && 'event', from !== '' && 'ngày'].filter(Boolean).join(' và ');
      toast(from === null ? `Đã ${event === undefined ? '' : 'lưu event và '}xóa ngày của ${list.length} ASIN` : `Đã lưu ${what} cho ${list.length} ASIN`); }
  };
  const chosen = () => { const v = $('vmEvent').value; return v === was.event ? undefined : v ? +v : null; };
  const submit = x => {
    const [from, to] = ['vmFrom', 'vmTo'].map(k => $(k).value), dated = from !== was.from || to !== was.to, event = chosen();
    if(!dated && event === undefined) return from ? close(x) : dlgSay(x, 'Chưa chọn event hay ngày chạy.');
    const bad = !dated ? '' : !from && !to ? 'Muốn bỏ ngày chạy thì bấm Xóa ngày.' : VL.badDates(m, today(), from, to, was.from);
    if(bad) dlgSay(x, bad); else send(x, event, dated ? from : '', dated ? to : '');
  };
  const quick = quickRanges(), d = dialog(many ? `Ngày chạy và event cho ${list.length} ASIN` : `Ngày chạy và event cho ${one.sku}`, `<p>${many ? list.map(r => esc(r.sku)).join(', ') : esc(one.name)}</p>
    ${quick.length ? `<div class="ev-quick" role="group" aria-label="Chọn nhanh range chạy"><h4>Chọn nhanh range chạy</h4><div>${EP.chips(quick)}</div></div><h4 class="ev-or">Hoặc tự chọn ngày</h4>` : ''}<div class="sk-form">${EP.fields(detail.events, was.event, 'vmEvent', '', [...(sameEvent ? [] : [[KEEP, 'Giữ event đang có']]), ['', 'Không có']])}
      <label class="dp-l">Ngày bắt đầu<input type="date" id="vmFrom" name="from" min="${m > day ? m : day}" max="${end}" value="${was.from}"></label>
      <label>Ngày kết thúc<input type="date" id="vmTo" name="to" min="${m > day ? m : day}" value="${was.to}"></label></div>
    <p>${same ? '' : 'Các ASIN đang có ngày khác nhau, để trống thì giữ nguyên. '}Ngày bắt đầu nằm trong tháng ${my(m)}, theo giờ US Pacific. Ngày kết thúc được sang tháng sau.${decided.length ? ' Đổi ngày thì quyết định giữ nguyên, số dự kiến tính lại.' : ''}</p>
    <label id="vmReasonBox" hidden>Lý do chạy dù CM3 âm<textarea id="vmReason" rows="2" maxlength="2000"></textarea></label>`,
    [...(list.some(r => r.start) ? [['Xóa ngày', x => send(x, chosen(), null, null), 'left']] : []), ['Hủy', close], ['Lưu', submit, true]]);
  const events = detail.events, pick = EP.bind($('vmEvent'), null, $('vmFrom'), $('vmTo'), () => events);
  const mark = () => { const from = $('vmFrom').value; if(from) $('vmTo').min = from; d.querySelectorAll('.ev-chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.ev === $('vmEvent').value && b.dataset.a === from && b.dataset.b === $('vmTo').value))); };
  mark(); d.oninput = e => { pick(e.target); dlgSay(d, ''); mark(); };
  d.addEventListener('click', e => { const b = e.target.closest('.ev-chip'); if(!b) return; $('vmEvent').value = b.dataset.ev; $('vmFrom').value = b.dataset.a; $('vmTo').value = b.dataset.b; d.oninput({target: $('vmTo')}); });
}
// the events and their ranges, made here or on Kế hoạch deal: the same dialogs. After a save the month is read again, the events with it
const eventBox = EP.manage({events: () => detail.events, dialog: (title, body, buttons, left = []) => dialog(title, body, [...left.map(([label, fn]) => [label, fn, 'left']), ...buttons]), tell: (d, text) => dlgSay(d, text), close, read: window.DealRules.readEvent,
  confirm: (title, body, label, go) => { const d = dialog(title, body, [['Quay lại', close], [label, go, true]]); d.querySelector('.dpw-act button').focus(); return d; },
  save: async (d, rpc, args, ok, under) => { if(busy) return; const press = [...d.querySelectorAll('.dpw-act button')]; press.forEach(b => { b.disabled = true; }); dlgSay(d, 'Đang lưu…', true); let row;
    const bad = await save(rpc, args, x => { row = x; }); press.forEach(b => { b.disabled = false; });
    if(bad && bad.code && bad.code !== 'PT409') return dlgSay(d, 'Chưa lưu được: ' + bad.message);
    d.close(); if(under) under.close(); if(bad) say(bad.message); else ok(row); },
  saved(){}, removed(){}});
// what a PIC can take with one press: the ranges that may start in this month
const quickRanges = () => EP.ranges(detail.events, (a, b) => !VL.badDates(month, today(), a, b));
function drawRanges(){
  const list = isLocked() ? [] : quickRanges(), b = label => lead() && !isLocked() ? `<button class="btn small" type="button" data-act="events">${label}</button>` : '';
  $('vmEv').hidden = !list.length && !b('x');
  $('vmEv').innerHTML = list.length ? `<b>Range chạy tháng ${my(month)}</b>${list.map(s => `<span class="ev-tag"><b>${dm(s.start)}–${dm(s.end)}</b> ${esc(s.name)}</span>`).join('')}${b('Event và range chạy')}` : `<b>Range chạy tháng ${my(month)}</b><span class="hint">Chưa có range nào, PIC phải tự nhập ngày.</span>${b('Tạo event và range chạy')}`;
}
// add, remove, back: `list` = the rows
async function change(op, list){
  if(busy || !list.length) return;
  const as = op === 'back' ? list[0].back : op, bad = await save('save_vm_items', {p_month: month, p_op: as, p_items: list.map(r => ({sku: r.sku, rev: r.rev}))});
  if(bad) return say(bad.message);
  picked.clear(); drawTable();
  const what = list.length > 1 ? `${list.length} ASIN` : list[0].sku;
  toast(op === 'remove' ? `${what} không check funding, lấy lại được ở phần Không check funding` : `Đã đưa ${what} vào danh sách`);
  const b = $('vmGroups').querySelector('.active'); if(b) b.focus({preventScroll: true});   // the button that was pressed is gone
}
async function reportDone(pic){   // the PIC themselves, from "Xong" on top
  if(busy) return;
  const p = VL.progress(rows, detail.done).find(x => x.pic === pic), bad = p && await save('mark_vm_done', {p_month: month, p_pic: pic, p_skus: p.skus});
  if(bad) say(bad.message); else toast(`Đã báo xong: ${picName(pic)}`);
}
// The leader closes the numbers of this moment: everything is read again first, and the dialog says what that changed in the list
async function closeList(){
  if(busy) return;
  const m = month, seen = new Map(listed().map(r => [r.sku, r])), wait = dialog(`Chốt danh sách tháng ${my(m)}`, '<p>Đang lấy số mới nhất…</p>', [['Quay lại', close]]);
  await load();
  if(!wait.isConnected || month !== m) return;   // the leader went back
  wait.close();
  if(numsError || listsError || $('vmBody').hidden) return;   // the page says what could not be read, and that it cannot be closed
  if(isClosed()) return say('Danh sách này vừa được chốt.');
  const now = listed(), had = new Set(now.map(r => r.sku));
  if(!now.length) return say('Danh sách trống, chưa chốt được.');
  const into = now.filter(r => !seen.has(r.sku)).map(r => esc(r.sku)), out = [...seen.keys()].filter(k => !had.has(k)).map(esc), pics = VL.progress(rows, detail.done).filter(p => !p.done).map(p => esc(picName(p.pic)));
  const nodate = now.filter(r => !r.start).length, noasin = rows.filter(r => r.group === 'noasin').length, other = now.filter(r => seen.has(r.sku) && seen.get(r.sku).asin !== r.asin).map(r => `${esc(r.sku)} (${esc(seen.get(r.sku).asin)} → ${esc(r.asin)})`), moved = into.length || out.length || other.length;
  const line = r => ({sku: r.sku, asin: r.asin, name: r.name, pic: r.pic, why: r.why, y4a: r.y4a, amz: r.amz, inc: r.inc, ams: r.ams, moc: r.moc, after: r.after});
  ask(`Chốt danh sách tháng ${my(m)}?`, (moved ? notice(`<span>Danh sách vừa đổi so với lúc bạn xem.${into.length ? `<br>Mới vào: <b>${into.join(', ')}</b>` : ''}${out.length ? `<br>Vừa rời: <b>${out.join(', ')}</b>` : ''}${other.length ? `<br>Đổi mã ASIN: <b>${other.join(', ')}</b>` : ''}</span>`) : '')
    + (pics.length ? notice(`<span>PIC chưa báo xong: <b>${pics.join(', ')}</b>. Vẫn chốt được.</span>`) : '')
    + `<p><b>${now.length} ASIN</b> của mọi PIC sẽ vào file gửi VM${nodate ? `, trong đó ${nodate} ASIN chưa có ngày` : ''}.${noasin ? ` ${noasin} SKU thiếu ASIN không vào danh sách.` : ''}</p><p>Chốt rồi thì không thêm hay bớt ASIN được nữa.</p>`,
    moved ? `Đã xem, chốt ${now.length} ASIN` : `Chốt ${now.length} ASIN`, 'close_vm_list', {p_month: m, p_rev: listOf(m).rev, p_lines: now.map(line)}, `Đã chốt danh sách tháng ${my(m)}`);
}
// the list as the database has it closed now, not the one on screen: somebody may have reopened it. quote = the template for the VM's quote
async function downloadFile(quote){
  if(busy) return;
  const m = month;
  busy = true; lock(); say('');
  let problem = '';
  try {
    const XLSX = await ttXLSX(), r = await readList(m), l = r.lists.find(x => x.month === m);
    if(l.status !== 'closed') problem = 'Danh sách vừa được mở lại nên chưa tải được file. Chốt xong rồi tải.';
    else if(quote){ await readSkus(); XLSX.writeFile(VQ.template(XLSX, VQ.toQuote(VQ.term(r.detail.asins, VL.closed(r.detail.lines, r.detail.items), r.detail.items, catalog), l.round_no)), `Yes4All_VM_bao_gia_${m.slice(0, 7)}.xlsx`); }
    else XLSX.writeFile(VL.vmFile(XLSX, VL.closed(r.detail.lines, r.detail.items)), `Yes4All_VM_deal_${m.slice(0, 7)}.xlsx`);
  } catch(e){ console.error(e); problem = 'Chưa tải được file: ' + ((e && e.message) || e); }
  busy = false;
  if(problem) await refreshList(); else lock();
  say(problem);
}
// What the PICs ask for, for the VM: the numbers the database has now, which it notes down as sent
async function downloadAsks(){
  if(busy) return;
  const m = month;
  busy = true; lock(); say('');
  let XLSX, out, bad = null;
  try { XLSX = await ttXLSX(); } catch(e){ console.error(e); bad = {message: 'Chưa tải được file: ' + ((e && e.message) || e)}; }
  bad = bad || await save('take_vm_counters', {p_month: m}, d => { out = d; });
  busy = false; lock();
  if(bad) return say(bad.message);
  try { XLSX.writeFile(VQ.askFile(XLSX, out.lines), `Yes4All_VM_tra_gia_${m.slice(0, 7)}.xlsx`); toast(`Đã tải file trả giá, ${out.lines.length} ASIN`); }
  catch(e){ console.error(e); say('Chưa tạo được file trả giá, bấm tải lại: ' + ((e && e.message) || e)); }
}
// The final list of a locked month for the VM: what the database has now, which it notes down
async function downloadFinal(){
  if(busy) return;
  const m = month;
  busy = true; lock(); say('');
  let XLSX, out, bad = null;
  try { XLSX = await ttXLSX(); } catch(e){ console.error(e); bad = {message: 'Chưa tải được file: ' + ((e && e.message) || e)}; }
  bad = bad || await save('take_vm_final', {p_month: m}, d => { out = d; });
  busy = false; lock();
  if(bad) return say(bad.message);
  try { XLSX.writeFile(VF.file(XLSX, out.lines), `Yes4All_VM_final_${m.slice(0, 7)}.xlsx`); toast(`Đã tải danh sách cuối, ${out.lines.length} ASIN`); }
  catch(e){ console.error(e); say('Chưa tạo được file danh sách cuối, bấm tải lại: ' + ((e && e.message) || e)); }
}
// The chosen quote file: the list, the rounds and the SKUs are read again, then the leader sees what the file would do. Nothing is saved before that
async function openQuote(file){
  if(busy) return;
  const m = month;
  busy = true; lock(); say('');
  let problem = '', q = null;
  try {
    const [XLSX, buf, r, skus] = await Promise.all([ttXLSX(), file.arrayBuffer(), readList(m), readSkus()]);
    ({lists, detail} = r);
    if(isLocked()) problem = `Kỳ ${my(m)} đã khóa nên không nhận báo giá nữa.`;
    else if(!isClosed()) problem = `Danh sách tháng ${my(m)} chưa chốt nên chưa nhận báo giá.`;
    else { const lines = VL.closed(detail.lines, detail.items); q = VQ.review(new Uint8Array(buf), skus, VQ.term(detail.asins, lines, detail.items, catalog), new Set(lines.map(l => VQ.asinOf(l.asin))), XLSX); }
  } catch(e){ console.error(e); problem = 'Chưa đọc được file: ' + ((e && e.message) || e); }
  busy = false; draw();
  if(problem) return say(problem);
  const l = listOf(m), no = l.round_no + 1, links = a => a.map(asinLink).join(', '), some = a => a.length > 5 ? `<details><summary>Xem ${a.length} ASIN</summary>${links(a)}</details>` : `<br>${links(a)}`;
  const li = (a, label) => a.length ? `<li><b>${a.length}</b> ${label}${some(a)}</li>` : '', priced = q.lines.length - q.noPrice.length, skipped = why => q.excluded.filter(e => e.reason === why).map(e => e.asin);
  const table = (heads, body) => `<div class="tablewrap"><table><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map((v, i) => `<td class="sk-why">${v && heads[i] === 'ASIN' ? asinLink(v) : esc(v ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const body = `<p>File <b>${esc(file.name)}</b> cho tháng ${my(m)}. ${q.errors.length ? 'Chưa lưu gì.' : 'Trang chưa lưu gì, bạn xem lại rồi xác nhận.'}</p>`
    + (q.errors.length ? notice(`<span>Có <b>${q.errors.length} ô</b> cần sửa. Sửa trong file rồi chọn lại file.</span>`) + table(['Dòng', 'ASIN', 'Cột', 'Cần sửa gì'], q.errors.map(e => [e.row, e.asin, e.col, e.reason])) : '')
    + `<ul class="fs-tips">${priced ? `<li><b>${priced}</b> ASIN đã có giá của VM.</li>` : ''}${li(q.noPrice, 'ASIN VM chưa báo giá trong file này.')}
      ${li(q.extra, 'ASIN không có trong danh sách check giá nhưng VM vẫn gửi. Trang vẫn đưa vào bảng cho PIC của SKU đó xem, có nhãn "VM tự thêm".')}
      ${li(q.absent, 'ASIN có trong danh sách nhưng không thấy trong file. Trang giữ nguyên như trước.')}
      ${li(skipped('Không có trên dashboard'), 'ASIN trang bỏ qua vì không có trên dashboard.')}${li(skipped('Chỉ thuộc SKU kênh SPT'), 'ASIN trang bỏ qua vì chỉ bán ở kênh SPT.')}</ul>`
    + (q.high.length ? notice(`<span>VM ghi funding cao hơn cả giá deal, có thể là ghi nhầm. Bạn nên hỏi lại VM. Nếu xác nhận, trang lưu đúng số trong file.${some(q.high)}</span>`) : '')
    + (q.qtyOnly.length ? notice(`<span>Các ASIN này có số lượng Manual PO nhưng cột "Manual PO" chưa ghi "có", nên trang chưa coi là có Manual PO.${some(q.qtyOnly)}</span>`) : '')
    + (q.unread.length ? notice(`<span>Trang không dùng tới các cột này trong file: <b>${q.unread.map(esc).join(', ')}</b></span>`) : '');
  // the picture and the price of every ASIN that is named, on the pointer. One that is not on the dashboard may not be ours
  const ours = new Map([...(catalog || new Map()).values()].map(s => [VQ.asinOf(s.asin), s])), card = d => { V2.hoverCard(d, a => { const k = products.get(a) || {}, s = ours.get(a); return {...k, brand: k.brand || (s ? 'Yes4All' : ''), title: k.title || (s ? s.product_name : 'Không có trên dashboard'), y4a: !!s}; }); };
  loadProducts([...q.noPrice, ...q.extra, ...q.absent, ...q.high, ...q.qtyOnly, ...q.excluded.map(e => e.asin), ...q.errors.map(e => e.asin)]);
  if(q.errors.length || !q.lines.length){ const d = dialog(q.errors.length ? 'File báo giá có lỗi' : 'File không có ASIN nào của team', body, [['Đóng', close]]); card(d); d.querySelector('.dpw-act button').focus(); return; }
  const d = ask(`Báo giá VM vòng ${no}`, body, `Xác nhận vòng ${no}`, 'save_vm_quote', {p_month: m, p_close_no: l.close_no, p_round: l.round_no, p_file: file.name.slice(-255), p_lines: q.lines},
    () => { restore(); group = 'quoted'; draw(); toast(`Đã lưu báo giá vòng ${no}`); });
  card(d);
}
const reopen = () => ask(`Mở lại danh sách tháng ${my(month)}?`, '<p>Danh sách trở về trạng thái đang mở, PIC thêm và bỏ ASIN được. ASIN đã thêm, đã bỏ, ngày chạy, event và trạng thái xong giữ nguyên.</p><p>Bản đã chốt vẫn xem được trong Lịch sử. File đã tải trước đó có thể không còn đúng.</p>',
  'Mở lại', 'reopen_vm_list', {p_month: month}, `Đã mở lại danh sách tháng ${my(month)}`);
async function openHistory(){
  const m = month, d = dialog(`Lịch sử danh sách tháng ${my(m)}`, '<div class="vm-hist">Đang tải…</div>', [['Đóng', close]]), box = d.querySelector('.vm-hist');
  const state = v => v && v.removed ? 'không check funding' : v && v.added ? 'PIC thêm' : 'theo luật', days = v => v && v.start ? `${dm(v.start)} – ${dm(v.end)}` : 'chưa có ngày', event = v => v && v.event ? esc(v.event) : 'không có event', n = v => v && v.skus ? `${v.skus.length} ASIN${v.changed ? ', đã đổi' : ''}` : 'chưa xong';
  const {usd2, dealText: deal, finalText, movedText} = VmOffer, plural = v => [['run', 'sẽ chạy'], ['skip', 'không chạy'], ['wait', 'Manual PO chờ giá VM']].map(([k, t]) => `${+v[k]} ${t}`).join(', ');
  const TEXT = {accept: c => `Đồng ý <b>${esc(c.sku)}</b>: ${deal(c.new_value)}`, counter: c => `Trả giá <b>${esc(c.sku)}</b>: ${deal(c.new_value)}`, decline: c => `Từ chối <b>${esc(c.sku)}</b>: ${deal(c.new_value)}`,
    fill: c => `<b>${esc(c.sku)}</b> đã có cost, dashboard tính được CM3 ${usd2(c.new_value.cm3)}${c.new_value.status === 'pending' && !c.new_value.final ? ': CM3 âm nên về Chờ PIC quyết định' : c.new_value.reason ? `. Lý do: ${esc(c.new_value.reason)}` : c.new_value.final && c.new_value.cm3 < 0 ? ', chưa có lý do' : ''}`,
    return: c => `Trả <b>${esc(c.sku)}</b> về PIC. Lý do: ${esc(c.new_value.return_reason)}`, ask_file: c => `Tải file trả giá gửi VM, ${c.new_value.items.length} ASIN: ${c.new_value.items.map(i => `${esc(i.asin)} ${usd2(i.price)} / ${usd2(i.funding)}`).join(', ')}`,
    lock: c => `<b>Khóa kỳ</b> theo báo giá vòng ${+c.new_value.round}: ${plural(c.new_value)}<details><summary>Xem từng ASIN</summary>${c.new_value.items.map(v => `<b>${esc(v.sku)}</b> (${esc(v.asin)}), lúc khóa ${VQ.STATUS[v.status][0]}: ${finalText(v)}`).join('<br>')}</details>`,
    late: c => `Nhập giá VM cho <b>${esc(c.sku)}</b>: ${finalText(c.new_value)}`, drop: c => `<b>${esc(c.sku)}</b>, ${c.old_value.final === 'run' ? 'leader bỏ VM deal đã khóa' : 'Manual PO chờ giá VM'}: ${finalText(c.new_value)}`,
    edit: c => `Sửa VM deal đã khóa <b>${esc(c.sku)}</b>: ${movedText(c.old_value, c.new_value)}. Lý do sửa: ${esc(c.new_value.why)}`, rerun: c => `Cho <b>${esc(c.sku)}</b> chạy lại: ${finalText(c.new_value)}. Lý do cho chạy lại: ${esc(c.new_value.why)}`,
    reason: c => `Lý do CM3 âm của <b>${esc(c.sku)}</b>: ${esc(c.new_value.reason)}`,
    final_file: c => `Tải danh sách cuối gửi VM, ${c.new_value.items.length} ASIN: ${c.new_value.items.map(i => `${esc(i.asin)} ${usd2(i.price)} / ${usd2(i.funding)}, ${dm(i.start)}–${dm(i.end)}`).join('; ')}`,
    open: () => 'Mở danh sách', add: c => `Thêm <b>${esc(c.sku)}</b>: ${state(c.old_value)} → ${state(c.new_value)}`, remove: c => `Không check funding <b>${esc(c.sku)}</b>: ${state(c.old_value)} → ${state(c.new_value)}`, restore: c => `Lấy lại <b>${esc(c.sku)}</b>: ${state(c.old_value)} → ${state(c.new_value)}`,
    dates: c => { const [a, b] = [c.old_value, c.new_value], ev = event(a) !== event(b), day = days(a) !== days(b) || !ev;   // one entry for both
      return [day && `Ngày chạy <b>${esc(c.sku)}</b>: ${days(a)} → ${days(b)}`, ev && `Event <b>${esc(c.sku)}</b>: ${event(a)} → ${event(b)}`, ...((b && b.deals) || []).map(v => `Số tính lại: ${deal(v)}`)].filter(Boolean).join('<br>'); }, done: c => `Báo xong <b>${esc(picName(c.pic))}</b>: ${n(c.old_value)} → ${n(c.new_value)}`,
    close: c => `Chốt lần ${+c.new_value.close_no}: ${+c.new_value.count} ASIN <span class="sk-was"><button type="button" data-no="${+c.new_value.close_no}">Xem ASIN</button></span>`, reopen: c => `Mở lại danh sách đã chốt lần ${+c.old_value.close_no}`,
    quote: c => `Báo giá VM vòng ${+c.new_value.round}: ${+c.new_value.count} ASIN, file ${esc(c.new_value.file)}`};
  try {
    const read = () => sb.from('vm_list_changes').select('id,changed_at,action,sku,pic,old_value,new_value,changed_by_name').eq('month', m).order('id', {ascending: false}).limit(HISTORY);
    // the closings always, however many dates were changed since
    const [last, main] = await Promise.all([read(), read().in('action', ['open', 'close', 'reopen', 'quote', 'ask_file', 'lock', 'late', 'drop', 'edit', 'rerun', 'final_file'])]);
    if(last.error || main.error) throw last.error || main.error;
    const cut = last.data.length === HISTORY, data = [...last.data, ...main.data.filter(c => cut && c.id < last.data[HISTORY - 1].id)];
    box.innerHTML = `<div class="tablewrap"><table><thead><tr><th>Lúc</th><th>Ai</th><th>Việc</th></tr></thead><tbody>${data.map(c => `<tr><td>${clock(c.changed_at)}</td><td>${esc(c.changed_by_name || '—')}</td><td class="sk-why">${TEXT[c.action](c)}</td></tr>`).join('')}</tbody></table></div>${cut ? `<p>${HISTORY} thay đổi mới nhất, và mọi lần mở, chốt, mở lại, đưa báo giá, khóa kỳ, tải file gửi VM.</p>` : ''}`;
  } catch(e){ console.error(e); box.innerHTML = notice('Không tải được lịch sử: ' + reason(e)); }
  box.onclick = async e => { const b = e.target.closest('[data-no]'); if(!b) return;
    b.disabled = true;
    try { b.parentElement.innerHTML = (await readLines(m, +b.dataset.no)).map(l => `${esc(l.asin)} · ${esc(l.sku)} · ${esc(l.product_name)}`).join('<br>'); } catch(x){ console.error(x); b.disabled = false; b.textContent = 'Chưa tải được, thử lại'; } };
}
async function openList(){
  const m = month;
  if(busy || !confirm(`Mở danh sách VM tháng ${my(m)}? Mỗi tháng chỉ có một danh sách.`)) return;
  busy = true; draw();
  const bad = await save('open_vm_list', {p_month: m});
  if(bad) say(bad.message); else toast(`Đã mở danh sách tháng ${my(m)}`);
}
function build(page){
  const fld = (id, label) => `<div class="fld"><label for="${id}">${label}</label><select id="${id}"></select></div>`;
  const QUOTE_NOTE = '<span class="vm-note">' + [['Vòng 1', 'Đưa lên nguyên file VM gửi.'], ['Vòng 2 trở đi', '<b>Chỉ cần ASIN đang trả giá.</b> ASIN không có trong file thì giữ nguyên.'], ['Bắt buộc có', 'ASIN, Deal price, Funding ($ mỗi unit).'],
    ['Manual PO', 'Ghi "có" ở cột Manual PO. File VM không có cột này thì thêm vào.']].map(([k, v]) => `<i>${k}</i><span>${v}</span>`).join('') + '</span>';
  const hint = t => window.tipI ? ' ' + tipI(t) : '';
  page.innerHTML = `<div id="vmLeft" role="status" hidden></div>
    <div class="card vm-head" id="vmHead"><div class="vm-month">${fld('vmMonth', 'Tháng')}</div><div id="vmTop" hidden><div id="vmSum"></div><div class="sk-tools" id="vmActs"></div><ol id="vmFlow" aria-label="Các bước của kỳ"></ol><div id="vmEv" hidden></div></div><button class="btn small" id="vmReload" type="button">↻ Tải lại</button></div>
    <div id="vmSay" role="alert"></div>
    <div id="vmState" role="status"></div>
    <div id="vmProgTop"></div>
    <div class="card vm-top vm-todo" id="vmTodo" role="status" hidden></div>
    <div class="card" id="vmQuote" hidden><div class="sk-head"><h3>Báo giá của VM ${hint(QUOTE_NOTE)}</h3></div>${FileSteps.html('vq', {down: 'Tải file mẫu', button: 'Tải Excel', downNote: '', up: 'Kéo file VM gửi vào đây', upNote: ''})}</div>
    <div class="card dp-main" id="vmBody" hidden><div class="dp-main-h"><h3><span id="vmTitle">ASIN hỏi VM</span> ${hint(RULES)}</h3><div class="cv-toggle" id="vmGroups" role="group" aria-label="Phần của danh sách"></div></div>
      <div class="dp-flt in" role="group" aria-label="Bộ lọc của bảng"><div class="dp-fs-g" id="vmBoxes">${BOXES.map(([k, id, label]) => FP.html(k, id, label)).join('')}</div>
        <div class="dp-fr"><span id="vmCount" role="status"></span><button class="btn small" id="vmClear" type="button" hidden>Xóa lọc</button></div></div>
      <div class="hint" id="vmHint"></div><div id="vmWarn"></div><div id="vmBar"></div><div id="vmTable"></div><div class="btr-src" id="vmInfo"></div></div>
    <div class="card" id="vmChart" hidden><div class="sk-head"><h3>ASIN qua từng bước</h3></div><div id="vmSteps"></div></div>
    <div id="vmProgEnd"><section id="vmProg" aria-labelledby="vmProgT" hidden><div class="vm-prog-h"><h3 id="vmProgT">Tiến độ từng PIC</h3><span id="vmProgSum"></span></div><div class="card" id="vmPics"></div></section></div>`;
  const show = (m, part = '') => { restore(); month = m; detail = null; group = part; F.todo = false; picked.clear(); say(''); draw(); refreshList(); };
  $('vmMonth').onchange = e => show(e.target.value);
  $('vmLeft').onclick = e => { const b = e.target.closest('[data-left]'); if(!b || busy) return; restore(); F.own = false; BOXES.forEach(([k]) => { F[k] = []; }); show(b.dataset.left, b.dataset.part || 'late'); };
  // a filter that is touched ends "đang chờ bạn"
  // PIC and Main PL keep the step of the chart, another filter ends it. Status and holder are not those of the part "Đã chốt": on to the ASINs
  const touch = (k, v) => { if(group === 'step'){ if(k === 'pic' || k === 'pl') before.todo = false; else { restore(); if((k === 'st' || k === 'holder') && v.length && group === 'list') group = ''; } } if(k === 'pic') F.own = false; F[k] = v; };
  const again = () => { F.todo = false; if(rows.length || deals.length){ drawTodo(); drawFilters(); drawTable(); } };
  boxes = FP.mount($('vmBoxes'), {ready: () => rows.length + deals.length > 0, get: k => F[k] || [], set: (k, v) => { touch(k, v); again(); }, text: label, words, options: optionsOf});
  $('vmChart').onclick = e => { const b = e.target.closest('[data-part]'); if(b && !busy) pickStep(b.dataset.part); };
  $('vmTodo').onclick = e => { if(e.target.closest('[data-next]')){ const p = progress(); return void (busy || !p.next || VmOffer.open(p.next, offerPage)); } if(!e.target.closest('[data-todo]')) return; restore(); F.todo = !F.todo; picked.clear(); if(F.todo){ group = 'quoted'; } drawTodo(); drawTable(); if(F.todo) $('vmBody').scrollIntoView({block: 'start', behavior: 'smooth'}); };
  $('vmReload').onclick = () => { if(!busy) load(); };
  $('vmState').onclick = e => { if(e.target.closest('#vmOpen')) openList(); };
  // a PIC of the progress: only their ASINs, once more = everybody
  $('vmProg').onclick = e => { const tr = e.target.closest('tr'), b = tr && tr.querySelector('[data-who]'); if(!b || busy) return; const who = b.dataset.who; touch('pic', F.pic.join() === who ? [] : [who]); again(); const now = $('vmPics').querySelector(`[data-who="${CSS.escape(who)}"]`); if(now) now.focus({preventScroll: true}); };
  const clear = () => BOXES.forEach(([k]) => touch(k, []));
  $('vmClear').onclick = () => { clear(); if(searched()) V2.setGS({}); else again(); $(solo() ? 'vmPl' : 'vmPic').focus(); };   // setGS draws the page
  $('vmTop').onclick = e => { const b = e.target.closest('[data-act],[data-done]'); if(!b) return;
    if(b.dataset.done) reportDone(b.dataset.done); else ({close: closeList, file: () => downloadFile(), asks: downloadAsks, final: downloadFinal, lock: () => VmLock.open(offerPage), reopen, history: openHistory, events: () => detail.events.length ? eventBox.list() : eventBox.edit(null)})[b.dataset.act](); };
  FileSteps.wire('vq', () => downloadFile(true), openQuote);
  $('vmGroups').onclick = e => { const b = e.target.closest('[data-g],[data-find],[data-unpick]'); if(!b || b.dataset.g === 'step') return;
    if(group === 'step'){ leaveStep(); if(b.dataset.unpick !== undefined){ const now = $('vmGroups').querySelector('.active'); if(now) now.focus(); return; } }
    group = b.dataset.g || 'out'; picked.clear();
    if(F.todo){ F.todo = false; drawTodo(); }   // to another part: no longer only what waits
    if(b.dataset.g) drawTable(); else { F.why = []; F.lc = []; drawFilters(); drawTable(); }   // "+ Thêm ASIN": to the SKUs that can be added, ready to search
    if(b.dataset.g) $('vmGroups').querySelector('.active').focus(); else { const q = $('gSearch'); if(q) q.focus(); } };
  $('vmBar').onclick = e => { const b = e.target.closest('[data-bar]'); if(!b) return; const list = shown.filter(r => picked.has(r.sku));
    if(b.dataset.bar === 'dates') openDates(list); else if(b.dataset.bar === 'remove') change('remove', list); else { picked.clear(); drawTable(); } };
  V2.hoverCard($('vmTable'), productOf);
  $('vmTable').onchange = e => { const k = e.target.dataset.pick, boxes = () => $('vmTable').querySelectorAll('[data-pick]');
    if(k) picked[e.target.checked ? 'add' : 'delete'](k); else if(e.target.id === 'vmAll') boxes().forEach(x => { x.checked = e.target.checked; picked[x.checked ? 'add' : 'delete'](x.dataset.pick); }); else return;
    drawBar(); };
  $('vmTable').onclick = e => {
    if(e.target.closest('[data-widen]')){ clear(); again(); $('vmClear').focus(); return; }   // only what is searched is left
    const back = (attr, k) => $('vmTable').querySelector(`[${attr}="${CSS.escape(k)}"]`).focus({preventScroll: true});
    const sh = e.target.closest('[data-shut]'); if(sh){ const pl = sh.dataset.shut; if(!shutPls.delete(pl)) shutPls.add(pl); drawTable(); return back('data-shut', pl); }
    const tr = e.target.closest('.dp-row'), key = tr && tr.dataset.row;   // a click anywhere on a row opens what is under it, one on a button does what it says
    if(tr && (e.target.closest('[data-more]') || (!e.target.closest('button, a, label, input') && !String(getSelection())))){ if(!openRows.delete(key)) openRows.add(key); drawTable(); return back('data-more', key); }
    const b = e.target.closest('[data-sort],[data-op],[data-dates],[data-open],[data-late],[data-drop],[data-locked]'); if(!b) return;
    if(b.dataset.locked) return void VmLocked[b.dataset.locked](shown.find(r => r.asin === b.dataset.asin), offerPage);
    const row = k => shown.filter(r => r.sku === k);
    if(b.dataset.op) return change(b.dataset.op, row(b.dataset.sku));
    if(b.dataset.open) return void (busy || VmOffer.open(shown.find(r => r.asin === b.dataset.open), offerPage));
    if(b.dataset.late || b.dataset.drop) return void VmLock[b.dataset.late ? 'late' : 'drop'](shown.find(r => r.asin === (b.dataset.late || b.dataset.drop)), offerPage);
    if(b.dataset.dates) return openDates(row(b.dataset.dates));
    const k = b.dataset.sort; sort.dir = sort.key === k ? -sort.dir : columnsOf(group).find(c => c[0] === k)[2] ? -1 : 1; sort.key = k; drawTable(); $('vmTable').querySelector(`[data-sort="${k}"]`).focus(); };
}
const RULES = 'MOC = tồn bán được (Y4A + AMZ) ÷ AMS 3M, cùng cách tính với Inventory Tracking.<br>• <b>MOC trên 3</b>: gợi ý.<br>• <b>Hàng sắp về</b>: MOC từ 3 trở xuống, nhưng vượt 3 khi cộng các lô có ETA trước ngày deal. Lô đã quá ETA mà chưa về thì không cộng.<br>• <b>3 tháng không có số bán</b>: gợi ý khi còn từ 20 unit trở lên (Y4A + AMZ, không tính hàng sắp về).<br>• <b>PIC thêm</b>: thêm bằng tay. <b>Không còn đạt luật</b>: đã chọn ngày hoặc event nên vẫn ở danh sách dù số đã đổi.<br>SKU Withdrawal và Inactived theo cùng luật. Kênh SPT không tham gia.';
// again = the page is open already and only the quick search of the top bar changed
function render(again){
  if(!$('vmBody')) build($('view-vm'));
  if(again){ if(rows.length || deals.length){ restore(); F.todo = false; drawTodo(); drawFilters(); drawTable(); } }
  else if(!busy) load();
}
window.VMD = {render};
})();
