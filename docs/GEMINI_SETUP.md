# Hướng dẫn Thiết lập Google Gemini API (Bước 1)

## 1. Lấy Gemini API Key
1. Truy cập Google AI Studio (`https://aistudio.google.com/apikey`).
2. Tạo hoặc chọn dự án Google Cloud đã bật **Gemini API** (khuyến nghị gắn Billing nếu sử dụng `gemini-3-pro-image` tần suất cao hoặc `gemini-nano-banana-3` 8K).
3. Nhấn **Create API key** và sao chép khóa (không lưu vào mã nguồn hoặc Git).

## 2. Cấu hình vào Server ENV
Đặt biến trong `.env.local` (hoặc Secrets của nền tảng deploy). Hệ thống tự động sử dụng và chuẩn hóa endpoint chính thức của Google Gemini API (`https://generativelanguage.googleapis.com`), kể cả khi bạn để trống hoặc lỡ gắn đuôi `/v1beta`:
```env
GEMINI_API_KEY=<YOUR_GEMINI_API_KEY>
GEMINI_IMAGE_MODEL=gemini-3-pro-image
GEMINI_TEXT_MODEL=gemini-3.1-flash-lite
GEMINI_API_BASE_URL=https://generativelanguage.googleapis.com
```

## 3. Lưu ý về Model & Độ phân giải (Capability Matrix)
- `gemini-3-pro-image`: Hỗ trợ `Auto`, `1K`, `2K`, `4K` và tối đa 14 ảnh tham chiếu (5 ảnh độ trung thực cao). **Không hỗ trợ `8K`**.
- `gemini-nano-banana-3`: Yêu cầu tài khoản Paid Tier; mở khóa thêm độ phân giải gốc **`8K`** và xuất PNG lossless qua `v1beta`.
- `gemini-3.1-flash-lite`: Dùng cho **AI Video Idea Generator** với JSON Schema có cấu trúc.

## 4. Kiểm tra kết nối
Sau khi khởi chạy ứng dụng, mở **Cài đặt API** (`/settings/api`) và nhấn **Kiểm tra kết nối** ở thẻ **Google Gemini API**. Server sẽ gọi `/v1beta/models?pageSize=1` để xác thực khóa thật.
