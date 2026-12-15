// Supabase Edge Function: pull-inventory
//
// Loads an Excel file and writes it to the database. Four kinds of file, told apart by their sheets:
//
//  • TRACKER (one source of truth since Nov-2026): "USA_SSO_For_Sale_Incoming_tracker.xlsx" (sheets AMZ_Incoming_details,
//    Y4A_Incoming_details, Sellable INV, AMZ sellable inv details) or the earlier "For_Sales_Incoming_Tracker.xlsx"
//    (01_AMZ_incoming_details, 02_Y4A_incoming_details, 04_AMZ_sellable details, 06_/07_ Sellable INV). USA only by default. Parsed by tracker.ts and written through the SQL functions
//    (supabase_inventory_tracking.sql): inv_upload() per sheet, then inv_upload_finish(), which
//    also refreshes skus.salable_*, inventory_snapshot, incoming_weekly and asin_inventory.
//  • KEEPA export (US_Keepa_Raw_Auto.xlsx): column E = ASIN, column Z = "Buy Box: Current" → keepa_prices
//    (prices.ts, replace_keepa_prices). Tracking Target compares it with the reference RRP.
//  • KEEPA MASTER DATA (Data team, daily ~7:00, "Keepa Master Data -- USA.xlsx", header asin … buy_box_current … run_time):
//    only our ASINs (skus + team_amz 'Team Cẩm Tú') → keepa_master + keepa_master_daily (replace_keepa_master,
//    supabase_keepa_master.sql). The full market file is ~250 MB: post a filtered export (see README).
//  • OPTIMAL PRICING (Yes4All_Optimal_Pricing_SKU.xlsx, sheet "Optimal pricing"): column U = "RRP tham chiếu"
//    → price_reference (replace_price_reference).
//  • OLD inventory report: "Yes4All_US_Inventory" / "USA Inventory Y4A-AMZ.xlsx" (sheet report).
//    With header x-forecast-month: 2026-12 it is stored as the forecast baseline of that month
//    (the inventory file used to build the target; set_forecast_baseline). Without the header it is
//    loaded the old way (replace_inventory_snapshot), only to roll back.
// The format is detected from the sheet names (Keepa: first row of a sheet).
// supabase_pricing_baseline.sql creates the price / baseline tables and functions.
//
// Two ways to get the file (same as pull-hourly):
//   1. POST the .xlsx as the request body (Power Automate: SharePoint "Get file content" → HTTP).
//      Optional headers: x-file-name, x-dry-run: 1 (parse only, write nothing), x-force: 1 (load an unchanged file).
//   2. Empty body: download INVENTORY_FILE_URL.
//
// Deploy with "Verify JWT" OFF; every request must send x-pull-secret = INVENTORY_SECRET
// (falls back to PULL_SECRET of pull-hourly when INVENTORY_SECRET is not set).
// Secrets:
//   INVENTORY_SECRET     random string, own secret so the hourly sales flow keeps its PULL_SECRET
//   INVENTORY_FILE_URL   only for mode 2: SharePoint/OneDrive sharing link ("Anyone with the link",
//                        or MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET with Files.Read.All),
//                        or a Google Sheets link shared "Anyone with the link" (exported as .xlsx)
// Optional: INVENTORY_SHEET (old format, default "report");
//           INVENTORY_COUNTRIES (tracker, e.g. "USA,CAN"; default USA).
import { createClient } from "npm:@supabase/supabase-js@2";
import { makeInventoryParser } from "./inventory.ts";
import { isTracker, parseTracker } from "./tracker.ts";
import { findKeepaMasterSheet, findKeepaSheet, isPricing, parseKeepa, parseKeepaMaster, parsePricing } from "./prices.ts";
import { openWorkbook, readSheetRows } from "./xlsx.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const isXlsx = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b; // "PK" zip
const shareId = (link: string) => "u!" + btoa(link.trim()).replace(/=+$/, "").replace(/\//g, "_").replace(/\+/g, "-");

// Sharing link → direct-download candidates (no login)
function downloadUrls(link: string): string[] {
  const u = link.trim();
  const g = u.match(/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/);
  if (g) return [`https://docs.google.com/spreadsheets/d/${g[1]}/export?format=xlsx`];
  const urls: string[] = [];
  if (/1drv\.ms|onedrive\.live\.com/i.test(u)) urls.push(`https://api.onedrive.com/v1.0/shares/${shareId(u)}/root/content`);
  urls.push(u.includes("download=1") ? u : u + (u.includes("?") ? "&" : "?") + "download=1");
  return urls;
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
  const token = /docs\.google\.com/.test(link) ? null : await graphToken();
  if (token) {
    const res = await fetch(`https://graph.microsoft.com/v1.0/shares/${shareId(link)}/driveItem/content`, { headers: { Authorization: `Bearer ${token}` } });
    const b = new Uint8Array(await res.arrayBuffer());
    if (res.ok && isXlsx(b)) return b;
    throw new Error(`Graph không tải được file (${res.status}). Kiểm tra quyền Files.Read.All / link.`);
  }
  for (const url of downloadUrls(link)) {
    const res = await fetch(url, { redirect: "follow" });
    const b = new Uint8Array(await res.arrayBuffer());
    if (res.ok && isXlsx(b)) return b;
  }
  throw new Error("Link yêu cầu đăng nhập nên không tải được. Cần chia sẻ link dạng 'Anyone with the link' (chỉ xem), hoặc cấu hình MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET.");
}

function b64ToBytes(s: string): Uint8Array {
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Request body → xlsx bytes (raw bytes, bare base64, or Power Automate's {"$content": base64}); null → download.
function bodyFile(b: Uint8Array): Uint8Array | null {
  if (!b.length) return null;
  if (isXlsx(b)) return b;
  const text = new TextDecoder().decode(b).trim().replace(/^"|"$/g, "");
  if (text.startsWith("UEsDB")) {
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
  throw new Error(`Body không phải file .xlsx (bắt đầu bằng "${text.slice(0, 40)}") (${b.length} bytes).`);
}

const ALL_COLUMNS = Array.from({ length: 400 }, (_, i) => i); // header is on row 4, so read every column
const CHUNK = 2000;

Deno.serve(async (req) => {
  const secret = Deno.env.get("INVENTORY_SECRET") || Deno.env.get("PULL_SECRET");
  if (!secret || req.headers.get("x-pull-secret") !== secret) return json({ error: "Unauthorized" }, 401);
  const flag = (h: string) => ["1", "true", "yes"].includes((req.headers.get(h) ?? "").trim().toLowerCase());
  const dryRun = flag("x-dry-run");
  let force = flag("x-force");

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const fileName = req.headers.get("x-file-name")?.trim() || "";
  let source = "auto: inventory " + (fileName || "Yes4All_US_Inventory");
  const logError = async (message: string) => {
    if (!dryRun) await db.from("ingest_runs").insert({ source, status: "error", message: message.slice(0, 1000) });
  };

  try {
    const raw = new Uint8Array(await req.arrayBuffer());
    let bytes = bodyFile(raw);
    if (!bytes) {
      const link = Deno.env.get("INVENTORY_FILE_URL");
      if (!link) throw new Error("Body rỗng và chưa đặt secret INVENTORY_FILE_URL");
      try { force ||= !!JSON.parse(new TextDecoder().decode(raw))?.force; } catch { /* empty body */ }
      bytes = await download(link);
    }
    const wbo = await openWorkbook(bytes);
    const sheets = wbo.sheets.map((s) => s.name);
    const tracker = isTracker(sheets), pricing = !tracker && isPricing(sheets);
    const masterSheet = !tracker && !pricing ? await findKeepaMasterSheet(bytes, wbo) : null;
    const keepaSheet = !tracker && !pricing && !masterSheet ? await findKeepaSheet(bytes, wbo) : null;
    const forecastMonth = (req.headers.get("x-forecast-month") || "").trim().slice(0, 7);
    if (forecastMonth && !/^\d{4}-\d{2}$/.test(forecastMonth)) throw new Error("x-forecast-month phải dạng YYYY-MM (vd 2026-12)");
    if (tracker) source = "auto: tracker " + (fileName || "For_Sales_Incoming_Tracker");
    else if (pricing) source = "auto: pricing " + (fileName || "Optimal_Pricing_SKU");
    else if (masterSheet) source = "auto: keepa master " + (fileName || "Keepa Master Data -- USA");
    else if (keepaSheet) source = "auto: keepa " + (fileName || "Keepa");
    else if (forecastMonth) source = `auto: forecast baseline ${forecastMonth} ` + (fileName || "inventory");

    const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
    const hash = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
    if (!force && !dryRun) {
      const { data: last } = await db.from("ingest_runs").select("file_hash").eq("source", source).eq("status", "ok").order("ran_at", { ascending: false }).limit(1);
      if (last?.[0]?.file_hash === hash) {
        await db.from("ingest_runs").insert({ source, status: "skipped", file_hash: hash, message: "file không đổi" });
        return json({ ok: true, skipped: "file không đổi" });
      }
    }

    // ---------------- NEW format: For_Sales_Incoming_Tracker ----------------
    if (tracker) {
      const list = (Deno.env.get("INVENTORY_COUNTRIES") || "USA").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
      const { rows, warn } = await parseTracker(bytes, list.length ? new Set(list) : null);
      const counts = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length]));
      if (!rows.amz_incoming?.length && !rows.y4a_incoming?.length && !rows.inventory_sellable?.length) {
        throw new Error("File tracker không có dòng incoming / tồn kho nào. " + warn.join("; "));
      }
      if (dryRun) return json({ ok: true, dryRun: true, format: "tracker", fileHash: hash, counts, warn });
      for (const [kind, list] of Object.entries(rows)) {
        if (!list.length) continue;   // a missing sheet keeps the previous rows of that kind
        for (let i = 0; i < list.length; i += CHUNK) {
          const { error } = await db.rpc("inv_upload", { p_key: null, p_kind: kind, p_rows: list.slice(i, i + CHUNK), p_reset: i === 0 });
          if (error) throw new Error(`${kind}: ${error.message}`);
        }
      }
      const { data, error } = await db.rpc("inv_upload_finish", { p_key: null, p_file_name: fileName || null, p_uploaded_by: "auto",
        p_source: source, p_hash: hash });
      if (error) throw new Error(error.message);
      return json({ ok: true, format: "tracker", counts, warn, result: data });
    }

    // ---------------- Keepa Master Data (Data team, daily): our ASINs → keepa_master ----------------
    if (masterSheet) {
      const k = await parseKeepaMaster(bytes, wbo, masterSheet);
      if (!k.rows.length) throw new Error("File Keepa Master không có dòng ASIN nào");
      const info = { format: "keepa master", sheet: masterSheet, runTime: k.runTime, asins: k.rows.length };
      if (dryRun) return json({ ok: true, dryRun: true, fileHash: hash, ...info });
      const { data, error } = await db.rpc("replace_keepa_master", { p_rows: k.rows, p_source: source, p_hash: hash });
      if (error) throw new Error(error.message);
      return json({ ok: true, ...info, result: data });
    }
    // ---------------- Keepa export: Buy Box price per ASIN ----------------
    if (keepaSheet) {
      const k = await parseKeepa(bytes, wbo, keepaSheet);
      if (!k.rows.length) throw new Error("File Keepa không có dòng ASIN nào");
      const info = { format: "keepa", sheet: keepaSheet, refreshed: k.refreshed, asins: k.rows.length, withBuyBox: k.rows.filter((r) => r.buybox_current != null).length };
      if (dryRun) return json({ ok: true, dryRun: true, fileHash: hash, ...info });
      const { data, error } = await db.rpc("replace_keepa_prices", { p_rows: k.rows, p_source: source, p_hash: hash });
      if (error) throw new Error(error.message);
      return json({ ok: true, ...info, result: data });
    }
    // ---------------- Optimal pricing: reference RRP per SKU ----------------
    if (pricing) {
      const p = await parsePricing(bytes, wbo);
      if (!p.rows.length) throw new Error("Sheet Optimal pricing không có SKU nào");
      const info = { format: "pricing", skus: p.rows.length, withRrp: p.rows.filter((r) => r.rrp_ref != null).length };
      if (dryRun) return json({ ok: true, dryRun: true, fileHash: hash, ...info });
      const { data, error } = await db.rpc("replace_price_reference", { p_rows: p.rows, p_source: source });
      if (error) throw new Error(error.message);
      return json({ ok: true, ...info, result: data });
    }

    // ---------------- OLD format: Yes4All_US_Inventory (sheet report) ----------------
    const p = makeInventoryParser();
    const found = await readSheetRows(bytes, (first) => { p.add(first); return ALL_COLUMNS; }, (cells) => p.add(cells),
      Deno.env.get("INVENTORY_SHEET") || "report");
    if (!found) throw new Error("File không có sheet nào");
    if (found.sheet !== (Deno.env.get("INVENTORY_SHEET") || "report")) throw new Error(`Không phải file tracker (01_AMZ_incoming_details…) và không có sheet "report" (có: ${found.sheets.join(", ")})`);
    const inv = p.finish();
    if (!inv.skus.length) throw new Error("Sheet report không có dòng SKU nào");

    // Managed SKUs only (the RPC also filters); match ignoring case / invisible chars, write the stored spelling
    const { data: skus, error: skuErr } = await db.from("skus").select("sku").limit(100000);
    if (skuErr) throw new Error(skuErr.message);
    const key = (s: string) => s.replace(/[\u200b-\u200d\ufeff\s]/g, "").toUpperCase();
    const managed = new Map((skus ?? []).map((s: { sku: string }) => [key(s.sku), s.sku]));
    const canon = <T extends { sku: string }>(rows: T[]) => rows.flatMap((r) => { const s = managed.get(key(r.sku)); return s ? [{ ...r, sku: s }] : []; });
    const skuRows = canon(inv.skus), incRows = canon(inv.incoming);

    const info = { sheet: found.sheet, snapshotDate: inv.snapshotDate, y4aUpdatedAt: inv.snapshotAt, amzUpdatedAt: inv.amzAt, pageRefreshedAt: inv.pageRefresh,
      rowsIn: inv.rowsIn, skusInFile: inv.skus.length, managedSkus: skuRows.length, incomingRows: incRows.length, asinRows: inv.asins.length,
      weeks: inv.weeks.length ? `${inv.weeks[0]} → ${inv.weeks.at(-1)}` : null,
      totals: { salableY4A: skuRows.reduce((s, r) => s + r.salable_y4a, 0), salableAMZ: skuRows.reduce((s, r) => s + r.salable_amz, 0),
        incomingY4A: incRows.reduce((s, r) => s + r.qty_y4a, 0), incomingAMZ: incRows.reduce((s, r) => s + r.qty_amz, 0) } };
    if (dryRun) return json({ ok: true, dryRun: true, format: forecastMonth ? "forecast baseline" : "report", forecastMonth: forecastMonth || null, fileHash: hash, ...info });
    if (!skuRows.length) {
      await logError(`Không SKU nào trong file khớp bảng skus (${inv.skus.length} SKU trong file)`);
      return json({ ok: false, ...info }, 422);
    }

    if (forecastMonth) {   // the inventory file the month's target was built on
      const { data, error } = await db.rpc("set_forecast_baseline", { p_month: forecastMonth + "-01",
        p_skus: skuRows.map((r) => ({ sku: r.sku, salable_y4a: r.salable_y4a, salable_amz: r.salable_amz })),
        p_incoming: incRows, p_as_of: (inv.pageRefresh || inv.snapshotAt || "").replace(" ", "T") || null, p_source: source });
      if (error) throw new Error(error.message);
      return json({ ok: true, format: "forecast baseline", ...info, result: data });
    }
    const { data, error } = await db.rpc("replace_inventory_snapshot", {
      p_date: inv.snapshotDate, p_skus: skuRows, p_incoming: incRows, p_asins: inv.asins, p_source: source, p_hash: hash });
    if (error) throw new Error(error.message);
    return json({ ok: true, format: "report", ...info, result: data });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError(msg);
    return json({ ok: false, error: msg }, 500);
  }
});
