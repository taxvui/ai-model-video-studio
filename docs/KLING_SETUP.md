# Hướng dẫn Thiết lập Kling AI Video API (Bước 2)

## 1. Lấy Kling API Key
1. Đăng nhập cổng nhà phát triển Kling AI Open Platform (`https://app.klingai.com/global/dev/api-key` hoặc cổng khu vực Singapore).
2. Nạp credit API và tạo **API Key** (hoặc cặp **Access Key** + **Secret Key**).

## 2. Cấu hình vào Server ENV
- **Cách A — Dùng Bearer API Key trực tiếp**:
  ```env
  KLING_API_KEY=<YOUR_KLING_API_KEY>
  KLING_API_BASE_URL=https://api-singapore.klingai.com
  KLING_VIDEO_MODEL=kling-4.0
  ```
- **Cách B — Dùng Access Key + Secret Key (Ký JWT HS256 tự động bằng Web Crypto)**:
  ```env
  KLING_ACCESS_KEY=<YOUR_ACCESS_KEY>
  KLING_SECRET_KEY=<YOUR_SECRET_KEY>
  KLING_API_BASE_URL=https://api-singapore.klingai.com
  ```

## 3. Yêu cầu URL Ảnh Đầu vào & Webhook
- Khi chạy **Image-to-Video**, Kling máy chủ cần tải được ảnh First Frame / Last Frame qua HTTPS công khai.
- Trên local (`localhost`), hãy đặt `STORAGE_PROVIDER=s3` (trỏ tới R2/S3 công khai) hoặc cấu hình tunnel HTTPS làm `APP_URL` để `/api/media/kling-input/[token]` truy cập được từ Internet.
- Khi `APP_URL` dùng HTTPS công khai, hệ thống tự động gửi `callback_url` tới `/api/webhooks/kling?token=...` song song với cơ chế polling `/api/jobs/tick`.

## 4. Kiểm tra kết nối
Mở **Cài đặt API** (`/settings/api`) → nhấn **Kiểm tra kết nối** tại thẻ **Kling AI Video API**.
