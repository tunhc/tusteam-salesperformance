// Supabase Edge Function: amazon-news-scan
//
// Fills "Bản tin update của Amazon" on the portal home (amazon_news, supabase_home.sql).
// Claude searches the web for what changed on Amazon US (fees, policies, promotions, ads, listing,
// FBA / inventory, Vendor Central) since the last scan, writes each item in Vietnamese, labels it
// (category, tags, impact) and the new items are stored in amazon_news with source 'ai'.
// Items already stored (same url) are skipped. Each run is logged in amazon_news_scans; when nothing
// is new, the home keeps showing the latest news and says when the last scan ran.
//
// Runs: every morning from pg_cron (supabase_home.sql), and from the "Quét ngay" button on the home
// (manager / leader only). Deploy with "Verify JWT" OFF: a request must send x-pull-secret = the
// Vault secret news_scan_secret (pg_cron; checked by news_scan_key_ok()), or the bearer token of a
// logged-in manager / leader (the home button).
// Secrets: ANTHROPIC_API_KEY (same as ai-chat), optional ANTHROPIC_WORKSPACE_ID.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-pull-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

export const CATEGORIES = ["Phí & thanh toán", "Chính sách", "Promotion & Deals", "Quảng cáo", "Listing & nội dung",
  "FBA & tồn kho", "Vendor Central (1P)", "Sự kiện & mùa vụ", "Công cụ & báo cáo", "Khác"];
const IMPACT = ["Cao", "Trung bình", "Thấp"];

const SYSTEM = `Bạn là chuyên viên theo dõi thị trường Amazon US cho một team bán hàng thể thao / fitness (tạ, kettlebell, balance board, phụ kiện cable…) của Yes4All, bán cả 1P (Vendor Central: DI, DS, WH) và 3P (Seller Central: FBA, FBM).
Nhiệm vụ: dùng web_search tìm các cập nhật CHÍNH THỨC hoặc tin đáng tin cậy về Amazon US trong khoảng thời gian được giao: thay đổi phí (referral, FBA, storage, promotion fees), chính sách (pricing, reference price, listing, review, IP), Promotion & Deals (Lightning / Best Deal, Coupon, Prime Day, PBDD, BFCM, lịch submit), Amazon Ads (SP, SB, SD, DSP, báo cáo, tính năng mới), listing / A+ / Brand Store, FBA & inventory (capacity, inbound, low-inventory fee), Vendor Central (chargeback, Co-op, PO, Born to Run), sự kiện mùa vụ.
Ưu tiên nguồn: sellercentral.amazon.com (news / forums announcements), vendorcentral.amazon.com, advertising.amazon.com, aboutamazon.com, sell.amazon.com, rồi các trang tin ecommerce uy tín (Marketplace Pulse, Modern Retail, Digital Commerce 360, các agency lớn). Không lấy tin đồn, bài quảng cáo dịch vụ, hay tin không có ngày.
Chỉ đưa tin có ngày đăng nằm trong khoảng được giao và chưa có trong danh sách "đã lưu". Gộp các bài cùng một sự kiện thành một tin. Tối đa 8 tin, sắp theo mức ảnh hưởng tới team.
Mỗi tin viết bằng tiếng Việt, ngắn gọn, nói rõ cái gì thay đổi, từ khi nào, và team cần làm gì / ảnh hưởng ra sao.
Kết thúc bằng DUY NHẤT một khối JSON (không có chữ nào sau nó), dạng:
{"items":[{"title":"…(≤120 ký tự)","summary":"…(2–4 câu, ≤600 ký tự)","url":"https://… (link bài gốc)","source_name":"Seller Central News","category":"một trong: ${CATEGORIES.join(" | ")}","tags":["2–4 nhãn ngắn, vd: FBA fee, 3P, Q1-2027"],"impact":"Cao | Trung bình | Thấp","published_on":"YYYY-MM-DD"}]}
Không có tin mới thì trả {"items":[]}.`;

type Item = { title: string; summary: string; url: string; source_name?: string; category?: string; tags?: string[]; impact?: string; published_on?: string };

const vnToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

// The JSON block at the end of the answer (the text may be split by citations).
function parseItems(text: string): Item[] {
  const t = text.replace(/```json|```/g, "");
  const a = t.lastIndexOf('{"items"'), start = a >= 0 ? a : t.indexOf("{"), end = t.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Không đọc được JSON trong câu trả lời: " + text.slice(-300));
  const o = JSON.parse(t.slice(start, end + 1));
  return Array.isArray(o.items) ? o.items : [];
}

function clean(it: Item, since: string, today: string) {
  const s = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const url = s(it.url, 1000);
  const title = s(it.title, 200), summary = s(it.summary, 1200);
  if (!title || !/^https?:\/\/\S+$/i.test(url)) return null;
  let day = s(it.published_on, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) day = today;
  if (day < addDays(since, -3)) return null;   // older than the window (a little slack for time zones)
  return {
    title, summary: summary || null, url, source: "ai", source_name: s(it.source_name, 80) || null,
    category: CATEGORIES.includes(s(it.category, 40)) ? s(it.category, 40) : "Khác",
    tags: (Array.isArray(it.tags) ? it.tags : []).map((x) => s(x, 30)).filter(Boolean).slice(0, 5),
    impact: IMPACT.includes(s(it.impact, 12)) ? s(it.impact, 12) : null,
    published_on: day, created_by: "AI",
  };
}

