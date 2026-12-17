# Đăng nhập team (email công ty + mật khẩu, nhớ trên trình duyệt)

Sau khi làm xong các bước dưới đây:

- Link chính `https://tunhc.github.io/tusteam-salesperformance/` giờ là **TusTeam Portal**. Mỗi tab dashboard là một trang riêng (`tracking-target.html`, `btr-tracking.html`, …), layout giữ nguyên. Link cũ dạng `…/#btr` hay `dashboard.html#btr` tự chuyển sang đúng trang.
- Lần đầu mở trang nào cũng thấy màn hình đăng nhập có logo ngôi sao Yes4All. Mỗi người nhập **email công ty** (gõ `thula` hay `thula@yes4all.com` đều được) và mật khẩu.
- **Chỉ đăng nhập một lần cho mỗi trình duyệt.** Phiên đăng nhập được lưu trong trình duyệt (localStorage, tác dụng như cookie "ghi nhớ đăng nhập") và tự gia hạn. Mọi trang của site dùng chung phiên này, nên không bị hỏi lại cho tới khi bấm **Đăng xuất** hoặc xóa dữ liệu trình duyệt.
- **Thành viên team không tự tạo được tài khoản.** Chỉ quản lý thêm người. Người ngoài team tự tạo được **tài khoản khách** (chỉ xem), xem bước 7.
- **Database khóa luôn.** Anon key không đọc được gì nữa, kể cả khi gọi thẳng API Supabase. Tài khoản bị tắt (`active = false`) mất quyền ngay ở lần tải dữ liệu tiếp theo.
- Hộp chat AI và nút "Hỏi AI" chỉ chạy khi đã đăng nhập.

Những thứ **không** bị ảnh hưởng: `ingest.py` / `ingest_v2.py` (dùng service role), pg_cron, các Edge Function `pull-hourly`, `pull-inventory`, `ingest-sales` (dùng secret riêng), Power Automate.

| File | Vai trò |
|---|---|
| `auth.js` | Màn hình đăng nhập và màn hình đặt mật khẩu lần đầu; `ttRequireLogin(sb)` được gọi trước khi dashboard/portal tải dữ liệu |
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
3. **Sessions:** giữ mặc định, tức **không** bật *Time-box user sessions* và *Inactivity timeout*. Như vậy đăng nhập một lần là trình duyệt nhớ mãi, không hỏi lại.

## Bước 2 — Chạy PART A của `supabase_auth.sql`

Trong SQL Editor, chỉ dán và chạy phần **PART A**, tức từ đầu file tới dòng `-- ============================ PART B`.

PART A an toàn để chạy bất cứ lúc nào: chưa thay đổi gì với site đang chạy.

## Bước 3 — Tạo tài khoản cho cả team

Dán file **`team_seed.sql`** (gửi riêng, **không để trong repo** vì có SĐT, sinh nhật, mật khẩu mặc định) vào SQL Editor và chạy. File này:
- Thêm 7 người vào `team_members`, kèm SĐT, sinh nhật, ngày onboard. Các thông tin này hiện ở mục **Thông tin** trong hồ sơ từng người trên portal, và chỉ người đã đăng nhập mới xem được.
- Tạo tài khoản đăng nhập bằng **email công ty**, mật khẩu mặc định chung. Lần đăng nhập đầu, mỗi người bắt buộc đặt mật khẩu riêng.
- Câu `select` cuối file phải ra 7 dòng, cột `has_account` = `true`.

**Thêm một người mới sau này:**
1. Table Editor → `team_members` → Insert row: `username` là phần trước @ của email (ví dụ `thula`), `display_name`, `role`, `phone`, `birthday`, `onboard_date`.
2. Authentication → Users → Add user → Create new user: email công ty và mật khẩu, tick **Auto Confirm User**.

Hoặc thêm dòng của người đó vào `team_seed.sql` rồi chạy lại file. Chạy lại an toàn: không reset mật khẩu của người đã có tài khoản.

## Bước 3b — Dữ liệu cho trang chủ (bản tin Amazon, ranking Keepa)

Chạy trong SQL Editor, theo thứ tự:
1. **`supabase_home.sql`**: bảng `amazon_news`. Mọi thành viên đọc được; chỉ tài khoản `manager` / `leader` trong `team_members` đăng, ghim và xóa tin.
2. **`supabase_pricing_baseline.sql`** (chạy lại): thêm category, sub rank và ngày Keepa ghi sub rank vào `keepa_prices`. Thêm bảng `keepa_rank_daily` lưu rank mỗi ngày cho ASIN của team, để trang chủ biết rank tăng hay giảm so với khoảng 7 ngày trước. Lịch sử bắt đầu từ hôm chạy (đã chạy 15/12/2026, giờ VN; 14/12 giờ Mỹ).
3. Deploy lại hàm đọc file Keepa:
   ```bash
   supabase functions deploy pull-inventory
   ```
   Từ lần nạp file `US_Keepa_Raw_Auto.xlsx` tiếp theo, hàm đọc thêm cột W `Sales Rank: Reference` (category của main rank), cột Y `Sales Rank: Subcategory Sales Ranks` (dạng `# 6 | Plates`) và cột X ngày Keepa ghi sub rank đó. Trong file hiện tại, sub rank mới nhất là khoảng 03/2026, nên trang chủ hiện sub rank kèm ngày và không so tăng/giảm khi số đã cũ hơn 14 ngày.

Cả 3 bước an toàn với site đang chạy. Nếu đã chạy PART B (bước 5) thì chạy lại PART B sau bước 2.

## Bước 4 — Merge code lên `main` (GitHub Pages)

