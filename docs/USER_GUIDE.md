# Hướng dẫn Sử dụng Chi tiết — AI Model & Video Studio

Tài liệu này là sổ tay hướng dẫn thực hành đầy đủ cho nhà sáng tạo nội dung, marketer, designer và quản trị viên khi làm việc trên **AI Model & Video Studio**.

---

## 1. Tổng quan Quy trình Sáng tạo Khép kín

Hệ thống được thiết kế để đi từ **bộ tham chiếu chuẩn hóa** (khuôn mặt, người mẫu, trang phục, tư thế, sản phẩm) sang **ảnh quảng cáo chất lượng thương mại (Gemini)**, tự động lên **ý tưởng kịch bản quảng cáo 18 trường**, rồi dựng thành **video hoàn chỉnh (Kling)**.

```mermaid
flowchart LR
    Step1["1. Chọn / Tải Tham chiếu\n(Mặt, Mẫu, Đồ, Tư thế, SP)"] --> Step2["2. Tạo Character Profile\n(Khóa mặt & Trang phục)"]
    Step2 --> Step3["3. Tạo Ảnh Gemini (6 Bước)\n(Prompt Composer JSON/Text)"]
    Step3 --> Step4["4. AI Video Idea Generator\n(5+ kịch bản 18 trường + Storyboard)"]
    Step4 --> Step5["5. Tạo Video Kling\n(Smart Crop/Pad + Async Render)"]
    Step5 --> Step6["6. Lịch sử & Bộ sưu tập\n(Tải về, Tái sử dụng, Chạy Series)"]
```

---

## 2. Đăng nhập, Khởi tạo lần đầu & Làm quen Giao diện

### 2.1. Đăng nhập & Thiết lập Quản trị viên lần đầu (`/login`)
- **Trường hợp 1 — Đã cấu hình `ADMIN_INITIAL_PASSWORD` trong ENV**: Hệ thống tự động tạo tài khoản quản trị với email `ADMIN_EMAIL` (mặc định `admin@studio.local`). Bạn chỉ cần nhập email và mật khẩu để vào Studio.
- **Trường hợp 2 — Database mới tinh và chưa đặt `ADMIN_INITIAL_PASSWORD`**: Trang `/login` tự động bật chế độ **Thiết lập tài khoản Quản trị viên lần đầu**. Hãy nhập Tên hiển thị, Email và Mật khẩu (`>= 8` ký tự) rồi bấm **Khởi tạo Admin & Vào Studio**. Ngay sau khi tài khoản đầu tiên được tạo, chế độ khởi tạo này sẽ tự khóa lại vĩnh viễn để bảo mật.

### 2.2. Bố cục 3 Vùng của Studio
1. **Thanh điều hướng bên trái (Sidebar — 11 Menu)**: Truy cập nhanh tất cả các phân hệ từ Tổng quan, Tạo ảnh, Tạo video, 4 Thư viện tham chiếu, Ý tưởng quảng cáo, Lịch sử đến Cài đặt. Trên điện thoại/tablet, bấm biểu tượng `☰` góc trên trái để mở menu.
2. **Thanh công cụ phía trên (Top Bar)**:
   - Nút **`VI` / `EN`**: Chuyển đổi tức thì giữa Tiếng Việt (mặc định) và Tiếng Anh mà không mất dữ liệu đang nhập.
   - Nút **`☀️` / `🌙`**: Chuyển đổi chế độ Sáng (Light Mode) và Tối (Dark Mode).
3. **Khu vực làm việc chính (Giữa) & Khay Tham chiếu / Xem trước (Bên phải)**:
   - Khi bạn duyệt các thư viện, cột bên phải hiển thị **Bộ tham chiếu đang chọn (Active Reference Tray)** gồm Khuôn mặt, Trang phục, Tư thế & Góc nhìn, Sản phẩm và trạng thái các ổ khóa (`🔒`), kèm nút nhảy nhanh sang **Tạo ảnh AI** hoặc **Tạo video AI**.
   - Khi bạn đang ở trang **Tạo ảnh AI** hoặc **Tạo video AI**, cột bên phải tự động chuyển thành **Khung Xem trước & Kết quả Thời gian thực** hiển thị tiến trình % và ảnh/video ngay khi tạo xong.

---

## 3. Khai thác 4 Thư viện Tham chiếu & Character Consistency Engine

