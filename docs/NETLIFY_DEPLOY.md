# Hướng dẫn Triển khai trên Netlify (Bước 5, 7–14)

> Xem thêm bản so sánh khả năng & giới hạn giữa 4 nền tảng tại [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).

## 1. Cấu hình Next.js SSR (`netlify.toml`)
`netlify.toml` được cấu hình chuẩn cho Next.js 16 App Router SSR (`publish = ".next"`). Không thêm catch-all redirect `/* /index.html 200` (`npm run deploy:check` sẽ kiểm tra và chặn lỗi này).

## 2. Database & Storage (Bắt buộc ở Production)
Hệ thống tự động từ chối `sqlite-local` và `local-fs` trên Netlify Functions ở `APP_ENV=production`:
- **Database**: Sử dụng PostgreSQL (`DATABASE_URL` hoặc **Netlify DB** `NETLIFY_DB_URL`). Chạy `npm run db:migrate` và `npm run atlas:import` để khởi tạo schema & danh mục `RuiC-PoseAtlas`.
- **Storage**:
  - **Netlify Blobs**: Tự động nhận diện qua `NETLIFY_BLOBS_CONTEXT` ngay trong Netlify Functions (`STORAGE_PROVIDER=netlify-blobs`), hoặc cấp `NETLIFY_SITE_ID` + `NETLIFY_AUTH_TOKEN`.
  - **Cloudflare R2 / AWS S3 (`STORAGE_PROVIDER=s3`)**: Khuyến nghị khi lưu trữ lượng lớn video Storyreel dài 30–60s và hỗ trợ Presigned `PUT`.

## 3. Cấu hình Environment Variables (Scopes: Builds & Functions)
Trong **Site configuration → Environment variables**, bật đầy đủ scope **Builds** và **Functions** cho:
- `APP_ENV=production`, `APP_URL=https://<your-site>.netlify.app`
- `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_INITIAL_PASSWORD`, `CRON_SECRET`
- `GEMINI_API_KEY`, `GEMINI_IMAGE_MODEL=gemini-3-pro-image`, `GEMINI_TEXT_MODEL=gemini-3.1-flash-lite`
- `KLING_API_KEY`, `KLING_API_BASE_URL=https://api-singapore.klingai.com`, `KLING_VIDEO_MODEL=kling-4.0`, `KLING_ENABLE_WEBHOOK=true`
- `DATABASE_URL` (hoặc tích hợp Netlify DB) và cấu hình `STORAGE_PROVIDER`.

> **Lưu ý giới hạn trên Netlify**:
> - Giới hạn payload mỗi Function request ~6 MB: client tự động dùng chunk upload có kiểm tra SHA-256 (`/api/uploads/chunk` + `/api/uploads/complete`).
> - Tiến trình job nền hoạt động qua **Kling Webhook (`/api/webhooks/kling`)** + **Client Polling**; để quét nền định kỳ khi người dùng đóng trình duyệt, kích hoạt Netlify Scheduled Function hoặc bộ gọi Cron ngoài gọi `POST /api/jobs/tick` kèm `Authorization: Bearer <CRON_SECRET>`.
> - Luôn bấm **Trigger deploy → Clear cache and deploy site** sau khi thay đổi biến môi trường.
