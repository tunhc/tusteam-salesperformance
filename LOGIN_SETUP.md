# Đăng nhập team (tên đăng nhập + mật khẩu, nhớ trên trình duyệt)

Sau khi làm xong các bước dưới đây:

- Mở dashboard (`index.html`) hoặc portal (`portal/…`) lần đầu sẽ thấy màn hình đăng nhập có logo ngôi sao Yes4All. Mỗi người nhập **tên đăng nhập** (ví dụ `thu.lam`) và mật khẩu.
- **Chỉ đăng nhập một lần cho mỗi trình duyệt.** Phiên đăng nhập được lưu trong trình duyệt (localStorage, tác dụng như cookie "ghi nhớ đăng nhập") và tự gia hạn. Mọi trang của site dùng chung phiên này, nên không bị hỏi lại cho tới khi bấm **Đăng xuất** hoặc xóa dữ liệu trình duyệt.
- **Không ai tự tạo được tài khoản.** Chỉ quản lý thêm người.
- **Database khóa luôn.** Anon key không đọc được gì nữa, kể cả khi gọi thẳng API Supabase. Tài khoản bị tắt (`active = false`) mất quyền ngay ở lần tải dữ liệu tiếp theo.
- Hộp chat AI và nút "Hỏi AI" chỉ chạy khi đã đăng nhập.

Những thứ **không** bị ảnh hưởng: `ingest.py` / `ingest_v2.py` (dùng service role), pg_cron, các Edge Function `pull-hourly`, `pull-inventory`, `ingest-sales` (dùng secret riêng), Power Automate.

| File | Vai trò |
|---|---|
| `auth.js` | Màn hình đăng nhập; `ttRequireLogin(sb)` được gọi trước khi dashboard/portal tải dữ liệu |
| `supabase_auth.sql` | PART A: bảng `team_members` và trigger chặn tài khoản lạ. PART B: khóa RLS và thu hồi quyền của anon |
| `supabase/functions/ai-chat`, `ai-recommend` | Từ chối request khi chưa đăng nhập, bật bằng secret `REQUIRE_LOGIN=true` |

Làm **đúng thứ tự** để site đang chạy không bị gián đoạn.

---

## Bước 1 — Cài đặt Supabase (Dashboard → Authentication)

1. **Sign In / Providers:**
   - Giữ **Email** đang bật (đăng nhập bằng mật khẩu cần provider này).
   - **Tắt** *Allow new users to sign up*.
   - **Tắt** *Allow anonymous sign-ins*.
   - *Confirm email* để sao cũng được, vì tài khoản do quản lý tạo sẽ được xác nhận sẵn.
2. **URL Configuration → Site URL:** `https://tunhc.github.io/tusteam-salesperformance/`

## Bước 2 — Chạy PART A của `supabase_auth.sql`

Trong SQL Editor, chỉ dán và chạy phần **PART A**, tức từ đầu file tới dòng `-- ============================ PART B`.

PART A an toàn để chạy bất cứ lúc nào: chưa thay đổi gì với site đang chạy.

## Bước 3 — Tạo tài khoản cho từng người (lặp lại mỗi khi có người mới)

Làm theo thứ tự này. Trigger sẽ chặn nếu tạo tài khoản trước khi thêm dòng vào `team_members`.

1. **Table Editor → `team_members` → Insert row:**
   - `username`: chữ thường, không dấu, không khoảng trắng, ví dụ `thu.lam`.
   - `display_name`: ví dụ `Lâm Anh Thư`.
   - `pic_name`: tên 2 chữ như trong data, ví dụ `Thư Lâm`.
   - `role`: `manager` / `leader` / `pic` / `viewer`.
2. **Authentication → Users → Add user → Create new user:**
   - Email: `<username>@yes4all.com`, ví dụ `thu.lam@yes4all.com`. Đây chỉ là mã định danh, **không có email nào được gửi đi**, và người dùng chỉ cần gõ `thu.lam` khi đăng nhập.
   - Password: mật khẩu ban đầu.
   - Tick **Auto Confirm User**.
3. Gửi người đó tên đăng nhập và mật khẩu ban đầu. Họ tự đổi mật khẩu trong portal: bấm avatar góc phải → **Đổi mật khẩu**.

Phần đuôi `yes4all.com` được cài ở 2 chỗ và phải giống nhau: `LOGIN_DOMAIN` ở đầu file `auth.js`, và hàm `login_domain()` trong `supabase_auth.sql`.

## Bước 4 — Merge code lên `main` (GitHub Pages)

Sau khi merge, ai mở dashboard hay portal cũng phải đăng nhập. Database lúc này vẫn còn mở, nên đây là lúc kiểm tra:

- Tự đăng nhập một lần, rồi chuyển qua lại giữa portal và các tab dashboard: không được hỏi đăng nhập lại.
- Nhờ 1–2 PIC đăng nhập thử.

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

---

## Vận hành hằng ngày

- **Người nghỉ việc / tạm khóa:** đặt `active = false` trong `team_members`. Dữ liệu bị chặn ngay; lần mở trang tiếp theo họ bị đăng xuất. Muốn xóa hẳn thì xóa thêm user ở Authentication → Users.
- **Quên mật khẩu:** chạy trong SQL Editor (thay tên và mật khẩu):
  ```sql
  update auth.users set encrypted_password = crypt('MatKhauMoi123', gen_salt('bf')) where email = 'thu.lam@yes4all.com';
  ```
- **Máy dùng chung:** nhắc mọi người bấm **Đăng xuất** (avatar góc phải portal), vì trình duyệt nhớ đăng nhập.
- Sau khi **chạy lại bất kỳ file `supabase_*.sql` cũ nào**, phải **chạy lại PART B**, vì các file cũ tạo lại policy `public read …` mở cho tất cả mọi người.
- **Mở lại tạm thời** (khẩn cấp): chạy lại `supabase_schema.sql` và các file v2/v3 để có lại các policy `public …`, rồi đặt `REQUIRE_LOGIN=false`.
- **Code HTML/JS vẫn public** trên GitHub, nhưng không chứa số liệu; số liệu nằm trong Supabase sau lớp đăng nhập.
