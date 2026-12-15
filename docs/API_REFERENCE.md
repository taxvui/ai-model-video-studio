# API Reference

Tất cả các endpoint dưới đây yêu cầu session cookie `studio_session` hợp lệ (trừ `/api/auth/*`, `/api/media/kling-input/[token]` và `/api/webhooks/kling`).

## Authentication
- `GET /api/auth/me` — Kiểm tra phiên đăng nhập và trạng thái bootstrap admin.
- `POST /api/auth/login` — `{ mode: "login" | "setup", email, password, name? }`.
- `POST /api/auth/logout` — Hủy phiên.

## Catalog, Uploads & Media
- `GET /api/overview` — Thống kê dashboard và trạng thái provider.
- `GET /api/atlas?kind=face|model|outfit|pose&search=&hairKey=&colorKey=&materialKey=&seasonKey=&poseAction=&page=1`
- `POST /api/uploads` — Multipart upload có kiểm tra magic-byte PNG/JPEG/WebP và `MAX_UPLOAD_SIZE_MB`.
- `POST /api/uploads/presign` — Trả URL presigned `PUT` (khi dùng S3/R2) để upload trực tiếp.
- `GET /api/media/[...key]?token=...` — Tải/hiển thị media qua signed URL có thời hạn.

## Characters & Products
- `GET / POST /api/characters` & `GET / PATCH / DELETE /api/characters/[id]`
- `GET / POST /api/products` & `PATCH / DELETE /api/products/[id]`

## Prompt Composer & Video Ideas
- `POST /api/prompt/compose` — Trả về `structuredJson`, `finalPromptText`, `orderedReferenceRefs`, `warnings`.
- `POST /api/ideas/generate` — Sinh >= 5 ý tưởng 18 trường + Storyboard 3–6 cảnh bằng Gemini Text model.
- `GET /api/ideas` & `PATCH / DELETE /api/ideas/[id]`
- `GET / POST /api/collections` & `GET / POST /api/collections/[id]`

## Async Jobs & Webhooks
- `POST /api/jobs/image` — Khởi tạo tác vụ Gemini (`image` hoặc `image_series`), trả `202 Accepted`.
- `POST /api/jobs/video` — Khởi tạo tác vụ Kling (`image2video` hoặc `text2video`), trả `202 Accepted`.
- `GET /api/jobs` — Danh sách lịch sử có lọc (`jobType`, `model`, `status`, `dateFrom`) & phân trang.
- `GET / DELETE /api/jobs/[id]` — Trạng thái chi tiết & kích hoạt poll Kling nếu đến hạn.
- `POST /api/jobs/[id]/cancel` & `POST /api/jobs/[id]/retry`
- `POST /api/jobs/bulk-delete` — `{ ids: string[] }`.
- `POST /api/jobs/tick` — Endpoint cho Cron worker tiến hành polling các job đang chạy.
- `POST /api/webhooks/kling?token=...` — Callback xác thực HMAC từ Kling AI.

## Settings & Diagnostics
- `GET /api/settings/status` — Trả trạng thái cấu hình không chứa secrets.
- `POST /api/settings/test-connection` — `{ target: "gemini" | "kling" | "database" | "storage" | "all" }`.
- `GET / POST / PATCH /api/settings/users` — Quản lý người dùng (chỉ `admin`).
