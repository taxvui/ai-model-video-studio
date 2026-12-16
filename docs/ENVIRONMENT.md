# Tài liệu Biến Môi Trường (`.env`)

Tất cả các biến bí mật chỉ được đọc ở server runtime thông qua `src/lib/platform/env.ts`. Tuyệt đối không dùng tiền tố `NEXT_PUBLIC_` cho API keys hoặc secret tokens (`npm run deploy:check` sẽ chặn build ngay lập tức).

| Biến | Bắt buộc | Mặc định | Mô tả |
|---|---|---|---|
| `GEMINI_API_KEY` | Có (để tạo ảnh/ý tưởng) | — | Khóa Google AI Studio / Gemini API (server-only). |
| `GEMINI_IMAGE_MODEL` | Không | `gemini-3-pro-image` | Model tạo ảnh mặc định (`gemini-3-pro-image` → GenerateContent `v1beta`; `gemini-nano-banana-3` → Interactions `v1beta`; `gemini-nano-banana-2.1`, `gemini-3.1-flash-lite-image` → Interactions `v1`). |
| `GEMINI_TEXT_MODEL` | Không | `gemini-3.1-flash-lite` | Model sinh JSON có cấu trúc cho AI Video Idea Generator. |
| `GEMINI_API_BASE_URL` | Không | `https://generativelanguage.googleapis.com` | Tự động chuẩn hóa nếu người dùng truyền kèm hậu tố `/v1` hoặc `/v1beta`. |
| `KLING_API_KEY` | Có (để tạo video) | — | Khóa API Kling Open Platform (Bearer key hoặc cặp `ak:sk`, server-only). |
| `KLING_API_BASE_URL` | Không | `https://api-singapore.klingai.com` | Endpoint quốc tế khu vực Singapore của Kling API. |
| `KLING_VIDEO_MODEL` | Không | `kling-4.0` | Model video mặc định (`kling-4.0`, `kling-4.5-preview`, `kling-4.0-flash`, `kling-v3`, `kling-v3-omni`, `kling-v3-turbo`, `kling-o1`, `kling-v2.6-pro`, `kling-v2.6-std`). |
| `KLING_IMAGE_MODEL` | Không | `kling-4.0` | Tham chiếu cấu hình ảnh Kling. |
| `KLING_ENABLE_WEBHOOK` | Không | `true` | Mặc định bật (`true`) khi `APP_URL` dùng HTTPS công khai để nhận callback `/api/webhooks/kling` thời gian thực mà không phụ thuộc Cron 1 phút (đặt `false` nếu muốn tắt). |
| `APP_URL` | Có ở Prod | `http://localhost:3000` | URL HTTPS công khai của ứng dụng (dùng cho webhook, cookie `Secure` và signed media URL). |
| `APP_ENV` | Không | `development` | `development` \| `preview` \| `production` \| `test`. |
| `DATABASE_URL` | Có trên Vercel/Netlify | — | Chuỗi kết nối PostgreSQL (hỗ trợ cả `NETLIFY_DB_URL`, `NETLIFY_DATABASE_URL`, `POSTGRES_URL`); để trống khi dùng Cloudflare D1 binding (`DB`) hoặc Local SQLite. |
| `STORAGE_PROVIDER` | Có ở Prod | Tự nhận diện / `local-fs` | `r2-binding` \| `s3` \| `vercel-blob` \| `netlify-blobs` \| `local-fs` (`local-fs` bị chặn tự động trên serverless khi `APP_ENV=production`). |
| `STORAGE_BUCKET` | Khi dùng `s3` | — | Tên bucket Cloudflare R2 hoặc AWS S3. |
| `STORAGE_ENDPOINT` | Khi dùng `s3` | — | Ví dụ `https://<accountid>.r2.cloudflarestorage.com`. |
| `STORAGE_REGION` | Khi dùng `s3` | `auto` | Region của S3/R2. |
| `STORAGE_ACCESS_KEY_ID` | Khi dùng `s3` | — | Access Key ID S3/R2. |
| `STORAGE_SECRET_ACCESS_KEY` | Khi dùng `s3` | — | Secret Access Key S3/R2. |
| `STORAGE_PUBLIC_BASE_URL` | Khuyến nghị | — | CDN domain công khai nếu muốn Kling đọc trực tiếp không qua proxy token. |
| `BLOB_READ_WRITE_TOKEN` | Khi dùng `vercel-blob` | — | Token đọc/ghi của Vercel Blob Store. |
| `NETLIFY_SITE_ID` / `NETLIFY_AUTH_TOKEN` | Khi dùng `netlify-blobs` ngoài runtime Netlify | — | Trên Netlify Functions có sẵn `NETLIFY_BLOBS_CONTEXT` tự động. |
| `AUTH_SECRET` | Bắt buộc ở Prod | Dev ephemeral | Secret HMAC-SHA256 tối thiểu 16–64 ký tự (`openssl rand -hex 32`) ký session cookie, signed URLs và webhook token. |
| `ADMIN_EMAIL` | Không | `admin@studio.local` | Email tài khoản quản trị mặc định (hỗ trợ tự sửa lỗi chính tả `ADMIN_EMAI`). |
| `ADMIN_INITIAL_PASSWORD` | Khuyến nghị | — | Mật khẩu khởi tạo/đồng bộ admin tự động (`>= 8` ký tự). |
| `CRON_SECRET` | Khuyến nghị | — | Bearer secret bảo vệ endpoint `/api/jobs/tick`. |
| `MAX_IMAGE_COUNT` | Không | `10` | Trần số ảnh mỗi tác vụ (`1..10`). |
| `MAX_VIDEO_COUNT` | Không | `4` | Trần số biến thể video mỗi tác vụ (`1..4`, tổng sub-task tối đa `16`). |
| `MAX_CONCURRENT_IMAGE_JOBS` | Không | `3` | Giới hạn job ảnh chạy song song mỗi user. |
| `MAX_CONCURRENT_VIDEO_JOBS` | Không | `2` | Giới hạn job video chạy song song mỗi user. |
| `JOB_POLL_INTERVAL_MS` | Không | `10000` | Chu kỳ polling Kling (ms). |
| `JOB_MAX_RETRIES` | Không | `2` | Số lần retry tự động (`0..5`, hỗ trợ đặt `0` để tắt retry tự động). |
| `MAX_UPLOAD_SIZE_MB` | Không | `20` | Dung lượng tối đa mỗi file upload (MB). |
| `ATLAS_DEV_REMOTE_FALLBACK` | Không | `true` | Cho phép tải ảnh gốc `RuiC-PoseAtlas` qua SSRF proxy khi chưa mirror lên storage riêng. |
| `ALLOW_LOCAL_PERSISTENCE` | Không | `false` | Chỉ đặt `true` trên VPS Node.js có gắn ổ đĩa bền vững nếu muốn dùng `local-fs` / `sqlite-local` ở `APP_ENV=production`. |
| `CF_D1_DATABASE_ID` | Khi chạy preflight CI Cloudflare | — | Cho phép truyền UUID thật của D1 database cho `scripts/deploy-check.mjs` nếu chưa ghi trực tiếp vào `wrangler.jsonc`. |
