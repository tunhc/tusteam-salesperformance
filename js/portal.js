/* =====================================================================
   TusTeam Portal — shared shell for every portal page (index.html, org.html, people.html, handbooks.html, glossary.html).
   Each page is its own URL; the login is the same Supabase session the
   dashboard pages use, kept in this browser, so the team logs in
   once for the whole site. Sales and Market open the existing dashboard tabs.
   Page:  <body data-page="org"> … <script src="portal.js"></script>
   The site root (index.html) is the portal home; each dashboard tab is its own page (DASH_PAGE).
===================================================================== */
'use strict';
const SUPABASE_URL = 'https://zlksfonvnxqxdumwlysf.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inpsa3Nmb252bnhxeGR1bXdseXNmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU5ODYxOTUsImV4cCI6MjEwMTU2MjE5NX0.3cYQh3YudltZwyeawJPH7Oj8v-Qt48Eqnu2vWARIiio';
// Each dashboard tab is its own page (dash-shell.js has the same list)
const DASH_PAGE = {sales:'tracking-target.html', btr:'btr-tracking.html', inv:'inventory-tracking.html',
  wr:'weekly-review.html', ads:'ads-performance.html', perf:'product-performance.html', mk:'market.html', projects:'projects.html', up:'target-upload.html', pic:'pic-list.html', sku:'sku-list.html', vm:'vm-deal.html', plan:'deal-plan.html'};
const DASH = DASH_PAGE.sales;
const isDash = href => Object.values(DASH_PAGE).includes(href);

/* ---------- Icons ---------- */
const I = {
  home:'<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  sales:'<path d="M4 19V5"/><path d="M4 19h16"/><path d="m7 15 4-4 3 3 5-6"/>',
  deal:'<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/>',
  market:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  team:'<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17.5" cy="9" r="2.5"/><path d="M16 14.2c2.9.2 5 2.5 5 5.8"/>',
  book:'<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/><path d="M8 7h7"/>',
  target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  box:'<path d="m3 7 9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/>',
  ads:'<path d="M3 11v2a1 1 0 0 0 1 1h3l6 5V5L7 10H4a1 1 0 0 0-1 1z"/><path d="M17 8a5 5 0 0 1 0 8"/>',
  edit:'<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  q:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.5V14"/><circle cx="12" cy="17" r=".6"/>',
  arrow:'<path d="M5 12h14M13 6l6 6-6 6"/>',
  run:'<circle cx="13" cy="4.5" r="2"/><path d="m7 21 3-6 3 2v5M10 15l1.5-6 4 3 3-1M8 10l3.5-1"/>',
  hist:'<path d="M3 3v18h18"/><rect x="7" y="11" width="3" height="7"/><rect x="12" y="7" width="3" height="11"/><rect x="17" y="13" width="3" height="5"/>',
  cal:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', minus:'<path d="M5 12h14"/>', fit:'<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  ext:'<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
};
const svg = (k, extra='') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ${extra}>${I[k]}</svg>`;
Object.assign(I, {
  logout:'<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4"/><path d="M6 12h10"/>',
  key:'<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon:'<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  up:'<path d="M12 15V4"/><path d="m7 9 5-5 5 5"/><path d="M5 20h14"/>',
  person:'<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20a6.5 6.5 0 0 1 11-4.7"/><path d="m13.5 20 .5-2.5 5-5 2 2-5 5z"/>',
  table:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M4 15h16M10 10v10"/>',
  dl:'<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
  pdf:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
});

/* ---------- Data (team, product lines) ---------- */
const fmt$ = v => (v < 0 ? '−$' : '$') + (Math.abs(v) >= 1e6 ? (Math.abs(v)/1e6).toFixed(2)+'M' : Math.abs(v) >= 1e4 ? Math.round(Math.abs(v)/1e3)+'K' : Math.round(Math.abs(v)).toLocaleString('en-US'));
const fmtN = v => Math.round(v).toLocaleString('en-US');
const pct = (v, d=1) => (v*100).toFixed(d) + '%';
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

// lines of a PIC: not here, loadLines() reads them from the SKUs they own now
const PEOPLE = [
  {id:'tu', name:'Nguyễn Hoàng Cẩm Tú', short:'Cẩm Tú', role:'E-Commerce Manager', grade:'G7', unit:'Management', c:['#002859','#2A5A99'],
   lines:['Dumbbells For Women','Kettlebells For Women','Cable Attachments','Balance Training'],
   focus:['NPD','Ads','Listings','Product PnL','Seller Central','Vendor Central','KOL / KOC','B2B'], user:'tunhc1', reports:null,
   // what she is in charge of, by area (org chart node + profile drawer)
   scope:[['Product groups', ['Dumbbells For Women','Kettlebells For Women','Cable Attachments','Balance Training']],
     ['Frameworks', ['NPD','Ads','Listings','…']], ['Sales performance', ['Product PnL']],
     ['Kênh', ['Seller Central','Vendor Central']], ['Projects', ['KOL / KOC','B2B']]]},
  {id:'qa', name:'Trình Quế Anh', short:'Quế Anh', role:'E-commerce Leader', grade:'G5', unit:'Sales', c:['#C85400','#FF8A2B'], lines:['Điều phối 4 group'], focus:['Weekly review','Kế hoạch promotion','Coaching team'], user:'anhtq1', reports:'tu'},
  {id:'nhu', name:'Bùi Lâm Tố Như', short:'Tố Như', role:'Senior E-commerce Specialist', grade:'G4', unit:'Sales', c:['#00806A','#00B894'], extra:'Content management', focus:['Listing content','A+ / Brand Store'], user:'nhublt', pic:'Như Bùi', reports:'qa'},
  {id:'nhi', name:'Diệp Tuyết Nhi', short:'Tuyết Nhi', role:'E-commerce Specialist', grade:'G3', unit:'Sales', c:['#1B5FB8','#4C9AF0'], focus:['Deal planning','Inventory health'], user:'nhidt', pic:'Nhi Diệp', reports:'qa'},
  {id:'thu', name:'Lâm Anh Thư', short:'Anh Thư', role:'E-commerce Specialist', grade:'G3', unit:'Sales', c:['#6A4CE2','#9887EF'], extra:'Advertising management', focus:['Sponsored Products / Brands','Ads playbook'], user:'thula', pic:'Thư Lâm', reports:'qa'},
  {id:'khang', name:'Trương Bảo Khang', short:'Bảo Khang', role:'E-commerce Fresher', grade:'Intern', unit:'Sales', c:['#B04A7A','#EE7FAC'], extra:'Dashboard / AI', focus:['Dashboard & automation','AI assistant'], user:'khangtb', pic:'Khang Trương', reports:'qa'},
  {id:'an', name:'Trịnh Thanh An', short:'Thanh An', role:'E-commerce Fresher', grade:'Intern', unit:'Projects', c:['#A06A00','#F2A600'], extra:'Social Branding', focus:['Social branding','Creator content'], user:'antt1', pic:'An Trịnh', reports:'tu'},
];
PEOPLE.forEach(p => { p.lines = p.lines || []; p.pls = []; });
const P = Object.fromEntries(PEOPLE.map(p => [p.id, p]));
// product groups of a person, short: the first ones and how many more
const linesText = (p, n = 3) => p.lines.slice(0, n).map(esc).join(', ') + (p.lines.length > n ? ` +${p.lines.length - n}` : '');
const initials = n => { const w = n.split(' '); return (w[w.length-2][0] + w[w.length-1][0]).toUpperCase(); };
// Photos are team-avatars/<id>.jpg in Supabase Storage (square, face in the upper middle). The initials stay underneath: they show while the photo loads
// and when a person has none (or the file is not deployed), so nothing jumps or breaks.
const PHOTO_IDS = new Set(['qa', 'nhu', 'nhi', 'thu', 'khang', 'an']);
const photoOf = p => PHOTO_IDS.has(p.id) ? p.id : '';
// no src here: auth.js fills data-ph with a signed URL of the private bucket team-avatars once signed in
const photoImg = (p, size) => photoOf(p) ? `<img data-ph="${p.id}" alt="" width="${size}" height="${size}" decoding="async">` : '';
const avatar = (p, size=40) => `<div class="av" style="width:${size}px;height:${size}px;font-size:${Math.round(size*.36)}px;background:linear-gradient(135deg,${p.c[0]},${p.c[1]})">${initials(p.name)}${photoImg(p, size)}</div>`;

/* ---------- Navigation ----------
   Sales / Market items open the dashboard pages (tracking-target.html, …),
   whose layout is unchanged. */
const DASH_TABS = [
  {tab:'sales', label:'Tracking Target', d:'Tiến độ target theo PIC, product line', icon:'target'},
  {tab:'btr', label:'BTR Tracking', d:'Born To Run · sell-through', icon:'run'},
  {tab:'inv', label:'Inventory Tracking', d:'Tồn kho, ETA, lost sales', icon:'box'},
  {tab:'perf', label:'Product Performance', d:'GMV, vì sao tăng giảm, CM3, SKU cần xử lý', icon:'layers'},
  {tab:'wr', label:'Weekly Review', d:'PIC cập nhật thị trường hằng tuần', icon:'edit'},
  {tab:'ads', label:'Ads Performance', d:'Chi tiêu, ACOS, khuyến nghị', icon:'ads'},
];
const DEAL_TABS = [
  {tab:'vm', label:'VM deal', d:'Danh sách ASIN hỏi VM mỗi tháng', icon:'table'},
  {tab:'plan', label:'Kế hoạch deal', d:'Deal Vendor Central của cả team, CM3 và chi phí dự kiến', icon:'table'},
];
const dashKids = tabs => tabs.map(t => ({id:'dash-' + t.tab, label:t.label, href:DASH_PAGE[t.tab]}));
const NAV = [
  {id:'home', label:'Trang chủ', icon:'home', href:'index.html'},
  {id:'sales', label:'Sales Performance', icon:'sales', kids:dashKids(DASH_TABS)},
  {id:'deal', label:'Deal', icon:'deal', kids:dashKids(DEAL_TABS)},
  {id:'market', label:'Market', icon:'market', kids:[{id:'mk-daily', label:'Daily · PIC view', href:DASH_PAGE.mk + '?view=daily'}, {id:'mk-mgr', label:'Managerial view', href:DASH_PAGE.mk + '?view=managerial'}]},
  {id:'team', label:'Team', icon:'team', kids:[{id:'org', label:'Org Chart', href:'org.html'}, {id:'people', label:'Portfolio nhân sự', href:'people.html'}]},
  {id:'kb', label:'Knowledge Hub', icon:'book', kids:[{id:'handbooks', label:'Handbooks', href:'handbooks.html'}, {id:'qa', label:'Q&A', href:'qa.html'}, {id:'glossary', label:'Từ điển', href:'glossary.html'}]},
];
const FLAT = NAV.flatMap(n => n.kids ? n.kids.map(k => ({...k, parent:n})) : [{...n}]);
const PAGE = document.body.dataset.page || 'home';
const PARAMS = new URLSearchParams(location.search);

/* ---------- Shell ---------- */
function shell(){
  document.body.insertAdjacentHTML('afterbegin', `
  <div class="app" id="app">
    <aside class="rail" id="rail"></aside>
    <div class="main">
      <div class="top">
        <button class="ib" id="collapse" title="Thu gọn menu" aria-label="Thu gọn menu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg></button>
        <div class="crumb" id="crumb"></div>
        <div class="search" id="openCmd" role="button" tabindex="0">${svg('search', 'width="16" height="16"')}<span>Tìm trang, người, thuật ngữ, handbook…</span><kbd>Ctrl K</kbd></div>
        <button class="ib" id="theme" title="Đổi giao diện sáng/tối" aria-label="Đổi giao diện"></button>
        <div class="um" id="um"><button class="me av" id="meBtn" aria-haspopup="true" aria-expanded="false" title="Tài khoản"></button><div class="menu" id="meMenu" hidden></div></div>
      </div>
      <main class="page" id="page"></main>
    </div>
  </div>
  <div class="scrim" id="scrim"></div>
  <aside class="drawer" id="drawer" aria-hidden="true"></aside>
  <div class="cmd" id="cmd"><div class="box"><input id="cmdIn" placeholder="Gõ để tìm: Weekly Review, ACOS, Thư, Promotion…" autocomplete="off"><div class="res" id="cmdRes"></div></div></div>`);
  renderRail();
  if (localStorage.getItem('tt-rail') === 'collapsed') document.getElementById('app').classList.add('collapsed');
  // on a phone the menu is hidden: the button slides it in over the page instead of shrinking it
  document.getElementById('collapse').onclick = () => { const a = document.getElementById('app');
    if (matchMedia('(max-width:860px)').matches){ a.classList.remove('collapsed'); const on = a.classList.toggle('mopen'); document.getElementById('scrim').classList.toggle('on', on); return; }
    a.classList.toggle('collapsed'); localStorage.setItem('tt-rail', a.classList.contains('collapsed') ? 'collapsed' : ''); };
  const th = document.getElementById('theme');
  const paintTheme = () => th.innerHTML = svg(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon');
  paintTheme();
  th.onclick = () => { const d = document.documentElement; d.dataset.theme = d.dataset.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('tt-theme', d.dataset.theme); paintTheme(); };
}
function renderRail(){
  const cur = FLAT.find(f => f.id === PAGE) || FLAT[0];
  let h = `<a class="logo" href="index.html" title="Trang chủ"><span class="mark"><img src="assets/logo.png" alt="Yes4All"></span><span><b>TusTeam Portal</b><small>Yes4All · SSO Amazon US</small></span></a>`;
  NAV.forEach((n, idx) => {
    if (idx === 1) h += `<div class="gl">Workspaces</div>`;
    if (!n.kids){ h += `<a class="nav ${cur.id === n.id ? 'on' : ''}" href="${n.href}">${svg(n.icon)}<span>${n.label}</span>${isDash(n.href) ? '<em class="ext">Dashboard</em>' : ''}</a>`; return; }
    const open = (cur.parent && cur.parent.id === n.id) || n.id === 'sales' || n.id === 'deal';
    h += `<div class="grp ${open ? 'open' : ''}"><button class="nav ${cur.parent && cur.parent.id === n.id ? 'on' : ''}" type="button" data-grp>${svg(n.icon)}<span>${n.label}</span><svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6 6 6-6 6"/></svg></button><div class="sub">${n.kids.map(k => `<a class="nav ${cur.id === k.id ? 'on' : ''}" href="${k.href}"><span>${k.label}</span></a>`).join('')}</div></div>`;
  });
  h += `<div class="rail-foot"><span class="dot"></span>Đã đăng nhập<br><span id="railUser"></span></div>`;
  const rail = document.getElementById('rail'); rail.innerHTML = h;
  rail.onclick = e => { const g = e.target.closest('[data-grp]'); if (g){ g.parentElement.classList.toggle('open'); if (document.getElementById('app').classList.contains('collapsed')) document.getElementById('app').classList.remove('collapsed'); } };
  document.getElementById('crumb').innerHTML = cur.parent ? `${cur.parent.label} <i>/</i> <b>${cur.label}</b>` : `<b>${cur.label}</b>`;
}
function renderUser(){
  const n = (window.TT_AUTH && TT_AUTH.name) || 'Bạn', u = (window.TT_AUTH && TT_AUTH.username) || '';
  const ini = n.split(/\s+/).filter(Boolean).slice(-2).map(w => w[0]).join('').toUpperCase();
  const btn = document.getElementById('meBtn'), menu = document.getElementById('meMenu');
  btn.textContent = ini; btn.title = n;
  const mine = myPerson(); if (mine && photoOf(mine)) btn.insertAdjacentHTML('beforeend', photoImg(mine, 36));
  document.getElementById('railUser').textContent = n;
  menu.innerHTML = `<div class="who"><b>${esc(n)}</b><small>${esc(u)}${TT_AUTH && TT_AUTH.profile ? ' · ' + esc(TT_AUTH.profile.role) : TT_AUTH && TT_AUTH.guest ? ' · khách (chỉ xem)' : ''}</small></div>
    ${ttIsLead() || ttMyPic() ? `<div class="setup">${ttIsLead() ? `<a href="${DASH_PAGE.up}">${svg('up')}Update target</a><a href="${DASH_PAGE.pic}">${svg('person')}Chỉnh PIC</a>` : ''}<a href="${DASH_PAGE.sku}">${svg('table')}Chỉnh SKU</a></div>` : ''}
    <button type="button" data-act="pass">${svg('key')}Đổi mật khẩu</button>
    <a href="${DASH}">${svg('sales')}Mở dashboard</a>
    <button type="button" data-act="out">${svg('logout')}Đăng xuất</button>`;
  btn.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
  document.addEventListener('click', e => { if (!e.target.closest('#um')) menu.hidden = true; });
  menu.onclick = async e => {
    const a = e.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'out'){ if (confirm('Đăng xuất khỏi trình duyệt này?')) ttLogout(); }
    if (a.dataset.act === 'pass') openPasswordDialog();
  };
}
function openPasswordDialog(){
  const d = document.getElementById('drawer');
  d.innerHTML = `<div class="cv" style="background:linear-gradient(120deg,#002859,#0B3E7A)"><button class="ib x" data-close aria-label="Đóng">✕</button></div>
  <div class="bd"><h2>Đổi mật khẩu</h2><p style="color:var(--muted)">Các trình duyệt khác vẫn đăng nhập tới khi phiên hết hạn.</p>
    <form id="pwForm" class="pwf"><label>Mật khẩu mới<input type="password" id="pw1" autocomplete="new-password" minlength="8" required></label>
    <label>Nhập lại<input type="password" id="pw2" autocomplete="new-password" minlength="8" required></label><div id="pwMsg"></div>
    <button class="btn pri" type="submit">Lưu mật khẩu</button></form></div>`;
  d.classList.add('on'); document.getElementById('scrim').classList.add('on');
  d.querySelector('#pwForm').onsubmit = async e => {
    e.preventDefault(); const a = d.querySelector('#pw1').value, b = d.querySelector('#pw2').value, m = d.querySelector('#pwMsg');
    if (a !== b){ m.innerHTML = '<div class="chip crit">Hai mật khẩu không khớp.</div>'; return; }
    const err = await ttChangePassword(a);
    m.innerHTML = err ? `<div class="chip crit">${esc(err)}</div>` : '<div class="chip good">Đã đổi mật khẩu.</div>';
  };
}

