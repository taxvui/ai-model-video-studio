# Khắc phục Lỗi Thường Gặp (Troubleshooting — Bước 15)

## 1. Lỗi `GEMINI_API_KEY is not configured` (HTTP 503)
- **Nguyên nhân**: Biến `GEMINI_API_KEY` chưa được thiết lập ở server ENV hoặc chưa redeploy sau khi thêm biến.
- **Cách xử lý**: Đặt `GEMINI_API_KEY` vào `.env.local` (local) hoặc ENV/Secrets của Vercel/Netlify/Cloudflare, khởi động lại server hoặc redeploy, rồi kiểm tra tại `/settings/api`.

## 2. Lỗi `8K` hoặc PNG không khả dụng
- **Nguyên nhân**: Model `gemini-3-pro-image` hỗ trợ tối đa `4K`. Chỉ `gemini-nano-banana-3` (Paid Tier) mới hỗ trợ độ phân giải `8K` qua `v1beta`.
- **Cách xử lý**: Chọn model `gemini-nano-banana-3` ở Bước 6 hoặc giữ độ phân giải `1K`/`2K`/`4K`.

## 3. Lỗi Kling rejected `image` URL khi chạy Localhost
- **Nguyên nhân**: Máy chủ Kling AI ở Singapore không thể tải ảnh First Frame từ `http://localhost:3000/...`.
- **Cách xử lý**: Cấu hình `STORAGE_PROVIDER=s3` (Cloudflare R2 / S3 công khai) hoặc dùng Cloudflare Tunnel / ngrok đặt làm `APP_URL=https://...`.

## 4. Ảnh `portrait/img/*.png` báo thiếu khi chạy `atlas:audit`
- **Nguyên nhân**: Repository `RuiC-PoseAtlas` không commit các file PNG khuôn mặt trong Git mà cung cấp liên kết gốc CC0 1.0 trong `data/faces.json`.
- **Cách xử lý**: Chạy `npm run atlas:mirror -- --kind=face --limit=100` để tải về storage riêng của bạn, hoặc bật `ATLAS_DEV_REMOTE_FALLBACK=true` trong `.env.local` khi phát triển.

## 5. Lỗi `AUTH_SECRET is required in production`
- **Nguyên nhân**: Chạy ở `APP_ENV=production` nhưng thiếu `AUTH_SECRET`.
- **Cách xử lý**: Tạo secret bằng `openssl rand -hex 32` và thêm vào ENV/Secrets.
