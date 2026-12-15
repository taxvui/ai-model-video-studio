# Kiến trúc Hệ thống (Architecture)

## 1. Kiến trúc Adapter Độc lập Hạ tầng
Mọi dịch vụ lõi được trừu tượng hóa qua interface TypeScript nằm trong `src/lib/`:
- `src/lib/providers/image/`: `ImageProvider` → `GeminiImageProvider` (`@google/genai` Interactions API).
- `src/lib/providers/text/`: `TextProvider` → `GeminiTextProvider` (Structured JSON Output).
- `src/lib/providers/video/`: `VideoProvider` → `KlingVideoProvider` (REST adapter).
- `src/lib/db/`: `DatabaseProvider` → `D1SqlExecutor` | `PostgresSqlExecutor` | `SqliteLocalProvider`.
- `src/lib/storage/`: `StorageProvider` → `R2StorageProvider` | `S3StorageProvider` | `VercelBlobStorageProvider` | `NetlifyBlobsStorageProvider` | `LocalFsStorageProvider`.

## 2. Luồng Dữ liệu Khép kín
1. **Tham chiếu**: Người dùng chọn khuôn mặt, người mẫu, trang phục, tư thế từ `RuiC-PoseAtlas` (hoặc upload riêng có kiểm tra magic-byte).
2. **Prompt Composer (`src/lib/prompt/composer.ts`)**: Gắn số thứ tự từng ảnh vào vai trò cụ thể (`primary_face`, `product`, `outfit`, `accessory`, `pose`, `character_approved`), giữ nguyên logo/bao bì và xuất JSON + Prompt text.
3. **Gemini Image (`src/lib/jobs/job-service.ts`)**: Thực thi bất đồng bộ, đo độ phân giải pixel thực (`width x height`), lưu vào `StorageProvider`.
4. **AI Video Idea Generator (`src/lib/ideas/generator.ts`)**: Phân tích ảnh & khóa thuộc tính, sinh >= 5 ý tưởng 18 trường + Storyboard 3–6 cảnh.
5. **Kling Video (`POST /api/jobs/video`)**: Trả `202 Accepted` ngay lập tức, xử lý bất đồng bộ qua polling (`JOB_POLL_INTERVAL_MS`), cron (`/api/jobs/tick`) và webhook (`/api/webhooks/kling`), tải video kết quả qua SSRF Guard về `StorageProvider`.
