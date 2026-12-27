// How many times its usual units a SKU sells during a deal: the formula behind the expected units of every deal, shared by
//   · supabase/functions/uplift-monthly (learns it again every month, writes uplift_models)
//   · deal-calc.js (Kế hoạch deal, VM deal: works out one deal with the newest model)
// Plain ES module, no dependency: Deno and node import it, the browser loads it with import().
//   uplift = start × deal type × discount × level (units a day before) × days × trend (60 days against 15) × big sale days × what this Product Line and this SKU did beyond that
// Learned from the deals of the past, found in the daily sales by their promo spend (episodes): a run of days on which promo is over 3% of GMV.
//  1) a regression on ln(uplift) that one odd deal cannot pull (Huber weights) and that keeps an effect small when there is little behind it (ridge)
//  2) what is left over by Product Line, then by SKU, pulled to 0 the fewer deals there are: n ÷ (n + 8) and n ÷ (n + 3)
//  3) all of it scaled once, so that the units of the deals learned from add up to what they sold
// A discount over 40% counts as 40%: hardly any deal of the past went deeper, so nobody knows (deep: true).
// A SKU without a deal takes its Product Line, a line without one takes nothing extra.
// Each month of the backtest is forecast from the deals that ended before it. Tests: node --test tests/uplift-engine.test.mjs (invented numbers).
export const RULE = {before: 15, clean: 60, minClean: 10, minBefore: 8, promo: .03, minBase: 1, minDays: 2, maxDays: 30, busy: .34, maxOff: .4, huber: 1.35, ridge: 5, pl: 8, sku: 3, cap: 1.2, low: .1, high: .9, minUplift: .3, maxUplift: 10, minDeals: 60, maxError: .6, moreError: .1, fewerDeals: .7};
export const TERMS = ['off', 'deal', 'discount', 'level', 'days', 'trend', 'prime', 'bfcm'];
// the deal types of the dashboard → the three kinds the spend can tell apart: best / lightning deals, price discounts with VM deals, coupons
export const KIND = {'Best Deal': 'deal', 'Lightning Deal': 'deal', PED: 'deal', 'VM Deal': 'discount', 'Price Discount': 'discount', Coupon: 'coupon', VPC: 'coupon'};
// Prime Day and Prime Big Deal Days that are over. Later ones: the events of Kế hoạch deal with "Prime" in their name
export const PRIME = [['2025-07-08', '2025-07-11'], ['2025-10-07', '2025-10-08'], ['2026-06-23', '2026-06-26'], ['2026-10-06', '2026-10-07']];

const DAY = 864e5, no = iso => Date.parse(iso) / DAY, isoOf = n => new Date(n * DAY).toISOString().slice(0, 10);
const clip = (v, a, b) => Math.min(b, Math.max(a, v)), sum = a => a.reduce((t, x) => t + x, 0);
export const quantile = (list, q) => { const s = [...list].sort((a, b) => a - b), at = (s.length - 1) * q, i = Math.floor(at); return s.length ? s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (at - i) : null; };
const median = list => quantile(list, .5);

// ---------------- big sale days ----------------
// Black Friday week of a year: Thanksgiving (4th Thursday of November) to Cyber Monday, as day numbers
function bfcm(year){ const first = Date.UTC(year, 10, 1) / DAY, week = new Date(first * DAY).getUTCDay(), thanks = first + (4 - week + 7) % 7 + 21; return [thanks, thanks + 4]; }
// the part of the days from `from` to `to` (day numbers) that is in one of the ranges
const share = (from, to, ranges) => { let n = 0; for(let d = from; d <= to; d++) if(ranges.some(([a, b]) => d >= a && d <= b)) n++; return n / (to - from + 1); };
// prime: more ranges [from, to] as text, e.g. of the events
export function saleShare(start, end, prime = []){
  const a = no(start), b = no(end), years = [...new Set([start, end].map(d => +d.slice(0, 4)))];
  return {prime: share(a, b, [...PRIME, ...prime].map(r => r.map(no))), bfcm: share(a, b, years.map(bfcm))};
}

