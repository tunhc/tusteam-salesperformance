// The event of a deal or of an ASIN, and the event's date ranges (EventPick): the two selects of a form, and how a range fills in its days.
// Used by Kế hoạch deal (deal-plan.js) and VM deal (vm-deal.js); fetched by v2.js with those pages. The events are rows of the table
// deal_events (supabase_deal_plan.sql); the leader and the manager make them with manage() on either page. A range of an event is called "Range chạy" on the page, slots in the data.
window.EventPick = (function(){
'use strict';
const {esc, toast} = V2.h, $ = id => document.getElementById(id);
const COLS = 'id,name,start_date,end_date,slots,version';   // what a page reads of deal_events
const sort = events => events.sort((a, b) => a.start_date < b.start_date ? 1 : -1);
const dmy = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
const span = (a, b) => (a.slice(0, 4) === b.slice(0, 4) ? dmy(a).slice(0, 5) : dmy(a)) + '–' + dmy(b);
const options = (list, now) => list.map(([v, label]) => `<option value="${esc(v)}"${String(v) === String(now ?? '') ? ' selected' : ''}>${esc(label)}</option>`).join('');

// two labels for a .sk-form. now = the id of the event it has; more = options before the events, [value, label]
const fields = (events, now, eventId, slotId, more = [['', 'Không có']]) => `<label>Event (không bắt buộc)<select id="${eventId}">${options([...more, ...events.map(e => [e.id, `${e.name} (${span(e.start_date, e.end_date)})`])], now)}</select></label>
      ${slotId ? `<label>Range chạy<select id="${slotId}"></select></label>` : ''}`;
// The ranges to pick with one press, first day first; an event without ranges stands for its own days. fits(start, end) = may be chosen here
const ranges = (events, fits) => events.flatMap(e => (e.slots.length ? e.slots : [{start: e.start_date, end: e.end_date}]).map(s => ({id: e.id, name: e.name, start: s.start, end: s.end}))).filter(s => fits(s.start, s.end)).sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : 1);
const short = s => s.start.slice(0, 4) === s.end.slice(0, 4) ? `${dmy(s.start).slice(0, 5)}–${dmy(s.end).slice(0, 5)}` : span(s.start, s.end);
const chips = list => list.map(s => `<button type="button" class="ev-chip" data-ev="${s.id}" data-a="${s.start}" data-b="${s.end}" aria-pressed="false"><b>${short(s)}</b><span>${esc(s.name)}</span></button>`).join('');
// The four fields work together: a range fills in both days, and stays a proposal, they can be changed. events() = the list as it is now.
// → function to call with every field that changed
function bind(event, slot, from, to, events){
  const own = () => (events().find(e => e.id === +event.value) || {slots: []}).slots;
  const draw = () => { if(!slot) return; const list = own();
    slot.parentElement.hidden = !list.length;
    slot.innerHTML = options([['', 'Tự chọn ngày'], ...list.map((s, i) => [i, span(s.start, s.end)])], list.findIndex(s => s.start === from.value && s.end === to.value)); };
  draw();
  return el => {
    if(slot && el === slot){ const s = slot.value !== '' && own()[slot.value]; if(s){ from.value = s.start; to.value = s.end; } }
    else if([event, from, to].includes(el)) draw();
  };
}

// ---------------- making them (leader, manager) ----------------
// host: events() = the list as it is now, dialog(title, body, buttons, left), tell(d, text), close(d), confirm(title, body, label, go) → its dialog,
// save(d, rpc, args, ok, under) = store it and close d (and the dialog under it), then ok(row); read = readEvent of deal-rules.js; saved(row), removed(old)
const MOST = 20;   // the database checks the same
function manage(host){
  function list(){
    const all = host.events(), d = host.dialog('Event và range chạy', `${all.length ? `<div class="tablewrap"><table><thead><tr><th>Event</th><th>Ngày</th><th>Range chạy</th><th></th></tr></thead><tbody>${all.map(e => `<tr><td><b>${esc(e.name)}</b></td><td>${span(e.start_date, e.end_date)}</td>
      <td class="sk-why">${e.slots.map(s => span(s.start, s.end)).join('<br>') || '<i>Cả event</i>'}</td><td><button type="button" class="btn small" data-event="${e.id}" aria-label="Sửa event ${esc(e.name)}">Sửa</button></td></tr>`).join('')}</tbody></table></div>`
      : '<p>Chưa có event nào.</p>'}`, [['Đóng', host.close], ['+ Thêm event', () => { d.close(); edit(null); }, true]]);
    d.addEventListener('click', e => { const b = e.target.closest('[data-event]'); if(b){ d.close(); edit(host.events().find(x => x.id === +b.dataset.event)); } });
  }
  function edit(old){
    const v = f => esc(old ? old[f] : ''), row = s => `<div class="ev-range" role="group"><b></b><label>Từ<input type="date" data-a value="${esc(s.start)}"></label><label>Đến<input type="date" data-b value="${esc(s.end)}"></label><button type="button" class="btn small" data-rm>Xóa</button></div>`;
    const d = host.dialog(old ? `Sửa event ${old.name}` : 'Thêm event', `<div class="sk-form"><label class="wide">Tên event<input id="dpeName" value="${v('name')}" maxlength="100" autocomplete="off"></label>
      <label class="dp-l">Ngày bắt đầu<input type="date" id="dpeFrom" value="${v('start_date')}"></label><label>Ngày kết thúc<input type="date" id="dpeTo" value="${v('end_date')}"></label></div>
      <div class="ev-box"><h4>Range chạy</h4><p>PIC bấm một range là có sẵn ngày chạy, hoặc tự nhập ngày khác. Không thêm range nào thì PIC chọn nhanh được cả event.</p><div id="dpeRanges">${(old && old.slots.length ? old.slots : [{start: '', end: ''}]).map(row).join('')}</div><button type="button" class="btn small" id="dpeAdd">+ Thêm range</button></div>
      ${old ? '<p>Đổi ngày của event không đổi ngày của các deal và ASIN đã gắn.</p>' : ''}`,
      [['Hủy', host.close], ['Lưu event', () => {
        const r = host.read({name: $('dpeName').value, start_date: $('dpeFrom').value, end_date: $('dpeTo').value, slots: rows().map(x => ({start: x.querySelector('[data-a]').value, end: x.querySelector('[data-b]').value}))}, host.events(), old && old.id);
        if(r.errors.length) return host.tell(d, r.errors.join('. ') + '.');
        host.save(d, 'save_deal_event', {p_id: old && old.id, p_version: old && old.version, p_event: r.event}, e => { host.saved(e); toast('Đã lưu event'); list(); });
      }, true]], old ? [['Xóa event', () => { const box = host.confirm('Xóa event?', `<p>Event <b>${esc(old.name)}</b> sẽ mất khỏi danh sách chọn.</p>`, 'Xóa event',
        () => host.save(box, 'delete_deal_event', {p_id: old.id, p_version: old.version}, () => { host.removed(old); toast('Đã xóa event'); list(); }, d)); }]] : []);
    const rows = () => [...$('dpeRanges').children];
    // numbered as they stand, and kept inside the days of the event
    const tidy = () => { const from = $('dpeFrom').value, to = $('dpeTo').value; $('dpeTo').min = from;
      rows().forEach((x, i) => { x.setAttribute('aria-label', `Range ${i + 1}`); x.querySelector('b').textContent = `Range ${i + 1}`; x.querySelector('[data-rm]').setAttribute('aria-label', `Xóa range ${i + 1}`); x.querySelectorAll('input').forEach(n => { n.min = from; n.max = to; }); });
      $('dpeAdd').disabled = rows().length >= MOST; };
    tidy(); d.addEventListener('input', () => { tidy(); host.tell(d, ''); });
    d.addEventListener('click', e => { const rm = e.target.closest('[data-rm]');
      if(rm){ rm.closest('.ev-range').remove(); tidy(); $('dpeAdd').focus(); }
      if(e.target.closest('#dpeAdd')){ $('dpeRanges').insertAdjacentHTML('beforeend', row({start: '', end: ''})); tidy(); rows().pop().querySelector('input').focus(); } });
  }
  return {list, edit};
}
return {COLS, MOST, sort, fields, bind, ranges, chips, manage};
})();
