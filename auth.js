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
// Accounts are created by the manager (LOGIN_SETUP.md); there is no sign-up.
// The real lock is in the database (supabase_auth.sql).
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

  function showLogin(sb, error, username){
    css();
    let el = document.getElementById('tt-login');
    if(!el){ el = document.createElement('div'); el.id = 'tt-login'; el.className = 'tt-login'; document.body.appendChild(el); }
    el.innerHTML = `<div class="box" role="dialog" aria-labelledby="ttLoginH">
      <div class="hd"><div class="tt-mark"><img src="assets/logo.png" alt="Yes4All"></div>
        <h1 id="ttLoginH">TusTeam Portal</h1>
        <p>Đăng nhập một lần, trình duyệt này sẽ nhớ cho lần sau.</p></div>
      <form id="ttForm" autocomplete="on">
        <label>Email công ty / tên đăng nhập<input type="text" id="ttUser" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="VD: thula hoặc thula@yes4all.com" value="${esc(username || '')}" required></label>
        <label>Mật khẩu<input type="password" id="ttPass" name="password" autocomplete="current-password" required></label>
        ${error ? `<div class="err" role="alert">${error}</div>` : ''}
        <button class="go" type="submit" id="ttGo">Đăng nhập</button>
      </form>
      <div class="foot">Chưa có tài khoản hoặc quên mật khẩu? Liên hệ quản lý team.</div></div>`;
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
      // account exists but was removed from / deactivated in team_members
      else if(!error && data === null){ await sb.auth.signOut(); showLogin(sb, 'Tài khoản này đã bị khóa. Liên hệ quản lý team.', TT_AUTH.username); return null; }
    }catch(_){}
    // accounts created with the shared default password must set their own first
    if(u.user_metadata?.must_change_password){ showFirstPassword(sb); return null; }
    document.getElementById('tt-login')?.remove();
    sb.auth.onAuthStateChange(ev => { if(ev === 'SIGNED_OUT') showLogin(sb); });
    return u;
  };
})();
