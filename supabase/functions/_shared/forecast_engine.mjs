// Weekly demand forecast per SKU, shared by
//   · supabase/functions/forecast-weekly (runs every week, pg_cron, writes forecast_weekly)
//   · inventory.js (Inventory Tracking tab: only for a SKU the weekly run has no forecast for)
// Plain ES module, no dependency: Deno imports it, the browser loads it with import().
// Per SKU, on complete weekly units:
//  1) clean: a week far below the weeks around it (< 20% of their median, the SKU selling ≥ 3/week) is capped by stock
//     (OOS), not by demand: not scored, and refilled with that median to fit. A promo spike (> 3× the median: Prime Day,
//     BFCM, deals) is cut to 3× to fit, so one event week does not lift the following weeks; it is still scored.
//  2) every model is backtested rolling-origin: the last 12 origins, 8 weeks ahead each (the stock projection's horizon).
//  3) each model gets WAPE = Σ|F−A| ÷ ΣA, Bias = Σ(F−A) ÷ ΣA (+ = forecast too high), MAPE = mean |F−A| ÷ A of the weeks
//     with sales (each week capped at 200%).  Score = WAPE + |Bias| + 0.1 × MAPE: lowest wins. Bias weighs as much as
//     WAPE because the stock projection adds the weeks up: a forecast steadily 20% high or low moves the OOS week.
// Backtested on 40 SKUs × 5 origins (2025–26): 8-week total error 49% (was 63% with WAPE-only selection and no cleaning),
// weekly WAPE 64% (was 76%), bias −3%. Last year's week shape (seasonal) is not a candidate: promo weeks move year to
// year, and it made the 8-week error worse (62–68%).
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const medOf = a => { if(!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const FC = {cens: 0.2, spike: 3, minLvl: 3, bt: 12, hz: 8, wMape: 0.1};
export const FC_RULE = 'Mỗi SKU: chạy backtest 7 mô hình (MA4, MA8, MA13, SES, Holt damped trend, Croston, Ensemble) trên 12 mốc gần nhất, mỗi mốc dự báo 8 tuần.\n' +
  '• WAPE = Σ|forecast − thực tế| ÷ Σ thực tế · Bias = Σ(forecast − thực tế) ÷ Σ thực tế (+ = dự báo cao) · MAPE = TB |sai số| ÷ thực tế các tuần có bán.\n' +
  '• Điểm = WAPE + |Bias| + 0.1 × MAPE, chọn mô hình điểm thấp nhất.\n' +
  '• Tuần nghi hết hàng (< 20% mức bán các tuần xung quanh) không chấm điểm, được điền lại bằng mức bán xung quanh khi fit; tuần sale đột biến (> 3×) bị chặn ở 3× khi fit.';
export function cleanSeries(y){
  const n = y.length, cens = Array(n).fill(false), spike = Array(n).fill(false), ref = Array(n).fill(0);
  for(let i = 0; i < n; i++){
    const r = medOf(y.slice(Math.max(0, i - 6), i).concat(y.slice(i + 1, i + 7))); ref[i] = r;
    if(r >= FC.minLvl && y[i] < FC.cens * r) cens[i] = true;
    if(r >= FC.minLvl && y[i] > FC.spike * r) spike[i] = true;
  }
  // stocked out now: the weeks at the end far below what the SKU sold before
  const prev = medOf(y.slice(Math.max(0, n - 20)).filter(v => v > 0));
  for(let k = n - 1; k >= 0 && prev >= FC.minLvl && y[k] < FC.cens * prev; k--){ cens[k] = true; ref[k] = Math.max(ref[k], prev); }
  return {x: y.map((v, i) => cens[i] ? ref[i] : spike[i] ? FC.spike * ref[i] : v), cens, spike};
}
const sesFit = y => { let best = null;
  for(const a of [0.1, 0.2, 0.3, 0.5, 0.7]){ let l = mean(y.slice(0, 4)), e = 0; for(let i = 1; i < y.length; i++){ e += (y[i] - l) ** 2; l = a * y[i] + (1 - a) * l; } if(!best || e < best.e) best = {e, l}; }
  return best.l; };
const holt = (y, h) => { let best = null; const p = .85;   // damped trend; alpha / beta by one-step in-sample error
  for(const a of [0.2, 0.4]) for(const b of [0.05, 0.15]){ let l = mean(y.slice(0, 4)), t = 0, e = 0;
    for(let i = 1; i < y.length; i++){ e += (y[i] - (l + p * t)) ** 2; const l0 = l; l = a * y[i] + (1 - a) * (l + p * t); t = b * (l - l0) + (1 - b) * p * t; }
    if(!best || e < best.e) best = {e, l, t}; }
  const out = []; let s = 0; for(let k = 1; k <= h; k++){ s += p ** k; out.push(best.l + s * best.t); } return out; };
const croston = (y, h) => { let z = null, q = null, gap = 1; const a = .2;   // SBA, for SKUs that often sell 0 in a week
  for(const v of y){ if(v > 0){ if(z === null){ z = v; q = gap; } else { z = a * v + (1 - a) * z; q = a * gap + (1 - a) * q; } gap = 1; } else gap++; }
  return Array(h).fill(z === null ? 0 : (1 - a / 2) * z / q); };
export const MODELS = {
  'MA4':  (y, h) => Array(h).fill(mean(y.slice(-4))),
  'MA8':  (y, h) => Array(h).fill(mean(y.slice(-8))),
  'MA13': (y, h) => Array(h).fill(mean(y.slice(-13))),
  'SES':  (y, h) => Array(h).fill(sesFit(y)),
  'Holt': holt,
  'Croston': (y, h) => y.slice(-26).filter(v => v === 0).length >= 6 ? croston(y, h) : null,
  'Ensemble': (y, h) => { const ps = [MODELS.SES(y, h), holt(y, h), MODELS.MA4(y, h)]; return Array.from({length: h}, (_, k) => mean(ps.map(p => p[k]))); },
};
// y = complete weekly units (oldest first). Returns {model, wape, mape, bias, score, fc[H], scores: {model: {wape, mape, bias, score}}, nCens, nSpike}
export function forecastSeries(y, H){
  y = y.map(v => Math.max(0, +v || 0));   // returns can make a week negative
  const n = y.length, {x, cens, spike} = cleanSeries(y);
  const first = y.findIndex(v => v > 0), life = first < 0 ? 0 : n - first;   // weeks since the first sale
  const nCens = cens.filter(Boolean).length, nSpike = spike.filter(Boolean).length;
  if(life < 8 || mean(x.slice(-12)) === 0)
    return {model: 'Không đủ dữ liệu', wape: null, mape: null, bias: null, fc: Array(H).fill(life ? mean(x.slice(-Math.min(8, life))) : 0), scores: {}, nCens, nSpike};
  const ys = x.slice(first), m = ys.length, scores = {};
  for(const [name, f] of Object.entries(MODELS)){
    let err = 0, act = 0, sgn = 0, ape = 0, nApe = 0, cnt = 0, ok = true;
    for(let o = Math.max(6, m - FC.bt - FC.hz + 1); o < m; o++){
      const p = f(ys.slice(0, o), FC.hz); if(!p){ ok = false; break; }
      for(let k = 0; k < FC.hz && o + k < m; k++){
        const i = first + o + k; if(cens[i]) continue;
        const a = y[i], e = Math.max(0, p[k]) - a; err += Math.abs(e); sgn += e; act += a; cnt++;
        if(a > 0){ ape += Math.min(2, Math.abs(e) / a); nApe++; }
      }
    }
    if(ok && act > 0 && cnt >= 6){ const wape = err / act, bias = sgn / act, mape = nApe ? ape / nApe : wape;
      scores[name] = {wape, bias, mape, score: wape + Math.abs(bias) + FC.wMape * mape}; }
  }
  const ranked = Object.entries(scores).sort((a, b) => a[1].score - b[1].score);
  const model = ranked.length ? ranked[0][0] : 'MA8', s = scores[model] || {};
  const fc = (MODELS[model](ys, H) || MODELS.MA8(ys, H)).map(v => Math.max(0, v));
  return {model, wape: s.wape ?? null, mape: s.mape ?? null, bias: s.bias ?? null, score: s.score ?? null, fc, scores, nCens, nSpike};
}

