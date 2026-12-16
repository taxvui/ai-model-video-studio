# Hướng dẫn Thiết lập Kling AI Video API (Bước 2)

## 1. Lấy Kling API Key
1. Đăng nhập cổng nhà phát triển quốc tế Kling AI Open Platform (`https://app.klingai.com/global/dev/api-key` — máy chủ khu vực Singapore `https://api-singapore.klingai.com`).
2. Mua gói tài nguyên API (**Resource Pack Units** — lưu ý tách biệt với gói thành viên web `klingai.com`) và tạo **API Key** (`KLING_API_KEY`).

## 2. Cấu hình vào Server ENV
Khai báo `KLING_API_KEY` và `KLING_API_BASE_URL=https://api-singapore.klingai.com`:

```env
KLING_API_KEY=<YOUR_KLING_API_KEY>
KLING_API_BASE_URL=https://api-singapore.klingai.com
KLING_VIDEO_MODEL=kling-4.0
KLING_IMAGE_MODEL=kling-4.0
KLING_ENABLE_WEBHOOK=true
```
*(Nếu cổng tài khoản cấp cặp khóa dạng `<AccessKey>:<SecretKey>` trong `KLING_API_KEY`, adapter server-side tự động ký JWT `HS256` bằng Web Crypto).*

## 3. Các Endpoint & Chế độ Hỗ trợ
`KlingVideoProvider` đối chiếu schema chính xác cho từng model và chế độ:
- **Modern Path-Versioned API**:
  - `POST /image-to-video/{slug}` (`kling-4.0` 3–30s 4K HDR + Middle Keyframes; `kling-4.5-preview` 3–45s; `kling-3.0` 3–15s Multi-shot & Native Audio; `kling-2.6`).
  - `POST /text-to-video/{slug}`.
  - `POST /omni-video/{slug}` (`kling-4.0`, `kling-4.0-flash`, `kling-3.0-omni`, `kling-o1`) — gắn đồng thời Khuôn mặt, Trang phục, Sản phẩm và Keyframes.
  - Truy vấn trạng thái qua `GET /tasks?task_ids={id}` và quét lịch sử qua `POST /tasks` (timestamp chuỗi) kết hợp `/v1/*`.
- **Kling Video Effects Center (`POST /v1/videos/effects`)**:
  - Danh mục đã kiểm toán nguồn gốc (`219` mẫu xác thực trong schema enum `video-effects.md`: `204` mẫu 1 ảnh + `15` mẫu 2 ảnh ghép đôi, cùng `9` mẫu Showcase mới được gắn nhãn `SHOWCASE`).
  - Mỗi task hiệu ứng có thời lượng chuẩn `5 giây`. Khi người dùng chọn tổng thời lượng tới `60 giây` (ví dụ 1 hiệu ứng + 60s), cả frontend và backend đều thống nhất lập kế hoạch xác thực `12 task × 5s` (tối đa `16 sub-tasks/job`, không bao giờ cắt ngầm tác vụ).
  - Các mẫu **2 Ảnh Ghép Đôi (`dual`)** bắt buộc chọn ảnh nhân vật thứ 2 (hoặc bật rõ tùy chọn tự nhân đôi First Frame).
- **Chính sách Không Fallback Thiếu An Toàn**:
  - Adapter **không bao giờ** tự động fallback từ endpoint hiện đại sang legacy `/v1/videos/*` khi gặp lỗi xác thực (`401/403/1002`), lỗi tham số (`1200`), giới hạn tần suất (`429`), hoặc khi yêu cầu dùng tính năng hiện đại (`omni`, `>15s`, `middleFrames`, `4k`, `hdr`).

## 4. Ảnh Đầu vào, Polling & Webhook Bảo mật
- Adapter ưu tiên truyền ảnh PNG/JPEG dưới dạng Base64 chuẩn hóa (≤ 10 MB) trực tiếp tới Kling để hoạt động ổn định ngay cả khi site bật tường lửa/SSO, hoặc cấp URL đọc tạm thời có chữ ký.
- Khi `KLING_ENABLE_WEBHOOK=true` và `APP_URL` dùng HTTPS công khai, hệ thống ký token HMAC ràng buộc chặt `jobId` cho `/api/webhooks/kling?token=...` (chống tái sử dụng chéo token giữa các job) song song với cơ chế polling idempotent.
