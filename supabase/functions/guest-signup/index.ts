// Supabase Edge Function: guest-signup — creates a guest account (read-only access, supabase_guest.sql).
//
// Called by the "Khách" tab of the login screen (auth.js) with the anon key:
//   POST {"email": "...", "password": "...", "name": "..."}
// Any email with a valid syntax, no confirmation mail: the account is created confirmed,
// and the browser signs in with the same email + password right after.
// Supabase's "Allow new users to sign up" stays OFF; this function is the only way in for guests.
//
// Deploy: supabase functions deploy guest-signup   (keep "Verify JWT" ON: the anon key passes)
// Needs supabase_guest.sql (guest_accounts and the sign-up trigger) run first.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
// same rule as the check on guest_accounts.email
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let body: { email?: string; password?: string; name?: string };
  try { body = await req.json(); } catch { return json({ error: "Body must be JSON" }, 400); }
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const name = String(body.name ?? "").trim().slice(0, 80) || email.split("@")[0];
  if (!EMAIL_RE.test(email) || email.length > 254) return json({ error: "Email không đúng định dạng." }, 400);
  if (password.length < 8) return json({ error: "Mật khẩu cần ít nhất 8 ký tự." }, 400);
  if (password.length > 72) return json({ error: "Mật khẩu tối đa 72 ký tự." }, 400);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // team emails log in with their team account
  const { data: member, error: me } = await db.rpc("is_member_email", { e: email });
  if (me) return json({ error: "Không kiểm tra được email: " + me.message }, 500);
  if (member === true) return json({ error: "Email này thuộc team. Hãy đăng nhập ở tab Thành viên." }, 409);

  const { data: had } = await db.from("guest_accounts").select("email").eq("email", email).maybeSingle();
  if (had) return json({ error: "Email này đã có tài khoản khách. Hãy đăng nhập bằng email và mật khẩu đã đặt." }, 409);

  // listed first: the sign-up trigger (block_unknown_signup) lets in only listed emails
  const ins = await db.from("guest_accounts").insert({ email, display_name: name });
  if (ins.error) {
    const msg = /thuộc team/.test(ins.error.message) ? "Email này thuộc team. Hãy đăng nhập ở tab Thành viên." : "Không tạo được tài khoản: " + ins.error.message;
    return json({ error: msg }, 409);
  }
  const { error } = await db.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { display_name: name, guest: true },
  });
  if (error) {
    await db.from("guest_accounts").delete().eq("email", email);   // nothing half-made stays behind
    const exists = /already|registered|exists/i.test(error.message);
    return json({ error: exists ? "Email này đã có tài khoản. Hãy đăng nhập." : "Không tạo được tài khoản: " + error.message }, exists ? 409 : 500);
  }
  return json({ ok: true });
});
