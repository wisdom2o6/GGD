# GGD · Nghiệm thu Phase 2

**CONDITIONALLY ACCEPTED.** Các cổng correctness, giới hạn tài nguyên, tương thích và reliability đều có phép thử đạt trong phạm vi local. Ma trận đạt 105/105 ID, stress đạt 4/4 cấu hình, impairment đạt 14/14 cấu hình, soak đạt cả hai profile A/B. Phase 3 có thể chuyển sang review thiết kế xác thực và lưu trữ. Nghiệm thu trải nghiệm, cân bằng PvP, WAN và độ bền liên tục nhiều giờ còn mở.

## Bản được thử

Git HEAD `91a61fa20c51540447f745c27d1598d1877cb5c0`. Baseline có thay đổi Phase 2.5E chưa commit trong README, tài liệu kiến trúc, phương pháp, quyết định, giao thức, tiến độ, lộ trình và báo cáo fairness, cùng `package.json`, `parry-latency.mjs`, `responsiveness.mjs`, `balance.mjs`, `duel-network.mjs` và `fairness.test.mjs`. Typecheck, Vite build và 107/107 test qua ở baseline. Hồi quy sau bổ sung coverage đạt 110/110. Mã sản phẩm `src/` tiếp tục dùng phiên WebSocket v1, authoritative world trong RAM, PvE/PvP, legacy/compact và luyện tập offline. Phase 2.5F bổ sung công cụ đo, fixture, kiểm thử và tài liệu.

## Truy vết yêu cầu

| Yêu cầu | Bằng chứng | Trạng thái |
| --- | --- | --- |
| Kết nối, join/welcome, disconnect, reconnect, late join | `network.test.ts`, `stability.test.mjs`, Chrome ba viewport | PASS |
| Session ownership, stale seq, duplicate action, trạng thái defeat và cooldown | `network.test.ts`, `movement.test.ts`, `combo.test.ts`, `parry.test.ts`, `projectile.test.ts`, `pvp.test.ts` | PASS |
| 64 slot gồm pending, 72 transport, HTTP 503, lỗi join, timeout, old callback, shutdown cạnh reconnect | `stability.test.mjs`, `network.test.ts`, `benchmark.test.mjs` và churn ghi riêng trong raw | PASS |
| Số hữu hạn, schema, giới hạn 1.024 byte, burst token, trường authoritative | `network.test.ts`, `combo.test.ts`, `parry.test.ts`, `projectile.test.ts`. Có ca malformed, binary, phiên bản sai và rate limit trên WebSocket local | PASS |
| Di chuyển, gia tốc/ma sát, biên, Jump, Dash, restriction và hit reaction | `movement.test.ts`, `counterattack.test.ts`, `pvp.test.ts`, Chrome di chuyển và landing | PASS |
| Sáu stage, buffer và reset, Dummy counterattack, Parry đúng/trượt, stagger/knockback, defeat/respawn | `combat.test.ts`, `combo.test.ts`, `counterattack.test.ts`, `parry.test.ts`, `pvp.test.ts` và Chrome | PASS |
| Tam Kiếm Trận, sweep, owner/self exclusion, trần 384, cleanup, hit giữa snapshot | `projectile.test.ts`, `pvp.test.ts`, `snapshotCodec.test.ts`, `network.test.ts`, Chrome, burst | PASS |
| PvE/PvP, cooldown và combo độc lập, nhiều mục tiêu, thứ tự cùng tick | `network.test.ts`, `pvp.test.ts`, `fairness.test.mjs`, `balance.mjs` | PASS |
| Overflow 128 event, HP authoritative, không replay hiệu ứng cũ | `pvp.test.ts`, `snapshotCodec.test.ts`, mixed-format live test có filtering theo tick join. Overflow có thể bỏ hiệu ứng cũ | PASS |
| Legacy/compact cùng arena, browser mới với server 2.5B | `snapshotCodec.test.ts`, `network.test.ts` và Chrome 158 với archive 2.5B | PASS |
| Offline | Các ca so hành vi chia sẻ trong `movement/combo/combat/parry/projectile.test.ts` và Chrome offline đi qua đường Canvas thực | PASS |
| Browser ba viewport | Chrome headless 158.0.8127.91. 11 check đạt, gồm phím E, chuột phải, phím 2, Dummy HP, Player HP và hit feedback. Fixture đặt XY/Z/HP và tạo lại trạng thái Player | PASS |
| Fairness hồi quy hiện trạng | Parity đổi 20–20, parity cố định 40–0 và đổi ID đảo bên thắng. Duel WebSocket và fixtures tiếp tục ghi ảnh hưởng do uplink | PASS |
| Fairness trải nghiệm và cân bằng | Fixed-parity, uplink, phản ứng qua Canvas, stagger do nhiều người và áp lực ở spawn còn là hạn chế | CONDITIONAL |
| Rate, timing, payload, gap, churn và nhóm slow | 105/105 ID ma trận đạt ở phép đo dùng để xét cổng. Bốn nhóm slow và 14 cấu hình impairment có phép đo đạt ngưỡng. Các lần trượt ban đầu có bản ghi riêng. [Stress test](benchmarks/FINAL_STRESS_TEST.md) | PASS |
| Soak 64 client | Một lượt A, ba lượt B, mỗi lượt hơn 1.800 giây. Không mất client khỏe ngoài lịch. Cleanup cơ bản đạt cả bốn lần, lượt B cuối ghi trực tiếp 0 timer và worker exit 0 | PASS |
| Xu hướng RSS dài hạn | RSS đỉnh 183,52 MiB qua bốn lượt. Chẩn đoán 540 giây cho thấy V8 young space lớn hơn trong khi heap sử dụng sau GC giảm. Theo dõi tiếp ở soak C | CONDITIONAL |
| Test người thật, LAN/WAN thật, soak C nhiều giờ | Chưa thực hiện ở mốc báo cáo. Dùng [protocol playtest](PLAYTEST_PROTOCOL.md) và lệnh soak C trong báo cáo tải | NOT TESTED |
| Gap nhóm khỏe trong slow workload một client | Chỉ có receiver bị pause | NOT APPLICABLE |

