// The event of a deal or of an ASIN, and the event's date ranges (EventPick): the two selects of a form, and how a range fills in its days.
// Used by Kế hoạch deal (deal-plan.js) and VM deal (vm-deal.js); fetched by v2.js with those pages. The events are rows of the table
// deal_events (supabase_deal_plan.sql), made on Kế hoạch deal.
window.EventPick = (function(){
'use strict';
const {esc} = V2.h;
const COLS = 'id,name,start_date,end_date,slots,version';   // what a page reads of deal_events
const sort = events => events.sort((a, b) => a.start_date < b.start_date ? 1 : -1);
const dmy = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
const span = (a, b) => (a.slice(0, 4) === b.slice(0, 4) ? dmy(a).slice(0, 5) : dmy(a)) + '–' + dmy(b);
const options = (list, now) => list.map(([v, label]) => `<option value="${esc(v)}"${String(v) === String(now ?? '') ? ' selected' : ''}>${esc(label)}</option>`).join('');

// two labels for a .sk-form. now = the id of the event it has; more = options before the events, [value, label]
const fields = (events, now, eventId, slotId, more = [['', 'Không có']]) => `<label>Event (không bắt buộc)<select id="${eventId}">${options([...more, ...events.map(e => [e.id, `${e.name} (${span(e.start_date, e.end_date)})`])], now)}</select></label>
      <label>Khoảng ngày mẫu<select id="${slotId}"></select></label>`;
// The four fields work together: a range fills in both days, and stays a proposal, they can be changed. events() = the list as it is now.
// → function to call with every field that changed
function bind(event, slot, from, to, events){
  const ranges = () => (events().find(e => e.id === +event.value) || {slots: []}).slots;
  const draw = () => { const list = ranges();
    slot.parentElement.hidden = !list.length;
    slot.innerHTML = options([['', 'Tự chọn ngày'], ...list.map((s, i) => [i, span(s.start, s.end)])], list.findIndex(s => s.start === from.value && s.end === to.value)); };
  draw();
  return el => {
    if(el === slot){ const s = slot.value !== '' && ranges()[slot.value]; if(s){ from.value = s.start; to.value = s.end; } }
    else if([event, from, to].includes(el)) draw();
  };
}
return {COLS, sort, fields, bind};
})();
