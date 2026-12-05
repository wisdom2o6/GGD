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

Triển khai snapshot compact đầy đủ, thương lượng với fallback legacy, rồi đo lại fan-out, throughput, RTT, khoảng nhận snapshot và backpressure. [Báo cáo Phase 2.5C](benchmarks/SNAPSHOT_OPTIMIZATION.md)

## Phase 2.5D | Latency & Responsiveness

Đo input đến Canvas và trace action authoritative. Bổ sung đường gửi sớm có giới hạn, giữ timeline remote 100 ms theo dữ liệu underrun và ghi đường cong parry theo điều kiện trễ. [Kết quả Phase 2.5D](benchmarks/LATENCY_RESPONSIVENESS.md)

## Phase 2.5E | PvP Fairness & Combat Balance

Đã đo độc lập parity/ID, uplink/downlink, cue trên Canvas, parry theo stage, combo, crowd control, Dash và spawn. Giữ luật sản phẩm và thử xoay encounter cùng cue ở receipt trong harness. [Báo cáo Phase 2.5E](benchmarks/PVP_FAIRNESS_BALANCE.md)

## Phase 2.5F | Final Stress Test & Phase 2 Acceptance

Theo dõi trạng thái kỹ thuật của ma trận 60 giây × 3, soak 64 client, churn, slow receiver và delay bất đối xứng. Dùng protocol người thật để xác nhận cue theo stage, ưu tiên cùng tick, thoát spawn và giao tranh nhiều attacker. [Nghiệm thu và phần còn lại](PHASE_2_ACCEPTANCE.md)

## Phase 3 | Xác thực và cơ sở dữ liệu

Phase 3.0 rà soát Chương 1–2 của báo cáo WQL. Phase 3.1 triển khai PostgreSQL và versioned migration cho bảy bảng. Phase 3.2 triển khai Account & Authentication qua HTTP. Phase 3.3 triển khai admission WebSocket xác thực, đồng bộ ban đầu, renewal, thu hồi runtime và kết nối lại với Player tạm. Phase 3.4 dành cho Character Management theo account đã xác thực, gồm kiểm quyền đọc/tạo/chọn và chính sách chỉ số khởi tạo. Persistent resume, ghi có version vào runtime và disconnect grace tiếp tục theo các pha đã bàn giao. [Phase 3.3](design/AUTHENTICATED_WEBSOCKET.md) · [Tài liệu bàn giao](PHASE_3_HANDOFF.md)
