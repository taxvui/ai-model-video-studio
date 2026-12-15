# Kiểm soát Chi phí & Giới hạn Tác vụ (Cost Control)

## 1. Guardrails mặc định qua ENV
- `MAX_IMAGE_COUNT=10`: Chặn yêu cầu tạo quá 10 ảnh/lần.
- `MAX_VIDEO_COUNT=4`: Chặn yêu cầu tạo quá 4 video/lần.
- `MAX_CONCURRENT_IMAGE_JOBS=3` & `MAX_CONCURRENT_VIDEO_JOBS=2`: Ngăn spam hàng loạt hoặc quá tải quota API.
- `JOB_MAX_RETRIES=2`: Giới hạn số lần tự động thử lại khi gặp lỗi mạng/rate limit.

## 2. Xác nhận trước khi chạy Batch
- Trên giao diện **Tạo ảnh AI** (`/studio/image`), khi chọn `>= 4` ảnh hoặc bật chế độ Series, hộp thoại `BatchConfirmDialog` hiển thị số lượng ảnh và chi phí ước tính USD trước khi gửi API.
- Trên giao diện **Tạo video AI** (`/studio/video`), khi chọn `>= 2` video, hệ thống hiển thị chi phí ước tính theo `model × resolution × duration × count` và yêu cầu xác nhận.

## 3. Chống trùng lặp (Idempotency) & Rate Limit
- Mọi request có thể truyền `idempotencyKey` để tránh trừ tiền hai lần khi bấm đúp hoặc retry mạng.
- `rate_limit_buckets` giới hạn số lần gọi `/api/jobs/image`, `/api/jobs/video`, `/api/ideas/generate` và `/api/uploads` trên mỗi user/IP.
