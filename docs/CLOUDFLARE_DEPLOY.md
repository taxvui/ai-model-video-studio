# Hướng dẫn Triển khai trên Cloudflare Workers + D1 + R2 (Bước 6–14)

> Xem thêm bản đối chiếu đầy đủ 4 nền tảng, cấu hình CORS và checklist nghiệm thu 10 bước tại [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).

Ứng dụng hỗ trợ chạy native trên Cloudflare Workers (`workerd`) thông qua **`vinext`** (`vite.config.ts`), `cloudflare.config.ts` và `wrangler.jsonc` mà không dùng API Node không tương thích.

## 1. Tạo D1 Database & R2 Bucket (Bước 7–9)
```bash
npx wrangler d1 create ai-model-video-studio-db
npx wrangler r2 bucket create ai-model-video-studio-media
```
Cập nhật `database_id` vào `wrangler.jsonc`, sau đó chạy migration D1:
```bash
npx wrangler d1 migrations apply ai-model-video-studio-db --remote
```
Để nạp catalog `RuiC-PoseAtlas` lên D1 hoặc mirror ảnh lên R2, sử dụng script import/mirror hoặc đồng bộ bucket `ai-model-video-studio-media`.

## 2. Cấu hình Secrets trên Cloudflare Workers (Bước 6)
Không bao giờ lưu API key trong `wrangler.jsonc`. Hãy đặt qua `wrangler secret put`:
```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put KLING_API_KEY
npx wrangler secret put AUTH_SECRET
npx wrangler secret put ADMIN_INITIAL_PASSWORD
npx wrangler secret put CRON_SECRET
```
Đặt các biến không nhạy cảm (`APP_URL`, `APP_ENV=production`, `GEMINI_IMAGE_MODEL`, `KLING_VIDEO_MODEL`, `ADMIN_EMAIL`, `STORAGE_PROVIDER=r2-binding`) trong `[vars]` của `wrangler.jsonc` hoặc Cloudflare Dashboard.

## 3. Build & Deploy (Bước 10)
Ứng dụng hỗ trợ cấu hình chuẩn `cloudflare.config.ts` (cho `@cloudflare/vite-plugin` / `cf` / `vinext`) và `wrangler.jsonc` (cho `wrangler` CLI):
```bash
npm run build:cloudflare
npx @vinext/cloudflare deploy
```
Hoặc qua `cf` CLI:
```bash
npx cf deploy
```

## 4. Kiểm tra sau Deploy (Bước 11–14)
1. Kiểm tra logs & traces trong Cloudflare Workers Observability (đã bật sẵn trong `wrangler.jsonc`).
2. Vào `/settings/api` kiểm tra trạng thái **D1 Database**, **R2 Binding**, **Gemini API** và **Kling API**.
3. Cron trigger `*/1 * * * *` và webhook `/api/webhooks/kling` xử lý tác vụ video nền mà không giữ HTTP request mở.