Sau khi merge, ai mở dashboard hay portal cũng phải đăng nhập. Database lúc này vẫn còn mở, nên đây là lúc kiểm tra:

- Tự đăng nhập một lần, đặt mật khẩu mới, rồi chuyển qua lại giữa portal và các tab dashboard. Đóng trình duyệt, mở lại: không được hỏi đăng nhập lại.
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

## Bước 7 — Tài khoản khách (guest)

Màn hình đăng nhập có thêm tab **Tạo tài khoản khách**: người ngoài team nhập email bất kỳ (chỉ cần đúng cú pháp, không gửi mail xác nhận), tên hiển thị (không bắt buộc) và tự đặt mật khẩu (ít nhất 8 ký tự). Tạo xong là vào portal luôn. Lần sau họ đăng nhập ở tab **Đăng nhập** bằng email đầy đủ và mật khẩu đó.

Guest **xem được mọi dashboard nhưng chỉ đọc**:
- Không sửa, lưu, upload hay chụp snapshot được gì. Database từ chối mọi request ghi của guest với thông báo "Tài khoản khách chỉ được xem".
- Không thấy danh bạ team (`team_members`, gồm SĐT, sinh nhật).
- **Dùng được AI** (hộp chat "Hỏi AI" và các nút "Hỏi AI" trong dashboard), nhưng:
  - Khách chỉ thấy chat của chính mình, không thấy tab "Cả team". Thành viên team vẫn thấy mọi chat, kể cả chat của khách.
  - Mỗi khách có hạn mức riêng trong 24 giờ: 20 câu hỏi chat và 10 khuyến nghị AI mới. Câu trả lời đã có sẵn trong cache thì không tính. Muốn đổi hạn mức thì đặt secret `AI_GUEST_DAILY_LIMIT` cho từng hàm `ai-chat` / `ai-recommend`.
  - Câu hỏi của khách vẫn tính vào hạn mức chung của cả site (`AI_DAILY_LIMIT`).
- Thấy toàn bộ số liệu như role `viewer`. **Ai có link site cũng tự tạo được tài khoản khách**, nên coi như số liệu đọc được với bất kỳ ai tự đăng ký.

Cài đặt (sau bước 5):
1. SQL Editor: chạy **`supabase_guest.sql`**. Dòng `select` cuối phải ra `pre_request = pgrst.db_pre_request=public.tt_pre_request`.
2. Deploy hàm tạo tài khoản khách, hàm `sku-alerts` (đã đổi cách kiểm tra quyền, để guest không chạy được) và 2 hàm AI (nhận khách, có hạn mức riêng):
   ```bash
   supabase functions deploy guest-signup
   ```
   ```bash
   supabase functions deploy sku-alerts
   ```
   ```bash
   supabase functions deploy ai-chat
   ```
   ```bash
   supabase functions deploy ai-recommend
   ```
3. Merge code lên `main`.
4. Giữ **tắt** *Allow new users to sign up* trong Supabase. Guest đi qua hàm `guest-signup`, không cần bật mục này.

Kiểm tra bằng cửa sổ ẩn danh: tạo một tài khoản khách → thấy dữ liệu các tab. Thử bấm lưu ở Weekly Review → báo lỗi "chỉ được xem".

**Vận hành:**
- Danh sách khách nằm ở Table Editor → `guest_accounts`. **Khóa một khách:** đặt `active = false` (có hiệu lực ngay). **Xóa hẳn:** xóa user ở Authentication → Users, rồi xóa dòng trong `guest_accounts`.
- Một email chỉ là thành viên **hoặc** khách. Khi thêm người mới vào `team_members` mà báo "đang là tài khoản khách", hãy xóa tài khoản khách đó trước (Authentication → Users, rồi dòng trong `guest_accounts`), sau đó thêm lại như bình thường.
- **Tắt hẳn tính năng khách:** chạy lại PART A của `supabase_auth.sql`. Guest không đăng ký thêm được và mất quyền đọc ngay.
- Sau khi chạy lại PART A hoặc `supabase_chat.sql` vì lý do khác, phải chạy lại `supabase_guest.sql`, nếu không guest sẽ mất quyền đọc hoặc mất chat AI.

---

## Vận hành hằng ngày

- **Người nghỉ việc / tạm khóa:** đặt `active = false` trong `team_members`. Dữ liệu bị chặn ngay; lần mở trang tiếp theo họ bị đăng xuất. Muốn xóa hẳn thì xóa thêm user ở Authentication → Users.
- **Quên mật khẩu:** chạy trong SQL Editor (thay tên và mật khẩu):
  ```sql
  update auth.users set encrypted_password = extensions.crypt('MatKhauMoi123', extensions.gen_salt('bf')),
    raw_user_meta_data = raw_user_meta_data || '{"must_change_password": true}' where email = 'thula@yes4all.com';
  ```
  Người đó sẽ được yêu cầu đặt lại mật khẩu riêng khi đăng nhập.
- **Máy dùng chung:** nhắc mọi người bấm **Đăng xuất** (avatar góc phải portal), vì trình duyệt nhớ đăng nhập.
- Sau khi **chạy lại bất kỳ file `supabase_*.sql` cũ nào**, phải **chạy lại PART B**, vì các file cũ tạo lại policy `public read …` mở cho tất cả mọi người.
- **Mở lại tạm thời** (khẩn cấp): chạy lại `supabase_schema.sql` và các file v2/v3 để có lại các policy `public …`, rồi đặt `REQUIRE_LOGIN=false`.
- **Code HTML/JS vẫn public** trên GitHub, nhưng không chứa số liệu; số liệu nằm trong Supabase sau lớp đăng nhập.
