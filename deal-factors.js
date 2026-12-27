// "Dự báo đúng tới đâu" on Kế hoạch deal: changing the uplift factors behind the units of every deal (DealFactors). Everybody sees them and what was changed; a leader or
// manager changes one of the two tables at a time, by hand or from what deal-forecast.js suggests, or uses an old set again. Before saving: how far off the finished deals are with the new ones. The deals saved before keep their numbers. The factors are read with DealCalc.factors() (deal-calc.js); the table and the
// two functions that write it are in supabase_uplift_factors.sql, which checks everything again.
// Rules first (no DOM, no Supabase), then the dialogs. page: {dialog, tell, close, confirmBox, send, lead, set: the factors on screen, suggest and use: DealForecast.suggest() and
// the deals behind it as on screen, null = none, DC, saved, conflict} of deal-plan.js.
// Tests: node --test tests/uplift-factors.test.mjs
globalThis.DealFactors = (function(){
'use strict';
const MIN = .5, MAX = 5, EPS = 1e-9;
const NAME = {type: 'loại deal', discount: 'mức giảm giá'}, HEAD = {type: 'Loại deal', discount: 'Mức giảm giá'};
const ORDER = {type: ['Price Discount', 'Coupon', 'VPC', 'VM Deal', 'PED', 'Best Deal', 'Lightning Deal'], discount: ['0', '10', '20', '30', '40']};
const label = (table, key) => table === 'type' ? key : key === '0' ? 'Dưới 10%' : key === '40' ? 'Từ 40% trở lên' : `${key}% đến dưới ${+key + 10}%`;
const times = v => '×' + v.toFixed(2);

// ---------------- rules ----------------
// a factor as typed → {value} or {error}
function parse(text){
  const t = String(text ?? '').trim().replace(',', '.');
  if(!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return {error: t ? 'phải là số' : 'chưa có số'};
  if(+t < MIN || +t > MAX) return {error: `phải từ ${MIN} đến ${MAX}`};
  return /\.\d{3,}$/.test(t) && Math.abs(+t * 100 - Math.round(+t * 100)) > EPS ? {error: 'tối đa 2 số lẻ'} : {value: +t};
}
// typed: {key: text} of one table → {factors: every line of it, errors: [{key, text}], changes: [[key, old, new]], warnings}
function review(table, now, typed){
  const factors = {}, errors = [];
  ORDER[table].forEach(k => { const x = parse(typed[k]); if(x.error) errors.push({key: k, text: `${label(table, k)}: ${x.error}`}); else factors[k] = x.value; });
  return {factors, errors, changes: changes(table, now, factors), warnings: errors.length ? [] : warnings(table, factors)};
}
const changes = (table, a, b) => ORDER[table].filter(k => b[k] !== undefined && a[k] !== b[k]).map(k => [k, a[k], b[k]]);
// a deeper discount that is expected to sell less than a smaller one
const warnings = (table, f) => table !== 'discount' ? [] : ORDER.discount.slice(1).map((k, i) => [k, ORDER.discount[i]]).filter(([k, before]) => f[k] < f[before])
  .map(([k, before]) => `Giảm nhiều hơn mà hệ số thấp hơn: "${label(table, k)}" là ${times(f[k])}, "${label(table, before)}" là ${times(f[before])}.`);
const modelOf = s => s.modelId ?? s.model_id ?? null;   // of DealCalc.factors() or a row
const same = (a, b) => ['type', 'discount'].every(t => !changes(t, a[t], b[t]).length) && modelOf(a) === modelOf(b);
// the history as it is shown, newest first. sets: rows of uplift_factor_sets, oldest first → [{set, first, tables: [[table, changes]]}]
const history = sets => sets.map((set, i) => ({set, first: !i, tables: !i ? [] : ['type', 'discount'].map(t => [t, changes(t, sets[i - 1][t], set[t])]).filter(x => x[1].length)})).reverse();

// the lines of one table as text, with what the deals suggest where there are enough of them. rows: that table of DealForecast.suggest()
const filled = (table, now, rows) => Object.fromEntries(ORDER[table].map(k => { const r = rows.find(x => String(x.key) === k); return [k, String(r && r.suggested !== null ? r.suggested : now[k])]; }));
// The finished deals behind the suggestions, worked out again with the factors in use (a) and with others (b), both on the average before the deal, rounded like an expected number:
// {n, moved: deals the change is about, before, after: DealForecast.error(), worse, example: {deal, was, now, real} the latest of those deals}. use: DealForecast.choose().use, those without a price say nothing
function preview(a, b, use, DC){
  const units = (x, f) => Math.round(x.before * x.days * f.type[x.deal.type] * DC.discountUplift(x.off, f.discount) + 1e-6);
  const list = use.filter(x => x.off !== null).map(x => ({deal: x.deal, was: units(x, a), now: units(x, b), real: Math.round(x.before * x.days * x.uplift), hit: a.type[x.deal.type] !== b.type[x.deal.type] || DC.discountUplift(x.off, a.discount) !== DC.discountUplift(x.off, b.discount)}));
  const error = k => globalThis.DealForecast.error(list.map(x => ({expected: x[k], real: x.real}))), before = error('was'), after = error('now'), moved = list.filter(x => x.hit);
  return {n: list.length, moved: moved.length, before, after, worse: moved.length > 0 && tenth(after.error) > tenth(before.error), example: moved.sort((x, y) => x.deal.start_date < y.deal.start_date ? 1 : -1)[0] || null};
}
const tenth = v => v === null ? 0 : Math.round(v * 1000);   // 0.1%, as on screen
// without a finished deal to show: 10 units a day for 10 days, on the first line that changed
function sample(a, b, DC){
  const t = changes('type', a.type, b.type)[0], d = changes('discount', a.discount, b.discount)[0], type = t ? t[0] : 'Best Deal', off = d ? +d[0] + 5 : 15, units = f => Math.round(100 * f.type[type] * DC.discountUplift(off / 100, f.discount) + 1e-6);
  return {type, off, was: units(a), now: units(b)};
}

// ---------------- what it looks like ----------------
const $ = id => document.getElementById(id), esc = s => V2.h.esc(s), notice = html => `<div class="notice" role="alert"><span>${html}</span></div>`;
const KEEP = 'Deal đã lưu giữ nguyên số cũ. Deal lưu sau đó mới dùng hệ số mới.';
const changesHtml = (table, list) => `<div class="tablewrap"><table><thead><tr><th>${HEAD[table]}</th><th class="num">Hệ số cũ</th><th class="num">Hệ số mới</th></tr></thead><tbody>${list.map(([k, a, b]) => `<tr><td>${esc(label(table, k))}</td><td class="num">${times(a)}</td><td class="num"><b>${times(b)}</b></td></tr>`).join('')}</tbody></table></div>`;
const allChangesHtml = (a, b) => ['type', 'discount'].map(t => [t, changes(t, a[t], b[t])]).filter(x => x[1].length).map(([t, list]) => changesHtml(t, list)).join('');

const plainHtml = (table, f) => `<div class="tablewrap"><table><thead><tr><th>${HEAD[table]}</th><th class="num">Đang dùng</th></tr></thead><tbody>${ORDER[table].map(k => `<tr><td>${esc(label(table, k))}</td><td class="num"><b>${times(f[table][k])}</b></td></tr>`).join('')}</tbody></table></div>`;
const pct = v => v === null ? '—' : (tenth(v) / 10).toFixed(1) + '%', dm = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4), int = v => v.toLocaleString('en-US');
function tryHtml(a, b, page){
  const DC = page.DC(), use = page.use(), p = use && preview(a, b, use, DC), s = sample(a, b, DC), e = p && p.example;
  return `<div class="df-try">${!p ? '<div>Chưa có số bán thật của deal đã xong nên chưa thử được hệ số mới.</div>' : !p.moved ? '<div>Chưa có deal đã xong nào dùng hệ số vừa đổi nên chưa thử được.</div>'
      : `<div>Tính lại ${p.n} deal đã xong: sai số <b>${pct(p.before.error)}</b> với hệ số đang dùng, <b class="${p.worse ? 'dp-bad' : ''}">${pct(p.after.error)}</b> với hệ số mới.</div>`}
    <div>${e ? `Ví dụ ${esc(e.deal.type)} của SKU ${esc(e.deal.sku)}, ${dm(e.deal.start_date)} – ${dm(e.deal.end_date)}: dự kiến <b>${int(e.was)}</b> → <b>${int(e.now)}</b> unit, thật bán ${int(e.real)}.` : `Ví dụ ${esc(s.type)} giảm ${s.off}%, bán 10 unit mỗi ngày, chạy 10 ngày: dự kiến <b>${int(s.was)}</b> → <b>${int(s.now)}</b> unit.`}</div></div>
    ${p && p.worse ? notice('<b>Sai số tăng.</b> Hệ số mới làm dự báo của các deal đã xong lệch nhiều hơn. Vẫn lưu được.') : ''}`;
}

// ---------------- a leader changes one table ----------------
// typed, why: what was there before somebody else's change came in between; note: why the dialog is open again
function edit(table, page, again = {}){
  const set = page.set();
  if(!set || !page.lead() || document.querySelector('dialog[open]')) return;
  const sug = page.suggest(), rows = sug ? sug[table] : [], can = rows.some(r => r.suggested !== null), hint = k => { const r = rows.find(x => String(x.key) === k); return !r ? '' : `<small>${r.suggested === null ? `chưa đủ deal ${r.n}/${globalThis.DealForecast.MIN}` : `gợi ý ${times(r.suggested)} · ${r.n} deal`}</small>`; };
  const now = set[table], d = page.dialog(`Đổi hệ số theo ${NAME[table]}`, `${again.note ? notice(`<b>Chưa lưu.</b> ${esc(again.note)} Đây là bộ mới, xem lại rồi sửa.`) : ''}<p>${KEEP}</p>
    <div class="tablewrap"><table class="df-t"><thead><tr><th>${HEAD[table]}</th><th class="num">Đang dùng</th><th>Hệ số mới</th></tr></thead><tbody>${ORDER[table].map(k => `<tr><td>${esc(label(table, k))}${hint(k)}</td><td class="num">${times(now[k])}</td>
      <td><input data-key="${esc(k)}" inputmode="decimal" maxlength="8" autocomplete="off" value="${now[k]}" aria-label="Hệ số mới của ${esc(label(table, k))}"></td></tr>`).join('')}</tbody></table></div>
    <div class="df-pick"><button type="button" class="btn small" data-suggest${can ? '' : ' disabled'}>Lấy theo gợi ý</button>${can ? '' : `<small>${sug ? 'Chưa dòng nào đủ deal để gợi ý.' : 'Chưa có gợi ý.'} Vẫn tự gõ được.</small>`}</div>
    ${table === 'discount' ? '<p>Giá deal bằng hoặc cao hơn giá đang bán thì luôn là ×1.</p>' : ''}<div class="df-look" role="status"></div>
    <label>Lý do đổi (bắt buộc)<textarea id="dfWhy" rows="2" maxlength="2000">${esc(again.why || '')}</textarea></label>`, [['Hủy', page.close], ['Tiếp tục', next, true]]);
  const inputs = [...d.querySelectorAll('[data-key]')], read = () => review(table, now, Object.fromEntries(inputs.map(i => [i.dataset.key, i.value])));
  function look(){
    const r = read(), bad = new Set(r.errors.map(e => e.key));
    inputs.forEach(i => { i.setAttribute('aria-invalid', bad.has(i.dataset.key)); i.classList.toggle('on', !bad.has(i.dataset.key) && r.changes.some(c => c[0] === i.dataset.key)); });
    d.querySelector('.df-look').innerHTML = r.errors.length ? `<p class="dp-bad">${r.errors.map(e => esc(e.text) + '.').join('<br>')}</p>` : r.warnings.map(w => notice(esc(w))).join('') + (r.changes.length ? tryHtml(set, {...set, [table]: r.factors}, page) : '');
  }
  d.addEventListener('input', () => { page.tell(d, ''); look(); });
  d.querySelector('[data-suggest]').onclick = () => { const v = filled(table, now, rows); inputs.forEach(i => { i.value = v[i.dataset.key]; }); page.tell(d, changes(table, now, read().factors).length ? '' : 'Gợi ý bằng đúng hệ số đang dùng.'); look(); };
  inputs[0].focus();
  function next(){
    const r = read(), why = $('dfWhy').value.trim();
    look();
    if(r.errors.length){ inputs.find(i => i.dataset.key === r.errors[0].key).focus(); return page.tell(d, r.errors[0].text + '.', true); }
    if(!r.changes.length) return page.tell(d, 'Chưa đổi hệ số nào.', true);
    if(!why){ $('dfWhy').focus(); return page.tell(d, 'Ghi lý do đổi hệ số.', true); }
    const box = page.confirmBox(`Đổi hệ số theo ${NAME[table]}?`, `${changesHtml(table, r.changes)}${r.warnings.map(w => notice(esc(w))).join('')}${tryHtml(set, {...set, [table]: r.factors}, page)}<p>Lý do: <b>${esc(why)}</b></p><p>${KEEP}</p>`, 'Xác nhận đổi',
      () => page.send(box, () => sb.rpc('save_uplift_factors', {p_id: set.id, p_table: table, p_factors: r.factors, p_reason: why}), row => page.saved(row, 'Đã đổi hệ số'), d, msg => page.conflict(() => edit(table, page, {note: msg, why}))));
  }
}

// ---------------- history ----------------
const DID = {type: 'đổi hệ số theo loại deal', discount: 'đổi hệ số theo mức giảm giá', restore: 'dùng lại một bộ cũ', model: 'dùng công thức học từ deal cũ', tables: 'quay lại hai bảng hệ số'};
async function log(page){
  if(document.querySelector('dialog[open]')) return;
  const d = page.dialog('Lịch sử hệ số uplift', '<div class="dp-log"><p>Đang tải lịch sử…</p></div>', [['Đóng', page.close, true]]), at = d.querySelector('.dp-log');
  let sets;
  try { sets = await fetchAllRows(o => sb.from('uplift_factor_sets').select('id,type,discount,model_id,changed,restored_id,reason,changed_at,changed_by_name', o).order('id')); }
  catch(e){ console.error(e); if(d.open) at.innerHTML = notice('Chưa đọc được lịch sử hệ số. Đóng rồi mở lại để thử lại.'); return; }
  if(!d.open) return;
  const top = sets[sets.length - 1], name = s => s.changed === 'start' ? 'Bộ ban đầu' : `Bộ lúc ${page.when(s.changed_at)}`;
  at.innerHTML = history(sets).map(({set, first, tables}) => `<section><p>${first ? '<b>Bộ ban đầu</b>' : `<b>${esc(set.changed_by_name || 'Không rõ')}</b> ${DID[set.changed] || ''} · ${page.when(set.changed_at)}`}${set === top ? ' <span class="badge green">Đang dùng</span>' : ''}</p>
      ${first ? '' : `<p>Lý do: <b>${esc(set.reason)}</b></p>`}${set.model_id ? `<p>Unit tính bằng ${esc(modelName(set.model_id))}.</p>` : ''}${tables.map(([t, list]) => changesHtml(t, list)).join('')}${page.lead() && !same(set, top) ? `<div><button type="button" class="btn small" data-use="${set.id}" aria-label="Dùng lại ${esc(name(set))}">Dùng lại bộ này</button></div>` : ''}</section>`).join('');
  at.onclick = e => { const b = e.target.closest('[data-use]'); if(b){ d.close(); restore(sets.find(s => s.id === +b.dataset.use), name(sets.find(s => s.id === +b.dataset.use)), top, page); } };
}
function restore(old, name, now, page){
  const d = page.dialog('Dùng lại bộ hệ số cũ', `<p><b>${esc(name)}</b> sẽ được dùng lại${old.model_id ? `, unit tính bằng ${esc(modelName(old.model_id))}` : ', cả hai bảng'}. ${KEEP}</p>${allChangesHtml(now, old)}
    <label>Lý do (bắt buộc)<textarea id="dfWhy" rows="2" maxlength="2000"></textarea></label>`, [['Hủy', page.close], ['Tiếp tục', () => {
    const why = $('dfWhy').value.trim();
    if(!why){ $('dfWhy').focus(); return page.tell(d, 'Ghi lý do dùng lại bộ cũ.', true); }
    const box = page.confirmBox('Dùng lại bộ này?', `${allChangesHtml(now, old)}${modelOf(now) || modelOf(old) ? '' : tryHtml(now, old, page)}<p>Lý do: <b>${esc(why)}</b></p>`, 'Xác nhận dùng lại',
      () => page.send(box, () => sb.rpc('restore_uplift_factors', {p_id: now.id, p_old: old.id, p_reason: why}), row => page.saved(row, 'Đã dùng lại bộ cũ'), d, msg => page.conflict(() => log(page), msg)));
  }, true]]);
}

// ---------------- the formula learned from past deals (uplift_models, a new one every month) ----------------
// The newest first; none = no run yet. The page shows the newest beside what is in use; nothing changes until a leader or manager says so
let models = [];
async function loadModels(){ const r = await sb.from('uplift_models').select('id,created_at,sales_from,sales_to,deals,skus,model,scores').order('id', {ascending: false}).limit(24); if(r.error) throw r.error; models = r.data || []; return models; }
const whole = v => v === null || v === undefined ? '—' : Math.round(v * 100) + '%', modelName = id => { const m = models.find(x => x.id === id); return m ? `công thức học tới ${dm(m.sales_to)}` : `công thức số ${id}`; };
const leanOf = v => v === null || v === undefined ? '—' : Math.round(v * 100) === 0 ? 'sát' : `${v < 0 ? 'thấp' : 'cao'} hơn thật ${Math.abs(Math.round(v * 100))}%`;
// what the table under a formula says. s: scores of the engine
function scoreHtml(m){
  const s = m.scores;
  return !s.all ? '<p class="hint">Chưa đủ deal cũ để thử lại từng tháng.</p>' : `<div class="tablewrap df-wrap"><table><thead><tr><th>Sai số khi thử lại ${s.months.length} tháng gần nhất</th><th class="num">Công thức</th><th class="num">Hai bảng hệ số</th></tr></thead><tbody>
    <tr><td>Từng deal</td><td class="num"><b class="df-big">${whole(s.all.error)}</b></td><td class="num">${whole(s.tables.error)}</td></tr><tr><td>Tổng unit cả tháng</td><td class="num"><b class="df-big">${whole(s.total.error)}</b></td><td class="num">${whole(s.total.tables)}</td></tr></tbody></table></div>`;
}
function modelsHtml(page){
  const set = page.set(), used = modelOf(set), at = used === null ? null : models.find(m => m.id === used), top = models[0], fresh = top && top.id !== used, lead = page.lead(), since = fresh && top.scores.since;
  const about = m => `Học từ <b>${int(m.deals)} deal</b> của ${int(m.skus)} SKU, số bán từ ${dm(m.sales_from)} đến ${dm(m.sales_to)}.`;
  return `<div class="df-head"><div><h4 class="dc-h">Cách tính unit dự kiến</h4><div class="hint">Mỗi tháng công thức được học lại từ các deal đã chạy. Bản mới chỉ được dùng khi leader hoặc manager bấm.</div></div></div>
    <div class="df-two df-model"><section><div class="sk-head"><h5>Đang dùng</h5>${lead && used !== null ? '<button type="button" class="btn small" data-tables="">Quay lại hai bảng</button>' : ''}</div>
      ${used === null ? '<p><b>Hai bảng hệ số</b> theo loại deal và mức giảm giá, ở bên dưới.</p>' : `<p><b>${modelName(used).replace(/^c/, 'C')}</b>. ${at ? about(at) : ''}</p>${at ? scoreHtml(at) + `<button type="button" class="df-open" data-model="${at.id}">Xem từng tháng và từng phần</button>` : ''}`}</section>
    <section><div class="sk-head"><h5>Bản mới nhất</h5>${lead && fresh ? `<button type="button" class="btn small primary" data-usemodel="${top.id}">Dùng bản này</button>` : ''}</div>
      ${!top ? '<p>Chưa có bản nào. Bản đầu tiên có sau lần học đầu tiên.</p>' : !fresh ? '<p>Đang dùng bản mới nhất rồi.</p>' : `<p>${about(top)}</p>${since ? `<p>Từ khi học, bộ đang dùng đã dự báo ${since.n} deal: sai <b>${whole(since.error)}</b>, ${leanOf(since.lean)}.</p>` : ''}${scoreHtml(top)}<button type="button" class="df-open" data-model="${top.id}">Xem từng tháng và từng phần</button>`}</section></div>`;
}
// the parts of a formula in "times", for a deal of 7 days on a SKU that sells 10 units a day
function partsOf(m){
  const c = m.coef, e = Math.exp, usual = m.start + c.level * Math.log(10) + c.days * Math.log(7);
  return [['Best Deal, chưa giảm giá', e(usual + c.deal)], ['VM Deal, Price Discount, chưa giảm giá', e(usual + c.discount)], ['Coupon, chưa giảm giá', e(usual)], ['Giảm 10%', e(c.off * .1), 1], ['Giảm 20%', e(c.off * .2), 1], ['Giảm 30%', e(c.off * .3), 1],
    ['SKU bán 50 unit mỗi ngày thay vì 10', e(c.level * Math.log(5)), 1], ['Chạy 14 ngày thay vì 7', e(c.days * Math.log(2)), 1], ['Cả deal nằm trong Prime Day', e(c.prime), 1], ['Cả deal nằm trong BFCM', e(c.bfcm), 1]];
}
function showModel(id, page){
  const m = models.find(x => x.id === +id);
  if(!m || document.querySelector('dialog[open]')) return;
  const s = m.scores, skus = Object.values(m.model.sku).map(x => Math.exp(x[0])).sort((a, b) => a - b), at = q => times(skus[Math.round((skus.length - 1) * q)]);
  page.dialog(modelName(m.id).replace(/^c/, 'C'), `${s.months ? `<p>Mỗi tháng được dự báo chỉ bằng các deal đã xong trước tháng đó, rồi so với số bán thật.</p><div class="tablewrap df-wrap"><table><thead><tr><th>Tháng</th><th class="num">Deal</th><th class="num">Sai số từng deal</th><th>Cả tháng</th><th class="num">Hai bảng: sai số</th><th>Hai bảng: cả tháng</th></tr></thead><tbody>${[...s.months].reverse().map(x =>
      `<tr><td>${x.month.slice(5)}/${x.month.slice(0, 4)}</td><td class="num">${x.n}</td><td class="num"><b>${whole(x.error)}</b></td><td>${leanOf(x.lean)}</td><td class="num">${whole(x.tables.error)}</td><td>${leanOf(x.tables.lean)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <h4>Từng phần của công thức</h4><p>Tính cho SKU bán 10 unit mỗi ngày, deal 7 ngày. Các phần nhân với nhau.</p><div class="tablewrap df-wrap"><table><tbody>${partsOf(m.model).map(([t, v, by]) => `<tr><td>${t}</td><td class="num">${by ? 'nhân thêm ' : ''}<b>${times(v)}</b></td></tr>`).join('')}
      <tr><td>Riêng từng SKU (${skus.length} SKU đã có deal)</td><td class="num">phần lớn từ <b>${at(.1)}</b> đến <b>${at(.9)}</b></td></tr></tbody></table></div>
    ${m.model.range ? `<p>8 trên 10 deal bán từ ${times(m.model.range[0])} đến ${times(m.model.range[1])} số unit dự kiến.</p>` : ''}`, [['Đóng', page.close, true]]).classList.add('dp-wide');
}
// id: the formula to use, null = the two tables again
function useModel(id, page, again = {}){
  const set = page.set(), m = id === null ? null : models.find(x => x.id === +id);
  if(!set || !page.lead() || (id !== null && !m) || document.querySelector('dialog[open]')) return;
  const title = m ? 'Dùng công thức này?' : 'Quay lại hai bảng hệ số?', say = m ? `Unit dự kiến của deal sẽ tính bằng <b>${modelName(m.id)}</b>.` : 'Unit dự kiến của deal sẽ tính bằng hai bảng hệ số như trước.';
  const d = page.dialog(title, `${again.note ? notice(`<b>Chưa lưu.</b> ${esc(again.note)}`) : ''}<p>${say} ${KEEP}</p>${m ? scoreHtml(m) : ''}<label>Lý do (bắt buộc)<textarea id="dfWhy" rows="2" maxlength="2000">${esc(again.why || '')}</textarea></label>`, [['Hủy', page.close], ['Tiếp tục', () => {
    const why = $('dfWhy').value.trim();
    if(!why){ $('dfWhy').focus(); return page.tell(d, 'Ghi lý do.', true); }
    const box = page.confirmBox(title, `<p>${say}</p><p>Lý do: <b>${esc(why)}</b></p><p>${KEEP}</p>`, 'Xác nhận',
      () => page.send(box, () => sb.rpc('use_uplift_model', {p_id: set.id, p_model: m ? m.id : null, p_reason: why}), row => page.saved(row, m ? 'Đã dùng công thức mới' : 'Đã quay lại hai bảng hệ số'), d, msg => page.conflict(() => useModel(id, page, {note: msg, why}))));
  }, true]]);
}
return {loadModels, modelsHtml, showModel, useModel, partsOf, ORDER, label, times, parse, review, changes, warnings, same, history, filled, preview, sample, plainHtml, edit, log};
})();