### 3.1. Thư viện Khuôn mặt (`/library/faces`)
- Duyệt **893 ảnh khuôn mặt chính diện nền trơn** từ bộ Portrait Atlas (`CC0 1.0`).
- **Tìm kiếm & Lọc**: Nhập mã mẫu (ví dụ `f71f980dde3`) hoặc mô tả kiểu tóc vào ô tìm kiếm; lọc nhanh theo độ dài tóc (`short`, `medium`, `semilong`, `long`). *(Hệ thống tuân thủ nguyên tắc đạo đức AI: không tự suy đoán thuộc tính nhạy cảm từ khuôn mặt).*
- **Tải ảnh riêng**: Bấm **Tải ảnh tham chiếu riêng** góc trên phải để tải ảnh PNG/JPG/WebP của người mẫu thương hiệu (tối đa `MAX_UPLOAD_SIZE_MB`, mặc định `20MB`).
- **Khóa nhận diện khuôn mặt**: Bật nút **Đang khóa khuôn mặt** ở đầu trang để yêu cầu Gemini giữ nhất quán các đường nét khuôn mặt khi tạo nhiều ảnh.
- **Lưu thành Character Profile**: Bấm biểu tượng `👤+` bên cạnh nút Chọn trên bất kỳ thẻ khuôn mặt nào để lưu nhanh thành một Hồ sơ nhân vật cố định.

### 3.2. Thư viện Người mẫu & Character Consistency Engine (`/library/models`)
Đây là trung tâm quản lý **nhân vật đại diện thương hiệu xuyên suốt chiến dịch**:
1. **Tạo Hồ sơ nhân vật (Character Profile)**:
   - Chọn 1 khuôn mặt trước, sau đó điền **Tên hồ sơ**, **Kiểu tóc**, **Màu tóc**, **Đặc điểm nhận diện** (ví dụ: nốt ruồi nhỏ dưới mắt trái, nụ cười ấm áp) rồi bấm **Tạo từ tham chiếu hiện tại**.
2. **Khóa / Mở từng thuộc tính**:
   - Trên mỗi thẻ hồ sơ có 4 nút khóa độc lập: `face` (khuôn mặt), `hair` (kiểu/màu tóc), `outfit` (trang phục), `style` (phong cách). Bấm trực tiếp vào từng nhãn để bật (màu xanh lá `🔒`) hoặc mở khóa.
3. **Tái sử dụng ảnh kết quả đạt chuẩn**:
   - Tích chọn **Dùng ảnh đạt làm ref bổ sung** để hệ thống tự động đưa các ảnh đã tạo đẹp trước đó làm tham chiếu phụ giúp ổn định nhân vật tốt hơn. Bỏ tích nếu bạn chỉ muốn bám theo ảnh mặt gốc duy nhất.
4. **Thanh trượt So sánh Tham chiếu vs Kết quả**:
   - Kéo thanh trượt ngang để đối chiếu trực quan giữa ảnh tham chiếu gốc và ảnh AI sinh ra.
   - *Lưu ý minh bạch*: Độ nhất quán khuôn mặt phụ thuộc vào model Gemini đang chọn và độ nét của ảnh gốc; không một mô hình tạo sinh nào đảm bảo giống tuyệt đối 100% trong mọi góc nghiêng cực đoan.
5. Phía dưới trang là **606 mẫu Styling Models** để bạn chọn thêm tham chiếu dáng người / phong cách tổng thể.

### 3.3. Thư viện Trang phục (`/library/outfits`)
- Duyệt **1.407 mẫu trang phục** từ Costume Atlas.
- **Bộ lọc đa chiều**: Lọc theo **Loại trang phục** (`top`, `dress`, `skirt`, `coat`...), **Màu sắc** (`ivory`, `black`, `navy`...), **Chất liệu** (`knit`, `denim`, `silk`...), và **Mùa** (`spring`, `summer`, `autumn`, `winter`).
- **Phối nhiều món & Phụ kiện**:
  - Bạn có thể bấm **Chọn** trên **nhiều trang phục tương thích nhau** (ví dụ: 1 áo sơ mi + 1 chân váy) và bấm **Tải phụ kiện** (túi xách, đồng hồ, mắt kính, mũ) để ghép chung vào bộ tham chiếu.
  - Bật **Khóa trang phục: BẬT** để giữ nguyên bộ đồ giữa tất cả các ảnh trong series và không bị AI tự ý đổi trang phục khi tạo ý tưởng video.

