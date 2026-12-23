// "Thiếu ASIN?": a PIC adds competitor ASINs missing from a Market product line, for price tracking only.
// Used by the Home deal table (home.js) and the Market Daily view's Deals alert (market.js).
// RPC market_track_asins (supabase_market_price_track.sql): the ASINs go into market_asins as competitors with
// fetch_mode 'lite', so Keepa reads their price, image, title, brand, bought last month, BSR, coupon and deals
// (no Buy Box / rating history), and is asked to fetch them right away.
//   ttTrackAsins({lines:['Ab Roller', …], line:'Ab Roller', sb, onDone(result, line)})
//   ttCanTrackAsins()  true for a pic, leader or manager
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
      '.atk-upd.old,.atk-upd.old b{color:var(--warn,var(--amber))}'
    ].join('\n');
    document.head.appendChild(s);
  }
  window.ttAsinPlus = PLUS;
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
})();
