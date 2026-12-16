# Kiểm soát Chi phí & Giới hạn Tác vụ (Cost Control)

## 1. Guardrails Bảo vệ Chi phí qua ENV & Planner
- `MAX_IMAGE_COUNT=10`: Chặn yêu cầu tạo quá 10 ảnh mỗi job.
- `MAX_VIDEO_COUNT=4`: Chặn số lượng biến thể video tối đa mỗi job.
- `MAX_VIDEO_SUBTASKS_PER_JOB=16`: Trần an toàn tổng số task Kling mỗi job (`số phân cảnh × số biến thể <= 16`). Khi vượt trần, hệ thống **từ chối rõ ràng và vô hiệu hóa nút biến thể vượt mức** thay vì âm thầm cắt bỏ tác vụ.
- `MAX_CONCURRENT_IMAGE_JOBS=3` & `MAX_CONCURRENT_VIDEO_JOBS=2`: Ngăn chạy quá tải song song trên mỗi người dùng; các chuỗi Storyreel nhiều phân cảnh được pipeline tối đa 2 sub-tasks đang bay cùng lúc.
- `JOB_MAX_RETRIES=2`: Giới hạn số lần tự động thử lại khi gặp lỗi mạng/tải file tạm thời (hỗ trợ đặt `0` để tắt retry tự động).

## 2. Phân tách Rõ Giá Model Generation và Kling Effect Templates
- **Model Generation (`image2video`, `text2video`, `omni`)**: Tính ước tính USD theo `đơn giá/giây của model & độ phân giải × tổng số giây thực tế × số biến thể` trên đúng danh sách task đã xác thực (`buildVerifiedVideoRenderPlan`).
- **Kling Video Effect Templates (`POST /v1/videos/effects`)**: Kling trừ theo **Resource Pack Units** riêng của từng mẫu hiệu ứng và không công bố đơn giá USD cố định/giây. Hệ thống **không dùng đơn giá giả định**, mà hiển thị minh bạch **`"Chưa có dữ liệu giá chính xác (tính theo Kling API Units)"`** (`estimatedCostUsd = null`).
- **Chế độ Kết hợp (Hybrid Effects + Model)**: Hiển thị tách biệt phần chi phí USD của các phân cảnh model và số lượng task Effects trừ theo Kling Units.

## 3. Hộp thoại Xác nhận Kế hoạch (`BatchConfirmDialog`)
Trước khi khởi chạy batch (`>= 4` ảnh hoặc `>= 2` sub-tasks video), hộp thoại xác nhận hiển thị đầy đủ:
- Model / Chế độ
- Độ phân giải
- Thời lượng mỗi biến thể
- Tổng số task API thực tế sẽ tạo
- Chi phí dự kiến (hoặc thông báo trừ theo Kling Units)

## 4. Chống Bấm Đúp (Double-Submit), Idempotency & Retry Tại Chỗ
- Giao diện khóa mutex đồng bộ (`inFlightSubmitRef`) kết hợp `idempotencyKey` gắn với cấu hình form hiện tại để ngăn gửi trùng khi bấm đúp hoặc rớt mạng.
- Chức năng **Thử lại (`POST /api/jobs/[id]/retry`)** hoạt động idempotent tại chỗ: giữ nguyên toàn bộ ảnh/clip đã hoàn thành, chỉ chạy lại những phân cảnh bị lỗi (và nếu Kling đã render xong nhưng lỗi ở bước tải file về storage thì chỉ tải lại từ `providerResultUrl` / `providerTaskId` mà **không tạo task Kling mới**).
