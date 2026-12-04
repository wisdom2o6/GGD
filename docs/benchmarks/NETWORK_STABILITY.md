# Phase 2.5B · Network Stability & Backpressure

## Điều kiện đối chiếu

Chỉ tiêu đặt trước phép đo sau thay đổi gồm tối đa 64 slot, khoảng 60 Hz mô phỏng và 20 Hz phát snapshot, full tick p95 dưới 16,67 ms và dọn toàn bộ tài nguyên cuối lượt. Trong các lượt PvP/slow ghép cặp, chỉ tiêu cho nhóm khỏe là ít nhất 19 snapshot/s/client, không mất phiên ngoài kế hoạch, RTT p95 không cao hơn bản đối chiếu quá 10 ms và khoảng giữa snapshot tối đa 250 ms. `SERVER_FULL` được tính riêng; từ chối khi 64 slot thật sự đang được giữ là hành vi hợp lệ.

Đối chiếu ngày 04/12/2026 dùng cùng harness, cổng loopback, seed 2025, hai tiến trình, instrumentation bật và cùng số client, workload, warm-up và thời lượng. Máy thử dùng Windows 11 build 26200, AMD Ryzen 7 7435HS, 16 CPU logic, 15,69 GiB RAM và Node.js 24.11.1. Bản trước là archive của commit `1eff932`. Số đo lịch sử Phase 2.5A nằm riêng trong baseline và các thư mục raw cũ. [Phương pháp benchmark](../BENCHMARK_METHODOLOGY.md)

## Thay đổi và nguyên nhân đã xác minh

- Bản trước giữ slot tới callback close, dù `ws` có thể đã chuyển transport sang `CLOSING` hoặc client đã thấy đóng. Ca 64 slot chờ join tái lập từ chối hợp lệ. Các lượt churn bản mới đo được slot được thu hồi từ trạng thái đóng trước callback. Ba lần bị từ chối trong soak lịch sử 2.5A phù hợp với cuộc đua này, nhưng dữ liệu cũ chưa ghi trạng thái từng socket ở thời điểm đó nên không quy được từng lần từ chối cụ thể.
- Bản trước chỉ kiểm tra số byte đã chờ khi gửi tiếp, cho phép frame mới đưa queue vượt 64 KiB. Bản mới kiểm tra cả payload và tối đa 10 byte header. Ngoại lệ cho một frame lớn trên queue rỗng giữ khả năng phát snapshot lớn 77.335 byte từng đo tổng hợp. Socket vượt giới hạn bị ngắt ngay theo trạng thái, và vòng phát tiếp tục cho socket khác. Không tích lũy snapshot để phát lại.
- Một scope cleanup theo socket thu hồi timer join, action, player và phi kiếm. Nếu bản thân callback transport là quan sát close đầu tiên thì latency đo từ thời điểm đó. Phần trước lúc server quan sát chưa đo được. Server duy trì 64 slot và chừa tối đa 8 transport tạm để trả lỗi/hoàn tất close. Có HTTP 503 ở trần transport; JSON `SERVER_FULL` tiếp tục dùng khi trần slot bị chạm.

## PvP 64 client và nhiều slow receiver

Mỗi ô là khoảng min–max của hai lần đo, warm-up 2 giây và đo 8 giây, với cùng workload PvP. Đỉnh queue là cực đại lớn nhất trong hai lượt trên từng socket. Trong cả 12 lượt slow và bốn lượt PvP thường, nhóm khỏe không có disconnect ngoài kế hoạch.

| Socket pause trong 64 client | Healthy snapshot/s/client trước → sau | Healthy RTT p95 ms trước → sau | Healthy gap max ms trước → sau | Queue đỉnh byte trước → sau | Ngắt backlog/lượt trước → sau |
| ---: | --- | --- | --- | ---: | --- |
| 0 | 19,96–20,08 → 19,99–20,05 | 11,45–13,69 → 10,22–12,89 | 69,93–69,99 → 71,32–75,88 | 0 → 0 | 0 → 0 |
| 1 | 20,06–20,10 → 20,06–20,08 | 10,62–11,73 → 10,61–11,23 | 69,08–72,63 → 69,13–69,33 | 72.029 → 56.392 | 1 → 1 |
| 8 | 19,99–20,05 → 20,08–20,09 | 9,05–9,63 → 10,14–10,35 | 68,91–71,28 → 68,38–69,53 | 72.934 → 57.452 | 8 → 8 |
| 16 | 20,06–20,09 → 20,03–20,09 | 7,54–7,66 → 7,49–7,57 | 68,38–68,94 → 67,65–68,37 | 72.043 → 58.048 | 16 → 16 |

