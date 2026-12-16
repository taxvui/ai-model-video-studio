# Hướng dẫn Deploy Production Toàn Diện (Từ A đến Z)

Tài liệu này hướng dẫn chi tiết từng bước triển khai **AI Model & Video Studio** lên môi trường Production thực tế cho cả **4 mô hình hạ tầng** mà không khóa cứng mã nguồn vào bất kỳ nhà cung cấp nào:

1. **Mô hình A (Khuyến nghị ưu tiên)**: **Cloudflare Workers + Cloudflare D1 + Cloudflare R2** (chạy native trên `workerd` qua `vinext`).
2. **Mô hình B**: **Vercel + PostgreSQL (Neon / Supabase) + Vercel Blob (hoặc Cloudflare R2 S3)**.
3. **Mô hình C**: **Netlify + PostgreSQL (Neon / Supabase) + Cloudflare R2 S3 (hoặc Netlify Blobs)**.
4. **Mô hình D**: **VPS / Server riêng (Ubuntu / Docker / Node.js + PM2 + Nginx + Crontab)**.

---

## 1. Sơ đồ Kiến trúc Triển khai & So sánh Nền tảng

```mermaid
flowchart LR
    User["Trình duyệt Người dùng (Desktop / Mobile)"] --> Edge["Hosting Runtime: Cloudflare Workers | Vercel | Netlify | VPS Node"]

    subgraph AppServer["AI Model & Video Studio Server Runtime"]
        Auth["Web Crypto Session Auth & Rate Limiter"]
        Jobs["Async Job Engine + Cron / Webhook"]
        Media["Signed Media Proxy & SSRF Guard"]
    end

    Edge --> AppServer
    AppServer --> Gemini["Google Gemini API (GenerateContent v1beta & Interactions v1/v1beta)"]
    AppServer --> Kling["Kling AI Open Platform (api-singapore.klingai.com)"]
    AppServer --> DB[("Database: Cloudflare D1 | PostgreSQL | SQLite")]
    AppServer --> Storage[("Storage: Cloudflare R2 | AWS S3 | Vercel Blob | Netlify Blobs")]
    Kling -- "Webhook Callback / Signed Input Read" --> AppServer
```

### Bảng so sánh lựa chọn nền tảng

| Tiêu chí | A. Cloudflare Workers + D1 + R2 | B. Vercel + Postgres + Blob/R2 | C. Netlify + Postgres + R2/Blobs | D. VPS Node.js + SQLite/Postgres |
|---|---|---|---|---|
| **Chi phí khởi điểm** | Rất thấp (Free/Paid Workers $5/tháng, R2 miễn phí egress) | Dễ bắt đầu (Hobby/Pro $20/tháng) | Dễ bắt đầu (Starter/Pro $19/tháng) | Cố định theo VPS ($5–$20/tháng) |
| **Build command** | `npm run build:cloudflare` (`vinext`) | `npm run build` (`next build`) | `npm run build` (`next build`) | `npm run build` (`next build`) |
| **Database khuyên dùng** | Cloudflare D1 (`DB` binding) | Neon Serverless Postgres (`DATABASE_URL`) | Neon / Supabase Postgres (`DATABASE_URL`) | PostgreSQL hoặc Local SQLite |
| **Storage khuyên dùng** | Cloudflare R2 (`STORAGE_BUCKET` binding) | Vercel Blob hoặc Cloudflare R2 (`s3`) | Cloudflare R2 (`s3`, hỗ trợ Presigned PUT) | Local FS hoặc Cloudflare R2 (`s3`) |
| **Cơ chế Polling Job nền** | Cloudflare Cron Trigger `*/1 * * * *` + Client Poll + Webhook | Vercel Cron + Client Poll + Webhook | Netlify Scheduled Function + Client Poll + Webhook | Linux `crontab` mỗi phút + Client Poll + Webhook |

### Đánh giá Mức độ Sẵn sàng & Giới hạn Thực tế Từng Nền tảng

