// "Thiếu ASIN?": a PIC adds competitor ASINs missing from a Market product line, for price tracking only.
// Used by the Home deal table (home.js) and the Market Daily view's Deals alert (market.js).
// RPC market_track_asins (supabase_market_price_track.sql): the ASINs go into market_asins as competitors with
// fetch_mode 'lite', so Keepa reads their price, image, title, brand, bought last month, BSR, coupon and deals
// (no Buy Box / rating history), and is asked to fetch them right away.
//   ttTrackAsins({lines:['Ab Roller', …], line:'Ab Roller', sb, onDone(result, line)})
//   ttCanTrackAsins()  true for a pic, leader or manager (also who may remove a competitor: ttRemoveAsins below)
(function(){
  'use strict';
  var RX = /^B0[A-Z0-9]{8}$/;
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]; }); }
  // ASINs separated by commas, spaces, semicolons or new lines; an Amazon link gives its ASIN (…/dp/B0XXXXXXXX…)
  function parse(text){
    var ok = [], bad = [];
    String(text || '').split(/[\s,;]+/).forEach(function(tok){
      if(!tok) return;
      var t = tok.toUpperCase(), m = RX.test(t) ? [t, t] : t.match(/(?:^|[^A-Z0-9])(B0[A-Z0-9]{8})(?![A-Z0-9])/);
      if(m){ if(ok.indexOf(m[1]) < 0) ok.push(m[1]); } else if(bad.indexOf(tok) < 0) bad.push(tok);
    });
    return {ok:ok, bad:bad};
  }
  // Colours come from the page's own tokens: Home (portal.css: --surface, --good, --crit…, light and dark) and the
  // dashboard pages (dashboard.css: --card, --green, --red…). Buttons are the page's .btn (primary: .pri on Home,
  // .primary on the dashboard pages).
  function plus(px){ return '<svg width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'; }
  var PLUS = plus(12);
  function css(){
    if(document.getElementById('atkCss')) return;
    var s = document.createElement('style'); s.id = 'atkCss';
    s.textContent = [
      '.atk{--atk-bg:var(--surface,var(--card,#fff));--atk-good:var(--good,var(--green));--atk-good-bg:var(--good-bg,var(--green-bg));--atk-crit:var(--crit,var(--red));--atk-crit-bg:var(--crit-bg,var(--red-bg));',
      '  position:fixed;inset:0;z-index:300;background:rgba(0,20,50,.38);display:grid;place-items:center;padding:16px}',
      '.atk-box{background:var(--atk-bg);color:var(--ink);border:1px solid var(--line);border-radius:var(--r,14px);box-shadow:0 18px 48px rgba(0,40,89,.22);',
      '  padding:20px 22px 18px;width:min(480px,100%);display:grid;gap:12px;font-size:13px;line-height:1.5}',
      '.atk-hd{display:flex;align-items:center;gap:10px}',
      '.atk-hd i{flex:none;width:32px;height:32px;border-radius:10px;display:grid;place-items:center;background:var(--orange-soft,#FFF1E6);color:var(--orange-ink,var(--orange))}',
      '.atk-hd h3{margin:0;font-size:15px;font-weight:700;color:var(--navy)}',
      ':root[data-theme="dark"] .atk-hd h3{color:var(--ink)}',
      '.atk-box p{margin:0;color:var(--muted);font-size:12.5px}',
      '.atk-box p b{color:var(--ink);font-weight:600}',
      '.atk-f{display:grid;gap:5px}',
      '.atk-f>span{font-size:11px;font-weight:700;letter-spacing:.4px;text-transform:uppercase;color:var(--muted)}',
      '.atk-box select,.atk-box textarea{width:100%;border:1px solid var(--line);border-radius:9px;padding:8px 10px;font:inherit;color:var(--ink);background:var(--surface-2,var(--atk-bg))}',
      '.atk-box textarea{min-height:92px;resize:vertical;font-family:ui-monospace,Consolas,monospace;font-size:12.5px;letter-spacing:.2px}',
      '.atk-box select:focus-visible,.atk-box textarea:focus-visible{outline:2px solid var(--orange);outline-offset:0;border-color:transparent}',
      '.atk-pv{font-size:12px;color:var(--muted);min-height:18px}',
      '.atk-pv b{color:var(--ink)}.atk-pv .bad{color:var(--atk-crit)}',
      '.atk-msg:empty{display:none}',
      '.atk-msg{white-space:pre-line;font-size:12.5px;border-radius:9px;padding:8px 11px;background:var(--surface-2,var(--bg));color:var(--muted)}',
      '.atk-msg.ok{background:var(--atk-good-bg);color:var(--atk-good)}.atk-msg.bad{background:var(--atk-crit-bg);color:var(--atk-crit);font-weight:700}',
      '.atk-act{display:flex;justify-content:flex-end;gap:8px;padding-top:2px}',
      '.atk-act .btn:disabled{opacity:.5;cursor:default}',
      '.atk-box{animation:atkIn .16s ease-out}',
      '@keyframes atkIn{from{opacity:0;transform:translateY(6px) scale(.985)}}',
      '@media (prefers-reduced-motion:reduce){.atk-box{animation:none}}',
      '@media (max-width:600px){.atk-box textarea,.atk-box select{font-size:16px}}',
      // the link-like trigger under a product line (Home deal table)
      '.atk-btn{display:inline-flex;align-items:center;gap:4px;min-height:24px;margin-left:-6px;padding:2px 6px;border:0;border-radius:6px;background:transparent;',
      '  font:inherit;font-size:11.5px;font-weight:600;color:var(--muted);cursor:pointer;white-space:nowrap}',
      '.atk-btn:hover{color:var(--orange-ink,var(--orange));background:var(--orange-soft,#FFF1E6)}',
      '.atk-btn:focus-visible{outline:2px solid var(--orange);outline-offset:1px}',
      // the "Keepa cập nhật lần cuối" note
      '.atk-upd{color:var(--muted);font-size:12px;white-space:nowrap}.atk-upd b{color:var(--ink);font-weight:600;font-variant-numeric:tabular-nums}',
      '.atk-upd.old,.atk-upd.old b{color:var(--warn,var(--amber))}',
      // "Sai đối thủ?" (ttRemoveAsins): the same box, a checklist of the line's ASINs, red header icon and red confirm button
      '.atk-hd i.del{background:var(--atk-crit-bg);color:var(--atk-crit)}',
      '.atk-hd small{display:block;font-size:12px;font-weight:600;color:var(--muted)}',
      '.atk-ls{display:grid;max-height:min(320px,42vh);overflow-y:auto;overscroll-behavior:contain;border:1px solid var(--line);border-radius:10px}',
      '.atk-it{display:flex;gap:10px;align-items:center;padding:7px 10px;cursor:pointer;border-top:1px solid var(--line)}',
      '.atk-it:first-child{border-top:0}',
      '.atk-it:hover{background:var(--surface-2,var(--bg))}',
      '.atk-it:has(input:checked){background:var(--atk-crit-bg)}',
      '.atk-it input{flex:none;width:16px;height:16px;margin:0;accent-color:var(--atk-crit);cursor:pointer}',
      '.atk-it img,.atk-it .nb{flex:none;width:36px;height:36px;border-radius:6px;object-fit:contain;background:#fff;border:1px solid var(--line)}',
      '.atk-it .nb{display:grid;place-items:center;font-size:9px;line-height:1.1;color:var(--muted);text-align:center}',
      '.atk-it>div{min-width:0;flex:1;display:grid;gap:1px}',
      '.atk-it .br{font-size:12px;font-weight:700;color:var(--ink);font-variant-numeric:tabular-nums}',
      '.atk-it .br em{font-style:normal;font-size:11px;font-weight:800;color:var(--warn,var(--amber));margin-left:6px}',
      '.atk-it .tt{font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.atk-sel{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--muted)}',
      '.atk-sel button{border:0;background:none;padding:2px 0;font:inherit;font-weight:600;color:var(--muted);cursor:pointer;text-decoration:underline;text-underline-offset:2px}',
      '.atk-sel button:hover{color:var(--ink)}',
      '.atk-ul{margin:0;padding-left:18px;display:grid;gap:4px;color:var(--muted);font-size:12.5px}',
      '.atk-ul b{color:var(--ink);font-weight:600}',
      '.atk-act .btn.atk-del{background:var(--atk-crit);border-color:var(--atk-crit);color:#fff}',
      '.atk-act .btn.atk-del:hover:not(:disabled){filter:brightness(.92)}',
      '.atk-act .btn:focus-visible{outline:2px solid var(--orange);outline-offset:2px}',
      '.atk-act .btn.atk-del:focus-visible{outline-color:var(--atk-crit)}',
      // the note after a removal (bottom centre, gone after 4 s)
      '.atk-toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:310;max-width:min(520px,calc(100% - 32px));padding:9px 14px;border-radius:10px;',
      '  background:var(--navy,#002859);color:#fff;font-size:12.5px;font-weight:600;box-shadow:0 10px 30px rgba(0,40,89,.25);animation:atkIn .16s ease-out}',
      '@media (prefers-reduced-motion:reduce){.atk-toast{animation:none}}'
    ].join('\n');
    document.head.appendChild(s);
  }
  window.ttAsinPlus = PLUS;
  // the trash icon of the Market tab's "Xóa" column (market.js), so the same action looks the same everywhere
  function trash(px){ return '<svg width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M5 6l1 14h12l1-14M10 10v6m4-6v6"/></svg>'; }
  // the "−" of the "Sai đối thủ?" link, the twin of the "+" of "Thiếu ASIN?"
  window.ttAsinMinus = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>';
  // "Keepa cập nhật lần cuối 14:32 23/12 · 12 phút trước": the latest fetch time given (ISO or ms), in the viewer's
  // local time. Past 4 hours (a price fetch is due every ~2 h) it is shown in the warning colour.
  window.ttLastUpdate = function(at){
    var t = typeof at === 'number' ? at : Date.parse(String(at || '').replace(' ', 'T'));
    if(!isFinite(t)) return '';
    var d = new Date(t), p2 = function(n){ return String(n).padStart(2, '0'); }, m = Math.max(0, Math.round((Date.now() - t) / 6e4));
    var ago = m < 1 ? 'vừa xong' : m < 60 ? m + ' phút trước' : m < 1440 ? Math.floor(m / 60) + ' giờ trước' : Math.floor(m / 1440) + ' ngày trước';
    return '<span class="atk-upd' + (m > 240 ? ' old' : '') + '" title="Lần Keepa kéo dữ liệu gần nhất của các ASIN đối thủ (giờ theo máy bạn)">'
      + 'Keepa cập nhật lần cuối <b>' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ' ' + p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '</b> · ' + ago + '</span>';
  };
  css();   // the "Thiếu ASIN?" buttons of the pages use .atk-btn
  window.ttCanTrackAsins = function(){
    var p = window.TT_AUTH && window.TT_AUTH.profile;
    return !!p && ['pic', 'leader', 'manager'].indexOf(p.role) >= 0;
  };
  window.ttTrackAsins = function(o){
    o = o || {};
    var sb = o.sb || (window.TT_AUTH && window.TT_AUTH.sb);
    var lines = (o.lines || []).filter(Boolean);
    if(!sb || !lines.length) return;
    css();
    var d = document.createElement('div'); d.className = 'atk';
    var HELP = 'Cách nhau bằng dấu phẩy, khoảng trắng hoặc xuống dòng. Dán link Amazon cũng được. Tối đa 30 ASIN.';
    d.innerHTML = '<form class="atk-box" role="dialog" aria-modal="true" aria-labelledby="atkH" aria-describedby="atkD">'
      + '<div class="atk-hd"><i>' + plus(16) + '</i><h3 id="atkH">Thêm ASIN đối thủ còn thiếu</h3></div>'
      + '<p id="atkD"><b>Chỉ theo dõi giá:</b> Keepa kéo giá, ảnh, brand, số bán/tháng, coupon và deal khoảng 2 giờ một lần (không lấy Buy Box, rating). Deal của ASIN mới hiện ở Deal đối thủ trang chủ và Deals alert tab Market.</p>'
      + '<label class="atk-f"><span>Product line</span><select name="line">' + lines.map(function(l){ return '<option' + (l === o.line ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('') + '</select></label>'
      + '<label class="atk-f"><span>ASIN</span><textarea name="asins" placeholder="B0XXXXXXXX, B0YYYYYYYY B0ZZZZZZZZ" spellcheck="false" autocomplete="off" aria-describedby="atkPv"></textarea></label>'
      + '<div class="atk-pv" id="atkPv" aria-live="polite">' + HELP + '</div>'
      + '<div class="atk-msg" role="status"></div>'
      + '<div class="atk-act"><button type="button" class="btn" data-x>Đóng</button><button type="submit" class="btn pri primary" disabled>Thêm &amp; theo dõi giá</button></div></form>';
    document.body.appendChild(d);
    var f = d.querySelector('form'), ta = f.elements.asins, pv = d.querySelector('.atk-pv'), msg = d.querySelector('.atk-msg'), go = f.querySelector('[type=submit]');
    var back = document.activeElement, busy = false;
    function close(){ d.remove(); if(back && back.focus) try { back.focus({preventScroll:true}); } catch(e){} }
    d.onclick = function(e){ if(e.target === d || e.target.closest('[data-x]')) close(); };
    d.onkeydown = function(e){ if(e.key === 'Escape') close(); };
    ta.oninput = function(){
      var r = parse(ta.value);
      go.disabled = busy || !r.ok.length || r.ok.length > 30;
      pv.innerHTML = !ta.value.trim() ? HELP
        : '<b>' + r.ok.length + ' ASIN</b>' + (r.ok.length ? ': ' + esc(r.ok.join(', ')) : '') + (r.ok.length > 30 ? ' <span class="bad">· quá 30 ASIN</span>' : '')
          + (r.bad.length ? ' <span class="bad">· không phải ASIN, bỏ qua: ' + esc(r.bad.join(', ')) + '</span>' : '');
    };
    ta.focus();
    f.onsubmit = async function(e){
      e.preventDefault();
      var r = parse(ta.value), line = f.elements.line.value;
      if(!r.ok.length || r.ok.length > 30 || busy) return;
      busy = true; go.disabled = true; msg.className = 'atk-msg'; msg.textContent = 'Đang lưu…'; go.textContent = 'Đang lưu…';
      try {
        var res = await sb.rpc('market_track_asins', {p_line:line, p_asins:r.ok});
        if(res.error) throw res.error;
        var x = res.data || {}, add = x.added || [], had = x.had || [], own = x.own || [];
        var parts = [];
        if(add.length) parts.push('Đã thêm ' + add.length + ' ASIN vào ' + line + ': ' + add.join(', ') + '. '
          + (x.fetch ? 'Keepa đang kéo dữ liệu, vài phút nữa tải lại trang để thấy giá và deal.'
            : x.soon ? 'Keepa sẽ kéo dữ liệu ở lượt hằng giờ lúc phút :05, vài phút sau đó tải lại trang để thấy giá và deal.'
            : 'Keepa sẽ kéo dữ liệu ở lượt kế tiếp (trong khoảng 1 giờ).'));
        if(had.length) parts.push('Đã có sẵn trong line: ' + had.join(', ') + '.');
        if(own.length) parts.push('ASIN của Yes4All, bỏ qua: ' + own.join(', ') + '.');
        msg.className = 'atk-msg ' + (add.length ? 'ok' : '');
        msg.textContent = parts.join('\n') || 'Không có ASIN nào để thêm.';
        if(add.length){ ta.value = ''; ta.oninput(); }
        if(o.onDone) try { o.onDone(x, line); } catch(err){ console.warn('ttTrackAsins onDone', err); }
      } catch(err){
        msg.className = 'atk-msg bad'; msg.textContent = 'Không thêm được ASIN: ' + (err.message || err);
      } finally { busy = false; go.innerHTML = 'Thêm &amp; theo dõi giá'; go.disabled = !parse(ta.value).ok.length; }
    };
  };
  function toast(text){
    var t = document.querySelector('.atk-toast');
    if(!t){ t = document.createElement('div'); t.className = 'atk-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = text; clearTimeout(t._h); t._h = setTimeout(function(){ t.remove(); }, 4000);
  }
  // "Sai đối thủ?": a product line picker and its ASINs as a checklist; the ticked ones go through RPC
  // market_remove_competitor (supabase_market_asin_removal.sql), the same action as the trash button of the Market
  // tab's ASIN table, one call per ASIN. Only that line loses them; "Thiếu ASIN?" adds one back.
  //   ttRemoveAsins({sb, groups:[{line, items:[{asin, brand, label, title, img}]}], line, note, onDone(line, removedAsins)})
  window.ttRemoveAsins = function(o){
    o = o || {};
    var sb = o.sb || (window.TT_AUTH && window.TT_AUTH.sb);
    var groups = (o.groups || []).filter(function(g){ return g && g.line && (g.items || []).length; });
    if(!sb || !groups.length || document.querySelector('.atk')) return;
    css();
    var cur = groups.filter(function(g){ return g.line === o.line; })[0] || groups[0];
    var d = document.createElement('div'); d.className = 'atk';
    var row = function(x){
      return '<label class="atk-it" data-asin="' + esc(x.asin) + '"><input type="checkbox" name="asin" value="' + esc(x.asin) + '">'
        + (x.img ? '<img src="' + esc(x.img) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<span class="nb">Chưa có ảnh</span>')
        + '<div><span class="br">' + esc(x.brand || 'Chưa rõ brand') + ' · ' + esc(x.asin) + (x.label ? '<em>' + esc(x.label) + '</em>' : '') + '</span>'
        + (x.title ? '<span class="tt" title="' + esc(x.title) + '">' + esc(x.title) + '</span>' : '') + '</div></label>';
    };
    d.innerHTML = '<form class="atk-box" role="dialog" aria-modal="true" aria-labelledby="atkH" aria-describedby="atkD">'
      + '<div class="atk-hd"><i class="del">' + trash(16) + '</i><h3 id="atkH">Bỏ ASIN không phải đối thủ</h3></div>'
      + '<label class="atk-f"><span>Product line</span><select name="line">' + groups.map(function(g){ return '<option value="' + esc(g.line) + '"' + (g === cur ? ' selected' : '') + '>' + esc(g.line) + ' (' + g.items.length + ' ASIN)</option>'; }).join('') + '</select></label>'
      + '<div class="atk-sel"><span>' + esc(o.note || 'Chọn ASIN cần bỏ khỏi product line này.') + '</span><button type="button" data-none hidden>Bỏ chọn</button></div>'
      + '<div class="atk-ls" role="group" aria-label="ASIN của product line"></div>'
      + '<ul class="atk-ul" id="atkD"><li>ASIN <b>không còn được tính cho <span class="atk-ln"></span></b> ở cả 2 tab Market (Daily · PIC view và Managerial view): bảng ASIN, số bán, thị phần và Deals alert.</li>'
      + '<li>Deal của ASIN biến khỏi <b>Deal đối thủ</b> ở trang chủ.</li>'
      + '<li>Xóa nhầm? Thêm lại bằng <b>Thiếu ASIN đối thủ?</b>.</li></ul>'
      + '<div class="atk-msg" role="status"></div>'
      + '<div class="atk-act"><button type="button" class="btn" data-x>Hủy</button><button type="submit" class="btn atk-del" disabled></button></div></form>';
    document.body.appendChild(d);
    var f = d.querySelector('form'), sel = f.elements.line, ls = d.querySelector('.atk-ls'), msg = d.querySelector('.atk-msg');
    var go = f.querySelector('[type=submit]'), none = f.querySelector('[data-none]');
    var back = document.activeElement, busy = false;
    var picked = function(){ return [].slice.call(f.querySelectorAll('input[name=asin]:checked')).map(function(i){ return i.value; }); };
    function sync(){
      var n = picked().length;
      go.disabled = busy || !n; none.hidden = !n; sel.disabled = busy;
      go.innerHTML = trash(14) + (busy ? 'Đang xóa…' : n ? 'Xóa ' + n + ' ASIN' : 'Chọn ASIN để xóa');
    }
    function draw(){
      ls.innerHTML = cur.items.map(row).join('');
      ls.setAttribute('aria-label', 'ASIN của ' + cur.line);
      d.querySelectorAll('.atk-ln').forEach(function(s){ s.textContent = cur.line; });
      msg.className = 'atk-msg'; msg.textContent = '';
      sync();
    }
    function close(){ if(busy) return; d.remove(); if(back && back.isConnected && back.focus) try { back.focus({preventScroll:true}); } catch(e){} }
    d.onclick = function(e){ if(e.target === d || e.target.closest('[data-x]')) close(); };
    d.onkeydown = function(e){
      if(e.key === 'Escape') return close();
      if(e.key !== 'Tab') return;   // keep the focus inside the dialog
      var fs = [].slice.call(f.querySelectorAll('select:not(:disabled),button:not(:disabled):not([hidden]),input:not(:disabled)')), first = fs[0], last = fs[fs.length - 1];
      if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    };
    f.onchange = function(e){
      if(e.target === sel){ cur = groups.filter(function(g){ return g.line === sel.value; })[0] || cur; draw(); }
      else sync();
    };
    none.onclick = function(){ f.querySelectorAll('input[name=asin]').forEach(function(i){ i.checked = false; }); sync(); };
    draw();
    (groups.length > 1 ? sel : f.querySelector('input[name=asin]') || sel).focus();   // nothing is removed until the red button
    f.onsubmit = async function(e){
      e.preventDefault();
      var list = picked(), line = cur.line; if(busy || !list.length) return;
      busy = true; sync(); msg.className = 'atk-msg'; msg.textContent = '';
      f.querySelectorAll('input[name=asin]').forEach(function(i){ i.disabled = true; });
      var ok = [], bad = [];
      for(var i = 0; i < list.length; i++){
        try {
          var res = await sb.rpc('market_remove_competitor', {p_line:line, p_asin:list[i]});
          if(res.error) throw res.error;
          ok.push(list[i]);
        } catch(err){ bad.push(list[i] + ': ' + (err.message || err)); }
      }
      busy = false;
      if(ok.length && o.onDone) try { o.onDone(line, ok); } catch(err){ console.warn('ttRemoveAsins onDone', err); }
      if(!bad.length){
        d.remove();
        toast('Đã xóa ' + (ok.length === 1 ? 'ASIN ' + ok[0] : ok.length + ' ASIN') + ' khỏi ' + line + '.');
        return;
      }
      cur.items = cur.items.filter(function(x){ return ok.indexOf(x.asin) < 0; });
      ok.forEach(function(a){ var r = f.querySelector('.atk-it[data-asin="' + a + '"]'); if(r) r.remove(); });
      f.querySelectorAll('input[name=asin]').forEach(function(i){ i.disabled = false; });
      msg.className = 'atk-msg bad';
      msg.textContent = (ok.length ? 'Đã xóa ' + ok.length + ' ASIN. ' : '') + 'Không xóa được:\n' + bad.join('\n');
      sync();
    };
  };
})();