| Socket pause | Full tick p95 trước → sau (ms) | Full tick p99 trước → sau (ms) | CPU trước → sau (% một lõi) | RSS cuối trước → sau (MiB) | Healthy jitter p95 trước → sau (ms) |
| ---: | --- | --- | --- | --- | --- |
| 0 | 7,11–7,41 → 7,18–7,50 | 7,55–8,21 → 7,65–8,58 | 21,07–21,25 → 20,49–30,43 | 76,14–76,35 → 76,02–76,22 | 20,04–22,14 → 19,97–23,46 |
| 1 | 7,21–7,24 → 7,32–7,42 | 8,08–8,10 → 8,01–8,03 | 17,72–24,58 → 20,25–24,94 | 76,36–77,03 → 76,46–77,39 | 19,51–22,03 → 21,99–22,47 |
| 8 | 6,15–6,36 → 6,28–6,35 | 6,99–7,16 → 6,67–6,97 | 15,78–17,96 → 20,88–23,98 | 75,08–75,82 → 75,79–76,35 | 20,34–21,15 → 20,00–20,50 |
| 16 | 5,34–5,35 → 5,24–5,36 | 6,02–6,07 → 5,96–5,98 | 11,70–24,01 → 16,97–25,95 | 75,93–76,51 → 76,18–76,56 | 18,87–20,36 → 19,64–19,92 |

Mọi lượt ghép cặp đạt các chỉ tiêu nhóm khỏe đã đặt. Sau thay đổi mỗi ngắt backlog trong nhóm trên xảy ra tại bước kiểm tra dự kiến. Với 1, 8 và 16 socket pause, callback gửi lỗi theo lượt giảm từ 5/40/80 xuống 4/32/64 và không có lỗi transport. Nhóm pause nhận tối đa khoảng 0,12 snapshot/s trên mỗi client trong cửa sổ đo, vì phép đo có thể nhận được một snapshot sát mốc pause. Các lượt này thiếu chuỗi mẫu RTT hay inter-arrival đủ dài sau khi dừng đọc. JSON giữ số mẫu và giá trị null. CPU biến động theo lượt. Hai lần lặp chưa đủ để quy chênh CPU hoặc tick cho chính sách gửi.

Ở phép đo 32 client PvP, tám socket pause 150 ms lần lượt, cách nhau 250 ms. Cả tám resume, giữ cùng phiên và không có ngắt backlog. Gap lớn nhất của nhóm pause là 204,41 ms, của nhóm khỏe là 66,63 ms. Ở phép đo burst 64 client, tám socket pause 3 giây, cách nhau 250 ms. Cả tám bị ngắt vì backlog rồi join lại, với queue đỉnh 65.509 byte. Reconnect p95 tính từ lúc client quan sát close đến welcome là 3,768 ms. Nhóm khỏe nhận 20,08 snapshot/s/client và gap tối đa 78,48 ms. Burst ghi 14 combat event bị loại do trần 128. Đó là mất hiệu ứng tạm thời, snapshot đầy đủ vẫn mang HP và trạng thái authoritative.

## Churn và giải phóng slot

| Client | Reconnect p95 trước → sau (ms) | Slot release p50 / p95 / p99 / max sau (ms) | Cleanup p95 sau (ms) | Phi kiếm owner đã thu hồi sau |
| ---: | --- | --- | ---: | ---: |
| 16 | 5,008 → 5,772 | 0,009 / 0,084 / 0,084 / 0,084 | 0,083 | 9 |
| 32 | 6,669 → 6,837 | 0,009 / 0,089 / 0,089 / 0,089 | 0,087 | 6 |
| 64 | 27,659 → 30,322 | 0,011 / 0,115 / 0,115 / 0,115 | 0,114 | 12 |

Các phép đo churn trên đều là PvE, warm-up 2 giây, đo 8 giây, đóng hai socket mỗi 2 giây và thử sau callback client. Không có `SERVER_FULL` trong cửa sổ ngắn của cả hai bản. Mốc cửa sổ đi qua vòng churn nên số lần join có thể khác lệch một đợt. Bản trước chưa có timer cleanup phía server.

