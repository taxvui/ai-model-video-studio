# AI Model & Video Studio

**AI Model & Video Studio** là ứng dụng web full-stack sản xuất hình ảnh người mẫu và video quảng cáo thương mại, kết hợp **Google Gemini API (`@google/genai` — định tuyến tự động GenerateContent API & Interactions API theo từng model)** để tạo ảnh người mẫu & tổng hợp kịch bản quảng cáo có cấu trúc, cùng **Kling AI Open Platform REST API** để dựng video, hiệu ứng (Effects Templates) và Storyreel tới 60 giây qua hàng đợi bất đồng bộ.

Hệ thống tích hợp sẵn danh mục **RuiC-PoseAtlas** (**3.194 mẫu**: `288` tư thế 5 góc nhìn, `1.407` trang phục, `893` khuôn mặt chính diện và `606` mẫu styling), hỗ trợ giao diện song ngữ **Tiếng Việt (mặc định) / English**, **Dark / Light mode**, và thiết kế theo kiến trúc **Adapter đa nền tảng** chạy nguyên bản trên **Cloudflare Workers + D1 + R2**, **Vercel**, **Netlify**, hoặc **VPS Node.js**.

---

## Tài liệu Hướng dẫn Nhanh

| Tài liệu | Nội dung chính |
|---|---|
| **[📘 Hướng dẫn Sử dụng Chi tiết (`docs/USER_GUIDE.md`)](./docs/USER_GUIDE.md)** | Sổ tay thao tác từ A–Z trên 11 menu: Thư viện Atlas, Character Consistency Engine, Wizard 6 bước tạo ảnh Gemini, AI Video Idea Generator 18 trường, Smart Crop/Pad & tạo video Kling. |
| **[🚀 Hướng dẫn Deploy Toàn diện (`docs/DEPLOYMENT_GUIDE.md`)](./docs/DEPLOYMENT_GUIDE.md)** | Hướng dẫn triển khai Production cầm tay chỉ việc cho **Cloudflare Workers + D1 + R2**, **Vercel**, **Netlify**, **VPS Ubuntu/PM2/Nginx**, cấu hình CORS S3/R2 và checklist nghiệm thu 10 bước. |
| [⚙️ Cài đặt Local (`docs/INSTALL.md`)](./docs/INSTALL.md) | Cài đặt môi trường phát triển trên máy cá nhân trong 5 phút. |
| [🔐 Biến môi trường (`docs/ENVIRONMENT.md`)](./docs/ENVIRONMENT.md) | Danh mục đầy đủ các biến ENV, giá trị mặc định và quy tắc bảo mật. |
| [✨ Thiết lập Gemini API (`docs/GEMINI_SETUP.md`)](./docs/GEMINI_SETUP.md) | Lấy `GEMINI_API_KEY`, cấu hình `GEMINI_API_BASE_URL=https://generativelanguage.googleapis.com` và phân biệt model 4K vs 8K. |
| [🎬 Thiết lập Kling API (`docs/KLING_SETUP.md`)](./docs/KLING_SETUP.md) | Cấu hình `KLING_API_KEY` cho endpoint Singapore `https://api-singapore.klingai.com` và Webhook tự động. |
| [☁️ Cloudflare Deploy (`docs/CLOUDFLARE_DEPLOY.md`)](./docs/CLOUDFLARE_DEPLOY.md) | Tóm tắt nhanh lệnh D1, R2, `cloudflare.config.ts` và `vinext`. |
| [▲ Vercel Deploy (`docs/VERCEL_DEPLOY.md`)](./docs/VERCEL_DEPLOY.md) | Tóm tắt cấu hình Vercel + PostgreSQL + Vercel Blob / S3. |
| [🌐 Netlify Deploy (`docs/NETLIFY_DEPLOY.md`)](./docs/NETLIFY_DEPLOY.md) | Tóm tắt cấu hình Netlify Next.js SSR + Presigned S3/R2. |
| [🏗️ Kiến trúc Hệ thống (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md) | Kiến trúc Adapter và luồng xử lý dữ liệu bất đồng bộ. |
| [🔌 API Reference (`docs/API_REFERENCE.md`)](./docs/API_REFERENCE.md) | Đặc tả toàn bộ REST API endpoints của hệ thống. |
| [💰 Kiểm soát Chi phí (`docs/COST_CONTROL.md`)](./docs/COST_CONTROL.md) | Concurrency caps, hộp thoại xác nhận batch, idempotency và rate limiting. |
| [🛠️ Khắc phục Sự cố (`docs/TROUBLESHOOTING.md`)](./docs/TROUBLESHOOTING.md) | Chẩn đoán và xử lý các lỗi thường gặp. |
| **[🛡️ Báo cáo Production Audit (`docs/PRODUCTION_AUDIT_REPORT.md`)](./docs/PRODUCTION_AUDIT_REPORT.md)** | Kết quả kiểm toán toàn diện, lỗi đã khắc phục, ma trận kiểm thử, giới hạn nền tảng và checklist nghiệm thu Production. |

---

## Kiến trúc Hệ thống

```mermaid
flowchart TB
    subgraph Client["AI Creative Studio UI (Next.js App Router — VI / EN, Dark / Light)"]
        Libraries["4 Thư viện: Người mẫu / Khuôn mặt / Trang phục / Tư thế"]
        ImageWiz["Tạo ảnh Gemini (Wizard 6 bước + Prompt Composer + Series 4-10 ảnh)"]
        IdeaStudio["Ý tưởng quảng cáo AI (18 trường + Storyboard 3-6 cảnh + Thư viện SP)"]
        VideoWiz["Tạo video Kling (I2V / T2V + Smart Crop/Pad không méo ảnh)"]
        HistoryAdmin["Lịch sử tác vụ + Cài đặt API (Test Connection) + RBAC"]
    end

    subgraph Server["Server Runtime (Web Standard APIs — Zero Client Secret Exposure)"]
        Security["PBKDF2 + HMAC Session Auth | Zod | Rate Limit | Magic-Byte | SSRF Guard"]
        Composer["Structured Prompt Composer & Model Capability Matrix"]
        JobEngine["Async Job Engine (8 trạng thái, Idempotency, Concurrency, Polling & Webhook)"]
    end

    subgraph Adapters["Pluggable Multi-Cloud Adapters"]
        Gemini["GeminiImageProvider & GeminiTextProvider (@google/genai Interactions)"]
        Kling["KlingVideoProvider (Bearer / WebCrypto HS256 JWT)"]
        DB[("Database: Cloudflare D1 | PostgreSQL | Local node:sqlite")]
        Store[("Storage: Cloudflare R2 | AWS S3 SigV4 | Vercel Blob | Netlify Blobs | Local FS")]
    end

    Client --> Security
    Security --> Composer
    Security --> JobEngine
    Composer --> Gemini
    JobEngine --> Gemini
    JobEngine --> Kling
    JobEngine --> DB
    JobEngine --> Store
```

---

## Tính năng Nổi bật

1. **Prompt Composer & Bảo toàn Thương hiệu**:
   - Tổng hợp dữ liệu từ 6 bước chọn thành cấu trúc JSON chuẩn hóa và gắn nhãn vị trí từng ảnh tham chiếu (`primary_face`, `product`, `outfit`, `accessory`, `pose`, `character_approved`).
   - Giữ nguyên thiết kế, màu sắc, bao bì và chữ/logo sản phẩm; xử lý ảnh mannequin tư thế thuần là tham chiếu bố cục cơ thể trực quan (không phải dữ liệu keypoint OpenPose).
2. **Character Consistency Engine**:
   - Lưu Hồ sơ nhân vật (`Character Profile`) với khóa thuộc tính độc lập (`face`, `hair`, `outfit`, `style`), tái sử dụng ảnh kết quả đạt chuẩn làm tham chiếu phụ, thanh trượt so sánh trực quan và tạo **Series 4–10 ảnh** đồng bộ.
3. **Capability Matrix Trung thực**:
   - Tự động bật/khóa tỷ lệ khung hình, độ phân giải (`8K` chỉ mở khi chọn `gemini-nano-banana-3`), thời lượng (`5s–20s+`), `Native Audio`, `Multi-shot` và `Last Frame` theo đúng năng lực thực tế của model — đồng thời đo kích thước pixel thực từ header nhị phân PNG/JPEG/WebP của file trả về.
4. **AI Video Idea Generator (18 Trường + Storyboard)**:
   - Sinh tối thiểu 5 kịch bản video thương mại thuộc 12 nhóm quảng cáo dựa trên bộ tham chiếu hiện tại, không mâu thuẫn với trạng thái khóa trang phục/sản phẩm, đẩy 1 chạm sang trang tạo video Kling.
5. **Tạo Video Kling Bất đồng bộ & Smart Crop/Pad**:
   - Công cụ HTML5 Canvas **Đệm nền mờ (Blur Pad)** và **Cắt thông minh (Smart Crop)** giúp chuẩn hóa tỷ lệ ảnh đầu vào mà không kéo giãn người mẫu hay sản phẩm.
   - Không giữ kết nối HTTP chờ render: quản lý vòng đời 8 bước qua polling, Cron `/api/jobs/tick` và Webhook `/api/webhooks/kling`.
6. **Bảo mật Production**:
   - Không bao giờ lộ API key ra trình duyệt (`NEXT_PUBLIC_*`) hay lưu vào database; kiểm tra magic-byte file upload; chống SSRF khi tải media ngoại vi; Signed URL có thời hạn cho tài nguyên riêng tư; phân quyền `admin` / `creator` cô lập dữ liệu theo từng người dùng.

---

## Cấu trúc Thư mục

```text
├── cloudflare.config.ts        # Cấu hình Cloudflare Workers (cf / @cloudflare/vite-plugin)
├── wrangler.jsonc              # Cấu hình Wrangler CLI (D1, R2, Cron, Observability)
├── vercel.json                 # Cấu hình Vercel Functions & Cron
├── netlify.toml                # Cấu hình Netlify Next.js App Router SSR
├── next.config.ts              # Cấu hình Next.js 16
├── vite.config.ts              # Cấu hình vinext build cho Cloudflare Workers
├── vitest.config.ts            # Cấu hình Vitest
├── migrations/
│   ├── d1/0001_initial.sql     # Schema cho Cloudflare D1 & Local SQLite
│   └── postgres/0001_initial.sql # Schema cho PostgreSQL
├── scripts/
│   ├── db-migrate.mjs          # Chạy migration database
│   ├── import-pose-atlas.mjs   # Nạp 3.194 mẫu RuiC-PoseAtlas giữ nguyên metadata & license
│   ├── audit-atlas-assets.mjs  # Kiểm tra asset thiếu & đối chiếu kích thước byte
│   ├── mirror-atlas-to-storage.mjs # Sao chép ảnh Atlas về Storage riêng
│   └── deploy-check.mjs        # Kiểm tra bảo mật & build cả 3 nền tảng
├── src/
│   ├── app/                    # Next.js App Router (11 trang UI + 25+ API Route Handlers)
│   ├── components/             # StudioShell, AspectRatioSelector, SmartCropPadModal, AtlasBrowser...
│   └── lib/                    # Adapters (db, storage, providers, capabilities, prompt, ideas, jobs, security)
├── tests/                      # Unit, Adapter, Integration, Security & UI Tests
└── docs/                       # Bộ tài liệu hướng dẫn cài đặt, sử dụng và deploy chi tiết
```

---

## Khởi chạy Nhanh trên Máy Local

```bash
# 1. Cài đặt dependencies
npm install

# 2. Tạo file biến môi trường local và điền GEMINI_API_KEY, KLING_API_KEY, AUTH_SECRET
cp .env.example .env.local

# 3. Khởi tạo cơ sở dữ liệu và nạp 3.194 mẫu tham chiếu RuiC-PoseAtlas
npm run db:migrate
npm run atlas:import
npm run atlas:audit

# 4. Chạy server phát triển tại http://localhost:3000
npm run dev
```

---

## Bảng Lệnh CLI (`npm scripts`)

| Lệnh | Chức năng |
|---|---|
| `npm run dev` | Chạy Next.js development server (`http://localhost:3000`). |
| `npm run dev:cloudflare` | Chạy môi trường mô phỏng Cloudflare Workers (`workerd` + `vinext`). |
| `npm run build` | Build production chuẩn Next.js (dùng cho Vercel, Netlify, VPS). |
| `npm run build:cloudflare` | Build bundle Cloudflare Workers qua `vinext` & `@cloudflare/vite-plugin`. |
| `npm run lint` | Kiểm tra chất lượng mã nguồn với ESLint 9. |
| `npm run typecheck` | Sinh route types và kiểm tra kiểu tĩnh TypeScript (`tsc --noEmit`). |
| `npm run test` | Chạy toàn bộ bộ kiểm thử tự động Vitest (Unit, Adapter, Integration, Security, UI). |
| `npm run test:adapters` | Chỉ chạy bộ kiểm thử các Provider Adapters (Gemini, Kling, DB, Storage). |
| `npm run test:e2e` | Chạy kiểm thử trình duyệt Chromium thực tế với Playwright E2E (mock API an toàn). |
| `npm run deploy:check` | Kiểm tra rò rỉ secret, cô lập runtime Workers, migrations và xác nhận build đa nền tảng. |
| `npm run preflight:cloudflare` | Kiểm tra nghiêm ngặt trước khi deploy Cloudflare (từ chối nếu `database_id` D1 còn placeholder). |
| `npm run deploy:cloudflare` | Chạy preflight nghiêm ngặt + deploy lên Cloudflare Workers. |
| `npm run db:migrate` | Áp dụng schema SQL vào Local SQLite hoặc PostgreSQL (`DATABASE_URL`). |
| `npm run atlas:import` | Tải và nạp metadata gốc `poses.json`, `costumes.json`, `faces.json` từ `RuiC-PoseAtlas`. |
| `npm run atlas:audit` | Kiểm toán trạng thái file ảnh đã mirror và xuất báo cáo JSON. |
| `npm run atlas:mirror` | Sao chép ảnh tham chiếu từ nguồn gốc sang Storage riêng của ứng dụng. |

---

## Ghi nhận Nguồn Dữ liệu & Giấy phép

Danh mục tham chiếu tích hợp từ [viberesource/RuiC-PoseAtlas](https://github.com/viberesource/RuiC-PoseAtlas) giữ nguyên toàn bộ metadata và quy định bản quyền gốc của từng bộ sưu tập:
- **Portrait Atlas (`faces.json`)**: `AI Model Face Database` bởi `あぎ` — giấy phép **CC0 1.0 Public Domain**.
- **Pose Atlas (`poses.json`) & Costume Atlas (`costumes.json`)**: Dẫn xuất từ `POSE-DB-01` (`giaaibusi`) và `RuiC-PoseAtlas` (mã nguồn MIT) — hình ảnh chỉ sử dụng cho mục đích tham chiếu sáng tạo, không phân phối lại hoặc bán lại tập ảnh dữ liệu gốc.
