// "Hỏi AI" chat box for every portal page (home, team, Knowledge Hub and the dashboard pages).
//
// - A "Hỏi AI" button bottom right opens the chat. The panel can be enlarged to the whole screen
//   (⤢, with the history list beside the chat) and hidden (—, or Esc); open / full screen and the
//   current chat carry over to the next page.
// - Every question and answer is stored (chat_sessions / chat_messages, edge function ai-chat):
//   "Lịch sử" lists your own chats or the whole team's, with a search over all questions and answers.
//   Your own chats can be renamed or deleted; other people's are read-only.
// Needs: auth.js (TT_AUTH, after login), supabase_schema_v3.sql + supabase_chat.sql.
(function(){
  if(window.TT_AIC || window.self !== window.top) return;   // once per page, not inside a handbook frame
  window.TT_AIC = true;
  const KEY = 'tt-aic';
  const st = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch(e){ return {}; } })();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({mode: st.mode, sid: st.sid, hist: st.hist})); } catch(e){} };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const SUGGEST = ['Tháng 9 năm ngoái Dumbbell Neoprene bán được bao nhiêu units?', 'Chỉ số nào đang có vấn đề cho Standard Dumbbells tuần này?', 'ACOS tháng này của team so với ngưỡng hòa vốn Vendor trong Advertising handbook thế nào?',
    'Top 5 SKU giảm GMV mạnh nhất 7 ngày qua so với 7 ngày trước', 'SKU nào sắp hết hàng trong 2 tuần tới?',
    'Nên chạy deal hay tăng ads cho Tricep Ropes?', 'Born to Run tính retention fee thế nào?'];

  const css = document.createElement('style');
  css.textContent = `
.aic[hidden],.aic [hidden],.aic-bg[hidden]{display:none!important}
.aic-fab{position:fixed;right:20px;bottom:calc(20px + env(safe-area-inset-bottom,0px));z-index:900;background:var(--navy,#002859);color:#fff;border:0;border-radius:999px;padding:12px 18px;font:700 13px/1 var(--f,"Segoe UI",Roboto,Arial,sans-serif);box-shadow:0 10px 26px rgba(0,40,89,.35);cursor:pointer;display:flex;gap:8px;align-items:center}
.aic-fab .dot{width:9px;height:9px;border-radius:50%;background:var(--orange,#FF7000);box-shadow:0 0 0 3px rgba(255,112,0,.25)}
.aic-fab:hover{filter:brightness(1.12)}
.aic{position:fixed;right:20px;bottom:calc(76px + env(safe-area-inset-bottom,0px));z-index:901;width:420px;max-width:calc(100vw - 32px);height:620px;max-height:calc(100vh - 110px);background:var(--surface,#fff);color:var(--ink,#152238);border:1px solid var(--line,#E3E7ED);border-radius:16px;box-shadow:0 18px 48px rgba(0,40,89,.28);display:flex;flex-direction:column;overflow:hidden;font:13px/1.5 var(--f,"Segoe UI",Roboto,Arial,sans-serif)}
.aic.full{inset:16px;width:auto;height:auto;max-width:none;max-height:none;right:16px;bottom:16px}
.aic-bg{position:fixed;inset:0;z-index:900;background:rgba(5,15,30,.45)}
.aic-h{background:var(--navy,#002859);color:#fff;padding:9px 10px 9px 14px;display:flex;align-items:center;gap:6px;flex:none}
.aic-h .t{font-weight:800;font-size:13.5px;white-space:nowrap}
.aic-h .who{font-size:11px;color:#B9C6D6;margin-right:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;padding-left:6px}
.aic-h button{border:0;background:rgba(255,255,255,.14);color:#fff;border-radius:8px;height:28px;min-width:30px;padding:0 8px;cursor:pointer;font-weight:600;font-size:12px;font-family:inherit;display:inline-flex;align-items:center;justify-content:center;gap:4px}
.aic-h button:hover{background:rgba(255,255,255,.26)}
.aic-h button.on{background:var(--orange,#FF7000)}
.aic-main{flex:1;display:flex;min-height:0}
.aic-side{width:300px;flex:none;border-right:1px solid var(--line,#E3E7ED);display:flex;flex-direction:column;min-height:0;background:var(--surface-2,#F8F9FB)}
.aic:not(.full) .aic-side{width:auto;flex:1;border-right:0}
.aic:not(.full).hist .aic-chat{display:none}
.aic:not(.full):not(.hist) .aic-side{display:none}
.aic-tabs{display:flex;gap:4px;padding:10px 10px 6px}
.aic-tabs button{flex:1;border:1px solid var(--line,#E3E7ED);background:var(--surface,#fff);color:var(--ink,#152238);border-radius:8px;padding:6px;font-weight:600;font-size:12px;font-family:inherit;cursor:pointer}
.aic-tabs button.on{background:var(--navy,#002859);border-color:var(--navy,#002859);color:#fff}
.aic-q{margin:0 10px 8px;border:1px solid var(--line,#E3E7ED);border-radius:8px;padding:7px 10px;font-size:12.5px;font-family:inherit;background:var(--surface,#fff);color:var(--ink,#152238)}
.aic-list{flex:1;overflow:auto;padding:0 6px 10px}
.aic-it{display:block;width:100%;text-align:left;border:0;background:none;color:inherit;border-radius:9px;padding:8px 9px;cursor:pointer;font-family:inherit;position:relative}
.aic-it:hover{background:var(--surface,#fff)}
.aic-it.on{background:var(--orange-soft,#FFF1E6)}
.aic-it b{display:block;font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:44px}
.aic-it small{display:block;color:var(--muted,#5F6B7C);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aic-it .snip{color:var(--muted,#5F6B7C);font-size:11px;margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.aic-it .snip mark{background:#FFE2C2;color:inherit;border-radius:3px}
.aic-it .acts{position:absolute;right:6px;top:7px;display:none;gap:2px}
.aic-it:hover .acts{display:flex}
.aic-it .acts span{width:22px;height:22px;border-radius:6px;display:grid;place-items:center;font-size:12px;color:var(--muted,#5F6B7C)}
.aic-it .acts span:hover{background:var(--line,#E3E7ED);color:var(--ink,#152238)}
.aic-day{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--faint,#8C96A4);padding:10px 9px 3px}
.aic-empty{color:var(--muted,#5F6B7C);font-size:12px;padding:14px 10px}
.aic-chat{flex:1;display:flex;flex-direction:column;min-width:0;min-height:0}
.aic-ro{background:var(--warn-bg,#FBF1DA);color:var(--warn,#A16700);font-size:11.5px;padding:6px 12px;display:flex;gap:8px;align-items:center}
.aic-ro button{margin-left:auto;border:0;background:var(--navy,#002859);color:#fff;border-radius:6px;padding:4px 9px;font-weight:600;font-size:11.5px;font-family:inherit;cursor:pointer}
.aic-body{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:10px;background:var(--bg,#F4F6F9)}
.aic.full .aic-body{padding:20px max(20px,calc((100% - 860px)/2))}
.aic-m{max-width:88%;padding:8px 12px;border-radius:12px;font-size:12.8px;line-height:1.55;word-wrap:break-word}
.aic-m.user{align-self:flex-end;background:var(--orange,#FF7000);color:#fff;border-bottom-right-radius:4px;white-space:pre-wrap}
.aic-m.ai{align-self:flex-start;background:var(--surface,#fff);border:1px solid var(--line,#E3E7ED);border-bottom-left-radius:4px}
.aic-m.ai table{border-collapse:collapse;margin:6px 0;font-size:11.5px}
.aic-m.ai th,.aic-m.ai td{border:1px solid var(--line,#E3E7ED);padding:3px 7px;white-space:nowrap;text-align:left;position:static;background:none;color:inherit;text-transform:none;letter-spacing:0;font-size:11.5px}
.aic-m.ai th{background:var(--surface-2,#F1F3F6);font-weight:700}
.aic-m.ai a{color:var(--navy,#002859);font-weight:700;text-decoration:underline}
:root[data-theme="dark"] .aic-m.ai a{color:#8DB8F0}
.aic-m.ai ul{margin:4px 0;padding-left:18px}
.aic-m.ai code{background:var(--surface-2,#F1F3F6);border-radius:4px;padding:0 4px;font-size:11px}
.aic-m details{margin-top:6px;font-size:11px;color:var(--muted,#5F6B7C)}
.aic-m details pre{white-space:pre-wrap;background:var(--surface-2,#F6F7F8);border-radius:6px;padding:6px;font-size:10.5px;max-height:160px;overflow:auto}
.aic-m .tm{display:block;font-size:10px;opacity:.65;margin-top:3px}
.aic-kb{display:flex;flex-wrap:wrap;gap:4px 6px;align-items:center;margin-top:8px;font-size:11px;color:var(--muted,#5F6B7C)}
.aic-kb span{font-weight:700}
.aic-kb a{background:var(--surface-2,#F6F7F8);border:1px solid var(--line,#E3E6EA);border-radius:999px;padding:2px 8px;text-decoration:none;color:inherit;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aic-kb a:hover{border-color:currentColor}
.aic-typing{align-self:flex-start;color:var(--muted,#5F6B7C);font-size:12px;font-style:italic}
.aic-sug{display:flex;flex-wrap:wrap;gap:6px}
.aic-sug button{border:1px solid var(--line,#E3E7ED);background:var(--surface,#fff);color:var(--ink,#152238);border-radius:999px;padding:5px 11px;font-size:11.8px;font-family:inherit;cursor:pointer;text-align:left}
.aic-sug button:hover{border-color:var(--orange,#FF7000)}
.aic-in{display:flex;gap:8px;padding:10px;border-top:1px solid var(--line,#E3E7ED);background:var(--surface,#fff);flex:none}
.aic.full .aic-in{padding:12px max(20px,calc((100% - 860px)/2))}
.aic-in textarea{flex:1;resize:none;height:46px;border:1px solid var(--line,#E3E7ED);border-radius:10px;padding:8px 10px;font-size:12.8px;line-height:1.4;font-family:inherit;background:var(--surface,#fff);color:var(--ink,#152238)}
.aic-in textarea:focus{outline:2px solid rgba(255,112,0,.35);border-color:var(--orange,#FF7000)}
.aic-in button{border:0;background:var(--orange,#FF7000);color:#fff;border-radius:10px;padding:0 16px;font-weight:700;font-size:13px;font-family:inherit;cursor:pointer}
.aic-in button:disabled{opacity:.5;cursor:default}
@media (max-width:700px){
  .aic,.aic.full{inset:0;width:auto;height:auto;max-width:none;max-height:none;border-radius:0;border:0}
  .aic.full .aic-side{display:none}
  .aic.full.hist .aic-side{display:flex;flex:1;width:auto;border-right:0}
  .aic.full.hist .aic-chat{display:none}
  .aic-h [data-full]{display:none}
}
@media print{.aic,.aic-fab,.aic-bg{display:none!important}}`;
  document.head.appendChild(css);

  // ---------------------------------------------------------------- markdown (same rules as the old chat box)
  function md(text){
    const lines = String(text || '').split('\n'); const out = []; let i = 0;
    const link = (label, url) => /^(https?:\/\/|[\w-]+\.html([?#][\w=&%.-]*)?$)/.test(url) ? `<a href="${url}" ${/^https?:/.test(url) ? 'target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>` : label;
    const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => link(label, url.replace(/&amp;/g, '&')));
    while(i < lines.length){
      const l = lines[i];
      if(/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|[\s:\-|]+\|\s*$/.test(lines[i + 1])){
        const row = s => s.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
        const head = row(l); i += 2; const body = [];
        while(i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) body.push(row(lines[i++]));
        out.push(`<div style="overflow-x:auto"><table><thead><tr>${head.map(h => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }
      if(/^\s*[-*•]\s+/.test(l)){ const items = []; while(i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*•]\s+/, '')); out.push('<ul>' + items.map(t => `<li>${inline(t)}</li>`).join('') + '</ul>'); continue; }
      if(/^#{1,4}\s+/.test(l)){ out.push(`<div style="font-weight:800;margin-top:4px">${inline(l.replace(/^#{1,4}\s+/, ''))}</div>`); i++; continue; }
      out.push(l.trim() ? `<div>${inline(l)}</div>` : '<div style="height:6px"></div>'); i++;
    }
    return out.join('');
  }
  // kb = Knowledge Hub sections the answer cites (ai-chat returns them, chat_messages.kb_used keeps them)
  const kbHtml = kb => {
    const ok = (Array.isArray(kb) ? kb : []).filter(k => k && /^[\w-]+\.html([?#][\w=&%.-]*)?$/.test(k.page_url || ''));
    return ok.length ? `<div class="aic-kb"><span>📘 Knowledge Hub</span>${ok.map(k => `<a href="${k.page_url}">${esc(k.title || k.page_url)}</a>`).join('')}</div>` : '';
  };
  const aiHtml = (text, sql, kb) => md(text) + kbHtml(kb) + (sql && sql.length ? `<details><summary>SQL đã chạy (${sql.length})</summary>${sql.map(q => `<pre>${esc(q)}</pre>`).join('')}</details>` : '');
  const fdt = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('vi-VN', {hour:'2-digit', minute:'2-digit', day:'2-digit', month:'2-digit'}); };
  const dayLabel = iso => {
    const d = new Date(iso), t = new Date(); const k = x => x.toDateString();
    if(k(d) === k(t)) return 'Hôm nay';
    const y = new Date(t); y.setDate(t.getDate() - 1); if(k(d) === k(y)) return 'Hôm qua';
    if(t - d < 7 * 864e5) return '7 ngày qua';
    return 'Tháng ' + (d.getMonth() + 1) + '/' + d.getFullYear();
  };

  // ---------------------------------------------------------------- mount after login
  let sb, me, fab, panel, bg, busy = false;
  const myEmail = () => ((window.TT_AUTH && TT_AUTH.user && TT_AUTH.user.email) || '').toLowerCase();
  const myName = () => (TT_AUTH.profile && (TT_AUTH.profile.pic_name || TT_AUTH.profile.display_name)) || TT_AUTH.name || TT_AUTH.username;

  function mount(){
    fab = document.createElement('button'); fab.type = 'button'; fab.className = 'aic-fab'; fab.innerHTML = '<span class="dot"></span>Hỏi AI'; fab.setAttribute('aria-label', 'Mở chat Hỏi AI');
    bg = document.createElement('div'); bg.className = 'aic-bg'; bg.hidden = true;
    panel = document.createElement('section'); panel.className = 'aic'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Hỏi AI');
    panel.innerHTML = `<div class="aic-h"><span class="t">Hỏi AI</span><span class="who"></span>
        <button type="button" data-hist title="Lịch sử chat">☰ Lịch sử</button>
        <button type="button" data-new title="Chat mới">＋ Mới</button>
        <button type="button" data-full title="Phóng to toàn màn hình">⤢</button>
        <button type="button" data-hide title="Ẩn chat (Esc)">—</button></div>
      <div class="aic-main">
        <aside class="aic-side"><div class="aic-tabs"><button type="button" data-scope="me">Của tôi</button>${TT_AUTH.guest ? '' : '<button type="button" data-scope="team">Cả team</button>'}</div>
          <input class="aic-q" type="search" placeholder="Tìm trong câu hỏi & câu trả lời…"><div class="aic-list"></div></aside>
        <div class="aic-chat"><div class="aic-ro" hidden></div><div class="aic-body"></div>
          <div class="aic-in"><textarea placeholder="Hỏi số liệu hoặc xin tư vấn Amazon… (Enter để gửi, Shift+Enter xuống dòng)"></textarea><button type="button">Gửi</button></div></div>
      </div>`;
    document.body.append(bg, panel, fab);
    panel.querySelector('.who').textContent = myName();
    fab.onclick = () => setMode(st.mode && st.mode !== 'closed' ? 'closed' : 'open');
    bg.onclick = () => setMode('open');
    panel.querySelector('[data-hide]').onclick = () => setMode('closed');
    panel.querySelector('[data-full]').onclick = () => setMode(st.mode === 'full' ? 'open' : 'full');
    panel.querySelector('[data-new]').onclick = () => { st.sid = null; save(); panel.classList.remove('hist'); openChat(); };
    panel.querySelector('[data-hist]').onclick = () => { panel.classList.toggle('hist'); syncBtns(); if(panel.classList.contains('hist') || st.mode === 'full') loadList(); };
    panel.querySelectorAll('[data-scope]').forEach(b => b.onclick = () => { st.hist = b.dataset.scope; save(); loadList(); });
    let qt; panel.querySelector('.aic-q').oninput = () => { clearTimeout(qt); qt = setTimeout(loadList, 300); };
    const inp = panel.querySelector('.aic-in textarea');
    panel.querySelector('.aic-in button').onclick = send;
    inp.addEventListener('keydown', e => { if(e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); send(); } });
    document.addEventListener('keydown', e => {
      if(e.key !== 'Escape' || panel.hidden) return;
      if(document.activeElement && document.activeElement.closest('.aic') == null && st.mode !== 'full') return;
      setMode(st.mode === 'full' ? 'open' : 'closed');
    });
    setMode(st.mode || 'closed', true);
  }

  function syncBtns(){
    const full = st.mode === 'full';
    panel.querySelector('[data-full]').textContent = full ? '⤡' : '⤢';
    panel.querySelector('[data-full]').title = full ? 'Thu nhỏ' : 'Phóng to toàn màn hình';
    panel.querySelector('[data-hist]').classList.toggle('on', panel.classList.contains('hist'));
    panel.querySelector('[data-hist]').style.display = full && innerWidth > 700 ? 'none' : '';
  }
  let opened = false;
  function setMode(mode, first){
    st.mode = mode; save();
    panel.hidden = mode === 'closed';
    panel.classList.toggle('full', mode === 'full');
    bg.hidden = mode !== 'full';
    fab.style.display = mode === 'full' || (mode === 'open' && innerWidth <= 700) ? 'none' : '';
    document.documentElement.style.overflow = mode === 'full' ? 'hidden' : '';
    if(mode === 'full') panel.classList.remove('hist');
    syncBtns();
    if(mode === 'closed') return;
    if(!opened){ opened = true; openChat(); }
    if(mode === 'full') loadList();
    if(!first) setTimeout(() => panel.querySelector('.aic-in textarea').focus(), 50);
  }

  // ---------------------------------------------------------------- one chat
  let viewing = null;   // the session shown {id, user_email, user_name, ...}
  function addMsg(role, html, at){
    const body = panel.querySelector('.aic-body');
    const d = document.createElement('div'); d.className = 'aic-m ' + (role === 'user' ? 'user' : 'ai');
    if(role === 'user') d.textContent = html; else d.innerHTML = html;
    if(at){ const t = document.createElement('span'); t.className = 'tm'; t.textContent = fdt(at); d.appendChild(t); }
    body.appendChild(d); body.scrollTop = body.scrollHeight; return d;
  }
  function greet(){
    const body = panel.querySelector('.aic-body');
    addMsg('ai', md(`Chào **${myName()}**. Mình tra được dữ liệu sales (2023 → nay), target, tồn kho, incoming, BTR, weekly review, action tracker, market và Knowledge Hub. Ví dụ:`));
    const sug = document.createElement('div'); sug.className = 'aic-sug';
    sug.innerHTML = SUGGEST.map(q => `<button type="button">${esc(q)}</button>`).join(''); body.appendChild(sug);
    sug.querySelectorAll('button').forEach(b => b.onclick = () => { panel.querySelector('.aic-in textarea').value = b.textContent; send(); });
  }
  const isMine = s => !s || !s.user_email || s.user_email === myEmail();
  async function openChat(sid){
    const body = panel.querySelector('.aic-body'), ro = panel.querySelector('.aic-ro');
    body.innerHTML = ''; ro.hidden = true; viewing = null;
    const id = sid || st.sid;
    if(!id){ greet(); markActive(); setInput(true); return; }
    const [{data: s}, {data: msgs, error}] = await Promise.all([
      sb.from('chat_sessions').select('id, user_name, user_email, team, title, started_at').eq('id', id).maybeSingle(),
      sb.from('chat_messages').select('role, content, sql_used, kb_used, created_at').eq('session_id', id).order('id', {ascending: true})
        .then(r => r.error && /kb_used/.test(r.error.message)   // before supabase_kb.sql adds the column
          ? sb.from('chat_messages').select('role, content, sql_used, created_at').eq('session_id', id).order('id', {ascending: true}) : r),
    ]);
    if(!s){ if(!sid){ st.sid = null; save(); } greet(); setInput(true); return; }
    viewing = s;
    if(isMine(s)){ st.sid = s.id; save(); }
    else {
      ro.hidden = false;
      ro.innerHTML = `<span>Chat của <b>${esc(s.user_name || s.user_email)}</b> · chỉ xem</span><button type="button">＋ Hỏi tiếp trong chat mới</button>`;
      ro.querySelector('button').onclick = () => { st.sid = null; save(); openChat(); };
    }
    if(error) addMsg('ai', '<b>Không tải được chat:</b> ' + esc(error.message));
    (msgs || []).forEach(m => addMsg(m.role, m.role === 'user' ? m.content : aiHtml(m.content, m.sql_used, m.kb_used), m.created_at));
    if(!(msgs || []).length && isMine(s)) greet();
    setInput(isMine(s)); markActive();
  }
  function setInput(on){
    panel.querySelector('.aic-in').style.display = on ? '' : 'none';
  }
  async function send(){
    const inp = panel.querySelector('.aic-in textarea'), btn = panel.querySelector('.aic-in button');
    const msg = inp.value.trim(); if(!msg || busy) return;
    if(viewing && !isMine(viewing)) return;
    busy = true; btn.disabled = true;
    panel.querySelector('.aic-sug')?.remove();
    inp.value = ''; addMsg('user', msg, new Date().toISOString());
    const body = panel.querySelector('.aic-body');
    const t = document.createElement('div'); t.className = 'aic-typing'; t.textContent = 'AI đang tra dữ liệu…'; body.appendChild(t); body.scrollTop = body.scrollHeight;
    try {
      if(!st.sid){
        const {data, error} = await sb.from('chat_sessions').insert({user_name: myName(), team: TT_AUTH.guest ? 'Khách' : 'Team Cẩm Tú', user_email: myEmail()}).select('id, user_name, user_email, team, title, started_at').single();
        if(error) throw new Error('Không tạo được phiên chat: ' + error.message);
        st.sid = data.id; save(); viewing = data;
      }
      const {data, error} = await sb.functions.invoke('ai-chat', {body: {session_id: st.sid, message: msg}});
      if(error){ let m2 = error.message; try { const j = await error.context.json(); m2 = j.error || (j.code === 'WORKER_RESOURCE_LIMIT' ? 'Server hết thời gian xử lý (giới hạn 150 giây), câu hỏi cần quá nhiều bước truy vấn. Thử tách nhỏ câu hỏi.' : j.message) || m2; } catch(_){} throw new Error(m2); }
      if(data && data.error) throw new Error(data.error);
      t.remove(); addMsg('ai', aiHtml(data.answer, data.sql, data.kb), new Date().toISOString());
    } catch(e){
      t.remove(); addMsg('ai', `<b>Chưa trả lời được:</b> ${esc(e.message || e)}<div style="font-size:11px;color:var(--muted,#5F6B7C);margin-top:4px">Câu hỏi của bạn đã được lưu.</div>`);
    }
    busy = false; btn.disabled = false; inp.focus();
    if(st.mode === 'full' || panel.classList.contains('hist')) loadList();
  }

  // ---------------------------------------------------------------- history
  let listTok = 0;
  async function loadList(){
    const tok = ++listTok, scope = st.hist === 'team' && !TT_AUTH.guest ? 'team' : 'me';   // a guest reads only their own chats
    panel.querySelectorAll('[data-scope]').forEach(b => b.classList.toggle('on', b.dataset.scope === scope));
    const list = panel.querySelector('.aic-list'), q = panel.querySelector('.aic-q').value.trim();
    if(!list.children.length) list.innerHTML = '<div class="aic-empty">Đang tải…</div>';
    let snips = {}, ids = null;
    if(q){
      const pat = '%' + q.replace(/[%_\\]/g, m => '\\' + m) + '%';
      const [{data: hitM}, {data: hitS}] = await Promise.all([
        sb.from('chat_messages').select('session_id, content').ilike('content', pat).order('id', {ascending: false}).limit(300),
        sb.from('chat_sessions').select('id').ilike('title', pat).limit(100),
      ]);
      (hitM || []).forEach(m => { if(!snips[m.session_id]) snips[m.session_id] = m.content; });
      ids = [...new Set([...Object.keys(snips), ...(hitS || []).map(s => s.id)])];
      if(!ids.length){ if(tok === listTok) list.innerHTML = `<div class="aic-empty">Không tìm thấy “${esc(q)}”.</div>`; return; }
    }
    let qry = sb.from('chat_sessions').select('id, user_name, user_email, team, title, started_at, last_at').order('last_at', {ascending: false, nullsFirst: false}).limit(ids ? 200 : 100);
    if(scope === 'me') qry = qry.eq('user_email', myEmail());
    if(ids) qry = qry.in('id', ids.slice(0, 200));
    const {data, error} = await qry;
    if(tok !== listTok) return;
    if(error){ list.innerHTML = `<div class="aic-empty">${/user_email|last_at|title/.test(error.message) ? 'Cần chạy supabase_chat.sql.' : esc(error.message)}</div>`; return; }
    const rows = (data || []).filter(s => s.title || snips[s.id]);
    if(!rows.length){ list.innerHTML = `<div class="aic-empty">${q ? `Không tìm thấy “${esc(q)}”${scope === 'me' ? ' trong chat của bạn.' + (TT_AUTH.guest ? '' : ' Thử tab Cả team.') : '.'}` : scope === 'me' ? 'Bạn chưa có chat nào.' : 'Chưa có chat nào.'}</div>`; return; }
    const hl = s => { const t = String(s).replace(/\*\*|`|^#+\s*/gm, '').replace(/\s+/g, ' '); const i = t.toLowerCase().indexOf(q.toLowerCase()); const part = i > 60 ? '…' + t.slice(i - 50) : t; return esc(part.slice(0, 220)).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`); };
    let lastDay = '';
    list.innerHTML = rows.map(s => {
      const day = dayLabel(s.last_at || s.started_at), head = day !== lastDay ? `<div class="aic-day">${day}</div>` : ''; lastDay = day;
      const mine = isMine(s);
      return head + `<button type="button" class="aic-it" data-id="${s.id}"><b>${esc(s.title || '(chưa có câu hỏi)')}</b>
        <small>${scope === 'team' || !mine ? esc(s.user_name || s.user_email || '') + ' · ' : ''}${fdt(s.last_at || s.started_at)}</small>
        ${q && snips[s.id] ? `<div class="snip">${hl(snips[s.id])}</div>` : ''}
        ${mine && s.user_email ? '<span class="acts"><span data-ren title="Đổi tên">✎</span><span data-del title="Xóa chat">🗑</span></span>' : ''}</button>`;
    }).join('');
    list.querySelectorAll('.aic-it').forEach(b => b.onclick = async e => {
      const id = b.dataset.id;
      if(e.target.closest('[data-ren]')){
        const cur = rows.find(r => r.id === id); const t = prompt('Tên chat', cur && cur.title || ''); if(t == null || !t.trim()) return;
        const {error} = await sb.from('chat_sessions').update({title: t.trim().slice(0, 120)}).eq('id', id); if(error) alert(error.message); loadList(); return;
      }
      if(e.target.closest('[data-del]')){
        if(!confirm('Xóa chat này và toàn bộ tin nhắn trong đó?')) return;
        const {error} = await sb.from('chat_sessions').delete().eq('id', id); if(error){ alert(error.message); return; }
        if(st.sid === id){ st.sid = null; save(); openChat(); } loadList(); return;
      }
      if(st.mode !== 'full') panel.classList.remove('hist');
      syncBtns(); openChat(id);
    });
    markActive();
  }
  function markActive(){
    const cur = viewing ? viewing.id : st.sid;
    panel.querySelectorAll('.aic-it').forEach(b => b.classList.toggle('on', b.dataset.id === cur));
  }

  // start once the page has logged in (auth.js fills TT_AUTH, TT_AUTH.ready once member / guest is known).
  // Guest accounts chat too: they see only their own chats, with their own daily limit (supabase_guest.sql).
  (function wait(){
    if(window.TT_AUTH && TT_AUTH.ready && TT_AUTH.user && TT_AUTH.sb && !document.getElementById('tt-login')){ sb = TT_AUTH.sb; mount(); }
    else setTimeout(wait, 400);
  })();
})();