### 3.4. Thư viện Tư thế (`/library/poses`)
- Duyệt **288 tư thế (1.439 biến thể ảnh)** từ Pose Atlas.
- **Lọc theo 6 nhóm hành động thực tế**:
  - `Đứng (Standing)`, `Ngồi (Sitting)`, `Đi bộ (Walking)`, `Tạo dáng (Posing)`, `Cầm sản phẩm / Đạo cụ`, `Tương tác`.
- **Chuyển đổi 5 góc nhìn trực tiếp trên từng thẻ**: Bấm `front` (chính diện), `high` (góc cao), `low` (góc thấp tôn dáng), `side` (nghiêng), hoặc `diagonal` (chéo 45°) để xem trước và chọn góc máy ưng ý.
- **Chọn nhiều tư thế cho Series**: Bạn có thể chọn liền 4–10 tư thế khác nhau — khi sang trang **Tạo ảnh AI** và bật **Chế độ Series nhân vật**, hệ thống sẽ lần lượt áp dụng từng tư thế cho cùng một người mẫu và cùng một bộ trang phục!
- *Lưu ý kỹ thuật*: Ảnh mannequin được Prompt Composer hướng dẫn Gemini hiểu là **tham chiếu bố cục cơ thể trực quan**, tuyệt đối không vẽ lại bề mặt nhựa ma-nơ-canh hay đường khung xương OpenPose lên ảnh thật.

---

## 4. Hướng dẫn 6 Bước Tạo Ảnh AI với Gemini (`/studio/image`)

Truy cập menu **2. Tạo ảnh AI** và đi qua 6 tab bước theo thứ tự:

- **Bước 1 — Người mẫu / Khuôn mặt**: Chọn một **Character Profile** đã lưu trong danh sách thả xuống (hệ thống sẽ tự nạp ảnh mặt gốc + mô tả tóc + đặc điểm nhận diện), hoặc dùng ảnh mặt đã chọn từ thư viện / tải ảnh mới tại chỗ. Kiểm tra ô **Khóa nhận diện khuôn mặt**.
- **Bước 2 — Trang phục**: Kiểm tra các chip trang phục & phụ kiện đã chọn, bật **Giữ nguyên trang phục**, và có thể gõ thêm mô tả chi tiết (ví dụ: *"Áo blazer lụa màu kem, cúc đồng mờ, phom suông thanh lịch"*).
- **Bước 3 — Tư thế**: Chọn góc nhìn tư thế (`front/high/low/side/diagonal`), nhập thêm ghi chú dáng tay/ánh mắt. Nếu muốn xuất nguyên bộ lookbook đồng bộ nhiều dáng, tích chọn **Chế độ Series nhân vật (4–10 ảnh)**.
- **Bước 4 — Sản phẩm**: Chọn sản phẩm từ thư viện đã lưu hoặc bấm **Tải ảnh sản phẩm** ngay tại bước này. Giữ bật 2 ô quan trọng:
  - **Giữ nguyên sản phẩm & bao bì**
  - **Giữ logo & chữ trên bao bì** *(ngăn AI tự bịa thêm chữ lạ hoặc làm biến dạng logo thương hiệu)*.
- **Bước 5 — Bối cảnh & Nhiếp ảnh**:
  - Tùy chỉnh **Bối cảnh (Scene)**, **Background**, **Phong cách** (`commercial`, `editorial`, `studio`, `lifestyle`, `cinematic`), **Mức độ chân thực**, **Ánh sáng**, **Góc máy**, **Ống kính** (ví dụ `85mm f/2.0 portrait prime`) và **Negative Prompt**.
