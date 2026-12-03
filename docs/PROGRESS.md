# Tiến độ Phase 1

## Baseline

- Git sạch trên nhánh `main` khi bắt đầu. Build gốc `tsc && vite build` thành công với Node.js 24.11.1 và Vite 8.3.8.
- Bản gốc chạy một người chơi, một dummy và các projectile trong trình duyệt. Chưa có server, giao thức hoặc bộ kiểm thử tự động.
- Không ghi nhận lỗi build có sẵn.

## Kết quả

- Máy chủ WebSocket cấp ID, giữ đấu trường chung, mô phỏng di chuyển, phát snapshot và dọn người chơi khi ngắt kết nối.
- Client giữ vòng vẽ Canvas riêng, hiển thị trạng thái kết nối, nội suy người chơi từ xa và thử kết nối lại.
- Offline giữ vòng lặp chiến đấu, entity, hiệu ứng và các phím điều khiển của nguyên mẫu.
- Hoàn thành `npm run typecheck`, `npm run build` và `npm test` trên Windows. Ba bài kiểm thử bao phủ hai client đồng thời, ID riêng, đồng bộ vị trí, biên thế giới, sequence, input hết hạn, despawn, dừng máy chủ, ping/pong, payload và lưu lượng không hợp lệ.
- Đã chạy `npm run dev` và xác nhận Vite phục vụ trang cùng máy chủ WebSocket lắng nghe tại `127.0.0.1:8080`.
- Hai phiên Chrome headless độc lập ở 1000 × 650 và 720 × 900 đều vẽ hai người chơi. Kiểm tra bằng input bàn phím, pixel Canvas và dữ liệu WebSocket cho thấy hai client nhận cùng snapshot theo tick, người chơi xuất hiện lại với ID mới sau kết nối lại và biến mất khi đóng cửa sổ. Chế độ offline đã được kiểm tra hiển thị dummy, nhảy và đánh thường.

## Giới hạn

Online chỉ hỗ trợ di chuyển và hướng nhìn. Thế giới nằm trong RAM, giới hạn 64 phiên và cho phép người chơi đi xuyên qua nhau. Snapshot gửi toàn bộ roster; chuyển động local hiển thị theo snapshot mới nhất và có độ trễ mạng. Chưa có prediction, rollback hoặc đo tải theo cấu hình production.

Xem [lộ trình Phase 2](ROADMAP.md) để biết thứ tự đưa chiến đấu lên máy chủ.
