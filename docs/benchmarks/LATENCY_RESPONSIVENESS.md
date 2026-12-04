# Phase 2.5D · Latency & Responsiveness

Gửi sớm có giới hạn làm giảm chờ lấy mẫu input. Với 50 ms mỗi chiều và jitter ±15 ms, đối chứng Chrome dùng cùng mã server/client ghi **182,2 → 165,8 ms p50** từ phím đến Canvas, giảm **9,0%**. P95 là **216,0 → 215,0 ms**. Đạt cải thiện p50 trong điều kiện thử, dưới mục tiêu thăm dò 30%. Timeline remote vẫn dùng hai chu kỳ snapshot, tương đương 100 ms mặc định.

## Baseline, phương pháp và tiêu chí

Đo baseline từ bản Phase 2.5C trong workspace, gồm các thay đổi Phase 2.5C chưa commit. Sao chép `src/` và `index.html` trước khi sửa. Typecheck, build và 97/97 test baseline đạt. Máy Windows chạy Node 24.11.1, Chrome headless 158 và WebSocket loopback thật. Tách các lượt load generator và trình duyệt. Đối chứng browser bổ sung dùng cùng mã nguồn Phase 2.5D với hoặc thiếu đường gửi sớm qua probe.

- **Input-send** đi từ con trỏ clock tại DOM capture đến lời gọi gửi WebSocket của app. Actions còn ghi thời điểm cấp ID. Lịch impairment lớp ứng dụng bắt đầu ở lần gọi send. **Input-Canvas** dùng cùng browser monotonic clock đến khi Renderer đã vẽ mẫu đầu tiên thỏa điều kiện. Movement dùng ngưỡng X tăng hơn 1 đơn vị từ fixture ổn định. Jump/dash/attack/cast dùng flag canonical. Thời gian này đo software input đến hoàn tất lệnh vẽ Canvas trong Chrome headless.
- **Receipt-to-Canvas** dùng giờ đến tại rìa handler và giờ Canvas, cùng clock. Probe tính cả parse, validate, đưa snapshot vào buffer và cập nhật status trong `decodeAndDispatchMs`. Giờ nhận dùng mốc sau delay inbound nhân tạo. Bản ghi server dùng `performance.now()` riêng. Tick, UUID, seq, action ID và event ID giúp ghép bản ghi, không dùng timestamp của miền này trừ miền kia.
- **RTT** load generator đo từ ping/pong cùng nonce trên clock của generator. Delay FIFO theo từng chiều cộng jitter có seed và clamp ở 0. Spike thêm delay mỗi tin thứ 29, làm các tin sau có thể dồn lại. Đây là scheduling tin ứng dụng trên WebSocket thật. Pause dùng `ws.pause()` để dừng đọc TCP. Mô hình không đo one-way network chính xác từ RTT/2, không có packet loss nhân tạo và chưa có số input-to-photon.
- Trước đối chiếu đặt mục tiêu gần 60 Hz tick và 20 Hz snapshot, tick p95 dưới 16,67 ms, bảo toàn tương thích/wire và gameplay, queue hữu hạn, không mất socket khỏe. 30% giảm latency movement ở tình huống trung bình là mục tiêu thăm dò. Số mẫu trình duyệt ít, p95/p99 có thể cùng trỏ mẫu lớn nhất.

## Acknowledgement và tương quan action

`lastProcessedSeq` báo hướng/ngắm mới nhất mà tick đã đọc khi input còn hạn. Server có thể nhận vài gói trước một tick và chỉ đọc gói mới nhất. Hướng đọc trong dash, stagger hoặc pha đánh vẫn có seq đã xử lý, dù bị giới hạn chuyển động. Gói seq trùng/cũ bị bỏ. Hướng của gói mới vẫn có thể được áp dụng khi action đi kèm bị từ chối. Trình duyệt cấp action ID riêng theo phiên. FIFO transport chuyển tối đa một action vào bộ đệm gameplay tại mỗi tick. Hướng ở gói mới và thời điểm thực thi action là hai mốc khác.

