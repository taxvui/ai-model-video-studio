# API Reference

Tất cả các endpoint dưới đây yêu cầu session cookie `studio_session` hợp lệ (`HttpOnly`, `SameSite=Lax`, `Secure` trên HTTPS), trừ `/api/auth/*`, `/api/media/[...key]` (dùng signed token), `/api/media/kling-input/[token]` và `/api/webhooks/kling` (dùng signed HMAC token ràng buộc `jobId`).

## Authentication
- `GET /api/auth/me` — Kiểm tra phiên đăng nhập và trạng thái bootstrap admin.
- `POST /api/auth/login` — `{ mode: "login" | "setup", email, password, name? }`.
- `POST /api/auth/logout` — Xóa session trong DB và hủy cookie phiên.

## Catalog, Uploads & Media
- `GET /api/overview` — Thống kê dashboard và trạng thái cấu hình an toàn.
- `GET /api/atlas?kind=face|model|outfit|pose&search=&hairKey=&colorKey=&materialKey=&seasonKey=&poseAction=&page=1`
- `POST /api/uploads` — Multipart upload (hỗ trợ header `x-upload-id` idempotent và `x-content-sha256` kiểm tra toàn vẹn, magic-byte PNG/JPEG/WebP, `MAX_UPLOAD_SIZE_MB`).
- `POST /api/uploads/chunk?uploadId=&chunkIndex=&totalChunks=&sha256=` — Tải từng phân mảnh nhị phân (≤ 3.8 MB/chunk) kèm xác thực SHA-256 cho ảnh lớn trên serverless.
- `POST /api/uploads/complete` — Ghép chunk (`mode: "chunks"`) hoặc xác nhận file presigned (`mode: "presigned"`), kiểm tra magic-byte + SHA-256, chống tạo trùng asset khi retry và tự động xóa file orphan nếu binary không hợp lệ.
- `POST /api/uploads/presign` — Trả URL presigned `PUT` có thời hạn khi dùng S3/R2.
- `GET /api/media/[...key]?token=...` — Đọc/tải media riêng tư qua signed URL có thời hạn.

## Characters & Products (Có Kiểm Tra Ownership `asset:*`)
- `GET / POST /api/characters` & `GET / PATCH / DELETE /api/characters/[id]` — Trả `403` nếu tham chiếu `asset:*` thuộc user khác.
- `GET / POST /api/products` & `PATCH / DELETE /api/products/[id]` — Trả `403` nếu `referenceAssetIds` thuộc user khác.

## Prompt Composer & Video Ideas
- `POST /api/prompt/compose` — Trả về `structuredJson`, `finalPromptText`, `orderedReferenceRefs`, `warnings`.
- `POST /api/ideas/generate` — Sinh >= 5 ý tưởng 18 trường + Storyboard 3–6 cảnh bằng Gemini Text model.
- `GET /api/ideas` & `PATCH / DELETE /api/ideas/[id]`
- `GET / POST /api/collections` & `GET / POST /api/collections/[id]`

## Async Jobs, Gemini & Kling Cloud History & Webhooks
- `POST /api/jobs/image` — Khởi tạo tác vụ tạo ảnh đa nền tảng **Google Gemini** (`gemini-3-pro-image`, `gemini-nano-banana-3`, `gemini-nano-banana-2.1`, `gemini-3.1-flash-lite-image`) hoặc **Kling AI Image** (`kling-image-4.0`, `kling-v3-omni-image`, `kling-v2-1`, `kling-v1-5`), kiểm tra ownership `asset:*`, trả `202 Accepted` (hoặc `200 OK` đồng bộ trên zero-DB serverless).
- `POST /api/jobs/video` — Khởi tạo tác vụ tạo video đa nền tảng **Kling AI** (`kling-4.5-preview`, `kling-4.0`, `kling-3.0-omni`, 228 Effect Templates...) hoặc **Google Gemini & Veo** (`gemini-omni-1.2-flash` qua background Interactions v1beta, `veo-3.1-generate-001` & `veo-3.1-fast-generate-001` qua `:predictLongRunning`) theo kế hoạch xác thực `buildVerifiedVideoRenderPlan` (`<= 16` sub-tasks/job), trả `202 Accepted`.
- `GET /api/jobs` — Danh sách lịch sử có lọc (`jobType`, `model`, `status`, `dateFrom`) & phân trang.
- `GET / DELETE /api/jobs/[id]` — Trạng thái chi tiết (bao gồm `errorCode: "PARTIAL_RESULT"`, `options.completionState`, `mergedVideos`) & kích hoạt poll Kling nếu đến hạn.
- `POST /api/jobs/[id]/cancel` — Hủy job đang chạy.
- `POST /api/jobs/[id]/retry` — Thử lại **idempotent tại chỗ** chỉ những phân cảnh/ảnh bị lỗi (giữ nguyên các clip/ảnh đã xong, không tạo task trùng; truyền `?clone=1` trên job đã `completed` nếu muốn nhân bản job mới).
- `POST /api/jobs/bulk-delete` — `{ ids: string[] }`.
- `POST /api/jobs/tick` — Endpoint cho Cron worker quét các job đến hạn hoặc bị treo.
- `POST /api/webhooks/kling?token=...` — Callback từ Kling AI; từ chối `403` nếu token hết hạn hoặc `token.jobId` không khớp với job sở hữu `taskId`.
- `GET /api/gemini/history?deep=0|1&lookupId=...`, `GET /api/gemini/media-proxy` & `POST /api/gemini/history/import` — Lấy toàn bộ danh sách ảnh & video từ tài khoản Google Gemini API (`files.list` + `interactions.get` + kho GenerateContent tại Studio), stream qua server proxy (không lộ `GEMINI_API_KEY`, hỗ trợ HTTP Range) và lưu trữ vĩnh viễn về Storage của Studio.
- `GET /api/kling/history?deep=0|1`, `GET /api/kling/media-proxy` & `POST /api/kling/history/import` — Đồng bộ và lưu trữ vĩnh viễn lịch sử ảnh/video từ tài khoản Kling API về Storage của Studio.

## Settings & Diagnostics
- `GET /api/settings/status` — Trả trạng thái cấu hình (không bao giờ chứa giá trị secret).
- `POST /api/settings/test-connection` — `{ target: "gemini" | "kling" | "database" | "storage" | "all" }` (kiểm tra chuyên sâu `keyValid`, `modelAvailable`, `routeSupported` cho Gemini).
- `GET / POST / PATCH /api/settings/users` — Quản lý người dùng (chỉ `admin`).
