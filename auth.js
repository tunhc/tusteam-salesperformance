// =====================================================================
// auth.js — "Đăng nhập bằng Microsoft" gate for the dashboard and portal.
//
// Usage (after supabase-js is loaded and `sb` is created):
//     const user = await ttRequireLogin(sb);
//     if(!user) return;          // login screen is showing; stop booting
//
// The browser check below is only for a friendly message. The real lock is
// in the database (supabase_auth.sql): without a company login the anon key
// can read nothing. Setup steps: LOGIN_SETUP.md.
// =====================================================================
(function(){
  'use strict';
  // Must match allowed_email_domains in supabase_auth.sql
  const ALLOWED_DOMAINS = ['yes4all.com'];
  const HASH_KEY = 'tt-auth-return-hash';

  window.TT_AUTH = {user: null, email: '', name: '', profile: null, sb: null};

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
  const allowed = email => ALLOWED_DOMAINS.includes(String(email || '').split('@')[1]?.toLowerCase());
  const msLogo = '<svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true"><rect x="1" y="1" width="9" height="9" fill="#F25022"/><rect x="11" y="1" width="9" height="9" fill="#7FBA00"/><rect x="1" y="11" width="9" height="9" fill="#00A4EF"/><rect x="11" y="11" width="9" height="9" fill="#FFB900"/></svg>';

  function css(){
    if(document.getElementById('tt-auth-css')) return;
    const st = document.createElement('style'); st.id = 'tt-auth-css';
    st.textContent = `
.tt-login{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:20px;font-family:"Be Vietnam Pro","Segoe UI",Roboto,Arial,sans-serif;
  background:radial-gradient(900px 420px at 85% -10%,rgba(255,112,0,.35),transparent 60%),linear-gradient(135deg,#001A3D,#002859 55%,#0B3E7A)}
.tt-login .box{width:min(420px,100%);background:#fff;border-radius:20px;padding:34px 32px 26px;box-shadow:0 30px 80px rgba(0,0,0,.35);text-align:center;color:#152238}
.tt-login .mk{width:64px;height:64px;margin:0 auto 14px;border-radius:18px;background:#fff;display:grid;place-items:center;box-shadow:0 0 0 1px #E3E7ED,0 8px 24px rgba(255,112,0,.25)}
.tt-login .mk img{width:44px}
.tt-login h1{margin:0;font-size:22px;font-weight:800;letter-spacing:-.3px}
.tt-login p{margin:6px 0 0;color:#5F6B7C;font-size:13.5px;line-height:1.55}
.tt-login .ms{margin-top:24px;width:100%;display:flex;align-items:center;justify-content:center;gap:10px;border:1px solid #C9D1DC;background:#fff;color:#152238;border-radius:11px;padding:12px 16px;font:600 14.5px inherit;font-family:inherit;cursor:pointer;transition:background .15s,border-color .15s}
.tt-login .ms:hover{background:#F4F6F9;border-color:#8C96A4}
.tt-login .ms:disabled{opacity:.6;cursor:wait}
.tt-login .err{margin-top:14px;background:#FBE8E8;color:#C53030;border-radius:10px;padding:10px 12px;font-size:12.8px;text-align:left}
.tt-login .foot{margin-top:22px;padding-top:14px;border-top:1px solid #E3E7ED;font-size:11.5px;color:#8C96A4}
.tt-user{display:inline-flex;align-items:center;gap:8px;font-size:12px;color:inherit}
.tt-user .av{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,#FF7000,#C85400);color:#fff;font-weight:700;font-size:11px;flex:none}
.tt-user button{border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;border-radius:8px;padding:3px 9px;font:inherit;font-size:11.5px;cursor:pointer}
.tt-user button:hover{border-color:#FF7000}`;
    document.head.appendChild(st);
  }

  function showLogin(sb, error){
    css();
    let el = document.getElementById('tt-login');
    if(!el){ el = document.createElement('div'); el.id = 'tt-login'; el.className = 'tt-login'; document.body.appendChild(el); }
    const logo = document.querySelector('link[rel="apple-touch-icon"]')?.href || (location.pathname.includes('/portal/') ? '../assets/logo.png' : 'assets/logo.png');
    el.innerHTML = `<div class="box" role="dialog" aria-labelledby="ttLoginH">
      <div class="mk"><img src="${esc(logo)}" alt=""></div>
      <h1 id="ttLoginH">TusTeam Portal</h1>
      <p>Sales performance, inventory, market và tài liệu nội bộ của team SSO Amazon US.</p>
      <button class="ms" id="ttMs" type="button">${msLogo}Đăng nhập bằng tài khoản Microsoft công ty</button>
      ${error ? `<div class="err">${error}</div>` : ''}
      <div class="foot">Chỉ dùng email @${esc(ALLOWED_DOMAINS.join(', @'))}. Gặp lỗi đăng nhập, liên hệ quản lý team.</div></div>`;
    el.querySelector('#ttMs').onclick = async e => {
      e.currentTarget.disabled = true;
      try{ sessionStorage.setItem(HASH_KEY, location.hash || ''); }catch(_){}
      const {error: err} = await sb.auth.signInWithOAuth({provider: 'azure', options: {
        scopes: 'email openid profile',
        redirectTo: location.origin + location.pathname + location.search,
      }});
      if(err) showLogin(sb, 'Không mở được trang đăng nhập Microsoft: ' + esc(err.message));
    };
  }

  // Small "name · Đăng xuất" chip; mounts into #tt-user-slot if the page has one,
  // otherwise appends to the page header.
  function mountUserChip(sb){
    const slot = document.getElementById('tt-user-slot') || document.querySelector('header .meta') || document.querySelector('header');
    if(!slot || document.getElementById('tt-user')) return;
    const n = TT_AUTH.name || TT_AUTH.email, ini = n.split(/[\s@.]+/).filter(Boolean).slice(-2).map(w => w[0]).join('').toUpperCase();
    const chip = document.createElement('span'); chip.id = 'tt-user'; chip.className = 'tt-user';
    chip.innerHTML = `<span class="av" title="${esc(TT_AUTH.email)}">${esc(ini)}</span><span>${esc(n)}</span><button type="button">Đăng xuất</button>`;
    chip.querySelector('button').onclick = async () => { await sb.auth.signOut(); location.reload(); };
    css(); slot.appendChild(chip);
  }

  window.ttRequireLogin = async function(sb){
    TT_AUTH.sb = sb;
    // Errors sent back by Microsoft / Supabase arrive in the URL (e.g. the
    // database trigger refused a non-company account).
    const qs = new URLSearchParams(location.search + '&' + location.hash.replace(/^#/, ''));
    const urlErr = qs.get('error_description');
    const {data: {session}} = await sb.auth.getSession();
    if(urlErr && !session){
      history.replaceState(null, '', location.pathname + location.search);
      showLogin(sb, 'Đăng nhập không thành công: ' + esc(urlErr.replace(/\+/g, ' ')));
      return null;
    }
    if(!session){ showLogin(sb); return null; }
    const email = session.user.email || session.user.user_metadata?.email || '';
    if(!allowed(email)){
      await sb.auth.signOut();
      showLogin(sb, `Tài khoản <b>${esc(email || 'không có email')}</b> không thuộc công ty. Hãy đăng nhập bằng email công ty.`);
      return null;
    }
    TT_AUTH.user = session.user; TT_AUTH.email = email.toLowerCase();
    TT_AUTH.name = session.user.user_metadata?.full_name || session.user.user_metadata?.name || email.split('@')[0];
    try{ const {data} = await sb.rpc('my_profile'); if(data && data.email){ TT_AUTH.profile = data; TT_AUTH.name = data.display_name || TT_AUTH.name; } }catch(_){}
    // back to the tab the user asked for before the Microsoft round trip
    let back = ''; try{ back = sessionStorage.getItem(HASH_KEY) || ''; sessionStorage.removeItem(HASH_KEY); }catch(_){}
    if(back && (!location.hash || location.hash.includes('access_token'))) history.replaceState(null, '', location.pathname + location.search + back);
    else if(location.hash.includes('access_token')) history.replaceState(null, '', location.pathname + location.search);
    document.getElementById('tt-login')?.remove();
    sb.auth.onAuthStateChange(ev => { if(ev === 'SIGNED_OUT') showLogin(sb); });
    mountUserChip(sb);
    return session.user;
  };
})();
