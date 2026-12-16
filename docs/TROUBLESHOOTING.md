# Khắc phục Lỗi Thường Gặp (Troubleshooting — Bước 15)

## 1. Lỗi `GEMINI_API_KEY is not configured` (HTTP 503) hoặc `testConnection` báo `modelAvailable: false` / `routeSupported: false`
- **Nguyên nhân**:
  - Chưa đặt `GEMINI_API_KEY` ở server ENV hoặc chưa Redeploy sau khi đổi ENV.
  - Cấu hình nhầm model text (`gemini-3.1-flash-lite`) vào `GEMINI_IMAGE_MODEL` hoặc ngược lại.
  - Tài khoản chưa mở quyền cho model trả phí (`gemini-nano-banana-3` 8K).
- **Cách xử lý**: Đặt `GEMINI_IMAGE_MODEL=gemini-3-pro-image` (sử dụng GenerateContent API `v1beta`, tối đa 4K) và `GEMINI_TEXT_MODEL=gemini-3.1-flash-lite`, sau đó vào `/settings/api` bấm **Kiểm tra kết nối** để xem chi tiết `keyValid`, `modelAvailable`, `routeSupported`.

## 2. Lỗi Kling `401/403 (code=1000..1004)`, `Quota (code=1100..1105)` hoặc `429 Rate Limit`
- **Nguyên nhân**:
  - `code=1000..1004`: `KLING_API_KEY` sai hoặc không thuộc endpoint `https://api-singapore.klingai.com`.
  - `code=1100..1105`: Tài khoản Kling Open Platform hết **Resource Pack Units** (lưu ý gói thành viên web `klingai.com` không dùng chung cho API).
  - `429 / code=1302..1304`: Chạm giới hạn tác vụ song song của gói API.
- **Cách xử lý**: Nạp Resource Pack trên Kling Open Platform hoặc giảm `MAX_CONCURRENT_VIDEO_JOBS=1` / số biến thể.

## 3. Job Video hiển thị trạng thái `Một phần (Partial Result)` (`errorCode: PARTIAL_RESULT`)
- **Nguyên nhân**: Trong chuỗi Storyreel nhiều phân cảnh (ví dụ 12 task 5s = 60s), một số phân cảnh đã hoàn tất và lưu thành công nhưng 1–2 phân cảnh gặp lỗi tạm thời từ Kling hoặc lỗi mạng khi tải video.
- **Cách xử lý**:
  - Toàn bộ các clip đã hoàn tất vẫn được giữ nguyên trong `StoryreelPlayer` và Lịch sử để xem hoặc tải riêng từng file MP4.
  - Bấm nút **Thử lại phân cảnh lỗi (Retry)** ngay trên thẻ job: hệ thống sẽ **chỉ chạy lại (hoặc tải lại) đúng các phân cảnh bị lỗi** mà không tạo lại các clip đã thành công.

## 4. Không ghép được video trực tiếp trên trình duyệt (`StoryreelPlayer`)
- **Nguyên nhân**: Trình duyệt cũ không hỗ trợ `MediaRecorder` / `Canvas.captureStream`, signed URL hết hạn sau 60 phút hoặc bucket S3/R2 thiếu cấu hình CORS `AllowedOrigins`.
- **Cách xử lý**: Tải lại trang để làm mới signed URL, kiểm tra CORS của R2/S3 theo `docs/DEPLOYMENT_GUIDE.md`, hoặc tải trực tiếp file **Storyreel Hoàn Chỉnh Đã Ghép MP4** (server-side lossless stitcher) / từng phân cảnh MP4 riêng lẻ bên dưới.

## 5. Lỗi `deploy:check` chặn deploy Cloudflare vì `placeholder/invalid database_id` hoặc `local-fs`
- **Nguyên nhân**: `wrangler.jsonc` vẫn đang để `database_id` mặc định `00000000-0000-0000-0000-000000000000`, hoặc môi trường `APP_ENV=production` trên Vercel/Netlify chưa cấu hình Cloud Storage/Database nên rơi về `local-fs` / `sqlite-local`.
- **Cách xử lý**:
  - Trên Cloudflare: chạy `npx wrangler d1 create ai-model-video-studio-db`, dán UUID thật vào `wrangler.jsonc` (hoặc biến `CF_D1_DATABASE_ID`) rồi chạy `npm run preflight:cloudflare`.
  - Trên Vercel/Netlify: cấu hình `DATABASE_URL` (PostgreSQL) và `STORAGE_PROVIDER` (`vercel-blob`, `netlify-blobs` hoặc `s3`).

## 6. Lỗi Upload ảnh lớn trên Serverless (`413 Payload Too Large`)
- **Nguyên nhân**: Proxy của Vercel/Netlify giới hạn body một request ~4.5 MB.
- **Cách xử lý**: Bộ uploader client (`uploadStudioAsset`) đã tự động tối ưu WebP giữ kênh alpha và tự cắt nhỏ file > 3.2 MB qua `/api/uploads/chunk` + `/api/uploads/complete` kèm kiểm tra SHA-256. Đảm bảo ảnh sau tối ưu ≤ `MAX_UPLOAD_SIZE_MB` (mặc định 20 MB).

## 7. Lỗi Vercel Deploy `Hobby accounts are limited to daily cron jobs`
- **Nguyên nhân**: Gói Vercel Hobby chỉ cho phép lịch Cron trong `vercel.json` chạy tối đa 1 lần/ngày (cấm biểu thức mỗi phút như `* * * * *`).
- **Cách xử lý**: `vercel.json` đã được chuẩn hóa sang `"0 3 * * *"` (1 lần/ngày) và `scripts/deploy-check.mjs` tự động chặn biểu thức dưới 1 ngày nếu chưa đặt `VERCEL_PLAN=pro`. Tiến trình video Kling vẫn chạy thời gian thực nhờ Auto Kling HTTPS Webhook (`KLING_ENABLE_WEBHOOK=true` mặc định), nhịp polling thông minh toàn trang trong `StudioShell` và `after()` background recovery.
