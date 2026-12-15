# Hướng dẫn Cài đặt & Khởi chạy Local (Bước 1–3, 7–9, 11–14)

## Yêu cầu hệ thống
- Node.js `>= 22.x` (khuyến nghị `24+` hoặc `26.x`, có sẵn `node:sqlite` cho chế độ local zero-config).
- `npm >= 10` và `git`.

## Bước 1: Cài đặt phụ thuộc
```bash
npm install
```

## Bước 2: Cấu hình biến môi trường Local (Step 3)
```bash
cp .env.example .env.local
```
Điền ít nhất:
- `GEMINI_API_KEY=<your-gemini-api-key>` (xem [GEMINI_SETUP.md](./GEMINI_SETUP.md))
- `KLING_API_KEY=<your-kling-api-key>` hoặc `KLING_ACCESS_KEY` + `KLING_SECRET_KEY` (xem [KLING_SETUP.md](./KLING_SETUP.md))
- `AUTH_SECRET=<chuỗi-ngẫu-nhiên-64-ký-tự>`
- `ADMIN_EMAIL=admin@studio.local`
- `ADMIN_INITIAL_PASSWORD=<mật-khẩu-ít-nhất-8-ký-tự>`

> Tuyệt đối không đặt API key vào biến có tiền tố `NEXT_PUBLIC_`.

## Bước 3: Khởi tạo Database & Chạy Migration (Step 7 & 9)
- **Local SQLite (mặc định nếu để trống `DATABASE_URL`)**:
  ```bash
  npm run db:migrate
  ```
- **PostgreSQL**: điền `DATABASE_URL=postgres://...` trong `.env.local` rồi chạy:
  ```bash
  npm run db:migrate
  ```

## Bước 4: Nạp & Kiểm tra Dữ liệu `RuiC-PoseAtlas` (Step 8)
```bash
npm run atlas:import
npm run atlas:audit
```
Lệnh `atlas:audit` kiểm tra các ảnh thiếu (ví dụ tập `portrait/img/*.png` vốn không được commit trong Git gốc của `RuiC-PoseAtlas`). Để sao chép ảnh về Storage riêng trước khi lên production:
```bash
npm run atlas:mirror -- --kind=face --thumbs-only --limit=100
```

## Bước 5: Chạy ứng dụng & Kiểm tra (Step 11–14)
```bash
npm run dev
```
1. Mở `http://localhost:3000/login` và đăng nhập bằng `ADMIN_EMAIL`.
2. Vào **Cài đặt API** (`/settings/api`) → bấm **Kiểm tra tất cả** để test Gemini, Kling, Database và Storage.
3. Vào **Tạo ảnh AI** (`/studio/image`) để tạo thử 1 ảnh (Step 12).
4. Vào **Ý tưởng quảng cáo** (`/studio/ideas`) → bấm **Đề xuất 5+ Ý tưởng Video** → bấm **Tạo video ngay** để test Kling (Step 13).
5. Theo dõi tiến trình polling/webhook trong **Lịch sử tác vụ** (`/history`) (Step 14).
