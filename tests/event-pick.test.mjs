// The event and its date ranges in a form (event-pick.js), used by Kế hoạch deal and VM deal.
// Run: node --test tests/event-pick.test.mjs   (no browser: stand-in fields). The events are invented.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

globalThis.window = globalThis;
globalThis.V2 = {h: {esc: v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')}};
(0, eval)(readFileSync(new URL('../js/event-pick.js', import.meta.url), 'utf8'));
const EP = globalThis.EventPick;

const NYNU = {id: 1, name: 'NYNU', start_date: '2027-01-05', end_date: '2027-01-15', slots: [{start: '2027-01-05', end: '2027-01-10'}, {start: '2027-01-11', end: '2027-01-15'}]};
const PLAIN = {id: 2, name: 'No <range>', start_date: '2026-12-30', end_date: '2027-01-02', slots: []};
const chosen = el => (el.innerHTML.match(/<option value="([^"]*)" selected/) || [])[1] ?? '';   // what the browser selects, '' = the first
function form(event = '', from = '', to = ''){
  const el = value => ({value, innerHTML: '', parentElement: {hidden: false}}), f = {event: el(event), slot: el(''), from: el(from), to: el(to)};
  let events = [NYNU, PLAIN];
  f.changed = EP.bind(f.event, f.slot, f.from, f.to, () => events);
  f.set = (k, v) => { f[k].value = v; f.changed(f[k]); return f; };
  f.events = list => { events = list; };
  return f;
}
const days = f => [f.from.value, f.to.value];

test('a range fills in both days, and the days can still be changed', () => {
  const f = form(); assert.equal(f.slot.parentElement.hidden, true, 'no event: no ranges');
  f.set('event', '1'); assert.equal(f.slot.parentElement.hidden, false); assert.deepEqual(days(f), ['', ''], 'the event alone fills in nothing');
  assert.deepEqual([...f.slot.innerHTML.matchAll(/>([^<]+)<\/option>/g)].map(m => m[1]), ['Tự chọn ngày', '05/01–10/01/2027', '11/01–15/01/2027']);
  f.set('slot', '0'); assert.deepEqual(days(f), ['2027-01-05', '2027-01-10']);
  f.set('slot', ''); assert.deepEqual(days(f), ['2027-01-05', '2027-01-10'], '"Tự chọn ngày" keeps them');
  f.set('from', '2027-01-07'); f.set('to', '2027-01-12'); assert.equal(chosen(f.slot), '', 'no range any more'); assert.deepEqual(days(f), ['2027-01-07', '2027-01-12']);
  f.set('from', '2027-01-11'); f.set('to', '2027-01-15'); assert.equal(chosen(f.slot), '1', 'typed days that are a range');
});
test('days of before: the range is shown, another event without ranges hides them and keeps the days', () => {
  const f = form('1', '2027-01-05', '2027-01-10'); assert.equal(chosen(f.slot), '0');
  f.set('event', '2'); assert.equal(f.slot.parentElement.hidden, true); assert.deepEqual(days(f), ['2027-01-05', '2027-01-10']);
  f.set('event', '1'); f.events([]); f.set('slot', '0'); assert.deepEqual(days(f), ['2027-01-05', '2027-01-10'], 'an event that is gone fills in nothing');
});
test('ranges to take with one press: those that fit, by first day; an event without ranges stands for its own days', () => {
  const all = EP.ranges([PLAIN, NYNU], () => true); assert.deepEqual(all.map(r => [r.id, r.start, r.end]), [[2, '2026-12-30', '2027-01-02'], [1, '2027-01-05', '2027-01-10'], [1, '2027-01-11', '2027-01-15']]);
  assert.deepEqual(EP.ranges([PLAIN, NYNU], a => a >= '2027-01-11').map(r => r.start), ['2027-01-11']);
  const html = EP.chips(all); assert.match(html, /data-ev="2" data-a="2026-12-30" data-b="2027-01-02"[^>]*><b>30\/12\/2026–02\/01\/2027<\/b><span>No &lt;range></); assert.match(html, /<b>05\/01–10\/01<\/b>/);
});
test('the list of events: the latest first, with its days, escaped, the one of now selected', () => {
  assert.deepEqual(EP.sort([PLAIN, NYNU]).map(e => e.id), [1, 2]);
  const html = EP.fields([NYNU, PLAIN], 2, 'ev', 'sl'); assert.match(html, /<option value="">Không có<\/option><option value="1">NYNU \(05\/01–15\/01\/2027\)<\/option><option value="2" selected>No &lt;range> \(30\/12\/2026–02\/01\/2027\)</);
  assert.match(EP.fields([NYNU], 'keep', 'ev', 'sl', [['keep', 'Giữ'], ['', 'Không có']]), /<option value="keep" selected>Giữ</);
});