- **Bước 6 — Thông số Ảnh & Prompt Composer**:
  1. **Chọn Model Gemini**:
     - `Gemini 3 Pro Image`: Chất lượng thương mại cao, hỗ trợ tối đa `4K` và 14 ảnh tham chiếu.
     - `Gemini Nano Banana 3 (Paid 8K)`: Mở khóa thêm nút độ phân giải gốc **`8K`** và xuất ảnh PNG lossless (yêu cầu khóa Gemini Paid Tier).
     - `Gemini Nano Banana 2.1`: Cân bằng tốc độ và độ nhất quán (tối đa `4K`).
     - `Gemini 3.1 Flash Lite Image`: Tạo bản nháp cực nhanh chi phí thấp (`1K` / `2K`).
  2. **Chọn Tỷ lệ khung hình trực quan**:
     - `1:1` (Instagram, Shopee/Lazada), `9:16` (TikTok, Reels, Shorts), `16:9` (YouTube, Web Banner), `4:3`, `3:4` (Chân dung Lookbook), `3:2` (DSLR 35mm), `21:9` (Điện ảnh).
  3. **Chọn Độ phân giải & Số lượng (`1, 2, 4, 6, 8, 10`)**:
     - Các độ phân giải không được model hỗ trợ sẽ tự động khóa mờ kèm giải thích rõ (không bao giờ upscale giả lập).
     - Khi chọn `>= 4` ảnh, hộp thoại xác nhận số lượng & chi phí ước tính sẽ hiện ra để tránh bấm nhầm tốn quota.
  4. **Kiểm tra & Chỉnh tay Prompt Composer**:
     - Xem trực tiếp **Cấu trúc JSON có kiểm soát** và bản **Final Prompt** đã đánh số thứ tự từng ảnh tham chiếu (`Reference Image #1`, `#2`...).
     - Nếu muốn tự viết hoặc sửa câu chữ trước khi gửi, tích ô **Chỉnh sửa Prompt thủ công**.
  5. Bấm **Tạo ảnh với Gemini** → theo dõi tiến trình ở cột bên phải. Khi ảnh hoàn tất:
     - Hệ thống hiển thị **kích thước pixel thực tế** của file trả về (ví dụ `1536×2752px`).
     - Bấm **Tạo video** để đẩy thẳng ảnh đó sang Kling làm First Frame, bấm **Ý tưởng** để AI viết kịch bản quảng cáo từ bức ảnh đó, hoặc bấm **Tải xuống**.

---

## 5. Quản lý Sản phẩm & AI Video Idea Generator (`/studio/ideas`)

Truy cập menu **8. Ý tưởng quảng cáo**:

### 5.1. Thêm sản phẩm vào Thư viện Sản phẩm
1. Bấm **Tải ảnh sản phẩm** (ưu tiên ảnh chụp sản phẩm rõ nhãn mác, nền sạch).
2. Điền **Tên sản phẩm**, **Thương hiệu / Logo**, **Màu sắc thương hiệu**, **Chất liệu cần giữ**, **Điểm nổi bật** (ngăn cách bằng dấu phẩy, ví dụ: *"Cấp ẩm 24h, Vỏ thủy tinh hổ phách, Nắp vàng nhám"*) và mô tả bao bì.
3. Bấm **Lưu sản phẩm** để tái sử dụng lâu dài ở cả trang Tạo ảnh và Tạo ý tưởng video.

### 5.2. Tự động Đề xuất 5+ Ý tưởng Video Quảng cáo (18 Trường + Storyboard)
1. Chọn **Sản phẩm**, **Ảnh đầu vào (Gemini)** vừa tạo, **Target Kling Model**, **Tỷ lệ video**, **Mục tiêu quảng cáo**, và chọn các **Nhóm ý tưởng** mong muốn trong 12 nhóm (`product_ad`, `unboxing`, `model_experience`, `tiktok_hook`, `fashion_runway`, `lifestyle`, `cinematic_commercial`, `before_after`, `product_showcase`, `brand_story`, `product_intro`, `narrative_storytelling`).
2. Bấm **Đề xuất 5+ Ý tưởng Video**.
3. Hệ thống căn cứ vào ảnh đầu vào và trạng thái khóa (`identityLock`, `outfitLock`, `preservePackaging`) để sinh ra tối thiểu **5 kịch bản không mâu thuẫn với ảnh gốc** (ví dụ: đang khóa trang phục sẽ không đề xuất cảnh biến hình đổi quần áo), mỗi kịch bản gồm đủ **18 trường**:
   - Tên ý tưởng, Mục tiêu, Đối tượng xem, Bối cảnh, Hành động người mẫu, Tương tác sản phẩm, Góc quay, Chuyển động camera, Ánh sáng, Thời lượng hợp lệ của Kling, Tỷ lệ đề xuất, **Prompt tiếng Việt**, **Kling English Prompt**, Negative prompt, Gợi ý First Frame, Gợi ý Last Frame, Kịch bản Voice-over/Lời thoại, và CTA.
   - Bấm mở mục **Storyboard (3–6 scenes)** để xem phân cảnh chi tiết từng giây và hướng dẫn ghép nối clip (nếu chọn model Kling không hỗ trợ Multi-shot).
