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

Phase 3.0 rà soát Chương 1–2 của báo cáo WQL. Phase 3.1 triển khai PostgreSQL và versioned migration cho bảy bảng. Phase 3.2 triển khai Account & Authentication qua HTTP. Phase 3.3 triển khai admission WebSocket xác thực, đồng bộ ban đầu, renewal và thu hồi runtime. Phase 3.4 bổ sung đọc, tạo, chọn nhân vật thuộc account và bắt buộc Character ID khi JOIN. [Thiết kế Phase 3.4](design/CHARACTER_MANAGEMENT.md)

- **3.5A · Load & Save Foundation** nạp X/Y, autosave theo version và chờ write cũ giải quyết trước khi cấp quyền ghi mới. [Thiết kế](design/CHARACTER_PERSISTENCE.md)
- **3.5B · Disconnect Grace & Entity Resume** triển khai giữ entity theo profile phát triển, combat tiếp diễn và cấp controller mới sau JOIN/ACK. Cần duyệt chính sách sản phẩm và giới hạn còn lại của BR58. [Vòng đời](design/CHARACTER_RESUME.md)
- **3.5C · Final Save, Shutdown & Recovery** triển khai chụp X/Y tại despawn, drain theo deadline và phục hồi checkpoint PostgreSQL. [Thiết kế](design/CHARACTER_FINALIZATION.md) · [Bằng chứng](benchmarks/CHARACTER_FINALIZATION.md)
- **3.5D · Persistence Stress Test & Acceptance** tái lập cổng lỗi, sửa scheduler và xác minh sức chứa, fault, soak và recovery. [Nghiệm thu Phase 3.5](PHASE_3_5_ACCEPTANCE.md)

- **3.6A · UI Foundation & Authentication Screens** đã nghiệm thu local. Trang chính, form tài khoản, khôi phục phiên, sảnh, logout, offline và guest. [Thiết kế và bằng chứng](design/AUTHENTICATION_UI.md)
- **3.6B · Character Selection & Creation UI** đã nghiệm thu local. Có roster theo tài khoản, danh mục, tạo với profile phát triển và chọn nhân vật chủ động. [Thiết kế và bằng chứng](design/CHARACTER_UI.md)
- **3.6C · World Admission & Connection UX** đã nghiệm thu local. Nối nhân vật đã chọn với JOIN và ACK, hiển thị tiến trình kết nối và nối lại, thêm trình đơn trong thế giới. [Thiết kế](design/WORLD_ADMISSION_UI.md)
- **3.6D · UI Polish, Accessibility & Acceptance** nghiệm thu tương tác và khả năng tiếp cận của toàn bộ luồng UI.

[Tài liệu bàn giao](PHASE_3_HANDOFF.md)


## Phase 3.6D

Cổng bàn giao vào Phase 3.7 · Security, Testing & Acceptance theo [Nghiệm thu Phase 3.6](PHASE_3_6_ACCEPTANCE.md).


## Phase 3.7A

- **3.7A · Security Audit & Threat Modeling** hoàn thành kiểm toán local. [Báo cáo](security/SECURITY_AUDIT.md)
- **3.7B · Security Hardening & Abuse Resistance** dự kiến xử lý quyền DB, proxy/TLS, phản hồi đăng ký, budget admission và audit trail.
- **3.7C · Integrated Security & Reliability Testing** dự kiến xác minh cấu hình đích và cổng hồi quy bảo mật/tài nguyên.
- **3.7D · Final Phase 3 Acceptance** dự kiến chốt theo bằng chứng đã chạy và các quyết định sản phẩm. [Thứ tự ưu tiên và test plan](security/SECURITY_TEST_PLAN.md)


## Phase 3.7B

Kết quả hardening local và phạm vi cổng dành cho 3.7C nằm trong [báo cáo](security/SECURITY_HARDENING.md).

## Phase 3.7C

**CONDITIONALLY ACCEPTED** trong phạm vi fixture local. Việc chuyển role persistent, xác minh staging và lưu audit tập trung có đường hoàn tất riêng. Phase 3.7D chờ đánh giá các cổng còn mở. [Báo cáo kiểm thử](security/INTEGRATED_SECURITY_TESTING.md)


## Phase 4.1 + Phase 5.1A · RPG và Bích Lâm

Bích Lâm là bản đồ PvE 2.400 × 2.400 với lối vào từ danh sách nhân vật. Lát cắt gồm chỉ số Kiếm Tu, tài nguyên Tam Kiếm Trận, quái có lãnh địa, EXP có sổ cấp thưởng, va chạm server và camera Canvas. [Thiết kế và bằng chứng](design/RPG_WORLD_FOUNDATION.md)

