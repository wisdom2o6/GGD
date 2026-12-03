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

## Phase 2.3B

- Baseline Phase 2.3A đạt typecheck, build và 30/30 bài kiểm thử. Sau triển khai, typecheck, build và 41/41 bài kiểm thử đạt.
- Kiểm thử tick cố định xác nhận cả sáu nhịp có sát thương, hitbox và hiệu ứng dọc theo định nghĩa gốc. Đã bao phủ đòn hụt, kết thúc nhịp ba, reset do chờ, đệm đúng lúc, trùng ID, yêu cầu hết hạn, burst, tiếp đất, Jump/Dash cancel và dummy ngắt chuỗi. Hai người đánh cùng tick ở các nhịp khác nhau cập nhật một thanh HP theo thứ tự vào trận.
- Hai phiên Chrome headless 1000 × 650 và 720 × 900 đều thấy ba nhịp đất và ba nhịp trên không của nhau. Chuỗi đất của A trúng 15, 20, 35 HP và đưa dummy từ 100 xuống 85, 65, 30. Cả hai phiên nhận cùng snapshot khi hai người ở hai nhịp khác nhau, đợt bấm sớm không vượt recovery và nhịp về 1 sau cửa sổ chờ. Nhảy, dash, dummy ngắt đòn, gục, hồi phục và vào lại phiên đã được thử trong trình duyệt.
- Trình duyệt offline đã chạy đủ ba nhịp đất, parry và projectile. Kiểm thử tick đối chiếu cả hai vòng lặp về vị trí, pha đánh, độ cao và reset. Kiểm thử aerial slam xác nhận snapshot chứa thời gian vòng sóng.

## Phase 2.3C

- Baseline Phase 2.3B đạt typecheck, build và 41/41 bài kiểm thử. Sau triển khai, typecheck, build và 52/52 bài kiểm thử đạt.
- Kiểm thử tick xác nhận kích hoạt và hết hạn cùng tick tiếp xúc, đòn hụt, cooldown, recovery, nhảy/dash, nối và hủy combo, xung đột trong bộ đệm, hai người cùng phòng thủ, giới hạn một tiếp xúc và reset khi gục. Kiểm thử WebSocket xác nhận hai client nhận cùng HP, sự kiện và phản ứng; người vào sau hoặc kết nối lại không phát lại sự kiện cũ.
- Hai phiên Chrome headless 1000 × 650 và 720 × 900 đã dùng E và chuột phải để parry thành công. Cả hai client vẽ vòng phòng thủ và dòng xác nhận, HP giữ ở 100 cho lần đỡ thành công. Bấm sớm và sau tiếp xúc đều mất 20 HP. Cũng đã kiểm tra bấm liên tục, hủy pha thu đòn, Jump/Dash, gục, hồi sinh và ngắt kết nối khi đang active.
- Với relay áp dụng uplink 140–148 ms và giữ thứ tự tin nhắn, bấm tại cùng mốc startup tới máy chủ sau tiếp xúc và mất 20 HP. Thử nghiệm mô phỏng một chiều trên máy local, không thay đổi cửa sổ parry.
- Offline trong Chrome đã kiểm tra vòng xanh/đỏ, đánh thường và projectile. Kiểm thử tick riêng xác nhận parry offline vẫn dùng hit-stop 0,065 giây và projectile vẫn gây sát thương theo stagger.

## Phase 2.4A

- Baseline Phase 2.3C đạt typecheck, build và 52/52 bài kiểm thử. Sau triển khai, typecheck, build và 64/64 bài kiểm thử đạt.
- Kiểm thử tick bao phủ thời điểm phóng, hướng, cooldown, ID/owner, thời gian sống, va chạm sượt mép, sát thương stagger, thứ tự melee và projectile, gục/hồi sinh và dọn kiếm khi rời phiên. Kiểm thử WebSocket xác nhận hai client cùng nhận state và impact. Ở cấu hình test 10 Hz, một volley gần dummy gây ba hit trong tick sinh và client nhận cả ba sự kiện mà không có phi kiếm sống trong snapshot.
- Hai phiên Chrome headless 1000 × 650 và 720 × 900 cùng dùng phím 2 và vẽ sáu kiếm, vệt sáng, vòng impact và số sát thương. Hai kiếm khác owner gây 14 HP mỗi đòn, đưa dummy từ 100 xuống 72. Đã thấy kiếm đi xuyên người chơi, đòn hụt hết hạn trong biên, dọn đạn khi chủ đóng phiên và client mới nhận HP 72 mà không phát lại hit.
- Chrome đã kiểm tra combo đất, parry cận chiến và phi kiếm offline. Kiểm thử riêng giữ nguyên vệt sáng, sát thương và hit-stop 0,025 giây offline.
- Một snapshot mẫu có 64 player và 192 phi kiếm thật sau khi đồng thời thi triển là 45.728 byte JSON. Khi nhân bản danh sách lên 384 phi kiếm để đo riêng kích thước, payload mẫu là 77.335 byte, chưa tính sự kiện. Đây là số đo kích thước mẫu, không phải kiểm thử tải mạng hoặc công suất 64 phiên.

## Giới hạn

Online hỗ trợ sáu nhịp combo, dummy phản công, parry cận chiến và Tam Kiếm Trận vào dummy. PvP, projectile thù địch và phòng thủ projectile nằm ngoài phase này. Thế giới online nằm trong RAM, giới hạn 64 phiên và cho phép người chơi đi xuyên qua nhau. Dummy, phi kiếm, HP, hiệu ứng xác nhận và người chơi từ xa hiển thị trễ thêm khoảng 100 ms ở cấu hình mặc định. Kiếm tồn tại giữa hai snapshot có thể chỉ hiện vòng impact và số sát thương. Máy chủ chưa dùng prediction, rollback hoặc kiểm thử tải production.

Xem [lộ trình Phase 2.4B](ROADMAP.md) cho PvP.
