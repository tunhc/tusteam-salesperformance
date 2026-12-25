// Kế hoạch deal: the uplift factors behind the units of every deal (DealFactors). Everybody sees them and what was changed; a leader or manager changes one of the two
// tables at a time, or uses an old set again. The deals saved before keep their numbers. The factors are read with DealCalc.factors() (deal-calc.js); the table and the
// two functions that write it are in supabase_uplift_factors.sql, which checks everything again.
// Rules first (no DOM, no Supabase), then the dialogs. page: {dialog, tell, close, confirmBox, send, lead, set: the factors on screen, saved, conflict} of deal-plan.js.
// Tests: node --test tests/uplift-factors.test.mjs
globalThis.DealFactors = (function(){
'use strict';
const MIN = .5, MAX = 5, EPS = 1e-9;
const NAME = {type: 'loại deal', discount: 'mức giảm giá'}, HEAD = {type: 'Loại deal', discount: 'Mức giảm giá'};
const ORDER = {type: ['Best Deal', 'Lightning Deal', 'Price Discount', 'Coupon', 'VPC', 'PED', 'VM Deal'], discount: ['0', '10', '20', '30', '40']};
const label = (table, key) => table === 'type' ? key : key === '0' ? 'Dưới 10%' : `Từ ${key}%`;
const times = v => '×' + v;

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
  .map(([k, before]) => `Giảm "${label(table, k)}" (${times(f[k])}) đang thấp hơn "${label(table, before)}" (${times(f[before])}): giảm nhiều hơn mà bán ít hơn.`);
const same = (a, b) => ['type', 'discount'].every(t => !changes(t, a[t], b[t]).length);
// the history as it is shown, newest first. sets: rows of uplift_factor_sets, oldest first → [{set, first, tables: [[table, changes]]}]
const history = sets => sets.map((set, i) => ({set, first: !i, tables: !i ? [] : ['type', 'discount'].map(t => [t, changes(t, sets[i - 1][t], set[t])]).filter(x => x[1].length)})).reverse();

// ---------------- what it looks like ----------------
const $ = id => document.getElementById(id), esc = s => V2.h.esc(s), notice = html => `<div class="notice" role="alert"><span>${html}</span></div>`;
const KEEP = 'Deal đã lưu giữ nguyên số cũ. Deal lưu sau đó mới dùng hệ số mới.';
const changesHtml = (table, list) => `<div class="tablewrap"><table><thead><tr><th>${HEAD[table]}</th><th class="num">Hệ số cũ</th><th class="num">Hệ số mới</th></tr></thead><tbody>${list.map(([k, a, b]) => `<tr><td>${esc(label(table, k))}</td><td class="num">${times(a)}</td><td class="num"><b>${times(b)}</b></td></tr>`).join('')}</tbody></table></div>`;
const allChangesHtml = (a, b) => ['type', 'discount'].map(t => [t, changes(t, a[t], b[t])]).filter(x => x[1].length).map(([t, list]) => changesHtml(t, list)).join('');

// ---------------- a leader changes one table ----------------
// typed, why: what was there before somebody else's change came in between; note: why the dialog is open again
function edit(table, page, again = {}){
  const set = page.set();
  if(!set || !page.lead() || document.querySelector('dialog[open]')) return;
  const now = set[table], d = page.dialog(`Đổi hệ số theo ${NAME[table]}`, `${again.note ? notice(`<b>Chưa lưu.</b> ${esc(again.note)} Đây là bộ mới, xem lại rồi sửa.`) : ''}<p>${KEEP}</p>
    <div class="tablewrap"><table class="df-t"><thead><tr><th>${HEAD[table]}</th><th class="num">Đang dùng</th><th>Hệ số mới</th></tr></thead><tbody>${ORDER[table].map(k => `<tr><td>${esc(label(table, k))}</td><td class="num">${times(now[k])}</td>
      <td><input data-key="${esc(k)}" inputmode="decimal" maxlength="8" autocomplete="off" value="${now[k]}" aria-label="Hệ số mới của ${esc(label(table, k))}"></td></tr>`).join('')}</tbody></table></div>
    ${table === 'discount' ? '<p>Giá deal bằng hoặc cao hơn giá đang bán thì luôn là ×1.</p>' : ''}<div class="df-look" role="status"></div>
    <label>Lý do đổi (bắt buộc)<textarea id="dfWhy" rows="2" maxlength="2000">${esc(again.why || '')}</textarea></label>`, [['Hủy', page.close], ['Tiếp tục', next, true]]);
  const inputs = [...d.querySelectorAll('[data-key]')], read = () => review(table, now, Object.fromEntries(inputs.map(i => [i.dataset.key, i.value])));
  function look(){
    const r = read(), bad = new Set(r.errors.map(e => e.key));
    inputs.forEach(i => { i.setAttribute('aria-invalid', bad.has(i.dataset.key)); i.classList.toggle('on', !bad.has(i.dataset.key) && r.changes.some(c => c[0] === i.dataset.key)); });
    d.querySelector('.df-look').innerHTML = r.errors.length ? `<p class="dp-bad">${r.errors.map(e => esc(e.text) + '.').join('<br>')}</p>` : r.warnings.map(w => notice(esc(w))).join('');
  }
  d.addEventListener('input', () => { page.tell(d, ''); look(); });
  inputs[0].focus();
  function next(){
    const r = read(), why = $('dfWhy').value.trim();
    look();
    if(r.errors.length){ inputs.find(i => i.dataset.key === r.errors[0].key).focus(); return page.tell(d, r.errors[0].text + '.', true); }
    if(!r.changes.length) return page.tell(d, 'Chưa đổi hệ số nào.', true);
    if(!why){ $('dfWhy').focus(); return page.tell(d, 'Ghi lý do đổi hệ số.', true); }
    const box = page.confirmBox(`Đổi hệ số theo ${NAME[table]}?`, `${changesHtml(table, r.changes)}${r.warnings.map(w => notice(esc(w))).join('')}<p>Lý do: <b>${esc(why)}</b></p><p>${KEEP}</p>`, 'Xác nhận đổi',
      () => page.send(box, () => sb.rpc('save_uplift_factors', {p_id: set.id, p_table: table, p_factors: r.factors, p_reason: why}), row => page.saved(row, 'Đã đổi hệ số'), d, msg => page.conflict(() => edit(table, page, {note: msg, why}))));
  }
}

// ---------------- history ----------------
const DID = {type: 'đổi hệ số theo loại deal', discount: 'đổi hệ số theo mức giảm giá', restore: 'dùng lại một bộ cũ'};
async function log(page){
  if(document.querySelector('dialog[open]')) return;
  const d = page.dialog('Lịch sử hệ số uplift', '<div class="dp-log"><p>Đang tải lịch sử…</p></div>', [['Đóng', page.close, true]]), at = d.querySelector('.dp-log');
  let sets;
  try { sets = await fetchAllRows(o => sb.from('uplift_factor_sets').select('id,type,discount,changed,restored_id,reason,changed_at,changed_by_name', o).order('id')); }
  catch(e){ console.error(e); if(d.open) at.innerHTML = notice('Chưa đọc được lịch sử hệ số. Đóng rồi mở lại để thử lại.'); return; }
  if(!d.open) return;
  const top = sets[sets.length - 1], name = s => s.changed === 'start' ? 'Bộ ban đầu' : `Bộ lúc ${page.when(s.changed_at)}`;
  at.innerHTML = history(sets).map(({set, first, tables}) => `<section><p>${first ? '<b>Bộ ban đầu</b>' : `<b>${esc(set.changed_by_name || 'Không rõ')}</b> ${DID[set.changed] || ''} · ${page.when(set.changed_at)}`}${set === top ? ' <span class="badge green">Đang dùng</span>' : ''}</p>
      ${first ? '' : `<p>Lý do: <b>${esc(set.reason)}</b></p>`}${tables.map(([t, list]) => changesHtml(t, list)).join('')}${page.lead() && !same(set, top) ? `<div><button type="button" class="btn small" data-use="${set.id}" aria-label="Dùng lại ${esc(name(set))}">Dùng lại bộ này</button></div>` : ''}</section>`).join('');
  at.onclick = e => { const b = e.target.closest('[data-use]'); if(b){ d.close(); restore(sets.find(s => s.id === +b.dataset.use), name(sets.find(s => s.id === +b.dataset.use)), top, page); } };
}
function restore(old, name, now, page){
  const d = page.dialog('Dùng lại bộ hệ số cũ', `<p><b>${esc(name)}</b> sẽ được dùng lại, cả hai bảng. ${KEEP}</p>${allChangesHtml(now, old)}
    <label>Lý do (bắt buộc)<textarea id="dfWhy" rows="2" maxlength="2000"></textarea></label>`, [['Hủy', page.close], ['Tiếp tục', () => {
    const why = $('dfWhy').value.trim();
    if(!why){ $('dfWhy').focus(); return page.tell(d, 'Ghi lý do dùng lại bộ cũ.', true); }
    const box = page.confirmBox('Dùng lại bộ này?', `${allChangesHtml(now, old)}<p>Lý do: <b>${esc(why)}</b></p>`, 'Xác nhận dùng lại',
      () => page.send(box, () => sb.rpc('restore_uplift_factors', {p_id: now.id, p_old: old.id, p_reason: why}), row => page.saved(row, 'Đã dùng lại bộ cũ'), d, msg => page.conflict(() => log(page), msg)));
  }, true]]);
}
return {ORDER, label, times, parse, review, changes, warnings, same, history, edit, log};
})();