`LatencyTrace` tùy chọn ghi vào ring in-process 8.192 mẫu mặc định. Harness cấp 32.768 mẫu. Kết nối mới có UUID riêng và không dùng metadata gameplay phiên cũ. Ghi thời điểm nhận, validate, áp dụng seq, nhận vào hàng đợi, thay thế/hết hạn, bắt đầu action, active, trúng/hụt, bị ngắt, parry, spawn, impact, tạo event, tạo snapshot và bắt đầu gửi. Bộ đệm action giữ `id/seq/type` cùng hạn nhận hiện có. Trace ghép cú chém với ID hiệu ứng, parry với action của người đỡ, và cả ba kiếm với action cast thông qua ID kiếm. Kiếm kết thúc được ghi riêng với tác động để phân biệt hết đời và hit. Buffer snapshot client vẫn tối đa tám mẫu, sự kiện vẫn tối đa 128. Trace không ghi disk trong loop và không thêm byte vào legacy hay compact.

```mermaid
sequenceDiagram
    participant B as Browser clock
    participant S as Server clock
    B->>B: DOM và cấp seq/action ID
    B->>S: Gửi input
    S->>S: Validate, nhận vào queue, buffer, thực thi
    S->>S: Active, contact hoặc volley, snapshot tick
    S-->>B: Snapshot với seq và event ID hiện có
    B->>B: Giải mã, chọn mẫu, vẽ Canvas
```

Gói gửi sớm gọi cùng `sendInput`, chịu một lần thành công mỗi 66,7 ms và tiếp tục nhịp 30 Hz. Tổng sustained theo cấu hình là tối đa khoảng 45 input/s cộng sai lệch theo cửa sổ đo, dưới ngân sách server 60 tin/s. Việc dồn cạnh chỉ giúp action đầu hàng đợi. Khi client đang bị chặn bởi giới hạn gửi hoặc buffer socket, nhịp định kỳ xử lý phần còn lại. Không thêm speculative animation hay dự đoán xác nhận sát thương, parry và defeat.

## Chrome và xử lý gameplay

| Điều kiện | Số lần mỗi bên | Input → send p50 trước → sau, ms | Movement → Canvas p50, ms | Movement → Canvas p95, ms |
| --- | ---: | ---: | ---: | ---: |
| Baseline archive, loopback | 12 | 29,5 → 0,0 | 95,7 → 69,3 | 118,3 → 87,7 |
| Baseline archive, +50/50, ±15 | 12 | 23,2 → 0,0 | 185,2 → 175,4 | 216,6 → 217,2 |
| Cùng mã, loopback | 16 | 16,7 → 0,0 | 70,5 → 49,8 | 115,3 → 120,3 |
| Cùng mã, +50/50, ±15 | 16 | 16,3 → 0,1 | 182,2 → 165,8 | 216,0 → 215,0 |
| Archive đối chiếu PvE +100/25, ±30, spike 85 | 6 | 20,8 → 0,0 | 214,7 → 174,4 | 266,0 → 214,4 |

Lượt loopback đối chứng giảm p50 khoảng 29,4%, nhưng một mẫu chậm hơn làm p95 tăng. Với top 1% ở cỡ mẫu 12–16, p99 trùng p95 trong các lượt này. Trong đối chứng 50/50, từ lần gửi đến snapshot thấy seq đã qua ngưỡng và X đã đổi có p50 165,9 → 164,8 ms. Đây là mốc round-trip ứng dụng gồm tick/snapshot và có thể xác nhận seq lớn hơn gói tại cạnh. Decode và đưa mẫu vào buffer có p95 0,1–0,4 ms trong đoạn lấy mẫu browser.

Mỗi dòng dưới là một action độc lập trong đối chứng Chrome 50/50 cùng mã nguồn, tránh gộp startup và độ trễ giao tiếp.

| Action | Input → Canvas local trước → sau, ms | Receive → execute trước → sau, ms | Execute → snapshot đầu tiên trước → sau, ms | Input → vẽ feedback trước → sau, ms |
| --- | ---: | ---: | ---: | ---: |
| Jump | 197,3 → 131,0 | 17,61 → 17,51 | 16,08 → 0,24 | — |
| Dash | 182,4 → 148,0 | 15,52 → 17,11 | 18,74 → 0,51 | — |
| Chém | 215,9 → 165,8 | 14,86 → 0,35 | 33,62 → 32,15 | 384,8 → 299,9 |
| Tam Kiếm Trận | 198,1 → 149,8 | 18,59 → 16,20 | 16,00 → 0,31 | 530,5 → 532,3 |

