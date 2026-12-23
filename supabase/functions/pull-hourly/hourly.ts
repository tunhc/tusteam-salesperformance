// Pure parsing / aggregation of the sales exports. No Deno APIs here (tested with Node).
// Same mapping as ingest_v2.py (hourly_month_rows / hourly_hour_sql / load_daily),
// so a manual load and an automatic load produce identical rows.
//
// customer_returns (daily export only, 0 for hourly rows) lands in sales_daily.customer_returns (supabase_returns.sql).
//
// Exports, told apart by their header (matched case-insensitively,
// "Ordered GMV" = "ordered_gmv"):
//  - "Hourly_SSO_US_Data_Extraction -- hourlyUSA" (current hourly, Dec 2026 on): one row per SKU per ASIN
//    per hour (report_date + report_hour), ordered_gmv, ads_spend, total_promo_spend (= vm + vc + coupon),
//    ads_nmv / ads_unit_sold / ads_click / ads_impression, glance_views, product_line.
//  - "Daily_SSO_US_Data_Extraction -- USA" (current daily, kind "daily"): one row per SKU per ASIN per day
//    (report_date), ordered_gmv, total_ads_spend (= ads_spend_sproduct + _sdisplay + _sbrand), dsp_spend,
//    total_promo_spend, price_discount / best_deal / lightning_deal / point_promo (= vc_spend), glance_views.
// Older exports, still read for backfills:
//  - "SSO Data Extraction Hourly": one row per SKU per day (date), ordered_gmv, total_ads, total_promo
//  - "usa_amz_sso_hourly -- usa": one row per SKU per hour (date_time_local), glance_view,
//    no ordered_gmv (GMV falls back to ordered_nmv), no totals (ads/promo summed from their parts).
//    Also gives hour-level rows for sales_hourly (live race).
//  - "Yes4All_data_tusteam_<year>_daily" (kind "daily"): one row per SKU per day (Day), Ordered GMV,
//    Total ADS / Total Promo, Glance_views, Ordered_revenue, dsp/aff spend, product_line.

export type Row = Record<string, unknown>;
export type Cell = string | number | null;
export type DayRow = {
  sku: string; date: string; units: number; gmv: number; ordered_nmv: number; ads: number; promo: number;
  ads_gmv: number; ads_units: number; total_clicks: number; total_impressions: number; glance_views: number;
  ordered_revenue: number; sp_spend: number; sb_spend: number; sd_spend: number; dsp_spend: number; aff_spend: number;
  promo_deal: number; promo_coupon: number; promo_discount: number; customer_returns: number; category: string | null; source_file: string;
};
export type HourRow = { sku: string; ts: string; date: string; hour: number; units: number; gmv: number; ads: number; promo: number;
  ads_gmv: number; clicks: number; impressions: number; glance_views: number };
// Sales per ASIN per day (BTR tracking), when the export has an ASIN column (product_id / asin)
export type AsinRow = { asin: string; date: string; sku: string; units: number; gmv: number; ads: number; promo: number; glance_views: number };

const n = (v: unknown): number => {
  if (v === null || v === undefined || v === "") return 0;
  const x = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
  return Number.isFinite(x) ? x : 0;
};

// "Ordered GMV " → "ordered_gmv"
export const normKey = (k: string) => k.trim().toLowerCase().replace(/[\s-]+/g, "_");

// Excel stores times as fractions of a day and 01:00 can come back as 00:59:59.999:
// snap to the minute before taking the day or the hour.
const snapSerial = (v: number) => Math.round(v * 1440) / 1440;
const pad = (x: number) => String(x).padStart(2, "0");

// Excel serial number, Date, or "YYYY-MM-DD..." / "M/D/YYYY" text → "YYYY-MM-DD"
export function isoDate(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) {
    const d = new Date(Math.round(v.getTime() / 60000) * 60000);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(snapSerial(v)) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}

// Hour of day (0-23) from an Excel serial, Date or "… HH:MM" text; null if there is no time.
export function hourOf(v: unknown): number | null {
  if (v instanceof Date && !isNaN(v.getTime())) return new Date(Math.round(v.getTime() / 60000) * 60000).getHours();
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const t = snapSerial(v);
    return Math.floor((t - Math.floor(t)) * 24 + 1e-9);
  }
  const m = String(v ?? "").match(/[ T](\d{1,2}):\d{2}/);
  return m ? +m[1] : null;
}

