/* =====================================================================
   TEAM PORTFOLIO — who runs which Product Line (people.html).
   Live data, read after login with the same Supabase session as the rest of the site:
     skus (pic, main_pl, asin) · sales_daily (GMV, last 30 days + month to date) · targets_monthly (this month)
     keepa_products (image of the ASIN)  →  the picture of a Product Line is its key SKU: the best seller (GMV 30d) that has an image.
   Two views: "Theo người" (a card per person with their Product Line shelf) and "Theo Product Line" (a mosaic of
   pictures, the owner's photo on each tile). Choosing a person in the roster narrows the first view and dims the second.
   Inactived SKUs are left out, as on every dashboard tab.
   Depends on portal.js (hiddenSku, PEOPLE, P, avatar, photoImg, esc, svg, openPerson, closeDrawer) at call time only.
===================================================================== */
'use strict';
window.TEAM = (function(){
  const IMG = (i, s) => i ? `https://m.media-amazon.com/images/I/${encodeURIComponent(String(i).replace(/\.[a-z]+$/i, ''))}._SL${s || 300}_.jpg` : '';
  const money = v => !(v > 0) ? '$0' : v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e4 ? '$' + Math.round(v / 1e3) + 'K' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'K' : '$' + Math.round(v);
  const pc = v => !isFinite(v) ? '—' : (v * 100).toFixed(v < .1 && v > 0 ? 1 : 0) + '%';
  const nf = v => Math.round(v).toLocaleString('en-US');
  const E = s => (typeof esc === 'function' ? esc(s) : String(s).replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c])));
  const ic = k => (typeof svg === 'function' ? svg(k, 'width="16" height="16"') : '');

  let sbRef = null, D = null, root = null;
  const S = {view: localStorage.getItem('tt-team-view') || 'person', pick: '', enter: true};

  async function pageAll(sb, table, sel, order, f){
    const out = [];
    for (let from = 0; ; from += 1000){
      let q = sb.from(table).select(sel); if (f) q = f(q);
      const {data, error} = await q.order(order).range(from, from + 999);
      if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }

  /* ---------- data ---------- */
  const pad = n => String(n).padStart(2, '0');
  async function load(sb){
    const now = new Date(), ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const d30 = ymd(new Date(now.getTime() - 30 * 864e5)), m0 = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
    const from = d30 < m0 ? d30 : m0;
    const [skus, sales, tgt, kp] = await Promise.all([
      pageAll(sb, 'skus', 'sku,asin,pic,main_pl,asin_status,product_name,lifecycle', 'sku'),
      pageAll(sb, 'sales_daily', 'id,sku,date,gmv', 'id', q => q.gte('date', from)),
      pageAll(sb, 'targets_monthly', 'id,sku,target_gmv', 'id', q => q.eq('month', m0)),
      pageAll(sb, 'keepa_products', 'asin,image', 'asin'),
    ]);
    const g30 = {}, mtd = {}, tg = {}; let last = '';
    sales.forEach(r => { const g = +r.gmv || 0; if (r.date >= d30) g30[r.sku] = (g30[r.sku] || 0) + g; if (r.date >= m0){ mtd[r.sku] = (mtd[r.sku] || 0) + g; if (r.date > last) last = r.date; } });
    tgt.forEach(r => { tg[r.sku] = (tg[r.sku] || 0) + (+r.target_gmv || 0); });
    const img = new Map(kp.filter(k => k.image).map(k => [k.asin, k.image]));
    const whoOf = pic => { const p = PEOPLE.find(x => x.pic === pic || (x.info && x.info.pic_name === pic)); return p ? p.id : ''; };
    const rows = skus.filter(s => s.main_pl && !hiddenSku(s)).map(s => ({sku:s.sku, asin:s.asin, pl:s.main_pl, who:whoOf(s.pic), pic:s.pic || '', name:s.product_name || '',
      active:!s.asin_status || /active/i.test(s.asin_status), g30:g30[s.sku] || 0, mtd:mtd[s.sku] || 0, tgt:tg[s.sku] || 0, img:img.get(s.asin) || ''}));

    const plMap = new Map();
    rows.forEach(r => { let o = plMap.get(r.pl); if (!o) plMap.set(r.pl, o = {pl:r.pl, skus:[], g30:0, mtd:0, tgt:0, owners:{}});
      o.skus.push(r); o.g30 += r.g30; o.mtd += r.mtd; o.tgt += r.tgt;
      const w = r.who || '?'; const ow = o.owners[w] || (o.owners[w] = {who:w, n:0, g30:0, mtd:0, tgt:0}); ow.n++; ow.g30 += r.g30; ow.mtd += r.mtd; ow.tgt += r.tgt; });
    const pls = [...plMap.values()].map(o => {
      o.skus.sort((a, b) => b.g30 - a.g30);
      o.key = o.skus.find(s => s.img) || o.skus[0];
      o.imgId = (o.skus.find(s => s.img) || {}).img || '';
      o.ownerList = Object.values(o.owners).sort((a, b) => b.g30 - a.g30 || b.n - a.n);
      o.owner = o.ownerList[0].who;                       // the one with the most GMV (ties: the most SKUs)
      o.shared = o.ownerList.length > 1;
      return o;
    }).sort((a, b) => b.g30 - a.g30 || b.skus.length - a.skus.length);
    const total = pls.reduce((t, o) => t + o.g30, 0), totalMtd = pls.reduce((t, o) => t + o.mtd, 0), totalTgt = pls.reduce((t, o) => t + o.tgt, 0);
    const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const day = last ? +last.slice(8, 10) : now.getDate();
    D = {pls, rows, total, totalMtd, totalTgt, pace:day / dim, day, dim, last, d30};
    return D;
  }

  // numbers of one person: only the SKUs they own (a Product Line shared by two people counts each one's part)
  function ofPerson(id){
    const mine = D.rows.filter(r => r.who === id);
    const shelf = D.pls.map(o => { const ow = o.owners[id]; return ow ? {o, n:ow.n, g30:ow.g30, mtd:ow.mtd, tgt:ow.tgt} : null; }).filter(Boolean).sort((a, b) => b.g30 - a.g30 || b.n - a.n);
    return {id, n:mine.filter(r => r.active).length, all:mine.length, g30:mine.reduce((t, r) => t + r.g30, 0), mtd:mine.reduce((t, r) => t + r.mtd, 0), tgt:mine.reduce((t, r) => t + r.tgt, 0), shelf};
  }
  const team = id => [id, ...PEOPLE.filter(p => p.reports === id).flatMap(p => team(p.id))];
  function ofTeam(id){
    const ids = team(id).filter(x => x !== id), parts = ids.map(ofPerson);
    const pl = new Set(parts.flatMap(p => p.shelf.map(s => s.o.pl)));
    return {ids, n:parts.reduce((t, p) => t + p.n, 0), g30:parts.reduce((t, p) => t + p.g30, 0), mtd:parts.reduce((t, p) => t + p.mtd, 0), tgt:parts.reduce((t, p) => t + p.tgt, 0), pls:pl.size};
  }
  const plsOf = id => D ? ofPerson(id).shelf.map(s => ({pl:s.o.pl, img:IMG(s.o.imgId, 200), g30:s.g30, n:s.n})) : null;

  /* ---------- pieces ---------- */
  const status = (mtd, tgt) => { if (!(tgt > 0)) return {k:'neu', v:null}; const r = mtd / tgt, ratio = r / Math.max(D.pace, .05);
    return {k: ratio >= 1 ? 'good' : ratio >= .85 ? 'warn' : 'crit', v:r}; };
  function ring(mtd, tgt, size){
    const st = status(mtd, tgt), R = 24, C = 2 * Math.PI * R, v = st.v == null ? 0 : Math.min(1, st.v);
    return `<div class="tm-ring ${st.k}" style="--sz:${size || 64}px" title="${st.v == null ? 'Chưa có target tháng này' : `GMV tháng này ${money(mtd)} / target ${money(tgt)} (kỳ vọng tới ngày ${D.day}: ${pc(D.pace)})`}">
      <svg viewBox="0 0 60 60" aria-hidden="true"><circle class="bg" cx="30" cy="30" r="${R}"/><circle class="fg" cx="30" cy="30" r="${R}" stroke-dasharray="${(C * v).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 30 30)"/></svg>
      <b>${st.v == null ? '—' : pc(st.v)}</b></div>`;
  }
  // the placeholder icon sits underneath: it shows while the picture loads, if the SKU has none, or if it fails
  // the first screenful loads at once, the rest lazily
  const thumb = (o, size, eager) => `<span class="tm-noimg">${ic('box')}</span>` + (o.imgId
    ? `<img src="${IMG(o.imgId, size > 120 ? 300 : 200)}" alt="${E(o.pl)} — SKU ${E(o.key.sku)}" width="${size}" height="${size}" ${eager ? '' : 'loading="lazy" '}decoding="async" onerror="this.style.display='none'">` : '');
  const ownerDot = (id, size) => { const p = P[id]; return p ? avatar(p, size) : `<div class="av tm-unk" style="width:${size}px;height:${size}px;font-size:${Math.round(size * .4)}px">?</div>`; };
  const accent = id => (P[id] ? P[id].c[0] : '#8C96A4');

  // a Product Line tile on a person's shelf
  function shelfTile(s, maxG, i){
    const o = s.o, w = maxG > 0 ? Math.max(.04, s.g30 / maxG) : 0;
    return `<button type="button" class="tm-pl ${s.g30 > 0 ? '' : 'idle'}" data-pl="${E(o.pl)}" style="--i:${i}" title="${E(o.pl)} · SKU chủ lực ${E(o.key.sku)}">
      <span class="tm-img">${thumb(o, 120, i < 8)}${o.shared ? `<span class="tm-sh" title="Chung với ${o.ownerList.map(x => (P[x.who] || {short:'?'}).short).join(', ')}">chung</span>` : ''}</span>
      <b>${E(o.pl)}</b>
      <small>${money(s.g30)} · ${s.n} SKU</small>
      <i class="tm-bar"><u style="width:${(w * 100).toFixed(0)}%"></u></i></button>`;
  }
  // a tile in the all-Product-Lines mosaic
  function mosaicTile(o, maxG, i){
    const w = maxG > 0 ? Math.max(.03, o.g30 / maxG) : 0, ac = accent(o.owner);
    const dim = S.pick && !o.ownerList.some(x => x.who === S.pick);
    return `<button type="button" class="tm-tile ${o.g30 > 0 ? '' : 'idle'} ${dim ? 'dim' : ''}" data-pl="${E(o.pl)}" style="--i:${Math.min(i, 24)};--ac:${ac}" title="${E(o.pl)} · SKU chủ lực ${E(o.key.sku)}">
      <span class="tm-img">${thumb(o, 200, i < 18)}
        <span class="tm-own">${o.ownerList.slice(0, 3).map((x, k) => `<span class="o${k}">${ownerDot(x.who, k ? 24 : 38)}</span>`).join('')}</span></span>
      <span class="tm-meta"><b>${E(o.pl)}</b>
        <span class="tm-sub"><em>${money(o.g30)}</em><small>${o.skus.length} SKU · ${(P[o.owner] || {short:'Chưa gán PIC'}).short}${o.shared ? ' +' + (o.ownerList.length - 1) : ''}</small></span>
        <i class="tm-bar"><u style="width:${(w * 100).toFixed(0)}%"></u></i></span></button>`;
  }
  const stack = ids => `<span class="tm-stack">${ids.map(id => `<span title="${E(P[id].name)}">${avatar(P[id], 30)}</span>`).join('')}</span>`;

  function leadCard(p){
    const t = ofTeam(p.id), kids = PEOPLE.filter(c => c.reports === p.id);
    return `<article class="tm-lead" style="--ac:${p.c[0]};--ac2:${p.c[1]}">
      <button type="button" class="tm-photo" data-person="${p.id}" aria-label="Xem hồ sơ ${E(p.name)}">${avatar(p, 72)}</button>
      <div class="tm-lead-b"><h3>${E(p.name)}</h3><div class="tm-role"><span class="gr">${p.grade}</span>${E(p.role)}</div>
        <div class="tm-lead-t">${stack(kids.map(k => k.id))}<span>${t.ids.length} người · ${t.pls} Product Line · <b>${money(t.g30)}</b> GMV 30 ngày</span></div></div>
      ${ring(t.mtd, t.tgt, 64)}</article>`;
  }
  function personCard(p, i){
    const m = ofPerson(p.id), maxG = m.shelf.length ? m.shelf[0].g30 : 0;
    const share = D.total > 0 ? m.g30 / D.total : 0;
    return `<article class="tm-card" style="--ac:${p.c[0]};--ac2:${p.c[1]};--i:${i}">
      <div class="tm-id"><div class="tm-band"></div>
        <button type="button" class="tm-photo" data-person="${p.id}" aria-label="Xem hồ sơ ${E(p.name)}">${avatar(p, 96)}</button>
        <h3>${E(p.name)}</h3><div class="tm-role"><span class="gr">${p.grade}</span>${E(p.role)}</div>
        <div class="tm-kp"><div><small>GMV 30 ngày</small><b>${money(m.g30)}</b></div><div><small>Tỷ trọng team</small><b>${pc(share)}</b></div><div><small>SKU active</small><b>${m.n}</b></div>
          <div class="tm-rg"><small>Target tháng</small>${ring(m.mtd, m.tgt, 56)}</div></div>
        ${p.extra ? `<div class="tm-extra">${ic('plus')}<span>${E(p.extra)}</span></div>` : ''}
        <div class="tags">${p.focus.map(t => `<span>${E(t)}</span>`).join('')}</div></div>
      <div class="tm-shelf"><div class="tm-shelf-h"><b>${m.shelf.length}</b> Product Line đang quản<span>${m.all} SKU · bấm một ô để xem chi tiết</span></div>
        <div class="tm-grid">${m.shelf.length ? m.shelf.map((s, k) => shelfTile(s, maxG, k)).join('') : '<div class="tm-empty">Chưa có SKU nào gán cho người này trong dữ liệu.</div>'}</div></div></article>`;
  }

  /* ---------- page ---------- */
  function kpis(){
    const withSales = D.pls.filter(o => o.g30 > 0).length, st = status(D.totalMtd, D.totalTgt);
    const k = (l, v, s) => `<div class="tm-k"><small>${l}</small><b>${v}</b><span>${s}</span></div>`;
    return `<div class="tm-kpis">${k('Thành viên', PEOPLE.length, `${PEOPLE.filter(p => p.pic).length} PIC · ${PEOPLE.filter(p => !p.pic).length} quản lý`)}
      ${k('Product Line', D.pls.length, `${withSales} có doanh số 30 ngày`)}
      ${k('SKU', nf(D.rows.filter(r => r.active).length), 'active, có gán Product Line')}
      ${k('GMV 30 ngày', money(D.total), `từ ${D.d30.slice(8)}/${D.d30.slice(5, 7)}`)}
      ${k('Target tháng', st.v == null ? '—' : pc(st.v), st.v == null ? 'chưa có target' : `${money(D.totalMtd)} / ${money(D.totalTgt)} · kỳ vọng ${pc(D.pace)}`)}</div>`;
  }
  function roster(){
    const chip = (id, label, sub, face) => `<button type="button" class="tm-chip ${S.pick === id ? 'on' : ''}" data-pick="${id}" aria-pressed="${S.pick === id}">${face}<span><b>${label}</b><small>${sub}</small></span></button>`;
    const pics = PEOPLE.filter(p => p.pic);
    return `<div class="tm-roster" role="group" aria-label="Lọc theo người">${chip('', 'Tất cả', `${D.pls.length} Product Line`, `<span class="tm-all">${ic('layers')}</span>`)}
      ${[...PEOPLE.filter(p => !p.pic), ...pics].map(p => { const m = p.pic ? ofPerson(p.id).shelf.length : ofTeam(p.id).pls; return chip(p.id, E(p.short), `${m} PL`, avatar(p, 30)); }).join('')}</div>`;
  }
  function body(){
    const pics = PEOPLE.filter(p => p.pic), leads = PEOPLE.filter(p => !p.pic);
    if (S.view === 'pl'){
      const maxG = D.pls.length ? D.pls[0].g30 : 0, live = D.pls.filter(o => o.g30 > 0), idle = D.pls.filter(o => !(o.g30 > 0));
      return `<div class="tm-mos" id="tmMos">${live.map((o, i) => mosaicTile(o, maxG, i)).join('')}</div>
        ${idle.length ? `<div class="tm-sec"><h4>Chưa phát sinh doanh số 30 ngày <span>${idle.length}</span></h4><div class="tm-mos idle">${idle.map((o, i) => mosaicTile(o, maxG, i)).join('')}</div></div>` : ''}`;
    }
    // by person: narrowed to one person (or, for a manager, to the people they lead)
    const ids = S.pick ? team(S.pick) : null;
    const shownLeads = leads.filter(p => !ids || p.id === S.pick), shownPics = pics.filter(p => !ids || ids.includes(p.id));
    return `${shownLeads.length ? `<div class="tm-leads">${shownLeads.map(leadCard).join('')}</div>` : ''}
      <div class="tm-cards">${shownPics.map((p, i) => personCard(p, i)).join('')}</div>`;
  }
  function paint(){
    root.innerHTML = `${kpis()}<div class="tm-bar2">${roster()}<div class="seg" id="tmView" role="tablist" aria-label="Kiểu xem">
        <button type="button" role="tab" aria-selected="${S.view === 'person'}" class="${S.view === 'person' ? 'on' : ''}" data-v="person">Theo người</button>
        <button type="button" role="tab" aria-selected="${S.view === 'pl'}" class="${S.view === 'pl' ? 'on' : ''}" data-v="pl">Theo Product Line</button></div></div>
      <div class="tm-body ${S.enter ? 'enter' : ''}" id="tmBody">${body()}</div>`;
    S.enter = false;
  }

  /* ---------- Product Line drawer ---------- */
  function openPL(name){
    const o = D.pls.find(x => x.pl === name); if (!o) return;
    const own = P[o.owner], c = own ? own.c : ['#002859', '#0B3E7A'], d = document.getElementById('drawer');
    const row = s => `<div class="tm-sk"><span class="tm-img sm">${s.img ? `<span class="tm-noimg">${ic('box')}</span><img src="${IMG(s.img, 100)}" alt="" width="46" height="46" loading="lazy" decoding="async" onerror="this.style.display='none'">` : `<span class="tm-noimg">${ic('box')}</span>`}</span>
      <div><b>${E(s.sku)}</b>${s.asin ? ` <a href="https://www.amazon.com/dp/${E(s.asin)}" target="_blank" rel="noopener" title="Mở trên Amazon">${E(s.asin)}</a>` : ''}<small>${E(s.name)}</small></div>
      <em>${money(s.g30)}</em></div>`;
    d.innerHTML = `<div class="cv" style="background:linear-gradient(120deg,${c[0]},${c[1]})"><button class="ib x" data-close aria-label="Đóng">✕</button></div>
      <div class="bd tm-dbd"><span class="tm-img big">${thumb(o, 150)}</span>
        <h2>${E(o.pl)}</h2><div style="color:var(--muted)">${o.skus.length} SKU · GMV 30 ngày <b style="color:var(--ink)">${money(o.g30)}</b> · ${pc(D.total > 0 ? o.g30 / D.total : 0)} tổng team</div>
        <div class="sec"><h4>Ai quản Product Line này</h4><div class="people">${o.ownerList.map(x => P[x.who] ? `<div class="person" data-person="${x.who}">${avatar(P[x.who], 28)}<div><b>${E(P[x.who].short)}</b><small>${x.n} SKU · ${money(x.g30)}</small></div></div>` : `<div class="person"><div class="av tm-unk" style="width:28px;height:28px">?</div><div><b>Chưa gán PIC</b><small>${x.n} SKU</small></div></div>`).join('')}</div></div>
        <div class="sec"><h4>SKU chủ lực · top ${Math.min(6, o.skus.length)} theo GMV 30 ngày</h4><div class="tm-sks">${o.skus.slice(0, 6).map(row).join('')}</div>
          ${o.skus.length > 6 ? `<div class="hint" style="margin-top:6px">+ ${o.skus.length - 6} SKU khác</div>` : ''}</div></div>`;
    d.classList.add('on'); d.setAttribute('aria-hidden', 'false'); document.getElementById('scrim').classList.add('on');
  }

  function bind(){
    root.addEventListener('click', e => {
      const v = e.target.closest('[data-v]'); if (v){ S.view = v.dataset.v; localStorage.setItem('tt-team-view', S.view); S.enter = true; paint(); return; }
      const k = e.target.closest('[data-pick]'); if (k){ S.pick = S.pick === k.dataset.pick ? '' : k.dataset.pick; paint(); return; }
      const t = e.target.closest('[data-pl]'); if (t) openPL(t.dataset.pl);
    });
  }

  let loading = null;
  const ensure = sb => D ? Promise.resolve(D) : (loading || (loading = load(sb).catch(e => { loading = null; throw e; })));
  // Org chart: a row of Product Line pictures under each person (top 6 by GMV, "+n" for the rest)
  function decorateOrg(){
    if (!D) return;
    document.querySelectorAll('#orgHost [data-pls]').forEach(el => {
      const sh = ofPerson(el.dataset.pls).shelf; if (!sh.length){ el.innerHTML = ''; return; }
      const top = sh.slice(0, 6);
      el.innerHTML = `<span class="tm-orgpls">${top.map(s => `<span class="tm-img sm" title="${E(s.o.pl)} · ${money(s.g30)}">${thumb(s.o, 30, true)}</span>`).join('')}${sh.length > 6 ? `<em>+${sh.length - 6}</em>` : ''}</span><small>${sh.length} PL</small>`;
    });
  }
  async function mount(sb){
    sbRef = sb; root = document.getElementById('tmRoot'); if (!root) return;
    root.innerHTML = `<div class="tm-kpis">${'<div class="tm-k tm-skel"></div>'.repeat(5)}</div><div class="tm-cards">${'<div class="tm-card tm-skel" style="min-height:190px"></div>'.repeat(3)}</div>`;
    try { await ensure(sb); }
    catch (e){ console.warn(e); root.innerHTML = `<div class="card"><b>Không tải được dữ liệu Product Line.</b><p class="hint" style="margin:6px 0 0">${E(e.message || e)}</p></div>`; return; }
    paint(); bind();
  }
  return {mount, ensure, decorateOrg, plsOf, thumbUrl:IMG, get ready(){ return !!D; }};
})();