| Nền tảng | Mức độ hỗ trợ | Điểm mạnh Production | Giới hạn / Lưu ý cần cấu hình |
|---|---|---|---|
| **A. Cloudflare Workers + D1 + R2** | **Hỗ trợ đầy đủ (Khuyến nghị)** | R2 miễn phí băng thông tải video, D1 + R2 gắn trực tiếp qua binding không cần public bucket, Cron `*/1 * * * *` miễn phí. | Bắt buộc thay `database_id` thật cho D1 (`npm run preflight:cloudflare` chặn nếu còn placeholder toàn số `0`); CPU time/request giới hạn nên tác vụ video luôn chạy bất đồng bộ qua polling/webhook. |
| **B. Vercel + Postgres + Blob/R2** | **Hỗ trợ đầy đủ trên cả Hobby & Pro** | Triển khai Next.js 16 tự động; `vercel.json` đã đặt Cron chuẩn `0 3 * * *` (1 lần/ngày) tương thích ngay với Vercel Hobby mà không bị chặn deploy; kết hợp Auto Kling HTTPS Webhook + Adaptive Studio Heartbeat + `after()` hoàn tất job thời gian thực. | Giới hạn body request 4.5 MB (ứng dụng đã xử lý bằng Chunk Upload 2.2 MB SHA-256 hoặc Presigned S3/R2). Bắt buộc cấu hình Postgres & Blob/S3 (hệ thống chặn `local-fs`/`sqlite-local` ở `APP_ENV=production`). |
| **C. Netlify + Postgres + Blobs/R2** | **Hỗ trợ đầy đủ với Postgres + Blobs/R2** | Tích hợp sẵn Netlify DB (`NETLIFY_DB_URL`) và Netlify Blobs (`NETLIFY_BLOBS_CONTEXT`), Next.js 16 SSR ổn định. | Giới hạn payload Function ~6 MB (đã xử lý qua Chunk Upload SHA-256 hoặc Presigned S3/R2). Biến môi trường cần bật cả scope **Builds** và **Functions** và phải **Clear cache and deploy** sau khi đổi ENV. |
| **D. VPS Node.js (PM2 / Docker)** | **Hỗ trợ đầy đủ (Không giới hạn timeout serverless)** | Không bị giới hạn payload 4.5 MB hay timeout 60s của serverless; có thể dùng PostgreSQL hoặc ổ đĩa bền vững. | Nếu dùng `local-fs` / `sqlite-local` ở `APP_ENV=production`, bắt buộc đặt `ALLOW_LOCAL_PERSISTENCE=true`, gắn ổ đĩa persistent volume, cấu hình Nginx `client_max_body_size 25M`, HTTPS (Certbot), `crontab` gọi `/api/jobs/tick` mỗi phút và backup định kỳ thư mục `.local-data/` + `.local-storage/`. |

---

## 2. Checklist Chuẩn bị Trước khi Deploy (Pre-flight Checklist)

### 2.1. Sinh các khóa bảo mật ngẫu nhiên (`AUTH_SECRET`, `CRON_SECRET`)
Tuyệt đối không dùng chuỗi ngắn hoặc dễ đoán trên Production.

- **Trên macOS / Linux / Git Bash**:
  ```bash
  openssl rand -hex 32
  ```
- **Trên Windows PowerShell**:
  ```powershell
  -join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
  ```
Hãy chạy 2 lần để tạo 2 chuỗi độc lập cho:
- `AUTH_SECRET`: ký cookie đăng nhập `HttpOnly`, Signed URL truy cập media và token xác thực callback `/api/webhooks/kling`.
- `CRON_SECRET`: bảo vệ endpoint `/api/jobs/tick` khi Cron gọi định kỳ.

### 2.2. Chuẩn bị API Keys của Google Gemini & Kling AI
1. **Google Gemini API Key (`GEMINI_API_KEY`)**:
   - Tạo tại: `https://aistudio.google.com/apikey`
   - Endpoint chuẩn `GEMINI_API_BASE_URL=https://generativelanguage.googleapis.com` đã được hệ thống tự động nhận diện và chuẩn hóa.
   - Nếu chỉ tạo ảnh đến `4K` bằng `gemini-3-pro-image` hoặc `gemini-nano-banana-2.1`, gói tiêu chuẩn hoạt động ngay.
   - Nếu cần tạo ảnh **`8K` gốc** hoặc xuất PNG lossless bằng `gemini-nano-banana-3`, tài khoản Google AI Studio cần bật **Paid Billing Tier**.
2. **Kling AI API Key (`KLING_API_KEY`)**:
   - Đăng ký tại cổng nhà phát triển quốc tế Kling Open Platform (sử dụng endpoint `https://api-singapore.klingai.com`).
   - **Lưu ý quan trọng**: Credit của **Kling API Open Platform** tách biệt hoàn toàn với gói thành viên trên giao diện web `klingai.com`. Hãy kiểm tra số dư gói API trước khi chạy.
   - Chỉ cần khai báo `KLING_API_KEY=<khóa-API-Kling>` và `KLING_API_BASE_URL=https://api-singapore.klingai.com`.