const r2 = (x: number) => Math.round(x * 10000) / 10000;

// SKU match ignores case and invisible characters (some skus rows carry a zero-width space).
export const skuKey = (v: unknown) => String(v ?? "").replace(/[​-‍﻿\s]/g, "").toUpperCase();

const DATE_KEYS = ["date", "day", "order_date", "report_date"];
const TIME_KEYS = ["date_time_local", "datetime", "date_time", "report_hour"];

// Header names (normalized) the aggregator reads; other columns are not parsed.
const USED_KEYS = new Set([
  "sku", "product_id", "asin", "country", "main_category", "product_line", "ordered_units", "ordered_gmv", "ordered_revenue_gmv", "ordered_nmv",
  "ordered_revenue", "total_ads", "total_promo", "glance_views", "glance_view",
  "sb_ordered_nmv", "sd_ordered_nmv", "sp_ordered_nmv", "sb_ordered_units", "sd_ordered_units", "sp_ordered_units",
  "sb_clicks", "sd_clicks", "sp_clicks", "sb_impressions", "sd_impressions", "sp_impressions",
  "sp_spend", "sb_spend", "sd_spend", "dsp_spend", "aff_spend",
  "best_deal_spend", "lightning_deal_spend", "vm_promo_spend", "coupon_spend", "price_discount_spend",
  // Hourly_ / Daily_SSO_US_Data_Extraction
  "total_ads_spend", "ads_spend", "total_promo_spend", "ads_nmv", "ads_unit_sold", "ads_click", "ads_impression",
  "ads_spend_sproduct", "ads_spend_sdisplay", "ads_spend_sbrand", "vm_spend", "vc_spend", "point_promo_spend",
  // Daily_SSO_US_Data_Extraction only (the hourly export has no returns): units returned that day, by return date
  "customer_returns",
]);

export type Layout = {
  kind: "hourly" | "daily"; dateKey: string; timeKey: string | null; gmvKey: string; asinKey: string | null;
  adsKey: string | null; promoKey: string | null; vcSplit: boolean; hasCountry: boolean; columns: string[];
};

// Header row → layout, or a list of what is missing.
export function layoutOf(keys: string[]): Layout | { missing: string[] } {
  const has = (k: string) => keys.includes(k);
  const timeKey = TIME_KEYS.find(has) ?? null;
  const dateKey = DATE_KEYS.find(has) ?? timeKey ?? keys.find((k) => k.includes("date"));
  const gmvKey = ["ordered_gmv", "ordered_revenue_gmv", "ordered_nmv"].find(has);
  const missing = [!has("sku") && "sku", !dateKey && "date/day/date_time_local", !has("ordered_units") && "ordered_units",
    !gmvKey && "ordered_gmv/ordered_nmv"].filter((x): x is string => !!x);
  if (missing.length) return { missing };
  // daily exports: no time of day, a "day" / "report_date" column and product_line / ordered_revenue
  const kind = !timeKey && (has("day") || has("report_date")) && (has("product_line") || has("ordered_revenue")) ? "daily" : "hourly";
  const asinKey = ["asin", "product_id"].find(has) ?? null;
  return { kind, dateKey: dateKey!, timeKey, gmvKey: gmvKey!, asinKey, hasCountry: has("country"),
    adsKey: ["total_ads", "total_ads_spend", "ads_spend"].find(has) ?? null,
    promoKey: ["total_promo", "total_promo_spend"].find(has) ?? null,
    // vc_spend = price_discount + best_deal + lightning_deal + point_promo; the hourly file has only the total
    vcSplit: has("price_discount_spend") || has("best_deal_spend"), columns: keys };
}

// Column indexes worth parsing for this layout.
export const wantedColumns = (L: Layout) =>
  L.columns.map((k, i) => [i, k] as const).filter(([, k]) => USED_KEYS.has(k) || k === L.dateKey || k === L.timeKey);

