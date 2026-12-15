# Hướng dẫn Thiết lập Kling AI Video API (Bước 2)

## 1. Lấy Kling API Key
1. Đăng nhập cổng nhà phát triển quốc tế Kling AI Open Platform (`https://app.klingai.com/global/dev/api-key` — máy chủ khu vực Singapore `https://api-singapore.klingai.com`).
2. Nạp credit API và tạo **API Key** (`KLING_API_KEY`).

## 2. Cấu hình vào Server ENV
Chỉ cần khai báo duy nhất `KLING_API_KEY` và `KLING_API_BASE_URL=https://api-singapore.klingai.com`:
```env
KLING_API_KEY=<YOUR_KLING_API_KEY>
KLING_API_BASE_URL=https://api-singapore.klingai.com
KLING_VIDEO_MODEL=kling-4.0
KLING_IMAGE_MODEL=kling-4.0
```
*(Nếu cổng tài khoản của bạn cấp cặp khóa ghép dạng `<AccessKey>:<SecretKey>` trong một chuỗi `KLING_API_KEY`, adapter server-side cũng tự động nhận diện để ký JWT `HS256` mà không cần thêm biến phụ).*

## 3. Yêu cầu URL Ảnh Đầu vào & Webhook
- Khi chạy **Image-to-Video**, máy chủ Kling Singapore cần tải được ảnh First Frame / Last Frame qua HTTPS công khai.
- Trên local (`localhost`), hãy đặt `STORAGE_PROVIDER=s3` (trỏ tới R2/S3 công khai) hoặc cấu hình tunnel HTTPS làm `APP_URL` để `/api/media/kling-input/[token]` truy cập được từ Internet.
- Khi `APP_URL` dùng HTTPS công khai, hệ thống tự động ký `callback_url` bằng `AUTH_SECRET` gửi tới `/api/webhooks/kling?token=...` song song với cơ chế polling `/api/jobs/tick`.

## 4. Kiểm tra kết nối
Mở **Cài đặt API** (`/settings/api`) → nhấn **Kiểm tra kết nối** tại thẻ **Kling AI Video API**.