Thử mở lại sớm ở PvP 64 client, theo nhóm 8 mỗi giây trong 8 giây, tái lập cuộc đua. Bản trước ghi 128 lần kết nối, 64 join, 64 lần bị `SERVER_FULL` và 64 retry. Bản sau ghi 64 kết nối, 64 join, 0 từ chối, 0 retry và 64 lần thu hồi khi WebSocket đã ở trạng thái đóng nhưng callback chưa tới. Reconnect p95 đo đến welcome là 83,407 ms trước và 19,105 ms sau. Đây là cặp thử đối chiếu chủ động cùng workload; quy tắc từ chối vẫn đúng khi slot còn được sở hữu thật sự.

Thử đợi quan sát slot trống ở burst 64 client, đóng theo nhóm 8 mỗi 0,6 giây, ghi 104 lần join, 28 lần thu hồi trước callback và 2 phi kiếm owner được dọn trong cửa sổ. Không có từ chối trong lượt đó. Kiểm thử sức chứa riêng giữ cả 64 slot ở trạng thái chờ join và xác nhận từ chối đúng, kể cả giới hạn 72 transport.

Ba lượt movement thêm 4 socket pause suốt cửa sổ 5 giây ở 16/32/64 client. Mỗi lượt có 4 ngắt do backlog và 0 mất kết nối ngoài kế hoạch ở nhóm khỏe. Queue đỉnh lần lượt là 62.532 / 59.931 / 64.528 byte. Nhóm khỏe nhận 19,98 / 19,98 / 20,11 snapshot/s/client, RTT p95 1,71 / 3,38 / 6,07 ms và gap tối đa 53,40 / 59,91 / 71,18 ms.

## Tick bất thường

Lượt soak lịch sử 84,83 ms có fan-out max 84,36 ms và mẫu event-loop delay max 101,32 ms, nhưng số liệu tổng hợp cũ không xác nhận chúng cùng callback. Lượt PvP thường sau thay đổi ghi một full tick 27,52 ms. Bản ghi cùng callback cho thấy wall time 27,58 ms, trong đó vòng gửi mất 27,15 ms, 64 phiên hoạt động, payload 15.295 byte và queue quan sát bằng 0. Dữ liệu định vị phần thời gian trong callback; chưa tách được tác động của GC, hệ điều hành, CPU contention hay xử lý socket bên dưới.

## Soak 64 client

Soak churn chuẩn dùng warm-up 10 giây, đo 300 giây, cooldown 1 giây, đóng hai socket mỗi 2 giây và chờ callback client trước khi vào lại. Lượt lịch sử là lần thứ hai của Phase 2.5A, đã có retry benchmark.

| Chỉ số | 2.5A lịch sử | 2.5B churn chuẩn | 2.5B churn + 8 pause |
| --- | ---: | ---: | ---: |
| Attempts / join / từ chối / retry | 303 / 300 / 3 / 3 | 300 / 300 / 0 / 0 | 308 / 308 / 0 / 0 |
| CPU server % một lõi | 19,17 | 18,10 | 19,90 |
| RSS min–max (MiB) | 71,27–83,61 | 73,48–85,68 | 73,54–85,59 |
| Heap dùng min–max (MiB) | 12,29–20,06 | 12,47–21,03 | 12,43–21,01 |
| Tick / snapshot Hz | 60,002 / 19,999 | 60,002 / 19,998 | 60,001 / 19,999 |
| Full tick p95 / p99 / max (ms) | 7,468 / 8,153 / 12,266 | 7,486 / 8,257 / 11,864 | 7,731 / 8,530 / 10,810 |
| Overrun / catch-up | 0 / 530 | 0 / 570 | 0 / 451 |
| Event-loop delay p95 (ms) | 22,954 | 23,069 | 24,658 |
| Healthy RTT / jitter p95 (ms) | 12,207 / 20,847 | 11,851 / 21,340 | 11,806 / 16,438 |
| Đỉnh queue byte / ngắt backlog | 0 / 0 | 0 / 0 | 65.465 / 8 |
| Tx payload (MiB/s) | 23,99 | 23,97 | 23,88 |

Soak chuẩn mới thu hồi 87 slot trước callback close, dọn 148 phi kiếm của owner rời phiên và không ghi mất kết nối ngoài kế hoạch. Slot release p50/p95/p99/max là 0,007 / 0,016 / 0,021 / 0,059 ms tính từ lúc server quan sát hoặc mở đầu close. Cleanup p95 0,014 ms. Reconnect p95 19,434 ms tính đến welcome. Các mốc này đo những khoảng khác nhau.