### 2.3. Cấu hình CORS cho Bucket S3 / Cloudflare R2 (Khi dùng `STORAGE_PROVIDER=s3`)
Khi triển khai trên Vercel hoặc Netlify với `STORAGE_PROVIDER=s3`, ứng dụng hỗ trợ **Presigned `PUT` URL** giúp trình duyệt upload file ảnh lớn thẳng lên R2/S3 mà không bị chặn bởi giới hạn body 4.5MB–6MB của Serverless Function.

Vào phần **CORS Policy** của bucket R2 / S3 và dán cấu hình sau (thay `https://studio.your-domain.com` bằng tên miền thật của bạn):

```json
[
  {
    "AllowedOrigins": [
      "https://studio.your-domain.com",
      "http://localhost:3000"
    ],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["Content-Type", "Cache-Control", "x-amz-*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

### 2.4. Nguyên tắc Bảo mật Bắt buộc
- **KHÔNG BAO GIỜ** đặt tên biến bí mật bắt đầu bằng `NEXT_PUBLIC_` (ví dụ `NEXT_PUBLIC_GEMINI_API_KEY` là **sai và nguy hiểm** vì sẽ bị đóng gói lộ ra trình duyệt). Script `npm run deploy:check` sẽ tự động chặn build nếu phát hiện lỗi này.
- Đặt `ATLAS_DEV_REMOTE_FALLBACK=false` trên Production sau khi đã mirror các ảnh `RuiC-PoseAtlas` cần dùng về Storage riêng để không phụ thuộc mạng bên thứ ba.

---

## 3. Mô hình A: Deploy lên Cloudflare Workers + D1 + R2 (Khuyến nghị)

Dự án đã được cấu hình sẵn cả `cloudflare.config.ts` (chuẩn `cf` CLI & `@cloudflare/vite-plugin` 2.x mới nhất) lẫn `wrangler.jsonc` cùng `vinext`.

### Bước 1: Đăng nhập Cloudflare CLI
```bash
npx wrangler login
```

### Bước 2: Khởi tạo D1 Database & R2 Bucket
```bash
# 1. Tạo cơ sở dữ liệu D1
npx wrangler d1 create ai-model-video-studio-db

