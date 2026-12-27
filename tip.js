// Shared "ⓘ" tip: a small info button that opens a floating note on hover / focus / tap.
// Use for explanations that are useful but too long to sit on the page all the time.
//   tipI('Short sentence, <b>HTML allowed</b>')  ->  HTML string for the button; drop it next to a title/label.
// One floating box is reused (position:fixed), so cards with overflow:hidden never clip it.
(function(){
  if (window.tipI) return;
  var css = '.tipi{position:relative;display:inline-block;margin-left:2px;vertical-align:super;font:600 10px/1 system-ui,sans-serif;color:var(--muted,#6b7a90);cursor:help;opacity:.5;outline:none;user-select:none;text-transform:none;letter-spacing:0;transition:opacity .15s,color .15s}'
    + '.tipi::after{content:"";position:absolute;inset:-8px -6px}'
    + ':is(.card,section,.al-gh,th,label,h3,h4):hover .tipi{opacity:.8}'
    + '.tipi:hover,.tipi:focus-visible,.tipi.on{opacity:1;color:var(--navy,#002859)}'
    + '.tipi:focus-visible{outline:2px solid rgba(0,40,89,.35);outline-offset:2px;border-radius:3px}'
    + '.tipi>.tipi-b{display:none}'
    + '#tipiPop{position:fixed;z-index:9999;display:none;max-width:min(360px,calc(100vw - 24px));padding:9px 12px;background:#fff;color:var(--ink,#1b2a41);border:1px solid var(--line,#dfe6ef);border-radius:10px;box-shadow:0 8px 24px rgba(0,40,89,.16);font-size:12px;line-height:1.5;font-family:inherit;font-weight:400;text-transform:none;letter-spacing:0;white-space:normal;text-align:left;pointer-events:none}'
    + '#tipiPop b{color:var(--navy,#002859)}'
    + '[data-theme=dark] .tipi:hover,[data-theme=dark] .tipi.on{color:#dbe6f3}'
    + '[data-theme=dark] #tipiPop,.dark #tipiPop{background:#14202f;color:#dbe6f3;border-color:#2a3a50}'
    + '[data-theme=dark] #tipiPop b,.dark #tipiPop b{color:#fff}';
  var st = document.createElement('style'); st.textContent = css; (document.head || document.documentElement).appendChild(st);
  window.tipI = function(html){
    return '<span class="tipi" tabindex="0" role="button" aria-label="Giải thích">i<span class="tipi-b">' + html + '</span></span>';
  };
  var pop, cur;
  function box(){ if(!pop){ pop = document.createElement('div'); pop.id = 'tipiPop'; pop.setAttribute('role', 'tooltip'); document.body.appendChild(pop); } return pop; }
  function show(el){
    var b = el.querySelector('.tipi-b'); if(!b) return;
    var p = box(); p.innerHTML = b.innerHTML; p.style.display = 'block'; cur = el; el.classList.add('on');
    var r = el.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
    var x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    var y = r.bottom + 8; if (y + h > window.innerHeight - 8) y = Math.max(8, r.top - h - 8);
    p.style.left = x + 'px'; p.style.top = y + 'px';
  }
  function hide(){ if(pop) pop.style.display = 'none'; if(cur){ cur.classList.remove('on'); cur = null; } }
  function tgt(e){ return e.target && e.target.closest ? e.target.closest('.tipi') : null; }
  document.addEventListener('mouseover', function(e){ var t = tgt(e); if(t && t !== cur) show(t); });
  document.addEventListener('mouseout', function(e){ var t = tgt(e); if(t && !t.contains(e.relatedTarget)) hide(); });
  document.addEventListener('focusin', function(e){ var t = tgt(e); if(t) show(t); });
  document.addEventListener('focusout', function(e){ if(tgt(e)) hide(); });
  document.addEventListener('click', function(e){ var t = tgt(e); if(t){ e.preventDefault(); e.stopPropagation(); cur === t ? hide() : show(t); } else hide(); }, true);
  window.addEventListener('scroll', hide, true);
})();