/* ---------- Page helpers ---------- */
const PAGES = {};
const SAMPLE = {};
const header = (eyebrow, title, desc, right='') => `<div class="ph"><div><div class="eyebrow">${eyebrow}</div><h1>${title}${SAMPLE[PAGE] ? '<span class="sample" title="GMV / % target đang là số mẫu">KPI MẪU</span>' : ''}</h1>${desc ? `<p>${desc}</p>` : ''}</div><div style="display:flex;gap:8px;flex-wrap:wrap">${right}</div></div>`;
const legend = items => `<div class="legend">${items.map(([n, c, dash]) => `<span><i class="${dash ? 'dash' : ''}" style="background:${c}"></i>${n}</span>`).join('')}</div>`;
function segToggle(id){ const s = document.getElementById(id); if (s) s.onclick = e => { const b = e.target.closest('button'); if (b) s.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); }; }

/* ---------- HOME ---------- */
// Data parts (progress, live race, ranking, Amazon news) are filled by home.js after login.
const myPerson = () => window.TT_AUTH && PEOPLE.find(p => p.user === TT_AUTH.username);
PAGES.home = () => {
  const h = new Date().getHours(), hi = h < 11 ? 'Chào buổi sáng' : h < 14 ? 'Chào buổi trưa' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
  const today = new Date().toLocaleDateString('vi-VN', {weekday:'long', day:'2-digit', month:'2-digit', year:'numeric'});
  const me = myPerson(), full = (window.TT_AUTH && TT_AUTH.name) || '';
  const name = me ? me.short : full.split(' ').slice(-1)[0] || '';
  return `
  <section class="hero">
    <div class="hero-l">
      <div class="eyebrow" style="color:#FFB077">TusTeam Portal · ${today}</div>
      <h1>${hi}${name ? ', ' + esc(name) : ''} <span class="wave" aria-hidden="true">👋</span></h1>
      ${me ? `<p class="hero-role"><b>${esc(me.role)}</b>${[...me.lines.slice(0, 4), ...(me.lines.length > 4 ? [`+${me.lines.length - 4}`] : [])].map(l => `<span class="hero-pill">${esc(l)}</span>`).join('')}</p>` : ''}
      <div class="acts">
        <a class="btn pri" href="${DASH_PAGE.sales}">${svg('target')}Mở Tracking Target</a>
        <a class="btn" href="${DASH_PAGE.wr}">${svg('edit')}Điền Weekly Review</a>
        <a class="btn" href="qa.html">${svg('q')}Hỏi đáp Q&A</a>
      </div>
    </div>
    <div class="usclock" id="usClock" title="Giờ Mỹ: Pacific (Los Angeles, giờ của file sales) và Eastern"></div>
  </section>

  <div class="mt" id="hmAlerts"></div>
  <div class="mt" id="hmProgress"></div>
  <div class="mt" id="hmLive"></div>
  <div class="mt" id="hmRank"></div>

  <div class="g g-8-4 mt">
    <div id="hmNews"></div>
    <div class="card"><div class="ch"><div><h3>Knowledge Hub</h3></div><a class="btn" href="handbooks.html">Tất cả</a></div>
      <div class="feed">${HANDBOOKS.map(hb => `<a class="it" href="${hb.link || 'handbooks.html?id=' + hb.id}" ${hb.link ? 'target="_blank"' : ''}><span class="dot" style="background:${hb.c}1A;color:${hb.c}">${svg(hb.ic, 'width="16" height="16"')}</span><div><div class="t">${hb.t}</div><div class="s">${hb.docs ? hb.docs.length + ' tài liệu' : hb.sec.length + ' mục'}</div></div></a>`).join('')}</div>
    </div>
  </div>`;
};
PAGES.home.after = () => {
  // PIC name (skus.pic) → avatar + role, for the per-PIC table
  window.TT_PEOPLE_BY_PIC = Object.fromEntries(PEOPLE.filter(p => p.pic || (p.info && p.info.pic_name)).map(p => [(p.info && p.info.pic_name) || p.pic, {avatar:avatar(p, 30), role:p.role}]));
  if (window.HOME) HOME.mount(TT_AUTH.sb);
  else document.getElementById('hmProgress').innerHTML = '<div class="card">Không tải được home.js.</div>';
};

