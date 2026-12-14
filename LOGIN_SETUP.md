# Đăng nhập bằng tài khoản Microsoft 365 công ty

Sau khi làm xong các bước dưới đây:

- Mở dashboard sẽ thấy màn hình **"Đăng nhập bằng tài khoản Microsoft công ty"**. Chỉ email thuộc domain trong `allowed_email_domains` mới vào được.
- **Database khóa luôn.** Anon key trong `index.html` không đọc được gì nữa, nên kể cả người gọi thẳng API Supabase cũng không lấy được số liệu.
- Hộp chat AI và nút "Hỏi AI" chỉ chạy khi đã đăng nhập.
- Dashboard biết ai đang dùng: tên hiện ở header, hộp chat tự điền tên. Bảng `team_members` dùng để phân quyền sau này.

Những thứ **không** bị ảnh hưởng: `ingest.py` / `ingest_v2.py` (dùng service role), pg_cron, các Edge Function `pull-hourly`, `pull-inventory`, `ingest-sales` (dùng secret riêng), Power Automate.

| File | Vai trò |
|---|---|
| `auth.js` | Màn hình đăng nhập và kiểm tra domain phía trình duyệt; `index.html` gọi `ttRequireLogin(sb)` trước khi tải dữ liệu |
| `supabase_auth.sql` | PART A: domain được phép, trigger chặn tài khoản ngoài công ty, bảng `team_members`. PART B: khóa RLS và thu hồi quyền của anon |
| `supabase/functions/ai-chat`, `ai-recommend` | Từ chối request khi chưa đăng nhập, bật bằng secret `REQUIRE_LOGIN=true` |

Làm **đúng thứ tự** để site đang chạy không bị gián đoạn.

---

## Bước 1 — Nhờ IT tạo App registration (Microsoft Entra ID)

Gửi IT đoạn sau:

> Nhờ anh/chị tạo giúp một **App registration** trong Microsoft Entra ID cho dashboard nội bộ "TusTeam Portal":
> - **Supported account types:** *Accounts in this organizational directory only (Single tenant)*
> - **Redirect URI** (platform *Web*): `https://zlksfonvnxqxdumwlysf.supabase.co/auth/v1/callback`
> - **Certificates & secrets:** tạo 1 *client secret* (hạn 24 tháng)
> - **Token configuration → Add optional claim → ID:** chọn `email` và `xms_edov`
> - **API permissions:** Microsoft Graph, delegated: `openid`, `email`, `profile`, `User.Read`. Grant admin consent nếu công ty bắt buộc.
>
> Sau đó gửi lại giúp: **Application (client) ID**, **Directory (tenant) ID**, và **giá trị client secret** (Value, không phải Secret ID).

Ghi chú:
- *Single tenant* nghĩa là Microsoft chỉ cho tài khoản thuộc công ty đăng nhập. Đây là lớp chặn đầu tiên.
- `xms_edov` là claim báo email đã được xác minh; tài liệu Azure của Supabase khuyên thêm claim này.
- **Client secret có hạn dùng.** Đặt lịch nhắc thay secret trước ngày hết hạn, nếu không cả team sẽ không đăng nhập được.

## Bước 2 — Cấu hình Supabase (Dashboard → Authentication)

1. **Sign In / Providers → Azure (Microsoft):** bật lên, rồi điền:
   - *Application (client) ID* và *Secret Value* lấy từ IT.
   - *Azure Tenant URL*: `https://login.microsoftonline.com/<Directory (tenant) ID>`
2. **Sign In / Providers → Email:** tắt *Enable Email provider*. Tắt luôn *Allow anonymous sign-ins* nếu đang bật.
3. **URL Configuration:**
   - *Site URL*: `https://tunhc.github.io/tusteam-salesperformance/`
   - *Redirect URLs*: thêm `https://tunhc.github.io/tusteam-salesperformance/**`. Nếu có chạy thử ở máy, thêm cả `http://localhost:8765/**`.

## Bước 3 — Chạy PART A của `supabase_auth.sql`

1. Mở `supabase_auth.sql`, **kiểm tra domain** ở dòng `insert into allowed_email_domains … ('yes4all.com')`. Domain phải đúng phần sau `@` trong email công ty.
2. Cũng kiểm tra `ALLOWED_DOMAINS` ở đầu file `auth.js` phải giống domain đó.
3. Trong SQL Editor, chỉ dán và chạy phần **PART A**, tức từ đầu file tới dòng `-- ============================ PART B`.

PART A an toàn để chạy bất cứ lúc nào: chưa thay đổi gì với site đang chạy. Nó chỉ chặn việc tạo tài khoản không thuộc công ty.

## Bước 4 — Merge code lên `main` (GitHub Pages)

1. Merge branch có `auth.js` vào `main`.
2. Từ lúc này, ai mở dashboard cũng phải đăng nhập Microsoft. Database vẫn còn mở, nên đây là lúc kiểm tra:
   - Tự đăng nhập một lần.
   - Nhờ 1–2 PIC đăng nhập thử.
   - Thử một email cá nhân (gmail): phải bị từ chối.
3. Điền bảng **`team_members`** (Table Editor) cho từng người: `email` viết thường, `display_name`, `pic_name` (tên 2 chữ như trong data, ví dụ `Thư Lâm`), `role` (`manager` / `leader` / `pic` / `viewer`).

## Bước 5 — Khóa database: chạy PART B

Trong SQL Editor, chạy phần **PART B** của `supabase_auth.sql`. Câu `select` cuối file liệt kê các policy: không được còn policy nào tên `public …`.

Kiểm tra bằng **cửa sổ ẩn danh** (incognito):
- Chưa đăng nhập: chỉ thấy màn hình đăng nhập.
- Đăng nhập xong: dữ liệu hiện đủ các tab, Weekly Review lưu được, upload Inventory chạy được.

## Bước 6 — Bật kiểm tra đăng nhập cho chat AI

1. Deploy lại `ai-chat` và `ai-recommend`:
   ```bash
   supabase functions deploy ai-chat
   ```
   ```bash
   supabase functions deploy ai-recommend
   ```
2. Đặt secret `REQUIRE_LOGIN` = `true` (Edge Functions → Secrets).
3. Thử hỏi AI trên dashboard khi đã đăng nhập: phải trả lời bình thường.

---

## Lưu ý khi vận hành

- Sau khi **chạy lại bất kỳ file `supabase_*.sql` cũ nào**, phải **chạy lại PART B**, vì các file cũ tạo lại policy `public read …` mở cho tất cả mọi người.
- **Thêm domain** (công ty con): thêm dòng vào `allowed_email_domains`, đồng thời thêm vào `ALLOWED_DOMAINS` trong `auth.js`.
- **Người nghỉ việc** mất quyền ngay khi IT khóa tài khoản Microsoft. Phiên đăng nhập cũ hết hạn sau khoảng 1 giờ (thời hạn JWT của Supabase). Muốn chặn ngay thì xóa user đó ở Authentication → Users.
- **Mở lại tạm thời** (khẩn cấp): chạy lại `supabase_schema.sql` và các file v2/v3 để có lại các policy `public …`, rồi đặt `REQUIRE_LOGIN=false`.
- **Phần nào thực sự bảo vệ dữ liệu:** RLS và trigger trên `auth.users`. Kiểm tra trong `auth.js` chỉ để hiện thông báo dễ hiểu.
- **Code HTML/JS vẫn public** trên GitHub, nhưng không chứa số liệu. Muốn giấu luôn cả trang thì phải chuyển hosting sang chỗ có cổng đăng nhập, ví dụ Azure Static Web Apps.
