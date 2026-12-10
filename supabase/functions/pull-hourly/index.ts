// Supabase Edge Function: pull-hourly
//
// Loads a sales export (Excel), aggregates it per SKU per day (and per hour when
// the export has a time of day) and replaces exactly the days present in the file:
//   sales_daily  via replace_sales_days (one transaction, other days untouched)
//   sales_hourly via replace_sales_hours (live race on the Tracking tab)
//   sales_asin_daily via replace_sales_asin_days (BTR tab), when the export has an ASIN column;
//   skipped with a note if supabase_btr.sql has not been run yet
// Exports understood (see hourly.ts): current "Hourly_SSO_US_Data_Extraction -- hourlyUSA"
// (hourly, Power Automate every hour) and "Daily_SSO_US_Data_Extraction -- USA" (daily);
// older "SSO Data Extraction Hourly", "usa_amz_sso_hourly -- usa" and
// "Yes4All_data_tusteam_<year>_daily" are still read.
//
// Hour-level exports (hourlyUSA, usa_amz_sso_hourly) carry a rolling ~6 days, 70+ MB of XML,
// which is more than the ~2 s of CPU an Edge Function gets. Only the newest
// KEEP_DAYS days (default 2: today + yesterday) are parsed; the file is sorted
// newest first, so reading stops at the first older row. Header x-days: N overrides,
// x-days: 0 reads every day (backfill; may hit the CPU limit on big files).
//
// Data the hourly flow never overwrites:
//   - days before data_locks.lock_before (final monthly data; the lock trigger also skips them)
//   - days already loaded from a daily export (source_file containing "daily"): the
//     daily file is the final number with glance views / ordered revenue / DSP.
// A daily export's newest days can carry ads only (sales not closed yet: no units, GMV or
// glance views for the whole day). Those days are left out, so the hourly file keeps them.
// Its sold days can also come before their traffic (units / GMV, but no glance view for any
// SKU): those days keep the daily sales and take glance views per SKU from sales_hourly,
// with source_file tagged "GV tạm từ hourly", until a later daily export fills them.
//   - from an hour-level export WITHOUT an ordered_gmv column (usa_amz_sso_hourly, GMV falls
//     back to NMV): past days (before the file's newest day) already loaded from
//     "SSO Data Extraction" (the closing file, which has the real Ordered GMV).
//
// Two ways to get the file:
//   1. POST the .xlsx as the request body (Power Automate: SharePoint "Get file content"
//      → HTTP, Body = body('Get_file_content_using_path')?['$content']). Optional headers:
//        x-file-name   name stored in sales_daily.source_file (and the ingest_runs log)
//        x-dry-run: 1  parse and return per-day totals, write nothing
//        x-force: 1    load even if the file is unchanged since its last load
//        x-days: N     hour-level files: newest N days only (default 2, 0 = all)
//   2. Empty body: download HOURLY_FILE_URL (pg_cron, see supabase_auto_ingest.sql).
//
// Deploy with "Verify JWT" OFF; every request must send x-pull-secret = PULL_SECRET.
// Secrets:
//   PULL_SECRET       random string, required
//   HOURLY_FILE_URL   only for mode 2: the Excel sharing link. Either shared as
//   "Anyone with the link", or set MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET
//   of an Azure app with Microsoft Graph application permission Files.Read.All.
// Optional: HOURLY_SHEET (default: the first sheet with a "sku" column), HOURLY_KEEP_DAYS (default 2).
// The workbook is read with the streaming reader in xlsx.ts (SheetJS ran out of memory).
import { createClient } from "npm:@supabase/supabase-js@2";
import { downloadUrls, dropOpenDays, fillGlanceViews, graphShareId, gvOpenDays, isoDate, layoutOf, type Layout, makeAggregator, normKey, perDay, type Row, wantedColumns } from "./hourly.ts";
import { type Cell, type Gate, readSheetRows } from "./xlsx.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const isXlsx = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b; // "PK" zip

const addDays = (iso: string, d: number) => new Date(Date.parse(iso + "T00:00:00Z") + d * 86400000).toISOString().slice(0, 10);