/* ---------- ORG + PEOPLE ---------- */
/* ---------- ORG CHART ---------- */
let orgZoom = 1, orgQuery = '', orgCollapsed = new Set();
function nodeHTML(p){
  const kids = PEOPLE.filter(c => c.reports === p.id);
  const isLead = p.id === 'tu';
  return `<div class="node ${isLead ? 'lead' : ''}" data-person="${p.id}" tabindex="0">
        <div class="hd2">${avatar(p, isLead ? 48 : 42)}<div><div class="nm">${p.name}</div><div class="role"><span class="gr">${p.grade}</span>${p.role}</div></div></div>
    ${p.scope ? `<div class="own own-scope">${p.scope.map(([k, v]) => `<div><span>${k}</span><b>${v.join(', ')}</b></div>`).join('')}</div>`
      : `<div class="own">${p.id === 'qa' ? 'Leader · ' : 'Group: '}<b title="${esc(p.lines.join(', '))}">${linesText(p) || '—'}</b>${p.extra ? `<br>+ ${p.extra}` : ''}</div>`}
    ${p.pic ? `<div class="org-pls" data-pls="${p.id}"></div>` : ''}
    ${kids.length ? `<span class="tog" data-tog="${p.id}" title="Thu gọn / mở rộng">${orgCollapsed.has(p.id) ? '+' : '−'}</span>` : ''}
  </div>`;
}
function subtree(id){
  const p = P[id];
  const kids = PEOPLE.filter(c => c.reports === id);
  let inner = '';
  if (kids.length && !orgCollapsed.has(id)){
    if (id === 'tu'){
      // manager → Sales (leader) and Projects unit
      const proj = kids.filter(k => k.unit === 'Projects'), sales = kids.filter(k => k.unit !== 'Projects');
      inner = `<ul>${sales.map(k => `<li>${subtree(k.id)}</li>`).join('')}<li><div class="node unit">Projects</div><ul>${proj.map(k => `<li>${subtree(k.id)}</li>`).join('')}</ul></li></ul>`;
    } else inner = `<ul>${kids.map(k => `<li>${subtree(k.id)}</li>`).join('')}</ul>`;
  }
  return nodeHTML(p) + inner;
}
PAGES.org = () => header('Team', 'SSO ASC Team · Org chart', 'Kéo để di chuyển · Ctrl + cuộn để zoom',
  `<input type="search" id="orgSearch" placeholder="Tìm người, product line…" style="width:220px"><div class="seg" id="orgView"><button class="on" data-v="tree">Sơ đồ</button><button data-v="grid">Thẻ</button></div>`) + `
  <div id="orgHost"></div>`;
function drawOrg(view){
  const host = document.getElementById('orgHost');
  if (view === 'grid'){
    host.innerHTML = `<div class="cards-grid">${PEOPLE.map(p => `<div class="pcard" data-person="${p.id}"><div class="cv" style="background:linear-gradient(120deg,${p.c[0]},${p.c[1]})"></div><div class="bd">${avatar(p, 60)}<div style="margin-top:8px;font-weight:700;font-size:15px">${p.name}</div><div style="color:var(--muted);font-size:12.5px">${p.role} · ${p.grade}</div><div class="tags">${[...p.lines, ...(p.extra ? [p.extra] : [])].map(t => `<span>${esc(t)}</span>`).join('')}</div></div></div>`).join('')}</div>`;
    return;
  }
  host.innerHTML = `<div class="org-wrap" id="orgWrap"><div class="org-canvas" id="orgCanvas"><div class="tree">${subtree('tu')}</div></div>
    <div class="zoom"><button class="ib" data-z="in" title="Phóng to">${svg('plus')}</button><button class="ib" data-z="out" title="Thu nhỏ">${svg('minus')}</button><button class="ib" data-z="fit" title="Vừa khung">${svg('fit')}</button></div></div>`;
  const wrap = document.getElementById('orgWrap'), canvas = document.getElementById('orgCanvas');
  const apply = () => canvas.style.transform = `scale(${orgZoom})`;
  const fit = () => { orgZoom = Math.min(1, (wrap.clientWidth - 10) / canvas.scrollWidth); apply(); wrap.scrollLeft = 0; };
  if (orgZoom === 1) fit(); else apply();
  wrap.querySelector('.zoom').onclick = e => { const b = e.target.closest('[data-z]'); if (!b) return; e.stopPropagation();
    if (b.dataset.z === 'fit') return fit(); orgZoom = Math.max(.4, Math.min(1.6, orgZoom + (b.dataset.z === 'in' ? .1 : -.1))); apply(); };
  wrap.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); orgZoom = Math.max(.4, Math.min(1.6, orgZoom - e.deltaY * .0015)); apply(); }, {passive:false});
  let drag = null;
  wrap.addEventListener('mousedown', e => { if (e.target.closest('.node,.zoom')) return; drag = {x:e.clientX, y:e.clientY, l:wrap.scrollLeft, t:wrap.scrollTop}; wrap.classList.add('drag'); });
  window.addEventListener('mousemove', e => { if (!drag) return; wrap.scrollLeft = drag.l - (e.clientX - drag.x); wrap.scrollTop = drag.t - (e.clientY - drag.y); });
  window.addEventListener('mouseup', () => { drag = null; wrap.classList.remove('drag'); });
  wrap.addEventListener('click', e => { const t = e.target.closest('[data-tog]'); if (!t) return; e.stopPropagation();
    const id = t.dataset.tog; orgCollapsed.has(id) ? orgCollapsed.delete(id) : orgCollapsed.add(id); drawOrg('tree'); }, true);
  highlightOrg();
  if (window.TEAM && TEAM.ready) TEAM.decorateOrg();
}
function highlightOrg(){
  const q = orgQuery.trim().toLowerCase();
  document.querySelectorAll('#orgHost .node[data-person], #orgHost .pcard').forEach(n => {
    const p = P[n.dataset.person]; const hay = (p.name + ' ' + p.role + ' ' + [...p.lines, ...p.pls].join(' ') + ' ' + (p.extra || '') + ' ' + p.focus.join(' ')).toLowerCase();
    n.classList.toggle('dim', !!q && !hay.includes(q)); n.classList.toggle('hit', !!q && hay.includes(q)); });
}
PAGES.org.after = () => {
  let view = 'tree'; drawOrg(view);
  if (window.TEAM) TEAM.ensure(TT_AUTH.sb).then(() => TEAM.decorateOrg()).catch(() => {});
  document.getElementById('orgView').onclick = e => { const b = e.target.closest('button'); if (!b) return; document.querySelectorAll('#orgView button').forEach(x => x.classList.toggle('on', x === b)); view = b.dataset.v; drawOrg(view); highlightOrg(); };
  const s = document.getElementById('orgSearch'); s.value = orgQuery; s.oninput = () => { orgQuery = s.value; highlightOrg(); };
};
/* Portfolio nhân sự: who runs which Product Line, with pictures. Built by team.js from live data (skus, sales_daily, targets_monthly, keepa_products). */
PAGES.people = () => header('Team', 'Portfolio nhân sự', 'Ai đang quản Product Line nào. Ảnh của mỗi Product Line là SKU chủ lực (GMV 30 ngày cao nhất) · bấm một ô để xem chi tiết') + `<div id="tmRoot" aria-live="polite"></div>`;
PAGES.people.after = () => {
  if (window.TEAM) TEAM.mount(TT_AUTH.sb);
  else document.getElementById('tmRoot').innerHTML = '<div class="card">Không tải được team.js.</div>';
};

