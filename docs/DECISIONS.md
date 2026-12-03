# Quyết định kỹ thuật

| Quyết định | Lý do và hệ quả |
| --- | --- |
| Online là chế độ mặc định, offline qua `?mode=offline` | Người chơi có thể mở ngay chế độ online hoặc luyện tập độc lập với socket. Vòng lặp offline giữ thứ tự mô phỏng cũ. |
| Dùng chung mô phỏng di chuyển trong `Player` | Online và offline dùng cùng hàm gia tốc, ma sát, trọng lực, nhảy, hướng dash, hồi chiêu và kẹp biên. Offline giữ vòng lặp chiến đấu và hiệu ứng của nguyên mẫu. |
| Đấu trường cố định 1280 × 720 | Mọi client có cùng biên và tọa độ vật lý dù kích thước cửa sổ khác nhau. |
| Snapshot đầy đủ với WebSocket JSON | Dễ kiểm tra và đối chiếu theo tick trong Phase 1. Băng thông tăng theo số người chơi và số client nhận. |
| Snapshot mới nhất cho local, nội suy cho remote và dummy | Cờ dash, pha đánh và HP đổi tại mốc snapshot. Phản hồi hit hiện cùng snapshot chứa HP mới của dummy. |
| `ws` trên máy chủ và WebSocket gốc trong trình duyệt | Giữ ngăn xếp nhẹ. `ws` xử lý truyền tải, giới hạn payload và control ping/pong. [Tài liệu ws](https://github.com/websockets/ws/blob/master/doc/ws.md) |
| Node.js chạy TypeScript và test trực tiếp | Dùng cú pháp TypeScript có thể loại bỏ và kiểm tra kiểu qua `tsc`. Script `dev` khởi động hai tiến trình bằng Node, dùng IPC báo máy chủ dừng khi tiến trình điều phối thoát. |
| Mở rộng giao thức v1 bằng trường tùy chọn | `welcome` thông báo hỗ trợ nhảy/dash và đánh thường riêng. `action.id` phân biệt các lần nhấn và độc lập với `seq` của hướng đi/ngắm. Hàng đợi máy chủ lưu yêu cầu qua các gói di chuyển tiếp theo. |
| Dùng chung máy trạng thái đánh thường | Online chọn nhịp đầu của cấu hình mặt đất hoặc trên không. Offline tiếp tục nối combo và dùng hit-stop. Máy chủ xử lý theo tick cố định để thời gian của người chơi khác không bị dừng khi một đòn trúng. |
| Một dummy phản công dùng chung | Dùng lại hitbox, thời lượng, knockback và stagger offline. Online thêm tầm phát hiện bằng tầm đánh cộng bán kính player, chọn gần nhất và phá hòa theo thứ tự vào trận. Người đã khóa được thử va chạm trước, rồi đến người khác trong hình quạt. |
| Tiếp tục vung đòn khi mục tiêu rời phiên | Xóa ID mục tiêu ngay và giữ hướng cuối cùng. Một cú vung có tối đa một lần tiếp xúc, kể cả khi player né bằng trạng thái dash. Player hành động trước dummy theo thứ tự của vòng lặp offline. |
| Hồi phục tạm thời từ 0 HP | Player và dummy trở về spawn sau 0,6 giây. Player giữ ID và các watermark của phiên. Input phát sinh trong thời gian gục được bỏ, và kết nối mới vẫn cấp ID mới. |
| Sự kiện hit đi cùng snapshot | `combatEvents` và `counterattackEvents` dùng chung ID, giới hạn bộ đệm và bộ lọc phiên. Mảng tùy chọn riêng cho phản công giữ được cách đọc của client Phase 2.2. Client chỉ vẽ hiệu ứng từ sự kiện và đọc HP từ snapshot. |