# 2. Tạo bucket lưu trữ media R2
npx wrangler r2 bucket create ai-model-video-studio-media
```
Sau khi chạy lệnh `d1 create`, terminal sẽ in ra `database_id` (dạng UUID). Mở `wrangler.jsonc` và thay giá trị `database_id` vào mục `d1_databases`:
```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "ai-model-video-studio-db",
    "database_id": "<DÁN_DATABASE_ID_THẬT_VÀO_ĐÂY>",
    "migrations_dir": "migrations/d1"
  }
]
```

### Bước 3: Chạy Migration Schema lên D1 Remote
```bash
npx wrangler d1 migrations apply ai-model-video-studio-db --remote
```
Kiểm tra các bảng đã được tạo trên D1:
```bash
npx wrangler d1 execute ai-model-video-studio-db --remote --command "SELECT name FROM sqlite_master WHERE type='table';"
```

### Bước 4: Thiết lập Secrets trên Cloudflare Workers
Chạy lần lượt các lệnh sau và dán giá trị bí mật khi được hỏi (giá trị sẽ được mã hóa trên hạ tầng Cloudflare, không nằm trong Git):
```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put KLING_API_KEY
npx wrangler secret put AUTH_SECRET
npx wrangler secret put ADMIN_INITIAL_PASSWORD
npx wrangler secret put CRON_SECRET
```

Thiết lập các biến cấu hình không nhạy cảm trong Cloudflare Dashboard (**Workers & Pages → ai-model-video-studio → Settings → Variables and Secrets**) hoặc mục `vars`:
```text
APP_ENV=production
APP_URL=https://ai-model-video-studio.<your-subdomain>.workers.dev
ADMIN_EMAIL=admin@your-domain.com
GEMINI_API_BASE_URL=https://generativelanguage.googleapis.com
GEMINI_IMAGE_MODEL=gemini-3-pro-image
GEMINI_TEXT_MODEL=gemini-3.1-flash-lite
KLING_API_BASE_URL=https://api-singapore.klingai.com
KLING_VIDEO_MODEL=kling-4.0
STORAGE_PROVIDER=r2-binding
ATLAS_DEV_REMOTE_FALLBACK=true
```
*(Sau khi bạn đã mirror bộ ảnh `RuiC-PoseAtlas` lên R2 bucket, có thể đổi `ATLAS_DEV_REMOTE_FALLBACK=false`).*

### Bước 5: Chạy Preflight Nghiêm ngặt, Build & Deploy lên Cloudflare Workers
> Lệnh `npm run preflight:cloudflare` sẽ kiểm tra toàn bộ D1 `database_id` (chặn nếu còn placeholder `00000000-0000-0000-0000-000000000000`), R2 binding `STORAGE_BUCKET`, SQL migrations, Cron Trigger, `compatibility_date` và sự cô lập Node API trước khi cho phép deploy.

```bash
npm run preflight:cloudflare
npm run build:cloudflare
npm run deploy:cloudflare
```

### Bước 6: Kiểm tra Logs & Traces trên Cloudflare
Trong `cloudflare.config.ts` và `wrangler.jsonc`, tính năng **Workers Observability (`logs` + `traces`)** đã được bật sẵn. Bạn có thể vào **Cloudflare Dashboard → Workers → Observability** để theo dõi thời gian phản hồi API Gemini/Kling theo thời gian thực (tất cả khóa bí mật đều đã được `logger.ts` tự động che `[REDACTED]`).

---

## 4. Mô hình B: Deploy lên Vercel + PostgreSQL + Vercel Blob / R2

### Bước 1: Tạo PostgreSQL (Neon / Supabase) & Chạy Migration
1. Tạo một project PostgreSQL miễn phí trên **Neon (`https://neon.tech`)** hoặc **Supabase**, sao chép chuỗi `DATABASE_URL` (ví dụ `postgresql://user:pass@ep-xyz.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`).
2. Từ máy tính của bạn, chạy lệnh khởi tạo bảng và nạp 3.194 bản ghi metadata `RuiC-PoseAtlas` thẳng vào database Production:
   - **Trên macOS / Linux**:
     ```bash
     DATABASE_URL="postgresql://..." npm run db:migrate
     DATABASE_URL="postgresql://..." npm run atlas:import
     ```
   - **Trên Windows PowerShell**:
     ```powershell
     $env:DATABASE_URL = "postgresql://..."
     npm run db:migrate
     npm run atlas:import
     ```

### Bước 2: Chuẩn bị Storage trên Vercel
Bạn có 2 lựa chọn:
- **Lựa chọn 1 — Vercel Blob**: Vào tab **Storage** trên Vercel Project → tạo **Blob Store** → Vercel tự động gắn biến `BLOB_READ_WRITE_TOKEN`. Đặt `STORAGE_PROVIDER=vercel-blob`.
- **Lựa chọn 2 — Cloudflare R2 / AWS S3 (Khuyến nghị nếu lưu nhiều video lớn)**: Đặt `STORAGE_PROVIDER=s3` kèm `STORAGE_BUCKET`, `STORAGE_ENDPOINT`, `STORAGE_REGION=auto`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`.

### Bước 3: Import GitHub Repo & Khai báo Environment Variables trên Vercel
1. Vào `https://vercel.com/new` → Import repository `viberesource/ai-model-video-studio`.
2. Giữ nguyên Framework Preset là **Next.js** (`Build Command: npm run build`).
3. Mở mục **Environment Variables** và nhập đầy đủ (chọn môi trường `Production`, `Preview`):

| Tên biến | Giá trị mẫu |
|---|---|
| `APP_ENV` | `production` |
| `APP_URL` | `https://your-project.vercel.app` (không có dấu `/` ở cuối) |
| `GEMINI_API_KEY` | `<khóa Gemini thật>` |
| `GEMINI_API_BASE_URL` | `https://generativelanguage.googleapis.com` |
| `GEMINI_IMAGE_MODEL` | `gemini-3-pro-image` |
| `GEMINI_TEXT_MODEL` | `gemini-3.1-flash-lite` |
| `KLING_API_KEY` | `<khóa Kling thật>` |
| `KLING_API_BASE_URL` | `https://api-singapore.klingai.com` |
| `KLING_VIDEO_MODEL` | `kling-4.0` |
| `DATABASE_URL` | `postgresql://...` |
| `STORAGE_PROVIDER` | `vercel-blob` hoặc `s3` |
| `AUTH_SECRET` | `<chuỗi hex 64 ký tự>` |
| `ADMIN_EMAIL` | `admin@your-company.com` |
| `ADMIN_INITIAL_PASSWORD` | `<mật khẩu admin mạnh >= 8 ký tự>` |
| `CRON_SECRET` | `<chuỗi hex 64 ký tự>` |