Phần validate trong các mẫu chọn là khoảng 0,02–0,18 ms. Cú chém đối chứng sau gửi sớm có execute → active 65,31 ms và execute → contact 80,77 ms. Kiếm có execute → spawn 84,10 ms, rồi khoảng 183 ms đến impact trong fixture. Startup được tính trong tick thực thi và tiếp xúc ở tick cập nhật tiếp theo theo máy trạng thái. Các con số không phải giá trị cấu hình mới. Nguồn giữ buffer 150 ms, combo 450 ms, parry active/recovery/cooldown 180/280/450 ms, Dummy startup/active 450/100 ms và Tam Kiếm Trận startup 90 ms. Giữ dash và điều kiện né kiếm/cận chiến. Độ trễ có thể đổi tick đến nếu bấm gần hạn buffer hoặc sát tick tiếp xúc.

Ở hai action trúng sau gửi sớm, contact → snapshot là 0,11 ms cho melee và 32,28 ms cho kiếm. Sau đó mất 0,16/0,17 ms đến lúc server bắt đầu gửi socket của actor. Các con số lấy từ trace cùng clock server và giải thích vì sao kiếm có thể thấy cast sớm mà impact vẽ cùng lúc hoặc muộn hơn.

## Interpolation và thử nghiệm prediction

Local lấy vị trí từ snapshot mới nhất, còn HP/reaction và nhiều thành phần remote dùng mẫu cũ hơn. Roster lấy mẫu mới nhất. Remote, Dummy và kiếm dùng dòng thời gian giờ nhận ở client, với các thuộc tính rời rạc ở mẫu trước. CombatFeedback chờ tick đã hiển thị. Khi thiếu mẫu kế tiếp, client giữ mẫu mới nhất có sẵn, không ngoại suy. Reconnect xóa bộ đệm, feedback và mốc ID.

Quét fixed trên Chrome baseline với uplink 100 ms, downlink 25 ms, jitter ±30 ms, spike 85 ms và sáu trial mỗi cấu hình. Tuổi mẫu là p50 theo trial rồi lấy trung vị giữa các trial. Số bước X lớn nhất là chênh lệch giữa hai frame Canvas trong đoạn di chuyển, kể cả chuyển động thật.

| Delay cấu hình | Tuổi mẫu trước, ms | Remote receive → Canvas p50, ms | Frame thiếu mẫu kế tiếp | Bước X lớn nhất |
| ---: | ---: | ---: | ---: | ---: |
| 50 ms | 82,7 | 18,3 | 25,09% | 22,40 |
| 75 ms | 102,9 | 49,5 | 9,36% | 21,52 |
| 100 ms | 132,6 | 66,8 | 2,26% | 35,35 |
| 125 ms | 151,1 | 99,7 | 0,75% | 18,09 |
| 150 ms | 182,6 | 145,0 | 0,00% | 16,66 |

Occupancy điển hình là tám mẫu, từ ba đến chín tick chênh mẫu mới nhất ở các cấu hình trên. Mẫu 100 ms có 0 underrun trong cả bốn lượt đối chứng loopback/50 ms mỗi chiều. Ở bất đối xứng có spike, số underrun và độ đứt bước đổi giữa các lượt. Giữ mặc định 100 ms vì 50–75 ms thiếu mẫu thường hơn và 125–150 ms làm tăng trễ ở mọi lượt. Adaptive cần theo dõi thêm chuỗi mẫu dài và giữ timeline tăng đơn điệu trước khi thử triển khai.

Đánh giá movement prediction tách khỏi Canvas. Mô hình offline tái chạy cùng `Player.updateMovement` 60 Hz từ đúng fixture và cạnh phím đã ghi. Nó vượt ngưỡng 1 đơn vị sau khoảng 33,3 ms. Trong đối chứng 50/50, mô hình đi trước vị trí authoritative tại lần nhận ack đầu khoảng 23–26 đơn vị p50 và 31,8–37,5 đơn vị p95 theo lượt. Đây là độ lệch của hai trạng thái tại mốc nhận, chưa có replay hay correction. Mỗi seq có thể được dùng nhiều tick hoặc bị mẫu mới ghi đè. Snapshot còn thiếu vận tốc và trạng thái cần thiết để tái dựng tin cậy khi dash, stagger, defeat hoặc combo xen vào. Giữ local authoritative và hoãn prediction/reconciliation. Chưa đo chi phí CPU hay sai số của một thuật toán reconciliation hoàn chỉnh.

