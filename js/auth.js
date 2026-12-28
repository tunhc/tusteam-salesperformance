// =====================================================================
// auth.js — team login (company email + password), remembered on this browser.
//
// Usage (after supabase-js is loaded and `sb` is created):
//     const user = await ttRequireLogin(sb);
//     if(!user) return;          // login screen is showing; stop booting
//
// Log in once: supabase-js keeps the session in this browser's localStorage
// (key sb-<project>-auth-token) and refreshes it by itself, so every page of
// the site (dashboard + portal, same origin) opens without asking again,
// until "Đăng xuất" or the browser data is cleared.
//
// Team accounts are created by the manager (LOGIN_SETUP.md). The only sign-up is
// the "Tạo tài khoản khách" tab: any valid email + own password, read-only access
// (Edge Function guest-signup, supabase_guest.sql).
// The real lock is in the database (supabase_auth.sql, supabase_guest.sql).
// =====================================================================
(function(){
  'use strict';
  // "thula" is sent to Supabase as "thula@<LOGIN_DOMAIN>". Must match
  // login_domain() in supabase_auth.sql. A full address typed with @ is used as is.
  const LOGIN_DOMAIN = 'yes4all.com';

  window.TT_AUTH = {user: null, username: '', name: '', profile: null, sb: null};

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
  const toEmail = u => { u = String(u || '').trim().toLowerCase(); return u.includes('@') ? u : u + '@' + LOGIN_DOMAIN; };
  const toUser = e => { e = String(e || '').toLowerCase(); return e.endsWith('@' + LOGIN_DOMAIN) ? e.slice(0, -LOGIN_DOMAIN.length - 1) : e; };

  function css(){
    if(document.getElementById('tt-auth-css')) return;
    const st = document.createElement('style'); st.id = 'tt-auth-css';
    st.textContent = `
.tt-login{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:20px;font-family:"Be Vietnam Pro","Segoe UI",Calibri,Roboto,Arial,sans-serif;
  background:radial-gradient(900px 420px at 85% -10%,rgba(255,112,0,.35),transparent 60%),linear-gradient(135deg,#001A3D,#002859 55%,#0B3E7A)}
.tt-login .box{width:min(400px,100%);background:#fff;border-radius:20px;padding:34px 32px 24px;box-shadow:0 30px 80px rgba(0,0,0,.35);color:#152238}
.tt-login .hd{text-align:center}
.tt-login h1{margin:16px 0 0;font-size:22px;font-weight:800;letter-spacing:-.3px}
.tt-login .hd p{margin:6px 0 0;color:#5F6B7C;font-size:13.5px;line-height:1.55}
.tt-login form{margin-top:22px;display:flex;flex-direction:column;gap:12px}
.tt-login label{font-size:11.5px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#5F6B7C;display:flex;flex-direction:column;gap:5px}
.tt-login input[type=text],.tt-login input[type=password]{font:inherit;font-size:14.5px;text-transform:none;letter-spacing:0;color:#152238;border:1px solid #C9D1DC;border-radius:10px;padding:11px 12px;outline:none}
.tt-login input:focus{border-color:#FF7000;box-shadow:0 0 0 3px #FFF1E6}
.tt-login .go{margin-top:6px;border:0;background:#FF7000;color:#fff;border-radius:11px;padding:12px 16px;font:inherit;font-weight:700;font-size:14.5px;cursor:pointer}
.tt-login .go:hover{background:#EB6600}
.tt-login .go:disabled{opacity:.6;cursor:wait}
.tt-login .err{background:#FBE8E8;color:#C53030;border-radius:10px;padding:10px 12px;font-size:12.8px}
.tt-login .foot{margin-top:18px;padding-top:12px;border-top:1px solid #E3E7ED;font-size:11.5px;color:#8C96A4;text-align:center}
.tt-login .tabs{margin-top:20px;display:grid;grid-template-columns:1fr 1fr;gap:4px;background:#EEF1F5;border-radius:11px;padding:4px}
.tt-login .tabs button{border:0;background:transparent;border-radius:8px;padding:8px 10px;font:inherit;font-size:13px;font-weight:700;color:#5F6B7C;cursor:pointer}
.tt-login .tabs button[aria-selected=true]{background:#fff;color:#152238;box-shadow:0 1px 3px rgba(0,40,89,.15)}
.tt-login .tabs + form{margin-top:16px}
.tt-login .note{font-size:12.3px;line-height:1.5;color:#5F6B7C;background:#F4F6F9;border-radius:10px;padding:9px 12px}
.tt-login input[type=email]{font:inherit;font-size:14.5px;text-transform:none;letter-spacing:0;color:#152238;border:1px solid #C9D1DC;border-radius:10px;padding:11px 12px;outline:none}
/* Yes4All star with glow + shine (same effect as the dashboard header) */
.tt-mark{position:relative;width:64px;height:64px;margin:0 auto;border-radius:17px;background:radial-gradient(circle at 50% 42%,#fff 0%,#fff 58%,#FFE9D6 100%);display:grid;place-items:center;overflow:hidden;
  box-shadow:0 0 0 1px rgba(255,255,255,.7),0 0 14px 2px rgba(255,140,40,.55),0 0 34px 6px rgba(255,112,0,.28);animation:ttLogoGlow 3.2s ease-in-out infinite}
.tt-mark img{width:46px;height:auto;display:block;position:relative;z-index:1;filter:drop-shadow(0 1px 1.5px rgba(0,40,89,.25))}
.tt-mark::after{content:'';position:absolute;top:-60%;left:-80%;width:45%;height:220%;transform:rotate(25deg);background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.95),rgba(255,255,255,0));z-index:2;animation:ttLogoShine 4.8s ease-in-out infinite}
@keyframes ttLogoGlow{0%,100%{box-shadow:0 0 0 1px rgba(255,255,255,.7),0 0 12px 2px rgba(255,140,40,.45),0 0 28px 4px rgba(255,112,0,.20)}50%{box-shadow:0 0 0 1px rgba(255,255,255,.9),0 0 20px 5px rgba(255,150,50,.75),0 0 46px 12px rgba(255,112,0,.38)}}
@keyframes ttLogoShine{0%,62%{left:-80%}82%,100%{left:140%}}
@media (prefers-reduced-motion:reduce){.tt-mark,.tt-mark::after{animation:none}}`;
    document.head.appendChild(st);
  }

  const tabs = cur => `<div class="tabs" role="tablist">
        <button type="button" role="tab" data-tab="member" aria-selected="${cur === 'member'}">Đăng nhập</button>
        <button type="button" role="tab" data-tab="guest" aria-selected="${cur === 'guest'}">Tạo tài khoản khách</button></div>`;
  const bindTabs = (sb, el) => el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () =>
    b.dataset.tab === 'guest' ? showGuestSignup(sb) : showLogin(sb));

  function showLogin(sb, error, username){
    css();
    let el = document.getElementById('tt-login');
    if(!el){ el = document.createElement('div'); el.id = 'tt-login'; el.className = 'tt-login'; document.body.appendChild(el); }
    el.innerHTML = `<div class="box" role="dialog" aria-labelledby="ttLoginH">
      <div class="hd"><div class="tt-mark"><img src="assets/logo.png" alt="Yes4All"></div>
        <h1 id="ttLoginH">TusTeam Portal</h1>
        <p>Đăng nhập một lần, trình duyệt này sẽ nhớ cho lần sau.</p></div>
      ${tabs('member')}
      <form id="ttForm" autocomplete="on">
        <label>Email / tên đăng nhập<input type="text" id="ttUser" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="VD: thula, thula@yes4all.com hoặc email khách" value="${esc(username || '')}" required></label>
        <label>Mật khẩu<input type="password" id="ttPass" name="password" autocomplete="current-password" required></label>
        ${error ? `<div class="err" role="alert">${error}</div>` : ''}
        <button class="go" type="submit" id="ttGo">Đăng nhập</button>
      </form>
      <div class="foot">Thành viên team chưa có tài khoản hoặc quên mật khẩu? Liên hệ quản lý team.</div></div>`;
    bindTabs(sb, el);
    const f = el.querySelector('#ttForm');
    (username ? el.querySelector('#ttPass') : el.querySelector('#ttUser')).focus();
    f.onsubmit = async e => {
      e.preventDefault();
      const u = el.querySelector('#ttUser').value.trim(), p = el.querySelector('#ttPass').value;
      const btn = el.querySelector('#ttGo'); btn.disabled = true; btn.textContent = 'Đang đăng nhập…';
      const {error: err} = await sb.auth.signInWithPassword({email: toEmail(u), password: p});
      if(err){
        const msg = /invalid login credentials/i.test(err.message) ? 'Sai tên đăng nhập hoặc mật khẩu.'
                  : /email not confirmed/i.test(err.message) ? 'Tài khoản chưa được kích hoạt. Liên hệ quản lý team.'
                  : 'Không đăng nhập được: ' + esc(err.message);
        showLogin(sb, msg, u); return;
      }
      location.reload();   // boot the page again (same URL and #tab), now with the session
    };
  }

  // Guest sign-up: any valid email + a password chosen here. Read-only access to every
  // dashboard (supabase_guest.sql); the account is made by the Edge Function guest-signup.
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;   // same rule as guest-signup and guest_accounts
  function showGuestSignup(sb, error, v){
    css(); v = v || {};
    let el = document.getElementById('tt-login');
    if(!el){ el = document.createElement('div'); el.id = 'tt-login'; el.className = 'tt-login'; document.body.appendChild(el); }
    el.innerHTML = `<div class="box" role="dialog" aria-labelledby="ttGuestH">
      <div class="hd"><div class="tt-mark"><img src="assets/logo.png" alt="Yes4All"></div>
        <h1 id="ttGuestH">TusTeam Portal</h1>
        <p>Tài khoản khách xem được mọi dashboard, không sửa được dữ liệu.</p></div>
      ${tabs('guest')}
      <form id="ttGForm" autocomplete="on" novalidate>
        <label>Email<input type="email" id="ttGMail" name="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="ban@congty.com" value="${esc(v.email || '')}" required></label>
        <label>Tên hiển thị<input type="text" id="ttGName" name="name" autocomplete="name" maxlength="80" placeholder="Không bắt buộc" value="${esc(v.name || '')}"></label>
        <label>Đặt mật khẩu<input type="password" id="ttGP1" autocomplete="new-password" minlength="8" placeholder="Ít nhất 8 ký tự" required></label>
        <label>Nhập lại mật khẩu<input type="password" id="ttGP2" autocomplete="new-password" minlength="8" required></label>
        ${error ? `<div class="err" role="alert">${error}</div>` : ''}
        <button class="go" type="submit" id="ttGGo">Tạo tài khoản và vào portal</button>
      </form>
      <div class="foot">Lần sau: đăng nhập ở tab Đăng nhập bằng email và mật khẩu này.</div></div>`;
    bindTabs(sb, el);
    el.querySelector(v.email ? '#ttGP1' : '#ttGMail').focus();
    el.querySelector('#ttGForm').onsubmit = async e => {
      e.preventDefault();
      const email = el.querySelector('#ttGMail').value.trim().toLowerCase(), name = el.querySelector('#ttGName').value.trim();
      const p1 = el.querySelector('#ttGP1').value, p2 = el.querySelector('#ttGP2').value, keep = {email, name};
      if(!EMAIL_RE.test(email)) return showGuestSignup(sb, 'Email không đúng định dạng (VD: ten@congty.com).', keep);
      if(p1.length < 8) return showGuestSignup(sb, 'Mật khẩu cần ít nhất 8 ký tự.', keep);
      if(p1 !== p2) return showGuestSignup(sb, 'Hai mật khẩu không khớp.', keep);
      const btn = el.querySelector('#ttGGo'); btn.disabled = true; btn.textContent = 'Đang tạo tài khoản…';
      const {error: fe} = await sb.functions.invoke('guest-signup', {body: {email, password: p1, name}});
      if(fe){
        let msg = fe.message;
        try{ const b = await fe.context.json(); if(b && b.error) msg = b.error; }catch(_){}
        return showGuestSignup(sb, esc(msg || 'Không tạo được tài khoản.'), keep);
      }
      const {error: le} = await sb.auth.signInWithPassword({email, password: p1});
      if(le) return showLogin(sb, 'Đã tạo tài khoản nhưng chưa đăng nhập được: ' + esc(le.message), email);
      location.reload();
    };
  }

  // First login with the default password: choose a new one before going on.
  function showFirstPassword(sb){
    css();
    let el = document.getElementById('tt-login');
    if(!el){ el = document.createElement('div'); el.id = 'tt-login'; el.className = 'tt-login'; document.body.appendChild(el); }
    el.innerHTML = `<div class="box" role="dialog" aria-labelledby="ttPwH">
      <div class="hd"><div class="tt-mark"><img src="assets/logo.png" alt="Yes4All"></div>
        <h1 id="ttPwH">Đặt mật khẩu của bạn</h1>
        <p>Đây là lần đăng nhập đầu tiên bằng mật khẩu mặc định. Hãy đặt mật khẩu riêng (ít nhất 8 ký tự).</p></div>
      <form id="ttPwForm" autocomplete="on">
        <label>Mật khẩu mới<input type="password" id="ttP1" autocomplete="new-password" minlength="8" required></label>
        <label>Nhập lại<input type="password" id="ttP2" autocomplete="new-password" minlength="8" required></label>
        <div id="ttPwErr"></div>
        <button class="go" type="submit" id="ttPwGo">Lưu và vào portal</button>
      </form>
      <div class="foot"><a href="#" id="ttPwOut" style="color:inherit">Đăng xuất</a></div></div>`;
    el.querySelector('#ttP1').focus();
    el.querySelector('#ttPwOut').onclick = async e => { e.preventDefault(); await sb.auth.signOut(); location.reload(); };
    el.querySelector('#ttPwForm').onsubmit = async e => {
      e.preventDefault();
      const a = el.querySelector('#ttP1').value, b = el.querySelector('#ttP2').value, m = el.querySelector('#ttPwErr');
      if(a !== b){ m.innerHTML = '<div class="err">Hai mật khẩu không khớp.</div>'; return; }
      const btn = el.querySelector('#ttPwGo'); btn.disabled = true;
      const {error} = await sb.auth.updateUser({password: a, data: {must_change_password: false}});
      if(error){ btn.disabled = false; m.innerHTML = `<div class="err">${esc(error.message)}</div>`; return; }
      location.reload();
    };
  }

  window.ttLogout = async function(){ const sb = TT_AUTH.sb; if(sb) await sb.auth.signOut(); location.reload(); };
  window.ttChangePassword = async function(newPass){
    const {error} = await TT_AUTH.sb.auth.updateUser({password: newPass});
    return error ? error.message : null;
  };

  // Who sees what (team_members.role): a "pic" account opens the home and the dashboard tabs on its own
  // products (pic_name = the 2-word name in skus.pic); "manager" / "leader" see the whole team.
  window.ttMyPic = () => { const p = TT_AUTH.profile; return p && p.role === 'pic' && p.pic_name ? p.pic_name : ''; };
  window.ttIsLead = () => { const p = TT_AUTH.profile; return !!p && (p.role === 'manager' || p.role === 'leader'); };
  // a guest account (guest_accounts, supabase_guest.sql): sees the whole team like a viewer, read only;
  // TT_AUTH.profile stays null (no team_members row)
  window.ttIsGuest = () => !!TT_AUTH.guest;

  // Photos of the team live in the private bucket team-avatars (supabase_team_avatars.sql). Markup carries
  // <img data-ph="nhu"> with no src; once signed in we get one batch of signed URLs (cached for the tab) and
  // fill every such img, also the ones rendered later (a MutationObserver). A photo that does not load is removed,
  // the initials underneath stay.
  const PH_IDS = ['nhu', 'nhi', 'thu', 'khang', 'qa', 'an'], PH_KEY = 'tt-photos', PH_TTL = 50 * 60 * 1000;
  function fillPhotos(root){
    const m = TT_AUTH.photos; if(!m) return;
    (root.querySelectorAll ? root.querySelectorAll('img[data-ph]:not([src])') : []).forEach(im => {
      const u = m[im.dataset.ph]; if(u){ im.onerror = () => im.remove(); im.src = u; }
    });
  }
  async function ttLoadPhotos(sb){
    try{
      let c = null; try{ c = JSON.parse(sessionStorage.getItem(PH_KEY) || 'null'); }catch(_){}
      if(c && c.exp > Date.now() && c.u === TT_AUTH.user.id) TT_AUTH.photos = c.m;
      else {
        const {data} = await sb.storage.from('team-avatars').createSignedUrls(PH_IDS.map(i => i + '.jpg'), 3600);
        const m = {}; (data || []).forEach(r => { if(r.signedUrl && !r.error) m[r.path.replace(/\.jpg$/, '')] = r.signedUrl; });
        TT_AUTH.photos = m;
        try{ sessionStorage.setItem(PH_KEY, JSON.stringify({exp: Date.now() + PH_TTL, u: TT_AUTH.user.id, m})); }catch(_){}
      }
      fillPhotos(document);
      // one cheap pass at most every 120 ms, so pages that re-render big tables / charts pay next to nothing
      let t = 0;
      new MutationObserver(() => { if(!t) t = setTimeout(() => { t = 0; fillPhotos(document); }, 120); })
        .observe(document.body, {childList: true, subtree: true});
    }catch(_){}
  }

  // ---------------- what others did on your deals (deal_notes() in supabase_deal_plan.sql) ----------------
  // For a PIC and for a leader or manager, on every page: the bell next to the light / dark button with the number of new things, which goes when the bell opens.
  // Read after the login, every 5 minutes while the page is looked at, and when the bell opens.
  const NOTES_AGAIN = 5 * 60 * 1000, BELL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/></svg>';
  let notes = null, notesAt = 0;
  function notesCss(){
    if(document.getElementById('tt-notes-css')) return;
    const st = document.createElement('style'); st.id = 'tt-notes-css';
    st.textContent = `.tt-nb{min-width:18px;padding:0 5px;border-radius:9px;background:#D92D20;color:#fff;font:700 11px/18px "Segoe UI",Roboto,Arial,sans-serif;text-align:center;box-sizing:border-box}
.tt-bell{position:relative;flex:none;align-self:center;margin-left:10px}.top .tt-bell{margin-left:0}.tt-bell>button{position:relative}
.tt-bell>button .tt-nb{position:absolute;top:-6px;right:-6px;box-shadow:0 0 0 2px var(--surface,var(--card,#fff))}
.tt-bell>button:focus-visible,.tt-notes a:focus-visible{outline:2px solid var(--orange,#FF7000);outline-offset:2px}
.tt-say{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.tt-notes{position:absolute;right:0;top:44px;z-index:80;width:min(380px,calc(100vw - 24px));max-height:min(70vh,520px);overflow:auto;background:var(--surface,var(--card,#fff));color:var(--ink);border:1px solid var(--line);border-radius:12px;box-shadow:0 16px 40px rgba(0,20,50,.18);padding:6px;font-size:13px;line-height:1.45;text-align:left}
@media (max-width:760px){.tt-notes{position:fixed;left:12px;right:12px;top:62px;width:auto}}.tt-notes[hidden]{display:none}.tt-notes h4{margin:0;padding:8px 10px;font-size:14px}.tt-notes p{margin:0;padding:6px 10px 12px;color:var(--muted)}
.tt-notes a{display:block;padding:9px 10px;border-radius:8px;border-top:1px solid var(--line);color:inherit;text-decoration:none;overflow-wrap:anywhere}.tt-notes a:hover{background:var(--surface-2,rgba(120,140,170,.14))}
.tt-notes a.new{border-left:3px solid #D92D20;border-top-left-radius:2px;border-bottom-left-radius:2px}.tt-notes a.new i{font-style:normal;font-weight:700;font-size:11px;color:#fff;background:#D92D20;border-radius:8px;padding:0 6px;margin-left:6px}
.tt-notes q{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin-top:2px}.tt-notes small{display:block;margin-top:2px;color:var(--muted)}`;
    document.head.appendChild(st);
  }
  const dm = d => d.slice(8, 10) + '/' + d.slice(5, 7), usd = v => '$' + (+v).toFixed(2);
  const MOVED = {sku: ['SKU'], type: ['loại'], start_date: ['ngày bắt đầu', dm], end_date: ['ngày kết thúc', dm], price: ['giá deal', usd], funding: ['funding', usd], ads_rate: ['%Ads', v => (v * 100).toFixed(1) + '%'], reason: ['lý do']};
  function noteHtml(n){
    const moved = n.action !== 'edit' ? '' : Object.keys(MOVED).filter(f => (n.old || {})[f] !== (n.new || {})[f]).map(f => { const [name, as] = MOVED[f], v = o => o[f] === null || o[f] === undefined ? 'trống' : as ? as(o[f]) : o[f]; return f === 'reason' ? name : `${name} ${v(n.old)} → ${v(n.new)}`; }).join(', ');
    const did = {ok: 'đã duyệt', ask: 'góp ý', reply: 'trả lời góp ý', settle: 'đã xử lý góp ý', edit: 'đã sửa'}[n.action], then = n.action !== 'edit' ? '' : n.undid === 'ok' ? ' sau khi đã duyệt' : ' sau góp ý', t = new Date(n.at), p = x => String(x).padStart(2, '0');
    return `<a href="deal-plan.html" data-note="${n.deal}"${n.fresh ? ' class="new"' : ''}><b>${esc(n.by || 'Không rõ')}</b> ${did} deal <b>${esc(n.sku)}</b>${then}${n.fresh ? '<i>Mới</i>' : ''}${n.said || moved ? `<q>${esc(n.said || moved)}</q>` : ''}<small>${esc(n.type)}, chạy ${dm(n.start)}–${dm(n.end)} · ${p(t.getDate())}/${p(t.getMonth() + 1)} ${p(t.getHours())}:${p(t.getMinutes())}</small></a>`;
  }
  // the bell itself, once: at the right of the light / dark button of either top bar
  function bell(sb){
    const had = document.querySelector('.tt-bell'); if(had) return had;
    const th = document.getElementById('dTheme') || document.getElementById('theme'); if(!th) return null;
    notesCss();
    th.insertAdjacentHTML('afterend', `<div class="tt-bell"><button type="button" class="${th.id === 'dTheme' ? 'dmenu' : 'ib'}" aria-expanded="false" aria-controls="ttNotes">${BELL}</button><span class="tt-say" role="status"></span><div class="tt-notes" id="ttNotes" role="region" aria-label="Thông báo" hidden></div></div>`);
    const at = document.querySelector('.tt-bell'), b = at.querySelector('button'), box = at.querySelector('.tt-notes');
    const shut = () => { box.hidden = true; b.setAttribute('aria-expanded', 'false'); };
    b.onclick = async () => {
      if(!box.hidden) return shut();
      box.hidden = false; b.setAttribute('aria-expanded', 'true'); drawNotes();
      await loadNotes(sb);
      const n = notes; if(box.hidden || !n || !n.items.length || !n.unread) return;
      // looked at: the number goes now, what was new stays marked while the list is open
      sb.rpc('deal_notes_see', {p_id: n.items[0].id}).then(({error}) => { if(error) console.error(error); });
      n.unread = 0; drawNotes(); n.items.forEach(x => { x.fresh = false; });
    };
    document.addEventListener('click', e => { if(!e.target.closest('.tt-bell')) shut(); });
    at.addEventListener('keydown', e => { if(e.key === 'Escape' && !box.hidden){ shut(); b.focus(); } });
    box.onclick = e => { const a = e.target.closest('[data-note]'); if(!a) return;
      try { sessionStorage.setItem('dp-open', a.dataset.note); } catch(_){}   // Kế hoạch deal opens this deal
      shut(); if(!e.ctrlKey && !e.metaKey && !e.shiftKey && window.DPL && DPL.openDeal()) e.preventDefault(); };
    return at;
  }
  function drawNotes(){
    const at = document.querySelector('.tt-bell'); if(!at || !notes) return;
    const b = at.querySelector('button'), n = notes.unread, box = at.querySelector('.tt-notes'), text = n ? `Thông báo, ${n} mới` : 'Thông báo';
    b.title = text; b.setAttribute('aria-label', text);
    const old = b.querySelector('.tt-nb'); if(old) old.remove(); if(n) b.insertAdjacentHTML('beforeend', `<b class="tt-nb" aria-hidden="true">${n > 99 ? '99+' : n}</b>`);
    const say = at.querySelector('.tt-say'), now = n ? `Bạn có ${n} thông báo mới` : ''; if(say.textContent !== now) say.textContent = now;
    if(!box.hidden) box.innerHTML = `<h4>Thông báo</h4>${notes.items.length ? notes.items.map(noteHtml).join('') : `<p>${ttMyPic() ? 'Chưa có gì. Khi leader duyệt hoặc góp ý deal của bạn, thông báo hiện ở đây.' : 'Chưa có gì. Khi PIC trả lời góp ý hoặc sửa deal đã duyệt, thông báo hiện ở đây.'}</p>`}`;
  }
  async function loadNotes(sb){
    if(!ttMyPic() && !ttIsLead()) return;
    notesAt = Date.now();
    try{
      const {data, error} = await sb.rpc('deal_notes');
      if(error || !data) return;   // no bell and no number rather than a wrong one
      notes = data; if(bell(sb)) drawNotes();
    }catch(_){}
  }

  window.ttRequireLogin = async function(sb){
    TT_AUTH.sb = sb;
    const {data: {session}} = await sb.auth.getSession();
    if(!session){ showLogin(sb); return null; }
    const u = session.user, email = (u.email || '').toLowerCase();
    TT_AUTH.user = u; TT_AUTH.username = toUser(email);
    TT_AUTH.name = u.user_metadata?.display_name || u.user_metadata?.full_name || TT_AUTH.username;
    try{
      const {data, error} = await sb.rpc('my_profile');
      if(data && data.username){ TT_AUTH.profile = data; TT_AUTH.name = data.display_name || TT_AUTH.name; }
      // no row: PostgREST returns an object of nulls (not null) for a composite-returning function
      else if(!error){
        // not a team member: an active guest, or an account removed from / deactivated in team_members or guest_accounts
        const g = await sb.rpc('my_guest');
        if(g.data && g.data.email){ TT_AUTH.guest = true; TT_AUTH.name = g.data.display_name || TT_AUTH.name; }
        else { await sb.auth.signOut(); showLogin(sb, 'Tài khoản này đã bị khóa. Liên hệ quản lý team.', TT_AUTH.username); return null; }
      }
    }catch(_){}
    // accounts created with the shared default password must set their own first
    if(u.user_metadata?.must_change_password){ showFirstPassword(sb); return null; }
    document.getElementById('tt-login')?.remove();
    if(TT_AUTH.guest) document.body.classList.add('tt-guest');
    TT_AUTH.ready = true;   // profile / guest known: TT_AUTH.user alone is set before that
    ttLoadPhotos(sb); loadNotes(sb);
    const again = () => { if(!document.hidden && Date.now() - notesAt > NOTES_AGAIN) loadNotes(sb); };
    document.addEventListener('visibilitychange', again); setInterval(again, 60 * 1000);
    sb.auth.onAuthStateChange(ev => { if(ev === 'SIGNED_OUT') showLogin(sb); });
    return u;
  };
})();
