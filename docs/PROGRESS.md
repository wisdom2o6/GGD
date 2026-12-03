# Tiến độ

## Phase 1

- Git sạch trên nhánh `main` khi bắt đầu. Build gốc `tsc && vite build` thành công với Node.js 24.11.1 và Vite 8.3.8.
- Bản gốc chạy một người chơi, một dummy và các projectile trong trình duyệt. Chưa có server, giao thức hoặc bộ kiểm thử tự động.
- Không ghi nhận lỗi build có sẵn.

- Máy chủ WebSocket cấp ID, giữ đấu trường chung, mô phỏng di chuyển, phát snapshot và dọn người chơi khi ngắt kết nối.
- Client giữ vòng vẽ Canvas riêng, hiển thị trạng thái kết nối, nội suy người chơi từ xa và thử kết nối lại.
- Offline giữ vòng lặp chiến đấu, entity, hiệu ứng và các phím điều khiển của nguyên mẫu.
- Hoàn thành `npm run typecheck`, `npm run build` và `npm test` trên Windows. Ba bài kiểm thử bao phủ hai client đồng thời, ID riêng, đồng bộ vị trí, biên thế giới, sequence, input hết hạn, despawn, dừng máy chủ, ping/pong, payload và lưu lượng không hợp lệ.
- Đã chạy `npm run dev` và xác nhận Vite phục vụ trang cùng máy chủ WebSocket lắng nghe tại `127.0.0.1:8080`.
- Hai phiên Chrome headless độc lập ở 1000 × 650 và 720 × 900 đều vẽ hai người chơi. Kiểm tra bằng input bàn phím, pixel Canvas và dữ liệu WebSocket cho thấy hai client nhận cùng snapshot theo tick, người chơi xuất hiện lại với ID mới sau kết nối lại và biến mất khi đóng cửa sổ. Chế độ offline đã được kiểm tra hiển thị dummy, nhảy và đánh thường.

## Phase 2.1

- Xác nhận lại baseline Phase 1 trên Windows trước khi sửa mã. Typecheck, build và cả 3 bài kiểm thử đều đạt.
- Nhảy và dash dùng cùng logic di chuyển giữa offline và máy chủ. Input gửi yêu cầu một lần; snapshot v1 bổ sung độ cao và cờ dash.
- Typecheck, build và 12/12 bài kiểm thử đạt. Các bài kiểm thử tick cố định bao phủ đường cong nhảy và tiếp đất, yêu cầu nhảy lặp, khóa hướng và hồi chiêu dash, biên thế giới, input hết hạn, thứ tự yêu cầu cùng tick và tương đồng giữa hai vòng lặp. Kiểm thử WebSocket bao phủ đồng bộ, dữ liệu sai định dạng và rời đấu trường giữa dash.
- Hai phiên Chrome headless ở 1000 × 650 và 720 × 900 đều thấy người kia nhảy và dash. Snapshot theo tick khớp giữa hai phiên. Đã kiểm tra giữ phím, nhảy lặp khi đang trên không và dash sớm trong hồi chiêu.
- Chế độ offline đã được kiểm tra nhảy, dash, đánh thường, tiến trình combo, parry, projectile và dummy tự tấn công.

## Phase 2.2

- Xác nhận baseline Phase 2.1 trên Windows trước khi sửa mã. Typecheck, build và 12/12 bài kiểm thử đạt.
- Máy chủ giữ một dummy dùng chung và đồng bộ HP, pha đánh, phản hồi trúng đòn và trạng thái gục. Cú trúng cùng tick dùng một HP theo thứ tự vào thế giới. Kết nối mới nhận trạng thái hiện tại.
- Typecheck, build và 22/22 bài kiểm thử đạt. Kiểm thử tick cố định bao phủ thời điểm và góc đánh, khoảng cách và Z, hồi chiêu theo recovery, đòn lặp, dash cancel, trúng đồng thời, kết liễu, reset, rời phiên và tương thích offline. Kiểm thử WebSocket kiểm tra HP theo tick, yêu cầu sai schema, sự kiện hit và kết nối lại.
- Hai phiên Chrome headless ở 1000 × 650 và 720 × 900 đều vẽ cùng dummy. Mỗi người đánh trúng một lần, sau đó hai người cùng đánh. Hai phiên hiển thị cùng các mức HP và vẽ vùng chém cùng số sát thương. Đã thử bấm liên tục, đánh hướng người chơi khác, nhảy, dash, đóng phiên và mở phiên mới thấy HP hiện tại.
- Kiểm tra trình duyệt offline đã thấy nhảy, dash, đánh thường, tiến trình combo, parry, projectile và dummy tự tấn công.

## Phase 2.3A

- Baseline Phase 2.2 trên Windows đạt typecheck, build và 22/22 bài kiểm thử. Sau triển khai, typecheck, build và 30/30 bài kiểm thử đạt.
- Mô phỏng cố định bao phủ mục tiêu ngoài tầm, gần nhất và bằng khoảng cách, khóa hướng, các pha đánh và hồi chiêu, dash, Z, sát thương một lần, gián đoạn đòn, gục/hồi phục, ngắt kết nối trong startup và active, cùng người khác bước vào hình quạt.
- Kiểm thử WebSocket xác nhận hai client nhận cùng pha và HP ở cùng tick, với sự kiện của dummy sau khi trúng. Phiên mới nhận HP hiện tại và phiên kết nối lại nhận ID mới. Hai trường hợp đều bỏ qua hiệu ứng cũ.
- Hai phiên Chrome headless ở 1000 × 650 và 720 × 900 đã vẽ cùng dummy, ba pha phản công, số sát thương và hit reaction. A nhận sát thương. B né bằng dash, sau đó nhận sát thương, gục, hồi phục và kết nối lại. Đòn kết liễu xóa pha đánh của dummy và cả hai phiên thấy dummy trở lại với cùng ID.
- Chế độ offline trong Chrome vẫn hiển thị nhảy, dash, combo, parry, projectile và pha đánh của dummy.

## Giới hạn

Online hỗ trợ nhịp đầu đánh thường và dummy phản công cận chiến, với hồi phục tạm thời tại spawn khi cạn HP. Combo nâng cao, parry và projectile chạy offline. Thế giới online nằm trong RAM, giới hạn 64 phiên và cho phép người chơi đi xuyên qua nhau. Snapshot gửi toàn bộ roster. Local hiển thị pha đánh sau độ trễ gửi input, mô phỏng, snapshot và truyền mạng. Dummy, HP, hiệu ứng hit và người chơi từ xa hiển thị trễ thêm khoảng 100 ms ở cấu hình mặc định. Chưa có prediction, rollback hoặc đo tải production.

Xem [lộ trình Phase 2.3B](ROADMAP.md) cho bước chuyển combo nâng cao lên máy chủ.
