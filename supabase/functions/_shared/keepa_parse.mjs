// Pure Keepa parsing shared by the local puller and the Edge Function.
export const AMAZON_SELLER = 'ATVPDKIKX0DER';
const kt = t => (t + 21564000) * 60000;                                   // Keepa minutes → epoch ms
const usd = v => v == null || v < 0 ? null : v / 100;
const posNum = v => v == null || v < 0 ? null : v;
// csv index → [metric, value parser, step (3 = price + shipping)]
const CSV_TYPES = {
  0: ['amazon', usd], 1: ['new', usd], 2: ['used', usd], 3: ['bsr', posNum], 4: ['list_price', usd],
  7: ['new_fbm', usd, 3], 8: ['lightning_deal', usd], 9: ['warehouse', usd], 10: ['new_fba', usd],
  11: ['offers_new', posNum], 12: ['offers_used', posNum], 16: ['rating', v => v == null || v < 0 ? null : v / 10],
  17: ['reviews', posNum], 18: ['buybox', usd, 3],
};
// every history of a product as Map metric → [{t, v}] sorted by time
export function seriesOf(p){
  const S = new Map(), put = (m, t, v) => { if(!S.has(m)) S.set(m, []); S.get(m).push({t, v}); };
  for(const [i, [m, fn, step = 2]] of Object.entries(CSV_TYPES)){
    const a = p.csv && p.csv[i]; if(!Array.isArray(a)) continue;
    for(let k = 0; k + step - 1 < a.length; k += step){
      const raw = step === 3 ? (a[k + 1] < 0 ? a[k + 1] : a[k + 1] + Math.max(0, a[k + 2])) : a[k + 1];
      put(m, kt(a[k]), fn(raw));
    }
  }
  for(const [id, a] of Object.entries(p.salesRanks || {})){
    if(String(id) === String(p.salesRankReference) && S.has('bsr')) continue;
    for(let k = 0; k + 1 < a.length; k += 2) put('sub_rank:' + id, kt(a[k]), posNum(a[k + 1]));
  }
  const ms = p.monthlySoldHistory; if(Array.isArray(ms)) for(let k = 0; k + 1 < ms.length; k += 2) put('monthly_sold', kt(ms[k]), posNum(ms[k + 1]));
  const ch = p.couponHistory;
  if(Array.isArray(ch)) for(let k = 0; k + 2 < ch.length; k += 3){
    const v = ch[k + 1], t = kt(ch[k]);   // one-time coupon: negative = percent off, positive = cents off, 0 = none
    put('coupon_pct', t, v < 0 ? -v : 0); put('coupon_usd', t, v > 0 ? v / 100 : 0);
  }
  const bs = p.buyBoxSellerIdHistory;
  if(Array.isArray(bs)) for(let k = 0; k + 1 < bs.length; k += 2){ const id = String(bs[k + 1]); put('buybox_seller', kt(+bs[k]), id === '-1' || id === '-2' ? null : id); }
  for(const a of S.values()) a.sort((x, y) => x.t - y.t);
  return S;
}
export const last = a => a && a.length ? a[a.length - 1].v : null;
// the sub-category the product is ranked in most over the last 365 days
export function mainSub(S, now = Date.now()){
  const since = now - 365 * 864e5;
  return [...S.keys()].filter(m => m.startsWith('sub_rank:')).map(m => ({m, n: S.get(m).filter(x => x.t >= since && x.v != null).length, t: S.get(m).at(-1).t}))
    .sort((a, b) => b.n - a.n || b.t - a.t)[0]?.m || null;
}