## Timing parry

Quét xác định **14.976 trial** với GameWorld chạy bước 60 Hz, 16 mẫu seed và pha bắt đầu cho mỗi điểm. Có PvE và PvP, hai thứ tự ID/vị trí, 13 offset, ba mức interpolation và sáu điều kiện mạng. Offset đo từ lúc telegraph được mô hình hóa là đã hiện. Offset âm là input định trước. Lượt urgent mô hình hóa cạnh đủ điều kiện gửi ngay. Lượt periodic làm tròn đến lần lấy mẫu tiếp theo. Dữ liệu chứa tick telegraph/contact, tick activation, HP, số lần đỡ và ước lượng feedback. [Phương pháp chạy](#lệnh-tái-lập)

```mermaid
sequenceDiagram
    participant S as Tick server
    participant C as Người đỡ
    S-->>C: Startup qua snapshot, downlink và interpolation
    C->>S: Nhấn E sau offset, qua uplink
    S->>S: So tick contact với cửa sổ active 180 ms
    S-->>C: HP và event authoritative qua snapshot
```

| Mode và điều kiện, 100 ms | Offset | Thành công periodic → urgent |
| --- | ---: | ---: |
| PvE loopback | +200 ms | 16/16 → 9/16 |
| PvE 50/50 ±15 | +100 ms | 14/16 → 11/16 |
| PvE 50/50 ±15 | +250 ms | 2/16 → 16/16 |
| PvE 100/100 ±15 | +150 ms | 11/16 → 16/16 |
| PvE 100/25 ±5 | +200 ms | 11/16 → 16/16 |
| PvP loopback | −50 ms | 16/16 → 16/16 |
| PvP 50/50 ±15 | −150 ms | 3/16 → 16/16 |
| PvP 100/100 ±15 | −250 ms | 12/16 → 16/16 |
| PvP đã thử, tất cả điều kiện | ≥ 0 ms | 0/16 → 0/16 ở từng điểm |

Đường cong đầy đủ xuất theo offset trong CSV/JSON. Gửi sớm dịch cửa sổ thời gian tay bấm. Đỡ quá sớm có thể hết active trước khi chạm. Test xác định và test có sẵn kiểm tra activation/contact cùng tick, expiration/contact cùng tick, và đổi thứ tự ID. Tỷ lệ này đến từ thao tác lập trình. Mức trễ, snapshot và bộ đệm đã dùng có thể khiến telegraph PvP ngắn xuất hiện sau contact authoritative. Điều đó là dữ liệu cho Phase 2.5E đo công bằng, chưa phải lý do đổi luật thời gian trong Phase 2.5D.

```mermaid
xychart-beta
    title "PvE 50/50 ms ±15 · tỷ lệ đỡ theo offset đặt từ telegraph"
    x-axis "Offset ms" [0, 50, 100, 150, 200, 250, 300]
    y-axis "Số thành công trên 16" 0 --> 16
    line [0, 0, 14, 16, 16, 2, 0]
    line [0, 0, 11, 16, 16, 16, 0]
```

Đường thứ nhất dùng nhịp định kỳ, đường thứ hai dùng cạnh gửi sớm đủ điều kiện.

Ba lần bấm E bằng Chrome headless PvE 50/50 ±15 ms dùng telegraph Dummy đã vẽ trên Canvas.

| Offset quan sát | Activation / contact tick | HP | Kết quả | Input → vẽ kết quả |
| ---: | ---: | ---: | --- | ---: |
| 3,2 ms | 702 / 715 | 80 | Active hết trước contact | 516,3 ms |
| 100,3 ms | 799 / 807 | 100 | Parry | 367,6 ms |
| 216,0 ms | 903 / 905 | 100 | Parry | 283,9 ms |

## WebSocket tải và backpressure

| Tải PvP | RTT p50/p95/p99 trước → sau, ms | Jitter p95 trước → sau, ms | Gap max trước → sau, ms | Snapshot/s/client khỏe |
| --- | --- | --- | --- | --- |
| Loopback 8 client | 0,43/1,16/1,95 → 0,40/1,05/1,19 | 16,66 → 17,45 | 63,50 → 64,16 | 19,94 → 19,96 |
| 25/25 ±5, 8 client | 62,60/64,42/64,84 → 62,47/64,38/65,04 | 17,43 → 17,28 | 76,63 → 64,56 | 19,96 → 19,98 |
| 50/50 ±15, 8 client | 123,55/141,64/152,78 → 123,97/141,77/156,45 | 47,42 → 47,33 | 95,18 → 95,00 | 20,05 → 20,06 |
| 100/100 ±15, 8 client | 218,15/234,80/249,01 → 218,65/246,32/247,71 | 48,19 → 59,36 | 94,68 → 94,96 | 20,05 → 19,96 |
| 100/25 ±5, 8 client | 135,28/150,76/154,62 → 135,95/151,43/152,49 | 4,17 → 4,35 | 60,28 → 61,16 | 19,98 → 19,98 |
| 100/25 ±30, spike 85, 8 client | 166,01/217,50/250,04 → 151,03/216,75/250,09 | 100,83 → 97,44 | 184,86 → 183,86 | 20,00 → 20,05 |
| Loopback 64 client | 0,83/7,13/10,80 → 0,64/9,49/11,55 | 19,82 → 20,27 | 67,89 → 67,36 | 20,13 → 20,14 |

Load generator giữ nhịp phát cũ. Chênh lệch giữa các lượt load chủ yếu mô tả biến thiên của server/socket với điều kiện chạy, độc lập với lợi ích gửi sớm trên Chrome. Đã chạy loopback 2/8/32/64 client, và điều kiện asymmetric/unstable ở 8 client. Ở 64 client loopback 6 giây, snapshot throughput 11,88 → 11,80 MiB/s, tick p95/p99/max 6,67/7,43/8,13 → 6,65/7,17/8,52 ms và send p95 6,69 → 6,62 ms. Cặp 20 giây dùng cùng generator cho CPU 19,92% → 20,46% một lõi, RSS 77,27 → 77,41 MiB, heap 14,12 → 14,61 MiB, snapshot 11,93 → 11,96 MiB/s. Full tick p95/p99/max 6,62/7,20/8,51 → 6,61/7,20/8,49 ms, send p95 6,49 → 6,58 ms. Tần số server 59,99/20,00 → 59,97/19,99 Hz. RTT p95 7,14 → 8,69 ms. Hai lượt 20 giây có 0 overrun và 0 mất nhóm khỏe.

Hai lượt slow receiver 64 PvP với tám socket dừng đọc ghi đúng tám ngắt backlog mỗi bên, queue đỉnh 57.384 → 57.952 B và 0 mất nhóm khỏe. Nhóm khỏe nhận 20,09 → 19,99 snapshot/s/client, RTT p95 7,13 → 8,35 ms, gap max 68,87 → 68,16 ms. Tài nguyên về 0. Trần slot/transport 64/72 và ngân sách queue 64 KiB giữ nguyên. Không thêm transport history hay điều chỉnh ngưỡng để thay đổi kết quả đo.

## Lệnh tái lập

```powershell
$base = 'benchmarks/results/phase25d/baseline-source'
New-Item -ItemType Directory -Force $base | Out-Null
# Thực hiện lệnh copy trên mã Phase 2.5C trước khi sửa, hoặc dùng archive đã lưu.
Copy-Item -LiteralPath 'src','index.html' -Destination $base -Recurse
npm.cmd run benchmark:responsiveness -- --root $base --trials 12 --output benchmarks/results/phase25d/before/browser-loopback
npm.cmd run benchmark:responsiveness -- --root $base --up 50 --down 50 --jitter 15 --trials 12 --output benchmarks/results/phase25d/before/browser-50
npm.cmd run benchmark:responsiveness -- --up 50 --down 50 --jitter 15 --trials 12 --output benchmarks/results/phase25d/after/browser-50
npm.cmd run benchmark:responsiveness -- --periodic --up 50 --down 50 --jitter 15 --trials 16 --output benchmarks/results/phase25d/control/moderate-periodic
npm.cmd run benchmark:responsiveness -- --up 50 --down 50 --jitter 15 --trials 16 --output benchmarks/results/phase25d/control/moderate-urgent
npm.cmd run benchmark:responsiveness -- --root $base --up 100 --down 25 --jitter 30 --spike 85 --sweep 50,75,100,125,150 --trials 6 --output benchmarks/results/phase25d/before/interpolation
npm.cmd run benchmark:parry -- --seed 2025 --output benchmarks/results/phase25d/parry
npm.cmd run benchmark:responsiveness -- --mode PVE --up 50 --down 50 --jitter 15 --live-parry --trials 4 --output benchmarks/results/phase25d/live-parry
npm.cmd run benchmark -- --format compact --clients 2,8,32,64 --scenario pvp --warmup 2 --duration 6 --cooldown 0 --output benchmarks/results/phase25d/after/loopback
npm.cmd run benchmark -- --format compact --clients 8 --scenario pvp --uplink 100 --downlink 25 --jitter 30 --spike 85 --warmup 2 --duration 6 --cooldown 0 --output benchmarks/results/phase25d/after/unstable
npm.cmd run benchmark -- --format compact --clients 64 --scenario slow --traffic pvp --slow-clients 8 --warmup 2 --duration 8 --cooldown 0 --output benchmarks/results/phase25d/after/slow
```

Thêm `--server-root $base` cho lệnh load benchmark baseline và đổi thư mục đích thành `before/`. Với kịch bản đối xứng thay các cờ hướng bằng `--latency 25|50|100`, jitter tương ứng 5/15/15. Cặp bất đối xứng dùng 100/25 với jitter 5 và bỏ spike. JSON, CSV, Markdown nằm riêng trong `benchmarks/results/phase25d/`. Raw kết quả Phase 2.5C nằm ở thư mục cũ.

## Xác minh và tệp thay đổi

Typecheck, build và **102/102 test** đạt. 22 lượt WebSocket tải ghi dọn sạch tài nguyên và 0 lỗi client hay ngắt ngoài kế hoạch ở nhóm khỏe. Chrome headless ở 1000 × 650, 720 × 900 và 900 × 700 đã chạy gói mixed legacy/compact. Kiểm tra chuột/phím, di chuyển local/remote, jump/dash, cả sáu nhịp combo, parry, phi kiếm/impact, HP cùng tick, player và Dummy gục/hồi sinh, late join, reconnect và offline không mở socket game. Browser mới cũng đã join server Phase 2.5B qua fallback legacy. Harness đặt tọa độ, HP và một số độ cao trong ca chiến đấu để tái lập. Bản ghi, script harness local và ảnh PNG nằm trong thư mục kết quả Phase 2.5D.

- Mới `src/server/metrics/LatencyTrace.ts`, `tests/latency.test.mjs`, `scripts/benchmark/browserProbe.mjs`, `scripts/benchmark/responsiveness.mjs` và `scripts/benchmark/parry-latency.mjs`.
- Cập nhật `Input.ts`, `main.ts`, `NetworkClient.ts`, `GameServer.ts`, `GameWorld.ts` và `Player.ts`.
- Cập nhật `package.json`, `scripts/benchmark/LoadClient.mjs`, `options.mjs`, `run.mjs`, README, kiến trúc, giao thức, quyết định, tiến độ, lộ trình và phương pháp benchmark.

## Phạm vi và Phase 2.5E

Điều kiện mạng thật ngoài LAN/WAN, ma trận 60 giây × 3, kiểm thử nhiều giờ, Chrome hiển thị trên màn hình vật lý và phản xạ người thật vẫn chưa đo trong phase này. Phép demo vị trí chủ động đặt fixture. Báo cáo Chrome dùng tối đa ba browser đồng thời, số liệu 64 client đến từ load generator.

Lag compensation cần lịch sử hữu hạn cho vị trí, Z, hitbox, attack phase, dash/parry, HP và mốc tồn tại thực thể. Cần ước lượng bất định clock, cap rewind và chính sách từ chối input muộn do server sở hữu. Nếu thử trong Phase 2.5E, định nghĩa lại thứ tự melee/projectile/đòn đồng thời trong lịch sử và đo cả lợi thế cho client trễ cao lẫn bất lợi cho mục tiêu trễ thấp. Không dựa vào timestamp client như bằng chứng tick quá khứ. Bắt đầu bằng phép đo telegraph, opener PvP, stagger parry, dash gặp kiếm và mật độ spawn dưới RTT bất đối xứng, rồi mới cân nhắc rewind.