// ---------------- one deal as numbers ----------------
// x: {kind, off: part off the price, base: units a day in the 15 days before, base60: units a day on the days without promo in the 60 before or null, days, prime, bfcm}
const terms = x => ({off: clip(x.off, 0, RULE.maxOff), deal: +(x.kind === 'deal'), discount: +(x.kind === 'discount'), level: Math.log(Math.max(x.base, RULE.minBase)), days: Math.log(clip(x.days, 1, RULE.maxDays)),
  trend: x.base60 === null || x.base60 === undefined ? 0 : clip(Math.log((x.base60 + .1) / (x.base + .1)), -1.5, 1.5), prime: x.prime, bfcm: x.bfcm});

// ---------------- the deals of the past ----------------
// history: {from: 'yyyy-mm-dd', days: n, skus: [{sku, pl, units, gmv, promo, deal, coupon, discount, price}]}: one number a day from `from` on (price: Buy Box, 0 or null = not known).
// The last day must be over. → [{sku, pl, kind, start, end, days, off, base, base60, prime, bfcm, sold: units, on: days with sales of the team, uplift}]
export function episodes(history, prime = []){
  const {skus, days: N} = history, d0 = no(history.from), open = Array.from({length: N}, (_, i) => skus.some(s => s.units[i] > 0)), out = [];
  for(const s of skus){
    const paid = s.promo.map((p, i) => p > RULE.promo * Math.max(s.gmv[i], 1)), on = paid.map((p, i) => p && s.units[i] > 0);
    for(let i = 0; i < N; i++){
      if(!on[i]) continue;
      let j = i; while(j + 1 < N && (on[j + 1] || on[j + 2])) j++;   // one day without promo in between does not end a deal
      const a = i, b = j, range = (from, to) => { const l = []; for(let n = Math.max(0, from); n <= to; n++) if(open[n]) l.push(n); return l; }, add = (f, l) => sum(l.map(n => s[f][n] || 0));
      i = j;
      const days = b - a + 1, before = range(a - RULE.before, a - 1), during = range(a, b);
      if(b === N - 1 || days < RULE.minDays || days > RULE.maxDays || before.length < RULE.minBefore || !during.length) continue;   // still running, or nothing to hold it against
      if(before.filter(n => paid[n]).length / before.length > RULE.busy) continue;   // another deal ran before it
      const base = add('units', before) / before.length, sold = add('units', during);
      const priceOf = l => { const p = l.map(n => s.price[n]).filter(v => v > 0); return p.length ? median(p) : null; }, was = priceOf(before), now = priceOf(during);
      if(base < RULE.minBase || sold <= 0 || was === null || now === null) continue;
      const clean = range(a - RULE.clean, a - 1).filter(n => !paid[n]), spend = [['deal', add('deal', during)], ['coupon', add('coupon', during)], ['discount', add('discount', during)]].sort((x, y) => y[1] - x[1])[0];
      if(!(spend[1] > 0)) continue;
      const start = isoOf(d0 + a), end = isoOf(d0 + b);
      out.push({sku: s.sku, pl: s.pl || '', kind: spend[0], start, end, days, off: 1 - now / was, base, base60: clean.length >= RULE.minClean ? add('units', clean) / clean.length : null, ...saleShare(start, end, prime), sold, on: during.length, uplift: sold / during.length / base});
    }
  }
  return out.sort((x, y) => x.start < y.start ? -1 : x.start > y.start ? 1 : x.sku < y.sku ? -1 : 1);
}

