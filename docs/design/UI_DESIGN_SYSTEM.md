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
