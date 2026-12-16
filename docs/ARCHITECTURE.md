# Kiến trúc Hệ thống (Architecture)

## 1. Kiến trúc Adapter Độc lập Hạ tầng
Mọi dịch vụ lõi được trừu tượng hóa qua interface TypeScript trong `src/lib/` và dùng Web Standard APIs để chạy đồng nhất trên cả Cloudflare Workers (`workerd`) lẫn Node.js:
- `src/lib/capabilities/matrix.ts`: Bảng năng lực trung tâm (**Model-to-API Routing Matrix** cho Gemini + **Verified Video Render Planner** `buildVerifiedVideoRenderPlan` cho Kling).
- `src/lib/providers/image/`: `ImageProvider` → `GeminiImageProvider` định tuyến tự động giữa **GenerateContent API** (`v1beta`, dùng cho `gemini-3-pro-image`) và **Interactions API** (`v1` / `v1beta`, dùng cho `gemini-nano-banana-3`, `gemini-nano-banana-2.1`, `gemini-3.1-flash-lite-image`).
- `src/lib/providers/text/`: `TextProvider` → `GeminiTextProvider` (Structured JSON Output cho `gemini-3.1-flash-lite` qua Interactions API và hỗ trợ fallback GenerateContent JSON cho text models chuẩn).
- `src/lib/providers/video/`: `VideoProvider` → `KlingVideoProvider` (Modern Path API `/image-to-video/*`, `/text-to-video/*`, `/omni-video/*`, Video Effects `/v1/videos/effects`, Unified Task Query `GET /tasks`, không fallback thiếu an toàn).
- `src/lib/db/`: `DatabaseProvider` → `D1SqlExecutor` | `PostgresSqlExecutor` | `SqliteLocalProvider` (chặn tự động `sqlite-local` trên serverless production).
- `src/lib/storage/`: `StorageProvider` → `R2StorageProvider` | `S3StorageProvider` | `VercelBlobStorageProvider` | `NetlifyBlobsStorageProvider` | `LocalFsStorageProvider` (chặn tự động `local-fs` trên serverless production).

## 2. Vòng đời Job Bất đồng bộ & Storyreel
1. **Xác thực quyền sở hữu (`src/lib/security/ownership.ts`)**: Kiểm tra đồng bộ mọi tham chiếu `asset:*` thuộc đúng `user.id` trước khi lưu Character, Product hoặc tạo Job.
2. **Trạng thái Job (`generation_jobs` & `generation_job_items`)**:
   `queued → validating → submitting → processing → downloading → completed / failed / cancelled`
   - Job cha **chỉ chuyển sang `completed` khi 100% phân cảnh bắt buộc hoàn tất**.
   - Nếu một số phân cảnh thành công và một số thất bại, job kết thúc với `status = "failed"`, `errorCode = "PARTIAL_RESULT"`, `options.completionState = "partial"`, đồng thời **giữ nguyên toàn bộ clip/ảnh đã thành công** để phát và tải xuống; có thể bấm **Retry** để chỉ chạy lại đúng phân cảnh lỗi.
   - Webhook và Polling dùng `claimJobItemForProcessing` nguyên tử ở tầng SQL để không bao giờ tải trùng file hay ghi ngược trạng thái.
   - Có giới hạn wall-clock timeout (`JOB_TIMEOUT`) và tự động thu hồi job/item bị ngắt giữa chừng (`reclaimStaleJobForProcessing` bao gồm cả trạng thái `downloading`).
3. **Ghép Video Storyreel 2 Tầng**:
   - **Server-side lossless MP4 stitcher (`src/lib/media/mp4-concat.ts`)**: Ghép các segment MP4 cùng codec/kích thước thành một file `.mp4` `faststart` lưu trữ độc lập trên Storage — **chỉ thực hiện khi biến thể đó đủ 100% phân cảnh**.
   - **Browser Storyreel Player (`src/components/studio/StoryreelPlayer.tsx`)**: Sắp xếp phân cảnh theo `itemIndex`, tách tab theo `variationIndex`, phát nối tiếp, báo thời lượng sẵn sàng thực tế, kiểm tra MIME thực tế (`.mp4` vs `.webm`) khi ghép bằng `Canvas` + `MediaRecorder`, bắt lỗi CORS/MediaRecorder/AudioContext rõ ràng và luôn cho tải từng clip lẻ.
