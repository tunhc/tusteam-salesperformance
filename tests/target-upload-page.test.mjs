// Update target: what the page sends when the leader confirms, and what it says about each answer (target-upload.js).
// Run: node --test tests/target-upload-page.test.mjs   (no browser, no network: small stand-ins and the real TargetFile)
// Every SKU and number here is invented.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import '../js/target-file.js';
import '../js/file-steps.js';

const TF = globalThis.TargetFile, MONTH = '2027-02-01';
const code = readFileSync(new URL('../js/target-upload.js', import.meta.url), 'utf8');

// elements by id; setting innerHTML creates the elements whose id is in the text and drops the ones it had before
function fakeDocument(){
  const byId = new Map();
  const make = id => {
    let html = '', kids = [];
    const el = {id, style: {}, disabled: false, textContent: '', get innerHTML(){ return html; },
      set innerHTML(v){
        const drop = e => { e.kids().forEach(drop); byId.delete(e.id); };
        kids.forEach(drop);
        html = v; kids = [...v.matchAll(/\bid="([^"]+)"/g)].map(m => make(m[1]));
        const chosen = v.match(/<option value="([^"]+)" selected/);
        if(chosen) byId.get('upMonth').value = chosen[1];
      }, kids: () => kids};
    byId.set(id, el);
    return el;
  };
  make('view-up');
  return {getElementById: id => byId.get(id) || null};
}

// the page with one file already previewed. db: {version, answer: what confirm_target_upload replies}
async function previewed(){
  const calls = [], document = fakeDocument(), $ = document.getElementById;
  const db = {version: 'v1', answer: null};
  const month = () => ({version: db.version, skus: [{sku: 'AAA1', lifecycle: 'Normal', product_name: 'Example'}], monthly: [{sku: 'AAA1', target_units: 10, target_gmv: 200,
    ads_target: 5, promo_target: 3, stretch_units: 12, stretch_gmv: null, stretch_ads: null, stretch_promo: null}], weekly: [], locks: [], locked: []});
  const sb = {rpc: (name, args) => {
    calls.push({name, args});
    return name === 'target_month' ? Promise.resolve({data: month(), error: null, status: 200}) : {abortSignal: () => Promise.resolve(db.answer)};
  }};
  const g = {document, sb, V2: {h: {esc: v => String(v ?? '')}, staleData(){}}, ttIsLead: () => true, isInactiveSku: () => false, todayISO: () => '2027-02-10',
    addMonthsIso: (iso, n) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 10),
    fmtInt: v => String(Math.round(v)), fmtMoney: v => '$' + Math.round(v), DASH_PAGES: {sales: 'tracking-target.html', up: 'target-upload.html'}, DASH_TAB: 'up',
    location: {}, console: {error(){}}};
  globalThis.document = document;   // file-steps.js looks its elements up there
  const window = {...g, TargetFile: TF, FileSteps: globalThis.FileSteps};
  new Function('window', ...Object.keys(g), code)(window, ...Object.values(g));
  window.UPT.render();
  const head = TF.template({...month(), month: MONTH, skus: []})[0];
  const bytes = new TextEncoder().encode(TF.toCsv([head, head.map(h => ({Tháng: TF.monthText(MONTH), SKU: 'AAA1', Unit: 100, GMV: 2000, Ads: 50, Promo: 30})[h] ?? null)]));
  const until = async (what, ok) => { for(let i = 0; i < 200; i++){ if(ok()) return; await new Promise(r => setImmediate(r)); } assert.fail('never: ' + what); };
  $('upFile').files = [{name: 'feb.csv', arrayBuffer: async () => bytes.buffer}];
  $('upFile').onchange();
  await until('preview', () => $('upConfirm'));
  const want = TF.review(bytes, {...month(), month: MONTH, skus: [{sku: 'AAA1', hidden: false}]}, null).preview.save;
  const confirms = () => calls.filter(c => c.name === 'confirm_target_upload');
  const text = () => $('upOut').innerHTML + ($('upSaving') ? $('upSaving').innerHTML : '');
  const confirm = async answer => { db.answer = answer; const n = confirms().length; $('upConfirm').onclick(); await until('answer', () => confirms().length > n && !$('upMonth').disabled); };
  return {$, db, window, want, confirms, text, confirm, until};
}
const failed = (status, code, message) => ({data: null, status, error: {code, message}});

test('E01-REQ-14 the confirm sends the version and the rows of the preview on screen', async () => {
  const p = await previewed();
  p.db.version = 'v2';   // changed since: the database must see the old version to refuse it
  await p.confirm({data: {skus: 1, unit: 100, gmv: 2000, ads: 50, promo: 30}, error: null, status: 200});
  assert.deepEqual(p.confirms().map(c => c.args), [{p_month: MONTH, p_version: 'v1', p_file: 'feb.csv', p_monthly: p.want.monthly, p_weekly: p.want.weekly}]);
  assert.equal(p.want.monthly[0].stretch_units, 12);
  assert.equal(p.want.weekly.length, 5);
  assert.match(p.text(), /Đã lưu/);
  assert.equal(p.$('upConfirm'), null);
});
test('E01-REQ-13 a second click while saving sends nothing', async () => {
  const p = await previewed(), click = p.$('upConfirm').onclick;
  const first = p.confirm(failed(400, '22023', 'x'));
  assert.ok(['upMonth', 'upPick', 'upFile', 'upConfirm'].every(id => p.$(id).disabled));
  click();
  await first;
  assert.equal(p.confirms().length, 1);
});
test('E01-REQ-14 PT409: not saved, the reason, and a new review of the same file against the current month', async () => {
  const p = await previewed();
  p.db.version = 'v2';
  await p.confirm(failed(409, 'PT409', 'Target đã thay đổi.'));
  assert.match(p.text(), /Chưa lưu: Target đã thay đổi\./);
  assert.equal(p.$('upConfirm'), null);
  p.$('upAgain').onclick();
  await p.until('second preview', () => p.$('upConfirm'));
  await p.confirm({data: {skus: 1, unit: 100, gmv: 2000, ads: 50, promo: 30}, error: null, status: 200});
  assert.deepEqual(p.confirms().map(c => c.args.p_version), ['v1', 'v2']);
});
test('E01-REQ-13 no answer: the page does not know, and offers a new review', async () => {
  const p = await previewed();
  await p.confirm(failed(0, '', 'TypeError: Failed to fetch'));
  assert.match(p.text(), /không biết target tháng 02\/2027 đã được lưu hay chưa/);
  assert.doesNotMatch(p.text(), /Chưa lưu|không đổi/);
  assert.ok(p.$('upAgain'));
});
test('an error with a code: not saved, nothing changed, the preview stays', async () => {
  const p = await previewed();
  await p.confirm(failed(400, '22023', 'Có tuần nằm ngoài tháng'));
  assert.match(p.text(), /Chưa lưu được: Có tuần nằm ngoài tháng\. Target đang có không đổi\./);
  assert.doesNotMatch(p.text(), /không biết/);
  assert.ok(p.$('upConfirm') && !p.$('upConfirm').disabled);
});