4. Trên mỗi thẻ ý tưởng, bạn có thể:
   - Bấm biểu tượng `✏️` để sửa trực tiếp Prompt Việt/Anh rồi lưu lại.
   - Bấm biểu tượng `🔖` để lưu vào danh sách yêu thích.
   - Bấm **`▶ Tạo video ngay`**: toàn bộ ảnh First Frame, Prompt tiếng Anh tối ưu, Negative Prompt, Tỷ lệ khung hình và Thời lượng sẽ tự động nạp sẵn sang trang **Tạo video AI**!

---

## 6. Tạo Video Quảng cáo với Kling (`/studio/video`)

Truy cập menu **3. Tạo video AI**:

1. **Chọn Chế độ & Model Kling**:
   - **Image-to-Video (Từ ảnh First Frame)**: Khuyên dùng để giữ 100% người mẫu, trang phục và sản phẩm từ ảnh Gemini vừa tạo. Có thể chọn thêm **Last Frame** nếu model hỗ trợ (`kling-4.0`, `kling-v3`, `kling-v2.6-pro`).
   - **Text-to-Video**: Tạo bối cảnh chuyển động trực tiếp từ mô tả văn bản.
2. **Xử lý Khác biệt Tỷ lệ bằng Smart Crop / Pad (Không làm méo ảnh)**:
   - Nếu ảnh First Frame có tỷ lệ khác với tỷ lệ video bạn chọn (ví dụ ảnh vuông `1:1` nhưng muốn làm video TikTok `9:16`), hoặc model yêu cầu khóa tỷ lệ theo First Frame, một thanh cảnh báo màu vàng sẽ xuất hiện kèm nút **Crop / Pad ảnh cho khớp tỷ lệ**.
   - Bấm nút này để mở cửa sổ tương tác trực quan với 2 chế độ:
     - **Đệm nền mờ (Giữ trọn khung)**: Giữ nguyên 100% người mẫu và sản phẩm ở trung tâm trên lớp nền studio làm mờ sang trọng.
     - **Cắt thông minh (Không méo)**: Cắt đúng tỷ lệ khung mới kèm thanh trượt căn vị trí khung hình, tuyệt đối không kéo giãn ảnh.
   - Bấm **Dùng khung hình này làm First Frame** để lưu và áp dụng ngay.
3. **Chọn Thông số Video & Chuyển động**:
   - Chọn **Tỷ lệ video**, **Độ phân giải** (`720p`, `1080p`, hoặc `4K` trên `kling-4.0`), **Thời lượng** (`5s` đến `20s+` tùy model) và **Số lượng video (`1–4`)**.
   - Bật **Âm thanh gốc (Native Audio)** hoặc **Đa cảnh (Multi-shot)** khi sử dụng `kling-4.0` / `kling-v3`.
   - Tinh chỉnh chuyển động camera (`Push-in`, `Pull-out`, `Pan`, `Orbit`, `Static`), tốc độ chuyển động, chuyển động người mẫu, biểu cảm và tương tác sản phẩm.
4. **Theo dõi Tác vụ Bất đồng bộ 8 Trạng thái**:
   - Bấm **Khởi tạo tác vụ Kling Video** (xác nhận chi phí ước tính nếu tạo `>= 2` video).
   - Tác vụ chạy hoàn toàn ở phía server nền qua 8 bước: `Đang xếp hàng (queued) → Đang kiểm tra (validating) → Đang gửi API (submitting) → Đang xử lý (processing) → Đang tải kết quả (downloading) → Hoàn tất (completed)` (hoặc `Thất bại` / `Đã hủy`).
   - Bạn có thể thoải mái chuyển sang trang khác tạo ảnh mới trong lúc chờ Kling render (thường 1–4 phút); video hoàn tất sẽ tự lưu về Storage riêng của ứng dụng và sẵn sàng phát/tải xuống.

---

## 7. Lịch sử Tác vụ, Cài đặt API & Quản trị Hệ thống