## Quyết định chuyển pha

Kiểm tra Phase 2 đánh giá tính đúng, giới hạn tài nguyên và reliability trong môi trường đã đo. Kết quả nội máy và JSON delay cần được đánh giá riêng với dữ liệu LAN/WAN và playtest trước khi quyết định phát hành rộng. Theo dõi từng hạn chế trong [technical debt](TECHNICAL_DEBT.md). Thiết kế danh tính và vòng đời lưu trữ có ranh giới trong [bàn giao Phase 3](PHASE_3_HANDOFF.md).

Các lượt trượt ban đầu được giữ riêng. Lỗi phân loại trong harness slow receiver có ca tái lập, regression test và đo lại. Những đột biến fan-out hiếm còn mở về nguyên nhân, và các phép đo được chọn đạt cổng overrun đặt từ đầu. Chưa phát hiện lỗi correctness hoặc an toàn tài nguyên có khả năng chặn Phase 3 trong phạm vi kiểm thử. [Benchmark và các phép đo lại](benchmarks/FINAL_STRESS_TEST.md)

## Hồi quy fairness và gameplay

- 400 fixture thứ tự, 54 fixture combo và 12.992 trial Parry deterministic chạy lại. Alternating parity cho 20–20, fixed-even cho 40–0, đổi ID cho 0–40, đổi thứ tự join hoặc đối xứng sân vẫn cho 40–0. Có bài lethal, đối thủ thứ ba/thứ tư, Dash qua phi kiếm và respawn.
- 36 duel WebSocket khi có 8, 32 và 64 client. Mỗi độ tải có bốn lượt loopback và bốn lượt mỗi hướng bất đối xứng. Bên uplink thấp thắng cả bốn lượt trong từng chiều bất đối xứng. Loopback cho 2–2, 1–3 và 3–1 theo thứ tự ba mức tải. Đây là số lượt trong fixture đã đặt, kết quả nhạy với tick.
- Ground 1 reactive Parry theo cue Canvas trượt 4/4 trên loopback. Cue receipt dưới delay mô phỏng 50/50 ±15 ms cũng trượt 4/4. Browser acceptance xác nhận input E và chuột phải, kể cả một ca E thành công với fixture input đã đặt lịch. Hai phép thử kiểm tra các điều kiện timing khác nhau.
- Ground combo với đối thủ đứng yên cho 70 HP trong 1,50 giây. Aerial đi đủ ba stage, mất 18 HP ở fixture chịu tách Z. Sau hit/stagger có cửa sổ hạn chế input và người chơi có thể bị áp lực ngay khi hết bảo vệ respawn. Các đề xuất xoay theo encounter và early telegraph ở mức thử nghiệm.

Kết quả raw nằm ở `qa-20261204-123400-006`, `focused-20261204-123834-642` và `final-qa-20261204-124443-709` dưới thư mục Phase 2.5F.

## Tệp Phase 2.5F

| Tạo mới | Cập nhật |
| --- | --- |
| `scripts/benchmark/acceptance.mjs`, `scripts/benchmark/browser-acceptance.mjs` | `package.json`, `scripts/benchmark/{LoadClient,options,run,worker}.mjs` |
| `docs/PHASE_2_ACCEPTANCE.md`, `docs/benchmarks/FINAL_STRESS_TEST.md` | `tests/{benchmark,stability}.test.mjs`, `tests/network.test.ts` |
| `docs/TECHNICAL_DEBT.md`, `docs/PHASE_3_HANDOFF.md`, `docs/PLAYTEST_PROTOCOL.md` | `README.md`, `docs/{ARCHITECTURE,NETWORK_PROTOCOL,DECISIONS,PROGRESS,ROADMAP,BENCHMARK_METHODOLOGY}.md` |

Raw JSON, CSV, Markdown, ảnh và log nghiệm thu nằm dưới `benchmarks/results/phase25f/`. Git status đầu phiên và cổng baseline nằm trong `baseline.json`. Cấu hình và định danh lần thử nằm ở manifest. Các báo cáo benchmark lịch sử nằm ở thư mục cũ.
