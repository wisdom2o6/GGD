# Nghiệm thu GGD Phase 3.6

**CONDITIONALLY ACCEPTED cho giao diện DOM và luồng người chơi trên Windows loopback.** Cổng chuyển pha còn các giới hạn về trình duyệt, công nghệ hỗ trợ và xác minh bằng người chơi. [Ma trận, lệnh tái lập và bằng chứng](benchmarks/UI_ACCEPTANCE.md)

## Phạm vi xác minh

- Đường cơ sở Phase 3.6C và hồi quy Phase 3.6D gồm TypeScript, Vite, 176 test thường và 52 mục PostgreSQL/WebSocket. PostgreSQL 18.6 chạy với schema thử cô lập.
- Chrome headless chạy tài khoản, ba nhân vật Kiếm Tu, roster, world admission, di chuyển và đòn phi kiếm, trình đơn, renewal, resume và fresh admission. Kiểm độc lập vị trí X/Y đã commit và thu hồi phiên. Có các lượt riêng cho xác thực, nhân vật, quyền sở hữu, guest và offline với backend tắt.
- Chrome 158.0.8127.108 và Edge 158.0.4370.45 đều đạt luồng người chơi headless, gồm chuột, bàn phím, Canvas và zoom 100/125/150/200%. Chrome chạy thêm 50 vòng và ca fault. Firefox, thao tác Narrator và playtest thủ công còn nằm ngoài bằng chứng lần này.
- Ca fault bổ sung dùng Chrome để cắt transport lúc chờ AUTH hoặc JOIN, sau đó xác minh đúng một lượt nối mới. Fixture đặt timestamp hết hạn phiên trong PostgreSQL và dừng tiến trình backend để kiểm thông báo Login cùng thử lại thủ công.
- Stress 50 vòng kiểm tài nguyên của trang sau từng lần thoát. Việc giải phóng tài nguyên client và việc giữ entity hoặc hoàn tất checkpoint của server được đánh giá độc lập.
- Compact PvP 8 và 64 client trong 60 giây đạt 25/25 và 26/26 cổng. BR58 tiếp tục được giới hạn trong retention. Fresh admission hoặc process restart tạo lại HP và trạng thái combat tức thời. [Truy vết FR/BR](design/REQUIREMENTS_TRACEABILITY.md)

## Thay đổi

- Giữ bố cục, màu và SVG của WQL. Điều chỉnh ngắt dòng tên dài, trạng thái hover của nút vô hiệu hóa và thứ tự serif cục bộ để tránh thiếu glyph tiếng Việt.
- Chặn submit khi IME đang composition và cải thiện focus form sau khi hoàn tất yêu cầu. Giảm cập nhật trùng ở thông báo chi tiết nhân vật.
- Nối thứ tự Tab từ Canvas đến HUD, duy trì viền focus và trả focus về nút mở hoặc Canvas khi đóng trình đơn. Chặn input gameplay khi điều khiển DOM nhận focus, và dọn chuyển động cùng action khi mất focus.
- Dùng fixture Chrome/Edge hiện có, mở rộng probe vòng đời và kiểm cây trợ năng. Bằng chứng tự động đặt trong `benchmarks/results/phase36d/`. [Phạm vi trợ năng](design/UI_ACCESSIBILITY.md)

Mã thay đổi nằm ở `src/client/Input.ts`, `gameplay.ts`, `main.ts` và các module DOM, form, roster, CSS, world screen trong `src/client/ui/`. Harness nằm ở `scripts/benchmark/world-ui-browser.mjs` và `ui-browser-fixture.mjs`. Ba tài liệu mới là bản nghiệm thu này, `design/UI_ACCESSIBILITY.md` và `benchmarks/UI_ACCEPTANCE.md`. Cập nhật README, kiến trúc, giao thức, quyết định, tiến độ, lộ trình, design system, thiết kế tài khoản/nhân vật/admission/reconnect và truy vết.

Phase 3.7 có thể dùng kết quả local này làm đầu vào cho Security, Testing & Acceptance. Các mục đang mở được ghi theo từng cổng trong báo cáo và cần kết quả tương ứng để chốt nghiệm thu rộng hơn. [Ma trận Phase 3.6D](benchmarks/UI_ACCEPTANCE.md)
