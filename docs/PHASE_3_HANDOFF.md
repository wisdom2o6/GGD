# GGD Phase 3 · Ranh giới tích hợp

Phase 3 cần quyết định vòng đời danh tính và lưu dữ liệu trước khi triển khai. Quyết định chuyển pha phụ thuộc [nghiệm thu Phase 2](PHASE_2_ACCEPTANCE.md).

| Danh tính | Mã hiện tại hoặc vai trò dự kiến | Vòng đời |
| --- | --- | --- |
| Transport và session WebSocket | `GameServer` giữ map theo socket, slot chờ join và timer | Một lần kết nối. Close giải phóng slot và huỷ timer |
| Player authoritative | UUID tạo khi join, dùng bởi `GameWorld` và giao thức v1 | Defeat và respawn giữ UUID. Disconnect xoá entity, reconnect tạo UUID mới |
| Account | Danh tính xác thực bền vững, thiết kế Phase 3 | Có thể tồn tại khi mọi socket đã đóng |
| Character | Danh tính nhân vật thuộc account, thiết kế Phase 3 | Có thể xuất hiện qua nhiều Player runtime kế tiếp |

| Biên tích hợp | Trách nhiệm cần thiết kế |
| --- | --- |
| Admission | Giữ giới hạn transport và session, deadline pending, hủy công việc chờ khi socket đóng |
| Xác thực và thiết lập phiên | Xác minh danh tính ngoài simulation tick. Quyết định reconnect và nhiều phiên đồng thời, rồi gắn kết quả với đúng socket còn sống |
| Chọn và nạp nhân vật | Kiểm tra quyền sở hữu từ danh tính đã xác thực. Nạp projection dữ liệu ban đầu với deadline, huỷ khi disconnect và chống callback cũ |
| Spawn và runtime | Tạo Player từ dữ liệu đã xác minh. Giữ UUID và những ràng buộc gameplay trong `GameWorld`. Client vẫn gửi ý định qua giao thức |
| Disconnect và shutdown | Giải phóng slot, entity, phi kiếm, queue và timer đồng bộ theo vòng đời hiện tại. Nếu cần lưu, lấy bản sao trường được phép trước khi despawn, chuyển sang công việc lưu có giới hạn |
| Lưu dữ liệu | Chọn chính sách retry, idempotency, xung đột cập nhật và xử lý shutdown. Xác định ai sở hữu bản ghi khi socket mới nối trong khi lưu của phiên cũ đang chờ |

Pha combat, pending actions, attack buffer, parry window, dash timer, phi kiếm, snapshot history, combat presentation events, knockback và target hiện tại sống trong RAM. I/O lưu trữ cần tách khỏi loop 60 Hz và đường gửi snapshot 20 Hz.

Các ứng viên bền vững gồm account, định danh nhân vật, progression và các dữ liệu inventory, equipment, skills, quest khi có thiết kế sản phẩm. Phase 3 còn phải chốt cơ chế xác thực, chính sách thu hồi phiên, quyền điều khiển nhân vật, tài nguyên dùng cho I/O và điều kiện lưu. Các mục này là đầu vào thiết kế schema.
