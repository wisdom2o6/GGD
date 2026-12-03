# Quyết định kỹ thuật

| Quyết định | Lý do và hệ quả |
| --- | --- |
| Online là chế độ mặc định, offline qua `?mode=offline` | Người chơi có thể mở ngay chế độ online hoặc luyện tập độc lập với socket. Vòng lặp offline giữ thứ tự mô phỏng cũ. |
| Dùng `Player` trên máy chủ và chia sẻ hàm di chuyển tự do | Tái sử dụng gia tốc, ma sát, giới hạn tốc độ và biên nhân vật. Vòng lặp online chỉ gọi phương thức di chuyển. |
| Đấu trường cố định 1280 × 720 | Mọi client có cùng biên và tọa độ vật lý dù kích thước cửa sổ khác nhau. |
| Snapshot đầy đủ với WebSocket JSON | Dễ kiểm tra và đối chiếu theo tick trong Phase 1. Băng thông tăng theo số người chơi và số client nhận. |
| Snapshot mới nhất cho local, nội suy cho remote | Local dùng kết quả máy chủ mới nhất. Remote chấp nhận thêm độ trễ để chuyển động mượt hơn. |
| `ws` trên máy chủ và WebSocket gốc trong trình duyệt | Giữ ngăn xếp nhẹ. `ws` xử lý truyền tải, giới hạn payload và control ping/pong. [Tài liệu ws](https://github.com/websockets/ws/blob/master/doc/ws.md) |
| Node.js chạy TypeScript và test trực tiếp | Dùng cú pháp TypeScript có thể loại bỏ và kiểm tra kiểu qua `tsc`. Script `dev` khởi động hai tiến trình bằng Node, dùng IPC báo máy chủ dừng khi tiến trình điều phối thoát. |
| Tắt chiến đấu online trong Phase 1 | Giao thức chỉ nhận hướng đi và hướng nhìn. Các hệ thống combat vẫn chạy offline cho đến khi máy chủ có thể quyết định kết quả chiến đấu. |