4. Nhấn **Deploy**.

> **Lưu ý về Vercel Cron & Redeploy**:
> - `vercel.json` đã được cấu hình sẵn `"schedule": "0 3 * * *"` (1 lần/ngày) nên **deploy thành công ngay trên cả gói Vercel Hobby (Free) lẫn Vercel Pro**, không bị lỗi `Hobby accounts are limited to daily cron jobs`. Tiến trình tạo video Kling vẫn cập nhật tức thì nhờ **Auto Kling HTTPS Webhook (`/api/webhooks/kling`)** + **Adaptive Studio Heartbeat** trên mọi trang + **Next.js `after()` recovery**.
> - Mỗi lần sửa Environment Variables trong Vercel Dashboard, bạn **bắt buộc bấm Redeploy** ở tab Deployments để hàm serverless nạp biến mới.

---

## 5. Mô hình C: Deploy lên Netlify + PostgreSQL + Cloudflare R2 / Netlify Blobs

### Bước 1: Chuẩn bị Database PostgreSQL & Nạp Dữ liệu
Thực hiện giống hệt **Bước 1 của Mô hình B** (tạo Neon/Supabase PostgreSQL, chạy `npm run db:migrate` và `npm run atlas:import` với `DATABASE_URL`).

### Bước 2: Kết nối GitHub Repo trên Netlify
1. Đăng nhập Netlify → **Add new site → Import an existing project** → chọn GitHub repo `viberesource/ai-model-video-studio` (nhánh `main`).
2. Netlify tự động đọc file `netlify.toml` có sẵn trong dự án:
   - Build command: `npm run build`
   - Publish directory: `.next`
   - Runtime: Next.js App Router OpenNext hiện đại (tuyệt đối không thêm rule redirect SPA `/* /index.html 200`).

### Bước 3: Khai báo Environment Variables trên Netlify
1. Vào **Site configuration → Environment variables → Add a variable → Import from a .env file** (hoặc nhập từng biến).
2. **Quan trọng**: Ở mục **Scopes**, hãy chọn đầy đủ **Builds** và **Functions** để cả quá trình build lẫn SSR/API Functions đọc được biến.
3. Cấu hình Storage khuyến nghị trên Netlify:
   - Dùng `STORAGE_PROVIDER=s3` kết nối tới Cloudflare R2 (hỗ trợ upload trực tiếp Presigned `PUT`, bỏ qua giới hạn kích thước request của Lambda).
   - Hoặc dùng `STORAGE_PROVIDER=netlify-blobs` kèm `NETLIFY_SITE_ID` và `NETLIFY_AUTH_TOKEN`.
4. Sau khi lưu bất kỳ biến môi trường nào trên Netlify, vào tab **Deploys → Trigger deploy → Clear cache and deploy site** (vì Netlify đóng gói env tại thời điểm build).

---

## 6. Mô hình D: Deploy trên VPS / Server Riêng (Ubuntu + PM2 + Nginx)

Phù hợp khi bạn muốn tự chủ hoàn toàn cả compute, ổ cứng lưu trữ (`.local-storage/`) và SQLite/PostgreSQL mà không phụ thuộc giới hạn timeout serverless.

### Bước 1: Cài đặt Node.js 22+ và Clone dự án
```bash
git clone https://github.com/viberesource/ai-model-video-studio.git
cd ai-model-video-studio
npm ci
```

### Bước 2: Tạo file `.env` Production & Khởi tạo Dữ liệu
```bash
cp .env.example .env
nano .env
```
Điền `APP_ENV=production`, `APP_URL=https://studio.your-domain.com`, `GEMINI_API_KEY`, `KLING_API_KEY`, `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_INITIAL_PASSWORD`, `CRON_SECRET`. Nếu muốn dùng PostgreSQL nội bộ, điền `DATABASE_URL`; nếu để trống, hệ thống tự động dùng SQLite WAL tốc độ cao tại `.local-data/studio.sqlite` và lưu file tại `.local-storage/`.

Chạy migration, nạp catalog và mirror ảnh:
```bash
npm run db:migrate
npm run atlas:import
npm run atlas:mirror -- --kind=all --thumbs-only --limit=500
npm run build
```