// Row gate for hour-level exports: keep the newest `keep` days. Stops at the first older
// row while the file has been newest-first so far, otherwise only skips.
export function recentDaysGate(col: number, keep: number) {
  let max: string | null = null, cutoff = "", desc = true, prev: string | null = null;
  const gate: Gate = {
    col,
    test: (c: Cell) => {
      const d = isoDate(c);
      if (!d) return "keep"; // the aggregator counts it as noDate
      if (prev !== null && d > prev) desc = false;
      prev = d;
      if (max === null || d > max) { max = d; cutoff = addDays(d, -(keep - 1)); }
      if (d >= cutoff) return "keep";
      return desc ? "stop" : "skip";
    },
  };
  return { gate, newest: () => max, cutoff: () => cutoff };
}

async function graphToken(): Promise<string | null> {
  const tenant = Deno.env.get("MS_TENANT_ID"), id = Deno.env.get("MS_CLIENT_ID"), secret = Deno.env.get("MS_CLIENT_SECRET");
  if (!tenant || !id || !secret) return null;
  const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
  });
  if (!res.ok) throw new Error(`Microsoft login lỗi ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).access_token;
}

async function download(link: string): Promise<Uint8Array> {
  const token = await graphToken();
  if (token) {
    const res = await fetch(`https://graph.microsoft.com/v1.0/shares/${graphShareId(link)}/driveItem/content`, { headers: { Authorization: `Bearer ${token}` } });
    const b = new Uint8Array(await res.arrayBuffer());
    if (res.ok && isXlsx(b)) return b;
    throw new Error(`Graph không tải được file (${res.status}). Kiểm tra quyền Files.Read.All / link.`);
  }
  for (const url of downloadUrls(link)) {
    const res = await fetch(url, { redirect: "follow" });
    const b = new Uint8Array(await res.arrayBuffer());
    if (res.ok && isXlsx(b)) return b;
  }
  throw new Error("Link yêu cầu đăng nhập Microsoft nên không tải được. Cần chia sẻ link dạng 'Anyone with the link' (chỉ xem), hoặc cấu hình MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET.");
}