Phase 3 tiếp tục **CONDITIONALLY ACCEPTED**. Hạng mục 3.7D còn mở gồm chuyển role PostgreSQL persistent, GGD-SEC-02, điều tra burst-test gốc, dọn thư mục fixture còn sót, xác minh triển khai production, và các ca accessibility/browser còn lại.

Gói tiếp theo đề xuất gồm hành trình Bích Lâm có nhiệm vụ ngắn, phần thưởng nhiệm vụ dùng cùng cơ chế định danh và điểm hồi sinh theo trạm. Duyệt luật nhận nhiệm vụ, chính sách ghi bản đồ/vị trí bền vững và nhịp phần thưởng qua playtest trước khi mở vật phẩm hoặc tu luyện.

## Phase 4.2 + Phase 5.2 · Nhiệm vụ và tương tác

Bích Lâm có Mộc Linh, Trạm dẫn đường, Linh Đài, nhật ký và bản đồ nhỏ. Chuỗi Q001–Q003 ghi trạng thái nhân vật và EXP trong PostgreSQL. Trạm dẫn đường ghi mốc nhiệm vụ theo nhân vật. Chính sách hồi sinh và checkpoint vị trí giữ phạm vi của Phase 5.1A. [Luồng chơi và kết quả](design/QUEST_WORLD_INTERACTION.md)

Phase 3 vẫn **CONDITIONALLY ACCEPTED** theo các hạng mục 3.7D ghi ở trên. Migration nhiệm vụ được kiểm chứng trên fixture cô lập. Việc triển khai persistent và production thuộc cổng riêng.

## Accelerated Package 03 · Chiến lợi phẩm và trang bị

Bích Lâm có chiến lợi phẩm riêng cho người kết liễu, túi 30 ô, ví Linh Thạch và ba ô trang bị. Hành trang một lần từ Mộc Linh mở đường thử kiếm, giáp, ngọc và đan. [Gameplay, lưu trữ và kiểm chứng](design/LOOT_INVENTORY_EQUIPMENT.md)

Phase 3 giữ trạng thái **CONDITIONALLY ACCEPTED** và các hạng mục 3.7D ở trên.

## Accelerated Package 03B · Cửa hàng Mộc Linh

Đã thêm sáu mặt hàng bán bằng Linh Thạch, kiểm phạm vi và controller ở server, ghi ví/túi/biên nhận trong một giao dịch, và phục hồi lượt mua chưa rõ kết quả. Giá dùng cho phát triển. Cân bằng qua người chơi thật, Q004 và tách stack vẫn còn mở. [Thiết kế và kiểm chứng](design/NPC_SHOP_ECONOMY.md)

## Accelerated Package 04 · Tu luyện và cảnh giới

Linh Đài mở tu luyện sau Q003. Luyện Khí, Trúc Cơ và Kim Đan có chín tầng mỗi cảnh giới. Cảnh giới cộng chỉ số vào chiến đấu Bích Lâm và mở các mốc kinh mạch. Cân bằng phát triển và hệ phân bổ kinh mạch độc lập còn trong roadmap. [Thiết kế và kiểm chứng](design/CULTIVATION_REALM_PROGRESSION.md)

## Accelerated Package 05 · Ba hệ phái

Bích Lâm hỗ trợ Kiếm Tu, Pháp Tu và Trận Sư với profile, vũ khí hành trang và chiến đấu phía server theo hệ phái. Đấu trường dùng Kiếm Tu. Ưu tiên tiếp theo là mở rộng thế giới với Thiên Cơ Thành và nội dung PvE. [Thiết kế và kiểm chứng](design/CHARACTER_CLASSES_COMBAT.md)

## Package 06 · Thế giới liên vùng

Đã nối Thiên Cơ Thành ↔ Bích Lâm ↔ Huyền Cơ Di Tích, có chuyển vùng xác thực, vùng an toàn, một boss chung và Q005–Q007. Công kết liễu là điều kiện thưởng hiện hành. Cân bằng dài hạn, quyền thưởng nhóm và lưu tọa độ liên vùng bền vững còn mở. Phase 3 giữ **CONDITIONALLY ACCEPTED** và các mục 3.7D đã liệt kê.

[Triển khai và chứng cứ](design/WORLD_EXPANSION_BOSS_SYSTEM.md)