### Bước 3: Chạy bằng PM2 & Thiết lập Crontab quét Job nền
```bash
npm install -g pm2
pm2 start npm --name "ai-studio" -- start
pm2 save
pm2 startup
```
Thêm dòng sau vào `crontab -e` để quét các job video nền mỗi phút:
```cron
* * * * * curl -s -X POST -H "Authorization: Bearer <CRON_SECRET_CỦA_BẠN>" http://127.0.0.1:3000/api/jobs/tick >/dev/null 2>&1
```

### Bước 4: Cấu hình Nginx Reverse Proxy + SSL
```nginx
server {
    server_name studio.your-domain.com;
    client_max_body_size 25M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
    }
}
```
Cài HTTPS miễn phí bằng Certbot:
```bash
sudo certbot --nginx -d studio.your-domain.com
```

---

## 7. Quy trình Kiểm tra Nghiệm thu 10 Bước Sau Deploy

Sau khi deploy lên bất kỳ nền tảng nào ở trên, hãy thực hiện lần lượt 10 bước kiểm tra sau:

1. **Kiểm tra Build & Bảo mật trước khi mở public**: Chạy `npm run deploy:check` trên CI hoặc máy local — đảm bảo báo `PASSED`.
2. **Đăng nhập Admin**: Truy cập `https://<domain-của-bạn>/login`, đăng nhập bằng `ADMIN_EMAIL` và `ADMIN_INITIAL_PASSWORD` (hoặc tạo mật khẩu lần đầu nếu chưa đặt `ADMIN_INITIAL_PASSWORD`).
3. **Kiểm tra Trang Cài đặt API (`/settings/api`)**:
   - Xác nhận cả 4 thẻ (**Google Gemini API**, **Kling AI Video API**, **Database Provider**, **Storage Provider**) đều hiện nhãn xanh **Đã cấu hình**.
   - Bấm nút **Kiểm tra tất cả (Test All Connections)** → cả 4 dịch vụ phải trả về trạng thái **OK** kèm độ trễ (ms).
4. **Kiểm tra Thư viện `RuiC-PoseAtlas`**: Mở `/library/faces`, `/library/outfits`, `/library/poses` → xác nhận danh sách hiển thị đầy đủ 3.194 mẫu và ảnh thumbnail tải bình thường.
5. **Kiểm tra Upload & Signed URL**: Tại `/library/faces` hoặc `/studio/ideas`, tải lên 1 ảnh PNG/JPEG → ảnh phải hiển thị ngay qua URL ký số `/api/media/...?token=...`. Mở link ảnh đó ở tab ẩn danh không có token phải bị từ chối `401/403`.
6. **Kiểm tra Tạo Ảnh Gemini (`/studio/image`)**: Chọn 1 khuôn mặt + 1 trang phục + 1 tư thế → chọn tỷ lệ `9:16`, độ phân giải `2K`, số lượng `1` → bấm **Tạo ảnh với Gemini** → xác nhận ảnh trả về hiển thị đúng kích thước pixel thực (ví dụ `1536×2752px`).
7. **Kiểm tra AI Video Idea Generator (`/studio/ideas`)**: Chọn ảnh vừa tạo + 1 sản phẩm → bấm **Đề xuất 5+ Ý tưởng Video** → xác nhận Gemini trả về tối thiểu 5 kịch bản đủ 18 trường và Storyboard 3–6 cảnh.
8. **Kiểm tra Chuyển tiếp & Smart Crop/Pad (`/studio/video`)**: Bấm **Tạo video ngay** trên 1 ý tưởng → thử đổi tỷ lệ sang `1:1` để mở công cụ **Smart Crop / Pad** → bấm lưu First Frame mới.
9. **Kiểm tra Tạo Video Kling & Tác vụ Bất đồng bộ**: Bấm **Khởi tạo tác vụ Kling Video** → xác nhận API trả ngay trạng thái `queued/submitting` trong `< 2 giây` (không treo trình duyệt) → theo dõi thanh tiến trình tự động chuyển `processing → downloading → completed` và phát được video MP4.
10. **Kiểm tra Cô lập Người dùng (RBAC)**: Vào `/settings/app` tạo thêm 1 tài khoản vai trò `creator` → đăng nhập tài khoản mới và xác nhận không nhìn thấy lịch sử tác vụ riêng của tài khoản `admin`.
