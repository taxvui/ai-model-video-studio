# Hướng dẫn Thiết lập Google Gemini API (Bước 1)

## 1. Lấy Gemini API Key
1. Truy cập Google AI Studio (`https://aistudio.google.com/apikey`).
2. Tạo hoặc chọn dự án Google Cloud đã bật **Gemini API** (khuyến nghị gắn Billing nếu sử dụng `gemini-3-pro-image` tần suất cao hoặc `gemini-nano-banana-3` 8K).
3. Nhấn **Create API key** và sao chép khóa (không lưu vào mã nguồn hoặc Git).

## 2. Cấu hình vào Server ENV
Đặt biến trong `.env.local` (hoặc Secrets của nền tảng deploy). Hệ thống tự động sử dụng và chuẩn hóa endpoint chính thức của Google Gemini API (`https://generativelanguage.googleapis.com`), kể cả khi để trống hoặc gắn đuôi `/v1` hay `/v1beta`:

```env
GEMINI_API_KEY=<YOUR_GEMINI_API_KEY>
GEMINI_IMAGE_MODEL=gemini-3-pro-image
GEMINI_TEXT_MODEL=gemini-3.1-flash-lite
GEMINI_API_BASE_URL=https://generativelanguage.googleapis.com
```

## 3. Định tuyến Model-to-API & Khả năng (Capability Matrix)
`GeminiImageProvider` và `GeminiTextProvider` tự động định tuyến từng model tới đúng bề mặt API chính thức của Google:

| Model ID | Bề mặt API sử dụng | Phiên bản | Khả năng chính |
|---|---|---|---|
| `gemini-3-pro-image` *(mặc định)* | **GenerateContent API** (`models.generateContent`) | `v1beta` | Tạo ảnh `Auto`, `1K`, `2K`, `4K`; tối đa 14 ảnh tham chiếu (5 ảnh độ trung thực cao) giữ vai trò `primary_face`, `model`, `outfit`, `product`, `pose`, `camera_composition`. Không hỗ trợ `8K` hoặc Interactions API. |
| `gemini-nano-banana-3` | **Interactions API** (`interactions.create`) | `v1beta` | Tạo ảnh gốc tới **`8K`** và PNG lossless (yêu cầu tài khoản Paid Tier). |
| `gemini-nano-banana-2.1` | **Interactions API** (`interactions.create`) | `v1` | Tạo ảnh tốc độ cao tới `4K`, tối đa 14 ảnh tham chiếu. |
| `gemini-3.1-flash-lite-image` | **Interactions API** (`interactions.create`) | `v1` | Phác thảo nhanh tiết kiệm chi phí tới `2K`, tối đa 6 ảnh tham chiếu. |
| `gemini-3.1-flash-lite` *(mặc định Text)* | **Interactions API** (`interactions.create`) | `v1` | Sinh JSON có cấu trúc (18 trường + Storyboard 3–6 cảnh) cho **AI Video Idea Generator**. |

- Hệ thống tự động bỏ qua ảnh nháp trung gian (`part.thought === true`) trong chế độ suy luận của Gemini 3 Pro Image và từ chối báo thành công nếu phản hồi chỉ có văn bản mà không có dữ liệu ảnh.

## 4. Kiểm tra kết nối chuyên sâu (`testConnection`)
Mở **Cài đặt API** (`/settings/api`) và nhấn **Kiểm tra kết nối** ở thẻ **Google Gemini API**. Server kiểm tra không tốn credit tạo ảnh và phân biệt rõ 3 tầng:
1. `keyValid`: `GEMINI_API_KEY` có hợp lệ không (`401/403/API_KEY_INVALID`).
2. `modelAvailable`: Model `GEMINI_IMAGE_MODEL` và `GEMINI_TEXT_MODEL` có tồn tại & mở quyền trên tài khoản không (`404`).
3. `routeSupported`: Model có hỗ trợ đúng route (`generateContent` hay `interactions`) mà hệ thống định tuyến tới hay không.
