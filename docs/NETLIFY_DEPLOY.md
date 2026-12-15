# Hướng dẫn Triển khai trên Netlify (Bước 5, 7–14)

> Xem thêm bản hướng dẫn chi tiết từ A–Z (kèm cấu hình CORS Presigned Upload và checklist nghiệm thu sau deploy) tại [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).

## 1. Cấu hình Build & Functions (`netlify.toml`)
`netlify.toml` đã được cấu hình sẵn cho Next.js App Router SSR (`publish = ".next"`). Không thêm redirect catch-all kiểu `/* /index.html 200` vì sẽ làm hỏng SSR và API routes.

## 2. Database & Storage (Bước 7–9)
- **Database**: Dùng PostgreSQL (`DATABASE_URL`) và chạy `npm run db:migrate` + `npm run atlas:import`.
- **Storage**: Dùng **S3 / R2** (`STORAGE_PROVIDER=s3` hỗ trợ presigned `PUT` URL trực tiếp từ trình duyệt để tránh gửi payload ảnh lớn qua payload function Netlify) hoặc **Netlify Blobs** (`STORAGE_PROVIDER=netlify-blobs`, `NETLIFY_SITE_ID`, `NETLIFY_AUTH_TOKEN`).

## 3. Cấu hình Environment Variables trên Netlify (Bước 5)
Trong **Site configuration → Environment variables**, đặt phạm vi **Functions and Builds** cho:
- `GEMINI_API_KEY`, `KLING_API_KEY`, `KLING_API_BASE_URL`
- `APP_URL=https://<your-site>.netlify.app`, `APP_ENV=production`
- `DATABASE_URL`, `STORAGE_PROVIDER`, `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_INITIAL_PASSWORD`, `CRON_SECRET`

> Trên Netlify, biến môi trường được nạp vào build & functions khi chạy bản deploy mới — **luôn kích hoạt Trigger deploy (Clear cache and deploy)** sau khi thay đổi ENV.

## 4. Deploy & Kiểm tra (Bước 10–14)
```bash
npx netlify deploy --prod
```
Sau khi deploy, kiểm tra **Cài đặt API** (`/settings/api`), test tạo ảnh Gemini và tạo video Kling với polling bất đồng bộ.