// Streaming aggregator: add() each row (keys normalized), then finish().
// managed: our SKU codes; file SKUs are matched with skuKey and stored under our spelling.
// Skips are counted per reason, with the first skipped row per reason, so a 0-row load says why.
export function makeAggregator(managedSkus: Iterable<string>, sourceFile: string, L: Layout) {
  const managed = new Map<string, string>();
  for (const s of managedSkus) if (!managed.has(skuKey(s))) managed.set(skuKey(s), s);
  const days = new Map<string, DayRow>();
  const hours = new Map<string, HourRow>();
  const asins = new Map<string, AsinRow>();
  let rowsIn = 0, skipped = 0;
  const why = { notUsa: 0, noSku: 0, noDate: 0, unmanagedSku: 0 };
  const sample: Record<string, Row> = {};
  const sum = (r: Row, ...ks: string[]) => { let t = 0; for (const k of ks) t += n(r[k]); return t; };
  // first column that has a value, else the sum of the parts (never both: no double count)
  const pick = (r: Row, k: string, ...parts: string[]) => r[k] != null && r[k] !== "" ? n(r[k]) : sum(r, ...parts);
  const daily = L.kind === "daily";

  const add = (r: Row) => {
    rowsIn++;
    const raw = skuKey(r.sku);
    const sku = managed.get(raw);
    const date = isoDate(r[L.dateKey]);
    const reason = L.hasCountry && !/^(usa|us)$/i.test(String(r.country ?? "").trim()) ? "notUsa"
      : !raw ? "noSku" : !sku ? "unmanagedSku" : !date ? "noDate" : null;
    if (reason) { skipped++; why[reason]++; sample[reason] ??= r; return; }

    const units = n(r.ordered_units), gmv = n(r[L.gmvKey]);
    // combined ads_… columns (Hourly_/Daily_SSO_US) when present, else the per-type sb_/sd_/sp_… ones
    const ads = L.adsKey ? n(r[L.adsKey]) : sum(r, "sb_spend", "sd_spend", "sp_spend");
    const promo = L.promoKey ? n(r[L.promoKey])
      : sum(r, "coupon_spend", "price_discount_spend", "lightning_deal_spend", "best_deal_spend", "vm_promo_spend");
    const adsGmv = pick(r, "ads_nmv", "sb_ordered_nmv", "sd_ordered_nmv", "sp_ordered_nmv");
    const clicks = pick(r, "ads_click", "sb_clicks", "sd_clicks", "sp_clicks");
    const impressions = pick(r, "ads_impression", "sb_impressions", "sd_impressions", "sp_impressions");
    const gv = n(r.glance_views ?? r.glance_view);

    const k = sku + "|" + date;
    let a = days.get(k);
    if (!a) {
      const cat = daily ? r.product_line : r.main_category ?? r.product_line;
      a = { sku: sku!, date: date!, units: 0, gmv: 0, ordered_nmv: 0, ads: 0, promo: 0, ads_gmv: 0, ads_units: 0, total_clicks: 0,
        total_impressions: 0, glance_views: 0, ordered_revenue: 0, sp_spend: 0, sb_spend: 0, sd_spend: 0, dsp_spend: 0, aff_spend: 0,
        promo_deal: 0, promo_coupon: 0, promo_discount: 0, customer_returns: 0, category: cat ? String(cat) : null, source_file: sourceFile };
      days.set(k, a);
    }
    a.units += units; a.gmv += gmv; a.ordered_nmv += n(r.ordered_nmv); a.ads += ads; a.promo += promo;
    a.ads_gmv += adsGmv; a.ads_units += pick(r, "ads_unit_sold", "sb_ordered_units", "sd_ordered_units", "sp_ordered_units");
    a.total_clicks += clicks; a.total_impressions += impressions; a.glance_views += gv;
    a.sp_spend += pick(r, "sp_spend", "ads_spend_sproduct"); a.sb_spend += pick(r, "sb_spend", "ads_spend_sbrand");
    a.sd_spend += pick(r, "sd_spend", "ads_spend_sdisplay");
    a.promo_coupon += n(r.coupon_spend); a.customer_returns += n(r.customer_returns);
    // deals: best + lightning + point promo, or the whole vc_spend when the file does not split it
    const deals = sum(r, "best_deal_spend", "lightning_deal_spend", "point_promo_spend") + (L.vcSplit ? 0 : n(r.vc_spend));
    if (daily) { // ingest_v2.load_daily
      a.ordered_revenue += n(r.ordered_revenue); a.dsp_spend += n(r.dsp_spend); a.aff_spend += n(r.aff_spend);
      a.promo_deal += deals;
      a.promo_discount += sum(r, "price_discount_spend", "vm_promo_spend", "vm_spend");
    } else {     // ingest_v2.hourly_month_rows
      a.promo_deal += deals + sum(r, "vm_promo_spend", "vm_spend");
      a.promo_discount += n(r.price_discount_spend);
    }

    if (L.asinKey) {
      const asin = String(r[L.asinKey] ?? "").trim().toUpperCase();
      if (/^B0[0-9A-Z]{8}$/.test(asin)) {
        const ak = asin + "|" + date;
        let x = asins.get(ak);
        if (!x) { x = { asin, date: date!, sku: sku!, units: 0, gmv: 0, ads: 0, promo: 0, glance_views: 0 }; asins.set(ak, x); }
        x.units += units; x.gmv += gmv; x.ads += ads; x.promo += promo; x.glance_views += gv;
      }
    }

    if (L.timeKey) {
      const hour = hourOf(r[L.timeKey]);
      if (hour === null) return;
      const ts = `${date} ${pad(hour)}:00:00`, hk = sku + "|" + ts;
      let h = hours.get(hk);
      if (!h) { h = { sku: sku!, ts, date: date!, hour, units: 0, gmv: 0, ads: 0, promo: 0, ads_gmv: 0, clicks: 0, impressions: 0, glance_views: 0 }; hours.set(hk, h); }
      h.units += units; h.gmv += gmv; h.ads += ads; h.promo += promo; h.ads_gmv += adsGmv;
      h.clicks += clicks; h.impressions += impressions; h.glance_views += gv;
    }
  };

  const round = <T extends object>(o: T): T => {
    const x = { ...o } as Record<string, unknown>;
    for (const [k, v] of Object.entries(x)) if (typeof v === "number" && k !== "hour") x[k] = r2(v);
    return x as T;
  };
  const finish = () => ({
    out: [...days.values()].map(round),
    // hours with some activity only (impressions alone do not count), as ingest_v2.hourly_hour_sql
    hours: [...hours.values()].filter((h) => h.units || h.gmv || h.ads || h.promo || h.clicks || h.glance_views).map(round),
    // ASIN-days with some activity only
    asinDays: [...asins.values()].filter((a) => a.units || a.gmv || a.ads || a.promo || a.glance_views).map(round),
    rowsIn, skipped, why, sample,
  });
  return { add, finish };
}

