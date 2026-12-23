import { AMAZON_SELLER, amazonDeal, dailyOf, dayRange, dealState, last, mainSub, productSnapshot, ptDay, seriesOf } from './keepa_parse.mjs';

const dayShift = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const dailyFields = [
  ['buybox', 'buybox', 'last'], ['buybox_low', 'buybox', 'lo'], ['buybox_high', 'buybox', 'hi'],
  ['amazon', 'amazon', 'last'], ['new', 'new', 'last'], ['new_low', 'new', 'lo'],
  ['list_price', 'list_price', 'last'], ['lightning_deal_low', 'lightning_deal', 'lo'],
  ['coupon_pct', 'coupon_pct', 'last'], ['coupon_usd', 'coupon_usd', 'last'],
  ['bsr', 'bsr', 'last'], ['bsr_best', 'bsr', 'lo'], ['monthly_sold', 'monthly_sold', 'last'],
  ['rating', 'rating', 'last'], ['reviews', 'reviews', 'last'], ['offers_new', 'offers_new', 'last'],
];

function cleanSnapshot(snapshot, series, mode) {
  for (const field of Object.keys(snapshot)) {
    const missingRank = ['main_sub_category_id', 'main_sub_category', 'main_sub_rank'].includes(field) && !snapshot[field];
    const missingDate = ['listed_since', 'tracking_since', 'keepa_last_update', 'last_price_change'].includes(field) && !snapshot[field];
    if ((field.startsWith('buybox') && mode !== 'buybox') || missingRank || missingDate ||
        (['rating', 'reviews'].includes(field) && !series.has(field)) ||
        (field === 'monthly_sold' && !(snapshot[field] >= 0 && snapshot[field] != null)) ||
        (dailyFields.some(([column, metric]) => column === field && !series.has(metric)) && snapshot[field] == null) ||
        (field === 'root_category' && typeof snapshot[field] !== 'string')) {
      delete snapshot[field];
    }
  }
}

export function keepaRows(p, mode, now, trackDeals) {
  const fetchedAt = new Date(now).toISOString();
  const stamp = { asin:p.asin, fetched_at:fetchedAt, no_listing:!p.title };
  if (mode !== 'price') stamp.last_daily_fetch = fetchedAt;
  if (!p.title) return { product:stamp, daily:[], deals:[] };

  const series = seriesOf(p), sub = mainSub(series, now);
  const cats = Object.fromEntries((p.categoryTree || []).filter(c => c?.catId && c.name).map(c => [c.catId, c.name]));
  const snapshot = productSnapshot(p, series, cats, sub, fetchedAt);
  cleanSnapshot(snapshot, series, mode);
  const subRanks = Object.fromEntries([...series].filter(([metric, values]) => metric.startsWith('sub_rank:') && last(values) != null)
    .map(([metric, values]) => [metric.slice(9), last(values)]));
  if (Object.keys(subRanks).length) snapshot.sub_ranks = subRanks;
  const product = {...snapshot, ...stamp};

  const first = Math.min(...['buybox', 'new', 'amazon', 'bsr'].map(metric => series.get(metric)?.[0]?.t ?? Infinity));
  if (!Number.isFinite(first)) return { product, daily:[], deals:[] };
  const today = ptDay(now), from = dayShift(today, -34);
  const days = dayRange([ptDay(first), dayShift(from, -30)].sort()[1], today);
  const histories = Object.fromEntries([...series].map(([metric, values]) => [metric, dailyOf(values, days)]));
  const daily = [];
  for (let i = 0; i < days.length; i++) {
    if (days[i] < from) continue;
    const row = { asin:p.asin, day:days[i] };
    for (const [column, metric, part] of dailyFields) {
      if (!histories[metric] || (metric === 'buybox' && mode !== 'buybox')) continue;
      const value = histories[metric][i][part];
      row[column] = column === 'offers_new' && value > 32767 ? null : value;
    }
    if (sub) {
      row.sub_rank = histories[sub][i].last;
      row.sub_rank_best = histories[sub][i].lo;
    }
    if (mode === 'buybox' && histories.buybox_seller) {
      const seller = histories.buybox_seller[i].last;
      row.buybox_is_amazon = seller ? seller === AMAZON_SELLER : null;
    }
    daily.push(row);
  }
  for (const price of ['new', 'buybox']) histories[price] ??= dailyOf(null, days);
  if (!trackDeals) return { product, daily, deals:[] };
  // dealScope: the deals from `from` on are recomputed here, so market_keepa_apply drops the rows of that window
  // this fetch does not produce, and closes (or carries on) the deals that began earlier and are still open
  const state = dealState(series, days, histories, from, now);
  // amazonDeal: what Keepa shows running now (null = none), so market_keepa_apply opens, goes on with or closes the
  // ASIN's amazon_deal row; ref / price give its depth against the same 30-day median as a price drop
  const deal = amazonDeal(p, now);
  return { product, daily, deals:state.episodes.map(deal => ({asin:p.asin, ...deal})),
    dealScope:{asin:p.asin, from:from + ' 00:00', carry:state.carry},
    amazonDeal:{asin:p.asin, at:fetchedAt, deal: deal && {...deal, ref_price:state.live.ref, price:state.live.price}} };
}
