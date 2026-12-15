# Hướng dẫn Triển khai trên Vercel (Bước 4, 7–14)

> Xem thêm bản hướng dẫn chi tiết từ A–Z (kèm cấu hình CORS S3/R2 và checklist nghiệm thu sau deploy) tại [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).

## 1. Chuẩn bị Database & Storage (Bước 7–9)
- **Database**: Tạo PostgreSQL (Neon, Supabase hoặc Vercel Postgres), lấy `DATABASE_URL`.
  Chạy migration từ máy local:
  ```bash
  DATABASE_URL="<your-postgres-url>" npm run db:migrate
  DATABASE_URL="<your-postgres-url>" npm run atlas:import
  ```
- **Storage**: Tạo Vercel Blob store (`BLOB_READ_WRITE_TOKEN`) hoặc Cloudflare R2 / AWS S3 (`STORAGE_PROVIDER=s3`).

## 2. Cấu hình Environment Variables trên Vercel (Bước 4)
Vào **Project Settings → Environment Variables** và thêm:
- `GEMINI_API_KEY`
- `GEMINI_API_BASE_URL=https://generativelanguage.googleapis.com`
- `KLING_API_KEY`
- `KLING_API_BASE_URL=https://api-singapore.klingai.com`
- `APP_URL=https://<your-domain>.vercel.app`
- `APP_ENV=production`
- `DATABASE_URL=<postgres-connection-string>`
- `STORAGE_PROVIDER=vercel-blob` (kèm `BLOB_READ_WRITE_TOKEN`) hoặc `s3`
- `AUTH_SECRET=<random-hex-64>`
- `ADMIN_EMAIL=<your-admin-email>`
- `ADMIN_INITIAL_PASSWORD=<strong-password>`
- `CRON_SECRET=<random-secret>`

## 3. Deploy & Redeploy (Bước 10)
`vercel.json` đã cấu hình sẵn timeout cho `/api/jobs/**` và Vercel Cron gọi `/api/jobs/tick` mỗi phút.
```bash
npx vercel --prod
```
> **Quan trọng**: Mỗi khi sửa hoặc thêm Environment Variable trên Vercel Dashboard, bạn **bắt buộc phải Redeploy** bản mới để server functions nhận giá trị mới.

## 4. Kiểm tra sau Deploy (Bước 11–14)
1. Đăng nhập và vào **Cài đặt API** (`/settings/api`) → **Kiểm tra tất cả**.
2. Thử tạo 1 ảnh tại `/studio/image`, 1 bộ ý tưởng tại `/studio/ideas`, và 1 video tại `/studio/video`.
3. Xác nhận trạng thái job video tự động chuyển sang `completed` qua `/api/webhooks/kling` hoặc polling.