function b64ToBytes(s: string): Uint8Array {
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Request body → xlsx bytes. Accepts raw bytes, bare base64 text, or the
// {"$content": base64} JSON Power Automate sends when the file content is wrapped in an object.
// Empty body or other JSON (pg_cron's {"force": …}) → null: download instead.
function bodyFile(b: Uint8Array): Uint8Array | null {
  if (!b.length) return null;
  if (isXlsx(b)) return b;
  const text = new TextDecoder().decode(b).trim().replace(/^"|"$/g, "");
  if (text.startsWith("UEsDB")) { // bare base64 of the xlsx: body('…')?['$content']
    const bytes = b64ToBytes(text);
    if (isXlsx(bytes)) return bytes;
  }
  let j: unknown;
  try { j = JSON.parse(text); } catch { j = undefined; }
  if (j && typeof j === "object") {
    const o = j as { $content?: unknown; body?: { $content?: unknown } };
    const c = o.$content ?? o.body?.$content;
    if (typeof c !== "string") return null;
    const bytes = b64ToBytes(c);
    if (isXlsx(bytes)) return bytes;
  }
  throw new Error(`Body không phải file .xlsx (bắt đầu bằng "${text.slice(0, 40)}") (${b.length} bytes). Ở action HTTP, Body phải là File Content của bước Get file content.`);
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("PULL_SECRET");
  if (!secret || req.headers.get("x-pull-secret") !== secret) return json({ error: "Unauthorized" }, 401);
  const flag = (h: string) => ["1", "true", "yes"].includes((req.headers.get(h) ?? "").trim().toLowerCase());
  const dryRun = flag("x-dry-run");
  let force = flag("x-force");
  const daysHeader = (req.headers.get("x-days") ?? Deno.env.get("HOURLY_KEEP_DAYS") ?? "").trim();
  const keepDays = /^\d+$/.test(daysHeader) ? +daysHeader : 2;

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const fileName = req.headers.get("x-file-name")?.trim();
  const source = "auto: " + (fileName || Deno.env.get("HOURLY_SOURCE_NAME") || "Hourly_SSO_US_Data_Extraction -- hourlyUSA.xlsx");
  const logError = async (message: string) => {
    if (!dryRun) await db.from("ingest_runs").insert({ source, status: "error", message: message.slice(0, 1000) });
  };

  try {
    const raw = new Uint8Array(await req.arrayBuffer());
    let bytes = bodyFile(raw);
    if (!bytes) {
      const link = Deno.env.get("HOURLY_FILE_URL");
      if (!link) throw new Error("Body rỗng: request không kèm file. Ở action HTTP, Body = biểu thức body('Get_file_content_using_path')?['$content']");
      try { force ||= !!JSON.parse(new TextDecoder().decode(raw))?.force; } catch { /* empty body */ }
      bytes = await download(link);
    }
    const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
    const hash = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
    if (!force && !dryRun) {
      const { data: last } = await db.from("ingest_runs").select("file_hash").eq("source", source).eq("status", "ok").order("ran_at", { ascending: false }).limit(1);
      if (last?.[0]?.file_hash === hash) {
        await db.from("ingest_runs").insert({ source, status: "skipped", file_hash: hash, message: "file không đổi" });
        return json({ ok: true, skipped: "file không đổi" });
      }
    }

    const [{ data: skus, error: skuErr }, { data: lock }] = await Promise.all([
      db.from("skus").select("sku"),
      db.from("data_locks").select("lock_before").eq("table_name", "sales_daily").maybeSingle(),
    ]);
    if (skuErr) throw new Error(skuErr.message);
    const managed = (skus ?? []).map((s: { sku: string }) => s.sku);
    const lockBefore: string = lock?.lock_before ?? "0000-01-01";

    // Stream the sheet: only the columns the aggregator reads are parsed.
    let agg: ReturnType<typeof makeAggregator> | null = null, L: Layout | null = null, cols: (readonly [number, string])[] = [];
    let recent: ReturnType<typeof recentDaysGate> | null = null;
    const found = await readSheetRows(bytes, (header) => {
      const keys = header.map(normKey);
      if (!keys.includes("sku")) return false;
      const lay = layoutOf(keys);
      if ("missing" in lay) throw new Error(`File thiếu cột: ${lay.missing.join(", ")} (có: ${keys.join(", ")})`);
      L = lay;
      cols = wantedColumns(lay);
      agg = makeAggregator(managed, source, lay);
      if (lay.timeKey && keepDays > 0) {
        recent = recentDaysGate(keys.indexOf(lay.timeKey), keepDays);
        return { cols: cols.map(([i]) => i), gate: recent.gate };
      }
      return cols.map(([i]) => i);
    }, (cells) => {
      const r: Row = {};
      for (const [i, k] of cols) r[k] = cells[i] ?? null;
      agg!.add(r);
    }, Deno.env.get("HOURLY_SHEET") || undefined);
    if (!found || !agg || !L) throw new Error("Không tìm thấy sheet nào có cột sku");
    const layout = L as Layout;
    // daily export: days without any sales yet (ads only) are not final, leave them to the hourly file
    const finished = (agg as ReturnType<typeof makeAggregator>).finish();
    const { res, openDays } = layout.kind === "daily" ? dropOpenDays(finished) : { res: finished, openDays: [] as string[] };
    const gateInfo = recent ? { keepDays, fromDate: (recent as ReturnType<typeof recentDaysGate>).cutoff(),
      olderRowsSkipped: found.rowsSkipped, stoppedEarly: found.stoppedEarly } : null;

    // Days this run must not touch: locked history, days the daily export already gave,
    // and (hour-level files) past days already closed by the SSO Data Extraction file.
    let out = res.out.filter((r) => r.date >= lockBefore);
    const lockedDays = [...new Set(res.out.filter((r) => r.date < lockBefore).map((r) => r.date))].sort();
    let dailyDays: string[] = [];
    if (layout.kind === "hourly" && out.length) {
      const fileDays = [...new Set(out.map((r) => r.date))].sort();
      const newest = fileDays.at(-1)!;
      const nmvOnly = !!layout.timeKey && layout.gmvKey === "ordered_nmv";
      const filter = nmvOnly ? "source_file.ilike.%daily%,source_file.ilike.%SSO Data Extraction%" : "source_file.ilike.%daily%";
      const { data: kept, error } = await db.from("sales_daily").select("date, source_file").in("date", fileDays).or(filter).limit(10000);
      if (error) throw new Error(error.message);
      dailyDays = [...new Set((kept ?? [])
        .filter((k: { date: string; source_file: string | null }) => /daily/i.test(k.source_file ?? "") || k.date < newest)
        .map((k: { date: string }) => k.date))].sort();
      out = out.filter((r) => !dailyDays.includes(r.date));
    }
    // daily export: sold days without any glance view yet keep the export's sales and take
    // glance views from sales_hourly (the hour-level file), until the export fills them.
    let gvFromHourly: { days: string[]; skuDays: number; noHourlyGv: string[] } | null = null;
    const gvDays = layout.kind === "daily" ? gvOpenDays(out) : [];
    if (gvDays.length) {
      const gv = new Map<string, number>();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db.from("sales_hourly").select("sku, date, glance_views")
          .in("date", gvDays).gt("glance_views", 0).order("ts").order("sku").range(from, from + 999);
        if (error) throw new Error("sales_hourly: " + error.message);
        for (const h of (data ?? []) as { sku: string; date: string; glance_views: number }[]) {
          const k = h.sku + "|" + h.date;
          gv.set(k, (gv.get(k) ?? 0) + Number(h.glance_views));
        }
        if (!data || data.length < 1000) break;
      }
      const f = fillGlanceViews(out, gvDays, gv, source);
      out = f.rows;
      // days the hourly file has no glance views for either stay at 0 (the chart leaves them blank)
      gvFromHourly = { days: f.days, skuDays: f.skuDays, noHourlyGv: gvDays.filter((d) => !f.days.includes(d)) };
    }
    const info = { sheet: found.sheet, kind: layout.kind, dateColumn: layout.dateKey, gmvColumn: layout.gmvKey,
      rowsIn: res.rowsIn, skipped: res.skipped, skippedWhy: res.why, recentOnly: gateInfo,
      keptLockedDays: lockedDays.length ? `${lockedDays[0]} → ${lockedDays.at(-1)}` : null,
      keptDailyDays: dailyDays, openDaysSkipped: openDays, gvFromHourly, skuDays: out.length, hourRows: res.hours.length, asinDayRows: res.asinDays.length, days: perDay(out) };
    if (dryRun) return json({ ok: true, dryRun: true, fileHash: hash, columns: layout.columns, sampleSkipped: res.sample, ...info });
    if (!res.out.length) {
      const w = res.why;
      await logError(`Không có dòng nào nạp được (${res.rowsIn} dòng; ngoài USA ${w.notUsa}, thiếu sku ${w.noSku}, SKU không quản lý ${w.unmanagedSku}, không đọc được ngày ${w.noDate}). ` +
        `Cột ngày: ${layout.dateKey}. Dòng mẫu: ${JSON.stringify(res.sample)}. Cột: ${layout.columns.join(", ")}`);
      return json({ ok: false, columns: layout.columns, sampleSkipped: res.sample, ...info }, 422);
    }

    // hour-level rows first: the live race reads them even when the daily rows are kept
    let hourRows: number | string = 0;
    if (res.hours.length) {
      const h = await db.rpc("replace_sales_hours", { p_rows: res.hours, p_source: source });
      if (h.error) throw new Error("sales_hourly: " + h.error.message);
      hourRows = h.data as number;
    }
    // ASIN-days (BTR tab): never blocks the sales load
    let asinRows: number | string = 0;
    if (res.asinDays.length) {
      const a = await db.rpc("replace_sales_asin_days", { p_rows: res.asinDays, p_source: source });
      asinRows = a.error ? "chưa ghi (" + a.error.message.slice(0, 120) + ")" : a.data as number;
    }
    if (!out.length) {
      await db.from("ingest_runs").insert({ source, status: "ok", file_hash: hash, rows_in: 0, rows_loaded: 0,
        message: `sales_hourly ${hourRows} dòng; sales_asin_daily ${asinRows}; sales_daily giữ nguyên (ngày đã có từ file daily / đã khóa)` });
      return json({ ok: true, ...info, hourRows, asinRows });
    }
    const { data, error } = await db.rpc("replace_sales_days", { p_rows: out, p_source: source, p_hash: hash });
    if (error) throw new Error(error.message);
    return json({ ok: true, ...info, hourRows, asinRows, ...data });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError(msg);
    return json({ ok: false, error: msg }, 500);
  }
});