/* Personal info lives in Supabase (team_members), not in this public file:
   loaded after login and shown only to logged-in members. */
const loginEmail = p => p.user + '@yes4all.com';
const fmtDate = d => { if (!d) return '—'; const [y, m, dd] = String(d).slice(0, 10).split('-'); return `${dd}/${m}/${y}`; };
function tenure(d){
  if (!d) return '—';
  const days = Math.floor((Date.now() - new Date(d + 'T00:00:00')) / 864e5);
  if (days < 0) return 'Sắp onboard';
  const y = Math.floor(days / 365), mo = Math.floor((days % 365) / 30.4);
  return `${days.toLocaleString('vi-VN')} ngày` + (y || mo ? ` (${y ? y + ' năm ' : ''}${mo ? mo + ' tháng' : ''})`.replace(' )', ')') : '');
}
function infoHTML(p){
  const i = p.info || {};
  const row = (k, v) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`;
  return `<div class="info">${row('Email', `<a href="mailto:${esc(loginEmail(p))}">${esc(loginEmail(p))}</a>`)}
    ${row('Điện thoại', i.phone ? `<a href="tel:${esc(i.phone)}">${esc(i.phone)}</a>` : '—')}
    ${row('Sinh nhật', fmtDate(i.birthday))}
    ${row('Ngày onboard', fmtDate(i.onboard_date))}
    ${row('Thâm niên', tenure(i.onboard_date))}</div>
    ${p.info ? '' : '<div class="hint" style="margin-top:6px">Chưa tải được thông tin cá nhân.</div>'}`;
}
// Hidden from the portal, as from the dashboard (isInactiveSku in dashboard.js)
const hiddenSku = s => /^inactiv/i.test(String(s.lifecycle || '').trim()) && s.sku !== 'R9SH';
// What each PIC runs now, the most SKUs first: product groups (skus.category) and Main PLs
async function loadLines(sb, info){
  try{
    const [{data, error}] = await Promise.all([sb.from('skus').select('sku, pic, category, main_pl, lifecycle'), info]);   // info = loadTeamInfo: the PIC names
    if (error || !data) return;
    PEOPLE.filter(p => p.pic).forEach(p => {
      const mine = data.filter(s => !hiddenSku(s) && s.pic && (s.pic === p.pic || s.pic === (p.info && p.info.pic_name)));
      const names = f => { const n = {}; mine.forEach(s => { const v = f(s); if (v) n[v] = (n[v] || 0) + 1; }); return Object.keys(n).sort((a, b) => n[b] - n[a] || a.localeCompare(b)); };
      p.lines = names(s => s.category || s.main_pl); p.pls = names(s => s.main_pl);
    });
  }catch(_){}
}
async function loadTeamInfo(sb){
  try{
    const {data, error} = await sb.from('team_members').select('username, display_name, pic_name, phone, birthday, onboard_date, avatar_url, role, active');
    if (error || !data) return;
    const by = Object.fromEntries(data.map(r => [r.username, r]));
    PEOPLE.forEach(p => { if (by[p.user]) p.info = by[p.user]; });
  }catch(_){}
}

function openPerson(id){
  const p = P[id]; if (!p) return;
  const mgr = p.reports ? P[p.reports] : null, kids = PEOPLE.filter(c => c.reports === id);
  const livePls = window.TEAM && TEAM.ready ? TEAM.plsOf(id) : null;
  const d = document.getElementById('drawer');
  d.innerHTML = `<div class="cv" style="background:linear-gradient(120deg,${p.c[0]},${p.c[1]})"><button class="ib x" data-close aria-label="Đóng">✕</button></div>
  <div class="bd">${avatar(p, 84)}
    <h2>${p.name}</h2><div style="color:var(--muted)">${p.role} · <b style="color:var(--ink)">${p.grade}</b> · ${p.unit}</div>
    <div style="display:flex;gap:8px;margin-top:12px"><a class="btn" href="mailto:${esc(loginEmail(p))}">✉ Email</a><a class="btn" href="${DASH_PAGE.sales}">Xem dashboard</a></div>
    ${livePls && livePls.length ? `<div class="sec"><h4>Product line · ${livePls.length}</h4><div class="tm-sks">${livePls.map(x => `<div class="tm-sk" data-pl="${esc(x.pl)}" style="cursor:pointer"><span class="tm-img sm">${x.img ? `<img src="${x.img}" alt="" width="46" height="46" loading="lazy" decoding="async" onerror="this.style.display='none'">` : ''}</span><div><b>${esc(x.pl)}</b><small>${x.n} SKU</small></div><em>${fmt$(x.g30)}</em></div>`).join('')}</div></div>`
    : p.pls.length ? `<div class="sec"><h4>Product line · ${p.pls.length}</h4><div class="tags">${p.pls.map(x => `<span>${esc(x)}</span>`).join('')}</div></div>` : ''}
    <div class="sec"><h4>Phụ trách</h4>${p.scope ? `<div class="scope-list">${p.scope.map(([k, v]) => `<div><span>${k}</span><div class="tags">${v.map(t => `<span>${t}</span>`).join('')}</div></div>`).join('')}</div>`
      : `<div class="tags">${[...p.lines, ...(p.extra ? [p.extra] : []), ...p.focus].map(t => `<span>${esc(t)}</span>`).join('')}</div>`}</div>
    <div class="sec"><h4>Quan hệ báo cáo</h4>${mgr ? `<div class="person" data-person="${mgr.id}" style="display:inline-flex">${avatar(mgr, 28)}<div><b>${mgr.short}</b><small>Quản lý trực tiếp</small></div></div>` : '<span style="color:var(--muted)">—</span>'}
      ${kids.length ? `<div class="people" style="margin-top:8px">${kids.map(k => `<div class="person" data-person="${k.id}">${avatar(k, 28)}<div><b>${k.short}</b><small>${linesText(k, 1) || esc(k.role)}</small></div></div>`).join('')}</div>` : ''}</div>
    <div class="sec"><h4>Thông tin</h4>${infoHTML(p)}</div>
    <div class="sec"><h4>Dấu mốc</h4><div class="tl">${p.info && p.info.onboard_date ? `<div><b>Onboard Yes4All</b><small>${fmtDate(p.info.onboard_date)}</small></div>` : ''}${p.lines.length ? `<div><b>Phụ trách ${linesText(p)}</b><small>Hiện tại</small></div>` : ''}${p.extra ? `<div><b>Thêm: ${p.extra}</b><small>Hiện tại</small></div>` : ''}</div></div>
  </div>`;
  d.classList.add('on'); d.setAttribute('aria-hidden', 'false'); document.getElementById('scrim').classList.add('on');
}
function closeDrawer(){ document.getElementById('drawer').classList.remove('on'); document.getElementById('scrim').classList.remove('on'); document.getElementById('app').classList.remove('mopen'); }

/* ---------- KNOWLEDGE ---------- */
/* ---------- KNOWLEDGE: HANDBOOKS ---------- */
const HANDBOOKS = [
  // Channels: articles grouped by topic (cats). An article can sit in several topics (cat: [...]);
  // a topic with no article yet shows as "đang biên soạn".
  {id:'channels', t:'Channels', d:'Kênh bán: Vendor Central (1P), Seller Central (3P), lifecycle sản phẩm, Walmart, Spreetail — mô hình, phí, luồng hàng.', c:'#257de0', ic:'market', sec:[],
   cats:[{id:'overview', t:'Tổng quan kênh'}, {id:'vendor', t:'Vendor Central (1P)'}, {id:'seller', t:'Seller Central (3P)'},
         {id:'lifecycle', t:'Lifecycle & chọn kênh'}, {id:'walmart', t:'Walmart'}, {id:'spreetail', t:'Spreetail'}],
   docs:[{id:'avc-asc', cat:['overview','vendor','seller'], t:'Vendor Central (1P) vs Seller Central (3P)', d:'Khái niệm, so sánh, giao vận FBA/FBM/DI/DF, đàm phán AVN, rủi ro & thuật ngữ', src:'channel-vendor-vs-seller.html', ic:'market'},
         {id:'lifecycle', cat:['lifecycle'], t:'Product Lifecycle & Withdrawal', d:'5 trạng thái lifecycle, quy trình Withdrawal theo phòng ban, Inventory Scenario Matrix', src:'product-lifecycle.html', ic:'box', dash:'inv', dashLabel:'Inventory Tracking'}]},
  {id:'promotion', t:'Promotion', d:'Cẩm nang Promotion 1P & 3P: giá tham chiếu, funding, biểu phí 2026–2027, ma trận cộng dồn, playbook sự kiện và lịch 2027.', c:'#f47230', ic:'cal', sec:[],
   docs:[{id:'promo', t:'Amazon Promotion 1P & 3P', d:'Quy định chính thức, tài chính & điểm hòa vốn, chiến lược triển khai', src:'promotion-handbook.html', ic:'cal', dash:'sales', dashLabel:'Tracking Target'}]},
  {id:'advertising', t:'Advertising', d:'Hiểu về Amazon Advertising: cấu trúc campaign, bidding, placement, ACoS, brand defense, SQP.', c:'#6a4ce2', ic:'ads', sec:[],
   docs:[{id:'ads', t:'Hiểu về Amazon Advertising', d:'Từ đấu giá, cấu trúc campaign tới tối ưu bid và đo lường', src:'advertising-handbook.html', ic:'ads', dash:'ads', dashLabel:'Ads Performance'}]},
  {id:'listing', t:'Listing content', d:'Listing Content Framework v2: title, bullet, hình ảnh, A+, từ khóa cấm / hạn chế — chuẩn nội dung Yes4All.', c:'#00a888', ic:'edit', sec:[],
   docs:[{id:'listing', t:'Listing Content Framework v2', d:'Khung nội dung listing và kiểm tra từ khóa', src:'listing-content-framework.html', ic:'edit'}]},
  // Inventory: the two reference pages are shown inside the hub (iframe), one tab each
  {id:'inventory', t:'Inventory', d:'ETA sellable (incoming tracker, ETA 4 chặng, pending PO, quy tắc 6 tháng) và Born To Run (Sell-through, Retention Fee, Flex).', c:'#0B3E7A', ic:'box', sec:[],
   docs:[{id:'eta', t:'Incoming Tracker & ETA Sellable', d:'Tồn khả dụng, ETA 4 chặng, pending PO & FIFO, quy tắc 6 tháng', src:'eta-sellable.html', ic:'box', dash:'inv', dashLabel:'Inventory Tracking'},
         {id:'btr', t:'Amazon Born To Run (BTR)', d:'Sell-through Period, Retention Fee, Returns, Flex', src:'born-to-run.html', ic:'run', dash:'btr', dashLabel:'BTR Tracking'}]},
];
const docUrl = (hb, doc) => `handbooks.html?id=${hb}&doc=${doc}`;
PAGES.handbooks = () => header('Knowledge Hub', 'Handbooks', '',
  `<input type="search" id="hbSearch" placeholder="Tìm trong handbook…" style="width:240px"><button class="btn pri">${svg('plus')}Handbook mới</button>`) + `
  <div class="g g3" id="hbGrid">${HANDBOOKS.map(h => `<a class="card hb" href="${h.link || 'handbooks.html?id=' + h.id}" ${h.link ? 'target="_blank"' : ''} data-q="${esc((h.t + ' ' + h.d + ' ' + (h.docs || []).map(d => d.t).join(' ')).toLowerCase())}"><div class="cover" style="background:linear-gradient(130deg,${h.c},${h.c}CC)">${svg(h.ic)}${h.t.toUpperCase()}</div><h3>${h.t}${h.link ? ' ↗' : ''}</h3><div class="hint" style="margin:0">${h.d}</div><div class="m" style="display:flex;align-items:center;gap:6px;margin-top:4px">${h.docs ? (h.cats ? h.cats.length + ' danh mục · ' : '') + h.docs.length + ' tài liệu' : h.sec.length ? h.sec.length + ' mục' : ''}</div>${h.docs ? `<div class="tags" style="margin-top:2px">${(h.cats || h.docs).map(d => `<span>${esc(d.t)}</span>`).join('')}</div>` : ''}</a>`).join('')}</div>`;
PAGES.handbooks.after = () => { document.getElementById('hbSearch').oninput = e => { const q = e.target.value.toLowerCase(); document.querySelectorAll('#hbGrid .hb').forEach(a => a.style.display = a.dataset.q.includes(q) ? '' : 'none'); }; };
PAGES.handbook = arg => {
  const h = HANDBOOKS.find(x => x.id === arg) || HANDBOOKS[1];
  if (h.docs) return docsReader(h);
  return `<div class="ph"><div><div class="eyebrow"><a href="handbooks.html" style="text-decoration:none">Knowledge Hub / Handbooks</a></div><h1>${h.t} handbook<span class="sample">NỘI DUNG MẪU</span></h1><p>${h.d}</p></div><div style="display:flex;gap:8px"><button class="btn">${svg('edit')}Đề xuất sửa</button></div></div>
  <div class="reader"><nav class="toc">${h.sec.map((s, i) => `<a data-sec="s${i}" class="${i ? '' : 'on'}">${s}</a>`).join('')}</nav>
  <article class="card doc">${h.sec.map((s, i) => `<section id="s${i}"><h2 ${i ? '' : 'style="margin-top:0"'}>${i+1}. ${s}</h2><p>Nội dung mục “${s}” cho ${h.t}. Mỗi mục viết ngắn gọn: quy tắc, ví dụ thật của team, và link sang dashboard liên quan.</p>${i === 1 ? `<div class="callout"><b>Lưu ý:</b> số liệu tham chiếu lấy từ tab Tracking / Ads — bấm thuật ngữ in đậm để mở Từ điển.</div>` : ''}<ul><li>Quy tắc chính áp dụng cho group</li><li>Ngưỡng / chỉ số cần theo dõi</li><li>Người duyệt và hạn chót</li></ul></section>`).join('')}</article></div>`;
};
const docCats = d => [].concat(d.cat || []);
function docsReader(h){
  let doc = h.docs.find(d => d.id === PARAMS.get('doc'));
  // handbooks with topics: pick the topic from the link (or the article's first topic), then the article in it
  const cat = h.cats && (h.cats.find(c => c.id === PARAMS.get('cat')) || (doc && h.cats.find(c => docCats(doc).includes(c.id))) || h.cats[0]);
  const list = cat ? h.docs.filter(d => docCats(d).includes(cat.id)) : h.docs;
  if (!doc || !list.includes(doc)) doc = list[0];
  const href = d => cat ? `handbooks.html?id=${h.id}&cat=${cat.id}&doc=${d.id}` : docUrl(h.id, d.id);
  const tools = doc ? `<button class="btn" id="dlHtml" title="Tải bài này thành 1 file HTML, mở được không cần mạng">${svg('dl')}Tải HTML</button>
      <button class="btn" id="dlPdf" title="Mở hộp thoại in → chọn “Lưu dưới dạng PDF”">${svg('pdf')}Tải PDF</button>` : '';
  return `<div class="ph"><div><div class="eyebrow"><a href="handbooks.html" style="text-decoration:none">Knowledge Hub / Handbooks</a></div><h1>${h.t} handbook</h1></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">${doc && doc.dash ? `<a class="btn" href="${DASH_PAGE[doc.dash]}">${svg('sales')}Mở ${doc.dashLabel}</a>` : ''}${tools}</div></div>
  ${cat ? `<div class="cattabs" role="tablist" aria-label="Danh mục">${h.cats.map(c => { const n = h.docs.filter(d => docCats(d).includes(c.id)).length;
      return `<a role="tab" aria-selected="${c === cat}" class="ct ${c === cat ? 'on' : ''} ${n ? '' : 'empty'}" href="handbooks.html?id=${h.id}&cat=${c.id}">${esc(c.t)}<span class="n">${n || 'sắp có'}</span></a>`; }).join('')}</div>` : ''}
  ${doc ? `<div class="doctabs" role="tablist">${list.map(d => `<a role="tab" aria-selected="${d === doc}" class="dt ${d === doc ? 'on' : ''}" href="${href(d)}"><span class="ic">${svg(d.ic)}</span><span><b>${esc(d.t)}</b><small>${esc(d.d)}</small></span></a>`).join('')}</div>
  <div class="docframe"><iframe id="docFrame" title="${esc(doc.t)}" src="${doc.src}${location.hash}" loading="eager"></iframe></div>`
  : `<div class="card catempty">${svg('book')}<h3>${esc(cat.t)}: đang biên soạn</h3><p class="hint">Chưa có bài trong danh mục này. Bài mới sẽ hiện ở đây khi được thêm vào handbook.</p></div>`}`;
}
/* ---------- Handbook downloads ----------
   HTML: the article as one file that opens offline (hub redirect removed, pictures embedded).
   PDF: the browser's print dialog on the article alone, all chapters shown, menus hidden → "Save as PDF". */
const DOC_PRINT_CSS = `@media print{
  html,body{background:#fff!important}
  .panel[hidden],[role=tabpanel][hidden]{display:block!important}
  .side,.tabs,nav.toc,nav.tabs,.topnav,.pager{display:none!important}
  .wrap,.layout,.shell{display:block!important;max-width:none!important;padding:0!important}
  main,.main,.content{margin:0!important;max-width:none!important}
  section,.panel{box-shadow:none!important}
  h2,h3,h4{break-after:avoid}
  tr,figure,img,.note,.box,.viz,.kpi,.fx{break-inside:avoid}
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}`;
const fileName = t => t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');
const toDataUrl = blob => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
async function downloadDocHtml(doc, btn){
  const label = btn.innerHTML; btn.disabled = true; btn.textContent = 'Đang tạo file…';
  try{
    const base = new URL(doc.src, location.href);
    let html = await (await fetch(base, {cache:'no-cache'})).text();
    // drop the "open inside the hub" redirect so the file opens on its own
    html = html.replace(/<script>[^<]*location\.replace\('handbooks\.html[^<]*<\/script>\s*/, '');
    // embed every local picture (img src and CSS url()) so the file needs no server
    const refs = new Set([...html.matchAll(/(?:src="|url\(["']?)((?!data:|https?:|#)[^"')]+\.(?:png|jpe?g|webp|svg|gif|ico))/gi)].map(m => m[1]));
    for (const r of refs){ try{ const data = await toDataUrl(await (await fetch(new URL(r, base))).blob()); html = html.split(r).join(data); }catch(_){} }
    html = html.replace('</head>', `<style>${DOC_PRINT_CSS}</style>\n<!-- Tải từ TusTeam Portal · ${new Date().toISOString().slice(0, 10)} -->\n</head>`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], {type:'text/html;charset=utf-8'}));
    a.download = fileName(doc.t) + '.html'; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }catch(e){ alert('Không tải được file: ' + e.message); }
  btn.disabled = false; btn.innerHTML = label;
}
function printDoc(doc){
  const f = document.getElementById('docFrame');
  try{
    const d = f.contentDocument, w = f.contentWindow;
    if (!d.getElementById('ttPrint')){ const st = d.createElement('style'); st.id = 'ttPrint'; st.textContent = DOC_PRINT_CSS; d.head.appendChild(st); }
    const t = d.title; d.title = fileName(doc.t);   // suggested PDF file name
    w.addEventListener('afterprint', () => { d.title = t; }, {once:true});
    w.focus(); w.print();
  }catch(_){ window.open(doc.src, '_blank'); }
}
// grow the iframe to its content so the page scrolls as one
function fitDocFrame(){
  const f = document.getElementById('docFrame'); if (!f) return;
  const fit = () => { try{ const d = f.contentDocument; if (d && d.body) f.style.height = d.documentElement.scrollHeight + 'px'; }catch(_){} };
  // the iframe has no scrollbar of its own, so section links scroll this page instead
  const goTo = (id, smooth) => { try{ const el = id && f.contentDocument.getElementById(id); if (!el) return;
    window.scrollTo({top:f.getBoundingClientRect().top + scrollY + el.getBoundingClientRect().top - 76, behavior:smooth ? 'smooth' : 'auto'}); }catch(_){} };
  f.addEventListener('load', () => {
    fit(); try{ new ResizeObserver(fit).observe(f.contentDocument.body); }catch(_){}
    setTimeout(() => { fit(); goTo(decodeURIComponent(location.hash.slice(1)), false); }, 300);
    try{ f.contentDocument.addEventListener('click', e => {
      // docs with chapter tabs (Advertising, Listing) switch chapter in place: keep the chapter in this
      // page's link and bring the reader back to the top of the document
      const before = f.contentWindow.location.hash;
      setTimeout(() => { try{ const h = f.contentWindow.location.hash; if (h === before) return;
        history.replaceState(null, '', location.pathname + location.search + h);
        if (f.getBoundingClientRect().top < 0) window.scrollTo({top:f.getBoundingClientRect().top + scrollY - 76}); }catch(_){} }, 0);
      const a = e.target.closest('a[href^="#"]'); if (!a) return;
      e.preventDefault(); const id = a.getAttribute('href').slice(1);
      history.replaceState(null, '', location.pathname + location.search + '#' + id); goTo(id, true);
    }); }catch(_){}
  });
}
PAGES.handbook.after = () => {
  const h = HANDBOOKS.find(x => x.id === PARAMS.get('id')), f = document.getElementById('docFrame');
  const doc = h && h.docs && f && h.docs.find(d => f.getAttribute('src').split('#')[0] === d.src);
  if (doc){ document.getElementById('dlHtml').onclick = e => downloadDocHtml(doc, e.currentTarget); document.getElementById('dlPdf').onclick = () => printDoc(doc); }
  fitDocFrame(); return document.querySelectorAll('.toc a').forEach(a => a.onclick = () => { document.getElementById(a.dataset.sec).scrollIntoView({behavior:'smooth', block:'start'}); document.querySelectorAll('.toc a').forEach(x => x.classList.toggle('on', x === a)); }); };

/* ---------- KNOWLEDGE: GLOSSARY ---------- */
// term → [handbook, doc, link label] in the Knowledge Hub
const TERM_DOC = Object.assign(
  Object.fromEntries(['BTR', 'Retention fee', 'Sell-through'].map(t => [t, ['inventory', 'btr', 'Inventory handbook · Born To Run']])),
  Object.fromEntries(['ETA', 'Sellable', 'DOC', 'Lost sales'].map(t => [t, ['inventory', 'eta', 'Inventory handbook · ETA Sellable']])),
  Object.fromEntries(['Lifecycle', 'NPD', 'Decline', 'Withdrawal', 'Obsoleted', 'Permanently unavailable'].map(t => [t, ['channels', 'lifecycle', 'Channels handbook · Product Lifecycle & Withdrawal']])));
const TERMS = [
  ['ACOS','Advertising Cost of Sales','Chi phí quảng cáo ÷ doanh thu từ quảng cáo. Thấp hơn = hiệu quả hơn.','Spend $200, ad sales $1,000 → ACOS 20%.',['TACOS','ROAS'],'Ads'],
  ['ASIN','Amazon Standard Identification Number','Mã 10 ký tự Amazon gán cho mỗi sản phẩm/variation. Một SKU có thể gắn nhiều ASIN.','B0C1X2Y3Z4',['SKU'],'Listing'],
  ['A+ Content','Enhanced Brand Content','Phần mô tả mở rộng có hình ảnh/bảng so sánh dưới listing, giúp tăng CR.','',['CR'],'Listing'],
  ['Base target','Target cơ sở','Mục tiêu tháng đã cam kết. Dashboard có toggle Base / Stretch.','',['Stretch target'],'Sales'],
  ['BD','Best Deal','Deal chạy nhiều ngày (thường 7–14 ngày), hiển thị trên trang Deals.','',['LD','Coupon'],'Promotion'],
  ['BSR','Best Sellers Rank','Thứ hạng bán chạy trong category; cập nhật theo giờ.','',['GV'],'Market'],
  ['BTR','Born To Run','Chương trình Vendor: Amazon nhận hàng mới với điều kiện bán hết trong Sell-through Period, nếu không chịu Retention Fee.','',['Sell-through','Retention fee'],'Vendor'],
  ['Buy Box','Featured Offer','Ô “Add to Cart” chính. Mất Buy Box là mất phần lớn doanh số.','',['Daily Market'],'Market'],
  ['CM3','Contribution Margin 3','Lợi nhuận đóng góp sau COGS, phí kênh, logistics và marketing.','',['GMV'],'Finance'],
  ['Coupon','Coupon','Giảm giá dạng clip-coupon hiển thị dưới giá.','',['BD','LD'],'Promotion'],
  ['CR','Conversion Rate','Units ÷ Glance views (lượt xem trang).','157 units / 1,328 GV = 11.8%',['GV'],'Sales'],
  ['DI','Direct Import','Vendor: Amazon nhập trực tiếp từ nhà máy, nhận hàng tại cảng gốc.','',['DS','FBA'],'Channel'],
  ['Decline','Lifecycle Decline','Sản phẩm Normal có hiệu quả kinh doanh đi xuống, cần review và kịp thời ra quyết định.','',['Lifecycle','Withdrawal'],'Lifecycle'],
  ['DOC','Days of Cover','Số ngày tồn kho đủ bán theo tốc độ 7 ngày gần nhất.','Tồn 700, bán 50/ngày → DOC 14.',['OOS'],'Inventory'],
  ['DS','Direct Sourcing / Domestic','Vendor: Amazon mua hàng đã nằm trong kho Mỹ của Yes4All.','',['DI'],'Channel'],
  ['ETA','Estimated Time of Arrival','Ngày hàng dự kiến sellable. Logic 4 chặng: cảng → kho → Amazon → sellable.','',['Sellable'],'Inventory'],
  ['FBA','Fulfilled by Amazon','Seller gửi hàng vào kho Amazon, Amazon giao hàng.','',['FBM'],'Channel'],
  ['FBM','Fulfilled by Merchant','Seller tự giao hàng từ kho riêng / 3PL.','',['FBA'],'Channel'],
  ['GMV','Gross Merchandise Value','Tổng giá trị hàng bán (giá × units), chưa trừ phí.','',['CM3'],'Sales'],
  ['GV','Glance Views','Lượt xem trang chi tiết sản phẩm.','',['CR'],'Sales'],
  ['Lifecycle','Product Lifecycle','Trạng thái vòng đời sản phẩm, còn 5 loại: NPD, Normal, Decline, Withdrawal, Obsoleted. Quản lý theo cặp Country × Platform (VD: US _ Amazon).','',['NPD','Decline','Withdrawal','Obsoleted'],'Lifecycle'],
  ['LD','Lightning Deal','Deal ngắn (4–12 giờ), giới hạn số lượng.','',['BD'],'Promotion'],
  ['Lost sales','Doanh số mất','Units target không bán được vì tồn + hàng về không đủ.','',['OOS','ETA'],'Inventory'],
  ['AMS','Average Monthly Sales','Số units bán trung bình 1 tháng. AMS 3M: lấy 90 ngày gần nhất có số bán, bỏ các ngày nghi hết hàng (dưới 15% trung vị của SKU), trung bình × 30. SKU mới bán thì tính từ ngày đầu tiên có bán.','',['MOC'],'Inventory'],
  ['MOC','Months of Cover','Số tháng tồn kho đủ bán: tồn (SALABLE Y4A + AMZ) ÷ AMS 3M. MOC < 1 = hết hàng trong khoảng 4 tuần.','Tồn 62, AMS 3M 93 → MOC 0.67 (≈ 20 ngày).',['AMS','OOS'],'Inventory'],
  ['MTD','Month to Date','Lũy kế từ đầu tháng tới hôm nay.','',['WoW'],'Sales'],
  ['NPD','New Product Development','Lifecycle của sản phẩm mới kinh doanh dưới 1 năm (thay cho Introduction và 1st year Growth).','',['Lifecycle'],'Lifecycle'],
  ['Obsoleted','Lifecycle Obsoleted','Sản phẩm vi phạm patent hoặc chất lượng kém, không thể lưu thông trên thị trường. End status; không đi theo quy trình Withdrawal.','',['Lifecycle','Withdrawal'],'Lifecycle'],
  ['OOS','Out of Stock','Hết hàng sellable trên Amazon.','',['DOC'],'Inventory'],
  ['OPR','Optimal Price Range','Khoảng giá bán chuẩn của SKU (thấp – cao). Trang chủ báo SKU có giá Buy Box nằm ngoài khoảng này.','OPR $21.99 – $23.99, Buy Box $39.99 → cao hơn $16.00.',['Buy Box'],'Pricing'],
  ['Parent ASIN','ASIN cha (variation family)','ASIN gom các biến thể (màu, size) thành một listing. Child ASIN rời parent = listing bị bung.','',['ASIN'],'Listing'],
  ['PBDD','Prime Big Deal Days','Sự kiện deal tháng 10 dành cho Prime member; dashboard bật Live race.','',['LD'],'Promotion'],
  ['Permanently unavailable','Khóa kênh vĩnh viễn','Trạng thái ASIN trên một vendor code (DS / WH / DI / INT): kênh không nhận PO nữa. Khác với listing: listing vẫn có thể Active để bán hết tồn.','Chỉ còn tồn ở Amazon (US1): listing Active, DS / WH / DI đều Permanently unavailable.',['Withdrawal'],'Lifecycle'],
  ['PIC','Person in Charge','Người phụ trách một group / product line.','',[],'Team'],
  ['PO','Purchase Order','Đơn đặt hàng của Amazon (Vendor) gửi Yes4All.','',['ETA'],'Vendor'],
  ['Retention fee','Phí lưu giữ BTR','Phí Yes4All trả nếu offer BTR không bán đủ trong Sell-through Period.','',['BTR'],'Vendor'],
  ['ROAS','Return on Ad Spend','Doanh thu quảng cáo ÷ chi phí = 1 / ACOS.','',['ACOS'],'Ads'],
  ['Sellable','Tồn bán được','Hàng đã nhận vào kho Amazon và có thể bán.','',['ETA'],'Inventory'],
  ['Sell-through','Sell-through Period','Khoảng thời gian BTR yêu cầu bán hết lượng submit.','',['BTR'],'Vendor'],
  ['SKU','Stock Keeping Unit','Mã hàng nội bộ Yes4All (VD: DXD3).','',['ASIN'],'Listing'],
  ['SPT','Spreetail','Kênh bán qua đối tác Spreetail; mặc định bị loại khỏi Inventory.','',[],'Channel'],
  ['Stretch target','Target mở rộng','Mục tiêu cao hơn Base để thúc đẩy team.','',['Base target'],'Sales'],
  ['TACOS','Total ACOS','Chi phí quảng cáo ÷ tổng GMV (cả organic).','',['ACOS'],'Ads'],
  ['Withdrawal','Lifecycle Withdrawal','Sản phẩm mất khả năng kinh doanh và sinh lợi như kỳ vọng nhưng còn hàng cần xả, ngưng kinh doanh. End status: ngừng nhập bổ sung, giữ listing Active tới khi hết tồn; kênh bật / khóa theo Inventory Scenario Matrix.','',['Lifecycle','Permanently unavailable'],'Lifecycle'],
  ['WoW','Week over Week','So sánh với tuần trước.','',['MTD','YoY'],'Sales'],
  ['YoY','Year over Year','So sánh với cùng kỳ năm trước.','',['WoW'],'Sales'],
];
PAGES.glossary = () => {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const has = new Set(TERMS.map(t => t[0][0].toUpperCase()));
  const tags = [...new Set(TERMS.map(t => t[5]))].sort();
  return header('Knowledge Hub', 'Từ điển thuật ngữ', `${TERMS.length} thuật ngữ Amazon và của team · Câu hỏi thường gặp: <a href="qa.html">Q&A</a>`,
    `<input type="search" id="gSearch" placeholder="Tìm: ACOS, tồn kho, deal…" style="width:260px"><button class="btn pri">${svg('plus')}Thêm thuật ngữ</button>`) + `
  <div class="filters" id="gTags"><span class="chip neu" style="cursor:pointer;background:var(--navy);color:#fff" data-tag="">Tất cả</span>${tags.map(t => `<span class="chip neu" style="cursor:pointer" data-tag="${t}">${t}</span>`).join('')}</div>
  <div class="az" id="az">${letters.map(l => `<button ${has.has(l) ? '' : 'disabled'} data-l="${l}">${l}</button>`).join('')}</div>
  <div id="gList"></div>`;
};
PAGES.glossary.after = () => {
  let q = '', tag = '';
  const draw = () => {
    const ql = q.trim().toLowerCase();
    const hl = s => ql ? esc(s).replace(new RegExp('(' + ql.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>') : esc(s);
    const list = TERMS.filter(t => (!tag || t[5] === tag) && (!ql || (t[0] + ' ' + t[1] + ' ' + t[2]).toLowerCase().includes(ql))).sort((a, b) => a[0].localeCompare(b[0]));
    let h = '', cur = '';
    list.forEach(t => { const L = t[0][0].toUpperCase(); if (L !== cur){ cur = L; h += `<div class="letter" id="L-${L}">${L}</div>`; }
      h += `<details class="term" id="T-${t[0].replace(/\W/g, '')}" ${ql && list.length <= 3 ? 'open' : ''}><summary><b>${hl(t[0])}</b><span class="full">${hl(t[1])}</span><span class="chip neu">${t[5]}</span></summary><div class="bd"><p>${hl(t[2])}</p>${t[3] ? `<div class="ex"><b>Ví dụ:</b> ${esc(t[3])}</div>` : ''}${t[4].length ? `<div class="rel">Liên quan: ${t[4].map(r => `<a data-term="${r}">${r}</a>`).join('')}</div>` : ''}${TERM_DOC[t[0]] ? `<div class="rel">${svg('book', 'width="13" height="13" style="vertical-align:-2px"')} Đọc thêm: <a href="${docUrl(TERM_DOC[t[0]][0], TERM_DOC[t[0]][1])}" style="cursor:pointer">${TERM_DOC[t[0]][2]}</a></div>` : ''}</div></details>`; });
    document.getElementById('gList').innerHTML = h || `<div class="card" style="text-align:center;color:var(--muted)">Chưa có thuật ngữ “${esc(q)}”. <a href="#" style="color:var(--orange-ink);font-weight:700">Đề xuất thêm</a> hoặc hỏi AI ở góc phải.</div>`;
  };
  draw();
  document.getElementById('gSearch').oninput = e => { q = e.target.value; draw(); };
  document.getElementById('gTags').onclick = e => { const c = e.target.closest('[data-tag]'); if (!c) return; tag = c.dataset.tag;
    document.querySelectorAll('#gTags .chip').forEach(x => { const on = x === c; x.style.background = on ? 'var(--navy)' : ''; x.style.color = on ? '#fff' : ''; }); draw(); };
  document.getElementById('az').onclick = e => { const b = e.target.closest('button'); if (!b || b.disabled) return; const t = document.getElementById('L-' + b.dataset.l); if (t) window.scrollTo({top:t.getBoundingClientRect().top + scrollY - 120, behavior:'smooth'}); };
  document.getElementById('gList').onclick = e => { const a = e.target.closest('[data-term]'); if (!a) return; openTerm(a.dataset.term); };
  if (pendingTerm){ const t = pendingTerm; pendingTerm = null; setTimeout(() => openTerm(t), 50); }
};
let pendingTerm = PARAMS.get('term');
function openTerm(name){
  const el = document.getElementById('T-' + name.replace(/\W/g, '')); if (!el) return;
  el.open = true; window.scrollTo({top:el.getBoundingClientRect().top + scrollY - 130, behavior:'smooth'});
}

/* ---------- KNOWLEDGE: Q&A ---------- */
// Frequently asked questions, by topic. a = answer (HTML), go = links [label, href].
const QA_TOPICS = ['Dashboard & số liệu', 'Cảnh báo SKU', 'Tồn kho', 'Tài khoản & portal'];
const QA = [
  {t:'Dashboard & số liệu', q:'Số bán trên dashboard tính theo giờ nào, cập nhật khi nào?',
   a:'Số bán theo <b>ngày giờ Mỹ (Pacific, Los Angeles)</b>, đúng như file sales. File hourly được nạp tự động mỗi giờ, file daily (có Ordered GMV thật) chốt lại các ngày trước. Trang chủ ghi rõ "Số tới hết ngày …" để biết số đang tới đâu.', go:[['Mở Tracking Target', 'tracking-target.html']]},
  {t:'Dashboard & số liệu', q:'Vì sao tôi chỉ thấy sản phẩm của mình?',
   a:'Tài khoản PIC chỉ xem sản phẩm có PIC là mình (cột PIC trong follow-up). Quản lý / leader xem cả team và chọn xem theo từng PIC. Nếu thấy thiếu sản phẩm, kiểm tra cột PIC của SKU đó trong file follow-up.'},
  {t:'Dashboard & số liệu', q:'Base target và Stretch target khác nhau thế nào?',
   a:'<b>Base</b> là target tháng đã cam kết, trang chủ và tiến độ tháng dùng Base. <b>Stretch</b> là mức cao hơn để thúc team; Tracking Target có nút chuyển Base / Stretch.', go:[['Thuật ngữ Base target', 'glossary.html?term=Base%20target']]},
  {t:'Dashboard & số liệu', q:'CM3 trên trang chủ có phải số chốt không?',
   a:'Không, đó là <b>ước tính</b>: units × CM3 / unit (cost stack của SKU) − (Ads × 0.985 + Promo). SKU chưa có cost stack thì không tính, trang chủ ghi số SKU có cost stack trên tổng số SKU.'},
  {t:'Cảnh báo SKU', q:'Ô "Sắp hết hàng" đếm những SKU nào?',
   a:'SKU có lifecycle <b>Normal, Introduction hoặc Turnkey</b> và <b>MOC < 1</b> (hết hàng trong khoảng 4 tuần). SKU Inactive, Withdrawal, Obsoleted không tính vì không cần theo dõi tồn nữa. Tồn = SALABLE Y4A + AMZ, AMS 3M tính giống Inventory Tracking.', go:[['Thuật ngữ MOC', 'glossary.html?term=MOC']]},
  {t:'Cảnh báo SKU', q:'Ineligible Ads lấy dữ liệu từ đâu?',
   a:'Từ file cào hằng ngày "Ineligible adgroup -- INELIGIBLE ASIN", Power Automate gửi lên Supabase mỗi ngày. Chỉ giữ ASIN của team. Ô đỏ đếm ASIN ở trạng thái <b>INELIGIBLE</b> (ads không chạy được); các trạng thái khác như AD_PAUSED hiện thêm bên dưới.'},
  {t:'Cảnh báo SKU', q:'"Giá lệch OPR" so với giá nào?',
   a:'Giá <b>Buy Box hiện tại</b> do Keepa đọc mỗi giờ, so với <b>Optimal Price Range</b> (giá thấp – cao) của SKU. Cao hơn mép trên = <span class="up">▲</span>, thấp hơn mép dưới = <span class="dn">▼</span>; số lệch tính tới mép gần nhất. SKU chưa có OPR thì chưa so được.', go:[['Thuật ngữ OPR', 'glossary.html?term=OPR']]},
  {t:'Cảnh báo SKU', q:'Listing "bị bung" là gì, xử lý thế nào?',
   a:'Mỗi child ASIN có một parent ASIN đã chốt. Khi Keepa thấy child không còn parent hoặc sang parent khác, ô "Bung listing" báo cho tới khi listing được gộp lại. Nếu thay đổi là cố ý, leader bấm <b>Chốt parent mới</b> trong danh sách.', go:[['Thuật ngữ Parent ASIN', 'glossary.html?term=Parent%20ASIN']]},
  {t:'Tồn kho', q:'MOC và DOC khác nhau thế nào?',
   a:'<b>MOC</b> (Months of Cover) = tồn ÷ AMS 3M, nhìn theo tháng, dùng cho cảnh báo hết hàng. <b>DOC</b> (Days of Cover) = số ngày tồn đủ bán theo tốc độ 7 ngày gần nhất, nhạy hơn với biến động ngắn hạn.', go:[['Mở Inventory Tracking', 'inventory-tracking.html']]},
  {t:'Tồn kho', q:'BTR là gì, khi nào bị Retention fee?',
   a:'BTR (Born To Run) là chương trình Vendor: Amazon nhận hàng mới với điều kiện bán hết trong Sell-through Period; không bán đủ thì Yes4All chịu Retention fee.', go:[['Handbook BTR', 'handbooks.html?id=btr'], ['Mở BTR Tracking', 'btr-tracking.html']]},
  {t:'Tài khoản & portal', q:'Tìm nhanh một trang, người hay thuật ngữ?',
   a:'Bấm ô tìm kiếm trên cùng hoặc <b>Ctrl K</b> (Mac: ⌘ K), gõ tên trang, tên người, thuật ngữ hay handbook.'},
  {t:'Tài khoản & portal', q:'Quên mật khẩu hoặc tài khoản bị khóa?',
   a:'Liên hệ quản lý team để được đặt lại. Tài khoản mới dùng mật khẩu chung sẽ được yêu cầu đổi mật khẩu ở lần đăng nhập đầu.'},
];
PAGES.qa = () => header('Knowledge Hub', 'Q&A · Hỏi đáp', `${QA.length} câu hỏi thường gặp · Tra thêm ở <a href="glossary.html">Từ điển</a>`,
    `<input type="search" id="qaSearch" placeholder="Tìm câu hỏi: MOC, OPR, target…" style="width:260px">`) + `
  <div class="filters" id="qaTags"><span class="chip neu on" data-t="">Tất cả</span>${QA_TOPICS.map(t => `<span class="chip neu" data-t="${t}">${t}</span>`).join('')}</div>
  <div id="qaList"></div>`;
PAGES.qa.after = () => {
  let q = '', topic = '';
  const draw = () => {
    const ql = q.trim().toLowerCase();
    const strip = h => h.replace(/<[^>]+>/g, '');
    const list = QA.filter(x => (!topic || x.t === topic) && (!ql || (x.q + ' ' + strip(x.a)).toLowerCase().includes(ql)));
    document.getElementById('qaList').innerHTML = QA_TOPICS.filter(t => list.some(x => x.t === t)).map(t => `<div class="letter qa-h">${t}</div>` +
      list.filter(x => x.t === t).map(x => `<details class="term qa" ${ql && list.length <= 2 ? 'open' : ''}><summary><b>${esc(x.q)}</b></summary><div class="bd"><p>${x.a}</p>${x.go ? `<div class="rel">${x.go.map(([l, h]) => `<a href="${h}">${l} →</a>`).join('')}</div>` : ''}</div></details>`).join('')).join('')
      || `<div class="card" style="text-align:center;color:var(--muted)">Chưa có câu hỏi nào khớp “${esc(q)}”. Thử <a href="glossary.html">Từ điển</a> hoặc hỏi AI ở góc phải.</div>`;
  };
  draw();
  document.getElementById('qaSearch').oninput = e => { q = e.target.value; draw(); };
  document.getElementById('qaTags').onclick = e => { const c = e.target.closest('[data-t]'); if (!c) return; topic = c.dataset.t;
    document.querySelectorAll('#qaTags .chip').forEach(x => x.classList.toggle('on', x === c)); draw(); };
};

/* ---------- Command palette ---------- */
const CMD = [
  {g:'Trang', t:'Trang chủ', s:'Portal', href:'index.html'},
  ...DASH_TABS.concat(DEAL_TABS).map(t => ({g:'Dashboard', t:t.label, s:t.d, href:DASH_PAGE[t.tab]})),
  {g:'Dashboard', t:'Market', s:'Thị trường & đối thủ', href:DASH_PAGE.mk},
  ...FLAT.filter(f => !isDash(f.href) && f.id !== 'home').map(f => ({g:'Trang', t:f.label, s:f.parent ? f.parent.label : '', href:f.href})),
  ...PEOPLE.map(p => ({g:'Người', t:p.name, s:p.role, person:p.id})),
  ...TERMS.map(t => ({g:'Thuật ngữ', t:t[0] + ' — ' + t[1], s:t[5], term:t[0]})),
  ...QA.map(x => ({g:'Q&A', t:x.q, s:x.t, href:'qa.html'})),
  ...HANDBOOKS.map(h => ({g:'Handbook', t:h.t, s:'Knowledge Hub', href:'handbooks.html?id=' + h.id})),
  ...HANDBOOKS.flatMap(h => (h.docs || []).map(d => ({g:'Handbook', t:d.t, s:h.t + ' handbook', href:docUrl(h.id, d.id)}))),
  ...HANDBOOKS.flatMap(h => (h.cats || []).map(c => ({g:'Handbook', t:c.t, s:h.t + ' handbook · danh mục', href:`handbooks.html?id=${h.id}&cat=${c.id}`}))),
];
// Update target, Chỉnh PIC (leader and manager) and Chỉnh SKU (they and the PICs) are in the account menu (renderUser) and, once the login says who this is, in Ctrl K
function addSetupCmd(){
  const add = [];
  if (ttIsLead()) add.push({g:'Dashboard', t:'Update target', s:'Tải file mẫu, thay target tháng', href:DASH_PAGE.up}, {g:'Dashboard', t:'Chỉnh PIC', s:'Đổi PIC, thêm, gộp, xóa Product Line', href:DASH_PAGE.pic});
  if (ttIsLead() || ttMyPic()) add.push({g:'Dashboard', t:'Chỉnh SKU', s:ttIsLead() ? 'Đổi lifecycle, tên, ASIN; thêm, xóa SKU' : 'Đổi lifecycle SKU của mình', href:DASH_PAGE.sku});
  CMD.splice(CMD.findIndex(c => c.href === DASH_PAGE.mk), 0, ...add);
}
let cmdSel = 0, cmdList = [];
function openCmd(){ document.getElementById('cmd').classList.add('on'); const i = document.getElementById('cmdIn'); i.value = ''; drawCmd(''); setTimeout(() => i.focus(), 10); }
function closeCmd(){ document.getElementById('cmd').classList.remove('on'); }
function drawCmd(q){
  const ql = q.toLowerCase();
  cmdList = CMD.filter(c => !ql || (c.t + ' ' + c.s).toLowerCase().includes(ql)).slice(0, 40); cmdSel = 0;
  let h = '', g = '';
  cmdList.forEach((c, i) => { if (c.g !== g){ g = c.g; h += `<div class="gh">${g}</div>`; } h += `<div class="r ${i === 0 ? 'on' : ''}" data-i="${i}">${esc(c.t)}<small>${esc(c.s)}</small></div>`; });
  document.getElementById('cmdRes').innerHTML = h || '<div style="padding:16px;color:var(--muted)">Không có kết quả.</div>';
}
function runCmd(c){ closeCmd(); if (!c) return;
  if (c.person) return openPerson(c.person);
  if (c.term){ if (PAGE === 'glossary') return openTerm(c.term); location.href = 'glossary.html?term=' + encodeURIComponent(c.term); return; }
  if (c.blank) return window.open(c.href, '_blank');
  location.href = c.href; }

/* ---------- Boot ---------- */
(function boot(){
  const t = localStorage.getItem('tt-theme'); if (t) document.documentElement.dataset.theme = t;
  shell();
  document.addEventListener('click', e => {
    const h = e.target.closest('[data-href]'); if (h){ e.preventDefault(); location.href = h.dataset.href; return; }
    const per = e.target.closest('[data-person]'); if (per && !e.target.closest('[data-tog]')){ openPerson(per.dataset.person); return; }
    if (e.target.closest('[data-close]') || e.target.id === 'scrim') closeDrawer();
  });
  document.getElementById('openCmd').onclick = openCmd;
  document.getElementById('cmdIn').oninput = e => drawCmd(e.target.value);
  document.getElementById('cmdRes').onclick = e => { const r = e.target.closest('[data-i]'); if (r) runCmd(cmdList[+r.dataset.i]); };
  document.getElementById('cmd').onclick = e => { if (e.target.id === 'cmd') closeCmd(); };
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){ e.preventDefault(); openCmd(); return; }
    if (e.key === 'Escape'){ closeCmd(); closeDrawer(); return; }
    if (!document.getElementById('cmd').classList.contains('on')) return;
    const rows = document.querySelectorAll('#cmdRes .r');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp'){ e.preventDefault(); cmdSel = (cmdSel + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; rows.forEach((r, i) => r.classList.toggle('on', i === cmdSel)); rows[cmdSel] && rows[cmdSel].scrollIntoView({block:'nearest'}); }
    if (e.key === 'Enter') runCmd(cmdList[cmdSel]);
  });

  const render = () => {
    const key = PAGE === 'handbooks' && PARAMS.get('id') ? 'handbook' : PAGE;
    const arg = PARAMS.get('id');
    document.getElementById('page').innerHTML = PAGES[key](arg);
    if (PAGES[key].after) PAGES[key].after(arg);
    document.title = (FLAT.find(f => f.id === PAGE) || {label:'Trang chủ'}).label + ' · TusTeam Portal';
  };
  // Same login as the dashboard: one Supabase session kept in this browser.
  if (!window.supabase || !window.ttRequireLogin){
    document.getElementById('page').innerHTML = '<div class="card">Không tải được thư viện đăng nhập (supabase-js). Kiểm tra kết nối mạng rồi tải lại trang.</div>';
    return;
  }
  // persistSession: logged in once per browser, shared with the dashboard pages, until "Đăng xuất"
  const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {auth:{persistSession:true, autoRefreshToken:true, storage:window.localStorage}});
  ttRequireLogin(sb).then(async user => { if (!user) return; addSetupCmd(); renderUser(); await loadLines(sb, loadTeamInfo(sb)); render(); });
})();
