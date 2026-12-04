# Lộ trình

## Phase 1 | Nền tảng multiplayer

- Hoàn thành kết nối và quản lý phiên WebSocket, di chuyển do máy chủ mô phỏng, snapshot, nội suy người chơi từ xa và chế độ luyện tập offline.

## Phase 2.1 | Kỹ năng di chuyển

Hoàn thành nhảy/dash authoritative, yêu cầu một lần trong giao thức v1, hiệu ứng Canvas và kiểm thử hai client.

## Phase 2.2 | Dummy và đánh thường

Hoàn thành dummy thụ động dùng chung, nhịp đầu đánh thường trên đất và trên không, HP, trạng thái gục/reset và phản hồi hit. Đã kiểm thử cả hai người đánh cùng mục tiêu và rời phiên giữa giao tranh.

## Phase 2.3A | Dummy phản công

Hoàn thành chọn mục tiêu, khóa hướng, phản công cận chiến, hit reaction và hồi phục tạm thời của player trên máy chủ.

## Phase 2.3B | Combo nâng cao

Hoàn thành ba nhịp đất, ba nhịp không chiến và hiệu ứng đập đất. Máy chủ quản lý cửa sổ combo, bộ đệm và gián đoạn khi dummy phản công. Cả sáu nhịp đều dùng được online.

## Phase 2.3C | Parry và phòng thủ

Hoàn thành parry cận chiến từ hai điều khiển gốc, kiểm tra tiếp xúc, cooldown và phản ứng khi thành công hoặc thất bại. Đã kiểm thử hai người cùng đứng trong hitbox và độ trễ uplink mô phỏng.

## Phase 2.4A | Projectile authoritative

Hoàn thành Tam Kiếm Trận, ownership, vòng đời, va chạm XY/Z và sự kiện impact trên máy chủ. Phi kiếm chỉ gây sát thương lên dummy.

## Phase 2.4B | PvP authoritative

Hoàn thành PvP tùy chọn ở máy chủ, với combo, phản ứng, Parry và Tam Kiếm Trận theo cùng snapshot authoritative. PvE mặc định và offline tiếp tục hoạt động. Kiểm thử ưu tiên nhiều mục tiêu, thứ tự cùng tick, quyền owner, rời phiên, gục và hồi sinh.

## Phase 2.5A | Performance Benchmark & Observability

Hoàn thành bộ đo tùy chọn, bộ tạo tải WebSocket thật, báo cáo tái lập và baseline theo số client. [Baseline](benchmarks/BASELINE.md)

## Phase 2.5B | Network Stability & Backpressure

Đã triển khai vòng đời slot rõ ràng, kiểm tra backlog dự kiến, backoff có jitter, và đo riêng nhóm khỏe khi nhiều socket dừng đọc. [Đối chiếu Phase 2.5B](benchmarks/NETWORK_STABILITY.md)

## Phase 2.5C | Snapshot & Bandwidth Optimization

Đo chi phí phát và byte/s theo số người nhận trước mỗi thay đổi. Ưu tiên giảm payload snapshot và số byte phải ghi cho mỗi socket. Đo lại fan-out, healthy RTT, khoảng nhận snapshot và backpressure ở 64 client, gồm nhóm nhiều socket dừng đọc. Tiếp tục đối chiếu đầy đủ HP, trạng thái và combat event trong lần kết nối mới.

## Phase 2.5D | Latency & Responsiveness

Đo telegraph đến lúc vẽ, input đến lúc server xử lý và xác nhận đến lúc client hiển thị. Tách RTT, jitter, tick/snapshot và nội suy.

## Phase 2.5E | PvP Fairness & Combat Balance

Mở rộng thử nghiệm thứ tự cùng tick dưới phân bố ID, tick và độ trễ khác nhau. Kiểm tra mật độ spawn, combo trên không, stagger Parry PvP và Dash xuyên phi kiếm.

## Phase 2.5F | Final Stress Test & Phase 2 Acceptance

Chạy ma trận dài, soak và điều kiện mạng đại diện. Đối chiếu baseline, ổn định, hồi quy gameplay và tiêu chí nghiệm thu trước Phase 3.

## Phase 3 | Xác thực và cơ sở dữ liệu

Xác định tài khoản, dữ liệu nhân vật cần lưu và cách nối phiên online với danh tính bền vững. Phi kiếm và trạng thái giao tranh ngắn hạn tiếp tục nằm trong RAM.