// US Pacific day of an instant (cached by hour)
const ptFmt = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'});
const dayCache = new Map();
export const ptDay = ms => { const h = Math.floor(ms / 36e5); let d = dayCache.get(h); if(!d){ d = ptFmt.format(new Date(h * 36e5)); dayCache.set(h, d); } return d; };
export function dayRange(from, to){ const out = []; for(let t = Date.parse(from + 'T12:00:00Z'), e = Date.parse(to + 'T12:00:00Z'); t <= e; t += 864e5) out.push(new Date(t).toISOString().slice(0, 10)); return out; }
// per day: value at the end of the day, lowest and highest value during the day (the carried value included)
export function dailyOf(a, days){
  const res = new Array(days.length); let j = 0, cur = null;
  if(!a) return res.fill({last: null, lo: null, hi: null});
  while(j < a.length && ptDay(a[j].t) < days[0]){ cur = a[j].v; j++; }
  for(let d = 0; d < days.length; d++){
    let lo = typeof cur === 'number' ? cur : Infinity, hi = typeof cur === 'number' ? cur : -Infinity;
    while(j < a.length && ptDay(a[j].t) <= days[d]){ cur = a[j].v; if(typeof cur === 'number'){ lo = Math.min(lo, cur); hi = Math.max(hi, cur); } j++; }
    res[d] = {last: cur, lo: lo === Infinity ? null : lo, hi: hi === -Infinity ? null : hi};
  }
  return res;
}
const median = a => { if(!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export const iso = ms => ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '';
const ktIso = t => t > 0 ? iso(kt(t)) : '';
const statAt = (st, key, i) => { const a = st && st[key]; if(!a) return null; const v = a[i]; return Array.isArray(v) ? v[1] : v; };

// main product image: the file name on m.media-amazon.com/images/I/ (Keepa "images", older objects "imagesCSV")
function mainImage(p){
  const im = Array.isArray(p.images) ? (p.images.find(x => x && x.variant === 'MAIN') || p.images[0]) : null;
  if(im && (im.l || im.m)) return im.l || im.m;
  return p.imagesCSV ? String(p.imagesCSV).split(',')[0] || null : null;
}
export function productSnapshot(p, S, cats, sub, fetchedAt) {
  const st = p.stats || {}, subId = sub ? sub.slice(9) : null;
  const seller = last(S.get('buybox_seller')) || st.buyBoxSellerId || null;
  return {asin: p.asin, title: p.title, brand: p.brand, manufacturer: p.manufacturer,
      parent_asin: p.parentAsin, variations: (p.variations || []).length || null, color: p.color, size: p.size, model: p.model,
      root_category: cats[p.salesRankReference] || cats[p.rootCategory] || p.rootCategory || '', bsr: last(S.get('bsr')), main_sub_category_id: subId, main_sub_category: subId ? cats[subId] || '' : '', main_sub_rank: sub ? last(S.get(sub)) : null,
      buybox: last(S.get('buybox')) ?? usd(st.buyBoxPrice), buybox_seller: seller, buybox_is_amazon: seller ? seller === AMAZON_SELLER : (st.buyBoxIsAmazon ?? null), buybox_is_fba: st.buyBoxIsFBA ?? null,
      amazon: last(S.get('amazon')), new: last(S.get('new')), new_fba: last(S.get('new_fba')), list_price: last(S.get('list_price')), offers_new: last(S.get('offers_new')), rating: last(S.get('rating')), reviews: last(S.get('reviews')),
      monthly_sold: p.monthlySold ?? last(S.get('monthly_sold')),
      buybox_avg30: usd(statAt(st, 'avg30', 18)), buybox_avg90: usd(statAt(st, 'avg90', 18)), buybox_avg180: usd(statAt(st, 'avg180', 18)), buybox_avg365: usd(statAt(st, 'avg365', 18) ?? statAt(st, 'avg', 18)),
      buybox_low365: usd(statAt(st, 'minInInterval', 18)), buybox_high365: usd(statAt(st, 'maxInInterval', 18)), new_avg30: usd(statAt(st, 'avg30', 1)), new_avg90: usd(statAt(st, 'avg90', 1)),
      amazon_oos_pct30: statAt(st, 'outOfStockPercentage30', 0), amazon_oos_pct90: statAt(st, 'outOfStockPercentage90', 0),
      coupon_pct_now: last(S.get('coupon_pct')) || null, coupon_usd_now: last(S.get('coupon_usd')) || null, lightning_deal_now: last(S.get('lightning_deal')),
      listed_since: ktIso(p.listedSince), tracking_since: ktIso(p.trackingSince), keepa_last_update: ktIso(p.lastUpdate), last_price_change: ktIso(p.lastPriceChange), fetched_at: fetchedAt, image: mainImage(p)};
}

// Deals of a competitor from its Keepa history (fetched with about 65 days, so the 30-day reference exists from
// fromDay on). price_drop = the Buy Box price (lowest New when there is none) at least dealPct % under the median
// of the 30 days before; it starts on the first price that low, however short, and every drop is a deal of its own.
// Keepa records a price only when it changes, so the price is also checked once a day (08:00 UTC, just after US
// Pacific midnight) with the last price: a cut that stays is no longer a deal once the reference has caught up.
// lightning_deal and coupon follow Keepa's own series.
//   episodes: the deals that start on fromDay or later (the window recomputed on every fetch)
//   carry:    per type, the deal that started earlier and was still running on fromDay, with its end (null = on)
export function dealState(S, days, dd, fromDay, now, { dealPct = 10 } = {}) {
  if (!days.length) return {episodes: [], carry: []};
  const pm = (S.get('buybox') || []).some(x => x.v != null) ? 'buybox' : 'new', pd = dd[pm], from = Date.parse(fromDay + 'T00:00:00Z');
  const ref = days.map((_, d) => { const w = []; for(let k = Math.max(0, d - 30); k < d; k++) if(pd[k].last != null) w.push(pd[k].last); return w.length >= 10 ? median(w) : null; });
  const dayIdx = new Map(days.map((x, i) => [x, i])), refAt = t => ref[dayIdx.get(ptDay(t))] ?? null;
  // episodes: {type, metric, t (start), end (null = still on), ref, low, coupon}
  const eps = [], ep = (type, metric, e, end) => eps.push({type, metric, ...e, end});
  // the price changes, plus one check a day carrying the last price
  const pts = (S.get(pm) || []).filter(x => x.t <= now), timeline = [];
  let j = 0, cur = null;
  for(const t of days.map(d => Date.parse(d + 'T08:00:00Z')).filter(t => t <= now)){
    while(j < pts.length && pts[j].t <= t){ timeline.push(pts[j]); cur = pts[j].v; j++; }
    if(j) timeline.push({t, v: cur});
  }
  while(j < pts.length) timeline.push(pts[j++]);
  let open = null;
  for(const x of timeline){
    const r = refAt(x.t), isDeal = x.v != null && r != null && x.v <= r * (1 - dealPct / 100);
    if(isDeal && !open) open = {t: x.t, ref: r, low: x.v};
    else if(isDeal) open.low = Math.min(open.low, x.v);
    else if(open){ ep('price_drop', pm, open, x.t); open = null; }
  }
  if(open) ep('price_drop', pm, open, null);
  open = null;
  for(const x of (S.get('lightning_deal') || [])){
    if(x.v != null && !open) open = {t: x.t, ref: refAt(x.t), low: x.v};
    else if(x.v != null) open.low = Math.min(open.low, x.v);
    else if(open){ ep('lightning_deal', 'lightning_deal', open, x.t); open = null; }
  }
  if(open) ep('lightning_deal', 'lightning_deal', open, null);
  open = null;
  const cp = S.get('coupon_pct') || [], cu = S.get('coupon_usd') || [];
  for(let k = 0; k < cp.length; k++){
    const label = cp[k].v ? cp[k].v + '%' : cu[k] && cu[k].v ? '$' + cu[k].v.toFixed(2) : '';
    if(label && !open) open = {t: cp[k].t, ref: refAt(cp[k].t), low: null, coupon: label};
    else if(label && open && open.coupon !== label){ ep('coupon', 'coupon', open, cp[k].t); open = {t: cp[k].t, ref: refAt(cp[k].t), low: null, coupon: label}; }
    else if(!label && open){ ep('coupon', 'coupon', open, cp[k].t); open = null; }
  }
  if(open) ep('coupon', 'coupon', open, null);
  const episodes = eps.filter(e => e.t >= from).map(e => ({
    type: e.type, metric: e.metric, start_utc: iso(e.t), end_utc: e.end ? iso(e.end) : null,
    hours: e.end ? Math.round((e.end - e.t) / 36e5 * 10) / 10 : null,
    ref_price: e.ref, deal_price: e.low,
    drop_pct: e.ref && e.low != null ? Math.round((1 - e.low / e.ref) * 1000) / 10 : null, coupon: e.coupon || null,
  }));
  const carry = eps.filter(e => e.t < from && (e.end == null || e.end > from))
    .map(e => ({type: e.type, end_utc: e.end ? iso(e.end) : null, low: e.low, coupon: e.coupon || null}));
  // the price now and the 30-day median of today, for the Amazon deal running now (amazonDeal)
  const live = {ref: refAt(now), price: pts.length ? pts[pts.length - 1].v : null};
  return {episodes, carry, live};
}
export const dealEpisodes = (...args) => dealState(...args).episodes;

// The Amazon deal running now, from Keepa's product.deals (only there while a deal runs, no history): dealType is the
// kind (LIMITED_TIME_DEAL, PRIME_DAY, PRIME_EXCLUSIVE…, new ones can appear), badge the text on the product page.
// One per ASIN: the first Keepa lists. start = Keepa's startTime when it gives one, else null (the fetch time).
export function amazonDeal(p, now){
  const d = Array.isArray(p.deals) ? p.deals.find(x => x && (x.dealType || x.badge)) : null;
  if(!d) return null;
  const at = t => Number.isInteger(t) && t > 0 ? iso(kt(t)) : null;
  // a countdown badge ("Ends in 23:24:53") is a clock, not a name: kept as the end it points to, the badge left empty
  const cd = /^ends in\s+(?:(\d+)\s*d(?:ays?)?\s*)?(\d+):(\d\d)(?::(\d\d))?$/i.exec(String(d.badge || '').trim());
  const cdEnd = cd ? iso(now + (((+cd[1] || 0) * 24 + +cd[2]) * 3600 + +cd[3] * 60 + (+cd[4] || 0)) * 1000) : null;
  return {deal_type: String(d.dealType || 'UNKNOWN').slice(0, 60), badge: d.badge && !cd ? String(d.badge).slice(0, 120) : null,
    access_type: d.accessType ? String(d.accessType).slice(0, 60) : null,
    percent_claimed: Number.isFinite(d.percentClaimed) ? d.percentClaimed : null,
    start_utc: d.startTime && kt(d.startTime) <= now ? at(d.startTime) : null, ends_utc: at(d.endTime) || cdEnd};
}