async function scan(db: ReturnType<typeof createClient>, runId: number) {
  const finish = (patch: Record<string, unknown>) => db.from("amazon_news_scans").update({ finished_at: new Date().toISOString(), ...patch }).eq("id", runId);
  try {
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY chưa được cấu hình trong Edge Function secrets.");
    const workspace = Deno.env.get("ANTHROPIC_WORKSPACE_ID");
    const client = new Anthropic({ apiKey, defaultHeaders: workspace ? { "anthropic-workspace-id": workspace } : undefined });

    // window: from the day before the last successful scan (first run: 14 days), at most 14 days back
    const today = vnToday();
    const { data: last } = await db.from("amazon_news_scans").select("ran_at").eq("status", "ok").order("ran_at", { ascending: false }).limit(1);
    let since = last?.[0] ? addDays(String(last[0].ran_at).slice(0, 10), -1) : addDays(today, -14);
    if (since < addDays(today, -14)) since = addDays(today, -14);
    const { data: known } = await db.from("amazon_news").select("title, url, published_on").gte("published_on", addDays(today, -60)).order("published_on", { ascending: false }).limit(60);
    const knownList = (known || []).map((n) => `- ${n.published_on} · ${n.title}${n.url ? " · " + n.url : ""}`).join("\n") || "(chưa có)";

    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content:
      `Hôm nay ${today} (giờ Việt Nam). Tìm cập nhật Amazon US đăng từ ${since} tới hôm nay.\n\nĐã lưu (bỏ qua các tin này):\n${knownList}` }];
    let container: string | undefined, response: Anthropic.Beta.BetaMessage | undefined, searches = 0;
    for (let i = 0; i < 5; i++) {   // web search can pause a long turn: resume it with the same container
      response = await client.beta.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: SYSTEM,
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 10, user_location: { type: "approximate", country: "US" } }],
        messages,
        ...(container ? { container } : {}),
      } as Anthropic.Beta.MessageCreateParamsNonStreaming);
      if (response.container?.id) container = response.container.id;
      searches += (response.usage?.server_tool_use?.web_search_requests ?? 0);
      if (response.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: response.content });
    }
    if (!response) throw new Error("Không có phản hồi từ AI");
    if (response.stop_reason === "refusal") throw new Error("AI từ chối yêu cầu quét tin");
    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    const items = parseItems(text);
    const rows = items.map((it) => clean(it, since, today)).filter((r): r is NonNullable<typeof r> => !!r);
    let added = 0;
    if (rows.length) {
      const { data, error } = await db.from("amazon_news").upsert(rows, { onConflict: "url", ignoreDuplicates: true }).select("id");
      if (error) throw new Error(error.message);
      added = data?.length ?? 0;
    }
    await finish({ status: "ok", since, found: items.length, added, searches, model: response.model,
      message: added ? `${added} tin mới` : "Không có tin mới" });
  } catch (e) {
    await finish({ status: "error", message: (e instanceof Error ? e.message : String(e)).slice(0, 1000) });
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // who may run it: pg_cron (secret) or a logged-in manager / leader
  let trigger = "";
  const sent = req.headers.get("x-pull-secret");
  if (sent) {   // pg_cron: the key kept in Vault (news_scan_secret), checked in the database
    const { data: ok } = await db.rpc("news_scan_key_ok", { p_key: sent });
    if (ok === true) trigger = "auto";
  } else {
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (token) {
      const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${token}` } } });
      const { data: lead } = await user.rpc("is_lead");
      const { data: u } = await user.auth.getUser(token);
      if (lead === true) trigger = "manual: " + (u?.user?.email ?? "");
    }
  }
  if (!trigger) return json({ error: "Chỉ quản lý / leader được chạy quét tin." }, 401);

  // one scan at a time; a manual click right after a scan is not needed
  const { data: recent } = await db.from("amazon_news_scans").select("id, status, ran_at").order("ran_at", { ascending: false }).limit(1);
  const r = recent?.[0], age = r ? Date.now() - Date.parse(r.ran_at) : Infinity;
  if (r && r.status === "running" && age < 10 * 60000) return json({ ok: true, running: true, id: r.id, message: "Đang quét, đợi vài phút." }, 202);
  if (r && trigger !== "auto" && r.status === "ok" && age < 15 * 60000) return json({ ok: true, skipped: true, message: "Vừa quét xong, thử lại sau 15 phút." });

  const { data: run, error } = await db.from("amazon_news_scans").insert({ status: "running", trigger }).select("id").single();
  if (error) return json({ error: error.message }, 500);
  // the search takes 1–3 minutes: answer now, keep working in the background
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil ? (globalThis as any).EdgeRuntime.waitUntil(scan(db, run.id)) : await scan(db, run.id);
  return json({ ok: true, started: true, id: run.id }, 202);
});
