# Hướng dẫn Cài đặt & Khởi chạy Local (Bước 1–3, 7–9, 11–14)

## Yêu cầu hệ thống
- Node.js `>= 22.x` (có sẵn `node:sqlite` cho chế độ phát triển local zero-config).
- `npm >= 10` và `git`.

## Bước 1: Cài đặt phụ thuộc chuẩn xác
```bash
npm ci
```
*(Hoặc `npm install` khi phát triển mới).*

## Bước 2: Cấu hình biến môi trường Local
```bash
cp .env.example .env.local
```
Điền trong `.env.local`:
- `GEMINI_API_KEY=<your-gemini-api-key>` (xem [GEMINI_SETUP.md](./GEMINI_SETUP.md))
- `KLING_API_KEY=<your-kling-api-key>` (xem [KLING_SETUP.md](./KLING_SETUP.md))
- `AUTH_SECRET=<chuỗi-ngẫu-nhiên-64-ký-tự>`
- `ADMIN_EMAIL=admin@studio.local`
- `ADMIN_INITIAL_PASSWORD=<mật-khẩu-ít-nhất-8-ký-tự>`

> Tuyệt đối không đặt API key vào biến có tiền tố `NEXT_PUBLIC_`.

## Bước 3: Khởi tạo Database & Chạy Migration
- **Local SQLite (mặc định ở `APP_ENV=development` khi để trống `DATABASE_URL`)**:
  ```bash
  npm run db:migrate
  ```
- **PostgreSQL**: điền `DATABASE_URL=postgresql://...` trong `.env.local` rồi chạy:
  ```bash
  npm run db:migrate
  ```

## Bước 4: Nạp & Kiểm toán Dữ liệu `RuiC-PoseAtlas`
```bash
npm run atlas:import
npm run atlas:audit
```
Để sao chép ảnh về Storage riêng trước khi lên Production:
```bash
npm run atlas:mirror -- --kind=face --thumbs-only --limit=100
```

## Bước 5: Chạy Kiểm thử & Khởi động Server
```bash
npm run lint
npm run typecheck
npm run test
npm run dev
```
Để chạy kiểm thử trình duyệt Playwright E2E (sử dụng mock API an toàn, không tiêu tốn credit thật):
```bash
npx playwright install chromium
npm run build
npm run test:e2e
```
