# Hướng dẫn Triển khai trên Cloudflare Workers + D1 + R2 (Bước 6–14)

> Xem thêm bản đối chiếu đầy đủ 4 nền tảng, cấu hình CORS và giới hạn từng môi trường tại [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).

Ứng dụng chạy native trên Cloudflare Workers (`workerd`) qua **`vinext`** (`vite.config.ts`), `cloudflare.config.ts` và `wrangler.jsonc`, đã được kiểm tra cô lập hoàn toàn các API Node không tương thích (`node:fs`, `node:sqlite`, `child_process`, v.v.).

## 1. Tạo D1 Database & R2 Bucket (Bắt buộc thay `database_id` thật)
```bash
npx wrangler login
npx wrangler d1 create ai-model-video-studio-db
npx wrangler r2 bucket create ai-model-video-studio-media
```
Mở `wrangler.jsonc` và **thay giá trị placeholder `00000000-0000-0000-0000-000000000000`** bằng UUID `database_id` thật mà Cloudflare vừa cấp (hoặc xuất biến `CF_D1_DATABASE_ID` trên CI).

> **Preflight Bảo vệ**: Lệnh `npm run preflight:cloudflare` và `npm run deploy:cloudflare` sẽ **từ chối deploy ngay lập tức** nếu `database_id` vẫn là chuỗi placeholder toàn số `0`, thiếu binding `DB` / `STORAGE_BUCKET`, thiếu file migration `migrations/d1/*.sql`, thiếu Cron Trigger hoặc chứa secret plaintext trong `wrangler.jsonc`.

Áp dụng migration lên D1 remote:
```bash
npx wrangler d1 migrations apply ai-model-video-studio-db --remote
```

## 2. Cấu hình Secrets trên Cloudflare Workers (Không lưu vào Git)
Tuyệt đối không ghi API key hoặc mật khẩu vào `wrangler.jsonc`. Đặt qua Cloudflare Secret Store:
```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put KLING_API_KEY
npx wrangler secret put AUTH_SECRET
npx wrangler secret put ADMIN_INITIAL_PASSWORD
npx wrangler secret put CRON_SECRET
```
Đặt các biến cấu hình không nhạy cảm trong Cloudflare Dashboard (**Workers & Pages → Settings → Variables and Secrets**):
- `APP_ENV=production`
- `APP_URL=https://<your-worker-or-custom-domain>`
- `ADMIN_EMAIL=admin@your-domain.com`
- `GEMINI_IMAGE_MODEL=gemini-3-pro-image`
- `GEMINI_TEXT_MODEL=gemini-3.1-flash-lite`
- `KLING_API_BASE_URL=https://api-singapore.klingai.com`
- `KLING_VIDEO_MODEL=kling-4.0`
- `KLING_ENABLE_WEBHOOK=true`
- `STORAGE_PROVIDER=r2-binding`

## 3. Chạy Preflight, Build & Deploy
```bash
npm run preflight:cloudflare
npm run deploy:cloudflare
```
*(Tương đương chạy kiểm tra nghiêm ngặt `scripts/deploy-check.mjs --target=cloudflare --deploy`, build bundle `vinext` và deploy qua `wrangler`).*

## 4. Kiểm tra sau Deploy
1. Vào `/settings/api` → nhấn **Kiểm tra tất cả** để xác nhận **D1 (`DB`)**, **R2 (`STORAGE_BUCKET`)**, **Gemini** (`keyValid`, `modelAvailable`, `routeSupported`) và **Kling** đều báo xanh.
2. Cron Trigger `*/1 * * * *` kết hợp Webhook `/api/webhooks/kling` tự động đẩy tiến trình job nền và thu hồi các tác vụ bị ngắt giữa chừng.
