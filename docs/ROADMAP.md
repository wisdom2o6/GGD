# Lộ trình

## Phase 1 | Nền tảng multiplayer

- Hoàn thành kết nối và quản lý phiên WebSocket, di chuyển do máy chủ mô phỏng, snapshot, nội suy người chơi từ xa và chế độ luyện tập offline.

## Phase 2 | Chiến đấu do máy chủ mô phỏng

1. Thêm lệnh thao tác chiến đấu vào giao thức, xác định cách máy chủ xử lý input một lần và kiểm tra hồi chiêu.
2. Chuyển mô phỏng nhảy, dash và dummy sang máy chủ. Thêm Z, HP, trạng thái kỹ năng, sự kiện trúng đòn và projectile khi client cần chúng để vẽ.
3. Chuyển combo, parry và kỹ năng. Kiểm thử với ít nhất hai client, bao gồm va chạm, tranh chấp hit theo tick và mất kết nối giữa giao tranh.
4. Đo độ trễ và jitter trong lúc chơi. Chỉ bổ sung prediction hoặc reconciliation cho di chuyển nếu số đo và trải nghiệm cho thấy cần thiết.

Tài khoản, lưu dữ liệu nhân vật, vật phẩm, nhiệm vụ, chat, matchmaking và triển khai production nằm ngoài Phase 1.
