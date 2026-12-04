# GGD Phase 3 · Ranh giới tích hợp

Phase 2 đạt [nghiệm thu có điều kiện](PHASE_2_ACCEPTANCE.md). Phase 3.0 đã đối chiếu trực tiếp thiết kế WQL trong Chương 1–2 của báo cáo học thuật. Phase 3.1 vẫn chờ triển khai và duyệt các quyết định còn mở.

- [Đối chiếu học thuật](design/ACADEMIC_REQUIREMENTS_ALIGNMENT.md) giữ luồng HTTP/WS, use case, UML và ERD gốc.
- [Ma trận truy vết](design/REQUIREMENTS_TRACEABILITY.md) ghi yêu cầu, hiện trạng, kiểm thử và quyết định cần duyệt.
- [Lộ trình PostgreSQL](design/DATABASE_IMPLEMENTATION_ROADMAP.md) chốt phạm vi review gồm bảy bảng `accounts`, `auth_sessions`, `character_classes`, `realms`, `maps`, `characters` và `character_stats`. 48 bảng còn lại đi theo phụ thuộc.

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

Xác thực theo thiết kế dùng JWT, Argon2id và access/refresh session. Hai biên mới của Node.js là HTTP cho account/character và authenticated join/resume cho WebSocket. Đề xuất quản lý controller độc quyền trong tiến trình authoritative và hoãn Redis đến khi có nhu cầu chia sẻ giữa nhiều tiến trình. `characters.version` quản lý xung đột ghi, còn thế hệ binding socket quản lý quyền điều khiển runtime. Trước Phase 3.1 cần duyệt chính sách token và validation. Trước khi mở tạo nhân vật và authenticated gameplay cần duyệt bộ chỉ số theo hệ phái, chính sách spawn/lưu/khôi phục và xử lý mất kết nối trong giao tranh.
