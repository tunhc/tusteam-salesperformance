// The two steps every page with a file shows the same way (Update target, Chỉnh PIC, Chỉnh SKU): 1 download the CSV,
// 2 drop the edited file. Only the block: what the file holds and what happens with it stays with the page.
// pre = start of the element ids: <pre>Csv, <pre>Status, <pre>Drop, <pre>Pick, <pre>File.
globalThis.FileSteps = (function(){
'use strict';
const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const DOC = '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>';
const ICON = {down: DOC + '<path d="M12 11v6"/><path d="m9.5 14.5 2.5 2.5 2.5-2.5"/>', up: DOC + '<path d="M12 17v-6"/><path d="m9.5 13.5 2.5-2.5 2.5 2.5"/>', next: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  sheet: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M4 15h16M10 4v16"/>'};
// all texts are HTML of the page; extra = controls of step 1 above its button (the month)
const html = (pre, {down, button, downNote, extra, up, upNote}) => `<div class="fs">
    <div class="fs-step"><span class="fs-n">1</span><span class="fs-ico">${svg(ICON.down)}</span><b>${down}</b>${extra || ''}
      <button class="btn" type="button" id="${pre}Csv">${button}</button><small id="${pre}Status" role="status">${downNote}</small></div>
    <span class="fs-next">${svg(ICON.next)}</span>
    <div class="fs-step fs-drop" id="${pre}Drop"><span class="fs-n">2</span><span class="fs-ico">${svg(ICON.up)}</span><b>${up}</b>
      <button class="btn primary" type="button" id="${pre}Pick">Chọn file</button><small>${upNote}</small>
      <input type="file" id="${pre}File" accept=".csv,.xlsx,.xls" hidden></div></div>`;
function wire(pre, onDownload, onFile){
  const $ = k => document.getElementById(pre + k), input = $('File'), drop = $('Drop');
  $('Csv').onclick = onDownload;
  $('Pick').onclick = () => input.click();
  input.onchange = () => { const f = input.files[0]; input.value = ''; if(f) onFile(f); };   // cleared: the same file can be picked again after editing
  const over = on => drop.classList.toggle('over', on);
  drop.ondragover = e => { e.preventDefault(); over(true); };
  drop.ondragleave = e => { if(!drop.contains(e.relatedTarget)) over(false); };
  drop.ondrop = e => { e.preventDefault(); over(false); const f = e.dataTransfer.files[0]; if(f) onFile(f); };
}
return {html, wire, icon: k => svg(ICON[k])};
})();
