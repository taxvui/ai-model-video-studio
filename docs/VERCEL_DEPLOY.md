# Hướng dẫn Triển khai trên Vercel (Ưu tiên 100% Miễn phí — Free Hobby)

> Xem thêm bản so sánh khả năng giữa các nền tảng tại [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).

## 1. Chế độ 100% Miễn phí Mặc định (Zero-Config Free Hobby — Không cần gắn Database / Storage trả phí)
Ứng dụng chỉ đóng vai trò điều phối gọi **Gemini API** và **Kling API**, nên trên gói **Vercel Hobby ($0/tháng)** bạn **KHÔNG bắt buộc** phải mua hay gắn thêm Database hoặc Storage bên ngoài:
- **Chỉ cần cấu hình tối thiểu**:
  - `GEMINI_API_KEY=<key-gemini>`
  - `KLING_API_KEY=<key-kling>`
  - *(Khuyến nghị)* `ADMIN_EMAIL=admin@studio.local` & `ADMIN_INITIAL_PASSWORD=<mật-khẩu-tối-thiểu-8-ký-tự>` (nếu bỏ trống, tài khoản đầu tiên bạn nhập trên trang `/login` sẽ tự động trở thành Admin).
- **Cơ chế tự động miễn phí**:
  - **Phiên đăng nhập xuyên suốt Serverless**: Tự động dẫn xuất khóa ký HMAC 256-bit cố định theo deployment và tự đồng bộ phiên giữa mọi Lambda instance (không bị văng đăng nhập).
  - **Database & Thư viện 3.194 mẫu**: Tự động dùng SQLite tạm thời trên `/tmp` (hoặc bộ lưu JSON dự phòng trên Node 20) kèm nạp sẵn 3.194 mẫu RuiC-PoseAtlas từ CDN chính thức.
  - **Ảnh & Video**: Ảnh gửi sang Kling qua Base64 trực tiếp; video hoàn tất phát trực tiếp từ CDN Kling qua proxy an toàn + hỗ trợ đồng bộ toàn bộ lịch sử từ Kling API (`/history` → **Kling Cloud Sync**).

## 2. (Tùy chọn) Gắn thêm dịch vụ Miễn phí $0 trên Vercel để lưu lịch sử lâu dài qua Cold Start
Nếu muốn lưu vĩnh viễn lịch sử/ảnh tải lên mà vẫn **100% miễn phí ($0)**:
- **Database miễn phí**: Vào tab **Storage → Connect Database → chọn Neon (gói Free $0)** hoặc **Supabase (gói Free $0)**. Hệ thống tự nhận `DATABASE_URL` / `POSTGRES_URL` / `*_POSTGRES_URL` và tự tạo toàn bộ 11 bảng + 3.194 mẫu ngay lần đăng nhập đầu tiên.
- **Storage miễn phí**: Vào tab **Storage → Connect Store → chọn Vercel Blob (gói Hobby Free $0)** (`BLOB_READ_WRITE_TOKEN`) hoặc Cloudflare R2 Free.

## 3. Lưu ý về Cron & Upload trên Vercel Hobby
- **Vercel Cron (`0 3 * * *`)**: Tương thích sẵn gói Vercel Hobby miễn phí (1 lần/ngày); video Kling vẫn cập nhật thời gian thực nhờ **Auto Kling HTTPS Webhook** + **Adaptive Studio Heartbeat** trên giao diện.
- **Upload ảnh lớn**: Tự động tối ưu và chia nhỏ từng phân mảnh ≤ 2.2 MB để không vượt giới hạn 4.5 MB của Vercel Functions.
