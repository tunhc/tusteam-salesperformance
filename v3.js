// =====================================================================
// Yes4All Sales Dashboard — v3 modules (loaded after v2.js)
//   · AI chat box (bottom-right): name/team gate, every question stored
//   · Product Performance BI charts
//   · Market: price → CM3 calculator with history of price vs units
//   · Projects: one-block quick entry, parsed into a status table
// =====================================================================
(function(){
'use strict';
const V3 = window.V3 = {};
const H = () => window.V2.h;

// ------------------------------------------------------------------ CSS
const css = document.createElement('style');
css.textContent = `
.chat-fab{position:fixed;right:20px;bottom:calc(20px + env(safe-area-inset-bottom,0px));z-index:250;background:var(--navy);color:#fff;border:0;border-radius:999px;padding:12px 18px;font:700 13px Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif;box-shadow:0 10px 26px rgba(0,40,89,.35);cursor:pointer;display:flex;gap:8px;align-items:center}
[hidden]{display:none !important}
.chat-fab .dot{width:9px;height:9px;border-radius:50%;background:var(--orange)}
.chat-panel{position:fixed;right:20px;bottom:calc(76px + env(safe-area-inset-bottom,0px));z-index:251;width:410px;max-width:calc(100vw - 32px);height:600px;max-height:calc(100vh - 120px);background:#fff;border:1px solid var(--line);border-radius:16px;box-shadow:0 18px 48px rgba(0,40,89,.28);display:flex;flex-direction:column;overflow:hidden}
.chat-panel header{background:var(--navy);color:#fff;padding:11px 14px;display:flex;align-items:center;gap:8px;box-shadow:none}
.chat-panel header b{font-size:13.5px}.chat-panel header .who{font-size:11px;color:#B9C6D6;margin-left:auto}
.chat-panel header button{border:0;background:rgba(255,255,255,.15);color:#fff;border-radius:8px;padding:4px 8px;cursor:pointer;font-size:12px}
.chat-body{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:9px;background:#F6F7F8}
.chat-msg{max-width:88%;padding:8px 11px;border-radius:12px;font-size:12.6px;line-height:1.5;word-wrap:break-word}
.chat-msg.user{align-self:flex-end;background:var(--orange);color:#fff;border-bottom-right-radius:4px;white-space:pre-wrap}
.chat-msg.ai{align-self:flex-start;background:#fff;border:1px solid var(--line);border-bottom-left-radius:4px}
.chat-msg.ai table{border-collapse:collapse;margin:6px 0;font-size:11.5px}.chat-msg.ai th,.chat-msg.ai td{border:1px solid var(--line);padding:3px 6px;position:static;background:#fff;color:var(--ink);white-space:nowrap;text-transform:none;letter-spacing:0;font-size:11.5px}
.chat-msg.ai th{background:#F1F3F6;font-weight:700}
.chat-msg.ai a{color:var(--navy);font-weight:700;text-decoration:underline}
.chat-msg.ai ul{margin:4px 0;padding-left:18px}.chat-msg.ai code{background:#F1F3F6;border-radius:4px;padding:0 4px;font-size:11px}
.chat-msg details{margin-top:6px;font-size:11px;color:var(--muted)}.chat-msg details pre{white-space:pre-wrap;background:#F6F7F8;border-radius:6px;padding:6px;font-size:10.5px;max-height:160px;overflow:auto}
.chat-suggest{display:flex;flex-wrap:wrap;gap:6px}.chat-suggest button{border:1px solid var(--line);background:#fff;border-radius:999px;padding:5px 10px;font-size:11.5px;cursor:pointer;font-family:inherit;text-align:left}
.chat-suggest button:hover{border-color:var(--orange)}
.chat-input{display:flex;gap:8px;padding:10px;border-top:1px solid var(--line);background:#fff}
.chat-input textarea{flex:1;resize:none;height:44px;border:1px solid var(--line);border-radius:10px;padding:8px 10px;font:12.6px Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif}
.chat-input button{border:0;background:var(--orange);color:#fff;border-radius:10px;padding:0 14px;font-weight:700;cursor:pointer}
.chat-gate{padding:18px;display:flex;flex-direction:column;gap:10px;font-size:12.5px}
.chat-gate input,.chat-gate select{border:1px solid var(--line);border-radius:8px;padding:8px 10px;font:13px Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif;width:100%}
.typing{align-self:flex-start;color:var(--muted);font-size:12px;font-style:italic}
.wf-note{font-size:11.5px;color:var(--muted)}
.calc-grid{display:grid;grid-template-columns:minmax(0,4fr) minmax(0,8fr);gap:14px}
@media (max-width:1000px){.calc-grid{grid-template-columns:minmax(0,1fr)}}
.calc-in{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.calc-in .fld{display:flex;flex-direction:column;gap:3px}.calc-in label{font-size:10.5px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.4px}
.calc-in input,.calc-in select{border:1px solid var(--line);border-radius:8px;padding:7px 9px;font:12.5px Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif;width:100%}
.cost-tbl td{padding:4px 8px;font-size:12px}.cost-tbl td.n{text-align:right;font-variant-numeric:tabular-nums}
.proj-quick textarea{width:100%;min-height:110px;border:1px solid var(--line);border-radius:10px;padding:10px 12px;font:12.8px Calibri, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif;resize:vertical}
.pparse{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.pparse span{background:#F1F3F6;border-radius:8px;padding:4px 9px;font-size:11.8px}.pparse span b{color:var(--navy)}
.pst{font-size:10.5px;font-weight:800;border-radius:20px;padding:2px 9px;white-space:nowrap}
.pst.Done{background:var(--green-bg);color:var(--green)}.pst.Issue{background:var(--red-bg);color:var(--red)}.pst.Pending{background:var(--amber-bg);color:var(--amber)}.pst.Planned{background:#EEF1F5;color:var(--muted)}.pst.In-progress{background:#E6EEFB;color:#1F5FBF}.rs-src{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 10px}.rs-src .s{background:#F4F6F9;border:1px solid var(--line);border-radius:10px;padding:6px 10px;font-size:11.8px;line-height:1.35}.rs-src .s b{color:var(--navy)}
.rs-bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:4px 0 12px}.rs-bar select,.rs-bar input{border:1px solid var(--line);border-radius:8px;padding:6px 9px;font-family:inherit;font-size:12.5px}.rs-bar input{min-width:220px;flex:1;max-width:340px}
.rs-grp{margin:2px 0}.rs-grp>summary{cursor:pointer;list-style:none}.rs-grp>summary::before{content:'▸ ';color:var(--muted)}.rs-grp[open]>summary::before{content:'▾ '}
.rs-sec{margin:12px 0 6px;font-size:12px;font-weight:800;color:var(--navy);text-transform:uppercase;letter-spacing:.3px;border-bottom:1px solid var(--line);padding-bottom:4px}
.rs-ins{border:1px solid var(--line);border-radius:10px;padding:9px 12px;margin:7px 0;background:#fff}.rs-ins .lb{font-weight:800;color:var(--ink);font-size:12.5px;margin-bottom:3px}.rs-ins .tx{font-size:12.8px;line-height:1.55;white-space:pre-wrap;color:#2B3440}
.rs-ins .tx.clip{max-height:9.5em;overflow:hidden;-webkit-mask-image:linear-gradient(#000 70%,transparent)}.rs-more{border:0;background:none;color:var(--orange);font-weight:700;cursor:pointer;padding:2px 0;font-family:inherit;font-size:12px}
.rs-tbl{border:1px solid var(--line);border-radius:10px;margin:7px 0;background:#fff}.rs-tbl>summary{cursor:pointer;padding:9px 12px;font-weight:700;font-size:12.8px;list-style:none;display:flex;gap:8px;align-items:center}
.rs-tbl>summary::before{content:'▸';color:var(--muted)}.rs-tbl[open]>summary::before{content:'▾'}.rs-tbl>summary .n{margin-left:auto;font-weight:600;color:var(--muted);font-size:11.5px;white-space:nowrap}
.rs-tw{overflow:auto;max-height:440px;border-top:1px solid var(--line)}.rs-tw table{border-collapse:collapse;width:100%;font-size:12px}.rs-tw th{position:sticky;top:0;background:#F4F6F9;text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);white-space:nowrap;font-weight:800;color:var(--navy)}
.rs-tw td{padding:5px 8px;border-bottom:1px solid #EEF0F3;vertical-align:top;white-space:normal;min-width:56px;max-width:340px;overflow-wrap:anywhere}.rs-tw td.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.rs-empty{color:var(--muted);padding:10px 2px}

.live{--bg:#0B1220;--bg2:#121B2E;--ink:#E8EEF7;--mute:#8A97AD;--line:#223049;--gmv:#d95926;--gmv2:#FF8A3D;--mkt:#3987e5;--ok:#199e70;
  background:radial-gradient(120% 140% at 0% 0%,#16223B 0%,var(--bg) 55%,#070C16 100%);color:var(--ink);border-radius:18px;padding:18px 20px 16px;margin:0 0 18px;box-shadow:0 18px 40px rgba(7,12,22,.35);border:1px solid #1C2840;position:relative;overflow:hidden}
.live:before{content:'';position:absolute;inset:0;background:repeating-linear-gradient(90deg,rgba(255,255,255,.018) 0 1px,transparent 1px 64px);pointer-events:none}
.live-h{display:flex;align-items:center;gap:12px;flex-wrap:wrap;position:relative}
.live-h h2{margin:0;font-size:17px;letter-spacing:.6px;font-weight:900;text-transform:uppercase}
.live-h h2 em{font-style:normal;color:var(--gmv2)}
.live-dot{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:800;color:#FF6B5B;letter-spacing:1px}
.live-dot:before{content:'';width:8px;height:8px;border-radius:50%;background:#FF4D3A;box-shadow:0 0 0 0 rgba(255,77,58,.7);animation:livePulse 1.6s infinite}
@keyframes livePulse{0%{box-shadow:0 0 0 0 rgba(255,77,58,.6)}70%{box-shadow:0 0 0 9px rgba(255,77,58,0)}100%{box-shadow:0 0 0 0 rgba(255,77,58,0)}}
.live-sub{color:var(--mute);font-size:12px}
.live-ctl{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.live-ctl select,.live-ctl button{background:#16213A;color:var(--ink);border:1px solid #2A3A5A;border-radius:9px;padding:6px 10px;font-family:inherit;font-size:12px;cursor:pointer}
.live-ctl button.on{background:var(--gmv);border-color:var(--gmv);color:#fff}
.live-ctl button:focus-visible,.live-ctl select:focus-visible{outline:2px solid var(--gmv2);outline-offset:2px}
.live-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin:14px 0 6px;position:relative}
.live-k{background:rgba(255,255,255,.03);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.live-k .k{font-size:10.5px;color:var(--mute);font-weight:800;letter-spacing:.6px;text-transform:uppercase}
.live-k .v{font-size:22px;font-weight:900;margin-top:2px;font-variant-numeric:tabular-nums}
.live-k .v.gmv{color:var(--gmv2);font-size:28px;text-shadow:0 0 18px rgba(255,138,61,.35)}
.live-k .d{font-size:11.5px;color:var(--mute);margin-top:2px}.live-k .d b.up{color:#3FD39B}.live-k .d b.dn{color:#FF7A6B}
.live-grid{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:14px;position:relative}
.live-card{background:rgba(255,255,255,.025);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
.live-card h3{margin:0 0 2px;font-size:13px;font-weight:800;color:var(--ink)}.live-card .hint{color:var(--mute);font-size:11.5px;margin-bottom:8px}
.lane{display:grid;grid-template-columns:150px minmax(0,1fr) 128px;gap:10px;align-items:center;padding:7px 0;border-bottom:1px dashed #1E2B44}
.lane:last-child{border-bottom:0}
.lane .nm{font-weight:800;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lane .nm small{display:block;color:var(--mute);font-weight:600;font-size:10.5px}
.track{position:relative;height:26px;border-radius:13px;background:linear-gradient(90deg,#0F1729,#152038);border:1px solid #22314F;overflow:visible}
.track .fill{position:absolute;left:0;top:0;bottom:0;border-radius:13px;background:linear-gradient(90deg,rgba(217,89,38,.25),var(--gmv) 70%,var(--gmv2));transition:width .55s cubic-bezier(.2,.8,.2,1);max-width:100%}
.track .runner{position:absolute;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:#fff;color:#0B1220;font-weight:900;font-size:11px;display:grid;place-items:center;box-shadow:0 0 0 3px var(--gmv),0 0 16px rgba(255,138,61,.65);transition:left .55s cubic-bezier(.2,.8,.2,1);z-index:2}
.lane.lead .runner{box-shadow:0 0 0 3px #F5C542,0 0 22px rgba(245,197,66,.85)}
.track .pace{position:absolute;top:-4px;bottom:-4px;width:2px;background:#9FB3D1;opacity:.75;border-radius:2px;z-index:1}
.track .flag{position:absolute;right:-2px;top:-9px;font-size:13px}
.lane .num{text-align:right;font-variant-numeric:tabular-nums}.lane .num b{font-size:14px}.lane .num small{display:block;color:var(--mute);font-size:10.5px}
.live-row{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px;position:relative}
.live .plot{height:300px}.live .plot.sm{height:330px}
.live-legend{display:flex;gap:14px;flex-wrap:wrap;font-size:11px;color:var(--mute);margin-top:6px}.live-legend span:before{content:'';display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:5px;vertical-align:middle;background:var(--c)}
.live-empty{color:var(--mute);padding:18px 4px}
.live-clock{display:flex;flex-direction:column;align-items:flex-start;line-height:1.1;padding:4px 12px;border-left:1px solid #2A3A5A;margin-left:4px}
.live-clock .ck-t{font-size:20px;font-weight:900;font-variant-numeric:tabular-nums;color:#fff;letter-spacing:.5px}.live-clock .ck-t small{font-size:12px;color:var(--mute);font-weight:700}
.live-clock .ck-z{font-size:10.5px;color:#7FB2F0;font-weight:800;letter-spacing:.4px}.live-clock .ck-s{font-size:10px;color:var(--mute)}
.live-clock .ck-t:before{content:'🇺🇸 ';font-size:13px}
.live .seg{display:inline-flex;border:1px solid #2A3A5A;border-radius:9px;overflow:hidden}.live .seg button{border:0;border-radius:0;background:#16213A}.live .seg button+button{border-left:1px solid #2A3A5A}
.live .seg button.on{background:var(--gmv);color:#fff}
.live .seg button:disabled{opacity:.4;cursor:not-allowed}
.live>.live-sub{margin-top:6px;position:relative}
.btr-kpis{grid-template-columns:repeat(6,minmax(0,1fr))}
.btr-src{font-size:11.5px;color:var(--muted);margin:-4px 0 12px;display:flex;gap:6px 16px;flex-wrap:wrap}
.btr-src b{color:var(--ink)}
#btrTable tr.exp td{color:var(--muted);background:#FAFBFC}
#btrTable tr.exp td:first-child{border-left:3px solid #C9CED6}
#btrTable tr.exp-toggle td{padding:6px 8px;background:#F4F6F8}
#btrExpToggle{border:0;background:none;color:var(--navy);font-weight:700;font-size:12.5px;cursor:pointer;padding:2px 0}
.btr-learn{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:8px;background:#FFF3EA;color:var(--orange-dark);font-weight:700;font-size:12.5px;text-decoration:none;border:1px solid #FFD2AE;white-space:nowrap}
.btr-learn:hover{background:#FFE6D2}
.btr-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.btr-grid .plot{height:340px}
#btrTable td.sub{color:var(--muted);font-size:11.5px;background:#FAFBFC}
#btrTable tr.sub td{background:#FAFBFC;border-bottom:1px dashed var(--line)}
#btrTable tr.sub td:first-child{border-left:3px solid #E4E5E6}
#btrTable tr.main td:first-child{border-left:3px solid var(--orange)}
#btrTable .asin-tag{font-size:10px;font-weight:800;padding:1px 6px;border-radius:10px;background:#FFF3EA;color:var(--orange-dark);margin-left:4px}
#btrTable .asin-tag.off{background:#EEF1F5;color:var(--muted)}
#btrTable .vs{font-size:10.5px;color:var(--muted);display:block}
@media (max-width:1100px){.btr-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.btr-grid{grid-template-columns:1fr}}
@media (max-width:900px){.live-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.live-grid,.live-row{grid-template-columns:1fr}.lane{grid-template-columns:96px minmax(0,1fr) 92px}}
@media (prefers-reduced-motion:reduce){.track .fill,.track .runner{transition:none}.live-dot:before{animation:none}}
`;
document.head.appendChild(css);

// =====================================================================
// AI chat box
// =====================================================================
const CHAT_KEY = 'y4a_chat_session_v1';
const loadSession = () => { try { return JSON.parse(localStorage.getItem(CHAT_KEY) || 'null'); } catch(e){ return null; } };
const saveSession = s => { try { s ? localStorage.setItem(CHAT_KEY, JSON.stringify(s)) : localStorage.removeItem(CHAT_KEY); } catch(e){} };
const SUGGEST = ['Tháng 9 năm ngoái Dumbbell Neoprene bán được bao nhiêu units?', 'Chỉ số nào đang có vấn đề cho Standard Dumbbells tuần này?', 'Top 5 SKU giảm GMV mạnh nhất 7 ngày qua so với 7 ngày trước', 'SKU nào sắp hết hàng trong 2 tuần tới?', 'Nên chạy deal hay tăng ads cho Tricep Ropes?', 'Born to Run tính retention fee thế nào?'];
function md(text){
  const esc = H().esc;
  const lines = String(text || '').split('\n'); const out = []; let i = 0;
  const link = (label, url) => /^(https?:\/\/|[\w-]+\.html(#[\w-]*)?$)/.test(url) ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => link(label, url));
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
    if(/^#{1,4}\s+/.test(l)){ out.push(`<div style="font-weight:800;color:var(--navy);margin-top:4px">${inline(l.replace(/^#{1,4}\s+/, ''))}</div>`); i++; continue; }
    out.push(l.trim() ? `<div>${inline(l)}</div>` : '<div style="height:6px"></div>'); i++;
  }
  return out.join('');
}
function buildChat(){
  const fab = document.createElement('button'); fab.className = 'chat-fab'; fab.type = 'button'; fab.innerHTML = '<span class="dot"></span>Hỏi AI'; fab.setAttribute('aria-label', 'Mở chat với AI');
  const panel = document.createElement('div'); panel.className = 'chat-panel'; panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Chat với AI');
  document.body.append(fab, panel);
  fab.onclick = () => { panel.hidden = !panel.hidden; if(!panel.hidden) renderPanel(); };
  function renderPanel(){
    const s = loadSession();
    if(!s){
      const teams = ['Team Cẩm Tú', 'Team Đồng Dinh', 'Spreetail', 'Khác'];
      panel.innerHTML = `<header><b>Trợ lý dữ liệu & Amazon</b><button type="button" data-close>✕</button></header>
        <div class="chat-gate"><div>Nhập tên và team trước khi bắt đầu. Mọi câu hỏi được lưu lại để team tra cứu sau.</div>
          <label class="lbl2" for="cgName">Tên</label><input id="cgName" list="cgNames" placeholder="VD: Thư Lâm" value="${H().esc((window.TT_AUTH && (TT_AUTH.profile?.pic_name || TT_AUTH.name)) || '')}"><datalist id="cgNames">${(window.V2.PIC_LIST || []).map(n => `<option value="${H().esc(n)}">`).join('')}</datalist>
          <label class="lbl2" for="cgTeam">Team</label><select id="cgTeam">${teams.map(t => `<option>${t}</option>`).join('')}</select>
          <button class="btn primary" type="button" id="cgStart">Bắt đầu</button><div class="wf-note" id="cgErr"></div></div>`;
      panel.querySelector('[data-close]').onclick = () => { panel.hidden = true; };
      panel.querySelector('#cgStart').onclick = async () => {
        const name = panel.querySelector('#cgName').value.trim(), team = panel.querySelector('#cgTeam').value;
        if(!name){ panel.querySelector('#cgErr').textContent = 'Nhập tên để bắt đầu.'; return; }
        const {data, error} = await sb.from('chat_sessions').insert({user_name: name, team}).select().single();
        if(error){ panel.querySelector('#cgErr').textContent = H().missingSchema(error) ? 'Cần chạy supabase_schema_v3.sql trước.' : 'Không tạo được phiên: ' + error.message; return; }
        saveSession({id: data.id, name, team}); renderPanel();
      };
      return;
    }
    panel.innerHTML = `<header><b>Trợ lý dữ liệu & Amazon</b><span class="who">${H().esc(s.name)} · ${H().esc(s.team || '')}</span><button type="button" data-new title="Phiên mới / đổi người">Đổi</button><button type="button" data-close>✕</button></header>
      <div class="chat-body" id="chatBody"></div>
      <div class="chat-input"><textarea id="chatIn" placeholder="Hỏi số liệu hoặc xin tư vấn Amazon… (Enter để gửi)"></textarea><button type="button" id="chatSend">Gửi</button></div>`;
    panel.querySelector('[data-close]').onclick = () => { panel.hidden = true; };
    panel.querySelector('[data-new]').onclick = () => { saveSession(null); renderPanel(); };
    const body = panel.querySelector('#chatBody'), inp = panel.querySelector('#chatIn');
    const add = (role, html) => { const d = document.createElement('div'); d.className = 'chat-msg ' + (role === 'user' ? 'user' : 'ai'); if(role === 'user') d.textContent = html; else d.innerHTML = html; body.appendChild(d); body.scrollTop = body.scrollHeight; return d; };
    const aiHtml = (text, sql) => md(text) + (sql && sql.length ? `<details><summary>SQL đã chạy (${sql.length})</summary>${sql.map(q => `<pre>${H().esc(q)}</pre>`).join('')}</details>` : '');
    (async () => {
      const {data} = await sb.from('chat_messages').select('role, content, sql_used').eq('session_id', s.id).order('id', {ascending:true});
      (data || []).forEach(m => add(m.role, m.role === 'user' ? m.content : aiHtml(m.content, m.sql_used)));
      if(!(data || []).length){
        add('ai', md(`Chào **${s.name}**. Mình tra được dữ liệu sales (2023 → nay), target, tồn kho, incoming, weekly review, action tracker và market. Ví dụ:`));
        const sug = document.createElement('div'); sug.className = 'chat-suggest'; sug.innerHTML = SUGGEST.map(q => `<button type="button">${H().esc(q)}</button>`).join(''); body.appendChild(sug);
        sug.querySelectorAll('button').forEach(b => b.onclick = () => { inp.value = b.textContent; send(); });
      }
    })();
    async function send(){
      const msg = inp.value.trim(); if(!msg) return;
      inp.value = ''; add('user', msg);
      const t = document.createElement('div'); t.className = 'typing'; t.textContent = 'AI đang tra dữ liệu…'; body.appendChild(t); body.scrollTop = body.scrollHeight;
      try {
        const {data, error} = await sb.functions.invoke('ai-chat', {body: {session_id: s.id, message: msg}});
        if(error){ let m2 = error.message; try { const j = await error.context.json(); m2 = j.error || (j.code === 'WORKER_RESOURCE_LIMIT' ? 'Server hết thời gian xử lý (giới hạn 150 giây), câu hỏi cần quá nhiều bước truy vấn. Thử tách nhỏ câu hỏi.' : j.message) || m2; } catch(_){} throw new Error(m2); }
        if(data && data.error) throw new Error(data.error);
        t.remove(); add('ai', aiHtml(data.answer, data.sql));
      } catch(e){
        const em = String(e.message || e), setup = /ANTHROPIC_API_KEY|API key|not found|404|Failed to send/i.test(em);
        t.remove(); add('ai', `<b>Chưa trả lời được:</b> ${H().esc(em)}<div class="wf-note">${setup ? 'Kiểm tra Edge Function <code>ai-chat</code> đã deploy và secret <code>ANTHROPIC_API_KEY</code> (xem README). ' : ''}Câu hỏi của bạn đã được lưu.</div>`); }
    }
    panel.querySelector('#chatSend').onclick = send;
    inp.addEventListener('keydown', e => { if(e.key === 'Enter' && !e.shiftKey){ e.preventDefault(); send(); } });
    setTimeout(() => inp.focus(), 50);
  }
}

// =====================================================================
// Product Performance: BI charts
// =====================================================================
let perfToken = 0;

// =====================================================================
// Product Performance: period filter (whole tab follows it)
// =====================================================================
const PP = {preset:'30d', from:'', to:'', key:'', data:null, loading:null};
const PP_PRESETS = [['7d', '7 ngày'], ['30d', '30 ngày'], ['90d', '90 ngày'], ['mtd', 'Tháng gần nhất'], ['lm', 'Tháng trước đó'], ['ytd', 'Từ đầu năm'], ['custom', 'Tùy chọn']];
function ppMax(){ return (window.V2 && V2.state && V2.state.maxDate) || DATA.asOfDate || todayISO(); }
function ppRange(){
  const h = H(), mx = ppMax();
  const first = mx.slice(0, 8) + '01';
  switch(PP.preset){
    case '7d': return [addDaysIso(mx, -6), mx];
    case '90d': return [addDaysIso(mx, -89), mx];
    case 'mtd': return [first, mx];
    case 'lm': { const f = h.addMonths(first, -1); return [f, addDaysIso(first, -1)]; }
    case 'ytd': return [mx.slice(0, 4) + '-01-01', mx];
    case 'custom': return [PP.from || addDaysIso(mx, -29), PP.to || mx];
    default: return [addDaysIso(mx, -29), mx];
  }
}
V3.perfLabel = function(){ const [f, t] = ppRange(); return H().dm(f) + ' → ' + H().dm(t); };
function ppBar(){
  const bar = document.getElementById('perfPeriodBar'); if(!bar) return;
  const h = H(); const [f, t] = ppRange(); const mx = ppMax();
  if(!bar.dataset.built){
    bar.dataset.built = '1';
    bar.innerHTML = `<div class="fld"><label>Kỳ phân tích</label><div class="cv-toggle" id="ppPresets">${PP_PRESETS.map(([k, l]) => `<button class="cv-btn" type="button" data-p="${k}">${l}</button>`).join('')}</div></div>
      <div class="fld"><label>Từ</label><input type="date" id="ppFrom"></div><div class="fld"><label>Đến</label><input type="date" id="ppTo"></div>
      <span class="result-count" id="ppInfo"></span>`;
    bar.querySelector('#ppPresets').onclick = e => { const b = e.target.closest('[data-p]'); if(!b) return; PP.preset = b.dataset.p; if(PP.preset === 'custom'){ const [a, z] = ppRange(); PP.from = a; PP.to = z; } renderPerfTab(); };
    const onDate = () => { PP.preset = 'custom'; PP.from = bar.querySelector('#ppFrom').value; PP.to = bar.querySelector('#ppTo').value; if(PP.from && PP.to && PP.from > PP.to){ const x = PP.from; PP.from = PP.to; PP.to = x; } renderPerfTab(); };
    bar.querySelector('#ppFrom').onchange = onDate; bar.querySelector('#ppTo').onchange = onDate;
  }
  bar.querySelectorAll('#ppPresets .cv-btn').forEach(b => b.classList.toggle('active', b.dataset.p === PP.preset));
  const fi = bar.querySelector('#ppFrom'), ti = bar.querySelector('#ppTo');
  fi.value = f; ti.value = t; fi.max = mx; ti.max = mx;
  const n = Math.round((new Date(t) - new Date(f)) / 864e5) + 1;
  bar.querySelector('#ppInfo').innerHTML = PP.loading ? 'Đang tải số liệu…' : `${h.dm(f)} → ${h.dm(t)} · ${n} ngày · so với cùng kỳ năm trước · data tới ${h.dm(mx)}`;
}
// true while the period's numbers are being fetched (renderPerfTab waits and is called again)
V3.perfEnsure = function(){
  const h = H(); const [f, t] = ppRange(); const key = f + '|' + t;
  if(PP.key === key && PP.data){ ppBar(); return false; }
  if(PP.loading === key){ ppBar(); return true; }
  PP.loading = key; PP.key = key; PP.data = null; ppBar();
  const ly = d => h.addMonths(d, -12);
  Promise.all([
    h.rpcAll('sales_by_sku', {p_from:f, p_to:t}), h.rpcAll('sales_by_sku', {p_from:ly(f), p_to:ly(t)}),
    h.rpcAll('sales_by_sku', {p_from:addDaysIso(t, -6), p_to:t}), h.rpcAll('sales_by_sku', {p_from:addDaysIso(t, -13), p_to:addDaysIso(t, -7)}),
  ]).then(([cur, lyr, w1, w2]) => {
    if(PP.loading !== key) return;
    const m = a => new Map(a.map(r => [r.sku, r]));
    PP.data = {cur:m(cur), ly:m(lyr), w1:m(w1), w2:m(w2), from:f, to:t};
  }).catch(e => { console.warn(e); PP.data = {cur:new Map(), ly:new Map(), w1:new Map(), w2:new Map(), from:f, to:t, error:e}; })
    .finally(() => { if(PP.loading === key){ PP.loading = null; renderPerfTab(); } });
  return true;
};
V3.perfApply = function(rows){
  const d = PP.data; if(!d) return rows;
  return rows.map(r => {
    const c = d.cur.get(r.sku) || {}, a = d.w1.get(r.sku), b = d.w2.get(r.sku), l = d.ly.get(r.sku);
    const gmv = +c.gmv || 0, ads = +c.ads || 0, promo = +c.promo || 0;
    const t7 = +(a && a.gmv) || 0, p7 = +(b && b.gmv) || 0;
    let trendPct = null, trendLabel = 'N/A';
    if(a || b){
      if(p7 > 0){ trendPct = +((t7 - p7) / p7 * 100).toFixed(1); trendLabel = trendPct >= 15 ? 'Growing' : trendPct <= -15 ? 'Declining' : 'Stable'; }
      else if(t7 > 0){ trendPct = Infinity; trendLabel = 'Growing'; }
      else { trendPct = 0; trendLabel = 'Stable'; }
    }
    return Object.assign({}, r, {actualGMV:gmv, actualUnits:+c.units || 0, adsActual:ads, promoActual:promo, mktActual:ads + promo,
      trailing7Gmv:t7, prior7Gmv:p7, trendPct, trendLabel, lyGMV:+(l && l.gmv) || 0, lyUnits:+(l && l.units) || 0});
  });
};

V3.renderPerfCharts = async function(rows){
  const h = H(); const host = document.getElementById('perfV3'); if(!host || typeof Plotly === 'undefined') return;
  if(!host.dataset.built){
    host.dataset.built = '1';
    host.innerHTML = `<div class="tiles" id="pvTiles"></div>
      <div class="grid2"><div class="card" style="margin:0"><h3 style="margin:0 0 3px">CM3 vs GMV</h3><div class="hint">Mỗi chấm là một SKU, số liệu của kỳ đang chọn. Kích thước = MKT fee, màu = CM3 %. Dưới đường 0 = đang lỗ sau marketing.</div><div id="pvCm3" class="plot tall"></div></div>
        <div class="card" style="margin:0"><h3 style="margin:0 0 3px">Tăng trưởng GMV so với cùng kỳ năm trước</h3><div class="hint">25 SKU thay đổi GMV lớn nhất (theo $). Vạch giữa là 0%: bên phải tăng, bên trái giảm.</div><div id="pvYoy" class="plot tall"></div></div></div>
      <div class="grid2" style="margin-top:14px"><div class="card" style="margin:0"><h3 style="margin:0 0 3px">%MKT/GMV vs CM3 % · tìm SKU “đốt tiền”</h3><div class="hint">Góc dưới-phải (vùng đỏ nhạt) = chi MKT cao hơn trung vị nhưng CM3 % thấp hơn trung vị.</div><div id="pvBurn" class="plot tall"></div></div>
        <div class="card" style="margin:0"><h3 style="margin:0 0 3px">SKU chi MKT cao, CM3 thấp</h3><div class="hint">Xếp theo MKT fee. Đề xuất xem lại bid/deal hoặc giá.</div><div class="tablewrap" style="max-height:420px"><table id="pvBurnTbl"></table></div></div></div>`;
  }
  const token = ++perfToken;
  const lyBy = PP.data ? PP.data.ly : new Map();
  if(token !== perfToken) return;
  const pts = rows.filter(r => r.actualGMV > 0 || (lyBy.get(r.sku) && +lyBy.get(r.sku).gmv > 0)).map(r => {
    const cm3 = h.isNum(r.cm3Base) ? r.actualUnits * r.cm3Base - (r.cm3Lane === 'SPT' ? 0 : r.adsActual * .985 + r.promoActual) : NaN;
    const lg = +(lyBy.get(r.sku) || {}).gmv || 0;
    return {sku:r.sku, name:r.productName || '', pl:r.mainPL, gmv:r.actualGMV, mkt:r.mktActual, cm3, cm3Pct: r.actualGMV ? cm3 / r.actualGMV : NaN, mktPct: r.actualGMV ? r.mktActual / r.actualGMV : NaN, ly:lg, yoy: lg ? r.actualGMV / lg - 1 : NaN, d: r.actualGMV - lg};
  });
  const tot = pts.reduce((a, p) => ({gmv:a.gmv + p.gmv, mkt:a.mkt + p.mkt, ly:a.ly + p.ly, cm3:a.cm3 + (h.isNum(p.cm3) ? p.cm3 : 0), cg:a.cg + (h.isNum(p.cm3) ? p.gmv : 0)}), {gmv:0, mkt:0, ly:0, cm3:0, cg:0});
  const grow = pts.filter(p => p.ly > 0 && p.d > 0).length, decl = pts.filter(p => p.ly > 0 && p.d < 0).length;
  document.getElementById('pvTiles').innerHTML = [['GMV ' + V3.perfLabel(), h.f$(tot.gmv), h.deltaHtml(tot.gmv, tot.ly) + '<span>vs LY</span>'], ['MKT fee', h.f$(tot.mkt), '<span>' + h.fP(h.div(tot.mkt, tot.gmv)) + ' GMV</span>'], ['CM3 ước tính', h.f$(tot.cm3), '<span>' + h.fP(h.div(tot.cm3, tot.cg)) + ' GMV có cost</span>'], ['SKU tăng / giảm YoY', grow + ' / ' + decl, '<span>có data năm trước</span>']]
    .map(([k, v, d]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join('');
  // 1) CM3 vs GMV
  const c = pts.filter(p => h.isNum(p.cm3) && p.gmv >= 50); const mxM = Math.max(1, ...c.map(p => p.mkt)); const mxA = Math.min(.5, Math.max(.05, ...c.map(p => Math.abs(p.cm3Pct)).filter(h.isNum)));
  const top = [...c].sort((a, b) => b.gmv - a.gmv).slice(0, 6).map(p => p.sku);
  h.draw('pvCm3', [{type:'scatter', mode:'markers+text', x:c.map(p => p.gmv), y:c.map(p => p.cm3), text:c.map(p => top.includes(p.sku) ? p.sku : ''), textposition:'top center', textfont:{size:10, color:h.PAL.muted},
    marker:{size:c.map(p => 8 + 30 * Math.sqrt(Math.max(0, p.mkt) / mxM)), color:c.map(p => p.cm3Pct), colorscale:h.divScale, cmin:-mxA, cmax:mxA, cmid:0, opacity:.85, line:{width:1.4, color:'#fff'}, colorbar:{title:{text:'CM3 %', font:{size:10.5}}, tickformat:'.0%', thickness:10, len:.7, outlinewidth:0}},
    customdata:c.map(p => [p.sku, p.name.slice(0, 55), p.mkt, p.cm3Pct, p.pl]), hovertemplate:'<b>%{customdata[0]}</b> %{customdata[1]}<br>%{customdata[4]}<br>GMV %{x:$,.0f} · CM3 %{y:$,.0f} (%{customdata[3]:.1%})<br>MKT fee %{customdata[2]:$,.0f}<extra></extra>'}],
    h.lay({xaxis:h.ax({type:'log', tickprefix:'$', title:{text:'GMV (log)', font:{size:11}}}), yaxis:h.ax({tickprefix:'$', tickformat:'~s', title:{text:'CM3 $', font:{size:11}}}), shapes:[{type:'line', xref:'paper', yref:'y', x0:0, x1:1, y0:0, y1:0, line:{color:h.PAL.crit, width:1.3, dash:'dot'}}], margin:{l:60, r:8, t:8, b:46}, hovermode:'closest'}));
  // 2) YoY diverging bars
  const stopped = pts.filter(p => p.ly > 50 && p.gmv <= 0);
  const y = pts.filter(p => p.ly > 50 && p.gmv > 0 && h.isNum(p.yoy)).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 25).sort((a, b) => a.yoy - b.yoy);
  const yh = document.querySelector('#pvYoy').previousElementSibling; if(yh) yh.innerHTML = `25 SKU thay đổi GMV lớn nhất (theo $), chỉ tính SKU còn bán kỳ này. Vạch giữa là 0%: phải tăng, trái giảm.${stopped.length ? ` <b>${stopped.length} SKU không còn doanh số</b> so với cùng kỳ (GMV năm trước ${h.f$(stopped.reduce((t, p) => t + p.ly, 0))}): ${stopped.sort((a, b) => b.ly - a.ly).slice(0, 8).map(p => h.esc(p.sku)).join(', ')}${stopped.length > 8 ? '…' : ''}.` : ''}`;
  h.draw('pvYoy', [{type:'bar', orientation:'h', y:y.map(p => p.sku), x:y.map(p => Math.max(-1, Math.min(2, p.yoy))), marker:{color:y.map(p => p.yoy >= 0 ? '#2a78d6' : '#D64545')},
    text:y.map(p => (p.yoy >= 0 ? '+' : '') + (p.yoy * 100).toFixed(0) + '%'), textposition:'outside', textfont:{size:10, color:h.PAL.muted}, cliponaxis:false,
    customdata:y.map(p => [p.name.slice(0, 55), p.gmv, p.ly, p.d]), hovertemplate:'<b>%{y}</b> %{customdata[0]}<br>GMV %{customdata[1]:$,.0f} vs LY %{customdata[2]:$,.0f}<br>Δ %{customdata[3]:$,.0f}<extra></extra>'}],
    h.lay({xaxis:h.ax({tickformat:'.0%', zeroline:true, zerolinecolor:'#C9CED6', zerolinewidth:2, range:[-1.15, 2.25], title:{text:'YoY % (cắt ở −100% / +200%)', font:{size:11}}}), yaxis:h.ax({automargin:true, tickfont:{size:10}}), margin:{l:8, r:30, t:8, b:44}, showlegend:false, height:Math.max(380, y.length * 18 + 70),
      shapes:[{type:'rect', xref:'x', yref:'paper', x0:-1.15, x1:0, y0:0, y1:1, fillcolor:'rgba(214,69,69,.04)', line:{width:0}, layer:'below'}, {type:'rect', xref:'x', yref:'paper', x0:0, x1:2.25, y0:0, y1:1, fillcolor:'rgba(42,120,214,.04)', line:{width:0}, layer:'below'}]}));
  // 3) burn map
  const b = pts.filter(p => h.isNum(p.cm3Pct) && h.isNum(p.mktPct) && p.gmv >= 100);
  const med = arr => { const s = [...arr].sort((p, q) => p - q); return s[Math.floor(s.length / 2)] || 0; };
  const mM = med(b.map(p => p.mktPct)), mC = med(b.map(p => p.cm3Pct));
  const burn = b.filter(p => p.mktPct > mM && p.cm3Pct < mC);
  const mxG = Math.max(1, ...b.map(p => p.gmv));
  h.draw('pvBurn', [{type:'scatter', mode:'markers', x:b.map(p => p.mktPct), y:b.map(p => p.cm3Pct), marker:{size:b.map(p => 7 + 26 * Math.sqrt(p.gmv / mxG)), color:b.map(p => burn.includes(p) ? '#D64545' : '#2a78d6'), opacity:.75, line:{width:1.3, color:'#fff'}},
    customdata:b.map(p => [p.sku, p.name.slice(0, 55), p.gmv, p.mkt]), hovertemplate:'<b>%{customdata[0]}</b> %{customdata[1]}<br>%MKT/GMV %{x:.1%} · CM3 %{y:.1%}<br>GMV %{customdata[2]:$,.0f} · MKT %{customdata[3]:$,.0f}<extra></extra>'}],
    h.lay({xaxis:h.ax({tickformat:'.0%', title:{text:'%MKT/GMV', font:{size:11}}}), yaxis:h.ax({tickformat:'.0%', title:{text:'CM3 %', font:{size:11}}}), showlegend:false, margin:{l:56, r:8, t:8, b:46}, hovermode:'closest',
      shapes:[{type:'rect', xref:'x', yref:'y', x0:mM, x1:Math.max(mM + .01, ...b.map(p => p.mktPct)) * 1.05, y0:Math.min(mC - .01, ...b.map(p => p.cm3Pct)) * 1.1 - .02, y1:mC, fillcolor:'rgba(214,69,69,.07)', line:{width:0}, layer:'below'},
        {type:'line', xref:'x', yref:'paper', x0:mM, x1:mM, y0:0, y1:1, line:{color:'#D5D9DF', width:1.2}}, {type:'line', xref:'paper', yref:'y', x0:0, x1:1, y0:mC, y1:mC, line:{color:'#D5D9DF', width:1.2}}]}));
  document.getElementById('pvBurnTbl').innerHTML = '<thead><tr><th>SKU</th><th>Tên</th><th class="num">GMV</th><th class="num">MKT fee</th><th class="num">%MKT/GMV</th><th class="num">CM3 %</th></tr></thead><tbody>' +
    (burn.sort((a, b2) => b2.mkt - a.mkt).map(p => `<tr><td><b>${h.esc(p.sku)}</b></td><td class="name-cell" title="${h.esc(p.name)}">${h.esc(p.name.slice(0, 40))}</td><td class="num">${h.f$(p.gmv)}</td><td class="num">${h.f$(p.mkt)}</td><td class="num" style="color:var(--red);font-weight:700">${h.fP(p.mktPct)}</td><td class="num" style="color:${p.cm3Pct < 0 ? 'var(--red)' : 'var(--amber)'};font-weight:700">${h.fP(p.cm3Pct)}</td></tr>`).join('') || '<tr><td colspan="6" class="v2-note">Không có SKU nào trong vùng này.</td></tr>') + '</tbody>';
};

// =====================================================================
// Market: price → CM3 calculator
// =====================================================================
const R_LB = {DI:0.00617589, SPT:0.00617589, DS:0.11579795}, R_CBM = {DI:6.207626, SPT:6.207626, DS:116.392987};
const CU_LB = 0.00634563, CU_CBM = 6.378239, ARD = {DI:135, DS:168, SPT:35}, FRATE = 0.115 / 365;
// Same cascade as the V9.8 HTML (ported in ingest_v2.py / prepare_cm3_mart.py), per unit.
function cm3Calc(k, lane, price, revenue, adsR, promoR){
  const c = {fob:-k.fob, tariff:-k.fob * k.duty, inb:-Math.max(k.weight_lb * R_LB[lane], k.cbm * R_CBM[lane]), cirro:0, vt:0, perf:0, stor:0, pp:0, promo:0, ads:0, amex:0};
  let nmv;
  if(lane === 'SPT'){ nmv = revenue; }
  else { nmv = price * (1 - .75 * promoR); c.promo = -price * promoR; c.ads = -price * adsR; c.amex = price * adsR * .015; }
  if(lane === 'DI'){ c.vt = -revenue * .01; c.perf = -revenue * .005; }
  else if(lane === 'DS'){ c.cirro = -Math.max(k.weight_lb * CU_LB, k.cbm * CU_CBM); c.vt = -revenue * .1375; c.perf = -revenue * .005; c.stor = -k.cbm * 20.10; c.pp = -(1.5 + Math.max(k.weight_lb - 20, 0) * .1); }
  const ar = ARD[lane], io = lane === 'DS' ? 60 : 0;
  const fin = (c.fob * (ar - 120) + c.tariff * (ar - 68) + (c.inb + c.cirro) * (ar - io) + (c.pp + c.ads) * (ar - 103)) * FRATE;
  const pre = revenue + Object.values(c).reduce((a, b) => a + b, 0) + fin;
  let tu = 0;
  if((lane === 'DI' || lane === 'DS') && nmv > 0){ const csa = lane === 'DI' ? .505 : .40; const netPpm = (nmv - revenue + Math.abs(c.vt) + Math.abs(c.perf) + price * .25 * promoR) / nmv; tu = Math.max(0, csa - netPpm) * nmv; }
  return {c, fin, tu, revenue, cm3: pre - tu};
}
const CALC = {sku:null, k:null, hist:null};
V3.renderCalc = async function(host){
  const h = H(); if(!host) return;
  if(!host.dataset.built){
    host.dataset.built = '1';
    host.innerHTML = `<div class="card"><h3 style="margin:0 0 3px">Máy tính giá → CM3</h3><div class="hint">Chọn SKU, nhập giá bán muốn thử. Chi phí theo cost stack CM3 by Lane V9.8; Ads % và Promo % mặc định lấy theo 90 ngày gần nhất của SKU. Chart bên phải: giá bán và số bán theo tuần trong 2 năm qua, đường gạch là xu hướng (log-log), vạch cam là giá đang thử.</div>
      <div class="calc-grid" style="margin-top:8px"><div>
        <div class="calc-in">
          <div class="fld" style="grid-column:1/-1"><label for="ccSku">SKU</label><input id="ccSku" list="ccSkus" placeholder="Gõ SKU hoặc tên"><datalist id="ccSkus"></datalist></div>
          <div class="fld"><label for="ccPrice">Giá bán (ASP) $</label><input id="ccPrice" type="number" step="0.01" min="0"></div>
          <div class="fld"><label for="ccLane">Lane</label><select id="ccLane"><option>DI</option><option>DS</option><option>SPT</option></select></div>
          <div class="fld"><label for="ccAds">Ads % GMV</label><input id="ccAds" type="number" step="0.1" min="0"></div>
          <div class="fld"><label for="ccPromo">Promo % GMV</label><input id="ccPromo" type="number" step="0.1" min="0"></div>
          <div class="fld"><label for="ccRev">Sell-in / unit $</label><input id="ccRev" type="number" step="0.01" min="0"></div>
          <div class="fld"><label for="ccScale">Sell-in theo giá</label><select id="ccScale"><option value="1">Tỷ lệ theo giá (đổi list price)</option><option value="0">Giữ nguyên (chỉ giảm giá/deal)</option></select></div>
        </div>
        <div class="tiles" id="ccTiles" style="margin-top:10px"></div>
        <table class="cost-tbl" id="ccCosts" style="width:100%"></table>
        <div class="wf-note" id="ccNote"></div></div>
        <div><div id="ccHist" class="plot tall"></div><div class="readout" id="ccRead"></div></div></div></div>`;
    document.getElementById('ccSkus').innerHTML = ROWS.filter(r => h.isNum(r.cm3Base)).map(r => `<option value="${h.esc(r.sku)}">${h.esc(r.sku)} · ${h.esc((r.productName || '').slice(0, 60))}</option>`).join('');
    const pick = () => { const v = document.getElementById('ccSku').value.trim().toUpperCase().split(' ')[0]; if(v && v !== CALC.sku && h.skuInfo(v)) loadSku(v); };
    document.getElementById('ccSku').addEventListener('change', pick); document.getElementById('ccSku').addEventListener('keydown', e => { if(e.key === 'Enter') pick(); });
    ['ccPrice','ccLane','ccAds','ccPromo','ccRev'].forEach(id => document.getElementById(id).addEventListener('input', compute));
    document.getElementById('ccScale').addEventListener('change', () => { setRevDefault(); compute(); });
    document.getElementById('ccLane').addEventListener('change', () => { setRevDefault(); compute(); });
    document.getElementById('ccPrice').addEventListener('change', () => { if(document.getElementById('ccScale').value === '1') setRevDefault(); compute(); });
  }
  const want = (window.GS && GS.sku && h.skuInfo(GS.sku)) ? GS.sku : (CALC.sku || (ROWS.filter(r => h.isNum(r.cm3Base)).sort((a, b) => (b.actualGMV || 0) - (a.actualGMV || 0))[0] || {}).sku);
  if(want && want !== CALC.sku) loadSku(want);
};
function setRevDefault(){
  const k = CALC.k; if(!k) return; const lane = document.getElementById('ccLane').value;
  const base = lane === 'DI' ? k.rev_di : lane === 'DS' ? k.rev_ds : k.rev_spt;
  const price = +document.getElementById('ccPrice').value || k.asp_canon;
  const scale = document.getElementById('ccScale').value === '1' && k.asp_canon > 0 ? price / k.asp_canon : 1;
  document.getElementById('ccRev').value = (base * scale).toFixed(2);
}
async function loadSku(sku){
  const h = H(); CALC.sku = sku; document.getElementById('ccSku').value = sku;
  const {data, error} = await sb.rpc('cm3_inputs', {p_sku: sku});
  if(error || !data || !data.length){ CALC.k = null; document.getElementById('ccNote').innerHTML = error && h.missingSchema(error) ? 'Cần chạy supabase_schema_v3.sql và 08_cm3_cost_stack.sql.' : 'SKU này chưa có cost stack trong file CM3 V9.8.'; document.getElementById('ccCosts').innerHTML = ''; document.getElementById('ccTiles').innerHTML = ''; return; }
  const k = data[0]; ['fob','duty','weight_lb','cbm','asp_canon','rev_di','rev_ds','rev_spt'].forEach(f => k[f] = +k[f] || 0); CALC.k = k;
  const mx = window.V2.state.maxDate || todayISO();
  const [r90] = await Promise.all([h.rpcAll('sales_trend', {p_from: addDaysIso(mx, -89), p_to: mx, p_grain: 'month', p_skus: [sku]})]);
  const a = r90.reduce((t, r) => ({gmv:t.gmv + (+r.gmv || 0), ads:t.ads + (+r.ads || 0), promo:t.promo + (+r.promo || 0), units:t.units + (+r.units || 0)}), {gmv:0, ads:0, promo:0, units:0});
  const info = h.skuInfo(sku) || {};
  const asp = a.units ? a.gmv / a.units : k.asp_canon;
  document.getElementById('ccPrice').value = (asp || k.asp_canon).toFixed(2);
  document.getElementById('ccLane').value = ['DI','DS','SPT'].includes(k.lane) ? k.lane : 'DI';
  document.getElementById('ccAds').value = a.gmv ? (a.ads / a.gmv * 100).toFixed(1) : '7.0';
  document.getElementById('ccPromo').value = a.gmv ? (a.promo / a.gmv * 100).toFixed(1) : '0.0';
  setRevDefault();
  document.getElementById('ccNote').innerHTML = `${h.esc(info.productName || '')} · cost stack ${h.esc(k.source || '')}. 90 ngày gần nhất: ASP ${h.f$2(asp)}, ${h.fN(a.units)} units, TACOS ${h.fP(h.div(a.ads, a.gmv))}, Promo ${h.fP(h.div(a.promo, a.gmv))}.`;
  CALC.hist = await h.rpcAll('sales_trend_by_sku', {p_from: addDaysIso(mx, -728), p_to: mx, p_grain: 'week', p_skus: [sku]});
  compute();
}
function compute(){
  const h = H(), k = CALC.k; if(!k) return;
  const price = +document.getElementById('ccPrice').value || 0, lane = document.getElementById('ccLane').value;
  const adsR = (+document.getElementById('ccAds').value || 0) / 100, promoR = (+document.getElementById('ccPromo').value || 0) / 100, rev = +document.getElementById('ccRev').value || 0;
  const r = cm3Calc(k, lane, price, rev, adsR, promoR);
  // demand at this price from weekly history (log-log fit)
  const pts = (CALC.hist || []).filter(w => +w.units > 0 && +w.gmv > 0).map(w => ({p:+w.gmv / +w.units, u:+w.units, d:w.period}));
  let est = NaN, fit = null;
  if(pts.length >= 6){ fit = h.ols(pts.map(p => Math.log(p.p)), pts.map(p => Math.log(p.u))); if(price > 0) est = Math.exp(fit.a + fit.b * Math.log(price)); }
  const mktUnit = lane === 'SPT' ? 0 : price * (adsR + promoR);
  const monthUnits = h.isNum(est) ? est * 30 / 7 : NaN;
  document.getElementById('ccTiles').innerHTML = [['CM3 / unit', h.f$2(r.cm3), `<span>${h.fP(price ? r.cm3 / price : NaN)} giá bán</span>`], ['MKT fee / unit', h.f$2(mktUnit), `<span>Ads ${h.fP(adsR)} + Promo ${h.fP(promoR)}</span>`],
    ['Units / tháng (ước tính)', h.fN(monthUnits), '<span>theo xu hướng giá–số bán</span>'], ['CM3 / tháng (ước tính)', h.f$(monthUnits * r.cm3), `<span>GMV ≈ ${h.f$(monthUnits * price)}</span>`]]
    .map(([a, b, d]) => `<div class="tile"><div class="k">${a}</div><div class="v">${b}</div><div class="d">${d}</div></div>`).join('');
  const L = {fob:'FOB', tariff:'Thuế nhập khẩu', inb:'Inbound logistics', cirro:'Cirro unload', vt:'VT / Co-op', perf:'Performance 0.5%', stor:'Storage', pp:'Pick & pack', promo:'Promo', ads:'Ads', amex:'Amex hoàn ads'};
  const rowsC = [['Doanh thu sell-in', r.revenue], ...Object.entries(r.c).filter(([, v]) => Math.abs(v) > 1e-4).map(([q, v]) => [L[q] || q, v]), ['Chi phí vốn (financing)', r.fin], ['True-up', -r.tu]];
  document.getElementById('ccCosts').innerHTML = '<tbody>' + rowsC.map(([l, v]) => `<tr><td>${l}</td><td class="n" style="color:${v < 0 ? 'var(--red)' : 'var(--ink)'}">${v < 0 ? '−' : ''}$${Math.abs(v).toFixed(2)}</td><td class="n wf-note">${price ? (v / price * 100).toFixed(1) + '%' : ''}</td></tr>`).join('') +
    `<tr style="border-top:2px solid var(--line);font-weight:800"><td>CM3 / unit</td><td class="n" style="color:${r.cm3 < 0 ? 'var(--red)' : 'var(--green)'}">${r.cm3 < 0 ? '−' : ''}$${Math.abs(r.cm3).toFixed(2)}</td><td class="n">${price ? (r.cm3 / price * 100).toFixed(1) + '%' : ''}</td></tr></tbody>`;
  // history chart
  const now = Date.now();
  const age = pts.map(p => (now - new Date(p.d + 'T00:00:00')) / 864e5);
  const data = [{type:'scatter', mode:'markers', x:pts.map(p => p.p), y:pts.map(p => p.u), name:'Tuần đã bán', marker:{size:9, color:age, colorscale:[[0, '#002859'], [1, '#C9D6EA']], cmin:0, cmax:730, line:{width:1, color:'#fff'}, colorbar:{title:{text:'Ngày trước', font:{size:10}}, thickness:8, len:.6, outlinewidth:0}},
    customdata:pts.map(p => p.d), hovertemplate:'Tuần %{customdata}<br>ASP %{x:$.2f} · %{y:,.0f} units<extra></extra>'}];
  if(fit){ const ps = pts.map(p => p.p); const lo = Math.min(...ps, price || Infinity) * .95, hi = Math.max(...ps, price || 0) * 1.05; const xs = Array.from({length:30}, (_, i) => lo * Math.pow(hi / lo, i / 29)); data.push({type:'scatter', mode:'lines', x:xs, y:xs.map(x => Math.exp(fit.a + fit.b * Math.log(x))), name:'Xu hướng', line:{color:h.PAL.ink, width:1.4, dash:'dash'}, hoverinfo:'skip'}); }
  h.draw('ccHist', data, h.lay({xaxis:h.ax({type:'log', tickprefix:'$', title:{text:'Giá bán trung bình tuần (log)', font:{size:11}}}), yaxis:h.ax({type:'log', tickformat:'~s', title:{text:'Units / tuần (log)', font:{size:11}}}), showlegend:false, margin:{l:56, r:8, t:8, b:46}, hovermode:'closest',
    shapes: price ? [{type:'line', xref:'x', yref:'paper', x0:price, x1:price, y0:0, y1:1, line:{color:'#FF7000', width:2}}] : [], annotations: price && h.isNum(est) ? [{x:Math.log10(price), y:Math.log10(est), xref:'x', yref:'y', text:`${h.f$2(price)} → ~${h.fN(est)} units/tuần`, showarrow:true, arrowcolor:'#FF7000', ax:40, ay:-30, font:{size:11, color:'#7A3A00'}, bgcolor:'#FFF3EA'}] : []}));
  document.getElementById('ccRead').innerHTML = fit ? `<b>Độ co giãn ≈ ${fit.b.toFixed(2)}</b> (từ ${pts.length} tuần): giá tăng 10% thì số bán thay đổi khoảng ${(fit.b * 10).toFixed(0)}%. Ước tính chỉ dựa trên lịch sử giá–số bán của SKU này, chưa tách ảnh hưởng của mùa vụ, deal và ads.` : 'Chưa đủ tuần có bán hàng để ước tính xu hướng giá–số bán.';
}

// =====================================================================
// Projects: quick entry
// =====================================================================
const PJ = {rows:[], open:new Set(), filter:''};
const TEMPLATE = `Topic: Soft Kettlebell launch
Nhóm: Standard Kettlebells
Trạng thái: Đang làm
Ngày: ${new Date().toLocaleDateString('en-GB').slice(0, 5)}
Nội dung: Hàng đã nhập kho FBA, chờ listing live; đặt lịch chạy coupon tuần sau`;
const KEYS = { topic:/^(topic|chủ đề|chu de|dự án|du an|project|sản phẩm mới|npd)$/i, group:/^(nhóm|nhom|group|product group|pl|product line|main pl|line)$/i, status:/^(trạng thái|trang thai|status|tt)$/i, date:/^(ngày|ngay|date|update|ngày update)$/i, content:/^(nội dung|noi dung|content|note|ghi chú|ghi chu|update|chi tiết|chi tiet)$/i, author:/^(người|nguoi|pic|author|by|người cập nhật)$/i };
const STATUS = [['Done', /(xong|hoàn thành|hoan thanh|done|completed|đã live|da live|live rồi|closed)/i], ['Issue', /(vướng|vuong|issue|blocked|block|lỗi|loi|delay|trễ|tre|rủi ro|risk)/i], ['Pending', /(chờ|cho duyet|pending|waiting|hold|tạm dừng)/i], ['Planned', /(kế hoạch|ke hoach|plan|sắp|sap|chưa bắt đầu)/i], ['In progress', /(đang|dang|in progress|doing|wip|triển khai|trien khai)/i]];
function normStatus(t){ for(const [s, rx] of STATUS) if(rx.test(t || '')) return s; return null; }
function parseProject(text){
  const out = {topic:'', group:'', status:'', date:'', content:'', author:''}; const rest = [];
  String(text || '').split(/\n|\s\|\s/).map(l => l.trim()).filter(Boolean).forEach(line => {
    const m = line.match(/^([^:：]{1,24})\s*[:：]\s*(.*)$/);
    const k = m && Object.keys(KEYS).find(key => KEYS[key].test(m[1].trim()));
    if(k) out[k] = (out[k] ? out[k] + ' ' : '') + m[2].trim(); else rest.push(line);
  });
  const all = text || '';
  if(!out.topic && rest.length){ const first = rest.shift(); const mm = first.match(/^(.{3,60}?)\s+[-–:]\s+(.*)$/); if(mm){ out.topic = mm[1]; rest.unshift(mm[2]); } else out.topic = first.slice(0, 80); }
  if(!out.content) out.content = rest.join('\n');
  if(!out.status) out.status = normStatus(all) || 'In progress'; else out.status = normStatus(out.status) || out.status;
  const dm = (out.date || all).match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  const now = new Date();
  if(dm){ const y = dm[3] ? (dm[3].length === 2 ? 2000 + +dm[3] : +dm[3]) : now.getFullYear(); out.date = y + '-' + String(+dm[2]).padStart(2, '0') + '-' + String(+dm[1]).padStart(2, '0'); } else out.date = todayISO();
  if(!out.group){ const names = [...new Set(ROWS.flatMap(r => [r.mainPL, r.subPL]).filter(n => n && n !== 'Unclassified'))].sort((a, b) => b.length - a.length); const hit = names.find(n => all.toLowerCase().includes(n.toLowerCase())); out.group = hit || ''; }
  if(!out.author){ try { const s = JSON.parse(localStorage.getItem('y4a_chat_session_v1') || 'null'); if(s) out.author = s.name; } catch(e){} }
  return out;
}
async function renderProjects(){
  const h = H(); const host = document.getElementById('projV3'); if(!host) return;
  if(!host.dataset.built){
    host.dataset.built = '1';
    host.innerHTML = `<div class="card proj-quick"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><h3 style="margin:0">Cập nhật nhanh dự án / sản phẩm mới</h3><button class="btn small" type="button" id="pjTpl">Chèn mẫu</button></div>
      <div class="hint">Gõ một khối như tin nhắn chat. Có thể dùng mẫu “Topic / Nhóm / Trạng thái / Ngày / Nội dung”, hoặc gõ tự do (VD: <i>Soft KB launch - đang chờ listing live, 05/10 chạy coupon</i>); hệ thống tự tách topic, nhóm sản phẩm, trạng thái, ngày. Ctrl+Enter để lưu.</div>
      <textarea id="pjText" placeholder="${h.esc(TEMPLATE)}"></textarea>
      <div class="pparse" id="pjParsed"></div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn primary" type="button" id="pjSave">Lưu cập nhật</button><span class="wf-note">Trạng thái nhận diện: Done · In progress · Issue · Pending · Planned</span></div></div>
      <div class="card"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><h3 style="margin:0">Trạng thái dự án</h3>
        <div class="cv-toggle" id="pjFilter"><button class="cv-btn active" data-s="" type="button">Tất cả</button>${['In progress','Issue','Pending','Planned','Done'].map(s => `<button class="cv-btn" data-s="${s}" type="button">${s}</button>`).join('')}</div></div>
        <div class="hint">Mỗi topic lấy cập nhật mới nhất. Bấm ▸ để xem lịch sử.</div><div class="tablewrap"><table id="pjTable"></table></div></div>`;
    const ta = document.getElementById('pjText');
    const preview = () => { const p = parseProject(ta.value); document.getElementById('pjParsed').innerHTML = ta.value.trim() ? [['Topic', p.topic], ['Nhóm', p.group || '—'], ['Trạng thái', p.status], ['Ngày', p.date.split('-').reverse().join('/')], ['Người', p.author || '—'], ['Nội dung', (p.content || '—').slice(0, 120)]].map(([k, v]) => `<span><b>${k}:</b> ${h.esc(v)}</span>`).join('') : ''; };
    ta.addEventListener('input', preview);
    ta.addEventListener('keydown', e => { if(e.key === 'Enter' && (e.ctrlKey || e.metaKey)){ e.preventDefault(); document.getElementById('pjSave').click(); } });
    document.getElementById('pjTpl').onclick = () => { ta.value = TEMPLATE; preview(); ta.focus(); };
    document.getElementById('pjSave').onclick = async () => {
      const raw = ta.value.trim(); if(!raw){ h.toast('Gõ nội dung cập nhật trước'); return; }
      const p = parseProject(raw); if(!p.topic){ h.toast('Chưa nhận ra topic'); return; }
      const {error} = await sb.from('project_updates').insert({topic:p.topic, product_group:p.group || null, status:p.status, content:p.content, update_date:p.date, author:p.author || null, raw_text:raw});
      if(error){ h.toast(h.missingSchema(error) ? 'Cần chạy supabase_schema_v3.sql trước' : 'Không lưu được: ' + error.message); return; }
      ta.value = ''; preview(); h.toast('Đã lưu cập nhật'); await loadProjects(); drawProjects();
    };
    document.getElementById('pjFilter').onclick = e => { const b = e.target.closest('[data-s]'); if(!b) return; PJ.filter = b.dataset.s; document.querySelectorAll('#pjFilter .cv-btn').forEach(x => x.classList.toggle('active', x === b)); drawProjects(); };
  }
  await loadProjects(); drawProjects();
}
async function loadProjects(){ try { PJ.rows = await H().selectAll('project_updates', q => q.order('update_date', {ascending:false})); } catch(e){ PJ.rows = []; PJ.err = e; } }
function drawProjects(){
  const h = H(); const t = document.getElementById('pjTable'); if(!t) return;
  if(PJ.err && h.missingSchema(PJ.err)){ t.innerHTML = '<tr><td class="v2-note">Cần chạy supabase_schema_v3.sql để bật Projects mới.</td></tr>'; return; }
  const by = new Map(); PJ.rows.forEach(r => { const a = by.get(r.topic) || []; a.push(r); by.set(r.topic, a); });
  const topics = [...by.entries()].map(([topic, list]) => { list.sort((a, b) => (b.update_date + b.created_at).localeCompare(a.update_date + a.created_at)); return {topic, list, last:list[0]}; })
    .filter(x => !PJ.filter || x.last.status === PJ.filter).sort((a, b) => (b.last.update_date || '').localeCompare(a.last.update_date || ''));
  const cls = s => String(s || '').replace(/\s/g, '-');
  t.innerHTML = '<thead><tr><th>Topic</th><th>Nhóm</th><th>Trạng thái</th><th>Cập nhật mới nhất</th><th>Ngày</th><th>Người</th><th class="num">Số lần</th></tr></thead><tbody>' +
    (topics.map(x => { const open = PJ.open.has(x.topic); return `<tr class="clickable" data-t="${h.esc(x.topic)}"><td style="white-space:normal;min-width:160px"><span style="display:inline-block;width:14px">${open ? '▾' : '▸'}</span><b>${h.esc(x.topic)}</b></td><td>${h.esc(x.last.product_group || '')}</td><td><span class="pst ${cls(x.last.status)}">${h.esc(x.last.status || '')}</span></td><td style="white-space:normal;min-width:260px">${h.esc(x.last.content || '')}</td><td>${h.dm(x.last.update_date)}</td><td>${h.esc(x.last.author || '')}</td><td class="num">${x.list.length}</td></tr>` +
      (open ? x.list.slice(1).map(r => `<tr class="sub"><td></td><td>${h.esc(r.product_group || '')}</td><td><span class="pst ${cls(r.status)}">${h.esc(r.status || '')}</span></td><td style="white-space:normal">${h.esc(r.content || '')}</td><td>${h.dm(r.update_date)}</td><td>${h.esc(r.author || '')}</td><td></td></tr>`).join('') : ''); }).join('') || '<tr><td colspan="7" class="v2-note">Chưa có cập nhật nào.</td></tr>') + '</tbody>';
  t.querySelectorAll('tr.clickable').forEach(tr => tr.onclick = () => { const k = tr.dataset.t; PJ.open.has(k) ? PJ.open.delete(k) : PJ.open.add(k); drawProjects(); });
}

// ------------------------------------------------------------------ routing

// =====================================================================
// Market research library (market_reports / market_insights / market_tables)
// =====================================================================
const RS = {cache:new Map(), cat:null, src:'', q:'', view:'tbl', open:new Set()};
const PCT_COL = /%|rate|share|acos|tacos|ctr|\bcr\b|growth|yoy|delta_pct|tỷ lệ|thị phần/i;
function rsVal(v, col){
  const h = H();
  if(v === null || v === undefined || v === '') return {t:'', num:false};
  if(typeof v === 'number'){
    if(PCT_COL.test(col) && Math.abs(v) <= 1.5) return {t:(v * 100).toFixed(1) + '%', num:true};
    const a = Math.abs(v);
    return {t: a >= 1000 ? v.toLocaleString('en-US', {maximumFractionDigits:0}) : v.toLocaleString('en-US', {maximumFractionDigits:2}), num:true};
  }
  if(typeof v === 'boolean') return {t: v ? '✓' : '—', num:false};
  if(typeof v === 'object') return {t: h.esc(JSON.stringify(v)), num:false};
  let t = h.esc(String(v));
  t = t.replace(/(https?:\/\/[^\s<]+)/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.length > 40 ? u.slice(0, 38) + '…' : u}</a>`);
  if(/^B0[A-Z0-9]{8}$/.test(String(v))) t = `<a href="https://www.amazon.com/dp/${v}" target="_blank" rel="noopener">${t}</a>`;
  return {t, num:false};
}
async function rsLoad(cat){
  if(RS.cache.has(cat)) return RS.cache.get(cat);
  const h = H();
  const [rp, ins, tbl] = await Promise.all([
    h.selectAll('market_reports', q => q.eq('category', cat)),
    Promise.resolve([]),
    h.selectAll('market_tables', q => q.eq('category', cat).order('sort', {ascending:true})),
  ]);
  const d = {rp, ins, tbl};
  RS.cache.set(cat, d);
  return d;
}
V3.researchCategories = async function(){
  try { const rp = await H().selectAll('market_reports', q => q); return [...new Set(rp.map(r => r.category))]; } catch(e){ return []; }
};
V3.renderResearch = async function(host, cat){
  const h = H();
  if(!host) return;
  if(RS.cat !== cat){ RS.cat = cat; RS.src = ''; RS.q = ''; RS.open = new Set(); RS.openG = null; }
  let d;
  try { d = await rsLoad(cat); }
  catch(e){ host.innerHTML = h.missingSchema(e) ? '<div class="card"><div class="notice">Chưa có thư viện nghiên cứu. Chạy <b>00b_schema_v3.sql</b> và <b>09_market_research.sql</b>.</div></div>' : '<div class="card"><div class="notice">Không tải được nghiên cứu: ' + h.esc(e.message || e) + '</div></div>'; return; }
  
  const srcs = d.rp.length ? d.rp : [...new Set([...d.ins, ...d.tbl].map(x => x.source))].map(s2 => ({source:s2}));
  if(!d.tbl.length){ host.innerHTML = ''; return; }
  if(!RS.openG){ RS.openG = new Set(); d.tbl.slice(0, 3).forEach(t => RS.open.add(String(t.id))); }
  host.innerHTML = `<div class="card"><h3 style="margin:0 0 3px">Dữ liệu thị trường & đối thủ — ${h.esc(cat)}</h3>
    <div class="hint">Bảng market size, giá theo brand/variation, danh sách đối thủ (ASIN, giá, rating), keyword, buy box — trích từ file nghiên cứu.</div>
    <div class="rs-src">${srcs.map(r => `<div class="s"><b>${h.esc(r.title && !/^STRATEGY PLAN/i.test(r.title) ? r.title : r.source)}</b><br>${[r.kind, r.product_line, r.pic ? 'PIC ' + r.pic : '', r.plan_date ? 'Plan ' + r.plan_date : ''].filter(Boolean).map(h.esc).join(' · ')}</div>`).join('')}</div>
    <div class="rs-bar"><span class="result-count" style="margin:0">${d.tbl.length} bảng</span>
      <select id="rsSrc"><option value="">Tất cả file (${srcs.length})</option>${srcs.map(r => `<option value="${h.esc(r.source)}">${h.esc(r.source)}</option>`).join('')}</select>
      <input id="rsQ" type="search" placeholder="Tìm trong nghiên cứu (brand, SKU, từ khóa…)"></div>
    <div id="rsBody"></div></div>`;
  host.querySelector('#rsSrc').value = RS.src;
  host.querySelector('#rsQ').value = RS.q;
  host.querySelector('#rsSrc').onchange = e => { RS.src = e.target.value; rsDraw(host, d); };
  let tm; host.querySelector('#rsQ').oninput = e => { clearTimeout(tm); tm = setTimeout(() => { RS.q = e.target.value.trim(); rsDraw(host, d); }, 200); };
  rsDraw(host, d);
};
function rsDraw(host, d){
  const h = H(); const body = host.querySelector('#rsBody'); const q = RS.q.toLowerCase();
  const bySrc = x => !RS.src || x.source === RS.src;
  const oneSrc = RS.src || new Set([...d.ins, ...d.tbl].map(x => x.source)).size <= 1;
  const secOf = x => (oneSrc ? '' : x.source.replace(/\.(xlsx|html)$/i, '') + ' · ') + (x.sheet && x.sheet !== 'report' ? x.sheet + ' · ' : '') + (x.section || 'Khác');
  const items = RS.view === 'ins'
    ? d.ins.filter(bySrc).filter(x => !q || [x.section, x.label, x.content].join(' ').toLowerCase().includes(q))
    : d.tbl.filter(bySrc).filter(t => !q || [t.section, t.title, JSON.stringify(t.columns), JSON.stringify(t.rows)].join(' ').toLowerCase().includes(q));
  if(!items.length){ body.innerHTML = `<div class="rs-empty">${RS.view === 'ins' ? 'Không có đoạn phân tích phù hợp.' : 'Không có bảng phù hợp.'}</div>`; return; }
  const groups = []; const gi = new Map();
  items.forEach(x => { const k = secOf(x); if(!gi.has(k)){ gi.set(k, groups.length); groups.push({k, list:[]}); } groups[gi.get(k)].list.push(x); });
  const openG = k => q ? true : RS.openG ? RS.openG.has(k) : false;
  if(!RS.openG || !RS.openG.size) RS.openG = new Set(groups.map(g => g.k));
  let n = 0;
  body.innerHTML = `<div class="hint" style="margin:0 0 4px">${groups.length} mục · bấm tiêu đề để mở/đóng · <a href="#" id="rsAll">mở tất cả</a> · <a href="#" id="rsNone">đóng tất cả</a></div>` + groups.map(g => {
    const inner = RS.view === 'ins'
      ? g.list.map(x => { const i = n++; const long = x.content.length > 600;
          return `<div class="rs-ins">${x.label ? `<div class="lb">${h.esc(x.label)}</div>` : ''}<div class="tx${long ? ' clip' : ''}" id="rsi${i}">${h.esc(x.content)}</div>${long ? `<button class="rs-more" type="button" data-i="${i}">Xem thêm</button>` : ''}</div>`; }).join('')
      : g.list.map(t => { const rows = Array.isArray(t.rows) ? t.rows : [];
          return `<details class="rs-tbl" data-id="${t.id}" ${RS.open.has(String(t.id)) || (q && items.length <= 6) ? 'open' : ''}><summary>${h.esc(t.title || t.section || 'Bảng')}<span class="n">${rows.length} dòng · ${(t.columns || []).length} cột</span></summary><div class="rs-tw"></div></details>`; }).join('');
    return `<details class="rs-grp" data-k="${h.esc(g.k)}" ${openG(g.k) ? 'open' : ''}><summary class="rs-sec">${h.esc(g.k)} <span style="font-weight:600;color:var(--muted);text-transform:none">(${g.list.length})</span></summary>${inner}</details>`;
  }).join('');
  body.querySelectorAll('details.rs-grp').forEach(det => det.addEventListener('toggle', () => { if(q) return; det.open ? RS.openG.add(det.dataset.k) : RS.openG.delete(det.dataset.k); }));
  body.querySelector('#rsAll').onclick = e => { e.preventDefault(); groups.forEach(g => RS.openG.add(g.k)); rsDraw(host, d); };
  body.querySelector('#rsNone').onclick = e => { e.preventDefault(); RS.openG.clear(); rsDraw(host, d); };
  body.querySelectorAll('.rs-more').forEach(b => b.onclick = () => { const t = body.querySelector('#rsi' + b.dataset.i); const c = t.classList.toggle('clip'); b.textContent = c ? 'Xem thêm' : 'Thu gọn'; });
  if(RS.view === 'ins') return;
  const fill = det => {
    const t = items.find(x => String(x.id) === det.dataset.id); const w = det.querySelector('.rs-tw'); if(!t || w.dataset.done) return;
    const cols = t.columns || [];
    const rows = (t.rows || []).filter(r => !q || JSON.stringify(r).toLowerCase().includes(q) || [t.title, t.section].join(' ').toLowerCase().includes(q));
    w.innerHTML = `<table><thead><tr>${cols.map(c => `<th>${h.esc(String(c))}</th>`).join('')}</tr></thead><tbody>${rows.map(r => '<tr>' + cols.map((c, k) => { const v = rsVal(r[k], String(c)); return `<td class="${v.num ? 'num' : ''}">${v.t}</td>`; }).join('') + '</tr>').join('')}</tbody></table>`;
    w.dataset.done = '1';
  };
  body.querySelectorAll('details.rs-tbl').forEach(det => { if(det.open) fill(det); det.addEventListener('toggle', () => { if(det.open){ RS.open.add(det.dataset.id); fill(det); } else RS.open.delete(det.dataset.id); }); });
}


// =====================================================================
// Tracking: live race (hour-level sales, dark panel)
//  - Ngày: one day by hour (sales_hourly), vs the day before / same day last week
//  - MTD:  month start → chosen day by day (sales_daily), vs target pace
//  - checks ingest_runs every 5 min and reloads when a new hourly load has landed (the source file is often
//    refreshed after the :05 flow run, so a fixed :07 refresh kept showing the previous hour), US Pacific clock
// =====================================================================
const LV = {date:null, dates:[], follow:true, by:'pic', mode:'day', rows:null, key:'', lastHour:{}, cur:null, playing:false, timer:null, clock:null, lastRefresh:0,
  // Base / Stretch target of the race (targets_monthly.stretch_*), remembered in this browser, separate from the Target section's switch
  target:(() => { try { return localStorage.getItem('lvTarget') === 'stretch' ? 'stretch' : 'base'; } catch(e){ return 'base'; } })()};
// stretch data loaded for the month on screen (dashboard.html sets HAS_STRETCH in loadMonth)
const liveHasStretch = () => typeof HAS_STRETCH !== 'undefined' && HAS_STRETCH;
const LIVE_C = {gmv:'#d95926', gmv2:'#FF8A3D', mkt:'#3987e5', ok:'#199e70', ink:'#E8EEF7', mute:'#8A97AD', grid:'#1E2B44', y:'#7C8BA6', w:'#5A6A86'};
const LIVE_POLL_MS = 5 * 60 * 1000;
const liveLay = extra => Object.assign({paper_bgcolor:'rgba(0,0,0,0)', plot_bgcolor:'rgba(0,0,0,0)', font:{family:'Calibri, Segoe UI, Roboto, Arial, sans-serif', color:LIVE_C.ink, size:11.5},
  margin:{l:48, r:14, t:8, b:34}, hoverlabel:{bgcolor:'#0F1729', bordercolor:'#2A3A5A', font:{color:LIVE_C.ink, size:12}}, showlegend:false}, extra || {});
const liveAx = extra => Object.assign({gridcolor:LIVE_C.grid, zeroline:false, linecolor:'#2A3A5A', tickfont:{color:LIVE_C.mute, size:10.5}}, extra || {});
const liveMoney = v => '$' + Math.round(v).toLocaleString('en-US');
const liveDay = iso => +iso.slice(8, 10);
const liveMonthStart = iso => iso.slice(0, 8) + '01';
const liveDim = iso => new Date(+iso.slice(0, 4), +iso.slice(5, 7), 0).getDate();
async function liveLastHour(d){
  if(d in LV.lastHour) return LV.lastHour[d];
  const r = await sb.from('sales_hourly').select('hour').eq('date', d).order('hour', {ascending:false}).limit(1);
  return (LV.lastHour[d] = !r.error && r.data && r.data[0] ? +r.data[0].hour : -1);
}
async function liveLoad(){
  const h = H();
  if(!LV.dates.length){
    const r = await sb.from('sales_hourly').select('date').order('date', {ascending:false}).limit(1);
    if(r.error) throw r.error;
    const last = r.data && r.data[0] && r.data[0].date; if(!last) return false;
    LV.dates = Array.from({length:14}, (_, i) => addDaysIso(last, -i));
    if(LV.follow || !LV.dates.includes(LV.date)){
      LV.date = last; LV.follow = true;
      // just past midnight (US) the new day is nearly empty: open the previous day until 05h is in
      if(LV.mode === 'day' && await liveLastHour(last) < 5) LV.date = addDaysIso(last, -1);
    }
  }
  const d0 = LV.date;
  if(LV.mode === 'mtd'){
    const key = 'mtd|' + d0;
    if(LV.key !== key){
      LV.rows = (await h.selectPar('sales_daily', q => q.gte('date', liveMonthStart(d0)).lte('date', d0), ['id']))
        .filter(r => !HIDDEN_SKUS.has(r.sku))
        .map(r => ({sku:r.sku, date:r.date, units:r.units, gmv:r.gmv, ads:r.ads, promo:r.promo, clicks:r.total_clicks, glance_views:r.glance_views}));
      LV.key = key;
    }
  } else {
    const want = [d0, addDaysIso(d0, -1), addDaysIso(d0, -7)], key = 'day|' + want.join('|');
    if(LV.key !== key){ LV.rows = (await h.selectPar('sales_hourly', q => q.in('date', want), ['sku', 'ts'])).filter(r => !HIDDEN_SKUS.has(r.sku)); LV.key = key; }
  }
  await liveLastHour(d0);
  return true;
}
function liveAgg(rows){ const a = {units:0, gmv:0, ads:0, promo:0, clicks:0, gv:0}; rows.forEach(r => { a.units += +r.units || 0; a.gmv += +r.gmv || 0; a.ads += +r.ads || 0; a.promo += +r.promo || 0; a.clicks += +r.clicks || 0; a.gv += +r.glance_views || 0; }); a.mkt = a.ads + a.promo; return a; }
function liveCum(rows, upto){ const by = Array(24).fill(0); rows.forEach(r => { by[+r.hour] += +r.gmv || 0; }); let c = 0; return by.map((v, i) => i <= upto ? (c += v) : null); }
// targets of the month being raced (only when the loaded month is that month)
function liveTargets(d0){
  const month = (document.getElementById('fMonth') || {}).value || '';
  const ok = month.slice(0, 7) === d0.slice(0, 7) && typeof ROWS !== 'undefined';
  const stretch = LV.target === 'stretch' && liveHasStretch();
  const t = {ok, gmv:0, units:0, mkt:0, by:new Map(), stretch, lbl: stretch ? 'stretch target' : 'target'};
  if(!ok) return t;
  // ROWS always carry the base target; stretch per SKU in r.tStretch (base when a SKU has none)
  ROWS.forEach(r => {
    const s = stretch ? (r.tStretch || r.tBase) : null;
    const gmv = s ? s.gmv : (r.targetGMV || 0);
    t.gmv += gmv; t.units += s ? s.units : (r.targetUnits || 0); t.mkt += s ? s.ads + s.promo : (r.mktTarget || 0);
    const g = LV.by === 'pic' ? (r.pic || 'Unassigned') : (r.mainPL || 'Unclassified'); t.by.set(g, (t.by.get(g) || 0) + gmv); });
  t.ok = t.gmv > 0; return t;
}
function liveClock(){
  const el = document.getElementById('lvClock'); if(!el) return;
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {timeZone:'America/Los_Angeles', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false, weekday:'short', month:'2-digit', day:'2-digit', timeZoneName:'short'}).formatToParts(now);
  const g = k => (parts.find(p => p.type === k) || {}).value || '';
  const vn = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Ho_Chi_Minh', hour:'2-digit', minute:'2-digit', hour12:false}).format(now);
  const mins = LV.lastLoad ? Math.max(0, Math.round((now - new Date(LV.lastLoad)) / 60000)) : null;
  el.innerHTML = `<span class="ck-t">${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}<small>:${g('second')}</small></span><span class="ck-z">${g('timeZoneName')} · ${g('weekday')} ${g('day')}/${g('month')}</span><span class="ck-s">VN ${vn}${mins === null ? '' : ' · dữ liệu nạp ' + mins + '′ trước'}</span>`;
}
// latest successful hourly load (ingest_runs is publicly readable)
async function liveLatestLoad(){
  try {
    const r = await sb.from('ingest_runs').select('id, ran_at').eq('status', 'ok').like('source', '%hourly%').order('ran_at', {ascending:false}).limit(1);
    return r.data && r.data[0] ? r.data[0] : null;
  } catch(e){ return null; }
}
function liveSchedule(){
  clearTimeout(LV.timer);
  LV.timer = setTimeout(async () => {
    const last = await liveLatestLoad();
    if(last && LV.lastLoadId != null && last.id !== LV.lastLoadId) liveRefreshAll();
    if(last){ LV.lastLoadId = last.id; LV.lastLoad = last.ran_at; }
    liveSchedule();
  }, LIVE_POLL_MS);
}
// reload the live race and, when it is safe, the month data behind the other Tracking cards
async function liveRefreshAll(){
  if(document.visibilityState !== 'visible'){ LV.pending = true; return; }
  LV.pending = false; LV.lastRefresh = Date.now();
  if(!LV.playing){ LV.key = ''; LV.dates = []; LV.lastHour = {}; LV.cur = null; V3.renderLive().catch(e => console.warn(e)); }
  const ae = document.activeElement, typing = ae && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && /text|search|number|date/.test(ae.type)));
  const sel = document.getElementById('fMonth');
  if(V2.activeTab === 'sales' && !typing && sel && sel.value && sel.value.slice(0, 7) === (LV.date || '').slice(0, 7)) sel.dispatchEvent(new Event('change'));
}
V3.renderLive = async function(){
  const host = document.getElementById('liveRace'); if(!host) return;
  const h = H();
  try { if(!(await liveLoad())){ host.innerHTML = ''; return; } }
  catch(e){ host.innerHTML = h.missingSchema(e) ? '' : `<div class="live"><div class="live-empty">Không tải được số theo giờ: ${h.esc(e.message || e)}</div></div>`; return; }
  if(!host.dataset.built){
    host.dataset.built = '1';
    host.innerHTML = `<div class="live" role="region" aria-label="Live race">
      <div class="live-h"><span class="live-dot">LIVE</span><h2>Prime Big Deal Days · <em>Live race</em></h2>
        <div class="live-clock" id="lvClock" title="Giờ Mỹ (Los Angeles, Pacific Time). Dashboard kiểm tra mỗi 5 phút và tự làm mới ngay khi có lần nạp dữ liệu mới."></div>
        <div class="live-ctl"><div class="seg" role="group" aria-label="Khoảng thời gian"><button type="button" data-mode="day">Ngày</button><button type="button" data-mode="mtd">MTD</button></div>
          <select id="lvDate" aria-label="Ngày"></select>
          <div class="seg" role="group" aria-label="Nhóm theo"><button type="button" data-by="pic">PIC</button><button type="button" data-by="pl">Product line</button></div>
          <div class="seg" role="group" aria-label="Target"><button type="button" data-tg="base">Base</button><button type="button" data-tg="stretch">Stretch</button></div>
          <button type="button" id="lvPlay" title="Phát lại cuộc đua">▶ Replay</button></div></div>
      <div class="live-sub" id="lvSub"></div>
      <div class="live-kpis" id="lvKpis"></div>
      <div class="live-grid"><div class="live-card"><h3>Đường đua GMV</h3><div class="hint" id="lvLaneHint"></div><div id="lvLanes"></div></div>
        <div class="live-card"><h3 id="lvCumT"></h3><div class="hint" id="lvCumH"></div><div id="lvCum" class="plot"></div><div class="live-legend" id="lvLeg"></div></div></div>
      <div class="live-row"><div class="live-card"><h3>Top Product line · GMV</h3><div class="hint" id="lvTopGH"></div><div id="lvTopG" class="plot sm"></div></div>
        <div class="live-card"><h3>Top Product line · MKT spend</h3><div class="hint">Ads + promo; nhãn là %MKT/GMV — cao là đang đốt tiền. Rê chuột để xem SKU tốn nhất.</div><div id="lvTopM" class="plot sm"></div></div></div></div>`;
    host.querySelector('#lvDate').onchange = e => { LV.date = e.target.value; LV.follow = e.target.selectedIndex === 0; LV.cur = null; V3.renderLive(); };
    host.querySelectorAll('[data-by]').forEach(b => b.onclick = () => { LV.by = b.dataset.by; V3.renderLive(); });
    host.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { if(LV.mode === b.dataset.mode || LV.playing) return; LV.mode = b.dataset.mode; LV.cur = null; V3.renderLive(); });
    host.querySelectorAll('[data-tg]').forEach(b => b.onclick = () => { if(b.disabled || LV.target === b.dataset.tg) return;
      LV.target = b.dataset.tg; try { localStorage.setItem('lvTarget', LV.target); } catch(e){} V3.renderLive(); });
    host.querySelector('#lvPlay').onclick = () => liveReplay();
    liveClock(); clearInterval(LV.clock); LV.clock = setInterval(liveClock, 1000);
    liveLatestLoad().then(l => { if(l){ LV.lastLoadId = l.id; LV.lastLoad = l.ran_at; } });
    liveSchedule();
    document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible' && (LV.pending || Date.now() - LV.lastRefresh > 65 * 60 * 1000 && LV.lastRefresh)) liveRefreshAll(); });
    LV.lastRefresh = Date.now();
  }
  const d0 = LV.date, mtd = LV.mode === 'mtd';
  const sel = host.querySelector('#lvDate');
  sel.innerHTML = LV.dates.map(d => `<option value="${d}" ${d === d0 ? 'selected' : ''}>${mtd ? 'MTD tới ' : ''}${['CN','T2','T3','T4','T5','T6','T7'][new Date(d + 'T00:00:00').getDay()]} ${h.dm(d)}</option>`).join('');
  host.querySelectorAll('[data-by]').forEach(b => b.classList.toggle('on', b.dataset.by === LV.by));
  host.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === LV.mode));
  const T = liveTargets(d0);
  host.querySelectorAll('[data-tg]').forEach(b => {
    b.classList.toggle('on', (b.dataset.tg === 'stretch') === T.stretch);
    if(b.dataset.tg === 'stretch'){ b.disabled = !liveHasStretch(); b.title = b.disabled ? 'Tháng này chưa có stretch target' : 'Đua theo stretch target'; }
  });
  const lastHour = LV.lastHour[d0] ?? -1, hh = x => String(x).padStart(2, '0');
  host.querySelector('#lvSub').textContent = (mtd ? `Từ ${h.dm(liveMonthStart(d0))} tới ${h.dm(d0)}` : `Ngày ${h.dm(d0)}`) +
    (lastHour >= 0 ? ` · số tới ${hh(lastHour)}:59 ngày ${h.dm(d0)} (giờ trong file hourly)` : ' · chưa có số theo giờ cho ngày này') + ' · tự làm mới khi có dữ liệu mới (kiểm tra mỗi 5 phút)';
  if(mtd) liveRenderMtd(d0, lastHour, T); else liveRenderDay(d0, lastHour, T);
};
function liveRenderDay(d0, lastHour, T){
  const h = H(), d1 = addDaysIso(d0, -1), d7 = addDaysIso(d0, -7);
  const today = LV.rows.filter(r => r.date === d0), yday = LV.rows.filter(r => r.date === d1), lw = LV.rows.filter(r => r.date === d7);
  const last = today.length ? Math.max(...today.map(r => +r.hour)) : -1;
  const upto = LV.cur === null ? last : LV.cur, hh = String(Math.max(upto, 0)).padStart(2, '0');
  const cur = today.filter(r => +r.hour <= upto);
  const t = liveAgg(cur), y = liveAgg(yday.filter(r => +r.hour <= upto));
  const dl = (a, b, inv) => { if(!b) return ''; const p = a / b - 1; const good = inv ? p < 0 : p > 0; return `<b class="${good ? 'up' : 'dn'}">${p > 0 ? '▲' : '▼'} ${Math.abs(p * 100).toFixed(1)}%</b> vs cùng giờ hôm trước`; };
  liveKpiHtml([
    ['GMV tới ' + hh + 'h', liveMoney(t.gmv), dl(t.gmv, y.gmv), 'gmv'],
    ['Units', Math.round(t.units).toLocaleString('en-US'), dl(t.units, y.units)],
    ['MKT spend', liveMoney(t.mkt), dl(t.mkt, y.mkt, true)],
    ['%MKT / GMV', t.gmv ? (t.mkt / t.gmv * 100).toFixed(1) + '%' : '—', y.gmv ? 'hôm trước ' + (y.mkt / y.gmv * 100).toFixed(1) + '%' : ''],
    ['CR (units/GV)', t.gv ? (t.units / t.gv * 100).toFixed(2) + '%' : '—', t.gv ? Math.round(t.gv).toLocaleString('en-US') + ' glance views' : ''],
  ]);
  // lanes: GMV of the day ÷ daily target (month target ÷ days); pace from yesterday's hourly curve
  const dim = liveDim(d0);
  const yc = liveCum(yday, 23), ytot = yc[23] || 0, pace = ytot ? (yc[Math.max(upto, 0)] || 0) / ytot : (upto + 1) / 24;
  liveLanes(cur, T, 1 / dim, pace, T.ok ? `Vị trí = GMV ÷ ${T.lbl} ngày (${T.lbl} tháng ÷ ${dim}). Cờ 🏁 = 100%; vạch dọc = mức cần có tới ${hh}h (${Math.round(pace * 100)}% theo nhịp ngày hôm trước).` : '', '% target ngày');
  const x = Array.from({length:24}, (_, i) => i);
  document.getElementById('lvCumT').textContent = 'GMV cộng dồn theo giờ';
  document.getElementById('lvCumH').textContent = 'Đường cam = ngày đang xem · nét đứt = hôm trước · chấm = cùng ngày tuần trước.';
  document.getElementById('lvLeg').innerHTML = `<span style="--c:${LIVE_C.gmv2}">Ngày ${h.dm(d0)}</span><span style="--c:${LIVE_C.y}">Hôm trước</span><span style="--c:${LIVE_C.w}">Tuần trước</span>`;
  // no value labels on this chart (too busy): texttemplate:'' opts out of draw()'s valueLabels
  h.draw('lvCum', [
    {type:'scatter', texttemplate:'', mode:'lines', x, y:liveCum(lw, 23), name:'Tuần trước', line:{color:LIVE_C.w, width:1.6, dash:'dot'}, hovertemplate:'Tuần trước %{x}h: %{y:$,.0f}<extra></extra>'},
    {type:'scatter', texttemplate:'', mode:'lines', x, y:liveCum(yday, 23), name:'Hôm trước', line:{color:LIVE_C.y, width:1.8, dash:'dash'}, hovertemplate:'Hôm trước %{x}h: %{y:$,.0f}<extra></extra>'},
    {type:'scatter', texttemplate:'', mode:'lines+markers', x, y:liveCum(today, upto), name:'Ngày đang xem', line:{color:LIVE_C.gmv2, width:3, shape:'spline'}, marker:{size:6, color:LIVE_C.gmv2, line:{color:'#0B1220', width:2}}, fill:'tozeroy', fillcolor:'rgba(217,89,38,.12)', hovertemplate:'%{x}h: %{y:$,.0f}<extra></extra>'},
  ], liveLay({xaxis:liveAx({range:[-0.3, 23.3], dtick:3, ticksuffix:'h'}), yaxis:liveAx({tickprefix:'$', tickformat:'~s', rangemode:'tozero'}), hovermode:'x unified'}));
  document.getElementById('lvTopGH').textContent = `Ngày ${h.dm(d0)}, tới ${hh}h. Rê chuột để xem SKU bán chạy nhất.`;
  liveTops(cur);
}
function liveRenderMtd(d0, lastHour, T){
  const h = H(), dim = liveDim(d0), dEnd = liveDay(d0);
  const upto = LV.cur === null ? dEnd : LV.cur;
  const cur = LV.rows.filter(r => liveDay(r.date) <= upto);
  // share of the month elapsed: full days before the last one + hours of the last one
  const lastFrac = upto === dEnd ? (lastHour >= 0 ? (lastHour + 1) / 24 : 1) : 1;
  const frac = (upto - 1 + lastFrac) / dim;
  const t = liveAgg(cur);
  liveKpiHtml([
    ['GMV MTD', liveMoney(t.gmv), T.ok ? `<b class="${t.gmv >= T.gmv * frac ? 'up' : 'dn'}">${Math.round(t.gmv / (T.gmv * frac) * 100)}%</b> target tới nay · ${Math.round(t.gmv / T.gmv * 100)}% target tháng` : '', 'gmv'],
    ['Units MTD', Math.round(t.units).toLocaleString('en-US'), T.ok && T.units ? `<b class="${t.units >= T.units * frac ? 'up' : 'dn'}">${Math.round(t.units / (T.units * frac) * 100)}%</b> target tới nay` : ''],
    ['MKT spend MTD', liveMoney(t.mkt), T.ok && T.mkt ? `<b class="${t.mkt <= T.mkt * frac ? 'up' : 'dn'}">${Math.round(t.mkt / (T.mkt * frac) * 100)}%</b> ngân sách tới nay` : ''],
    ['%MKT / GMV', t.gmv ? (t.mkt / t.gmv * 100).toFixed(1) + '%' : '—', T.ok && T.mkt ? 'target ' + (T.mkt / T.gmv * 100).toFixed(1) + '%' : ''],
    ['CR (units/GV)', t.gv ? (t.units / t.gv * 100).toFixed(2) + '%' : '—', t.gv ? Math.round(t.gv).toLocaleString('en-US') + ' glance views' : ''],
  ]);
  liveLanes(cur, T, frac, null, T.ok ? `Vị trí = GMV MTD ÷ ${T.lbl} tới ${h.dm(liveMonthStart(d0).slice(0, 8) + String(upto).padStart(2, '0'))} (target tháng × ${Math.round(frac * 100)}%). Cờ 🏁 = đúng tiến độ; qua cờ là đang vượt target. Số nhỏ bên phải: % tiến độ · % target cả tháng.` : '', '% tiến độ', frac);
  // cumulative by day vs straight-line target
  const by = Array(dim).fill(0); cur.forEach(r => { by[liveDay(r.date) - 1] += +r.gmv || 0; });
  let c = 0; const act = by.map((v, i) => i < upto ? (c += v) : null);
  const x = Array.from({length:dim}, (_, i) => i + 1);
  const tr = [];
  const xEnd = Math.min(dim, Math.max(upto + 3, 7)), xt = x.slice(0, xEnd);
  const tName = T.stretch ? 'Stretch target' : 'Target';
  if(T.ok) tr.push({type:'scatter', texttemplate:'', mode:'lines', x:xt, y:xt.map(d => T.gmv * d / dim), name:tName, line:{color:LIVE_C.y, width:1.8, dash:'dash'}, hovertemplate:tName + ' tới ngày %{x}: %{y:$,.0f}<extra></extra>'});
  tr.push({type:'scatter', texttemplate:'', mode:'lines+markers', x:xt, y:act.slice(0, xEnd), name:'Thực tế', line:{color:LIVE_C.gmv2, width:3}, marker:{size:6, color:LIVE_C.gmv2, line:{color:'#0B1220', width:2}}, fill:'tozeroy', fillcolor:'rgba(217,89,38,.12)',
    customdata:by.slice(0, xEnd).map((v, i) => i < upto ? v : null), hovertemplate:'Ngày %{x}: %{y:$,.0f} (trong ngày %{customdata:$,.0f})<extra></extra>'});
  document.getElementById('lvCumT').textContent = 'GMV cộng dồn theo ngày (MTD)';
  document.getElementById('lvCumH').textContent = T.ok ? `Đường cam = thực tế · nét đứt = ${T.lbl} chia đều theo ngày (cả tháng ${liveMoney(T.gmv)}). Cam nằm trên nét đứt là đang vượt ${T.lbl}.` : 'Chưa có target cho tháng này (chọn đúng tháng ở bộ lọc Tháng bên dưới để so target).';
  document.getElementById('lvLeg').innerHTML = `<span style="--c:${LIVE_C.gmv2}">Thực tế</span>` + (T.ok ? `<span style="--c:${LIVE_C.y}">${tName}</span>` : '');
  h.draw('lvCum', tr, liveLay({xaxis:liveAx({range:[0.5, xEnd + 0.5], dtick:xEnd > 14 ? 5 : 1}), yaxis:liveAx({tickprefix:'$', tickformat:'~s', rangemode:'tozero'}), hovermode:'x unified'}));
  document.getElementById('lvTopGH').textContent = `Từ ${h.dm(liveMonthStart(d0))} tới ngày ${upto}. Rê chuột để xem SKU bán chạy nhất.`;
  liveTops(cur);
}
function liveKpiHtml(items){
  document.getElementById('lvKpis').innerHTML = items.map(([k, v, d, c]) => `<div class="live-k"><div class="k">${k}</div><div class="v ${c || ''}">${v}</div><div class="d">${d || '&nbsp;'}</div></div>`).join('');
}
// lanes: tShare = part of the month target that counts (1/dim for a day, 1 for MTD); pace = 0..1 where the group should be by now
function liveLanes(cur, T, tShare, pace, hint, pctLabel, monthFrac){
  const h = H();
  const groupOf = sku => { const k = h.skuInfo(sku); return !k ? 'Khác' : LV.by === 'pic' ? (k.pic || 'Unassigned') : (k.mainPL || 'Unclassified'); };
  const g = new Map(); cur.forEach(r => { const k = groupOf(r.sku); const a = g.get(k) || {k, gmv:0, mkt:0}; a.gmv += +r.gmv || 0; a.mkt += (+r.ads || 0) + (+r.promo || 0); g.set(k, a); });
  T.by.forEach((v, k) => { if(!g.has(k) && v * tShare > 50) g.set(k, {k, gmv:0, mkt:0}); });
  let list = [...g.values()].map(a => ({...a, t:(T.by.get(a.k) || 0) * tShare})).filter(a => a.gmv > 0 || a.t > 0);
  const hasT = list.some(a => a.t > 0), maxG = Math.max(1, ...list.map(a => a.gmv));
  list.forEach(a => { a.pct = a.t ? a.gmv / a.t : NaN; a.pos = hasT ? (a.t ? Math.min(1.15, a.pct) / 1.15 : 0) : a.gmv / maxG; });
  list.sort((a, b) => (hasT ? (isFinite(b.pct) ? b.pct : -1) - (isFinite(a.pct) ? a.pct : -1) : b.gmv - a.gmv) || b.gmv - a.gmv);
  list = list.slice(0, LV.by === 'pic' ? 8 : 12);
  document.getElementById('lvLaneHint').innerHTML = hasT ? hint : 'Không có target cho tháng này: vị trí so với người dẫn đầu.';
  const pacePos = pace === null ? '0' : (Math.min(1.15, pace) / 1.15 * 100).toFixed(1);
  const num = a => `<b>${liveMoney(a.gmv)}</b><small>${hasT && a.t ? Math.round(a.pct * 100) + pctLabel + (monthFrac ? ' · ' + Math.round(a.pct * monthFrac * 100) + '% tháng' : '') : ''}</small>`;
  const nm = (a, i) => `${i === 0 && a.gmv > 0 ? '🥇 ' : ''}${h.esc(a.k)}<small>MKT ${liveMoney(a.mkt)}${a.gmv ? ' · ' + Math.round(a.mkt / a.gmv * 100) + '%' : ''}</small>`;
  const lanes = document.getElementById('lvLanes');
  const same = lanes.children.length === list.length && [...lanes.children].every((c, i) => c.dataset.k === list[i].k) && lanes.dataset.t === String(hasT);
  if(same){ list.forEach((a, i) => { const c = lanes.children[i]; c.querySelector('.fill').style.width = (a.pos * 100).toFixed(1) + '%'; c.querySelector('.runner').style.left = (a.pos * 100).toFixed(1) + '%'; c.querySelector('.num').innerHTML = num(a); c.querySelector('.nm').innerHTML = nm(a, i); c.classList.toggle('lead', i === 0 && a.gmv > 0); const p = c.querySelector('.pace'); if(p) p.style.left = pacePos + '%'; }); return; }
  lanes.dataset.t = String(hasT);
  lanes.innerHTML = list.map((a, i) => `<div class="lane${i === 0 && a.gmv > 0 ? ' lead' : ''}" data-k="${h.esc(a.k)}"><div class="nm" title="${h.esc(a.k)}">${nm(a, i)}</div>
    <div class="track"><div class="fill" style="width:${(a.pos * 100).toFixed(1)}%"></div>${hasT && a.t ? `${pace === null ? '' : `<div class="pace" style="left:${pacePos}%"></div>`}<span class="flag" style="right:${(100 - 100 / 1.15).toFixed(1)}%">🏁</span>` : ''}<div class="runner" style="left:${(a.pos * 100).toFixed(1)}%">${i + 1}</div></div>
    <div class="num">${num(a)}</div></div>`).join('') || '<div class="live-empty">Chưa có doanh số.</div>';
}
// top product lines (SKU detail in the tooltip)
function liveTops(cur){
  const h = H();
  const byPl = new Map(); cur.forEach(r => { const k = h.skuInfo(r.sku); const pl = (k && k.mainPL) || 'Unclassified';
    const a = byPl.get(pl) || {pl, gmv:0, mkt:0, sk:new Map()}; const g = +r.gmv || 0, m = (+r.ads || 0) + (+r.promo || 0); a.gmv += g; a.mkt += m;
    const x = a.sk.get(r.sku) || {gmv:0, mkt:0}; x.gmv += g; x.mkt += m; a.sk.set(r.sku, x); byPl.set(pl, a); });
  const narrow = (document.getElementById('lvTopG') || {}).clientWidth < 520;
  const lab = s => narrow && s.pl.length > 14 ? s.pl.slice(0, 13) + '…' : s.pl;
  const topSk = (s, key) => [...s.sk].sort((a, b) => b[1][key] - a[1][key]).slice(0, 3).filter(([, v]) => v[key] > 0).map(([sku, v]) => sku + ' ' + liveMoney(v[key])).join(' · ') || '—';
  const tg = [...byPl.values()].filter(s => s.gmv > 0).sort((a, b) => b.gmv - a.gmv).slice(0, 10).reverse();
  const tm = [...byPl.values()].filter(s => s.mkt > 0).sort((a, b) => b.mkt - a.mkt).slice(0, 10).reverse();
  const barLay = () => liveLay({margin:{l:narrow ? 100 : 170, r:narrow ? 70 : 84, t:4, b:26}, xaxis:liveAx({tickprefix:'$', tickformat:'~s', rangemode:'tozero'}), yaxis:liveAx({automargin:false, tickfont:{color:LIVE_C.ink, size:11.5}}), bargap:.35});
  const empty = (id, msg) => { const el = document.getElementById(id); if(window.Plotly && el._fullLayout) Plotly.purge(el); el.innerHTML = `<div class="live-empty">${msg}</div>`; };
  if(tg.length) h.draw('lvTopG', [{type:'bar', orientation:'h', y:tg.map(lab), x:tg.map(s => s.gmv), marker:{color:LIVE_C.gmv, line:{color:'#0B1220', width:2}}, text:tg.map(s => liveMoney(s.gmv)), textposition:'outside', textfont:{color:LIVE_C.ink, size:11}, cliponaxis:false,
    customdata:tg.map(s => [s.mkt, s.gmv ? s.mkt / s.gmv : 0, s.pl, topSk(s, 'gmv')]), hovertemplate:'<b>%{customdata[2]}</b><br>GMV %{x:$,.0f}<br>MKT %{customdata[0]:$,.0f} (%{customdata[1]:.0%})<br>Top SKU: %{customdata[3]}<extra></extra>'}], barLay());
  else empty('lvTopG', 'Chưa có doanh số.');
  if(tm.length) h.draw('lvTopM', [{type:'bar', orientation:'h', y:tm.map(lab), x:tm.map(s => s.mkt), marker:{color:LIVE_C.mkt, line:{color:'#0B1220', width:2}}, text:tm.map(s => liveMoney(s.mkt) + (s.gmv ? ' · ' + Math.round(s.mkt / s.gmv * 100) + '%' : ' · no GMV')), textposition:'outside', textfont:{color:LIVE_C.ink, size:11}, cliponaxis:false,
    customdata:tm.map(s => [s.gmv, s.pl, topSk(s, 'mkt')]), hovertemplate:'<b>%{customdata[1]}</b><br>MKT %{x:$,.0f}<br>GMV %{customdata[0]:$,.0f}<br>Tốn nhất: %{customdata[2]}<extra></extra>'}], barLay());
  else empty('lvTopM', 'Chưa có chi phí MKT.');
}
// replay: hour by hour (Ngày) or day by day (MTD)
function liveReplay(){
  if(LV.playing || !LV.rows) return;
  const mtd = LV.mode === 'mtd';
  const rows = mtd ? LV.rows : LV.rows.filter(r => r.date === LV.date); if(!rows.length) return;
  const first = mtd ? 1 : 0, last = mtd ? liveDay(LV.date) : Math.max(...rows.map(r => +r.hour));
  const lab = v => mtd ? 'ngày ' + v : String(v).padStart(2, '0') + 'h';
  LV.playing = true; LV.cur = first;
  const btn = document.getElementById('lvPlay'); btn.classList.add('on');
  const step = () => { V3.renderLive(); btn.textContent = '■ ' + lab(LV.cur);
    if(LV.cur >= last){ LV.playing = false; LV.cur = null; btn.classList.remove('on'); btn.textContent = '▶ Replay'; V3.renderLive(); return; }
    LV.cur++; setTimeout(step, mtd ? 800 : 650); };
  step();
}
// =====================================================================
// BTR Tracking (Amazon Born To Run)
//  - btr_offers: Amazon's alert file (ST window, quantities, cost, retention estimate)
//  - The Amazon alert file only gives the campaign: ST Start / ST End, submitted qty, product cost, retention rate.
//  - Sold / MKT are our own numbers: the SKU total (sales_daily, all ASINs) from ST Start to ST End.
//  - sales_asin_daily: the same split per ASIN (BTR ASIN vs a second ASIN from an Amazon listing error), for reference.
//  - asin_inventory: salable stock per SKU × ASIN (Y4A per SKU, AMZ per ASIN)
// Evaluated per SKU (the BTR ASIN); the other ASINs of the SKU are listed for their stock.
// Run-rate: Est. sold by ST End = Sold ÷ days passed × ST days (both counted inclusive of ST Start / ST End).
// =====================================================================
const BT = {data:null, state:'active', pic:'', pl:'', showExp:false, alert:'', q:'', rows:[], sort:'estPct', dir:1};   // state: active | expired | '' (all)
const btrToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const BTR_C = {sold:'#E86A10', est:'#F6B88A', pace:'#002859', amzBtr:'#2a78d6', amzOther:'#9EC3EF', y4a:'#1baf7a', need:'#D64545'};
const DAY = 86400000;
const btrDate = iso => new Date(iso + 'T00:00:00');
async function btrLoad(){
  const h = H();
  const offers = await h.selectAll('btr_offers', q => q.order('st_end', {ascending:true}));
  if(!offers.length) return {offers:[]};
  const start = offers.map(o => o.st_start).sort()[0], end = offers.map(o => o.st_end).sort().pop();
  const skus = [...new Set(offers.map(o => o.sku).filter(Boolean))];
  const [inv, daily, asin, lastTs] = await Promise.all([
    h.selectAll('asin_inventory', q => q.in('sku', skus)).catch(() => []),
    h.selectAll('sales_daily', q => q.in('sku', skus).gte('date', start).lte('date', end)),
    h.selectAll('sales_asin_daily', q => q.in('sku', skus).gte('date', start).lte('date', end)).catch(() => []),
    sb.from('sales_hourly').select('ts').order('ts', {ascending:false}).limit(1).then(r => r.data && r.data[0] ? String(r.data[0].ts).replace(' ', 'T').slice(0, 19) : null, () => null),
  ]);
  const lastDay = daily.reduce((m, d) => d.date > m ? d.date : m, '');
  return {offers, inv, daily, asin, lastTs, lastDay};
}
// BTR chart label: product type + variation from the product name ("Soft Kettlebell - 10lbs", "Balance Pad PVIA - Blue L")
function btrShort(name, pl){
  const n = String(name || '').replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim(), l = n.toLowerCase();
  const cap = s => s.replace(/\b\w/g, c => c.toUpperCase());
  const lbs = (m => m ? m[1].replace(/\s+/g, '') + 'lbs' : '')(n.match(/(\d+(?:\s*\+\s*\d+)*)\s*lbs?\b/i));
  const set = /\bset\b/i.test(n) ? 'Set ' : '';
  const color = (m => m ? cap(m[1]) : '')(l.match(/\b(black|blue|pink|purple|green|red|orange|yellow|grey|gray|white|peach|teal|navy|dark green|light green|dark orange|vivid dark blue|medium dark blue)\b/));
  if(/balance pad/.test(l)){
    const size = /x-?large/.test(l) ? 'XL' : /large/.test(l) ? 'L' : /medium/.test(l) ? 'M' : /small/.test(l) ? 'S' : '';
    return `Balance Pad${/pvia/.test(l) ? ' PVIA' : ''} - ${[color, size].filter(Boolean).join(' ')}`;
  }
  if(/soft kettlebell/.test(l)) return `Soft Kettlebell - ${lbs}`;
  if(/three-handle|3-handle/.test(l)) return `3-Handles PVIA - ${set}${lbs}`;
  if(/adjustable kettlebell/.test(l)) return `Adj. Kettlebell - ${[color, lbs].filter(Boolean).join(' ')}`;
  if(/adjustable dumbbell/.test(l)) return `${/5 in 1/.test(l) ? '5-in-1 ' : ''}Adj. Dumbbell - ${set}${lbs}`;
  if(/neoprene/.test(l) && /dumbbell/.test(l)) return `Dumbbell Neoprene - ${lbs}`;
  // fallback: text before the first " - " plus the weight
  const head = n.split(/\s+[-–]\s+/)[0] || pl || '';
  return (head.length > 26 ? head.slice(0, 25) + '…' : head) + (lbs ? ' - ' + lbs : '');
}
// one row per BTR offer, with the other ASINs of the SKU attached
function btrCompute(D){
  const h = H();
  const rates = D.offers.map(o => +o.retention_rate).filter(x => x > 0).sort((a, b) => a - b);
  const rateDefault = rates.length ? rates[Math.floor(rates.length / 2)] : 0.35;
  const invBySku = new Map(); (D.inv || []).forEach(r => { if(!invBySku.has(r.sku)) invBySku.set(r.sku, []); invBySku.get(r.sku).push(r); });
  const asinOf = new Map(); (D.inv || []).forEach(r => { if(!asinOf.has(r.asin)) asinOf.set(r.asin, r.sku); });
  return D.offers.map(o => {
    const sku = o.sku || asinOf.get(o.asin) || '';
    const k = h.skuInfo(sku) || {};
    // our actual sales in the ST window: the SKU total (all ASINs); the BTR ASIN's share for reference
    const win = d => d.date >= o.st_start && d.date <= o.st_end;
    const act = (D.daily || []).filter(d => d.sku === sku && win(d));
    const sold = act.reduce((t, d) => t + (+d.units || 0), 0);
    const mkt = act.reduce((t, d) => t + (+d.ads || 0) + (+d.promo || 0), 0);
    const mine = (D.asin || []).filter(x => x.asin === o.asin && win(x));
    const btrUnits = mine.length ? mine.reduce((t, d) => t + (+d.units || 0), 0) : null;
    const byAsin = new Map(); (D.asin || []).forEach(x => { if(x.sku === sku && win(x)){ const a = byAsin.get(x.asin) || {units:0, mkt:0}; a.units += +x.units || 0; a.mkt += (+x.ads || 0) + (+x.promo || 0); byAsin.set(x.asin, a); } });
    const asinFrom = (D.asin || []).filter(x => x.sku === sku && win(x)).reduce((m, x) => !m || x.date < m ? x.date : m, '');
    // days: ST Start .. last day with data (part of a day counts, from the hourly export), inclusive; ST length inclusive
    const start = btrDate(o.st_start).getTime(), end = btrDate(o.st_end).getTime() + DAY;
    let through = D.lastDay ? btrDate(D.lastDay).getTime() + DAY : start;
    if(D.lastDay && D.lastTs && D.lastTs.slice(0, 10) === D.lastDay) through = new Date(D.lastTs).getTime() + 3600000;
    const total = (end - start) / DAY;
    const passed = Math.min(total, Math.max(0.5, (Math.min(through, end) - start) / DAY));
    const daysLeft = Math.max(0, total - passed);
    const base = +o.submitted_qty || +o.vendor_resp_qty || 0;   // progress against the submitted quantity
    const vr = +o.vendor_resp_qty || base;                         // the retention fee applies to Vendor responsible qty
    const est = passed > 0 ? sold / passed * total : sold;            // run-rate of the whole ST window so far
    // recent pace: last 7 days of data (part of the current day counts), projected over the days left
    const from7 = Math.max(start, Math.min(through, end) - 7 * DAY), d7 = (Math.min(through, end) - from7) / DAY;
    const f7 = new Date(from7), iso7 = `${f7.getFullYear()}-${String(f7.getMonth() + 1).padStart(2, '0')}-${String(f7.getDate()).padStart(2, '0')}`;
    const sold7 = act.filter(d => d.date >= iso7).reduce((t, d) => t + (+d.units || 0), 0);
    const rate7 = d7 > 0 ? sold7 / d7 : 0;
    const est7 = sold + rate7 * Math.max(0, (end - Math.min(through, end)) / DAY);
    const rate = +o.retention_rate > 0 ? +o.retention_rate : rateDefault;
    const cost = +o.product_cost || 0;
    const unsold = Math.max(0, vr - est);
    const estPct = base ? est / base : 0;
    const allAsins = (invBySku.get(sku) || []).map(a => a.asin);
    const asins = (invBySku.get(sku) || []).map(a => ({...a, btr: a.asin === o.asin, after: byAsin.get(a.asin) || {units:0, mkt:0}}))
      .filter(a => a.btr || !(String(a.asin_status).toLowerCase() === 'inactive' && !(+a.salable_amz > 0)))
      .sort((a, b) => (b.btr - a.btr) || (+b.salable_amz || 0) - (+a.salable_amz || 0));
    const me = asins.find(a => a.btr) || {};
    const y4a = asins.length ? +asins[0].salable_y4a || 0 : 0;
    const amzBtr = +me.salable_amz || 0, amzOther = asins.filter(a => !a.btr).reduce((t, a) => t + Math.max(0, +a.salable_amz || 0), 0);
    return {
      o, sku, asin:o.asin, pic:k.pic || o.pic || '', pl:k.mainPL || '', name:String(o.product_title || k.productName || '').replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim(),
      stStart:o.st_start, stEnd:o.st_end, total, passed, daysLeft, pctDays:total ? passed / total : 0,
      submitted:+o.submitted_qty || 0, base, sold, vr, btrUnits, asinFrom, soldPct:base ? sold / base : 0,
      est, estPct, rate7, est7, est7Pct:base ? est7 / base : 0, unsold, cost, rate, rateFromFile:+o.retention_rate > 0, estRet:unsold * cost * rate, retPerUnit:cost * rate,
      mkt, mktPerUnit:sold ? mkt / sold : null, needPerDay:daysLeft ? Math.max(0, base - sold) / daysLeft : null, ratePerDay:passed ? sold / passed : 0,
      alert:estPct >= 0.8 ? 'OK' : estPct >= 0.5 ? 'Medium' : 'High', expired:o.st_end < btrToday(),
      asins, allAsins, y4a, amzBtr, amzOther, stockTotal:Math.max(0, y4a) + Math.max(0, amzBtr) + amzOther, remaining:Math.max(0, base - sold),
    };
  });
}
V3.renderBtr = async function(){
  const host = document.getElementById('view-btr'); if(!host) return;
  const h = H();
  if(!host.dataset.built){
    host.dataset.built = '1';
    host.innerHTML = `<div class="filterbar">
        <div class="fld"><label for="btrState">Campaign</label><select id="btrState"><option value="active">Active (đang chạy)</option><option value="expired">Expired (đã kết thúc)</option><option value="">All</option></select></div>
        <div class="fld"><label for="btrPic">PIC</label><select id="btrPic"><option value="">All</option></select></div>
        <div class="fld"><label for="btrPl">Product line</label><select id="btrPl"><option value="">All</option></select></div>
        <div class="fld"><label for="btrAlert">Mức cảnh báo</label><select id="btrAlert"><option value="">All</option><option value="High">High (Est % &lt; 50%)</option><option value="Medium">Medium (50–80%)</option><option value="OK">OK (≥ 80%)</option></select></div>
        <div class="fld"><label for="btrQ">Tìm SKU / ASIN / tên</label><input id="btrQ" type="search" placeholder="VD: CKKG, B0HCZ…"></div>
        <div class="fld"><label>&nbsp;</label><button class="btn small" id="btrReload" type="button">↻ Tải lại số</button></div>
        <div class="fld"><label>&nbsp;</label><a class="btr-learn" href="handbooks.html?id=inventory&doc=btr" target="_blank" rel="noopener">&#128216; Hiểu thêm về Born to Run</a></div>
      </div>
      <div class="btr-src" id="btrSrc"></div>
      <div class="kpis btr-kpis" id="btrKpis"></div>
      <div class="btr-grid">
        <div class="card"><h3>Tiến độ bán so với thời gian</h3><div class="hint">% số lượng submit đã bán (số bán thực tế của SKU), và ước tính tới ST End theo run-rate. Hình thoi = % thời gian đã trôi qua: thanh cam ngắn hơn hình thoi là đang chậm. Vạch cam = ước tính nếu giữ nhịp bán 7 ngày gần nhất.</div><div id="btrProg" class="plot"></div></div>
        <div class="card"><h3>Tồn kho hiện có vs số còn phải bán</h3><div class="hint">Tồn AMZ trên ASIN BTR, trên các ASIN khác của cùng SKU, và tồn Y4A. Hình thoi đỏ = số còn phải bán để hết số lượng submit (Submitted − Sold).</div><div id="btrInv" class="plot"></div></div>
      </div>
      <div class="card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap"><h3 style="margin:0">SKU Breakdown</h3>
          <button class="btn small" id="btrExport" type="button">&#128190; Export to Excel</button></div>
        <div class="hint">Đánh giá theo SKU (ASIN được submit BTR, viền cam). File Amazon chỉ dùng cho thông tin chiến dịch (ST Start / ST End, số lượng submit, giá vốn, tỷ lệ retention). Sold = số bán thực tế của SKU (sales daily / hourly, mọi ASIN) từ ST Start tới nay, tối đa tới ST End, cập nhật mỗi giờ; số nhỏ bên dưới là phần bán trên ASIN BTR. Tồn kho là tồn thực tế của mình. Dòng xám là ASIN khác của SKU (lỗi listing của Amazon) để theo dõi tồn và số bán; ASIN inactive không còn tồn được ẩn. Est % = Est End Qty ÷ Submitted Qty. Run-rate = Sold ÷ số ngày đã chạy; Est End Qty = run-rate × tổng số ngày ST. "7N" = ước tính nếu giữ nhịp bán 7 ngày gần nhất (Sold + nhịp 7 ngày × số ngày còn lại). Est. Retention = (Vendor responsible qty − Est End Qty) × giá vốn × tỷ lệ phí từ file Amazon. Ngày dạng mm/dd. Bấm tiêu đề cột để sắp xếp.</div>
        <div class="tablewrap" style="max-height:640px"><table id="btrTable"><thead><tr>
          <th data-k="pic">PIC</th><th data-k="sku">SKU</th><th data-k="asin">ASIN</th><th data-k="name">Product Name</th><th data-k="pl">Product Line</th>
          <th data-k="stStart">ST Start</th><th data-k="stEnd">ST End</th><th data-k="daysLeft" class="num">Days Left</th>
          <th data-k="submitted" class="num" title="Submitted quantity (Vendor responsible qty bên dưới)">Submitted Qty</th><th data-k="sold" class="num">Sold</th>
          <th data-k="pctDays" class="num">% Days</th><th data-k="est" class="num" title="Số bán ước tính tới ST End theo run-rate">Est End Qty</th><th data-k="estPct" class="num">Est %</th>
          <th data-k="estRet" class="num">Est. Retention</th><th data-k="mkt" class="num">Current MKT fee</th>
          <th data-k="mktPerUnit" class="num" title="MKT fee ÷ số đã bán">MKT / unit bán</th><th data-k="retPerUnit" class="num" title="Phí retention cho mỗi unit không bán được = giá vốn × tỷ lệ phí">Retention / unit</th>
          <th data-k="amzBtr" class="num">Tồn AMZ</th><th data-k="y4a" class="num">Tồn Y4A</th><th data-k="alert">Cảnh báo</th>
        </tr></thead><tbody id="btrBody"></tbody></table></div>
      </div>`;
    const rer = () => btrRender();
    host.querySelector('#btrPic').onchange = e => { BT.pic = e.target.value; rer(); };
    host.querySelector('#btrState').onchange = e => { BT.state = e.target.value; rer(); };
    host.querySelector('#btrPl').onchange = e => { BT.pl = e.target.value; rer(); };
    host.querySelector('#btrAlert').onchange = e => { BT.alert = e.target.value; rer(); };
    host.querySelector('#btrQ').oninput = e => { BT.q = e.target.value.trim().toLowerCase(); rer(); };
    host.querySelector('#btrReload').onclick = () => { BT.data = null; V3.renderBtr(); };
    host.querySelector('#btrExport').onclick = btrExport;
    host.querySelectorAll('#btrTable thead th[data-k]').forEach(th => th.onclick = () => { const k = th.dataset.k; if(BT.sort === k) BT.dir *= -1; else { BT.sort = k; BT.dir = typeof (BT.rows[0] || {})[k] === 'string' ? 1 : -1; } btrRender(); });
  }
  if(!BT.data){
    host.querySelector('#btrBody').innerHTML = '<tr><td colspan="20" style="padding:18px;color:var(--muted)">Đang tải…</td></tr>';
    try { BT.data = await btrLoad(); }
    catch(e){ BT.data = null; host.querySelector('#btrBody').innerHTML = `<tr><td colspan="20" style="padding:18px;color:var(--muted)">${h.missingSchema(e) ? 'Chưa có bảng BTR: chạy <b>supabase_btr.sql</b> rồi file <b>17_btr_offers.sql</b> / <b>18_asin_inventory.sql</b> trong SQL Editor.' : 'Không tải được số BTR: ' + h.esc(e.message || e)}</td></tr>`; return; }
    BT.rows = btrCompute(BT.data);
    const pics = [...new Set(BT.rows.map(r => r.pic).filter(Boolean))].sort();
    host.querySelector('#btrPic').innerHTML = '<option value="">All</option>' + pics.map(p => `<option ${p === BT.pic ? 'selected' : ''}>${h.esc(p)}</option>`).join('');
  }
  btrRender();
};
function btrFiltered(){
  return BT.rows.filter(r => (!BT.state || (BT.state === 'expired') === r.expired) && (!BT.pic || r.pic === BT.pic) && (!BT.pl || r.pl === BT.pl) && (!BT.alert || r.alert === BT.alert) &&
    (!BT.q || [r.sku, r.asin, r.name, r.pl, ...r.allAsins].join(' ').toLowerCase().includes(BT.q)));
}
function btrRender(){
  const h = H(), D = BT.data || {offers:[]};
  const fm = v => '$' + Math.round(v).toLocaleString('en-US'), fi = v => Math.round(v).toLocaleString('en-US'), fp = v => (v * 100).toFixed(1) + '%';
  const dmy = iso => iso ? iso.slice(5, 7) + '/' + iso.slice(8, 10) : '—';   // mm/dd
  if(!D.offers.length){
    document.getElementById('btrKpis').innerHTML = ''; document.getElementById('btrSrc').innerHTML = '';
    document.getElementById('btrBody').innerHTML = '<tr><td colspan="20" style="padding:18px;color:var(--muted)">Chưa có offer BTR nào. Chạy file <b>17_btr_offers.sql</b> (tạo từ file "Born-to-run Alert").</td></tr>';
    return;
  }
  // product line options = lines of the campaigns in the current Campaign filter (keeps the choice if still there)
  const pls = [...new Set(BT.rows.filter(r => !BT.state || (BT.state === 'expired') === r.expired).map(r => r.pl).filter(Boolean))].sort();
  if(BT.pl && !pls.includes(BT.pl)) BT.pl = '';
  document.getElementById('btrPl').innerHTML = '<option value="">All</option>' + pls.map(p => `<option ${p === BT.pl ? 'selected' : ''}>${h.esc(p)}</option>`).join('');
  const rows = btrFiltered();
  // sources
  const o0 = (rows.length ? rows.map(r => r.o) : D.offers).reduce((m, o) => String(o.file_updated_at || '') > String(m.file_updated_at || '') ? o : m), invAt = (D.inv || []).map(r => r.snapshot_at).filter(Boolean).sort().pop();
  const partial = D.lastTs && D.lastTs.slice(0, 10) === D.lastDay;
  document.getElementById('btrSrc').innerHTML = `<span>Số bán thực tế của SKU (sales daily / hourly) từ ST Start: <b>${D.lastDay ? 'tới ' + (partial ? D.lastTs.slice(11, 13) + ':59 ' : '') + dmy(D.lastDay) : 'chưa có'}</b> · tự cập nhật mỗi giờ</span>` +
    `<span>File Amazon BTR: <b>${o0.file_updated_at ? dmy(String(o0.file_updated_at).slice(0, 10)) + ' ' + String(o0.file_updated_at).slice(11, 16) : '—'}</b> (chỉ lấy ST Start / ST End, số lượng submit, giá vốn, tỷ lệ retention)</span>` +
    `<span>Tồn kho: <b>${invAt ? dmy(String(invAt).slice(0, 10)) + ' ' + String(invAt).slice(11, 16) : 'chưa có'}</b></span>`;
  // KPIs
  const S = k => rows.reduce((t, r) => t + (r[k] || 0), 0);
  const base = S('base'), sold = S('sold'), est = S('est'), mkt = S('mkt'), ret = S('estRet');
  const days = rows.length ? rows.reduce((t, r) => t + r.pctDays * r.base, 0) / (base || 1) : 0;
  document.getElementById('btrKpis').innerHTML = [
    [BT.state === 'active' ? 'SKU đang chạy BTR' : BT.state === 'expired' ? 'SKU BTR đã kết thúc' : 'SKU BTR', rows.length, `${rows.filter(r => r.alert === 'High').length} High · ${rows.filter(r => r.alert === 'Medium').length} Medium`],
    ['Submitted Qty', fi(base), `Vendor responsible ${fi(S('vr'))}`],
    ['Đã bán', fi(sold), `${fp(base ? sold / base : 0)} số submit · thời gian đã qua ${fp(days)}`],
    ['Est % tới ST End', fp(base ? est / base : 0), `≈ ${fi(est)} units theo run-rate cả kỳ · nhịp 7 ngày: ${fp(base ? S('est7') / base : 0)}`],
    ['Est. Retention', fm(ret), `≈ ${fi(S('unsold'))} units không bán được`],
    ['MKT đã chi (ST)', fm(mkt), sold ? `${fm(mkt / sold)} / unit bán · retention TB ${fm(ret / (S('unsold') || 1))} / unit` : ''],
  ].map(([k, v, s]) => `<div class="kpi"><div class="lbl">${k}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');
  // charts (one bar per SKU, worst first)
  const cr = [...rows].sort((a, b) => b.estPct - a.estPct);
  // y labels: product type + variation; a label used twice gets its SKU so the bars stay apart. Hover: SKU + full name
  const short = cr.map(r => btrShort(r.name, r.pl)), dup = short.filter((v, i) => short.indexOf(v) !== i);
  const lab = cr.map((r, i) => dup.includes(short[i]) ? short[i] + ' · ' + r.sku : short[i]);
  const hd = cr.map(r => `${h.esc(r.sku)} · ${h.esc(r.name)}`);
  const lay = (extra) => h.lay(Object.assign({margin:{l:190, r:24, t:6, b:40}, barmode:'overlay', bargap:.35, showlegend:true, legend:{orientation:'h', y:-0.16, x:0, font:{size:11}}, hovermode:'y unified'}, extra));
  h.draw('btrProg', [
    {type:'bar', orientation:'h', y:lab, x:cr.map(r => Math.min(r.estPct, 1.5) * 100), name:'Est % tới ST End', marker:{color:BTR_C.est}, customdata:cr.map(r => [r.est, r.base]), hovertext:hd, hovertemplate:'<b>%{hovertext}</b><br>Est: %{x:.1f}% (%{customdata[0]:,.0f}/%{customdata[1]:,.0f})<extra></extra>'},
    {type:'bar', orientation:'h', y:lab, x:cr.map(r => r.soldPct * 100), name:'Đã bán', marker:{color:BTR_C.sold}, width:0.45, customdata:cr.map(r => [r.sold, r.base]), hovertemplate:'Đã bán: %{x:.1f}% (%{customdata[0]:,.0f}/%{customdata[1]:,.0f})<extra></extra>'},
    {type:'scatter', mode:'markers', y:lab, x:cr.map(r => Math.min(r.est7Pct, 1.5) * 100), name:'Est theo nhịp 7 ngày gần nhất', marker:{symbol:'line-ns', size:16, color:BTR_C.sold, line:{color:BTR_C.sold, width:3}}, customdata:cr.map(r => [r.est7, r.rate7]), hovertemplate:'Nhịp 7 ngày: %{x:.1f}% (≈ %{customdata[0]:,.0f} units, %{customdata[1]:.1f}/ngày)<extra></extra>'},
    {type:'scatter', mode:'markers', y:lab, x:cr.map(r => r.pctDays * 100), name:'% thời gian đã qua', marker:{symbol:'diamond', size:11, color:BTR_C.pace, line:{color:'#fff', width:1.5}}, hovertemplate:'Thời gian: %{x:.1f}%<extra></extra>'},
  ], lay({xaxis:h.ax({ticksuffix:'%', range:[0, Math.max(105, ...cr.map(r => Math.min(Math.max(r.estPct, r.est7Pct), 1.5) * 100 + 5))]}), yaxis:h.ax({automargin:false}),
    shapes:[{type:'line', x0:100, x1:100, yref:'paper', y0:0, y1:1, line:{color:'#A3ACB8', width:1, dash:'dot'}}]}));
  h.draw('btrInv', [
    {type:'bar', orientation:'h', y:lab, x:cr.map(r => Math.max(0, r.amzBtr)), name:'AMZ · ASIN BTR', marker:{color:BTR_C.amzBtr}, hovertext:hd, hovertemplate:'<b>%{hovertext}</b><br>AMZ ASIN BTR: %{x:,.0f}<extra></extra>'},
    {type:'bar', orientation:'h', y:lab, x:cr.map(r => r.amzOther), name:'AMZ · ASIN khác', marker:{color:BTR_C.amzOther}, hovertemplate:'AMZ ASIN khác: %{x:,.0f}<extra></extra>'},
    {type:'bar', orientation:'h', y:lab, x:cr.map(r => Math.max(0, r.y4a)), name:'Y4A', marker:{color:BTR_C.y4a}, hovertemplate:'Y4A: %{x:,.0f}<extra></extra>'},
    {type:'scatter', mode:'markers', y:lab, x:cr.map(r => r.remaining), name:'Còn phải bán', marker:{symbol:'diamond', size:11, color:BTR_C.need, line:{color:'#fff', width:1.5}}, hovertemplate:'Còn phải bán: %{x:,.0f}<extra></extra>'},
  ], lay({barmode:'stack', xaxis:h.ax({ticksuffix:' u'}), yaxis:h.ax({automargin:false}), legend:{orientation:'h', y:-0.14, x:0, font:{size:11}, traceorder:'normal'}}));
  // table
  const tr = [...rows].sort((a, b) => { const va = a[BT.sort], vb = b[BT.sort]; return typeof va === 'string' ? BT.dir * String(va).localeCompare(String(vb)) : BT.dir * ((va ?? -1e18) - (vb ?? -1e18)); });
  const badge = a => `<span class="badge ${a === 'High' ? 'red' : a === 'Medium' ? 'amber' : 'green'}">${a}</span>`;
  const pctCls = (v, ref) => v >= ref ? 'green' : v >= ref * 0.6 ? 'amber' : 'red';
  if(!tr.length){ document.getElementById('btrBody').innerHTML = `<tr><td colspan="20" style="padding:18px;color:var(--muted)">Không có campaign ${BT.state === 'active' ? 'đang chạy' : BT.state === 'expired' ? 'đã kết thúc' : ''} khớp bộ lọc.</td></tr>`; return; }
  const rowHtml = (r, exp) => {
    const cheaper = r.mktPerUnit !== null && r.mktPerUnit < r.retPerUnit;
    const main = `<tr class="main${exp ? ' exp' : ''}">
      <td>${h.esc(r.pic)}</td><td><b>${h.esc(r.sku)}</b></td>
      <td><a href="https://www.amazon.com/dp/${encodeURIComponent(r.asin)}" target="_blank" rel="noopener noreferrer" style="color:var(--navy);font-weight:700">${r.asin}</a><span class="asin-tag">BTR</span></td>
      <td class="name-cell" title="${h.esc(r.name)}">${h.esc(r.name)}</td><td>${h.esc(r.pl)}</td>
      <td>${dmy(r.stStart)}</td><td>${dmy(r.stEnd)}</td><td class="num">${Math.round(r.daysLeft)}</td>
      <td class="num">${fi(r.submitted)}${r.vr !== r.submitted ? `<span class="vs" title="Vendor responsible qty: số unit Amazon tính retention">VR ${fi(r.vr)}</span>` : ''}</td>
      <td class="num" title="Số bán thực tế của SKU (mọi ASIN) từ ${dmy(r.stStart)}${r.btrUnits !== null ? '; riêng ASIN BTR ' + fi(r.btrUnits) : ''}."><b>${fi(r.sold)}</b>${r.btrUnits !== null ? `<span class="vs">ASIN BTR ${fi(r.btrUnits)}</span>` : ''}</td>
      <td class="num">${fp(r.pctDays)}</td>
      <td class="num" title="Cả kỳ: ${r.ratePerDay.toFixed(1)} units/ngày → ${fi(r.est)}. Nhịp 7 ngày gần nhất: ${r.rate7.toFixed(1)} units/ngày → ${fi(r.est7)} (${fp(r.est7Pct)}). Cần ${r.needPerDay === null ? '—' : r.needPerDay.toFixed(1)}/ngày để hết số submit.">${fi(r.est)}<span class="vs">${r.ratePerDay.toFixed(1)}/ngày · 7N ${r.rate7.toFixed(1)} · cần ${r.needPerDay === null ? '—' : r.needPerDay.toFixed(1)}</span></td>
      <td class="num"><span class="badge ${pctCls(r.estPct, 0.8)}">${fp(r.estPct)}</span><span class="vs" title="Ước tính theo nhịp 7 ngày gần nhất">7N: ${fp(r.est7Pct)}</span></td>
      <td class="num" title="${fi(r.unsold)} units × giá vốn $${r.cost.toFixed(2)} × ${(r.rate * 100).toFixed(1)}%${r.rateFromFile ? '' : ' (tỷ lệ trung vị, file không có)'}">${fm(r.estRet)}</td>
      <td class="num" title="Ads + promo thực tế của SKU từ ${dmy(r.stStart)}.">${fm(r.mkt)}</td>
      <td class="num">${r.mktPerUnit === null ? '—' : '$' + r.mktPerUnit.toFixed(2)}</td>
      <td class="num">$${r.retPerUnit.toFixed(2)}<span class="vs" style="color:${cheaper ? 'var(--green)' : 'var(--red)'}">${r.mktPerUnit === null ? '' : cheaper ? 'đẩy bán rẻ hơn' : 'MKT/unit cao hơn'}</span></td>
      <td class="num">${fi(r.amzBtr)}</td><td class="num">${fi(r.y4a)}</td><td>${badge(r.alert)}</td></tr>`;
    const subs = r.asins.filter(a => !a.btr).map(a => `<tr class="sub"><td></td><td class="sub">↳ ${h.esc(r.sku)}</td>
      <td class="sub"><a href="https://www.amazon.com/dp/${encodeURIComponent(a.asin)}" target="_blank" rel="noopener noreferrer" style="color:inherit">${a.asin}</a><span class="asin-tag off">${h.esc(a.asin_status || '?')}</span></td>
      <td class="sub" colspan="6">ASIN khác của cùng SKU — theo dõi tồn kho và số bán</td>
      <td class="sub num" title="Bán trên ASIN này từ ${dmy(r.stStart)} (đã nằm trong Sold của SKU)">${a.after.units ? '(' + fi(a.after.units) + ')' : ''}</td>
      <td class="sub" colspan="7"></td><td class="sub num">${fi(+a.salable_amz || 0)}</td><td class="sub"></td><td class="sub"></td></tr>`).join('');
    return main + (exp ? '' : subs);
  };
  // "All": expired campaigns are folded under a toggle row so the SKU Breakdown shows the running ones first
  const live = BT.state === '' ? tr.filter(r => !r.expired) : tr, old = BT.state === '' ? tr.filter(r => r.expired) : [];
  document.getElementById('btrBody').innerHTML = live.map(r => rowHtml(r, false)).join('') +
    (old.length ? `<tr class="exp-toggle"><td colspan="20"><button type="button" id="btrExpToggle">${BT.showExp ? '▾ Ẩn' : '▸ Hiện'} ${old.length} campaign đã kết thúc (Expired)</button></td></tr>` +
      (BT.showExp ? old.map(r => rowHtml(r, true)).join('') : '') : '');
  const tg = document.getElementById('btrExpToggle'); if(tg) tg.onclick = () => { BT.showExp = !BT.showExp; btrRender(); };
  document.querySelectorAll('#btrTable thead th[data-k]').forEach(th => th.setAttribute('aria-sort', th.dataset.k === BT.sort ? (BT.dir > 0 ? 'ascending' : 'descending') : 'none'));
}
function btrExport(){
  const rows = btrFiltered(); if(!rows.length || typeof XLSX === 'undefined') return;
  const data = [];
  rows.forEach(r => {
    data.push({'Campaign':r.expired ? 'Expired' : 'Active', 'PIC':r.pic, 'SKU':r.sku, 'ASIN':r.asin, 'ASIN role':'BTR', 'Product Name':r.name, 'Product Line':r.pl, 'ST Start':r.stStart, 'ST End':r.stEnd,
      'Days Left':Math.round(r.daysLeft), 'Submitted Qty':r.submitted, 'Vendor responsible qty':r.vr, 'Sold':Math.round(r.sold), 'Sold on BTR ASIN':r.btrUnits === null ? '' : Math.round(r.btrUnits),
      '% Days':+(r.pctDays * 100).toFixed(1), 'Est End Qty':Math.round(r.est), 'Est %':+(r.estPct * 100).toFixed(1), 'Rate / day (ST)':+r.ratePerDay.toFixed(2), 'Rate / day (7 days)':+r.rate7.toFixed(2), 'Est End Qty (7-day pace)':Math.round(r.est7), 'Est % (7-day pace)':+(r.est7Pct * 100).toFixed(1), 'Est. Retention':+r.estRet.toFixed(2),
      'Current MKT fee':+r.mkt.toFixed(2), 'MKT / unit sold':r.mktPerUnit === null ? '' : +r.mktPerUnit.toFixed(2), 'Retention / unit':+r.retPerUnit.toFixed(2),
      'Product cost':r.cost, 'Retention rate':+r.rate.toFixed(4), 'Inv AMZ (ASIN)':r.amzBtr, 'Inv Y4A (SKU)':r.y4a, 'Alert':r.alert});
    r.asins.filter(a => !a.btr).forEach(a => data.push({'PIC':r.pic, 'SKU':r.sku, 'ASIN':a.asin, 'ASIN role':a.asin_status || '', 'Product Name':r.name, 'Product Line':r.pl,
      'Sold on this ASIN':a.after.units, 'Inv AMZ (ASIN)':+a.salable_amz || 0, 'Inv Y4A (SKU)':r.y4a}));
  });
  const ws = XLSX.utils.json_to_sheet(data), wb = XLSX.utils.book_new();
  ws['!cols'] = Object.keys(data[0]).map(k => ({wch:Math.max(k.length, 11)}));
  XLSX.utils.book_append_sheet(wb, ws, 'BTR Tracking');
  XLSX.writeFile(wb, `Yes4All_BTR_Tracking_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
// first paint and month changes (afterLoadMonth does not go through onTab)
{ const base = V2.afterLoadMonth; V2.afterLoadMonth = async function(){ await base.apply(this, arguments); if(V2.activeTab === 'sales') V3.renderLive().catch(e => console.warn(e)); }; }

V3.onTab = function(tab){ if(tab === 'projects') renderProjects(); if(tab === 'sales') V3.renderLive(); if(tab === 'btr') V3.renderBtr(); if(tab === 'inv' && window.INV) INV.render(); };
if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildChat); else buildChat();
V3.parseProject = parseProject;
})();
