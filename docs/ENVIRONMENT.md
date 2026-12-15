# Tài liệu Biến Môi Trường (`.env`)

Tất cả các biến bí mật chỉ được đọc ở server runtime thông qua `src/lib/platform/env.ts`. Không bao giờ dùng `NEXT_PUBLIC_` cho API keys hoặc secret tokens.

| Biến | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|
| `GEMINI_API_KEY` | Có (để tạo ảnh/ý tưởng) | — | Khóa Google AI Studio / Gemini API (server-only). |
| `GEMINI_IMAGE_MODEL` | Không | `gemini-3-pro-image` | Model tạo ảnh mặc định (`gemini-3-pro-image`, `gemini-nano-banana-3`, `gemini-nano-banana-2.1`, `gemini-3.1-flash-lite-image`). |
| `GEMINI_TEXT_MODEL` | Không | `gemini-3.1-flash-lite` | Model sinh JSON ý tưởng video & storyboard. |
| `GEMINI_API_BASE_URL` | Không | `https://generativelanguage.googleapis.com` | Base URL tùy chỉnh nếu qua gateway. |
| `KLING_API_KEY` | Có (hoặc AK/SK) | — | Kling Bearer key hoặc chuỗi `accessKey:secretKey`. |
| `KLING_ACCESS_KEY` | Tùy chọn | — | Kling Access Key để ký JWT HS256. |
| `KLING_SECRET_KEY` | Tùy chọn | — | Kling Secret Key để ký JWT HS256. |
| `KLING_API_BASE_URL` | Không | `https://api-singapore.klingai.com` | Endpoint khu vực của Kling API. |
| `KLING_VIDEO_MODEL` | Không | `kling-4.0` | Model video mặc định (`kling-4.0`, `kling-v3`, `kling-v2.6-pro`, `kling-v2.6-std`). |
| `KLING_IMAGE_MODEL` | Không | `kling-4.0` | Tham chiếu cấu hình ảnh Kling. |
| `KLING_WEBHOOK_SECRET` | Khuyến nghị | fallback `AUTH_SECRET` | Secret ký token xác thực callback webhook `/api/webhooks/kling`. |
| `APP_URL` | Có ở Prod | `http://localhost:3000` | URL công khai của ứng dụng (dùng cho webhook & signed media URL cho Kling). |
| `APP_ENV` | Không | `development` | `development` \| `preview` \| `production` \| `test`. |
| `DATABASE_URL` | Tùy adapter | — | Chuỗi kết nối PostgreSQL; để trống nếu dùng Cloudflare D1 binding (`DB`) hoặc Local SQLite. |
| `STORAGE_PROVIDER` | Không | `local-fs` | `r2-binding` \| `s3` \| `vercel-blob` \| `netlify-blobs` \| `local-fs`. |
| `STORAGE_BUCKET` | Khi dùng S3/R2 | — | Tên bucket R2 hoặc S3. |
| `STORAGE_ENDPOINT` | Khi dùng S3 | — | Ví dụ `https://<accountid>.r2.cloudflarestorage.com`. |
| `STORAGE_REGION` | Khi dùng S3 | `auto` | Region của S3/R2. |
| `STORAGE_ACCESS_KEY_ID` | Khi dùng S3 | — | Access Key ID S3/R2. |
| `STORAGE_SECRET_ACCESS_KEY` | Khi dùng S3 | — | Secret Access Key S3/R2. |
| `STORAGE_PUBLIC_BASE_URL` | Khuyến nghị | — | CDN domain công khai nếu muốn Kling đọc trực tiếp không qua proxy token. |
| `AUTH_SECRET` | Bắt buộc ở Prod | Dev ephemeral | Secret HMAC-SHA256 ký cookie phiên & signed URLs (`openssl rand -hex 32`). |
| `ADMIN_EMAIL` | Không | `admin@studio.local` | Email tài khoản quản trị mặc định. |
| `ADMIN_INITIAL_PASSWORD` | Khuyến nghị | — | Mật khẩu khởi tạo admin tự động nếu DB chưa có user. |
| `CRON_SECRET` | Khuyến nghị | — | Bearer secret bảo vệ endpoint `/api/jobs/tick`. |
| `MAX_IMAGE_COUNT` | Không | `10` | Trần số ảnh mỗi tác vụ. |
| `MAX_VIDEO_COUNT` | Không | `4` | Trần số video mỗi tác vụ. |
| `MAX_CONCURRENT_IMAGE_JOBS` | Không | `3` | Giới hạn job ảnh chạy song song mỗi user. |
| `MAX_CONCURRENT_VIDEO_JOBS` | Không | `2` | Giới hạn job video chạy song song mỗi user. |
| `JOB_POLL_INTERVAL_MS` | Không | `10000` | Chu kỳ polling Kling (ms). |
| `JOB_MAX_RETRIES` | Không | `2` | Số lần retry tối đa khi gặp lỗi tạm thời. |
| `MAX_UPLOAD_SIZE_MB` | Không | `20` | Dung lượng tối đa mỗi file upload (MB). |
| `ATLAS_DEV_REMOTE_FALLBACK` | Không | `true` ở dev | Cho phép proxy xem ảnh PoseAtlas từ nguồn gốc khi chưa mirror sang storage riêng. |
