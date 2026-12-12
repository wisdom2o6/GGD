# Hệ thống giao diện WQL

## Hướng thiết kế

Linh Cơ Giới dùng giao diện tiếng Việt với chủ đề Aether-Tech Cultivation. Nền navy, lưới mờ và pháp trận hình học đặt nhận diện trò chơi cạnh khung thao tác. SVG nội tuyến và CSS là toàn bộ tài nguyên trang mở đầu. Font hệ điều hành có dấu tiếng Việt và luôn có font dự phòng cục bộ.

Đã đối chiếu UC01, UC02, FR01–FR07 và BR01–BR06 trong Báo cáo ĐỒ ÁN MMT.docx. Bản đọc khớp SHA-256 trong hồ sơ đối chiếu học thuật. Báo cáo xác định mốc thiết kế 1920 × 1080. Nguồn Figma của WQL chưa có trong workspace và tài liệu tham chiếu đã kiểm tra. Bố cục, pháp trận và các token dưới đây được triển khai từ định hướng Phase 3.6A. [Đối chiếu học thuật](ACADEMIC_REQUIREMENTS_ALIGNMENT.md)

## Token

| Nhóm | CSS | Giá trị |
| --- | --- | --- |
| Nền và khung | `--background`, `--panel`, `--field` | `#080d17`, `#111c2c`, `#0b1523` |
| Đường viền | `--line`, `--line-strong` | `#34465c`, `#586f87` |
| Nhấn | `--cyan`, `--jade` | `#22d3ee`, `#2dd4bf` |
| Pháp trận và focus | `--violet`, `--gold` | `#a78bfa`, `#f2c66d` |
| Văn bản | `--text`, `--muted`, `--danger` | `#e2e8f0`, `#a6b5c9`, `#fca5a5` |
| Nhịp khoảng cách | `--space-1` đến `--space-6` | 6, 12, 16, 24, 32 và 48 px ở font gốc 16 px |
| Bo góc khung | `--radius` | 12 px ở font gốc 16 px |
| Kiểu chữ | `--font`, `--display` | system-ui, Segoe UI, Arial và Georgia, Times New Roman |

## Thành phần và khả năng tiếp cận

- `app-shell` dùng masthead, nhận diện và panel. Hai cột ở desktop thu về một cột ở 54 rem. Kích thước chữ và padding co giãn. Trang cuộn dọc ở màn thấp và khi phóng to.
- Nút chính cyan, nút phụ có viền, nút điều hướng chữ và viền focus màu vàng. Các nút bấm chính cao tối thiểu 44 px ở cỡ chữ gốc. Nút và trường được vô hiệu hóa trong lúc gửi yêu cầu.
- Form dùng label, autocomplete, nút hiện hoặc ẩn riêng cho mỗi ô mật khẩu, Enter để gửi và hỗ trợ paste. Khi có lỗi, trường đầu tiên được focus, gắn `aria-invalid` và mô tả lỗi qua `aria-describedby`. Thông báo trạng thái và lỗi bất đồng bộ dùng live region riêng.
- Hiệu ứng chỉ dùng lưới, gradient và hình tĩnh. CSS hỗ trợ `prefers-reduced-motion`. Canvas hoạt động ở tuyến gameplay.
- Chrome headless kiểm tra cuộn, reflow và thao tác ở bốn viewport desktop, 390 × 640, 640 × 360 và zoom trình duyệt 200%. Phạm vi màn nhỏ là form tài khoản. [Bằng chứng Chrome](AUTHENTICATION_UI.md#xác-minh-local)

## Thành phần nhân vật Phase 3.6B

- Giữ masthead, nhận diện, pháp trận, font display và token Phase 3.6A. Khung rộng ở desktop chia roster và chi tiết. Màn nhỏ và zoom xếp dọc.
- Nút nhân vật dùng tên, cấp, hệ phái và cảnh giới. Chọn hiện nhãn chữ và `aria-pressed`. Khung thuộc tính là danh sách mô tả với số liệu đọc từ DTO.
- Catalog dùng SVG tĩnh cho ba hệ phái. Trạng thái mở tạo hiện bằng chữ, và nút gửi chỉ bật khi đang xem hệ phái hợp lệ. Form tên dùng số ký tự sau NFC, hỗ trợ IME và thông báo lỗi có liên kết với trường.
- Chrome kiểm thêm roster và form tạo ở cùng nhóm viewport, gồm zoom 200%. [Bằng chứng](CHARACTER_UI.md#xác-minh)

## Trạng thái thế giới Phase 3.6C

Loading và lỗi dùng khung panel, chữ hiển thị và nút có sẵn. HUD ghi trạng thái bằng chữ. Dialog cho trình đơn và reconnect giữ focus trong phần thao tác, hỗ trợ cuộn dọc ở zoom lớn và trả focus về Canvas khi tiếp tục. Các màn dùng thông báo trạng thái sống theo sự kiện NetworkClient. [Vòng đời UI](WORLD_ADMISSION_UI.md)


## Phase 3.6D

Giữ hệ màu navy, cyan và jade, SVG và kiểu chữ hiển thị. Tên dài và mô tả hệ phái có thể ngắt dòng. Nút secondary vô hiệu hóa giữ trạng thái khi rê chuột, viền focus Canvas nằm trong viewport. [Khả năng tiếp cận](UI_ACCESSIBILITY.md)
