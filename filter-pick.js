// The filter boxes on top of a page (FilterPick), used by Kế hoạch deal and VM deal; fetched by v2.js with those pages. A box shows its name and what is picked; a click opens
// a list with checkboxes, the number of rows behind every value and, in a long list, a search. Several values can be picked: a row with any of them passes.
//   html(key, id, label)   one box; put them all in one element
//   mount(root, o)         o.get(key) = the picked values, o.set(key, values) = they changed (the page redraws and calls refresh()), o.text(key, value), o.words(key) = the picked ones in words,
//                          o.options(key) = {all: rows without this filter, hint, list: [{v, text, n: rows with this value, tag}]}; gives {refresh, close}
window.FilterPick = (function(){
'use strict';
const {esc} = V2.h;
const LONG = 8;   // more values than this: with a search
const SVG = 'viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const bare = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').trim();
const matches = (text, q) => bare(q).split(/\s+/).every(w => bare(text).includes(w));
const toggle = (picked, v) => picked.includes(v) ? picked.filter(x => x !== v) : [...picked, v];
// the picked values in words; many of them: the first two and how many more
const names = list => list.length <= 3 ? list.join(', ') : `${list.slice(0, 2).join(', ')} và ${list.length - 2} mục khác`;

const html = (k, id, label) => `<div class="dp-f" data-f="${k}"><button type="button" class="dp-fi" id="${id}" aria-expanded="false" aria-controls="${id}Menu"><span class="dp-fl">${label}<i class="dp-fn" hidden></i></span><span class="dp-fv">Tất cả</span></button><svg class="dp-fc" width="16" height="16" ${SVG}><path d="m4 6 4 4 4-4"/></svg>
  <button type="button" class="dp-fx" data-x="${k}" aria-label="Bỏ lọc ${label}" title="Bỏ lọc ${label}" hidden><svg width="14" height="14" ${SVG}><path d="m4 4 8 8M12 4l-8 8"/></svg></button><div class="dp-menu" id="${id}Menu" role="group" aria-label="Chọn ${label}" hidden></div></div>`;
const rowsHtml = (o, picked) => `<label class="dp-opt dp-all"><input type="checkbox" data-all${picked.length ? '' : ' checked'}><span>Tất cả</span><em>${o.all}</em></label>`
  + o.list.map(x => `<div class="dp-opt${x.n || x.tag ? '' : ' none'}"><label><input type="checkbox" value="${esc(x.v)}"${picked.includes(x.v) ? ' checked' : ''}><span>${esc(x.text)}${x.tag ? `<small>${esc(x.tag)}</small>` : ''}</span><em>${x.n}</em></label></div>`).join('');

function mount(root, o){
  let open = '';   // the box that is open
  const box = k => root.querySelector(`[data-f="${k}"]`), btn = k => box(k).querySelector('.dp-fi'), menu = k => box(k).querySelector('.dp-menu'), keys = [...root.querySelectorAll('[data-f]')].map(f => f.dataset.f);
  const seek = () => { const q = menu(open).querySelector('.dp-fq'), v = q ? q.value : ''; let n = 0;
    menu(open).querySelectorAll('.dp-opt').forEach(r => { const hit = !v.trim() || (!r.classList.contains('dp-all') && matches(r.querySelector('span').textContent, v)); r.hidden = !hit; if(hit) n++; });
    menu(open).querySelector('.dp-no').hidden = n > 0; };
  // the rows again, with the hand, the scroll and the search where they were
  function rows(){
    const m = menu(open), list = m.querySelector('.dp-opts'), on = document.activeElement, at = list.scrollTop, had = list.contains(on) && (on.dataset.all !== undefined ? '[data-all]' : `input[value="${CSS.escape(on.value || '')}"]`);
    const all = o.options(open); list.innerHTML = rowsHtml(all, o.get(open)); m.querySelector('.dp-mh').textContent = all.hint || ''; seek(); list.scrollTop = at;
    const back = had && list.querySelector(had); if(back) back.focus({preventScroll: true});
  }
  function close(focus){
    if(!open) return;
    const k = open; open = ''; menu(k).hidden = true; menu(k).innerHTML = ''; btn(k).setAttribute('aria-expanded', 'false'); if(focus) btn(k).focus();
  }
  function show(k){
    close(); open = k;
    const m = menu(k), long = o.options(k).list.length > LONG, label = m.getAttribute('aria-label').replace('Chọn ', '');
    m.innerHTML = `${long ? `<input type="text" class="dp-fq" placeholder="Tìm ${esc(label)}" aria-label="Tìm ${esc(label)}" autocomplete="off">` : ''}<div class="dp-mh"></div><div class="dp-opts"></div><div class="dp-no" hidden>Không tìm thấy</div>`;
    m.classList.remove('end'); m.hidden = false; btn(k).setAttribute('aria-expanded', 'true'); rows();
    if(m.getBoundingClientRect().right > document.documentElement.clientWidth - 8) m.classList.add('end');   // no room to the right
    const first = m.querySelector('.dp-opts input:checked') || m.querySelector('.dp-opts input'), list = m.querySelector('.dp-opts'); list.scrollTop = Math.max(0, first.closest('.dp-opt').offsetTop - list.offsetTop - 80);
    (long && matchMedia('(pointer:fine)').matches ? m.querySelector('.dp-fq') : first).focus({preventScroll: true});   // on a phone the keyboard stays away
  }
  function refresh(){
    keys.forEach(k => { const picked = o.get(k), text = picked.length ? o.words(k) : 'Tất cả', f = box(k), n = f.querySelector('.dp-fn');
      f.classList.toggle('on', !!picked.length); f.querySelector('.dp-fx').hidden = !picked.length; f.querySelector('.dp-fv').textContent = text; btn(k).title = picked.length > 1 ? picked.map(v => o.text(k, v)).join(', ') : ''; n.hidden = picked.length < 2; n.textContent = picked.length; });
    if(open) rows();
  }
  root.addEventListener('click', e => {
    const x = e.target.closest('.dp-fx'), b = e.target.closest('.dp-fi');
    if(x){ close(); o.set(x.dataset.x, []); btn(x.dataset.x).focus(); }
    else if(b){ const k = b.closest('[data-f]').dataset.f; if(k === open) close(true); else if(o.ready()) show(k); }
  });
  root.addEventListener('change', e => { if(open && e.target.type === 'checkbox') o.set(open, e.target.dataset.all !== undefined ? [] : toggle(o.get(open), e.target.value)); });
  root.addEventListener('input', e => { if(e.target.classList.contains('dp-fq')) seek(); });
  root.addEventListener('keydown', e => {
    if(!open) return;
    const list = [...menu(open).querySelectorAll('.dp-opt:not([hidden]) input')], at = list.indexOf(document.activeElement), q = e.target.classList.contains('dp-fq');
    if(e.key === 'Escape'){ e.preventDefault(); close(true); }
    else if(e.key === 'ArrowDown' || e.key === 'ArrowUp'){ e.preventDefault(); const to = e.key === 'ArrowDown' ? Math.min(list.length - 1, at + 1) : at - 1, el = to < 0 ? menu(open).querySelector('.dp-fq') || list[0] : list[to]; if(el) el.focus(); }
    else if(e.key === 'Enter' && (q || at >= 0)){ e.preventDefault(); const el = q ? e.target.value.trim() && list[0] : list[at]; if(el) el.click(); }
  });
  root.addEventListener('focusout', e => { if(open && e.relatedTarget && !box(open).contains(e.relatedTarget)) close(); });
  document.addEventListener('pointerdown', e => { if(open && !box(open).contains(e.target)) close(); });
  return {refresh, close};
}
// months 'yyyy-mm' in words, a year said once: '11, 12/2026'
const months = list => { const s = [...list].sort(), out = s.map((m, i) => m.slice(5) + (s[i + 1] && s[i + 1].slice(0, 4) === m.slice(0, 4) ? '' : '/' + m.slice(0, 4))); return s.length > 3 ? `${s.length} tháng` : out.join(', '); };
return {html, mount, names, months, matches, toggle};
})();