// Whole-array convenience wrapper (tests, small files).
export function aggregate(rawRows: Row[], managed: Iterable<string>, sourceFile: string) {
  const rows = rawRows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [normKey(k), v])));
  const L = layoutOf(rows.length ? Object.keys(rows[0]) : []);
  if ("missing" in L) throw new Error("File thiếu cột: " + L.missing.join(", "));
  const a = makeAggregator(managed, sourceFile, L);
  for (const r of rows) a.add(r);
  return { ...a.finish(), layout: L };
}

// A daily export's newest days can carry ads, and sometimes glance views, before their sales close.
// Days without any units or GMV for any SKU are not final: drop them (and their ASIN rows) so the
// hourly file keeps them. Glance views alone do not close a day: on 2026-12-10 the export gave glance
// views and ads with 0 sales for every SKU, and loading it wiped that day's sales.
export function dropOpenDays<T extends { out: DayRow[]; asinDays: AsinRow[] }>(res: T): { res: T; openDays: string[] } {
  const sold = new Set(res.out.filter((r) => r.units || r.gmv).map((r) => r.date));
  const openDays = [...new Set(res.out.map((r) => r.date))].filter((d) => !sold.has(d)).sort();
  if (!openDays.length) return { res, openDays };
  return { res: { ...res, out: res.out.filter((r) => sold.has(r.date)), asinDays: res.asinDays.filter((r) => sold.has(r.date)) }, openDays };
}

