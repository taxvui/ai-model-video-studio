# Hướng dẫn Triển khai trên Vercel (Bước 4, 7–14)

> Xem thêm bản so sánh khả năng & giới hạn giữa 4 nền tảng tại [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).

## 1. Chuẩn bị PostgreSQL & Object Storage (Bắt buộc ở Production)
Trên môi trường serverless Vercel khi `APP_ENV=production`, hệ thống **chặn tự động `sqlite-local` và `local-fs`** để tránh mất dữ liệu sau cold start:
- **Database**: Tạo PostgreSQL (Neon, Supabase hoặc Vercel Postgres), lấy `DATABASE_URL` rồi chạy migration:
  ```bash
  DATABASE_URL="postgresql://..." npm run db:migrate
  DATABASE_URL="postgresql://..." npm run atlas:import
  ```
- **Storage**: Chọn **Vercel Blob** (`STORAGE_PROVIDER=vercel-blob` + `BLOB_READ_WRITE_TOKEN`) hoặc **Cloudflare R2 / AWS S3** (`STORAGE_PROVIDER=s3` + `STORAGE_BUCKET`, `STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` + cấu hình CORS cho Presigned PUT).

## 2. Cấu hình Environment Variables trên Vercel
Vào **Project Settings → Environment Variables** và khai báo:
- `APP_ENV=production`
- `APP_URL=https://<your-domain>.vercel.app`
- `AUTH_SECRET=<chuỗi hex 64 ký tự>`
- `ADMIN_EMAIL=<email-admin>` & `ADMIN_INITIAL_PASSWORD=<mật-khẩu-mạnh>`
- `CRON_SECRET=<chuỗi hex 64 ký tự>`
- `GEMINI_API_KEY`, `GEMINI_IMAGE_MODEL=gemini-3-pro-image`, `GEMINI_TEXT_MODEL=gemini-3.1-flash-lite`
- `KLING_API_KEY`, `KLING_API_BASE_URL=https://api-singapore.klingai.com`, `KLING_VIDEO_MODEL=kling-4.0`, `KLING_ENABLE_WEBHOOK=true`
- `DATABASE_URL` & biến Storage tương ứng.

## 3. Lưu ý Quan trọng về Timeout, Cron & Upload Lớn trên Vercel
- **Function Timeout**: `vercel.json` cấu hình `maxDuration: 60` giây cho `/api/jobs/**`. Tạo video Kling chạy bất đồng bộ (`202 Accepted`) nên không bị vướng timeout; tạo ảnh Gemini `4K` hoặc batch nhiều ảnh tự chia theo từng đợt 2 ảnh/pass qua `advanceImageJobIfStale`.
- **Vercel Cron (Tương thích sẵn Vercel Hobby & Pro)**:
  - `vercel.json` được cấu hình lịch **`0 3 * * *` (1 lần/ngày lúc 03:00 UTC)** để **không bao giờ bị lỗi giới hạn deploy trên gói Vercel Hobby** (`Hobby accounts are limited to daily cron jobs`).
  - **Cơ chế hoàn tất video theo thời gian thực không phụ thuộc Cron 1 phút**:
    1. **Auto Kling HTTPS Webhook**: `KLING_ENABLE_WEBHOOK` được bật tự động (`true` mặc định) kèm tự nhận diện domain production công khai `VERCEL_PROJECT_PRODUCTION_URL` — Kling gọi ngay `/api/webhooks/kling` khi render xong từng clip kể cả khi đóng trình duyệt.
    2. **Adaptive Studio Heartbeat**: Khi mở bất kỳ trang nào trong ứng dụng, `StudioShell` tự động nhịp `/api/jobs/tick` mỗi `10s` khi có job đang chạy (và giảm về `45s` khi rảnh).
    3. **Next.js 16 `after()` Background Recovery**: Khi mở lại Dashboard hoặc Lịch sử, server tự kích hoạt `tickDueJobs()` ngầm để tải và ghép ngay mọi video đã hoàn tất.
  - *(Tùy chọn)*: Nếu bạn dùng **Vercel Pro** và muốn bật Cron mỗi phút trong `vercel.json`, đổi `"schedule": "* * * * *"` và đặt `VERCEL_PLAN=pro`; hoặc dùng dịch vụ miễn phí ngoài như `cron-job.org` gọi `GET https://<domain>/api/jobs/tick` kèm header `Authorization: Bearer <CRON_SECRET>`.
- **Upload dung lượng lớn**: Vercel giới hạn payload mỗi request 4.5 MB; ứng dụng tự động chia chunk ≤ 2.2 MB qua `/api/uploads/chunk` + `/api/uploads/complete` có kiểm tra SHA-256 (hoặc dùng Presigned `PUT` khi cấu hình `STORAGE_PROVIDER=s3`).
- **Redeploy sau khi đổi ENV**: Bắt buộc bấm **Redeploy** sau mỗi lần cập nhật biến môi trường.