### 7.1. Lịch sử Tác vụ (`/history`)
- Tra cứu toàn bộ lịch sử tạo ảnh và video của riêng tài khoản bạn.
- **Bộ lọc**: Lọc theo Loại tác vụ (`Image`, `Image Series`, `Video I2V`, `Video T2V`), Trạng thái, Tên model và Ngày tạo.
- **Thao tác nhanh trên từng kết quả**:
  - Xem thông số chi tiết: độ phân giải yêu cầu vs độ phân giải thực, chi phí ước tính/thực tế, và thông báo lỗi chi tiết nếu API từ chối.
  - Tải file gốc về máy (`⬇️`), dùng ảnh kết quả làm tham chiếu cho lần tạo ảnh mới (`🖼️`), đẩy ảnh sang tạo video Kling (`🎬`), chạy lại tác vụ (`Tạo lại`), hoặc tích chọn nhiều mục để **Xóa hàng loạt**.

### 7.2. Cài đặt API (`/settings/api`)
- Kiểm tra nhanh trạng thái **Đã cấu hình / Chưa cấu hình** của Gemini, Kling, Database và Storage.
- Vì lý do an toàn bảo mật, ứng dụng **không bao giờ hiển thị giá trị API key và không cho nhập khóa trên trình duyệt**.
- Bấm **Kiểm tra tất cả (Test All Connections)** hoặc **Kiểm tra kết nối** trên từng thẻ để server thực hiện kết nối thật và báo độ trễ `ms` cùng nguyên nhân lỗi chính xác (nếu khóa hết hạn, sai quyền hoặc chưa nạp credit).

### 7.3. Cấu hình Ứng dụng & Quản lý Thành viên (`/settings/app`)
- Xem giới hạn vận hành hiện tại (`MAX_IMAGE_COUNT`, `MAX_VIDEO_COUNT`, số tác vụ chạy đồng thời, dung lượng upload tối đa) và thống kê đồng bộ dữ liệu `RuiC-PoseAtlas`.
- Nếu bạn đăng nhập với quyền **`admin`**, mục **Quản lý Người dùng & Phân quyền** cho phép thêm tài khoản mới cho nhân sự trong team với vai trò `creator` hoặc `admin`. Mỗi thành viên có không gian lịch sử, hồ sơ nhân vật và sản phẩm tách biệt, không chồng chéo dữ liệu.

---

## 8. Mẹo Thực Chiến để Đạt Chất Lượng Thương Mại Cao Nhất

1. **Giữ số lượng ảnh tham chiếu tinh gọn (3–5 ảnh)**: Dù `gemini-3-pro-image` và `gemini-nano-banana-3` nhận tối đa 14 ảnh, độ trung thực khuôn mặt và chữ trên bao bì đạt đỉnh cao nhất khi bạn gắn đúng **1 ảnh mặt chính diện rõ nét + 1 ảnh trang phục + 1 ảnh tư thế + 1 ảnh sản phẩm nền sạch**.
2. **Thử nghiệm ở `1K`/`2K` trước khi xuất `4K`/`8K`**: Tạo 1–2 ảnh ở độ phân giải `1K` hoặc `2K` để chốt bố cục ánh sáng và dáng cầm sản phẩm ưng ý, sau đó mới chuyển lên `4K` (hoặc `8K` trên Nano Banana 3) để tiết kiệm chi phí và thời gian chờ.
3. **Luôn dùng Smart Crop/Pad trước khi chuyển sang Kling**: Đừng để video tự cắt mất phần đầu người mẫu hoặc chai sản phẩm ở rìa ảnh — hãy dùng chế độ **Đệm nền mờ** hoặc **Cắt thông minh** tại `/studio/video` để kiểm soát chính xác khung hình mở đầu (`First Frame`).
4. **Viết Prompt chuyển động Kling ngắn gọn, tập trung vào động tác vật lý**: Vì ảnh First Frame đã chứa sẵn toàn bộ chi tiết ngoại hình, quần áo và bối cảnh, Prompt tiếng Anh gửi cho Kling chỉ nên mô tả **chuyển động camera + một hành động tự nhiên duy nhất trong 5 giây** (ví dụ: *"Slow dolly push-in, the model gently lifts the amber glass serum bottle toward the light and smiles warmly, natural breathing, soft studio lighting"*).