// A daily export closes sales before traffic: its newest sold days can carry units / GMV
// with no glance views at all (every SKU 0). Those days are "GV open".
export function gvOpenDays(out: DayRow[]): string[] {
  const sold = new Set<string>(), seen = new Set<string>();
  for (const r of out) { if (r.units || r.gmv) sold.add(r.date); if (r.glance_views) seen.add(r.date); }
  return [...sold].filter((d) => !seen.has(d)).sort();
}

// Marks rows whose glance views come from the hour-level file. Keeps "daily" in source_file,
// so the hourly flow still leaves these days alone; the next daily load with glance views replaces them.
export const GV_HOURLY_TAG = " · GV tạm từ hourly";

// GV-open days: keep the daily export's sales, take glance views per SKU from the hour-level
// file (gv: "sku|date" → glance views, summed from sales_hourly). SKUs with hourly glance views
// but no row in the export that day get a row with only glance views.
export function fillGlanceViews(out: DayRow[], days: string[], gv: Map<string, number>, sourceFile: string) {
  const withGv = new Set([...gv].filter(([, g]) => g > 0).map(([k]) => k.split("|")[1]));
  const open = new Set(days.filter((d) => withGv.has(d)));
  if (!open.size) return { rows: out, days: [] as string[], skuDays: 0 };
  const have = new Set<string>();
  let skuDays = 0;
  const rows = out.map((r) => {
    if (!open.has(r.date)) return r;
    const k = r.sku + "|" + r.date;
    have.add(k);
    const g = gv.get(k) ?? 0;
    if (g) skuDays++;
    return { ...r, glance_views: r2(g), source_file: r.source_file + GV_HOURLY_TAG };
  });
  for (const [k, g] of gv) {
    const [sku, date] = k.split("|");
    if (!open.has(date) || have.has(k) || !(g > 0)) continue;
    skuDays++;
    rows.push({ sku, date, units: 0, gmv: 0, ordered_nmv: 0, ads: 0, promo: 0, ads_gmv: 0, ads_units: 0, total_clicks: 0,
      total_impressions: 0, glance_views: r2(g), ordered_revenue: 0, sp_spend: 0, sb_spend: 0, sd_spend: 0, dsp_spend: 0, aff_spend: 0,
      promo_deal: 0, promo_coupon: 0, promo_discount: 0, customer_returns: 0, category: null, source_file: sourceFile + GV_HOURLY_TAG });
  }
  return { rows, days: [...open].sort(), skuDays };
}

// Totals per day, for the response and the log.
export function perDay(out: DayRow[]) {
  const m = new Map<string, { date: string; skus: number; units: number; gmv: number; ads: number; promo: number; glance_views: number }>();
  for (const r of out) {
    const d = m.get(r.date) ?? { date: r.date, skus: 0, units: 0, gmv: 0, ads: 0, promo: 0, glance_views: 0 };
    d.skus++; d.units += r.units; d.gmv += r.gmv; d.ads += r.ads; d.promo += r.promo; d.glance_views += r.glance_views;
    m.set(r.date, d);
  }
  const c = (x: number) => Math.round(x * 100) / 100;
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ ...d, units: Math.round(d.units), gmv: c(d.gmv), ads: c(d.ads), promo: c(d.promo), glance_views: Math.round(d.glance_views) }));
}

// SharePoint / OneDrive share link → direct-download candidates (no login)
export function downloadUrls(link: string): string[] {
  const u = link.trim();
  const urls: string[] = [];
  if (/1drv\.ms|onedrive\.live\.com/i.test(u)) {
    const b64 = btoa(u).replace(/=+$/, "").replace(/\//g, "_").replace(/\+/g, "-");
    urls.push(`https://api.onedrive.com/v1.0/shares/u!${b64}/root/content`);
  }
  urls.push(u.includes("download=1") ? u : u + (u.includes("?") ? "&" : "?") + "download=1");
  return urls;
}

// Graph share id for a sharing link
export function graphShareId(link: string): string {
  return "u!" + btoa(link.trim()).replace(/=+$/, "").replace(/\//g, "_").replace(/\+/g, "-");
}