// ---------------- learning ----------------
// A·x = b by elimination
function solve(A, b){
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for(let c = 0; c < n; c++){
    let p = c; for(let r = c + 1; r < n; r++) if(Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if(Math.abs(M[c][c]) < 1e-12) throw new Error('uplift: no solution');
    for(let r = 0; r < n; r++) if(r !== c){ const f = M[r][c] / M[c][c]; if(f) for(let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function regress(X, y){
  const n = y.length, k = TERMS.length, mu = TERMS.map((_, j) => sum(X.map(r => r[j])) / n), sd = mu.map((m, j) => Math.sqrt(sum(X.map(r => (r[j] - m) ** 2)) / n) || 1);
  const Z = X.map(r => [1, ...r.map((v, j) => (v - mu[j]) / sd[j])]);
  let w = Array(n).fill(1), c = null;
  for(let t = 0; t < 60; t++){
    const A = Array.from({length: k + 1}, () => Array(k + 1).fill(0)), b = Array(k + 1).fill(0);
    Z.forEach((z, i) => { for(let p = 0; p <= k; p++){ b[p] += w[i] * z[p] * y[i]; for(let q = 0; q <= k; q++) A[p][q] += w[i] * z[p] * z[q]; } });
    for(let p = 1; p <= k; p++) A[p][p] += RULE.ridge;   // not the start
    const next = solve(A, b), miss = Z.map((z, i) => y[i] - sum(z.map((v, p) => v * next[p]))), s = median(miss.map(Math.abs)) / .6745 || 1e-6;
    w = miss.map(e => Math.min(1, RULE.huber * s / Math.max(Math.abs(e), 1e-12)));
    const moved = c && Math.max(...next.map((v, p) => Math.abs(v - c[p]))); c = next;
    if(moved !== null && moved < 1e-7) break;
  }
  const coef = TERMS.map((_, j) => c[j + 1] / sd[j]);
  return {start: c[0] - sum(coef.map((v, j) => v * mu[j])), coef: Object.fromEntries(TERMS.map((t, j) => [t, coef[j]]))};
}
// {key: [sum, n]} of what is left over
const group = (deals, left, of) => { const m = new Map(); deals.forEach((d, i) => { const g = m.get(of(d)) || m.set(of(d), [0, 0]).get(of(d)); g[0] += left[i]; g[1]++; }); return m; };
const round = v => Math.round(v * 1e4) / 1e4;
// deals of episodes() → {v: 1, start, coef, pl: {name: ln}, sku: {sku: [ln, deals]}, n, range: null until fitted with a backtest}
export function fit(deals){
  if(deals.length < RULE.minDeals) throw new Error(`uplift: ${deals.length} deals, ${RULE.minDeals} needed`);
  const x = deals.map(terms), y = deals.map(d => Math.log((d.sold / d.on + .1) / (d.base + .1))), m = regress(x.map(t => TERMS.map(k => t[k])), y), raw = t => m.start + sum(TERMS.map(k => m.coef[k] * t[k]));
  const left = x.map((t, i) => clip(y[i] - raw(t), -RULE.cap, RULE.cap)), pl = new Map([...group(deals, left, d => d.pl)].map(([k, [s, n]]) => [k, s / (n + RULE.pl)]));
  const sku = new Map([...group(deals, left.map((v, i) => v - pl.get(deals[i].pl)), d => d.sku)].map(([k, [s, n]]) => [k, [s / (n + RULE.sku), n]]));
  const said = deals.map((d, i) => d.base * d.on * Math.exp(raw(x[i]) + pl.get(d.pl) + sku.get(d.sku)[0])), scale = Math.log(sum(deals.map(d => d.sold)) / sum(said));
  return {v: 1, start: round(m.start + scale), coef: Object.fromEntries(TERMS.map(t => [t, round(m.coef[t])])), pl: Object.fromEntries([...pl].map(([k, v]) => [k, round(v)])), sku: Object.fromEntries([...sku].map(([k, [v, n]]) => [k, [round(v), n]])), n: deals.length, range: null};
}

// ---------------- one deal ----------------
export const usable = m => !!m && m.v === 1 && Number.isFinite(m.start) && TERMS.every(t => Number.isFinite(m.coef && m.coef[t])) && !!m.pl && !!m.sku;
// x: as in terms(), and sku, pl → {uplift, discount: the part of the discount, other: all the rest (discount × other = uplift), low, high: what 8 of 10 deals lie between,
//   parts: {type, discount, level, days, trend, sale, pl, sku} each as "times", with type holding the start; n: deals of the SKU behind it; deep: more off than any effect is known for}
export function predict(m, x){
  const t = terms(x), e = k => Math.exp(m.coef[k] * t[k]), own = m.sku[x.sku];
  const parts = {type: Math.exp(m.start + m.coef.deal * t.deal + m.coef.discount * t.discount), discount: e('off'), level: e('level'), days: e('days'), trend: e('trend'), sale: e('prime') * e('bfcm'), pl: Math.exp(m.pl[x.pl || ''] || 0), sku: Math.exp(own ? own[0] : 0)};
  const uplift = clip(Object.values(parts).reduce((a, b) => a * b, 1), RULE.minUplift, RULE.maxUplift);
  return {uplift, discount: parts.discount, other: uplift / parts.discount, low: m.range && m.range[0], high: m.range && m.range[1], parts, n: own ? own[1] : 0, deep: x.off > RULE.maxOff + 1e-9};
}

// ---------------- how right it is ----------------
// list: [{sold, said}] → {n, error: differences without their sign ÷ units sold, lean: (said − sold) ÷ sold}
export function score(list){ const sold = sum(list.map(x => x.sold)); return {n: list.length, error: sold ? sum(list.map(x => Math.abs(x.said - x.sold))) / sold : null, lean: sold ? (sum(list.map(x => x.said)) - sold) / sold : null}; }
// Every one of the last `last` months with deals, forecast from the deals that ended before it.
// → {months: [{month, n, error, lean}] oldest first, all: the same over all months, total: the error of the sums of the months, range: [low, high]}, null = no month has enough deals before it
export function backtest(deals, last = 12){
  const names = [...new Set(deals.map(d => d.start.slice(0, 7)))].sort().slice(-last), rows = [];
  for(const month of names){
    const past = deals.filter(d => d.end < month + '-01'); if(past.length < RULE.minDeals) continue;
    const m = fit(past); deals.filter(d => d.start.slice(0, 7) === month).forEach(d => rows.push({month, sold: d.sold, said: d.base * d.on * predict(m, d).uplift}));
  }
  if(!rows.length) return null;
  const months = names.filter(k => rows.some(r => r.month === k)).map(month => { const l = rows.filter(r => r.month === month); return {month, ...score(l)}; });
  const total = score(months.map(({month}) => { const l = rows.filter(r => r.month === month); return {sold: sum(l.map(r => r.sold)), said: sum(l.map(r => r.said))}; })).error;
  return {months, all: score(rows), total, range: [quantile(rows.map(r => r.sold / r.said), RULE.low), quantile(rows.map(r => r.sold / r.said), RULE.high)].map(round)};
}
// Why the newly learned formula must not take the place of the one in use, '' = it may. now, last: {deals, scores: of backtest()}, last null = there is none yet.
// The usual reason is a hole in the daily sales or promo: fewer deals are found, or the wrong ones.
export function refuse(now, last){
  const pct = v => Math.round(v * 100) + '%', e = now.scores && now.scores.all && now.scores.all.error, was = last && last.scores && last.scores.all && last.scores.all.error;
  if(!Number.isFinite(e)) return 'no backtest';
  if(e > RULE.maxError) return `error ${pct(e)}, at most ${pct(RULE.maxError)}`;
  if(Number.isFinite(was) && e > was + RULE.moreError) return `error ${pct(e)}, it was ${pct(was)}`;
  if(last && now.deals < last.deals * RULE.fewerDeals) return `${now.deals} deals, there were ${last.deals}`;
  return '';
}
// The whole monthly run. inUse: {model, to: the last day it learned from} or null. → {model, deals, skus, scores: {…backtest, since: how right the model in use was on the deals after what it learned from, or null}}
export function learn(history, {prime = [], inUse = null} = {}){
  const deals = episodes(history, prime), scores = backtest(deals), model = {...fit(deals), range: scores && scores.range};
  const later = inUse && usable(inUse.model) ? deals.filter(d => d.start > inUse.to) : [];
  return {model, deals: deals.length, skus: new Set(deals.map(d => d.sku)).size, scores: {...scores, since: later.length ? score(later.map(d => ({sold: d.sold, said: d.base * d.on * predict(inUse.model, d).uplift}))) : null}};
}