Soak kết hợp dùng cùng thời lượng và một đợt tám socket pause 4 giây, bắt đầu sau 2 giây và cách nhau 250 ms. Cả tám được kết nối lại, tổng 308 lần join. Nhóm khỏe nhận gần 20 snapshot/s/client, gap tối đa 78,684 ms và không mất phiên ngoài kế hoạch. Gap của nhóm pause tới 4.044,269 ms. Server thu hồi 67 slot trước callback close và dọn 100 phi kiếm owner. Hai lượt soak mới dọn sạch session, socket, player, phi kiếm, action và event. RSS từ đầu đến cuối là 74,09 → 78,89 MiB trong churn chuẩn và 73,54 → 78,50 MiB trong churn + pause.

## Lệnh tái lập

```powershell
npm run benchmark -- --scenario pvp --clients 64 --warmup 2 --duration 8 --cooldown 0 --repetitions 2 --output benchmarks/results/phase25b/after/pvp
foreach ($n in 1,8,16) {
  npm run benchmark -- --scenario slow --clients 64 --traffic pvp --slow-clients $n --warmup 2 --duration 8 --cooldown 0 --repetitions 2 --output "benchmarks/results/phase25b/after/slow-$n"
}
npm run benchmark -- --scenario churn --clients 16,32,64 --warmup 2 --duration 8 --cooldown 0 --output benchmarks/results/phase25b/after/churn
npm run benchmark -- --scenario churn --clients 64 --traffic pvp --churn-clients 8 --churn-interval 1 --reconnect-timing early --warmup 2 --duration 8 --cooldown 0 --output benchmarks/results/phase25b/after/early
npm run benchmark -- --scenario churn --clients 64 --traffic burst --churn-clients 8 --churn-interval 0.6 --reconnect-timing slot-release --warmup 2 --duration 8 --cooldown 0 --output benchmarks/results/phase25b/after/released
npm run benchmark -- --scenario slow --clients 32 --traffic pvp --slow-clients 8 --slow-pause 0.15 --slow-stagger 0.25 --warmup 2 --duration 7 --cooldown 0 --output benchmarks/results/phase25b/after/temporary
npm run benchmark -- --scenario slow --clients 64 --traffic burst --slow-clients 8 --slow-pause 3 --slow-stagger 0.25 --slow-reconnect --warmup 2 --duration 10 --cooldown 0 --output benchmarks/results/phase25b/after/recovery
npm run benchmark -- --scenario slow --clients 16,32,64 --traffic movement --slow-clients 4 --warmup 2 --duration 5 --cooldown 0 --output benchmarks/results/phase25b/after/movement-slow
npm run benchmark:soak -- --output benchmarks/results/phase25b/after/soak
npm run benchmark:soak -- --slow-clients 8 --slow-start 2 --slow-stagger 0.25 --slow-pause 4 --slow-reconnect --output benchmarks/results/phase25b/after/soak-slow
```

Để lặp bản trước cho PvP, slow PvP, churn chuẩn và mở lại sớm, thêm `--server-root` trỏ tới archive và đổi `after` thành `before`. Xem quy trình chuẩn bị archive và định nghĩa mẫu trong phương pháp benchmark. [Phương pháp benchmark](../BENCHMARK_METHODOLOGY.md)

## Phạm vi và Phase 2.5C

Các kết quả là trên loopback. Bộ đệm kernel, thời gian lấp queue và event-loop timing phụ thuộc host. Soak dài nhất là 300 giây mỗi lượt. Nhóm nhiều slow receiver kiểm tra các đợt dừng đọc có chủ đích, và soak kết hợp bổ sung một đợt pause trong khi churn tiếp tục. Chưa đo WAN, tải trình duyệt thật hay nhiều giờ liên tục.

Phase 2.5C ưu tiên giảm byte snapshot và lượng byte vòng gửi phải ghi cho từng socket. Gắn quyết định với Tx, fan-out, gap của nhóm khỏe và số lần ngắt backlog. Giữ kiểm thử đối chiếu HP, sự kiện và state trong lần reconnect. Giữ lại dữ liệu tick bất thường để tách hiệu quả giảm payload khỏi dao động hệ điều hành.
